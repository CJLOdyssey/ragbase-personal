import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import {
  GET as getGeneralSettingsRoute,
  PATCH as patchGeneralSettingsRoute,
} from '@/app/api/v1/settings/general/route';
import { GET as getUsageSummaryRoute } from '@/app/api/v1/usage/summary/route';
import { POST as submitFeedbackRoute } from '@/app/api/v1/chat/runs/[id]/feedback/route';
import { GET as listFeedbacksRoute } from '@/app/api/v1/feedbacks/route';
import { PATCH as patchFeedbackRoute } from '@/app/api/v1/feedbacks/[id]/route';
import { GET as listRetrievalLogsRoute } from '@/app/api/v1/retrieval-logs/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { resetLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.162';

let sink: SmtpSink;
let pool: Pool;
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

async function seedRun(
  userId: string,
  question: string,
  answer: string | null,
): Promise<{ sessionId: string; runId: string }> {
  const session = await pool.query<{ id: string }>(
    `INSERT INTO chat_sessions (user_id, title, status, kb_ids)
     VALUES ($1, $2, 'active', '{}'::uuid[])
     RETURNING id`,
    [userId, question.slice(0, 30)],
  );
  const sessionId = session.rows[0]!.id;
  const run = await pool.query<{ id: string }>(
    `INSERT INTO chat_runs (user_id, session_id, question, answer, status)
     VALUES ($1, $2, $3, $4, 'completed')
     RETURNING id`,
    [userId, sessionId, question, answer],
  );
  return { sessionId, runId: run.rows[0]!.id };
}

async function seedUsage(input: {
  userId: string;
  status: 'success' | 'failed';
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cost: string;
  latencyMs: number | null;
  createdAt: Date;
}): Promise<void> {
  await pool.query(
    `INSERT INTO usage_events
       (user_id, provider_key, model_name, operation, status, prompt_tokens, completion_tokens,
        reasoning_tokens, estimated_cost, currency, latency_ms, created_at)
     VALUES ($1, 'local', 'test-model', 'chat', $2, $3, $4, $5, $6::numeric, 'CNY', $7, $8)`,
    [
      input.userId,
      input.status,
      input.promptTokens,
      input.completionTokens,
      input.reasoningTokens,
      input.cost,
      input.latencyMs,
      input.createdAt,
    ],
  );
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
  parsedRedis.pathname = '/17';
  goodRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = goodRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 账户数据测试';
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

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  resetLoggerForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl, max: 4 });
});

afterAll(async () => {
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

describe('general settings API', () => {
  it('returns defaults, persists partial updates atomically and keeps values on failure', async () => {
    const owner = await login('settings-owner@example.test');
    const other = await login('settings-other@example.test');

    const unauth = await getGeneralSettingsRoute(makeRequest('/api/v1/settings/general'));
    expect(unauth.status).toBe(401);

    const defaultsResponse = await getGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', { cookie: owner.cookie }),
    );
    expect(defaultsResponse.status).toBe(200);
    const defaults = {
      theme: 'light',
      font_size: 14,
      send_mode: 'enter',
      accent: 'blue',
      reduce_motion: false,
      language: 'zh-CN',
      timezone: 'Asia/Shanghai',
    };
    expect(await defaultsResponse.json()).toEqual(defaults);

    const badOrigin = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { theme: 'dark' },
        origin: null,
      }),
    );
    expect(badOrigin.status).toBe(403);

    const invalidMixed = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { theme: 'dark', font_size: 21 },
      }),
    );
    expect(invalidMixed.status).toBe(400);
    expect(((await invalidMixed.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    const afterMixedFailure = await getGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', { cookie: owner.cookie }),
    );
    expect(await afterMixedFailure.json()).toEqual(defaults);

    const unknownField = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { theme: 'dark', extra: true },
      }),
    );
    expect(unknownField.status).toBe(400);
    const emptyPatch = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: {},
      }),
    );
    expect(emptyPatch.status).toBe(400);

    const updated = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: {
          theme: 'dark',
          font_size: 16,
          send_mode: 'ctrl_enter',
          accent: 'teal',
          reduce_motion: true,
          language: 'zh-TW',
          timezone: 'Asia/Tokyo',
        },
      }),
    );
    expect(updated.status).toBe(200);
    const saved = {
      theme: 'dark',
      font_size: 16,
      send_mode: 'ctrl_enter',
      accent: 'teal',
      reduce_motion: true,
      language: 'zh-TW',
      timezone: 'Asia/Tokyo',
    };
    expect(await updated.json()).toEqual(saved);

    const partial = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { accent: 'rose' },
      }),
    );
    expect(partial.status).toBe(200);
    expect(await partial.json()).toEqual({ ...saved, accent: 'rose' });

    const invalidAfterSave = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { theme: 'light', font_size: 11 },
      }),
    );
    expect(invalidAfterSave.status).toBe(400);
    const persisted = await getGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', { cookie: owner.cookie }),
    );
    expect(await persisted.json()).toEqual({ ...saved, accent: 'rose' });

    const invalidTimezone = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { timezone: 'Mars/Olympus' },
      }),
    );
    expect(invalidTimezone.status).toBe(400);
    const invalidLanguage = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { language: 'fr-FR' },
      }),
    );
    expect(invalidLanguage.status).toBe(400);
    const systemTheme = await patchGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { theme: 'system' },
      }),
    );
    expect(systemTheme.status).toBe(200);
    expect(await systemTheme.json()).toEqual({ ...saved, accent: 'rose', theme: 'system' });

    const otherSettings = await getGeneralSettingsRoute(
      makeRequest('/api/v1/settings/general', { cookie: other.cookie }),
    );
    expect(await otherSettings.json()).toEqual(defaults);
  });
});

describe('feedback APIs', () => {
  it('snapshots owned runs, isolates users, lists paginated rows and only updates note', async () => {
    const owner = await login('feedback-owner@example.test');
    const other = await login('feedback-other@example.test');
    const ownRun = await seedRun(owner.user.id, '原问题', '原回答');
    const otherRun = await seedRun(other.user.id, '他人问题', '他人回答');

    const unauth = await submitFeedbackRoute(
      makeRequest(`/api/v1/chat/runs/${ownRun.runId}/feedback`, {
        method: 'POST',
        body: { rating: 'up' },
      }),
      { params: Promise.resolve({ id: ownRun.runId }) },
    );
    expect(unauth.status).toBe(401);

    const badOrigin = await submitFeedbackRoute(
      makeRequest(`/api/v1/chat/runs/${ownRun.runId}/feedback`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { rating: 'up' },
        origin: null,
      }),
      { params: Promise.resolve({ id: ownRun.runId }) },
    );
    expect(badOrigin.status).toBe(403);

    const crossRun = await submitFeedbackRoute(
      makeRequest(`/api/v1/chat/runs/${otherRun.runId}/feedback`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { rating: 'up' },
      }),
      { params: Promise.resolve({ id: otherRun.runId }) },
    );
    expect(crossRun.status).toBe(404);
    expect(((await crossRun.json()) as ErrorBody).error.code).toBe('CHAT_RUN_NOT_FOUND');
    const crossCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM feedbacks',
    );
    expect(crossCount.rows[0]?.count).toBe(0);

    const invalid = await submitFeedbackRoute(
      makeRequest(`/api/v1/chat/runs/${ownRun.runId}/feedback`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { rating: 'up', status: 'resolved' },
      }),
      { params: Promise.resolve({ id: ownRun.runId }) },
    );
    expect(invalid.status).toBe(400);

    const created = await submitFeedbackRoute(
      makeRequest(`/api/v1/chat/runs/${ownRun.runId}/feedback`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { rating: 'down', note: '  需要更准确  ' },
      }),
      { params: Promise.resolve({ id: ownRun.runId }) },
    );
    expect(created.status).toBe(201);
    const first = (await created.json()) as {
      id: string;
      run_id: string;
      query: string;
      answer: string | null;
      rating: string;
      note: string | null;
      status: string;
    };
    expect(first).toMatchObject({
      run_id: ownRun.runId,
      query: '原问题',
      answer: '原回答',
      rating: 'down',
      note: '需要更准确',
      status: 'pending',
    });

    const second = await submitFeedbackRoute(
      makeRequest(`/api/v1/chat/runs/${ownRun.runId}/feedback`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { rating: 'up' },
      }),
      { params: Promise.resolve({ id: ownRun.runId }) },
    );
    expect(second.status).toBe(201);
    expect(((await second.json()) as { note: string | null }).note).toBeNull();

    const listPage = await listFeedbacksRoute(
      makeRequest('/api/v1/feedbacks?page=1&page_size=1', { cookie: owner.cookie }),
    );
    expect(listPage.status).toBe(200);
    const pageBody = (await listPage.json()) as {
      items: Array<{ id: string; note: string | null }>;
      pagination: { page: number; page_size: number; total: number; has_more: boolean };
    };
    expect(pageBody.pagination).toEqual({ page: 1, page_size: 1, total: 2, has_more: true });
    expect(pageBody.items[0]?.note).toBeNull();
    const otherList = await listFeedbacksRoute(
      makeRequest('/api/v1/feedbacks', { cookie: other.cookie }),
    );
    expect(((await otherList.json()) as { items: unknown[] }).items).toEqual([]);

    const crossPatch = await patchFeedbackRoute(
      makeRequest(`/api/v1/feedbacks/${first.id}`, {
        method: 'PATCH',
        cookie: other.cookie,
        body: { note: '越权修改' },
      }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(crossPatch.status).toBe(404);
    expect(((await crossPatch.json()) as ErrorBody).error.code).toBe('FEEDBACK_NOT_FOUND');

    const forbiddenField = await patchFeedbackRoute(
      makeRequest(`/api/v1/feedbacks/${first.id}`, {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { note: '尝试改状态', status: 'resolved' },
      }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(forbiddenField.status).toBe(400);
    const forbiddenRating = await patchFeedbackRoute(
      makeRequest(`/api/v1/feedbacks/${first.id}`, {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { note: '尝试改评分', rating: 'up' },
      }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(forbiddenRating.status).toBe(400);

    const patched = await patchFeedbackRoute(
      makeRequest(`/api/v1/feedbacks/${first.id}`, {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { note: '  已复核  ' },
      }),
      { params: Promise.resolve({ id: first.id }) },
    );
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      id: first.id,
      note: '已复核',
      rating: 'down',
      status: 'pending',
    });
    const stored = await pool.query<{ note: string | null; rating: string; status: string }>(
      'SELECT note, rating, status FROM feedbacks WHERE id = $1',
      [first.id],
    );
    expect(stored.rows[0]).toEqual({ note: '已复核', rating: 'down', status: 'pending' });
  });
});

describe('usage summary and retrieval log isolation', () => {
  it('aggregates only owned usage for each window with fixed precision', async () => {
    const owner = await login('usage-owner@example.test');
    const other = await login('usage-other@example.test');
    const now = Date.now();
    await seedUsage({
      userId: owner.user.id,
      status: 'success',
      promptTokens: 10,
      completionTokens: 20,
      reasoningTokens: 5,
      cost: '0.100000',
      latencyMs: 100,
      createdAt: new Date(now - 60 * 60 * 1000),
    });
    await seedUsage({
      userId: owner.user.id,
      status: 'failed',
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      cost: '0.050000',
      latencyMs: 300,
      createdAt: new Date(now - 2 * 60 * 60 * 1000),
    });
    await seedUsage({
      userId: owner.user.id,
      status: 'success',
      promptTokens: 99,
      completionTokens: 88,
      reasoningTokens: 7,
      cost: '1.000000',
      latencyMs: 50,
      createdAt: new Date(now - 8 * 24 * 60 * 60 * 1000),
    });
    await seedUsage({
      userId: other.user.id,
      status: 'success',
      promptTokens: 500,
      completionTokens: 500,
      reasoningTokens: 0,
      cost: '9.000000',
      latencyMs: 900,
      createdAt: new Date(now - 60 * 60 * 1000),
    });

    const unauth = await getUsageSummaryRoute(makeRequest('/api/v1/usage/summary'));
    expect(unauth.status).toBe(401);
    const invalidWindow = await getUsageSummaryRoute(
      makeRequest('/api/v1/usage/summary?window=all', { cookie: owner.cookie }),
    );
    expect(invalidWindow.status).toBe(400);
    expect(((await invalidWindow.json()) as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const day = await getUsageSummaryRoute(
      makeRequest('/api/v1/usage/summary?window=24h', { cookie: owner.cookie }),
    );
    expect(day.status).toBe(200);
    const dayBody = (await day.json()) as {
      breakdown: Array<Record<string, unknown>>;
      [key: string]: unknown;
    };
    expect(dayBody).toMatchObject({
      window: '24h',
      requests: 2,
      prompt_tokens: 10,
      completion_tokens: 20,
      reasoning_tokens: 5,
      estimated_cost: 0.15,
      avg_latency_ms: 200,
      error_rate: 0.5,
    });
    expect(dayBody.breakdown).toEqual([
      {
        operation: 'chat',
        model_name: 'test-model',
        calls: 2,
        prompt_tokens: 10,
        completion_tokens: 20,
        last_called_at: new Date(now - 60 * 60 * 1000).toISOString(),
      },
    ]);

    const defaultWindow = await getUsageSummaryRoute(
      makeRequest('/api/v1/usage/summary', { cookie: owner.cookie }),
    );
    expect(await defaultWindow.json()).toEqual({
      window: '7d',
      requests: 2,
      prompt_tokens: 10,
      completion_tokens: 20,
      reasoning_tokens: 5,
      estimated_cost: 0.15,
      avg_latency_ms: 200,
      error_rate: 0.5,
      breakdown: [
        {
          operation: 'chat',
          model_name: 'test-model',
          calls: 2,
          prompt_tokens: 10,
          completion_tokens: 20,
          last_called_at: new Date(now - 60 * 60 * 1000).toISOString(),
        },
      ],
    });

    const month = await getUsageSummaryRoute(
      makeRequest('/api/v1/usage/summary?window=30d', { cookie: owner.cookie }),
    );
    expect(await month.json()).toEqual({
      window: '30d',
      requests: 3,
      prompt_tokens: 109,
      completion_tokens: 108,
      reasoning_tokens: 12,
      estimated_cost: 1.15,
      avg_latency_ms: 150,
      error_rate: 0.3333,
      breakdown: [
        {
          operation: 'chat',
          model_name: 'test-model',
          calls: 3,
          prompt_tokens: 109,
          completion_tokens: 108,
          last_called_at: new Date(now - 60 * 60 * 1000).toISOString(),
        },
      ],
    });

    const otherDay = await getUsageSummaryRoute(
      makeRequest('/api/v1/usage/summary?window=24h', { cookie: other.cookie }),
    );
    expect(await otherDay.json()).toEqual({
      window: '24h',
      requests: 1,
      prompt_tokens: 500,
      completion_tokens: 500,
      reasoning_tokens: 0,
      estimated_cost: 9,
      avg_latency_ms: 900,
      error_rate: 0,
      breakdown: [
        {
          operation: 'chat',
          model_name: 'test-model',
          calls: 1,
          prompt_tokens: 500,
          completion_tokens: 500,
          last_called_at: new Date(now - 60 * 60 * 1000).toISOString(),
        },
      ],
    });
  });

  it('returns only current-user retrieval logs', async () => {
    const owner = await login('logs-owner@example.test');
    const other = await login('logs-other@example.test');
    for (const [userId, query] of [
      [owner.user.id, '本人检索'],
      [other.user.id, '他人检索'],
    ] as const) {
      await pool.query(
        `INSERT INTO retrieval_logs
           (user_id, query, search_mode, top_k, threshold, hit_count, latency_ms, rerank_enabled, sources_json)
         VALUES ($1, $2, 'hybrid', 5, 0.35, 1, 20, false, '[]'::jsonb)`,
        [userId, query],
      );
    }
    const ownerLogs = await listRetrievalLogsRoute(
      makeRequest('/api/v1/retrieval-logs', { cookie: owner.cookie }),
    );
    expect(ownerLogs.status).toBe(200);
    const ownerBody = (await ownerLogs.json()) as { items: Array<{ query: string }> };
    expect(ownerBody.items.map((item) => item.query)).toEqual(['本人检索']);
    const otherLogs = await listRetrievalLogsRoute(
      makeRequest('/api/v1/retrieval-logs', { cookie: other.cookie }),
    );
    const otherBody = (await otherLogs.json()) as { items: Array<{ query: string }> };
    expect(otherBody.items.map((item) => item.query)).toEqual(['他人检索']);
  });
});
