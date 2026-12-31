import 'server-only';
import type { ErrorCode } from '@/lib/errors/app_error';
import {
  DEFAULT_EMBEDDING_DIMENSION,
  isValidEmbeddingVector,
  resolveEmbeddingRequestConfig,
} from './embedding_dimension';
import type { ModelType } from './validation';

export const DEFAULT_CONNECTION_TEST_TIMEOUT_MS = 30_000;
/** @deprecated Legacy constant; use per-model dimension config helpers instead. */
export const EMBEDDING_DIMENSION = DEFAULT_EMBEDDING_DIMENSION;
const MAX_RESPONSE_BYTES = 1024 * 1024;

export interface ProviderConnectionTarget {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  modelType: ModelType;
  providerKey?: string;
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
}

export interface ProviderConnectionOutcome {
  ok: boolean;
  latency_ms: number;
  error_code: ErrorCode | null;
  message: string;
  /** Dimension observed in a successful embedding response, when applicable. */
  embedding_dimension?: number | null;
}

interface JsonRecord {
  [key: string]: unknown;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const RESERVED_HEADERS = new Set([
  'authorization',
  'content-type',
  'accept',
  'host',
  'content-length',
]);

function mergeExtraHeaders(extra: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!extra) return out;
  for (const [name, value] of Object.entries(extra)) {
    if (!name || RESERVED_HEADERS.has(name.toLowerCase())) continue;
    if (/[\r\n\u0000]/.test(value)) continue;
    out[name] = value;
  }
  return out;
}

function latencySince(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

function failure(
  startedAt: number,
  errorCode: ErrorCode,
  message: string,
): ProviderConnectionOutcome {
  return {
    ok: false,
    latency_ms: latencySince(startedAt),
    error_code: errorCode,
    message,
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

function buildChatRequest(modelName: string, providerKey?: string): Record<string, unknown> {
  const tokenLimitField = providerKey === 'teleai' ? 'max_completion_tokens' : 'max_tokens';
  return {
    model: modelName,
    messages: [{ role: 'user', content: 'ping' }],
    stream: false,
    [tokenLimitField]: 16,
  };
}

function validateChatPayload(payload: unknown): boolean {
  return isRecord(payload) && Array.isArray(payload.choices) && payload.choices.length > 0;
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
 * Performs a single bounded OpenAI-compatible connection probe against a
 * provider. Only the API key is sent upstream; response bodies and headers are
 * never echoed into errors, so callers can safely persist the message for UI.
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
  const endpoint =
    target.modelType === 'chat'
      ? `${target.baseUrl}/chat/completions`
      : target.modelType === 'rerank'
        ? `${target.baseUrl}/rerank`
        : `${target.baseUrl}/embeddings`;
  const requestBody =
    target.modelType === 'chat'
      ? buildChatRequest(target.modelName, target.providerKey)
      : target.modelType === 'rerank'
        ? { model: target.modelName, query: 'ping', documents: ['ping'], top_n: 1 }
        : {
            model: target.modelName,
            input: ['ping'],
            ...(embeddingConfig.requestDimensions !== null
              ? { dimensions: embeddingConfig.requestDimensions }
              : {}),
          };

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
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...mergeExtraHeaders(target.extraHeaders),
        Authorization: `Bearer ${target.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(requestBody),
      redirect: 'manual',
      signal: controller.signal,
    });

    if (!response.ok) {
      const mapped = statusFailure(response.status);
      return failure(startedAt, mapped.code, mapped.message);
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
      if (!validateChatPayload(payload)) {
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
 * Lists model ids exposed by an OpenAI-compatible provider (`GET /models`).
 * Bounded by timeout and response size; errors are sanitized like connection tests.
 */
export async function listProviderModels(target: {
  baseUrl: string;
  apiKey: string;
  providerKey?: string;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}): Promise<ProviderModelsOutcome> {
  const startedAt = performance.now();
  const timeoutMs = target.timeoutMs ?? DEFAULT_CONNECTION_TEST_TIMEOUT_MS;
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
    const response = await fetch(`${target.baseUrl}/models`, {
      method: 'GET',
      headers: {
        ...mergeExtraHeaders(target.extraHeaders),
        Authorization: `Bearer ${target.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!response.ok) {
      const mapped = statusFailure(response.status);
      return { ok: false, model_ids: [], error_code: mapped.code, message: mapped.message };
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
    const list =
      isRecord(payload) && Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload)
          ? payload
          : null;
    if (!list) {
      return {
        ok: false,
        model_ids: [],
        error_code: 'MODEL_UNAVAILABLE',
        message: '服务商返回了无效的模型列表格式',
      };
    }
    const modelIds: string[] = [];
    for (const item of list) {
      if (isRecord(item) && typeof item.id === 'string' && item.id.trim()) {
        modelIds.push(item.id.trim());
      }
      if (modelIds.length >= 500) break;
    }
    void startedAt;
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
