// B29B 设置中心 v7（个人资料与账号 / 偏好设置 / 数据与隐私）波次 QA 截图与原型对照报告。
// 由 scripts/run_wave_qa.mjs 启动 Next 服务后执行：读取 WAVE_QA_URL，不自行起服务、不执行构建。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, request } from '@playwright/test';
import sharp from 'sharp';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { screenshotWhenReady, waitForUiReady } from './wait_for_ui_ready.mjs';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'output/b29b');
const ORIGIN = process.env.WAVE_QA_URL;
if (!ORIGIN) {
  console.error('缺少 WAVE_QA_URL：请通过 scripts/run_wave_qa.mjs 执行本脚本');
  process.exit(2);
}
const CHROMIUM =
  process.env.BRAND_CHECK_CHROMIUM ||
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const PROTOTYPE = `file://${path.join(ROOT, 'docs/prototype/ragbase_personal.html')}`;
const EMAIL = process.env.WAVE_QA_EMAIL || 'admin@acme.com';
const PASSWORD = process.env.WAVE_QA_PASSWORD || 'B29a-shot-password-2026';

const PAGES = [
  { key: 'account', hash: '#/settings/account', app: '/settings/account' },
  { key: 'preferences', hash: '#/settings/preferences', app: '/settings/preferences' },
  { key: 'data', hash: '#/settings/data', app: '/settings/data' },
];
const VIEWPORTS = [
  { key: 'desktop_1440', width: 1440, height: 900 },
  { key: 'mid_1000', width: 1000, height: 760 },
  { key: 'mobile_390', width: 390, height: 844 },
];
const THEMES = ['light', 'dark'];

for (const dir of ['prototype', 'after', 'diff']) {
  mkdirSync(path.join(OUT, dir), { recursive: true });
}

function loadConfigEnv() {
  const file = path.join(ROOT, 'config/.env.local');
  try {
    const text = readFileSync(file, 'utf8');
    const env = {};
    for (const line of text.split('\n')) {
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const index = line.indexOf('=');
      env[line.slice(0, index)] = line.slice(index + 1);
    }
    return env;
  } catch {
    return {};
  }
}

/** 为数据页准备与锁定原型同名的回收站条目（仅 QA 测试库，失败不阻断截图）。 */
async function seedTrashFixtures() {
  try {
    const env = { ...loadConfigEnv(), ...process.env };
    if (!env.DATABASE_URL) return 'skip: no DATABASE_URL';
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
    try {
      const user = await pool.query('select id from users where email = $1', [EMAIL]);
      const userId = user.rows[0]?.id;
      if (!userId) return 'skip: user not found';
      await pool.query(
        "delete from documents where user_id = $1 and deleted_at is not null and name = '产品需求文档.pdf'",
        [userId],
      );
      await pool.query(
        "delete from knowledge_bases where user_id = $1 and name = '客服话术知识库'",
        [userId],
      );
      await pool.query(
        "delete from chat_sessions where user_id = $1 and title = '电力交易规则问答'",
        [userId],
      );
      const deletedKb = await pool.query(
        "insert into knowledge_bases (user_id, name, status, deleted_at) values ($1, '客服话术知识库', 'deleted', now() - interval '3 days') returning id",
        [userId],
      );
      let activeKb = await pool.query(
        "select id from knowledge_bases where user_id = $1 and status = 'active' and deleted_at is null order by created_at limit 1",
        [userId],
      );
      if (!activeKb.rows[0]) {
        activeKb = await pool.query(
          "insert into knowledge_bases (user_id, name, status) values ($1, 'QA 截图知识库', 'active') returning id",
          [userId],
        );
      }
      await pool.query(
        "insert into documents (user_id, kb_id, name, format, mime_type, source, status, deleted_at) values ($1, $2, '产品需求文档.pdf', 'pdf', 'application/pdf', 'upload', 'indexed', now() - interval '2 days')",
        [userId, activeKb.rows[0].id],
      );
      await pool.query(
        "insert into chat_sessions (user_id, title, status, deleted_at) values ($1, '电力交易规则问答', 'active', now() - interval '1 day')",
        [userId],
      );
      return `seeded (kb=${deletedKb.rows[0]?.id ? 'ok' : 'no'})`;
    } finally {
      await pool.end();
    }
  } catch (error) {
    return `warn: ${error instanceof Error ? error.message : String(error)}`;
  }
}

const seedStatus = await seedTrashFixtures();

const api = await request.newContext({ baseURL: ORIGIN });
const login = await api.post('/api/v1/auth/login/password', {
  data: { email: EMAIL, password: PASSWORD },
  headers: { origin: ORIGIN },
});
if (!login.ok()) {
  console.error(`登录失败：HTTP ${login.status()} ${await login.text()}`);
  process.exit(1);
}
const statePath = path.join(OUT, 'state.json');
await api.storageState({ path: statePath });
const normalizeSettings = await api.patch('/api/v1/settings/general', {
  data: {
    theme: 'system',
    font_size: 14,
    send_mode: 'enter',
    language: 'zh-CN',
    timezone: 'Asia/Shanghai',
  },
  headers: { origin: ORIGIN },
});
if (!normalizeSettings.ok()) {
  console.error(`设置归一失败：HTTP ${normalizeSettings.status()}`);
  process.exit(1);
}

const browser = await chromium.launch({ executablePath: CHROMIUM, headless: true });
const pageErrors = [];
const overflow = [];
const pairs = [];

async function settleDataPage(page) {
  await page.waitForSelector('.rb-settings-v7 .trash-list, .rb-settings-v7 .deleted-state', {
    timeout: 15_000,
  });
}

async function capture(kind, pageDef, vp, theme) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    colorScheme: theme,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    deviceScaleFactor: 1,
    ...(kind === 'after' ? { storageState: statePath } : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on('pageerror', (err) =>
    pageErrors.push(`${kind}:${pageDef.key}:${vp.key}:${theme}: ${err.message}`),
  );
  if (kind === 'prototype') {
    await page.addInitScript(() => {
      try {
        window.localStorage.clear();
      } catch {
        /* ignore */
      }
    });
    await page.goto(`${PROTOTYPE}${pageDef.hash}`, { waitUntil: 'load' });
    await page.waitForSelector('#rbSettingsV7 .settings-shell', { timeout: 15_000 });
  } else {
    await page.goto(`${ORIGIN}${pageDef.app}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.rb-settings-v7 .settings-shell', { timeout: 15_000 });
    if (pageDef.key === 'data') await settleDataPage(page);
  }
  await page.evaluate(() => document.fonts?.ready);
  await waitForUiReady(page, { requireIdle: true });
  // Theme is applied by AppShell after hydration; wait for the root attribute before measuring/screenshotting.
  await page.waitForFunction(
    (expected) => document.documentElement.dataset.theme === expected,
    theme,
    { timeout: 60_000 },
  );
  if (kind === 'after') {
    // The dev preview injects Next's dev-tools badge into the viewport; hide it so it does not pollute visual diffs.
    await page.addStyleTag({
      content:
        'nextjs-portal, [data-nextjs-toast], [data-nextjs-dev-tools-button] { display: none !important; }',
    });
  }
  const info = await page.evaluate((isProto) => {
    const root = document.documentElement;
    const main = document.querySelector(
      isProto ? '#rbSettingsMain' : '.rb-settings-v7 .settings-main',
    );
    const shell = document.querySelector(
      isProto ? '#rbSettingsV7 .settings-shell' : '.rb-settings-v7 .settings-shell',
    );
    const shellRect = shell ? shell.getBoundingClientRect() : null;
    return {
      scrollWidth: root.scrollWidth,
      innerWidth: window.innerWidth,
      theme: root.dataset.theme ?? null,
      mainOverflowX: main ? main.scrollWidth - main.clientWidth : 0,
      shell: shellRect
        ? {
            x: Math.round(shellRect.x),
            y: Math.round(shellRect.y),
            w: Math.round(shellRect.width),
            h: Math.round(shellRect.height),
          }
        : null,
    };
  }, kind === 'prototype');
  if (info.scrollWidth > info.innerWidth + 1 || info.mainOverflowX > 1) {
    overflow.push(
      `${kind}:${pageDef.key}:${vp.key}:${theme}: scroll=${info.scrollWidth}/${info.innerWidth} mainX=${info.mainOverflowX}`,
    );
  }
  const file = path.join(OUT, kind, `${pageDef.key}_${vp.key}_${theme}.png`);
  await screenshotWhenReady(page, file, { requireIdle: false, screenshot: { fullPage: false } });
  await context.close();
  return { file, info };
}

function grade(changedPct) {
  if (changedPct > 1.5) return 'P0';
  if (changedPct > 0.35) return 'P1';
  if (changedPct > 0.08) return 'P2';
  return 'PASS';
}

for (const pageDef of PAGES) {
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      const themeRes = await api.patch('/api/v1/settings/general', {
        data: { theme },
        headers: { origin: ORIGIN },
      });
      if (!themeRes.ok()) throw new Error(`theme patch failed: ${themeRes.status()}`);
      const proto = await capture('prototype', pageDef, vp, theme);
      const after = await capture('after', pageDef, vp, theme);
      const a = PNG.sync.read(await sharp(proto.file).png().toBuffer());
      const b = PNG.sync.read(await sharp(after.file).png().toBuffer());
      const width = Math.min(a.width, b.width);
      const height = Math.min(a.height, b.height);
      const sizeMismatch = a.width !== b.width || a.height !== b.height;
      const diff = new PNG({ width, height });
      const changed = pixelmatch(a.data, b.data, diff.data, width, height, {
        threshold: 0.12,
        includeAA: false,
      });
      const total = width * height;
      const pct = Number(((changed / total) * 100).toFixed(3));
      writeFileSync(
        path.join(OUT, 'diff', `${pageDef.key}_${vp.key}_${theme}.png`),
        PNG.sync.write(diff),
      );
      pairs.push({
        page: pageDef.key,
        viewport: vp.key,
        size: `${vp.width}x${vp.height}`,
        theme,
        changedPixels: changed,
        changedPct: pct,
        sizeMismatch,
        grade: grade(pct),
        protoTheme: proto.info.theme,
        appTheme: after.info.theme,
        protoShell: proto.info.shell,
        appShell: after.info.shell,
      });
    }
  }
}

await browser.close();
await api.dispose();

const report = {
  generatedAt: new Date().toISOString(),
  origin: ORIGIN,
  prototype: 'docs/prototype/ragbase_personal.html',
  seedStatus,
  pageErrors,
  overflow,
  pairs,
};
writeFileSync(path.join(OUT, 'diff_report.json'), JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    {
      seedStatus,
      pageErrors: pageErrors.length,
      overflow: overflow.length,
      worst: [...pairs].sort((x, y) => y.changedPct - x.changedPct).slice(0, 10),
    },
    null,
    2,
  ),
);

const blocking = pairs.filter((pair) => pair.grade === 'P0' || pair.grade === 'P1');
if (blocking.length > 0 || pageErrors.length > 0 || overflow.length > 0) {
  console.error(
    `[b29b-qa] 未通过：P0/P1=${blocking.length} pageErrors=${pageErrors.length} overflow=${overflow.length}`,
  );
  process.exit(1);
}
console.log('[b29b-qa] 通过：P0/P1=0，无 pageerror，无横向溢出');
