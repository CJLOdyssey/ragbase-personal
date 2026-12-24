import { existsSync } from 'node:fs';
import type { DestinationStream } from 'pino';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as registerRoute } from '@/app/api/v1/auth/register/route';
import { POST as passwordLoginRoute } from '@/app/api/v1/auth/login/password/route';
import { POST as resetVerifyRoute } from '@/app/api/v1/auth/password-reset/verify/route';
import { POST as passwordResetRoute } from '@/app/api/v1/auth/password-reset/route';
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
const STRONG_PASSWORD = 'correct-horse-battery-42';
const NEW_PASSWORD = 'another-strong-pass-99';

type Purpose = 'login' | 'register' | 'reset_password' | 'delete_account';

let sink: SmtpSink;
let pool: Pool;
let logLines: string[] = [];

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

function getSetCookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

function findCookiePair(response: Response, name: string): string {
  const cookie = getSetCookies(response).find((item) => item.startsWith(`${name}=`));
  if (!cookie) {
    throw new Error(`Response did not set ${name} cookie`);
  }
  return cookie.split(';')[0] as string;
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
  purpose: Purpose;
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

async function postVerify(input: {
  email: string;
  code: string;
  ip?: string;
  origin?: string | null;
}) {
  return verifyEmailCodeRoute(
    makeRequest('/api/v1/auth/verify', {
      body: { email: input.email, code: input.code },
      ip: input.ip,
      origin: input.origin,
    }),
  );
}

async function postRegister(input: {
  email: string;
  password: string;
  code: string;
  ip?: string;
  origin?: string | null;
}) {
  return registerRoute(
    makeRequest('/api/v1/auth/register', {
      body: { email: input.email, password: input.password, code: input.code },
      ip: input.ip,
      origin: input.origin,
    }),
  );
}

async function postPasswordLogin(input: {
  email: string;
  password: string;
  ip?: string;
  origin?: string | null;
}) {
  return passwordLoginRoute(
    makeRequest('/api/v1/auth/login/password', {
      body: { email: input.email, password: input.password },
      ip: input.ip,
      origin: input.origin,
    }),
  );
}

async function postResetVerify(input: {
  email: string;
  code: string;
  ip?: string;
  origin?: string | null;
}) {
  return resetVerifyRoute(
    makeRequest('/api/v1/auth/password-reset/verify', {
      body: { email: input.email, code: input.code },
      ip: input.ip,
      origin: input.origin,
    }),
  );
}

async function postPasswordReset(input: {
  password: string;
  cookie?: string;
  ip?: string;
  origin?: string | null;
}) {
  return passwordResetRoute(
    makeRequest('/api/v1/auth/password-reset', {
      body: { password: input.password },
      cookie: input.cookie,
      ip: input.ip,
      origin: input.origin,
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

async function requestCode(email: string, purpose: Purpose, ip = TEST_IP): Promise<string> {
  await flushRedis();
  sink.clear();
  const response = await postEmailCode({ email, purpose, ip });
  expect(response.status).toBe(204);
  return sink.lastCode();
}

async function register(
  email: string,
  password = STRONG_PASSWORD,
): Promise<{
  response: Response;
  cookie: string;
  userId: string;
  body: { user: { id: string; email: string } };
}> {
  const code = await requestCode(email, 'register');
  const response = await postRegister({ email, password, code });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { user: { id: string; email: string } };
  return { response, cookie: sessionCookiePair(response), userId: body.user.id, body };
}

async function loginWithCode(
  email: string,
  options: { ip?: string } = {},
): Promise<{
  response: Response;
  cookie: string;
  body: { user: Record<string, unknown> };
  code: string;
}> {
  const code = await requestCode(email, 'login', options.ip);
  const response = await postVerify({ email, code, ip: options.ip });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: Record<string, unknown> };
  return { response, cookie: sessionCookiePair(response), body, code };
}

async function loginWithPassword(email: string, password = STRONG_PASSWORD, ip?: string) {
  await flushRedis();
  const response = await postPasswordLogin({ email, password, ip });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: Record<string, unknown> };
  return { response, cookie: sessionCookiePair(response), body };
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
  process.env.AUTH_ALLOWED_EMAILS = '';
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
  await pool.query(
    'TRUNCATE users, verifications, audit_logs, auth_email_codes, account_deletion_codes RESTART IDENTITY CASCADE',
  );
  await flushRedis();
  sink.clear();
  logLines.length = 0;
});

describe('authentication backend', () => {
  it('registers a new account with a purpose-bound code, secure session defaults and audit logs', async () => {
    const email = 'New.User@Example.Test';
    const sendResponse = await postEmailCode({ email, purpose: 'register' });
    expect(sendResponse.status).toBe(204);
    expect(await sendResponse.text()).toBe('');
    expect(sendResponse.headers.get('x-request-id')).toBeTruthy();
    expect(sendResponse.headers.get('cache-control')).toBe('no-store');

    const code = sink.lastCode();
    const codeRows = await pool.query<{
      email: string;
      purpose: string;
      code_hash: string;
      status: string;
      expires_at: Date;
    }>('SELECT email, purpose, code_hash, status, expires_at FROM auth_email_codes');
    expect(codeRows.rows).toHaveLength(1);
    expect(codeRows.rows[0]).toMatchObject({
      email: 'new.user@example.test',
      purpose: 'register',
      status: 'pending',
    });
    expect(codeRows.rows[0]?.code_hash).not.toContain(code);
    expect(codeRows.rows[0]?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect((codeRows.rows[0]?.expires_at.getTime() ?? 0) - Date.now()).toBeGreaterThan(
      9 * 60 * 1000,
    );

    const registerResponse = await postRegister({ email, password: STRONG_PASSWORD, code });
    expect(registerResponse.status).toBe(201);
    const registerBody = (await registerResponse.json()) as {
      user: {
        id: string;
        email: string;
        display_name: string;
        role: string;
        status: string;
        created_at: string;
      };
    };
    expect(registerBody.user).toMatchObject({
      email: 'new.user@example.test',
      display_name: 'new.user',
      role: 'user',
      status: 'active',
    });
    expect(registerBody.user.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(Number.isFinite(Date.parse(registerBody.user.created_at))).toBe(true);

    const setCookies = getSetCookies(registerResponse);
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

    const accounts = await pool.query<{
      provider_id: string;
      account_id: string;
      password: string;
    }>('SELECT provider_id, account_id, password FROM accounts WHERE user_id = $1', [
      registerBody.user.id,
    ]);
    expect(accounts.rows).toHaveLength(1);
    expect(accounts.rows[0]?.provider_id).toBe('credential');
    expect(accounts.rows[0]?.account_id).toBe(registerBody.user.id);
    expect(accounts.rows[0]?.password).not.toBe(STRONG_PASSWORD);
    expect(accounts.rows[0]?.password).not.toContain(STRONG_PASSWORD);

    const usedCode = await pool.query<{ status: string; consumed_at: Date | null }>(
      'SELECT status, consumed_at FROM auth_email_codes',
    );
    expect(usedCode.rows[0]?.status).toBe('used');
    expect(usedCode.rows[0]?.consumed_at).not.toBeNull();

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
    expect(cookieHeader.split(';')[0]).not.toBe(
      `session=${sessions.rows[0]?.token ?? '__never__'}`,
    );

    const auditRows = await pool.query<{ action: string; metadata_json: Record<string, unknown> }>(
      'SELECT action, metadata_json FROM audit_logs ORDER BY created_at',
    );
    expect(auditRows.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['auth.otp_send', 'auth.register', 'auth.login']),
    );
    expect(auditRows.rows.find((row) => row.action === 'auth.login')?.metadata_json).toMatchObject({
      result: 'success',
      method: 'register',
    });

    const meResponse = await getMe({ cookie: sessionCookiePair(registerResponse) });
    expect(meResponse.status).toBe(200);
    expect(await meResponse.json()).toEqual(registerBody.user);

    const logText = logLines.join('');
    expect(logText).toContain('"event":"auth.register"');
    expect(logText).toContain('"event":"auth.login"');
    expect(logText).not.toContain(code);
    expect(logText).not.toContain('new.user@example.test');
    expect(logText).not.toContain(STRONG_PASSWORD);
    expect(logText).not.toContain(SMTP_PASSWORD);
    expect(logText).not.toContain(sessions.rows[0]?.token ?? '__never__');
  });

  it('keeps registration atomic and enforces password policy, code validity and duplicate-email rules', async () => {
    const email = 'policy@example.test';
    const code = await requestCode(email, 'register');

    const weak = await postRegister({ email, password: 'short-pass', code });
    expect(weak.status).toBe(400);
    expect(((await weak.json()) as ErrorBody).error).toMatchObject({
      code: 'PASSWORD_POLICY_VIOLATION',
      details: { reason: 'too_short' },
    });

    const wrongCode = await postRegister({
      email,
      password: STRONG_PASSWORD,
      code: code === '000000' ? '999999' : '000000',
    });
    expect(wrongCode.status).toBe(400);
    expect(((await wrongCode.json()) as ErrorBody).error.code).toBe('AUTH_CODE_INVALID');
    expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0]?.count).toBe(0);
    expect((await pool.query('SELECT count(*)::int AS count FROM accounts')).rows[0]?.count).toBe(
      0,
    );

    const missingOrigin = await postRegister({
      email,
      password: STRONG_PASSWORD,
      code,
      origin: null,
    });
    expect(missingOrigin.status).toBe(403);

    const ok = await postRegister({ email, password: email, code });
    expect(ok.status).toBe(400);
    expect(((await ok.json()) as ErrorBody).error.details).toEqual({ reason: 'same_as_email' });

    const created = await postRegister({ email, password: STRONG_PASSWORD, code });
    expect(created.status).toBe(201);

    await flushRedis();
    sink.clear();
    const duplicateSend = await postEmailCode({ email, purpose: 'register' });
    expect(duplicateSend.status).toBe(409);
    expect(((await duplicateSend.json()) as ErrorBody).error.code).toBe('EMAIL_ALREADY_REGISTERED');
    expect(sink.messages).toHaveLength(0);

    const duplicateRegister = await postRegister({ email, password: STRONG_PASSWORD, code });
    expect(duplicateRegister.status).toBe(409);
    expect(((await duplicateRegister.json()) as ErrorBody).error.code).toBe(
      'EMAIL_ALREADY_REGISTERED',
    );
    expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0]?.count).toBe(1);
  });

  it('only logs in registered accounts with verification codes and never auto-creates unknown emails', async () => {
    const unknown = 'never@example.test';
    await flushRedis();
    sink.clear();
    const unknownSend = await postEmailCode({ email: unknown, purpose: 'login' });
    expect(unknownSend.status).toBe(404);
    const unknownSendBody = (await unknownSend.json()) as ErrorBody;
    expect(unknownSendBody.error.code).toBe('AUTH_ACCOUNT_NOT_FOUND');
    expect(unknownSendBody.error.message).toBe('该邮箱尚未注册，请先注册');
    expect(sink.messages).toHaveLength(0);

    const unknownVerify = await postVerify({ email: unknown, code: '123456' });
    expect(unknownVerify.status).toBe(404);
    expect(((await unknownVerify.json()) as ErrorBody).error.code).toBe('AUTH_ACCOUNT_NOT_FOUND');
    expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0]?.count).toBe(0);

    const email = 'existing@example.test';
    const registered = await register(email);
    await postLogout({ cookie: registered.cookie });

    const first = await loginWithCode(email);
    expect(first.body.user.id).toBe(registered.userId);
    const auditRows = await pool.query<{ metadata_json: Record<string, unknown> }>(
      "SELECT metadata_json FROM audit_logs WHERE action = 'auth.login' ORDER BY created_at DESC LIMIT 1",
    );
    expect(auditRows.rows[0]?.metadata_json).toMatchObject({ result: 'success', method: 'otp' });
    expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0]?.count).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS count FROM sessions')).rows[0]?.count).toBe(
      1,
    );

    await flushRedis();
    sink.clear();
    const code = await requestCode(email, 'login');
    await postLogout({ cookie: first.cookie });
    await pool.query(
      "UPDATE verifications SET expires_at = now() - interval '1 minute' WHERE identifier = $1",
      [`sign-in-otp-${email}`],
    );
    const expired = await postVerify({ email, code });
    expect(expired.status).toBe(400);
    expect(((await expired.json()) as ErrorBody).error.code).toBe('AUTH_CODE_EXPIRED');

    const attemptCode = await requestCode(email, 'login');
    const wrong = attemptCode === '000000' ? '999999' : '000000';
    for (let i = 0; i < 5; i += 1) {
      const wrongResponse = await postVerify({ email, code: wrong });
      expect(wrongResponse.status).toBe(400);
      expect(((await wrongResponse.json()) as ErrorBody).error.code).toBe('AUTH_CODE_INVALID');
    }
    const exhausted = await postVerify({ email, code: attemptCode });
    expect(exhausted.status).toBe(400);
    const exhaustedBody = (await exhausted.json()) as ErrorBody;
    expect(exhaustedBody.error.code).toBe('AUTH_CODE_INVALID');
    expect(exhaustedBody.error.message).toContain('错误次数过多');
  });

  it('rejects suspended accounts on both login methods and releases deleted emails for registration', async () => {
    const email = 'status@example.test';
    const registered = await register(email);
    await postLogout({ cookie: registered.cookie });
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [registered.userId]);

    await flushRedis();
    sink.clear();
    const suspendedSend = await postEmailCode({ email, purpose: 'login' });
    expect(suspendedSend.status).toBe(204);
    const code = sink.lastCode();
    const suspendedVerify = await postVerify({ email, code });
    expect(suspendedVerify.status).toBe(403);
    expect(((await suspendedVerify.json()) as ErrorBody).error.code).toBe('ACCOUNT_SUSPENDED');

    const suspendedPassword = await postPasswordLogin({ email, password: STRONG_PASSWORD });
    expect(suspendedPassword.status).toBe(403);
    expect(((await suspendedPassword.json()) as ErrorBody).error.code).toBe('ACCOUNT_SUSPENDED');
    expect((await pool.query('SELECT count(*)::int AS count FROM sessions')).rows[0]?.count).toBe(
      0,
    );

    // Simulate a legacy deleted row that still holds the original email.
    await pool.query(
      "UPDATE users SET status = 'deleted', deleted_at = now(), display_name = NULL WHERE id = $1",
      [registered.userId],
    );
    await flushRedis();
    sink.clear();
    const deletedLoginSend = await postEmailCode({ email, purpose: 'login' });
    expect(deletedLoginSend.status).toBe(404);
    expect(((await deletedLoginSend.json()) as ErrorBody).error.code).toBe(
      'AUTH_ACCOUNT_NOT_FOUND',
    );

    const reRegisterCode = await requestCode(email, 'register');
    const oldUser = await pool.query<{ email: string; status: string }>(
      'SELECT email, status FROM users WHERE id = $1',
      [registered.userId],
    );
    expect(oldUser.rows[0]?.status).toBe('deleted');
    expect(oldUser.rows[0]?.email).toBe(`deleted+${registered.userId}@deleted.invalid`);

    const reRegistered = await postRegister({
      email,
      password: NEW_PASSWORD,
      code: reRegisterCode,
    });
    expect(reRegistered.status).toBe(201);
    const reBody = (await reRegistered.json()) as { user: { id: string; status: string } };
    expect(reBody.user.id).not.toBe(registered.userId);
    expect(reBody.user.status).toBe('active');
  });

  it('logs in with password, maps wrong credentials and blocks after five failures per email', async () => {
    const email = 'password-login@example.test';
    const registered = await register(email);
    await postLogout({ cookie: registered.cookie });

    await flushRedis();
    const wrong = await postPasswordLogin({ email, password: 'wrong-password-123' });
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as ErrorBody).error).toMatchObject({
      code: 'AUTH_INVALID_CREDENTIALS',
      message: '邮箱或密码不正确',
    });

    await flushRedis();
    for (let i = 0; i < 5; i += 1) {
      const failure = await postPasswordLogin({ email, password: 'wrong-password-123' });
      expect(failure.status).toBe(401);
    }
    const limited = await postPasswordLogin({ email, password: STRONG_PASSWORD });
    expect(limited.status).toBe(429);
    const limitedBody = (await limited.json()) as ErrorBody;
    expect(limitedBody.error.code).toBe('AUTH_LOGIN_RATE_LIMITED');
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(limitedBody.error.details?.retry_after_seconds).toBe(
      Number(limited.headers.get('Retry-After')),
    );

    const loggedIn = await loginWithPassword(email);
    expect(loggedIn.body.user.id).toBe(registered.userId);
    const auditRows = await pool.query<{ metadata_json: Record<string, unknown> }>(
      "SELECT metadata_json FROM audit_logs WHERE action = 'auth.login' ORDER BY created_at DESC LIMIT 1",
    );
    expect(auditRows.rows[0]?.metadata_json).toMatchObject({
      result: 'success',
      method: 'password',
    });

    const crossOrigin = await postPasswordLogin({
      email,
      password: STRONG_PASSWORD,
      origin: 'https://evil.example',
    });
    expect(crossOrigin.status).toBe(403);
  });

  it('resets password with a one-time HttpOnly ticket, revokes all sessions and rejects ticket reuse', async () => {
    const email = 'reset@example.test';
    const sessionA = await register(email);
    const sessionB = await loginWithPassword(email);
    expect((await getMe({ cookie: sessionA.cookie })).status).toBe(200);

    await flushRedis();
    sink.clear();
    const sendReset = await postEmailCode({ email, purpose: 'reset_password' });
    expect(sendReset.status).toBe(204);
    expect(sink.messages).toHaveLength(1);
    const code = sink.lastCode();
    const resetRows = await pool.query<{ purpose: string; status: string }>(
      'SELECT purpose, status FROM auth_email_codes WHERE email = $1',
      [email],
    );
    expect(
      resetRows.rows.some((row) => row.purpose === 'reset_password' && row.status === 'pending'),
    ).toBe(true);

    const verifyResponse = await postResetVerify({ email, code });
    expect(verifyResponse.status).toBe(200);
    expect(await verifyResponse.json()).toEqual({ expires_in: 600 });
    const ticketCookies = getSetCookies(verifyResponse);
    const ticketCookie = ticketCookies.find((item) => item.startsWith('reset_ticket=')) as string;
    expect(ticketCookie).toMatch(/HttpOnly/i);
    expect(ticketCookie).toMatch(/Secure/i);
    expect(ticketCookie).toMatch(/SameSite=Strict/i);
    expect(ticketCookie).toMatch(/Path=\/api\/v1\/auth\/password-reset/i);
    expect(ticketCookie).toMatch(/Max-Age=600/i);
    const ticketPair = ticketCookie.split(';')[0] as string;

    const stored = await pool.query<{ ticket_hash: string; user_id: string; status: string }>(
      'SELECT ticket_hash, user_id, status FROM auth_email_codes WHERE purpose = $1',
      ['reset_password'],
    );
    const ticketValue = ticketPair.slice('reset_ticket='.length);
    expect(stored.rows[0]).toMatchObject({ user_id: sessionA.userId, status: 'verified' });
    expect(stored.rows[0]?.ticket_hash).not.toBe(ticketValue);
    expect(stored.rows[0]?.ticket_hash).toMatch(/^[0-9a-f]{64}$/);

    const missingOrigin = await postPasswordReset({
      password: NEW_PASSWORD,
      cookie: ticketPair,
      origin: null,
    });
    expect(missingOrigin.status).toBe(403);

    const shortReset = await postPasswordReset({ password: 'short', cookie: ticketPair });
    expect(shortReset.status).toBe(400);
    expect(((await shortReset.json()) as ErrorBody).error).toMatchObject({
      code: 'PASSWORD_POLICY_VIOLATION',
      details: { reason: 'too_short' },
    });

    const resetResponse = await postPasswordReset({ password: NEW_PASSWORD, cookie: ticketPair });
    expect(resetResponse.status).toBe(204);
    const resetCookies = getSetCookies(resetResponse);
    expect(
      resetCookies.some((item) => item.startsWith('reset_ticket=;') && /Max-Age=0/i.test(item)),
    ).toBe(true);
    expect(
      resetCookies.some((item) => item.startsWith('session=;') && /Max-Age=0/i.test(item)),
    ).toBe(true);
    expect((await getMe({ cookie: sessionA.cookie })).status).toBe(401);
    expect((await getMe({ cookie: sessionB.cookie })).status).toBe(401);
    expect((await pool.query('SELECT count(*)::int AS count FROM sessions')).rows[0]?.count).toBe(
      0,
    );

    const used = await pool.query<{ status: string; consumed_at: Date | null }>(
      "SELECT status, consumed_at FROM auth_email_codes WHERE purpose = 'reset_password'",
    );
    expect(used.rows[0]?.status).toBe('used');
    expect(used.rows[0]?.consumed_at).not.toBeNull();

    await flushRedis();
    const oldLogin = await postPasswordLogin({ email, password: STRONG_PASSWORD });
    expect(oldLogin.status).toBe(401);
    const newLogin = await loginWithPassword(email, NEW_PASSWORD);
    expect(newLogin.body.user.id).toBe(sessionA.userId);

    const reused = await postPasswordReset({
      password: 'third-strong-pass-77',
      cookie: ticketPair,
    });
    expect(reused.status).toBe(400);
    expect(((await reused.json()) as ErrorBody).error.code).toBe('RESET_TICKET_INVALID');
    const missingTicket = await postPasswordReset({ password: 'third-strong-pass-77' });
    expect(missingTicket.status).toBe(400);
    expect(((await missingTicket.json()) as ErrorBody).error.code).toBe('RESET_TICKET_INVALID');
  });

  it('keeps reset requests non-enumerating and invalidates expired tickets', async () => {
    const unknown = 'missing-reset@example.test';
    await flushRedis();
    sink.clear();
    const unknownSend = await postEmailCode({ email: unknown, purpose: 'reset_password' });
    expect(unknownSend.status).toBe(204);
    expect(sink.messages).toHaveLength(0);
    const unknownVerify = await postResetVerify({ email: unknown, code: '123456' });
    expect(unknownVerify.status).toBe(400);
    expect(((await unknownVerify.json()) as ErrorBody).error.code).toBe('AUTH_CODE_INVALID');

    const email = 'expired-ticket@example.test';
    const registered = await register(email);
    await postLogout({ cookie: registered.cookie });
    const code = await requestCode(email, 'reset_password');
    const verifyResponse = await postResetVerify({ email, code });
    expect(verifyResponse.status).toBe(200);
    const ticketPair = findCookiePair(verifyResponse, 'reset_ticket');
    await pool.query(
      "UPDATE auth_email_codes SET ticket_expires_at = now() - interval '1 minute' WHERE purpose = 'reset_password'",
    );
    const expired = await postPasswordReset({ password: NEW_PASSWORD, cookie: ticketPair });
    expect(expired.status).toBe(400);
    expect(((await expired.json()) as ErrorBody).error.code).toBe('RESET_TICKET_INVALID');
    expect((await pool.query('SELECT count(*)::int AS count FROM sessions')).rows[0]?.count).toBe(
      0,
    );
  });

  it('enforces send cooldown and hourly email/IP limits with retry metadata', async () => {
    const email = 'rate@example.test';
    await register(email);
    await flushRedis();
    sink.clear();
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

  it('slides sessions when under seven days remain, keeps cookie/DB expiry aligned, and logs out one or all devices', async () => {
    const email = 'sessions@example.test';
    const first = await register(email);
    const second = await loginWithPassword(email);
    const userId = first.userId;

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
    expect(renewedCookies[0]).toMatch(/HttpOnly/i);
    expect(renewedCookies[0]).toMatch(/Secure/i);
    expect(renewedCookies[0]).toMatch(/SameSite=Lax/i);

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
    expect(((await csrfMissing.json()) as ErrorBody).error.code).toBe('FORBIDDEN');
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
    await register(email);
    await flushRedis();
    sink.clear();
    sink.failNextRcpt();
    const response = await postEmailCode({ email, purpose: 'login' });
    expect(response.status).toBe(503);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.code).toBe('AUTH_SMTP_FAILED');
    const verifications = await pool.query('SELECT count(*)::int AS count FROM verifications');
    expect(verifications.rows[0]?.count).toBe(0);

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

    const registerEmail = 'smtp-register@example.test';
    await flushRedis();
    sink.clear();
    sink.failNextRcpt();
    const registerSend = await postEmailCode({ email: registerEmail, purpose: 'register' });
    expect(registerSend.status).toBe(503);
    const registerRows = await pool.query<{ status: string }>(
      'SELECT status FROM auth_email_codes WHERE email = $1',
      [registerEmail],
    );
    expect(registerRows.rows[0]?.status).toBe('revoked');
  });

  it('isolates delete_account codes from login codes and protects delete-code sending', async () => {
    const email = 'delete@example.test';
    const signedIn = await register(email);
    const userId = signedIn.userId;

    const unauth = await postEmailCode({ email, purpose: 'delete_account' });
    expect(unauth.status).toBe(401);
    const wrongEmail = await postEmailCode({
      email: 'other@example.test',
      purpose: 'delete_account',
      cookie: signedIn.cookie,
    });
    expect(wrongEmail.status).toBe(403);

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

    const loginCode = await requestCode(email, 'login');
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
    expect(((await loginWithDeleteCode.json()) as ErrorBody).error.code).toBe('AUTH_CODE_INVALID');
    const loginWithLoginCode = await postVerify({ email, code: loginCode });
    expect(loginWithLoginCode.status).toBe(200);

    const verified = await verifyAccountDeletionCode({ userId, email, code: deleteCode });
    expect(verified.codeId).toBe(deleteRows.rows[0]?.id);
    const usedRow = await pool.query<{ status: string }>(
      'SELECT status FROM account_deletion_codes',
    );
    expect(usedRow.rows[0]?.status).toBe('used');
  });

  it('syncs admin role from ADMIN_EMAILS on login and preserves the account id', async () => {
    const email = 'admin@example.test';
    const adminRegistered = await register(email);
    await postLogout({ cookie: adminRegistered.cookie });
    const adminLogin = await loginWithCode(email);
    expect(adminLogin.body.user.role).toBe('admin');
    expect(adminLogin.body.user.id).toBe(adminRegistered.userId);

    process.env.ADMIN_EMAILS = '';
    resetServerConfigCacheForTests();
    resetAuthForTests();
    await flushRedis();
    sink.clear();
    const userLogin = await loginWithCode(email);
    expect(userLogin.body.user.role).toBe('user');
    expect(userLogin.body.user.id).toBe(adminRegistered.userId);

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
      const response = await postEmailCode({ email, purpose: 'register' });
      expect(response.status).toBe(503);
      const body = (await response.json()) as ErrorBody;
      expect(body.error.code).toBe('AUTH_SMTP_FAILED');
      const rows = await pool.query<{ status: string }>(
        'SELECT status FROM auth_email_codes WHERE email = $1',
        [email],
      );
      expect(rows.rows[0]?.status).toBe('revoked');
      expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0]?.count).toBe(0);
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
