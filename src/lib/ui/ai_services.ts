export type ModelType = 'chat' | 'embedding' | 'image';
export type BindingKey = 'chat' | 'embedding' | 'fallback_chat';

export interface ModelServiceDto {
  id: string;
  provider_key: string;
  display_name: string;
  base_url: string;
  api_key_last4: string;
  status: 'active' | 'disabled' | 'deleted' | string;
  last_test_status: 'untested' | 'testing' | 'ok' | 'failed' | string;
  last_test_at: string | null;
  last_test_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ModelDto {
  id: string;
  service_id: string;
  name: string;
  model_type: ModelType | string;
  capabilities: Record<string, unknown>;
  enabled: boolean;
  input_price_per_million?: number | string | null;
  output_price_per_million?: number | string | null;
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

export interface BindingRoleMeta {
  readonly key: BindingKey;
  readonly modelType: ModelType;
  readonly title: string;
  readonly typeLabel: string;
  readonly desc: string;
  readonly emptyText: string;
  readonly addLabel: string;
  readonly icon: 'message-square' | 'database' | 'layers';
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

export const BINDING_ROLE_ORDER: readonly BindingKey[] = ['chat', 'embedding', 'fallback_chat'];

export const BINDING_ROLE_META: Record<BindingKey, BindingRoleMeta> = {
  chat: {
    key: 'chat',
    modelType: 'chat',
    title: '默认助手模型',
    typeLabel: '对话模型',
    desc: '新对话和知识库问答默认使用；未单独指定模型时自动回退到这里。',
    emptyText: '暂未配置对话模型；没有默认对话模型时仅使用本地资料摘录回答。',
    addLabel: '添加对话模型',
    icon: 'message-square',
  },
  embedding: {
    key: 'embedding',
    modelType: 'embedding',
    title: '知识库向量模型',
    typeLabel: '向量模型',
    desc: '把资料与问题转换为向量，用于知识库语义检索。',
    emptyText: '暂未配置向量模型；不配置时使用全文关键词检索。',
    addLabel: '添加向量模型',
    icon: 'database',
  },
  fallback_chat: {
    key: 'fallback_chat',
    modelType: 'chat',
    title: '备用对话模型',
    typeLabel: '对话模型',
    desc: '主对话模型失败时自动降级；未配置时直接报错。',
    emptyText: '暂未配置备用对话模型；未配置时主模型失败不会自动切换。',
    addLabel: '添加备用模型',
    icon: 'layers',
  },
};

export const DEFAULT_BINDINGS: ModelBindingsDto = {
  chat: null,
  embedding: null,
  fallback_chat: null,
};

/** One card in the default-model page. Roles follow the product decision: 对话 / 嵌入 / 图片. */
export interface DefaultModelCard {
  readonly id: 'chat' | 'embedding' | 'image';
  readonly title: string;
  readonly typeLabel: string;
  readonly desc: string;
  /** Binding key backing this card; null when the capability has no binding slot yet. */
  readonly bindingKey: BindingKey | null;
  readonly modelType: ModelType | null;
  /** Optional second binding row rendered inside the same card (degradation chain). */
  readonly fallbackBindingKey: BindingKey | null;
  readonly fallbackTitle: string | null;
  /** Non-null when the role cannot be configured yet; the card renders disabled with this reason. */
  readonly unavailableReason: string | null;
}

export const DEFAULT_MODEL_CARDS: readonly DefaultModelCard[] = [
  {
    id: 'chat',
    title: '对话模型',
    typeLabel: '对话',
    desc: '新对话与知识库问答默认使用；主模型失败时按下方降级模型重试。',
    bindingKey: 'chat',
    modelType: 'chat',
    fallbackBindingKey: 'fallback_chat',
    fallbackTitle: '降级模型',
    unavailableReason: null,
  },
  {
    id: 'embedding',
    title: '嵌入模型',
    typeLabel: '向量',
    desc: '把资料与问题转换为向量，用于知识库语义检索。',
    bindingKey: 'embedding',
    modelType: 'embedding',
    fallbackBindingKey: null,
    fallbackTitle: null,
    unavailableReason: null,
  },
  {
    id: 'image',
    title: '图片模型',
    typeLabel: '图像',
    desc: '在知识库详情里按库选择，用于图片理解与描述；不参与全局默认绑定。',
    bindingKey: null,
    modelType: 'image',
    fallbackBindingKey: null,
    fallbackTitle: null,
    unavailableReason: null,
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
  service: Pick<ModelServiceDto, 'provider_key' | 'display_name' | 'base_url'>,
): string {
  const direct = getBrandKeyForProvider(service.provider_key);
  if (direct) return direct;
  return getBrandKeyForProvider(
    `${service.display_name} ${service.provider_key}`,
    service.base_url,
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
  service: Pick<ModelServiceDto, 'provider_key' | 'display_name' | 'base_url'>,
): ProviderPreset | null {
  const direct = getPresetByKey(service.provider_key);
  if (direct) return direct;
  const byBase = getPresetKeyByBaseUrl(service.base_url);
  if (byBase) return getPresetByKey(byBase);
  const brand = getBrandKeyForProvider(service.display_name, service.base_url);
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

export function normalizeBindings(
  raw: Partial<ModelBindingsDto> | null | undefined,
): ModelBindingsDto {
  return {
    chat: typeof raw?.chat === 'string' && raw.chat ? raw.chat : null,
    embedding: typeof raw?.embedding === 'string' && raw.embedding ? raw.embedding : null,
    fallback_chat:
      typeof raw?.fallback_chat === 'string' && raw.fallback_chat ? raw.fallback_chat : null,
  };
}

export function getServiceModels(models: readonly ModelDto[], serviceId: string): ModelDto[] {
  return models.filter((model) => model.service_id === serviceId);
}

export function getModelsForType(models: readonly ModelDto[], type: ModelType): ModelDto[] {
  return models.filter((model) => model.model_type === type);
}

export function getBindingUsageForModel(modelId: string, bindings: ModelBindingsDto): BindingKey[] {
  return BINDING_ROLE_ORDER.filter((key) => bindings[key] === modelId);
}

export function getBindingUsageForService(
  serviceId: string,
  models: readonly ModelDto[],
  bindings: ModelBindingsDto,
): BindingKey[] {
  const serviceModelIds = new Set(
    models.filter((model) => model.service_id === serviceId).map((model) => model.id),
  );
  return BINDING_ROLE_ORDER.filter((key) => {
    const boundId = bindings[key];
    return Boolean(boundId && serviceModelIds.has(boundId));
  });
}

export function isModelDefaultForAnyBinding(modelId: string, bindings: ModelBindingsDto): boolean {
  return getBindingUsageForModel(modelId, bindings).length > 0;
}

export function pickServiceTestTarget(
  serviceId: string,
  models: readonly ModelDto[],
  bindings: ModelBindingsDto,
): ModelDto | null {
  const serviceModels = getServiceModels(models, serviceId);
  if (serviceModels.length === 0) return null;
  for (const key of BINDING_ROLE_ORDER) {
    const boundId = bindings[key];
    const bound = boundId
      ? serviceModels.find((model) => model.id === boundId && model.enabled)
      : null;
    if (bound) return bound;
  }
  return (
    serviceModels.find((model) => model.enabled && model.model_type === 'chat') ??
    serviceModels.find((model) => model.enabled) ??
    null
  );
}

export function getDefaultModelNameForService(
  serviceId: string,
  models: readonly ModelDto[],
  bindings: ModelBindingsDto,
): string {
  const target = pickServiceTestTarget(serviceId, models, bindings);
  return target?.name ?? '当前服务下暂无可用模型';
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
    base_url: draft.normalizedBaseUrl,
    api_key: draft.apiKey,
  };
}

export function buildUpdateServicePayload(
  original: Pick<ModelServiceDto, 'display_name' | 'base_url'>,
  values: ServiceFormValues,
  existingLast4?: string | null,
) {
  const draft = validateServiceForm(values, { editing: true, existingLast4 });
  const patch: { display_name?: string; base_url?: string; api_key?: string } = {};
  const name = resolveServiceDisplayName(values, original.display_name);
  if (name !== original.display_name) patch.display_name = name;
  if (
    draft.normalizedBaseUrl &&
    draft.normalizedBaseUrl !== normalizeBaseUrlInput(original.base_url)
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
        model.model_type === values.modelType &&
        model.name === name,
    );
    if (duplicate) {
      errors.name = `该服务下已存在同名${values.modelType === 'embedding' ? '向量' : '对话'}模型`;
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
    const typeLabel = model.model_type === 'embedding' ? '向量模型 embedding' : '对话模型 chat';
    return `${model.name} ${typeLabel} ${serviceNames.get(model.service_id) ?? ''}`
      .toLowerCase()
      .includes(query);
  });
}

export function getMissingPresetModels(
  service: Pick<ModelServiceDto, 'id' | 'provider_key' | 'display_name' | 'base_url'>,
  models: readonly ModelDto[],
): PresetModel[] {
  const preset = findPresetByService(service);
  if (!preset) return [];
  const serviceModels = getServiceModels(models, service.id);
  const existing = new Set(serviceModels.map((model) => `${model.model_type}:${model.name}`));
  return preset.models.filter(
    (presetModel) => !existing.has(`${presetModel.type}:${presetModel.name}`),
  );
}

export function getBindingRoleAddType(role: BindingRoleMeta): ModelType {
  return role.modelType;
}

export function getClosestBindingKeyForType(
  type: ModelType,
  fallback: BindingKey | null,
): BindingKey {
  if (fallback) return fallback;
  return type === 'embedding' ? 'embedding' : 'chat';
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

export function getServiceStatusSummary(
  service: ModelServiceDto,
  models: readonly ModelDto[],
  bindings: ModelBindingsDto,
): string {
  if (service.status === 'disabled') return '已停用';
  const serviceModels = getServiceModels(models, service.id);
  if (serviceModels.length === 0) return '待添加模型';
  if (!isTestStatusOk(service)) return '待验证';
  const used = getBindingUsageForService(service.id, models, bindings);
  return used.length > 0 ? '已验证' : '已连接';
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
