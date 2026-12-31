import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as uploadDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/upload/route';
import { GET as getDocumentRoute } from '@/app/api/v1/documents/[id]/route';
import { GET as getImportJobRoute } from '@/app/api/v1/import-jobs/[id]/route';
import { POST as retryImportJobRoute } from '@/app/api/v1/import-jobs/[id]/retry/route';
import { POST as cancelImportJobRoute } from '@/app/api/v1/import-jobs/[id]/cancel/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb, getDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { chunks } from '@/lib/db/schema';
import { createImportWorker, type ImportWorkerHandle } from '@/lib/ingestion/import_worker';
import {
  closeImportQueue,
  enqueueImportJob,
  obliterateImportQueueForTests,
  recoverQueuedImportJobs,
} from '@/lib/ingestion/queue';
import { createLogger, resetLoggerForTests, setLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { startTestEmbeddingServer, type TestEmbeddingServer } from '../support/embedding_server';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.91';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-123456';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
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
  kb_id: string;
  document_id: string | null;
  status: string;
  stage: string;
  progress: number;
  retry_count: number;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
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
  } = {},
): Request {
  const headers = new Headers();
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

async function retryJob(
  cookie: string,
  jobId: string,
): Promise<{ status: number; body: ImportJobBody & { error?: { code: string } } }> {
  const response = await retryImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}/retry`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  return { status: response.status, body: (await response.json()) as ImportJobBody };
}

async function cancelJob(
  cookie: string,
  jobId: string,
): Promise<{ status: number; body: ImportJobBody & { error?: { code: string } } }> {
  const response = await cancelImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}/cancel`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  return { status: response.status, body: (await response.json()) as ImportJobBody };
}

async function getDocumentStatus(cookie: string, docId: string): Promise<number> {
  const response = await getDocumentRoute(makeRequest(`/api/v1/documents/${docId}`, { cookie }), {
    params: Promise.resolve({ id: docId }),
  });
  return response.status;
}

async function waitForJobStatus(
  cookie: string,
  jobId: string,
  statuses: string[],
): Promise<ImportJobBody> {
  return waitFor(async () => {
    const job = await getJob(cookie, jobId);
    return statuses.includes(job.status) ? job : null;
  });
}

async function startWorker(): Promise<void> {
  workerHandle = await createImportWorker({ concurrency: 2, startRecovery: false });
}

async function activeChunkCount(docId: string): Promise<number> {
  const rows = await getDb()
    .select({ id: chunks.id })
    .from(chunks)
    .where(and(eq(chunks.documentId, docId), eq(chunks.indexStatus, 'indexed')));
  return rows.length;
}

function captureLogs(): { text: () => string; restore: () => void } {
  const parts: Buffer[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      parts.push(Buffer.from(chunk));
      callback();
    },
  });
  setLoggerForTests(createLogger({ env: 'test', level: 'info', destination }));
  return {
    text: () => Buffer.concat(parts).toString('utf8'),
    restore: () => setLoggerForTests(undefined),
  };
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
  parsedRedis.pathname = '/13';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startTestEmbeddingServer();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 导入 Worker 测试';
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
  setLoggerForTests(undefined);
});

afterEach(async () => {
  setLoggerForTests(undefined);
  await workerHandle?.close();
  workerHandle = undefined;
  await closeImportQueue();
});

function longMarkdown(): string {
  return Array.from(
    { length: 4 },
    (_, index) =>
      `第${index + 1}段说明：RagBase 将原始资料解析为可检索分块，并通过真实 Embedding 服务写入固定 2048 维向量。` +
      '这一段用于验证固定窗口切分、逐批请求和 413 批量缩小后的顺序一致性，内容全部为合成测试文本，不包含真实资料。',
  ).join('\n\n');
}

describe('import worker pipeline', () => {
  it('DOC-01 uploads PDF/MD/DOCX, runs queued→running→succeeded and indexes 2048-dim chunks', async () => {
    embeddingServer.setMaxBatch(1);
    const user = await login('doc01@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'DOC-01 知识库');
    const mdBytes = longMarkdown();
    const docxBytes = await readFile(resolve(process.cwd(), 'tests/fixtures/sample.docx'));
    const pdfBytes = await readFile(resolve(process.cwd(), 'tests/fixtures/sample.pdf'));

    const uploadResponse = await upload(
      user.cookie,
      kbId,
      [
        { name: 'guide.md', bytes: mdBytes },
        { name: 'sample.docx', bytes: docxBytes },
        { name: 'sample.pdf', bytes: pdfBytes },
      ],
      {
        chunk_size: '200',
        chunk_overlap: '20',
        chunk_trigger_type: 'forceChunk',
        duplicate_policy: 'reject',
      },
    );
    expect(uploadResponse.status).toBe(202);
    const jobs = uploadResponse.body.jobs ?? [];
    expect(jobs).toHaveLength(3);
    expect(jobs.every((job) => job.status === 'queued' && job.stage === 'upload')).toBe(true);

    await startWorker();
    const succeeded = await Promise.all(
      jobs.map((job) => waitForJobStatus(user.cookie, job.id, ['succeeded', 'failed'])),
    );
    expect(succeeded.every((job) => job.status === 'succeeded')).toBe(true);
    for (const job of succeeded) {
      expect(job.stage).toBe('index');
      expect(job.progress).toBe(100);
      expect(job.retry_count).toBe(0);
      expect(job.error_code).toBeNull();
      expect(job.error_message).toBeNull();
      expect(job.started_at).toBeTruthy();
      expect(job.finished_at).toBeTruthy();
      expect(job.document_id).toBeTruthy();
      expect(await getDocumentStatus(user.cookie, job.document_id as string)).toBe(200);
      const rows = await getDb()
        .select({
          text: chunks.text,
          embedding: chunks.embedding,
          indexStatus: chunks.indexStatus,
        })
        .from(chunks)
        .where(eq(chunks.documentId, job.document_id as string));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.indexStatus === 'indexed')).toBe(true);
      expect(rows.every((row) => row.embedding?.length === 2048)).toBe(true);
    }
    const mdJob = succeeded[0]!;
    expect(await activeChunkCount(mdJob.document_id as string)).toBeGreaterThanOrEqual(2);
    const mdChunks = await getDb()
      .select({ text: chunks.text })
      .from(chunks)
      .where(eq(chunks.documentId, mdJob.document_id as string));
    expect(mdChunks.map((row) => row.text).join('')).toContain(
      'RagBase 将原始资料解析为可检索分块',
    );

    expect(embeddingServer.requests.length).toBeGreaterThanOrEqual(4);
    expect(
      embeddingServer.requests.every(
        (request) =>
          request.path === '/v1/embeddings' &&
          request.authorization === `Bearer ${EMBEDDING_API_KEY}` &&
          request.body.model === 'embed-local' &&
          request.body.dimensions === 2048,
      ),
    ).toBe(true);
    expect(embeddingServer.requests.some((request) => request.body.input?.length === 2)).toBe(true);
    expect(embeddingServer.requests.some((request) => request.body.input?.length === 1)).toBe(true);

    const retrySucceeded = await retryJob(user.cookie, mdJob.id);
    expect(retrySucceeded.status).toBe(409);
    expect(retrySucceeded.body.error?.code).toBe('IMPORT_NOT_RETRYABLE');

    await workerHandle?.close();
    workerHandle = undefined;
    const other = await login('doc01-other@example.test');
    const foreignGet = await getImportJobRoute(
      makeRequest(`/api/v1/import-jobs/${mdJob.id}`, { cookie: other.cookie }),
      { params: Promise.resolve({ id: mdJob.id }) },
    );
    expect(foreignGet.status).toBe(404);
    expect(((await foreignGet.json()) as { error: { code: string } }).error.code).toBe(
      'RESOURCE_NOT_FOUND',
    );
    const foreignCancel = await cancelJob(other.cookie, mdJob.id);
    expect(foreignCancel.status).toBe(404);
  });

  it('auto-retries a failed embedding task up to 2 times with 500ms/1500ms backoff and succeeds on attempt 3', async () => {
    embeddingServer.setFailCount(2);
    const user = await login('retry@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '自动重试知识库');
    const uploadResponse = await upload(user.cookie, kbId, [
      { name: 'short.md', bytes: '自动重试测试：单分块资料，用于验证最多三次尝试。' },
    ]);
    expect(uploadResponse.status).toBe(202);
    const job = uploadResponse.body.jobs![0]!;

    const startedAt = Date.now();
    await startWorker();
    const finished = await waitForJobStatus(user.cookie, job.id, ['succeeded', 'failed']);
    const elapsed = Date.now() - startedAt;

    expect(finished.status).toBe('succeeded');
    expect(finished.retry_count).toBe(2);
    expect(embeddingServer.requests).toHaveLength(3);
    expect(elapsed).toBeGreaterThanOrEqual(1800);
    expect(await activeChunkCount(finished.document_id as string)).toBeGreaterThan(0);
  });

  it('DOC-03 fails a corrupt PDF with persisted reason, zero chunks and the original file preserved', async () => {
    const user = await login('doc03@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '损坏文件知识库');
    const corrupt = await readFile(resolve(process.cwd(), 'tests/fixtures/corrupt.pdf'));
    const uploadResponse = await upload(user.cookie, kbId, [
      { name: 'corrupt.pdf', bytes: corrupt },
    ]);
    expect(uploadResponse.status).toBe(202);
    const job = uploadResponse.body.jobs![0]!;

    await startWorker();
    const failed = await waitForJobStatus(user.cookie, job.id, ['failed']);
    expect(failed.retry_count).toBe(2);
    expect(failed.error_code).toBe('IMPORT_FAILED');
    expect(failed.error_message).toBeTruthy();
    expect(failed.error_message).not.toContain('at ');
    expect(failed.finished_at).toBeTruthy();
    expect(embeddingServer.requests).toHaveLength(0);

    const [doc] = await pool
      .query<{
        status: string;
        error_code: string | null;
        error_message: string | null;
        chunk_count: number;
        oss_key: string;
      }>(
        'SELECT status, error_code, error_message, chunk_count, oss_key FROM documents WHERE id = $1',
        [job.document_id],
      )
      .then((result) => result.rows);
    expect(doc).toBeTruthy();
    expect(doc!.status).toBe('failed');
    expect(doc!.error_code).toBe('IMPORT_FAILED');
    expect(doc!.error_message).toBeTruthy();
    expect(doc!.chunk_count).toBe(0);
    expect(existsSync(resolve(STORAGE_ROOT, doc!.oss_key))).toBe(true);
    expect(await activeChunkCount(job.document_id as string)).toBe(0);

    const documentResponse = await getDocumentRoute(
      makeRequest(`/api/v1/documents/${job.document_id}`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: job.document_id as string }) },
    );
    expect(documentResponse.status).toBe(200);
    const documentBody = (await documentResponse.json()) as {
      status: string;
      error_code: string | null;
      error_message: string | null;
      chunk_count: number;
    };
    expect(documentBody).toMatchObject({
      status: 'failed',
      error_code: 'IMPORT_FAILED',
      chunk_count: 0,
    });
  });

  it('manual retry resets the same failed task, keeps the document/file and does not leak credentials', async () => {
    embeddingServer.setMode('fail');
    const logs = captureLogs();
    try {
      const user = await login('manualretry@example.test');
      await configureEmbeddingModel(user.cookie);
      const kbId = await createKb(user.cookie, '手动重试知识库');
      const uploadResponse = await upload(user.cookie, kbId, [
        { name: 'retry.md', bytes: '手动重试测试：保留原任务与原始文件，不新建重复资料。' },
      ]);
      expect(uploadResponse.status).toBe(202);
      const original = uploadResponse.body.jobs![0]!;

      await startWorker();
      const failed = await waitForJobStatus(user.cookie, original.id, ['failed']);
      expect(failed.retry_count).toBe(2);
      expect(failed.error_code).toBe('IMPORT_FAILED');
      expect(failed.error_message).toContain('向量化失败');
      expect(failed.error_message).not.toContain(EMBEDDING_API_KEY);
      expect(failed.error_message).not.toContain('secret body');
      expect(embeddingServer.requests).toHaveLength(3);
      const [docBefore] = (
        await pool.query<{ oss_key: string; status: string }>(
          'SELECT oss_key, status FROM documents WHERE id = $1',
          [original.document_id],
        )
      ).rows;
      expect(docBefore?.status).toBe('failed');
      expect(existsSync(resolve(STORAGE_ROOT, docBefore!.oss_key))).toBe(true);

      embeddingServer.setMode('ok');
      const retried = await retryJob(user.cookie, original.id);
      expect(retried.status).toBe(202);
      expect(retried.body.id).toBe(original.id);
      expect(retried.body.document_id).toBe(original.document_id);
      expect(retried.body.status).toBe('queued');
      expect(retried.body.stage).toBe('upload');
      expect(retried.body.progress).toBe(0);
      expect(retried.body.retry_count).toBe(0);
      expect(retried.body.error_code).toBeNull();
      expect(retried.body.error_message).toBeNull();
      expect(retried.body.started_at).toBeNull();
      expect(retried.body.finished_at).toBeNull();

      const succeeded = await waitForJobStatus(user.cookie, original.id, ['succeeded', 'failed']);
      expect(succeeded.status).toBe('succeeded');
      expect(succeeded.id).toBe(original.id);
      expect(succeeded.document_id).toBe(original.document_id);
      expect(succeeded.retry_count).toBe(0);
      expect(await activeChunkCount(original.document_id as string)).toBeGreaterThan(0);

      const [counts] = (
        await pool.query<{ documents: number; jobs: number }>(
          `SELECT
             (SELECT count(*)::int FROM documents WHERE user_id = $1) AS documents,
             (SELECT count(*)::int FROM import_jobs WHERE user_id = $1) AS jobs`,
          [user.user.id],
        )
      ).rows;
      expect(counts).toEqual({ documents: 1, jobs: 1 });
      const logText = logs.text();
      expect(logText).not.toContain(EMBEDDING_API_KEY);
      expect(logText).not.toContain('secret body');
    } finally {
      logs.restore();
    }
  });

  it('cancels a running embedding request, aborts upstream, leaves no chunks, and retry restores the same document', async () => {
    const user = await login('cancelrun@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '取消运行测试');
    embeddingServer.setMode('hold');
    const uploadResponse = await upload(user.cookie, kbId, [
      { name: 'held.md', bytes: longMarkdown() },
    ]);
    expect(uploadResponse.status).toBe(202);
    const job = uploadResponse.body.jobs![0]!;

    await startWorker();
    await embeddingServer.waitForHoldStart();
    const running = await getJob(user.cookie, job.id);
    expect(running.status).toBe('running');
    expect(running.stage).toBe('embed');

    const cancelled = await cancelJob(user.cookie, job.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(cancelled.body.finished_at).toBeTruthy();
    await embeddingServer.waitForHoldAbort();
    await waitFor(async () => (await getJob(user.cookie, job.id)).status === 'cancelled');
    expect(await getDocumentStatus(user.cookie, job.document_id as string)).toBe(404);
    expect(await activeChunkCount(job.document_id as string)).toBe(0);
    const [cancelledRow] = (
      await pool.query<{ status: string; document_id: string | null }>(
        'SELECT status, document_id FROM import_jobs WHERE id = $1',
        [job.id],
      )
    ).rows;
    expect(cancelledRow).toEqual({ status: 'cancelled', document_id: job.document_id });

    embeddingServer.setMode('ok');
    const retried = await retryJob(user.cookie, job.id);
    expect(retried.status).toBe(202);
    expect(retried.body.id).toBe(job.id);
    expect(retried.body.document_id).toBe(job.document_id);
    const succeeded = await waitForJobStatus(user.cookie, job.id, ['succeeded', 'failed']);
    expect(succeeded.status).toBe('succeeded');
    expect(await getDocumentStatus(user.cookie, job.document_id as string)).toBe(200);
    expect(await activeChunkCount(job.document_id as string)).toBeGreaterThan(0);
  });

  it('cancel queued task rolls back unindexed document and duplicate delivery does not revive it', async () => {
    const user = await login('cancelqueue@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '取消排队测试');
    const uploadResponse = await upload(user.cookie, kbId, [
      { name: 'queued.md', bytes: '排队取消测试：尚未开始解析的资料在取消后不可见。' },
    ]);
    expect(uploadResponse.status).toBe(202);
    const job = uploadResponse.body.jobs![0]!;
    expect((await getJob(user.cookie, job.id)).status).toBe('queued');

    const cancelled = await cancelJob(user.cookie, job.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(await getDocumentStatus(user.cookie, job.document_id as string)).toBe(404);
    expect(await activeChunkCount(job.document_id as string)).toBe(0);

    // Duplicate delivery after cancellation must skip and leave cancelled state intact.
    await enqueueImportJob(job.id);
    await startWorker();
    await new Promise((resolveWait) => setTimeout(resolveWait, 800));
    const after = await getJob(user.cookie, job.id);
    expect(after.status).toBe('cancelled');
    expect(await getDocumentStatus(user.cookie, job.document_id as string)).toBe(404);
    expect(await activeChunkCount(job.document_id as string)).toBe(0);

    const cancelAgain = await cancelJob(user.cookie, job.id);
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.error?.code).toBe('IMPORT_NOT_CANCELLABLE');
  });

  it('keeps queued jobs when enqueue fails and recovers them into BullMQ later', async () => {
    const user = await login('recover@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '队列恢复知识库');
    await closeImportQueue();
    process.env.REDIS_URL = 'redis://:synthetic_redis_password_123@127.0.0.1:1/13';
    resetServerConfigCacheForTests();

    const failedUpload = await upload(user.cookie, kbId, [
      { name: 'recover.md', bytes: '队列恢复测试：入队失败时保留可恢复的排队资料与任务。' },
    ]);
    expect(failedUpload.status).toBe(503);
    expect(failedUpload.body.error?.code).toBe('QUEUE_UNAVAILABLE');
    const persisted = (
      await pool.query<{
        job_id: string;
        job_status: string;
        doc_status: string;
        document_id: string;
      }>(
        `SELECT j.id AS job_id, j.status AS job_status, d.status AS doc_status, d.id AS document_id
         FROM import_jobs j JOIN documents d ON d.id = j.document_id
         WHERE j.user_id = $1`,
        [user.user.id],
      )
    ).rows;
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      job_status: 'queued',
      doc_status: 'pending',
    });

    await closeImportQueue();
    process.env.REDIS_URL = goodRedisUrl;
    resetServerConfigCacheForTests();
    const recovered = await recoverQueuedImportJobs({ staleBefore: new Date(Date.now() + 1000) });
    expect(recovered).toBe(1);
    await startWorker();
    const succeeded = await waitForJobStatus(user.cookie, persisted[0]!.job_id, [
      'succeeded',
      'failed',
    ]);
    expect(succeeded.status).toBe('succeeded');
    expect(await activeChunkCount(persisted[0]!.document_id)).toBeGreaterThan(0);
  });

  it('archives image uploads without parsing or calling embeddings', async () => {
    const user = await login('image@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, '图片存档知识库');
    const uploadResponse = await upload(user.cookie, kbId, [
      { name: 'diagram.png', bytes: PNG_BYTES },
    ]);
    expect(uploadResponse.status).toBe(202);
    const job = uploadResponse.body.jobs![0]!;
    await startWorker();
    const succeeded = await waitForJobStatus(user.cookie, job.id, ['succeeded', 'failed']);
    expect(succeeded.status).toBe('succeeded');
    expect(succeeded.progress).toBe(100);
    expect(embeddingServer.requests).toHaveLength(0);
    expect(await activeChunkCount(job.document_id as string)).toBe(0);
    const [doc] = (
      await pool.query<{ status: string; chunk_count: number }>(
        'SELECT status, chunk_count FROM documents WHERE id = $1',
        [job.document_id],
      )
    ).rows;
    expect(doc).toEqual({ status: 'indexed', chunk_count: 0 });
  });
});
