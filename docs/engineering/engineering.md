# 工程规范

> **一句话**：编码、Git、依赖许可与测试规范的唯一事实源（四卷合订）。
>
> **读法**：写代码 → 卷一；提交、PR、标签 → 卷二；加依赖、升级、许可证 → 卷三；写测试、fixture、CI 门禁 → 卷四。
>
> **红线（不可违反）**：
> 1. 提交前类型检查、lint、格式化（仅改动文件）必须通过。
> 2. 禁止真实密钥、真实隐私数据进入代码、测试或夹具。
> 3. 测试不得伪造生产成功；失败与 flaky 必须记录负责人与修复计划。
> 4. 新增依赖须按卷三审批，许可证不在允许列表不得引入。


本文件是编码、Git 协作、依赖许可与测试的**唯一事实源**，由原 `coding_standards`、`git_workflow`、`dependency_and_license_policy`、`testing_standards` 合并而成。

| 问题 | 卷 |
|---|---|
| 目录命名、TypeScript/Next 规则、错误处理、安全编码、评审清单 | 卷一 |
| 分支模型、提交信息、PR、标签与热修复 | 卷二 |
| 依赖版本、新增审批、升级 SOP、许可证、漏洞审计 | 卷三 |
| 测试分层、命名、fixture、CI 执行、覆盖率、完成清单 | 卷四（**测试权威卷**） |

各卷末尾的「检查清单」按场景取用，不重复罗列。

<!-- source: docs/engineering/engineering.md -->
## 1. 编码规范（原 coding_standards.md）


- 状态：生效
- 更新日期：2026-12-22
- 适用范围：TypeScript、Next.js App Router、React、Node.js、Drizzle/PostgreSQL、BullMQ Worker
- 关联文档：`AGENTS.md`、`docs/platform/architecture.md`、`docs/api/api.md`、`docs/data/data.md`、`docs/engineering/engineering.md`

### 1. 通用原则

1. 代码首先满足真实数据链路、权限隔离、错误处理和可验证性；禁止演示逻辑、假登录、假成功和静态占位冒充生产实现。
2. 开始实现前按 `AGENTS.md` 的「开发 Skill 按需启用」读取对应开发 Skill：后端改动读 `doubao-coding-develop-backend-features`，前端改动读 `doubao-coding-develop-frontend-features`，涉及单元测试/回归验证叠加 `doubao-coding-develop-unit-tests`；按其流程建立行为合同、反例与证据后再修改。
3. 先保证清晰和可维护，再考虑技巧性写法；重复出现三次以上的逻辑应抽取共享函数或服务，但禁止为“复用”制造错误抽象。
4. 模块边界以 `docs/platform/architecture.md` 为准：`auth`、`knowledge`、`ingestion`、`retrieval`、`chat`、`model`、`memory`、`billing_usage`、`site_config`、`admin`。模块间通过公开服务接口调用，禁止跨模块直接读写内部表。
5. 所有外部输入都视为不可信：HTTP body/query/params、上传文件、URL、环境变量、模型输出、队列消息和第三方响应必须校验或受控处理。
6. 代码变更必须同步更新对应规范、接口契约、数据字典、测试和任务队列状态；未验证的完成不写成完成。

### 2. 目录与文件组织（基线）

T01 初始化时按以下边界落地；后续如需调整，先更新本文档与 README：

```text
src/
├── app/                 # Next.js 路由、页面、Route Handlers、Server Actions（保持薄）
├── components/          # 跨页面复用的 UI 组件
├── modules/
│   ├── auth/
│   ├── knowledge/
│   ├── ingestion/
│   ├── retrieval/
│   ├── chat/
│   ├── model/
│   ├── memory/
│   ├── billing_usage/
│   ├── site_config/
│   └── admin/
├── lib/                 # 配置、数据库客户端、logger、通用错误、鉴权等横切能力
└── workers/             # BullMQ Worker 入口与任务处理器
tests/
├── unit/
├── integration/
├── e2e/
└── fixtures/
```

规则：

- 所有新建目录和文件使用 `lower_case_with_underscores`，只允许小写字母、数字、下划线；禁止中文、空格、括号、emoji。
- 框架强制语法例外：Next.js 保留文件名 `page.tsx`、`layout.tsx`、`route.ts`、`loading.tsx`、`error.tsx`、`not-found.tsx`、`global-error.tsx`、`template.tsx`、`default.tsx`；动态路由目录 `[id]`、`[...slug]` 与路由组 `(group)` 仅在框架要求时使用，不得在目录名中表达业务逻辑。
- `src/app` 只做路由、参数解析、调用模块服务和返回响应；禁止在页面组件中直接写 SQL、调用模型服务商或拼装敏感配置。
- 测试文件命名：单元测试 `*.test.ts`，接口/数据库集成测试 `*.integration.test.ts`，Playwright E2E `*.spec.ts`；测试名描述行为，不写任务编号。
- 一个文件只承担一个明确职责；超过约 300 行且包含多个职责时应拆分。

### 3. TypeScript 规则

- 启用 `strict`、`noUncheckedIndexedAccess`、`noImplicitOverride`；禁止为通过检查而整体降低严格度。
- 禁止无理由使用 `any`、`unknown` 滥用断言和 `@ts-ignore`。必须用 `unknown` 接收未知输入并用 Zod 收窄；确需 `@ts-expect-error` 时必须写明原因、边界和移除条件。
- 优先使用 `type`/`interface` 明确公共边界；导出的函数、组件 Props、复杂结构必须有 TSDoc/JSDoc。
- 使用 `import type` 引入仅类型依赖；避免循环依赖。
- 枚举值以共享常量或 Zod enum 定义，前后端一致；禁止在页面硬编码另一套字符串。
- 时间统一使用 UTC 存储与传输（`timestamptz`/ISO 8601），展示层按用户时区处理；禁止依赖服务器本地时区做业务判断。
- 金额、配额、Token 等计数使用整数或明确精度类型；禁止用浮点数累计需要精确比较的值。
- 可测试的纯逻辑（分块、融合排序、权限判断、配额、状态转换、加密、SSRF 地址校验）独立成纯函数或服务，禁止埋在组件/handler 内。

### 4. Next.js 与 React 规则

1. 默认使用 Server Components；只有需要浏览器状态、事件处理或浏览器 API 时，才在最小叶子组件顶部声明 `'use client'`。
2. 服务端专用模块使用 `server-only` 保护；任何密钥、数据库客户端、Node 专用依赖不得进入 Client Component bundle。
3. 数据获取优先在 Server Component、Route Handler 或 Server Action 完成；浏览器端通过同源 `/api/v1` 访问，禁止浏览器直连模型服务商、OSS 私有凭据或 SMTP。
4. 表单与交互必须处理加载、空、错误、成功、禁用和取消状态；危险操作（删除、清空、注销、导入覆盖）必须有二次确认与影响说明。
5. 禁止用 `useEffect` 承担本可在服务端完成的数据加载；Effect 必须清理订阅、计时器和中止请求。
6. 渲染必须可预测，避免在 render 中直接使用 `Date.now()`、`Math.random()` 等导致 hydration 不一致；必要时在服务端生成或使用稳定种子。
7. 路由与视觉遵循 `docs/ui/ui.md`：使用原型 design token，不新增自创视觉语法；响应式至少验证 1440×900 与 390×844。
8. 可访问性：交互控件使用语义元素或正确 ARIA，具备键盘操作、可见焦点、可读名称；触控目标不小于 40px。
9. 禁止 `dangerouslySetInnerHTML` 渲染用户内容；确需 Markdown/HTML 展示时使用白名单 sanitizer 并禁用内联事件和危险协议。
10. 浏览器只保存必要 UI 偏好和非敏感缓存；禁止用 `localStorage`/`IndexedDB` 保存知识库、资料、会话、记忆等业务数据。

### 5. 后端与 API 规则

Route Handler 顺序固定为：解析请求 → 身份认证 → 归属/角色校验 → Zod 校验 → 调用模块服务 → 映射结果或错误 → 记录日志。

- 请求/响应字段使用 snake_case，契约以 `docs/api/api_contract.yaml` 为准；禁止客户端传入 `user_id` 决定数据归属。
- 每个 SQL 查询、更新、删除必须显式带 `user_id = currentUser.id`（管理员专用且经审计的接口除外），不能先按对象 ID 查出再判断归属。
- 外部调用（模型、SMTP、OSS、URL 抓取）必须设置超时、取消信号、有限重试上限和失败降级；禁止无限重试或无取消的悬挂请求。
- 重试只用于幂等操作或带幂等键的操作；4xx 不自动重试；重试采用有限次数和指数退避，并记录尝试次数与最终结果。
- 多表写入使用事务；跨数据库与队列的流程使用“先提交业务记录，再入队 + 可恢复扫描/重试”，不得因入队失败返回假成功。
- 队列任务必须幂等：同一 `job_id` 重复投递不能产生重复分块、重复向量或重复扣费；必须支持取消、失败状态和错误信息持久化。
- 禁止吞掉异常；捕获后必须记录含 `request_id`/`job_id` 的结构化日志，返回稳定错误码与用户可读提示。
- 响应不得暴露堆栈、SQL、内部路径、密钥或第三方原始错误体；错误格式见 `docs/api/api.md`。

### 6. 数据访问与数据库规则

- 使用 Drizzle ORM 和版本化迁移；禁止在业务代码中直接拼接 SQL 字符串。确需原生 SQL 时必须参数化并说明原因。
- 查询只选择需要的列；列表接口必须分页（默认 20、最大 100）；禁止无界查询和典型 N+1。配置列表（模型服务商 ≤20、模型 ≤100、绑定）和受单用户配额硬上限约束的回收站概览（最多 2000 条、仅摘要字段）可在 OpenAPI 中声明为数组，但服务端必须强制上限，不得无界增长。
- 多表状态变更、配额扣减、删除级联必须在事务中完成，并处理并发冲突/唯一约束。
- 表、字段、约束、索引遵循 `docs/data/data.md` 卷一；迁移流程遵循同文件卷二。
- 不把密钥、验证码明文、Cookie 或完整隐私文本写入数据库明文列、日志或审计 metadata；模型 Key 只存 AES-256-GCM 密文。

### 7. 错误处理

- 统一使用 `AppError`（或等价类型化错误）携带 `code`、`message`、`status`、`details`、`cause`；业务层抛出类型化错误，API 层统一映射，禁止各页面自行发明错误字符串。
- 错误码只能来自 `docs/api/api.md`；新增错误码必须先更新错误目录与 OpenAPI，再写实现。
- 用户提示要可行动（说明发生了什么、能做什么），不泄露内部细节；日志保留原因和上下文，敏感字段脱敏。
- 预期业务失败（如无命中、验证码过期、配额不足）不能伪装成 500；内部错误不得伪装成 200。
- 取消请求要区分用户取消与系统失败，保留必要的 partial 内容并标记准确状态。

### 8. 日志与可观测性

- 使用 Pino 结构化日志，禁止在生产代码中使用 `console.log` 记录业务事件；脚本可用明确的标准输出。
- 日志字段、级别、脱敏与指标遵循 `docs/platform/architecture.md`。
- 每次请求/任务必须传递 `request_id`；Worker 任务记录 `job_id`，模型调用记录 provider/model 与 token/成本元数据。
- 不记录完整 API Key、Cookie、验证码、密码、用户完整问题/回答或资料正文；需要排障时使用脱敏摘要。

### 9. 格式化与静态检查

- 统一使用 2 空格缩进、LF 换行、UTF-8、语句末尾分号；已锁定 Prettier `3.10.3`（配置见 `.prettierrc.json`，命令 `npm run format` / `npm run format:check`），CI 执行格式检查。
- ESLint 使用 `10.17.0` + `eslint-config-next@16.5.3` flat config（`eslint.config.mjs`，命令 `npm run lint`，零 warning 门禁）与 TypeScript `tsc --noEmit`（`typescript@7.1.2`，命令 `npm run typecheck`）；禁止关闭规则来掩盖问题，确需豁免必须写原因并在注释中说明范围。
- 导入顺序：Node 内置 → 第三方 → 内部别名/相对路径；内部模块统一使用 `@/` 别名（T01 配置）。
- 禁止提交注释掉的代码、调试输出、未使用的变量/导入和临时 TODO；TODO 格式遵循 `AGENTS.md`。

### 10. 安全编码红线

- 禁止把任何真实密钥、密码、Cookie、验证码写入代码、测试 fixture、文档或日志。
- 所有管理员接口必须服务端校验 `role=admin`；隐藏按钮不是权限控制。
- 文件上传校验扩展名、服务端 MIME、魔数、大小、数量和文件名随机化；禁止信任客户端文件名。
- URL 抓取必须经过 SSRF 防护服务（协议、DNS 解析、IP 段、重定向逐跳复验、连接固定已校验 IP）。
- 对 Cookie 认证的写请求校验 Origin/CSRF；禁止用 GET 执行变更或删除。
- 前端不得暴露内部错误堆栈；生产 CSP、安全响应头和 HTTPS 配置不得弱化。

### 11. 评审检查清单

- [ ] 类型严格，无无理由 `any`、无静默吞错、无假成功。
- [ ] 所有查询带 `user_id` 隔离，管理员接口有服务端角色校验。
- [ ] 外部输入经 Zod 校验，错误码来自正式目录。
- [ ] 外部调用有超时、取消、有限重试；多表操作有事务/幂等。
- [ ] 队列任务幂等、可取消、状态持久化。
- [ ] 日志含 `request_id`，无密钥/验证码/完整隐私内容。
- [ ] 前端遵循原型 token 与状态要求，未绕过视觉验收。
- [ ] 注释自包含，不引用任务编号或变更历史。
- [ ] 相关测试、文档、契约、数据字典和任务队列已同步。
<!-- source: docs/engineering/engineering.md -->
## 2. Git 工作流与协作（原 git_workflow.md）


- 状态：生效
- 更新日期：2026-12-22
- 适用范围：所有人类成员与 AI 定时任务
- 关联文档：`README.md`、`AGENTS.md`、`docs/status/development_task_queue.md`、`docs/platform/delivery.md`

### 1. 原则

1. `develop` 是可集成的开发基线，`main` 是已批准发布的稳定基线。
2. 任何提交都必须可独立理解、可验证、可回滚；禁止把未验证或半成品伪装成完成。
3. Git 元数据（分支名、提交信息、PR 标题与正文）必须自描述，不依赖任务队列或聊天记录才能理解。
4. 共享历史只追加，不通过强推改写；禁止在受保护分支上 force push。
5. 密钥、Cookie、验证码、真实用户隐私数据和本地环境文件永不进入 Git。

### 2. 分支模型

| 分支 | 用途 | 来源 | 合并目标 | 规则 |
|---|---|---|---|---|
| `main` | 可发布版本 | — | — | 受保护；只接受 PR；禁止直接推送、强推、删除 |
| `develop` | 日常集成与 AI 推进基线 | `main` 初始化后持续演进 | `main`（发布 PR） | 受保护；禁强推、禁删除；允许直接推送；线性历史 |
| `feature/<slug>` | 新功能或较大改动 | `develop` | `develop` | 通过 PR 合并；不直接推送 `main` |
| `fix/<slug>` | 非紧急缺陷修复 | `develop` | `develop` | 通过 PR 合并 |
| `docs/<slug>` | 纯文档变更 | `develop` | `develop` | 可合并到常规提交，较大文档集用 PR |
| `test/<slug>` | 测试补齐或测试基础设施 | `develop` | `develop` | 通过 PR 合并 |
| `chore/<slug>` | 工程、依赖、脚本、配置模板 | `develop` | `develop` | 依赖变更须符合 `docs/engineering/engineering.md` |
| `hotfix/<slug>` | 生产紧急修复 | `main` | `main` 和 `develop` | 必须同时回合 `develop`，不得只修 `main` |

规则：

- 小型、低风险且范围单一的改动可直接提交到 `develop`；涉及多模块、迁移、认证、权限、支付/额度的改动由人类/多人协作时走分支 PR。
- AI 定时任务在单一执行者且无并行人类改动时，完成与 PR 同等的自检、定向测试和文档同步后，可直接提交并推送 `develop`；若改动触及 `main`、生产部署或存在并行人类改动，则必须停下并记录 `awaiting_human`。`main` 始终只接受 PR。
- 分支保持短生命周期；同一分支只解决一个主题，不顺手混入无关重构。
- 分支合并到 `develop` 后及时删除远端分支；本地未合并分支不得随意删除。

### 3. 分支命名

格式：`<type>/<slug>`。

- `type` 仅限 `feature`、`fix`、`docs`、`test`、`chore`、`hotfix`。
- `slug` 使用小写英文字母、数字和连字符，2–5 个英文词，例如 `auth-email-otp`、`kb-upload-dedupe`、`chat-sse-cancel`。
- 禁止中文、空格、下划线、括号、emoji、人名、日期和任务编号。
- 禁止使用 `feature/new`、`fix/bug`、`update` 等无法表达范围的名字。
- 禁止在分支名中写 `M0`–`M10`、`T00`–`T63`、对话 ID、定时任务 ID。

示例：

```text
feature/kb-hybrid-search
fix/chat-run-cancel
docs/ci-release-standard
chore/lock-dependency-versions
hotfix/email-otp-rate-limit
```

### 4. 提交信息

#### 4.1 格式

```text
<type>(<scope>): <subject>

<body>

<footer>
```

- `subject` 使用祈使句，描述“做了什么”，不超过 72 个字符，不以句号结尾。
- `body` 按需说明“为什么改、影响范围、验证方式”，每行不超过 72 个字符；无必要时省略。
- 破坏性变更在 `type(scope)` 后加 `!`，并在 footer 写 `BREAKING CHANGE: 具体影响与迁移方式`。
- 一个提交只表达一个逻辑改动；不得把功能、重构、格式化、依赖升级混在一个提交里。

#### 4.2 type

| type | 用途 |
|---|---|
| `feat` | 新增用户可见能力或对外接口行为 |
| `fix` | 修复缺陷或错误行为 |
| `refactor` | 不改变外部行为的结构重构 |
| `perf` | 性能优化 |
| `test` | 新增或修正测试，不改变生产行为 |
| `docs` | 仅文档或规范变更 |
| `chore` | 构建配置、脚本、依赖、工具链维护 |
| `build` | 构建系统或打包配置变更 |
| `ci` | CI/CD 配置变更 |
| `style` | 仅格式、空白、lint 自动修复，不改变逻辑 |
| `revert` | 回滚已有提交 |

#### 4.3 scope

使用稳定的模块或领域名，小写英文，例如：

`auth`、`account`、`settings`、`kb`、`documents`、`import`、`chunks`、`search`、`chat`、`models`、`memory`、`usage`、`trash`、`backup`、`site`、`admin`、`ui`、`db`、`config`、`infra`、`deps`、`docs`、`ci`。

跨模块改动选择最主要影响域，必要时在正文列出其余模块；不要创造一次性的 scope。

#### 4.4 示例

```text
feat(auth): add email otp verification
fix(chat): cancel upstream request when client disconnects
docs(api): add stable error code catalog
chore(deps): pin next to verified baseline
feat(db)!: replace vector column with halfvec index

BREAKING CHANGE: existing 4096-dimensional vector rows must be re-embedded into chunks.embedding with dimensions=2048.
```

#### 4.5 外部标识禁令

- `M0`–`M10`、`T00`–`T63`、对话 ID、定时任务 ID、工具运行 ID 不得出现在分支名、提交标题/正文、PR 标题/正文、代码注释、TODO 和测试名中。
- 提交信息不得只写“完成任务”“按计划修改”“fix bug”“update”等空泛内容。
- 追踪关系由 `docs/status/development_task_queue.md` 的执行记录主动记录提交 hash；Git 历史不反向依赖任务编号。
- 关联外部 Issue 时仅在 footer 写 `Refs: #123`；标题和正文仍须完整自述变更，不得让 Issue 编号代替描述。

### 5. 提交粒度与提交前检查

提交前必须满足：

1. 仅包含本次逻辑改动的文件；审阅 `git diff --staged`，排除临时文件、调试输出、生成产物和无关格式变化。
2. 不包含任何密钥、`.env.local`、Cookie、验证码、真实用户数据、`tmp/` 产物或未授权素材。
3. 运行与改动直接相关的定向检查：类型检查、lint、相关单元/接口测试；涉及 UI 时附截图 diff 证据；涉及迁移时附迁移验证记录。
4. 提交信息符合本节格式，且不引用外部任务标识。
5. 不绕过 hook（禁止 `--no-verify`）；如 hook 本身有误，先修复或记录并走人类确认，不得静默跳过。

本地不默认运行全量测试；全量测试由远程 CI 执行。提交前检查通过后，再推送 `develop` 触发 CI。

### 6. PR 与合并

PR 标题使用与提交相同的 `<type>(<scope>): <subject>` 格式，正文至少包含：

- 变更目标与范围；
- 关键实现或设计取舍（必要时链接 `docs/engineering/decisions.md` 中的决策记录）；
- 实际执行的验证命令与结果、证据路径；
- UI 改动附视觉验收结论（阈值、P0/P1 数量、截图路径）；
- 风险、回滚方式与未完成项；
- 关联 Issue 仅在需要时写 `Refs: #123`，不得只写任务编号。

合并规则：

- `develop` 保持线性历史；PR 采用 squash 或 rebase 后快进，禁止制造无意义 merge commit。
- `main` 只接受 `develop → main` 的发布 PR 或 `hotfix/* → main`；需要 CI 通过、保护规则满足、用户批准后由用户合并。
- 所有 review conversation 必须标记解决；不得用强制合并绕过失败检查。
- 当前只有单一 GitHub 账号时，不要求自审批准，但仍必须保留 PR、CI 和人工发布确认。

### 7. 发布、标签与热修复

- 版本遵循语义化版本 `vMAJOR.MINOR.PATCH`；公开上线版本为 `v1.0.0`，此前开发版本可使用 `v0.x.y`。
- 标签只打在通过发布门禁的 `main` 提交上，使用 annotated tag，并附发布摘要；仅在用户批准发布时创建。
- 发布 PR 必须包含：变更摘要、迁移说明、配置变更、验证结果、回滚步骤、已知限制。
- 热修复从 `main` 拉出 `hotfix/<slug>`，完成修复与验证后先 PR 合入 `main` 并打补丁标签，再回合 `develop`；回合不得丢失后续开发提交。
- 禁止在 tag 或发布后移动、覆盖已有 tag；错误发布通过新补丁版本修复，并保留事故记录。

### 8. AI 定时任务与冲突处理

1. 启动前执行 `git fetch origin develop`、`git checkout develop`、`git pull --ff-only`；工作区有未提交改动时先记录并保留，不覆盖。
2. 若本地分支与 `origin/develop` 分叉且存在未推送提交，先检查差异；只允许对未推送本地提交做 rebase 到 `origin/develop`，禁止 rebase 已推送提交。
3. 推送被拒绝时不得强推；重新 fetch 检查，必要时把本地改动重放到最新 `origin/develop` 后再提交。
4. 每个任务结束必须更新任务队列并提交推送 `develop`，执行记录写明实际提交 hash；无法推送时如实记录并标 `blocked`。
5. 同一任务连续两次因同一远程冲突失败，停止重试并记录冲突文件、commit 与所需人类操作。

### 9. 提交前检查清单

- [ ] 分支名符合 `<type>/<slug>`，未包含外部任务编号。
- [ ] 提交信息符合 Conventional Commits，自描述、单一逻辑改动。
- [ ] 未提交密钥、`.env.local`、临时文件、构建产物或真实用户数据。
- [ ] 已运行改动相关检查，失败项有解释与证据。
- [ ] PR 包含范围、验证、风险、回滚与必要决策记录。
- [ ] 不引用 `M0`–`M10`、`T00`–`T63`、对话或定时任务 ID；追踪由任务队列记录提交 hash。
<!-- source: docs/engineering/engineering.md -->
## 3. 依赖与许可证管理（原 dependency_and_license_policy.md）


- 状态：生效
- 更新日期：2026-12-22
- 适用：npm 依赖、运行时版本、基础设施版本、第三方服务 SDK 与许可证
- 关联文档：`README.md`（版本基线）、`docs/platform/architecture.md`、`docs/platform/delivery.md`

> 当前状态：2026-12-22 已安装锁定依赖并通过 `npm run license:report` 生成完整清单 `docs/reference/dependency_license_report.md`（653 个第三方条目，未批准许可证 0 个，已评审例外 7 个，复核记录见 ADR-0015）；机器可读结果在 `output/dependency_report/licenses.json`。本策略是工程门槛，不替代法律意见；公开上线前仍须由人类确认许可证声明、notice 保留与（如适用）LGPL 源码提供义务。

### 1. 版本策略

1. `package.json` 使用精确版本，禁止 `^`、`~`、`*`、`latest` 等浮动范围；`package-lock.json` 必须提交并使用 `npm ci` 安装。
2. 运行时与基础设施版本与 `README.md` 基线一致：Node.js 22.24.0、PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2、Nginx stable 1.30.9；生产、测试、开发保持同一锁定版本。
3. 版本基线变更必须同时更新：`README.md`、`docs/platform/architecture.md`、锁文件、部署镜像/配置、相关测试与核验日期记录。
4. 禁止在代码中通过“自动升级脚本”静默改版本；禁止依赖未提交的全局安装工具完成构建。

### 2. 新增依赖审批

新增一个依赖前，必须给出简短评估（可写入提交正文或 ADR，涉及架构/安全时写 ADR）：

- 是否可由现有依赖、Node 内置能力或少量自写代码完成；禁止为小功能引入重量级框架。
- 维护状态（最近发布、维护活跃度、issue/安全响应）、文档质量与 Node 22 兼容性。
- 运行时/构建体积影响、浏览器/服务端适用范围、是否需要原生编译或 postinstall 脚本。
- 安全风险：已知漏洞、维护者变更、包名仿冒/供应链风险；禁止使用来历不明的 git URL、tarball 或 CDN 脚本。
- 许可证是否在允许列表内；不满足时按第 4 节评审。
- 是否重复已有能力（如重复日期/校验/状态管理库）；禁止同类库无序叠加。
- 引入后是否更新 README/架构文档、许可证清单、测试与依赖锁文件。

审批建议：开发依赖与运行时依赖分开；`devDependencies` 不进入生产构建；新增依赖须在 CI 中完成安装、typecheck、lint、测试与构建。

### 3. 版本升级 SOP

触发时机：进入新里程碑、每月第一周、发布前、收到安全公告/漏洞情报、关键依赖停止维护。

步骤：

1. 阅读官方 release notes、迁移指南与安全说明，确认 Node/PostgreSQL/Next.js 等兼容性。
2. 检查依赖图与锁文件差异；评估破坏性变更、运行时行为、构建产物和许可证变化。
3. 在开发分支升级并锁定精确版本；同步更新 README 版本表、架构文档核验日期和许可证清单。
4. 运行类型检查、lint、改动相关测试；远程 CI 运行全量测试；涉及数据库/部署组件时在测试环境验证迁移/启动。
5. 记录升级日期、旧版本 → 新版本、来源、验证结果、回滚方式；提交信息使用 `chore(deps): ...` 或 `chore(infra): ...`。
6. 若新版本不兼容或有风险，保持已验证版本并记录阻塞原因与复审日期，禁止口头声称“已升级到最新”。

禁止：生产直接使用 `latest` 浮动标签；未核验版本写入“最新稳定”；在同一提交混入无关功能；跳过测试直接升级安全关键组件。

### 4. 许可证策略

本策略为工程门槛，不替代法律意见；发布公开网站前由人类确认许可证义务。

| 类型 | 处理 |
|---|---|
| MIT、ISC、BSD-2-Clause、BSD-3-Clause、Apache-2.0、0BSD、BlueOak-1.0.0、PSF-2.0、MIT-0、Zlib、CC0-1.0、CC-BY-3.0、CC-BY-4.0 | 默认允许；保留版权、许可证与 notice 声明，不删除 notice；CC-BY 内容保留署名 |
| MPL-2.0（仅未修改的构建/测试工具，如 lightningcss、axe-core） | 已评审例外（ADR-0015）：不修改库文件；保留许可证与源码链接；若修改或对外分发修改版本，须先重新评审 |
| LGPL-3.0-or-later（仅未修改的可选原生库，如 sharp/libvips） | 已评审例外（ADR-0015）：仅动态/按需使用，不静态链接、不修改；保留许可证、版权声明与源码获取方式；公开部署前由人类确认分发义务 |
| GPL-2.0/GPL-3.0、AGPL-3.0、SSPL、BUSL、未知/自定义限制许可证（且无可选宽松分支） | 禁止未经人类法律确认引入；涉及网络服务分发时必须特别评估 AGPL |
| 无 LICENSE 文件或来源不明的包 | 禁止引入 |

双许可证/组合表达式处理：`OR` 表达式选择允许列表内的宽松分支（如 `jszip` 选择 MIT、`json-schema` 选择 BSD-3-Clause、`pause-stream` 选择 MIT）；`AND` 表达式必须每个组成部分均允许或属于已评审例外。`Apache2` 仅在核对许可证原文后归一为 Apache-2.0，`BSD` 仅在核对原文确认无第三条款后归一为 BSD-2-Clause。项目自身 `ragbase-personal`（`UNLICENSED`）不计入第三方许可证失败项。

要求：

- T01 必须在安装依赖后生成并核对完整许可证清单，保存到 `output/dependency_report/`（或 CI artifact），至少包含包名、版本、许可证、直接/传递依赖、核对日期；核对方式由 T01 选定并锁定工具版本。当前选定 `license-checker-rseidelsohn@4.4.2`（5.x 要求 Node.js ≥24/npm ≥11，与本项目 Node.js 22.24.0/npm 10.9.9 不兼容），由 `npm run license:report` 生成 `docs/reference/dependency_license_report.md` 与 `output/dependency_report/licenses.json`，`npm run license:check` 作为门禁。
- 传递依赖同样适用；发现禁止许可证需评估替换或获得人类批准并记录 ADR（当前评审见 ADR-0015）。
- 资产（字体、图标、Logo、图片）同样需要授权依据；禁止使用未授权素材。

### 5. 安全漏洞与依赖审计

- CI 必须运行依赖安全审计（至少 `npm audit --omit=dev` 或等价锁定版本工具）并输出结果；同时运行密钥/敏感信息扫描。
- 处理时限（内部目标，触发安全公告时立即评估）：

| 严重级别 | 评估 | 修复/缓解目标 |
|---|---|---|
| critical | 24 小时内确认影响 | 72 小时内修复或缓解；无法修复则记录风险并由人类决定是否上线 |
| high | 3 个工作日内确认 | 7 天内修复或缓解 |
| moderate | 7 个工作日内确认 | 30 天内评估/修复 |
| low | 随常规升级处理 | 记录并跟踪 |

- 无法立即升级时必须记录：漏洞编号、受影响组件/路径、可利用性、临时缓解、负责人、到期日；禁止仅写“以后处理”。
- 禁止用 `npm audit fix --force` 盲目升级破坏锁定版本；升级遵循第 3 节 SOP。
- 禁止安装带可疑 postinstall 脚本、未知二进制或远程动态下载代码的包；发现异常立即移除并检查构建环境。

### 6. 依赖清单与可复现性

- 锁文件必须与 `package.json` 同步；CI 使用 `npm ci`，发现 lockfile 不一致直接失败。
- 每次发布在发布摘要中记录关键运行时/依赖版本与许可证报告位置；部署包包含锁文件和构建产物。
- 定期（至少每月第一周或发布前）执行 `npm outdated`/registry 核验并记录结论；不自动合并升级 PR，需人工/AI 按 SOP 验证后合并。
- 运行环境 Node/npm 版本记录在 README；升级 Node 主版本需单独决策和全量测试。

### 7. 检查清单

- [ ] `package.json` 无浮动版本，lockfile 已提交且 `npm ci` 可复现。
- [ ] 新增依赖有必要性、安全、兼容性与许可证评估记录。
- [ ] 许可证清单已生成并核对；无未批准的 copyleft/未知许可证。
- [ ] `npm audit` 与密钥扫描已运行；高危漏洞有修复或已登记风险。
- [ ] 升级已更新版本基线、架构文档、测试与回滚说明。
- [ ] 无未授权素材、CDN 脚本或来历不明二进制。
<!-- source: docs/engineering/engineering.md -->
## 4. 测试规范（原 testing_standards.md）


- 状态：生效
- 更新日期：2026-12-22
- 适用范围：单元测试、接口/集成测试、E2E、安全测试、视觉回归测试与测试证据
- 关联文档：`docs/platform/delivery.md`（验收场景与上线门禁）、`docs/ui/ui.md`（视觉阈值）、`docs/engineering/engineering.md`

### 1. 原则

1. 测试验证真实行为和失败路径，不用“能打开页面”“接口返回 200”代替功能验收。
2. 编写、补充、修复或运行单元测试/回归验证前，必须读取并执行 `doubao-coding-develop-unit-tests/SKILL.md` 及其按需参考（写测试前必须读 JS/TS 适配器）；Skill 流程不替代本规范、验收场景和本地定向/远程全量 CI 约束。
3. 每个 P0 能力至少覆盖成功、失败、边界和越权场景；每个修复必须补回归测试或说明无法自动化的原因与手工证据。
4. 测试应稳定、可重复、与执行顺序无关；禁止依赖生产数据、真实用户隐私或当前系统时间。
5. 本地只运行与改动直接相关的定向测试，不默认运行全量测试；全量测试在远程 GitHub CI 执行。
6. 测试通过必须有真实输出或证据；禁止删除断言、放宽阈值、改 mock 返回值或伪造报告来制造通过。

### 2. 测试分层与职责

| 层级 | 目录/命名 | 运行环境 | 覆盖重点 | 运行时机 |
|---|---|---|---|---|
| 静态检查 | `npm run typecheck`、`npm run lint`、格式检查 | 本地/CI | 类型、lint、格式、未使用代码 | 每次提交与 CI |
| 单元测试 | `tests/unit/*.test.ts` | Node，无外部网络 | 纯逻辑、状态转换、校验、加密、分块、检索融合、SSRF IP 判定、配额 | 改动相关本地；CI 全量 |
| 集成/接口测试 | `tests/integration/*.integration.test.ts` | 真实 PostgreSQL 19.0+pgvector 1.0.0、Redis 8.12.2、测试存储 | 路由、权限、事务、迁移、队列、SSE、文件导入 | 改动相关本地（若环境可用）；CI 全量 |
| E2E | `tests/e2e/*.spec.ts` | 构建后的应用 + 测试库/Redis + 测试存储/邮件 sink | 登录、建库、导入、问答、模型配置、回收站、备份、注销、Logo | UI/流程改动定向；发布前全量 |
| 组件 Showcase（L1） | `tests/component/*_showcase.test.tsx` | Vitest 5 浏览器模式 + Playwright Chromium（1200×900，仅云主机同机） | 组件多状态亮/暗像素锚点（按钮/图标按钮/输入框/列表项/卡片/弹窗外壳/表格行/提示条/页签/下拉菜单） | 组件/样式改动定向 `npm run test:component`；CI 不跨环境直比快照 |
| 视觉回归 | T17 基准脚本与 UI 验收脚本 | Playwright，固定视口与数据集 | 像素 diff、关键尺寸/位置、状态截图 | UI 改动定向；发布前全量 |
| 安全测试 | 自动化用例 + 手工检查 | 测试环境 | 越权、CSRF、XSS、SSRF、上传、限流、密钥泄漏 | 安全相关改动；上线前必须 |
| AI 评测 | 评测脚本 + 人工抽检 | 受控评测数据集/真实模型 | 引用准确、无命中拒答、命中率、有用性、延迟与成本 | 模型/检索/提示词改动及发布前 |

验收场景编号（如 AUTH、KB、DOC、RAG）与上线门槛以 `docs/platform/delivery.md` 为准，本文件规定如何实现与执行测试。

### 3. 测试命名与组织

- 测试名称描述行为与条件，例如 `rejects cross-user knowledge base access with not found`；禁止只写 `test 1`、`works` 或引用任务编号。
- 每个测试只验证一个清晰行为；使用 `describe` 按模块/行为分组；固定数据与断言明确。
- 单元测试优先测试导出的纯函数或服务方法；避免测试实现细节和私有变量。
- 集成测试文件负责启动/迁移/清理自己的测试数据，不依赖其他测试文件执行顺序。
- 不把密钥、真实邮箱、真实手机号或生产数据放入 fixture；使用合成邮箱/内容并清理。
- 测试目录：`tests/unit`、`tests/integration`、`tests/e2e`、`tests/component`、`tests/fixtures`；已有目录直接使用，不新建平行目录。`tests/component` 承载 L1 组件 Showcase（`vitest.browser.config.ts` 独立配置，快照在 `tests/component/__screenshots__/`，口径见 `docs/engineering/visual_testing_strategy.md` §6/§9）。

### 4. 单元测试规范

适用于：分块与清洗、检索分数融合、slug/参数校验、状态机转换、权限矩阵、配额计算、备份加解密、SSRF 协议/IP 判定、提示词拼装（纯数据部分）、错误映射。

要求：

- 纯函数必须覆盖正常、边界、空值、非法输入、极值和大文本；涉及浮点比较使用误差范围。
- 时间相关逻辑注入时钟或接收显式时间参数，禁止依赖当前时间造成偶发失败。
- 随机数/ID/加密测试使用可控随机源或验证性质（可解密、不同密文、错密码失败），禁止断言具体随机值。
- 不 mock 被测试函数本身；外部依赖仅在边界注入测试替身。
- 一个缺陷修复至少新增一个在修复前会失败、修复后通过的回归用例。

### 5. 集成与接口测试规范

1. 使用真实测试 PostgreSQL 19.0 + pgvector 1.0.0 和 Redis 8.12.2；禁止用内存数组或 SQLite 替代数据库行为、向量索引或事务测试。
2. 每次测试运行前执行版本化迁移；测试之间通过事务回滚或清理脚本隔离数据，禁止共享可变全局数据。
3. 接口测试必须验证：认证、归属隔离、请求校验、状态码、错误码、响应结构、`request_id`、幂等键、并发冲突和数据库持久化结果。
4. 跨用户越权至少覆盖：读取、更新、删除、批量操作、检索、SSE、导出/导入、模型绑定；预期为 404/403 且无副作用。
5. 外部服务（SMTP、模型 API、OSS、URL 目标站点）只能在 HTTP/适配器边界使用测试替身；替身必须模拟真实成功、超时、限流、5xx、非法响应和取消，禁止无条件返回成功。
6. 认证测试不得绕过真实邮箱验证码流程；测试环境通过受控 SMTP sink/测试邮件接收器取得验证码，验证码仍经真实哈希、过期、次数限制和会话创建流程。
7. 队列测试使用真实 BullMQ + Redis 或可验证的队列适配器，覆盖入队失败、重试上限、取消、重复投递幂等和失败状态持久化；不得只 mock `queue.add` 就宣称任务链路通过。
8. 文件导入测试使用 `tests/fixtures` 中的脱敏样例，覆盖支持格式、损坏文件、空文件、超大文件、重复文件、编码异常与解析失败。
9. SSE 测试必须覆盖事件顺序、无命中不调模型、主模型失败降级、客户端取消、错误事件、`[DONE]` 以及断线后的状态保存。
10. 模型/Embedding 真实联调用例单独标记并需要真实 Key；无 Key 时运行测试替身只能证明协议/管线，不得在报告中写成“真实模型通过”。

### 6. E2E 与视觉测试规范

- E2E 使用真实构建产物与测试数据库/Redis，不启动纯前端静态假后端；登录必须经过真实验证码流程（测试邮件 sink 提供验证码）。
- 每个 E2E 用例自己准备和清理测试用户/知识库，失败保留 trace、截图、视频（如启用）和网络日志；不得用截图覆盖真实失败。
- 视觉验收按 `docs/engineering/visual_testing_strategy.md` 与 `docs/ui/ui.md` 执行：**视觉回归基线只收当前实现**（原型只作设计与交互基线，照片基线整体出库）；采集在云主机固定 1440×900 与 390×844，以及 1280×800、760×900、360×800 加验；CI 只做同机 base-vs-head 差分，不跨环境直比入库基线。
- 差异阈值固定：桌面非 mask 差异 ≤1.0%，移动 ≤1.5%，关键容器尺寸/位置误差 ≤2px，P0/P1 清零；禁止为通过而修改阈值、扩大 mask 或更换基准状态。
- 遮罩区域必须有明确理由并登记（如动态时间、真实用户头像、流式光标），不得用 mask 遮盖布局差异。
- 页面必须覆盖加载、空态、错误、无命中、流式、弹窗、菜单、Toast、禁用、长文本和移动端溢出状态（按页面清单）。
- UI 自检失败时自动修正样式后重跑；同一处连续 3 轮仍不达标，保留证据并标 `blocked`，写明技术原因。

### 7. 测试数据与 fixture

- 全部测试数据为合成数据；禁止复制真实用户资料、邮箱、密钥或生产备份。
- 会话问答与流式响应测试（T14）：`tests/unit/chat_validation.test.ts` 覆盖会话/运行严格请求体、标题长度与默认标题、分页边界、省略/显式 `kb_ids` 与附件去重、未知字段/图片/超限反例，以及提示词系统规则隔离、不可信资料分隔、历史/附件预算截断与引用编号过滤；`tests/unit/chat_client.test.ts` 使用本地真实 HTTP SSE 服务作为上游边界，覆盖 `stream:true`/`stream_options.include_usage`、`teleai max_completion_tokens` 与其他 `max_tokens`、content/reasoning/usage 解析、401 非重试/429 可重试映射、首字超时与流中 AbortSignal 取消。`tests/integration/chat.integration.test.ts` 使用真实测试库（PostgreSQL 19 + pgvector，9/9 迁移）、真实 Redis 独立 DB（`/8`）、真实 SMTP sink、本地真实 HTTP Embedding server 与本地真实 HTTP OpenAI 兼容 SSE chat server（`tests/support/chat_server.ts`，仅在模型上游边界替代付费供应商；
另使用 `config/.env.local` 中已存在的真实 Key 完成 AMD/天翼真实流式协议脱敏探针，见 `output/t14_real_provider_stream_probe_final.log`、`output/t14_real_amd_stream_probe.log`、`output/t14_real_amd_stream_probe_after_wait.log`、`output/t14_real_provider_keys_probe.log`；服务级重试/降级主链路仍由集成测试替身验证，未将真实探针等同于服务级真实降级端到端），覆盖：会话认证/显式 Origin/严格校验/分页/重命名/软删除/跨用户 404 与无副作用；未选知识库 no_hit 不调用对话模型、固定拒答、completed/no_hit、仍写检索日志且零用量；附件跨用户 404、图片 400、未就绪 409、仅附件作用域检索、附件文本注入 `<attachment_material>`；RAG 正常流式 `meta→retrieval→delta*→done`、引用编号过滤与快照持久化、资料删除后动态 `document_deleted=true` 保留文本、历史轮次注入、系统提示不受恶意资料污染（直接断言 chat server 收到的请求体）；
并发活跃 run 409、活跃时删除/重试 409、取消中止上游并返回 `done(status=cancelled)` 后 `[DONE]` 且持久化已收文本；主模型 503 三次按 500ms/1500ms 重试耗尽后切换备用成功、`provider_fallback=true`、4 条 usage_events 与降级日志；流中输出后断流保存 `partial`、发送 `error(status=partial)`、不重试不降级；4xx 不重试不降级、失败 run 持久化、重试创建新 run 原 run 不变、跨用户重试 404、重试与创建 run 的幂等重放/冲突、未配置对话模型 503 且 run failed。全量 Vitest 交远程 CI；证据路径 `output/t14_unit.log`、`output/t14_integration.log`、`output/t14_regression_retrieval.log`、`output/t14_typecheck.log`、`output/t14_lint.log`、`output/t14_format_check.log`、`output/t14_config_check.log`、`output/t14_license_check.log`、`output/t14_build.log`、`output/t14_openapi_check.log`。
真实供应商补充探针（临时脚本已删除，不输出 Key/上游正文）：2026-12-22 访问两家 `/models` 均 HTTP 200；AMD 流式成功（首事件/首内容 9884ms、总 9987ms，usage `19/2/0`；冷却后复测 2766ms/3111ms，usage 相同；期间多次 HTTP 429 被客户端映射为可重试 `MODEL_UNAVAILABLE`）；天翼流式成功（首事件 400–454ms、首内容 788–1613ms、总 817–1643ms，reasoning 23–29 个分片、usage `19/112–138/107–133`）；两者均接受 `stream_options.include_usage=true`。
- fixture 放在 `tests/fixtures/`，文件名小写下划线，内容最小化、可读、可复现；二进制样例需说明来源与用途。
- 测试账号使用保留域名（如 `example.test`）并在测试结束清理；不向真实外部邮箱发送邮件。
- 测试环境变量从受控测试配置注入；禁止把真实 `.env.local` 内容写入测试快照或报告。

### 8. 本地定向测试与远程全量 CI

- 本地只跑改动相关测试，不跑全量（防止资源耗尽与拖慢时间盒）：

```bash
npx vitest run tests/unit/<file>.test.ts
npx vitest run tests/integration/<area>.integration.test.ts
npx playwright test tests/e2e/<spec>.spec.ts
npm run test:component
npm run test:component -- tests/component/<name>_showcase.test.tsx
npm run typecheck && npm run lint
```

- 组件 Showcase 仅在云主机同机运行与人工看图；人工确认视觉变化后才允许 `npm run test:component -- -u` 更新同机快照，禁止无条件盲更新；CI 既有 job 不跨环境直比这些快照（CI runner 无 CJK 字体）。

- 集成测试必须用独立测试库：`TEST_DATABASE_URL` 指向库名含 `test` 的 PostgreSQL 19 + pgvector 1.0.0；未设置必须显式失败，不得跳过计为通过；测试会清库，禁止指向开发/生产库。真实 Redis（独立 DB）、真实 SMTP sink 与本地 HTTP 上游服务（Embedding/Provider）是集成测试的既定边界，不用 mock 成功替代真实发送链路。
- 测试资产与覆盖（详细用例数、日志路径与任务编号见 `docs/status/development_task_queue.md`，不在此重复）：

| 资产 | 覆盖主题 |
|---|---|
| `tests/unit/*` | 校验/边界/归一化/严格字段拒绝、加密与签名、URL 与 SSRF 策略、分块与解析参数、错误映射 |
| `tests/integration/auth` | 验证码一次性与限流、Cookie 属性、会话续期、注销与停用、无用户枚举 |
| `tests/integration/{knowledge_base,documents,chunks_reindex}` | 知识库与资料 CRUD、配额、软删除级联与恢复、分块编辑与重建索引 |
| `tests/integration/{import_worker,url_import}` | 排队→解析→分块→嵌入全链路、重试退避、取消、SSRF 后再校验 |
| `tests/integration/{models,retrieval}` | 模型 CRUD 与绑定、密钥脱敏、混合检索排序/阈值/降级、检索日志 |
| `tests/integration/{trash,memory,account_data,backup}` | 回收站与彻底删除、记忆与用量、备份导出/导入重映射、账号注销 |
| `tests/e2e/full_flow.spec.ts` | 真实浏览器全流程（登录→建库→导入→检索→对话） |
| `scripts/capture_ui_baseline.ts` | 页面/状态截图与 computed token 采集（`npm run ui:baseline`，采集目标与张数按 `docs/engineering/visual_testing_strategy.md`，旧原型采集模式已废止） |

- 未联调的外部依赖（真实阿里云 OSS、真实模型仅在探针中验证）不得把本地适配器结果记为外部通过。
- 推送到 `develop`、PR 或发布前由 GitHub Actions 跑全量检查（`npm ci`、锁定版本服务、保存报告与失败日志）；CI 红不得把任务标 `done`，修复后重跑，与本次改动无关的失败需给出证据并单独登记。

### 9. 失败、flaky 与隔离

- 禁止通过增加重试次数掩盖不稳定测试；默认不重试。确需重试的 E2E 仅允许最多 1 次，并记录首次失败截图/trace 与根因。
- 失败测试不得删除、跳过或改断言；无法立即修复时用 `test.skip`/隔离仅限已登记且有负责人、到期日的临时状态，并保留原失败证据。
- 同一 flaky 测试连续两次失败必须停止自动重试，记录环境和复现步骤，修复根因后恢复。
- 测试超时必须有明确上限；异步用例不得使用无界 `waitForTimeout` 代替状态等待。

### 10. 覆盖率与报告

- 初期不以单一覆盖率百分比替代质量门禁；关键模块（认证/会话、权限隔离、配额、状态机、备份加解密、SSRF、检索融合、导入管线）必须有成功/失败/边界/越权用例。
- 若生成覆盖率报告，只统计 `src/` 业务代码，排除生成文件与测试代码；报告作为改进依据，不得为了百分比写无断言测试。
- 测试报告和截图保存到 `output/test_reports/` 或 `output/ui_acceptance/`（按验收类型）；任务队列记录实际命令、结果和证据路径。
- 报告必须如实列出未执行项、环境缺口和已知限制，不得只写“全部通过”。

### 11. 完成检查清单

- [ ] 改动相关单元测试已新增/更新并本地定向通过。
- [ ] 接口/数据库/队列改动有集成测试或明确未执行原因。
- [ ] 权限隔离、失败路径、边界、取消/重试有覆盖。
- [ ] UI 改动有截图 diff 证据且阈值达标；无阈值/mask 作弊。
- [ ] 未使用真实密钥/隐私数据；测试替身不伪造生产成功。
- [ ] 全量测试已由远程 CI 执行；T37 建立 CI 之前的脚手架/文档任务若尚不能跑全量，必须明确记录未跑项与后续补跑入口，不得标为“全量通过”。
- [ ] 失败与 flaky 有记录、负责人和修复计划。
