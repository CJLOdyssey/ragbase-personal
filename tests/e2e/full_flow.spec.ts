import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Redis from 'ioredis';
import pg from 'pg';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { SmtpSink } from '../support/smtp_sink';

process.loadEnvFile('config/.env.local');

const PORT = Number(process.env.E2E_FULL_FLOW_PORT ?? 3104);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const EMAIL = `e2e.full.${RUN_ID}@example.test`;
const KB_NAME = `E2E全流程库-${RUN_ID}`;
const DOC_NAME = 'E2E校验资料.md';
const MARKER = `ragbase-t35-${RUN_ID}`;
const API_KEY = `sk-e2e-flow-${RUN_ID.slice(-8)}`;
const EMBED_MODEL_NAME = 'e2e-embedding';
const CHAT_MODEL_NAME = 'e2e-chat';
const ARTIFACT_DIR = resolve(process.cwd(), 'output/t35_e2e');

let server: ChildProcess | undefined;
let worker: ChildProcess | undefined;
let upstream: Server | undefined;
let upstreamBaseUrl = '';
let sink: SmtpSink;
let pool: pg.Pool;
let redis: Redis;
let serverLogFd = -1;
let workerLogFd = -1;
const createdEmails = new Set<string>([EMAIL]);
const stages: Array<{ stage: string; ok: boolean; screenshot?: string; detail?: string }> = [];
const upstreamRequests: Array<{
  path: string;
  model: string | null;
  stream: boolean;
  hasMarker: boolean;
}> = [];
const upstreamEmbeddingBatches: number[] = [];
let originalLogoUrl: string | null = null;
let originalFaviconUrl: string | null = null;
let uploadedLogoUrl: string | null = null;
let uploadedLogoRestored = false;

type ApiLog = { method: string; path: string; status: number };
const apiLog: ApiLog[] = [];
const consoleErrors: string[] = [];
const failedRequests: string[] = [];

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function readRequestJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) {
    return {};
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function startFullFlowUpstream(): Promise<void> {
  const answer = `根据知识库资料，E2E 专属校验码是 ${MARKER}。报销需在 3 个工作日内提交 [1]。`;
  const serverInstance = createServer((request, response) => {
    void (async () => {
      const path = request.url ?? '';
      const body = await readRequestJson(request);
      if (!path.endsWith('/chat/completions') && !path.endsWith('/embeddings')) {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'not found' } }));
        return;
      }
      if (request.headers.authorization !== `Bearer ${API_KEY}`) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'invalid test upstream credential' } }));
        return;
      }
      if (path.endsWith('/embeddings')) {
        const input = Array.isArray(body.input) ? body.input : [String(body.input ?? '')];
        upstreamEmbeddingBatches.push(input.length);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            object: 'list',
            data: input.map((_item, index) => ({
              object: 'embedding',
              index,
              embedding: Array.from({ length: 2048 }, () => 0.1),
            })),
            model: typeof body.model === 'string' ? body.model : 'e2e-embedding',
            usage: { prompt_tokens: input.length, total_tokens: input.length },
          }),
        );
        return;
      }
      const serialized = JSON.stringify(body);
      const stream = body.stream === true;
      upstreamRequests.push({
        path,
        model: typeof body.model === 'string' ? body.model : null,
        stream,
        hasMarker: serialized.includes(MARKER),
      });
      if (!stream) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            id: 'chatcmpl-e2e-flow',
            object: 'chat.completion',
            created: 1766376000,
            model: typeof body.model === 'string' ? body.model : 'e2e-chat',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'pong' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 },
          }),
        );
        return;
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const pieces = [answer.slice(0, 18), answer.slice(18, 42), answer.slice(42)];
      for (const piece of pieces) {
        if (piece.length > 0) {
          response.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl-e2e-flow',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
            })}\n\n`,
          );
        }
      }
      response.write(
        `data: ${JSON.stringify({
          id: 'chatcmpl-e2e-flow',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 128, completion_tokens: 42, total_tokens: 170 },
        })}\n\n`,
      );
      response.write('data: [DONE]\n\n');
      response.end();
    })().catch(() => {
      if (!response.headersSent) {
        response.writeHead(500, { 'content-type': 'application/json' });
      }
      if (!response.writableEnded) {
        response.end(JSON.stringify({ error: { message: 'synthetic upstream failure' } }));
      }
    });
  });
  upstream = serverInstance;
  await new Promise<void>((resolvePromise) =>
    serverInstance.listen(0, '127.0.0.1', () => resolvePromise()),
  );
  const address = serverInstance.address() as AddressInfo;
  upstreamBaseUrl = `http://127.0.0.1:${address.port}/v1`;
}

async function waitForUrl(url: string, timeoutMs: number): Promise<void> {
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
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }
  throw new Error(`server did not become ready: ${url}`);
}

async function waitForDb<T>(
  query: () => Promise<{ rows: T[] }>,
  predicate: (rows: T[]) => boolean,
  timeoutMs = 60_000,
  label = 'database condition',
): Promise<T[]> {
  const started = Date.now();
  let last: T[] = [];
  while (Date.now() - started < timeoutMs) {
    const result = await query();
    last = result.rows;
    if (predicate(last)) {
      return last;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }
  throw new Error(`timed out waiting for ${label}: ${JSON.stringify(last)}`);
}

function attachPageObservers(page: Page): void {
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('requestfailed', (request) => {
    failedRequests.push(
      `${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`,
    );
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/')) {
      apiLog.push({
        method: response.request().method(),
        path: url.pathname + url.search,
        status: response.status(),
      });
      if (apiLog.length > 80) {
        apiLog.shift();
      }
    }
  });
}

async function takeStageScreenshot(page: Page, stage: string): Promise<string> {
  const path = resolve(ARTIFACT_DIR, `${stage}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function runStage<T>(stage: string, page: Page, fn: () => Promise<T>): Promise<T> {
  try {
    const result = await fn();
    const screenshot = await takeStageScreenshot(page, stage).catch(() => undefined);
    stages.push({
      stage,
      ok: true,
      screenshot: screenshot ? screenshot.replace(process.cwd() + '/', '') : undefined,
    });
    return result;
  } catch (error) {
    const screenshotPath = resolve(ARTIFACT_DIR, `failure_${stage}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => undefined);
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    writeJson(resolve(ARTIFACT_DIR, `failure_${stage}.json`), {
      stage,
      url: page.url(),
      error: detail,
      apiLog: [...apiLog].slice(-40),
      consoleErrors: consoleErrors.slice(-20),
      failedRequests: failedRequests.slice(-20),
    });
    stages.push({
      stage,
      ok: false,
      screenshot: screenshotPath.replace(process.cwd() + '/', ''),
      detail,
    });
    writeJson(resolve(ARTIFACT_DIR, 't35_e2e_failure.json'), {
      stage,
      url: page.url(),
      error: detail,
      artifact: screenshotPath.replace(process.cwd() + '/', ''),
    });
    throw error;
  }
}

async function cleanupCreatedAccounts(): Promise<void> {
  for (const email of createdEmails) {
    const users = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      email,
    ]);
    for (const user of users.rows) {
      const docs = await pool.query<{ oss_key: string | null }>(
        'SELECT oss_key FROM documents WHERE user_id = $1',
        [user.id],
      );
      for (const doc of docs.rows) {
        if (doc.oss_key && doc.oss_key.startsWith('e2e/')) {
          rmSync(resolve(process.cwd(), 'tmp/private_storage', doc.oss_key), { force: true });
        }
      }
      await pool.query('UPDATE site_config SET updated_by = NULL WHERE updated_by = $1', [user.id]);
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
      await pool.query('DELETE FROM audit_logs WHERE actor_user_id = $1', [user.id]);
      await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    }
    await pool.query('DELETE FROM verifications WHERE identifier LIKE $1', [`%${email}`]);
    await pool.query('DELETE FROM auth_email_codes WHERE email = $1', [email]);
    await pool.query('DELETE FROM audit_logs WHERE metadata_json::text LIKE $1', [`%${email}%`]);
    createdEmails.delete(email);
  }
}

async function restoreSiteConfig(): Promise<void> {
  if (!pool || uploadedLogoRestored) {
    return;
  }
  if (uploadedLogoUrl?.startsWith('/assets/site/')) {
    rmSync(resolve(process.cwd(), uploadedLogoUrl.slice(1)), { force: true });
  }
  // 库里还没有 site_config 行（或原 logo_url 为空）时，beforeAll 读到的原值是 null，
  // 直接写回会撞 NOT NULL 约束，把整个用例在 afterAll 判为失败。
  // 没有原值本来就不需要恢复；此前是靠 auth.spec 先跑顺带建好这行才碰巧通过，
  // 属于跨文件执行顺序依赖，分片一跑就暴露。
  if (originalLogoUrl !== null) {
    await pool.query('UPDATE site_config SET logo_url = $1, favicon_url = $2 WHERE id = 1', [
      originalLogoUrl,
      originalFaviconUrl,
    ]);
  }
  uploadedLogoRestored = true;
}

async function registerThroughApi(): Promise<void> {
  const password = 'e2e-full-flow-password-2026';
  sink.clear();
  const send = await fetch(`${ORIGIN}/api/v1/auth/email-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-real-ip': '203.0.113.50' },
    body: JSON.stringify({ email: EMAIL, purpose: 'register' }),
  });
  expect(send.status).toBe(204);
  await expect.poll(() => sink.messages.length, { timeout: 10_000 }).toBeGreaterThan(0);
  const register = await fetch(`${ORIGIN}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-real-ip': '203.0.113.50' },
    body: JSON.stringify({ email: EMAIL, password, code: sink.lastCode() }),
  });
  expect(register.status).toBe(201);
}

async function loginThroughUi(page: Page): Promise<void> {
  await registerThroughApi();
  await page.goto(`${ORIGIN}/login?next=/knowledge-bases`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#loginEmail');
  await page.fill('#loginEmail', EMAIL);
  await page.fill('#loginPassword', 'e2e-full-flow-password-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/knowledge-bases`, { timeout: 15_000 });
  await page.locator('aside.sidebar').waitFor();
  const cookies = await page.context().cookies();
  expect(
    cookies.some((cookie) => cookie.name === 'session' || cookie.name === '__Secure-session'),
  ).toBe(true);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  rmSync(resolve(ARTIFACT_DIR, 't35_e2e_failure.json'), { force: true });
  const dbUrl = new URL(process.env.DATABASE_URL ?? '');
  const redisUrl = new URL(process.env.REDIS_URL ?? '');
  redisUrl.pathname = '/15';

  await startFullFlowUpstream();
  sink = new SmtpSink();
  await sink.start();
  pool = new pg.Pool({ connectionString: dbUrl.toString() });
  redis = new Redis(redisUrl.toString());
  await redis.flushdb();
  const siteConfig = await pool.query<{ logo_url: string | null; favicon_url: string | null }>(
    'SELECT logo_url, favicon_url FROM site_config WHERE id = 1',
  );
  originalLogoUrl = siteConfig.rows[0]?.logo_url ?? null;
  originalFaviconUrl = siteConfig.rows[0]?.favicon_url ?? null;

  const sharedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(PORT),
    PUBLIC_BASE_URL: ORIGIN,
    APP_NAME: 'RagBase',
    DATABASE_URL: dbUrl.toString(),
    REDIS_URL: redisUrl.toString(),
    SESSION_SECRET: 'e2e-full-flow-session-secret-0123456789abcdef',
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString('base64'),
    ADMIN_EMAILS: EMAIL,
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
  };

  if (!existsSync(resolve(process.cwd(), '.next/BUILD_ID'))) {
    throw new Error('production build missing: run npm run build before E2E');
  }
  serverLogFd = openSync(resolve(process.cwd(), 'output/t35_e2e_server.log'), 'w');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT)], {
    cwd: process.cwd(),
    env: sharedEnv,
    stdio: ['ignore', serverLogFd, serverLogFd],
  });
  await waitForUrl(`${ORIGIN}/api/v1/health`, 30_000);
  await redis.flushdb();

  workerLogFd = openSync(resolve(process.cwd(), 'output/t35_import_worker.log'), 'w');
  const workerProcess = spawn('node_modules/.bin/tsx', ['src/workers/import_worker.ts'], {
    cwd: process.cwd(),
    env: {
      ...sharedEnv,
      CONFIG_ENV_FILE: 'tests/fixtures/.missing-env',
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--conditions=react-server']
        .filter(Boolean)
        .join(' '),
    },
    stdio: ['ignore', workerLogFd, workerLogFd],
  });
  worker = workerProcess;
  workerProcess.on('exit', (code, signal) => {
    if (code !== 0 && code !== null) {
      consoleErrors.push(`import worker exited early: code=${code} signal=${signal ?? ''}`);
    }
  });
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 1200));
});

test.afterAll(async () => {
  try {
    await restoreSiteConfig();
    await cleanupCreatedAccounts();
    if (redis) {
      await redis.flushdb();
    }
  } finally {
    await redis?.quit().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    await sink?.close().catch(() => undefined);
    if (upstream) {
      upstream.closeAllConnections();
      await new Promise<void>(
        (resolvePromise) => upstream?.close(() => resolvePromise()) ?? resolvePromise(),
      );
    }
    worker?.kill('SIGTERM');
    server?.kill('SIGTERM');
    if (serverLogFd >= 0) {
      closeSync(serverLogFd);
    }
    if (workerLogFd >= 0) {
      closeSync(workerLogFd);
    }
  }
});

test('runs the full product flow through the real UI and backing services', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  attachPageObservers(page);
  const startedAt = new Date().toISOString();
  let kbId = '';
  let documentId = '';
  let sessionId = '';
  let userId = '';

  await runStage('login', page, async () => {
    await loginThroughUi(page);
    const userRows = await pool.query<{ id: string; role: string }>(
      'SELECT id, role FROM users WHERE email = $1',
      [EMAIL],
    );
    expect(userRows.rows[0]?.role).toBe('admin');
    userId = userRows.rows[0]!.id;
  });

  await runStage('model_config', page, async () => {
    await page.goto(`${ORIGIN}/ai-services`, { waitUntil: 'networkidle' });
    // 锁定原型基础页：添加服务商走「添加自定义服务商」弹窗
    await page.getByRole('button', { name: '添加服务商' }).first().click();
    const providerDialog = page.getByRole('dialog', { name: '添加自定义服务商' });
    await providerDialog.waitFor({ state: 'visible', timeout: 8_000 });
    await providerDialog.getByLabel('服务商名称').fill('DeepSeek');
    await providerDialog.getByLabel('OpenAI').fill(upstreamBaseUrl);
    await providerDialog.getByLabel('API 密钥').fill(API_KEY);
    const createPromise = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/model-services') && response.request().method() === 'POST',
    );
    await providerDialog.getByRole('button', { name: '添加', exact: true }).click();
    const createResponse = await createPromise;
    expect(createResponse.status()).toBe(201);
    await providerDialog.waitFor({ state: 'hidden', timeout: 8_000 });

    // 模型服务仅保留「服务商」单页：直接在服务商工作区添加模型。
    await page.getByRole('button', { name: '添加模型' }).click();
    const chatModelDialog = page.getByRole('dialog', { name: '添加模型' });
    await chatModelDialog.waitFor({ state: 'visible', timeout: 8_000 });
    await chatModelDialog.getByLabel('模型 ID').fill(CHAT_MODEL_NAME);
    const chatPromise = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/models') && response.request().method() === 'POST',
    );
    await chatModelDialog.getByRole('button', { name: '添加模型', exact: true }).click();
    expect((await chatPromise).status()).toBe(201);
    await chatModelDialog.waitFor({ state: 'hidden', timeout: 8_000 });

    await page.getByRole('button', { name: '添加模型' }).click();
    const embedModelDialog = page.getByRole('dialog', { name: '添加模型' });
    await embedModelDialog.waitFor({ state: 'visible', timeout: 8_000 });
    await embedModelDialog.getByLabel('模型 ID').fill(EMBED_MODEL_NAME);
    await embedModelDialog.getByRole('button', { name: '更多设置' }).click();
    await embedModelDialog.getByRole('button', { name: '文本', exact: true }).click();
    await embedModelDialog.getByRole('button', { name: '嵌入', exact: true }).click();
    const embedPromise = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/models') && response.request().method() === 'POST',
    );
    await embedModelDialog.getByRole('button', { name: '添加模型', exact: true }).click();
    expect((await embedPromise).status()).toBe(201);
    await embedModelDialog.waitFor({ state: 'hidden', timeout: 8_000 });

    // 通过服务商行更多菜单进入模型检测弹窗，对刚创建的对话模型执行真实检测（非流式请求打到本地上游）
    await page.locator('.msc-pitem.is-sel .msc-pitem-more').click({ force: true });
    await page.getByRole('menuitem', { name: '模型检测' }).click();
    const checkDialog = page.getByRole('dialog', { name: '模型检测' });
    await checkDialog.waitFor({ state: 'visible', timeout: 8_000 });
    await checkDialog.getByLabel('选择模型').selectOption({ label: CHAT_MODEL_NAME });
    const checkPromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        /\/api\/v1\/model-services\/[0-9a-f-]+\/test$/.test(new URL(response.url()).pathname),
    );
    await checkDialog.getByRole('button', { name: /开始检测/ }).click();
    expect((await checkPromise).status()).toBe(200);
    // 锁定原型：点击「开始检测」即关闭弹窗并在模型行上回写检测徽标
    await checkDialog.waitFor({ state: 'hidden', timeout: 8_000 });
    await page.waitForFunction(() => document.body.innerText.includes('模型检测完成：通过'), null, {
      timeout: 15_000,
    });
    expect(upstreamRequests.some((item) => !item.stream)).toBe(true);

    const createdModels = await waitForDb(
      () =>
        pool.query<{ id: string; name: string }>(
          'SELECT id, name FROM models WHERE user_id = $1 ORDER BY name',
          [userId],
        ),
      (rows) =>
        rows.some((row) => row.name === CHAT_MODEL_NAME) &&
        rows.some((row) => row.name === EMBED_MODEL_NAME),
      15_000,
      'chat and embedding models',
    );
    expect(createdModels.map((row) => row.name)).toEqual([CHAT_MODEL_NAME, EMBED_MODEL_NAME]);
    // T119 移除默认模型页签后不再有绑定 UI：通过真实绑定接口恢复全流程所需的默认对话/向量模型
    const bindResponse = await page.request.put(`${ORIGIN}/api/v1/model-bindings`, {
      headers: { Origin: ORIGIN },
      data: {
        chat: createdModels.find((row) => row.name === CHAT_MODEL_NAME)?.id ?? null,
        embedding: createdModels.find((row) => row.name === EMBED_MODEL_NAME)?.id ?? null,
        fallback_chat: null,
      },
    });
    expect(bindResponse.status()).toBe(200);
  });

  await runStage('create_knowledge_base', page, async () => {
    await page.goto(`${ORIGIN}/knowledge-bases`, { waitUntil: 'networkidle' });
    await page.click('.fg-kb-head .fg-btn-primary');
    await page.waitForSelector('[role="dialog"]');
    await page.fill('#kbNameInput', KB_NAME);
    // 创建弹窗已改为四段（名称 + 索引/文本/图片模型），不再收「介绍」，文本模型必填
    // 创建弹窗的模型选择器已改为按钮式下拉（v13-mpick），点开触发器后在菜单中选模型。
    await page.locator('#kbIndexModelPicker').click();
    await page
      .locator('[role="dialog"] .v13-mpick-menu .v13-mpick-item', { hasText: EMBED_MODEL_NAME })
      .click();
    await page.locator('#kbTextModelPicker').click();
    await page
      .locator('[role="dialog"] .v13-mpick-menu .v13-mpick-item', { hasText: CHAT_MODEL_NAME })
      .first()
      .click();
    await page.locator('[role="dialog"] .modal-foot button.fg-btn-primary').click();
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    await page.waitForFunction(
      (name) => [...document.querySelectorAll('.fg-kb-name')].some((el) => el.textContent === name),
      KB_NAME,
    );
    const rows = await pool.query<{ id: string; deleted_at: Date | null }>(
      'SELECT id, deleted_at FROM knowledge_bases WHERE user_id = $1 AND name = $2',
      [userId, KB_NAME],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.deleted_at).toBeNull();
    kbId = rows.rows[0]!.id;
  });

  await runStage('import_document', page, async () => {
    await page.goto(`${ORIGIN}/knowledge-bases/${kbId}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '新建/导入' }).click();
    await page.getByRole('menuitem', { name: /自定义文本/ }).click();
    await page.waitForURL(`${ORIGIN}/knowledge-bases/${kbId}/import?source=custom`);
    await page.fill('#fgiCustomName', DOC_NAME);
    await page.fill(
      '#fgiCustomText',
      `E2E 报销制度资料。专属校验码：${MARKER}。报销需在 3 个工作日内提交。`,
    );
    await page.click('.fgi-foot .fgi-btn');
    await page.waitForSelector('.fgi-params');
    await page.click('.fgi-params .fgi-foot .fgi-btn');
    await page.waitForSelector('.fgi-preview');
    await page.click('.fgi-preview-wrap .fgi-foot .fgi-btn');
    await page.waitForSelector('.fgi-upload-status');
    await page.click('#fgiStartUploadBtn');
    // 完成态不再由接口 200 冒充：要等到 import_jobs 结束且 documents.status=indexed。
    await page.waitForSelector('.fgi-tag.finish', { timeout: 60_000 });
    await page.waitForURL(new RegExp(`/knowledge-bases/${kbId}$`), { timeout: 10_000 });

    const docs = await waitForDb(
      () =>
        pool.query<{
          id: string;
          status: string;
          chunk_count: number;
          error_code: string | null;
        }>(
          'SELECT id, status, chunk_count, error_code FROM documents WHERE user_id = $1 AND kb_id = $2 AND name = $3',
          [userId, kbId, DOC_NAME],
        ),
      (rows) => rows.length === 1 && ['indexed', 'failed'].includes(rows[0]!.status),
      60_000,
      'document indexing to settle',
    );
    expect(docs[0]?.status).toBe('indexed');
    expect(docs[0]?.error_code).toBeNull();
    expect(docs[0]!.chunk_count).toBeGreaterThan(0);
    documentId = docs[0]!.id;
    expect(upstreamEmbeddingBatches.length).toBeGreaterThan(0);
    await page.waitForFunction((name) => document.body.innerText.includes(name), DOC_NAME, {
      timeout: 15_000,
    });
  });

  await runStage('ask_question', page, async () => {
    await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle' });
    // 入口已合并进 ＋ 菜单：先开菜单，再进「选择知识库」子面板，最后勾选目标库。
    await page.locator('button[aria-label^="添加文件或选择知识库"]').click();
    const kbEntry = page.getByRole('menuitem', { name: /选择知识库/ });
    if ((await kbEntry.count()) > 0) {
      await kbEntry.first().click();
    }
    await page.getByRole('menuitemcheckbox', { name: new RegExp(KB_NAME) }).click();
    await page.locator('textarea[aria-label="输入问题"]').fill('E2E 资料的专属校验码是什么？');
    const createSessionPromise = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/chat/sessions') && response.request().method() === 'POST',
    );
    await page.locator('button[aria-label="发送问题"]').click();
    expect((await createSessionPromise).status()).toBe(201);
    await page.waitForURL(new RegExp(`${ORIGIN}/chat/[0-9a-f-]+`), { timeout: 15_000 });
    await page.waitForFunction((marker) => document.body.innerText.includes(marker), MARKER, {
      timeout: 45_000,
    });
    await page
      .locator('button[aria-label="查看第 1 条参考资料"]')
      .first()
      .waitFor({ timeout: 10_000 });
    await page.locator('button[aria-label="查看第 1 条参考资料"]').first().click();
    await page.getByRole('dialog').waitFor();
    await expect(page.getByRole('dialog')).toContainText(DOC_NAME);
    await page.locator('button[aria-label="关闭参考资料"]').click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    const urlMatch = page.url().match(/\/chat\/([0-9a-f-]+)/);
    sessionId = urlMatch?.[1] ?? '';
    expect(sessionId).not.toBe('');
    const runRows = await waitForDb(
      () =>
        pool.query<{
          status: string;
          answer: string | null;
          citations_json: unknown;
          kb_ids: string[];
        }>(
          'SELECT status, answer, citations_json, kb_ids FROM chat_runs WHERE user_id = $1 AND session_id = $2 ORDER BY created_at DESC LIMIT 1',
          [userId, sessionId],
        ),
      (rows) => rows[0]?.status === 'completed',
      30_000,
      'chat run completion',
    );
    const run = runRows[0]!;
    expect(run.answer).toContain(MARKER);
    expect(run.kb_ids).toContain(kbId);
    expect(Array.isArray(run.citations_json)).toBe(true);
    expect((run.citations_json as unknown[]).length).toBeGreaterThan(0);
    expect(upstreamRequests.some((item) => item.stream && item.hasMarker)).toBe(true);
  });

  await runStage('trash_restore', page, async () => {
    await page.goto(`${ORIGIN}/knowledge-bases`, { waitUntil: 'networkidle' });
    const card = page.locator('.fg-kb-card', { hasText: KB_NAME });
    await card.hover();
    await card.locator('.fg-kb-more').click();
    await page.locator('.kb-context-menu [role="menuitem"]', { hasText: '删除' }).click();
    await page.waitForSelector('[role="dialog"]');
    await page.fill('[role="dialog"] input', KB_NAME);
    await page.locator('[role="dialog"] button.btn-danger').click();
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    await page.waitForSelector('.kb-undo-bar');
    const deleted = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM knowledge_bases WHERE id = $1',
      [kbId],
    );
    expect(deleted.rows[0]?.deleted_at).not.toBeNull();

    await page.goto(`${ORIGIN}/settings/data`, { waitUntil: 'networkidle' });
    const trashRow = page.locator('.rag-data-trashrow', { hasText: KB_NAME });
    await trashRow.waitFor({ timeout: 15_000 });
    await trashRow.getByRole('button', { name: '恢复', exact: true }).click();
    await page.waitForFunction((name) => !document.body.innerText.includes(name), KB_NAME, {
      timeout: 15_000,
    });
    const restored = await waitForDb(
      () =>
        pool.query<{ kb_deleted_at: Date | null; doc_deleted_at: Date | null }>(
          `SELECT kb.deleted_at AS kb_deleted_at, doc.deleted_at AS doc_deleted_at
             FROM knowledge_bases kb
             JOIN documents doc ON doc.kb_id = kb.id
            WHERE kb.id = $1 AND doc.id = $2`,
          [kbId, documentId],
        ),
      (rows) =>
        rows.length === 1 && rows[0]!.kb_deleted_at === null && rows[0]!.doc_deleted_at === null,
      15_000,
      'knowledge base and document restore',
    );
    expect(restored[0]?.kb_deleted_at).toBeNull();
  });

  await runStage('logo_config', page, async () => {
    await page.goto(`${ORIGIN}/admin/site-config`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.rb-sitecfg-form');
    const uploadPromise = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/admin/site-config/logo') &&
        response.request().method() === 'POST',
    );
    await page
      .locator('#siteLogoFile')
      .setInputFiles(resolve(process.cwd(), 'assets/logo/default_logo.svg'));
    const uploadResponse = await uploadPromise;
    expect(uploadResponse.status()).toBe(200);
    const payload = (await uploadResponse.json()) as { logo_url: string };
    uploadedLogoUrl = payload.logo_url;
    expect(uploadedLogoUrl.startsWith('/assets/site/')).toBe(true);
    await page.waitForSelector('.rb-sitecfg-uploadNotice.success');
    await page.reload({ waitUntil: 'networkidle' });
    const logoPreviewSrc = await page.locator('#psSiteCfgLogoPreview img').getAttribute('src');
    expect(logoPreviewSrc ?? '').toContain(uploadedLogoUrl ?? '');
    const saved = await pool.query<{ logo_url: string }>(
      'SELECT logo_url FROM site_config WHERE id = 1',
    );
    expect(saved.rows[0]?.logo_url).toBe(uploadedLogoUrl);
  });

  await runStage('logo_public_login', page, async () => {
    const publicContext: BrowserContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    });
    try {
      const publicPage = await publicContext.newPage();
      await publicPage.goto(`${ORIGIN}/login`, { waitUntil: 'networkidle' });
      const logo = publicPage.locator('img[class*="customLogo"]').first();
      await logo.waitFor({ timeout: 10_000 });
      const src = await logo.getAttribute('src');
      expect(src ?? '').toContain(uploadedLogoUrl ?? '');
      const naturalWidth = await logo.evaluate((image) => (image as HTMLImageElement).naturalWidth);
      expect(naturalWidth).toBeGreaterThan(0);
      await takeStageScreenshot(publicPage, 'logo_public_login_public');
    } finally {
      await publicContext.close();
    }
  });

  await restoreSiteConfig();
  writeJson(resolve(process.cwd(), 'output/t35_e2e_flow_result.json'), {
    generatedAt: new Date().toISOString(),
    startedAt,
    finishedAt: new Date().toISOString(),
    ok: true,
    emailDomain: 'example.test',
    userId,
    knowledgeBaseId: kbId,
    documentId,
    sessionId,
    screenshots: stages.map((stage) => stage.screenshot).filter(Boolean),
    stages,
    upstream: {
      baseUrlKind: 'local OpenAI-compatible HTTP test double at provider boundary',
      chatRequests: upstreamRequests,
      embeddingRequests: upstreamEmbeddingBatches.length,
      embeddingInputs: upstreamEmbeddingBatches.reduce((total, count) => total + count, 0),
      authorizationChecked: true,
    },
    assertions: {
      loginRealSmtpCode: true,
      adminRoleFromAllowlist: true,
      modelServiceConnectionProbeRealHttp: true,
      chatAndEmbeddingBindingsPersisted: true,
      knowledgeBaseCreatedViaUi: true,
      customTextImportQueuedAndWorkerIndexed: true,
      chatRunCompletedWithRealRagPrompt: true,
      citationModalShown: true,
      trashMoveAndRestorePersisted: true,
      logoUploadPersistedAndRenderedOnPublicLogin: true,
      siteConfigRestored: true,
    },
    artifacts: {
      serverLog: 'output/t35_e2e_server.log',
      workerLog: 'output/t35_import_worker.log',
      stageScreenshotDir: 'output/t35_e2e',
    },
  });
});
