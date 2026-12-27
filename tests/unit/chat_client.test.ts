import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { streamChatCompletion, type ChatStreamEvent } from '@/lib/model/chat_client';
import { AppError } from '@/lib/errors/app_error';
import { startTestChatServer, type TestChatServer } from '../support/chat_server';

let server: TestChatServer;

async function collect(
  target: Parameters<typeof streamChatCompletion>[0],
): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of streamChatCompletion(target, [{ role: 'user', content: 'hi' }])) {
    events.push(event);
  }
  return events;
}

beforeAll(async () => {
  server = await startTestChatServer();
});

afterAll(async () => {
  await server?.close();
});

beforeEach(() => {
  server.reset();
});

describe('streaming chat client', () => {
  it('parses real SSE content, reasoning and usage while sending provider-specific body fields', async () => {
    server.setHandler(({ body }) => ({
      reasoning: ['先思考'],
      deltas: ['你', '好'],
      usage: { prompt_tokens: 11, completion_tokens: 2, reasoning_tokens: 3 },
      ...(String(body.model) === 'teleai-model' ? {} : {}),
    }));
    const events = await collect({
      baseUrl: server.baseUrl,
      apiKey: 'synthetic-key',
      modelName: 'teleai-model',
      providerKey: 'teleai',
    });
    expect(events).toEqual([
      { type: 'reasoning', delta: '先思考' },
      { type: 'content', delta: '你' },
      { type: 'content', delta: '好' },
      {
        type: 'usage',
        // 上游没给缓存计量时显式置 null，不能当成 0 命中。
        usage: {
          prompt_tokens: 11,
          completion_tokens: 2,
          reasoning_tokens: 3,
          cached_tokens: null,
        },
      },
    ]);
    const request = server.requests[0];
    expect(request?.path).toBe('/v1/chat/completions');
    expect(request?.authorization).toBe('Bearer synthetic-key');
    expect(request?.body).toMatchObject({
      model: 'teleai-model',
      stream: true,
      max_completion_tokens: 2000,
      stream_options: { include_usage: true },
    });
    expect(request?.body).not.toHaveProperty('max_tokens');
  });

  it('maps upstream 401 to non-retryable config error and 429 to retryable unavailable', async () => {
    server.setHandler(() => ({ status: 401 }));
    await expect(
      collect({
        baseUrl: server.baseUrl,
        apiKey: 'key',
        modelName: 'm',
        providerKey: 'amd',
      }),
    ).rejects.toMatchObject({
      code: 'MODEL_CONFIG_INVALID',
      details: { retryable: false },
    });

    server.setHandler(() => ({ status: 429 }));
    await expect(
      collect({
        baseUrl: server.baseUrl,
        apiKey: 'key',
        modelName: 'm',
        providerKey: 'amd',
      }),
    ).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: true },
    });
  });

  it('forwards reasoning_effort only when a level is chosen', async () => {
    server.setHandler(() => ({ deltas: ['好'] }));
    await collect({
      baseUrl: server.baseUrl,
      apiKey: 'key',
      modelName: 'm',
      providerKey: 'amd',
      reasoningEffort: 'medium',
    });
    expect(server.requests[0]?.body).toMatchObject({ reasoning_effort: 'medium' });

    // 极高 / 最高 在 OpenAI 兼容通道上收敛为 high，而不是发一个上游不认的值
    server.reset();
    server.setHandler(() => ({ deltas: ['好'] }));
    await collect({
      baseUrl: server.baseUrl,
      apiKey: 'key',
      modelName: 'm',
      providerKey: 'amd',
      reasoningEffort: 'xhigh',
    });
    expect(server.requests[0]?.body).toMatchObject({ reasoning_effort: 'high' });

    server.reset();
    server.setHandler(() => ({ deltas: ['好'] }));
    await collect({
      baseUrl: server.baseUrl,
      apiKey: 'key',
      modelName: 'm',
      providerKey: 'amd',
    });
    expect(server.requests[0]?.body).not.toHaveProperty('reasoning_effort');
  });

  it('drops reasoning_effort and retries once when the provider rejects the field', async () => {
    server.setHandler(({ body }) =>
      body.reasoning_effort === undefined ? { deltas: ['回答'] } : { status: 400 },
    );
    const events = await collect({
      baseUrl: server.baseUrl,
      apiKey: 'key',
      modelName: 'm',
      providerKey: 'amd',
      reasoningEffort: 'high',
    });
    expect(events).toContainEqual({ type: 'content', delta: '回答' });
    expect(server.requests.map((request) => request.body.reasoning_effort)).toEqual([
      'high',
      undefined,
    ]);
  });

  it('aborts when the first chunk exceeds the configured timeout', async () => {
    server.setHandler(() => ({ delayBeforeFirstMs: 400, deltas: ['迟到'] }));
    const error = await collect({
      baseUrl: server.baseUrl,
      apiKey: 'key',
      modelName: 'm',
      providerKey: 'amd',
      firstChunkTimeoutMs: 60,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: true },
    });
  });

  it('reports caller cancellation distinctly after streaming starts', async () => {
    server.setHandler(() => ({ deltas: ['第一段', '第二段', '第三段'], delayBetweenMs: 200 }));
    const controller = new AbortController();
    const iterator = streamChatCompletion(
      {
        baseUrl: server.baseUrl,
        apiKey: 'key',
        modelName: 'm',
        providerKey: 'amd',
        signal: controller.signal,
      },
      [{ role: 'user', content: 'hi' }],
    )[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value).toEqual({ type: 'content', delta: '第一段' });
    controller.abort();
    const error = await iterator.next().catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: false, cancelled: true },
    });
  });
});
