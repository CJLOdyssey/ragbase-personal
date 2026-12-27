#!/usr/bin/env node
/**
 * 视觉基线用户拍板签署
 *
 * 口径（docs/ui_fidelity_and_acceptance.md）：阈值达标只是拍板的前置条件。
 * 用户看过改前/改后截图（已上线再加线上截图）并确认通过后，跑本脚本把签署写进
 * `output/ui_acceptance/baseline/manifest.json` 的 `signoff` 字段；未签署即
 * `signoff: null`，不得宣称验收通过、不得合入。
 *
 * 用法：
 *   node scripts/signoff_ui_baseline.mjs --by "用户" --shots out/before.png,out/after.png \
 *     [--online out/prod.png] [--note "同意上线"]
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MANIFEST = resolve(process.cwd(), 'output/ui_acceptance/baseline/manifest.json');

function argOf(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined;
}

function main() {
  const by = argOf('--by');
  const shotsArg = argOf('--shots');
  const onlineArg = argOf('--online');
  const note = argOf('--note') ?? '';

  if (!by || !shotsArg) {
    console.error(
      '用法：node scripts/signoff_ui_baseline.mjs --by "<签署人>" --shots <改前图,改后图> [--online <线上图>] [--note "<说明>"]',
    );
    process.exit(1);
  }
  if (!existsSync(MANIFEST)) {
    console.error(`✗ 找不到 ${MANIFEST}，先跑 npm run ui:baseline 采集基准`);
    process.exit(1);
  }

  const shots = shotsArg
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const online = onlineArg ? [onlineArg.trim()] : [];
  const missing = [...shots, ...online].filter((p) => !existsSync(resolve(process.cwd(), p)));
  if (missing.length > 0) {
    console.error(`✗ 截图文件不存在，不能凭口头签署：${missing.join(', ')}`);
    process.exit(1);
  }
  if (shots.length < 2) {
    console.error('✗ 至少需要改前、改后两张截图（--shots before.png,after.png）');
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const prototypeSha = manifest?.prototype?.sha256 ?? null;
  manifest.signoff = {
    by,
    at: new Date().toISOString(),
    shots: shots.map((p) => ({ path: p, bytes: statSync(resolve(process.cwd(), p)).size })),
    online: online.map((p) => ({ path: p, bytes: statSync(resolve(process.cwd(), p)).size })),
    note,
    prototypeSha256: prototypeSha,
    basis: 'docs/ui_fidelity_and_acceptance.md 用户拍板口径',
  };
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `✓ 已写入签署：${by} @ ${manifest.signoff.at}，截图 ${shots.length} 张${online.length ? `，线上 ${online.length} 张` : ''}，绑定原型 ${String(prototypeSha).slice(0, 12)}`,
  );
  if (!online.length) console.log('  提示：项目已上线，按口径应同时提供线上截图（--online）。');
}

main();
