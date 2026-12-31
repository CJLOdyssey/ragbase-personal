import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as listMemoriesRoute, POST as createMemoryRoute } from '@/app/api/v1/memories/route';
import {
  DELETE as deleteMemoryRoute,
  PATCH as patchMemoryRoute,
} from '@/app/api/v1/memories/[id]/route';
import {
  GET as getMemorySettingsRoute,
  PATCH as patchMemorySettingsRoute,
} from '@/app/api/v1/memory-settings/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { POST as createSessionRoute } from '@/app/api/v1/chat/sessions/route';
import { POST as createRunRoute } from '@/app/api/v1/chat/sessions/[id]/runs/route';
import { POST as createServiceRoute } from '@/app/api/v1/model-services/route';
import { POST as createModelRoute } from '@/app/api/v1/models/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { CHAT_SYSTEM_PROMPT } from '@/lib/chat/prompts';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { resetLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { startTestEmbeddingServer, type TestEmbeddingServer } from '../support/embedding_server';
import { SmtpSink } from '../support/smtp_sink';
import { startTestChatServer, type TestChatServer } from '../support/chat_server';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.161';
const CHAT_API_KEY = 'synthetic-chat-key-memory-integration-123456';
const EMBEDDING_API_KEY = 'synthetic-embedding-key-memory-123456';
const EMBEDDING_DIMENSION = 2048;

let sink: SmtpSink;
let embeddingServer: TestEmbeddingServer;
let chatServer: TestChatServer;
let pool: Pool;
let detailedPool: Pool;
let goodRedisUrl = '';

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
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

const testEmbeddingModels = new Map<string, string>();

async function ensureEmbeddingModel(cookie: string): Promise<string> {
  const cached = testEmbeddingModels.get(cookie);
  if (cached) return cached;
  const embeddingService = await createServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body: {
        provider_key: 'local',
        display_name: 'Local Embedding',
        base_url: embeddingServer.baseUrl,
        api_key: EMBEDDING_API_KEY,
      },
    }),
  );
  expect(embeddingService.status).toBe(201);
  const embeddingModel = await createModelRoute(
    makeRequest('/api/v1/models', {
      method: 'POST',
      cookie,
      body: {
        service_id: ((await embeddingService.json()) as { id: string }).id,
        name: 'test-embedding',
        model_type: 'embedding',
      },
    }),
  );
  expect(embeddingModel.status).toBe(201);
  const id = ((await embeddingModel.json()) as { id: string }).id;
  testEmbeddingModels.set(cookie, id);
  return id;
}

async function createKb(cookie: string, name: string): Promise<string> {
  const embedding_model_id = await ensureEmbeddingModel(cookie);
  const response = await createKbRoute(
    makeRequest('/api/v1/knowledge-bases', {
      method: 'POST',
      cookie,
      body: { name, embedding_model_id },
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function configureModels(cookie: string): Promise<void> {
  await ensureEmbeddingModel(cookie);
  const chatService = await createServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body: {
        provider_key: 'local',
        display_name: 'Local Chat',
        base_url: chatServer.baseUrl,
        api_key: CHAT_API_KEY,
      },
    }),
  );
  expect(chatService.status).toBe(201);
  const chatModel = await createModelRoute(
    makeRequest('/api/v1/models', {
      method: 'POST',
      cookie,
      body: {
        service_id: ((await chatService.json()) as { id: string }).id,
        name: 'memory-chat',
        model_type: 'chat',
      },
    }),
  );
  expect(chatModel.status).toBe(201);
}

function queryVector(): number[] {
  return Array.from({ length: EMBEDDING_DIMENSION }, (_, index) => (index % 7) / 10);
}

function vectorLiteral(vector: readonly number[]): string {
  return `[${vector.map((value) => value.toFixed(6)).join(',')}]`;
}

async function seedDocumentChunk(input: {
  userId: string;
  kbId: string;
  docName: string;
  text: string;
}): Promise<void> {
  const document = await pool.query<{ id: string }>(
    `INSERT INTO documents
       (user_id, kb_id, name, doc_type, format, size_bytes, source, status, is_disabled)
     VALUES ($1, $2, $3, 'document', 'txt', 0, 'upload', 'indexed', false)
     RETURNING id`,
    [input.userId, input.kbId, input.docName],
  );
  await pool.query(
    `INSERT INTO chunks
       (user_id, kb_id, document_id, chunk_index, text, content_hash, embedding,
        index_status, enabled, metadata_json)
     VALUES ($1, $2, $3, 0, $4, $5, $6::halfvec(2048), 'indexed', true, $7::jsonb)`,
    [
      input.userId,
      input.kbId,
      document.rows[0]!.id,
      input.text,
      createHash('sha256').update(input.text).digest('hex'),
      vectorLiteral(queryVector()),
      JSON.stringify({ chunkIndex: 0 }),
    ],
  );
}

async function createSession(cookie: string, kbId: string): Promise<string> {
  const response = await createSessionRoute(
    makeRequest('/api/v1/chat/sessions', {
      method: 'POST',
      cookie,
      body: { title: '记忆注入会话', kb_ids: [kbId] },
    }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function postRun(cookie: string, sessionId: string, question: string): Promise<void> {
  const response = await createRunRoute(
    makeRequest(`/api/v1/chat/sessions/${sessionId}/runs`, {
      method: 'POST',
      cookie,
      body: { question },
    }),
    { params: Promise.resolve({ id: sessionId }) },
  );
  expect(response.status).toBe(200);
  const raw = await response.text();
  expect(raw).toContain('event: done');
}

async function seedMemory(input: {
  userId: string;
  content: string;
  updatedAt: Date;
  enabled?: boolean;
  deletedAt?: Date | null;
}): Promise<string> {
  const result = await detailedPool.query<{ id: string }>(
    `INSERT INTO memories (user_id, content, enabled, created_at, updated_at, deleted_at)
     VALUES ($1, $2, $3, $4, $4, $5)
     RETURNING id`,
    [input.userId, input.content, input.enabled ?? true, input.updatedAt, input.deletedAt ?? null],
  );
  return result.rows[0]!.id;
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
  parsedRedis.pathname = '/16';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();
  embeddingServer = await startTestEmbeddingServer();
  chatServer = await startTestChatServer();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 记忆测试';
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
  process.env.QUOTA_MAX_MEMORIES = '200';
  process.env.RAG_TOP_K = '5';
  process.env.RAG_SIMILARITY_THRESHOLD = '0.35';
  process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.35';
  process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.65';
  process.env.RAG_RERANK_ENABLED = 'false';
  process.env.RAG_QUERY_REWRITE_ENABLED = 'false';

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  resetLoggerForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl, max: 4 });
  detailedPool = new Pool({ connectionString: testDatabaseUrl, max: 2 });
});

afterAll(async () => {
  await chatServer?.close();
  await embeddingServer?.close();
  await pool?.end();
  await detailedPool?.end();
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
  embeddingServer.reset();
  chatServer.reset();
  chatServer.setHandler(() => ({ deltas: ['根据资料回答 [1]。'] }));
  process.env.REDIS_URL = goodRedisUrl;
  process.env.QUOTA_MAX_MEMORIES = '200';
  process.env.RAG_TOP_K = '5';
  process.env.RAG_SIMILARITY_THRESHOLD = '0.35';
  process.env.RAG_HYBRID_KEYWORD_WEIGHT = '0.35';
  process.env.RAG_HYBRID_VECTOR_WEIGHT = '0.65';
  process.env.RAG_RERANK_ENABLED = 'false';
  process.env.RAG_QUERY_REWRITE_ENABLED = 'false';
  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetLoggerForTests();
});

afterEach(async () => {
  resetLoggerForTests();
});

describe('long-term memory APIs', () => {
  it('validates CRUD, quota, ownership, master switch and soft deletion', async () => {
    const owner = await login('memory-owner@example.test');
    const other = await login('memory-other@example.test');

    const unauthList = await listMemoriesRoute(makeRequest('/api/v1/memories'));
    expect(unauthList.status).toBe(401);
    const unauthSettings = await getMemorySettingsRoute(makeRequest('/api/v1/memory-settings'));
    expect(unauthSettings.status).toBe(401);

    const defaultSettings = await getMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', { cookie: owner.cookie }),
    );
    expect(defaultSettings.status).toBe(200);
    expect(await defaultSettings.json()).toEqual({ enabled: true });

    const badSettingsOrigin = await patchMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { enabled: false },
        origin: null,
      }),
    );
    expect(badSettingsOrigin.status).toBe(403);

    const disabled = await patchMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { enabled: false },
      }),
    );
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual({ enabled: false });
    const otherSettings = await getMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', { cookie: other.cookie }),
    );
    expect(await otherSettings.json()).toEqual({ enabled: true });

    const badOrigin = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: '内容' },
        origin: null,
      }),
    );
    expect(badOrigin.status).toBe(403);

    const empty = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: '   ' },
      }),
    );
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const tooLong = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: '记'.repeat(501) },
      }),
    );
    expect(tooLong.status).toBe(409);
    expect(((await tooLong.json()) as ErrorBody).error.code).toBe('MEMORY_LIMIT_EXCEEDED');

    const unknown = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: '有效', enabled: false },
      }),
    );
    expect(unknown.status).toBe(400);

    const created = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: '  每周五复盘  ' },
      }),
    );
    expect(created.status).toBe(201);
    const memory = (await created.json()) as {
      id: string;
      content: string;
      enabled: boolean;
      deleted_at: string | null;
    };
    expect(memory).toMatchObject({ content: '每周五复盘', enabled: true, deleted_at: null });

    const crossPatch = await patchMemoryRoute(
      makeRequest(`/api/v1/memories/${memory.id}`, {
        method: 'PATCH',
        cookie: other.cookie,
        body: { content: '篡改' },
      }),
      { params: Promise.resolve({ id: memory.id }) },
    );
    expect(crossPatch.status).toBe(404);
    expect(((await crossPatch.json()) as ErrorBody).error.code).toBe('MEMORY_NOT_FOUND');

    const forbiddenField = await patchMemoryRoute(
      makeRequest(`/api/v1/memories/${memory.id}`, {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { enabled: false, deleted_at: null },
      }),
      { params: Promise.resolve({ id: memory.id }) },
    );
    expect(forbiddenField.status).toBe(400);

    const patched = await patchMemoryRoute(
      makeRequest(`/api/v1/memories/${memory.id}`, {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { content: '  周六复盘  ', enabled: false },
      }),
      { params: Promise.resolve({ id: memory.id }) },
    );
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      id: memory.id,
      content: '周六复盘',
      enabled: false,
    });

    const ownerList = await listMemoriesRoute(
      makeRequest('/api/v1/memories', { cookie: owner.cookie }),
    );
    expect(ownerList.status).toBe(200);
    expect(((await ownerList.json()) as Array<{ id: string }>).map((item) => item.id)).toEqual([
      memory.id,
    ]);
    const otherList = await listMemoriesRoute(
      makeRequest('/api/v1/memories', { cookie: other.cookie }),
    );
    expect(await otherList.json()).toEqual([]);

    const badDeleteOrigin = await deleteMemoryRoute(
      makeRequest(`/api/v1/memories/${memory.id}`, {
        method: 'DELETE',
        cookie: owner.cookie,
        origin: null,
      }),
      { params: Promise.resolve({ id: memory.id }) },
    );
    expect(badDeleteOrigin.status).toBe(403);

    const deleted = await deleteMemoryRoute(
      makeRequest(`/api/v1/memories/${memory.id}`, {
        method: 'DELETE',
        cookie: owner.cookie,
      }),
      { params: Promise.resolve({ id: memory.id }) },
    );
    expect(deleted.status).toBe(204);
    const stored = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM memories WHERE id = $1',
      [memory.id],
    );
    expect(stored.rows[0]?.deleted_at).not.toBeNull();
    const afterDelete = await listMemoriesRoute(
      makeRequest('/api/v1/memories', { cookie: owner.cookie }),
    );
    expect(await afterDelete.json()).toEqual([]);
    const repeatDelete = await deleteMemoryRoute(
      makeRequest(`/api/v1/memories/${memory.id}`, {
        method: 'DELETE',
        cookie: owner.cookie,
      }),
      { params: Promise.resolve({ id: memory.id }) },
    );
    expect(repeatDelete.status).toBe(404);

    process.env.QUOTA_MAX_MEMORIES = '2';
    resetServerConfigCacheForTests();
    for (const content of ['限额一', '限额二']) {
      const createdLimit = await createMemoryRoute(
        makeRequest('/api/v1/memories', {
          method: 'POST',
          cookie: owner.cookie,
          body: { content },
        }),
      );
      expect(createdLimit.status).toBe(201);
    }
    const overLimit = await createMemoryRoute(
      makeRequest('/api/v1/memories', {
        method: 'POST',
        cookie: owner.cookie,
        body: { content: '限额三' },
      }),
    );
    expect(overLimit.status).toBe(409);
    const overBody = (await overLimit.json()) as ErrorBody;
    expect(overBody.error.code).toBe('MEMORY_LIMIT_EXCEEDED');
    expect(overBody.error.details).toEqual({ resource: 'memories', limit: 2, used: 2 });
  });
});

describe('long-term memory prompt injection', () => {
  it('injects the latest 20 enabled memories in order and respects the master switch', async () => {
    const user = await login('memory-prompt@example.test');
    const kbId = await createKb(user.cookie, 'Memory KB');
    await seedDocumentChunk({
      userId: user.user.id,
      kbId,
      docName: 'memory-source.txt',
      text: '记忆测试资料内容。',
    });
    await configureModels(user.cookie);
    const sessionId = await createSession(user.cookie, kbId);

    const now = Date.now();
    const memoryIds = new Map<string, string>();
    for (let index = 0; index < 21; index += 1) {
      const content = `记忆-${String(index).padStart(2, '0')}`;
      const id = await seedMemory({
        userId: user.user.id,
        content,
        updatedAt: new Date(now - 10 * 60_000 - index * 60_000),
      });
      memoryIds.set(content, id);
    }
    await seedMemory({
      userId: user.user.id,
      content: '禁用记忆',
      updatedAt: new Date(now + 60_000),
      enabled: false,
    });
    await seedMemory({
      userId: user.user.id,
      content: '回收站记忆',
      updatedAt: new Date(now + 30_000),
      deletedAt: new Date(now),
    });

    await postRun(user.cookie, sessionId, '记忆测试问题一');
    expect(chatServer.requests).toHaveLength(1);
    const firstMessages = chatServer.requests[0]!.body.messages as Array<{
      role: string;
      content: string;
    }>;
    expect(firstMessages[0]).toEqual({ role: 'system', content: CHAT_SYSTEM_PROMPT });
    expect(firstMessages[0]?.content).not.toContain('记忆-00');
    const memoryMessage = firstMessages.find((message) =>
      message.content.includes('用户主动保存的长期背景记忆'),
    );
    expect(memoryMessage?.role).toBe('user');
    expect(firstMessages.findIndex((message) => message === memoryMessage)).toBe(1);
    const memoryContent = memoryMessage?.content ?? '';
    for (let index = 0; index < 20; index += 1) {
      expect(memoryContent).toContain(`记忆-${String(index).padStart(2, '0')}`);
    }
    expect(memoryContent).not.toContain('记忆-20');
    expect(memoryContent).not.toContain('禁用记忆');
    expect(memoryContent).not.toContain('回收站记忆');
    let previousIndex = -1;
    for (let index = 0; index < 20; index += 1) {
      const currentIndex = memoryContent.indexOf(`记忆-${String(index).padStart(2, '0')}`);
      expect(currentIndex).toBeGreaterThan(previousIndex);
      previousIndex = currentIndex;
    }
    expect(firstMessages.at(-1)?.content).toContain('<user_question>');
    expect(firstMessages.at(-1)?.content).toContain('记忆测试问题一');

    const offResponse = await patchMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', {
        method: 'PATCH',
        cookie: user.cookie,
        body: { enabled: false },
      }),
    );
    expect(offResponse.status).toBe(200);
    await postRun(user.cookie, sessionId, '记忆测试问题二');
    expect(chatServer.requests).toHaveLength(2);
    const secondMessages = chatServer.requests[1]!.body.messages as Array<{
      role: string;
      content: string;
    }>;
    expect(
      secondMessages.some((message) => message.content.includes('用户主动保存的长期背景记忆')),
    ).toBe(false);
    expect(secondMessages.some((message) => message.content.includes('记忆-00'))).toBe(false);
    expect(secondMessages.some((message) => message.role === 'assistant')).toBe(true);

    const onResponse = await patchMemorySettingsRoute(
      makeRequest('/api/v1/memory-settings', {
        method: 'PATCH',
        cookie: user.cookie,
        body: { enabled: true },
      }),
    );
    expect(onResponse.status).toBe(200);
    const newestMemoryId = memoryIds.get('记忆-00');
    expect(newestMemoryId).toBeTruthy();
    const disableNewest = await patchMemoryRoute(
      makeRequest(`/api/v1/memories/${newestMemoryId}`, {
        method: 'PATCH',
        cookie: user.cookie,
        body: { enabled: false },
      }),
      { params: Promise.resolve({ id: newestMemoryId! }) },
    );
    expect(disableNewest.status).toBe(200);
    await postRun(user.cookie, sessionId, '记忆测试问题三');
    expect(chatServer.requests).toHaveLength(3);
    const thirdMessages = chatServer.requests[2]!.body.messages as Array<{
      role: string;
      content: string;
    }>;
    const thirdMemoryMessage = thirdMessages.find((message) =>
      message.content.includes('用户主动保存的长期背景记忆'),
    );
    expect(thirdMemoryMessage?.content).toContain('记忆-01');
    expect(thirdMemoryMessage?.content).toContain('记忆-20');
    expect(thirdMemoryMessage?.content).not.toContain('记忆-00');
  });
});
