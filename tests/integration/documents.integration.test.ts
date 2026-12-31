import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as createCollectionRoute } from '@/app/api/v1/knowledge-bases/[id]/collections/route';
import { GET as listKbDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/route';
import { POST as uploadDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/upload/route';
import { GET as listDocumentsRoute } from '@/app/api/v1/documents/route';
import { POST as batchDocumentsRoute } from '@/app/api/v1/documents/batch/route';
import {
  DELETE as deleteDocumentRoute,
  GET as getDocumentRoute,
  PATCH as patchDocumentRoute,
} from '@/app/api/v1/documents/[id]/route';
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
const TEST_IP = '203.0.113.40';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

let sink: SmtpSink;
let pool: Pool;

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

interface KbBody {
  id: string;
}

interface CollectionBody {
  id: string;
}

interface DocumentBody {
  id: string;
  kb_id: string;
  collection_id: string | null;
  name: string;
  doc_type: string;
  format: string;
  mime_type: string | null;
  size_bytes: number;
  source: string;
  source_ref: string | null;
  tags: string[];
  status: string;
  error_code: string | null;
  error_message: string | null;
  chunk_count: number;
  is_disabled: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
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
}

interface UploadBody {
  jobs: ImportJobBody[];
  skipped: Array<{
    file_index: number;
    name: string;
    reasons: string[];
    existing_document_ids: string[];
    existing_names: string[];
  }>;
}

interface DocumentListBody {
  items: DocumentBody[];
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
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
    form?: FormData;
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
  if (options.idempotencyKey !== undefined) {
    headers.set('idempotency-key', options.idempotencyKey);
  }
  if (options.form) {
    return new Request(`${ORIGIN}${path}`, {
      method: options.method ?? 'POST',
      headers,
      body: options.form,
    });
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

async function createKb(cookie: string, name: string): Promise<KbBody> {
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
  return (await response.json()) as KbBody;
}

async function createCollection(
  cookie: string,
  kbId: string,
  name: string,
): Promise<CollectionBody> {
  const response = await createCollectionRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/collections`, {
      method: 'POST',
      cookie,
      body: { name },
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
  expect(response.status).toBe(201);
  return (await response.json()) as CollectionBody;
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

function uploadDocuments(
  cookie: string | undefined,
  kbId: string,
  files: Array<{ name: string; bytes: Buffer | string }>,
  options: {
    fields?: Record<string, string>;
    origin?: string | null;
    idempotencyKey?: string;
    form?: FormData;
  } = {},
): Promise<Response> {
  const form = options.form ?? buildUploadForm(files, options.fields);
  return uploadDocumentsRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents/upload`, {
      method: 'POST',
      cookie,
      form,
      origin: options.origin,
      idempotencyKey: options.idempotencyKey,
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
}

function listDocuments(cookie: string | undefined, query = ''): Promise<Response> {
  return listDocumentsRoute(
    makeRequest(`/api/v1/documents${query ? `?${query}` : ''}`, { method: 'GET', cookie }),
  );
}

function listKbDocuments(cookie: string | undefined, kbId: string, query = ''): Promise<Response> {
  return listKbDocumentsRoute(
    makeRequest(`/api/v1/knowledge-bases/${kbId}/documents${query ? `?${query}` : ''}`, {
      method: 'GET',
      cookie,
    }),
    { params: Promise.resolve({ id: kbId }) },
  );
}

function getDocument(cookie: string | undefined, id: string): Promise<Response> {
  return getDocumentRoute(makeRequest(`/api/v1/documents/${id}`, { method: 'GET', cookie }), {
    params: Promise.resolve({ id }),
  });
}

function patchDocument(
  cookie: string | undefined,
  id: string,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return patchDocumentRoute(
    makeRequest(`/api/v1/documents/${id}`, {
      method: 'PATCH',
      cookie,
      body,
      origin: options.origin,
    }),
    { params: Promise.resolve({ id }) },
  );
}

function deleteDocument(cookie: string | undefined, id: string): Promise<Response> {
  return deleteDocumentRoute(makeRequest(`/api/v1/documents/${id}`, { method: 'DELETE', cookie }), {
    params: Promise.resolve({ id }),
  });
}

function batchDocuments(
  cookie: string | undefined,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return batchDocumentsRoute(
    makeRequest('/api/v1/documents/batch', {
      method: 'POST',
      cookie,
      body,
      origin: options.origin,
    }),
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

async function uploadOk(
  cookie: string,
  kbId: string,
  files: Array<{ name: string; bytes: Buffer | string }>,
  options: {
    fields?: Record<string, string>;
    idempotencyKey?: string;
  } = {},
): Promise<UploadBody> {
  const response = await uploadDocuments(cookie, kbId, files, options);
  expect(response.status).toBe(202);
  return (await response.json()) as UploadBody;
}

async function listFiles(root: string, prefix = ''): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        files.push(...(await listFiles(join(root, entry.name), relative)));
      } else {
        files.push(relative);
      }
    }
    return files;
  } catch {
    return [];
  }
}

async function dbCounts(): Promise<{ documents: number; jobs: number }> {
  const result = await pool.query<{ documents: number; jobs: number }>(
    `SELECT
       (SELECT count(*)::int FROM documents) AS documents,
       (SELECT count(*)::int FROM import_jobs) AS jobs`,
  );
  return result.rows[0] as { documents: number; jobs: number };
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
  parsedRedis.pathname = '/15';

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = parsedRedis.toString();
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 资料上传测试';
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

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl });
});

afterAll(async () => {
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

describe('document uploads, lists, batch actions and idempotency', () => {
  it('rejects unauthenticated, cross-origin, malformed and oversized uploads without side effects', async () => {
    await expectError(await listDocuments(undefined), 401, 'UNAUTHENTICATED');
    await expectError(
      await listKbDocuments(undefined, '11111111-1111-4111-8111-111111111111'),
      401,
      'UNAUTHENTICATED',
    );

    const user = await login('upload-security@example.test');
    const kb = await createKb(user.cookie, 'Upload Security');
    const other = await login('upload-other@example.test');
    const otherKb = await createKb(other.cookie, 'Other KB');

    await expectError(
      await uploadDocuments(undefined, kb.id, [{ name: 'a.txt', bytes: 'a' }]),
      401,
      'UNAUTHENTICATED',
    );
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [{ name: 'a.txt', bytes: 'a' }], { origin: null }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [], {
        origin: 'https://evil.example.test',
      }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [{ name: 'a.txt', bytes: 'a' }], {
        form: new FormData(),
      }),
      400,
      'VALIDATION_FAILED',
    );
    const invalidBodyResponse = await uploadDocumentsRoute(
      makeRequest(`/api/v1/knowledge-bases/${kb.id}/documents/upload`, {
        method: 'POST',
        cookie: user.cookie,
        body: { files: [] },
      }),
      { params: Promise.resolve({ id: kb.id }) },
    );
    await expectError(invalidBodyResponse, 400, 'VALIDATION_FAILED');
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [], {
        form: (() => {
          const form = buildUploadForm([{ name: 'a.txt', bytes: 'a' }]);
          form.append('unknown', 'field');
          return form;
        })(),
      }),
      400,
      'VALIDATION_FAILED',
    );
    const tooMany = await uploadDocuments(
      user.cookie,
      kb.id,
      Array.from({ length: 6 }, (_, index) => ({ name: `file-${index}.txt`, bytes: `x${index}` })),
    );
    const tooManyError = await expectError(tooMany, 409, 'DOCUMENT_QUOTA_EXCEEDED');
    expect(tooManyError.details).toMatchObject({
      resource: 'files_per_import',
      limit: 5,
      requested: 6,
    });
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [
        { name: 'oversized.txt', bytes: Buffer.alloc(1024 * 1024 + 1, 0x61) },
      ]),
      413,
      'DOCUMENT_TOO_LARGE',
    );
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [{ name: 'script.exe', bytes: 'MZ' }]),
      415,
      'DOCUMENT_TYPE_UNSUPPORTED',
    );
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [{ name: 'fake.pdf', bytes: 'plain text' }]),
      415,
      'DOCUMENT_TYPE_UNSUPPORTED',
    );
    await expectError(
      await uploadDocuments(user.cookie, kb.id, [{ name: 'a.txt', bytes: 'a' }], {
        fields: { collection_id: '11111111-1111-4111-8111-111111111111' },
      }),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await uploadDocuments(other.cookie, kb.id, [{ name: 'a.txt', bytes: 'a' }]),
      404,
      'KB_NOT_FOUND',
    );
    const otherList = await listKbDocuments(user.cookie, otherKb.id);
    await expectError(otherList, 404, 'KB_NOT_FOUND');

    const counts = await dbCounts();
    expect(counts).toEqual({ documents: 0, jobs: 0 });
    expect(await listFiles(STORAGE_ROOT)).toEqual([]);
  });

  it('uploads private files, persists documents and queued jobs, and supports list filters', async () => {
    const user = await login('upload-success@example.test');
    const kb = await createKb(user.cookie, 'Product Docs');
    const folder = await createCollection(user.cookie, kb.id, 'Manual');
    const other = await login('upload-isolation@example.test');

    const uploaded = await uploadOk(
      user.cookie,
      kb.id,
      [
        { name: 'Guide.MD', bytes: '# Guide\nhello' },
        { name: 'notes.txt', bytes: 'plain notes' },
        { name: 'diagram.png', bytes: PNG_BYTES },
      ],
      {
        fields: {
          collection_id: folder.id,
          chunk_size: '500',
          chunk_overlap: '50',
        },
      },
    );
    expect(uploaded.jobs).toHaveLength(3);
    expect(uploaded.skipped).toEqual([]);
    for (const job of uploaded.jobs) {
      expect(job).toMatchObject({
        kb_id: kb.id,
        source_type: 'upload',
        status: 'queued',
        stage: 'upload',
        progress: 0,
        retry_count: 0,
      });
      expect(job.document_id).toBeTruthy();
    }

    const dbDocs = await pool.query<{
      id: string;
      name: string;
      doc_type: string;
      format: string;
      status: string;
      oss_key: string;
      content_hash: string;
      parse_config_json: { chunk_size: number; chunk_overlap: number };
      collection_id: string | null;
      source: string;
    }>('SELECT * FROM documents ORDER BY name');
    expect(dbDocs.rows).toHaveLength(3);
    expect(dbDocs.rows.map((row) => row.name).sort()).toEqual([
      'Guide.MD',
      'diagram.png',
      'notes.txt',
    ]);
    for (const row of dbDocs.rows) {
      expect(row.status).toBe('pending');
      expect(row.source).toBe('upload');
      expect(row.collection_id).toBe(folder.id);
      expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.oss_key).toMatch(
        new RegExp(`^ragbase/users/${user.user.id}/documents/[0-9a-f-]{36}\\.(md|txt|png)$`),
      );
      expect(row.parse_config_json).toMatchObject({
        chunk_setting_mode: 'custom',
        chunk_size: 500,
        chunk_overlap: 50,
        chunk_trigger_type: 'minSize',
        chunk_trigger_min_size: 1000,
      });
    }
    expect(dbDocs.rows.find((row) => row.name === 'diagram.png')?.doc_type).toBe('image');
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(3);

    const kbDocs = await listKbDocuments(user.cookie, kb.id);
    expect(kbDocs.status).toBe(200);
    const kbDocsBody = (await kbDocs.json()) as DocumentListBody;
    expect(kbDocsBody.pagination).toEqual({ page: 1, page_size: 20, total: 3, has_more: false });
    expect(kbDocsBody.items).toHaveLength(3);
    expect(kbDocsBody.items[0]).not.toHaveProperty('oss_key');
    expect(kbDocsBody.items.find((item) => item.name === 'Guide.MD')).toMatchObject({
      doc_type: 'document',
      format: 'md',
      mime_type: 'text/markdown',
      collection_id: folder.id,
      size_bytes: Buffer.byteLength('# Guide\nhello'),
      tags: [],
      chunk_count: 0,
      is_disabled: false,
    });
    const pngDoc = kbDocsBody.items.find((item) => item.name === 'diagram.png');
    expect(pngDoc).toMatchObject({ doc_type: 'image', format: 'png', mime_type: 'image/png' });

    const searched = (await (
      await listKbDocuments(user.cookie, kb.id, 'q=guide')
    ).json()) as DocumentListBody;
    expect(searched.items.map((item) => item.name)).toEqual(['Guide.MD']);
    const literalPercent = (await (
      await listKbDocuments(user.cookie, kb.id, 'q=%25')
    ).json()) as DocumentListBody;
    expect(literalPercent.items).toHaveLength(0);
    const pngFilter = (await (
      await listKbDocuments(user.cookie, kb.id, 'format=png&status=pending')
    ).json()) as DocumentListBody;
    expect(pngFilter.items.map((item) => item.name)).toEqual(['diagram.png']);

    expect(pngDoc).toBeDefined();
    const patch = await patchDocument(user.cookie, (pngDoc as DocumentBody).id, {
      tags: ['diagram', 'png'],
    });
    expect(patch.status).toBe(200);
    // tag 查询参数已无读取入口：不再按标签过滤，返回当前用户全部资料。
    const tagIgnored = (await (
      await listDocuments(user.cookie, 'tag=diagram')
    ).json()) as DocumentListBody;
    expect(tagIgnored.pagination.total).toBe(3);
    expect(tagIgnored.items.map((item) => item.name).sort()).toEqual([
      'Guide.MD',
      'diagram.png',
      'notes.txt',
    ]);
    const globalList = (await (
      await listDocuments(user.cookie, `kb_id=${kb.id}&collection_id=${folder.id}`)
    ).json()) as DocumentListBody;
    expect(globalList.pagination.total).toBe(3);

    const detail = await getDocument(user.cookie, (pngDoc as DocumentBody).id);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as DocumentBody;
    expect(detailBody.name).toBe('diagram.png');
    expect(detailBody).not.toHaveProperty('oss_key');

    const otherList = (await (await listDocuments(other.cookie)).json()) as DocumentListBody;
    expect(otherList.items).toHaveLength(0);
    await expectError(
      await getDocument(other.cookie, (pngDoc as DocumentBody).id),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    await expectError(await listKbDocuments(other.cookie, kb.id), 404, 'KB_NOT_FOUND');
  });

  it('enforces reject, skip, keep and overwrite duplicate policies', async () => {
    const user = await login('upload-dedupe@example.test');
    const kb = await createKb(user.cookie, 'Dedupe KB');
    const initial = await uploadOk(user.cookie, kb.id, [
      { name: 'alpha.md', bytes: 'alpha' },
      { name: 'beta.txt', bytes: 'beta' },
    ]);
    expect(initial.jobs).toHaveLength(2);
    const alphaId = initial.jobs.find((job) => job.document_id)?.document_id as string;
    const alphaRow = (
      await pool.query<{ id: string; oss_key: string; content_hash: string }>(
        'SELECT id, oss_key, content_hash FROM documents WHERE name = $1',
        ['alpha.md'],
      )
    ).rows[0] as { id: string; oss_key: string; content_hash: string };
    expect(alphaId).toBe(alphaRow.id);

    const rejectByName = await uploadDocuments(user.cookie, kb.id, [
      { name: 'ALPHA.md', bytes: 'different content' },
    ]);
    const nameError = await expectError(rejectByName, 409, 'DOCUMENT_DUPLICATE');
    expect(nameError.details?.duplicates).toEqual([
      {
        file_index: 0,
        name: 'ALPHA.md',
        reasons: ['name'],
        existing_document_id: alphaRow.id,
        existing_name: 'alpha.md',
      },
    ]);
    const rejectByContent = await uploadDocuments(user.cookie, kb.id, [
      { name: 'gamma.md', bytes: 'alpha' },
    ]);
    const contentError = await expectError(rejectByContent, 409, 'DOCUMENT_DUPLICATE');
    expect(contentError.details?.duplicates).toMatchObject([
      { name: 'gamma.md', reasons: ['content'], existing_document_id: alphaRow.id },
    ]);
    const inBatch = await uploadDocuments(user.cookie, kb.id, [
      { name: 'one.txt', bytes: 'same batch' },
      { name: 'two.txt', bytes: 'same batch' },
    ]);
    const batchError = await expectError(inBatch, 409, 'DOCUMENT_DUPLICATE');
    expect(batchError.details?.duplicates).toMatchObject([
      {
        file_index: 1,
        name: 'two.txt',
        reasons: ['content'],
        existing_document_id: null,
        existing_name: 'one.txt',
      },
    ]);
    expect(await dbCounts()).toEqual({ documents: 2, jobs: 2 });
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(2);

    const skipped = await uploadOk(
      user.cookie,
      kb.id,
      [
        { name: 'ALPHA.md', bytes: 'new alpha' },
        { name: 'delta.md', bytes: 'delta content' },
      ],
      { fields: { duplicate_policy: 'skip' } },
    );
    expect(skipped.jobs).toHaveLength(1);
    expect(skipped.skipped).toEqual([
      {
        file_index: 0,
        name: 'ALPHA.md',
        reasons: ['name'],
        existing_document_ids: [alphaRow.id],
        existing_names: ['alpha.md'],
      },
    ]);
    const afterSkipAlpha = (
      await pool.query<{ content_hash: string }>(
        'SELECT content_hash FROM documents WHERE id = $1',
        [alphaRow.id],
      )
    ).rows[0] as { content_hash: string };
    expect(afterSkipAlpha.content_hash).toBe(alphaRow.content_hash);
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(3);

    const kept = await uploadOk(
      user.cookie,
      kb.id,
      [{ name: 'ALPHA.md', bytes: 'kept duplicate name' }],
      { fields: { duplicate_policy: 'keep' } },
    );
    expect(kept.jobs).toHaveLength(1);
    expect(kept.skipped).toEqual([]);
    const alphaCount = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM documents WHERE lower(name) = 'alpha.md' AND deleted_at IS NULL`,
    );
    expect(alphaCount.rows[0]?.count).toBe(2);
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(4);

    await pool.query(
      `INSERT INTO chunks (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status)
       VALUES ($1, $2, $3, 0, 'old chunk', $4, 'indexed')`,
      [user.user.id, alphaRow.id, kb.id, 'a'.repeat(64)],
    );
    const overwritten = await uploadOk(
      user.cookie,
      kb.id,
      [{ name: 'alpha.md', bytes: 'alpha v2' }],
      { fields: { duplicate_policy: 'overwrite' } },
    );
    expect(overwritten.jobs).toHaveLength(1);
    expect(overwritten.skipped).toEqual([]);
    const overwrittenDoc = (
      await pool.query<{
        id: string;
        name: string;
        oss_key: string;
        content_hash: string;
        status: string;
      }>('SELECT id, name, oss_key, content_hash, status FROM documents WHERE name = $1', [
        'alpha.md',
      ])
    ).rows;
    expect(overwrittenDoc).toHaveLength(1);
    expect(overwrittenDoc[0]?.id).toBe(alphaRow.id);
    expect(overwrittenDoc[0]?.status).toBe('pending');
    expect(overwrittenDoc[0]?.content_hash).not.toBe(alphaRow.content_hash);
    expect(overwrittenDoc[0]?.oss_key).not.toBe(alphaRow.oss_key);
    expect(overwritten.jobs[0]?.document_id).toBe(alphaRow.id);
    const oldChunks = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM chunks WHERE document_id = $1',
      [alphaRow.id],
    );
    expect(oldChunks.rows[0]?.count).toBe(0);
    const cancelledJobs = await pool.query<{ status: string }>(
      `SELECT status FROM import_jobs WHERE document_id = $1 AND id <> $2 ORDER BY created_at`,
      [alphaRow.id, overwritten.jobs[0]?.id],
    );
    expect(cancelledJobs.rows.map((row) => row.status)).toEqual(['cancelled']);
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(3);
    const diskFiles = await listFiles(STORAGE_ROOT);
    expect(diskFiles).not.toContain(alphaRow.oss_key);
    expect(diskFiles).toContain(overwrittenDoc[0]?.oss_key as string);

    const overwriteBatch = await uploadOk(
      user.cookie,
      kb.id,
      [
        { name: 'same-one.md', bytes: 'same content' },
        { name: 'same-two.md', bytes: 'same content' },
      ],
      { fields: { duplicate_policy: 'overwrite' } },
    );
    expect(overwriteBatch.jobs).toHaveLength(1);
    const sameDocRows = await pool.query<{ id: string; name: string }>(
      'SELECT id, name FROM documents WHERE id = $1 AND deleted_at IS NULL',
      [overwriteBatch.jobs[0]?.document_id],
    );
    expect(sameDocRows.rows.map((row) => row.name)).toEqual(['same-two.md']);
    const sameByContent = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM documents
       WHERE content_hash = (SELECT content_hash FROM documents WHERE id = $1)
         AND deleted_at IS NULL`,
      [sameDocRows.rows[0]?.id],
    );
    expect(sameByContent.rows[0]?.count).toBe(1);
  });

  it('enforces document count and storage quotas atomically', async () => {
    const user = await login('upload-quota@example.test');
    const kb = await createKb(user.cookie, 'Quota KB');
    process.env.QUOTA_MAX_DOCUMENTS = '2';
    resetServerConfigCacheForTests();

    await uploadOk(user.cookie, kb.id, [
      { name: 'one.md', bytes: 'one' },
      { name: 'two.md', bytes: 'two' },
    ]);
    const overDocs = await uploadDocuments(user.cookie, kb.id, [
      { name: 'three.md', bytes: 'three' },
    ]);
    const docError = await expectError(overDocs, 409, 'DOCUMENT_QUOTA_EXCEEDED');
    expect(docError.details).toEqual({
      resource: 'documents',
      limit: 2,
      used: 2,
      requested: 1,
    });
    expect(await dbCounts()).toEqual({ documents: 2, jobs: 2 });
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(2);

    const overwriteAtLimit = await uploadOk(
      user.cookie,
      kb.id,
      [{ name: 'one.md', bytes: 'one replaced' }],
      { fields: { duplicate_policy: 'overwrite' } },
    );
    expect(overwriteAtLimit.jobs).toHaveLength(1);
    expect((await dbCounts()).documents).toBe(2);

    process.env.QUOTA_MAX_DOCUMENTS = '20';
    process.env.QUOTA_STORAGE_BYTES = '1572864';
    resetServerConfigCacheForTests();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
    await resetTestDatabase(pool);
    const fresh = await login('upload-storage-quota@example.test');
    const freshKb = await createKb(fresh.cookie, 'Storage Quota KB');
    const chunk = Buffer.alloc(900_000, 0x61);
    const chunkTwo = Buffer.alloc(900_000, 0x62);
    const overStorage = await uploadDocuments(fresh.cookie, freshKb.id, [
      { name: 'big-one.txt', bytes: chunk },
      { name: 'big-two.txt', bytes: chunkTwo },
    ]);
    const storageError = await expectError(overStorage, 409, 'DOCUMENT_QUOTA_EXCEEDED');
    expect(storageError.details).toMatchObject({
      resource: 'storage_bytes',
      limit: 1572864,
      used: 900000,
      requested: 900000,
    });
    expect(await dbCounts()).toEqual({ documents: 0, jobs: 0 });
    expect(await listFiles(STORAGE_ROOT)).toEqual([]);
  });

  it('updates metadata and performs atomic batch move and delete with isolation', async () => {
    const user = await login('documents-edit@example.test');
    const other = await login('documents-edit-other@example.test');
    const kb = await createKb(user.cookie, 'Edit KB');
    const secondKb = await createKb(user.cookie, 'Other KB');
    const otherKb = await createKb(other.cookie, 'Other User KB');
    const folder = await createCollection(user.cookie, kb.id, 'Folder A');
    const secondFolder = await createCollection(user.cookie, secondKb.id, 'Folder B');

    const uploaded = await uploadOk(user.cookie, kb.id, [
      { name: 'doc-one.md', bytes: 'doc one' },
      { name: 'doc-two.md', bytes: 'doc two' },
    ]);
    const secondUpload = await uploadOk(user.cookie, secondKb.id, [
      { name: 'doc-three.md', bytes: 'doc three' },
    ]);
    const otherUpload = await uploadOk(other.cookie, otherKb.id, [
      { name: 'other-doc.md', bytes: 'other doc' },
    ]);
    const docOne = uploaded.jobs[0]?.document_id as string;
    const docTwo = uploaded.jobs[1]?.document_id as string;
    const docThree = secondUpload.jobs[0]?.document_id as string;
    const otherDoc = otherUpload.jobs[0]?.document_id as string;

    await expectError(
      await patchDocument(user.cookie, docOne, { name: 'x' }, { origin: null }),
      403,
      'FORBIDDEN',
    );
    await expectError(await patchDocument(user.cookie, docOne, {}), 400, 'VALIDATION_FAILED');
    await expectError(
      await patchDocument(user.cookie, docOne, { user_id: user.user.id }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await patchDocument(user.cookie, docOne, { collection_id: secondFolder.id }),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await patchDocument(other.cookie, docOne, { name: 'hijack' }),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    const patched = await patchDocument(user.cookie, docOne, {
      name: '  renamed.md  ',
      collection_id: folder.id,
      tags: ['a', 'b', 'a'],
      is_disabled: true,
    });
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as DocumentBody;
    expect(patchedBody).toMatchObject({
      id: docOne,
      name: 'renamed.md',
      collection_id: folder.id,
      tags: ['a', 'b'],
      is_disabled: true,
    });
    const rootMoved = await patchDocument(user.cookie, docOne, { collection_id: null });
    expect(rootMoved.status).toBe(200);
    expect(((await rootMoved.json()) as DocumentBody).collection_id).toBeNull();

    await expectError(
      await batchDocuments(user.cookie, { ids: [], action: 'delete' }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await batchDocuments(user.cookie, { ids: [docOne, docOne], action: 'delete' }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await batchDocuments(user.cookie, {
        ids: [docOne, otherDoc],
        action: 'add_tags',
        tags: ['x'],
      }),
      400,
      'VALIDATION_FAILED',
    );
    const untouched = (await (await getDocument(user.cookie, docOne)).json()) as DocumentBody;
    expect(untouched.tags).toEqual(['a', 'b']);
    await expectError(
      await batchDocuments(user.cookie, {
        ids: [docOne, docThree],
        action: 'move',
        collection_id: folder.id,
      }),
      400,
      'VALIDATION_FAILED',
    );
    const moveResult = await batchDocuments(user.cookie, {
      ids: [docOne, docTwo],
      action: 'move',
      collection_id: folder.id,
    });
    expect(moveResult.status).toBe(200);
    expect(await moveResult.json()).toEqual({ updated: 2 });
    const movedList = (await (
      await listKbDocuments(user.cookie, kb.id, `collection_id=${folder.id}`)
    ).json()) as DocumentListBody;
    expect(movedList.pagination.total).toBe(2);

    // 批量标签读写已下线：标签动作与 tags 字段一律按非法负载拒绝，资料标签保持不变。
    await expectError(
      await batchDocuments(user.cookie, {
        ids: [docOne, docTwo],
        action: 'add_tags',
        tags: ['x', 'a'],
      }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await batchDocuments(user.cookie, {
        ids: [docOne, docTwo],
        action: 'remove_tags',
        tags: ['a'],
      }),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await batchDocuments(user.cookie, { ids: [docOne], action: 'delete', tags: ['a'] }),
      400,
      'VALIDATION_FAILED',
    );
    const docOneAfterTagReject = (await (
      await getDocument(user.cookie, docOne)
    ).json()) as DocumentBody;
    const docTwoAfterTagReject = (await (
      await getDocument(user.cookie, docTwo)
    ).json()) as DocumentBody;
    expect(docOneAfterTagReject.tags).toEqual(['a', 'b']);
    expect(docTwoAfterTagReject.tags).toEqual([]);

    await patchDocument(user.cookie, docOne, {
      tags: Array.from({ length: 20 }, (_, index) => `tag-${index}`),
    });
    expect(
      ((await (await getDocument(user.cookie, docOne)).json()) as DocumentBody).tags,
    ).toHaveLength(20);

    await pool.query(
      `INSERT INTO chunks (user_id, document_id, kb_id, chunk_index, text, content_hash, index_status)
       VALUES ($1, $2, $3, 0, 'chunk', $4, 'indexed')`,
      [user.user.id, docOne, kb.id, 'b'.repeat(64)],
    );
    const deleted = await batchDocuments(user.cookie, {
      ids: [docOne, docTwo],
      action: 'delete',
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ updated: 2 });
    const deletedRows = await pool.query<{
      doc_deleted_at: Date | null;
      chunk_deleted_at: Date | null;
      job_deleted_at: Date | null;
    }>(
      `SELECT d.deleted_at AS doc_deleted_at, c.deleted_at AS chunk_deleted_at, j.deleted_at AS job_deleted_at
       FROM documents d
       LEFT JOIN chunks c ON c.document_id = d.id
       LEFT JOIN import_jobs j ON j.document_id = d.id
       WHERE d.id = $1`,
      [docOne],
    );
    expect(deletedRows.rows[0]?.doc_deleted_at).toBeTruthy();
    expect(deletedRows.rows[0]?.chunk_deleted_at?.getTime()).toBe(
      deletedRows.rows[0]?.doc_deleted_at?.getTime(),
    );
    expect(deletedRows.rows[0]?.job_deleted_at?.getTime()).toBe(
      deletedRows.rows[0]?.doc_deleted_at?.getTime(),
    );
    await expectError(await getDocument(user.cookie, docOne), 404, 'DOCUMENT_NOT_FOUND');
    const remainingOther = await getDocument(other.cookie, otherDoc);
    expect(remainingOther.status).toBe(200);

    const individualUpload = await uploadOk(user.cookie, kb.id, [
      { name: 'single.md', bytes: 'single' },
    ]);
    const singleId = individualUpload.jobs[0]?.document_id as string;
    const deleteResponse = await deleteDocument(user.cookie, singleId);
    expect(deleteResponse.status).toBe(204);
    await expectError(await deleteDocument(user.cookie, singleId), 404, 'DOCUMENT_NOT_FOUND');
    await expectError(await deleteDocument(other.cookie, singleId), 404, 'DOCUMENT_NOT_FOUND');
  });

  it('replays identical Idempotency-Key requests and rejects key reuse with a different body', async () => {
    const user = await login('upload-idempotency@example.test');
    const kb = await createKb(user.cookie, 'Idempotency KB');

    const first = await uploadDocuments(
      user.cookie,
      kb.id,
      [{ name: 'idem.md', bytes: 'idempotent content' }],
      { idempotencyKey: 'upload-key-001' },
    );
    expect(first.status).toBe(202);
    const firstBody = (await first.json()) as UploadBody;
    expect(firstBody.jobs).toHaveLength(1);
    expect(await dbCounts()).toEqual({ documents: 1, jobs: 1 });
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(1);

    const replay = await uploadDocuments(
      user.cookie,
      kb.id,
      [{ name: 'idem.md', bytes: 'idempotent content' }],
      { idempotencyKey: 'upload-key-001' },
    );
    expect(replay.status).toBe(202);
    expect(await replay.json()).toEqual(firstBody);
    expect(await dbCounts()).toEqual({ documents: 1, jobs: 1 });
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(1);

    const ledger = await pool.query<{
      endpoint: string;
      resource_type: string;
      resource_id: string;
      response_status: number;
      expires_at: Date;
    }>(
      `SELECT endpoint, resource_type, resource_id, response_status, expires_at
       FROM idempotency_keys WHERE idempotency_key = $1`,
      ['upload-key-001'],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({
      endpoint: 'POST /api/v1/knowledge-bases/{kbId}/documents/upload',
      resource_type: 'import_job',
      resource_id: firstBody.jobs[0]?.id,
      response_status: 202,
    });
    expect(ledger.rows[0]?.expires_at.getTime() ?? 0).toBeGreaterThan(
      Date.now() + 23 * 60 * 60 * 1000,
    );

    const conflict = await uploadDocuments(
      user.cookie,
      kb.id,
      [{ name: 'idem.md', bytes: 'different content' }],
      { idempotencyKey: 'upload-key-001' },
    );
    await expectError(conflict, 409, 'IDEMPOTENCY_CONFLICT');
    expect(await dbCounts()).toEqual({ documents: 1, jobs: 1 });
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(1);

    const duplicateWithoutKey = await uploadDocuments(user.cookie, kb.id, [
      { name: 'idem.md', bytes: 'idempotent content' },
    ]);
    await expectError(duplicateWithoutKey, 409, 'DOCUMENT_DUPLICATE');
    expect(await dbCounts()).toEqual({ documents: 1, jobs: 1 });
    expect(await listFiles(STORAGE_ROOT)).toHaveLength(1);
  });
});
