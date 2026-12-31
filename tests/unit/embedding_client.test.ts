import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import { EmbeddingRequestTooLargeError, requestEmbeddingBatch } from '@/lib/model/embedding_client';

const API_KEY = 'synthetic-embedding-key-123456';
const DIMENSION = 2048;

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
  hits: () => number;
}

const servers: TestServer[] = [];

function vector(seed = 1): number[] {
  return Array.from({ length: DIMENSION }, (_, index) => ((index + seed) % 7) / 10);
}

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
    await servers.pop()?.close();
  }
});

describe('embedding provider client', () => {
  it('sends explicit dimensions=2048 and restores order by response index', async () => {
    let observed: { path?: string; auth?: string; body?: Record<string, unknown> } = {};
    const server = await startServer((req, res, body) => {
      observed = {
        path: req.url,
        auth: req.headers.authorization,
        body: JSON.parse(body) as Record<string, unknown>,
      };
      sendJson(res, 200, {
        data: [
          { index: 1, embedding: vector(2) },
          { index: 0, embedding: vector(1) },
        ],
        usage: { prompt_tokens: 7, total_tokens: 7 },
      });
    });

    const { vectors, usage } = await requestEmbeddingBatch(
      {
        baseUrl: server.baseUrl,
        apiKey: API_KEY,
        modelName: 'Qwen3-Embedding-8B',
        providerKey: 'amd',
      },
      ['first', 'second'],
    );

    expect(usage).toEqual({ promptTokens: 7, totalTokens: 7 });
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toEqual(vector(1));
    expect(vectors[1]).toEqual(vector(2));
    expect(observed.path).toBe('/v1/embeddings');
    expect(observed.auth).toBe(`Bearer ${API_KEY}`);
    expect(observed.body).toEqual({
      model: 'Qwen3-Embedding-8B',
      input: ['first', 'second'],
      dimensions: 2048,
    });
    expect(JSON.stringify(vectors)).not.toContain(API_KEY);
  });

  it('marks oversized batches for recursive splitting', async () => {
    const server = await startServer((_req, res) => {
      sendJson(res, 413, { error: { message: 'too many inputs' } });
    });

    await expect(
      requestEmbeddingBatch({ baseUrl: server.baseUrl, apiKey: API_KEY, modelName: 'embed' }, [
        'a',
        'b',
      ]),
    ).rejects.toBeInstanceOf(EmbeddingRequestTooLargeError);
  });

  it('maps 4xx to non-retryable config errors and 429/5xx to retryable unavailability', async () => {
    let status = 401;
    const server = await startServer((_req, res) => {
      sendJson(res, status, { error: { message: 'upstream secret body' } });
    });
    const target = { baseUrl: server.baseUrl, apiKey: API_KEY, modelName: 'embed' };

    for (const sample of [401, 404, 422]) {
      status = sample;
      await expect(requestEmbeddingBatch(target, ['text'])).rejects.toMatchObject({
        name: 'AppError',
        code: 'MODEL_CONFIG_INVALID',
        details: { retryable: false },
      });
    }
    for (const sample of [429, 500, 503]) {
      status = sample;
      try {
        await requestEmbeddingBatch(target, ['text']);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe('MODEL_UNAVAILABLE');
        expect((error as AppError).details).toMatchObject({ retryable: true });
        expect((error as AppError).message).not.toContain('upstream secret body');
        expect((error as AppError).message).not.toContain(API_KEY);
      }
    }
  });

  it('rejects wrong dimension, non-finite values and mismatched result counts without leaking upstream text', async () => {
    let payload: unknown = { data: [{ index: 0, embedding: [1, 2, 3] }] };
    const server = await startServer((_req, res) => {
      sendJson(res, 200, payload);
    });
    const target = { baseUrl: server.baseUrl, apiKey: API_KEY, modelName: 'embed' };

    await expect(requestEmbeddingBatch(target, ['text'])).rejects.toMatchObject({
      code: 'MODEL_CONFIG_INVALID',
      details: { retryable: false },
    });

    payload = { data: [{ index: 0, embedding: Array.from({ length: DIMENSION }, () => 0) }] };
    (payload as { data: Array<{ embedding: unknown[] }> }).data[0]!.embedding[10] = 'NaN';
    await expect(requestEmbeddingBatch(target, ['text'])).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: true },
    });

    payload = { data: [] };
    await expect(requestEmbeddingBatch(target, ['text'])).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: true },
    });
  });

  it('aborts an in-flight request and reports cancellation without retrying', async () => {
    const server = await startServer(async (_req, res) => {
      await new Promise<void>((resolve) => {
        res.on('close', resolve);
      });
    });
    const controller = new AbortController();
    const request = requestEmbeddingBatch(
      {
        baseUrl: server.baseUrl,
        apiKey: API_KEY,
        modelName: 'embed',
        signal: controller.signal,
      },
      ['slow'],
    );
    while (server.hits() === 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    controller.abort();
    await expect(request).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: false, cancelled: true },
    });
  });

  it('omits the dimensions field when the provider does not support it and detects the returned dimension', async () => {
    let observedBody: Record<string, unknown> = {};
    const server = await startServer((_req, res, body) => {
      observedBody = JSON.parse(body) as Record<string, unknown>;
      sendJson(res, 200, {
        data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8] }],
      });
    });
    const { vectors } = await requestEmbeddingBatch(
      {
        baseUrl: server.baseUrl,
        apiKey: API_KEY,
        modelName: 'bge-m3',
        providerKey: 'custom',
        dimensions: 8,
        dimensionsSupported: false,
      },
      ['hello'],
    );
    expect(observedBody).toEqual({ model: 'bge-m3', input: ['hello'] });
    expect('dimensions' in observedBody).toBe(false);
    expect(vectors[0]).toHaveLength(8);
  });

  it('auto-detects the dimension when dimensions is null and rejects inconsistent response dimensions', async () => {
    const server = await startServer((_req, res) => {
      sendJson(res, 200, {
        data: [
          { index: 0, embedding: [0.1, 0.2, 0.3, 0.4] },
          { index: 1, embedding: [0.1, 0.2, 0.3, 0.4] },
        ],
      });
    });
    const { vectors } = await requestEmbeddingBatch(
      { baseUrl: server.baseUrl, apiKey: API_KEY, modelName: 'm', dimensions: null },
      ['a', 'b'],
    );
    expect(vectors.every((item) => item.length === 4)).toBe(true);

    const mismatchServer = await startServer((_req, res) => {
      sendJson(res, 200, {
        data: [
          { index: 0, embedding: [0.1, 0.2, 0.3, 0.4] },
          { index: 1, embedding: [0.1, 0.2] },
        ],
      });
    });
    await expect(
      requestEmbeddingBatch(
        { baseUrl: mismatchServer.baseUrl, apiKey: API_KEY, modelName: 'm', dimensions: null },
        ['a', 'b'],
      ),
    ).rejects.toMatchObject({ code: 'MODEL_CONFIG_INVALID' });
  });
});
