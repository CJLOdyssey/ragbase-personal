# CI/CD 与发布规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-23
- 适用：GitHub Actions、构建产物、测试环境、生产发布与回滚
- 关联文档：`docs/git_workflow.md`、`docs/testing_standards.md`、`docs/architecture_and_deployment.md`、`docs/test_acceptance_and_runbook.md`、`docs/configuration_and_secrets_standard.md`

> 当前状态：`.github/workflows/ci.yml` 已建立并在 GitHub Actions 真实运行（2026-12-23）；Compose/systemd/Nginx 配置与部署、备份、恢复、回滚脚本已落地并完成本地 dry-run。生产部署仍须人类批准与提供资源，AI 不执行生产上线。

## 1. 原则

1. 本地只做改动相关定向测试；远程 CI 执行全量质量门禁，作为合并与发布依据。
2. 构建可复现：CI 使用 `npm ci`、提交的 `package-lock.json` 与锁定运行时，不使用浮动版本或 `latest`。
3. 生产发布必须由人类批准：获用户明确授权的会话内，由 Agent 执行 `scripts/deploy_prod.sh`（取 CI 构建产物）完成上线；AI 定时任务与任何无人值守流程不得自行部署生产或修改生产数据库。
4. 发布前的门禁、证据和回滚方案必须齐备；未通过门禁不得合并 `main`、打标签或部署。
5. 失败要显式暴露：CI 失败、迁移失败、健康检查失败或冒烟失败都阻止发布，并保留日志/报告。

## 1.1 推送节奏与结果获取（强制）

1. **一轮一推**：同一批改动（代码 + 文档 + 任务记录）本地全部改完、验证跑完，再合并成一次提交、推一次 `develop`；禁止边改边推、禁止一轮多次 push。历史教训（2026-12-27 实测）：83 次运行中 50 次失败，推送间隔中位 10.7 分钟、33 次短于 8 分钟；单轮 5 次 push 使该轮次中 25.1/40.2 分钟耗在等 CI。
2. **取结果不轮询**：推送后用 `gh run watch <run-id> --exit-status` 一次性等结果，禁止 `sleep` 循环探测。历史教训：一个会话内 `sleep` 累计 554 次 + `Wait` 88 次 ≈ 4.4 小时纯等待。
3. **红灯一次取全**：CI 红 → `gh run view <run-id> --log-failed` 一次抓全部失败日志 → 修一轮 → 再推一次；仍红则标 `blocked`（根因 + 下一步），不盲推、不复跑全套。
4. **基线**：CI 单轮目标 ≈10 分钟。当前实测 4–5 分钟（最长 job `visual` 约 256s），超出 10 分钟按流程回退（拆 job 或降范围），不得靠延长等待掩盖。
5. **分工**：截图与视觉基线在云主机执行；全量测试与重型构建只在 CI 或高配机器，2C/4GB 环境不跑 `next build`（实测必被 OOM Killed）。

## 2. 流水线触发与阶段

| 触发 | 触发条件 | 必跑阶段 | 产物/结果 |
|---|---|---|---|
| PR → `develop` | 功能/修复/文档等分支 PR | 配置校验、typecheck、lint、格式检查、单元测试、集成测试、构建 | PR 状态；失败禁止合并 |
| Push `develop` | 日常提交或 AI 定时任务推送 | 完整 CI：配置校验、静态检查、全量单元/集成测试、迁移副本、E2E、视觉基准完整性、安全扫描与构建 | CI 报告；失败时任务不得标 `done` |
| PR → `main` | `develop → main` 发布 PR 或 `hotfix → main` | 全量质量门禁：上述全部 + `release-gate` 汇总作业 | 发布候选证据；供用户合并 |
| `main` 合并后 | 发布 PR 合并 | 生成/校验版本与构建产物；**不自动部署生产** | 可回滚的发布包/制品与版本记录 |
| 手动发布工作流 | 用户批准且保护环境通过 | 备份 → 迁移 → 部署 → 健康检查 → 冒烟 | 部署记录；失败自动停止并保留现状 |

T37 必须提供并通过以下 npm 脚本（T01 先建立基础脚本，T37 补齐/固定）：

```text
dev、build、start、lint、typecheck、format:check、
test:unit、test:integration、test:e2e、test:visual、db:migrate、config:check
```

阶段说明：

1. **配置校验**：运行 `config:check`，使用占位符/测试值，确认缺失或非法配置会失败且不打印真实值。
2. **静态检查**：`npm run typecheck`、`npm run lint`、`npm run format:check` 全部通过。
3. **单元测试**：CI 运行全量单元测试；禁止仅跑变动文件。
4. **集成测试**：CI 启动 PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2 测试服务，执行迁移与接口/队列/权限测试；测试数据与生产隔离。
5. **E2E 与视觉回归**：发布门禁运行全量 E2E；视觉回归使用 T17 基准与 UI 验收脚本，阈值按 `docs/ui_fidelity_and_acceptance.md`，不得自动修改阈值。
6. **迁移测试**：在全新库与含数据副本上执行迁移，验证表、约束、HNSW 索引与回滚/前滚说明。
7. **安全扫描**：依赖漏洞审计、密钥/敏感信息扫描和关键安全测试；结果不得含真实密钥。
8. **构建**：`npm run build` 成功，检查产物不含服务端密钥；保存构建日志与版本信息。

## 3. CI 环境与 Secrets

- CI 使用独立的测试数据库/Redis/存储与测试 SMTP sink；禁止连接生产资源。
- GitHub Actions Secrets 仅注入必需变量；PR 来自 fork 时不暴露 secrets；日志禁止输出环境变量、请求头、Cookie、Key、验证码。
- 生产部署使用 GitHub Environment（如 `production`）与人工审批；只有受保护分支和批准工作流可访问生产 secrets。
- 依赖安装只使用 `npm ci`；缓存只缓存 npm 下载与构建依赖，不缓存 secrets 或生产数据。
- 测试报告、覆盖率、构建产物按需上传为 artifact；包含用户内容/截图的 artifact 设置合理保留期且不公开。

## 4. 分支保护与必需检查

现状：`main` 已开启 PR、禁直推、禁强推、禁删除、线性历史与对话解决；`develop` 允许直接推送但禁强推/删除。

已落地（2026-12-23）：

- `main` 已增加 required status checks，上下文为：`static`、`unit`、`security`、`integration`、`migration`、`e2e`、`visual`、`build`、`release-gate`（`strict=true`，要求 PR 分支与 `main` 同步）；保留 PR、禁直推、禁强推、禁删除、线性历史与对话解决。
- `develop` 推送触发同一工作流的全部 CI 作业；保留直接推送能力与禁强推/禁删除，不将单账号无法自审的批准数设为阻塞。
- 分支保护不因单一账号自审限制而被关闭；人工发布确认仍需保留。

### 4.1 当前 GitHub Actions 作业

工作流：`.github/workflows/ci.yml`（`push`/`pull_request` 到 `develop`、`main`，支持 `workflow_dispatch`；`permissions: contents: read`；PR 并发取消）。

| Job | 内容 |
|---|---|
| `static` | `npm ci`、`config:check`（有效测试配置 + 占位符生产配置应拒绝）、`typecheck`、`lint`、`format:check` |
| `unit` | 全量 `npm run test:unit` |
| `security` | `license:check`、`npm audit --omit=dev --audit-level=high`、密钥/注入面扫描单测 |
| `integration` | 服务容器 `pgvector/pgvector:1.0.0-pg19` + Redis 8.12.2（64 DB），创建 `vector` 扩展、迁移并运行全量 `test:integration` |
| `migration` | 全新官方 PostgreSQL 19 + pgvector 1.0.0 库连续迁移两次，断言 27 张表与 `chunks_embedding_hnsw_idx`（`USING hnsw` + `halfvec_cosine_ops`），再跑迁移集成测试 |
| `e2e` | 官方数据库 + Redis + Playwright Chromium，迁移、构建并运行 `playwright test` 全量 E2E，失败上传截图/trace artifact |
| `visual` | 用锁定 Playwright 重新采集 284 张原型基准并运行 `npm run test:visual` 校验原型 SHA-256、PNG 尺寸/字节/哈希与收口报告（若存在） |
| `build` | `npm run build` 并检查 `.next` 不含 `.env*`/私钥文件 |
| `release-gate` | 仅 PR 目标为 `main` 时运行，依赖以上全部作业 |

真实运行记录（2026-12-23）：最新提交 `0d82adf` 的 push `develop` 运行 [51252854885](https://github.com/CJLOdyssey/ragbase-personal/actions/runs/51252854885) 完成，`static`/`unit`/`security`/`integration`/`migration`/`e2e`/`visual`/`build` 全部 success；`release-gate` 在 push 事件按条件 skipped，仅在 PR→`main` 运行时生效。此前运行 `51251631595`、`51252383332` 分别暴露 test:integration 模块加载前缺 `TEST_DATABASE_URL` 与 migration 测试库名未含 `test`，已由 `8c3ed57`、`0d82adf` 修复；无故障被忽略或绕过。证据见 `output/t37_ci_deployment_report.json` 与 `output/t37_ci_run_51252854885_jobs.json`。

CI 不需要也不配置真实生产 secrets：测试凭据为 workflow 内临时非敏感值，`config/.env.local` 仅在 runner 临时生成并 `chmod 600`，不缓存、不上传、不连接生产。真实模型 Key、阿里云 OSS/SMTP 等生产或联调凭据仍由人类通过受控环境注入，不进入 GitHub Actions 日志。生产手动发布 workflow 与 GitHub `production` Environment 审批由人类创建/确认（AI 不创建或修改生产部署工作流权限），本仓库仅提供可在受控主机执行的部署脚本。

### 4.2 部署配置文件与脚本

| 路径 | 用途 |
|---|---|
| `config/docker-compose.yml` | 单机 staging 栈：`pgvector/pgvector:1.0.0-pg19`、`redis:8.12.2`、`node:22.24.0-bookworm-slim` 运行 web/import-worker/cleanup-worker/backup-worker 与按需 trash-cleanup；镜像固定、数据库/Redis 仅绑定 127.0.0.1 |
| `config/nginx.conf` | Nginx 1.30.9 `conf.d` 片段：HTTP→HTTPS 301、TLS、`client_max_body_size 30m`、`/api/` 关闭 `proxy_buffering`/缓存并保留 SSE 超时与转发头 |
| `config/ragbase-*.service` / `.timer` | systemd 单元：web、import/cleanup/backup Worker、每日 `trash:cleanup`、每日 PostgreSQL+配置备份；Worker 设置 `NODE_OPTIONS=--conditions=react-server` |
| `scripts/deploy_release.sh` | 生产布局发布：配置校验 → 备份 → `git archive` 干净提交到 `releases/<timestamp>` → `npm ci`/`build` → `db:migrate` → 原子切换 `current` → 重启服务 → 健康检查，失败自动回滚（人工批准后执行） |
| `scripts/backup_database.sh` | `pg_dump --format=custom` + `pg_restore --list` 校验 + 配置副本（600，不打印内容），默认保留 30 天；支持 `--dry-run` |
| `scripts/restore_database.sh` | 停服 → 先做安全备份 → `pg_restore --clean --if-exists` → 前滚迁移 → 启服 → 健康检查；实际执行必须 `--confirm`，支持 `--dry-run` |
| `scripts/rollback_release.sh` | 切回上一发布目录/指定目录、重启服务并健康检查；不自动逆转迁移；支持 `--dry-run` |
| `scripts/deployment_dry_run.sh` | 测试环境 dry-run：Shell 语法、Nginx 语法（1.18 本地临时适配 `http2 on`/端口，目标 1.30.9 静态断言）、systemd verify、配置静态断言、备份/恢复/回滚/发布 dry-run 与秘密脱敏检查 |

部署脚本不得打印配置值；dry-run 不写文件、不连接数据库、不改符号链接/服务。生产执行前仍需人类提供服务器、域名/DNS/TLS、OSS、PostgreSQL、Redis 与备份存储并确认分支保护/Secrets/Environment。

## 5. 版本与发布包

- 应用版本遵循语义化版本；`package.json` 的 `version` 与 Git tag `vX.Y.Z` 一致；公开上线使用 `v1.0.0`。
- 发布包必须包含：锁文件、构建产物、迁移文件、部署/回滚脚本说明、配置模板变更、发布摘要。
- 每次发布生成发布摘要：版本、提交、变更范围、迁移与配置变化、验证证据、已知限制、回滚方式；写入 GitHub Release/发布 PR，并在任务队列执行记录登记。
- 禁止发布未提交的工作区改动、临时构建或未锁定依赖；禁止复用被覆盖的发布目录。

## 6. 生产部署流程

部署目标布局遵循 `docs/architecture_and_deployment.md`：

```text
/opt/ragbase/
├── releases/<timestamp>/
├── shared/config.env
└── current -> releases/<timestamp>
```

步骤：

1. 人工批准发布；确认 `main` 提交、CI 全量门禁通过、发布摘要与回滚计划齐备。
2. 备份生产 PostgreSQL 与关键配置（`shared/config.env` 不打印内容）；确认备份可读。
3. 解压/放置新版本到 `releases/<timestamp>/`，安装生产依赖并构建（使用锁文件，不携带开发密钥）。
4. 执行数据库迁移（先测试环境验证，生产备份后执行）；失败立即停止部署并保持旧版本运行/恢复。
5. 切换 `current` 软链，重新加载/重启 `web` 与 `worker`；Nginx 配置变更时校验后 reload。
6. 检查 `/api/v1/health`、启动日志、数据库/Redis/OSS/SMTP/模型配置状态；失败回滚到上一版本。
7. 执行冒烟：邮箱登录、建库、上传小文件、等待索引、问答、模型测试、回收站、站点配置（按上线手册）。
8. 观察至少 30 分钟：5xx、队列堆积、模型失败率、SMTP 失败、内存/磁盘；记录发布结果与任何异常。

## 7. 回滚与热修复

- 代码回滚：切换 `current` 到上一发布目录，重启 `web`/`worker`，执行健康检查与核心冒烟；旧发布目录与锁文件必须保留。
- 数据库迁移必须向后兼容一个发布周期；禁止未经评估直接运行逆向删列脚本。数据损坏时按 `docs/test_acceptance_and_runbook.md` 的恢复流程处理，并记录数据丢失范围。
- 若回滚后新版本已写入不兼容数据，先关闭入口/降级相关功能，再评估修复或恢复备份，不扩大损坏。
- 热修复流程遵循 `docs/git_workflow.md`：`hotfix/<slug>` → `main` PR → 新补丁标签 → 回合 `develop`；仍需 CI 与发布门禁，不因紧急而跳过验证（可缩小范围但需记录理由）。

## 8. 发布门禁清单

- [ ] 全部正式开发规范（见 README 文档索引）与代码一致；变更已有决策/文档记录。
- [ ] CI 全量门禁通过；无未处理失败或 flaky 阻塞项。
- [ ] P0 成功/失败/边界验收通过；安全回归通过。
- [ ] UI 逐页视觉验收达标（P0/P1 清零，阈值未篡改）。
- [ ] AI 评测达标或未达标原因已如实记录并获得人类接受（T36/T38）。
- [ ] 数据库迁移测试通过，生产备份完成，回滚方案明确。
- [ ] 配置校验通过，生产密钥已轮换且未入库，敏感信息扫描通过。
- [ ] 域名/HTTPS/ICP/隐私政策/用户协议/Logo/监控告警已由人类确认。
- [ ] 人工批准发布；发布后健康检查、冒烟与 30 分钟观察完成。

## 9. AI 定时任务约束

- 每次推送 `develop` 后由 CI 验证；CI 失败时本次任务不得标 `done`，需在任务队列记录失败链接/日志摘要并修复或标 `blocked`。
- AI 不得创建/修改生产部署工作流权限、生产 secrets、DNS、ICP 或直接操作生产数据库；这些属于人类操作。
- 发布 PR 与标签仅由人类在门禁满足后批准/合并；AI 可准备发布摘要、候选证据和脚本，但不得伪造审批或部署成功。