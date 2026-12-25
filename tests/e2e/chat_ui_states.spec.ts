import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * 对话页可见状态守卫：
 * 1) 新建会话的默认名必须带创建时刻，避免侧栏出现多个完全相同的「新对话」；
 * 2) 三控件在"已启用"时必须有选中态标记，未启用时不得伪装成选中。
 */
// 这些用例需要一台已建好账号与数据的实例；CI 不提供浏览器可用的实例时跳过，
// 本机验收用 BRAND_CHECK_BASE_URL=http://127.0.0.1:3122 显式开启。
const BASE = process.env.BRAND_CHECK_BASE_URL ?? 'http://127.0.0.1:3122';
test.skip(
  !process.env.BRAND_CHECK_BASE_URL,
  '未设置 BRAND_CHECK_BASE_URL：跳过需要真实实例与账号的界面验收',
);

test.use({
  launchOptions: process.env.BRAND_CHECK_CHROMIUM
    ? { executablePath: process.env.BRAND_CHECK_CHROMIUM }
    : undefined,
});

async function login(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('#loginEmail', 'feedback.admin@local.test');
  await page.fill('#loginPassword', 'Local-Acceptance-Pass-2026');
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
}

test('侧栏会话标题必须可区分，不得出现重复', async ({ page }) => {
  await login(page);
  const titles = await page.evaluate(() =>
    [...document.querySelectorAll('a[href^="/chat/"]')].map((node) =>
      (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    ),
  );
  expect(titles.length, '侧栏没有任何会话').toBeGreaterThan(0);
  const duplicated = titles.filter((title, index) => titles.indexOf(title) !== index);
  // 同名会话会让用户无法判断点进哪个；默认名必须带可区分信息或首问摘要。
  expect(duplicated, `侧栏存在重复会话名：${duplicated.join(' / ')}`).toEqual([]);
});

test('输入区控件具备选中态语义', async ({ page }) => {
  await login(page);
  await page.waitForTimeout(2000);

  const tools = await page.evaluate(() =>
    [...document.querySelectorAll('.chat-toolbar .chat-tool')].map((node) => ({
      label: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
      active: node.classList.contains('is-active'),
    })),
  );
  expect(tools.length, '输入区未渲染工具栏控件').toBeGreaterThanOrEqual(3);
  const model = tools.find((item) => item.label.includes('回答') || item.label.includes('模型'));
  expect(model, '缺少回答方式控件').toBeTruthy();
  // 已配置模型时必须有选中态，否则控件与普通按钮无法区分。
  if (model && !model.label.includes('未配置')) {
    expect(model.active, '已配置模型但回答方式控件没有选中态').toBe(true);
  }
});
