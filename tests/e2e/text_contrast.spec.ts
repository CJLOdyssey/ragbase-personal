import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * 真实页面文字对比度门禁。
 *
 * 单元守卫只能校验令牌"声明值"，校验不到：
 *  - 半透明底色叠加后的真实背景（rgba 叠在深底上会变浅/变深）
 *  - 组件内局部色板、内联样式、覆盖规则最终算出来的颜色
 * 所以这里在真实浏览器里读 getComputedStyle，自底向上合成背景，按 WCAG 2.1 算比值。
 *
 * 阈值：正文 4.5:1；大字（≥24px，或 ≥18.66px 且 bold）3:1。
 * 豁免：禁用态控件（WCAG 1.4.3 明确豁免 disabled 控件文本）。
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

const PAGES = [
  { path: '/', name: '首页' },
  { path: '/ai-services', name: '模型服务' },
  { path: '/usage', name: '用量统计' },
  { path: '/knowledge-bases', name: '知识库' },
];

async function login(page: Page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('#loginEmail', EMAIL);
  await page.fill('#loginPassword', PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page, '登录失败会导致后续全部误判为样式崩坏').not.toHaveURL(/\/login/, {
    timeout: 20_000,
  });
}

async function audit(page: Page) {
  return page.evaluate(() => {
    const parse = (raw: string) => {
      const m = raw.match(/rgba?\(([^)]+)\)/);
      if (!m || !m[1]) return null;
      const parts = m[1].split(',').map((v) => Number.parseFloat(v));
      return {
        r: parts[0] ?? 0,
        g: parts[1] ?? 0,
        b: parts[2] ?? 0,
        a: parts.length > 3 ? (parts[3] ?? 1) : 1,
      };
    };
    const over = (
      top: { r: number; g: number; b: number; a: number },
      bottom: { r: number; g: number; b: number; a: number },
    ) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });
    const lum = (c: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const ratioOf = (
      a: { r: number; g: number; b: number },
      b: { r: number; g: number; b: number },
    ) => {
      const la = lum(a);
      const lb = lum(b);
      const hi = Math.max(la, lb);
      const lo = Math.min(la, lb);
      return (hi + 0.05) / (lo + 0.05);
    };
    const bgOf = (start: Element) => {
      const stack: { r: number; g: number; b: number; a: number }[] = [];
      let node: Element | null = start;
      while (node) {
        const c = parse(getComputedStyle(node).backgroundColor);
        if (c && c.a > 0) {
          stack.push(c);
          if (c.a >= 0.999) break;
        }
        node = node.parentElement;
      }
      let base = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        const layer = stack[i];
        if (layer) base = over(layer, base);
      }
      return base;
    };
    const visible = (el: Element) => {
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
      if (Number.parseFloat(s.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const out: {
      text: string;
      color: string;
      bg: string;
      ratio: number;
      size: number;
      bold: boolean;
      need: number;
    }[] = [];
    const nodes = Array.from(document.querySelectorAll('body *'));
    for (const el of nodes) {
      if (el.children.length > 0) continue;
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (!own) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      if (!visible(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'option') continue;
      const disabled =
        (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.disabled
          ? true
          : Boolean(el.closest('[aria-disabled="true"],[disabled]'));
      if (disabled) continue;
      const style = getComputedStyle(el);
      const fg = parse(style.color);
      if (!fg) continue;
      const bg = bgOf(el);
      const solid = { r: fg.r, g: fg.g, b: fg.b };
      const size = Number.parseFloat(style.fontSize);
      const bold = Number.parseInt(style.fontWeight, 10) >= 600;
      const big = size >= 24 || (bold && size >= 18.66);
      out.push({
        text: own.slice(0, 30),
        color: `rgb(${Math.round(solid.r)},${Math.round(solid.g)},${Math.round(solid.b)})`,
        bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
        ratio: Number(ratioOf(solid, bg).toFixed(2)),
        size,
        bold,
        need: big ? 3 : 4.5,
      });
    }
    return out;
  });
}

test.describe('文字对比度门禁', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`${theme} 主题各页面文字对比度达 WCAG AA`, async ({ page }) => {
      await login(page);
      const failures: string[] = [];
      for (const item of PAGES) {
        await page.goto(`${BASE}${item.path}`, { waitUntil: 'networkidle' });
        await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        await page.waitForTimeout(600);
        const samples = await audit(page);
        expect(samples.length, `${item.name} 未采到任何文本样本`).toBeGreaterThan(8);
        for (const s of samples) {
          if (s.ratio + 0.01 < s.need) {
            failures.push(
              `${item.name}/${theme} ${s.ratio} < ${s.need} 「${s.text}」 ${s.color} on ${s.bg} @${s.size}px${s.bold ? ' bold' : ''}`,
            );
          }
        }
      }
      expect(
        failures,
        `对比度不达标（${failures.length} 处）：\n${failures.slice(0, 25).join('\n')}`,
      ).toEqual([]);
    });
  }
});
