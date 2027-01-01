import { describe, expect, it } from 'vitest';
import {
  buildCreateServicePayload,
  buildUpdateServicePayload,
  filterModels,
  findPresetByService,
  formatServiceOptionLabel,
  getBrandKeyForService,
  getPresetKeyByBaseUrl,
  getProviderTone,
  getServiceVerificationLabel,
  maskApiKeyTail,
  normalizeKeyLabelInput,
  pickServiceTestTarget,
  validateApiKeyInput,
  validateModelForm,
  validateServiceForm,
  type ModelDto,
  type ModelServiceDto,
} from '@/lib/ui/ai_services';
import {
  PROVIDER_PRESETS,
  filterProviderPresets,
  getProviderPreset,
  matchProviderPresetByBaseUrl,
} from '@/lib/model/provider_presets';

const service: ModelServiceDto = {
  id: '11111111-1111-4111-8111-111111111111',
  provider_key: 'siliconflow',
  display_name: '硅基流动',
  endpoints: [
    {
      id: '55555555-5555-4555-8555-555555555555',
      type: 'openai-chat',
      base_url: 'https://api.siliconflow.cn/v1',
      is_default_chat: true,
      created_at: '2026-12-20T04:00:00.000Z',
      updated_at: '2026-12-20T04:00:00.000Z',
    },
  ],
  api_key_last4: 'a9f2',
  status: 'active',
  last_test_status: 'ok',
  last_test_at: '2026-12-22T04:00:00.000Z',
  last_test_error: null,
  created_at: '2026-12-20T04:00:00.000Z',
  updated_at: '2026-12-22T04:00:00.000Z',
};

const chatModel: ModelDto = {
  id: '22222222-2222-4222-8222-222222222222',
  service_id: service.id,
  name: 'Qwen/Qwen2.5-7B-Instruct',
  model_type: 'chat',
  capabilities: {},
  enabled: true,
  created_at: '2026-12-20T04:01:00.000Z',
  updated_at: '2026-12-20T04:01:00.000Z',
};

const embeddingModel: ModelDto = {
  id: '33333333-3333-4333-8333-333333333333',
  service_id: service.id,
  name: 'BAAI/bge-m3',
  model_type: 'embedding',
  capabilities: {},
  enabled: true,
  created_at: '2026-12-20T04:02:00.000Z',
  updated_at: '2026-12-20T04:02:00.000Z',
};

const fallbackModel: ModelDto = {
  id: '44444444-4444-4444-8444-444444444444',
  service_id: service.id,
  name: 'Xing4.1-Preview',
  model_type: 'chat',
  capabilities: {},
  enabled: true,
  created_at: '2026-12-20T04:03:00.000Z',
  updated_at: '2026-12-20T04:03:00.000Z',
};

describe('model service UI helpers', () => {
  it('exposes the curated prototype presets with searchable metadata', () => {
    expect(PROVIDER_PRESETS).toHaveLength(13);
    expect(filterProviderPresets('')).toHaveLength(PROVIDER_PRESETS.length);
    expect(filterProviderPresets('kimi').map((preset) => preset.id)).toEqual(['moonshot']);
    for (const preset of PROVIDER_PRESETS) {
      expect(() => new URL(preset.host)).not.toThrow();
      expect(preset.id).toBeTruthy();
      expect(getProviderPreset(preset.id)?.name).toBe(preset.name);
    }
  });

  it('masks keys to tail only and resolves presets by explicit key or exact base URL', () => {
    expect(maskApiKeyTail('a9f2')).toBe('••••••a9f2');
    expect(maskApiKeyTail('')).toBe('未填写 API Key');
    expect(maskApiKeyTail('a9f2')).not.toContain('sk-');
    expect(formatServiceOptionLabel(service)).toBe('硅基流动 · ••••••a9f2');
    expect(getPresetKeyByBaseUrl('https://api.siliconflow.cn/v1/')).toBe('siliconflow');
    expect(getPresetKeyByBaseUrl('https://proxy.example.com/v1')).toBe('');
    expect(matchProviderPresetByBaseUrl('https://api.deepseek.com/v1')).toBeTruthy();
    expect(getBrandKeyForService(service)).toBe('siliconflow');
    expect(getBrandKeyForService({ ...service, provider_key: 'google' })).toBe('gemini');
    expect(
      getBrandKeyForService({
        ...service,
        provider_key: 'custom',
        display_name: '我的 DeepSeek 账号',
      }),
    ).toBe('');
    expect(findPresetByService({ ...service, provider_key: 'custom' })?.id).toBe('siliconflow');
    expect(
      findPresetByService({
        ...service,
        provider_key: 'custom',
        display_name: 'DeepSeek 中转',
        endpoints: [{ ...service.endpoints![0]!, base_url: 'https://proxy.example.com/v1' }],
      }),
    ).toBeNull();
    expect(getProviderTone('硅基流动')).toBe(getProviderTone('硅基流动'));
    expect(getProviderTone('硅基流动')).toBeLessThan(6);
  });

  it('validates service drafts like the API contract and builds minimal patches', () => {
    const newDraft = {
      presetKey: 'deepseek',
      name: '',
      apiKey: 'sk-real-key-value',
      baseUrl: 'https://api.deepseek.com/v1/',
    };
    expect(validateServiceForm(newDraft, { editing: false }).errors).toEqual({});
    expect(validateServiceForm(newDraft, { editing: false }).normalizedBaseUrl).toBe(
      'https://api.deepseek.com/v1',
    );
    expect(buildCreateServicePayload(newDraft)).toEqual({
      provider_key: 'deepseek',
      display_name: 'DeepSeek',
      endpoints: [
        { type: 'openai-chat', base_url: 'https://api.deepseek.com/v1', is_default_chat: true },
      ],
      api_key: 'sk-real-key-value',
    });

    const invalid = validateServiceForm(
      {
        presetKey: '',
        name: 'Custom',
        apiKey: 'short',
        baseUrl: 'https://user:pass@example.com/v1?x=1',
      },
      { editing: false },
    );
    expect(invalid.errors.apiKey).toContain('长度');
    expect(invalid.errors.baseUrl).toContain('用户名或密码');

    expect(
      validateServiceForm(
        { presetKey: '', name: '', apiKey: 'has space value', baseUrl: 'ftp://example.com' },
        { editing: false },
      ).errors,
    ).toMatchObject({
      apiKey: 'API Key 不能包含空白字符',
      baseUrl: 'API 地址仅支持 http 或 https 协议',
    });

    expect(
      validateServiceForm(
        { presetKey: '', name: '', apiKey: '', baseUrl: 'https://example.com/v1' },
        { editing: true, existingLast4: 'a9f2' },
      ).errors,
    ).toEqual({});
    expect(
      buildUpdateServicePayload(
        { display_name: '硅基流动', base_url: 'https://api.siliconflow.cn/v1' },
        {
          presetKey: 'siliconflow',
          name: '硅基流动',
          apiKey: '',
          baseUrl: 'https://api.siliconflow.cn/v1/',
        },
        'a9f2',
      ),
    ).toEqual({});
    expect(
      buildUpdateServicePayload(
        { display_name: '硅基流动', base_url: 'https://api.siliconflow.cn/v1' },
        {
          presetKey: 'siliconflow',
          name: '硅基流动主账号',
          apiKey: 'sk-new-secret-key',
          baseUrl: 'https://api.siliconflow.cn/v1',
        },
        'a9f2',
      ),
    ).toEqual({ display_name: '硅基流动主账号', api_key: 'sk-new-secret-key' });
  });

  it('validates model names and prevents same-service duplicate model IDs regardless of type', () => {
    expect(
      validateModelForm(
        { serviceId: service.id, modelType: 'chat', name: chatModel.name },
        { existingModels: [chatModel] },
      ).name,
    ).toBe('该服务下已存在同名模型');
    expect(
      validateModelForm(
        { serviceId: service.id, modelType: 'chat', name: chatModel.name },
        { editingId: chatModel.id, existingModels: [chatModel] },
      ),
    ).toEqual({});
    expect(
      validateModelForm(
        { serviceId: service.id, modelType: 'embedding', name: chatModel.name },
        { existingModels: [chatModel] },
      ).name,
    ).toBe('该服务下已存在同名模型');
    expect(
      validateModelForm({
        serviceId: service.id,
        modelType: 'chat',
        name: 'x'.repeat(161),
      }).name,
    ).toContain('160');
  });

  it('picks the first enabled chat test target and filters models', () => {
    expect(pickServiceTestTarget(service.id, [embeddingModel, fallbackModel])?.id).toBe(
      fallbackModel.id,
    );
    expect(
      pickServiceTestTarget(service.id, [{ ...fallbackModel, enabled: false }, embeddingModel])?.id,
    ).toBe(embeddingModel.id);
    expect(pickServiceTestTarget(service.id, [{ ...fallbackModel, enabled: false }])).toBeNull();
    expect(pickServiceTestTarget(service.id, [])).toBeNull();

    expect(
      filterModels([chatModel, embeddingModel, fallbackModel], [service], {
        query: 'bge',
        type: 'embedding',
        serviceId: service.id,
      }).map((model) => model.id),
    ).toEqual([embeddingModel.id]);
    expect(
      filterModels([chatModel, fallbackModel], [service], {
        query: 'xing',
        type: 'chat',
        serviceId: 'all',
      }).map((model) => model.id),
    ).toEqual([fallbackModel.id]);
  });

  it('derives verification/status summaries without preset placeholders', () => {
    expect(getServiceVerificationLabel(service)).toBe('已验证');
    expect(getServiceVerificationLabel({ ...service, last_test_status: 'failed' })).toBe(
      '验证失败',
    );
    expect(getServiceVerificationLabel({ ...service, last_test_status: 'testing' })).toBe('测试中');
  });
});

import {
  formatCustomHeadersInput,
  getModelCaps,
  getModelKindLabel,
  getModelKinds,
  getServiceAvatarText,
  groupModelsByGroup,
  guessModelGroupFromName,
  legacyModelTypeFromKinds,
  maskStoredKey,
  parseCustomHeadersInput,
  validateBaseUrlInput,
} from '@/lib/ui/ai_services';

describe('cherry model service ui helpers', () => {
  it('maps kinds, caps and legacy model types', () => {
    expect(getModelKindLabel('image')).toBe('图片');
    expect(getModelKinds({ model_type: 'chat', model_kinds: ['text', 'image'] })).toEqual([
      'text',
      'image',
    ]);
    expect(getModelKinds({ model_type: 'image' })).toEqual(['text', 'image']);
    expect(getModelKinds({ model_type: 'chat', model_kinds: [] })).toEqual(['text']);
    expect(getModelKinds({ model_type: 'rerank' })).toEqual(['rerank']);
    expect(getModelCaps({ capabilities: { caps: ['vision', 'tools', 'unknown'] } })).toEqual([
      'vision',
      'tools',
      'unknown',
    ]);
    expect(legacyModelTypeFromKinds(['text', 'image'])).toBe('image');
    expect(legacyModelTypeFromKinds(['text', 'embedding'])).toBe('embedding');
    expect(legacyModelTypeFromKinds(['text'])).toBe('chat');
    expect(legacyModelTypeFromKinds(['rerank'])).toBe('rerank');
    expect(legacyModelTypeFromKinds(['text', 'rerank'])).toBe('chat');
    expect(legacyModelTypeFromKinds(['audio'])).toBe('audio');
    expect(legacyModelTypeFromKinds(['video'])).toBe('video');
    expect(legacyModelTypeFromKinds(['speech'])).toBe('speech');
    expect(legacyModelTypeFromKinds(['transcription'])).toBe('transcription');
    expect(legacyModelTypeFromKinds(['rerank'])).toBe('rerank');
    expect(getServiceAvatarText('DeepSeek')).toBe('DE');
    expect(getServiceAvatarText('')).toBe('AI');
    expect(getServiceAvatarText('深度求索')).toBe('深');
  });

  it('groups models, guesses group names and formats keys/headers', () => {
    expect(guessModelGroupFromName('Qwen/Qwen3-235B')).toBe('qwen');
    expect(guessModelGroupFromName('gpt-4o-mini')).toBe('gpt');
    expect(guessModelGroupFromName('claude-3.7-sonnet')).toBe('claude');
    expect(guessModelGroupFromName('glm-4v')).toBe('glm');
    expect(guessModelGroupFromName('doubao-vision')).toBe('doubao');
    expect(guessModelGroupFromName('misc')).toBe('misc');
    expect(guessModelGroupFromName('meta-llama/Llama-3')).toBe('meta-llama');
    const grouped = groupModelsByGroup([
      { id: '1', name: 'a', model_group: 'gpt' },
      { id: '2', name: 'b-model', model_group: '' },
      { id: '3', name: 'c', model_group: 'gpt' },
    ] as never);
    expect(grouped.map((group) => [group.group, group.models.length])).toEqual([
      ['gpt', 2],
      ['b', 1],
    ]);
    expect(maskStoredKey('3456', false)).toBe('••••••••••••••••');
    expect(maskStoredKey('3456', true)).toBe('••••••••••••3456');
    expect(maskStoredKey('', false)).toBe('尚未配置密钥');
    expect(parseCustomHeadersInput('{"X-Trace":"ragbase"}')).toEqual({
      ok: true,
      headers: { 'X-Trace': 'ragbase' },
    });
    expect(parseCustomHeadersInput('{"X-Trace":1}').ok).toBe(false);
    expect(parseCustomHeadersInput('not-json').ok).toBe(false);
    expect(parseCustomHeadersInput('[]').ok).toBe(false);
    expect(parseCustomHeadersInput('')).toEqual({ ok: true, headers: {} });
    expect(formatCustomHeadersInput({ 'X-Trace': 'ragbase' })).toBe(
      JSON.stringify({ 'X-Trace': 'ragbase' }, null, 2),
    );
    expect(formatCustomHeadersInput({})).toBe('');
  });
});

describe('key drawer field validation', () => {
  it('normalizes optional labels and validates API key drafts', () => {
    expect(normalizeKeyLabelInput('  主账号  ')).toEqual({ ok: true, label: '主账号' });
    expect(normalizeKeyLabelInput('   ')).toEqual({ ok: true, label: null });
    expect(normalizeKeyLabelInput('')).toEqual({ ok: true, label: null });
    expect(normalizeKeyLabelInput('x'.repeat(64))).toEqual({ ok: true, label: 'x'.repeat(64) });
    expect(normalizeKeyLabelInput('x'.repeat(65))).toEqual({
      ok: false,
      message: '标签不能超过 64 个字符',
    });
    expect(validateApiKeyInput('')).toBe('请输入 API 密钥');
    expect(validateApiKeyInput('   ')).toBe('请输入 API 密钥');
    expect(validateApiKeyInput('short')).toBe('API 密钥至少 8 位且不能包含空白字符');
    expect(validateApiKeyInput('has space 123456')).toBe('API 密钥至少 8 位且不能包含空白字符');
    expect(validateApiKeyInput(`a${'x'.repeat(513)}`)).toBe('API 密钥至少 8 位且不能包含空白字符');
    expect(validateApiKeyInput('  synthetic-key-123456  ')).toBeNull();
  });
});

describe('inline base url validation', () => {
  it('accepts http(s) endpoints and rejects unsafe or malformed values', () => {
    expect(validateBaseUrlInput('https://api.deepseek.com/v1')).toBeNull();
    expect(validateBaseUrlInput('http://127.0.0.1:11434/v1')).toBeNull();
    expect(validateBaseUrlInput('   ')).toBe('请输入 API 地址');
    expect(validateBaseUrlInput('ftp://example.com')).toContain('http 或 https');
    expect(validateBaseUrlInput('https://user:pass@example.com/v1')).toContain('用户名或密码');
    expect(validateBaseUrlInput('https://example.com/v1?x=1')).toContain('查询参数');
    expect(validateBaseUrlInput(`https://example.com/${'a'.repeat(500)}`)).toContain('500');
    expect(validateBaseUrlInput('not a url')).toContain('合法 URL');
  });
});
