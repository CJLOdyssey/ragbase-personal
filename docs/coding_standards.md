# 编码规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-22
- 适用范围：TypeScript、Next.js App Router、React、Node.js、Drizzle/PostgreSQL、BullMQ Worker
- 关联文档：`AGENTS.md`、`docs/architecture_and_deployment.md`、`docs/api_design_and_error_catalog.md`、`docs/database_change_standards.md`、`docs/observability_and_logging_standard.md`、`docs/testing_standards.md`

## 1. 通用原则

1. 代码首先满足真实数据链路、权限隔离、错误处理和可验证性；禁止演示逻辑、假登录、假成功和静态占位冒充生产实现。
2. 开始实现前按 `AGENTS.md` 的「开发 Skill 按需启用」读取对应开发 Skill：后端改动读 `doubao-coding-develop-backend-features`，前端改动读 `doubao-coding-develop-frontend-features`，涉及单元测试/回归验证叠加 `doubao-coding-develop-unit-tests`；按其流程建立行为合同、反例与证据后再修改。
3. 先保证清晰和可维护，再考虑技巧性写法；重复出现三次以上的逻辑应抽取共享函数或服务，但禁止为“复用”制造错误抽象。
4. 模块边界以 `docs/architecture_and_deployment.md` 为准：`auth`、`knowledge`、`ingestion`、`retrieval`、`chat`、`model`、`memory`、`billing_usage`、`site_config`、`admin`。模块间通过公开服务接口调用，禁止跨模块直接读写内部表。
5. 所有外部输入都视为不可信：HTTP body/query/params、上传文件、URL、环境变量、模型输出、队列消息和第三方响应必须校验或受控处理。
6. 代码变更必须同步更新对应规范、接口契约、数据字典、测试和任务队列状态；未验证的完成不写成完成。

## 2. 目录与文件组织（基线）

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

## 3. TypeScript 规则

- 启用 `strict`、`noUncheckedIndexedAccess`、`noImplicitOverride`；禁止为通过检查而整体降低严格度。
- 禁止无理由使用 `any`、`unknown` 滥用断言和 `@ts-ignore`。必须用 `unknown` 接收未知输入并用 Zod 收窄；确需 `@ts-expect-error` 时必须写明原因、边界和移除条件。
- 优先使用 `type`/`interface` 明确公共边界；导出的函数、组件 Props、复杂结构必须有 TSDoc/JSDoc。
- 使用 `import type` 引入仅类型依赖；避免循环依赖。
- 枚举值以共享常量或 Zod enum 定义，前后端一致；禁止在页面硬编码另一套字符串。
- 时间统一使用 UTC 存储与传输（`timestamptz`/ISO 8601），展示层按用户时区处理；禁止依赖服务器本地时区做业务判断。
- 金额、配额、Token 等计数使用整数或明确精度类型；禁止用浮点数累计需要精确比较的值。
- 可测试的纯逻辑（分块、融合排序、权限判断、配额、状态转换、加密、SSRF 地址校验）独立成纯函数或服务，禁止埋在组件/handler 内。

## 4. Next.js 与 React 规则

1. 默认使用 Server Components；只有需要浏览器状态、事件处理或浏览器 API 时，才在最小叶子组件顶部声明 `'use client'`。
2. 服务端专用模块使用 `server-only` 保护；任何密钥、数据库客户端、Node 专用依赖不得进入 Client Component bundle。
3. 数据获取优先在 Server Component、Route Handler 或 Server Action 完成；浏览器端通过同源 `/api/v1` 访问，禁止浏览器直连模型服务商、OSS 私有凭据或 SMTP。
4. 表单与交互必须处理加载、空、错误、成功、禁用和取消状态；危险操作（删除、清空、注销、导入覆盖）必须有二次确认与影响说明。
5. 禁止用 `useEffect` 承担本可在服务端完成的数据加载；Effect 必须清理订阅、计时器和中止请求。
6. 渲染必须可预测，避免在 render 中直接使用 `Date.now()`、`Math.random()` 等导致 hydration 不一致；必要时在服务端生成或使用稳定种子。
7. 路由与视觉遵循 `docs/ui_fidelity_and_acceptance.md`：使用原型 design token，不新增自创视觉语法；响应式至少验证 1440×900 与 390×844。
8. 可访问性：交互控件使用语义元素或正确 ARIA，具备键盘操作、可见焦点、可读名称；触控目标不小于 40px。
9. 禁止 `dangerouslySetInnerHTML` 渲染用户内容；确需 Markdown/HTML 展示时使用白名单 sanitizer 并禁用内联事件和危险协议。
10. 浏览器只保存必要 UI 偏好和非敏感缓存；禁止用 `localStorage`/`IndexedDB` 保存知识库、资料、会话、记忆等业务数据。

## 5. 后端与 API 规则

Route Handler 顺序固定为：解析请求 → 身份认证 → 归属/角色校验 → Zod 校验 → 调用模块服务 → 映射结果或错误 → 记录日志。

- 请求/响应字段使用 snake_case，契约以 `docs/api_contract.yaml` 为准；禁止客户端传入 `user_id` 决定数据归属。
- 每个 SQL 查询、更新、删除必须显式带 `user_id = currentUser.id`（管理员专用且经审计的接口除外），不能先按对象 ID 查出再判断归属。
- 外部调用（模型、SMTP、OSS、URL 抓取）必须设置超时、取消信号、有限重试上限和失败降级；禁止无限重试或无取消的悬挂请求。
- 重试只用于幂等操作或带幂等键的操作；4xx 不自动重试；重试采用有限次数和指数退避，并记录尝试次数与最终结果。
- 多表写入使用事务；跨数据库与队列的流程使用“先提交业务记录，再入队 + 可恢复扫描/重试”，不得因入队失败返回假成功。
- 队列任务必须幂等：同一 `job_id` 重复投递不能产生重复分块、重复向量或重复扣费；必须支持取消、失败状态和错误信息持久化。
- 禁止吞掉异常；捕获后必须记录含 `request_id`/`job_id` 的结构化日志，返回稳定错误码与用户可读提示。
- 响应不得暴露堆栈、SQL、内部路径、密钥或第三方原始错误体；错误格式见 `docs/api_design_and_error_catalog.md`。

## 6. 数据访问与数据库规则

- 使用 Drizzle ORM 和版本化迁移；禁止在业务代码中直接拼接 SQL 字符串。确需原生 SQL 时必须参数化并说明原因。
- 查询只选择需要的列；列表接口必须分页（默认 20、最大 100）；禁止无界查询和典型 N+1。配置列表（模型服务商 ≤20、模型 ≤100、绑定）和受单用户配额硬上限约束的回收站概览（最多 2000 条、仅摘要字段）可在 OpenAPI 中声明为数组，但服务端必须强制上限，不得无界增长。
- 多表状态变更、配额扣减、删除级联必须在事务中完成，并处理并发冲突/唯一约束。
- 表、字段、约束、索引遵循 `docs/data_dictionary.md`；迁移流程遵循 `docs/database_change_standards.md`。
- 不把密钥、验证码明文、Cookie 或完整隐私文本写入数据库明文列、日志或审计 metadata；模型 Key 只存 AES-256-GCM 密文。

## 7. 错误处理

- 统一使用 `AppError`（或等价类型化错误）携带 `code`、`message`、`status`、`details`、`cause`；业务层抛出类型化错误，API 层统一映射，禁止各页面自行发明错误字符串。
- 错误码只能来自 `docs/api_design_and_error_catalog.md`；新增错误码必须先更新错误目录与 OpenAPI，再写实现。
- 用户提示要可行动（说明发生了什么、能做什么），不泄露内部细节；日志保留原因和上下文，敏感字段脱敏。
- 预期业务失败（如无命中、验证码过期、配额不足）不能伪装成 500；内部错误不得伪装成 200。
- 取消请求要区分用户取消与系统失败，保留必要的 partial 内容并标记准确状态。

## 8. 日志与可观测性

- 使用 Pino 结构化日志，禁止在生产代码中使用 `console.log` 记录业务事件；脚本可用明确的标准输出。
- 日志字段、级别、脱敏与指标遵循 `docs/observability_and_logging_standard.md`。
- 每次请求/任务必须传递 `request_id`；Worker 任务记录 `job_id`，模型调用记录 provider/model 与 token/成本元数据。
- 不记录完整 API Key、Cookie、验证码、密码、用户完整问题/回答或资料正文；需要排障时使用脱敏摘要。

## 9. 格式化与静态检查

- 统一使用 2 空格缩进、LF 换行、UTF-8、语句末尾分号；已锁定 Prettier `3.10.3`（配置见 `.prettierrc.json`，命令 `npm run format` / `npm run format:check`），CI 执行格式检查。
- ESLint 使用 `10.17.0` + `eslint-config-next@16.5.3` flat config（`eslint.config.mjs`，命令 `npm run lint`，零 warning 门禁）与 TypeScript `tsc --noEmit`（`typescript@7.1.2`，命令 `npm run typecheck`）；禁止关闭规则来掩盖问题，确需豁免必须写原因并在注释中说明范围。
- 导入顺序：Node 内置 → 第三方 → 内部别名/相对路径；内部模块统一使用 `@/` 别名（T01 配置）。
- 禁止提交注释掉的代码、调试输出、未使用的变量/导入和临时 TODO；TODO 格式遵循 `AGENTS.md`。

## 10. 安全编码红线

- 禁止把任何真实密钥、密码、Cookie、验证码写入代码、测试 fixture、文档或日志。
- 所有管理员接口必须服务端校验 `role=admin`；隐藏按钮不是权限控制。
- 文件上传校验扩展名、服务端 MIME、魔数、大小、数量和文件名随机化；禁止信任客户端文件名。
- URL 抓取必须经过 SSRF 防护服务（协议、DNS 解析、IP 段、重定向逐跳复验、连接固定已校验 IP）。
- 对 Cookie 认证的写请求校验 Origin/CSRF；禁止用 GET 执行变更或删除。
- 前端不得暴露内部错误堆栈；生产 CSP、安全响应头和 HTTPS 配置不得弱化。

## 11. 评审检查清单

- [ ] 类型严格，无无理由 `any`、无静默吞错、无假成功。
- [ ] 所有查询带 `user_id` 隔离，管理员接口有服务端角色校验。
- [ ] 外部输入经 Zod 校验，错误码来自正式目录。
- [ ] 外部调用有超时、取消、有限重试；多表操作有事务/幂等。
- [ ] 队列任务幂等、可取消、状态持久化。
- [ ] 日志含 `request_id`，无密钥/验证码/完整隐私内容。
- [ ] 前端遵循原型 token 与状态要求，未绕过视觉验收。
- [ ] 注释自包含，不引用任务编号或变更历史。
- [ ] 相关测试、文档、契约、数据字典和任务队列已同步。