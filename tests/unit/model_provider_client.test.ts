import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { listProviderModels, testProviderConnection } from '@/lib/model/provider_client';

const API_KEY = 'synthetic-provider-key-123456';

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
  hits: () => number;
}

const servers: TestServer[] = [];

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function startServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => Promise<void> | void,
): Promise<TestServer> {
  let hitCount = 0;
  const server = createServer((req, res) => {
    hitCount += 1;
    readBody(req)
      .then((body) => handler(req, res, body))
      .catch(() => {
        if (!res.headersSent) {
          res.statusCode = 500;
        }
        if (!res.writableEnded) {
          res.end();
        }
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const handle: TestServer = {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    hits: () => hitCount,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
  servers.push(handle);
  return handle;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    await server?.close();
  }
});

describe('model provider connection probe', () => {
  it('probes an AMD-compatible chat endpoint with Bearer auth and max_tokens', async () => {
    let observed: { path?: string; auth?: string; body?: Record<string, unknown> } = {};
    const server = await startServer(async (req, res, body) => {
      observed = {
        path: req.url,
        auth: req.headers.authorization,
        body: JSON.parse(body) as Record<string, unknown>,
      };
      sendJson(res, 200, { choices: [{ message: { role: 'assistant', content: 'OK' } }] });
    });

    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'DeepSeek-V4.1-Flash',
      modelType: 'chat',
      providerKey: 'amd',
    });

    expect(result.ok).toBe(true);
    expect(result.error_code).toBeNull();
    expect(result.message).toBe('连接成功');
    expect(Number.isInteger(result.latency_ms)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(API_KEY);
    expect(observed.path).toBe('/v1/chat/completions');
    expect(observed.auth).toBe(`Bearer ${API_KEY}`);
    expect(observed.body).toMatchObject({
      model: 'DeepSeek-V4.1-Flash',
      stream: false,
      max_tokens: 16,
      messages: [{ role: 'user', content: 'ping' }],
    });
    expect(observed.body).not.toHaveProperty('max_completion_tokens');
  });

  it('uses max_completion_tokens for teleai chat compatibility', async () => {
    let requestBody: Record<string, unknown> = {};
    const server = await startServer(async (_req, res, body) => {
      requestBody = JSON.parse(body) as Record<string, unknown>;
      sendJson(res, 200, { choices: [{ message: { content: null, reasoning_content: 'ok' } }] });
    });

    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'Xing4.1-Preview',
      modelType: 'chat',
      providerKey: 'teleai',
    });

    expect(result.ok).toBe(true);
    expect(requestBody.max_completion_tokens).toBe(16);
    expect(requestBody).not.toHaveProperty('max_tokens');
  });

  it('requests explicit 2048 dimensions and validates the embedding vector', async () => {
    let requestBody: Record<string, unknown> = {};
    const server = await startServer(async (req, res, body) => {
      expect(req.url).toBe('/v1/embeddings');
      requestBody = JSON.parse(body) as Record<string, unknown>;
      sendJson(res, 200, {
        data: [{ embedding: Array.from({ length: 2048 }, (_, index) => index / 2048) }],
      });
    });

    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'Qwen3-Embedding-8B',
      modelType: 'embedding',
      providerKey: 'amd',
    });

    expect(result.ok).toBe(true);
    expect(requestBody).toMatchObject({
      model: 'Qwen3-Embedding-8B',
      input: ['ping'],
      dimensions: 2048,
    });
  });

  it('probes a rerank model through POST /rerank and validates results', async () => {
    let observed: { path?: string; body?: Record<string, unknown> } = {};
    const server = await startServer(async (req, res, body) => {
      observed = { path: req.url, body: JSON.parse(body) as Record<string, unknown> };
      sendJson(res, 200, { results: [{ index: 0, relevance_score: 0.93 }] });
    });

    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'BAAI/bge-reranker-v2-m3',
      modelType: 'rerank',
    });

    expect(result.ok).toBe(true);
    expect(result.error_code).toBeNull();
    expect(observed.path).toBe('/v1/rerank');
    expect(observed.body).toEqual({
      model: 'BAAI/bge-reranker-v2-m3',
      query: 'ping',
      documents: ['ping'],
      top_n: 1,
    });
  });

  it('rejects an invalid rerank payload without echoing the response body', async () => {
    const server = await startServer(async (_req, res) => {
      sendJson(res, 200, { results: [{ index: 'bad', relevance_score: 'high' }] });
    });

    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'rerank-model',
      modelType: 'rerank',
    });

    expect(result.ok).toBe(false);
    expect(result.error_code).toBe('MODEL_UNAVAILABLE');
    expect(result.message).toContain('无效的 Rerank 响应');
  });

  it('maps upstream statuses and invalid payloads without echoing response bodies or keys', async () => {
    const cases: Array<{
      status: number;
      payload: unknown;
      code: string;
      messageContains: string;
      modelType: 'chat' | 'embedding';
    }> = [
      {
        status: 401,
        payload: { error: { message: `invalid key ${API_KEY}` } },
        code: 'MODEL_CONFIG_INVALID',
        messageContains: 'HTTP 401',
        modelType: 'chat',
      },
      {
        status: 429,
        payload: { error: 'rate limited' },
        code: 'MODEL_UNAVAILABLE',
        messageContains: '429',
        modelType: 'chat',
      },
      {
        status: 503,
        payload: { error: 'overloaded' },
        code: 'MODEL_UNAVAILABLE',
        messageContains: 'HTTP 503',
        modelType: 'chat',
      },
      {
        status: 200,
        payload: { choices: [] },
        code: 'MODEL_UNAVAILABLE',
        messageContains: '无效的对话响应',
        modelType: 'chat',
      },
      {
        status: 200,
        payload: { data: [{ embedding: Array.from({ length: 1024 }, () => 0.1) }] },
        code: 'MODEL_CONFIG_INVALID',
        messageContains: '2048',
        modelType: 'embedding',
      },
      {
        status: 200,
        payload: { data: [{ embedding: Array.from({ length: 2048 }, () => 'x') }] },
        code: 'MODEL_UNAVAILABLE',
        messageContains: '无效的 Embedding 数值',
        modelType: 'embedding',
      },
    ];

    for (const testCase of cases) {
      const server = await startServer((_req, res) => {
        sendJson(res, testCase.status, testCase.payload);
      });
      const result = await testProviderConnection({
        baseUrl: server.baseUrl,
        apiKey: API_KEY,
        modelName: 'synthetic-model',
        modelType: testCase.modelType,
      });
      expect(result.ok).toBe(false);
      expect(result.error_code).toBe(testCase.code);
      expect(result.message).toContain(testCase.messageContains);
      expect(result.message).not.toContain(API_KEY);
      expect(JSON.stringify(result)).not.toContain(API_KEY);
    }
  });

  it('rejects redirects, unparseable JSON, oversized bodies and wrong API routes', async () => {
    const redirectServer = await startServer((_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', 'https://example.invalid/redirected');
      res.end();
    });
    const redirect = await testProviderConnection({
      baseUrl: redirectServer.baseUrl,
      apiKey: API_KEY,
      modelName: 'synthetic-model',
      modelType: 'chat',
    });
    expect(redirect.ok).toBe(false);
    expect(redirect.error_code).toBe('MODEL_CONFIG_INVALID');
    expect(redirect.message).toContain('重定向');
    expect(redirectServer.hits()).toBe(1);

    const invalidJsonServer = await startServer((_req, res) => {
      res.statusCode = 200;
      res.end('<html>not json</html>');
    });
    const invalidJson = await testProviderConnection({
      baseUrl: invalidJsonServer.baseUrl,
      apiKey: API_KEY,
      modelName: 'synthetic-model',
      modelType: 'chat',
    });
    expect(invalidJson.ok).toBe(false);
    expect(invalidJson.error_code).toBe('MODEL_UNAVAILABLE');
    expect(invalidJson.message).toContain('无法解析');

    const oversizedServer = await startServer((_req, res) => {
      res.statusCode = 200;
      res.end('x'.repeat(1024 * 1024 + 100));
    });
    const oversized = await testProviderConnection({
      baseUrl: oversizedServer.baseUrl,
      apiKey: API_KEY,
      modelName: 'synthetic-model',
      modelType: 'chat',
    });
    expect(oversized.ok).toBe(false);
    expect(oversized.error_code).toBe('MODEL_UNAVAILABLE');
    expect(oversized.message).toContain('响应过大');
  });

  it('maps network failures, timeout and caller cancellation to safe results', async () => {
    const network = await testProviderConnection({
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: API_KEY,
      modelName: 'synthetic-model',
      modelType: 'chat',
      timeoutMs: 500,
    });
    expect(network.ok).toBe(false);
    expect(network.error_code).toBe('MODEL_UNAVAILABLE');
    expect(network.message).toContain('无法连接');
    expect(JSON.stringify(network)).not.toContain(API_KEY);

    const slowServer = await startServer(async (_req, res) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (!res.destroyed) {
        sendJson(res, 200, { choices: [{ message: { content: 'late' } }] });
      }
    });
    const timeout = await testProviderConnection({
      baseUrl: slowServer.baseUrl,
      apiKey: API_KEY,
      modelName: 'synthetic-model',
      modelType: 'chat',
      timeoutMs: 50,
    });
    expect(timeout.ok).toBe(false);
    expect(timeout.error_code).toBe('MODEL_UNAVAILABLE');
    expect(timeout.message).toContain('超时');

    let startedResolve: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });
    let releaseGate: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const abortServer = await startServer(async (_req, res) => {
      startedResolve?.();
      await gate;
      if (!res.destroyed) {
        sendJson(res, 200, { choices: [{ message: { content: 'late' } }] });
      }
    });
    const controller = new AbortController();
    const pending = testProviderConnection({
      baseUrl: abortServer.baseUrl,
      apiKey: API_KEY,
      modelName: 'synthetic-model',
      modelType: 'chat',
      timeoutMs: 5000,
      signal: controller.signal,
    });
    await started;
    controller.abort();
    const cancelled = await pending;
    releaseGate?.();
    expect(cancelled.ok).toBe(false);
    expect(cancelled.error_code).toBe('MODEL_UNAVAILABLE');
    expect(cancelled.message).toContain('取消');
  });

  it('lists provider model ids through GET /models with auth headers', async () => {
    const server = await startServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${API_KEY}`) {
        res.statusCode = 401;
        res.end('{}');
        return;
      }
      if (req.headers['x-trace'] !== 'ragbase') {
        res.statusCode = 403;
        res.end('{}');
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          data: [{ id: 'gpt-4o-mini' }, { id: 'text-embedding-3-small' }],
        }),
      );
    });
    const outcome = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'live',
      timeoutMs: 5000,
      extraHeaders: { 'X-Trace': 'ragbase' },
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.model_ids).toEqual(['gpt-4o-mini', 'text-embedding-3-small']);
  });

  it('rejects malformed or failing provider model lists', async () => {
    const server = await startServer(async (_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: 'nope' }));
    });
    const outcome = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'live',
      timeoutMs: 5000,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error_code).toBe('MODEL_UNAVAILABLE');
    expect(outcome.message).toContain('模型列表');
  });
});
