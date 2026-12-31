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
const PASSWORD = 'e2e-correct-horse-battery-42';
const NEW_PASSWORD = 'e2e-another-strong-pass-99';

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

async function apiSendCode(
  email: string,
  purpose: 'login' | 'register' | 'reset_password',
  ip: string,
): Promise<Response> {
  return fetch(`${ORIGIN}/api/v1/auth/email-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-real-ip': ip },
    body: JSON.stringify({ email, purpose }),
  });
}

async function apiRegister(email: string, ip = '203.0.113.31'): Promise<void> {
  sink.clear();
  const send = await apiSendCode(email, 'register', ip);
  expect(send.status).toBe(204);
  await expect.poll(() => sink.messages.length, { timeout: 10_000 }).toBe(1);
  const register = await fetch(`${ORIGIN}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-real-ip': ip },
    body: JSON.stringify({ email, password: PASSWORD, code: sink.lastCode() }),
  });
  expect(register.status).toBe(201);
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
    await pool.query('DELETE FROM auth_email_codes WHERE email = $1', [email]);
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
  await page.waitForSelector('#loginEmail');
}

async function switchToCodeLogin(page: Page): Promise<void> {
  await page.getByRole('button', { name: '验证码登录' }).click();
  await page.waitForSelector('#loginCode');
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
      APP_NAME: 'RagBase',
      DATABASE_URL: dbUrl.toString(),
      REDIS_URL: redisUrl.toString(),
      SESSION_SECRET: 'e2e-auth-session-secret-0123456789abcdef',
      APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
      ADMIN_EMAILS: 'admin@acme.com',
      AUTH_ALLOWED_EMAILS: '',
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

test('validates password-mode fields and shows inline agreement links without a checkbox', async ({
  page,
}) => {
  await flushRedis();
  await openLogin(page);

  await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '隐私政策' }).first()).toHaveAttribute(
    'href',
    '/privacy',
  );
  await expect(page.getByRole('link', { name: '用户协议' }).first()).toHaveAttribute(
    'href',
    '/terms',
  );

  let loginRequests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/v1/auth/login/password')) {
      loginRequests += 1;
    }
  });

  await page.fill('#loginEmail', 'not-an-email');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  // 双字段错误同时展示，并聚焦首个错误字段（邮箱）。
  await expect(page.locator('#loginEmailError')).toHaveText('请输入正确的邮箱地址');
  await expect(page.locator('#loginPasswordError')).toHaveText('请输入密码');
  await expect(page.locator('#loginEmail')).toBeFocused();
  await expect(page.locator('#loginEmail')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#loginPassword')).toHaveAttribute('aria-invalid', 'true');
  expect(loginRequests).toBe(0);

  await page.fill('#loginEmail', 'valid@example.test');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('#loginEmailError')).toHaveCount(0);
  await expect(page.locator('#loginPasswordError')).toHaveText('请输入密码');
  await expect(page.locator('#loginPassword')).toBeFocused();
  expect(loginRequests).toBe(0);

  await page.getByRole('link', { name: '立即注册' }).click();
  await page.waitForURL(/\/register/);
  await page.waitForSelector('#regEmail');
});

test('registers a new account, logs in, logs out with short toast and returns to login', async ({
  page,
}) => {
  const email = makeEmail('e2e.register');
  await flushRedis();
  sink.clear();
  await page.goto(`${ORIGIN}/register?email=${encodeURIComponent(email)}&next=/knowledge-bases`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('#regEmail');
  await expect(page.locator('#regEmail')).toHaveValue(email);
  await page.fill('#regPassword', PASSWORD);
  await page.fill('#regConfirm', PASSWORD);

  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.getByText(`验证码已发送至 ${email}`)).toBeVisible();
  await expect.poll(() => sink.messages.length).toBe(1);
  const sendButton = page.locator('form button[aria-label*="后可重新发送验证码"]');
  await expect(sendButton).toBeDisabled();
  await expect(page.locator('#regCode')).toBeFocused();
  await page.fill('#regCode', sink.lastCode());
  await page.getByRole('button', { name: '注册', exact: true }).click();

  await page.waitForURL(`${ORIGIN}/knowledge-bases`, { timeout: 15_000 });
  await page.locator('aside.sidebar').waitFor();
  expect(await hasSessionCookie(page.context())).toBe(true);

  await page.locator('button[title="账户菜单"]').click();
  await page.getByRole('menuitem', { name: '退出登录' }).click();
  await page.waitForURL(/\/login\?logout=1/, { timeout: 15_000 });
  await expect(page.locator('.toast.success')).toContainText('已安全退出登录');
  await assertNoSessionCookie(page.context());

  await page.fill('#loginEmail', email);
  await page.fill('#loginPassword', PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/knowledge-bases`, { timeout: 15_000 });
  expect(await hasSessionCookie(page.context())).toBe(true);
});

test('logs in a registered account with a code, runs countdown and guides unknown emails to register', async ({
  page,
}) => {
  const email = makeEmail('e2e.code');
  await flushRedis();
  await apiRegister(email);
  await flushRedis();
  sink.clear();
  await page.clock.install({ time: FIXED_TIME });
  await openLogin(page, '/login?next=/usage');
  await switchToCodeLogin(page);

  await page.fill('#loginEmail', email);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.getByText(`验证码已发送至 ${email}`)).toBeVisible();
  await expect.poll(() => sink.messages.length).toBe(1);
  const sendButton = page.locator('form button[aria-label*="后可重新发送验证码"]');
  await expect(sendButton).toBeDisabled();
  await expect(page.locator('#loginCode')).toBeFocused();

  await page.clock.fastForward(1_000);
  const coolingButton = page.locator('form button[aria-label*="后可重新发送验证码"]');
  await expect(coolingButton).toBeDisabled();
  await expect(coolingButton).toContainText('重新发送 (59s)');
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('button', { name: '重新发送' })).toBeEnabled();

  await page.fill('#loginCode', sink.lastCode());
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/usage`, { timeout: 15_000 });
  expect(await hasSessionCookie(page.context())).toBe(true);

  const unknown = makeEmail('e2e.unknown');
  await flushRedis();
  sink.clear();
  await page.goto('about:blank');
  await page.context().clearCookies();
  await openLogin(page);
  await switchToCodeLogin(page);
  await page.fill('#loginEmail', unknown);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.getByText('该邮箱尚未注册，请先注册')).toBeVisible();
  expect(sink.messages).toHaveLength(0);
  const registerLink = page.getByRole('link', { name: '去注册' });
  await expect(registerLink).toHaveAttribute(
    'href',
    new RegExp(
      `/register\\?email=${encodeURIComponent(unknown)}(&|%26).*next=%2Fusage|/register\\?email=${encodeURIComponent(unknown)}`,
    ),
  );
  await registerLink.click();
  await page.waitForSelector('#regEmail');
  await expect(page.locator('#regEmail')).toHaveValue(unknown);
});

test('denies a suspended account and recovers with another email', async ({ page }) => {
  const email = makeEmail('e2e.suspended');
  await flushRedis();
  await apiRegister(email);
  await pool.query("UPDATE users SET status = 'suspended' WHERE email = $1", [email]);
  await flushRedis();
  sink.clear();
  await openLogin(page);
  await switchToCodeLogin(page);
  await page.fill('#loginEmail', email);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect.poll(() => sink.messages.length).toBe(1);
  await page.fill('#loginCode', sink.lastCode());
  await page.getByRole('button', { name: '登录', exact: true }).click();
  const alert = page.locator('[data-error-code="ACCOUNT_SUSPENDED"]');
  await expect(alert).toContainText('账号已停用');
  await expect(alert).toContainText('账号已被暂停，无法登录');
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeDisabled();
  await assertNoSessionCookie(page.context());

  await page.getByRole('button', { name: '使用其他邮箱' }).click();
  await expect(page.locator('#loginEmail')).toHaveValue('');
  await expect(page.locator('#loginEmail')).toBeFocused();
  await expect(alert).toHaveCount(0);
});

test('resets a forgotten password through the two-step flow without auto login', async ({
  page,
}) => {
  const email = makeEmail('e2e.forgot');
  await flushRedis();
  await apiRegister(email);
  await flushRedis();
  sink.clear();

  await page.goto(`${ORIGIN}/forgot`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#forgotEmail');
  await page.fill('#forgotEmail', email);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.getByText('若该邮箱已注册，验证码已发送，有效期 10 分钟')).toBeVisible();
  await expect.poll(() => sink.messages.length).toBe(1);
  await page.fill('#forgotCode', sink.lastCode());
  await page.getByRole('button', { name: '下一步' }).click();

  await page.waitForSelector('#forgotPassword');
  expect(page.url()).toContain('step=password');
  await page.fill('#forgotPassword', NEW_PASSWORD);
  await page.fill('#forgotConfirm', NEW_PASSWORD);
  await page.getByRole('button', { name: '确认重置' }).click();

  await page.waitForURL(/\/login\?reset=1/, { timeout: 15_000 });
  await expect(page.locator('.toast.info')).toContainText('密码已重置，请使用新密码登录');
  await assertNoSessionCookie(page.context());

  await page.fill('#loginEmail', email);
  await page.fill('#loginPassword', NEW_PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/`, { timeout: 15_000 });
  await page.locator('aside.sidebar').waitFor();
  expect(await hasSessionCookie(page.context())).toBe(true);
});

test('locks password login with a countdown after five failed attempts', async ({ page }) => {
  const email = makeEmail('e2e.lock');
  await flushRedis();
  await apiRegister(email);
  await flushRedis();
  await page.clock.install({ time: new Date() });
  await openLogin(page);

  await page.fill('#loginEmail', email);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.fill('#loginPassword', `wrong-password-${attempt}-000`);
    const [response] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith('/api/v1/auth/login/password')),
      page.getByRole('button', { name: '登录', exact: true }).click(),
    ]);
    expect(response.status()).toBe(401);
    await expect(page.locator('#loginPasswordError')).toHaveCount(0);
    await expect(page.locator('form [role="alert"]')).toContainText('邮箱或密码不正确');
  }

  await page.fill('#loginPassword', PASSWORD);
  const [limited] = await Promise.all([
    page.waitForResponse((res) => res.url().endsWith('/api/v1/auth/login/password')),
    page.getByRole('button', { name: '登录', exact: true }).click(),
  ]);
  expect(limited.status()).toBe(429);
  await expect(page.locator('form [role="alert"]')).toHaveText(/尝试过于频繁，请在 \d+ 秒后重试/);
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeDisabled();
  await assertNoSessionCookie(page.context());

  // 倒计时到期后自动解除锁定并收起告警。
  await page.clock.fastForward(16 * 60_000);
  await expect(page.locator('form [role="alert"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled();
});

test('returns to the email step with an expired-session notice when reset_ticket is gone', async ({
  page,
  context,
}) => {
  const email = makeEmail('e2e.ticket');
  await flushRedis();
  await apiRegister(email);
  await flushRedis();
  sink.clear();

  await page.goto(`${ORIGIN}/forgot`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#forgotEmail');
  await expect(page.locator('ol[aria-label="重置密码步骤"]')).toBeVisible();
  await page.fill('#forgotEmail', email);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect.poll(() => sink.messages.length).toBe(1);
  await page.fill('#forgotCode', sink.lastCode());
  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForSelector('#forgotPassword');
  expect(page.url()).toContain('step=password');
  await expect(page.getByText('正在重置')).toBeVisible();

  await context.clearCookies({ name: 'reset_ticket' });
  await page.fill('#forgotPassword', NEW_PASSWORD);
  await page.fill('#forgotConfirm', NEW_PASSWORD);
  const [reset] = await Promise.all([
    page.waitForResponse((res) => res.url().endsWith('/api/v1/auth/password-reset')),
    page.getByRole('button', { name: '确认重置' }).click(),
  ]);
  expect(reset.status()).toBeGreaterThanOrEqual(400);
  await page.waitForSelector('#forgotEmail');
  expect(page.url()).not.toContain('step=password');
  await expect(page.locator('#forgotEmail')).toBeFocused();
  await expect(page.locator('form [role="alert"]')).toContainText('重置会话已失效，请重新验证邮箱');
  await expect(page.getByRole('button', { name: '下一步' })).toBeVisible();
  await assertNoSessionCookie(page.context());
});

test('shows SMTP failure state and enforces resend lock in code login', async ({ page }) => {
  const email = makeEmail('e2e.smtp');
  await flushRedis();
  await apiRegister(email);
  await flushRedis();
  sink.clear();
  await openLogin(page);
  await switchToCodeLogin(page);
  await page.fill('#loginEmail', email);
  sink.failNextRcpt();
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect(page.locator('form [role="alert"]')).toHaveText('验证码邮件发送失败，请稍后重试');
  const sendButton = page.locator('form button[aria-label*="后可重新发送验证码"]');
  await expect(sendButton).toBeDisabled();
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
    await expect(page.locator('#loginEmail')).toBeVisible();
    await expect(page.locator('.announcement-bar')).toHaveCount(0);
  } finally {
    await pool.query('UPDATE site_config SET announcement = NULL');
  }
});

test('public policy pages scroll on mobile and reach the final section and footer', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 360, height: 648 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  for (const [path, lastHeading] of [
    ['/privacy', '12. 联系我们'],
    ['/terms', '13. 联系方式'],
  ] as const) {
    await page.goto(`${ORIGIN}${path}`, { waitUntil: 'networkidle' });
    await page.mouse.move(180, 320);
    await page.mouse.wheel(0, 900);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByRole('heading', { name: lastHeading })).toBeInViewport();
    // 协议页在 T128/T129 已改用 v2 页脚（rb-legal-footer），按统一 aria-label 定位。
    await expect(page.locator('footer[aria-label="公开站点页脚"]')).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await context.close();
});
