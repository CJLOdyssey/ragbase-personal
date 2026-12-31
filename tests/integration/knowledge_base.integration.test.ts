import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as listKbRoute, POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import {
  DELETE as deleteKbRoute,
  GET as getKbRoute,
  PATCH as patchKbRoute,
} from '@/app/api/v1/knowledge-bases/[id]/route';
import { POST as restoreKbRoute } from '@/app/api/v1/knowledge-bases/[id]/restore/route';
import {
  GET as listCollectionsRoute,
  POST as createCollectionRoute,
} from '@/app/api/v1/knowledge-bases/[id]/collections/route';
import {
  DELETE as deleteCollectionRoute,
  PATCH as patchCollectionRoute,
} from '@/app/api/v1/collections/[id]/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.30';
let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

interface KbBody {
  id: string;
  name: string;
  description: string;
  embedding_model_id: string | null;
  status: string;
  deleted_at: string | null;
  document_count: number;
  chunk_count: number;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface CollectionBody {
  id: string;
  kb_id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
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
    rawBody?: string;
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
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.rawBody !== undefined
      ? { body: options.rawBody }
      : options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
  });
}

const sessionUserByCookie = new Map<string, string>();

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
  const body = (await verifyResponse.json()) as UserSession['user'] & { user: UserSession['user'] };
  const cookie = sessionCookiePair(verifyResponse);
  sessionUserByCookie.set(cookie, body.user.id);
  return { cookie, user: body.user };
}

function listKbs(cookie?: string, query = ''): Promise<Response> {
  return listKbRoute(
    makeRequest(`/api/v1/knowledge-bases${query ? `?${query}` : ''}`, { method: 'GET', cookie }),
  );
}

function createKb(
  cookie: string | undefined,
  body: unknown,
  options: { origin?: string | null; rawBody?: string } = {},
): Promise<Response> {
  return createKbRoute(
    makeRequest('/api/v1/knowledge-bases', {
      method: 'POST',
      cookie,
      origin: options.origin,
      ...(options.rawBody !== undefined ? { rawBody: options.rawBody } : { body }),
    }),
  );
}

function getKb(cookie: string | undefined, id: string): Promise<Response> {
  return getKbRoute(makeRequest(`/api/v1/knowledge-bases/${id}`, { method: 'GET', cookie }), {
    params: Promise.resolve({ id }),
  });
}

function patchKb(
  cookie: string | undefined,
  id: string,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return patchKbRoute(
    makeRequest(`/api/v1/knowledge-bases/${id}`, {
      method: 'PATCH',
      cookie,
      body,
      origin: options.origin,
    }),
    { params: Promise.resolve({ id }) },
  );
}

function deleteKb(cookie: string | undefined, id: string): Promise<Response> {
  return deleteKbRoute(makeRequest(`/api/v1/knowledge-bases/${id}`, { method: 'DELETE', cookie }), {
    params: Promise.resolve({ id }),
  });
}

function restoreKb(cookie: string | undefined, id: string): Promise<Response> {
  return restoreKbRoute(
    makeRequest(`/api/v1/knowledge-bases/${id}/restore`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id }) },
  );
}

function listCollections(cookie: string | undefined, kbId: string): Promise<Response> {
  return listCollectionsRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/collections`, { method: 'GET', cookie }),
    { params: Promise.resolve({ id: kbId }) },
  );
}

function createCollection(
  cookie: string | undefined,
  kbId: string,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return createCollectionRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/collections`, {
      method: 'POST',
      cookie,
      body,
      origin: options.origin,
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
}

function patchCollection(cookie: string | undefined, id: string, body: unknown): Promise<Response> {
  return patchCollectionRoute(
    makeRequest(`/api/v1/collections/${id}`, { method: 'PATCH', cookie, body }),
    { params: Promise.resolve({ id }) },
  );
}

function deleteCollection(cookie: string | undefined, id: string): Promise<Response> {
  return deleteCollectionRoute(
    makeRequest(`/api/v1/collections/${id}`, { method: 'DELETE', cookie }),
    { params: Promise.resolve({ id }) },
  );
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

const kbEmbeddingByCookie = new Map<string, string>();

async function ensureKbEmbedding(cookie: string): Promise<string> {
  const cached = kbEmbeddingByCookie.get(cookie);
  if (cached) return cached;
  const userId = sessionUserByCookie.get(cookie);
  if (!userId) throw new Error('session not found for KB test cookie');
  const id = await seedModel(userId, { modelType: 'embedding' });
  kbEmbeddingByCookie.set(cookie, id);
  return id;
}

async function createKbOk(cookie: string, body: unknown): Promise<KbBody> {
  const embedding_model_id = await ensureKbEmbedding(cookie);
  const payload =
    body && typeof body === 'object' && !Array.isArray(body)
      ? { embedding_model_id, ...(body as Record<string, unknown>) }
      : body;
  const response = await createKb(cookie, payload);
  expect(response.status).toBe(201);
  return (await response.json()) as KbBody;
}

async function createCollectionOk(
  cookie: string,
  kbId: string,
  body: unknown,
): Promise<CollectionBody> {
  const response = await createCollection(cookie, kbId, body);
  expect(response.status).toBe(201);
  return (await response.json()) as CollectionBody;
}

function halfVector(): string {
  return `[${Array.from({ length: 2048 }, () => '0.1').join(',')}]`;
}

async function seedDocument(
  userId: string,
  kbId: string,
  collectionId: string | null,
  name: string,
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO documents (user_id, kb_id, collection_id, name, format, source, status)
     VALUES ($1, $2, $3, $4, 'md', 'upload', 'indexed')
     RETURNING id`,
    [userId, kbId, collectionId, name],
  );
  return result.rows[0]?.id as string;
}

async function seedChunk(input: {
  userId: string;
  documentId: string;
  kbId: string;
  chunkIndex: number;
  embedding: 'vector' | null;
  indexStatus: 'indexed' | 'pending';
  enabled?: boolean;
}): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, document_id, kb_id, chunk_index, text, content_hash, embedding, index_status, enabled)
     VALUES ($1, $2, $3, $4, $5, $6, $7::halfvec(2048), $8, $9)
     RETURNING id`,
    [
      input.userId,
      input.documentId,
      input.kbId,
      input.chunkIndex,
      `chunk ${input.chunkIndex}`,
      String(input.chunkIndex).padStart(64, 'a'),
      input.embedding === 'vector' ? halfVector() : null,
      input.indexStatus,
      input.enabled ?? true,
    ],
  );
  return result.rows[0]?.id as string;
}

async function seedImportJob(userId: string, kbId: string, documentId: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO import_jobs (user_id, kb_id, document_id, source_type, status, stage)
     VALUES ($1, $2, $3, 'upload', 'queued', 'upload')
     RETURNING id`,
    [userId, kbId, documentId],
  );
  return result.rows[0]?.id as string;
}

async function seedModel(
  userId: string,
  options: {
    modelType: 'embedding' | 'chat';
    enabled?: boolean;
    serviceStatus?: 'active' | 'disabled';
    deleted?: boolean;
  },
): Promise<string> {
  const service = await pool.query<{ id: string }>(
    `INSERT INTO model_services
       (user_id, provider_key, display_name, base_url, api_key_ciphertext, api_key_last4, status)
     VALUES ($1, $2, 'Test Provider', 'https://api.example.test', 'cipher-text', '1234', $3)
     RETURNING id`,
    [userId, `provider-${randomUUID().slice(0, 8)}`, options.serviceStatus ?? 'active'],
  );
  const serviceId = service.rows[0]?.id as string;
  const model = await pool.query<{ id: string }>(
    `INSERT INTO models (user_id, service_id, name, model_type, enabled, deleted_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      userId,
      serviceId,
      `model-${randomUUID().slice(0, 8)}`,
      options.modelType,
      options.enabled ?? true,
      options.deleted ? new Date() : null,
    ],
  );
  return model.rows[0]?.id as string;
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
  parsedRedis.pathname = '/15';

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = parsedRedis.toString();
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 知识库测试';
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
  process.env.QUOTA_MAX_KBS = '50';

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl });
});

afterAll(async () => {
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
  process.env.QUOTA_MAX_KBS = '50';
  resetServerConfigCacheForTests();
});

describe('knowledge base and collection APIs', () => {
  it('requires authentication and origin, rejects malformed input and writes nothing on rejection', async () => {
    await expectError(await listKbs(), 401, 'UNAUTHENTICATED');
    await expectError(await createKb(undefined, { name: 'No Auth' }), 401, 'UNAUTHENTICATED');

    const user = await login('kb-security@example.test');
    const missingOrigin = await createKb(user.cookie, { name: 'Missing Origin' }, { origin: null });
    await expectError(missingOrigin, 403, 'FORBIDDEN');
    const crossOrigin = await createKb(
      user.cookie,
      { name: 'Cross Origin' },
      { origin: 'https://evil.example.test' },
    );
    await expectError(crossOrigin, 403, 'FORBIDDEN');
    const invalidJson = await createKb(user.cookie, {}, { rawBody: '{not-json' });
    await expectError(invalidJson, 400, 'VALIDATION_FAILED');
    const unknownField = await createKb(user.cookie, {
      name: 'Unknown',
      user_id: user.user.id,
    });
    await expectError(unknownField, 400, 'VALIDATION_FAILED');
    const blankName = await createKb(user.cookie, { name: '   ' });
    await expectError(blankName, 400, 'VALIDATION_FAILED');
    const missingEmbedding = await createKb(user.cookie, { name: 'No Index Model' });
    await expectError(missingEmbedding, 400, 'VALIDATION_FAILED');

    const rows = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM knowledge_bases',
    );
    expect(rows.rows[0]?.count).toBe(0);

    await expectError(await getKb(user.cookie, 'not-a-uuid'), 400, 'VALIDATION_FAILED');
    await expectError(await getKb(user.cookie, randomUUID()), 404, 'KB_NOT_FOUND');
    await expectError(await listKbs(user.cookie, 'page=0'), 400, 'VALIDATION_FAILED');
    await expectError(await listKbs(user.cookie, 'page_size=101'), 400, 'VALIDATION_FAILED');
    await expectError(
      await createCollection(user.cookie, randomUUID(), { name: 'Orphan' }),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(await restoreKb(user.cookie, randomUUID()), 404, 'KB_NOT_FOUND');
  });

  it('creates, lists, searches, updates and counts knowledge bases with case-insensitive name uniqueness', async () => {
    const user = await login('kb-crud@example.test');
    const created = await createKbOk(user.cookie, {
      name: '  Product Docs  ',
      description: '  核心产品资料  ',
      settings: { top_k: 5 },
    });
    const initialEmbedding = await ensureKbEmbedding(user.cookie);
    expect(created).toMatchObject({
      name: 'Product Docs',
      description: '核心产品资料',
      embedding_model_id: initialEmbedding,
      status: 'active',
      deleted_at: null,
      document_count: 0,
      chunk_count: 0,
      settings: { top_k: 5 },
    });
    expect(Number.isFinite(Date.parse(created.created_at))).toBe(true);
    expect(Number.isFinite(Date.parse(created.updated_at))).toBe(true);
    const persisted = await pool.query<{ user_id: string; kb_type: string; status: string }>(
      'SELECT user_id, kb_type, status FROM knowledge_bases WHERE id = $1',
      [created.id],
    );
    expect(persisted.rows[0]).toEqual({
      user_id: user.user.id,
      kb_type: 'dataset',
      status: 'active',
    });

    await expectError(
      await createKb(user.cookie, {
        name: 'product docs',
        embedding_model_id: initialEmbedding,
      }),
      409,
      'KB_NAME_CONFLICT',
    );
    const second = await createKbOk(user.cookie, { name: 'Alpha Notes' });
    expect(second.description).toBe('');
    expect(second.settings).toEqual({});
    const third = await createKbOk(user.cookie, { name: '100% Guide' });

    const docActive = await seedDocument(user.user.id, created.id, null, 'active.md');
    await seedChunk({
      userId: user.user.id,
      documentId: docActive,
      kbId: created.id,
      chunkIndex: 0,
      embedding: null,
      indexStatus: 'pending',
    });
    const docDisabledChunk = await seedDocument(user.user.id, created.id, null, 'disabled.md');
    await seedChunk({
      userId: user.user.id,
      documentId: docDisabledChunk,
      kbId: created.id,
      chunkIndex: 0,
      embedding: null,
      indexStatus: 'pending',
      enabled: false,
    });
    await pool.query(`UPDATE documents SET deleted_at = now() WHERE id = $1`, [docDisabledChunk]);

    const detailResponse = await getKb(user.cookie, created.id);
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as KbBody;
    expect(detail.document_count).toBe(1);
    expect(detail.chunk_count).toBe(1);

    const page1Response = await listKbs(user.cookie, 'page=1&page_size=2');
    expect(page1Response.status).toBe(200);
    const page1 = (await page1Response.json()) as {
      items: KbBody[];
      pagination: { page: number; page_size: number; total: number; has_more: boolean };
    };
    expect(page1.pagination).toEqual({ page: 1, page_size: 2, total: 3, has_more: true });
    expect(page1.items).toHaveLength(2);
    const page2 = (await (await listKbs(user.cookie, 'page=2&page_size=2')).json()) as {
      items: KbBody[];
      pagination: { page: number; page_size: number; total: number; has_more: boolean };
    };
    expect(page2.pagination).toEqual({ page: 2, page_size: 2, total: 3, has_more: false });
    expect(page2.items).toHaveLength(1);
    const listedIds = new Set([...page1.items, ...page2.items].map((item) => item.id));
    expect(listedIds).toEqual(new Set([created.id, second.id, third.id]));

    const searchResponse = await listKbs(user.cookie, `q=${encodeURIComponent('PRODUCT')}`);
    const search = (await searchResponse.json()) as {
      items: KbBody[];
      pagination: { total: number };
    };
    expect(search.pagination.total).toBe(1);
    expect(search.items[0]?.id).toBe(created.id);
    const percentResponse = await listKbs(user.cookie, `q=${encodeURIComponent('%')}`);
    const percent = (await percentResponse.json()) as {
      items: KbBody[];
      pagination: { total: number };
    };
    expect(percent.pagination.total).toBe(1);
    expect(percent.items[0]?.id).toBe(third.id);
    await expectError(await listKbs(user.cookie, `q=${'a'.repeat(81)}`), 400, 'VALIDATION_FAILED');

    const embeddingModelId = await seedModel(user.user.id, { modelType: 'embedding' });
    const disabledEmbeddingId = await seedModel(user.user.id, {
      modelType: 'embedding',
      enabled: false,
    });
    const chatModelId = await seedModel(user.user.id, { modelType: 'chat' });
    const otherUser = await login('kb-model-other@example.test');
    const otherEmbeddingId = await seedModel(otherUser.user.id, { modelType: 'embedding' });

    const patchResponse = await patchKb(user.cookie, created.id, {
      name: 'Product Docs Updated',
      description: '',
      embedding_model_id: embeddingModelId,
      settings: { top_k: 3, rerank: false },
    });
    expect(patchResponse.status).toBe(200);
    const patched = (await patchResponse.json()) as KbBody;
    expect(patched).toMatchObject({
      id: created.id,
      name: 'Product Docs Updated',
      description: '',
      embedding_model_id: embeddingModelId,
      settings: { top_k: 3, rerank: false },
    });
    const stored = await pool.query<{
      name: string;
      description: string | null;
      embedding_model_id: string | null;
      settings_json: Record<string, unknown>;
    }>(
      'SELECT name, description, embedding_model_id, settings_json FROM knowledge_bases WHERE id = $1',
      [created.id],
    );
    expect(stored.rows[0]).toEqual({
      name: 'Product Docs Updated',
      description: null,
      embedding_model_id: embeddingModelId,
      settings_json: { top_k: 3, rerank: false },
    });

    const conflictPatch = await patchKb(user.cookie, second.id, { name: 'product docs updated' });
    await expectError(conflictPatch, 409, 'KB_NAME_CONFLICT');
    await expectError(
      await patchKb(user.cookie, created.id, { embedding_model_id: chatModelId }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchKb(user.cookie, created.id, {
        embedding_model_id: disabledEmbeddingId,
      }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchKb(user.cookie, created.id, { embedding_model_id: otherEmbeddingId }),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(
      await patchKb(user.cookie, created.id, { embedding_model_id: randomUUID() }),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(await patchKb(user.cookie, created.id, {}), 400, 'VALIDATION_FAILED');
    await expectError(
      await patchKb(user.cookie, created.id, { status: 'deleted' }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await patchKb(user.cookie, randomUUID(), { name: 'Missing' }),
      404,
      'KB_NOT_FOUND',
    );

    const clearModel = await patchKb(user.cookie, created.id, { embedding_model_id: null });
    await expectError(clearModel, 400, 'VALIDATION_FAILED');
  });

  it('soft deletes knowledge base children atomically and restores only cascade-deleted rows', async () => {
    const user = await login('kb-restore@example.test');
    const kb = await createKbOk(user.cookie, { name: 'Cascade KB' });
    const rootCollection = await createCollectionOk(user.cookie, kb.id, { name: 'Root' });
    const childCollection = await createCollectionOk(user.cookie, kb.id, {
      name: 'Child',
      parent_id: rootCollection.id,
    });
    const documentId = await seedDocument(user.user.id, kb.id, childCollection.id, 'live.md');
    const indexedChunkId = await seedChunk({
      userId: user.user.id,
      documentId,
      kbId: kb.id,
      chunkIndex: 0,
      embedding: 'vector',
      indexStatus: 'indexed',
    });
    const missingEmbeddingChunkId = await seedChunk({
      userId: user.user.id,
      documentId,
      kbId: kb.id,
      chunkIndex: 1,
      embedding: null,
      indexStatus: 'indexed',
    });
    const disabledChunkId = await seedChunk({
      userId: user.user.id,
      documentId,
      kbId: kb.id,
      chunkIndex: 2,
      embedding: null,
      indexStatus: 'pending',
      enabled: false,
    });
    const importJobId = await seedImportJob(user.user.id, kb.id, documentId);
    const preDeletedDocument = await pool.query<{ id: string }>(
      `INSERT INTO documents (user_id, kb_id, name, format, source, status, deleted_at)
       VALUES ($1, $2, 'old.md', 'md', 'upload', 'indexed', now() - interval '1 day')
       RETURNING id`,
      [user.user.id, kb.id],
    );
    const preDeletedDocumentId = preDeletedDocument.rows[0]?.id as string;
    const preDeletedChunk = await pool.query<{ id: string }>(
      `INSERT INTO chunks
         (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status, deleted_at)
       VALUES ($1, $2, $3, 0, 'old', $4, 'indexed', now() - interval '1 day')
       RETURNING id`,
      [user.user.id, preDeletedDocumentId, kb.id, 'b'.repeat(64)],
    );
    const preDeletedChunkId = preDeletedChunk.rows[0]?.id as string;

    const deleteResponse = await deleteKb(user.cookie, kb.id);
    expect(deleteResponse.status).toBe(204);
    expect(await deleteResponse.text()).toBe('');

    const kbRow = await pool.query<{ status: string; deleted_at: Date }>(
      'SELECT status, deleted_at FROM knowledge_bases WHERE id = $1',
      [kb.id],
    );
    expect(kbRow.rows[0]?.status).toBe('deleted');
    const cascadeDeletedAt = kbRow.rows[0]?.deleted_at as Date;
    expect(cascadeDeletedAt).toBeInstanceOf(Date);

    for (const [table, ids] of [
      ['collections', [rootCollection.id, childCollection.id]],
      ['documents', [documentId]],
      ['chunks', [indexedChunkId, missingEmbeddingChunkId, disabledChunkId]],
      ['import_jobs', [importJobId]],
    ] as const) {
      const rows = await pool.query<{ id: string; deleted_at: Date | null }>(
        `SELECT id, deleted_at FROM ${table} WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      expect(rows.rows).toHaveLength(ids.length);
      for (const row of rows.rows) {
        expect(row.deleted_at?.getTime()).toBe(cascadeDeletedAt.getTime());
      }
    }
    const preDeletedRows = await pool.query<{ deleted_at: Date | null }>(
      `SELECT deleted_at FROM documents WHERE id = $1
       UNION ALL
       SELECT deleted_at FROM chunks WHERE id = $2`,
      [preDeletedDocumentId, preDeletedChunkId],
    );
    for (const row of preDeletedRows.rows) {
      expect(row.deleted_at).not.toBeNull();
      expect(row.deleted_at?.getTime()).toBeLessThan(cascadeDeletedAt.getTime());
    }

    await expectError(await getKb(user.cookie, kb.id), 404, 'KB_NOT_FOUND');
    await expectError(await listCollections(user.cookie, kb.id), 404, 'KB_NOT_FOUND');
    const listAfterDelete = (await (await listKbs(user.cookie)).json()) as {
      items: KbBody[];
      pagination: { total: number };
    };
    expect(listAfterDelete.items).toHaveLength(0);
    expect(listAfterDelete.pagination.total).toBe(0);

    const replacement = await createKbOk(user.cookie, { name: 'cascade kb' });
    expect(replacement.id).not.toBe(kb.id);
    await expectError(await restoreKb(user.cookie, kb.id), 409, 'CONFLICT');
    const stillDeleted = await pool.query<{ status: string }>(
      'SELECT status FROM knowledge_bases WHERE id = $1',
      [kb.id],
    );
    expect(stillDeleted.rows[0]?.status).toBe('deleted');

    expect((await deleteKb(user.cookie, replacement.id)).status).toBe(204);
    const restoreResponse = await restoreKb(user.cookie, kb.id);
    expect(restoreResponse.status).toBe(200);
    const restored = (await restoreResponse.json()) as KbBody;
    expect(restored).toMatchObject({
      id: kb.id,
      status: 'active',
      deleted_at: null,
      document_count: 1,
      chunk_count: 2,
    });

    for (const [table, ids] of [
      ['collections', [rootCollection.id, childCollection.id]],
      ['documents', [documentId]],
      ['chunks', [indexedChunkId, missingEmbeddingChunkId, disabledChunkId]],
      ['import_jobs', [importJobId]],
    ] as const) {
      const rows = await pool.query<{ id: string; deleted_at: Date | null }>(
        `SELECT id, deleted_at FROM ${table} WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      for (const row of rows.rows) {
        expect(row.deleted_at).toBeNull();
      }
    }
    const chunkStates = await pool.query<{
      id: string;
      index_status: string;
      deleted_at: Date | null;
    }>('SELECT id, index_status, deleted_at FROM chunks WHERE id = ANY($1::uuid[])', [
      [indexedChunkId, missingEmbeddingChunkId, disabledChunkId, preDeletedChunkId],
    ]);
    const states = new Map(chunkStates.rows.map((row) => [row.id, row]));
    expect(states.get(indexedChunkId)).toMatchObject({ index_status: 'indexed', deleted_at: null });
    expect(states.get(missingEmbeddingChunkId)).toMatchObject({
      index_status: 'stale',
      deleted_at: null,
    });
    expect(states.get(disabledChunkId)).toMatchObject({
      index_status: 'pending',
      deleted_at: null,
    });
    expect(states.get(preDeletedChunkId)?.deleted_at).not.toBeNull();
    const preDeletedDocAfter = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM documents WHERE id = $1',
      [preDeletedDocumentId],
    );
    expect(preDeletedDocAfter.rows[0]?.deleted_at).not.toBeNull();

    await expectError(await restoreKb(user.cookie, kb.id), 409, 'CONFLICT');
    expect((await deleteKb(user.cookie, kb.id)).status).toBe(204);
    await expectError(await deleteKb(user.cookie, kb.id), 404, 'KB_NOT_FOUND');
  });

  it('isolates knowledge bases and folders across users and returns 404 without side effects', async () => {
    const owner = await login('kb-owner@example.test');
    const other = await login('kb-other@example.test');
    const kb = await createKbOk(owner.cookie, { name: 'Private KB' });
    const collection = await createCollectionOk(owner.cookie, kb.id, { name: 'Private Folder' });

    const otherList = (await (await listKbs(other.cookie)).json()) as {
      items: KbBody[];
      pagination: { total: number };
    };
    expect(otherList.items).toHaveLength(0);
    expect(otherList.pagination.total).toBe(0);

    await expectError(await getKb(other.cookie, kb.id), 404, 'KB_NOT_FOUND');
    await expectError(
      await patchKb(other.cookie, kb.id, { name: 'Hijacked' }),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(await deleteKb(other.cookie, kb.id), 404, 'KB_NOT_FOUND');
    await expectError(await restoreKb(other.cookie, kb.id), 404, 'KB_NOT_FOUND');
    await expectError(await listCollections(other.cookie, kb.id), 404, 'KB_NOT_FOUND');
    await expectError(
      await createCollection(other.cookie, kb.id, { name: 'Injected' }),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await patchCollection(other.cookie, collection.id, { name: 'Stolen' }),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await deleteCollection(other.cookie, collection.id),
      404,
      'COLLECTION_NOT_FOUND',
    );

    const otherKb = await createKbOk(other.cookie, { name: 'Private KB' });
    await expectError(
      await createCollection(other.cookie, otherKb.id, {
        name: 'Cross Parent',
        parent_id: collection.id,
      }),
      404,
      'COLLECTION_NOT_FOUND',
    );

    const ownerDetail = await getKb(owner.cookie, kb.id);
    expect(ownerDetail.status).toBe(200);
    const ownerKb = (await ownerDetail.json()) as KbBody;
    expect(ownerKb.name).toBe('Private KB');
    expect(ownerKb.status).toBe('active');
    const ownerCollections = (await (
      await listCollections(owner.cookie, kb.id)
    ).json()) as CollectionBody[];
    expect(ownerCollections.map((item) => item.id)).toEqual([collection.id]);
    const crossRows = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM collections WHERE kb_id = $1 AND deleted_at IS NULL`,
      [kb.id],
    );
    expect(crossRows.rows[0]?.count).toBe(1);
  });

  it('manages folder hierarchy, same-parent uniqueness, moves, cycle rejection and document reparenting on delete', async () => {
    const user = await login('kb-collections@example.test');
    const kb = await createKbOk(user.cookie, { name: 'Folder KB' });
    const docs = await createCollectionOk(user.cookie, kb.id, { name: ' Docs ' });
    expect(docs).toMatchObject({ kb_id: kb.id, parent_id: null, name: 'Docs' });
    const apiUnderDocs = await createCollectionOk(user.cookie, kb.id, {
      name: 'API',
      parent_id: docs.id,
    });
    const other = await createCollectionOk(user.cookie, kb.id, { name: 'Other' });
    const apiUnderOther = await createCollectionOk(user.cookie, kb.id, {
      name: 'API',
      parent_id: other.id,
    });
    expect(apiUnderOther.parent_id).toBe(other.id);

    await expectError(
      await createCollection(user.cookie, kb.id, { name: 'api', parent_id: other.id }),
      409,
      'COLLECTION_NAME_CONFLICT',
    );
    await expectError(
      await createCollection(user.cookie, kb.id, { name: 'docs' }),
      409,
      'COLLECTION_NAME_CONFLICT',
    );
    await expectError(
      await createCollection(user.cookie, kb.id, { name: 'Orphan', parent_id: randomUUID() }),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await createCollection(user.cookie, kb.id, { name: '   ' }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await createCollection(user.cookie, kb.id, { name: 'x'.repeat(121) }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await createCollection(user.cookie, kb.id, { name: 'Unknown', kb_id: kb.id }),
      400,
      'VALIDATION_FAILED',
    );

    const listed = (await (await listCollections(user.cookie, kb.id)).json()) as CollectionBody[];
    expect(listed).toHaveLength(4);
    expect(new Set(listed.map((item) => item.id))).toEqual(
      new Set([docs.id, apiUnderDocs.id, other.id, apiUnderOther.id]),
    );

    const reference = await createCollectionOk(user.cookie, kb.id, {
      name: 'Reference',
      parent_id: docs.id,
    });
    await expectError(
      await patchCollection(user.cookie, reference.id, { name: 'api' }),
      409,
      'COLLECTION_NAME_CONFLICT',
    );
    expect((await patchCollection(user.cookie, apiUnderDocs.id, { name: 'Guide' })).status).toBe(
      200,
    );
    expect(
      (await patchCollection(user.cookie, reference.id, { name: 'Docs Reference' })).status,
    ).toBe(200);
    await expectError(
      await patchCollection(user.cookie, docs.id, { parent_id: docs.id }),
      400,
      'VALIDATION_FAILED',
    );

    const movedReference = await patchCollection(user.cookie, reference.id, {
      parent_id: apiUnderOther.id,
    });
    expect(movedReference.status).toBe(200);
    expect(((await movedReference.json()) as CollectionBody).parent_id).toBe(apiUnderOther.id);
    const reusedName = await createCollectionOk(user.cookie, kb.id, {
      name: 'Reference',
      parent_id: docs.id,
    });
    expect(reusedName.parent_id).toBe(docs.id);

    expect(
      (await patchCollection(user.cookie, apiUnderOther.id, { parent_id: docs.id })).status,
    ).toBe(200);
    await expectError(
      await patchCollection(user.cookie, docs.id, { parent_id: apiUnderOther.id }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await patchCollection(user.cookie, docs.id, { status: 'deleted' }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(await patchCollection(user.cookie, docs.id, {}), 400, 'VALIDATION_FAILED');
    await expectError(
      await patchCollection(user.cookie, randomUUID(), { name: 'Missing' }),
      404,
      'COLLECTION_NOT_FOUND',
    );

    const parent = await createCollectionOk(user.cookie, kb.id, { name: 'Parent' });
    const deleteMe = await createCollectionOk(user.cookie, kb.id, {
      name: 'DeleteMe',
      parent_id: parent.id,
    });
    const nested = await createCollectionOk(user.cookie, kb.id, {
      name: 'Nested',
      parent_id: deleteMe.id,
    });
    const docInDeleteMe = await seedDocument(user.user.id, kb.id, deleteMe.id, 'in-delete.md');
    const docInNested = await seedDocument(user.user.id, kb.id, nested.id, 'in-nested.md');
    const docInParent = await seedDocument(user.user.id, kb.id, parent.id, 'in-parent.md');
    const docOutside = await seedDocument(user.user.id, kb.id, docs.id, 'outside.md');

    const deleteResponse = await deleteCollection(user.cookie, deleteMe.id);
    expect(deleteResponse.status).toBe(204);
    const deletedCollections = await pool.query<{ id: string; deleted_at: Date | null }>(
      'SELECT id, deleted_at FROM collections WHERE id = ANY($1::uuid[])',
      [[deleteMe.id, nested.id]],
    );
    for (const row of deletedCollections.rows) {
      expect(row.deleted_at).not.toBeNull();
    }
    const movedDocs = await pool.query<{
      id: string;
      collection_id: string | null;
      deleted_at: Date | null;
    }>('SELECT id, collection_id, deleted_at FROM documents WHERE id = ANY($1::uuid[])', [
      [docInDeleteMe, docInNested, docInParent, docOutside],
    ]);
    const movedMap = new Map(movedDocs.rows.map((row) => [row.id, row]));
    expect(movedMap.get(docInDeleteMe)).toMatchObject({
      collection_id: parent.id,
      deleted_at: null,
    });
    expect(movedMap.get(docInNested)).toMatchObject({ collection_id: parent.id, deleted_at: null });
    expect(movedMap.get(docInParent)).toMatchObject({ collection_id: parent.id, deleted_at: null });
    expect(movedMap.get(docOutside)).toMatchObject({ collection_id: docs.id, deleted_at: null });

    await expectError(
      await deleteCollection(user.cookie, deleteMe.id),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await patchCollection(user.cookie, nested.id, { name: 'Ghost' }),
      404,
      'COLLECTION_NOT_FOUND',
    );
    const afterDeleteList = (await (
      await listCollections(user.cookie, kb.id)
    ).json()) as CollectionBody[];
    expect(afterDeleteList.some((item) => item.id === deleteMe.id || item.id === nested.id)).toBe(
      false,
    );
    const recreated = await createCollectionOk(user.cookie, kb.id, {
      name: 'DeleteMe',
      parent_id: parent.id,
    });
    expect(recreated.parent_id).toBe(parent.id);

    const raceResponses = await Promise.all([
      createCollection(user.cookie, kb.id, { name: 'Race' }),
      createCollection(user.cookie, kb.id, { name: 'race' }),
    ]);
    expect(raceResponses.map((response) => response.status).sort()).toEqual([201, 409]);
    const raceRows = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM collections
       WHERE user_id = $1 AND kb_id = $2 AND parent_id IS NULL
         AND deleted_at IS NULL AND lower(name) = 'race'`,
      [user.user.id, kb.id],
    );
    expect(raceRows.rows[0]?.count).toBe(1);
  });

  it('enforces the active knowledge base quota on create and restore', async () => {
    process.env.QUOTA_MAX_KBS = '2';
    resetServerConfigCacheForTests();
    try {
      const user = await login('kb-quota@example.test');
      const first = await createKbOk(user.cookie, { name: 'Quota One' });
      const second = await createKbOk(user.cookie, { name: 'Quota Two' });
      const blocked = await createKb(user.cookie, {
        name: 'Quota Three',
        embedding_model_id: await ensureKbEmbedding(user.cookie),
      });
      const error = await expectError(blocked, 409, 'KB_LIMIT_EXCEEDED');
      expect(error.details).toEqual({ resource: 'knowledge_bases', limit: 2, used: 2 });
      expect(
        (await pool.query('SELECT count(*)::int AS count FROM knowledge_bases')).rows[0]?.count,
      ).toBe(2);

      expect((await deleteKb(user.cookie, second.id)).status).toBe(204);
      const third = await createKbOk(user.cookie, { name: 'Quota Three' });
      const restoreBlocked = await restoreKb(user.cookie, second.id);
      const restoreError = await expectError(restoreBlocked, 409, 'KB_LIMIT_EXCEEDED');
      expect(restoreError.details).toEqual({ resource: 'knowledge_bases', limit: 2, used: 2 });
      expect((await deleteKb(user.cookie, third.id)).status).toBe(204);
      const restored = await restoreKb(user.cookie, second.id);
      expect(restored.status).toBe(200);
      expect(((await restored.json()) as KbBody).id).toBe(second.id);
      expect(first.id).toBeDefined();
    } finally {
      process.env.QUOTA_MAX_KBS = '50';
      resetServerConfigCacheForTests();
    }
  });
});
