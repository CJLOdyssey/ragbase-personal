import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as listBackupsRoute, POST as createBackupRoute } from '@/app/api/v1/backups/route';
import { GET as getBackupRoute } from '@/app/api/v1/backups/[id]/route';
import { GET as downloadBackupRoute } from '@/app/api/v1/backups/[id]/download/route';
import { POST as importBackupRoute } from '@/app/api/v1/backups/import/route';
import { POST as restoreTrashRoute } from '@/app/api/v1/trash/restore/route';
import { POST as deleteAccountRoute } from '@/app/api/v1/account/delete/route';
import { GET as getGeneralSettingsRoute } from '@/app/api/v1/settings/general/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests, getServerConfig } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { buildUserDocumentObjectKey, createPrivateObjectStorage } from '@/lib/ingestion/storage';
import { resetLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { closeBackupQueue, obliterateBackupQueueForTests } from '@/lib/backup/queue';
import { createBackupWorker, type BackupWorkerHandle } from '@/lib/backup/worker';
import { closeImportQueue } from '@/lib/ingestion/queue';
import { processCleanupJob } from '@/lib/trash/cleanup_processor';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.181';
const REDIS_DB = '18';

let sink: SmtpSink;
let pool: Pool;
let goodRedisUrl = '';
let workerHandle: BackupWorkerHandle;

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

interface BackupJobDto {
  id: string;
  kind: 'export' | 'import';
  encryption: 'none' | 'aes256gcm';
  status: string;
  error_code: string | null;
  error_message: string | null;
  download_url: string | null;
  file_size_bytes: number | null;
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
    idempotencyKey?: string;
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
  if (options.idempotencyKey) {
    headers.set('idempotency-key', options.idempotencyKey);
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

function makeImportRequest(input: {
  fileBytes: Buffer;
  fileName?: string;
  password?: string;
  overwrite?: string;
  cookie?: string;
  origin?: string | null;
  idempotencyKey?: string;
}): Request {
  const form = new FormData();
  form.set(
    'file',
    new File([new Uint8Array(input.fileBytes)], input.fileName ?? 'backup.json', {
      type: 'application/json',
    }),
  );
  form.set('overwrite', input.overwrite ?? 'true');
  if (input.password !== undefined) {
    form.set('password', input.password);
  }
  const headers = new Headers();
  headers.set('x-real-ip', TEST_IP);
  if (input.cookie) {
    headers.set('cookie', input.cookie);
  }
  if (input.origin !== null) {
    headers.set('origin', input.origin ?? ORIGIN);
  }
  if (input.idempotencyKey) {
    headers.set('idempotency-key', input.idempotencyKey);
  }
  return new Request(`${ORIGIN}/api/v1/backups/import`, {
    method: 'POST',
    headers,
    body: form,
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

async function getJob(
  cookie: string,
  jobId: string,
): Promise<{ response: Response; body: BackupJobDto }> {
  const response = await getBackupRoute(makeRequest(`/api/v1/backups/${jobId}`, { cookie }), {
    params: Promise.resolve({ id: jobId }),
  });
  const body = (await response.json()) as BackupJobDto;
  return { response, body };
}

async function waitForJob(
  cookie: string,
  jobId: string,
  expected: 'succeeded' | 'failed' = 'succeeded',
): Promise<BackupJobDto> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const { response, body } = await getJob(cookie, jobId);
    expect(response.status).toBe(200);
    if (body.status === expected) {
      return body;
    }
    if (body.status === 'failed' && expected !== 'failed') {
      throw new Error(`Backup job failed unexpectedly: ${body.error_code} ${body.error_message}`);
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for backup job ${jobId}, last status ${body.status}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function downloadPayload(url: string): Promise<{
  response: Response;
  raw: string;
  payload: Record<string, unknown>;
}> {
  const jobId = new URL(url).pathname.split('/').at(-2) as string;
  const response = await downloadBackupRoute(new Request(url, { method: 'GET' }), {
    params: Promise.resolve({ id: jobId }),
  });
  const raw = await response.text();
  return { response, raw, payload: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} };
}

async function seedBasicUserData(input: {
  userId: string;
  kbName: string;
  docName: string;
  chunkText: string;
  memory: string;
  withDeleted?: boolean;
  withModel?: boolean;
}): Promise<{
  kbId: string;
  collectionId: string;
  docId: string;
  chunkId: string;
  sessionId: string;
  runId: string;
  memoryId: string;
}> {
  const kb = await pool.query<{ id: string }>(
    `INSERT INTO knowledge_bases (user_id, name, description, kb_type, status)
     VALUES ($1, $2, '备份集成测试知识库', 'dataset', 'active') RETURNING id`,
    [input.userId, input.kbName],
  );
  const kbId = kb.rows[0]!.id;
  const collection = await pool.query<{ id: string }>(
    `INSERT INTO collections (user_id, kb_id, name) VALUES ($1, $2, '项目资料') RETURNING id`,
    [input.userId, kbId],
  );
  const collectionId = collection.rows[0]!.id;
  const doc = await pool.query<{ id: string }>(
    `INSERT INTO documents
       (user_id, kb_id, collection_id, name, doc_type, format, mime_type, size_bytes, source,
        raw_text, status, chunk_count, tags)
     VALUES ($1, $2, $3, $4, 'document', 'txt', 'text/plain', 120, 'custom_text',
             $5, 'indexed', 1, ARRAY['备份标签']) RETURNING id`,
    [input.userId, kbId, collectionId, input.docName, input.chunkText],
  );
  const docId = doc.rows[0]!.id;
  const chunk = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, document_id, kb_id, chunk_index, text, token_count, tags, metadata_json,
        enabled, content_hash, index_status)
     VALUES ($1, $2, $3, 0, $4, 12, ARRAY['分块标签'], '{"page":1}'::jsonb,
             true, $5, 'indexed') RETURNING id`,
    [input.userId, docId, kbId, input.chunkText, 'a'.repeat(64)],
  );
  const chunkId = chunk.rows[0]!.id;
  const session = await pool.query<{ id: string }>(
    `INSERT INTO chat_sessions (user_id, title, status, kb_ids)
     VALUES ($1, '备份会话', 'active', ARRAY[$2::uuid]) RETURNING id`,
    [input.userId, kbId],
  );
  const sessionId = session.rows[0]!.id;
  const run = await pool.query<{ id: string }>(
    `INSERT INTO chat_runs
       (user_id, session_id, question, answer, answer_type, kb_ids, provider_fallback,
        status, citations_json)
     VALUES ($1, $2, '备份问题', '备份回答', 'rag', ARRAY[$3::uuid], false, 'completed',
             $4::jsonb) RETURNING id`,
    [
      input.userId,
      sessionId,
      kbId,
      JSON.stringify([
        {
          index: 1,
          kb_id: kbId,
          kb_name: input.kbName,
          document_id: docId,
          document_name: input.docName,
          chunk_id: chunkId,
          snippet: input.chunkText,
        },
      ]),
    ],
  );
  const runId = run.rows[0]!.id;
  const memory = await pool.query<{ id: string }>(
    `INSERT INTO memories (user_id, content, enabled, source_run_id)
     VALUES ($1, $2, true, $3) RETURNING id`,
    [input.userId, input.memory, runId],
  );
  const memoryId = memory.rows[0]!.id;

  if (input.withDeleted) {
    await pool.query(
      `INSERT INTO memories (user_id, content, enabled, deleted_at)
       VALUES ($1, '回收站记忆', true, now())`,
      [input.userId],
    );
    await pool.query(
      `INSERT INTO documents
         (user_id, kb_id, name, doc_type, format, size_bytes, source, status, deleted_at)
       VALUES ($1, $2, '回收站资料', 'document', 'txt', 10, 'custom_text', 'indexed', now())`,
      [input.userId, kbId],
    );
    await pool.query(
      `INSERT INTO chat_sessions (user_id, title, status, deleted_at)
       VALUES ($1, '回收站会话', 'deleted', now())`,
      [input.userId],
    );
  }
  if (input.withModel) {
    await pool.query(
      `INSERT INTO model_services
         (user_id, provider_key, display_name, base_url, api_key_ciphertext, api_key_last4)
       VALUES ($1, 'amd', '敏感模型配置', 'https://api.example.test/v1', 'v1.sensitive-ciphertext', '1234')`,
      [input.userId],
    );
  }
  return { kbId, collectionId, docId, chunkId, sessionId, runId, memoryId };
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
  parsedRedis.pathname = `/${REDIS_DB}`;
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 备份与注销测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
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

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  resetLoggerForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl, max: 4 });
  await obliterateBackupQueueForTests();
  workerHandle = await createBackupWorker({ concurrency: 1, startRecovery: false });
  await workerHandle.worker.waitUntilReady();
});

afterAll(async () => {
  await workerHandle?.close();
  await closeBackupQueue();
  await closeImportQueue();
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
  process.env.REDIS_URL = goodRedisUrl;
  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetLoggerForTests();
});

afterEach(async () => {
  resetLoggerForTests();
});

async function seedTrashBackupData(input: {
  userId: string;
  activeKbId: string;
  label: string;
}): Promise<{
  deletedKbId: string;
  deletedCollectionId: string;
  deletedKbDocId: string;
  deletedKbChunkId: string;
  topDeletedDocId: string;
  topDeletedChunkId: string;
  deletedSessionId: string;
  deletedRunId: string;
  deletedAt: string;
}> {
  const deletedAt = new Date();
  const deletedIso = deletedAt.toISOString();
  const kb = await pool.query<{ id: string }>(
    `INSERT INTO knowledge_bases
       (user_id, name, description, kb_type, status, settings_json, deleted_at)
     VALUES ($1, $2, '回收站知识库描述', 'dataset', 'deleted', '{"mode":"hybrid"}'::jsonb, $3)
     RETURNING id`,
    [input.userId, `${input.label}回收站知识库`, deletedAt],
  );
  const deletedKbId = kb.rows[0]!.id;
  const collection = await pool.query<{ id: string }>(
    `INSERT INTO collections (user_id, kb_id, name, deleted_at)
     VALUES ($1, $2, '回收站文件夹', $3) RETURNING id`,
    [input.userId, deletedKbId, deletedAt],
  );
  const deletedCollectionId = collection.rows[0]!.id;
  const kbDoc = await pool.query<{ id: string }>(
    `INSERT INTO documents
       (user_id, kb_id, collection_id, name, doc_type, format, size_bytes, source,
        raw_text, status, chunk_count, deleted_at)
     VALUES ($1, $2, $3, $4, 'document', 'txt', 24, 'custom_text',
             $5, 'indexed', 1, $6) RETURNING id`,
    [
      input.userId,
      deletedKbId,
      deletedCollectionId,
      `${input.label}回收站资料.txt`,
      `${input.label}回收站资料正文`,
      deletedAt,
    ],
  );
  const deletedKbDocId = kbDoc.rows[0]!.id;
  const kbChunk = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, document_id, kb_id, chunk_index, text, token_count, tags, metadata_json,
        enabled, content_hash, index_status, deleted_at)
     VALUES ($1, $2, $3, 0, $4, 8, ARRAY['回收站标签'], '{"page":2}'::jsonb,
             true, $5, 'indexed', $6) RETURNING id`,
    [
      input.userId,
      deletedKbDocId,
      deletedKbId,
      `${input.label}回收站分块正文`,
      'b'.repeat(64),
      deletedAt,
    ],
  );
  const deletedKbChunkId = kbChunk.rows[0]!.id;

  const topDoc = await pool.query<{ id: string }>(
    `INSERT INTO documents
       (user_id, kb_id, name, doc_type, format, size_bytes, source,
        raw_text, status, chunk_count, deleted_at)
     VALUES ($1, $2, $3, 'document', 'txt', 20, 'custom_text',
             $4, 'indexed', 1, $5) RETURNING id`,
    [
      input.userId,
      input.activeKbId,
      `${input.label}顶层回收站资料.txt`,
      `${input.label}顶层回收站正文`,
      deletedAt,
    ],
  );
  const topDeletedDocId = topDoc.rows[0]!.id;
  const topChunk = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, document_id, kb_id, chunk_index, text, token_count, tags, metadata_json,
        enabled, content_hash, index_status, deleted_at)
     VALUES ($1, $2, $3, 0, $4, 6, '{}'::text[], '{}'::jsonb,
             true, $5, 'indexed', $6) RETURNING id`,
    [
      input.userId,
      topDeletedDocId,
      input.activeKbId,
      `${input.label}顶层回收站分块`,
      'c'.repeat(64),
      deletedAt,
    ],
  );
  const topDeletedChunkId = topChunk.rows[0]!.id;

  const session = await pool.query<{ id: string }>(
    `INSERT INTO chat_sessions (user_id, title, status, kb_ids, deleted_at)
     VALUES ($1, $2, 'deleted', ARRAY[$3::uuid], $4) RETURNING id`,
    [input.userId, `${input.label}回收站会话`, deletedKbId, deletedAt],
  );
  const deletedSessionId = session.rows[0]!.id;
  const run = await pool.query<{ id: string }>(
    `INSERT INTO chat_runs
       (user_id, session_id, question, answer, answer_type, kb_ids, provider_fallback,
        status, citations_json)
     VALUES ($1, $2, $3, $4, 'rag', ARRAY[$5::uuid], false, 'completed', $6::jsonb)
     RETURNING id`,
    [
      input.userId,
      deletedSessionId,
      `${input.label}回收站问题`,
      `${input.label}回收站回答`,
      deletedKbId,
      JSON.stringify([
        {
          index: 1,
          kb_id: deletedKbId,
          kb_name: `${input.label}回收站知识库`,
          document_id: deletedKbDocId,
          document_name: `${input.label}回收站资料.txt`,
          chunk_id: deletedKbChunkId,
          snippet: `${input.label}回收站分块正文`,
        },
      ]),
    ],
  );
  return {
    deletedKbId,
    deletedCollectionId,
    deletedKbDocId,
    deletedKbChunkId,
    topDeletedDocId,
    topDeletedChunkId,
    deletedSessionId,
    deletedRunId: run.rows[0]!.id,
    deletedAt: deletedIso,
  };
}

describe('backup export, import and account deletion API', () => {
  it('exports settings-level backups with optional restorable trash and signed download URLs', async () => {
    const owner = await login('backup-owner@example.test');
    const other = await login('backup-other@example.test');
    const seeded = await seedBasicUserData({
      userId: owner.user.id,
      kbName: '活跃知识库',
      docName: '活跃资料.txt',
      chunkText: '活跃资料分块正文',
      memory: '活跃记忆内容',
      withModel: true,
    });
    const trash = await seedTrashBackupData({
      userId: owner.user.id,
      activeKbId: seeded.kbId,
      label: '导出',
    });
    await pool.query(
      `UPDATE user_settings
       SET theme = 'dark', font_size = 16, send_mode = 'ctrl_enter', accent = 'teal', reduce_motion = true
       WHERE user_id = $1`,
      [owner.user.id],
    );
    await pool.query(
      `INSERT INTO backup_jobs (user_id, kind, encryption, status)
       VALUES ($1, 'export', 'none', 'queued')`,
      [owner.user.id],
    );

    const unauth = await createBackupRoute(
      makeRequest('/api/v1/backups', { method: 'POST', body: {}, origin: null }),
    );
    expect(unauth.status).toBe(401);
    const badOrigin = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: {},
        origin: 'https://evil.example',
      }),
    );
    expect(badOrigin.status).toBe(403);
    const inProgress = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: {},
        idempotencyKey: 'blocked-by-active',
      }),
    );
    expect(inProgress.status).toBe(409);
    await pool.query('DELETE FROM backup_jobs WHERE user_id = $1 AND status = $2', [
      owner.user.id,
      'queued',
    ]);

    const created = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: {},
        idempotencyKey: 'export-key-1',
      }),
    );
    expect(created.status).toBe(202);
    const job = (await created.json()) as BackupJobDto;
    const replay = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: {},
        idempotencyKey: 'export-key-1',
      }),
    );
    expect(replay.status).toBe(202);
    expect(((await replay.json()) as BackupJobDto).id).toBe(job.id);
    const conflict = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: { include_trash: true },
        idempotencyKey: 'export-key-1',
      }),
    );
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as ErrorBody).error.code).toBe('IDEMPOTENCY_CONFLICT');

    const succeeded = await waitForJob(owner.cookie, job.id);
    expect(succeeded.status).toBe('succeeded');
    expect(succeeded.file_size_bytes).toBeGreaterThan(100);
    const downloaded = await downloadPayload(succeeded.download_url as string);
    expect(downloaded.response.status).toBe(200);
    expect(downloaded.payload.format).toBe('ragbase-backup');
    expect(downloaded.payload.version).toBe(2);
    expect(downloaded.payload.include_trash).toBe(false);
    const data = downloaded.payload.data as {
      user_settings: Record<string, unknown> | null;
      trash: unknown;
    };
    expect(data.trash).toBeNull();
    expect(data.user_settings).toMatchObject({
      theme: 'dark',
      font_size: 16,
      send_mode: 'ctrl_enter',
      accent: 'teal',
      reduce_motion: true,
    });
    for (const forbidden of [
      '活跃知识库',
      '活跃资料.txt',
      '活跃资料分块正文',
      '活跃记忆内容',
      '导出回收站知识库',
      '导出回收站资料.txt',
      'v1.sensitive-ciphertext',
      '敏感模型配置',
    ]) {
      expect(downloaded.raw).not.toContain(forbidden);
    }

    const listResponse = await listBackupsRoute(
      makeRequest('/api/v1/backups?page=1&page_size=10', { cookie: owner.cookie }),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      items: BackupJobDto[];
      pagination: { total: number };
    };
    expect(listBody.items.map((item) => item.id)).toContain(job.id);
    const crossUser = await getBackupRoute(
      makeRequest(`/api/v1/backups/${job.id}`, { cookie: other.cookie }),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(crossUser.status).toBe(404);
    const tampered = new URL(succeeded.download_url as string);
    tampered.searchParams.set('sig', '0'.repeat(64));
    const tamperedResponse = await downloadBackupRoute(
      new Request(tampered.toString(), { method: 'GET' }),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(tamperedResponse.status).toBe(403);

    const withTrashResponse = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: { include_trash: true },
      }),
    );
    expect(withTrashResponse.status).toBe(202);
    const withTrashJob = (await withTrashResponse.json()) as BackupJobDto;
    const withTrashDone = await waitForJob(owner.cookie, withTrashJob.id);
    const withTrashDownload = await downloadPayload(withTrashDone.download_url as string);
    expect(withTrashDownload.payload.include_trash).toBe(true);
    const trashData = (
      withTrashDownload.payload.data as {
        trash: {
          knowledge_bases: Array<Record<string, unknown>>;
          collections: Array<Record<string, unknown>>;
          documents: Array<Record<string, unknown>>;
          chunks: Array<Record<string, unknown>>;
          chat_sessions: Array<Record<string, unknown>>;
          chat_runs: Array<Record<string, unknown>>;
        };
      }
    ).trash;
    expect(trashData.knowledge_bases).toHaveLength(1);
    expect(trashData.knowledge_bases[0]).toMatchObject({
      id: trash.deletedKbId,
      name: '导出回收站知识库',
      status: 'deleted',
    });
    expect(trashData.collections).toHaveLength(1);
    expect(trashData.documents).toHaveLength(2);
    expect(trashData.documents.map((row) => row.name)).toEqual(
      expect.arrayContaining(['导出回收站资料.txt', '导出顶层回收站资料.txt']),
    );
    expect(trashData.documents.find((row) => row.id === trash.deletedKbDocId)).toMatchObject({
      raw_text: '导出回收站资料正文',
    });
    expect(trashData.chunks).toHaveLength(2);
    expect(trashData.chat_sessions).toHaveLength(1);
    expect(trashData.chat_sessions[0]).toMatchObject({
      title: '导出回收站会话',
      status: 'deleted',
    });
    expect(trashData.chat_runs).toHaveLength(1);
    expect(trashData.chat_runs[0]).toMatchObject({
      question: '导出回收站问题',
      answer: '导出回收站回答',
    });
    const trashJson = JSON.stringify(trashData);
    expect(trashJson).not.toContain('活跃资料.txt');
    expect(trashJson).not.toContain('活跃资料分块正文');
    expect(trashJson).not.toContain('活跃记忆内容');
  }, 60_000);

  it('round-trips encrypted settings and trash backups without touching active data, and rolls back failures', async () => {
    const source = await login('backup-source@example.test');
    const target = await login('backup-target@example.test');
    const sourceActive = await seedBasicUserData({
      userId: source.user.id,
      kbName: '源活跃知识库',
      docName: '源活跃资料.txt',
      chunkText: '源活跃分块',
      memory: '源活跃记忆',
    });
    const sourceTrash = await seedTrashBackupData({
      userId: source.user.id,
      activeKbId: sourceActive.kbId,
      label: '加密导出',
    });
    await pool.query(
      `UPDATE user_settings SET accent = 'violet', theme = 'dark' WHERE user_id = $1`,
      [source.user.id],
    );
    const exportResponse = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: source.cookie,
        body: {
          encryption: 'aes256gcm',
          password: 'secret-pass-123',
          include_trash: true,
        },
      }),
    );
    expect(exportResponse.status).toBe(202);
    const exportJob = (await exportResponse.json()) as BackupJobDto;
    const exportDone = await waitForJob(source.cookie, exportJob.id);
    const encryptedDownload = await downloadPayload(exportDone.download_url as string);
    expect(encryptedDownload.raw).not.toContain('加密导出回收站知识库');
    expect(encryptedDownload.raw).not.toContain('加密导出回收站分块正文');
    const envelope = encryptedDownload.payload as {
      encryption: string;
      kdf: { iterations: number };
      cipher: string;
      ciphertext: string;
    };
    expect(envelope.encryption).toBe('aes256gcm');
    expect(envelope.kdf.iterations).toBe(600_000);
    expect(envelope.cipher).toBe('aes-256-gcm');
    const encryptedBytes = Buffer.from(encryptedDownload.raw, 'utf8');

    const targetActive = await seedBasicUserData({
      userId: target.user.id,
      kbName: '目标保留知识库',
      docName: '目标保留资料.txt',
      chunkText: '目标保留分块',
      memory: '目标保留记忆',
      withModel: true,
    });
    const targetExtraTrash = await seedTrashBackupData({
      userId: target.user.id,
      activeKbId: targetActive.kbId,
      label: '旧',
    });
    const targetStorage = createPrivateObjectStorage(getServerConfig());
    const oldStorageKey = buildUserDocumentObjectKey({
      prefix: getServerConfig().oss.prefix,
      userId: target.user.id,
      extension: 'txt',
    });
    await targetStorage.putObject({
      key: oldStorageKey,
      body: Buffer.from('将被回收站覆盖清理的旧文件'),
      contentType: 'text/plain',
    });
    await pool.query('UPDATE documents SET oss_key = $1 WHERE id = $2', [
      oldStorageKey,
      targetExtraTrash.topDeletedDocId,
    ]);
    await pool.query(
      `UPDATE user_settings SET accent = 'rose', theme = 'light' WHERE user_id = $1`,
      [target.user.id],
    );
    const usage = await pool.query<{ id: string }>(
      `INSERT INTO usage_events
         (user_id, provider_key, model_name, operation, status, prompt_tokens, completion_tokens, currency)
       VALUES ($1, 'amd', 'keep-model', 'chat', 'success', 3, 4, 'CNY') RETURNING id`,
      [target.user.id],
    );

    const wrongPassword = await importBackupRoute(
      makeImportRequest({
        fileBytes: encryptedBytes,
        password: 'wrong-password',
        cookie: target.cookie,
      }),
    );
    expect(wrongPassword.status).toBe(400);
    expect(((await wrongPassword.json()) as ErrorBody).error.code).toBe('BACKUP_DECRYPT_FAILED');
    const corrupt = await importBackupRoute(
      makeImportRequest({
        fileBytes: Buffer.from('{not json', 'utf8'),
        cookie: target.cookie,
      }),
    );
    expect(corrupt.status).toBe(422);
    const noOverwrite = await importBackupRoute(
      makeImportRequest({
        fileBytes: encryptedBytes,
        password: 'secret-pass-123',
        overwrite: 'false',
        cookie: target.cookie,
      }),
    );
    expect(noOverwrite.status).toBe(400);
    const wrongOrigin = await importBackupRoute(
      makeImportRequest({
        fileBytes: encryptedBytes,
        password: 'secret-pass-123',
        cookie: target.cookie,
        origin: 'https://evil.example',
      }),
    );
    expect(wrongOrigin.status).toBe(403);
    const stillOld = await pool.query(
      'SELECT name FROM knowledge_bases WHERE user_id = $1 AND status = $2',
      [target.user.id, 'active'],
    );
    expect(stillOld.rows.map((row) => row.name)).toEqual(['目标保留知识库']);

    const importResponse = await importBackupRoute(
      makeImportRequest({
        fileBytes: encryptedBytes,
        password: 'secret-pass-123',
        cookie: target.cookie,
        idempotencyKey: 'import-key-1',
      }),
    );
    expect(importResponse.status).toBe(202);
    const importJob = (await importResponse.json()) as BackupJobDto;
    const importReplay = await importBackupRoute(
      makeImportRequest({
        fileBytes: encryptedBytes,
        password: 'secret-pass-123',
        cookie: target.cookie,
        idempotencyKey: 'import-key-1',
      }),
    );
    expect(importReplay.status).toBe(202);
    expect(((await importReplay.json()) as BackupJobDto).id).toBe(importJob.id);
    const importDone = await waitForJob(target.cookie, importJob.id);
    expect(importDone.status).toBe('succeeded');

    const activeKb = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM knowledge_bases WHERE user_id = $1 AND status = 'active' ORDER BY name`,
      [target.user.id],
    );
    expect(activeKb.rows.map((row) => row.name)).toHaveLength(2);
    expect(activeKb.rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['目标保留知识库', '源活跃知识库']),
    );
    const placeholderKbId = activeKb.rows.find((row) => row.name === '源活跃知识库')!.id;
    const activeDoc = await pool.query<{ name: string; deleted_at: Date | null }>(
      `SELECT name, deleted_at FROM documents WHERE id = $1`,
      [targetActive.docId],
    );
    expect(activeDoc.rows[0]).toMatchObject({ name: '目标保留资料.txt', deleted_at: null });
    const activeSession = await pool.query<{ title: string; status: string }>(
      `SELECT title, status FROM chat_sessions WHERE id = $1`,
      [targetActive.sessionId],
    );
    expect(activeSession.rows[0]).toEqual({ title: '备份会话', status: 'active' });
    const memoryRows = await pool.query<{ content: string }>(
      `SELECT content FROM memories WHERE user_id = $1`,
      [target.user.id],
    );
    expect(memoryRows.rows.map((row) => row.content)).toEqual(['目标保留记忆']);
    const preservedService = await pool.query<{ api_key_ciphertext: string }>(
      'SELECT api_key_ciphertext FROM model_services WHERE user_id = $1',
      [target.user.id],
    );
    expect(preservedService.rows[0]?.api_key_ciphertext).toBe('v1.sensitive-ciphertext');
    const preservedUsage = await pool.query<{ id: string }>(
      'SELECT id FROM usage_events WHERE user_id = $1',
      [target.user.id],
    );
    expect(preservedUsage.rows.map((row) => row.id)).toEqual([usage.rows[0]!.id]);
    const settingsRows = await pool.query<{ accent: string; theme: string }>(
      'SELECT accent, theme FROM user_settings WHERE user_id = $1',
      [target.user.id],
    );
    expect(settingsRows.rows[0]).toEqual({ accent: 'violet', theme: 'dark' });

    const oldTrashKb = await pool.query('SELECT id FROM knowledge_bases WHERE id = $1', [
      targetExtraTrash.deletedKbId,
    ]);
    expect(oldTrashKb.rows).toHaveLength(0);
    const oldTrashDoc = await pool.query('SELECT id FROM documents WHERE id = $1', [
      targetExtraTrash.topDeletedDocId,
    ]);
    expect(oldTrashDoc.rows).toHaveLength(0);
    const oldTrashSession = await pool.query('SELECT id FROM chat_sessions WHERE id = $1', [
      targetExtraTrash.deletedSessionId,
    ]);
    expect(oldTrashSession.rows).toHaveLength(0);

    const importedKb = await pool.query<{
      id: string;
      name: string;
      status: string;
      embedding_model_id: string | null;
      deleted_at: Date | null;
    }>(
      `SELECT id, name, status, embedding_model_id, deleted_at
       FROM knowledge_bases WHERE user_id = $1 AND status = 'deleted'`,
      [target.user.id],
    );
    expect(importedKb.rows).toHaveLength(1);
    expect(importedKb.rows[0]).toMatchObject({
      name: '加密导出回收站知识库',
      status: 'deleted',
      embedding_model_id: null,
    });
    const newKbId = importedKb.rows[0]!.id;
    expect(newKbId).not.toBe(sourceTrash.deletedKbId);
    expect(importedKb.rows[0]?.deleted_at).toBeTruthy();

    const importedCollection = await pool.query<{ id: string; name: string }>(
      'SELECT id, name FROM collections WHERE user_id = $1 AND kb_id = $2',
      [target.user.id, newKbId],
    );
    expect(importedCollection.rows).toHaveLength(1);
    expect(importedCollection.rows[0]?.name).toBe('回收站文件夹');
    const importedKbDoc = await pool.query<{
      id: string;
      name: string;
      raw_text: string;
      chunk_count: number;
      deleted_at: Date | null;
    }>(
      `SELECT id, name, raw_text, chunk_count, deleted_at FROM documents
       WHERE user_id = $1 AND kb_id = $2`,
      [target.user.id, newKbId],
    );
    expect(importedKbDoc.rows[0]).toMatchObject({
      name: '加密导出回收站资料.txt',
      raw_text: '加密导出回收站资料正文',
      chunk_count: 1,
    });
    expect(importedKbDoc.rows[0]?.deleted_at).toBeTruthy();
    const newKbDocId = importedKbDoc.rows[0]!.id;
    const importedChunk = await pool.query<{
      text: string;
      index_status: string;
      deleted_at: Date | null;
    }>('SELECT text, index_status, deleted_at FROM chunks WHERE document_id = $1', [newKbDocId]);
    expect(importedChunk.rows[0]).toMatchObject({
      text: '加密导出回收站分块正文',
      index_status: 'stale',
    });
    expect(importedChunk.rows[0]?.deleted_at).toBeTruthy();

    const importedTopDoc = await pool.query<{
      id: string;
      kb_id: string;
      name: string;
      deleted_at: Date | null;
    }>(
      `SELECT id, kb_id, name, deleted_at FROM documents
       WHERE user_id = $1 AND kb_id = $2 AND deleted_at IS NOT NULL`,
      [target.user.id, placeholderKbId],
    );
    expect(importedTopDoc.rows).toHaveLength(1);
    expect(importedTopDoc.rows[0]).toMatchObject({
      kb_id: placeholderKbId,
      name: '加密导出顶层回收站资料.txt',
    });
    expect(importedTopDoc.rows[0]?.deleted_at).toBeTruthy();
    const newTopDocId = importedTopDoc.rows[0]!.id;

    const importedSession = await pool.query<{
      id: string;
      title: string;
      status: string;
      kb_ids: string[];
      deleted_at: Date | null;
    }>(
      `SELECT id, title, status, kb_ids, deleted_at FROM chat_sessions
       WHERE user_id = $1 AND status = 'deleted'`,
      [target.user.id],
    );
    expect(importedSession.rows).toHaveLength(1);
    expect(importedSession.rows[0]).toMatchObject({
      title: '加密导出回收站会话',
      status: 'deleted',
      kb_ids: [newKbId],
    });
    expect(importedSession.rows[0]?.deleted_at).toBeTruthy();
    const importedRun = await pool.query<{
      question: string;
      answer: string;
      citations_json: Array<Record<string, unknown>>;
    }>('SELECT question, answer, citations_json FROM chat_runs WHERE session_id = $1', [
      importedSession.rows[0]!.id,
    ]);
    expect(importedRun.rows).toHaveLength(1);
    expect(importedRun.rows[0]).toMatchObject({
      question: '加密导出回收站问题',
      answer: '加密导出回收站回答',
    });
    expect(importedRun.rows[0]?.citations_json[0]).toMatchObject({
      kb_id: newKbId,
      document_id: newKbDocId,
    });

    const oldCleanup = await pool.query<{
      id: string;
      status: string;
      resource_type: string;
      resource_id: string;
      payload_json: Record<string, unknown>;
    }>(
      `SELECT id, status, resource_type, resource_id, payload_json
       FROM cleanup_jobs WHERE user_id = $1 AND resource_type = 'document'`,
      [target.user.id],
    );
    expect(oldCleanup.rows).toHaveLength(1);
    expect(oldCleanup.rows[0]).toMatchObject({
      status: 'queued',
      resource_type: 'document',
      resource_id: targetExtraTrash.topDeletedDocId,
      payload_json: { oss_key: oldStorageKey },
    });
    const cleanupOutcome = await processCleanupJob(
      { jobId: oldCleanup.rows[0]!.id, attempt: 0 },
      { storage: targetStorage },
    );
    expect(cleanupOutcome).toMatchObject({ status: 'succeeded', deletedObjectCount: 1 });
    await expect(targetStorage.getObject(oldStorageKey)).rejects.toThrow();

    const restoreKb = await restoreTrashRoute(
      makeRequest('/api/v1/trash/restore', {
        method: 'POST',
        cookie: target.cookie,
        body: { resource_type: 'knowledge_base', id: newKbId },
      }),
    );
    expect(restoreKb.status).toBe(200);
    const restoredKb = await pool.query<{ status: string; deleted_at: Date | null }>(
      'SELECT status, deleted_at FROM knowledge_bases WHERE id = $1',
      [newKbId],
    );
    expect(restoredKb.rows[0]).toMatchObject({ status: 'active', deleted_at: null });
    const restoredDoc = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM documents WHERE id = $1',
      [newKbDocId],
    );
    expect(restoredDoc.rows[0]?.deleted_at).toBeNull();
    const restoreDoc = await restoreTrashRoute(
      makeRequest('/api/v1/trash/restore', {
        method: 'POST',
        cookie: target.cookie,
        body: { resource_type: 'document', id: newTopDocId },
      }),
    );
    expect(restoreDoc.status).toBe(200);
    const restoredTopDoc = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM documents WHERE id = $1',
      [newTopDocId],
    );
    expect(restoredTopDoc.rows[0]?.deleted_at).toBeNull();
    const restoreSession = await restoreTrashRoute(
      makeRequest('/api/v1/trash/restore', {
        method: 'POST',
        cookie: target.cookie,
        body: { resource_type: 'chat_session', id: importedSession.rows[0]!.id },
      }),
    );
    expect(restoreSession.status).toBe(200);

    const failingPayload = {
      format: 'ragbase-backup',
      version: 2,
      exported_at: '2026-12-22T12:00:00.000Z',
      include_trash: true,
      data: {
        user_settings: {
          theme: 'light',
          font_size: 12,
          send_mode: 'enter',
          accent: 'blue',
          reduce_motion: false,
          updated_at: '2026-12-22T12:00:00.000Z',
        },
        trash: {
          knowledge_bases: [],
          collections: [],
          documents: [
            {
              id: randomUUID(),
              kb_id: randomUUID(),
              collection_id: null,
              name: '悬空资料.txt',
              doc_type: 'document',
              format: 'txt',
              mime_type: null,
              size_bytes: 1,
              source: 'custom_text',
              source_ref: null,
              raw_text: 'x',
              parse_config_json: {},
              status: 'indexed',
              error_code: null,
              error_message: null,
              chunk_count: 0,
              tags: [],
              is_disabled: false,
              created_at: '2026-12-22T12:00:00.000Z',
              updated_at: '2026-12-22T12:00:00.000Z',
              deleted_at: '2026-12-22T12:00:00.000Z',
            },
          ],
          chunks: [],
          chat_sessions: [],
          chat_runs: [],
        },
      },
    };
    const rollbackResponse = await importBackupRoute(
      makeImportRequest({
        fileBytes: Buffer.from(JSON.stringify(failingPayload), 'utf8'),
        cookie: target.cookie,
      }),
    );
    expect(rollbackResponse.status).toBe(202);
    const rollbackJob = (await rollbackResponse.json()) as BackupJobDto;
    const rollbackDone = await waitForJob(target.cookie, rollbackJob.id, 'failed');
    expect(rollbackDone).toMatchObject({
      status: 'failed',
      error_code: 'BACKUP_IMPORT_FAILED',
      download_url: null,
    });
    const settingsAfterRollback = await pool.query<{ accent: string; theme: string }>(
      'SELECT accent, theme FROM user_settings WHERE user_id = $1',
      [target.user.id],
    );
    expect(settingsAfterRollback.rows[0]).toEqual({ accent: 'violet', theme: 'dark' });
    const kbAfterRollback = await pool.query<{ name: string; status: string }>(
      'SELECT name, status FROM knowledge_bases WHERE user_id = $1 ORDER BY name',
      [target.user.id],
    );
    expect(kbAfterRollback.rows).toEqual(
      expect.arrayContaining([
        { name: '目标保留知识库', status: 'active' },
        { name: '源活跃知识库', status: 'active' },
        { name: '加密导出回收站知识库', status: 'active' },
      ]),
    );
  }, 90_000);

  it('deletes accounts immediately, revokes sessions, anonymizes identity and queues cleanup', async () => {
    const user = await login('delete-me@example.test');
    const seeded = await seedBasicUserData({
      userId: user.user.id,
      kbName: '待注销知识库',
      docName: '待注销资料.txt',
      chunkText: '待注销分块',
      memory: '待注销记忆',
      withModel: true,
    });
    const storage = createPrivateObjectStorage(getServerConfig());
    const docKey = buildUserDocumentObjectKey({
      prefix: getServerConfig().oss.prefix,
      userId: user.user.id,
      extension: 'txt',
    });
    await storage.putObject({
      key: docKey,
      body: Buffer.from('待注销资料原文件'),
      contentType: 'text/plain',
    });
    await pool.query('UPDATE documents SET oss_key = $1 WHERE id = $2', [docKey, seeded.docId]);
    const backupKey = buildUserDocumentObjectKey({
      prefix: getServerConfig().oss.prefix,
      userId: user.user.id,
      extension: 'json',
    }).replace('/documents/', '/backups/');
    await storage.putObject({
      key: backupKey,
      body: Buffer.from('{"format":"ragbase-backup"}', 'utf8'),
      contentType: 'application/json',
    });
    await pool.query(
      `INSERT INTO backup_jobs (user_id, kind, encryption, status, oss_key)
       VALUES ($1, 'export', 'none', 'succeeded', $2)`,
      [user.user.id, backupKey],
    );
    await pool.query(
      `INSERT INTO feedbacks (user_id, run_id, query, answer, rating, note)
       VALUES ($1, $2, '待注销问题', '待注销回答', 'up', '待注销备注')`,
      [user.user.id, seeded.runId],
    );
    await pool.query(
      `INSERT INTO retrieval_logs (user_id, session_id, run_id, query, kb_ids, search_mode, top_k, hit_count, latency_ms, sources_json)
       VALUES ($1, $2, $3, '待注销检索', ARRAY[$4::uuid], 'hybrid', 5, 1, 10, '[]'::jsonb)`,
      [user.user.id, seeded.sessionId, seeded.runId, seeded.kbId],
    );
    await pool.query(
      `INSERT INTO usage_events (user_id, provider_key, model_name, operation, status, currency)
       VALUES ($1, 'amd', 'test', 'chat', 'success', 'CNY')`,
      [user.user.id],
    );

    await flushRedis();
    sink.clear();
    const sendCode = await sendEmailCodeRoute(
      makeRequest('/api/v1/auth/email-code', {
        method: 'POST',
        cookie: user.cookie,
        body: { email: user.user.email, purpose: 'delete_account' },
      }),
    );
    expect(sendCode.status).toBe(204);
    const code = sink.lastCode();

    const wrongCode = await deleteAccountRoute(
      makeRequest('/api/v1/account/delete', {
        method: 'POST',
        cookie: user.cookie,
        body: { code: code === '000000' ? '111111' : '000000' },
      }),
    );
    expect(wrongCode.status).toBe(400);
    expect(((await wrongCode.json()) as ErrorBody).error.code).toBe(
      'ACCOUNT_DELETE_CONFIRMATION_INVALID',
    );
    const noOrigin = await deleteAccountRoute(
      makeRequest('/api/v1/account/delete', {
        method: 'POST',
        cookie: user.cookie,
        body: { code },
        origin: null,
      }),
    );
    expect(noOrigin.status).toBe(403);

    const deleted = await deleteAccountRoute(
      makeRequest('/api/v1/account/delete', {
        method: 'POST',
        cookie: user.cookie,
        body: { code },
      }),
    );
    expect(deleted.status).toBe(204);
    expect(deleted.headers.getSetCookie().some((cookie) => cookie.includes('Max-Age=0'))).toBe(
      true,
    );

    const afterDeleteSession = await getGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', { cookie: user.cookie }),
    );
    expect(afterDeleteSession.status).toBe(401);

    const userRow = await pool.query<{
      email: string;
      display_name: string | null;
      status: string;
      role: string;
      email_verified: boolean;
      deleted_at: Date | null;
    }>(
      `SELECT email, display_name, status, role, email_verified, deleted_at
       FROM users WHERE id = $1`,
      [user.user.id],
    );
    expect(userRow.rows[0]).toMatchObject({
      email: `deleted+${user.user.id}@deleted.invalid`,
      display_name: null,
      status: 'deleted',
      role: 'user',
      email_verified: false,
    });
    expect(userRow.rows[0]?.deleted_at).toBeTruthy();

    const counts = await pool.query<{
      sessions: number;
      memories: number;
      chat_sessions: number;
      feedbacks: number;
      retrieval_logs: number;
      usage_events: number;
      user_settings: number;
      memory_settings: number;
      model_services: number;
      backup_jobs: number;
      account_codes: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM sessions WHERE user_id = $1) AS sessions,
         (SELECT count(*)::int FROM memories WHERE user_id = $1) AS memories,
         (SELECT count(*)::int FROM chat_sessions WHERE user_id = $1) AS chat_sessions,
         (SELECT count(*)::int FROM feedbacks WHERE user_id = $1) AS feedbacks,
         (SELECT count(*)::int FROM retrieval_logs WHERE user_id = $1) AS retrieval_logs,
         (SELECT count(*)::int FROM usage_events WHERE user_id = $1) AS usage_events,
         (SELECT count(*)::int FROM user_settings WHERE user_id = $1) AS user_settings,
         (SELECT count(*)::int FROM memory_settings WHERE user_id = $1) AS memory_settings,
         (SELECT count(*)::int FROM model_services WHERE user_id = $1) AS model_services,
         (SELECT count(*)::int FROM backup_jobs WHERE user_id = $1) AS backup_jobs,
         (SELECT count(*)::int FROM account_deletion_codes WHERE user_id = $1) AS account_codes`,
      [user.user.id],
    );
    expect(counts.rows[0]).toEqual({
      sessions: 0,
      memories: 0,
      chat_sessions: 0,
      feedbacks: 0,
      retrieval_logs: 0,
      usage_events: 0,
      user_settings: 0,
      memory_settings: 0,
      model_services: 0,
      backup_jobs: 0,
      account_codes: 0,
    });
    await expect(storage.getObject(backupKey)).rejects.toThrow();

    const kbRow = await pool.query<{ status: string }>(
      'SELECT status FROM knowledge_bases WHERE id = $1',
      [seeded.kbId],
    );
    expect(kbRow.rows[0]?.status).toBe('deleting');
    const cleanupRow = await pool.query<{
      id: string;
      resource_type: string;
      resource_id: string;
      status: string;
    }>(
      `SELECT id, resource_type, resource_id, status
       FROM cleanup_jobs WHERE user_id = $1 AND resource_type = 'knowledge_base'`,
      [user.user.id],
    );
    expect(cleanupRow.rows).toHaveLength(1);
    expect(cleanupRow.rows[0]).toMatchObject({
      resource_type: 'knowledge_base',
      resource_id: seeded.kbId,
      status: 'queued',
    });

    const cleanupOutcome = await processCleanupJob(
      { jobId: cleanupRow.rows[0]!.id, attempt: 0 },
      { storage },
    );
    expect(cleanupOutcome.status).toBe('succeeded');
    await expect(storage.getObject(docKey)).rejects.toThrow();
    const remainingKb = await pool.query('SELECT id FROM knowledge_bases WHERE id = $1', [
      seeded.kbId,
    ]);
    expect(remainingKb.rows).toHaveLength(0);
    const remainingDocs = await pool.query('SELECT id FROM documents WHERE kb_id = $1', [
      seeded.kbId,
    ]);
    expect(remainingDocs.rows).toHaveLength(0);

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE actor_user_id = $1 AND action = 'account.delete'`,
      [user.user.id],
    );
    expect(audit.rows).toHaveLength(1);

    const reRegistered = await login('delete-me@example.test');
    expect(reRegistered.user.id).not.toBe(user.user.id);
  }, 60_000);
});
