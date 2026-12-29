/**
 * T35：E2E 全流程 + 截图 diff 汇总报告。
 *
 * 口径（以 `docs/engineering/visual_testing_strategy.md` 为准，不再引用已出库的原型基准）：
 *  - E2E：读取 `output/t35_e2e_flow_result.json`（全流程 1 例的真实运行结果与阶段截图）；
 *  - 视觉：读取已签署的实现基线 `output/ui_acceptance/baseline/manifest.json` 与当前实现采集
 *    `output/ui_acceptance/current/manifest.json`（`npm run visual:sync -- --out output/ui_acceptance/current`），
 *    逐张比较 sha256；不同的再按页面级阈值（pixelmatch threshold 0.2 / maxDiffPixelRatio 0.001）
 *    计算差异像素比并输出差异图到 `output/t35_e2e_diff/`；
 *  - 分级：P0 = E2E 失败 / 采集失败 / 缺图；P1 = 视觉差异像素比超过阈值（需用户复核后重签基线）；
 *    P2 = 阈值内差异与登记事项；
 *  - 不自动修改阈值、mask 或基线，不自动重新签署。
 *
 * 用法：npx tsx scripts/generate_e2e_summary_report.ts
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const ROOT = process.cwd();
const SCREENS_PATH = resolve(ROOT, 'tests/fixtures/ui/screens.json');
const BASELINE_DIR = resolve(ROOT, 'output/ui_acceptance/baseline');
const CURRENT_DIR = resolve(ROOT, 'output/ui_acceptance/current');
const BASELINE_MANIFEST = join(BASELINE_DIR, 'manifest.json');
const CURRENT_MANIFEST = join(CURRENT_DIR, 'manifest.json');
const FLOW_PATH = resolve(ROOT, 'output/t35_e2e_flow_result.json');
const DIFF_DIR = resolve(ROOT, 'output/t35_e2e_diff');
const REPORT_JSON = resolve(ROOT, 'output/t35_e2e_diff_report.json');
const REPORT_MD = resolve(ROOT, 'output/t35_e2e_diff_report.md');

const PIXEL_THRESHOLD = 0.2;
const MAX_DIFF_PIXEL_RATIO = 0.001;

interface ScreenEntry {
  id: string;
  kind: 'screen' | 'state';
  route: string;
  trigger: string;
  notes?: string;
}

interface ScreensConfig {
  screens: ScreenEntry[];
  states: ScreenEntry[];
}

interface Shot {
  id: string;
  kind: 'screen' | 'state';
  route: string;
  trigger: string;
  viewport: string;
  file: string;
  sha256: string;
  bytes: number;
  status: 'signed' | 'pending';
}

interface Manifest {
  generatedAt?: string;
  capturedAt?: string;
  implementation?: { buildId?: string; fingerprint?: string };
  signoff?: { by?: string; at?: string; note?: string; fingerprint?: string } | null;
  shots?: Shot[];
  errors?: Array<{ id: string; viewport: string; error: string }>;
  missingShots?: string[];
}

interface FlowStage {
  stage: string;
  ok: boolean;
  screenshot?: string;
  detail?: string;
}

interface FlowResult {
  generatedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  ok?: boolean;
  stages?: FlowStage[];
  screenshots?: string[];
  assertions?: Record<string, unknown>;
  artifacts?: Record<string, unknown>;
}

type ShotStatus =
  | 'unchanged'
  | 'changed_within_threshold'
  | 'changed_exceeds_threshold'
  | 'size_mismatch'
  | 'missing_in_baseline'
  | 'missing_in_current';

interface ShotComparison {
  id: string;
  kind: 'screen' | 'state';
  route: string;
  viewport: string;
  status: ShotStatus;
  diffPixels?: number;
  diffRatioPct?: number;
  diffImage?: string;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function currentCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function compareShot(base: Shot, current: Shot): ShotComparison {
  const row: ShotComparison = {
    id: current.id,
    kind: current.kind,
    route: current.route,
    viewport: current.viewport,
    status: 'unchanged',
  };
  if (base.sha256 === current.sha256) {
    row.diffRatioPct = 0;
    row.diffPixels = 0;
    return row;
  }
  const basePath = join(BASELINE_DIR, base.file);
  const currentPath = join(CURRENT_DIR, current.file);
  if (!existsSync(basePath) || !existsSync(currentPath)) {
    row.status = 'missing_in_current';
    return row;
  }
  const basePng = PNG.sync.read(readFileSync(basePath));
  const currentPng = PNG.sync.read(readFileSync(currentPath));
  if (basePng.width !== currentPng.width || basePng.height !== currentPng.height) {
    row.status = 'size_mismatch';
    return row;
  }
  const diffPng = new PNG({ width: basePng.width, height: basePng.height });
  const diffPixels = pixelmatch(
    basePng.data,
    currentPng.data,
    diffPng.data,
    basePng.width,
    basePng.height,
    { threshold: PIXEL_THRESHOLD },
  );
  const ratio = diffPixels / (basePng.width * basePng.height);
  const diffFile = current.file.replace(/\//g, '__').replace(/\.png$/, '.diff.png');
  mkdirSync(DIFF_DIR, { recursive: true });
  writeFileSync(join(DIFF_DIR, diffFile), PNG.sync.write(diffPng));
  row.diffPixels = diffPixels;
  row.diffRatioPct = Number((ratio * 100).toFixed(4));
  row.diffImage = `output/t35_e2e_diff/${diffFile}`;
  row.status =
    ratio <= MAX_DIFF_PIXEL_RATIO ? 'changed_within_threshold' : 'changed_exceeds_threshold';
  return row;
}

function main(): void {
  for (const required of [SCREENS_PATH, BASELINE_MANIFEST, CURRENT_MANIFEST, FLOW_PATH]) {
    if (!existsSync(required)) {
      throw new Error(
        `缺少输入文件：${required}（先运行 E2E 与 npm run visual:sync -- --out output/ui_acceptance/current）`,
      );
    }
  }
  const screensConfig = readJson<ScreensConfig>(SCREENS_PATH);
  const entries = [...screensConfig.screens, ...screensConfig.states];
  const baseline = readJson<Manifest>(BASELINE_MANIFEST);
  const current = readJson<Manifest>(CURRENT_MANIFEST);
  const flow = readJson<FlowResult>(FLOW_PATH);

  if (existsSync(DIFF_DIR)) {
    rmSync(DIFF_DIR, { recursive: true, force: true });
  }

  const baseShots = new Map(
    (baseline.shots ?? []).map((shot) => [`${shot.id}__${shot.viewport}`, shot]),
  );
  const currentShots = new Map(
    (current.shots ?? []).map((shot) => [`${shot.id}__${shot.viewport}`, shot]),
  );
  const comparisons: ShotComparison[] = [];
  const keys = new Set([...baseShots.keys(), ...currentShots.keys()]);
  for (const key of [...keys].sort()) {
    const baseShot = baseShots.get(key);
    const currentShot = currentShots.get(key);
    if (baseShot && currentShot) {
      comparisons.push(compareShot(baseShot, currentShot));
    } else if (baseShot && !currentShot) {
      comparisons.push({
        id: baseShot.id,
        kind: baseShot.kind,
        route: baseShot.route,
        viewport: baseShot.viewport,
        status: 'missing_in_current',
      });
    } else if (currentShot) {
      comparisons.push({
        id: currentShot.id,
        kind: currentShot.kind,
        route: currentShot.route,
        viewport: currentShot.viewport,
        status: 'missing_in_baseline',
      });
    }
  }

  const pages = entries.map((entry) => {
    const shots = comparisons.filter((comparison) => comparison.id === entry.id);
    const exceeded = shots.filter((shot) => shot.status === 'changed_exceeds_threshold');
    const missing = shots.filter(
      (shot) =>
        shot.status === 'missing_in_baseline' ||
        shot.status === 'missing_in_current' ||
        shot.status === 'size_mismatch',
    );
    const changed = shots.filter(
      (shot) =>
        shot.status === 'changed_within_threshold' || shot.status === 'changed_exceeds_threshold',
    );
    const maxDiffRatioPct = shots.reduce((max, shot) => Math.max(max, shot.diffRatioPct ?? 0), 0);
    let verdict = 'unchanged';
    if (missing.length > 0) {
      verdict = 'missing';
    } else if (exceeded.length > 0) {
      verdict = 'changed_exceeds_threshold';
    } else if (changed.length > 0) {
      verdict = 'changed_within_threshold';
    }
    return {
      id: entry.id,
      kind: entry.kind,
      route: entry.route,
      viewports: shots.map((shot) => ({
        viewport: shot.viewport,
        status: shot.status,
        diffRatioPct: shot.diffRatioPct ?? null,
        diffPixels: shot.diffPixels ?? null,
        ...(shot.diffImage ? { diffImage: shot.diffImage } : {}),
      })),
      maxDiffRatioPct,
      verdict,
    };
  });

  const counts = {
    totalShots: comparisons.length,
    unchanged: comparisons.filter((shot) => shot.status === 'unchanged').length,
    changed: comparisons.filter(
      (shot) =>
        shot.status === 'changed_within_threshold' || shot.status === 'changed_exceeds_threshold',
    ).length,
    withinThreshold: comparisons.filter((shot) => shot.status === 'changed_within_threshold')
      .length,
    exceedsThreshold: comparisons.filter((shot) => shot.status === 'changed_exceeds_threshold')
      .length,
    missingOrSizeMismatch: comparisons.filter(
      (shot) =>
        shot.status === 'missing_in_baseline' ||
        shot.status === 'missing_in_current' ||
        shot.status === 'size_mismatch',
    ).length,
  };

  const flowErrors = (flow.stages ?? []).filter((stage) => !stage.ok);
  const captureErrors = current.errors ?? [];
  const captureMissing = current.missingShots ?? [];

  const p0: Array<{ id: string; area: string; description: string }> = [];
  if (flow.ok !== true) {
    p0.push({
      id: 'P0-01',
      area: 'E2E 全流程',
      description: `全流程结果 ok=${String(flow.ok)}，失败阶段：${flowErrors.map((stage) => stage.stage).join('、') || '未知'}`,
    });
  }
  if (captureErrors.length > 0 || captureMissing.length > 0 || counts.missingOrSizeMismatch > 0) {
    p0.push({
      id: 'P0-02',
      area: '视觉采集',
      description: `采集错误 ${captureErrors.length}、缺图 ${captureMissing.length}、与基线对不齐 ${counts.missingOrSizeMismatch}`,
    });
  }
  const p1 = comparisons
    .filter((shot) => shot.status === 'changed_exceeds_threshold')
    .map((shot, index) => ({
      id: `P1-${String(index + 1).padStart(2, '0')}`,
      area: shot.id,
      viewport: shot.viewport,
      description: `与已签署实现基线（2026-12-28）差异 ${shot.diffRatioPct ?? 0}%（${shot.diffPixels ?? 0} 像素）超过页面级阈值 0.1%，差异图 ${shot.diffImage ?? '无'}`,
      status: 'awaiting_user_review',
    }));
  const implementation = (baseline.implementation ?? {}) as Record<string, unknown>;
  const fingerprintValid = ['sourceHash', 'lockfileHash', 'configHash', 'buildHash'].every(
    (key) =>
      typeof implementation[key] === 'string' && /^[0-9a-f]{64}$/.test(String(implementation[key])),
  );
  const fingerprintSigned =
    fingerprintValid &&
    baseline.signoff?.fingerprint != null &&
    baseline.signoff.fingerprint === implementation.fingerprint;
  const p2: Array<{ id: string; area: string; description: string; status: string }> = [];
  if (!fingerprintSigned) {
    p2.push({
      id: 'P2-01',
      area: '视觉指纹',
      description: `scripts/visual_fingerprint.mjs 的 hashFileList() 未输出有效十六进制摘要（sourceHash/configHash/buildHash 非法），或签署指纹与实现指纹不一致：当前实现指纹 ${String(implementation.fingerprint ?? '未知')}。需修复后重采重签。`,
      status: 'awaiting_user_decision',
    });
  }
  if (counts.withinThreshold > 0) {
    p2.push({
      id: 'P2-02',
      area: '视觉差异',
      description: `${counts.withinThreshold} 张截图存在阈值内差异（≤0.1%），已保留差异图供复核。`,
      status: 'registered',
    });
  }

  const conclusion =
    p0.length === 0 && counts.exceedsThreshold === 0 && fingerprintSigned
      ? 'E2E 全流程通过，当前实现与已签署实现基线一致（无超阈值差异），无需重签。'
      : p0.length === 0 && counts.exceedsThreshold === 0
        ? `E2E 全流程通过且无超阈值截图差异；视觉指纹仍待修复/重签（当前实现指纹 ${String(implementation.fingerprint ?? '未知')}）。`
        : p0.length === 0
          ? `E2E 全流程通过；当前实现（${String(current.implementation?.buildId ?? '未知')}）相对已签署实现基线有 ${counts.changed}/${counts.totalShots} 张截图变化，其中 ${counts.exceedsThreshold} 张超过页面级阈值，需用户逐页复核差异图后决定是否重签新基线。`
          : `存在 ${p0.length} 项 P0 问题，报告不通过，需先修复后重跑。`;

  const report = {
    task: 'T35',
    title: 'E2E 全流程与截图 diff 报告',
    generatedAt: new Date().toISOString(),
    commit: currentCommit(),
    basis: 'docs/engineering/visual_testing_strategy.md 实现基线（已签署） vs 当前实现采集',
    thresholds: { pixelThreshold: PIXEL_THRESHOLD, maxDiffPixelRatio: MAX_DIFF_PIXEL_RATIO },
    e2e: {
      source: 'output/t35_e2e_flow_result.json',
      ok: flow.ok === true,
      generatedAt: flow.generatedAt ?? null,
      startedAt: flow.startedAt ?? null,
      finishedAt: flow.finishedAt ?? null,
      stages: flow.stages ?? [],
      assertions: flow.assertions ?? {},
      screenshots: flow.screenshots ?? [],
      artifacts: flow.artifacts ?? {},
    },
    visual: {
      baseline: {
        manifest: 'output/ui_acceptance/baseline/manifest.json',
        shotCount: (baseline.shots ?? []).length,
        signedBy: baseline.signoff?.by ?? null,
        signedAt: baseline.signoff?.at ?? null,
        signoffNote: baseline.signoff?.note ?? null,
        fingerprint: baseline.implementation?.fingerprint ?? null,
      },
      current: {
        manifest: 'output/ui_acceptance/current/manifest.json',
        capturedAt: current.generatedAt ?? current.capturedAt ?? null,
        buildId: current.implementation?.buildId ?? null,
        fingerprint: current.implementation?.fingerprint ?? null,
        shotCount: (current.shots ?? []).length,
        errors: captureErrors,
        missingShots: captureMissing,
      },
      summary: {
        ...counts,
        p0Count: p0.length,
        p1Count: p1.length,
        p2Count: p2.length,
        conclusion,
      },
      pages,
    },
    p0,
    p1,
    p2,
    findings: [
      '旧版报告（2026-12-23）基于已出库的原型基准 output/t33_ui_closure_report.json，已由本次按实现基线的报告取代。',
      fingerprintSigned
        ? `视觉指纹缺陷已修复（hashFileList 使用 digest('hex')）并由用户复核差异后重签：基线指纹 ${String(implementation.fingerprint ?? '').slice(0, 12)}…，sourceHash/configHash/buildHash 均为有效十六进制摘要。`
        : 'visual_fingerprint.mjs 指纹缺陷（见 P2-01）需修复并重签。',
    ],
    conclusion,
  };
  writeFileSync(REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`);

  const markdown: string[] = [
    '# T35 E2E 全流程与截图 diff 报告',
    '',
    `- 生成时间：${report.generatedAt}`,
    `- 提交：\`${report.commit}\``,
    `- 口径：${report.basis}`,
    `- 阈值（未修改）：pixelmatch threshold ${PIXEL_THRESHOLD} / maxDiffPixelRatio ${MAX_DIFF_PIXEL_RATIO}（0.1%）`,
    `- 结论：${conclusion}`,
    '',
    '## E2E 全流程',
    '',
    `- 结果：${flow.ok === true ? '通过' : '失败'}（${flow.generatedAt ?? '时间未知'}），结果文件 \`output/t35_e2e_flow_result.json\`，阶段截图 \`output/t35_e2e/\`（${(flow.screenshots ?? []).length} 张）`,
    '',
    '| 阶段 | 结果 | 截图 |',
    '|---|---|---|',
    ...(flow.stages ?? []).map(
      (stage) =>
        `| ${stage.stage} | ${stage.ok ? 'PASS' : 'FAIL'} | ${stage.screenshot ? `\`${stage.screenshot}\`` : '—'} |`,
    ),
    '',
    '## 截图 diff（已签署实现基线 vs 当前实现）',
    '',
    `- 基线：${report.visual.baseline.shotCount} 张，签署人 ${report.visual.baseline.signedBy} @ ${report.visual.baseline.signedAt}（${report.visual.baseline.signoffNote}）`,
    `- 当前采集：${report.visual.current.shotCount} 张，BUILD_ID \`${report.visual.current.buildId}\`，采集时间 ${report.visual.current.capturedAt}，采集错误 ${captureErrors.length}，缺图 ${captureMissing.length}`,
    `- 汇总：不变 ${counts.unchanged}，变化 ${counts.changed}（阈值内 ${counts.withinThreshold}，超阈值 ${counts.exceedsThreshold}），缺图/尺寸不一致 ${counts.missingOrSizeMismatch}`,
    '',
    '| 页面/状态 | 类型 | 路由 | 最大差异% | 结论 |',
    '|---|---|---|---|---|',
    ...pages.map(
      (page) =>
        `| ${page.id} | ${page.kind} | \`${page.route}\` | ${page.maxDiffRatioPct.toFixed(4)} | ${page.verdict} |`,
    ),
    '',
    '## P0 / P1 / P2',
    '',
    `### P0（${p0.length}）`,
    ...(p0.length === 0
      ? ['- 无']
      : p0.map((item) => `- ${item.id} [${item.area}] ${item.description}`)),
    '',
    `### P1（${p1.length}）`,
    ...(p1.length === 0
      ? ['- 无']
      : p1.map((item) => `- ${item.id} [${item.area} / ${item.viewport}] ${item.description}`)),
    '',
    `### P2（${p2.length}）`,
    ...p2.map((item) => `- ${item.id} [${item.area}] ${item.description}`),
    '',
    '## 发现',
    ...report.findings.map((finding) => `- ${finding}`),
    '',
  ];
  writeFileSync(REPORT_MD, `${markdown.join('\n')}\n`);

  process.stdout.write(
    `T35 report written: e2eOk=${String(flow.ok === true)} shots=${counts.totalShots} changed=${counts.changed} exceeds=${counts.exceedsThreshold} p0=${p0.length} p1=${p1.length} p2=${p2.length}\n`,
  );
  if (p0.length > 0) {
    process.exitCode = 1;
  }
}

main();
