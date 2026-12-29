import { describe, expect, it } from 'vitest';
import {
  AI_PROVIDER_PRESETS,
  BINDING_ROLE_META,
  BINDING_ROLE_ORDER,
  DEFAULT_BINDINGS,
  DEFAULT_MODEL_CARDS,
  QUICK_PROVIDER_LIMIT,
  buildCreateServicePayload,
  buildUpdateServicePayload,
  filterModels,
  findPresetByService,
  formatServiceOptionLabel,
  getBindingUsageForModel,
  getBindingUsageForService,
  getBrandKeyForProvider,
  getMissingPresetModels,
  getPresetKeyByBaseUrl,
  getProviderTone,
  getServiceStatusSummary,
  getServiceVerificationLabel,
  getVisibleProviderPresets,
  groupServicesByEnabled,
  isModelDefaultForAnyBinding,
  maskApiKeyTail,
  normalizeBindings,
  pickServiceTestTarget,
  validateModelForm,
  validateServiceForm,
  type ModelBindingsDto,
  type ModelDto,
  type ModelServiceDto,
} from '@/lib/ui/ai_services';

const service: ModelServiceDto = {
  id: '11111111-1111-4111-8111-111111111111',
  provider_key: 'siliconflow',
  display_name: '硅基流动',
  base_url: 'https://api.siliconflow.cn/v1',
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

const bindings: ModelBindingsDto = {
  chat: chatModel.id,
  embedding: embeddingModel.id,
  fallback_chat: fallbackModel.id,
};

describe('model service UI helpers', () => {
  it('keeps quick provider presets at five plus search and expand access to all', () => {
    expect(QUICK_PROVIDER_LIMIT).toBe(5);
    expect(getVisibleProviderPresets(false, '')).toHaveLength(5);
    expect(getVisibleProviderPresets(true, '')).toHaveLength(AI_PROVIDER_PRESETS.length);
    expect(getVisibleProviderPresets(false, 'kimi').map((preset) => preset.key)).toEqual([
      'moonshot',
    ]);
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(() => new URL(preset.baseUrl)).not.toThrow();
      expect(preset.models.every((item) => item.type === 'chat' || item.type === 'embedding')).toBe(
        true,
      );
    }
    expect(BINDING_ROLE_ORDER).toEqual(['chat', 'embedding', 'fallback_chat']);
    expect(BINDING_ROLE_META.fallback_chat.title).toBe('备用对话模型');
  });

  it('masks keys to tail only and resolves presets by base URL or service metadata', () => {
    expect(maskApiKeyTail('a9f2')).toBe('••••••a9f2');
    expect(maskApiKeyTail('')).toBe('未填写 API Key');
    expect(maskApiKeyTail('a9f2')).not.toContain('sk-');
    expect(formatServiceOptionLabel(service)).toBe('硅基流动 · ••••••a9f2');
    expect(getPresetKeyByBaseUrl('https://api.siliconflow.cn/v1/')).toBe('siliconflow');
    expect(getBrandKeyForProvider('我的 DeepSeek 账号', 'https://api.deepseek.com/v1')).toBe(
      'deepseek',
    );
    expect(findPresetByService({ ...service, provider_key: 'custom' })?.key).toBe('siliconflow');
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
      base_url: 'https://api.deepseek.com/v1',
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

  it('validates model names and prevents same-service duplicate type/name pairs', () => {
    expect(
      validateModelForm(
        { serviceId: service.id, modelType: 'chat', name: chatModel.name },
        { existingModels: [chatModel] },
      ).name,
    ).toBe('该服务下已存在同名对话模型');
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
      ),
    ).toEqual({});
    expect(
      validateModelForm({
        serviceId: service.id,
        modelType: 'chat',
        name: 'x'.repeat(161),
      }).name,
    ).toContain('160');
  });

  it('maps bindings for defaults, usage, test targeting and model filters', () => {
    expect(normalizeBindings({ chat: chatModel.id, fallback_chat: '' })).toEqual({
      chat: chatModel.id,
      embedding: null,
      fallback_chat: null,
    });
    expect(normalizeBindings(null)).toEqual(DEFAULT_BINDINGS);
    expect(getBindingUsageForModel(fallbackModel.id, bindings)).toEqual(['fallback_chat']);
    expect(isModelDefaultForAnyBinding(embeddingModel.id, bindings)).toBe(true);
    expect(isModelDefaultForAnyBinding('unknown', bindings)).toBe(false);
    expect(
      getBindingUsageForService(service.id, [chatModel, embeddingModel, fallbackModel], bindings),
    ).toEqual(['chat', 'embedding', 'fallback_chat']);

    expect(
      pickServiceTestTarget(service.id, [embeddingModel, fallbackModel], {
        ...bindings,
        chat: null,
      })?.id,
    ).toBe(embeddingModel.id);
    expect(
      pickServiceTestTarget(service.id, [{ ...fallbackModel, enabled: false }, chatModel], {
        chat: null,
        embedding: null,
        fallback_chat: null,
      })?.id,
    ).toBe(chatModel.id);
    expect(pickServiceTestTarget(service.id, [], bindings)).toBeNull();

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

  it('derives verification/status summaries and preset gaps without rerank placeholders', () => {
    expect(getServiceVerificationLabel(service)).toBe('已验证');
    expect(getServiceVerificationLabel({ ...service, last_test_status: 'failed' })).toBe(
      '验证失败',
    );
    expect(getServiceVerificationLabel({ ...service, last_test_status: 'testing' })).toBe('测试中');
    expect(getServiceStatusSummary(service, [chatModel], bindings)).toBe('已验证');
    expect(
      getServiceStatusSummary({ ...service, last_test_status: 'untested' }, [chatModel], bindings),
    ).toBe('待验证');
    expect(getServiceStatusSummary({ ...service, status: 'disabled' }, [chatModel], bindings)).toBe(
      '已停用',
    );
    expect(
      getMissingPresetModels(service, [chatModel]).map((model) => `${model.type}:${model.name}`),
    ).toEqual(['embedding:BAAI/bge-m3']);
    expect(getMissingPresetModels(service, [chatModel, embeddingModel])).toEqual([]);
  });
});

describe('Cherry 对齐后的列表分组与默认模型角色', () => {
  it('按启用状态把服务商拆成两组并保持原顺序', () => {
    const disabledService: ModelServiceDto = {
      ...service,
      id: '55555555-5555-4555-8555-555555555555',
      display_name: '备用服务',
      status: 'disabled',
    };
    const grouped = groupServicesByEnabled([service, disabledService]);
    expect(grouped.enabled.map((item) => item.id)).toEqual([service.id]);
    expect(grouped.disabled.map((item) => item.id)).toEqual([disabledService.id]);
    expect(groupServicesByEnabled([])).toEqual({ enabled: [], disabled: [] });
  });

  it('默认模型固定为对话/嵌入/图片三角色，图片角色按库选择不进全局绑定', () => {
    expect(DEFAULT_MODEL_CARDS.map((card) => card.id)).toEqual(['chat', 'embedding', 'image']);
    const chat = DEFAULT_MODEL_CARDS[0]!;
    const embedding = DEFAULT_MODEL_CARDS[1]!;
    const image = DEFAULT_MODEL_CARDS[2]!;
    expect(chat.bindingKey).toBe('chat');
    expect(chat.fallbackBindingKey).toBe('fallback_chat');
    expect(chat.unavailableReason).toBeNull();
    expect(embedding.bindingKey).toBe('embedding');
    expect(embedding.fallbackBindingKey).toBeNull();
    expect(image.bindingKey).toBeNull();
    expect(image.modelType).toBe('image');
    expect(image.fallbackBindingKey).toBeNull();
    expect(image.unavailableReason).toBeNull();
  });

  it('每个可配置角色的绑定键都在角色元数据里存在', () => {
    for (const card of DEFAULT_MODEL_CARDS) {
      for (const key of [card.bindingKey, card.fallbackBindingKey]) {
        if (key === null) continue;
        expect(BINDING_ROLE_META[key]).toBeDefined();
        expect(BINDING_ROLE_ORDER).toContain(key);
      }
    }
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
    expect(getModelCaps({ capabilities: { caps: ['vision', 'tools', 'unknown'] } })).toEqual([
      'vision',
      'tools',
      'unknown',
    ]);
    expect(legacyModelTypeFromKinds(['text', 'image'])).toBe('image');
    expect(legacyModelTypeFromKinds(['text', 'embedding'])).toBe('embedding');
    expect(legacyModelTypeFromKinds(['text'])).toBe('chat');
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
