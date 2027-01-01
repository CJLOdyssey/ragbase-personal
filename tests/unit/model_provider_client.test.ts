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
  it('probes Anthropic Messages with x-api-key, anthropic-version and /v1/messages', async () => {
    let observed: {
      path?: string;
      method?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
    } = {};
    const server = await startServer(async (req, res, body) => {
      observed = {
        path: req.url,
        method: req.method,
        headers: req.headers,
        body: JSON.parse(body) as Record<string, unknown>,
      };
      sendJson(res, 200, { content: [{ type: 'text', text: 'OK' }] });
    });
    const origin = server.baseUrl.replace(/\/v1$/, '');
    const result = await testProviderConnection({
      baseUrl: origin,
      apiKey: API_KEY,
      modelName: 'claude-sonnet-4-5',
      modelType: 'chat',
      providerKey: 'anthropic',
      endpointType: 'anthropic',
      extraHeaders: { 'x-api-key': 'should-not-override' },
    });
    expect(result.ok).toBe(true);
    expect(observed.method).toBe('POST');
    expect(observed.path).toBe('/v1/messages');
    expect(observed.headers?.['x-api-key']).toBe(API_KEY);
    expect(observed.headers?.['anthropic-version']).toBe('2023-06-01');
    expect(observed.headers?.authorization).toBeUndefined();
    expect(observed.body).toEqual({
      model: 'claude-sonnet-4-5',
      max_tokens: 16,
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
    });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it('probes OpenAI Responses with /v1/responses and X-Api-Key', async () => {
    let observed: {
      path?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
    } = {};
    const server = await startServer(async (req, res, body) => {
      observed = {
        path: req.url,
        headers: req.headers,
        body: JSON.parse(body) as Record<string, unknown>,
      };
      sendJson(res, 200, { status: 'completed', output: [] });
    });
    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'gpt-5',
      modelType: 'chat',
      providerKey: 'openai',
      endpointType: 'openai-responses',
    });
    expect(result.ok).toBe(true);
    expect(observed.path).toBe('/v1/responses');
    expect(observed.headers?.authorization).toBe(`Bearer ${API_KEY}`);
    expect(observed.headers?.['x-api-key']).toBe(API_KEY);
    expect(observed.body).toMatchObject({
      model: 'gpt-5',
      max_output_tokens: 16,
      stream: false,
      input: [{ role: 'user', content: 'ping' }],
    });
    expect(observed.body).not.toHaveProperty('messages');
    expect(observed.body).not.toHaveProperty('stream_options');
  });

  it('probes Gemini with x-goog-api-key and v1beta generateContent path', async () => {
    let observed: {
      path?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
    } = {};
    const server = await startServer(async (req, res, body) => {
      observed = {
        path: req.url,
        headers: req.headers,
        body: JSON.parse(body) as Record<string, unknown>,
      };
      sendJson(res, 200, { candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    });
    const origin = server.baseUrl.replace(/\/v1$/, '');
    const result = await testProviderConnection({
      baseUrl: origin,
      apiKey: API_KEY,
      modelName: 'gemini-2.5-pro',
      modelType: 'chat',
      providerKey: 'google',
      endpointType: 'gemini',
    });
    expect(result.ok).toBe(true);
    expect(observed.path).toBe('/v1beta/models/gemini-2.5-pro:generateContent');
    expect(observed.headers?.['x-goog-api-key']).toBe(API_KEY);
    expect(observed.headers?.authorization).toBeUndefined();
    expect(observed.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      generationConfig: { maxOutputTokens: 16 },
    });
  });

  it('rejects an unsupported endpoint type without sending any request', async () => {
    let hits = 0;
    const server = await startServer((_req, res) => {
      hits += 1;
      sendJson(res, 200, {});
    });
    const result = await testProviderConnection({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      modelName: 'img-model',
      modelType: 'chat',
      endpointType: 'image-gen',
    });
    expect(result.ok).toBe(false);
    expect(result.error_code).toBe('MODEL_CONFIG_INVALID');
    expect(result.message).toContain('图像生成 端点暂未接入协议适配');
    expect(hits).toBe(0);
  });

  it('lists models with Anthropic GET /v1/models?limit=1000 and native auth headers', async () => {
    let observed: { path?: string; headers?: Record<string, string | string[] | undefined> } = {};
    const server = await startServer(async (req, res) => {
      observed = { path: req.url, headers: req.headers };
      sendJson(res, 200, { data: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-haiku-4-5' }] });
    });
    const origin = server.baseUrl.replace(/\/v1$/, '');
    const outcome = await listProviderModels({
      baseUrl: origin,
      apiKey: API_KEY,
      providerKey: 'anthropic',
      endpointType: 'anthropic',
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.model_ids).toEqual(['claude-sonnet-4-5', 'claude-haiku-4-5']);
    expect(observed.path).toBe('/v1/models?limit=1000');
    expect(observed.headers?.['x-api-key']).toBe(API_KEY);
    expect(observed.headers?.['anthropic-version']).toBe('2023-06-01');
    expect(observed.headers?.authorization).toBeUndefined();
  });

  it('lists Gemini models across pages, strips models/ prefix and filters tts', async () => {
    const requests: Array<{ url?: string; key?: string | string[]; auth?: string | string[] }> = [];
    const server = await startServer(async (req, res) => {
      requests.push({
        url: req.url,
        key: req.headers['x-goog-api-key'],
        auth: req.headers.authorization,
      });
      if (req.url === '/v1beta/models') {
        sendJson(res, 200, {
          models: [{ name: 'models/gemini-2.5-pro' }, { name: 'models/gemini-2.5-flash-tts' }],
          nextPageToken: 'page-2',
        });
        return;
      }
      sendJson(res, 200, { models: [{ name: 'models/gemini-2.5-flash' }] });
    });
    const outcome = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'google',
      endpointType: 'gemini',
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.model_ids).toEqual(['gemini-2.5-pro', 'gemini-2.5-flash']);
    expect(requests.map((item) => item.url)).toEqual([
      '/v1beta/models',
      '/v1beta/models?pageToken=page-2',
    ]);
    expect(requests.every((item) => item.key === API_KEY && item.auth === undefined)).toBe(true);
  });

  it('mirrors OpenAI preset list filtering and X-Api-Key while custom providers stay unfiltered', async () => {
    const observedHeaders: Array<Record<string, string | string[] | undefined>> = [];
    const server = await startServer(async (req, res) => {
      observedHeaders.push(req.headers);
      if (req.url !== '/v1/models') {
        res.statusCode = 404;
        res.end('{}');
        return;
      }
      sendJson(res, 200, {
        data: [
          { id: 'gpt-4o' },
          { id: 'gpt-4o-mini-tts' },
          { id: 'whisper-1' },
          { id: 'text-embedding-3-small' },
        ],
      });
    });
    const openai = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'openai',
      endpointType: 'openai-chat',
    });
    expect(openai.ok).toBe(true);
    expect(openai.model_ids).toEqual(['gpt-4o', 'text-embedding-3-small']);
    expect(observedHeaders[0]?.authorization).toBe(`Bearer ${API_KEY}`);
    expect(observedHeaders[0]?.['x-api-key']).toBe(API_KEY);

    const custom = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'custom',
      endpointType: 'openai-chat',
    });
    expect(custom.ok).toBe(true);
    expect(custom.model_ids).toEqual([
      'gpt-4o',
      'gpt-4o-mini-tts',
      'whisper-1',
      'text-embedding-3-small',
    ]);
    expect(observedHeaders[1]?.authorization).toBe(`Bearer ${API_KEY}`);
    expect(observedHeaders[1]?.['x-api-key']).toBeUndefined();

    // 同预设第二实例（openai-2）保持预设鉴权与过滤口径
    const second = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'openai-2',
      endpointType: 'openai-chat',
    });
    expect(second.model_ids).toEqual(['gpt-4o', 'text-embedding-3-small']);
    expect(observedHeaders[2]?.['x-api-key']).toBe(API_KEY);
  });

  it('normalizes unversioned custom provider roots to v1 for chat and list paths', async () => {
    const paths: Array<string | undefined> = [];
    const server = await startServer(async (req, res, body) => {
      paths.push(req.url);
      if (req.url === '/v1/models') {
        sendJson(res, 200, { data: [{ id: 'relay-model' }] });
        return;
      }
      expect(JSON.parse(body)).toMatchObject({ model: 'relay-model', stream: false });
      sendJson(res, 200, { choices: [{ message: { content: 'OK' } }] });
    });
    const origin = server.baseUrl.replace(/\/v1$/, '');
    const probe = await testProviderConnection({
      baseUrl: origin,
      apiKey: API_KEY,
      modelName: 'relay-model',
      modelType: 'chat',
      providerKey: 'custom',
    });
    const list = await listProviderModels({
      baseUrl: origin,
      apiKey: API_KEY,
      providerKey: 'custom',
    });
    expect(probe.ok).toBe(true);
    expect(list.ok).toBe(true);
    expect(list.model_ids).toEqual(['relay-model']);
    expect(paths).toEqual(['/v1/chat/completions', '/v1/models']);
  });

  it('rejects model list fetch for an unadapted endpoint type', async () => {
    let hits = 0;
    const server = await startServer((_req, res) => {
      hits += 1;
      sendJson(res, 200, { data: [] });
    });
    const outcome = await listProviderModels({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      providerKey: 'custom',
      endpointType: 'image-edit',
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error_code).toBe('MODEL_CONFIG_INVALID');
    expect(hits).toBe(0);
  });
});
