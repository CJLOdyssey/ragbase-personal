import { describe, expect, it } from 'vitest';
import { buildJobPlan, classifyFiles } from '../../scripts/ci_impact_audit.mjs';

describe('CI 影响面审计', () => {
  it('识别数据库、接口、前端和 CI 变更对应的检查范围', () => {
    const report = classifyFiles([
      'src/lib/db/migrations/0027_example.sql',
      'src/app/api/v1/knowledge-bases/route.ts',
      'src/app/(app)/knowledge-bases/page.tsx',
      '.github/workflows/ci.yml',
      'tests/integration/trash.integration.test.ts',
    ]);

    expect(report.labels).toContain('database');
    expect(report.labels).toContain('api');
    expect(report.labels).toContain('frontend');
    expect(report.labels).toContain('ci');
    expect(report.requiredChecks).toContain('migration');
    expect(report.requiredChecks).toContain('e2e');
    expect(report.affectedIntegration).toContain('tests/integration/trash.integration.test.ts');
    expect(report.verifyFiles).toContain('.github/workflows/ci.yml');
  });

  it('不把本地生成的 next-env.d.ts 当作可提交验证文件', () => {
    const report = classifyFiles(['next-env.d.ts']);

    expect(report.verifyFiles).not.toContain('next-env.d.ts');
  });

  it('文档变更不启动数据库、构建和浏览器测试', () => {
    const files = ['docs/ci/ci_optimization.md'];
    const classification = classifyFiles(files);
    const plan = buildJobPlan(files, classification);

    expect(plan.runStatic).toBe(false);
    expect(plan.runUnit).toBe(false);
    expect(plan.runIntegration).toBe(false);
    expect(plan.runMigration).toBe(false);
    expect(plan.runSecurity).toBe(false);
    expect(plan.runVisual).toBe(false);
    expect(plan.runE2e).toBe(false);
    expect(plan.runBuild).toBe(false);
  });

  it('前端变更启动单元、视觉、E2E 和构建，并按命中文件数收敛分片', () => {
    const files = ['src/app/(app)/dashboard/page.tsx'];
    const classification = classifyFiles(files);
    const plan = buildJobPlan(files, classification);

    expect(plan.runUnit).toBe(true);
    expect(plan.runVisual).toBe(true);
    expect(plan.runE2e).toBe(true);
    expect(plan.runBuild).toBe(true);
    expect(plan.e2eShards).toEqual([1, 2]);
  });

  it('迁移和接口变更启动对应数据库与集成检查', () => {
    const migrationFiles = ['src/lib/db/migrations/0099_example.sql'];
    const migrationPlan = buildJobPlan(migrationFiles, classifyFiles(migrationFiles));
    expect(migrationPlan.runMigration).toBe(true);
    expect(migrationPlan.runIntegration).toBe(true);
    expect(migrationPlan.integrationShards).toEqual([1, 2, 3, 4]);

    const apiFiles = ['src/app/api/v1/knowledge-bases/route.ts'];
    const apiPlan = buildJobPlan(apiFiles, classifyFiles(apiFiles));
    expect(apiPlan.runIntegration).toBe(true);
    expect(apiPlan.runE2e).toBe(true);
  });

  it('CI 工作流或 action 变更必须跑完整流水线验证自身', () => {
    const files = ['.github/workflows/ci.yml', '.github/actions/setup-ci/action.yml'];
    const plan = buildJobPlan(files, classifyFiles(files));

    expect(plan.runStatic).toBe(true);
    expect(plan.runUnit).toBe(true);
    expect(plan.runIntegration).toBe(true);
    expect(plan.runMigration).toBe(true);
    expect(plan.runSecurity).toBe(true);
    expect(plan.runVisual).toBe(true);
    expect(plan.runE2e).toBe(true);
    expect(plan.runBuild).toBe(true);
    expect(plan.fullPipeline).toBe(true);
    expect(plan.integrationShards).toEqual([1, 2, 3, 4]);
    expect(plan.e2eShards).toEqual([1, 2]);
  });
});
