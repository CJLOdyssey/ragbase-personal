import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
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
    else if (entry.isFile() && entry.name.endsWith('.summary.json')) files.push(path);
  }
  return files;
}

const input = resolve(root, args.input || 'output/ci/artifacts');
const summaries = [];
if (statSync(input, { throwIfNoEntry: false })?.isDirectory()) {
  for (const file of walk(input)) {
    try {
      summaries.push(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // 忽略损坏的汇总文件。
    }
  }
}

const totalMs = summaries.reduce((sum, item) => sum + Number(item.durationMs || 0), 0);
const failed = summaries.filter((item) => Number(item.status) !== 0);
const byClassification = new Map();
for (const item of failed) {
  const key = item.classification || 'unknown';
  byClassification.set(key, (byClassification.get(key) || 0) + 1);
}
const slowest = [...summaries]
  .sort((a, b) => Number(b.durationMs || 0) - Number(a.durationMs || 0))
  .slice(0, 10);

const report = {
  generatedAt: new Date().toISOString(),
  jobCount: summaries.length,
  failedCount: failed.length,
  totalDurationMs: totalMs,
  classificationCounts: Object.fromEntries(byClassification),
  slowest,
  jobs: summaries,
};

const markdown = [
  '# CI 耗时与失败分类报告',
  '',
  `- Job 数：${report.jobCount}`,
  `- 失败 Job：${report.failedCount}`,
  `- 累计执行时长：${(totalMs / 1000).toFixed(1)} 秒`,
  '',
  '## 失败分类',
  '',
  ...(byClassification.size
    ? [...byClassification.entries()].map(([name, count]) => `- ${name}: ${count}`)
    : ['- 无失败']),
  '',
  '## 最慢 Job',
  '',
  '| Job | 耗时 | 状态 | 分类 |',
  '|---|---:|---:|---|',
  ...slowest.map(
    (item) =>
      `| ${item.name} | ${((item.durationMs || 0) / 1000).toFixed(1)}s | ${item.status} | ${item.classification || '-'} |`,
  ),
  '',
].join('\n');

if (args.output) {
  const outputPath = resolve(root, args.output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(outputPath.replace(/\.json$/, '.md'), markdown, 'utf8');
}

console.log(markdown);
