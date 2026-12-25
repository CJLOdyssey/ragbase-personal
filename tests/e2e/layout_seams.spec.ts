import { expect, test } from '@playwright/test';

/**
 * 外壳缝隙守卫：侧栏与内容区必须紧贴，左右两侧不得露出 body 底色。
 *
 * 背景：`.main.chat-main` 曾带 `margin-left: 32px`，而 `.app` 没铺底色，
 * 于是在 1440/1920 下侧栏和内容区之间透出一条 32px 的灰带——"左右侧灰色空白"。
 * 这里在真实浏览器里量几何边界，两个视口 × 四个页面都要求缝隙为 0。
 */

// 这些用例需要一台已建好账号与数据的实例；CI 不提供浏览器可用的实例时跳过，
// 本机验收用 BRAND_CHECK_BASE_URL=http://127.0.0.1:3122 显式开启。
const BASE = process.env.BRAND_CHECK_BASE_URL ?? 'http://127.0.0.1:3122';
test.skip(
  !process.env.BRAND_CHECK_BASE_URL,
  '未设置 BRAND_CHECK_BASE_URL：跳过需要真实实例与账号的界面验收',
);
const EMAIL = process.env.BRAND_CHECK_EMAIL ?? 'feedback.admin@local.test';
const PASSWORD = process.env.BRAND_CHECK_PASSWORD ?? 'Local-Acceptance-Pass-2026';

const ROUTES = [
  { path: '/', name: '首页' },
  { path: '/knowledge-bases', name: '知识库' },
  { path: '/ai-services', name: '模型服务' },
  { path: '/usage', name: '用量统计' },
];

test.describe('外壳缝隙', () => {
  for (const vw of [1440, 1920]) {
    test(`${vw} 宽下侧栏与内容区无缝、右侧不留白`, async ({ page }) => {
      await page.setViewportSize({ width: vw, height: 900 });
      await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
      await page.fill('#loginEmail', EMAIL);
      await page.fill('#loginPassword', PASSWORD);
      await page.click('button[type="submit"]');
      await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });

      const problems: string[] = [];
      for (const route of ROUTES) {
        await page.goto(`${BASE}${route.path}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);
        const geo = await page.evaluate(() => {
          const sb = document.querySelector('.sidebar');
          const mn = document.querySelector('main');
          const s = sb ? sb.getBoundingClientRect() : null;
          const m = mn ? mn.getBoundingClientRect() : null;
          return {
            vw: window.innerWidth,
            sbRight: s ? s.right : null,
            mainX: m ? m.x : null,
            mainRight: m ? m.right : null,
          };
        });
        if (geo.sbRight === null || geo.mainX === null || geo.mainRight === null) {
          problems.push(`${route.name} 缺少 .sidebar 或 main`);
          continue;
        }
        const leftGap = Math.round(geo.mainX - geo.sbRight);
        const rightGap = Math.round(geo.vw - geo.mainRight);
        if (leftGap !== 0) problems.push(`${route.name} 左侧缝 ${leftGap}px`);
        if (rightGap !== 0) problems.push(`${route.name} 右侧缝 ${rightGap}px`);
      }
      expect(problems, problems.join('; ')).toEqual([]);
    });
  }
});
