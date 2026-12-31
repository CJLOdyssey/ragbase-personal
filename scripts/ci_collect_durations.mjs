import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve, relative, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const options = { input: '', output: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--input') options.input = argv[++i] || '';
    else if (token.startsWith('--input=')) options.input = token.slice('--input='.length);
    else if (token === '--output') options.output = argv[++i] || '';
    else if (token.startsWith('--output=')) options.output = token.slice('--output='.length);
  }
  return options;
}

function walk(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(path);
  }
  return files;
}

function normalizeFile(file) {
  const rel = relative(root, file).replaceAll('\\', '/');
  return rel.startsWith('./') ? rel.slice(2) : rel;
}

function addDuration(map, file, durationMs, tests) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return;
  const key = normalizeFile(file);
  const previous = map[key];
  if (!previous || durationMs > previous.durationMs) {
    map[key] = {
      durationMs: Math.round(durationMs),
      tests: Number.isFinite(tests) ? tests : previous?.tests,
      updatedAt: new Date().toISOString(),
    };
  }
}

function collectVitest(report, file, map) {
  const results = Array.isArray(report.testResults) ? report.testResults : [];
  for (const result of results) {
    const candidate = result.name || file;
    const duration = result.duration ?? result.durationMs ?? result.endTime - result.startTime;
    const tests = Array.isArray(result.assertionResults)
      ? result.assertionResults.length
      : undefined;
    addDuration(map, candidate, duration, tests);
  }
}

function collectPlaywright(suite, file, map) {
  if (!suite || typeof suite !== 'object') return;
  if (suite.file && Number.isFinite(suite.duration)) {
    const specs = Array.isArray(suite.specs) ? suite.specs.length : undefined;
    addDuration(map, suite.file, suite.duration, specs);
  }
  for (const child of suite.suites || []) collectPlaywright(child, file, map);
}

const input = resolve(root, args.input || 'output/ci/artifacts');
const map = {};
if (statSync(input, { throwIfNoEntry: false })?.isDirectory()) {
  for (const file of walk(input)) {
    try {
      const report = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(report.testResults)) collectVitest(report, file, map);
      if (report.suites) collectPlaywright(report, file, map);
    } catch {
      // 非 JSON 或非测试报告文件直接忽略。
    }
  }
}

const output = {
  version: 1,
  generatedAt: new Date().toISOString(),
  source: 'vitest-json/playwright-json',
  files: map,
};
if (args.output) {
  const outputPath = resolve(root, args.output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
}
console.log(JSON.stringify(output, null, 2));
