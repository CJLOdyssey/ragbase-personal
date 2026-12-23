import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

interface ManifestShot {
  file: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
}

interface BaselineManifest {
  schemaVersion: number;
  prototype: { path: string; sha256: string };
  expectedShotCount: number;
  capturedShotCount: number;
  missingShots: string[];
  errors: string[];
  shots: ManifestShot[];
}

interface ClosureReport {
  allPagesPass?: boolean;
  summary?: { allPagesPass?: boolean; p0Count?: number; p1Count?: number };
  e2e?: { ok?: boolean };
  p0?: unknown[];
  p1?: unknown[];
}

const baselineDir = resolve(process.argv[2] ?? 'output/ui_acceptance/baseline');
const manifestPath = join(baselineDir, 'manifest.json');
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
    errors.push(
      `${path}: PNG dimensions ${width}x${height} do not match manifest ${expectedWidth}x${expectedHeight}`,
    );
  }
}

function checkClosureReport(path: string): void {
  if (!existsSync(path)) {
    return;
  }
  const report = JSON.parse(readFileSync(path, 'utf8')) as ClosureReport;
  const allPagesPass = report.allPagesPass ?? report.summary?.allPagesPass;
  const p0Count = report.summary?.p0Count ?? report.p0?.length ?? 0;
  const p1Count = report.summary?.p1Count ?? report.p1?.length ?? 0;
  if (allPagesPass !== true) {
    errors.push(`${path}: allPagesPass is not true`);
  }
  if (p0Count !== 0 || p1Count !== 0) {
    errors.push(`${path}: P0/P1 must be zero (found ${p0Count}/${p1Count})`);
  }
  if (report.e2e && report.e2e.ok !== true) {
    errors.push(`${path}: e2e.ok is not true`);
  }
}

if (!existsSync(manifestPath)) {
  process.stderr.write(
    `visual baseline manifest not found at ${manifestPath}; run npm run ui:baseline -- --force\n`,
  );
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BaselineManifest;
if (manifest.schemaVersion !== 1) {
  errors.push(`unexpected manifest schemaVersion ${manifest.schemaVersion}`);
}
if (manifest.expectedShotCount !== manifest.capturedShotCount) {
  errors.push(
    `shot count mismatch: expected ${manifest.expectedShotCount}, captured ${manifest.capturedShotCount}`,
  );
}
if (manifest.missingShots.length > 0) {
  errors.push(`manifest lists ${manifest.missingShots.length} missing shots`);
}
if (manifest.errors.length > 0) {
  errors.push(`manifest captured ${manifest.errors.length} errors`);
}
if (manifest.shots.length !== manifest.capturedShotCount) {
  errors.push(
    `manifest shots length ${manifest.shots.length} != capturedShotCount ${manifest.capturedShotCount}`,
  );
}
if (manifest.shots.length === 0) {
  errors.push('manifest contains no shots');
}

const prototypePath = resolve(manifest.prototype.path);
if (!existsSync(prototypePath)) {
  errors.push(`prototype file missing: ${prototypePath}`);
} else if (sha256File(prototypePath) !== manifest.prototype.sha256) {
  errors.push('prototype SHA-256 differs from manifest; re-capture baseline with --force');
}

const seen = new Set<string>();
for (const shot of manifest.shots) {
  if (seen.has(shot.file)) {
    errors.push(`duplicate shot path in manifest: ${shot.file}`);
    continue;
  }
  seen.add(shot.file);
  const shotPath = join(baselineDir, shot.file);
  if (!existsSync(shotPath)) {
    errors.push(`missing shot file: ${shot.file}`);
    continue;
  }
  const size = statSync(shotPath).size;
  if (size !== shot.bytes || size === 0) {
    errors.push(`${shot.file}: byte size ${size} != manifest ${shot.bytes}`);
  }
  if (sha256File(shotPath) !== shot.sha256) {
    errors.push(`${shot.file}: SHA-256 differs from manifest`);
  }
  checkPng(shotPath, shot.width, shot.height);
}

for (const required of ['tokens.json', 'coverage.json']) {
  const path = join(baselineDir, required);
  if (!existsSync(path)) {
    errors.push(`missing baseline metadata file: ${required}`);
    continue;
  }
  try {
    JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    errors.push(`invalid JSON in ${required}`);
  }
}

checkClosureReport(resolve('output/t33_ui_closure_report.json'));
checkClosureReport(resolve('output/t35_e2e_diff_report.json'));

if (errors.length > 0) {
  process.stderr.write(`visual baseline check failed (${errors.length} errors)\n`);
  for (const error of errors.slice(0, 30)) {
    process.stderr.write(`- ${error}\n`);
  }
  process.exit(1);
}

process.stdout.write(
  `visual baseline check passed: ${manifest.capturedShotCount} shots, prototype SHA-256 bound, PNG dimensions verified\n`,
);
