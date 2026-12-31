import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { DELETE as deleteKbRoute } from '@/app/api/v1/knowledge-bases/[id]/route';
import { POST as uploadDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/upload/route';
import { DELETE as deleteDocumentRoute } from '@/app/api/v1/documents/[id]/route';
import { GET as listTrashRoute } from '@/app/api/v1/trash/route';
import { POST as restoreTrashRoute } from '@/app/api/v1/trash/restore/route';
import { POST as purgeTrashRoute } from '@/app/api/v1/trash/purge/route';
import { POST as emptyTrashRoute } from '@/app/api/v1/trash/empty/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import {
  createLocalPrivateObjectStorage,
  type PrivateObjectStorage,
} from '@/lib/ingestion/storage';
import { closeImportQueue } from '@/lib/ingestion/queue';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { recoverQueuedCleanupJobs, requeueFailedCleanupJobs } from '@/lib/trash/cleanup_jobs';
import { closeCleanupQueue } from '@/lib/trash/cleanup_queue';
import { createCleanupWorker, type CleanupWorkerHandle } from '@/lib/trash/cleanup_worker';
import { expireTrashItems, TRASH_RETENTION_DAYS } from '@/lib/trash/service';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.60';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');

let sink: SmtpSink;
let pool: Pool;

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

interface TrashBody {
  knowledge_bases: Array<{ id: string; status: string }>;
  documents: Array<{ id: string; kb_id: string }>;
  sessions: Array<{ id: string; title: string; kb_ids: string[] }>;
  memories: Array<{ id: string; content: string; enabled: boolean }>;
  counts: {
    knowledge_bases: number;
    documents: number;
    sessions: number;
    memories: number;
    total: number;
  };
}

interface UploadBody {
  jobs: Array<{ id: string; document_id: string }>;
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

const testUserIdByCookie = new Map<string, string>();
const testEmbeddingByUser = new Map<string, string>();

async function ensureEmbeddingModel(userId: string): Promise<string> {
  const cached = testEmbeddingByUser.get(userId);
  if (cached) return cached;
  const service = await pool.query<{ id: string }>(
    `INSERT INTO model_services
       (user_id, provider_key, display_name, base_url, api_key_ciphertext, api_key_last4, status)
     VALUES ($1, $2, 'Test Provider', 'https://api.example.test', 'cipher-text', '1234', 'active')
     RETURNING id`,
    [userId, `provider-${randomUUID().slice(0, 8)}`],
  );
  const model = await pool.query<{ id: string }>(
    `INSERT INTO models (user_id, service_id, name, model_type, enabled)
     VALUES ($1, $2, $3, 'embedding', true)
     RETURNING id`,
    [userId, service.rows[0]!.id, `embedding-${randomUUID().slice(0, 8)}`],
  );
  const id = model.rows[0]!.id;
  testEmbeddingByUser.set(userId, id);
  return id;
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
  const cookie = sessionCookiePair(verifyResponse);
  testUserIdByCookie.set(cookie, body.user.id);
  return { cookie, user: body.user };
}

async function createKb(cookie: string, name: string): Promise<string> {
  const userId = testUserIdByCookie.get(cookie);
  if (!userId) throw new Error('session not found for KB test cookie');
  const embedding_model_id = await ensureEmbeddingModel(userId);
  const response = await createKbRoute(
    makeRequest('/api/v1/knowledge-bases', {
      method: 'POST',
      cookie,
      body: { name, embedding_model_id },
    }),
  );
  expect(response.status).toBe(201);
  const body = (await response.json()) as { id: string };
  return body.id;
}

function buildUploadForm(name: string, content: string): FormData {
  const form = new FormData();
  form.append('files', new File([content], name, { type: 'text/plain' }));
  return form;
}

async function uploadDocument(
  cookie: string,
  kbId: string,
  name: string,
  content = 'RagBase recycle bin cleanup integration fixture content',
): Promise<{ documentId: string; ossKey: string }> {
  const response = await uploadDocumentsRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/upload`, {
      method: 'POST',
      cookie,
      form: buildUploadForm(name, content),
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  expect(response.status).toBe(202);
  const body = (await response.json()) as UploadBody;
  const documentId = body.jobs[0]?.document_id;
  expect(documentId).toBeTruthy();
  const result = await pool.query<{ oss_key: string }>(
    'SELECT oss_key FROM documents WHERE id = $1',
    [documentId],
  );
  return { documentId: documentId as string, ossKey: result.rows[0]?.oss_key as string };
}

async function softDeleteDocument(cookie: string, documentId: string): Promise<void> {
  const response = await deleteDocumentRoute(
    makeRequest(`/api/v1/documents/${documentId}`, { method: 'DELETE', cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  expect(response.status).toBe(204);
}

async function softDeleteKb(cookie: string, kbId: string): Promise<void> {
  const response = await deleteKbRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}`, { method: 'DELETE', cookie }),
    { params: Promise.resolve({ id: kbId }) },
  );
  expect(response.status).toBe(204);
}

function listTrash(cookie?: string): Promise<Response> {
  return listTrashRoute(makeRequest('/api/v1/trash', { method: 'GET', cookie }));
}

function restoreTrash(
  cookie: string | undefined,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return restoreTrashRoute(
    makeRequest('/api/v1/trash/restore', {
      method: 'POST',
      cookie,
      body,
      origin: options.origin,
    }),
  );
}

function purgeTrash(
  cookie: string | undefined,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return purgeTrashRoute(
    makeRequest('/api/v1/trash/purge', {
      method: 'POST',
      cookie,
      body,
      origin: options.origin,
    }),
  );
}

function emptyTrash(cookie?: string): Promise<Response> {
  return emptyTrashRoute(makeRequest('/api/v1/trash/empty', { method: 'POST', cookie }));
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<ErrorBody['error']> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as ErrorBody;
  expect(body.error.code).toBe(code);
  return body.error;
}

async function readTrash(cookie: string): Promise<TrashBody> {
  const response = await listTrash(cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as TrashBody;
}

async function waitFor<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) {
      return value;
    }
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for asynchronous cleanup state');
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
}

async function cleanupJobFor(resourceId: string) {
  const result = await pool.query<{
    id: string;
    status: string;
    retry_count: number;
    error_code: string | null;
  }>(
    `SELECT id, status, retry_count, error_code
     FROM cleanup_jobs WHERE resource_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [resourceId],
  );
  return result.rows[0];
}

function stagedStorage(base: PrivateObjectStorage, failFirstDeletes: number) {
  let failuresRemaining = failFirstDeletes;
  let deleteCalls = 0;
  const storage: PrivateObjectStorage = {
    putObject: (input) => base.putObject(input),
    getObject: (key) => base.getObject(key),
    async deleteObject(key) {
      deleteCalls += 1;
      if (failuresRemaining > 0) {
        failuresRemaining -= 1;
        throw new Error('injected storage cleanup failure');
      }
      return base.deleteObject(key);
    },
  };
  return {
    storage,
    failAll() {
      failuresRemaining = Number.MAX_SAFE_INTEGER;
    },
    heal() {
      failuresRemaining = 0;
    },
    get deleteCalls() {
      return deleteCalls;
    },
  };
}

async function startWorker(storage?: PrivateObjectStorage): Promise<CleanupWorkerHandle> {
  return createCleanupWorker({
    storage: storage ?? createLocalPrivateObjectStorage(STORAGE_ROOT),
    startRecovery: false,
    concurrency: 1,
  });
}

async function closeWorker(handle: CleanupWorkerHandle | undefined): Promise<void> {
  if (handle) {
    await handle.close();
  }
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must be set for integration tests');
  }
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) {
    throw new Error('REDIS_URL is required for integration tests');
  }
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/10';

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = parsedRedis.toString();
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 回收站测试';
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
  await closeCleanupQueue();
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  await pool?.end();
  await sink?.close();
  await closeRedis();
  await closeDb();
  resetAuthForTests();
  resetServerConfigCacheForTests();
});

beforeEach(async () => {
  await resetTestDatabase(pool);
  await flushRedis();
  sink.clear();
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  process.env.QUOTA_MAX_KBS = '50';
  process.env.QUOTA_MAX_FILE_MB = '1';
  process.env.QUOTA_MAX_IMAGE_MB = '1';
  process.env.QUOTA_MAX_FILES_PER_IMPORT = '5';
  process.env.QUOTA_MAX_DOCUMENTS = '20';
  process.env.QUOTA_STORAGE_BYTES = '2000000';
  process.env.RAG_CHUNK_SIZE = '1000';
  process.env.RAG_CHUNK_OVERLAP = '64';
  resetServerConfigCacheForTests();
});

describe('recycle bin list, restore, purge and expiration', () => {
  it('enforces auth/origin/validation/ownership and lists only top-level entries', async () => {
    await expectError(await listTrash(), 401, 'UNAUTHENTICATED');

    const user = await login('trash-owner@example.test');
    const other = await login('trash-other@example.test');
    expect((await readTrash(user.cookie)).counts.total).toBe(0);

    const kbId = await createKb(user.cookie, 'Trash Top Level KB');
    const doc = await uploadDocument(user.cookie, kbId, 'trash-doc.txt');

    await expectError(
      await restoreTrash(undefined, { resource_type: 'document', id: doc.documentId }),
      401,
      'UNAUTHENTICATED',
    );
    await expectError(
      await restoreTrash(
        user.cookie,
        { resource_type: 'document', id: doc.documentId },
        { origin: null },
      ),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await restoreTrash(user.cookie, {
        resource_type: 'document',
        id: doc.documentId,
        extra: true,
      }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await purgeTrash(user.cookie, { resource_type: 'chunk', id: doc.documentId }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await restoreTrash(user.cookie, { resource_type: 'document', id: doc.documentId }),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );

    await softDeleteDocument(user.cookie, doc.documentId);
    const docTrash = await readTrash(user.cookie);
    expect(docTrash.counts).toEqual({
      knowledge_bases: 0,
      documents: 1,
      sessions: 0,
      memories: 0,
      total: 1,
    });
    expect(docTrash.documents.map((item) => item.id)).toEqual([doc.documentId]);

    await expectError(
      await restoreTrash(other.cookie, { resource_type: 'document', id: doc.documentId }),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );
    await expectError(
      await purgeTrash(other.cookie, { resource_type: 'document', id: doc.documentId }),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );
    const otherEmpty = await emptyTrash(other.cookie);
    expect(otherEmpty.status).toBe(202);
    expect(await otherEmpty.json()).toEqual({ accepted: 0 });
    expect((await readTrash(user.cookie)).counts.documents).toBe(1);

    await softDeleteKb(user.cookie, kbId);
    const kbTrash = await readTrash(user.cookie);
    expect(kbTrash.counts).toEqual({
      knowledge_bases: 1,
      documents: 0,
      sessions: 0,
      memories: 0,
      total: 1,
    });
    const restoredKb = await restoreTrash(user.cookie, {
      resource_type: 'knowledge_base',
      id: kbId,
    });
    expect(restoredKb.status).toBe(200);
    expect(await restoredKb.json()).toMatchObject({
      resource_type: 'knowledge_base',
      id: kbId,
      restored: true,
    });
    await expectError(
      await restoreTrash(user.cookie, { resource_type: 'knowledge_base', id: kbId }),
      409,
      'CONFLICT',
    );

    // The separately deleted document stays deleted after restoring the KB and
    // becomes visible as a top-level trash item again.
    const afterKbRestore = await readTrash(user.cookie);
    expect(afterKbRestore.counts).toEqual({
      knowledge_bases: 0,
      documents: 1,
      sessions: 0,
      memories: 0,
      total: 1,
    });
    expect(afterKbRestore.documents[0]?.id).toBe(doc.documentId);
    const restoredDoc = await restoreTrash(user.cookie, {
      resource_type: 'document',
      id: doc.documentId,
    });
    expect(restoredDoc.status).toBe(200);
    expect((await readTrash(user.cookie)).counts.total).toBe(0);
  });

  it('restores document chunks with missing embeddings as stale and restores sessions/memories', async () => {
    const user = await login('trash-restore@example.test');
    const kbId = await createKb(user.cookie, 'Trash Restore KB');
    const doc = await uploadDocument(user.cookie, kbId, 'restore-doc.txt');
    const vector = `[${Array.from({ length: 2048 }, () => '0').join(',')}]`;
    const chunks = await pool.query<{ id: string }>(
      `INSERT INTO chunks
         (user_id, kb_id, document_id, chunk_index, text, content_hash, embedding, index_status)
       VALUES
         ($1, $2, $3, 0, 'missing embedding', $4, NULL, 'indexed'),
         ($1, $2, $3, 1, 'with embedding', $5, $6::halfvec, 'indexed')
       RETURNING id`,
      [user.user.id, kbId, doc.documentId, 'a'.repeat(64), 'b'.repeat(64), vector],
    );
    expect(chunks.rows).toHaveLength(2);

    await softDeleteDocument(user.cookie, doc.documentId);
    const restoreResponse = await restoreTrash(user.cookie, {
      resource_type: 'document',
      id: doc.documentId,
    });
    expect(restoreResponse.status).toBe(200);
    const restoredChunks = await pool.query<{
      text: string;
      index_status: string;
      deleted_at: Date | null;
    }>(
      `SELECT text, index_status, deleted_at FROM chunks
       WHERE document_id = $1 ORDER BY chunk_index`,
      [doc.documentId],
    );
    expect(restoredChunks.rows).toEqual([
      { text: 'missing embedding', index_status: 'stale', deleted_at: null },
      { text: 'with embedding', index_status: 'indexed', deleted_at: null },
    ]);

    const session = await pool.query<{ id: string }>(
      `INSERT INTO chat_sessions (user_id, title, status, kb_ids, deleted_at)
       VALUES ($1, 'Deleted Chat', 'deleted', ARRAY[$2::uuid], now())
       RETURNING id`,
      [user.user.id, kbId],
    );
    const sessionId = session.rows[0]?.id as string;
    const run = await pool.query<{ id: string }>(
      `INSERT INTO chat_runs (user_id, session_id, question, answer, status)
       VALUES ($1, $2, 'Question?', 'Answer', 'completed')
       RETURNING id`,
      [user.user.id, sessionId],
    );
    const memory = await pool.query<{ id: string }>(
      `INSERT INTO memories (user_id, content, enabled, deleted_at)
       VALUES ($1, 'Deleted memory', false, now())
       RETURNING id`,
      [user.user.id],
    );
    const memoryId = memory.rows[0]?.id as string;

    const trash = await readTrash(user.cookie);
    expect(trash.counts.sessions).toBe(1);
    expect(trash.counts.memories).toBe(1);
    expect(trash.sessions[0]).toMatchObject({ id: sessionId, title: 'Deleted Chat' });
    expect(trash.memories[0]).toMatchObject({
      id: memoryId,
      content: 'Deleted memory',
      enabled: false,
    });

    expect(
      (await restoreTrash(user.cookie, { resource_type: 'chat_session', id: sessionId })).status,
    ).toBe(200);
    expect(
      (await restoreTrash(user.cookie, { resource_type: 'memory', id: memoryId })).status,
    ).toBe(200);
    const sessionRow = await pool.query<{ status: string; deleted_at: Date | null }>(
      'SELECT status, deleted_at FROM chat_sessions WHERE id = $1',
      [sessionId],
    );
    expect(sessionRow.rows[0]).toEqual({ status: 'active', deleted_at: null });
    const runRow = await pool.query<{ id: string }>('SELECT id FROM chat_runs WHERE id = $1', [
      run.rows[0]?.id,
    ]);
    expect(runRow.rows).toHaveLength(1);
    const memoryRow = await pool.query<{ enabled: boolean; deleted_at: Date | null }>(
      'SELECT enabled, deleted_at FROM memories WHERE id = $1',
      [memoryId],
    );
    expect(memoryRow.rows[0]).toEqual({ enabled: false, deleted_at: null });
  });

  it('purges a document transactionally and deletes its OSS object asynchronously', async () => {
    const user = await login('trash-purge-doc@example.test');
    const kbId = await createKb(user.cookie, 'Trash Purge Document KB');
    const doc = await uploadDocument(user.cookie, kbId, 'purge-doc.txt');
    expect(existsSync(join(STORAGE_ROOT, doc.ossKey))).toBe(true);
    await softDeleteDocument(user.cookie, doc.documentId);

    const purgeResponse = await purgeTrash(user.cookie, {
      resource_type: 'document',
      id: doc.documentId,
    });
    expect(purgeResponse.status).toBe(202);
    expect(await purgeResponse.json()).toEqual({
      resource_type: 'document',
      id: doc.documentId,
      accepted: true,
    });

    const remaining = await pool.query<{
      documents: number;
      chunks: number;
      import_jobs: number;
      cleanup_jobs: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM documents WHERE id = $1) AS documents,
         (SELECT count(*)::int FROM chunks WHERE document_id = $1) AS chunks,
         (SELECT count(*)::int FROM import_jobs WHERE document_id = $1) AS import_jobs,
         (SELECT count(*)::int FROM cleanup_jobs WHERE resource_id = $1) AS cleanup_jobs`,
      [doc.documentId],
    );
    expect(remaining.rows[0]).toEqual({
      documents: 0,
      chunks: 0,
      import_jobs: 0,
      cleanup_jobs: 1,
    });
    expect(await cleanupJobFor(doc.documentId)).toMatchObject({ status: 'queued' });
    expect(existsSync(join(STORAGE_ROOT, doc.ossKey))).toBe(true);

    await expectError(
      await purgeTrash(user.cookie, { resource_type: 'document', id: doc.documentId }),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );

    const worker = await startWorker();
    try {
      await waitFor(async () => (await cleanupJobFor(doc.documentId))?.status === 'succeeded');
    } finally {
      await closeWorker(worker);
    }
    expect(existsSync(join(STORAGE_ROOT, doc.ossKey))).toBe(false);
  });

  it('keeps deleting on storage failure, retries within the bound and removes the KB', async () => {
    const user = await login('trash-purge-kb@example.test');
    const kbId = await createKb(user.cookie, 'Trash Purge KB');
    const docA = await uploadDocument(user.cookie, kbId, 'purge-kb-a.txt', 'first document');
    const docB = await uploadDocument(user.cookie, kbId, 'purge-kb-b.txt', 'second document');
    await softDeleteDocument(user.cookie, docB.documentId);
    await softDeleteKb(user.cookie, kbId);
    expect(existsSync(join(STORAGE_ROOT, docA.ossKey))).toBe(true);
    expect(existsSync(join(STORAGE_ROOT, docB.ossKey))).toBe(true);

    const purgeResponse = await purgeTrash(user.cookie, {
      resource_type: 'knowledge_base',
      id: kbId,
    });
    expect(purgeResponse.status).toBe(202);
    expect(await purgeResponse.json()).toEqual({
      resource_type: 'knowledge_base',
      id: kbId,
      accepted: true,
    });
    const kbState = await pool.query<{ status: string }>(
      'SELECT status FROM knowledge_bases WHERE id = $1',
      [kbId],
    );
    expect(kbState.rows[0]?.status).toBe('deleting');
    expect((await readTrash(user.cookie)).counts.total).toBe(0);
    await expectError(
      await restoreTrash(user.cookie, { resource_type: 'knowledge_base', id: kbId }),
      409,
      'CONFLICT',
    );
    await expectError(
      await purgeTrash(user.cookie, { resource_type: 'knowledge_base', id: kbId }),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );

    const baseStorage = createLocalPrivateObjectStorage(STORAGE_ROOT);
    const flaky = stagedStorage(baseStorage, 1);
    const worker = await startWorker(flaky.storage);
    try {
      await waitFor(async () => (await cleanupJobFor(kbId))?.status === 'succeeded');
    } finally {
      await closeWorker(worker);
    }
    expect(flaky.deleteCalls).toBe(3);
    expect((await cleanupJobFor(kbId))?.retry_count).toBe(1);
    expect(existsSync(join(STORAGE_ROOT, docA.ossKey))).toBe(false);
    expect(existsSync(join(STORAGE_ROOT, docB.ossKey))).toBe(false);

    const remaining = await pool.query<{
      kbs: number;
      documents: number;
      chunks: number;
      collections: number;
      import_jobs: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM knowledge_bases WHERE id = $1) AS kbs,
         (SELECT count(*)::int FROM documents WHERE kb_id = $1) AS documents,
         (SELECT count(*)::int FROM chunks WHERE kb_id = $1) AS chunks,
         (SELECT count(*)::int FROM collections WHERE kb_id = $1) AS collections,
         (SELECT count(*)::int FROM import_jobs WHERE kb_id = $1) AS import_jobs`,
      [kbId],
    );
    expect(remaining.rows[0]).toEqual({
      kbs: 0,
      documents: 0,
      chunks: 0,
      collections: 0,
      import_jobs: 0,
    });
  });

  it('empties all top-level trash types and retries permanently failed cleanup jobs on sweep', async () => {
    const user = await login('trash-empty@example.test');
    const kbA = await createKb(user.cookie, 'Empty Trash Active KB');
    const docA = await uploadDocument(user.cookie, kbA, 'empty-doc.txt');
    await softDeleteDocument(user.cookie, docA.documentId);

    const kbB = await createKb(user.cookie, 'Empty Trash Deleted KB');
    const docB = await uploadDocument(user.cookie, kbB, 'empty-kb-doc.txt', 'kb b content');
    await softDeleteKb(user.cookie, kbB);

    const session = await pool.query<{ id: string }>(
      `INSERT INTO chat_sessions (user_id, title, status, deleted_at)
       VALUES ($1, 'Empty Session', 'deleted', now()) RETURNING id`,
      [user.user.id],
    );
    const memory = await pool.query<{ id: string }>(
      `INSERT INTO memories (user_id, content, deleted_at)
       VALUES ($1, 'Empty Memory', now()) RETURNING id`,
      [user.user.id],
    );

    const response = await emptyTrash(user.cookie);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: 4 });
    expect((await readTrash(user.cookie)).counts.total).toBe(0);

    const state = await pool.query<{
      kb_status: string;
      docs: number;
      sessions: number;
      memories: number;
      cleanup_jobs: number;
    }>(
      `SELECT
         (SELECT status FROM knowledge_bases WHERE id = $1) AS kb_status,
         (SELECT count(*)::int FROM documents WHERE id = $2) AS docs,
         (SELECT count(*)::int FROM chat_sessions WHERE id = $3) AS sessions,
         (SELECT count(*)::int FROM memories WHERE id = $4) AS memories,
         (SELECT count(*)::int FROM cleanup_jobs WHERE resource_id IN ($1, $2)) AS cleanup_jobs`,
      [kbB, docA.documentId, session.rows[0]?.id, memory.rows[0]?.id],
    );
    expect(state.rows[0]).toEqual({
      kb_status: 'deleting',
      docs: 0,
      sessions: 0,
      memories: 0,
      cleanup_jobs: 2,
    });

    const worker = await startWorker();
    let failingWorker: CleanupWorkerHandle | undefined;
    try {
      await waitFor(async () => {
        const kb = await cleanupJobFor(kbB);
        const doc = await cleanupJobFor(docA.documentId);
        return kb?.status === 'succeeded' && doc?.status === 'succeeded';
      });
      expect(existsSync(join(STORAGE_ROOT, docA.ossKey))).toBe(false);
      expect(existsSync(join(STORAGE_ROOT, docB.ossKey))).toBe(false);
      const kbGone = await pool.query('SELECT 1 FROM knowledge_bases WHERE id = $1', [kbB]);
      expect(kbGone.rows).toHaveLength(0);
    } finally {
      await closeWorker(worker);
    }

    // Permanent storage failure leaves KB `deleting`, records bounded failure,
    // and the scheduled sweep can requeue it for another bounded retry cycle.
    const kbC = await createKb(user.cookie, 'Failed Cleanup KB');
    const docC = await uploadDocument(user.cookie, kbC, 'failed-cleanup.txt', 'failed content');
    await softDeleteKb(user.cookie, kbC);
    const purgeC = await purgeTrash(user.cookie, {
      resource_type: 'knowledge_base',
      id: kbC,
    });
    expect(purgeC.status).toBe(202);

    const brokenBase = createLocalPrivateObjectStorage(STORAGE_ROOT);
    const broken = stagedStorage(brokenBase, Number.MAX_SAFE_INTEGER);
    failingWorker = await startWorker(broken.storage);
    try {
      await waitFor(async () => (await cleanupJobFor(kbC))?.status === 'failed');
    } finally {
      await closeWorker(failingWorker);
      failingWorker = undefined;
    }
    expect(await cleanupJobFor(kbC)).toMatchObject({
      status: 'failed',
      retry_count: 2,
      error_code: 'CLEANUP_FAILED',
    });
    expect(broken.deleteCalls).toBe(3);
    expect(
      (
        await pool.query<{ status: string }>('SELECT status FROM knowledge_bases WHERE id = $1', [
          kbC,
        ])
      ).rows[0]?.status,
    ).toBe('deleting');
    expect(existsSync(join(STORAGE_ROOT, docC.ossKey))).toBe(true);

    const requeued = await requeueFailedCleanupJobs();
    expect(requeued.requeued).toBeGreaterThanOrEqual(1);
    expect(await cleanupJobFor(kbC)).toMatchObject({ status: 'queued', retry_count: 0 });
    const healedWorker = await startWorker();
    try {
      await waitFor(async () => (await cleanupJobFor(kbC))?.status === 'succeeded');
    } finally {
      await closeWorker(healedWorker);
    }
    expect(existsSync(join(STORAGE_ROOT, docC.ossKey))).toBe(false);
    const kbCGone = await pool.query('SELECT 1 FROM knowledge_bases WHERE id = $1', [kbC]);
    expect(kbCGone.rows).toHaveLength(0);
  });

  it('expires items older than 30 days idempotently and leaves fresh trash untouched', async () => {
    const user = await login('trash-expire@example.test');
    const oldKb = await createKb(user.cookie, 'Expired KB');
    const oldKbDoc = await uploadDocument(user.cookie, oldKb, 'expired-kb-doc.txt', 'expired kb');
    await softDeleteKb(user.cookie, oldKb);

    const activeKb = await createKb(user.cookie, 'Expiration Active KB');
    const oldDoc = await uploadDocument(user.cookie, activeKb, 'expired-doc.txt', 'expired doc');
    await softDeleteDocument(user.cookie, oldDoc.documentId);

    const freshKb = await createKb(user.cookie, 'Fresh Deleted KB');
    await softDeleteKb(user.cookie, freshKb);

    const oldSession = await pool.query<{ id: string }>(
      `INSERT INTO chat_sessions (user_id, title, status, deleted_at)
       VALUES ($1, 'Old Session', 'deleted', now() - interval '31 days') RETURNING id`,
      [user.user.id],
    );
    const freshSession = await pool.query<{ id: string }>(
      `INSERT INTO chat_sessions (user_id, title, status, deleted_at)
       VALUES ($1, 'Fresh Session', 'deleted', now()) RETURNING id`,
      [user.user.id],
    );
    const oldMemory = await pool.query<{ id: string }>(
      `INSERT INTO memories (user_id, content, deleted_at)
       VALUES ($1, 'Old Memory', now() - interval '31 days') RETURNING id`,
      [user.user.id],
    );
    await pool.query(
      `UPDATE knowledge_bases SET deleted_at = now() - interval '31 days' WHERE id = $1`,
      [oldKb],
    );
    await pool.query(`UPDATE documents SET deleted_at = now() - interval '31 days' WHERE id = $1`, [
      oldDoc.documentId,
    ]);

    const now = new Date();
    const first = await expireTrashItems({ now, requestId: 't12_expire_first' });
    expect(TRASH_RETENTION_DAYS).toBe(30);
    expect(first.expired).toEqual({
      knowledge_bases: 1,
      documents: 1,
      chat_sessions: 1,
      memories: 1,
      total: 4,
    });
    expect(first.cleanup_job_ids).toHaveLength(2);

    const second = await expireTrashItems({ now, requestId: 't12_expire_second' });
    expect(second.expired.total).toBe(0);
    expect(second.cleanup_job_ids).toHaveLength(0);

    const state = await pool.query<{
      old_kb_status: string;
      old_doc: number;
      old_session: number;
      old_memory: number;
      fresh_kb_status: string;
      fresh_session: number;
      cleanup_jobs: number;
    }>(
      `SELECT
         (SELECT status FROM knowledge_bases WHERE id = $1) AS old_kb_status,
         (SELECT count(*)::int FROM documents WHERE id = $2) AS old_doc,
         (SELECT count(*)::int FROM chat_sessions WHERE id = $3) AS old_session,
         (SELECT count(*)::int FROM memories WHERE id = $4) AS old_memory,
         (SELECT status FROM knowledge_bases WHERE id = $5) AS fresh_kb_status,
         (SELECT count(*)::int FROM chat_sessions WHERE id = $6) AS fresh_session,
         (SELECT count(*)::int FROM cleanup_jobs WHERE resource_id IN ($1, $2)) AS cleanup_jobs`,
      [
        oldKb,
        oldDoc.documentId,
        oldSession.rows[0]?.id,
        oldMemory.rows[0]?.id,
        freshKb,
        freshSession.rows[0]?.id,
      ],
    );
    expect(state.rows[0]).toEqual({
      old_kb_status: 'deleting',
      old_doc: 0,
      old_session: 0,
      old_memory: 0,
      fresh_kb_status: 'deleted',
      fresh_session: 1,
      cleanup_jobs: 2,
    });

    const worker = await startWorker();
    try {
      await waitFor(async () => {
        const kb = await cleanupJobFor(oldKb);
        const doc = await cleanupJobFor(oldDoc.documentId);
        return kb?.status === 'succeeded' && doc?.status === 'succeeded';
      });
    } finally {
      await closeWorker(worker);
    }
    expect(existsSync(join(STORAGE_ROOT, oldKbDoc.ossKey))).toBe(false);
    expect(existsSync(join(STORAGE_ROOT, oldDoc.ossKey))).toBe(false);
    const oldKbGone = await pool.query('SELECT 1 FROM knowledge_bases WHERE id = $1', [oldKb]);
    expect(oldKbGone.rows).toHaveLength(0);
    const freshTrash = await readTrash(user.cookie);
    expect(freshTrash.counts.knowledge_bases).toBe(1);
    expect(freshTrash.counts.sessions).toBe(1);
  });

  it('recovers a persisted queued cleanup job when the BullMQ handoff was lost', async () => {
    const user = await login('trash-recover@example.test');
    const kbId = await createKb(user.cookie, 'Recover Cleanup KB');
    const doc = await uploadDocument(user.cookie, kbId, 'recover-doc.txt');
    await softDeleteDocument(user.cookie, doc.documentId);
    const purgeResponse = await purgeTrash(user.cookie, {
      resource_type: 'document',
      id: doc.documentId,
    });
    expect(purgeResponse.status).toBe(202);
    expect((await cleanupJobFor(doc.documentId))?.status).toBe('queued');

    // Simulate a lost Redis handoff after the durable cleanup_jobs row committed.
    await flushRedis();
    const recovered = await recoverQueuedCleanupJobs({
      staleBefore: new Date(Date.now() + 1_000),
      requestId: 't12_recover',
    });
    expect(recovered).toBe(1);

    const worker = await startWorker();
    try {
      await waitFor(async () => (await cleanupJobFor(doc.documentId))?.status === 'succeeded');
    } finally {
      await closeWorker(worker);
    }
    expect(existsSync(join(STORAGE_ROOT, doc.ossKey))).toBe(false);
  });
});
