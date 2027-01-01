import 'server-only';
import type { ErrorCode } from '@/lib/errors/app_error';
import {
  DEFAULT_EMBEDDING_DIMENSION,
  isValidEmbeddingVector,
  resolveEmbeddingRequestConfig,
} from './embedding_dimension';
import {
  endpointProtocolNotAdaptedMessage,
  isEndpointProtocolReady,
  type ModelEndpointType,
} from './endpoints';
import {
  buildModelListProtocolRequest,
  buildProbeProtocolRequest,
  filterModelIdsForProvider,
  isAdaptedChatProtocol,
  parseModelListPayload,
  validateChatProbeResponse,
  type AdaptedChatProtocol,
} from './protocol_adapter';
import type { ModelType } from './validation';

export const DEFAULT_CONNECTION_TEST_TIMEOUT_MS = 30_000;
/** @deprecated Legacy constant; use per-model dimension config helpers instead. */
export const EMBEDDING_DIMENSION = DEFAULT_EMBEDDING_DIMENSION;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_MODEL_LIST_IDS = 500;
const MAX_GEMINI_LIST_PAGES = 10;

export interface ProviderConnectionTarget {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  modelType: ModelType;
  providerKey?: string;
  /** 目标端点协议；缺省按 OpenAI Chat 兼容端点（历史行为）。 */
  endpointType?: ModelEndpointType;
  embeddingDimension?: number | null;
  embeddingDimensionsSupported?: boolean | null;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}

export interface ProviderModelsOutcome {
  ok: boolean;
  model_ids: string[];
  error_code: ErrorCode | null;
  message: string;
  /** Upstream HTTP status when the provider answered with a non-2xx response. */
  http_status?: number | null;
}

export interface ProviderConnectionOutcome {
  ok: boolean;
  latency_ms: number;
  error_code: ErrorCode | null;
  message: string;
  /** Upstream HTTP status when the provider answered with a non-2xx response. */
  http_status?: number | null;
  /** Dimension observed in a successful embedding response, when applicable. */
  embedding_dimension?: number | null;
}

interface JsonRecord {
  [key: string]: unknown;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function latencySince(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

function failure(
  startedAt: number,
  errorCode: ErrorCode,
  message: string,
  httpStatus?: number,
): ProviderConnectionOutcome {
  return {
    ok: false,
    latency_ms: latencySince(startedAt),
    error_code: errorCode,
    message,
    ...(httpStatus !== undefined ? { http_status: httpStatus } : {}),
  };
}

async function readTextWithLimit(
  response: Response,
  maxBytes: number,
): Promise<{ text: string } | { tooLarge: true }> {
  if (!response.body) {
    return { text: '' };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder('utf-8', { fatal: false }).decode(buffer) };
}

function statusFailure(status: number): { code: ErrorCode; message: string } {
  if (status >= 300 && status < 400) {
    return {
      code: 'MODEL_CONFIG_INVALID',
      message: `服务地址返回重定向（HTTP ${status}），请直接填写最终 Base URL`,
    };
  }
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
    return {
      code: 'MODEL_CONFIG_INVALID',
      message: `服务商拒绝请求（HTTP ${status}），请检查 API Key、模型名称和 Base URL`,
    };
  }
  if (status === 429) {
    return {
      code: 'MODEL_UNAVAILABLE',
      message: '服务商限流（HTTP 429），请稍后重试',
    };
  }
  if (status >= 500) {
    return {
      code: 'MODEL_UNAVAILABLE',
      message: `模型服务暂时不可用（HTTP ${status}）`,
    };
  }
  return {
    code: 'MODEL_UNAVAILABLE',
    message: `模型服务返回异常状态（HTTP ${status}）`,
  };
}

function validateRerankPayload(payload: unknown): boolean {
  if (!isRecord(payload) || !Array.isArray(payload.results) || payload.results.length === 0) {
    return false;
  }
  return payload.results.every(
    (item) =>
      isRecord(item) &&
      typeof item.index === 'number' &&
      Number.isInteger(item.index) &&
      item.index >= 0 &&
      typeof item.relevance_score === 'number' &&
      Number.isFinite(item.relevance_score),
  );
}

function validateEmbeddingPayload(
  payload: unknown,
  expectedDimension: number | null,
): { ok: true; dimension: number } | { ok: false; code: ErrorCode; message: string } {
  if (!isRecord(payload) || !Array.isArray(payload.data) || payload.data.length === 0) {
    return { ok: false, code: 'MODEL_UNAVAILABLE', message: '模型服务返回了无效的 Embedding 响应' };
  }
  const first = payload.data[0];
  if (!isRecord(first) || !Array.isArray(first.embedding)) {
    return { ok: false, code: 'MODEL_UNAVAILABLE', message: '模型服务返回了无效的 Embedding 响应' };
  }
  const embedding = first.embedding;
  if (!embedding.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return { ok: false, code: 'MODEL_UNAVAILABLE', message: '模型服务返回了无效的 Embedding 数值' };
  }
  if (!isValidEmbeddingVector(embedding)) {
    return {
      ok: false,
      code: 'MODEL_UNAVAILABLE',
      message: '模型服务返回了无效的 Embedding 响应',
    };
  }
  if (expectedDimension !== null && embedding.length !== expectedDimension) {
    return {
      ok: false,
      code: 'MODEL_CONFIG_INVALID',
      message: `Embedding 响应维度不正确（期望 ${expectedDimension} 维，实际 ${embedding.length} 维）`,
    };
  }
  return { ok: true, dimension: embedding.length };
}

/**
 * Performs a single bounded connection probe against a provider. Request URL,
 * headers and body are generated by the shared protocol adapter so OpenAI Chat,
 * OpenAI Responses, Anthropic Messages and Gemini each hit their real endpoint.
 * Only the API key is sent upstream; response bodies and headers are never
 * echoed into errors, so callers can safely persist the message for UI.
 */
export async function testProviderConnection(
  target: ProviderConnectionTarget,
): Promise<ProviderConnectionOutcome> {
  const startedAt = performance.now();
  const timeoutMs = target.timeoutMs ?? DEFAULT_CONNECTION_TEST_TIMEOUT_MS;
  const embeddingConfig = resolveEmbeddingRequestConfig({
    embedding_dimension: target.embeddingDimension ?? null,
    embedding_dimensions_supported: target.embeddingDimensionsSupported ?? null,
  });
  const requestedEndpoint = target.endpointType ?? 'openai-chat';
  const chatEndpointType: AdaptedChatProtocol | null =
    target.modelType === 'chat'
      ? isAdaptedChatProtocol(requestedEndpoint)
        ? requestedEndpoint
        : null
      : isAdaptedChatProtocol(requestedEndpoint)
        ? requestedEndpoint
        : 'openai-chat';
  if (target.modelType !== 'embedding' && target.modelType !== 'rerank') {
    if (!isEndpointProtocolReady(requestedEndpoint) || !chatEndpointType) {
      return failure(
        startedAt,
        'MODEL_CONFIG_INVALID',
        endpointProtocolNotAdaptedMessage(requestedEndpoint),
      );
    }
  }
  const built = buildProbeProtocolRequest({
    endpointType: chatEndpointType ?? 'openai-chat',
    baseUrl: target.baseUrl,
    apiKey: target.apiKey,
    providerKey: target.providerKey,
    modelName: target.modelName,
    modelType:
      target.modelType === 'rerank'
        ? 'rerank'
        : target.modelType === 'embedding'
          ? 'embedding'
          : 'chat',
    embeddingDimensions: embeddingConfig.requestDimensions,
    extraHeaders: target.extraHeaders,
  });

  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;
  const onCallerAbort = () => {
    callerAborted = true;
    controller.abort();
  };
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  if (target.signal) {
    if (target.signal.aborted) {
      callerAborted = true;
      controller.abort();
    } else {
      target.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  try {
    const response = await fetch(built.url, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.body),
      redirect: 'manual',
      signal: controller.signal,
    });

    if (!response.ok) {
      const mapped = statusFailure(response.status);
      return failure(startedAt, mapped.code, mapped.message, response.status);
    }

    const read = await readTextWithLimit(response, MAX_RESPONSE_BYTES);
    if ('tooLarge' in read) {
      return failure(startedAt, 'MODEL_UNAVAILABLE', '模型服务响应过大，已终止测试');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(read.text);
    } catch {
      return failure(startedAt, 'MODEL_UNAVAILABLE', '模型服务返回了无法解析的响应');
    }

    if (target.modelType === 'chat') {
      if (!chatEndpointType || !validateChatProbeResponse(chatEndpointType, payload)) {
        return failure(startedAt, 'MODEL_UNAVAILABLE', '模型服务返回了无效的对话响应');
      }
    } else if (target.modelType === 'rerank') {
      if (!validateRerankPayload(payload)) {
        return failure(startedAt, 'MODEL_UNAVAILABLE', '模型服务返回了无效的 Rerank 响应');
      }
    } else if (target.modelType === 'embedding') {
      const embedded = validateEmbeddingPayload(payload, embeddingConfig.expectedDimension);
      if (!embedded.ok) {
        return failure(startedAt, embedded.code, embedded.message);
      }
      return {
        ok: true,
        latency_ms: latencySince(startedAt),
        error_code: null,
        message: '连接成功',
        embedding_dimension: embedded.dimension,
      };
    } else {
      return failure(startedAt, 'MODEL_CONFIG_INVALID', '该模型类型暂不支持连接测试');
    }

    return {
      ok: true,
      latency_ms: latencySince(startedAt),
      error_code: null,
      message: '连接成功',
    };
  } catch {
    if (timedOut) {
      return failure(startedAt, 'MODEL_UNAVAILABLE', '连接模型服务超时，请检查服务地址与网络');
    }
    if (callerAborted) {
      return failure(startedAt, 'MODEL_UNAVAILABLE', '测试请求已取消');
    }
    return failure(startedAt, 'MODEL_UNAVAILABLE', '无法连接模型服务，请检查服务地址与网络');
  } finally {
    clearTimeout(timer);
    if (target.signal) {
      target.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

/**
 * Lists model ids exposed by a provider using the protocol of its default chat
 * endpoint: OpenAI-style `GET /models` (Chat / Responses), Anthropic
 * `GET /v1/models?limit=1000`, Gemini `GET /v1beta/models` with pagination.
 * Bounded by timeout and response size; errors are sanitized like connection tests.
 */
export async function listProviderModels(target: {
  baseUrl: string;
  apiKey: string;
  providerKey?: string;
  endpointType?: ModelEndpointType;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}): Promise<ProviderModelsOutcome> {
  const startedAt = performance.now();
  void startedAt;
  const timeoutMs = target.timeoutMs ?? DEFAULT_CONNECTION_TEST_TIMEOUT_MS;
  const requestedEndpoint = target.endpointType ?? 'openai-chat';
  if (!isEndpointProtocolReady(requestedEndpoint) || !isAdaptedChatProtocol(requestedEndpoint)) {
    return {
      ok: false,
      model_ids: [],
      error_code: 'MODEL_CONFIG_INVALID',
      message: endpointProtocolNotAdaptedMessage(requestedEndpoint),
    };
  }
  const endpointType = requestedEndpoint;
  const requested = buildModelListProtocolRequest({
    endpointType,
    baseUrl: target.baseUrl,
    apiKey: target.apiKey,
    providerKey: target.providerKey,
    extraHeaders: target.extraHeaders,
  });
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  if (target.signal) {
    if (target.signal.aborted) controller.abort();
    else target.signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const modelIds: string[] = [];
    let pageToken: string | null = null;
    const seenTokens = new Set<string>();
    for (let page = 0; page < MAX_GEMINI_LIST_PAGES; page += 1) {
      const url =
        endpointType === 'gemini' && pageToken
          ? `${requested.url}${requested.url.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(pageToken)}`
          : requested.url;
      const response = await fetch(url, {
        method: 'GET',
        headers: requested.headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (!response.ok) {
        const mapped = statusFailure(response.status);
        return {
          ok: false,
          model_ids: [],
          error_code: mapped.code,
          message: mapped.message,
          http_status: response.status,
        };
      }
      const read = await readTextWithLimit(response, MAX_RESPONSE_BYTES * 4);
      if ('tooLarge' in read) {
        return {
          ok: false,
          model_ids: [],
          error_code: 'MODEL_UNAVAILABLE',
          message: '模型列表响应过大，已终止拉取',
        };
      }
      let payload: unknown;
      try {
        payload = JSON.parse(read.text);
      } catch {
        return {
          ok: false,
          model_ids: [],
          error_code: 'MODEL_UNAVAILABLE',
          message: '服务商返回了无法解析的模型列表',
        };
      }
      const ids = parseModelListPayload(endpointType, payload);
      if (!ids) {
        return {
          ok: false,
          model_ids: [],
          error_code: 'MODEL_UNAVAILABLE',
          message: '服务商返回了无效的模型列表格式',
        };
      }
      const filtered = filterModelIdsForProvider(endpointType, target.providerKey, ids);
      for (const id of filtered) {
        if (!modelIds.includes(id)) modelIds.push(id);
        if (modelIds.length >= MAX_MODEL_LIST_IDS) break;
      }
      if (modelIds.length >= MAX_MODEL_LIST_IDS) break;
      if (endpointType !== 'gemini' || !isRecord(payload)) break;
      const next = typeof payload.nextPageToken === 'string' ? payload.nextPageToken.trim() : '';
      if (!next) break;
      if (seenTokens.has(next)) {
        return {
          ok: false,
          model_ids: [],
          error_code: 'MODEL_UNAVAILABLE',
          message: '服务商分页游标重复，已终止拉取',
        };
      }
      seenTokens.add(next);
      pageToken = next;
    }
    return { ok: true, model_ids: modelIds, error_code: null, message: '' };
  } catch {
    return {
      ok: false,
      model_ids: [],
      error_code: 'MODEL_UNAVAILABLE',
      message: timedOut ? '拉取模型列表超时' : '无法连接服务商拉取模型列表',
    };
  } finally {
    clearTimeout(timer);
    if (target.signal) target.signal.removeEventListener('abort', onAbort);
  }
}
