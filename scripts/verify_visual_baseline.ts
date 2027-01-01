/**
 * 视觉基线完整性 + 签署校验（实现基线 · schemaVersion 2）。
 *
 * 校验口径（docs/engineering/visual_testing_strategy.md）：
 *  - screens.json 结构合法、一态一条、视口与张数可推导（10×3 + 20×2 = 70）；
 *  - manifest.screens.sha256 与当前 screens.json 一致；
 *  - 70 张图齐全、字节数 / SHA-256 / PNG 尺寸与 manifest 一致；
 *  - manifest.signoff 非空且绑定当前实现指纹，全部 shot.status === 'signed'；
 *  - 实现指纹与当前工作区不同只提示不失败（CI 同机差分负责比对变更）；
 *    但本地签署必须绑定采集时的指纹。
 *
 * 用法：
 *   npm run test:visual                  # 基线完整 + 已签署
 *   npm run test:visual -- --structure   # 仅结构校验（不要求基线已采集）
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

interface ViewportSpec {
  width: number;
  height: number;
}

interface ScreenEntry {
  id: string;
  kind: string;
  route: string;
  trigger: string;
}

interface ScreensConfig {
  schemaVersion: number;
  viewports: Record<string, ViewportSpec>;
  screenViewports: string[];
  stateViewports: string[];
  screens: ScreenEntry[];
  states: ScreenEntry[];
}

interface ManifestShot {
  id: string;
  kind: string;
  route: string;
  trigger: string;
  viewport: string;
  width: number;
  height: number;
  file: string;
  sha256: string;
  bytes: number;
  status: string;
}

interface BaselineManifest {
  schemaVersion: number;
  signoff: { by?: string; at?: string; fingerprint?: string; shots?: unknown[] } | null;
  screens: { path: string; sha256: string; screenCount: number; stateCount: number };
  implementation: {
    fingerprint: string;
    sourceHash: string;
    lockfileHash: string;
    buildHash: string;
  };
  expectedShotCount: number;
  capturedShotCount: number;
  missingShots: string[];
  errors: unknown[];
  shots: ManifestShot[];
}

const args = process.argv.slice(2);
const structureOnly = args.includes('--structure');
const dirArg = args.find((arg) => !arg.startsWith('--'));
const baselineDir = resolve(dirArg ?? 'output/ui_acceptance/baseline');
const screensPath = resolve('tests/fixtures/ui/screens.json');
const errors: string[] = [];

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function checkPng(path: string, expectedWidth: number, expectedHeight: number): void {
  const buffer = readFileSync(path);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) {
    errors.push(`${path}: invalid PNG signature`);
    return;
  }
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') {
    errors.push(`${path}: missing IHDR chunk`);
    return;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    errors.push(`${path}: PNG dimensions ${width}x${height} != ${expectedWidth}x${expectedHeight}`);
  }
}

function expectedShotKeys(config: ScreensConfig): string[] {
  const screenKeys = config.screens.flatMap((entry) =>
    config.screenViewports.map((viewport) => `${entry.id}__${viewport}`),
  );
  const stateKeys = config.states.flatMap((entry) =>
    config.stateViewports.map((viewport) => `${entry.id}__${viewport}`),
  );
  return [...screenKeys, ...stateKeys];
}

function checkStructure(): { config: ScreensConfig; expected: string[] } | null {
  if (!existsSync(screensPath)) {
    errors.push(`screens.json 缺失: ${screensPath}`);
    return null;
  }
  let config: ScreensConfig;
  try {
    config = JSON.parse(readFileSync(screensPath, 'utf8')) as ScreensConfig;
  } catch {
    errors.push('screens.json 不是合法 JSON');
    return null;
  }
  if (config.schemaVersion !== 2) {
    errors.push(`screens.json schemaVersion 应为 2，实际 ${String(config.schemaVersion)}`);
  }
  for (const viewportId of [...config.screenViewports, ...config.stateViewports]) {
    if (!config.viewports[viewportId]) {
      errors.push(`screens.json 视口未定义: ${viewportId}`);
    }
  }
  const ids = new Set<string>();
  for (const entry of [...config.screens, ...config.states]) {
    if (!entry.id || !entry.route || !entry.trigger) {
      errors.push(`screens.json 条目缺字段: ${JSON.stringify(entry)}`);
    }
    if (ids.has(entry.id)) {
      errors.push(`screens.json 条目 id 重复: ${entry.id}`);
    }
    ids.add(entry.id);
    if (!entry.route.startsWith('/')) {
      errors.push(`screens.json 条目 ${entry.id} route 必须以 / 开头`);
    }
  }
  if (config.screens.some((entry) => entry.kind !== 'screen' && entry.kind !== undefined)) {
    // screens.json 允许不带 kind（由采集脚本按 screens/states 分段推导），这里只校验段落。
  }
  if (config.screens.length === 0 || config.states.length === 0) {
    errors.push('screens.json 必须同时包含 screens 与 states');
  }
  const expected = expectedShotKeys(config);
  if (new Set(expected).size !== expected.length) {
    errors.push('screens.json 推导出的截图 key 有重复');
  }
  return { config, expected };
}

const structure = checkStructure();
if (errors.length > 0 || !structure) {
  fail();
}

if (!structureOnly) {
  checkBaseline(structure!.config, structure!.expected);
}

if (errors.length > 0) {
  fail();
}

if (structureOnly) {
  process.stdout.write(
    `visual screens structure ok: screens=${structure!.config.screens.length} states=${structure!.config.states.length} shots=${structure!.expected.length}\n`,
  );
  process.exit(0);
}

const manifest = JSON.parse(
  readFileSync(join(baselineDir, 'manifest.json'), 'utf8'),
) as BaselineManifest;
process.stdout.write(
  `visual baseline check passed: ${manifest.capturedShotCount} shots signed, fingerprint=${manifest.implementation.fingerprint.slice(0, 12)}, signoff by ${manifest.signoff?.by ?? '-'}\n`,
);

function checkBaseline(config: ScreensConfig, expected: string[]): void {
  const manifestPath = join(baselineDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    errors.push(`manifest.json 缺失（${manifestPath}）：先运行 npm run visual:sync 采集基线`);
    return;
  }
  let manifest: BaselineManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BaselineManifest;
  } catch {
    errors.push('manifest.json 不是合法 JSON');
    return;
  }
  if (manifest.schemaVersion !== 2) {
    errors.push(`manifest schemaVersion 应为 2，实际 ${String(manifest.schemaVersion)}`);
  }
  if (!manifest.screens) {
    errors.push('manifest 缺少 screens 绑定信息');
    return;
  }
  if (manifest.screens.sha256 !== sha256File(screensPath)) {
    errors.push(
      'screens.json SHA-256 与 manifest 不一致：清单已改，需重新采集（npm run visual:sync）',
    );
  }
  if (manifest.expectedShotCount !== expected.length) {
    errors.push(
      `expectedShotCount ${manifest.expectedShotCount} != screens.json 推导的 ${expected.length}`,
    );
  }
  if (manifest.capturedShotCount !== expected.length) {
    errors.push(`capturedShotCount ${manifest.capturedShotCount} != 期望 ${expected.length}`);
  }
  if (manifest.missingShots.length > 0) {
    errors.push(`manifest 列出 ${manifest.missingShots.length} 张缺失截图`);
  }
  if (manifest.errors.length > 0) {
    errors.push(`manifest 记录了 ${manifest.errors.length} 条采集错误`);
  }
  if (!manifest.implementation?.fingerprint || !manifest.implementation.sourceHash) {
    errors.push('manifest 缺少实现指纹（implementation.fingerprint/sourceHash）');
  }
  if (!manifest.signoff) {
    errors.push('基线未签署（manifest.signoff 为空）：需用户看过截图并运行 npm run signoff:ui');
  } else {
    if (manifest.signoff.fingerprint !== manifest.implementation?.fingerprint) {
      errors.push(
        'signoff.fingerprint 与 implementation.fingerprint 不一致：实现已变，需重新采集并签署',
      );
    }
    const signoffFiles = (manifest.signoff.shots ?? []) as Array<{ path?: string }>;
    if (signoffFiles.length < 2) {
      errors.push('signoff 至少需要绑定改前/改后两张截图');
    }
    for (const file of signoffFiles) {
      if (file.path && !existsSync(resolve(file.path))) {
        errors.push(`signoff 绑定截图不存在: ${file.path}`);
      }
    }
  }

  const seen = new Set<string>();
  for (const shot of manifest.shots ?? []) {
    const key = `${shot.id}__${shot.viewport}`;
    if (seen.has(key)) {
      errors.push(`manifest 中截图 key 重复: ${key}`);
      continue;
    }
    seen.add(key);
    if (shot.status !== 'signed') {
      errors.push(`截图未签署（status=${shot.status}）: ${key}`);
    }
    const shotPath = join(baselineDir, shot.file);
    if (!existsSync(shotPath)) {
      errors.push(`截图文件缺失: ${shot.file}`);
      continue;
    }
    const size = statSync(shotPath).size;
    if (size !== shot.bytes || size === 0) {
      errors.push(`${shot.file}: 字节数 ${size} != manifest ${shot.bytes}`);
    }
    if (sha256File(shotPath) !== shot.sha256) {
      errors.push(`${shot.file}: SHA-256 与 manifest 不一致`);
    }
    const viewport = config.viewports[shot.viewport];
    if (viewport && (shot.width !== viewport.width || shot.height !== viewport.height)) {
      errors.push(`${shot.file}: 记录尺寸 ${shot.width}x${shot.height} 与视口定义不一致`);
    }
    checkPng(shotPath, shot.width, shot.height);
  }
  for (const key of expected) {
    if (!seen.has(key)) {
      errors.push(`缺少期望截图: ${key}`);
    }
  }
}

function fail(): never {
  process.stderr.write(`visual baseline check failed (${errors.length} errors)\n`);
  for (const error of errors.slice(0, 30)) {
    process.stderr.write(`- ${error}\n`);
  }
  process.exit(1);
}
