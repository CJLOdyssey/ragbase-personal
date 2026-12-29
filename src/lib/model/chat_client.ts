import 'server-only';
import { toWireReasoningEffort, type ReasoningEffort } from '@/lib/model/validation';
import { AppError } from '@/lib/errors/app_error';

export const CHAT_FIRST_CHUNK_TIMEOUT_MS = 15_000;
/**
 * 首个 delta 出现前的总等待预算。单次首字超时只有 15s，但上层会重试，
 * 服务商整体变慢时用户实际要等约 47s 才拿到错误。这个预算按「一个字都没出现」计算，
 * 超出即结束并给出可读错误，重试只消耗剩余预算（每次尝试的首字超时取剩余值）。
 */
export const CHAT_FIRST_CONTENT_BUDGET_MS = 25_000;
export const CHAT_PHASE_BUDGET_MS = 120_000;
export const CHAT_MAX_OUTPUT_TOKENS = 2000;
export const CHAT_PROVIDER_MAX_ATTEMPTS = 3;
/** 传输层内部重试次数；重试预算统一由上层持有，避免两层叠加放大请求量。 */
export const CHAT_INLINE_RETRY_ATTEMPTS = 1;
export const CHAT_RETRY_DELAYS_MS = [500, 1500] as const;
const MAX_STREAM_RESPONSE_BYTES = 16 * 1024 * 1024;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  /** 提示词缓存命中 token；null 表示上游未返回该计量。 */
  cached_tokens?: number | null;
}

export interface ChatStreamTarget {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  providerKey: string;
  signal?: AbortSignal;
  maxTokens?: number;
  firstChunkTimeoutMs?: number;
  reasoningEffort?: ReasoningEffort;
  /** Extra headers configured on the provider (reserved auth/content headers are ignored). */
  extraHeaders?: Record<string, string>;
  /** When false, asks the provider for a single non-streaming JSON completion. */
  streamEnabled?: boolean;
}

export type ChatStreamEvent =
  | { type: 'content'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'usage'; usage: ChatUsage };

interface JsonRecord {
  [key: string]: unknown;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
}

function normalizeUsage(raw: unknown): ChatUsage | null {
  if (!isRecord(raw)) {
    return null;
  }
  const completionDetails = isRecord(raw.completion_tokens_details)
    ? raw.completion_tokens_details
    : {};
  const promptDetails = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : {};
  // OpenAI 兼容字段是 prompt_tokens_details.cached_tokens；DeepSeek 原生还提供
  // prompt_cache_hit_tokens。两者都没有时返回 null，表示“没采集到”，不是“0 命中”。
  const cachedRaw = promptDetails.cached_tokens ?? raw.prompt_cache_hit_tokens;
  const cachedTokens =
    typeof cachedRaw === 'number' && Number.isInteger(cachedRaw) && cachedRaw >= 0
      ? cachedRaw
      : null;
  return {
    prompt_tokens: nonNegativeInteger(raw.prompt_tokens),
    completion_tokens: nonNegativeInteger(raw.completion_tokens),
    reasoning_tokens: nonNegativeInteger(
      raw.reasoning_tokens ?? completionDetails.reasoning_tokens,
    ),
    cached_tokens: cachedTokens,
  };
}

function providerError(input: {
  code: 'MODEL_CONFIG_INVALID' | 'MODEL_UNAVAILABLE';
  message: string;
  retryable: boolean;
  cancelled?: boolean;
}): AppError {
  return new AppError({
    code: input.code,
    message: input.message,
    status: 503,
    details: {
      retryable: input.retryable,
      ...(input.cancelled ? { cancelled: true } : {}),
    },
  });
}

function cancelledError(): AppError {
  return providerError({
    code: 'MODEL_UNAVAILABLE',
    message: '对话生成已取消',
    retryable: false,
    cancelled: true,
  });
}

/** 限流与 5xx 视为可恢复；4xx 参数类错误重试也不会成功。 */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function statusFailure(status: number): AppError {
  if (status >= 300 && status < 400) {
    return providerError({
      code: 'MODEL_CONFIG_INVALID',
      message: `服务地址返回重定向（HTTP ${status}），请直接填写最终 Base URL`,
      retryable: false,
    });
  }
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
    return providerError({
      code: 'MODEL_CONFIG_INVALID',
      message: `服务商拒绝请求（HTTP ${status}），请检查 API Key、模型名称和 Base URL`,
      retryable: false,
    });
  }
  if (status === 429) {
    return providerError({
      code: 'MODEL_UNAVAILABLE',
      message: '服务商限流（HTTP 429），请稍后重试',
      retryable: true,
    });
  }
  return providerError({
    code: 'MODEL_UNAVAILABLE',
    message: `模型服务暂时不可用（HTTP ${status}）`,
    retryable: true,
  });
}

function buildStreamingRequestBody(input: {
  modelName: string;
  providerKey: string;
  messages: ChatMessage[];
  maxTokens: number;
  reasoningEffort?: ReasoningEffort;
}): Record<string, unknown> {
  const tokenLimitField = input.providerKey === 'teleai' ? 'max_completion_tokens' : 'max_tokens';
  return {
    model: input.modelName,
    messages: input.messages,
    stream: true,
    stream_options: { include_usage: true },
    [tokenLimitField]: input.maxTokens,
    ...(input.reasoningEffort
      ? { reasoning_effort: toWireReasoningEffort(input.reasoningEffort) }
      : {}),
  };
}

/**
 * Streams one OpenAI-compatible chat completion over real HTTP/SSE.
 *
 * The first chunk carries a bounded connection/first-token timeout; the caller
 * owns the overall phase budget and cancellation signal. Credentials and raw
 * provider bodies never enter thrown errors.
 */
const RESERVED_CHAT_HEADERS = new Set([
  'authorization',
  'content-type',
  'accept',
  'host',
  'content-length',
]);

function sanitizeExtraHeaders(extra: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!extra) return out;
  for (const [name, value] of Object.entries(extra)) {
    if (!name || RESERVED_CHAT_HEADERS.has(name.toLowerCase())) continue;
    if (/[\r\n\u0000]/.test(value)) continue;
    out[name] = value;
  }
  return out;
}

async function* streamChatCompletionNonStreaming(
  target: ChatStreamTarget,
  messages: ChatMessage[],
): AsyncGenerator<ChatStreamEvent, void, void> {
  const timeoutMs = target.firstChunkTimeoutMs ?? CHAT_FIRST_CHUNK_TIMEOUT_MS;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (target.signal) {
    if (target.signal.aborted) {
      clearTimeout(timer);
      throw cancelledError();
    }
    target.signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const body = buildStreamingRequestBody({
      modelName: target.modelName,
      providerKey: target.providerKey,
      messages,
      maxTokens: target.maxTokens ?? CHAT_MAX_OUTPUT_TOKENS,
      ...(target.reasoningEffort ? { reasoningEffort: target.reasoningEffort } : {}),
    });
    delete body.stream_options;
    body.stream = false;
    const response = await fetch(`${target.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        ...sanitizeExtraHeaders(target.extraHeaders),
        Authorization: `Bearer ${target.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw statusFailure(response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: '模型服务返回了无法解析的响应',
        status: 502,
      });
    }
    const choice =
      isRecord(payload) && Array.isArray(payload.choices) && isRecord(payload.choices[0])
        ? payload.choices[0]
        : null;
    const message = choice && isRecord(choice.message) ? choice.message : null;
    if (!message || typeof message.content !== 'string') {
      throw new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: '模型服务返回了无效的对话响应',
        status: 502,
      });
    }
    if (message.content) {
      yield { type: 'content', delta: message.content };
    }
    const usage = isRecord(payload) ? normalizeUsage(payload.usage) : null;
    if (usage) {
      yield { type: 'usage', usage };
    }
  } catch (error) {
    if (target.signal?.aborted) throw cancelledError();
    if (error instanceof AppError) throw error;
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: '无法连接模型服务',
      status: 503,
    });
  } finally {
    clearTimeout(timer);
    if (target.signal) target.signal.removeEventListener('abort', onAbort);
  }
}

export async function* streamChatCompletion(
  target: ChatStreamTarget,
  messages: ChatMessage[],
): AsyncGenerator<ChatStreamEvent, void, void> {
  if (target.signal?.aborted) {
    throw cancelledError();
  }
  if (target.streamEnabled === false) {
    yield* streamChatCompletionNonStreaming(target, messages);
    return;
  }
  const controller = new AbortController();
  let callerAborted = false;
  let firstChunkTimedOut = false;
  const firstChunkTimer = setTimeout(() => {
    firstChunkTimedOut = true;
    controller.abort();
  }, target.firstChunkTimeoutMs ?? CHAT_FIRST_CHUNK_TIMEOUT_MS);
  const onCallerAbort = () => {
    callerAborted = true;
    controller.abort();
  };
  if (target.signal) {
    target.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const sendStreamRequest = async (effort: ReasoningEffort | undefined): Promise<Response> => {
      return fetch(`${target.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          ...sanitizeExtraHeaders(target.extraHeaders),
          Authorization: `Bearer ${target.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(
          buildStreamingRequestBody({
            modelName: target.modelName,
            providerKey: target.providerKey,
            messages,
            maxTokens: target.maxTokens ?? CHAT_MAX_OUTPUT_TOKENS,
            ...(effort ? { reasoningEffort: effort } : {}),
          }),
        ),
        redirect: 'manual',
        signal: controller.signal,
      });
    };

    let response: Response;
    try {
      response = await sendStreamRequest(target.reasoningEffort);
      // 推理强度是可选参数：服务商不认这个字段时会直接 400/422。此时去掉字段重试一次，
      // 让整轮对话照常进行（档位在本次回答中不生效），而不是让一个可选开关把请求打死。
      if (
        !response.ok &&
        target.reasoningEffort &&
        (response.status === 400 || response.status === 422)
      ) {
        await response.body?.cancel().catch(() => {});
        response = await sendStreamRequest(undefined);
      }
      // 限流（429）与 5xx 的重试统一交给上层（chat/service 的模型尝试循环），
      // 这里不再自旋：两层都按 3 次重试会让单个问题对上游发起 12 次请求，
      // 在限流场景下反而把配额打得更死。
      for (let attempt = 1; attempt <= CHAT_INLINE_RETRY_ATTEMPTS; attempt += 1) {
        if (response.ok || !isRetryableStatus(response.status)) {
          break;
        }
        await response.body?.cancel().catch(() => {});
        if (target.signal?.aborted) {
          throw cancelledError();
        }
        const delay =
          CHAT_RETRY_DELAYS_MS[Math.min(attempt - 1, CHAT_RETRY_DELAYS_MS.length - 1)] ?? 500;
        await sleep(delay);
        response = await sendStreamRequest(target.reasoningEffort);
      }
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (callerAborted || target.signal?.aborted) {
        throw cancelledError();
      }
      if (firstChunkTimedOut) {
        throw providerError({
          code: 'MODEL_UNAVAILABLE',
          message: '模型服务首字响应超时',
          retryable: true,
        });
      }
      throw providerError({
        code: 'MODEL_UNAVAILABLE',
        message: '无法连接模型服务，请检查服务地址与网络',
        retryable: true,
      });
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw statusFailure(response.status);
    }
    if (!response.body) {
      throw providerError({
        code: 'MODEL_UNAVAILABLE',
        message: '模型服务未返回流式响应',
        retryable: true,
      });
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let buffer = '';
    let totalBytes = 0;
    let sawPayload = false;
    let sawDone = false;

    while (!sawDone) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        if (callerAborted || target.signal?.aborted) {
          throw cancelledError();
        }
        if (firstChunkTimedOut) {
          throw providerError({
            code: 'MODEL_UNAVAILABLE',
            message: '模型服务首字响应超时',
            retryable: true,
          });
        }
        throw providerError({
          code: 'MODEL_UNAVAILABLE',
          message: '模型流式响应中断',
          retryable: true,
        });
      }
      if (readResult.done) {
        buffer += decoder.decode();
        break;
      }
      totalBytes += readResult.value.byteLength;
      if (totalBytes > MAX_STREAM_RESPONSE_BYTES) {
        throw providerError({
          code: 'MODEL_UNAVAILABLE',
          message: '模型服务流式响应过大，已终止生成',
          retryable: true,
        });
      }
      buffer += decoder.decode(readResult.value, { stream: true });

      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf('\n');
        if (!line.startsWith('data:')) {
          continue;
        }
        const data = line.slice(5).trim();
        if (!data) {
          continue;
        }
        if (data === '[DONE]') {
          sawDone = true;
          break;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          throw providerError({
            code: 'MODEL_UNAVAILABLE',
            message: '模型服务返回了无法解析的流式响应',
            retryable: true,
          });
        }
        if (sawPayload === false) {
          clearTimeout(firstChunkTimer);
        }
        sawPayload = true;
        if (isRecord(payload)) {
          const usage = normalizeUsage(payload.usage);
          if (usage) {
            yield { type: 'usage', usage };
          }
          const choices = Array.isArray(payload.choices) ? payload.choices : [];
          for (const choice of choices) {
            if (!isRecord(choice) || !isRecord(choice.delta)) {
              continue;
            }
            const delta = choice.delta;
            const reasoning = delta.reasoning_content;
            if (typeof reasoning === 'string' && reasoning.length > 0) {
              yield { type: 'reasoning', delta: reasoning };
            }
            const content = delta.content;
            if (typeof content === 'string' && content.length > 0) {
              yield { type: 'content', delta: content };
            }
          }
        }
      }
    }
    if (!sawPayload && !sawDone) {
      throw providerError({
        code: 'MODEL_UNAVAILABLE',
        message: '模型服务返回了空的流式响应',
        retryable: true,
      });
    }
  } finally {
    clearTimeout(firstChunkTimer);
    if (target.signal) {
      target.signal.removeEventListener('abort', onCallerAbort);
    }
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
