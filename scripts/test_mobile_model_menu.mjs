import { chromium } from 'playwright';
const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const file =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
};

async function open(w, h, dark = false, hash = '#/') {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await page.goto(file + hash);
  await page.waitForTimeout(600);
  if (dark) {
    await page.evaluate(() => localStorage.setItem('ragbase.theme', 'dark'));
    await page.reload();
    await page.waitForTimeout(600);
  }
  return { ctx, page, errs };
}
const menuItems = async (page) =>
  page
    .locator('.user-menu .menu-item')
    .allInnerTexts()
    .then((a) => a.map((s) => s.trim()));
const menuIds = async (page) =>
  page
    .locator('.user-menu .menu-item')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-user-menu-id')));
const geom = async (page) =>
  page.evaluate(() => {
    const m = document.querySelector('.user-menu');
    const acc = document.querySelector('.sidebar-account');
    const r = m.getBoundingClientRect();
    const a = acc.getBoundingClientRect();
    return {
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.round(r.width),
      h: Math.round(r.height),
      bottom: Math.round(r.bottom),
      right: Math.round(r.right),
      accTop: Math.round(a.top),
      innerH: innerHeight,
      innerW: innerWidth,
      scrollW: document.documentElement.scrollWidth,
    };
  });

// ===== Mobile 390 =====
{
  const { ctx, page, errs } = await open(390, 844);
  await page.click('.sb-toggle');
  await page.waitForTimeout(160);
  const nav = (await page.locator('#psSidebar .nav-item').allInnerTexts()).map((s) => s.trim());
  check('mobile 390: sidebar keeps 知识库', nav.includes('知识库'), nav.join(','));
  check('mobile 390: sidebar no 模型服务', !nav.includes('模型服务'), nav.join(','));
  check(
    'mobile 390: sidebar has 新建对话',
    (await page.locator('#psSidebar .new-chat-btn').innerText()).includes('新建对话'),
  );
  check(
    'mobile 390: account button has aria-haspopup=menu',
    (await page.locator('.sidebar-account').getAttribute('aria-haspopup')) === 'menu',
  );
  await page.click('.sidebar-account');
  await page.waitForTimeout(220);
  check(
    'mobile 390: account opens web popover menu (not #/me)',
    (await page.evaluate(() => location.hash)) === '#/' &&
      (await page.locator('.user-menu').count()) === 1,
  );
  const items = await menuItems(page);
  check('mobile 390: personal menu has 模型服务', items.includes('模型服务'), items.join(','));
  check(
    'mobile 390: 6 items in order',
    items.join('|') === '设置|用量统计|模型服务|关于|站点配置|退出登录',
    items.join('|'),
  );
  const g = await geom(page);
  check(
    'mobile 390: popover is 208px compact, not full-width bottom sheet',
    g.w === 208 && g.x === 12 && g.right < g.innerW,
    JSON.stringify(g),
  );
  check(
    'mobile 390: popover sits above account without clipping',
    g.bottom <= g.accTop && g.y >= 0 && g.bottom <= g.innerH && g.accTop - g.bottom <= 24,
    JSON.stringify(g),
  );
  check('mobile 390: no horizontal overflow', g.scrollW <= g.innerW, `${g.scrollW}/${g.innerW}`);
  await page.click('.ctx-layer', { position: { x: 360, y: 30 } });
  await page.waitForTimeout(160);
  check('mobile 390: click outside closes menu', (await page.locator('.user-menu').count()) === 0);
  check(
    'mobile 390: sidebar remains open after closing menu',
    await page.evaluate(() => ui.psMobileOpen === true),
  );
  await page.click('.sidebar-account');
  await page.waitForTimeout(160);
  await page.click('.user-menu [data-user-menu-id="ai-services"]');
  await page.waitForTimeout(420);
  check(
    'mobile 390: 模型服务 opens from personal menu',
    (await page.evaluate(() => location.hash)) === '#/ai-services',
  );
  check(
    'mobile 390: topbar title is 模型服务',
    (await page.locator('.page-topbar-title').innerText()) === '模型服务',
  );
  check(
    'mobile 390: sidebar closes after menu navigation',
    await page.evaluate(() => ui.psMobileOpen === false),
  );
  check(
    'mobile 390: menu closes after navigation',
    (await page.locator('.user-menu').count()) === 0,
  );
  check(
    'mobile 390: #/me no longer renders old 我的 page',
    await (async () => {
      await page.goto(file + '#/me');
      await page.waitForTimeout(420);
      return (
        (await page.locator('.rb-me-page').count()) === 0 &&
        (await page.locator('.me-backbtn').count()) === 0
      );
    })(),
  );
  check('mobile 390: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== Mobile 320 edge =====
{
  const { ctx, page, errs } = await open(320, 568);
  await page.click('.sb-toggle');
  await page.waitForTimeout(160);
  await page.click('.sidebar-account');
  await page.waitForTimeout(220);
  const g = await geom(page);
  const ids = await menuIds(page);
  check(
    'mobile 320: popover fits viewport',
    g.x >= 0 && g.right <= 320 && g.y >= 0 && g.bottom <= g.accTop && g.bottom <= g.innerH,
    JSON.stringify(g),
  );
  check(
    'mobile 320: 6 items, width 208',
    ids.length === 6 && g.w === 208,
    ids.join(',') + ' ' + JSON.stringify(g),
  );
  check('mobile 320: no horizontal overflow', g.scrollW <= g.innerW, `${g.scrollW}/${g.innerW}`);
  check('mobile 320: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== Mobile dark =====
{
  const { ctx, page, errs } = await open(390, 844, true);
  await page.click('.sb-toggle');
  await page.waitForTimeout(160);
  await page.click('.sidebar-account');
  await page.waitForTimeout(220);
  const darkMenu = await page.evaluate(() => {
    const m = document.querySelector('.user-menu');
    const cs = getComputedStyle(m);
    const item = m.querySelector('.menu-item');
    const ics = getComputedStyle(item);
    return { bg: cs.backgroundColor, color: ics.color, border: cs.borderTopColor };
  });
  const lum = (c) => {
    const m = c.match(/\d+/g).map(Number);
    return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
  };
  check(
    'mobile dark: personal menu uses dark surface (not white)',
    lum(darkMenu.bg) < 0.3,
    JSON.stringify(darkMenu),
  );
  check(
    'mobile dark: menu text is light for contrast',
    lum(darkMenu.color) > 0.65,
    JSON.stringify(darkMenu),
  );
  await page.click('.user-menu [data-user-menu-id="ai-services"]');
  await page.waitForTimeout(420);
  check(
    'mobile dark: opens 模型服务',
    (await page.evaluate(() => location.hash)) === '#/ai-services',
  );
  check('mobile dark: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== Desktop 1440 / 1000 =====
let desktopIds = null;
for (const [name, w, h] of [
  ['desktop 1440', 1440, 900],
  ['wide 1000', 1000, 760],
]) {
  const { ctx, page, errs } = await open(w, h);
  const nav = (await page.locator('#psSidebar .nav-item').allInnerTexts()).map((s) => s.trim());
  check(name + ': sidebar no 模型服务', !nav.includes('模型服务'), nav.join(','));
  check(name + ': sidebar keeps 知识库', nav.includes('知识库'), nav.join(','));
  await page.click('.sidebar-account');
  await page.waitForTimeout(180);
  const items = await menuItems(page);
  check(name + ': desktop personal menu has 模型服务', items.includes('模型服务'), items.join(','));
  check(
    name + ': desktop personal menu 6 items in order',
    items.join('|') === '设置|用量统计|模型服务|关于|站点配置|退出登录',
    items.join('|'),
  );
  const ids = await menuIds(page);
  if (!desktopIds) desktopIds = ids;
  check(
    name + ': desktop menu markup matches mobile ids',
    ids.join('|') === 'settings|usage|ai-services|about|site-config|logout',
    ids.join('|'),
  );
  const r = await page.evaluate(() => {
    const m = document.querySelector('.user-menu');
    const b = m.getBoundingClientRect();
    const a = document.querySelector('.sidebar-account').getBoundingClientRect();
    return {
      x: b.x,
      w: b.width,
      bottom: b.bottom,
      accTop: a.top,
      innerH: innerHeight,
      scrollW: document.documentElement.scrollWidth,
      innerW: innerWidth,
    };
  });
  check(
    name + ': desktop popover fits viewport and anchors above account',
    r.x >= 0 &&
      r.w === 208 &&
      r.bottom <= r.innerH + 1 &&
      r.bottom <= r.accTop + 2 &&
      r.scrollW <= r.innerW,
    JSON.stringify(r),
  );
  await page.click('.user-menu [data-user-menu-id="ai-services"]');
  await page.waitForTimeout(420);
  check(
    name + ': desktop menu opens 模型服务',
    (await page.evaluate(() => location.hash)) === '#/ai-services',
  );
  check(
    name + ': topbar title 模型服务',
    (await page.locator('.page-topbar-title').innerText()) === '模型服务',
  );
  check(name + ': no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}
// ===== Personal-menu destinations: standalone personal shell with back, no sidebar toggle =====
for (const [tag, w, h] of [
  ['mobile 390', 390, 844],
  ['desktop 1440', 1440, 900],
]) {
  const { ctx, page, errs } = await open(w, h, false, '#/knowledge-bases');
  for (const [id, hash, title] of [
    ['settings', '#/settings/account', '设置'],
    ['usage', '#/usage', '用量统计'],
    ['ai-services', '#/ai-services', '模型服务'],
    ['about', '#/about', '关于与协议'],
    ['site-config', '#/admin/site-config', '站点配置'],
  ]) {
    if (w <= 980) {
      await page.click('.sb-toggle');
      await page.waitForTimeout(160);
    }
    await page.click('.sidebar-account');
    await page.waitForTimeout(220);
    await page.click(`.user-menu [data-user-menu-id="${id}"]`);
    await page.waitForTimeout(450);
    const state = await page.evaluate(() => {
      const app = document.getElementById('app');
      const sb = document.querySelector('aside.sidebar');
      const back = document.querySelector('.page-topbar .rb-personal-back');
      const close = document.getElementById('settingsCloseBtn');
      return {
        hash: location.hash,
        title: document.querySelector('.page-topbar-title')?.textContent.trim() || '',
        back: !!(back && back.getClientRects().length),
        backLabel: back ? back.getAttribute('aria-label') : '',
        foldCount: document.querySelectorAll('.page-topbar .sb-toggle').length,
        sidebarDisplay: sb ? getComputedStyle(sb).display : 'none',
        personalView: app.classList.contains('rb-personal-view'),
        settingsMode: app.classList.contains('rb-settings-mode'),
        closeVisible: !!(close && close.getClientRects().length),
      };
    });
    check(`${tag} ${id}: opens expected route`, state.hash === hash, JSON.stringify(state));
    check(
      `${tag} ${id}: page has no sidebar fold toggle`,
      state.foldCount === 0 &&
        (w <= 980 || id === 'settings'
          ? state.sidebarDisplay === 'none'
          : state.sidebarDisplay !== 'none'),
      JSON.stringify(state),
    );
    const isDesktopSettings = w > 980 && id === 'settings';
    if (isDesktopSettings) {
      check(
        `${tag} settings: standalone window keeps close X`,
        state.closeVisible && !state.back && state.settingsMode,
        JSON.stringify(state),
      );
      await page.click('#settingsCloseBtn');
      await page.waitForTimeout(400);
    } else {
      check(
        `${tag} ${id}: topbar is back + title`,
        state.back && state.backLabel === '返回' && state.title === title && state.personalView,
        JSON.stringify(state),
      );
      await page.click('.page-topbar .rb-personal-back');
      await page.waitForTimeout(400);
    }
    const back = await page.evaluate(() => ({
      hash: location.hash,
      appClass: document.getElementById('app').className,
      sbDisplay: document.querySelector('aside.sidebar')
        ? getComputedStyle(document.querySelector('aside.sidebar')).display
        : 'none',
    }));
    check(
      `${tag} ${id}: returns to origin and restores shell`,
      back.hash === '#/knowledge-bases' &&
        !back.appClass.includes('rb-personal-view') &&
        !back.appClass.includes('rb-settings-mode') &&
        back.sbDisplay !== 'none',
      JSON.stringify(back),
    );
  }
  check(`${tag} personal pages: no page errors`, errs.length === 0, errs.join(';'));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(
  `SUMMARY | total=${results.length} passed=${results.length - failed.length} failed=${failed.length}`,
);
process.exit(failed.length ? 1 : 0);
