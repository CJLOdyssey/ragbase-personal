import { primaryEndpointBaseUrl, type ModelEndpointType } from '@/lib/model/endpoints';

export type { ModelEndpointType };

export type ModelType = 'chat' | 'embedding' | 'image' | 'rerank';
export type StoredModelType = ModelType | 'audio' | 'video' | 'speech' | 'transcription';

export interface ModelServiceKeyDto {
  id: string;
  api_key_last4: string;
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
  request_timeout_seconds?: number | null;
  stream_enabled?: boolean;
  custom_headers?: Record<string, string>;
  api_key_last4: string;
  status: 'active' | 'disabled' | 'deleted' | string;
  last_test_status: 'untested' | 'testing' | 'ok' | 'failed' | string;
  last_test_at: string | null;
  last_test_error: string | null;
  keys?: ModelServiceKeyDto[];
  created_at: string;
  updated_at: string;
}

/** 兼容旧测试夹具/旧响应：只提供 endpoints 或仅提供 base_url 时都可解析出主地址。 */
export interface ServiceAddressLike {
  endpoints?: readonly ModelServiceEndpointDto[];
  base_url?: string;
}

/** 服务商详情页「API 地址」与品牌识别使用的主地址：默认对话端点优先，其次第一条端点。 */
export function getServiceBaseUrl(service: ServiceAddressLike): string {
  const endpoints = service.endpoints ?? [];
  if (endpoints.length > 0) return primaryEndpointBaseUrl(endpoints);
  return typeof service.base_url === 'string' ? service.base_url : '';
}

export interface ModelDto {
  id: string;
  service_id: string;
  name: string;
  model_type: ModelType | string;
  model_group?: string;
  display_name?: string;
  model_kinds?: string[];
  embedding_dimension?: number | null;
  embedding_dimensions_supported?: boolean | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
  capabilities: Record<string, unknown>;
  enabled: boolean;
  input_price_per_million?: number | string | null;
  output_price_per_million?: number | string | null;
  created_at: string;
  updated_at: string;
}

export interface ConnectionTestResultDto {
  ok: boolean;
  latency_ms: number;
  model_id?: string | null;
  model_name?: string | null;
  model_type?: string | null;
  error_code?: string | null;
  message?: string | null;
}

export interface PresetModel {
  readonly type: ModelType;
  readonly name: string;
}

export interface ProviderPreset {
  readonly key: string;
  readonly label: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly keywords: string;
  readonly models: readonly PresetModel[];
}

export const QUICK_PROVIDER_LIMIT = 5;
export const SERVICE_NAME_MAX_LENGTH = 80;
export const MODEL_NAME_MAX_LENGTH = 160;
export const BASE_URL_MAX_LENGTH = 500;
export const API_KEY_MIN_LENGTH = 8;
export const API_KEY_MAX_LENGTH = 512;

export const AI_PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    key: 'deepseek',
    label: 'DeepSeek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keywords: 'ds deepseek',
    models: [{ type: 'chat', name: 'deepseek-flash' }],
  },
  {
    key: 'qwen',
    label: '通义千问',
    name: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keywords: 'qwen 通义 千问 阿里 dashscope',
    models: [
      { type: 'chat', name: 'qwen4-max' },
      { type: 'chat', name: 'qwen3.7-plus' },
      { type: 'chat', name: 'qwen3.8-flash' },
      { type: 'embedding', name: 'qwen3.7-text-embedding' },
    ],
  },
  {
    key: 'siliconflow',
    label: '硅基流动',
    name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keywords: 'siliconflow 硅基流动',
    models: [
      { type: 'chat', name: 'Qwen/Qwen2.5-7B-Instruct' },
      { type: 'embedding', name: 'BAAI/bge-m3' },
    ],
  },
  {
    key: 'openai',
    label: 'OpenAI',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keywords: 'gpt chatgpt openai',
    models: [
      { type: 'chat', name: 'gpt-4o-mini' },
      { type: 'embedding', name: 'text-embedding-3-small' },
    ],
  },
  {
    key: 'ollama',
    label: 'Ollama',
    name: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    keywords: 'ollama local 本地',
    models: [
      { type: 'chat', name: 'qwen2.5:7b' },
      { type: 'embedding', name: 'nomic-embed-text' },
    ],
  },
  {
    key: 'zhipu',
    label: '智谱 AI',
    name: '智谱 AI',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keywords: 'zhipu 智谱 glm',
    models: [
      { type: 'chat', name: 'glm-5.4' },
      { type: 'chat', name: 'glm-5.3' },
      { type: 'chat', name: 'glm-5.3-flash' },
      { type: 'embedding', name: 'embedding-3' },
    ],
  },
  {
    key: 'moonshot',
    label: '月之暗面',
    name: '月之暗面',
    baseUrl: 'https://api.moonshot.cn/v1',
    keywords: 'moonshot kimi 月之暗面',
    models: [
      { type: 'chat', name: 'kimi-k2.6' },
      { type: 'chat', name: 'kimi-k2.5' },
      { type: 'chat', name: 'kimi-k2-thinking' },
    ],
  },
  {
    key: 'volcengine',
    label: '火山方舟',
    name: '火山方舟',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keywords: 'volcengine 火山 方舟 豆包 doubao ark',
    models: [
      { type: 'chat', name: 'doubao-seed-evolving' },
      { type: 'chat', name: 'doubao-seed-2-2-turbo-261215' },
      { type: 'chat', name: 'doubao-seed-2-1-pro-260915' },
      { type: 'chat', name: 'doubao-seed-2-1-lite-260915' },
    ],
  },
  {
    key: 'gemini',
    label: 'Google Gemini',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keywords: 'gemini google 谷歌',
    models: [
      { type: 'chat', name: 'gemini-4-argon' },
      { type: 'chat', name: 'gemini-3.8-flash' },
      { type: 'chat', name: 'gemini-3.5-flash-lite' },
      { type: 'embedding', name: 'gemini-embedding-2' },
    ],
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keywords: 'openrouter',
    models: [
      { type: 'chat', name: 'anthropic/claude-sonnet-5.5' },
      { type: 'chat', name: 'openai/gpt-6.3-astra' },
      { type: 'chat', name: 'google/gemini-4-neon' },
      { type: 'chat', name: 'deepseek/deepseek-v4.1-flash' },
    ],
  },
];

export interface GroupedServices {
  readonly enabled: readonly ModelServiceDto[];
  readonly disabled: readonly ModelServiceDto[];
}

/** Splits services into the two list groups shown in the provider sidebar. */
export function groupServicesByEnabled(services: readonly ModelServiceDto[]): GroupedServices {
  const enabled: ModelServiceDto[] = [];
  const disabled: ModelServiceDto[] = [];
  for (const service of services) {
    if (isServiceActive(service)) {
      enabled.push(service);
    } else {
      disabled.push(service);
    }
  }
  return { enabled, disabled };
}

export function getPresetByKey(key: string | null | undefined): ProviderPreset | null {
  if (!key) return null;
  return AI_PROVIDER_PRESETS.find((preset) => preset.key === key) ?? null;
}

export function normalizeBaseUrlInput(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/** Validates an inline API Base URL draft; returns a field message or null when valid. */
export function validateBaseUrlInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '请输入 API 地址';
  if (value.length > BASE_URL_MAX_LENGTH) {
    return `API 地址不能超过 ${BASE_URL_MAX_LENGTH} 个字符`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'API 地址仅支持 http 或 https 协议';
    }
    if (parsed.username || parsed.password) return 'API 地址不能包含用户名或密码';
    if (parsed.search || parsed.hash) return 'API 地址不能包含查询参数或片段';
    if (!parsed.hostname) return 'API 地址必须包含主机名';
  } catch {
    return 'API 地址必须为合法 URL';
  }
  return null;
}

export function getPresetKeyByBaseUrl(baseUrl: string | null | undefined): string {
  const normalized = normalizeBaseUrlInput(baseUrl ?? '');
  if (!normalized) return '';
  let origin = '';
  try {
    origin = new URL(normalized).origin;
  } catch {
    return '';
  }
  for (const preset of AI_PROVIDER_PRESETS) {
    try {
      if (new URL(preset.baseUrl).origin === origin) return preset.key;
    } catch {
      // Ignore malformed preset URLs; the constant list is validated by unit tests.
    }
  }
  return '';
}

export function getBrandKeyForProvider(name: string, baseUrl?: string | null): string {
  const text = `${name} ${baseUrl ?? ''}`.toLowerCase();
  if (!text.replace(/\s+/g, '')) return '';
  if (/deepseek/.test(text)) return 'deepseek';
  if (/silicon|硅基/.test(text)) return 'siliconflow';
  if (/qwen|通义|千问|dashscope|aliyuncs/.test(text)) return 'qwen';
  if (/openai|chatgpt|\bgpt\b/.test(text)) return 'openai';
  if (/ollama|localhost:11434/.test(text)) return 'ollama';
  if (/zhipu|智谱|glm|bigmodel/.test(text)) return 'zhipu';
  if (/moonshot|kimi|月之暗面/.test(text)) return 'moonshot';
  if (/volc|火山|方舟|doubao|豆包|ark\.cn/.test(text)) return 'volcengine';
  if (/gemini|google|谷歌/.test(text)) return 'gemini';
  if (/openrouter/.test(text)) return 'openrouter';
  return '';
}

export function getBrandKeyForService(
  service: Pick<ModelServiceDto, 'provider_key' | 'display_name'> & ServiceAddressLike,
): string {
  const direct = getBrandKeyForProvider(service.provider_key);
  if (direct) return direct;
  return getBrandKeyForProvider(
    `${service.display_name} ${service.provider_key}`,
    getServiceBaseUrl(service),
  );
}

export function getProviderInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'AI';
  return Array.from(trimmed).slice(0, 1).join('').toUpperCase();
}

export function getProviderTone(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return hash % 6;
}

export function maskApiKeyTail(last4: string | null | undefined): string {
  const tail = (last4 ?? '').trim();
  if (!tail) return '未填写 API Key';
  return `••••••${tail}`;
}

export function formatServiceOptionLabel(
  service: Pick<ModelServiceDto, 'display_name' | 'api_key_last4'>,
): string {
  return `${service.display_name || '未命名服务'} · ${maskApiKeyTail(service.api_key_last4)}`;
}

export function formatPresetOptionLabel(preset: ProviderPreset): string {
  return `${preset.label} · ${preset.baseUrl}`;
}

export function findPresetByService(
  service: Pick<ModelServiceDto, 'provider_key' | 'display_name'> & ServiceAddressLike,
): ProviderPreset | null {
  const direct = getPresetByKey(service.provider_key);
  if (direct) return direct;
  const baseUrl = getServiceBaseUrl(service);
  const byBase = getPresetKeyByBaseUrl(baseUrl);
  if (byBase) return getPresetByKey(byBase);
  const brand = getBrandKeyForProvider(service.display_name, baseUrl);
  return getPresetByKey(brand);
}

export function getVisibleProviderPresets(expanded: boolean, query: string): ProviderPreset[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery) {
    return AI_PROVIDER_PRESETS.filter((preset) =>
      `${preset.label} ${preset.name} ${preset.keywords} ${preset.baseUrl}`
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }
  return expanded ? [...AI_PROVIDER_PRESETS] : AI_PROVIDER_PRESETS.slice(0, QUICK_PROVIDER_LIMIT);
}

export function getServiceModels(models: readonly ModelDto[], serviceId: string): ModelDto[] {
  return models.filter((model) => model.service_id === serviceId);
}

export function getModelsForType(models: readonly ModelDto[], type: ModelType): ModelDto[] {
  return models.filter((model) => model.model_type === type);
}

export function pickServiceTestTarget(
  serviceId: string,
  models: readonly ModelDto[],
): ModelDto | null {
  const serviceModels = getServiceModels(models, serviceId);
  if (serviceModels.length === 0) return null;
  return (
    serviceModels.find((model) => model.enabled && model.model_type === 'chat') ??
    serviceModels.find((model) => model.enabled) ??
    null
  );
}

export interface ServiceFormValues {
  presetKey: string;
  name: string;
  apiKey: string;
  baseUrl: string;
}

export interface ServiceFormErrors {
  apiKey?: string;
  baseUrl?: string;
}

export interface ValidateServiceFormOptions {
  editing: boolean;
  existingLast4?: string | null;
}

export interface ValidatedServiceDraft {
  errors: ServiceFormErrors;
  normalizedBaseUrl: string;
  apiKey: string;
}

export function validateServiceForm(
  values: ServiceFormValues,
  options: ValidateServiceFormOptions,
): ValidatedServiceDraft {
  const errors: ServiceFormErrors = {};
  const rawBaseUrl = values.baseUrl.trim();
  let normalizedBaseUrl = '';
  if (!rawBaseUrl) {
    errors.baseUrl = '请输入 API 地址';
  } else if (rawBaseUrl.length > BASE_URL_MAX_LENGTH) {
    errors.baseUrl = `API 地址不能超过 ${BASE_URL_MAX_LENGTH} 个字符`;
  } else {
    try {
      const parsed = new URL(rawBaseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.baseUrl = 'API 地址仅支持 http 或 https 协议';
      } else if (parsed.username || parsed.password) {
        errors.baseUrl = 'API 地址不能包含用户名或密码';
      } else if (parsed.search || parsed.hash) {
        errors.baseUrl = 'API 地址不能包含查询参数或片段';
      } else if (!parsed.hostname) {
        errors.baseUrl = 'API 地址必须包含主机名';
      } else {
        normalizedBaseUrl = normalizeBaseUrlInput(rawBaseUrl);
        if (normalizedBaseUrl.length > BASE_URL_MAX_LENGTH) {
          errors.baseUrl = `API 地址不能超过 ${BASE_URL_MAX_LENGTH} 个字符`;
        }
      }
    } catch {
      errors.baseUrl = 'API 地址必须为合法 URL';
    }
  }

  const rawApiKey = values.apiKey.trim();
  const hasNewKey = rawApiKey.length > 0;
  if (!hasNewKey && !options.editing) {
    errors.apiKey = '请输入 API Key';
  } else if (hasNewKey) {
    if (rawApiKey.length < API_KEY_MIN_LENGTH || rawApiKey.length > API_KEY_MAX_LENGTH) {
      errors.apiKey = `API Key 长度必须在 ${API_KEY_MIN_LENGTH} 到 ${API_KEY_MAX_LENGTH} 个字符之间`;
    } else if (/\s/.test(rawApiKey)) {
      errors.apiKey = 'API Key 不能包含空白字符';
    }
  }
  return { errors, normalizedBaseUrl, apiKey: hasNewKey ? rawApiKey : '' };
}

export function resolveServiceDisplayName(
  values: ServiceFormValues,
  editingName?: string | null,
): string {
  const provided = values.name.trim();
  if (provided) return provided.slice(0, SERVICE_NAME_MAX_LENGTH);
  const preset = getPresetByKey(values.presetKey);
  if (preset) return preset.name;
  if (editingName && editingName.trim()) return editingName.trim();
  return '自定义服务';
}

export function buildCreateServicePayload(values: ServiceFormValues) {
  const draft = validateServiceForm(values, { editing: false });
  const preset = getPresetByKey(values.presetKey);
  const name = resolveServiceDisplayName(values);
  return {
    provider_key: preset?.key ?? 'custom',
    display_name: name,
    endpoints: [
      { type: 'openai-chat' as const, base_url: draft.normalizedBaseUrl, is_default_chat: true },
    ],
    api_key: draft.apiKey,
  };
}

export function buildUpdateServicePayload(
  original: Pick<ModelServiceDto, 'display_name'> & ServiceAddressLike,
  values: ServiceFormValues,
  existingLast4?: string | null,
) {
  const draft = validateServiceForm(values, { editing: true, existingLast4 });
  const patch: { display_name?: string; base_url?: string; api_key?: string } = {};
  const name = resolveServiceDisplayName(values, original.display_name);
  if (name !== original.display_name) patch.display_name = name;
  if (
    draft.normalizedBaseUrl &&
    draft.normalizedBaseUrl !== normalizeBaseUrlInput(getServiceBaseUrl(original))
  ) {
    patch.base_url = draft.normalizedBaseUrl;
  }
  if (draft.apiKey) patch.api_key = draft.apiKey;
  return patch;
}

export interface ModelFormValues {
  serviceId: string;
  modelType: ModelType;
  name: string;
}

export interface ModelFormErrors {
  serviceId?: string;
  name?: string;
}

export interface ValidateModelFormOptions {
  editingId?: string | null;
  existingModels?: readonly ModelDto[];
}

export function validateModelForm(
  values: ModelFormValues,
  options: ValidateModelFormOptions = {},
): ModelFormErrors {
  const errors: ModelFormErrors = {};
  const name = values.name.trim();
  if (!values.serviceId) errors.serviceId = '请选择所属服务商';
  if (!name) {
    errors.name = '请输入模型名称';
  } else if (name.length > MODEL_NAME_MAX_LENGTH) {
    errors.name = `模型名称不能超过 ${MODEL_NAME_MAX_LENGTH} 个字符`;
  } else if (/[\u0000-\u001f\u007f]/.test(name)) {
    errors.name = '模型名称不能包含控制字符';
  } else {
    const duplicate = (options.existingModels ?? []).some(
      (model) =>
        model.id !== options.editingId &&
        model.service_id === values.serviceId &&
        model.name === name,
    );
    if (duplicate) {
      errors.name = '该服务下已存在同名模型';
    }
  }
  return errors;
}

export function hasFormErrors(errors: {
  apiKey?: string;
  baseUrl?: string;
  serviceId?: string;
  name?: string;
}): boolean {
  return Object.values(errors).some(Boolean);
}

export interface ModelFilterOptions {
  query: string;
  type: 'all' | ModelType;
  serviceId: 'all' | string;
}

export function filterModels(
  models: readonly ModelDto[],
  services: readonly ModelServiceDto[],
  filters: ModelFilterOptions,
): ModelDto[] {
  const query = filters.query.trim().toLowerCase();
  const serviceNames = new Map(services.map((service) => [service.id, service.display_name]));
  return models.filter((model) => {
    if (filters.type !== 'all' && model.model_type !== filters.type) return false;
    if (filters.serviceId !== 'all' && model.service_id !== filters.serviceId) return false;
    if (!query) return true;
    const typeLabel =
      model.model_type === 'embedding'
        ? '向量模型 embedding'
        : model.model_type === 'rerank'
          ? '重排模型 rerank'
          : '对话模型 chat';
    return `${model.name} ${typeLabel} ${serviceNames.get(model.service_id) ?? ''}`
      .toLowerCase()
      .includes(query);
  });
}

export function getMissingPresetModels(
  service: Pick<ModelServiceDto, 'id' | 'provider_key' | 'display_name'> & ServiceAddressLike,
  models: readonly ModelDto[],
): PresetModel[] {
  const preset = findPresetByService(service);
  if (!preset) return [];
  const serviceModels = getServiceModels(models, service.id);
  const existing = new Set(serviceModels.map((model) => model.name));
  return preset.models.filter((presetModel) => !existing.has(presetModel.name));
}

export function isServiceActive(service: Pick<ModelServiceDto, 'status'>): boolean {
  return service.status === 'active';
}

export function isTestStatusOk(service: Pick<ModelServiceDto, 'last_test_status'>): boolean {
  return service.last_test_status === 'ok';
}

export function isTestStatusFailed(service: Pick<ModelServiceDto, 'last_test_status'>): boolean {
  return service.last_test_status === 'failed';
}

export function isTestStatusTesting(service: Pick<ModelServiceDto, 'last_test_status'>): boolean {
  return service.last_test_status === 'testing';
}

export function getServiceVerificationLabel(service: ModelServiceDto): string {
  if (service.last_test_status === 'ok') return '已验证';
  if (service.last_test_status === 'failed') return '验证失败';
  if (service.last_test_status === 'testing') return '测试中';
  return '未验证';
}

export function getModelTypeLabel(type: string): string {
  if (type === 'embedding') return '向量模型';
  if (type === 'chat') return '对话模型';
  if (type === 'image') return '图片模型';
  if (type === 'rerank') return '重排模型';
  return type;
}

export function getModelTypeSubLabel(type: string): string {
  if (type === 'embedding') return '语义检索与召回';
  if (type === 'chat') return '对话与问答';
  if (type === 'image') return '图片理解与描述';
  return '';
}

export function getModelPresetPlaceholder(type: ModelType): string {
  if (type === 'embedding') return '例如 BAAI/bge-m3';
  if (type === 'image') return '例如 qwen-vl-max、gpt-4o-mini';
  return '例如 deepseek-flash、qwen4-max';
}

export function getModelTypeHint(type: ModelType): string {
  if (type === 'embedding') return '用于语义检索，让搜索理解近义表达。';
  if (type === 'image') {
    return '填写服务商提供的多模态模型名称或 ID；在知识库里按库选择，用于图片理解与描述。';
  }
  return '填写服务商提供的模型名称或 ID；用于 AI 回答与知识库问答。';
}

export function countModelsByService(serviceId: string, models: readonly ModelDto[]): number {
  return models.reduce((count, model) => (model.service_id === serviceId ? count + 1 : count), 0);
}

/** 单价输入框回填：0 视为未填写，保持空串以显示占位提示。 */
export function formatPriceInput(value: number | string | null | undefined): string {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return '';
  }
  return String(parsed);
}

export type PriceParseResult =
  { ok: true; input: number; output: number } | { ok: false; message: string };

/**
 * 解析两个单价输入框（元 / 百万 token）。空串按 0 处理（未配置），
 * 其余必须是 0 到 1e6 的有限数字，与后端 zod schema 的边界保持一致。
 */
export function parsePriceInputs(input: string, output: string): PriceParseResult {
  const parse = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (trimmed === '') return 0;
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return null;
    return value;
  };
  const inputValue = parse(input);
  if (inputValue === null) {
    return { ok: false, message: '输入单价需为 0 到 1000000 之间的数字（元 / 百万 token）' };
  }
  const outputValue = parse(output);
  if (outputValue === null) {
    return { ok: false, message: '输出单价需为 0 到 1000000 之间的数字（元 / 百万 token）' };
  }
  return { ok: true, input: inputValue, output: outputValue };
}

/** 模型类型多选标签（与后端 MODEL_KINDS 对齐）。 */
export const MODEL_KIND_OPTIONS = [
  { value: 'text', label: '文本' },
  { value: 'image', label: '图片' },
  { value: 'embedding', label: '嵌入' },
  { value: 'audio', label: '音频' },
  { value: 'video', label: '视频' },
  { value: 'rerank', label: '重排' },
  { value: 'speech', label: '语音' },
  { value: 'transcription', label: '转写' },
] as const;

/** 能力与模态多选（模型行上的彩色能力徽标）。 */
export const MODEL_CAP_OPTIONS = [
  { value: 'reasoning', label: '推理' },
  { value: 'tools', label: '工具调用' },
  { value: 'vision', label: '视觉' },
  { value: 'video', label: '视频' },
  { value: 'free', label: '免费' },
] as const;

export function getModelKindLabel(kind: string): string {
  return MODEL_KIND_OPTIONS.find((item) => item.value === kind)?.label ?? kind;
}

export function getModelCapLabel(cap: string): string {
  return MODEL_CAP_OPTIONS.find((item) => item.value === cap)?.label ?? cap;
}

/** 从 capabilities.caps 读取能力徽标数组（忽略非法项与重复项）。 */
export function getModelCaps(model: Pick<ModelDto, 'capabilities'>): string[] {
  const raw = model.capabilities?.caps;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** 从模型 ID 推断展示分组（有 '/' 取前缀，否则取首段）。 */
export function guessModelGroupFromName(name: string): string {
  const text = (name ?? '').trim();
  if (!text) return '';
  if (text.includes('/')) return (text.split('/')[0] || text).toLowerCase().slice(0, 60);
  const head = text.split(/[-_\s]/)[0] || text;
  return head.toLowerCase().slice(0, 60);
}

/** 模型展示分组：优先后端持久化的 model_group，其次按模型 ID 推断。 */
export function getModelGroupName(
  model: Pick<ModelDto, 'name' | 'model_group'> & { model_group?: string },
): string {
  const stored = (model.model_group ?? '').trim();
  return stored || guessModelGroupFromName(model.name);
}

export function getModelKinds(model: Pick<ModelDto, 'model_type' | 'model_kinds'>): string[] {
  const stored = model.model_kinds;
  if (Array.isArray(stored) && stored.length > 0) return stored;
  if (model.model_type === 'embedding') return ['embedding'];
  if (model.model_type === 'image') return ['text', 'image'];
  if (model.model_type === 'rerank') return ['rerank'];
  if (
    model.model_type === 'audio' ||
    model.model_type === 'video' ||
    model.model_type === 'speech' ||
    model.model_type === 'transcription'
  ) {
    return [model.model_type];
  }
  return ['text'];
}

/**
 * 多选类型折算为后端旧单值 model_type（image 优先于 chat，保证图片理解模型仍可被知识库选择；
 * 仅选重排时折算为 rerank，带文本能力时保留 chat）。
 */
export function legacyModelTypeFromKinds(kinds: readonly string[]): StoredModelType {
  if (kinds.includes('image')) return 'image';
  if (kinds.includes('embedding')) return 'embedding';
  if (kinds.includes('rerank') && !kinds.includes('text')) return 'rerank';
  if (kinds.includes('text')) return 'chat';
  const primary = kinds.find((kind) =>
    ['audio', 'video', 'speech', 'transcription'].includes(kind),
  );
  return (primary as StoredModelType | undefined) ?? 'chat';
}

export interface ModelReferenceInfo {
  knowledge_base_ids?: string[];
  knowledge_bases?: Array<{ id: string; name: string }>;
  retrieval_settings?: { rerank_model?: boolean; extension_model?: boolean };
}

export function modelReferencesOccupied(refs: ModelReferenceInfo | null | undefined): boolean {
  if (!refs) return false;
  return Boolean(
    refs.knowledge_bases?.length ||
    refs.knowledge_base_ids?.length ||
    refs.retrieval_settings?.rerank_model ||
    refs.retrieval_settings?.extension_model,
  );
}

/** Formats structured backend occupancy info for existing confirm/toast surfaces. */
export function formatModelReferenceText(refs: ModelReferenceInfo | null | undefined): string {
  if (!refs) return '';
  const parts: string[] = [];
  const kbNames = (refs.knowledge_bases ?? []).map((item) => `「${item.name}」`);
  if (kbNames.length > 0) {
    parts.push(`知识库 ${kbNames.join('、')}`);
  } else if (refs.knowledge_base_ids?.length) {
    parts.push(`${refs.knowledge_base_ids.length} 个知识库`);
  }
  if (refs.retrieval_settings?.rerank_model) parts.push('检索设置（重排模型）');
  if (refs.retrieval_settings?.extension_model) parts.push('检索设置（问题优化模型）');
  return parts.join('、');
}

export function buildServiceDeleteConfirmText(
  serviceName: string,
  modelCount: number,
  refs?: ModelReferenceInfo | null,
): string {
  const base = `删除服务商「${serviceName}」及其 ${modelCount} 个模型？`;
  const occupied = formatModelReferenceText(refs);
  if (!occupied) return base;
  return `${base}\n\n以下配置正在引用：${occupied}。确认仍要删除吗？`;
}

export function modelReferenceBlockedMessage(
  action: string,
  refs?: ModelReferenceInfo | null,
): string {
  const occupied = formatModelReferenceText(refs);
  return occupied
    ? `${action}：正被${occupied}引用，请先更换关联配置`
    : `${action}：仍被知识库或检索设置引用，请先更换关联配置`;
}

/** 服务商列表头像字：中文取首字，英数取前两位并大写。 */
export function getServiceAvatarText(name: string): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return 'AI';
  const chars = Array.from(trimmed);
  const first = chars[0] ?? 'A';
  if (/[\u4e00-\u9fff]/.test(first)) return first;
  const ascii = trimmed.replace(/[^A-Za-z0-9]/g, '');
  return (ascii.slice(0, 2) || first).toUpperCase();
}

/** 按 model.group 分组，保持模型原有相对顺序。 */
export function groupModelsByGroup(
  models: readonly ModelDto[],
): { group: string; models: ModelDto[] }[] {
  const map = new Map<string, ModelDto[]>();
  for (const model of models) {
    const group = getModelGroupName(model);
    const list = map.get(group);
    if (list) list.push(model);
    else map.set(group, [model]);
  }
  return Array.from(map.entries()).map(([group, items]) => ({ group, models: items }));
}

/** 服务商主密钥掩码显示（仅尾号来自后端，不伪造完整密钥）。 */
export function maskStoredKey(last4: string, reveal: boolean): string {
  if (!last4) return '尚未配置密钥';
  return `••••••••••••${reveal ? last4 : '••••'}`;
}

/** 解析自定义请求头 JSON 文本，返回对象或错误信息。 */
export function parseCustomHeadersInput(
  raw: string,
): { ok: true; headers: Record<string, string> } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, headers: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, message: '自定义请求头需为合法的 JSON 对象' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: '自定义请求头需为 JSON 对象（键值均为字符串）' };
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      return { ok: false, message: `请求头 ${key} 的值需为字符串` };
    }
    headers[key] = value;
  }
  return { ok: true, headers };
}

export function formatCustomHeadersInput(headers: Record<string, string> | undefined): string {
  if (!headers || Object.keys(headers).length === 0) return '';
  return JSON.stringify(headers, null, 2);
}
