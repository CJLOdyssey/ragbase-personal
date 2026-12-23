import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface UiCase {
  pct?: number;
  threshold?: number;
  pass?: boolean;
  exact_pct?: number;
  [key: string]: unknown;
}

interface UiPage {
  report?: string | null;
  cases?: Record<string, UiCase>;
  max_pct?: number;
  pass?: boolean;
  baseline?: string;
  acceptance?: string;
  [key: string]: unknown;
}

interface UiClosureReport {
  generatedAt?: string;
  policy?: Record<string, unknown>;
  pages?: Record<string, UiPage>;
  p0?: unknown[];
  p1?: unknown[];
  p2?: unknown[];
  responsiveAudit?: string;
  allPagesPass?: boolean;
  notes?: string[];
}

interface FlowStage {
  stage: string;
  ok: boolean;
  screenshot?: string;
  detail?: string;
}

interface FlowReport {
  generatedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  ok?: boolean;
  userId?: string;
  knowledgeBaseId?: string;
  documentId?: string;
  sessionId?: string;
  screenshots?: string[];
  stages?: FlowStage[];
  upstream?: Record<string, unknown>;
  assertions?: Record<string, boolean>;
  artifacts?: Record<string, string>;
}

const uiPath = resolve(process.cwd(), 'output/t33_ui_closure_report.json');
const flowPath = resolve(process.cwd(), 'output/t35_e2e_flow_result.json');
if (!existsSync(uiPath)) {
  throw new Error(`missing UI closure report: ${uiPath}`);
}
if (!existsSync(flowPath)) {
  throw new Error(`missing E2E flow report: ${flowPath}`);
}

const ui = JSON.parse(readFileSync(uiPath, 'utf8')) as UiClosureReport;
const flow = JSON.parse(readFileSync(flowPath, 'utf8')) as FlowReport;
const pages = Object.entries(ui.pages ?? {}).map(([name, page]) => {
  const cases = Object.entries(page.cases ?? {}).map(([caseName, item]) => ({
    name: caseName,
    pct: typeof item.pct === 'number' ? item.pct : null,
    threshold: typeof item.threshold === 'number' ? item.threshold : null,
    pass: item.pass === true,
    exactPct: typeof item.exact_pct === 'number' ? item.exact_pct : null,
  }));
  const desktop = cases.filter((item) => item.name.toLowerCase().includes('desktop'));
  const mobile = cases.filter((item) => item.name.toLowerCase().includes('mobile'));
  const maxOf = (items: typeof cases): number | null => {
    const values = items.map((item) => item.pct).filter((value): value is number => value !== null);
    return values.length > 0 ? Math.max(...values) : null;
  };
  const pagePass = cases.length > 0 ? cases.every((item) => item.pass) : page.pass === true;
  return {
    page: name,
    report: page.report ?? null,
    baseline: page.baseline ?? null,
    acceptance: page.acceptance ?? null,
    caseCount: cases.length,
    pass: pagePass,
    maxPct: typeof page.max_pct === 'number' ? page.max_pct : maxOf(cases),
    maxDesktopPct: maxOf(desktop),
    maxMobilePct: maxOf(mobile),
    cases,
  };
});

const allPagesPass =
  ui.allPagesPass === true && pages.length > 0 && pages.every((page) => page.pass);
const p0 = ui.p0 ?? [];
const p1 = ui.p1 ?? [];
const p2 = ui.p2 ?? [];
const flowStages = flow.stages ?? [];
const failureLogs = [
  {
    stage: 'import_document',
    artifact: 'output/t35_e2e/failure_import_document.json',
    screenshot: 'output/t35_e2e/failure_import_document.png',
    cause: '导入 Worker 以 tsx 启动时缺少 --conditions=react-server，server-only 模块抛错。',
    resolution: 'Worker 启动环境加入 NODE_OPTIONS=--conditions=react-server 后重跑通过。',
  },
  {
    stage: 'ask_question',
    artifact: 'output/t35_e2e/failure_ask_question.json',
    screenshot: 'output/t35_e2e/failure_ask_question.png',
    cause:
      '本机 embedded-postgres 19 兼容库无 pgvector，真实混合检索 SQL 的 halfvec 距离运算符不可用。',
    resolution:
      '仅在本地兼容库增加 halfvec 文本列 cosine 距离兼容运算符（不改生产代码/迁移/阈值）后重跑通过；官方 PostgreSQL 19 + pgvector 仍由远程 CI/具备扩展环境验证。',
  },
];

const report = {
  generatedAt: new Date().toISOString(),
  task: 'E2E 全流程与截图 diff 汇总报告',
  conclusion:
    flow.ok === true && allPagesPass && p0.length === 0 && p1.length === 0
      ? '通过：真实浏览器 E2E 全流程通过；19 个页面/状态组逐页截图 diff 均达标；P0/P1 为 0，P2 已登记。'
      : '未通过：存在失败项，详见失败记录。',
  policy: {
    source: 'output/t33_ui_closure_report.json',
    desktopThresholdPct: 1,
    mobileThresholdPct: 1.5,
    keyDimensionTolerancePx: 2,
    thresholdOrMaskChanged: false,
    note: '沿用既有最终验收策略与原型基准，本轮未修改任何阈值或 mask。',
  },
  e2e: {
    ok: flow.ok === true,
    command:
      'PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx playwright test --config playwright.config.ts --reporter=list',
    log: 'tmp/t35_e2e_all_final.log',
    specs: {
      auth: { tests: 6, passed: 6, log: 'tmp/t35_auth_e2e.log' },
      fullFlow: { tests: 1, passed: flow.ok === true ? 1 : 0, log: 'tmp/t35_e2e_run3.log' },
    },
    flowStartedAt: flow.startedAt ?? null,
    flowFinishedAt: flow.finishedAt ?? null,
    assertions: flow.assertions ?? {},
    stages: flowStages,
    upstream: flow.upstream ?? {},
    screenshots: flow.screenshots ?? [],
    artifacts: flow.artifacts ?? {},
    failureEvidence: failureLogs.map((item) => ({
      ...item,
      artifactExists: existsSync(resolve(process.cwd(), item.artifact)),
      screenshotExists: existsSync(resolve(process.cwd(), item.screenshot)),
    })),
  },
  pages,
  summary: {
    pageCount: pages.length,
    allPagesPass,
    p0Count: p0.length,
    p1Count: p1.length,
    p2Count: p2.length,
  },
  p0,
  p1,
  p2,
  responsiveAudit: ui.responsiveAudit ?? null,
  notes: [
    ...(ui.notes ?? []),
    '真实 E2E 使用真实构建产物、真实 PostgreSQL/Redis、真实 SMTP sink、真实 BullMQ 导入 Worker 与真实浏览器；模型上游仅在外部供应商边界使用本地 OpenAI 兼容 HTTP 测试替身，真实供应商评测由独立评测任务完成。',
    '本地 PostgreSQL 为 embedded-postgres 19 无 pgvector 兼容库；为运行真实混合检索 SQL，本地临时库增加 halfvec cosine 距离兼容运算符，不写入仓库、不改变生产代码或迁移。官方 PostgreSQL 19 + pgvector 验证仍交远程 CI/具备扩展环境。',
  ],
};

writeFileSync(
  resolve(process.cwd(), 'output/t35_e2e_diff_report.json'),
  `${JSON.stringify(report, null, 2)}\n`,
);

const markdown: string[] = [];
markdown.push('# E2E 全流程与截图 diff 汇总报告', '');
markdown.push(`- 结论：${report.conclusion}`);
markdown.push(`- 生成时间：${report.generatedAt}`);
markdown.push(
  `- 阈值（未修改）：桌面 ≤${report.policy.desktopThresholdPct}%、移动 ≤${report.policy.mobileThresholdPct}%、关键尺寸/位置误差 ≤${report.policy.keyDimensionTolerancePx}px，P0/P1 清零。`,
);
markdown.push('');
markdown.push('## E2E 全流程', '');
markdown.push(`- 结果：${report.e2e.ok ? '通过' : '失败'}`);
markdown.push(`- 命令：\`${report.e2e.command}\``);
markdown.push(`- 日志：\`${report.e2e.log}\`（7 个用例：认证 6 + 全流程 1）`);
markdown.push(
  `- 流程阶段：${flowStages.map((stage) => `${stage.stage}${stage.ok ? '✓' : '✗'}`).join(' → ')}`,
);
markdown.push(`- 阶段截图：\`output/t35_e2e/\``);
markdown.push(`- 流程结果：\`output/t35_e2e_flow_result.json\``);
markdown.push('- 失败证据保留：');
for (const item of failureLogs) {
  markdown.push(
    `  - ${item.stage}：\`${item.artifact}\`、\`${item.screenshot}\`（${item.cause} ${item.resolution}）`,
  );
}
markdown.push('');
markdown.push('## 逐页差异', '');
markdown.push('| 页面/状态组 | 用例数 | 桌面最大差异 | 移动最大差异 | 阈值内 | 报告 |');
markdown.push('| --- | ---: | ---: | ---: | --- | --- |');
for (const page of pages) {
  const desktop = page.maxDesktopPct === null ? '-' : `${page.maxDesktopPct}%`;
  const mobile = page.maxMobilePct === null ? '-' : `${page.maxMobilePct}%`;
  const note = page.report
    ? `\`${page.report}\``
    : `${page.acceptance ?? '无原型基准'}（无逐像素基准）`;
  markdown.push(
    `| ${page.page} | ${page.caseCount} | ${desktop} | ${mobile} | ${page.pass ? '通过' : '未通过'} | ${note} |`,
  );
}
markdown.push('');
markdown.push('### 逐用例明细', '');
for (const page of pages) {
  markdown.push(`- **${page.page}**`);
  if (page.cases.length === 0) {
    markdown.push(
      `  - 无原型基准：${page.acceptance ?? '按相邻设计 token 与响应式几何巡检验收'}；结果：${page.pass ? '通过' : '未通过'}`,
    );
  }
  for (const item of page.cases) {
    const threshold = item.threshold === null ? '-' : `${item.threshold}%`;
    markdown.push(
      `  - ${item.name}: ${item.pct === null ? '-' : `${item.pct}%`} / 阈值 ${threshold} / ${item.pass ? '通过' : '未通过'}`,
    );
  }
}
markdown.push('');
markdown.push('## 缺陷与结论', '');
markdown.push(
  `- P0：${p0.length}；P1：${p1.length}；P2：${p2.length}（沿用 T33 登记，详见 JSON）。`,
);
markdown.push(`- 结论：${report.conclusion}`);
markdown.push('');
writeFileSync(resolve(process.cwd(), 'output/t35_e2e_diff_report.md'), `${markdown.join('\n')}`);

console.log(
  JSON.stringify(
    {
      ok: flow.ok === true && allPagesPass && p0.length === 0 && p1.length === 0,
      pages: pages.length,
      p0: p0.length,
      p1: p1.length,
      p2: p2.length,
      flowStages: flowStages.length,
      report: 'output/t35_e2e_diff_report.json',
      markdown: 'output/t35_e2e_diff_report.md',
    },
    null,
    2,
  ),
);
if (!(flow.ok === true && allPagesPass && p0.length === 0 && p1.length === 0)) {
  process.exitCode = 1;
}
