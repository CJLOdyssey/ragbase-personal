import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: 'output/playwright_artifacts',
  use: {
    headless: true,
    // 本机浏览器版本与 @playwright/test 期望的 revision 不一致时，用 BRAND_CHECK_CHROMIUM 统一指定，
    // 避免各 spec 分别处理（auth.spec 使用 page fixture，单靠文件内 test.use 覆盖不到）。
    launchOptions: process.env.BRAND_CHECK_CHROMIUM
      ? { executablePath: process.env.BRAND_CHECK_CHROMIUM }
      : {},
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
