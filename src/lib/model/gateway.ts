import 'server-only';
import type { ReasoningEffort } from '@/lib/model/validation';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { streamChatCompletion, type ChatMessage, type ChatStreamEvent } from './chat_client';
import { EmbeddingRequestTooLargeError, requestEmbeddingBatch } from './embedding_client';
import { EMBEDDING_DIMENSION } from './provider_client';
import { resolveBoundModel } from './service';
import { recordUsageEvent } from '@/lib/usage/record';

export const DEFAULT_EMBEDDING_BATCH_SIZE = 16;

export interface EmbedTextsOptions {
  signal?: AbortSignal;
  batchSize?: number;
  onBatch?: (progress: { completed: number; total: number }) => void | Promise<void>;
}

async function requestBatchWithSplit(input: {
  userId: string;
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
  const startedAt = Date.now();
  try {
    const result = await requestEmbeddingBatch(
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
    await recordUsageEvent({
      userId: input.userId,
      providerKey: input.providerKey,
      modelName: input.modelName,
      operation: 'embedding',
      status: 'success',
      promptTokens: result.usage?.promptTokens ?? 0,
      latencyMs: Date.now() - startedAt,
    });
    return result.vectors;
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
      await recordUsageEvent({
        userId: input.userId,
        providerKey: input.providerKey,
        modelName: input.modelName,
        operation: 'embedding',
        status: 'failed',
        latencyMs: Date.now() - startedAt,
      });
      throw new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: 'Embedding 请求体过大，无法向量化单个分块',
        status: 503,
        details: { retryable: false },
      });
    }
    await recordUsageEvent({
      userId: input.userId,
      providerKey: input.providerKey,
      modelName: input.modelName,
      operation: 'embedding',
      status: 'failed',
      latencyMs: Date.now() - startedAt,
    });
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
      userId,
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

export interface ChatBindingInfo {
  binding_key: 'chat' | 'fallback_chat';
  model_id: string;
  model_name: string;
  provider_key: string;
  service_id: string;
}

export interface ChatStreamOptions {
  signal?: AbortSignal;
  maxTokens?: number;
  firstChunkTimeoutMs?: number;
  /** Forwarded to the provider as `reasoning_effort`; omitted keeps provider default. */
  reasoningEffort?: ReasoningEffort;
}

/** Resolves a chat binding's safe metadata without exposing its credential. */
export async function resolveChatBinding(
  userId: string,
  bindingKey: 'chat' | 'fallback_chat',
): Promise<ChatBindingInfo> {
  const model = await resolveBoundModel(userId, bindingKey);
  if (model.model_type !== 'chat') {
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '尚未配置可用的对话模型，请先在模型服务中完成配置',
      status: 503,
    });
  }
  return {
    binding_key: bindingKey,
    model_id: model.model_id,
    model_name: model.model_name,
    provider_key: model.provider_key,
    service_id: model.service_id,
  };
}

/**
 * Streams a chat completion using the user's current chat binding. The bound
 * model is resolved on every call so binding updates apply to new requests.
 */
export async function* streamChat(
  userId: string,
  bindingKey: 'chat' | 'fallback_chat',
  messages: ChatMessage[],
  options: ChatStreamOptions = {},
): AsyncGenerator<ChatStreamEvent, void, void> {
  const model = await resolveBoundModel(userId, bindingKey);
  if (model.model_type !== 'chat') {
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '尚未配置可用的对话模型，请先在模型服务中完成配置',
      status: 503,
    });
  }
  yield* streamChatCompletion(
    {
      baseUrl: model.base_url,
      apiKey: model.api_key,
      modelName: model.model_name,
      providerKey: model.provider_key,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
      ...(options.firstChunkTimeoutMs !== undefined
        ? { firstChunkTimeoutMs: options.firstChunkTimeoutMs }
        : {}),
      ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    },
    messages,
  );
}

/** Explicit model gateway boundary used by server-side workers and features. */
export const ModelGateway = {
  embedTexts,
  resolveChatBinding,
  streamChat,
} as const;
