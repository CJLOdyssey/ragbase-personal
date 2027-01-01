import 'server-only';
import type { ReasoningEffort } from '@/lib/model/validation';
import { AppError } from '@/lib/errors/app_error';
import {
  endpointProtocolNotAdaptedMessage,
  isEndpointProtocolReady,
  type ModelEndpointType,
} from './endpoints';
import {
  buildChatProtocolRequest,
  isAdaptedChatProtocol,
  parseChatResponse,
  parseStreamEventPayload,
  type AdaptedChatProtocol,
} from './protocol_adapter';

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
  /** 端点协议；缺省按 OpenAI Chat 兼容协议（历史行为）。 */
  endpointType?: ModelEndpointType;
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

/** 同一轮回答会分段上报 usage（如 Anthropic message_start/message_delta），逐字段取最大值合并。 */
function mergeChatUsage(previous: ChatUsage | null, next: ChatUsage): ChatUsage {
  if (!previous) return next;
  const previousCached = previous.cached_tokens ?? null;
  const nextCached = next.cached_tokens ?? null;
  return {
    prompt_tokens: Math.max(previous.prompt_tokens, next.prompt_tokens),
    completion_tokens: Math.max(previous.completion_tokens, next.completion_tokens),
    reasoning_tokens: Math.max(previous.reasoning_tokens, next.reasoning_tokens),
    cached_tokens: nextCached === null ? previousCached : Math.max(previousCached ?? 0, nextCached),
  };
}

function providerError(input: {
  code: 'MODEL_CONFIG_INVALID' | 'MODEL_UNAVAILABLE';
  message: string;
  retryable: boolean;
  cancelled?: boolean;
  upstreamStatus?: number;
}): AppError {
  return new AppError({
    code: input.code,
    message: input.message,
    status: 503,
    details: {
      retryable: input.retryable,
      ...(input.cancelled ? { cancelled: true } : {}),
      ...(input.upstreamStatus !== undefined ? { upstream_status: input.upstreamStatus } : {}),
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
      upstreamStatus: status,
    });
  }
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
    return providerError({
      code: 'MODEL_CONFIG_INVALID',
      message: `服务商拒绝请求（HTTP ${status}），请检查 API Key、模型名称和 Base URL`,
      retryable: false,
      upstreamStatus: status,
    });
  }
  if (status === 429) {
    return providerError({
      code: 'MODEL_UNAVAILABLE',
      message: '服务商限流（HTTP 429），请稍后重试',
      retryable: true,
      upstreamStatus: status,
    });
  }
  return providerError({
    code: 'MODEL_UNAVAILABLE',
    message: `模型服务暂时不可用（HTTP ${status}）`,
    retryable: true,
    upstreamStatus: status,
  });
}

/** 解析目标端点协议；未适配（图像端点等）时抛出统一配置错误，不静默回退。 */
function resolveChatProtocol(target: ChatStreamTarget): AdaptedChatProtocol {
  const requested = target.endpointType ?? 'openai-chat';
  if (!isEndpointProtocolReady(requested) || !isAdaptedChatProtocol(requested)) {
    throw new AppError({
      code: 'MODEL_CONFIG_INVALID',
      message: endpointProtocolNotAdaptedMessage(requested),
      status: 503,
      details: { retryable: false },
    });
  }
  return requested;
}

function buildProtocolRequest(input: {
  endpointType: AdaptedChatProtocol;
  target: ChatStreamTarget;
  messages: ChatMessage[];
  stream: boolean;
  reasoningEffort?: ReasoningEffort;
}) {
  return buildChatProtocolRequest({
    endpointType: input.endpointType,
    baseUrl: input.target.baseUrl,
    apiKey: input.target.apiKey,
    providerKey: input.target.providerKey,
    modelName: input.target.modelName,
    messages: input.messages,
    maxTokens: input.target.maxTokens ?? CHAT_MAX_OUTPUT_TOKENS,
    stream: input.stream,
    ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
    ...(input.target.extraHeaders ? { extraHeaders: input.target.extraHeaders } : {}),
  });
}

async function* streamChatCompletionNonStreaming(
  endpointType: AdaptedChatProtocol,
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
    const built = buildProtocolRequest({
      endpointType,
      target,
      messages,
      stream: false,
      ...(target.reasoningEffort !== undefined ? { reasoningEffort: target.reasoningEffort } : {}),
    });
    const response = await fetch(built.url, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.body),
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
    const parsed = parseChatResponse(endpointType, payload);
    if (!parsed) {
      throw new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: '模型服务返回了无效的对话响应',
        status: 502,
      });
    }
    if (parsed.content) {
      yield { type: 'content', delta: parsed.content };
    }
    if (parsed.reasoning) {
      yield { type: 'reasoning', delta: parsed.reasoning };
    }
    if (parsed.usage) {
      yield { type: 'usage', usage: parsed.usage };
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

/**
 * Streams one chat completion over real HTTP/SSE using the protocol adapter
 * for the resolved endpoint protocol (OpenAI Chat, OpenAI Responses, Anthropic
 * Messages, Gemini).
 *
 * The first chunk carries a bounded connection/first-token timeout; the caller
 * owns the overall phase budget and cancellation signal. Credentials and raw
 * provider bodies never enter thrown errors.
 */
export async function* streamChatCompletion(
  target: ChatStreamTarget,
  messages: ChatMessage[],
): AsyncGenerator<ChatStreamEvent, void, void> {
  if (target.signal?.aborted) {
    throw cancelledError();
  }
  const endpointType = resolveChatProtocol(target);
  if (target.streamEnabled === false) {
    yield* streamChatCompletionNonStreaming(endpointType, target, messages);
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
      const built = buildProtocolRequest({
        endpointType,
        target,
        messages,
        stream: true,
        ...(effort !== undefined ? { reasoningEffort: effort } : {}),
      });
      return fetch(built.url, {
        method: 'POST',
        headers: built.headers,
        body: JSON.stringify(built.body),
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
    let lastUsage: ChatUsage | null = null;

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
        const event = parseStreamEventPayload(endpointType, payload);
        if (!event) {
          continue;
        }
        if (event.error) {
          throw providerError({
            code: 'MODEL_UNAVAILABLE',
            message: `模型服务在流式响应中返回错误：${event.error}`,
            retryable: false,
          });
        }
        if (event.reasoning) {
          yield { type: 'reasoning', delta: event.reasoning };
        }
        if (event.content) {
          yield { type: 'content', delta: event.content };
        }
        if (event.usage) {
          lastUsage = mergeChatUsage(lastUsage, event.usage);
          yield { type: 'usage', usage: lastUsage };
        }
        if (event.done) {
          sawDone = true;
          break;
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
