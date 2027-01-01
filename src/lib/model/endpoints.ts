/**
 * 模型服务端点领域模型（多端点 / 协议路由 / 请求路径预览）。
 *
 * 纯 TypeScript 模块：不引入 server-only 或 Node API，后端校验、服务层与前端
 * 抽屉共用同一套端点类型、默认端点选择与路径预览规则（与锁定原型 v44 一致）。
 */

/** 锁定原型 v44 `ENDPOINT_TYPES` 顺序：新增端点时取第一个未使用的类型。 */
export const MODEL_ENDPOINT_TYPES = [
  'openai-chat',
  'openai-responses',
  'anthropic',
  'gemini',
  'image-gen',
  'image-edit',
] as const;

export type ModelEndpointType = (typeof MODEL_ENDPOINT_TYPES)[number];

/** 对话类端点：仅这些类型可以设为「默认对话端点」。 */
export const CHAT_ENDPOINT_TYPES = [
  'openai-chat',
  'openai-responses',
  'anthropic',
  'gemini',
] as const;

export type ChatEndpointType = (typeof CHAT_ENDPOINT_TYPES)[number];

export const MAX_SERVICE_ENDPOINTS = MODEL_ENDPOINT_TYPES.length;

/** 与原型 `EPT_LABEL` 对齐的端点类型短名。 */
export const MODEL_ENDPOINT_TYPE_LABELS: Record<ModelEndpointType, string> = {
  'openai-chat': 'OpenAI Chat',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  'image-gen': '图像生成',
  'image-edit': '图像编辑',
};

export const MODEL_ENDPOINT_TYPE_OPTIONS: readonly {
  value: ModelEndpointType;
  label: string;
}[] = MODEL_ENDPOINT_TYPES.map((value) => ({
  value,
  label: MODEL_ENDPOINT_TYPE_LABELS[value],
}));

export function isModelEndpointType(value: unknown): value is ModelEndpointType {
  return typeof value === 'string' && (MODEL_ENDPOINT_TYPES as readonly string[]).includes(value);
}

export function isChatEndpointType(value: string): boolean {
  return (CHAT_ENDPOINT_TYPES as readonly string[]).includes(value);
}

export function endpointTypeLabel(value: string): string {
  return isModelEndpointType(value) ? MODEL_ENDPOINT_TYPE_LABELS[value] : value;
}

/** 原型 `hasVer`：地址以 `/v1`、`/v4`、`/v1beta` 等版本段结尾时不再重复拼接 `/v1`。 */
export function hasVersionSuffix(rawBaseUrl: string): boolean {
  return /\/v\d+(beta)?$/i.test(rawBaseUrl.trim().replace(/\/+$/, ''));
}

/**
 * 端点请求路径预览（与锁定原型 `endpointPath(type, host)` 完全一致）。
 * 空地址返回空串，由调用方显示「先填写端点地址」。
 */
export function endpointPath(type: ModelEndpointType, rawBaseUrl: string): string {
  const base = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!base) return '';
  const hasVer = hasVersionSuffix(base);
  const v1Base = hasVer ? base : `${base}/v1`;
  switch (type) {
    case 'openai-chat':
      return `${v1Base}/chat/completions`;
    case 'openai-responses':
      return `${v1Base}/responses`;
    case 'anthropic':
      return hasVer ? `${base}/messages` : `${base}/v1/messages`;
    case 'gemini':
      return `${base}/models`;
    case 'image-gen':
      return `${v1Base}/images/generations`;
    case 'image-edit':
      return `${v1Base}/images/edits`;
  }
}

/** 任何端点（真实持久化行或旧 base_url 回落合成）都具备的路由字段。 */
export interface RoutableEndpointLike {
  type: ModelEndpointType;
  base_url: string;
  is_default_chat?: boolean;
}

/**
 * 默认对话端点：优先 `is_default_chat` 的对话类端点，否则取第一条对话类端点；
 * 没有任何对话类端点（例如仅图像端点）时返回 null。
 */
export function selectDefaultChatEndpoint<T extends RoutableEndpointLike>(
  endpoints: readonly T[],
): T | null {
  const chatEndpoints = endpoints.filter((endpoint) => isChatEndpointType(endpoint.type));
  return (
    chatEndpoints.find((endpoint) => endpoint.is_default_chat === true) ?? chatEndpoints[0] ?? null
  );
}

/**
 * OpenAI 兼容端点：嵌入、重排、拉取模型列表与 OpenAI Chat 调用共用 `/v1` 根地址。
 * 同一服务商每类型至多一个端点，因此直接取第一条 `openai-chat`。
 */
export function selectOpenAiChatEndpoint<T extends RoutableEndpointLike>(
  endpoints: readonly T[],
): T | null {
  return endpoints.find((endpoint) => endpoint.type === 'openai-chat') ?? null;
}

/** 按模型类型选择调用端点：对话/图片理解走默认对话端点，嵌入/重排走 OpenAI Chat 端点。 */
export function selectEndpointForModelType<T extends RoutableEndpointLike>(
  modelType: string,
  endpoints: readonly T[],
): T | null {
  if (modelType === 'embedding' || modelType === 'rerank') {
    return selectOpenAiChatEndpoint(endpoints);
  }
  return selectDefaultChatEndpoint(endpoints);
}

/**
 * 协议适配门禁：四类对话端点（OpenAI Chat / OpenAI Responses / Anthropic Messages /
 * Gemini）均已接入真实协议；仅图像生成/图像编辑端点仍未接入对话/检测线协议，
 * 命中时显式拒绝且不回落到其它端点。
 */
export function isEndpointProtocolReady(type: ModelEndpointType): boolean {
  return (
    type === 'openai-chat' ||
    type === 'openai-responses' ||
    type === 'anthropic' ||
    type === 'gemini'
  );
}

export function endpointProtocolNotAdaptedMessage(type: ModelEndpointType): string {
  return `${MODEL_ENDPOINT_TYPE_LABELS[type]} 端点暂未接入协议适配，请改用对话类端点`;
}

/** 请求体中的端点输入（`id` 仅更新时携带：命中现有端点原地更新，缺省表示新增）。 */
export interface ModelServiceEndpointInput {
  id?: string;
  type: ModelEndpointType;
  base_url: string;
  is_default_chat?: boolean;
}

/** 校验并补齐默认标记后的端点输入。 */
export interface NormalizedEndpointInput {
  id?: string;
  type: ModelEndpointType;
  base_url: string;
  is_default_chat: boolean;
}

export interface EndpointIssue {
  field: string;
  message: string;
}

/** 端点输入静态约束：类型唯一、id 唯一、默认对话端点至多一个且仅对话类可设。 */
export function findEndpointInputIssues(
  endpoints: readonly { id?: string; type: ModelEndpointType; is_default_chat?: boolean }[],
): EndpointIssue[] {
  const issues: EndpointIssue[] = [];
  const seenTypes = new Set<string>();
  const seenIds = new Set<string>();
  let defaultIndex = -1;
  endpoints.forEach((endpoint, index) => {
    if (seenTypes.has(endpoint.type)) {
      issues.push({
        field: `endpoints.${index}.type`,
        message: `端点类型「${endpointTypeLabel(endpoint.type)}」不能重复`,
      });
    }
    seenTypes.add(endpoint.type);
    if (endpoint.id) {
      if (seenIds.has(endpoint.id)) {
        issues.push({ field: `endpoints.${index}.id`, message: '端点 ID 不能重复' });
      }
      seenIds.add(endpoint.id);
    }
    if (endpoint.is_default_chat === true) {
      if (defaultIndex !== -1) {
        issues.push({ field: 'endpoints', message: '只能设置一个默认对话端点' });
      } else {
        defaultIndex = index;
      }
      if (!isChatEndpointType(endpoint.type)) {
        issues.push({
          field: `endpoints.${index}.is_default_chat`,
          message: '仅对话类端点可设为默认对话端点',
        });
      }
    }
  });
  return issues;
}

/**
 * 默认对话端点补齐（原型保存逻辑）：存在对话类端点且没有任何一条被标记时，
 * 自动把第一条对话类端点设为默认；其余场景保持显式标记。
 */
export function normalizeEndpointDefaults(
  endpoints: readonly ModelServiceEndpointInput[],
  options: { keepIds?: boolean } = {},
): NormalizedEndpointInput[] {
  const hasChat = endpoints.some((endpoint) => isChatEndpointType(endpoint.type));
  let defaultAssigned = endpoints.some((endpoint) => endpoint.is_default_chat === true);
  return endpoints.map((endpoint) => {
    let isDefault = endpoint.is_default_chat === true;
    if (!defaultAssigned && hasChat && isChatEndpointType(endpoint.type)) {
      isDefault = true;
      defaultAssigned = true;
    }
    const normalized: NormalizedEndpointInput = {
      type: endpoint.type,
      base_url: endpoint.base_url,
      is_default_chat: isDefault,
    };
    if (options.keepIds !== false && endpoint.id) normalized.id = endpoint.id;
    return normalized;
  });
}

/** 旧客户端 `base_url` 兼容：等价于一条默认对话的 OpenAI Chat 端点。 */
export function legacyEndpointInput(baseUrl: string): NormalizedEndpointInput {
  return { type: 'openai-chat', base_url: baseUrl, is_default_chat: true };
}

export interface EndpointRecordLike {
  id: string;
  type: ModelEndpointType;
  base_url: string;
  is_default_chat: boolean;
}

export interface EndpointReplacementPlan {
  creates: { type: ModelEndpointType; base_url: string; is_default_chat: boolean }[];
  updates: { id: string; type: ModelEndpointType; base_url: string; is_default_chat: boolean }[];
  deletes: string[];
  unknownIds: string[];
  changed: boolean;
}

/**
 * 端点批量替换计划（高级请求配置抽屉保存语义）：
 * 携带现有 id → 原地更新；不带 id → 新增；未出现在入参中的现有端点 → 删除。
 */
export function planEndpointReplacement(
  existing: readonly EndpointRecordLike[],
  incoming: readonly NormalizedEndpointInput[],
): EndpointReplacementPlan {
  const existingById = new Map(existing.map((endpoint) => [endpoint.id, endpoint]));
  const keptIds = new Set<string>();
  const creates: EndpointReplacementPlan['creates'] = [];
  const updates: EndpointReplacementPlan['updates'] = [];
  const unknownIds: string[] = [];
  let changed = false;
  for (const item of incoming) {
    if (item.id) {
      const current = existingById.get(item.id);
      if (!current) {
        unknownIds.push(item.id);
        continue;
      }
      keptIds.add(item.id);
      if (
        current.type !== item.type ||
        current.base_url !== item.base_url ||
        current.is_default_chat !== item.is_default_chat
      ) {
        changed = true;
      }
      updates.push({
        id: item.id,
        type: item.type,
        base_url: item.base_url,
        is_default_chat: item.is_default_chat,
      });
    } else {
      creates.push({
        type: item.type,
        base_url: item.base_url,
        is_default_chat: item.is_default_chat,
      });
      changed = true;
    }
  }
  const deletes = existing
    .filter((endpoint) => !keptIds.has(endpoint.id))
    .map((endpoint) => endpoint.id);
  if (deletes.length > 0) changed = true;
  return { creates, updates, deletes, unknownIds, changed };
}

/**
 * 服务商对外主地址（详情页 API 地址输入框、品牌识别用）：默认对话端点优先，
 * 没有对话端点时退回第一条端点；无端点返回空串。
 */
export function primaryEndpointBaseUrl(
  endpoints: readonly { type: string; base_url: string; is_default_chat?: boolean }[],
): string {
  const defaultChat = selectDefaultChatEndpoint(endpoints as RoutableEndpointLike[]);
  return defaultChat?.base_url ?? endpoints[0]?.base_url ?? '';
}
