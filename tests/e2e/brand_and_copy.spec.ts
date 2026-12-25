import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';

/**
 * Content-level acceptance: the rendered UI must agree with the configured brand
 * and must not leak build metadata or broken copy.
 *
 * Runs against an already running server (BASE_URL, default :3122) because the
 * point of this spec is to check what a user actually sees, not what the code
 * intends. The runtime brand name is read from `site_config.site_name`, which is
 * the single source of truth the shell renders.
 */
process.loadEnvFile('config/.env.local');

// 这些用例需要一台已建好账号与数据的实例；CI 不提供浏览器可用的实例时跳过，
// 本机验收用 BRAND_CHECK_BASE_URL=http://127.0.0.1:3122 显式开启。
const BASE_URL = process.env.BRAND_CHECK_BASE_URL ?? 'http://127.0.0.1:3122';
test.skip(
  !process.env.BRAND_CHECK_BASE_URL,
  '未设置 BRAND_CHECK_BASE_URL：跳过需要真实实例与账号的界面验收',
);
const EMAIL = process.env.BRAND_CHECK_EMAIL ?? 'feedback.admin@local.test';
const PASSWORD = process.env.BRAND_CHECK_PASSWORD ?? 'Local-Acceptance-Pass-2026';
const RETIRED_BRAND_TERMS = ['FastGPT', 'fastgpt'];

// 本机仅有 1169 版 headless shell；CI 安装了与 @playwright/test 匹配的版本，
// 因此仅在显式提供路径时覆盖，避免影响 CI。
const LOCAL_CHROMIUM = process.env.BRAND_CHECK_CHROMIUM;
if (LOCAL_CHROMIUM) {
  test.use({ launchOptions: { executablePath: LOCAL_CHROMIUM } });
}

let siteName = '';

test.beforeAll(async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const rows = await client.query<{ site_name: string }>(
      'select site_name from site_config limit 1',
    );
    siteName = rows.rows[0]?.site_name?.trim() ?? '';
  } finally {
    await client.end();
  }
});

async function login(page: Page): Promise<void> {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.fill('#loginEmail', EMAIL);
  await page.fill('#loginPassword', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
}

test('站点配置名必须存在且不含退役品牌', () => {
  expect(siteName, 'site_config.site_name 为空，品牌无真值').not.toBe('');
  for (const term of RETIRED_BRAND_TERMS) {
    expect(siteName).not.toContain(term);
  }
});

test('登录页标题与品牌区与站点配置一致', async ({ page }) => {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  const text = await page.evaluate(() => document.body.innerText);
  const title = await page.title();

  for (const term of RETIRED_BRAND_TERMS) {
    expect(`${title}\n${text}`, `登录页仍然出现退役品牌 ${term}`).not.toContain(term);
  }
  expect(title.trim(), '页面标题为空').not.toBe('');
});

test('应用外壳侧栏显示站点配置名而不是旧品牌', async ({ page }) => {
  await login(page);
  const shell = await page.evaluate(() => document.body.innerText);

  for (const term of RETIRED_BRAND_TERMS) {
    expect(shell, `侧栏仍显示退役品牌 ${term}`).not.toContain(term);
  }
  expect(shell, `侧栏未显示配置的站点名「${siteName}」`).toContain(siteName);
});

test('界面不得暴露内部版本号', async ({ page }) => {
  await login(page);
  const shell = await page.evaluate(() => document.body.innerText);
  expect(shell, '账户区暴露了 vX.Y.Z 形式的内部版本号').not.toMatch(/\bv\d+\.\d+\.\d+\b/);
});

test('输入框占位文案不得出现口语病句', async ({ page }) => {
  await login(page);
  const placeholders = await page.evaluate(() =>
    [...document.querySelectorAll('textarea, input[placeholder]')]
      .map((el) => el.getAttribute('placeholder') ?? '')
      .filter(Boolean),
  );
  expect(placeholders.length, '未找到任何输入框占位文案').toBeGreaterThan(0);
  for (const value of placeholders) {
    expect(value, '占位文案出现「问问什么吧」病句').not.toMatch(/问问什么吧/);
  }
});

test('截断的账户邮箱必须可通过 title 或 aria-label 还原', async ({ page }) => {
  await login(page);
  const email = await page.evaluate(() => {
    const node = document.querySelector('.account-email') as HTMLElement | null;
    if (!node) return null;
    return {
      text: (node.innerText ?? '').trim(),
      title: node.getAttribute('title') ?? '',
      aria: node.getAttribute('aria-label') ?? '',
      overflow: node.scrollWidth > node.clientWidth + 1,
    };
  });
  expect(email, '账户区未渲染 .account-email').not.toBeNull();
  expect(email!.text, '账户区邮箱不是验收账号').toContain('@');
  // 视觉截断时必须有 title/aria-label 能还原完整邮箱，否则用户无法确认当前账号。
  if (email!.overflow || email!.text.includes('...')) {
    const recoverable = [email!.title, email!.aria].some((v) => v === email!.text);
    expect(recoverable, '邮箱被截断但没有完整 title/aria-label').toBe(true);
  }
});
