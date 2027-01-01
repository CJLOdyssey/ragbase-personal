import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';
import {
  MAX_SERVICE_ENDPOINTS,
  MODEL_ENDPOINT_TYPES,
  findEndpointInputIssues,
  legacyEndpointInput,
  normalizeEndpointDefaults,
  type ModelEndpointType,
  type ModelServiceEndpointInput,
  type NormalizedEndpointInput,
} from './endpoints';

export type ModelType = 'chat' | 'embedding' | 'image' | 'rerank';

/**
 * Persisted `model_type` value derived from canonical `model_kinds`. Keeps the
 * four routable legacy types plus non-chat kinds so audio/video/speech models
 * are no longer collapsed into `chat`.
 */
export type StoredModelType = ModelType | 'audio' | 'video' | 'speech' | 'transcription';
export type ModelServiceStatus = 'active' | 'disabled';
export type ModelLastTestStatus = 'untested' | 'testing' | 'ok' | 'failed';
export type { ModelEndpointType, ModelServiceEndpointInput };
export const MODEL_KINDS = [
  'text',
  'image',
  'embedding',
  'audio',
  'video',
  'rerank',
  'speech',
  'transcription',
] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
export type ModelCapabilities = Record<string, boolean | string | number | null | string[]>;

/**
 * Reasoning effort tiers the UI offers: 低 / 中 / 高 / 极高 / 最高.
 *
 * The full five-tier scale is kept so a pick is never thrown away — the chosen tier
 * is what gets stored on the run. The OpenAI-compatible wire field only knows
 * low / medium / high, so xhigh and max are sent as `high` (see
 * `toWireReasoningEffort`); the mapping is explicit rather than silently dropping
 * the field, which keeps the request valid and still receives a streamed answer.
 */
export const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export const reasoningEffortSchema = z.enum(REASONING_EFFORTS);
export type WireReasoningEffort = 'low' | 'medium' | 'high';

/**
 * Collapses the five UI tiers onto the three values the wire field accepts.
 * xhigh / max stay in storage, but the provider is asked for the strongest tier
 * it actually understands instead of receiving a value it would reject.
 */
export function toWireReasoningEffort(value: ReasoningEffort): WireReasoningEffort {
  return value === 'xhigh' || value === 'max' ? 'high' : value;
}

export interface ModelServiceKeyDto {
  id: string;
  api_key_last4: string;
  label: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface ModelServiceEndpointDto {
  id: string;
  type: ModelEndpointType;
  base_url: string;
  is_default_chat: boolean;
  created_at: string;
  updated_at: string;
}

export interface ModelServiceDto {
  id: string;
  provider_key: string;
  display_name: string;
  endpoints: ModelServiceEndpointDto[];
  request_timeout_seconds: number | null;
  stream_enabled: boolean;
  custom_headers: Record<string, string>;
  api_key_last4: string;
  status: ModelServiceStatus;
  last_test_status: ModelLastTestStatus;
  last_test_at: string | null;
  last_test_error: string | null;
  keys: ModelServiceKeyDto[];
  created_at: string;
  updated_at: string;
}

export interface ModelDto {
  id: string;
  service_id: string;
  name: string;
  model_type: StoredModelType;
  model_group: string;
  display_name: string;
  model_kinds: ModelKind[];
  embedding_dimension: number | null;
  embedding_dimensions_supported: boolean | null;
  context_window: number | null;
  max_output_tokens: number | null;
  enabled: boolean;
  capabilities: ModelCapabilities;
  input_price_per_million: number;
  output_price_per_million: number;
  created_at: string;
  updated_at: string;
}

export interface ConnectionTestResultDto {
  ok: boolean;
  latency_ms: number;
  error_code: string | null;
  message: string;
}

export interface ModelServiceKeyRevealDto {
  api_key: string;
}

export type ModelServiceKeyCheckResultDto = ConnectionTestResultDto;

export interface ModelServiceKeyCheckAllItemDto extends ConnectionTestResultDto {
  key_id: string;
}

export interface ModelServiceKeyCheckAllDto {
  results: ModelServiceKeyCheckAllItemDto[];
}

export interface CreateModelServiceInput {
  provider_key: string;
  display_name: string;
  /** 规范化后的端点列表（旧客户端仅传 base_url 时等价于一条默认对话 OpenAI Chat 端点）。 */
  endpoints: NormalizedEndpointInput[];
  api_key?: string;
  request_timeout_seconds?: number | null;
  stream_enabled?: boolean;
  custom_headers?: Record<string, string>;
}

export interface UpdateModelServicePatch {
  display_name?: string;
  /** 兼容旧客户端：等价于修改默认对话端点地址；与 endpoints 互斥。 */
  base_url?: string;
  /** 端点全量替换列表（携带 id 更新、不带 id 新增、缺省删除）。 */
  endpoints?: NormalizedEndpointInput[];
  api_key?: string;
  status?: ModelServiceStatus;
  request_timeout_seconds?: number | null;
  stream_enabled?: boolean;
  custom_headers?: Record<string, string>;
}

export interface CreateModelInput {
  service_id: string;
  name: string;
  model_type: StoredModelType;
  capabilities: ModelCapabilities;
  input_price_per_million: number;
  output_price_per_million: number;
  model_group?: string;
  display_name?: string;
  model_kinds?: ModelKind[];
  embedding_dimension?: number | null;
  embedding_dimensions_supported?: boolean | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
}

export interface UpdateModelPatch {
  name?: string;
  enabled?: boolean;
  capabilities?: ModelCapabilities;
  input_price_per_million?: number;
  output_price_per_million?: number;
  model_group?: string;
  display_name?: string;
  model_kinds?: ModelKind[];
  embedding_dimension?: number | null;
  embedding_dimensions_supported?: boolean | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
}

export interface CreateModelServiceKeyInput {
  api_key: string;
  label?: string | null;
}

export interface UpdateModelServiceKeyPatch {
  enabled?: boolean;
  label?: string | null;
  api_key?: string;
}

export interface TestConnectionInput {
  model_id: string | null;
  model_type: ModelType | null;
}

export const MAX_MODEL_SERVICES = 20;
export const MAX_MODELS = 100;
export const MAX_BASE_URL_LENGTH = 500;
export const MAX_PROVIDER_KEY_LENGTH = 40;
export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MAX_MODEL_NAME_LENGTH = 160;
export const MIN_API_KEY_LENGTH = 8;
export const MAX_API_KEY_LENGTH = 512;
export const MAX_KEY_LABEL_LENGTH = 64;
export const MAX_CAPABILITIES_BYTES = 4096;
export const MAX_MODEL_GROUP_LENGTH = 60;
export const MAX_MODEL_CONTEXT_TOKENS = 100_000_000;
export const MAX_CUSTOM_HEADERS = 20;
export const MAX_CUSTOM_HEADER_VALUE_LENGTH = 1000;
export const MAX_SERVICE_KEYS = 10;
export const MAX_EMBEDDING_DIMENSION = 16000;
export const MIN_EMBEDDING_DIMENSION = 1;

const PROVIDER_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const API_KEY_FORBIDDEN_PATTERN = /[\u0000-\u0020\u007f]/;
const CAPABILITY_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const HEADER_VALUE_FORBIDDEN_PATTERN = /[\r\n\u0000]/;
const requestTimeoutSchema = z.number().int('超时必须为整数').min(1).max(600).nullable();
const modelKindsSchema = z
  .array(z.enum(MODEL_KINDS))
  .min(1, '至少选择一个模型类型')
  .max(MODEL_KINDS.length)
  .refine((value) => new Set(value).size === value.length, '模型类型不能重复');
const modelGroupSchema = z
  .string()
  .trim()
  .max(MAX_MODEL_GROUP_LENGTH, `模型组不能超过 ${MAX_MODEL_GROUP_LENGTH} 个字符`)
  .refine((value) => !CONTROL_CHAR_PATTERN.test(value), '模型组不能包含控制字符');
const tokenBoundSchema = z
  .number()
  .int('必须为整数')
  .min(1, '必须大于 0')
  .max(MAX_MODEL_CONTEXT_TOKENS, '数值超出允许范围')
  .nullable();
const embeddingDimensionSchema = z
  .number()
  .int('向量维度必须为整数')
  .min(MIN_EMBEDDING_DIMENSION, '向量维度必须大于 0')
  .max(MAX_EMBEDDING_DIMENSION, `向量维度不能超过 ${MAX_EMBEDDING_DIMENSION}`)
  .nullable();
const customHeadersSchema = z
  .record(
    z.string().regex(HEADER_NAME_PATTERN, '自定义请求头名称格式非法'),
    z
      .string()
      .max(MAX_CUSTOM_HEADER_VALUE_LENGTH, '自定义请求头值过长')
      .refine((value) => !HEADER_VALUE_FORBIDDEN_PATTERN.test(value), '自定义请求头值不能包含换行'),
  )
  .refine((value) => Object.keys(value).length <= MAX_CUSTOM_HEADERS, '自定义请求头数量过多')
  .refine((value) => {
    try {
      return Buffer.byteLength(JSON.stringify(value), 'utf8') <= 4096;
    } catch {
      return false;
    }
  }, '自定义请求头 JSON 不超过 4096 字节');

const uuidSchema = z.string().uuid('ID 必须为合法的 UUID');
const providerKeySchema = z
  .string()
  .trim()
  .min(1, '服务商标识不能为空')
  .max(MAX_PROVIDER_KEY_LENGTH, `服务商标识不能超过 ${MAX_PROVIDER_KEY_LENGTH} 个字符`);
const displayNameSchema = z
  .string()
  .trim()
  .min(1, '服务商名称不能为空')
  .max(MAX_DISPLAY_NAME_LENGTH, `服务商名称不能超过 ${MAX_DISPLAY_NAME_LENGTH} 个字符`)
  .refine((value) => !CONTROL_CHAR_PATTERN.test(value), '服务商名称不能包含控制字符');
const baseUrlSchema = z
  .string()
  .trim()
  .min(1, 'Base URL 不能为空')
  .max(MAX_BASE_URL_LENGTH, `Base URL 不能超过 ${MAX_BASE_URL_LENGTH} 个字符`);
const endpointInputSchema = z
  .object({
    id: uuidSchema.optional(),
    type: z.enum(MODEL_ENDPOINT_TYPES, { message: '端点类型不受支持' }),
    base_url: baseUrlSchema,
    is_default_chat: z.boolean().optional(),
  })
  .strict();
const endpointsSchema = z
  .array(endpointInputSchema)
  .min(1, '至少配置一个端点')
  .max(MAX_SERVICE_ENDPOINTS, `端点数量不能超过 ${MAX_SERVICE_ENDPOINTS} 个`);
const apiKeySchema = z
  .string()
  .trim()
  .min(MIN_API_KEY_LENGTH, `API Key 至少需要 ${MIN_API_KEY_LENGTH} 个字符`)
  .max(MAX_API_KEY_LENGTH, `API Key 不能超过 ${MAX_API_KEY_LENGTH} 个字符`)
  .refine((value) => !API_KEY_FORBIDDEN_PATTERN.test(value), 'API Key 不能包含空白或控制字符');
const keyLabelSchema = z
  .string()
  .trim()
  .max(MAX_KEY_LABEL_LENGTH, `密钥标签不能超过 ${MAX_KEY_LABEL_LENGTH} 个字符`)
  .transform((value) => (value.length === 0 ? null : value))
  .nullable();
const modelNameSchema = z
  .string()
  .trim()
  .min(1, '模型名称不能为空')
  .max(MAX_MODEL_NAME_LENGTH, `模型名称不能超过 ${MAX_MODEL_NAME_LENGTH} 个字符`)
  .refine((value) => !CONTROL_CHAR_PATTERN.test(value), '模型名称不能包含控制字符');
const capabilitiesSchema = z
  .record(
    z.string().regex(CAPABILITY_KEY_PATTERN, '能力名称格式非法'),
    z.union([
      z.boolean(),
      z.string().max(100, '能力文本不能超过 100 个字符'),
      z.number().finite('能力数值必须为有限数'),
      z.array(z.string().max(40, '能力列表项不能超过 40 个字符')).max(20, '能力列表过长'),
      z.null(),
    ]),
  )
  .refine((value) => {
    try {
      return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_CAPABILITIES_BYTES;
    } catch {
      return false;
    }
  }, `capabilities 必须为不超过 ${MAX_CAPABILITIES_BYTES} 字节的 JSON 对象`);

const createModelServiceSchema = z
  .object({
    provider_key: providerKeySchema,
    display_name: displayNameSchema,
    base_url: baseUrlSchema.optional(),
    endpoints: endpointsSchema.optional(),
    api_key: apiKeySchema.optional(),
    request_timeout_seconds: requestTimeoutSchema.optional(),
    stream_enabled: z.boolean().optional(),
    custom_headers: customHeadersSchema.optional(),
  })
  .strict();

const updateModelServiceSchema = z
  .object({
    display_name: displayNameSchema.optional(),
    base_url: baseUrlSchema.optional(),
    endpoints: endpointsSchema.optional(),
    api_key: apiKeySchema.optional(),
    status: z.enum(['active', 'disabled']).optional(),
    request_timeout_seconds: requestTimeoutSchema.optional(),
    stream_enabled: z.boolean().optional(),
    custom_headers: customHeadersSchema.optional(),
  })
  .strict();

const createModelServiceKeySchema = z
  .object({
    api_key: apiKeySchema,
    label: keyLabelSchema.optional(),
  })
  .strict();
const updateModelServiceKeySchema = z
  .object({
    enabled: z.boolean().optional(),
    label: keyLabelSchema.optional(),
    api_key: apiKeySchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.enabled !== undefined || value.label !== undefined || value.api_key !== undefined,
    { message: '至少需要修改一个字段' },
  );

const unitPriceSchema = z
  .number()
  .min(0, { message: '单价不能为负数' })
  .max(1_000_000, { message: '单价超出允许范围' })
  .refine((value) => Number.isFinite(value), { message: '单价必须为数字' });

const createModelSchema = z
  .object({
    service_id: uuidSchema,
    name: modelNameSchema,
    model_type: z.enum(['chat', 'embedding', 'image', 'rerank']).optional(),
    capabilities: capabilitiesSchema.optional(),
    input_price_per_million: unitPriceSchema.optional(),
    output_price_per_million: unitPriceSchema.optional(),
    model_group: modelGroupSchema.optional(),
    display_name: displayNameSchema.optional(),
    model_kinds: modelKindsSchema.optional(),
    embedding_dimension: embeddingDimensionSchema.optional(),
    embedding_dimensions_supported: z.boolean().nullable().optional(),
    context_window: tokenBoundSchema.optional(),
    max_output_tokens: tokenBoundSchema.optional(),
  })
  .strict();

const updateModelSchema = z
  .object({
    name: modelNameSchema.optional(),
    enabled: z.boolean().optional(),
    capabilities: capabilitiesSchema.optional(),
    input_price_per_million: unitPriceSchema.optional(),
    output_price_per_million: unitPriceSchema.optional(),
    model_group: modelGroupSchema.optional(),
    display_name: displayNameSchema.optional(),
    model_kinds: modelKindsSchema.optional(),
    embedding_dimension: embeddingDimensionSchema.optional(),
    embedding_dimensions_supported: z.boolean().nullable().optional(),
    context_window: tokenBoundSchema.optional(),
    max_output_tokens: tokenBoundSchema.optional(),
  })
  .strict();

const testConnectionSchema = z
  .object({
    model_id: uuidSchema.optional(),
    model_type: z.enum(['chat', 'embedding', 'rerank']).optional(),
  })
  .strict();

const MODEL_CONFIG_FIELDS = new Set([
  'provider_key',
  'display_name',
  'base_url',
  'endpoints',
  'api_key',
  'status',
  'name',
  'model_type',
  'capabilities',
  'enabled',
  'request_timeout_seconds',
  'stream_enabled',
  'custom_headers',
  'model_group',
  'display_name',
  'model_kinds',
  'embedding_dimension',
  'embedding_dimensions_supported',
  'context_window',
  'max_output_tokens',
]);

function validationError(
  issues: { field: string; message: string }[],
  code: 'VALIDATION_FAILED' | 'MODEL_CONFIG_INVALID' = 'VALIDATION_FAILED',
): AppError {
  return new AppError({
    code,
    message: code === 'MODEL_CONFIG_INVALID' ? '模型配置参数非法' : '请求参数校验失败',
    status: 400,
    details: { issues },
  });
}

function mapZodIssues(error: z.ZodError): { field: string; message: string }[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }));
}

function parseWithSchema<T>(
  raw: unknown,
  schema: z.ZodType<T>,
  options: { configCode?: boolean } = {},
): T {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = mapZodIssues(result.error);
    const hasUnrecognizedKeys = result.error.issues.some(
      (issue) => issue.code === 'unrecognized_keys',
    );
    const hasConfigFieldIssue =
      options.configCode &&
      result.error.issues.some(
        (issue) => typeof issue.path[0] === 'string' && MODEL_CONFIG_FIELDS.has(issue.path[0]),
      );
    throw validationError(
      issues,
      hasConfigFieldIssue && !hasUnrecognizedKeys ? 'MODEL_CONFIG_INVALID' : 'VALIDATION_FAILED',
    );
  }
  return result.data;
}

function assertValidProviderKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!PROVIDER_KEY_PATTERN.test(normalized)) {
    throw validationError(
      [
        {
          field: 'provider_key',
          message: '服务商标识仅支持小写字母、数字、下划线和连字符，且以字母或数字开头',
        },
      ],
      'MODEL_CONFIG_INVALID',
    );
  }
  return normalized;
}

/**
 * Validates and normalizes a provider Base URL.
 *
 * Only http/https origins without embedded credentials, query strings or
 * fragments are accepted. Trailing slashes are removed so duplicate provider
 * entries cannot bypass uniqueness by cosmetic URL differences.
 */
export function normalizeBaseUrl(raw: string, field = 'base_url'): string {
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_BASE_URL_LENGTH) {
    throw validationError(
      [{ field, message: `Base URL 长度必须在 1 到 ${MAX_BASE_URL_LENGTH} 之间` }],
      'MODEL_CONFIG_INVALID',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw validationError([{ field, message: 'Base URL 必须为合法 URL' }], 'MODEL_CONFIG_INVALID');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw validationError(
      [{ field, message: 'Base URL 仅支持 http 或 https 协议' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (parsed.username || parsed.password) {
    throw validationError(
      [{ field, message: 'Base URL 不能包含用户名或密码' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (parsed.search || parsed.hash) {
    throw validationError(
      [{ field, message: 'Base URL 不能包含查询参数或片段' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (!parsed.hostname) {
    throw validationError([{ field, message: 'Base URL 必须包含主机名' }], 'MODEL_CONFIG_INVALID');
  }
  const normalized = parsed.toString().replace(/\/+$/, '');
  if (normalized.length > MAX_BASE_URL_LENGTH) {
    throw validationError(
      [{ field, message: `Base URL 不能超过 ${MAX_BASE_URL_LENGTH} 个字符` }],
      'MODEL_CONFIG_INVALID',
    );
  }
  return normalized;
}

function normalizeEndpointInputs(
  rawEndpoints: z.infer<typeof endpointsSchema>,
  options: { keepIds: boolean },
): NormalizedEndpointInput[] {
  const normalizedEntries: ModelServiceEndpointInput[] = [];
  for (const [index, item] of rawEndpoints.entries()) {
    let baseUrl: string;
    try {
      baseUrl = normalizeBaseUrl(item.base_url, `endpoints.${index}.base_url`);
    } catch (error) {
      if (error instanceof AppError) {
        const detailIssues = (
          error.details as { issues?: { field: string; message: string }[] } | undefined
        )?.issues;
        throw validationError(
          detailIssues?.length
            ? detailIssues
            : [{ field: `endpoints.${index}.base_url`, message: error.message }],
          'MODEL_CONFIG_INVALID',
        );
      }
      throw error;
    }
    normalizedEntries.push({
      ...(item.id ? { id: item.id } : {}),
      type: item.type,
      base_url: baseUrl,
      ...(item.is_default_chat !== undefined ? { is_default_chat: item.is_default_chat } : {}),
    });
  }
  const issues = findEndpointInputIssues(normalizedEntries);
  if (issues.length > 0) {
    throw validationError(issues, 'MODEL_CONFIG_INVALID');
  }
  return normalizeEndpointDefaults(normalizedEntries, { keepIds: options.keepIds });
}

function resolveCreateEndpoints(values: {
  base_url?: string;
  endpoints?: z.infer<typeof endpointsSchema>;
}): NormalizedEndpointInput[] {
  const hasLegacy = values.base_url !== undefined;
  const hasEndpoints = values.endpoints !== undefined;
  if (hasLegacy && hasEndpoints) {
    throw validationError(
      [{ field: 'endpoints', message: 'base_url 与 endpoints 只能二选一' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (hasEndpoints) {
    return normalizeEndpointInputs(values.endpoints ?? [], { keepIds: false });
  }
  if (hasLegacy) {
    return [legacyEndpointInput(normalizeBaseUrl(values.base_url ?? ''))];
  }
  throw validationError(
    [{ field: 'base_url', message: '必须提供 base_url 或 endpoints' }],
    'MODEL_CONFIG_INVALID',
  );
}

/** Validates and normalizes a model service creation request body. */
export function parseCreateModelService(raw: unknown): CreateModelServiceInput {
  const parsed = parseWithSchema(raw, createModelServiceSchema, { configCode: true });
  const endpoints = resolveCreateEndpoints({
    ...(parsed.base_url !== undefined ? { base_url: parsed.base_url } : {}),
    ...(parsed.endpoints !== undefined ? { endpoints: parsed.endpoints } : {}),
  });
  const input: CreateModelServiceInput = {
    provider_key: assertValidProviderKey(parsed.provider_key),
    display_name: parsed.display_name,
    endpoints,
  };
  if (parsed.api_key !== undefined) input.api_key = parsed.api_key;
  if (parsed.request_timeout_seconds !== undefined) {
    input.request_timeout_seconds = parsed.request_timeout_seconds;
  }
  if (parsed.stream_enabled !== undefined) input.stream_enabled = parsed.stream_enabled;
  if (parsed.custom_headers !== undefined) input.custom_headers = parsed.custom_headers;
  return input;
}

/** Validates a partial service update; unknown fields and empty patches are rejected. */
export function parseUpdateModelServicePatch(raw: unknown): UpdateModelServicePatch {
  const parsed = parseWithSchema(raw, updateModelServiceSchema, { configCode: true });
  const patch: UpdateModelServicePatch = {};
  if (parsed.display_name !== undefined) {
    patch.display_name = parsed.display_name;
  }
  if (parsed.base_url !== undefined || parsed.endpoints !== undefined) {
    if (parsed.base_url !== undefined && parsed.endpoints !== undefined) {
      throw validationError(
        [{ field: 'endpoints', message: 'base_url 与 endpoints 只能二选一' }],
        'MODEL_CONFIG_INVALID',
      );
    }
    if (parsed.endpoints !== undefined) {
      patch.endpoints = normalizeEndpointInputs(parsed.endpoints, { keepIds: true });
    } else if (parsed.base_url !== undefined) {
      patch.base_url = normalizeBaseUrl(parsed.base_url);
    }
  }
  if (parsed.api_key !== undefined) {
    patch.api_key = parsed.api_key;
  }
  if (parsed.status !== undefined) {
    patch.status = parsed.status;
  }
  if (parsed.request_timeout_seconds !== undefined) {
    patch.request_timeout_seconds = parsed.request_timeout_seconds;
  }
  if (parsed.stream_enabled !== undefined) {
    patch.stream_enabled = parsed.stream_enabled;
  }
  if (parsed.custom_headers !== undefined) {
    patch.custom_headers = parsed.custom_headers;
  }
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要修改一个字段' }]);
  }
  return patch;
}

/** Default multi-select kinds for a legacy single model_type. */
export function defaultModelKindsForType(modelType: StoredModelType): ModelKind[] {
  if (modelType === 'image') return ['text', 'image'];
  if (modelType === 'embedding') return ['embedding'];
  if (modelType === 'rerank') return ['rerank'];
  if (modelType === 'audio') return ['audio'];
  if (modelType === 'video') return ['video'];
  if (modelType === 'speech') return ['speech'];
  if (modelType === 'transcription') return ['transcription'];
  return ['text'];
}

/**
 * Single source of truth: derives the legacy routing `model_type` from the
 * canonical Cherry model kinds. Keeps the existing multimodal precedence
 * (image > embedding > rerank-without-text > text/chat) and stops mapping
 * audio/video/speech/transcription-only models to `chat`.
 */
export function modelTypeFromKinds(kinds: readonly ModelKind[]): StoredModelType {
  const set = new Set(kinds);
  if (set.has('image')) return 'image';
  if (set.has('embedding')) return 'embedding';
  if (set.has('rerank') && !set.has('text')) return 'rerank';
  if (set.has('text')) return 'chat';
  for (const kind of MODEL_KINDS) {
    if (set.has(kind)) return kind as StoredModelType;
  }
  return 'chat';
}

/** Validates and normalizes a model creation request body. */
export function parseCreateModel(raw: unknown): CreateModelInput {
  const parsed = parseWithSchema(raw, createModelSchema, { configCode: true });
  if (parsed.model_type === undefined && parsed.model_kinds === undefined) {
    throw validationError(
      [{ field: 'model_type', message: '必须提供 model_type 或 model_kinds' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  const kinds = parsed.model_kinds ?? defaultModelKindsForType(parsed.model_type!);
  const input: CreateModelInput = {
    service_id: parsed.service_id.toLowerCase(),
    name: parsed.name,
    model_type: modelTypeFromKinds(kinds),
    capabilities: parsed.capabilities ?? {},
    input_price_per_million: parsed.input_price_per_million ?? 0,
    output_price_per_million: parsed.output_price_per_million ?? 0,
  };
  if (parsed.model_kinds !== undefined) input.model_kinds = kinds;
  if (parsed.model_group !== undefined) input.model_group = parsed.model_group;
  if (parsed.display_name !== undefined) input.display_name = parsed.display_name;
  if (parsed.context_window !== undefined) input.context_window = parsed.context_window;
  if (parsed.max_output_tokens !== undefined) input.max_output_tokens = parsed.max_output_tokens;
  if (parsed.embedding_dimension !== undefined) {
    input.embedding_dimension = parsed.embedding_dimension;
  }
  if (parsed.embedding_dimensions_supported !== undefined) {
    input.embedding_dimensions_supported = parsed.embedding_dimensions_supported;
  }
  return input;
}

/** Validates a partial model update; unknown fields and empty patches are rejected. */
export function parseUpdateModelPatch(raw: unknown): UpdateModelPatch {
  const parsed = parseWithSchema(raw, updateModelSchema, { configCode: true });
  const patch: UpdateModelPatch = {};
  if (parsed.name !== undefined) {
    patch.name = parsed.name;
  }
  if (parsed.enabled !== undefined) {
    patch.enabled = parsed.enabled;
  }
  if (parsed.capabilities !== undefined) {
    patch.capabilities = parsed.capabilities;
  }
  if (parsed.input_price_per_million !== undefined) {
    patch.input_price_per_million = parsed.input_price_per_million;
  }
  if (parsed.output_price_per_million !== undefined) {
    patch.output_price_per_million = parsed.output_price_per_million;
  }
  if (parsed.model_group !== undefined) {
    patch.model_group = parsed.model_group;
  }
  if (parsed.display_name !== undefined) {
    patch.display_name = parsed.display_name;
  }
  if (parsed.model_kinds !== undefined) {
    patch.model_kinds = parsed.model_kinds;
  }
  if (parsed.embedding_dimension !== undefined) {
    patch.embedding_dimension = parsed.embedding_dimension;
  }
  if (parsed.embedding_dimensions_supported !== undefined) {
    patch.embedding_dimensions_supported = parsed.embedding_dimensions_supported;
  }
  if (parsed.context_window !== undefined) {
    patch.context_window = parsed.context_window;
  }
  if (parsed.max_output_tokens !== undefined) {
    patch.max_output_tokens = parsed.max_output_tokens;
  }
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要修改一个字段' }]);
  }
  return patch;
}

/** Validates a new API key for the service key list. */
export function parseCreateModelServiceKey(raw: unknown): CreateModelServiceKeyInput {
  const parsed = parseWithSchema(raw, createModelServiceKeySchema, { configCode: true });
  return parsed.label !== undefined
    ? { api_key: parsed.api_key, label: parsed.label }
    : { api_key: parsed.api_key };
}

/** Validates an API key edit (enable/disable, label, and/or in-place value change). */
export function parseUpdateModelServiceKeyPatch(raw: unknown): UpdateModelServiceKeyPatch {
  const parsed = parseWithSchema(raw, updateModelServiceKeySchema);
  const patch: UpdateModelServiceKeyPatch = {};
  if (parsed.enabled !== undefined) patch.enabled = parsed.enabled;
  if (parsed.label !== undefined) patch.label = parsed.label;
  if (parsed.api_key !== undefined) patch.api_key = parsed.api_key;
  return patch;
}

/** Validates a manual connection-test body; at least one selector is required. */
export function parseTestConnectionInput(raw: unknown): TestConnectionInput {
  const parsed = parseWithSchema(raw, testConnectionSchema, { configCode: true });
  if (parsed.model_id === undefined && parsed.model_type === undefined) {
    throw validationError([
      { field: '', message: '必须提供 model_id 或 model_type 以选择要测试的模型' },
    ]);
  }
  return {
    model_id: parsed.model_id?.toLowerCase() ?? null,
    model_type: parsed.model_type ?? null,
  };
}

/** Validates and normalizes a path resource ID for model endpoints. */
export function parseModelResourceId(raw: string | undefined, field = 'id'): string {
  const result = uuidSchema.safeParse(raw);
  if (!result.success) {
    throw validationError([{ field, message: 'ID 必须为合法的 UUID' }]);
  }
  return result.data.toLowerCase();
}
