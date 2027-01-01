import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as getChunksRoute } from '@/app/api/v1/documents/[id]/chunks/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { resetLoggerForTests } from '@/lib/logger';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.77';

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';

interface ChunkBody {
  id: string;
  document_id: string;
  chunk_index: number;
  text: string;
  index_status: string;
  metadata: Record<string, unknown>;
}

interface ChunkListBody {
  items: ChunkBody[];
  indexes: ChunkBody[];
  index_total: number;
  total: number;
  truncated: boolean;
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
  error?: { code: string; message: string };
}

interface UserSession {
  cookie: string;
  userId: string;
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
  options: { method?: string; body?: unknown; cookie?: string; origin?: string | null } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', TEST_IP);
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.origin !== null) headers.set('origin', options.origin ?? ORIGIN);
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
  const body = (await verifyResponse.json()) as { user: { id: string } };
  return { cookie: sessionCookiePair(verifyResponse), userId: body.user.id };
}

async function seedDocument(
  user: UserSession,
  kbName: string,
  docName: string,
  texts: string[],
): Promise<{ kbId: string; docId: string }> {
  const kb = await pool.query<{ id: string }>(
    'INSERT INTO knowledge_bases (user_id, name) VALUES ($1, $2) RETURNING id',
    [user.userId, kbName],
  );
  const kbId = kb.rows[0]!.id;
  const doc = await pool.query<{ id: string }>(
    `INSERT INTO documents (user_id, kb_id, name, format, source, status, chunk_count)
     VALUES ($1, $2, $3, 'txt', 'upload', 'indexed', $4) RETURNING id`,
    [user.userId, kbId, docName, texts.length],
  );
  const docId = doc.rows[0]!.id;
  if (texts.length === 1) {
    await pool.query(
      `INSERT INTO chunks (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status)
       VALUES ($1, $2, $3, 0, $4, md5($4) || md5($4 || 'v2'), 'indexed')`,
      [user.userId, docId, kbId, texts[0]],
    );
  } else if (texts.length > 0) {
    await pool.query(
      `INSERT INTO chunks (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status)
       SELECT $1, $2, $3, (t.ord - 1)::int, t.txt, md5(t.ord::text || t.txt) || md5('v2' || t.ord::text || t.txt), 'indexed'
       FROM unnest($4::text[]) WITH ORDINALITY AS t(txt, ord)`,
      [user.userId, docId, kbId, texts],
    );
  }
  return { kbId, docId };
}

async function seedSupplementalIndex(
  user: UserSession,
  kbId: string,
  docId: string,
  sourceChunkIndex: number,
  text: string,
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO chunks
       (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status, metadata_json)
     VALUES ($1, $2, $3, 100001, $4, md5($4) || md5($4 || 'v2'), 'indexed', $5::jsonb)
     RETURNING id`,
    [
      user.userId,
      docId,
      kbId,
      text,
      JSON.stringify({
        auto_index_kind: 'summary',
        auto_index_source_chunk: String(sourceChunkIndex),
      }),
    ],
  );
  return result.rows[0]!.id;
}

async function listChunks(
  cookie: string,
  documentId: string,
  query = '',
): Promise<{ status: number; body: ChunkListBody }> {
  const response = await getChunksRoute(
    makeRequest(`/api/v1/documents/${documentId}/chunks${query}`, { cookie }),
    { params: Promise.resolve({ id: documentId }) },
  );
  return { status: response.status, body: (await response.json()) as ChunkListBody };
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set for integration tests');
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) throw new Error('REDIS_URL is required for integration tests');
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/13';
  const testRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = testRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase B24D 分块分页测试';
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
  resetServerConfigCacheForTests();
});

describe('B24D 分块列表服务端分页、关键词搜索与超限截断', () => {
  it('paginates, searches text/id literally and resolves focus_chunk_id within the filter', async () => {
    const user = await login('b24d-paging@example.test');
    const texts = Array.from({ length: 25 }, (_, index) => `普通分块 ${index} 内容`);
    texts[7] = '分块 7 包含 UniqueNeedle 和 100% 完成';
    texts[18] = '分块 18 包含 uniqueneedle 第二次出现';
    const { kbId, docId } = await seedDocument(user, '分页搜索知识库', '分页搜索.txt', texts);
    const supplementalId = await seedSupplementalIndex(
      user,
      kbId,
      docId,
      0,
      '摘要索引：普通分块 0',
    );

    const full = await listChunks(user.cookie, docId, '?page=1&page_size=100');
    expect(full.status).toBe(200);
    expect(full.body.items).toHaveLength(25);
    expect(full.body.total).toBe(25);
    expect(full.body.truncated).toBe(false);
    expect(full.body.index_total).toBe(1);
    expect(full.body.pagination).toEqual({
      page: 1,
      page_size: 100,
      total: 25,
      has_more: false,
    });
    const idByIndex = new Map(full.body.items.map((item) => [item.chunk_index, item.id]));

    const firstPage = await listChunks(user.cookie, docId, '?page=1&page_size=10');
    expect(firstPage.body.items.map((item) => item.chunk_index)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(firstPage.body.pagination).toEqual({
      page: 1,
      page_size: 10,
      total: 25,
      has_more: true,
    });
    expect(firstPage.body.indexes.map((item) => item.id)).toContain(supplementalId);

    const lastPage = await listChunks(user.cookie, docId, '?page=3&page_size=10');
    expect(lastPage.body.items.map((item) => item.chunk_index)).toEqual([20, 21, 22, 23, 24]);
    expect(lastPage.body.pagination.has_more).toBe(false);

    const searchText = await listChunks(
      user.cookie,
      docId,
      `?q=${encodeURIComponent('uniqueneedle')}`,
    );
    expect(searchText.body.total).toBe(2);
    expect(searchText.body.truncated).toBe(false);
    expect(searchText.body.items.map((item) => item.chunk_index)).toEqual([7, 18]);
    expect(searchText.body.indexes).toEqual([]);
    expect(searchText.body.index_total).toBe(1);
    expect(searchText.body.pagination).toEqual({
      page: 1,
      page_size: 20,
      total: 2,
      has_more: false,
    });

    // `%` 必须按字面匹配：未转义时 ILIKE '%%%' 会命中全部 25 条。
    const searchPercent = await listChunks(user.cookie, docId, '?q=%25');
    expect(searchPercent.body.total).toBe(1);
    expect(searchPercent.body.items[0]?.chunk_index).toBe(7);

    const targetId = idByIndex.get(12)!;
    const searchId = await listChunks(
      user.cookie,
      docId,
      `?q=${encodeURIComponent(targetId.slice(0, 8))}`,
    );
    expect(searchId.body.total).toBe(1);
    expect(searchId.body.items[0]?.id).toBe(targetId);

    const focused = await listChunks(
      user.cookie,
      docId,
      `?page=1&page_size=10&focus_chunk_id=${targetId}`,
    );
    expect(focused.body.pagination.page).toBe(2);
    expect(focused.body.items).toHaveLength(10);
    expect(focused.body.items.map((item) => item.id)).toContain(targetId);
    expect(focused.body.items[0]?.chunk_index).toBe(10);

    const focusOutsideFilter = await listChunks(
      user.cookie,
      docId,
      `?q=uniqueneedle&focus_chunk_id=${targetId}`,
    );
    expect(focusOutsideFilter.body.pagination.page).toBe(1);
    expect(focusOutsideFilter.body.items.map((item) => item.chunk_index)).toEqual([7, 18]);

    const tooLong = await listChunks(
      user.cookie,
      docId,
      `?q=${encodeURIComponent('关'.repeat(81))}`,
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error?.code).toBe('VALIDATION_FAILED');
    const badFocus = await listChunks(user.cookie, docId, '?focus_chunk_id=not-a-uuid');
    expect(badFocus.status).toBe(400);
    expect(badFocus.body.error?.code).toBe('VALIDATION_FAILED');
  });

  it('returns real total with truncated=true beyond 2000 chunks and still searches/caps safely', async () => {
    const user = await login('b24d-truncate@example.test');
    const { docId } = await seedDocument(user, '超限知识库', '超限.txt', []);
    const kbRows = await pool.query<{ kb_id: string }>(
      'SELECT kb_id FROM documents WHERE id = $1',
      [docId],
    );
    const kbId = kbRows.rows[0]!.kb_id;
    await pool.query('UPDATE documents SET chunk_count = 2005 WHERE id = $1', [docId]);
    await pool.query(
      `INSERT INTO chunks (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status)
       SELECT $1, $2, $3, i, '批量分块 ' || i || CASE WHEN i = 2004 THEN ' BEYOND2000' ELSE '' END,
              md5('bulk-' || i) || md5('bulk-v2-' || i), 'indexed'
       FROM generate_series(0, 2004) AS i`,
      [user.userId, docId, kbId],
    );
    const idRows = await pool.query<{ id: string; chunk_index: number }>(
      'SELECT id, chunk_index FROM chunks WHERE document_id = $1 AND chunk_index IN (1500, 2004)',
      [docId],
    );
    const idByIndex = new Map(idRows.rows.map((row) => [row.chunk_index, row.id]));

    const page1 = await listChunks(user.cookie, docId, '?page=1&page_size=100');
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(100);
    expect(page1.body.items[0]?.chunk_index).toBe(0);
    expect(page1.body.items[99]?.chunk_index).toBe(99);
    expect(page1.body.total).toBe(2005);
    expect(page1.body.truncated).toBe(true);
    expect(page1.body.index_total).toBe(0);
    expect(page1.body.pagination).toEqual({
      page: 1,
      page_size: 100,
      total: 2005,
      has_more: true,
    });

    const page20 = await listChunks(user.cookie, docId, '?page=20&page_size=100');
    expect(page20.body.items).toHaveLength(100);
    expect(page20.body.items[0]?.chunk_index).toBe(1900);
    expect(page20.body.items[99]?.chunk_index).toBe(1999);
    expect(page20.body.pagination.has_more).toBe(false);

    const page21 = await listChunks(user.cookie, docId, '?page=21&page_size=100');
    expect(page21.body.items).toEqual([]);
    expect(page21.body.total).toBe(2005);
    expect(page21.body.truncated).toBe(true);
    expect(page21.body.pagination).toEqual({
      page: 21,
      page_size: 100,
      total: 2005,
      has_more: false,
    });

    const last20 = await listChunks(user.cookie, docId, '?page=100&page_size=20');
    expect(last20.body.items).toHaveLength(20);
    expect(last20.body.items[19]?.chunk_index).toBe(1999);
    expect(last20.body.pagination.has_more).toBe(false);

    const focusInside = await listChunks(
      user.cookie,
      docId,
      `?page=1&page_size=100&focus_chunk_id=${idByIndex.get(1500)!}`,
    );
    expect(focusInside.body.pagination.page).toBe(16);
    expect(focusInside.body.items[0]?.chunk_index).toBe(1500);

    const focusBeyond = await listChunks(
      user.cookie,
      docId,
      `?page=1&page_size=100&focus_chunk_id=${idByIndex.get(2004)!}`,
    );
    expect(focusBeyond.body.pagination.page).toBe(1);
    expect(focusBeyond.body.items[0]?.chunk_index).toBe(0);

    const beyondSearch = await listChunks(user.cookie, docId, '?q=BEYOND2000');
    expect(beyondSearch.body.total).toBe(1);
    expect(beyondSearch.body.truncated).toBe(false);
    expect(beyondSearch.body.items[0]?.chunk_index).toBe(2004);

    const bulkSearch = await listChunks(
      user.cookie,
      docId,
      `?q=${encodeURIComponent('批量分块')}&page=1&page_size=100`,
    );
    expect(bulkSearch.body.total).toBe(2005);
    expect(bulkSearch.body.truncated).toBe(true);
    expect(bulkSearch.body.items).toHaveLength(100);
    expect(bulkSearch.body.pagination.has_more).toBe(true);

    const bulkLast = await listChunks(
      user.cookie,
      docId,
      `?q=${encodeURIComponent('批量分块')}&page=20&page_size=100`,
    );
    expect(bulkLast.body.items).toHaveLength(100);
    expect(bulkLast.body.items[99]?.chunk_index).toBe(1999);
    expect(bulkLast.body.pagination.has_more).toBe(false);

    const bulkBeyond = await listChunks(
      user.cookie,
      docId,
      `?q=${encodeURIComponent('批量分块')}&page=21&page_size=100`,
    );
    expect(bulkBeyond.body.items).toEqual([]);
    expect(bulkBeyond.body.pagination.has_more).toBe(false);
  });
});
