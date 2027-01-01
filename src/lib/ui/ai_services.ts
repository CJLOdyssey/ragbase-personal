import {
  isChatEndpointType,
  primaryEndpointBaseUrl,
  selectDefaultChatEndpoint,
  type ModelEndpointType,
  type ModelServiceEndpointInput,
} from '@/lib/model/endpoints';
import {
  getProviderPreset,
  matchProviderPresetByBaseUrl,
  nextInstanceProviderKey,
  providerKeyBase,
  providerKeyForPresetId,
} from '@/lib/model/provider_presets';

export type { ModelEndpointType };

export type ModelType = 'chat' | 'embedding' | 'image' | 'rerank';
export type StoredModelType = ModelType | 'audio' | 'video' | 'speech' | 'transcription';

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

export interface ModelServiceKeyRevealDto {
  api_key: string;
}

export interface ModelServiceKeyCheckResultDto {
  ok: boolean;
  latency_ms: number;
  error_code: string | null;
  message: string;
}

export interface ModelServiceKeyCheckAllItemDto extends ModelServiceKeyCheckResultDto {
  key_id: string;
}

export interface ModelServiceKeyCheckAllDto {
  results: ModelServiceKeyCheckAllItemDto[];
}

import type { ProviderPreset } from '@/lib/model/provider_presets';

export type { ProviderPreset } from '@/lib/model/provider_presets';

export const SERVICE_NAME_MAX_LENGTH = 80;
export const MODEL_NAME_MAX_LENGTH = 160;
export const BASE_URL_MAX_LENGTH = 500;
export const API_KEY_MIN_LENGTH = 8;
export const API_KEY_MAX_LENGTH = 512;
export const KEY_LABEL_MAX_LENGTH = 64;

/** Trims an optional key label; blank becomes null and overlong labels are rejected. */
export function normalizeKeyLabelInput(
  raw: string,
): { ok: true; label: string | null } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (trimmed.length > KEY_LABEL_MAX_LENGTH) {
    return { ok: false, message: `标签不能超过 ${KEY_LABEL_MAX_LENGTH} 个字符` };
  }
  return { ok: true, label: trimmed.length > 0 ? trimmed : null };
}

/** Validates an API key draft value (non-empty, 8–512 chars, no whitespace). */
export function validateApiKeyInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '请输入 API 密钥';
  if (value.length < API_KEY_MIN_LENGTH || value.length > API_KEY_MAX_LENGTH || /\s/.test(value)) {
    return 'API 密钥至少 8 位且不能包含空白字符';
  }
  return null;
}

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
  return getProviderPreset(key);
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

/** 按端点地址精确匹配精选预设 ID；不做品牌词推断。 */
export function getPresetKeyByBaseUrl(baseUrl: string | null | undefined): string {
  return matchProviderPresetByBaseUrl(baseUrl)?.id ?? '';
}

/** 历史数据里仍可能存在的品牌 key（无精选预设但已有官方字形）。 */
const LEGACY_BRAND_KEY_BY_PROVIDER_KEY: Readonly<Record<string, string>> = {
  gemini: 'gemini',
  volcengine: 'volcengine',
};

/** 服务商头像品牌 key：只看显式 provider_key 对应的精选预设/历史别名，不按名称推断。 */
export function getBrandKeyForService(
  service: Pick<ModelServiceDto, 'provider_key' | 'display_name'> & ServiceAddressLike,
): string {
  const key = (service.provider_key || '').trim().toLowerCase();
  if (!key) return '';
  const preset = getProviderPreset(key);
  if (preset) return preset.brandKey;
  return (
    LEGACY_BRAND_KEY_BY_PROVIDER_KEY[key] ??
    LEGACY_BRAND_KEY_BY_PROVIDER_KEY[providerKeyBase(key)] ??
    ''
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

/** 服务商 → 精选预设：先按显式 provider_key，再按端点地址 origin 精确匹配；不按名称推断。 */
export function findPresetByService(
  service: Pick<ModelServiceDto, 'provider_key' | 'display_name'> & ServiceAddressLike,
): ProviderPreset | null {
  const direct = getPresetByKey(service.provider_key);
  if (direct) return direct;
  return matchProviderPresetByBaseUrl(getServiceBaseUrl(service));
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
  const name = resolveServiceDisplayName(values);
  return {
    provider_key: providerKeyForPresetId(values.presetKey),
    display_name: name,
    endpoints: [
      { type: 'openai-chat' as const, base_url: draft.normalizedBaseUrl, is_default_chat: true },
    ],
    api_key: draft.apiKey,
  };
}

export const SERVICE_NAME_INPUT_MAX_LENGTH = 32;
const DUPLICATE_NAME_SUFFIX = ' 副本';

/**
 * 新建/复制服务商时的实例标识：基础 key 未被占用时保持原值（目录预设与历史数据兼容），
 * 已被占用时顺延 `<base>-2`、`<base>-3`……避免相同 provider_key + base_url 撞唯一索引。
 */
export function nextProviderKeyForNewService(
  existingServices: readonly Pick<ModelServiceDto, 'provider_key'>[],
  baseProviderKey: string,
): string {
  return nextInstanceProviderKey(
    existingServices.map((service) => service.provider_key),
    baseProviderKey,
  );
}

/** 复制服务商默认名称：「源名称 副本」，按表单 32 字符上限截断（对齐锁定原型）。 */
export function buildDuplicateProviderName(sourceName: string): string {
  const base = (sourceName ?? '').trim() || '服务商';
  return `${base}${DUPLICATE_NAME_SUFFIX}`.slice(0, SERVICE_NAME_INPUT_MAX_LENGTH);
}

export interface DuplicateEndpointPrefill {
  host: string;
  hostAnthropic: string;
}

/**
 * 复制服务商表单预填端点：默认对话端点（非 Anthropic）填入 OpenAI 字段，
 * Anthropic 端点填入 Anthropic 字段；仅 Anthropic 端点时只预填 Anthropic 字段，避免重复建端点。
 */
export function getDuplicateProviderEndpointPrefill(source: {
  endpoints?: readonly ModelServiceEndpointDto[];
}): DuplicateEndpointPrefill {
  const endpoints = source.endpoints ?? [];
  const defaultChat = selectDefaultChatEndpoint(endpoints);
  const anthropicEndpoint = endpoints.find((endpoint) => endpoint.type === 'anthropic');
  let host = '';
  let hostAnthropic = anthropicEndpoint?.base_url ?? '';
  if (defaultChat) {
    if (defaultChat.type === 'anthropic') {
      if (!hostAnthropic) hostAnthropic = defaultChat.base_url;
    } else {
      host = defaultChat.base_url;
    }
  }
  return { host, hostAnthropic };
}

/**
 * 复制服务商端点构造：以源端点为基础（保留 Responses 等其它端点）：
 * - host 写入默认非 Anthropic 对话端点（没有则新建 openai-chat 端点）；
 * - hostAnthropic 写入 Anthropic 端点（没有则新增）；
 * - 最终保证有且仅有一个默认对话端点。
 */
export function buildDuplicatedServiceEndpoints(
  sourceEndpoints: readonly ModelServiceEndpointDto[] | undefined,
  hosts: { host: string; hostAnthropic: string },
): ModelServiceEndpointInput[] {
  const endpoints: ModelServiceEndpointInput[] = (sourceEndpoints ?? []).map((endpoint) => ({
    type: endpoint.type,
    base_url: endpoint.base_url,
    is_default_chat: false,
  }));
  const host = normalizeBaseUrlInput(hosts.host);
  const hostAnthropic = normalizeBaseUrlInput(hosts.hostAnthropic);

  if (endpoints.length === 0) {
    if (host) {
      endpoints.push({ type: 'openai-chat', base_url: host, is_default_chat: false });
    }
    if (hostAnthropic) {
      endpoints.push({ type: 'anthropic', base_url: hostAnthropic, is_default_chat: false });
    }
  } else {
    if (host) {
      const existingNonAnthropic = endpoints.find(
        (endpoint) => isChatEndpointType(endpoint.type) && endpoint.type !== 'anthropic',
      );
      if (existingNonAnthropic) {
        existingNonAnthropic.base_url = host;
      } else {
        endpoints.push({ type: 'openai-chat', base_url: host, is_default_chat: false });
      }
    }
    if (hostAnthropic) {
      const existingAnthropic = endpoints.find((endpoint) => endpoint.type === 'anthropic');
      if (existingAnthropic) {
        existingAnthropic.base_url = hostAnthropic;
      } else {
        endpoints.push({ type: 'anthropic', base_url: hostAnthropic, is_default_chat: false });
      }
    }
  }

  // 统一重置默认标记：本次表单填了 host 时默认指向非 Anthropic 对话端点（与原型 buildEndpoints 一致），
  // 否则保持源默认端点，再退回第一条对话端点；非对话端点永远不作为默认。
  let defaultIndex = -1;
  if (host) {
    defaultIndex = endpoints.findIndex(
      (endpoint) => isChatEndpointType(endpoint.type) && endpoint.type !== 'anthropic',
    );
  }
  if (defaultIndex === -1) {
    const sourceDefault = (sourceEndpoints ?? []).find(
      (endpoint) => endpoint.is_default_chat === true,
    );
    if (sourceDefault) {
      defaultIndex = endpoints.findIndex(
        (endpoint) => endpoint.type === sourceDefault.type && isChatEndpointType(endpoint.type),
      );
    }
  }
  if (defaultIndex === -1) {
    defaultIndex = endpoints.findIndex((endpoint) => isChatEndpointType(endpoint.type));
  }
  return endpoints.map((endpoint, index) => ({
    ...endpoint,
    is_default_chat: index === defaultIndex,
  }));
}

export interface DuplicateServicePayloadInput {
  source: Pick<
    ModelServiceDto,
    'provider_key' | 'endpoints' | 'request_timeout_seconds' | 'stream_enabled' | 'custom_headers'
  >;
  existingServices: readonly Pick<ModelServiceDto, 'provider_key'>[];
  displayName: string;
  host: string;
  hostAnthropic: string;
  headersInput: string;
  apiKey: string;
}

export type DuplicateServicePayloadResult =
  | { ok: true; payload: Record<string, unknown>; providerKey: string }
  | { ok: false; message: string };

/**
 * 复制服务商创建载荷（对齐 Cherry duplicate 口径与锁定原型）：
 * - 新实例 provider_key 自动唯一化（同预设第二实例 `-2` 起）；
 * - 保留预设关联与其余配置（超时、流式、自定义请求头）；
 * - 不复制源 API 密钥与模型，仅当本次输入了新密钥才携带 api_key；
 * - 自定义请求头仅在本次输入非空时覆盖，否则沿用源配置。
 */
export function buildDuplicateServicePayload(
  input: DuplicateServicePayloadInput,
): DuplicateServicePayloadResult {
  const displayName = input.displayName.trim();
  if (!displayName) return { ok: false, message: '请填写服务商名称' };
  if (displayName.length > SERVICE_NAME_INPUT_MAX_LENGTH) {
    return { ok: false, message: `服务商名称不能超过 ${SERVICE_NAME_INPUT_MAX_LENGTH} 个字符` };
  }
  const host = normalizeBaseUrlInput(input.host);
  const hostAnthropic = normalizeBaseUrlInput(input.hostAnthropic);
  if (!host && !hostAnthropic) {
    return { ok: false, message: '请输入 API 地址' };
  }
  for (const candidate of [host, hostAnthropic]) {
    if (!candidate) continue;
    const hostError = validateBaseUrlInput(candidate);
    if (hostError) return { ok: false, message: hostError };
  }
  const apiKey = input.apiKey.trim();
  if (
    apiKey &&
    (apiKey.length < API_KEY_MIN_LENGTH || apiKey.length > API_KEY_MAX_LENGTH || /\s/.test(apiKey))
  ) {
    return { ok: false, message: 'API 密钥至少 8 位且不能包含空白字符' };
  }
  const parsedHeaders = parseCustomHeadersInput(input.headersInput);
  if (!parsedHeaders.ok) return { ok: false, message: parsedHeaders.message };
  const headersOverride = input.headersInput.trim().length > 0;
  const customHeaders = headersOverride
    ? parsedHeaders.headers
    : { ...(input.source.custom_headers ?? {}) };

  const endpoints = buildDuplicatedServiceEndpoints(input.source.endpoints, {
    host,
    hostAnthropic,
  });
  if (endpoints.length === 0) {
    return { ok: false, message: '请输入 API 地址' };
  }
  const providerKey = nextProviderKeyForNewService(
    input.existingServices,
    providerKeyBase(input.source.provider_key) || 'custom',
  );
  const payload: Record<string, unknown> = {
    provider_key: providerKey,
    display_name: displayName,
    endpoints,
  };
  if (typeof input.source.request_timeout_seconds === 'number') {
    payload.request_timeout_seconds = input.source.request_timeout_seconds;
  }
  if (typeof input.source.stream_enabled === 'boolean') {
    payload.stream_enabled = input.source.stream_enabled;
  }
  if (Object.keys(customHeaders).length > 0) {
    payload.custom_headers = customHeaders;
  }
  if (apiKey) {
    payload.api_key = apiKey;
  }
  return { ok: true, payload, providerKey };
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
