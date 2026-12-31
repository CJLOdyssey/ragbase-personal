import { chromium } from 'playwright';

const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const file =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html';
const pvUrl = file + '?pv=site-config#/admin/site-config';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
};
const rgbLum = (s) => {
  const m = String(s).match(/[\d.]+/g) || [];
  const a = m
    .slice(0, 3)
    .map(Number)
    .map((v) => v / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (a, b) => {
  const l1 = rgbLum(a),
    l2 = rgbLum(b);
  return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
};
async function open(viewport = { width: 1440, height: 900 }, opts = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  if (opts.dark)
    await page.addInitScript(() => {
      try {
        localStorage.setItem('ragbase.theme', 'dark');
      } catch {}
    });
  await page.goto(pvUrl);
  await page.waitForTimeout(450);
  return { ctx, page, errs };
}
const fillViaEvent = async (page, sel, value) => {
  await page.evaluate(
    ([sel, value]) => {
      const el = document.querySelector(sel);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    [sel, value],
  );
};
const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

// ===== 1. 桌面端结构与功能取舍 =====
{
  const { ctx, page, errs } = await open();
  check('desktop: no page errors', errs.length === 0, errs.join(';'));
  const m = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const cs = (e) => getComputedStyle(e);
    const top = q('main#main-content > .page-topbar');
    const h1s = [...document.querySelectorAll('h1')].map((e) => e.textContent.trim());
    const cards = [...document.querySelectorAll('.rb-sitecfg-card h2')].map((e) =>
      e.textContent.trim(),
    );
    const bar = q('.rb-sitecfg-savebar').getBoundingClientRect();
    const sc = q('.rb-sitecfg-scroll').getBoundingClientRect();
    const panel = q('.page-shell__panel').getBoundingClientRect();
    const inputIds = [...document.querySelectorAll('.rb-sitecfg input, .rb-sitecfg textarea')].map(
      (e) => e.id,
    );
    return {
      topbar: top ? top.innerText.replace(/\s+/g, ' ').trim() : '',
      h1s,
      cards,
      inputIds,
      siteName: q('#siteName').value,
      icp: q('#icpNumber').value,
      cfg: JSON.parse(JSON.stringify(window.PS_SITE_CFG)),
      status: q('#psAdminSaveStatus').textContent.trim(),
      resetDisabled: q('#psAdminResetBtn').disabled,
      saveDisabled: q('#psAdminSaveBtn').disabled,
      nameCount: q('#siteNameCount').textContent.trim(),
      barTop: Math.round(bar.top),
      barBottom: Math.round(bar.bottom),
      scrollBottom: Math.round(sc.bottom),
      panelBottom: Math.round(panel.bottom),
      cardBg: cs(q('.rb-sitecfg-card')).backgroundColor,
      inputBg: cs(q('#siteName')).backgroundColor,
      inputBorder: cs(q('#siteName')).borderTopWidth,
      oldTop: !!q('.rag-settings-top'),
      pills: [...document.querySelectorAll('.rb-sitecfg-pill')].map((e) => e.innerText.trim()),
      removed: {
        logoUrl: !!q('#logoUrl'),
        faviconUrl: !!q('#faviconUrl'),
        privacyUrl: !!q('#privacyPolicyUrl'),
        termsUrl: !!q('#termsUrl'),
        announcement: !!q('#announcement'),
        accountRow: !!q('.rb-sitecfg-accountRow'),
        accountLinks: !!q('.rb-sitecfg-accountLinks'),
      },
      uploads: [...document.querySelectorAll('.rb-sitecfg input[type=file]')].map((e) => e.id),
      uploadBtns: [...document.querySelectorAll('.rb-sitecfg .rb-sitecfg-logoActions button')].map(
        (e) => e.innerText.trim(),
      ),
    };
  });
  check(
    'desktop: topbar title 站点配置 only once',
    m.topbar.includes('站点配置') && m.h1s.length === 1 && m.h1s[0] === '品牌与备案信息',
    JSON.stringify({ topbar: m.topbar, h1s: m.h1s }),
  );
  check('desktop: old duplicated page banner removed', !m.oldTop);
  check(
    'desktop: two focused section cards',
    m.cards.join('|') === '品牌标识|备案信息',
    m.cards.join('|'),
  );
  check(
    'desktop: only 4 editable controls (2 text + 2 upload)',
    m.inputIds.join('|') === 'siteName|siteLogoFile|siteFaviconFile|icpNumber',
    m.inputIds.join('|'),
  );
  check(
    'desktop: removed controls absent from DOM',
    Object.values(m.removed).every((v) => v === false),
    JSON.stringify(m.removed),
  );
  check(
    'desktop: upload inputs and labels present',
    m.uploads.join('|') === 'siteLogoFile|siteFaviconFile' &&
      m.uploadBtns.join('|') === '上传新 Logo|上传图标',
    JSON.stringify({ u: m.uploads, b: m.uploadBtns }),
  );
  check(
    'desktop: default site name / ICP / asset paths',
    m.siteName === 'RagBase' &&
      m.icp === '湘ICP备2026028528号-1' &&
      m.cfg.logo_url === '/assets/logo/default_logo.svg' &&
      m.cfg.favicon_url === '/assets/logo/default_favicon.svg',
    JSON.stringify({ n: m.siteName, i: m.icp }),
  );
  check(
    'desktop: clean status + disabled buttons',
    m.status === '配置已保存' && m.resetDisabled && m.saveDisabled,
    m.status,
  );
  check(
    'desktop: name counter only (no announcement counter)',
    m.nameCount === '7/80',
    m.nameCount,
  );
  check(
    'desktop: savebar pinned below scroll without overlap',
    Math.abs(m.scrollBottom - m.barTop) <= 1 && m.barBottom <= m.panelBottom,
    JSON.stringify({ sc: m.scrollBottom, bt: m.barTop, bb: m.barBottom, pb: m.panelBottom }),
  );
  check(
    'desktop: tokens resolved for card/input/savebar',
    m.cardBg !== 'rgba(0, 0, 0, 0)' && m.inputBorder === '1px',
    JSON.stringify({ cardBg: m.cardBg, inputBg: m.inputBg, inputBorder: m.inputBorder }),
  );
  check(
    'desktop: admin pill remains',
    m.pills.length === 1 && m.pills[0].includes('仅管理员可见'),
    m.pills.join('|'),
  );

  await page.locator('#siteName').focus();
  const focus = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('#siteName'));
    return { shadow: cs.boxShadow, border: cs.borderTopColor };
  });
  check(
    'desktop: input focus ring visible',
    focus.shadow !== 'none' && focus.border !== 'rgb(0, 0, 0)',
    JSON.stringify(focus),
  );

  const a11y = await page.evaluate(() =>
    ['siteName', 'icpNumber'].map((id) => {
      const el = document.getElementById(id);
      return {
        id,
        hasLabel: !!document.querySelector('label[for="' + id + '"]'),
        desc: el.getAttribute('aria-describedby') || '',
        descExists: !!document.getElementById(el.getAttribute('aria-describedby') || ''),
      };
    }),
  );
  check(
    'desktop: both text fields have labels + existing describedby hints',
    a11y.every((x) => x.hasLabel && x.descExists),
    JSON.stringify(a11y),
  );
  await ctx.close();
}

// ===== 2. 脏状态计数、还原 =====
{
  const { ctx, page } = await open();
  await page.fill('#siteName', 'RagBase Pro');
  let st = await page.evaluate(() => ({
    status: document.querySelector('#psAdminSaveStatus').textContent.trim(),
    dirtyClass: document.querySelector('#psAdminSaveStatus').classList.contains('dirty'),
    reset: document.querySelector('#psAdminResetBtn').disabled,
    save: document.querySelector('#psAdminSaveBtn').disabled,
    count: document.querySelector('#siteNameCount').textContent.trim(),
  }));
  check(
    'dirty: changing site name marks 已更改 1 项',
    st.status === '已更改 1 项' && st.dirtyClass && !st.reset && !st.save,
    JSON.stringify(st),
  );
  check('dirty: name counter updates live', st.count === '11/80', st.count);
  await page.fill('#icpNumber', '粤ICP备12345678号-1');
  st = await page.evaluate(() => ({
    status: document.querySelector('#psAdminSaveStatus').textContent.trim(),
  }));
  check('dirty: multiple edits count 2', st.status === '已更改 2 项', JSON.stringify(st));
  await page.click('#psAdminResetBtn');
  await page.waitForTimeout(180);
  const after = await page.evaluate(() => ({
    name: document.querySelector('#siteName').value,
    icp: document.querySelector('#icpNumber').value,
    status: document.querySelector('#psAdminSaveStatus').textContent.trim(),
    saveDisabled: document.querySelector('#psAdminSaveBtn').disabled,
    toast: document.querySelector('#toast-root').innerText.trim(),
  }));
  check(
    'reset: restores values, disables save, shows toast',
    after.name === 'RagBase' &&
      after.icp === '湘ICP备2026028528号-1' &&
      after.status === '配置已保存' &&
      after.saveDisabled &&
      after.toast.includes('已还原未保存的更改'),
    JSON.stringify(after),
  );
  await ctx.close();
}

// ===== 3. 校验 =====
{
  const { ctx, page, errs } = await open();
  await fillViaEvent(page, '#siteName', '   ');
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(120);
  let e = await page.evaluate(() => ({
    err: document.querySelector('#siteNameError')?.innerText || '',
    invalid: document.querySelector('#siteName')?.getAttribute('aria-invalid'),
    alert: document.querySelector('#psAdminFormAlert')?.innerText || '',
  }));
  check(
    'validation: empty site name rejected',
    e.err.includes('不能为空') && e.invalid === 'true' && e.alert.includes('修正'),
    JSON.stringify(e),
  );
  await fillViaEvent(page, '#siteName', 'a'.repeat(81));
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(120);
  e = await page.evaluate(() => ({
    err: document.querySelector('#siteNameError')?.innerText || '',
    invalid: document.querySelector('#siteName')?.getAttribute('aria-invalid'),
  }));
  check(
    'validation: >80 site name rejected',
    e.err.includes('超过 80') && e.invalid === 'true',
    JSON.stringify(e),
  );
  await fillViaEvent(page, '#siteName', '正常名称');
  e = await page.evaluate(() => ({
    err: !!document.querySelector('#siteNameError'),
    invalid: document.querySelector('#siteName')?.getAttribute('aria-invalid'),
    alert: !!document.querySelector('#psAdminFormAlert'),
  }));
  check(
    'validation: typing clears name error and form alert',
    !e.err && !e.invalid && !e.alert,
    JSON.stringify(e),
  );
  await fillViaEvent(page, '#icpNumber', 'bad\u0001text');
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(120);
  e = await page.evaluate(() => ({
    err: document.querySelector('#icpNumberError')?.innerText || '',
    invalid: document.querySelector('#icpNumber')?.getAttribute('aria-invalid'),
  }));
  check(
    'validation: control char in ICP rejected',
    e.err.includes('控制字符') && e.invalid === 'true',
    JSON.stringify(e),
  );
  await fillViaEvent(page, '#icpNumber', '湘'.repeat(81));
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(120);
  e = await page.evaluate(() => ({
    err: document.querySelector('#icpNumberError')?.innerText || '',
  }));
  check('validation: >80 ICP rejected', e.err.includes('超过 80'), JSON.stringify(e));
  await fillViaEvent(page, '#icpNumber', '');
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(160);
  const saved = await page.evaluate(() => ({
    icp: window.PS_SITE_CFG.icp_number,
    status: document.querySelector('#psAdminSaveStatus')?.textContent.trim() || '',
  }));
  check(
    'validation: empty ICP allowed and saved',
    saved.icp === '' && errs.length === 0,
    JSON.stringify(saved),
  );
  await ctx.close();
}

// ===== 4. 保存与全站生效 =====
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await page.goto(file + '#/admin/site-config');
  await page.waitForTimeout(550);
  await page.fill('#siteName', 'Acme 知识库');
  await page.fill('#icpNumber', '粤ICP备12345678号-1');
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => ({
    cfg: JSON.parse(JSON.stringify(window.PS_SITE_CFG)),
    toast: document.querySelector('#toast-root').innerText.trim(),
    sidebarImg:
      document.querySelector('.sidebar .brand img, .sidebar img')?.getAttribute('src') || '',
    sidebarName: document.querySelector('.sidebar')?.innerText || '',
    status: document.querySelector('#psAdminSaveStatus')?.textContent.trim() || '',
    saveDisabled: document.querySelector('#psAdminSaveBtn')?.disabled,
  }));
  check(
    'save: site name + ICP persist and toast shows',
    saved.cfg.site_name === 'Acme 知识库' &&
      saved.cfg.icp_number === '粤ICP备12345678号-1' &&
      saved.toast.includes('站点配置已保存并生效') &&
      saved.saveDisabled,
    JSON.stringify({ cfg: saved.cfg, toast: saved.toast }),
  );
  check(
    'save: sidebar brand follows new site name',
    saved.sidebarName.includes('Acme 知识库'),
    saved.sidebarName.replace(/\s+/g, ' ').trim().slice(0, 80),
  );

  // 关于页
  await page.evaluate(() => {
    navigate('/about');
  });
  await page.waitForTimeout(420);
  const about = await page.evaluate(() => ({
    h1: document.querySelector('.rb-about-headtext h1')?.textContent.trim() || '',
    body: document.querySelector('.rb-about-page')?.innerText || '',
    links: [...document.querySelectorAll('.rb-about-linkrow')].map((a) => ({
      href: a.getAttribute('href'),
      target: a.getAttribute('target'),
    })),
    backBottom: document.querySelectorAll('.rb-about-backbtn').length,
  }));
  check(
    'propagation: about shows new site name + ICP',
    about.h1 === '关于 Acme 知识库' &&
      about.body.includes('粤ICP备12345678号-1') &&
      !about.body.includes('湘ICP备2026028528号-1'),
    about.h1,
  );
  check(
    'propagation: about legal links stay built-in internal pages',
    about.links.length === 2 &&
      about.links[0].href === '#/privacy' &&
      about.links[1].href === '#/terms' &&
      !about.links[0].target &&
      !about.links[1].target,
    JSON.stringify(about.links),
  );
  check(
    'propagation: about still has no duplicate bottom back',
    about.backBottom === 0,
    String(about.backBottom),
  );

  // 登录页
  await page.evaluate(() => {
    ui.loggedIn = false;
    navigate('/login');
    render();
  });
  await page.waitForTimeout(420);
  const auth = await page.evaluate(() => ({
    brand: document.querySelector('.ab-brandName')?.textContent.trim() || '',
    footer: document.querySelector('.auth-public-footer')?.innerText || '',
    links: [...document.querySelectorAll('.ab-legal a')].map((a) => ({
      href: a.getAttribute('href'),
      target: a.getAttribute('target'),
    })),
    announce: !!document.querySelector('.rb-site-announce'),
  }));
  check('propagation: login brand follows site name', auth.brand === 'Acme 知识库', auth.brand);
  check(
    'propagation: login footer shows ICP',
    auth.footer.includes('粤ICP备12345678号-1'),
    auth.footer.replace(/\s+/g, ' ').trim(),
  );
  check(
    'propagation: login legal links internal + no announcement banner',
    auth.links.length === 2 &&
      auth.links[0].href === '#/terms' &&
      auth.links[1].href === '#/privacy' &&
      !auth.announce,
    JSON.stringify(auth.links),
  );
  check('save/propagation: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== 5. Logo 与浏览器图标上传 =====
{
  const { ctx, page, errs } = await open();
  // logo invalid type
  await page.setInputFiles('#siteLogoFile', {
    name: 'bad.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  });
  await page.waitForTimeout(120);
  let up = await page.evaluate(() => ({
    notice: document.querySelector('#psSiteCfgUploadNotice').innerText.trim(),
    cls: document.querySelector('#psSiteCfgUploadNotice').className,
    role: document.querySelector('#psSiteCfgUploadNotice').getAttribute('role'),
    url: window.PS_SITE_CFG.logo_url,
  }));
  check(
    'logo: invalid type rejected with error notice',
    up.notice.includes('仅支持 PNG') &&
      up.cls.includes('error') &&
      up.role === 'alert' &&
      up.url === '/assets/logo/default_logo.svg',
    JSON.stringify(up),
  );
  await page.setInputFiles('#siteLogoFile', {
    name: 'big.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(3 * 1024 * 1024, 1),
  });
  await page.waitForTimeout(120);
  up = await page.evaluate(() => ({
    notice: document.querySelector('#psSiteCfgUploadNotice').innerText.trim(),
  }));
  check('logo: >2MB rejected', up.notice.includes('不能超过 2MB'), up.notice);
  await page.setInputFiles('#siteLogoFile', {
    name: 'empty.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(0),
  });
  await page.waitForTimeout(120);
  up = await page.evaluate(() => ({
    notice: document.querySelector('#psSiteCfgUploadNotice').innerText.trim(),
  }));
  check('logo: empty file rejected', up.notice.includes('文件为空'), up.notice);

  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#2456b8"/></svg>';
  await page.setInputFiles('#siteLogoFile', {
    name: 'My Logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg),
  });
  await page.waitForTimeout(320);
  up = await page.evaluate(() => ({
    notice: document.querySelector('#psSiteCfgUploadNotice').innerText.trim(),
    cls: document.querySelector('#psSiteCfgUploadNotice').className,
    role: document.querySelector('#psSiteCfgUploadNotice').getAttribute('role'),
    url: window.PS_SITE_CFG.logo_url,
    preview: document.querySelector('#psSiteCfgLogoPreview img')?.getAttribute('src') || '',
    sidebarImg: document.querySelector('.sidebar img')?.getAttribute('src') || '',
    status: document.querySelector('#psAdminSaveStatus').textContent.trim(),
    saveDisabled: document.querySelector('#psAdminSaveBtn').disabled,
  }));
  check(
    'logo: valid SVG uploads with success notice',
    up.notice === 'Logo 已上传并生效' && up.cls.includes('success') && up.role === 'status',
    JSON.stringify(up),
  );
  check('logo: upload writes sanitized site path', up.url === '/assets/site/my-logo.svg', up.url);
  check(
    'logo: preview swaps to uploaded image',
    up.preview.startsWith('data:image/svg+xml'),
    up.preview.slice(0, 30),
  );
  check(
    'logo: sidebar brand swaps to uploaded image',
    up.sidebarImg.startsWith('data:image/svg+xml'),
    up.sidebarImg.slice(0, 30),
  );
  check(
    'logo: upload persists immediately (clean + disabled save)',
    up.status === '配置已保存' && up.saveDisabled,
    JSON.stringify({ s: up.status, d: up.saveDisabled }),
  );

  // 未保存草稿在上传后保留
  await page.fill('#siteName', 'Draft 站点');
  await page.setInputFiles('#siteLogoFile', {
    name: 'second.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await page.waitForTimeout(320);
  const keep = await page.evaluate(() => ({
    name: document.querySelector('#siteName').value,
    status: document.querySelector('#psAdminSaveStatus').textContent.trim(),
    url: window.PS_SITE_CFG.logo_url,
    notice: document.querySelector('#psSiteCfgUploadNotice').innerText.trim(),
  }));
  check(
    'logo: upload keeps unsaved draft edits and dirty count',
    keep.name === 'Draft 站点' && keep.status === '已更改 1 项',
    JSON.stringify(keep),
  );
  check(
    'logo: second upload uses sanitized png path',
    keep.url === '/assets/site/second.png' && keep.notice === 'Logo 已上传并生效',
    JSON.stringify(keep),
  );

  // 浏览器图标：非法类型、有效 SVG、立即生效
  await page.setInputFiles('#siteFaviconFile', {
    name: 'bad.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  });
  await page.waitForTimeout(120);
  let fav = await page.evaluate(() => ({
    notice: document.querySelector('#psSiteCfgFaviconNotice').innerText.trim(),
    cls: document.querySelector('#psSiteCfgFaviconNotice').className,
    url: window.PS_SITE_CFG.favicon_url,
  }));
  check(
    'favicon: invalid type rejected in its own notice',
    fav.notice.includes('浏览器图标仅支持 PNG') &&
      fav.cls.includes('error') &&
      fav.url === '/assets/logo/default_favicon.svg',
    JSON.stringify(fav),
  );
  const favSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f766e"/><circle cx="32" cy="32" r="12" fill="#fff"/></svg>';
  await page.setInputFiles('#siteFaviconFile', {
    name: 'Mark.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(favSvg),
  });
  await page.waitForTimeout(320);
  fav = await page.evaluate(() => ({
    notice: document.querySelector('#psSiteCfgFaviconNotice').innerText.trim(),
    cls: document.querySelector('#psSiteCfgFaviconNotice').className,
    role: document.querySelector('#psSiteCfgFaviconNotice').getAttribute('role'),
    url: window.PS_SITE_CFG.favicon_url,
    preview: document.querySelector('#psSiteCfgFaviconPreview img')?.getAttribute('src') || '',
    link: document.querySelector('#rb-site-favicon')?.getAttribute('href') || '',
    name: document.querySelector('#siteName').value,
    status: document.querySelector('#psAdminSaveStatus').textContent.trim(),
  }));
  check(
    'favicon: valid SVG uploads with success notice',
    fav.notice === '浏览器图标已上传并生效' && fav.cls.includes('success') && fav.role === 'status',
    JSON.stringify(fav),
  );
  check(
    'favicon: upload writes prefixed site path',
    fav.url === '/assets/site/favicon-mark.svg',
    fav.url,
  );
  check(
    'favicon: preview + document icon link use uploaded image',
    fav.preview.startsWith('data:image/svg+xml') && fav.link.startsWith('data:image/svg+xml'),
    JSON.stringify({ p: fav.preview.slice(0, 30), l: fav.link.slice(0, 30) }),
  );
  check(
    'favicon: upload keeps unsaved name draft + dirty count',
    fav.name === 'Draft 站点' && fav.status === '已更改 1 项',
    JSON.stringify({ n: fav.name, s: fav.status }),
  );
  await page.click('#psAdminSaveBtn');
  await page.waitForTimeout(240);
  const afterSave = await page.evaluate(() => ({
    toast: document.querySelector('#toast-root').innerText.trim(),
    url: window.PS_SITE_CFG.favicon_url,
  }));
  check(
    'favicon: saving draft keeps uploaded icon',
    afterSave.url === '/assets/site/favicon-mark.svg' && afterSave.toast.includes('已保存并生效'),
    JSON.stringify(afterSave),
  );
  check('uploads: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== 6. 多视口与移动端保存栏 =====
for (const [label, w, h] of [
  ['mid-1000', 1000, 760],
  ['mobile-390', 390, 844],
  ['mobile-320', 320, 640],
]) {
  const { ctx, page, errs } = await open({ width: w, height: h });
  const m = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const bar = q('.rb-sitecfg-savebar').getBoundingClientRect();
    const sc = q('.rb-sitecfg-scroll').getBoundingClientRect();
    const wrap = q('.rb-sitecfg-wrap').getBoundingClientRect();
    return {
      iw: innerWidth,
      sw: document.documentElement.scrollWidth,
      sh: document.documentElement.scrollHeight,
      ih: innerHeight,
      h1Count: document.querySelectorAll('h1').length,
      h1: q('h1').textContent.trim(),
      bar: {
        top: Math.round(bar.top),
        bottom: Math.round(bar.bottom),
        left: Math.round(bar.left),
        right: Math.round(bar.right),
        width: Math.round(bar.width),
      },
      scBottom: Math.round(sc.bottom),
      wrapW: Math.round(wrap.width),
      saveH: Math.round(q('#psAdminSaveBtn').getBoundingClientRect().height),
      resetH: Math.round(q('#psAdminResetBtn').getBoundingClientRect().height),
      scrollable: q('.rb-sitecfg-scroll').scrollHeight > q('.rb-sitecfg-scroll').clientHeight + 2,
      cards: document.querySelectorAll('.rb-sitecfg-card').length,
    };
  });
  check(
    `${label}: no horizontal overflow`,
    m.sw <= w && m.sw === m.iw,
    JSON.stringify({ sw: m.sw, iw: m.iw }),
  );
  check(
    `${label}: single visible h1 品牌与备案信息 + two cards`,
    m.h1Count === 1 && m.h1 === '品牌与备案信息' && m.cards === 2,
    m.h1 + ' / ' + m.cards,
  );
  if (w <= 600) {
    check(
      `${label}: savebar spans viewport and sits at bottom`,
      m.bar.left === 0 && m.bar.right === w && m.bar.bottom <= h && m.bar.bottom >= h - 8,
      JSON.stringify(m.bar),
    );
    check(
      `${label}: buttons >= 38px and fit`,
      m.saveH >= 38 && m.resetH >= 38 && m.bar.width === w,
      JSON.stringify({ save: m.saveH, reset: m.resetH }),
    );
  } else {
    check(
      `${label}: savebar fits panel width and sits above panel bottom`,
      m.bar.left >= 260 && m.bar.right <= w && m.bar.bottom <= h && m.bar.width > 600,
      JSON.stringify(m.bar),
    );
    check(
      `${label}: buttons >= 38px`,
      m.saveH >= 38 && m.resetH >= 38,
      JSON.stringify({ save: m.saveH, reset: m.resetH }),
    );
  }
  check(
    `${label}: scroll ends at savebar top (no overlap)`,
    Math.abs(m.scBottom - m.bar.top) <= 1,
    JSON.stringify({ sc: m.scBottom, bt: m.bar.top }),
  );
  await page.evaluate(() => {
    const sc = document.querySelector('.rb-sitecfg-scroll');
    sc.scrollTop = sc.scrollHeight;
  });
  await page.waitForTimeout(120);
  const bottom = await page.evaluate(() => {
    const bar = document.querySelector('.rb-sitecfg-savebar').getBoundingClientRect();
    const icp = document.querySelector('#icpNumber').getBoundingClientRect();
    const hint = document.querySelector('#icpNumberHint').getBoundingClientRect();
    return {
      icpTop: Math.round(icp.top),
      hintBottom: Math.round(hint.bottom),
      barTop: Math.round(bar.top),
      reachable: hint.bottom <= bar.top + 1,
      scrollTop: Math.round(document.querySelector('.rb-sitecfg-scroll').scrollTop),
      max: Math.round(
        document.querySelector('.rb-sitecfg-scroll').scrollHeight -
          document.querySelector('.rb-sitecfg-scroll').clientHeight,
      ),
    };
  });
  check(
    `${label}: last field + hint reachable above savebar`,
    bottom.reachable && bottom.scrollTop <= bottom.max + 1,
    JSON.stringify(bottom),
  );
  if (w <= 600) {
    await page.fill('#siteName', '移动端站点');
    const mob = await page.evaluate(() => {
      const bar = document.querySelector('.rb-sitecfg-savebar').getBoundingClientRect();
      const save = document.querySelector('#psAdminSaveBtn').getBoundingClientRect();
      const reset = document.querySelector('#psAdminResetBtn').getBoundingClientRect();
      const status = document.querySelector('#psAdminSaveStatus').getBoundingClientRect();
      const logoRow = document
        .querySelector('#siteLogoField .rb-sitecfg-logoRow')
        .getBoundingClientRect();
      const favBtn = document
        .querySelector('#siteFaviconField .rb-sitecfg-logoActions button')
        .getBoundingClientRect();
      const card = document
        .querySelector('#siteCfgBrandTitle')
        .closest('.rb-sitecfg-card')
        .getBoundingClientRect();
      return {
        statusText: document.querySelector('#psAdminSaveStatus').textContent.trim(),
        statusLeft: Math.round(status.left),
        statusRight: Math.round(status.right),
        resetLeft: Math.round(reset.left),
        saveRight: Math.round(save.right),
        barLeft: Math.round(bar.left),
        barRight: Math.round(bar.right),
        sw: document.documentElement.scrollWidth,
        logoRowRight: Math.round(logoRow.right),
        favBtnRight: Math.round(favBtn.right),
        cardRight: Math.round(card.right),
      };
    });
    check(
      `${label}: dirty bar text and buttons fit without overlap`,
      mob.statusLeft >= mob.barLeft &&
        mob.statusText === '已更改 1 项' &&
        mob.resetLeft > mob.statusRight &&
        mob.saveRight <= mob.barRight &&
        mob.sw <= w,
      JSON.stringify(mob),
    );
    check(
      `${label}: upload controls stay inside card`,
      mob.logoRowRight <= mob.cardRight && mob.favBtnRight <= mob.cardRight,
      JSON.stringify(mob),
    );
  }
  check(`${label}: no page errors`, errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== 7. 深色主题 =====
{
  const { ctx, page, errs } = await open({ width: 1440, height: 900 }, { dark: true });
  const d = await page.evaluate(() => {
    const cs = (e) => getComputedStyle(e);
    return {
      theme: document.documentElement.dataset.theme,
      pageBg: cs(document.querySelector('.rb-sitecfg')).backgroundColor,
      cardBg: cs(document.querySelector('.rb-sitecfg-card')).backgroundColor,
      cardBorder: cs(document.querySelector('.rb-sitecfg-card')).borderTopColor,
      inputBg: cs(document.querySelector('#siteName')).backgroundColor,
      inputColor: cs(document.querySelector('#siteName')).color,
      titleColor: cs(document.querySelector('.rb-sitecfg-title')).color,
      hintColor: cs(document.querySelector('.rb-sitecfg-hint')).color,
      barBg: cs(document.querySelector('.rb-sitecfg-savebar')).backgroundColor,
      barBorder: cs(document.querySelector('.rb-sitecfg-savebar')).borderTopColor,
      pillBg: cs(document.querySelector('.rb-sitecfg-pill')).backgroundColor,
    };
  });
  check('dark: theme applied', d.theme === 'dark', d.theme);
  check(
    'dark: page/card/input surfaces are dark',
    rgbLum(d.pageBg) < 0.06 && rgbLum(d.cardBg) < 0.08 && rgbLum(d.inputBg) < 0.09,
    JSON.stringify(d),
  );
  check(
    'dark: title contrast >= 7',
    contrast(d.titleColor, d.cardBg) >= 7,
    String(contrast(d.titleColor, d.cardBg)),
  );
  check(
    'dark: hint contrast >= 4.5',
    contrast(d.hintColor, d.cardBg) >= 4.5,
    String(contrast(d.hintColor, d.cardBg)),
  );
  check(
    'dark: input text contrast >= 7',
    contrast(d.inputColor, d.inputBg) >= 7,
    String(contrast(d.inputColor, d.inputBg)),
  );
  check(
    'dark: savebar dark with border',
    rgbLum(d.barBg) < 0.08 && d.barBorder !== 'rgba(0, 0, 0, 0)',
    JSON.stringify({ barBg: d.barBg, border: d.barBorder }),
  );
  await page.fill('#siteName', 'Dark Pro');
  await page.waitForTimeout(260);
  const btn = await page.evaluate(() => {
    const cs = (e) => getComputedStyle(e);
    const b = document.querySelector('#psAdminSaveBtn');
    return { bg: cs(b).backgroundColor, color: cs(b).color };
  });
  check(
    'dark: primary save button contrast >= 4.5',
    contrast(btn.color, btn.bg) >= 4.5,
    JSON.stringify(btn),
  );
  check('dark: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(
  `\nSUMMARY | total=${results.length} passed=${results.length - failed.length} failed=${failed.length}`,
);
if (failed.length) {
  console.log('FAILED:\n' + failed.map((f) => f.name + ' | ' + f.extra).join('\n'));
  process.exit(1);
}
