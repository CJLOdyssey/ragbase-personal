import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as listBackupsRoute, POST as createBackupRoute } from '@/app/api/v1/backups/route';
import { GET as getBackupRoute } from '@/app/api/v1/backups/[id]/route';
import { GET as downloadBackupRoute } from '@/app/api/v1/backups/[id]/download/route';
import { POST as importBackupRoute } from '@/app/api/v1/backups/import/route';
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
  await pool.query('TRUNCATE users, verifications, sessions, audit_logs RESTART IDENTITY CASCADE');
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

describe('backup export, import and account deletion API', () => {
  it('exports plaintext backups with optional trash and signed download URLs', async () => {
    const owner = await login('backup-owner@example.test');
    const other = await login('backup-other@example.test');
    const seeded = await seedBasicUserData({
      userId: owner.user.id,
      kbName: '导出知识库',
      docName: '导出资料.txt',
      chunkText: '可备份的分块正文',
      memory: '偏好简洁回答',
      withDeleted: true,
      withModel: true,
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
    expect(((await inProgress.json()) as ErrorBody).error.code).toBe('BACKUP_IN_PROGRESS');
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
    expect(job).toMatchObject({
      kind: 'export',
      encryption: 'none',
      status: 'queued',
      download_url: null,
      error_code: null,
    });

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
    expect(succeeded.download_url).toContain(`/api/v1/backups/${job.id}/download?exp=`);

    const downloaded = await downloadPayload(succeeded.download_url as string);
    expect(downloaded.response.status).toBe(200);
    expect(downloaded.response.headers.get('content-disposition')).toContain('attachment');
    expect(downloaded.raw).not.toContain('v1.sensitive-ciphertext');
    expect(downloaded.raw).not.toContain('敏感模型配置');
    const data = downloaded.payload.data as Record<string, Array<Record<string, unknown>>>;
    expect(downloaded.payload.include_trash).toBe(false);
    expect(data.knowledge_bases?.[0]).toMatchObject({
      id: seeded.kbId,
      name: '导出知识库',
      status: 'active',
    });
    expect(data.documents).toHaveLength(1);
    expect(data.documents?.[0]).toMatchObject({ id: seeded.docId, name: '导出资料.txt' });
    expect(data.chunks?.[0]).toMatchObject({ text: '可备份的分块正文' });
    expect(data.chat_sessions).toHaveLength(1);
    expect(data.chat_runs).toHaveLength(1);
    expect(data.chat_runs?.[0]).toMatchObject({ question: '备份问题', answer: '备份回答' });
    expect(data.memories).toHaveLength(1);
    expect(data.memories?.[0]?.content).toBe('偏好简洁回答');
    expect(data.user_settings).toMatchObject({
      theme: 'dark',
      font_size: 16,
      send_mode: 'ctrl_enter',
      accent: 'teal',
      reduce_motion: true,
    });
    const allNames = JSON.stringify(data);
    expect(allNames).not.toContain('回收站记忆');
    expect(allNames).not.toContain('回收站资料');
    expect(allNames).not.toContain('回收站会话');

    const listResponse = await listBackupsRoute(
      makeRequest('/api/v1/backups?page=1&page_size=10', { cookie: owner.cookie }),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      items: BackupJobDto[];
      pagination: { total: number; page: number; page_size: number; has_more: boolean };
    };
    expect(listBody.items.map((item) => item.id)).toContain(job.id);
    expect(listBody.pagination).toEqual({ page: 1, page_size: 10, total: 1, has_more: false });

    const crossUser = await getBackupRoute(
      makeRequest(`/api/v1/backups/${job.id}`, { cookie: other.cookie }),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(crossUser.status).toBe(404);
    expect(((await crossUser.json()) as ErrorBody).error.code).toBe('BACKUP_NOT_FOUND');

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
    const trashData = withTrashDownload.payload.data as Record<
      string,
      Array<Record<string, unknown>>
    >;
    expect(withTrashDownload.payload.include_trash).toBe(true);
    expect(JSON.stringify(trashData)).toContain('回收站记忆');
    expect(JSON.stringify(trashData)).toContain('回收站资料');
    expect(JSON.stringify(trashData)).toContain('回收站会话');
  }, 60_000);

  it('round-trips encrypted backups with remapped IDs, stale chunks and rollback protection', async () => {
    const owner = await login('backup-source@example.test');
    const target = await login('backup-target@example.test');
    const seeded = await seedBasicUserData({
      userId: owner.user.id,
      kbName: '加密导出知识库',
      docName: '加密资料.txt',
      chunkText: '加密备份中的分块正文',
      memory: '加密备份中的长期记忆',
    });
    await pool.query(
      `UPDATE user_settings SET accent = 'violet', theme = 'dark' WHERE user_id = $1`,
      [owner.user.id],
    );
    const exportResponse = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: { encryption: 'aes256gcm', password: 'secret-pass-123' },
      }),
    );
    expect(exportResponse.status).toBe(202);
    const exportJob = (await exportResponse.json()) as BackupJobDto;
    const exportDone = await waitForJob(owner.cookie, exportJob.id);
    const encryptedDownload = await downloadPayload(exportDone.download_url as string);
    expect(encryptedDownload.response.status).toBe(200);
    expect(encryptedDownload.raw).not.toContain('加密导出知识库');
    expect(encryptedDownload.raw).not.toContain('加密备份中的分块正文');
    const envelope = encryptedDownload.payload as {
      encryption: string;
      kdf: { iterations: number };
      cipher: string;
      ciphertext: string;
    };
    expect(envelope.encryption).toBe('aes256gcm');
    expect(envelope.kdf.iterations).toBe(600_000);
    expect(envelope.cipher).toBe('aes-256-gcm');
    expect(envelope.ciphertext.length).toBeGreaterThan(50);
    const secretOptions = await pool.query<{ options_json: Record<string, unknown> }>(
      'SELECT options_json FROM backup_jobs WHERE id = $1',
      [exportJob.id],
    );
    expect(JSON.stringify(secretOptions.rows[0]?.options_json)).not.toContain(
      'password_ciphertext',
    );
    const encryptedBytes = Buffer.from(encryptedDownload.raw, 'utf8');

    await pool.query(
      `INSERT INTO model_services
         (user_id, provider_key, display_name, base_url, api_key_ciphertext, api_key_last4)
       VALUES ($1, 'amd', '保留的模型服务', 'https://api.example.test/v1', 'v1.keep-ciphertext', '5678')`,
      [target.user.id],
    );
    const serviceRow = await pool.query<{ id: string }>(
      'SELECT id FROM model_services WHERE user_id = $1',
      [target.user.id],
    );
    const embeddingModel = await pool.query<{ id: string }>(
      `INSERT INTO models (user_id, service_id, name, model_type, enabled)
       VALUES ($1, $2, '保留的嵌入模型', 'embedding', true) RETURNING id`,
      [target.user.id, serviceRow.rows[0]!.id],
    );
    await pool.query(
      `INSERT INTO model_bindings (user_id, binding_key, model_id)
       VALUES ($1, 'embedding', $2)`,
      [target.user.id, embeddingModel.rows[0]!.id],
    );
    const targetStorage = createPrivateObjectStorage(getServerConfig());
    const oldStorageKey = buildUserDocumentObjectKey({
      prefix: getServerConfig().oss.prefix,
      userId: target.user.id,
      extension: 'txt',
    });
    await targetStorage.putObject({
      key: oldStorageKey,
      body: Buffer.from('将被覆盖清理的旧文件'),
      contentType: 'text/plain',
    });
    const oldKb = await pool.query<{ id: string }>(
      `INSERT INTO knowledge_bases (user_id, name, kb_type, status)
       VALUES ($1, '旧数据知识库', 'dataset', 'active') RETURNING id`,
      [target.user.id],
    );
    const oldDoc = await pool.query<{ id: string }>(
      `INSERT INTO documents
         (user_id, kb_id, name, doc_type, format, size_bytes, source, oss_key, status)
       VALUES ($1, $2, '旧资料.txt', 'document', 'txt', 30, 'upload', $3, 'indexed') RETURNING id`,
      [target.user.id, oldKb.rows[0]!.id, oldStorageKey],
    );
    await pool.query(
      `INSERT INTO memories (user_id, content, enabled) VALUES ($1, '旧记忆', true)`,
      [target.user.id],
    );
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
    expect(((await corrupt.json()) as ErrorBody).error.code).toBe('BACKUP_INVALID_FILE');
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
    expect(((await wrongOrigin.json()) as ErrorBody).error.code).toBe('FORBIDDEN');
    const stillOld = await pool.query('SELECT name FROM knowledge_bases WHERE user_id = $1', [
      target.user.id,
    ]);
    expect(stillOld.rows.map((row) => row.name)).toEqual(['旧数据知识库']);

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
    expect(importJob).toMatchObject({
      kind: 'import',
      encryption: 'aes256gcm',
      status: 'queued',
      download_url: null,
    });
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

    const kbRows = await pool.query<{
      id: string;
      name: string;
      embedding_model_id: string | null;
    }>('SELECT id, name, embedding_model_id FROM knowledge_bases WHERE user_id = $1', [
      target.user.id,
    ]);
    expect(kbRows.rows).toHaveLength(1);
    expect(kbRows.rows[0]?.name).toBe('加密导出知识库');
    expect(kbRows.rows[0]?.id).not.toBe(seeded.kbId);
    expect(kbRows.rows[0]?.embedding_model_id).toBeNull();
    const newKbId = kbRows.rows[0]!.id;

    const collectionRows = await pool.query<{ name: string }>(
      'SELECT name FROM collections WHERE user_id = $1 AND kb_id = $2',
      [target.user.id, newKbId],
    );
    expect(collectionRows.rows.map((row) => row.name)).toEqual(['项目资料']);
    const docRows = await pool.query<{
      id: string;
      name: string;
      oss_key: string | null;
      raw_text: string | null;
      status: string;
      chunk_count: number;
    }>(
      'SELECT id, name, oss_key, raw_text, status, chunk_count FROM documents WHERE user_id = $1',
      [target.user.id],
    );
    expect(docRows.rows).toHaveLength(1);
    expect(docRows.rows[0]).toMatchObject({
      name: '加密资料.txt',
      oss_key: null,
      raw_text: '加密备份中的分块正文',
      chunk_count: 1,
    });
    const newDocId = docRows.rows[0]!.id;
    expect(newDocId).not.toBe(seeded.docId);
    const chunkRows = await pool.query<{
      id: string;
      text: string;
      index_status: string;
      embedding: unknown;
    }>('SELECT id, text, index_status, embedding FROM chunks WHERE user_id = $1', [target.user.id]);
    expect(chunkRows.rows).toHaveLength(1);
    expect(chunkRows.rows[0]).toMatchObject({
      text: '加密备份中的分块正文',
      index_status: 'stale',
      embedding: null,
    });
    const newChunkId = chunkRows.rows[0]!.id;
    const sessionRows = await pool.query<{ id: string; kb_ids: string[] }>(
      'SELECT id, kb_ids FROM chat_sessions WHERE user_id = $1',
      [target.user.id],
    );
    expect(sessionRows.rows).toHaveLength(1);
    expect(sessionRows.rows[0]?.kb_ids).toEqual([newKbId]);
    const runRows = await pool.query<{
      id: string;
      session_id: string;
      question: string;
      answer: string;
      citations_json: Array<Record<string, unknown>>;
    }>(
      'SELECT id, session_id, question, answer, citations_json FROM chat_runs WHERE user_id = $1',
      [target.user.id],
    );
    expect(runRows.rows).toHaveLength(1);
    expect(runRows.rows[0]).toMatchObject({
      session_id: sessionRows.rows[0]?.id,
      question: '备份问题',
      answer: '备份回答',
    });
    expect(runRows.rows[0]?.id).not.toBe(seeded.runId);
    expect(runRows.rows[0]?.citations_json[0]).toMatchObject({
      kb_id: newKbId,
      document_id: newDocId,
      chunk_id: newChunkId,
    });
    const memoryRows = await pool.query<{
      content: string;
      source_run_id: string | null;
    }>('SELECT content, source_run_id FROM memories WHERE user_id = $1', [target.user.id]);
    expect(memoryRows.rows).toHaveLength(1);
    expect(memoryRows.rows[0]).toMatchObject({
      content: '加密备份中的长期记忆',
      source_run_id: runRows.rows[0]?.id,
    });
    const settingsRows = await pool.query<{ accent: string; theme: string }>(
      'SELECT accent, theme FROM user_settings WHERE user_id = $1',
      [target.user.id],
    );
    expect(settingsRows.rows[0]).toEqual({ accent: 'violet', theme: 'dark' });

    const preservedService = await pool.query<{ api_key_ciphertext: string }>(
      'SELECT api_key_ciphertext FROM model_services WHERE user_id = $1',
      [target.user.id],
    );
    expect(preservedService.rows[0]?.api_key_ciphertext).toBe('v1.keep-ciphertext');
    const preservedUsage = await pool.query<{ id: string }>(
      'SELECT id FROM usage_events WHERE user_id = $1',
      [target.user.id],
    );
    expect(preservedUsage.rows.map((row) => row.id)).toEqual([usage.rows[0]!.id]);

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
      resource_id: oldDoc.rows[0]!.id,
      payload_json: { oss_key: oldStorageKey },
    });
    const cleanupOutcome = await processCleanupJob(
      { jobId: oldCleanup.rows[0]!.id, attempt: 0 },
      { storage: targetStorage },
    );
    expect(cleanupOutcome).toMatchObject({ status: 'succeeded', deletedObjectCount: 1 });
    await expect(targetStorage.getObject(oldStorageKey)).rejects.toThrow();

    const reindexRows = await pool.query<{
      id: string;
      source_type: string;
      status: string;
      document_id: string;
    }>('SELECT id, source_type, status, document_id FROM import_jobs WHERE user_id = $1', [
      target.user.id,
    ]);
    expect(reindexRows.rows).toHaveLength(1);
    expect(reindexRows.rows[0]).toMatchObject({
      source_type: 'reindex',
      status: 'queued',
      document_id: newDocId,
    });
    const docAfterQueue = await pool.query<{ status: string }>(
      'SELECT status FROM documents WHERE id = $1',
      [newDocId],
    );
    expect(docAfterQueue.rows[0]?.status).toBe('processing');

    const duplicatePayload = {
      format: 'ragbase-backup',
      version: 1,
      exported_at: '2026-12-22T12:00:00.000Z',
      include_trash: false,
      data: {
        knowledge_bases: [
          {
            id: randomUUID(),
            name: '重复知识库',
            description: null,
            avatar: null,
            kb_type: 'dataset',
            status: 'active',
            settings_json: {},
            created_at: '2026-12-22T12:00:00.000Z',
            updated_at: '2026-12-22T12:00:00.000Z',
            deleted_at: null,
          },
          {
            id: randomUUID(),
            name: '重复知识库',
            description: null,
            avatar: null,
            kb_type: 'dataset',
            status: 'active',
            settings_json: {},
            created_at: '2026-12-22T12:00:00.000Z',
            updated_at: '2026-12-22T12:00:00.000Z',
            deleted_at: null,
          },
        ],
        collections: [],
        documents: [],
        chunks: [],
        chat_sessions: [],
        chat_runs: [],
        memories: [],
        user_settings: null,
      },
    };
    const rollbackResponse = await importBackupRoute(
      makeImportRequest({
        fileBytes: Buffer.from(JSON.stringify(duplicatePayload), 'utf8'),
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
    const afterRollbackKb = await pool.query<{ name: string }>(
      'SELECT name FROM knowledge_bases WHERE user_id = $1',
      [target.user.id],
    );
    expect(afterRollbackKb.rows.map((row) => row.name)).toEqual(['加密导出知识库']);
    const afterRollbackMemory = await pool.query<{ content: string }>(
      'SELECT content FROM memories WHERE user_id = $1',
      [target.user.id],
    );
    expect(afterRollbackMemory.rows.map((row) => row.content)).toEqual(['加密备份中的长期记忆']);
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
