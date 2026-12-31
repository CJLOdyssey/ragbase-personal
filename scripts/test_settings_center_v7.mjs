import { chromium } from 'playwright';
import fs from 'fs';

const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const url =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html#/settings/account';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
};

async function fresh(page) {
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(700);
}

async function activeSettingsLabel(pg) {
  return pg.evaluate(() => {
    const el =
      document.querySelector('#settingsNav .nav-item.is-active') ||
      document.querySelector('.rb-settings-tab.is-active');
    return el ? el.textContent.trim() : '';
  });
}

// 1. Responsive overflow + three pages
for (const [w, h, label] of [
  [1440, 1000, '1440'],
  [1000, 760, '1000'],
  [390, 844, '390'],
  [320, 700, '320'],
]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await fresh(page);
  for (const sec of ['account', 'preferences', 'data']) {
    await page.evaluate((s) => App.go(s), sec);
    await page.waitForTimeout(120);
    const ov = await page.evaluate(() => {
      const main = document.getElementById('rbSettingsMain');
      return [
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
        main.scrollWidth - main.clientWidth,
      ];
    });
    check(`overflow ${label} ${sec}`, ov[0] <= 0 && ov[1] <= 0, JSON.stringify(ov));
  }
  check(`page errors ${label}`, errs.length === 0, errs.join('; '));
  await page.close();
}

const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
  acceptDownloads: true,
});
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
await fresh(page);

// 2. Navigation & account
const navLabels = await page.locator('#rbSettingsTabs .rb-settings-tab').allTextContents();
check(
  'three nav items',
  navLabels.length === 3 &&
    navLabels.join('|').includes('个人资料与账号') &&
    navLabels.join('|').includes('偏好设置') &&
    navLabels.join('|').includes('数据与隐私'),
  navLabels.join(' | '),
);
check(
  'default page account',
  (await activeSettingsLabel(page)) === '个人资料与账号' &&
    (await page.locator('#rbSettingsContent').isVisible()),
);
check('no PAT', (await page.locator('text=个人访问令牌').count()) === 0);

// account name
await page.click('button:has-text("编辑")');
await page.fill('#accountNameInput', '');
await page.click('.modal-foot .btn-primary');
check('name empty error', (await page.locator('#nameError').innerText()).includes('不能为空'));
await page.fill('#accountNameInput', '陈知远');
await page.click('.modal-foot .btn-primary');
await page.waitForTimeout(120);
check('name saved', (await page.locator('.hero-name').innerText()) === '陈知远');

// account password modal
await page.click('button:has-text("重置密码")');
await page.fill('#pwCurrent', 'OldPass123');
await page.fill('#pwNew', 'short');
await page.fill('#pwConfirm', 'short');
await page.click('.modal-foot .btn-primary');
await page.waitForTimeout(150);
check(
  'password invalid error',
  (await page.locator('#passwordError').innerText()).includes('字母和数字'),
);
await page.fill('#pwNew', 'NewPass123');
await page.fill('#pwConfirm', 'NewPass123');
await page.click('.modal-foot .btn-primary');
await page.waitForTimeout(150);
check('password success toast', (await page.locator('#toast').innerText()) === '修改成功');

// 3. Preferences
await page.evaluate(() => App.go('preferences'));
await page.waitForTimeout(150);
check('prefs heading', (await activeSettingsLabel(page)) === '偏好设置');
check(
  'pref section groups',
  (await page.locator('#rbSettingsContent .section-head h2').allInnerTexts()).join('|') ===
    '通用|语言与地区',
);
check('three theme cards', (await page.locator('.theme-option').count()) === 3);
for (const removed of [
  '显示预估 Token 数',
  '删除消息前确认',
  '代码块自动换行',
  '代码块可折叠',
  '对话与显示',
]) {
  check(
    'removed setting absent: ' + removed,
    (await page.locator('#rbSettingsContent').getByText(removed, { exact: true }).count()) === 0,
  );
}
await page.click('.theme-option:has(.tp-dark)');
check(
  'dark theme applied',
  (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
);
await page.click('.theme-option:has(.tp-light)');
check(
  'light theme applied',
  (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light',
);

await page.evaluate(() => App.previewFontSize('16'));
check('font size output', (await page.locator('#fontSizeValue').innerText()) === '16 px');

await page.selectOption('#prefLanguage', 'en-US');
await page.waitForTimeout(150);
check('english heading', (await activeSettingsLabel(page)) === 'Preferences');
check(
  'english nav',
  (await page.locator('#rbSettingsTabs .rb-settings-tab').allTextContents())
    .join('|')
    .includes('Data & Privacy'),
);
await page.selectOption('#prefLanguage', 'zh-CN');
await page.waitForTimeout(150);

await page.click('.tz-trigger');
await page.waitForTimeout(100);
await page.fill('#tzSearch', 'Shanghai');
await page.waitForTimeout(100);
const shanghai = page.locator('.tz-option', { hasText: 'Shanghai' }).first();
await shanghai.click();
await page.waitForTimeout(150);
check('timezone saved', (await page.locator('.tz-value').innerText()).includes('Shanghai'));

await page.click('.segmented button:has-text("Ctrl")');
check(
  'send mode ctrlEnter',
  (await page.locator('.segmented button[aria-checked="true"]').innerText()).includes('Ctrl'),
);
check(
  'no switches in preferences',
  (await page.locator('#rbSettingsContent button[role="switch"]').count()) === 0,
);

// persist after reload
await page.reload();
await page.waitForTimeout(250);
const persisted = await page.evaluate(() =>
  JSON.parse(localStorage.getItem('ragbase_settings_personal_v7')),
);
check(
  'persist prefs',
  persisted.prefs.fontSize === 16 &&
    persisted.prefs.sendMode === 'ctrlEnter' &&
    persisted.prefs.timezone === 'Asia/Shanghai',
  JSON.stringify(persisted.prefs),
);
check(
  'removed prefs not persisted',
  ['showTokenEstimate', 'confirmDelete', 'codeWrap', 'codeFold'].every(
    (k) => !(k in persisted.prefs),
  ),
  JSON.stringify(persisted.prefs),
);

// 4. Data page
await page.evaluate(() => App.go('data'));
await page.waitForTimeout(150);
check('data heading', (await activeSettingsLabel(page)) === '数据与隐私');
check(
  'trash initial count',
  (await page.locator('.filter-chip').first().locator('.count').innerText()) === '3',
);
check('trash rows initial', (await page.locator('.trash-item').count()) === 3);
check('trash type filters', (await page.locator('.filter-chip').count()) === 4);
const dataText = await page.locator('#rbSettingsContent').innerText();
check(
  'no memory in data page',
  !dataText.includes('记忆') && !dataText.includes('长期记忆'),
  dataText,
);

// filter kb
await page.click('.filter-chip:has-text("知识库")');
check(
  'filter kb one row',
  (await page.locator('.trash-item').count()) === 1 &&
    (await page.locator('.trash-name').innerText()) === '客服话术知识库',
);
await page.click('.filter-chip:has-text("全部")');

// restore
await page.click('.trash-item:has-text("产品需求文档.pdf") button:has-text("恢复")');
await page.waitForTimeout(100);
check(
  'restore reduces count',
  (await page.locator('.trash-item').count()) === 2 &&
    (await page.locator('#toast').innerText()).includes('已恢复'),
);

// permanent delete
await page.click('.trash-item:has-text("电力交易规则问答") button:has-text("彻底删除")');
await page.waitForTimeout(100);
check(
  'delete modal open',
  (await page.locator('.modal').count()) === 1 &&
    (await page.locator('.modal-note').innerText()).includes('电力交易规则问答'),
);
await page.click('.modal-foot .btn-danger');
await page.waitForTimeout(120);
check('delete reduces count', (await page.locator('.trash-item').count()) === 1);

// export backup with trash off
await page.click('button[role="switch"][aria-label="导出时包含回收站"]');
const downloadPromise = page.waitForEvent('download');
await page.click('button:has-text("导出备份")');
const download = await downloadPromise;
const downloadPath = await download.path();
const exported = JSON.parse(fs.readFileSync(downloadPath, 'utf8'));
check(
  'export filename',
  /^ragbase-backup-\d{8}\.json$/.test(download.suggestedFilename()),
  download.suggestedFilename(),
);
check(
  'export payload',
  exported.format === 'ragbase-backup' &&
    exported.data.profile.name === '陈知远' &&
    exported.data.trashItems === undefined &&
    exported.data.backupIncludeTrash === false,
  JSON.stringify({
    format: exported.format,
    trash: exported.data.trashItems,
    includeTrash: exported.data.backupIncludeTrash,
  }),
);

// import backup without recycle bin: keep current recycle bin and setting
await page.setInputFiles('#backupFile', downloadPath);
await page.waitForTimeout(200);
check(
  'import no-trash modal copy',
  (await page.locator('.modal-note').innerText()).includes('回收站保持不变') &&
    (await page.locator('.field-hint').innerText()).includes('不包含回收站'),
  await page.locator('.modal').innerText(),
);
await page.click('.modal-foot .btn-primary');
await page.waitForTimeout(200);
check(
  'import no-trash keeps recycle bin',
  (await page.locator('.trash-item').count()) === 1 &&
    (await page.locator('.trash-name').innerText()) === '客服话术知识库',
  await page.locator('.trash-list').innerText(),
);
check(
  'import no-trash keeps export switch',
  (await page
    .locator('button[role="switch"][aria-label="导出时包含回收站"]')
    .getAttribute('aria-checked')) === 'false',
);

// import backup
const importPayload = {
  format: 'ragbase-backup',
  version: 1,
  exportedAt: '2026-12-30T12:00:00.000Z',
  data: {
    prefs: {
      theme: 'dark',
      language: 'zh-CN',
      timezone: 'Asia/Tokyo',
      sendMode: 'enter',
      fontSize: 18,
      showTokenEstimate: false,
      confirmDelete: true,
      codeWrap: true,
      codeFold: true,
    },
    profile: { name: '导入测试', email: 'import@acme.com', avatar: '' },
    account: { isPasswordSet: false },
    trashItems: [
      {
        id: 'tr-import-1',
        type: 'doc',
        name: '导入的文档.pdf',
        deletedAt: '2026-12-30 10:00',
        daysLeft: 30,
      },
    ],
  },
};
await page.setInputFiles('#backupFile', {
  name: 'my-backup.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(importPayload)),
});
await page.waitForTimeout(200);
check(
  'import modal open',
  (await page.locator('.modal').count()) === 1 &&
    (await page.locator('.backup-file-box').innerText()).includes('my-backup.json'),
);
await page.click('.modal-foot .btn-primary');
await page.waitForTimeout(250);
check(
  'import applied',
  (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark' &&
    (await page.locator('.trash-item').count()) === 1 &&
    (await page.locator('.trash-name').innerText()) === '导入的文档.pdf',
);
check(
  'import without toggle field keeps switch',
  (await page
    .locator('button[role="switch"][aria-label="导出时包含回收站"]')
    .getAttribute('aria-checked')) === 'false',
);
await page.evaluate(() => App.go('account'));
await page.waitForTimeout(120);
check('import profile applied', (await page.locator('.hero-name').innerText()) === '导入测试');

// clear trash
await page.evaluate(() => App.go('data'));
await page.waitForTimeout(120);
await page.click('button:has-text("清空回收站")');
await page.waitForTimeout(100);
check(
  'clear modal open',
  (await page.locator('.modal').count()) === 1 &&
    (await page.locator('.modal-note').innerText()).includes('1 个条目'),
);
await page.click('.modal-foot .btn-danger');
await page.waitForTimeout(120);
check(
  'trash empty state',
  (await page.locator('.trash-item').count()) === 0 &&
    (await page.locator('.empty-state strong').innerText()) === '回收站是空的',
);

// account deletion
await page.click('button:has-text("注销账号")');
await page.waitForTimeout(100);
check('delete step1', (await page.locator('#deleteNextBtn').isDisabled()) === true);
await page.check('#deleteAck');
check('delete step1 enabled', (await page.locator('#deleteNextBtn').isEnabled()) === true);
await page.click('#deleteNextBtn');
await page.waitForTimeout(100);
check('delete step2', (await page.locator('#deleteCode').count()) === 1);
await page.click('#deleteSendBtn');
await page.fill('#deleteCode', '12ab');
await page.click('.modal-foot .btn-danger');
check('delete code error', (await page.locator('#deleteError').innerText()).includes('6 位'));
await page.fill('#deleteCode', '123456');
await page.click('.modal-foot .btn-danger');
await page.waitForTimeout(150);
check('deleted state', (await page.locator('.deleted-state h1').innerText()) === '账号已注销');
check(
  'storage cleared after delete',
  (await page.evaluate(() => localStorage.getItem('ragbase_settings_personal_v7'))) === null,
);

check('page errors main', pageErrors.length === 0, pageErrors.join('; '));

// 5. Narrow mobile send-mode options must not clip
for (const w of [390, 320]) {
  const mp = await browser.newPage({ viewport: { width: w, height: 844 } });
  await fresh(mp);
  await mp.evaluate(() => App.go('preferences'));
  await mp.waitForTimeout(150);
  const sendCheck = await mp.evaluate(() => {
    const seg = document.querySelector('.segmented');
    const btns = [...seg.querySelectorAll('button')];
    const sr = seg.getBoundingClientRect();
    return btns.map((b) => {
      const r = b.getBoundingClientRect();
      const label = b.querySelector('.seg-compact');
      return {
        text: b.innerText,
        left: r.left,
        top: r.top,
        clientWidth: b.clientWidth,
        scrollWidth: b.scrollWidth,
        right: r.right,
        segRight: sr.right,
        labelScrollWidth: label ? label.scrollWidth : 0,
        labelWidth: label ? label.getBoundingClientRect().width : 0,
        visible:
          r.right <= sr.right + 0.5 &&
          r.left >= sr.left - 0.5 &&
          (label ? label.scrollWidth <= label.getBoundingClientRect().width + 1 : true),
      };
    });
  });
  const sameRow = sendCheck.length === 2 && Math.abs(sendCheck[0].top - sendCheck[1].top) < 2;
  check(
    `send mode no clipping ${w}`,
    sendCheck.length === 2 && sameRow && sendCheck.every((x) => x.visible),
    JSON.stringify({ sameRow, sendCheck }),
  );
  await mp.close();
}

// 4.5 Desktop: previous independent settings window (left settings nav + right content + X)
{
  const ip = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const ierrs = [];
  ip.on('pageerror', (e) => ierrs.push(e.message));
  await ip.goto(url);
  await ip.waitForTimeout(700);
  const dg0 = await ip.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const r = (e) => (e ? e.getBoundingClientRect() : null);
    const shell = r(q('.settings-shell'));
    const sidebar = r(q('.settings-sidebar'));
    const close = r(q('#settingsCloseBtn'));
    const topbar = q('.rb-settings-topbar');
    const savebar = q('.rb-settings-save-bar');
    return {
      hash: location.hash,
      appClass: q('#app').className,
      directChild: q('#app > #rbSettingsV7') === q('#rbSettingsV7'),
      hasPageShell: !!q('.page-shell'),
      isMobile: matchMedia('(max-width:980px)').matches,
      shell: shell
        ? {
            x: Math.round(shell.x),
            y: Math.round(shell.y),
            w: Math.round(shell.width),
            h: Math.round(shell.height),
          }
        : null,
      sidebar: sidebar
        ? {
            w: Math.round(sidebar.width),
            visible: getComputedStyle(q('.settings-sidebar')).display !== 'none',
          }
        : null,
      close: close
        ? {
            visible: getComputedStyle(q('#settingsCloseBtn')).display !== 'none',
            h: Math.round(close.height),
            label: q('#settingsCloseBtn').getAttribute('aria-label'),
            right: Math.round(close.right),
            top: Math.round(close.top),
          }
        : null,
      h1: [...document.querySelectorAll('#rbSettingsV7 h1')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => el.innerText)
        .join('|'),
      activeNav: q('#settingsNav .nav-item.is-active')?.innerText.trim() || '',
      navCount: document.querySelectorAll('#settingsNav .nav-item').length,
      tabsHidden:
        !topbar ||
        topbar.getClientRects().length === 0 ||
        getComputedStyle(topbar).display === 'none',
      saveBarHidden:
        !savebar ||
        savebar.getClientRects().length === 0 ||
        getComputedStyle(savebar).display === 'none',
      mainSidebarLogo: document.querySelectorAll('.brand-logo, .brand-name').length,
      publicLogo: document.querySelectorAll('#rbSettingsV7 .brand-logo').length,
      groupTitleCount: document.querySelectorAll('#rbSettingsV7 .nav-group-title').length,
      sidebarFoot: !!q('#sidebarFoot'),
      sidebarText: q('.settings-sidebar')?.textContent.replace(/\s+/g, ' ').trim() || '',
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      shellOverflow: q('#rbSettingsMain').scrollWidth - q('#rbSettingsMain').clientWidth,
    };
  });
  check(
    'desktop restores independent settings window shell',
    dg0.hash === '#/settings/account' &&
      dg0.appClass.includes('rb-settings-mode') &&
      dg0.directChild &&
      !dg0.hasPageShell &&
      dg0.shell &&
      dg0.shell.w === 1160 &&
      dg0.shell.h === 840 &&
      Math.abs(dg0.shell.x - 140) <= 1 &&
      dg0.overflow <= 0 &&
      dg0.shellOverflow <= 0,
    JSON.stringify(dg0),
  );
  check(
    'desktop keeps left settings nav + right content + top-right X',
    dg0.sidebar &&
      dg0.sidebar.visible &&
      dg0.sidebar.w === 240 &&
      dg0.navCount === 3 &&
      dg0.activeNav === '个人资料与账号' &&
      dg0.h1 === '个人资料与账号' &&
      dg0.close &&
      dg0.close.visible &&
      dg0.close.h === 32 &&
      dg0.close.label === '关闭设置' &&
      dg0.close.right <= dg0.shell.x + dg0.shell.w &&
      dg0.close.top <= dg0.shell.y + 30,
    JSON.stringify(dg0),
  );
  check(
    'desktop hides mobile tabs/save bar and main app chrome',
    dg0.tabsHidden && dg0.saveBarHidden && dg0.mainSidebarLogo === 0 && dg0.publicLogo === 0,
    JSON.stringify({
      tabsHidden: dg0.tabsHidden,
      saveBarHidden: dg0.saveBarHidden,
      logo: dg0.mainSidebarLogo,
    }),
  );
  check(
    'desktop sidebar has no group label or bottom edition lines',
    dg0.groupTitleCount === 0 &&
      !dg0.sidebarFoot &&
      !dg0.sidebarText.includes('个人版') &&
      !dg0.sidebarText.includes('个人工作区') &&
      !dg0.sidebarText.includes('7.0.0'),
    JSON.stringify({
      groupTitleCount: dg0.groupTitleCount,
      sidebarFoot: dg0.sidebarFoot,
      sidebarText: dg0.sidebarText,
    }),
  );

  await ip.click('#settingsNav .nav-item:has-text("偏好设置")');
  await ip.waitForTimeout(350);
  const dgPref = await ip.evaluate(() => ({
    hash: location.hash,
    active: document.querySelector('#settingsNav .nav-item.is-active')?.innerText.trim(),
    h1: [...document.querySelectorAll('#rbSettingsV7 h1')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => el.innerText)
      .join('|'),
    themeOptions: document.querySelectorAll('.theme-option').length,
  }));
  check(
    'desktop left nav switches tab in same window',
    dgPref.hash === '#/settings/preferences' &&
      dgPref.active === '偏好设置' &&
      dgPref.h1 === '偏好设置' &&
      dgPref.themeOptions === 3,
    JSON.stringify(dgPref),
  );

  for (const [hash, expected] of [
    ['#/settings/general', '偏好设置'],
    ['#/settings/data', '数据与隐私'],
    ['#/settings/memory', '个人资料与账号'],
    ['#/trash', '数据与隐私'],
  ]) {
    await ip.evaluate((h) => {
      location.hash = h;
    }, hash);
    await ip.waitForTimeout(300);
    check(`desktop legacy route ${hash}`, (await activeSettingsLabel(ip)) === expected);
  }
  await ip.evaluate(() => {
    location.hash = '#/settings/preferences';
  });
  await ip.waitForTimeout(300);
  await ip.click('#rbSettingsV7 .theme-option:has-text("深色")');
  await ip.waitForTimeout(200);
  check(
    'theme dark applied in desktop settings window',
    (await ip.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
  );

  // viewport crossing 980: desktop standalone -> mobile embedded -> back to desktop standalone
  await ip.setViewportSize({ width: 800, height: 800 });
  await ip.waitForTimeout(500);
  const crossed = await ip.evaluate(() => ({
    embedded: !!document.querySelector('.page-shell__panel > #rbSettingsV7'),
    hash: location.hash,
    active: document.querySelector('.rb-settings-tab.is-active')?.innerText.trim(),
    savebar: getComputedStyle(document.querySelector('.rb-settings-save-bar')).display,
  }));
  check(
    'resize desktop→mobile rebuilds embedded shell on same tab',
    crossed.embedded &&
      crossed.hash === '#/settings/preferences' &&
      crossed.active === '偏好设置' &&
      crossed.savebar === 'flex',
    JSON.stringify(crossed),
  );
  await ip.setViewportSize({ width: 1440, height: 900 });
  await ip.waitForTimeout(500);
  const crossedBack = await ip.evaluate(() => ({
    direct: !!document.querySelector('#app > #rbSettingsV7'),
    shell: document.querySelector('.settings-shell')?.getBoundingClientRect().width,
    active: document.querySelector('#settingsNav .nav-item.is-active')?.innerText.trim(),
  }));
  check(
    'resize mobile→desktop rebuilds standalone window on same tab',
    crossedBack.direct &&
      Math.round(crossedBack.shell) === 1160 &&
      crossedBack.active === '偏好设置',
    JSON.stringify(crossedBack),
  );

  await ip.click('#settingsCloseBtn');
  await ip.waitForTimeout(400);
  check(
    'desktop X exits settings to workspace',
    (await ip.evaluate(() => location.hash)) === '#/' &&
      !(await ip.evaluate(() => document.getElementById('app').className)).includes(
        'rb-settings-mode',
      ) &&
      (await ip.locator('#app #rbSettingsV7').count()) === 0 &&
      (await ip.locator('#app .mobile-nav-btn').count()) > 0,
  );
  check(
    'theme stays synced after closing settings',
    (await ip.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
  );
  await ip.evaluate(() => {
    try {
      ui.userMenu = true;
      renderOverlays();
    } catch {}
  });
  await ip.waitForTimeout(150);
  const menuText = await ip
    .locator('.user-menu')
    .innerText()
    .catch(() => '');
  check(
    'desktop user menu follows IA v2 after exit',
    menuText.includes('设置') &&
      menuText.includes('用量统计') &&
      menuText.includes('关于') &&
      menuText.includes('站点配置') &&
      menuText.includes('退出登录') &&
      !menuText.includes('长期记忆') &&
      !menuText.includes('数据与隐私') &&
      !menuText.includes('退出全部设备'),
    menuText.replace(/\n+/g, ' | '),
  );
  check('desktop integration no page errors', ierrs.length === 0, ierrs.join('; '));
  await ip.close();
}

// 4.6 Mobile settings: standalone personal shell with back button + horizontal tabs + fixed bottom full-width save bar
async function mobileSettingsMetrics(p) {
  return p.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const r = (e) => (e ? e.getBoundingClientRect() : null);
    const tabs = [...document.querySelectorAll('#rbSettingsTabs .rb-settings-tab')];
    const tabWrap = q('.rb-settings-tabs');
    const savebar = q('.rb-settings-save-bar');
    const saveBtn = q('#rbSettingsSaveBtn');
    const topbar = q('.page-topbar');
    const back = q('.page-topbar .rb-personal-back');
    const main = q('#rbSettingsMain');
    const content = q('#rbSettingsContent');
    return {
      hash: location.hash,
      topbarH: Math.round(r(topbar).height),
      topbarW: Math.round(r(topbar).width),
      titleDisplay: getComputedStyle(q('.page-topbar-title')).display,
      titleText: q('.page-topbar-title')?.textContent.trim() || '',
      toggleCount: document.querySelectorAll('.page-topbar .sb-toggle').length,
      back: back
        ? {
            x: Math.round(r(back).left),
            w: Math.round(r(back).width),
            h: Math.round(r(back).height),
            label: back.getAttribute('aria-label'),
          }
        : null,
      appSidebarDisplay: q('aside.sidebar') ? getComputedStyle(q('aside.sidebar')).display : 'none',
      personalView: document.getElementById('app').classList.contains('rb-personal-view'),
      tabs: tabs.map((t) => ({
        text: t.textContent.trim(),
        sel: t.getAttribute('aria-selected'),
        top: Math.round(r(t).top),
        left: Math.round(r(t).left),
        right: Math.round(r(t).right),
        w: Math.round(r(t).width),
        h: Math.round(r(t).height),
        sw: t.scrollWidth,
        cw: t.clientWidth,
        color: getComputedStyle(t).color,
        bg: getComputedStyle(t).backgroundColor,
        weight: getComputedStyle(t).fontWeight,
      })),
      tabWrap: {
        left: Math.round(r(tabWrap).left),
        right: Math.round(r(tabWrap).right),
        top: Math.round(r(tabWrap).top),
        bottom: Math.round(r(tabWrap).bottom),
        h: Math.round(r(tabWrap).height),
      },
      savebar: {
        display: getComputedStyle(savebar).display,
        left: Math.round(r(savebar).left),
        right: Math.round(r(savebar).right),
        top: Math.round(r(savebar).top),
        bottom: Math.round(r(savebar).bottom),
        h: Math.round(r(savebar).height),
      },
      save: {
        left: Math.round(r(saveBtn).left),
        right: Math.round(r(saveBtn).right),
        top: Math.round(r(saveBtn).top),
        bottom: Math.round(r(saveBtn).bottom),
        w: Math.round(r(saveBtn).width),
        h: Math.round(r(saveBtn).height),
      },
      main: {
        top: Math.round(r(main).top),
        bottom: Math.round(r(main).bottom),
        left: Math.round(r(main).left),
        right: Math.round(r(main).right),
        scrollH: main.scrollHeight,
        clientH: main.clientHeight,
        overflow: main.scrollWidth - main.clientWidth,
      },
      shell: {
        top: Math.round(r(q('.settings-shell')).top),
        left: Math.round(r(q('.settings-shell')).left),
        w: Math.round(r(q('.settings-shell')).width),
        sidebarDisplay: getComputedStyle(q('.settings-sidebar')).display,
        closeDisplay: getComputedStyle(q('.settings-close')).display,
      },
      vh: window.innerHeight,
      vw: window.innerWidth,
      visibleH1: [...document.querySelectorAll('#rbSettingsV7 h1')].filter(
        (el) => el.getClientRects().length > 0,
      ).length,
      activeTab:
        tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.textContent.trim() || '',
      contentVisible:
        content.getClientRects().length > 0 && getComputedStyle(content).visibility !== 'hidden',
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

{
  const mp = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const merrs = [];
  mp.on('pageerror', (e) => merrs.push(e.message));
  await fresh(mp);
  const m = await mobileSettingsMetrics(mp);
  check(
    'mobile topbar uses standalone personal shell: back + 设置 title, no sidebar toggle',
    m.topbarH === 52 &&
      m.topbarW === 390 &&
      m.titleDisplay !== 'none' &&
      m.titleText === '设置' &&
      m.toggleCount === 0 &&
      m.back &&
      m.back.label === '返回' &&
      m.back.x >= 4 &&
      m.back.x <= 14 &&
      m.personalView &&
      m.appSidebarDisplay === 'none' &&
      m.shell.top === 52 &&
      m.shell.w === 390 &&
      m.shell.sidebarDisplay === 'none' &&
      m.shell.closeDisplay === 'none',
    JSON.stringify({
      topbarH: m.topbarH,
      titleText: m.titleText,
      back: m.back,
      personalView: m.personalView,
      sidebar: m.appSidebarDisplay,
      shell: m.shell,
    }),
  );
  const first = m.tabs[0],
    inactive = m.tabs[1];
  check(
    'mobile tabs one equal row with reference-style active state',
    m.tabs.length === 3 &&
      m.tabs.every(
        (t) =>
          Math.abs(t.top - first.top) < 1 && Math.abs(t.w - first.w) < 1 && Math.abs(t.h - 38) <= 1,
      ) &&
      m.tabs.map((t) => t.text).join('|') === '个人资料与账号|偏好设置|数据与隐私' &&
      m.tabs.every((t) => t.sw <= t.cw + 1) &&
      m.tabWrap.left === 16 &&
      m.tabWrap.right === 374 &&
      first.sel === 'true' &&
      first.color !== inactive.color &&
      first.bg !== inactive.bg &&
      first.weight === '600' &&
      inactive.weight !== '600',
    JSON.stringify(m.tabs),
  );
  check(
    'mobile save button fixed in bottom bar full width',
    m.savebar.display === 'flex' &&
      m.savebar.left === 0 &&
      m.savebar.right === 390 &&
      Math.abs(m.savebar.bottom - m.vh) <= 1 &&
      Math.abs(m.main.bottom - m.savebar.top) <= 1 &&
      m.save.left === 16 &&
      m.save.right === 374 &&
      m.save.w === 358 &&
      m.save.h === 44 &&
      m.save.top >= m.savebar.top &&
      m.save.bottom <= m.vh &&
      m.savebar.top > m.tabWrap.bottom,
    JSON.stringify({
      savebar: m.savebar,
      save: m.save,
      main: m.main,
      tabsBottom: m.tabWrap.bottom,
    }),
  );
  check(
    'mobile content is single column without duplicate visible title',
    m.visibleH1 === 0 &&
      m.activeTab === '个人资料与账号' &&
      m.contentVisible &&
      m.overflow <= 0 &&
      m.main.overflow <= 0 &&
      m.main.top === m.tabWrap.bottom,
    JSON.stringify({
      h1: m.visibleH1,
      active: m.activeTab,
      overflow: m.overflow,
      mainOverflow: m.main.overflow,
    }),
  );

  await mp.click('#rbSettingsTabs .rb-settings-tab:has-text("偏好设置")');
  await mp.waitForTimeout(350);
  const pref = await mobileSettingsMetrics(mp);
  check(
    'mobile tab switches directly without list/detail',
    pref.hash === '#/settings/preferences' &&
      pref.activeTab === '偏好设置' &&
      pref.visibleH1 === 0 &&
      pref.overflow <= 0 &&
      (await mp.locator('#rbSettingsV7 .theme-option').count()) === 3 &&
      Math.abs(pref.savebar.bottom - pref.vh) <= 1 &&
      pref.save.h === 44 &&
      pref.save.w === 358,
    JSON.stringify({ hash: pref.hash, active: pref.activeTab, savebar: pref.savebar }),
  );
  // scroll content: save bar stays fixed at bottom
  await mp.evaluate(() => {
    const m = document.querySelector('#rbSettingsMain');
    m.scrollTop = 9999;
  });
  await mp.waitForTimeout(200);
  const scrolled = await mp.evaluate(() => ({
    scrollTop: document.querySelector('#rbSettingsMain').scrollTop,
    saveBottom: Math.round(
      document.querySelector('.rb-settings-save-bar').getBoundingClientRect().bottom,
    ),
    vh: window.innerHeight,
  }));
  check(
    'mobile bottom save bar stays pinned while content scrolls',
    scrolled.scrollTop > 0 && Math.abs(scrolled.saveBottom - scrolled.vh) <= 1,
    JSON.stringify(scrolled),
  );
  await mp.evaluate(() => {
    const m = document.querySelector('#rbSettingsMain');
    m.scrollTop = 0;
  });
  await mp.waitForTimeout(150);
  await mp.click('#rbSettingsSaveBtn');
  await mp.waitForTimeout(200);
  check(
    'mobile bottom save button shows saved toast',
    (await mp.locator('#toast').innerText()) === '设置已保存',
  );
  await mp.waitForTimeout(1700);

  // mobile personal page exits with back button; direct URL fallback returns to workspace
  check('mobile settings has no app drawer scrim', (await mp.locator('.ps-scrim').count()) === 0);
  await mp.click('.page-topbar .rb-personal-back');
  await mp.waitForTimeout(350);
  const exited = await mp.evaluate(() => ({
    hash: location.hash,
    appClass: document.getElementById('app').className,
    hasSettings: !!document.getElementById('rbSettingsV7'),
    hasHomeToggle: !!document.querySelector('.page-topbar .sb-toggle'),
  }));
  check(
    'mobile back exits settings to workspace and restores global shell',
    exited.hash === '#/' &&
      !exited.appClass.includes('rb-settings-mode') &&
      !exited.appClass.includes('rb-personal-view') &&
      !exited.hasSettings &&
      exited.hasHomeToggle,
    JSON.stringify(exited),
  );
  check('mobile settings no page errors', merrs.length === 0, merrs.join('; '));
  await mp.close();
}

// 4.7 Narrow 320 tabs must fit without truncation; bottom save bar full width
{
  const mp = await browser.newPage({ viewport: { width: 320, height: 700 } });
  await fresh(mp);
  const m = await mobileSettingsMetrics(mp);
  check(
    '320 tabs stay single row without text clipping',
    m.tabs.length === 3 &&
      m.tabs.every(
        (t) => Math.abs(t.top - m.tabs[0].top) < 1 && t.sw <= t.cw + 1 && Math.abs(t.h - 38) <= 1,
      ) &&
      m.overflow <= 0 &&
      m.main.overflow <= 0,
    JSON.stringify(m.tabs),
  );
  check(
    '320 bottom save bar still full width and pinned',
    Math.abs(m.savebar.bottom - m.vh) <= 1 &&
      m.save.left === 16 &&
      m.save.right === 304 &&
      m.save.w === 288 &&
      m.save.h === 44,
    JSON.stringify({ savebar: m.savebar, save: m.save }),
  );
  await mp.click('#rbSettingsTabs .rb-settings-tab:has-text("数据与隐私")');
  await mp.waitForTimeout(300);
  const d = await mobileSettingsMetrics(mp);
  check(
    '320 data page has no horizontal overflow',
    d.hash === '#/settings/data' &&
      d.overflow <= 0 &&
      d.main.overflow <= 0 &&
      d.activeTab === '数据与隐私' &&
      Math.abs(d.savebar.bottom - d.vh) <= 1,
    JSON.stringify({ overflow: d.overflow, main: d.main.overflow, active: d.activeTab }),
  );
  const bkRow = await mp.evaluate(() => {
    const row = document.querySelector('.settings-row--inline-control');
    const copy = row.querySelector('.row-copy');
    const sw = row.querySelector('.switch');
    const rr = row.getBoundingClientRect(),
      cr = copy.getBoundingClientRect(),
      sr = sw.getBoundingClientRect();
    return {
      dir: getComputedStyle(row).flexDirection,
      rowRight: Math.round(rr.right),
      rowLeft: Math.round(rr.left),
      copyRight: Math.round(cr.right),
      swRight: Math.round(sr.right),
      swLeft: Math.round(sr.left),
      sameLine: Math.abs((sr.top + sr.bottom) / 2 - (cr.top + cr.bottom) / 2) < 12,
    };
  });
  check(
    'mobile backup include-trash switch stays on right',
    bkRow.dir === 'row' &&
      bkRow.sameLine &&
      bkRow.swRight <= bkRow.rowRight - 12 &&
      bkRow.rowRight - bkRow.swRight <= 20 &&
      bkRow.swLeft > bkRow.copyRight &&
      bkRow.copyRight > bkRow.rowLeft + 100,
    JSON.stringify(bkRow),
  );
  await mp.close();
}

// 5. Missing translation key scan
const mainSrc = fs.readFileSync(
  '/home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html',
  'utf8',
);
const sBegin = mainSrc.indexOf('<script id="rb-settings-v7-script">');
const sEnd = mainSrc.indexOf('</script>', sBegin);
const src = mainSrc.slice(sBegin, sEnd);
const textSection = src.slice(src.indexOf('const TEXT = {'), src.indexOf('const LANGUAGE_OPTIONS'));
const defined = new Set([...textSection.matchAll(/^\s{2}([a-zA-Z0-9_]+):\[/gm)].map((m) => m[1]));
const used = new Set([...src.matchAll(/\bt\('([a-zA-Z0-9_]+)'/g)].map((m) => m[1]));
// dynamic keys: theme keys, nav keys, password keys, trash type keys
const dynamic = new Set([
  'themeLight',
  'themeDark',
  'themeSystem',
  'navAccount',
  'navPreferences',
  'navData',
  'resetPassword',
  'setPassword',
  'newPassword',
  'password',
  'trashKB',
  'trashDoc',
  'trashChat',
  'showPassword',
  'hidePassword',
]);
const missing = [...used].filter((k) => !defined.has(k) && !dynamic.has(k));
check('translation keys complete', missing.length === 0, missing.join(', '));

const failed = results.filter((r) => !r.ok);
console.log(`\nTOTAL ${results.length} | FAILED ${failed.length}`);
if (failed.length) process.exitCode = 1;
await page.close();
await browser.close();
