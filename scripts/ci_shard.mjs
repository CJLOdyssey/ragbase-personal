import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const options = {
    type: 'integration',
    count: 1,
    shard: 1,
    history: '',
    format: 'lines',
    output: '',
    files: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--type') options.type = argv[++i];
    else if (token.startsWith('--type=')) options.type = token.slice('--type='.length);
    else if (token === '--count') options.count = Number(argv[++i]);
    else if (token.startsWith('--count=')) options.count = Number(token.slice('--count='.length));
    else if (token === '--shard') options.shard = Number(argv[++i]);
    else if (token.startsWith('--shard=')) options.shard = Number(token.slice('--shard='.length));
    else if (token === '--history') options.history = argv[++i] || '';
    else if (token.startsWith('--history=')) options.history = token.slice('--history='.length);
    else if (token === '--format') options.format = argv[++i] || 'lines';
    else if (token.startsWith('--format=')) options.format = token.slice('--format='.length);
    else if (token === '--output') options.output = argv[++i] || '';
    else if (token.startsWith('--output=')) options.output = token.slice('--output='.length);
    else if (token === '--files') options.files = argv[++i] || '';
    else if (token.startsWith('--files=')) options.files = token.slice('--files='.length);
  }
  return options;
}

function discoverFiles(type) {
  const directory = type === 'e2e' ? 'tests/e2e' : 'tests/integration';
  const suffix = type === 'e2e' ? '.spec.ts' : '.integration.test.ts';
  const full = resolve(root, directory);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter((name) => name.endsWith(suffix))
    .map((name) => `${directory}/${name}`)
    .sort();
}

function countTests(source) {
  const matches = source.match(/\b(?:it|test)\s*\(/g) || [];
  return matches.length;
}

function estimateDuration(file, history) {
  const absolute = resolve(root, file);
  const source = existsSync(absolute) ? readFileSync(absolute, 'utf8') : '';
  const historical = history?.files?.[file]?.durationMs;
  if (Number.isFinite(historical) && historical > 0) return historical;

  const tests = countTests(source);
  const bytes = Buffer.byteLength(source);
  const base = args.type === 'e2e' ? 18_000 : 24_000;
  const perTest = args.type === 'e2e' ? 5_000 : 1_800;
  const perKb = args.type === 'e2e' ? 25 : 45;
  return Math.round(base + tests * perTest + (bytes / 1024) * perKb);
}

export function balanceShards(files, count) {
  const sorted = [...files].sort((a, b) => b.estimateMs - a.estimateMs);
  const buckets = Array.from({ length: count }, () => ({
    files: [],
    estimatedMs: 0,
  }));
  for (const item of sorted) {
    const target = buckets.reduce(
      (best, bucket, index) => (bucket.estimatedMs < buckets[best].estimatedMs ? index : best),
      0,
    );
    buckets[target].files.push(item.file);
    buckets[target].estimatedMs += item.estimateMs;
  }
  return buckets;
}

function loadHistory() {
  if (!args.history) return { files: {} };
  const path = resolve(root, args.history);
  if (!existsSync(path)) return { files: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : { files: {} };
  } catch {
    return { files: {} };
  }
}

function main() {
  if (!['integration', 'e2e'].includes(args.type)) {
    throw new Error(`不支持的测试类型：${args.type}`);
  }
  if (!Number.isInteger(args.count) || args.count < 1) {
    throw new Error('--count 必须是正整数');
  }
  if (!Number.isInteger(args.shard) || args.shard < 1 || args.shard > args.count) {
    throw new Error('--shard 必须在 1 到 --count 之间');
  }

  const history = loadHistory();
  const selectedFiles = args.files
    ? args.files
        .split(/[\n,]+/)
        .map((file) => file.trim())
        .filter(Boolean)
    : discoverFiles(args.type);
  if (!selectedFiles.length) {
    throw new Error('没有可分片的测试文件');
  }
  const files = selectedFiles.map((file) => ({
    file,
    estimateMs: estimateDuration(file, history),
  }));
  const buckets = balanceShards(files, args.count);
  const selected = buckets[args.shard - 1];
  const report = {
    version: 1,
    type: args.type,
    shard: args.shard,
    count: args.count,
    estimatedMs: selected.estimatedMs,
    files: selected.files,
    allBuckets: buckets.map((bucket, index) => ({
      shard: index + 1,
      estimatedMs: bucket.estimatedMs,
      files: bucket.files,
    })),
  };

  if (args.output) {
    const outputPath = resolve(root, args.output);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (args.format === 'json') {
    console.log(JSON.stringify(report));
  } else if (args.format === 'space') {
    console.log(selected.files.join(' '));
  } else {
    console.log(selected.files.join('\n'));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
