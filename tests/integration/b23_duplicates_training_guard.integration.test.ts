import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { GET as getKbRoute, PATCH as patchKbRoute } from '@/app/api/v1/knowledge-bases/[id]/route';
import { POST as importUrlRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/import-url/route';
import { POST as createCustomTextRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/custom-text/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { closeImportQueue, obliterateImportQueueForTests } from '@/lib/ingestion/queue';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.94';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-b23-123456';

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';
let goodRedisUrl = '';

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface JobBody {
  id: string;
  document_id: string | null;
  status: string;
  stage: string;
}

interface ImportResponse {
  jobs?: JobBody[];
  skipped?: Array<{
    file_index: number;
    name: string;
    reasons: string[];
    existing_document_ids: string[];
    existing_names: string[];
  }>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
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
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers);
  headers.set('x-real-ip', TEST_IP);
  headers.set('origin', ORIGIN);
  if (options.cookie) headers.set('cookie', options.cookie);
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

async function login(email: string): Promise<UserSession> {
  await flushRedis();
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
    }),
  );
  expect(verifyResponse.status).toBe(200);
  const body = (await verifyResponse.json()) as { user: UserSession['user'] };
  return { cookie: sessionCookiePair(verifyResponse), user: body.user };
}

async function createEmbeddingModels(cookie: string): Promise<[string, string]> {
  const serviceResponse = await createServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body: {
        provider_key: 'local',
        display_name: 'Local Embedding',
        base_url: 'http://127.0.0.1:9/v1',
        api_key: EMBEDDING_API_KEY,
      },
    }),
  );
  expect(serviceResponse.status).toBe(201);
  const service = (await serviceResponse.json()) as { id: string };
  const ids: string[] = [];
  for (const name of ['embed-one', 'embed-two']) {
    const modelResponse = await createModelRoute(
      makeRequest('/api/v1/models', {
        method: 'POST',
        cookie,
        body: { service_id: service.id, name, model_type: 'embedding' },
      }),
    );
    expect(modelResponse.status).toBe(201);
    ids.push(((await modelResponse.json()) as { id: string }).id);
  }
  return [ids[0] as string, ids[1] as string];
}

async function createKb(cookie: string, name: string, embeddingId: string): Promise<string> {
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

async function importUrls(
  cookie: string,
  kbId: string,
  body: unknown,
  idempotencyKey?: string,
): Promise<{ status: number; body: ImportResponse }> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const response = await importUrlRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/import-url`, {
      method: 'POST',
      cookie,
      body,
      headers,
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  return { status: response.status, body: (await response.json()) as ImportResponse };
}

async function importCustomText(
  cookie: string,
  kbId: string,
  body: unknown,
  idempotencyKey?: string,
): Promise<{ status: number; body: ImportResponse }> {
  const headers: Record<string, string> = {};
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const response = await createCustomTextRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/custom-text`, {
      method: 'POST',
      cookie,
      body,
      headers,
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  return { status: response.status, body: (await response.json()) as ImportResponse };
}

async function patchKb(
  cookie: string,
  kbId: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await patchKbRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}`, {
      method: 'PATCH',
      cookie,
      body,
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function getKb(cookie: string, kbId: string): Promise<Record<string, unknown>> {
  const response = await getKbRoute(makeRequest(`/api/v1/knowledge-bases/${kbId}`, { cookie }), {
    params: Promise.resolve({ id: kbId }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

async function documentCount(kbId: string): Promise<number> {
  const result = await pool.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM documents WHERE kb_id = $1 AND deleted_at IS NULL',
    [kbId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set for integration tests');
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) throw new Error('REDIS_URL is required for integration tests');
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/11';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase B23 测试';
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
  process.env.QUOTA_MAX_DOCUMENTS = '20';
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
  await obliterateImportQueueForTests();
  sink.clear();
  process.env.REDIS_URL = goodRedisUrl;
  process.env.QUOTA_MAX_DOCUMENTS = '20';
  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
});

afterEach(async () => {
  await closeImportQueue();
});

describe('server-side duplicates for URL and custom text imports', () => {
  it('enforces reject/skip/keep/overwrite for URL imports with server-returned details', async () => {
    const user = await login('b23url@example.test');
    const [embeddingId] = await createEmbeddingModels(user.cookie);
    const kbId = await createKb(user.cookie, 'B23 URL 去重知识库', embeddingId);
    const url = 'https://example.com/docs/a';

    const first = await importUrls(user.cookie, kbId, { urls: [url] });
    expect(first.status).toBe(202);
    expect(first.body.jobs).toHaveLength(1);
    expect(first.body.skipped).toEqual([]);
    const primaryDocId = first.body.jobs?.[0]?.document_id as string;

    const rejected = await importUrls(user.cookie, kbId, { urls: [url] });
    expect(rejected.status).toBe(409);
    expect(rejected.body.error?.code).toBe('DOCUMENT_DUPLICATE');
    expect(rejected.body.error?.details?.duplicates).toEqual([
      {
        file_index: 0,
        name: 'example.com/docs/a',
        reasons: ['name', 'url'],
        existing_document_id: primaryDocId,
        existing_name: 'example.com/docs/a',
      },
    ]);
    expect(await documentCount(kbId)).toBe(1);

    const skipped = await importUrls(user.cookie, kbId, {
      urls: [url],
      duplicate_policy: 'skip',
    });
    expect(skipped.status).toBe(202);
    expect(skipped.body.jobs).toEqual([]);
    expect(skipped.body.skipped).toEqual([
      {
        file_index: 0,
        name: 'example.com/docs/a',
        reasons: ['name', 'url'],
        existing_document_ids: [primaryDocId],
        existing_names: ['example.com/docs/a'],
      },
    ]);
    expect(await documentCount(kbId)).toBe(1);

    const kept = await importUrls(
      user.cookie,
      kbId,
      { urls: [url], duplicate_policy: 'keep' },
      'b23-url-keep-key',
    );
    expect(kept.status).toBe(202);
    expect(kept.body.jobs).toHaveLength(1);
    expect(kept.body.skipped).toEqual([]);
    expect(await documentCount(kbId)).toBe(2);
    const replayed = await importUrls(
      user.cookie,
      kbId,
      { urls: [url], duplicate_policy: 'keep' },
      'b23-url-keep-key',
    );
    expect(replayed.status).toBe(202);
    expect(replayed.body.jobs?.map((job) => job.id)).toEqual(kept.body.jobs?.map((job) => job.id));
    const hashConflict = await importUrls(
      user.cookie,
      kbId,
      { urls: [url], duplicate_policy: 'overwrite' },
      'b23-url-keep-key',
    );
    expect(hashConflict.status).toBe(409);
    expect(hashConflict.body.error?.code).toBe('IDEMPOTENCY_CONFLICT');

    const existingChunk = await pool.query<{ id: string }>(
      `INSERT INTO chunks (user_id, kb_id, document_id, chunk_index, text, content_hash, enabled, tags, metadata_json, index_status)
       SELECT user_id, kb_id, id, 0, 'old chunk', repeat('a', 64), true, ARRAY[]::text[], '{}'::jsonb, 'indexed'
       FROM documents WHERE id = $1 RETURNING id`,
      [primaryDocId],
    );
    expect(existingChunk.rows[0]?.id).toBeTruthy();

    const overwritten = await importUrls(user.cookie, kbId, {
      urls: [url],
      duplicate_policy: 'overwrite',
      selector: '.article',
    });
    expect(overwritten.status).toBe(202);
    expect(overwritten.body.jobs).toHaveLength(1);
    expect(overwritten.body.jobs?.[0]?.document_id).toBe(primaryDocId);
    expect(await documentCount(kbId)).toBe(1);
    const docRow = await pool.query<{
      status: string;
      chunk_count: number;
      parse_config: Record<string, unknown>;
      source_ref: string;
    }>(
      'SELECT status, chunk_count, parse_config_json AS parse_config, source_ref FROM documents WHERE id = $1',
      [primaryDocId],
    );
    expect(docRow.rows[0]).toMatchObject({
      status: 'pending',
      chunk_count: 0,
      source_ref: url,
    });
    expect(docRow.rows[0]?.parse_config.web_selector).toBe('.article');
    const chunksLeft = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM chunks WHERE document_id = $1',
      [primaryDocId],
    );
    expect(chunksLeft.rows[0]?.count).toBe(0);
    const activeJobs = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM import_jobs WHERE kb_id = $1 AND status IN ('queued','running')",
      [kbId],
    );
    expect(activeJobs.rows[0]?.count).toBe(1);
  });

  it('enforces reject/skip/keep/overwrite for custom text and returns {jobs, skipped}', async () => {
    const user = await login('b23custom@example.test');
    const [embeddingId] = await createEmbeddingModels(user.cookie);
    const kbId = await createKb(user.cookie, 'B23 自定义文本去重知识库', embeddingId);

    const first = await importCustomText(user.cookie, kbId, {
      name: '说明.md',
      text: '第一版内容',
    });
    expect(first.status).toBe(202);
    expect(first.body.jobs).toHaveLength(1);
    expect(first.body.skipped).toEqual([]);
    const primaryDocId = first.body.jobs?.[0]?.document_id as string;

    const byName = await importCustomText(user.cookie, kbId, {
      name: '说明.md',
      text: '第二版内容',
    });
    expect(byName.status).toBe(409);
    expect(byName.body.error?.code).toBe('DOCUMENT_DUPLICATE');
    expect(byName.body.error?.details?.duplicates).toEqual([
      {
        file_index: 0,
        name: '说明.md',
        reasons: ['name'],
        existing_document_id: primaryDocId,
        existing_name: '说明.md',
      },
    ]);

    const byContent = await importCustomText(user.cookie, kbId, {
      name: '副本.md',
      text: '第一版内容',
    });
    expect(byContent.status).toBe(409);
    expect(byContent.body.error?.details?.duplicates).toEqual([
      {
        file_index: 0,
        name: '副本.md',
        reasons: ['content'],
        existing_document_id: primaryDocId,
        existing_name: '说明.md',
      },
    ]);

    const skipped = await importCustomText(
      user.cookie,
      kbId,
      { name: '说明.md', text: '第三版内容', duplicate_policy: 'skip' },
      'b23-custom-skip-key',
    );
    expect(skipped.status).toBe(202);
    expect(skipped.body.jobs).toEqual([]);
    expect(skipped.body.skipped).toEqual([
      {
        file_index: 0,
        name: '说明.md',
        reasons: ['name'],
        existing_document_ids: [primaryDocId],
        existing_names: ['说明.md'],
      },
    ]);
    expect(await documentCount(kbId)).toBe(1);
    const skipReplay = await importCustomText(
      user.cookie,
      kbId,
      { name: '说明.md', text: '第三版内容', duplicate_policy: 'skip' },
      'b23-custom-skip-key',
    );
    expect(skipReplay.status).toBe(202);
    expect(skipReplay.body).toEqual(skipped.body);

    const kept = await importCustomText(user.cookie, kbId, {
      name: '说明.md',
      text: '第一版内容',
      duplicate_policy: 'keep',
    });
    expect(kept.status).toBe(202);
    expect(kept.body.jobs).toHaveLength(1);
    expect(await documentCount(kbId)).toBe(2);

    const existingChunk = await pool.query<{ id: string }>(
      `INSERT INTO chunks (user_id, kb_id, document_id, chunk_index, text, content_hash, enabled, tags, metadata_json, index_status)
       SELECT user_id, kb_id, id, 0, 'old custom chunk', repeat('b', 64), true, ARRAY[]::text[], '{}'::jsonb, 'indexed'
       FROM documents WHERE id = $1 RETURNING id`,
      [primaryDocId],
    );
    expect(existingChunk.rows[0]?.id).toBeTruthy();

    const overwritten = await importCustomText(user.cookie, kbId, {
      name: '说明.md',
      text: '覆盖后的内容',
      duplicate_policy: 'overwrite',
    });
    expect(overwritten.status).toBe(202);
    expect(overwritten.body.jobs).toHaveLength(1);
    expect(overwritten.body.jobs?.[0]?.document_id).toBe(primaryDocId);
    expect(await documentCount(kbId)).toBe(1);
    const docRow = await pool.query<{
      raw_text: string | null;
      status: string;
      chunk_count: number;
    }>('SELECT raw_text, status, chunk_count FROM documents WHERE id = $1', [primaryDocId]);
    expect(docRow.rows[0]).toEqual({
      raw_text: '覆盖后的内容',
      status: 'pending',
      chunk_count: 0,
    });
    const chunksLeft = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM chunks WHERE document_id = $1',
      [primaryDocId],
    );
    expect(chunksLeft.rows[0]?.count).toBe(0);
    const activeJobs = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM import_jobs WHERE kb_id = $1 AND status IN ('queued','running')",
      [kbId],
    );
    expect(activeJobs.rows[0]?.count).toBe(1);
  });

  it('blocks embedding model switch while pending/processing documents exist', async () => {
    const user = await login('b23guard@example.test');
    const [embeddingOne, embeddingTwo] = await createEmbeddingModels(user.cookie);
    const kbId = await createKb(user.cookie, 'B23 训练中知识库', embeddingOne);

    const initial = await importCustomText(user.cookie, kbId, {
      name: '训练资料.md',
      text: '用于校验索引模型切换守卫的正文',
    });
    expect(initial.status).toBe(202);
    const documentId = initial.body.jobs?.[0]?.document_id as string;

    expect(await getKb(user.cookie, kbId)).toMatchObject({ training_document_count: 1 });
    const blocked = await patchKb(user.cookie, kbId, { embedding_model_id: embeddingTwo });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({
      code: 'KB_TRAINING_IN_PROGRESS',
      details: { training_document_count: 1 },
    });

    const sameModel = await patchKb(user.cookie, kbId, { embedding_model_id: embeddingOne });
    expect(sameModel.status).toBe(200);
    const rename = await patchKb(user.cookie, kbId, { name: 'B23 训练中知识库-改名' });
    expect(rename.status).toBe(200);

    await pool.query("UPDATE documents SET status = 'processing' WHERE id = $1", [documentId]);
    expect(await getKb(user.cookie, kbId)).toMatchObject({ training_document_count: 1 });
    const stillBlocked = await patchKb(user.cookie, kbId, { embedding_model_id: embeddingTwo });
    expect(stillBlocked.status).toBe(409);
    expect(stillBlocked.body.error).toMatchObject({ code: 'KB_TRAINING_IN_PROGRESS' });

    await pool.query("UPDATE documents SET status = 'indexed' WHERE id = $1", [documentId]);
    expect(await getKb(user.cookie, kbId)).toMatchObject({ training_document_count: 0 });
    const allowed = await patchKb(user.cookie, kbId, { embedding_model_id: embeddingTwo });
    expect(allowed.status).toBe(200);
    expect(allowed.body.embedding_model_id).toBe(embeddingTwo);
  });
});
