import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const options = {
    base: '',
    head: process.env.GITHUB_SHA || 'HEAD',
    workingTree: false,
    output: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--working-tree') {
      options.workingTree = true;
    } else if (token === '--output') {
      options.output = argv[++i] || '';
    } else if (token.startsWith('--output=')) {
      options.output = token.slice('--output='.length);
    } else if (token === '--base') {
      options.base = argv[++i] || '';
    } else if (token.startsWith('--base=')) {
      options.base = token.slice('--base='.length);
    } else if (token === '--head') {
      options.head = argv[++i] || options.head;
    } else if (token.startsWith('--head=')) {
      options.head = token.slice('--head='.length);
    }
  }
  return options;
}

function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function splitLines(value) {
  return value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getChangedFiles() {
  if (args.workingTree) {
    const tracked = [
      ...splitLines(git(['diff', '--name-only', 'HEAD'])),
      ...splitLines(git(['diff', '--cached', '--name-only'])),
    ];
    const untracked = splitLines(git(['ls-files', '--others', '--exclude-standard']));
    return [...new Set([...tracked, ...untracked])].sort();
  }

  const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  const base =
    !args.base || args.base === '0000000000000000000000000000000000000000' ? emptyTree : args.base;
  const head = args.head || 'HEAD';
  return splitLines(git(['diff', '--name-only', '--diff-filter=ACMRD', base, head])).sort();
}

const pathRules = [
  {
    match: /^\.github\/(workflows|actions)\//,
    labels: ['ci'],
    checks: ['ci:yaml', 'ci:impact'],
  },
  {
    match: /^config\//,
    labels: ['config'],
    checks: ['config:check'],
  },
  {
    match: /^docs\//,
    labels: ['docs'],
    checks: ['docs:guard'],
  },
  {
    match: /^src\/lib\/db\/migrations\//,
    labels: ['database', 'migration'],
    checks: ['migration', 'integration'],
  },
  {
    match: /^src\/app\/api\//,
    labels: ['api', 'contract'],
    checks: ['contract', 'integration', 'e2e'],
  },
  {
    match: /^src\/app\/\(app\)\//,
    labels: ['frontend', 'ui'],
    checks: ['unit', 'visual', 'e2e'],
  },
  {
    match: /^src\/app\/globals\.css$|^src\/(?:components|lib\/ui|lib\/design)\//,
    labels: ['design-tokens', 'ui'],
    checks: ['tokens', 'unit', 'visual'],
  },
  {
    match: /^src\/lib\/backup\//,
    labels: ['backup'],
    checks: ['unit', 'integration'],
  },
  {
    match: /^tests\/unit\//,
    labels: ['unit'],
    checks: ['unit'],
  },
  {
    match: /^tests\/integration\//,
    labels: ['integration'],
    checks: ['integration'],
  },
  {
    match: /^tests\/e2e\//,
    labels: ['e2e'],
    checks: ['e2e'],
  },
  {
    match: /^scripts\//,
    labels: ['scripts'],
    checks: ['lint', 'unit'],
  },
  {
    match: /^package(?:-lock)?\.json$/,
    labels: ['dependencies'],
    checks: ['npm-ci', 'security'],
  },
];

const candidateGroups = [
  {
    keywords: ['backup'],
    unit: ['tests/unit/backup_validation.test.ts', 'tests/unit/ui_data_backup.test.ts'],
    integration: [
      'tests/integration/backup.integration.test.ts',
      'tests/integration/security_regression.integration.test.ts',
    ],
    e2e: [],
  },
  {
    keywords: ['model', 'auto_select', 'kb_models', 'embedding', 'provider'],
    unit: [
      'tests/unit/b28b_model_binding_cleanup.test.ts',
      'tests/unit/chat_model_chain.test.ts',
      'tests/unit/chat_model_pick.test.ts',
    ],
    integration: [
      'tests/integration/models.integration.test.ts',
      'tests/integration/knowledge_base.integration.test.ts',
    ],
    e2e: ['tests/e2e/full_flow.spec.ts'],
  },
  {
    keywords: ['knowledge', 'document', 'chunk', 'collection', 'trash', 'import', 'retrieval'],
    unit: ['tests/unit/ui_kb_detail.test.ts', 'tests/unit/knowledge_validation.test.ts'],
    integration: [
      'tests/integration/knowledge_base.integration.test.ts',
      'tests/integration/documents.integration.test.ts',
      'tests/integration/trash.integration.test.ts',
      'tests/integration/chunks_reindex.integration.test.ts',
      'tests/integration/import_worker.integration.test.ts',
      'tests/integration/retrieval.integration.test.ts',
      'tests/integration/url_import.integration.test.ts',
    ],
    e2e: ['tests/e2e/full_flow.spec.ts'],
  },
  {
    keywords: ['chat', 'session', 'memory', 'conversation'],
    unit: ['tests/unit/chat_model_chain.test.ts', 'tests/unit/chat_model_pick.test.ts'],
    integration: [
      'tests/integration/chat.integration.test.ts',
      'tests/integration/memory.integration.test.ts',
    ],
    e2e: ['tests/e2e/chat_ui_states.spec.ts', 'tests/e2e/full_flow.spec.ts'],
  },
  {
    keywords: ['auth', 'login', 'register', 'password', 'session'],
    unit: [],
    integration: ['tests/integration/auth.integration.test.ts'],
    e2e: ['tests/e2e/auth.spec.ts'],
  },
  {
    keywords: ['settings', 'preference', 'account', 'data_privacy', 'backup'],
    unit: [],
    integration: ['tests/integration/account_data.integration.test.ts'],
    e2e: ['tests/e2e/full_flow.spec.ts'],
  },
  {
    keywords: ['site_config', 'brand', 'legal', 'policy'],
    unit: [],
    integration: ['tests/integration/site_config.integration.test.ts'],
    e2e: ['tests/e2e/brand_and_copy.spec.ts', 'tests/e2e/auth.spec.ts'],
  },
];

const staleAllowlist = [
  /^src\/lib\/db\/migrations\//,
  /^tests\/integration\/model_bindings_backfill\.integration\.test\.ts:/,
  /^tests\/integration\/database_migration\.integration\.test\.ts:/,
  /^tests\/unit\/b28b_model_binding_cleanup\.test\.ts:/,
  /^tests\/unit\/chat_model_chain\.test\.ts:/,
  /^tests\/unit\/chat_model_pick\.test\.ts:/,
  /^tests\/unit\/ui_feedback_contract\.test\.ts:/,
  /^docs\//,
];

function isAllowedStaleLine(line) {
  return staleAllowlist.some((pattern) => pattern.test(line));
}

function grepInPaths(pattern, paths) {
  const output = git(['grep', '-n', '-E', pattern, '--', ...paths]);
  return splitLines(output).filter((line) => !isAllowedStaleLine(line));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findDeletedRoutes(base, head) {
  const blockers = [];
  const deleted = splitLines(git(['diff', '--name-only', '--diff-filter=D', base, head]));
  for (const file of deleted) {
    const match = file.match(/^src\/app\/api\/v1\/(.+)\/route\.ts$/);
    if (!match) continue;
    const route = `/api/v1/${match[1]}`;
    const routeKey = match[1].replaceAll('/', '-');
    const pattern = `${escapeRegExp(route)}|${escapeRegExp(routeKey)}`;
    const hits = grepInPaths(pattern, ['src', 'tests', 'scripts', '.github/workflows']);
    for (const hit of hits) {
      blockers.push({
        type: 'deleted-api-reference',
        file,
        reference: hit,
        message: `已删除接口 ${route} 仍被引用`,
      });
    }
  }
  return blockers;
}

function findDroppedTables(base, head, changedFiles) {
  const blockers = [];
  const migrationFiles = changedFiles.filter((file) =>
    /^src\/lib\/db\/migrations\/.*\.sql$/.test(file),
  );
  for (const file of migrationFiles) {
    const diff = git(['diff', base, head, '--', file]);
    const tablePattern = /DROP\s+TABLE(?:\s+IF\s+EXISTS)?\s+["`]?([a-z_][a-z0-9_]*)["`]?/gi;
    let match;
    while ((match = tablePattern.exec(diff)) !== null) {
      const table = match[1];
      const hits = grepInPaths(escapeRegExp(table), [
        'src',
        'tests',
        'scripts',
        '.github/workflows',
      ]);
      for (const hit of hits) {
        blockers.push({
          type: 'dropped-table-reference',
          file,
          reference: hit,
          message: `迁移删除表 ${table}，但当前代码或测试仍引用它`,
        });
      }
    }
  }
  return blockers;
}

export function classifyFiles(files) {
  const labels = new Set();
  const checks = new Set();
  const unit = new Set();
  const integration = new Set();
  const e2e = new Set();
  const visual = new Set();
  const verifyFiles = [];

  for (const file of files) {
    for (const rule of pathRules) {
      if (rule.match.test(file)) {
        rule.labels.forEach((label) => labels.add(label));
        rule.checks.forEach((check) => checks.add(check));
      }
    }

    if (/^tests\/unit\/.*\.test\.(ts|tsx)$/.test(file)) unit.add(file);
    if (/^tests\/integration\/.*\.test\.(ts|tsx)$/.test(file)) integration.add(file);
    if (/^tests\/e2e\/.*\.spec\.ts$/.test(file)) e2e.add(file);
    if (/^tests\/.*(visual|contrast|layout).*\.ts$/.test(file)) visual.add(file);

    const group = candidateGroups.find((candidate) =>
      candidate.keywords.some((keyword) => file.includes(keyword)),
    );
    if (group) {
      group.unit.forEach((candidate) => {
        if (existsSync(resolve(root, candidate))) unit.add(candidate);
      });
      group.integration.forEach((candidate) => {
        if (existsSync(resolve(root, candidate))) integration.add(candidate);
      });
      group.e2e.forEach((candidate) => {
        if (existsSync(resolve(root, candidate))) e2e.add(candidate);
      });
    }

    if (
      /\.(ts|tsx|js|mjs|cjs|css|json|yml|yaml|sh)$/.test(file) &&
      file !== 'next-env.d.ts' &&
      !file.startsWith('output/') &&
      !file.startsWith('tmp/') &&
      !file.startsWith('docs/')
    ) {
      verifyFiles.push(file);
    }
  }

  if (labels.has('frontend') || labels.has('design-tokens'))
    visual.add('tests/e2e/text_contrast.spec.ts');
  if (labels.has('ci')) checks.add('ci:yaml');

  return {
    labels: [...labels].sort(),
    requiredChecks: [...checks].sort(),
    affectedUnit: [...unit].sort(),
    affectedIntegration: [...integration].sort(),
    affectedE2e: [...e2e].sort(),
    affectedVisual: [...visual].sort(),
    verifyFiles: [...new Set(verifyFiles)].sort(),
  };
}

export function buildJobPlan(files, classification) {
  const labels = new Set(classification.labels);
  const checks = new Set(classification.requiredChecks);
  const sourceFiles = files.filter((file) => /^src\/.*\.(?:ts|tsx|css)$/.test(file));
  const frontend = labels.has('frontend') || labels.has('design-tokens');
  const backend = sourceFiles.some((file) => /^src\/(?:lib|app\/api|workers)\//.test(file));
  const dependency = labels.has('dependencies');
  const migration = labels.has('migration');
  // 工作流或 composite action 自身变更必须跑完整流水线，否则没有任何任务验证改动后的 workflow。
  const fullPipeline = labels.has('ci');

  const runUnit =
    fullPipeline || checks.has('unit') || sourceFiles.length > 0 || labels.has('scripts');
  const runIntegration = fullPipeline || checks.has('integration') || migration || backend;
  const runMigration = fullPipeline || migration;
  const runSecurity = fullPipeline || checks.has('security') || dependency;
  const runVisual = fullPipeline || checks.has('visual') || frontend;
  const runE2e = fullPipeline || checks.has('e2e') || frontend;
  const runBuild =
    fullPipeline ||
    checks.has('e2e') ||
    frontend ||
    dependency ||
    files.some((file) =>
      /^(?:next\.config\.ts|tsconfig\.json|package\.json|package-lock\.json)$/.test(file),
    );
  const integrationCount = runIntegration
    ? fullPipeline
      ? 4
      : Math.min(4, Math.max(1, classification.affectedIntegration.length || 4))
    : 1;
  const e2eCount = runE2e
    ? fullPipeline
      ? 2
      : Math.min(2, Math.max(1, classification.affectedE2e.length || 2))
    : 1;
  const runStatic =
    runUnit ||
    runIntegration ||
    runMigration ||
    runSecurity ||
    runVisual ||
    runE2e ||
    runBuild ||
    labels.has('config') ||
    labels.has('ci') ||
    labels.has('scripts');

  return {
    runStatic,
    runUnit,
    runIntegration,
    runMigration,
    runSecurity,
    runVisual,
    runE2e,
    runBuild,
    fullPipeline,
    integrationShardCount: integrationCount,
    e2eShardCount: e2eCount,
    integrationShards: Array.from({ length: integrationCount }, (_, index) => index + 1),
    e2eShards: Array.from({ length: e2eCount }, (_, index) => index + 1),
  };
}

function appendGitHubOutputs(report) {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = [];
  for (const [key, value] of Object.entries(report.jobPlan)) {
    lines.push(`${key}=${Array.isArray(value) ? JSON.stringify(value) : value}`);
  }
  for (const key of ['affectedUnit', 'affectedIntegration', 'affectedE2e', 'affectedVisual']) {
    const delimiter = `CI_EOF_${key}_${Date.now()}`;
    lines.push(`${key}<<${delimiter}`);
    lines.push(...report[key]);
    lines.push(delimiter);
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8');
}

function writeReport(report) {
  if (!args.output) return;
  const outputPath = resolve(root, args.output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

function appendGitHubSummary(report) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  const lines = [
    '## CI 影响面审计',
    '',
    `- 变更文件：${report.changedFiles.length}`,
    `- 标签：${report.labels.join(', ') || '无'}`,
    `- 必跑检查：${report.requiredChecks.join(', ') || '无'}`,
    `- 定向单测：${report.affectedUnit.length}`,
    `- 定向集成测试：${report.affectedIntegration.length}`,
    `- 定向 E2E：${report.affectedE2e.length}`,
    `- 阻塞项：${report.blockers.length}`,
    '',
  ];
  if (report.blockers.length) {
    lines.push('### 阻塞项');
    for (const blocker of report.blockers) {
      lines.push(`- \`${blocker.file}\`：${blocker.message}；${blocker.reference}`);
    }
  }
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`, { flag: 'a' });
}

function main() {
  const changedFiles = getChangedFiles();
  const classification = classifyFiles(changedFiles);
  const baseForStale = args.workingTree ? 'HEAD' : args.base || 'HEAD~1';
  const blockers = [
    ...findDeletedRoutes(baseForStale, args.head),
    ...findDroppedTables(baseForStale, args.head, changedFiles),
  ];

  const jobPlan = buildJobPlan(changedFiles, classification);
  if (jobPlan.fullPipeline) {
    // CI 自身变更走全量验证：清空定向清单，让各 job 回退到全量测试与全量分片。
    classification.affectedUnit = [];
    classification.affectedIntegration = [];
    classification.affectedE2e = [];
    classification.affectedVisual = [];
  }
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    base: args.workingTree ? 'working-tree' : args.base,
    head: args.head,
    changedFiles,
    ...classification,
    jobPlan,
    blockers,
  };

  writeReport(report);
  appendGitHubSummary(report);
  appendGitHubOutputs(report);
  console.log(JSON.stringify(report, null, 2));

  if (blockers.length) {
    console.error(`\nCI 影响面审计发现 ${blockers.length} 个阻塞项。`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
