import { chromium } from 'playwright';
const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const file =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
};
const lightRoutes = [
  '#/',
  '#/knowledge-bases',
  '#/knowledge-bases/kb_prod_docs_8f2a91',
  '#/knowledge-bases/kb_prod_docs_8f2a91/import?source=upload',
  '#/ai-services',
  '#/usage',
  '#/about',
  '#/admin/site-config',
  '#/settings/account',
  '#/settings/preferences',
  '#/settings/data',
  '#/privacy',
  '#/terms',
];
const darkRoutes = [
  '#/',
  '#/knowledge-bases',
  '#/knowledge-bases/kb_prod_docs_8f2a91',
  '#/knowledge-bases/kb_prod_docs_8f2a91/import?source=upload',
  '#/ai-services',
  '#/usage',
  '#/about',
  '#/admin/site-config',
  '#/settings/account',
  '#/settings/preferences',
  '#/settings/data',
];

async function newPage(w, h, dark = false) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  if (dark)
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('ragbase.theme', 'dark');
      } catch {}
    });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  return { ctx, page, errs };
}
const lum = (s) => {
  const m = String(s).match(/[\d.]+/g) || [];
  const a = m
    .slice(0, 3)
    .map(Number)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (fg, bg) => {
  const a = fg.match(/[\d.]+/g).map(Number),
    b = bg.match(/[\d.]+/g).map(Number);
  const L1 = lum(`rgb(${a[0]},${a[1]},${a[2]})`),
    L2 = lum(`rgb(${b[0]},${b[1]},${b[2]})`);
  return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
};
const brightScan = (page) =>
  page.evaluate(() => {
    const L = (s) => {
      const m = String(s).match(/[\d.]+/g) || [];
      const a = m
        .slice(0, 3)
        .map(Number)
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
      return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
    };
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el),
        r = el.getBoundingClientRect();
      if (
        s.display === 'none' ||
        s.visibility === 'hidden' ||
        r.width * r.height < 1800 ||
        r.bottom < 0 ||
        r.top > innerHeight
      )
        continue;
      const bg = s.backgroundColor;
      if (!bg || bg === 'rgba(0, 0, 0, 0)') continue;
      const a = bg.match(/[\d.]+/g).map(Number);
      if (a.length > 3 && a[3] < 0.6) continue;
      if (L(bg) > 0.35)
        out.push({
          cls: (typeof el.className === 'string' ? el.className : '')
            .split(/\s+/)
            .slice(0, 2)
            .join('.'),
          bg,
          area: Math.round(r.width * r.height),
        });
    }
    out.sort((a, b) => b.area - a.area);
    return out.slice(0, 4);
  });

// ===== 1. 浅色全路由：无运行时报错、无页面级横向溢出 =====
for (const [w, h] of [
  [1440, 900],
  [1000, 760],
  [390, 844],
  [320, 640],
]) {
  const { ctx, page, errs } = await newPage(w, h);
  for (const r of lightRoutes) {
    await page.goto(file + r);
    await page.waitForTimeout(260);
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: innerWidth,
    }));
    check(
      `light ${w}: ${r} no page/console error`,
      errs.length === 0,
      errs.slice(0, 2).join(' | '),
    );
    check(
      `light ${w}: ${r} no document horizontal overflow`,
      m.sw <= m.iw + 1,
      `scrollW=${m.sw} innerW=${m.iw}`,
    );
    errs.length = 0;
  }
  await ctx.close();
}

// ===== 2. 移动端模型服务列表：模型名完整可读，能力胶囊与操作按钮换行 =====
for (const [w, h] of [
  [390, 844],
  [320, 640],
]) {
  const { ctx, page, errs } = await newPage(w, h);
  await page.goto(file + '#/ai-services');
  await page.waitForTimeout(650);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.msc-mrow')].slice(0, 3).map((row) => {
      const n = row.querySelector('.msc-mrow-name'),
        rr = row.querySelector('.msc-mrow-right'),
        ar = row.querySelector('.msc-mrow-acts');
      const nr = n.getBoundingClientRect(),
        r = rr.getBoundingClientRect();
      return {
        name: n.innerText.trim(),
        fit: n.scrollWidth <= n.clientWidth + 1,
        wrapped: r.top >= nr.bottom - 1,
        rowW: row.scrollWidth <= row.clientWidth + 1,
        actsInside: ar.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1,
      };
    }),
  );
  check(`mobile ${w}: 模型列表至少渲染 3 行`, rows.length === 3);
  for (const row of rows) {
    check(`mobile ${w}: 模型名完整显示 ${row.name}`, row.fit);
    check(
      `mobile ${w}: 模型行能力/操作换行不挤压名称 ${row.name}`,
      row.wrapped && row.rowW && row.actsInside,
    );
  }
  check(`mobile ${w}: 模型服务无报错`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// ===== 3. 移动端偏好设置：时区完整显示不截断 =====
for (const [w, h] of [
  [390, 844],
  [320, 640],
]) {
  const { ctx, page, errs } = await newPage(w, h);
  await page.goto(file + '#/settings/preferences');
  await page.waitForTimeout(650);
  const tz = await page.evaluate(() => {
    const el = document.querySelector('#rbSettingsV7 .tz-value');
    const trig = el.closest('.tz-trigger');
    const s = getComputedStyle(el);
    return {
      text: el.innerText,
      fit: el.scrollWidth <= el.clientWidth + 1,
      ws: s.whiteSpace,
      overflow: s.overflow,
      h: Math.round(trig.getBoundingClientRect().height),
    };
  });
  check(
    `mobile ${w}: 时区名称含 Shanghai/Guangzhou 且完整显示`,
    tz.text.includes('Shanghai') && tz.text.includes('Guangzhou') && tz.fit,
    tz.text,
  );
  check(
    `mobile ${w}: 时区触发器允许换行承载长文案`,
    tz.ws === 'normal' && tz.overflow === 'visible' && tz.h >= 44,
    JSON.stringify(tz),
  );
  check(`mobile ${w}: 偏好设置无报错`, errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// ===== 4. 深色主题：知识库路由跟随全局深色，不再强制白底 =====
for (const [w, h] of [
  [1440, 900],
  [390, 844],
]) {
  const { ctx, page, errs } = await newPage(w, h, true);
  await page.goto(file + '#/knowledge-bases');
  await page.waitForTimeout(600);
  let d = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    scope: document.body.classList.contains('fg-light-scope'),
    bg: getComputedStyle(document.querySelector('.fg-kb-page')).backgroundColor,
  }));
  check(
    `dark ${w}: 知识库列表主题为 dark 且页面底色为深色`,
    d.theme === 'dark' && d.scope && lum(d.bg) < 0.2,
    JSON.stringify(d),
  );
  check(
    `dark ${w}: 知识库列表无大面积亮底残留`,
    (await brightScan(page)).length === 0,
    JSON.stringify(await brightScan(page)),
  );

  await page.goto(file + '#/knowledge-bases/kb_prod_docs_8f2a91');
  await page.waitForTimeout(600);
  d = await page.evaluate(() => ({
    bg: getComputedStyle(document.querySelector('.fg-kb-main')).backgroundColor,
    right: getComputedStyle(document.querySelector('.fg-kb-right')).backgroundColor,
  }));
  check(
    `dark ${w}: 知识库详情主区与右栏为深色`,
    lum(d.bg) < 0.25 && lum(d.right) < 0.25,
    JSON.stringify(d),
  );
  check(
    `dark ${w}: 知识库详情无大面积亮底残留`,
    (await brightScan(page)).length === 0,
    JSON.stringify(await brightScan(page)),
  );

  await page.locator('.fg-coll-name .name').first().click();
  await page.waitForTimeout(650);
  d = await page.evaluate(() => ({
    hash: location.hash,
    cards: [...document.querySelectorAll('.fgd-card')].map(
      (c) => getComputedStyle(c).backgroundColor,
    ),
    modal: null,
  }));
  check(
    `dark ${w}: 资料详情分块卡片全部为深色底`,
    d.hash.includes('/items/') && d.cards.length >= 3 && d.cards.every((c) => lum(c) < 0.3),
    JSON.stringify(d.cards),
  );
  check(
    `dark ${w}: 资料详情无大面积亮底残留`,
    (await brightScan(page)).length === 0,
    JSON.stringify(await brightScan(page)),
  );

  await page.goto(file + '#/knowledge-bases/kb_prod_docs_8f2a91/import?source=upload');
  await page.waitForTimeout(600);
  d = await page.evaluate(() => {
    const p = getComputedStyle(document.querySelector('.kb-import-page.fgi-page')).backgroundColor,
      s = getComputedStyle(document.querySelector('.fgi-steps')).backgroundColor;
    const a = s.match(/[\d.]+/g).map(Number);
    return { page: p, steps: s, stepsAlpha: a.length > 3 ? a[3] : 1 };
  });
  check(
    `dark ${w}: 导入向导页面与步骤条为深色`,
    lum(d.page) < 0.25 && (d.stepsAlpha < 0.2 || lum(d.steps) < 0.3),
    JSON.stringify(d),
  );
  check(
    `dark ${w}: 导入向导无大面积亮底残留`,
    (await brightScan(page)).length === 0,
    JSON.stringify(await brightScan(page)),
  );

  await page.goto(file + '#/knowledge-bases/kb_prod_docs_8f2a91');
  await page.waitForTimeout(550);
  await page.locator('.fg-kb-tab').filter({ hasText: '搜索测试' }).first().click();
  await page.waitForTimeout(350);
  await page.locator('button').filter({ hasText: '搜索配置' }).first().click();
  await page.waitForTimeout(350);
  d = await page.evaluate(() => {
    const m = document.querySelector('.modal.fg-searchcfg'),
      t = m.querySelector('.modal-title');
    return { bg: getComputedStyle(m).backgroundColor, color: getComputedStyle(t).color };
  });
  check(
    `dark ${w}: 搜索配置弹窗为深色底、标题为浅色字`,
    lum(d.bg) < 0.3 && lum(d.color) > 0.55 && contrast(d.color, d.bg) >= 4.5,
    JSON.stringify(d),
  );
  check(
    `dark ${w}: 搜索配置弹窗无大面积亮底残留`,
    (await brightScan(page)).length === 0,
    JSON.stringify(await brightScan(page)),
  );
  check(`dark ${w}: 知识库深色流程无报错`, errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();
}

// ===== 5. 深色主题：全局侧栏新建对话与强调文字可读 =====
{
  const { ctx, page, errs } = await newPage(1440, 900, true);
  for (const r of darkRoutes) {
    await page.goto(file + r);
    await page.waitForTimeout(350);
    const m = await page.evaluate(() => {
      const b = document.querySelector('.new-chat-btn');
      if (!b) return null;
      const s = getComputedStyle(b);
      return { fg: s.color, bg: s.backgroundColor, theme: document.documentElement.dataset.theme };
    });
    if (m)
      check(
        `dark: ${r} 新建对话按钮文字对比度 >= 4.5`,
        m.theme === 'dark' && contrast(m.fg, m.bg) >= 4.5,
        JSON.stringify(m),
      );
  }
  await page.goto(file + '#/ai-services');
  await page.waitForTimeout(450);
  const link = await page.evaluate(() => {
    const a = document.querySelector('.msc-field-link');
    const s = getComputedStyle(a),
      p = getComputedStyle(a.parentElement);
    return { fg: s.color, bg: p.backgroundColor };
  });
  check(
    'dark: 模型服务「获取 API 密钥」链接对比度 >= 4.5',
    contrast(link.fg, link.bg) >= 4.5,
    JSON.stringify(link),
  );
  check('dark: 全局深色巡检无报错', errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log('\n===== SUMMARY =====');
console.log(
  `TOTAL ${results.length} | PASS ${results.length - failed.length} | FAIL ${failed.length}`,
);
if (failed.length) {
  console.log('FAILED: ' + failed.map((f) => f.name).join(' ;; '));
  process.exit(1);
}
