#!/usr/bin/env node
/**
 * Cherry provider-registry → RAGBase 只读服务商/模型目录生成器
 *
 * 源：scripts/provider_catalog_source/{providers,models,provider-models}.json
 * 产物：src/lib/model/provider_catalog.json（只读；业务代码只读不写）
 *
 * 用法：
 *   node scripts/generate_provider_catalog.mjs          # 生成/覆盖产物并打印摘要
 *   node scripts/generate_provider_catalog.mjs --check  # 校验产物是否与源一致 + 数据不变量
 *
 * 目录规模（源快照）：71 家服务商 / 1058 个模型 / 2100 条服务商模型覆盖。
 * 本脚本只投影需要的字段（能力、模态、上下文、定价、端点类型、官网链接），
 * 不修改源文件，也不要把生成的整份目录输出到对话。
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const SOURCE_DIR = resolve(ROOT, 'scripts/provider_catalog_source');
const OUTPUT_PATH = resolve(ROOT, 'src/lib/model/provider_catalog.json');

const PROVENANCE = {
  repository: 'CherryHQ/cherry-studio',
  package: '@cherrystudio/provider-registry',
  commit: 'd0eff33fa57f78f7d3151ac3d1ab6dfffcbdcd33',
};

const EXPECTED_COUNTS = { providers: 71, models: 1058 };

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizePriceEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const amount = entry.perMillionTokens;
  if (!isFiniteNumber(amount) || amount < 0) return null;
  const currency =
    typeof entry.currency === 'string' && entry.currency.trim() ? entry.currency.trim() : '';
  return { currency, amount };
}

/** 归一化定价：每百万 token 单价（保留输入/输出/缓存读写与阶梯档）；保留免费 0。 */
function normalizePricing(pricing) {
  if (!pricing || typeof pricing !== 'object') return undefined;
  const fields = ['input', 'output', 'cacheRead', 'cacheWrite'];
  const amounts = {};
  let currency = '';
  for (const field of fields) {
    const entry = normalizePriceEntry(pricing[field]);
    if (!entry) continue;
    amounts[field] = entry.amount;
    if (!currency && entry.currency) currency = entry.currency;
  }
  const tiers = [];
  if (Array.isArray(pricing.inputTokenTiers)) {
    for (const tier of pricing.inputTokenTiers) {
      if (!tier || typeof tier !== 'object' || !isFiniteNumber(tier.minInputTokens)) continue;
      const tierAmounts = {};
      for (const field of fields) {
        const entry = normalizePriceEntry(tier[field]);
        if (entry) tierAmounts[field] = entry.amount;
      }
      if (Object.keys(tierAmounts).length === 0) continue;
      tiers.push({ minInputTokens: tier.minInputTokens, ...tierAmounts });
    }
  }
  if (Object.keys(amounts).length === 0 && tiers.length === 0) return undefined;
  const result = { currency: currency || 'USD', ...amounts };
  if (tiers.length > 0) result.tiers = tiers;
  return result;
}

function normalizeLimits(limits) {
  if (!limits || typeof limits !== 'object') return undefined;
  const out = {};
  for (const field of ['contextWindow', 'maxInputTokens', 'maxOutputTokens']) {
    const value = limits[field];
    if (isFiniteNumber(value) && value > 0) out[field] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeCapabilityOverride(capabilities) {
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    return undefined;
  }
  const out = {};
  for (const field of ['add', 'remove', 'force']) {
    const list = capabilities[field];
    if (!Array.isArray(list)) continue;
    const values = [...new Set(list.filter((item) => typeof item === 'string' && item))];
    if (values.length > 0) out[field] = values;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return undefined;
  const list = [...new Set(value.filter((item) => typeof item === 'string' && item))];
  return list.length > 0 ? list : undefined;
}

function normalizeWebsite(website) {
  const out = {};
  if (!website || typeof website !== 'object') return out;
  for (const field of ['apiKey', 'docs', 'models', 'official', 'billing']) {
    const value = website[field];
    if (typeof value === 'string' && value.trim()) out[field] = value.trim();
  }
  return out;
}

function projectProvider(provider) {
  const endpointConfigs =
    provider.endpointConfigs && typeof provider.endpointConfigs === 'object'
      ? provider.endpointConfigs
      : {};
  const endpointTypes = Object.keys(endpointConfigs).sort();
  const endpoints = {};
  for (const type of endpointTypes) {
    const config = endpointConfigs[type] || {};
    const entry = {};
    if (typeof config.baseUrl === 'string' && config.baseUrl.trim()) {
      entry.baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof config.adapterFamily === 'string' && config.adapterFamily.trim()) {
      entry.adapterFamily = config.adapterFamily.trim();
    }
    endpoints[type] = entry;
  }
  const projected = {
    id: provider.id,
    name: provider.name,
    description: typeof provider.description === 'string' ? provider.description : '',
    defaultChatEndpoint:
      typeof provider.defaultChatEndpoint === 'string' ? provider.defaultChatEndpoint : null,
    endpointTypes,
    endpoints,
    website: normalizeWebsite(provider.metadata && provider.metadata.website),
  };
  if (Array.isArray(provider.authMethods) && provider.authMethods.length > 0) {
    projected.authMethods = provider.authMethods
      .map((item) => (typeof item === 'string' ? item : item && item.type))
      .filter((item) => typeof item === 'string' && item);
  }
  return projected;
}

function projectModel(model) {
  const projected = {
    id: model.id,
    name: typeof model.name === 'string' ? model.name : model.id,
    ownedBy: typeof model.ownedBy === 'string' ? model.ownedBy : '',
    capabilities: normalizeStringArray(model.capabilities) ?? [],
    inputModalities: normalizeStringArray(model.inputModalities) ?? [],
    outputModalities: normalizeStringArray(model.outputModalities) ?? [],
  };
  if (typeof model.family === 'string' && model.family) projected.family = model.family;
  for (const field of ['contextWindow', 'maxInputTokens', 'maxOutputTokens']) {
    if (isFiniteNumber(model[field]) && model[field] > 0) projected[field] = model[field];
  }
  const pricing = normalizePricing(model.pricing);
  if (pricing) projected.pricing = pricing;
  const endpointTypes = normalizeStringArray(model.endpointTypes);
  if (endpointTypes) projected.endpointTypes = endpointTypes;
  if (model.openWeights === true) projected.openWeights = true;
  return projected;
}

function projectProviderModel(override) {
  const projected = { providerId: override.providerId, modelId: override.modelId };
  if (typeof override.apiModelId === 'string' && override.apiModelId) {
    projected.apiModelId = override.apiModelId;
  }
  if (typeof override.name === 'string' && override.name) projected.name = override.name;
  if (typeof override.family === 'string' && override.family) projected.family = override.family;
  if (typeof override.ownedBy === 'string' && override.ownedBy)
    projected.ownedBy = override.ownedBy;
  const capabilities = normalizeCapabilityOverride(override.capabilities);
  if (capabilities) projected.capabilities = capabilities;
  const inputModalities = normalizeStringArray(override.inputModalities);
  if (inputModalities) projected.inputModalities = inputModalities;
  const outputModalities = normalizeStringArray(override.outputModalities);
  if (outputModalities) projected.outputModalities = outputModalities;
  const limits = normalizeLimits(override.limits);
  if (limits) projected.limits = limits;
  const pricing = normalizePricing(override.pricing);
  if (pricing) projected.pricing = pricing;
  const endpointTypes = normalizeStringArray(override.endpointTypes);
  if (endpointTypes) projected.endpointTypes = endpointTypes;
  return projected;
}

export function buildCatalog() {
  const providersBuf = readFileSync(resolve(SOURCE_DIR, 'providers.json'));
  const modelsBuf = readFileSync(resolve(SOURCE_DIR, 'models.json'));
  const providerModelsBuf = readFileSync(resolve(SOURCE_DIR, 'provider-models.json'));
  const providersDoc = JSON.parse(providersBuf.toString('utf8'));
  const modelsDoc = JSON.parse(modelsBuf.toString('utf8'));
  const providerModelsDoc = JSON.parse(providerModelsBuf.toString('utf8'));

  const providers = (providersDoc.providers || []).map(projectProvider);
  const models = (modelsDoc.models || []).map(projectModel);
  const providerModels = (providerModelsDoc.overrides || []).map(projectProviderModel);

  return {
    schemaVersion: 1,
    source: {
      ...PROVENANCE,
      versions: {
        providers: providersDoc.version ?? null,
        models: modelsDoc.version ?? null,
        providerModels: providerModelsDoc.version ?? null,
      },
      sha256: {
        providers: sha256(providersBuf),
        models: sha256(modelsBuf),
        'provider-models': sha256(providerModelsBuf),
      },
    },
    counts: {
      providers: providers.length,
      models: models.length,
      providerModels: providerModels.length,
    },
    providers,
    models,
    providerModels,
  };
}

export function serializeCatalog(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function validateCatalog(catalog) {
  const issues = [];
  const push = (message) => issues.push(message);

  if (catalog.schemaVersion !== 1) push(`schemaVersion 应为 1，实际 ${catalog.schemaVersion}`);
  const { providers, models, providerModels } = catalog;

  if (providers.length !== EXPECTED_COUNTS.providers) {
    push(`服务商数量应为 ${EXPECTED_COUNTS.providers}，实际 ${providers.length}`);
  }
  if (models.length !== EXPECTED_COUNTS.models) {
    push(`模型数量应为 ${EXPECTED_COUNTS.models}，实际 ${models.length}`);
  }
  if (catalog.counts.providers !== providers.length)
    push('counts.providers 与 providers 数组长度不一致');
  if (catalog.counts.models !== models.length) push('counts.models 与 models 数组长度不一致');
  if (catalog.counts.providerModels !== providerModels.length) {
    push('counts.providerModels 与 providerModels 数组长度不一致');
  }

  const providerIds = new Set();
  for (const provider of providers) {
    if (!provider.id) push('存在缺少 id 的服务商');
    if (providerIds.has(provider.id)) push(`服务商 id 重复：${provider.id}`);
    providerIds.add(provider.id);
    if (!provider.name) push(`服务商 ${provider.id} 缺少 name`);
    if (!Array.isArray(provider.endpointTypes) || provider.endpointTypes.length === 0) {
      push(`服务商 ${provider.id} 缺少端点类型`);
    }
    // 少数云凭证服务商（azure-openai / vertexai / gpustack / aws-bedrock）无固定 baseUrl，由接入配置提供。
    if (!provider.website || typeof provider.website !== 'object') {
      push(`服务商 ${provider.id} 缺少 website`);
    }
  }

  const modelIds = new Set();
  for (const model of models) {
    if (!model.id) push('存在缺少 id 的模型');
    if (modelIds.has(model.id)) push(`模型 id 重复：${model.id}`);
    modelIds.add(model.id);
    if (!model.name) push(`模型 ${model.id} 缺少 name`);
    if (!model.ownedBy) push(`模型 ${model.id} 缺少 ownedBy`);
    for (const field of ['capabilities', 'inputModalities', 'outputModalities']) {
      if (!Array.isArray(model[field])) push(`模型 ${model.id} 的 ${field} 不是数组`);
    }
    for (const field of ['contextWindow', 'maxInputTokens', 'maxOutputTokens']) {
      if (model[field] !== undefined && (!isFiniteNumber(model[field]) || model[field] <= 0)) {
        push(`模型 ${model.id} 的 ${field} 非法：${model[field]}`);
      }
    }
    if (model.pricing) {
      if (model.pricing.currency !== 'USD' && model.pricing.currency !== 'CNY') {
        push(`模型 ${model.id} 定价币种非法：${model.pricing.currency}`);
      }
      for (const field of ['input', 'output', 'cacheRead', 'cacheWrite']) {
        const value = model.pricing[field];
        if (value !== undefined && (!isFiniteNumber(value) || value < 0)) {
          push(`模型 ${model.id} 的定价字段 ${field} 非法：${value}`);
        }
      }
    }
  }

  // providerModels 为 Cherry 上游覆盖表：同一 (providerId, modelId) 可有多条 apiModelId 变体
  // （上游 81 组），另有 182 条仅存在于该表的服务商专属模型；此处只校验引用服务商存在且键不重复。
  const pairKeys = new Set();
  for (const override of providerModels) {
    if (!providerIds.has(override.providerId)) {
      push(`providerModels 引用了不存在的服务商：${override.providerId}`);
    }
    const pairKey = `${override.providerId}\u0000${override.modelId}\u0000${override.apiModelId ?? ''}`;
    if (pairKeys.has(pairKey)) push(`providerModels 存在重复键：${pairKey}`);
    pairKeys.add(pairKey);
  }

  if (!catalog.source || !catalog.source.sha256) push('缺少 source.sha256 溯源信息');
  return issues;
}

function main() {
  const checkMode = process.argv.includes('--check');
  const catalog = buildCatalog();
  const issues = validateCatalog(catalog);
  if (issues.length > 0) {
    console.error(`[provider-catalog] 校验失败（${issues.length} 项）：`);
    for (const issue of issues.slice(0, 20)) console.error(`  - ${issue}`);
    process.exit(1);
  }
  const serialized = serializeCatalog(catalog);

  if (checkMode) {
    let current = '';
    try {
      current = readFileSync(OUTPUT_PATH, 'utf8');
    } catch {
      console.error(`[provider-catalog] 缺少生成产物：${OUTPUT_PATH}，请先运行生成脚本`);
      process.exit(1);
    }
    if (current !== serialized) {
      console.error('[provider-catalog] 生成产物与源快照不一致，请重新运行生成脚本');
      process.exit(1);
    }
    console.log(
      `[provider-catalog] OK providers=${catalog.counts.providers} models=${catalog.counts.models} providerModels=${catalog.counts.providerModels} sha256=${sha256(Buffer.from(serialized))}`,
    );
    return;
  }

  writeFileSync(OUTPUT_PATH, serialized, 'utf8');
  console.log(
    `[provider-catalog] written ${OUTPUT_PATH} providers=${catalog.counts.providers} models=${catalog.counts.models} providerModels=${catalog.counts.providerModels} bytes=${Buffer.byteLength(serialized)} sha256=${sha256(Buffer.from(serialized))}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
