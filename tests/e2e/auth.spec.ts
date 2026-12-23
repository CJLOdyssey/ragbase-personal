import { spawn, type ChildProcess } from 'node:child_process';
import { openSync } from 'node:fs';
import Redis from 'ioredis';
import pg from 'pg';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { SmtpSink } from '../support/smtp_sink';

process.loadEnvFile('config/.env.local');

const PORT = Number(process.env.E2E_PORT ?? 3103);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const FIXED_TIME = new Date('2026-12-22T12:00:00+08:00');

let server: ChildProcess | undefined;
let sink: SmtpSink;
let pool: pg.Pool;
let redis: Redis;
let serverLogFd = -1;
const createdEmails = new Set<string>();

function makeEmail(prefix: string): string {
  const email = `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`;
  createdEmails.add(email);
  return email;
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`server did not become ready: ${url}`);
}

async function flushRedis(): Promise<void> {
  await redis.flushdb();
}

async function apiSendCode(email: string, ip: string): Promise<Response> {
  return fetch(`${ORIGIN}/api/v1/auth/email-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-real-ip': ip },
    body: JSON.stringify({ email, purpose: 'login' }),
  });
}

async function apiVerify(email: string, code: string, ip: string): Promise<Response> {
  return fetch(`${ORIGIN}/api/v1/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-real-ip': ip },
    body: JSON.stringify({ email, code }),
  });
}

async function cleanupCreatedAccounts(): Promise<void> {
  for (const email of createdEmails) {
    const users = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      email,
    ]);
    for (const user of users.rows) {
      for (const table of [
        'memory_settings',
        'memories',
        'model_bindings',
        'model_services',
        'models',
        'retrieval_logs',
        'usage_events',
        'feedbacks',
        'chat_sessions',
        'user_settings',
        'sessions',
        'accounts',
        'account_deletion_codes',
        'backup_jobs',
        'cleanup_jobs',
        'idempotency_keys',
        'collections',
        'documents',
        'chunks',
        'import_jobs',
        'knowledge_bases',
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE user_id = $1`, [user.id]);
      }
      await pool.query('UPDATE site_config SET updated_by = NULL WHERE updated_by = $1', [user.id]);
      await pool.query('DELETE FROM audit_logs WHERE actor_user_id = $1', [user.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    }
    await pool.query('DELETE FROM verifications WHERE identifier LIKE $1', [`%${email}`]);
    await pool.query('DELETE FROM audit_logs WHERE metadata_json::text LIKE $1', [`%${email}%`]);
    createdEmails.delete(email);
  }
}

async function hasSessionCookie(context: BrowserContext): Promise<boolean> {
  const cookies = await context.cookies();
  return cookies.some((cookie) => cookie.name === 'session' || cookie.name === '__Secure-session');
}

async function assertNoSessionCookie(context: BrowserContext): Promise<void> {
  const cookies = await context.cookies();
  expect(
    cookies.filter((cookie) => cookie.name === 'session' || cookie.name === '__Secure-session'),
  ).toEqual([]);
}

async function openLogin(page: Page, path = '/login'): Promise<void> {
  await page.goto(`${ORIGIN}${path}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#authEmail');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const dbUrl = new URL(process.env.DATABASE_URL ?? '');
  const redisUrl = new URL(process.env.REDIS_URL ?? '');
  redisUrl.pathname = '/15';

  sink = new SmtpSink();
  await sink.start();
  pool = new pg.Pool({ connectionString: dbUrl.toString() });
  redis = new Redis(redisUrl.toString());

  serverLogFd = openSync('output/e2e_auth_server.log', 'w');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(PORT),
      PUBLIC_BASE_URL: ORIGIN,
      APP_NAME: 'FastGPT',
      DATABASE_URL: dbUrl.toString(),
      REDIS_URL: redisUrl.toString(),
      SESSION_SECRET: 'e2e-auth-session-secret-0123456789abcdef',
      APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
      ADMIN_EMAILS: 'admin@acme.com',
      ALIYUN_SMTP_HOST: '127.0.0.1',
      ALIYUN_SMTP_PORT: String(sink.port),
      ALIYUN_SMTP_SECURE: 'false',
      ALIYUN_SMTP_USER: 'test-user',
      ALIYUN_SMTP_PASSWORD: 'test-smtp-password',
      MAIL_FROM: 'RagBase <no-reply@example.test>',
      AI_PRIMARY_PROVIDER: '',
      AI_PRIMARY_BASE_URL: '',
      AI_PRIMARY_CHAT_MODEL: '',
      AI_PRIMARY_API_KEY: '',
      AI_EMBEDDING_PROVIDER: '',
      AI_EMBEDDING_BASE_URL: '',
      AI_EMBEDDING_MODEL: '',
      AI_EMBEDDING_API_KEY: '',
      AI_FALLBACK_PROVIDER: '',
      AI_FALLBACK_BASE_URL: '',
      AI_FALLBACK_CHAT_MODEL: '',
      AI_FALLBACK_API_KEY: '',
      AI_FALLBACK_ENABLED: 'false',
      OSS_REGION: '',
      OSS_ENDPOINT: '',
      OSS_BUCKET: '',
      OSS_ACCESS_KEY_ID: '',
      OSS_ACCESS_KEY_SECRET: '',
      ALIYUN_OSS_REGION: '',
      ALIYUN_OSS_ENDPOINT: '',
      ALIYUN_OSS_BUCKET: '',
      ALIYUN_OSS_ACCESS_KEY_ID: '',
      ALIYUN_OSS_ACCESS_KEY_SECRET: '',
    },
    stdio: ['ignore', serverLogFd, serverLogFd],
  });
  await waitForServer(`${ORIGIN}/api/v1/health`, 30_000);
  await flushRedis();
});

test.afterAll(async () => {
  try {
    await pool?.query('UPDATE site_config SET announcement = NULL');
    await cleanupCreatedAccounts();
    await flushRedis();
  } finally {
    await redis?.quit().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    await sink?.close().catch(() => undefined);
    server?.kill('SIGTERM');
    if (serverLogFd >= 0) {
      const { closeSync } = await import('node:fs');
      closeSync(serverLogFd);
    }
  }
});

test('validates email and requires agreement before requesting a code', async ({ page }) => {
  await flushRedis();
  await openLogin(page);
  let sendRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/auth/email-code')) {
      sendRequests += 1;
    }
  });

  await page.fill('#authEmail', 'not-an-email');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.locator('.auth-error')).toHaveText('请输入有效的邮箱地址');
  expect(sendRequests).toBe(0);

  await page.fill('#authEmail', 'valid@example.test');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.locator('.auth-error')).toHaveText('请先阅读并同意《隐私政策》和《用户协议》');
  await expect(page.locator('#authAgreement')).toBeFocused();
  expect(sendRequests).toBe(0);

  await expect(page.locator('.auth-agreement a[href="/privacy"]')).toHaveText('《隐私政策》');
  await expect(page.locator('.auth-agreement a[href="/terms"]')).toHaveText('《用户协议》');
});

test('logs in a new email with a real SMTP code and redirects to next', async ({ page }) => {
  const email = makeEmail('e2e.login');
  await flushRedis();
  sink.clear();
  await openLogin(page, '/login?next=/knowledge-bases');

  await page.fill('#authEmail', email);
  await page.check('#authAgreement');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.locator('.auth-notice')).toContainText(`验证码已发送至 ${email}`);
  await expect.poll(() => sink.messages.length).toBe(1);
  const sendButton = page.locator('.auth-send-btn');
  await expect(sendButton).toBeDisabled();
  await expect(sendButton).toHaveText(/^重新发送 \(60s\)$/);
  await expect(page.locator('#authCode')).toBeFocused();

  const code = sink.lastCode();
  await page.fill('#authCode', code);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/knowledge-bases`, { timeout: 15_000 });
  await page.locator('aside.sidebar').waitFor();
  expect(await hasSessionCookie(page.context())).toBe(true);
  const me = await page.evaluate(async () => {
    const response = await fetch('/api/v1/auth/me');
    return { status: response.status, body: await response.json() };
  });
  expect(me.status).toBe(200);
  expect(me.body.email).toBe(email);
});

test('runs countdown, unlocks resend, and sends a fresh code', async ({ page }) => {
  const email = makeEmail('e2e.resend');
  await flushRedis();
  sink.clear();
  await page.clock.install({ time: FIXED_TIME });
  await openLogin(page);

  await page.fill('#authEmail', email);
  await page.check('#authAgreement');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.locator('.auth-notice')).toContainText('有效期 10 分钟');
  await expect(page.locator('.auth-send-btn')).toHaveText('重新发送 (60s)');
  await expect(page.locator('.auth-send-btn')).toBeDisabled();

  await page.clock.fastForward(1_000);
  await expect(page.locator('.auth-send-btn')).toHaveText('重新发送 (59s)');
  await expect(page.locator('.auth-send-btn')).toBeDisabled();

  await page.clock.fastForward(60_000);
  await expect(page.locator('.auth-send-btn')).toHaveText('重新发送');
  await expect(page.locator('.auth-send-btn')).toBeEnabled();

  await flushRedis();
  await page.locator('.auth-send-btn').click();
  await expect.poll(() => sink.messages.length).toBe(2);
  await expect(page.locator('.auth-send-btn')).toHaveText('重新发送 (60s)');
  await expect(page.locator('.auth-send-btn')).toBeDisabled();
});

test('denies a suspended account and recovers with another email', async ({ page }) => {
  const email = makeEmail('e2e.suspended');
  await flushRedis();
  sink.clear();
  const ip = '198.51.100.71';
  const send = await apiSendCode(email, ip);
  expect(send.status).toBe(204);
  const verify = await apiVerify(email, sink.lastCode(), ip);
  expect(verify.status).toBe(200);
  const userRow = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
    email,
  ]);
  expect(userRow.rows).toHaveLength(1);
  await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [userRow.rows[0]?.id]);

  await flushRedis();
  sink.clear();
  await openLogin(page);
  await page.fill('#authEmail', email);
  await page.check('#authAgreement');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect.poll(() => sink.messages.length).toBe(1);
  await page.fill('#authCode', sink.lastCode());
  await page.getByRole('button', { name: '登录', exact: true }).click();
  const alert = page.locator('.auth-suspended');
  await expect(alert).toContainText('账号已停用');
  await expect(alert).toContainText('账号已被暂停，无法登录');
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeDisabled();
  await assertNoSessionCookie(page.context());

  await page.getByRole('button', { name: '使用其他邮箱' }).click();
  await expect(page.locator('#authEmail')).toHaveValue('');
  await expect(page.locator('#authEmail')).toBeFocused();
  await expect(page.locator('.auth-suspended')).toHaveCount(0);
});

test('shows SMTP failure state and enforces retry lock', async ({ page }) => {
  const email = makeEmail('e2e.smtp');
  await flushRedis();
  sink.clear();
  await openLogin(page);
  await page.fill('#authEmail', email);
  await page.check('#authAgreement');
  sink.failNextRcpt();
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.locator('.auth-error')).toHaveText('验证码邮件发送失败，请稍后重试');
  const sendButton = page.locator('.auth-send-btn');
  await expect(sendButton).toBeDisabled();
  await expect(sendButton).toHaveText('重新发送 (60s)');
  await expect(page.locator('.auth-notice')).toHaveCount(0);
  expect(sink.messages).toHaveLength(0);
});

test('shows a closable session-scoped announcement from site config', async ({ page }) => {
  const message = '系统公告：请使用邮箱验证码登录';
  await flushRedis();
  await pool.query('UPDATE site_config SET announcement = $1', [message]);
  try {
    await openLogin(page);
    const bar = page.locator('.announcement-bar');
    await expect(bar).toContainText(message);
    await page.getByRole('button', { name: '关闭公告' }).click();
    await expect(bar).toHaveCount(0);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('#authEmail')).toBeVisible();
    await expect(page.locator('.announcement-bar')).toHaveCount(0);
  } finally {
    await pool.query('UPDATE site_config SET announcement = NULL');
  }
});
