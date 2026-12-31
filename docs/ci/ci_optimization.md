# CI 优化机制

本文记录 `develop` 分支 CI 的分层、预检、分片、缓存、重试、失败分类和耗时报告机制。目标是减少低级问题触发整轮重型任务，并让失败原因和耗时可追踪。

## 1. 流水线分层

```text
preflight（影响面审计 + 静态门禁）
  ├─ unit（仅命中单元测试或源码变更）
  ├─ security（仅依赖、许可证或安全扫描相关变更）
  ├─ integration（仅接口、数据库、后端源码或命中集成测试时）
  ├─ migration（仅迁移文件变更）
  ├─ build（E2E、前端、依赖或构建配置变更）
  │   └─ e2e（仅前端、接口或命中 E2E 时）
  └─ visual（仅前端、设计令牌或视觉相关变更）

collect-durations → ci-summary
```

`preflight` 负责：

- 影响面审计；
- 配置校验；
- TypeScript；
- ESLint；
- Prettier；
- 设计令牌；
- 删除接口、删除表等残留引用检查；
- 输出各重型 job 是否需要运行、定向测试文件和动态分片数。

文档等不影响代码、测试、构建和安全的变更不会启动数据库、E2E、视觉或构建。`preflight` 失败时，重型 job 也不会启动。若源码变更没有映射到定向测试，CI 会回退到对应全量测试，避免因映射遗漏漏测。

## 2. 本地提交前预检

```bash
npm run preflight
```

该命令会：

1. 读取当前工作区变更；
2. 生成 `output/ci/local-preflight.json`；
3. 检查删除接口、删除表后的残留引用；
4. 对代码变更调用 `scripts/fast_verify.sh`，执行定向类型、Lint、格式和测试；
5. 没有代码变更时跳过定向测试。

只跑静态检查：

```bash
npm run preflight -- --no-tests
```

影响面审计也可以单独执行：

```bash
npm run ci:impact -- --working-tree --output output/ci/impact-report.json
```

## 3. 影响面审计

`scripts/ci_impact_audit.mjs` 根据变更路径输出：

- `labels`：`ci`、`database`、`api`、`frontend`、`design-tokens` 等；
- `requiredChecks`：需要执行的检查；
- `affectedUnit`、`affectedIntegration`、`affectedE2e`、`affectedVisual`；
- `verifyFiles`：本地定向检查文件；
- `jobPlan`：`runStatic`、`runUnit`、`runIntegration`、`runMigration`、`runSecurity`、`runBuild`、`runE2e`、`runVisual`，以及 `integrationShards`、`e2eShards`；
- `blockers`：删除接口或删除表后仍被当前代码、测试、脚本或工作流引用的问题。

`jobPlan` 会写入 GitHub Actions `outputs`，供后续 job 的 `if` 和动态 `matrix` 使用。命中的测试文件少于默认分片数时，分片数会收敛到实际文件数，避免启动没有测试的数据库容器。

`.github/workflows/` 或 `.github/actions/` 自身变更时 `fullPipeline=true`：所有 job 都会运行，定向测试清单被清空并回退到全量分片，确保改动后的工作流至少被完整验证一次。

审计会识别：

- `src/app/api/v1/**/route.ts` 被删除后，旧路径是否仍被引用；
- 新迁移执行 `DROP TABLE` 后，旧表名是否仍被测试、脚本、工作流或当前源码引用。

迁移历史、回填测试、明确断言“旧接口已不存在”的守卫测试属于允许范围。

## 4. 测试分片

集成测试和 E2E 都按文件粒度分配，避免 Vitest 或 Playwright 切断串行链。

```bash
npm run ci:shard -- --type integration --count 4 --shard 1
npm run ci:shard -- --type e2e --count 2 --shard 1

# 只对影响面审计命中的文件分片；不传 --files 时扫描全量文件
npm run ci:shard -- --type integration --count 4 --shard 1 --files 'tests/integration/a.test.ts,tests/integration/b.test.ts'
```

分片算法：

1. 优先读取 `output/ci/durations/test_durations.json` 中的真实耗时；
2. 没有历史数据时，按文件大小、测试数量和测试类型估算；
3. 使用贪心装箱把最慢文件分配给当前负载最低的分片；
4. 输出每个分片的文件列表和预估耗时。

CI 会在 `collect-durations` job 中合并 Vitest/Playwright JSON 报告，并通过 Actions cache 保存到 `output/ci/durations/`。后续运行优先使用真实耗时。

## 5. 构建产物复用

`build` job 只执行一次生产构建，并上传 `next-build.tgz`。E2E 分片下载并解压该产物，不再各自重复执行 `next build`。

构建 job 同时缓存 `.next/cache`，用于后续构建加速。

## 6. 公共环境初始化

`.github/actions/setup-ci/action.yml` 统一处理：

- checkout；
- Node.js 与 npm 缓存；
- `npm ci`；
- PostgreSQL 扩展和 `config/.env.local`；
- 数据库迁移；
- Playwright 浏览器缓存与安装。

各 job 只声明自己的数据库、迁移和浏览器需求，避免重复维护环境变量和初始化脚本。

## 7. 失败分类与重试

所有测试命令通过 `scripts/ci_run_job.sh` 执行。脚本记录：

- job 名称；
- 开始和结束时间；
- 原始日志；
- 退出码；
- 分类结果；
- 最后 30 行日志。

分类包括：

| 分类 | 是否自动重试 |
|---|---:|
| `transient` | 是，最多一次 |
| `static-format` | 否 |
| `lint` | 否 |
| `typecheck` | 否 |
| `database` | 否 |
| `visual` | 否 |
| `security` | 否 |
| `e2e` | 否 |
| `test-assertion` | 否 |
| `unknown` | 否 |

只有网络、镜像拉取、浏览器启动、资源临时不可用等基础设施错误允许重试一次。业务断言、迁移、类型、格式和视觉差异不自动重试。

## 8. 耗时报告

`ci-summary` job 下载所有 `ci-reports-*` 产物，运行：

```bash
npm run ci:report -- --input output/ci/artifacts --output output/ci/summary.json
```

生成：

- `output/ci/summary.json`；
- `output/ci/summary.md`；
- 失败分类计数；
- 最慢 job Top 10；
- 每个 job 的耗时和状态。

## 9. 并发策略

- PR：同分支新推送取消旧 run；
- `develop`：连续推送时取消旧 run，避免排队空跑；
- `main`：不取消，保留发布和审计历史。

## 10. 本地与 CI 的边界

- 本地云主机内存有限，不跑全量集成、E2E 或生产构建；
- 本地只跑影响面审计、定向单测、定向集成和必要的静态检查；
- 全量分片、E2E、视觉、构建和安全扫描由 CI 执行；
- 集成测试仍使用单 worker 和共享测试库锁，避免并行窗口争抢数据库。
