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
import {
  GET as getChunksRoute,
  POST as createChunkRoute,
} from '@/app/api/v1/documents/[id]/chunks/route';
import { POST as reindexDocumentRoute } from '@/app/api/v1/documents/[id]/reindex/route';
import { DELETE as deleteChunkRoute } from '@/app/api/v1/chunks/[id]/route';
import { POST as createChunkIndexRoute } from '@/app/api/v1/chunks/[id]/indexes/route';
import {
  PATCH as patchChunkIndexRoute,
  DELETE as deleteChunkIndexRoute,
} from '@/app/api/v1/chunks/[id]/indexes/[indexId]/route';
import { GET as getImportJobRoute } from '@/app/api/v1/import-jobs/[id]/route';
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
const TEST_IP = '203.0.113.93';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-b24c-123456';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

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
  document_id: string | null;
  source_type: string;
  status: string;
  stage: string;
  progress: number;
  error_code: string | null;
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

interface ChunkListBody {
  items: ChunkBody[];
  indexes: ChunkBody[];
  index_total: number;
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}

interface ChunkCreateBody {
  items: ChunkBody[];
  indexes: ChunkBody[];
  chunk_count: number;
  error?: { code: string; message: string };
}

function sessionCookiePair(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith('session=') || item.startsWith('__Secure-session='));
  if (!cookie) throw new Error('Response did not set a session cookie');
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
  } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', TEST_IP);
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.origin !== null) headers.set('origin', options.origin ?? ORIGIN);
  if (options.form) {
    return new Request(`${ORIGIN}${path}`, {
      method: options.method ?? 'POST',
      headers,
      body: options.form,
    });
  }
  if (options.body !== undefined) headers.set('content-type', 'application/json');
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
      if (value) return value;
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

function buildUploadForm(
  files: Array<{ name: string; bytes: Buffer | string; type?: string }>,
  fields: Record<string, string> = {},
): FormData {
  const form = new FormData();
  for (const file of files) {
    const bytes = typeof file.bytes === 'string' ? Buffer.from(file.bytes) : file.bytes;
    form.append(
      'files',
      new File([Uint8Array.from(bytes)], file.name, {
        type: file.type ?? 'application/octet-stream',
      }),
    );
  }
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

async function upload(
  cookie: string,
  kbId: string,
  files: Array<{ name: string; bytes: Buffer | string; type?: string }>,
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

async function getDocumentBody(cookie: string, documentId: string) {
  const response = await getDocumentRoute(
    makeRequest(`/api/v1/documents/${documentId}`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as { status?: string; chunk_count?: number },
  };
}

async function listChunks(
  cookie: string,
  documentId: string,
): Promise<{ status: number; body: ChunkListBody & { error?: { code: string } } }> {
  const response = await getChunksRoute(
    makeRequest(`/api/v1/documents/${documentId}/chunks`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as ChunkListBody & { error?: { code: string } },
  };
}

async function seedIndexedDocument(
  cookie: string,
  kbId: string,
  name: string,
  content: string,
  fields: Record<string, string> = {},
): Promise<string> {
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
  return finished.document_id as string;
}

async function chunkRows(documentId: string) {
  return getDb()
    .select()
    .from(chunks)
    .where(and(eq(chunks.documentId, documentId), isNull(chunks.deletedAt)))
    .orderBy(asc(chunks.chunkIndex));
}

async function reindex(
  cookie: string,
  documentId: string,
  body: unknown,
): Promise<{ status: number; body: ImportJobBody & { error?: { code: string } } }> {
  const response = await reindexDocumentRoute(
    makeRequest(`/api/v1/documents/${documentId}/reindex`, { method: 'POST', cookie, body }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return {
    status: response.status,
    body: (await response.json()) as ImportJobBody & { error?: { code: string } },
  };
}

let userSeq = 0;
async function loginUser(prefix: string): Promise<UserSession> {
  userSeq += 1;
  const user = await login(`${prefix}${userSeq}@example.test`);
  await ensureEmbeddingModel(user.cookie);
  return user;
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set for integration tests');
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) throw new Error('REDIS_URL is required for integration tests');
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
  process.env.APP_NAME = 'RagBase B24C 分块测试';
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

describe('B24C 训练参数重训、分块/索引删除与新增数据', () => {
  it('reindex persists the full retrain parameters and rebuilds chunks with the new chunk settings', async () => {
    const user = await loginUser('b24c-retrain');
    const kbId = await createKb(user.cookie, '重训参数知识库');
    const paragraphs = Array.from(
      { length: 7 },
      (_, index) =>
        `第${index + 1}段 RETRAINTOKEN 这里是一段用于验证按新训练参数重建分块的长文本，包含足够的长度确保不同分块大小产生不同数量的分块结果。`,
    ).join('\nRETRAINSPLIT\n');
    const documentId = await seedIndexedDocument(user.cookie, kbId, 'retrain.md', paragraphs);
    const oldRows = await chunkRows(documentId);
    expect(oldRows.length).toBeGreaterThanOrEqual(1);

    const params = {
      training_type: 'chunk',
      chunk_setting_mode: 'custom',
      chunk_size: 300,
      chunk_overlap: 30,
      chunk_trigger_type: 'forceChunk',
      chunk_trigger_min_size: 500,
      index_prefix_title: true,
      auto_indexes: false,
      image_index: false,
      chunk_split_mode: 'char',
      chunk_splitter: 'RETRAINSPLIT',
      pre_clean_space: true,
      pre_remove_url: true,
      pre_trim_empty: false,
      custom_pdf_parse: true,
    };
    const accepted = await reindex(user.cookie, documentId, params);
    expect(accepted.status).toBe(202);

    await startWorker();
    const finished = await waitForJobStatus(user.cookie, accepted.body.id, ['succeeded', 'failed']);
    expect(finished.status).toBe('succeeded');

    const [docRow] = await getDb()
      .select({ parseConfig: documents.parseConfigJson, chunkCount: documents.chunkCount })
      .from(documents)
      .where(eq(documents.id, documentId));
    expect(docRow?.parseConfig).toMatchObject(params);
    const newRows = await chunkRows(documentId);
    expect(newRows.length).toBeGreaterThan(oldRows.length);
    expect(newRows.some((row) => oldRows.some((old) => old.id === row.id))).toBe(false);
    expect(newRows.every((row) => row.indexStatus === 'indexed')).toBe(true);
    expect(Number(docRow?.chunkCount)).toBe(newRows.length);
    const listed = await listChunks(user.cookie, documentId);
    expect(listed.body.pagination.total).toBe(newRows.length);
    const docAfter = await getDocumentBody(user.cookie, documentId);
    expect(docAfter.body).toMatchObject({ status: 'indexed', chunk_count: newRows.length });
  });

  it('creates data with custom indexes, adds/updates/deletes indexes and soft-deletes chunks with recalculated counts', async () => {
    const user = await loginUser('b24c-chunks');
    const kbId = await createKb(user.cookie, '分块索引知识库');
    const documentId = await seedIndexedDocument(
      user.cookie,
      kbId,
      'chunks.md',
      '原始数据 ALPHATOKEN 一段用于编辑与删除的合成内容。',
    );
    const initial = await listChunks(user.cookie, documentId);
    expect(initial.body.items).toHaveLength(1);
    expect(initial.body.index_total).toBe(0);
    const first = initial.body.items[0]!;

    const createdResponse = await createChunkRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks`, {
        method: 'POST',
        cookie: user.cookie,
        body: {
          text: '新增数据 NEWTOKEN 自定义索引测试内容。',
          indexes: [{ type: 'custom', text: '自定义索引一' }, { text: '自定义索引二' }],
        },
      }),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as ChunkCreateBody;
    expect(created.chunk_count).toBe(2);
    expect(created.items).toHaveLength(1);
    expect(created.indexes).toHaveLength(2);
    const added = created.items[0]!;
    expect(added.chunk_index).toBe(1);
    expect(added.metadata).toEqual({});
    for (const index of created.indexes) {
      expect(index.metadata).toMatchObject({
        auto_index_kind: 'custom',
        auto_index_source_chunk: 1,
      });
      expect(index.index_status).toBe('indexed');
    }
    expect(created.indexes.map((item) => item.chunk_index).every((value) => value >= 100001)).toBe(
      true,
    );

    // Invalid create requests
    const blankText = await createChunkRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks`, {
        method: 'POST',
        cookie: user.cookie,
        body: { text: '   ' },
      }),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(blankText.status).toBe(400);
    const tooManyIndexes = await createChunkRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks`, {
        method: 'POST',
        cookie: user.cookie,
        body: {
          text: '超限索引',
          indexes: Array.from({ length: 6 }, (_, index) => ({ text: `索引-${index}` })),
        },
      }),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(tooManyIndexes.status).toBe(400);

    // POST index under first main chunk
    const addIndexResponse = await createChunkIndexRoute(
      makeRequest(`/api/v1/chunks/${first.id}/indexes`, {
        method: 'POST',
        cookie: user.cookie,
        body: { type: 'custom', text: '手动新增索引' },
      }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(addIndexResponse.status).toBe(201);
    const addedIndex = (await addIndexResponse.json()) as ChunkBody;
    expect(addedIndex.text).toBe('手动新增索引');
    expect(addedIndex.metadata).toMatchObject({
      auto_index_kind: 'custom',
      auto_index_source_chunk: 0,
    });

    const afterAdd = await listChunks(user.cookie, documentId);
    expect(afterAdd.body.pagination.total).toBe(2);
    expect(afterAdd.body.index_total).toBe(3);
    expect(afterAdd.body.indexes).toHaveLength(3);

    // PATCH index
    const requestsBefore = embeddingServer.requests.length;
    const patchIndexResponse = await patchChunkIndexRoute(
      makeRequest(`/api/v1/chunks/${first.id}/indexes/${addedIndex.id}`, {
        method: 'PATCH',
        cookie: user.cookie,
        body: { text: '更新后的索引文本' },
      }),
      { params: Promise.resolve({ id: first.id, indexId: addedIndex.id }) },
    );
    expect(patchIndexResponse.status).toBe(200);
    const patchedIndex = (await patchIndexResponse.json()) as ChunkBody;
    expect(patchedIndex).toMatchObject({
      id: addedIndex.id,
      text: '更新后的索引文本',
      index_status: 'indexed',
    });
    expect(embeddingServer.requests.length).toBeGreaterThan(requestsBefore);

    // DELETE index
    const removeIndexResponse = await deleteChunkIndexRoute(
      makeRequest(`/api/v1/chunks/${first.id}/indexes/${addedIndex.id}`, {
        method: 'DELETE',
        cookie: user.cookie,
      }),
      { params: Promise.resolve({ id: first.id, indexId: addedIndex.id }) },
    );
    expect(removeIndexResponse.status).toBe(200);
    expect(await removeIndexResponse.json()).toEqual({ chunk_count: 2 });
    const afterIndexDelete = await listChunks(user.cookie, documentId);
    expect(afterIndexDelete.body.pagination.total).toBe(2);
    expect(afterIndexDelete.body.index_total).toBe(2);

    // DELETE main chunk (also soft-deletes its custom indexes)
    const deleteChunkResponse = await deleteChunkRoute(
      makeRequest(`/api/v1/chunks/${added.id}`, { method: 'DELETE', cookie: user.cookie }),
      { params: Promise.resolve({ id: added.id }) },
    );
    expect(deleteChunkResponse.status).toBe(200);
    expect(await deleteChunkResponse.json()).toEqual({ chunk_count: 1 });
    const afterChunkDelete = await listChunks(user.cookie, documentId);
    expect(afterChunkDelete.body.pagination.total).toBe(1);
    expect(afterChunkDelete.body.index_total).toBe(0);
    expect(afterChunkDelete.body.indexes).toHaveLength(0);
    expect(afterChunkDelete.body.items[0]!.id).toBe(first.id);
    const softDeleted = await pool.query<{ id: string; deleted_at: Date | null }>(
      `SELECT id, deleted_at FROM chunks WHERE document_id = $1 ORDER BY created_at`,
      [documentId],
    );
    for (const row of softDeleted.rows) {
      if (row.id === first.id) expect(row.deleted_at).toBeNull();
      else expect(row.deleted_at).not.toBeNull();
    }
    const docAfter = await getDocumentBody(user.cookie, documentId);
    expect(docAfter.body.chunk_count).toBe(1);

    // Cross-user isolation and origin check
    const other = await loginUser('b24c-other');
    const foreignDelete = await deleteChunkRoute(
      makeRequest(`/api/v1/chunks/${first.id}`, { method: 'DELETE', cookie: other.cookie }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(foreignDelete.status).toBe(404);
    const missingOrigin = await deleteChunkRoute(
      makeRequest(`/api/v1/chunks/${first.id}`, {
        method: 'DELETE',
        cookie: user.cookie,
        origin: null,
      }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(missingOrigin.status).toBe(403);
  });

  it('appends images to an image document via multipart and rejects non-image documents', async () => {
    const user = await loginUser('b24c-image');
    const kbId = await createKb(user.cookie, '图片新增知识库');
    const uploadResponse = await upload(user.cookie, kbId, [
      { name: 'diagram.png', bytes: PNG_BYTES, type: 'image/png' },
    ]);
    expect(uploadResponse.status).toBe(202);
    const uploadJob = uploadResponse.body.jobs![0]!;
    await startWorker();
    const finished = await waitForJobStatus(user.cookie, uploadJob.id, ['succeeded', 'failed']);
    expect(finished.status).toBe('succeeded');
    await stopWorker();
    const documentId = finished.document_id as string;
    const docBefore = await getDocumentBody(user.cookie, documentId);
    expect(docBefore.body).toMatchObject({ status: 'indexed', chunk_count: 0 });

    const form = new FormData();
    form.append(
      'files',
      new File([Uint8Array.from(PNG_BYTES)], 'photo-a.png', { type: 'image/png' }),
    );
    form.append(
      'files',
      new File([Uint8Array.from(JPEG_BYTES)], 'photo-b.jpg', { type: 'image/jpeg' }),
    );
    const insertedResponse = await createChunkRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks`, {
        method: 'POST',
        cookie: user.cookie,
        form,
      }),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(insertedResponse.status).toBe(201);
    const inserted = (await insertedResponse.json()) as ChunkCreateBody;
    expect(inserted.chunk_count).toBe(2);
    expect(inserted.items).toHaveLength(2);
    expect(inserted.indexes).toEqual([]);
    expect(inserted.items.map((item) => item.text)).toEqual(['photo-a.png', 'photo-b.jpg']);
    for (const item of inserted.items) {
      expect(item.metadata).toMatchObject({
        image_chunk: true,
        image_name: item.text,
        mime_type: item.text.endsWith('.png') ? 'image/png' : 'image/jpeg',
      });
      expect(String(item.metadata.image_key)).toMatch(/\.(png|jpg)$/);
      expect(item.index_status).toBe('indexed');
    }
    const listed = await listChunks(user.cookie, documentId);
    expect(listed.body.pagination.total).toBe(2);
    expect((await getDocumentBody(user.cookie, documentId)).body.chunk_count).toBe(2);

    const tooManyForm = new FormData();
    for (let index = 0; index < 6; index += 1) {
      tooManyForm.append(
        'files',
        new File([Uint8Array.from(PNG_BYTES)], `extra-${index}.png`, { type: 'image/png' }),
      );
    }
    const tooManyResponse = await createChunkRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks`, {
        method: 'POST',
        cookie: user.cookie,
        form: tooManyForm,
      }),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(tooManyResponse.status).toBe(400);

    // Non-image document rejects multipart image inserts
    const textDocumentId = await seedIndexedDocument(
      user.cookie,
      kbId,
      'plain.md',
      '普通文本资料，不支持新增图片。',
    );
    const nonImageForm = new FormData();
    nonImageForm.append(
      'files',
      new File([Uint8Array.from(PNG_BYTES)], 'photo-c.png', { type: 'image/png' }),
    );
    const nonImageResponse = await createChunkRoute(
      makeRequest(`/api/v1/documents/${textDocumentId}/chunks`, {
        method: 'POST',
        cookie: user.cookie,
        form: nonImageForm,
      }),
      { params: Promise.resolve({ id: textDocumentId }) },
    );
    expect(nonImageResponse.status).toBe(400);
  });
});
