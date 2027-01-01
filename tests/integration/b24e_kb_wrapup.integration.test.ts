import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as listRetrievalLogsRoute } from '@/app/api/v1/retrieval-logs/route';
import { DELETE as deleteRetrievalLogRoute } from '@/app/api/v1/retrieval-logs/[id]/route';
import {
  GET as downloadArchiveRoute,
  POST as issueArchiveTicketRoute,
} from '@/app/api/v1/documents/batch-download/route';
import { GET as listChunksRoute } from '@/app/api/v1/documents/[id]/chunks/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { createLocalPrivateObjectStorage } from '@/lib/ingestion/storage';
import { resetLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.141';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';

interface UserSession {
  cookie: string;
  userId: string;
}

interface ErrorBody {
  error: { code: string; message: string };
}

interface ParsedZipEntry {
  name: string;
  data: Buffer;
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

async function createKb(userId: string, name: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    'INSERT INTO knowledge_bases (user_id, name) VALUES ($1, $2) RETURNING id',
    [userId, name],
  );
  return result.rows[0]!.id;
}

async function createCollection(
  userId: string,
  kbId: string,
  name: string,
  parentId: string | null = null,
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    'INSERT INTO collections (user_id, kb_id, parent_id, name) VALUES ($1, $2, $3, $4) RETURNING id',
    [userId, kbId, parentId, name],
  );
  return result.rows[0]!.id;
}

async function seedUploadDoc(
  user: UserSession,
  kbId: string,
  input: {
    name: string;
    collectionId?: string | null;
    content?: string;
    sizeBytes?: number;
  },
): Promise<{ id: string; key: string; content: Buffer }> {
  const content = Buffer.from(input.content ?? input.name, 'utf8');
  const key = `users/${user.userId}/documents/${randomUUID()}.txt`;
  await createLocalPrivateObjectStorage().putObject({
    key,
    body: content,
    contentType: 'text/plain',
  });
  const result = await pool.query<{ id: string }>(
    `INSERT INTO documents
       (user_id, kb_id, collection_id, name, format, mime_type, size_bytes, source, oss_key, status, chunk_count)
     VALUES ($1, $2, $3, $4, 'txt', 'text/plain', $5, 'upload', $6, 'indexed', 0)
     RETURNING id`,
    [
      user.userId,
      kbId,
      input.collectionId ?? null,
      input.name,
      input.sizeBytes ?? content.length,
      key,
    ],
  );
  return { id: result.rows[0]!.id, key, content };
}

function parseStoreZip(buffer: Buffer): ParsedZipEntry[] {
  const entries: ParsedZipEntry[] = [];
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const dataStart = offset + 30 + nameLength + extraLength;
    entries.push({ name, data: buffer.subarray(dataStart, dataStart + size) });
    offset = dataStart + size;
  }
  return entries;
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set for integration tests');
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) throw new Error('REDIS_URL is required for integration tests');
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/14';
  const testRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = testRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase B24E 知识库收尾测试';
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
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  resetAuthForTests();
  resetServerConfigCacheForTests();
});

beforeEach(async () => {
  await resetTestDatabase(pool);
  await flushRedis();
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  sink.clear();
  resetServerConfigCacheForTests();
});

describe('T85 搜索测试历史单条删除', () => {
  it('deletes only owned standalone search history and hides it from the list', async () => {
    const user = await login('b24e-t85@example.test');
    const other = await login('b24e-t85-other@example.test');
    const kbId = await createKb(user.userId, '历史测试知识库');
    const insertLog = async (userId: string, query: string, sessionId: string | null) => {
      const result = await pool.query<{ id: string }>(
        `INSERT INTO retrieval_logs
           (user_id, session_id, query, kb_ids, search_mode, top_k, hit_count, latency_ms)
         VALUES ($1, $2, $3, ARRAY[$4::uuid], 'keyword', 5, 1, 12)
         RETURNING id`,
        [userId, sessionId, query, kbId],
      );
      return result.rows[0]!.id;
    };
    const log1 = await insertLog(user.userId, '测试历史一', null);
    const log2 = await insertLog(user.userId, '测试历史二', null);
    const sessionLog = await insertLog(user.userId, '会话检索日志', randomUUID());
    const otherLog = await insertLog(other.userId, '他人历史', null);

    const del = (id: string, cookie?: string, origin: string | null = ORIGIN) =>
      deleteRetrievalLogRoute(
        makeRequest(`/api/v1/retrieval-logs/${id}`, { method: 'DELETE', cookie, origin }),
        { params: Promise.resolve({ id }) },
      );

    const anonymous = await del(log1);
    expect(anonymous.status).toBe(401);
    const noOrigin = await del(log1, user.cookie, null);
    expect(noOrigin.status).toBe(403);

    const sessionDelete = await del(sessionLog, user.cookie);
    expect(sessionDelete.status).toBe(404);
    expect(((await sessionDelete.json()) as ErrorBody).error.code).toBe('RETRIEVAL_LOG_NOT_FOUND');
    const otherDelete = await del(otherLog, user.cookie);
    expect(otherDelete.status).toBe(404);
    expect(((await otherDelete.json()) as ErrorBody).error.code).toBe('RETRIEVAL_LOG_NOT_FOUND');

    const badId = await del('not-a-uuid', user.cookie);
    expect(badId.status).toBe(400);
    expect(((await badId.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const deleted = await del(log1, user.cookie);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ id: log1, deleted: true });
    const stillThere = await pool.query('SELECT 1 FROM retrieval_logs WHERE id = $1', [sessionLog]);
    expect(stillThere.rowCount).toBe(1);

    const list = await listRetrievalLogsRoute(
      makeRequest(`/api/v1/retrieval-logs?kb_id=${kbId}`, { cookie: user.cookie }),
    );
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      items: Array<{ id: string; query: string }>;
      pagination: { total: number };
    };
    expect(listBody.pagination.total).toBe(1);
    expect(listBody.items.map((item) => item.id)).toEqual([log2]);
    expect(listBody.items.some((item) => item.query === '测试历史一')).toBe(false);

    const again = await del(log1, user.cookie);
    expect(again.status).toBe(404);
  });
});

describe('T86 批量下载原文归档', () => {
  it('issues a one-time ticket, enforces guards and downloads a folder-preserving ZIP', async () => {
    const user = await login('b24e-t86@example.test');
    const other = await login('b24e-t86-other@example.test');
    const kbId = await createKb(user.userId, '归档测试库');
    const folderA = await createCollection(user.userId, kbId, '资料夹');
    const folderB = await createCollection(user.userId, kbId, '子目录', folderA);
    const docA = await seedUploadDoc(user, kbId, {
      name: '报告.pdf',
      collectionId: folderA,
      content: 'PDF-A 原文',
    });
    const docB = await seedUploadDoc(user, kbId, {
      name: '报告.pdf',
      collectionId: folderA,
      content: 'PDF-B 原文',
    });
    const docC = await seedUploadDoc(user, kbId, {
      name: '说明.txt',
      collectionId: folderB,
      content: 'TXT-C 说明内容',
    });
    const docOdd = await seedUploadDoc(user, kbId, {
      name: '..\\越权/文件?.txt',
      collectionId: null,
      content: 'sanitized',
    });
    const urlDoc = await pool.query<{ id: string }>(
      `INSERT INTO documents (user_id, kb_id, name, format, source, source_ref, size_bytes, status)
       VALUES ($1, $2, '网页资料.html', 'html', 'url', 'https://example.test/a', 0, 'indexed')
       RETURNING id`,
      [user.userId, kbId],
    );
    const hugeDoc = await seedUploadDoc(user, kbId, {
      name: '超大.bin',
      content: 'tiny',
      sizeBytes: 200 * 1024 * 1024 + 1,
    });
    const otherKbId = await createKb(user.userId, '另一个知识库');
    const otherKbDoc = await seedUploadDoc(user, otherKbId, { name: '别库.txt' });

    const postTicket = (body: unknown, cookie?: string, origin: string | null = ORIGIN) =>
      issueArchiveTicketRoute(
        makeRequest('/api/v1/documents/batch-download', {
          method: 'POST',
          body,
          cookie,
          origin,
        }),
      );
    const getZip = (query: string, cookie?: string) =>
      downloadArchiveRoute(makeRequest(`/api/v1/documents/batch-download${query}`, { cookie }));

    expect((await postTicket({ ids: [docA.id, docB.id] })).status).toBe(401);
    expect((await postTicket({ ids: [docA.id, docB.id] }, user.cookie, null)).status).toBe(403);
    const empty = await postTicket({ ids: [] }, user.cookie);
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    const duplicate = await postTicket({ ids: [docA.id, docA.id] }, user.cookie);
    expect(duplicate.status).toBe(400);

    const unknown = await postTicket({ ids: [randomUUID()] }, user.cookie);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as ErrorBody).error.code).toBe('DOCUMENT_NOT_FOUND');
    const foreign = await postTicket({ ids: [docA.id] }, other.cookie);
    expect(foreign.status).toBe(404);

    const crossKb = await postTicket({ ids: [docA.id, otherKbDoc.id] }, user.cookie);
    expect(crossKb.status).toBe(400);
    expect(((await crossKb.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const invalidFile = await postTicket(
      { ids: [docA.id, (urlDoc.rows[0] as { id: string }).id] },
      user.cookie,
    );
    expect(invalidFile.status).toBe(400);
    expect(((await invalidFile.json()) as ErrorBody).error.code).toBe('ARCHIVE_INVALID_FILE');

    const tooLarge = await postTicket({ ids: [hugeDoc.id] }, user.cookie);
    expect(tooLarge.status).toBe(413);
    expect(((await tooLarge.json()) as ErrorBody).error.code).toBe('ARCHIVE_LIMIT_EXCEEDED');

    const ticketResponse = await postTicket(
      { ids: [docA.id, docB.id, docC.id, docOdd.id] },
      user.cookie,
    );
    expect(ticketResponse.status).toBe(200);
    const ticketBody = (await ticketResponse.json()) as { ticket: string; expires_at: string };
    expect(Object.keys(ticketBody).sort()).toEqual(['expires_at', 'ticket']);
    expect(ticketBody.ticket).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(new Date(ticketBody.expires_at).getTime()).toBeGreaterThan(Date.now());

    const redis = await getRedis();
    const keys = await redis.keys('ragbase:document-archive-ticket:*');
    expect(keys).toHaveLength(1);
    const ttl = await redis.pttl(keys[0]!);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);

    const missingTicket = await getZip('', user.cookie);
    expect(missingTicket.status).toBe(400);
    expect(((await missingTicket.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    const malformedTicket = await getZip('?ticket=short', user.cookie);
    expect(malformedTicket.status).toBe(400);

    const otherUserDownload = await getZip(
      `?ticket=${encodeURIComponent(ticketBody.ticket)}`,
      other.cookie,
    );
    expect(otherUserDownload.status).toBe(410);
    expect(((await otherUserDownload.json()) as ErrorBody).error.code).toBe(
      'ARCHIVE_INVALID_TICKET',
    );

    const zipResponse = await getZip(
      `?ticket=${encodeURIComponent(ticketBody.ticket)}`,
      user.cookie,
    );
    expect(zipResponse.status).toBe(200);
    expect(zipResponse.headers.get('content-type')).toContain('application/zip');
    expect(zipResponse.headers.get('content-disposition')).toContain("filename*=UTF-8''");
    const entries = parseStoreZip(Buffer.from(await zipResponse.arrayBuffer()));
    const names = entries.map((entry) => entry.name);
    expect(names).toContain('归档测试库/');
    expect(names).toContain('归档测试库/资料夹/');
    expect(names).toContain('归档测试库/资料夹/子目录/');
    expect(names).toContain('归档测试库/资料夹/子目录/说明.txt');
    expect(names).toContain('归档测试库/.._越权_文件_.txt');
    const duplicateNames = names.filter((name) => name.startsWith('归档测试库/资料夹/报告'));
    expect(duplicateNames.sort()).toEqual([
      '归档测试库/资料夹/报告(1).pdf',
      '归档测试库/资料夹/报告.pdf',
    ]);
    const reportContents = entries
      .filter((entry) => duplicateNames.includes(entry.name))
      .map((entry) => entry.data.toString('utf8'))
      .sort();
    expect(reportContents).toEqual(['PDF-A 原文', 'PDF-B 原文']);
    expect(entries.find((entry) => entry.name.endsWith('说明.txt'))?.data.toString('utf8')).toBe(
      'TXT-C 说明内容',
    );
    expect(entries.filter((entry) => !entry.name.endsWith('/'))).toHaveLength(4);

    const reused = await getZip(`?ticket=${encodeURIComponent(ticketBody.ticket)}`, user.cookie);
    expect(reused.status).toBe(410);
    expect(((await reused.json()) as ErrorBody).error.code).toBe('ARCHIVE_INVALID_TICKET');
  });
});

describe('T87 分块 DTO 真实 token_count', () => {
  it('exposes real chunks.token_count and keeps missing values null', async () => {
    const user = await login('b24e-t87@example.test');
    const kbId = await createKb(user.userId, '计数知识库');
    const doc = await seedUploadDoc(user, kbId, { name: '计数.txt' });
    await pool.query(
      `INSERT INTO chunks
         (user_id, document_id, kb_id, chunk_index, text, token_count, content_hash, index_status)
       VALUES
         ($1, $2, $3, 0, '第一段有真实 token 数', 321, md5('t87-a') || md5('t87-a-v2'), 'indexed'),
         ($1, $2, $3, 1, '第二段没有 token 数', NULL, md5('t87-b') || md5('t87-b-v2'), 'indexed')`,
      [user.userId, doc.id, kbId],
    );
    const response = await listChunksRoute(
      makeRequest(`/api/v1/documents/${doc.id}/chunks`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: doc.id }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: Array<{ chunk_index: number; token_count: number | null }>;
    };
    expect(body.items.find((item) => item.chunk_index === 0)?.token_count).toBe(321);
    expect(body.items.find((item) => item.chunk_index === 1)?.token_count).toBeNull();
  });
});
