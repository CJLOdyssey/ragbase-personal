import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPresetByService, getPresetKeyByBaseUrl } from '@/lib/ui/ai_services';
import {
  PROVIDER_PRESETS,
  filterProviderPresets,
  getProviderPreset,
  matchProviderPresetByBaseUrl,
  providerKeyForPresetId,
} from '@/lib/model/provider_presets';
import {
  PROVIDER_CATALOG,
  PROVIDER_CATALOG_MODELS,
  PROVIDER_CATALOG_PROVIDERS,
  PROVIDER_CATALOG_PROVIDER_MODELS,
  getCatalogProvider,
  getCatalogProviderModelIds,
} from '@/lib/model/provider_catalog';

const ROOT = process.cwd();
const PROTOTYPE_PATH = resolve(ROOT, 'docs/prototype/ragbase_personal.html');
const SOURCE_DIR = resolve(ROOT, 'scripts/provider_catalog_source');

interface PrototypePreset {
  id: string;
  name: string;
  host: string;
  ep: string;
  keyUrl: string;
  docs: string;
  website: string;
  desc: string;
}

function readPrototypePresets(): PrototypePreset[] {
  const html = readFileSync(PROTOTYPE_PATH, 'utf8');
  const match = html.match(/var PRESETS = \[([\s\S]*?)\n {2}\];/);
  if (!match) throw new Error('未在锁定原型找到 PRESETS 数组');
  return new Function(`return [${match[1]}];`)() as PrototypePreset[];
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('Cherry provider-registry 只读目录', () => {
  it('生成脚本 --check 通过且产物与源快照同源', () => {
    const stdout = execFileSync(
      process.execPath,
      [resolve(ROOT, 'scripts/generate_provider_catalog.mjs'), '--check'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(stdout).toContain('OK providers=71 models=1058 providerModels=2100');
    expect(PROVIDER_CATALOG.source.sha256).toEqual({
      providers: sha256File(resolve(SOURCE_DIR, 'providers.json')),
      models: sha256File(resolve(SOURCE_DIR, 'models.json')),
      'provider-models': sha256File(resolve(SOURCE_DIR, 'provider-models.json')),
    });
  });

  it('目录规模为 71 家服务商 / 1058 个模型 / 2100 条服务商覆盖', () => {
    expect(PROVIDER_CATALOG.counts).toEqual({
      providers: 71,
      models: 1058,
      providerModels: 2100,
    });
    expect(PROVIDER_CATALOG_PROVIDERS).toHaveLength(71);
    expect(PROVIDER_CATALOG_MODELS).toHaveLength(1058);
    expect(PROVIDER_CATALOG_PROVIDER_MODELS).toHaveLength(2100);
    expect(new Set(PROVIDER_CATALOG_PROVIDERS.map((item) => item.id)).size).toBe(71);
    expect(new Set(PROVIDER_CATALOG_MODELS.map((item) => item.id)).size).toBe(1058);
  });

  it('服务商携带端点类型、默认地址与官网链接元数据', () => {
    const deepseek = getCatalogProvider('deepseek');
    expect(deepseek).toBeTruthy();
    expect(deepseek?.endpointTypes).toContain('openai-chat-completions');
    expect(deepseek?.endpoints['openai-chat-completions']?.baseUrl).toBe(
      'https://api.deepseek.com',
    );
    expect(deepseek?.website.apiKey).toContain('platform.deepseek.com');
    const withDocs = PROVIDER_CATALOG_PROVIDERS.filter((item) => item.website.docs).length;
    const withKeyUrl = PROVIDER_CATALOG_PROVIDERS.filter((item) => item.website.apiKey).length;
    expect(withDocs).toBeGreaterThan(50);
    expect(withKeyUrl).toBeGreaterThan(50);
  });

  it('模型携带能力、模态、上下文、定价与端点类型元数据', () => {
    const chat = PROVIDER_CATALOG_MODELS.find((item) => item.id === 'deepseek-chat');
    expect(chat).toBeTruthy();
    expect(chat?.capabilities).toContain('function-call');
    expect(chat?.inputModalities).toContain('text');
    expect(chat?.outputModalities).toContain('text');
    expect(chat?.contextWindow).toBeGreaterThan(0);
    expect(chat?.pricing?.currency).toBe('USD');
    expect(chat?.pricing?.input).toBeGreaterThan(0);
    expect(chat?.pricing?.output).toBeGreaterThan(0);

    const withContext = PROVIDER_CATALOG_MODELS.filter((item) => item.contextWindow).length;
    const withPricing = PROVIDER_CATALOG_MODELS.filter((item) => item.pricing).length;
    const withCapabilities = PROVIDER_CATALOG_MODELS.filter(
      (item) => item.capabilities.length > 0,
    ).length;
    const withEndpointTypes = PROVIDER_CATALOG_MODELS.filter(
      (item) => (item.endpointTypes?.length ?? 0) > 0,
    ).length;
    expect(withContext).toBeGreaterThan(700);
    expect(withPricing).toBeGreaterThan(500);
    expect(withCapabilities).toBeGreaterThan(900);
    expect(withEndpointTypes).toBeGreaterThan(0);
    expect(PROVIDER_CATALOG_MODELS.some((item) => (item.pricing?.tiers?.length ?? 0) > 0)).toBe(
      true,
    );
  });

  it('服务商模型覆盖可查询且不破坏模型主表', () => {
    const ids = getCatalogProviderModelIds('deepseek');
    expect(ids.length).toBeGreaterThan(0);
    const overrides = PROVIDER_CATALOG_PROVIDER_MODELS.filter(
      (item) => item.providerId === 'deepseek',
    );
    expect(overrides.length).toBeGreaterThanOrEqual(ids.length);
    expect(overrides.every((item) => item.providerId === 'deepseek' && item.modelId)).toBe(true);
  });
});

describe('精选预设与锁定原型 PRESETS 对齐', () => {
  it('预设数量与字段逐项同步锁定原型（只读），不把全量目录写回原型', () => {
    const prototypePresets = readPrototypePresets();
    expect(prototypePresets).toHaveLength(13);
    expect(PROVIDER_PRESETS.map((preset) => preset.id)).toEqual(
      prototypePresets.map((preset) => preset.id),
    );
    for (let index = 0; index < prototypePresets.length; index += 1) {
      const expected = prototypePresets[index]!;
      const actual = PROVIDER_PRESETS[index]!;
      expect({
        id: actual.id,
        name: actual.name,
        host: actual.host,
        ep: actual.endpointType,
        keyUrl: actual.keyUrl,
        docs: actual.docs,
        website: actual.website,
        desc: actual.desc,
      }).toEqual(expected);
    }
    // 可见预设数收敛到原型精选 13 条，而不是目录全量 71 家。
    expect(PROVIDER_PRESETS.length).toBeLessThan(PROVIDER_CATALOG_PROVIDERS.length);
  });

  it('每条预设映射到 Cherry 目录中真实存在的服务商', () => {
    const mappedIds = PROVIDER_PRESETS.map((preset) => preset.catalogProviderId);
    expect(new Set(mappedIds).size).toBe(PROVIDER_PRESETS.length);
    for (const preset of PROVIDER_PRESETS) {
      expect(getCatalogProvider(preset.catalogProviderId), preset.id).toBeTruthy();
    }
    expect(getProviderPreset('siliconflow')?.catalogProviderId).toBe('silicon');
    expect(getProviderPreset('google')?.catalogProviderId).toBe('gemini');
    expect(getProviderPreset('qwen')?.catalogProviderId).toBe('dashscope');
    expect(getProviderPreset('xai')?.catalogProviderId).toBe('grok');
  });

  it('按预设 ID 显式给出 provider_key，未知/自定义回落 custom', () => {
    for (const preset of PROVIDER_PRESETS) {
      expect(providerKeyForPresetId(preset.id)).toBe(preset.id);
    }
    expect(providerKeyForPresetId('')).toBe('custom');
    expect(providerKeyForPresetId('__custom')).toBe('custom');
    expect(providerKeyForPresetId('not-a-preset')).toBe('custom');
    expect(getProviderPreset('gemini')?.id).toBe('google');
    expect(getProviderPreset('nope')).toBeNull();
  });

  it('预设匹配只按显式 key 或端点 origin，不做品牌词推断', () => {
    expect(filterProviderPresets('kimi').map((preset) => preset.id)).toEqual(['moonshot']);
    expect(filterProviderPresets('百炼').map((preset) => preset.id)).toEqual(['qwen']);
    expect(matchProviderPresetByBaseUrl('https://api.siliconflow.cn/v1/')?.id).toBe('siliconflow');
    expect(matchProviderPresetByBaseUrl('https://api.deepseek.com/v1/chat')?.id).toBe('deepseek');
    expect(matchProviderPresetByBaseUrl('https://api.deepseek.com.evil.example/v1')).toBeNull();
    expect(matchProviderPresetByBaseUrl('https://relay.example.com/v1')).toBeNull();
    expect(getPresetKeyByBaseUrl('http://localhost:11434/v1')).toBe('ollama');

    const customService = {
      id: '11111111-1111-4111-8111-111111111111',
      provider_key: 'custom',
      display_name: '我的 DeepSeek 中转站',
      base_url: 'https://relay.example.com/v1',
    };
    expect(findPresetByService(customService)).toBeNull();
    expect(findPresetByService({ ...customService, provider_key: 'deepseek' })?.id).toBe(
      'deepseek',
    );
    expect(
      findPresetByService({ ...customService, base_url: 'https://api.siliconflow.cn/v1' })?.id,
    ).toBe('siliconflow');
  });
});
