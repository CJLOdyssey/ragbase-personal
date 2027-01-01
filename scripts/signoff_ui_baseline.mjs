#!/usr/bin/env node
/**
 * 视觉基线用户拍板签署（实现基线 · schemaVersion 2）
 *
 * 口径（docs/engineering/visual_testing_strategy.md）：
 * 基线必须人工签署才能当 golden；自动 accept 只用于「同步到 HEAD」（visual:sync），
 * 不等于验收。用户看过基线截图并确认后，跑本脚本：
 *   1) 校验 manifest 齐全（70 张、无缺图、无采集错误、未过期）；
 *   2) 把用户指定的代表截图写入 signoff.shots（至少两张，防口头签署）；
 *   3) 记录 signoff 绑定当前实现指纹，并把全部 shot.status 置为 signed。
 *
 * 用法：
 *   node scripts/signoff_ui_baseline.mjs --by "用户" \
 *     --shots output/ui_acceptance/baseline/home/desktop_1440x900.png,output/ui_acceptance/baseline/chat/desktop_1440x900.png \
 *     [--note "基线签署通过"]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MANIFEST = resolve(process.cwd(), 'output/ui_acceptance/baseline/manifest.json');
const SCREENS = resolve(process.cwd(), 'tests/fixtures/ui/screens.json');
const SIGNOFF_FIXTURE = resolve(process.cwd(), 'tests/fixtures/ui/visual_signoff.json');

function argOf(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function main() {
  const by = argOf('--by');
  const shotsArg = argOf('--shots');
  const note = argOf('--note') ?? '';

  if (!by || !shotsArg) {
    console.error(
      '用法：node scripts/signoff_ui_baseline.mjs --by "<签署人>" --shots <审阅基线图1,审阅基线图2> [--note "<说明>"]',
    );
    process.exit(1);
  }
  if (!existsSync(MANIFEST)) {
    console.error(`✗ 找不到 ${MANIFEST}，先跑 npm run visual:sync 采集基线`);
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (manifest.schemaVersion !== 2) {
    console.error(`✗ manifest schemaVersion 应为 2，实际 ${String(manifest.schemaVersion)}`);
    process.exit(1);
  }
  const expectedShots = Array.isArray(manifest.shots) ? manifest.shots.length : 0;
  if (
    expectedShots === 0 ||
    manifest.capturedShotCount !== expectedShots ||
    manifest.capturedShotCount !== manifest.expectedShotCount
  ) {
    console.error(
      `✗ 基线不完整（captured=${String(manifest.capturedShotCount)} expected=${String(manifest.expectedShotCount)}），不能签署`,
    );
    process.exit(1);
  }
  if ((manifest.missingShots ?? []).length > 0 || (manifest.errors ?? []).length > 0) {
    console.error('✗ 基线存在缺图或采集错误，不能签署');
    process.exit(1);
  }
  const screensSha = sha256File(SCREENS);
  if (manifest.screens?.sha256 !== screensSha) {
    console.error('✗ screens.json 已变化，需先重新采集（npm run visual:sync）再签署');
    process.exit(1);
  }

  const shotPaths = shotsArg
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (shotPaths.length < 2) {
    console.error('✗ 至少需要两张已审阅的基线截图（--shots 图1,图2）');
    process.exit(1);
  }
  const missing = shotPaths.filter((p) => !existsSync(resolve(process.cwd(), p)));
  if (missing.length > 0) {
    console.error(`✗ 截图文件不存在，不能凭口头签署：${missing.join(', ')}`);
    process.exit(1);
  }

  manifest.signoff = {
    by,
    at: new Date().toISOString(),
    shots: shotPaths.map((p) => ({
      path: p,
      bytes: statSync(resolve(process.cwd(), p)).size,
      sha256: sha256File(resolve(process.cwd(), p)),
    })),
    note,
    fingerprint: manifest.implementation.fingerprint,
    screensSha256: screensSha,
    basis: 'docs/engineering/visual_testing_strategy.md §6 用户拍板签署',
  };
  for (const shot of manifest.shots) {
    shot.status = 'signed';
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);

  // 仓库侧签署摘要（不含 PNG，仅绑定指纹与 70 张图的哈希摘要）：
  // CI 的 visual job 据此在「HEAD 与已签署基线一致」时跳过耗时的同机差分。
  const shotsDigest = createHash('sha256')
    .update(
      [...manifest.shots]
        .sort((a, b) => a.file.localeCompare(b.file))
        .map((shot) => `${shot.file}:${shot.sha256}`)
        .join('\n'),
    )
    .digest('hex');
  const signoffFixture = {
    schemaVersion: 2,
    by,
    at: manifest.signoff.at,
    note,
    fingerprint: manifest.implementation.fingerprint,
    screensSha256: screensSha,
    expectedShotCount: manifest.expectedShotCount,
    shotCount: manifest.shots.length,
    shotsDigest,
    implementation: {
      sourceHash: manifest.implementation.sourceHash,
      lockfileHash: manifest.implementation.lockfileHash,
      configHash: manifest.implementation.configHash,
      buildHash: manifest.implementation.buildHash,
    },
  };
  writeFileSync(SIGNOFF_FIXTURE, `${JSON.stringify(signoffFixture, null, 2)}\n`);
  console.log(`✓ 已写入签署摘要 ${SIGNOFF_FIXTURE}`);
  console.log(
    `✓ 已写入签署：${by} @ ${manifest.signoff.at}，${manifest.shots.length} 张基线状态置为 signed，绑定实现指纹 ${manifest.implementation.fingerprint.slice(0, 12)}`,
  );
}

main();
