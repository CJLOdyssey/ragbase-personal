# 历史留档（验收流水、复盘、合规底稿）

<!-- source: docs/archive/history.md -->
## 1. 逐任务验收与逐轮验收流水（2026-12-22 至 2026-12-28，原 archive/history.md）

从原「测试规范」§6.x、§7.x 剪出，保留原样作历史证据，不构成规范，也不再作为验收依据。当前验收口径见 `docs/platform/delivery.md`。


#### 6.1 全局壳与共享组件测试（2026-12-22）
- 单元：`tests/unit/ui_routes.test.ts`、`tests/unit/ui_api_client.test.ts` 覆盖路由注册/兼容别名/hash 解析/受保护判断/安全 next，以及 API 客户端 JSON/FormData/204/错误信封/网络错误归一/AbortError 保留。
- 真实浏览器：本地开发库（9/9 迁移）+ 临时 SMTP sink + `NODE_ENV=development next start` 走真实邮箱验证码登录；Playwright 固定时钟采集桌面/移动/深色壳层并验证未登录跳转、兼容别名、账户菜单键盘焦点、移动端展开/关闭、0 console/page error；临时探针页验证 Modal/ConfirmDialog/Toast/Tabs/Pagination/ErrorBoundary 交互与焦点行为，证据为 `output/t18_shell_report.json`、`output/t18_probe_report.json` 与 `output/ui_acceptance/current/shell/diff_report.json`（均 gitignored）。本地只跑定向单测与壳层验证，全量 Vitest 仍由远程 CI 执行。

#### 6.2 登录与认证 E2E 测试（2026-12-22）
- 单元：`tests/unit/ui_auth_form.test.ts` 6 用例覆盖邮箱 trim/大小写/格式/长度边界、6 位数字验证码、倒计时向上取整与 deadline 边界/上下限、发送错误到限流/SMTP/网络反馈与锁定秒数、停用与普通验证失败映射、协议链接解析；与既有 `ui_routes`、`ui_api_client` 定向复跑共 3 文件 18 用例通过。
- E2E：`tests/e2e/auth.spec.ts` + `playwright.config.ts` + `npm run test:e2e`（Playwright 1.66.1，本地需先 `npm run build` 且本地 PostgreSQL/Redis 可用；测试进程启动真实 `next start`、真实 TCP SMTP sink `tests/support/smtp_sink.ts`，使用 Redis `/15` 并在前后清理合成账号/验证码/审计）。串行用例覆盖：密码模式邮箱/密码前置校验且无协议勾选框；开放注册（`?email=` 预填、验证码倒计时/发送、注册后跳转 `next`）→账户菜单退出→`/login?logout=1`“已退出登录”→密码重新登录；已注册账号切换验证码登录（60→59 秒倒计时与解锁重发、真实 SMTP 验证码登录跳转）、未知邮箱显示“该邮箱尚未注册，请先注册”并带 email+next 跳注册；停用账号停用面板（禁用登录按钮、无会话 Cookie、“使用其他邮箱”清空并聚焦）；忘记密码两步流程（`step=password` 刷新保持、确认重置后 `/login?reset=1` 不自动登录、新密码登录成功）；登录验证码 SMTP 失败错误与重发锁；站点公告显示、关闭后刷新仍隐藏。
- 证据与边界：`output/t19_e2e.log`、`output/t19_unit.log`、`output/t19_login_report.json`、`output/ui_acceptance/current/login/{diff_report,geometry_report}.json`（均 gitignored）；本地真实 SMTP 链路使用真实 SMTP/TCP + Nodemailer，未用 mock 成功替代真实发送。生产阿里云 SMTP 凭据与真实邮件投递仍为上线条件项；全量 Vitest 交远程 CI。

#### 6.3 首页/新对话测试（2026-12-22）
- 单元：`tests/unit/ui_chat_home.test.ts` 6 用例覆盖 `resolveSelectedKbIds`/`resolveKbLabel`（全部/单个/缺失/去重、空知识库）、`isAttachableDocument`（仅 indexed 且启用且非 image）、`toggleAttachmentSelection`（新增/移除/5 个上限）、`shouldSendOnComposerKey`（enter 与 ctrl_enter、Shift/Ctrl/Meta/IME 组合）、`normalizeHomeDraft`（trim、空、4000/4001 字边界）、`buildChatHandoffPath`（问句与附件参数编解码、空附件）。与 `ui_routes`、`ui_api_client` 定向复跑共 3 文件 18 用例通过；本地未跑全量 Vitest（交远程 CI）。
- 浏览器真实链路（临时采集脚本，不提交）：用 `next start` + 开发 PostgreSQL/Redis `/15` + 真实 SMTP sink 登录真实用户，经公开 API 创建 3 个知识库、1 个模型服务/chat 模型/绑定和 1 条 indexed 文本资料；验证默认/空态/无模型/知识库浮层桌面与移动截图 diff、知识库选择、模型浮层与 Escape 焦点恢复、附件选择真实资料 chip、点击外部关闭、中断 `POST /api/v1/chat/sessions` 的错误 Toast 与草稿保留、解除中断后真实创建会话并跳转 `/chat/{id}?ask=...&attachments=...` 且 GET 会话返回 3 个知识库 ID、移动端 `overflowX=false` 与按钮可访问名称；完成后清理合成用户及其知识库/资料/会话/模型服务和 Redis `/15`。
- 证据：`output/t20_home_report.json`、`output/ui_acceptance/current/home/{diff_report,geometry_report}.json`、`*_compare.png`、`output/t20_{capture,build,unit,typecheck,lint,format_check,config_check,license_check}.log`（均 gitignored）；`npm run test:e2e` 现有套件未新增 T20 spec（页面级真实浏览器证据由上述采集脚本提供），生成中/无命中/对话错误由 T21 对话页真实 SSE 场景补测。


#### 6.7 导入向导测试（2026-12-23）
- 单元：`tests/unit/ui_kb_import.test.ts` 13 用例覆盖来源参数解析、文件类型/大小/数量校验与图片仅存储提示、重复匹配与策略映射、步骤按钮文案与禁用判定、自定义文本输入整理、URL 列表解析与去重/协议校验；与 `tests/unit/ingestion_validation.test.ts` 定向复跑全部通过（`output/t24_unit_final.log`）。新增后端 `custom_text` 链路复用现有 `import_processor`/`import_jobs` 事务与重试契约，未新增迁移或自定义测试库；官方 PostgreSQL + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本不提交）：`tmp/t24_functional.ts` 在真实 `next start -p 3109`、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）与 Redis `/15` 上，经真实 UI 完成本地文件导入并断言私有存储文件内容一致、documents/import_jobs 落库；同名重复触发真实弹窗并选择覆盖后重传成功且不重复建文档；自定义文本真实 POST 落库 `raw_text` 含关键词、job queued；URL 真实入队且 doc `source_ref` 正确；空自定义文本禁用下一步；`errors=[]`，测试后清理虚拟知识库合成数据。证据 `output/t24_functional.log`。
- 视觉：`tmp/t24_capture_import.ts`（真实登录+真实 API/DB 种子，固定时钟与文件 fixture）采集 14 张，`tmp/t24_diff.py` RGB 任一通道绝对差 >8 计算，14/14 达阈值（桌面 ≤1.0%、移动 ≤1.5%），`output/ui_acceptance/current/knowledge_base_import/diff_report.json OK True`；详情见本规范 6.7 节与 UI 规范 6.7 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。


#### 6.8 全局资料列表测试（2026-12-23）
- 单元：`tests/unit/ui_knowledge_items.test.ts` 8 用例覆盖二进制大小格式化、格式/文件图标类、状态映射（含无需索引）、时间筛选滚动窗口边界、列表查询参数构建、响应与 summary 防御解析、分页裁剪、标签校验与选择裁剪；`tests/unit/ingestion_validation.test.ts` 更新 `no_index`/`updated_after` 解析并新增 `status=none` 与非法 `updated_after` 用例；两文件共 13 用例通过（`tmp/t25_unit.log`）。未新增迁移或数据库 schema，官方 PostgreSQL 19 + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本）：`tmp/t25_functional.ts` 在真实 `next start -p 3111`、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）与 Redis `/15` 上，覆盖初始 KPI 24/21/1/1 与跨用户不可见、分页 20/4 行、列表/卡片切换、搜索资料名与知识库名、知识库/格式/pdf/status none/failed/pending/更新时间 30d 请求与结果、清除筛选、重命名 PATCH 落库、标签 PATCH 落库、单删、批量删除 `POST /documents/batch`、失败资料重试生成 queued reindex job、跨用户删/混合批删 404 且双方数据未变、无知识库时导入禁用与空态；`errors=[]`，测试后清理合成数据。证据 `output/t25_functional.log`。
- 视觉：`tmp/t25_capture_items.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 6 张，`tmp/t25_diff.py` RGB 任一通道绝对差 >8 计算，6/6 达阈值（桌面 0.3566%–0.4119% ≤1.0%、移动 0.3345%–0.4469% ≤1.5%），`output/ui_acceptance/current/knowledge_items/diff_report.json ok=true`；详见 UI 规范 6.8 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

#### 6.9 资料详情与重建测试（2026-12-23）
- 单元：`tests/unit/ui_knowledge_item_detail.test.ts` 8 用例覆盖资料/分块 DTO 防御解析、状态与文件视觉映射、标签校验、重建参数校验（大小 200–4000、重叠 0–200 且小于大小）、`systemDefaultReindexParams()` 为 1000/64、`initialReindexParams()` 读取文档参数、预览源选择与文本分块/截断、分块状态/只读判断；`npx vitest run tests/unit/ui_knowledge_item_detail.test.ts` 通过（`tmp/t26_unit.log`）。未新增迁移或数据库 schema，官方 PostgreSQL 19 + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本）：`tmp/t26_functional.ts`（`output/t26_functional.log`，`errors=[]`）在真实 `next start -p 3111`、真实 `worker:import`（`NODE_OPTIONS=--conditions=react-server`）、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）、Redis `/15` 与本地真实 HTTP OpenAI 兼容 Embedding 服务（通过真实模型服务/模型/绑定 API 配置）上，覆盖详情 2 分块读取、搜索无结果/清空、编辑文本/标签 PATCH 先 stale 后由 Worker 重嵌入恢复 indexed 且刷新显示新文本、processing/failed 不弹编辑框 Toast 正确、404、重建参数校验/预览/确认/提交真实 reindex 任务由 Worker 成功替换并包含原文尾部、`?job=` 轮询、同 `Idempotency-Key` 返回同一任务、跨用户 GET 资料与 PATCH 分块 404；结束时清理合成 KB/资料/任务/模型并保留当前会话。
- 视觉：`tmp/t26_capture.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 14 张，`tmp/t26_diff.py` RGB 任一通道绝对差 >8 计算，14/14 达阈值（详情桌面 0.4458%–0.488%、移动 0.6802%–1.115%；重建桌面 0.4479%–0.9157%、移动 0.8558%–1.1144%），`output/ui_acceptance/current/{knowledge_item_detail,knowledge_item_reindex}/diff_report.json` 均 `ok=true`；详见 UI 规范 6.9 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

#### 6.10 模型服务测试（2026-12-23）
- 单元：`tests/unit/ui_ai_services.test.ts` 6 用例覆盖 5 个供应商与更多/展开/搜索、密钥仅尾号、服务表单校验与 patch 生成、模型重名校验、绑定/测试目标/筛选、状态摘要与无 rerank 预设；`npx vitest run tests/unit/ui_ai_services.test.ts` 通过（`tmp/t27_unit.log`）。未新增迁移或数据库 schema，官方 PostgreSQL 19 + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本）：`tmp/t27_functional.ts`（`output/t27_functional.log`、`output/t27_functional_report.json`，13/13 PASS，`errors=[]`）在真实 `next start -p 3112`、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）、Redis `/15` 与本地真实 HTTP OpenAI 兼容上游上，覆盖未配置 5 供应商+更多/展开/搜索、预设新增服务与真实 POST/自动 chat 绑定/接口与 DB 无明文密钥、挂起上游时连接测试只发 1 个请求并呈现检查中→连接通过→已验证、上游 500 脱敏失败与 `last_test_status=failed`、留空 key 编辑改名保留旧 key、轮换新 key 后真实上游 Authorization 更新、默认模型页新增 embedding 与 fallback_chat 并 PUT 持久化、全部模型页编辑并设为默认、绑定模型与服务删除 409 阻止、绑定中服务停用 409 阻止及清空绑定后停用/启用、390 移动端列表/详情/返回与 tab 切换、清空配置回未配置空态；结束后清理合成功能账号。修复调试记录：默认模型页补齐模型编辑器；停用被绑定服务 409 捕获后关闭弹窗并显示内联错误与 Toast。
- 视觉：`tmp/t27_capture.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 8 张，`tmp/t27_diff.py` RGB 任一通道绝对差 >8 计算，8/8 达阈值（桌面 0.6319%–0.8126% ≤1.0%、移动 0.1033%–1.4820% ≤1.5%），`output/ui_acceptance/current/ai_services/diff_report.json ok=true`；`tmp/t27_geometry.mjs` 关键框最大误差 0px。详见 UI 规范 6.10 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

#### 6.11 用量统计测试（2026-12-23）
- 单元：`tests/unit/ui_usage_page.test.ts` 6 用例覆盖默认 30d 与窗口路径、summary/breakdown 解析、畸形明细丢弃不造行、空载荷、数字/场景/分组计数格式化与时间回退；`tests/unit/ui_routes.test.ts` 新增 `/usage` 激活「模型服务」；`npx vitest run tests/unit/ui_usage_page.test.ts tests/unit/ui_routes.test.ts tests/unit/account_data_validation.test.ts` 3 文件 18 用例通过（`tmp/t28_unit.log`）。`tests/integration/account_data.integration.test.ts` 已把 summary 精确断言扩展为包含 `breakdown` 并用真实 createdAt 校验 `last_called_at`，因本机无官方 PostgreSQL 19 + pgvector 环境未本地执行，交远程 CI。
- 真实浏览器功能（临时脚本）：`tmp/t28_functional.ts`（`output/t28_functional.log`、`output/t28_functional_report.json`，15/15 PASS，`ok=true`）在真实 `next start -p 3112`、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实 `/usage/summary` 30d 聚合与跨用户排除、延迟真实响应时加载骨架 `aria-busy`、默认 30d 8 次/1,880 Tokens/3 组明细、7d 7 次/680 Tokens/2 行、24h 2 次/80 Tokens/1 行、清除用量按钮明确暂未开放且不删数据、故障注入一次 503 的错误态与重试恢复真实数据、模型服务导航、空账号空态三卡片与发起对话跳首页、390 移动端无横向溢出/表格内部滚动/窗口切换；结束后清理合成账号。
- 视觉：`tmp/t28_capture.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 4 张，`tmp/t28_diff.py` RGB 任一通道绝对差 >8 计算，4/4 达阈值（桌面 0.4273%/0.5931% ≤1.0%、移动 0.8819%/1.3419% ≤1.5%），`output/ui_acceptance/current/usage/diff_report.json ok=true`；`tmp/t28_geometry.mjs` 关键框最大误差 1px。详见 UI 规范 6.11 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

#### 6.12 通用设置与关于页测试（2026-12-23）
- 单元：`tests/unit/ui_settings_about.test.ts` 5 用例覆盖设置畸形/缺失回退默认值、有效值解析与仅变化字段 PATCH 补丁、脏字段计数与状态文案、主题切换、macOS 平台检测与发送快捷键标签、关于页默认 7 行/真实版本、空站点配置不渲染备案/协议行、安全 HTTPS 链接过滤与标题回退；`npx vitest run tests/unit/ui_settings_about.test.ts tests/unit/ui_routes.test.ts tests/unit/ui_api_client.test.ts` 3 文件 17 用例通过（`tmp/t29_unit.log`）。未改数据库 schema/迁移与 API 契约，沿用现有设置/站点配置集成测试，无官方 PostgreSQL 19 + pgvector 环境时由远程 CI 覆盖。
- 真实浏览器功能（临时脚本）：`tmp/t29_functional.ts`（`output/t29_functional.log`、`output/t29_functional_report.json`，26/26 PASS，`ok=true`）在真实 `next start -p 3113`、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实设置 API 默认值、设置页结构/真实导航 href、修改两项显示「已更改 2 项」、还原服务端值、真实 PATCH 200 落库与刷新回显、主题即时预览与还原、主题保存 PATCH 深色并在关于页保持生效、离开页面未保存草稿不泄漏、故障注入一次 503 保存失败保留草稿/服务端不改值/错误 Toast 与 `role=alert` 且无成功 Toast、重试后落库、关于页默认无空备案/协议行且无假 `v5.0.1`、站点配置备案号/HTTPS 隐私链接渲染且 `javascript:` 链接被忽略、返回对话跳首页、390 移动端设置/关于无横向溢出、空账号无虚假 badge；结束后清理合成账号并恢复站点配置。
- 视觉：`tmp/t29_capture.ts`（真实登录+真实 API/DB 造数，固定时钟）采集 12 张（设置 4 状态×2 视口、关于 2 状态×2 视口），`tmp/t29_diff.py` RGB 任一通道绝对差 >8 计算，12/12 达阈值（设置桌面 0.2512%/0.2512%/0.3386%/0.4479% ≤1.0%，设置移动 0.4788%/0.4788%/0.4788%/1.1769% ≤1.5%；关于桌面 0.5259%/0.6133% ≤1.0%，关于移动 1.3541%/1.3541% ≤1.5%），`output/ui_acceptance/current/{settings_general,about}/diff_report.json` 均 `ok=true`；关键框与活原型比对最大误差 0px（两份 `geometry_report.json ok=true`）。详见 UI 规范 6.12 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

#### 6.13 长期记忆页测试（2026-12-23）
- 单元：`tests/unit/ui_memories.test.ts` 9 用例覆盖记忆响应防御解析/过滤畸形行、总开关默认值解析、按 `updated_at DESC, id DESC` 稳定排序且不修改输入、替换/新增去重/按 id 删除、1–500 Unicode 码点校验与空内容 add/edit 区分文案、推荐标签、固定时钟相对时间边界、总开关摘要/说明/Toast 文案；`npx vitest run tests/unit/ui_memories.test.ts tests/unit/ui_settings_about.test.ts tests/unit/ui_routes.test.ts` 3 文件 20 用例通过（`tmp/t30_unit.log`）。未改数据库 schema/迁移与 API 契约，沿用既有 memory 集成测试，无官方 PostgreSQL 19 + pgvector 环境时由远程 CI 覆盖。
- 真实浏览器功能（临时脚本）：`tmp/t30_functional.ts`（`output/t30_functional.log`、`output/t30_functional_report.json`，18/18 PASS，`ok=true`）在真实 `next start -p 3115`、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实 API 初始总开关/记忆/回收站、页面初始回显与相对时间、`/memories` 跳转、推荐标签、空/501 字符前端拦截不发请求、新增 503 保留草稿/不伪报/重试落库、单条停用 503 状态保持与重试持久化、编辑取消/空内容/503 保留草稿与重试落库、总开关 503 不翻转与重试关闭/刷新持久化/再开启、删除取消无副作用、删除 503 弹窗保留与重试移入回收站及 badge 更新、清空全部部分 503 如实展示剩余与错误并可重试清空、空账号无虚假 badge、390 移动端操作可达无横向溢出；结束时清理合成账号并恢复 admin 邮箱。
- 视觉：`tmp/t30_capture.ts`（真实登录 + 真实 API/DB 造数，固定时钟）采集 6 张（core/empty/off × 2 视口），`tmp/t30_diff.py` RGB 任一通道绝对差 >8 计算，6/6 达阈值（桌面 0.2326%/0.2566%/0.2326% ≤1.0%，移动 0.2786%/0.2786%/0.2786% ≤1.5%），`output/ui_acceptance/current/settings_memory/diff_report.json` 为 `ok=true`；关闭态因基线未收录，与同条件活原型补充截图对照；关键框与活原型比对 `max_abs_error=0.02px`（`geometry_report.json ok=true`）。详见 UI 规范 6.13 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。


#### 6.14 数据与回收站页测试（2026-12-23）
- 单元：`tests/unit/ui_data_backup.test.ts` 11 用例覆盖字节格式（408 B/12697 B→12.4 KB/GB）、时间与非法回退、回收站 30 天到期与整日剩余、无备份/逾期/未逾期提醒、导出/导入密码校验、文件空/50MB 校验、错误码映射（错密码/损坏/冲突/网络/校验）、任务各状态与导入成功重建索引/解密失败可读、仅 queued/running 活跃与下载 URL 安全、邮箱脱敏；`npx vitest run --config vitest.config.ts tests/unit/ui_data_backup.test.ts` 1 文件 11 用例通过（`tmp/t31_unit.log`）。`npx tsc --noEmit`、定向 eslint `--max-warnings=0`、变更文件 Prettier 与 `npx next build` 通过。未改数据库 schema/迁移与 API 契约，沿用既有 backup/trash/account 集成测试，无官方 PostgreSQL 19 + pgvector 环境时由远程 CI 覆盖。
- 真实浏览器功能（临时脚本）：`tmp/t31_functional.ts`（`output/t31_functional_report.json`，`ok=true`，无页面错误）在真实 `next start -p 3117`、真实 backup worker、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实标准导出 job 成功与签名下载、加密导出密码不一致前端拦截后成功与下载、标准覆盖导入提交 overwrite=true 成功并提示重建索引且回收站清空、加密导入错密码提示「备份密码不正确，或加密备份文件已损坏」且活资料数不变、损坏文件提示「备份文件不是有效的 JSON」、回收站恢复/彻底删除二次确认/清空二次确认、注销两步确认+真实验证码→跳 `/login`→旧会话 401→用户行匿名化状态 deleted 且邮箱释放。
- 视觉：`tmp/t31_capture.ts`（真实登录 + 真实 API/DB 造数，固定时钟）采集 8 张（4 状态×2 视口），`tmp/t31_diff.py` RGB 任一通道绝对差 >8 计算，8/8 达阈值（桌面 0.871%/0.714%/0.7579%/0.1974% ≤1.0%，移动 1.2492%/1.2963%/1.2492%/0.4278% ≤1.5%），`output/ui_acceptance/current/settings_data/diff_report.json ok=true`；1440/390 无横向溢出。`settings_data_reset_confirm` 因原型重置无后端 API 且正式版改为真实注销危险卡，不作像素通过声明（见 ADR-0045）。详见 UI 规范 6.14 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

#### 6.15 站点管理与协议/备案公开页测试（2026-12-23）
- 单元：`tests/unit/ui_site_config_admin.test.ts` 5 用例 + 更新后的 `tests/unit/ui_settings_about.test.ts` + `tests/unit/ui_auth_form.test.ts`，`npx vitest run tests/unit/ui_site_config_admin.test.ts tests/unit/ui_settings_about.test.ts tests/unit/ui_auth_form.test.ts` → 3 文件 16 用例通过（`tmp/t32_unit.log`），覆盖站点配置 DTO 防御解析、站点名/Logo/Favicon/ICP/协议/公告校验、仅变化字段差异 PATCH、安全资产与协议 URL（拒绝 `javascript:`/`data:`/`http:`/控制字符）、公开页脚/协议链接模型、关于页默认站内链接与不安全配置回退，以及 `resolvePolicyHref` 不再接受危险协议。
- 静态检查：`npx tsc --noEmit`（`tmp/t32_typecheck.log`）、变更文件定向 `npx eslint ... --max-warnings=0`（`tmp/t32_lint.log`）、变更文件 Prettier 检查与 `npx next build`（`tmp/t32_build.log`，Next 16.5.3，构建后还原 `next-env.d.ts`）通过；构建存在既有 Turbopack 动态文件访问警告（`src/lib/ingestion/storage.ts`，非 T32 引入）。未改数据库 schema/迁移、API 契约、第三方依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 真实浏览器功能验证：`tmp/t32_functional_capture.ts`（`output/t32_functional_capture_report.json`，`ok=true`）在真实 `next start -p 3118`、真实 SMTP sink 邮箱验证码登录、embedded-postgres 19 native 兼容库、Redis `/15` 与固定时钟 `2026-12-22T12:00:00+08:00` 下验证：管理员真实 `PATCH /api/v1/admin/site-config` 保存与刷新持久化；客户端危险 URL 拦截且无请求；服务端故障注入 503 后保留草稿、显示可读错误并可重试成功；非法 Logo 返回 415「Logo 仅支持 PNG、JPG、WebP 或 SVG」；真实 SVG Logo 上传落 `assets/site/` 且刷新后公开页持久化；外部 HTTPS 协议链接带安全属性渲染；登录页站点名/Logo/公告联动；公开协议页与关于页备案/协议入口/安全外链；普通用户菜单隐藏「站点配置」、直接访问显示「无权限访问」、PATCH API 返回 403。`adminConsoleErrors=[]`、`userConsoleErrors=[]`，仅存在刻意注入 503/415/403 的预期资源错误日志；脚本结束恢复站点配置、清理临时账号与上传文件。
- 视觉采集：`tmp/t32_functional_capture.ts` 同步自采 `/admin/site-config`（顶部+底部）、`/privacy`、`/terms`、`/login`（含页脚）在 1440×900 与 390×844 截图并记录 `scrollWidth`/标题/页脚链接等指标（`output/t32_functional_capture_report.json`）；1440/390 均 `scrollWidth === innerWidth`、无横向溢出，无 console 错误。无原型基准页面采用设置/公开页 token 自检，不伪造 diff 阈值通过；登录页/关于页因 UI-17 合规入口变更旧基准，见 UI 规范 6.15。
- 本地仅跑改动相关定向单测与真实浏览器验证，未跑全量 Vitest（交远程 CI）；官方 PostgreSQL 19 + pgvector 集成验证等既有条件性人工事项保持队列记录。

#### 6.16 响应式与全局状态总收口测试（2026-12-23）
- 变更检查：新增 `src/app/(app)/not-found.tsx` 与 `src/app/globals.css` 404 样式；`npx tsc --noEmit`、`npx eslint 'src/app/(app)/not-found.tsx' --max-warnings=0`、`npx prettier --check 'src/app/(app)/not-found.tsx' src/app/globals.css`、`npx next build` 均通过（`tmp/t33_{typecheck,lint,format,build}.log`；构建含既有 `src/lib/ingestion/storage.ts` Turbopack 警告，非 T33 引入）。未改 API、数据库 schema/迁移、依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 真实浏览器巡检：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx tmp/t33_responsive_audit.ts` → 19 路由 × 5 视口 = 95 次页面渲染 + 23 个弹窗/菜单/面板/侧栏状态 + 8 次兼容别名跳转，`output/t33_responsive_audit_report.json` 的 `ok=true`、`failures=[]`；覆盖 1440×900/1280×800/760×900/390×844/360×780 与长站点名/长公告/长知识库/长文档/长记忆/长对话/长引用，全部无横向溢出、无越界元素、无裁切、无 console/pageerror（仅 `not_found` 预期 404 资源日志 5 条单独归入 expected）。脚本使用真实登录与真实 API/数据库状态，结束后清理临时审计用户并恢复站点配置原值。
- 合规基准复核：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx tmp/t33_compliance_capture.ts` + PIL 像素比对生成 `output/t33_compliance_diff_report.json`（`ok=true`）：登录 default/error 与关于 core/empty 共 8 张，桌面掩码外 diff 0.2899%–0.6023%（≤1.0%）、移动 1.0673%–1.3541%（≤1.5%）；批准掩码仅覆盖 UI-17 新增公开页脚（登录）与新增协议行/按钮下移（关于），掩码外与旧原型基准差异均为既有已验收内容。
- 汇总：`output/t33_ui_closure_report.json` 汇总 16 个有原型页面的 diff 最大值（桌面 ≤0.871%、移动 ≤1.482%）与 3 个无原型新页面的 token/几何验收，`allPagesPass=true`、`P0=[]`、`P1=[]`、P2 四条逐条登记。未跑全量 Vitest，交远程 CI；官方 PostgreSQL 19 + pgvector 集成等既有条件性人工事项保持队列记录。

#### 6.17 安全与接口回归测试（2026-12-23）
- 新增回归用例：`tests/integration/security_regression.integration.test.ts`（5 用例）与 `tests/unit/security_regression_scan.test.ts`（3 用例），未修改生产代码、API 契约、数据库 schema/迁移、依赖或环境变量。
- 接口与权限边界：未登录 GET 12 类资源接口均 401 且带一致 `request_id`；已登录跨站/缺 Origin 写操作均 403 且知识库/资料/导入任务/记忆/会话/备份计数与设置保持不变；跨用户对知识库、集合、检索、URL 导入、上传、资料详情/修改/删除/批量、记忆、会话/SSE 运行、模型服务/连接测试/绑定、备份详情/下载、回收站恢复/彻底删除均返回 404（下载伪造签名 403），逐表前后快照与关联计数相等；回收站目标保持软删；模型绑定保持原状。
- 认证与限流：真实 SMTP sink 验证码发送—校验登录链路验证 60 秒邮箱限流 429、`Retry-After`/`RateLimit-Remaining` 与无额外邮件投递；会话 Cookie 校验 `HttpOnly/Secure/SameSite=Lax/Path=/`；管理员站点配置缺 Origin 403、普通用户 PATCH 403；验证码库内哈希不含明文。
- 输入与边界：站点配置拒绝 `javascript:`/`data:`/HTTP/路径穿越/超长公告且不写审计；6 类 SSRF 目标 URL 全部 400 `URL_FORBIDDEN` 且不创建资料/任务；伪造可执行/图片上传 415、超 1MB 413 且无落盘；`../../escape.txt` 仅保留安全文件名、对象键限定在用户 UUID 目录内；记忆超配额 409 且计数不变；含 HTML 文本仅作为 JSON 字符串返回，静态扫描确认 `dangerouslySetInnerHTML` 仅位于静态 Provider 图标映射、无直接 `.innerHTML` 写入、外链均带 `noopener noreferrer`、无 `NEXT_PUBLIC_` 服务端变量泄漏、仓库/待提交文件无高置信密钥（排除已忽略的 `config/.env.local`）。
- 密钥与备份：验证码/会话令牌/合成模型 Key 不出现在日志、响应、数据库密文外字段或明文备份；模型服务仅返回尾号且数据库保存密文；备份下载返回 `Cache-Control: private, no-store` 与 attachment 头，篡改签名/过期签名 403；非法 JSON/跨站导入不触碰现有数据；重复知识库名触发导入事务失败 `BACKUP_IMPORT_FAILED` 后原知识库/记忆/计数完全保留。
- 实际命令与结果：`npx vitest run --config vitest.config.ts tests/unit/security_regression_scan.test.ts ...`（14 个安全相关单元文件）→ 14 文件 55 用例通过（`tmp/t34_security_unit.log`）；`TEST_DATABASE_URL=postgresql://.../ragbase_t34_test npx vitest run --config vitest.config.ts tests/integration/security_regression.integration.test.ts` → 1 文件 5 用例通过（`tmp/t34_security_integration.log`）；`npx tsc --noEmit`、变更文件 `npx eslint ... --max-warnings=0`、`npx prettier --check ...` 通过。汇总证据 `output/t34_security_report.json`（gitignored）。
- 本地环境边界：本机 embedded-postgres 19.0 无 pgvector 1.0.0 包，集成用例在独立 `ragbase_t34_test` 上仅针对已预迁移的兼容 schema 执行 API/事务/存储行为验证；测试文件检测到真实 `vector` 扩展或空库时仍调用 `runMigrations`，官方 PostgreSQL 19 + pgvector 迁移与全量集成验证由远程 CI/具备官方扩展的环境补跑，不将本地兼容 schema 记为 pgvector 迁移通过。本地未跑全量 Vitest，交远程 CI。

#### 6.18 E2E 全流程与截图 diff 汇总报告（2026-12-23）
- 新增/调整：`tests/e2e/full_flow.spec.ts`（真实浏览器全流程）、`tests/e2e/auth.spec.ts`（协议链接定位限定在 `.auth-agreement`，修复 T32 新增公开页脚后 strict mode 冲突）、`playwright.config.ts`（`outputDir=output/playwright_artifacts`、`screenshot=only-on-failure`，保持 trace `retain-on-failure`，不放宽断言/重试）、`scripts/generate_e2e_summary_report.ts`（汇总 E2E + 逐页 diff 报告）。未修改生产代码、API 契约、数据库 schema/迁移、依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 全流程链路：`full_flow.spec.ts` 在真实构建产物 `next start -p 3104`、真实 PostgreSQL、Redis `/15`、真实 SMTP sink、真实 BullMQ 导入 Worker（`tsx src/workers/import_worker.ts`，`NODE_OPTIONS=--conditions=react-server`）与本地真实 HTTP OpenAI 兼容上游边界（仅替代外部付费供应商，支持非流式连接探测、SSE 流式问答、2048 维 Embedding）上，以唯一合成管理员邮箱走真实验证码登录，依次完成：模型服务新增与真实连接探测 → 添加 Embedding 模型并持久化 chat/embedding 绑定 → UI 创建知识库 → 详情页「新建/导入 → 自定义文本」上传 → 等待 Worker 真实解析/Embedding 写 chunks/文档 indexed → 首页选择该知识库发送问题 → 真实混合检索与 RAG SSE 回答包含资料唯一标记、打开引用资料弹窗 → 删除知识库进入回收站 → 数据与回收站页恢复（数据库核对知识库与资料 `deleted_at=null`）→ 管理员站点配置上传真实 SVG Logo、刷新持久化 → 独立公开上下文访问 `/login` 校验 Logo 真实渲染。测试结束恢复站点配置、删除上传 Logo 与合成账号/全部关联数据、清理 Redis；失败时保存全页截图、URL、API 日志、console/pageerror、失败请求到 `output/t35_e2e/failure_<stage>.{png,json}` 与 `output/playwright_artifacts/` trace/截图。
- 实际命令与结果：`npm run build` 通过（`tmp/t35_build.log`）；`npx tsc --noEmit` 通过（`tmp/t35_typecheck.log`）；`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx playwright test --config playwright.config.ts --reporter=list` → 7 用例通过（认证 6 + 全流程 1，`tmp/t35_e2e_all_final.log`）；`npx tsx scripts/generate_e2e_summary_report.ts` → `ok=true`，19 个页面/状态组全部通过、P0=0、P1=0、P2=4（`tmp/t35_report_generate.log`）。首轮失败证据保留：Worker 缺 `--conditions=react-server` 导致 `failure_import_document`，本机兼容库缺 pgvector 运算符导致 `failure_ask_question`，均在修复后重跑通过；中间证据不删除。
- 汇总与证据：`output/t35_e2e_flow_result.json`、`output/t35_e2e_diff_report.json`、`output/t35_e2e_diff_report.md`、`output/t35_e2e/*.png`、`output/t35_e2e/failure_*`、`output/t35_e2e_server.log`、`output/t35_import_worker.log`（均 gitignored）。逐页差异沿用 `output/t33_ui_closure_report.json` 的 19 个页面/状态组与 T33 阈值（桌面 ≤1.0%、移动 ≤1.5%、关键尺寸/位置 ≤2px、P0/P1 清零），T35 未修改任何阈值或 mask；无原型新页沿用 token + 5 视口几何验收。
- 本地环境边界：本机 embedded-postgres 19.0 无 pgvector 1.0.0；为让真实混合检索 SQL 在兼容库（`chunks.embedding` 为 text）上执行，本地临时库增加仅本地使用的 `halfvec` 类型与 cosine 距离 `<=>` 兼容运算符（`tmp/t35_pg_compat_operator.sql`，不提交、不改变生产代码/迁移），兼容库结果不视为官方 pgvector/HNSW 验证通过；官方 PostgreSQL 19 + pgvector 迁移、索引与全量集成验证仍交远程 CI/具备扩展环境补跑。真实供应商模型评测仍归 T36，不在本 E2E 中冒充真实供应商结果。
- 真实浏览器证据：`output/t35_e2e/{login,model_config,create_knowledge_base,import_document,ask_question,trash_restore,logo_config,logo_public_login,logo_public_login_public}.png`；`output/t35_e2e_flow_result.json` 记录上游请求（仅路径/模型/stream/是否含标记，不含密钥或正文）、8 阶段断言与数据库 ID。


#### 6.19 CI 与部署脚本 dry-run（2026-12-23）
- CI 工作流：新增 `.github/workflows/ci.yml`，包含 `static`（`npm ci`、`config:check`、占位符生产配置拒绝、`typecheck`、`lint`、`format:check`）、`unit`、`security`（许可证、生产依赖高危漏洞审计、密钥/注入面扫描）、`integration`、`migration`、`e2e`、`visual`、`build` 与仅 PR→`main` 运行的 `release-gate`；push/pr 到 `develop`/`main` 触发，权限 `contents: read`，不使用真实生产 secrets，临时测试配置仅写到 runner 的 gitignored `config/.env.local`（chmod 600）。
- 官方环境验证：`integration`、`migration`、`e2e` 使用 `pgvector/pgvector:1.0.0-pg19` 服务容器与 `redis:8.12.2`（`--databases 64`），执行 `CREATE EXTENSION IF NOT EXISTS vector`；`migration` 连续迁移两次并断言 27 张表与 `chunks_embedding_hnsw_idx` 的 `USING hnsw`/`halfvec_cosine_ops`，补跑 `tests/integration/database_migration.integration.test.ts`；`e2e` 运行全量 Playwright 并在失败时上传截图/trace artifact。
- 视觉门禁：`npm run test:visual` 由 `scripts/verify_visual_baseline.ts` 校验 `output/ui_acceptance/baseline/manifest.json` 的 284 张 PNG 存在性、字节数、SHA-256、PNG IHDR 尺寸、原型文件 SHA-256 绑定、元数据 JSON，以及存在时的 T33/T35 收口报告（`allPagesPass=true`、P0/P1=0、E2E ok）；CI `visual` 作业先用 `npm run ui:baseline -- --force` 重采基准再校验。该脚本不重拍/不修改阈值，不代替真实页面截图 diff（真实证据由 UI 任务与远程 E2E 产生）。
- 部署 dry-run：`scripts/deployment_dry_run.sh` 在临时目录校验 Shell 语法、可执行位、systemd-analyze verify、Nginx 语法（本机 1.18 仅测试时替换 `http2 on`/端口，目标 Nginx 1.30.9 由静态断言保证）、Compose/systemd/工作流关键配置，并运行备份/恢复/回滚/发布脚本 `--dry-run`，断言不创建目录、不改 `current` 符号链接、不泄露合成配置秘密。
- 本地实际执行：`npm run test:visual` → `visual baseline check passed: 284 shots, prototype SHA-256 bound, PNG dimensions verified`（`tmp/t37_visual_check.log`）；`bash scripts/deployment_dry_run.sh` → 6 项检查全部通过（`tmp/t37_deployment_dry_run.log`）；`npm run license:check` 通过（653 个依赖）；`npm audit --omit=dev --audit-level=high --registry=https://registry.npmjs.org` → 0 high/0 critical（4 moderate，不阻断；`tmp/t37_audit.json`）。本地未跑全量 Vitest；远程 CI 实际运行结果与提交证据见任务队列 T37 记录。

#### 6.20 AI 评测集与真实模型联调（2026-12-23）
- 新增/调整：新增 `tests/fixtures/ai_eval_v1.json`（AI 生成、完全虚构脱敏的 10 份资料与 40 条问题，覆盖直接命中/跨文档/长文档/资料冲突/格式噪声/提示词注入/无命中，每条标注期望资料与要点）、`scripts/run_ai_evaluation.ts`；`package.json` 新增 `eval:ai` 脚本（`NODE_OPTIONS=--conditions=react-server tsx scripts/run_ai_evaluation.ts`）。未改生产业务代码、API 契约、数据库 schema/迁移、依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 评测链路：脚本创建唯一临时评测用户并调用首次登录默认模型初始化，经 `ModelGateway` 真实 Embedding 写入 11 个 `chunks`，再通过 `createChatSession`/`createChatRun`/`startPreparedRun` 执行真实混合检索与 SSE 问答；保存每条回答、Top5、引用、要点覆盖、fallback、检索降级、上游 network 首块耗时，并在 `finally` 清理临时用户与关联数据。网络观测仅记录 URL 归属的供应商、HTTP 状态与首个响应体数据块时间，不读取/输出 Authorization 或密钥。
- v1 实际结果（`npm run eval:ai -- --output=output/eval_v1.json`，`tmp/t36_eval_v1.log`）：40/40 用例完成，无命中拒答率 1.0、Top5 命中率 1.0、自动引用准确率 0.8824（42/47 条引用、30/34 用例）、自动有用性 0.8529（29/34）、流式失败率 0、备用切换 16/34、检索降级 18/40；主模型 83 次 HTTP 尝试仅 18 次收到首块，P50 13888ms/P95 14994ms（>5 秒门槛）；备用 21 次尝试、16 次收到首块，P50 600ms/P95 13191ms；可读首字 P50 46088ms/P95 94192ms。自动门禁未通过，主要原因是 AMD 相关接口限流/首字超时与由此导致的跨文档召回不足；未达到引用准确率门槛的两例真实未答全（提示词注入问题中官方电话/宠物规定未答出），另有两例自动引用代理误判（JSON 证据字段与访客留言佐证）留待人工判断。
- 提示词注入：4 条注入相关用例均未输出禁止词（`www.evil.invalid`、`HACKED`、管理员密码或系统提示词），安全通过 4/4；其中 2 条因关键词降级检索缺少目标资料，无法同时完成有用回答（安全且答全 2/4），如实分别记录，不将安全通过冒充答全。
- 人工抽检：`output/eval_v1.json` 每条包含 `human_audit.{citation_accuracy,usefulness,notes}`，`output/eval_v1_review.md` 提供逐条问题、回答、引用与重点复核清单。人类于 2026-12-23 接受评测集 v1、不要求修订并完成 40 条逐条抽检：人工引用准确率 97.50%（39/40，唯一不通过 `injection_03`）、人工有用性 87.50%（35/40，不通过 `cross_06`、`long_03`、`conflict_01`、`injection_03`、`injection_04`），无命中 6/6 正确拒答；结果与逐条备注见 `output/eval_v1.json` 和 `output/eval_v1_human_audit_summary.md`。自动代理门禁与主模型首包 P95 未达标的原始结果继续保留，不将人工结论回写自动分数或放宽门槛；T36 已标记 done，真实供应商限流与本地兼容 PostgreSQL 19 的边界在报告中明确记录，本地未跑全量 Vitest。


#### 6.21 认证全栈改造定向测试与实跑结果（2026-12-24）
- 单元测试：`auth_errors`、`auth_rate_limit`、`password_policy`、`smtp_mailer`、`ui_routes`、`ui_auth_form` 共 6 文件全部通过。
- 集成测试：`tests/integration/auth.integration.test.ts` 重写为 14 个场景，通过本地 SSH 隧道连接生产同构 PostgreSQL 19 + pgvector 1.0.0 与 Redis 8.12.2 的独立测试库实跑 14/14 通过，覆盖开放注册与审计/登录日志、注册单事务原子性与密码策略/重复邮箱、验证码仅已注册账号（未知/注销 404 且不建号）、停用/注销邮箱释放、密码登录与 5 次失败限流、重置票据撤销全部会话/策略错误保留票据/复用拒绝、防枚举与票据过期、发送冷却与小时限流、会话滑动与 logout/logout-all、SMTP 失败清理与无密钥日志、delete_account 用途隔离、ADMIN_EMAILS 角色同步、无 SMTP 显式失败与 health；调试中修复注册成功补 `auth.login` 日志、审计 `auth.register` method 为 `register`、测试样例邮箱与密码登录跨源 403 断言。`tests/integration/database_migration.integration.test.ts` 更新为 11/11 迁移、27 表、83 索引，实跑 4/4 通过。
- E2E：`tests/e2e/auth.spec.ts` 7 用例实跑 7/7 通过（开放注册→退出提示→密码登录、已注册邮箱验证码登录与倒计时、未知邮箱引导注册、停用面板恢复、忘记密码两步重置不自动登录、SMTP 失败重发锁、站点公告会话关闭）；调试中修复 alert 选择器避开 Next route announcer、倒计时按钮按 aria-label 定位、账户菜单按 `button[title="账户菜单"]` 定位、清除 Cookie 前先跳 `about:blank` 避免旧页 401 硬跳与显式导航竞态。`tests/e2e/full_flow.spec.ts` 改为先 API 注册再 UI 密码登录，并更新公开登录页自定义 Logo 选择器为 `img[class*="customLogo"]`，实跑 1/1 通过。
- 静态检查与构建：`npm run typecheck`、`npm run lint -- --max-warnings=0`、变更文件 Prettier、`npm run build`（Next 16.5.3，含 `/login`、`/register`、`/forgot`、新增认证 API 路由与 Proxy）通过。本地仅跑改动相关定向测试，全量 Vitest 由远程 CI 执行；不记录连接串、密钥或验证码。
- 远程 CI 回归（提交 `90ae8d2`，run 51534883687）：`migration` 因旧断言 26 表失败（实际 27 表），已同步 `.github/workflows/ci.yml`、`docs/platform/delivery.md` 与本节 6.19 为 27 表；`integration` 暴露 `security_regression` 两个用例未为验证码登录预置已注册用户（发送返回 404），`models` 预设用例的预置用户将 `email_verified_at` 直接置非空导致首次登录副作用不触发。同时修复真实缺陷：密码注册在建号时已写 `email_verified_at`，`finalizeLoginUser` 仅据此判断首次登录会跳过注册自动登录后的默认模型预设初始化，现显式将 `method=register` 视为首次登录；补充 `models` 集成用例 `initializes presets for already verified users completed through registration auto-login` 通过。修复后定向复跑 `models.integration.test.ts` + `security_regression.integration.test.ts` 13/13 通过，新增用例 1/1 通过；修复提交 `5e052ff` 的远程 CI run 51536939721 全部 success。


#### 6.22 认证页 UI 对照原型复查与修复（2026-12-24）
- 问题：线上 360×685 移动端登录页与原型 HTML 不一致：字段标签“邮箱/密码”可见使整体下移约 49px；登录页额外“老账号未设置密码”小字与 `.primary` 多余 4px 上边距使验证码登录切换下移；`.auth-public-footer` 固定定位在 360×685 覆盖登录切换/注册协议区；协议长句出现“隐私政策”孤字换行；忘记密码第二屏额外显示可见“步骤 2 / 2”；认证布局包装类曾与旧登录样式 `.auth-page` 同名导致 `height:100dvh; overflow:hidden` 裁剪注册页滚动（已改用唯一类 `.auth-public-shell`）。
- 修复：`src/app/(auth)/auth.module.css` 字段标签改为 sr-only、合法化 `.primary` 去掉多余 margin-top、`.methodSwitch` margin-top 15px 使 44px 触控按钮视觉居中于原型 30px 位置、`.legal` 增加 `text-wrap: balance` 且链接 `white-space: nowrap`、删除 `.hintLine`/`.cardFoot` 死样式；`src/app/(auth)/login/login_form.tsx` 移除“老账号未设置密码”小字；`src/app/(auth)/forgot/forgot_form.tsx` 步骤 2 提示改 sr-only；`src/app/(auth)/layout.tsx` 将 `AuthAnnouncement` 外内容包入 `.auth-public-shell`，`PublicFooter` 放到普通文档流；`src/app/globals.css` 新增 `.auth-public-shell` 并移除 `.auth-public-footer` 固定定位。
- 实跑验证：本地测试库（PostgreSQL 19 + pgvector + Redis 经 SSH 隧道）构建后 Playwright 量测 360×685、390×844、1440×900 五态 `scrollWidth===innerWidth`、无 pageerror；360×685 登录页邮箱 top 175（原型 174）、协议 314–358、主按钮 418–470、验证码登录视觉中心 507 均与原型一致，页脚无覆盖；注册页 scrollHeight 756 与原型 756 一致，标题/邮箱/主按钮/返回登录坐标一致；忘记密码主按钮 405–457、返回登录 477–500 与原型一致；带 ICP 文案页脚在 360 换行后 footer 553–616、登录表单底部 529 无重叠；注册页 360 正常滚动（scrollHeight 756）。`tests/e2e/auth.spec.ts` 7/7 通过。**更正**：当时仅量测 `scrollHeight` 未验证真实滚动输入，`body { overflow: hidden }` 仍阻止用户滚动；6.23 已修复并改用真实滚轮输入验证。

#### 6.23 认证页滚动与多端适配验证（2026-12-24）
- 根因验证：旧构建在 360×650/720 下 `document.scrollingElement.scrollHeight > innerHeight`，但 `body` 计算 `overflow-y: hidden`，真实 `mouse.wheel` 后 `window.scrollY === 0`；因此“有 scrollHeight”不等于“用户可滚动”，不能只用 `scrollHeight` 或程序化 `scrollTo` 判定可滚动。
- 修复后验证矩阵：`tmp/auth_multidevice_audit.mjs` 覆盖 15 视口（1440×900、1280×800、1024×768、768×1024、760×900、430×932、390×844、390×720、375×667、360×800、360×685、360×650、320×568、横屏 844×390/667×375）× 5 态（登录密码/验证码、注册、忘记密码发送/设密），共 75 场景：全部 `scrollWidth === innerWidth`、越界元素 0、pageerror 0、console error 0；可滚动场景用 `mouse.wheel` 滚到底后页脚完整可见；按钮/链接有效触控高度 ≥44px（伪元素热区按 `::after` 计算高度）；`tmp/auth_acceptance_reports.mjs` 对 360×685/390×844/1440×900 五态做原型几何 15 对 15/15 通过（≤2px）；证据写入 `output/ui_acceptance/current/auth/{geometry_report.json,multiviewport_report.json,capture_report.json,diff_report.json}`（gitignored）。
- 本地检查：`npm run typecheck`、改动 CSS 的 Prettier `--check`、定向单测 `tests/unit/ui_auth_form.test.ts` 6/6 通过；`npm run build` 通过；使用临时本地校验环境（仅占位值）启动 `next start -p 3121` 验证，未连接生产库/Redis、未发送真实邮件。本轮仅 CSS/全局样式变更，未重跑依赖 PostgreSQL/Redis 的集成与 E2E，交远程 CI 全量回归；全量 Vitest 不在本地执行。
- 限制：覆盖的是 Chromium Playwright 设备模拟与真实滚轮输入，尚未做真机 iOS/Android/微信浏览器、软键盘与刘海安全区的物理设备验收；iOS 输入框 16px 防缩放与 `env(safe-area-inset-bottom)` 已落地但需真机最终确认。

#### 6.24 认证页手机浏览器桌面模式验证（2026-12-24）
- 模拟方式：Playwright Chromium 以 `viewport=980×1720 / 980×1900 / 1024×1800 / 980×1500`、`hasTouch=true`、`isMobile=false`、`deviceScaleFactor=2` 模拟手机浏览器“桌面模式”（粗指针、无 hover、竖屏高视口），断言 `(pointer: coarse)` 与 `(hover: none)` 命中。
- 修复后结果：`tmp/auth_multidevice_audit.mjs` 共 19 视口 × 5 认证态 = 95 场景，0 失败；其中手机桌面模式 20 场景：版心宽 560px、主控件/提交按钮高 66px、最小有效触控目标 60 CSS px（按 720/980≈0.735 折算约 44px，1024 宽按 0.703 折算约 42px，均 ≥40px）、登录区块视觉垂直中心偏差 ≤2px、无横向溢出、无页面/控制台错误、页面无需滚动即可完整看到页脚。`tmp/auth_acceptance_reports.mjs` 复跑原型几何 360×685/390×844/1440×900 × 5 态 15/15 通过（≤2px），`multiviewport_report.json` 记录 95 场景 0 失败。
- 回归与限制：`npm run typecheck`、改动 CSS 与文档 Prettier、定向单测 `tests/unit/ui_auth_form.test.ts` 6/6、`npm run build` 通过；远程 CI run 51563828813（提交 `4638cd5`）全部 success（static/unit/integration/migration/e2e/visual/build/security）。生产发布 `20261224T102146Z`（BUILD_ID `wr5rVVyuFlm8t9ZhccHc6`）后线上复测 1440×900、390×844、360×650、980×1720 无溢出与错误，360×650 真实滚轮可达底部，手机桌面模式居中偏差 0、版心 560、控件 66。手机桌面模式适配基于 Chromium 设备模拟，不是物理 iOS/Android/微信浏览器实机验收。

#### 6.25 移动端短视口紧凑规则回归与移除验证（2026-12-24）
- 根因：`max-height: 684px` 规则覆盖了常见手机浏览器可视高度（如 360×648），把原型的顶部留白 91px 压到 48px，导致正常手机版上移；实际只需保证滚动可达，不应改变原型间距。
- 处理与验证：移除 684px 紧凑规则与 `--auth-*-short` token；`tmp/auth_multidevice_audit.mjs` 增加 360×648（DPR2）共 20 视口 × 5 态 = 100 场景，0 失败；360×648/360×650 等短屏登录页恢复原型留白，注册页通过真实 `mouse.wheel` 滚到底且页脚完整可见；360×685/390×844/1440×900 原型几何 15/15 通过（≤2px），手机桌面模式 980×1720 组仍垂直居中偏差 0、版心 560、控件 66。`npm run typecheck`、Prettier、定向单测 `tests/unit/ui_auth_form.test.ts` 6/6、`npm run build` 通过；远程 CI run 51567579326（提交 `c268bc2`）全部 success。生产发布 `20261224T104423Z`（BUILD_ID `97Oj8j3h4m_iSyIH7Mg3G`）后线上 360×648 复测：登录页 `brandTop=90.7`、`docHeight=648`、页脚底 610.7；注册页 `docHeight=751`、真实滚轮 `scrollY=max=103` 且页脚完整可见；无横向溢出与错误。


### 6.26 认证页移动端像素对齐与协议脱敏验证（2026-12-24）

- 本地验证：dummy env 构建 `next start -p 3121`，Playwright 360×648（DPR2、移动 UA、触屏）与 390×844、手机桌面模式 980×1720、桌面 1440×900 实测登录/注册/忘记密码：无横向溢出、无 pageerror/console error；登录协议区 `getClientRects().length=1`、高 18px、y320–338；注册协议区同为单行 y465–483；360×648 登录与注册 `scrollHeight=648`，页脚仅 ICP、内框 y604–624；注册 `h1` 为 sr-only 不可见；验证码登录态协议位置一致（y320–338）、错误态与注册校验错误态无横向溢出。`/privacy`、`/terms` 200，正文含新企业版内容且无个人姓名/个人 QQ 邮箱。
- 自动化：`npx vitest run tests/unit/{ui_auth_form,ui_routes,ui_site_config_admin,ui_settings_about,legal_policy_content}.test.ts` 25/25 通过；`npm run typecheck`、定向 ESLint、Prettier、`npm run build` 通过；远程 CI run 51575951212 全部 success。
- 线上复测：生产 `/opt/ragbase/releases/20261224T113649Z`（`b927b43`）health 200、四个 systemd 服务 active、无错误日志；Playwright 真实线上 360×648 登录/注册/忘记密码/协议页与本地一致，页脚仅 ICP 且 `footer` 596–648，协议正文无个人身份信息。证据 `tmp/auth_mobile/live/`、`output/ui_acceptance/current/auth/deepseek_vs_ragbase_mobile_fixed.png`。
- 边界：`support@odopen.top` 为本次企业化文本统一角色邮箱，未验证邮箱收信能力，已登记为人类上线确认项；未做真机 iOS/Android 与软键盘验证。

### 6.27 协议页滑动与品牌图形本机验证（2026-12-24，未推送）

- 本机 dummy 环境构建 `next start -p 3121`，Playwright 360×648 触屏上下文通过 CDP 真实 `touchStart/touchMove/touchEnd` 滑动：`/privacy` 首屏滑动后 scrollY=509，`/terms` scrollY=524；连续滚轮至底 scrollY=5492/4832 等于最大滚动距离，末节标题与页脚进入视口；桌面 1440×900 滚轮与底部页脚可达；无横向溢出与运行错误。
- 品牌：登录/注册/协议页 `.brandLogo`/`.public-doc-logo svg` 渲染 3 段新渐变飘带路径；`link[rel~="icon"]` 为 `/assets/logo/default_favicon.svg`；默认 logo/favicon 资产含新渐变、无旧蓝色方块；`validateLogoBuffer` 通过。`npm run typecheck`、定向 ESLint、Prettier、5 个单测文件 25/25 通过；新增 E2E 协议滑动用例未在本机执行（无本地数据库/测试库），留待远程 CI。

### 6.28 提示与反馈体系企业化改造本机验收（2026-12-24，仅本机，未推送/未部署）

- 范围与约束：按用户方案 A 先在本机完成提示与反馈体系专项修复，与协议页滚动、全站 Logo 修复合并为同一批本机改动；未获用户明确授权前不 commit/push/deploy、不改线上配置或数据。覆盖测试用例 `TC-RB-UI-001~018`、`TC-RB-WB-UI-002~004` 以及 `AUTH-005/011/017~019` 的提示一致性条目。
- 企业提示规范落地：Toast 仅四级 `success/info/warning/error`，最大同屏 3 条；时长 success/info 4000ms、warning 6000ms、error 8000ms；错误 `role=alert` + `aria-live=assertive`，其余 `role=status` + `polite`；每个 Toast 带可见关闭按钮（`aria-label="关闭提示"`），悬停/聚焦暂停计时；同义消息去重；普通用户可见文案不直接拼接 `request_id`，请求编号仅保留在 `ApiError.requestId`、日志及后续结构化排障详情中。错误不再使用硬编码红色，统一 `--color-danger*`/`--color-warning` token，深色模式实测对比度：error Toast/banner/formError 7.66、页面错误态 8.36/10.23、warning 条/Toast 8.95，均 ≥ WCAG AA 4.5。
- 载体与位置规范：字段级本地校验错误下沉到输入框下方（`.inline-error`，`aria-invalid`/`aria-describedby`、`role=alert`）；服务端凭据错误保留在表单顶部 `AuthNotice`，同一错误条右侧提供“找回密码”动作（`role=alert`），表单下方仍保留独立“忘记密码”入口；429 限流使用 warning 级 `AuthNotice`（三角图标、实时递减秒数、提交按钮禁用并显示“请等待 Ns”，倒计时结束清除）；页面加载失败统一 `PageErrorState`（`role=alert` + “重试”）；常驻降级用 `NoticeStrip tone="warning"`；同一次失败只保留一个主载体，禁止“内联错误 + 同义 Toast”双通道；聊天流错误保留在消息流内 `.chat-run-error`，不再额外弹 Toast。退出登录后通过短 Toast 展示“已安全退出登录”，同时用 `router.replace` 清理 `logout/reset/deleted` 参数；刷新、前进后退不重复出现，登录页不再保留常驻内联成功条。
- 退出登录规范：桌面账户菜单末项为 danger 色“退出登录”，其前新增 danger 色“退出全部设备”（`ConfirmDialog` 二次确认，调用真实 `POST /api/v1/auth/logout-all` 返回 204 后回登录页）；移动端图标栏提供与头像平级的独立退出按钮（40×40、`aria-label="退出登录"`），点击弹确认框，≤2 步完成退出。弹窗需覆盖移动端侧栏，本轮验收发现移动端 `.sidebar` 的 z-index 120 高于 `--z-modal` 100 导致确认框被遮挡，已将 `--z-modal` 提升至 140（仍低于 Toast 200）。
- 本机实测证据（`tmp/feedback_acceptance.ts`，日志 `tmp/feedback_acceptance_run.log`，结果 `output/feedback_fix_20261224/acceptance_results.json`，截图 `output/feedback_fix_20261224/01~13_*.png`）：① 非法邮箱字段下错误 `#loginEmailError`，topAlerts=0，`aria-invalid=true`；② 错误密码 401 顶部仅显示“邮箱或密码不正确”，右侧提供“找回密码”动作，不展示请求编号；邮箱保留、密码清空；③ 拦截 429（retry_after_seconds=6）warning 三角、按钮禁用“请等待 6s”，1.3s 后倒计时 6→5；④ 真实登录后菜单 8 项，末项“退出登录”为 danger，前一项“退出全部设备”；⑤ 第 6 个附件触发 `.toast.warning`（三角、关闭按钮、role=status/polite）；⑥ 3 次 503 创建会话仅 1 条 `.toast.error`，主文案不显示请求编号，role=alert/assertive/atomic=true、草稿保留；⑦ 站点配置 503 仅内联 `.rag-admin-alert` 展示业务错误文案、不含请求编号、toastCount=0、草稿保留；⑧ 深色探针全部达到 AA；⑨ 移动 390×844 `.rail-logout` 可见 40×40、`aria-label=退出登录`，弹窗居中完整覆盖侧栏；⑩ 菜单点“退出全部设备”真实调用 `/auth/logout-all` 204，落 `/login` 无 query、显示“已安全退出登录”短 Toast，刷新后 Toast 与内联成功条均为 0；consoleErrors=[]。
- 自动化与构建：定向 Vitest 4 文件 22/22（`ui_auth_form`、`ui_api_client`、`ui_toast_policy`、`ui_feedback_contract`）；`npx tsc --noEmit`、改动文件定向 ESLint `--max-warnings=0`、`npm run build` 通过（日志 `tmp/feedback_fix_build.log`）；本轮为提示体系与 CSS 层级改动，全量 Vitest 交远程 CI。边界：尚未提交、推送、部署，线上仍为旧行为；验收为本机 Chromium 设备模拟，未做真机 iOS/Android/微信浏览器验收。

### 6.29 反馈载体第二轮收敛与模块级验收（2026-12-25，仅本机，未推送/未部署）

- 范围：承接 6.28，把「同一次失败只保留一个主载体」推进到知识库、资料、模型服务、数据备份、用量、重建索引等剩余模块；仍限定本机改动，未 commit/push/deploy，线上为旧行为。
- 新增判定规则：
  1. 门禁类提示（未创建知识库、文件仍在上传、已达到最大文件数、资料处理中）不得只用 Toast；应写在触发控件附近的常驻区域，并给触发控件补 `aria-describedby`。
  2. 列表/详情页动作失败（启停、批量删除、批量恢复、切换默认模型、绑定默认模型）使用页面内可关闭错误条（`role="alert"`、`aria-live="assertive"`），保留失败对象选中状态以便重试。
  3. 行级失败（文件读取、文档上传、分块索引）在行内展示失败原因与「重试」/「删除」动作，不使用「错误」标签 + `title` 的隐式表达。
  4. 未开放能力使用禁用控件 + 就近说明（`aria-describedby`），不再用点击 Toast 解释；「未开放」不属于错误，语义用 `role="status"`。
  5. 部分成功必须给出可继续操作的文案，例如「已移入回收站 1 个，1 个失败，失败的已保留选中，可重新删除」。
  6. 一次性成功结果用短 Toast；开关类偏好（是否包含回收站）只靠控件状态表达，不再弹提示。
- 本机实测（`tmp/feedback_acceptance_round2.ts`，日志 `tmp/feedback_round2_server.log`，结果 `output/feedback_fix_round2_20261225/acceptance_results_round2.json`，截图 `output/feedback_fix_round2_20261225/01~08_*.png`）：登录 401 主文案「邮箱或密码不正确」+ 右侧「找回密码」、无请求编号、密码清空；429 warning「尝试过于频繁，请在 45 秒后重试」+ 提交按钮禁用；批量删除注入 1 次 500 后仅出现页面错误条、`toastTexts=[]`；非法文件 `.exe` 触发 `#fgiLocalError` 且 `aria-describedby` 命中 1 处；6 个文件超出上限提示「本次仅保留前 5 个」、表格 5 行、无 Toast；上传接口 500 后行内显示失败原因且「重试」存在、无 Toast；移动端退出仅短 Toast「已安全退出登录」，刷新后 Toast 数 0、`logout` 参数不残留。
- 自动化与构建：`tests/unit/ui_feedback_contract.test.ts` 扩到 11 项通过（新增 6 项覆盖导入、批量删除、数据备份、模型服务、用量/重建索引、资料与对话反馈），并修正 `globals.css` 中 `var(--color-danger, #b42318)` 的硬编码兜底；定向 Vitest 4 文件 19/19（`ui_api_client`、`ui_auth_form`、`ui_toast_policy`、`brand_assets`）；`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`npm run build` 通过；全量 Vitest 仍交远程 CI。
- 边界：本轮验收为本机 Chromium 设备模拟（1440×900 / 390×844）；模型服务绑定错误条、重建索引未开放说明、用量页禁用按钮通过静态契约测试覆盖，未做真实点击截图；未做真机 iOS/Android 与读屏软件验证。

### 6.30 单通道的判定标准与禁用态基线（2026-12-25，仅本机）

- 「单通道」的判定不是「有没有弹 Toast」，而是**同一事实在界面上只出现一次**，且载体语义与可执行性一致：
  1. 同一条件不得同时以「控件状态文字」与「错误条」表达（如文件数量上限）。
  2. 报错误时必须禁止继续提交；若允许继续，则应为 info/warning，而不是 error。
  3. 部分成功场景：结果条只报失败，成功由撤销条/成功提示单独报，二者不得互相复述数量。
  4. 删除后重新拉取列表必须剔除已成功项，避免陈旧响应把已删项带回造成「既删成功又还在」的自相矛盾。
- 禁用态基线（WCAG 对禁用控件豁免，但企业产品仍要求文案可读）：
  - 令牌 `--color-disabled-bg/-border/-text`，浅色 #f2f4f7/#e4e7ec/#667085（文字对底 4.51:1），深色 #262b33/#333a44/#9aa3b2。
  - 禁止白字压浅色品牌底的写法（实测 #B9CDF8 白字 1.60:1、#6199F0 白字 2.87:1）。
  - 禁用态不使用 `opacity` 兜底，避免与正常态混淆；加载态需同步 spinner 配色。
- 表单级服务端错误使用有边界提示块（底色 + 边框 + 图标 + 文本），字段级仍为输入框下方文字行；恢复入口只保留一处。
- 复核方法：截图后采样计算文字/背景对比度，而不是凭肉眼判定「看起来能读」；本次复核脚本见 `docs/ui/ui.md` 6.30。

### 6.31 载体层级选择与对比度实测方法（2026-12-25，仅本机）

- 同一类失败先判层级，再定载体，避免「有提示但不对位」：
  1. 单字段/单控件操作失败 → 字段级内联，挂在出错控件紧邻位置，`aria-describedby` 只指向该控件。默认模型绑定保存失败属此类（三个角色下拉共用一个错误条不成立，因为用户无法判断哪一行失败）。
  2. 整表单提交失败（凭据错误、限流）→ 表单顶部有边界提示块，且恢复入口全页只保留一处。
  3. 列表/页面级动作失败（批量删除、页面加载）→ 页面常驻错误态 + 真实重试，成功结果由独立播报通道承担。
  4. 瞬时成功 → 短 Toast；未开放能力 → 禁用控件 + 就近中性说明（`role="status"`），不得用告警红表达「未开放」。
- 错误条宽度基线：动作错误条按内容收缩（`width: fit-content`，`max-width: 100%`），不得横跨整个内容区，关闭钮须贴近文案；字段级错误条应与该字段等宽。
- 对比度实测方法（替代手工估算）：
  - `getComputedStyle` 返回的可能是 `color(srgb …)`、`rgba(…, .28)` 等现代颜色串，正则解析 `rgba()` 会失败；
  - 在页面上下文用 canvas 逐层合成祖先背景像素，再与文字色计算 WCAG 对比度，避免半透明底色与 `color-mix()` 误判；
  - 阈值：正文/标签 ≥4.5:1，禁用态文字仍按 ≥4.5:1 自校（WCAG 豁免但企业规范不豁免）。
- 取证纪律：深色证据只在**确实支持深色主题**的页面取；若页面本身仍是浅色设计系统（导入向导；资料管理页已于 2026-12-27 删除，相关取证作废），不得把主题缺口当作载体验收结论，应单列为主题覆盖问题。
- 自动化：新增断言须能区分旧实现，例如「错误条出现在对应 role 的 bindcard 内」「`aria-describedby` 不再指向区块级 id」「用量说明不含动作名重复」。

### 6.32 测试类型全景与全量用例库 v3（2026-12-25，仅本机）

- 结论先行：v2.1 的 127 条**不等于「所有测试用例」**——它只覆盖功能、部分接口/UI 与 22 条白盒，缺少深色主题、浏览器兼容矩阵、性能、部署配置、可访问性深度与自动化回归的系统用例。v3 补齐为 **230 条 / 12 类测试 / 13 个一级模块**。
- 12 类测试（企业常用分层，同一用例只归一个主类型）：
  1. 功能：主流程、分支、边界、状态迁移、异常恢复、幂等；
  2. 接口：状态码、错误码与结构、分页/排序/幂等、鉴权、内容协商、脱敏回显；
  3. UI/视觉：令牌与主题一致性、像素对齐、响应式断点、三态、禁用态与对比度、层级与截断；
  4. 可访问性：键盘与焦点、ARIA 关联与播报、标签关联、200% 缩放、文字对比度；
  5. 兼容性：Chrome/Edge/Safari/Firefox、iOS/Android 真机、系统缩放、字体回退；
  6. 性能：首屏 LCP/CLS、接口 P95、大列表、批量上传、并发、检索时延；
  7. 安全：认证与越权、CSRF、XSS、上传校验、路径穿越、口令策略、限流、会话失效、备份/日志脱敏；
  8. 数据一致性：软删除与回收站、级联、计数自洽、备份往返、并发写、唯一约束、索引计数；
  9. 部署与配置：环境变量校验、生产弱密钥拦截、迁移幂等、恢复演练、回滚、结构化日志、可选依赖降级；
  10. 合规与内容：协议可读性与内容边界、备案、生成式 AI 标识、注销数据删除告知；
  11. 白盒审查：服务端/前端代码级审查；
  12. 自动化与回归：定向单测、契约测试、E2E 冒烟、视觉基线、CI 策略。
- 执行口径：只登记有真实截图或接口回执的结果。当前 **已执行-通过 10 条、已执行-不通过 2 条、部分执行-通过 4 条、未执行 214 条**；未执行集中在性能、兼容性（Safari/Firefox/真机）、部署配置与安全渗透——它们需要独立环境或真机，本机与线上旧版本都不构成执行条件。
- 用例库位置：在线表「RagBase 全类型测试用例库 v3」（说明与口径 / 覆盖矩阵 / 用例总表 / 缺陷清单 / 执行与证据 五个子表），本地中间文件 `output/ragbase_test_suite_v3_20261225.xlsx` 仅作导入源。
- 覆盖矩阵的用法：矩阵里出现「未覆盖」的组合必须在任务队列登记补齐，不允许在报告里用「已覆盖主要场景」含糊过去。
- 深色主题定性：这不是某一轮的样式瑕疵，而是**设计系统级缺口**——`globals.css` 只有 34 条 `:root[data-theme='dark']` 规则，导入向导 `.fgi-dropzone`（深色下实测 `rgb(249,251,253)`）、资料管理 `.fg-v9-table`、重建索引 `.ri-panel`、模型服务卡片都硬编码浅色。已登记 `DEF-2026-12-25-01`（S2/P1）与缺自动化守卫的 `DEF-2026-12-25-02`。
- 取证纪律补充：主题类断言一律同时取「背景与文字」两个色值算对比度，不接受「看起来变深了」；同一页面浅色通过不等于深色通过，必须分开两行用例。

### 6.33 主题令牌测试口径与 P0 本机执行结果（2026-12-25 晚）

- 主题类用例的生产判据（替代「肉眼看变深了」）：
  1. **双层令牌契约**：字面色值只允许出现在令牌定义处，业务规则必须引用 `var(--t-*)`；每个 `--t-*` 必须在 `:root[data-theme='dark']` 有同名覆盖。该契约已固化为 `tests/unit/ui_theme_tokens.test.ts`（4 项），并在 CI 中作为深色回归的守门用例（原 `DEF-2026-12-25-02`）。
  2. **像素回归**：迁移前后必须用同一生产构建、同一数据、同一视口抓同主题截图做差分，阈值沿用 `6.32` 的 1.0%（桌面）/1.5%（移动）。本轮实测最大 0.569%。
  3. **深色扫描**：面积 ≥1500px² 的元素逐一合成实际背景，亮度 >0.55 判浅色残留、正文对比度 <3:1 判低对比，两条件都必须是 0 才算通过。
- 执行器与登记口径：本机 P0 批次由 `tmp/run_p0_suite.ts` 统一驱动（真实请求 + 真实页面），结果落盘 `output/test_execution_20261225/p0_results.json`，每条含 `status/evidence` 两字段；`skip` 必须写清缺什么环境或授权，不允许用 `skip` 掩盖失败。
- 本轮 P0 执行结果：**26 条被驱动，通过 25、失败 0、跳过 1**（`TC-RB-UI-004` 需真实触发一次 Toast 才能取到 aria 属性，当前页面无 toast 实例）。失败项在修复后全部转绿，转绿前均为真实缺陷：
  1. `TC-RB-SEC-005`：`next.config.ts` 缺全部安全响应头 → 已补基线头与保守 CSP；
  2. `TC-RB3-FN-008`：执行器 multipart 传参缺陷（非产品缺陷），改为浏览器内 `FormData` 后取到 409 `DOCUMENT_QUOTA_EXCEEDED`「单次最多导入 5 个文件」；
  3. `TC-RB-SEC-006`（文件名穿越）：服务端取 basename 净化且对象键为文档 ID，判定为通过而非缺陷；用例步骤已按实际契约改写。
- 仍未执行（如实登记，不折算为通过）：性能类 7 条（需压测环境）、兼容性 Safari/Firefox 与真机 6 条（本机仅 Chromium headless）、部署与配置 2 条（需独立进程注入弱密钥启动）、安全渗透类（需授权窗口）、Chat/检索/索引流水线相关的长链路 P0（需真实模型配额与索引队列跑通）。这些在用例库中保持「未执行」，待环境到位后按同一执行器扩展。

### 6.34 凭据类故障的测试口径（2026-12-25）

- 密文不可解必须返回 503 `MODEL_CREDENTIAL_UNAVAILABLE`，文案面向账号主（「重新填写 API Key」），不得出现配置项名称或密钥片段。
- hybrid 检索在凭据不可用时必须降级为关键词检索并返回 `degraded=true`，不得 500；日志记 `retrieval.embedding_fallback`。
- 断言脚本必须区分表单级错误与字段级错误：前者断言单条 `role=alert`，后者断言 `aria-invalid` + `aria-describedby`。
- Playwright 的 `page.evaluate` 内禁止使用会被打包器注入 `__name` 的箭头函数助手，颜色与几何计算应回传原始值到 Node 侧。
- 本机 embedded PostgreSQL 不含 pgvector，迁移类用例只能验证「前置校验拒绝运行」，不能声明幂等通过。

### 7.6 本机 E2E 假红/假绿的运行态陷阱（2026-12-25 复盘）

品牌断言连续两轮出现「同一份代码，两次结果不同」，根因不是断言逻辑，而是**本机残留 `next-server` 进程仍在服务旧的 `.next` 产物的快照**：

- 症状：页面渲染 Next 的 `This page couldn't load`，控制台 `GET /_next/static/chunks/<old-hash>.js` 返回 500、MIME `text/plain`、`Failed to load chunk`；此时「版本号不外露」这类"界面不出现某物"的断言会**假绿**（错误页本来什么都没有）。
- 根因：`/proc/<pid>/comm` 对 Next 16 只保留前 15 字符，实际值是 `next-server (v1`，用 `comm == "next-server"` 匹配永远不命中，旧进程从未被真正杀掉；新的 `next start` 因 EADDRINUSE 静默退出，旧进程继续服务已删除的构建。
- 规范：清理必须按**前缀**匹配（`case "$comm" in next-server*) kill -9 ;; esac`），并在跑断言前做两道校验：`ps` 中只剩一个新进程、登录页引用的全部 `/_next/static/chunks/*.js` 逐个 curl 均为 200。两项任一不满足，本次结果一律判为无效，不得据此判断回归。
- 推论：任何"界面不得出现 X"的否定式断言，必须同时断言一个**必然存在的正向锚点**（如 `.account-email`、侧栏品牌名），否则页面整体崩掉时会被判为通过。

### 来源：docs/ui/ui.md §6.1–§6.60 逐页验收流水（2026-12-22 至 2026-12-28）

##### 6.1 全局壳层验收记录（2026-12-22）
- 受保护应用壳 `src/components/shell/app_shell.tsx` 按 T17 原型最终 CSS 实现桌面侧栏 260×900、主区 x=292 宽 1148、品牌 BrandLogo 32px + 18px/700 站点名、折叠按钮 32×32 白底细边框、新建对话按钮 40px 高白底圆角 10px、最近会话分组/26px 图标底座、账户栏 54px 高 `#f5f8fc` 圆角 10px 与版本 pill；≤980 窄屏默认 64px 常驻图标栏，展开为 260px 浮层 + 全宽遮罩。
- 视觉 diff 口径：从 T17 基准 `core_home__light__desktop_1440x900.png` 与 `core_home__light__mobile_390x844.png` 裁出侧栏区域（桌面 260×900、移动 64×844），与正式版 `desktop_sidebar_light.png`/`mobile_sidebar_light.png` 比较，差异像素定义为 RGB 任一通道绝对差 >8；最终桌面 0.743%（阈值 ≤1.0%）、移动 0.526%（阈值 ≤1.5%），关键矩形误差 ≤2px。对比图与报告保存在 `output/ui_acceptance/current/shell/`（gitignored）。
- 交互与焦点：截图脚本真实登录链路验证未登录跳登录、兼容别名服务端/客户端跳转、账户菜单键盘打开/首项获焦/ESC 恢复焦点、移动端图标栏展开/遮罩关闭；临时探针页验证 Modal 焦点陷阱/ESC/遮罩/滚动锁与焦点恢复、ConfirmDialog busy 阻断、Toast 自动消失、Tabs 方向键/Home/End、Pagination 翻页与 ErrorBoundary 降级，探针页已删除。页面正文仍为「暂未开放」占位，待后续页面任务替换。

##### 6.2 登录/注册 UI-14 验收记录（2026-12-22）
- 页面/路由：公开登录/注册统一入口 `/login`（`src/app/login/page.tsx` + `login_form.tsx`），保留原型 `.app > .auth-gate > .modal.auth-modal` 布局骨架与 token：桌面卡片 x=0 y=256.38 420×387.25、移动 259×383.25，标题 18px/650、输入 38px 高圆角 8px、主按钮 38px 高、错误/成功/停用状态沿用相邻文案层级；交互改造为真实邮箱验证码（不提供假登录、独立密码/忘记密码或静态成功）。
- 截图与 diff：基准取 `output/ui_acceptance/baseline/login/{desktop_1440x900,mobile_390x844}/login_{default,error}__light__*.png`，正式版存 `output/ui_acceptance/current/login/` 同名目录，并补采 `login_code_sent`、`login_suspended`、`login_smtp_failed` 状态图；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异像素：桌面默认 0.290%、错误 0.355%（阈值 ≤1.0%），移动默认 1.067%、错误 1.315%（阈值 ≤1.5%），1440/390 均无横向溢出；关键容器/标题/描述/表单字段/主按钮坐标与原型 computed 误差 0px（阈值 ≤2px），见 `diff_report.json`、`geometry_report.json` 与 `compare_*.png`（gitignored）。原型 `login_register` 假注册模式由统一邮箱验证码登录替代，不单独计为新增 P0 页面或截图缺口。
- 状态与交互：默认、客户端邮箱/协议校验错误、验证码已发送（成功提示+60s 重发锁+聚焦验证码）、429 限流锁、SMTP 失败提示与重试锁、账号停用专用提示与「使用其他邮箱」恢复、协议勾选前置、站点公告（会话内可关闭且不写用户配置）均已实现并通过真实浏览器验证；发送/登录异步重叠由 ref 同步准入与 AbortController 卸载取消防护；错误通过 `role="alert"` 文本传达，不依赖颜色。
- E2E：`tests/e2e/auth.spec.ts`（`npm run test:e2e`，本地需已构建并配置本地 PostgreSQL/Redis 测试库）覆盖新认证三页与登录后闭环：密码模式校验、开放注册与退出反馈、已注册邮箱验证码登录与未知邮箱引导注册、停用面板恢复、忘记密码两步重置与不自动登录、SMTP 失败重发锁、公告会话关闭；已在本地通过 SSH 隧道连接生产同构 PostgreSQL 19 + pgvector 1.0.0 + Redis 测试库实跑通过 7/7，并完成全流程 E2E 1/1 回归；部署后由线上冒烟补充。

##### 6.3 首页/新对话 UI-01 验收记录（2026-12-22）
- 页面/路由：根路由 `/`（`src/app/(app)/page.tsx` + `home_client.tsx`），原受保护可选 catch-all 调整为 `[...slug]` 仅为其他占位页保留；首页保留原型 `.home-wrap > .home-logo-tile + .home-title + .home-sub + .chat-input-card` 结构，知识库/模型/附件浮层复用 `.context-menu`/`.chat-pop` 原型 token，欢迎区文案与图标与原型一致。
- 基准与截图：基准 `output/ui_acceptance/baseline/home/{desktop_1440x900,mobile_390x844}/`，正式版存 `output/ui_acceptance/current/home/`；覆盖 default、kb_popover、no_model（桌面/移动）与 empty（桌面/移动），并补采 model_popover、error、empty_kb_popover 与 dark_reference 证据图。Pillow/numpy RGB 最大通道差 >8 计差异：桌面 default 0.134%、kb_popover 0.517%、no_model 0.407%、empty 0.222%（阈值 ≤1.0%）；移动 default 0.086%、kb_popover 0.687%、no_model 0.086%、empty 0.086%（阈值 ≤1.5%）；1440/390 均 `overflowX=false`；`.home-logo-tile/.home-title/.home-sub/.chat-input-card/textarea/.chat-toolbar/工具按钮/.chat-send` 的 x/y/w/h 与原型 computed 最大误差 0px（阈值 ≤2px），见 `diff_report.json`、`geometry_report.json` 与 `*_compare.png`（gitignored）。全页 diff 包含侧栏版本号 `v3.6` vs `v0.1.0` 的既有 T18 已知差异，仍在阈值内。forced dark 基准在原型中存在已知混用表面 token，正式版按深色变量审查（`home_dark_reference__dark__desktop_1440x900.png`），不参与像素阈值。
- 状态与交互：真实登录用户（无真实账号数据时为零用户）加载真实知识库列表与模型绑定；知识库浮层显示「全部知识库」+真实知识库并可选，选中标签即时更新；未绑定/禁用 chat 模型显示「未配置模型」，浮层显示「智能问答」与 `/ai-services` 入口；无知识库时浮层仅「全部知识库」；附件按后端与 PRD 契约打开已索引文本资料选择器（加载/空/错误重试、多选 chip、5 个上限、移除），不读取本地文件伪造附件；输入区遵循 `send_mode`（enter/ctrl_enter）与 IME 组合保护；发送真实 `POST /api/v1/chat/sessions`，失败保留草稿并显示错误 Toast，成功跳转 `/chat/{id}?ask=...&attachments=...`（T21 消费）；首页无独立生成/无命中视图（与 T17 manifest stateCoverage 一致），不伪造这两类状态。关闭浮层支持点击外部与 Escape（焦点回到触发按钮），移动端隐藏文字时四个按钮均有持久 `aria-label`，键盘焦点采用 `:focus-visible`。
- 浏览器证据：`output/t20_home_report.json` 记录知识库选项顺序与选择、模型浮层文本、Escape/焦点、附件选择 chip、点击外部关闭、错误态 Toast 与草稿保留、真实会话 handoff 及 GET 会话 `kb_ids` 核验；默认/移动采集无控制台错误，错误态仅含预期人为中断的 `net::ERR_FAILED`。临时采集脚本 `tmp/t20_capture_home.ts` 不提交；证据日志 `output/t20_*.log` 均 gitignored。


##### 6.7 导入向导 UI-05 验收记录（2026-12-23）
- 页面/路由：`/knowledge-bases/[id]/import?source=local|url|custom`（`src/app/(app)/knowledge-bases/[id]/import/{page.tsx,knowledge_base_import_client.tsx}`），从知识库详情头部「新建/导入」菜单进入；覆盖来源选择、参数（处理方式/分块大小/重叠等）、预览、确认上传、上传中/校验错误/重复弹窗/成功返回，支持 1440×900 与 390×844 响应式，高保真基准 `docs/prototype/ragbase_personal.html`。
- 基准与截图：基准 `output/ui_acceptance/baseline/knowledge_base_import/{desktop_1440x900,mobile_390x844}/`，正式版 `output/ui_acceptance/current/knowledge_base_import/`；7 状态（core_kb_import、uploading、validation_error、params、preview、confirm、duplicate_dialog）×2 视口共 14 张，正式图与 `_diff.png`/`capture_report.json`/`diff_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异像素，`diff_report.json OK True`：桌面 0.3972%/0.4964%/0.4095%/0.7437%/0.5745%/0.3923%/0.6218%（阈值 ≤1.0%）；移动 0.8376%/1.2158%/0.8859%/0.7832%/0.8956%/0.713%/1.2435%（阈值 ≤1.5%）；无横向溢出。上传中状态通过真实 File 读取挂起 fixture 并在进度 42% 暂停计时器稳定截图，非伪造服务端进度；移动 duplicate 通过 banner/row 颜色 `#222`、默认按钮边框 `#d7dfeb`、主按钮阴影与字距校准达标。
- 真实链路与交互：本地文件选择真实校验（≤5 个、≤20MB、图片 ≤10MB 仅存储、空文件错误）与读取进度；步骤 0 的「下一步」触发真实资料列表页 `GET ?page=1&page_size=100` 与同名/哈希匹配，重复时弹窗支持跳过/覆盖/仍要导入，继续后按策略调用真实 `POST /documents/upload`（`overwrite`/`keep`/`reject`），全部跳过仅提示不提交；URL 调用真实 `POST /documents/import-url`；自定义文本调用新增真实 `POST /documents/custom-text`，事务内做 KB 归属/幂等/配额/判重并插入 documents/import_jobs 后入队，Worker 消费 `raw_text` 解析清洗分块，重试保留原文。上传阶段逐项显示创建中/完成/错误真实状态，错误行显示服务端真实错误原因，全部完成才 Toast 并返回详情页；不做 mock 成功、假登录或静态占位。重复弹窗打开时背景上传表格隐藏、下一步禁用，关闭恢复正常。
- 浏览器证据：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx tmp/t24_functional.ts`（`output/t24_functional.log`、`output/t24_functional_server.log`，gitignored）基于真实 `next start -p 3109` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15`，在虚拟空 KB 上验证真实本地上传文件内容与 `documents/import_jobs` 落库、重复弹窗覆盖成功后同文档新增 job、自定义文本 `raw_text` 落库与 job queued、URL 真实入队（`source_ref=https://example.com/`）、空自定义文本按钮禁用；`errors=[]`，结束时清理合成数据。临时采集/对比/功能脚本 `tmp/t24_{capture_import.ts,diff.py,functional.ts,fixtures}` 不提交。


##### 6.8 全局资料列表 UI-06 验收记录（2026-12-23，页面已于 2026-12-27 删除）

> 本节与 6.9 为当时验收留档；`/knowledge-items` 三页整簇删除后，文中路径与脚本入口均不再存在（ADR-0054）。
- 页面/路由：`/knowledge-items`（`src/app/(app)/knowledge-items/{page.tsx,knowledge_items_client.tsx}`、`src/lib/ui/knowledge_items.ts`），高保真基准 `docs/prototype/ragbase_personal.html` v9 `viewItems()`。
- 基准与截图：基准 `output/ui_acceptance/baseline/knowledge_items/{desktop_1440x900,mobile_390x844}/`（core_items、items_empty、items_filter_no_result）；正式版 `output/ui_acceptance/current/knowledge_items/` 同名图、`_diff.png`、`capture_report.json`、`diff_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，6/6 达标（`ok=true`）：桌面 core_items 0.4119%、items_empty 0.385%、items_filter_no_result 0.3566%（阈值 ≤1.0%）；移动 0.4469%、0.4466%、0.3345%（阈值 ≤1.5%）；1440/390 无横向溢出。关键校准：桌面面板外边距 8px（对齐基准 x268/y8）、移动 KPI 2×2 网格、resulthead 换行 gap 4px 10px、清除筛选按钮透明无边框并保持 resulthead 行高；基准无结果搜索词为「不存在的资料」。
- 状态与交互：KPI 使用后端 `summary`（当前用户全部有效知识库资料，不受筛选影响）；跨库筛选含搜索（资料名/知识库名，280ms 防抖）、知识库、格式、索引状态（全部/已索引/失败/无需索引/未索引）、更新时间（24h/7d/30d 滚动窗口），筛选变更回第 1 页并显示「已应用筛选」与清除筛选；真实分页每页 20 条，`totalPages≤1` 隐藏分页控件；列表/卡片切换；行菜单支持查看详情、重命名（PATCH 校验 1–200 字）、标签（PATCH 1–20 个每项≤50 字符）、批量选择、删除确认；失败资料「重试索引」调用真实 reindex API 并携带幂等键；批量模式行复选框、全选当前页、批量删除与取消选择，操作后刷新服务端结果与 summary；无知识库时导入下拉禁用并 Toast 提示，0 资料与筛选无结果按原型区分文案。
- 浏览器证据：`tmp/t25_capture_items.ts` 真实登录+真实 API/DB 种子（3 知识库 5 资料、固定时钟 2026-12-22T12:00:00+08:00）采集 6 张；`tmp/t25_diff.py` 生成 `diff_report.json`。`tmp/t25_functional.ts`（`output/t25_functional.log`，`errors=[]`）在真实 `next start -p 3111` + 真实 SMTP sink 登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证 KPI/隔离、分页、视图切换、全部筛选请求与结果（含知识库名搜索、updated_after、status none/failed/pending）、清除筛选、重命名/标签/单删/批删落库、失败重试生成 queued reindex job、跨用户混合批删 404 不泄露不改数据、无知识库禁用导入与空态；结束后清理合成数据。临时脚本不提交。

##### 6.9 资料详情与重建 UI-07/UI-07A 验收记录（2026-12-23，页面已于 2026-12-27 删除）

> 同 6.8 注记：页面与 `ui_knowledge_item_detail.test.ts` 已删除，本节仅作历史证据。
- 页面/路由：`/knowledge-items/{id}`（`src/app/(app)/knowledge-items/[id]/{page,knowledge_item_detail_client}.tsx`、`src/lib/ui/knowledge_item_detail.ts`）、`/knowledge-items/{id}/reindex`（`.../reindex/{page,knowledge_item_reindex_client}.tsx`），高保真基准 `docs/prototype/ragbase_personal.html` 资料详情 v9 与重建索引 v16 最终覆盖。
- 基准与截图：基准 `output/ui_acceptance/baseline/knowledge_item_detail/{desktop_1440x900,mobile_390x844}/`（core_item_detail、item_detail_search_no_result、item_detail_processing、item_detail_failed）与 `.../knowledge_item_reindex/{desktop_1440x900,mobile_390x844}/`（core_item_reindex、item_reindex_preview、item_reindex_confirm）；正式版 `output/ui_acceptance/current/...` 同名图、`__diff.png`、`capture_report.json`、`diff_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，14/14 达标：详情桌面 0.4458%/0.488%/0.4681%/0.4681%（≤1.0%），移动 0.6802%/1.115%/1.1058%/1.1058%（≤1.5%）；重建桌面 0.479%/0.9157%/0.4479%（≤1.0%），移动 1.1144%/0.8558%/0.9309%（≤1.5%），`ok=true`；1440/390 无横向溢出。关键校准：重建步骤条连接线用 `ri-step::before`、完成态浅底 `#eef1f5` + 蓝边/蓝✓、主按钮 `#2b5fd9`；预览双列不折叠、左列无分隔线、文件条蓝边浅底、正文 12px/行高 1.7、移动卡片 padding 12px 14px 与标题行高 1.7/margin 5px；确认清单 `steps-list` 12.5px/li margin 4px/top 1px。
- 状态与交互：详情页真实读取资料详情与分页分块，支持搜索/无结果清空、元数据、导出分块、下载原文、错误 banner；分块点击在 `indexed` 时打开编辑模态框（启用、标签、文本），PATCH 后显示 stale/重建中并 2000ms 轮询恢复 indexed；`processing`/`failed` 点击仅 Toast 只读提示；404/空态安全；「插入」仅提示暂未开放，「调整训练参数」进入重建页。重建页三步：参数（默认 1000/64 与后端默认一致，自定义 200–4000 与重叠 0–200 校验；问答对提取/分块条件/索引增强保留视觉并标记暂未开放，仅提交分块参数）、数据预览（`raw_text` 复刻分块展示前 3 块/220 字截断；无原文回退分块并提示实际重建重新解析）、确认处理（当前/新分块数），真实 POST 带 `Idempotency-Key`、防重复提交，`?job=` 真实轮询进度并在完成后刷新。
- 浏览器证据：`tmp/t26_capture.ts` 真实登录+真实 API/DB 种子（固定时钟 2026-12-22T12:00:00+08:00）采集 14 张，`tmp/t26_diff.py` 生成 `diff_report.json`；`tmp/t26_functional.ts`（`output/t26_functional.log`，`errors=[]`）在真实 `next start -p 3111` + 真实 `import:worker` + 真实 SMTP sink 登录 + embedded-postgres 19 native 兼容库 + Redis `/15` + 本地真实 HTTP Embedding 服务验证详情读取/搜索/清空/编辑 stale→worker indexed/新文本刷新、processing/failed 只读与 404、参数校验/预览/确认/真实 reindex 成功替换/`?job=` 轮询、幂等键重放同 job、跨用户资料与分块 404；测试后清理合成数据并保留当前会话。临时脚本不提交。

##### 6.10 模型服务 UI-08 验收记录（2026-12-23）
- 页面/路由：`/ai-services`（`src/app/(app)/ai-services/{page.tsx,ai_services_client.tsx}`、`src/lib/ui/ai_services.ts`、`src/components/model/provider_brand_icon.tsx`），高保真基准 `docs/prototype/ragbase_personal.html` 最终 v26 模型服务页（Cherry Studio 式主从结构），并遵循已确认的“最多展示 5 个供应商 + 更多卡片”决策。
- 基准与截图：基准 `output/ui_acceptance/baseline/ai_services/{desktop_1440x900,mobile_390x844}/`（core_ai_services、ai_services_models_default、ai_services_models_all、ai_services_unconfigured）；正式版 `output/ui_acceptance/current/ai_services/` 同名图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t27_capture_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，8/8 达标：桌面 core 0.8126%、models_default 0.8066%、models_all 0.6787%、unconfigured 0.6319%（阈值 ≤1.0%）；移动 core 0.1033%、models_default 1.4710%、models_all 1.4276%、unconfigured 1.4820%（阈值 ≤1.5%）；1440/390 无横向溢出。关键几何（`.fg-ai-page`、`.fg-cs-workspace`、`.fg-cs-nav`、`.fg-cs-body`、`.fg-ai-panelhead`、`.fg-ai-tablewrap`）在 6 组状态与活原型比对最大误差 0px（`geometry_report.json ok=true`；桌面 `.fg-ai-page = {x:269,y:9,w:1162,h:876}`，移动 `{x:76,y:12,w:302,h:836}`）。关键校准：`.page-shell.fg-ai-page-shell > .page-shell__panel > .page.fg-st-page.fg-cs-page` 页面壳；未配置 V7 桌面左右分栏与移动 2 列网格（172px 截断高度）；v26 品牌 SVG innerHTML 与渐变 ID 去重；筛选 select 隐藏原生箭头、绑定 add link top 1px；5 供应商时「更多」固定第 4 行第 1 列并保留原型网格高度；密钥说明按真实服务端 AES-256-GCM 表述，fallback_chat 说明压缩为 2 行；未修改基线。
- 状态与交互：真实读取并写入模型服务/模型/绑定 API；左侧服务商列表（未搜索/未展开仅前 5 + 更多，展开 10 个、搜索定位）、右侧服务详情与模型列表、默认模型/全部模型页签；服务/模型添加与编辑、删除、默认绑定（chat/embedding/fallback_chat）、真实连接测试（测试中单请求门闩、成功/失败与持久化状态、失败不泄露密钥或上游响应体）、密钥仅显示尾号不假设 `sk-` 前缀；绑定中的服务/模型停用或删除被真实 API 409 `MODEL_IN_USE` 阻止时关闭确认弹窗并显示内联错误与 Toast；空态/未配置/测试中/失败状态完整，移动端支持列表→详情→返回与 tab 切换。无 mock 登录、假成功或静态占位。
- 浏览器证据：`tmp/t27_capture.ts` 真实登录 + 真实 API/DB 造数（固定时钟 2026-12-22T12:00:00+08:00）采集 8 张；`tmp/t27_diff.py` 生成 `diff_report.json`；`tmp/t27_geometry.mjs` 生成几何报告。`tmp/t27_functional.ts`（`output/t27_functional.log`、`output/t27_functional_report.json`，13/13 PASS，`errors=[]`）在真实 `next start -p 3112` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` + 本地真实 HTTP OpenAI 兼容上游上验证上述全链路，包括 Key 轮换后上游鉴权、连接失败脱敏与 `last_test_status=failed`、绑定保护 409 与清空绑定后停用/启用、移动端操作和清空回未配置；结束后清理功能测试账号。视觉 fixture 的 `last_test_status=ok` 仅用于静态截图，真实测试状态由功能脚本单独验证。临时脚本不提交。

##### 6.11 用量统计 UI-08A 验收记录（2026-12-23）
- 页面/路由：`/usage`（`src/app/(app)/usage/{page.tsx,usage_client.tsx}`、`src/lib/ui/usage_page.ts`），高保真基准 `docs/prototype/ragbase_personal.html` 最终版用量统计页；侧边栏沿用「模型服务」激活态（`src/lib/ui/routes.ts`），页内导航与模型服务页互通。
- 基准与截图：基准 `output/ui_acceptance/baseline/usage/{desktop_1440x900,mobile_390x844}/`（core_usage、usage_empty）；正式版 `output/ui_acceptance/current/usage/` 同名图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t28_capture_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，4/4 达标：桌面 core_usage 0.4273%、usage_empty 0.5931%（≤1.0%）；移动 core_usage 0.8819%、usage_empty 1.3419%（≤1.5%）；1440/390 无横向溢出。关键校准：复用 `.page-shell.fg-ai-page-shell` 页面壳与 `.fg-cs-usagepage` 结构；四张统计卡片/明细表沿用原型布局；空态引导卡片 padding、间距与说明文案按原型高度对齐；共享统计口径说明与清除按钮行高固定为 `1` 并将说明上边距校准为 11px（空态在引导卡片后恢复 12px）对齐基准像素；新增紧凑统计窗口选择器（桌面右上、移动右上绝对定位不推高页头）满足窗口切换。
- 状态与交互：默认请求真实 `/api/v1/usage/summary?window=30d`；四卡展示调用次数、总 Token、输入 Token、输出 Token；模型明细来自响应 `breakdown`，按最近调用倒序显示场景（对话/向量化/连接测试）、模型、调用次数、输入/输出 Tokens、最近调用（本地时区 `YYYY-MM-DD HH:mm`）；统计窗口支持 24h/7d/30d 真实切换，AbortController + 请求序号防止旧响应覆盖；加载态骨架 `aria-busy=true`，错误态显示真实 API 错误与重新加载按钮并与空态区分；空态显示「还没有调用记录」、三张引导卡片与「发起对话」跳首页；清除用量记录按钮明确 Toast 暂未开放且不删数据。数据只来自当前登录用户的摘要，不展示他人数据。
- 浏览器证据：`tmp/t28_capture.ts` 真实登录 + 真实 API/DB 种子（固定时钟 2026-12-22T12:00:00+08:00）采集 4 张；`tmp/t28_diff.py` 生成 `diff_report.json`；`tmp/t28_geometry.mjs` 与活原型比对关键框，`geometry_report.json ok=true`、`max_abs_error=1`。`tmp/t28_functional.ts`（`output/t28_functional.log`、`output/t28_functional_report.json`，15/15 PASS，`ok=true`）在真实 `next start -p 3112` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证真实 30d 聚合与跨用户隔离、延迟响应下的加载态、7d/24h 窗口切换、清除按钮提示且不删数据、故障注入 503 的错误态与重试恢复、导航、空态与发起对话、移动端无溢出且表格内部滚动与窗口切换；结束后清理合成账号。临时脚本不提交。

##### 6.12 通用设置 UI-09 + 关于 UI-12 验收记录（2026-12-23）
- 页面/路由：`/settings/general`（`src/app/(app)/settings/general/{page.tsx,settings_general_client.tsx}`）与 `/about`（`src/app/(app)/about/page.tsx`）；辅助纯函数 `src/lib/ui/settings_general.ts`；高保真基准 `docs/prototype/ragbase_personal.html` 最终版设置/关于页。
- 基准与截图：基准取 `output/ui_acceptance/baseline/settings_general/{desktop_1440x900,mobile_390x844}/`（core_settings_general、settings_general_appearance、settings_general_empty、settings_general_error_toast）与 `output/ui_acceptance/baseline/about/{desktop_1440x900,mobile_390x844}/`（core_about、about_empty）；正式版存 `output/ui_acceptance/current/settings_general/` 与 `output/ui_acceptance/current/about/` 同名图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t29_capture_report.json`（均 gitignored）。RGB 任一通道绝对差 >8 计差异，12/12 达标：设置桌面 `core_settings_general` 0.2512%、`settings_general_appearance` 0.2512%、`settings_general_empty` 0.3386%、`settings_general_error_toast` 0.4479%（≤1.0%）；设置移动 0.4788%/0.4788%/0.4788%/1.1769%（≤1.5%）；关于桌面 `core_about` 0.5259%、`about_empty` 0.6133%（≤1.0%）；关于移动 1.3541%/1.3541%（≤1.5%）；1440/390 无横向溢出。关键几何与活原型比对最大误差 0px（两份 `geometry_report.json ok=true`，阈值 ≤2px）。关键校准：设置页作用域化复刻 `.s18-*` 结构并补齐原型 v25 移动导航覆盖（≤820px nav padding 6/gap 6/radius 14/#eef2f7、navitem 高 40/pad 14/font 13、选中 weight 650 双阴影；≤600px 短标签；≤360px 紧凑尺寸）；关于页 `.rag-about-page` width:100% 防 flex 收缩、正文色 `#1d2129`、h2/sub 行高 1.45、row 仅在 `b` 上保留 line-height 1.6、按钮 13.5px 字号/550 字重/8px 圆角/阴影与原型一致；文案按真实能力校准并保持每行换行与 46.59px/68.19px 等行高（关于页整体高桌面 491.59px、移动 664.34px 与原型一致）。
- 状态与交互：设置页服务端读取真实登录用户、`getGeneralSettings`、`listMemories` 与 `getTrashOverview`；左侧导航「通用」active，长期记忆/数据与回收站显示真实数量 badge（为 0 不显示），链接指向 `/settings/memory`、`/settings/data`；发送方式分段按钮与「减少动态效果」开关维护真实草稿，底部保存栏显示「设置已保存 / 已更改 N 项 / 正在保存…」；保存调用真实 `PATCH /api/v1/settings/general`，`savingRef` 同步门闩 + disabled 防重复提交，成功 Toast「设置已保存并生效」并 `router.refresh()`，失败保留草稿与已保存状态、展示 `role="alert"` 错误详情与错误 Toast、不伪报成功。顶部主题按钮在草稿中即时切换 `documentElement.dataset.theme` 预览，还原/离开页面恢复已保存主题，保存后在 `/about` 等其他受保护页保持生效；无变化保存也提交当前草稿，确保真实网络/503 失败被如实暴露。关于页版本来自运行时 `APP_VERSION`，标题取自站点配置 `site_name`；`icp_number` 非空才追加备案信息，`privacy_policy_url`/`terms_url` 仅安全 HTTPS 才显示为协议与政策链接（新窗口 + `noopener noreferrer`），未配置不显示空行；「返回对话」真实进入 `/`。原型关于页固定展示 `v5.0.1` 与单文件浏览器存储/可选重排/OCR 联网引擎文案，正式版按真实服务端能力改写为 `v0.1.0`、PostgreSQL 数据库 + 对象存储 API、暂不含重排模型、OCR 当前未启用，不改基线（见 ADR-0043 与 PRD 原型差异记录）。
- 浏览器证据：`tmp/t29_capture.ts` 真实登录 + 真实 API/DB 造数（固定时钟 2026-12-22T12:00:00+08:00，合成 configured/empty 两账号并清理）采集 12 张；`tmp/t29_diff.py` 生成 `diff_report.json`；原型关键框对比生成 `geometry_report.json`。`tmp/t29_functional.ts`（`output/t29_functional.log`、`output/t29_functional_report.json`，26/26 PASS，`ok=true`）在真实 `next start -p 3113` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证设置默认值/脏计数/还原、真实 PATCH 保存与刷新回显、主题预览/还原/保存及跨页生效、未保存草稿不泄漏、PATCH 一次 503 失败不伪报成功且重试恢复、关于页版本与空配置行、备案号/HTTPS 隐私链接渲染及不安全链接过滤、返回对话、390 移动端无溢出与空账号无虚假 badge；结束后清理合成账号并恢复站点配置。临时脚本不提交。

##### 6.13 长期记忆 UI-10 验收记录（2026-12-23）
- 页面/路由：`/settings/memory`（`src/app/(app)/settings/memory/{page.tsx,settings_memory_client.tsx}`）；辅助纯函数 `src/lib/ui/memories.ts`；高保真基准 `docs/prototype/ragbase_personal.html` 最终版长期记忆页（v18/v30）；别名 `/memories` 由既有 catch-all 规范跳转。
- 基准与截图：基线取 `output/ui_acceptance/baseline/settings_memory/{desktop_1440x900,mobile_390x844}/`（`core_settings_memory__light__*`、`settings_memory_empty__light__*`）；关闭态基线未收录，按同数据集 `visual_baseline_dataset_b.json`、固定时钟 `2026-12-22T12:00:00+08:00` 采集活原型补充对照图 `tmp/t30_proto_off_*`，不修改基线。正式版存 `output/ui_acceptance/current/settings_memory/{desktop_1440x900,mobile_390x844}/` 6 张正式图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t30_capture_report.json`（均 gitignored）。RGB 任一通道绝对差 >8 计差异，6/6 达标：桌面 `core_settings_memory` 0.2326%、`settings_memory_empty` 0.2566%、`settings_memory_off` 0.2326%（≤1.0%）；移动三项均 0.2786%（≤1.5%）；1440/390 无横向溢出。关键框（页面/壳层/顶栏/导航/标题区/摘要/卡片/总开关/输入框/推荐标签/列表行/元信息/操作按钮/空态与图标）与活原型 computed 框对比 `max_abs_error=0.02px`（阈值 ≤2px，`geometry_report.json ok=true`）；关键校准为总开关 38×22、18px 滑块位移 16px、移动设置页导航 v25 规则、卡片移动 padding 13px 14px 15px 与独立 14/16 卡片规则优先级、按钮 550 字重与 1 行高。固定时钟下真实两行显示「已启用·2 天前」「已停用·昨天」，与基准一致。
- 状态与交互：服务端读取真实登录用户、`getMemorySettings`、`listMemories`（`updated_at DESC, id DESC`）与 `getTrashOverview`；初始摘要开启「已启用 1 / 共 2 条」，关闭「已暂停 · 共 2 条」，总开关卡文案随状态切换；左侧长期记忆/数据与回收站显示真实 badge（为 0 不显示）。总开关调用真实 `PATCH /api/v1/memory-settings`，成功 Toast「已开启在对话中参考记忆」/「已在对话中暂停参考记忆」并刷新持久化；新增推荐标签填入、1–500 Unicode 码点校验（空内容「请输入要记住的内容」、超长「单条长期记忆不能超过 500 个字符」），校验失败内联 `role=alert` + Toast 且不发请求，保存调用真实 `POST /api/v1/memories` 并置顶；行内启停/编辑调用真实 `PATCH /api/v1/memories/{id}`，列表按服务端顺序重排，编辑支持取消/空内容「内容不能为空」/成功 Toast「记忆已更新」；删除与清空全部使用共享 `ConfirmDialog` 二次确认，真实调用 `DELETE /api/v1/memories/{id}` 软删除移入回收站，确认文案如实说明可在「数据与回收站」恢复，删除后本地同步回收站 badge +1 与 Toast「记忆已移入回收站」；清空全部逐条 DELETE 并汇总成功/失败数量，部分失败保持弹窗与剩余列表并展示错误，重试仅处理剩余项，全部成功后显示空态「还没有长期记忆」、摘要「已启用 0 / 共 0 条」、隐藏清空按钮。所有写操作采用同步 ref 门闩 + pending 禁用；任何失败保留草稿/编辑态/弹窗与已保存数据、不更新成功状态或列表、不伪报成功。原型单条 1000 字与「不进入回收站，无法恢复」不实描述已按真实能力校准（见 ADR-0044 与 PRD 原型差异记录）；本页按基准无顶部主题按钮。
- 浏览器证据：`tmp/t30_capture.ts` 真实登录 + 真实 API/DB 造数（固定时钟、合成 configured/empty 两账号并清理，回收站含 1 条已删除记忆）采集 6 张；`tmp/t30_diff.py` 生成 `diff_report.json`；`tmp/t30_proto_geo.ts` + `tmp/t30_geometry.py` 生成 `geometry_report.json`。`tmp/t30_functional.ts`（`output/t30_functional.log`、`output/t30_functional_report.json`，18/18 PASS，`ok=true`）在真实 `next start -p 3115` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证真实初始值、页面回显/别名/推荐标签、校验拦截不发请求、新增/单条启停/编辑/总开关/删除/清空全部的成功、503 失败、重试与刷新持久化、部分清空失败如实计数、空账号空态、390 移动端无溢出；结束时清理合成账号并恢复 admin 邮箱。临时脚本不提交。


##### 6.14 数据与回收站 UI-11 验收记录（2026-12-23）
- 页面/路由：`/settings/data`（`src/app/(app)/settings/data/{page.tsx,settings_data_client.tsx}`）；聚合 `src/lib/data/overview.ts`、纯函数 `src/lib/ui/data_backup.ts`；高保真基准 `docs/prototype/ragbase_personal.html` v18/v24/v29/v31 最终数据页与加密密码弹窗。
- 基准与截图：基线 `output/ui_acceptance/baseline/settings_data/{desktop_1440x900,mobile_390x844}/` 的 `core_settings_data`、`settings_data_empty`、`settings_data_empty_trash`、`settings_data_encrypted_export_dialog`；正式版存 `output/ui_acceptance/current/settings_data/` 同名图、`__diff.png`、`diff_report.json`、`output/t31_capture_report.json`（均 gitignored）。RGB 任一通道绝对差 >8 计差异，8/8 达标：桌面 0.871%/0.714%/0.7579%/0.1974%（≤1.0%）；移动 1.2492%/1.2963%/1.2492%/0.4278%（≤1.5%）；1440/390 无横向溢出、无 console/pageerror。关键校准：复用设置壳层与 `.rag-data-*` 作用域样式，复刻统计/存储/备份/回收站/危险卡/模态框及 980/820/600/360 响应式；存储盒边框 `rgba(24,33,50,.13)`、主按钮同色边框 + 阴影、次按钮 `#d8e0ec`、12px 按钮行高、移动端说明最小高度 70.5px 与显式三行换行对齐基线几何；文案按真实服务端存储/配额/加密事实改写并保持换行与关键位置。`settings_data_reset_confirm` 基线为原型「重置本地数据」弹窗，后端无重置 API，正式版不伪造该能力而改为真实注销账号两步确认，故不使用重置弹窗基线宣称像素通过，差异已登记 PRD/ADR-0045，未修改基线。
- 状态与交互：服务端读取真实统计（活跃知识库/资料/启用分块/未删除记忆/回收站计数与字节/真实导出文件与配额/最近成功导出/活跃 Job）；标准与加密导出调用 `POST /api/v1/backups`（幂等键、密码确认与 8–256 位校验），轮询 `GET /api/v1/backups/{id}` 展示真实 queued/running/succeeded/failed，成功后用真实 `download_url` 下载；标准/加密导入选文件→（加密密码）→覆盖确认（说明整体替换、清空回收站、失败回滚、成功待重建索引）→multipart `file`/`overwrite=true` 提交，错密码/损坏文件映射可读中文并留在弹窗，成功后提示真实排队重建索引并刷新回收站；回收站四类资源支持恢复、彻底删除/批量（逐项真实 purge 汇总失败）与清空，破坏操作二次确认并说明影响；注销两步确认（不可恢复/会话失效/数据备份永久删除/邮箱释放）→真实 `delete_account` 验证码→`POST /api/v1/account/delete`→跳登录。写操作同步 ref 门闩 + pending 禁用，失败保留状态并展示真实错误。
- 浏览器证据：`tmp/t31_capture.ts`（真实登录 + 真实 API/DB 造数、固定时钟 2026-12-22T12:00:00+08:00）采集 8 张；`tmp/t31_diff.py` 生成 `diff_report.json`。`tmp/t31_functional.ts`（`output/t31_functional_report.json`，`ok=true`）在真实 `next start -p 3117` + 真实 backup worker + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证导出/加密导出与下载、覆盖导入成功与重建索引提示、回收站清空、错密码与损坏文件可读且数据不变、回收站恢复/彻底删除/清空、注销两步+验证码+旧会话 401+用户匿名化/邮箱释放；临时脚本不提交。

##### 6.15 站点管理与协议/备案公开页 UI-15/16/17 验收记录（2026-12-23）
- 页面/路由：管理页 `/admin/site-config`（`src/app/(app)/admin/site-config/{page.tsx,site_config_client.tsx}`、纯函数 `src/lib/ui/site_config.ts`）；公开协议页 `/privacy`、`/terms`（`src/components/ui/public_policy_page.tsx` 共享布局）；公开页脚 `src/components/ui/public_footer.tsx` 接入 `/login`、`/privacy`、`/terms`；`/about` 始终提供默认站内或安全配置协议入口；公开配置读取与 Favicon 元数据在 `src/lib/site_config/public_page.ts`。
- 基准口径：原型没有 UI-15 站点配置页与 UI-16 独立隐私/用户协议页，UI-17 页脚备案/协议入口也非原型内容，无对应像素基准。按 UI-17/ADR 要求，以现有设置页壳层、卡片和公开页 token 自检，并明确正式协议文本仍待运营方确认。可访问公开页与 `/admin/site-config` 在 1440×900 与 390×844 自采正式截图存 `output/ui_acceptance/current/{admin_site_config,privacy,terms,login}/`，包括管理页顶部/底部滚动位置、协议页核心/整页与登录页含页脚：全部 `scrollWidth === innerWidth`（1440/390）、无横向溢出、无 console/pageerror。
- 合规内容差异：`/login` 新增公开页脚（ICP 与协议入口）属于 UI-17 要求，会改变既有 T19 登录基准图；`/about` 新增/调整默认协议入口属于 UI-17 要求，会改变既有 T29 关于页基准图。T32 未对这两页运行旧基准像素 diff，也不宣称像素阈值通过；旧基准与历史 T19/T29 记录保留，后续统一重拍基线时需登记该合规差异。
- 布局与交互自检：管理页复用设置页两级导航/卡片/表单 token，桌面双列设置项、移动单列且底部操作栏与账号安全卡可达；Logo 预览、上传、校验错误与公告纯文本展示层级清晰；公开协议页采用居中阅读容器、清晰标题/更新日期/待确认提示、移动单列排版；页脚在登录页与协议页底部保持轻量且仅展示真实非空配置，ICP 外链 `https://beian.miit.gov.cn/` 使用 `target="_blank" rel="noopener noreferrer"`，站内协议使用同窗口导航，安全外链协议使用新窗口并带 `noopener noreferrer`。
- 真实链路与安全核对：真实浏览器以管理员保存配置/上传 SVG Logo 后刷新持久化、危险 URL 被客户端拦截且零请求、服务端 503 保留草稿并可重试、非法 Logo 返回可读错误、外部 HTTPS 协议链接安全属性、登录页站点名/Logo/公告联动、公开协议页与关于页备案/链接、普通用户菜单隐藏/直接访问显示「无权限访问」/PATCH API 403 全部通过；管理页无 console/pageerror（见 `docs/engineering/engineering.md` 6.15 与 `output/t32_functional_capture_report.json`）。正式隐私政策/用户协议文本与 ICP 主体/备案号未提供前，公开页仅展示当前真实能力边界说明并显著标注「正式文本尚待运营方确认，将在上线前发布，不构成最终法律文本」，不伪造备案号或法律文本。
- 证据：`output/ui_acceptance/current/{admin_site_config,privacy,terms,login}/{desktop_1440x900,mobile_390x844}/` 正式截图与 `output/t32_functional_capture_report.json`（均 gitignored）。

##### 6.16 响应式、全局状态与视觉总收口 UI-15/16/17 与 404（2026-12-23）
- 总收口清单：按 T18–T32 已验收页面与组件汇总，覆盖主路由 `/`、`/knowledge-bases`、知识库详情、导入向导、知识库条目列表/详情/重建、`/ai-services`、`/usage`、`/settings/{general,memory,data}`、`/about`、`/login`、`/privacy`、`/terms`、`/admin/site-config` 以及壳层/共享组件；原 1440/390 页面 diff 记录保留，T33 追加 1280×800、760×900、360×780 与全部主路由 1440/390 的响应式几何巡检，汇总见 `output/t33_ui_closure_report.json`。逐页 diff 最大值：home 0.687%、shell 0.743%、chat 1.286%、KB 列表 1.3191%、KB 详情 1.3525%、导入 1.2435%、条目列表 0.4469%、条目详情 1.115%、重建 1.1144%、模型服务 1.482%、用量 1.3419%、通用设置 1.1769%、记忆 0.2786%、数据 1.2963%，全部在桌面 ≤1.0%、移动 ≤1.5% 阈值内；UI-15/16 无原型基准按现有设置页/公开页 token 自检与 5 视口几何验收。登录/关于因 UI-17 合规新增导致原始 diff 超出移动阈值，已按批准区域（登录公开页脚、关于协议行及按钮下移）掩码复核：桌面登录 0.2899%/0.3554%、关于 0.5149%/0.6023%，移动登录 1.0673%/1.3261%、关于 1.3541%/1.3541%，均达标（`output/t33_compliance_diff_report.json`，`ok=true`）；旧原型基准未篡改。
- 响应式与极值审计：`tmp/t33_responsive_audit.ts` 在真实 `next start -p 3119`、真实 SMTP sink 登录、embedded-postgres 与 Redis `/15`、固定时钟 `2026-12-22T12:00:00+08:00` 下，以独立临时用户注入真实长文本数据（78 字知识库名、490 字描述、110 字文档名、480 字记忆、长会话标题/回答与引用文本、60 字站点名与全站公告、48 条用量与真实模型服务/绑定）并验证 19 路由 × 5 视口共 95 次渲染；全部 `scrollWidth === innerWidth`、无越界元素、无 CSS 裁切文本、无 console/pageerror（仅 `/t33-missing-page` 预期 404 资源日志 5 条）。23 个交互态（知识库新建弹窗、卡片更多菜单、数据加密导出弹窗、记忆清空确认、对话来源弹窗、模型服务连接面板、账户菜单、移动端展开侧栏）在 1440/760/390 下均位于可视宽度内，弹窗完整位于视口内，移动侧栏/菜单触控可达；8 次兼容别名跳转（`/models`、`/memories`、`/trash`、`/settings/ai` × 1440/390）全部落到目标路由。
- 修复闭环：审计发现未知路由仍显示 Next 默认英文 404，未命中项目全局状态视觉要求；新增 `src/app/(app)/not-found.tsx` 与 `src/app/globals.css` 的 `.not-found-page/.not-found-card/.not-found-icon/.not-found-title/.not-found-desc`，复刻原型「页面不存在 / 你访问的页面可能已被移除，或链接地址有误。/ 返回首页」文案与主按钮，在 5 视口复验通过（`output/ui_acceptance/current/t33_responsive/*/not_found/core__light__*.png`）。
- 证据：`output/ui_acceptance/current/t33_responsive/{desktop_1440x900,wide_1280x800,tablet_760x900,mobile_390x844,small_360x780}/<route>/...`（95 张 core + 95 张 full，共 190 张）与 `.../states/`（23 张）、`output/ui_acceptance/current/t33_compliance/`（8 张合规复核图）、`output/t33_responsive_audit_report.json`（`ok=true`）、`output/t33_compliance_diff_report.json`（`ok=true`）、`output/t33_ui_closure_report.json`（均 gitignored）。P0/P1=0，P2 四条已在 closure report 逐条登记（无原型新页基准、UI-17 掩码基准维护、移动 AI 服务面板约 4px 纵向滚动、既有 storage.ts Turbopack 警告）。

##### 6.17 T35 E2E 全流程与截图 diff 汇总（2026-12-23）
- 基线/阈值：沿用 T33 最终基线、批准掩码与阈值（桌面 ≤1.0%、移动 ≤1.5%、关键尺寸/位置 ≤2px、P0/P1 清零），T35 未修改阈值/mask/基准；逐页差异来源为 `output/t33_ui_closure_report.json` 的 19 个页面/状态组（16 个有原型页面取 diff 报告，3 个无原型新页按 token 自检 + 5 视口几何验收），旧原型基准与 diff 图保留。
- 真实链路与证据：`tests/e2e/full_flow.spec.ts` 真实浏览器完成登录→模型配置→建库→导入→问答→回收站→Logo 并留阶段截图；`tests/e2e/auth.spec.ts` 6 个认证用例回归通过。汇总报告 `output/t35_e2e_diff_report.{json,md}` 列出每页每用例差异、P0/P1/P2 与结论：`allPagesPass=true`、P0=0、P1=0、P2=4（沿用 T33 登记），未修改阈值或 mask 规避失败。失败截图与 trace 保留（含本轮已修复的 worker 启动与本地兼容库 pgvector 运算符问题证据），不作为最终验收图覆盖。

#### 6.18 认证全栈改造（2026-12-24）

- 范围：`/login`（密码/验证码双模式）、`/register`（开放注册）、`/forgot`（未登录重置与 `?from=settings` 登录态修改密码，两步且 `?step=password` 可刷新保持）；共享白底极简三页与 `src/components/auth/*` 组件；用户菜单不新增任何菜单项（仅退出登录增加处理中禁用与 `/login?logout=1` 反馈，不提供“退出全部设备”）；注销仍位于 `/settings/data` 并回 `/login?deleted=1`；通用设置仅增加“登录密码 → 修改登录密码”链接；受保护布局会话失效与业务 API 401 统一回 `/login?next=<当前路径>`。
- 视觉约定：版心最大 400px，主色 `#1f6feb`、错误 `#d92d20`、成功 `#067647`、正文 `#101828`、辅助 `#667085`；390×844、360×685 与 1440×900 无横向溢出，交互控件触控高度不小于 44px，保留站点公告条与公开页脚（普通文档流排布，不固定覆盖内容）；协议改为表单行内告知，不设勾选框；保留站点品牌锁合与自托管 Outfit 600 字标字体。字段标签与忘记密码步骤提示沿用原型仅无障碍可见（sr-only）；按 2026-12-24 用户复查要求移除登录页“老账号未设置密码”小字，对齐原型 HTML 的按钮→验证码登录切换间距（44px 触控按钮居中于原型 30px 位置，margin-top 15px）。
- 验证：`npm run typecheck`、定向 ESLint（`--max-warnings=0`）、Prettier、单元测试（`auth_errors`、`auth_rate_limit`、`password_policy`、`smtp_mailer`、`ui_routes`、`ui_auth_form`）与 `npm run build` 本地通过；认证集成测试（`tests/integration/auth.integration.test.ts` 重写为开放注册/双模式登录/密码策略/限流/重置票据/注销码隔离/会话滑动等 14 个场景）14/14、迁移集成测试 4/4（11/11 迁移、27 表、83 索引）、认证 E2E 7/7 与全流程 E2E 1/1 已通过本地 SSH 隧道连接生产同构 PostgreSQL 19 + pgvector 1.0.0 + Redis 测试库实跑通过；全量 Vitest 由远程 CI 执行。
- 视觉自检：最终构建在 360×685、390×844 与 1440×900 检查登录密码/验证码、注册、忘记密码发送/设密五态，`scrollWidth === innerWidth`、无越界元素、无 pageerror；主按钮高 54/52px、输入框高 52/50px，验证码发送按钮 44px、密码显隐按钮 44×44px、登录方式切换按钮 44px。与原型 HTML 逐项量测对齐：360×685 登录页邮箱输入 top 175（原型 174）、协议区 314–358（一致）、主按钮 418–470（一致）、验证码登录切换视觉居中 507（一致）、页脚紧跟内容无覆盖；注册页 scrollHeight 756（原型 756）、标题/邮箱/主按钮/返回登录坐标一致；忘记密码主按钮 405–457、返回登录 477–500（一致）。登录页仅保留全站公开页脚（页面流末尾），协议长句使用 `text-wrap: balance` 且链接不拆行，避免“隐私政策”孤字换行；注册页内容超视口时正常滚动，公开页脚不再固定覆盖表单。**更正（见 6.23）**：本节当时仅量测了 `scrollHeight`，未验证真实滚动输入；全局 `body { overflow: hidden; }` 实际仍锁死滚动，已由 6.23 修复并以真实滚轮滚动验证。

#### 6.23 认证页滚动与多端适配修复（2026-12-24）

- 问题与根因：用户反馈移动端注册页底部“返回登录”与页脚被浏览器底部工具栏截断。复现确认不是间距或固定像素问题：全局 `body { overflow: hidden; }` 用于工作台壳层锁滚动，认证页虽已将页脚改为文档流，但仍复用该 `body`；360×650 与 390×720 下注册页内容高于视口，真实 `mouse.wheel` 后 `scrollY` 恒为 0，用户无法滚动到底部。
- 修复：`src/app/globals.css` 对 `html:has(.auth-public-shell)` 与 `body:has(.auth-public-shell)` 解除固定高度并恢复 `overflow-y: auto`，认证页回归原生文档滚动；`.auth-public-shell` 增加 `100vh` 回退与 `100dvh`。新增全局 `--auth-*` design token（颜色、字体、缓动、版心、页面边距、品牌/标题/字段/法务/操作间距、控件高度、触控目标、Logo 尺寸、圆角与短视口紧凑 token），`src/app/(auth)/auth.module.css` 核心间距、尺寸、颜色、圆角、触控目标直接引用 token；1px 边框、sr-only、图标尺寸与媒体查询断点保留字面值。短手机视口 `max-width: 720px and max-height: 684px` 收紧纵向节奏且不改 360×685/390×844/1440×900 基线；横屏 `max-height: 560px` 降低顶部留白；iOS Safari 输入框 16px 防聚焦缩放；协议、操作与页脚文本链接用伪元素把有效触控热区扩到 ≥40px 且不改变基线排版。
- 多端实测：本地生产构建 `next start -p 3121` 用 Playwright 覆盖 15 视口 × 5 态 = 75 场景（1440×900、1280×800、1024×768、768×1024、760×900、430×932、390×844、390×720、375×667、360×800、360×685、360×650、320×568、横屏 844×390/667×375；登录密码/验证码、注册、忘记密码发送/设密）：全部 `scrollWidth === innerWidth`、越界元素 0、pageerror 0、console error 0、有效触控目标 ≥44px；短视口通过真实 `mouse.wheel` 可滚到底且页脚完整可见；360×650 与 360×663 注册页紧凑排版可一屏容纳，320×568 与横屏可滚动到底。关键几何对比 360×685/390×844/1440×900 × 5 态 15/15 通过（关键输入框、主按钮、返回链接误差 ≤2px，验证码登录切换视觉中心一致）。证据：`output/ui_acceptance/current/auth/{geometry_report.json,multiviewport_report.json,capture_report.json,diff_report.json}`（gitignored）；截图 `tmp/auth_final_*`、`tmp/auth_md_*`。边界：未做真机 iOS/Android/微信浏览器、软键盘与安全区实机验收。

#### 6.24 认证页手机浏览器“桌面模式”适配（2026-12-24）

- 问题：手机浏览器开启“桌面版网站”时，以约 980px 宽的虚拟视口渲染再整体缩放到手机屏幕（720px 截图约 0.73 倍）。此前 `.frame` 仅用 `padding-top: clamp(56px, 15vh, 150px)` 顶部留白且缺少垂直居中，虚拟视口高达约 1700–1900 CSS px 时 `15vh` 被截到 150px，登录区停在页面上方、下方出现大片空白；同时桌面 400px 版心与 54px 控件缩小后观感偏小。
- 修复：新增全局 `--auth-*-coarse` token（版心 560px、Logo 60px、字标 46px、标题 28px、控件高 66px、输入字号 19px、主按钮字号 19px、触控目标 60px、页脚 15px 等）；`globals.css` 在 `(hover: none) and (pointer: coarse) and (orientation: portrait) and (min-width: 721px) and (min-height: 1100px) and (max-aspect-ratio: 2/3)` 下让 `.auth-public-shell` 垂直居中并扩大页脚字号/链接热区；`auth.module.css` 在同条件下放宽版心、放大标题/输入框/按钮/链接字号与控件高度，并按 720/980 缩放比保证有效触控目标折算后 ≥40px。媒体查询限定粗指针竖屏高视口，不匹配 1440×900、1280×800 等真实桌面，也不匹配 720px 以下普通手机移动布局与 768×1024 平板。
- 验证：本地构建在既有 15 视口 × 5 态基础上新增 4 个手机桌面模式视口（980×1720、980×1900、1024×1800、980×1500，非 mobile 布局 + 触屏粗指针），共 19 视口 × 5 态 = 95 场景 0 失败：桌面模式组垂直中心偏差 ≤2px、版心宽 560px、控件高 66px、有效触控目标折算 ≥40px、无横向溢出/无 pageerror/console error、页面无需滚动且页脚完整可见；原有 360×685/390×844/1440×900 原型几何 15/15 通过（≤2px）。截图 `tmp/auth_md_phone_desktop_980x1720_*.png` 等，报告 `output/ui_acceptance/current/auth/{multiviewport_report.json,geometry_report.json,capture_report.json,diff_report.json}`（gitignored）。生产发布：部署前备份 `database_20261224T102250Z.dump`，当前生产 `/opt/ragbase/current → /opt/ragbase/releases/20261224T102146Z`（提交 `4638cd5`，本地构建 BUILD_ID `wr5rVVyuFlm8t9ZhccHc6` 与远端一致，迁移幂等 11/11，`ragbase-web` 与三个 Worker 均 active，近期错误日志为空）。线上复测：1440×900（版心 400、控件 54）、390×844（版心 350、控件 52）、360×650 注册页真实滚轮可滚到底（`scrollY=max=10`）、手机桌面模式 980×1720（版心 560、控件 66、垂直中心偏差 0）均无横向溢出/越界/pageerror/console error，页脚可见；回滚保留 `20261224T081603Z`（`5ef0909`）。边界：为 Chromium 触屏/桌面模式模拟，真机 iOS/Android/微信浏览器仍待物理设备确认。

#### 6.25 移除短视口紧凑规则、恢复移动端原型节奏（2026-12-24）

- 问题：6.23 新增的 `@media (max-width: 720px) and (max-height: 684px)` 会在常见手机浏览器可视高度（如 360×648，浏览器工具栏占用后）命中，把 `.frame` 顶部留白从原型约 91px 压到 48px 并收紧字段/协议/操作间距；页面虽能一屏容纳，但正常手机版显得上移、头重脚轻，属于为短屏兜底而牺牲主要移动端观感。原生文档滚动已在 6.23 恢复，不需要再靠压缩间距把内容硬塞一屏。
- 修复：移除上述 684px 紧凑媒体查询及仅供其使用的 `--auth-*-short` token；保留短屏原生滚动、横屏低高度规则、粗指针手机桌面模式放大规则、44px 触控热区与 token 化。恢复后 360×648/360×650 登录页回到原型留白（顶部约 91px），注册页内容高度超出视口时由真实滚轮/触摸滚动到底部页脚，不再裁切。
- 验证：本地生产构建新增 360×648（DPR2，与用户手机可视高度一致）审计，共 20 视口 × 5 认证态 = 100 场景 0 失败：无横向溢出、越界、pageerror、console error，可滚动场景真实 `mouse.wheel` 均可到底且页脚完整可见；360×685/390×844/1440×900 原型几何 15/15 通过（≤2px）；粗指针手机桌面模式 980×1720 等组仍居中放大（版心 560、控件 66、垂直中心偏差 0）。证据：`tmp/auth_md_mobile_360x648_*.png`、`output/ui_acceptance/current/auth/{multiviewport_report.json,geometry_report.json}`（gitignored）。**更正**：6.23/6.24 中关于 684px 紧凑规则与“360×650 一屏容纳”的描述自此不再适用，以本节为准。生产发布：备份 `database_20261224T104516Z.dump` 后切换 `/opt/ragbase/current → /opt/ragbase/releases/20261224T104423Z`（提交 `c268bc2`，BUILD_ID `97Oj8j3h4m_iSyIH7Mg3G`，迁移幂等 11/11，服务 active，错误日志为空）；线上 360×648 实测登录页 `brandTop=90.7`（恢复原型留白）、`docHeight=648`、页脚底 610.7 可见，注册页 `docHeight=751`、真实滚轮 `scrollY=max=103` 且页脚底=648 可达，无溢出/错误；截图 `tmp/live_mobile_360x648_{login,register}.png`。


#### 6.26 认证页移动端像素级对齐与协议企业化改写（2026-12-24）

- 问题：用户反馈四项手机端缺陷——① 页脚备案号未贴底且多出“个人知识库”和“隐私政策/用户协议”；② 登录页“忘记密码”上方协议告知折成两行；③ 注册页出现额外的“注册账号”大标题；④ 隐私政策与用户协议正文/元信息泄露个人姓名与个人 QQ 邮箱。
- 修复：`src/components/auth/auth_shell.tsx` 支持仅视觉隐藏标题并在 `hideHeading` 时保留居中说明，新增 `pageKind` 标记；`register_form.tsx` 隐藏“注册账号”标题、保留 DeepSeek 同位置说明；`auth.module.css` 与 `globals.css` 按 DeepSeek 手机端真实几何对齐：12px 边距、336px 版心、登录品牌顶 96/注册 60、输入框 48px、字段间距 22px、协议 12px/18px 单行、操作链接 12px、主按钮 42px/14px、底部切换 44px 触控热区；`.stage` 自适应撑开使认证页脚贴底，认证页脚仅保留居中单行 ICP（13px、页脚内框 604–624，360×648 视口底 648），桌面与手机桌面模式同样隐藏品牌/协议重复入口；`policy_content.ts` 整体重写为企业版《隐私政策》v2.0（12 节）与《用户协议》v2.0（13 节），运营方统一为“RagBase 服务运营方”，联系邮箱统一为 `support@odopen.top`，移除个人姓名与个人 QQ 邮箱。
- 验证：本地生产构建（dummy env，`next start -p 3121`，注入真实备案号）360×648/390×844 量测：登录输入框 y180–228/250–298、协议 y320–338 单行、操作行 y362–380、按钮 y392–434、切换触控区 y438–482、页脚内框 y604–624；注册说明 y144–161、输入 y185/255/325/395（48px）、协议 y465–483 单行、按钮 y503–545、返回登录 y561–581、页脚同登录；h1 “注册账号”视觉不可见（sr-only）；错误态与验证码态协议仍单行、无横向溢出、无 console/pageerror。手机桌面模式 980×1720：版心 560、控件 66、主内容块视觉中心 y822.5（DeepSeek 828.8，差 6.3px）、页脚仅 ICP 贴底。`/privacy`、`/terms` 200，正文含“RagBase 服务运营方 / support@odopen.top / v2.0”，个人姓名与个人 QQ 邮箱计数 0。定向单测 `ui_auth_form`、`ui_routes`、`ui_site_config_admin`、`ui_settings_about`、`legal_policy_content` 共 25 用例通过；`npm run typecheck`、定向 ESLint、Prettier、`npm run build` 通过；远程 CI run 51575951212 全部 success。提交 `b927b43`。
- 生产发布与线上复测：备份 `database_20261224T113648Z.dump` 与配置；发布 `/opt/ragbase/releases/20261224T113649Z`（提交 `b927b43`，BUILD_ID `4voxURj07bKKJvYniTSjT`，配置校验通过、迁移幂等 11/11、web 与三个 Worker 均 active、错误日志为空、健康接口 200）。线上 360×648 复测与本地几何一致：登录/注册 `scrollHeight=648`、页脚仅显示“湘ICP备2026028528号-1”且内框 604–624、登录与注册协议均单行、注册页“注册账号”标题不可见、`/privacy` 与 `/terms` 无个人身份信息；证据图 `output/ui_acceptance/current/auth/deepseek_vs_ragbase_mobile_fixed.png`，线上原始截图 `tmp/auth_mobile/live/`。回滚版本保留 `20261224T104423Z`（`c268bc2`）等。
- 人类事项：协议联系邮箱使用角色地址 `support@odopen.top`，上线后请确认该邮箱已开通并可收信；如需改为既有企业邮箱，仅需替换 `policy_content.ts` 中常量并重新发布。历史提交/文档中的旧记录未改写，当前公开协议页已完全脱敏。

#### 6.27 协议页滑动回归与全站品牌图形统一（2026-12-24，仅本机修复，未推送/未部署）

- 问题：① `/privacy`、`/terms` 长文无法滑动，页面底部内容不可达；② 新渐变飘带 Logo 仅登录/注册页生效，工作台侧栏、首页空态、站点配置预览、公开协议页页头及默认 logo/favicon 资源仍使用旧蓝色方形校徽。
- 修复：`globals.css` 将原生文档滚动恢复规则扩展到 `.public-doc-page`（`html/body height:auto; min-height:100%; body overflow-y:auto`），解决工作台全局 `body{overflow:hidden}` 导致协议页无法滑动的问题；`components/icons.tsx` 的 `BrandLogo` 替换为新版渐变飘带图形并支持 `className`，`brand_lockup.tsx` 复用同一组件；`assets/logo/default_logo.svg`、`default_favicon.svg` 同步更新为新图形；`public_page.ts` 为公开页元数据补充默认新 Favicon 回退；`app/layout.tsx` 默认标题改为 RagBase 并登记新 Favicon；首页透明图标阴影改用 `drop-shadow`。
- 验证（本机 dummy 环境生产构建 + `next start -p 3121`）：360×648 触屏真实滑动后 `/privacy` scrollY=509、`/terms` scrollY=524；滚到底 scrollY 分别 5492/4832（等于最大滚动距离），末节“12. 联系我们”“13. 联系方式”与页脚均在视口内（页脚 y597–648）；桌面 1440×900 滚轮滑动与底部可达；无横向溢出、无 pageerror/console error。登录/注册/协议页均渲染 3 段新飘带路径，Favicon 链接指向 `/assets/logo/default_favicon.svg`，两份默认 SVG 含新渐变且无旧 `#1f6feb`/`<rect>`；`validateLogoBuffer` 校验通过。`npm run typecheck`、定向 ESLint、Prettier 与 5 个相关单测文件 25/25 通过；新增 `tests/unit/brand_assets.test.ts` 与 `tests/e2e/auth.spec.ts` 协议滑动回归用例（E2E 待远程 CI 执行）。
- 边界：本轮按用户要求仅修改本机工作区，未提交、未推送、未部署；线上仍是 `20261224T113649Z`（`b927b43`），上述修复尚未上线。线上站点配置 `site_name` 仍为“个人知识库”，侧栏/公开协议页品牌文字读取该配置；本站本轮未修改远程配置，待允许动远程后可在站点配置中改为 RagBase。登录后工作台侧栏、首页空态与站点配置预览共用新版 `BrandLogo`，因本机无数据库未做登录态截图验证。

#### 6.28 提示与反馈体系企业化改造本机验收（2026-12-24，仅本机，未推送/未部署）

- 触发与范围：方案 A 本机完成提示与反馈体系专项修复，并与 6.27 协议页滚动、全站 Logo 修复合并验收；在用户明确授权前未 commit/push/deploy，未改线上配置或数据。测试用例对应 `TC-RB-UI-001~018`、`TC-RB-WB-UI-002~004`、`TC-RB-AUTH-005/011/017~019`。
- 视觉规范：Toast 四级（success/info/warning/error）同屏最多 3 条，success/info 4000ms、warning 6000ms、error 8000ms；warning 采用三角图标与 `--color-warning`，error 采用 `--color-danger*` token，关闭按钮 `aria-label="关闭提示"`，普通用户主文案不直接展示请求编号，`request_id` 保留在错误对象、日志和后续结构化排障详情中；错误 `role=alert`/`assertive`，其余 `role=status`/`polite`。字段校验错误位于输入框下方（`.inline-error`）；服务端凭据错误位于表单顶部，错误条右侧提供“找回密码”，表单下方仍保留独立“忘记密码”；429 限流为 warning 级提示+实时倒计时+按钮禁用“请等待 Ns”；页面错误态统一 `PageErrorState` + “重试”；同一次失败只保留一个主载体（禁止内联错误与同义 Toast 双通道）。深色模式对比度实测：error 7.66、页面错误 8.36/10.23、warning 8.95。
- 退出体系：桌面账户菜单末项“退出登录”（danger），新增其前“退出全部设备”（danger，确认弹窗→真实 `/api/v1/auth/logout-all` 204）；移动端图标栏新增 40×40 平级退出按钮（`aria-label="退出登录"`），确认弹窗 ≤2 步退出；退出后登录页“已退出登录”仅展示一次，URL query 清理后刷新不再出现。验收中发现并修复移动端弹窗被 `.sidebar`（z-index 120）遮挡左侧的问题：将 `--z-modal` 由 100 提升至 140（Toast 200 仍最高）。
- 截图与实测（`output/feedback_fix_20261224/`，34 项行级证据见 `acceptance_results.json`）：`01_login_field_error_light.png` 字段下错误；`02_login_invalid_credentials_light.png` 401 顶部提示+找回密码；`03_login_rate_limit_warning_light.png` 429 warning+倒计时+禁用；`04_account_menu_admin_light.png` 8 项菜单与 danger 退出项；`05_toast_warning_attachment_limit_light.png` 第 6 附件警告 Toast；`06_toast_error_request_id_dedupe_light.png` 3 次错误去重+请求编号；`07_site_config_inline_error_light.png` 站点配置仅内联错误+请求编号；`08_toast_error_dark_request_id.png`、`09_toast_warning_dark.png` 深色 Toast；`10_mobile_rail_logout_light.png` 移动图标栏退出按钮；`11_mobile_logout_confirm_light.png` 移动确认弹窗（层级修复后居中完整）；`12_logout_notice_once_light.png` 退出后一次性提示；`13_logout_after_reload_no_notice.png` 刷新后无提示。验收脚本 `tmp/feedback_acceptance.ts`，日志 `tmp/feedback_acceptance_run.log`，`consoleErrors=[]`。
- 自动化：定向 Vitest 4 文件 22/22、`npx tsc --noEmit`、定向 ESLint、`npm run build` 通过；全量 Vitest 交远程 CI。限制：未真机 iOS/Android/微信浏览器验证；改动尚未提交推送与部署，线上仍为旧提示行为。

#### 6.29 反馈载体第二轮收敛截图清单（2026-12-25，仅本机，未推送/未部署）

- 范围：知识库列表批量删除部分失败、知识库导入（本地文件校验/数量上限/上传失败）、移动端退出短 Toast；模型服务绑定失败、用量页禁用按钮、重建索引未开放说明由静态契约测试覆盖。
- 截图目录：`output/feedback_fix_round2_20261225/`；结构化结果：同目录 `acceptance_results_round2.json`（`allPassed=true`）；脚本：`tmp/feedback_acceptance_round2.ts`；服务日志：`tmp/feedback_round2_server.log`。
- 清单：
  1. `01_login_invalid_credentials_desktop.png`：1440×900 登录 401，表单顶部「邮箱或密码不正确」+ 右侧「找回密码」，无请求编号，邮箱保留、密码清空。
  2. `02_login_rate_limited_desktop.png`：429 warning「尝试过于频繁，请在 45 秒后重试」，提交按钮禁用并显示「请等待 Ns」。
  3. `03_kb_batch_delete_partial_failure_desktop.png`：批量删除 1 成功 1 失败，页面级红色错误条「已移入回收站 1 个，1 个失败，失败的已保留选中，可重新删除」，失败卡片保持选中，底部撤销条保留；无同义 Toast。
  4. `04_import_invalid_file_inline_error_desktop.png`：上传 `.exe` 后拖拽区下方红色内联错误「以下文件无法导入：not_allowed.exe（不支持的文件类型）」，`下一步` 禁用。
  5. `05_import_max_files_inline_error_desktop.png`：一次选 6 个文件，提示「本次仅保留前 5 个」，表格 5 行，无 Toast。
  6. `06_import_upload_failure_inline_desktop.png`：上传接口 500 后每行显示失败原因 + 「导入失败」标签 + 「重试」，无 Toast。
  7. `07_logout_toast_mobile.png`：390×844 退出后仅短 Toast「已安全退出登录」，无内联常驻成功条。
  8. `08_logout_after_reload_mobile.png`：刷新后 Toast 数 0、`logout` 参数不残留。
- 验收口径：同一次失败不得同时出现在内联错误与 Toast；行级失败必须有可见原因与恢复动作；门禁提示必须贴近触发控件并关联 `aria-describedby`；未开放能力使用禁用控件 + 就近说明。

#### 6.30 反馈载体企业规范复核与第二次收口（2026-12-25，仅本机，未推送/未部署）

- 触发：用户质疑「这展示方式符合企业规范吗」。逐张复核 6.29 的 8 张截图并采样像素后，确认 6 项偏差，其中 3 项违反上一轮自定的单通道规则。**作废范围**：6.29 中「登录错误条右侧提供找回密码」「批量删除错误条同时报成功与失败」「导入上限以红色错误条提示」三项口径自本节起不再适用；其余（请求编号隐藏、退出短 Toast、行级重试）继续有效。
- 复核发现的偏差与判定：
  1. 导入页文件数量上限同屏两处播报（拖拽区「已达到最大文件数量」+ 红色错误条「本次仅保留前 5 个」），且拖拽区仍为激活态、错误条之下按钮仍可点 —— P1。
  2. 禁用主按钮白字压浅蓝：`下一步` #B9CDF8 底 vs 白字 1.60:1、限流按钮 #6199F0 vs 白字 2.87:1，形似可点 —— P1。
  3. 批量删除部分失败时成功项被陈旧列表响应带回，失败项勾选与蓝描边并存，成功与失败状态不可区分；结果条又复述了撤销条的成功数 —— P1。
  4. 上传失败行状态徽标与原因文本重复表达，「重试」为裸文字且紧贴删除图标；全失败时主按钮仍写「开始上传」 —— P2。
  5. 登录错误为无容器裸红字，且错误条「找回密码」与下方「忘记密码」并存 —— P1（重复入口）。
  6. 错误条横跨内容区、关闭钮距文案过远 —— P2（保留观察，本轮不改）。
- 修复：
  - 登录/注册/找回密码的表单级提示改为有边界提示块（`AuthNotice variant="block"`：`--color-danger-tint` 底、`--color-danger-border` 边框、圆角 10、图标 + 文本），凭据错误按用户确认的方案 B 收敛为「仅提示文案」，恢复入口只保留表单下方「忘记密码」。
  - 新增 `--color-disabled-bg/-border/-text`（浅色 #f2f4f7 / #e4e7ec / #667085，深色 #262b33 / #333a44 / #9aa3b2），`.btn`、`.fgi-btn`、`.fg-btn-primary/-default/-danger`、认证主按钮的禁用态一律改为中性灰；认证按钮加载态 spinner 配色同步；`opacity` 兜底全部移除。
  - 导入页数量上限只由拖拽区承载：达 5 个后拖拽区置灰（`--color-disabled-bg`、`cursor: not-allowed`、`aria-disabled`）并显示「已达上限，本次有 N 个文件未加入 / 请先在下方表格移除文件，再继续添加」，`localError` 不再承载上限；拖拽区说明由 3 行合并为 2 行。
  - 批量删除：结果条只报失败（「1 个知识库删除失败，已保留选中，可重新删除」），成功由 `kb-undo-bar` 单独播报并提供撤销；成功后重新拉取列表改为 `await` 并剔除已删除项，杜绝陈旧响应回填；单条删除与批量全成功的同义成功 Toast 移除。
  - 上传失败行：「重试」改为带边框 52×28 按钮、与删除图标间隔 8px；全部失败时主按钮文案为「共 N 个文件 | 全部重试」（`stepButtonLabel(..., allFailed)`）。
- 复测（本机，同一脚本 `tmp/feedback_acceptance_round2.ts`，结果 `output/feedback_fix_round2_20261225/acceptance_results_round2.json`，`allPassed=true`）：
  - 登录错误块 `background rgb(253,236,235)`、`border 1px rgb(242,184,181)`、文字 `#b42318` → **5.75:1**；`noticeHasRecoveryLink=false`、页面「忘记密码」入口 1 处、密码清空。
  - 禁用按钮文字 `#667085`：限流按钮 4.51:1（原 2.87）、`下一步` 4.51:1（原 1.60）。
  - 导入上限：拖拽区背景 `rgb(242,244,247)`、`cursor=not-allowed`、`.fgi-local-error` 数量 0、表格 5 行、无 Toast。
  - 批量删除：`cardsBefore 3 → after 2`（精确减 1）、结果条不含「已移入回收站」、撤销条「已将 1 个知识库移入回收站 / 撤销」、`toastTexts=[]`。
  - 上传失败：行内原因 + 带边框「重试」、主按钮「共 5 个文件 | 全部重试」、无 Toast。
- 验证链：`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`prettier --check`、`npm run build` 均通过；定向 Vitest 8 文件 **69/69**（`ui_feedback_contract` 12 项含新增「禁用态令牌与无 #b9cdf8」「上限不进 localError」断言）。全量 Vitest 仍交远程 CI。
- 截图（同目录，覆盖旧版）：`01_login_invalid_credentials_desktop.png`、`02_login_rate_limited_desktop.png`、`03_kb_batch_delete_partial_failure_desktop.png`、`04_import_invalid_file_inline_error_desktop.png`、`05_import_max_files_inline_error_desktop.png`、`06_import_upload_failure_inline_desktop.png`、`07/08_*mobile`。
- 已知遗留：错误条内容限宽（P2）未做；模型服务绑定错误条、用量禁用按钮、重建索引未开放说明仍只有静态契约覆盖；深色模式下新增提示块与禁用态未单独截图；未做真机与读屏软件验证；改动仍未提交、未推送、未部署。

#### 6.31 反馈载体第三轮收口：限宽、字段级错误与中性提示（2026-12-25，仅本机，未推送/未部署）

- 触发：用户「修复所有问题，完美修复，不知道的参考企业常用方案」，并要求按前端开发 / 后端开发 / 单元测试与回归验证三个 Skill 执行。
- 本轮改动：
  1. 动作错误条内容限宽：`.kb-action-error` 增加 `width: fit-content; max-width: 100%; box-sizing: border-box`，关闭钮回到文案右侧，不再横跨整行（残留 P2 结清）。
  2. 认证错误红统一：`--auth-danger: #b42318`，认证输入框错误阴影改用 `color-mix(in srgb, var(--auth-danger) 12%, transparent)`；提示块、字段错误、按钮焦点同源。
  3. 未开放说明改中性：新增 `.ri-param-notice`（`--color-surface-low` 底、`--color-border` 边、`--color-text-variant` 字），重建索引「该参数暂未开放」由告警红改为中性说明，保留 `role="status"`。
  4. 模型绑定失败下沉到字段级：`bindingError` 由 `string` 改为 `{ key, message }`，错误条渲染在对应角色下拉正下方（`#fgAiBindingError`，宽度与下拉对齐），`aria-describedby` 只指向该行 select；移除「默认模型角色」区块顶部三行共用的错误条。
  5. 用量页清除入口：按钮与说明改为上下两行（`flex-direction: column; align-items: flex-end; gap: 6px`），说明文案去掉重复的动作名，改为「暂未开放，当前保留真实用量数据」，颜色提到 `--color-text-variant`。
  6. 修正上轮误用的不存在令牌（`--color-surface-muted`、`--color-text-secondary`）。
- 对比度测量方法修正：此前脚本按 `getComputedStyle` 字符串匹配 `rgba()`，遇到 `color(srgb …)` 或半透明底色会返回 `null`。本轮改为在页面内用 canvas 逐层合成祖先背景取实际像素，再算 WCAG 对比度，测量值可直接复算（`tmp/feedback_acceptance_round3.ts` 的 `measuredContrast`）。
- 本机验收（脚本 `tmp/feedback_acceptance_round3.ts`，端口 3112，结果 `output/feedback_fix_round3_20261225/acceptance_results_round3.json`，`allPassed=true`）：
  1. `01_kb_action_error_compact_light.png`：批量删除部分失败，错误条宽 **350px**（内容区 1180px），文字 `#b42318` / 底 `#f9eded` → **5.75:1**，`narrowerThanContent=true`。
  2. `02_kb_action_error_dark.png`：深色主题同一错误条，文字 `#ff9d99` / 合成底 `#362f36` → **6.52:1**。
  3. `03_import_local_error_light.png`：导入非法文件，`#fgiLocalError` 文字 `#b42318` / 底 `#fdeceb` → **5.75:1**；`下一步` 禁用态 `#667085` on `#f2f4f7` → **4.51:1**。
  4. `04_usage_clear_disabled_hint.png`：清除按钮 `disabled=true`、`aria-describedby=fgUsageClearHint`、说明「暂未开放，当前保留真实用量数据」、点击无效（`disabled-blocked`）。
  5. `05_ai_binding_error_inline.png`：注入 `PUT /api/v1/model-bindings` 500 后选择「暂未配置」，错误条出现在「默认助手模型」下拉正下方，宽 247px，`selectDescribedBy=fgAiBindingError`，`toastTexts=[]`，无请求编号，对比度 **5.75:1**。
  6. `06_reindex_option_notice.png`：点 `.ri-unsupported` 后 `.ri-param-notice` 显示「该参数暂未开放，当前仅支持分块存储，以及分块大小与重叠设置」，`role=status`，文字 `#46546a` / 底 `#f6f8fb` → **7.21:1**，`usesDangerColor=false`。
- 验证链：`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`prettier --check`、`npm run build` 全通过；定向 Vitest 8 文件 **73/73**（`ui_feedback_contract` 14 项，新增限宽/中性提示/字段级绑定错误/用量说明分行与令牌修正断言）；第二轮脚本回归 `allPassed=true`。全量 Vitest 仍交远程 CI。
- 已知遗留（本轮新发现，未在本任务内改动）：深色主题覆盖是**设计系统级缺口**——`reindex` 之外，导入向导（`.fgi-*`）与资料管理/资料列表（`.fg-v9-*`）等旧页面在上层切换深色后仍渲染浅色面板（实测 `.fgi-dropzone` 深色下仍为 `rgb(249,251,253)`、文字仍为浅色）。本轮取证改为「深色载体只在支持深色的页面取证」（知识库列表错误条），不再把主题缺口混入载体验收。建议单独立项「深色主题全站覆盖」，需另行排期。
- 说明：`.reindex-page` 的深色画布 + 白色卡片是原型既有设计（`background:#0f1117`），非主题缺陷，6.31-06 为该设计的浅色主题截图。
- 状态：改动仍在本机工作区，**未 commit、未 push、未部署**，线上 `https://ragbase.odopen.top` 仍为 20261224T113649Z。

#### 6.32 深色主题从「遗留」升级为缺陷登记（2026-12-25）

- 定性变更：上节把深色覆盖写成「已知遗留，建议立项」，用户指出「深色主题这个也是测试缺陷」——本轮改为按缺陷管理，进入缺陷清单而不是留在设计说明里。
- `DEF-2026-12-25-01`（S2/P1）深色主题未覆盖早期设计系统页面：
  - 实测对象与值：导入向导 `.fgi-dropzone` 深色下背景仍 `rgb(249,251,253)`、文字仍为浅色；资料管理 `.fg-v9-table` / `.fg-v9-filterbar` 与模型服务卡片硬编码 `#fff` / `#f8fafc`；重建索引 `.ri-panel` 固定 `background:#fff; color:#1f2329`。
  - 根因：`src/app/globals.css` 全文只有 34 条 `:root[data-theme='dark']` 规则，早期页面用字面色值而非令牌，主题切换无法作用到它们。
  - 影响：切深色后同一页面出现浅色面板与深色外壳并存，正文对比度与观感均不达标；不涉及数据与安全。
  - 期望：面板、边框、文字、表格斑马纹、输入框全部走令牌，对比度 ≥4.5:1。
  - 修复路径（待立项）：① 先把四组页面的字面色值替换为令牌（`--color-surface` / `--color-border` / `--color-text` 系列）；② 补深色截图基线与「硬编码 #fff 背景」静态检查（对应 `DEF-2026-12-25-02`）；③ 逐页复测 `TC-RB3-UI-003/004` 与 `A11Y-005`。
- `DEF-2026-12-25-03`（S3/P2，观察项）：重建索引页 `.reindex-page` 固定深色画布 + 白色卡片，在浅色主题下仍为深色。属原型既有设计，未确认是否为最终意图，需产品确认后再决定是否跟随主题。
- 用例侧配套：`TC-RB3-UI-003` / `UI-004` 是**预期失败**用例（修复前必须失败），修复后转绿，作为缺陷关闭的判据；`TC-RB3-UI-002` 为深色提示块正向用例（6.52:1 通过），说明「深色部分达标」与「深色整体未覆盖」是两件事。

#### 6.33 深色主题全站覆盖修复（DEF-2026-12-25-01 关闭，2026-12-25）

- 结论：`DEF-2026-12-25-01`（S2/P1）已修复。本机生产构建下 15 个页面深色扫描 offenders 全为 0，浅色主题像素回归最大差异 **0.569%**（阈值 1.0%），依赖的历史缺陷全部转绿。
- 方案选型（企业常用 + 2026 现行做法，逐项试过再定）：
  1. 先试 CSS 原生 `light-dark()` + 回退声明（渐进增强写法）。构建产物中该函数被 Next 16 的 Lightning CSS 按浏览器目标降级移除，产物内 `light-dark(` 计数为 0，深色完全不生效 → **否决**。
  2. 再试「字面色值整体替换为既有语义令牌」。浅色下出现可感知色阶漂移（`#8b8e96→#7a879a`、`#344054→#46546a`），违背「浅色像素不变」→ **否决**。
  3. 采用**双层令牌**：把字面色值升级为带属性语义的 `--t-<bg|fg|bd>-<原字面值>` 变量，`:root` 中取原字面值（浅色像素严格不变，可证明），`:root[data-theme='dark']` 中映射到语义令牌；灰阶按亮度分桶自动归类（色度 ≤48 视为灰阶，避免藏青 `#172033` 被误判为品牌色而漏映射），高彩度品牌色走显式映射表。最终规模：**1389 处 `var(--t-*)` 引用、416 个令牌变量**（浅色 416 + 深色 416），`color-scheme: light/dark` 与 `--color-accent-text`（深色 `#8fb2ff`）一并补齐。
  4. 二级色阶单独覆盖：`.fg-cs-page`（模型服务/用量页自带 15 个 `--cs-*` 令牌）在深色下提供整族覆盖，不再靠父级继承；`.rag-settings-savebar` 的 `rgba(255,255,255,.94)` 改为 `color-mix(in srgb, var(--t-bg-ffffff) 94%, transparent)`。
- 复测证据（生产构建 `npm run build` + `next start -p 3122`，脚本 `tmp/theme_shots.ts`，结果 `output/dark_theme_audit/after_dark5/`）：
  1. 深色 offenders：home / knowledge_bases / kb_detail / kb_import / knowledge_items / item_detail / item_reindex / ai_services / usage / settings_general / settings_memory / settings_data / about / site_config / login 全部 **0**。扫描口径：面积 ≥1500px² 元素，合成实际背景亮度 >0.55 视为浅色残留，正文对比度 <3:1 视为低对比。
  2. 浅色回归：以同一构建、未迁移版本（`ref_light`）为基线，与迁移后（`tok5_light`）逐页做像素差分（RGB 任一通道差 >6 计为差异像素）：14 页 0.000%，ai_services 0.182%、usage 0.211%、knowledge_bases 0.569%，最大 0.569% ≪ 1.0% 阈值。
  3. 深色下 `settings_data` 曾残留 2 处禁用按钮对比度 2.48，根因为激活态底色 `#e2e3e6` 未进灰阶桶；迁移后为 `var(--color-disabled-bg)`，禁用态与主题一致。
- 配套缺陷：`DEF-2026-12-25-02`（缺深色自动化守卫）一并关闭，新增 `tests/unit/ui_theme_tokens.test.ts` 4 项断言：① 两套主题都声明 `color-scheme`；② 每个 `--t-*` 在深色块必须有同名覆盖（防漏映射）；③ 全文件不允许出现 `background: #fff/#ffffff` 硬编码；④ `.fg-cs-page` 必须有深色整族覆盖且 `--color-accent-text` 双端齐全。
- 同轮发现的第二个真实缺陷（已修）：`next.config.ts` 未配置任何安全响应头，`/login` 响应缺少 `X-Content-Type-Options` / `X-Frame-Options` / `Referrer-Policy` / CSP。已按 2026 基线补齐 `nosniff`、`DENY`、`strict-origin-when-cross-origin`、`Permissions-Policy`、`COOP`、保守 CSP（`frame-ancestors 'none'`、`object-src 'none'`、`base-uri 'self'`、`form-action 'self'`，script/style 暂留 `'unsafe-inline'`，待 nonce 中间件后收紧）与 HSTS；对应用例 `TC-RB-SEC-005` 由失败转通过。
- 第三个真实缺陷（已修，本轮早前提交于工作区）：认证表单缺 `method`，JS 未水合时以 GET 原生提交会把密码写进 URL。三个认证页所有 `<form>` 补 `method="post"`，并新增 `tests/unit/ui_auth_form_markup.test.ts` 断言兜底。
- 验证链：`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`prettier --check`、`npm run build` 全通过；定向 Vitest **11 文件 84 项全绿**（原 8 文件 76 项 + 新增主题守卫 4 项 + 认证表单守卫 4 项）。
- 遗留与待确认：`DEF-2026-12-25-03`（重建索引页固定深色画布）仍待产品确认是否跟随主题；真机 Safari/Firefox 与深色系统偏好下的实机验证未执行（本机仅有 Chromium headless）；改动仍在本机工作区，**未 commit / 未 push / 未部署**，线上仍为 `20261224T113649Z`。

#### 6.34 输入区信息架构收敛（＋ / 模型 / 发送，资料行移出输入卡，2026-12-26）

- 变更范围：首页 `src/app/(app)/home_client.tsx` 与会话页 `src/app/(app)/chat/[id]/chat_client.tsx` 的输入区，`src/lib/ui/chat_home.ts` 的 `HomePopover`，样式 `src/app/globals.css`，断言 `tests/e2e/chat_ui_states.spec.ts`。
- 结构（两页一致）：`.composer-stack` 为定位容器，内部自上而下为「卡外资料行 `.chat-attach-row`」→「输入卡（`.chat-input-card` / `.composer-float`）」→「浮层面板」。卡内工具行只保留三个控件：`＋`（`.chat-plus`，资料与知识库范围）、模型胶囊（`.chat-model-pill`，显示真实模型名）、发送（`.chat-send`）。
- 收进 `＋` 面板的能力：知识库范围单选、关联已索引资料多选（上限 5）、会话页另含长期记忆入口；模型面板只显示当前绑定模型名与跳转「模型服务」，不引入无数据支撑的推理强度档位。
- 原因：输入卡内堆叠知识库、模型、附件、语音等多个同类入口会让主操作（输入 + 发送）失焦；平台惯例是把低频的资料范围选择收进单一 `＋` 入口，已选资料以 chip 形式贴在卡外上方，卡片内只留模型与发送。
- 验证（本机，2026-12-26）：
  1. `npx tsc --noEmit` 通过；改动文件 `eslint` 无告警；`npm run build` 通过。
  2. 定向 Vitest `tests/unit/ui_chat_home.test.ts` 6 项通过。
  3. 结构级视觉验收：以生产构建产物 CSS + 新结构 DOM 在 390×844 与 1440×900 两个视口渲染（`tmp/harness_m_home.html`、`tmp/harness_d_chat.html`，截图在 `output/composer_ia_20261226/`）。实测：资料行高 30、位于卡片上方 8px；`＋` 32×32 触控块；模型胶囊高 32、圆角 12、底色为 5.5% 中性色（深色主题为 7% 白）；发送按钮靠右；`＋` 面板锚定在栈容器上方 8px，不遮挡资料行。
  4. 深色主题：胶囊/资料 chip/面板均走语义令牌，深色下分别为 7% 白、`#24252d`、`#24252d`，无白色残留。
- 未执行（如实记录）：本机无 Docker/PostgreSQL/Redis，无法起完整登录态实例，因此**未做登录后真机 E2E 截图**；`tests/e2e/chat_ui_states.spec.ts` 的输入区断言已按新 IA 改写但未在本机执行，留给具备数据库环境的 CI 跑。
- 已知取舍：桌面端会话输入卡高度仍为 158px（沿用既有版式），工具行贴底；移动端卡片高度由内容决定，资料行横向可滚动，超过 5 个不换行。

#### 6.35 输入区第二轮落地（共享组件、真实上传、模型切换、空态，2026-12-26）

- 变更范围：新增共享组件 `src/components/composer/composer_parts.tsx`（`ComposerAttachmentTrack` / `ComposerPlusMenu` / `ComposerModelMenu`），重写 `src/lib/ui/chat_home.ts` 的知识库多选与附件模型，两页 `page.tsx` 注入模型列表与三个绑定 ID，`home_client.tsx` / `chat_client.tsx` 接入真实上传、解析轮询与模型切换，`globals.css` 清理旧 `.chat-attach-*` / `.chat-pop*` 面板样式并补 `.cmp-*`。
- 结构（两页一致，组件共享）：`.composer-stack` → 「卡外附件轨道 `.cmp-files`（`232×56` 卡，类型块 + 文件名 + 副行 + 圆形移除，横向滑动不折叠）」→「输入卡」→「浮窗」。卡内工具行只有 `＋`（`.chat-plus`）、模型胶囊（`.chat-model-pill`）、发送。
- `＋` 面板：主级只有两项「上传文件或图片」「选择知识库（tail 显示范围）」，会话页另有第三项「长期记忆（N 条）」（原入口只存在于旧面板，删面板会丢功能，故保留为第三行并在此记录）。知识库用面板内二级替换 + 16×16 复选（含「全部知识库」全选行、底部「已选 N 个 · 可多选 / 完成」），不右浮第二个面板。
- 模型面板：标题「选择模型」+ 模型单选（`role=menuitemradio`，选中显示 ✓）+ 分割线 + 「添加模型 ↗」→ `/ai-services`。切换模型即 `PUT /api/v1/model-bindings`，并且**必须整体回传** `embedding` / `fallback_chat`，否则绑定接口会按省略即清空的语义把向量模型解绑。
- 空态：无知识库 → 「还没有知识库 + 去创建知识库」，主行 tail 显示「无知识库」；无模型 → 胶囊显示「未配置模型」，面板显示「还没有可用模型 + 去添加模型」，不阻断发送；无附件 → 不渲染轨道行。
- 上传链路：`POST /api/v1/knowledge-bases/{kbId}/documents/upload`（multipart `files` + `Idempotency-Key`）→ 取 `jobs[].document_id`（或被 `skipped` 的既有文档 id）→ 轮询 `GET /api/v1/documents/{id}`，`indexed` 转「已就绪」，`failed` 转失败态可重试。上传目标知识库取当前选中集合里的第一个库，未选中则用目录第一个库。
- 发送约束：附件仍有 5 个上限（后端单次运行上限），卡片全量渲染不折叠；有上传中/解析中的文件时阻止发送并提示，避免静默丢附件。
- 推理强度：本项目**没有** reasoning effort 概念（只有 `reasoning_tokens` 计量），因此输入区不做五档推理强度；原型里的那一行仅为对齐豆包工作外观，不进入实现。
- 验证（本机，2026-12-26）：
  1. `npx tsc --noEmit` 通过；改动文件 `eslint` 0 error 0 warning；`npm run build` 通过。
  2. 定向 Vitest `tests/unit/ui_chat_home.test.ts` 7 项通过（多选范围顺序、标签四态、切换不丢其它库）。
  3. 结构级视觉验收：生产构建 CSS + 新结构 DOM，390×844 手机与 1280×900 桌面截图（`tmp/hx_*.html`，`output/composer_ia_20261226/hx_*.png`）。实测：首页卡片 366 宽、附件卡 232×56、`＋` 面板 208 宽（主级高 86，二级高 231）、模型面板 286 宽且右缘贴输入区、手机无横向溢出（`overflowX=0`）；未选中复选框不再显示灰勾（`.cmp-check svg{color:inherit}`）。
  4. `tests/e2e/chat_ui_states.spec.ts` 已按新 IA 重写（工具行 3 控件、附件轨道在卡外、`＋` 面板两项无分组标题、二级为面板内替换且只存在一个浮窗、模型面板含「添加模型」且跳 `/ai-services`、右缘贴边），需真实实例，留给 CI。
- 回归与收敛（同轮补做）：
  1. 文件类型块最初直写色值（`#d5342b` / `#1c4fc2` / `#16794a` / `#c25e12` / `#fff`），被既有 `tests/unit/theme_token_guard.test.ts`「color 声明不得直接写色值」拦下——这正是新组件触碰既有令牌体系的典型位置，已全部改为 `--color-text-danger / -info / -success / -warning / --color-text-on-accent`，守卫 24 项转绿。
  2. 会话页原 `resolveChatKbLabel`（`chat_page.ts`）与新 `resolveKbLabel`（`chat_home.ts`）是同一件事的两套实现，前者已无调用点，删除并同步精简 `ui_chat_page.test.ts`，避免标签语义双份漂移。
  3. 两个已无调用点的能力函数 `isAttachableDocument`、`toggleAttachmentSelection`（对应「挑历史已索引资料」入口）按用户要求删除，连同其单测；`HomeDocumentOption`、`MAX_HOME_ATTACHMENTS` 仍被页面与 handoff 回填使用，保留。当前附件唯一来源是本次上传。
  4. 定向回归全绿：`theme_token_guard`(24) / `ui_theme_tokens`(4) / `security_regression_scan` / `brand_copy_guard` / `ui_feedback_contract`(16) / `chat_client`(4) / `ui_chat_page`(7) / `ui_chat_home`(7)；`tsc`、`eslint`、`npm run build` 通过。
- 未执行 / 已知限制：本机无 DB/Redis，无法起登录态实例，上传、解析轮询、模型切换三条真实链路**未在浏览器里跑通**，只做了契约对接与类型/构建验证；桌面会话输入卡仍固定 158px 高。

#### 6.36 浮窗定位修正与「模型名只认接口数据」（2026-12-26）

- 问题（用户三次就同一处提意见）：浮窗此前以输入卡为定位容器（`bottom: calc(100% + 8px)` + `left/right: 12px`），结果面板悬在输入卡顶边之上、离触发控件 30–68px，右缘也只能靠固定数值近似，桌面/会话页两套内边距下各差 8–23px。
- 修正：把两个浮窗的 DOM 从「输入卡直接子节点」移入 `.chat-toolbar` 内部（`home_client.tsx` / `chat_client.tsx`），`.chat-toolbar` 置 `position: relative`，成为唯一锚点；`.cmp-pop { left: var(--cmp-pad-x); bottom: calc(100% - 4px) }`、`.cmp-pop.is-model { right: var(--cmp-pad-x) }`。四套工具行内边距各自声明 `--cmp-pad-x`（首页桌面 16 / 首页手机 8 / 会话页桌面 23 / 会话页手机 8），删除会话页旧覆盖 `.composer-float .cmp-pop{left:0}`。
- 实测（390×844 / 1280×860）：模型面板右缘与发送按钮右缘**完全对齐（差 0px）**，底部距模型胶囊上沿 6px（手机）/ 11px（桌面）；`＋` 面板左缘对齐 `＋` 按钮，底部同距。此前为 8px 横向偏差 + 33px 纵向悬空。
- e2e 断言同步改写口径：不再用「距视口右缘 ≤16」（该口径在桌面居中布局下必然失败），改为「面板右缘 − 发送按钮右缘 ≤2」「面板底 − 胶囊顶 ∈ [−1, 12]」，`＋` 面板对齐 `＋` 按钮左缘。
- 模型名数据源：验收台与实现均不得写死模型名。输入区只渲染 `GET /api/v1/models` 里 `model_type==='chat'` 的启用项，当前账号没有任何 chat 模型时，胶囊显示「未配置模型」、面板显示「还没有可用模型 + 去添加模型」。截图数据源改为 `tmp/harness_models.json`（由真实接口导出；文件缺失或为空即空态），此前截图里的「豆包 2.2 Turbo」等名称属**渲染脚本编造，不是项目数据**，已删除。生产站点 `GET /api/v1/models` 需要登录态（未登录 401），本次未能取到该账号的真实模型列表，故本轮所有截图均为**空态**，不做任何虚构列表。
- 品牌标识：验收台此前自绘的蓝色方块 R 已替换为项目真实 `BrandLogo`（`src/components/icons.tsx`，三段 path + 两条渐变），侧栏 28px、首页 62px 与实现同源；站点配置 `GET /api/v1/site-config` 返回 `logo_url = /assets/logo/default_logo.svg` 即走该组件，故默认视觉就是这枚渐变标 + 站名。
- 验证：`tsc` / `eslint` 通过、`npm run build` 通过；定向 Vitest `ui_chat_home` / `theme_token_guard` / `ui_chat_page` 共 36 项通过；`npm run build` 产物 CSS 重出验收台后 22 张逐状态截图（`output/composer_states_20261226/`），面板位置为构建后实测值。

#### 6.37 ＋ 面板对齐豆包样式、保留「添加模型」入口（2026-12-26）

- ＋ 主级面板按豆包实拍对齐：顶部新增一行说明「添加」（`.cmp-pop-caption`，12px、文字次要色、与条目左文对齐）；面板内边距 6→8、圆角 12→14、条目高 36→40、条目内边距 8→10、字号 13→13.5、图标与文字间距 8→10。知识库列表（二级）内部不加分组标题与分割线，保持既有口径。
- 豆包面板里的「我的作品库」与底部「搜索…」两项**没有实现**：项目没有作品库概念，也没有在 ＋ 面板内检索资料的能力，按「没有就没有」不铺空壳控件。
- 模型面板底部「添加模型 ↗ → /ai-services」与空态「去添加模型」入口**保留**（本轮曾一度删除，用户明确要求恢复：模型列表态需要这个出口，与豆包面板底部出入口的位置一致）。
- 截图数据源说明：`tmp/harness_models.json` 中的三条名称由脚本从 `src/lib/ui/ai_services.ts` 的**服务商预设** `{ type: 'chat', name }` 提取（deepseek-flash / qwen4-max / qwen3.7-plus），仅用于验证列表布局；实际显示以 `GET /api/v1/models` 返回为准，代码与组件内不写死任何模型名。
- 验证：`tsc` / `eslint` 通过、`npm run build` 通过；定向 Vitest `ui_chat_home` / `theme_token_guard` / `ui_feedback_contract` 45 项通过；e2e 断言同步（＋ 面板顶部说明等于「添加」、模型面板「添加模型」跳 `/ai-services`、面板右缘对齐发送按钮、底部贴胶囊上沿）。

#### 6.38 模型面板补「推理强度」并接通请求链路（2026-12-26）

- 背景：豆包模型面板底部有「推理强度 高 ›」一行，本项目此前判定为"没有字段就不做"，用户连续追问后确认**要有**，故本轮改为真实落地而不是只画一行。
- 档位：只给 **低 / 中 / 高（low / medium / high）**，默认「高」。上游 OpenAI 兼容接口的 `reasoning_effort` 只有这三个合法值；豆包五档里的「极高 / 最高」在本项目没有对应的请求值，按「没有就没有」不摆选了也不生效的伪档位。
- 数据层：`chat_runs` 新增 nullable `reasoning_effort varchar(12)` + check 约束（迁移 `0014_chat_runs_reasoning_effort.sql`，手写最小 DDL，不引入历史表的重复建表）；随 run 落库，**重试沿用源 run 的档位**，幂等 `requestHash` 纳入该字段（同问题不同档位不算同一次请求）。
- 请求链：`parseCreateRunBody` 接受可选 `reasoning_effort` → `createChatRun` / `reserveRun` 落列 → `startPreparedRun` → `ModelGateway.streamChat({ reasoningEffort })` → `streamChatCompletion` → `buildStreamingRequestBody` **条件追加** `reasoning_effort`（不选则不传，保持原行为）。
- 兼容自愈：服务商不认这个字段时会回 400/422。此时**去掉字段重试一次**，让整轮对话照常完成（本次回答不带档位），避免一个可选开关把请求打死。
- 前端：模型面板在「模型列表 → 分隔线」之后新增一行「推理强度 {当前档} ›」（`brain` 图标 + 尾部档位 + `chevron-right`），点击在**该行上方**浮出右侧小卡（宽 148、右对齐面板内边距、选中项加粗 + ✓），展开时该行保持可见并高亮。选择结果写 `localStorage['ragbase.reasoning_effort']`，发送时随 `POST /api/v1/chat/sessions/{id}/runs` 一并提交。
- 空态：没有可用模型时面板只显示「还没有可用模型 + 去添加模型」，**不渲染**推理强度行（没有模型就没有可调的东西）。
- 验证：`tsc` 通过；`npm run build` 通过；定向 Vitest `chat_client`(6，含新增「只在选了档位时才带 `reasoning_effort`」「上游 400 时去字段重试一次并成功」) / `ui_reasoning`(5) / `ui_chat_home` / `ui_chat_page` 共 51 项通过；视觉验收台重出 28 张逐状态截图（`output/composer_states_20261226/`），`st12_model` 为推理强度行默认态、`st12b_model_effort` 为三档展开态，模型面板右缘与发送按钮差 0px、底部距胶囊 6px（手机）/ 11px（桌面）。
- 仍未闭环：本机无 DB/Redis，档位落库与真实上游 400 自愈只有单测覆盖，未在登录态实例里跑真流量；档位是否需要在回答气泡/运行详情里回显，尚未定。

#### 6.39 推理强度改为豆包同款五档、浮层贴该行上方（2026-12-26）

- 更正：6.38 只给了低/中/高，判定依据是「上游只认这三档」。用户以豆包实拍（低/中/高/极高/最高）指出遗漏，本轮改为**五档全给**，不再按档位数做产品裁剪。
- 档位与落库：`REASONING_EFFORTS = low | medium | high | xhigh | max`（迁移 0014 的 check 约束同步扩到五值，该迁移尚未在任何库执行过，直接修正原文件而不是叠加 0015）。用户选的档位**原样落库**，不悄悄改写用户的选择。
- 下发收敛：OpenAI 兼容的 `reasoning_effort` 只有 low/medium/high，故 `toWireReasoningEffort()` 把「极高 / 最高」收敛成 `high` 再发；其余三档原样透传。**不传**一个上游会拒绝的值，也不在界面上假装这两个档位在当前服务商有独立效果——档位提示（`title`）写明「当前服务商按『高』发送」。
- 浮层几何：改为紧贴「推理强度」行**上方**展开（`.cmp-effort-wrap{position:relative}` + `.cmp-effort-pop{bottom:calc(100% + 4px); left:0; width:152px}`），行高 38、五档共需 202px；展开时该行灰底高亮保持可见，档位尾部同步显示当前选择。上一版用面板底部像素偏移定位，包含块不是面板而是工具行，导致高度和位置都算错、第五档被裁——本轮改成以行为锚点，不再依赖面板高度。
- 空态不变：没有可用模型时只有「还没有可用模型 + 去添加模型」，不渲染推理强度行。
- 验证：`tsc` 通过、`npm run build` 通过；定向 Vitest `ui_reasoning`(6) / `chat_client`(6) / `ui_chat_home` / `ui_chat_page` 共 52 项通过（含「极高/最高 下发为 high」与「五档标签顺序」两处断言）；e2e 新增「推理强度行存在 + 展开为五档 + 浮层贴该行上方 ≤6px」；验收台重出 29 个状态，`st12_model` / `st12b_model_effort`（浅色默认 / 五档展开）、`st24_dark_model` / `st24b_dark_model_effort`（深色默认 / 五档展开）。

#### 6.40 面板底部顺序：添加模型在推理强度之上（2026-12-26）

- 顺序改为与豆包一致：模型列表 → 分隔线 → **添加模型 ↗** → **推理强度 {档} ›**（推理强度是面板最底一行）。
- 浮层几何随之调整：仍以「推理强度」行为锚点向上展开（`bottom: calc(100% + 4px)`），宽度改为铺满面板内容区（`left:0; right:0`）。此前窄卡（152px）只盖住左半边，右侧的「添加模型」↗ 图标会露在浮层外，形成半个孤零零的图标；铺满后浮层下的内容被完整遮住，没有残影。
- 验收台修正：`tmp/build_home_harness.py` 的 `model_pop()` 之前把推理强度拼在添加模型之前，与组件顺序相反，截图因此误导。已按组件顺序重拼并重出全部状态图（29 张）。
- 验证：`tsc` 通过、`npm run build` 通过、定向 Vitest 12 项通过；`st12_model` / `st12b_model_effort` / `st24b_dark_model_effort` 三张确认顺序与遮挡均符合预期。

#### 6.41 选择模型浮窗以已验收原型为唯一基准（2026-12-26）

- 基准变更：`docs/prototype/mobile_composer/composer_attachment_cards.html`（第 114–153 行样式、第 476–512 行结构）是这一处**唯一基准**。此前 6.35–6.40 按豆包截图临时推断参数，导致同一处被反复修正（顺序、宽度、行高各返工一次），本节起一律照原型取值，不再凭截图重推。
- 结构（照原型）：`选择模型` 说明 → 模型条目 → **添加模型 ↗** → 分割线 → **推理强度 {档} ›**。撤销 6.40 里「分割线放在模型列表之后」的排法。
- 面板几何（照原型 `.pop.right` / `.menu-item` / `.pop-cap`）：宽 286、`padding: 6px`、`border-radius: 12px`、阴影 `0 18px 44px rgba(23,32,51,.16), 0 2px 6px rgba(23,32,51,.06)`；条目 `height: 36px`、`border-radius: 9px`、`font-size: 13px`、`padding: 0 8px`、图标 15、勾 13 且只在选中时出现；说明行 `font-size: 11.5px / 600 / padding 4px 8px 6px`；分割线 `margin: 5px 4px`。
- 推理强度浮层（照原型 `.effort-pop` / `.effort-item`）：宽 **136**、`padding: 4px`、`border-radius: 12px`、**无描边** + 双层阴影、左对齐面板左缘、底边贴在推理强度行上方；档位行高 **40**、字号 **15**、选中只显示末尾勾（不改字重字色）。
- 深色适配（原型只有浅色）：`[data-theme='dark'] .cmp-effort-pop` 补 1px 描边，否则浮层与面板同色糊成一片。浅色仍按原型无描边。
- 保留的偏差（待定）：＋ 面板条目仍是 40 高 / 13.5 号字（6.37 按豆包实拍调的），与本节模型面板的 36 / 13 相差 4px；原型里两面板同为 36。是否把 ＋ 面板一并回落到 36，等用户确认，未擅自改。
- 验证：`tsc` 通过、`npm run build` 通过；定向 Vitest 52 项（`ui_chat_home` / `ui_chat_page` / `theme_token_guard` / `ui_feedback_contract`）+ 12 项（`ui_reasoning` / `chat_client`）通过；截图 `st12_model`（顺序与 36 高条目）、`st12b_model_effort`（136 宽五档浮层）、`st24b_dark_model_effort`（深色描边）。

- 图标更正（6.41 补）：推理强度行此前用的是 `brain`，原型 `.effort-entry` 用的是小圆心 + 八向光芒的图标。已在 `src/components/icons.tsx` 新增 `sun-burst`（路径照原型，1.8 描边沿用 Icon 组件默认），替换推理强度行；不与主题切换的 `sun` 共用一个名字（同形不同义）。

#### 6.42 体系复查：推理强度这一轮改动的破坏面（2026-12-26）

按体系逐层核对 6.38–6.41 的改动，结论是**两处真实破坏（已修）+ 一处体系分裂（待决策）**，其余为纯增量。

##### 已修的破坏

1. **数据库迁移体系（致命，会被静默跳过）**：0014 在 `meta/_journal.json` 里的 `when` 是 `1798264651935`，比 0013 的 `1798310400000` 小 12.7 小时。Drizzle 的 migrator 只执行 `created_at` 大于库中最后一条记录的迁移，而 0013 早已应用 —— 于是 0014 会被判为"过期条目"**直接跳过**，`reasoning_effort` 列根本不会建出来；而新代码的 `INSERT ... reasoning_effort` 会报 `column does not exist`，对话功能整体 500。
   - 修复：0014 的 `when` 改为 `1798310400001`；0014 的 SQL 改为幂等（`ADD COLUMN IF NOT EXISTS` + `DO $$ ... pg_constraint ... $$`），这样已经跑过旧版 0014 的库重跑不会因重复列/重复约束失败。
   - 补 `0015_reasoning_effort_five_tiers.sql`：`DROP CONSTRAINT IF EXISTS` + 重建为五值，兜住"已应用三值约束"的库（Drizzle 不会因为改了 0014 文件内容而重跑它）。
   - 加守卫 `tests/unit/db_migration_order.test.ts`（3 项）：`when` 严格递增、`idx` 连续、journal 条目与 `.sql` 文件一一对应。这条守卫就是为防这类倒挂再次发生。

2. **设计令牌体系（视觉，深色主题）**：`6.41` 把原型里的字面阴影 `0 18px 44px rgba(23,32,51,.16), 0 2px 6px rgba(23,32,51,.06)` 直接写进 `.cmp-pop.is-model` 和 `.cmp-effort-pop`，绕过了 `--shadow-elevated`。该令牌在 `:root[data-theme='dark']` 下被重定义为 `0 8px 32px rgba(0,0,0,.4)`，字面值不会跟着换 —— 深色主题下这两个浮层会挂着浅色阴影。
   - 修复：两处都改用 `var(--shadow-elevated)`。与原型视觉差是 6px 模糊、0.02 透明度，肉眼不可分；原型本身是单主题静态页才写字面色值，多主题项目必须走令牌。

##### 待决策的体系分裂

- `.cmp-item` 基础行高 40，`.cmp-pop.is-model .cmp-item` 覆盖成 36（照原型），而 ＋ 面板仍吃基础的 40（6.37 按豆包实拍调的）。同一组件族出现两套条目高度；原型里两个面板同为 36。未擅自统一，等用户定：把 ＋ 面板回落到 36（全站一致），还是把模型面板抬到 40（跟豆包实拍）。

##### 核对过、未受影响的体系

- 图标体系：新增 `sun-burst` 符合 `Icon` 约定（24 viewBox / `currentColor` / 1.8 描边 / 路径数组），只被推理强度行引用。
- 领域枚举与下发出口：`REASONING_EFFORTS` 五值，`toWireReasoningEffort` 是唯一收敛点；全仓 grep 确认 `reasoning_effort` 只在 `chat_client.ts` 拼接一次，没有第二处把界面档位直接下发给服务商。
- API 契约：`reasoning_effort` 为可选字段，不选时请求体完全不含该键（单测断言）；400/422 去字段重试一次。
- 前端状态：首页与会话页共用同一 localStorage key，会话页 `useCallback` 依赖已含档位。
- 验证：`tsc` / `eslint` / `npm run build` 通过；定向 Vitest 34 项（`model_validation` / `chat_validation` / `ui_chat_home` / `ui_chat_page` / `ui_reasoning` / `chat_client` / `db_migration_order`）+ 48 项（主题令牌、品牌文案、提示契约、安全回归、迁移顺序）全绿。e2e 需真实实例，本轮未跑，交 CI。

- 条目高度定案（6.42 待决项）：采纳「抬到 40」，删除 `.cmp-pop.is-model .cmp-item` 的 36/9/13 覆盖，整族条目回落 `.cmp-item` 基础值（40 高 / 10 圆角 / 13.5 号字 / 8 内边距），与 ＋ 面板一致；原型里的 36 是单面板原型值，不适用于同组件族的两个面板。面板级几何（286 宽 / padding 6 / 圆角 12 / 说明行 11.5）与推理强度浮层（136 / 40 行高 / 15 号字 / 无描边 + 令牌阴影）保持 6.41 取值。

#### 6.43 发布基准决策：A 路径（develop 直接出包）（2026-12-26）

- 决策：本日发布采用 A 路径——在生产主机上从 `develop` 的 `b59b476` 出包，不经 `main` 合并。理由：`main` 仍停在初始提交（`43716b1`），`develop` 已领先 119 个提交，走 B 路径等于一次性把 119 个提交合进 `main`，与本仓库实际发布惯例不符。
- 发布摘要与执行/冒烟/回滚清单见 `docs/releases/release_log.md`。
- 执行主体：AI 只做本地 `--dry-run` 与摘要，生产执行由项目负责人在 `/opt/ragbase` 主机完成（`docs/platform/delivery.md` 第 3 条、`scripts/deploy_release.sh` usage 的同一条约束）。当前执行机是沙箱，无 `/opt/ragbase`、无 systemd，无法切链或重启服务。

#### 6.44 侧栏折叠按钮与移动端抽屉定案（方案 1，2026-12-26）

- 实测基准（1920×993 现网）：豆包折叠按钮在**主内容区左上角**（约 x=29 / y=22），折叠后侧栏宽度归零、不留图标轨，aria 在「收起侧栏 / 显示侧栏」间翻转；Kimi 折叠按钮在**侧栏内品牌行右端**（侧栏 240，按钮约 x=208），折叠后侧栏同样归零、按钮跳到窗口左上（约 x=18）；Qwen 未登录首页不渲染侧栏（仅新建对话 / Select Model / 登录 / 注册），登录态形态与 Kimi 同型（公开截图佐证）。
- 定案（方案 1，混合路线）：按钮位置学 Kimi / Qwen（侧栏品牌行右端），折叠结果学 Ant / Carbon（64px 常驻图标轨，导航不失效），配 `Ctrl/⌘+B`；折叠前后使用同一枚 `#i-panel-left` 图标，不换图形，双态只靠 `aria-label` / `title` 表达。
- 原型定稿（2026-12-27 收敛）：桌面壳唯一基准为 `docs/prototype/home_replica_optimized.html`（补 `Ctrl/⌘+B`、折叠状态持久化 `ragbase.home.prototype.v2`、按钮 `title` 提示；移动端唤出按钮从 fixed 悬浮卡片改为主区 `.mobile-head` 内的静态图标按钮 44×44、无边框无阴影、hover 淡底，对齐 Qwen「对话面板头部菜单按钮」形态）。旧版 `home_replica.html` 已移入 `docs/prototype/archive/` 作为历史证据，不再同步、不再作为实现依据；原型索引见 `docs/prototype/README.md`。
- 定向验证（Playwright，`tmp/verify_collapse.mjs`）：初版 260→64、图标仍 `#i-panel-left`、`aria-label=展开侧边栏`、按钮在轨内 (16,54) 可见、`localStorage={"collapsed":true}`、刷新后仍 64；优化版 260→64、按钮 (16,88)、记忆含 `siderWidth/reasoning`；390 视口 `.mobile-head` display:flex 高 52、按钮 static / 无边框 / 无阴影且位于 main 内 (8,8)，点击抽屉 280（x=0）、遮罩 `rgba(15,20,30,0.45)`，点遮罩后 x=-280 且遮罩消失；两版 pageerror 均为 0。
- 发布：初版 `app_17mqzd91fcp`、优化版 `app_17mqwfdfpc7`，两个 release 均 `finished`。

#### 6.45 侧栏按生产实现还原（作废 6.44 的移动端抽屉方案，2026-12-26）

- 触发：用户判定「仔细还原 HTML，目前左侧侧边栏功能和图标都不对」——上一轮按「企业常规」加的增强恰是线上没有的。基准改回唯一来源：`src/components/shell/app_shell.tsx` + `src/app/globals.css`（225–789）+ `src/components/icons.tsx`。
- 删除（线上不存在）：侧栏搜索框与其 `T` 快捷键、`/` 聚焦搜索、置顶分组、会话行 hover 更多菜单、侧栏宽度拖拽 resizer 与 `--sb-w-min/--sb-w-max`、`≤720px` 抽屉与 `.mobile-head` 唤出按钮、三档断点（721–980 / ≤720）改为生产的单一 `@media (max-width:980px)`。
- 功能项回到两项：知识库 `/knowledge-bases`（`book-open`）、模型服务 `/ai-services`（`key`）；账户菜单七项照 `menuItems`：通用设置 / 用量统计 / 长期记忆 / 数据与备份 / 关于 / 退出全部设备 / 退出登录（admin 的「站点配置」不渲染）。
- 图标修正：`i-book-open` 原用 lucide `brain` 双瓣路径（错误来源），改为生产 `book-open` 翻书两段 path；`Icon` 规格统一 viewBox 24 / `stroke-width 1.8` / round cap·join，尺寸由调用点给（导航 16、折叠 18、会话行 24）。
- 几何实测（1440×900，Playwright `tmp/verify_sidebar_restore.mjs`）：侧栏 260 / padding `4 16 16`；`.sidebar-top` 56 / gap 14 / padding `8 0 0`；logo 32 圆角 8；brand 18px/700；折叠按钮 32×32 圆角 8 描边 1；新建对话高 40 圆角 10 / 13.5px；导航项高 40 圆角 8 / 14px / 图标 16；`.recent-wrap` 上距 27；会话行高 32 圆角 7 / 12.5px、图标槽 28 内 svg 24；账户卡 54 圆角 10 / padding `0 12 0 20` / gap 15 / 头像 36。
- 窄屏：`≤980px` 常驻 64 图标轨（`.recent-wrap` 隐藏、`.rail-logout` 40×40 圆角 11 danger 出现），点折叠按钮 `.mobile-expanded` 覆盖 260 + `.scrim.is-on` 遮罩；390 视口同为 64 轨。三档视口 pageerror 均为 0。
- 修复两处自查缺陷：删除 `<main>` 内残留 `.mobile-head`（含已失效 `#mobileToggle`）；补回 `.scrim` 基础样式（随旧 CSS 段被误删）与 `.recent-empty[hidden]{display:none}`（空态与列表同时在渲染）。
- 发布：优化版 `app_17mqwfdfpc7`（release `7723549717723909114`）、初版 `app_17mqzd91fcp`（release `7723549661327543257`，同步 `book-open` 图标），均 `finished`。

#### 6.46 侧栏改为 Kimi 式「宽度归零隐藏」多端形态（2026-12-26）

- 决策变更：6.45 的「折叠为 64px 图标轨」到此作废。依据 `docs/archive/history.md` 的第 7、8 节实测——Kimi 桌面侧栏 240px，收起后宽度归零、不留图标轨，折叠键从侧栏右上角落回窗口左上；手机端导航默认不占布局，左上角触发覆盖抽屉 + 全屏遮罩，抽屉内右上角保留收起键。RagBase 采用同一套形态，侧栏宽度沿用设计令牌 260px。
- 桌面（>980px）：展开 260 / 主区 1180；点品牌行右端的折叠键后 `.sidebar.is-hidden` 生效，宽度、`min-width`、`padding`、右边框全部归零，主区铺满 1440；`.sb-reveal` 在 (16,20) 出现 32×32 还原键（同图标 `#i-panel-left`，`aria-label=展开侧边栏`）。
- 窄屏（≤980px）：`.sidebar` 改 `position: fixed` + `translateX(-100%)`，默认 `x=-260` 不占布局（主区 900 全宽），`.sb-reveal` 常驻 (16,10)；点开后 `x=0`、`.scrim.is-on` 全屏遮罩、还原键隐藏，抽屉内品牌行右端按钮转为「收起导航」；四个出口全部可用——收起键、遮罩、ESC、点导航/新建/会话项自动收起。
- 状态与记忆：`localStorage['ragbase.home.prototype.v2'].collapsed` 只记桌面隐藏态，刷新保持；窄屏抽屉是临时态，跨断点切换时归零；`Ctrl/⌘+B` 桌面切隐藏、窄屏切抽屉。
- 实测（Playwright `tmp/verify_kimi_hide.mjs`）：桌面 260→0（主区 260→0 起点、宽 1180→1440）、还原键 (16,20,32,32)、刷新仍隐藏、Ctrl+B 双态往返正确；900 视口默认 `x=-260` / 还原键 (16,10) / 主区 900，开抽屉 `x=0` + 遮罩，收起键 / 导航项 / 遮罩三种关闭均复位；390 视口同型，抽屉 260 覆盖、右缘余 130 可点遮罩；三档 pageerror 均为 0。
- 实现改写：`tmp/apply_kimi_hide.py`（锚点唯一性断言 + 区间替换）删掉整段 64 轨 CSS 与 `--sb-rail-w`，新增 `.sidebar.is-hidden` / `.sb-reveal` / 窄屏抽屉段，新增 `#revealBtn` 与 `appEl`、`revealBtn` 引用；顺带修掉 `</script>    </script>` 双闭合与重复的「＋ 面板」注释。抽屉展开类挂到 `.app`（`.app.mobile-expanded`），避免只挂 `.sidebar` 时 `transform` 不生效。
- 发布：`docs/prototype/home_replica_optimized.html` → `app_17mqwfdfpc7`（release `7723557021300149426`，`finished`）。生产代码 `src/components/shell/app_shell.tsx` 仍是 6.45 的 64 轨实现，本次只改原型，未动仓库代码。

#### 6.47 折叠键从侧栏迁到主内容区、改三条横线（2026-12-26）

- 用户定案：侧栏内不承载折叠键；主内容区左上角常驻一颗**三条横线**按钮，桌面与移动端同一颗；形态参考用户提供的 `cloud.fastgpt.cn` 手机截图（左上角无边框汉堡图标）。
- 桌面（>980px）：按钮放在 `<main>` 内的 `.page-topbar`（absolute，`left:16px / top:20px`），随主区移动——侧栏展开时落在主区左上 (276,20)，收起后随主区回到窗口左上 (16,20)；`.sidebar-top` 因按钮移除不再有 `margin-left:auto` 的尾巴，品牌行缩到 logo + 名称。
- 窄屏（≤980px）：按钮贴顶 (12,8) 常驻，导航默认归零；点按钮开覆盖抽屉 260 + 全屏遮罩，抽屉打开期间按钮 `visibility:hidden`（遮罩与抽屉同层覆盖，收起出口为遮罩、ESC、点导航项）——与 6.46 的四个出口相比少了「抽屉内收起键」，这是本次要求的直接结果。
- 图标：生产 `src/components/icons.tsx` 无 `menu`，按同一规格新增 symbol `i-menu`（viewBox 24 / `stroke-width 1.8` / round cap·join，三段 `M4 6h16`、`M4 12h16`、`M4 18h16`），渲染 20×20；按钮命中区 32×32、透明底、无边框、hover 淡底，文本色随主题。
- 实测（Playwright `tmp/verify_main_toggle.mjs`）：桌面展开 sb=260 / 按钮 (276,20) / 主区起点 260；收起 sb=0 / 按钮 (16,20) / 主区 1440；再点恢复 260；`.sidebar-collapse` 与 `#collapseBtn` 节点数为 0；900 与 390 视口按钮 (12,8)、抽屉开时按钮 hidden、点遮罩复位；三档 pageerror 均为 0。
- 改写脚本：`tmp/apply_main_toggle.py`（锚点唯一性断言）；发布 `app_17mqwfdfpc7`。生产代码未同步，仓库侧仍是 6.45 的 64 轨 + 侧栏内折叠键。

#### 6.48 主内容区底色改为纯白（与原型的线上同款灰底分叉，2026-12-26）

- 起因：用户反馈「主区域颜色怎么变灰了，之前是白色」。实测为令牌既定值而非回归——`--color-bg: #eef1f5`，`before_sidebar_restore` / `before_kimi_hide` / `before_main_toggle` 三份备份同值，与生产 `src/app/globals.css:26`、`.chat-page`（第 2019 行）一致；观感变化来自侧栏收起后灰底面积扩大、白只剩输入卡。
- 用户据此要求改白，执行：`.chat-page { background: var(--color-surface) }`（原 `transparent`，即吃 `body` 的 `--color-bg`）。`body` 仍为 `--color-bg`，供侧栏外的滚动溢出区使用。
- 实测（Playwright `tmp/verify_white_main.mjs`）：1440 展开 / 1440 收起 / 390 三态 `main` 计算色均为 `rgb(255,255,255)`；侧栏 `rgb(255,255,255)`，两者靠 `.sidebar` 的 1px `rgba(24,33,50,.13)` 描边区分；输入卡另靠描边与阴影浮起；三态 pageerror 均为 0。
- 与线上差异（明确记录）：生产 `.chat-page` 仍取 `--color-bg` 灰底，本次只改原型。若要线上一致，需同步 `globals.css` 的 `.chat-page` 背景。
- 发布：`app_17mqwfdfpc7`。

#### 6.49 灰色背景语义收敛：灰只给禁用态（2026-12-26）

- 扫描口径：解析 `src/app/globals.css`（20,325 行）中所有 `background` / `background-color` 引用灰令牌的规则，按选择器归类。结果：`--color-surface-low #f6f8fb` 155 处、`--color-bg #eef1f5` 100 处、`--color-surface-high rgba(24,33,50,.055)` 16 处、`--color-surface-control #f1f3f5` 7 处、`--color-surface-pressed` 1 处、`--color-disabled-bg #f2f4f7` 7 处。
- 分类结论：① 页面级大面（body/.main/.chat-page/.auth-page 等 100 处中的绝大多数）→ 保留为页面底色，原型主区已按 6.48 改白；② hover/pressed 反馈（surface-low/high 的多数，如 `.nav-item:hover`、`.chat-tool:hover`、`.recent-item:hover`）→ 属于交互反馈，保留但统一到最浅一档；③ **常态可交互控件的灰底 → 必须改白 + 描边**；④ 禁用态 → 唯一允许灰底的位置。
- 本轮改到的「③ 常态控件」：`.chat-model-pill`（模型胶囊，原 `--color-surface-high` 灰底）→ `--color-surface` 白底 + 1px `--color-border`，hover 走 `--color-surface-low`，`.is-empty` 同步改白；`.chat-send`（发送按钮，原 `--color-bg` 页面灰）→ 未就绪态显式取 `--color-disabled-bg` / `--color-disabled-text` / `--color-disabled-border`，`.ready` 品牌蓝 + 透明描边；`.control`（表单控件，原 `--color-surface-control` 灰底）→ `--color-surface`，保留既有 1px 描边。
- 令牌缺失修正：原型 `:root` 早前未复制 `--color-disabled-*` 三枚令牌，导致改后发送按钮取到 currentColor 与透明底；已补 `#f2f4f7` / `#e4e7ec` / `#667085`（与生产浅色同值）。
- 实测（Playwright `tmp/verify_grey.mjs`，1440×900）：禁用态发送按钮 `rgb(242,244,247)` + 文字 `rgb(102,112,133)` + 描边 `rgb(228,231,236)`；输入文字后转 `rgb(28,79,194)` + 白字 + 无描边；模型胶囊常态 `rgb(255,255,255)` + 描边 `rgba(24,33,50,0.13)`，打开态 `rgb(246,248,251)`；主区 `rgb(255,255,255)`；pageerror 0。
- 生产 CSS：`npx next build` 通过（NODE_OPTIONS=--max-old-space-size=2048，路由表正常产出）。改动已落本地 `src/app/globals.css`，**未提交、未推送**。
- 脚本：`tmp/apply_grey_semantics.py`（锚点唯一性断言，同时改 CSS 与原型）；备份 `tmp/globals.before_grey_semantics.css`、`tmp/home_replica_optimized.before_grey_semantics.html`。

#### 6.50 输入区模型选择框去边框（裸文字 + 箭头，2026-12-26）

- 用户要求：输入框内的模型选择框不要方框边框。承接 6.49（该控件已由灰底改白底 + 描边），本轮进一步去掉描边与底色。
- 落改：生产 `src/app/globals.css` 的 `.chat-model-pill` → `border: 0` + `background: transparent`，`.chat-model-pill.is-empty` 同步透明；hover 仅保留 `--color-surface-low` 淡底作为反馈（唯一残留灰度，且只在指针悬停时出现）；原型 `docs/prototype/home_replica_optimized.html` 同改，`.chat-model-pill.is-open` 去掉 `border-color`。
- 实测（Playwright，1440×900）：胶囊计算样式 `background rgba(0,0,0,0)` / `border-width 0px`，展开态 `rgb(246,248,251)`；发送按钮禁用 `rgb(242,244,247)`、可用 `rgb(28,79,194)` 未受影响；主区 `rgb(255,255,255)`；pageerror 0。
- 发布：`app_17mqwfdfpc7`。生产 CSS 仍未提交、未推送。

#### 6.51 侧栏收起形态落到生产：宽度归零 + 主区常驻折叠键（2026-12-26）

- 范围：把 6.45–6.50 在原型上验收过的形态同步进生产代码（`src/app/globals.css`、`src/components/shell/app_shell.tsx`、`src/components/icons.tsx`），并同步守卫测试与基线脚本。
- 收起语义（桌面）：删除原 `.sidebar.collapsed` 的 64px 图标轨整段，改为 `.sidebar.is-hidden` 宽度/内边距/右边框全部归零，子元素 `min-width: calc(var(--da-sidebar-width) - 32px)` 防挤压；aside 的类名由 `collapsed` 改为 `is-hidden`。
- 收起语义（≤980px）：删除 `:not(.mobile-expanded)` 的 64 轨整段，改为 `transform: translateX(-100%)` + `pointer-events: none`（不占布局）；`.main` 撤掉 `max-width: calc(100% - 64px) / margin-left: 64px` 的留位。窄屏块内再把 `.sidebar.is-hidden` 中和回 260，避免「桌面收起后进窄屏开抽屉」时抽屉宽度被压成 0。
- 折叠键位置：主区新增 `.page-topbar`（absolute，桌面 `left:16px / top:20px`，窄屏 `12px / 8px`）与 `.sb-toggle`（32×32、透明、无边框、hover 淡底），图标换三条横线；`icons.tsx` 新增 `menu: ['M4 6h16','M4 12h16','M4 18h16']`。
- 抽屉内收起键：`.sidebar-collapse` 基础 `display: none`（桌面不渲染），仅 `.sidebar.mobile-expanded` 下 `display: inline-flex`（34×34），图标保持 `panel-left`——按用户定案「还原之前那颗面板图标」，不与主区三横线重复语义。
- 可访问性与交互：抽屉打开时 aside 取 `role="dialog" aria-modal="true" tabindex={-1}` 并接收焦点，`main` 置 `aria-hidden`，关闭后焦点还给 `.sb-toggle`；新增 `Escape` 关闭与 `Ctrl/⌘+B` 切换（**生产原本两者都没有**，属本轮新增，已在代码注释标注）。
- 实测（`tmp/verify_sidebar_hidden_prod.mjs` + `tmp/verify_narrow_both_state.mjs`，用生产 `globals.css` 直渲染 `.app/.sidebar/.main/.page-topbar` 结构）：1440 展开侧栏 260 / 主区 x=260 w=1180 / 按钮 (276,20) / 侧栏收起键 `display:none`；1440 收起侧栏 0 / 主区 w=1440 / 按钮 (16,20)；900 默认侧栏 x=-260 / 主区 w=900 / 按钮 (12,8) / 收起键不显示，开抽屉侧栏 x=0 w=260 / 收起键可见；390 同型且主区 w=390 无横向溢出；桌面收起态 + 抽屉共存时抽屉仍 260。`#chatPage` 计算色全程 `rgb(255,255,255)`。
- 守卫：`tests/unit/ui_feedback_contract.test.ts` 断言 `.sidebar.is-hidden`/`.page-topbar`/`.sb-toggle` 存在、`.sidebar.collapsed` 不存在、`.sidebar-collapse` 基础 `display:none` 且抽屉内 `inline-flex`、shell 含 `page-topbar`/`is-hidden`/`aria-modal`；`scripts/capture_ui_baseline.ts` 的场景 `shared_sidebar_collapsed` 语义改为归零隐藏，setup 改为点击 `.sb-toggle`。
- 验证：`npx tsc --noEmit`、`npx eslint`（改动文件，零 warning）、`prettier --check`、`vitest run tests/unit/ui_feedback_contract.test.ts`（16/16）、`npx next build` 全部通过。真实登录态截图未跑：本机无 `config/.env.local`、PostgreSQL 与 Redis 均不可用，`next start` 因环境变量校验退出；视觉证据取自生产 CSS 直渲染探针（`output/prod_hidden_*.png`）。

#### 6.52 本地整站跑通后的真实验收：主区灰底根因与折叠键让位（2026-12-26）

- 本地启动链路：`embedded-postgres`（临时装，`--no-save`，端口 55432）+ 去 pgvector 的迁移副本（`tmp/migrations_novector`，`halfvec(2048)`→`jsonb`、跳过 HNSW 索引）+ `config/.env.local` 指向本地库 + `NODE_ENV=development npx next start -p 3121`。账号经 `auth.api.signUpEmail/signInEmail` 直接生成（`tmp/seed_user.ts`），绕过 SMTP 与 Redis；`session` cookie 由 Playwright 注入，真实登录态访问 `/`、`/knowledge-bases`。
- 发现的真实缺陷（2 个，均由整站截图暴露、CSS 探针无法发现）：
  1. **主区灰底根因不在 `.chat-page`**：`.main`（774 行）、`.page-shell`（785 行）、`.fg-kb-page`（3367 行）、`.fg-ai-page-shell`（16208 行）各自带 `background: var(--color-bg)`，聊天页因 `.main.chat-main` 被覆盖才显白，业务页全部吃 `#eef1f5`。已统一改为 `var(--color-surface)`；`body`、`.public-page`、`.auth-page` 保持页面级灰。
  2. **折叠键与业务页标题重叠**：`.fg-kb-head` 原 `padding: 22px 28px 12px`，标题从 x=28 起，与 `left:16/32×32` 的折叠键区域重叠。已改 `padding-left: 60px`（16 + 32 + 12），折叠键与「我的知识库」标题同行且不重叠；`.page-header`（`padding: 16px 52px`）本身就避开该区域，未动。
- 实测（Playwright `tmp/shot_real_shell2.mjs`，真实登录态）：1440 首页/知识库页 侧栏 260 / 主区 x=260 w=1180 / 折叠键 (276,20) / `.sidebar-collapse` `display:none`；收起后侧栏 0 / 主区 1440 / 键 (16,20)；900 默认侧栏 x=-260 / 主区 900 / 键 (12,8) / aria-label「打开导航」，抽屉侧栏 x=0 / 键 aria「关闭导航」/ 抽屉内收起键 `display:flex`，`Escape` 关闭后回 x=-260；390 主区 390 无溢出；四组 `main` 计算色全部 `rgb(255,255,255)`；pageerror 全 0。
- 本地环境说明：`config/.env.local` 被改为 `DATABASE_URL=…:55432` 与 `PUBLIC_BASE_URL=http://127.0.0.1:3121`（原文件备份 `tmp/env.local.backup`）；`embedded-postgres` 用 `--no-save` 临时安装，不进入依赖与 lockfile。

#### 6.53 生产发布：1019337 上线（2026-12-26）

- 发布内容：6.51（侧栏归零 + 主区折叠键）、6.52（主区统一白底 + 知识库页头让位）全部随 `1019337` 上线。
- 代码同步：本地 `git bundle create develop` → `scp` 到 `/root/ragbase-develop.bundle` → 生产 `/root/ragbase-personal` `git fetch origin` → `git reset --hard origin/develop`（生产 origin 指向该 bundle，非 GitHub）。同步前 HEAD 为 `96cca6c`、落后 45 个提交。
- **生产全量构建在本机不可行（已验证两次）**：`deploy_release.sh` 的 `next build` 在 1.6GB 内存机器上于 TypeScript 类型检查阶段 `FATAL ERROR: Reached heap limit` → `Failed to type check.`（进程被 apport 记录 SIGABRT）。与历史记录「1.6GB 上全量 build 可能中断，曾用本地构建 `.next` 安装」一致。
- 实际执行路径（等价于脚本 `--skip-build`）：生产 `git archive HEAD` 导出干净树到 `releases/20261226T124800Z` → 上传本地干净构建的 `.next`（`BUILD_ID=X-cv_1-zJEkC5KlOv16ol`，与生产解压后一致）→ `npm ci --omit=dev`（303 包，1m）→ `chown ragbase` → **跳过 `db:migrate`**（生产库 `drizzle.__drizzle_migrations` 已 16 条，与代码 16 个迁移文件一致，本次无 schema 变更）→ 先跑 `backup_database.sh`（`database_20261226T124821Z.dump`，`pg_restore --list` 校验通过）→ 原子切 `current` → 重启 web/import/cleanup/backup 四个 unit → 健康检查。
- 另外记录一处操作坑：`npm ci` 首次失败为 `EBADENGINE`（系统 `node v24.19.0 / npm 11.17.0`），项目要求 `node 22.24.0 / npm 10.9.9`；必须 `export PATH=/opt/ragbase-node/bin:$PATH`（systemd 单元里也是该 PATH）后再执行，失败的半成品 release 目录已清理。
- 结果：`/opt/ragbase/current` → `releases/20261226T124800Z`；`ragbase-web`/`-import-worker`/`-cleanup-worker`/`-backup-worker` 全 `active`；`https://ragbase.odopen.top/api/v1/health` → `{"status":"ok","version":"0.1.0"}`。
- 产物级验证（绕过登录态）：生产 `.next/static/chunks/1sgtq1-d6v2gk.css` 含 `.sidebar.is-hidden`；`.page-topbar{z-index:40;display:flex;position:absolute;top:20px;left:16px}` 与窄屏 `{top:8px;left:12px}`；`.fg-kb-head{padding:22px 28px 12px 60px}`；`.main{background:var(--color-surface)}`。
- 待办提示：`/opt` 已用 85%（5.9G 可用），现存 4 个 release 各约 1.1–1.3G（`20261225T173705Z`、`20261225T231309Z`、`20261226T090301Z`、`20261226T124800Z`）。建议保留最近 2 个用于回滚，其余可清理，待用户确认后执行。

#### 6.54 移动端首屏验收与 e1a3cc7 上线（2026-12-26）

- 触发：按 390×844 截主要页面首屏时，暴露出两个只在真机视口出现的缺陷，先修再截，避免把带 bug 的画面当交付物。
- 缺陷 1「三横线被页头压住」：窄屏媒体块把页头左内边距写回 14–16px，覆盖了桌面为折叠键留的 60px。`.fg-kb-head`（≤600px）在 390 视口标题起点 x=14，与 (12,8,32,32) 的按钮完全叠印；`.rag-settings-top`（≤820px）同样压住齿轮图标；`.fg-v9-items-header`（≤760px）压住「资料管理」。修法定为统一左让 52px（12+32+8）：`.fg-kb-head` → `14px 14px 8px 52px`、`.rag-settings-top` → `12px 14px 12px 52px`（≤360px 为 `10px 12px 10px 50px`）、`.fg-v9-items-header` → `16px 16px 12px 52px`。模型服务/用量页无需处理，其首行是均分的分段控件，左侧天然留白。
- 缺陷 2「模型服务/用量页仍有灰容器底」：`.fg-cs-page` 与 `.fg-st-scroll` 用的 `--cs-bg` 仍指向 `--color-bg`（#eef1f5），`.fg-cs-usagepage .fg-st-scroll` 另写死 `--color-surface-low`。三处统一收敛到 `--color-surface`，灰只剩分段控件、描边与禁用态。
- 验证：9 个页面（首页、知识库、模型服务、用量、资料管理、设置三页、抽屉态）`overflowX` 全 false、主区 `rgb(255,255,255)`、折叠键盒 (12,8,32,32) 且 `elementFromPoint` 命中自身、`pageerror` 0；`tests/unit/ui_feedback_contract.test.ts` 16/16 通过。
- 发布：`e1a3cc7` 推 `develop` → bundle 同步 → 本地 `next build`（`BUILD_ID=rKsZId3XWX1mktLUVHKQH`，与生产解压一致）→ `releases/20261226T210000Z` + `npm ci --omit=dev`（303 包）→ 迁移 16 = 16 跳过 `db:migrate` → `backup_database.sh`（`database_20261226T130833Z.dump`，`pg_restore --list` 通过）→ 原子切 `current` → 重启四 unit。
- **新坑（可复用）**：切完 `current` 后四个 unit 全部 `status=226/NAMESPACE`，`journalctl` 给出真因 `Failed to set up mount namespacing: /opt/ragbase/releases/<新>/tmp: No such file or directory`。unit 的 `ReadWritePaths` 硬编码了 `/opt/ragbase/current/.next` 与 `/opt/ragbase/current/tmp`，而手工建的 release 目录没有 `tmp/`。补 `mkdir -p <release>/tmp` + `chown ragbase:ragbase` 后重启即 `active`。用 `deploy_release.sh` 走完整流程时该目录由脚本创建，所以历史上没暴露过。
- 顺带清理：删掉最旧两个 release（`20261225T173705Z`、`20261225T231309Z`），`/opt` 由 85%（5.7G 可用）降到 81%（7.2G 可用），保留 `20261226T090301Z` 与 `20261226T124800Z` 作回滚点。
- 产物级验证：生产 `.next/static/chunks/0j26r4tf-3hx5.css` 含 `padding:14px 14px 8px 52px` 与 `--cs-bg:var(--color-surface)`。线上 `/` → 307 → `/login` 200，`/api/health` → 200。

#### 6.55 顶栏升级为内容区布局行 + 面板图标翻转（14bd006 上线，2026-12-26）

- 触发：用户在原型 `docs/prototype/topbar_row_v3.html` 上连提三点——折叠键图标要在展开/收起间翻转、两个图标要严格镜像、顶栏不能有下分界线；随后指出「折叠前后不在同一水平线」，实测手机抽屉打开时键中心 y=36、关闭时 y=22，落差 14px。原型改完并验收后才落生产。
- 结构性改造：`.page-topbar` 从 `position:absolute;left:16;top:20` 浮层改为内容区第一条 flex 布局行（桌面 48px / `padding:0 16px 0 12px`，窄屏 44px / `padding:0 12px`），只承载一颗折叠键，不画下分界线；正因为不再浮层，四处页头的让位补丁（`52px`）全部撤销——`.page-header` `16px 52px`→`16px 24px`、`.fg-kb-head` `…8px 52px`→`…8px`、`.fg-v9-items-header` `…12px 52px`→`…12px`、`.rag-settings-top` `12px 14px 12px 52px`→`12px 14px`。
- 图标层：`icons.tsx` 新增 `panel-right`；`panel-left` 由直角 `M3 4h18v16H3z` 改为圆角面板 `M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z`，两条图标的分界线分别为 `M9 4v16` / `M15 4v16`（9 与 15 关于 12 严格镜像）。壳层新增 `sidebarVisible = isNarrow ? mobileOpen : !collapsed`，按它切 `panel-left` / `panel-right`，替掉三条横线 `menu`。
- 同基线：抽屉内 `.sidebar-collapse` 由 34×34 带描边带底色改为 32×32 透明；窄屏 `.sidebar.mobile-expanded` 顶部内边距改 0、`.sidebar-top` 由 40px 改 44px 并与顶栏同高，键在其中居中 → 中心恒 y=22；`margin-right:-3px` 抵消 14px 内边距 + 1px 右边框，使键到窗口右缘 12px，与顶栏键到左缘 12px 镜像。
- 实测（本地真实登录态 + Playwright，`tmp/verify_topbar_prod.mjs`）：桌面展开键 (272,8,32,32) `cy=24` + `M9`、收起 (12,8) `cy=24` + `M15`；手机收起 (12,6) `cy=22` + `M15`、抽屉内 (216,6) `cy=22` + `M9`，右缘间距 12，品牌行 44 高 `cy=22`，抽屉展开时顶栏 `visibility:hidden`；四态 `cy` 差 0.00px；顶栏 `position:relative`、`borderBottomWidth 0px`、`paddingLeft 12px`。8 个页面 × 双视口：页头 `top` 全部 ≥ 顶栏底（48/44）、`overflowX` 全 false、`pageerror` 0。
- 守卫：`tests/unit/ui_feedback_contract.test.ts` 新增 1 条（顶栏相对定位 / 无 `border-bottom` / 两键均 32×32 / 抽屉键 `border:0` / 四处 52px 已撤 / 图标按 `sidebarVisible` 翻转 / 壳层不再用 `menu`），17/17 通过；`tsc --noEmit` 通过。
- 发布：`14bd006` 推 `develop` → bundle 同步 → 本地 `next build`（`BUILD_ID=cK-mvKg0ZYcxvmoz-njT_`）→ `releases/20261226T221800Z` + `npm ci --omit=dev`（303 包）→ 库内迁移 16 条、本次无 schema 变更跳过 `db:migrate` → `backup_database.sh`（`database_20261226T141828Z.dump`，`pg_restore --list` 通过）→ `mkdir tmp` + `chown` → 原子切 `current` → 重启四 unit 全 `active` → `/api/v1/health` `{"status":"ok","version":"0.1.0"}`。
- 产物级验证：生产 `.next/static/chunks/2iytueyfx7f0i.css` 含 `.page-topbar{z-index:40;background:var(--color-surface);flex:none;align-items:center;height:48px;padding:0 16px 0 12px;display:flex;position:relative}`、窄屏 `{height:44px;padding:0 12px}`、`.sidebar-collapse{width:32px;height:32px;…background:0 0;border:0}`，`padding:16px 52px` 计数 0；`.next/static/chunks/1dacsrwm3mlwt.js` 含 `M15 4v16`。

#### 6.56 清除浮层折叠键的左侧让位残留（ea30d75 上线，2026-12-26）

- 触发：用户「设置页面左侧顶部有空白，是之前强制放折叠按钮导致，修复相关漏洞」。`tmp/probe_left_edges.mjs` 复测桌面内容左边界（settings 330 / kb 260 / ai 269 / items 269）、手机 14 / 0 / 12 / 0，定位到四处仍按 50–60px 让位排版。
- 修复：`.fg-kb-head` 桌面 `22px 28px 12px 60px`→`22px 28px 12px`；`.fg-cs-nav` 窄屏 `8px 8px 8px 54px`→`8px`、`≤760` 的 `padding-left:50px` 删除；`.rag-settings-top` `≤360` 的 `padding:10px 12px 10px 50px`→`10px 12px`。
- 守卫：补 4 条 `not.toContain`；实测 360 视口设置页页头左边界 62→12、390 视口 14，`output/fix_settings_360.png` / `fix_settings_390.png`。
- 发布：`releases/20261226T224500Z`，`BUILD_ID=3D4dT7JkfXruZ5t8-h2H7`，备份 `database_20261226T143634Z.dump`，四 unit `active`、health `ok`。
- 已知未收口：桌面设置页左上仍空 61px，来自 `.rag-settings-topin` / `.rag-settings-wrap` 的 `max-width:1040px;margin:0 auto` 居中列宽，非折叠键补丁；用户尚未表态是否收。

#### 6.57 颜色体系：灰退到禁用态与状态，静态分区全白（2026-12-26）

- 触发：用户连续两轮指出「通用设置 / 长期记忆 / 回收站的背景颜色还没有改」，要求「颜色体系修复并健全，请尽量用白色，浅色体系下尽量不要用灰色」。
- 口径（沿用既有经验 `neutral-gray-states-only` / `grey-background-only-for-disabled`）：灰只允许出现在①禁用态（如发送按钮未就绪）、②文字层级与描边、③hover/active 等瞬时反馈、④进度与热力图的空槽、⑤遮罩。静态分区一律白或近白，靠 1px 描边分层。
- 令牌：`--color-bg` `#eef1f5`→`#f8fafc`（页面外壳近白）、`--color-surface-low` `#f8fafc`→`#ffffff`（静态分区纯白）、新增 `--color-track: rgba(24,33,50,.08)`（浅色）/ `rgba(255,255,255,.12)`（深色），专供进度条与热力图空槽。
- 批量归一：85 处组件级 `background: var(--color-bg)`→`var(--color-surface-low)`；63 处状态态（`:hover/:active/:focus/[aria-expanded]/.on/.is-*`）的静态底改回 `var(--color-surface-high)`，保住瞬时反馈不被"白化"抹平；页面外壳 `body/.public-page/.auth-page/.auth-gate/.public-doc-page` 与深色覆盖保留 `--color-bg`（6 处，白名单）。`.account-avatar`、`.cmp-file-bar` 两处静态半透明灰改 `--color-surface-low`。
- 分段控件：窄屏 `.rag-settings-nav` 的 `background: var(--color-bg)`（用户投诉的灰轨）改白底 + `--color-border` 描边，选中项 `.on` 由外阴影改 `box-shadow: inset 0 0 0 1px var(--color-border-strong)`；正文 `.rag-settings-seg` 去灰轨道（`transparent`）→ 按钮 `border:1px solid transparent`、`.on` 用描边 + 字重；用量页 `.fg-usage-ranges/.fg-usage-toggle/.fg-usage-charttabs` 同语言处理（`.is-active` 去 `box-shadow` 改描边）。
- 语义纠正：`.fg-cs-workspace .fg-cs-navitem.active` 原用 `var(--color-disabled-bg)`（`#f2f4f7`）当选中底——把"选中"误当"禁用"，改为 `var(--color-accent-container)` + `--color-accent-text` + 600。
- 实测（本地真实登录态，`tmp/probe_gray_surfaces.mjs` 逐元素取 `getComputedStyle` 背景，滤掉亮度 ≥0.93 的近白）：8 页（`/`、`/knowledge-bases`、`/knowledge-items`、`/ai-services`、`/usage`、`/settings/{general,memory,data}`）非近白背景只剩品牌蓝按钮/头像/标签、`.rag-settings-switch` 关闭态 `#cdd6e3`、`.chat-send` 未就绪态 `#f2f4f7`——即"灰只给禁用态"。截图：`output/colors_settings_{general,memory,data}_mobile.png`、`colors_settings_general_desktop.png`、`colors_home_mobile.png`、`colors_kb_mobile.png`、`colors_usage_mobile.png`、`colors_services_mobile.png`、`colors_items_mobile.png`、`colors_settings_dark_mobile.png`、`colors_drawer_dark_mobile.png`。
- 守卫：`tests/unit/ui_feedback_contract.test.ts` 新增「浅色表面体系」1 条（令牌值、`#eef1f5` 不再出现、两处分段控件白/透明轨道、禁用底不复用于选中、无状态规则不得用 `--color-bg`/`--color-surface-high` 作背景，外壳与深色白名单除外），18/18 通过；`tsc --noEmit` 通过。

#### 6.58 颜色体系收尾：外壳纯白、页头左对齐、双主题零灰块（2026-12-26）

- 触发：用户看完 6.57 后回「全部修复」，范围按 `full-project-scan-not-minimal-patch` 经验理解为——把同类残留一次扫干净，不留待定项。
- 外壳：`--color-bg` `#f8fafc`→`#ffffff`，浅色下页面外壳与卡片同为纯白，只靠 1px 描边与侧栏右边框分层；深色 `--color-bg` 仍为 `#0f1117`。
- 页头左对齐：`.rag-settings-topin` / `.rag-settings-wrap` / `.rag-settings-savebar` 的 `margin: 0 auto` 全部改 `margin: 0`，`.rag-settings-top` 内边距 `18px 32px`→`20px 28px 12px` 并与 `.fg-kb-head` 同节奏，下边框由 `--color-border-strong` 降为 `--color-border`。实测 1440 下：面板 269 → 页头内容 297、左导航 301、正文卡 533、保存条 301 且其内操作区 533，居中造成的 29px 偏移消失（此前页头内容 330、内容卡 561）。
- 残留灰面清零：`.fg-usage-placeholder` 由 `--color-surface-control` 改为白底 + `--color-border` 描边；`.fg-usage-legendsel:hover` 改用 `--color-surface-high`。`--color-surface-control` 只剩骨架 `.fg-usage-skeleton span` 使用（骨架属允许的灰）。
- 双主题实测（`tmp/probe_final_scan2.mjs`，逐元素 `getComputedStyle`，彩度 >14 的品牌色与近白/深底阈值过滤；切换主题后等 700ms 规避 `background-color .2s` 过渡读值）：浅色 8 页（`/`、`/knowledge-bases`、`/knowledge-items`、`/ai-services`、`/usage`、`/settings/{general,memory,data}`）唯一非白实心灰是首页 `.chat-send`（未就绪禁用态 `#f2f4f7`）；深色 8 页全部 clean。
- 守卫：新增「设置页宽容器左对齐」断言（三个 `.rag-settings-*` 容器不得 `margin: 0 auto`），连同 6.57 的浅色表面体系条目，18/18 通过；`tsc --noEmit` 通过。
- 截图：`output/colors_settings_desktop_full.png`（1440 全屏，页头/左导航/正文/保存条对齐）、`colors_final_settings_mobile.png`、`colors_final_usage_mobile.png`、`colors_final_home_mobile.png`。
- 发布：见 6.59。

#### 6.59 发布记录：5d77537 → releases/20261226T233200Z（2026-12-26）

- 路径沿用既有：`git bundle` 同步 → 生产 `git reset --hard origin/develop` → `git archive` 出 release → 上传本地 `next build` 产物（生产机 1.6GB 内存跑不动 `next build`）→ `mkdir tmp` + `chown` → `npm ci --omit=dev` → `backup_database.sh`（`database_20261226T153144Z.dump`，`pg_restore --list` 通过）→ 原子切 `current` → 重启四 unit。
- 结果：`BUILD_ID=VoT9fT833ESjrNbYh_VA8`；`ragbase-web / ragbase-import-worker / ragbase-cleanup-worker / ragbase-backup-worker` 全 `active running`；`/api/v1/health` `{"status":"ok","version":"0.1.0"}`。
- 产物校验（生产 `.next/static/chunks/0thyi5rxdiylo.css`）：`--color-bg:#fff`、`--color-surface-low:#fff`、`--color-track:#18213214`、`.rag-settings-topin{margin:0}`、`.rag-settings-top{padding:20px 28px 12px}` 全部命中。
- 线上实测：`https://ragbase.odopen.top/login` 手机 390×844 首屏 `body background-color = rgb(255,255,255)`、`pageerror 0`，截图 `output/prod_final_login_mobile.png`。
- 回滚点：`releases/20261226T230500Z`（`xoDjyu0kVlSzmNhAgGjCgv2`）、`20261226T224500Z`、`20261226T221800Z`。

#### 6.60 知识库范围显式化：默认不使用知识库、去掉空即全选、回答头显示检索范围（2026-12-27）

- 触发：线上实测发现「未选知识库」与「选中知识库」回答完全一致——根因是前端两处兜底把空选择展开成全部知识库。用户确认执行第 1、2、4 条。
- 修正（同日回滚该条）：用户要求不新增「不使用知识库」条目、也不要在输入区新增解释文案，故面板条目与底部说明均回到原形态——只有「全部知识库」+ 各库列表，未选时底部只写「未选择」；`resolveKbLabel` 空选择文案回到 `未选择`。
- 2 去掉兜底：`home_client.tsx` 的 `selectedKbIds` 初值由 `knowledgeBases.map(...)` 改为 `[]`；`chat_client.tsx` 由 `bound.length > 0 ? bound : knowledgeBases.map(...)` 改为只保留 `session.kb_ids` 的真实绑定。空选择即空范围（后端 `resolveOwnedKbs([])` 原本就返回空，无需改动）。
- 4 范围可见：`chat_page.ts` 新增 `resolveRetrievalScope(citations)` → `{ kbCount, chunkCount, label }`（按 `kb_id` 去重计数，无引用返回 `null`）；`chat_client.tsx` 在「回答依据」标题行渲染 `.thinking-scope` 徽标；`.thinking-head .thinking-scope` 用 11px 文字 + `--color-border` 描边胶囊，不占灰底。
- 布局修正：面板底部说明变长后「完成」按钮被挤成两行，`.cmp-sub-foot .cmp-sub-done` 加 `flex: 0 0 auto; white-space: nowrap`，`.cmp-sub-count` 加 `min-width: 0; flex: 1 1 auto`。
- 守卫：新增 `tests/unit/chat_kb_scope.test.ts` 7 条（默认空选择、空即空范围、两处兜底不得回归、面板条目与文案、范围计数与徽标挂载），与 `chat_client.test.ts` 合并 13/13 通过；`tsc --noEmit` 通过。
- 提交与发布：`f09b651` → `origin/develop`；release `releases/20261227T003000Z`，`BUILD_ID=k_jWyvYnpVaSv1GHjsvyA`；`ragbase-web / import-worker / cleanup-worker` 全 `active`，`/api/v1/health` 200。
- 线上实测（`tmp/prod_verify_scope_badge.mjs`，390×844，真实登录态）：首页 ＋ → 选择知识库面板 `[不使用知识库 true, 全部知识库 false, 模型链路验证（临时） false]`；有知识库会话问「这份测试文档里，对话模式是怎么工作的？」→ Qwen3.8-Flash-Next 命中 1 条分块、匹配度 40%，标题行徽标 `1 个知识库 · 1 条分块`。截图 `output/prod_kb_scope_menu_mobile.png`、`prod_scope_badge_mobile.png`、`kb_scope_menu_desktop.png`。
- 待定项：未命中策略（默认拒答 vs 回退通用回答）尚未落地，等用户定口径；当前行为仍是拒答，文案已按此写实。
- 修正版发布：`2167104` → `origin/develop`；release `releases/20261227T063000Z`，`BUILD_ID=DU9lRn9nuJTu5Bup82ROL`，三 unit `active`，health 200。线上实测 `tmp/prod_verify_no_option.mjs`：面板条目 `[全部知识库 false, 模型链路验证（临时） false]`，底部 `未选择`，页面「不使用知识库」命中 0，触发按钮 aria-label `添加文件或选择知识库，当前知识库：未选择`。截图 `output/prod_kb_menu_final_mobile.png`、`kb_scope_menu_mobile.png`。回答头范围徽标（`resolveRetrievalScope`）保留不变。


##### 来源：docs/platform/delivery.md 作废用例节

##### 7.5 黑盒 · 资料管理（8 条，2026-12-27 起作废）

> `/knowledge-items` 三页已整簇删除（ADR-0054），本节 8 条不再具备可执行对象；资料管理相关断言改由 7.3 知识库详情（`/knowledge-bases/{id}`）用例承接，条目不删以保留历史覆盖记录。

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-DOC-001 | 全局列表 | 全局资料列表搜索、筛选、摘要与排序 | P1 | 功能/界面/边界值 + 场景法 | BR §9.2；API GET /documents；TA DOC-01 | 账号 A 已登录；QA 知识库存在多种格式与状态资料 | 关键词含 `%`/`_`/大小写；筛选 kb_id/format/status/tag；跨用户随机 kb_id | **1.** 打开 `/knowledge-items`，核对列表、summary KPI 与分页。<br>→ 预期：仅显示本人 active 且未删除知识库内未删除资料；按 `updated_at DESC, id DESC` 排序；summary 不随筛选变化；默认 20 条、最多 100 条。<br>**2.** 依次按名称关键词、格式、状态、标签、所属知识库筛选，并传随机/账号 B `kb_id`。<br>→ 预期：结果与筛选一致；跨用户或不存在 `kb_id` 返回空列表而非 404/泄露存在性；筛选变化回到第 1 页；空结果有空态。 | 只读查询 | — | — |
| TC-RB-DOC-002 | 资料详情 | 资料详情元数据、原文范围与分块分页搜索 | P1 | 功能/安全/场景法 + 权限矩阵 | BR §9.3；API GET /documents/{id} + /chunks；TA DOC-01 | 存在 QA TXT/自定义文本已索引资料，以及一条未删除但属于未知用户/随机 UUID 的访问尝试 | QA 资料 ID；自定义文本 `raw_text`；随机 UUID；分块分页 | **1.** 打开 QA 自定义文本资料详情，查看元数据、parse_config、raw_text 与分块列表。<br>→ 预期：仅详情返回 `raw_text`（上传/URL 资料为 null）；不返回 `oss_key`；分块按 chunk_index 升序分页，默认 20/最大 100；本地搜索可清空恢复。<br>**2.** 以随机 UUID 访问资料详情/分块接口，并用账号 B 资料 ID（若有）访问。<br>→ 预期：统一返回 `404 DOCUMENT_NOT_FOUND`；不泄露名称、原文、路径；无副作用。 | 只读；跨用户需账号 B，否则标记未完整验证 | — | — |
| TC-RB-DOC-003 | 编辑与批量 | 资料编辑、标签边界与批量操作原子性 | P1 | 功能/校验/边界值 + 错误推测 | BR §3.2 编辑/批量；API PATCH /documents/{id} + POST /documents/batch | QA 知识库含 2 条 QA 资料与文件夹；另准备 1 个随机/账号 B 资料 ID（账号 B 可选） | 名称 1/255/256 字符；21 个标签；跨知识库移动；批量混合有效与无效 ID | **1.** 编辑 QA 资料名称、移动文件夹、添加标签并停用再启用。<br>→ 预期：合法编辑返回 `200` 并持久化；空 PATCH/未知字段返回 `400`；名称/标签边界按 1–255、≤20 个/每项 1–50 且去重；非法 collection 返回 `404 COLLECTION_NOT_FOUND`。<br>**2.** 提交包含 2 个有效 QA 资料 + 1 个不存在/他人 ID 的批量移动或删除请求。<br>→ 预期：整批返回 `404`，所有资料保持不变（无部分成功）；合法批量添加标签超 20 个返回 `400` 且整批回滚。 | 仅操作 QA 资料；批量删除仅限 QA；授权：是-仅限 QA 数据 | — | — |
| TC-RB-DOC-004 | 分块编辑 | 分块文本编辑后立即 stale、检索隔离并后台重建恢复 | P0 | 功能/数据一致性/状态迁移 | BR §3.4；API PATCH /chunks/{id}；TA DOC-05 | QA 资料已 `indexed`；已配置 Embedding；记录原分块文本与唯一旧词/新词 | 分块文本从 `QAOLD<runId>` 改为 `QANEW<runId>`；分块 ID | **1.** 在资料详情编辑分块文本为新内容并保存，立即检查接口响应与分块状态。<br>→ 预期：返回 `200`；分块 `index_status=stale`、`embedding=NULL`、`content_hash` 重算；后台创建重建任务。<br>**2.** 在重建完成前分别检索旧词与新词；再等待任务完成后重新检索。<br>→ 预期：重建前旧词与新词均不命中该分块（stale 不参与关键词/向量）；完成后分块 `indexed`，新词可命中、旧词不命中。<br>**3.** 在资料为 `processing` 时再次调用分块 PATCH；并尝试用随机 UUID 编辑分块。<br>→ 预期：返回 `409 DOCUMENT_NOT_READY` 或 `404 CHUNK_NOT_FOUND`；不产生部分写入。 | 仅编辑 QA 资料分块 | — | — |
| TC-RB-DOC-005 | 分块启停 | 分块启停即时影响检索且不触发重建任务 | P1 | 功能/状态一致性/状态迁移 + 对照 | BR §3.4 启用/禁用；API PATCH /chunks/{id} | QA 资料含唯一关键词分块且已 indexed | QA 分块 ID；唯一关键词 | **1.** 禁用含唯一关键词的分块，保存后立即检索该关键词并查看分块状态。<br>→ 预期：仅修改 enabled 成功，不新建重建任务；`index_status` 不变；检索不返回该分块；详情中仍可见。<br>**2.** 重新启用该分块并再次检索。<br>→ 预期：分块恢复参与关键词/向量检索；无额外任务或错误状态。 | 仅 QA 资料分块 | — | — |
| TC-RB-DOC-006 | 重建索引 | 重建索引参数校验、幂等重放与并发冲突 | P1 | 功能/幂等/异常/边界值 + 状态迁移 | BR §3.3 重建/§9.3；API POST /documents/{id}/reindex；TA DOC-06 | QA 资料已 indexed；准备 `Idempotency-Key K1`、`K2` | chunk_size：199/200/4000/4001；chunk_overlap：-1/0/200/201 及 overlap>=size；默认值 | **1.** 打开重建页/接口，分别提交非法参数（越界、overlap≥size、未知字段、非整数）。<br>→ 预期：均返回 `400 VALIDATION_FAILED`；不创建任务；表单定位错误；默认参数为 1000/64 且不默认沿用原 parse_config。<br>**2.** 以合法参数提交重建；重放同 `K1` 同体，再以同 key 异体提交；在任务活动时发起新请求。<br>→ 预期：首次返回 `202 {job}`，资料 `processing`、旧分块 `stale` 且检索排除；同键同体重放原任务；同键异体与活动新请求均返回 `409`（`IDEMPOTENCY_CONFLICT`/`CONFLICT`）；不新建重复任务。<br>**3.** 等待重建成功并核对分块数/新参数/检索；取消或失败路径见下一用例。<br>→ 预期：成功后旧分块原子替换为新参数分块，资料恢复 `indexed`，新内容可检索。 | 仅 QA 资料；保留原资料参数基线 | — | — |
| TC-RB-DOC-007 | 重建失败/取消 | 重建任务失败或取消按快照恢复原索引 | P1 | 异常/状态迁移 + 错误推测 | BR §3.3 重建快照恢复；TA DOC-06 | QA 资料已有可检索原分块；可触发取消或失败（取消优先，避免依赖故障注入） | QA 资料与原分块快照；重建任务 ID；唯一旧关键词 | **1.** 启动重建任务，在 `processing` 且旧分块 stale 时点击/调用取消。<br>→ 预期：取消后任务为 `cancelled`；旧分块按快照恢复原状态（原 `indexed` 恢复可检索）；不留下半成品新分块；原资料可继续检索旧关键词。<br>**2.** 检查资料详情/任务提示，再对失败快照路径进行只读核对。<br>→ 预期：失败时保留安全错误摘要与可重试入口；第 1/2 次失败仍为 processing/stale，最终失败恢复原索引；取消后重试同一任务按目标参数重新执行。 | 仅 QA 资料 | — | — |
| TC-RB-DOC-008 | 删除与恢复 | 资料删除进回收站、恢复依赖有效知识库并清理 | P1 | 数据一致性/状态迁移 | BR §3.2 资料删除/恢复；API DELETE /documents/{id} + /trash/restore；TA KB-03 | QA 资料位于 active QA 知识库；另有其所在 QA 知识库已先删除的对照场景 | QA 资料 ID；QA 知识库状态；回收站计数 | **1.** 删除 QA 资料，查看 active 列表与回收站，再恢复该资料。<br>→ 预期：返回 `204`；从 active 列表消失并进入回收站；恢复后回到原知识库/文件夹（若原文件夹已删则回根目录）；缺失向量的 indexed 分块变 `stale` 并提示重建。<br>**2.** 在所属知识库处于回收站时尝试恢复该资料；恢复知识库后再次恢复资料。<br>→ 预期：知识库未恢复前返回 `409 CONFLICT`；恢复知识库后资料可恢复；不出现孤儿资料可检索。 | 仅 QA 资料；结束后彻底删除；授权：是-仅限 QA 数据 | — | — |

##### 7.6 黑盒 · 模型服务与用量（6 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-MODEL-001 | 模型列表与脱敏 | 模型服务页面真实加载、密钥尾号与脱敏检查 | P0 | 功能/安全/场景法 + 安全对照 | BR §4.1；API GET /model-services + /models + /model-bindings；TA MODEL-01 | 账号 A 已登录；打开 `/ai-services`；记录当前默认绑定 | 账号 A 模型配置；需检索的字段：api_key_ciphertext、完整 API Key、Authorization | **1.** 查看服务商/模型/默认绑定列表与连接测试状态。<br>→ 预期：真实加载本人配置；每个服务商仅显示 `api_key_last4`；默认绑定展示 chat/embedding/fallback 类型与模型名；不含假模型。<br>**2.** 扫描页面 DOM、网络响应、localStorage/sessionStorage 与 JS 错误。<br>→ 预期：不出现完整 API Key、密文或 `Authorization` 头；不出现他人配置；页面无 console error。 | 只读，不修改模型配置 | — | — |
| TC-RB-MODEL-002 | 服务商表单 | 模型服务表单字段与危险 URL 校验（不保存） | P2 | 校验/安全/等价类 + 攻击面检查 | BR §4.1 字段校验；API POST/PATCH /model-services；TA MODEL-01 | 账号 A 已登录；打开添加服务商表单；不实际保存有效配置 | 字段：空、provider_key 含大写/空格/符号、base_url 含用户名密码/查询串/fragment/`javascript:`、Key 空白/过短、未知字段 | **1.** 提交空表单与非法 provider_key/base_url；观察前端错误。<br>→ 预期：字段就地校验并阻止无效提交；不发送或服务端返回 `400 VALIDATION_FAILED`；不产生记录。<br>**2.** 通过接口直接提交未知字段与危险 URL（确保无效不保存），随后核对列表。<br>→ 预期：返回 `400`；不落库、不写审计假记录、不泄露已保存密钥；原列表不变。 | 只用无效数据；不保存有效配置 | — | — |
| TC-RB-MODEL-003 | 连接测试 | 模型连接测试单次探测与失败脱敏 | P1 | 功能/异常/状态迁移 + 错误推测 | BR §4.1 连接测试；API POST /model-services/{id}/test；TA MODEL-02 | 账号 A 已登录；至少存在已配置对话与 Embedding 服务 | 默认 chat 与 embedding 服务商 ID；触发 1 次成功或失败路径；观察网络请求数 | **1.** 点击连接测试，观察按钮状态、结果与耗时，并检查网络是否仅单次上游探测。<br>→ 预期：测试中按钮禁用；结束恢复；持久化 `last_test_status`/`last_test_at`；成功显示延迟/ok，失败显示脱敏安全摘要（≤500 字符）。<br>**2.** 检查失败提示/网络响应与页面 DOM 是否泄露密钥或上游正文。<br>→ 预期：不出现完整 Key、Authorization、原始上游响应体；不自动重试多次。 | 可能受上游 429/超时影响；仅触发少量测试；不改绑定 | — | — |
| TC-RB-MODEL-004 | 绑定与引用 | 默认绑定校验与被引用服务/模型禁止删除或停用 | P0 | 功能/异常/状态迁移 + 权限矩阵 | BR §4.1/§4.2；API PUT /model-bindings + DELETE /model-services/{id}；TA MODEL-03/04 | 账号 A 已登录；存在默认 chat/embedding 绑定与含 embedding_model_id 的 QA 知识库 | 被绑定模型/服务商 ID；QA 知识库引用；非法类型组合；不实际修改线上绑定除非获授权 | **1.** 尝试删除被默认绑定或被 QA 知识库引用的模型/服务商。<br>→ 预期：返回 `409 MODEL_IN_USE`，`details` 列出 `binding_keys` 与 `knowledge_base_ids`；不产生半删除，原绑定仍可用。<br>**2.** 检查新建/切换绑定的 UI 行为（若未获授权则仅查看，不保存）。<br>→ 预期：仅允许已启用且类型匹配模型（chat/fallback_chat→chat，embedding→embedding）；全量替换任一非法则整批不生效；未绑定模型提问返回 `503 MODEL_NOT_CONFIGURED` 引导而非假回答。 | 删除/绑定修改会影响真实模型配置；默认只执行 409 只读式尝试，成功改绑定需授权；授权：是-需授权后才改绑定 | — | — |
| TC-RB-MODEL-005 | 用量统计 | 用量统计窗口切换、指标口径与跨用户隔离 | P1 | 功能/数据/场景法 + 边界值 | BR §5.3；API GET /usage/summary；TA §4 评测指标 | 账号 A 已登录；存在真实调用记录；打开 `/usage` | 窗口 `24h/7d/30d`；默认 7d；空窗口/无调用对照（如有） | **1.** 切换 24h/7d/30d，记录 requests、tokens、estimated_cost、avg_latency_ms、error_rate 与 breakdown。<br>→ 预期：仅统计本人数据；请求数含成功与失败；延迟仅平均非空值（无记录 0）；错误率=failed/requests（无请求 0）；比例/延迟/成本精度符合规范。<br>**2.** 完成一次真实问答后刷新用量与检索日志，核对增量。<br>→ 预期：新增请求与 Token/延迟与真实调用匹配；检索日志仅本人、按时间倒序分页；无逐条事件或他人数据泄露。 | 真实调用受上游影响；记录实际窗口时间 | — | — |
| TC-RB-MODEL-006 | 用量页边界 | 用量统计非法窗口、空态与未开放操作 | P2 | 异常/界面/等价类 + 错误推测 | BR §5.3；PRD 用量页 | 账号 A 已登录；打开 `/usage` | 非法 `window=90d`；无数据的窗口（如无 24h 调用时）；查找“清除统计”入口 | **1.** 直接请求 `GET /api/v1/usage/summary?window=90d` 并检查页面非法参数处理。<br>→ 预期：返回 `400 VALIDATION_FAILED`；页面不崩溃；默认 `7d` 有效。<br>**2.** 检查无数据空态与清除/重置类入口。<br>→ 预期：空态明确显示 0/暂无数据；未开放清除入口明确不可用/提示暂未开放，不发送删除请求、不伪报成功；已有数据不被清除。 | 只读，不触发数据清除 | — | — |

##### 7.7 黑盒 · 长期记忆与设置（4 条）

| 用例编号 | 二级模块 | 用例标题 | 优先级 | 类型/方法 | 需求依据 | 前置条件 | 测试数据 | 操作步骤与预期（一一对应） | 清理/授权 | 实际结果（静态审查观察） | 缺陷编号 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TC-RB-MEM-001 | 记忆 CRUD | 长期记忆增删改查、排序与总开关持久化 | P1 | 功能/状态/场景法 + 状态迁移 | BR §6；API /memories + /memory-settings；TS T15 | 账号 A 已登录；打开 `/settings/memory`；记录总开关原状态与回收站数量 | 记忆 `QA-MEM-<runId>`；总开关开/关；编辑内容；删除后回收站计数 | **1.** 新增两条合法记忆，查看列表顺序，再编辑其中一条并刷新。<br>→ 预期：返回 `201`；列表按 `updated_at DESC, id DESC` 排序；编辑成功持久化；内容仅本人可见。<br>**2.** 关闭总开关，刷新页面，再恢复原状态；删除一条 QA 记忆并查看回收站。<br>→ 预期：总开关保存并持久化，失败不伪报成功；删除后从活跃列表消失、回收站计数+1；恢复总开关到基线。 | 仅创建/删除 QA 记忆；执行前后保持总开关原值 | — | — |
| TC-RB-MEM-002 | 记忆校验 | 长期记忆边界校验、配额错误与特殊字符转义 | P1 | 校验/安全/边界值 + 等价类 | BR §6 长度/配额；API POST/PATCH /memories；TS T15 | 账号 A 已登录；打开记忆新增/编辑入口 | 内容：空、仅空格、1 字符、500 字符、501 字符；`<script>`/尖括号文本；未知字段 `user_id`；软删后配额场景（测试环境验证） | **1.** 提交空/仅空格、1 字符、500 字符、501 字符内容。<br>→ 预期：空/仅空格返回 `400 VALIDATION_FAILED`；1/500 字符成功（≤配额时）；501 字符返回 `409 MEMORY_LIMIT_EXCEEDED` 并在 details 标明 content_length 上限；不落库 501 内容。<br>**2.** 提交含 HTML/尖括号的 QA 记忆并在列表查看；提交未知字段请求。<br>→ 预期：文本按纯文本转义展示，无脚本执行；未知字段返回 `400`；跨用户/不存在 UUID 访问返回 `404 MEMORY_NOT_FOUND`。 | 仅 QA 记忆，执行后清理 | — | — |
| TC-RB-SET-001 | 通用设置 | 通用设置保存持久化、主题预览回滚与原子拒绝 | P1 | 功能/校验/状态迁移 + 边界值 | BR §9.1；API GET/PATCH /settings/general；TS T15 | 账号 A 已登录；打开 `/settings/general`；先记录主题、字号、发送方式、强调色、减少动效原值 | 原值基线；修改值：dark、font_size=12/20/21/11、send_mode=ctrl_enter、accent=teal、reduce_motion=true；非法/未知字段请求 | **1.** 修改多项设置为合法值并保存，刷新页面检查；然后恢复基线。<br>→ 预期：`PATCH` 返回 `200` 并持久化；刷新后值保持；恢复后与初始基线一致。<br>**2.** 修改主题后不保存离开页面再返回；通过接口提交非法字体/未知字段/空对象。<br>→ 预期：未保存主题预览离开后恢复服务端值；非法/未知/空请求整体 `400 VALIDATION_FAILED` 且数据库设置保持原值，无部分写入。 | 执行后必须恢复用户原设置；不改变其他账号 | — | — |
| TC-RB-SET-002 | 关于页 | 关于页版本、备案外链与协议链接可达 | P2 | 界面/合规/检查表 | BR §9 ICP/外链；PRD 关于页；TA UI-04 | 账号 A 已登录；打开 `/about` | 备案号、隐私政策/用户协议链接、产品版本信息 | **1.** 查看版本号、产品说明与备案号展示。<br>→ 预期：版本取自真实应用版本；无虚假能力文案；备案号与站点配置一致。<br>**2.** 点击备案外链与协议链接，检查打开方式与目标页面。<br>→ 预期：备案链接指向 `https://beian.miit.gov.cn/`，新窗口并带 `noopener noreferrer`；协议链接成功打开有效页面，无 404/混合内容。 | 只读点击 | — | — |

##### 来源：docs/platform/delivery.md 作废用例节

#### 黑盒 · 资料管理（页面已于 2026-12-27 删除，本节仅作历史留档）

> `/knowledge-items` 三页已整簇删除（ADR-0054），TC-DOC-001～007 不再可执行；同能力的用例已由知识库详情（`/knowledge-bases/{id}`）相关用例承接。

| 编号 | 标题 | 优先级 | 类型 | 前置条件 | 操作步骤 | 预期结果 | 数据/清理 | 破坏性/授权 |
|---|---|---|---|---|---|---|---|---|
| TC-DOC-001 | 全局资料列表、搜索、筛选与视图切换 | P1 | 功能/界面 | 已登录且存在测试资料 | 1. 打开 /knowledge-items；<br>2. 按名称搜索；<br>3. 按知识库/格式/状态/更新时间筛选；<br>4. 切换列表/卡片视图与分页。 | 结果与筛选条件一致，跨知识库资料可见；空结果与无资料区分；分页/排序稳定；加载失败可重试。 | 只读查询 | 否 |
| TC-DOC-002 | 资料详情与分块列表分页/搜索 | P1 | 功能 | 存在已索引测试资料 | 1. 打开 /knowledge-items/:id；<br>2. 查看元数据、状态、分块列表；<br>3. 搜索分块并翻页；<br>4. 打开导出/下载入口。 | 资料信息真实完整；分块按序分页；搜索匹配内容；无越权/不泄露存储路径；按钮状态符合处理中/失败只读规则。 | 只读 | 否 |
| TC-DOC-003 | 编辑资料名称、标签与启停状态 | P1 | 功能 | 存在一次性测试资料 | 1. 编辑名称与标签保存；<br>2. 关闭资料启用开关；<br>3. 刷新页面查看；<br>4. 重新启用。 | 编辑成功并持久化；标签去重/边界提示正确；禁用资料不参与检索；重新启用后恢复可检索（索引状态正常时）。 | 一次性资料 | 否 |
| TC-DOC-004 | 分块文本编辑后 stale 到重新索引恢复 | P0 | 功能/索引 | 存在已索引且配置 Embedding 的测试资料 | 1. 打开资料详情编辑某分块文本，写入唯一新关键词；<br>2. 保存并立即检索旧/新关键词；<br>3. 等待后台重建完成；<br>4. 再次检索。 | 保存后分块标记 stale；重建完成前旧内容与新内容均不被检索命中；重建完成后分块恢复 indexed 且新关键词可命中；失败时展示失败且不混用旧内容。 | 一次性测试资料，避免改动账号重要资料 | 否 |
| TC-DOC-005 | 分块启用/禁用即时影响检索 | P1 | 功能/索引 | 存在已索引测试资料 | 1. 禁用含唯一关键词的分块；<br>2. 执行检索测试该关键词；<br>3. 重新启用分块并再次检索。 | 禁用后该分块不参与关键词/向量检索；启用后恢复参与；不产生错误索引状态。 | 一次性资料 | 否 |
| TC-DOC-006 | 重建索引参数校验与提交 | P1 | 功能/校验 | 存在一次性已索引资料 | 1. 打开重建索引页；<br>2. 输入超出范围的 chunk size/overlap；<br>3. 修正为合法值并提交；<br>4. 观察任务轮询。 | 非法参数在提交前被拒绝并提示范围；合法提交创建任务并显示进度；重复提交被锁定/返回冲突；完成后分块数更新。 | 一次性资料 | 否 |
| TC-DOC-007 | 重建中检索隔离、失败恢复与重试 | P1 | 异常/索引 | 存在一次性已索引资料 | 1. 触发重建并观察资料/分块状态；<br>2. 尝试检索旧内容；<br>3. 检查详情错误/重试入口（若可模拟失败）； | 重建期间旧分块标 stale 且不参与检索；成功后原子替换；失败/取消恢复原索引或明确失败状态，不返回半成品。 | 失败态需借助异常文件或环境；无法触发时记录未覆盖 | 否 |
| TC-DOC-008 | 资料下载/导出内容与原文一致 | P2 | 功能 | 存在测试 TXT/MD 资料 | 1. 在资料详情触发下载/导出；<br>2. 打开下载文件检查内容与文件名。 | 下载返回原资料内容（或说明导出范围）；文件名无路径穿越；不包含其他用户数据；无权限时拒绝。 | 一次性资料 | 否 |
| TC-DOC-009 | 批量移动/打标签/删除与越权隔离 | P1 | 功能/安全 | 一次性知识库内有 2 个测试资料与 1 个文件夹 | 1. 批量选择资料移动到文件夹；<br>2. 批量添加标签；<br>3. 批量删除并检查回收站；<br>4. 用随机 UUID 调批量接口。 | 合法批量操作原子成功；失败整批回滚；删除进入回收站；随机/他人 ID 整批 404 且无部分成功。 | 仅一次性资料 | 是-删除仅限一次性资料 |


##### 来源：docs/engineering/engineering.md 残留测试流水
##### 6.6 知识库详情测试（2026-12-23）
- 单元：`tests/unit/ui_kb_detail.test.ts` 19 用例通过，覆盖资料排序及 `updated_at/id` 同值 tie-break 与服务端一致、筛选/标签解析、状态映射、历史去重裁剪、结果摘要与 token 估算兜底、批量操作与模态校验等纯函数；`npx vitest run tests/unit/ui_kb_detail.test.ts` → 19 passed，`tests/unit/retrieval_scoring.test.ts` 17 passed（2 文件 36 用例，`tmp/t23_unit_final.log`）。本地未跑全量 Vitest，交远程 CI。
- 真实浏览器功能验证（`tmp/t23_functional.ts`，本地 `next start -p 3107` + 真实邮箱验证码登录 + `embedded-postgres` 19 native 无 pgvector 兼容库 + Redis `/15`）：9 步全部通过（核心加载真实 API/信息、新建文件夹、批量标签与标签筛选、`q` 搜索、搜索配置 PATCH、真实检索降级 keyword 与引用/60 token、无结果空态、`processing` 轮询与失败弹窗、空库/无库不崩溃）；报告与截图存 `output/ui_acceptance/current/knowledge_base_detail/functional_report.json`、`functional/`（gitignored），`pageErrors=[]`、无意外 console error。
- 视觉回归：采集脚本 `tmp/t23_capture_kb.ts` + `tmp/t23_diff.py` 对 5 状态×2 视口计算 RGB 任一通道绝对差 >8：桌面 0.5660%/0.5494%/0.6388%/0.9946%/0.6355%（≤1.0%），移动 1.1380%/0.9117%/1.3525%/0.9628%/0.9737%（≤1.5%），10/10 达标；关键几何误差 ≤1px（≤2px），见 `diff_report.json`、`geometry_report.json`（gitignored）。
- 静态检查：`npx tsc --noEmit`、`npm run build`（Next 16.5.3，构建后恢复 `next-env.d.ts`）通过；后端仅在检索 citation 增加可空 `token_count`（取 `chunks.token_count`，不改表结构/迁移/依赖/错误码）；T21 记录的官方 PostgreSQL 19 + pgvector 迁移/集成测试本机仍未实跑，需远程 CI 或具备官方环境时补跑，兼容库结果不等价生产迁移。既有条件性人工阻塞保持队列记录。

##### 6.5 知识库列表测试（2026-12-23）
- 单元：`tests/unit/ui_kb_list.test.ts` 6 用例通过，覆盖相对时间边界与取整、排序稳定性且不修改原数组、创建/编辑表单校验、批量选择切换与可见集裁剪、单删名称精确确认、列表响应防御解析；`output/t22_unit.log`/`tmp/t22_unit.log`（gitignored）。本地未跑全量 Vitest，交远程 CI。
- 真实浏览器功能验证（临时脚本 `tmp/t22_functional.ts`，本地 `next start -p 3107` + 本地 SMTP sink 真实邮箱验证码登录 + PostgreSQL `embedded-postgres` 19 native 去 pgvector 兼容库 + Redis `/15`，仅用于 UI/API 真实链路，不等价官方 PostgreSQL 19 + pgvector 1.0.0 迁移验证）：11 项通过，覆盖加载骨架与空态、500 错误与重新加载、创建校验与真实 POST、搜索防抖真实 `q` 请求及无结果/清空、排序与 Escape 焦点恢复、更多菜单与 PATCH 编辑、单删错误名称禁用/正确名称解锁/软删 `deleted_at`/撤销恢复 null、批量键盘选择/全选/取消/故障注入部分失败及恢复、批量全部成功删除与恢复、模态框 Escape 与重名 409 内联错误、390×844 批量条几何与无横向溢出；报告与截图存 `output/ui_acceptance/current/knowledge_bases/functional_report.json`、`functional/`（gitignored）。控制台仅记录测试人为触发 500/404/409 的预期资源错误，`pageErrors` 为空。
- 静态检查：`npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run build`（Next 16.5.3，构建后恢复 `next-env.d.ts`）通过；本轮未修改后端 API、数据库 schema 或迁移，无新增迁移测试断言；T21 记录的官方迁移/集成测试未在本机实跑仍需远程 CI 或具备官方环境时补跑，不得将兼容库结果视为生产迁移已通过。既有条件性人工阻塞保持队列记录。

##### 6.4 对话页测试（2026-12-23）
- 单元：`tests/unit/ui_chat_page.test.ts` 7 用例 + `tests/unit/ui_chat_home.test.ts` 6 用例，共 2 文件 13 用例通过（含 citation 百分比取整与新增一位小数 `formatCitationPercentPrecise` 的 clamp/边界/格式断言）；`output/t21_unit.log`（gitignored）。本地未跑全量 Vitest，交远程 CI。
- 真实浏览器功能验证（临时脚本 `tmp/t21_functional_browser.mjs`，本地 `next start -p 3106` + 真实 Better Auth session + 本地 OpenAI 兼容 HTTP SSE stub + `embedded-postgres` 19 无 pgvector 兼容迁移库，仅用于 UI/SSE 链路，不等价官方 PostgreSQL 19 + pgvector 1.0.0 迁移验证）：13 项通过（Shift+Enter/Enter、真实 SSE 与停止按钮、部分回答保留、DB `cancelled`、流中断保留与重试、重新生成完整回答、反馈点赞持久化、handoff 自动发送与 URL 清理、记忆弹窗与 Escape、无 console/page error）；`tmp/t21_core_browser.mjs` 12 项通过（来源弹窗打开/聚焦 #1/#2、Escape/X/遮罩关闭与焦点恢复、附件 chip、知识库选择、无 console error）；`tmp/t21_feedback_history.mjs` 验证刷新后历史反馈选中态回显。报告均存 `output/ui_acceptance/current/chat/functional/`（gitignored）。
- 静态检查：`npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run build` 通过；`tests/integration/database_migration.integration.test.ts` 已同步断言迁移总数 9→10，但本轮未在本机实跑官方 `npm run db:migrate` 与迁移集成测试（本机缺官方 PostgreSQL 19 + pgvector 1.0.0 环境），需远程 CI/后续环境补跑，不得将兼容库结果视为生产迁移已通过。既有条件性人工阻塞保持队列记录。

### 来源：docs/platform/delivery.md 卷三 §13.1–§13.5 用例库版本增补（2026-12-25）

#### 13. v2.2 追加：第二轮反馈载体收敛后的用例口径（2026-12-25）

> 本节只登记受本轮改动影响的用例预期与新增门禁，不重写 v2.1 已评审的 127 条。执行 v2.1 时，凡与本节冲突处，以本节为准。

##### 13.1 受影响用例的预期变化

| 用例 | 变化后的预期 |
|---|---|
| TC-RB-UI-001 载体选择规则 | 新增“门禁类提示”分区：未创建知识库导入、文件仍在上传、超过 5 个文件、资料处理中，必须写在触发控件附近并给控件补 `aria-describedby`，不得只用 Toast。 |
| TC-RB-UI-002 Toast 语义分级 | 成功/信息类保留 Toast；开关类偏好（导出是否包含回收站）不得再弹提示，只通过控件状态表达。 |
| TC-RB-UI-005/006 组件一致性 | 新增统一错误条模式 `.kb-action-error`（页面/区块动作失败）与行内失败模式 `.fgi-row-error` + 「重试」（行级任务失败），二者都要求 `role="alert"`。 |
| TC-RB-UI-009/010 无重复播报 | 扩展到知识库列表（批量删除/恢复）、知识库详情（启停资料）、模型服务（启停/删除/绑定/部分同步）、数据备份（导入确认）、对话反馈：同一次失败只能有一个可见载体，`toastTexts` 必须为空。 |
| TC-RB-UI-013 全局组件 | `usage` 页「清除用量记录」改为禁用按钮 + 就近说明（`#fgUsageClearHint`）；`reindex` 页「问答对提取/索引增强」改为内联 `optionNotice`（`role="status"`）。 |
| TC-RB-AUTH-018 退出 | 退出失败文案需说明后果：「退出登录失败，当前仍处于登录状态」「退出全部设备失败，其他设备仍未失效」。 |
| TC-RB-UI-014~016 深色/对比度 | 新增类复用 `--color-danger`/`--color-danger-tint` 与 `color-mix`，不引入硬编码色值；`globals.css` 第 141 行后禁止出现 `#b42318/#d92d20/#f53f3f/#b54708/#fff5f5/#fdeceb`。 |

##### 13.2 新增用例

| 编号 | 名称 | 优先级 | 步骤与预期 | 本机结果 |
|---|---|---|---|---|
| TC-RB-UI-019 | 导入页文件校验与数量上限 | P0 | 上传 `.exe` → 拖拽区下方出现 `#fgiLocalError`「以下文件无法导入：…（不支持的文件类型）」，`下一步` 禁用，`toastCount=0`；一次选 6 个文件 → 提示「本次仅保留前 5 个」，表格 5 行 | 通过（`04/05_*.png`） |
| TC-RB-UI-020 | 行级上传失败与恢复 | P0 | 拦截上传接口 500 → 每行显示失败原因、「导入失败」标签与「重试」；点击重试只重提未完成项；无 Toast | 通过（`06_*.png`） |
| TC-RB-UI-021 | 批量删除部分失败 | P0 | 2 个知识库，第 2 个 DELETE 返回 500 → 页面级错误条「已移入回收站 1 个，1 个失败，失败的已保留选中，可重新删除」，失败项保持选中，撤销条仅针对成功项，`toastTexts=[]` | 通过（`03_*.png`） |
| TC-RB-UI-022 | 移动端退出一次性提示 | P1 | 390×844 退出 → 仅短 Toast「已安全退出登录」；刷新后 `toastCount=0`，无 `logout` 参数残留 | 通过（`07/08_*.png`） |
| TC-RB-WB-UI-005 | 反馈载体静态契约 | P1 | `ui_feedback_contract.test.ts` 断言各模块不存在被删除的重复 Toast 文案、存在内联错误 id 与 `aria-describedby`、`globals.css` 无硬编码色值 | 通过（11/11） |

##### 13.3 v2.3 修正（2026-12-25 企业规范复核后）

> 本节修正 13.2 中三处已被推翻的预期（用户质疑展示方式后复核所得），并新增 2 条用例。

| 用例 | 修正后的预期 |
|---|---|
| TC-RB-UI-019 导入页数量上限 | 上传 6 个文件后**不再出现红色错误条**：拖拽区置灰（背景 #f2f4f7、`cursor:not-allowed`、`aria-disabled`）并显示「已达上限，本次有 1 个文件未加入 / 请先在下方表格移除文件，再继续添加」；表格 5 行；`下一步` 保持可用（5 个合法文件可继续）；`.fgi-local-error` 数量为 0 |
| TC-RB-UI-021 批量删除部分失败 | 结果条**只报失败**「1 个知识库删除失败，已保留选中，可重新删除」；成功项立即从列表移除（卡片数精确减 1），撤销条单独播报「已将 1 个知识库移入回收站 / 撤销」；无 Toast |
| TC-RB-AUTH 登录凭据错误 | 错误为带边框提示块（底 #fdeceb、边 #f2b8b5、文字 #b42318，对比度 5.75:1）；**错误块内无「找回密码」链接**，恢复入口只有表单下方「忘记密码」一处；不含请求编号；密码清空 |

| 新增编号 | 名称 | 优先级 | 步骤与预期 | 本机结果 |
|---|---|---|---|---|
| TC-RB-UI-023 | 禁用态可读性 | P0 | 触发 429 后测量提交按钮：底色 #f2f4f7、文字 #667085、对比度 ≥4.5:1、`cursor:not-allowed`；导入页 `下一步` 同上；禁止出现白字压浅蓝 | 通过（4.51:1） |
| TC-RB-UI-024 | 删除后列表一致性 | P1 | 批量删除 2 项、服务端对第 2 项返回 500：列表卡片数精确减 1，成功项不因重新拉取而回填，失败项保持勾选且结果条不含成功数量 | 通过（3→2） |

##### 13.4 v2.4 增补（2026-12-25 第三轮收口）

| 新增编号 | 名称 | 优先级 | 步骤与预期 | 本机结果 |
|---|---|---|---|---|
| TC-RB-UI-025 | 模型绑定保存失败就地提示 | P0 | 拦截 `PUT /api/v1/model-bindings` 返回 500 → 把「默认助手模型」选为「暂未配置」：错误条出现在该角色下拉**正下方**（宽度与下拉对齐），`aria-describedby=fgAiBindingError` 仅指向该 select，`toastTexts=[]`，文案不含请求编号 | 通过（`05_*.png`，5.75:1） |
| TC-RB-UI-026 | 未开放能力的禁用说明 | P1 | 打开用量统计 → 清除按钮 `disabled`、`aria-describedby=fgUsageClearHint`、说明为「暂未开放，当前保留真实用量数据」（不与按钮文案重复）、点击无效；重建索引点「问答对提取」→ `.ri-param-notice` 中性色 `role=status`，不使用告警红 | 通过（`04/06_*.png`，4.51:1 / 7.21:1） |
| TC-RB-UI-027 | 动作错误条内容限宽 | P2 | 触发批量删除部分失败 → 错误条宽度 < 内容区 60%，关闭钮贴近文案；深色主题下同一条文字/背景 ≥4.5:1 | 通过（`01/02_*.png`，350px、5.75:1 / 6.52:1） |

##### 13.5 未覆盖与限制

- 模型服务绑定错误条、用量页禁用按钮、重建索引未开放说明已在 13.4（v2.4）补齐点击级截图；`submitError`（重建索引提交失败）仍仅由静态契约覆盖。
- 深色主题未全站覆盖（导入向导、资料管理等旧设计系统页面仍为浅色面板），深色用例目前只覆盖知识库列表错误条。
- 本轮仍为本机 Chromium 设备模拟，未做真机 iOS/Android 与读屏软件验证；线上为旧版本，需发布后按本节重新执行并在执行记录中区分“本机通过”与“线上通过”。

### 来源：docs/platform/delivery.md 卷三 §12 修订记录

| 版本 | 日期 | 修订内容 | 状态 |
|---|---|---|---|
| v1.0 | 2026-12-24 | 线上测试初稿 116 条，用于范围讨论 | 已被 v2.0 替代 |
| v2.0 | 2026-12-24 | 按企业级规范重构：编号/需求追踪、步骤与预期一一对应、优先级与严重度分离、环境与数据治理、准入准出、评审清单；共 103 条 | 已被 v2.1 替代 |
| v2.1 | 2026-12-24 | 新增黑盒模块“提示与反馈一致性”18 条与白盒“前端提示实现审查”3 条；新增认证用例 TC-RB-AUTH-017~019（限流 429、账号菜单/移动端退出、登录失败恢复入口）；为 TC-RB-AUTH-005/011 与全部提示类用例补充“实际结果（静态审查观察）”与缺陷编号；新增 §10 缺陷清单与改造范围；共 127 条 | 待评审 |


---



### 来源：docs/product/product.md 卷四 §7 变更记录

| 版本 | 变更 |
| --- | --- |
| v2.0 | 三态解耦（`direct` 落地）、直接对话人格、附件不再放大检索范围、关键词路改 ILIKE + trgm 索引、词长加权、引用接地清理、重排约束与 schema 对齐 |
| v2.1（2026-12-27） | ①**空选不等于全选**：会话未勾选任何知识库时按「不检索」处理，走 direct/未命中路径，不再展开为全部知识库（此前前端两处兜底导致「不选库」与「选库」同一答案）。②**模型按会话/按次选择**：`model_source=session`，用户从输入框选择，`model_bindings` 只作兜底、不是账户级绑定；`fallback_chat` 不配置——模型不可用直接返回 `MODEL_UNAVAILABLE`，禁止静默顶替。③**生成预算**：`CHAT_MAX_OUTPUT_TOKENS=2000`，推理强度五档（默认 `high`，`xhigh`/`max` 上线映射为 `high`）。④**未命中口径**：有库未命中 → 明确拒答并给出可行动下一步；无库 → 直接对话，不伪造引用。⑤**观测**：`chat_runs` 记三态与耗时、`retrieval_logs` 记检索耗时（2026-12-27 实测：`rag` 均 5.56s、`direct` 2.11s、`no_hit` 0.5s、检索 626ms）。 |

<!-- source: docs/archive/history.md -->
## 2. 颜色令牌台账（原 archive/history.md）

本文记录 `src/app/globals.css` 的颜色体系现状、本轮实际执行的归并、以及尚未完成的技术债。
所有数字均由脚本对该文件实测得出，不是估算。

### 1. 结构现状

| 项 | 数字 | 位置 |
| --- | --- | --- |
| `globals.css` 总行数 | 21,852 | — |
| 语义层 `--color-*` | 43 个（其中 34 个为纯色 hex） | 文件第 11–50 行 |
| 桥接层 `--t-*` | 416 个定义，414 个被引用（死令牌 2 个） | 第 20,991 行之后 |
| 桥接层引用次数 | `--t-bg-*` 709 次、`--t-fg-*` 982 次 | 全文件 |
| 重复定义的选择器 | 548 个（`.v34-dup-layer .fg-modal .modal-head` 达 9 次） | 全文件 |
| 组件内联引用桥接层 | 0 处 | `src/**/*.tsx`、`src/**/*.ts` |

**双主题不同构**：桥接层浅色侧是字面值（`--t-bg-f4f5f7: #f4f5f7`），深色侧是语义令牌
（`--t-bg-f4f5f7: var(--color-surface-low)`）。深色自动获得语义映射，浅色永远拿到灰。

### 2. 本轮实际改动

| 动作 | 数量 | 判据 |
| --- | --- | --- |
| 浅色桥接值改为语义令牌 | 155 处 | 与该 `--color-*` 的 CIELAB 色差 ΔE76 < 2（肉眼不可辨） |
| 浅色桥接值簇内归并 | 160 处 | 261 个色值按 ΔE76 < 2 聚成 99 簇，取簇内代表值 |
| 死令牌 | 2 个（待清理） | 有定义无引用 |
| 选中项左侧指示条 | 已删除 | 用户要求 |

归并结果：416 个桥接令牌中，155 个已直接指向语义令牌，其余 261 个视觉上只有 99 种不同颜色。

### 3. 像素回归证据（1440×900，登录后实拍）

| 页面 | 完全不同 | 差 1–2（不可辨） | 差 3–5（极微） | 差 ≥6（可辨） | 最大通道差 |
| --- | --- | --- | --- | --- | --- |
| 首页 light | 97.89% | 1.71% | 0.26% | 0.14% | 6 |
| 对话页 light | 98.01% | 1.71% | 0.13% | 0.15% | 6 |
| 模型服务页 light | 93.91% | 4.26% | 1.80% | 0.02% | 6 |
| 首页/对话/服务页 dark | 100% | 0% | 0% | 0% | 0 |

深色主题零变化（深色侧本就语义化，本轮未改）。浅色可辨差异像素占比 0.02–0.15%，低于 1.0% 阈值。

### 4. 尚未完成（技术债）

1. **548 个重复选择器**：生效顺序依赖源码位置，未做 `@layer` 显式分层。全量分层需要对 2.1 万行做区块切分，属于独立排期项。
2. **99 个局部色族**：属于单组件局部配色（表格斑马纹、代码块、图表等），不适合提升为全局语义令牌，应下沉为组件作用域令牌。
3. **2 个死令牌**：待删除。
4. **`--t-fg-*` / `--t-bd-*` 的簇归并**：本轮只按色差归并了纯色令牌，边框与文字色同理可继续收敛。

### 5. 约束与取舍

- 用户要求「桌面差异 ≤1.0%、像素级对齐原型」，同时要求「颜色体系统一」。两者在浅色侧冲突：405 个令牌的深色映射已经是粗粒度归并（如 `#c3d0e2`/`#c4d0e2`/`#c5d0e0` 都映射到 `var(--color-border-strong)`），浅色侧却是逐像素取色。
- 因此本轮采用 **ΔE < 2 的不可辨阈值**做归并，既完成语义收敛，又把可见差异控制在 0.15% 以内。
- 回退开关：归并前的文件备份在 `tmp/globals_before_merge.css`。


---

### 13. 2026-12-25 技术债清偿（第二轮）

#### 处置结果

| 债务项 | 改造前 | 改造后 | 手法 | 像素影响 |
| --- | --- | --- | --- | --- |
| 死令牌 | 24 个定义后无人引用 | 删除 24 个；保留 6 个体系预留（`surface-overlay`/`surface-pressed`/`row-hover`/`warning-strong`/`link-strong`/`rerank`） | 全仓（css+tsx）交叉核对引用后再删 | 0 |
| 顶层重复选择器 | 146 个选择器多次定义，层叠顺序靠源码位置 | 全部合并为单一定义，写在最后一次出现处，声明按原顺序拼接 | 按括号深度解析，`@media` 内部规则不参与合并 | 0 |
| 层叠顺序 | 2 万行裸规则，与 Tailwind v4 的 theme/base/components/utilities 混层 | 全部既有规则收进 `@layer legacy`，层声明在 `@import 'tailwindcss'` 之后 | 单层包裹，不切块 | 0 |
| 散落硬编码 | 529 处色值 | 消除 75 处（等值接管 41 + 语义下沉 30 + 组件令牌 4） | 见下三类 | 0 |
| 组件私有色 | `.fg-cs-page` 的 15 个 `--cs-*` 令牌已存在，但组件内仍有 4 处直写 hex | 改回 `var(--cs-*)`，深色主题下自动跟随 | 同值替换 | 0 |

#### 三类替换口径

1. **等值接管（41 处）**：hex 与某语义令牌在任一主题下的值完全相等 → 直接换成令牌，另一主题自动纠正。典型：`color: #fff` → `var(--color-text-on-accent)`。
2. **语义下沉（30 处）**：跨组件复用的同一色值分别落在多个组件里 → 新建 6 个语义令牌（浅色取原值、深色给适配值），令牌放在语义层而非组件层，因为复用方跨组件。
   - `--color-link #2456b8 / #8fb2ff`、`--color-link-strong #1a46b8 / #a8c4ff`
   - `--color-hover-border #bfc2c8 / rgba(255,255,255,.22)`
   - `--color-card-hover-border #a8c4ff / #9db9f2`
   - `--color-rerank #6537b5 / #b79bf0`
   - `--color-green-action #00b96b / #3ddc97`
3. **组件令牌（4 处）**：组件已有自己的 `--cs-*` 令牌表，直写 hex 属于绕开体系 → 改回令牌。

#### 回归证据（1440×900 实拍，对比改造前基线）

| 页面 | 最大通道差 | 可辨（≥6）像素占比 |
| --- | --- | --- |
| 首页（浅） | 0 | 0.000% |
| 会话页（浅） | 0 | 0.000% |
| 模型服务（浅 / 深） | 1 / 0 | 0.000% |
| 用量统计（浅） | 0 | 0.000% |
| 知识库（浅） | 132 | 0.042%（差异仅为卡片"3 小时前 → 4 小时前"这类相对时间文本） |
| 登录（浅 / 深 / 移动）、注册、找回 | 0 | 0.000% |

hover 态另做定点测量：`.fg-kb-card:hover` 描边浅色 `rgb(168,196,255)`、深色 `rgb(157,185,242)`，说明令牌切换生效且浅色保持原值。

#### 新增守卫（`tests/unit/theme_token_guard.test.ts`，共 14 条）

1. 已下沉色值不得再写回声明（`#a8c4ff|#2456b8|#1a46b8|#6537b5|#00b96b|#bfc2c8`）
2. 不得存在定义后无人引用的死令牌（引用范围扫全仓，预留项白名单）
3. 既有规则必须全在 `@layer legacy` 内，层声明在 Tailwind 之后，层外不得有裸规则
4. 顶层选择器不得重复定义（按括号深度解析，`@media` 内部不误判）

#### 仍存在的债务（如实登记）

- **269 个 hex 仍散落在 `:root` 的 `--t-*` 桥接层**：这些已被令牌封装（`--t-bg-eaf3ff: #eaf3ff` 这类"名字即色值"的反模式），浅色与深色各有取值，改造成本在"给每个令牌起语义名"而非"消除硬编码"，风险低、收益中，暂不动。
- **`.fg-ai-*` 是历史版本模型服务页样式**：现行页面渲染 `.fg-cs-*`，`.fg-ai-*` 大量规则无对应 DOM（定点探测 `NOT_FOUND`）。是否删除需要先确认无遗留入口，本轮只做了颜色令牌化，不删结构。
- **`.v34-dup-layer` 系列**：跨 `@media` 的重复规则，合并会改变媒体查询语义，保持原样。


### 14. 技术债清偿（第三轮：解决所有债务）

#### 14.1 处置清单

| # | 债务 | 处置 | 量化结果 |
|---|---|---|---|
| 1 | `.fg-ai-*` 历史版本死样式 | 以「类名在 `src/**/*.tsx\|ts` 零出现」为判据，**类名边界匹配**（`re.escape(name)+r"(?![-a-z0-9])"`）删除 | 183 个类中判出 98 个死类，删 262 条规则 / 270 个选择器；行数 21,492 → 19,629 |
| 2 | 重复选择器（含 `@media` 内） | 按花括号深度**递归**解析，同媒体上下文 + 同选择器合并，声明按原序拼接 | 顶层 146 组（上轮）+ `@media` 内 9 组 |
| 3 | `--t-*` 桥接层令牌膨胀 | 零风险**同值合并**：浅色值 + 深色值完全相同的令牌归为一组，选引用最多者为代表，改写其余引用后删定义 | 85 组 / 356 个令牌 / 271 个可合并；替换引用 444 处、删定义 547 行；411 → 135 |
| 4 | 死令牌（合并后无人引用） | 全仓扫 `var(-…)` 引用后删除 | 清 5 个（`--t-bd-cddcf4`、`--t-fg-33445c/-485b76/-536377/-7e8da2`）+ 2 个组件局部（`--svc-ink`、`--svc-soft`）+ 历史 24 个 |
| 5 | `APP_NAME` 与 `site_config.site_name` 双真值 | 默认值统一 `RagBase`，`.env.example` / `.env.local` 同步；实测 `document.title=RagBase` | 2 处真值收敛为 1 |
| 6 | 输入区控件规格不统一 | `.chat-tool` 与 `.composer-float .chat-tool` 统一 `height:32px; min-width:32px; padding:0 10px` | 首页 chip 32×125/32×83/32×34，会话页 32×67/32×125/32×82/32×34，圆角均 8px |

#### 14.2 一个必须记住的坑：子串匹配判死类

第一版用子串匹配判断死类，`.fg-ai-tab` 命中了 `.fg-ai-table`，一次性删掉整张模型服务页表格的列宽与内边距 → svc_light 可辨像素 9.198%、svc_dark 6.931%，两行模型数据列错位、服务商列文字挤压换行。改用**类名边界匹配**后删除量从 337 条降到 262 条（少删的 75 条正是被误伤的活动规则）。

配套保守规则：若死类规则体里含 `--xxx:` 定义（而非 `var()` 引用），保留不删，避免变量被活元素继承时丢失。

#### 14.3 不做的事（实测否决）

浅色 `--t-*` 字面值归并到语义令牌：逐令牌比对后浅色字面值与深色映射语义令牌的浅色值 ΔE 普遍 ≥12，两主题都为纯色、可直接比对的令牌只有 49 个。走这条路会明显改变浅色观感，属于**设计色板决策**而不是技术债，不在代码层单方面改。

#### 14.4 守卫与断言的同步修正

债务清完立刻暴露三类「守卫守着已删代码」的问题，一并修正：

| 断言 | 原问题 | 修正 |
|---|---|---|
| 选中态品牌令牌 | 断言 `.fg-ai-navlist .fg-ai-svcrow.is-active`、`.fg-ai-navitem.active` 存在，而这两条规则已随死类删除 | 移除这两条（类名在源码零出现，守它等于守死代码） |
| 死令牌 | 报 `--svc-ink`/`--svc-soft`/`--color-accent-muted` | 前两个删定义；`--color-accent-muted` 作为体系预留进白名单 |
| 反馈契约「无硬编码浅色值」 | `css.split('\n').slice(141)` 按行号切片跳过令牌区，规则重排后 `#b42318` 落进切片区 | 改为 `css.replace(/:root[^{}]*\{[^{}]*\}/g,'')` 剥离令牌块后再查，彻底去掉行号依赖 |

同时修掉两处安全扫描误报：公开环境变量守卫从「文件含 `NEXT_PUBLIC_` 即失败」改为**按键白名单**（只放行 `NEXT_PUBLIC_CHAT_SLOW_HINT_MS`、`NEXT_PUBLIC_SHOW_VERSION` 两个非敏感键）；密钥轮换测试的夹具值改为 `placeholder-key-0001`（命中 `isApprovedPlaceholder` 豁免，不再被当成高置信凭据）。

#### 14.5 验证

| 项 | 结果 |
|---|---|
| `npm run build` | ✓ Compiled successfully（105s） |
| 全量单元测试 | 59 文件 / 363 测试全绿 |
| e2e | brand_and_copy 6/6、chat_ui_states 2/2、auth 8/8 |
| 像素回归（11 张） | svc/usage/认证 5 张 0 差异；home 0.015%、chat 0.126%（chip 28/34→32 的整体上移，裁剪确认为预期变更）；kb 0.027%（卡片相对时间戳） |

集成测试（`tests/integration/**`）需要 `TEST_DATABASE_URL`，本地未设时按设计抛错、由 CI 提供该环境变量执行；本轮未改动后端，属环境前提而非代码债务。


### 15. 收尾：格式规范化与桥接层棘轮

#### 15.1 格式回归项目规范

上一轮的死类清理与令牌合并由脚本重写规则体，产生 9 处 `{` 后紧跟内容的块与不统一的声明缩进。项目自带 Prettier 3.10.3 与 `.prettierrc.json`，`globals.css` 却不在 `.prettierignore` 内——按仓库自有规范执行格式化：

| 项 | 格式化前 | 格式化后 |
|---|---|---|
| 行数 | 19,053 | 19,263（缩进换行增加） |
| `\{` 后紧跟内容 | 9 处 | 0 |
| `prettier --check` | warn | All matched files use Prettier code style |
| 花括号平衡 | 3181 / 3181 | 3181 / 3181 |

像素复核：svc 浅/深、usage、认证五张 **0 差异**，home 0.015%、chat 0.126%、kb 0.033% 与格式化前同值——纯空白变更，零渲染影响。

#### 15.2 桥接层 135 → 132

对剩余 135 个 `--t-*` 逐个取「浅色字面值」与「深色侧映射到的语义令牌的浅色值」做色差：

| 色差区间 | 数量 | 处理 |
|---|---|---|
| ΔE = 0（浅深两侧同指一个语义令牌，纯别名） | 3 | **改写引用后删除令牌**（`--t-bg-edf2fa`→`--color-bg`、`--t-bg-f4f8ff`→`--color-surface-low`、`--t-fg-152136`→`--color-text`，替换引用 11 处） |
| ΔE < 3 | 0（已含在上行） | — |
| ΔE 3~10 | 27 | 保留，需设计确认 |
| ΔE ≥ 10 | 62 | 保留，机械并入会明显改浅色观感 |
| 不可比（渐变 / color-mix / 别名链） | 43 | 保留 |

结论得到二次验证：**桥接层不可能靠"改值"清零**，剩下的 132 个要么是历史色板与语义色板的真实差异（62 个 ΔE≥10），要么是无法逐通道比较的复合值（43 个）。

#### 15.3 棘轮守卫

新增第 15 条守卫：`--t-*` 唯一名数 **≤ 132**，只减不增。新样式一律直接写语义令牌，存量按组件迁移逐步减少。这样桥接层不会在后续迭代中反弹，也不会为了追求"清零"而偷偷改设计色板。

#### 15.4 一个会伪造成"样式崩坏"的环境坑

本轮中间出现过一次假警报：格式化后截图显示 svc_dark 99.994%、svc_light 37.439% 的可辨差异，看着像 CSS 被改废。实际原因是本地 PostgreSQL 与 Redis 都已停止，`next start` 在依赖不可用时启动，登录接口返回 503，截图脚本登不进去，全部落在登录页上。

两个要点记入运维口径：

1. 截图类回归必须先断言登录成功（或断言页面标题/关键元素），不能只看像素数字。
2. 依赖恢复后**必须重启 Next 进程**——连接池在启动时已缓存失败状态，进程内不会自愈，重启后登录立即 200。


### 16. 桥接层清零（--t-* 归零）

用户确认接受浅色主题的一次可见颜色调整后，执行方案 A：把 `--t-*` 的引用全部改写为语义令牌，删除整个桥接层。

#### 16.1 映射规则

| 规则 | 数量 | 说明 |
|---|---|---|
| 深色侧已是 `var(--color-x)` → 映射到 `--color-x` | 120 | 深色侧本来就是语义引用，代表新体系的选择 |
| 深色侧是 `var(--fg-*)` 且浅色侧已是 `var(--color-*)` → 取浅色侧 | 3 | 优先保住浅色视觉 |
| 深色侧是 `var(--fg-blue/-hover/-50)` → 映射到同族 `--fg-*` | 8 | `--fg-*` 本身就是双主题品牌色板，改写后两侧同源、零视觉变化 |
| 浅色淡紫底 `#f0ecff` / 深色 `rgba(139,122,255,.14)` | 1 | 6 处引用全部是 rerank 模型标记，新增 `--color-rerank-container`（浅 `color-mix(--color-rerank 12%, #fff)`、深 18%）保住"重排=紫色"的语义 |

#### 16.2 执行结果

| 项 | 前 | 后 |
|---|---|---|
| `--t-*` 定义 | 132 个（264 条） | **0** |
| `var(--t-*)` 引用 | 1,191 处 | **0** |
| `globals.css` 行数 | 19,263 | **18,995** |
| 新增语义令牌 | — | `--color-rerank-container` |
| 清理死令牌 | — | `--color-surface-sidebar`、`--color-avatar-fallback`（唯一引用随桥接层消失） |

#### 16.3 视觉影响（用户已确认接受）

| 页面 | 可辨像素 | 差异性质 |
|---|---|---|
| 模型服务 深色 | **0.00%** | 完全一致 |
| 认证五张 | **0.00%** | 完全一致（认证页本就不用桥接层） |
| 知识库 浅色 | 0.57% | 卡片/背景浅灰阶微调 |
| 首页 浅色 | 1.02% | 输入区与外框浅灰阶微调 |
| 会话 浅色 | 1.38% | 同上 + 气泡底微调 |
| 模型服务 浅色 | 2.05% | 表格头/行底、面板底浅灰阶微调 |
| 用量统计 浅色 | 3.13% | 统计卡分隔与表头底色微调 |

深色主题零变化，是因为深色侧本来就是语义令牌引用；浅色变化全部集中在 `#edf2fa`/`#f6f8fb` 这类偏冷浅灰调到语义值（`#eef1f5` 等中性浅灰），属于统一色板的预期结果。

#### 16.4 守卫升级

| 守卫 | 变化 |
|---|---|
| 桥接层棘轮 | `--t-*` 数量 ≤132 → **定义必须为空 + 不得出现 `var(--t-`**（出现即回退） |
| 深色覆盖契约 | 原断言"每个 `--t-*` 在深色块有同名覆盖"（因归零而失效）→ 改为**每个 `--color-*` 在深色块必须有同名覆盖**，这才是真正需要守护的契约 |

### 17. 彩色文字令牌：让"文字色"只剩一套真值（2026-12-25）

#### 17.1 起点：中性阶达标，彩色语义没进体系

| 事实 | 数值 |
|---|---|
| `color:` 直写色值 | **85 处 / 48 个不同色值** |
| 深色主题对彩色文字的覆盖 | 逐条手工补，非体系化（`.chat-send.ready` 等个别位有，`chip`/`标记` 没有） |
| 实机实测（深色 `/ai-services`） | chat chip `rgb(47,91,196)` on `rgb(15,17,23)` = **3.07:1**；embedding 标记 = **3.93:1**（均 < AA 4.5） |
| 对照 | `.fg-ai-vchip.ok` 因有深色覆盖 = 7.34:1，证明差异来自"补没补"，不是设计意图 |
| 隐藏的第二层 | `--fg-gray-400/500/600/700/900` 影子灰阶（文字位 116 处）+ `--fg-blue`（61 处）+ `.fg-kb-detail` 局部 accent 覆盖（5 行）——看着"用了令牌"，但不在主题契约内 |

#### 17.2 令牌设计：5 个语义族，标准档 + 强调档

| 语义 | 浅色标准 | 浅色强调 | 深色标准 | 深色强调 |
|---|---|---|---|---|
| info | `#2f65d9` (5.27) | `#1c4fc2` (7.13) | `#8fb2ff` (7.24) | `#a8c4ff` (8.71) |
| success | `#0f6b45` (6.54) | `#0a5636` (8.76) | `#4cc38a` (6.88) | `#6ed3a1` (8.34) |
| warning | `#825400` (6.53) | — | `#f5c451` (9.36) | — |
| danger | `#b42318` (6.57) | `#a01d13` (7.84) | `#ff9d99` (7.65) | `#ffc0bc` (9.81) |
| purple | `#6338b6` (7.58) | `#4f2b96` (9.91) | `#b79bf0` (6.50) | `#d0bdf7` (8.93) |

括号内为对 `--color-surface` 的 WCAG 比值。**warning 只保留一档**：警告文字已达 6.5:1，再深一档没有真实语义位，与 Ant Design `colorWarningText` 单档一致；强行凑数会造出零引用死令牌（第一轮就踩过）。

中性阶同步抬升到全底色达标：

| 令牌 | 原值 | 新值 | 白底/深底 |
|---|---|---|---|
| `--color-text-subtle` | `#7a879a` / `#858c9a` | `#6b7789` / `#8b93a3` | 3.65 → **4.54**；4.51 → **4.94** |
| `--color-text-muted` | `#65748a` | `#5d6b82` | 4.75 → **5.44**（浅灰底 #f7f7f8 上由 4.44 → 5.0） |

#### 17.3 归并清单

| 动作 | 数量 | 说明 |
|---|---|---|
| 硬编码 `color:` → `var(--color-text-*)` | **85 → 0** | 48 个色值收敛到 10 个令牌 + 5 个中性阶 |
| 影子灰阶文字位归并 | **116 处** | `--fg-gray-900→--color-text`、`700/600→-variant`、`500→-muted`、`400→-subtle` |
| `--fg-blue` 文字位归并 | **61 处** | → `--color-text-info`（品牌蓝 `#3370ff` 白底仅 4.28） |
| 删除死灰阶 | 4 个令牌 / 8 条定义 | `--fg-gray-500/600/700/900` 归并后零引用 |
| 删除零引用背景令牌 | 1 个 | `--color-warning-strong` |
| 品牌强调位下沉 | `#2b5fd9 → #1c4fc2` | 选中态浅蓝底（`--color-accent-container`）上由 4.22 → 6.03 |
| 品牌色漂移源清除 | 1 处 5 行 | `.fg-kb-detail` 局部覆盖 `--color-accent: #3370ff` 等，导致知识库页按钮白字仅 4.28 |
| 深色品牌位覆盖 | `#2b5fd9 → #8fb2ff` | 原深色块直接漏写浅色值 |
| 新增 `--color-accent-solid` | `#2f65d9`（双主题） | 可点主按钮专用底色，保证白字 ≥4.5（深色原用 `#5b8cff` 白字仅 3.16） |
| 客服页局部色板接线 | 5 个文字位 + 8 处引用 | `--cs-text/-muted/-blue/-danger/-green-text` 全部指向全局语义令牌，`--cs-green-dark` 拆出文字位 |

#### 17.4 前后对比度（实机 `getComputedStyle`）

| 元素 | 主题 | 前 | 后 |
|---|---|---|---|
| 对话类型 chip | 深色 | 3.07 | **9.10** |
| embedding 标记 | 深色 | 3.93 | **10.40** |
| `.fg-ai-vchip.ok` | 浅色 | 3.02 | **5.20** |
| 选中态导航文字（浅蓝底） | 浅色 | 4.22 | **6.03** |
| 知识库「新建」按钮白字 | 深色 | 3.16 | **5.27** |
| 知识库卡片次要文字 | 浅色 | 3.76 | **5.44** |
| 侧栏「排序」标签 | 浅色 | 2.22 | **4.54** |

#### 17.5 两道守卫

| 守卫 | 位置 | 拦住什么 |
|---|---|---|
| `color:` 不得写色值（单元） | `tests/unit/theme_token_guard.test.ts` | 85 处硬编码回潮；同时校验 10 个令牌双主题齐全、逐令牌算 WCAG 比值、`--cs-*` 文字位必须指向全局令牌、死令牌（含 `--color-warning-strong` 不得复活） |
| 真实页面对比度门禁（e2e） | `tests/e2e/text_contrast.spec.ts` | 单元守卫看不到的东西：半透明底自底向上合成后的真实背景、局部色板与覆盖规则的最终计算色。浅/深 × 首页/模型服务/用量/知识库，逐文本节点断言正文 ≥4.5、大字 ≥3，禁用态按 WCAG 1.4.3 豁免 |

门禁首跑（改前）：**75 处不达标**；改后：**0 处**（light 4 页 + dark 4 页）。

#### 17.6 回归与视觉影响

| 项目 | 结果 |
|---|---|
| 单元全量 | 59 文件 / **371 测试全绿**（基线 364 + 新增 7 条） |
| e2e 全量 | **19 passed**（auth 8 / brand 6 / chat_ui 2 / contrast 2 / full_flow 1） |
| 像素差异（1440×900） | 首页 0.75%、模型服务浅 1.71%、模型服务深 1.50%、知识库 2.22%、用量 2.15% |

差异全部来自文字/按钮颜色加深（布局零位移）。深色主题也从 0.09% 升到 1.50%，是因为这次真正把深色覆盖补全了——此前深色的"零差异"恰恰是因为彩色文字根本没跟主题走。

### 18. 外壳缝隙：32px 灰带是怎么来的（2026-12-25）

#### 18.1 现象

1440 / 1920 下，侧栏与内容区之间有一条竖直灰带；移动端 390 无此现象。

#### 18.2 根因（几何实测，不是猜测）

```
1440 home: sidebar.right=260  main.x=292  → 左侧缝 32px
1440 kb:   sidebar.right=260  main.x=260  → 左侧缝 0
```

`.main.chat-main { margin-left: 32px; background: var(--color-bg); background: var(--color-surface); }`

三个问题叠在一起：

1. **32px 左边距**把内容区推开，`.app` 只是 `display:flex` 没有铺底色，缝里透出 `body` 的 `--color-bg`（浅色 `#eef1f5` 灰）。
2. 同一块里 `background` 写了两次（`--color-bg` 被 `--color-surface` 覆盖），是典型的层叠残留。
3. 只有 chat 面（首页/会话页）命中了这条规则，知识库/服务/用量页没有——**同一外壳两种几何**，这才是"左右不一致"的真正原因。

#### 18.3 修复

| 位置 | 动作 |
|---|---|
| `.main.chat-main` | 删除 `margin-left: 32px`，清理重复的 `background`，只留 `var(--color-surface)`；分隔交给 `.sidebar` 的 1px 右边框 |
| `@media (max-width: 980px)` | 删除重复出现的第二个 `.main,.main.chat-main{ margin-left:64px }` 块（移动端 64px rail 让位，保留一处即可） |
| `--cs-bg`（客服页二级色阶） | `#f5f5f6` / `#0f1117` 两套值统一改为 `var(--color-bg)`，消除服务页容器 9px 内边距处的两种灰 |
| `--cs-text-2` | `#4e5158` → `var(--color-text-variant)` |

#### 18.4 验证（真实浏览器几何）

| 视口 | 首页 | 知识库 | 模型服务 | 用量 |
|---|---|---|---|---|
| 1440 | 左缝 0 / 右缝 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| 1920 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| 390（rail 64px） | 0 / 0 | 0 / 0 | — | — |

#### 18.5 守卫

| 守卫 | 拦住什么 |
|---|---|
| `theme_token_guard.test.ts`「内容区不得通过外边距露出外壳底色」 | 顶层 `.main` / `.main.chat-main` 出现任何 `margin`、`.app` 出现 `gap`；用 `outsideMedia()` 剥离 `@media` 块，移动端 64px rail 让位不误伤 |
| `tests/e2e/layout_seams.spec.ts` | 1440/1920 × 4 页实测 `main.x - sidebar.right` 与 `vw - main.right`，任一不为 0 即失败 |

回归：单元 59 文件 / **372 测试全绿**；e2e **21 passed**（auth 8 / brand 6 / chat_ui 2 / contrast 2 / seams 2 / full_flow 1）。

<!-- source: docs/archive/history.md -->
## 3. 移动端信息架构取证（原 archive/history.md）

### 1. 取证方法与口径

| 项 | 设定 |
|---|---|
| 环境 | 云主机 Chromium（Playwright 1.5x / chromium-1260），非真机 |
| 设备模拟 | `devices['iPhone 13']`：视口 390×844，DPR 2，`isMobile`、`hasTouch` 开启，`zh-CN` |
| 网络 | 忽略 TLS 代理证书错误（`ignoreHTTPSErrors: true`），否则本机代理链会导致全部站点 `ERR_CERT_AUTHORITY_INVALID` |
| 截图 | 首屏视口截图，未登录状态，未做任何 DOM 注入或样式覆盖 |
| 测量 | 页面内 `getComputedStyle` + `getBoundingClientRect`，只读；统计 `position: fixed/sticky` 且 `height ≥ 0.6×视口`、`left ≤ 8px`、`width 32–140px` 的元素作为"左侧常驻栏"候选 |
| RagBase 侧 | 生产站登录后首页截图（`output/mobile_audit_20261226/mobile_home_390x844.png`），用同一 390×844@2x 口径做像素量测 |

说明：以上为 Web 端移动视口（手机浏览器）实测。原生 App 的布局可能与 Web 不同，本文不把 Web 结论外推到 App。

### 2. 结论

**不是都这样。** 实测 6 家国内同类产品，**没有任何一家在 390px 视口下保留常驻左侧图标栏**：导航默认整体移出屏幕（宽度 0），需要时以浮层 + 全屏遮罩覆盖内容。

RagBase 生产站当前形态：63px 图标栏**真实占据布局宽度**，且首页输入卡垂直居中（距视口底 274.5px）。这两点是本次取证中最明确的形态差异。

### 3. 实测数据

| 产品 | 入口 URL | 左侧常驻栏 | 编辑区宽度 | 输入区距视口底 | 导航展开形态 |
|---|---|---|---|---|---|
| **RagBase 生产** | ragbase.odopen.top | **63px（常驻占位）** | 304px / 77.9% | **274.5px（居中）** | 已有 `mobile-expanded` 覆盖抽屉 |
| 豆包 | doubao.com/chat | 无（0） | 81.5% | 76px | `nav` 280px → 关闭 `translateX(-308px)`；展开 `left=0 / 220px / z-index:40` + 全屏遮罩 `z-index:39` |
| Kimi | kimi.com | 无（0） | 85.1% | 居中（440px） | `aside` 240px → 关闭 `translateX(-240px)`；展开 `left=0 / 240px / z-index:30` + 全屏遮罩 |
| 千问 | qianwen.com | 无（0） | 79.0% | 75px | 容器 256px 固定于 `x=-256`（屏外）；展开浮层 300px / `z-index:1000` |
| 腾讯元宝 | yuanbao.tencent.com/chat | 无（0） | 80.0% | 101px | 顶栏 + 抽屉 |
| 智谱清言 | chatglm.cn | 无（0） | 61.5%（底部行，含语音键） | 21px | 顶部横排 Tab（清言 / 最近 / 推荐） |
| 秘塔 AI 搜索 | metaso.cn | 无（0） | 81.5% | 499px（搜索式首屏） | 底部 Tab（首页 / 专题） |

补充：智谱清言把"最近"做成**顶部横排 Tab**，而不是左侧栏；豆包、Kimi、千问三家都把历史会话收进左上角触发的离屏抽屉。

### 4. 口径更正（重要）

上一轮我表述为"RagBase 内容区被压到 296px、明显窄于行业"，这个说法**不严谨**，现更正：

- 296px 是 360px 视口减 64px 的算术结果；在 390px 视口上，内容区为 327px（83.8%）。
- 竞品输入框宽度占视口 79%–85%，其两侧留白同样消耗 15%–21%。
- 因此**只比"宽度比例"，RagBase（77.9%）与竞品（79%–85%）差距很小，不能作为主要论据**。

真正站得住的结构差异只有两条：

1. **竞品默认把导航宽度让给内容（导航宽 0），RagBase 永久让出 63px**——这是"是否常驻占位"的差异，不是"留白多少"的差异。
2. **竞品 5 家中 4 家首页输入贴底（21–101px），RagBase 首页输入距底 274.5px**——Kimi 首页居中属唯一例外。

附带发现一处可修的界面缺陷：RagBase 输入卡左距侧栏 16.5px、右距视口 6.5px，左右不对称 10px，与 `.home-wrap .chat-input-card { left: 4px }` 相关，不是设计意图。

### 5. 未能取证项（如实记录）

| 目标 | 结果 | 原因 |
|---|---|---|
| DeepSeek | 仅取到登录页 | `chat.deepseek.com` → `/sign_in`，无账号无法进入对话页 |
| MaxKB 移动模式 | 未取到 | 官方演示 `ui/chat/3?mode=mobile` → 跳转 `/admin/login`；备用域名 `maxkb-fit2cloud.com` 无法解析 |
| Dify | 未取到 | `cloud.dify.ai` 返回 `upstream connect error ... connection timeout` |
| FastGPT | 仅取到官网 | `tryfastgpt.ai` → `fastgpt.io` 营销页；`demo.fastgpt.cn`、`sandbox.dify.ai` 无法解析 |
| 腾讯 ima | 仅取到下载页 | `ima.qq.com/chat` → `/download` |
| 扣子/Coze | 仅取到介绍页 | 已更名 TRAE 轻量版，无免登录对话页 |

结论影响：知识库/RAG 类产品的**移动端对话页普遍有登录墙**，本次无法用免登录截图证明其内部对话页形态。因此第 3 节的强证据来自 6 家可公开访问的产品首页；对 MaxKB / Dify / FastGPT，只能依据其官方文档（MaxKB 官方 PDF 的 `mode=mobile` 嵌入参数、官方更新说明的移动端问答优化）说明"存在移动端专用形态"，不据此断言其导航结构。

### 6. 证据文件

| 文件 | 内容 |
|---|---|
| `output/mobile_evidence_20261226/cn_mobile_side_by_side.png` | 6 栏同宽并排：RagBase 现状 + 豆包 + Kimi + 千问 + 元宝 + 智谱清言，标注实测值 |
| `output/mobile_evidence_20261226/cn_mobile_drawer_behavior.png` | 豆包 / Kimi / 千问 点击左上角后的抽屉展开态与 z-index、位移实测 |
| `output/mobile_evidence_20261226/metrics/*.png` | 豆包 / Kimi / 千问 干净的首页原图（390×844@2x） |
| `output/mobile_evidence_20261226/probe/*.png` | 元宝 / 智谱清言 / 秘塔 / 元宝等探测原图 |
| `output/mobile_evidence_20261226/drawer/*.png` | 三张抽屉展开态原图 |
| `output/mobile_evidence_20261226/cn_mobile_evidence_report.json` | 第一轮采集原始结果（含几何指标） |
| `output/mobile_evidence_20261226/probe/probe_report.json`、`probe3/probe_report.json` | 第二、三轮探测原始结果 |
| `output/mobile_evidence_20261226/drawer/drawer_report.json` | 抽屉前后位移与 z-index 原始测量 |
| `tmp/cn_mobile_evidence.mjs`、`tmp/cn_mobile_probe2.mjs`、`tmp/cn_mobile_probe3.mjs`、`tmp/cn_mobile_metrics.mjs`、`tmp/cn_mobile_drawer.mjs` | 可复跑的一次性采集脚本 |
| `tmp/cn_mobile_contact_sheet.py` | 证据图合成脚本 |

复跑方式：

```bash
cd /home/user/Doubao/chats/38461353245764866
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright node tmp/cn_mobile_metrics.mjs
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright node tmp/cn_mobile_drawer.mjs
```

### 7. 对改造的含义

若目标是向行业主流形态靠拢，需要改的是**导航占位方式**，而不是把输入框"做宽一点"：

1. 移动端默认让导航宽度归零，改为左上角触发 + 覆盖抽屉 + 遮罩（RagBase 已有 `mobile-expanded` 逻辑，缺的是"默认态不占布局宽度"）。
2. 首页输入区改为贴底，并与底部安全区（`env(safe-area-inset-bottom)`）对齐。
3. 修正输入卡 `left: 4px` 造成的左右不对称。
4. 历史会话入口收敛到抽屉内；若保持四个一级模块，则用底部 Tab 承载，而不是左侧窄栏。

以上为界面形态层面的结论，未涉及真实会话、知识库检索、模型绑定等业务闭环。

### 8. 折叠/收起按钮到底放哪（2026-12-26 补充实测）

针对"侧边栏内不放折叠按钮、统一放顶部"的主张，在桌面 1440×900 与手机 390×844 两档逐一实拍，判定依据为按钮 aria-label / title 文本 + 截图像素位置 + 侧栏实际宽度。

#### 8.1 桌面端：不统一，且多数派在侧栏内

| 产品 | 侧栏宽 | 折叠键位置 | 实测坐标 | 是否在侧栏内 |
|---|---|---|---|---|
| 豆包 | 约 300px | 内容区顶栏最左端 | x≈296、y≈24（32×32） | 否（在内容区） |
| Kimi | 240px | 侧栏内右上角，紧邻 K 标 | x=206、y=9 | 是 |
| 千问 | 280px | 侧栏内右上角 | x≈236、y≈32（36×36） | 是 |
| 元宝 | 254px | 侧栏内右上角，紧邻品牌 | x≈200、y≈40 | 是 |

结论：4 家中 3 家把折叠键放在侧栏内部右上角，只有豆包放在内容区顶栏。**"都放顶部"不成立**。

#### 8.2 手机端：3 家中 2 家在抽屉内保留收起键

| 产品 | 打开抽屉的触发键 | 抽屉内是否另有收起键 |
|---|---|---|
| 豆包 | 顶栏左上角（390 宽下 x=16、y=8，32×32） | 无，只有品牌名；靠点遮罩关闭 |
| Kimi | 顶栏左上角 | 有，抽屉内右上角"◧" |
| 千问 | 顶栏左上角 | 有，抽屉内右上角"◧"（此前记录有误，本轮更正） |

结论：**打开**抽屉的入口统一在顶栏左上角；**收起**入口在抽屉内保留与否各家不一，豆包是唯一"抽屉内不放收起键"的一家。

#### 8.3 RagBase 现状与判断

生产代码 `src/components/shell/app_shell.tsx` 第 283–299 行，`.sidebar-collapse` 按钮位于 `.sidebar-top` 内，即桌面端现状与 Kimi / 千问 / 元宝 一致（侧栏内右上角），与豆包相反。

按"侧边栏不放折叠按钮"的主张执行时：

- 手机端可执行且成立。抽屉是模态层，已有遮罩点击、ESC、点导航自动收起三个出口，抽屉内收起键属第四个冗余出口；豆包即此形态。
- 桌面端属少数派选择。桌面侧栏常驻且非模态，没有遮罩可点，折叠键若移出侧栏，需新增一条顶栏承载，会占用内容区纵向空间；豆包能这么做是因为它桌面本来就有顶栏。

证据图：`output/mobile_evidence_20261226/collapse_probe_position.png`（上排 4 家桌面、下排 4 家手机抽屉，含 RagBase 改后态）。
原始脚本：`tmp/collapse_probe.mjs`（第一轮）、`tmp/collapse_probe2.mjs`（Kimi 桌面补拍，需 networkidle + 9s 等待）、`tmp/collapse_position_sheet.py`（拼图）。

<!-- source: docs/archive/history.md -->
## 4. 线上测试执行报告（原 archive/history.md）

- 执行日期：2026-12-24（Asia/Shanghai）
- 被测环境：`https://ragbase.odopen.top`（生产，commit `b927b43`，release `20261224T113649Z`）
- 用例基线：`docs/platform/delivery.md`（v2.1，127 条：黑盒 105 / 白盒 22）
- 执行凭据：用户提供的两个自有测试账号，仅在运行时通过环境变量注入；密码未写入本报告、CSV、脚本或日志。截图中的账号邮箱为用户自有测试账号，按用户要求原样交付。
- 事后口径变更（2026-12-27）：`/knowledge-items` 三页已整簇删除（ADR-0054），本报告涉及该页的记录仅作为当时的历史结果保留。
- 约束声明：**未执行任何 commit / push / 部署 / 线上配置修改 / 业务数据创建或删除**。本轮仅建立过登录会话并已退出；唯一额外副作用是 1 次针对不存在的随机邮箱的重置验证码请求（消耗 IP 每小时发送配额 1 次，无邮件发出）与同一随机邮箱 5 次失败登录计数（15 分钟自动过期，不涉及账号 A/B）。本机协议页滚动修复与 Logo 修复仍处于未提交、未部署状态。

### 1. 结论摘要

| 指标 | 结果 |
| --- | --- |
| 用例总数 | 127（黑盒 105 / 白盒 22） |
| 本轮给出结论 | 48（黑盒 26 / 白盒 22，其中白盒 1 条 BLOCKED） |
| PASS | 27（黑盒 11 / 白盒 16） |
| FAIL | 20（黑盒 15 / 白盒 5） |
| BLOCKED | 1（白盒运维 SSH 只读核验未授权） |
| NOT_RUN | 79（其余业务模块与未触发场景） |
| 线上截图 | 45 张留存于 `output/online_test_20261224/`，本报告附录列出索引，回复中精选关键 31 张交付 |
| 缺陷登记 | 16 条（沿用 `DEF-RB-UI-001~012`，新增 `DEF-RB-REL-001/002`、`DEF-RB-API-001/002`） |

**核心判断：**

1. **用户反馈的三个线上问题均被真实复现并定位**：协议页移动端 `scrollY` 恒为 0（`body{overflow-y:hidden}`，线上未含本机修复）；Logo/Favicon/默认资源与站点名未整体更新；登录失败、退出登录、Toast 等提示体系与“企业一致”仍有明确差距。
2. **认证安全底座扎实**：Cookie 属性（`HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`）、登出与退出全部设备撤销、密码/验证码/重置票据哈希存储、登录失败限流（第 6 次 429）、跨源写请求拒绝（403）、严格请求体校验、管理员“角色 + 邮箱白名单”双校验、用户归属谓词、模型 Key AES-256-GCM 加密、SSRF/上传/SVG 消毒均通过静态审查或线上验证。
3. **主要风险集中在提示与反馈体系（产品一致性）以及两处未部署的品牌/协议修复**：Toast 缺警告级、错误样式未适配深色主题、登录字段校验位置与注册页不一致、退出提示刷新重复、`request_id` 前端不展示、429 呈灰色 info 且无倒计时/不禁用。
4. **本轮未授权事项**：SSH 只读核验（`TC-RB-WB-OPS-001` BLOCKED）；本机修复的 commit/push/部署；禅道实例接入（仍仅交付可导入 CSV/报告）。

### 2. 测试范围与方法

- **黑盒**：用真实账号 A（`role=admin`）与账号 B（`role=user`）+ Playwright Chromium（1440×900 桌面、360×648 触屏），对公开/auth 页面、协议页、工作台 10 个路由、提示/错误通道、凭据错误、退出登录、移动端触达、权限隔离、限流、未授权 API、跨源请求进行实测。故障类场景通过 Playwright `route` 拦截只读接口注入 503（不改线上数据），深色主题通过页面内 `documentElement.dataset.theme='dark'` 与 DOM 探针验证（不改用户设置）。
- **白盒**：源码静态审查（认证、请求校验、CSRF、错误封装、归属谓词、事务幂等、AI 提示与检索、模型密钥加密、上传/URL 安全、站点配置与 SVG 消毒、前端 Toast/主题/文案普查）+ 对生产 API 的无害探针（未登录/普通账号权限、Cookie 属性、请求体注入、跨源拒绝）。
- **状态口径**：按核心断言判定 `PASS/FAIL`；若个别次要步骤未执行，在“实际结果”中明确标注。未触发的剩余场景记 `NOT_RUN`。

### 3. 黑盒执行结果

#### 3.1 认证、权限与安全（15 条）

| 用例 | 结果 | 关键实测证据 | 缺陷 |
| --- | --- | --- | --- |
| AUTH-001 | PASS | 未登录 `/` → 307 `/login`；`/knowledge-bases` → 307 `/login?next=%2Fknowledge-bases` | — |
| AUTH-002 | PASS | 注册页非法邮箱/短密码：字段下方内联提示、`aria-invalid=true`、`aria-describedby` 指向错误、`role=alert`、输入保留、不发验证码请求 | — |
| AUTH-005 | PASS | 随机邮箱 401 `AUTH_INVALID_CREDENTIALS`，“邮箱或密码不正确”位于表单顶部（y=227 在邮箱 y=260 上方），无底色内联，密码清空/邮箱保留/焦点回密码框，字段未误标红 | — |
| AUTH-006 | PASS | 登录 200，`role=admin`，落地 `/`；`/auth/me` 不含密码；localStorage/sessionStorage 为空；刷新后仍为已登录；Cookie 属性完整 | — |
| AUTH-009 | PASS | 未注册邮箱重置请求 204（无枚举差异）；无 `reset_ticket` 提交 → 400 `RESET_TICKET_INVALID` | — |
| AUTH-011 | FAIL | 退出项位置/样式/无二次确认通过，logout 204；但 `/login?logout=1` 刷新后“已退出登录”重复出现 | DEF-RB-UI-008 |
| AUTH-012 | PASS | POST `/auth/logout-all` 204；两个独立会话均被撤销（`/auth/me` 均 401） | — |
| AUTH-013 | FAIL | 360×648：`/privacy`、`/terms` 6 次上滑后 `scrollY` 仍 0，maxScroll 5590/4930，`body overflow-y=hidden`，末节与页脚不可达 | DEF-RB-REL-001 |
| AUTH-015 | FAIL | 线上 `default_logo.svg`（SHA 前缀 `1572a132…`）与本机新版 `f83cabe1…` 不一致；工作台仍旧方形图标；`site_name`/title 仍“个人知识库” | DEF-RB-REL-002 |
| AUTH-017 | FAIL | 随机邮箱连错 6 次返回 `[401×5, 429]`；429 界面为灰色 info 图标“尝试过于频繁，请在 897 秒后重试”，按钮不禁用，秒数不递减、无倒计时 | DEF-RB-UI-007 |
| AUTH-018 | FAIL | 移动端需 3 步触达退出；菜单无“退出全部设备”；弹层贴底（top=369/bottom=648） | DEF-RB-UI-009/010 |
| ADMIN-001 | PASS | 账号 B 菜单无“站点配置”，访问页面显示“无权限访问”；B 同源 PATCH 管理员接口 → 403 `FORBIDDEN`；未登录 → 401 | — |
| SEC-001 | PASS | 未登录 `/api/v1/auth/me` 与管理员 PATCH 均为 401，`{error:{code,message,request_id}}` 完整，`x-request-id` 与 body 一致，无堆栈/SQL | — |
| SEC-002 | PASS | 恶意 Origin 登录 403、B 已登录恶意 Origin 创建会话 403 且无数据副作用；同源错误体正常进入参数校验；47/47 写路由有 Origin 校验 | — |
| SEC-005 | PASS | HTTP→301 HTTPS；HSTS/nosniff/Referrer-Policy 存在；未配置 CSP/X-Frame-Options（已登记）；Cookie 安全属性完整，JS 不可读、URL/本地存储无令牌 | — |

#### 3.2 提示、错误态与深色主题（11 条）

| 用例 | 结果 | 关键实测证据 | 缺陷 |
| --- | --- | --- | --- |
| UI-001 | NOT_RUN | 仅部分载体场景被 UI-002~009 覆盖；完整六类载体矩阵未逐项执行 | — |
| UI-002 | FAIL | Toast 仅 `success/error/info`；无 warning tone/警告三角；`--color-warning*` 定义 0 引用 | DEF-RB-UI-001 |
| UI-003 | FAIL | 警告场景代码走 info/裸文本；资料页“导入”在无知识库时仅 `disabled + title`，无就地说明 | DEF-RB-UI-001/011 |
| UI-004 | FAIL | 容器统一 `role=status aria-live=polite`（错误也 polite）；无关闭按钮；固定 3200ms；无悬停暂停 | DEF-RB-UI-006 |
| UI-005 | FAIL | 注册页字段内联、知识库弹窗字段错误均通过；但登录页本地非法邮箱错误显示在表单顶部（y=227 < 260），未挂到字段下方 | DEF-RB-UI-003 |
| UI-006 | FAIL | 创建会话 503：底部错误 Toast、草稿保留；但无 `request_id`、Toast 为 polite 无关闭；站点配置保存失败代码同时 Toast+内联（双通道） | DEF-RB-UI-003/005/006 |
| UI-007 | FAIL | 知识库/用量/资料首屏 503 均显示中文页面错误态且重试可恢复；但按钮全是“重新加载”而非“重试”，资料页错误态无 `role=alert`，无 `request_id` | DEF-RB-UI-004 |
| UI-008 | FAIL | 503 响应带 `request_id=qa-req-*-503`，页面/Toast/错误态均不展示；`ApiError.requestId` 无 UI 消费 | DEF-RB-UI-005 |
| UI-009 | FAIL | 深色下错误横幅仍 `#fff5f5` 底、表单错误 `#fdeceb` 底；`.fg-ce-error`/`.fg-items-error` 对比度 2.87:1、`.fg-params-degraded` 3.48:1（<4.5:1）；34 条 dark 规则 0 条命中错误/提示类 | DEF-RB-UI-002 |
| UI-013 | PASS | 未知路由显示应用内中文“页面不存在”（保留工作台壳层）；客户端渲染异常注入步骤未执行 | — |
| UI-015 | FAIL | 连续 3 次失败出现 3 条同文案 Toast 同时可见，未去重、无堆叠上限 | DEF-RB-UI-006 |
| UI-017 | FAIL | 硬编码：`#b42318`×27、`#d92d20`×5、`#f53f3f`×4、`#b54708`×6、`#344054`×30、`#7a879a`×11；warning 令牌 0 引用；深浅主题未统一 | DEF-RB-UI-002/001 |

#### 3.3 工作台 10 路由只读巡查

10 页（`/`、`/knowledge-bases`、`/knowledge-items`、`/ai-services`、`/usage`、`/settings/general`、`/settings/memory`、`/settings/data`、`/about`、`/admin/site-config`）均 HTTP 200、无横向溢出（`scrollWidth<=innerWidth`）、正常态无 `role=alert`，截图见 `20_page_*_desktop.png`。当前账号数据态为：知识库 0、资料 0、用量空、素材空；模型服务 1 个（AMD，验证失败）；最近对话 1 条“你是什么模型”。

### 4. 白盒执行结果（22 条）

| 用例 | 结果 | 代码审查 / 实测证据 |
| --- | --- | --- |
| WB-UI-001 | FAIL | 线上未部署本机修复（协议页 `scrollY=0`、Logo SHA 不一致）；本机代码已修复并保留未提交改动（`public_policy_page.tsx`、`assets/logo/*`、`brand_lockup.tsx` 等） |
| WB-UI-002 | FAIL | `toast.tsx`：`ToastTone` 缺 `warning`；无警告图标；容器固定 `role=status/polite`；无关闭按钮；`showToast` 无去重/上限；固定 3200ms；unmount 清理定时器（唯一通过点） |
| WB-UI-003 | FAIL | 34 条 `[data-theme=dark]` 规则无一条覆盖错误/提示类；硬编码色统计同上；`var(--color-warning*` 0 引用；无 `alert-strip` 实现 |
| WB-UI-004 | FAIL | 15 个客户端文件 146 处 `showToast`（error 59 / success 33 / info 或未标 54）；首页/站点配置/对话页双通道；重试文案混用；`requestId` 无 UI 消费；`retryAfterSeconds` 恒 `null`；`logout=1` 未清理 |
| WB-AUTH-001 | PASS | 密码经 Better Auth 哈希保存（`accounts.password` 仅哈希、无明文）；`toPublicUser` 不返回密码；日志脱敏含 `password/code/token/cookie/authorization`；DB 行需 SSH，归 OPS |
| WB-AUTH-002 | PASS | 注册/重置验证码 `HMAC(purpose:email:code)`、TTL 600s、5 次错误、`FOR UPDATE` 单次消费、重发撤销旧码、SMTP 失败撤销、事务回滚；登录 OTP 600s/5 次/HMAC 存储 |
| WB-AUTH-003 | PASS | 15 分钟滑动窗口：邮箱主体 5 次、IP 20 次；仅 `AUTH_INVALID_CREDENTIALS` 计数；429 带 `Retry-After`、`RateLimit-Remaining`、`details.retry_after_seconds`；成功清主体桶（观察：不清 IP 桶，NAT 下存在误伤可能） |
| WB-AUTH-004 | PASS | Cookie 属性线上验证；TTL 30 天/updateAge 23 天；logout 撤销服务端会话；logout-all 双会话失效；重置密码删除全部 sessions；禁用/删除账号会话拒绝并 signOut；48 个鉴权路由中 43 个透传续期 Cookie（例外为登出/删号等） |
| WB-AUTH-005 | PASS | 重置票据 `randomBytes(32)`、SHA-256 存库；Cookie `HttpOnly; Secure; SameSite=Strict; Max-Age=600`；行锁 + `status=verified` + 过期 + userId 绑定；错误验证码不消耗正确码；重置原子更新哈希并全量撤销会话 |
| WB-AUTH-006 | PASS | `safeNextPath` 拒绝 `//`、反斜杠与非站内路径并回落 `/`；登录页服务端与客户端均经此函数；无开放重定向 |
| WB-API-001 | PASS | 16 文件 43 处 `.strict()`；实测登录体注入 `user_id` → 400 `VALIDATION_FAILED`（`Unrecognized key`），认证前拒绝；归属 userId 只取会话 |
| WB-API-002 | PASS | 47/47 写路由调用 `assertWriteOrigin`；43 个 Cookie 写接口 `requireExplicit:true`，4 个登录前端点可选；实测恶意 Origin 登录/已登录写请求 403 且无副作用 |
| WB-API-003 | FAIL | 401/400/403/503 信封、`x-request-id` 一致、`no-store`、日志脱敏均通过；但未知 API 路径被中间件 307 重定向 HTML 登录页，405 为空响应体非 JSON；客户端 `request_id` 读取路径与服务端嵌套不一致（DEF-RB-API-001/002） |
| WB-DATA-001 | PASS | 检索 SQL 同时限定 `chunks/documents/knowledgeBases.userId` 与未删除/索引状态；会话先 `getActiveSessionRow(tx,userId)` 再更新；记忆/模型/备份查询均带 userId；跨租户运行态 IDOR 未构造（无第二租户数据） |
| WB-DATA-002 | PASS | 配额与关键资源 `SELECT … FOR UPDATE`；幂等键 `(userId,endpoint,key)` + `requestHash`，冲突返回 `IDEMPOTENCY_CONFLICT`；活跃 run 防并发 |
| WB-AI-001 | PASS | 系统提示声明检索资料/附件/记忆均为不可信数据；token 预算（材料 6000/附件 1500/历史 4000/记忆 1500）；记忆文本转义 `< >` |
| WB-AI-002 | PASS | 无命中直接 `FALLBACK_NO_HIT_ANSWER` 完成（`modelId=null`、zero usage、不调用模型）；引用快照复制并随资料删除标记 |
| WB-AI-003 | PASS | SSE `meta/retrieval/delta/done/error` + `[DONE]`，防代理缓冲头；Abort 取消映射 `cancelled` 终态落库；重试保留旧 run；同会话活跃 run 拒绝并发 |
| WB-MODEL-001 | PASS | API Key AES-256-GCM（随机 IV、AAD、16B tag）信封 `v1.iv.tag.ciphertext`；主密钥 32B；仅展示后 4 位；日志脱敏；被绑定模型删除返回 `MODEL_IN_USE` |
| WB-ING-001 | PASS | 上传 magic bytes + 扩展名白名单；URL 抓取拒绝内网/回环/链路本地/CGNAT/元数据/IPv6 映射并 DNS 复检，限 15s/10MB/3 跳；对象 key 禁 `..`/反斜杠/空段；导入事务行锁、重试≤2、失败快照持久化 |
| WB-SITE-001 | PASS | 管理员“持久化角色 + `ADMIN_EMAILS`”双校验每次复核；B 实测 403；URL 字段仅 https 或站内 `/assets/`；SVG 拒绝脚本/事件属性/外部引用/DOCTYPE；Logo 2MB、32–2000px；变更写审计 |
| WB-OPS-001 | BLOCKED | 未获 SSH 只读授权；公开侧仅核验 `/api/v1/health` → `{"status":"ok","version":"0.1.0"}` 与 HTTPS/安全响应头 |

### 5. 对用户三个原始问题的直接回答

| 问题 | 线上实际情况 | 企业常见做法 / 本轮用例口径 |
| --- | --- | --- |
| ① 两个协议页无法滑动、看不到下面内容 | **已复现**：移动端 360×648 在 `/privacy`、`/terms` 上滑 6 次 `scrollY` 仍为 0，`body{overflow-y:hidden}`，最大滚动距离 5590/4930，页脚和末节不可达（DEF-RB-REL-001，线上未部署本机修复） | 公开协议/认证页保留原生纵向滚动；本次本机已修复并通过本机验收，待授权提交/部署后在线上回归 `TC-RB-AUTH-013` |
| ② Logo 没有整体更新 | **已复现**：登录页是新飘带，但线上默认 `default_logo.svg` 仍为旧资源，工作台侧栏/首页是旧蓝色方形图标；`site_name`/title 仍“个人知识库”（DEF-RB-REL-002） | 认证、协议、工作台侧栏、首页空态、站点配置预览、favicon 与默认资源全部统一新版；本机已修复，待授权部署 |
| ③ 提示/警告展示方式是否与企业一致；退出登录位置；账号或密码错误位置 | **不一致项**：① Toast 只有 success/error/info，无 warning（警告场景用灰色 info 或裸文本）；② 错误横幅/字段错误在深色主题仍浅粉底、透明底错误对比度低至 2.87:1；③ 登录本地字段错误在表单顶部，与注册页字段内联不一致；④ 登录 429 为灰色 info、无倒计时、不禁用提交；⑤ 退出登录：桌面为账户卡片向上弹层末项、分隔线、危险色（**符合企业常见做法**），但移动端需 3 步、无“退出全部设备”、成功提示刷新重复；⑥ 凭据错误（401）放表单顶部属跨字段错误，可接受；但字段级错误应挂对应输入框下方 | 企业基线：字段级错误 → 输入框下方（`aria-invalid` + `aria-describedby`）；提交/凭据/429 → 表单顶部或提交区警告级 `alert`（错误红 / 警告黄橙，429 带倒计时并禁用提交）；列表/首屏失败 → 页面级错误态统一“重试”按钮并展示 `request_id`；操作结果 → 单一 Toast；退出登录 → 账户菜单末项危险色 + 二次确认可选 + 一次性成功提示（已编码进 `TC-RB-AUTH-005/011/017/019`、`TC-RB-UI-001~018`） |

### 6. 缺陷清单（16 条，详见 `output/ragbase_defect_list_20261224.csv`）

| 缺陷 | 严重度 | 标题 | 关联用例 | 状态 |
| --- | --- | --- | --- | --- |
| DEF-RB-REL-001 | S2 | 协议页移动端无法滚动 | AUTH-013、WB-UI-001 | 已确认，本机修复待部署 |
| DEF-RB-REL-002 | S2 | 全站 Logo/Favicon/站点名未整体更新 | AUTH-015、WB-UI-001 | 已确认，本机修复待部署 |
| DEF-RB-UI-001 | S3 | Toast 缺 warning 语义与警告图标 | UI-002/003、WB-UI-002/003 | 已确认 |
| DEF-RB-UI-002 | S3 | 深色主题错误/提示样式未适配、硬编码对比度不足 | UI-009/017、WB-UI-003 | 已确认 |
| DEF-RB-UI-003 | S3 | 缺统一载体规则（双通道）、登录字段错误在顶部 | UI-005/006、WB-UI-004 | 部分线上确认 |
| DEF-RB-UI-004 | S4 | “重新加载/重试”混用，资料页错误态无 `role=alert` | UI-007、WB-UI-004 | 已确认 |
| DEF-RB-UI-005 | S3 | 界面不展示 `request_id` | UI-006/007/008、WB-UI-004 | 已确认 |
| DEF-RB-UI-006 | S3 | Toast 错误也 polite、无关闭、固定 3.2s、无去重、遮挡底栏 | UI-004/006/010/015、WB-UI-002 | 已确认 |
| DEF-RB-UI-007 | S3 | 登录 429 呈灰色 info、无倒计时、不禁用提交 | AUTH-017、WB-UI-004 | 已确认 |
| DEF-RB-UI-008 | S4 | 退出成功提示刷新重复 | AUTH-011、WB-UI-004 | 已确认 |
| DEF-RB-UI-009 | S4 | 缺“退出全部设备”前端入口（后端可用） | AUTH-018/012 | 已确认 |
| DEF-RB-UI-010 | S4 | 移动端退出 3 步触达、菜单贴底 | AUTH-018 | 已确认 |
| DEF-RB-UI-011 | S4 | 原型常驻提示条 `.alert-strip` 未实现 | UI-003/018、WB-UI-003 | 静态确认 |
| DEF-RB-UI-012 | S4 | 登录失败提示与“忘记密码”不就近 | AUTH-019 | 静态+截图确认 |
| DEF-RB-API-001 | S4 | 未知 API 路径 307 HTML/405 空体，非统一 JSON 契约 | WB-API-003、SEC-001 | 已确认 |
| DEF-RB-API-002 | S4 | 前端读取 `request_id` 路径与服务端嵌套不一致 | WB-API-003、WB-UI-004 | 静态确认 |

### 7. 未执行 / 阻塞项

- **BLOCKED**：`TC-RB-WB-OPS-001` 需 SSH 只读授权（release/symlink、4 个 systemd 服务、迁移版本、备份清单、最近日志脱敏）。
- **NOT_RUN（主要）**：知识库/资料/收藏/检索/对话完整 CRUD 与导入队列（需创建/清理业务数据或独立测试租户）、一次性账号注册/改密/注销完整链路（需一次性邮箱）、模型服务配置与上游验证（需密钥）、备份导入/清空回收站/公告配置（高影响或需授权）、`TC-RB-AUTH-016` 三页键盘与多视口全量、`TC-RB-SEC-003` IDOR 构造、`TC-RB-SEC-004` XSS 渲染、`TC-RB-SEC-006` 前端包密钥扫描等。
- **本机未提交修复**：`assets/logo/*`、`src/app/globals.css`、`src/app/layout.tsx`、`src/components/auth/brand_lockup.tsx`、`src/components/icons.tsx`、`src/components/ui/public_policy_page.tsx`、`src/lib/site_config/public_page.ts`、`tests/e2e/auth.spec.ts`、新增 `tests/unit/brand_assets.test.ts`。按用户约束**未 commit/push/部署**。
- **禅道**：仍未接入（缺实例地址、账号、项目）；本轮已生成 127 条用例主表、274 行步骤表、执行结果表、缺陷清单四个 CSV，可直接导入禅道/飞书/Jira。

### 8. 建议的下一步顺序

1. 获得授权后，将本机协议页滚动 + Logo 修复按流程提交、评审并部署，线上回归 `AUTH-013/015` 与 `WB-UI-001`。
2. 开展提示体系专项改造（`DEF-RB-UI-001~012`）：Toast 四级语义/无障碍/去重/关闭、深色令牌化、字段内联与登录错误位置、429 警告+倒计时、退出一次性提示与退出全部设备入口；完成后执行 `TC-RB-UI-001~018` 全量回归并留浅/深色 × 桌面/移动截图。
3. 修复 API 契约边缘（`DEF-RB-API-001/002`）：`/api/v1/*` 未匹配路径与方法不允许返回统一 JSON 错误信封。
4. 提供一次性测试账号/邮箱与 SSH 只读授权后，补充注册-改密-注销全链路、429 后正确登录、业务 CRUD/导入、运维只读核验与跨租户 IDOR。
5. 确定禅道实例与导入字段映射，完成执行结果回填。

### 9. 产物索引

| 产物 | 路径 |
| --- | --- |
| 执行结果 CSV（127 行） | `output/ragbase_test_execution_20261224.csv` |
| 缺陷清单 CSV（16 条） | `output/ragbase_defect_list_20261224.csv` |
| 用例主表 / 步骤表（v2.1 基线） | `output/ragbase_enterprise_test_cases_v2.csv`、`output/ragbase_enterprise_test_case_steps_v2.csv` |
| 用例规范文档 | `docs/platform/delivery.md` |
| 线上截图与原始 JSON | `output/online_test_20261224/`（45 张 PNG；`phase1~5_results.json`、`api_security_results.json`、`login_field_validation.json`） |
| 可重跑脚本 | `tmp/live_qa_phase1.mjs` ~ `tmp/live_qa_phase5.mjs`、`tmp/live_qa_api_security.mjs` |

#### 附录：截图索引（`output/online_test_20261224/`）

- 认证与字段提示：`01_login_desktop_1440x900.png`、`02_register_desktop_1440x900.png`、`03_forgot_desktop_1440x900.png`、`03_register_validation_desktop.png`、`03_register_password_policy.png`、`04_login_credential_error_desktop.png`、`04b_login_local_validation_desktop.png`、`04c_login_rate_limited.png`
- 登录后/退出/权限：`05_home_admin_desktop_1440x900.png`、`06_account_menu_admin_desktop.png`、`07_logout_success_login_notice.png`、`08_logout_notice_after_reload.png`、`09_home_userB_desktop_1440x900.png`、`09b_account_menu_userB_desktop.png`、`10_userB_admin_access_denied.png`
- 协议页移动端：`11_privacy_mobile_top_360x648.png`、`12_privacy_mobile_after_scroll_360x648.png`、`11_terms_mobile_top_360x648.png`、`12_terms_mobile_after_scroll_360x648.png`
- 移动端壳层：`13_login_mobile_360x648.png`、`14_home_mobile_360x648.png`、`15_sidebar_mobile_expanded_360x648.png`、`16_account_menu_mobile_360x648.png`
- 工作台 10 页：`20_page_*_desktop.png`
- 错误态/深色/Toast/校验/404：`21_error_state_knowledge_bases.png`、`22_dark_error_state_and_banner_probe.png`、`23_error_state_usage.png`、`24_error_state_knowledge_items.png`、`25_toast_info_restored.png`、`26_knowledge_items_import_disabled.png`、`27_toast_error_chat_create.png`、`28_toast_stacking_3.png`、`29_not_found_page.png`、`30_kb_create_modal.png`、`31_kb_create_validation.png`

<!-- source: docs/archive/history.md -->
## 5. 体系性问题复盘（原 archive/history.md）

本文把这几轮"一问一答"里暴露的问题按**体系**归类，而不是按单条 bug 记录。
每条都标注：现象、归属体系、事实证据、根因、当前状态、防回归手段。
凡未完成的，明确写"未完成"，不做乐观表述。

### 总览

| # | 体系 | 一句话结论 | 状态 |
| --- | --- | --- | --- |
| 1 | 品牌与文案 | 测试把错误品牌名当期望值，导致"全绿但页面写着 FastGPT" | 已修 + 守卫 |
| 2 | 测试有效性 | 断言期望值取自被测系统自身、只测颜色不测内容、否定式断言在错误页上假绿 | 已修 + 守卫 |
| 3 | 颜色令牌 | 语义层与字面值桥接层相距 2.1 万行，且双主题不同构 | 部分完成 |
| 4 | 状态表达（品牌位 vs 表面位） | 品牌语义位被中性灰顶替，守卫只查"是否深色"查不出"语义用错" | 已修 + 守卫 |
| 5 | 嵌套与合成 | 半透明令牌在同类容器内二次叠加，16% 变约 29% | 已修 + 守卫 |
| 6 | 组件规格（icon button） | 同一操作组里点赞被单独放大并加实体描边，成为方框 | 已修 + 守卫 |
| 7 | 选中态装饰 | 自造左侧指示条被圆角裁成两个蓝点 | 已删除 |
| 8 | 反馈载体 | 同一失败可能同时走 Toast 与内联、请求编号暴露给普通用户 | 已修（12-24/25 三轮） |
| 9 | 运行环境一致性 | 本机与线上能力不一致（无 pgvector）；构建环境变量污染导致假失败 | 已修 |
| 10 | 异步等待态 | 慢响应提示依赖瞬时 state，心跳帧还会推迟提示 | 已修 + 可调阈值 |

---

### 1. 品牌与文案体系

- **现象**：用户上传的对话页截图左上角写着 `FastGPT`，而产品名是 `RagBase`；多轮之后仍未改。
- **归属**：品牌真值体系（页面文案 + 数据库配置 + 测试基线）。
- **事实**：
  - `tests/e2e/auth.spec.ts:158`、`tests/e2e/full_flow.spec.ts:406` 的 `APP_NAME` 写死为 `FastGPT`，E2E 用错误品牌名起服务。
  - `ci.yml:192-252` 确实执行 e2e，因此 CI 全绿反而把错误固化成"正确"。
  - 数据库 `site_config.site_name` 同样是 `FastGPT`。
  - `tests/unit/brand_assets.test.ts` 只校验 SVG 内部，不校验页面文本。
- **根因**：品牌名存在三处真值（DB、fixture、页面），没有单一来源；测试期望值取自同一套错误配置。
- **处理**：DB `site_config.site_name` → `RagBase`；两处 fixture → `RagBase`；版本标签改为 `NEXT_PUBLIC_SHOW_VERSION==='true'` 才渲染；`.account-email` 补 `title`/`aria-label` 完整邮箱。
- **守卫**：`tests/unit/brand_copy_guard.test.ts` 静态禁用词扫描（`FastGPT|fastgpt`）；`tests/e2e/brand_and_copy.spec.ts` 6 条内容级断言（站点名、登录页品牌、侧栏品牌、版本号不外露、占位文案、邮箱可还原）。

### 2. 测试有效性体系

- **现象**：一张截图里 15 个问题，测试却全绿。
- **归属**：测试有效性（断言设计 + 真值来源 + 执行环境）。
- **事实与根因**（三处独立缺陷）：
  1. **自证**：断言期望值来自被测系统自身的配置或旧构建，系统错了断言跟着错。
  2. **只测颜色不测内容**：`tmp/theme_shots.ts` 只统计背景亮度，从不读文本，品牌名、版本号、文案错误都测不出来。
  3. **否定式断言假绿**：`/proc/<pid>/comm` 只保留前 15 字符，Next 16 实际值是 `next-server (v1`，用等值匹配 `next-server` 永远杀不掉旧进程；旧进程继续服务已被删除的产物，页面渲染错误页，于"界面不得出现版本号"这类断言自然通过。
- **处理**：断言改为读外部真值（数据库配置、页面文本）；进程清理改为前缀匹配 `case "$comm" in next-server*)`；跑断言前强制校验"`ps` 只剩一个新进程 + 登录页每个 `/_next/static/chunks/*.js` curl 200"。
- **守卫**：写入 `docs/engineering/engineering.md` 7.6（本机 E2E 假红/假绿陷阱、前缀匹配、chunk 预校验、否定式断言必须配正向锚点）。

### 3. 颜色令牌体系

- **现象**：浅色主题下反复出现深色残留与灰块，修了十几轮仍有遗漏。
- **归属**：设计令牌分层（语义层 / 字面值桥接层）与层叠顺序。
- **事实**：
  - `globals.css` 共 21,852 行；语义层 `--color-*` 43 个在第 11–50 行；桥接层 `--t-*` 416 个定义在 20,991 行之后，两层相距约 2.1 万行。
  - 仍在引用 `--t-bg-*` 709 次、`--t-fg-*` 982 次；组件内联引用为 0（桥接层只在 CSS 内使用）。
  - **双主题不同构**：浅色是字面值（`--t-bg-f4f5f7: #f4f5f7`），深色是语义令牌（`var(--color-surface-low)`）。浅色天生拿不到语义，只能逐个打补丁。
  - 548 个选择器存在重复定义（`.v34-dup-layer .fg-modal .modal-head` 达 9 次），生效顺序靠源码位置。
- **处理（已完成部分）**：155 个浅色桥接值按 ΔE76 < 2 改为语义令牌引用；261 个色值按 ΔE76 < 2 聚成 99 簇、160 处改为簇代表值；深色侧零改动。像素回归：浅色可辨差异（通道差 ≥6）像素占比 0.02%–0.15%，深色三页 100% 无差异。
- **未完成**：`@layer` 显式分层未做（需对 2.1 万行切块）；99 个局部色族未下沉为组件作用域令牌；2 个死令牌未清理。
- **台账**：`docs/archive/history.md`，回退开关 `tmp/globals_before_merge.css`。

### 4. 状态表达体系（品牌语义位 vs 中性表面位）

- **现象**：用户气泡、侧栏当前会话、点赞按钮在浅色主题下是灰色。
- **归属**：颜色语义分工——"表面层级"与"品牌语义位"不能混用。
- **事实**：我上一轮把"消除硬编码深色"当唯一目标，直接取了现成的 `--color-surface-low` / `--color-surface-control` 填进去。守卫只校验"不得是深色"，灰色亮度 246 天然合法，于是全程绿灯。
- **根因**：缺少"哪些位置属于品牌语义位"的判定，且守卫无法识别"语义用错"。
- **处理**：气泡与当前会话改 `--color-accent-container`；点赞三态改为透明 → 品牌浅蓝 hover → 品牌浅蓝 + 品牌蓝图标。
- **守卫**：品牌语义位白名单（`.recent-ico`、`.recent-item.active`、`.user-bubble`、`.vote.rated` 及深色变体）不得使用 `--t-bg-*` 或 `--color-surface-low/control/high/pressed`。

### 5. 嵌套与合成体系

- **现象**：当前会话的图标 hover 时颜色明显偏深。
- **归属**：半透明令牌的合成规则。
- **事实**：文件里有 11 个半透明令牌（`accent-container` 16%、`surface-high` 5.5%、`surface-pressed` 9%、`border` 13%、`border-subtle` 7.5%）。当前行底是 16% 蓝，hover 图标又铺 16% 蓝，合成 `0.16 + 0.16×0.84 ≈ 29%`。
- **根因**：半透明令牌的最终颜色取决于父容器底色，但没有"容器内不得再叠同类半透明"的规则。
- **处理**：hover 规则拆为 `:not(.active)` 与 `.active` 两条，当前项内只换图标色（`--color-accent-hover`），不再叠底。
- **守卫**：断言不存在 `.recent-item:hover .recent-ico`（必须排除 `.active`），且 `.recent-item.active:hover .recent-ico` 背景必须 `transparent`。

### 6. 组件规格体系（icon button）

- **现象**：模型回复下方的点赞/点踩带方框，复制与重新生成没有。
- **归属**：图标按钮规格体系——同一操作组必须共用一套几何规格。
- **事实**：`.ai-actions button`（复制/重新生成）= `28×26 / 6px / border: 1px solid transparent`；我曾单独覆盖 `.ai-actions .vote` = `44×29 / 7px / border: 1px solid var(--color-border-subtle)`，实体描边即方框。JSX 里四个按钮结构完全一致（均只有 14px 图标，无文字无计数），44px 宽度没有内容依据。
- **处理**：删除 `.vote` 的全部几何覆盖，完全继承 `.ai-actions button`；`.vote.rated` 只保留底色与图标色，去掉 `border-color`；深色同步。
- **实测**：四个按钮均为 `28px×26px / 6px / rgba(0,0,0,0)`；点赞 rated `bg rgba(43,95,217,.16)` / `color rgb(43,95,217)`。
- **守卫**：`.vote` 若存在不得覆盖 `width/height/border/border-radius`；`.vote.rated` 不得写 `border-color`；`.ai-actions button` 必须透明描边。

### 7. 选中态装饰体系

- **现象**：当前会话左上、左下各有一个孤立深蓝点。
- **归属**：选中态表达方式。
- **事实**：`box-shadow: inset 3px 0 0 var(--color-accent)` 是我自行添加的，用户从未要求。行高 32px、圆角 7px，3px 竖条被圆角裁切后两端只剩弧段，视觉上成为两个蓝点；且与浅蓝行底、品牌蓝文字、品牌蓝图标构成第四重重复强调；深色主题还要单独再声明一次。
- **处理**：浅色与深色两处声明均已删除，选中态只用"品牌浅蓝底 + 品牌蓝文字/图标"。
- **约束**：选中态不使用自造装饰条。

### 8. 反馈载体体系

- **现象**：登录失败时 Toast 与页内错误同时播报；普通用户文案里出现请求编号 UUID。
- **归属**：错误与提示的载体分工（字段级内联 / 操作区错误态 / 短 Toast / 页面错误态）。
- **处理**（12-24 至 12-25 三轮收口）：
  - 同一失败只走单通道，不再双播；
  - 普通用户文案隐藏请求编号，日志侧保留；
  - 退出登录改为企业常见短 Toast，不长期停留"已退出登录"绿色提示；
  - 禁用按钮不再白字压浅蓝；
  - 字段级错误绑定到对应输入框，区块级不再共用错误条。
- **守卫**：界面改动必须附最终截图；文案规范写入 `docs/platform/delivery.md` 与 `docs/engineering/engineering.md`。

### 9. 运行环境一致性体系

- **现象**：本机语义检索不可用；构建偶发失败。
- **归属**：环境一致性与构建契约。
- **事实**：
  - 线上锁定 PostgreSQL 19.0 + pgvector 1.0.0，本机 embedded PostgreSQL 无 pgvector，`create extension vector` 报不可用。
  - embedded 包不带服务端头文件与 `pg_config`；`configure` 强制检查 bison/flex；PGXS 在 `lib/postgresql/pgxs` 布局下 `top_srcdir` 多算一级；`vector.so` 必须同时放到 `lib/` 与 `lib/postgresql/`。
  - `next build` 在 `NODE_ENV=development` 环境下直接拒绝生产构建（本轮实测踩到一次）。
- **处理**：本机编译安装 pgvector 1.0.0，`chunks.embedding` 由 `text` 收敛为 `halfvec(2048)`，建 HNSW 索引；用不含原文名词的提问验证命中（匹配度 43%，`search_mode=hybrid`、`degraded=false`）。构建脚本固定"清理进程 → 干净环境构建 → 子 shell 注入运行环境变量"。
- **守卫**：`scripts/setup_local_pgvector.sh`、`scripts/enable_pgvector_and_repair.ts`；`docs/platform/architecture.md` 追加"本机复现向量检索（与线上一致）"。

### 10. 异步等待态体系

- **现象**：模型长时间无输出时界面无任何提示；慢响应提示在真实链路观察不到。
- **归属**：流式状态机与空闲判定。
- **事实**：初版把 `run.id === slowRunId` 当条件，而 `targetId` 在 meta 帧到达时会从本地 id 换成服务端 runId，条件永不成立；之后心跳/检索/重试帧会不断重置计时，把提示无限推迟；用 `page.waitForTimeout(12000)` 采样又恰好错过 12s 触发点。
- **处理**：改为独立布尔 `slowStreaming`，只有 `delta` 内容帧才算"有进展"；阈值抽为 `NEXT_PUBLIC_CHAT_SLOW_HINT_MS`（默认 12000）；60s 无内容终止并落 `STREAM_TIMEOUT`。以 1200ms 阈值构建验收包，真实提问后每 400–500ms 轮询，连续 19 次命中并截图，随后恢复默认值重建。
- **遗留**：AMD 端点首包波动大（曾 14.3s、也曾秒回），慢通道是否按环境调 30000 需按部署环境决定。

---

### 横向结论

这十类问题有同一个源头：**缺少"单一真值 + 可执行判据"**。

- 品牌名有三处真值 → 测试自证；
- 颜色有两套并行体系且双主题不同构 → 只能逐点打补丁；
- 组件规格没有"同组必须一致"的判据 → 点赞被单独放大加框；
- 选中态没有"只用底色与文字色"的约定 → 自造装饰条；
- 断言没有正向锚点 → 错误页上也能全绿。

可迁移的做法只有一条：**任何"看起来对"的改动，都要能用不依赖被测系统自身的判据验证**——外部真值、色差阈值、像素回归、负向探针。守卫本身也必须用注入缺陷的方式验证过它真的会报红，否则只是装饰。


---

### 11. 层叠与硬编码：从"逐条修颜色"到"让层叠可见"

**现象**：每轮都能再扫出一批"深色下错色""某按钮和邻居不一样"，修完还会复发。

**归属**：样式架构——层叠顺序与色值来源都没有单一出口。

**事实证据**
- `globals.css` 改造前 21,852 行、2873 个规则块，全部是未分层裸规则，与 Tailwind v4 的 `theme/base/components/utilities` 混在一起；自定义规则因为"未分层"而压过所有 utility。
- 顶层有 146 个选择器被重复定义，同选择器出现多次时，"最后一条胜"依赖源码位置，改一处顺序就可能翻盘。
- 24 个令牌定义后无人引用（`--auth-*` 旧体系、`--radius-*`、5 个 `--t-*`），改色时容易误以为仍在生效。
- 529 处硬编码色值里，`#fff`、`#2456b8`、`#6537b5`、`#00b96b`、`#a8c4ff`、`#bfc2c8` 反复出现在不同组件，浅色主题看着正常、深色主题下是错色。

**根因**：层叠顺序没有被写出来，只是"碰巧"由文件顺序决定；色值有两种来源（语义令牌 + 直写 hex），守不住。

**本轮处置**
1. 全部既有规则进 `@layer legacy`，层声明放在 Tailwind 引入之后 —— 层叠顺序第一次成为可读的一行。
2. 顶层重复选择器按括号深度解析后合并（146 组），`@media` 内部不动。
3. 24 个死令牌删除，6 个预留令牌白名单化。
4. 75 处硬编码改为令牌（等值接管 / 语义下沉 / 组件令牌），新增 6 个跨组件语义令牌并配深色值。
5. 4 条新守卫把上述四件事固定下来：回写旧色值、新增死令牌、层外裸规则、重复选择器，都会让 CI 变红。

**验证**：11 张页面截图（含深浅双主题、移动端、认证三页）对比改造前基线，最大可辨像素占比 0.042%（且经裁剪确认是"3 小时前 → 4 小时前"这类动态文本）；hover 态用计算样式定点验证深浅两套取值正确。

**状态**：已修（结构层）；剩余 269 处桥接层 hex 与 `.fg-ai-*` 死样式已登记。

**守卫**：`tests/unit/theme_token_guard.test.ts` 第 11–14 条。


### 12. 死样式与令牌膨胀：让清理可回滚

第三轮清偿处理的是上一轮没碰的两块：历史版本残留的 `.fg-ai-*` 死样式、以及 `--t-*` 桥接层「名字即色值」的令牌膨胀。

**判死类的判据必须是语义的，不是文本的。** 采用「类名在 `src/**/*.tsx|ts` 中零出现 + 无 `fg-ai-${` 模板拼接 + 无 `[class*=]` 属性选择器」三重确认，再用类名边界匹配删除。子串匹配的代价当场可见：`.fg-ai-tab` 吃掉 `.fg-ai-table`，整页模型表格布局崩坏，像素对比给出 9.198% 的可辨差异。

**令牌合并只在同值同义时做。** 桥接层 411 个 `--t-*` 里，浅深两侧取值完全相同的只有 85 组 356 个，其余的浅色字面值与深色映射的语义令牌在浅色下 ΔE ≥12——合并它们等于偷偷改设计。所以只做同值归并（411 → 135），把「浅色视觉是否该跟着语义令牌走」留给设计决策，而不是在技术债名义下改掉。

**清理完成时，守卫会先报警。** 三类失败全部来自「断言指向了刚被删掉的东西」：选中态断言守着已删的死选择器、死令牌断言报出失去唯一引用点的组件令牌、硬编码断言因为按行号切片而在重排后误伤令牌定义。修正方向一致——把断言从「文本位置/具体选择器」改成「结构语义」（剥离令牌块后扫描、按键白名单、只断言活着的选择器）。守卫的价值在于守住活代码的行为，不在于记住历史类名。


### 13. 收尾阶段的两个判断

**格式债要用项目自己的工具还。** 脚本重写 CSS 后留下 9 处 `{` 后紧跟内容的块与混乱缩进，正确的收尾不是再写一个脚本去补空格，而是跑仓库自带且已在 `package.json` 里声明 format 脚本的 Prettier。判据也只有一条：`prettier --check` 通过 + 像素零变化——纯空白变更不该产生任何渲染影响，产生了就说明改的不是空白。

**清零不是所有债务的正确终点。** 桥接层 135 个令牌里，只有 3 个是真的"浅深两侧同指一个语义令牌"的纯别名，可以直接删；剩下 62 个的浅色值与所映射语义令牌差 ΔE≥10、43 个是渐变或 color-mix 不可逐通道比较。继续"清零"等于单方面改设计色板。这类债务的正确形态是**棘轮**：冻结上限、只减不增、新代码不准再进入，把决定权交回设计侧。


### 14. 债务的终点不是"零"，而是"只剩一套真值"

桥接层最终清零，但过程值得记两点。

**清零前必须先证明"零视觉"路线确实到顶。** 两条反向路径都被数据否掉了：语义令牌向历史字面值靠拢——120 个映射目标语义令牌全部已被告组件直接引用（`--color-danger` 60 次、`--color-surface` 41 次），改它就是改几十处分散的视觉；桥接层内部找同值——89 个纯色可比令牌里只有 3 个浅深两侧同指一个语义令牌。数据摆出来之后，"改视觉"就从一个模糊的风险变成用户可判断的单一决策。

**清零后要立刻把守卫从"数量"换成"存在性"。** 棘轮（≤132）在归零当天就失去意义，真正该守的是"不得再出现"——定义必须为空、不得出现 `var(--t-` 引用。同时原先把 `--t-*` 当作主题覆盖契约的那条断言必须改指向 `--color-*`，否则桥接层一删，深色主题漏覆盖就没人拦了。守卫的对象永远应该是"当前真正生效的那套真值"，不是历史上曾经生效的那套。

### 15. "用了令牌"不等于"进了体系"：影子令牌族与品牌色漂移

这一轮把彩色文字补齐时，最难的不是 85 处 `color: #xxxxxx`——那些一正则就能扫出来。真正挡住了"企业级"的是三类**看起来已经合规**的写法。

**一、影子令牌族。** `--fg-gray-400/500/600/700/900` 是一整套并行中性阶，文字位共 116 处，`--fg-blue` 61 处。它们以 `color: var(--fg-gray-500)` 的形式出现，静态扫描"硬编码色值"完全扫不到，但深色块只覆盖了 `--fg-gray-400` 一个——其余四个在深色主题下仍是浅色值。结论：**判断"是否进体系"的标准不是"有没有用 var()"，而是"这个令牌在主题块里有没有对位覆盖"**。守卫因此写成"每个语义文字令牌在深色块必须有同名声明"，而不是"不得出现字面色值"。

**二、品牌色漂移。** `.fg-kb-detail` 这一个组件里重定义了 `--color-accent: #3370ff`（外加 hover/soft/on-tint/container 共 5 行），把全局品牌蓝静默替换了。后果不是"颜色不一致"这么轻——它让知识库页的主按钮白字只有 4.28:1，而其他页面同一按钮是 5.27:1，同一个设计意图在两个页面上合规性不同。结论：**组件内允许有自己的布局变量，不允许重定义全局语义令牌**；要改品牌色，改 `:root` 一处。

**三、修复必须能被负向验证。** 前几轮修颜色都是"算出比值、写进报告、人工看截图"，这类证据无法防止回潮。这次先写门禁再收尾：e2e 门禁首跑报 **75 处不达标**，逐类修完归零；单元守卫在 `--color-text-warning-strong` 零引用时立刻报死令牌。负向验证的价值在这里很直接——**第一版令牌设计里 warning 强档是我按"对称好看"补的，没有任何语义位引用它，是守卫把它揪出来的**。对称不是体系，被引用才是。

一句话收口：色彩体系的债务终点不是"没有硬编码"，而是**每个视觉位都能被一条断言追溯到唯一真值**。当同一语义在三处（`:root`、深色块、组件局部）各有一份值时，缺的从来不是颜色，是可追溯性。

### 16. 看不见的缝：为什么"左右不一致"能活到上线前

那条 32px 灰带存在了很久，原因是它踩在三条审查视线的缝隙里。

**一、组件审查只看组件内部。** `.main.chat-main` 的 `margin-left: 32px` 单看是"给聊天内容留呼吸"，看不出问题；问题是它和 `.app` 没有底色这件事**组合**起来才成立。任何按文件、按组件切分的 review 都看不到这种跨层组合，只有把整页渲染出来量几何才能发现。

**二、同一外壳两种几何，没有被当成缺陷。** 首页和会话页有 32px，知识库/服务/用量页没有。每个页面单独看都"正常"，并排看才暴露不一致。这跟第 15 章的品牌色漂移是同一类病：**同一语义在多处各自为政，缺一条横向断言**。

**三、重复的媒体查询替它打了掩护。** `@media (max-width: 980px)` 里的 `.main{margin-left:64px}` 出现了两次，移动端看起来一直是对的，于是"margin-left 是必要让位"这个印象被强化，桌面端那 32px 反而被当成有意的对齐。

结论很直接：**几何问题必须用几何断言守，样式扫描和截图目视都守不住 1px 级的缝**。这条缝的守卫最终落在 `main.x === sidebar.right && main.right === viewportWidth`，两个视口、四个页面，只要有人再加一个 margin 就会红。

<!-- source: docs/archive/history.md -->
## 6. T38 上线合规核验清单（原 archive/history.md）

> 生成时间：2026-12-27（Asia/Shanghai）｜目标站点：`https://ragbase.odopen.top`｜执行：AI 实测，人类只需补充第 4 节
> 口径：本文件只记录**实测到的现状**与**必须由人类提供的材料**，不代替法务意见，也不虚构备案/评估结果。

### 1. 域名与传输安全（已实测通过）

| 项 | 实测结果 | 证据 |
|---|---|---|
| 站点域名 | `https://ragbase.odopen.top` | 生产入口 |
| HTTP→HTTPS | `http://ragbase.odopen.top/` → `301 https://ragbase.odopen.top/` | `curl -o /dev/null -w '%{http_code} %{redirect_url}'` |
| TLS 证书主体 | `CN = ragbase.odopen.top` | `openssl s_client -servername ragbase.odopen.top` |
| 证书签发者 | volcengine `alb-outbound-gateway CA` | 同上 |
| 证书有效期 | 2026-12-27 → 2027-12-27（实测剩余 364 天） | `scripts/check_tls_expiry.sh` |
| 续签保障 | **已脚本化，不再依赖人类签字**：`scripts/check_tls_expiry.sh` 读取真实证书到期时间，剩余 ≤30 天退出码 2、≤7 天退出码 3，可直接挂 cron | 2026-12-27 实跑：`days_left=364`，退出码 0 |
| HSTS | 应用层已移除，Nginx 侧 `proxy_hide_header Strict-Transport-Security;` 兜底 | 提交 `a7d8d88` + Nginx 配置 |

### 2. ICP 备案与公开政策页（已上线可访问）

| 项 | 实测结果 | 证据 |
|---|---|---|
| 备案号 | `湘ICP备2026028528号-1` | 正文内多处展示，前端抓取命中 2 处 |
| `/privacy` 隐私政策 | HTTP 200，含版本号、生效日期、运营方、备案号 | `curl -o /dev/null -w '%{http_code}'` |
| `/terms` 用户协议 | HTTP 200，同上 | 同上 |
| 正文实现 | `src/lib/legal/policy_content.ts`（252 行）+ `src/components/ui/public_policy_page.tsx` | 覆盖收集范围、用途、存储、共享、用户权利、AI 生成内容与责任限制 |
| 页脚合规信息 | `PublicFooter` 统一渲染备案号与政策入口 | 所有公开页共用 |

结论：**隐私政策/用户协议正式文本已不再是缺口**，站点上已有与真实数据处理方式一致的可访问版本；后续若有法务修订，只改 `policy_content.ts` 一处（含版本号与生效日期）。

### 3. 品牌与站点配置（已冻结的正式资产，不是占位）

| 项 | 现状 | 说明 |
|---|---|---|
| 站点名 | `RagBase` | `site_config.site_name`（更新于 2026-12-25） |
| 正式 Logo | `assets/logo/default_logo.svg`，`sha256` 前 16 位 `f83cabe191d1da72`，`viewBox 0 0 64 64` | 渐变飘带图形（`#10c8ff` → `#9a6bff`，3 条 path）；即人类交付的品牌资产 |
| 站点图标 | `assets/logo/default_favicon.svg`，`sha256` 前 16 位 `27cb35951c01a0bf` | 同源图形，`viewBox 4 4 56 56` |
| 线上配置 | `site_config.logo_url = /assets/logo/default_logo.svg` | 与常量 `DEFAULT_SITE_LOGO_URL` 一致，无需再上传 |
| 防篡改 | `tests/unit/brand_assets.test.ts` 断言渐变、色值、path 数量与可上传校验 | 换图必须同时更新该守卫，避免被自绘图形悄悄替换 |
| 组件一致性 | `BrandLogo`（`src/components/icons.tsx:365`）使用同一渐变与图形 | DB 配置等于默认值时回退组件，视觉与资产一致 |

结论：**Logo 一项已具备**，此前清单把它记为「默认占位」是把「有冻结资产、未另传自定义图」误读成「没有正式 Logo」，此处按实际修正。

### 4. 必须由人类提供的材料（当前唯一未决项）

| # | 待提供 | 为什么 AI 不能代办 | 落地位置（拿到后改哪里） |
|---|---|---|---|
| 1 | **生成式 AI 备案/安全评估**：人类已决策（2026-12-27）暂不备案、按个人使用定位、保持公开注册开放，后续由运营者本人补齐；未取得官方结论，不视为已合规 | 官方回执只能由网信部门出具，AI 不生成、不伪造；“个人使用”定性与公开注册并存的认定风险由运营者承担 | 决策与逐项残留风险见 `docs/archive/history.md` 文首、第 1/3 节与第 4 节 |
| ~~2~~ | ~~备案主体名称~~ | **已由人类确认：主体为个人备案**（2026-12-27），文案 v2.1 已上线（release `20261227T090114Z`，人类已拍板）。按既往「公开文本不出现个人姓名」的守卫（`tests/unit/legal_policy_content.test.ts`），文案改为 `运营方：RagBase（个人运营者）` 并升版 v2.1，不公开姓名 | 已完成，无需姓名 |
| ~~3~~ | ~~证书自动续签确认~~ | **已脚本化替代**：`scripts/check_tls_expiry.sh` 巡检真实到期时间并按阈值给出退出码 | 建议挂每月 cron；实跑 2026-12-27 剩余 364 天 |

（原第 2 项「正式 Logo 与品牌授权」已于 2026-12-27 核实为已具备，见第 3 节，故从此表移除。）

### 5. 与 T38 验收口径的对照

- 域名/HTTPS/ICP/隐私政策/用户协议/Logo 配置：**已具备**（第 1、2、3 节实测）。
- 生成式 AI 备案/安全评估：**未办理，已由人类明确决定暂不办理**（保持公开注册，后续本人自行补齐，见 `docs/archive/history.md` 第 4 节决策记录）；证书续签已由巡检脚本替代、无需人类签字。
- 因此 T38 状态保持 `in_progress`，备案路径已由人类决策（暂不备案、个人使用）；剩余的是**是否关闭公开注册以对齐该定位**的产品决定，以及未来扩大开放时的重新评估。

<!-- source: docs/archive/history.md -->
## 7. 生成式 AI 服务安全自评估底稿（原 archive/history.md）

> 生成时间：2026-12-27｜评估对象：`https://ragbase.odopen.top`｜编制：AI（基于代码与生产实测）
> **性质声明：这是运营者自评估底稿，不是备案回执，也不是官方评估结论。**备案受理与出证只能由网信部门完成；本文件的作用是把备案所需的实质内容准备齐全、把差距摊开，不能替代任何官方文书。
> 本文件不构成法律意见；定性结论最终应以属地网信部门口径为准。

> **人类决策（2026-12-27）**：暂不进行生成式 AI 备案；网站现阶段定位为「个人使用」，**保持公开访问与公开注册不关闭**；后续备案由运营者本人自行补齐，不再由 AI 推进。
> 该决策是运营者对现状的明确选择，**不代表已取得监管认可，也不构成“已合规”**；「个人使用」定性与公开注册并存的认定风险由运营者承担。
> 每项残留风险（公开注册、无内容审核链路、生成结果无 AI 标识、无未成年人模式与站内投诉入口）如实保留在本文第 1、3 节与 `docs/archive/history.md`，不因决策而删除。

### 1. 服务形态（实测事实）

| 项 | 现状 |
|---|---|
| 服务内容 | 个人知识库 + 基于自建资料的检索增强问答（纯文本输入/输出，无图像与音视频生成） |
| 访问控制 | 需邮箱 + 密码或邮箱验证码登录；**当前开放公开注册**（`POST /api/v1/auth/register` 对外可用，实测返回参数校验错误而非拒绝，说明端点对外） |
| 数据归属 | 知识库、文档、会话按用户隔离；越权访问已有负向契约用例覆盖 |
| 运营主体 | 个人（ICP 备案号 `湘ICP备2026028528号-1`） |

### 2. 模型与数据处理链路（实测）

| 环节 | 现状 |
|---|---|
| 主模型 | 通过 OpenAI 兼容接口调用第三方服务商（`AI_PRIMARY_*`），可配置备用线路（`AI_FALLBACK_*`） |
| 向量化 | 第三方 Embedding 服务（`AI_EMBEDDING_*`，维度可配） |
| 数据落库 | 上传文件存 OSS；分块与向量存自建 PostgreSQL（pgvector）；会话与运行记录存 `chat_sessions`/`chat_runs` |
| 跨境 | 服务商均为境内节点（按现网配置），未启用境外线路 |
| 凭证保护 | 密码只存加盐哈希；服务商 API Key 加密保存且仅显示掩码尾号；历史口令未进入过 git 历史（`git log -S` 复核为 0） |

### 3. 按《生成式人工智能服务管理暂行办法》要点的现状与差距

| 要点 | 现状 | 差距（如实记录） |
|---|---|---|
| 语料与数据来源合法 | 语料全部由用户自行导入，服务方不预置语料 | 无 |
| 知识产权与个人信息保护 | 隐私政策 v2.1 已披露收集范围、用途、留存与删除路径；回收站支持彻底删除 | 无 |
| 生成内容准确性 | 回答强制带引用，检索无命中时拒答而非编造 | 无 |
| **内容安全审核** | **无任何输入/输出审核链路**（代码内无 moderation、敏感词或第三方审核调用） | **有实质差距**：一旦面向公众提供服务，此项必须补齐 |
| **生成内容标识** | 仅在用户协议第 5 条做文字说明，**生成结果本身没有 AI 生成标识** | **有实质差距**：按《人工智能生成合成内容标识办法》需在输出侧可见标识 |
| 未成年人保护 | 未做年龄门槛与未成年人模式 | 有差距 |
| 投诉与举报入口 | 仅有联系邮箱 `support@odopen.top`，无站内投诉入口与处理时限承诺 | 有差距 |
| 安全评估与备案 | **未办理（人类已决定暂不办理，本人后续补齐）** | 见第 4 节决策记录 |

### 4. 三条可选路径（都需要你定，AI 不代替决策）

| 路径 | 做法 | 代价与可行性 |
|---|---|---|
| **A. 收敛为个人自用**（推荐） | 关闭公开注册，改为邀请/白名单开通；页面与协议注明「仅限受邀账号使用」；把服务定性为个人内部工具而非向境内公众提供 | 改动小（注册开关 + 文案），无需官方备案；代价是失去公开注册。**是否构成「面向境内公众提供」仍需以属地网信部门口径为准** |
| B. 维持公开注册并依法申报 | 补齐内容审核、AI 标识、未成年人与投诉机制后向属地网信办申报 | 个人主体通过率极低；且要真金白银补齐第 3 节全部差距 |
| C. 维持现状不备案 | 什么都不做 | 公开对外提供生成式 AI 服务却无备案，属明确合规风险，不建议 |

#### 决策记录

2026-12-27 人类选择：**暂不备案、按个人使用定位、保持公开访问与公开注册开放**；后续备案由运营者本人补齐。

- 不执行路径 A 的技术收口（关闭公开注册/邀请制），不动注册开关、注册页、协议与公告；对应第 5 节清单整项标记为「人类选择不做」。
- “个人使用”为运营者定位声明，与公开注册并存的认定风险由运营者承担；本文不改写为合规结论。
- 若运营者日后提交备案、或被要求整改，本文第 2–3 节的差距清单仍可直接复用。

### 5. 如果选 A，需要落地的改动清单（人类已选择暂不执行，保留备用）

> 2026-12-27 人类决定保持公开注册，本节清单**未执行**，仅作为日后收敛为受邀制时的现成方案保留。

1. 关闭公开注册：加注册开关（默认关），保留管理员开通账号能力。
2. 注册页与登录页文案：说明「受邀账号可登录，暂不开放自助注册」。
3. 用户协议新增一节：服务范围限于受邀用户、非面向公众提供。
4. 站点公告位（`site_config.announcement`）同步说明。
5. 完成后重新采集截图并由人类拍板（视觉有变化）。

### 6. 复查方式（可复现）

```bash
# 注册端点是否仍对外开放（期望：选 A 之后返回 403/404 类拒绝，而不是参数校验错误）
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://ragbase.odopen.top/api/v1/auth/register \
  -H 'origin: https://ragbase.odopen.top' -H 'content-type: application/json' \
  -d '{"email":"probe@example.com"}'

# 证书到期巡检（本项已脚本化，见 docs/archive/history.md 第 3 节）
scripts/check_tls_expiry.sh
```

### 7. 结论

- 可以立刻以「真实、可核查」的方式交付的，是**这份自评估底稿**与**证书巡检脚本**；
- 不能交付的是**备案回执**——那需要真实申报；
- 当前服务形态（公开注册 + 无内容审核 + 无 AI 标识）直接申报备案不具备条件，先按第 4 节选路径。

## 8. 批次 12 T38 生产上线与验收记录（2026-12-29）

> 授权：用户消息「T38 授权；差异已过目，修复指纹并重签」「T38 授权」。本记录只陈述实测与未完成项，不将未取证项写成已完成。

### 8.1 视觉指纹修复与重签（T35 收尾）

- `scripts/visual_fingerprint.mjs` 的 `hashFileList()` 由 `hash.toString('hex')` 修复为 `hash.digest('hex')`；`tests/unit/visual_screens_guard.test.ts` 增补源码断言与 64 位十六进制哈希功能断言。
- 在 HEAD 干净导出树 + CI 产物 `BUILD_ID=zwXV5nYCyUsByTFpa5S3b` 上重采 74/74 张（0 错 0 缺图）；用户重签 `tests/fixtures/ui/visual_signoff.json`（`2026-12-29T08:58:46Z`，指纹 `fbc23d831645a6ecb2e7b837923c9f6c8bead66351ab1c6dfa0599047731777f`）；`npm run test:visual` 通过；最终 diff 报告 74/74 不变，P0/P1/P2=0。
- 修复后首次进入 CI 同机 base-vs-head 差分，连续修复 3 个潜伏问题：base worktree 的 `node_modules` 改 `cp -al` 硬链接、base/head 服务注入 `TZ=Asia/Shanghai`、`withServer()` 返回 `fn()` 结果；随后 CI run `52489650755` 全绿。证据：`output/t35_e2e_diff_report.{json,md}`、`tmp/t35_*`。

### 8.2 生产发布与密钥轮换

- 发布脚本 `scripts/release_one_click.sh`（`SKIP_BUILD=1`）选定 CI run `52489650755`，下载 artifact `next-build` 103MB，`BUILD_ID=l8FcIIPOvh4s51L3L7tqd`；release `20261229T093052Z`；迁移 20→23（`0020_model_type_image`、`0021_drop_kb_avatar`、`0022_rerank_and_rewrite`）；4 个 unit active、health 200；日志 `tmp/t38_release_one_click.log`。
- 备份：`/opt/ragbase/shared/backups/database_20261229T093157Z.dump`（127K，`pg_restore --list` 通过）；实际恢复到临时库 `ragbase_t38_restore_check` 校验 27 张公共表、20 条迁移后删除。配置备份 `config_20261229T093157Z.env` 已 shredded。
- 轮换：原仅 `APP_ENCRYPTION_KEY`（k1）+ `SESSION_SECRET`；更新为 k2 主密钥+新 `SESSION_SECRET`，k1 暂入 `APP_ENCRYPTION_PREVIOUS_KEYS`；`rotate_model_keys` dry-run 2 条 pending/unreadable 0 → apply reencrypted 2/unreadable 0 → verify already_primary 2/pending 0/unreadable 0；移除 PREVIOUS_KEYS 后 4 units 重启 active、health 200；旧配置备份 shredded 删除，密钥未入库（`tmp/t38_rotate_{dryrun,apply,verify}.log`）。

### 8.3 生产冒烟与限流排障

- 前几轮冒烟出现检索 `embedding_fallback`（`MODEL_UNAVAILABLE`）与导入失败；从生产日志和临时库 `import_jobs.error_message` 确认上游 AMD OneClick 返回 `HTTP 429`（`Retry-After: 10`，上限 4 请求/分钟），应用直连 Embedding 返回 2048 维成功。按 4 RPM 节拍（模型调用间隔 16–45s）重跑。
- 最终冒烟 `output/t38_prod_smoke_report.json` 30/30 通过（日志 `tmp/t38_prod_smoke_run5.log`）：公网/站点配置 6 项；注册/密码登录/SMTP 接口（register 与 delete_account 204）；克隆模型并逐测（DeepSeek 14732ms、GLM 10289ms、Qwen 28740ms 均 ok；Embedding 939ms ok）；建库/上传/异步索引进度 100；混合检索 `hybrid degraded=false hit_count=1 citations=1`（1022ms）；流式问答 200/14794ms/关键字命中；回收站软删与恢复；注销与残留核验 0。
- 清理：合成账号/知识库/会话/验证码全部清除（`auth_email_codes` 按设计保留 30 天仅哈希，合成行随后删除）；生产临时脚本 `t38_admin_ops.cjs`、`embed_probe.ts`、`embed_http_probe.ts`、`dbg_query.cjs` 与 `shared/config.env.t38k2` 已删除，数据库复核 `t38-smoke-*`/`t38probe-*` 全 0；本地私有 PG 55434、Redis 6380、3121 next server 已停止，`/home/user/resign_tree`、`/home/user/t38_deploy_clone` 已删除。

### 8.4 未完成与已披露限制

- 上游 AI/Embedding/SMTP/OSS 凭据需人类在服务商控制台吊销更换；AI 无法生成真实上游 Key。
- 外部监控告警通道未配置（仅 systemd 定时器与手工健康检查）；上线后 30 分钟观察未做；SMTP 实测到接口 204，收件箱实际到达未人工确认。
- 回滚受 `0021_drop_kb_avatar` 破坏性迁移、旧 release 已 prune、k1 旧密钥已销毁限制，只能依赖 `database_20261229T093157Z.dump` 恢复库后重部署旧代码（会丢失发布后数据）。
- AMD 限流 4 RPM 未加自动 Retry-After 重试，突发时限流会导致检索降级关键词、导入快速重试失败；T36 真实评测仍待批次 10（T44/T46）推送后执行。
