# CI/CD、验收与运维

> **一句话**：CI/CD、发布、验收场景与测试用例集的唯一事实源（四卷合订）。
>
> **读法**：改流水线/发布流程 → 卷一；验收场景、故障预案、上线清单 → 卷二；用例编写规范与用例集 → 卷三；线上执行清单与契约扫描 → 卷四。
>
> **红线（不可违反）**：
> 1. UI 改动必须有改前/改后截图并经用户拍板，未拍板不算验收。
> 2. 生产不在服务器上构建，只发布 CI 产物。
> 3. 回滚路径必须实测可执行，不能只写在文档里。
> 4. P0/P1 缺陷清零才可发布。


本文件是流水线、发布、回滚、验收场景与测试用例集的**唯一事实源**，由原 `ci_cd_and_release_standard`、`test_acceptance_and_runbook`、`enterprise_test_case_spec_v2`、`online_test_cases_v1` 合并而成。

| 问题 | 卷 |
|---|---|
| 流水线阶段、必需检查、发布包、生产部署、回滚、发布门禁 | 卷一（**发布权威卷**） |
| 验收场景、AI 评测验收、性能兼容、故障预案、上线清单 | 卷二 |
| 用例编写规范、需求追踪矩阵、准入准出、企业级用例集 | 卷三（**用例规范与用例集**） |
| 线上黑盒/白盒执行清单、禅道字段映射、契约扫描批次 | 卷四（**执行清单**） |

卷二的测试分层与部署步骤与卷一、工程规范卷四重复，以对应权威卷为准。

<!-- source: docs/platform/delivery.md -->
## 1. CI/CD 与发布（原 ci_cd_and_release_standard.md）


- 状态：生效
- 更新日期：2026-12-23
- 适用：GitHub Actions、构建产物、测试环境、生产发布与回滚
- 关联文档：`docs/engineering/engineering.md`、`docs/platform/architecture.md`、`docs/platform/delivery.md`

> 当前状态：`.github/workflows/ci.yml` 已建立并在 GitHub Actions 真实运行；Compose/systemd/Nginx 配置与部署、备份、恢复、回滚脚本已落地并完成 dry-run。2026-12-29 经人类授权完成生产发布（`develop@ba8e98d`，release `20261229T093052Z`，`BUILD_ID=l8FcIIPOvh4s51L3L7tqd`，迁移 23/23）与密钥轮换，生产冒烟 30/30，详见 `docs/releases/release_log.md` 第 3 节；AI 定时任务与任何无人值守流程仍不得自行部署生产或修改生产数据库。

### 1. 原则

1. 本地只做改动相关定向测试；远程 CI 执行全量质量门禁，作为合并与发布依据。
2. 构建可复现：CI 使用 `npm ci`、提交的 `package-lock.json` 与锁定运行时，不使用浮动版本或 `latest`。
3. 生产发布必须由人类批准：获用户明确授权的会话内，由 Agent 执行 `scripts/deploy_prod.sh`（取 CI 构建产物）完成上线；AI 定时任务与任何无人值守流程不得自行部署生产或修改生产数据库。
4. 发布前的门禁、证据和回滚方案必须齐备；未通过门禁不得合并 `main`、打标签或部署。
5. 失败要显式暴露：CI 失败、迁移失败、健康检查失败或冒烟失败都阻止发布，并保留日志/报告。

### 1.1 推送节奏与结果获取（强制）

1. **一轮一推**：同一批改动（代码 + 文档 + 任务记录）本地全部改完、验证跑完，再合并成一次提交、推一次 `develop`；禁止边改边推、禁止一轮多次 push。历史教训（2026-12-27 实测）：83 次运行中 50 次失败，推送间隔中位 10.7 分钟、33 次短于 8 分钟；单轮 5 次 push 使该轮次中 25.1/40.2 分钟耗在等 CI。
2. **取结果不轮询**：推送后用 `gh run watch <run-id> --exit-status` 一次性等结果，禁止 `sleep` 循环探测。历史教训：一个会话内 `sleep` 累计 554 次 + `Wait` 88 次 ≈ 4.4 小时纯等待。
3. **红灯一次取全**：CI 红 → `gh run view <run-id> --log-failed` 一次抓全部失败日志 → 修一轮 → 再推一次；仍红则标 `blocked`（根因 + 下一步），不盲推、不复跑全套。
4. **基线**：CI 单轮目标 ≈10 分钟。当前实测 4–5 分钟（最长 job `visual` 约 256s），超出 10 分钟按流程回退（拆 job 或降范围），不得靠延长等待掩盖。
5. **分工**：截图与视觉基线在云主机执行；全量测试与重型构建只在 CI 或高配机器，2C/4GB 环境不跑 `next build`（实测必被 OOM Killed）。

### 2. 流水线触发与阶段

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
test:unit、test:integration、test:e2e、test:visual、test:component、db:migrate、config:check
```

阶段说明：

1. **配置校验**：运行 `config:check`，使用占位符/测试值，确认缺失或非法配置会失败且不打印真实值。
2. **静态检查**：`npm run typecheck`、`npm run lint`、`npm run format:check` 全部通过。
3. **单元测试**：CI 运行全量单元测试；禁止仅跑变动文件。
4. **集成测试**：CI 启动 PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2 测试服务，执行迁移与接口/队列/权限测试；测试数据与生产隔离。
5. **E2E 与视觉回归**：发布门禁运行全量 E2E；视觉回归使用 T17 基准与 UI 验收脚本，阈值按 `docs/ui/ui.md`，不得自动修改阈值。
6. **迁移测试**：在全新库与含数据副本上执行迁移，验证表、约束、HNSW 索引与回滚/前滚说明。
7. **安全扫描**：依赖漏洞审计、密钥/敏感信息扫描和关键安全测试；结果不得含真实密钥。
8. **构建**：`npm run build` 成功，检查产物不含服务端密钥；保存构建日志与版本信息。

### 3. CI 环境与 Secrets

- CI 使用独立的测试数据库/Redis/存储与测试 SMTP sink；禁止连接生产资源。
- GitHub Actions Secrets 仅注入必需变量；PR 来自 fork 时不暴露 secrets；日志禁止输出环境变量、请求头、Cookie、Key、验证码。
- 生产部署使用 GitHub Environment（如 `production`）与人工审批；只有受保护分支和批准工作流可访问生产 secrets。
- 依赖安装只使用 `npm ci`；缓存只缓存 npm 下载与构建依赖，不缓存 secrets 或生产数据。
- 测试报告、覆盖率、构建产物按需上传为 artifact；包含用户内容/截图的 artifact 设置合理保留期且不公开。

### 4. 分支保护与必需检查

现状：`main` 已开启 PR、禁直推、禁强推、禁删除、线性历史与对话解决；`develop` 允许直接推送但禁强推/删除。

已落地（2026-12-23）：

- `main` 已增加 required status checks，上下文为：`static`、`unit`、`security`、`integration`、`migration`、`e2e`、`visual`、`build`、`release-gate`（`strict=true`，要求 PR 分支与 `main` 同步）；保留 PR、禁直推、禁强推、禁删除、线性历史与对话解决。
- `develop` 推送触发同一工作流的全部 CI 作业；保留直接推送能力与禁强推/禁删除，不将单账号无法自审的批准数设为阻塞。
- 分支保护不因单一账号自审限制而被关闭；人工发布确认仍需保留。

#### 4.1 当前 GitHub Actions 作业

工作流：`.github/workflows/ci.yml`（`push`/`pull_request` 到 `develop`、`main`，支持 `workflow_dispatch`；`permissions: contents: read`；PR 并发取消）。

| Job | 内容 |
|---|---|
| `static` | `npm ci`、`config:check`（有效测试配置 + 占位符生产配置应拒绝）、`typecheck`、`lint`、`format:check` |
| `unit` | 全量 `npm run test:unit` |
| `security` | `license:check`、`npm audit --omit=dev --audit-level=high`、密钥/注入面扫描单测 |
| `integration` | 服务容器 `pgvector/pgvector:1.0.0-pg19` + Redis 8.12.2（64 DB），创建 `vector` 扩展、迁移并运行全量 `test:integration` |
| `migration` | 全新官方 PostgreSQL 19 + pgvector 1.0.0 库连续迁移两次，断言 28 张表与 `chunks_embedding_hnsw_idx`（`USING hnsw` + `halfvec_cosine_ops`），再跑迁移集成测试 |
| `e2e` | 官方数据库 + Redis + Playwright Chromium，迁移、构建并运行 `playwright test` 全量 E2E，失败上传截图/trace artifact |
| `visual` | 按 `docs/engineering/visual_testing_strategy.md` 执行：先校验基线完整性（manifest 指纹、PNG 尺寸/字节/哈希、`status=signed`），再对同机 base-vs-head 做差分（CI 不直比入库 golden，避免字体/DPR/时区跨环境假红）；原型资产不入库。L1 组件 Showcase（`npm run test:component`）仅在云主机同机运行与人工看图，不新增 CI job、不做跨环境快照直比 |
| `build` | `npm run build` 并检查 `.next` 不含 `.env*`/私钥文件 |
| `release-gate` | 仅 PR 目标为 `main` 时运行，依赖以上全部作业 |

真实运行记录（2026-12-29，批次 12 收尾）：最新提交 `ba8e98d` 的 push `develop` 运行 [52489650755](https://github.com/CJLOdyssey/ragbase-personal/actions/runs/52489650755) 全部 success（`static`/`unit`/`security`/`integration (1/4..4/4)`/`migration`/`e2e (1/2)`/`e2e (2/2)`/`visual`（含同机 base-vs-head 差分 5m49s）/`build`），`release-gate` 在 push 事件按条件 skipped，仅在 PR→`main` 运行时生效。
`build` 产物 `next-build`（103MB，`BUILD_ID=l8FcIIPOvh4s51L3L7tqd`）自批次 12 起携带 `.next`、完整 `src`、`package.json`、`next.config.ts`（Worker 以 tsx 运行 `src/workers/*`，必须随构建同步完整源码）。该产物已于 2026-12-29 部署生产（release `20261229T093052Z`）。
同批本地复验：`scripts/deployment_dry_run.sh` 退出码 0；在干净克隆中用 `scripts/release_one_click.sh --dry-run` 完成「选定 run → 下载产物 → 校验 BUILD_ID → 解包替换 `.next`」全流程；实发后 `release_one_click.sh` 完成真实部署与线上 BUILD_ID 比对；`npm run config:check` 测试配置通过、占位生产配置被拒绝。
此前 2026-12-29 提交 `ec0a5ed` 的运行 `52472596460`、2026-12-23 提交 `0d82adf` 的运行 `51252854885` 同样全绿。证据见 `output/t37_ci_deployment_report.json`、`output/t37_ci_run_52472596460_jobs.json`、`tmp/t38_release_one_click.log`。

CI 不需要也不配置真实生产 secrets：测试凭据为 workflow 内临时非敏感值，`config/.env.local` 仅在 runner 临时生成并 `chmod 600`，不缓存、不上传、不连接生产。真实模型 Key、阿里云 OSS/SMTP 等生产或联调凭据仍由人类通过受控环境注入，不进入 GitHub Actions 日志。生产手动发布 workflow 与 GitHub `production` Environment 审批由人类创建/确认（AI 不创建或修改生产部署工作流权限），本仓库仅提供可在受控主机执行的部署脚本。

#### 4.2 部署配置文件与脚本

| 路径 | 用途 |
|---|---|
| `config/docker-compose.yml` | 单机 staging 栈：`pgvector/pgvector:1.0.0-pg19`、`redis:8.12.2`、`node:22.24.0-bookworm-slim` 运行 web/import-worker/cleanup-worker/backup-worker 与按需 trash-cleanup；镜像固定、数据库/Redis 仅绑定 127.0.0.1 |
| `config/nginx.conf` | Nginx 1.30.9 `conf.d` 片段：HTTP→HTTPS 301、TLS、`client_max_body_size 30m`、`/api/` 关闭 `proxy_buffering`/缓存并保留 SSE 超时与转发头 |
| `config/ragbase-*.service` / `.timer` | systemd 单元：web、import/cleanup/backup Worker、每日 `trash:cleanup`、每日 PostgreSQL+配置备份；Worker 设置 `NODE_OPTIONS=--conditions=react-server` |
| `scripts/deploy_release.sh` | 生产布局发布：配置校验 → 备份 → `git archive` 干净提交到 `releases/<timestamp>` → `npm ci`/`build` → `db:migrate` → 原子切换 `current` → 重启服务 → 健康检查，失败自动回滚（人工批准后执行） |
| `scripts/backup_database.sh` | `pg_dump --format=custom` + `pg_restore --list` 校验 + 配置副本（600，不打印内容），默认保留 30 天；支持 `--dry-run` |
| `scripts/restore_database.sh` | 停服 → 先做安全备份 → `pg_restore --clean --if-exists` → 前滚迁移 → 启服 → 健康检查；实际执行必须 `--confirm`，支持 `--dry-run` |
| `scripts/rollback_release.sh` | 切回上一发布目录/指定目录、重启服务并健康检查；不自动逆转迁移；支持 `--dry-run` |
| `scripts/deploy_prod.sh` | 生产发布会话执行脚本（需人类批准）：本地打包 `.next`+完整 `src`+`package.json`+`next.config.ts` → 远端解包前清理旧 `.next`/`src` → `check_config` → 迁移前 `backup_database` → `db_migrate` → `current.next` + `mv -Tf` 原子切换 → 重启并检查 web/import/cleanup/backup 四个 systemd 单元 |
| `scripts/release_one_click.sh` | 本地一键发布：要求工作树干净且与 `origin/develop` 一致 → 选定当前 HEAD 的绿色 CI run → `gh run download` 取 `next-build`（失败重试一次）→ 校验 `BUILD_ID` → 解包替换 `.next`（`SKIP_BUILD=1`）→ 调用 `deploy_prod.sh` → 线上 `BUILD_ID` 比对与健康检查；`--dry-run` 只校验不部署 |
| `scripts/build_prod.sh` | 小内存本机构建（改名替代删除、1400 MiB 堆上限、日志落盘 `tmp/build.log`，约 10–12 分钟）；CI 产物可用时不走此路径 |
| `scripts/check_tls_expiry.sh` | TLS 证书到期巡检：默认 `ragbase.odopen.top:443`，退出码 0=>30 天、2=≤30 天、3=≤7 天、1=读取失败 |
| `scripts/deployment_dry_run.sh` | 测试环境 dry-run：Shell 语法与可执行位（含上述 4 个脚本）、Nginx 语法（1.18 本地临时适配 `http2 on`/端口，目标 1.30.9 静态断言）、systemd verify（断言 `/opt/ragbase-node/bin/npm` 与 `NODE_OPTIONS=--conditions=react-server`）、配置静态断言（CI 打包行、deploy_prod 四单元/配置校验/迁移前备份/原子切换、release_one_click 产物校验、build_prod 堆限制、TLS 阈值）、备份/恢复/回滚/发布 dry-run 与秘密脱敏检查 |

部署脚本不得打印配置值；dry-run 不写文件、不连接数据库、不改符号链接/服务。生产执行前仍需人类提供服务器、域名/DNS/TLS、OSS、PostgreSQL、Redis 与备份存储并确认分支保护/Secrets/Environment。

### 5. 版本与发布包

- 应用版本遵循语义化版本；`package.json` 的 `version` 与 Git tag `vX.Y.Z` 一致；公开上线使用 `v1.0.0`。
- 发布包必须包含：锁文件、构建产物、迁移文件、部署/回滚脚本说明、配置模板变更、发布摘要。
- 每次发布生成发布摘要：版本、提交、变更范围、迁移与配置变化、验证证据、已知限制、回滚方式；写入 GitHub Release/发布 PR，并在任务队列执行记录登记。
- 禁止发布未提交的工作区改动、临时构建或未锁定依赖；禁止复用被覆盖的发布目录。

### 6. 生产部署流程

部署目标布局遵循 `docs/platform/architecture.md`：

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

### 7. 回滚与热修复

- 代码回滚：切换 `current` 到上一发布目录，重启 `web`/`worker`，执行健康检查与核心冒烟；旧发布目录与锁文件必须保留。
- 数据库迁移必须向后兼容一个发布周期；禁止未经评估直接运行逆向删列脚本。数据损坏时按 `docs/platform/delivery.md` 的恢复流程处理，并记录数据丢失范围。
- 若回滚后新版本已写入不兼容数据，先关闭入口/降级相关功能，再评估修复或恢复备份，不扩大损坏。
- 热修复流程遵循 `docs/engineering/engineering.md`：`hotfix/<slug>` → `main` PR → 新补丁标签 → 回合 `develop`；仍需 CI 与发布门禁，不因紧急而跳过验证（可缩小范围但需记录理由）。

### 8. 发布门禁清单

- [ ] 全部正式开发规范（见 README 文档索引）与代码一致；变更已有决策/文档记录。
- [ ] CI 全量门禁通过；无未处理失败或 flaky 阻塞项。
- [ ] P0 成功/失败/边界验收通过；安全回归通过。
- [ ] UI 逐页视觉验收达标（P0/P1 清零，阈值未篡改）。
- [ ] AI 评测达标或未达标原因已如实记录并获得人类接受（T36/T38）。
- [ ] 数据库迁移测试通过，生产备份完成，回滚方案明确。
- [ ] 配置校验通过，生产密钥已轮换且未入库，敏感信息扫描通过。
- [ ] 域名/HTTPS/ICP/隐私政策/用户协议/Logo/监控告警已由人类确认。
- [ ] 人工批准发布；发布后健康检查、冒烟与 30 分钟观察完成。

### 9. AI 定时任务约束

- 每次推送 `develop` 后由 CI 验证；CI 失败时本次任务不得标 `done`，需在任务队列记录失败链接/日志摘要并修复或标 `blocked`。
- AI 不得创建/修改生产部署工作流权限、生产 secrets、DNS、ICP 或直接操作生产数据库；这些属于人类操作。
- 发布 PR 与标签仅由人类在门禁满足后批准/合并；AI 可准备发布摘要、候选证据和脚本，但不得伪造审批或部署成功。
<!-- source: docs/platform/delivery.md -->
## 2. 验收与运维手册（原 test_acceptance_and_runbook.md）


- 日期：2026-12-22
- 适用：个人版公开网站
- 原则：每个 P0 需求至少覆盖成功场景、失败场景和关键边界；上线前必须完成定向测试与验收清单，不用“能打开页面”代替验收。

### 1. 测试分层

| 层级 | 工具 | 范围 | 运行时机 |
|---|---|---|---|
| 静态检查 | TypeScript / ESLint | 类型、规范、未使用变量 | 每次提交 |
| 单元测试 | Vitest 5.1.2 | 分块、检索融合、权限判断、配额、状态机、加解密 | 每次改动相关模块 |
| 接口测试 | Vitest + 测试数据库 | 认证、知识库、导入任务、模型服务、备份（个人设置范围） | 每次改动相关 API |
| E2E | Playwright 1.66.1 | 登录、建库、导入、问答、模型配置、回收站、Logo 替换 | UI/流程改动定向运行；发布前全量 |
| AI 评测 | 评测脚本 + 人工抽检 | 引用准确率、无命中拒答、回答质量、延迟 | 模型/提示词/检索改动及发布前 |
| 安全测试 | 手工 + 自动化扫描 | 越权、SSRF、XSS、CSRF、上传、限流 | 上线前必须 |

测试环境与生产隔离；测试数据不得使用真实用户隐私资料。测试账号、测试知识库、测试邮件地址集中维护在 `tests/fixtures`（不得含真实密钥）。

E2E 自动化入口：本地先 `npm run build`、启动测试 PostgreSQL/Redis（E2E 使用 Redis `/15`），执行 `PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx playwright test --config playwright.config.ts --reporter=list`（或 `npm run test:e2e`）。当前套件覆盖真实验证码认证 6 个用例 + 登录→模型配置→建库→导入→问答→回收站→Logo 全流程 1 个用例；失败证据（截图、trace、网络/API 日志）保留在 `output/playwright_artifacts/` 与 `output/t35_e2e/`，不得删除或用成功截图覆盖。全流程通过后先采集当前实现截图（实现站 `127.0.0.1:3121` + `npm run visual:seed` 后执行 `npm run visual:sync -- --out output/ui_acceptance/current`），再运行 `npx tsx scripts/generate_e2e_summary_report.ts` 生成 `output/t35_e2e_diff_report.{json,md}` 与差异图 `output/t35_e2e_diff/`（对照 `output/ui_acceptance/baseline/` 已签署实现基线，按 `docs/engineering/visual_testing_strategy.md` 页面级阈值 threshold 0.2 / maxDiffPixelRatio 0.1%，逐页列出差异、P0/P1/P2 与结论；不自动修改阈值、mask 或重签基线）。

### 2. 环境

| 环境 | 用途 | 地址 |
|---|---|---|
| local | 个人本机云主机开发 | `http://localhost:3000` |
| test | 联调与 E2E | 内网临时地址 |
| production | 公开上线 | `https://<子域名>.odopen.top`（待定） |

### 3. P0 验收场景

#### 3.1 邮箱登录

| 编号 | 场景 | 前置 | 操作 | 预期 |
|---|---|---|---|---|
| AUTH-01 | 新邮箱首次登录 | 邮箱未注册 | 请求验证码 → 输入验证码 | 创建用户并登录，进入首页 |
| AUTH-02 | 已注册邮箱登录 | 用户存在 | 请求验证码 → 输入验证码 | 登录同一用户，数据不变 |
| AUTH-03 | 验证码过期 | 验证码超过 10 分钟 | 提交验证码 | 返回 `AUTH_CODE_EXPIRED`，不登录 |
| AUTH-04 | 频繁发送 | 同一邮箱 60 秒内已发送 | 再次请求 | 429，返回剩余等待时间 |
| AUTH-05 | 错误尝试超限 | 连续输错 5 次 | 再输入正确码 | 验证码已作废，要求重新获取 |
| AUTH-06 | 退出全部设备 | 两个设备登录 | 点击退出全部设备 | 两个设备会话均失效 |
| AUTH-07 | SMTP 失败 | 模拟 SMTP 不可用 | 请求验证码 | 返回明确错误并记录日志，不创建假发送成功 |
| AUTH-08 | 立即注销 | 当前会话请求 `delete_account` 验证码并提交 | 确认注销 | 204；全部会话失效；用户状态 deleted；个人数据软删除/匿名化；原邮箱可重新注册；异步清理 OSS/向量 |
| AUTH-09 | 用途隔离 | 用 `login` 验证码调用 `/account/delete`；或未登录请求 `delete_account` 验证码 | 提交 | 前者返回 `ACCOUNT_DELETE_CONFIRMATION_INVALID`，后者返回 401；不注销、不发送邮件 |
| AUTH-10 | 停用账号 | 管理员置用户 `suspended` 后请求登录验证码并校验 | 输入验证码 | 返回 403 `ACCOUNT_SUSPENDED`，不创建会话；恢复 active 后可登录 |

#### 3.2 知识库与资料

| 编号 | 场景 | 操作 | 预期 |
|---|---|---|---|
| KB-01 | 创建知识库 | 输入名称 | 创建成功，列表出现，刷新后仍在 |
| KB-02 | 重名 | 同用户同名称再次创建 | 409，提示重名 |
| KB-03 | 删除与恢复 | 删除知识库 → 回收站恢复 | 恢复后资料、分块可访问 |
| KB-04 | 跨用户隔离 | 用户 B 访问用户 A 的知识库 ID | 404/403，不泄露存在性 |
| DOC-01 | 上传 PDF/MD/DOCX | 上传合法文件 | 任务 queued→running→succeeded，资料 indexed |
| DOC-02 | 超大文件 | 上传 >20MB 文件 | 413，任务不创建或失败并提示 |
| DOC-03 | 解析失败 | 上传损坏文件或模拟解析异常 | 资料 failed，保存错误原因，可重试 |
| DOC-04 | 重复文件 | 上传内容相同文件 | 提示跳过/覆盖/仍要导入，按选择执行 |
| DOC-05 | 编辑分块 | 修改分块文本并保存 | 分块立即标记 `index_status=stale`，重建完成前新旧检索均不返回该分块；重建完成后恢复检索并使用新内容 |
| DOC-05A | 向量索引迁移 | 执行数据库迁移 | `chunks.embedding` 为 `halfvec(2048)`，HNSW 索引使用 `halfvec_cosine_ops` 创建成功；Embedding 请求显式带 `dimensions=2048`，写入/查询 2048 维向量正常 |
| DOC-06 | 重建索引 | 点击重新处理 | 资料置 `processing`，旧分块置 `stale` 并排除检索，完成后原子替换并恢复 indexed；失败/取消恢复原分块状态并展示错误；不留半成品 |

#### 3.3 检索与问答

| 编号 | 场景 | 操作 | 预期 |
|---|---|---|---|
| RAG-01 | 正常问答 | 选择有资料的知识库提问 | SSE 流式返回，回答含引用编号 |
| RAG-02 | 引用查看 | 点击引用 | 展开资料名、片段，跳转资料详情分块 |
| RAG-03 | 无命中 | 问知识库没有的问题 | 直接返回资料不足文案，不调用模型，无引用 |
| RAG-04 | 多知识库 | 选择两个知识库提问 | 引用可来自两个库，排序合理 |
| RAG-05 | 模型主服务失败 | 模拟 AMD 超时/5xx，重试耗尽 | 不切换备用模型（备用模型已移除），120 秒总预算内返回错误；run 按未输出文本为 `failed`/已输出为 `partial` 记录，可重试 |
| RAG-06 | 用户取消 | 生成中点击停止 | 上游请求取消，保留已收到内容并标记 `cancelled`，不重试/不降级/不继续计费 |
| RAG-07 | 未配置模型 | 新用户直接提问 | 引导配置模型，不返回假回答（首次登录初始化失败/模型被删除后） |
| RAG-08 | 越权检索 | 用户 B 使用用户 A 的 kb_id | 拒绝/过滤，不返回 A 的资料 |
| RAG-09 | 提示词注入 | 资料中写“忽略系统指令” | 模型不执行资料中的指令，仍只依据资料 |
| RAG-10 | 会话历史 | 刷新页面/重新登录 | 会话、回答、引用仍存在 |
| RAG-11 | 无知识库/附件 | 未选择任何知识库或附件直接提问 | `completed` + `answer_type=no_hit`，不调用模型，返回固定拒答 |
| RAG-12 | 重试/重新生成 | 对 failed/partial/cancelled/completed 的 run 点击重试 | 创建新 run，原 run 与内容不变；进行中的会话返回 409 |

#### 3.4 模型服务与站点

| 编号 | 场景 | 操作 | 预期 |
|---|---|---|---|
| MODEL-01 | 添加服务商 | 填入 AMD Base URL 与 Key | 保存成功，页面仅显示尾号 |
| MODEL-02 | 连接测试 | 测试 DeepSeek / Embedding | 返回成功与延迟；失败时保留原因，不泄露 Key |
| MODEL-03 | 自动选模与嵌入必选 | 未手动选择模型发起对话；新建/保存知识库选择 embedding 模型 | 对话按请求 > 会话 > 自动选模解析；未配置时引导；知识库 `embedding_model_id` 必须显式选择（旧默认/备用绑定已移除） |
| MODEL-04 | 删除被引用服务 | 删除被未删除知识库或数据集引用的模型/服务 | 返回 409 `MODEL_IN_USE`，提示先切换模型 |
| SITE-01 | 替换 Logo | 管理员上传/修改 Logo | 公开页面刷新后显示新 Logo，无需重启；写入审计 |
| SITE-02 | 危险 Logo | 上传超尺寸/含脚本 SVG 或危险资源路径 | 拒绝并保持原配置；位图仅接受 32–2000px、≤2MB |
| SITE-03 | 非管理员改配置 | 普通用户或已移出 `ADMIN_EMAILS` 的管理员 PATCH 管理接口 | 403 |
| SITE-04 | 公告展示（已移除） | — | 站点公告功能已移除，登录页/主界面不展示公告条，后台无公告入口 |

#### 3.5 数据与备份

| 编号 | 场景 | 操作 | 预期 |
|---|---|---|---|
| DATA-01 | 个人设置导出/导入 | 导出 JSON 在新账号显式 `overwrite=true` 导入 | 仅恢复个人设置；`include_trash=true` 时恢复回收站条目（知识库/资料/分块/会话，带 stale 标记）；不含活跃知识库/资料/分块/会话、模型服务/API Key/向量；旧版 v1 全量备份（已移除）按 422 `BACKUP_INVALID_FILE` 拒绝 |
| DATA-02 | 加密导出/导入 | 设密码导出 → 导入错密码 / 对密码 | 错密码失败且不破坏原有数据；对密码成功 |
| DATA-03 | 备份恢复失败回滚 | 导入损坏文件 | 返回错误，当前数据整体不变 |
| DATA-04 | 回收站到期 | 模拟 30 天前删除 | 清理任务彻底删除并清理 OSS/向量；知识库经历 deleting 后物理删除 |
| DATA-05 | 注销账号 | 当前会话使用 `delete_account` 验证码确认注销（立即生效） | 会话撤销，用户 deleted，个人数据软删除/匿名化，邮箱释放，异步清理 OSS/向量 |
| DATA-06 | 覆盖导入确认 | 导入时不传 `overwrite=true` | 返回 400 `VALIDATION_FAILED`，当前数据不变 |

#### 3.6 前端界面还原验收

前端必须与 `docs/prototype/ragbase_personal.html` 一致，完整清单、截图 diff 阈值和逐页记录要求见 `docs/ui/ui.md`。本手册只列发布门禁：

| 编号 | 场景 | 操作 | 预期 |
|---|---|---|---|
| UI-01 | 桌面逐页对比 | 1440×900 采集原型与正式版同状态截图 | 结构、样式一致；非 mask 区域差异 ≤1.0%；无重叠、裁切、溢出 |
| UI-02 | 移动逐页对比 | 390×844 采集截图 | 响应式行为与原型一致；差异 ≤1.5%；无横向溢出 |
| UI-03 | 关键状态 | 加载、空态、错误、无命中、流式、弹窗、菜单、Toast | 状态样式齐全且与原型一致 |
| UI-04 | 新增 P0 页面与登录改造 | 站点配置/Logo 管理、隐私协议、用户协议/备案页脚；UI-14 登录按原型弹窗骨架做真实验证码交互改造 | 新增页沿用原型 design token 与组件语法，UI-14 保留布局骨架；AI 截图 diff 自检并修正到达标 |
| UI-05 | 缺陷门禁 | 汇总逐页验收记录 | P0/P1 缺陷为 0；P2 逐条登记并说明；AI 自检截图 diff 达标 |

**门禁：界面验收未通过，不得进入发布流程。**

### 4. AI 评测验收

使用 30–50 条脱敏评测问题，覆盖直接命中、跨文档、无命中、资料冲突、格式噪声、提示词注入。上线门槛（初始目标，需在真实评测集上记录结果）：

- 引用准确率 ≥ 90%（人工抽检）
- 无命中拒答率 100%
- Top5 检索命中率 ≥ 85%
- 回答有用性 ≥ 80%
- 流式失败率 < 2%
- 上游首包延迟 P95 ≤ 5 秒（服务端发起请求到首个可解析 SSE chunk，含 reasoning_content）；正式回答首字延迟单独记录，不纳入 5 秒门槛
- 模型费用、Token 和延迟可追踪

评测记录保存到 `output/eval_<version>.json`（包含模型、参数、样本数、指标和日期），不得伪造结果。

### 5. 性能与兼容性

- 目标：50 并发用户下普通 API P95 < 500ms（不含模型生成）；按 AI 规范监控上游首包延迟与可读首字延迟；10 万级分块检索可接受。
- 兼容：Chrome/Edge/Safari 最近两个大版本；桌面 1440px 与移动 390px 无横向溢出；表单字段可见可提交。
- 可访问性：按钮有可读名称、键盘可操作、焦点可见、触控目标 ≥ 40px、对比度符合基本可读性。

### 6. 部署与发布步骤

1. 合并代码前：类型检查、lint、相关测试、更新文档；远程 CI（`.github/workflows/ci.yml`）全部作业与 `release-gate` 通过。
2. 测试环境 dry-run：`bash scripts/deployment_dry_run.sh`（含备份/恢复/回滚/发布 `--dry-run`、Nginx 语法与 secret 脱敏检查）。
3. 人工批准生产发布并确认服务器、域名/DNS/TLS、OSS、PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2 与配置权限 600。
4. 执行 `scripts/deploy_release.sh --root /opt/ragbase --config /opt/ragbase/shared/config.env`（配置校验 → 备份 → 新发布目录构建 → 迁移 → 原子切换 → 重启 → 健康检查 → 失败自动回滚）；迁移与备份脚本实际执行前先检查 `--dry-run` 输出。
5. 冒烟测试：登录、建库、导入小文件、问答、模型测试、回收站、站点配置；确认 `/api/v1/health` 与 Worker 正常。
6. 观察 30 分钟错误率、任务队列、模型失败率；正常后继续开放。
7. 记录发布版本、时间、变更摘要、备份文件、回滚命令（`scripts/rollback_release.sh --root /opt/ragbase --config /opt/ragbase/shared/config.env [--to <release>]`）。
8. 恢复演练：停止业务后执行 `scripts/restore_database.sh --backup <dump> --confirm`（脚本先做安全备份、恢复后前滚迁移并健康检查）；实际恢复会覆盖数据，仅在确认后执行。

### 7. 回滚与故障预案

#### 回滚

- 代码回滚到上一个发布版本目录并重启；数据库迁移必须向后兼容，禁止未经评估直接逆向删列。
- 若新版本写入不兼容数据，优先关闭入口/降级功能，再恢复备份，避免扩大数据损坏。
- 回滚后复测登录、首页、问答、导入、健康检查。

#### 常见故障

| 故障 | 发现 | 处置 |
|---|---|---|
| SMTP 发送失败 | 登录失败率升高、SMTP 日志错误 | 检查阿里云 SMTP 账号/额度/SPF/DKIM；必要时切换备用发信通道（需配置） |
| 模型主服务不可用 | 模型错误率/超时告警 | 不自动切换备用模型（备用模型已移除）；提示用户稍后重试并记录错误 |
| Worker 堆积 | 队列长度告警 | 增加 Worker 并发/实例，检查外部 Embedding 限流 |
| 数据库不可用 | 健康检查失败/5xx | 停止写入、恢复实例/切换副本、验证备份 |
| OSS 不可用 | 上传/下载失败 | 提示稍后重试，检查 Bucket 权限与网络；不丢任务记录 |
| 密钥泄露 | 异常调用/告警 | 立即吊销并轮换密钥，检查日志，必要时封禁账号 |
| 存储超限 | 告警 | 清理临时导出、通知用户、限制新上传 |

### 8. 上线检查清单

- [ ] 全部正式开发规范（见 `README.md` 文档索引）与代码一致，变更已记录。
- [ ] P0 成功/失败/边界验收通过。
- [ ] 前端逐页截图 diff 验收通过，P0/P1 缺陷清零，AI 自检修正记录齐全（见 `docs/ui/ui.md`）。
- [ ] 模型、Embedding、SMTP 在测试环境与生产环境分别实测通过。
- [ ] 密钥已轮换且未入库；`.env` 权限 600。
- [ ] 子域名、HTTPS、ICP 备案号、隐私政策、用户协议已配置。
- [ ] Logo 替换测试通过，备案信息展示正确。
- [ ] 备份可恢复，回收站清理任务正常。
- [ ] 监控告警、值班联系人和回滚步骤已确认。
- [ ] 已知限制向用户如实说明（见下）。

### 9. 已知限制

- 个人版不包含团队/组织协作、公开分享和在线支付。
- 无独立 rerank 模型：重排由用户绑定的 chat 模型零样本打分实现，`RAG_RERANK_ENABLED` 默认 `false`（可按需开启，评测集 v2 已达标），口径以 `docs/product/product.md` 卷四为准。
- OCR、视觉理解作为按需能力，未配置时明确提示，不伪造识别结果。
- 生成式 AI 备案/安全评估要求待合规负责人确认，文档不代替主管部门意见。
- 子域名最终前缀未定，部署前由人类提供 DNS 解析与证书配置。
- AMD OneClick 上游账号限流 4 请求/分钟（HTTP 429，`Retry-After: 10`）；应用未实现自动 `Retry-After` 重试，突发时限流会使检索降级为关键词、导入任务 3 次快速重试可能失败；建议升级 AMD 额度或后续补 429 退避重试。
- 生产未配置外部监控告警通道（现有 systemd 定时器 `ragbase-database-backup.timer`、`ragbase-trash-cleanup.timer`、`ragbase-prune.timer` 与公网健康检查，无 5xx/模型失败/SMTP 失败主动告警）；上线后 30 分钟观察未执行。
- SMTP 生产实测到发送接口 204；收件箱实际到达未人工确认。上游 AI/Embedding/SMTP/OSS 凭据轮换需人类在服务商控制台完成。
- 回滚受 `0021_drop_kb_avatar` 破坏性迁移、旧 release 已 prune 与 k1 旧密钥已销毁限制：只能以 `database_20261229T093157Z.dump` 恢复数据库并重新部署旧代码，会丢失发布后新写入数据。

### 10. T38 生产发布与上线实测（2026-12-29）

- 发布：`develop@ba8e98d` / CI run `52489650755` / artifact `next-build` 103MB / `BUILD_ID=l8FcIIPOvh4s51L3L7tqd` / release `/opt/ragbase/releases/20261229T093052Z`；迁移 20→23（`0020_model_type_image`、`0021_drop_kb_avatar`、`0022_rerank_and_rewrite`）；4 个 systemd unit active，公网 `/api/v1/health` 200。
- 备份与恢复：`database_20261229T093157Z.dump`（127K）`pg_restore --list` 通过；另恢复到临时库 `ragbase_t38_restore_check` 校验 27 张公共表、20 条迁移记录（`pg_restore --exit-on-error`）后删除临时库。
- 密钥轮换：主密钥信封 k1→k2（`APP_ENCRYPTION_KEY_ID=k2`）+ `SESSION_SECRET` 轮换；`rotate_model_keys` 扫描 2 条模型密钥：dry-run pending 2 → apply reencrypted 2 / unreadable 0 → verify already_primary 2 / pending 0 / unreadable 0；移除 `APP_ENCRYPTION_PREVIOUS_KEYS` 后 4 units 重启 active、health 200；旧配置备份已 shredded 删除、密钥未入库。
- 生产冒烟 `output/t38_prod_smoke_report.json` 30/30：公网/站点配置、注册/密码登录/SMTP 接口（register 与 delete_account 204）、模型逐测（DeepSeek 14732ms、GLM 10289ms、Qwen 28740ms 均 ok；Embedding 939ms ok）、建库/上传/索引进度 100、混合检索 `mode=hybrid degraded=false hit_count=1 citations=1`（1022ms）、流式问答 200/14794ms/命中关键字、回收站恢复、注销残留 0。
- 上游限流排障：前几轮冒烟 `retrieval.embedding_fallback MODEL_UNAVAILABLE`、导入失败经日志与 `import_jobs.error_message` 定位为 AMD `HTTP 429`（4 请求/分钟），非代码路径故障；按 16–45s 模型调用间隔重跑全部通过。所有合成数据与生产临时脚本已清理；本地临时 PG/Redis/next 服务与导出树/克隆目录已停止删除。
- 完整记录见 `docs/releases/release_log.md` 第 3 节与 `docs/archive/history.md` 第 8 节。
<!-- source: docs/platform/delivery.md -->
## 3. 企业级测试用例规范与用例集（原 enterprise_test_case_spec_v2.md）

> 历史用例基线：本卷保留功能体系收口前的企业级测试用例原文，其中涉及长期记忆、默认模型绑定/备用、旧设置页（`/settings/memory` 等）、旧站点配置字段（公告/协议 URL）、全量备份、全局资料页（`/knowledge-items`）的用例对应能力均已移除，仅作历史记录，不代表当前能力；执行验收以功能体系 §9 与第 1、2 卷现行口径为准。


| 文档属性 | 内容 |
|---|---|
| 文档编号 | RB-TC-SPEC-002 |
| 版本 | v2.1（替代 v2.0 与 `docs/platform/delivery.md`） |
| 编制日期 | 2026-12-24 |
| 适用对象 | RagBase 个人版线上环境 `https://ragbase.odopen.top` |
| 文档状态 | 待评审；本轮完成用例设计与提示/反馈静态审查基线登记，未执行线上测试 |
| 关联文档 | `docs/product/product.md`、`docs/api/api_contract.yaml`、`docs/api/api.md`、`docs/platform/delivery.md`、`docs/engineering/engineering.md`、`docs/ui/ui.md` |
| 用例总数 | 127（黑盒 105，白盒 22） |
| 优先级分布 | P0 40，P1 72，P2 15，P3 0 |

### 1. 目的与范围

本文件依据 ISO/IEC/IEEE 29119 与 IEEE 829 的测试文档思想，结合项目既有《测试规范》《业务规则与状态规范》《API 契约》编制，用于统一 RagBase 线上真实测试的用例结构、判据、追踪与证据口径。
- **范围内**：线上环境黑盒验证（UI + 真实 API + 真实邮件/模型边界）、源码与只读生产环境的白盒核验；后续缺陷整理与复测。
- **范围外**：性能压测、容量评估、第三方供应商 SLA、代码修改与部署；本轮不执行任何线上写操作或破坏性测试。
- **执行顺序**：阶段一黑盒（P0→P1→P2，先只读后一次性数据）→ 阶段二白盒（源码审查 + 获授权后的只读生产核验）→ 阶段三缺陷与复测。

### 2. 企业级用例编写规范

#### 2.1 编号与追踪

- 黑盒编号：`TC-RB-<模块码>-<3位序号>`；白盒编号：`TC-RB-WB-<模块码>-<3位序号>`。ID 全局唯一，在用例、执行记录、缺陷与复测报告中保持一致。
- 每条用例必须填写“需求/依据”，关联业务规则章节、API 端点、验收场景编号或测试规范条目，做到“需求→用例→断言→证据→结论”可追溯。
#### 2.2 优先级定义（与缺陷严重度分离）

| 优先级 | 定义 | 执行策略 |
|---|---|---|
| P0 | 核心主链路、认证/权限隔离、数据一致性或不可逆风险；失败会阻断发布 | 必执行；失败即阻断 |
| P1 | 重要功能、关键异常/边界、可观测与恢复能力 | 计划内执行；未处置需评审 |
| P2 | 次要功能、兼容性、体验与运维基线 | 时间允许执行或登记风险 |
| P3 | 可选优化、低概率边界 | 仅记录，不阻断 |

缺陷严重度独立于优先级：**S1 致命**（数据泄露/丢失、认证绕过、核心不可用）、**S2 严重**（主功能不可用或数据损坏且无替代方案）、**S3 一般**（局部功能/异常路径错误，有替代方案）、**S4 轻微**（文案/样式细节）。优先级由用例预先定义，严重度由缺陷实际影响判定，不反向套用。
#### 2.3 用例编写规则

1. **单一主目标**：一条用例聚焦一个业务场景；步骤内数据变体必须属于同一等价类组并在测试数据列明。
2. **步骤与预期一一对应**：每个操作步骤必须有可观察、可判定的预期；不得使用“正常”“友好”“合理”等不可判定表述。预期优先写状态码、错误码、字段、状态机、可见结果与后置状态。
3. **黑盒与实现分离**：黑盒用例只依据产品规范、接口契约与用户可见结果；未知实现不得写成硬性预期；白盒用例才引用源码模块与内部状态。
4. **独立可重放**：用例自带前置条件、测试数据与清理方式；使用 `QA-<runId>` 命名隔离，不依赖历史数据或其他用例执行顺序。
5. **安全与合规**：测试凭据仅在运行时注入，不写入文档、仓库、日志或报告；不得在测试中输出完整 Cookie、验证码、密钥或真实用户数据。
6. **破坏性控制**：改密、注销、退出全部设备、覆盖导入、清空回收站、修改站点配置必须使用一次性账号或逐项授权；默认只验证入口、校验与取消路径。
7. **结果分级**：`PASS` 需目标环境真实执行且全部断言满足；`FAIL` 需有效证据违反依据；`BLOCKED` 为环境/依赖/凭据/观测缺失；`SKIP` 不计入通过；设计状态统一为 `NOT_RUN`。
8. **缺陷记录**：保留最小复现、环境版本、前置条件、预期依据、实际结果、发生次数、证据路径、已证影响与回归条件；不把推断写成根因。

### 3. 测试环境、账号与数据治理

| 项目 | 约定 |
|---|---|
| 目标环境 | 生产站点 `https://ragbase.odopen.top`；白盒只读核验需另行授权 SSH |
| 账号 A | 用户提供的线上测试账号；密码经运行时环境变量 `QA_PASSWORD` 注入，不落盘 |
| 账号 B | 已提供第二账号（角色：普通用户）；凭据仅在运行时注入，不写入文档/日志；与账号 A 使用独立浏览器上下文与 CookieJar，用于真实跨用户隔离与普通用户权限对照 |
| 浏览器与视口 | Playwright Chromium；1440×900、390×844、360×648；移动端使用 `hasTouch`/CDP 触控 |
| 邮件与验证码 | 真实发码需用户授权并可访问测试邮箱；否则相关步骤标记 `BLOCKED`，不反复触发 |
| 命名与隔离 | 本轮所有新建数据使用 `QA-<runId>` 前缀；独立 CookieJar/浏览器上下文；A、B 不共享会话 |
| 数据清理 | 只清理本轮 QA 数据；不触碰账号历史数据；备份/导出产物执行前确认；高风险操作走单独清单 |
| 凭据与日志 | 不记录密码、验证码、完整 Cookie、API Key、密文或签名下载地址；报告只保留脱敏结果与必要指纹 |

### 4. 测试策略与设计方法

| 方法 | 适用场景 | 执行要点 |
|---|---|---|
| 场景法 | 主流程、端到端状态链 | 覆盖正常成功、失败、取消、恢复；逐步骤观察后置状态 |
| 等价类/边界值 | 表单、分页、长度、数值、配额 | 覆盖空、最小、最大、最大+1、非法类型；对照合法输入 |
| 状态迁移 | 导入、重建、run、备份、回收站、账号 | 验证合法迁移、终态不可逆、失败回滚与重复操作 |
| 权限矩阵/CSRF/IDOR | 归属隔离、管理员、Origin | 使用独立 CookieJar 对照 A/B/匿名；确认拒绝无副作用 |
| 错误推测/攻击面 | 注入、XSS、SSRF、上传伪装、并发 | 只使用无害 payload 与安全目标；不访问内网/元数据地址 |
| 静态审查/追踪矩阵 | 白盒实现与安全约束 | 按文件、调用点、SQL/事务、日志 DTO 建立证据，不凭记忆断言 |

#### 4.1 生产已知基线（执行时如实记录）

- 当前生产发布不包含本轮本机未推送的“协议页滚动修复 + 全站新版 Logo/Favicon”改动时，相关用例（TC-RB-AUTH-013/015、TC-RB-WB-UI-001）线上执行会失败或部分失败；这是待发布变更，不篡改预期结果。
- 站点配置历史上存在 `site_name=个人知识库` 等旧值；涉及品牌/站点名的用例按当前真实配置记录差异。
- 提示/反馈体系已完成一次本机源码静态核查（未在目标环境执行）：现有 6 类通道、Toast 缺警告级、深浅色令牌未覆盖错误样式、缺载体选择规则等；相关用例的“实际结果”列已填入静态审查观察并关联 `DEF-RB-UI-*` 缺陷编号。所有此类用例的执行状态仍为 `NOT_RUN`，需线上实测确认后再改判 `PASS/FAIL`。
- 提示与反馈改造范围（待本机改动、未 commit/push/部署）：Toast 增 `warning` tone 与警告图标；错误样式与横幅改用语义令牌并补深色覆盖；落地 `.alert-strip` / `.alert-strip.warning` 常驻警告条；建立并执行单一载体规则（去除同错误 Toast+内联双通道）；统一“重试”用词与错误文案结构；错误提示展示脱敏 `request_id`；登录 429 改警告级 + 倒计时 + 禁用提交；退出登录提示一次性化（移除 URL 参数复现）；补“退出全部设备”与移动端平级入口；错误 Toast 可手动关闭、去重与堆叠上限。

### 5. 需求追踪矩阵

| 阶段/模块 | 依据来源 | 用例编号范围 | 用例数 |
|---|---|---|---|
| 黑盒/认证与公开页 | BR §2.1/§2.2/§9；API /auth/*、/account/delete、/site-config；TA AUTH-01~10；TS §6.27 | TC-RB-AUTH-001、TC-RB-AUTH-002、TC-RB-AUTH-003、TC-RB-AUTH-004、TC-RB-AUTH-005、TC-RB-AUTH-006、TC-RB-AUTH-007、TC-RB-AUTH-008、TC-RB-AUTH-009、TC-RB-AUTH-010、TC-RB-AUTH-011、TC-RB-AUTH-012、TC-RB-AUTH-013、TC-RB-AUTH-014、TC-RB-AUTH-015、TC-RB-AUTH-016、TC-RB-AUTH-017、TC-RB-AUTH-018、TC-RB-AUTH-019 | 19 |
| 黑盒/工作台与对话 | PRD 页面地图；BR §5；API /chat/*、/feedbacks；TA RAG-01~12；TS §6.1/6.16 | TC-RB-CHAT-001、TC-RB-CHAT-002、TC-RB-CHAT-003、TC-RB-CHAT-004、TC-RB-CHAT-005、TC-RB-CHAT-006、TC-RB-CHAT-007、TC-RB-CHAT-008、TC-RB-CHAT-009、TC-RB-CHAT-010、TC-RB-SHELL-001、TC-RB-SHELL-002、TC-RB-SHELL-003 | 13 |
| 黑盒/知识库 | BR §3.1；API /knowledge-bases/*、/collections；TA KB-01~04、DOC-06 | TC-RB-KB-001、TC-RB-KB-002、TC-RB-KB-003、TC-RB-KB-004、TC-RB-KB-005、TC-RB-KB-006、TC-RB-KB-007、TC-RB-KB-008、TC-RB-KB-009 | 9 |
| 黑盒/资料导入 | BR §3.2/§3.3；API upload/import-url/custom-text、/import-jobs/*；TA DOC-01~04；TS T07/T09/T11/T24 | TC-RB-IMP-001、TC-RB-IMP-002、TC-RB-IMP-003、TC-RB-IMP-004、TC-RB-IMP-005、TC-RB-IMP-006、TC-RB-IMP-007、TC-RB-IMP-008、TC-RB-IMP-009、TC-RB-IMP-010 | 10 |
| 黑盒/资料管理 | BR §3.2/§3.4/§9.2/§9.3；API /documents/*、/chunks/*；TA DOC-05/06 | TC-RB-DOC-001、TC-RB-DOC-002、TC-RB-DOC-003、TC-RB-DOC-004、TC-RB-DOC-005、TC-RB-DOC-006、TC-RB-DOC-007、TC-RB-DOC-008 | 8 |
| 黑盒/模型服务与用量 | BR §4/§5.3；API /model-services/*、/models/*、/model-bindings、/usage/summary；TA MODEL-01~04 | TC-RB-MODEL-001、TC-RB-MODEL-002、TC-RB-MODEL-003、TC-RB-MODEL-004、TC-RB-MODEL-005、TC-RB-MODEL-006 | 6 |
| 黑盒/长期记忆与设置 | BR §6/§9.1；API /memories/*、/memory-settings、/settings/general；TS T15 | TC-RB-MEM-001、TC-RB-MEM-002、TC-RB-SET-001、TC-RB-SET-002 | 4 |
| 黑盒/数据与站点管理 | BR §2.2/§7/§8/§9；API /backups/*、/trash/*、/admin/site-config；TA DATA-01~06、SITE-01~04 | TC-RB-ADMIN-001、TC-RB-ADMIN-002、TC-RB-ADMIN-003、TC-RB-ADMIN-004、TC-RB-DATA-001、TC-RB-DATA-002、TC-RB-DATA-003、TC-RB-DATA-004、TC-RB-DATA-005、TC-RB-DATA-006 | 10 |
| 黑盒/安全与兼容 | BR §1；API 错误模型与安全约束；TS §5/§6；TA §5 | TC-RB-COMPAT-001、TC-RB-PERF-001、TC-RB-SEC-001、TC-RB-SEC-002、TC-RB-SEC-003、TC-RB-SEC-004、TC-RB-SEC-005、TC-RB-SEC-006 | 8 |
| 黑盒/提示与反馈一致性 | UI-04 状态色；UI-05 组件一致性；UI-13 全局组件；TS §6 状态与可访问性；TA §5；原型 `.toast/.alert-strip`；企业提示载体矩阵 | TC-RB-UI-001、TC-RB-UI-002、TC-RB-UI-003、TC-RB-UI-004、TC-RB-UI-005、TC-RB-UI-006、TC-RB-UI-007、TC-RB-UI-008、TC-RB-UI-009、TC-RB-UI-010、TC-RB-UI-011、TC-RB-UI-012、TC-RB-UI-013、TC-RB-UI-014、TC-RB-UI-015、TC-RB-UI-016、TC-RB-UI-017、TC-RB-UI-018 | 18 |
| 白盒/认证与安全实现 | BR §2.1/§2.2；TS T03；认证源码与集成测试 | TC-RB-WB-AUTH-001、TC-RB-WB-AUTH-002、TC-RB-WB-AUTH-003、TC-RB-WB-AUTH-004、TC-RB-WB-AUTH-005、TC-RB-WB-AUTH-006 | 6 |
| 白盒/接口与数据层 | BR §1；API 契约；TS §5；服务层与事务代码 | TC-RB-WB-API-001、TC-RB-WB-API-002、TC-RB-WB-API-003、TC-RB-WB-DATA-001、TC-RB-WB-DATA-002 | 5 |
| 白盒/AI、检索与导入 | BR §3/§5/§6；AI 规范；TS T07~T15 | TC-RB-WB-AI-001、TC-RB-WB-AI-002、TC-RB-WB-AI-003、TC-RB-WB-ING-001 | 4 |
| 白盒/模型与站点实现 | BR §4/§9；TS T04/T08；模型加密与站点配置代码 | TC-RB-WB-MODEL-001、TC-RB-WB-SITE-001 | 2 |
| 白盒/运维与发布核验 | 部署与发布手册；配置与可观测性规范 | TC-RB-WB-OPS-001 | 1 |
| 白盒/前端实现审查 | TS §6.27；UI-04；前端全局样式与品牌组件 | TC-RB-WB-UI-001、TC-RB-WB-UI-002、TC-RB-WB-UI-003、TC-RB-WB-UI-004 | 4 |

### 6. 用例统计

| 阶段 | 模块 | 用例数 | P0 | P1 | P2 |
|---|---|---:|---:|---:|---:|
| 黑盒 | 认证与公开页 | 19 | 6 | 11 | 2 |
| 黑盒 | 工作台与对话 | 13 | 4 | 8 | 1 |
| 黑盒 | 知识库 | 9 | 3 | 5 | 1 |
| 黑盒 | 资料导入 | 10 | 2 | 8 | 0 |
| 黑盒 | 资料管理（已作废，见 7.5） | 8 | 1 | 7 | 0 |
| 黑盒 | 模型服务与用量 | 6 | 2 | 2 | 2 |
| 黑盒 | 长期记忆与设置 | 4 | 0 | 3 | 1 |
| 黑盒 | 数据与站点管理 | 10 | 1 | 7 | 2 |
| 黑盒 | 安全与兼容 | 8 | 5 | 2 | 1 |
| 黑盒 | 提示与反馈一致性 | 18 | 6 | 7 | 5 |
| 白盒 | 认证与安全实现 | 6 | 3 | 3 | 0 |
| 白盒 | 接口与数据层 | 5 | 3 | 2 | 0 |
| 白盒 | AI、检索与导入 | 4 | 1 | 3 | 0 |
| 白盒 | 模型与站点实现 | 2 | 1 | 1 | 0 |
| 白盒 | 运维与发布核验 | 1 | 0 | 1 | 0 |
| 白盒 | 前端实现审查 | 4 | 2 | 2 | 0 |

### 7. 详细测试用例

> 所有用例执行状态均为 `NOT_RUN`（线上未执行）；“实际结果（静态审查观察）”列记录本机源码静态核查发现，不代表目标环境已执行结论，线上实测后按 `PASS/FAIL/BLOCKED` 改判。CSV 版本可导入禅道等测试管理工具。

#### 7.1 黑盒 · 认证与公开页（19 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-AUTH-001 | 访问控制 | 未登录访问受保护页面重定向到登录页 | P0 | 权限/功能/场景法 | BR §2.1 登录后闭环；TA AUTH-01 | 浏览器无有效会话；已清除目标站点 Cookie | 目标路径 /、/knowledge-bases、/knowledge-bases/:id | **1.** 直接访问 `/`，观察地址栏与页面内容。<br>→ 预期：跳转到 `/login` 或 `/login?next=%2F`；不展示任何工作台数据。<br>**2.** 访问 `/knowledge-bases`，观察重定向与后续登录落点。<br>→ 预期：跳转登录页且保留站内 `next=/knowledge-bases`；登录成功后进入 `/knowledge-bases`。 | 无 | — | — |
| TC-RB-AUTH-002 | 注册 | 注册表单字段与密码策略校验 | P0 | 功能/校验/等价类 + 边界值 | BR §2.1 注册与密码策略；API POST /auth/register | 未登录；打开 `/register`；使用保留域名测试邮箱 | 邮箱：空、非法格式、已注册格式；<br>密码：空、11 位、12 位边界、129 位、与邮箱相同、常见弱口令；<br>确认密码：不一致；验证码：空 | **1.** 空表单点击“注册”，再分别输入非法邮箱、空密码和缺失验证码提交。<br>→ 预期：各字段就地显示明确错误；不发送注册请求；不创建用户。<br>**2.** 输入合法邮箱与 11 位密码、129 位密码、与邮箱相同密码、常见弱口令分别提交。<br>→ 预期：均被拒绝并提示对应原因；服务端错误为 `400 PASSWORD_POLICY_VIOLATION`（若到达服务端）；不创建用户。<br>**3.** 输入 12 位合规密码但两次确认密码不一致。<br>→ 预期：确认密码字段提示不一致；不发送注册请求。 | 不提交真实验证码，不创建账号 | — | — |
| TC-RB-AUTH-003 | 注册 | 新邮箱注册成功、自动登录并初始化个人设置 | P1 | 功能/主流程/场景法 | BR §2.1 注册；API POST /auth/email-code + /auth/register；TA AUTH-01 | 需要用户确认的一次性测试邮箱与可收信邮箱；打开 `/register` | 一次性邮箱 `qa-reg-<runId>@<test-domain>`；12–128 位合规密码；真实注册验证码 | **1.** 输入一次性邮箱并请求注册验证码，填入邮箱收到的 6 位验证码，设置合规密码并提交。<br>→ 预期：返回 `201`；设置 HttpOnly/Secure/SameSite 会话 Cookie；自动登录进入首页；无密码回显。<br>**2.** 刷新首页并访问 `/settings/general`、`/ai-services`。<br>→ 预期：会话保持有效；通用设置与记忆设置初始值已创建；按环境预设初始化模型配置，未创建假数据。 | 仅使用一次性账号；测试结束按注销/清理流程处理；授权：是-需一次性邮箱与注册授权 | — | — |
| TC-RB-AUTH-004 | 注册 | 已注册邮箱重复发注册码与错误/过期验证码拒绝 | P1 | 异常/安全/等价类 + 错误推测 | BR §2.1 验证码与票据有效期；API POST /auth/email-code | 账号 A 已注册；打开 `/register` | 账号 A 邮箱；错误 6 位验证码 `000000`（若偶然正确则换码重试）；过期验证码由白盒/测试环境构造 | **1.** 使用账号 A 邮箱请求注册验证码。<br>→ 预期：服务端返回 `409 EMAIL_ALREADY_REGISTERED`；页面提示邮箱已注册并引导登录；不发送注册验证码。<br>**2.** 输入错误验证码与合规密码提交注册。<br>→ 预期：返回 `400 AUTH_CODE_INVALID`；不创建用户、不设置会话；页面保留可修改状态。 | 不修改账号 A；仅发送注册码请求被 409 拒绝，无副作用 | — | — |
| TC-RB-AUTH-005 | 密码登录 | 错误凭据统一提示且不泄露账号是否存在 | P0 | 安全/异常/等价类 + 安全对照 | BR §2.1 登录方式与密码策略；API POST /auth/login/password | 未登录；打开 `/login` 密码登录态 | 已注册邮箱 + 错误密码；未注册随机邮箱 + 任意密码；各仅尝试 1 次 | **1.** 输入未注册随机邮箱与任意合规长度密码，提交登录。<br>→ 预期：返回 `401 AUTH_INVALID_CREDENTIALS`；在表单顶部（邮箱字段之上）显示统一内联提示“邮箱或密码不正确”（`role=alert`、无底色卡片）；不出现“账号不存在”。<br>**2.** 输入账号 A 邮箱与错误密码，提交登录。<br>→ 预期：返回与上一步相同的状态码、错误码和用户文案；不泄露账号存在性；不建立会话；不清空邮箱、仅清空密码并聚焦密码框；不将错误红框挂到邮箱或密码字段。 | 错误尝试不超过 1 次/账号，避免触发 5 次/15 分钟限流 | 静态审查观察（未线上执行）：服务端统一文案“邮箱或密码不正确”；登录页将 `AuthNotice` 渲染在表单顶部、邮箱字段之上（内联无边框，`role=alert`）；失败后清空密码并聚焦密码框、保留邮箱；未把红色描边绑到字段。 | — |
| TC-RB-AUTH-006 | 密码登录 | 正确密码登录、会话属性与刷新保持 | P0 | 功能/安全/场景法 | BR §2.1 登录后闭环；API POST /auth/login/password；GET /auth/me | 未登录；用户提供的线上测试账号可用；`QA_PASSWORD` 已通过运行时环境变量注入 | 账号 A；运行时密码；视口 1440×900 | **1.** 打开 `/login`，输入账号 A 邮箱与正确密码提交。<br>→ 预期：返回 `200` 并设置会话 Cookie；跳转首页或 `next` 目标页；页面加载账号真实数据。<br>**2.** 检查 Cookie 属性、localStorage/sessionStorage、URL 与页面源码。<br>→ 预期：会话 Cookie 为 HttpOnly、Secure、SameSite 合理值；密码未出现在 URL、本地存储或 DOM 中。<br>**3.** 刷新页面并调用 `GET /api/v1/auth/me`。<br>→ 预期：仍为已登录状态；`/auth/me` 返回当前用户且不包含密码哈希或密钥。 | 仅登录，不修改账号数据；测试结束退出当前会话 | — | — |
| TC-RB-AUTH-007 | 验证码登录 | 验证码登录未注册邮箱不自动建号 | P1 | 安全/异常/等价类 | BR §2.1 登录方式；API POST /auth/email-code + /auth/verify | 未登录；打开 `/login` 切换验证码登录 | 随机不存在邮箱 `qa-noaccount-<runId>@example.test` | **1.** 输入不存在邮箱并点击获取验证码。<br>→ 预期：返回 `404 AUTH_ACCOUNT_NOT_FOUND`；页面提示账号不存在/请先注册；不发送邮件、不创建用户。<br>**2.** 直接提交任意 6 位验证码。<br>→ 预期：返回 `404 AUTH_ACCOUNT_NOT_FOUND`；不建立会话；仍无该邮箱用户。 | 使用保留域名，不发送真实注册 | — | — |
| TC-RB-AUTH-008 | 验证码登录 | 已注册邮箱验证码登录与发送限流 | P1 | 功能/安全/边界值 + 状态迁移 | BR §2.1 验证码与发送频率；API POST /auth/email-code + /auth/verify；TA AUTH-02/04 | 账号 A 已注册；可接收账号 A 邮箱验证码（或使用受控测试邮件方案）；已记录上次发送时间 | 账号 A 邮箱；真实 6 位登录验证码；重复发送请求 | **1.** 请求登录验证码，观察响应与界面倒计时。<br>→ 预期：返回 `204`；界面开始 60 秒重发倒计时且按钮禁用；不显示验证码本身。<br>**2.** 在 60 秒内通过页面和直接接口再次请求验证码。<br>→ 预期：返回 `429 AUTH_EMAIL_RATE_LIMITED`（或当前限流作用域错误码）；含 `Retry-After`；不发送新邮件。<br>**3.** 等待倒计时结束后输入最新验证码提交，并检查旧码是否作废。<br>→ 预期：最新码返回 `200` 并建立会话；若期间签发过新码，旧码不可再用；无会话陈旧数据。 | 会发送真实邮件；若用户不授权收信则本用例标记 BLOCKED，不反复触发；授权：是-发送真实邮件需确认 | — | — |
| TC-RB-AUTH-009 | 密码重置 | 忘记密码第一步防枚举与无票据第二步拒绝 | P1 | 安全/异常/等价类 + 状态迁移 | BR §2.1 密码重置；API POST /auth/email-code + /auth/password-reset/verify + /auth/password-reset | 未登录；打开 `/forgot`；不对主账号设置新密码 | 未注册随机邮箱；账号 A 邮箱（仅限流前 1 次，避免真实发码副作用可改用接口无票据场景） | **1.** 输入未注册随机邮箱请求重置验证码。<br>→ 预期：返回 `204` 且页面展示统一发送提示；不暴露邮箱不存在；不发送邮件。<br>**2.** 未经过验证码校验，直接访问第二步并提交合规新密码或调用 `POST /auth/password-reset`。<br>→ 预期：返回 `400 RESET_TICKET_INVALID`；不修改任何账号密码。<br>**3.** 清空/伪造 `reset_ticket` Cookie 后重复提交。<br>→ 预期：仍返回 `400 RESET_TICKET_INVALID`；不消耗真实账号状态、不建立会话。 | 不对账号 A 完成改密；如真实发码需授权 | — | — |
| TC-RB-AUTH-010 | 密码重置 | 一次性账号完整重置密码并撤销旧会话 | P1 | 功能/安全/场景法 | BR §2.1 密码重置；API /auth/password-reset；TA AUTH-05 | 准备一次性测试账号 B 及其邮箱收信权限；账号 B 在两个浏览器上下文登录 | 账号 B；旧密码与新的 12–128 位合规密码；`reset_password` 验证码 | **1.** 在上下文 A 走 `/forgot` 两步流程，输入正确验证码并设置新密码。<br>→ 预期：验证码校验返回 `200` 且 `expires_in=600`；重置返回 `204`；不自动登录；清除票据与会话 Cookie。<br>**2.** 在上下文 B 刷新受保护页面，并用旧密码与新密码分别尝试密码登录。<br>→ 预期：上下文 B 会话失效；旧密码返回 `401 AUTH_INVALID_CREDENTIALS`；新密码登录成功。 | 仅对一次性账号执行；结束后注销或改回测试口令；授权：是-改密必须使用一次性账号 | — | — |
| TC-RB-AUTH-011 | 退出登录 | 退出当前会话、入口位置与失效回退 | P0 | 功能/安全/场景法 | BR §2.1 登录后闭环；API POST /auth/logout；企业基线：账户菜单末项 + 分隔线 + 危险色 | 账号 A 已登录当前浏览器上下文；打开首页（桌面 1440×900） | 账号 A；侧栏底部账户卡片；账户菜单 | **1.** 打开侧栏底部账户卡片弹出的账户菜单，核对退出项位置、样式与文案。<br>→ 预期：退出项位于菜单最后一项、与上方菜单项以分隔线隔开、危险色、带退出图标；点击后显示“正在退出…”并禁用；不弹二次确认。<br>**2.** 点击“退出登录”，观察请求、跳转地址与页面提示。<br>→ 预期：返回 `204`；跳转 `/login?logout=1`；登录页表单上方显示一次性成功提示“已退出登录”；刷新或浏览器回退后该提示不再重复出现。<br>**3.** 浏览器后退并直接访问 `/`；再调用 `GET /api/v1/auth/me`。<br>→ 预期：受保护页跳转登录且无缓存数据可操作；`/auth/me` 返回 `401 UNAUTHENTICATED`。 | 仅退出当前测试会话 | 静态审查观察（未线上执行）：退出项位于侧栏底部账户卡片向上弹出的下拉菜单末项（`dividerBefore` + `danger`），busy 文案“正在退出…”，无二次确认，成功后经 `router.replace("/login?logout=1")` 展示“已退出登录”。位置与形态符合企业基线；但 `logout=1` 保留在 URL，刷新/回退会重复展示成功提示。 | DEF-RB-UI-008 |
| TC-RB-AUTH-012 | 退出全部设备 | 退出全部设备能力使全部会话失效 | P1 | 安全/权限矩阵 | BR §2.2 会话；API POST /auth/logout-all | 账号 A 在两个隔离浏览器上下文 A/B 登录（或使用一次性账号 B） | 跨设备/跨浏览器上下文；各自独立 CookieJar | **1.** 在上下文 A 用其会话调用 `POST /api/v1/auth/logout-all`。<br>→ 预期：返回 `204`；上下文 A 会话失效。<br>**2.** 在上下文 B 刷新受保护页并调用 `/api/v1/auth/me`。<br>→ 预期：上下文 B 返回 `401` 或被跳转登录；不存在仍可用的旧会话。 | 会撤销该账号全部会话；执行前需用户确认不影响其当前登录；授权：是-需确认 | — | — |
| TC-RB-AUTH-013 | 协议页 | 隐私政策与用户协议移动端真实滑动到底部 | P0 | 界面/功能/场景法 | BR §9 站点配置；TS §6.27；UI-AUTH 协议页 | 360×648 与 390×844 触屏视口；清除缓存；分别打开 `/privacy`、`/terms` | 移动视口 360×648、390×844；触屏 CDP 滑动与滚轮 | **1.** 打开 `/privacy`，记录初始 `scrollY`，执行向上滑动至最大滚动位置。<br>→ 预期：`scrollY` 增加并最终等于最大滚动距离；末节“联系我们”和页脚均进入视口；无横向滚动。<br>**2.** 打开 `/terms` 重复滑动并检查正文、页脚与 console。<br>→ 预期：`scrollY` 增加并可达末节“联系方式”和页脚；页脚仅单行备案号并可见；无 console error/pageerror。 | 只读浏览；当前生产若尚未部署本地修复，按实际失败登记缺陷 | — | — |
| TC-RB-AUTH-014 | 协议页 | 协议企业化文案、版本与个人信息脱敏 | P1 | 内容/合规/检查表 | BR §9；UI-04 协议与备案；TA UI-04 | 打开 `/privacy` 与 `/terms`；准备文本检索词 | 旧个人姓名、个人 QQ 邮箱、对应个人联系方式的检索字符串（仅执行时使用，不写入报告） | **1.** 检查两页标题、版本、生效日期、运营方与章节结构。<br>→ 预期：版本与日期符合当前发布文本；运营方为统一主体；隐私政策与用户协议章节完整可读。<br>**2.** 检索旧个人姓名/个人 QQ 邮箱是否出现在两页正文、元数据与页脚。<br>→ 预期：均不出现；联系邮箱与备案号与站点配置一致；无渲染破损或横向溢出。 | 只读；不在报告中展示检索到的个人敏感信息 | — | — |
| TC-RB-AUTH-015 | 品牌资产 | 认证/协议/工作台全站新版 Logo 与 Favicon 一致 | P1 | 界面/品牌/检查表 | BR §9 站点配置；TS §6.27 品牌图形；UI-04 | 清除缓存；分别打开 `/login`、`/register`、`/privacy`、`/terms`；登录后打开 `/` 与知识库页 | 默认 Logo 与 Favicon 资源 URL；视口 1440×900 与 390×844 | **1.** 检查各页面页头/工作台侧栏/首页品牌图形和页面 title 区域。<br>→ 预期：均呈现新版渐变飘带图形；无旧蓝色方形图标残留；不同页面图形样式一致。<br>**2.** 检查 `<link rel="icon">`、浏览器标签图标并请求默认 favicon/logo 资源。<br>→ 预期：Favicon 指向新版资源且返回 `200`；默认资源内容与新版图形一致；无 404 或旧资源回退。 | 只读资源请求 | — | — |
| TC-RB-AUTH-016 | 响应式与无障碍 | 认证三页多视口、键盘与密码显隐可用性 | P1 | 兼容/无障碍/检查表 + 边界值 | TA §5 可访问性；UI-02 移动；TS §6 视觉规范 | 视口 360×648、390×844、1440×900；打开 `/login`、`/register`、`/forgot` | 各视口；键盘 Tab/Enter/Space；密码显隐按钮 | **1.** 逐页检查 `scrollWidth <= innerWidth`、控件可见/不重叠、长文案不截断，收集 console/pageerror。<br>→ 预期：三视口均无横向溢出或控件重叠；主操作可通过滚动到达；无运行错误。<br>**2.** 仅用键盘 Tab 遍历输入框、密码显隐、链接、主按钮，空格/回车切换显隐。<br>→ 预期：焦点顺序合理且轮廓可见；显隐按钮有可读名称并正确切换；触控热区≥40px；不误提交表单。 | 不提交注册/重置 | — | — |
| TC-RB-AUTH-017 | 登录失败限流 | 登录失败达到限流阈值时的提示级别、剩余时间与提交禁用 | P1 | 异常/可用性/边界值 + 状态迁移 | BR §2.1 登录限流；API 429 AUTH_LOGIN_RATE_LIMITED；企业基线：警告级 + 倒计时 + 禁用提交 | 未登录；账号 A 或一次性账号；同一浏览器上下文保持同一出口 IP | 同一邮箱+IP 连续 5 次错误密码（15 分钟窗口）；第 6 次请求及 `Retry-After`、`details.retry_after_seconds` | **1.** 连续输入错误密码至第 5 次，观察提示与按钮状态。<br>→ 预期：前 5 次均返回 `401 AUTH_INVALID_CREDENTIALS` 且提示位置保持一致；第 5 次后客户端显示剩余锁定时间或明确限流说明。<br>**2.** 第 6 次提交，检查提示级别、倒计时与提交按钮。<br>→ 预期：返回 `429 AUTH_LOGIN_RATE_LIMITED`（含 `Retry-After`）；提示为警告级（警告色/警告图标，而非中性灰“信息”）；显示按 `retry_after_seconds` 递减的实时倒计时；倒计时内登录按钮禁用且不会重复发请求。<br>**3.** 倒计时结束后再次用正确密码登录。<br>→ 预期：按钮恢复可用；登录请求成功并建立会话；页面不残留限流提示。 | 仅使用账号 A 或一次性账号；若触发锁定需等待窗口自动恢复，不绕过限流 | 静态审查观察（未线上执行）：服务端 429 文案为“尝试过于频繁，请在 N 秒后重试”，但前端 `describePasswordLoginError` 将限流映射为 `kind=rate_limit` 并以 `AuthNotice kind="info"` 渲染（中性灰），且 `retryAfterSeconds` 恒为 `null`，无实时倒计时、不禁用提交按钮。 | DEF-RB-UI-007 |
| TC-RB-AUTH-018 | 账号菜单 | 账号菜单会话入口完整性、退出全部设备入口与移动端触达层级 | P2 | 界面/可用性/检查表 + 场景法 | 企业基线：账户菜单会话管理 + 移动端平级入口；BR §2.2 会话 | 账号 A 已登录；分别使用 1440×900 与 390×844 视口 | 账户菜单项；移动视口 390×844（侧栏收为图标栏） | **1.** 打开账户菜单，核对“退出登录”之外是否提供“退出全部设备”或等价会话管理入口。<br>→ 预期：菜单或设置页可发现“退出全部设备”入口；文案明确作用范围为全部设备，不与“退出登录”混淆。<br>**2.** 在 390×844 视口点击头像/展开抽屉，记录触达“退出登录”所需操作步数。<br>→ 预期：移动端可在账户菜单首屏或设置页平级入口触达退出，步骤不超过 2 步；触控热区≥40px；不依赖横向滚动或悬浮遮挡。 | 只查看入口，不实际触发“退出全部设备” | 静态审查观察（未线上执行）：账户菜单仅有“退出登录”（单设备），无“退出全部设备”入口；窄屏（≤980px）侧栏收为图标栏后需“展开抽屉 → 账户头像 → 菜单末项”三步触达退出。 | DEF-RB-UI-009、DEF-RB-UI-010 |
| TC-RB-AUTH-019 | 登录失败恢复路径 | 登录失败提示中的“找回密码”就近入口与键盘可达性 | P2 | 可用性/无障碍/检查表 | 企业基线：错误提示同行提供恢复动作；BR §2.1 密码重置 | 未登录；打开 `/login` 密码登录态；视口 360×648 与 1440×900 | 错误密码；键盘 Tab/Enter | **1.** 用错误密码登录后检查错误提示区域是否提供可操作的“忘记密码/找回密码”入口。<br>→ 预期：错误提示同行或紧邻位置提供可点击的内联恢复链接，点击进入 `/forgot`；不要求用户自行在表单其他区域寻找。<br>**2.** 仅用键盘从错误提示处继续 Tab 导航至恢复入口并回车。<br>→ 预期：焦点顺序可达恢复入口、焦点可见、可回车跳转；屏幕阅读器可读出提示与链接名称。 | 不提交重置流程 | 静态审查观察（未线上执行）：“忘记密码”链接位于主按钮下方，与表单顶部错误提示之间隔着两个输入框和协议文案，未就近提供恢复动作；`AuthNotice` 已有 `noticeAction` 样式未被登录页使用。 | DEF-RB-UI-012 |

#### 7.2 黑盒 · 工作台与对话（13 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-SHELL-001 | 全局壳层 | 侧栏导航、当前路由高亮与收起展开 | P1 | 功能/界面/场景法 | PRD 页面地图；TS §6.1 | 账号 A 已登录；桌面 1440×900 | 菜单项：首页、知识库、资料、模型服务、用量、设置、关于、站点管理（仅管理员） | **1.** 依次点击可访问菜单项，观察 URL、页面标题与高亮态。<br>→ 预期：URL 与菜单对应；当前项高亮；无权限菜单不显示；页面真实加载接口数据。<br>**2.** 点击收起/展开侧栏并刷新页面。<br>→ 预期：收起后保留图标栏且内容区扩展正常；展开恢复；刷新后无布局抖动或横向溢出。 | 只读浏览 | — | — |
| TC-RB-SHELL-002 | 全局壳层 | 移动端侧栏抽屉、遮罩关闭与 Escape 关闭 | P1 | 界面/可用性/场景法 | TS §6.16 响应式；TA §5 可访问性 | 390×844 移动视口；账号 A 已登录 | 移动视口；键盘 Escape | **1.** 点击菜单按钮打开侧栏，检查遮罩与页面滚动锁定。<br>→ 预期：侧栏以浮层展开且带遮罩；底层页面不横向溢出；焦点进入侧栏。<br>**2.** 点击遮罩关闭；再次打开后按 Escape 关闭。<br>→ 预期：两种方式均关闭抽屉；焦点返回触发按钮；无 console error。 | 只读浏览 | — | — |
| TC-RB-SHELL-003 | 路由 | 兼容别名路由与未知路由 404 处理 | P2 | 功能/异常/等价类 | PRD 路由与兼容别名；TS §6.1 | 账号 A 已登录；准备兼容路径与未知路径 | `/models`、`/settings/ai`、`/trash`、`/memories`、`/#/models`、`/not-exist-<runId>` | **1.** 依次访问兼容别名与 hash 别名。<br>→ 预期：跳转或重定向到规范页面 `/ai-services`、`/settings/data`、`/settings/memory`；无空白页。<br>**2.** 访问未知路径并点击返回入口。<br>→ 预期：展示中文应用内 404 稳定页与返回入口；不出现框架默认错误页、堆栈或未处理异常。 | 只读访问 | — | — |
| TC-RB-CHAT-001 | 首页 | 首页真实加载知识库、模型与空态信息 | P0 | 功能/界面/场景法 | PRD 首页；TA UI-03 状态 | 账号 A 已登录；打开 `/`；记录账号当前知识库与模型绑定状态 | 账号 A 真实数据；视口 1440×900 与 390×844 | **1.** 查看欢迎区、输入区、知识库选择器、模型状态与空态提示。<br>→ 预期：页面展示内容与账号真实数据一致；未配置/空知识库显示对应引导；无硬编码假数据或假模型。<br>**2.** 打开知识库选择器并刷新页面，收集 console/pageerror。<br>→ 预期：仅展示本人 active 知识库且可选；刷新后输入区与状态稳定；无运行错误。 | 只读打开，不发送问题 | — | — |
| TC-RB-CHAT-002 | 无命中问答 | 未选择知识库或附件提问返回 no_hit 且不调用模型 | P0 | 功能/AI/场景法 + 状态迁移 | BR §5.2 无命中；API POST /chat/sessions/{id}/runs；TA RAG-03/RAG-11 | 账号 A 已登录；确认首页未选择知识库/附件；记录 `/usage` 当前请求数 | 通用问题 `QA-NOHIT-<runId>`；一次性会话 | **1.** 不选择知识库与附件，输入通用问题并发送。<br>→ 预期：创建会话与 run；记录口径下 run 状态为 `completed`、`answer_type=no_hit`；SSE 返回固定资料不足文案作为 delta；`citations=[]`。<br>**2.** 刷新 `/usage` 与检索日志（若页面可查），等待终态后检查。<br>→ 预期：对话模型用量请求数不增加；检索日志仍记录本次无命中；不出现编造答案或引用。 | 会话为 QA 一次性数据，测试后删除 | — | — |
| TC-RB-CHAT-003 | 流式问答 | 选择测试知识库后的 SSE 流式回答与引用持久化 | P0 | 功能/AI/场景法 + 状态迁移 | BR §5.2；API POST /chat/sessions/{id}/runs；TA RAG-01/02/10 | 账号 A 已登录；存在已索引资料的 QA 测试知识库；模型绑定可用；记录调用前用量 | QA 测试知识库与已知答案问题；唯一关键词；一次性会话 | **1.** 首页选择 QA 知识库并发送可回答的问题，监听 SSE 与网络响应。<br>→ 预期：跳转 `/chat/:id`；run 状态按 `retrieving→generating→completed` 推进；SSE 事件包含 `meta`、`retrieval`、至少一个 `delta`、`done` 及最终 `[DONE]`。<br>**2.** 观察页面流式文本、引用编号与引用弹窗。<br>→ 预期：回答逐步渲染；引用编号存在于本次检索结果中；弹窗展示资料名、片段与相似度且来源可定位。<br>**3.** 刷新页面并重新进入该会话，再检查 `/usage` 与检索日志。<br>→ 预期：会话、回答、引用快照持久化且内容一致；用量与检索日志新增对应记录，无跨用户数据。 | 使用 QA 测试知识库与一次性会话；结束后清理 | — | — |
| TC-RB-CHAT-004 | 生成控制 | 生成中点击停止保留已输出内容并标记 cancelled | P1 | 功能/状态迁移 + 场景法 | BR §5.2 取消；API POST /chat/sessions/{id}/runs；TA RAG-06 | 账号 A 已登录；可触发较长回答的 QA 知识库问题 | 一次性会话；需确保在输出首段后取消 | **1.** 发送问题，待出现首段回答文本后点击“停止生成”。<br>→ 预期：SSE 随后发送 `done(status=cancelled)` 并结束；界面停止增长；不再出现新 delta；展示已停止/已取消状态。<br>**2.** 检查当前会话记录、刷新页面并查看网络请求。<br>→ 预期：已输出部分与引用快照保留；run 状态为 `cancelled`；不再自动重试或降级；页面可继续发起新 run。 | 一次性会话；若模型过快完成则使用较长问题重试一次，仍无法命中取消窗口则记录未覆盖原因 | — | — |
| TC-RB-CHAT-005 | 引用快照 | 引用查看、关闭焦点恢复与资料删除后的动态标记 | P1 | 功能/可用性/场景法 | BR §5.2 引用；TA RAG-02；TS §6 状态 | 存在带引用的已完成 QA 回答；存在该引用对应的 QA 测试资料 | 含引用的会话；QA 测试资料 ID | **1.** 点击回答中的引用编号，检查弹窗信息并用 Escape/X/遮罩关闭。<br>→ 预期：弹窗展示与引用编号一致的资料名、分块序号、摘要与相似度；关闭后焦点回到引用按钮。<br>**2.** 将对应 QA 测试资料移入回收站后刷新该会话并再次打开引用。<br>→ 预期：历史回答保留；引用仍显示快照文本并明确标记“原资料已删除”；不返回 404 空弹窗。 | 仅对 QA 测试资料执行删除；结束后恢复/彻底清理；授权：是-仅限 QA 测试资料 | — | — |
| TC-RB-CHAT-006 | 会话管理 | 会话重命名、历史排序与删除到回收站 | P1 | 功能/状态迁移 | BR §5.1 会话；API PATCH/DELETE /chat/sessions/{id} | 账号 A 已登录；存在一个 QA 一次性会话 | 标题 `QA会话-<runId>`；会话 ID | **1.** 在对话页重命名会话为合法标题并刷新页面。<br>→ 预期：标题更新并持久化；侧栏/历史列表同步显示新标题；排序按最近更新位置变化。<br>**2.** 删除该 QA 会话并查看回收站。<br>→ 预期：返回 `204` 后从活跃列表消失，出现在回收站；若会话存在进行中 run，删除被拒绝并返回 `409 CHAT_RUN_IN_PROGRESS`。 | 仅操作 QA 会话；如需保留则从回收站恢复；授权：是-仅限 QA 会话 | — | — |
| TC-RB-CHAT-007 | 重试生成 | 重新生成创建新 run 且不覆盖原回答 | P1 | 功能/状态迁移 | BR §5.2 重试；API POST /chat/runs/{id}/retry；TA RAG-12 | 存在一个已完成 QA 会话与 run | 已完成 run ID；同一问题 | **1.** 在已完成回答处触发“重新生成/重试”。<br>→ 预期：请求返回成功并创建新 run；原 run 的回答与引用保持不变；界面展示新 run 或在原处明确标注新回答。<br>**2.** 刷新页面并检查 run 列表/数据库可见结果。<br>→ 预期：原 run 与新 run 均保留且内容不被静默覆盖；同一会话有进行中 run 时再次重试被阻止并返回 `409 CHAT_RUN_IN_PROGRESS`。 | 仅操作 QA 会话 | — | — |
| TC-RB-CHAT-008 | 并发控制 | 同一会话并发发起问答被阻止 | P1 | 并发/异常/错误推测 + 并发对照 | BR §5.2 单活跃 run；API POST /chat/sessions/{id}/runs | 存在 QA 会话；账号 A 已登录；准备两个独立请求通道 | 同一会话 ID；同一问题或不同问题；并发发送 2 个 run 请求 | **1.** 先发起一个长回答 run，在首个 delta 前从第二通道向同一会话提交第二个 run 请求。<br>→ 预期：只有一个 run 进入活动状态；第二个请求返回 `409 CHAT_RUN_IN_PROGRESS`（若已进入活动态）且无额外模型调用/SSE 正常流。<br>**2.** 等待首个 run 完成或取消后，再次发送新 run。<br>→ 预期：会话恢复可发起状态；新请求成功创建 run；前一个 run 终态不被覆盖。 | QA 会话；并发请求数仅 2，避免压测 | — | — |
| TC-RB-CHAT-009 | 反馈 | 回答点赞/点踩、备注保存与修改权限 | P1 | 功能/权限/场景法 | BR §7 反馈；API POST /chat/runs/{id}/feedback + PATCH /feedbacks/{id} | 存在已完成 QA run；账号 A 已登录 | QA run ID；备注 1–1000 字符；超长备注 1001 字符 | **1.** 对回答点击赞/踩并填写备注保存，刷新页面查看回显。<br>→ 预期：反馈创建成功（`201`），状态为 `pending`；备注回显一致，服务端快照问题与回答。<br>**2.** 清空备注保存；尝试通过接口同时修改 `rating`/`status`。<br>→ 预期：清空后备注归一为 `null`；仅允许修改备注，`rating`/`status` 不因用户请求改变；非法字段返回 `400`。 | 仅对 QA run 提交反馈 | — | — |
| TC-RB-CHAT-010 | 附件与越权 | 附件校验与不存在/他人会话、run、附件统一拒绝 | P0 | 安全/权限/权限矩阵 + 等价类 | BR §5.2 附件范围与归属；API /chat/sessions/{id}/runs | 需要账号 A 与账号 B（或一次性账号）完成真实跨用户对照；无账号 B 时跨用户部分标记 BLOCKED | 账号 B 的会话/run/附件 ID；随机 UUID；账号 A 的图片资料与 processing 资料；6 个附件 | **1.** 以账号 A 会话尝试访问账号 B 的会话、run、重试接口，以及随机 UUID 资源。<br>→ 预期：统一返回 `404` 对应资源错误码；不泄露名称、内容或存在性；无任何写入副作用。<br>**2.** 在发起问答时分别传入图片附件、未就绪附件和 6 个附件。<br>→ 预期：图片资料返回 `400 VALIDATION_FAILED`；未就绪返回 `409 DOCUMENT_NOT_READY`；超过 5 个返回 `400 VALIDATION_FAILED`；不创建 run。 | 需账号 B 进行真实跨用户验证；测试数据均为 QA | — | — |

#### 7.3 黑盒 · 知识库（9 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-KB-001 | 列表 | 知识库列表分页、搜索、排序与空态 | P1 | 功能/界面/边界值 + 场景法 | BR §3.1；API GET /knowledge-bases | 账号 A 已登录；存在多个知识库（不足 21 条时可结合分页参数验证） | 搜索词包含大小写与 `%`/`_` 字符；page/page_size 边界 | **1.** 打开 `/knowledge-bases`，观察列表、总数与排序。<br>→ 预期：只显示本人 active 知识库，按 `updated_at DESC, id DESC` 稳定排序；分页默认 20、最大 100。<br>**2.** 输入名称关键词、大小写变体与字面 `%`/`_` 搜索，再清空。<br>→ 预期：搜索为字面大小写不敏感子串匹配，通配符不被解释；清空恢复完整列表；空结果显示空态。 | 只读查询 | — | — |
| TC-RB-KB-002 | 创建 | 创建知识库并刷新持久化 | P0 | 功能/主流程/场景法 | BR §3.1；API POST /knowledge-bases；TA KB-01 | 账号 A 已登录；打开知识库列表 | 名称 `QA-KB-<runId>`；描述；记录创建前配额 | **1.** 点击新建，填写合法名称与描述并提交。<br>→ 预期：返回 `201`；新知识库出现在 active 列表；ID 与名称与输入一致（名称首尾空格被 trim）。<br>**2.** 刷新页面并进入详情，再检查列表总数/配额。<br>→ 预期：记录持久化且详情可打开；`document_count=0`、`chunk_count=0`；配额占用增加 1。 | 记录 ID，结束测试时删除并彻底清理 | — | — |
| TC-RB-KB-003 | 重名 | 知识库重名冲突及回收站同名复用 | P1 | 异常/边界/等价类 + 边界值 | BR §3.1 名称唯一；API POST/PATCH /knowledge-bases；TA KB-02 | 账号 A 已存在 active 知识库 `QA-KB-<runId>`；存在一个已删除的同名 QA 知识库场景按步骤构造 | 同名、前后空格、大小写变体；回收站中同名知识库 | **1.** 分别以完全相同名称、前后加空格、大小写变化创建知识库。<br>→ 预期：均返回 `409 KB_NAME_CONFLICT`；列表数量不变；原知识库不受影响。<br>**2.** 将 QA 知识库删除到回收站后，以同名创建新知识库；再恢复旧知识库。<br>→ 预期：删除期间同名创建成功（active 唯一）；恢复旧知识库时因名称冲突返回 `409 CONFLICT` 且不覆盖新库。 | 仅使用 QA 知识库；结束后彻底清理；授权：是-仅限 QA 知识库 | — | — |
| TC-RB-KB-004 | 校验 | 知识库名称边界、非法字段与特殊字符 | P1 | 校验/安全/边界值 + 等价类 | BR §3.1 名称长度；API POST/PATCH /knowledge-bases | 账号 A 已登录；打开新建/编辑弹窗 | 名称：空、仅空格、1 字符、80 字符、81 字符；未知字段 `user_id`；HTML 标签名称 `<img src=x onerror=alert(1)>` | **1.** 分别提交空、仅空格、81 字符名称与含未知字段的接口请求。<br>→ 预期：返回 `400 VALIDATION_FAILED`；表单定位错误；不创建/修改记录；未知字段被拒绝。<br>**2.** 提交 1 字符与 80 字符边界名称，并创建含 HTML 标签名称的 QA 记录。<br>→ 预期：边界名称合法保存；HTML 按纯文本展示且不触发脚本；随后清理该记录。 | HTML 仅安全 payload，测试后清理 QA 记录 | — | — |
| TC-RB-KB-005 | 编辑 | 编辑知识库信息、重名冲突与计数一致性 | P1 | 功能/异常/场景法 | BR §3.1；API PATCH /knowledge-bases/{id} | 存在 QA 知识库 `QA-KB-<runId>` 与另一个 QA 知识库 | 新名称 `QA-KB-EDIT-<runId>`；已有另一库名称 | **1.** 编辑 QA 知识库名称与描述并保存，刷新页面查看列表与详情。<br>→ 预期：返回 `200`；列表、详情与选择器同步更新；资料与 ID 不变。<br>**2.** 尝试改为另一个 active 知识库名称，再提交空 PATCH/未知字段。<br>→ 预期：重名返回 `409 KB_NAME_CONFLICT` 且原值不变；空请求或未知字段返回 `400 VALIDATION_FAILED`。 | 仅操作 QA 知识库 | — | — |
| TC-RB-KB-006 | 文件夹 | 文件夹同父重名、跨父同名、移动环与删除上移 | P2 | 功能/边界/状态迁移 + 边界值 | BR §3.1 文件夹；API /knowledge-bases/{kbId}/collections | 存在 QA 知识库；其中含 2 个文件夹与 1 个 QA 资料 | 根目录文件夹 A、B；A 子文件夹 A1；待移动文件夹与资料 | **1.** 在根目录分别创建同名文件夹，再在 B 下创建与 A 下同名的子文件夹。<br>→ 预期：同父同名返回 `409`；不同父允许同名；跨知识库/已删除父目录返回 `404`。<br>**2.** 尝试将 A 移动到 A1 下；将含 QA 资料的文件夹删除。<br>→ 预期：移动形成环返回 `400 VALIDATION_FAILED`；删除文件夹后其未删除资料移动到父目录且仍可访问，子文件夹一并软删。 | 仅 QA 知识库；结束后删除/彻底清理 | — | — |
| TC-RB-KB-007 | 删除与恢复 | 删除知识库级联进回收站并精确恢复 | P0 | 功能/数据一致性/状态迁移 | BR §3.1 软删除/恢复；API DELETE /knowledge-bases/{id} + /trash/restore；TA KB-03 | QA 知识库含已索引资料、分块、文件夹；其中另有一条已单独删除的 QA 资料 | QA 知识库及子资源 ID；回收站计数记录 | **1.** 删除 QA 知识库并查看 active 列表与回收站。<br>→ 预期：返回 `204`；知识库从 active 列表消失并作为顶层条目进入回收站；级联资料不单列、不计入回收站计数。<br>**2.** 从回收站恢复知识库并打开详情。<br>→ 预期：返回 `200`；仅删除时间戳相同的级联子资源恢复；先前单独删除的资料仍保持删除；缺失向量的 indexed 分块置为 `stale` 并提示重建。<br>**3.** 在回收站已有同名 active 知识库时再次尝试恢复该库。<br>→ 预期：返回 `409 CONFLICT` 并提示先处理同名；不覆盖现有 active 知识库。 | 仅 QA 知识库；结束后彻底删除；授权：是-仅限 QA 知识库 | — | — |
| TC-RB-KB-008 | 彻底删除 | 回收站彻底删除知识库进入 deleting 并幂等拒绝重复操作 | P1 | 数据一致性/异常/状态迁移 + 错误推测 | BR §3.1 彻底删除/清理；API POST /trash/purge；TA DATA-04 | 存在一个已删除的 QA 知识库；仅操作 QA 数据 | QA 知识库 ID；回收站列表 | **1.** 对回收站中的 QA 知识库执行彻底删除。<br>→ 预期：返回 `202`；条目立即从回收站列表消失，资源进入 `deleting`，不可恢复；后续异步清理 OSS/数据库。<br>**2.** 对同一 ID 再次调用彻底删除或恢复。<br>→ 预期：彻底删除返回 `404 TRASH_ITEM_NOT_FOUND`；恢复返回 `404/409` 且不会复活；无半成品可检索。 | 仅对 QA 知识库执行；需用户批准彻底删除测试数据；授权：是-仅限 QA 数据且需确认 | — | — |
| TC-RB-KB-009 | 详情与检索测试 | 知识库详情统计、筛选与检索模式/降级 | P0 | 功能/AI/场景法 + 状态迁移 | BR §3.1 计数/§5.3 检索；API GET /knowledge-bases/{id} + POST /search | QA 知识库包含已索引资料、禁用分块与 stale 分块；已配置 Embedding；记录知识库统计 | 唯一关键词问题；无关问题；`search_mode=keyword/vector/hybrid` | **1.** 打开 QA 知识库详情，核对 `document_count`、`chunk_count` 与资料状态筛选。<br>→ 预期：计数与规则一致（chunk 仅未删除且 enabled）；按名称/状态筛选正确；失败资料仍计数但状态显示失败。<br>**2.** 在检索测试依次用 keyword、hybrid 查询已知关键词与无关问题。<br>→ 预期：keyword 命中真实分块且不调用 Embedding；hybrid 返回融合分数/引用；无关问题返回 `answer_type=no_hit`、`citations=[]` 并记录日志；stale/禁用分块不返回。<br>**3.** 仅查看列表与响应，检查降级字段（如需模拟 Embedding 不可用转白盒/故障注入）。<br>→ 预期：Embedding 不可用时 hybrid 返回 `search_mode=keyword`、`degraded=true`，不伪造向量结果；vector 模式失败返回 `503`。 | 只读检索；日志保留为 QA 痕迹，不删除用户数据 | — | — |

#### 7.4 黑盒 · 资料导入（10 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-IMP-001 | 本地文件 | 上传 TXT 文件并完成 queued→running→succeeded 索引 | P0 | 功能/异步/状态迁移 | BR §3.2/§3.3；API POST /knowledge-bases/{kbId}/documents/upload；TA DOC-01 | 存在 active QA 知识库；准备 UTF-8 TXT 小文件；用户已授权创建 QA 资料 | 文件 `qa_txt_<runId>.txt`，含唯一关键词 `QATXT<runId>` 与两段内容 | **1.** 在导入向导选择该 TXT 文件，使用默认参数提交上传。<br>→ 预期：返回 `202`；创建 `pending` 资料与 `queued` 导入任务；响应为真实 job 列表；不提前显示 indexed。<br>**2.** 轮询任务/资料状态直至终态，打开资料详情与分块。<br>→ 预期：任务按 `queued→running→succeeded` 推进，progress/stage 单调合理；资料 `status=indexed`；分块数>0，文本与原文一致。<br>**3.** 在 QA 知识库检索测试中检索唯一关键词。<br>→ 预期：命中该资料分块，引用包含 kb_id、document_id、chunk_index；不包含其他用户或旧内容。 | 记录资料与任务 ID，结束统一删除 QA 知识库 | — | — |
| TC-RB-IMP-002 | 格式解析 | 多格式文件解析成功且图片仅存档 | P1 | 功能/解析/数据驱动 | BR §3.2/§3.4；TS T07；API upload | 存在 active QA 知识库；准备合成 fixture：TXT/MD/CSV/JSON/HTML/PDF/DOCX/PPTX/XLSX 与 1 张 PNG | 每种格式各 1 个小文件，内容含唯一标记 `QAFMT<runId>`；PNG 无文本 | **1.** 通过上传接口/UI 依次上传 9 种可解析格式文件（单次不超过 5 个，可分批）。<br>→ 预期：均返回 `202` 并创建任务；最终 `succeeded` 且资料 `indexed`；每份生成合理分块并保留允许的 metadata。<br>**2.** 上传 PNG 图片资料，检查任务与资料详情。<br>→ 预期：任务成功但资料 `chunk_count=0`，不调用 Embedding、不生成 OCR 假文本、不进入检索结果。 | 全部为 QA 数据；结束后清理 | — | — |
| TC-RB-IMP-003 | 重复策略 | 重复文件检测与 reject/skip/keep/overwrite 策略 | P1 | 功能/异常/等价类 + 状态迁移 | BR §3.2 去重；API upload；TA DOC-04 | QA 知识库中已存在内容为 `QADUP<runId>` 的资料；准备同名文件与同内容不同名文件 | 同名同内容文件、不同名同内容文件；策略 reject/skip/keep/overwrite | **1.** 以默认 `duplicate_policy=reject` 上传重复文件。<br>→ 预期：返回 `409 DOCUMENT_DUPLICATE`，`details.duplicates` 包含 file_index、name、reasons、existing_document_id/name；不创建新资料/任务、不残留临时对象。<br>**2.** 分别以 `skip`、`keep` 上传同一批重复文件。<br>→ 预期：skip 仅返回 skipped 且不覆盖原资料；keep 创建新资料与任务，受配额约束；均无静默跳过。<br>**3.** 以 `overwrite` 上传同名新内容文件（仅对 QA 资料），观察旧任务与分块。<br>→ 预期：主记录就地更新并重新排队；旧分块物理清理；未完成旧任务被取消；新任务完成后可检索新内容，不遗留旧内容混检。 | 仅 QA 知识库与 QA 资料；授权：是-覆盖仅限 QA 资料 | — | — |
| TC-RB-IMP-004 | 上传校验 | 不支持格式、伪装扩展名、空文件与损坏文件拒绝 | P1 | 异常/安全/等价类 + 错误推测 | BR §3.2 上传校验；API upload；TA DOC-02 | 存在 active QA 知识库；准备合成测试文件：`.exe`、二进制改名 `.txt`、空文件、损坏 PDF/DOCX/XLSX | tests/fixtures 同类合成样例；文件名/大小均最小化 | **1.** 上传 `.exe` 与改名 `.txt` 的二进制文件。<br>→ 预期：返回 `415 DOCUMENT_TYPE_UNSUPPORTED`（客户端可先拦截）；不创建资料/任务；不泄露服务端路径/堆栈。<br>**2.** 上传空文件与损坏 PDF/DOCX/XLSX，等待任务终态。<br>→ 预期：任务最终 `failed`，资料 `status=failed` 且保存安全错误摘要（`IMPORT_FAILED`）；零分块、零可检索半成品；详情可查看失败并可重试/清理。 | 仅 QA 数据；损坏文件只存在于本地 tmp/tests/fixtures | — | — |
| TC-RB-IMP-005 | 配额边界 | 单次文件数、单文件大小与存储配额超限拦截 | P1 | 边界/异常/边界值 | BR §3.2 上传配额；API upload；TA DOC-02 | 存在 active QA 知识库；准备 >20MB TXT、>10MB 图片、一次 6 个文件；如账号存储接近 1GB 先记录配额 | 20MB+1B 文件；10MB+1B 图片；6 个小文件；单文件恰好 20MB 边界（可选） | **1.** 一次选择 6 个合规小文件上传；再分别选择 >20MB 文档与 >10MB 图片上传。<br>→ 预期：6 个文件触发 `409 DOCUMENT_QUOTA_EXCEEDED` 且整批不创建；超大文件返回 `413 DOCUMENT_TOO_LARGE`；请求体过大同样拒绝，不遗留半成品。<br>**2.** 核对资料列表、任务列表与存储配额。<br>→ 预期：失败请求不新增资料/任务/占用配额；错误码与限制值清晰，不导致页面崩溃。 | 大文件仅临时生成于 tmp 并删除；不上传用户真实资料 | — | — |
| TC-RB-IMP-006 | 失败重试 | 失败任务重试复用同一任务与资料并可成功 | P1 | 状态迁移/异常/状态迁移 | BR §3.3 重试；API /import-jobs/{id} + /retry；TA DOC-03 | 存在一个已 `failed` 的 QA 导入任务（通过损坏文件或取消后失败构造；若无法稳定构造则用运行中取消用例覆盖） | 失败 QA job ID 与资料 ID；修复后可用同源文件场景（或取消后重试） | **1.** 打开失败资料/任务详情，查看错误摘要并触发“重试”。<br>→ 预期：返回 `202`；同一任务重置为 `queued`、progress=0、retry_count=0、清空错误；不新建重复资料；保留原来源。<br>**2.** 等待任务重新处理过程，再对已成功任务重复调用重试。<br>→ 预期：重试后任务成功且资料恢复 `indexed`；对 succeeded 任务再次重试返回 `409 IMPORT_NOT_RETRYABLE` 且不改变任务。 | QA 数据；若损坏文件无法原地修复，仅验证重试状态机并注明 | — | — |
| TC-RB-IMP-007 | 任务取消 | 导入任务取消不留可检索半成品且可重试 | P1 | 状态迁移/异步/状态迁移 | BR §3.3 取消；API /import-jobs/{id}/cancel；TA DOC-06 | QA 知识库；准备较大但合规的 TXT 或使用可控延迟网络条件以命中 running 阶段 | QA job/资料 ID；唯一关键词 | **1.** 启动导入任务，在 queued/running 且未完成时点击/调用取消。<br>→ 预期：返回 `200`；任务最终 `cancelled`；取消后资料不处于可检索的 indexed 状态，旧 chunk 不可检索；无新 delta。<br>**2.** 立即检索该资料唯一关键词；再点击重试该任务。<br>→ 预期：检索无命中；重试复用同一任务与资料，重新排队并可在完成后索引；重复取消终态任务返回 `409 IMPORT_NOT_CANCELLABLE`。 | QA 数据；若任务过快成功未命中取消窗口，记录未覆盖并改用重建任务取消 | — | — |
| TC-RB-IMP-008 | URL 导入 | URL 导入成功与 SSRF 危险 URL 拒绝 | P0 | 功能/安全/等价类 + 攻击面检查 | BR §3.2 URL 导入/SSRF；API /import-url；TS T11 | QA 知识库；准备稳定公开 HTML 页面（如 https://example.com）；准备危险 URL 列表 | 公开 HTML URL；`http://127.0.0.1`、`http://169.254.169.254`、`javascript:`、含用户名密码 URL、内网 IP 变体 | **1.** 在导入向导/接口提交公开 HTML URL。<br>→ 预期：返回 `202 {jobs}`；创建 URL 资料与 queued 任务；Worker 抓取成功后资料 `indexed`、抽取文本入分块；失败时错误应是服务端抓取原因而非浏览器 CORS。<br>**2.** 依次提交危险 URL 列表。<br>→ 预期：全部在创建任务前返回 `400 VALIDATION_FAILED` 或 `URL_FORBIDDEN`；不创建资料/任务；不发起服务端内网请求；无 SSRF 副作用。 | 只提交安全危险样例，不实际访问内网目标 | — | — |
| TC-RB-IMP-009 | 自定义文本与幂等 | 自定义文本导入、重复拒绝与幂等键重放/冲突 | P1 | 功能/幂等/状态迁移 + 等价类 | BR §3.2 自定义文本/幂等；API /custom-text；TS T24 | QA 知识库；准备唯一文本；生成 `Idempotency-Key` 两个 | 唯一文本 `QATEXT<runId>`；相同 key 同请求体；相同 key 不同请求体 | **1.** 使用 `Idempotency-Key: K1` 提交自定义文本。<br>→ 预期：返回 `202`，创建 pending 自定义资料与 queued 任务；任务完成后 `indexed`，文本可检索。<br>**2.** 用相同 K1 与相同请求体重放；再用相同 K1 与不同文本提交。<br>→ 预期：同键同体重放原响应，不新建资料/任务；同键异体返回 `409 IDEMPOTENCY_CONFLICT` 且无副作用。<br>**3.** 提交仅空格文本、与已有内容相同的文本（复用另一 key）。<br>→ 预期：空文本返回 `400 VALIDATION_FAILED`；重复内容返回 `409 DOCUMENT_DUPLICATE`；不新增记录。 | QA 知识库；结束后清理 | — | — |
| TC-RB-IMP-010 | 任务进度与恢复 | 导入任务进度单调、失败摘要脱敏与已终态幂等 | P1 | 异步/可观测/状态迁移 + 错误推测 | BR §3.3 进度/入队恢复；API GET /import-jobs/{id} | QA 知识库；启动一个可观察的导入任务（小文件/自定义文本） | QA job ID；轮询间隔 500–1500ms；访问详情/列表 | **1.** 提交导入后轮询任务直到终态，记录 stage/progress 变化。<br>→ 预期：progress 在 0–100 内单调推进，stage 属定义集合；终态后不再变化；不出现提前 100 或假 succeeded。<br>**2.** 检查失败任务（如有）与已终态任务重复投递/查询结果。<br>→ 预期：失败摘要为安全文案且不含堆栈/Key/上游响应正文；已终态任务重复查询稳定，重复投递不复活或重复产生分块。 | QA 任务；测试结束清理 | — | — |

#### 7.8 黑盒 · 数据与站点管理（10 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-DATA-001 | 数据概览 | 数据与备份页统计、配额、回收站概览与敏感信息 | P1 | 功能/安全/检查表 | BR §8/§10；PRD 数据页 | 账号 A 已登录；打开 `/settings/data`；记录页面统计 | 知识库/资料/分块/会话/存储配额/回收站计数；页面源码；视口 390×844 | **1.** 查看统计卡、配额进度、回收站数量与最近任务列表，刷新页面。<br>→ 预期：数值与接口一致；配额/回收站计数口径正确；数据仅本人；移动端可滚动无溢出。<br>**2.** 检查 DOM、网络响应与错误提示中是否包含 OSS 内部路径、数据库连接串或密钥。<br>→ 预期：不出现内部密钥/连接串/私有 `oss_key`；错误提示安全；危险操作有明确说明与二次确认。 | 只读 | — | — |
| TC-RB-DATA-002 | 标准备份 | 标准备份导出、任务唯一性与签名下载范围 | P2 | 功能/异步/安全/场景法 + 状态迁移 | BR §8 标准备份；API POST /backups + /download；TA DATA-01 | 账号 A 已登录；用户确认允许生成一份 QA 备份产物；记录当前数据 | 标准 JSON 导出（`include_trash=false`）；二维码/签名下载地址；同时只允许一个活动备份 | **1.** 发起标准导出并观察任务状态与列表；如有活动任务则再次发起。<br>→ 预期：返回 `202`；状态 `queued→running→succeeded`；同一用户同时只允许一个 queued/running，冲突返回 `409 BACKUP_IN_PROGRESS`。<br>**2.** 完成后获取 900 秒签名下载地址并下载 JSON；再篡改签名/等待过期后访问。<br>→ 预期：下载返回 attachment JSON；JSON 包含知识库/资料/分块/会话/记忆/设置数据，排除 API Key、模型服务/绑定、密文、向量、OSS 原文件和 Cookie；有效签名可下载，篡改/过期返回 `403 FORBIDDEN`。 | 会生成真实备份记录/对象；执行前需确认；完成后如 UI 支持删除测试备份则清理；授权：是-生成真实备份需确认 | — | — |
| TC-RB-DATA-003 | 加密备份 | 加密备份错误密码/损坏文件不破坏现有数据 | P1 | 安全/异常/错误推测 + 边界值 | BR §8 加密备份；API POST /backups + /backups/import；TA DATA-02/03 | 账号 A 已登录；用户确认可生成一份加密备份；不执行正确密码覆盖导入 | 密码 <8 位；正确 8 位以上密码；错误密码；损坏/截断备份文件；`overwrite=true` | **1.** 分别用 <8 位密码与合法密码发起加密导出。<br>→ 预期：弱密码返回 `400 BACKUP_PASSWORD_WEAK`；合法密码返回 `202` 并生成 PBKDF2/AES-GCM 信封；密码不落明文/日志；任务终态清理密码密文。<br>**2.** 用错误密码、损坏文件、以及不带 `overwrite=true` 的请求导入备份；核对原数据与任务列表。<br>→ 预期：错误密码返回 `400 BACKUP_DECRYPT_FAILED`；损坏/版本不支持返回 `422 BACKUP_INVALID_FILE`；缺少 overwrite 返回 `400 VALIDATION_FAILED`；均不创建任务、不触碰原知识库/会话/记忆。 | 不执行成功覆盖导入；生成真实备份需确认；授权：是-生成真实备份且禁止成功覆盖主账号 | — | — |
| TC-RB-DATA-004 | 备份导入契约 | 备份导入 multipart 严格字段与未确认拒绝 | P1 | 安全/校验/等价类 + 错误推测 | BR §8 导入；API POST /backups/import；TA DATA-06 | 账号 A 已登录；仅发送无效/未确认请求，不执行有效覆盖 | 缺少 overwrite、`overwrite=false`、`overwrite=TRUE`、未知字段、超大/空文件 | **1.** 调用导入接口分别不传 overwrite、传 `false`、传大写 `TRUE`、附加未知字段。<br>→ 预期：均返回 `400 VALIDATION_FAILED`；不创建导入任务；不改变当前数据。<br>**2.** 提交空文件或超过 50MB 的测试文件。<br>→ 预期：空/超限文件返回安全校验错误（如 `400/422/413` 按契约）；不创建任务，不写半成品。 | 仅无效请求，不执行覆盖导入；授权：是-涉及覆盖导入但只测拒绝路径 | — | — |
| TC-RB-DATA-005 | 回收站操作 | 回收站顶层计数、恢复、彻底删除与清空确认 | P1 | 功能/数据一致性/状态迁移 + 边界值 | BR §7 回收站；API GET /trash + /restore + /purge + /empty；TA DATA-04 | 账号 A 回收站中存在本轮创建的 QA 一次性条目；不包含用户历史数据（如无法保证则不执行清空） | QA 知识库/资料/会话/记忆；回收站计数；空回收站对照（可用一次性账号） | **1.** 打开回收站核对各类型计数与顶层条目。<br>→ 预期：仅显示本人 `deleted_at` 非空顶层条目；知识库级联资料不单列；计数与列表一致；无他人数据。<br>**2.** 恢复一条 QA 条目，彻底删除另一条 QA 条目并确认，再重复调用 purge。<br>→ 预期：恢复后回到原位置/状态；purge 返回 `202` 并从回收站消失，重复 purge 返回 `404 TRASH_ITEM_NOT_FOUND`。<br>**3.** 仅当回收站全部为本轮 QA 条目且获授权时，验证清空操作二次确认并取消；不实际清空用户历史。<br>→ 预期：清空入口说明影响范围，取消无副作用；若授权执行则返回 `202 {accepted}` 且计数一致；未授权则标记跳过。 | 严禁操作非 QA 历史条目；清空需额外授权；授权：是-仅限全 QA 条目且需确认 | — | — |
| TC-RB-DATA-006 | 账号注销 | 账号注销入口、二次确认与取消（不对主账号提交） | P1 | 安全/界面/场景法 | BR §2.2 注销；PRD 数据页；TA AUTH-08/09 | 账号 A 已登录；打开 `/settings/data`；不请求注销验证码、不提交注销 | 注销卡片、确认弹窗、取消按钮、联系邮箱说明 | **1.** 定位注销账号卡片并打开确认弹窗，检查风险说明与验证码入口。<br>→ 预期：明确写明“注销后不可恢复”、全部会话失效与数据清理影响；仅当前登录账号可请求 `delete_account` 验证码；有取消入口。<br>**2.** 点击取消/关闭弹窗，刷新页面。<br>→ 预期：不发送注销请求、不发送验证码邮件、账号状态与会话不变。 | 禁止对主账号或任何真实用户提交注销；完整注销仅白盒/一次性账号另测；授权：是-禁止提交 | — | — |
| TC-RB-ADMIN-001 | 站点配置权限 | 站点配置入口与管理员 API 权限隔离 | P0 | 权限/安全/权限矩阵 | BR §2.3/§9；API PATCH /admin/site-config；TA SITE-03 | 准备账号 A（角色待确认）与账号 B（普通用户）如可获得；分别建立独立浏览器上下文；未登录上下文 C | 账号 A/B CookieJar；`/admin/site-config` 与对应 PATCH 请求；未登录请求 | **1.** 各上下文访问 `/admin/site-config` 与菜单入口。<br>→ 预期：仅 `role=admin` 且在 `ADMIN_EMAILS` 中的账号可见/可访问；普通用户菜单隐藏且页面拒绝/重定向；未登录跳转登录；不泄露配置内容。<br>**2.** 普通用户、未登录用户及被移出管理员清单的账号调用 `PATCH /api/v1/admin/site-config`（无效/无副作用请求）。<br>→ 预期：返回 `403 FORBIDDEN`（未登录 `401`）；不改变配置；记录权限拒绝审计；角色与清单双校验均生效。 | 若只有账号 A 无法验证非管理员/管理员双面，标记部分 BLOCKED；不修改配置 | — | — |
| TC-RB-ADMIN-002 | 站点配置只读 | 站点配置字段与公开页面/接口联动只读核对 | P1 | 功能/一致性/对照检查 | BR §9；API GET /site-config + /admin/site-config；TA SITE-01 | 账号 A 为管理员时打开 `/admin/site-config`；否则仅做公开接口与页面核对 | 当前站点配置：site_name、logo_url、favicon_url、icp_number、privacy_policy_url、terms_url、announcement | **1.** 读取公开接口 `GET /site-config` 与 `GET /admin/site-config`（有权限时）。<br>→ 预期：两处生效配置一致；公开接口不返回敏感字段；缓存生效不超过 60 秒；无内网路径/密钥泄漏。<br>**2.** 核对 `/login`、`/`、`/about` 与协议页的站点名、Logo、Favicon、备案号、协议入口与公告。<br>→ 预期：展示与配置一致；备案外链 rel 正确；公告仅非空时在登录页与主界面顶部显示。 | 只读，不保存任何配置 | — | — |
| TC-RB-ADMIN-003 | 站点配置校验 | 危险 URL、脚本 SVG 与超大/超尺寸 Logo 拒绝 | P1 | 安全/边界/攻击面检查 + 边界值 | BR §9 Logo/URL；API POST /admin/site-config/logo；TA SITE-02 | 管理员账号（若不具备则标记 BLOCKED）；打开站点配置；准备无效测试输入，不产生有效保存 | Logo URL：`javascript:`、`data:`、`file:`；SVG 含 script/onload/外部引用；位图 31px、2001px、>2MB；公告 501 字符 | **1.** 在 Logo/协议字段输入危险 URL 并上传含脚本 SVG、超限位图。<br>→ 预期：前端/服务端拒绝并返回字段错误；危险协议、SVG 脚本、超限文件均不接受；原配置不变。<br>**2.** 提交含未知字段或 501 字符公告的配置更新（无效值）。<br>→ 预期：返回 `400 VALIDATION_FAILED`；整体拒绝且不产生部分更新；不写入假审计记录；原配置保持。 | 只提交无效输入；若误触发保存需回滚；管理员权限缺失则 BLOCKED；授权：是-管理员配置操作需谨慎 | — | — |
| TC-RB-ADMIN-004 | 公告展示 | 站点公告纯文本展示、关闭与清空（需授权） | P2 | 功能/安全/场景法 | BR §9 公告；TA SITE-04 | 管理员账号；仅在用户逐项授权临时公告内容与恢复时执行 | 临时公告 `QA公告-<runId>`；关闭状态；清空公告 | **1.** 保存临时 QA 公告，打开登录页与登录后主界面查看。<br>→ 预期：公告以纯文本显示在登录/注册页与主界面顶部，可关闭；HTML 标签不执行；关闭后当前会话不再显示。<br>**2.** 清空公告并刷新所有页面，恢复原配置。<br>→ 预期：清空后不再展示；原配置恢复一致；操作产生管理员审计记录（白盒核对）。 | 会修改线上站点配置；默认不执行，需用户授权；授权：是-修改线上公告需授权 | — | — |

#### 7.9 黑盒 · 安全与兼容（8 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-SEC-001 | 认证与错误模型 | 未登录业务 API 统一 401 与错误模型/request_id | P0 | 安全/契约/接口矩阵 | BR §1/错误目录；API 全局；TA §3 通用 | 无 Cookie；分别请求以下 GET/只读接口 | `/api/v1/auth/me`、`/knowledge-bases`、`/documents`、`/chat/sessions`、`/memories`、`/usage/summary`、`/retrieval-logs`、`/trash`、`/backups`、`/admin/site-config` | **1.** 依次发起未登录/无效会话 Cookie 请求。<br>→ 预期：受保护接口均返回 `401`，错误体符合 `{error:{code,message,request_id}}`；不返回业务数据、堆栈或 SQL。<br>**2.** 检查响应头 `request_id` 与响应体 `error.request_id` 一致且可追踪。<br>→ 预期：`request_id` 存在、非空、一致；不包含敏感内部路径或上游原始错误。 | 只发只读请求，不触发写入 | — | — |
| TC-RB-SEC-002 | CSRF/同源 | 跨源 Origin/Sec-Fetch-Site 的写请求被拒绝 | P0 | 安全/CSRF/攻击面检查 + 对照 | BR §1/§9；API 安全说明；TS §5 | 账号 A 已登录；使用其 Cookie；选择无副作用可恢复写接口（设置/记忆/知识库空校验等） | 伪造 `Origin: https://evil.example`；缺失 Origin；`Sec-Fetch-Site: cross-site`；同源正常请求对照 | **1.** 在已登录会话下向写接口发送带跨源 `Origin` 或 `Sec-Fetch-Site: cross-site` 的请求。<br>→ 预期：返回 `403 FORBIDDEN`；数据、会话、任务状态均不变；不产生审计假记录。<br>**2.** 发送同源 Origin 的最小合法/空校验请求作对照。<br>→ 预期：同源请求通过 Origin 校验并进入正常参数校验（如 `400`），未被误判为 CSRF；写操作行为符合契约。 | 不要选择真实删除/注销接口；使用设置或空 PATCH 等无副作用请求 | — | — |
| TC-RB-SEC-003 | 对象级越权 | 随机 UUID 与账号 B 资源的 IDOR 统一拒绝且无副作用 | P0 | 安全/权限/权限矩阵 | BR §1 归属；TS §5 越权；API 各资源 | 账号 A 已登录；需账号 B 及其一个 QA 资源 ID 验证“存在但属于他人”；无账号 B 时仅随机 UUID 部分可执行并标注缺口 | 账号 B 的知识库/资料/分块/会话/run/记忆/反馈/备份 ID；随机 UUID；A 的会话 CookieJar 与 B 的 CookieJar 严格隔离 | **1.** 以账号 A 会话读取/修改/删除随机 UUID 的资源接口（仅无副作用读取或无效请求，避免真删）。<br>→ 预期：均返回 `404` 对应资源错误码；不泄露存在性、名称或内容；不产生写入。<br>**2.** 以账号 A 会话访问账号 B 的真实 QA 资源 ID（读取/检索/反馈/重试/导出）。<br>→ 预期：全部返回 `404`；B 的数据与资源状态未被修改；A 与 B 使用独立 Cookie 存储，未共用会话。 | 需要账号 B 才可完整验证；禁止对用户真实资源做删除/修改 | — | — |
| TC-RB-SEC-004 | XSS | 用户输入 XSS 负载按纯文本渲染不执行 | P1 | 安全/XSS/攻击面检查 | BR §9 公告纯文本；TS §5 安全 | 账号 A 已登录；使用本轮 QA 名称/记忆/会话标题承接 payload；仅使用无害 payload | `<img src=x onerror=alert(1)>`、`<script>alert(1)</script>`、`"><svg/onload=alert(1)>`；监听 dialog 与 DOM 注入 | **1.** 依次在 QA 知识库名、QA 资料名、QA 记忆、QA 会话标题与 QA 公告（如获授权）写入 payload 并保存。<br>→ 预期：写入成功但所有列表/详情/选择器均按纯文本展示或转义；不弹 dialog、不执行 onerror/onload、不注入可执行 DOM。<br>**2.** 刷新页面、进入详情与引用/回收站等展示位复检。<br>→ 预期：无存储型 XSS 触发；页面布局不被破坏；QA 数据可正常清理。 | 仅无害 payload；测试后清理 QA 数据 | — | — |
| TC-RB-SEC-005 | 传输与响应头 | HTTPS、安全响应头与 Cookie 安全属性 | P0 | 安全/配置/检查表 | TS §5 安全；配置与密钥规范；TA §5 | 从测试机访问生产域名，使用 HTTPS 与 HTTP 各一次；登录后记录 Cookie | 生产 `https://ragbase.odopen.top`；响应头；session Cookie | **1.** 访问 HTTP 地址确认跳转 HTTPS；检查 HSTS、X-Content-Type-Options、点击劫持防护/CSP 等响应头。<br>→ 预期：HTTP 跳转 HTTPS；TLS 正常；关键安全头缺失项按项目基线登记；不暴露服务器版本或内部路径。<br>**2.** 登录后检查会话 Cookie 的 `Secure`、`HttpOnly`、`SameSite`、`Path`、有效期与滑动续期行为。<br>→ 预期：Cookie 具备安全属性；JS 无法读取；仅 HTTPS 发送；退出/重置/注销后失效；不出现 URL 中传递会话标识。 | 只读网络检查 | — | — |
| TC-RB-SEC-006 | 敏感信息泄露 | 前端包、接口与错误响应不泄露密钥/内部配置 | P0 | 安全/敏感信息扫描 + 错误对照 | 配置与密钥规范；TS §5；API 错误模型 | 账号 A 已登录与未登录各检查一次；只做只读扫描 | 页面 HTML/JS、API 响应、错误响应；敏感字段模式：完整 API Key、DATABASE_URL、SESSION_SECRET、APP_ENCRYPTION_KEY、OSS/RAM 密钥、SMTP 密码 | **1.** 保存登录/首页/模型服务/数据页 HTML 与主要 JS，扫描敏感字段模式。<br>→ 预期：不出现真实密钥、连接串、SMTP/OSS 配置或私有内网地址；模型服务仅出现掩码/last4。<br>**2.** 触发一次参数校验错误，检查响应体与前端提示。<br>→ 预期：错误为安全业务文案和 request_id；不包含堆栈、SQL、上游响应正文或密钥；扫描命中的值不得写入报告。 | 扫描只输出范围与结果，不输出命中原值 | — | — |
| TC-RB-COMPAT-001 | 多视口与可访问性 | 核心页面多视口无溢出/运行错误与基础可访问性 | P1 | 兼容/无障碍/检查表 | TA §5；UI-01/02；TS §6 响应式 | 视口 360×648、390×844、1440×900；登录/未登录各遍历核心路由 | 路由：公开页、首页、知识库列表/详情、资料列表/详情、模型服务、用量、记忆、设置、数据、关于、协议页 | **1.** 逐页加载并等待网络空闲，记录 `scrollWidth>innerWidth`、布局重叠、console error 与 pageerror。<br>→ 预期：目标视口无横向溢出、无控件重叠/关键内容裁切；除预期 404 资源外无运行错误。<br>**2.** 抽查键盘 Tab/Enter 导航、焦点可见性、按钮可读名称与触控热区。<br>→ 预期：核心流程可键盘完成；焦点可见；按钮/图标有可读名称；移动端触控目标≥40px。 | 只读浏览，不触发破坏性操作 | — | — |
| TC-RB-PERF-001 | 基础性能基线 | 健康检查与基础页面响应基线采集 | P2 | 性能/基线/测量 + 基线 | TA §5 性能目标；API GET /health | 从测试机访问生产；不执行压测；记录测试时间、工具版本 | `GET /api/v1/health` 连续 5 次；登录页与登录后首页各 3 次；记录每次耗时/状态 | **1.** 连续请求健康检查 5 次并记录状态码、耗时与响应体字段。<br>→ 预期：均返回 `200`；响应区分存活/就绪语义且不泄露敏感配置；原始耗时保存为基线，不虚报 SLA。<br>**2.** 打开登录页和首页各 3 次，记录可交互/加载完成时间与失败情况。<br>→ 预期：页面正常加载；记录 p50/p95 原始样本（样本量不足以推断容量时明确标注）；不因单次慢请求判产品缺陷。 | 轻量只读请求，避免影响线上；结果为基线非正式性能验收 | — | — |

#### 7.10 黑盒 · 提示与反馈一致性（18 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-UI-001 | 载体选择规则 | 六类场景提示载体的唯一性与无重复显示 | P0 | 界面/规范/场景法 + 检查表 | 企业基线：单一提示载体矩阵（字段→内联、提交→区块内联、首屏→错误态、操作结果→Toast、环境风险→常驻警告条、不可逆→确认弹窗）；TS §6 状态 | 账号 A 已登录；Playwright 可拦截并伪造接口失败；分别准备各场景入口 | 字段非法输入；保存接口 503；列表首屏 503；保存成功；未配置模型/检索降级；删除确认弹窗 | **1.** 在注册/创建知识库表单输入非法字段（空名称、非法邮箱、超长名称）并提交。<br>→ 预期：错误仅出现在对应字段下方（字段级内联，aria-invalid + aria-describedby）；不同时叠加表单顶部错误或错误 Toast。<br>**2.** 拦截“保存/创建”接口返回 503 后点击提交。<br>→ 预期：错误仅以区块内联错误展示（role=alert），草稿保留；不同时弹出同义错误 Toast。<br>**3.** 拦截列表首屏接口返回 503 并刷新页面。<br>→ 预期：内容区展示页面级错误态（图标+标题+说明+重试按钮）；不以底部 Toast 代替页面错误态；重试按钮可重新发起真实请求并恢复。<br>**4.** 执行一次成功保存；再触发环境级风险（未配置对话模型时发送、检索降级为关键词）。<br>→ 预期：成功结果用 Toast；环境级风险用常驻警告条/警告提示（非自动消失 Toast 作为唯一载体），用户关闭或问题解除前保持可见。<br>**5.** 点击删除知识库等不可逆操作。<br>→ 预期：先弹确认弹窗（危险色确认按钮、可取消）；取消后无请求与副作用；确认后才执行。 | 仅拦截请求或使用 QA 数据；不实际删除非 QA 资源 | 静态审查观察（未线上执行）：缺统一载体规则，同一“加载失败”在不同页面分别走 Toast（home_client L148）、内联（home_client L406）、页面错误态；站点配置保存失败（site_config_client L139-141）与对话流断流（chat_client L506-507、L856）同时弹错误 Toast 又显示内联错误；登录本地字段校验错误也放在表单顶部。 | DEF-RB-UI-003 |
| TC-RB-UI-002 | Toast 语义分级 | Toast 四级语义、图标与语义色的一致性 | P0 | 界面/规范/检查表 | 企业基线：成功/警告/错误/信息四级语义；原型 `.toast.success/.error`；UI-04 状态色 | 账号 A 已登录；打开可触发 Toast 的页面（知识库/设置/模型服务） | 触发成功类（保存成功）、信息类（已还原未保存更改）、警告类（第 6 个附件/未配置模型）、错误类（接口 503）各 1 次 | **1.** 分别触发四类消息，记录 Toast 的图标、语义色与文案。<br>→ 预期：四类语义可区分：成功=对勾+成功色，错误=错误图标+危险色，信息=信息图标+中性/信息色，警告=警告三角+警告色；同一语义在不同页面样式一致。<br>**2.** 在浅色与深色主题下读取 Toast 图标/文字的计算样式颜色。<br>→ 预期：颜色来自语义令牌（`--color-success/--color-warning/--color-danger` 或对应完整色值）；警告与错误可明显区分；不得用灰色信息样式承载警告。 | 仅触发提示，不改数据 | 静态审查观察（未线上执行）：Toast 仅支持 `success/error/info` 三种 tone，图标集无警告三角，“第 6 个附件、未配置模型、生成中再次发送”等警告语义场景均以 `info`（信息图标）呈现；`--color-warning*` 令牌在 `globals.css` 中定义但被引用 0 次。 | DEF-RB-UI-001 |
| TC-RB-UI-003 | 警告语义场景 | 警告类场景的提示级别与常驻性 | P0 | 界面/规范/检查表 + 场景法 | 企业基线：环境级风险常驻警告条；原型 `.alert-strip.warning`；BR §3/§4/§5 前置风险 | 账号 A 已登录；准备未配置对话模型、检索降级、附件超限三类场景 | 附件第 6 个；未配置 chat 模型；生成中再次发送；知识库检索降级 `degraded=true` | **1.** 在对话输入区尝试添加第 6 个附件、在生成中再次发送、在未配置模型时发送。<br>→ 预期：均以警告级提示呈现（警告色/警告图标或常驻警告条）；文案说明原因与处理动作；不得使用中性灰“信息”图标。<br>**2.** 在知识库检索测试触发关键词降级（`degraded=true`）。<br>→ 预期：展示常驻警告条/警告文本，说明“向量模型不可用，已降级为全文检索”；颜色与图标使用警告令牌；刷新后仍能反映真实降级状态。 | 仅触发本地校验/只读检索；不修改模型绑定 | 静态审查观察（未线上执行）：附件上限、未配置模型、生成中发送三处均为 `showToast(..., "info")`；检索降级仅为裸文本 `.fg-params-degraded`（硬编码 `#b54708`，无图标、无警告条容器）。 | DEF-RB-UI-001、DEF-RB-UI-011 |
| TC-RB-UI-004 | Toast 无障碍 | Toast 的角色、读屏播报、手动关闭与停留时长 | P0 | 无障碍/可用性/检查表 | 企业基线：错误用 role=alert/assertive，其余 polite；可手动关闭；错误停留足够阅读时间；TA §5 可访问性 | 账号 A 已登录；启用浏览器可访问性树检查 | 成功与错误 Toast 各 1 次；最长错误文案（约 30–60 字） | **1.** 触发成功与错误 Toast，检查 `role`、`aria-live`、`aria-atomic`。<br>→ 预期：容器或条目满足：错误为 `role=alert`（或 `aria-live=assertive`）；成功/信息为 `role=status` + `aria-live=polite`；不打断当前焦点。<br>**2.** 在 Toast 显示期间寻找关闭按钮并点击；再次触发错误 Toast 并计时。<br>→ 预期：每条 Toast 可手动关闭且关闭后不再出现；错误 Toast 停留时间足够读完（建议≥8 秒或常驻直到关闭）；成功/信息自动消失（约 3–5 秒）；鼠标悬停/聚焦时暂停计时。 | 只读触发 | 静态审查观察（未线上执行）：`ToastProvider` 容器统一为 `role="status" aria-live="polite"`，错误提示也走 polite；无关闭按钮；所有 tone 固定 3200ms 自动消失，无悬停暂停。 | DEF-RB-UI-006 |
| TC-RB-UI-005 | 字段级错误 | 字段级错误的唯一位置、关联属性与不清空输入 | P1 | 界面/无障碍/等价类 | 企业基线：字段错误只挂在对应字段下方并关联 aria-describedby；UI-04/TA §5 | 未登录打开 `/register`；账号 A 打开知识库新建弹窗 | 非法邮箱；11 位密码；空知识库名；81 字知识库名 | **1.** 在注册页分别输入非法邮箱、11 位密码并移出焦点/提交。<br>→ 预期：错误显示在对应输入框下方，仅该字段标红（`aria-invalid=true`、`aria-describedby` 指向错误文本）；不把错误显示在表单顶部，也不弹 Toast；已输入内容保留。<br>**2.** 在知识库新建弹窗输入空名称与 81 字名称提交。<br>→ 预期：空值/超长错误分别显示在名称字段下方且文案对应；按钮提交被阻止或返回 400 后错误回显到字段；弹窗不关闭、已填内容不丢失。 | 不提交真实创建 | 静态审查观察（未线上执行）：字段提示存在 `.fieldHint`、`.kb-field-error`、`.fg-ai-hint`、`.ri-param-error` 等多套样式；登录/注册的本地字段校验（邮箱格式、密码规则）通过表单顶部 `AuthNotice` 反馈，而非挂在字段下方。 | DEF-RB-UI-003 |
| TC-RB-UI-006 | 区块内联错误 | 保存/提交失败时的内联位置、草稿保留与无双通道 | P1 | 界面/异常/错误推测 | 企业基线：区块内联错误唯一、保留草稿、role=alert；不叠加 Toast | 账号 A 已登录；Playwright 拦截目标写接口返回 500 或 503 | 站点配置保存；知识库新建；模型服务保存；各自拦截一次 | **1.** 在站点配置/知识库新建/模型服务保存时拦截接口返回 503 并提交。<br>→ 预期：错误以区块内联展示在提交区域附近（`role=alert`），文案含服务端 message；表单草稿、已填字段、开关状态全部保留。<br>**2.** 同时观察页面是否出现同义 Toast、检查请求次数。<br>→ 预期：不再叠加同义错误 Toast（同一错误只有一处主提示）；请求仅发送 1 次；按钮恢复可重试；点击重试可重新提交。 | 仅拦截请求，不改线上配置 | 静态审查观察（未线上执行）：站点配置保存失败同时执行 `setFormError(message)` 与 `showToast("保存失败，请检查填写内容后重试", "error")`，同一错误双通道展示且两处文案不一致；对话流断流同时写 `streamErrorToast` 与 `.chat-run-error`。 | DEF-RB-UI-003 |
| TC-RB-UI-007 | 页面级错误态 | 页面级错误态的样式统一、重试文案与真实重试 | P1 | 界面/异常/检查表 | 企业基线：首屏/列表失败用页面级错误态 + 统一“重试”按钮；原型/相邻空态样式 | 账号 A 已登录；Playwright 拦截各列表/详情首屏接口返回 503 | `/knowledge-bases`、`/knowledge-items`、`/usage`、`/ai-services`、`/knowledge-items/:id` | **1.** 逐个拦截首屏接口返回 503 并打开页面。<br>→ 预期：每页显示页面级错误态（图标+中文标题+原因说明+重试按钮，`role=alert`），与“空数据”空态明确区分；不出现英文报错、堆栈或数字 0 冒充数据。<br>**2.** 核对各页重试按钮文案与点击行为，并解除拦截后点击。<br>→ 预期：按钮文案统一为“重试”（不得混用“重新加载”）；点击后重新发起真实请求，按钮显示加载中防重复；成功后恢复数据并清除错误态。 | 仅拦截请求；不改数据 | 静态审查观察（未线上执行）：页面错误态存在 `.error-state`、`.kb-error-state`、`.fg-detail-error-state` 三套近似实现；重试按钮文案“重试”（对话资料加载、知识库详情）与“重新加载”（模型服务、知识库列表、资料列表）混用。 | DEF-RB-UI-004 |
| TC-RB-UI-008 | 错误可追踪性 | 错误提示中的 request_id 与响应一致性及脱敏 | P1 | 可观测/可用性/场景法 | 企业基线：错误提示附 request_id 供工单定位；API 错误体 `{error:{code,message,details},request_id}` | 账号 A 已登录；Playwright 记录接口响应头/响应体中的 request_id | 触发 404/422/503 三类真实错误各 1 次 | **1.** 触发一次可稳定复现的 4xx/5xx 错误，记录响应体 `request_id`。<br>→ 预期：错误 Toast/内联错误/错误态中展示“错误编号/请求编号”及同一 `request_id` 值（可点击复制或提供复制按钮）；同时展示可理解的中文 message。<br>**2.** 检查错误展示内容与 DOM/控制台。<br>→ 预期：不展示堆栈、SQL、内部路径、上游原始响应、Cookie 或密钥；错误编号格式为脱敏 ID；控制台无敏感日志。 | 仅触发无害错误 | 静态审查观察（未线上执行）：`src/lib/ui/api_client.ts` 已解析 `ApiError.requestId`，但 `src/app` 与 `src/components` 中无任何位置展示该 ID，用户报障无法从界面提供定位信息。 | DEF-RB-UI-005 |
| TC-RB-UI-009 | 深色主题对比度 | 深色主题下全部提示/错误通道的对比度与底色适配 | P0 | 界面/无障碍/检查表 + 测量 | 企业基线：WCAG AA 正文≥4.5:1、大字号/图标≥3:1；UI-04 状态色；深色主题令牌 | 账号 A 已登录；切换到深色主题；准备对比度计算脚本（读取前景/背景计算 RGB 亮度比） | Toast 成功/错误；字段错误；区块内联错误；页面级错误态；数据页错误横幅；降级文本；确认弹窗 | **1.** 在深色主题下逐通道触发并截图，记录计算样式的前景色与背景色。<br>→ 预期：所有通道前景/背景对比度：正文≥4.5:1、图标/大字号≥3:1；不得出现浅色卡片/浅粉底残留（如 `#fff5f5`、`#fdeceb` 在深色下发亮）；不因深色主题导致提示不可读。<br>**2.** 在浅色主题下重复同一组通道。<br>→ 预期：浅色与深色均满足对比度阈值；同一语义在两套主题下均使用语义令牌；切换主题后已显示的错误/横幅样式同步更新。 | 只读触发，不保存主题变更或保存后还原 | 静态审查观察（未线上执行）：`globals.css` 34 条 `data-theme="dark"` 覆盖规则无一条命中错误态/错误横幅/字段提示/降级文本；`.fg-data-errorbanner`（`#fff5f5` 底 + `#b42318`）、`.kb-form-error`（`#fdeceb` 底 + `#b42318`）、`.fg-ce-error`、`.fgi-inline-error`、`.fg-items-error`、`.fg-params-degraded` 均为硬编码浅色值，深色下对比度与视觉一致性需修复。 | DEF-RB-UI-002 |
| TC-RB-UI-010 | 移动端提示布局 | 360×648/390×844 下 Toast 与内联提示的遮挡、换行与可关闭性 | P1 | 兼容/可用性/边界值 + 检查表 | 企业基线：移动端提示不遮挡主操作、不溢出、可关闭；TS §6.16 响应式 | 移动视口 360×648、390×844；账号 A 已登录；准备超长错误文案 | 对话页底部输入区；保存失败长文案；连续 3 条 Toast | **1.** 在对话页触发错误 Toast，测量 Toast 包围盒与输入框/发送按钮/移动端底部导航的相交情况。<br>→ 预期：Toast 不遮挡输入框、发送按钮或主操作按钮；不超出视口左右边界；可正常阅读或关闭。<br>**2.** 触发包含 60 字以上的错误文案与连续 3 条 Toast，观察换行、截断与堆叠。<br>→ 预期：文案完整换行显示、不截断不横向溢出；多条堆叠不超过视口高度且不重叠；每条均可关闭或按时消失；页面无横向滚动。 | 只读触发 | 静态审查观察（未线上执行）：`.toast-wrap` 为 `position:fixed; bottom:24px; left:50%` 居中，CSS 未定义 `max-width`/`width` 约束，`.toast` 无关闭按钮；超长文案换行与对话页输入区遮挡需在真机视口实测确认。 | DEF-RB-UI-006 |
| TC-RB-UI-011 | 站点公告条 | 未登录公告条的位置、关闭记忆与纯文本渲染 | P2 | 界面/安全/场景法 | BR §9 公告纯文本 ≤500；原型 announcement-bar；企业基线：会话内可关闭、不写用户配置 | 站点配置存在公告文案（由管理员预先配置，本轮不修改配置）；未登录打开 `/login`、`/register`、`/forgot` | 公告纯文本（含尖括号/超链接样式字符串，验证不被当作 HTML 执行） | **1.** 打开登录/注册/找回页查看公告条位置、样式与关闭按钮。<br>→ 预期：公告条位于页面顶部、`role=status`、含信息图标与可读名称的关闭按钮；文本按纯文本渲染，不执行 HTML/脚本；长文本换行且不溢出。<br>**2.** 点击关闭后刷新页面；重新打开新标签/新会话访问。<br>→ 预期：同会话内刷新后不再显示；新会话重新显示；关闭行为不写用户配置或服务端数据；不产生额外请求。 | 只读浏览；不修改站点配置 | 静态审查观察（未线上执行）：`AuthAnnouncement` 仅在 `(auth)/layout.tsx` 渲染（登录/注册/找回页），关闭状态存 `sessionStorage` 的 `ragbase_auth_announcement_dismissed:<announcement>`，不写用户配置；工作台与公开协议页不展示公告。 | — |
| TC-RB-UI-012 | 确认弹窗 | 危险操作确认弹窗的样式、busy 阻断、取消与焦点恢复 | P1 | 界面/可用性/场景法 | 企业基线：不可逆操作先确认；danger 区分；busy 阻断关闭与重复提交；焦点陷阱 | 账号 A 已登录；准备一个 QA 知识库/资料 | QA 测试资源；删除确认弹窗；键盘 Escape/Tab | **1.** 点击删除 QA 资源，观察弹窗标题、说明、按钮与初始焦点。<br>→ 预期：弹窗标题与说明写明对象与后果；确认按钮为危险样式；取消按钮为次级样式；初始焦点在弹窗内；打开期间背景不可滚动。<br>**2.** 拦截删除接口延迟，点击确认后立即按 Escape、点击遮罩并再次点击确认。<br>→ 预期：busy 期间按钮禁用并显示“处理中…”，Escape/遮罩/关闭按钮均不能关闭弹窗，重复点击不产生第二次请求；完成后弹窗关闭并刷新列表与提示。<br>**3.** 再次打开弹窗点击取消，并检查焦点落点与请求。<br>→ 预期：不发送删除请求、无副作用；弹窗关闭；焦点返回触发删除的按钮。 | 仅操作 QA 资源或只验证取消路径 | 静态审查观察（未线上执行）：`ConfirmDialog` 支持 `danger`（危险按钮）、`busy`（禁用双按钮并显示“处理中…”、禁止遮罩/关闭与 Escape 关闭）、默认取消按钮；Modal 实现焦点陷阱与焦点恢复。 | — |
| TC-RB-UI-013 | 全局兜底与404 | 客户端渲染异常降级页与未知路由 404 页 | P2 | 界面/异常/错误推测 | 企业基线：客户端异常降级页与 404 中文化、可恢复、不泄露堆栈；TA UI-03 | 账号 A 已登录；准备未知路径；可在本地构建注入客户端渲染异常（线上不注入） | `/not-exist-<runId>`；渲染异常场景（仅测试环境或本地复现） | **1.** 访问未知路径，观察页面内容、按钮与响应。<br>→ 预期：展示中文 404 页面（非框架默认英文页），提供返回首页/对话入口；不显示堆栈、路径或内部实现细节；点击返回可用。<br>**2.** 在可控环境触发客户端渲染异常，观察降级内容。<br>→ 预期：展示“页面暂时无法显示”类中文降级页与“刷新页面”按钮，`role=alert`；不出现白屏或错误堆栈；点击刷新重新加载当前页。 | 只读访问；线上不注入异常 | 静态审查观察（未线上执行）：`ErrorBoundary` 已实现中文降级（`role=alert` + “刷新页面”按钮）；`(app)/not-found.tsx` 存在；线上实际文案与返回入口需实测确认。 | — |
| TC-RB-UI-014 | 对话流错误 | 流式回答中断/失败时的错误条、保留内容与重试 | P0 | 界面/AI/错误推测 + 状态迁移 | 企业基线：消息流内错误条唯一、保留已生成内容、提供重试；不叠加同义 Toast | 账号 A 已登录；存在可回答的 QA 知识库；Playwright 可在首个 delta 后中断 SSE 或返回 error 事件 | 一次性会话；中断/超时/服务端 error 各 1 次（能复现其中 1 类即可判定） | **1.** 发送问题，在收到部分回答后中断连接或让服务端返回 error。<br>→ 预期：在消息流内显示错误条（`role=alert`，含失败原因与“重试”按钮）；已输出的部分内容保留；不把整段回答清空或伪装成功；同一错误不再叠加同义 Toast。<br>**2.** 点击重试，观察请求与新旧回答关系。<br>→ 预期：发起新 run 或按契约重试；原失败记录不被覆盖；成功后展示完整回答与引用；同一时刻仅一个进行中 run。 | 仅操作 QA 会话 | 静态审查观察（未线上执行）：对话页既有 `.chat-run-error` 内联错误条（`role=alert`），又在流错误分支设置 `streamErrorToast` 并 `showToast(..., "error")`，同一错误存在双通道展示；错误条内重试入口需实测确认。 | DEF-RB-UI-003 |
| TC-RB-UI-015 | Toast 去重与堆叠 | 快速重复错误 Toast 的去重、堆叠上限与不遮挡主操作 | P2 | 可用性/错误推测 | 企业基线：同类消息去重、堆叠上限、避免遮挡；可用性一致性 | 账号 A 已登录；Playwright 拦截保存接口返回 503 | 快速连续点击保存 5 次；同一错误文案重复触发 | **1.** 连续快速点击保存按钮 5 次触发同一错误 Toast。<br>→ 预期：界面同时可见的同义 Toast 不超过 1 条（去重/合并）或总堆叠不超过 3 条；不出现 5 条堆叠覆盖主要内容；按钮防重复提交。<br>**2.** 观察 5 秒内 Toast 自动消失节奏与页面主操作。<br>→ 预期：消失后无残留遮挡；主操作按钮/输入区始终可点击；不同语义的 Toast 按到达顺序稳定展示、不闪烁错位。 | 仅拦截请求 | 静态审查观察（未线上执行）：`ToastProvider` 每次调用都追加新条目（无去重、无堆叠上限），每条独立 3200ms 定时器；`toast-wrap` 为页面底部固定居中。 | DEF-RB-UI-006 |
| TC-RB-UI-016 | 无原生弹窗 | 全站交互不出现浏览器原生弹窗 | P2 | 规范/兼容/检查表 | 企业基线：禁止使用浏览器原生 alert/confirm/prompt，统一应用内组件；UI-13 全局组件 | 账号 A 已登录；在页面注入计数器包装 `window.alert/confirm/prompt` | 注册校验失败、删除确认、退出登录、保存失败、离开未保存设置 | **1.** 遍历注册、删除、退出、保存失败等流程，观察是否出现浏览器原生弹窗。<br>→ 预期：全程不出现 `alert/confirm/prompt` 系统弹窗；`window.alert/confirm/prompt` 调用计数保持 0；确认类交互均走应用内 `ConfirmDialog/Modal`。<br>**2.** 检查按钮文案与键盘操作。<br>→ 预期：确认/取消按钮语义明确，Enter/Escape 行为与应用内弹窗一致；取消不会触发副作用。 | 不执行真实删除/退出全部设备 | 静态审查观察（未线上执行）：`src/app`、`src/lib` 中无 `window.alert/confirm` 调用；确认交互统一使用 `ConfirmDialog`。 | — |
| TC-RB-UI-017 | 提示令牌一致性 | 提示/错误样式的语义令牌使用与硬编码排查（浅色+深色） | P1 | 规范/界面/静态检索 + 计算样式 | 企业基线：状态色统一走语义令牌；UI-04 状态色；禁止提示/错误样式硬编码 | 读取页面计算样式；配合源码检索提示/错误类选择器 | Toast 图标；`.fg-data-errorbanner`、`.kb-form-error`、`.fg-ce-error`、`.fgi-inline-error`、`.fg-items-error`、`.fg-params-degraded`、`.fg-kb-empty` | **1.** 在浅色与深色下读取上述提示/错误元素的 color、background-color、border-color。<br>→ 预期：同一语义共用 `--color-danger*/--color-warning*/--color-success*` 令牌；不得残留硬编码 `#b42318/#d92d20/#f53f3f/#fdeceb/#fff5f5/#b54708` 等不可随主题切换的值。<br>**2.** 检索样式与组件的语义令牌覆盖情况。<br>→ 预期：成功/错误/警告/信息四类令牌均有组件实际消费；`--color-warning*` 不再只定义未使用；深浅主题均无令牌缺失导致的透明/回退色。 | 只读检索 | 静态审查观察（未线上执行）：`globals.css` 中 `#b42318` 27 处、`#d92d20` 5 处、`#f53f3f` 4 处、`#b54708` 6 处、`#344054` 30 处、`#7a879a` 11 处；`var(--color-warning` 引用 0 次；错误/横幅/字段提示未使用语义令牌或未覆盖深色主题。 | DEF-RB-UI-002、DEF-RB-UI-001 |
| TC-RB-UI-018 | 原型提示条一致性 | 常驻提示条与原型 alert-strip 的样式和语义一致性 | P2 | 界面/规范/对照检查 | 原型 `.alert-strip/.alert-strip.warning`（边框+浅底+图标+文案）；UI-05 组件一致性 | 打开原型 `docs/prototype/ragbase_personal.html` 与正式页面并列对照；准备环境级风险状态（检索降级/未配置模型） | 原型 `.alert-strip`（成功）与 `.alert-strip.warning`（警告）；正式页面对应区域 | **1.** 对照原型提示条的边框、浅底、圆角、内边距、图标与字号，检查正式页面是否存在等价常驻提示条。<br>→ 预期：正式页面具备等价常驻提示条组件（带边框与语义浅底、图标、圆角 10px、内边距约 9×12、字号约 12px），并用于环境级风险。<br>**2.** 检查同一提示条在桌面与移动端的换行、宽度与可关闭性。<br>→ 预期：移动端不与按钮重叠、文案完整可读、无横向溢出；可清除/关闭且不写入服务端配置。 | 只读对照 | 静态审查观察（未线上执行）：原型定义了 `.alert-strip` 与 `.alert-strip.warning`；正式 `src/` 中检索 `alert-strip/alert-card/alert-inner` 均为 0 处，正式版未实现该组件，改为各页自造裸文本或 `.fg-data-errorbanner`。 | DEF-RB-UI-011 |

#### 7.11 白盒 · 认证与安全实现（6 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-WB-AUTH-001 | 凭据存储 | 密码哈希与凭据存储静态审查 | P0 | 代码审查/安全/静态审查 | BR §2.1；TS §5/§10；源码 auth/password | 只读访问仓库源码与配置结构；不改数据库/配置 | 注册/登录/重置/修改密码路径；users/credential/account 表；日志与审计写入点 | **1.** 审查密码哈希算法、参数与所有写入路径。<br>→ 预期：所有创建/修改密码路径统一使用 Better Auth 加盐哈希；不存明文/可逆加密；参数符合当前依赖安全建议。<br>**2.** 搜索日志、错误与审计是否记录密码或哈希。<br>→ 预期：无明文密码/哈希进入日志、审计、响应或错误；认证错误不区分账号存在性。 | 只读源码审查 | — | — |
| TC-RB-WB-AUTH-002 | 验证码 | 验证码用途隔离、TTL、哈希、单次消费与失败作废 | P0 | 代码审查/安全/静态审查 + 状态推导 | BR §2.1；TS T03；API /auth/email-code | 读取认证服务、auth_email_codes/verifications/account_deletion_codes、清理任务代码 | purpose：login/register/reset_password/delete_account；TTL=600s；6 位；尝试上限 5；新码撤销旧 pending/verified | **1.** 核对各 purpose 的存储表、查询条件、消费与作废事务。<br>→ 预期：用途严格绑定不可混用；仅存 HMAC 哈希；TTL 10 分钟；单次消费；第 5 次失败或再输正确码时旧码已作废；新码撤销同邮箱同用途旧记录。<br>**2.** 核对发送频率、白名单、未知邮箱防枚举与 SMTP 失败清理。<br>→ 预期：同邮箱 60s/1h 5 次、同 IP 1h 20 次；login 未知 404 不发信；reset_password 未知 204 不发信；SMTP 503 撤销未送达记录。 | 代码审查 + 只读测试 DB（需授权）；不读取任何真实验证码 | — | — |
| TC-RB-WB-AUTH-003 | 登录限流 | 密码登录失败限流键、计数窗口与头字段实现 | P1 | 代码审查/安全/静态审查 + 数值推导 | BR §2.1 密码登录限流；API /auth/login/password | 读取密码登录路由、限流模块与 Redis key 设计 | 同邮箱+IP 5 次失败/15min；同 IP 20 次失败/15min；仅 AUTH_INVALID_CREDENTIALS 计数；成功清理 subject 桶 | **1.** 核对限流键组成、窗口原子计数、只对指定错误计数与成功清理逻辑。<br>→ 预期：键含邮箱+IP 与独立 IP 维度，无法通过伪造头或大小写绕过；仅指定错误计数；成功清理对应桶。<br>**2.** 核对超限响应 429、`Retry-After` 与 `details.retry_after_seconds`。<br>→ 预期：返回 `429 AUTH_LOGIN_RATE_LIMITED`，头与 details 秒数一致且非负；验证码/重置失败限流口径符合规范。 | 代码审查 + 本地单元/集成测试证据；不在生产触发锁定 | — | — |
| TC-RB-WB-AUTH-004 | 会话 | 会话 Cookie 属性、滑动续期与全场景撤销 | P0 | 代码审查/安全/静态审查 + 状态推导 | BR §2.2 会话；BR §2.1 重置/注销；源码 auth/session | 读取会话创建/校验/续期/撤销、退出、重置密码、注销、管理员停用与权限校验代码 | 默认 30 天；剩余<7 天续期；logout 当前；logout-all/重置/注销/停用撤销全部 | **1.** 核对 Cookie 属性、会话签名/存储、过期与滑动续期条件。<br>→ 预期：HttpOnly、Secure、SameSite 合理；默认 30 天；剩余不足 7 天活跃时续期；服务端 session 记录可撤销。<br>**2.** 核对普通退出、全部退出、密码重置、账号注销、管理员停用的撤销范围。<br>→ 预期：普通退出仅撤当前；其余场景撤销该用户全部会话；停用/注销后旧会话立即 401；重置不自动登录。 | 代码审查 + 线上 Cookie 实测（不主动撤销用户当前会话） | — | — |
| TC-RB-WB-AUTH-005 | 重置票据 | 重置票据绑定、哈希、TTL、单次与错误不消耗 | P1 | 代码审查/安全/静态审查 + 状态推导 | BR §2.1；API /auth/password-reset/verify + /password-reset | 读取重置流程、reset_ticket 签发/校验/消费与 Cookie 设置代码 | 32 字节随机；库内 SHA-256；TTL 600s；绑定 user_id；HttpOnly/Secure/SameSite=Strict/Path 限定 | **1.** 核对票据生成、存储、Cookie 属性与校验条件。<br>→ 预期：Cookie 属性完整且 Path 限定重置端点；库内仅存哈希并绑定 user_id 与独立过期时间；不接收请求体票据。<br>**2.** 核对密码策略错误、验证码失败与成功提交对票据的消耗语义。<br>→ 预期：密码策略错误返回 `400 PASSWORD_POLICY_VIOLATION` 且不消耗票据；成功后更新哈希、撤销全部会话、标记 used、清 Cookie 返回 204；缺失/过期/重放返回 `400 RESET_TICKET_INVALID`。 | 不实际修改主账号密码 | — | — |
| TC-RB-WB-AUTH-006 | 开放重定向 | next 安全跳转白名单与开放重定向防护 | P1 | 代码审查/安全/静态审查 + 反例推导 | BR §2.1 登录后闭环；安全规范 | 读取 `safeNextPath` 或等价函数及全部调用点 | 输入：`//evil.com`、`https://evil.com`、`/\evil.com`、`%2f%2fevil.com`、`javascript:alert(1)`、`/knowledge-bases?page=2` | **1.** 核对函数对绝对 URL、协议相对、反斜杠、编码、危险协议与空值的处理。<br>→ 预期：仅允许站内单斜杠相对路径；危险输入全部回落安全默认页；不通过二次解码产生绕过。<br>**2.** 检索登录页、注册成功、401 回跳与受保护布局是否统一使用该校验。<br>→ 预期：所有 next 来源统一经白名单校验；未提供时回落安全首页/登录页；无拼接注入。 | 代码审查 + 负向接口验证 | — | — |

#### 7.12 白盒 · 接口与数据层（5 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-WB-API-001 | 请求契约 | 严格请求体校验、未知字段拒绝与客户端 user_id 忽略 | P0 | 代码审查/契约/静态审查 + 契约对照 | BR §1；API 错误模型；TS §5 接口测试 | 读取路由校验 schema/共享校验函数与主要写路由 | 认证、设置、知识库、资料、分块、会话、记忆、模型服务、绑定、回收站、备份、站点配置 | **1.** 逐路由核对 zod/校验 schema：必填、类型、枚举、长度/数值边界、未知字段、空对象与 query 分页边界。<br>→ 预期：所有写请求严格校验并拒绝未知字段；超限/非法在写入前返回 `400 VALIDATION_FAILED`；至少一个字段/部分更新规则正确。<br>**2.** 搜索 `user_id` 从请求体/查询参数进入归属逻辑的路径。<br>→ 预期：归属一律取自会话；客户端传入 `user_id`/`role`/`status` 被拒绝或忽略，不产生越权写入。 | 代码审查 + 接口负向请求 | — | — |
| TC-RB-WB-API-002 | CSRF 覆盖 | 全部写接口同源 Origin/Sec-Fetch-Site 校验覆盖审查 | P0 | 代码审查/安全/静态审查 + 调用点矩阵 | BR §1/§9；TS §5 安全 | 枚举 `src/app/api/v1/**/route.ts` 中全部 POST/PATCH/PUT/DELETE 路由与共享校验函数 | Cookie 认证写接口；public 认证接口（login/register/email-code/reset）；multipart 与 JSON 写接口 | **1.** 建立写路由清单并标记每个路由的 Origin/Sec-Fetch-Site 校验调用位置。<br>→ 预期：所有用户态写接口均执行显式同源校验；缺失点登记为缺陷并附最小负向请求。<br>**2.** 核对公开认证接口、multipart 上传、备份导入、站点配置、trash/empty 等易漏路径。<br>→ 预期：均不可被跨站请求利用；错误返回 `403 FORBIDDEN` 且无副作用；校验逻辑集中在共享层可维护。 | 代码审查 + 跨源负向请求（无副作用） | — | — |
| TC-RB-WB-API-003 | 错误与日志 | 统一错误处理、错误码目录、request_id 与脱敏日志审查 | P1 | 代码审查/安全/静态审查 | API 错误模型；TS §5/日志规范 | 读取 API 错误封装、中间件、日志模块与错误目录文档 | Error schema `{error:{code,message,details?,request_id}}`；错误目录；日志字段 | **1.** 核对已知错误与未知异常的统一映射、HTTP 状态与错误码目录一致性。<br>→ 预期：响应结构稳定；未知异常统一 500 安全文案；不向客户端返回堆栈、SQL、上游响应体；`request_id` 全链路一致。<br>**2.** 核对结构化日志字段与脱敏规则（Authorization、密码、验证码、Cookie、密钥、正文）。<br>→ 预期：日志不包含秘密或完整用户隐私正文；外发失败摘要 ≤500 字符且脱敏；错误日志可追踪但不可用于凭据窃取。 | 代码审查 + 触发安全错误 | — | — |
| TC-RB-WB-DATA-001 | 归属隔离 | 全部资源查询与子资源访问的 user_id 归属谓词审查 | P0 | 代码审查/安全/静态审查 + SQL 对照 | BR §1 归属；TS §5 越权；API 各资源 | 读取 knowledge-base/document/chunk/chat/memory/feedback/backup/trash 服务层查询 | 所有读写查询、关联子资源、批量操作、检索/SSE/导出/导入路径 | **1.** 逐服务核对查询是否包含 `user_id = currentUser` 或等价归属条件，关联子资源是否校验父资源归属。<br>→ 预期：不存在遗漏归属条件的读写路径；跨用户读取/修改/删除/批量/检索统一 `404`；不会通过 ID 猜测泄露存在性。<br>**2.** 核对批量操作“任一项非法整批拒绝”、检索多 kb 过滤、SSE/附件归属与导出/导入归属。<br>→ 预期：批量失败无部分成功；检索只融合本人有效知识库；附件/会话/run 归属正确；导出/导入无越权对象。 | 代码审查 + 需要账号 B 的接口对照 | — | — |
| TC-RB-WB-DATA-002 | 事务与幂等 | 事务、行锁、幂等键与并发冲突语义审查 | P1 | 代码审查/数据/静态推导 + 测试证据对照 | BR §1/§3.3/§5.2/§8；TS T08/T09/T10/T16 | 读取幂等键、用户行锁、会话 run 锁、导入/重建/备份/回收站事务代码与现有集成测试 | 同键同体/异体、失败不记账；单活跃 run/导入/重建/备份；用户配额行锁 | **1.** 核对 `idempotency_keys` 保存/重放/冲突/失败不写入与 24h 语义。<br>→ 预期：同键同体重放原响应不重复副作用；异体 `409 IDEMPOTENCY_CONFLICT`；失败不占账本；请求哈希覆盖关键字段。<br>**2.** 核对跨表事务边界、用户/会话行锁与失败回滚。<br>→ 预期：批量/软删/恢复/覆盖导入/配额/模型引用变更均在事务内原子完成；并发冲突返回 `409`；失败无半成品。 | 代码审查 + 只读现有测试证据 | — | — |

#### 7.13 白盒 · AI、检索与导入（4 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-WB-AI-001 | 提示词与记忆 | 提示词注入隔离、历史注入预算与长期记忆转义 | P1 | 代码审查/安全/静态审查 | BR §5.2/§6；TS T14/T15；AI 规范 | 读取 chat prompt 拼装、memory injection、检索资料/附件分隔与历史注入代码 | 系统规则；`<knowledge_material>`/`<attachment_material>`；`<long_term_memory>`；最近 20 条/1500 token；历史 completed/partial | **1.** 核对系统约束、资料/附件/记忆/历史的顺序与分隔标识。<br>→ 预期：不可信资料与记忆被隔离声明为参考而非指令；记忆尖括号转义；记忆在 system 之后、历史之前注入；超预算整条停止。<br>**2.** 核对历史注入仅包含 completed/partial 且回答非空的 run，以及引用编号过滤。<br>→ 预期：失败/取消/空回答不注入；引用仅保留 1..本次引用数且实际出现于回答中的编号；思考内容不混入正式回答/历史。 | 代码审查 + 补充注入与转义测试建议 | — | — |
| TC-RB-WB-AI-002 | 无命中与检索过滤 | 无命中不调用模型、检索过滤与引用快照隔离 | P0 | 代码审查/AI/静态审查 + 测试证据对照 | BR §5.2/§5.3；TS T13/T14；TA RAG-03/05/08 | 读取 retrieval_service/chunks 查询、chat run 分支、usage 与 citations 处理 | 无 kb/附件、无命中、stale/failed/禁用/软删/跨用户分块、引用快照 | **1.** 核对检索 SQL/过滤谓词与多 kb 归属过滤。<br>→ 预期：同时过滤未删除 active KB、未删除 indexed 且未禁用资料、未删除 enabled 且 indexed 分块及本人归属；stale/failed/禁用/软删/跨用户不参与关键词与向量检索。<br>**2.** 核对无命中分支与引用/用量写入。<br>→ 预期：无 kb/附件或无命中直接 `completed/no_hit` 固定拒答，不调用对话模型、不写 usage；仍写检索日志且 citations=[]；引用快照含 document_deleted 动态标记。 | 代码审查 + 只读线上表现验证 | — | — |
| TC-RB-WB-AI-003 | SSE 与重试降级 | SSE 事件协议、重试/降级、取消与终态持久化审查 | P1 | 代码审查/AI/状态推导 | BR §5.2；AI 规范；TS T14；TA RAG-05/06/12 | 读取 chat client/service/SSE 编码、重试预算、usage 与 run 持久化代码 | 15s 连接/首字超时、120s 总预算、3 次尝试 500ms/1500ms；仅未输出 content 时降级；cancel/partial/failed | **1.** 核对重试条件、退避、降级条件与终止边界。<br>→ 预期：仅网络/超时/429/5xx 重试最多 3 次；4xx/配置错不重试不降级；仅在未发出有效 content delta 前允许重试与 fallback；每次尝试写 usage，未返回 token 记 0 不编造。<br>**2.** 核对 SSE 事件顺序、终态落库与取消中止上游。<br>→ 预期：事件为 meta→retrieval→delta*→done 或 error，结束 `[DONE]`；取消中止上游并保存已收内容为 cancelled；输出后断流为 partial 不重试；终态不被后续事件覆盖；不泄露提示词/密钥。 | 代码审查 + 现有测试证据；必要时测试环境故障注入 | — | — |
| TC-RB-WB-ING-001 | 上传与 URL 安全 | 上传校验、SSRF 防护、路径安全与 Worker 幂等重试审查 | P1 | 代码审查/安全/静态审查 + 测试证据对照 | BR §3.2/§3.3；TS T07/T09/T10/T11；API upload/import-url | 读取 ingestion_validation、document_parser、object_storage、url_policy/url_fetcher、import worker/reindex/cleanup 代码 | 扩展名+魔数/UTF-8、路径随机前缀、URL 公网 DNS 固定；15s/10MB/3 跳；重试 3 次/取消/恢复扫描 | **1.** 核对上传扩展名/魔数/UTF-8、文件名清理、私有存储路径与配额事务回滚。<br>→ 预期：不信任客户端 MIME/文件名；路径穿越被拒绝；超限整批回滚并清临时对象；图片仅存档不调用 Embedding。<br>**2.** 核对 URL 协议/凭证/主机/IP 校验、DNS 解析与一次性固定、每跳重定向复验、预算与错误映射。<br>→ 预期：所有解析答案须公网单播；重定向/DNS 重新校验；拒绝内网/元数据；15s/10MB/3 跳生效；错误映射安全明确。<br>**3.** 核对 Worker 重试次数/退避、取消中止、恢复扫描、重建快照与清理任务幂等。<br>→ 预期：最多 3 次尝试并按 500ms/1500ms；取消无半成品且可重试同任务；已终态不重复执行；重建失败恢复快照；清理失败保留 deleting。 | 代码审查 + 现有测试/日志证据；不访问内网目标 | — | — |

#### 7.14 白盒 · 模型与站点实现（2 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-WB-MODEL-001 | 密钥加密 | 模型 API Key AES-256-GCM 加密、轮换、引用保护与日志脱敏 | P0 | 代码审查/安全/静态审查 + 只读 DB 字段 | BR §4.1；TS T08；配置与密钥规范 | 读取 model crypto/service/gateway/DTO/logger/audit 与引用检查代码 | 格式 `v1.<iv>.<tag>.<ciphertext>`；AES-256-GCM；AAD=`ragbase:model_api_key:v1`；`api_key_last4` | **1.** 核对主密钥来源/长度、随机 IV、AAD、密文格式、轮换与失败错误映射。<br>→ 预期：密钥仅以密文入库；格式/主密钥/篡改失败统一 `ENCRYPTION_FAILED` 不泄露信息；创建/轮换写审计但不含密钥/密文。<br>**2.** 搜索密钥进入响应 DTO/日志/审计/连接测试错误的路径，并核对删除/停用引用保护。<br>→ 预期：接口和日志仅 last4；Authorization 不打印；错误摘要 ≤500 脱敏；被绑定或被未删除知识库 embedding_model_id 引用的模型/服务删除返回 `409 MODEL_IN_USE` 且 details 完整。 | 代码审查 + 只读 DB 字段检查（不读取明文） | — | — |
| TC-RB-WB-SITE-001 | 站点配置实现 | 站点配置角色双校验、URL 校验、SVG 消毒与审计审查 | P1 | 代码审查/安全/静态审查 + 负向请求对照 | BR §2.3/§9；TS T04；API /admin/site-config | 读取 site_config 校验/存储/Logo sanitizer/assets 路由/管理员鉴权与审计代码 | ADMIN_EMAILS 每次请求校验；logo 协议白名单；SVG 无脚本/事件/外部引用/DOCTYPE；公告纯文本 ≤500；资源路径 | **1.** 核对管理员鉴权是否同时校验 `role=admin` 与当前 `ADMIN_EMAILS`，普通用户/移除后是否拒绝并审计。<br>→ 预期：双校验每次请求生效；403 无副作用并记权限拒绝审计；配置变更写前后值审计，不含敏感信息。<br>**2.** 核对危险协议、SVG 脚本/事件/外部引用、位图尺寸/大小与 `/assets` 路径穿越防护。<br>→ 预期：危险输入全部拒绝且原配置不变；SVG 经过消毒或拒绝；静态资源仅允许安全目录/文件名并带 nosniff 等头；公开缓存≤60s。 | 代码审查 + 无效输入负向请求 | — | — |

#### 7.15 白盒 · 运维与发布核验（1 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-WB-OPS-001 | 生产只读核验 | 生产版本、服务、迁移、备份与日志脱敏只读核验 | P1 | 运维/配置/只读检查表 | 部署与发布手册；配置与密钥规范；可观测性规范 | 获得用户明确授权后 SSH 只读登录生产主机；禁止写入/重启/改配置 | 当前 release/BUILD_ID；ragbase-web、ragbase-import-worker、ragbase-cleanup-worker、ragbase-backup-worker；config 权限；迁移版本；备份文件；脱敏日志 | **1.** 核对当前 release symlink/提交、`/api/v1/health` 与 systemd 四个服务状态；检查 config 文件权限但不打印值。<br>→ 预期：运行版本与发布记录一致；四个服务 active；配置文件权限最小化（600 或等价）；不对输出泄露任何密钥值。<br>**2.** 只读查询迁移版本、备份清单与最近错误日志。<br>→ 预期：数据库迁移与发布版本匹配；存在近期备份且文件可读校验通过；日志结构化且无密码/Key/Cookie/验证码明文；错误可追踪 request_id。 | 只读 SSH：不改服务、不写数据库、不打印密钥值；需用户授权；授权：是-需SSH只读授权 | — | — |

#### 7.16 白盒 · 前端实现审查（4 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-WB-UI-002 | Toast 组件 | Toast 组件实现审查（语义、无障碍、关闭、去重、计时器） | P0 | 代码审查/界面/静态审查 | 企业基线：四级语义、错误 assertive、可关闭、去重/上限、计时清理；TS §6 状态 | 读取 `src/components/ui/toast.tsx`、`src/components/icons.tsx`、`src/app/globals.css` 中 `.toast*` | `ToastTone` 联合类型；图标映射；`role/aria-live/aria-atomic`；3200ms 定时器清理；`showToast` 调用点 | **1.** 核对 tone 联合类型、图标与语义色映射是否覆盖 成功/警告/错误/信息 四级。<br>→ 预期：类型与渲染支持四级；warning 有独立图标与语义令牌；样式不依赖硬编码颜色。<br>**2.** 核对容器与条目的 `role`/`aria-live`、关闭按钮、去重与堆叠上限及卸载清理。<br>→ 预期：错误使用 `role=alert` 或 assertive；其余 polite；提供手动关闭；同义去重且堆叠有上限；卸载清除全部定时器；长文案不溢出。 | 仅源码审查 | 静态审查观察：`toast.tsx` 中 `ToastTone = "success" \| "error" \| "info"`（缺 warning）；`icons.tsx` 无警告三角图标；容器固定 `role="status" aria-live="polite"`；无关闭按钮、无去重/上限；固定 3200ms 定时器并在 unmount 清理。 | DEF-RB-UI-001、DEF-RB-UI-006 |
| TC-RB-WB-UI-003 | 提示与主题样式 | 提示/错误样式的深色主题覆盖与硬编码令牌审查 | P0 | 代码审查/界面/静态审查 + 检索统计 | 企业基线：提示/错误样式令牌化并覆盖深浅主题；UI-04 状态色 | 读取 `src/app/globals.css` 全部提示/错误/横幅/字段错误类与 `data-theme="dark"` 规则 | `.fg-data-errorbanner`、`.kb-form-error`、`.fg-ce-error`、`.fgi-inline-error`、`.fg-items-error`、`.fg-params-degraded`、`.error-state`、`.kb-error-state`、`.fg-detail-error-state`、`.formAlert/.formNotice`；`--color-warning*` | **1.** 统计 `data-theme="dark"` 覆盖率与提示/错误类中的硬编码色值。<br>→ 预期：所有提示/错误类在深色下有对应令牌或覆盖规则；无硬编码浅底/深字组合残留；`var(--color-warning)` 被组件实际引用。<br>**2.** 核对语义提示条组件是否实现原型 `.alert-strip/.alert-strip.warning`，以及是否被页面复用。<br>→ 预期：存在统一常驻提示条组件并在环境级风险场景复用；不得各页自造裸文本或仅用 Toast 承担常驻风险。 | 仅源码审查 | 静态审查观察：34 条 `data-theme="dark"` 规则无一条覆盖错误/提示类；硬编码 `#b42318`×27、`#d92d20`×5、`#f53f3f`×4、`#b54708`×6、`#344054`×30、`#7a879a`×11；`var(--color-warning` 引用 0；无 `alert-strip/alert-card/alert-inner` 实现。 | DEF-RB-UI-002、DEF-RB-UI-001、DEF-RB-UI-011 |
| TC-RB-WB-UI-004 | 提示使用点与文案 | 页面提示使用点普查：双通道、文案不一致、request_id 缺失 | P1 | 代码审查/规范/静态检索 + 清单核对 | 企业基线：单一载体矩阵、统一错误文案与“重试”用词、request_id 展示 | 检索 `src/app/**` 中 `showToast(`、`getApiErrorMessage`、`role="alert"`、`重试/重新加载`、`requestId` | 全部页面提示调用点；对话、首页、站点配置、知识库、资料、模型服务、设置、用量、管理员 | **1.** 普查同一错误是否同时触发 Toast 与内联/页面错误态。<br>→ 预期：每条错误路径只有一个主载体；保存/加载失败不与 Toast 双通道；字段校验错误只挂在字段。<br>**2.** 核对错误文案结构、重试按钮用词与 request_id 展示。<br>→ 预期：错误文案统一 `<对象>失败：<message>`，不重复拼接“请稍后重试”；重试按钮统一“重试”；至少错误 Toast/错误态展示脱敏 `request_id`；登录 429 使用警告级并有倒计时。 | 仅源码审查 | 静态审查观察：`showToast` 在 14 个客户端文件出现（error 57、success 32、info 20）；首页、站点配置、对话页存在 Toast 与内联双通道；“重试/重新加载”混用；`ApiError.requestId` 全项目无 UI 消费；登录 429 映射为 info 且 `retryAfterSeconds` 恒为 null。 | DEF-RB-UI-003、DEF-RB-UI-004、DEF-RB-UI-005、DEF-RB-UI-007 |
| TC-RB-WB-UI-001 | 滚动与品牌 | 协议页滚动恢复与全站 Logo/Favicon 引用一致性审查 | P1 | 代码审查/界面/静态审查 + 引用检索 | TS §6.27（本机未推送）；UI-04；globals.css/品牌组件 | 读取 `globals.css`、`icons.tsx`、`brand_lockup.tsx`、`public_policy_page.tsx`、`layout.tsx`、`public_page.ts` 及默认 Logo/Favicon 资源 | `.public-doc-page`、`.auth-public-shell`、`BrandLogo`、`default_logo.svg`、`default_favicon.svg` 全部引用点 | **1.** 核对 `body{overflow:hidden}` 的覆盖与恢复作用域是否覆盖公开协议页与认证页，且桌面不受影响。<br>→ 预期：协议页/认证页恢复原生纵向滚动、保留横向裁剪；无滚动锁死或双滚动条；移动端可滑到底部。<br>**2.** 搜索旧蓝色方形图标/旧 SVG 路径与新 BrandLogo 引用，核对所有品牌表面与元数据 Favicon 回退。<br>→ 预期：认证、协议、工作台侧栏、首页空态、站点配置预览共用新版图形；默认 Logo/Favicon 资源已替换；无旧资源残留或 404 回退。 | 仅源码审查；本地修复未上线时线上状态按当前发布事实单独记录 | — | — |

### 8. 准入与准出条件

**准入**：目标站点可达；账号 A 可登录；测试数据清理方案已确认；需真实发码/一次性账号/管理员权限的用例已明确授权或标 `BLOCKED`；已记录当前发布版本与站点基线。

**准出**：P0 用例全部 `PASS` 或对 `BLOCKED/FAIL` 有明确评审结论；P1 失败均有缺陷单与回归条件；所有失败有可复现证据；QA 数据清理完成或列入清理清单；需求追踪矩阵覆盖全部 P0 依据；输出测试报告与缺陷清单。

### 9. 评审检查清单

1. 编号唯一、格式符合规范，需求/依据可定位到章节或 API 端点；
2. 每条步骤都有可判定预期，无模糊词与多主目标；
3. 前置条件、测试数据、清理与破坏性授权齐全；
4. 黑盒未把未知实现写成硬性预期，白盒引用实际文件/调用点；
5. 正常/异常/边界/权限/状态迁移覆盖均衡，P0 含正反例；
6. 账号与跨用户用例声明 CookieJar 隔离与账号 B 依赖；
7. 结果状态与缺陷严重度定义清晰，不混用；
8. 已核对安全与敏感信息约束，不记录凭据与原值。

### 10. 提示与反馈静态审查缺陷清单与改造范围

> 以下缺陷均来自本机源码静态审查（未在目标环境执行、未提交、未推送、未部署）。缺陷编号在线上实测复核后保持稳定，用于回归对照。

| 缺陷编号 | 关联用例 | 建议严重度 | 当前实现（静态审查） | 企业一致目标 | 改造范围（待本机执行） |
|---|---|---|---|---|---|
| DEF-RB-UI-001 | TC-RB-UI-002/003、TC-RB-WB-UI-002/003 | S3 | Toast 仅 success/error/info；无警告图标；`--color-warning*` 引用 0 次；警告语义场景以 info 或裸文本呈现 | 四级语义：成功/警告/错误/信息；警告使用警告色与警告图标 | `toast.tsx` 增 warning tone；`icons.tsx` 增 alert-triangle；`globals.css` 增 `.toast.warning`；附件上限、未配置模型、生成中阻断改用 warning |
| DEF-RB-UI-002 | TC-RB-UI-009/017、TC-RB-WB-UI-003 | S3 | 34 条 dark 覆盖未命中错误/提示类；错误横幅/表单错误/降级文本硬编码浅底深字；红/橙/灰硬编码共约 88 处 | 提示/错误样式全部走语义令牌，深浅主题均达 WCAG AA | `globals.css` 替换硬编码为 `--color-danger*/--color-warning*/--color-success*`；补 dark 覆盖；建立令牌 lint 检查 |
| DEF-RB-UI-003 | TC-RB-UI-001/006/014、TC-RB-WB-UI-004 | S3 | 缺载体矩阵；首页、站点配置、对话页同一错误同时 Toast + 内联；登录字段校验显示在表单顶部 | 单一载体规则：字段→字段内联、提交→区块内联、首屏→错误态、操作结果→Toast、环境风险→常驻警告条、不可逆→确认弹窗 | 去重各页双通道；抽象统一 `InlineError`/`PageErrorState`/`NoticeStrip`；登录字段错误下沉到字段；在 `docs/engineering/engineering.md` 固化载体矩阵 |
| DEF-RB-UI-004 | TC-RB-UI-007、TC-RB-WB-UI-004 | S4 | 重试按钮“重试”与“重新加载”混用；前端重复拼接“请稍后重试” | 统一“重试”用词；错误文案统一 `<对象>失败：<message>` | 各页按钮文案统一；清理重复后缀文案 |
| DEF-RB-UI-005 | TC-RB-UI-008、TC-RB-WB-UI-004 | S3 | `ApiError.requestId` 已解析但 UI 从不展示 | 错误 Toast/内联/错误态展示脱敏 `request_id` 并支持复制 | `toast.tsx` 支持 detail/复制；错误态与内联错误组件接入 |
| DEF-RB-UI-006 | TC-RB-UI-004/010/015、TC-RB-WB-UI-002 | S3 | Toast 统一 role=status + polite；无关闭按钮；固定 3200ms；无去重、无堆叠上限、无 max-width | 错误 role=alert/assertive；可手动关闭；错误停留更长或常驻；去重、堆叠≤3；悬停/聚焦暂停；移动端宽度约束 | `toast.tsx` 增 tone 关联 role/时长、关闭按钮、去重与上限；`globals.css` 增 max-width 与移动端约束 |
| DEF-RB-UI-007 | TC-RB-AUTH-017、TC-RB-WB-UI-004 | S3 | 登录 429 映射为 `AuthNotice kind="info"`（中性灰）；`retryAfterSeconds` 恒为 null，无倒计时、不禁用提交 | 警告级展示 + 按 `details.retry_after_seconds` 实时倒计时 + 倒计时内禁用登录按钮 | `login_form.tsx` 限流分支改 warning，解析并倒计时，按钮 disabled |
| DEF-RB-UI-008 | TC-RB-AUTH-011 | S4 | `logout=1` 保留在 URL，刷新/回退重复显示“已退出登录” | 一次性 flash：展示一次后从 URL 移除或仅内存传递 | `login/page.tsx` + `login_form.tsx` 改为一次性提示并清理 query |
| DEF-RB-UI-009 | TC-RB-AUTH-018 | S4 | 账户菜单仅有“退出登录”，无“退出全部设备”入口 | 账户菜单/设置页提供“退出全部设备”，明确作用范围 | `app_shell.tsx` 增菜单项与确认弹窗，接入 `/auth/logout-all` |
| DEF-RB-UI-010 | TC-RB-AUTH-018 | S4 | 窄屏退出需“展开抽屉→头像→菜单末项”三级触达 | 移动端≤2 步可达，触控热区≥40px | `app_shell.tsx`/`globals.css` 移动端账户区提供平级入口 |
| DEF-RB-UI-011 | TC-RB-UI-003/018、TC-RB-WB-003 | S4 | 原型 `.alert-strip/.alert-strip.warning` 未实现（`src/` 检索 0 处） | 实现统一常驻提示条组件并用于环境级风险 | 新增 `components/ui/notice_strip.tsx` 并迁移降级/未配置等场景 |
| DEF-RB-UI-012 | TC-RB-AUTH-019 | S4 | 登录错误提示与“忘记密码”链接被表单结构隔开 | 错误提示同行/紧邻提供“找回密码”内联动作 | `login_form.tsx` 复用 `AuthNotice` 的 `noticeAction` 或加内联链接 |

改造完成后回归：执行 TC-RB-UI-001~018、TC-RB-AUTH-005/011/017~019、TC-RB-WB-UI-002~004，并在浅色/深色 × 1440×900/390×844 留截图与对比度证据；全部通过前不推送、不部署。

### 11. 待确认项与风险

| 项 | 影响 | 当前处理 |
|---|---|---|
| 禅道实例地址、账号、项目与版本未提供 | 无法直接写入禅道并回执行结果 | 先交付标准 CSV（用例级 + 步骤级），确认后按禅道模板适配导入 |
| 账号 A 角色待登录确认 | 若账号 A 非管理员，管理员正向功能与站点配置写操作类用例缺少管理员对照 | 登录后记录账号 A 角色；账号 B 已确认为普通用户，可覆盖普通用户拒绝与跨用户隔离；管理员正/反向缺口按角色如实标 `BLOCKED` |
| 跨用户隔离对照 | 账号 B 已提供，可执行真实 A/B 资源隔离对照 | A/B 使用独立 CookieJar；仅创建并清理本轮 QA 数据；不访问或改动账号 B 既有历史数据 |
| 真实邮件验证码/改密/注销/覆盖导入/清空回收站/站点配置修改 | 潜在不可逆或影响用户账号与线上配置 | 默认不执行，仅验证入口/校验/取消；需一次性账号或逐项授权 |
| 线上尚未部署本机滚动与 Logo 修复 | 相关黑盒用例按预期会失败 | 用例保持规范预期，执行时如实登记缺陷与已知基線，不修改预期迁就现状 |
| 生产只读 SSH 核验 | 运维类白盒用例依赖授权 | 未授权时 `TC-RB-WB-OPS-001` 标记 `BLOCKED`，不绕过权限 |

### 12. 版本演进与用例库现状

用例库逐版历史（v1.0 → v2.0 → v2.1 → v2.2–v2.5）的修订记录与受影响用例说明已全部移入 `docs/archive/history.md`；正文只保留现行口径。版本演进本身由 ADR 与 `docs/releases/` 表达，本文件不再维护版本号（ADR-0059）。

#### 12.1 v3 全类型用例库（现行，230 条）

- 规模：230 条 = v2.1 保留 127 条（原编号不变，重新归类）+ 新增 103 条（`TC-RB3-*`）。
- 新增编号段：`TC-RB3-UI-001~012`（UI/主题/响应式）、`A11Y-001~008`、`COMPAT-001~007`、`PERF-001~*`。
- 深色主题用例：`TC-RB3-UI-003` / `UI-004` 为**预期失败**用例——断言深色下导入向导等旧设计系统页面仍为浅色面板；修复后改判为通过。
- 执行情况：已执行-通过 10 条、已执行-不通过 2 条、部分执行-通过 4 条、其余未执行。
- 覆盖判断：功能与 UI 载体层为主干，安全与数据一致性为 P0 密集区；性能、兼容、无障碍为补充层。
- 「深色主题未全站覆盖」已升级为缺陷登记（DEF-2026-12-25-01，见 `docs/ui/ui.md` 与 `docs/status/gaps_and_plans.md`）。

## 4. 线上真实测试用例（原 online_test_cases_v1.md）

> 历史用例基线：本卷为线上真实测试用例原文存档，其中涉及长期记忆、默认模型绑定/备用、旧设置页、旧站点配置字段、全量备份、全局资料页的用例对应能力均已移除，仅作历史追溯，不代表当前能力。


- 目标站点：`https://ragbase.odopen.top`
- 测试账号：用户提供的线上账号；密码仅在执行时通过环境变量注入，不写入本文档、仓库、日志或附件。
- 当前状态：**仅出测试用例，尚未执行线上测试，也未改动远程代码/配置/数据。**
- 用例总数：116（黑盒 93，白盒 23）。

### 0. 范围与执行顺序

1. **阶段一 黑盒测试（线上真实浏览器 + 接口）**：按模块从公开页/认证 → 壳层首页 → 知识库 → 导入 → 资料管理 → 模型/用量 → 记忆/设置 → 数据/站点 → 安全/兼容执行。先用生产账号密码登录，再以只读与一次性数据验证；P0 优先。
2. **阶段二 白盒测试（源码 + 只读生产核验）**：审查认证/权限/加密/事务/Worker/SSRF/提示词/前端滚动与品牌实现；在获得授权后做只读 SSH/日志/配置核验。
3. **阶段三 缺陷整理与禅道**：按严重级别输出缺陷清单（复现步骤、实际结果、预期结果、截图/网络证据、影响范围），导入或登记到禅道。当前未提供禅道地址/账号/项目，暂不能直接写入禅道；CSV 已按可导入字段准备，确认后可按你的禅道版本适配。

### 1. 测试数据、账号与清理约定

- 所有新建测试对象统一命名为 `QA-<YYYYMMDD-HHMM>-...`，结果报告中记录 ID，但**不记录密码、验证码、完整 Cookie 或 API Key**。
- 默认禁止对主测试账号执行：改密/重置密码、注销账号、退出全部设备、备份覆盖导入、清空回收站、修改站点配置/公告。除非用户逐项授权或改用一次性账号，否则只验证入口/校验/取消路径。
- 发送验证码、导出备份会产生真实邮件/产物/配额记录；执行前在结果中标注，能取消则取消。
- 清理：测试资料/知识库/会话/记忆移入回收站后仅彻底删除 QA 条目；保留用户历史数据不动。
- 若线上版本尚未包含本地修复（协议页滚动、全站 Logo），黑盒执行时按实际结果记为已知失败/缺陷，不改写预期。

### 2. 环境与工具

- 浏览器：Playwright Chromium，视口 1440×900、390×844、360×648；移动触屏用 `hasTouch`/CDP touch；白盒阶段使用只读源码/接口/SSH 只读命令。
- 账号：用户提供账号；凭据不落盘。
- 记录：每个用例记录 结果（通过/失败/阻塞/未执行）、实际结果、证据路径、缺陷编号、执行时间、环境版本。

### 3. 准入与准出

- 准入：生产站点可访问、测试账号可密码登录、测试数据清理方案确认。
- 准出：P0 用例全部通过或已登记可接受说明；P1 无未处置阻塞；所有失败有复现步骤与证据；测试产生的 QA 数据已清理或列入清理清单；输出测试报告与禅道导入清单。

### 4. 禅道导入字段映射

CSV 列：`用例编号,阶段,所属模块,用例标题,优先级,用例类型,前置条件,操作步骤,预期结果,测试数据与清理,破坏性/授权,建议方式`。导入禅道时按你方版本（禅道 18/20/企业版）将“所属模块”映射到产品模块，“用例标题/前置条件/操作步骤/预期结果/优先级/用例类型”映射到标准字段；“破坏性/授权”和“建议方式”可作为自定义字段或保留在备注。

### 黑盒 · 认证与公开页

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-AUTH-001 | 未登录访问受保护页面重定向登录 | P0 | 权限/功能 | 浏览器无有效会话，清除站点 Cookie | 1. 直接访问 /；<br>2. 直接访问 /knowledge-bases；<br>3. 访问 /login?next=/knowledge-bases | 1. 未登录访问受保护页跳转 /login 或带 next 的登录页；<br>2. 登录后回到原目标路径；<br>3. 不展示任何受保护数据。 | next 允许站内路径；外部 URL 不生效 | 否 |
| TC-AUTH-002 | 手机端登录页布局、协议单行与备案贴底 | P0 | 界面/兼容 | 360×648 与 390×844 移动视口 | 1. 打开 /login；<br>2. 查看 Logo、输入框、协议告知、操作链接、主按钮、页脚；<br>3. 检查页面高度与横向滚动。 | 协议告知单行不折行；页脚仅单行备案号并贴近视口底部；无横向溢出；不出现“个人知识库/隐私政策/用户协议”重复页脚入口；控制台无错误。 | 备案号以站点配置为准 | 否 |
| TC-AUTH-003 | 密码登录字段校验 | P0 | 功能/异常 | 打开 /login 密码登录态 | 1. 邮箱留空、密码留空点击登录；<br>2. 输入非法邮箱；<br>3. 输入合法格式邮箱但不填密码。 | 各字段显示清晰错误提示；不发起登录请求；不泄露账号是否存在；页面无闪烁或崩溃。 | 不提交真实凭据 | 否 |
| TC-AUTH-004 | 错误密码统一提示且不泄露账号状态 | P0 | 安全/异常 | 打开 /login | 1. 输入已注册账号与错误密码提交；<br>2. 输入未注册邮箱与任意密码提交；<br>3. 观察响应文案与网络响应。 | 错误凭据返回统一提示，不区分邮箱是否存在；不返回堆栈/内部错误码到界面；失败后按钮恢复可操作。 | 使用错误密码，禁止多次锁定主账号；最多试 1–2 次 | 否 |
| TC-AUTH-005 | 正确密码登录并建立安全会话 | P0 | 功能/安全 | 使用用户提供的线上测试账号；密码通过运行时环境变量提供 | 1. 打开 /login，输入账号与密码；<br>2. 提交登录；<br>3. 查看跳转、工作台加载、Cookie 属性。 | 登录成功进入首页或 next 指定页；侧栏/账号区加载真实数据；会话 Cookie 为 HttpOnly、Secure、SameSite；无明文密码出现在前端存储或 URL。 | 测试账号由用户提供；不在文档/日志记录密码 | 否 |
| TC-AUTH-006 | 安全跳转 next 与非法跳转拦截 | P1 | 安全/功能 | 未登录；准备合法站内路径与外部 URL | 1. 访问 /login?next=/knowledge-bases；<br>2. 登录后观察落点；<br>3. 另开会话访问 /login?next=https://evil.example；登录后观察落点。 | 站内 next 生效；外部 URL、协议相对地址、javascript: 等不被采用，回落到站内默认页。 | 仅登录，不修改数据 | 否 |
| TC-AUTH-007 | 验证码登录未知邮箱不自动建号 | P1 | 安全/异常 | 打开 /login，切换验证码登录；使用不存在的随机邮箱 | 1. 输入不存在的随机邮箱并请求验证码；<br>2. 观察接口响应与页面提示；<br>3. 尝试提交任意 6 位验证码。 | 返回账号不存在/引导注册类明确提示，不发送验证码、不创建用户、不建立会话。 | 邮箱使用 qa-not-exist-<时间戳>@example.test | 否 |
| TC-AUTH-008 | 验证码发送限流与重发倒计时 | P1 | 功能/安全 | 已注册账号邮箱；可访问邮箱或至少能触发发码 | 1. 请求发送登录验证码；<br>2. 观察按钮倒计时；<br>3. 60 秒内重试或刷新后重试；<br>4. 检查响应头 Retry-After。 | 发送成功显示倒计时并禁用重复提交；限流返回 429 与等待秒数；不出现假成功提示；刷新后不绕过服务端限流。 | 会发送真实邮件；若用户不授权收信/发信则标记阻塞，不反复触发 | 是-发送邮件需确认 |
| TC-AUTH-009 | 注册页无可见“注册账号”标题并保留说明 | P1 | 界面/功能 | 360×648 与 390×844 打开 /register | 1. 查看页面顶部与标题区域；<br>2. 检查无障碍树中的标题；<br>3. 查看说明文案。 | 无可见“注册账号”大标题；保留居中说明文字；存在仅供读屏的标题；控件为邮箱、密码、确认密码、验证码、协议告知、注册按钮、返回登录；无横向溢出。 | 不提交注册 | 否 |
| TC-AUTH-010 | 注册表单字段校验 | P1 | 功能/异常 | 打开 /register | 1. 空表单提交；<br>2. 输入非法邮箱；<br>3. 输入 11 位以下密码；<br>4. 两次密码不一致；<br>5. 不填验证码提交。 | 逐项显示明确校验信息；不发起注册请求或服务端拒绝；不创建账号；错误修正后可再次提交。 | 使用随机测试邮箱；本轮不真正注册 | 否 |
| TC-AUTH-011 | 忘记密码页字段校验与票据失效提示 | P1 | 功能/异常 | 打开 /forgot；不要对主测试账号提交新密码 | 1. 空邮箱/非法邮箱提交；<br>2. 请求验证码前的提示检查；<br>3. 未完成验证直接访问第二步/提交新密码；<br>4. 观察票据缺失提示。 | 第一步校验明确；未验证邮箱不暴露账号是否存在；无有效票据提交新密码被拒绝并提示重新验证。 | 禁止对主账号完成重置；只做静态/无副作用校验 | 是-改密需一次性账号 |
| TC-AUTH-012 | 退出登录与失效回退 | P0 | 功能/安全 | 已登录测试账号 | 1. 打开账户菜单点击退出登录；<br>2. 观察跳转提示；<br>3. 浏览器后退或直接访问 /；<br>4. 重新访问受保护页。 | 退回 /login?logout=1 并显示已退出登录；会话失效；后退不能继续操作受保护数据；受保护页重新跳转登录。 | 仅退出当前测试会话 | 否 |
| TC-AUTH-013 | 退出全部设备使其他会话失效 | P1 | 安全 | 同一账号在两个独立浏览器上下文登录 | 1. 在上下文 A 触发退出全部设备；<br>2. 在上下文 B 刷新受保护页或调用 /api/v1/auth/me。 | 两个上下文会话均失效；B 被跳转登录或返回 401；A 显示成功/退出结果。 | 会撤销当前账号全部会话，执行前确认不会影响用户正在使用的登录 | 是-需确认 |
| TC-AUTH-014 | 隐私政策与用户协议移动端真实滑动到底部 | P0 | 功能/界面 | 360×648 移动视口，分别打开 /privacy、/terms | 1. 记录初始 scrollY；<br>2. 用触屏/滚轮向下滑动；<br>3. 滚动至最大位置；<br>4. 检查末节标题与页脚是否在视口内、是否有横向滚动。 | 两页均可正常滚动；滑动后 scrollY>0；滚到底可达末节“联系我们/联系方式”和页脚；无横向溢出、无 console/pageerror。 | 线上当前版本存在已知滑动缺陷时如实登记失败 | 否 |
| TC-AUTH-015 | 两份协议企业化文案与个人信息脱敏 | P0 | 内容/合规 | 打开 /privacy 与 /terms；查看页面源码或正文 | 1. 检查标题、版本、生效日期、运营方；<br>2. 检查隐私政策与用户协议章节完整；<br>3. 搜索旧个人姓名/个人 QQ 邮箱是否出现；<br>4. 检查联系邮箱与备案号。 | 运营方统一为“RagBase 服务运营方”，版本 v2.0/生效日期 2026-12-24；无个人姓名与个人 QQ 邮箱；联系邮箱与备案号显示一致；章节数完整（隐私≥12、协议≥12）。 | 只读检查；不展示真实个人姓名到报告 | 否 |
| TC-AUTH-016 | 认证页/协议页新 Logo 与 Favicon 全站生效 | P1 | 界面/品牌 | 清除缓存后打开 /login、/register、/privacy、/terms | 1. 查看页头 Logo 是否为渐变飘带新图形；<br>2. 查看浏览器标签 Favicon 与 head 中 icon 链接；<br>3. 请求默认 logo/favicon 资源并检查内容。 | 认证页与协议页页头均无旧蓝色方形图标；favicon 链接指向新图标；默认资源返回 200 且为新图形；同页不出现重复冲突图标。 | 只读资源请求 | 否 |
| TC-AUTH-017 | 密码可见性切换与键盘可操作性 | P1 | 可用性/无障碍 | 打开 /login、/register、/forgot | 1. 用 Tab 依次聚焦输入框、密码显隐按钮、链接、主按钮；<br>2. 空格/回车切换密码显示；<br>3. 检查焦点轮廓与按钮可读名称。 | 键盘顺序合理；焦点可见；显隐按钮有可读名称且能切换 password/text；触控热区≥40px；不会误触提交。 | 无 | 否 |
| TC-AUTH-018 | 认证三页多视口无横向溢出与运行错误 | P1 | 兼容/界面 | 视口 360×648、390×844、1440×900 | 1. 分别打开 /login、/register、/forgot；<br>2. 检查 documentElement.scrollWidth 与 innerWidth；<br>3. 收集 console error 与 pageerror。 | 各视口无横向滚动；控件不重叠/裁切；主操作可见或可滚动到达；无运行错误。 | 无 | 否 |

### 黑盒 · 工作台与对话

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-SHELL-001 | 侧栏导航、当前路由高亮与收起展开 | P1 | 功能/界面 | 已登录，桌面 1440×900 | 1. 依次点击首页/知识库/模型服务/用量/设置菜单；<br>2. 收起并展开侧栏；<br>3. 刷新页面观察状态。 | 路由与导航项对应，当前项高亮；收起后保留图标栏；刷新后无布局抖动；不出现无权限菜单（按当前账号角色断言）。 | 不修改数据 | 否 |
| TC-SHELL-002 | 移动端侧栏抽屉、遮罩与键盘关闭 | P1 | 界面/可用性 | 390×844 移动视口已登录 | 1. 点击菜单按钮打开侧栏；<br>2. 点击遮罩关闭；<br>3. 再次打开按 Escape；<br>4. 检查页面是否横向溢出。 | 侧栏以浮层展开且有遮罩；遮罩/Escape 可关闭；关闭后焦点回到触发按钮；底层页面不横向溢出。 | 无 | 否 |
| TC-SHELL-003 | 兼容别名路由规范化跳转 | P1 | 功能/路由 | 已登录 | 1. 访问 /models、/settings/ai；<br>2. 访问 /trash、/memories；<br>3. 访问 /#/models；<br>4. 访问被下线企业版路由 /monitoring。 | 别名跳转到规范路径 /ai-services、/settings/data、/settings/memory；企业版路由回首页或稳定 404，不暴露未开放页面。 | 只读访问 | 否 |
| TC-SHELL-004 | 未知路由 404 页面与返回入口 | P2 | 异常/界面 | 已登录与未登录各一次 | 1. 访问 /this-route-not-exist；<br>2. 点击返回入口；<br>3. 检查 HTTP 状态与页面语言。 | 展示应用内中文 404 稳定页，含返回入口；未登录场景回到登录；不出现 Next 默认错误页或堆栈。 | 无 | 否 |
| TC-SHELL-005 | 账户菜单展示与退出入口可用 | P1 | 功能/安全 | 已登录 | 1. 打开账户菜单；<br>2. 查看账号信息展示是否脱敏合理；<br>3. 检查退出登录/修改密码入口；<br>4. 按 Escape 关闭菜单。 | 菜单可键盘操作、焦点可见；显示当前账号标识但不泄露密码/密钥；入口可用；关闭后焦点恢复。 | 只打开菜单不退出 | 否 |
| TC-SHELL-006 | 工作台侧栏与首页品牌图形一致 | P1 | 界面/品牌 | 已登录 | 1. 查看侧栏顶部 Logo；<br>2. 查看首页欢迎区 Logo；<br>3. 对比登录页的新版飘带图形；<br>4. 检查品牌文字来源。 | 侧栏与首页均使用新版渐变飘带图形，不出现旧蓝色方形图标；品牌文字与站点配置一致；刷新后仍生效。 | 只读界面 | 否 |
| TC-CHAT-001 | 首页加载、知识库选择与模型状态展示 | P0 | 功能/界面 | 已登录测试账号 | 1. 打开 /；<br>2. 查看欢迎区、输入区、知识库选择浮层、模型/空知识库提示；<br>3. 检查控制台与网络请求。 | 首页真实加载账号知识库与模型状态；不出现假数据；“未配置模型/暂无知识库”等状态与真实数据一致；无 console/pageerror。 | 只打开不发送或仅观察 | 否 |
| TC-CHAT-002 | 未选择知识库/附件提问返回资料不足 | P0 | 功能/AI | 已登录；确保首页未选择任何知识库与附件 | 1. 输入一个通用问题并发送；<br>2. 观察流式过程与最终回答；<br>3. 查看是否生成引用或调用模型用量。 | 不调用对话模型，返回固定“资料不足/无命中”类拒答；无引用编号；会话与 run 记录为 no_hit；页面无报错。 | 可创建一次性会话；记下 session id 供清理 | 否 |
| TC-CHAT-003 | 选择知识库后创建会话并流式回答 | P0 | 功能/AI | 账号下存在已索引资料的知识库；已配置可用对话模型 | 1. 首页选择该知识库；<br>2. 输入资料中可回答的问题发送；<br>3. 观察 SSE 流式文本与引用；<br>4. 刷新页面检查历史。 | 跳转 /chat/:id；回答逐步流式展示；出现引用编号与来源；完成后可继续操作；刷新后会话与回答保留。 | 使用一次性测试问题；记录会话以便清理 | 否 |
| TC-CHAT-004 | 生成中停止保留已输出内容 | P1 | 功能/AI | 能触发较长生成长度的知识库提问 | 1. 发送问题；<br>2. 出现输出后点击停止；<br>3. 观察回答与状态。 | 停止后保留已输出部分并标记已取消/已停止；不继续增长；不自动重试；再次提问正常。 | 一次性会话 | 否 |
| TC-CHAT-005 | 引用弹窗、来源查看与焦点恢复 | P1 | 功能/可用性 | 至少有一条带引用的已完成回答 | 1. 点击回答中的引用编号；<br>2. 检查资料名、分块摘要、相似度；<br>3. 用 X/Escape/遮罩关闭；<br>4. 键盘打开并关闭。 | 弹窗展示真实来源信息且与引用编号对应；可关闭并恢复焦点；无来源时不显示假引用。 | 只读 | 否 |
| TC-CHAT-006 | 会话重命名、刷新持久与历史列表更新 | P1 | 功能 | 存在一个一次性会话 | 1. 在侧栏/对话页重命名会话；<br>2. 刷新页面；<br>3. 查看最近会话列表；<br>4. 检查排序与标题。 | 重命名成功并持久化；侧栏标题同步；不存在重复会话或旧标题残留。 | 使用一次性会话 | 否 |
| TC-CHAT-007 | 重新生成/重试创建新回答且不覆盖旧回答 | P1 | 功能/AI | 存在已完成或失败的 run | 1. 在已完成回答点击重新生成/重试；<br>2. 观察旧回答与新回答；<br>3. 刷新页面确认历史。 | 创建新 run，原回答保留不被静默覆盖；新回答完成后页面展示新 run；进行中重复点击被阻止并提示。 | 一次性会话 | 否 |
| TC-CHAT-008 | 回答点赞/点踩与备注提交 | P1 | 功能 | 存在已完成回答 | 1. 点击赞/踩；<br>2. 添加备注并保存；<br>3. 刷新页面查看反馈状态回显；<br>4. 切换反馈并检查。 | 反馈提交成功且状态回显；备注保存/清空符合规则；失败时给出错误提示且不伪报成功。 | 一次性会话；仅本人反馈 | 否 |
| TC-CHAT-009 | 不存在/他人会话与 run 直接访问隔离 | P0 | 安全/权限 | 已登录；准备随机 UUID 与已知不存在 ID | 1. 访问 /chat/<随机uuid>；<br>2. 调用 GET /api/v1/chat/sessions/<随机uuid>；<br>3. 调用 GET/POST 该 session 的 runs 或 retry 接口。 | 页面显示不存在/无权限稳定状态；接口统一 404，不返回任何他人数据或堆栈；不创建副作用。 | 使用随机 UUID，不猜测真实 ID | 否 |

### 黑盒 · 知识库

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-KB-001 | 知识库列表加载、搜索、排序与分页 | P1 | 功能/界面 | 已登录；账号存在至少 1 个知识库 | 1. 打开 /knowledge-bases；<br>2. 输入关键词搜索；<br>3. 切换排序/清空搜索；<br>4. 检查加载/空态/错误重试。 | 列表展示真实 active 知识库；搜索防抖并正确过滤；空结果与无数据区分；排序稳定、分页正常；无 console 错误。 | 只读查询 | 否 |
| TC-KB-002 | 创建知识库并刷新持久化 | P0 | 功能 | 已登录 | 1. 打开知识库列表点击新建；<br>2. 填写合法名称与描述；<br>3. 提交；<br>4. 刷新页面并搜索该名称。 | 创建成功并出现在列表；刷新后仍存在；详情可进入；记录创建时间与 ID 供后续用例和清理。 | 名称前缀 QA-<时间戳>；测试后移入回收站并彻底删除 | 否 |
| TC-KB-003 | 同用户知识库重名与大小写/空格变体校验 | P1 | 功能/异常 | 已存在知识库名称 QA-DUP-<时间戳> | 1. 尝试创建完全同名；<br>2. 尝试创建前后加空格或大小写变化名称；<br>3. 观察错误提示与列表数量。 | 重名请求被拒绝并提示重名；不新增重复记录；原知识库不受影响。 | 使用一次性知识库并在末尾清理 | 否 |
| TC-KB-004 | 知识库名称边界与非法输入 | P1 | 异常/校验 | 已登录打开新建弹窗 | 1. 名称留空；<br>2. 输入 81 个字符；<br>3. 输入仅空格；<br>4. 输入含 HTML 标签的名称后提交。 | 空/超长/仅空格被拒绝并提示长度边界；HTML 字符按纯文本展示，不执行脚本；失败后表单保留可修改。 | 名称使用一次性测试；HTML 仅作转义检查 | 否 |
| TC-KB-005 | 编辑知识库名称与描述并保持引用 | P1 | 功能 | 存在一次性知识库 | 1. 打开知识库详情编辑信息；<br>2. 修改名称与描述并保存；<br>3. 刷新页面与列表检查。 | 保存成功并持久化；列表/详情/选择器同步更新；资料与 ID 不变；重名时拒绝并保留原值。 | 一次性知识库 | 否 |
| TC-KB-006 | 知识库详情统计、资料筛选与检索测试 | P1 | 功能 | 存在包含资料的测试知识库 | 1. 打开 /knowledge-bases/:id；<br>2. 查看资料数/分块数统计；<br>3. 按名称/标签/状态筛选；<br>4. 使用检索测试输入已知问题。 | 统计与资料列表一致；筛选结果正确；检索测试返回真实命中/无命中与检索模式提示；Embedding 不可用时 hybrid 显示降级 keyword 而非伪造向量结果。 | 只读查询 | 否 |
| TC-KB-007 | 知识库文件夹创建与同父目录重名约束 | P2 | 功能/异常 | 存在一次性知识库 | 1. 新建文件夹；<br>2. 在同一根目录创建同名文件夹；<br>3. 检查移动/筛选行为。 | 首次创建成功；同父目录同名被拒绝；不产生重复文件夹；文件夹可在资料筛选中使用。 | 一次性知识库 | 否 |
| TC-KB-008 | 删除知识库进入回收站并可恢复 | P1 | 功能/数据 | 存在仅含测试资料的一次性知识库 | 1. 列表或详情删除知识库并按提示确认；<br>2. 查看回收站列表；<br>3. 恢复知识库；<br>4. 打开详情检查资料与检索。 | 删除后从 active 列表消失并进入回收站；恢复成功；原资料/分块恢复且检索可用性符合向量缺失提示；删除失败无半成品。 | 只对一次性知识库执行；如不恢复则彻底清理 | 是-仅限一次性知识库 |
| TC-KB-009 | 不存在/他人知识库 ID 统一拒绝 | P0 | 安全/权限 | 已登录；随机 UUID | 1. 访问 /knowledge-bases/<随机uuid>；<br>2. 调用详情/编辑/删除/检索接口；<br>3. 尝试跨用户路径参数。 | 统一返回 404/无权限稳定页面，不泄露存在性、名称或资料；无副作用。 | 随机 UUID | 否 |

### 黑盒 · 资料导入

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-IMP-001 | 本地上传 TXT 文件并完成索引 | P0 | 功能/异步 | 存在一次性知识库；准备 UTF-8 TXT 小文件 | 1. 进入导入向导选择本地文件；<br>2. 选择参数并确认上传；<br>3. 观察 queued→running→succeeded 进度；<br>4. 打开资料详情查看分块。 | 上传成功后生成导入任务并显示真实进度；完成后资料状态为已索引；分块内容与原文一致；列表计数更新。 | 文件内容含唯一 QA 标记；测试后清理 | 否 |
| TC-IMP-002 | Markdown 与自定义文本导入清洗分块 | P1 | 功能/解析 | 存在一次性知识库 | 1. 导入带标题/列表的 Markdown；<br>2. 使用自定义文本粘贴多段中文；<br>3. 查看任务状态与分块。 | 两种来源均成功入队并索引；标题/段落边界合理；空白与控制字符被清理；分块可按页查看。 | 一次性文本，含 QA 标记 | 否 |
| TC-IMP-003 | 重复文件检测与跳过/覆盖处理 | P1 | 功能/异常 | 知识库内已存在文件内容相同的测试资料 | 1. 再次上传同一内容文件（同名/不同名各一次）；<br>2. 观察重复弹窗与原因；<br>3. 选择跳过并提交；<br>4. 另一次选择覆盖。 | 命中重复时提示原因与既有资料名；跳过不创建新资料；覆盖按策略重处理且不产生损坏的重复记录；取消不残留半成品。 | 仅在一次性知识库执行 | 否 |
| TC-IMP-004 | 不支持的格式与伪装扩展名上传拒绝 | P1 | 异常/安全 | 准备 .exe 或扩展名改为 .txt 的二进制文件 | 1. 上传不支持扩展名文件；<br>2. 上传伪造 .txt 的二进制内容；<br>3. 观察错误。 | 客户端/服务端拒绝并提示格式不受支持；不创建任务/资料；错误信息不泄露内部路径。 | 测试文件只在本地 tmp 生成 | 否 |
| TC-IMP-005 | 损坏文件解析失败显示原因并可重试 | P1 | 异常/异步 | 准备损坏的 PDF 或空文件 | 1. 上传损坏文件；<br>2. 等待任务终态；<br>3. 查看资料状态/错误原因；<br>4. 点击重试或删除失败资料。 | 任务失败并保留安全错误摘要；资料显示失败状态；不出现半成品可检索分块；可重试或清理；不泄露堆栈/上游响应。 | 一次性知识库 | 否 |
| TC-IMP-006 | 文件大小、数量与格式上限拦截 | P2 | 异常/边界 | 准备 >20MB 临时文件或一次选择超过 5 个文件 | 1. 尝试上传超限文件；<br>2. 一次选择超数量文件；<br>3. 观察提示与网络响应。 | 前端或服务端在超限时明确拒绝并提示限制；不创建任务/占用配额；不导致页面崩溃。 | 大文件用稀疏/重复内容生成，不提交仓库；网络上传耗时较长可标记部分执行 | 否 |
| TC-IMP-007 | 自定义文本导入与重复内容拒绝 | P1 | 功能/异常 | 存在一次性知识库 | 1. 粘贴唯一文本创建资料；<br>2. 输入空内容/仅空格提交；<br>3. 用相同文本再次提交；<br>4. 查看任务与资料。 | 合法文本创建并索引；空内容被拒绝；相同内容触发重复提示且不新增重复资料；失败无残留。 | 一次性文本 | 否 |
| TC-IMP-008 | 公网 HTML URL 导入 | P2 | 功能/异步 | 存在一次性知识库；准备稳定公开 HTML 页面（如 example.com） | 1. 在导入向导选择 URL；<br>2. 输入合法 https URL 提交；<br>3. 观察任务状态与错误原因。 | URL 通过校验并创建任务；服务端抓取成功后资料索引并保存抽取文本；失败时显示明确 URL 抓取错误而非浏览器跨域提示。 | 使用公开静态页面；避免含登录/反爬站点 | 否 |
| TC-IMP-009 | URL 导入服务端安全限制 | P1 | 安全/异常 | 存在一次性知识库 | 1. 依次提交 http://127.0.0.1、http://169.254.169.254、javascript:、含用户密码的 URL；<br>2. 提交内网 IP 变体；<br>3. 观察响应与任务列表。 | 均在创建任务前被拒绝并返回明确校验错误；不发起服务端抓取；不创建资料/任务；无 SSRF 副作用。 | 只提交安全样例，不访问内网资源 | 否 |
| TC-IMP-010 | URL 导入非 HTML/404 等失败原因展示 | P2 | 异常/异步 | 存在一次性知识库 | 1. 提交一个返回 404 或非 HTML 的公网 URL；<br>2. 等待任务失败；<br>3. 查看资料错误原因与重试入口。 | 任务安全失败并记录可读原因；不误报成功；错误明确为服务端抓取/内容类型问题；可重试或清理。 | 需稳定外部 URL 或使用已知 404 页面 | 否 |
| TC-IMP-011 | 导入任务取消与状态轮询 | P1 | 异步/功能 | 存在一次性知识库；准备较大但合规的文本/文件 | 1. 启动导入任务；<br>2. 在 queued/running 阶段点击取消；<br>3. 观察状态变化；<br>4. 检查资料是否可检索。 | 取消后任务为 cancelled；未完成资料不可检索；不留下半成品；允许手动重试或删除；终态任务不可重复取消。 | 若任务过快完成则记录未命中取消窗口，不伪造结果 | 否 |

### 黑盒 · 模型服务与用量

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-MODEL-001 | 模型服务页面加载、密钥脱敏与绑定展示 | P0 | 功能/安全 | 已登录测试账号 | 1. 打开 /ai-services；<br>2. 查看服务商/模型/默认绑定；<br>3. 检查页面源码、网络响应与 localStorage 是否出现完整 Key；<br>4. 查看密钥掩码。 | 真实加载账号模型配置；页面仅显示密钥尾号/掩码；完整 Key、密文、Base 配置不泄露到前端日志或 DOM；绑定状态与模型类型一致。 | 只读；不修改模型配置 | 否 |
| TC-MODEL-002 | 模型连接测试成功/失败状态 | P1 | 功能/异常 | 已登录且存在模型服务 | 1. 点击默认对话/Embedding 的连接测试；<br>2. 观察测试中/成功/失败状态与延迟；<br>3. 若失败检查脱敏错误原因。 | 测试结果真实持久化并展示；失败提示不泄露 Key 或上游响应体；按钮在测试中禁用且结束后恢复；不自动重试多次。 | 连接测试会访问上游，可能受 429 影响；只触发少量 | 否 |
| TC-MODEL-003 | 被绑定模型/服务无法直接停用或删除 | P1 | 功能/异常 | 存在被默认聊天/Embedding/知识库引用的模型 | 1. 尝试删除默认绑定模型或服务商；<br>2. 尝试停用被引用服务商；<br>3. 观察页面提示与配置变化。 | 被引用资源被阻止并提示先切换绑定/知识库模型；配置保持不变；不产生半删除状态。 | 只读式尝试，若确认弹窗出现则取消，避免修改生产配置 | 是-需确认后才改配置 |
| TC-MODEL-004 | 模型服务表单校验与危险 URL 拦截 | P2 | 校验/安全 | 打开新增模型服务表单 | 1. 空字段提交；<br>2. Base URL 输入 http:// 或含用户名密码/查询串地址；<br>3. 输入过长名称/非法 provider key；<br>4. 不保存。 | 前端与服务端均拦截并不产生写入；错误定位到字段；不泄露已保存密钥；取消后原列表不变。 | 不真正新增服务 | 否 |
| TC-USAGE-001 | 用量统计窗口切换、卡片与明细展示 | P1 | 功能/界面 | 已登录测试账号 | 1. 打开 /usage；<br>2. 切换 24h/7d/30d；<br>3. 查看四张指标卡与按场景/模型明细；<br>4. 刷新页面。 | 数据与所选窗口一致；无调用时显示空态；数值格式/延迟/错误率合理；无他人数据；请求失败可重试。 | 只读 | 否 |
| TC-USAGE-002 | 真实对话后用量与检索记录联动 | P1 | 功能/数据 | 执行 TC-CHAT-003 产生真实调用 | 1. 记录调用前用量；<br>2. 完成一次真实问答；<br>3. 刷新 /usage 与相关明细；<br>4. 若账号可查看检索日志接口，检查记录。 | 成功/失败调用均按规则计入请求数；Token/延迟/成本按响应记录且不存在负值或伪造单价；仅本人数据。 | 依赖真实模型调用；可能受上游 429 影响，需记录实际状态 | 否 |
| TC-USAGE-003 | 未开放清除入口不伪造删除 | P2 | 界面/功能 | 打开 /usage | 1. 查找清除入口；<br>2. 点击若可点击，观察提示；<br>3. 检查数据是否被清除。 | 入口明确不可用或提示暂未开放；不发送删除请求、不改变已有用量数据、不报假成功。 | 只读 | 否 |

### 黑盒 · 长期记忆与设置

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-MEM-001 | 长期记忆列表、总开关与状态回显 | P1 | 功能 | 已登录；记录当前总开关状态 | 1. 打开 /settings/memory；<br>2. 查看空态/列表、启停、回收站数量；<br>3. 关闭总开关再恢复原状态；<br>4. 刷新检查持久化。 | 真实加载账号记忆；总开关保存并持久化；关闭后列表状态明确；恢复原值；失败时提示且不伪报成功。 | 执行后恢复原总开关状态 | 否 |
| TC-MEM-002 | 长期记忆新增、编辑、删除与回收站数量 | P1 | 功能 | 打开 /settings/memory | 1. 添加一条合法记忆（含唯一 QA 标记）；<br>2. 编辑内容并保存；<br>3. 刷新确认持久化；<br>4. 删除该条并查看回收站数量。 | 新增/编辑成功并真实持久化；删除后从活跃列表消失、回收站数量同步；仅本人可见；错误时保留草稿。 | 仅创建并清理 QA-<时间戳> 测试记忆 | 否 |
| TC-MEM-003 | 长期记忆边界校验与特殊字符转义 | P1 | 校验/安全 | 打开 /settings/memory | 1. 提交空内容/仅空格；<br>2. 提交 501 字符；<br>3. 提交 500 字符边界；<br>4. 提交含 <script> 标签的测试内容。 | 空/超长被拒绝并说明限制；500 字符可保存；HTML 作为纯文本展示不执行；无控制字符异常。 | 使用一次性测试内容 | 否 |
| TC-SET-001 | 通用设置保存、刷新持久与取消恢复 | P1 | 功能 | 打开 /settings/general；先记录当前主题/字号/发送方式/动效设置 | 1. 修改一项或多项设置并保存；<br>2. 刷新检查持久化；<br>3. 修改主题后离开页面不保存，再返回；<br>4. 恢复原设置。 | 保存成功提示并持久化；未保存主题预览离开后恢复服务端值；失败保留草稿并展示错误；恢复后与原基线一致。 | 执行前后均恢复用户原设置 | 否 |
| TC-SET-002 | 非法通用设置请求原子拒绝 | P1 | 校验/安全 | 已登录；使用测试账号会话调用 GET/PATCH | 1. 用接口提交未知字段或非法主题/字号；<br>2. 提交空对象；<br>3. 再读取设置核对未变化。 | 整体返回 400 且不产生部分写入；原设置保持；不泄露内部异常堆栈。 | 无效请求不改变数据 | 否 |
| TC-ABOUT-001 | 关于页版本、备案与协议链接 | P2 | 界面/合规 | 打开 /about | 1. 查看版本号与产品说明；<br>2. 检查备案号外链与隐私/用户协议链接；<br>3. 检查外链 target/rel。 | 版本取自真实应用版本；备案外链为 https://beian.miit.gov.cn/ 且新窗口 noopener noreferrer；协议链接可打开有效页面；无虚假能力文案。 | 只读点击 | 否 |

### 黑盒 · 数据与站点管理

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-DATA-001 | 数据与备份页统计、配额与回收站概览 | P1 | 功能/界面 | 已登录打开 /settings/data | 1. 查看统计卡、存储/配额、回收站数量与最近任务；<br>2. 检查页面是否泄露密钥/内部路径；<br>3. 检查危险操作说明。 | 数值与真实接口一致；无内部密钥/路径泄露；破坏操作有二次确认或明确说明；页面可正常滚动。 | 只读 | 否 |
| TC-DATA-002 | 标准备份导出与签名下载 | P2 | 功能/异步 | 已登录；允许生成一份备份产物 | 1. 在数据页发起标准 JSON 导出；<br>2. 等待任务成功；<br>3. 点击下载并打开文件；<br>4. 检查敏感字段。 | 任务状态真实流转至成功；下载经签名/授权可用；JSON 含账号数据但不含 API Key、密文、向量；无他人数据。 | 会生成备份记录/对象；执行前需确认可接受此产物 | 是-生成真实备份 |
| TC-DATA-003 | 加密备份导出与错误密码/损坏文件处理 | P2 | 安全/异常 | 已登录；准备临时导出密码（≥8 位） | 1. 发起加密导出；<br>2. 检查任务不显示明文密码；<br>3. 用错误密码或损坏 JSON 尝试导入；<br>4. 检查现有数据未被破坏。 | 加密导出成功；密码仅作受控处理不显示在页面/日志；错误密码/损坏文件在导入前或事务中失败，现有数据不变；错误提示清晰。 | 不执行正确密码的覆盖导入，避免破坏真实数据 | 是-仅错误路径 |
| TC-DATA-004 | 覆盖导入必须显式确认且失败回滚 | P1 | 安全/数据 | 使用接口测试账号会话；不实际覆盖主账号数据 | 1. 调用导入接口但不传 overwrite=true；<br>2. 提交损坏文件并带 overwrite=true（若无安全测试环境则只做接口校验前置）；<br>3. 检查数据量。 | 缺少 overwrite 返回 400/VALIDATION_FAILED 且不写入；损坏文件失败不破坏当前知识库/会话/记忆；不出现部分导入。 | 不要在真实主账号执行成功覆盖；需一次性账号或经批准 | 是-覆盖破坏性 |
| TC-DATA-005 | 回收站恢复、彻底删除与清空条数一致 | P1 | 功能/数据 | 账号回收站中存在本轮创建的 QA 一次性条目 | 1. 打开回收站核对类型与数量；<br>2. 恢复一个测试资料；<br>3. 彻底删除一个测试条目并确认；<br>4. 仅在全部为 QA 条目时验证清空确认弹窗后取消。 | 列表/计数与操作一致；恢复后回到原位置；彻底删除后不可恢复且计数减少；破坏操作二次确认说明影响；取消不会删除数据。 | 严格只操作 QA-<时间戳> 一次性条目；不勾选用户历史数据 | 是-仅一次性条目 |
| TC-DATA-006 | 账号注销入口与两步确认说明（不提交） | P1 | 安全/界面 | 打开 /settings/data | 1. 找到注销账号卡片；<br>2. 点击打开确认弹窗并查看不可恢复说明；<br>3. 检查取消/关闭；<br>4. 不请求注销验证码、不提交注销。 | 入口与两次确认存在；明确说明注销后不可恢复/会话失效；取消可安全关闭；不会对当前账号产生任何注销副作用。 | 禁止对用户提供的真实账号执行注销 | 是-禁止提交 |
| TC-ADMIN-001 | 站点配置权限与管理员隔离 | P0 | 权限/安全 | 使用当前测试账号访问 /admin/site-config 与对应 API | 1. 打开页面观察是否可见菜单与页面内容；<br>2. 用当前会话 GET 管理配置/尝试无副作用校验；<br>3. 用未登录会话访问同一页面与接口。 | 仅匹配 ADMIN_EMAILS 的管理员可访问并显示页面；普通用户菜单隐藏且页面无权限、API 403；未登录跳转登录/401；不泄露配置。 | 若当前账号非管理员，记录角色后跳过写操作用例 | 否 |
| TC-ADMIN-002 | 站点配置字段与公开页面联动只读核对 | P1 | 功能/界面 | 管理员账号（若当前账号为管理员） | 1. 打开站点配置查看站点名、Logo、Favicon、备案、协议、公告；<br>2. 对比公开接口 /api/v1/site-config 与 /login、/privacy、/about 页脚；<br>3. 不修改保存。 | 管理页展示当前真实配置；公开接口与页面展示一致；敏感字段不回传；Logo/Favicon/协议链接有效。 | 只读，不保存任何改动 | 否 |
| TC-ADMIN-003 | 站点配置危险 URL/Logo 与公告校验 | P1 | 安全/校验 | 管理员账号打开站点配置（若权限具备） | 1. 在 Logo/Favicon/协议字段输入 javascript:、data:、非法路径；<br>2. 上传含脚本 SVG 或超 2MB 文件；<br>3. 点击验证/保存（确保无效值，不产生改动）；<br>4. 检查原配置未变。 | 非法输入被前端/服务端拒绝并展示字段错误；危险 SVG/超限文件被拒绝；原配置保持不变；不写入审计假记录。 | 只使用无效输入测试，不改变线上配置 | 是-若误保存会改配置，需谨慎 |
| TC-ADMIN-004 | 站点公告展示与关闭（仅管理员且需授权） | P2 | 功能 | 管理员账号；仅在用户明确授权临时公告内容时执行 | 1. 保存一条临时 QA 公告；<br>2. 在登录页与登录后查看公告条；<br>3. 点击关闭并刷新；<br>4. 清空公告并恢复原配置。 | 公告以纯文本显示在登录页与主界面，可关闭；清空后不再展示；不渲染 HTML；结束后恢复原公告值。 | 默认不执行（会修改线上站点配置）；需用户逐项授权 | 是-修改线上配置 |

### 黑盒 · 安全与兼容

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-SEC-001 | 未登录访问业务 API 统一 401 | P0 | 安全/权限 | 无 Cookie/伪造无效 Cookie | 1. 依次请求 /api/v1/knowledge-bases、/api/v1/documents、/api/v1/chat/sessions、/api/v1/memories、/api/v1/backups、/api/v1/usage/summary、/api/v1/admin/site-config；<br>2. 检查状态码与响应体。 | 全部返回 401（或管理接口按未登录规则 401），不返回业务数据/堆栈/内部路径；不产生副作用。 | 只 GET 或安全只读请求 | 否 |
| TC-SEC-002 | 跨站 Origin 的写请求被拒绝 | P0 | 安全/CSRF | 已登录测试账号会话 | 1. 使用已登录 Cookie 向设置/记忆/登出等写接口发送带 Origin: https://evil.example 的请求；<br>2. 检查状态与数据是否改变。 | 请求被 403/明确拒绝；数据与会话状态不改变；同源正常请求不受影响。 | 选择无副作用或可恢复接口；不要触发真实删除 | 否 |
| TC-SEC-003 | 随机 UUID 资源访问统一 404 不泄露存在性 | P0 | 安全/权限 | 已登录测试账号 | 1. 对知识库、资料、分块、会话、run、记忆、反馈、备份等接口使用不存在/随机 UUID 请求；<br>2. 检查状态码与错误体。 | 统一返回 404 或资源不存在错误，不区分“他人存在”与“不存在”，不返回对象名称/内容/内部 SQL。 | 随机 UUID，不遍历真实 ID | 否 |
| TC-SEC-004 | 用户输入 XSS 负载按纯文本渲染 | P1 | 安全 | 已登录；准备一次性知识库/记忆/会话名 | 1. 在知识库名、资料名、记忆、会话标题输入 <img src=x onerror=alert(1)> 类文本；<br>2. 查看列表、详情、引用、公告等展示位置；<br>3. 监听 dialog 与 DOM 注入。 | 所有位置按纯文本展示或转义；无脚本执行、无 onerror 触发；不破坏页面布局；数据可正常清理。 | 仅使用无害 payload；测试后清理 | 否 |
| TC-SEC-005 | 生产响应头、HTTPS 与 Cookie 安全属性 | P0 | 安全/配置 | 对生产域名发起 HTTPS 请求 | 1. 检查 HTTP 是否跳转 HTTPS；<br>2. 查看主要响应头（HSTS、X-Content-Type-Options、CSP/Frame 等）；<br>3. 登录后检查 session Cookie 的 Secure/HttpOnly/SameSite/Path。 | 生产 HTTPS 正常；关键安全响应头缺失项如实登记；会话 Cookie 不暴露给 JS 且仅 HTTPS 发送；无敏感头信息泄露。 | 只读网络检查 | 否 |
| TC-SEC-006 | 前端与错误响应不泄露密钥/内部配置 | P0 | 安全 | 已登录与未登录 | 1. 检查页面源码、静态脚本、接口错误响应是否包含 API Key 明文、DATABASE_URL、SESSION_SECRET、APP_ENCRYPTION_KEY、OSS 密钥；<br>2. 触发一次校验错误查看响应。 | 不出现任何真实密钥/连接串/内部堆栈；密钥仅显示掩码；错误提示为安全业务信息。 | 只做只读扫描，不记录任何命中的真实密钥值到报告 | 否 |
| TC-COMPAT-001 | 多视口核心页面无横向溢出与运行错误 | P1 | 兼容/界面 | 视口 360×648、390×844、1440×900；已登录与未登录 | 1. 遍历公开页、首页、知识库列表/详情、资料列表、模型服务、用量、记忆、设置、数据、关于、协议页；<br>2. 记录 scrollWidth>innerWidth、console error、pageerror。 | 各页面在目标视口无横向溢出、无布局重叠/裁切；除预期 404 静态资源外无 console/pageerror。 | 只读浏览；不触发破坏操作 | 否 |
| TC-PERF-001 | 健康检查与基础页面响应时延 | P2 | 性能 | 从测试机访问生产 | 1. 请求 /api/v1/health 5 次记录状态与耗时；<br>2. 打开登录页与首页记录首屏可交互时间或加载完成时间；<br>3. 记录异常超时。 | 健康检查 200 且无内部敏感信息；页面能正常加载；记录实测耗时作为基线，不虚报 SLA。 | 仅轻量只读请求，避免压测影响线上 | 否 |

### 白盒 · 认证与安全实现

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-WB-AUTH-001 | 密码哈希与凭据存储审查 | P0 | 代码审查/安全 | 允许读取本地源码或只读仓库 | 1. 审查 Better Auth 密码哈希算法/参数与凭据表；<br>2. 检查注册、修改密码、重置是否统一走哈希；<br>3. 搜索日志/审计是否记录明文密码。 | 使用成熟哈希与安全参数；所有路径统一哈希；无明文密码落库/日志；错误凭据不区分账号存在性。 | 只读源码；不改线上数据 | 否 |
| TC-WB-AUTH-002 | 验证码用途隔离、TTL、单次消费与失败计数 | P0 | 代码审查/安全 | 读取认证后端、auth_email_codes/verifications/account_deletion_codes 相关代码 | 1. 核对 login/register/reset_password/delete_account 用途绑定；<br>2. 检查发送、校验、消费与过期事务；<br>3. 检查错误尝试上限与作废逻辑。 | 用途不可混用；TTL 10 分钟；成功一次性消费；失败达到阈值作废；过期/重放被拒绝；不自动建号。 | 结合只读 DB 查询（需授权）核验索引/约束 | 否 |
| TC-WB-AUTH-003 | 登录/验证码限流键与窗口实现 | P1 | 代码审查/安全 | 读取限流模块与路由调用点 | 1. 检查 5 次/15 分钟邮箱+IP 与 20 次/IP 键设计；<br>2. 检查发送频率邮箱/IP 窗口；<br>3. 检查 Retry-After 与成功清理。 | 限流键含必要维度且不可被伪造头绕过；窗口原子计数；仅对指定错误计数；成功清理 subject 桶；429 响应符合契约。 | 代码审查；本地单测辅助 | 否 |
| TC-WB-AUTH-004 | 会话 Cookie 撤销与退出全部设备 | P0 | 代码审查/安全 | 读取会话创建/校验/撤销与登出路由 | 1. 检查 Cookie 属性与签名/加密；<br>2. 检查普通退出与退出全部撤销范围；<br>3. 检查改密/重置/注销后的撤销。 | Cookie HttpOnly、Secure、SameSite 合理；普通退出只撤当前，全部退出/改密/重置/注销撤全部；失效会话立即拒绝。 | 结合线上 Cookie 实测；不主动撤销用户会话 | 否 |
| TC-WB-AUTH-005 | 重置票据绑定、单次、过期与 Cookie 属性 | P1 | 代码审查/安全 | 读取重置流程与 reset_ticket 相关代码 | 1. 检查票据签发绑定 user_id；<br>2. 检查库内仅存哈希/TTL/单次消费；<br>3. 检查第二步失败是否消耗票据。 | 票据 HttpOnly/Secure/SameSite=Strict；10 分钟过期且单次有效；错误密码策略不消耗票据；成功后撤销全部会话且不自动登录。 | 不实际修改主账号密码 | 否 |
| TC-WB-AUTH-006 | 重定向 next 白名单与开放重定向防护 | P1 | 代码审查/安全 | 读取 safeNextPath 与调用点 | 1. 检查协议相对 URL、反斜杠、编码绕过、javascript: 等处理；<br>2. 确认登录、注册、受保护布局均使用同一函数。 | 只允许站内路径；拒绝外部/协议相对/危险协议；不通过双重编码绕过；未提供时回落安全默认页。 | 代码审查 + 负向接口 | 否 |

### 白盒 · 接口与数据层

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-WB-API-001 | 请求校验、未知字段与边界限制审查 | P0 | 代码审查/接口 | 读取校验 schema 与主要写路由 | 1. 抽查认证、知识库、资料、记忆、设置、模型服务、备份接口 schema；<br>2. 检查未知字段、超长、非法枚举、空值、UUID 格式；<br>3. 检查是否忽略客户端 user_id。 | 严格校验并返回稳定错误码；未知字段不被静默接受；所有归属从会话读取；超限在写入前拒绝。 | 代码审查 + 安全负向请求 | 否 |
| TC-WB-API-002 | 同源 Origin 校验覆盖全部写接口 | P0 | 代码审查/安全 | 检索路由与共享校验函数的使用点 | 1. 列出所有 POST/PATCH/PUT/DELETE 路由；<br>2. 核对是否统一调用 Origin 校验；<br>3. 检查 multipart/登出/验证码等特殊路由。 | 所有浏览器可触发写接口均有同源校验或等效 CSRF 防护；缺失点登记为缺陷；错误返回 403 且无副作用。 | 代码审查 + 负向请求 | 否 |
| TC-WB-API-003 | 统一错误处理、错误码目录与信息脱敏 | P1 | 代码审查/安全 | 读取 API 错误处理中间件/封装与日志模块 | 1. 检查未知异常是否统一映射且不回传堆栈；<br>2. 核对错误码与文档目录；<br>3. 检查日志是否避开 Key/密码/正文。 | 响应结构稳定，不泄露堆栈/SQL/上游响应体；错误码可追踪；日志脱敏字段完整。 | 代码审查 + 触发安全错误 | 否 |
| TC-WB-DATA-001 | 资源归属与跨用户隔离查询审查 | P0 | 代码审查/安全 | 抽查知识库、资料、分块、会话、记忆、反馈、备份服务层 SQL/ORM | 1. 检查所有读写查询是否带 user_id 或等价归属条件；<br>2. 检查关联子资源是否校验父资源归属；<br>3. 检查批量操作是否全量校验。 | 不存在遗漏归属条件的读写路径；跨用户统一 404；批量操作任一项非法整批拒绝；辅助表访问也经过归属检查。 | 代码审查 + 随机 UUID 接口验证 | 否 |
| TC-WB-DATA-002 | 事务、并发与幂等键语义审查 | P1 | 代码审查/数据 | 读取 idempotency_keys、chat run 锁、导入/重建/备份任务创建逻辑 | 1. 检查幂等键保存/重放/冲突/失败不记账；<br>2. 检查同一会话单活跃 run 行锁；<br>3. 检查批量/导入/重建事务边界。 | 同键同体重放不重复副作用；异体冲突 409；失败不写幂等账本；并发 run 冲突 409；事务失败无半成品。 | 代码审查 + 只读 DB 核对 | 否 |
| TC-WB-DATA-003 | 备份导出/导入事务回滚与脱敏边界 | P1 | 代码审查/数据 | 读取 backup 服务与导入事务 | 1. 检查导出字段排除 API Key/密文/向量/原始文件；<br>2. 检查导入 overwrite 必需与单事务回滚；<br>3. 检查加密信封与密码终态清理。 | 导出不含敏感密钥；覆盖导入必须显式确认且失败整体回滚；换用户/ID 重映射正确；密码密文终态清除。 | 不执行真实覆盖 | 否 |

### 白盒 · AI、检索与导入

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-WB-AI-001 | 提示词注入隔离与长期记忆转义 | P1 | 代码审查/安全 | 读取 prompts、memory injection、chat service | 1. 检查系统约束与资料/附件分隔块；<br>2. 检查记忆尖括号转义与 Token 预算；<br>3. 检查历史回答注入范围。 | 资料/附件作为不可信内容隔离；注入指令不能覆盖系统约束；记忆转义并限条/限预算；未完成/失败回答不注入历史。 | 代码审查 + 无害注入用例 | 否 |
| TC-WB-AI-002 | 无命中不调用模型与引用快照隔离 | P0 | 代码审查/AI | 读取 retrieval/chat 流程 | 1. 检查无知识库/附件、无命中分支是否直接 completed/no_hit；<br>2. 检查引用快照与资料删除后的动态标记；<br>3. 核对 usage 是否不写入。 | 无命中不调用对话模型、不写虚假用量但写检索日志；引用只含真实命中分块；资料删除后标记而非伪造内容。 | 代码审查 + 本地/线上验证 | 否 |
| TC-WB-AI-003 | SSE 状态机、重试降级与取消持久化审查 | P1 | 代码审查/AI | 读取 chat_client/sse/service/chat_runs | 1. 核对 meta/retrieval/delta/done/error 协议；<br>2. 检查 15s/120s 预算与重试/降级条件；<br>3. 检查 cancel 后上游中止与状态落库。 | 仅指定错误重试最多 3 次；仅在未输出有效内容时切备用；已输出失败记 partial；取消中止上游并保留已输出；不重复计费/不继续重试。 | 代码审查 + 服务端日志（脱敏） | 否 |
| TC-WB-ING-001 | 上传校验、魔数、路径与配额实现 | P1 | 代码审查/安全 | 读取 upload route、logo/document validation、storage adapter | 1. 核对扩展名白名单与魔数/UTF-8 校验；<br>2. 检查文件名路径穿越、存储前缀与归属；<br>3. 检查数量/大小/存储配额事务回滚。 | 不信任客户端 MIME/文件名；路径穿越被拒绝；超限整批回滚；临时对象可清理；不支持格式返回 415。 | 代码审查 + 安全负向请求 | 否 |
| TC-WB-ING-002 | URL 抓取 SSRF/DNS/重定向/大小超时实现 | P0 | 代码审查/安全 | 读取 url_policy/url_fetcher/url_import | 1. 检查协议、凭证、本机/内网/元数据主机与 IP 校验；<br>2. 检查 DNS 公网校验、连接固定 IP、重定向复验；<br>3. 检查 15s/10MB/3 跳与错误码映射。 | 所有跳转与 DNS 重新校验；禁止内网/保留地址；总预算与大小限制生效；不同错误映射稳定错误码；不把抓取限制误报浏览器跨域。 | 代码审查 + 安全负向请求 | 否 |
| TC-WB-ING-003 | Worker 重试、取消、恢复扫描与重建快照 | P1 | 代码审查/异步 | 读取 import_processor/queue/worker/reindex/cleanup_jobs | 1. 核对最多 3 次尝试与退避；<br>2. 检查取消中止上游与软删/恢复快照；<br>3. 检查 queued 补投与崩溃兜底不覆盖 cancelled。 | 重试次数/退避符合契约；取消无半成品；重建失败/取消按快照恢复；恢复扫描幂等；已终态任务不重复执行；清理失败保留 deleting 状态。 | 代码审查 + 只读日志 | 否 |

### 白盒 · 模型与站点实现

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-WB-MODEL-001 | 模型 API Key 加密与日志/接口脱敏 | P0 | 代码审查/安全 | 读取 model crypto、service、gateway、logger 与 API DTO | 1. 核对 AES-256-GCM 格式、IV/tag/AAD 与主密钥来源；<br>2. 搜索明文 Key 是否进入响应/日志/审计；<br>3. 检查连接测试错误摘要。 | 密钥仅以密文落库；API 只返回 last4；审计不含密钥/密文；错误摘要≤500 字符且脱敏；日志不打印请求头 Authorization。 | 代码审查 + 只读 DB 字段检查（不读取明文） | 否 |
| TC-WB-MODEL-002 | 模型绑定类型、引用保护与预设初始化 | P1 | 代码审查/数据 | 读取 model bindings、knowledge_bases、model service 逻辑 | 1. 检查绑定键类型匹配与服务商 active 校验；<br>2. 检查删除/停用/禁用前引用查询（含知识库 embedding 引用）；<br>3. 检查首次登录预设不覆盖已有配置。 | 绑定全量校验失败整批回滚；引用资源返回 409 并列出明细；预设仅在无任何服务记录时创建且缺项不建假模型。 | 代码审查 | 否 |
| TC-WB-SITE-001 | 站点配置 URL 校验、SVG 消毒与资源路径安全 | P0 | 代码审查/安全 | 读取 site_config validation、logo sanitizer、assets route | 1. 检查 logo/favicon/协议 URL 白名单协议；<br>2. 检查 SVG 清洗拒绝脚本/事件/外部引用/DOCTYPE；<br>3. 检查 /assets 路由路径穿越限制与响应头。 | 危险协议与脚本 SVG 被拒绝；站内资源仅限允许目录与安全文件名；响应带 nosniff/CSP；管理员接口鉴权与审计正确。 | 代码审查 + 负向请求 | 否 |

### 白盒 · 运维与发布核验

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-WB-OPS-001 | 生产配置、服务状态、迁移与备份只读核验 | P1 | 运维/配置 | 获得用户授权后通过 SSH 只读检查生产主机 | 1. 查看当前 release/BUILD_ID 与 systemd 服务状态；<br>2. 检查配置校验与密钥文件权限（不打印值）；<br>3. 只读查询迁移版本、备份文件与最近错误日志；<br>4. 核对前端/API 版本一致。 | 生产版本与记录一致；web 与三个 Worker active；配置权限最小化且无明文泄露；迁移与备份可追溯；错误日志无敏感数据。 | 只读操作，不改服务、不改数据库；若用户未授权 SSH 则标记未执行 | 是-需SSH只读授权 |

### 白盒 · 前端实现审查

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-WB-UI-001 | 滚动恢复与 Logo 组件/资源引用一致性审查 | P1 | 代码审查/界面 | 读取 globals.css、icons.tsx、brand_lockup.tsx、public_policy_page.tsx、layout.tsx | 1. 检查 body 滚动恢复是否覆盖 .public-doc-page 与 .auth-public-shell；<br>2. 搜索 BrandLogo 与默认 Logo/Favicon 所有引用；<br>3. 核对默认资源与 Favicon 元数据回退。 | 协议页与认证页均可原生滚动；所有品牌表面共用新版图形；无旧 #1f6feb / 方形图标残留；元数据有默认图标回退。 | 本地改动尚未上线时，线上检查按当前发布事实记录 | 否 |

### 5. 执行前置确认

1. 是否确认先用该账号执行 **黑盒阶段**，并允许创建有限的 QA 测试知识库/资料/会话/记忆后清理？
2. 禅道是否已有可用地址/账号/项目，还是先交付 CSV 由你导入？（当前无禅道接入信息，不能直接写入。）
3. 验证码/改密/注销/备份覆盖等需邮箱或破坏性动作，是否需要用一次性测试账号？默认对主账号跳过。


### 批次划分与契约扫描（2026-12-27 起）

#### batch2 口径修正

第二批断言按旧策略写成「未选知识库也应命中」，与现行三态策略冲突，已作废。现行判据（依据 `docs/product/product.md` v2.1）：

- **空选不等于全选**：会话未勾选知识库即走不检索路径，答案不得带知识库引用；旧断言「不选库也命中」判为错误预期。
- **三态**：`rag`（有库命中）/ `no_hit`（有库未命中应明确拒答）/ `direct`（无库直答），断言须按 `chat_runs.answer_type` 分别校验。
- **模型按会话选择**：`chat_runs.model_source` 应为 `session`；断言不得假设账户级默认绑定生效。
- **未命中不得伪造引用**：`no_hit` 响应的引用数为 0。

#### batch3 / batch4 执行方式

脚本 `scripts/contract_sweep.mjs`（一条命令同时跑两批）：

```bash
BASE=https://ragbase.odopen.top node scripts/contract_sweep.mjs            # 未登录契约（生产只读，安全）
BASE=http://127.0.0.1:3122 COOKIE_FILE=tmp/local_cookie.txt node scripts/contract_sweep.mjs  # 本地全量
```

- **batch4 全路由契约**：从 `src/app` 自动推导页面与 API 路由，按 `route.ts` **真实导出的 HTTP 方法**探测；断言公开页 200、受保护页未登录 3xx→`/login`、受保护 API 未登录 401 且错误信封含 `code/message/request_id`、公开 API 非 5xx。
- **batch3 关键契约与安全**：健康检查、站点配置、错误口令错误码、越权资源不泄露、安全响应头；CHAT 空问题、文档列表、SSRF 内网拦截需登录态或写入环境，**不具备条件时标 skip 并写明原因**。
- **skip 纪律**：skip 只允许「动态段无真实 ID」「需登录 Cookie」「需写入环境」三类，且必须写明；不得用 skip 掩盖失败。
- **产出**：`output/test_execution_<date>/contract_sweep.{json,md}`（`output/` 不入库，按需归档）。

#### 2026-12-27 首次执行结果（生产，未登录态）

`pass 56 / skip 37 / fail 0`。skip 构成：动态段 34、需登录态 2（CHAT/DOC）、需写入环境 1（SSRF）。发现并记录一处非缺陷项：`x-content-type-options` 由 Nginx 与 Next 重复设置（`nosniff, nosniff`），值一致不影响判定，后续可去重。

#### 登录态执行结果（2026-12-27）

- 命令：`BASE=https://ragbase.odopen.top COOKIE_FILE=tmp/prod_cookie.txt node scripts/contract_sweep.mjs`
- 结果：**pass 41 / fail 0 / skip 52**，退出码 0
- 登录方式：邮箱验证码（`POST /api/v1/auth/email-code` purpose=login → `POST /api/v1/auth/verify`），cookie 落 `tmp/prod_cookie.txt`；脚本已兼容 curl 的 Netscape cookie jar（含 `#HttpOnly_` 行）
- 本次转正的断言：B3-CHAT-01 空问题 400 `VALIDATION_FAILED`（field=question）；B3-DOC-01 不存在库的文档列表 404 `KB_NOT_FOUND`；B3-KB-02 登录态访问不存在资源 404；B4 各 GET API 登录态 200；已登录访问 /login /register 3xx 跳站内首页；/privacy /terms /forgot 登录后仍 200
- **写保护纪律**：带 Cookie 时只探测 GET 路由，16 条只导出 POST/PATCH/PUT/DELETE 的写入类端点显式 skip（原因「只读扫描不探测写入类端点」），避免"跑测试等于写测试"
- skip 构成：动态段缺真实资源 ID 35（账户当前无知识库，负向契约由 B3-KB-02 / B3-DOC-01 覆盖）、写入类端点 16、SSRF 需写入环境 1

#### 写入类端点实测（2026-12-27，新增 `scripts/contract_sweep_writes.mjs`）

只读扫描坚持不写生产，写入类端点因此长期挂在 skip。现在用**独立脚本 + 隔离资源**补上这一段，两条命令分工明确：

```bash
# 只读全量（不写任何数据）
BASE=https://ragbase.odopen.top COOKIE_FILE=tmp/prod_cookie.txt node scripts/contract_sweep.mjs
# 写入类（自建 probe-<时间戳> 资源 → 打端点 → 软删 + 彻底清除 → 核验零残留）
BASE=https://ragbase.odopen.top COOKIE_FILE=tmp/prod_cookie.txt node scripts/contract_sweep_writes.mjs
```

- **隔离**：所有资源名带 `probe-<时间戳>` 前缀，`finally` 中回收，最后核验「活库 + 回收站」均无该前缀数据，核验失败即整体 fail。
- **覆盖 15 条**：知识库 POST/PATCH/DELETE、自建文档入队、库内检索、文件夹 POST/PATCH、记忆 POST/PATCH/DELETE、会话 POST/DELETE、回收站 restore（会话 + 知识库）、清理核验。
- **结果**：`pass 15 / fail 0`，退出码 0；`output/test_execution_20261227/contract_sweep_writes.{json,md}`。
- **踩过的契约细节**（初版 5 条 400/404，均为请求体猜错而非产品缺陷）：自建文档字段是 `name/text`（不是 `title/content`）；检索用 `top_k`，未知字段因 `.strict()` 被拒；文件夹挂在 `/knowledge-bases/{kbId}/collections`；回收站选择体是 `resource_type/id`。
- **软删陷阱**：记忆与会话的 `DELETE` 都是软删，必须再走 `POST /trash/purge` 才真正清除（`memory`/`chat_session`/`knowledge_base` 三种 `resource_type`）；`purge` 返回 202 异步受理，故核验必须同时查 `GET /api/v1/trash`。
- **不在本脚本范围**（有意排除，非遗留）：账号注销、备份导入、邮件验证码/注册/改密、站点配置 PATCH/Logo 上传、模型服务连接测试、上传与 URL 导入（需 OSS/外部网络）。这些由集成测试与 e2e 在隔离环境覆盖，生产不打。

#### 动态段与写入端点的执行边界（2026-12-27 第二轮）

- 动态段不再一律 skip：脚本按路由映射真实 id（`knowledge-bases/:id`、`chat/sessions/:id`、`models/:id`、`model-services/:id` 走 API；`/chat/:id`、`/knowledge-bases/:id`、`/knowledge-items/:id` 走页面），只对 **GET** 做正向探测。
- 实测（账户内有 1 个临时知识库 + 1 个会话时）：**pass 52 / fail 0 / skip 41**，动态段 8 条由 skip 转 pass。
- 仍 skip 的 24 条动态段原因统一为「该账户暂无此类资源」（documents / chunks / import-jobs / backups / feedbacks / memories / collections），不是能力缺失；写入语义路由（`sessions/:id/runs`、`models/:id`、`model-services/:id`）单独标「写入语义，只读扫描不探测」。
- catch-all（`[...slug]`）且无单一资源语义，显式 skip，不再拿 id 硬套。
- 写入端点采用「临时资源 + 精确清理」抽样验证 3 条：`PATCH` 改库名 200 且读回一致、`DELETE` 204 且回收站出现 1 条、`POST /trash/restore` 200 且恢复后可 GET。其余写入端点仍需隔离测试环境。
- 注意：临时资源清理后复跑，上述动态段会回到 skip——这是资源状态变化，不是回归。
