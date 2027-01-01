import 'server-only';
import { AppError } from '@/lib/errors/app_error';
import { DEFAULT_EMBEDDING_DIMENSION, isValidEmbeddingVector } from './embedding_dimension';

export const EMBEDDING_REQUEST_TIMEOUT_MS = 60_000;
export const MAX_EMBEDDING_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Token accounting reported by the provider; null when the provider omits it. */
export interface EmbeddingUsage {
  promptTokens: number;
  totalTokens: number;
}

export interface EmbeddingBatchResult {
  vectors: number[][];
  usage: EmbeddingUsage | null;
}

export interface EmbeddingRequestTarget {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  providerKey?: string;
  /** Requested/expected dimension. `null` omits `dimensions` and auto-detects. */
  dimensions?: number | null;
  /** When false the `dimensions` request field is never sent. */
  dimensionsSupported?: boolean;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  signal?: AbortSignal;
}

interface JsonRecord {
  [key: string]: unknown;
}

/** Upstream rejected a batch as too large; callers may retry with smaller batches. */
export class EmbeddingRequestTooLargeError extends Error {
  constructor() {
    super('Embedding batch too large');
    this.name = 'EmbeddingRequestTooLargeError';
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function embeddingError(
  code: 'MODEL_CONFIG_INVALID' | 'MODEL_UNAVAILABLE',
  message: string,
  retryable: boolean,
  extra?: Record<string, unknown>,
): AppError {
  return new AppError({
    code,
    message,
    status: code === 'MODEL_CONFIG_INVALID' ? 400 : 503,
    details: { retryable, ...extra },
  });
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

function statusError(status: number): AppError {
  if (status === 413) {
    return embeddingError('MODEL_UNAVAILABLE', 'Embedding 请求体过大，请减小批量', false);
  }
  if (status >= 300 && status < 400) {
    return embeddingError(
      'MODEL_CONFIG_INVALID',
      `服务地址返回重定向（HTTP ${status}），请直接填写最终 Base URL`,
      false,
      { upstream_status: status },
    );
  }
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
    return embeddingError(
      'MODEL_CONFIG_INVALID',
      `服务商拒绝请求（HTTP ${status}），请检查 API Key、模型名称和 Base URL`,
      false,
      { upstream_status: status },
    );
  }
  if (status === 429) {
    return embeddingError('MODEL_UNAVAILABLE', '服务商限流（HTTP 429），请稍后重试', true, {
      upstream_status: status,
    });
  }
  if (status >= 500) {
    return embeddingError('MODEL_UNAVAILABLE', `模型服务暂时不可用（HTTP ${status}）`, true, {
      upstream_status: status,
    });
  }
  return embeddingError('MODEL_UNAVAILABLE', `模型服务返回异常状态（HTTP ${status}）`, true, {
    upstream_status: status,
  });
}

function parseUsage(payload: unknown): EmbeddingUsage | null {
  if (!isRecord(payload)) {
    return null;
  }
  const raw = payload.usage;
  if (!isRecord(raw)) {
    return null;
  }
  const prompt = raw.prompt_tokens;
  const total = raw.total_tokens;
  const promptTokens =
    typeof prompt === 'number' && Number.isFinite(prompt) ? Math.max(0, prompt) : null;
  const totalTokens =
    typeof total === 'number' && Number.isFinite(total) ? Math.max(0, total) : null;
  if (promptTokens === null && totalTokens === null) {
    return null;
  }
  const resolvedPrompt = promptTokens ?? totalTokens ?? 0;
  const resolvedTotal = totalTokens ?? resolvedPrompt;
  return { promptTokens: resolvedPrompt, totalTokens: resolvedTotal };
}

function parseVectors(
  payload: unknown,
  expectedCount: number,
  expectedDimension: number | null,
): number[][] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 响应', true);
  }
  if (payload.data.length !== expectedCount) {
    throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 响应', true);
  }
  const vectors: Array<number[] | undefined> = new Array(expectedCount);
  let resolvedDimension = expectedDimension;
  for (let position = 0; position < payload.data.length; position += 1) {
    const rawItem: unknown = payload.data[position];
    if (!isRecord(rawItem) || !Array.isArray(rawItem.embedding)) {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 响应', true);
    }
    const rawIndex: unknown = rawItem.index;
    const index: number = typeof rawIndex === 'number' ? rawIndex : position;
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= expectedCount ||
      vectors[index] !== undefined
    ) {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 响应', true);
    }
    const embedding: unknown[] = rawItem.embedding;
    if (!embedding.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 数值', true);
    }
    if (!isValidEmbeddingVector(embedding)) {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 响应', true);
    }
    if (resolvedDimension === null) {
      resolvedDimension = embedding.length;
    }
    if (embedding.length !== resolvedDimension) {
      throw embeddingError(
        'MODEL_CONFIG_INVALID',
        `Embedding 响应维度不正确（期望 ${resolvedDimension} 维，实际 ${embedding.length} 维）`,
        false,
      );
    }
    vectors[index] = embedding as number[];
  }
  const result: number[][] = [];
  for (let index = 0; index < expectedCount; index += 1) {
    const vector = vectors[index];
    if (!vector) {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无效的 Embedding 响应', true);
    }
    result.push(vector);
  }
  return result;
}

/**
 * Requests one OpenAI-compatible embedding batch with an explicit dimension.
 *
 * The request is bounded by a total timeout and an optional cancellation
 * signal. Error messages never include the API key, request headers or upstream
 * response bodies; non-retryable failures are marked in `details.retryable`.
 */
export async function requestEmbeddingBatch(
  target: EmbeddingRequestTarget,
  inputs: readonly string[],
): Promise<EmbeddingBatchResult> {
  const configuredDimension =
    target.dimensions === undefined ? DEFAULT_EMBEDDING_DIMENSION : target.dimensions;
  const sendDimensions =
    configuredDimension !== null && target.dimensionsSupported !== false
      ? configuredDimension
      : null;
  const expectedDimension = configuredDimension;
  const timeoutMs = target.timeoutMs ?? EMBEDDING_REQUEST_TIMEOUT_MS;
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
    const response = await fetch(`${target.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        ...Object.fromEntries(
          Object.entries(target.extraHeaders ?? {}).filter(
            ([name, value]) =>
              !['authorization', 'content-type', 'accept', 'host', 'content-length'].includes(
                name.toLowerCase(),
              ) && !/[\r\n\u0000]/.test(value),
          ),
        ),
        Authorization: `Bearer ${target.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: target.modelName,
        input: [...inputs],
        ...(sendDimensions !== null ? { dimensions: sendDimensions } : {}),
      }),
      redirect: 'manual',
      signal: controller.signal,
    });

    if (response.status === 413) {
      await response.body?.cancel().catch(() => {});
      throw new EmbeddingRequestTooLargeError();
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw statusError(response.status);
    }

    const read = await readTextWithLimit(response, MAX_EMBEDDING_RESPONSE_BYTES);
    if ('tooLarge' in read) {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务响应过大，已终止处理', true);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(read.text);
    } catch {
      throw embeddingError('MODEL_UNAVAILABLE', '模型服务返回了无法解析的响应', true);
    }
    return {
      vectors: parseVectors(payload, inputs.length, expectedDimension),
      usage: parseUsage(payload),
    };
  } catch (error) {
    if (
      error instanceof EmbeddingRequestTooLargeError ||
      (error instanceof AppError && error.code.startsWith('MODEL_'))
    ) {
      throw error;
    }
    if (timedOut) {
      throw embeddingError('MODEL_UNAVAILABLE', '调用 Embedding 服务超时，请稍后重试', true);
    }
    if (callerAborted) {
      throw embeddingError('MODEL_UNAVAILABLE', 'Embedding 请求已取消', false, {
        cancelled: true,
      });
    }
    throw embeddingError('MODEL_UNAVAILABLE', '无法连接模型服务，请检查服务地址与网络', true);
  } finally {
    clearTimeout(timer);
    if (target.signal) {
      target.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}
