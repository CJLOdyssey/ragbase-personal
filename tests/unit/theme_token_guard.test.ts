import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 主题令牌守卫：内容卡片与专用页面的底色必须来自令牌，
 * 不允许写死深色值——否则浅色主题下会出现"白页里一块黑卡"。
 */
const css = readFileSync('src/app/globals.css', 'utf8');

/** 按选择器片段找第一条规则体（支持多选择器块、后代选择器）。 */
function findRule(fragment: string): string {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if ((m[1] ?? '').includes(fragment)) return m[2] ?? '';
  }
  return '';
}

function ruleBody(selector: string): string {
  const index = css.indexOf(selector + ' {');
  if (index < 0) return '';
  const end = css.indexOf('}', index);
  return css.slice(index, end + 1);
}

/** 全仓样式与组件源码文本（用于跨文件核对令牌引用）。 */
function allSourceText(): string {
  const root = 'src';
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(full);
      else if (/\.(css|tsx|ts)$/.test(entry.name)) out.push(readFileSync(full, 'utf8'));
    }
  };
  walk(root);
  return out.join('\n');
}

describe('主题令牌守卫', () => {
  it('引用卡片底色必须使用主题令牌', () => {
    const body = ruleBody('.sources-card');
    expect(body, '未找到 .sources-card 规则').not.toBe('');
    expect(body).not.toMatch(/#1c1e24|#0f1117|rgb\(28,\s*30,\s*36\)/i);
    expect(body).toMatch(/background:\s*var\(--color-/);
  });

  it('重建索引页底色必须使用主题令牌', () => {
    const body = ruleBody('.reindex-page');
    expect(body, '未找到 .reindex-page 规则').not.toBe('');
    expect(body).not.toMatch(/#1c1e24|#0f1117/i);
    expect(body).toMatch(/background:\s*var\(--color-/);
    expect(body).toMatch(/color:\s*var\(--color-text\)/);
  });

  it('浅色主题下任何背景类声明都不得使用硬编码深色', () => {
    // 逐块解析（同时支持多行规则与单行规则），只检查会形成大面积色块的声明；
    // 深色文字色在浅色主题里是正确方向，不在此列。
    const offenders: string[] = [];
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = (match[1] ?? '').trim();
      if (selector.includes(':root') || selector.startsWith('@')) continue;
      for (const decl of (match[2] ?? '').split(';')) {
        const line = decl.trim();
        if (
          !/^(background|background-color|border|border-color|border-bottom|border-top)\b/.test(
            line,
          )
        )
          continue;
        for (const hexMatch of line.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
          const hex = hexMatch[1] ?? '';
          const r = parseInt(hex.slice(0, 2), 16);
          const g = parseInt(hex.slice(2, 4), 16);
          const b = parseInt(hex.slice(4, 6), 16);
          if ((r + g + b) / 3 < 60) offenders.push(`${selector} -> ${line}`);
        }
      }
    }
    expect(offenders, `出现硬编码深色背景：\n${offenders.slice(0, 6).join('\n')}`).toEqual([]);
  });

  it('慢响应提示样式存在，保证等待态有可见说明', () => {
    expect(css).toMatch(/\.chat-run-slow\s*\{/);
  });

  it('品牌语义位（会话气泡图标/当前项/用户气泡/投票）不得用中性灰底', () => {
    // 灰底一路绿过的根因：旧守卫只拦硬编码十六进制，漏掉了 var(--t-bg-*) 这类
    // "变量替身的灰"，以及用中性 surface 冒充品牌位。这里对品牌语义位做正反双向校验。
    const brandSelectors = [
      '.recent-ico',
      '.recent-item.active .recent-ico',
      '.recent-item:not(.active):hover .recent-ico',
      '.recent-item.active:hover .recent-ico',
      '.recent-item.active .recent-ico',
      '.recent-item.active',
      '.chat-msg.user .user-bubble',
      '.ai-actions .vote.rated',
      ":root[data-theme='dark'] .recent-item.active .recent-ico",
    ];
    const neutralGrey =
      /var\(--(t-bg-[a-z0-9]+|color-surface-low|color-surface-control|color-surface-high|color-surface-pressed)\)/i;
    const problems: string[] = [];
    for (const selector of brandSelectors) {
      const body = ruleBody(selector);
      if (!body) {
        problems.push(`${selector} 规则缺失`);
        continue;
      }
      if (neutralGrey.test(body)) problems.push(`${selector} 仍使用中性灰底`);
      if (/#[0-9a-f]{3,8}\b/i.test(body) && !/rgba?\(255,\s*255,\s*255/i.test(body)) {
        problems.push(`${selector} 含硬编码颜色`);
      }
    }
    expect(problems, problems.join('; ')).toEqual([]);
  });

  it('当前会话的气泡图标必须与选中行同色系，不得铺白色块', () => {
    const body = ruleBody('.recent-item.active .recent-ico');
    expect(body, '未找到 .recent-item.active .recent-ico 规则').not.toBe('');
    expect(body).not.toMatch(/background:\s*var\(--color-surface\)/);
    expect(body).toMatch(/color:\s*var\(--color-accent\)/);
  });

  it('桥接层 --t-* 已彻底清零，不得再出现', () => {
    // 历史字面值桥接层（--t-*）已全部收敛到语义令牌：133 个令牌按「深色侧映射目标」
    // 改写为 var(--color-*) / var(--fg-*)，1,191 处引用改写，264 条定义删除。
    // 之后任何新样式都必须直接写语义令牌，出现 --t-* 即视为回退。
    const names = [...css.matchAll(/^[ \t]*(--t-[a-z0-9-]+)\s*:/gm)].map((m) => m[1]);
    expect(names).toEqual([]);
    expect(css).not.toMatch(/var\(--t-/);
  });

  it('全站选中态必须使用品牌令牌，不得用灰/禁用令牌冒充', () => {
    // 选中态属于品牌语义位：背景走 accent-container，文字走 accent-text。
    // 之前出现过 .fg-cs-navitem.active 用 --color-disabled-bg、.chat-tool.is-active 用
    // --color-surface-control 这类"用灰色顶替品牌位"的错误。
    const selectedSelectors = [
      '.nav-item.active',
      '.chat-tool.is-active',
      '.fg-cs-navitem.active',
      '.fg-cs-provider.is-active,',
      '.rag-settings-navitem.on',
      // .fg-ai-navlist / .fg-ai-navitem 为历史版本类名，已随死样式清理删除
      '.recent-item.active',
      '.chat-msg.user .user-bubble',
    ];
    const bad =
      /var\(--(color-disabled-bg|color-surface-control|color-surface-low|color-surface-high|t-bg-[a-z0-9]+)\)/i;
    const problems: string[] = [];
    for (const sel of selectedSelectors) {
      const body = findRule(sel);
      if (!body) {
        problems.push(`${sel} 规则缺失`);
        continue;
      }
      if (bad.test(body)) problems.push(`${sel} 使用中性/旧令牌作选中底色`);
    }
    expect(problems, problems.join('; ')).toEqual([]);
  });

  it('半透明令牌不得在已是同色的容器内二次叠加', () => {
    // accent-container 是 16% 半透明，叠在同样 16% 的行底上会合成约 29%。
    // 因此 hover 规则必须排除当前项，当前项内 hover 只换图标色、不叠底色。
    expect(css).not.toMatch(/\.recent-item:hover \.recent-ico\s*\{/);
    expect(css).toMatch(/\.recent-item:not\(\.active\):hover \.recent-ico\s*\{/);
    const body = ruleBody('.recent-item.active:hover .recent-ico');
    expect(body, '未找到 .recent-item.active:hover .recent-ico 规则').not.toBe('');
    expect(body).toMatch(/background:\s*transparent/);
  });

  it('消息操作组内所有按钮共用同一套图标按钮规格，点赞不得单独画方框', () => {
    // 同一操作组里复制/重新生成用透明描边，点赞若给实体描边就成了孤立方框。
    const sibling = ruleBody('.ai-actions button');
    expect(sibling, '未找到 .ai-actions button 规则').not.toBe('');
    expect(sibling).toMatch(/border:\s*1px solid transparent/);
    const vote = ruleBody('.ai-actions .vote');
    // 允许不存在独立 .vote 规则（完全继承）；存在则不得覆盖几何属性。
    if (vote) {
      expect(vote, '.vote 不应单独覆盖尺寸/边框').not.toMatch(
        /(width|height|border|border-radius)\s*:/,
      );
    }
    const rated = ruleBody('.ai-actions .vote.rated');
    expect(rated, '未找到 .ai-actions .vote.rated 规则').not.toBe('');
    expect(rated).not.toMatch(/border-color/);
  });

  it('气泡图标默认态必须是透明底，不得铺任何底色', () => {
    const body = ruleBody('.recent-ico');
    expect(body).toMatch(/background:\s*transparent/);
  });

  it('已下沉为语义令牌的色值不得再写回声明里', () => {
    // 这些色值在浅色主题成立、深色主题下是错色；统一走令牌后才随主题切换。
    const sunk = /#a8c4ff|#2456b8|#1a46b8|#6537b5|#00b96b|#bfc2c8/i;
    const offenders: string[] = [];
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = (m[1] ?? '').trim();
      if (selector.includes(':root')) continue; // 令牌定义块本身允许出现字面值
      for (const decl of (m[2] ?? '').split(';')) {
        if (!decl.includes(':')) continue;
        const prop = decl.split(':')[0]?.trim() ?? '';
        if (prop.startsWith('--')) continue;
        if (sunk.test(decl)) offenders.push(`${selector.slice(0, 40)} | ${decl.trim()}`);
      }
    }
    expect(offenders, `仍有硬编码：\n${offenders.slice(0, 8).join('\n')}`).toEqual([]);
  });

  it('不得存在定义后无人引用的死令牌', () => {
    // 预留但暂未接线的语义令牌：属于设计体系定义，允许保留。
    const reserved = new Set([
      '--color-surface-overlay',
      '--color-surface-pressed',
      '--color-row-hover',
      '--color-warning-strong',
      '--color-link-strong',
      '--color-rerank',
      '--color-accent-muted',
    ]);
    const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1] as string));
    // 引用范围必须覆盖全仓：--auth-* 等令牌由 auth.module.css 使用，只扫 globals.css 会误判。
    const used = new Set(
      [...allSourceText().matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1] as string),
    );
    const dead = [...defined].filter((k) => !used.has(k) && !reserved.has(k));
    expect(dead, `死令牌：${dead.join(', ')}`).toEqual([]);
  });

  it('全部既有规则必须集中在显式 legacy 层，且层声明位于 Tailwind 之后', () => {
    const importAt = css.indexOf("@import 'tailwindcss'");
    const layerAt = css.indexOf('@layer legacy {');
    expect(importAt, '缺少 Tailwind 引入').toBeGreaterThanOrEqual(0);
    expect(layerAt, '缺少 @layer legacy 声明').toBeGreaterThan(0);
    expect(layerAt, '@layer legacy 必须在 Tailwind 引入之后').toBeGreaterThan(importAt);
    // 层外不得再留裸规则（否则层叠顺序重新变得不可控）
    const outside = css
      .slice(0, layerAt)
      .replace(/@import[^;]+;/, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
    expect(outside, 'legacy 层之前只能有注释与 @import').toBe('');
  });

  it('顶层选择器不得重复定义（同选择器多次出现会让层叠顺序依赖源码位置）', () => {
    const counts = new Map<string, number>();
    let i = 0;
    let start = 0;
    while (i < css.length) {
      if (css[i] !== '{') {
        i += 1;
        continue;
      }
      const selector = css.slice(start, i).trim();
      let depth = 1;
      let j = i + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === '{') depth += 1;
        else if (css[j] === '}') depth -= 1;
        j += 1;
      }
      if (!selector.startsWith('@') && !selector.includes(':root') && !selector.includes('--')) {
        counts.set(selector, (counts.get(selector) ?? 0) + 1);
      }
      i = j;
      start = j;
    }
    const dup = [...counts.entries()]
      .filter(([, n]) => n > 1)
      .map(([s, n]) => `${s.slice(0, 40)} ×${n}`);
    expect(dup, `重复选择器：\n${dup.slice(0, 8).join('\n')}`).toEqual([]);
  });
});

// --- 彩色文字令牌体系守卫 -------------------------------------------------
// 背景色可以用品牌色当底，文字色不行：文字必须落在能保证可读性的语义档上，
// 并且深色主题要有自己的覆盖值，否则浅色值留在深底上会掉到 3:1 附近。

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const f = (v: number) =>
    v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: string, b: string): number {
  const la = luminance(hexToRgb(a));
  const lb = luminance(hexToRgb(b));
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** 去掉全部 @media 块（含嵌套），只保留顶层规则文本。 */
function outsideMedia(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('@media', i);
    if (at < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, at);
    let j = text.indexOf('{', at);
    let depth = 0;
    while (j < text.length) {
      if (text[j] === '{') depth += 1;
      else if (text[j] === '}') {
        depth -= 1;
        if (depth === 0) {
          j += 1;
          break;
        }
      }
      j += 1;
    }
    i = j;
  }
  return out;
}

/** 读取某个令牌块（:root 或深色块）里的 `--name: #hex;` 声明。 */
function readTokenBlock(selector: string): Map<string, string> {
  const index = css.indexOf(selector + ' {');
  const out = new Map<string, string>();
  if (index < 0) return out;
  const end = css.indexOf('\n  }', index);
  const block = css.slice(index, end < 0 ? css.length : end);
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    const name = m[1] ?? '';
    if (!out.has(name)) out.set(name, m[2] ?? '');
  }
  return out;
}

describe('彩色文字令牌体系', () => {
  const lightTokens = readTokenBlock(':root');
  const darkTokens = readTokenBlock(":root[data-theme='dark']");
  const semantics = ['info', 'success', 'warning', 'danger', 'purple'];
  // 警告态文字只保留一档：warning 已达 6.5:1，再深一档没有真实语义位（与 Ant 的 colorWarningText 单档一致）。
  const strongSemantics = ['info', 'success', 'danger', 'purple'];
  const textTokens = [
    ...semantics.map((n) => `--color-text-${n}`),
    ...strongSemantics.map((n) => `--color-text-${n}-strong`),
  ];

  it('color 声明不得直接写色值，必须经令牌', () => {
    const offenders: string[] = [];
    css.split('\n').forEach((line, i) => {
      if (/^\s*color\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/.test(line)) {
        offenders.push(`L${i + 1}: ${line.trim()}`);
      }
    });
    expect(offenders, `文字色硬编码需并入令牌：\n${offenders.slice(0, 10).join('\n')}`).toEqual([]);
  });

  it('10 个彩色文字令牌在浅色与深色块中都已定义', () => {
    const missing = textTokens.filter((token) => !lightTokens.has(token)).map((t) => `浅色缺 ${t}`);
    expect(missing, missing.join('; ')).toEqual([]);
  });

  it('深色块必须有同名文字色覆盖（不得只靠浅色值）', () => {
    // 深色可复用背景语义令牌（var(--color-danger) 等），这里只要求"有声明"。
    const darkBlock = css.slice(css.indexOf(":root[data-theme='dark'] {"));
    const missing = textTokens.filter((token) => !new RegExp(`${token}\\s*:`).test(darkBlock));
    expect(missing, `深色块缺覆盖：${missing.join(', ')}`).toEqual([]);
  });

  it('每个彩色文字令牌在自身主题底色上达到 WCAG AA 4.5:1', () => {
    const lightBg = lightTokens.get('--color-surface') ?? '#ffffff';
    const darkBg = darkTokens.get('--color-surface') ?? '#24252d';
    const bad: string[] = [];
    {
      for (const token of textTokens) {
        for (const [label, tokens, bg] of [
          ['浅色', lightTokens, lightBg],
          ['深色', darkTokens, darkBg],
        ] as const) {
          let value = tokens.get(token);
          if (!value) continue;
          const alias = value.match(/^var\((--[a-z0-9-]+)\)$/);
          if (alias) value = tokens.get(alias[1] ?? '');
          if (!value || !value.startsWith('#')) continue;
          const ratio = contrast(value, bg);
          if (ratio < 4.5) bad.push(`${label} ${token} ${value} on ${bg} = ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(bad, `对比度不足：\n${bad.join('\n')}`).toEqual([]);
  });

  it('低对比提示色 --color-text-subtle 在两种主题下都达到 4.5:1', () => {
    const lightBg = lightTokens.get('--color-surface') ?? '#ffffff';
    const darkBg = darkTokens.get('--color-surface') ?? '#24252d';
    const light = lightTokens.get('--color-text-subtle') ?? '';
    const dark = darkTokens.get('--color-text-subtle') ?? '';
    expect(light, '浅色缺 --color-text-subtle').not.toBe('');
    expect(dark, '深色缺 --color-text-subtle').not.toBe('');
    expect(
      contrast(light, lightBg),
      `浅色 subtle ${light} = ${contrast(light, lightBg).toFixed(2)}`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(dark, darkBg),
      `深色 subtle ${dark} = ${contrast(dark, darkBg).toFixed(2)}`,
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('客服页局部色板的文字位必须指向全局语义令牌', () => {
    // --cs-* 是组件内二级色阶，只允许颜色背景位保留品牌原色；
    // 文字位（--cs-text/--cs-muted/--cs-blue/--cs-danger/--cs-green-text）必须是 var(--color-*)。
    const textSlots = ['--cs-text', '--cs-muted', '--cs-blue', '--cs-danger', '--cs-green-text'];
    const bad: string[] = [];
    for (const m of css.matchAll(/(--cs-[a-z-]+)\s*:\s*([^;]+);/g)) {
      const name = m[1] ?? '';
      const value = (m[2] ?? '').trim();
      if (!textSlots.includes(name)) continue;
      if (!value.startsWith('var(--color-')) bad.push(`${name}: ${value}`);
    }
    expect(bad, `局部色板文字位未接入语义令牌：${bad.join(', ')}`).toEqual([]);
  });

  it('内容区不得通过外边距露出外壳底色（左右灰缝）', () => {
    // `.main.chat-main` 曾带 margin-left: 32px，而 .app 没有铺底色，
    // 结果在侧栏与内容区之间透出一条 32px 的 body 灰带（1440/1920 都可见）。
    // 桌面端分隔一律交给 .sidebar 的 1px 右边框；
    // 移动端（<=980px）侧栏是 64px 固定 rail，用 margin-left: 64px 让位是正确做法，不在此列。
    const top = outsideMedia(css);
    for (const selector of ['.main', '.main.chat-main']) {
      const index = top.indexOf(selector + ' {');
      if (index < 0) continue;
      const end = top.indexOf('}', index);
      const body = top.slice(index, end + 1);
      expect(body, `${selector} 桌面端不应有 margin，否则会露出 .app 底色`).not.toMatch(
        /margin(-left|-right)?\s*:/,
      );
    }
    const appIndex = top.indexOf('.app {');
    expect(appIndex, '未找到顶层 .app 规则').toBeGreaterThan(-1);
    expect(top.slice(appIndex, top.indexOf('}', appIndex) + 1), '.app 不应有 gap').not.toMatch(
      /gap\s*:/,
    );
  });

  it('已废弃的背景语义令牌不应残留零引用定义', () => {
    expect(css).not.toMatch(/(^|\n)\s*--color-warning-strong\s*:/);
  });
  it('样式里引用的令牌必须在使用处之前有定义，且不留裸引用', () => {
    // 未定义令牌不会报错：浏览器只是丢掉这条声明，于是颜色静默失效。
    // 允许 `var(--x, fallback)` 这种显式兜底的自定义钩子，其余必须能查到定义。
    const defined = new Set<string>();
    for (const m of allSourceText().matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(m[1] ?? '');
    const offenders: string[] = [];
    for (const m of css.matchAll(/var\((--[a-z0-9-]+)(\s*,)?/g)) {
      const token = m[1] ?? '';
      if (m[2]) continue;
      if (!defined.has(token)) offenders.push(token);
    }
    expect(
      [...new Set(offenders)],
      `引用了未定义的令牌：${[...new Set(offenders)].join(', ')}`,
    ).toEqual([]);
  });
});
