/**
 * 服务商精选预设（可见预设列表）。
 *
 * 来源：锁定原型 `docs/prototype/ragbase_personal.html` 的 `PRESETS`（只读同步，不反向写回原型）。
 * 锁定原型当前实际列出 13 条（台账/任务描述曾记作 12 条，差异已登记在
 * `docs/status/development_task_queue.md`）；隐藏的全量目录（71 服务商 / 1058 模型）
 * 位于 `provider_catalog.json`，客户端不得直接引用，以免把目录打进客户端包。
 *
 * 预设 `id` 即新建服务商时显式写入的 `provider_key`（不再按名称/品牌词正则推断）。
 * `catalogProviderId` 指向 Cherry provider-registry 目录中的服务商 id（命名不同处显式映射）。
 */
import type { ModelEndpointType } from './endpoints';

export interface ProviderPreset {
  /** 预设 ID：与锁定原型 PRESETS[].id 一致，也是显式写入的 provider_key。 */
  readonly id: string;
  readonly name: string;
  /** 默认端点地址（与锁定原型 host 一致，原样展示）。 */
  readonly host: string;
  readonly endpointType: ModelEndpointType;
  readonly keyUrl: string;
  readonly docs: string;
  readonly website: string;
  readonly desc: string;
  /** Cherry provider-registry 目录中的服务商 id（用于目录元数据/官网链接查询）。 */
  readonly catalogProviderId: string;
  /** 品牌图标 key（ProviderBrandIcon / PROVIDER_BRAND_GLYPHS）；无官方字形时为空串。 */
  readonly brandKey: string;
  /** 预设搜索词：名称、简介、目录 id、兼容旧 key。 */
  readonly keywords: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    host: 'https://api.deepseek.com',
    endpointType: 'openai-chat',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    docs: 'https://api-docs.deepseek.com/zh-cn/',
    website: 'https://www.deepseek.com',
    desc: 'DeepSeek 官方 API',
    catalogProviderId: 'deepseek',
    brandKey: 'deepseek',
    keywords: 'deepseek ds',
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    host: 'https://api.siliconflow.cn/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    docs: 'https://docs.siliconflow.cn/',
    website: 'https://siliconflow.cn',
    desc: 'SiliconFlow 云端模型',
    catalogProviderId: 'silicon',
    brandKey: 'siliconflow',
    keywords: 'siliconflow silicon 硅基流动',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    host: 'https://api.openai.com/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://platform.openai.com/api-keys',
    docs: 'https://platform.openai.com/docs',
    website: 'https://openai.com',
    desc: 'OpenAI 官方 API',
    catalogProviderId: 'openai',
    brandKey: 'openai',
    keywords: 'openai gpt chatgpt',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    host: 'https://api.anthropic.com',
    endpointType: 'anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    docs: 'https://docs.anthropic.com/',
    website: 'https://www.anthropic.com',
    desc: 'Claude 官方 API',
    catalogProviderId: 'anthropic',
    brandKey: '',
    keywords: 'anthropic claude',
  },
  {
    id: 'google',
    name: 'Google Gemini',
    host: 'https://generativelanguage.googleapis.com/v1beta',
    endpointType: 'gemini',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    docs: 'https://ai.google.dev/gemini-api/docs',
    website: 'https://aistudio.google.com',
    desc: 'Gemini 官方 API',
    catalogProviderId: 'gemini',
    brandKey: 'gemini',
    keywords: 'google gemini gemini 谷歌',
  },
  {
    id: 'moonshot',
    name: 'Moonshot AI',
    host: 'https://api.moonshot.cn/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    docs: 'https://platform.moonshot.cn/docs',
    website: 'https://www.moonshot.cn',
    desc: 'Kimi 大模型',
    catalogProviderId: 'moonshot',
    brandKey: 'moonshot',
    keywords: 'moonshot kimi 月之暗面',
  },
  {
    id: 'qwen',
    name: '阿里云百炼',
    host: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://bailian.console.aliyun.com/',
    docs: 'https://help.aliyun.com/zh/model-studio/',
    website: 'https://bailian.console.aliyun.com',
    desc: '通义千问系列模型',
    catalogProviderId: 'dashscope',
    brandKey: 'qwen',
    keywords: 'qwen 通义 千问 阿里 dashscope 百炼',
  },
  {
    id: 'zhipu',
    name: '智谱 AI',
    host: 'https://open.bigmodel.cn/api/paas/v4',
    endpointType: 'openai-chat',
    keyUrl: 'https://bigmodel.cn/usercenter/apikeys',
    docs: 'https://open.bigmodel.cn/dev/api',
    website: 'https://bigmodel.cn',
    desc: 'GLM 系列模型',
    catalogProviderId: 'zhipu',
    brandKey: 'zhipu',
    keywords: 'zhipu 智谱 glm bigmodel',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    host: 'https://api.minimaxi.com/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    docs: 'https://platform.minimaxi.com/document',
    website: 'https://www.minimaxi.com',
    desc: 'MiniMax 开放平台',
    catalogProviderId: 'minimax',
    brandKey: '',
    keywords: 'minimax minimaxi',
  },
  {
    id: 'xai',
    name: 'xAI',
    host: 'https://api.x.ai/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://console.x.ai/',
    docs: 'https://docs.x.ai/',
    website: 'https://x.ai',
    desc: 'Grok 系列模型',
    catalogProviderId: 'grok',
    brandKey: '',
    keywords: 'xai grok',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    host: 'https://openrouter.ai/api/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://openrouter.ai/keys',
    docs: 'https://openrouter.ai/docs',
    website: 'https://openrouter.ai',
    desc: '聚合多家模型',
    catalogProviderId: 'openrouter',
    brandKey: 'openrouter',
    keywords: 'openrouter',
  },
  {
    id: 'groq',
    name: 'Groq',
    host: 'https://api.groq.com/openai/v1',
    endpointType: 'openai-chat',
    keyUrl: 'https://console.groq.com/keys',
    docs: 'https://console.groq.com/docs',
    website: 'https://groq.com',
    desc: '高速推理云',
    catalogProviderId: 'groq',
    brandKey: '',
    keywords: 'groq',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    host: 'http://localhost:11434/v1',
    endpointType: 'openai-chat',
    keyUrl: '',
    docs: 'https://docs.ollama.com/',
    website: 'https://ollama.com',
    desc: '本地模型运行时',
    catalogProviderId: 'ollama',
    brandKey: 'ollama',
    keywords: 'ollama local 本地',
  },
];

/** 旧版 provider_key 到精选预设 id 的兼容别名（仅用于读取既有数据，不用于新写入推断）。 */
const LEGACY_PROVIDER_KEY_ALIASES: Readonly<Record<string, string>> = {
  gemini: 'google',
};

const presetById = new Map<string, ProviderPreset>();
for (const preset of PROVIDER_PRESETS) presetById.set(preset.id, preset);

/** 同预设多实例的 key 后缀：`<preset>-2`、`<preset>-3`……（T91 实例标识唯一化）。 */
const INSTANCE_PROVIDER_KEY_SUFFIX = /^(.*)-(\d+)$/;

/**
 * 去掉实例序号后缀，得到预设/自定义基础 key（如 `deepseek-2` → `deepseek`、`custom-3` → `custom`）。
 * 不带实例后缀的既有 key 原样返回，保证历史数据与目录预设兼容。
 */
export function providerKeyBase(providerKey: string | null | undefined): string {
  const key = (providerKey ?? '').trim().toLowerCase();
  if (!key) return '';
  const match = INSTANCE_PROVIDER_KEY_SUFFIX.exec(key);
  return match?.[1] ? match[1] : key;
}

/** 是否自定义服务商（含实例 `custom-2`）。 */
export function isCustomProviderKey(providerKey: string | null | undefined): boolean {
  return providerKeyBase(providerKey) === 'custom';
}

/** 与服务端 `MAX_PROVIDER_KEY_LENGTH` 对齐（避免把 zod 校验模块带进客户端包）。 */
export const PROVIDER_KEY_MAX_LENGTH = 40;

/**
 * 分配同预设/同自定义的第二个实例 key：`<base>` 未被占用时原样返回，
 * 否则顺延 `<base>-2`、`<base>-3`……同时保证长度不超过 40 字符。
 */
export function nextInstanceProviderKey(
  existingKeys: Iterable<string | null | undefined>,
  baseKey: string,
): string {
  const base = providerKeyBase(baseKey) || 'custom';
  const used = new Set<string>();
  for (const key of existingKeys) {
    const normalized = (key ?? '').trim().toLowerCase();
    if (normalized) used.add(normalized);
  }
  if (!used.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `-${index}`;
    const candidate = `${base.slice(0, PROVIDER_KEY_MAX_LENGTH - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base.slice(0, 28)}-${Date.now().toString(36)}`;
}

/** 按预设 ID（含同预设实例 `deepseek-2` 或旧别名）取精选预设；不按品牌词/名称推断。 */
export function getProviderPreset(idOrAlias: string | null | undefined): ProviderPreset | null {
  const key = (idOrAlias ?? '').trim().toLowerCase();
  if (!key) return null;
  const direct = presetById.get(key);
  if (direct) return direct;
  const alias = LEGACY_PROVIDER_KEY_ALIASES[key];
  if (alias) return presetById.get(alias) ?? null;
  const base = providerKeyBase(key);
  if (base !== key) {
    const baseDirect = presetById.get(base);
    if (baseDirect) return baseDirect;
    const baseAlias = LEGACY_PROVIDER_KEY_ALIASES[base];
    if (baseAlias) return presetById.get(baseAlias) ?? null;
  }
  return null;
}

/** 预设搜索过滤：匹配名称、id、简介、地址与搜索词。 */
export function filterProviderPresets(query: string): ProviderPreset[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...PROVIDER_PRESETS];
  return PROVIDER_PRESETS.filter((preset) =>
    `${preset.name} ${preset.id} ${preset.desc} ${preset.keywords} ${preset.host} ${preset.website}`
      .toLowerCase()
      .includes(q),
  );
}

function urlOrigin(raw: string): string {
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return '';
  }
}

/** 按端点地址 origin 精确匹配精选预设（用于既有数据识别；不做品牌词推断）。 */
export function matchProviderPresetByBaseUrl(
  baseUrl: string | null | undefined,
): ProviderPreset | null {
  const origin = urlOrigin((baseUrl ?? '').trim().replace(/\/+$/, ''));
  if (!origin) return null;
  for (const preset of PROVIDER_PRESETS) {
    if (urlOrigin(preset.host) === origin) return preset;
  }
  return null;
}

/** 预设 ID（provider_key）→ provider_key 规范值；未选预设一律 'custom'。 */
export function providerKeyForPresetId(presetId: string | null | undefined): string {
  const preset = getProviderPreset(presetId);
  return preset ? preset.id : 'custom';
}
