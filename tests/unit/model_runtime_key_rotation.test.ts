import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import {
  completeTextWithModel,
  describeImageWithModel,
  embedTextsWithModel,
  streamChat,
} from '@/lib/model/gateway';
import type { ResolvedModelConfig } from '@/lib/model/service';
import { startTestChatServer, type TestChatServer } from '../support/chat_server';

const mocks = vi.hoisted(() => ({
  recordUsageEvent: vi.fn(),
}));

vi.mock('@/lib/usage/record', () => ({
  recordUsageEvent: (...args: unknown[]) => mocks.recordUsageEvent(...args),
}));

vi.mock('@/lib/config/server', () => ({
  getServerConfig: () => ({ rag: { embeddingBatchSize: 16 } }),
}));

let chatServer: TestChatServer;
let jsonServer: JsonServer;

interface JsonRequest {
  path: string;
  authorization: string | null;
  body: Record<string, unknown>;
}

interface JsonResponsePlan {
  status?: number;
  json?: unknown;
}

type JsonHandler = (input: { request: JsonRequest; index: number }) => JsonResponsePlan;

interface JsonServer {
  baseUrl: string;
  requests: JsonRequest[];
  setHandler(handler: JsonHandler): void;
  reset(): void;
  close(): Promise<void>;
}

async function startJsonServer(): Promise<JsonServer> {
  const requests: JsonRequest[] = [];
  let handler: JsonHandler = () => ({ status: 200, json: {} });
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      } catch {
        body = {};
      }
      const request: JsonRequest = {
        path: req.url ?? '',
        authorization: req.headers.authorization ?? null,
        body,
      };
      const index = requests.length;
      requests.push(request);
      const plan = handler({ request, index });
      res.writeHead(plan.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(plan.json ?? { error: { message: 'synthetic upstream failure' } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    setHandler(next: JsonHandler) {
      handler = next;
    },
    reset() {
      requests.length = 0;
      handler = () => ({ status: 200, json: {} });
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function modelConfig(
  modelType: ResolvedModelConfig['model_type'],
  apiKeys: string[],
): ResolvedModelConfig {
  return {
    model_id: `model-${modelType}`,
    model_name: `synthetic-${modelType}`,
    model_type: modelType,
    embedding_dimension: modelType === 'embedding' ? 4 : null,
    embedding_dimensions_supported: modelType === 'embedding' ? false : null,
    capabilities: {},
    service_id: `svc-${modelType}`,
    provider_key: 'openai',
    display_name: 'Synthetic Provider',
    base_url: modelType === 'chat' ? chatServer.baseUrl : jsonServer.baseUrl,
    api_key: apiKeys[0] as string,
    api_keys: apiKeys,
    endpoint_id: `ep-${modelType}`,
    endpoint_type: 'openai-chat',
    request_timeout_seconds: null,
    stream_enabled: true,
    custom_headers: {},
  };
}

async function collectEvents(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of iterable) {
    events.push(event);
  }
  return events;
}

beforeAll(async () => {
  chatServer = await startTestChatServer();
  jsonServer = await startJsonServer();
});

afterAll(async () => {
  await chatServer?.close();
  await jsonServer?.close();
});

beforeEach(() => {
  chatServer.reset();
  jsonServer.reset();
});

afterEach(() => {
  mocks.recordUsageEvent.mockReset();
});

describe('streamChat enabled-key rotation', () => {
  it('rotates to the next enabled key on 401 and succeeds before any byte is emitted', async () => {
    chatServer.setHandler(({ requestIndex }) => {
      const auth = chatServer.requests[requestIndex]?.authorization;
      return auth === 'Bearer sk-primary' ? { status: 401 } : { deltas: ['第二把'] };
    });
    const events = [];
    for await (const event of streamChat(modelConfig('chat', ['sk-primary', 'sk-backup']), [
      { role: 'user', content: '你好' },
    ])) {
      events.push(event);
    }
    expect(events.filter((event) => event.type === 'content')).toEqual([
      { type: 'content', delta: '第二把' },
    ]);
    expect(chatServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
  });

  it('rotates on 429 before the first byte', async () => {
    chatServer.setHandler(({ requestIndex }) => {
      const auth = chatServer.requests[requestIndex]?.authorization;
      return auth === 'Bearer sk-primary' ? { status: 429 } : { deltas: ['限流后切换'] };
    });
    const events = [];
    for await (const event of streamChat(modelConfig('chat', ['sk-primary', 'sk-backup']), [
      { role: 'user', content: '你好' },
    ])) {
      events.push(event);
    }
    expect(events.filter((event) => event.type === 'content')).toEqual([
      { type: 'content', delta: '限流后切换' },
    ]);
    // 429 在同把密钥上先做一次传输层重试，随后才轮到下一把启用密钥。
    expect(chatServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
  });

  it('returns the original error when every enabled key fails with 401', async () => {
    chatServer.setHandler(() => ({ status: 401 }));
    const caught = await collectEvents(
      streamChat(modelConfig('chat', ['sk-primary', 'sk-backup']), [
        { role: 'user', content: '你好' },
      ]),
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe('MODEL_CONFIG_INVALID');
    expect((caught as AppError).details).toMatchObject({ upstream_status: 401 });
    expect((caught as AppError).message).toContain('HTTP 401');
    expect(chatServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
  });

  it('does not rotate on a non-key 5xx failure', async () => {
    chatServer.setHandler(() => ({ status: 500 }));
    await expect(
      collectEvents(
        streamChat(modelConfig('chat', ['sk-primary', 'sk-backup']), [
          { role: 'user', content: '你好' },
        ]),
      ),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    expect(new Set(chatServer.requests.map((request) => request.authorization))).toEqual(
      new Set(['Bearer sk-primary']),
    );
  });

  it('does not rotate once the first content chunk has been emitted', async () => {
    chatServer.setHandler(({ requestIndex }) => {
      const auth = chatServer.requests[requestIndex]?.authorization;
      if (auth === 'Bearer sk-primary') {
        return { deltas: ['前半段'], failAfterDeltas: 1 };
      }
      return { deltas: ['不应出现'] };
    });
    const deltas: string[] = [];
    let caught: unknown;
    try {
      for await (const event of streamChat(modelConfig('chat', ['sk-primary', 'sk-backup']), [
        { role: 'user', content: '你好' },
      ])) {
        if (event.type === 'content') deltas.push(event.delta);
      }
    } catch (error) {
      caught = error;
    }
    expect(deltas).toEqual(['前半段']);
    expect(caught).toBeInstanceOf(AppError);
    expect(chatServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
    ]);
  });

  it('aggregates completeTextWithModel across a key rotation', async () => {
    chatServer.setHandler(({ requestIndex }) => {
      const auth = chatServer.requests[requestIndex]?.authorization;
      return auth === 'Bearer sk-primary' ? { status: 401 } : { deltas: ['汇总', '结果'] };
    });
    const text = await completeTextWithModel(
      'user-1',
      modelConfig('chat', ['sk-primary', 'sk-backup']),
      [{ role: 'user', content: '总结' }],
    );
    expect(text).toBe('汇总结果');
    expect(chatServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
    expect(mocks.recordUsageEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'chat', status: 'success' }),
    );
  });
});

describe('embedding and image-understanding key rotation', () => {
  it('rotates embedding requests on 401 and keeps the vector result', async () => {
    jsonServer.setHandler(({ request }) =>
      request.authorization === 'Bearer sk-primary'
        ? { status: 401 }
        : {
            status: 200,
            json: {
              data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }],
              usage: { prompt_tokens: 2, total_tokens: 2 },
            },
          },
    );
    const vectors = await embedTextsWithModel(
      'user-1',
      modelConfig('embedding', ['sk-primary', 'sk-backup']),
      ['hello'],
    );
    expect(vectors).toEqual([[0.1, 0.2, 0.3, 0.4]]);
    expect(jsonServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
  });

  it('returns the original embedding error when every key fails with 401', async () => {
    jsonServer.setHandler(() => ({ status: 401 }));
    let caught: unknown;
    try {
      await embedTextsWithModel('user-1', modelConfig('embedding', ['sk-primary', 'sk-backup']), [
        'hello',
      ]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).details).toMatchObject({ upstream_status: 401 });
    expect((caught as AppError).message).toContain('HTTP 401');
    expect(jsonServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
  });

  it('rotates image-understanding calls on 429 and returns the description', async () => {
    jsonServer.setHandler(({ request }) =>
      request.authorization === 'Bearer sk-primary'
        ? { status: 429 }
        : { status: 200, json: { choices: [{ message: { content: '一只猫' } }] } },
    );
    const description = await describeImageWithModel(
      'user-1',
      modelConfig('image', ['sk-primary', 'sk-backup']),
      { base64: 'aGVsbG8=', mimeType: 'image/png', prompt: '描述图片' },
    );
    expect(description).toBe('一只猫');
    expect(jsonServer.requests.map((request) => request.authorization)).toEqual([
      'Bearer sk-primary',
      'Bearer sk-backup',
    ]);
  });
});
