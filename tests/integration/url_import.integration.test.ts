import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as importUrlRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/import-url/route';
import { GET as getDocumentRoute } from '@/app/api/v1/documents/[id]/route';
import { GET as getChunksRoute } from '@/app/api/v1/documents/[id]/chunks/route';
import { GET as getImportJobRoute } from '@/app/api/v1/import-jobs/[id]/route';
import { POST as retryImportJobRoute } from '@/app/api/v1/import-jobs/[id]/retry/route';
import { POST as cancelImportJobRoute } from '@/app/api/v1/import-jobs/[id]/cancel/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { createImportWorker, type ImportWorkerHandle } from '@/lib/ingestion/import_worker';
import { closeImportQueue, obliterateImportQueueForTests } from '@/lib/ingestion/queue';
import {
  createUrlDocumentFetcher,
  type UrlDocumentFetcher,
  type UrlDocumentFetcherOptions,
} from '@/lib/ingestion/url_fetcher';
import { isForbiddenIpAddress } from '@/lib/ingestion/url_policy';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { startTestEmbeddingServer, type TestEmbeddingServer } from '../support/embedding_server';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.93';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-url-123456';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');
const HTML_BODY =
  '<html><head><title>网页导入指南</title></head><body><article><h1>RAGBASE_URL_CONTENT</h1><p>这是一段用于 URL 导入集成的合成网页正文，包含可检索内容。</p></article></body></html>';

let sink: SmtpSink;
let embeddingServer: TestEmbeddingServer;
let urlServer: Server;
let urlServerPort = 0;
let pool: Pool;
let testDatabaseUrl = '';
let goodRedisUrl = '';
let workerHandle: ImportWorkerHandle | undefined;
let retryMode: 'pdf' | 'html' = 'pdf';
let slowReady = false;
const urlRequests: Array<{ path: string; host: string }> = [];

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
}

interface ImportUrlResponse {
  jobs?: ImportJobBody[];
  error?: { code: string; message: string };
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

async function importUrls(
  cookie: string,
  kbId: string,
  body: unknown,
  options: { idempotencyKey?: string; origin?: string | null } = {},
): Promise<{ status: number; body: ImportUrlResponse }> {
  const headers: Record<string, string> = {};
  if (options.idempotencyKey) {
    headers['idempotency-key'] = options.idempotencyKey;
  }
  const response = await importUrlRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/import-url`, {
      method: 'POST',
      cookie,
      body,
      headers,
      ...(options.origin !== undefined ? { origin: options.origin } : {}),
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  return { status: response.status, body: (await response.json()) as ImportUrlResponse };
}

async function getJob(cookie: string, jobId: string): Promise<ImportJobBody> {
  const response = await getImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}`, { cookie }),
    {
      params: Promise.resolve({ id: jobId }),
    },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ImportJobBody;
}

async function waitForJob(
  cookie: string,
  jobId: string,
  statuses = ['succeeded', 'failed'],
): Promise<ImportJobBody> {
  return waitFor(async () => {
    const job = await getJob(cookie, jobId);
    return statuses.includes(job.status) ? job : null;
  });
}

async function getDocument(cookie: string, documentId: string): Promise<Record<string, unknown>> {
  const response = await getDocumentRoute(
    makeRequest(`/api/v1/documents/${documentId}`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

async function listChunks(
  cookie: string,
  documentId: string,
): Promise<Array<{ text: string; index_status: string }>> {
  const response = await getChunksRoute(
    makeRequest(`/api/v1/documents/${documentId}/chunks`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    items: Array<{ text: string; index_status: string }>;
  };
  return body.items;
}

async function retryJob(cookie: string, jobId: string): Promise<number> {
  const response = await retryImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}/retry`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  return response.status;
}

async function cancelJob(cookie: string, jobId: string): Promise<number> {
  const response = await cancelImportJobRoute(
    makeRequest(`/api/v1/import-jobs/${jobId}/cancel`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id: jobId }) },
  );
  return response.status;
}

function testResolver(host: string): Promise<Array<{ address: string; family: 4 | 6 }>> {
  if (host === 'public.example.test') {
    return Promise.resolve([{ address: '127.0.0.1', family: 4 }]);
  }
  return Promise.resolve([]);
}

function makeTestFetcher(overrides: UrlDocumentFetcherOptions = {}): UrlDocumentFetcher {
  return createUrlDocumentFetcher({
    resolveHostname: testResolver,
    isAddressAllowed: (address, hostname) => {
      if (hostname === 'public.example.test') {
        return address === '127.0.0.1';
      }
      return !isForbiddenIpAddress(address);
    },
    timeoutMs: 2_000,
    ...overrides,
  });
}

async function startWorker(urlFetcher: UrlDocumentFetcher): Promise<void> {
  workerHandle = await createImportWorker({
    concurrency: 1,
    startRecovery: false,
    urlFetcher,
  });
}

function pageUrl(path: string): string {
  return `http://public.example.test:${urlServerPort}${path}`;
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
  parsedRedis.pathname = '/11';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startTestEmbeddingServer();
  urlServer = createServer((req, res) => {
    const path = req.url ?? '/';
    urlRequests.push({ path, host: req.headers.host ?? '' });
    if (path === '/article') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(HTML_BODY);
      return;
    }
    if (path === '/redirect-safe') {
      res.statusCode = 302;
      res.setHeader('location', '/article');
      res.end();
      return;
    }
    if (path === '/redirect-meta') {
      res.statusCode = 302;
      res.setHeader('location', 'http://169.254.169.254/latest/meta-data/');
      res.end();
      return;
    }
    if (path === '/retry-page') {
      res.statusCode = 200;
      if (retryMode === 'pdf') {
        res.setHeader('content-type', 'application/pdf');
        res.end(Buffer.from('%PDF-1.7 synthetic'));
      } else {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(HTML_BODY);
      }
      return;
    }
    if (path === '/too-large') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<html><body>${'large-token '.repeat(200)}</body></html>`);
      return;
    }
    if (path === '/slow') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (slowReady) {
        res.end(HTML_BODY);
        return;
      }
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.end(HTML_BODY);
        }
      }, 1_000);
      res.on('close', () => clearTimeout(timer));
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise<void>((resolveListen) => urlServer.listen(0, '127.0.0.1', resolveListen));
  urlServerPort = (urlServer.address() as AddressInfo).port;

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase URL 导入测试';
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
  urlServer.closeAllConnections();
  await new Promise<void>((resolveClose, rejectClose) => {
    urlServer.close((error) => (error ? rejectClose(error) : resolveClose()));
  });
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
  retryMode = 'pdf';
  slowReady = false;
  urlRequests.length = 0;
  await resetTestDatabase(pool);
  await flushRedis();
  await obliterateImportQueueForTests();
  sink.clear();
  embeddingServer.reset();
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  process.env.REDIS_URL = goodRedisUrl;
  process.env.QUOTA_MAX_DOCUMENTS = '20';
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

describe('URL import API and SSRF protection', () => {
  it('validates origin, ownership, dangerous URLs, quota and Idempotency-Key replay atomically', async () => {
    const user = await login('urlapi@example.test');
    const other = await login('urlother@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 导入知识库');

    const noOrigin = await importUrls(
      user.cookie,
      kbId,
      { urls: ['https://example.com/a'] },
      { origin: null },
    );
    expect(noOrigin.status).toBe(403);

    for (const forbiddenUrl of [
      'http://127.0.0.1/private',
      'http://[::1]/admin',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost/secret',
      'file:///etc/passwd',
      'https://user:pass@example.com/',
    ]) {
      const rejected = await importUrls(user.cookie, kbId, { urls: [forbiddenUrl] });
      expect(rejected.status, forbiddenUrl).toBe(400);
      expect(rejected.body.error?.code, forbiddenUrl).toBe('URL_FORBIDDEN');
    }
    const invalid = await importUrls(user.cookie, kbId, {
      urls: ['https://example.com/a'],
      extra: true,
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error?.code).toBe('VALIDATION_FAILED');
    expect(
      (
        await importUrls(user.cookie, kbId, {
          urls: ['https://example.com/a', 'https://example.com/a'],
        })
      ).status,
    ).toBe(400);

    const foreign = await importUrls(other.cookie, kbId, { urls: ['https://example.com/a'] });
    expect(foreign.status).toBe(404);
    expect(foreign.body.error?.code).toBe('KB_NOT_FOUND');

    const docCountBefore = await pool.query<{ count: string }>(
      'SELECT count(*) FROM documents WHERE user_id = $1',
      [user.user.id],
    );
    expect(docCountBefore.rows[0]?.count).toBe('0');

    const body = { urls: ['https://example.com/docs/a#frag', 'https://example.com/docs/b'] };
    const created = await importUrls(user.cookie, kbId, body, {
      idempotencyKey: 'url-import-key-1',
    });
    expect(created.status).toBe(202);
    expect(created.body.jobs).toHaveLength(2);
    for (const job of created.body.jobs ?? []) {
      expect(job).toMatchObject({
        status: 'queued',
        stage: 'parse',
        progress: 0,
        source_type: 'url',
      });
      const docResult = await pool.query<{
        source: string;
        source_ref: string;
        doc_type: string;
        format: string;
        status: string;
      }>('SELECT source, source_ref, doc_type, format, status FROM documents WHERE id = $1', [
        job.document_id,
      ]);
      const doc = docResult.rows[0];
      expect(doc).toMatchObject({
        source: 'url',
        doc_type: 'website',
        format: 'html',
        status: 'pending',
      });
      expect(['https://example.com/docs/a', 'https://example.com/docs/b']).toContain(
        doc?.source_ref,
      );
    }

    const replayed = await importUrls(user.cookie, kbId, body, {
      idempotencyKey: 'url-import-key-1',
    });
    expect(replayed.status).toBe(202);
    expect(replayed.body.jobs?.map((job) => job.id)).toEqual(
      created.body.jobs?.map((job) => job.id),
    );
    const jobCount = await pool.query<{ count: string }>(
      'SELECT count(*) FROM import_jobs WHERE user_id = $1 AND source_type = $2',
      [user.user.id, 'url'],
    );
    expect(jobCount.rows[0]?.count).toBe('2');

    const conflict = await importUrls(
      user.cookie,
      kbId,
      { urls: ['https://example.com/docs/c'] },
      { idempotencyKey: 'url-import-key-1' },
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.error?.code).toBe('IDEMPOTENCY_CONFLICT');

    process.env.QUOTA_MAX_DOCUMENTS = '2';
    resetServerConfigCacheForTests();
    const kb2 = await createKb(user.cookie, 'URL 配额知识库');
    const quota = await importUrls(user.cookie, kb2, { urls: ['https://example.com/x'] });
    expect(quota.status).toBe(409);
    expect(quota.body.error?.code).toBe('DOCUMENT_QUOTA_EXCEEDED');
    const afterQuota = await pool.query<{ count: string }>(
      'SELECT count(*) FROM documents WHERE kb_id = $1 AND deleted_at IS NULL',
      [kb2],
    );
    expect(afterQuota.rows[0]?.count).toBe('0');
  });

  it('creates a queued URL task then fetches, parses, chunks, embeds and indexes through the real Worker', async () => {
    const user = await login('urlworker@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 抓取知识库');
    await startWorker(makeTestFetcher());

    const created = await importUrls(user.cookie, kbId, { urls: [pageUrl('/redirect-safe')] });
    expect(created.status).toBe(202);
    const queued = created.body.jobs![0]!;
    expect(queued.status).toBe('queued');
    const finished = await waitForJob(user.cookie, queued.id);
    expect(finished).toMatchObject({
      status: 'succeeded',
      source_type: 'url',
      document_id: queued.document_id,
      error_code: null,
    });

    const doc = await getDocument(user.cookie, queued.document_id!);
    expect(doc).toMatchObject({
      status: 'indexed',
      source: 'url',
      source_ref: pageUrl('/redirect-safe'),
      doc_type: 'website',
      format: 'html',
      mime_type: 'text/html',
      size_bytes: Buffer.byteLength(HTML_BODY),
      error_code: null,
      error_message: null,
    });
    const storedHash = await pool.query<{ content_hash: string | null }>(
      'SELECT content_hash FROM documents WHERE id = $1',
      [queued.document_id],
    );
    expect(storedHash.rows[0]?.content_hash).toBe(
      createHash('sha256').update(HTML_BODY).digest('hex'),
    );
    const chunksList = await listChunks(user.cookie, queued.document_id!);
    expect(chunksList.length).toBeGreaterThan(0);
    expect(chunksList.every((chunk) => chunk.index_status === 'indexed')).toBe(true);
    expect(chunksList.map((chunk) => chunk.text).join('\n')).toContain('RAGBASE_URL_CONTENT');
    expect(embeddingServer.requests.length).toBeGreaterThan(0);
    expect(embeddingServer.requests[0]?.body.dimensions).toBe(2048);
    expect(urlRequests.map((request) => request.path)).toEqual(['/redirect-safe', '/article']);
    expect(urlRequests.every((request) => request.host.startsWith('public.example.test'))).toBe(
      true,
    );
  });

  it('persists clear non-HTML failure and allows manual retry of the same URL document', async () => {
    const user = await login('urlretry@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 重试知识库');
    await startWorker(makeTestFetcher());
    const targetUrl = pageUrl('/retry-page');

    const created = await importUrls(user.cookie, kbId, { urls: [targetUrl] });
    expect(created.status).toBe(202);
    const job = created.body.jobs![0]!;
    const failed = await waitForJob(user.cookie, job.id);
    expect(failed).toMatchObject({ status: 'failed', error_code: 'URL_FETCH_FAILED' });
    expect(failed.error_message).toContain('不是 HTML');
    const failedDoc = await getDocument(user.cookie, job.document_id!);
    expect(failedDoc).toMatchObject({
      status: 'failed',
      error_code: 'URL_FETCH_FAILED',
      source_ref: targetUrl,
    });
    expect(failedDoc.error_message).toContain('不是 HTML');
    const failedChunkCount = await pool.query<{ count: string }>(
      'SELECT count(*) FROM chunks WHERE document_id = $1 AND deleted_at IS NULL',
      [job.document_id],
    );
    expect(failedChunkCount.rows[0]?.count).toBe('0');

    retryMode = 'html';
    expect(await retryJob(user.cookie, job.id)).toBe(202);
    const retried = await waitForJob(user.cookie, job.id);
    expect(retried).toMatchObject({
      status: 'succeeded',
      document_id: job.document_id,
      error_code: null,
    });
    const indexedDoc = await getDocument(user.cookie, job.document_id!);
    expect(indexedDoc).toMatchObject({ status: 'indexed', source_ref: targetUrl });
    const chunksList = await listChunks(user.cookie, job.document_id!);
    expect(chunksList.length).toBeGreaterThan(0);
  });

  it('revalidates redirect targets and records URL_FORBIDDEN without contacting cloud metadata', async () => {
    const user = await login('urlredirect@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 重定向知识库');
    await startWorker(makeTestFetcher());

    const created = await importUrls(user.cookie, kbId, { urls: [pageUrl('/redirect-meta')] });
    expect(created.status).toBe(202);
    const job = created.body.jobs![0]!;
    const finished = await waitForJob(user.cookie, job.id);
    expect(finished).toMatchObject({ status: 'failed', error_code: 'URL_FORBIDDEN' });
    expect(finished.error_message).toContain('不允许');
    const doc = await getDocument(user.cookie, job.document_id!);
    expect(doc).toMatchObject({ status: 'failed', error_code: 'URL_FORBIDDEN' });
    expect(urlRequests.map((request) => request.path)).toEqual(['/redirect-meta']);
    expect(urlRequests.some((request) => request.host.includes('169.254.169.254'))).toBe(false);
  });

  it('records URL_TOO_LARGE when the fetched page exceeds the outbound size limit', async () => {
    const user = await login('urllarge@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 大小限制知识库');
    await startWorker(makeTestFetcher({ maxBytes: 128 }));

    const created = await importUrls(user.cookie, kbId, { urls: [pageUrl('/too-large')] });
    expect(created.status).toBe(202);
    const job = created.body.jobs![0]!;
    const finished = await waitForJob(user.cookie, job.id);
    expect(finished).toMatchObject({ status: 'failed', error_code: 'URL_TOO_LARGE' });
    expect(finished.error_message).toContain('超过大小上限');
    const doc = await getDocument(user.cookie, job.document_id!);
    expect(doc).toMatchObject({ status: 'failed', error_code: 'URL_TOO_LARGE' });
    const chunkCount = await pool.query<{ count: string }>(
      'SELECT count(*) FROM chunks WHERE document_id = $1 AND deleted_at IS NULL',
      [job.document_id],
    );
    expect(chunkCount.rows[0]?.count).toBe('0');
  });

  it('aborts an in-flight URL fetch on cancel, soft-deletes the unindexed page, and restores it on retry', async () => {
    const user = await login('urlcancel@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 取消知识库');
    await startWorker(makeTestFetcher({ timeoutMs: 5_000 }));
    const targetUrl = pageUrl('/slow');

    const created = await importUrls(user.cookie, kbId, { urls: [targetUrl] });
    expect(created.status).toBe(202);
    const job = created.body.jobs![0]!;
    await waitFor(() => urlRequests.some((request) => request.path === '/slow'));
    await waitFor(async () => {
      const current = await getJob(user.cookie, job.id);
      return current.status === 'running' ? true : null;
    });

    expect(await cancelJob(user.cookie, job.id)).toBe(200);
    const cancelled = await waitForJob(user.cookie, job.id, ['cancelled', 'failed', 'succeeded']);
    expect(cancelled.status).toBe('cancelled');
    const deletedDoc = await getDocumentRoute(
      makeRequest(`/api/v1/documents/${job.document_id}`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: job.document_id! }) },
    );
    expect(deletedDoc.status).toBe(404);
    await new Promise((resolveWait) => setTimeout(resolveWait, 80));

    slowReady = true;
    expect(await retryJob(user.cookie, job.id)).toBe(202);
    const retried = await waitForJob(user.cookie, job.id);
    expect(retried).toMatchObject({
      status: 'succeeded',
      document_id: job.document_id,
      error_code: null,
    });
    const restored = await getDocument(user.cookie, job.document_id!);
    expect(restored).toMatchObject({ status: 'indexed', source_ref: targetUrl });
    const chunksList = await listChunks(user.cookie, job.document_id!);
    expect(chunksList.length).toBeGreaterThan(0);
  });

  it('retries transient URL timeouts and persists URL_TIMEOUT after the final attempt', async () => {
    const user = await login('urltimeout@example.test');
    await configureEmbeddingModel(user.cookie);
    const kbId = await createKb(user.cookie, 'URL 超时知识库');
    await startWorker(makeTestFetcher({ timeoutMs: 80 }));

    const created = await importUrls(user.cookie, kbId, { urls: [pageUrl('/slow')] });
    expect(created.status).toBe(202);
    const job = created.body.jobs![0]!;
    const finished = await waitForJob(user.cookie, job.id);
    expect(finished).toMatchObject({
      status: 'failed',
      error_code: 'URL_TIMEOUT',
      retry_count: 2,
    });
    expect(finished.error_message).toContain('超时');
    const doc = await getDocument(user.cookie, job.document_id!);
    expect(doc).toMatchObject({ status: 'failed', error_code: 'URL_TIMEOUT' });
    expect(doc.error_message).toContain('超时');
    expect(urlRequests.filter((request) => request.path === '/slow')).toHaveLength(3);
  });
});
