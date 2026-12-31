import 'server-only';
import { AppError } from '@/lib/errors/app_error';
import type { ChatMessage, ChatUsage } from '@/lib/model/chat_client';
import { ModelGateway } from '@/lib/model/gateway';
import type { ResolvedModelConfig } from '@/lib/model/service';
import { recordUsageEvent } from '@/lib/usage/record';

/** 问题优化：把用户原句按知识库「对话背景描述」补全为独立检索问题。 */
export const QUERY_OPTIMIZE_TIMEOUT_MS = 3000;
export const QUERY_OPTIMIZE_MAX_OUTPUT_TOKENS = 300;
export const MAX_OPTIMIZED_QUERY_CHARS = 500;

export interface QueryOptimizeResult {
  /** 实际用于检索的问题：成功时为优化句，否则为原句。 */
  query: string;
  optimized: boolean;
  reason: 'applied' | 'unchanged' | 'invalid' | 'timeout' | 'error' | 'empty_bg';
  latencyMs: number;
}

export function buildQueryOptimizeMessages(query: string, background: string): ChatMessage[] {
  const system = [
    '你是知识库检索问题优化器。请根据给定的对话背景，把用户问题补全为一条独立、完整、适合知识库检索的中文问题。',
    '要求：',
    '1. 只补全背景中明确提供的对象、场景、前提等信息，不得编造事实。',
    '2. 保留用户问题的原始意图，不要回答问题，不要添加无关限定。',
    '3. 只输出优化后的问题本身，不要输出解释、引号、编号或 Markdown。',
    `4. 优化后的问题不超过 ${MAX_OPTIMIZED_QUERY_CHARS} 个字符。`,
  ].join('\n');
  const user = [`对话背景：${background}`, '', `用户问题：${query}`].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function parseOptimizedQuery(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;
  text = text
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  for (let pass = 0; pass < 3; pass += 1) {
    const before = text;
    text = text.replace(/^(?:优化后的问题|优化后|改写后的问题|检索问题)\s*[:：]\s*/u, '').trim();
    if (
      (text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith('“') && text.endsWith('”')) ||
      (text.startsWith('「') && text.endsWith('」')) ||
      (text.startsWith('『') && text.endsWith('』'))
    ) {
      text = text.slice(1, -1).trim();
    }
    if (text === before) break;
  }
  if (!text) return null;
  const chars = Array.from(text);
  if (chars.length > MAX_OPTIMIZED_QUERY_CHARS) {
    text = chars.slice(0, MAX_OPTIMIZED_QUERY_CHARS).join('');
  }
  return text;
}

function cancelledError(): AppError {
  return new AppError({
    code: 'MODEL_UNAVAILABLE',
    message: '检索已取消',
    status: 503,
    details: { retryable: false, cancelled: true },
  });
}

async function recordOptimizeUsage(input: {
  userId: string;
  model?: ResolvedModelConfig | null;
  status: 'success' | 'failed';
  usage: ChatUsage | null;
  latencyMs: number;
  requestId?: string;
}): Promise<void> {
  try {
    const model = input.model ?? (await ModelGateway.resolveChatModel(input.userId));
    await recordUsageEvent({
      userId: input.userId,
      providerKey: model.provider_key,
      modelName: model.model_name,
      operation: 'chat',
      status: input.status,
      promptTokens: input.usage?.prompt_tokens ?? 0,
      completionTokens: input.usage?.completion_tokens ?? 0,
      reasoningTokens: input.usage?.reasoning_tokens ?? 0,
      latencyMs: input.latencyMs,
      requestId: input.requestId ?? null,
    });
  } catch {
    // 用量记账尽力而为。
  }
}

/**
 * 知识库搜索「问题优化」：调用当前用户绑定的对话模型补全问题。
 * 超时、上游失败或空响应时回落原句；仅调用方主动取消时抛取消错误。
 */
export async function optimizeSearchQuery(input: {
  userId: string;
  query: string;
  background: string;
  /** 应用级检索配置的问题优化模型；缺省复用自动选模。 */
  modelId?: string | null;
  timeoutMs?: number;
  requestId?: string;
  signal?: AbortSignal;
}): Promise<QueryOptimizeResult> {
  const query = input.query.trim();
  const background = input.background.trim();
  if (!background) {
    return { query, optimized: false, reason: 'empty_bg', latencyMs: 0 };
  }
  if (input.signal?.aborted) {
    throw cancelledError();
  }
  const startedAt = performance.now();
  const latency = () => Math.max(0, Math.round(performance.now() - startedAt));
  const timeoutMs = Math.max(1, Math.round(input.timeoutMs ?? QUERY_OPTIMIZE_TIMEOUT_MS));
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onParentAbort = () => controller.abort();
  input.signal?.addEventListener('abort', onParentAbort, { once: true });

  let content = '';
  let usage: ChatUsage | null = null;
  let failure: unknown = null;
  let resolvedModel: ResolvedModelConfig | null = null;
  try {
    const messages = buildQueryOptimizeMessages(query, background);
    const model = await ModelGateway.resolveChatModel(input.userId, input.modelId ?? null);
    resolvedModel = model;
    if (input.signal?.aborted) throw cancelledError();
    const stream = ModelGateway.streamChat(model, messages, {
      signal: controller.signal,
      maxTokens: QUERY_OPTIMIZE_MAX_OUTPUT_TOKENS,
      firstChunkTimeoutMs: timeoutMs,
    });
    for await (const event of stream) {
      if (event.type === 'usage') {
        usage = event.usage;
      } else if (event.type === 'content') {
        content += event.delta;
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onParentAbort);
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }

  if (input.signal?.aborted) {
    throw cancelledError();
  }

  let reason: QueryOptimizeResult['reason'] = 'applied';
  let optimizedQuery = query;
  let optimized = false;
  if (timedOut) {
    reason = 'timeout';
  } else if (failure) {
    reason = 'error';
  } else {
    const parsed = parseOptimizedQuery(content);
    if (parsed === null) {
      reason = 'invalid';
    } else if (parsed === query) {
      reason = 'unchanged';
    } else {
      optimizedQuery = parsed;
      optimized = true;
    }
  }

  await recordOptimizeUsage({
    userId: input.userId,
    model: resolvedModel,
    status: optimized ? 'success' : 'failed',
    usage,
    latencyMs: latency(),
    requestId: input.requestId,
  });

  return { query: optimizedQuery, optimized, reason, latencyMs: latency() };
}
