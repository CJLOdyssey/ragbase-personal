# AGENTS.md

本文件是 AI 参与本项目开发时的硬规则。开始任务前必须阅读本文件、`README.md` 以及 README 文档索引中与当前任务相关的全部规范；跨文档冲突按 `docs/engineering/decisions.md` 处理。

## 项目目标

将 `docs/prototype/ragbase_personal.html` 从单文件浏览器原型升级为可公开上线的生产网站。**不做最小可运行实现，也不把原型演示逻辑直接搬进生产。** 每个核心链路要同时具备：服务端持久化、权限隔离、错误处理、日志、测试、验收记录。

## 不可违反的规则

1. **密钥安全**：SMTP 密码、数据库密码、Redis 密码、Session Secret、`APP_ENCRYPTION_KEY`、OSS AccessKey 及系统预设模型 Key 只从环境变量读取；用户模型 API Key 只由服务端接收并以 AES-256-GCM 加密入库。任何真实密钥禁止写进代码、文档、测试 fixture、日志或 Git 提交；前端不得直接调用模型服务商，接口只返回掩码尾号。
2. **真实数据链路**：生产代码禁止依赖 localStorage 保存业务数据；浏览器只保存必要的 UI 偏好和非敏感缓存。业务数据以 PostgreSQL 为准，向量索引以 pgvector 为准，文件以 OSS 为准。
3. **用户隔离**：任何查询、更新、删除都必须带 `user_id = current_user.id` 条件；禁止只凭对象 ID 查询后返回。
4. **不编造**：模型名、API 地址、库版本、标准/备案结论必须以官方文档或实测结果为依据。不确定时先查证并更新文档，不能猜测。
5. **遇到问题先写文档**：发现需求冲突、接口变化、数据迁移风险、外部服务异常或实现取舍时，先更新对应文档并记录依据，再改代码。
6. **不隐藏失败**：错误必须返回明确错误码和用户可理解的提示；禁止静默吞掉异常或伪造成功。模型失败、解析失败、邮件失败要有状态和重试记录。
7. **不做假成功**：按钮必须触发真实逻辑；未实现能力返回明确的“暂未开放”或隐藏，不能用 toast 伪装完成。
8. **前端界面必须与原型一致**：以 `docs/prototype/ragbase_personal.html` 为唯一**设计与交互**基线，按 `docs/ui/ui.md` 逐页截图 diff、状态检查并自动修正到阈值达标（**视觉回归基线只收当前实现**，口径见 `docs/engineering/visual_testing_strategy.md`）；**视觉变化必须给出改前/改后截图并由用户拍板，未拍板不算验收、不合入**（阈值达标只是拍板的前置条件，不能替代拍板）。禁止用简化设计、通用组件默认样式或“风格接近”代替还原验收。允许的差异仅限于站点配置/品牌/真实数据/备案合规内容。
9. **与时俱进但不浮动**：以 `README.md` 的“版本基线与与时俱进规则”为准；每个里程碑开始、每月第一周、发布前和安全公告后复查 npm registry 与官方发布页。先更新文档、锁文件和部署镜像并跑定向测试，再升级。禁止使用 `latest` 浮动标签、禁止把未核验版本写成最新、禁止静默升级。

## 项目事实（现网与模型链，2026-12-29 实测）

项目专属事实只写在本文件与 `docs/`，不写进跨项目的用户级长期记忆。

- **定位**：RagBase 是企业知识库问答站（导入 → 分块/向量化 → 混合检索 → 带引用回答），个人版单机上线；同类参照豆包 / Kimi / Cherry Studio。
- **仓库与分支**：`ragbase-personal`，开发分支 `develop`，CI 见 `.github/workflows/ci.yml`。
- **上线方式**：CI 出 `next-build.tgz` → `scripts/deploy_prod.sh` 取 artifact 发布（不在服务器上 build）。命令与现网布局见 `docs/platform/architecture.md` §8、§8.1。
- **现网**：`https://ragbase.odopen.top`；`BUILD_ID` 以 `/api/v1/health` 返回为准（本文写作时 `l8FcIIPOvh4s51L3L7tqd`，2026-12-29 发布 `20261229T093052Z`）；已应用迁移 23。
- **模型链**：全部走 `provider_key=amd` 同一把密钥；chat 有 `DeepSeek-V4.1-Flash`、`Qwen3.8-Flash-Next`、`GLM-5.3-Flash`，embedding 为 `Qwen3-Embedding-8B`。`fallback_chat` 未配置——模型不可用即返回 `MODEL_UNAVAILABLE`，禁止静默顶替。
- **选模型策略**：用户在输入框按会话/按次选择（`model_source=session`），不是账户级默认绑定；知识库默认不选，空选不等于全选。

## 技术栈与版本

以 `README.md` 的技术栈基线为准；初始化项目时使用锁定版本并生成 lockfile。升级依赖必须先查官方发布说明与兼容性，更新文档后再升级，禁止直接使用 latest 标签。

- Next.js App Router + React + TypeScript。
- 服务端：Route Handlers / Server Actions，所有外部输入用 Zod 校验。
- 数据库：PostgreSQL + pgvector，Drizzle ORM 迁移；Embedding 请求固定 `dimensions=2048`，使用 `halfvec(2048)` + `halfvec_cosine_ops` HNSW；禁止对 4096 维向量建 HNSW（`halfvec` 上限 4000 维）。
- 队列：Redis + BullMQ，文件解析、索引重建、导入任务异步执行。
- 认证：Better Auth，邮箱验证码登录，会话 Cookie `HttpOnly`、`Secure`、`SameSite=Lax/Strict`。
- AI：服务端统一 Provider 层调用，OpenAI 兼容协议；流式回答使用 SSE。
- 对象存储：阿里云 OSS，私有 Bucket，通过短期签名 URL 访问。
- 邮件：阿里云 SMTP，服务端 Nodemailer 发送。
- 测试：Vitest 单元/接口测试 + Playwright E2E；本地只运行与改动相关的定向测试，全量回归交由远程 GitHub CI 执行（CI 建立前按测试规范记录未跑项，不得伪称全量通过）。

## 开发 Skill 按需启用

开始实现或修改代码/测试前，必须先判断本次变更类型，并读取、执行对应 Skill 的 `SKILL.md` 及其按需引用的参考文件；禁止凭记忆复刻 Skill 流程，也禁止不读 Skill 直接编码。

Skill 根目录：当前环境为 `/home/user/.doubao/agent_mode/workspace/.skills`（其他环境以实际 `.skills` 目录为准）。三个开发 Skill：

| 触发条件 | 必须读取 | 按需继续读取 |
|---|---|---|
| 服务端行为、API、数据库、认证、队列、Worker、存储、模型网关、部署脚本等后端改动 | `.skills/doubao-coding-develop-backend-features/SKILL.md` | 涉及持久写/外部动作/重试/后台任务时读 `references/state-and-effects.md`；明确采用缓存时读 `references/cache-contract.md` |
| 页面、组件、交互、样式、响应式、前端数据接入、视觉基线采集等前端改动 | `.skills/doubao-coding-develop-frontend-features/SKILL.md` | 涉及视觉/布局/响应式/键盘/触控/动效时读 `references/ui-quality.md`；涉及请求/订阅/计时/重叠动作/竞态时读 `references/async-ui.md` |
| 编写、补充、修复或运行单元测试/回归验证；TDD 或缺陷回归 | `.skills/doubao-coding-develop-unit-tests/SKILL.md` | 写测试前必须读 `references/languages/javascript-typescript.md`；需要替身/外部依赖/时间/随机/并发时读 `references/test-boundaries.md`；设计用例时读 `references/test-design.md` |

规则：

1. **按需判断，不按任务编号机械套用**：纯文档、环境核对、仅查询不强制加载；涉及前端/后端行为改动必须加载对应 Skill。
2. **可叠加**：全栈改动同时读取前端与后端 Skill；任何改动需要写/改/跑单元测试或回归时再叠加单元测试 Skill。
3. Skill 是工作方法，不替代正式规范、验收标准和用户要求；若冲突，优先更严格的安全、数据和验收要求，并在文档/决策记录中说明。项目规则优先于 Skill 默认示例。
4. “启用 Skill”指读取并执行其 `SKILL.md` 和按需 references，不新建额外子 Agent，不突破 75 分钟时间盒和单主任务限制。
5. 不能以“任务简单”“赶时间”“已在历史对话看过”为由跳过命中的 Skill；历史摘要不能替代本轮读取。

## 本地并行执行提速约定（必须执行）

1. **先定位再动手**：开工先用 `bash scripts/locate_scope.sh <关键字>` 找候选文件，并在回复开头写 5 行定位卡（目标页面/路由、原型区块、目标文件、验证命令、是否涉及共享文件）。不要整份通读锁定原型、任务台账或全仓源码。
2. **只验证本窗口的明确文件**：用 `bash scripts/fast_verify.sh <明确改动文件或测试文件...>` 跑定向 format/lint/typecheck/单测/集成测试；脚本不自动扫描 `git diff`，避免把其他窗口改动卷进来。本地不跑全量单测、全量集成和全量 build，全量门禁交 CI。集成测试默认合并为一次 `--no-isolate --maxWorkers=1` 串行批跑；如怀疑跨文件污染再传 `--isolate-integration` 恢复逐文件独立进程。
3. **测试依赖共享常驻，重置数据库用快速 helper**：本地测试统一使用 `bash scripts/start_local_test_services.sh start|status` 管理的 PostgreSQL 55432 和 Redis 6379，不要每个窗口自建私有实例。集成测试 `beforeEach` 必须使用 `tests/support/test_db_reset.ts` 的 `resetTestDatabase(pool)`（按外键顺序单事务 DELETE），禁止新增 `TRUNCATE ... CASCADE`（单次约 5 秒，会拖慢整组测试）。集成测试共用同一个测试库，多窗口不得同时跑集成测试。
4. **构建必须串行并复用缓存**：本地生产构建统一执行 `bash scripts/build_prod.sh`，它持单窗口构建锁（锁被占用时直接退出 75），并会把上一轮 `.next/cache` 硬链接到新构建目录；禁止并行执行 `npm run build`、`npx next build`。构建前确认没有窗口正在用 `.next` 起服务或截图，构建会替换 `.next`。
5. **写窗口不负责 build 和截图，QA 用波次级脚本**：写窗口完成代码和定向验证后交给收口/QA 窗口。同一波只在全部写窗口完成后用 `node scripts/run_wave_qa.mjs --build --port 3121 -- "<截图命令1>" "<截图命令2>"` 构建一次、启动一次 Next 服务、顺序执行全部视口/深色/弹窗截图命令，结束后自动关服务；不要再让每个窗口各自 build 或各自起服务。被调用的截图脚本必须读取 `process.env.WAVE_QA_URL`（不要自己再起 `next start`），截图前用 `scripts/wait_for_ui_ready.mjs` 的 `waitForUiReady` / `screenshotWhenReady` 等字体、图片、加载态和两帧渲染稳定，禁止用固定 `waitForTimeout(500/1000)` 赌加载完成。
6. **任务粒度按 45–90 分钟拆**：提示词必须写明只允许改的文件、禁止触碰的共享文件、验收命令和停止条件；同一并行组写窗口不超过 4 个，按文件归属互斥，其余窗口只做只读盘点或独立范围内的实现。

## Git 规范

完整细则见 `docs/engineering/engineering.md`；以下为不可违反的摘要。

1. 分支：`main` 仅用于可发布版本；`develop` 为日常集成分支；较大改动从 `develop` 拉出 `feature/<slug>`、修复用 `fix/<slug>`、文档用 `docs/<slug>`、测试用 `test/<slug>`、工程/依赖用 `chore/<slug>`、紧急修复用 `hotfix/<slug>`，通过 PR 回到 `develop`（`hotfix` 合并后按发布流程进入 `main`）。AI 定时任务在单一执行者且无并行人类改动时，完成同等自检后可直接推送 `develop`，不得直接推 `main`。`slug` 只使用小写字母、数字、连字符，2–5 个英文词，不含中文、空格、人名、里程碑或任务编号。
2. 提交信息统一使用 Conventional Commits：`<type>(<scope>): <subject>`。`type` 仅用 `feat`、`fix`、`refactor`、`perf`、`test`、`docs`、`chore`、`build`、`ci`、`style`、`revert`；`scope` 用模块名（如 `auth`、`kb`、`documents`、`chat`、`models`、`ui`、`db`、`infra`）；`subject` 用祈使句说明实际变化，不超过 72 个字符，不以句号结尾。破坏性变更在 type/scope 后加 `!`，并在 footer 写 `BREAKING CHANGE: 具体影响`。
3. 正文按需写“为什么改、影响范围、如何验证”，每行不超过 72 个字符。提交信息必须自洽，不打开任务队列也能理解；禁止只写 `update`、`fix bug`、`完成任务` 等空泛描述。
4. 外部标识：里程碑编号（`M0`–`M10`）、任务编号（`T00`–`T63`）、对话/定时任务/工具运行 ID 只存在于 `docs/status/development_task_queue.md` 等项目管理文档，不写进分支名、提交标题或正文、PR 标题或正文、代码注释、TODO 和测试名。追踪关系由任务队列的执行记录主动引用提交 hash，Git 历史不反向依赖任务编号。确实需要关联外部 Issue 时可在 footer 写 `Refs: #123`，但标题仍须自述变更。
5. 一次提交只包含一个逻辑改动；不得提交密钥、`config/.env.local`、`tmp/`、构建产物或无关格式改动；提交前完成改动相关的定向检查。已推送的共享历史禁止 rebase 或 force push。
6. 发布：里程碑完成后通过 `develop → main` PR 合并，远程 CI 通过后由用户合并；版本标签使用 `vMAJOR.MINOR.PATCH`，仅在用户批准发布时创建。

## 目录与命名规范

- 所有新建目录、新建文件使用 `lower_case_with_underscores`，只允许字母、数字、下划线；禁止中文、空格、括号、emoji。
- 框架强制语法例外：Next.js 保留文件（`page.tsx`、`layout.tsx`、`route.ts`、`loading.tsx`、`error.tsx`、`not-found.tsx`、`global-error.tsx`、`template.tsx`、`default.tsx`）以及动态路由目录 `[id]`、`[...slug]`、路由组 `(group)` 仅在框架要求时使用，保持薄且不得用目录名表达业务逻辑。
- `src/` 放业务代码，`docs/` 放文档，`config/` 放配置模板，`assets/` 放静态资源，`scripts/` 放运维脚本，`tests/` 放测试，`tmp/` 放临时文件，`output/` 放导出产物。
- 文件可以归入已有目录时，不新建目录；确需新增一级/二级目录时先说明用途并等待确认。
- 代码标识符：变量/函数 `camelCase`，类型/组件 `PascalCase`，数据库表和字段 `snake_case`，环境变量 `UPPER_SNAKE_CASE`。
- API 路径统一 `/api/v1/...`；存储 key、队列名、事件名统一小写加下划线/连字符，写入数据字典后不得改名。
- 枚举值统一小写加下划线（如 `no_hit`、`pending`），前后端共享同一份枚举定义，不能在页面里硬编码另一套。

## 注释规范

详细格式与代码规则见 `docs/engineering/engineering.md`；以下为不可违反的摘要。

- 导出函数、组件 Props、复杂数据结构、状态机、兼容逻辑必须写 JSDoc/TSDoc。
- 注释解释“为什么”和边界条件，不逐行翻译代码；同一文件内注释语言保持一致，标识符、错误码、API 字段和 SQL 保持原文。
- 业务规则注释必须自洽地写清前置条件、失败处理和必须保持的不变量；可以补充引用稳定文档路径和章节，但不能只写“见 PRD/架构文档”。
- 注释保持自包含：不写里程碑/任务编号（如 `M1`、`T18`）、对话或定时任务 ID、内部管理链接、人名邮箱，也不写“本次修改、今天修复、用户要求、定时任务要求”等变更历史；历史由 Git 提交承担。公开标准（如 RFC 编号）可作为补充依据，但必须同时写明当前约束。
- TODO 统一写成 `TODO(负责人或 GitHub 用户名, YYYY-MM-DD): 自包含的待办与完成条件`；禁止无主 TODO、禁止用任务编号代替说明。
- 删除被注释掉的代码，不保留临时调试输出和无意义分隔注释；代码变更后同步更新失效注释。

## 代码质量要求

实施细则见 `docs/engineering/engineering.md`、`docs/api/api.md`、`docs/data/data.md`、`docs/platform/architecture.md`。

- TypeScript 严格模式；禁止无理由 `any`。
- 每个接口必须有请求/响应 schema、错误码、权限检查和日志上下文（request_id、user_id）。
- 外部调用必须设置超时、重试上限、取消信号和降级策略；不能无限重试。
- 数据库写入涉及多表时使用事务；重复提交需要有幂等键或唯一约束。
- 文件上传必须校验扩展名、MIME、大小、数量，禁止信任客户端文件名。
- 所有页面包含加载态、空态、错误态和移动端适配（重点验证 390px 宽度）。
- 可观测性：记录结构化日志，指标包括请求延迟、模型 token/成本、检索命中率、任务成功率。

## 测试与完成标准

测试设计与执行规范见 `docs/engineering/engineering.md`，CI 与发布门禁见 `docs/platform/delivery.md`。

每次改动至少完成：

1. 新增/修改代码的类型检查与 lint；
2. 相关单元或接口测试；
3. 受影响页面或流程的定向 E2E 测试（如果改动 UI/交互）；
4. UI 页面按 `docs/ui/ui.md` 完成基准截图、正式截图、diff 图和状态核对，AI 自动修正到 P0/P1 缺陷清零且阈值达标；
5. 更新对应文档和变更记录（必要时更新决策记录）。

**完成定义**：入口可用 → 操作触发真实后端 → 数据持久化 → 权限隔离正确 → 失败可恢复 → 界面还原验收通过 → 测试通过 → 文档同步。缺一项不算完成。

## 文档维护

| 变化类型 | 必须更新的文档 |
|---|---|
| 需求范围、状态/计数/删除、模型·RAG·检索口径 | `docs/product/product.md`（按卷：一 PRD／二 规则／三 模型／四 检索） |
| 架构、部署、安全隐私、日志、配置与密钥 | `docs/platform/architecture.md`（按卷：一 架构／二 安全／三 可观测／四 配置） |
| 接口路径、字段、错误码、SSE | `docs/api/api_contract.yaml` + `docs/api/api.md` |
| 字段、表、索引、迁移、查询事务 | `docs/data/data.md`（卷一 字段／卷二 迁移） |
| 编码、目录、Git、依赖许可、测试策略与门禁 | `docs/engineering/engineering.md`（按卷） |
| CI 流水线、发布、回滚、验收场景、用例 | `docs/platform/delivery.md`（按卷） |
| 界面还原、视觉基线、截图阈值 | `docs/ui/ui.md` |
| 视觉回归基线取舍、CI 比对方式、基线签名 | `docs/engineering/visual_testing_strategy.md`（总纲，与 `ui.md` 冲突时以此为准） |
| 文档结构、规范冲突、关键决策 | `docs/engineering/decisions.md` |
| 任务拆分、验收、阻塞、进度 | `docs/status/development_task_queue.md` |
| 前后端差距登记、待执行改造方案 | `docs/status/gaps_and_plans.md` |
| 标准条款（GB/Z 253 应·宜级）、依赖许可 | `docs/reference/gb_z_rag_capabilities_2026.md`、`docs/reference/dependency_license_report.md` |
| 历史验收流水、复盘、合规底稿 | `docs/archive/history.md`（只追溯，不作依据） |

文档结构的机器约束由 `tests/unit/docs_structure_guard.test.ts` 执行（ADR-0061）：新增/删除文档、改路径、加 ADR、拆分大文件后必须让该测试保持绿。
接口契约的机器约束由 `tests/unit/api_contract_guard.test.ts` 执行（ADR-0063）：新增/删除路由或改 HTTP 方法后，必须同提交同步 `docs/api/api_contract.yaml`，否则双向比对报红。

## 禁止事项

- 禁止把真实密钥写入任何文件或提交到仓库。
- 禁止在前端直接请求模型服务商或暴露内部错误堆栈。
- 禁止使用演示数据、随机假数据或硬编码用户作为生产默认数据。
- 禁止跳过迁移直接修改线上数据库结构。
- 禁止为了让测试通过而删除断言或降低验收标准。
- 禁止未经确认更改目录结构、品牌名称或公开合规文案。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
