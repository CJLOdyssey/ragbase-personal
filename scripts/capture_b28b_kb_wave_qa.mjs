// B28B / T121 knowledge-base UI QA screenshots.
// Run through scripts/run_wave_qa.mjs after a build; reads WAVE_QA_URL and never starts a server.
// Set WAVE_QA_LABEL=before|after to separate baseline and post-change captures.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, request } from '@playwright/test';
import { screenshotWhenReady, waitForUiReady } from './wait_for_ui_ready.mjs';

const ROOT = process.cwd();
const ORIGIN = process.env.WAVE_QA_URL;
if (!ORIGIN) {
  console.error('缺少 WAVE_QA_URL：请通过 scripts/run_wave_qa.mjs 执行本脚本');
  process.exit(2);
}
const LABEL = process.env.WAVE_QA_LABEL || 'after';
const OUT = path.join(ROOT, 'output/b28b_kb', LABEL);
const EMAIL = process.env.WAVE_QA_EMAIL || 'visual.baseline@example.test';
const PASSWORD = process.env.WAVE_QA_PASSWORD || 'Visual-Baseline-Pass-2026';
const CHROMIUM =
  process.env.BRAND_CHECK_CHROMIUM ||
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const VIEWPORTS = [
  { key: 'desktop_1440x900', width: 1440, height: 900 },
  { key: 'mid_1000x760', width: 1000, height: 760 },
  { key: 'mobile_390x844', width: 390, height: 844 },
];
const THEMES = process.env.WAVE_QA_INCLUDE_DARK === '1' ? ['light', 'dark'] : ['light'];

mkdirSync(OUT, { recursive: true });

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

function loadConfigEnv() {
  try {
    const text = readFileSync(path.join(ROOT, 'config/.env.local'), 'utf8');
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

let createdMissingKbId = '';
let fixturePool = null;
async function ensureMissingFixture() {
  if (process.env.WAVE_QA_MISSING_KB_ID) return '';
  const env = { ...loadConfigEnv(), ...process.env };
  if (!env.DATABASE_URL) return '';
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  fixturePool = pool;
  const user = await pool.query('select id from users where lower(email) = lower($1)', [EMAIL]);
  const userId = user.rows[0]?.id;
  if (!userId) return '';
  const name = 'QA 索引待配置知识库';
  await pool.query(
    "delete from knowledge_bases where user_id = $1 and name = $2 and status = 'active'",
    [userId, name],
  );
  const inserted = await pool.query(
    "insert into knowledge_bases (user_id, name, kb_type, status, embedding_model_id) values ($1, $2, 'dataset', 'active', null) returning id",
    [userId, name],
  );
  createdMissingKbId = inserted.rows[0]?.id || '';
  return createdMissingKbId;
}

const createdMissingKb = await ensureMissingFixture();

let kbId = process.env.WAVE_QA_KB_ID || '';
let missingKbId = process.env.WAVE_QA_MISSING_KB_ID || createdMissingKb || '';
let kbName = '';
if (!kbId || !missingKbId) {
  const listResponse = await api.get('/api/v1/knowledge-bases?page=1&page_size=20');
  if (listResponse.ok()) {
    const body = await listResponse.json();
    const items = Array.isArray(body.items) ? body.items : [];
    const active = items.filter((item) => item.status === 'active');
    const configured = active.find((item) => item.embedding_model_id) || active[0];
    const missing = active.find((item) => !item.embedding_model_id);
    if (!kbId) kbId = configured?.id || '';
    if (!missingKbId) missingKbId = missing?.id || '';
    kbName = configured?.name || '';
  }
}

const browser = await chromium.launch({ executablePath: CHROMIUM, headless: true });
const pageErrors = [];
const overflow = [];
const captured = [];

function stateList() {
  const states = [
    { key: 'kb_list', kind: 'list' },
    { key: 'kb_create_modal', kind: 'create' },
    { key: 'kb_edit_modal', kind: 'edit' },
  ];
  if (kbId) {
    states.push(
      { key: 'kb_detail', kind: 'detail', targetKbId: kbId },
      { key: 'kb_detail_index_menu', kind: 'index_menu', targetKbId: kbId },
      { key: 'kb_detail_text_menu', kind: 'text_menu', targetKbId: kbId },
      { key: 'kb_import', kind: 'import', targetKbId: kbId },
    );
  }
  if (missingKbId) {
    states.push(
      { key: 'kb_detail_missing', kind: 'detail', targetKbId: missingKbId },
      { key: 'kb_import_missing', kind: 'import', targetKbId: missingKbId },
    );
  }
  return states;
}

for (const theme of THEMES) {
  for (const vp of VIEWPORTS) {
    if (theme === 'dark' && vp.key !== 'desktop_1440x900') continue;
    for (const state of stateList()) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        colorScheme: theme,
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        deviceScaleFactor: 1,
        storageState: statePath,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(45_000);
      page.setDefaultNavigationTimeout(60_000);
      page.on('pageerror', (error) =>
        pageErrors.push(`${state.key}:${vp.key}:${theme}: ${error.message}`),
      );
      try {
        if (state.kind === 'list' || state.kind === 'create' || state.kind === 'edit') {
          await page.goto(`${ORIGIN}/knowledge-bases`, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector('.fg-kb-page', { timeout: 30_000 });
          await waitForUiReady(page, { requireIdle: true });
          if (state.kind !== 'list') {
            if (state.kind === 'create') {
              await page.locator('.fg-kb-page .fg-head-actions .fg-btn-primary').first().click();
            } else {
              const cards = page.locator('.fg-kb-card');
              const namedCard = kbName ? cards.filter({ hasText: kbName }).first() : null;
              const card = namedCard && (await namedCard.count()) ? namedCard : cards.first();
              const more = card.locator('.fg-kb-more').first();
              if (await more.count()) {
                await more.click();
                await page.getByRole('menuitem', { name: '编辑信息' }).click();
              }
            }
            await page.waitForSelector('.modal .fg-kb-form', { timeout: 30_000 });
          }
        } else if (
          state.kind === 'detail' ||
          state.kind === 'index_menu' ||
          state.kind === 'text_menu'
        ) {
          await page.goto(`${ORIGIN}/knowledge-bases/${state.targetKbId}`, {
            waitUntil: 'domcontentloaded',
          });
          await page.waitForSelector('.fg-kb-detail .fg-kb-right .fg-model-select', {
            timeout: 30_000,
          });
          if (state.kind !== 'detail') {
            const selector = state.kind === 'index_menu' ? 0 : 1;
            await page.locator('.fg-kb-right .fg-model-select').nth(selector).click();
            await page.waitForSelector('.fg-pick-list', { timeout: 30_000 });
          }
        } else if (state.kind === 'import') {
          await page.goto(`${ORIGIN}/knowledge-bases/${state.targetKbId}/import`, {
            waitUntil: 'domcontentloaded',
          });
          await page.waitForSelector('.kb-import-page.fgi-page', { timeout: 30_000 });
        }
        await page.evaluate(() => document.fonts?.ready);
        await waitForUiReady(page, { requireIdle: true });
        await page.addStyleTag({
          content:
            'nextjs-portal, [data-nextjs-toast], [data-nextjs-dev-tools-button] { display: none !important; }',
        });
        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          theme: document.documentElement.dataset.theme ?? null,
        }));
        if (metrics.scrollWidth > metrics.innerWidth + 1) {
          overflow.push(
            `${state.key}:${vp.key}:${theme}: scroll=${metrics.scrollWidth}/${metrics.innerWidth}`,
          );
        }
        const file = path.join(OUT, `${state.key}_${vp.key}_${theme}.png`);
        await screenshotWhenReady(page, file, {
          requireIdle: false,
          screenshot: { fullPage: false },
        });
        captured.push({
          state: state.key,
          viewport: vp.key,
          theme,
          file: path.relative(ROOT, file),
        });
      } catch (error) {
        pageErrors.push(
          `${state.key}:${vp.key}:${theme}: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        await context.close();
      }
    }
  }
}

await browser.close();
await api.dispose();
if (createdMissingKbId && fixturePool) {
  await fixturePool
    .query('delete from knowledge_bases where id = $1', [createdMissingKbId])
    .catch(() => {});
}
if (fixturePool) await fixturePool.end().catch(() => {});
console.log(
  JSON.stringify(
    {
      label: LABEL,
      origin: ORIGIN,
      kbId: kbId || null,
      missingKbId: missingKbId || null,
      captured,
      overflow,
      pageErrors,
    },
    null,
    2,
  ),
);
if (pageErrors.length > 0) process.exit(1);
