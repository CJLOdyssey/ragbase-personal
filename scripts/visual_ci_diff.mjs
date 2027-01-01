#!/usr/bin/env node
/**
 * 视觉回归 CI 门禁（B-3）：同机 base-vs-head 差分，不直比入库 golden。
 *
 * 步骤：
 *  1) 结构校验（screens.json / 触发注册表）；
 *  2) 取 base 提交（VISUAL_BASE_REF，缺省 HEAD~1），做「变更驱动」判定：
 *     改动未触达视觉相关路径（src 页面/组件/样式/标题令牌/锚层夹具/采集脚本）→ 跳过差分；
 *  3) 同机差分：base 提交用 git worktree 检出并在同一 runner 构建、起服务、灌种子、采 70 张；
 *     head 同样采一遍；两套图逐张比较（pixelmatch，threshold 0.2，页级差异像素比 ≤ 0.1% 为通过）；
 *  4) 任一张超阈值 → 失败，输出差异图与报告到 output/ui_acceptance/diff/。
 *
 * 说明：CI runner 上没有用户签署过的本地基线（output/ 不入库），因此 CI 只校验
 * 「基线完整性」口径里的结构部分 + 本轮相对 base 是否产生非预期视觉变化；
 * 本地签署与完整性校验由 npm run test:visual 承担。
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { computeImplementationFingerprint } from './visual_fingerprint.mjs';

const ROOT = process.cwd();
const PORT = 3121;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const WORKTREE = resolve(ROOT, 'tmp/visual_ci/base');
const OUT_BASE = resolve(ROOT, 'tmp/visual_ci/shots_base');
const OUT_HEAD = resolve(ROOT, 'tmp/visual_ci/shots_head');
const REPORT_DIR = resolve(ROOT, 'output/ui_acceptance/diff');
const PIXEL_THRESHOLD = 0.2;
const MAX_DIFF_PIXEL_RATIO = 0.001;

// 变更驱动路径：命中任一即认为需要跑同机差分。
const VISUAL_SURFACE_PATTERNS = [
  /^src\/app\//,
  /^src\/components\//,
  /^src\/lib\/ui\//,
  /^src\/app\/globals\.css$/,
  /^public\//,
  /^docs\/ui\/design_tokens\.json$/,
  /^tests\/fixtures\/ui\/screens\.json$/,
  /^scripts\/capture_ui_baseline\.ts$/,
  /^scripts\/visual_states\.mjs$/,
  /^scripts\/visual_fingerprint\.mjs$/,
  /^scripts\/seed_visual_baseline\.ts$/,
  /^scripts\/visual_ci_diff\.mjs$/,
];

function loadEnvFile() {
  const envPath = resolve(ROOT, 'config/.env.local');
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

function baseEnv(extra = {}) {
  return {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: '1',
    PUBLIC_BASE_URL: BASE_URL,
    // 与浏览器上下文时区保持一致，避免服务端 UTC 渲染与 Asia/Shanghai 客户端文本不一致
    // 触发 React hydration pageerror（截图仍出图但采集判失败）。
    TZ: 'Asia/Shanghai',
    ...extra,
  };
}

function exec(cmd, args, { cwd = ROOT, env = baseEnv(), allowFail = false } = {}) {
  try {
    const out = execFileSync(cmd, args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    return out.trim();
  } catch (error) {
    if (allowFail) {
      return '';
    }
    const stderr = error?.stderr?.toString?.() ?? '';
    const stdout = error?.stdout?.toString?.() ?? '';
    process.stderr.write(`命令失败: ${cmd} ${args.join(' ')}\n${stdout}\n${stderr}\n`);
    throw error;
  }
}

function isVisualSurface(file) {
  return VISUAL_SURFACE_PATTERNS.some((pattern) => pattern.test(file));
}

function resolveBaseRef() {
  const raw = (process.env.VISUAL_BASE_REF ?? '').trim();
  if (!raw || /^0+$/.test(raw)) {
    return null;
  }
  const sha = exec('git', ['rev-parse', '--verify', '--quiet', `${raw}^{commit}`], {
    allowFail: true,
  });
  return sha || null;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * 仓库侧签署摘要与当前 HEAD 实现一致 → 本轮推送的就是用户已拍板签署的基线，
 * 不需要再跑同机 base-vs-head 差分（CI 也拿不到云主机本地的 PNG 基线）。
 */
function checkSignedBaselineMatchesHead() {
  const fixturePath = resolve(ROOT, 'tests/fixtures/ui/visual_signoff.json');
  if (!existsSync(fixturePath)) {
    return { matched: false, reason: '仓库无已签署基线摘要' };
  }
  let fixture;
  try {
    fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  } catch {
    return { matched: false, reason: 'visual_signoff.json 不是合法 JSON' };
  }
  if (fixture.schemaVersion !== 2) {
    return { matched: false, reason: 'visual_signoff.json schemaVersion 不符' };
  }
  const screensPath = resolve(ROOT, 'tests/fixtures/ui/screens.json');
  const config = JSON.parse(readFileSync(screensPath, 'utf8'));
  const expected =
    (config.screens?.length ?? 0) * (config.screenViewports?.length ?? 0) +
    (config.states?.length ?? 0) * (config.stateViewports?.length ?? 0);
  if (fixture.screensSha256 !== sha256File(screensPath)) {
    return { matched: false, reason: 'screens.json 与签署版本不一致' };
  }
  if (fixture.shotCount !== expected || fixture.expectedShotCount !== expected) {
    return { matched: false, reason: '签署张数与清单推导不一致' };
  }
  const fingerprint = computeImplementationFingerprint(ROOT);
  if (fixture.fingerprint !== fingerprint.fingerprint) {
    return {
      matched: false,
      reason: `实现指纹已变化（签署 ${String(fixture.fingerprint).slice(0, 12)} ≠ HEAD ${fingerprint.fingerprint.slice(0, 12)}）`,
    };
  }
  return { matched: true, fixture };
}

async function waitForServer(url, timeoutMs = 90_000) {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      if (response.status < 500) {
        return;
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`服务未在 ${timeoutMs}ms 内就绪: ${url} (${lastError})`);
}

async function withServer(cwd, label, fn) {
  const logPath = resolve(ROOT, `tmp/visual_ci/server_${label}.log`);
  mkdirSync(resolve(ROOT, 'tmp/visual_ci'), { recursive: true });
  const nextBin = join(cwd, 'node_modules/.bin/next');
  const spawnCommand = existsSync(nextBin) ? nextBin : 'npx';
  const spawnArgs = existsSync(nextBin)
    ? ['start', '-p', String(PORT)]
    : ['next', 'start', '-p', String(PORT)];
  const child = spawn(spawnCommand, spawnArgs, {
    cwd,
    env: baseEnv(),
    shell: false,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });
  try {
    await waitForServer(`${BASE_URL}/login`);
    return await fn();
  } finally {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
    await new Promise((r) => setTimeout(r, 800));
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
    writeFileSync(logPath, logs);
  }
}

function seedDatabase(env) {
  exec('npm', ['run', 'visual:seed'], { cwd: ROOT, env });
}

function capture(label, outDir, env) {
  rmSync(outDir, { recursive: true, force: true });
  exec('npx', ['tsx', 'scripts/capture_ui_baseline.ts', '--out', outDir, '--base-url', BASE_URL], {
    cwd: ROOT,
    env,
  });
  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'));
  if ((manifest.errors ?? []).length > 0 || (manifest.missingShots ?? []).length > 0) {
    throw new Error(
      `${label} 采集有错误: errors=${manifest.errors?.length ?? 0} missing=${manifest.missingShots?.length ?? 0}`,
    );
  }
  return manifest;
}

function compareManifests(baseManifest, headManifest) {
  mkdirSync(REPORT_DIR, { recursive: true });
  const baseShots = new Map((baseManifest.shots ?? []).map((shot) => [shot.file, shot]));
  const failures = [];
  const passed = [];
  for (const shot of headManifest.shots ?? []) {
    const baseShot = baseShots.get(shot.file);
    const basePath = join(OUT_BASE, shot.file);
    const headPath = join(OUT_HEAD, shot.file);
    if (!baseShot || !existsSync(basePath)) {
      failures.push({ file: shot.file, reason: 'base 缺少同名截图（新增态或采集失败）' });
      continue;
    }
    if (!existsSync(headPath)) {
      failures.push({ file: shot.file, reason: 'head 截图缺失' });
      continue;
    }
    const basePng = PNG.sync.read(readFileSync(basePath));
    const headPng = PNG.sync.read(readFileSync(headPath));
    if (basePng.width !== headPng.width || basePng.height !== headPng.height) {
      failures.push({
        file: shot.file,
        reason: `尺寸不一致 base=${basePng.width}x${basePng.height} head=${headPng.width}x${headPng.height}`,
      });
      continue;
    }
    const diffPng = new PNG({ width: basePng.width, height: basePng.height });
    const diffPixels = pixelmatch(
      basePng.data,
      headPng.data,
      diffPng.data,
      basePng.width,
      basePng.height,
      { threshold: PIXEL_THRESHOLD },
    );
    const totalPixels = basePng.width * basePng.height;
    const ratio = diffPixels / totalPixels;
    if (ratio > MAX_DIFF_PIXEL_RATIO) {
      const diffFile = shot.file.replaceAll('/', '__');
      writeFileSync(join(REPORT_DIR, diffFile), PNG.sync.write(diffPng));
      failures.push({
        file: shot.file,
        reason: `像素差异 ${(ratio * 100).toFixed(3)}% (${diffPixels}px) > ${(MAX_DIFF_PIXEL_RATIO * 100).toFixed(1)}%`,
        diffPixels,
        ratio,
        diffImage: relative(ROOT, join(REPORT_DIR, diffFile)),
      });
    } else {
      passed.push({ file: shot.file, diffPixels, ratio });
    }
  }
  return { passed, failures };
}

async function main() {
  loadEnvFile();
  const started = Date.now();
  process.stdout.write('visual:ci — 结构校验\n');
  exec('npm', ['run', 'test:visual:structure']);

  const signed = checkSignedBaselineMatchesHead();
  if (signed.matched) {
    process.stdout.write(
      `visual:ci — HEAD 与已签署基线一致（${signed.fixture.shotCount} 张，by ${signed.fixture.by}，指纹 ${String(signed.fixture.fingerprint).slice(0, 12)}），跳过同机差分\n`,
    );
    return;
  }
  process.stdout.write(`visual:ci — ${signed.reason}，进入同机 base-vs-head 差分\n`);

  const head = exec('git', ['rev-parse', 'HEAD']);
  const base =
    resolveBaseRef() ??
    exec('git', ['rev-parse', '--verify', '--quiet', 'HEAD~1'], {
      allowFail: true,
    });
  if (!base || base === head) {
    process.stdout.write('visual:ci — 无可比对 base 提交，跳过同机差分（结构校验已通过）\n');
    return;
  }
  let isAncestor = true;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', base, head], { stdio: 'ignore' });
  } catch {
    isAncestor = false;
  }
  if (!isAncestor) {
    process.stdout.write('visual:ci — base 不是 head 的祖先（如首次推送），跳过同机差分\n');
    return;
  }

  const changed = exec('git', ['diff', '--name-only', base, head])
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const visualChanged = changed.filter(isVisualSurface);
  if (visualChanged.length === 0 && process.env.VISUAL_FORCE !== '1') {
    process.stdout.write(
      `visual:ci — 改动未触及视觉相关路径（${changed.length} 个文件），跳过同机差分\n`,
    );
    return;
  }
  process.stdout.write(
    `visual:ci — base=${base.slice(0, 10)} head=${head.slice(0, 10)} 视觉相关改动 ${visualChanged.length} 个:\n  ${visualChanged.slice(0, 12).join('\n  ')}\n`,
  );

  const anchor = process.env.VISUAL_SEED_ANCHOR;
  const env = baseEnv({
    VISUAL_BASE_REF: base,
    ...(anchor ? { VISUAL_SEED_ANCHOR: anchor } : {}),
  });
  if (!anchor) {
    const hour = 3_600_000;
    env.VISUAL_SEED_ANCHOR = new Date(
      Math.floor(Date.now() / hour) * hour - 3 * hour,
    ).toISOString();
  }

  // 准备 base worktree（复用 head 的 node_modules；lock 变更才 npm ci）。
  rmSync(WORKTREE, { recursive: true, force: true });
  exec('git', ['worktree', 'prune']);
  exec('git', ['worktree', 'add', '--detach', WORKTREE, base]);
  try {
    const lockChanged = changed.includes('package-lock.json');
    if (lockChanged) {
      exec('npm', ['ci', '--no-audit', '--no-fund'], { cwd: WORKTREE, env });
    } else {
      // Turbopack 以最近 lockfile 所在目录为 workspace root，拒绝解析指向 root 外的
      // node_modules 软链；用硬链接复制目录树，既留在 worktree root 内又几乎不占额外构建时间。
      exec('cp', ['-al', resolve(ROOT, 'node_modules'), join(WORKTREE, 'node_modules')], { env });
    }
    if (existsSync(resolve(ROOT, 'config/.env.local'))) {
      cpSync(resolve(ROOT, 'config/.env.local'), join(WORKTREE, 'config/.env.local'));
    }
    // 统一用 head 的种子脚本，保证两次采集的数据表达一致。
    seedDatabase(env);
    writeFileSync(resolve(ROOT, 'tmp/visual_ci/.keep'), '');
    process.stdout.write('visual:ci — 构建 base...\n');
    exec('npm', ['run', 'build'], { cwd: WORKTREE, env });
    process.stdout.write('visual:ci — 采集 base...\n');
    const baseManifest = await withServer(WORKTREE, 'base', async () =>
      capture('base', OUT_BASE, env),
    );

    process.stdout.write('visual:ci — 构建 head...\n');
    exec('npm', ['run', 'build'], { cwd: ROOT, env });
    seedDatabase(env);
    process.stdout.write('visual:ci — 采集 head...\n');
    const headManifest = await withServer(ROOT, 'head', async () => capture('head', OUT_HEAD, env));

    const { passed, failures } = compareManifests(baseManifest, headManifest);
    const report = {
      generatedAt: new Date().toISOString(),
      base,
      head,
      visualChanged,
      seedAnchor: env.VISUAL_SEED_ANCHOR,
      thresholds: { pixelThreshold: PIXEL_THRESHOLD, maxDiffPixelRatio: MAX_DIFF_PIXEL_RATIO },
      shotCount: (headManifest.shots ?? []).length,
      passedCount: passed.length,
      failedCount: failures.length,
      failures,
      durationSeconds: Math.round((Date.now() - started) / 1000),
    };
    writeFileSync(join(REPORT_DIR, 'ci_report.json'), `${JSON.stringify(report, null, 2)}\n`);
    if (failures.length > 0) {
      process.stderr.write(
        `visual:ci — 同机差分失败：${failures.length}/${report.shotCount} 张超阈值\n`,
      );
      for (const failure of failures.slice(0, 20)) {
        process.stderr.write(`- ${failure.file}: ${failure.reason}\n`);
      }
      process.exitCode = 1;
      return;
    }
    process.stdout.write(
      `visual:ci — 同机差分通过：${passed.length}/${report.shotCount} 张在阈值内（${report.durationSeconds}s）\n`,
    );
  } finally {
    try {
      exec('git', ['worktree', 'remove', '--force', WORKTREE]);
    } catch {
      rmSync(WORKTREE, { recursive: true, force: true });
      exec('git', ['worktree', 'prune'], { allowFail: true });
    }
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
