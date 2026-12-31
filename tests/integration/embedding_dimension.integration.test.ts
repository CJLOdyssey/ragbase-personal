import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as searchKnowledgeBaseRoute } from '@/app/api/v1/knowledge-bases/[id]/search/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { embedTextsWithModel } from '@/lib/model/gateway';
import { resolveModelById } from '@/lib/model/service';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.188';
const API_KEY = 'synthetic-embedding-key-dimension-123456';
const NATIVE_DIMENSION = 1024;

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';
let goodRedisUrl = '';

interface FlexEmbeddingServer {
  baseUrl: string;
  requests: Array<{ model?: string; input?: string[]; dimensions?: number }>;
  rejectDimensions: boolean;
  nativeDimension: number;
  reset(): void;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function deterministicVector(dimension: number): number[] {
  return Array.from({ length: dimension }, (_, index) => ((index % 7) + 1) / 10);
}

function vectorLiteral(vector: readonly number[]): string {
  return `[${vector.map((value) => value.toFixed(6)).join(',')}]`;
}

async function startFlexEmbeddingServer(): Promise<FlexEmbeddingServer> {
  const handle: FlexEmbeddingServer = {
    baseUrl: '',
    requests: [],
    rejectDimensions: false,
    nativeDimension: NATIVE_DIMENSION,
    reset() {
      handle.requests.length = 0;
      handle.rejectDimensions = false;
      handle.nativeDimension = NATIVE_DIMENSION;
    },
    close: async () => {},
  };
  const server: Server = createServer((req, res) => {
    void readBody(req)
      .then((raw) => {
        const body = JSON.parse(raw) as {
          model?: string;
          input?: string[];
          dimensions?: number;
        };
        handle.requests.push(body);
        if (handle.rejectDimensions && body.dimensions !== undefined) {
          res.statusCode = 400;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: { message: 'dimensions is not supported' } }));
          return;
        }
        const dimension =
          typeof body.dimensions === 'number' ? body.dimensions : handle.nativeDimension;
        const inputs = Array.isArray(body.input) ? body.input : [];
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            data: inputs.map((_text, index) => ({
              index,
              embedding: deterministicVector(dimension),
            })),
          }),
        );
      })
      .catch(() => {
        if (!res.headersSent) res.statusCode = 400;
        if (!res.writableEnded) res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  handle.baseUrl = `http://127.0.0.1:${address.port}/v1`;
  handle.close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  };
  return handle;
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    origin?: string | null;
  } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', TEST_IP);
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.origin !== null) headers.set('origin', options.origin ?? ORIGIN);
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

function sessionCookiePair(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith('session=') || item.startsWith('__Secure-session='));
  if (!cookie) throw new Error('Response did not set a session cookie');
  return cookie.split(';')[0] as string;
}

async function login(email: string): Promise<{ cookie: string; user: { id: string } }> {
  const redis = await getRedis();
  await redis.flushdb();
  sink.clear();
  await ensureRegisteredTestUser(pool, email);
  const sendResponse = await sendEmailCodeRoute(
    makeRequest('/api/v1/auth/email-code', {
      method: 'POST',
      body: { email, purpose: 'login' },
    }),
  );
  expect(sendResponse.status).toBe(204);
  const code = sink.lastCode();
  const verifyResponse = await verifyEmailCodeRoute(
    makeRequest('/api/v1/auth/verify', {
      method: 'POST',
      body: { email, code },
      origin: null,
    }),
  );
  expect(verifyResponse.status).toBe(200);
  const body = (await verifyResponse.json()) as { user: { id: string } };
  return { cookie: sessionCookiePair(verifyResponse), user: body.user };
}

let embeddingServer: FlexEmbeddingServer;

async function createEmbeddingModel(
  cookie: string,
  extra: Record<string, unknown> = {},
): Promise<{ serviceId: string; modelId: string }> {
  const serviceResponse = await createServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body: {
        provider_key: 'custom',
        display_name: 'Flex Embedding',
        base_url: embeddingServer.baseUrl,
        api_key: API_KEY,
      },
    }),
  );
  expect(serviceResponse.status).toBe(201);
  const service = (await serviceResponse.json()) as { id: string };
  const modelResponse = await createModelRoute(
    makeRequest('/api/v1/models', {
      method: 'POST',
      cookie,
      body: {
        service_id: service.id,
        name: 'flex-embed',
        model_type: 'embedding',
        ...extra,
      },
    }),
  );
  expect(modelResponse.status).toBe(201);
  const model = (await modelResponse.json()) as { id: string };
  return { serviceId: service.id, modelId: model.id };
}

async function seedFlexChunk(input: {
  userId: string;
  kbId: string;
  text: string;
  vector: readonly number[];
  dimension: number;
}): Promise<{ documentId: string; chunkId: string }> {
  const document = await pool.query<{ id: string }>(
    `INSERT INTO documents (user_id, kb_id, name, format, size_bytes, source, status)
     VALUES ($1, $2, 'flex.txt', 'txt', 0, 'upload', 'indexed') RETURNING id`,
    [input.userId, input.kbId],
  );
  const documentId = document.rows[0]!.id;
  const chunk = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, kb_id, document_id, chunk_index, text, content_hash,
        embedding, embedding_flex, embedding_dimension, index_status, enabled)
     VALUES ($1, $2, $3, 0, $4, $5, NULL, $6::vector, $7, 'indexed', true)
     RETURNING id`,
    [
      input.userId,
      input.kbId,
      documentId,
      input.text,
      createHash('sha256').update(input.text).digest('hex'),
      vectorLiteral(input.vector),
      input.dimension,
    ],
  );
  return { documentId, chunkId: chunk.rows[0]!.id };
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set for integration tests');
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) throw new Error('REDIS_URL is required for integration tests');
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/9';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startFlexEmbeddingServer();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 维度测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.ADMIN_EMAILS = 'admin@example.test';
  process.env.ALIYUN_SMTP_HOST = '127.0.0.1';
  process.env.ALIYUN_SMTP_PORT = String(sink.port);
  process.env.ALIYUN_SMTP_SECURE = 'false';
  process.env.ALIYUN_SMTP_USER = 'test-user';
  process.env.ALIYUN_SMTP_PASSWORD = 'test-smtp-password';
  process.env.MAIL_FROM = 'RagBase <no-reply@example.test>';
  delete process.env.ALIYUN_OSS_REGION;
  delete process.env.ALIYUN_OSS_ENDPOINT;
  delete process.env.ALIYUN_OSS_BUCKET;
  delete process.env.ALIYUN_OSS_ACCESS_KEY_ID;
  delete process.env.ALIYUN_OSS_ACCESS_KEY_SECRET;
  delete process.env.CONFIG_ENV_FILE;
  process.env.QUOTA_MAX_KBS = '50';
  process.env.RAG_TOP_K = '5';
  process.env.RAG_SIMILARITY_THRESHOLD = '0.2';
  process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.35';
  process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.65';
  process.env.RAG_RERANK_ENABLED = 'false';
  process.env.RAG_QUERY_REWRITE_ENABLED = 'false';

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl });
});

afterAll(async () => {
  await embeddingServer?.close();
  await pool?.end();
  await sink?.close();
  await closeRedis();
  await closeDb();
  resetAuthForTests();
  resetServerConfigCacheForTests();
});

beforeEach(async () => {
  await resetTestDatabase(pool);
  const redis = await getRedis();
  await redis.flushdb();
  sink.clear();
  embeddingServer.reset();
  process.env.REDIS_URL = goodRedisUrl;
});

afterEach(async () => {
  await embeddingServer.close();
  embeddingServer = await startFlexEmbeddingServer();
});

describe('embedding dimension configuration and flexible storage', () => {
  it('sends configured dimensions, stores 1024-dim embeddings in embedding_flex and retrieves them', async () => {
    const user = await login('dimension-1024@example.test');
    const { modelId } = await createEmbeddingModel(user.cookie, { embedding_dimension: 1024 });

    const resolved = await resolveModelById(user.user.id, modelId, 'embedding');
    const vectors = await embedTextsWithModel(user.user.id, resolved, ['hello flexible world']);
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(1024);
    expect(embeddingServer.requests[0]?.dimensions).toBe(1024);

    const modelRow = await pool.query<{ embedding_dimension: number | null }>(
      'SELECT embedding_dimension FROM models WHERE id = $1',
      [modelId],
    );
    expect(modelRow.rows[0]?.embedding_dimension).toBe(1024);

    const kbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie: user.cookie,
        body: { name: 'Flex KB', embedding_model_id: modelId },
      }),
    );
    expect(kbResponse.status).toBe(201);
    const kb = (await kbResponse.json()) as { id: string };

    const seeded = await seedFlexChunk({
      userId: user.user.id,
      kbId: kb.id,
      text: 'hello flexible world',
      vector: vectors[0]!,
      dimension: 1024,
    });
    const stored = await pool.query<{
      embedding_flex: string | null;
      embedding: string | null;
      embedding_dimension: number | null;
    }>(
      'SELECT embedding_flex::text AS embedding_flex, embedding::text AS embedding, embedding_dimension FROM chunks WHERE id = $1',
      [seeded.chunkId],
    );
    expect(stored.rows[0]?.embedding).toBeNull();
    expect(stored.rows[0]?.embedding_flex).not.toBeNull();
    expect(stored.rows[0]?.embedding_dimension).toBe(1024);

    const searchResponse = await searchKnowledgeBaseRoute(
      makeRequest(`/api/v1/knowledge-bases/${kb.id}/search`, {
        method: 'POST',
        cookie: user.cookie,
        body: { query: 'hello flexible world', search_mode: 'vector', top_k: 5, threshold: 0.1 },
      }),
      { params: Promise.resolve({ id: kb.id }) },
    );
    expect(searchResponse.status).toBe(200);
    const body = (await searchResponse.json()) as {
      answer_type: string;
      citations: Array<{ chunk_id: string; similarity: number }>;
    };
    expect(body.answer_type).toBe('rag');
    expect(body.citations.map((item) => item.chunk_id)).toContain(seeded.chunkId);
    expect(body.citations[0]?.similarity).toBeGreaterThan(0.9);
    const lastRequest = embeddingServer.requests.at(-1);
    expect(lastRequest?.dimensions).toBe(1024);
  });

  it('omits dimensions for providers that do not support it and detects the native dimension', async () => {
    const user = await login('dimension-probe@example.test');
    const { modelId } = await createEmbeddingModel(user.cookie, {
      embedding_dimensions_supported: false,
    });
    const resolved = await resolveModelById(user.user.id, modelId, 'embedding');
    const vectors = await embedTextsWithModel(user.user.id, resolved, ['probe me']);
    expect(vectors[0]).toHaveLength(1024);
    expect(embeddingServer.requests).toHaveLength(1);
    expect(embeddingServer.requests[0]).not.toHaveProperty('dimensions');

    const modelRow = await pool.query<{
      embedding_dimension: number | null;
      embedding_dimensions_supported: boolean | null;
    }>('SELECT embedding_dimension, embedding_dimensions_supported FROM models WHERE id = $1', [
      modelId,
    ]);
    expect(modelRow.rows[0]).toEqual({
      embedding_dimension: 1024,
      embedding_dimensions_supported: false,
    });
  });

  it('retries without dimensions once when the provider rejects the field and remembers the capability', async () => {
    const user = await login('dimension-fallback@example.test');
    embeddingServer.rejectDimensions = true;
    const { modelId } = await createEmbeddingModel(user.cookie);
    const resolved = await resolveModelById(user.user.id, modelId, 'embedding');
    const vectors = await embedTextsWithModel(user.user.id, resolved, ['fallback']);
    expect(vectors[0]).toHaveLength(1024);
    expect(embeddingServer.requests).toHaveLength(2);
    expect(embeddingServer.requests[0]?.dimensions).toBe(2048);
    expect(embeddingServer.requests[1]).not.toHaveProperty('dimensions');

    const modelRow = await pool.query<{
      embedding_dimension: number | null;
      embedding_dimensions_supported: boolean | null;
    }>('SELECT embedding_dimension, embedding_dimensions_supported FROM models WHERE id = $1', [
      modelId,
    ]);
    expect(modelRow.rows[0]).toEqual({
      embedding_dimension: 1024,
      embedding_dimensions_supported: false,
    });

    embeddingServer.reset();
    embeddingServer.rejectDimensions = true;
    const second = await resolveModelById(user.user.id, modelId, 'embedding');
    await embedTextsWithModel(user.user.id, second, ['second call']);
    expect(embeddingServer.requests).toHaveLength(1);
    expect(embeddingServer.requests[0]).not.toHaveProperty('dimensions');
  });
});
