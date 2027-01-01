import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// 云主机环境变量可能指向预装旧版 Chromium；优先使用项目本地缓存的浏览器。
const localBrowsersCache = join(process.env.HOME ?? '', '.cache/ms-playwright');
if (!process.env.BRAND_CHECK_CHROMIUM && existsSync(localBrowsersCache)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = localBrowsersCache;
}

export default defineConfig({
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(new URL('./tests/support/server_only_stub.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/component/**/*.test.tsx'],
    setupFiles: ['tests/component/showcase_setup.ts'],
    attachmentsDir: 'output/b15/attachments',
    restoreMocks: true,
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    browser: {
      enabled: true,
      headless: true,
      ui: false,
      provider: playwright(
        process.env.BRAND_CHECK_CHROMIUM
          ? { launchOptions: { executablePath: process.env.BRAND_CHECK_CHROMIUM } }
          : undefined,
      ),
      instances: [
        {
          browser: 'chromium',
          viewport: { width: 1200, height: 900 },
        },
      ],
      expect: {
        toMatchScreenshot: {
          comparatorName: 'pixelmatch',
          // 组件层阈值：threshold 0.1 / maxDiffPixels 0（Vitest 对应 allowedMismatchedPixels）。
          comparatorOptions: {
            threshold: 0.1,
            allowedMismatchedPixels: 0,
          },
        },
      },
    },
    // 浏览器模式下用于通过 CDP 固定 hover/focus-visible 等伪类快照态。
    api: {
      allowWrite: true,
      allowExec: true,
    },
  },
});
