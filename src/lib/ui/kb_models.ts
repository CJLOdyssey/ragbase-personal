/**
 * Shared helpers for knowledge-base model pickers: resolve a vendor brand key
 * for a model (via its owning model service, falling back to the model name),
 * so KB right-pane pickers, create/edit KB modals and search-config selectors
 * show the same provider icons as the model-services page.
 */

export interface ModelServiceLike {
  id: string;
  display_name?: string | null;
  provider_key?: string | null;
  base_url?: string | null;
  status?: string | null;
}

export interface ModelLike {
  id: string;
  service_id?: string | null;
  name: string;
  model_type?: string | null;
  enabled?: boolean | null;
}

export interface KbModelOption {
  id: string;
  name: string;
  type: string;
  brandKey: string;
  providerLabel: string;
}

const NAME_BRAND_PATTERNS: ReadonlyArray<{ pattern: RegExp; brandKey: string }> = [
  { pattern: /deepseek/, brandKey: 'deepseek' },
  { pattern: /qwen|qwq|qvq/, brandKey: 'qwen' },
  { pattern: /glm|chatglm|zhipu/, brandKey: 'zhipu' },
  { pattern: /kimi|moonshot/, brandKey: 'moonshot' },
  { pattern: /doubao|seed|skylark/, brandKey: 'volcengine' },
  { pattern: /^gpt|^o[134]-|^o[134]$|text-embedding|davinci/, brandKey: 'openai' },
  { pattern: /gemini/, brandKey: 'gemini' },
];

/** Brand key used by ProviderBrandIcon / PROVIDER_BRAND_GLYPHS. */
export function resolveModelBrandKey(
  model: Pick<ModelLike, 'name' | 'service_id'>,
  services: readonly ModelServiceLike[] = [],
): string {
  const service = model.service_id
    ? services.find((item) => item.id === model.service_id)
    : undefined;
  if (service) {
    const text =
      `${service.provider_key ?? ''} ${service.display_name ?? ''} ${service.base_url ?? ''}`.toLowerCase();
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
  }
  const name = String(model.name ?? '').toLowerCase();
  for (const entry of NAME_BRAND_PATTERNS) {
    if (entry.pattern.test(name)) return entry.brandKey;
  }
  return '';
}

export function modelServiceLabel(
  model: Pick<ModelLike, 'service_id'>,
  services: readonly ModelServiceLike[] = [],
): string {
  const service = model.service_id
    ? services.find((item) => item.id === model.service_id)
    : undefined;
  return (service?.display_name ?? '').trim();
}

export function isKbModelUsable(
  model: ModelLike,
  services: readonly ModelServiceLike[] = [],
): boolean {
  if (model.enabled === false) return false;
  if (model.service_id) {
    const service = services.find((item) => item.id === model.service_id);
    if (service?.status && service.status !== 'active') return false;
  }
  return true;
}

export function buildKbModelOptions(
  models: readonly ModelLike[],
  services: readonly ModelServiceLike[] = [],
): KbModelOption[] {
  return models
    .filter((model) => model && model.id && model.name && isKbModelUsable(model, services))
    .map((model) => ({
      id: model.id,
      name: model.name,
      type: String(model.model_type ?? ''),
      brandKey: resolveModelBrandKey(model, services),
      providerLabel: modelServiceLabel(model, services),
    }));
}

/** Options for a given model_type (chat/embedding/image/rerank). */
export function kbModelOptionsByType(
  options: readonly KbModelOption[],
  type: 'embedding' | 'chat' | 'image' | 'rerank',
): KbModelOption[] {
  return options.filter((option) => option.type === type);
}
