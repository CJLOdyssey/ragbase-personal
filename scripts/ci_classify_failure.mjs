import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const options = {
    log: '',
    status: 1,
    name: 'job',
    durationMs: 0,
    output: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--log') options.log = argv[++i] || '';
    else if (token.startsWith('--log=')) options.log = token.slice('--log='.length);
    else if (token === '--status') options.status = Number(argv[++i] || 1);
    else if (token.startsWith('--status='))
      options.status = Number(token.slice('--status='.length));
    else if (token === '--name') options.name = argv[++i] || 'job';
    else if (token.startsWith('--name=')) options.name = token.slice('--name='.length);
    else if (token === '--duration-ms') options.durationMs = Number(argv[++i] || 0);
    else if (token.startsWith('--duration-ms=')) {
      options.durationMs = Number(token.slice('--duration-ms='.length));
    } else if (token === '--output') options.output = argv[++i] || '';
    else if (token.startsWith('--output=')) options.output = token.slice('--output='.length);
  }
  return options;
}

const rules = [
  {
    classification: 'transient',
    retryable: true,
    reason: '网络、镜像、浏览器启动或基础设施临时故障',
    patterns: [
      /ECONNRESET/i,
      /ETIMEDOUT/i,
      /ENOTFOUND/i,
      /EAI_AGAIN/i,
      /socket hang up/i,
      /network is unreachable/i,
      /502 Bad Gateway/i,
      /503 Service Unavailable/i,
      /429 Too Many Requests/i,
      /Failed to download/i,
      /pull access denied/i,
      /browserType\.launch/i,
      /Target closed/i,
      /Browser closed/i,
      /Chromium process crashed/i,
      /Resource busy/i,
    ],
  },
  {
    classification: 'static-format',
    retryable: false,
    reason: 'Prettier 格式检查失败',
    patterns: [/prettier/i, /Code style issues found/i],
  },
  {
    classification: 'lint',
    retryable: false,
    reason: 'ESLint 检查失败',
    patterns: [/ESLint/i, /\berror\s+no-[a-z-]+/i, /prefer-const/i],
  },
  {
    classification: 'typecheck',
    retryable: false,
    reason: 'TypeScript 类型检查失败',
    patterns: [/Type error/i, /\bTS\d{4}\b/, /tsc\s+--noEmit/i],
  },
  {
    classification: 'database',
    retryable: false,
    reason: '数据库迁移、约束、表或字段问题',
    patterns: [
      /relation .* does not exist/i,
      /column .* does not exist/i,
      /constraint .* failed/i,
      /migration/i,
      /pgvector/i,
      /duplicate key value/i,
    ],
  },
  {
    classification: 'visual',
    retryable: false,
    reason: '视觉回归或基线差异',
    patterns: [/visual/i, /pixel difference/i, /baseline/i, /screenshot/i],
  },
  {
    classification: 'security',
    retryable: false,
    reason: '许可证、依赖审计或安全扫描失败',
    patterns: [/npm audit/i, /license/i, /security scan/i, /vulnerability/i],
  },
  {
    classification: 'e2e',
    retryable: false,
    reason: '端到端测试断言、超时或页面交互失败',
    patterns: [/TimeoutError/i, /page\.goto/i, /locator/i, /Playwright/i, /expect\(/i],
  },
  {
    classification: 'test-assertion',
    retryable: false,
    reason: '单元或集成测试断言失败',
    patterns: [/AssertionError/i, /expected .* to be/i, /Test failed/i, /FAIL\s+/i],
  },
];

function classify(log) {
  for (const rule of rules) {
    const matched = rule.patterns.find((pattern) => pattern.test(log));
    if (matched) {
      return {
        classification: rule.classification,
        retryable: rule.retryable,
        reason: rule.reason,
        matchedPattern: matched.toString(),
      };
    }
  }
  return {
    classification: 'unknown',
    retryable: false,
    reason: '未匹配到已知失败类型，需要查看完整日志',
    matchedPattern: '',
  };
}

const logPath = args.log ? resolve(root, args.log) : '';
const log = logPath && existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
const result = classify(log);
const summary = {
  name: args.name,
  status: args.status,
  durationMs: args.durationMs,
  ...result,
  logTail: log.split('\n').filter(Boolean).slice(-30),
};

if (args.output) {
  const outputPath = resolve(root, args.output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

console.log(JSON.stringify(summary));
