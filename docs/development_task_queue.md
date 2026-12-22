# RagBase 个人版定时开发任务队列

- 版本：v1.0
- 基线日期：2026-12-22
- 用途：供 1.5 小时定时任务领取、执行、验收和回写进度
- 性质：执行队列与运维记录，不计入正式开发规范（正式规范清单见 `README.md` 文档索引）；需求、接口、数据、验收冲突时以正式规范为准
- 项目目录：`/home/user/Doubao/chats/38461353245764866`

## 1. 定时规则

- 时区：Asia/Shanghai
- 频率：每 1.5 小时一次，每天 16 次，锚点 00:00
- 触发时间：00:00、01:30、03:00、04:30、06:00、07:30、09:00、10:30、12:00、13:30、15:00、16:30、18:00、19:30、21:00、22:30
- 单次执行上限 75 分钟；超时保存进度、释放锁、标 `in_progress`，不虚报完成
- 每次最多认领 1 个主任务；剩余时间只补测试、证据和记录，不开始第二个主任务

RRULE：

```text
DTSTART:20261222T133000
RRULE:FREQ=DAILY;BYHOUR=0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23;BYMINUTE=0,30;BYSETPOS=1,4,7,10,13,16,19,22,25,28,31,34,37,40,43,46
```

## 2. 状态与人类操作口径

任务状态：`pending`、`in_progress`、`awaiting_human`、`blocked`、`done`。

- `done`：本任务全部验收项有证据通过；UI 任务以 AI 自检截图 diff 达到阈值、P0/P1 清零且保存记录为准，不再等待用户逐页确认
- `awaiting_human`：只用于真实凭据联调、真实品牌/法务/备案材料等必须人类提供的内容；UI 页面不因等待用户确认进入此状态
- `blocked`：缺少外部资源、权限、密钥、法务/备案结论或 UI 连续多轮仍无法收敛；必须写清缺口与所需动作
- 依赖满足：数据/接口/逻辑依赖必须 `done`；UI 页面自检达标即可 `done`

人类操作口径：

- `无`：AI 可独立完成并标记 `done`
- `条件`：缺少指定资源时转 `blocked` 或 `awaiting_human`，写清具体动作；不阻塞其他任务
- `必须`：完成后必须由人类执行指定动作，未完成不得进入 `done` 或上线门禁

统一约束：禁止把真实密钥、Cookie、验证码写入任务队列、日志、仓库或聊天；真实值只放 `config/.env.local`（权限 600）或服务器环境变量。实际 API Key 曾在历史对话出现，上线前必须轮换。

## 3. 每次触发固定协议

1. 读取 `AGENTS.md`、`README.md`、本队列，以及 README 文档索引中与当前任务相关的全部规范；至少覆盖适用的 Git、编码、API 与错误码、配置与密钥、测试、数据库变更、CI/发布、可观测性、文档与决策、依赖许可证规范，以及原型/UI/验收规范。
2. 同步项目进度：若项目目录不存在，从 `https://github.com/CJLOdyssey/ragbase-personal.git` 克隆并切到 `develop`；目录存在时执行 `git fetch origin develop`、`git checkout develop`、`git pull --ff-only`，再读取本队列的任务状态、末尾执行记录和最近提交。若本地有未提交改动，先记录并保留，不覆盖；若与 `origin/develop` 不一致，以 `origin/develop` 为最新进度基线并说明差异。
3. 检查 `tmp/cron_task.lock`：存在且未超过 80 分钟则跳过；不存在或已过期则写入任务 ID、开始时间和进程信息。结束时必须释放。
4. 记录开始前状态：项目目录、当前分支（默认 `develop`）、已有修改和远程分支；不得覆盖或撤销非本轮改动。日常任务按 `docs/git_workflow.md` 提交并推送 `develop`（AI 单一执行者可直接推送；存在并行人类改动或必须 PR 时开分支 PR 并记录 `awaiting_human`），禁止直接推送 `main`；里程碑完成后通过 `develop → main` PR 合并。
5. 选任务：优先续做 `in_progress`；否则按编号选第一个依赖满足且未阻塞的 `pending`。若全部阻塞，更新阻塞清单并结束。
6. 按 `AGENTS.md` 的「开发 Skill 按需启用」判断并读取本任务命中的 Skill 及其 references，再开始实现或修改测试：服务端/API/数据库/队列/存储/模型网关/部署脚本 → `doubao-coding-develop-backend-features/SKILL.md`；页面/组件/交互/样式/响应式/前端数据/视觉基线 → `doubao-coding-develop-frontend-features/SKILL.md`；编写/修改/修复/运行单元测试或回归验证 → `doubao-coding-develop-unit-tests/SKILL.md`（写测试前必须读 JS/TS 适配器）。全栈任务叠加前后端 Skill；涉及测试再加单元测试 Skill；纯文档或仅核对不强制加载。禁止凭记忆跳过命中的 Skill。
7. 新里程碑首次运行或距上次版本核验超过 7 天时，按 `README.md` 的版本规则复查 npm/官方发布页；只记录核对结果，不擅自升级已验证版本。
8. 按本任务的“交付”和“验收标准”实施；禁止跳过真实数据链路、用 mock 成功状态、假登录或静态占位代替可运行行为。
9. 本地只跑该改动直接相关的定向测试，不跑全量（全量放远程 CI）；失败保留日志、截图和错误原因。
10. UI 任务以 `docs/prototype/ragbase_personal.html` 为高保真基线，AI 自己采集正式版 1440×900、390×844 截图并与基准做 diff、结构/样式/交互检查；不达标就自动修改样式/布局后重跑，直到差异阈值达标且 P0/P1 清零，再保存证据并标 `done`。同一处连续 3 轮仍不达标时保留证据、标 `blocked` 写明技术原因，不把未达标写成通过；不要求用户逐页确认。
11. 结束后回写本文件：状态、完成时间、改动摘要、实际命令与结果、证据路径、阻塞/人类操作、下一步，并提交推送 `develop`；只写实际执行和观察到的结果。进度以本文件任务状态和 `origin/develop` 提交历史为准。
12. 若任务被外部依赖阻塞：标 `blocked`，写清“缺少什么 + 人类怎么做 + 解除后可继续的入口”，然后选择下一个未阻塞任务；不得反复重试同一阻塞。

## 4. 任务总览

| 里程碑 | 任务范围 | 目标门禁 |
|---|---|---|
| M0 工程与基础设施 | T00–T03 | 环境、脚手架、数据库迁移、认证后端可测 |
| M1 知识库与导入后端 | T04–T12 | 站点配置、知识库、上传、模型服务、解析 Worker、重建、URL、回收站 |
| M2 检索问答与数据后端 | T13–T16 | 混合检索、SSE 问答、记忆/反馈/用量、备份/注销 |
| M3 前端还原 | T17–T33 | 逐页像素级还原、AI 自检截图 diff 并自动修正、响应式与状态收口 |
| M4 验证与上线 | T34–T38 | 安全回归、E2E、AI 评测、CI/部署脚本、上线总验收 |

## 5. 任务清单

### M0 工程与基础设施

| ID | 任务/交付 | 验收标准 | 人类操作 | 依赖 | 状态 |
|---|---|---|---|---|---|
| T00 | 环境与依赖就绪：核对 Node/npm/git，确认 PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2、Playwright 浏览器；初始化本地 Git（如缺失） | 版本输出与基线一致；`SELECT version()` 为 PostgreSQL 19.x，`vector` 扩展为 1.0.0，Redis `INFO server` 为 8.12.x，Playwright 为 1.66.1；缺失时给出准确缺口与安装/连接方案；不写入任何密钥；远程仓库为 `CJLOdyssey/ragbase-personal`（public） | 条件：无 root/无法安装或需外部测试库时，人类安装或提供测试连接串；仓库已创建，仅需后续确认 CI secrets | 无 | done |
| T01 | Next.js 工程脚手架与质量门禁：按编码/配置/测试规范落地精确依赖、TS strict、ESLint、格式化工具、Tailwind 4 token 基础、Vitest、Playwright、Zod 环境校验、Pino、license 核对、脚本、目录结构、`/api/v1/health` | `package.json` 为精确版本并生成 lockfile；`npm run typecheck`、`lint`、`format:check`、`config:check`、`test:unit`、`build` 通过；health 接口 200；目录、框架例外、命名与注释符合 AGENTS/coding_standards；依赖许可证清单已生成且无未批准许可证；无 `^`/`~` 浮动版本、无真实密钥 | 无 | T00 | done |
| T02 | 数据库 schema 与迁移：按数据字典与数据库变更规范建 P0 表、约束、索引；`chunks.embedding halfvec(2048)` + HNSW `halfvec_cosine_ops`；Drizzle 迁移链 | 在全新 PostgreSQL 19.0 + pgvector 1.0.0 上迁移成功；表/字段/索引与数据字典一致；`halfvec` 与 HNSW 索引存在且可写入/查询 2048 维向量；`npm run db:migrate` 可重复执行；迁移符合 database_change_standards 并有回滚/前滚说明 | 条件：缺少 T00 数据库时阻塞；提供测试库连接或授权安装 | T00,T01 | done |
| T03 | 认证后端：Better Auth emailOTP + 会话；阿里云 SMTP 适配；发送/校验/退出/退出全部/me；Redis 限流；错误映射 | AUTH-01 至 AUTH-07 通过（测试传输验证验证码哈希、一次性、5 次尝试、10 分钟过期、60 秒/每小时/IP 限流、Cookie 属性、30 天会话/滑动续期、无用户枚举）；验证码按用途独立存储与校验；日志不含验证码/密钥；生产 SMTP 缺配置时明确失败，不伪造发送 | 条件：真实阿里云 SMTP 联调需提供 host/port/user/password/from 到 `config/.env.local` 并配置 SPF/DKIM/DMARC；未提供则 `awaiting_human` | T02 | done |

### M1 知识库与导入后端

| ID | 任务/交付 | 验收标准 | 人类操作 | 依赖 | 状态 |
|---|---|---|---|---|---|
| T04 | 站点配置与管理员能力：GET `/site-config`、PATCH `/admin/site-config`、Logo 上传；默认 Logo/Favicon；URL/公告校验；审计日志；管理员停用/恢复账号的受控脚本 | SITE-01 至 SITE-04、AUTH-10 通过；普通用户或已移出 `ADMIN_EMAILS` 的用户改配置 403；登录同步 `role` 且管理接口双重校验 `ADMIN_EMAILS`；停用撤销全部会话并审计，恢复后可登录；`javascript:`/`data:`、超尺寸/含脚本 SVG 被拒；Logo 仅允许 PNG/JPG/WebP/SVG 且 ≤2MB、位图 32–2000px，SVG 消毒；公告 ≤500 纯文本并正确展示/关闭；更新后公开接口 60 秒内生效；审计记录完整 | 条件：正式品牌名、Logo、备案号、协议链接上线前提供；开发用默认占位 | T03 | done |
| T05 | 知识库、文件夹与用户隔离：列表/创建/详情/编辑/删除/恢复；collections CRUD；分页与重名规则 | KB-01 至 KB-04 通过；同用户名称大小写不敏感唯一；跨用户访问统一 404；删除级联软删除；恢复后资料/分块可访问；接口测试覆盖成功/失败/边界 | 无 | T03 | done |
| T06 | 上传、去重与存储适配：本地测试适配器 + 阿里云 OSS 适配器；`duplicate_policy`；配额；`/documents` 列表/批量/编辑；导入任务创建 | 支持格式/大小/数量校验；同一文件重复按 reject(409 列表)/skip/overwrite/keep 执行；配额返回明确错误；上传写入私有存储并创建 `documents`+`import_jobs`；跨用户隔离；DOC-02、DOC-04 通过；无假成功 | 条件：生产/测试 OSS 需提供 Bucket 与 RAM 配置；缺失时只用本地适配器测试，不标真实 OSS 通过（本轮已按此执行） | T05,T02 | done |
| T07 | 文档解析与分块库：TXT/MD/CSV/JSON/HTML/PDF/DOCX/PPTX/XLSX 解析、清洗、分块 | 各格式 fixture 解析成功；乱码/损坏文件返回可识别错误；分块默认 1000 字符、重叠 64 字符，`chunk_index` 稳定；单元测试覆盖各解析器、空文件、超长文本、格式异常 | 无 | T01 | done |
| T08 | 模型服务、密钥加密与绑定：服务商/模型 CRUD、连接测试、默认/备用绑定、首次登录环境预设初始化；AES-256-GCM 加密；脱敏返回 | MODEL-01 至 MODEL-04 通过；首次登录且无配置时按环境预设初始化默认服务商/模型/绑定且不覆盖已有配置；缺预设不创建假模型；密钥只存密文，接口/日志只显示尾号；被绑定或知识库引用的模型/服务不可删除（409 `MODEL_IN_USE`）；测试连接暴露延迟/错误摘要但不泄露 Key；绑定变更对新请求生效；未配置模型不返回假回答 | 条件：真实联调需 AMD/天翼 Key 与 32 字节 base64 `APP_ENCRYPTION_KEY` 写入 env（已提供并完成脱敏真实探针）；未配置/缺 Key 时不得伪造 | T03,T02 | done |
| T09 | 导入 Worker：BullMQ 队列、状态机、进度/阶段、重试/取消、Embedding 调用、写 chunks | DOC-01、DOC-03 通过；`queued→running→succeeded/failed/cancelled`；首次之外最多自动重试 2 次（总尝试 ≤3，`retry_count` 0–2），手动重试重置计数；失败保留原文件与错误原因；取消只允许 index 提交前且不得留下可检索半成品；Embedding 请求显式 `dimensions=2048`，通过 ModelGateway，Worker 不直接读密钥明文 | 条件：真实 Embedding 联调需 AMD Key；缺失时用测试适配器验证管线，不标真实向量化通过 | T06,T07,T08 | done |
| T10 | 分块编辑、stale 与重建索引：分块列表/编辑、文档重建、原子切换 | DOC-05、DOC-05A、DOC-06 通过；保存编辑后 `index_status=stale`，重建完成前关键词与向量检索均不返回该分块；重算指纹与向量后原子切回 `indexed` 并返回新内容；文档重建期间旧分块 stale 且不检索，成功替换，失败/取消恢复原分块状态；跨用户隔离 | 无（真实 Embedding 依赖 T08 Key） | T09 | done |
| T11 | URL 导入与 SSRF 防护：服务端抓取、DNS/IP 校验、重定向复验、连接固定已校验 IP、超时/大小/类型限制、HTML 抽取 | 禁止私网/回环/链路本地/云元数据 IP 与危险协议；每次重定向重新校验；DNS rebinding 防护测试通过；超时、反爬、登录墙、非 HTML 失败有明确提示；不写成浏览器跨域；成功创建任务并解析 | 无 | T09 | done |
| T12 | 回收站与清理任务：`/trash` 列表/恢复/彻底删除/清空；30 天到期清理；OSS/分块/向量异步清理；计数 | KB-03、DATA-04 通过；回收站只含本人顶层条目；计数含顶层知识库/资料/会话/记忆，不含级联资料和分块；恢复后索引必要时重建；彻底删除返回 202/清空接口存在，知识库经历 `deleting` 后物理删除，删除后不可恢复；定时清理任务可重复执行 | 无（生产 OSS 清理需 T06 配置） | T05,T06,T10 | done |

### M2 检索问答与数据后端

| ID | 任务/交付 | 验收标准 | 人类操作 | 依赖 | 状态 |
|---|---|---|---|---|---|
| T13 | 混合检索与检索日志：关键词 + pgvector cosine、分数融合、阈值/TopK、过滤、`/knowledge-bases/{id}/search`、`/retrieval-logs` | 默认 TopK=5、阈值 0.35 可配置；只检索本人、未删除、启用且 `index_status=indexed` 的分块；无命中返回 `no_hit` 且不调模型；检索日志只对本人可见；排序与融合单元/集成测试通过；RAG-02/03/04/08 的逻辑通过 | 无 | T10 | pending |
| T14 | 会话与 SSE 流式问答：会话 CRUD、runs 状态机、检索、提示词组装、AMD 主流式/天翼降级、SSE 事件、引用快照、取消/重试 | RAG-01/05/06/07/09/10/11/12 通过；事件包含 `meta/retrieval/delta/done`；总预算 120 秒，主模型重试耗尽后超时/5xx/限流才降级并标 `provider_fallback`；取消为 `cancelled`，无输出失败为 `failed`、已输出失败为 `partial`，重试创建新 run；引用可回溯且资料删除后保留快照；未选知识库/附件或无命中不调模型；附件仅允许本人已索引文本资料；提示词注入不改变系统约束 | 条件：真实 AMD/天翼联调需 Key；未提供时用可控流式测试替身验证协议，不标真实模型通过 | T13,T08 | pending |
| T15 | 长期记忆、反馈、用量、通用设置：记忆 CRUD/总开关/最近 20 条注入、反馈 note、`/usage/summary`、`/settings/general` | 记忆上限/长度/隔离/软删除/最近 20 条顺序正确；关闭总开关不注入；反馈用户只能改自己的 `note`；用量与检索日志仅本人；设置默认值 `theme=light`、`font_size=14`、`send_mode=enter`、`accent=blue`、`reduce_motion=false`；保存失败保留原值 | 无 | T14 | pending |
| T16 | 备份导出/导入与账号注销：`/backups`、异步备份、JSON/加密备份（PBKDF2 600k + AES-256-GCM）、覆盖导入回滚、`/account/delete` | DATA-01 至 DATA-06、AUTH-08、AUTH-09 通过；标准备份不含 API Key/模型配置/向量/Cookie/SMTP 配置；密码 <8 位拒绝；错密码失败且不破坏现有数据；`overwrite=true` 必填且失败整体回滚；导入后分块 stale 并提示/排队重建；注销立即生效、全部会话失效、邮箱匿名化释放、异步清理任务创建；确认文案明确“不可恢复” | 无 | T05,T12,T15 | pending |

### M3 前端还原

统一验收：按 `docs/ui_fidelity_and_acceptance.md`，1440×900 与 390×844 截图 diff，非 mask 差异 ≤1.0%（桌面）/≤1.5%（移动）；关键容器尺寸/位置误差 ≤2px；颜色/字体/字号/字重/行高/圆角一致；P0/P1=0；保存基准、正式、diff 图和记录；AI 自检达标后即可 `done`，无需用户逐页确认。

| ID | 任务/交付 | 验收标准 | 人类操作 | 依赖 | 状态 |
|---|---|---|---|---|---|
| T17 | 原型基准采集：Playwright 加载 `docs/prototype/ragbase_personal.html`，采集全部路由/状态、1440/390/1280/760/360 视口，锁定两套数据集与 design token | 脚本可重复运行；基准图保存 `output/ui_acceptance/baseline/`；路由/主题/状态清单完整；token 取自最终渲染；不改原型；无遗漏页面 | 可选：查看基准是否完整；不阻塞后续实现 | T00 | pending |
| T18 | 全局壳与通用组件：侧栏 260px、顶栏、路由与兼容别名、主题/浅色 scope、认证守卫、API 客户端、Toast/Modal/Confirm/Dropdown/分页/Tabs/错误边界 | 壳层 1440/390 截图 diff 达标；路由跳转与兼容别名正确；未登录跳登录；弹窗遮罩/ESC/焦点/关闭正确；不加自创视觉；不覆盖原型 token；交互状态测试通过 | 无；AI 自检截图 diff 并自动修正，达标即 done | T17,T03,T04 | pending |
| T19 | 登录/注册 UI-14（原型已有弹窗的交互改造）：邮箱输入、验证码、倒计时、协议确认、错误/账号停用/SMTP 失败 | 保留原型登录弹窗布局骨架与 token，替换为真实邮箱验证码交互，不重复计为新增 P0 页面；真实认证 API 接入；错误/倒计时/锁定/停用状态齐全；1440/390 无溢出；截图和 diff 保存；E2E 登录通过 | 无（AI 自检截图 diff 并自动修正）；真实邮件联调为条件项：需 T03 的 SMTP 凭据 | T18,T03 | pending |
| T20 | 首页/新对话 UI-01：知识库选择、输入区、附件、欢迎区与空/未配置模型/生成/无命中/错误状态 | 与基准 1440/390 逐项一致；接入真实知识库与模型绑定状态；空态/错误/生成状态不伪造；无命中提示与原型一致；P0/P1=0 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T13,T08 | pending |
| T21 | 对话页 UI-02：消息流、引用卡片、反馈、输入区、流式/停止/失败/空会话 | 接入 SSE 与取消；引用展开/跳转；流式不破坏布局；长文本/多引用/失败状态正确；1440/390 diff 达标；截图与记录齐全 | 无；AI 自检截图 diff 并自动修正，达标即 done | T20,T14 | pending |
| T22 | 知识库列表 UI-03：搜索、新建、批量操作、空态/无结果/加载/错误 | 创建/编辑/删除/恢复流程可用；空态与搜索无结果区分；批量选择/确认框正确；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T05 | pending |
| T23 | 知识库详情 UI-04：头部信息、资料列表、文件夹/标签、检索测试、空库/导入中/失败 | 资料筛选/搜索/检索测试接入真实 API；导入中与失败状态真实反映任务；无库/空库不崩溃；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T22,T13,T09 | pending |
| T24 | 导入向导 UI-05：来源选择、上传区、参数、预览、确认、上传中/校验失败/重复/成功 | 本地文件/URL/自定义文本三步可用；重复文件按策略提示并重试；上传进度/失败原因真实；无假成功；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T23,T06,T07,T09,T11 | pending |
| T25 | 全局资料列表 UI-06：跨库筛选、列表、批量操作、空态/无结果 | 分页/筛选/批量删除等接入真实 API；跨用户不可见；空态/筛选无结果正确；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T06 | pending |
| T26 | 资料详情与重建 UI-07/UI-07A：分块列表、编辑、stale/重建中、重建索引页与失败状态 | 编辑后显示 stale 且不参与检索；重建状态/进度真实；完成后显示新内容；解析中/失败/只读正确；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T25,T10,T09 | pending |
| T27 | 模型服务 UI-08：主从结构、服务商/模型列表、添加/编辑、默认绑定、测试连接、密钥脱敏、未配置/测试中/失败状态 | 与 Cherry Studio 式主从结构和原型一致；最多展示 5 个供应商+更多卡片/入口按已确认决策；Key 只显示尾号；测试连接态真实；删除被绑定服务有阻止；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T08 | pending |
| T28 | 用量统计 UI-08A：统计卡片、筛选窗口、明细、空/加载/错误 | 数据来自 `/usage/summary`；切换窗口正确；无用量与加载失败可区分；不显示他人数据；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T15 | pending |
| T29 | 通用设置 UI-09 + 关于 UI-12：偏好表单、主题切换、保存失败、版本/合规信息 | 默认值与业务规则一致；保存失败不伪报成功；主题切换不破坏各页 scope；关于页版本/备案信息来自站点配置；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T15,T04 | pending |
| T30 | 长期记忆 UI-10：总开关、列表、增删改、空态、关闭状态 | 与真实 API 连通；关闭状态与空态正确；长度/错误提示完整；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T15 | pending |
| T31 | 数据与回收站 UI-11：备份导出/导入、加密密码确认、覆盖确认（提交 `overwrite=true`）、回收站恢复/清空、注销账号二次确认+验证码 | 所有危险操作二次确认且说明影响；导出/导入任务状态真实；错密码/损坏文件错误可读；导入后提示重建索引；注销文案明确不可恢复；1440/390 diff 达标 | 无；AI 自检截图 diff 并自动修正，达标即 done | T18,T16,T12 | pending |
| T32 | 站点管理 UI-15 + 隐私政策/用户协议/备案 UI-16/17：管理员配置、Logo 上传、公开协议页、页脚备案 | 普通用户看不到管理入口；Logo 上传后公开页刷新生效；协议/备案页可访问且同 token 风格；无危险 URL；1440/390 diff 达标 | 无（AI 自检截图 diff 并自动修正）；上线前需提供正式协议文本、ICP 备案号与主体信息 | T18,T04 | pending |
| T33 | 响应式、全局状态与视觉总收口：1440/390/1280/760/360、所有弹窗/菜单/Toast/空错加载、长文本、溢出与 P2 清单 | 全部 UI 清单逐页 diff 达标；无横向溢出/重叠/裁切；P0/P1=0；P2 逐条登记；`output/ui_acceptance/` 有基准/正式/diff/记录；AI 自检修正闭环 | 无；AI 自检并自动修正，达标即 done | T18–T32 | pending |

### M4 验证与上线

| ID | 任务/交付 | 验收标准 | 人类操作 | 依赖 | 状态 |
|---|---|---|---|---|---|
| T34 | 安全与接口回归测试：越权、认证/限流、SSRF、上传、XSS/CSRF、配额、密钥泄漏扫描、备份回滚 | 相关安全用例通过；跨用户读写均拒绝且无副作用；日志/响应/备份无密钥或验证码；定向测试记录真实；不跑全量本地测试 | 无 | T03–T16 | pending |
| T35 | E2E 全流程与截图 diff 报告：登录→建库→导入→问答→模型→回收站→Logo；生成汇总报告 | E2E 在本地/测试环境通过；失败截图与 diff 保留；报告列出每页差异、P0/P1/P2 与结论；不自动修改阈值或 mask 规避失败 | 无用户逐页确认；UI 最终验收由 T33 的 AI 自检记录收口 | T33,T34 | pending |
| T36 | AI 评测与真实模型联调：30–50 条脱敏评测集，直接命中/跨文档/无命中/冲突/噪声/注入；AMD/天翼/Embedding 实测 | 输出 `output/eval_<version>.json` 含模型、参数、样本数、指标、日期；无命中拒答率 100%、Top5 命中率 ≥85%、引用准确率 ≥90%、有用性 ≥80%、流式失败率 <2%、上游首包延迟 P95 ≤5 秒（可读首字延迟单独记录）或记录未达标原因；不伪造分数 | 必须：提供真实模型 Key、评测资料/问题，并人工抽检引用准确率与有用性 | T14,T09,T08 | pending |
| T37 | 远程 CI 与部署脚本：按 ci_cd_and_release_standard、testing_standards、observability 规范建立 GitHub Actions 全量检查、Compose/systemd/Nginx 配置、迁移/备份/恢复/回滚脚本、环境变量校验 | CI 执行 `npm ci`、config:check、typecheck、lint、format:check、全量单元/集成测试、构建和发布前全量 gate；部署脚本在测试环境 dry-run 通过；Nginx 上传 ≥25MB、SSE 关闭缓冲、HTTPS 跳转配置；回滚和恢复步骤有记录；CI 已推送并在 GitHub Actions 真实运行；同时为 `main` 增加 required status checks（`main` 已开启 PR、禁直推、禁强推、禁删除；`develop` 已开启禁强推、禁删除） | 必须：确认分支保护与 CI secrets；提供服务器/域名/DNS/TLS/OSS/PG/Redis 资源后才能生产部署 | T34,T35 | pending |
| T38 | 上线总验收与生产发布：全部检查清单、生产部署、冒烟、监控与回滚记录 | 全部正式开发规范（见 README 文档索引）与代码一致；P0 成功/失败/边界通过；UI AI 自检逐页记录齐全且阈值达标；模型/Embedding/SMTP 生产实测；密钥轮换未入库；域名/HTTPS/ICP/隐私政策/用户协议/Logo 配置；备份可恢复；监控告警与回滚已确认；无未披露限制 | 必须：人类完成法务文本、ICP/生成式 AI 合规确认、DNS/TLS/生产资源、密钥轮换，并批准生产发布；AI 不自行上线 | T33,T36,T37 | pending |

## 6. 人类必须介入的节点汇总

1. **T00/T02 环境**：远程仓库已创建为 `CJLOdyssey/ragbase-personal`（public）；若云主机无 root 或无法安装 PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2，需要人类安装或提供测试连接串。
2. **T03/T08/T09/T14/T36 真实凭据**：阿里云 SMTP、AMD、天翼 AI 的 Key 写入 `config/.env.local`，不要发在聊天里；上线前轮换历史暴露 Key。
3. **UI 页面（T18–T33）**：不需要人类逐页确认。高保真原型已存在，AI 自己以 `docs/prototype/ragbase_personal.html` 为基准采集截图、做 diff、修正到阈值达标并保存记录；P2 逐条登记即可。
4. **T32/T38 上线材料**：最终子域名、DNS/TLS、个人 ICP 备案号与主体、隐私政策/用户协议正式文本、生成式 AI 备案/安全评估确认、正式 Logo/品牌授权。
5. **T36/T37/T38 发布控制**：远程 GitHub 仓库、CI secrets、生产服务器/OSS/PostgreSQL/Redis 资源与生产发布批准。

## 7. 进度记录模板

每次触发结束在对应任务行更新状态，并在下方追加一条记录：

```text
### 2026-12-22 13:30 T00
- 结果：done / in_progress / awaiting_human / blocked
- 改动文件：
- 实际执行命令与结果：
- 证据路径：
- 阻塞或人类动作：
- 下一步：
```

## 8. 执行记录

（由定时任务按时间追加，禁止预填未执行结果）

### 2026-12-22 13:30 T00
- 结果：done
- 改动文件：`docs/development_task_queue.md`（仅任务状态与执行记录；业务代码未改动）
- 实际执行命令与结果：核对 Node `v22.24.0`、npm `10.9.9`、git `2.34.1`；Ubuntu 22.04 默认 apt 源返回 503，切换 `https://mirrors.aliyun.com/ubuntu` 并加入 PGDG 源；安装 `postgresql-19 19.0-2.pgdg22.04+1`、`postgresql-client-19`、`postgresql-19-pgvector 1.0.0-1.pgdg22.04+1`，启动集群并以本地 `.env.local` 配置初始化 `ragbase` 角色/数据库（不输出密钥）；`SELECT version()` 返回 `19.0`，`CREATE EXTENSION vector` 后 `extversion=1.0.0`、`halfvec` 类型存在；从官方 tarball 编译 Redis `8.12.2`（`make BUILD_TLS=yes` 核心 server 成功，可选模块 redisearch/redisjson 构建失败但不影响核心），`make -C src install` 后用 `/etc/redis/redis.conf` 启动并配置密码；`PING=PONG`、`INFO server` 为 `8.12.2`；临时目录 `/tmp/pw-check` 安装 `playwright@1.66.1`，Chromium 下载至 `/home/user/.cache/ms-playwright`，无头渲染 `ok`；远端网页 `GET https://github.com/CJLOdyssey/ragbase-personal` 返回 200
- 证据路径：`output/t00_environment_check.txt`（gitignored 的本地证据）
- 阻塞或人类动作：无；T00 所需运行环境已就绪，未写入或输出任何密钥
- 下一步：T01 Next.js 工程脚手架与质量门禁（依赖 T00 已满足）；T02 数据库迁移将在 T01 后执行

### 2026-12-22 14:28 T01
- 结果：done
- 改动文件：`package.json`、`package-lock.json`、`.npmrc`、`tsconfig.json`、`next.config.ts`、`next-env.d.ts`、`eslint.config.mjs`、`.prettierrc.json`、`.prettierignore`、`postcss.config.mjs`、`vitest.config.ts`、`src/app/*`、`src/lib/*`、`scripts/*`、`tests/*`、`README.md`、`docs/architecture_and_deployment.md`、`docs/coding_standards.md`、`docs/dependency_and_license_policy.md`、`docs/dependency_license_report.md`、`docs/documentation_and_decision_records.md`（ADR-0014/0015）；实现提交 `a0d9410`（`chore(infra): scaffold Next.js project and quality gates`）
- 实际执行命令与结果：`npm install --registry=https://registry.npmjs.org --no-audit --no-fund` 安装 656 个包并生成 lockfile（精确版本，无 `^`/`~`）；`npm run format:check` 通过；`npm run typecheck`（tsc 7.1.2）通过；`npm run lint`（ESLint 10.17.0，零 warning）通过；`npm run config:check` 通过（读取本地 `config/.env.local`，只输出通过标记不打印配置值）；`npm run test:unit` 5 个测试文件、22 个测试全部通过；`npm run build`（Next 16.5.3 Turbopack）通过，路由 `/`、`/_not-found`、`/api/v1/health`；`npm run license:report` 与 `npm run license:check` 通过（653 个第三方条目、0 个未批准、7 个已评审例外）；`npm ci --dry-run` 通过；生产环境无环境变量执行 `next start` 退出码为 1 且只列出缺失/无效字段名；用合成 production 环境启动后 `GET /api/v1/health` 返回 200 `{status:"ok",version:"0.1.0"}` 并回显 `x-request-id:req_runtime_check_12345`，`cache-control:no-store`
- 证据路径：`output/t01_format_check.log`、`output/t01_typecheck.log`、`output/t01_lint.log`、`output/t01_config_check.log`、`output/t01_test_unit.log`、`output/t01_build.log`、`output/t01_license_check.log`、`output/t01_runtime_health.log`、`output/t01_invalid_start.log`、`output/t01_npm_ci_dry_run.log`、`output/npm_install.log`、`output/dependency_report/licenses.json`（均为 gitignored 的本地证据）
- 阻塞或人类动作：无。许可证弱 copyleft 例外（MPL-2.0 / LGPL-3.0-or-later，仅用于未修改的构建/测试工具与可选原生库）已按 ADR-0015 作工程评审；公开上线前仍需人类确认 notice 保留与源码提供义务。其余上线阻塞项（OSS/SMTP 凭据、域名/备案/协议/生产资源）不阻塞本任务
- 下一步：T02 数据库 schema 与迁移（依赖 T00/T01 已满足）；按数据字典与数据库变更规范实现 P0 表、约束、索引与 Drizzle 迁移链

### 2026-12-22 14:34 T02
- 结果：done
- 改动文件：`drizzle.config.ts`、`src/lib/db/schema/{helpers,users,site_config,models,knowledge,chat,memory,backup,audit,index}.ts`、`src/lib/db/migrations/{0000_enable_pgvector.sql,0001_init_schema.sql,0002_add_updated_at_triggers.sql}`、`src/lib/db/migrations/meta/{0000_snapshot.json,0001_snapshot.json,_journal.json}`、`src/lib/db/client.ts`、`src/lib/db/migrate.ts`、`scripts/db_migrate.ts`、`tests/integration/database_migration.integration.test.ts`、`package.json`、`vitest.config.ts`、`README.md`、`docs/data_dictionary.md`（第 9 节已落地对象清单、约束/索引/触发器与认证表边界）、`docs/database_change_standards.md`（第 9 节迁移链、回滚/前滚与测试库要求）、`docs/testing_standards.md`、`docs/documentation_and_decision_records.md`（ADR-0016）；实现提交 `7ec62d1`（`feat(db): establish P0 schema and idempotent migrations`）
- 实际执行命令与结果：`npx drizzle-kit generate --custom --name enable_pgvector`、`npx drizzle-kit generate --name init_schema`、`npx drizzle-kit generate --custom --name add_updated_at_triggers` 生成迁移链与快照；`npx drizzle-kit generate` 最终输出 `No schema changes, nothing to migrate`（schema 与迁移快照无漂移）；清空本地开发库（T00 后为 0 张表）后用最终迁移文件执行 `npm run db:migrate` 输出 `database migrations complete: 3/3 applied`，重复执行仍输出 `3/3 applied`；目录核验 PostgreSQL `19.0`、pgvector `1.0.0`、21 张 public 表、39 个显式索引、16 个 `updated_at` 触发器、`drizzle.__drizzle_migrations` 记录 3 条、`chunks.embedding` 类型 `halfvec(2048)`、`chunks_embedding_hnsw_idx` 为 `USING hnsw (embedding halfvec_cosine_ops)`；以 postgres 角色重建全新 `ragbase_t02_test` 并预装 `vector` 扩展，设置 `TEST_DATABASE_URL` 指向该独立测试库后执行 `npm run test:integration` → 1 个测试文件 4 个用例全部通过（表/索引/触发器目录；CHECK、部分唯一索引与 `updated_at` 触发器；2048 维 `halfvec` 最近邻查询、HNSW 与 GIN 查询计划、错误维度拒绝；重复迁移幂等）；`npm run test:unit` → 5 个文件 22 个用例通过；`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm run build` 全部通过
- 证据路径：`output/t02_db_migrate.log`、`output/t02_db_migrate_repeat.log`、`output/t02_db_migrate_final.log`、`output/t02_test_integration.log`、`output/t02_test_unit.log`、`output/t02_format_check.log`、`output/t02_typecheck.log`、`output/t02_lint.log`、`output/t02_build.log`、`output/t02_database_catalog.txt`（均为 gitignored 的本地证据）
- 阻塞或人类动作：无。环境注意：本地 `ragbase` 数据库角色无建扩展权限，测试库/新数据库需由数据库 owner 预先执行 `CREATE EXTENSION vector`（已写入迁移头注释、README 与数据库变更规范）；T03 真实阿里云 SMTP 联调凭据仍按队列条件处理
- 下一步：T03 认证后端（Better Auth emailOTP + 会话；阿里云 SMTP 适配；发送/校验/退出/退出全部/me；Redis 限流；错误映射）；认证表由 Better Auth 迁移落地后回写数据字典；真实 SMTP 凭据缺失时不得伪造发送

### 2026-12-22 15:25 T03
- 结果：done
- 改动文件：`src/lib/auth/{auth,crypto,errors,http,rate_limit,service,session,smtp_mailer,account_deletion_codes}.ts`、`src/app/api/v1/auth/{email-code,verify,me,logout,logout-all}/route.ts`、`src/lib/http/api_route.ts`、`src/lib/redis/client.ts`、`src/lib/db/schema/{auth,users,index}.ts`、`src/lib/db/migrations/{0003_auth_tables,0004_auth_updated_at_triggers}.sql`、`src/lib/db/migrations/meta/{_journal.json,0003_snapshot.json,0004_snapshot.json}`、`src/lib/errors/app_error.ts`、`src/lib/logger.ts`、`vitest.config.ts`、`tests/integration/{auth.integration.test.ts,database_migration.integration.test.ts}`、`tests/support/smtp_sink.ts`、`tests/unit/{auth_crypto,auth_errors,auth_rate_limit,smtp_mailer,config}.test.ts`、`README.md`、`docs/{data_dictionary,database_change_standards,testing_standards,observability_and_logging_standard,documentation_and_decision_records}.md`（ADR-0017）；实现提交 `a746d19`（`feat(auth): implement email OTP sessions and SMTP adapter`）
- 实际执行命令与结果：本地开发库 `npm run db:migrate` 输出 `database migrations complete: 5/5 applied`（新增 `accounts`、`sessions`、`verifications`、`account_deletion_codes` 与 `users.email_verified/image`，并新增 3 个 `updated_at` 触发器）；独立测试库 `ragbase_t03_test` 上执行 `npm run test:integration` → 2 个文件 16 个用例全部通过（数据库迁移 4 项：25 表/74 个总索引含 49 显式索引/19 触发器、约束与部分唯一索引、`halfvec(2048)`/HNSW/GIN、重复迁移幂等；认证后端 12 项：验证码哈希与一次性、10 分钟过期、5 次失败作废、60 秒/每小时邮箱与每小时 IP 限流、Cookie `HttpOnly/Secure/SameSite=Lax/Path=/` 与 30 天会话滑动续期、退出当前/全部、CSRF 来源校验、无用户枚举、suspended/deleted、SMTP 失败清理与脱敏日志、注销验证码用途隔离、`ADMIN_EMAILS` 角色同步、SMTP 未配置明确失败、健康路由）；`npm run test:unit` → 9 个文件 38 个用例全部通过（新增认证 crypto/error/rate-limit/SMTP 与生产 SMTP 缺失配置单测）；`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm run build`、`npm run config:check` 全部通过。认证集成测试使用真实 PostgreSQL 测试库、真实 Redis DB 15 与本地真实 SMTP/TCP sink（Nodemailer 真实发送并解码正文），未 mock 发送成功。
- 证据路径：`output/t03_db_migrate.log`、`output/t03_test_unit.log`、`output/t03_test_integration.log`、`output/t03_format_check.log`、`output/t03_typecheck.log`、`output/t03_lint.log`、`output/t03_build.log`、`output/t03_config_check.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：无代码阻塞。条件性人工事项保留：真实阿里云 SMTP 实际收件联调与发信域名 SPF/DKIM/DMARC 当前未执行（未向真实外部邮箱发送邮件，避免使用真实收件人）；上线前按 `docs/configuration_and_secrets_standard.md` 在服务器环境变量配置并验证。说明：`/account/delete` 路由按队列归属后续注销任务，本任务已落地用途隔离的发送与校验服务 `verifyAccountDeletionCode`。
- 下一步：T04 站点配置与管理员能力（依赖 T03 已 done）


### 2026-12-22 15:42 T04
- 结果：done
- 改动文件：新增 `src/lib/site_config/{validation,logo,storage,service,admin}.ts`、`src/lib/auth/account_status.ts`、`scripts/manage_user_status.ts`、`src/app/api/v1/site-config/route.ts`、`src/app/api/v1/admin/site-config/route.ts`、`src/app/api/v1/admin/site-config/logo/route.ts`、`src/app/assets/[...slug]/route.ts`、`assets/logo/default_logo.svg`、`assets/logo/default_favicon.svg`、`tests/unit/{site_config_validation,logo_validation,site_config_storage}.test.ts`、`tests/integration/site_config.integration.test.ts`；修改 `package.json`（`user:status` 脚本）、`.gitignore`（忽略本地运行时 `assets/site/*`）、`src/lib/errors/app_error.ts`（站点/Logo 错误码）、`README.md`、`docs/{api_contract,architecture_and_deployment,business_rules_and_states,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0018）；实现提交 `fafbc32`（`feat(site-config): add public config admin updates and logo uploads`）
- 实际执行命令与结果：`npm run test:unit` 定向运行 `tests/unit/site_config_validation.test.ts`、`tests/unit/logo_validation.test.ts`、`tests/unit/site_config_storage.test.ts` → 3 个文件 11 个用例全部通过；独立测试库 `ragbase_t03_test` 上 `npx vitest run tests/integration/site_config.integration.test.ts` → 1 个文件 5 个用例全部通过（默认配置初始化、管理员 PATCH 原子更新与前后审计、危险 URL/超长公告/未知字段拒绝且配置与审计不变、角色+当前 `ADMIN_EMAILS` 双重校验与权限拒绝审计、真实本地文件 Logo 上传/公开路由读回/安全 SVG 消毒/位图尺寸/大小/格式拒绝、账号停用撤销全部会话并经 `npm run user:status` CLI 恢复与审计）；`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm run build` 全部通过（Next 构建输出新增 `/api/v1/site-config`、`/api/v1/admin/site-config`、`/api/v1/admin/site-config/logo`、`/assets/[...slug]` 动态路由）。API 集成测试使用真实 PostgreSQL 测试库、真实 Redis、真实本地 SMTP sink 走完整验证码登录链路，Logo 在开发/测试使用真实本地文件适配器写入 `assets/site/` 并经路由读回，未 mock 成功。
- 证据路径：`output/t04_test_unit.log`、`output/t04_site_config_integration.log`、`output/t04_format_check.log`、`output/t04_typecheck.log`、`output/t04_lint.log`、`output/t04_build.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：无代码阻塞。条件性人工事项保留：正式品牌名、正式 Logo、ICP 备案号、隐私政策/用户协议正式文本上线前提供（当前使用 `assets/logo/default_*.svg` 开发占位）；真实阿里云 OSS 上传未在本轮执行（无测试 Bucket 凭据），已用单元测试验证 OSS V1 签名 HTTPS 直传请求与失败映射，上线前需在测试 Bucket 实测 `site/` 公开读与 RAM 权限。说明：SITE-01/SITE-04 的接口、即时生效、Logo 文件公开访问与审计链路已通过集成测试；登录页/主界面公告条展示关闭与站点管理后台页面属于前端任务 T32/T35，待前端实现时按 UI 验收收口。
- 下一步：T05 知识库、文件夹与用户隔离（依赖 T03 已 done；T04 已 done）

### 2026-12-22 16:07 T05
- 结果：done
- 改动文件：新增 `src/lib/knowledge/{validation,service}.ts`、`src/app/api/v1/knowledge-bases/route.ts`、`src/app/api/v1/knowledge-bases/[id]/route.ts`、`src/app/api/v1/knowledge-bases/[id]/restore/route.ts`、`src/app/api/v1/knowledge-bases/[kb_id]/collections/route.ts`、`src/app/api/v1/collections/[id]/route.ts`、`src/lib/db/migrations/0005_fix_collections_parent_name_unique.sql` 与快照、`tests/unit/knowledge_validation.test.ts`、`tests/integration/knowledge_base.integration.test.ts`；修改 `src/lib/db/schema/knowledge.ts`（`collections_kb_parent_name_unique` 补 `parent_id`，修复同知识库不同父目录不能同名）、`src/lib/errors/app_error.ts`（补充 KB/COLLECTION/MODEL 错误码联合类型）、`tests/integration/database_migration.integration.test.ts`（迁移数 6 与新索引断言）、`README.md`、`docs/{api_contract,api_design_and_error_catalog,business_rules_and_states,data_dictionary,database_change_standards,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0019）；实现提交 `8962322`（`feat(knowledge): add knowledge base and folder APIs with isolation`）
- 实际执行命令与结果：`npx vitest run tests/unit/knowledge_validation.test.ts` → 1 个文件 5 个用例全部通过（创建/编辑/文件夹/分页搜索边界、LIKE 转义、UUID 校验、未知字段拒绝）；独立测试库 `ragbase_t03_test` 上 `npx vitest run tests/integration/knowledge_base.integration.test.ts` → 1 个文件 6 个用例全部通过（未登录/缺 Origin/跨源/非法 JSON/未知字段拒绝且数据库无写入；创建/列表分页/字面搜索/详情计数/编辑/模型类型与归属校验/大小写不敏感重名；软删除原子写入同一 `deleted_at`、恢复不复活先前已删子资源且缺失向量的 indexed 分块恢复为 stale、同名 active 冲突与配额；跨用户 CRUD/文件夹/父文件夹统一 404 且无副作用；文件夹同父目录唯一/不同父目录同名/移动环拒绝/子树删除时资料上移；并发重名竞争 1 成功 1 冲突）；`npx vitest run tests/integration/database_migration.integration.test.ts` → 1 个文件 4 个用例全部通过（6/6 迁移、25 表/49 显式索引/19 触发器、约束与部分唯一索引、`halfvec(2048)`/HNSW/GIN、重复迁移幂等）；本地开发库 `npm run db:migrate` 输出 `database migrations complete: 6/6 applied`，`npx drizzle-kit generate` 输出 `No schema changes, nothing to migrate`；`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm run build` 全部通过（Next 构建新增 `/api/v1/knowledge-bases`、`/api/v1/knowledge-bases/[id]`、`/api/v1/knowledge-bases/[id]/restore`、`/api/v1/knowledge-bases/[kb_id]/collections`、`/api/v1/collections/[id]` 路由）。集成测试使用真实 PostgreSQL 测试库、真实 Redis 与真实本地 SMTP sink 完成验证码登录，未使用 mock 成功或假登录。
- 证据路径：`output/t05_test_unit.log`、`output/t05_knowledge_base_integration.log`、`output/t05_database_migration_integration.log`、`output/t05_db_migrate.log`、`output/t05_format_check.log`、`output/t05_typecheck.log`、`output/t05_lint.log`、`output/t05_build.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：本轮实现无阻塞。说明：迁移 `0005` 已在本地开发库与测试库应用，正式/生产环境发布时需由人类在备份后执行 `npm run db:migrate`（会短暂重建文件夹唯一索引）；T05 仅后端 API/数据库/测试，知识库与文件夹页面属于后续前端任务；T06 所需真实阿里云 OSS 测试 Bucket/RAM 凭据仍是条件性人工事项，缺失时按队列仅用真实本地存储适配器验证，不标真实 OSS 通过。
- 下一步：T06 上传、去重与存储适配（依赖 T05、T02 均已 done）

### 2026-12-22 16:42 T06
- 结果：done
- 改动文件：新增 `src/lib/ingestion/{storage,file_validation,validation,documents,upload}.ts`、`src/lib/db/errors.ts`、`src/app/api/v1/documents/route.ts`、`src/app/api/v1/documents/batch/route.ts`、`src/app/api/v1/documents/[id]/route.ts`、`src/app/api/v1/knowledge-bases/[kb_id]/documents/route.ts`、`src/app/api/v1/knowledge-bases/[kb_id]/documents/upload/route.ts`、`src/lib/db/migrations/0006_add_idempotency_response_json.sql` 与快照、`tests/unit/ingestion_validation.test.ts`、`tests/unit/object_storage.test.ts`、`tests/integration/documents.integration.test.ts`；修改 `src/lib/db/schema/backup.ts`（`idempotency_keys.response_json`）与迁移 journal、`src/lib/errors/app_error.ts`（新增 5 个 `DOCUMENT_*` 错误码）、`src/lib/knowledge/service.ts`（复用 `src/lib/db/errors.ts`）、`tests/integration/database_migration.integration.test.ts`（7/7 迁移与 `response_json` 断言）、`README.md`、`docs/{api_contract,api_design_and_error_catalog,business_rules_and_states,data_dictionary,database_change_standards,architecture_and_deployment,configuration_and_secrets_standard,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0020）；实现提交 `7c19d3c`（`feat(ingestion): add private document upload and duplicate policies`）
- 实际执行命令与结果：`npx vitest run tests/unit/ingestion_validation.test.ts tests/unit/object_storage.test.ts` → 2 个文件 7 个用例全部通过（格式白名单/扩展名归一/魔数与 UTF-8 校验、文件名清理、大小与文件数边界、multipart/PATCH/batch/幂等键严格校验；本地私有存储真实读写与路径穿越拒绝、OSS V1 签名无 public-read、超时/错误映射、生产缺 OSS 返回 503）；独立测试库 `ragbase_t03_test` 上 `npx vitest run tests/integration/documents.integration.test.ts` → 1 个文件 6 个用例全部通过（未登录/缺 Origin/跨源/非法 multipart/超大文件无副作用；真实本地私有文件落盘、`documents`+`queued import_jobs` 持久化、列表过滤/分页；reject 409 重复列表无写入、skip/keep/overwrite 完整语义含覆盖复用资料/取消旧任务/清理旧分块与其他匹配资料/批内重复复用、临时与被替换对象清理；资料数与存储配额原子回滚；PATCH/批量 move/add_tags/delete 原子性与跨用户 404；`Idempotency-Key` 相同请求重放 `jobs`/`skipped` 且不重复创建、不同请求体 409 冲突）；`npx vitest run tests/integration/database_migration.integration.test.ts` → 1 个文件 4 个用例全部通过（7/7 迁移、25 表/49 显式索引/19 `updated_at` 触发器、`idempotency_keys.response_json` 可空 jsonb、约束/部分唯一索引、`halfvec(2048)`/HNSW/GIN、重复迁移幂等）；本地开发库 `npm run db:migrate` 输出 `database migrations complete: 7/7 applied`，`npx drizzle-kit generate` 输出 `No schema changes, nothing to migrate`；`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm run build` 全部通过（Next 构建新增 `/api/v1/documents`、`/api/v1/documents/[id]`、`/api/v1/documents/batch`、`/api/v1/knowledge-bases/[kb_id]/documents`、`/api/v1/knowledge-bases/[kb_id]/documents/upload`）。集成测试使用真实 PostgreSQL 测试库、真实 Redis 与真实本地 SMTP sink 完成验证码登录，文件使用真实本地私有存储适配器写盘并校验清理，未使用 mock 成功、假登录或静态占位；本地仅跑改动相关定向测试，未跑全量 Vitest（交远程 CI）。
- 证据路径：`output/t06_test_unit.log`、`output/t06_documents_integration.log`、`output/t06_database_migration_integration.log`、`output/t06_db_migrate.log`、`output/t06_db_migrate_final.log`、`output/t06_drizzle_generate.log`、`output/t06_drizzle_check.log`、`output/t06_format_check.log`、`output/t06_typecheck.log`、`output/t06_lint.log`、`output/t06_build.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：本轮实现无代码阻塞。条件性人工事项：真实阿里云 OSS 测试 Bucket/RAM 未提供，T06 仅以本地真实文件适配器与 OSS 签名单元测试验证，**真实阿里云 OSS 上传/读取/删除未联调，不得视为已验证**；具备测试 Bucket 后需补跑私有 Bucket（禁止公共读）、RAM 最小权限、`ALIYUN_OSS_PREFIX` 前缀与生命周期配置验证。迁移 `0006` 已在本地开发/测试库应用（仅新增可空列，无数据重写），生产环境需由人类备份后执行 `npm run db:migrate`。本轮不包含 BullMQ 入队与 Worker（T09）及文档解析分块（T07），上传仅持久化 `queued` 任务，不声称解析完成。
- 下一步：T07 文档解析与分块库（队列依赖为 T01，已 done；T06 已 done 可用于 T24 等后续前端前置）

### 2026-12-22 17:00 T07
- 结果：done
- 改动文件：新增 `src/lib/ingestion/document_parser.ts`（`parseDocument`：TXT/MD/CSV/JSON/HTML/PDF/DOCX/PPTX/XLSX 解析、格式失败映射 `IMPORT_FAILED` + 稳定 `details.reason`）、`src/lib/ingestion/chunking.ts`（分块参数校验、默认 1000/64、`chunkDocument`、`content_hash` 与 metadata 规范化）、`src/lib/ingestion/text_cleaning.ts`（清洗控制/零宽字符与页码、跨页重复首尾页眉页脚识别）、`src/lib/ingestion/html_extraction.ts`（不执行脚本/不加载外部资源的受控 HTML 提取、实体解码与标题/表格结构）、`src/lib/ingestion/markdown_extraction.ts`；`src/lib/errors/app_error.ts` 增加 `IMPORT_FAILED`；新增 `tests/fixtures/` 合成样例（`sample.{txt,md,csv,json,html,pdf,docx,pptx,xlsx}`、`empty.txt`、`invalid_utf8.txt`、`corrupt.{pdf,docx,xlsx}`、`README.md`）；新增 `tests/unit/document_parser.test.ts`、`tests/unit/document_chunking.test.ts`；同步 `README.md`、`docs/{ai_rag_and_model_spec,api_design_and_error_catalog,business_rules_and_states,data_dictionary,architecture_and_deployment,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0021）。未新增依赖、未改数据库迁移与现有 API 行为。
- 实际执行命令与结果：`npx vitest run tests/unit/document_parser.test.ts tests/unit/document_chunking.test.ts` → 2 个文件 27 个用例全部通过（TXT 中文/空/非 UTF-8 乱码、MD 标题/列表/表格、CSV 引号逗号与换行、JSON 路径提取与无效 JSON、HTML 可见文本与 script/style/head/事件属性排除、PDF 两页页码 metadata、DOCX 标题与表格、PPTX 幻灯片 metadata、XLSX 工作表 metadata、损坏 PDF/DOCX/XLSX 可识别 `IMPORT_FAILED` 且不泄漏内部信息、图片仅存档拒绝；清洗规则、独立页码与跨页页眉页脚、默认/边界/非法分块参数、超长段落 64 字符重叠、稳定 `chunk_index`/`content_hash`、段落优先打包、跨元数据边界隔离、零重叠与 UTF-16 代理对不拆分）；`npm run format:check`、`npm run typecheck`、`npm run lint`、`npm run build` 全部通过（build 后已恢复 `next-env.d.ts`）。T07 为纯解析/分块库，不涉及数据库/API/Worker 落库，未跑集成测试；按约定本地不跑全量测试（交远程 CI）。版本核验日 2026-12-22 未超过 7 天，未升级依赖。
- 证据路径：`output/t07_test_unit.log`、`output/t07_prettier.log`、`output/t07_format_check.log`、`output/t07_typecheck.log`、`output/t07_lint.log`、`output/t07_build.log`（均为 gitignored 的本地证据）；实现提交 `fed6763`（`feat(ingestion): add document parsing and chunking library`）
- 阻塞或人类动作：无代码阻塞、无新增人类凭据要求。范围边界：OCR、网页 URL 抓取/SSRF 防护（T11）、自定义文本导入、BullMQ 入队/Worker 执行、Embedding（T09）与分块落库尚未实现；T07 不修改 `documents`/`import_jobs` 状态，后续 T09 接入需将 `IMPORT_FAILED` 映射到任务失败错误并记录结构化日志（不写原文/堆栈）。
- 下一步：T08 模型服务、密钥加密与绑定（依赖 T03,T02 均 done；条件性人工事项为真实 AMD/天翼 Key 与 32 字节 base64 `APP_ENCRYPTION_KEY`，按队列缺失时仅测试适配器验证、不伪造真实联调）


### 2026-12-22 17:50 T08
- 结果：done
- 改动文件：新增 `src/lib/model/{encryption,validation,provider_client,service,initialization}.ts`；新增 6 个 API 路由 `src/app/api/v1/model-services/route.ts`、`src/app/api/v1/model-services/[id]/route.ts`、`src/app/api/v1/model-services/[id]/test/route.ts`、`src/app/api/v1/models/route.ts`、`src/app/api/v1/models/[id]/route.ts`、`src/app/api/v1/model-bindings/route.ts`；新增 `tests/unit/model_encryption.test.ts`、`tests/unit/model_validation.test.ts`、`tests/unit/model_provider_client.test.ts`、`tests/integration/models.integration.test.ts`；修改 `src/lib/errors/app_error.ts`（新增 `MODEL_SERVICE_NOT_FOUND`/`MODEL_IN_USE`/`MODEL_NOT_CONFIGURED`/`MODEL_UNAVAILABLE`）、`src/lib/auth/service.ts`（首次登录后独立初始化预设，失败仅记录脱敏日志不阻断登录）、`src/lib/knowledge/service.ts`（更新知识库事务锁定用户行，与模型停用/删除串行化）、`src/lib/config/schema.ts`（AI provider 格式与共享 provider/base URL 的 API Key 一致性校验，不回显值）、`tests/unit/config.test.ts`、`tests/support/env_fixture.ts`（生产夹具共享 embedding Key，新增 `clearAiPresetEnvForTests`）与 `tests/integration/{auth,site_config,knowledge_base,documents}.integration.test.ts`（隔离本地 AI 预设，防止首次登录初始化影响既有断言）；同步 `README.md` 与 `docs/{api_contract.yaml,api_design_and_error_catalog,business_rules_and_states,ai_rag_and_model_spec,configuration_and_secrets_standard,data_dictionary,architecture_and_deployment,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0022）；实现提交 `6571ec6`（`feat(models): add encrypted model services and bindings`）；未新增依赖、未改数据库 schema 与既有 7 个迁移。
- 实际执行命令与结果：`npm run typecheck` 通过；`npm run lint`（`--max-warnings=0`）通过；`npm run format:check` 通过；`npm run config:check` 通过；`npm run license:check` 通过（653 个第三方依赖）；`npx vitest run tests/unit/model_encryption.test.ts tests/unit/model_validation.test.ts tests/unit/model_provider_client.test.ts tests/unit/config.test.ts` → 4 个文件 23 个用例全部通过（加密 envelope/随机 IV/篡改与错密钥统一失败且不泄密；严格校验与 URL/Key/模型/绑定边界；真实本地 HTTP server 验证 teleai `max_completion_tokens` 与其他 `max_tokens`、Embedding `dimensions=2048`、3xx/401/429/503、非法 JSON、超 1 MiB、网络/超时/取消且不输出 Key/响应体；配置 provider/共享 Key 校验）；独立测试库 `ragbase_t08_test` 上 `npx vitest run tests/integration/models.integration.test.ts tests/integration/auth.integration.test.ts tests/integration/site_config.integration.test.ts tests/integration/knowledge_base.integration.test.ts tests/integration/documents.integration.test.ts` → 5 个文件 37 个用例全部通过（模型模块 8 项：认证/Origin/严格校验无副作用、响应/DB/审计/日志脱敏、跨用户 404、唯一约束与软删重建、CRUD/配额 20 服务商与 100 模型、绑定 PUT 全量替换/任一失败回滚/`resolveBoundModel` 即时生效/缺失 503、绑定与未删除知识库引用阻止停用和删除并返回 `MODEL_IN_USE` details、连接测试成功/失败/密文损坏/密钥轮换重置/禁用模型显式测试、首次登录预设初始化/删光不复活/已有配置不覆盖/缺项不建/fallback 开关；既有认证/站点/知识库/文档 29 项回归通过）；`npm run build`（Next 16.5.3）通过，新增 6 个模型相关动态路由并恢复 `next-env.d.ts`；真实脱敏连接探针（临时测试文件已删除，未记录任何 Key/上游正文）：默认 30 秒预算下 AMD 主对话 `ok=true` 11452ms、AMD Embedding `ok=true` 721ms、天翼 AI 备用对话 `ok=true` 2650ms；实测 AMD 主对话 15 秒完整响应预算超时（15005ms），60 秒复测 16627ms 成功，因此将非流式连接测试默认完整响应预算定为 30 秒（区别于流式对话首字 15 秒，已写入 ADR-0022）。本地测试前环境重建并启动 PostgreSQL 19（含 pgvector 1.0.0）与 Redis 8.12.2，创建 `ragbase_t08_test` 并安装 `vector` 扩展；开发库 `ragbase` 已重建但本轮无迁移、未执行额外迁移。本地仅跑改动相关定向测试，未跑全量 Vitest（交远程 CI）；版本按 README 2026-12-22 核验锁定值，未升级依赖。
- 证据路径：`output/t08_prettier.log`、`output/t08_format_check.log`、`output/t08_typecheck.log`、`output/t08_lint.log`、`output/t08_config_check.log`、`output/t08_license_check.log`、`output/t08_final_unit.log`、`output/t08_final_integration.log`、`output/t08_build.log`、`output/t08_real_provider_probe.log`、`output/t08_real_primary_probe_60s.log`、`output/t08_real_provider_probe_final.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：无代码阻塞、无新增人类凭据要求。已知安全边界：连接测试 Base URL 当前仅校验协议/凭证/查询串/片段，尚未拦截回环/私有网段（SSRF 加固与模型调用统一出站策略留待后续安全任务；ADR-0022 已记录，不将当前实现表述为已完成 SSRF 防护）。真实连接测试使用 `.env.local` 已配置的 AMD/天翼凭据并仅输出固定脱敏结果；真实对话/Embedding 业务调用与流式降级不在 T08 范围（归 T09/T14）。PostgreSQL/Redis 为本轮云主机环境重建后重新安装启动的本地运行环境，无业务数据依赖。
- 下一步：T09 导入 Worker（依赖 T06,T07,T08 均已 done；接入 BullMQ 队列、状态机与进度/重试/取消、Embedding 经 ModelGateway 且不直接读 Key 明文、写 chunks）

### 2026-12-22 18:12 T09
- 结果：done
- 改动文件：新增 `src/lib/model/{embedding_client,gateway}.ts`（OpenAI 兼容 Embedding 单批请求与 ModelGateway 分批/413 二分/即时绑定/服务端解密边界）、`src/lib/ingestion/{queue,import_jobs,import_processor,import_worker,worker_errors}.ts`（BullMQ 队列/自定义退避/取消订阅/恢复扫描、任务查询/重试/取消服务、状态机/阶段进度/解析清洗分块/Embedding 写 chunks 原子提交/失败安全映射、Worker 与终态兜底）、`src/workers/import_worker.ts`、`src/app/api/v1/import-jobs/[id]/{route.ts,retry/route.ts,cancel/route.ts}`、`tests/unit/embedding_client.test.ts`、`tests/integration/import_worker.integration.test.ts`、`tests/support/embedding_server.ts`；修改 `src/lib/config/schema.ts` 与 `config/.env.example`（`RAG_EMBEDDING_BATCH_SIZE` 默认 16、范围 1–64）、`src/lib/errors/app_error.ts`（`IMPORT_NOT_RETRYABLE`/`IMPORT_NOT_CANCELLABLE`）、`src/lib/ingestion/upload.ts`（上传/幂等重放提交后入队并保留 queued 可恢复语义）、`package.json`（`worker:import` 脚本）、`tests/unit/config.test.ts`（默认值/边界/非法值断言）；同步 `README.md` 与 `docs/{api_contract.yaml,api_design_and_error_catalog,business_rules_and_states,ai_rag_and_model_spec,configuration_and_secrets_standard,data_dictionary,architecture_and_deployment,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0023）；实现提交 `9685f44`（`feat(ingestion): add import worker pipeline and import job APIs`）；未新增依赖、未改数据库 schema 与既有 7 个迁移。
- 实际执行命令与结果：`npx vitest run tests/unit/embedding_client.test.ts tests/unit/config.test.ts` → 2 个文件 15 个用例全部通过（Embedding 显式 dimensions=2048 与 index 顺序恢复、413 类型化错误、3xx/401/404/422 非重试与 429/5xx 可重试且不泄露 Key/上游 body、维度/有限值/数量校验、AbortSignal 取消；RAG 配置默认值 16 与 1–64 边界/非法拒绝）；独立测试库 `ragbase_t08_test` 上 `npx vitest run tests/integration/import_worker.integration.test.ts` → 1 个文件 8 个用例全部通过（DOC-01 PDF/MD/DOCX 经真实 BullMQ + Worker + 本地 HTTP Embedding server 走 `queued→running→succeeded` 写入 2048 维 indexed chunks，批量 2 遇 413 递归二分且顺序一致，跨用户 GET/cancel 404 与 succeeded 手动重试 409；前两次上游 500 后按 500ms/1500ms 真实退避第 3 次成功且 `retry_count=2`；DOC-03 损坏 PDF 重试耗尽后 `IMPORT_FAILED` 安全原因、零分块、原文件保留；手动重试复用同一 job/document/原文件并断言日志不含 Key/上游 body；运行中取消经 Redis 频道触发上游 fetch abort、资料不可见且零分块，重试恢复同一资料成功；排队取消软删未索引资料且重复投递不复活并返回 `IMPORT_NOT_CANCELLABLE`；入队失败返回 503 但保留 queued 行，恢复扫描补投后成功；图片仅存档 indexed/0 分块/0 次 Embedding 调用）；首轮集成暴露手动重试/取消后重试不执行（2 个失败，`output/t09_integration_run1.log`），根因是确定性 BullMQ job id 命中旧 completed/active 记录，修复为重试/恢复前移除或等待旧 BullMQ 记录后重新入队，复跑与最终复跑均 8/8 通过（`output/t09_integration_run2.log`、`output/t09_final_integration.log`）；既有 `npx vitest run tests/integration/documents.integration.test.ts` → 1 个文件 6 个用例回归通过；真实 AMD Embedding 脱敏探针（临时测试文件已删除，首次登录预设初始化 + 真实 ModelGateway + Worker + BullMQ，不输出 Key/正文）→ `ok=true`、provider=`amd`、1 chunk、2048 维、1722ms（`output/t09_real_embedding_probe.log`）；`npm run typecheck`、`npm run lint`（`--max-warnings=0`）、`npm run format:check`、`npm run config:check`、`npm run license:check`（653 个第三方依赖）均通过；`npm run build`（Next 16.5.3）通过，新增 `/api/v1/import-jobs/[id]` 及其 `retry`/`cancel` 动态路由并恢复 `next-env.d.ts`；OpenAPI YAML 解析通过（55 paths、21 schemas）。本地仅跑改动相关定向测试，未跑全量 Vitest（交远程 CI）；版本按 README 2026-12-22 核验锁定值，未升级依赖。
- 证据路径：`output/t09_unit_final.log`、`output/t09_integration_run1.log`、`output/t09_integration_run2.log`、`output/t09_final_integration.log`、`output/t09_documents_regression.log`、`output/t09_real_embedding_probe.log`、`output/t09_typecheck_final.log`、`output/t09_lint_final.log`、`output/t09_format_check_final.log`、`output/t09_config_check.log`、`output/t09_license_check.log`、`output/t09_build.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：本轮实现无阻塞、无新增人类凭据要求。范围边界：T09 覆盖 `upload` 来源导入 Worker；图片按 P0“仅存档”成功处理为 0 分块，不包含 OCR/视觉理解；网页 URL 抓取/SSRF 与自定义文本导入归 T11/T24，分块编辑/stale/重建索引归 T10；已有条件性人工事项（真实阿里云 OSS/Bucket、正式域名与备案/法务文本、生产迁移执行与上线前 Key 轮换）保持原队列记录，不因本任务视为已完成。已知技术前提：BullMQ 自定义退避与 active job 移除行为以 BullMQ 6.9.0 集成实测为准，升级时需复跑 T09 集成测试；Embedding 60 秒预算按单个 HTTP 批量请求计，多批顺序执行，每批独立计时。
- 下一步：T10 分块编辑、stale 与重建索引（依赖 T09 已 done；扩展取消/失败恢复原分块状态并原子切换新分块；条件：真实 Embedding 依赖 T08 Key，当前已具备）

### 2026-12-22 18:31 T10
- 结果：done
- 改动文件：新增 `src/lib/ingestion/{chunks,reindex}.ts`（分块按 `chunk_index` 分页查询与严格 PATCH、文本变化时重算 SHA-256/清空向量/置 `stale` 并在同事务创建单块重建任务；文档 reindex 幂等账本、活动任务冲突、重建前资料/旧分块快照、目标分块参数与失败/取消/手动重试状态恢复助手）、`src/app/api/v1/documents/[id]/chunks/route.ts`、`src/app/api/v1/documents/[id]/reindex/route.ts`、`src/app/api/v1/chunks/[id]/route.ts`、`src/lib/db/migrations/0007_add_import_jobs_reindex_snapshot.sql` 与 Drizzle 快照/journal、`tests/integration/chunks_reindex.integration.test.ts`；修改 `src/lib/db/schema/knowledge.ts`（`import_jobs.reindex_snapshot_json` 可空 jsonb）、`src/lib/errors/app_error.ts`（`DOCUMENT_NOT_READY`/`CHUNK_NOT_FOUND`）、`src/lib/ingestion/{validation,import_jobs,import_processor,import_worker}.ts`（校验模型与参数默认值；重建任务创建/重试/取消恢复分支；Worker 单块 `stage=embed` 与整文档 `stage=parse` 执行、`content_hash/stale` 防覆盖提交、处理中拒绝编辑、快照恢复与兜底失败复用；任务锁/文档锁/分块锁顺序统一）、`tests/unit/ingestion_validation.test.ts`、`tests/integration/database_migration.integration.test.ts`（8/8 迁移与快照列断言）；同步 `README.md` 与 `docs/{api_contract.yaml,api_design_and_error_catalog,ai_rag_and_model_spec,business_rules_and_states,data_dictionary,database_change_standards,architecture_and_deployment,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0024）；实现提交 `9ca4ae7`（`feat(ingestion): add chunk editing and reindex workflow`）；未新增依赖、版本继续按 README 2026-12-22 核验锁定值。
- 实际执行命令与结果：`npx vitest run tests/unit/ingestion_validation.test.ts` → 1 文件 5 用例通过（分块分页边界、PATCH 严格字段/文本长度/tags 去重、reindex 默认 1000/64 与 200–4000/0–400/整数/overlap<size/未知字段拒绝）；独立测试库 `ragbase_t08_test` 上 `npx vitest run tests/integration/chunks_reindex.integration.test.ts` → 1 文件 7 用例全部通过（编辑文本立即返回并落库 stale、重算 SHA-256、embedding 置空，使用检索谓词验证重建前关键词/向量均不返回该块，真实 Worker 单块 Embedding 显式 `dimensions=2048` 后原子恢复 indexed 且新内容可检索；仅 enabled/tags 修改不新增任务且禁用排除；缺失 Origin/未知字段/空体/非法 ID/跨用户列表编辑重建 404；文档 reindex 后 processing + 旧分块全 stale + 分页读取 stale + 检索排除 + 编辑 409 `DOCUMENT_NOT_READY` + 同 Idempotency-Key 重放同 job/异体 409/活动任务 409，成功原子替换目标参数并恢复检索；Embedding 连续失败 3 次耗尽后恢复原分块/资料可检索状态与安全错误，手动重试同一任务按目标参数成功替换；运行中取消中止上游并恢复原分块无半成品；单块重建失败保留新文本置 failed 且不返回检索，重试后恢复 indexed；原 failed 无索引资料重排队后取消仍 failed）；首轮集成暴露重试丢失目标分块配置导致替换后分块数未变化（1 个失败，`output/t10_integration_run1.log`），修复为快照持久化并由重试重新应用 `target_parse_config` 后复跑通过（`output/t10_integration_run2.log`、`output/t10_integration_final.log`）；`npx vitest run tests/integration/database_migration.integration.test.ts` → 1 文件 4 用例通过（8/8 迁移、25 表/49 显式索引/19 触发器、`import_jobs.reindex_snapshot_json` 可空 jsonb、约束/部分唯一索引、`halfvec(2048)`/HNSW/GIN 与重复迁移幂等）；`npx vitest run tests/integration/import_worker.integration.test.ts` → 1 文件 8 用例回归通过（T09 首次上传/自动退避/失败/重试/取消/恢复扫描/图片存档不受影响）；`npx drizzle-kit generate` 输出 `No schema changes, nothing to migrate`；OpenAPI YAML 解析通过（55 paths、21 schemas）；`npm run format:check`、`npm run typecheck`、`npm run lint`（`--max-warnings=0`）、`npm run config:check`、`npm run license:check`（653 个第三方依赖）全部通过；`npm run build`（Next 16.5.3）通过，新增 `/api/v1/documents/[id]/chunks`、`/api/v1/documents/[id]/reindex`、`/api/v1/chunks/[id]` 路由并恢复 `next-env.d.ts`。本地仅跑改动相关定向测试，未跑全量 Vitest（交远程 CI）。
- 证据路径：`output/t10_prettier.log`、`output/t10_unit_final.log`、`output/t10_integration_run1.log`、`output/t10_integration_run2.log`、`output/t10_integration_final.log`、`output/t10_migration_final.log`、`output/t10_regression_final.log`、`output/t10_drizzle_check.log`、`output/t10_format_check.log`、`output/t10_typecheck_final.log`、`output/t10_lint_final.log`、`output/t10_config_check.log`、`output/t10_license_check.log`、`output/t10_build.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：本轮实现无阻塞、无新增人类凭据要求。迁移 `0007` 仅在测试库自动应用，开发/生产库尚未在本轮执行；生产发布前需由人类备份后运行 `npm run db:migrate`（仅新增可空 jsonb 列，元数据级变更）。既有条件性人工事项保持原队列记录（真实阿里云 OSS 测试 Bucket/RAM 未联调、正式域名/备案/法务文本、上线前轮换历史暴露 Key），不因本任务视为完成。范围边界：T10 交付分块与重建后端 API/Worker/状态恢复，未实现 T13 混合检索接口；检索排除通过统一谓词与集成测试断言约束，前端分块编辑/重建页面归后续前端任务。分块失败原因保存在关联 `ImportJob.error_message`，`Chunk` DTO 按契约不新增错误字段。
- 下一步：T11 URL 导入与 SSRF 防护（依赖 T09 已 done；服务端抓取、DNS/IP 校验、重定向复验、连接固定已校验 IP、超时/大小/类型限制与 HTML 抽取；`source_type=url` 需在 `startAttempt` 扩展来源分支，不可直接复用 upload 路径）

### 2026-12-22 18:52 T11
- 结果：done
- 改动文件：新增 `src/lib/ingestion/{url_policy,url_fetcher,url_import}.ts`（URL 静态校验与 IPv4/IPv6 允许网段策略、DNS 全部答案校验 + 一次性 lookup 固定 IP 的真实抓取器、URL 导入事务/幂等账本/入队与日志）、`src/app/api/v1/knowledge-bases/[kb_id]/documents/import-url/route.ts`、`tests/unit/{url_policy,url_fetcher}.test.ts`、`tests/integration/url_import.integration.test.ts`；修改 `src/lib/ingestion/{validation,import_processor,import_worker,import_jobs}.ts`（`parseImportUrlInput`、`source_type=url` 抓取/解析/回写 `size_bytes/mime_type/content_hash/raw_text`、`publicCode` 抓取错误分类、手动重试/取消 URL 来源语义）、`src/lib/errors/app_error.ts`（`URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT`）；同步 `README.md` 与 `docs/{api_contract.yaml,api_design_and_error_catalog,security_privacy_compliance,business_rules_and_states,data_dictionary,architecture_and_deployment,ai_rag_and_model_spec,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0025）；实现提交 `feat(ingestion): add URL import with SSRF protection`；未新增依赖、未改数据库 schema/迁移或环境变量，版本按 README 2026-12-22 核验锁定值。
- 实际执行命令与结果：`npx vitest run tests/unit/url_policy.test.ts tests/unit/url_fetcher.test.ts` → 2 文件 13 用例全部通过（IPv4/IPv6 私网/回环/链路本地/CGNAT/云元数据/组播/文档与保留段/ULA/IPv4-mapped/NAT64/6to4/Teredo 拒绝与公网单播允许；http/https 规范化与凭证/危险主机/字面量 IP 拒绝；请求严格校验/重复 URL/错误码；真实本地 HTTP server + 注入 DNS 与地址策略边界验证伪主机名仅解析一次并固定到已校验 IP、gzip 解压、混合 DNS 答案拒绝且零请求、逐跳重定向复验与 `file://`/私网拒绝、3 跳上限、非 HTML/401/403/反爬/登录墙、Content-Length 与流式响应超限、总超时与 AbortSignal 取消）；独立测试库 `ragbase_t08_test` 上 `npx vitest run tests/integration/url_import.integration.test.ts` → 1 文件 7 用例全部通过（真实 BullMQ + Worker + 本地 HTTP 网页/Embedding server + 真实 SMTP sink：Origin/跨用户 404/危险 URL 同步 400 `URL_FORBIDDEN`/资料配额 409/同 Idempotency-Key 同体重放与异体 409 且每 URL 原子建资料+任务；相对重定向抓取 HTML→解析→分块→2048 维 Embedding→indexed 并回写大小/SHA-256/MIME；非 HTML 写 `URL_FETCH_FAILED` 安全摘要后修复重试成功；重定向到 `169.254.169.254` 复验为 `URL_FORBIDDEN` 且无元数据主机连接；超限 `URL_TOO_LARGE`；运行中取消中止抓取并软删未索引资料、修复后重试恢复；80ms 超时按真实退避重试 3 次后写 `URL_TIMEOUT`）；定向回归 `npx vitest run tests/unit/ingestion_validation.test.ts`（5 用例）、`tests/integration/database_migration.integration.test.ts`（4 用例）、`tests/integration/import_worker.integration.test.ts`（8 用例）、`tests/integration/chunks_reindex.integration.test.ts`（7 用例）全部通过；`npm run format:check`、`npm run typecheck`、`npm run lint`（`--max-warnings=0`）、`npm run config:check`、`npm run license:check`（653 个第三方依赖）、`npm run build`（Next 16.5.3，新增 `/api/v1/knowledge-bases/[kb_id]/documents/import-url` 路由，构建后恢复 `next-env.d.ts`）、OpenAPI YAML 解析（55 paths、21 schemas）全部通过。本地仅跑改动相关定向测试，未跑全量 Vitest（交远程 CI）。
- 证据路径：`output/t11_prettier_check_final.log`、`output/t11_fetcher_unit_final.log`、`output/t11_integration_run1.log`、`output/t11_integration_run2.log`、`output/t11_integration_final2.log`、`output/t11_integration_final3.log`、`output/t11_typecheck_final2.log`、`output/t11_lint_final.log`、`output/t11_config_check.log`、`output/t11_license_check.log`、`output/t11_openapi_parse.log`、`output/t11_build.log`、`output/t11_regression_validation.log`、`output/t11_regression_migration.log`、`output/t11_regression_import_worker.log`、`output/t11_regression_chunks_reindex.log`（均为 gitignored 的本地证据）
- 阻塞或人类动作：本轮实现无阻塞、无新增人类凭据要求。已知边界（ADR-0025）：创建事务仅校验资料数量配额 `max_documents`，未预校验抓取后字节存储配额 `QUOTA_STORAGE_BYTES`（抓取前大小未知；10MB 响应上限与超限拒绝不落库）；`source_ref` 保留用户提交的规范化 URL 而非重定向最终 URL；抓取内容不写 OSS，`oss_key` 保持 NULL。既有条件性人工事项保持原队列记录（真实阿里云 OSS 测试 Bucket/RAM 未联调、正式域名/备案/法务文本、生产发布前备份并执行迁移、上线前轮换历史暴露 Key），不因本任务视为完成。范围边界：T11 交付 URL 导入服务端 API/抓取器/Worker 链路与测试，前端导入向导 UI 归 T24，统一出站 SSRF 策略对其他模型调用等场景的扩展不在本任务内。
- 下一步：T12 回收站与清理任务（依赖 T05,T06,T10 均已 done；`/trash` 列表/恢复/彻底删除/清空、30 天到期清理、OSS/分块/向量异步清理与计数，验收 KB-03、DATA-04）

### 2026-12-22 19:20 T12
- 结果：done
- 改动文件：新增 `src/lib/db/schema/trash.ts`、`src/lib/db/migrations/0008_create_cleanup_jobs.sql` 与 Drizzle 快照/journal、`src/lib/trash/{validation,cleanup_queue,cleanup_jobs,service,cleanup_processor,cleanup_worker}.ts`、`src/app/api/v1/trash/{route.ts,restore/route.ts,purge/route.ts,empty/route.ts}`、`src/workers/cleanup_worker.ts`、`scripts/cleanup_trash.ts`、`tests/unit/trash_validation.test.ts`、`tests/integration/trash.integration.test.ts`；修改 `src/lib/db/schema/index.ts`、`src/lib/errors/app_error.ts`（新增 `TRASH_ITEM_NOT_FOUND`、`CLEANUP_FAILED`）、`src/lib/knowledge/service.ts`（导出 `listDeletedKnowledgeBases`）、`package.json`（新增 `worker:cleanup`、`trash:cleanup` 脚本）、`tests/integration/database_migration.integration.test.ts`（9/9 迁移、26 表、52 显式索引、20 个 `updated_at` 触发器与 `cleanup_jobs` 约束断言）；同步 `README.md` 与 `docs/{api_contract.yaml,api_design_and_error_catalog,business_rules_and_states,architecture_and_deployment,security_privacy_compliance,data_dictionary,database_change_standards,observability_and_logging_standard,testing_standards,documentation_and_decision_records}.md`（ADR-0026）；未新增第三方依赖、未新增环境变量；版本按 README 2026-12-22 核验锁定值。
- 实际执行命令与结果：`set -e; export TEST_DATABASE_URL="$(node -e "process.loadEnvFile('config/.env.local'); const u=new URL(process.env.DATABASE_URL); u.pathname='/ragbase_t08_test'; process.stdout.write(u.toString())")"; npx vitest run tests/unit/trash_validation.test.ts` → 1 文件 3 用例全部通过（回收站资源类型、严格选择体、未知字段/非法 UUID/跨类型字段/批量上限校验）；`npx vitest run tests/integration/trash.integration.test.ts` → 1 文件 7 用例全部通过（真实测试库 + Redis `/10` + BullMQ Worker + SMTP sink + 本地私有存储：认证/Origin/严格校验/跨用户 404/资料配额/顶层计数与资料先删再删知识库的顶层语义；恢复资料使缺 embedding 的 indexed 分块转 stale、保留有向量分块，会话保留 runs，记忆保留 enabled=false；彻底删资料事务内删数据库行/chunks/import_jobs、cleanup job queued 后 Worker 异步删 OSS 文件、重复 purge 404；知识库彻底删置 deleting、不可恢复/重复 purge 404、注入首次存储失败后重试成功清完对象与全部数据库记录；清空回收站 accepted 计数、生成清理任务并成功清理，永久存储失败第 3 次后任务 failed/retry_count=2/`CLEANUP_FAILED` 且知识库保持 deleting 与文件存在，`requeueFailedCleanupJobs` 重置后恢复成功；30 天到期扫描首次各类 expired=1/total=4/ids=2，二次调用 total=0/ids=0，旧项被清理、新知识库/会话保留；Redis 入队丢失后 `recoverQueuedCleanupJobs` 补投并由 Worker 清完文件）；`npx vitest run tests/integration/database_migration.integration.test.ts` → 1 文件 4 用例通过（9/9 迁移、26 表/52 显式索引/20 触发器、`cleanup_jobs` CHECK/外键/部分唯一索引、`halfvec(2048)`/HNSW/GIN、重复迁移幂等）；`npx vitest run tests/integration/knowledge_base.integration.test.ts` → 1 文件 6 用例定向回归通过；OpenAPI YAML 解析通过（55 paths、23 schemas）；`npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run config:check`、`npm run license:check`、`npm run build`（Next 16.5.3，新增 `/api/v1/trash`、`/restore`、`/purge`、`/empty` 动态路由，构建后恢复 `next-env.d.ts`）全部通过。调试记录：首轮回收站集成第 5 用例因同一确定性 BullMQ jobId 命中旧 failed 记录导致重投被吞，改为 `replaceExisting` 后通过（`output/t12_trash_integration_run1.log`、`output/t12_trash_integration_run2.log`）；`/trash` 响应结构曾按既有 OpenAPI 修正为根级 `knowledge_bases/documents/sessions/memories` + `counts.sessions` 并在修正后重跑上述最终全量。本地仅跑改动相关定向测试，未跑全量 Vitest（交远程 CI）。实现提交 `9ba1b31`（`feat(trash): add recycle bin and cleanup worker`）。
- 证据路径：`output/t12_prettier_write2.log`、`output/t12_typecheck_final.log`、`output/t12_lint_final2.log`、`output/t12_config_check.log`、`output/t12_license_check.log`、`output/t12_unit_final.log`、`output/t12_trash_integration_final2.log`、`output/t12_migration_final.log`、`output/t12_regression_knowledge.log`、`output/t12_build.log`（均为 gitignored 的本地证据）；前序迭代证据 `output/t12_trash_integration_run1.log`、`output/t12_trash_integration_run2.log`、`output/t12_trash_integration_recover.log`、`output/t12_drizzle_generate.log`。
- 阻塞或人类动作：本轮实现无代码阻塞、无新增人类凭据要求。迁移 `0008` 仅新建空 `cleanup_jobs` 表与索引/触发器，仅在测试库应用；开发/生产库发布前需由人类备份后执行 `npm run db:migrate`。生产部署需将 `npm run worker:cleanup` 作为独立常驻进程管理，并用外部 cron/systemd timer 每日执行 `npm run trash:cleanup`（仓库未包含服务器外部定时配置，属部署人类事项）。真实阿里云 OSS 测试 Bucket/RAM 未联调，T12 的异步清理仅以本地真实私有文件存储适配器验证，**不得视为真实 OSS 清理已通过**；具备凭据后需补跑私有 Bucket 删除、权限与失败重试验证。既有条件性人工事项保持原队列记录（正式域名/备案/法务文本、生产迁移执行、上线前轮换历史暴露 Key）。范围边界：本任务交付后端回收站 API、清理 Worker/脚本与测试，未实现 T16 备份/注销清理与前端回收站 UI（T31）。
- 下一步：T13 混合检索与检索日志（依赖 T10 已 done；实现关键词 + pgvector cosine、分数融合、阈值/TopK、过滤、`/knowledge-bases/{id}/search` 与 `/retrieval-logs`）
