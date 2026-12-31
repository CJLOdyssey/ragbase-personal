import { chromium } from 'playwright';

const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const url =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html#/settings/account';
const out = '/home/user/Doubao/chats/38461353245764866/output/settings_refactor/';
const browser = await chromium.launch({ executablePath: exe, headless: true });

async function fresh(page) {
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(750);
}
async function hideToast(page) {
  await page.evaluate(() => {
    const t = document.getElementById('toast');
    if (t) t.classList.remove('is-show');
  });
  await page.waitForTimeout(100);
}
async function fullShot(page, path) {
  await page.evaluate(() => {
    const m = document.getElementById('settingsMain');
    if (m) m.scrollTop = 0;
  });
  await page.addStyleTag({
    content:
      'html,body{overflow:visible!important;height:auto!important}#app.rb-settings-mode{display:block!important;height:auto!important;overflow:visible!important}#rbSettingsV7{height:auto!important;overflow:visible!important}.settings-shell{height:auto!important;min-height:100vh!important}.settings-main{overflow:visible!important}.settings-sidebar{position:sticky!important;top:0!important;align-self:start!important;height:100vh!important}',
  });
  await page.waitForTimeout(140);
  await page.screenshot({ path, fullPage: true });
}

// Desktop light: 3 pages + timezone
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await fresh(p);
  await p.screenshot({ path: out + 'v7_01_account_1440.png' });
  await p.evaluate(() => App.go('preferences'));
  await p.waitForTimeout(220);
  await fullShot(p, out + 'v7_02_preferences_1440.png');
  await p.locator('.tz-trigger').click();
  await p.waitForTimeout(200);
  await fullShot(p, out + 'v7_03_preferences_timezone_1440.png');
  await p.keyboard.press('Escape');
  await p.evaluate(() => App.go('data'));
  await p.waitForTimeout(220);
  await fullShot(p, out + 'v7_04_data_1440.png');
  await p.close();
}

// Data interactions: delete trash modal, import modal, delete-account step 1/2
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await fresh(p);
  await p.evaluate(() => App.go('data'));
  await p.waitForTimeout(200);
  await p.click('.trash-item:has-text("电力交易规则问答") button:has-text("彻底删除")');
  await p.waitForTimeout(200);
  await p.screenshot({ path: out + 'v7_05_data_trash_delete_modal_1440.png' });
  await p.click('.modal .icon-btn');
  await p.waitForTimeout(100);
  const payload = {
    format: 'ragbase-backup',
    version: 1,
    exportedAt: '2026-12-30T12:00:00.000Z',
    data: {
      prefs: { theme: 'system', language: 'zh-CN', timezone: 'Asia/Shanghai' },
      profile: { name: '林知远', email: 'admin@acme.com', avatar: '' },
      account: { isPasswordSet: true },
      trashItems: [
        {
          id: 'tr-doc-1',
          type: 'doc',
          name: '产品需求文档.pdf',
          deletedAt: '2026-12-29 09:12',
          daysLeft: 29,
        },
      ],
    },
  };
  await p.setInputFiles('#backupFile', {
    name: 'ragbase-backup-20261230.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload)),
  });
  await p.waitForTimeout(220);
  await p.screenshot({ path: out + 'v7_06_data_import_modal_1440.png' });
  await p.click('.modal .icon-btn');
  await p.waitForTimeout(100);
  await p.click('button:has-text("注销账号")');
  await p.waitForTimeout(160);
  await p.screenshot({ path: out + 'v7_07_delete_account_step1_1440.png' });
  await p.check('#deleteAck');
  await p.click('#deleteNextBtn');
  await p.waitForTimeout(160);
  await p.screenshot({ path: out + 'v7_08_delete_account_step2_1440.png' });
  await p.close();
}

// Dark desktop preferences + data
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await fresh(p);
  await p.evaluate(() => App.setTheme('dark'));
  await p.waitForTimeout(180);
  await p.evaluate(() => App.go('preferences'));
  await p.waitForTimeout(180);
  await fullShot(p, out + 'v7_09_preferences_dark_1440.png');
  await p.evaluate(() => App.go('data'));
  await p.waitForTimeout(180);
  await fullShot(p, out + 'v7_10_data_dark_1440.png');
  await p.close();
}

// English desktop
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await fresh(p);
  await p.evaluate(() => App.go('preferences'));
  await p.waitForTimeout(120);
  await p.selectOption('#prefLanguage', 'en-US');
  await p.waitForTimeout(180);
  await fullShot(p, out + 'v7_11_preferences_en_1440.png');
  await p.close();
}

// Mobile 390
{
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await fresh(p);
  await p.screenshot({ path: out + 'v7_12_mobile_account_390.png' });
  await p.evaluate(() => App.go('preferences'));
  await p.waitForTimeout(200);
  await fullShot(p, out + 'v7_13_mobile_preferences_390.png');
  await p.evaluate(() => App.go('data'));
  await p.waitForTimeout(200);
  await fullShot(p, out + 'v7_14_mobile_data_390.png');
  await p.click('button:has-text("注销账号")');
  await p.waitForTimeout(180);
  await p.screenshot({ path: out + 'v7_15_mobile_delete_modal_390.png' });
  await p.close();
}

// Empty trash state
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await fresh(p);
  await p.evaluate(() => App.go('data'));
  await p.waitForTimeout(150);
  await p.click('button:has-text("清空回收站")');
  await p.waitForTimeout(100);
  await p.click('.modal-foot .btn-danger');
  await p.waitForTimeout(220);
  await hideToast(p);
  await fullShot(p, out + 'v7_16_data_empty_1440.png');
  await p.close();
}

await browser.close();
console.log('captured');
