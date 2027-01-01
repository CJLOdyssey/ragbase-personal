/**
 * 只读服务商/模型目录（由 Cherry provider-registry 快照生成）。
 *
 * 数据来源：`scripts/provider_catalog_source/{providers,models,provider-models}.json`
 * 生成/校验：`node scripts/generate_provider_catalog.mjs [--check]`
 *
 * 本模块是只读查询层：不在运行时写入、不反向修改原型。
 * 客户端组件不要直接引入本文件（含 71 服务商 / 1058 模型全量目录）：
 * 可见的精选预设请使用 `provider_presets.ts`，避免把整份目录打进客户端包。
 */
import rawCatalog from './provider_catalog.json';

export interface CatalogProviderEndpoint {
  readonly baseUrl?: string;
  readonly adapterFamily?: string;
}

export interface CatalogProviderWebsite {
  readonly apiKey?: string;
  readonly docs?: string;
  readonly models?: string;
  readonly official?: string;
  readonly billing?: string;
}

export interface CatalogProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly defaultChatEndpoint: string | null;
  readonly endpointTypes: readonly string[];
  readonly endpoints: Readonly<Record<string, CatalogProviderEndpoint>>;
  readonly website: CatalogProviderWebsite;
  readonly authMethods?: readonly string[];
}

export interface CatalogPricingTier {
  readonly minInputTokens: number;
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
}

export interface CatalogPricing {
  readonly currency: 'USD' | 'CNY';
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  readonly tiers?: readonly CatalogPricingTier[];
}

export interface CatalogModel {
  readonly id: string;
  readonly name: string;
  readonly ownedBy: string;
  readonly family?: string;
  readonly capabilities: readonly string[];
  readonly inputModalities: readonly string[];
  readonly outputModalities: readonly string[];
  readonly contextWindow?: number;
  readonly maxInputTokens?: number;
  readonly maxOutputTokens?: number;
  readonly pricing?: CatalogPricing;
  readonly endpointTypes?: readonly string[];
  readonly openWeights?: boolean;
}

export interface CatalogCapabilityOverride {
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
  readonly force?: readonly string[];
}

export interface CatalogLimits {
  readonly contextWindow?: number;
  readonly maxInputTokens?: number;
  readonly maxOutputTokens?: number;
}

export interface CatalogProviderModel {
  readonly providerId: string;
  readonly modelId: string;
  readonly apiModelId?: string;
  readonly name?: string;
  readonly family?: string;
  readonly ownedBy?: string;
  readonly capabilities?: CatalogCapabilityOverride;
  readonly inputModalities?: readonly string[];
  readonly outputModalities?: readonly string[];
  readonly limits?: CatalogLimits;
  readonly pricing?: CatalogPricing;
  readonly endpointTypes?: readonly string[];
}

export interface ProviderCatalogSource {
  readonly repository: string;
  readonly package: string;
  readonly commit: string;
  readonly versions: {
    readonly providers: string | null;
    readonly models: string | null;
    readonly providerModels: string | null;
  };
  readonly sha256: {
    readonly providers: string;
    readonly models: string;
    readonly 'provider-models': string;
  };
}

export interface ProviderCatalogFile {
  readonly schemaVersion: number;
  readonly source: ProviderCatalogSource;
  readonly counts: {
    readonly providers: number;
    readonly models: number;
    readonly providerModels: number;
  };
  readonly providers: readonly CatalogProvider[];
  readonly models: readonly CatalogModel[];
  readonly providerModels: readonly CatalogProviderModel[];
}

export const PROVIDER_CATALOG: ProviderCatalogFile = rawCatalog as unknown as ProviderCatalogFile;

export const PROVIDER_CATALOG_PROVIDERS: readonly CatalogProvider[] = PROVIDER_CATALOG.providers;
export const PROVIDER_CATALOG_MODELS: readonly CatalogModel[] = PROVIDER_CATALOG.models;
export const PROVIDER_CATALOG_PROVIDER_MODELS: readonly CatalogProviderModel[] =
  PROVIDER_CATALOG.providerModels;

const providerById = new Map<string, CatalogProvider>();
for (const provider of PROVIDER_CATALOG_PROVIDERS) providerById.set(provider.id, provider);

const modelById = new Map<string, CatalogModel>();
for (const model of PROVIDER_CATALOG_MODELS) modelById.set(model.id, model);

const providerModelsByProvider = new Map<string, CatalogProviderModel[]>();
for (const override of PROVIDER_CATALOG_PROVIDER_MODELS) {
  const list = providerModelsByProvider.get(override.providerId) ?? [];
  list.push(override);
  providerModelsByProvider.set(override.providerId, list);
}

export function getCatalogProvider(id: string | null | undefined): CatalogProvider | undefined {
  if (!id) return undefined;
  return providerById.get(id);
}

export function getCatalogModel(id: string | null | undefined): CatalogModel | undefined {
  if (!id) return undefined;
  return modelById.get(id);
}

/** 某服务商在 Cherry 覆盖表中的模型条目（含同模型多 apiModelId 变体）。 */
export function getCatalogProviderModels(providerId: string): readonly CatalogProviderModel[] {
  return providerModelsByProvider.get(providerId) ?? [];
}

/** 某服务商覆盖表去重后的 modelId 集合（保持源顺序）。 */
export function getCatalogProviderModelIds(providerId: string): readonly string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of getCatalogProviderModels(providerId)) {
    if (seen.has(entry.modelId)) continue;
    seen.add(entry.modelId);
    ids.push(entry.modelId);
  }
  return ids;
}

export function getCatalogModelForProvider(
  providerId: string,
  modelId: string,
): CatalogModel | undefined {
  const override = getCatalogProviderModels(providerId).find((entry) => entry.modelId === modelId);
  if (override) {
    const base = modelById.get(modelId);
    if (base) return base;
  }
  return modelById.get(modelId);
}
