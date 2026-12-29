import 'server-only';
import type { ReasoningEffort } from '@/lib/model/validation';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { streamChatCompletion, type ChatMessage, type ChatStreamEvent } from './chat_client';
import { EmbeddingRequestTooLargeError, requestEmbeddingBatch } from './embedding_client';
import { EMBEDDING_DIMENSION } from './provider_client';
import { resolveBoundModel, type ResolvedModelConfig } from './service';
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
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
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
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.extraHeaders ? { extraHeaders: input.extraHeaders } : {}),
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
  const results: number[][] = [];
  for (let offset = 0; offset < inputs.length; offset += batchSize) {
    const batch = inputs.slice(offset, offset + batchSize);
    const vectors = await requestBatchWithSplit({
      userId,
      baseUrl: model.base_url,
      apiKey: model.api_key,
      modelName: model.model_name,
      providerKey: model.provider_key,
      ...(model.request_timeout_seconds ? { timeoutMs: model.request_timeout_seconds * 1000 } : {}),
      ...(Object.keys(model.custom_headers ?? {}).length > 0
        ? { extraHeaders: model.custom_headers }
        : {}),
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

export async function embedTexts(
  userId: string,
  inputs: readonly string[],
  options: EmbedTextsOptions = {},
): Promise<number[][]> {
  if (inputs.length === 0) {
    return [];
  }
  const model = await resolveBoundModel(userId, 'embedding');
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
    for await (const event of streamChatCompletion(
      {
        baseUrl: model.base_url,
        apiKey: model.api_key,
        modelName: model.model_name,
        providerKey: model.provider_key,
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
  );
}

export interface DescribeImageOptions {
  signal?: AbortSignal;
  base64: string;
  mimeType: string;
  prompt: string;
}

/**
 * Calls an OpenAI-compatible vision chat completion with an inline image and
 * returns the model's text description (used by image indexing / image QA).
 */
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
    const response = await fetch(`${model.base_url.replace(/\/+$/u, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        ...(model.custom_headers ?? {}),
        authorization: `Bearer ${model.api_key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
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
      }),
      signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new AppError({
        code: 'MODEL_UNAVAILABLE',
        message: `图片理解模型调用失败（HTTP ${response.status}）`,
        status: 503,
        details: { status: response.status, retryable: response.status >= 500 },
      });
    }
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
  resolveChatBinding,
  streamChat,
} as const;
