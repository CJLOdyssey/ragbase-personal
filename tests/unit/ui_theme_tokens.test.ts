import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 深色主题守卫（DEF-2026-12-25-02）。
 *
 * 口径：
 * 1. 主题令牌必须成对存在——`:root` 里的每个 `--t-*` 都要在
 *    `:root[data-theme='dark']` 中有同名覆盖，否则深色会沿用浅色值。
 * 2. 页面外壳内的背景/文字/描边不允许回退到硬编码的纯白或深蓝字色，
 *    必须走 `var(--t-*)` 令牌，避免新增页面再次出现「深色未覆盖」。
 * 3. `.fg-cs-page` 这类自带二级色阶的页面必须提供深色覆盖块。
 */
const CSS_PATH = resolve(process.cwd(), 'src/app/globals.css');

async function readCss(): Promise<string> {
  return readFile(CSS_PATH, 'utf8');
}

function blocksOf(css: string, selector: string): string[] {
  const blocks: string[] = [];
  let from = 0;
  while (true) {
    const start = css.indexOf(`${selector} {`, from);
    if (start < 0) break;
    blocks.push(extractBlock(css, start));
    from = start + selector.length + 2;
  }
  expect(blocks.length, `缺少选择器 ${selector}`).toBeGreaterThan(0);
  return blocks;
}

function blockOf(css: string, selector: string): string {
  const [first] = blocksOf(css, selector);
  return first ?? '';
}

function extractBlock(css: string, start: number): string {
  let depth = 0;
  let i = css.indexOf('{', start);
  const from = i;
  for (; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return css.slice(from, i + 1);
}

describe('深色主题令牌契约', () => {
  it('浅色与深色主题都声明了 color-scheme', async () => {
    const css = await readCss();
    expect(blockOf(css, ':root')).toContain('color-scheme: light');
    expect(blockOf(css, ":root[data-theme='dark']")).toContain('color-scheme: dark');
  });

  it('每个语义令牌在深色块中都有同名覆盖', async () => {
    // 桥接层 --t-* 已清零，这条契约改为直接守护语义令牌：
    // 浅色声明的每个 --color-* 都必须在深色块里被重新赋值，否则深色主题会漏。
    const css = await readCss();
    const lightBlock = blocksOf(css, ':root').join('\n');
    const darkBlock = blocksOf(css, ":root[data-theme='dark']").join('\n');
    const lightVars = new Set(
      [...lightBlock.matchAll(/(--color-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    );
    const darkVars = new Set([...darkBlock.matchAll(/(--color-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    expect(lightVars.size).toBeGreaterThan(20);
    const missing = [...lightVars].filter((v) => !darkVars.has(v));
    expect(missing).toEqual([]);
  });

  it('页面外壳不再出现硬编码纯白背景', async () => {
    const css = await readCss();
    const offenders = [
      ...css.matchAll(/(?:^|\n)\s*background(?:-color)?:\s*#(?:fff|ffffff)\s*;/gi),
    ].map((m) => m[0].trim());
    expect(offenders).toEqual([]);
  });

  it('自带二级色阶的页面提供深色覆盖', async () => {
    const css = await readCss();
    const dark = blockOf(css, ":root[data-theme='dark'] .fg-cs-page");
    for (const token of ['--cs-bg', '--cs-surface', '--cs-text', '--cs-border']) {
      expect(dark).toContain(`${token}:`);
    }
    expect(blockOf(css, ':root')).toContain('--color-accent-text:');
    expect(blockOf(css, ":root[data-theme='dark']")).toContain('--color-accent-text:');
  });
});
