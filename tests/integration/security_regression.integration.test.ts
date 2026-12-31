import { createHash, randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { DestinationStream } from 'pino';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as listKbsRoute, POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import {
  DELETE as deleteKbRoute,
  GET as getKbRoute,
  PATCH as patchKbRoute,
} from '@/app/api/v1/knowledge-bases/[id]/route';
import { GET as listCollectionsRoute } from '@/app/api/v1/knowledge-bases/[id]/collections/route';
import { POST as createCollectionRoute } from '@/app/api/v1/knowledge-bases/[id]/collections/route';
import { GET as listKbDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/route';
import { POST as createCustomTextRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/custom-text/route';
import { POST as searchKbRoute } from '@/app/api/v1/knowledge-bases/[id]/search/route';
import { POST as importUrlRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/import-url/route';
import { POST as uploadDocumentsRoute } from '@/app/api/v1/knowledge-bases/[id]/documents/upload/route';
import { GET as listDocumentsRoute } from '@/app/api/v1/documents/route';
import {
  DELETE as deleteDocumentRoute,
  GET as getDocumentRoute,
  PATCH as patchDocumentRoute,
} from '@/app/api/v1/documents/[id]/route';
import { GET as listDocumentChunksRoute } from '@/app/api/v1/documents/[id]/chunks/route';
import { GET as exportDocumentChunksRoute } from '@/app/api/v1/documents/[id]/chunks/export/route';
import { POST as reindexDocumentRoute } from '@/app/api/v1/documents/[id]/reindex/route';
import { PATCH as patchChunkRoute } from '@/app/api/v1/chunks/[id]/route';
import {
  DELETE as deleteCollectionRoute,
  PATCH as patchCollectionRoute,
} from '@/app/api/v1/collections/[id]/route';
import { POST as batchDocumentsRoute } from '@/app/api/v1/documents/batch/route';
import {
  DELETE as deleteModelRoute,
  PATCH as patchModelRoute,
} from '@/app/api/v1/models/[id]/route';
import { GET as getModelReferencesRoute } from '@/app/api/v1/models/[id]/references/route';
import { GET as getModelServiceReferencesRoute } from '@/app/api/v1/model-services/[id]/references/route';
import { GET as getImportJobRoute } from '@/app/api/v1/import-jobs/[id]/route';
import { POST as cancelImportJobRoute } from '@/app/api/v1/import-jobs/[id]/cancel/route';
import { POST as retryImportJobRoute } from '@/app/api/v1/import-jobs/[id]/retry/route';
import {
  GET as getMemorySettingsRoute,
  PATCH as patchMemorySettingsRoute,
} from '@/app/api/v1/memory-settings/route';
import { POST as createMemoryRoute, GET as listMemoriesRoute } from '@/app/api/v1/memories/route';
import {
  DELETE as deleteMemoryRoute,
  PATCH as patchMemoryRoute,
} from '@/app/api/v1/memories/[id]/route';
import {
  GET as listChatSessionsRoute,
  POST as createChatSessionRoute,
} from '@/app/api/v1/chat/sessions/route';
import {
  DELETE as deleteChatSessionRoute,
  GET as getChatSessionRoute,
  PATCH as patchChatSessionRoute,
} from '@/app/api/v1/chat/sessions/[id]/route';
import { POST as createChatRunRoute } from '@/app/api/v1/chat/sessions/[id]/runs/route';
import {
  GET as listModelServicesRoute,
  POST as createModelServiceRoute,
} from '@/app/api/v1/model-services/route';
import {
  DELETE as deleteModelServiceRoute,
  PATCH as patchModelServiceRoute,
} from '@/app/api/v1/model-services/[id]/route';
import { POST as testModelServiceRoute } from '@/app/api/v1/model-services/[id]/test/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { GET as listBackupsRoute, POST as createBackupRoute } from '@/app/api/v1/backups/route';
import { GET as getBackupRoute } from '@/app/api/v1/backups/[id]/route';
import { GET as downloadBackupRoute } from '@/app/api/v1/backups/[id]/download/route';
import { POST as importBackupRoute } from '@/app/api/v1/backups/import/route';
import { GET as listTrashRoute } from '@/app/api/v1/trash/route';
import { POST as restoreTrashRoute } from '@/app/api/v1/trash/restore/route';
import { POST as purgeTrashRoute } from '@/app/api/v1/trash/purge/route';
import {
  GET as getSettingsRoute,
  PATCH as patchSettingsRoute,
} from '@/app/api/v1/settings/general/route';
import { GET as listFeedbacksRoute } from '@/app/api/v1/feedbacks/route';
import { GET as usageSummaryRoute } from '@/app/api/v1/usage/summary/route';
import { GET as retrievalLogsRoute } from '@/app/api/v1/retrieval-logs/route';
import { GET as publicSiteConfigRoute } from '@/app/api/v1/site-config/route';
import { PATCH as adminSiteConfigRoute } from '@/app/api/v1/admin/site-config/route';
import { processBackupJob } from '@/lib/backup/processor';
import { closeBackupQueue } from '@/lib/backup/queue';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { closeImportQueue } from '@/lib/ingestion/queue';
import { createLogger, resetLoggerForTests, setLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.34';
const ADMIN_EMAIL = 'security-admin@example.test';
const STORAGE_ROOT = resolve(process.cwd(), 'tmp/private_storage');
const SYNTHETIC_MODEL_KEY = 'synthetic-security-model-key-0123456789';

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';
let logLines: string[] = [];
let initialStorageFiles = new Set<string>();

interface UserSession {
  cookie: string;
  code: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id: string;
  };
}

interface UploadBody {
  jobs: Array<{ id: string; document_id: string | null; status: string }>;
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

const securityEmbeddingModels = new Map<string, string>();

async function ensureSecurityEmbedding(cookie: string): Promise<string> {
  const cached = securityEmbeddingModels.get(cookie);
  if (cached) return cached;
  const serviceResponse = await createModelServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body: {
        provider_key: 'local',
        display_name: 'Security Embedding',
        base_url: 'https://provider.example.test/v1',
        api_key: SYNTHETIC_MODEL_KEY,
      },
    }),
  );
  expect(serviceResponse.status).toBe(201);
  const service = (await serviceResponse.json()) as { id: string };
  const modelResponse = await createModelRoute(
    makeRequest('/api/v1/models', {
      method: 'POST',
      cookie,
      body: { service_id: service.id, name: 'security-embedding', model_type: 'embedding' },
    }),
  );
  expect(modelResponse.status).toBe(201);
  const id = ((await modelResponse.json()) as { id: string }).id;
  securityEmbeddingModels.set(cookie, id);
  return id;
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    origin?: string | null;
    ip?: string;
    form?: FormData;
    idempotencyKey?: string;
  } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', options.ip ?? TEST_IP);
  if (options.cookie) {
    headers.set('cookie', options.cookie);
  }
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.idempotencyKey) {
    headers.set('idempotency-key', options.idempotencyKey);
  }
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(body === undefined ? {} : { body }),
  });
}

function uploadRequest(input: {
  cookie?: string;
  kbId: string;
  name: string;
  bytes: Buffer | string;
  origin?: string | null;
}): Promise<Response> {
  const form = new FormData();
  const bytes = typeof input.bytes === 'string' ? Buffer.from(input.bytes, 'utf8') : input.bytes;
  form.append('files', new File([new Uint8Array(bytes)], input.name));
  return uploadDocumentsRoute(
    makeRequest(`/api/v1/knowledge-bases/${input.kbId}/documents/upload`, {
      method: 'POST',
      cookie: input.cookie,
      origin: input.origin,
      form,
    }),
    { params: Promise.resolve({ id: input.kbId }) },
  );
}

function importBackupRequest(input: {
  cookie?: string;
  bytes: Buffer | string;
  origin?: string | null;
  overwrite?: boolean;
  password?: string;
  fileName?: string;
}): Promise<Response> {
  const form = new FormData();
  const bytes = typeof input.bytes === 'string' ? Buffer.from(input.bytes, 'utf8') : input.bytes;
  form.set(
    'file',
    new File([new Uint8Array(bytes)], input.fileName ?? 'backup.json', {
      type: 'application/json',
    }),
  );
  form.set('overwrite', String(input.overwrite ?? true));
  if (input.password !== undefined) {
    form.set('password', input.password);
  }
  return importBackupRoute(
    makeRequest('/api/v1/backups/import', {
      method: 'POST',
      cookie: input.cookie,
      origin: input.origin,
      form,
    }),
  );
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
  return { cookie: sessionCookiePair(verifyResponse), code, user: body.user };
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<ErrorBody['error']> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as ErrorBody;
  expect(body.error.code).toBe(code);
  expect(body.error.request_id).toBeTruthy();
  expect(response.headers.get('x-request-id')).toBe(body.error.request_id);
  expect(JSON.stringify(body)).not.toMatch(/\/home\/|node_modules|stack/i);
  return body.error;
}

async function listFiles(root: string, prefix = ''): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        files.push(...(await listFiles(resolve(root, entry.name), relative)));
      } else {
        files.push(relative);
      }
    }
    return files;
  } catch {
    return [];
  }
}

async function rowSnapshot(table: string, id: string): Promise<Record<string, unknown>> {
  const result = await pool.query<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = $1`, [
    id,
  ]);
  expect(result.rows).toHaveLength(1);
  return result.rows[0] as Record<string, unknown>;
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must be set for integration tests');
  }
  if (!new URL(testDatabaseUrl).pathname.toLowerCase().includes('test')) {
    throw new Error('TEST_DATABASE_URL must point to a dedicated test database');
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
  process.env.APP_NAME = 'RagBase 安全回归测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.ADMIN_EMAILS = ADMIN_EMAIL;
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
  process.env.QUOTA_MAX_MEMORIES = '200';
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
  pool = new Pool({ connectionString: testDatabaseUrl });
  const vectorResult = await pool.query<{ extversion: string | null }>(
    "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
  );
  const tableCountResult = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'",
  );
  const vectorReady = vectorResult.rows[0]?.extversion === '1.0.0';
  const tableCount = tableCountResult.rows[0]?.count ?? 0;
  if (vectorReady || tableCount === 0) {
    await runMigrations(testDatabaseUrl);
  } else {
    // Embedded PostgreSQL used in constrained local environments has no pgvector package.
    // A pre-migrated compatibility schema is acceptable for API behavior tests only when
    // every table required by this suite is present; production migration checks still
    // run under the real pgvector extension.
    const requiredTables = [
      'account_deletion_codes',
      'accounts',
      'audit_logs',
      'backup_jobs',
      'chat_runs',
      'chat_sessions',
      'chunks',
      'cleanup_jobs',
      'collections',
      'documents',
      'feedbacks',
      'idempotency_keys',
      'import_jobs',
      'knowledge_bases',
      'memories',
      'memory_settings',
      'model_services',
      'models',
      'retrieval_logs',
      'sessions',
      'site_config',
      'usage_events',
      'user_settings',
      'users',
      'verifications',
    ];
    const presentResult = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const present = new Set(presentResult.rows.map((row) => row.table_name));
    const missing = requiredTables.filter((table) => !present.has(table));
    if (missing.length > 0) {
      throw new Error(
        `Test database requires pgvector 1.0.0 or a complete pre-migrated compatibility schema; missing: ${missing.join(', ')}`,
      );
    }
  }
  initialStorageFiles = new Set(await listFiles(STORAGE_ROOT));

  const destination: DestinationStream = {
    write(message: string) {
      logLines.push(message);
    },
  };
  setLoggerForTests(createLogger({ env: 'test', level: 'info', destination }));
});

afterAll(async () => {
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
  logLines = [];
  process.env.ADMIN_EMAILS = ADMIN_EMAIL;
  process.env.QUOTA_MAX_KBS = '50';
  process.env.QUOTA_MAX_MEMORIES = '200';
  process.env.QUOTA_MAX_FILE_MB = '1';
  process.env.QUOTA_MAX_IMAGE_MB = '1';
  process.env.QUOTA_MAX_FILES_PER_IMPORT = '5';
  process.env.QUOTA_MAX_DOCUMENTS = '20';
  process.env.QUOTA_STORAGE_BYTES = '2000000';
  resetServerConfigCacheForTests();
});

afterEach(async () => {
  const current = await listFiles(STORAGE_ROOT);
  for (const file of current) {
    if (!initialStorageFiles.has(file)) {
      await rm(resolve(STORAGE_ROOT, file), { force: true });
    }
  }
});

describe('security and API regression boundaries', () => {
  it('requires authentication and same-origin writes across modules without side effects', async () => {
    const unauthGets = [
      () => listKbsRoute(makeRequest('/api/v1/knowledge-bases')),
      () => listDocumentsRoute(makeRequest('/api/v1/documents')),
      () => listMemoriesRoute(makeRequest('/api/v1/memories')),
      () => listChatSessionsRoute(makeRequest('/api/v1/chat/sessions')),
      () => listModelServicesRoute(makeRequest('/api/v1/model-services')),
      () => listBackupsRoute(makeRequest('/api/v1/backups')),
      () => listTrashRoute(makeRequest('/api/v1/trash')),
      () => listFeedbacksRoute(makeRequest('/api/v1/feedbacks')),
      () => usageSummaryRoute(makeRequest('/api/v1/usage/summary')),
      () => retrievalLogsRoute(makeRequest('/api/v1/retrieval-logs')),
      () => getSettingsRoute(makeRequest('/api/v1/settings/general')),
    ];
    for (const call of unauthGets) {
      await expectError(await call(), 401, 'UNAUTHENTICATED');
    }

    const user = await login('security-csrf@example.test');
    const settingsBefore = await (
      await getSettingsRoute(makeRequest('/api/v1/settings/general', { cookie: user.cookie }))
    ).json();
    const countQuery = `
      SELECT
        (SELECT count(*)::int FROM knowledge_bases) AS kbs,
        (SELECT count(*)::int FROM documents) AS documents,
        (SELECT count(*)::int FROM import_jobs) AS import_jobs,
        (SELECT count(*)::int FROM memories) AS memories,
        (SELECT count(*)::int FROM chat_sessions) AS chat_sessions,
        (SELECT count(*)::int FROM backup_jobs) AS backup_jobs
    `;
    const before = (await pool.query<Record<string, number>>(countQuery)).rows[0];

    await expectError(
      await createKbRoute(
        makeRequest('/api/v1/knowledge-bases', {
          method: 'POST',
          cookie: user.cookie,
          origin: 'https://evil.example',
          body: { name: 'Cross-site KB' },
        }),
      ),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await createMemoryRoute(
        makeRequest('/api/v1/memories', {
          method: 'POST',
          cookie: user.cookie,
          origin: null,
          body: { content: 'Cross-site memory' },
        }),
      ),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await createChatSessionRoute(
        makeRequest('/api/v1/chat/sessions', {
          method: 'POST',
          cookie: user.cookie,
          origin: 'https://evil.example',
          body: { title: 'Cross-site session' },
        }),
      ),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await createBackupRoute(
        makeRequest('/api/v1/backups', {
          method: 'POST',
          cookie: user.cookie,
          origin: null,
          body: { encryption: 'none', include_trash: false },
        }),
      ),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await patchSettingsRoute(
        makeRequest('/api/v1/settings/general', {
          method: 'PATCH',
          cookie: user.cookie,
          origin: 'https://evil.example',
          body: { theme: 'dark' },
        }),
      ),
      403,
      'FORBIDDEN',
    );

    const after = (await pool.query<Record<string, number>>(countQuery)).rows[0];
    expect(after).toEqual(before);
    const settingsAfter = await (
      await getSettingsRoute(makeRequest('/api/v1/settings/general', { cookie: user.cookie }))
    ).json();
    expect(settingsAfter).toEqual(settingsBefore);

    sink.clear();
    const rateEmail = 'security-rate-limit@example.test';
    await ensureRegisteredTestUser(pool, rateEmail);
    const firstSend = await sendEmailCodeRoute(
      makeRequest('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: rateEmail, purpose: 'login' },
      }),
    );
    expect(firstSend.status).toBe(204);
    expect(sink.messages).toHaveLength(1);
    const secondSend = await sendEmailCodeRoute(
      makeRequest('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: rateEmail, purpose: 'login' },
      }),
    );
    const rateError = await expectError(secondSend, 429, 'AUTH_EMAIL_RATE_LIMITED');
    expect(Number(secondSend.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(secondSend.headers.get('ratelimit-remaining')).toBe('0');
    expect(Number(rateError.details?.retry_after_seconds)).toBeGreaterThan(0);
    expect(sink.messages).toHaveLength(1);
  });

  it('denies cross-user reads, writes, batches, retrieval, runs, bindings and trash actions with no side effects', async () => {
    const owner = await login('security-owner@example.test');
    const intruder = await login('security-intruder@example.test');

    const kbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          name: 'Owner Private KB',
          description: 'owner only',
          embedding_model_id: await ensureSecurityEmbedding(owner.cookie),
        },
      }),
    );
    expect(kbResponse.status).toBe(201);
    const kb = (await kbResponse.json()) as { id: string };

    const memoryResponse = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: 'Owner private memory' },
      }),
    );
    expect(memoryResponse.status).toBe(201);
    const memory = (await memoryResponse.json()) as { id: string };

    const sessionResponse = await createChatSessionRoute(
      makeRequest('/api/v1/chat/sessions', {
        method: 'POST',
        cookie: owner.cookie,
        body: { title: 'Owner private session', kb_ids: [kb.id] },
      }),
    );
    expect(sessionResponse.status).toBe(201);
    const chatSession = (await sessionResponse.json()) as { id: string };

    const serviceResponse = await createModelServiceRoute(
      makeRequest('/api/v1/model-services', {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          provider_key: 'openai',
          display_name: 'Owner Provider',
          base_url: 'https://provider.example.test/v1',
          api_key: SYNTHETIC_MODEL_KEY,
        },
      }),
    );
    expect(serviceResponse.status).toBe(201);
    const service = (await serviceResponse.json()) as { id: string; api_key_last4: string };

    const modelResponse = await createModelRoute(
      makeRequest('/api/v1/models', {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          service_id: service.id,
          name: 'owner-chat',
          model_type: 'chat',
          capabilities: {},
        },
      }),
    );
    expect(modelResponse.status).toBe(201);
    const model = (await modelResponse.json()) as { id: string };

    const backupResponse = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie: owner.cookie,
        body: { encryption: 'none', include_trash: false },
      }),
    );
    expect(backupResponse.status).toBe(202);
    const backup = (await backupResponse.json()) as { id: string };

    const uploadedResponse = await uploadRequest({
      cookie: owner.cookie,
      kbId: kb.id,
      name: 'owner-document.txt',
      bytes: 'owner document content',
    });
    expect(uploadedResponse.status).toBe(202);
    const uploaded = (await uploadedResponse.json()) as UploadBody;
    const documentId = uploaded.jobs[0]?.document_id as string;
    expect(documentId).toBeTruthy();

    const kbBefore = await rowSnapshot('knowledge_bases', kb.id);
    const memoryBefore = await rowSnapshot('memories', memory.id);
    const sessionBefore = await rowSnapshot('chat_sessions', chatSession.id);
    const serviceBefore = await rowSnapshot('model_services', service.id);
    const documentBefore = await rowSnapshot('documents', documentId);
    const backupBefore = await rowSnapshot('backup_jobs', backup.id);
    const countsBefore = (
      await pool.query<Record<string, number>>(`
        SELECT
          (SELECT count(*)::int FROM collections) AS collections,
          (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM import_jobs) AS import_jobs,
          (SELECT count(*)::int FROM chat_runs) AS chat_runs,
          (SELECT count(*)::int FROM retrieval_logs) AS retrieval_logs,
          (SELECT count(*)::int FROM backup_jobs) AS backup_jobs
      `)
    ).rows[0];

    await expectError(
      await getKbRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await patchKbRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { name: 'Hijacked KB' },
        }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await deleteKbRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await listCollectionsRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}/collections`, {
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await createCollectionRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}/collections`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { name: 'Hijacked folder' },
        }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await searchKbRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}/search`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { query: 'owner document', search_mode: 'keyword' },
        }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await importUrlRoute(
        makeRequest(`/api/v1/knowledge-bases/${kb.id}/documents/import-url`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { urls: ['https://example.test/page'] },
        }),
        { params: Promise.resolve({ id: kb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await uploadRequest({
        cookie: intruder.cookie,
        kbId: kb.id,
        name: 'intruder.txt',
        bytes: 'intruder content',
      }),
      404,
      'KB_NOT_FOUND',
    );

    await expectError(
      await getDocumentRoute(
        makeRequest(`/api/v1/documents/${documentId}`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: documentId }) },
      ),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    await expectError(
      await patchDocumentRoute(
        makeRequest(`/api/v1/documents/${documentId}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { name: 'hijacked.txt' },
        }),
        { params: Promise.resolve({ id: documentId }) },
      ),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    await expectError(
      await deleteDocumentRoute(
        makeRequest(`/api/v1/documents/${documentId}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: documentId }) },
      ),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    await expectError(
      await batchDocumentsRoute(
        makeRequest('/api/v1/documents/batch', {
          method: 'POST',
          cookie: intruder.cookie,
          body: { ids: [documentId], action: 'delete' },
        }),
      ),
      404,
      'DOCUMENT_NOT_FOUND',
    );

    await expectError(
      await patchMemoryRoute(
        makeRequest(`/api/v1/memories/${memory.id}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { content: 'Hijacked memory' },
        }),
        { params: Promise.resolve({ id: memory.id }) },
      ),
      404,
      'MEMORY_NOT_FOUND',
    );
    await expectError(
      await deleteMemoryRoute(
        makeRequest(`/api/v1/memories/${memory.id}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: memory.id }) },
      ),
      404,
      'MEMORY_NOT_FOUND',
    );

    await expectError(
      await getChatSessionRoute(
        makeRequest(`/api/v1/chat/sessions/${chatSession.id}`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: chatSession.id }) },
      ),
      404,
      'CHAT_SESSION_NOT_FOUND',
    );
    await expectError(
      await patchChatSessionRoute(
        makeRequest(`/api/v1/chat/sessions/${chatSession.id}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { title: 'Hijacked session' },
        }),
        { params: Promise.resolve({ id: chatSession.id }) },
      ),
      404,
      'CHAT_SESSION_NOT_FOUND',
    );
    await expectError(
      await deleteChatSessionRoute(
        makeRequest(`/api/v1/chat/sessions/${chatSession.id}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: chatSession.id }) },
      ),
      404,
      'CHAT_SESSION_NOT_FOUND',
    );
    await expectError(
      await createChatRunRoute(
        makeRequest(`/api/v1/chat/sessions/${chatSession.id}/runs`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { question: 'Steal owner data' },
        }),
        { params: Promise.resolve({ id: chatSession.id }) },
      ),
      404,
      'CHAT_SESSION_NOT_FOUND',
    );

    await expectError(
      await patchModelServiceRoute(
        makeRequest(`/api/v1/model-services/${service.id}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { display_name: 'Hijacked provider' },
        }),
        { params: Promise.resolve({ id: service.id }) },
      ),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await deleteModelServiceRoute(
        makeRequest(`/api/v1/model-services/${service.id}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: service.id }) },
      ),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await testModelServiceRoute(
        makeRequest(`/api/v1/model-services/${service.id}/test`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { model_id: model.id },
        }),
        { params: Promise.resolve({ id: service.id }) },
      ),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await getBackupRoute(
        makeRequest(`/api/v1/backups/${backup.id}`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: backup.id }) },
      ),
      404,
      'BACKUP_NOT_FOUND',
    );
    await expectError(
      await downloadBackupRoute(
        makeRequest(
          `/api/v1/backups/${backup.id}/download?exp=${Math.floor(Date.now() / 1000) + 60}&sig=${'0'.repeat(64)}`,
        ),
        { params: Promise.resolve({ id: backup.id }) },
      ),
      403,
      'FORBIDDEN',
    );

    const intruderLists = await Promise.all([
      listKbsRoute(makeRequest('/api/v1/knowledge-bases', { cookie: intruder.cookie })),
      listDocumentsRoute(makeRequest('/api/v1/documents', { cookie: intruder.cookie })),
      listMemoriesRoute(makeRequest('/api/v1/memories', { cookie: intruder.cookie })),
      listChatSessionsRoute(makeRequest('/api/v1/chat/sessions', { cookie: intruder.cookie })),
      listModelServicesRoute(makeRequest('/api/v1/model-services', { cookie: intruder.cookie })),
      listBackupsRoute(makeRequest('/api/v1/backups', { cookie: intruder.cookie })),
    ]);
    const intruderBodies = await Promise.all(intruderLists.map((response) => response.text()));
    for (const body of intruderBodies) {
      expect(body).not.toContain(kb.id);
      expect(body).not.toContain(memory.id);
      expect(body).not.toContain(chatSession.id);
      expect(body).not.toContain(service.id);
      expect(body).not.toContain(backup.id);
      expect(body).not.toContain(documentId);
    }
    const kbAfter = await rowSnapshot('knowledge_bases', kb.id);
    const memoryAfter = await rowSnapshot('memories', memory.id);
    const sessionAfter = await rowSnapshot('chat_sessions', chatSession.id);
    const serviceAfter = await rowSnapshot('model_services', service.id);
    const documentAfter = await rowSnapshot('documents', documentId);
    const backupAfter = await rowSnapshot('backup_jobs', backup.id);
    const countsAfter = (
      await pool.query<Record<string, number>>(`
        SELECT
          (SELECT count(*)::int FROM collections) AS collections,
          (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM import_jobs) AS import_jobs,
          (SELECT count(*)::int FROM chat_runs) AS chat_runs,
          (SELECT count(*)::int FROM retrieval_logs) AS retrieval_logs,
          (SELECT count(*)::int FROM backup_jobs) AS backup_jobs
      `)
    ).rows[0];

    expect(kbAfter).toEqual(kbBefore);
    expect(memoryAfter).toEqual(memoryBefore);
    expect(sessionAfter).toEqual(sessionBefore);
    expect(serviceAfter).toEqual(serviceBefore);
    expect(documentAfter).toEqual(documentBefore);
    expect(backupAfter).toEqual(backupBefore);
    expect(countsAfter).toEqual(countsBefore);

    const ownerDelete = await deleteKbRoute(
      makeRequest(`/api/v1/knowledge-bases/${kb.id}`, {
        method: 'DELETE',
        cookie: owner.cookie,
      }),
      { params: Promise.resolve({ id: kb.id }) },
    );
    expect(ownerDelete.status).toBe(204);
    const deletedKbSnapshot = await rowSnapshot('knowledge_bases', kb.id);
    expect(deletedKbSnapshot.deleted_at).not.toBeNull();

    await expectError(
      await restoreTrashRoute(
        makeRequest('/api/v1/trash/restore', {
          method: 'POST',
          cookie: intruder.cookie,
          body: { resource_type: 'knowledge_base', id: kb.id },
        }),
      ),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );
    await expectError(
      await purgeTrashRoute(
        makeRequest('/api/v1/trash/purge', {
          method: 'POST',
          cookie: intruder.cookie,
          body: { resource_type: 'knowledge_base', id: kb.id },
        }),
      ),
      404,
      'TRASH_ITEM_NOT_FOUND',
    );
    expect(await rowSnapshot('knowledge_bases', kb.id)).toEqual(deletedKbSnapshot);
  });

  it('denies cross-user access to nested document, folder, chunk, model and import endpoints without side effects', async () => {
    const owner = await login('security-owner-nested@example.test');
    const intruder = await login('security-intruder-nested@example.test');

    const ownerKbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          name: 'Owner Nested KB',
          embedding_model_id: await ensureSecurityEmbedding(owner.cookie),
        },
      }),
    );
    expect(ownerKbResponse.status).toBe(201);
    const ownerKb = (await ownerKbResponse.json()) as { id: string };
    const intruderKbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie: intruder.cookie,
        body: {
          name: 'Intruder Nested KB',
          embedding_model_id: await ensureSecurityEmbedding(intruder.cookie),
        },
      }),
    );
    expect(intruderKbResponse.status).toBe(201);
    const intruderKb = (await intruderKbResponse.json()) as { id: string };

    const ownerFolderResponse = await createCollectionRoute(
      makeRequest(`/api/v1/knowledge-bases/${ownerKb.id}/collections`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { name: 'Owner Folder' },
      }),
      { params: Promise.resolve({ id: ownerKb.id }) },
    );
    expect(ownerFolderResponse.status).toBe(201);
    const ownerFolder = (await ownerFolderResponse.json()) as { id: string };
    const intruderFolderResponse = await createCollectionRoute(
      makeRequest(`/api/v1/knowledge-bases/${intruderKb.id}/collections`, {
        method: 'POST',
        cookie: intruder.cookie,
        body: { name: 'Intruder Folder' },
      }),
      { params: Promise.resolve({ id: intruderKb.id }) },
    );
    expect(intruderFolderResponse.status).toBe(201);
    const intruderFolder = (await intruderFolderResponse.json()) as { id: string };

    const uploadedResponse = await uploadRequest({
      cookie: owner.cookie,
      kbId: ownerKb.id,
      name: 'owner-nested.txt',
      bytes: 'owner nested document content',
    });
    expect(uploadedResponse.status).toBe(202);
    const uploaded = (await uploadedResponse.json()) as UploadBody;
    const documentId = uploaded.jobs[0]?.document_id as string;
    const importJobId = uploaded.jobs[0]?.id as string;
    expect(documentId).toBeTruthy();
    expect(importJobId).toBeTruthy();
    await pool.query("UPDATE documents SET status = 'indexed' WHERE id = $1", [documentId]);

    const chunkInsert = await pool.query<{ id: string }>(
      `INSERT INTO chunks
         (user_id, kb_id, document_id, chunk_index, text, content_hash, embedding,
          index_status, enabled, metadata_json, deleted_at)
       VALUES ($1, $2, $3, 0, $4, $5, NULL, 'indexed', true, '{}'::jsonb, NULL)
       RETURNING id`,
      [
        owner.user.id,
        ownerKb.id,
        documentId,
        'owner nested private chunk',
        createHash('sha256').update('owner nested private chunk').digest('hex'),
      ],
    );
    const chunkId = chunkInsert.rows[0]?.id as string;
    expect(chunkId).toBeTruthy();

    const serviceResponse = await createModelServiceRoute(
      makeRequest('/api/v1/model-services', {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          provider_key: 'openai',
          display_name: 'Owner Nested Provider',
          base_url: 'https://provider.example.test/v1',
          api_key: SYNTHETIC_MODEL_KEY,
        },
      }),
    );
    expect(serviceResponse.status).toBe(201);
    const service = (await serviceResponse.json()) as { id: string };
    const modelResponse = await createModelRoute(
      makeRequest('/api/v1/models', {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          service_id: service.id,
          name: 'owner-nested-chat',
          model_type: 'chat',
          capabilities: {},
        },
      }),
    );
    expect(modelResponse.status).toBe(201);
    const model = (await modelResponse.json()) as { id: string };

    const exportResponse = await exportDocumentChunksRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks/export`, { cookie: owner.cookie }),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get('content-type')).toContain('spreadsheetml');
    expect(exportResponse.headers.get('cache-control')).toBe('no-store');
    expect(exportResponse.headers.get('content-disposition')).toContain('attachment');
    const exportedBytes = Buffer.from(await exportResponse.arrayBuffer());
    expect(exportedBytes.subarray(0, 2).toString('utf8')).toBe('PK');

    const memorySettingsBefore = await (
      await getMemorySettingsRoute(makeRequest('/api/v1/memory-settings', { cookie: owner.cookie }))
    ).json();

    for (const call of [
      () =>
        listKbDocumentsRoute(makeRequest(`/api/v1/knowledge-bases/${ownerKb.id}/documents`), {
          params: Promise.resolve({ id: ownerKb.id }),
        }),
      () =>
        listDocumentChunksRoute(makeRequest(`/api/v1/documents/${documentId}/chunks`), {
          params: Promise.resolve({ id: documentId }),
        }),
      () =>
        exportDocumentChunksRoute(makeRequest(`/api/v1/documents/${documentId}/chunks/export`), {
          params: Promise.resolve({ id: documentId }),
        }),
      () =>
        getModelReferencesRoute(makeRequest(`/api/v1/models/${model.id}/references`), {
          params: Promise.resolve({ id: model.id }),
        }),
      () =>
        getImportJobRoute(makeRequest(`/api/v1/import-jobs/${importJobId}`), {
          params: Promise.resolve({ id: importJobId }),
        }),
      () => getMemorySettingsRoute(makeRequest('/api/v1/memory-settings')),
    ]) {
      await expectError(await call(), 401, 'UNAUTHENTICATED');
    }

    const documentBefore = await rowSnapshot('documents', documentId);
    const chunkBefore = await rowSnapshot('chunks', chunkId);
    const folderBefore = await rowSnapshot('collections', ownerFolder.id);
    const modelBefore = await rowSnapshot('models', model.id);
    const serviceBefore = await rowSnapshot('model_services', service.id);
    const countsBefore = (
      await pool.query<Record<string, number>>(`
        SELECT
          (SELECT count(*)::int FROM collections) AS collections,
          (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM import_jobs) AS import_jobs,
          (SELECT count(*)::int FROM chunks) AS chunks,
          (SELECT count(*)::int FROM models) AS models,
          (SELECT count(*)::int FROM model_services) AS model_services
      `)
    ).rows[0];

    await expectError(
      await listKbDocumentsRoute(
        makeRequest(`/api/v1/knowledge-bases/${ownerKb.id}/documents`, {
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: ownerKb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await createCustomTextRoute(
        makeRequest(`/api/v1/knowledge-bases/${ownerKb.id}/documents/custom-text`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { name: 'intruder.txt', text: 'intruder text content' },
        }),
        { params: Promise.resolve({ id: ownerKb.id }) },
      ),
      404,
      'KB_NOT_FOUND',
    );
    await expectError(
      await listDocumentChunksRoute(
        makeRequest(`/api/v1/documents/${documentId}/chunks`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: documentId }) },
      ),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    const intruderExport = await exportDocumentChunksRoute(
      makeRequest(`/api/v1/documents/${documentId}/chunks/export`, { cookie: intruder.cookie }),
      { params: Promise.resolve({ id: documentId }) },
    );
    await expectError(intruderExport, 404, 'DOCUMENT_NOT_FOUND');
    expect(intruderExport.headers.get('content-type')).toContain('application/json');
    await expectError(
      await reindexDocumentRoute(
        makeRequest(`/api/v1/documents/${documentId}/reindex`, {
          method: 'POST',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: documentId }) },
      ),
      404,
      'DOCUMENT_NOT_FOUND',
    );
    await expectError(
      await patchDocumentRoute(
        makeRequest(`/api/v1/documents/${documentId}`, {
          method: 'PATCH',
          cookie: owner.cookie,
          body: { collection_id: intruderFolder.id },
        }),
        { params: Promise.resolve({ id: documentId }) },
      ),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await patchChunkRoute(
        makeRequest(`/api/v1/chunks/${chunkId}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { text: 'hijacked chunk text' },
        }),
        { params: Promise.resolve({ id: chunkId }) },
      ),
      404,
      'CHUNK_NOT_FOUND',
    );
    await expectError(
      await patchCollectionRoute(
        makeRequest(`/api/v1/collections/${ownerFolder.id}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { name: 'Hijacked Folder' },
        }),
        { params: Promise.resolve({ id: ownerFolder.id }) },
      ),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await deleteCollectionRoute(
        makeRequest(`/api/v1/collections/${ownerFolder.id}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: ownerFolder.id }) },
      ),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await createCollectionRoute(
        makeRequest(`/api/v1/knowledge-bases/${intruderKb.id}/collections`, {
          method: 'POST',
          cookie: intruder.cookie,
          body: { name: 'Cross Parent', parent_id: ownerFolder.id },
        }),
        { params: Promise.resolve({ id: intruderKb.id }) },
      ),
      404,
      'COLLECTION_NOT_FOUND',
    );
    await expectError(
      await patchModelRoute(
        makeRequest(`/api/v1/models/${model.id}`, {
          method: 'PATCH',
          cookie: intruder.cookie,
          body: { name: 'hijacked-model' },
        }),
        { params: Promise.resolve({ id: model.id }) },
      ),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(
      await deleteModelRoute(
        makeRequest(`/api/v1/models/${model.id}`, {
          method: 'DELETE',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: model.id }) },
      ),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(
      await getModelReferencesRoute(
        makeRequest(`/api/v1/models/${model.id}/references`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: model.id }) },
      ),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(
      await getModelServiceReferencesRoute(
        makeRequest(`/api/v1/model-services/${service.id}/references`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: service.id }) },
      ),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await createModelRoute(
        makeRequest('/api/v1/models', {
          method: 'POST',
          cookie: intruder.cookie,
          body: {
            service_id: service.id,
            name: 'cross-service-model',
            model_type: 'chat',
            capabilities: {},
          },
        }),
      ),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await getImportJobRoute(
        makeRequest(`/api/v1/import-jobs/${importJobId}`, { cookie: intruder.cookie }),
        { params: Promise.resolve({ id: importJobId }) },
      ),
      404,
      'RESOURCE_NOT_FOUND',
    );
    await expectError(
      await cancelImportJobRoute(
        makeRequest(`/api/v1/import-jobs/${importJobId}/cancel`, {
          method: 'POST',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: importJobId }) },
      ),
      404,
      'RESOURCE_NOT_FOUND',
    );
    await expectError(
      await retryImportJobRoute(
        makeRequest(`/api/v1/import-jobs/${importJobId}/retry`, {
          method: 'POST',
          cookie: intruder.cookie,
        }),
        { params: Promise.resolve({ id: importJobId }) },
      ),
      404,
      'RESOURCE_NOT_FOUND',
    );

    await expectError(
      await listKbsRoute(
        makeRequest('/api/v1/knowledge-bases?sort=name%3BDROP%20TABLE%20users', {
          cookie: owner.cookie,
        }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await listKbDocumentsRoute(
        makeRequest(
          `/api/v1/knowledge-bases/${ownerKb.id}/documents?sort=updated_desc%2C(select%201)`,
          { cookie: owner.cookie },
        ),
        { params: Promise.resolve({ id: ownerKb.id }) },
      ),
      400,
      'VALIDATION_FAILED',
    );
    await expectError(
      await listDocumentsRoute(
        makeRequest('/api/v1/documents?page_size=100000', { cookie: owner.cookie }),
      ),
      400,
      'VALIDATION_FAILED',
    );

    const intruderMemoryPatch = await patchMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', {
        method: 'PATCH',
        cookie: intruder.cookie,
        body: { enabled: false },
      }),
    );
    expect(intruderMemoryPatch.status).toBe(200);
    expect(
      await (
        await getMemorySettingsRoute(
          makeRequest('/api/v1/memory-settings', { cookie: owner.cookie }),
        )
      ).json(),
    ).toEqual(memorySettingsBefore);

    expect(await rowSnapshot('documents', documentId)).toEqual(documentBefore);
    expect(await rowSnapshot('chunks', chunkId)).toEqual(chunkBefore);
    expect(await rowSnapshot('collections', ownerFolder.id)).toEqual(folderBefore);
    expect(await rowSnapshot('models', model.id)).toEqual(modelBefore);
    expect(await rowSnapshot('model_services', service.id)).toEqual(serviceBefore);
    const countsAfter = (
      await pool.query<Record<string, number>>(`
        SELECT
          (SELECT count(*)::int FROM collections) AS collections,
          (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM import_jobs) AS import_jobs,
          (SELECT count(*)::int FROM chunks) AS chunks,
          (SELECT count(*)::int FROM models) AS models,
          (SELECT count(*)::int FROM model_services) AS model_services
      `)
    ).rows[0];
    expect(countsAfter).toEqual(countsBefore);
  });

  it('blocks stored XSS URLs, SSRF targets, malicious uploads and memory quota overruns', async () => {
    process.env.ADMIN_EMAILS = ADMIN_EMAIL;
    resetServerConfigCacheForTests();
    const admin = await login(ADMIN_EMAIL);
    expect(admin.user.role).toBe('admin');
    const initialConfig = (await (
      await publicSiteConfigRoute(makeRequest('/api/v1/site-config', { origin: null }))
    ).json()) as Record<string, unknown>;
    const auditCountBefore = (
      await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM audit_logs')
    ).rows[0]?.count;
    await expectError(
      await adminSiteConfigRoute(
        makeRequest('/api/v1/admin/site-config', {
          method: 'PATCH',
          cookie: admin.cookie,
          origin: null,
          body: { site_name: 'Cross-site Hijack' },
        }),
      ),
      403,
      'FORBIDDEN',
    );

    for (const patch of [
      { logo_url: 'javascript:alert(1)' },
      { favicon_url: 'data:image/svg+xml,<svg onload=alert(1)>' },
      { privacy_policy_url: 'http://insecure.example.test/privacy' },
      { terms_url: '#/../settings' },
      { logo_url: '/assets/../config/.env.local' },
      { announcement: 'x'.repeat(501) },
    ]) {
      await expectError(
        await adminSiteConfigRoute(
          makeRequest('/api/v1/admin/site-config', {
            method: 'PATCH',
            cookie: admin.cookie,
            body: patch,
          }),
        ),
        400,
        'SITE_CONFIG_INVALID',
      );
    }
    expect(
      await (
        await publicSiteConfigRoute(makeRequest('/api/v1/site-config', { origin: null }))
      ).json(),
    ).toEqual(initialConfig);
    const auditCountAfter = (
      await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM audit_logs')
    ).rows[0]?.count;
    expect(auditCountAfter).toBe(auditCountBefore);

    const xssPayload = '<img src=x onerror=alert(1)>';
    const savedAnnouncement = await adminSiteConfigRoute(
      makeRequest('/api/v1/admin/site-config', {
        method: 'PATCH',
        cookie: admin.cookie,
        body: { announcement: xssPayload },
      }),
    );
    expect(savedAnnouncement.status).toBe(200);
    const publicConfigResponse = await publicSiteConfigRoute(
      makeRequest('/api/v1/site-config', { origin: null }),
    );
    expect(publicConfigResponse.headers.get('content-type')).toContain('application/json');
    const publicConfig = (await publicConfigResponse.json()) as { announcement: string };
    expect(publicConfig.announcement).toBe(xssPayload);

    const user = await login('security-input@example.test');
    await expectError(
      await adminSiteConfigRoute(
        makeRequest('/api/v1/admin/site-config', {
          method: 'PATCH',
          cookie: user.cookie,
          body: { site_name: 'Normal User Hijack' },
        }),
      ),
      403,
      'FORBIDDEN',
    );
    const kbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie: user.cookie,
        body: {
          name: 'Input Security KB',
          embedding_model_id: await ensureSecurityEmbedding(user.cookie),
        },
      }),
    );
    const kb = (await kbResponse.json()) as { id: string };

    const forbiddenUrls = [
      'http://127.0.0.1/private',
      'http://[::1]/admin',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost/secret',
      'file:///etc/passwd',
      'https://user:pass@example.com/path',
    ];
    for (const url of forbiddenUrls) {
      await expectError(
        await importUrlRoute(
          makeRequest(`/api/v1/knowledge-bases/${kb.id}/documents/import-url`, {
            method: 'POST',
            cookie: user.cookie,
            body: { urls: [url] },
          }),
          { params: Promise.resolve({ id: kb.id }) },
        ),
        400,
        'URL_FORBIDDEN',
      );
    }

    const filesBeforeInvalidUploads = new Set(await listFiles(STORAGE_ROOT));
    await expectError(
      await uploadRequest({
        cookie: user.cookie,
        kbId: kb.id,
        name: 'malware.exe',
        bytes: 'MZ synthetic executable',
      }),
      415,
      'DOCUMENT_TYPE_UNSUPPORTED',
    );
    await expectError(
      await uploadRequest({
        cookie: user.cookie,
        kbId: kb.id,
        name: 'forged.png',
        bytes: 'not a real png image',
      }),
      415,
      'DOCUMENT_TYPE_UNSUPPORTED',
    );
    await expectError(
      await uploadRequest({
        cookie: user.cookie,
        kbId: kb.id,
        name: 'oversized.txt',
        bytes: Buffer.alloc(1024 * 1024 + 1, 0x61),
      }),
      413,
      'DOCUMENT_TOO_LARGE',
    );
    const invalidCounts = (
      await pool.query<{ documents: number; jobs: number }>(
        `SELECT
          (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM import_jobs) AS jobs`,
      )
    ).rows[0];
    expect(invalidCounts).toEqual({ documents: 0, jobs: 0 });
    expect(new Set(await listFiles(STORAGE_ROOT))).toEqual(filesBeforeInvalidUploads);

    const traversalUpload = await uploadRequest({
      cookie: user.cookie,
      kbId: kb.id,
      name: '../../escape.txt',
      bytes: 'safe document content',
    });
    expect(traversalUpload.status).toBe(202);
    const traversalBody = (await traversalUpload.json()) as UploadBody;
    const documentId = traversalBody.jobs[0]?.document_id as string;
    const storedDocument = await pool.query<{ name: string; oss_key: string }>(
      'SELECT name, oss_key FROM documents WHERE id = $1',
      [documentId],
    );
    expect(storedDocument.rows[0]?.name).toBe('escape.txt');
    expect(storedDocument.rows[0]?.oss_key).toMatch(
      new RegExp(`^ragbase/users/${user.user.id}/documents/[0-9a-f-]{36}\\.txt$`),
    );
    expect(storedDocument.rows[0]?.oss_key).not.toContain('..');
    const storedPath = resolve(STORAGE_ROOT, storedDocument.rows[0]?.oss_key as string);
    expect(storedPath.startsWith(`${STORAGE_ROOT}/`)).toBe(true);
    expect(await listFiles(STORAGE_ROOT)).toContain(storedDocument.rows[0]?.oss_key as string);

    process.env.QUOTA_MAX_MEMORIES = '1';
    resetServerConfigCacheForTests();
    const memoryResponse = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: user.cookie,
        body: { content: '<script>alert(1)</script>' },
      }),
    );
    expect(memoryResponse.status).toBe(201);
    const memoryBody = (await memoryResponse.json()) as { content: string };
    expect(memoryBody.content).toBe('<script>alert(1)</script>');
    await expectError(
      await createMemoryRoute(
        makeRequest('/api/v1/memories', {
          method: 'POST',
          cookie: user.cookie,
          body: { content: 'Second memory exceeds quota' },
        }),
      ),
      409,
      'MEMORY_LIMIT_EXCEEDED',
    );
    const memoryCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM memories',
    );
    expect(memoryCount.rows[0]?.count).toBe(1);
  });

  it('keeps verification codes, session cookies and model keys out of logs, responses and backups', async () => {
    const email = 'security-secrets@example.test';
    await ensureRegisteredTestUser(pool, email);
    await flushRedis();
    sink.clear();
    const send = await sendEmailCodeRoute(
      makeRequest('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email, purpose: 'login' },
      }),
    );
    expect(send.status).toBe(204);
    const code = sink.lastCode();
    const verificationRows = await pool.query<{ value: string }>('SELECT value FROM verifications');
    expect(verificationRows.rows[0]?.value).not.toContain(code);
    const verify = await verifyEmailCodeRoute(
      makeRequest('/api/v1/auth/verify', {
        method: 'POST',
        body: { email, code },
      }),
    );
    expect(verify.status).toBe(200);
    const rawSessionCookie = verify.headers
      .getSetCookie()
      .find((item) => item.startsWith('session='));
    expect(rawSessionCookie).toMatch(/HttpOnly/i);
    expect(rawSessionCookie).toMatch(/Secure/i);
    expect(rawSessionCookie).toMatch(/SameSite=Lax/i);
    expect(rawSessionCookie).toMatch(/Path=\//i);
    const cookiePair = sessionCookiePair(verify);
    const sessionToken = cookiePair.split('=').slice(1).join('=');
    const cookie = cookiePair;
    expect(logLines.join('\n')).not.toContain(code);
    expect(logLines.join('\n')).not.toContain(sessionToken);

    const serviceResponse = await createModelServiceRoute(
      makeRequest('/api/v1/model-services', {
        method: 'POST',
        cookie,
        body: {
          provider_key: 'openai',
          display_name: 'Secret Provider',
          base_url: 'https://provider.example.test/v1',
          api_key: SYNTHETIC_MODEL_KEY,
        },
      }),
    );
    expect(serviceResponse.status).toBe(201);
    const serviceBodyText = await serviceResponse.text();
    expect(serviceBodyText).not.toContain(SYNTHETIC_MODEL_KEY);
    const serviceBody = JSON.parse(serviceBodyText) as { id: string; api_key_last4: string };
    expect(serviceBody.api_key_last4).toBe(SYNTHETIC_MODEL_KEY.slice(-4));
    const serviceRows = await pool.query<{ api_key_ciphertext: string }>(
      'SELECT api_key_ciphertext FROM model_services WHERE id = $1',
      [serviceBody.id],
    );
    expect(serviceRows.rows[0]?.api_key_ciphertext).not.toContain(SYNTHETIC_MODEL_KEY);
    expect(logLines.join('\n')).not.toContain(SYNTHETIC_MODEL_KEY);
    expect(logLines.join('\n')).not.toContain('test-smtp-password');

    const kbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie,
        body: {
          name: 'Backup Security KB',
          embedding_model_id: await ensureSecurityEmbedding(cookie),
        },
      }),
    );
    expect(kbResponse.status).toBe(201);
    const kb = (await kbResponse.json()) as { id: string };
    expect(kb.id).toMatch(/^[0-9a-f-]{36}$/);
    const memoryResponse = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie,
        body: { content: 'Synthetic backup memory content' },
      }),
    );
    expect(memoryResponse.status).toBe(201);

    const backupCreate = await createBackupRoute(
      makeRequest('/api/v1/backups', {
        method: 'POST',
        cookie,
        body: { encryption: 'none', include_trash: false },
      }),
    );
    expect(backupCreate.status).toBe(202);
    const backupJob = (await backupCreate.json()) as { id: string };
    expect(await processBackupJob({ jobId: backupJob.id })).toEqual({ status: 'succeeded' });
    const jobResponse = await getBackupRoute(
      makeRequest(`/api/v1/backups/${backupJob.id}`, { cookie }),
      { params: Promise.resolve({ id: backupJob.id }) },
    );
    expect(jobResponse.status).toBe(200);
    const jobBody = (await jobResponse.json()) as { download_url: string | null };
    expect(jobBody.download_url).toBeTruthy();
    const downloadUrl = new URL(jobBody.download_url as string);
    const signature = downloadUrl.searchParams.get('sig') as string;
    const download = await downloadBackupRoute(new Request(downloadUrl, { method: 'GET' }), {
      params: Promise.resolve({ id: backupJob.id }),
    });
    expect(download.status).toBe(200);
    expect(download.headers.get('cache-control')).toBe('private, no-store');
    expect(download.headers.get('content-disposition')).toContain('attachment');
    const backupText = await download.text();
    expect(backupText).not.toContain(SYNTHETIC_MODEL_KEY);
    expect(backupText).not.toContain(code);
    expect(backupText).not.toContain(sessionToken);
    expect(backupText).not.toContain('api_key_ciphertext');
    expect(backupText).not.toContain('password_ciphertext');
    const backupPayload = JSON.parse(backupText) as {
      format?: string;
      version?: number;
      include_trash?: boolean;
      data?: Record<string, unknown>;
    };
    expect(backupPayload.format).toBe('ragbase-backup');
    expect(backupPayload.version).toBe(2);
    expect(backupPayload.include_trash).toBe(false);
    expect(backupPayload.data?.user_settings).toBeTruthy();
    expect(backupPayload.data?.trash).toBeNull();
    expect(backupPayload.data?.knowledge_bases).toBeUndefined();
    expect(backupPayload.data?.memories).toBeUndefined();
    expect(backupPayload.data?.model_services).toBeUndefined();
    expect(backupPayload.data?.model_bindings).toBeUndefined();
    expect(backupPayload.data?.verifications).toBeUndefined();

    const tampered = new URL(downloadUrl);
    const first = signature[0] === '0' ? '1' : '0';
    tampered.searchParams.set('sig', `${first}${signature.slice(1)}`);
    await expectError(
      await downloadBackupRoute(new Request(tampered, { method: 'GET' }), {
        params: Promise.resolve({ id: backupJob.id }),
      }),
      403,
      'FORBIDDEN',
    );
    const expired = new URL(downloadUrl);
    expired.searchParams.set('sig', '0'.repeat(64));
    await expectError(
      await downloadBackupRoute(new Request(expired, { method: 'GET' }), {
        params: Promise.resolve({ id: backupJob.id }),
      }),
      403,
      'FORBIDDEN',
    );

    const logText = logLines.join('\n');
    expect(logText).not.toContain(signature);
    expect(logText).not.toContain(SYNTHETIC_MODEL_KEY);
    expect(logText).not.toContain(code);
    expect(logText).not.toContain(sessionToken);
    expect(logText).not.toContain('Synthetic backup memory content');
  });

  it('rejects invalid backups before touching data and rolls back a failed import transaction', async () => {
    const user = await login('security-backup-rollback@example.test');
    const kbResponse = await createKbRoute(
      makeRequest('/api/v1/knowledge-bases', {
        method: 'POST',
        cookie: user.cookie,
        body: {
          name: 'Existing Rollback KB',
          description: 'keep me',
          embedding_model_id: await ensureSecurityEmbedding(user.cookie),
        },
      }),
    );
    const kb = (await kbResponse.json()) as { id: string };
    const memoryResponse = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: user.cookie,
        body: { content: 'Existing rollback memory' },
      }),
    );
    expect(memoryResponse.status).toBe(201);
    const kbBefore = await rowSnapshot('knowledge_bases', kb.id);
    const beforeCounts = (
      await pool.query<Record<string, number>>(`
        SELECT
          (SELECT count(*)::int FROM knowledge_bases) AS knowledge_bases,
          (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM chat_sessions) AS chat_sessions,
          (SELECT count(*)::int FROM memories) AS memories
      `)
    ).rows[0];

    const beforeSettings = (
      await pool.query<{ theme: string; font_size: number }>(
        'SELECT theme, font_size FROM user_settings WHERE user_id = $1',
        [user.user.id],
      )
    ).rows[0];
    const duplicateBackup = {
      format: 'ragbase-backup',
      version: 2,
      exported_at: '2026-12-22T12:00:00.000Z',
      include_trash: true,
      data: {
        user_settings: {
          theme: 'dark',
          font_size: 20,
          send_mode: 'enter',
          accent: 'teal',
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
              name: 'Dangling Rollback Doc',
              doc_type: 'document',
              format: 'txt',
              mime_type: null,
              size_bytes: 1,
              source: 'custom_text',
              source_ref: null,
              raw_text: 'rollback',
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

    await expectError(
      await importBackupRequest({
        cookie: user.cookie,
        origin: 'https://evil.example',
        bytes: JSON.stringify(duplicateBackup),
      }),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await importBackupRequest({
        cookie: user.cookie,
        bytes: '{not-valid-json',
        fileName: 'corrupt.json',
      }),
      422,
      'BACKUP_INVALID_FILE',
    );
    expect(
      (
        await pool.query<Record<string, number>>(`
          SELECT
            (SELECT count(*)::int FROM knowledge_bases) AS knowledge_bases,
            (SELECT count(*)::int FROM documents) AS documents,
            (SELECT count(*)::int FROM chat_sessions) AS chat_sessions,
            (SELECT count(*)::int FROM memories) AS memories
        `)
      ).rows[0],
    ).toEqual(beforeCounts);

    const importResponse = await importBackupRequest({
      cookie: user.cookie,
      bytes: JSON.stringify(duplicateBackup),
    });
    expect(importResponse.status).toBe(202);
    const importJob = (await importResponse.json()) as { id: string };
    const processed = await processBackupJob({ jobId: importJob.id });
    expect(processed).toEqual({ status: 'failed', errorCode: 'BACKUP_IMPORT_FAILED' });
    const failedJob = await rowSnapshot('backup_jobs', importJob.id);
    expect(failedJob.status).toBe('failed');
    expect(failedJob.error_code).toBe('BACKUP_IMPORT_FAILED');
    expect(await rowSnapshot('knowledge_bases', kb.id)).toEqual(kbBefore);
    const afterSettings = (
      await pool.query<{ theme: string; font_size: number }>(
        'SELECT theme, font_size FROM user_settings WHERE user_id = $1',
        [user.user.id],
      )
    ).rows[0];
    expect(afterSettings).toEqual(beforeSettings);
    expect(
      (
        await pool.query<Record<string, number>>(`
          SELECT
            (SELECT count(*)::int FROM knowledge_bases) AS knowledge_bases,
            (SELECT count(*)::int FROM documents) AS documents,
            (SELECT count(*)::int FROM chat_sessions) AS chat_sessions,
            (SELECT count(*)::int FROM memories) AS memories
        `)
      ).rows[0],
    ).toEqual(beforeCounts);
  });
});
