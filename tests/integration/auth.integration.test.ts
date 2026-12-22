import { existsSync } from 'node:fs';
import type { DestinationStream } from 'pino';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as meRoute } from '@/app/api/v1/auth/me/route';
import { POST as logoutRoute } from '@/app/api/v1/auth/logout/route';
import { POST as logoutAllRoute } from '@/app/api/v1/auth/logout-all/route';
import { GET as healthRoute } from '@/app/api/v1/health/route';
import { verifyAccountDeletionCode } from '@/lib/auth/account_deletion_codes';
import { resetAuthForTests } from '@/lib/auth/auth';
import { getRedis, closeRedis } from '@/lib/redis/client';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { createLogger, resetLoggerForTests, setLoggerForTests } from '@/lib/logger';
import { SmtpSink } from '../support/smtp_sink';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.10';
const SMTP_PASSWORD = 'test-smtp-password';

let sink: SmtpSink;
let pool: Pool;
let logLines: string[] = [];

function getSetCookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

function sessionCookiePair(response: Response): string {
  const cookie = getSetCookies(response).find(
    (item) => item.startsWith('session=') || item.startsWith('__Secure-session='),
  );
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
    ip?: string;
  } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', options.ip ?? TEST_IP);
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.cookie) {
    headers.set('cookie', options.cookie);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'POST',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function postEmailCode(input: {
  email: string;
  purpose: 'login' | 'delete_account';
  cookie?: string;
  origin?: string | null;
  ip?: string;
}) {
  return sendEmailCodeRoute(
    makeRequest('/api/v1/auth/email-code', {
      body: { email: input.email, purpose: input.purpose },
      cookie: input.cookie,
      origin: input.origin,
      ip: input.ip,
    }),
  );
}

async function postVerify(input: { email: string; code: string; ip?: string }) {
  return verifyEmailCodeRoute(
    makeRequest('/api/v1/auth/verify', {
      body: { email: input.email, code: input.code },
      ip: input.ip,
    }),
  );
}

async function getMe(input: { cookie?: string; ip?: string } = {}) {
  return meRoute(
    makeRequest('/api/v1/auth/me', {
      method: 'GET',
      cookie: input.cookie,
      ip: input.ip,
    }),
  );
}

async function postLogout(input: { cookie?: string; origin?: string | null; ip?: string }) {
  return logoutRoute(
    makeRequest('/api/v1/auth/logout', {
      cookie: input.cookie,
      origin: input.origin,
      ip: input.ip,
    }),
  );
}

async function postLogoutAll(input: { cookie?: string; origin?: string | null; ip?: string }) {
  return logoutAllRoute(
    makeRequest('/api/v1/auth/logout-all', {
      cookie: input.cookie,
      origin: input.origin,
      ip: input.ip,
    }),
  );
}

async function flushRedis(): Promise<void> {
  const redis = await getRedis();
  await redis.flushdb();
}

async function requestLoginCode(email: string, ip = TEST_IP): Promise<string> {
  const response = await postEmailCode({ email, purpose: 'login', ip });
  expect(response.status).toBe(204);
  return sink.lastCode();
}

async function login(
  email: string,
  options: { ip?: string } = {},
): Promise<{
  response: Response;
  cookie: string;
  body: { user: Record<string, unknown> };
  code: string;
}> {
  await flushRedis();
  sink.clear();
  const code = await requestLoginCode(email, options.ip);
  const response = await postVerify({ email, code, ip: options.ip });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: Record<string, unknown> };
  return { response, cookie: sessionCookiePair(response), body, code };
}

async function readLogEvents(): Promise<Array<Record<string, unknown>>> {
  const text = logLines.join('');
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

beforeAll(async () => {
  if (existsSync('config/.env.local')) {
    process.loadEnvFile('config/.env.local');
  }
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must be set for integration tests');
  }
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) {
    throw new Error('REDIS_URL is required for integration tests');
  }
  const testRedisUrl = new URL(localRedisUrl);
  testRedisUrl.pathname = '/15';

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = testRedisUrl.toString();
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.ADMIN_EMAILS = 'admin@example.test';
  process.env.ALIYUN_SMTP_HOST = '127.0.0.1';
  process.env.ALIYUN_SMTP_PORT = String(sink.port);
  process.env.ALIYUN_SMTP_SECURE = 'false';
  process.env.ALIYUN_SMTP_USER = 'test-user';
  process.env.ALIYUN_SMTP_PASSWORD = SMTP_PASSWORD;
  process.env.MAIL_FROM = 'RagBase <no-reply@example.test>';
  delete process.env.OSS_REGION;
  delete process.env.OSS_ENDPOINT;
  delete process.env.OSS_BUCKET;
  delete process.env.OSS_ACCESS_KEY_ID;
  delete process.env.OSS_ACCESS_KEY_SECRET;

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  resetLoggerForTests();
  await closeRedis();
  await closeDb();

  logLines = [];
  const destination: DestinationStream = {
    write(chunk: string) {
      logLines.push(chunk);
      return true;
    },
  };
  setLoggerForTests(createLogger({ env: 'test', level: 'info', destination }));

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
  resetLoggerForTests();
});

beforeEach(async () => {
  await pool.query('TRUNCATE users, verifications, audit_logs RESTART IDENTITY CASCADE');
  await flushRedis();
  sink.clear();
  logLines.length = 0;
});

describe('authentication backend', () => {
  it('sends a hashed login code and completes first login with secure session defaults', async () => {
    const email = 'New.User@Example.Test';
    const sendResponse = await postEmailCode({ email, purpose: 'login' });
    expect(sendResponse.status).toBe(204);
    expect(await sendResponse.text()).toBe('');
    expect(sendResponse.headers.get('x-request-id')).toBeTruthy();
    expect(sendResponse.headers.get('cache-control')).toBe('no-store');

    const code = sink.lastCode();
    const verificationRows = await pool.query<{
      identifier: string;
      value: string;
      expires_at: Date;
    }>('SELECT identifier, value, expires_at FROM verifications');
    expect(verificationRows.rows).toHaveLength(1);
    expect(verificationRows.rows[0]?.identifier).toBe('sign-in-otp-new.user@example.test');
    expect(verificationRows.rows[0]?.value).not.toContain(code);
    expect(verificationRows.rows[0]?.value).toMatch(/^[0-9a-f]{64}:[0-9]+$/);
    const ttlMs = (verificationRows.rows[0]?.expires_at.getTime() ?? 0) - Date.now();
    expect(ttlMs).toBeGreaterThan(9 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(10 * 60 * 1000 + 2000);

    const verifyResponse = await postVerify({ email, code });
    expect(verifyResponse.status).toBe(200);
    const verifyBody = (await verifyResponse.json()) as {
      user: {
        id: string;
        email: string;
        display_name: string;
        role: string;
        status: string;
        created_at: string;
      };
    };
    expect(verifyBody.user).toMatchObject({
      email: 'new.user@example.test',
      display_name: 'new.user',
      role: 'user',
      status: 'active',
    });
    expect(verifyBody.user.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(Number.isFinite(Date.parse(verifyBody.user.created_at))).toBe(true);

    const setCookies = getSetCookies(verifyResponse);
    expect(setCookies).toHaveLength(1);
    const cookieHeader = setCookies[0] as string;
    expect(cookieHeader).toMatch(/^session=/);
    expect(cookieHeader).toMatch(/HttpOnly/i);
    expect(cookieHeader).toMatch(/Secure/i);
    expect(cookieHeader).toMatch(/SameSite=Lax/i);
    expect(cookieHeader).toMatch(/Path=\//i);
    expect(cookieHeader).toMatch(/Max-Age=2592000/i);

    const userRows = await pool.query<{
      id: string;
      email_verified: boolean;
      email_verified_at: Date | null;
      last_active_at: Date | null;
    }>('SELECT id, email_verified, email_verified_at, last_active_at FROM users');
    expect(userRows.rows).toHaveLength(1);
    expect(userRows.rows[0]?.email_verified).toBe(true);
    expect(userRows.rows[0]?.email_verified_at).not.toBeNull();
    expect(userRows.rows[0]?.last_active_at).not.toBeNull();

    const settingsCounts = await pool.query<{ user_settings: string; memory_settings: string }>(
      `SELECT
        (SELECT count(*) FROM user_settings) AS user_settings,
        (SELECT count(*) FROM memory_settings) AS memory_settings`,
    );
    expect(settingsCounts.rows[0]).toEqual({ user_settings: '1', memory_settings: '1' });

    const sessions = await pool.query<{ expires_at: Date; token: string }>(
      'SELECT expires_at, token FROM sessions',
    );
    expect(sessions.rows).toHaveLength(1);
    const dbTtlSeconds = ((sessions.rows[0]?.expires_at.getTime() ?? 0) - Date.now()) / 1000;
    expect(dbTtlSeconds).toBeGreaterThan(29 * 24 * 3600);
    expect(dbTtlSeconds).toBeLessThanOrEqual(30 * 24 * 3600 + 5);
    const cookieTokenPair = cookieHeader.split(';')[0] as string;
    expect(cookieTokenPair).not.toBe(`session=${sessions.rows[0]?.token ?? '__never__'}`);

    const remainingVerifications = await pool.query(
      'SELECT count(*)::int AS count FROM verifications',
    );
    expect(remainingVerifications.rows[0]?.count).toBe(0);

    const auditRows = await pool.query<{ action: string; metadata_json: Record<string, unknown> }>(
      'SELECT action, metadata_json FROM audit_logs ORDER BY created_at',
    );
    const actions = auditRows.rows.map((row) => row.action);
    expect(actions).toContain('auth.otp_send');
    expect(actions).toContain('auth.login');
    const loginAudit = auditRows.rows.find((row) => row.action === 'auth.login');
    expect(loginAudit?.metadata_json).toEqual({ result: 'success' });

    const meResponse = await getMe({ cookie: sessionCookiePair(verifyResponse) });
    expect(meResponse.status).toBe(200);
    expect(await meResponse.json()).toEqual(verifyBody.user);
    expect(meResponse.headers.get('set-cookie')).toBeNull();

    const logText = logLines.join('');
    expect(logText).toContain('"event":"auth.otp_send"');
    expect(logText).toContain('"event":"auth.login"');
    expect(logText).not.toContain(code);
    expect(logText).not.toContain('new.user@example.test');
    expect(logText).not.toContain(SMTP_PASSWORD);
    expect(logText).not.toContain(sessions.rows[0]?.token ?? '__never__');
  });

  it('reuses the existing user on later login and never enumerates account existence', async () => {
    const email = 'existing@example.test';
    const first = await login(email);
    const second = await login(email);
    expect(second.body.user.id).toBe(first.body.user.id);
    const users = await pool.query('SELECT count(*)::int AS count FROM users');
    expect(users.rows[0]?.count).toBe(1);
    const userSettings = await pool.query('SELECT count(*)::int AS count FROM user_settings');
    expect(userSettings.rows[0]?.count).toBe(1);
    const memorySettings = await pool.query('SELECT count(*)::int AS count FROM memory_settings');
    expect(memorySettings.rows[0]?.count).toBe(1);
    const sessions = await pool.query('SELECT count(*)::int AS count FROM sessions');
    expect(sessions.rows[0]?.count).toBe(2);

    await flushRedis();
    sink.clear();
    const existingSend = await postEmailCode({ email, purpose: 'login' });
    const newSend = await postEmailCode({ email: 'never@example.test', purpose: 'login' });
    expect(existingSend.status).toBe(204);
    expect(newSend.status).toBe(204);
    expect(await existingSend.text()).toBe('');
    expect(await newSend.text()).toBe('');
    expect(sink.messages).toHaveLength(2);
    const stillOneUser = await pool.query('SELECT count(*)::int AS count FROM users');
    expect(stillOneUser.rows[0]?.count).toBe(1);
  });

  it('rejects expired codes before creating a user or session', async () => {
    const email = 'expired@example.test';
    const code = await requestLoginCode(email);
    await pool.query(
      "UPDATE verifications SET expires_at = now() - interval '1 minute' WHERE identifier = $1",
      [`sign-in-otp-${email}`],
    );
    const response = await postVerify({ email, code });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('AUTH_CODE_EXPIRED');
    const users = await pool.query('SELECT count(*)::int AS count FROM users');
    expect(users.rows[0]?.count).toBe(0);
    const sessions = await pool.query('SELECT count(*)::int AS count FROM sessions');
    expect(sessions.rows[0]?.count).toBe(0);
    const failedAudit = await pool.query(
      "SELECT metadata_json FROM audit_logs WHERE action = 'auth.login_failed' ORDER BY created_at DESC LIMIT 1",
    );
    expect(failedAudit.rows[0]?.metadata_json).toEqual({
      result: 'failed',
      error_code: 'AUTH_CODE_EXPIRED',
    });
  });

  it('enforces send cooldown, hourly email and hourly IP limits with retry metadata', async () => {
    const email = 'rate@example.test';
    const first = await postEmailCode({ email, purpose: 'login' });
    expect(first.status).toBe(204);
    const sentCount = sink.messages.length;
    const second = await postEmailCode({ email, purpose: 'login' });
    expect(second.status).toBe(429);
    const body = (await second.json()) as {
      error: { code: string; details: { retry_after_seconds: number } };
    };
    expect(body.error.code).toBe('AUTH_EMAIL_RATE_LIMITED');
    expect(second.headers.get('RateLimit-Remaining')).toBe('0');
    const retryAfter = Number(second.headers.get('Retry-After'));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(body.error.details.retry_after_seconds).toBe(retryAfter);
    expect(sink.messages.length).toBe(sentCount);

    await flushRedis();
    const redis = await getRedis();
    const { AuthRateLimiter } = await import('@/lib/auth/rate_limit');
    const start = 1_700_000_000_000;
    let fakeNow = start;
    const limiter = new AuthRateLimiter(redis, () => fakeNow);
    for (let i = 0; i < 5; i += 1) {
      fakeNow = start + i * 60_001;
      expect(await limiter.consumeSend('hourly@example.test', '198.51.100.7')).toEqual({
        allowed: true,
      });
    }
    fakeNow = start + 5 * 60_001;
    const hourly = await limiter.consumeSend('hourly@example.test', '198.51.100.7');
    expect(hourly.allowed).toBe(false);
    if (!hourly.allowed) {
      expect(hourly.scope).toBe('email');
      expect(hourly.retryAfterSeconds).toBeGreaterThan(3000);
      expect(hourly.retryAfterSeconds).toBeLessThanOrEqual(3600);
    }

    await flushRedis();
    fakeNow = start;
    const ipLimiter = new AuthRateLimiter(redis, () => fakeNow);
    for (let i = 0; i < 20; i += 1) {
      const decision = await ipLimiter.consumeSend(`ip-${i}@example.test`, '198.51.100.8');
      expect(decision.allowed).toBe(true);
    }
    const ipBlocked = await ipLimiter.consumeSend('ip-20@example.test', '198.51.100.8');
    expect(ipBlocked.allowed).toBe(false);
    if (!ipBlocked.allowed) {
      expect(ipBlocked.scope).toBe('ip');
      expect(ipBlocked.retryAfterSeconds).toBeGreaterThan(0);
      expect(ipBlocked.retryAfterSeconds).toBeLessThanOrEqual(3600);
    }
  });

  it('invalidates a login code after five failed attempts and requires a fresh code', async () => {
    const email = 'attempts@example.test';
    const code = await requestLoginCode(email);
    const wrong = code === '000000' ? '999999' : '000000';
    for (let i = 0; i < 5; i += 1) {
      const wrongResponse = await postVerify({ email, code: wrong });
      expect(wrongResponse.status).toBe(400);
      const body = (await wrongResponse.json()) as { error: { code: string } };
      expect(body.error.code).toBe('AUTH_CODE_INVALID');
    }
    const exhausted = await postVerify({ email, code });
    expect(exhausted.status).toBe(400);
    const exhaustedBody = (await exhausted.json()) as { error: { code: string; message: string } };
    expect(exhaustedBody.error.code).toBe('AUTH_CODE_INVALID');
    expect(exhaustedBody.error.message).toContain('错误次数过多');

    const verification = await pool.query<{ value: string }>(
      'SELECT value FROM verifications WHERE identifier = $1',
      [`sign-in-otp-${email}`],
    );
    // Better Auth removes the exhausted verification record once attempts reach 5.
    expect(verification.rows).toHaveLength(0);
    const usersBefore = await pool.query('SELECT count(*)::int AS count FROM users');
    expect(usersBefore.rows[0]?.count).toBe(0);

    await flushRedis();
    sink.clear();
    const freshCode = await requestLoginCode(email);
    const loginResponse = await postVerify({ email, code: freshCode });
    expect(loginResponse.status).toBe(200);
    const sessions = await pool.query('SELECT count(*)::int AS count FROM sessions');
    expect(sessions.rows[0]?.count).toBe(1);
  });

  it('denies suspended accounts without a session and treats deleted emails as new users', async () => {
    const email = 'status@example.test';
    const first = await login(email);
    await postLogout({ cookie: first.cookie });
    const userId = first.body.user.id as string;
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [userId]);

    await flushRedis();
    sink.clear();
    const suspendedCode = await requestLoginCode(email);
    const suspendedResponse = await postVerify({ email, code: suspendedCode });
    expect(suspendedResponse.status).toBe(403);
    const suspendedBody = (await suspendedResponse.json()) as { error: { code: string } };
    expect(suspendedBody.error.code).toBe('ACCOUNT_SUSPENDED');
    const sessionsAfterSuspended = await pool.query('SELECT count(*)::int AS count FROM sessions');
    expect(sessionsAfterSuspended.rows[0]?.count).toBe(0);

    await pool.query("UPDATE users SET status = 'deleted' WHERE id = $1", [userId]);
    await flushRedis();
    sink.clear();
    const deletedCode = await requestLoginCode(email);
    const deletedResponse = await postVerify({ email, code: deletedCode });
    expect(deletedResponse.status).toBe(200);
    const deletedBody = (await deletedResponse.json()) as { user: { id: string; status: string } };
    expect(deletedBody.user.id).not.toBe(userId);
    expect(deletedBody.user.status).toBe('active');
    const oldUser = await pool.query<{ email: string; status: string }>(
      'SELECT email, status FROM users WHERE id = $1',
      [userId],
    );
    expect(oldUser.rows[0]?.status).toBe('deleted');
    expect(oldUser.rows[0]?.email).toBe(`deleted+${userId}@deleted.invalid`);
  });

  it('slides sessions when under seven days remain, keeps cookie/DB expiry aligned, and logs out one or all devices', async () => {
    const email = 'sessions@example.test';
    const first = await login(email);
    const second = await login(email);
    const userId = first.body.user.id as string;

    const sessionsBefore = await pool.query<{ id: string; expires_at: Date }>(
      'SELECT id, expires_at FROM sessions WHERE user_id = $1 ORDER BY created_at',
      [userId],
    );
    expect(sessionsBefore.rows).toHaveLength(2);
    await pool.query(
      "UPDATE sessions SET expires_at = now() + interval '6 days' WHERE user_id = $1",
      [userId],
    );

    const renewed = await getMe({ cookie: first.cookie });
    expect(renewed.status).toBe(200);
    const renewedCookies = getSetCookies(renewed);
    expect(renewedCookies).toHaveLength(1);
    expect(renewedCookies[0]).toMatch(/Max-Age=2592000/i);
    const renewedTokenSource = renewedCookies[0] as string;
    const cookieHeader = renewedTokenSource;
    expect(cookieHeader).toMatch(/HttpOnly/i);
    expect(cookieHeader).toMatch(/Secure/i);
    expect(cookieHeader).toMatch(/SameSite=Lax/i);

    const sessionsAfter = await pool.query<{ expires_at: Date }>(
      'SELECT expires_at FROM sessions WHERE user_id = $1 ORDER BY expires_at DESC',
      [userId],
    );
    const newest = sessionsAfter.rows[0]?.expires_at.getTime() ?? 0;
    const oldest = sessionsAfter.rows[1]?.expires_at.getTime() ?? 0;
    expect(newest - Date.now()).toBeGreaterThan(29 * 24 * 3600 * 1000);
    expect(newest - Date.now()).toBeLessThanOrEqual(30 * 24 * 3600 * 1000 + 5000);
    expect(oldest - Date.now()).toBeLessThan(7 * 24 * 3600 * 1000);
    expect(Math.abs((newest - Date.now()) / 1000 - 2592000)).toBeLessThan(5);

    const noRenewal = await getMe({ cookie: first.cookie });
    expect(noRenewal.status).toBe(200);
    expect(noRenewal.headers.get('set-cookie')).toBeNull();

    const logoutResponse = await postLogout({ cookie: first.cookie });
    expect(logoutResponse.status).toBe(204);
    const clearCookie = getSetCookies(logoutResponse)[0] as string;
    expect(clearCookie).toMatch(/^session=/);
    expect(clearCookie).toMatch(/Max-Age=0/i);
    expect(clearCookie).toMatch(/Secure/i);
    expect((await getMe({ cookie: first.cookie })).status).toBe(401);
    expect((await getMe({ cookie: second.cookie })).status).toBe(200);

    const csrfMissing = await postLogoutAll({ cookie: second.cookie, origin: null });
    expect(csrfMissing.status).toBe(403);
    const csrfBody = (await csrfMissing.json()) as { error: { code: string } };
    expect(csrfBody.error.code).toBe('FORBIDDEN');
    expect((await getMe({ cookie: second.cookie })).status).toBe(200);

    const logoutAllResponse = await postLogoutAll({ cookie: second.cookie });
    expect(logoutAllResponse.status).toBe(204);
    expect(getSetCookies(logoutAllResponse)[0]).toMatch(/^session=/);
    expect((await getMe({ cookie: second.cookie })).status).toBe(401);
    const remaining = await pool.query(
      'SELECT count(*)::int AS count FROM sessions WHERE user_id = $1',
      [userId],
    );
    expect(remaining.rows[0]?.count).toBe(0);
    const auditActions = await pool.query<{ action: string }>('SELECT action FROM audit_logs');
    expect(auditActions.rows.map((row) => row.action)).toContain('auth.logout');
    expect(auditActions.rows.map((row) => row.action)).toContain('auth.logout_all');
  });

  it('reports SMTP failures explicitly, cleans up the code, and never logs secrets', async () => {
    const email = 'smtp-fail@example.test';
    sink.failNextRcpt();
    const response = await postEmailCode({ email, purpose: 'login' });
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('AUTH_SMTP_FAILED');
    const verifications = await pool.query('SELECT count(*)::int AS count FROM verifications');
    expect(verifications.rows[0]?.count).toBe(0);
    const users = await pool.query('SELECT count(*)::int AS count FROM users');
    expect(users.rows[0]?.count).toBe(0);

    const events = await readLogEvents();
    const failedEvent = events.find(
      (event) => event.event === 'auth.otp_send' && event.status === 'failed',
    );
    expect(failedEvent?.error_code).toBe('AUTH_SMTP_FAILED');
    expect(events.some((event) => event.event === 'http.request_failed')).toBe(true);
    const logText = logLines.join('');
    expect(logText).not.toContain(SMTP_PASSWORD);
    expect(logText).not.toContain('smtp-fail@example.test');

    const audit = await pool.query<{ metadata_json: Record<string, unknown> }>(
      "SELECT metadata_json FROM audit_logs WHERE action = 'auth.otp_send' ORDER BY created_at DESC LIMIT 1",
    );
    expect(audit.rows[0]?.metadata_json).toMatchObject({
      purpose: 'login',
      result: 'failed',
      error_code: 'AUTH_SMTP_FAILED',
    });
  });

  it('isolates delete_account codes from login codes and protects delete-code sending', async () => {
    const email = 'delete@example.test';
    const signedIn = await login(email);
    const userId = signedIn.body.user.id as string;

    const unauth = await postEmailCode({ email, purpose: 'delete_account' });
    expect(unauth.status).toBe(401);
    const wrongEmail = await postEmailCode({
      email: 'other@example.test',
      purpose: 'delete_account',
      cookie: signedIn.cookie,
    });
    expect(wrongEmail.status).toBe(403);
    expect(sink.messages).toHaveLength(1);

    await flushRedis();
    sink.clear();
    const deleteSend = await postEmailCode({
      email,
      purpose: 'delete_account',
      cookie: signedIn.cookie,
    });
    expect(deleteSend.status).toBe(204);
    const deleteCode = sink.lastCode();
    const deleteRows = await pool.query<{
      id: string;
      user_id: string;
      email: string;
      code_hash: string;
      status: string;
    }>('SELECT id, user_id, email, code_hash, status FROM account_deletion_codes');
    expect(deleteRows.rows).toHaveLength(1);
    expect(deleteRows.rows[0]).toMatchObject({
      user_id: userId,
      email,
      status: 'pending',
    });
    expect(deleteRows.rows[0]?.code_hash).not.toContain(deleteCode);
    const deletionVerifications = await pool.query(
      "SELECT count(*)::int AS count FROM verifications WHERE identifier LIKE 'sign-in-otp-%'",
    );
    expect(deletionVerifications.rows[0]?.count).toBe(0);

    await flushRedis();
    sink.clear();
    const loginCode = await requestLoginCode(email);
    await expect(
      verifyAccountDeletionCode({ userId, email, code: loginCode }),
    ).rejects.toMatchObject({
      code: 'ACCOUNT_DELETE_CONFIRMATION_INVALID',
      status: 400,
    });
    const stillPending = await pool.query<{ status: string }>(
      'SELECT status FROM account_deletion_codes',
    );
    expect(stillPending.rows[0]?.status).toBe('pending');

    const loginWithDeleteCode = await postVerify({ email, code: deleteCode });
    expect(loginWithDeleteCode.status).toBe(400);
    const isolationBody = (await loginWithDeleteCode.json()) as { error: { code: string } };
    expect(isolationBody.error.code).toBe('AUTH_CODE_INVALID');
    const loginWithLoginCode = await postVerify({ email, code: loginCode });
    expect(loginWithLoginCode.status).toBe(200);

    const verified = await verifyAccountDeletionCode({ userId, email, code: deleteCode });
    expect(verified.codeId).toBe(deleteRows.rows[0]?.id);
    const usedRow = await pool.query<{ status: string }>(
      'SELECT status FROM account_deletion_codes',
    );
    expect(usedRow.rows[0]?.status).toBe('used');
  });

  it('syncs admin role from ADMIN_EMAILS on login', async () => {
    const email = 'admin@example.test';
    const adminLogin = await login(email);
    expect(adminLogin.body.user.role).toBe('admin');

    process.env.ADMIN_EMAILS = '';
    resetServerConfigCacheForTests();
    resetAuthForTests();
    await flushRedis();
    sink.clear();
    const userLogin = await login(email);
    expect(userLogin.body.user.role).toBe('user');
    expect(userLogin.body.user.id).toBe(adminLogin.body.user.id);

    process.env.ADMIN_EMAILS = 'admin@example.test';
    resetServerConfigCacheForTests();
    resetAuthForTests();
  });

  it('fails explicitly without SMTP configuration instead of faking delivery', async () => {
    const email = 'no-smtp@example.test';
    const saved = {
      host: process.env.ALIYUN_SMTP_HOST,
      port: process.env.ALIYUN_SMTP_PORT,
      secure: process.env.ALIYUN_SMTP_SECURE,
      user: process.env.ALIYUN_SMTP_USER,
      password: process.env.ALIYUN_SMTP_PASSWORD,
      from: process.env.MAIL_FROM,
    };
    process.env.ALIYUN_SMTP_HOST = '';
    process.env.ALIYUN_SMTP_PORT = '465';
    process.env.ALIYUN_SMTP_SECURE = 'true';
    process.env.ALIYUN_SMTP_USER = '';
    process.env.ALIYUN_SMTP_PASSWORD = '';
    process.env.MAIL_FROM = '';
    resetServerConfigCacheForTests();
    resetAuthForTests();
    try {
      const response = await postEmailCode({ email, purpose: 'login' });
      expect(response.status).toBe(503);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe('AUTH_SMTP_FAILED');
      const verifications = await pool.query('SELECT count(*)::int AS count FROM verifications');
      expect(verifications.rows[0]?.count).toBe(0);
    } finally {
      process.env.ALIYUN_SMTP_HOST = saved.host;
      process.env.ALIYUN_SMTP_PORT = saved.port;
      process.env.ALIYUN_SMTP_SECURE = saved.secure;
      process.env.ALIYUN_SMTP_USER = saved.user;
      process.env.ALIYUN_SMTP_PASSWORD = saved.password;
      process.env.MAIL_FROM = saved.from;
      resetServerConfigCacheForTests();
      resetAuthForTests();
    }
  });

  it('keeps the public health route working alongside auth routes', async () => {
    const response = await healthRoute(new Request(`${ORIGIN}/api/v1/health`, { method: 'GET' }));
    expect(response.status).toBe(200);
  });
});
