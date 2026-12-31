import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const url =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html#/usage';
const outDir = '/home/user/Doubao/chats/38461353245764866/tmp/cap/dl';
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
};
const txt = async (page, sel) => page.locator(sel).first().innerText();

async function openPage(viewport, dark = false) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await page.goto(url);
  if (dark) {
    await page.evaluate(() => localStorage.setItem('ragbase.theme', 'dark'));
    await page.reload();
  }
  await page.waitForTimeout(650);
  return { ctx, page, errs };
}

// ===== Desktop functional =====
const { ctx, page, errs } = await openPage({ width: 1440, height: 900 });
check('desktop: no page errors', errs.length === 0, errs.join(';'));
check('desktop: usage root rendered', (await page.locator('#rbUsageV8').count()) === 1);
check('desktop: overview title', (await txt(page, '#rbUsageV8 .cu-page-title')) === '概览');
const desc = await txt(page, '#rbUsageV8 .cu-page-desc');
check(
  'desktop: summary has window / tokens / requests',
  /最近 30 天 \/ .+ Token \/ .+ 个请求/.test(desc),
  desc,
);
check(
  'desktop: 3 window options',
  (await page.locator('#rbUsageV8 .cu-page-actions .cu-seg button').count()) === 3,
);
check(
  'desktop: default window 30d active',
  (await txt(page, '#rbUsageV8 .cu-page-actions .cu-seg .is-active')) === '最近 30 天',
);

const cardLabels = await page.locator('#rbUsageV8 .cu-cell-label').allInnerTexts();
check('desktop: 8 metric & insight cells', cardLabels.length === 8, cardLabels.join(' | '));
check(
  'desktop: metric labels match Cherry',
  [
    '总成本',
    '请求数',
    '总 Token 数',
    '缓存命中率',
    '活跃天数',
    '高峰日',
    '用量最高模型',
    '日均',
  ].every((l) => cardLabels.includes(l)),
);
check('desktop: 4 sparklines', (await page.locator('#rbUsageV8 .cu-spark').count()) === 4);
check('desktop: 4 delta rows', (await page.locator('#rbUsageV8 .cu-delta-row').count()) === 4);
check(
  'desktop: cost disclosure helper',
  (await page.locator('#rbUsageV8').innerText()).includes(
    '总计可能包含本地成本估算；实际费用以服务商账单为准。',
  ),
);
check(
  'desktop: cache observed helper',
  (await page.locator('#rbUsageV8').innerText()).includes('可观测输入：'),
);
check(
  'desktop: cache hit rate formatted',
  /\d+\.\d%/.test(await page.locator('#rbUsageV8 .cu-cell-value').nth(3).innerText()),
);

const heatCells = await page.locator('#rbUsageV8 .cu-heat-cell').count();
check('desktop: heatmap at least 365 cells', heatCells >= 365, String(heatCells));
check(
  'desktop: heatmap has active cells',
  (await page
    .locator(
      '#rbUsageV8 .cu-heat-1,#rbUsageV8 .cu-heat-2,#rbUsageV8 .cu-heat-3,#rbUsageV8 .cu-heat-4',
    )
    .count()) > 0,
);
check(
  'desktop: heatmap month labels',
  (await page.locator('#rbUsageV8 .cu-heat-month').allInnerTexts()).filter(Boolean).length >= 6,
);
await page.hover('#rbUsageV8 .cu-heat-4');
await page.waitForTimeout(80);
const tip = await txt(page, '#cuTip');
check(
  'desktop: heatmap tooltip date/value/requests',
  /\d{4}年\d+月\d+日/.test(tip) && /Token/.test(tip) && /个请求/.test(tip),
  tip.replace(/\n/g, ' / '),
);
await page.mouse.move(5, 5);
const heatBefore = await page.evaluate(() =>
  [...document.querySelectorAll('#rbUsageV8 .cu-heat-cell')].map((el) => el.className).join('|'),
);
await page.click('#rbUsageV8 .cu-heat-toggle button:nth-child(2)');
await page.waitForTimeout(150);
check(
  'desktop: heatmap cost metric active',
  (await txt(page, '#rbUsageV8 .cu-heat-toggle .is-active')) === '成本',
);
const heatAfter = await page.evaluate(() =>
  [...document.querySelectorAll('#rbUsageV8 .cu-heat-cell')].map((el) => el.className).join('|'),
);
check('desktop: heatmap re-thresholds for cost', heatBefore !== heatAfter);
await page.hover('#rbUsageV8 .cu-heat-1');
await page.waitForTimeout(80);
check('desktop: heatmap cost tooltip', (await txt(page, '#cuTip')).includes('成本 $'));
await page.mouse.move(5, 5);
await page.click('#rbUsageV8 .cu-heat-toggle button:nth-child(1)');
await page.waitForTimeout(120);

// controls defaults
const selectVals = await page
  .locator('#rbUsageV8 .cu-control select')
  .evaluateAll((els) => els.map((e) => e.value));
check(
  'desktop: default controls provider/tokens/10',
  selectVals.join(',') === 'provider,tokens,10',
  selectVals.join(','),
);
check(
  'desktop: 4 group options',
  (await page.locator('#rbUsageV8 .cu-control--group option').count()) === 4,
);
check(
  'desktop: 3 metric options',
  (await page.locator('#rbUsageV8 .cu-control--metric option').count()) === 3,
);
check(
  'desktop: top options 5/10/20',
  (await page.locator('#rbUsageV8 .cu-control--top option').allInnerTexts()).join(',') ===
    '5,10,20',
);
check(
  'desktop: 3 chart buttons',
  (await page.locator('#rbUsageV8 .cu-control--chart button').count()) === 3,
);
check(
  'desktop: 4 rollup options',
  (await page.locator('#rbUsageV8 .cu-control--rollup button').count()) === 4,
);
check(
  'desktop: default daily active',
  (await txt(page, '#rbUsageV8 .cu-control--rollup .is-active')) === '按天',
);
check(
  'desktop: default bar chart active',
  (await page.locator('#rbUsageV8 .cu-control--chart .is-active').getAttribute('aria-label')) ===
    '柱状图',
);
check(
  'desktop: chart svg rendered',
  (await page.locator('#rbUsageV8 .cu-chart-svg').count()) === 1,
);
check(
  'desktop: stacked bar segments rendered',
  (await page.locator('#rbUsageV8 .cu-bar-seg').count()) > 20,
);
const legend = await page.locator('#rbUsageV8 .cu-chart-legend .cu-legend-name').allInnerTexts();
check(
  'desktop: provider legend 4 items',
  legend.length === 4 && legend.includes('DeepSeek') && legend.includes('OpenAI'),
  legend.join(','),
);

// export overview
const overviewExportTrigger = page.locator('#rbUsageV8 .cu-export-trigger').first();
await overviewExportTrigger.scrollIntoViewIfNeeded();
await page.waitForTimeout(160);
await overviewExportTrigger.click();
await page.waitForTimeout(80);
check(
  'desktop: export menu opens in body portal',
  (await page.locator('#cuExportMenu:not([hidden])').count()) === 1 &&
    (await overviewExportTrigger.getAttribute('aria-expanded')) === 'true',
);
check(
  'desktop: export menu has excel & csv',
  (await page.locator('#cuExportMenu button').allInnerTexts()).join('|').includes('Excel') &&
    (await page.locator('#cuExportMenu button').allInnerTexts()).join('|').includes('CSV'),
);
await page.keyboard.press('Escape');
await page.waitForTimeout(60);
check(
  'desktop: Esc closes export menu and restores trigger focus',
  (await page.locator('#cuExportMenu').isHidden()) &&
    (await overviewExportTrigger.getAttribute('aria-expanded')) === 'false' &&
    (await page.evaluate(
      () =>
        !!document.activeElement && document.activeElement.classList.contains('cu-export-trigger'),
    )),
);
await overviewExportTrigger.click();
await page.waitForTimeout(60);
await page.mouse.click(5, 5);
await page.waitForTimeout(60);
check(
  'desktop: export menu closes on outside click',
  (await page.locator('#cuExportMenu').isHidden()) &&
    (await overviewExportTrigger.getAttribute('aria-expanded')) === 'false',
);

// chart filter click -> requests
await page.locator('#rbUsageV8 .cu-bar-seg.is-clickable').first().scrollIntoViewIfNeeded();
await page.locator('#rbUsageV8 .cu-bar-seg.is-clickable').first().click();
await page.waitForTimeout(300);
check('chart click opens requests view', (await txt(page, '#rbUsageV8 .cu-page-title')) === '请求');
check(
  'chart click renders filter chip',
  (await page.locator('#rbUsageV8 .cu-chip-label').count()) === 1,
  await txt(page, '#rbUsageV8 .cu-chip-label'),
);
check(
  'chart click requests desc',
  (await txt(page, '#rbUsageV8 .cu-page-desc')).includes('最近 30 天 · 模型服务'),
);
check('chart click filtered rows exist', (await page.locator('#rbUsageV8 tbody tr').count()) > 0);
const filteredCount = await txt(page, '#rbUsageV8 .cu-table-count');
await page.click('#rbUsageV8 .cu-chip button');
await page.waitForTimeout(200);
check(
  'clear filter chip removes filter',
  (await page.locator('#rbUsageV8 .cu-chip').count()) === 0,
);
const fullCount = parseInt((await txt(page, '#rbUsageV8 .cu-table-count')).replace(/\D/g, ''), 10);
check(
  'clear filter restores 30d count',
  fullCount > parseInt(filteredCount.replace(/\D/g, ''), 10),
  `${filteredCount} -> ${fullCount}`,
);
check('requests table has 7 columns', (await page.locator('#rbUsageV8 thead th').count()) === 7);
check(
  'requests table first page 20 rows',
  (await page.locator('#rbUsageV8 tbody tr').count()) === 20,
);
await page.click('#rbUsageV8 .cu-loadmore button');
await page.waitForTimeout(150);
check('load more adds 20 rows', (await page.locator('#rbUsageV8 tbody tr').count()) === 40);
await page.click('#rbUsageV8 th button.cu-sort-btn[aria-label="按Token排序"]');
await page.waitForTimeout(120);
check(
  'sort by token activates column',
  (await page.locator('#rbUsageV8 th button.cu-sort-btn.is-active').getAttribute('aria-label')) ===
    '按Token排序',
);
const tokenDesc = await txt(page, '#rbUsageV8 tbody tr td:nth-child(4) .cu-token-main');
await page.click('#rbUsageV8 th button.cu-sort-btn[aria-label="按Token排序"]');
await page.waitForTimeout(120);
const tokenAsc = await txt(page, '#rbUsageV8 tbody tr td:nth-child(4) .cu-token-main');
check('sort by token toggles order', tokenDesc !== tokenAsc, tokenDesc + ' -> ' + tokenAsc);

// export csv & xlsx from requests
await page.click('#rbUsageV8 .cu-export-trigger');
await page.waitForTimeout(80);
let [dl] = await Promise.all([
  page.waitForEvent('download'),
  page.click('#cuExportMenu button:nth-child(2)'),
]);
const csvPath = path.join(outDir, 'usage_test.csv');
await dl.saveAs(csvPath);
const csvLines = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/).length - 1;
check(
  'CSV export row count = filtered table count',
  csvLines === fullCount,
  `${csvLines} vs ${fullCount}`,
);
check(
  'CSV has BOM and headers',
  fs.readFileSync(csvPath, 'utf8').charCodeAt(0) === 0xfeff &&
    fs.readFileSync(csvPath, 'utf8').includes('模型,供应商,来源,日期'),
);
check('export closes menu after CSV', await page.locator('#cuExportMenu').isHidden());
await page.waitForTimeout(120);
await page.click('#rbUsageV8 .cu-export-trigger');
await page.waitForTimeout(80);
[dl] = await Promise.all([
  page.waitForEvent('download'),
  page.click('#cuExportMenu button:nth-child(1)'),
]);
const xlsxPath = path.join(outDir, 'usage_test.xlsx');
await dl.saveAs(xlsxPath);
const xbuf = fs.readFileSync(xlsxPath);
check(
  'XLSX export downloads zip workbook',
  xbuf.length > 1000 && xbuf[0] === 0x50 && xbuf[1] === 0x4b,
  String(xbuf.length),
);
check('export toast shown', (await page.locator('#cuToast').innerText()).includes('已导出'));
check('export closes menu after XLSX', await page.locator('#cuExportMenu').isHidden());

// window change in requests clears filter & stays requests
await page.click('#rbUsageV8 .cu-page-actions .cu-seg button:nth-child(2)');
await page.waitForTimeout(250);
check(
  'window change keeps requests view',
  (await txt(page, '#rbUsageV8 .cu-page-title')) === '请求',
);
check(
  'window change updates desc to 90d',
  (await txt(page, '#rbUsageV8 .cu-page-desc')).startsWith('最近 90 天 ·'),
);
check(
  'window change clears filter chip',
  (await page.locator('#rbUsageV8 .cu-chip').count()) === 0,
);
const count90 = parseInt((await txt(page, '#rbUsageV8 .cu-table-count')).replace(/\D/g, ''), 10);
check('90d has more records than 30d', count90 > fullCount, `${fullCount} -> ${count90}`);

// back to overview, reset 30d, total rollup / pie / line
await page.click('#rbUsageV8 .cu-back-row button');
await page.waitForTimeout(200);
await page.click('#rbUsageV8 .cu-page-actions .cu-seg button:nth-child(1)');
await page.waitForTimeout(200);
check('back returns to overview', (await txt(page, '#rbUsageV8 .cu-page-title')) === '概览');
await page.click('#rbUsageV8 .cu-control--rollup button:nth-child(1)');
await page.waitForTimeout(150);
check(
  'total rollup shows total header',
  (await page.locator('#rbUsageV8 .cu-total-head').count()) === 1 &&
    (await txt(page, '#rbUsageV8 .cu-total-head')).includes('总计 · Token'),
);
check(
  'line chart disabled in total rollup',
  await page.locator('#rbUsageV8 .cu-control--chart button:nth-child(2)').isDisabled(),
);
check(
  'total bar renders 4 provider bars',
  (await page.locator('#rbUsageV8 .cu-bar-seg').count()) === 4,
);
await page.click('#rbUsageV8 .cu-control--chart button:nth-child(3)');
await page.waitForTimeout(150);
check('total pie renders 4 slices', (await page.locator('#rbUsageV8 .cu-pie-slice').count()) === 4);
await page.locator('#rbUsageV8 .cu-pie-legend button').first().click();
await page.waitForTimeout(200);
check(
  'total pie slice jumps to filtered requests',
  (await txt(page, '#rbUsageV8 .cu-page-title')) === '请求' &&
    (await page.locator('#rbUsageV8 .cu-chip').count()) === 1,
);
await page.click('#rbUsageV8 .cu-chip button');
await page.waitForTimeout(120);
await page.click('#rbUsageV8 .cu-back-row button');
await page.waitForTimeout(200);
await page.click('#rbUsageV8 .cu-control--rollup button:nth-child(4)');
await page.waitForTimeout(120);
await page.click('#rbUsageV8 .cu-control--chart button:nth-child(2)');
await page.waitForTimeout(150);
check(
  'line chart works outside total rollup',
  (await page.locator('#rbUsageV8 .cu-line-path').count()) >= 1,
);
const dotCount = await page.locator('#rbUsageV8 .cu-line-dot').count();
check('line chart renders points', dotCount > 0, String(dotCount));
await page.locator('#rbUsageV8 .cu-line-dot').first().scrollIntoViewIfNeeded();
await page.locator('#rbUsageV8 .cu-line-dot').first().click({ force: true });
await page.waitForTimeout(200);
check(
  'line point jumps to filtered requests',
  (await txt(page, '#rbUsageV8 .cu-page-title')) === '请求' &&
    (await page.locator('#rbUsageV8 .cu-chip-label').innerText()).includes('2026年12月'),
);
await page.click('#rbUsageV8 .cu-chip button');
await page.waitForTimeout(120);
await page.click('#rbUsageV8 .cu-back-row button');
await page.waitForTimeout(200);

// pie timeline controls
await page.click('#rbUsageV8 .cu-control--rollup button:nth-child(3)');
await page.waitForTimeout(120);
await page.click('#rbUsageV8 .cu-control--chart button:nth-child(3)');
await page.waitForTimeout(180);
const pieLabel1 = await txt(page, '#rbUsageV8 .cu-pie-timeline-label');
await page.click('#rbUsageV8 .cu-pie-timeline button:first-child');
await page.waitForTimeout(150);
const pieLabel2 = await txt(page, '#rbUsageV8 .cu-pie-timeline-label');
check('pie timeline prev changes frame', pieLabel1 !== pieLabel2, pieLabel1 + ' -> ' + pieLabel2);
check('pie timeline shows frame counter', /\d+\/\d+/.test(pieLabel2), pieLabel2);

// grouping model + top 5 -> "其他"
await page.click('#rbUsageV8 .cu-control--rollup button:nth-child(2)');
await page.waitForTimeout(100);
await page.selectOption('#rbUsageV8 .cu-control--group select', 'model');
await page.waitForTimeout(150);
await page.selectOption('#rbUsageV8 .cu-control--top select', '5');
await page.waitForTimeout(150);
await page.click('#rbUsageV8 .cu-control--chart button:nth-child(1)');
await page.waitForTimeout(150);
const modelLegend = await page
  .locator('#rbUsageV8 .cu-chart-legend .cu-legend-name')
  .allInnerTexts();
check(
  'top 5 model groups add 其他 series',
  modelLegend.includes('其他') && modelLegend.length === 6,
  modelLegend.join(','),
);
check(
  '其他 series is not clickable',
  (await page
    .locator('#rbUsageV8 .cu-legend-item')
    .filter({ hasText: '其他' })
    .evaluateAll((els) => els.every((e) => e.tagName !== 'BUTTON'))) === true,
);

// ===== Responsive =====
await ctx.close();
for (const [w, h, cols, label] of [
  [1280, 800, 4, '1280'],
  [1000, 760, 2, '1000'],
  [390, 844, 1, '390'],
  [320, 700, 1, '320'],
]) {
  const s = await openPage({ width: w, height: h });
  const info = await s.page.evaluate(() => {
    const root = document.getElementById('rbUsageV8');
    const cols = getComputedStyle(
      document.querySelector('#rbUsageV8 .cu-metrics-grid'),
    ).gridTemplateColumns.split(' ').length;
    const bad = [...document.querySelectorAll('#rbUsageV8 *')].filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || el.closest('.cu-heatmap-scroll,.cu-table-scroll,.cu-export-menu'))
        return false;
      return r.right > window.innerWidth + 1 || r.left < -1;
    }).length;
    const hs = document.querySelector('.cu-heatmap-scroll');
    return {
      cols,
      bad,
      rootSW: root.scrollWidth,
      rootCW: root.clientWidth,
      heatScrolled: hs ? hs.scrollLeft : -1,
      heatSW: hs ? hs.scrollWidth : 0,
      heatCW: hs ? hs.clientWidth : 0,
    };
  });
  check(`responsive ${label}: ${cols} metric columns`, info.cols === cols, JSON.stringify(info));
  check(
    `responsive ${label}: no horizontal overflow`,
    info.bad === 0 && info.rootSW <= info.rootCW,
    JSON.stringify(info),
  );
  if (label === '390') {
    check(
      'mobile: heatmap scrolled to latest',
      info.heatSW <= info.heatCW || info.heatScrolled > 0,
      JSON.stringify(info),
    );
    await s.page.evaluate(() => (document.getElementById('rbUsageV8').scrollTop = 0));
    await s.page.locator('#rbUsageV8 .cu-head-actions button:has-text("请求 ·")').click();
    await s.page.waitForTimeout(250);
    const t = await s.page.evaluate(() => {
      const sc = document.querySelector('.cu-table-scroll');
      return {
        title: document.querySelector('#rbUsageV8 .cu-page-title')?.innerText,
        sw: sc.scrollWidth,
        cw: sc.clientWidth,
        count: document.querySelector('.cu-table-count')?.innerText,
      };
    });
    check(
      'mobile: requests view opens with horizontal table scroll',
      t.title === '请求' && t.sw > t.cw && /条记录/.test(t.count),
      JSON.stringify(t),
    );
    await s.page.click('#rbUsageV8 .cu-back-row button');
    await s.page.waitForTimeout(150);
    await s.page.selectOption('#rbUsageV8 .cu-control--group select', 'model').catch(() => {});
  }
  check(`responsive ${label}: no page errors`, s.errs.length === 0, s.errs.join(';'));
  await s.ctx.close();
}

// ===== Dark theme =====
{
  const d = await openPage({ width: 1440, height: 900 }, true);
  const info = await d.page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.getElementById('rbUsageV8')).backgroundColor,
    cells: document.querySelectorAll('#rbUsageV8 .cu-cell').length,
    chart: !!document.querySelector('#rbUsageV8 .cu-chart-svg'),
  }));
  check(
    'dark: theme applied and usage renders',
    info.theme === 'dark' && info.cells === 8 && info.chart,
    JSON.stringify(info),
  );
  check('dark: no page errors', d.errs.length === 0, d.errs.join(';'));
  await d.ctx.close();
}

// ===== Overlay / dialog / spacing audit =====
{
  const a = await openPage({ width: 1440, height: 900 });
  const pg = a.page;
  check(
    'audit: no modal dialog in usage module',
    (await pg
      .locator('#rbUsageV8 [role="dialog"], #rbUsageV8 dialog, #rbUsageV8 .modal')
      .count()) === 0,
  );
  const trg = pg.locator('#rbUsageV8 .cu-export-trigger').first();
  await trg.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(150);
  await trg.focus();
  await pg.keyboard.press('ArrowDown');
  await pg.waitForTimeout(100);
  check(
    'audit: ArrowDown opens menu and focuses first item',
    await pg.evaluate(
      () =>
        !document.getElementById('cuExportMenu').hidden &&
        document.activeElement.textContent.includes('Excel'),
    ),
  );
  await pg.keyboard.press('ArrowDown');
  await pg.waitForTimeout(60);
  check(
    'audit: menu arrow-down moves to CSV',
    await pg.evaluate(() => document.activeElement.textContent.includes('CSV')),
  );
  await pg.keyboard.press('ArrowUp');
  await pg.waitForTimeout(60);
  check(
    'audit: menu arrow-up moves back to Excel',
    await pg.evaluate(() => document.activeElement.textContent.includes('Excel')),
  );
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(60);
  check(
    'audit: menu Esc restores focus to trigger',
    await pg.evaluate(
      () =>
        document.getElementById('cuExportMenu').hidden &&
        document.activeElement.classList.contains('cu-export-trigger'),
    ),
  );
  await trg.click();
  await pg.waitForTimeout(60);
  await pg.keyboard.press('Tab');
  await pg.waitForTimeout(80);
  check('audit: Tab away closes menu', await pg.locator('#cuExportMenu').isHidden());
  await trg.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(150);
  await trg.click();
  await pg.waitForTimeout(60);
  await pg.evaluate(() => {
    document.getElementById('rbUsageV8').scrollTop += 40;
  });
  await pg.waitForTimeout(120);
  check('audit: scroll closes export menu', await pg.locator('#cuExportMenu').isHidden());
  await trg.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(150);
  await trg.click();
  await pg.waitForTimeout(60);
  await pg.setViewportSize({ width: 1400, height: 880 });
  await pg.waitForTimeout(120);
  check('audit: resize closes export menu', await pg.locator('#cuExportMenu').isHidden());
  // tooltip padding & clamp
  await pg.setViewportSize({ width: 1440, height: 900 });
  await pg.waitForTimeout(200);
  const heatTarget = pg.locator('#rbUsageV8 .cu-heat-cell[tabindex="0"]').last();
  await heatTarget.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(150);
  await heatTarget.hover();
  await pg.waitForTimeout(120);
  const tipInfo = await pg.evaluate(() => {
    const t = document.getElementById('cuTip');
    const r = t.getBoundingClientRect();
    const cs = getComputedStyle(t);
    return {
      disp: cs.display,
      pad: cs.padding,
      l: r.left,
      r: r.right,
      t: r.top,
      b: r.bottom,
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  check('audit: tooltip padding uses tokens (8px 10px)', tipInfo.pad === '8px 10px', tipInfo.pad);
  check(
    'audit: tooltip stays inside viewport',
    tipInfo.disp === 'block' &&
      tipInfo.l >= 0 &&
      tipInfo.r <= tipInfo.vw &&
      tipInfo.t >= 0 &&
      tipInfo.b <= tipInfo.vh,
    JSON.stringify(tipInfo),
  );
  await pg.mouse.move(5, 5);
  await pg.waitForTimeout(80);
  // route change closes menu & toast
  await trg.scrollIntoViewIfNeeded();
  await pg.waitForTimeout(150);
  await trg.click();
  await pg.waitForTimeout(60);
  await pg.evaluate(() => window.cuExport('overview', 'csv'));
  await pg.waitForTimeout(160);
  await pg.evaluate(() => {
    location.hash = '#/settings/account';
  });
  await pg.waitForTimeout(320);
  check(
    'audit: route change hides toast & closes menu',
    await pg.evaluate(
      () =>
        !document.getElementById('cuToast').classList.contains('is-visible') &&
        document.getElementById('cuExportMenu').hidden,
    ),
  );
  check('audit: no errors desktop audit', a.errs.length === 0, a.errs.join(';'));
  await a.ctx.close();
}
{
  // short viewport: menu flips above trigger near bottom
  const a = await openPage({ width: 1440, height: 600 });
  const pg = a.page;
  await pg.evaluate(() => {
    const root = document.getElementById('rbUsageV8');
    const t = document.querySelector('#rbUsageV8 .cu-export-trigger');
    root.scrollTop += t.getBoundingClientRect().top - 520;
  });
  await pg.waitForTimeout(160);
  await pg.click('#rbUsageV8 .cu-export-trigger');
  await pg.waitForTimeout(80);
  const flip = await pg.evaluate(() => {
    const m = document.getElementById('cuExportMenu').getBoundingClientRect();
    const t = document.querySelector('#rbUsageV8 .cu-export-trigger').getBoundingClientRect();
    return {
      mb: m.bottom,
      mt: m.top,
      tt: t.top,
      vh: innerHeight,
      l: m.left,
      r: m.right,
      vw: innerWidth,
    };
  });
  check(
    'audit: menu flips above trigger near viewport bottom',
    flip.mb <= flip.tt && flip.mt >= 8 && flip.mb <= flip.vh - 8,
    JSON.stringify(flip),
  );
  await a.ctx.close();
}
for (const [w, h, label] of [
  [390, 844, '390'],
  [320, 700, '320'],
]) {
  const a = await openPage({ width: w, height: h });
  const pg = a.page;
  await pg.locator('#rbUsageV8 .cu-export-trigger').first().scrollIntoViewIfNeeded();
  await pg.waitForTimeout(150);
  await pg.click('#rbUsageV8 .cu-export-trigger');
  await pg.waitForTimeout(80);
  let rect = await pg.evaluate(() => {
    const r = document.getElementById('cuExportMenu').getBoundingClientRect();
    return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight };
  });
  check(
    `audit ${label}: overview export menu inside viewport`,
    rect.l >= 8 && rect.r <= rect.vw - 8 && rect.t >= 8 && rect.b <= rect.vh - 8,
    JSON.stringify(rect),
  );
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(60);
  await pg.locator('#rbUsageV8 .cu-head-actions button:has-text("请求 ·")').click();
  await pg.waitForTimeout(250);
  const headNoChip = await pg.evaluate(() => {
    const hr = document.querySelector('.cu-panel-head').getBoundingClientRect();
    const br = document.querySelector('.cu-export-trigger').getBoundingClientRect();
    const cr = document.querySelector('.cu-table-count').getBoundingClientRect();
    return {
      h: hr.height,
      btnTop: br.top,
      cntTop: cr.top,
      btnRight: br.right,
      headRight: hr.right,
    };
  });
  check(
    `audit ${label}: compact requests header (no chip)`,
    headNoChip.h <= 60 && Math.abs(headNoChip.btnTop - headNoChip.cntTop) <= 1,
    JSON.stringify(headNoChip),
  );
  await pg.click('#rbUsageV8 .cu-export-trigger');
  await pg.waitForTimeout(80);
  rect = await pg.evaluate(() => {
    const r = document.getElementById('cuExportMenu').getBoundingClientRect();
    return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight };
  });
  check(
    `audit ${label}: requests export menu inside viewport`,
    rect.l >= 8 && rect.r <= rect.vw - 8 && rect.t >= 8 && rect.b <= rect.vh - 8,
    JSON.stringify(rect),
  );
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(60);
  if (label === '390') {
    // touch tooltip visible then dismissed by tapping elsewhere
    const tctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const tpg = await tctx.newPage();
    await tpg.goto(url.replace('#/usage', '#/usage'));
    await tpg.waitForTimeout(500);
    await tpg.evaluate(() => {
      const root = document.getElementById('rbUsageV8');
      const h = document.querySelector('.cu-heat');
      root.scrollTop =
        h.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 110;
    });
    await tpg.waitForTimeout(220);
    const cell = tpg.locator('#rbUsageV8 .cu-heat-cell[tabindex="0"]').last();
    await cell.tap();
    await tpg.waitForTimeout(120);
    check(
      'audit mobile: tap heat cell shows tooltip',
      await tpg.evaluate(
        () => getComputedStyle(document.getElementById('cuTip')).display === 'block',
      ),
    );
    await tpg.touchscreen.tap(200, 70);
    await tpg.waitForTimeout(100);
    check(
      'audit mobile: tap empty area hides tooltip',
      await tpg.evaluate(
        () => getComputedStyle(document.getElementById('cuTip')).display === 'none',
      ),
    );
    await tpg.evaluate(() => {
      const root = document.getElementById('rbUsageV8');
      const h = [...document.querySelectorAll('#rbUsageV8 .cu-section-title')].find(
        (x) => x.textContent.trim() === '分析',
      );
      const el = h.closest('section');
      root.scrollTop =
        el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 10;
    });
    await tpg.waitForTimeout(220);
    const hit = tpg.locator('.cu-bar-hit').nth(8);
    await hit.scrollIntoViewIfNeeded();
    await tpg.waitForTimeout(120);
    const hb = await hit.boundingBox();
    if (hb) {
      await tpg.touchscreen.tap(hb.x + hb.width / 2, hb.y + hb.height / 2);
      await tpg.waitForTimeout(150);
    }
    const touchTip = await tpg.evaluate(() => {
      const t = document.getElementById('cuTip');
      const r = t.getBoundingClientRect();
      return {
        disp: getComputedStyle(t).display,
        l: r.left,
        r: r.right,
        t: r.top,
        b: r.bottom,
        vw: innerWidth,
        vh: innerHeight,
      };
    });
    check(
      'audit mobile: touch chart tooltip stays visible & inside viewport',
      touchTip.disp === 'block' &&
        touchTip.l >= 0 &&
        touchTip.r <= touchTip.vw &&
        touchTip.t >= 0 &&
        touchTip.b <= touchTip.vh,
      JSON.stringify(touchTip),
    );
    await tctx.close();
    // toast on mobile fits viewport and hides after route
    await pg.evaluate(() => window.cuExport('overview', 'csv'));
    await pg.waitForTimeout(180);
    const toast = await pg.evaluate(() => {
      const t = document.getElementById('cuToast');
      const r = t.getBoundingClientRect();
      return {
        l: r.left,
        r: r.right,
        b: r.bottom,
        vw: innerWidth,
        vh: innerHeight,
        vis: getComputedStyle(t).visibility,
      };
    });
    check(
      'audit 390: toast fits viewport above bottom safe area',
      toast.vis === 'visible' &&
        toast.l >= 16 &&
        toast.r <= toast.vw - 16 &&
        toast.b <= toast.vh - 16,
      JSON.stringify(toast),
    );
  }
  if (label === '320') {
    // apply filter chip on 320 to verify wrapping header and no overflow
    await pg.evaluate(() => cuBackOverview());
    await pg.waitForTimeout(200);
    await pg.locator('#rbUsageV8 .cu-bar-seg.is-clickable').first().click({ force: true });
    await pg.waitForTimeout(250);
    const chipHead = await pg.evaluate(() => {
      const root = document.getElementById('rbUsageV8');
      const hr = document.querySelector('.cu-panel-head').getBoundingClientRect();
      const br = document.querySelector('.cu-export-trigger').getBoundingClientRect();
      const cr = document.querySelector('.cu-chip').getBoundingClientRect();
      const cnt = document.querySelector('.cu-table-count').getBoundingClientRect();
      return {
        h: hr.height,
        btnTop: br.top,
        cntTop: cnt.top,
        btnRight: br.right,
        chipBottom: cr.bottom,
        chipRight: cr.right,
        sw: root.scrollWidth,
        cw: root.clientWidth,
        chipText: document.querySelector('.cu-chip').innerText.trim(),
      };
    });
    check(
      'audit 320: filtered header wraps chip under count, export stays top-right, no overflow',
      chipHead.h <= 80 &&
        Math.abs(chipHead.btnTop - chipHead.cntTop) <= 1 &&
        chipHead.btnRight <= chipHead.sw - 20 &&
        chipHead.chipRight <= chipHead.sw &&
        chipHead.sw <= chipHead.cw &&
        chipHead.chipText.length > 0,
      JSON.stringify(chipHead),
    );
  }
  check(`audit ${label}: no errors`, a.errs.length === 0, a.errs.join(';'));
  await a.ctx.close();
}
{
  const a = await openPage({ width: 1000, height: 760 });
  const ctl = await a.page.evaluate(() => {
    const roll = document.querySelector('#rbUsageV8 .cu-control--rollup').getBoundingClientRect();
    const ctrls = document.querySelector('#rbUsageV8 .cu-controls').getBoundingClientRect();
    const heat = document.querySelector('#rbUsageV8 .cu-heatmap-scroll');
    const shell = getComputedStyle(document.querySelector('#rbUsageV8 .cu-shell'));
    return {
      rollW: roll.width,
      ctrlsW: ctrls.width,
      rollLeft: roll.left,
      ctrlsLeft: ctrls.left,
      marginRight: getComputedStyle(heat).marginRight,
      shellPadBottom: shell.paddingBottom,
    };
  });
  check(
    'audit 1000: granularity control spans full row at medium width',
    ctl.rollW >= (ctl.ctrlsW - 34) * 0.95 && ctl.rollLeft > ctl.ctrlsLeft,
    JSON.stringify(ctl),
  );
  await a.ctx.close();
}
{
  const a = await openPage({ width: 390, height: 844 });
  const m = await a.page.evaluate(() => {
    const heat = document.querySelector('#rbUsageV8 .cu-heatmap-scroll');
    const shell = getComputedStyle(document.querySelector('#rbUsageV8 .cu-shell'));
    return { marginRight: getComputedStyle(heat).marginRight, shellPadBottom: shell.paddingBottom };
  });
  check(
    'audit 390: heatmap symmetric padding & shell bottom safe-area',
    m.marginRight === '0px' && /calc|px/.test(m.shellPadBottom),
    JSON.stringify(m),
  );
  await a.ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log('\n===== SUMMARY =====');
console.log(
  `TOTAL ${results.length} | PASS ${results.length - failed.length} | FAIL ${failed.length}`,
);
if (failed.length) {
  failed.forEach((f) => console.log('FAILED: ' + f.name + (f.extra ? ' | ' + f.extra : '')));
  process.exit(1);
}
