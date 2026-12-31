import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as searchKnowledgeBaseRoute } from '@/app/api/v1/knowledge-bases/[id]/search/route';
import { GET as listRetrievalLogsRoute } from '@/app/api/v1/retrieval-logs/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { PATCH as patchRetrievalRoute } from '@/app/api/v1/settings/retrieval/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { createLogger, resetLoggerForTests, setLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { searchKnowledgeChunks } from '@/lib/retrieval/service';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { startTestEmbeddingServer, type TestEmbeddingServer } from '../support/embedding_server';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.130';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-retrieval-123456';

let sink: SmtpSink;
let embeddingServer: TestEmbeddingServer;
let pool: Pool;
let testDatabaseUrl = '';
let goodRedisUrl = '';
let capturedLogs: Array<Record<string, unknown>> = [];

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface SearchBody {
  answer_type: 'rag' | 'no_hit';
  search_mode: 'keyword' | 'vector' | 'hybrid';
  degraded: boolean;
  top_k: number;
  threshold: number;
  limit?: number;
  rerank_applied?: boolean;
  query_optimized?: boolean;
  rewritten_query?: string | null;
  hit_count: number;
  latency_ms: number;
  citations: Array<{
    kb_id: string;
    document_id: string;
    chunk_id: string;
    document_name: string;
    chunk_index: number;
    similarity: number;
    text: string;
    metadata: Record<string, unknown>;
    document_deleted: boolean;
  }>;
}

interface RetrievalLogBody {
  items: Array<{
    id: string;
    query: string;
    kb_ids: string[];
    search_mode: string;
    top_k: number;
    threshold: number | null;
    hit_count: number;
    min_score: number | null;
    max_score: number | null;
    latency_ms: number;
    rerank_enabled: boolean;
    sources: Array<Record<string, unknown>>;
    created_at: string;
  }>;
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

function sessionCookiePair(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith('session=') || item.startsWith('__Secure-session='));
  if (!cookie) {
    throw new Error('Response did not set a session cookie');
  }
  return cookie.split(';')[0] as string;
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    origin?: string | null;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers);
  headers.set('x-real-ip', TEST_IP);
  if (options.cookie) {
    headers.set('cookie', options.cookie);
  }
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function flushRedis(): Promise<void> {
  const redis = await getRedis();
  await redis.flushdb();
}

async function login(email: string): Promise<UserSession> {
  await flushRedis();
  sink.clear();
  await ensureRegisteredTestUser(pool, email);
  const sendResponse = await sendEmailCodeRoute(
    makeRequest('/api/v1/auth/email-code', {
      method: 'POST',
      body: { email, purpose: 'login' },
      origin: null,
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
  const body = (await verifyResponse.json()) as { user: UserSession['user'] };
  return { cookie: sessionCookiePair(verifyResponse), user: body.user };
}

const testEmbeddingModels = new Map<string, string>();

async function ensureEmbeddingModel(cookie: string): Promise<string> {
  const cached = testEmbeddingModels.get(cookie);
  if (cached) return cached;
  const serviceResponse = await createServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body: {
        provider_key: 'local',
        display_name: 'Local Embedding',
        base_url: embeddingServer.baseUrl,
        api_key: EMBEDDING_API_KEY,
      },
    }),
  );
  expect(serviceResponse.status).toBe(201);
  const service = (await serviceResponse.json()) as { id: string };
  const modelResponse = await createModelRoute(
    makeRequest('/api/v1/models', {
      method: 'POST',
      cookie,
      body: { service_id: service.id, name: 'embed-retrieval', model_type: 'embedding' },
    }),
  );
  expect(modelResponse.status).toBe(201);
  const id = ((await modelResponse.json()) as { id: string }).id;
  testEmbeddingModels.set(cookie, id);
  return id;
}

async function createKb(cookie: string, name: string): Promise<string> {
  const embedding_model_id = await ensureEmbeddingModel(cookie);
  const response = await createKbRoute(
    makeRequest('/api/v1/knowledge-bases', {
      method: 'POST',
      cookie,
      body: { name, embedding_model_id },
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function configureEmbeddingModel(cookie: string): Promise<void> {
  await ensureEmbeddingModel(cookie);
}

function queryVector(): number[] {
  return Array.from({ length: 2048 }, (_, index) => (index % 7) / 10);
}

function halfQueryVector(): number[] {
  const base = queryVector();
  return base.map((value, index) => (index < 1024 ? value : 0));
}

function negativeQueryVector(): number[] {
  return queryVector().map((value) => -value);
}

function vectorLiteral(vector: readonly number[]): string {
  return `[${vector.map((value) => value.toFixed(6)).join(',')}]`;
}

function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index]! * right[index]!;
    leftNorm += left[index]! * left[index]!;
    rightNorm += right[index]! * right[index]!;
  }
  return dot / Math.sqrt(leftNorm * rightNorm);
}

async function seedDocument(input: {
  userId: string;
  kbId: string;
  name: string;
  status?: string;
  disabled?: boolean;
  deleted?: boolean;
}): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO documents
       (user_id, kb_id, name, format, size_bytes, source, status, is_disabled, deleted_at)
     VALUES ($1, $2, $3, 'txt', 0, 'upload', $4, $5, $6)
     RETURNING id`,
    [
      input.userId,
      input.kbId,
      input.name,
      input.status ?? 'indexed',
      input.disabled ?? false,
      input.deleted ? new Date() : null,
    ],
  );
  return result.rows[0]!.id;
}

async function seedChunk(input: {
  userId: string;
  kbId: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  embedding?: readonly number[] | null;
  indexStatus?: string;
  enabled?: boolean;
  deleted?: boolean;
  metadata?: Record<string, unknown>;
}): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, kb_id, document_id, chunk_index, text, content_hash, embedding,
        index_status, enabled, metadata_json, deleted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::halfvec(2048), $8, $9, $10::jsonb, $11)
     RETURNING id`,
    [
      input.userId,
      input.kbId,
      input.documentId,
      input.chunkIndex,
      input.text,
      createHash('sha256').update(input.text).digest('hex'),
      input.embedding ? vectorLiteral(input.embedding) : null,
      input.indexStatus ?? 'indexed',
      input.enabled ?? true,
      JSON.stringify(input.metadata ?? { chunkIndex: input.chunkIndex }),
      input.deleted ? new Date() : null,
    ],
  );
  return result.rows[0]!.id;
}

async function seedDocumentChunk(input: {
  userId: string;
  kbId: string;
  docName: string;
  chunkIndex?: number;
  text: string;
  embedding?: readonly number[] | null;
  indexStatus?: string;
  enabled?: boolean;
  chunkDeleted?: boolean;
  docStatus?: string;
  docDisabled?: boolean;
  docDeleted?: boolean;
  metadata?: Record<string, unknown>;
}): Promise<{ documentId: string; chunkId: string }> {
  const documentId = await seedDocument({
    userId: input.userId,
    kbId: input.kbId,
    name: input.docName,
    status: input.docStatus,
    disabled: input.docDisabled,
    deleted: input.docDeleted,
  });
  const chunkId = await seedChunk({
    userId: input.userId,
    kbId: input.kbId,
    documentId,
    chunkIndex: input.chunkIndex ?? 0,
    text: input.text,
    embedding: input.embedding ?? null,
    indexStatus: input.indexStatus,
    enabled: input.enabled,
    deleted: input.chunkDeleted,
    metadata: input.metadata,
  });
  return { documentId, chunkId };
}

async function search(
  cookie: string | undefined,
  kbId: string,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<{ status: number; body: SearchBody | ErrorBody }> {
  const response = await searchKnowledgeBaseRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/search`, {
      method: 'POST',
      cookie,
      body,
      ...(options.origin !== undefined ? { origin: options.origin } : {}),
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  return { status: response.status, body: (await response.json()) as SearchBody | ErrorBody };
}

async function listLogs(
  cookie: string,
  search = '',
): Promise<{ status: number; body: RetrievalLogBody | ErrorBody }> {
  const response = await listRetrievalLogsRoute(
    makeRequest(`/api/v1/retrieval-logs${search}`, { cookie }),
  );
  return { status: response.status, body: (await response.json()) as RetrievalLogBody | ErrorBody };
}

function errorCode(body: SearchBody | RetrievalLogBody | ErrorBody): string | undefined {
  return 'error' in body ? body.error.code : undefined;
}

function retrievalEvents(): Array<Record<string, unknown>> {
  return capturedLogs.filter((entry) => entry.event === 'retrieval.search');
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must be set for integration tests');
  }
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) {
    throw new Error('REDIS_URL is required for integration tests');
  }
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/9';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startTestEmbeddingServer();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 检索测试';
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
  process.env.RAG_SIMILARITY_THRESHOLD = '0.35';
  process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.35';
  process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.65';
  process.env.RAG_RERANK_ENABLED = 'false';
  process.env.RAG_QUERY_REWRITE_ENABLED = 'false';

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  resetLoggerForTests();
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
  resetLoggerForTests();
});

beforeEach(async () => {
  await resetTestDatabase(pool);
  await flushRedis();
  sink.clear();
  embeddingServer.reset();
  process.env.REDIS_URL = goodRedisUrl;
  process.env.RAG_TOP_K = '5';
  process.env.RAG_SIMILARITY_THRESHOLD = '0.35';
  process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.35';
  process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.65';
  process.env.RAG_RERANK_ENABLED = 'false';
  process.env.RAG_QUERY_REWRITE_ENABLED = 'false';
  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetLoggerForTests();
  capturedLogs = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split('\n')) {
        if (!line.trim()) {
          continue;
        }
        try {
          capturedLogs.push(JSON.parse(line) as Record<string, unknown>);
        } catch {
          // Ignore partial/non-JSON logger chunks in the test capture.
        }
      }
      callback();
    },
  });
  setLoggerForTests(createLogger({ env: 'test', level: 'info', destination }));
});

afterEach(async () => {
  resetLoggerForTests();
});
describe('hybrid retrieval and retrieval logs', () => {
  it('keeps source chunks in their own candidate quota when many auto-index aliases outscore them', async () => {
    const user = await login('retrieval-auto-index-pool@example.test');
    const kbId = await createKb(user.cookie, 'Auto Index Pool KB');
    await configureEmbeddingModel(user.cookie);
    const configuredEmbeddingId = await ensureEmbeddingModel(user.cookie);
    await pool.query('UPDATE knowledge_bases SET embedding_model_id = $2 WHERE id = $1', [
      kbId,
      configuredEmbeddingId,
    ]);
    embeddingServer.reset();
    const documentId = await seedDocument({
      userId: user.user.id,
      kbId,
      name: 'crowded.txt',
    });
    const queryVec = queryVector();
    const queryNorm = Math.sqrt(queryVec.reduce((sum, value) => sum + value * value, 0));
    // 与查询向量余弦相似度约 0.6 的源分块向量：能过 0.35 阈值，但低于所有别名（余弦 1）。
    const sourceVec = queryVec.map(
      (value, index) =>
        (0.6 * value) / queryNorm + (0.8 * (index % 2 === 0 ? 1 : -1)) / Math.sqrt(2048),
    );
    for (let index = 0; index < 29; index += 1) {
      await seedChunk({
        userId: user.user.id,
        kbId,
        documentId,
        chunkIndex: index,
        text: `source chunk ${index} unique body`,
        embedding: sourceVec,
      });
    }
    const weakChunkId = await seedChunk({
      userId: user.user.id,
      kbId,
      documentId,
      chunkIndex: 29,
      text: 'weak source chunk',
      embedding: negativeQueryVector(),
    });
    for (let index = 0; index < 116; index += 1) {
      await seedChunk({
        userId: user.user.id,
        kbId,
        documentId,
        chunkIndex: 100000 + index,
        text: `auto index alias ${index}`,
        embedding: queryVec,
        metadata: {
          chunkIndex: 100000 + index,
          auto_index_kind: index % 2 === 0 ? 'question' : 'summary',
          auto_index_source_chunk: index === 115 ? 29 : index % 29,
        },
      });
    }

    const response = await search(user.cookie, kbId, {
      query: 'zzqqxx',
      search_mode: 'vector',
      threshold: 0.35,
      top_k: 5,
    });
    expect(response.status).toBe(200);
    const body = response.body as SearchBody;
    expect(body.hit_count).toBe(5);
    expect(body.citations.every((item) => item.chunk_index < 100000)).toBe(true);
    expect(body.citations.some((item) => item.chunk_id === weakChunkId)).toBe(false);
    for (const citation of body.citations) {
      expect(citation.similarity).toBeGreaterThan(0.5);
      expect(citation.similarity).toBeLessThan(0.7);
    }
    const log = retrievalEvents().at(-1);
    expect(log).toMatchObject({
      candidate_count: 30,
      source_candidate_count: 30,
      alias_candidate_count: 40,
      alias_matched_count: 40,
      hit_count: 5,
    });
  });

  it('enforces authentication, strict validation, explicit Origin and ownership before side effects', async () => {
    const userA = await login('retrieval-owner@example.test');
    const userB = await login('retrieval-other@example.test');
    const kbA = await createKb(userA.cookie, 'Owner Retrieval KB');
    const ownerChunk = await seedDocumentChunk({
      userId: userA.user.id,
      kbId: kbA,
      docName: 'owner-secret.txt',
      text: 'owner secret retrieval content',
      embedding: queryVector(),
    });

    const unauth = await search(undefined, kbA, { query: 'secret' });
    expect(unauth.status).toBe(401);
    expect(errorCode(unauth.body)).toBe('UNAUTHENTICATED');

    const noOrigin = await search(userA.cookie, kbA, { query: 'secret' }, { origin: null });
    expect(noOrigin.status).toBe(403);
    expect(errorCode(noOrigin.body)).toBe('FORBIDDEN');

    const badKb = await search(userA.cookie, 'not-a-uuid', { query: 'secret' });
    expect(badKb.status).toBe(400);
    expect(errorCode(badKb.body)).toBe('VALIDATION_FAILED');

    const unknownField = await search(userA.cookie, kbA, { query: 'secret', extra: true });
    expect(unknownField.status).toBe(400);
    expect(errorCode(unknownField.body)).toBe('VALIDATION_FAILED');
    const issues = ((unknownField.body as ErrorBody).error.details?.issues ?? []) as Array<{
      field: string;
    }>;
    expect(issues.some((issue) => issue.field === '')).toBe(true);

    const badTopK = await search(userA.cookie, kbA, { query: 'secret', top_k: 21 });
    expect(badTopK.status).toBe(400);
    expect(errorCode(badTopK.body)).toBe('VALIDATION_FAILED');

    // The cross-user attempt must not return A's chunk, call Embedding or write A's log.
    const crossUser = await search(userB.cookie, kbA, {
      query: 'secret',
      search_mode: 'keyword',
    });
    expect(crossUser.status).toBe(404);
    expect(errorCode(crossUser.body)).toBe('KB_NOT_FOUND');
    expect(embeddingServer.requests).toHaveLength(0);
    const logCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM retrieval_logs',
    );
    expect(logCount.rows[0]?.count).toBe(0);

    const logsA = await listLogs(userA.cookie);
    expect(logsA.status).toBe(200);
    expect((logsA.body as RetrievalLogBody).items).toEqual([]);
    const logsB = await listLogs(userB.cookie);
    expect(logsB.status).toBe(200);
    expect((logsB.body as RetrievalLogBody).items).toEqual([]);
    expect(ownerChunk.documentId).toBeTruthy();
    expect(ownerChunk.chunkId).toBeTruthy();
  });

  it('returns citations and no_hit from keyword search without calling Embedding and persists both logs', async () => {
    const user = await login('retrieval-keyword@example.test');
    const kbId = await createKb(user.cookie, 'Keyword Retrieval KB');
    const exact = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: '报销制度.txt',
      chunkIndex: 0,
      text: '报销审批流程说明',
    });
    const partial = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: '报销摘要.txt',
      chunkIndex: 0,
      text: '报销审批',
    });
    await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: '报销标题.txt',
      chunkIndex: 0,
      text: '报销标准',
    });

    const hit = await search(user.cookie, kbId, {
      query: '报销审批流程',
      search_mode: 'keyword',
    });
    expect(hit.status).toBe(200);
    const hitBody = hit.body as SearchBody;
    expect(hitBody).toMatchObject({
      answer_type: 'rag',
      search_mode: 'keyword',
      degraded: false,
      top_k: 5,
      threshold: 0.35,
      hit_count: 2,
    });
    expect(embeddingServer.requests).toHaveLength(0);
    expect(hitBody.citations.map((citation) => citation.chunk_id)).toEqual([
      exact.chunkId,
      partial.chunkId,
    ]);
    expect(hitBody.citations[0]).toMatchObject({
      kb_id: kbId,
      document_id: exact.documentId,
      document_name: '报销制度.txt',
      chunk_index: 0,
      similarity: 1,
      text: '报销审批流程说明',
      metadata: { chunkIndex: 0 },
      document_deleted: false,
    });
    expect(hitBody.citations[1]?.similarity).toBeCloseTo(0.6, 5);
    expect(hitBody.latency_ms).toBeGreaterThanOrEqual(0);

    const noHit = await search(user.cookie, kbId, {
      query: '完全不存在的关键词',
      search_mode: 'keyword',
    });
    expect(noHit.status).toBe(200);
    const noHitBody = noHit.body as SearchBody;
    expect(noHitBody).toMatchObject({
      answer_type: 'no_hit',
      search_mode: 'keyword',
      degraded: false,
      hit_count: 0,
    });
    expect(noHitBody.citations).toEqual([]);
    expect(embeddingServer.requests).toHaveLength(0);

    const logs = await listLogs(user.cookie);
    expect(logs.status).toBe(200);
    const logBody = logs.body as RetrievalLogBody;
    expect(logBody.pagination).toEqual({ page: 1, page_size: 20, total: 2, has_more: false });
    expect(logBody.items[0]).toMatchObject({
      query: '完全不存在的关键词',
      kb_ids: [kbId],
      search_mode: 'keyword',
      top_k: 5,
      threshold: 0.35,
      hit_count: 0,
      min_score: null,
      max_score: null,
      rerank_enabled: false,
      sources: [],
    });
    expect(logBody.items[1]).toMatchObject({
      query: '报销审批流程',
      search_mode: 'keyword',
      hit_count: 2,
      min_score: 0.6,
      max_score: 1,
    });
    expect(logBody.items[1]?.sources).toEqual([
      {
        kb_id: kbId,
        document_id: exact.documentId,
        chunk_id: exact.chunkId,
        document_name: '报销制度.txt',
        chunk_index: 0,
        similarity: 1,
        quality_score: 0.88,
        matched_via: 'chunk',
        metadata: { chunkIndex: 0 },
        document_deleted: false,
      },
      expect.objectContaining({ chunk_id: partial.chunkId, similarity: 0.6 }),
    ]);
    expect(JSON.stringify(logBody.items)).not.toContain('"text"');
  });

  it('degrades hybrid to keyword without Embedding, then fuses real vector similarity and keyword coverage', async () => {
    const user = await login('retrieval-hybrid@example.test');
    const kbId = await createKb(user.cookie, 'Hybrid Retrieval KB');
    // Simulate a historical KB with no embedding model after T120 backfill.
    await pool.query('UPDATE knowledge_bases SET embedding_model_id = NULL WHERE id = $1', [kbId]);
    const query = queryVector();
    const exact = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'fusion-a.txt',
      text: 'fusionterm exact',
      embedding: query,
    });
    const vectorOnly = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'fusion-b.txt',
      text: 'unrelated content',
      embedding: query,
    });
    const keywordOnly = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'fusion-c.txt',
      text: 'fusionterm only',
      embedding: negativeQueryVector(),
    });
    const half = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'fusion-d.txt',
      text: 'fusionterm half',
      embedding: halfQueryVector(),
    });

    const degraded = await search(user.cookie, kbId, { query: 'fusionterm' });
    expect(degraded.status).toBe(200);
    const degradedBody = degraded.body as SearchBody;
    expect(degradedBody).toMatchObject({
      answer_type: 'rag',
      search_mode: 'keyword',
      degraded: true,
      hit_count: 3,
    });
    expect(embeddingServer.requests).toHaveLength(0);
    expect(new Set(degradedBody.citations.map((item) => item.chunk_id))).toEqual(
      new Set([exact.chunkId, keywordOnly.chunkId, half.chunkId]),
    );
    const searchEvents = retrievalEvents();
    expect(searchEvents).toHaveLength(1);
    expect(JSON.stringify(searchEvents)).not.toContain('fusionterm');
    expect(JSON.stringify(searchEvents)).not.toContain('"text"');
    const fallbackLog = capturedLogs.find(
      (entry) => entry.event === 'retrieval.embedding_fallback',
    );
    expect(fallbackLog).toMatchObject({
      requested_mode: 'hybrid',
      fallback_mode: 'keyword',
      error_code: 'MODEL_NOT_CONFIGURED',
      kb_count: 1,
    });

    await configureEmbeddingModel(user.cookie);
    const configuredEmbeddingId = await ensureEmbeddingModel(user.cookie);
    await pool.query('UPDATE knowledge_bases SET embedding_model_id = $2 WHERE id = $1', [
      kbId,
      configuredEmbeddingId,
    ]);
    embeddingServer.reset();

    const hybrid = await search(user.cookie, kbId, { query: 'fusionterm' });
    expect(hybrid.status).toBe(200);
    const hybridBody = hybrid.body as SearchBody;
    expect(embeddingServer.requests).toHaveLength(1);
    expect(embeddingServer.requests[0]?.body).toMatchObject({
      model: 'embed-retrieval',
      input: ['fusionterm'],
      dimensions: 2048,
    });
    expect(hybridBody).toMatchObject({
      answer_type: 'rag',
      search_mode: 'hybrid',
      degraded: false,
      top_k: 5,
      threshold: 0.35,
      hit_count: 4,
    });
    expect(hybridBody.citations.map((item) => item.chunk_id)).toEqual([
      exact.chunkId,
      half.chunkId,
      vectorOnly.chunkId,
      keywordOnly.chunkId,
    ]);
    const expectedHalfCosine = cosineSimilarity(query, halfQueryVector());
    expect(hybridBody.citations[0]?.similarity).toBeCloseTo(1, 5);
    expect(hybridBody.citations[1]?.similarity).toBeCloseTo(0.35 + 0.65 * expectedHalfCosine, 2);
    expect(hybridBody.citations[2]?.similarity).toBeCloseTo(0.65, 2);
    expect(hybridBody.citations[3]?.similarity).toBeCloseTo(0.35, 2);

    const limited = await search(user.cookie, kbId, {
      query: 'fusionterm',
      top_k: 2,
      threshold: 0.5,
    });
    expect(limited.status).toBe(200);
    expect((limited.body as SearchBody).citations.map((item) => item.chunk_id)).toEqual([
      exact.chunkId,
      half.chunkId,
    ]);

    const vectorMode = await search(user.cookie, kbId, {
      query: 'ignored keyword',
      search_mode: 'vector',
      threshold: 0.5,
    });
    expect(vectorMode.status).toBe(200);
    const vectorBody = vectorMode.body as SearchBody;
    expect(vectorBody).toMatchObject({
      search_mode: 'vector',
      degraded: false,
      hit_count: 3,
    });
    expect(new Set(vectorBody.citations.slice(0, 2).map((item) => item.chunk_id))).toEqual(
      new Set([exact.chunkId, vectorOnly.chunkId]),
    );
    expect(vectorBody.citations[2]?.chunk_id).toBe(half.chunkId);
    expect(vectorBody.citations[2]?.similarity).toBeCloseTo(expectedHalfCosine, 2);

    const emptyKb = await createKb(user.cookie, 'Empty Retrieval KB');
    const noHit = await search(user.cookie, emptyKb, { query: 'anything' });
    expect(noHit.status).toBe(200);
    const noHitBody = noHit.body as SearchBody;
    expect(noHitBody).toMatchObject({
      answer_type: 'no_hit',
      search_mode: 'hybrid',
      degraded: false,
      hit_count: 0,
    });
    expect(noHitBody.citations).toEqual([]);
    const logs = await listLogs(user.cookie);
    expect(logs.status).toBe(200);
    const logBody = logs.body as RetrievalLogBody;
    expect(logBody.items[0]).toMatchObject({
      query: 'anything',
      kb_ids: [emptyKb],
      search_mode: 'hybrid',
      hit_count: 0,
      min_score: null,
      max_score: null,
    });
  });

  it('falls back from failing Embedding in hybrid mode and fails fast in explicit vector mode without logging fake success', async () => {
    const user = await login('retrieval-fallback@example.test');
    const kbId = await createKb(user.cookie, 'Embedding Failure KB');
    const matched = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'fallback.txt',
      text: 'failuretoken content',
      embedding: queryVector(),
    });
    await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'other.txt',
      text: 'no match here',
      embedding: queryVector(),
    });
    await configureEmbeddingModel(user.cookie);
    const configuredEmbeddingId = await ensureEmbeddingModel(user.cookie);
    await pool.query('UPDATE knowledge_bases SET embedding_model_id = $2 WHERE id = $1', [
      kbId,
      configuredEmbeddingId,
    ]);
    embeddingServer.reset();
    embeddingServer.setMode('fail');

    const hybrid = await search(user.cookie, kbId, { query: 'failuretoken' });
    expect(hybrid.status).toBe(200);
    const hybridBody = hybrid.body as SearchBody;
    expect(hybridBody).toMatchObject({
      answer_type: 'rag',
      search_mode: 'keyword',
      degraded: true,
      hit_count: 1,
    });
    expect(hybridBody.citations[0]?.chunk_id).toBe(matched.chunkId);
    expect(
      capturedLogs.some(
        (entry) =>
          entry.event === 'retrieval.embedding_fallback' &&
          entry.error_code === 'MODEL_UNAVAILABLE',
      ),
    ).toBe(true);
    const logsAfterHybrid = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM retrieval_logs',
    );
    expect(logsAfterHybrid.rows[0]?.count).toBe(1);

    const vector = await search(user.cookie, kbId, {
      query: 'failuretoken',
      search_mode: 'vector',
    });
    expect(vector.status).toBe(503);
    expect(errorCode(vector.body)).toBe('MODEL_UNAVAILABLE');
    expect(
      capturedLogs.some(
        (entry) =>
          entry.event === 'retrieval.embedding_failed' &&
          entry.requested_mode === 'vector' &&
          entry.error_code === 'MODEL_UNAVAILABLE',
      ),
    ).toBe(true);
    const logsAfterFailure = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM retrieval_logs',
    );
    expect(logsAfterFailure.rows[0]?.count).toBe(1);

    embeddingServer.setMode('ok');
    const recovered = await search(user.cookie, kbId, {
      query: 'failuretoken',
      search_mode: 'vector',
    });
    expect(recovered.status).toBe(200);
    expect((recovered.body as SearchBody).search_mode).toBe('vector');
  });

  it('excludes stale, failed, disabled, deleted and disabled-document chunks while fusing across owned KBs only', async () => {
    const userA = await login('retrieval-filter-a@example.test');
    const userB = await login('retrieval-filter-b@example.test');
    const kbA1 = await createKb(userA.cookie, 'Filter KB One');
    const kbA2 = await createKb(userA.cookie, 'Filter KB Two');
    const kbB1 = await createKb(userB.cookie, 'Other User KB');
    const vector = queryVector();
    const eligible = await seedDocumentChunk({
      userId: userA.user.id,
      kbId: kbA1,
      docName: 'eligible.txt',
      text: 'filtertoken 混合检索过滤',
      embedding: vector,
    });
    const noEmbedding = await seedDocumentChunk({
      userId: userA.user.id,
      kbId: kbA1,
      docName: 'keyword-only.txt',
      text: 'filtertoken 混合检索 noembed',
      embedding: null,
    });
    const secondKb = await seedDocumentChunk({
      userId: userA.user.id,
      kbId: kbA2,
      docName: 'second-kb.txt',
      text: 'filtertoken from second kb',
      embedding: vector,
    });
    const otherUser = await seedDocumentChunk({
      userId: userB.user.id,
      kbId: kbB1,
      docName: 'secret.txt',
      text: 'filtertoken secret other user',
      embedding: vector,
    });
    const excludedIds: string[] = [];
    const excluded = [
      { docName: 'stale.txt', indexStatus: 'stale' },
      { docName: 'failed.txt', indexStatus: 'failed' },
      { docName: 'disabled-chunk.txt', enabled: false },
      { docName: 'deleted-chunk.txt', chunkDeleted: true },
      { docName: 'processing-doc.txt', docStatus: 'processing' },
      { docName: 'deleted-doc.txt', docDeleted: true },
      { docName: 'disabled-doc.txt', docDisabled: true },
    ];
    for (const item of excluded) {
      const seeded = await seedDocumentChunk({
        userId: userA.user.id,
        kbId: kbA1,
        docName: item.docName,
        text: 'filtertoken 混合检索过滤 excluded',
        embedding: vector,
        ...(item.indexStatus ? { indexStatus: item.indexStatus } : {}),
        ...(item.enabled !== undefined ? { enabled: item.enabled } : {}),
        ...(item.chunkDeleted ? { chunkDeleted: true } : {}),
        ...(item.docStatus ? { docStatus: item.docStatus } : {}),
        ...(item.docDeleted ? { docDeleted: true } : {}),
        ...(item.docDisabled ? { docDisabled: true } : {}),
      });
      excludedIds.push(seeded.chunkId);
    }

    await configureEmbeddingModel(userA.cookie);
    embeddingServer.reset();
    const response = await search(userA.cookie, kbA1, {
      query: 'filtertoken 混合检索',
      top_k: 10,
    });
    expect(response.status).toBe(200);
    const body = response.body as SearchBody;
    expect(body.search_mode).toBe('hybrid');
    expect(body.hit_count).toBe(2);
    expect(body.citations.map((item) => item.chunk_id)).toEqual([
      eligible.chunkId,
      noEmbedding.chunkId,
    ]);
    for (const id of excludedIds) {
      expect(body.citations.some((item) => item.chunk_id === id)).toBe(false);
    }
    expect(JSON.stringify(body)).not.toContain(otherUser.chunkId);

    // The conversation layer will call the same service with multiple selected KBs and attachments.
    // Only A's active KBs may contribute, even when B's kb_id is passed in.
    const multi = await searchKnowledgeChunks({
      userId: userA.user.id,
      kbIds: [kbA1, kbA2, kbB1],
      query: 'filtertoken',
      topK: 10,
      threshold: 0.35,
      searchMode: 'keyword',
      keywordWeight: 0.35,
      vectorWeight: 0.65,
      requestId: 'req-multi-kb-test',
    });
    expect(multi.answer_type).toBe('rag');
    expect(new Set(multi.citations.map((item) => item.kb_id))).toEqual(new Set([kbA1, kbA2]));
    expect(multi.citations.some((item) => item.chunk_id === otherUser.chunkId)).toBe(false);
    expect(multi.citations.map((item) => item.chunk_id)).toContain(secondKb.chunkId);

    const logsA = await listLogs(userA.cookie);
    expect(logsA.status).toBe(200);
    const latest = (logsA.body as RetrievalLogBody).items[0];
    expect(latest).toMatchObject({
      query: 'filtertoken',
      kb_ids: [kbA1, kbA2].sort(),
      search_mode: 'keyword',
      hit_count: multi.hit_count,
    });
    expect(JSON.stringify(latest?.sources)).not.toContain('"text"');
    const logsB = await listLogs(userB.cookie);
    expect(logsB.status).toBe(200);
    expect((logsB.body as RetrievalLogBody).items).toEqual([]);
  });

  it('keeps retrieval logs private per user and validates pagination bounds', async () => {
    const userA = await login('retrieval-logs-a@example.test');
    const userB = await login('retrieval-logs-b@example.test');
    const kbA = await createKb(userA.cookie, 'Logs A KB');
    const kbB = await createKb(userB.cookie, 'Logs B KB');
    await seedDocumentChunk({
      userId: userA.user.id,
      kbId: kbA,
      docName: 'a.txt',
      text: 'logtoken alpha',
    });
    await seedDocumentChunk({
      userId: userB.user.id,
      kbId: kbB,
      docName: 'b.txt',
      text: 'logtoken beta',
    });

    expect(
      (await search(userA.cookie, kbA, { query: 'logtoken one', search_mode: 'keyword' })).status,
    ).toBe(200);
    expect(
      (await search(userA.cookie, kbA, { query: 'logtoken two', search_mode: 'keyword' })).status,
    ).toBe(200);
    expect(
      (await search(userB.cookie, kbB, { query: 'logtoken beta', search_mode: 'keyword' })).status,
    ).toBe(200);

    const pageA = await listLogs(userA.cookie);
    expect(pageA.status).toBe(200);
    const bodyA = pageA.body as RetrievalLogBody;
    expect(bodyA.pagination).toEqual({ page: 1, page_size: 20, total: 2, has_more: false });
    expect(bodyA.items.map((item) => item.query)).toEqual(['logtoken two', 'logtoken one']);

    const secondPage = await listLogs(userA.cookie, '?page=2&page_size=1');
    expect(secondPage.status).toBe(200);
    const secondBody = secondPage.body as RetrievalLogBody;
    expect(secondBody.pagination).toEqual({ page: 2, page_size: 1, total: 2, has_more: false });
    expect(secondBody.items.map((item) => item.query)).toEqual(['logtoken one']);

    const pageB = await listLogs(userB.cookie);
    expect(pageB.status).toBe(200);
    const bodyB = pageB.body as RetrievalLogBody;
    expect(bodyB.pagination.total).toBe(1);
    expect(bodyB.items.map((item) => item.query)).toEqual(['logtoken beta']);

    const unauth = await listRetrievalLogsRoute(makeRequest('/api/v1/retrieval-logs'));
    expect(unauth.status).toBe(401);
    const tooLarge = await listLogs(userA.cookie, '?page_size=101');
    expect(tooLarge.status).toBe(400);
    expect(errorCode(tooLarge.body)).toBe('VALIDATION_FAILED');
    const invalidPage = await listLogs(userA.cookie, '?page=0');
    expect(invalidPage.status).toBe(400);
    expect(errorCode(invalidPage.body)).toBe('VALIDATION_FAILED');

    const rows = await pool.query<{ user_id: string; query: string }>(
      'SELECT user_id, query FROM retrieval_logs ORDER BY created_at ASC',
    );
    expect(rows.rows).toHaveLength(3);
    expect(rows.rows.filter((row) => row.user_id === userA.user.id)).toHaveLength(2);
    expect(rows.rows.filter((row) => row.user_id === userB.user.id)).toHaveLength(1);
    expect(rows.rows.find((row) => row.user_id === userB.user.id)?.query).toBe('logtoken beta');
  });

  it('applies request-scoped 11-field search test params without writing KB settings and hides chat logs from history', async () => {
    const user = await login('retrieval-form-overrides@example.test');
    const kbId = await createKb(user.cookie, 'Form Override KB');
    const longText = `搜索测试参数覆盖命中内容${'甲'.repeat(300)}`;
    await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'policy.txt',
      text: longText,
      embedding: queryVector(),
    });
    const baselinePatch = await patchRetrievalRoute(
      makeRequest('/api/v1/settings/retrieval', {
        method: 'PATCH',
        cookie: user.cookie,
        body: {
          searchMode: 'mixed',
          similarity: 0.35,
          limit: 5000,
          usingReRank: false,
          usingExtensionQuery: false,
        },
      }),
    );
    expect(baselinePatch.status).toBe(200);
    embeddingServer.reset();
    const overridden = await search(user.cookie, kbId, {
      query: '搜索测试参数覆盖命中内容',
      searchMode: 'local',
      embeddingWeight: 0.4,
      usingReRank: true,
      rerankModelId: null,
      rerankWeight: 0.5,
      rerankCandidateNum: 30,
      similarity: 0.6,
      limit: 120,
      usingExtensionQuery: false,
      extensionModelId: null,
      extensionBg: '不应调用',
    });
    expect(overridden.status).toBe(200);
    const overriddenBody = overridden.body as SearchBody;
    expect(overriddenBody.search_mode).toBe('keyword');
    expect(overriddenBody.threshold).toBe(0.6);
    expect(overriddenBody.limit).toBe(120);
    expect(overriddenBody.top_k).toBe(5);
    expect(overriddenBody.rerank_applied).toBe(false);
    expect(overriddenBody.query_optimized).toBe(false);
    expect(overriddenBody.citations).toHaveLength(1);
    expect(overriddenBody.citations[0]!.text.length).toBeLessThanOrEqual(120);
    expect(embeddingServer.requests).toHaveLength(0);
    expect(retrievalEvents().at(-1)).toMatchObject({
      search_mode: 'keyword',
      threshold: 0.6,
      answer_type: 'rag',
    });
    const kbSettings = await pool.query<{ settings: Record<string, unknown> | null }>(
      'SELECT settings_json AS settings FROM knowledge_bases WHERE id = $1',
      [kbId],
    );
    expect(kbSettings.rows[0]?.settings?.search).toBeUndefined();

    const fallback = await search(user.cookie, kbId, { query: '搜索测试参数覆盖命中内容' });
    expect(fallback.status).toBe(200);
    const fallbackBody = fallback.body as SearchBody;
    expect(fallbackBody.search_mode).toBe('hybrid');
    expect(fallbackBody.threshold).toBe(0.35);
    expect(fallbackBody.limit).toBe(5000);
    expect(fallbackBody.top_k).toBe(5);
    expect(fallbackBody.citations[0]!.text).toBe(longText);

    const sessionResult = await pool.query<{ id: string }>(
      "INSERT INTO chat_sessions (user_id, title) VALUES ($1, '问答会话') RETURNING id",
      [user.user.id],
    );
    const sessionId = sessionResult.rows[0]!.id;
    await pool.query(
      `INSERT INTO retrieval_logs
         (user_id, session_id, query, kb_ids, search_mode, top_k, threshold, hit_count, latency_ms, rerank_enabled, sources_json)
       VALUES ($1, $2, '对话问答检索', ARRAY[$3::uuid], 'hybrid', 5, 0.35, 1, 20, false, '[]'::jsonb)`,
      [user.user.id, sessionId, kbId],
    );
    const logs = await listLogs(user.cookie, `?kb_id=${kbId}`);
    expect(logs.status).toBe(200);
    const logBody = logs.body as RetrievalLogBody;
    expect(logBody.pagination.total).toBe(2);
    expect(logBody.items).toHaveLength(2);
    expect(logBody.items.every((item) => item.query !== '对话问答检索')).toBe(true);
    const allLogs = await listLogs(user.cookie);
    expect((allLogs.body as RetrievalLogBody).pagination.total).toBe(2);
  });

  it('reads application-level retrieval settings and falls back to config.rag defaults without a saved row', async () => {
    const user = await login('retrieval-app-settings@example.test');
    const kbId = await createKb(user.cookie, 'App Settings KB');
    await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'policy.txt',
      text: '应用级检索配置关键词命中内容',
      embedding: queryVector(),
    });
    const patch = await patchRetrievalRoute(
      makeRequest('/api/v1/settings/retrieval', {
        method: 'PATCH',
        cookie: user.cookie,
        body: {
          searchMode: 'local',
          similarity: 0.6,
          embeddingWeight: 0.4,
          usingReRank: true,
          rerankModelId: null,
          rerankCandidateNum: 30,
          rerankWeight: 0.5,
        },
      }),
    );
    expect(patch.status).toBe(200);
    embeddingServer.reset();
    const saved = await search(user.cookie, kbId, { query: '应用级检索配置关键词命中内容' });
    expect(saved.status).toBe(200);
    const savedBody = saved.body as SearchBody;
    expect(savedBody.search_mode).toBe('keyword');
    expect(savedBody.threshold).toBe(0.6);
    expect(embeddingServer.requests).toHaveLength(0);
    expect(savedBody.answer_type).toBe('rag');
    const logRows = await pool.query(
      'SELECT search_mode, threshold, rerank_enabled FROM retrieval_logs WHERE user_id = $1',
      [user.user.id],
    );
    expect(logRows.rows[0]).toMatchObject({
      search_mode: 'keyword',
      threshold: '0.6000',
      rerank_enabled: false,
    });
    expect(retrievalEvents().at(-1)).toMatchObject({
      threshold_mode: 'fusion',
      rerank_requested: false,
      rerank_applied: false,
    });

    process.env.RAG_SIMILARITY_THRESHOLD = '0.45';
    resetServerConfigCacheForTests();
    const defaultUser = await login('retrieval-app-defaults@example.test');
    const defaultKbId = await createKb(defaultUser.cookie, 'Default Settings KB');
    await seedDocumentChunk({
      userId: defaultUser.user.id,
      kbId: defaultKbId,
      docName: 'default.txt',
      text: '默认配置回落关键词内容',
      embedding: queryVector(),
    });
    const fallback = await search(defaultUser.cookie, defaultKbId, {
      query: '默认配置回落关键词内容',
    });
    expect(fallback.status).toBe(200);
    const fallbackBody = fallback.body as SearchBody;
    expect(fallbackBody.threshold).toBe(0.45);
    expect(fallbackBody.search_mode).toBe('hybrid');
  });

  it('decomposes compound questions into parallel keyword arms, merges by chunk, and keeps single-hop whole', async () => {
    const user = await login('retrieval-decomposition@example.test');
    const kbId = await createKb(user.cookie, 'Decomposition KB');
    const audit = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'audit.txt',
      text: '审计日志保留期是多少天：365天',
    });
    const backup = await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'backup.txt',
      text: '云杉平台数据库备份保留多少天：30天',
    });
    await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'other.txt',
      text: '无关的差旅住宿标准说明',
    });

    const compoundQuery = '审计日志保留期是多少天？云杉平台数据库备份保留多少天？';
    const common = {
      userId: user.user.id,
      kbIds: [kbId],
      query: compoundQuery,
      topK: 5,
      threshold: 0.9,
      searchMode: 'keyword' as const,
      keywordWeight: 0.35,
      vectorWeight: 0.65,
    };
    const withoutDecomposition = await searchKnowledgeChunks({
      ...common,
      requestId: 'req-decomposition-off',
      queryDecomposition: { enabled: false },
    });
    expect(withoutDecomposition.answer_type).toBe('no_hit');
    expect(withoutDecomposition.hit_count).toBe(0);

    const decomposed = await searchKnowledgeChunks({
      ...common,
      requestId: 'req-decomposition-on',
      queryDecomposition: { enabled: true },
    });
    expect(decomposed.answer_type).toBe('rag');
    expect(decomposed.hit_count).toBe(2);
    expect(new Set(decomposed.citations.map((item) => item.chunk_id))).toEqual(
      new Set([audit.chunkId, backup.chunkId]),
    );
    const decomposedEvent = retrievalEvents().find(
      (entry) => entry.request_id === 'req-decomposition-on',
    );
    expect(decomposedEvent).toMatchObject({
      query_type: 'compound',
      query_classification: 'compound',
      sub_query_count: 2,
      retrieval_query_count: 3,
    });

    // 单跳题（含“和/分别”枚举）不拆：同样阈值下命中同一审计分块，日志标记 single_hop。
    const singleHop = await searchKnowledgeChunks({
      ...common,
      query: '审计日志保留期是多少天',
      requestId: 'req-decomposition-single',
      queryDecomposition: { enabled: true },
    });
    expect(singleHop.hit_count).toBe(1);
    expect(singleHop.citations[0]?.chunk_id).toBe(audit.chunkId);
    const singleEvent = retrievalEvents().find(
      (entry) => entry.request_id === 'req-decomposition-single',
    );
    expect(singleEvent).toMatchObject({
      query_type: 'single_hop',
      query_classification: 'single_hop',
      sub_query_count: 0,
      retrieval_query_count: 1,
    });

    // 零命中题在检索后归为 out_of_scope。
    const outOfScope = await searchKnowledgeChunks({
      ...common,
      query: '完全不存在的主题是什么？另一个也不存在的问题是什么？',
      requestId: 'req-decomposition-out-of-scope',
      queryDecomposition: { enabled: true },
    });
    expect(outOfScope.hit_count).toBe(0);
    const outOfScopeEvent = retrievalEvents().find(
      (entry) => entry.request_id === 'req-decomposition-out-of-scope',
    );
    expect(outOfScopeEvent).toMatchObject({
      query_type: 'compound',
      query_classification: 'out_of_scope',
    });
  });
});
