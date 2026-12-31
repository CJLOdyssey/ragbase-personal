import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const noTests = args.includes('--no-tests');
const output =
  args.find((arg) => arg.startsWith('--output='))?.slice('--output='.length) ||
  'output/ci/local-preflight.json';

mkdirSync(resolve(root, dirname(output)), { recursive: true });

const impact = spawnSync(
  'node',
  ['scripts/ci_impact_audit.mjs', '--working-tree', '--output', output],
  { cwd: root, stdio: 'inherit' },
);

if (impact.status !== 0) process.exit(impact.status ?? 1);

const report = JSON.parse(readFileSync(resolve(root, output), 'utf8'));
if (noTests) {
  const staticChecks = spawnSync('npm', ['run', 'ci:static'], { cwd: root, stdio: 'inherit' });
  process.exit(staticChecks.status ?? 1);
}

const files = report.verifyFiles || [];
if (!files.length) {
  console.log('没有需要定向检查的代码文件，跳过 fast_verify。');
  process.exit(0);
}

const result = spawnSync('bash', ['scripts/fast_verify.sh', ...files], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
