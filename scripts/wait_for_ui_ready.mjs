/**
 * 截图前等待页面真正稳定，替代固定 waitForTimeout(500/1000)。
 *
 * 用法（在波次级 QA 命令脚本中，服务由 scripts/run_wave_qa.mjs 启动）：
 *   import { screenshotWhenReady } from '../../scripts/wait_for_ui_ready.mjs';
 *   const origin = process.env.WAVE_QA_URL;
 *   await page.goto(`${origin}/knowledge-bases`, { waitUntil: 'domcontentloaded' });
 *   await screenshotWhenReady(page, 'output/xxx/after_1440.png');
 */

/**
 * 等待字体、图片、骨架/加载态和两帧渲染稳定，再等待 networkidle（最多 5 秒）。
 * 超时不会抛错，避免因为持续轮询/动画的页面卡死截图；调用方可自行再断言关键元素。
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ timeout?: number, requireIdle?: boolean }} [options]
 */
export async function waitForUiReady(page, options = {}) {
  const timeout = options.timeout ?? 15_000;
  const requireIdle = options.requireIdle ?? true;

  await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {});
  await page
    .waitForFunction(
      () => {
        const pendingImages = Array.from(document.images).some((img) => !img.complete);
        const fontsPending = document.fonts?.status === 'loading';
        const loadingNodes = document.querySelectorAll(
          '[aria-busy="true"], [data-loading="true"], .skeleton, [class*="skeleton"]',
        );
        return !pendingImages && !fontsPending && loadingNodes.length === 0;
      },
      undefined,
      { timeout },
    )
    .catch(() => {});
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  if (requireIdle) {
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  }
}

/**
 * 等待页面稳定后截图。
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} filePath
 * @param {{ timeout?: number, requireIdle?: boolean, screenshot?: Record<string, unknown> }} [options]
 */
export async function screenshotWhenReady(page, filePath, options = {}) {
  await waitForUiReady(page, options);
  await page.screenshot({ path: filePath, ...(options.screenshot ?? {}) });
}
