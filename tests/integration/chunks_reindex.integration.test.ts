import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as uploadDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/upload/route';
import { GET as getDocumentRoute } from '@/app/api/v1/documents/[id]/route';
import { GET as getChunksRoute } from '@/app/api/v1/documents/[id]/chunks/route';
import { POST as reindexDocumentRoute } from '@/app/api/v1/documents/[id]/reindex/route';
import { PATCH as patchChunkRoute } from '@/app/api/v1/chunks/[id]/route';
import { GET as getImportJobRoute } from '@/app/api/v1/import-jobs/[id]/route';
import { POST as retryImportJobRoute } from '@/app/api/v1/import-jobs/[id]/retry/route';
import { POST as cancelImportJobRoute } from '@/app/api/v1/import-jobs/[id]/cancel/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { resetLoggerForTests, setLoggerForTests } from '@/lib/logger';
import { closeDb, getDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { chunks, documents } from '@/lib/db/schema';
import { createImportWorker, type ImportWorkerHandle } from '@/lib/ingestion/import_worker';
import { closeImportQueue, obliterateImportQueueForTests } from '@/lib/ingestion/queue';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { startTestEmbeddingServer, type TestEmbeddingServer } from '../support/embedding_server';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.92';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-chunks-123456';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');

let sink: SmtpSink;
let embeddingServer: TestEmbeddingServer;
let pool: Pool;
let testDatabaseUrl = '';
let goodRedisUrl = '';
let workerHandle: ImportWorkerHandle | undefined;

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ImportJobBody {
  id: string;
  kb_id: string;
  document_id: string | null;
  source_type: string;
  status: string;
  stage: string;
  progress: number;
  retry_count: number;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

interface ChunkBody {
  id: string;
  document_id: string;
  chunk_index: number;
  text: string;
  enabled: boolean;
  tags: string[];
  metadata: Record<string, unknown>;
  index_status: string;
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
    form?: FormData;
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
  if (options.form) {
    return new Request(`${ORIGIN}${path}`, {
      method: options.method ?? 'POST',
      headers,
      body: options.form,
    });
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

async function waitFor<T>(
  check: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 40));
  }
  throw lastError instanceof Error ? lastError : new Error('Timed out waiting for condition');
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
      body: { service_id: service.id, name: 'embed-local', model_type: 'embedding' },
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

function buildUploadForm(
  files: Array<{ name: string; bytes: Buffer | string }>,
  fields: Record<string, string> = {},
): FormData {
  const form = new FormData();
  for (const file of files) {
    const bytes = typeof file.bytes === 'string' ? Buffer.from(file.bytes) : file.bytes;
    form.append(
      'files',
      new File([Uint8Array.from(bytes)], file.name, { type: 'application/octet-stream' }),
    );
  }
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  return form;
}

async function upload(
  cookie: string,
  kbId: string,
  files: Array<{ name: string; bytes: Buffer | string }>,
  fields: Record<string, string> = {},
): Promise<{ status: number; body: { jobs?: ImportJobBody[]; error?: { code: string } } }> {
  const response = await uploadDocumentsRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/upload`, {
      method: 'POST',
      cookie,
      form: buildUploadForm(files, fields),
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as { jobs?: ImportJobBody[]; error?: { code: string } },
  };
}

async function getJob(cookie: string, jobId: string): Promise<ImportJobBody> {
  const response = await getImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}`, { cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ImportJobBody;
}

async function waitForJobStatus(
  cookie: string,
  jobId: string,
  statuses: string[],
  timeoutMs = 20_000,
): Promise<ImportJobBody> {
  return waitFor(async () => {
    const job = await getJob(cookie, jobId);
    return statuses.includes(job.status) ? job : null;
  }, timeoutMs);
}

async function startWorker(): Promise<void> {
  workerHandle = await createImportWorker({ concurrency: 2, startRecovery: false });
}

async function stopWorker(): Promise<void> {
  await workerHandle?.close();
  workerHandle = undefined;
}

async function getDocumentBody(
  cookie: string,
  documentId: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await getDocumentRoute(
    makeRequest(`/api/v1/documents/${documentId}`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function listChunks(
  cookie: string,
  documentId: string,
  query = '',
): Promise<{
  status: number;
  body: { items?: ChunkBody[]; pagination?: Record<string, number>; error?: { code: string } };
}> {
  const response = await getChunksRoute(
    makeRequest(`/api/v1/documents/${documentId}/chunks${query}`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as {
      items?: ChunkBody[];
      pagination?: Record<string, number>;
      error?: { code: string };
    },
  };
}

async function patchChunk(
  cookie: string,
  chunkId: string,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<{ status: number; body: ChunkBody & { error?: { code: string } } }> {
  const response = await patchChunkRoute(
    makeRequest(`/api/v1/chunks/${chunkId}`, {
      method: 'PATCH',
      cookie,
      body,
      ...(options.origin !== undefined ? { origin: options.origin } : {}),
    }),
    { params: Promise.resolve({ id: chunkId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as ChunkBody & { error?: { code: string } },
  };
}

async function reindexDocument(
  cookie: string,
  documentId: string,
  body: unknown = {},
  options: { idempotencyKey?: string; origin?: string | null } = {},
): Promise<{ status: number; body: ImportJobBody & { error?: { code: string } } }> {
  const headers: Record<string, string> = {};
  if (options.idempotencyKey) {
    headers['idempotency-key'] = options.idempotencyKey;
  }
  const response = await reindexDocumentRoute(
    makeRequest(`/api/v1/documents/${documentId}/reindex`, {
      method: 'POST',
      cookie,
      body,
      headers,
      ...(options.origin !== undefined ? { origin: options.origin } : {}),
    }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as ImportJobBody & { error?: { code: string } },
  };
}

async function retryJob(
  cookie: string,
  jobId: string,
): Promise<{ status: number; body: ImportJobBody & { error?: { code: string } } }> {
  const response = await retryImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}/retry`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as ImportJobBody & { error?: { code: string } },
  };
}

async function cancelJob(
  cookie: string,
  jobId: string,
): Promise<{ status: number; body: ImportJobBody & { error?: { code: string } } }> {
  const response = await cancelImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}/cancel`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as ImportJobBody & { error?: { code: string } },
  };
}

function vectorLiteral(seed: number): string {
  const values = Array.from({ length: 2048 }, (_, index) => ((index + seed) % 7) / 10);
  return `[${values.join(',')}]`;
}

async function keywordSearchIds(documentId: string, term: string): Promise<string[]> {
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM chunks
     WHERE document_id = $1
       AND deleted_at IS NULL
       AND enabled = true
       AND index_status = 'indexed'
       AND to_tsvector('simple', text) @@ plainto_tsquery('simple', $2)
     ORDER BY chunk_index`,
    [documentId, term],
  );
  return result.rows.map((row) => row.id);
}

async function vectorSearchIds(documentId: string): Promise<string[]> {
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM chunks
     WHERE document_id = $1
       AND deleted_at IS NULL
       AND enabled = true
       AND index_status = 'indexed'
       AND embedding IS NOT NULL
     ORDER BY embedding <=> $2::halfvec(2048)
     LIMIT 10`,
    [documentId, vectorLiteral(0)],
  );
  return result.rows.map((row) => row.id);
}

async function chunkRows(documentId: string) {
  return getDb()
    .select()
    .from(chunks)
    .where(and(eq(chunks.documentId, documentId), isNull(chunks.deletedAt)))
    .orderBy(asc(chunks.chunkIndex));
}

async function latestReindexJob(documentId: string): Promise<string> {
  const [row] = await pool
    .query<{ id: string }>(
      `SELECT id FROM import_jobs
       WHERE document_id = $1 AND source_type = 'reindex'
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [documentId],
    )
    .then((result) => result.rows);
  if (!row) {
    throw new Error('Expected a reindex import job row');
  }
  return row.id;
}

function multiParagraphSource(extra = ''): string {
  const fill =
    '这是一段用于验证分块合并与重叠策略的合成测试内容，包含足够长度以确保不同分块大小产生不同数量的分块。';
  return [1, 2, 3]
    .map((index) => `第${index}段 SHAREDTOKEN ${extra} ${fill} ${fill.slice(0, 35)}`)
    .join('\n\n');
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
  parsedRedis.pathname = '/12';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startTestEmbeddingServer();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 分块重建测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64');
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
  process.env.QUOTA_MAX_FILE_MB = '1';
  process.env.QUOTA_MAX_IMAGE_MB = '1';
  process.env.QUOTA_MAX_FILES_PER_IMPORT = '5';
  process.env.QUOTA_MAX_DOCUMENTS = '20';
  process.env.QUOTA_STORAGE_BYTES = '2000000';
  process.env.RAG_CHUNK_SIZE = '1000';
  process.env.RAG_CHUNK_OVERLAP = '64';
  process.env.RAG_EMBEDDING_BATCH_SIZE = '2';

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
  await closeImportQueue();
  await workerHandle?.close();
  await embeddingServer?.close();
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  await pool?.end();
  await sink?.close();
  await closeRedis();
  await closeDb();
  resetAuthForTests();
  resetServerConfigCacheForTests();
});

beforeEach(async () => {
  await workerHandle?.close();
  workerHandle = undefined;
  await resetTestDatabase(pool);
  await flushRedis();
  await obliterateImportQueueForTests();
  sink.clear();
  embeddingServer.reset();
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  process.env.REDIS_URL = goodRedisUrl;
  process.env.RAG_CHUNK_SIZE = '1000';
  process.env.RAG_CHUNK_OVERLAP = '64';
  process.env.RAG_EMBEDDING_BATCH_SIZE = '2';
  process.env.QUOTA_MAX_KBS = '50';
  process.env.QUOTA_MAX_FILE_MB = '1';
  process.env.QUOTA_MAX_IMAGE_MB = '1';
  process.env.QUOTA_MAX_FILES_PER_IMPORT = '5';
  process.env.QUOTA_MAX_DOCUMENTS = '20';
  process.env.QUOTA_STORAGE_BYTES = '2000000';
  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  setLoggerForTests(undefined);
});

afterEach(async () => {
  setLoggerForTests(undefined);
  await workerHandle?.close();
  workerHandle = undefined;
  await closeImportQueue();
});

async function seedIndexedDocument(
  cookie: string,
  kbId: string,
  name: string,
  content: string,
  fields: Record<string, string> = {},
): Promise<{ documentId: string; uploadJob: ImportJobBody }> {
  const uploadFields =
    fields.chunk_size !== undefined && fields.chunk_trigger_type === undefined
      ? { ...fields, chunk_trigger_type: 'forceChunk' }
      : fields;
  const response = await upload(cookie, kbId, [{ name, bytes: content }], uploadFields);
  expect(response.status).toBe(202);
  const job = response.body.jobs![0]!;
  await startWorker();
  const finished = await waitForJobStatus(cookie, job.id, ['succeeded', 'failed']);
  expect(finished.status).toBe('succeeded');
  await stopWorker();
  return { documentId: finished.document_id as string, uploadJob: finished };
}

describe('chunk editing, stale state and document reindex', () => {
  it('marks an edited chunk stale with recomputed hash, hides it from keyword/vector retrieval, then restores indexed with new content', async () => {
    const user = await login('chunkedit@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '分块编辑知识库');
    const originalText = '编辑前内容 ALPHAOLD 保留一段合成文本用于索引。';
    const { documentId } = await seedIndexedDocument(user.cookie, kbId, 'edit.md', originalText);

    const listed = await listChunks(user.cookie, documentId);
    expect(listed.status).toBe(200);
    expect(listed.body.items).toHaveLength(1);
    const original = listed.body.items![0]!;
    expect(original).toMatchObject({
      document_id: documentId,
      chunk_index: 0,
      text: originalText,
      enabled: true,
      index_status: 'indexed',
    });
    expect(original.metadata).toEqual({});
    expect(original.tags).toEqual([]);
    const originalRow = (await chunkRows(documentId))[0]!;
    expect(originalRow.embedding).toHaveLength(2048);

    const newText = '编辑后内容 BETANEW 更新后的合成文本，需要重新计算指纹与向量。';
    const patched = await patchChunk(user.cookie, original.id, { text: newText });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      id: original.id,
      text: newText,
      index_status: 'stale',
    });

    const staleRow = (await chunkRows(documentId))[0]!;
    expect(staleRow.text).toBe(newText);
    expect(staleRow.indexStatus).toBe('stale');
    expect(staleRow.embedding).toBeNull();
    expect(staleRow.contentHash).toBe(createHash('sha256').update(newText, 'utf8').digest('hex'));
    expect(staleRow.contentHash).not.toBe(originalRow.contentHash);
    expect(await keywordSearchIds(documentId, 'BETANEW')).toEqual([]);
    expect(await keywordSearchIds(documentId, 'ALPHAOLD')).toEqual([]);
    expect(await vectorSearchIds(documentId)).toEqual([]);

    const jobId = await latestReindexJob(documentId);
    const queued = await getJob(user.cookie, jobId);
    expect(queued).toMatchObject({
      source_type: 'reindex',
      status: 'queued',
      stage: 'embed',
      document_id: documentId,
    });

    await startWorker();
    const succeeded = await waitForJobStatus(user.cookie, jobId, ['succeeded', 'failed']);
    expect(succeeded).toMatchObject({
      status: 'succeeded',
      stage: 'index',
      progress: 100,
      error_code: null,
    });
    expect(embeddingServer.requests.at(-1)?.body).toMatchObject({
      input: [newText],
      dimensions: 2048,
    });

    const rebuilt = await chunkRows(documentId);
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0]).toMatchObject({
      id: original.id,
      indexStatus: 'indexed',
      text: newText,
      contentHash: staleRow.contentHash,
    });
    expect(rebuilt[0]!.embedding).toHaveLength(2048);
    expect(await keywordSearchIds(documentId, 'BETANEW')).toEqual([original.id]);
    expect(await vectorSearchIds(documentId)).toEqual([original.id]);
    const listedAfter = await listChunks(user.cookie, documentId);
    expect(listedAfter.body.items![0]).toMatchObject({
      text: newText,
      index_status: 'indexed',
    });
  });

  it('keeps enabled/tags edits rebuild-free and enforces origin, validation and cross-user isolation', async () => {
    const user = await login('chunkmeta@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '分块元数据知识库');
    const { documentId } = await seedIndexedDocument(
      user.cookie,
      kbId,
      'meta.md',
      '元数据编辑测试 METATOKEN 合成内容。',
    );
    const listed = await listChunks(user.cookie, documentId);
    const chunk = listed.body.items![0]!;
    const jobsBefore = await pool
      .query<{ count: number }>(
        'SELECT count(*)::int AS count FROM import_jobs WHERE document_id = $1',
        [documentId],
      )
      .then((result) => result.rows[0]!.count);

    const metadataPatch = await patchChunk(user.cookie, chunk.id, {
      enabled: false,
      tags: ['人工校对', '人工校对', '重点'],
    });
    expect(metadataPatch.status).toBe(200);
    expect(metadataPatch.body).toMatchObject({
      enabled: false,
      tags: ['人工校对', '重点'],
      index_status: 'indexed',
      text: chunk.text,
    });
    const jobsAfter = await pool
      .query<{ count: number }>(
        'SELECT count(*)::int AS count FROM import_jobs WHERE document_id = $1',
        [documentId],
      )
      .then((result) => result.rows[0]!.count);
    expect(jobsAfter).toBe(jobsBefore);
    expect(await keywordSearchIds(documentId, 'METATOKEN')).toEqual([]);

    const unknownField = await patchChunk(user.cookie, chunk.id, { index_status: 'indexed' });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error?.code).toBe('VALIDATION_FAILED');
    const missingOrigin = await patchChunk(
      user.cookie,
      chunk.id,
      { enabled: true },
      { origin: null },
    );
    expect(missingOrigin.status).toBe(403);
    const emptyBody = await patchChunk(user.cookie, chunk.id, {});
    expect(emptyBody.status).toBe(400);

    const other = await login('chunkmeta-other@example.test');
    await configureEmbeddingModel(other.cookie);
    const foreignList = await listChunks(other.cookie, documentId);
    expect(foreignList.status).toBe(404);
    expect(foreignList.body.error?.code).toBe('DOCUMENT_NOT_FOUND');
    const foreignPatch = await patchChunk(other.cookie, chunk.id, { enabled: true });
    expect(foreignPatch.status).toBe(404);
    expect(foreignPatch.body.error?.code).toBe('CHUNK_NOT_FOUND');
    const foreignReindex = await reindexDocument(other.cookie, documentId);
    expect(foreignReindex.status).toBe(404);
    expect(foreignReindex.body.error?.code).toBe('DOCUMENT_NOT_FOUND');
    const badId = await getChunksRoute(
      makeRequest('/api/v1/documents/not-a-uuid/chunks', { cookie: user.cookie }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    );
    expect(badId.status).toBe(400);
  });

  it('reindexes a document atomically: hides stale chunks, replays idempotency, replaces with new chunk parameters and searchable rows', async () => {
    const user = await login('reindexok@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '文档重建知识库');
    const { documentId } = await seedIndexedDocument(
      user.cookie,
      kbId,
      'reindex.md',
      multiParagraphSource(),
      { chunk_size: '200', chunk_overlap: '20' },
    );
    const oldRows = await chunkRows(documentId);
    expect(oldRows.length).toBeGreaterThanOrEqual(2);
    const oldIds = oldRows.map((row) => row.id);
    expect(oldRows.every((row) => row.indexStatus === 'indexed')).toBe(true);
    expect(await keywordSearchIds(documentId, 'SHAREDTOKEN')).toHaveLength(oldRows.length);

    const key = 'reindex-success-key-1';
    const accepted = await reindexDocument(
      user.cookie,
      documentId,
      { chunk_size: 400, chunk_overlap: 20 },
      { idempotencyKey: key },
    );
    expect(accepted.status).toBe(202);
    expect(accepted.body).toMatchObject({
      document_id: documentId,
      source_type: 'reindex',
      status: 'queued',
      stage: 'parse',
      progress: 0,
      retry_count: 0,
    });

    const processingDoc = await getDocumentBody(user.cookie, documentId);
    expect(processingDoc.body.status).toBe('processing');
    const hiddenRows = await chunkRows(documentId);
    expect(hiddenRows.map((row) => row.id)).toEqual(oldIds);
    expect(hiddenRows.every((row) => row.indexStatus === 'stale')).toBe(true);
    const hiddenList = await listChunks(user.cookie, documentId, '?page=1&page_size=1');
    expect(hiddenList.status).toBe(200);
    expect(hiddenList.body.items).toHaveLength(1);
    expect(hiddenList.body.pagination).toMatchObject({
      page: 1,
      page_size: 1,
      total: oldIds.length,
      has_more: true,
    });
    expect(hiddenList.body.items!.every((item) => item.index_status === 'stale')).toBe(true);
    expect(await keywordSearchIds(documentId, 'SHAREDTOKEN')).toEqual([]);
    expect(await vectorSearchIds(documentId)).toEqual([]);
    const blockedEdit = await patchChunk(user.cookie, oldIds[0]!, { enabled: false });
    expect(blockedEdit.status).toBe(409);
    expect(blockedEdit.body.error?.code).toBe('DOCUMENT_NOT_READY');

    const replay = await reindexDocument(
      user.cookie,
      documentId,
      { chunk_size: 400, chunk_overlap: 20 },
      { idempotencyKey: key },
    );
    expect(replay.status).toBe(202);
    expect(replay.body.id).toBe(accepted.body.id);
    const conflictKey = await reindexDocument(
      user.cookie,
      documentId,
      { chunk_size: 400, chunk_overlap: 21 },
      { idempotencyKey: key },
    );
    expect(conflictKey.status).toBe(409);
    expect(conflictKey.body.error?.code).toBe('IDEMPOTENCY_CONFLICT');
    const activeConflict = await reindexDocument(user.cookie, documentId, {
      chunk_size: 400,
      chunk_overlap: 20,
    });
    expect(activeConflict.status).toBe(409);
    expect(activeConflict.body.error?.code).toBe('CONFLICT');
    const jobCount = await pool
      .query<{ count: number }>(
        `SELECT count(*)::int AS count FROM import_jobs WHERE document_id = $1 AND source_type = 'reindex'`,
        [documentId],
      )
      .then((result) => result.rows[0]!.count);
    expect(jobCount).toBe(1);

    await startWorker();
    const succeeded = await waitForJobStatus(user.cookie, accepted.body.id, [
      'succeeded',
      'failed',
    ]);
    expect(succeeded).toMatchObject({
      status: 'succeeded',
      stage: 'index',
      progress: 100,
      error_code: null,
    });
    const docAfter = await getDocumentBody(user.cookie, documentId);
    expect(docAfter.body).toMatchObject({ status: 'indexed', error_code: null });
    const [docRow] = await getDb()
      .select({ parseConfig: documents.parseConfigJson, chunkCount: documents.chunkCount })
      .from(documents)
      .where(eq(documents.id, documentId));
    expect(docRow?.parseConfig).toMatchObject({ chunk_size: 400, chunk_overlap: 20 });
    const newRows = await chunkRows(documentId);
    expect(newRows.length).toBeLessThan(oldRows.length);
    expect(newRows.some((row) => oldIds.includes(row.id))).toBe(false);
    expect(newRows.every((row) => row.indexStatus === 'indexed')).toBe(true);
    expect(newRows.every((row) => row.embedding?.length === 2048)).toBe(true);
    expect(Number(docRow?.chunkCount)).toBe(newRows.length);
    expect(await keywordSearchIds(documentId, 'SHAREDTOKEN')).toHaveLength(newRows.length);
    expect(await vectorSearchIds(documentId)).toHaveLength(newRows.length);
    expect(embeddingServer.requests.every((request) => request.body.dimensions === 2048)).toBe(
      true,
    );
  });

  it('restores pre-reindex chunk states and searchability when rebuilding fails, then supports manual retry of the same job', async () => {
    const user = await login('reindexfail@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '重建失败恢复知识库');
    const { documentId } = await seedIndexedDocument(
      user.cookie,
      kbId,
      'failure.md',
      multiParagraphSource(),
      { chunk_size: '200', chunk_overlap: '20' },
    );
    const oldRows = await chunkRows(documentId);
    const oldIds = oldRows.map((row) => row.id);
    expect(oldRows.every((row) => row.indexStatus === 'indexed')).toBe(true);

    embeddingServer.setMode('fail');
    const accepted = await reindexDocument(user.cookie, documentId, {
      chunk_size: 400,
      chunk_overlap: 20,
    });
    expect(accepted.status).toBe(202);
    await startWorker();
    const failed = await waitForJobStatus(
      user.cookie,
      accepted.body.id,
      ['failed', 'succeeded'],
      25_000,
    );
    expect(failed).toMatchObject({
      status: 'failed',
      retry_count: 2,
      error_code: 'IMPORT_FAILED',
    });
    expect(failed.error_message).toContain('向量化失败');
    expect(failed.error_message).not.toContain(EMBEDDING_API_KEY);

    const docRestored = await getDocumentBody(user.cookie, documentId);
    expect(docRestored.body).toMatchObject({ status: 'indexed', error_code: null });
    const restoredRows = await chunkRows(documentId);
    expect(restoredRows.map((row) => row.id)).toEqual(oldIds);
    expect(restoredRows.every((row) => row.indexStatus === 'indexed')).toBe(true);
    expect(restoredRows.every((row) => row.embedding?.length === 2048)).toBe(true);
    expect(await keywordSearchIds(documentId, 'SHAREDTOKEN')).toHaveLength(oldIds.length);
    expect(await vectorSearchIds(documentId)).toHaveLength(oldIds.length);

    embeddingServer.setMode('ok');
    const retried = await retryJob(user.cookie, accepted.body.id);
    expect(retried.status).toBe(202);
    expect(retried.body).toMatchObject({
      id: accepted.body.id,
      document_id: documentId,
      source_type: 'reindex',
      status: 'queued',
      stage: 'parse',
      progress: 0,
      retry_count: 0,
      error_code: null,
    });
    const succeeded = await waitForJobStatus(user.cookie, accepted.body.id, [
      'succeeded',
      'failed',
    ]);
    expect(succeeded.status).toBe('succeeded');
    const replacedRows = await chunkRows(documentId);
    expect(replacedRows.length).toBeLessThan(oldRows.length);
    expect(replacedRows.some((row) => oldIds.includes(row.id))).toBe(false);
    expect(await keywordSearchIds(documentId, 'SHAREDTOKEN')).toHaveLength(replacedRows.length);
  });

  it('cancels a running reindex, aborts embedding and restores original chunks without leaking half-products', async () => {
    const user = await login('reindexcancel@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '重建取消知识库');
    const { documentId } = await seedIndexedDocument(
      user.cookie,
      kbId,
      'cancel.md',
      multiParagraphSource(),
      { chunk_size: '200', chunk_overlap: '20' },
    );
    const oldRows = await chunkRows(documentId);
    const oldIds = oldRows.map((row) => row.id);
    embeddingServer.setMode('hold');
    const accepted = await reindexDocument(user.cookie, documentId, {
      chunk_size: 400,
      chunk_overlap: 20,
    });
    expect(accepted.status).toBe(202);
    await startWorker();
    await embeddingServer.waitForHoldStart();
    const running = await getJob(user.cookie, accepted.body.id);
    expect(running).toMatchObject({ status: 'running', stage: 'embed' });
    expect((await getDocumentBody(user.cookie, documentId)).body.status).toBe('processing');
    expect((await chunkRows(documentId)).every((row) => row.indexStatus === 'stale')).toBe(true);

    const cancelled = await cancelJob(user.cookie, accepted.body.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    await embeddingServer.waitForHoldAbort();
    await waitFor(async () => (await getJob(user.cookie, accepted.body.id)).status === 'cancelled');

    const docRestored = await getDocumentBody(user.cookie, documentId);
    expect(docRestored.body).toMatchObject({ status: 'indexed', error_code: null });
    const restoredRows = await chunkRows(documentId);
    expect(restoredRows.map((row) => row.id)).toEqual(oldIds);
    expect(restoredRows.every((row) => row.indexStatus === 'indexed')).toBe(true);
    expect(await keywordSearchIds(documentId, 'SHAREDTOKEN')).toHaveLength(oldIds.length);
    expect(await vectorSearchIds(documentId)).toHaveLength(oldIds.length);
  });

  it('marks a failed edited chunk as failed while keeping its new text, then retries the same job to indexed', async () => {
    const user = await login('chunkfail@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '分块重建失败知识库');
    const { documentId } = await seedIndexedDocument(
      user.cookie,
      kbId,
      'chunk-fail.md',
      '初始文本 INITTOKEN 用于失败恢复验证。',
    );
    const listed = await listChunks(user.cookie, documentId);
    const chunk = listed.body.items![0]!;
    embeddingServer.setMode('fail');
    const newText = '失败后保留的新文本 FAILTOKEN 不参与检索，等待手动重新处理。';
    const patched = await patchChunk(user.cookie, chunk.id, { text: newText });
    expect(patched.status).toBe(200);
    expect(patched.body.index_status).toBe('stale');
    const jobId = await latestReindexJob(documentId);
    await startWorker();
    const failed = await waitForJobStatus(user.cookie, jobId, ['failed', 'succeeded'], 25_000);
    expect(failed).toMatchObject({
      status: 'failed',
      retry_count: 2,
      error_code: 'IMPORT_FAILED',
    });
    const failedRow = (await chunkRows(documentId))[0]!;
    expect(failedRow).toMatchObject({
      id: chunk.id,
      text: newText,
      indexStatus: 'failed',
      embedding: null,
    });
    expect((await getDocumentBody(user.cookie, documentId)).body.status).toBe('indexed');
    expect(await keywordSearchIds(documentId, 'FAILTOKEN')).toEqual([]);
    expect(await vectorSearchIds(documentId)).toEqual([]);

    embeddingServer.setMode('ok');
    const retried = await retryJob(user.cookie, jobId);
    expect(retried.status).toBe(202);
    expect(retried.body).toMatchObject({
      id: jobId,
      source_type: 'reindex',
      status: 'queued',
      stage: 'embed',
    });
    const succeeded = await waitForJobStatus(user.cookie, jobId, ['succeeded', 'failed']);
    expect(succeeded.status).toBe('succeeded');
    const rebuiltRow = (await chunkRows(documentId))[0]!;
    expect(rebuiltRow).toMatchObject({
      id: chunk.id,
      text: newText,
      indexStatus: 'indexed',
    });
    expect(rebuiltRow.embedding).toHaveLength(2048);
    expect(await keywordSearchIds(documentId, 'FAILTOKEN')).toEqual([chunk.id]);
  });

  it('keeps a previously unindexed document failed after a queued reindex is cancelled', async () => {
    const user = await login('reindexfailedbase@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '无原索引重建知识库');
    const response = await upload(user.cookie, kbId, [
      {
        name: 'corrupt.pdf',
        bytes: await import('node:fs/promises').then((fs) =>
          fs.readFile(resolve(process.cwd(), 'tests/fixtures/corrupt.pdf')),
        ),
      },
    ]);
    expect(response.status).toBe(202);
    const uploadJob = response.body.jobs![0]!;
    await startWorker();
    const failedUpload = await waitForJobStatus(user.cookie, uploadJob.id, ['failed'], 25_000);
    expect(failedUpload.status).toBe('failed');
    await stopWorker();
    const docId = failedUpload.document_id as string;
    const docBefore = await getDocumentBody(user.cookie, docId);
    expect(docBefore.body).toMatchObject({ status: 'failed', error_code: 'IMPORT_FAILED' });

    const accepted = await reindexDocument(user.cookie, docId, {
      chunk_size: 400,
      chunk_overlap: 20,
    });
    expect(accepted.status).toBe(202);
    expect((await getDocumentBody(user.cookie, docId)).body.status).toBe('processing');
    const cancelled = await cancelJob(user.cookie, accepted.body.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    const docAfter = await getDocumentBody(user.cookie, docId);
    expect(docAfter.body.status).toBe('failed');
    expect(docAfter.body.error_code).toBe('IMPORT_FAILED');
    expect(await chunkRows(docId)).toHaveLength(0);
  });
});
