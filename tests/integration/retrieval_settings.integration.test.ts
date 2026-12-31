import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import {
  GET as getRetrievalRoute,
  PATCH as patchRetrievalRoute,
} from '@/app/api/v1/settings/retrieval/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import {
  DELETE as deleteServiceRoute,
  PATCH as patchServiceRoute,
} from '@/app/api/v1/model-services/[id]/route';
import { GET as getServiceReferencesRoute } from '@/app/api/v1/model-services/[id]/references/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import {
  DELETE as deleteModelRoute,
  PATCH as patchModelRoute,
} from '@/app/api/v1/models/[id]/route';
import { GET as getModelReferencesRoute } from '@/app/api/v1/models/[id]/references/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { resetLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.86';
const MASTER_KEY = Buffer.alloc(32, 9).toString('base64');

const AI_PRESET_ENV_KEYS = [
  'AI_PRIMARY_PROVIDER',
  'AI_PRIMARY_BASE_URL',
  'AI_PRIMARY_CHAT_MODEL',
  'AI_PRIMARY_API_KEY',
  'AI_EMBEDDING_PROVIDER',
  'AI_EMBEDDING_BASE_URL',
  'AI_EMBEDDING_MODEL',
  'AI_EMBEDDING_API_KEY',
  'AI_FALLBACK_PROVIDER',
  'AI_FALLBACK_BASE_URL',
  'AI_FALLBACK_CHAT_MODEL',
  'AI_FALLBACK_API_KEY',
] as const;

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

interface ServiceBody {
  id: string;
}

interface ModelBody {
  id: string;
}

const DEFAULT_RETRIEVAL = {
  searchMode: 'mixed',
  embeddingWeight: 0.65,
  usingReRank: false,
  rerankModelId: null,
  rerankWeight: 1,
  rerankCandidateNum: 20,
  similarity: 0.35,
  limit: 5000,
  usingExtensionQuery: true,
  extensionModelId: null,
  extensionBg: '',
};

function clearAiPresetEnv(): void {
  for (const key of AI_PRESET_ENV_KEYS) {
    delete process.env[key];
  }
  process.env.AI_FALLBACK_ENABLED = 'false';
  process.env.AI_EMBEDDING_DIMENSION = '2048';
}

function resetRagDefaults(): void {
  process.env.RAG_TOP_K = '5';
  process.env.RAG_SIMILARITY_THRESHOLD = '0.35';
  process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.35';
  process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.65';
  process.env.RAG_RERANK_ENABLED = 'false';
  process.env.RAG_RERANK_CANDIDATE_LIMIT = '20';
  process.env.RAG_QUERY_REWRITE_ENABLED = 'true';
  resetServerConfigCacheForTests();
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

function getRetrieval(cookie?: string): Promise<Response> {
  return getRetrievalRoute(makeRequest('/api/v1/settings/retrieval', { cookie }));
}

function patchRetrieval(
  cookie: string | undefined,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return patchRetrievalRoute(
    makeRequest('/api/v1/settings/retrieval', {
      method: 'PATCH',
      cookie,
      body,
      origin: options.origin,
    }),
  );
}

function createService(cookie: string, body: Record<string, unknown>): Promise<Response> {
  return createServiceRoute(
    makeRequest('/api/v1/model-services', { method: 'POST', cookie, body }),
  );
}

function patchService(cookie: string, id: string, body: unknown): Promise<Response> {
  return patchServiceRoute(
    makeRequest(`/api/v1/model-services/${id}`, { method: 'PATCH', cookie, body }),
    { params: Promise.resolve({ id }) },
  );
}

function deleteService(cookie: string, id: string): Promise<Response> {
  return deleteServiceRoute(
    makeRequest(`/api/v1/model-services/${id}`, { method: 'DELETE', cookie }),
    { params: Promise.resolve({ id }) },
  );
}

function createModel(cookie: string, body: Record<string, unknown>): Promise<Response> {
  return createModelRoute(makeRequest('/api/v1/models', { method: 'POST', cookie, body }));
}

function patchModel(cookie: string, id: string, body: unknown): Promise<Response> {
  return patchModelRoute(makeRequest(`/api/v1/models/${id}`, { method: 'PATCH', cookie, body }), {
    params: Promise.resolve({ id }),
  });
}

function deleteModel(cookie: string, id: string): Promise<Response> {
  return deleteModelRoute(makeRequest(`/api/v1/models/${id}`, { method: 'DELETE', cookie }), {
    params: Promise.resolve({ id }),
  });
}

function getModelReferences(cookie: string, id: string): Promise<Response> {
  return getModelReferencesRoute(makeRequest(`/api/v1/models/${id}/references`, { cookie }), {
    params: Promise.resolve({ id }),
  });
}

function getServiceReferences(cookie: string, id: string): Promise<Response> {
  return getServiceReferencesRoute(
    makeRequest(`/api/v1/model-services/${id}/references`, { cookie }),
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

async function createServiceOk(
  cookie: string,
  body: Record<string, unknown>,
): Promise<ServiceBody> {
  const response = await createService(cookie, body);
  expect(response.status).toBe(201);
  return (await response.json()) as ServiceBody;
}

async function createModelOk(cookie: string, body: Record<string, unknown>): Promise<ModelBody> {
  const response = await createModel(cookie, body);
  expect(response.status).toBe(201);
  return (await response.json()) as ModelBody;
}

async function setupModels(cookie: string): Promise<{
  chatService: ServiceBody;
  rerankService: ServiceBody;
  chatModel: ModelBody;
  rerankModel: ModelBody;
}> {
  const chatService = await createServiceOk(cookie, {
    provider_key: 'amd',
    display_name: 'Chat Provider',
    base_url: 'https://retrieval-chat.example.test/v1',
    api_key: 'synthetic_retrieval_chat_key_1234',
  });
  const rerankService = await createServiceOk(cookie, {
    provider_key: 'jina',
    display_name: 'Rerank Provider',
    base_url: 'https://retrieval-rerank.example.test/v1',
    api_key: 'synthetic_retrieval_rerank_key_1234',
  });
  const chatModel = await createModelOk(cookie, {
    service_id: chatService.id,
    name: 'retrieval-chat',
    model_type: 'chat',
  });
  const rerankModel = await createModelOk(cookie, {
    service_id: rerankService.id,
    name: 'retrieval-rerank',
    model_type: 'rerank',
  });
  return { chatService, rerankService, chatModel, rerankModel };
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
  process.env.APP_NAME = 'RagBase 检索配置测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = MASTER_KEY;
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
  clearAiPresetEnv();
  resetRagDefaults();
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
  resetLoggerForTests();
  resetServerConfigCacheForTests();
});

beforeEach(async () => {
  await resetTestDatabase(pool);
  clearAiPresetEnv();
  resetLoggerForTests();
  resetRagDefaults();
  await flushRedis();
  sink.clear();
});

describe('application-level retrieval settings API', () => {
  it('requires auth and returns config.rag-backed defaults without creating a row', async () => {
    await expectError(await getRetrieval(), 401, 'UNAUTHENTICATED');
    await expectError(await patchRetrieval(undefined, { limit: 5000 }), 401, 'UNAUTHENTICATED');

    const user = await login('retrieval-defaults@example.test');
    const response = await getRetrieval(user.cookie);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(DEFAULT_RETRIEVAL);
    const countRow = await pool.query('SELECT count(*)::int AS count FROM user_retrieval_settings');
    expect(countRow.rows[0]?.count).toBe(0);

    process.env.RAG_SIMILARITY_THRESHOLD = '0.55';
    process.env.RAG_RERANK_ENABLED = 'true';
    process.env.RAG_RERANK_CANDIDATE_LIMIT = '35';
    process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.5';
    process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.5';
    process.env.RAG_QUERY_REWRITE_ENABLED = 'false';
    resetServerConfigCacheForTests();
    const overridden = await getRetrieval(user.cookie);
    expect(overridden.status).toBe(200);
    expect(await overridden.json()).toMatchObject({
      embeddingWeight: 0.5,
      usingReRank: true,
      rerankCandidateNum: 35,
      similarity: 0.55,
      usingExtensionQuery: false,
    });
  });

  it('validates PATCH strictly and atomically persists all 11 fields', async () => {
    const user = await login('retrieval-patch@example.test');
    const { chatModel, rerankModel } = await setupModels(user.cookie);

    await expectError(
      await patchRetrieval(user.cookie, { limit: 5000 }, { origin: null }),
      403,
      'FORBIDDEN',
    );
    for (const body of [
      {},
      { searchMode: 'mixed', extra: 1 },
      { embeddingWeight: 0.95 },
      { limit: 99 },
      { rerankCandidateNum: 101 },
      { extensionBg: '字'.repeat(2001) },
    ]) {
      await expectError(await patchRetrieval(user.cookie, body), 400, 'VALIDATION_FAILED');
    }
    await expectError(
      await patchRetrieval(user.cookie, { rerankModelId: randomUUID() }),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(
      await patchRetrieval(user.cookie, { rerankModelId: chatModel.id }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchRetrieval(user.cookie, { extensionModelId: rerankModel.id }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    expect((await getRetrieval(user.cookie)).status).toBe(200);
    expect(await (await getRetrieval(user.cookie)).json()).toEqual(DEFAULT_RETRIEVAL);

    const fullPatch = {
      searchMode: 'embedding',
      embeddingWeight: 0.4,
      usingReRank: true,
      rerankModelId: rerankModel.id,
      rerankWeight: 0.5,
      rerankCandidateNum: 60,
      similarity: 0.7,
      limit: 3000,
      usingExtensionQuery: true,
      extensionModelId: chatModel.id,
      extensionBg: '  财务制度背景  ',
    };
    const updated = await patchRetrieval(user.cookie, fullPatch);
    expect(updated.status).toBe(200);
    const expected = { ...fullPatch, extensionBg: '财务制度背景' };
    expect(await updated.json()).toEqual(expected);
    const row = await pool.query(
      `SELECT search_mode, embedding_weight, using_rerank, rerank_model_id, rerank_weight,
              rerank_candidate_num, similarity, limit_tokens, using_extension_query,
              extension_model_id, extension_bg
       FROM user_retrieval_settings WHERE user_id = $1`,
      [user.user.id],
    );
    expect(row.rows[0]).toEqual({
      search_mode: 'embedding',
      embedding_weight: 0.4,
      using_rerank: true,
      rerank_model_id: rerankModel.id,
      rerank_weight: 0.5,
      rerank_candidate_num: 60,
      similarity: 0.7,
      limit_tokens: 3000,
      using_extension_query: true,
      extension_model_id: chatModel.id,
      extension_bg: '财务制度背景',
    });

    const partial = await patchRetrieval(user.cookie, { limit: 8000 });
    expect(partial.status).toBe(200);
    expect(await partial.json()).toEqual({ ...expected, limit: 8000 });

    await expectError(
      await patchRetrieval(user.cookie, { limit: 9000, rerankModelId: randomUUID() }),
      404,
      'MODEL_NOT_FOUND',
    );
    expect(await (await getRetrieval(user.cookie)).json()).toMatchObject({ limit: 8000 });
  });

  it('protects rerank and extension models referenced by retrieval settings', async () => {
    const user = await login('retrieval-references@example.test');
    const { chatService, rerankService, chatModel, rerankModel } = await setupModels(user.cookie);
    const saved = await patchRetrieval(user.cookie, {
      usingReRank: true,
      rerankModelId: rerankModel.id,
      usingExtensionQuery: true,
      extensionModelId: chatModel.id,
    });
    expect(saved.status).toBe(200);

    const disableRerank = await expectError(
      await patchModel(user.cookie, rerankModel.id, { enabled: false }),
      409,
      'MODEL_IN_USE',
    );
    expect(disableRerank.details).toMatchObject({
      knowledge_base_ids: [],
      retrieval_settings: { rerank_model: true, extension_model: false },
    });
    await expectError(await deleteModel(user.cookie, rerankModel.id), 409, 'MODEL_IN_USE');
    await expectError(
      await patchService(user.cookie, rerankService.id, { status: 'disabled' }),
      409,
      'MODEL_IN_USE',
    );
    const rerankRefs = await getModelReferences(user.cookie, rerankModel.id);
    expect(rerankRefs.status).toBe(200);
    expect(await rerankRefs.json()).toEqual({
      knowledge_bases: [],
      retrieval_settings: { rerank_model: true, extension_model: false },
    });
    const serviceRefs = await getServiceReferences(user.cookie, rerankService.id);
    expect(serviceRefs.status).toBe(200);
    expect(await serviceRefs.json()).toEqual({
      knowledge_bases: [],
      retrieval_settings: { rerank_model: true, extension_model: false },
    });

    const chatRefs = await getModelReferences(user.cookie, chatModel.id);
    expect(chatRefs.status).toBe(200);
    expect(await chatRefs.json()).toEqual({
      knowledge_bases: [],
      retrieval_settings: { rerank_model: false, extension_model: true },
    });
    await expectError(
      await patchService(user.cookie, chatService.id, { status: 'disabled' }),
      409,
      'MODEL_IN_USE',
    );

    expect(
      (
        await patchRetrieval(user.cookie, {
          rerankModelId: null,
          extensionModelId: null,
        })
      ).status,
    ).toBe(200);
    expect((await patchModel(user.cookie, rerankModel.id, { enabled: false })).status).toBe(200);
    expect((await deleteModel(user.cookie, rerankModel.id)).status).toBe(204);
    expect((await patchModel(user.cookie, chatModel.id, { enabled: false })).status).toBe(200);
    await expectError(
      await patchRetrieval(user.cookie, { extensionModelId: chatModel.id }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    const clearedRefs = await getModelReferences(user.cookie, chatModel.id);
    expect(await clearedRefs.json()).toEqual({
      knowledge_bases: [],
      retrieval_settings: { rerank_model: false, extension_model: false },
    });
    expect((await deleteService(user.cookie, rerankService.id)).status).toBe(204);
  });
});
