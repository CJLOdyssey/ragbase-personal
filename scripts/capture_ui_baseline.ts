/**
 * 视觉回归基线采集（实现站点 · L2 页面锚层）。
 *
 * 口径见 docs/engineering/visual_testing_strategy.md：
 *  - 基线只收「当前实现」：脚本对本机实现站（默认 http://127.0.0.1:3121）采真实登录态截图；
 *  - 一态一条：状态清单在 tests/fixtures/ui/screens.json，交互触发在 scripts/visual_states.mjs；
 *  - 清单：10 屏 × 3 视口（默认态）+ 20 状态 × 2 视口（桌面 / 手机）= 70 张；
 *  - 指纹绑定实现（src 内容哈希 + package-lock + 构建产物 + 渲染相关配置）；
 *  - 每张图记录 status：变更后的图回落 pending，未变且此前 signed 的保留 signed；
 *  - 签署由 scripts/signoff_ui_baseline.mjs 在用户拍板后写入 signoff。
 *
 * 用法：
 *   npm run visual:sync                 # 采集全部 70 张并更新 manifest
 *   npm run visual:sync -- --only home  # 只重采某一条
 *   npm run visual:sync -- --out output/ui_acceptance/current
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { computeImplementationFingerprint } from './visual_fingerprint.mjs';
import { triggers as visualTriggers } from './visual_states.mjs';

type TriggerFn = (ctx: { page: Page; baseUrl: string }) => Promise<void>;

interface ViewportSpec {
  width: number;
  height: number;
  label?: string;
}

interface ScreenEntry {
  id: string;
  kind: 'screen' | 'state';
  route: string;
  trigger: string;
  notes?: string;
}

interface ScreensConfig {
  schemaVersion: number;
  viewports: Record<string, ViewportSpec>;
  screenViewports: string[];
  stateViewports: string[];
  screens: ScreenEntry[];
  states: ScreenEntry[];
}

interface CapturedShot {
  id: string;
  kind: 'screen' | 'state';
  route: string;
  trigger: string;
  viewport: string;
  width: number;
  height: number;
  file: string;
  sha256: string;
  bytes: number;
  status: 'signed' | 'pending';
  notes?: string;
}

interface CaptureError {
  id: string;
  viewport: string;
  error: string;
}

interface CliOptions {
  outDir: string;
  only: string | null;
  baseUrl: string;
}

const SCREENS_PATH = resolve(process.cwd(), 'tests/fixtures/ui/screens.json');
const DEFAULT_OUT_DIR = resolve(process.cwd(), 'output/ui_acceptance/baseline');
const DEFAULT_BASE_URL = process.env.VISUAL_BASE_URL ?? 'http://127.0.0.1:3121';
const VISUAL_EMAIL = process.env.VISUAL_EMAIL ?? 'visual.baseline@example.test';
const VISUAL_PASSWORD = process.env.VISUAL_PASSWORD ?? 'Visual-Baseline-Pass-2026';
const LOGIN_TIMEOUT_MS = 30_000;

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function parseArgs(argv: string[]): CliOptions {
  let outDir = DEFAULT_OUT_DIR;
  let only: string | null = null;
  let baseUrl = DEFAULT_BASE_URL;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out' && argv[index + 1]) {
      outDir = resolve(process.cwd(), argv[++index]!);
    } else if (arg === '--only' && argv[index + 1]) {
      only = argv[++index]!;
    } else if (arg === '--base-url' && argv[index + 1]) {
      baseUrl = argv[++index]!;
    }
  }
  return { outDir, only, baseUrl };
}

function ensurePlaywrightBrowserPath(): void {
  const localCache = join(process.env.HOME ?? '', '.cache/ms-playwright');
  if (existsSync(localCache)) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = localCache;
  }
}

function loadScreens(): ScreensConfig {
  const config = JSON.parse(readFileSync(SCREENS_PATH, 'utf8')) as ScreensConfig;
  if (config.schemaVersion !== 2) {
    throw new Error(`screens.json schemaVersion 应为 2，实际 ${String(config.schemaVersion)}`);
  }
  return config;
}

function expandEntries(config: ScreensConfig): Array<ScreenEntry & { viewports: string[] }> {
  const screens = config.screens.map((entry) => ({
    ...entry,
    kind: 'screen' as const,
    viewports: config.screenViewports,
  }));
  const states = config.states.map((entry) => ({
    ...entry,
    kind: 'state' as const,
    viewports: config.stateViewports,
  }));
  return [...screens, ...states];
}

function expectedShotKeys(config: ScreensConfig): string[] {
  return expandEntries(config).flatMap((entry) =>
    entry.viewports.map((viewport) => `${entry.id}__${viewport}`),
  );
}

async function loginAndGetStorageState(browser: Browser, baseUrl: string): Promise<string> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.locator('#loginEmail').fill(VISUAL_EMAIL);
    await page.locator('#loginPassword').fill(VISUAL_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
      timeout: LOGIN_TIMEOUT_MS,
    });
    await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    const state = await context.storageState();
    return JSON.stringify(state);
  } finally {
    await context.close();
  }
}

function runGit(args: string[]): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

async function main(): Promise<void> {
  ensurePlaywrightBrowserPath();
  const { chromium } = await import('@playwright/test');
  const options = parseArgs(process.argv.slice(2));
  const config = loadScreens();
  const entries = expandEntries(config);

  const selected = options.only
    ? entries.filter((entry) => entry.id === options.only || entry.id === `screen_${options.only}`)
    : entries;
  if (selected.length === 0) {
    process.stderr.write(`未找到匹配的页面/状态: ${options.only ?? '(empty)'}\n`);
    process.exitCode = 1;
    return;
  }

  const triggerMap = visualTriggers as Record<string, TriggerFn>;
  for (const entry of selected) {
    if (!triggerMap[entry.trigger]) {
      throw new Error(`screens.json 里的 trigger "${entry.trigger}" 未在 visual_states.mjs 注册`);
    }
  }

  const manifestPath = join(options.outDir, 'manifest.json');
  const existingManifest =
    existsSync(manifestPath) && options.outDir === DEFAULT_OUT_DIR
      ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>)
      : null;

  // 实现指纹：采集前先算一次；所有截图绑定到同一个指纹。
  const implementation = computeImplementationFingerprint();
  const screensSha256 = sha256(readFileSync(SCREENS_PATH));

  mkdirSync(options.outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const browserVersion = browser.version();
  const startedAt = new Date().toISOString();
  const shots: CapturedShot[] = [];
  const errors: CaptureError[] = [];

  try {
    const storageState = await loginAndGetStorageState(browser, options.baseUrl);

    for (const entry of selected) {
      for (const viewportId of entry.viewports) {
        const viewport = config.viewports[viewportId];
        if (!viewport) {
          throw new Error(`screens.json 未定义视口: ${viewportId}`);
        }
        const fileRel = `${entry.id}/${viewportId}.png`;
        const fileAbs = join(options.outDir, fileRel);
        mkdirSync(join(options.outDir, entry.id), { recursive: true });

        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 1,
          reducedMotion: 'reduce',
          colorScheme: 'light',
          locale: 'zh-CN',
          timezoneId: 'Asia/Shanghai',
          storageState: JSON.parse(storageState) as BrowserContextOptions['storageState'],
        });
        const page = await context.newPage();
        const runtimeErrors: string[] = [];
        page.on('pageerror', (error) => runtimeErrors.push(error.message));
        try {
          await page.goto(`${options.baseUrl}${entry.route}`, {
            waitUntil: 'load',
            timeout: 60_000,
          });
          await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
          await page.addStyleTag({
            content:
              '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}',
          });
          await triggerMap[entry.trigger]!({ page, baseUrl: options.baseUrl });
          await page.waitForTimeout(180);
          const buffer = await page.screenshot({
            type: 'png',
            fullPage: false,
            animations: 'disabled',
          });
          writeFileSync(fileAbs, buffer);

          const existingShot = existingManifest
            ? (existingManifest['shots'] as CapturedShot[] | undefined)?.find(
                (shot) => shot.id === entry.id && shot.viewport === viewportId,
              )
            : undefined;
          const unchanged =
            existingShot?.status === 'signed' &&
            existingShot.sha256 === sha256(buffer) &&
            existingShot.bytes === buffer.length;
          shots.push({
            id: entry.id,
            kind: entry.kind,
            route: entry.route,
            trigger: entry.trigger,
            viewport: viewportId,
            width: viewport.width,
            height: viewport.height,
            file: fileRel,
            sha256: sha256(buffer),
            bytes: buffer.length,
            status: unchanged ? 'signed' : 'pending',
            ...(entry.notes ? { notes: entry.notes } : {}),
          });
          if (runtimeErrors.length > 0) {
            process.stderr.write(
              `PAGEERROR ${entry.id} ${viewportId}: ${runtimeErrors.join('; ')}\n`,
            );
            errors.push({
              id: entry.id,
              viewport: viewportId,
              error: `pageerror: ${runtimeErrors.join('; ')}`,
            });
          }
        } catch (error) {
          errors.push({
            id: entry.id,
            viewport: viewportId,
            error: error instanceof Error ? error.message : String(error),
          });
          process.stderr.write(
            `FAILED ${entry.id} ${viewportId}: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        } finally {
          await context.close();
        }
      }
      process.stdout.write(`captured: ${entry.id}\n`);
    }
  } finally {
    await browser.close();
  }

  // --only 时与既有 manifest 合并（其余条目保留原记录）。
  let finalShots = shots;
  if (options.only && existingManifest) {
    const merged = new Map<string, CapturedShot>();
    for (const shot of (existingManifest['shots'] as CapturedShot[] | undefined) ?? []) {
      merged.set(`${shot.id}__${shot.viewport}`, shot);
    }
    for (const shot of shots) {
      merged.set(`${shot.id}__${shot.viewport}`, shot);
    }
    finalShots = [...merged.values()];
  }

  const allExpected = expectedShotKeys(config);
  const capturedKeys = new Set(finalShots.map((shot) => `${shot.id}__${shot.viewport}`));
  const missingShots = allExpected.filter((key) => !capturedKeys.has(key));
  const allSigned = finalShots.length > 0 && finalShots.every((shot) => shot.status === 'signed');

  // 指纹变化 → 旧签署失效；任一张图回落 pending → 整体需要重新签署。
  const existingFingerprint = (
    existingManifest?.['implementation'] as { fingerprint?: string } | undefined
  )?.fingerprint;
  const existingSignoff = existingManifest?.['signoff'] as
    Record<string, unknown> | null | undefined;
  const signoff =
    allSigned && existingSignoff && existingFingerprint === implementation.fingerprint
      ? existingSignoff
      : null;

  const manifest: Record<string, unknown> = {
    schemaVersion: 2,
    generatedAt: startedAt,
    // 用户拍板签署：由 scripts/signoff_ui_baseline.mjs 在看过截图后写入；null = 未经拍板。
    signoff,
    screens: {
      path: 'tests/fixtures/ui/screens.json',
      sha256: screensSha256,
      screenCount: config.screens.length,
      stateCount: config.states.length,
      screenViewports: config.screenViewports,
      stateViewports: config.stateViewports,
    },
    implementation: {
      ...implementation,
      baseUrl: options.baseUrl,
      capturedWith: { playwright: '1.66.1', chromium: browserVersion },
      repository: {
        branch: runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
        commit: runGit(['rev-parse', 'HEAD']),
        note: '实现指纹绑定 src 内容 + package-lock + 构建产物 + 渲染相关配置；未提交改动中只有被指纹覆盖的文件才会反映。',
      },
    },
    outputLayout: '<entry-id>/<viewport-id>.png',
    expectedShotCount: allExpected.length,
    capturedShotCount: finalShots.length,
    missingShots,
    errors,
    shots: finalShots,
  };

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (errors.length > 0 || missingShots.length > 0) {
    process.stderr.write(
      `基线采集未完成：errors=${errors.length} missingShots=${missingShots.length}\n`,
    );
    process.exitCode = 1;
    return;
  }
  const pendingCount = finalShots.filter((shot) => shot.status !== 'signed').length;
  process.stdout.write(
    `UI baseline captured: entries=${selected.length} shots=${finalShots.length}/${allExpected.length} pending=${pendingCount} fingerprint=${implementation.fingerprint.slice(0, 12)} out=${options.outDir}\n`,
  );
}

void main();
