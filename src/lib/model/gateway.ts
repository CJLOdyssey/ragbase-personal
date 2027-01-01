import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import type { ReasoningEffort } from '@/lib/model/validation';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { models } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { streamChatCompletion, type ChatMessage, type ChatStreamEvent } from './chat_client';
import { EmbeddingRequestTooLargeError, requestEmbeddingBatch } from './embedding_client';
import { resolveEmbeddingRequestConfig } from './embedding_dimension';
import { isKeyRotationError, streamWithKeyRotation, withKeyRotation } from './key_rotation';
import { resolveModelById, type ResolvedModelConfig } from './service';
import { resolveAutoSelectedModel } from './auto_select';
import { recordUsageEvent } from '@/lib/usage/record';

export const DEFAULT_EMBEDDING_BATCH_SIZE = 16;

export interface EmbedTextsOptions {
  signal?: AbortSignal;
  batchSize?: number;
  onBatch?: (progress: { completed: number; total: number }) => void | Promise<void>;
}

interface BatchEmbeddingOutcome {
  vectors: number[][];
  dimensionsRejected: boolean;
}

async function persistEmbeddingModelMeta(
  userId: string,
  modelId: string,
  patch: { embeddingDimension?: number; embeddingDimensionsSupported?: boolean },
): Promise<void> {
  const updates: Partial<typeof models.$inferInsert> = {};
  if (patch.embeddingDimension !== undefined) {
    updates.embeddingDimension = patch.embeddingDimension;
  }
  if (patch.embeddingDimensionsSupported !== undefined) {
    updates.embeddingDimensionsSupported = patch.embeddingDimensionsSupported;
  }
  if (Object.keys(updates).length === 0) return;
  try {
    await getDb()
      .update(models)
      .set(updates)
      .where(and(eq(models.id, modelId), eq(models.userId, userId), isNull(models.deletedAt)));
  } catch {
    // Metadata persistence is best-effort; embedding results stay valid.
  }
}

async function requestBatchWithSplit(input: {
  userId: string;
  baseUrl: string;
  apiKeys: string[];
  modelName: string;
  providerKey: string;
  dimensions: number | null;
  dimensionsSupported: boolean;
  expectedDimension: number | null;
  strictExpectedDimension: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  batch: string[];
}): Promise<BatchEmbeddingOutcome> {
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
    const attemptWithKey = async (apiKey: string): Promise<BatchEmbeddingOutcome> => {
      const target = {
        baseUrl: input.baseUrl,
        apiKey,
        modelName: input.modelName,
        providerKey: input.providerKey,
        dimensions: input.dimensions,
        dimensionsSupported: input.dimensionsSupported,
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.extraHeaders ? { extraHeaders: input.extraHeaders } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
      };
      try {
        const result = await requestEmbeddingBatch(target, input.batch);
        return { vectors: result.vectors, dimensionsRejected: false };
      } catch (error) {
        const sentDimensions = input.dimensions !== null && input.dimensionsSupported;
        if (
          sentDimensions &&
          error instanceof AppError &&
          error.code === 'MODEL_CONFIG_INVALID' &&
          !isKeyRotationError(error)
        ) {
          const retry = await requestEmbeddingBatch(
            { ...target, dimensions: null, dimensionsSupported: false },
            input.batch,
          );
          return { vectors: retry.vectors, dimensionsRejected: true };
        }
        throw error;
      }
    };
    const { vectors, dimensionsRejected } = await withKeyRotation(input.apiKeys, attemptWithKey);
    if (
      input.expectedDimension !== null &&
      (!dimensionsRejected || input.strictExpectedDimension) &&
      vectors.some((vector) => vector.length !== input.expectedDimension)
    ) {
      throw new AppError({
        code: 'MODEL_CONFIG_INVALID',
        message: `Embedding 响应维度不正确（期望 ${input.expectedDimension} 维，实际 ${vectors[0]?.length ?? 0} 维）`,
        status: 400,
        details: { retryable: false },
      });
    }
    await recordUsageEvent({
      userId: input.userId,
      providerKey: input.providerKey,
      modelName: input.modelName,
      operation: 'embedding',
      status: 'success',
      promptTokens: 0,
      latencyMs: Date.now() - startedAt,
    });
    return { vectors, dimensionsRejected };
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
      return {
        vectors: [...left.vectors, ...right.vectors],
        dimensionsRejected: left.dimensionsRejected || right.dimensionsRejected,
      };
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
 * Embeds texts with the deterministically auto-selected embedding model.
 * Knowledge-base paths must resolve the KB's pinned index model instead.
 */
/** Embeds inputs with an explicit resolved model (used by KB-bound models). */
export async function embedTextsWithModel(
  userId: string,
  model: ResolvedModelConfig,
  inputs: readonly string[],
  options: EmbedTextsOptions = {},
): Promise<number[][]> {
  if (inputs.length === 0) {
    return [];
  }
  if (model.model_type !== 'embedding') {
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '知识库绑定的索引模型不是可用的 Embedding 模型',
      status: 503,
    });
  }
  const configuredBatchSize = getServerConfig().rag.embeddingBatchSize;
  const batchSize = Math.max(
    1,
    Math.min(64, options.batchSize ?? configuredBatchSize ?? DEFAULT_EMBEDDING_BATCH_SIZE),
  );
  const requestConfig = resolveEmbeddingRequestConfig({
    embedding_dimension: model.embedding_dimension ?? null,
    embedding_dimensions_supported: model.embedding_dimensions_supported ?? null,
  });
  const results: number[][] = [];
  let dimensionsRejected = false;
  for (let offset = 0; offset < inputs.length; offset += batchSize) {
    const batch = inputs.slice(offset, offset + batchSize);
    const outcome = await requestBatchWithSplit({
      userId,
      baseUrl: model.base_url,
      apiKeys: model.api_keys,
      modelName: model.model_name,
      providerKey: model.provider_key,
      dimensions: requestConfig.requestDimensions,
      dimensionsSupported: model.embedding_dimensions_supported !== false,
      expectedDimension: requestConfig.expectedDimension,
      strictExpectedDimension: model.embedding_dimension != null,
      ...(model.request_timeout_seconds ? { timeoutMs: model.request_timeout_seconds * 1000 } : {}),
      ...(Object.keys(model.custom_headers ?? {}).length > 0
        ? { extraHeaders: model.custom_headers }
        : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      batch: [...batch],
    });
    dimensionsRejected = dimensionsRejected || outcome.dimensionsRejected;
    results.push(...outcome.vectors);
    if (options.onBatch) {
      await options.onBatch({ completed: results.length, total: inputs.length });
    }
  }
  if (results.length > 0) {
    const detectedDimension = results[0]!.length;
    if (results.some((vector) => vector.length !== detectedDimension)) {
      throw new AppError({
        code: 'MODEL_CONFIG_INVALID',
        message: 'Embedding 服务返回了不一致的向量维度，请检查模型配置',
        status: 400,
        details: { retryable: false },
      });
    }
    if (dimensionsRejected) {
      await persistEmbeddingModelMeta(userId, model.model_id, {
        embeddingDimensionsSupported: false,
        ...(model.embedding_dimension == null ? { embeddingDimension: detectedDimension } : {}),
      });
    } else if (model.embedding_dimension == null) {
      // Probe mode / legacy default: remember the dimension observed from the provider.
      await persistEmbeddingModelMeta(userId, model.model_id, {
        embeddingDimension: detectedDimension,
      });
    }
  }
  return results;
}

export async function embedTexts(
  userId: string,
  inputs: readonly string[],
  options: EmbedTextsOptions = {},
): Promise<number[][]> {
  if (inputs.length === 0) {
    return [];
  }
  const model = await resolveAutoSelectedModel(userId, 'embedding');
  return embedTextsWithModel(userId, model, inputs, options);
}

export interface CompleteTextOptions {
  signal?: AbortSignal;
  maxTokens?: number;
  /** 覆盖默认首字超时，供入库增强等慢生成后台任务放宽等待。 */
  firstChunkTimeoutMs?: number;
}

/** Aggregates a streaming chat completion into one text response. */
export async function completeTextWithModel(
  userId: string,
  model: ResolvedModelConfig,
  messages: ChatMessage[],
  options: CompleteTextOptions = {},
): Promise<string> {
  if (model.model_type !== 'chat' && model.model_type !== 'image') {
    throw new AppError({
      code: 'MODEL_CONFIG_INVALID',
      message: '模型不支持文本生成',
      status: 503,
    });
  }
  const startedAt = Date.now();
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  try {
    for await (const event of streamWithKeyRotation(model.api_keys, (apiKey) =>
      streamChatCompletion(
        {
          baseUrl: model.base_url,
          apiKey,
          modelName: model.model_name,
          providerKey: model.provider_key,
          endpointType: model.endpoint_type,
          extraHeaders: model.custom_headers,
          streamEnabled: model.stream_enabled,
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
          ...(options.firstChunkTimeoutMs !== undefined
            ? { firstChunkTimeoutMs: options.firstChunkTimeoutMs }
            : model.request_timeout_seconds
              ? { firstChunkTimeoutMs: model.request_timeout_seconds * 1000 }
              : {}),
        },
        messages,
      ),
    )) {
      if (event.type === 'content') {
        text += event.delta;
      } else if (event.type === 'usage') {
        promptTokens = event.usage.prompt_tokens;
        completionTokens = event.usage.completion_tokens;
      }
    }
    await recordUsageEvent({
      userId,
      providerKey: model.provider_key,
      modelName: model.model_name,
      operation: 'chat',
      status: 'success',
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - startedAt,
    });
    return text;
  } catch (error) {
    await recordUsageEvent({
      userId,
      providerKey: model.provider_key,
      modelName: model.model_name,
      operation: 'chat',
      status: 'failed',
      latencyMs: Date.now() - startedAt,
    });
    throw error;
  }
}

export interface ChatStreamOptions {
  signal?: AbortSignal;
  maxTokens?: number;
  firstChunkTimeoutMs?: number;
  /** Forwarded to the provider as `reasoning_effort`; omitted keeps provider default. */
  reasoningEffort?: ReasoningEffort;
}

/** Resolves an explicit chat model or the deterministic auto-selected chat model. */
export async function resolveChatModel(
  userId: string,
  modelId?: string | null,
): Promise<ResolvedModelConfig> {
  const model = modelId
    ? await resolveModelById(userId, modelId, 'chat')
    : await resolveAutoSelectedModel(userId, 'chat');
  if (model.model_type !== 'chat') {
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '尚未配置可用的对话模型，请前往「模型服务」添加服务商并启用至少一个对话模型',
      status: 503,
      details: { model_type: 'chat', guide_path: '/ai-services' },
    });
  }
  return model;
}

/**
 * Streams a chat completion using an already-resolved model. Callers resolve
 * once per request/run so retries and fallback-free error paths reuse the same
 * model snapshot.
 */
export async function* streamChat(
  model: ResolvedModelConfig,
  messages: ChatMessage[],
  options: ChatStreamOptions = {},
): AsyncGenerator<ChatStreamEvent, void, void> {
  if (model.model_type !== 'chat') {
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '尚未配置可用的对话模型，请前往「模型服务」添加服务商并启用至少一个对话模型',
      status: 503,
      details: { model_type: 'chat', guide_path: '/ai-services' },
    });
  }
  yield* streamWithKeyRotation(model.api_keys, (apiKey) =>
    streamChatCompletion(
      {
        baseUrl: model.base_url,
        apiKey,
        modelName: model.model_name,
        providerKey: model.provider_key,
        endpointType: model.endpoint_type,
        extraHeaders: model.custom_headers,
        streamEnabled: model.stream_enabled,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
        ...(options.firstChunkTimeoutMs !== undefined
          ? { firstChunkTimeoutMs: options.firstChunkTimeoutMs }
          : model.request_timeout_seconds
            ? { firstChunkTimeoutMs: model.request_timeout_seconds * 1000 }
            : {}),
        ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
      },
      messages,
    ),
  );
}

export interface DescribeImageOptions {
  signal?: AbortSignal;
  base64: string;
  mimeType: string;
  prompt: string;
}

export async function describeImageWithModel(
  userId: string,
  model: ResolvedModelConfig,
  options: DescribeImageOptions,
): Promise<string> {
  const startedAt = Date.now();
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(60_000)])
    : AbortSignal.timeout(60_000);
  try {
    const endpointUrl = `${model.base_url.replace(/\/+$/u, '')}/chat/completions`;
    const requestBody = JSON.stringify({
      model: model.model_name,
      stream: false,
      max_tokens: 1024,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: options.prompt },
            {
              type: 'image_url',
              image_url: { url: `data:${options.mimeType};base64,${options.base64}` },
            },
          ],
        },
      ],
    });
    let response: Response | null = null;
    let originalError: unknown = null;
    for (const apiKey of model.api_keys) {
      const attempt = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          ...(model.custom_headers ?? {}),
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: requestBody,
        signal,
      });
      if (attempt.ok) {
        response = attempt;
        break;
      }
      const error = new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: `图片理解模型调用失败（HTTP ${attempt.status}）`,
        status: 503,
        details: {
          status: attempt.status,
          upstream_status: attempt.status,
          retryable: attempt.status >= 500,
        },
      });
      if (originalError === null) originalError = error;
      if (!isKeyRotationError(error)) throw error;
      await attempt.body?.cancel().catch(() => {});
    }
    if (!response) {
      throw originalError;
    }
    const text = await response.text();
    const payload = JSON.parse(text) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content;
    const description = Array.isArray(content)
      ? content.map((part) => part.text ?? '').join('')
      : (content ?? '');
    await recordUsageEvent({
      userId,
      providerKey: model.provider_key,
      modelName: model.model_name,
      operation: 'chat',
      status: 'success',
      promptTokens: payload.usage?.prompt_tokens,
      completionTokens: payload.usage?.completion_tokens,
      latencyMs: Date.now() - startedAt,
    });
    return description.trim();
  } catch (error) {
    await recordUsageEvent({
      userId,
      providerKey: model.provider_key,
      modelName: model.model_name,
      operation: 'chat',
      status: 'failed',
      latencyMs: Date.now() - startedAt,
    });
    if (error instanceof AppError) throw error;
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: '图片理解模型调用失败',
      status: 503,
      details: { retryable: true },
    });
  }
}

/** Explicit model gateway boundary used by server-side workers and features. */
export const ModelGateway = {
  embedTexts,
  embedTextsWithModel,
  completeTextWithModel,
  describeImageWithModel,
  resolveChatModel,
  streamChat,
} as const;
