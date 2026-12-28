import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';

export type ModelType = 'chat' | 'embedding' | 'image';
export type ModelServiceStatus = 'active' | 'disabled';
export type ModelLastTestStatus = 'untested' | 'testing' | 'ok' | 'failed';
export type ModelBindingKey = 'chat' | 'embedding' | 'fallback_chat';
export type ModelCapabilities = Record<string, boolean | string | number | null>;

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

export interface ModelServiceDto {
  id: string;
  provider_key: string;
  display_name: string;
  base_url: string;
  api_key_last4: string;
  status: ModelServiceStatus;
  last_test_status: ModelLastTestStatus;
  last_test_at: string | null;
  last_test_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ModelDto {
  id: string;
  service_id: string;
  name: string;
  model_type: ModelType;
  enabled: boolean;
  capabilities: ModelCapabilities;
  input_price_per_million: number;
  output_price_per_million: number;
  created_at: string;
  updated_at: string;
}

export interface ModelBindingsDto {
  chat: string | null;
  embedding: string | null;
  fallback_chat: string | null;
}

export interface ConnectionTestResultDto {
  ok: boolean;
  latency_ms: number;
  error_code: string | null;
  message: string;
}

export interface CreateModelServiceInput {
  provider_key: string;
  display_name: string;
  base_url: string;
  api_key: string;
}

export interface UpdateModelServicePatch {
  display_name?: string;
  base_url?: string;
  api_key?: string;
  status?: ModelServiceStatus;
}

export interface CreateModelInput {
  service_id: string;
  name: string;
  model_type: ModelType;
  capabilities: ModelCapabilities;
  input_price_per_million: number;
  output_price_per_million: number;
}

export interface UpdateModelPatch {
  name?: string;
  enabled?: boolean;
  capabilities?: ModelCapabilities;
  input_price_per_million?: number;
  output_price_per_million?: number;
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
export const MAX_CAPABILITIES_BYTES = 4096;

const PROVIDER_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const API_KEY_FORBIDDEN_PATTERN = /[\u0000-\u0020\u007f]/;
const CAPABILITY_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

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
const apiKeySchema = z
  .string()
  .trim()
  .min(MIN_API_KEY_LENGTH, `API Key 至少需要 ${MIN_API_KEY_LENGTH} 个字符`)
  .max(MAX_API_KEY_LENGTH, `API Key 不能超过 ${MAX_API_KEY_LENGTH} 个字符`)
  .refine((value) => !API_KEY_FORBIDDEN_PATTERN.test(value), 'API Key 不能包含空白或控制字符');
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
    base_url: baseUrlSchema,
    api_key: apiKeySchema,
  })
  .strict();

const updateModelServiceSchema = z
  .object({
    display_name: displayNameSchema.optional(),
    base_url: baseUrlSchema.optional(),
    api_key: apiKeySchema.optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .strict();

const unitPriceSchema = z
  .number()
  .min(0, { message: '单价不能为负数' })
  .max(1_000_000, { message: '单价超出允许范围' })
  .refine((value) => Number.isFinite(value), { message: '单价必须为数字' });

const createModelSchema = z
  .object({
    service_id: uuidSchema,
    name: modelNameSchema,
    model_type: z.enum(['chat', 'embedding', 'image']),
    capabilities: capabilitiesSchema.optional(),
    input_price_per_million: unitPriceSchema.optional(),
    output_price_per_million: unitPriceSchema.optional(),
  })
  .strict();

const updateModelSchema = z
  .object({
    name: modelNameSchema.optional(),
    enabled: z.boolean().optional(),
    capabilities: capabilitiesSchema.optional(),
    input_price_per_million: unitPriceSchema.optional(),
    output_price_per_million: unitPriceSchema.optional(),
  })
  .strict();

const testConnectionSchema = z
  .object({
    model_id: uuidSchema.optional(),
    model_type: z.enum(['chat', 'embedding']).optional(),
  })
  .strict();

const modelBindingsSchema = z
  .object({
    chat: uuidSchema.nullable().optional(),
    embedding: uuidSchema.nullable().optional(),
    fallback_chat: uuidSchema.nullable().optional(),
  })
  .strict();

const MODEL_CONFIG_FIELDS = new Set([
  'provider_key',
  'display_name',
  'base_url',
  'api_key',
  'status',
  'name',
  'model_type',
  'capabilities',
  'enabled',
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
export function normalizeBaseUrl(raw: string): string {
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_BASE_URL_LENGTH) {
    throw validationError(
      [{ field: 'base_url', message: `Base URL 长度必须在 1 到 ${MAX_BASE_URL_LENGTH} 之间` }],
      'MODEL_CONFIG_INVALID',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw validationError(
      [{ field: 'base_url', message: 'Base URL 必须为合法 URL' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw validationError(
      [{ field: 'base_url', message: 'Base URL 仅支持 http 或 https 协议' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (parsed.username || parsed.password) {
    throw validationError(
      [{ field: 'base_url', message: 'Base URL 不能包含用户名或密码' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (parsed.search || parsed.hash) {
    throw validationError(
      [{ field: 'base_url', message: 'Base URL 不能包含查询参数或片段' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  if (!parsed.hostname) {
    throw validationError(
      [{ field: 'base_url', message: 'Base URL 必须包含主机名' }],
      'MODEL_CONFIG_INVALID',
    );
  }
  const normalized = parsed.toString().replace(/\/+$/, '');
  if (normalized.length > MAX_BASE_URL_LENGTH) {
    throw validationError(
      [{ field: 'base_url', message: `Base URL 不能超过 ${MAX_BASE_URL_LENGTH} 个字符` }],
      'MODEL_CONFIG_INVALID',
    );
  }
  return normalized;
}

/** Validates and normalizes a model service creation request body. */
export function parseCreateModelService(raw: unknown): CreateModelServiceInput {
  const parsed = parseWithSchema(raw, createModelServiceSchema, { configCode: true });
  return {
    provider_key: assertValidProviderKey(parsed.provider_key),
    display_name: parsed.display_name,
    base_url: normalizeBaseUrl(parsed.base_url),
    api_key: parsed.api_key,
  };
}

/** Validates a partial service update; unknown fields and empty patches are rejected. */
export function parseUpdateModelServicePatch(raw: unknown): UpdateModelServicePatch {
  const parsed = parseWithSchema(raw, updateModelServiceSchema, { configCode: true });
  const patch: UpdateModelServicePatch = {};
  if (parsed.display_name !== undefined) {
    patch.display_name = parsed.display_name;
  }
  if (parsed.base_url !== undefined) {
    patch.base_url = normalizeBaseUrl(parsed.base_url);
  }
  if (parsed.api_key !== undefined) {
    patch.api_key = parsed.api_key;
  }
  if (parsed.status !== undefined) {
    patch.status = parsed.status;
  }
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要修改一个字段' }]);
  }
  return patch;
}

/** Validates and normalizes a model creation request body. */
export function parseCreateModel(raw: unknown): CreateModelInput {
  const parsed = parseWithSchema(raw, createModelSchema, { configCode: true });
  return {
    service_id: parsed.service_id.toLowerCase(),
    name: parsed.name,
    model_type: parsed.model_type,
    capabilities: parsed.capabilities ?? {},
    input_price_per_million: parsed.input_price_per_million ?? 0,
    output_price_per_million: parsed.output_price_per_million ?? 0,
  };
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
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要修改一个字段' }]);
  }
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

/**
 * Validates a complete default-binding replacement.
 *
 * Omitted or null properties explicitly clear that binding. The service layer
 * verifies type matching, enabled state and ownership before persisting.
 */
export function parseModelBindings(raw: unknown): ModelBindingsDto {
  const parsed = parseWithSchema(raw, modelBindingsSchema);
  return {
    chat: parsed.chat?.toLowerCase() ?? null,
    embedding: parsed.embedding?.toLowerCase() ?? null,
    fallback_chat: parsed.fallback_chat?.toLowerCase() ?? null,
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
