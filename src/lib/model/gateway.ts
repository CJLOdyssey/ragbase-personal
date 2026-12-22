import 'server-only';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { EmbeddingRequestTooLargeError, requestEmbeddingBatch } from './embedding_client';
import { EMBEDDING_DIMENSION } from './provider_client';
import { resolveBoundModel } from './service';

export const DEFAULT_EMBEDDING_BATCH_SIZE = 16;

export interface EmbedTextsOptions {
  signal?: AbortSignal;
  batchSize?: number;
  onBatch?: (progress: { completed: number; total: number }) => void | Promise<void>;
}

async function requestBatchWithSplit(input: {
  baseUrl: string;
  apiKey: string;
  modelName: string;
  providerKey: string;
  signal?: AbortSignal;
  batch: string[];
}): Promise<number[][]> {
  if (input.signal?.aborted) {
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: 'Embedding 请求已取消',
      status: 503,
      details: { retryable: false, cancelled: true },
    });
  }
  try {
    return await requestEmbeddingBatch(
      {
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        modelName: input.modelName,
        providerKey: input.providerKey,
        dimensions: EMBEDDING_DIMENSION,
        ...(input.signal ? { signal: input.signal } : {}),
      },
      input.batch,
    );
  } catch (error) {
    if (error instanceof EmbeddingRequestTooLargeError && input.batch.length > 1) {
      const middle = Math.ceil(input.batch.length / 2);
      const left = await requestBatchWithSplit({
        ...input,
        batch: input.batch.slice(0, middle),
      });
      const right = await requestBatchWithSplit({
        ...input,
        batch: input.batch.slice(middle),
      });
      return [...left, ...right];
    }
    if (error instanceof EmbeddingRequestTooLargeError) {
      throw new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: 'Embedding 请求体过大，无法向量化单个分块',
        status: 503,
        details: { retryable: false },
      });
    }
    throw error;
  }
}

/**
 * Resolves the user's current embedding binding, embeds texts in batches and
 * returns vectors in input order.
 *
 * The bound model is read from PostgreSQL on every call so binding changes take
 * effect immediately. The API key resolves and decrypts only inside the model
 * service; callers receive vectors, never credentials. If a provider rejects an
 * oversized batch with HTTP 413, the batch is split recursively.
 */
export async function embedTexts(
  userId: string,
  inputs: readonly string[],
  options: EmbedTextsOptions = {},
): Promise<number[][]> {
  if (inputs.length === 0) {
    return [];
  }
  const model = await resolveBoundModel(userId, 'embedding');
  if (model.model_type !== 'embedding') {
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '尚未配置可用的 Embedding 模型，请先在模型服务中完成配置',
      status: 503,
    });
  }
  const configuredBatchSize = getServerConfig().rag.embeddingBatchSize;
  const batchSize = Math.max(
    1,
    Math.min(64, options.batchSize ?? configuredBatchSize ?? DEFAULT_EMBEDDING_BATCH_SIZE),
  );
  const results: number[][] = [];
  for (let offset = 0; offset < inputs.length; offset += batchSize) {
    const batch = inputs.slice(offset, offset + batchSize);
    const vectors = await requestBatchWithSplit({
      baseUrl: model.base_url,
      apiKey: model.api_key,
      modelName: model.model_name,
      providerKey: model.provider_key,
      ...(options.signal ? { signal: options.signal } : {}),
      batch: [...batch],
    });
    results.push(...vectors);
    if (options.onBatch) {
      await options.onBatch({ completed: results.length, total: inputs.length });
    }
  }
  return results;
}

/** Explicit model gateway boundary used by server-side workers and features. */
export const ModelGateway = {
  embedTexts,
} as const;
