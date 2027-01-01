import { rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { GET as getKbRoute } from '@/app/api/v1/knowledge-bases/[id]/route';
import { POST as uploadDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/upload/route';
import { GET as getDocumentRoute } from '@/app/api/v1/documents/[id]/route';
import { GET as listChunksRoute } from '@/app/api/v1/documents/[id]/chunks/route';
import { GET as exportChunksRoute } from '@/app/api/v1/documents/[id]/chunks/export/route';
import { PATCH as patchChunkRoute } from '@/app/api/v1/chunks/[id]/route';
import { GET as getImportJobRoute } from '@/app/api/v1/import-jobs/[id]/route';
import { POST as retryImportJobRoute } from '@/app/api/v1/import-jobs/[id]/retry/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { createImportWorker, type ImportWorkerHandle } from '@/lib/ingestion/import_worker';
import { closeImportQueue, obliterateImportQueueForTests } from '@/lib/ingestion/queue';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { startTestEmbeddingServer, type TestEmbeddingServer } from '../support/embedding_server';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.97';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-b24a-123456';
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

interface JobBody {
  id: string;
  document_id: string | null;
  status: string;
  stage: string;
  progress: number;
  error_code: string | null;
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
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers);
  headers.set('x-real-ip', TEST_IP);
  headers.set('origin', ORIGIN);
  if (options.cookie) headers.set('cookie', options.cookie);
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
    makeRequest('/api/v1/auth/email-code', { method: 'POST', body: { email, purpose: 'login' } }),
  );
  expect(sendResponse.status).toBe(204);
  const code = sink.lastCode();
  const verifyResponse = await verifyEmailCodeRoute(
    makeRequest('/api/v1/auth/verify', { method: 'POST', body: { email, code } }),
  );
  expect(verifyResponse.status).toBe(200);
  const body = (await verifyResponse.json()) as { user: UserSession['user'] };
  return { cookie: sessionCookiePair(verifyResponse), user: body.user };
}

async function ensureEmbeddingModel(cookie: string): Promise<string> {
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
  return ((await modelResponse.json()) as { id: string }).id;
}

async function createKb(cookie: string, name: string): Promise<string> {
  const embeddingId = await ensureEmbeddingModel(cookie);
  const response = await createKbRoute(
    makeRequest('/api/v1/knowledge-bases', {
      method: 'POST',
      cookie,
      body: { name, embedding_model_id: embeddingId },
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function getJob(cookie: string, jobId: string): Promise<JobBody> {
  const response = await getImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}`, { cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as JobBody;
}

async function waitForJobStatus(
  cookie: string,
  jobId: string,
  statuses: string[],
): Promise<JobBody> {
  return waitFor(async () => {
    const job = await getJob(cookie, jobId);
    return statuses.includes(job.status) ? job : null;
  });
}

function uploadForm(name: string, text: string): FormData {
  const form = new FormData();
  form.append('files', new File([Buffer.from(text)], name, { type: 'text/markdown' }));
  form.append('duplicate_policy', 'reject');
  return form;
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set for integration tests');
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) throw new Error('REDIS_URL is required for integration tests');
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/14';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startTestEmbeddingServer();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase B24A 测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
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
});

afterEach(async () => {
  await workerHandle?.close();
  workerHandle = undefined;
  await closeImportQueue();
});

describe('B24A T72 导入失败重试', () => {
  it('上传→任务失败→走 retry 接口重新入队并成功入库，旧幂等键回放仍指向同一失败任务', async () => {
    embeddingServer.setMode('fail');
    const user = await login('b24a-retry@example.test');
    const kbId = await createKb(user.cookie, 'B24A 重试验证');
    const legacyKey = 'import-legacy-src-1-reject';
    const uploadResponse = await uploadDocumentsRoute(
      makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/upload`, {
        method: 'POST',
        cookie: user.cookie,
        form: uploadForm('重试验证资料.md', '导入失败后重试的验证正文内容。'),
        headers: { 'idempotency-key': legacyKey },
      }),
      { params: Promise.resolve({ id: kbId }) },
    );
    expect(uploadResponse.status).toBe(202);
    const uploadBody = (await uploadResponse.json()) as { jobs: JobBody[] };
    const original = uploadBody.jobs[0]!;

    workerHandle = await createImportWorker({ concurrency: 1, startRecovery: false });
    const failed = await waitForJobStatus(user.cookie, original.id, ['failed']);
    expect(failed.error_code).toBe('IMPORT_FAILED');

    // 旧前端用同一幂等键重提上传只会回放旧响应（仍是这个已失败任务），不会重新入队。
    const replayResponse = await uploadDocumentsRoute(
      makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/upload`, {
        method: 'POST',
        cookie: user.cookie,
        form: uploadForm('重试验证资料.md', '导入失败后重试的验证正文内容。'),
        headers: { 'idempotency-key': legacyKey },
      }),
      { params: Promise.resolve({ id: kbId }) },
    );
    expect(replayResponse.status).toBe(202);
    const replayBody = (await replayResponse.json()) as { jobs: JobBody[] };
    expect(replayBody.jobs[0]?.id).toBe(original.id);
    expect((await getJob(user.cookie, original.id)).status).toBe('failed');

    embeddingServer.setMode('ok');
    const retryResponse = await retryImportJobRoute(
      makeRequest(`/api/v1/import-jobs/${original.id}/retry`, {
        method: 'POST',
        cookie: user.cookie,
      }),
      { params: Promise.resolve({ id: original.id }) },
    );
    expect(retryResponse.status).toBe(202);
    const retried = (await retryResponse.json()) as JobBody;
    expect(retried.id).toBe(original.id);
    expect(retried.status).toBe('queued');

    const succeeded = await waitForJobStatus(user.cookie, original.id, ['succeeded', 'failed']);
    expect(succeeded.status).toBe('succeeded');
    expect(succeeded.document_id).toBe(original.document_id);

    const docResponse = await getDocumentRoute(
      makeRequest(`/api/v1/documents/${original.document_id}`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: original.document_id as string }) },
    );
    expect(docResponse.status).toBe(200);
    const doc = (await docResponse.json()) as { status: string; chunk_count: number };
    expect(doc.status).toBe('indexed');
    expect(doc.chunk_count).toBeGreaterThan(0);

    const mainRows = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM chunks
       WHERE document_id = $1 AND deleted_at IS NULL
         AND NOT (COALESCE(metadata_json->>'auto_index_kind', '') IN ('question','summary')
           AND COALESCE(metadata_json->>'auto_index_source_chunk', '') ~ '^[0-9]+$')`,
      [original.document_id],
    );
    expect(doc.chunk_count).toBe(mainRows.rows[0]?.count);
  });
});

describe('B24A T73 数据与索引分层', () => {
  it('分块接口过滤补充索引、计数真实、补充索引只读且导出不含补充索引', async () => {
    const user = await login('b24a-layers@example.test');
    const kbId = await createKb(user.cookie, 'B24A 分层验收');
    const docId = randomUUID();
    const mainA = randomUUID();
    const mainB = randomUUID();
    const aliasA = randomUUID();
    const aliasB = randomUUID();
    const aliasC = randomUUID();
    await pool.query(
      `INSERT INTO documents (id, user_id, kb_id, name, doc_type, format, mime_type, size_bytes, source, content_hash, raw_text, parse_config_json, status, chunk_count, tags, is_disabled)
       VALUES ($1,$2,$3,'分层说明.md','document','md','text/markdown',120,'upload',$4,'分层说明正文','{}'::jsonb,'indexed',2,'{}'::text[],false)`,
      [docId, user.user.id, kbId, 'b'.repeat(64)],
    );
    const chunkRows: Array<[string, number, string, Record<string, unknown>, boolean]> = [
      [mainA, 0, '主数据分块一：混合检索说明。', {}, true],
      [mainB, 1, '主数据分块二：补充索引提升召回。', {}, true],
      [
        aliasA,
        100001,
        '混合检索的召回路径有哪些？',
        { auto_index_kind: 'question', auto_index_source_chunk: 0 },
        true,
      ],
      [
        aliasB,
        100002,
        '摘要：说明混合检索的两路召回。',
        { auto_index_kind: 'summary', auto_index_source_chunk: 0 },
        true,
      ],
      [
        aliasC,
        100003,
        '补充索引的用途是什么？',
        { auto_index_kind: 'question', auto_index_source_chunk: 1 },
        true,
      ],
    ];
    for (const [id, idx, text, metadata, enabled] of chunkRows) {
      await pool.query(
        `INSERT INTO chunks (id, user_id, document_id, kb_id, chunk_index, text, token_count, tags, metadata_json, enabled, content_hash, index_status)
         VALUES ($1,$2,$3,$4,$5,$6,2,'{}'::text[],$7::jsonb,$8,$9,'indexed')`,
        [
          id,
          user.user.id,
          docId,
          kbId,
          idx,
          text,
          JSON.stringify(metadata),
          enabled,
          'c'.repeat(64),
        ],
      );
    }

    const listResponse = await listChunksRoute(
      makeRequest(`/api/v1/documents/${docId}/chunks?page=1&page_size=100`, {
        cookie: user.cookie,
      }),
      { params: Promise.resolve({ id: docId }) },
    );
    expect(listResponse.status).toBe(200);
    const list = (await listResponse.json()) as {
      items: Array<{ id: string }>;
      indexes: Array<{ id: string }>;
      index_total: number;
      pagination: { total: number };
    };
    expect(list.items.map((item) => item.id)).toEqual([mainA, mainB]);
    expect(list.indexes.map((item) => item.id)).toEqual([aliasA, aliasB, aliasC]);
    expect(list.index_total).toBe(3);
    expect(list.pagination.total).toBe(2);

    const kbResponse = await getKbRoute(
      makeRequest(`/api/v1/knowledge-bases/${kbId}`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: kbId }) },
    );
    expect(kbResponse.status).toBe(200);
    expect(((await kbResponse.json()) as { chunk_count: number }).chunk_count).toBe(2);

    const patchAlias = await patchChunkRoute(
      makeRequest(`/api/v1/chunks/${aliasA}`, {
        method: 'PATCH',
        cookie: user.cookie,
        body: { text: '试图编辑补充索引' },
      }),
      { params: Promise.resolve({ id: aliasA }) },
    );
    expect(patchAlias.status).toBe(409);
    expect(((await patchAlias.json()) as { error: { code: string } }).error.code).toBe(
      'CHUNK_READONLY',
    );
    const aliasAfter = await pool.query<{ text: string }>('SELECT text FROM chunks WHERE id = $1', [
      aliasA,
    ]);
    expect(aliasAfter.rows[0]?.text).toBe('混合检索的召回路径有哪些？');

    const exportResponse = await exportChunksRoute(
      makeRequest(`/api/v1/documents/${docId}/chunks/export`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: docId }) },
    );
    expect(exportResponse.status).toBe(200);
    const workbookText = Buffer.from(await exportResponse.arrayBuffer()).toString('utf8');
    expect(workbookText).toContain('主数据分块一');
    expect(workbookText).toContain('主数据分块二');
    expect(workbookText).not.toContain('混合检索的召回路径有哪些');
    expect(workbookText).not.toContain('摘要：说明混合检索的两路召回');
  });
});
