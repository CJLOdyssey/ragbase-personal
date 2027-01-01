/**
 * 模型服务协议适配层：OpenAI Chat / OpenAI Responses / Anthropic Messages / Gemini。
 *
 * 端点地址（复用 `endpoints.ts` 的 `endpointPath` 预览生成函数）、鉴权头、请求体、
 * 流式/非流式响应解析与模型列表解析集中在这里生成；`provider_client`（检测、拉取）
 * 与 `chat_client`（流式、非流式对话）共用同一组函数，不再各自机械拼接。
 *
 * 口径来源：Cherry Studio 主分支源码快照 `tmp/cherry-studio`（d0eff33）：
 * - `src/main/ai/provider/config.ts`：OpenAI 预设 SDK 追加 `X-Api-Key`、Open Responses 固定带
 *   `X-Api-Key`、Anthropic / Gemini 的 SDK 鉴权头与 baseURL 版本规则；
 * - `src/main/ai/provider/listModels.ts`：`openAIFetcher`（OpenAI 预设过滤音频/实时等模型）、
 *   `geminiFetcher`（`x-goog-api-key` 头、`{root}/v1beta/models`、过滤 `tts`）、Anthropic 列表；
 * - `packages/provider-registry/src/providers/{openai,anthropic,gemini}.ts` 与
 *   `packages/provider-registry/src/creators/_api.ts`（官方端点地址与路径）。
 *
 * 纯 TypeScript 模块（无 server-only），可被单测直接导入。
 */
import { endpointPath, hasVersionSuffix, type ModelEndpointType } from './endpoints';
import { providerKeyBase } from './provider_presets';
import { toWireReasoningEffort, type ReasoningEffort } from './validation';

export type AdaptedChatProtocol = 'openai-chat' | 'openai-responses' | 'anthropic' | 'gemini';

export const ADAPTED_CHAT_PROTOCOLS: readonly AdaptedChatProtocol[] = [
  'openai-chat',
  'openai-responses',
  'anthropic',
  'gemini',
];

export function isAdaptedChatProtocol(type: ModelEndpointType): type is AdaptedChatProtocol {
  return (ADAPTED_CHAT_PROTOCOLS as readonly string[]).includes(type);
}

/** 兼容头过滤：协议鉴权头/内容头不允许被服务商自定义请求头覆盖。 */
export const PROTOCOL_RESERVED_HEADERS = new Set([
  'authorization',
  'content-type',
  'accept',
  'host',
  'content-length',
  'x-api-key',
  'anthropic-version',
  'x-goog-api-key',
]);

export function sanitizeProtocolExtraHeaders(
  extra: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!extra) return out;
  for (const [name, value] of Object.entries(extra)) {
    if (!name || PROTOCOL_RESERVED_HEADERS.has(name.toLowerCase())) continue;
    if (/[\r\n\u0000]/.test(value)) continue;
    out[name] = value;
  }
  return out;
}

/** OpenAI 预设（含同预设实例 `openai-2`）判定；`custom` 等其他 provider_key 不命中。 */
export function isOpenAiPresetProvider(providerKey: string | null | undefined): boolean {
  return providerKeyBase(providerKey) === 'openai';
}

/** Cherry `buildCommonOptions`：仅 OpenAI SDK 预设追加 `X-Api-Key`（与 Bearer 并存）。 */
export function buildProtocolAuthHeaders(input: {
  endpointType: AdaptedChatProtocol;
  apiKey: string;
  providerKey?: string;
  accept?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: input.accept ?? 'application/json',
  };
  switch (input.endpointType) {
    case 'openai-chat':
      headers.Authorization = `Bearer ${input.apiKey}`;
      if (isOpenAiPresetProvider(input.providerKey)) {
        headers['X-Api-Key'] = input.apiKey;
      }
      break;
    case 'openai-responses':
      // Cherry `buildOpenResponsesConfig` 固定附带 X-Api-Key（与 SDK 的 Bearer 并存）。
      headers.Authorization = `Bearer ${input.apiKey}`;
      headers['X-Api-Key'] = input.apiKey;
      break;
    case 'anthropic':
      headers['x-api-key'] = input.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      break;
    case 'gemini':
      // 走请求头而不是 ?key=：Cherry 明确避免 API Key 进入请求 URL / 日志。
      headers['x-goog-api-key'] = input.apiKey;
      break;
  }
  return headers;
}

function trimBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

/** 缺版本段时补默认版本；`/v1`、`/v4`、`/v1beta` 等已带版本保持原样（同 Cherry formatApiHost）。 */
function ensureBaseVersion(baseUrl: string, version: 'v1' | 'v1beta'): string {
  const base = trimBase(baseUrl);
  return hasVersionSuffix(base) ? base : `${base}/${version}`;
}

/** Gemini 原生接口根：不带版本段时补 `/v1beta`。 */
function geminiRoot(baseUrl: string): string {
  return ensureBaseVersion(baseUrl, 'v1beta');
}

/** 聊天/探测请求 URL：所有对话协议统一复用 `endpointPath` 生成。 */
export function buildChatUrl(
  endpointType: AdaptedChatProtocol,
  baseUrl: string,
  options: { modelName?: string; stream?: boolean } = {},
): string {
  if (endpointType === 'gemini') {
    const modelsRoot = endpointPath('gemini', geminiRoot(baseUrl));
    const model = String(options.modelName ?? '')
      .trim()
      .replace(/^models\//, '');
    const method = options.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return `${modelsRoot}/${encodeURIComponent(model)}:${method}`;
  }
  return endpointPath(endpointType, baseUrl);
}

/** 模型列表请求 URL（各协议真实路径）。 */
export function buildModelListUrl(endpointType: AdaptedChatProtocol, baseUrl: string): string {
  const base = trimBase(baseUrl);
  switch (endpointType) {
    case 'openai-chat':
      return `${ensureBaseVersion(base, 'v1')}/models`;
    case 'openai-responses':
      return `${ensureBaseVersion(base, 'v1')}/models`;
    case 'anthropic':
      return `${ensureBaseVersion(base, 'v1')}/models?limit=1000`;
    case 'gemini': {
      // Cherry geminiFetcher：剥掉地址尾部版本段后固定请求 `{root}/v1beta/models`。
      const root = base.replace(/\/v\d+(beta)?$/i, '');
      return `${root}/v1beta/models`;
    }
  }
}

export interface ProtocolMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatProtocolRequestInput {
  endpointType: AdaptedChatProtocol;
  baseUrl: string;
  apiKey: string;
  providerKey?: string;
  modelName: string;
  messages: readonly ProtocolMessage[];
  maxTokens: number;
  stream: boolean;
  reasoningEffort?: ReasoningEffort;
  extraHeaders?: Record<string, string>;
}

export interface BuiltHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function buildOpenAiChatBody(input: ChatProtocolRequestInput): Record<string, unknown> {
  const tokenLimitField =
    providerKeyBase(input.providerKey) === 'teleai' ? 'max_completion_tokens' : 'max_tokens';
  return {
    model: input.modelName,
    messages: input.messages,
    stream: input.stream,
    ...(input.stream ? { stream_options: { include_usage: true } } : {}),
    [tokenLimitField]: input.maxTokens,
    ...(input.reasoningEffort
      ? { reasoning_effort: toWireReasoningEffort(input.reasoningEffort) }
      : {}),
  };
}

function buildOpenAiResponsesBody(input: ChatProtocolRequestInput): Record<string, unknown> {
  return {
    model: input.modelName,
    input: input.messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
    max_output_tokens: input.maxTokens,
    stream: input.stream,
    ...(input.reasoningEffort
      ? { reasoning: { effort: toWireReasoningEffort(input.reasoningEffort) } }
      : {}),
  };
}

function splitAnthropicMessages(messages: readonly ProtocolMessage[]): {
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
} {
  const systemParts: string[] = [];
  const chatMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const message of messages) {
    if (message.role === 'system') {
      const text = message.content.trim();
      if (text) systemParts.push(text);
    } else {
      chatMessages.push({ role: message.role, content: message.content });
    }
  }
  return { system: systemParts.join('\n\n'), messages: chatMessages };
}

function buildAnthropicBody(input: ChatProtocolRequestInput): Record<string, unknown> {
  const split = splitAnthropicMessages(input.messages);
  return {
    model: input.modelName,
    max_tokens: input.maxTokens,
    messages: split.messages.length > 0 ? split.messages : [{ role: 'user', content: 'ping' }],
    ...(split.system ? { system: split.system } : {}),
    stream: input.stream,
  };
}

function buildGeminiBody(input: ChatProtocolRequestInput): Record<string, unknown> {
  const split = splitAnthropicMessages(input.messages);
  const contents = split.messages.map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: message.content }],
  }));
  return {
    contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: 'ping' }] }],
    ...(split.system ? { systemInstruction: { parts: [{ text: split.system }] } } : {}),
    generationConfig: { maxOutputTokens: input.maxTokens },
  };
}

/** 生成一次对话请求（URL + 请求头 + 请求体），流式/非流式与检测共享。 */
export function buildChatProtocolRequest(input: ChatProtocolRequestInput): BuiltHttpRequest {
  const headers: Record<string, string> = {
    ...sanitizeProtocolExtraHeaders(input.extraHeaders),
    ...buildProtocolAuthHeaders({
      endpointType: input.endpointType,
      apiKey: input.apiKey,
      providerKey: input.providerKey,
      accept: input.stream ? 'text/event-stream' : 'application/json',
    }),
    'Content-Type': 'application/json',
  };
  const body =
    input.endpointType === 'openai-chat'
      ? buildOpenAiChatBody(input)
      : input.endpointType === 'openai-responses'
        ? buildOpenAiResponsesBody(input)
        : input.endpointType === 'anthropic'
          ? buildAnthropicBody(input)
          : buildGeminiBody(input);
  if (input.endpointType === 'gemini') {
    // Gemini 的 stream 由 URL 方法决定，不进请求体。
    delete body.stream;
  }
  return {
    url: buildChatUrl(input.endpointType, input.baseUrl, {
      modelName: input.modelName,
      stream: input.stream,
    }),
    headers,
    body,
  };
}

export interface ProbeProtocolRequestInput {
  endpointType: AdaptedChatProtocol;
  baseUrl: string;
  apiKey: string;
  providerKey?: string;
  modelName: string;
  modelType: 'chat' | 'embedding' | 'rerank';
  embeddingDimensions?: number | null;
  extraHeaders?: Record<string, string>;
}

/** 连接检测请求：chat 走各协议对话端点；embedding/rerank 仅 OpenAI Chat 端点支持。 */
export function buildProbeProtocolRequest(input: ProbeProtocolRequestInput): BuiltHttpRequest {
  if (input.modelType === 'chat') {
    return buildChatProtocolRequest({
      endpointType: input.endpointType,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      providerKey: input.providerKey,
      modelName: input.modelName,
      messages: [{ role: 'user', content: 'ping' }],
      maxTokens: 16,
      stream: false,
      extraHeaders: input.extraHeaders,
    });
  }
  const base = trimBase(input.baseUrl);
  const headers: Record<string, string> = {
    ...sanitizeProtocolExtraHeaders(input.extraHeaders),
    ...buildProtocolAuthHeaders({
      endpointType: 'openai-chat',
      apiKey: input.apiKey,
      providerKey: input.providerKey,
      accept: 'application/json',
    }),
    'Content-Type': 'application/json',
  };
  if (input.modelType === 'rerank') {
    return {
      url: `${base}/rerank`,
      headers,
      body: { model: input.modelName, query: 'ping', documents: ['ping'], top_n: 1 },
    };
  }
  return {
    url: `${base}/embeddings`,
    headers,
    body: {
      model: input.modelName,
      input: ['ping'],
      ...(typeof input.embeddingDimensions === 'number'
        ? { dimensions: input.embeddingDimensions }
        : {}),
    },
  };
}

export interface ModelListProtocolRequestInput {
  endpointType: AdaptedChatProtocol;
  baseUrl: string;
  apiKey: string;
  providerKey?: string;
  extraHeaders?: Record<string, string>;
}

export function buildModelListProtocolRequest(input: ModelListProtocolRequestInput): {
  url: string;
  headers: Record<string, string>;
} {
  return {
    url: buildModelListUrl(input.endpointType, input.baseUrl),
    headers: {
      ...sanitizeProtocolExtraHeaders(input.extraHeaders),
      ...buildProtocolAuthHeaders({
        endpointType: input.endpointType,
        apiKey: input.apiKey,
        providerKey: input.providerKey,
        accept: 'application/json',
      }),
    },
  };
}

/* ------------------------------------------------------------------ */
/* 响应解析                                                            */
/* ------------------------------------------------------------------ */

export interface ProtocolUsage {
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  cached_tokens: number | null;
}

export interface ParsedChatPayload {
  content: string;
  reasoning: string;
  usage: ProtocolUsage | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function optionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

export function normalizeOpenAiUsage(raw: unknown): ProtocolUsage | null {
  if (!isRecord(raw)) return null;
  const completionDetails = isRecord(raw.completion_tokens_details)
    ? raw.completion_tokens_details
    : {};
  const promptDetails = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : {};
  const cachedRaw = promptDetails.cached_tokens ?? raw.prompt_cache_hit_tokens;
  return {
    prompt_tokens: count(raw.prompt_tokens),
    completion_tokens: count(raw.completion_tokens),
    reasoning_tokens: count(raw.reasoning_tokens ?? completionDetails.reasoning_tokens),
    cached_tokens: optionalCount(cachedRaw),
  };
}

export function normalizeResponsesUsage(raw: unknown): ProtocolUsage | null {
  if (!isRecord(raw)) return null;
  const outputDetails = isRecord(raw.output_tokens_details) ? raw.output_tokens_details : {};
  const inputDetails = isRecord(raw.input_tokens_details) ? raw.input_tokens_details : {};
  return {
    prompt_tokens: count(raw.input_tokens),
    completion_tokens: count(raw.output_tokens),
    reasoning_tokens: count(outputDetails.reasoning_tokens),
    cached_tokens: optionalCount(inputDetails.cached_tokens),
  };
}

export function normalizeAnthropicUsage(raw: unknown): ProtocolUsage | null {
  if (!isRecord(raw)) return null;
  const cacheRead = optionalCount(raw.cache_read_input_tokens);
  const cacheWrite = count(raw.cache_creation_input_tokens);
  return {
    prompt_tokens: count(raw.input_tokens) + (cacheRead ?? 0) + cacheWrite,
    completion_tokens: count(raw.output_tokens),
    reasoning_tokens: 0,
    cached_tokens: cacheRead,
  };
}

export function normalizeGeminiUsage(raw: unknown): ProtocolUsage | null {
  if (!isRecord(raw)) return null;
  const thoughts = count(raw.thoughtsTokenCount);
  return {
    prompt_tokens: count(raw.promptTokenCount),
    completion_tokens: count(raw.candidatesTokenCount) + thoughts,
    reasoning_tokens: thoughts,
    cached_tokens: optionalCount(raw.cachedContentTokenCount),
  };
}

/** 非流式响应解析；格式无效返回 null（由调用方转换为统一错误）。 */
export function parseChatResponse(
  endpointType: AdaptedChatProtocol,
  payload: unknown,
): ParsedChatPayload | null {
  if (!isRecord(payload)) return null;
  if (endpointType === 'openai-chat') {
    const choice =
      Array.isArray(payload.choices) && isRecord(payload.choices[0]) ? payload.choices[0] : null;
    const message = choice && isRecord(choice.message) ? choice.message : null;
    if (!message || typeof message.content !== 'string') return null;
    return {
      content: message.content,
      reasoning: typeof message.reasoning_content === 'string' ? message.reasoning_content : '',
      usage: normalizeOpenAiUsage(payload.usage),
    };
  }
  if (endpointType === 'openai-responses') {
    if (!Array.isArray(payload.output)) return null;
    let content = '';
    let reasoning = '';
    for (const item of payload.output) {
      if (!isRecord(item)) continue;
      if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string') {
            content += part.text;
          }
        }
      } else if (item.type === 'reasoning') {
        if (Array.isArray(item.summary)) {
          for (const part of item.summary) {
            if (isRecord(part) && typeof part.text === 'string') reasoning += part.text;
          }
        }
      }
    }
    return { content, reasoning, usage: normalizeResponsesUsage(payload.usage) };
  }
  if (endpointType === 'anthropic') {
    if (!Array.isArray(payload.content)) return null;
    let content = '';
    let reasoning = '';
    for (const part of payload.content) {
      if (!isRecord(part)) continue;
      if (part.type === 'text' && typeof part.text === 'string') content += part.text;
      else if (part.type === 'thinking' && typeof part.thinking === 'string') {
        reasoning += part.thinking;
      }
    }
    return { content, reasoning, usage: normalizeAnthropicUsage(payload.usage) };
  }
  if (!Array.isArray(payload.candidates)) return null;
  const candidate = payload.candidates[0];
  const contentParts =
    isRecord(candidate) && isRecord(candidate.content) && Array.isArray(candidate.content.parts)
      ? candidate.content.parts
      : [];
  let content = '';
  let reasoning = '';
  for (const part of contentParts) {
    if (!isRecord(part) || typeof part.text !== 'string') continue;
    if (part.thought === true) reasoning += part.text;
    else content += part.text;
  }
  return { content, reasoning, usage: normalizeGeminiUsage(payload.usageMetadata) };
}

/** 连接检测的响应形状校验（各协议必须返回各自合法结构）。 */
export function validateChatProbeResponse(
  endpointType: AdaptedChatProtocol,
  payload: unknown,
): boolean {
  if (!isRecord(payload)) return false;
  switch (endpointType) {
    case 'openai-chat':
      return Array.isArray(payload.choices) && payload.choices.length > 0;
    case 'openai-responses':
      return (
        Array.isArray(payload.output) &&
        (payload.output.length > 0 || payload.status === 'completed')
      );
    case 'anthropic':
      return Array.isArray(payload.content) && payload.content.length > 0;
    case 'gemini':
      return Array.isArray(payload.candidates) && payload.candidates.length > 0;
  }
}

export interface ParsedStreamPayload {
  content?: string;
  reasoning?: string;
  usage?: ProtocolUsage;
  done?: boolean;
  error?: string;
}

function extractErrorMessage(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (isRecord(raw)) {
    const nested = isRecord(raw.error) ? raw.error : raw;
    if (typeof nested.message === 'string' && nested.message.trim()) {
      return nested.message.trim().slice(0, 300);
    }
  }
  return '模型服务返回错误';
}

/** 解析单个已 JSON.parse 的流式事件（各协议 SSE 负载）。 */
export function parseStreamEventPayload(
  endpointType: AdaptedChatProtocol,
  payload: unknown,
): ParsedStreamPayload | null {
  if (!isRecord(payload)) return null;
  if (endpointType === 'openai-chat') {
    if (payload.error !== undefined) return { error: extractErrorMessage(payload.error) };
    const usage = normalizeOpenAiUsage(payload.usage);
    let content = '';
    let reasoning = '';
    const choices = Array.isArray(payload.choices) ? payload.choices : [];
    for (const choice of choices) {
      if (!isRecord(choice) || !isRecord(choice.delta)) continue;
      const delta = choice.delta;
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
        reasoning += delta.reasoning_content;
      }
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        content += delta.content;
      }
    }
    return {
      ...(content ? { content } : {}),
      ...(reasoning ? { reasoning } : {}),
      ...(usage ? { usage } : {}),
    };
  }
  if (endpointType === 'openai-responses') {
    const eventType = typeof payload.type === 'string' ? payload.type : '';
    if (eventType === 'response.output_text.delta') {
      return typeof payload.delta === 'string' && payload.delta ? { content: payload.delta } : {};
    }
    if (
      eventType === 'response.reasoning_summary_text.delta' ||
      eventType === 'response.reasoning_text.delta'
    ) {
      return typeof payload.delta === 'string' && payload.delta ? { reasoning: payload.delta } : {};
    }
    if (eventType === 'response.completed' || eventType === 'response.incomplete') {
      const response = isRecord(payload.response) ? payload.response : null;
      const usage = response ? normalizeResponsesUsage(response.usage) : null;
      return { ...(usage ? { usage } : {}), done: true };
    }
    if (eventType === 'response.failed' || eventType === 'error') {
      const response = isRecord(payload.response) ? payload.response : null;
      const error = response?.error ?? payload.error ?? payload.message;
      return { error: extractErrorMessage(error) };
    }
    return {};
  }
  if (endpointType === 'anthropic') {
    const eventType = typeof payload.type === 'string' ? payload.type : '';
    if (eventType === 'message_start') {
      const message = isRecord(payload.message) ? payload.message : null;
      const usage = message ? normalizeAnthropicUsage(message.usage) : null;
      return usage ? { usage } : {};
    }
    if (eventType === 'content_block_delta') {
      const delta = isRecord(payload.delta) ? payload.delta : null;
      if (!delta) return {};
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        return { content: delta.text };
      }
      if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        return { reasoning: delta.thinking };
      }
      return {};
    }
    if (eventType === 'message_delta') {
      const usage = normalizeAnthropicUsage(payload.usage);
      return usage ? { usage } : {};
    }
    if (eventType === 'message_stop') {
      return { done: true };
    }
    if (eventType === 'error') {
      return { error: extractErrorMessage(payload.error ?? payload) };
    }
    return {};
  }
  // Gemini stream chunks：每个 data 是一个 GenerateContentResponse 分片。
  const promptFeedback = isRecord(payload.promptFeedback) ? payload.promptFeedback : null;
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  if (candidates.length === 0 && promptFeedback && typeof promptFeedback.blockReason === 'string') {
    return { error: `请求被模型安全策略拦截（${promptFeedback.blockReason}）` };
  }
  const usage = normalizeGeminiUsage(payload.usageMetadata);
  let content = '';
  let reasoning = '';
  const candidate = candidates[0];
  const parts =
    isRecord(candidate) && isRecord(candidate.content) && Array.isArray(candidate.content.parts)
      ? candidate.content.parts
      : [];
  for (const part of parts) {
    if (!isRecord(part) || typeof part.text !== 'string') continue;
    if (part.thought === true) reasoning += part.text;
    else content += part.text;
  }
  return {
    ...(content ? { content } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(usage ? { usage } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* 模型列表解析与过滤                                                   */
/* ------------------------------------------------------------------ */

export function parseModelListPayload(
  endpointType: AdaptedChatProtocol,
  payload: unknown,
): string[] | null {
  if (endpointType === 'anthropic') {
    if (!isRecord(payload) || !Array.isArray(payload.data)) return null;
    const ids: string[] = [];
    for (const item of payload.data) {
      if (isRecord(item) && typeof item.id === 'string' && item.id.trim()) {
        ids.push(item.id.trim());
      }
    }
    return ids;
  }
  if (endpointType === 'gemini') {
    if (!isRecord(payload) || !Array.isArray(payload.models)) return null;
    const ids: string[] = [];
    for (const item of payload.models) {
      if (!isRecord(item) || typeof item.name !== 'string' || !item.name.trim()) continue;
      const raw = item.name.trim();
      ids.push(raw.startsWith('models/') ? raw.slice(7) : raw);
    }
    return ids;
  }
  // OpenAI Chat / Responses：`{ data: [{ id }] }` 或裸数组。
  const list =
    isRecord(payload) && Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload)
        ? payload
        : null;
  if (!list) return null;
  const ids: string[] = [];
  for (const item of list) {
    if (isRecord(item) && typeof item.id === 'string' && item.id.trim()) {
      ids.push(item.id.trim());
    }
  }
  return ids;
}

/** Cherry `openAIFetcher` 排除的非对话模型关键词（仅 OpenAI 预设拉取时过滤）。 */
export const EXCLUDED_OPENAI_MODEL_KEYWORDS = [
  'tts',
  'whisper',
  'transcribe',
  'speech',
  'audio',
  'realtime',
  'sora',
] as const;

/** Cherry `geminiFetcher` 排除的模型关键词。 */
export const EXCLUDED_GEMINI_MODEL_KEYWORDS = ['tts'] as const;

/**
 * 模型列表过滤：OpenAI 预设按 `openAIFetcher` 剔除音频/实时类模型，Gemini 剔除 tts；
 * `custom` 等其他服务商不套用 OpenAI 预设过滤（对应 `openAICompatibleFetcher`）。
 */
export function filterModelIdsForProvider(
  endpointType: AdaptedChatProtocol,
  providerKey: string | null | undefined,
  ids: readonly string[],
): string[] {
  if (endpointType === 'gemini') {
    return ids.filter((id) => {
      const lower = id.toLowerCase();
      return !EXCLUDED_GEMINI_MODEL_KEYWORDS.some((keyword) => lower.includes(keyword));
    });
  }
  if (
    (endpointType === 'openai-chat' || endpointType === 'openai-responses') &&
    isOpenAiPresetProvider(providerKey)
  ) {
    return ids.filter((id) => {
      const lower = id.toLowerCase();
      return !EXCLUDED_OPENAI_MODEL_KEYWORDS.some((keyword) => lower.includes(keyword));
    });
  }
  return [...ids];
}
