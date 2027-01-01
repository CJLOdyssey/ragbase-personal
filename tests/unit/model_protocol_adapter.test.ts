import { describe, expect, it } from 'vitest';
import {
  buildChatProtocolRequest,
  buildChatUrl,
  buildModelListProtocolRequest,
  buildModelListUrl,
  buildProbeProtocolRequest,
  buildProtocolAuthHeaders,
  EXCLUDED_GEMINI_MODEL_KEYWORDS,
  EXCLUDED_OPENAI_MODEL_KEYWORDS,
  filterModelIdsForProvider,
  isAdaptedChatProtocol,
  isOpenAiPresetProvider,
  parseChatResponse,
  parseModelListPayload,
  parseStreamEventPayload,
  sanitizeProtocolExtraHeaders,
} from '@/lib/model/protocol_adapter';
import { providerKeyBase } from '@/lib/model/provider_presets';

describe('protocol adapter: urls', () => {
  it('builds chat urls through the shared endpointPath generator', () => {
    expect(buildChatUrl('openai-chat', 'https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    // 自定义服务商未带版本段的根地址：与原型路径预览一致自动补 /v1（Cherry formatApiHost）。
    expect(buildChatUrl('openai-chat', 'https://relay.example.com')).toBe(
      'https://relay.example.com/v1/chat/completions',
    );
    expect(buildChatUrl('openai-responses', 'https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/responses',
    );
    expect(buildChatUrl('openai-responses', 'https://relay.example.com')).toBe(
      'https://relay.example.com/v1/responses',
    );
    expect(buildChatUrl('anthropic', 'https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1/messages',
    );
    expect(buildChatUrl('anthropic', 'https://api.anthropic.com/v1')).toBe(
      'https://api.anthropic.com/v1/messages',
    );
  });

  it('builds gemini model-specific chat urls with v1beta default and sse stream method', () => {
    expect(
      buildChatUrl('gemini', 'https://generativelanguage.googleapis.com/v1beta', {
        modelName: 'gemini-2.5-pro',
      }),
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
    );
    expect(
      buildChatUrl('gemini', 'https://generativelanguage.googleapis.com', {
        modelName: 'models/gemini-2.5-flash',
        stream: true,
      }),
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
    expect(
      buildChatUrl('gemini', 'https://relay.example.com/v1beta', {
        modelName: 'models/gemma-3',
      }),
    ).toBe('https://relay.example.com/v1beta/models/gemma-3:generateContent');
  });

  it('builds protocol-specific model list urls', () => {
    expect(buildModelListUrl('openai-chat', 'https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/models',
    );
    expect(buildModelListUrl('openai-chat', 'https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/models',
    );
    expect(buildModelListUrl('openai-responses', 'https://relay.example.com')).toBe(
      'https://relay.example.com/v1/models',
    );
    expect(buildModelListUrl('anthropic', 'https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1/models?limit=1000',
    );
    // Cherry geminiFetcher：剥离地址尾部版本段后固定请求 {root}/v1beta/models。
    expect(buildModelListUrl('gemini', 'https://generativelanguage.googleapis.com/v1beta')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models',
    );
    expect(buildModelListUrl('gemini', 'https://relay.example.com/v1')).toBe(
      'https://relay.example.com/v1beta/models',
    );
  });
});

describe('protocol adapter: auth headers and custom vs openai differences', () => {
  it('sends Bearer only for openai-chat unless the provider is the OpenAI preset', () => {
    const custom = buildProtocolAuthHeaders({
      endpointType: 'openai-chat',
      apiKey: 'sk-test',
      providerKey: 'custom',
    });
    expect(custom.Authorization).toBe('Bearer sk-test');
    expect(custom).not.toHaveProperty('X-Api-Key');

    const relay = buildProtocolAuthHeaders({
      endpointType: 'openai-chat',
      apiKey: 'sk-test',
      providerKey: 'deepseek',
    });
    expect(relay).not.toHaveProperty('X-Api-Key');

    const openai = buildProtocolAuthHeaders({
      endpointType: 'openai-chat',
      apiKey: 'sk-test',
      providerKey: 'openai',
    });
    expect(openai.Authorization).toBe('Bearer sk-test');
    expect(openai['X-Api-Key']).toBe('sk-test');

    const openaiSecond = buildProtocolAuthHeaders({
      endpointType: 'openai-chat',
      apiKey: 'sk-test',
      providerKey: 'openai-2',
    });
    expect(openaiSecond['X-Api-Key']).toBe('sk-test');
    expect(isOpenAiPresetProvider('openai-2')).toBe(true);
    expect(isOpenAiPresetProvider('custom-2')).toBe(false);
  });

  it('uses protocol-native auth headers for responses, anthropic and gemini', () => {
    const responses = buildProtocolAuthHeaders({
      endpointType: 'openai-responses',
      apiKey: 'sk-test',
      providerKey: 'custom',
    });
    expect(responses.Authorization).toBe('Bearer sk-test');
    expect(responses['X-Api-Key']).toBe('sk-test');

    const anthropic = buildProtocolAuthHeaders({
      endpointType: 'anthropic',
      apiKey: 'sk-ant',
      providerKey: 'anthropic',
    });
    expect(anthropic['x-api-key']).toBe('sk-ant');
    expect(anthropic['anthropic-version']).toBe('2023-06-01');
    expect(anthropic).not.toHaveProperty('Authorization');

    const gemini = buildProtocolAuthHeaders({
      endpointType: 'gemini',
      apiKey: 'AIza-test',
      providerKey: 'google',
    });
    expect(gemini['x-goog-api-key']).toBe('AIza-test');
    expect(gemini).not.toHaveProperty('Authorization');
  });

  it('strips reserved protocol/auth headers and unsafe values from custom headers', () => {
    const cleaned = sanitizeProtocolExtraHeaders({
      Authorization: 'Bearer override',
      'X-API-KEY': 'override',
      'Anthropic-Version': '1999-01-01',
      'X-Goog-Api-Key': 'override',
      'Content-Type': 'text/plain',
      'X-Trace': 'ragbase',
      'X-Bad': 'line\nbreak',
    });
    expect(cleaned).toEqual({ 'X-Trace': 'ragbase' });
  });

  it('sends provider-native auth headers through request builders', () => {
    const anthropic = buildChatProtocolRequest({
      endpointType: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      providerKey: 'anthropic',
      modelName: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 128,
      stream: false,
      extraHeaders: { 'X-Api-Key': 'ignored', 'X-Trace': 'ragbase' },
    });
    expect(anthropic.url).toBe('https://api.anthropic.com/v1/messages');
    expect(anthropic.headers['x-api-key']).toBe('sk-ant');
    expect(anthropic.headers['anthropic-version']).toBe('2023-06-01');
    expect(anthropic.headers['X-Trace']).toBe('ragbase');
    expect(anthropic.headers).not.toHaveProperty('Authorization');

    const geminiList = buildModelListProtocolRequest({
      endpointType: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'AIza-test',
      providerKey: 'google',
    });
    expect(geminiList.url).toBe('https://generativelanguage.googleapis.com/v1beta/models');
    expect(geminiList.headers['x-goog-api-key']).toBe('AIza-test');
  });
});

describe('protocol adapter: request bodies', () => {
  const baseMessages = [
    { role: 'system' as const, content: '你是助手' },
    { role: 'user' as const, content: '你好' },
    { role: 'assistant' as const, content: '你好！' },
    { role: 'user' as const, content: '介绍 RAG' },
  ];

  it('builds OpenAI Chat body with stream options and teleai instance compatibility', () => {
    const stream = buildChatProtocolRequest({
      endpointType: 'openai-chat',
      baseUrl: 'https://api.teleai.example/v1',
      apiKey: 'k',
      providerKey: 'teleai-2',
      modelName: 'Xing4.1-Preview',
      messages: baseMessages,
      maxTokens: 64,
      stream: true,
      reasoningEffort: 'xhigh',
    });
    expect(stream.url).toBe('https://api.teleai.example/v1/chat/completions');
    expect(stream.body).toMatchObject({
      model: 'Xing4.1-Preview',
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 64,
      reasoning_effort: 'high',
    });
    expect(stream.body).not.toHaveProperty('max_tokens');
    expect(providerKeyBase('teleai-2')).toBe('teleai');

    const nonStream = buildChatProtocolRequest({
      endpointType: 'openai-chat',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'k',
      providerKey: 'custom',
      modelName: 'm',
      messages: baseMessages,
      maxTokens: 64,
      stream: false,
    });
    expect(nonStream.body.stream).toBe(false);
    expect(nonStream.body).not.toHaveProperty('stream_options');
    expect(nonStream.body.max_tokens).toBe(64);
  });

  it('builds OpenAI Responses body with input, max_output_tokens and reasoning effort', () => {
    const built = buildChatProtocolRequest({
      endpointType: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      providerKey: 'openai',
      modelName: 'gpt-5',
      messages: baseMessages,
      maxTokens: 256,
      stream: true,
      reasoningEffort: 'medium',
    });
    expect(built.url).toBe('https://api.openai.com/v1/responses');
    expect(built.headers['X-Api-Key']).toBe('sk-test');
    expect(built.body).toEqual({
      model: 'gpt-5',
      input: baseMessages,
      max_output_tokens: 256,
      stream: true,
      reasoning: { effort: 'medium' },
    });
    expect(built.body).not.toHaveProperty('messages');
    expect(built.body).not.toHaveProperty('stream_options');
  });

  it('builds Anthropic Messages body with system split and max_tokens', () => {
    const built = buildChatProtocolRequest({
      endpointType: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      providerKey: 'anthropic',
      modelName: 'claude-sonnet-4-5',
      messages: baseMessages,
      maxTokens: 512,
      stream: true,
      reasoningEffort: 'high',
    });
    expect(built.url).toBe('https://api.anthropic.com/v1/messages');
    expect(built.body).toEqual({
      model: 'claude-sonnet-4-5',
      max_tokens: 512,
      system: '你是助手',
      messages: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好！' },
        { role: 'user', content: '介绍 RAG' },
      ],
      stream: true,
    });
    expect(built.body).not.toHaveProperty('reasoning_effort');
  });

  it('builds Gemini generateContent body with model role mapping and systemInstruction', () => {
    const built = buildChatProtocolRequest({
      endpointType: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'AIza-test',
      providerKey: 'google',
      modelName: 'gemini-2.5-pro',
      messages: baseMessages,
      maxTokens: 256,
      stream: false,
    });
    expect(built.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
    );
    expect(built.headers['x-goog-api-key']).toBe('AIza-test');
    expect(built.body).toEqual({
      systemInstruction: { parts: [{ text: '你是助手' }] },
      contents: [
        { role: 'user', parts: [{ text: '你好' }] },
        { role: 'model', parts: [{ text: '你好！' }] },
        { role: 'user', parts: [{ text: '介绍 RAG' }] },
      ],
      generationConfig: { maxOutputTokens: 256 },
    });
    expect(built.body).not.toHaveProperty('stream');
  });

  it('probes embeddings through openai-chat endpoint with protocol auth headers', () => {
    const built = buildProbeProtocolRequest({
      endpointType: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      providerKey: 'openai',
      modelName: 'text-embedding-3-small',
      modelType: 'embedding',
      embeddingDimensions: 1024,
    });
    expect(built.url).toBe('https://api.openai.com/v1/embeddings');
    expect(built.headers['X-Api-Key']).toBe('sk-test');
    expect(built.body).toEqual({
      model: 'text-embedding-3-small',
      input: ['ping'],
      dimensions: 1024,
    });
  });

  it('recognizes only the four adapted chat protocols', () => {
    expect(isAdaptedChatProtocol('openai-chat')).toBe(true);
    expect(isAdaptedChatProtocol('openai-responses')).toBe(true);
    expect(isAdaptedChatProtocol('anthropic')).toBe(true);
    expect(isAdaptedChatProtocol('gemini')).toBe(true);
    expect(isAdaptedChatProtocol('image-gen')).toBe(false);
    expect(isAdaptedChatProtocol('image-edit')).toBe(false);
  });
});

describe('protocol adapter: response parsing', () => {
  it('parses OpenAI Chat responses', () => {
    const parsed = parseChatResponse('openai-chat', {
      choices: [{ message: { content: '回答', reasoning_content: '思考' } }],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        completion_tokens_details: { reasoning_tokens: 2 },
        prompt_tokens_details: { cached_tokens: 4 },
      },
    });
    expect(parsed).toEqual({
      content: '回答',
      reasoning: '思考',
      usage: { prompt_tokens: 10, completion_tokens: 5, reasoning_tokens: 2, cached_tokens: 4 },
    });
    expect(parseChatResponse('openai-chat', { choices: [] })).toBeNull();
  });

  it('parses OpenAI Responses output text, reasoning summary and usage', () => {
    const parsed = parseChatResponse('openai-responses', {
      status: 'completed',
      output: [
        { type: 'reasoning', summary: [{ type: 'summary_text', text: '先查资料' }] },
        {
          type: 'message',
          content: [{ type: 'output_text', text: '最终回答' }],
        },
      ],
      usage: {
        input_tokens: 20,
        output_tokens: 9,
        output_tokens_details: { reasoning_tokens: 3 },
        input_tokens_details: { cached_tokens: 6 },
      },
    });
    expect(parsed).toEqual({
      content: '最终回答',
      reasoning: '先查资料',
      usage: { prompt_tokens: 20, completion_tokens: 9, reasoning_tokens: 3, cached_tokens: 6 },
    });
    expect(parseChatResponse('openai-responses', { output: null })).toBeNull();
  });

  it('parses Anthropic content blocks, thinking and cache-aware usage', () => {
    const parsed = parseChatResponse('anthropic', {
      content: [
        { type: 'thinking', thinking: '推理片段' },
        { type: 'text', text: '你好' },
        { type: 'text', text: '世界' },
      ],
      usage: {
        input_tokens: 12,
        output_tokens: 7,
        cache_read_input_tokens: 30,
        cache_creation_input_tokens: 2,
      },
    });
    expect(parsed).toEqual({
      content: '你好世界',
      reasoning: '推理片段',
      usage: { prompt_tokens: 44, completion_tokens: 7, reasoning_tokens: 0, cached_tokens: 30 },
    });
    expect(parseChatResponse('anthropic', { content: 'nope' })).toBeNull();
  });

  it('parses Gemini candidates with thought parts and usageMetadata', () => {
    const parsed = parseChatResponse('gemini', {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: '思考中', thought: true }, { text: '答案' }],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 8,
        candidatesTokenCount: 5,
        thoughtsTokenCount: 4,
        cachedContentTokenCount: 2,
      },
    });
    expect(parsed).toEqual({
      content: '答案',
      reasoning: '思考中',
      usage: { prompt_tokens: 8, completion_tokens: 9, reasoning_tokens: 4, cached_tokens: 2 },
    });
    expect(parseChatResponse('gemini', { candidates: 'x' })).toBeNull();
  });
});

describe('protocol adapter: stream events', () => {
  it('parses OpenAI Responses stream deltas and completion', () => {
    expect(
      parseStreamEventPayload('openai-responses', {
        type: 'response.output_text.delta',
        delta: '片段',
      }),
    ).toEqual({ content: '片段' });
    expect(
      parseStreamEventPayload('openai-responses', {
        type: 'response.reasoning_summary_text.delta',
        delta: '想',
      }),
    ).toEqual({ reasoning: '想' });
    expect(
      parseStreamEventPayload('openai-responses', {
        type: 'response.completed',
        response: { usage: { input_tokens: 3, output_tokens: 4 } },
      }),
    ).toEqual({
      usage: { prompt_tokens: 3, completion_tokens: 4, reasoning_tokens: 0, cached_tokens: null },
      done: true,
    });
    expect(
      parseStreamEventPayload('openai-responses', {
        type: 'response.failed',
        response: { error: { message: 'bad request' } },
      }),
    ).toEqual({ error: 'bad request' });
  });

  it('parses Anthropic stream events across message lifecycle', () => {
    expect(
      parseStreamEventPayload('anthropic', {
        type: 'message_start',
        message: { usage: { input_tokens: 9, cache_read_input_tokens: 1 } },
      }),
    ).toEqual({
      usage: { prompt_tokens: 10, completion_tokens: 0, reasoning_tokens: 0, cached_tokens: 1 },
    });
    expect(
      parseStreamEventPayload('anthropic', {
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: '想' },
      }),
    ).toEqual({ reasoning: '想' });
    expect(
      parseStreamEventPayload('anthropic', {
        type: 'content_block_delta',
        delta: { type: 'text_delta', text: '答' },
      }),
    ).toEqual({ content: '答' });
    expect(
      parseStreamEventPayload('anthropic', {
        type: 'message_delta',
        usage: { output_tokens: 6 },
      }),
    ).toEqual({
      usage: { prompt_tokens: 0, completion_tokens: 6, reasoning_tokens: 0, cached_tokens: null },
    });
    expect(parseStreamEventPayload('anthropic', { type: 'message_stop' })).toEqual({ done: true });
    expect(
      parseStreamEventPayload('anthropic', {
        type: 'error',
        error: { message: 'overloaded' },
      }),
    ).toEqual({ error: 'overloaded' });
  });

  it('parses Gemini stream chunks including thought parts and blocked feedback', () => {
    expect(
      parseStreamEventPayload('gemini', {
        candidates: [{ content: { parts: [{ text: '想', thought: true }, { text: '答' }] } }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, thoughtsTokenCount: 1 },
      }),
    ).toEqual({
      content: '答',
      reasoning: '想',
      usage: { prompt_tokens: 2, completion_tokens: 4, reasoning_tokens: 1, cached_tokens: null },
    });
    expect(
      parseStreamEventPayload('gemini', { promptFeedback: { blockReason: 'SAFETY' } }),
    ).toEqual({ error: '请求被模型安全策略拦截（SAFETY）' });
  });

  it('parses OpenAI Chat delta errors', () => {
    expect(
      parseStreamEventPayload('openai-chat', { error: { message: 'quota exceeded' } }),
    ).toEqual({ error: 'quota exceeded' });
    expect(
      parseStreamEventPayload('openai-chat', {
        choices: [{ delta: { reasoning_content: '思', content: '答' } }],
      }),
    ).toEqual({ reasoning: '思', content: '答' });
  });
});

describe('protocol adapter: model lists and filtering', () => {
  it('parses anthropic, gemini and openai-style model lists', () => {
    expect(
      parseModelListPayload('anthropic', {
        data: [{ id: 'claude-sonnet-4-5' }, { id: ' claude-haiku-4-5 ' }],
      }),
    ).toEqual(['claude-sonnet-4-5', 'claude-haiku-4-5']);
    expect(
      parseModelListPayload('gemini', {
        models: [{ name: 'models/gemini-2.5-pro' }, { name: 'gemini-2.5-flash' }],
      }),
    ).toEqual(['gemini-2.5-pro', 'gemini-2.5-flash']);
    expect(parseModelListPayload('openai-chat', { data: [{ id: 'gpt-4o' }] })).toEqual(['gpt-4o']);
    expect(parseModelListPayload('openai-chat', [{ id: 'deepseek-chat' }])).toEqual([
      'deepseek-chat',
    ]);
    expect(parseModelListPayload('anthropic', { models: [] })).toBeNull();
  });

  it('filters OpenAI preset and Gemini lists but leaves custom providers unfiltered', () => {
    const ids = ['gpt-4o', 'gpt-4o-mini-tts', 'whisper-1', 'sora-2', 'text-embedding-3-small'];
    expect(filterModelIdsForProvider('openai-chat', 'openai', ids)).toEqual([
      'gpt-4o',
      'text-embedding-3-small',
    ]);
    expect(filterModelIdsForProvider('openai-chat', 'openai-2', ids)).toEqual([
      'gpt-4o',
      'text-embedding-3-small',
    ]);
    // 自定义服务商（openai 兼容中转）不套用 OpenAI 预设过滤，保留上游返回的全部模型。
    expect(filterModelIdsForProvider('openai-chat', 'custom', ids)).toEqual(ids);
    expect(filterModelIdsForProvider('openai-chat', 'custom-2', ids)).toEqual(ids);
    expect(filterModelIdsForProvider('openai-responses', 'openai', ids)).toEqual([
      'gpt-4o',
      'text-embedding-3-small',
    ]);
    // Responses 协议 + 自定义服务商不过滤
    expect(filterModelIdsForProvider('openai-responses', 'custom', ids)).toEqual(ids);

    const geminiIds = ['gemini-2.5-pro', 'gemini-2.5-flash-tts', 'gemma-3'];
    expect(filterModelIdsForProvider('gemini', 'google', geminiIds)).toEqual([
      'gemini-2.5-pro',
      'gemma-3',
    ]);
    expect(EXCLUDED_OPENAI_MODEL_KEYWORDS).toContain('whisper');
    expect(EXCLUDED_GEMINI_MODEL_KEYWORDS).toEqual(['tts']);
  });
});
