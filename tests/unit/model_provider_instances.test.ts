import { describe, expect, it } from 'vitest';
import {
  getProviderPreset,
  isCustomProviderKey,
  nextInstanceProviderKey,
  providerKeyBase,
} from '@/lib/model/provider_presets';
import {
  buildDuplicateProviderName,
  buildDuplicateServicePayload,
  buildDuplicatedServiceEndpoints,
  findPresetByService,
  getBrandKeyForService,
  getDuplicateProviderEndpointPrefill,
  getPresetByKey,
  nextProviderKeyForNewService,
  type ModelServiceDto,
  type ModelServiceEndpointDto,
} from '@/lib/ui/ai_services';

function endpoint(
  type: ModelServiceEndpointDto['type'],
  baseUrl: string,
  isDefaultChat: boolean,
): ModelServiceEndpointDto {
  return {
    id: `ep-${type}`,
    type,
    base_url: baseUrl,
    is_default_chat: isDefaultChat,
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
  };
}

function serviceFixture(overrides: Partial<ModelServiceDto> = {}): ModelServiceDto {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    provider_key: 'deepseek',
    display_name: 'DeepSeek',
    endpoints: [endpoint('openai-chat', 'https://api.deepseek.com', true)],
    request_timeout_seconds: 120,
    stream_enabled: true,
    custom_headers: { 'X-Trace': 'ragbase' },
    api_key_last4: 'a9f2',
    status: 'active',
    last_test_status: 'ok',
    last_test_at: null,
    last_test_error: null,
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('provider instance keys (same-preset multi-instance)', () => {
  it('strips only numeric instance suffixes for preset/base lookup', () => {
    expect(providerKeyBase('deepseek-2')).toBe('deepseek');
    expect(providerKeyBase('custom-3')).toBe('custom');
    expect(providerKeyBase('openai')).toBe('openai');
    expect(providerKeyBase('  DeepSeek-12 ')).toBe('deepseek');
    expect(providerKeyBase('')).toBe('');
    expect(providerKeyBase(null)).toBe('');

    expect(isCustomProviderKey('custom')).toBe(true);
    expect(isCustomProviderKey('custom-2')).toBe(true);
    expect(isCustomProviderKey('deepseek')).toBe(false);
    expect(isCustomProviderKey('')).toBe(false);
  });

  it('allocates the next free instance key with length and pattern limits', () => {
    expect(nextInstanceProviderKey([], 'deepseek')).toBe('deepseek');
    expect(nextInstanceProviderKey(['openai'], 'deepseek')).toBe('deepseek');
    expect(nextInstanceProviderKey(['deepseek'], 'deepseek')).toBe('deepseek-2');
    expect(nextInstanceProviderKey(['deepseek', 'deepseek-2'], 'deepseek')).toBe('deepseek-3');
    expect(nextInstanceProviderKey(['DEEPSEEK'], 'deepseek')).toBe('deepseek-2');
    expect(nextInstanceProviderKey(['openai', 'openai-2'], 'openai')).toBe('openai-3');
    expect(nextInstanceProviderKey([], 'custom')).toBe('custom');

    const longBase = 'a'.repeat(40);
    const candidate = nextInstanceProviderKey([longBase], longBase);
    expect(candidate).toBe(`${'a'.repeat(38)}-2`);
    expect(candidate.length).toBe(40);
    expect(candidate).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
  });

  it('resolves presets and brand assets for suffixed instances while keeping existing keys compatible', () => {
    expect(getProviderPreset('deepseek')).toEqual(getProviderPreset('deepseek-2'));
    expect(getProviderPreset('deepseek-2')?.id).toBe('deepseek');
    expect(getProviderPreset('gemini-2')?.id).toBe('google');
    expect(getProviderPreset('custom-2')).toBeNull();
    expect(getProviderPreset('unknown-2')).toBeNull();

    // 既有不带后缀的 key 行为不变
    expect(getPresetByKey('anthropic')?.id).toBe('anthropic');
    expect(getPresetByKey('anthropic-2')?.id).toBe('anthropic');

    const secondDeepSeek = serviceFixture({ provider_key: 'deepseek-2' });
    expect(getBrandKeyForService(secondDeepSeek)).toBe('deepseek');
    expect(findPresetByService(secondDeepSeek)?.id).toBe('deepseek');

    const legacyGemini = serviceFixture({
      provider_key: 'gemini-2',
      display_name: 'Gemini 副本',
      endpoints: [endpoint('gemini', 'https://generativelanguage.googleapis.com/v1beta', true)],
    });
    expect(getBrandKeyForService(legacyGemini)).toBe('gemini');
  });

  it('computes unique provider keys for new services from existing list', () => {
    expect(nextProviderKeyForNewService([], 'deepseek')).toBe('deepseek');
    expect(nextProviderKeyForNewService([{ provider_key: 'deepseek' }], 'deepseek')).toBe(
      'deepseek-2',
    );
    expect(
      nextProviderKeyForNewService(
        [{ provider_key: 'deepseek' }, { provider_key: 'deepseek-2' }],
        'deepseek',
      ),
    ).toBe('deepseek-3');
  });
});

describe('duplicate provider drafts', () => {
  it('defaults the duplicate display name to "<name> 副本" truncated to 32 chars', () => {
    expect(buildDuplicateProviderName('DeepSeek')).toBe('DeepSeek 副本');
    expect(buildDuplicateProviderName('   ')).toBe('服务商 副本');
    const longName = '长'.repeat(40);
    const duplicated = buildDuplicateProviderName(longName);
    expect(duplicated.length).toBe(32);
    expect(duplicated).toBe('长'.repeat(32));
  });

  it('prefills host fields from the default chat endpoint and anthropic endpoint', () => {
    expect(
      getDuplicateProviderEndpointPrefill({
        endpoints: [
          endpoint('anthropic', 'https://api.anthropic.com', false),
          endpoint('openai-chat', 'https://relay.example.com/v1', true),
        ],
      }),
    ).toEqual({
      host: 'https://relay.example.com/v1',
      hostAnthropic: 'https://api.anthropic.com',
    });

    // 仅 Anthropic 端点：只预填 Anthropic 字段，避免复制时再建一条重复的 OpenAI 端点
    expect(
      getDuplicateProviderEndpointPrefill({
        endpoints: [endpoint('anthropic', 'https://api.anthropic.com', true)],
      }),
    ).toEqual({ host: '', hostAnthropic: 'https://api.anthropic.com' });

    expect(
      getDuplicateProviderEndpointPrefill({
        endpoints: [endpoint('gemini', 'https://generativelanguage.googleapis.com/v1beta', true)],
      }),
    ).toEqual({
      host: 'https://generativelanguage.googleapis.com/v1beta',
      hostAnthropic: '',
    });
    expect(getDuplicateProviderEndpointPrefill({})).toEqual({ host: '', hostAnthropic: '' });
  });

  it('rebuilds duplicated endpoints while preserving other endpoint types and a single default', () => {
    const source = [
      endpoint('openai-chat', 'https://relay.example.com/v1', true),
      endpoint('anthropic', 'https://relay.example.com/anthropic', false),
      endpoint('openai-responses', 'https://relay.example.com/v1', false),
    ];
    const updated = buildDuplicatedServiceEndpoints(source, {
      host: 'https://relay2.example.com/v1/',
      hostAnthropic: 'https://relay2.example.com/anthropic',
    });
    expect(updated).toEqual([
      { type: 'openai-chat', base_url: 'https://relay2.example.com/v1', is_default_chat: true },
      {
        type: 'anthropic',
        base_url: 'https://relay2.example.com/anthropic',
        is_default_chat: false,
      },
      {
        type: 'openai-responses',
        base_url: 'https://relay.example.com/v1',
        is_default_chat: false,
      },
    ]);

    // Anthropic-only 源：填写 OpenAI 地址后新增 openai-chat 默认端点，原 anthropic 端点保留并降为次端点
    const fromAnthropicOnly = buildDuplicatedServiceEndpoints(
      [endpoint('anthropic', 'https://api.anthropic.com', true)],
      { host: 'https://relay.example.com/v1', hostAnthropic: 'https://api.anthropic.com' },
    );
    expect(fromAnthropicOnly).toEqual([
      { type: 'anthropic', base_url: 'https://api.anthropic.com', is_default_chat: false },
      { type: 'openai-chat', base_url: 'https://relay.example.com/v1', is_default_chat: true },
    ]);

    // Gemini 源 + 新增 Anthropic 端点：默认仍是 gemini
    const fromGemini = buildDuplicatedServiceEndpoints(
      [endpoint('gemini', 'https://generativelanguage.googleapis.com/v1beta', true)],
      { host: 'https://relay.example.com/v1beta', hostAnthropic: 'https://relay.example.com' },
    );
    expect(fromGemini).toEqual([
      { type: 'gemini', base_url: 'https://relay.example.com/v1beta', is_default_chat: true },
      { type: 'anthropic', base_url: 'https://relay.example.com', is_default_chat: false },
    ]);

    expect(buildDuplicatedServiceEndpoints(undefined, { host: '', hostAnthropic: '' })).toEqual([]);
  });

  it('builds a duplicate create payload with unique key, copied settings and no copied secrets', () => {
    const source = serviceFixture();
    const built = buildDuplicateServicePayload({
      source,
      existingServices: [{ provider_key: 'deepseek' }],
      displayName: 'DeepSeek 副本',
      host: 'https://api.deepseek.com',
      hostAnthropic: '',
      headersInput: '',
      apiKey: '',
    });
    expect(built).toEqual({
      ok: true,
      providerKey: 'deepseek-2',
      payload: {
        provider_key: 'deepseek-2',
        display_name: 'DeepSeek 副本',
        endpoints: [
          { type: 'openai-chat', base_url: 'https://api.deepseek.com', is_default_chat: true },
        ],
        request_timeout_seconds: 120,
        stream_enabled: true,
        custom_headers: { 'X-Trace': 'ragbase' },
      },
    });
    if (built.ok) {
      expect(built.payload).not.toHaveProperty('api_key');
    }
  });

  it('carries a newly entered api key and header override only when provided', () => {
    const source = serviceFixture({
      provider_key: 'anthropic',
      display_name: 'Anthropic',
      endpoints: [endpoint('anthropic', 'https://api.anthropic.com', true)],
    });
    const built = buildDuplicateServicePayload({
      source,
      existingServices: [{ provider_key: 'anthropic' }, { provider_key: 'anthropic-2' }],
      displayName: 'Anthropic 副本',
      host: '',
      hostAnthropic: 'https://api.anthropic.com',
      headersInput: '{"X-New":"1"}',
      apiKey: 'sk-ant-new-key-123456',
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.providerKey).toBe('anthropic-3');
      expect(built.payload.api_key).toBe('sk-ant-new-key-123456');
      expect(built.payload.custom_headers).toEqual({ 'X-New': '1' });
      expect(built.payload.endpoints).toEqual([
        { type: 'anthropic', base_url: 'https://api.anthropic.com', is_default_chat: true },
      ]);
    }
  });

  it('validates duplicate form input with the same rules as the add form', () => {
    const source = serviceFixture();
    const base = {
      source,
      existingServices: [],
      displayName: '副本',
      host: 'https://api.deepseek.com',
      hostAnthropic: '',
      headersInput: '',
      apiKey: '',
    };
    expect(buildDuplicateServicePayload({ ...base, displayName: '  ' })).toEqual({
      ok: false,
      message: '请填写服务商名称',
    });
    expect(buildDuplicateServicePayload({ ...base, displayName: 'x'.repeat(33) }).ok).toBe(false);
    expect(buildDuplicateServicePayload({ ...base, host: '', hostAnthropic: '' })).toEqual({
      ok: false,
      message: '请输入 API 地址',
    });
    expect(buildDuplicateServicePayload({ ...base, host: 'ftp://bad.example.com' }).ok).toBe(false);
    expect(buildDuplicateServicePayload({ ...base, apiKey: 'short' }).ok).toBe(false);
    expect(buildDuplicateServicePayload({ ...base, apiKey: 'has space 12345' }).ok).toBe(false);
    expect(buildDuplicateServicePayload({ ...base, headersInput: 'not-json' })).toEqual({
      ok: false,
      message: '自定义请求头需为合法的 JSON 对象',
    });
  });
});
