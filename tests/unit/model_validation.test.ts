import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import {
  defaultModelKindsForType,
  normalizeBaseUrl,
  parseCreateModel,
  parseCreateModelService,
  parseCreateModelServiceKey,
  parseModelResourceId,
  parseUpdateModelServiceKeyPatch,
  parseTestConnectionInput,
  parseUpdateModelPatch,
  parseUpdateModelServicePatch,
} from '@/lib/model/validation';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

function expectCode(action: () => unknown, code: string): AppError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe(code);
    expect(appError.status).toBe(400);
    return appError;
  }
  throw new Error(`Expected ${code}`);
}

describe('model validation', () => {
  it('normalizes service input and enforces provider/base URL rules', () => {
    const parsed = parseCreateModelService({
      provider_key: '  AMD  ',
      display_name: '  AMD 官方  ',
      base_url: '  https://ai.example.test/v1///  ',
      api_key: '  synthetic-key-1234  ',
    });
    expect(parsed).toEqual({
      provider_key: 'amd',
      display_name: 'AMD 官方',
      endpoints: [
        { type: 'openai-chat', base_url: 'https://ai.example.test/v1', is_default_chat: true },
      ],
      api_key: 'synthetic-key-1234',
    });
    expect(normalizeBaseUrl('http://127.0.0.1:9000/v1/')).toBe('http://127.0.0.1:9000/v1');

    for (const baseUrl of [
      'ftp://ai.example.test/v1',
      'javascript:alert(1)',
      'https://user:pass@ai.example.test/v1',
      'https://ai.example.test/v1?x=1',
      'https://ai.example.test/v1#frag',
      'not-a-url',
    ]) {
      const error = expectCode(
        () =>
          parseCreateModelService({
            provider_key: 'custom',
            display_name: 'Custom',
            base_url: baseUrl,
            api_key: 'synthetic-key-1234',
          }),
        'MODEL_CONFIG_INVALID',
      );
      expect(error.message).not.toContain('synthetic-key-1234');
    }

    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'bad provider',
          display_name: 'Custom',
          base_url: 'https://ai.example.test/v1',
          api_key: 'synthetic-key-1234',
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'custom',
          display_name: 'Custom',
          base_url: 'https://ai.example.test/v1',
          api_key: 'short',
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'custom',
          display_name: 'Custom',
          base_url: 'https://ai.example.test/v1',
          api_key: 'has space 1234',
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'custom',
          display_name: 'Custom',
          base_url: 'https://ai.example.test/v1',
          api_key: 'synthetic-key-1234',
          user_id: UUID_A,
        }),
      'VALIDATION_FAILED',
    );
  });

  it('validates service patches strictly', () => {
    expect(parseUpdateModelServicePatch({ status: 'disabled' })).toEqual({ status: 'disabled' });
    expect(parseUpdateModelServicePatch({ base_url: 'https://ai.example.test/v2/' })).toEqual({
      base_url: 'https://ai.example.test/v2',
    });
    expectCode(() => parseUpdateModelServicePatch({}), 'VALIDATION_FAILED');
    expectCode(() => parseUpdateModelServicePatch({ provider_key: 'new' }), 'VALIDATION_FAILED');
    expectCode(() => parseUpdateModelServicePatch({ status: 'paused' }), 'MODEL_CONFIG_INVALID');
  });

  it('validates model type, names and primitive capabilities', () => {
    const created = parseCreateModel({
      service_id: UUID_A.toUpperCase(),
      name: '  DeepSeek-V4.1-Flash  ',
      model_type: 'chat',
      input_price_per_million: 2,
      capabilities: {
        streaming: true,
        thinking: true,
        note: 'text',
        budget: 10,
        optional: null,
      },
    });
    expect(created).toEqual({
      service_id: UUID_A,
      name: 'DeepSeek-V4.1-Flash',
      model_type: 'chat',
      capabilities: {
        streaming: true,
        thinking: true,
        note: 'text',
        budget: 10,
        optional: null,
      },
      input_price_per_million: 2,
      output_price_per_million: 0,
    });
    expect(
      parseCreateModel({ service_id: UUID_A, name: 'embed', model_type: 'embedding' }).capabilities,
    ).toEqual({});
    expect(
      parseCreateModel({ service_id: UUID_A, name: 'embed', model_type: 'embedding' })
        .input_price_per_million,
    ).toBe(0);

    const rerank = parseCreateModel({
      service_id: UUID_A,
      name: 'BAAI/bge-reranker-v2-m3',
      model_type: 'rerank',
    });
    expect(rerank.model_type).toBe('rerank');
    expect(defaultModelKindsForType('rerank')).toEqual(['rerank']);
    const audio = parseCreateModel({
      service_id: UUID_A,
      name: 'whisper-1',
      model_kinds: ['audio'],
    });
    expect(audio.model_type).toBe('audio');
    expect(audio.model_kinds).toEqual(['audio']);
    const derivedRerank = parseCreateModel({
      service_id: UUID_A,
      name: 'rerank-by-kinds',
      model_type: 'chat',
      model_kinds: ['rerank'],
    });
    expect(derivedRerank.model_type).toBe('rerank');
    expect(defaultModelKindsForType('audio')).toEqual(['audio']);
    const embedded = parseCreateModel({
      service_id: UUID_A,
      name: 'text-embedding-3-small',
      model_type: 'embedding',
      embedding_dimension: 1536,
      embedding_dimensions_supported: false,
    });
    expect(embedded.embedding_dimension).toBe(1536);
    expect(embedded.embedding_dimensions_supported).toBe(false);
    expectCode(
      () => parseCreateModel({ service_id: UUID_A, name: 'x', model_type: 'audio' }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModel({
          service_id: UUID_A,
          name: 'x',
          model_type: 'embedding',
          embedding_dimension: 16001,
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () => parseCreateModel({ service_id: UUID_A, name: '   ', model_type: 'chat' }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModel({
          service_id: UUID_A,
          name: 'x',
          model_type: 'chat',
          capabilities: { streaming: { nested: true } },
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModel({
          service_id: UUID_A,
          name: 'x',
          model_type: 'chat',
          capabilities: { BadKey: true },
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () => parseCreateModel({ service_id: 'bad', name: 'x', model_type: 'chat' }),
      'VALIDATION_FAILED',
    );
    expectCode(
      () =>
        parseCreateModel({
          service_id: UUID_A,
          name: 'x',
          model_type: 'chat',
          extra: true,
        }),
      'VALIDATION_FAILED',
    );

    expect(parseUpdateModelPatch({ enabled: false })).toEqual({ enabled: false });
    expect(parseUpdateModelPatch({ capabilities: { streaming: true } })).toEqual({
      capabilities: { streaming: true },
    });
    expectCode(() => parseUpdateModelPatch({}), 'VALIDATION_FAILED');
    expectCode(() => parseUpdateModelPatch({ model_type: 'embedding' }), 'VALIDATION_FAILED');
  });

  it('requires a connection-test selector and accepts explicit ids or types', () => {
    expect(parseTestConnectionInput({ model_id: UUID_A.toUpperCase() })).toEqual({
      model_id: UUID_A,
      model_type: null,
    });
    expect(parseTestConnectionInput({ model_type: 'embedding' })).toEqual({
      model_id: null,
      model_type: 'embedding',
    });
    expect(parseTestConnectionInput({ model_id: UUID_A, model_type: 'chat' })).toEqual({
      model_id: UUID_A,
      model_type: 'chat',
    });
    expect(parseTestConnectionInput({ model_type: 'rerank' })).toEqual({
      model_id: null,
      model_type: 'rerank',
    });
    expectCode(() => parseTestConnectionInput({}), 'VALIDATION_FAILED');
    expectCode(() => parseTestConnectionInput({ model_id: 'bad' }), 'VALIDATION_FAILED');
    expectCode(() => parseTestConnectionInput({ model_type: 'audio' }), 'MODEL_CONFIG_INVALID');
    expectCode(
      () => parseTestConnectionInput({ model_type: 'chat', extra: 1 }),
      'VALIDATION_FAILED',
    );
  });

  it('normalizes model resource ids without bindings validation', () => {
    expect(parseModelResourceId(UUID_A.toUpperCase())).toBe(UUID_A);
    expectCode(() => parseModelResourceId('bad'), 'VALIDATION_FAILED');
    expect(UUID_B).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('parses cherry model service options, keys and extended model fields', () => {
    expect(
      parseCreateModelService({
        provider_key: 'live',
        display_name: 'Live',
        endpoints: [
          {
            type: 'anthropic',
            base_url: 'https://api.example.test/anthropic/',
            is_default_chat: true,
          },
          { type: 'openai-chat', base_url: 'https://api.example.test/v1' },
        ],
        request_timeout_seconds: 120,
        stream_enabled: false,
        custom_headers: { 'X-Trace': 'ragbase' },
      }),
    ).toEqual({
      provider_key: 'live',
      display_name: 'Live',
      endpoints: [
        {
          type: 'anthropic',
          base_url: 'https://api.example.test/anthropic',
          is_default_chat: true,
        },
        { type: 'openai-chat', base_url: 'https://api.example.test/v1', is_default_chat: false },
      ],
      request_timeout_seconds: 120,
      stream_enabled: false,
      custom_headers: { 'X-Trace': 'ragbase' },
    });
    // 存在对话类端点但未指定默认时，自动取第一条对话类端点。
    expect(
      parseCreateModelService({
        provider_key: 'live',
        display_name: 'Live',
        endpoints: [
          { type: 'image-gen', base_url: 'https://api.example.test/v1' },
          { type: 'openai-responses', base_url: 'https://api.example.test/v1' },
        ],
      }),
    ).toMatchObject({
      endpoints: [
        { type: 'image-gen', is_default_chat: false },
        { type: 'openai-responses', is_default_chat: true },
      ],
    });
    expectCode(
      () =>
        parseCreateModelService({ provider_key: 'live', custom_headers: { 'bad header': 'x' } }),
      'MODEL_CONFIG_INVALID',
    );
    // 不再接受 interface_type（严格校验拒绝未知字段）。
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'live',
          display_name: 'Live',
          base_url: 'https://api.example.test/v1',
          interface_type: 'anthropic',
        }),
      'VALIDATION_FAILED',
    );
    // base_url 与 endpoints 互斥。
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'live',
          display_name: 'Live',
          base_url: 'https://api.example.test/v1',
          endpoints: [{ type: 'openai-chat', base_url: 'https://api.example.test/v1' }],
        }),
      'MODEL_CONFIG_INVALID',
    );
    // 二者都缺失。
    expectCode(
      () => parseCreateModelService({ provider_key: 'live', display_name: 'Live' }),
      'MODEL_CONFIG_INVALID',
    );
    // 端点类型重复、多个默认、非对话类设默认、未知类型、空列表均拒绝。
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'live',
          display_name: 'Live',
          endpoints: [
            { type: 'openai-chat', base_url: 'https://a.example.test/v1' },
            { type: 'openai-chat', base_url: 'https://b.example.test/v1' },
          ],
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'live',
          display_name: 'Live',
          endpoints: [
            { type: 'openai-chat', base_url: 'https://a.example.test/v1', is_default_chat: true },
            { type: 'anthropic', base_url: 'https://b.example.test/v1', is_default_chat: true },
          ],
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'live',
          display_name: 'Live',
          endpoints: [
            { type: 'image-gen', base_url: 'https://a.example.test/v1', is_default_chat: true },
          ],
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModelService({
          provider_key: 'live',
          display_name: 'Live',
          endpoints: [{ type: 'azure', base_url: 'https://a.example.test/v1' }],
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () => parseCreateModelService({ provider_key: 'live', display_name: 'Live', endpoints: [] }),
      'MODEL_CONFIG_INVALID',
    );
    // PATCH：endpoints 与 base_url 互斥；带 id 的端点更新与旧 base_url 兼容均可用；空端点列表拒绝。
    expectCode(() => parseUpdateModelServicePatch({ endpoints: [] }), 'MODEL_CONFIG_INVALID');
    expect(
      parseUpdateModelServicePatch({
        endpoints: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            type: 'openai-chat',
            base_url: 'https://api.example.test/v1/',
          },
          { type: 'anthropic', base_url: 'https://api.example.test/anthropic' },
        ],
      }),
    ).toEqual({
      endpoints: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          type: 'openai-chat',
          base_url: 'https://api.example.test/v1',
          is_default_chat: true,
        },
        {
          type: 'anthropic',
          base_url: 'https://api.example.test/anthropic',
          is_default_chat: false,
        },
      ],
    });
    expectCode(
      () =>
        parseUpdateModelServicePatch({
          base_url: 'https://a.example.test/v1',
          endpoints: [{ type: 'openai-chat', base_url: 'https://a.example.test/v1' }],
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () => parseUpdateModelServicePatch({ interface_type: 'anthropic' }),
      'VALIDATION_FAILED',
    );
    expectCode(
      () => parseCreateModelService({ provider_key: 'live', request_timeout_seconds: 0 }),
      'MODEL_CONFIG_INVALID',
    );
    expect(
      parseUpdateModelServicePatch({ request_timeout_seconds: null, custom_headers: {} }),
    ).toEqual({ request_timeout_seconds: null, custom_headers: {} });
    expectCode(() => parseCreateModelServiceKey({ api_key: '   ' }), 'MODEL_CONFIG_INVALID');
    expectCode(() => parseCreateModelServiceKey({ api_key: 'short' }), 'MODEL_CONFIG_INVALID');
    expect(parseCreateModelServiceKey({ api_key: '  synthetic-key-123456  ' })).toEqual({
      api_key: 'synthetic-key-123456',
    });
    expect(
      parseCreateModelServiceKey({ api_key: 'synthetic-key-123456', label: '  主账号  ' }),
    ).toEqual({ api_key: 'synthetic-key-123456', label: '主账号' });
    expect(parseCreateModelServiceKey({ api_key: 'synthetic-key-123456', label: '   ' })).toEqual({
      api_key: 'synthetic-key-123456',
      label: null,
    });
    expect(parseCreateModelServiceKey({ api_key: 'synthetic-key-123456', label: null })).toEqual({
      api_key: 'synthetic-key-123456',
      label: null,
    });
    expect(
      parseCreateModelServiceKey({
        api_key: 'synthetic-key-123456',
        label: 'x'.repeat(64),
      }).label,
    ).toHaveLength(64);
    expectCode(
      () =>
        parseCreateModelServiceKey({
          api_key: 'synthetic-key-123456',
          label: 'x'.repeat(65),
        }),
      'VALIDATION_FAILED',
    );
    expect(parseUpdateModelServiceKeyPatch({ enabled: false })).toEqual({ enabled: false });
    expect(parseUpdateModelServiceKeyPatch({ label: '  备用  ' })).toEqual({ label: '备用' });
    expect(parseUpdateModelServiceKeyPatch({ label: '   ' })).toEqual({ label: null });
    expect(
      parseUpdateModelServiceKeyPatch({ api_key: '  rotated-key-123456  ', label: null }),
    ).toEqual({ api_key: 'rotated-key-123456', label: null });
    expectCode(
      () => parseUpdateModelServiceKeyPatch({ enabled: true, name: 'x' }),
      'VALIDATION_FAILED',
    );
    expectCode(() => parseUpdateModelServiceKeyPatch({}), 'VALIDATION_FAILED');
    expectCode(
      () => parseUpdateModelServiceKeyPatch({ label: 'x'.repeat(65) }),
      'VALIDATION_FAILED',
    );
    expectCode(() => parseUpdateModelServiceKeyPatch({ api_key: 'short' }), 'VALIDATION_FAILED');
    expect(
      parseCreateModel({
        service_id: UUID_A,
        name: 'multi-model',
        model_type: 'image',
        display_name: '多模态',
        model_group: 'vision',
        model_kinds: ['text', 'image'],
        context_window: 131072,
        max_output_tokens: 8192,
      }),
    ).toMatchObject({
      model_group: 'vision',
      model_kinds: ['text', 'image'],
      context_window: 131072,
      max_output_tokens: 8192,
    });
    expectCode(
      () =>
        parseCreateModel({
          service_id: UUID_A,
          name: 'bad',
          model_type: 'chat',
          model_kinds: ['hologram'],
        }),
      'MODEL_CONFIG_INVALID',
    );
    expectCode(
      () =>
        parseCreateModel({
          service_id: UUID_A,
          name: 'bad',
          model_type: 'chat',
          max_output_tokens: 0,
        }),
      'MODEL_CONFIG_INVALID',
    );
    expect(parseUpdateModelPatch({ model_kinds: ['video'] })).toEqual({
      model_kinds: ['video'],
    });
  });
});
