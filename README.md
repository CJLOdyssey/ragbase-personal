# 个人知识库 · 公开网站

基于交互原型 `docs/prototype/ragbase_personal.html`（关于页显示 v5.0.1，单文件浏览器本地原型）重构为可公开访问的生产网站。

## 当前状态

- 阶段：工程脚手架、质量门禁、P0 数据库 schema 与迁移链、认证后端、站点配置与管理员能力、知识库与文件夹后端、资料上传/去重/私有存储抽象与资料管理 API、文档解析/清洗/分块库、模型服务/密钥加密/默认绑定与首次登录预设初始化、导入 Worker（BullMQ 队列/状态机/进度/重试/取消/Embedding 经 ModelGateway/写 chunks）与导入任务查询/重试/取消 API、分块列表/编辑/文档重建索引（stale 隐藏、向量重嵌入、原子替换与失败/取消快照恢复）、URL 导入与服务端抓取 SSRF 防护（DNS/IP 校验、重定向复验、连接固定已校验 IP、15 秒/10MB/3 跳限制、HTML 抽取）、回收站列表/恢复/彻底删除/清空、30 天到期扫描与持久化清理队列/Worker/定时脚本、混合检索与检索日志 API（关键词 FTS + CJK bigram 兜底、pgvector cosine、权重融合、阈值/TopK、Embedding 未配置/不可用降级关键词、仅本人日志与分页）、会话问答与 SSE 流式 API（会话 CRUD、run 状态机、提示词安全组装、真实 OpenAI 兼容流式对话、主模型重试/备用降级、取消/partial/failed 持久化、引用快照与动态 deleted 标记、重试与幂等重放）、长期记忆 CRUD/总开关/最近 20 条安全注入、回答反馈提交与备注修改、本人用量摘要与通用界面设置、备份导出/导入（异步任务、JSON/AES-256-GCM 加密、覆盖导入回滚与自动重建、签名下载）与账号注销（验证码校验、即时生效、会话失效、邮箱匿名化、异步清理）已落地；前端还原基准采集已完成：`scripts/capture_ui_baseline.ts`（`npm run ui:baseline`）用 Playwright 1.66.1 锁定两套确定性数据集（`tests/fixtures/ui/visual_baseline_dataset_{a,b}.json`，固定时钟 2026-12-22T12:00:00+08:00）与最终渲染 token 摘要（`tests/fixtures/ui/prototype_design_tokens.json`），采集 67 用例/284 张基准图（15 主路由×6 视口×light+forced dark=180、4 兼容别名×1440/390=8、9 空态×1440/390=18、39 组件/状态×1440/390=78）与 60 组 computed style token，输出 `output/ui_acceptance/baseline/`（`manifest.json`、`tokens.json`、`coverage.json` 与 `<route>/<viewport>/<caseId>__<theme>__<viewport>.png`，均 gitignored）；未修改原型，原型缺口（新增 P0 UI-15~17 无原型、UI-11 注销入口缺失、UI-14 假登录改造、最终固定 light 主题等）已在 manifest 与 ADR-0031 如实登记。全局壳与共享组件已落地（`src/lib/ui/{routes,api_client}.ts`、`src/components/shell/`、`src/components/ui/`、`src/app/(app)/` 与公开页 `/login`、`/privacy`、`/terms`）：受保护布局以真实会话守卫并加载设置/站点配置/最近会话，侧栏 260/64px 与 ≤980 浮层+遮罩、兼容别名跳转、账户菜单键盘焦点、Modal/Confirm/Toast/Dropdown/Pagination/Tabs/ErrorBoundary 均通过真实链路与浏览器交互验证；壳层以 T17 基准裁侧栏 diff 桌面 0.743%、移动 0.526% 达标（详见 ADR-0032 与 `docs/ui_fidelity_and_acceptance.md` 6.1）。登录/注册 UI-14 已落地（`src/app/login/`、`src/lib/ui/auth_form.ts`）：保留原型 auth-gate/auth-modal 布局骨架与 token，替换为真实邮箱验证码登录/自动注册（协议确认、60s 重发倒计时与限流锁、错误/账号停用/SMTP 失败状态、会话内可关闭站点公告、`safeNextPath` 跳转），桌面/移动 default/error 截图 diff 0.290%/0.355% 与 1.067%/1.315% 达标、关键坐标误差 0px，`tests/e2e/auth.spec.ts` 6 用例通过真实 `next start` + SMTP sink 验证登录/倒计时/停用/SMTP 失败/公告全链路（详见 ADR-0033 与 `docs/ui_fidelity_and_acceptance.md` 6.2）。首页/新对话 UI-01 已落地（`src/app/(app)/page.tsx`、`home_client.tsx`、`src/lib/ui/chat_home.ts`）：根路由接入真实知识库列表、模型绑定与 `send_mode`，保留原型欢迎区/输入区/工具栏/知识库浮层 token，未配置模型与空知识库状态真实呈现，附件改为选择本人已索引的非图片资料（最多 5 个，加载/空/错误重试齐全），发送走真实 `POST /api/v1/chat/sessions` 并在失败时保留草稿与错误 Toast，成功后以 `/chat/{id}?ask=...&attachments=...` handoff 给对话页（真实生成/无命中由 T21 消费）；桌面/移动 default、kb_popover、no_model、empty 截图 diff 0.134%/0.517%/0.407%/0.222% 与 0.086%/0.687%/0.086%/0.086% 达标、关键坐标误差 0px（详见 ADR-0034 与 `docs/ui_fidelity_and_acceptance.md` 6.3）。对话页 UI-02 已落地（`src/app/(app)/chat/[id]/page.tsx`、`chat_client.tsx`、`src/lib/ui/chat_page.ts`）：真实会话详情与 SSE 流式回答（meta/retrieval/delta/done/error）、停止/取消保留部分回答、失败/中断重试、无命中与空会话态、引用卡片/来源弹窗（聚焦 #1/对应条目、Escape/X/遮罩关闭恢复焦点、百分比一位小数）、反馈 `up/down` 映射与历史回显、附件/知识库本次 run 选择、`?ask=` handoff 自动发送后 `router.replace` 清理 URL、只读长期记忆弹窗；扩展 `ChatRunDto` 的 `thinking` 与 `memory_refs` 快照并新增迁移 `0009_add_chat_run_memory_refs`（`chat_runs.memory_refs_json`）；桌面/移动 core/sources_modal/empty/no_hit 截图 diff 0.478%/0.451%/0.321%/0.233% 与 0.833%/1.286%/0.298%/0.404% 达标（真实流式/失败态以真实 SSE 过程截图作功能证据），真实浏览器 13 项功能链路 + 12 项核心交互 + 反馈历史回显通过；长期记忆管理抽屉归 T30，官方 PostgreSQL 19 + pgvector 迁移集成测试未在本机实跑（详见 ADR-0035 与 `docs/ui_fidelity_and_acceptance.md` 6.4）。知识库列表 UI-03 已落地（`src/app/(app)/knowledge-bases/`、`src/lib/ui/kb_list.ts`）：真实知识库列表/搜索防抖/排序、创建与编辑模态框校验、单删输入名称确认软删与撤销恢复（真实 `/api/v1/trash/restore`）、批量选择/全选/顺序删除与部分失败真实计数、加载骨架/独立错误重试/空态与搜索无结果区分，无会话时 AppShell 最近列表对齐原型仅显示「还没有对话」；桌面/移动 core、empty、search_no_result、batch_selected 截图 diff 0.3889%/0.3245%/0.2914%/0.2934% 与 1.0226%/1.186%/0.8023%/1.3191% 达标，真实浏览器 11 项功能链路通过；未改后端 API/迁移，完整回收站 UI 归 T31（详见 ADR-0036 与 `docs/ui_fidelity_and_acceptance.md` 6.5）。知识库详情 UI-04 已落地（`src/app/(app)/knowledge-bases/[id]/`、`src/lib/ui/kb_detail.ts`）：真实读取知识库详情/资料列表/模型绑定，资料搜索与标签/文件夹筛选、启停、批量移动/标签/删除、新建文件夹、信息编辑、搜索配置保存全部调用真实 API；检索测试接入真实 `POST /search`（hybrid 缺 Embedding 真实降级 keyword 并显示提示），结果脚注优先展示后端 citation `token_count`（检索服务新增可空字段，缺失回退估算），导入中/失败状态真实轮询/弹窗展示，空库/无库安全；桌面/移动 5 态截图 diff 桌面 0.5660%/0.5494%/0.6388%/0.9946%/0.6355%、移动 1.1380%/0.9117%/1.3525%/0.9628%/0.9737% 全部达标，关键几何误差 ≤2px，真实浏览器 9 步功能链路通过（详见 ADR-0037 与 `docs/ui_fidelity_and_acceptance.md` 6.6）。导入向导 UI-05 已落地（`src/app/(app)/knowledge-bases/[id]/import/`、`src/lib/ui/kb_import.ts`、`src/lib/ingestion/custom_text.ts`）：本地文件/URL/自定义文本三步导入（来源→参数→预览→确认），本地上传真实进度与校验失败、重复文件弹窗支持跳过/覆盖/仍要导入并按策略重跑真实上传，自定义文本新增 `POST /documents/custom-text` 真实落库 `raw_text` 后入队、重试保留原文，URL 复用真实入队抓取；桌面/移动 7 态共 14 张截图 diff 0.3923%–0.7437% 与 0.713%–1.2435% 全部达标，真实浏览器验证本地文件落库/覆盖/自定义文本/URL 入队通过（详见 ADR-0038 与 `docs/ui_fidelity_and_acceptance.md` 6.7）。全局资料列表 UI-06 已落地（`src/app/(app)/knowledge-items/`、`src/lib/ui/knowledge_items.ts`）：跨知识库真实列表与分页（280ms 搜索防抖、请求竞态保护）、知识库/格式/索引状态/更新时间筛选、服务端全量 `summary` KPI、列表/卡片切换、重命名/标签/删除/批量删除与失败资料重试索引全部接入真实 API，无知识库时禁用导入安全提示；扩展 `GET /documents` 支持 `status=none`、`updated_after`、`q` 按资料名或知识库名匹配与 `summary`；桌面/移动 3 态共 6 张截图 diff 桌面 0.4119%/0.385%/0.3566%、移动 0.4469%/0.4466%/0.3345% 全部达标，真实浏览器功能链路通过（详见 ADR-0039 与 `docs/ui_fidelity_and_acceptance.md` 6.8）。资料详情与重建 UI-07/UI-07A 已落地（`src/app/(app)/knowledge-items/[id]/`、`src/lib/ui/knowledge_item_detail.ts`）：详情页真实读取资料与分页分块，支持搜索/清空、编辑（PATCH 文本/标签/启停）、stale→Worker 重嵌入恢复 indexed、处理中/失败只读 Toast、404、导出/下载与错误展示；重建页三步参数（系统默认 1000/64、自定义 200–4000/0–200 校验、未开放参数保留视觉但暂不提交）、数据预览（`raw_text` 复刻分块或回退现有分块并说明）、确认提交真实 `POST /documents/{id}/reindex` + 幂等键与详情 `?job=` 真实轮询，完成后显示新分块；详情 8 张与重建 6 张截图全部达标（桌面 ≤1.0%、移动 ≤1.5%），真实浏览器验证编辑/重建/幂等/隔离通过（详见 ADR-0040 与 `docs/ui_fidelity_and_acceptance.md` 6.9）。模型服务 UI-08 已落地（`src/app/(app)/ai-services/`、`src/lib/ui/ai_services.ts`、`src/lib/ui/provider_brand_glyphs.ts`、`src/components/model/provider_brand_icon.tsx`）：Cherry Studio 式主从页面真实接入 `/model-services`、`/models`、`/model-bindings` 与 `/model-services/{id}/test`，覆盖 10 个供应商预设与“最多展示 5 个 + 更多”卡片、服务/模型添加编辑删除、chat/embedding/fallback_chat 真实绑定、真实连接测试与测试中/成功/失败状态、密钥仅显示尾号、绑定中被 409 阻止的停用/删除内联提示、未配置及移动端列表/详情返回；桌面/移动 4 态共 8 张截图 diff 0.8126%/0.8066%/0.6787%/0.6319% 与 0.1033%/1.4710%/1.4276%/1.4820% 全部达标，关键几何误差 0px，真实浏览器 13 步功能链路通过（详见 ADR-0041 与 `docs/ui_fidelity_and_acceptance.md` 6.10）。用量统计 UI-08A 已落地（`src/app/(app)/usage/`、`src/lib/ui/usage_page.ts`）：`/usage` 默认 30d 真实调用 `/api/v1/usage/summary`，展示四张统计卡片与按场景/模型聚合明细（响应新增 `breakdown`，同用户同窗口、按最近调用倒序，不返回逐条事件或他人数据），支持 24h/7d/30d 窗口切换、加载骨架、错误重试、空态三卡片与「发起对话」跳首页、清除入口明确暂未开放且不删数据；侧边栏 `/usage` 归属「模型服务」激活态；桌面/移动 core/empty 共 4 张截图 diff 0.4273%/0.5931% 与 0.8819%/1.3419% 全部达标，关键几何最大误差 1px，真实浏览器 15/15 验证通过（详见 ADR-0042、`docs/ui_fidelity_and_acceptance.md` 6.11 与 `docs/testing_standards.md` 6.11）。通用设置与关于页 UI-09/UI-12 已落地（`src/app/(app)/settings/general/`、`src/app/(app)/about/page.tsx`、`src/lib/ui/settings_general.ts`）：`/settings/general` 复用真实 `GET/PATCH /api/v1/settings/general` 渲染发送方式、减少动态效果、真实导航 badge 与底部保存栏，主题按钮草稿即时预览且离开页面恢复已保存主题，保存失败保留草稿与服务端值并展示真实错误，成功 Toast 并持久化；`/about` 版本取自 `APP_VERSION`、标题/备案/协议链接来自站点配置（仅安全 HTTPS 链接且新窗口 `noopener noreferrer`），能力文案按真实服务端实现改写并保持原型行数/几何；设置 8 张与关于 4 张截图 diff 全部达标（设置桌面 0.2512%–0.4479%、移动 0.4788%–1.1769%；关于桌面 0.5259%/0.6133%、移动 1.3541%/1.3541%），关键几何误差 0px，真实浏览器 26/26 验证通过（详见 ADR-0043、`docs/ui_fidelity_and_acceptance.md` 6.12 与 `docs/testing_standards.md` 6.12）。长期记忆 UI-10 已落地（`src/app/(app)/settings/memory/`、`src/lib/ui/memories.ts`）：`/settings/memory` 服务端读取真实记忆/总开关/回收站数量，支持总开关、推荐标签、1–500 字符校验、真实增删改与逐条清空，列表按服务端顺序展示启用/停用与相对时间，删除/清空真实软删除进入回收站并同步 badge，所有写操作使用同步门闩并在失败/部分失败时保留草稿与剩余项、如实展示错误；6 状态截图 diff 达标（桌面 0.2326%/0.2566%/0.2326%，移动均 0.2786%，关闭态以同条件活原型补充对照），关键几何最大误差 0.02px，真实浏览器 18/18 验证通过（详见 ADR-0044、`docs/ui_fidelity_and_acceptance.md` 6.13 与 `docs/testing_standards.md` 6.13）。数据与回收站 UI-11 已落地（`src/app/(app)/settings/data/`、`src/lib/ui/data_backup.ts`、`src/lib/data/overview.ts`）：`/settings/data` 真实读取统计/存储/配额/回收站/最近导出与活跃任务，标准与加密备份导出/导入接入真实异步任务、幂等键、密码确认、覆盖确认 `overwrite=true`、真实状态轮询与签名下载，错密码/损坏文件可读并保留数据，导入成功提示排队重建索引；回收站支持四类资源恢复、单/批量彻底删除与清空（破坏操作二次确认说明影响）；底部危险卡不伪造原型无后端 API 的「重置本地数据」，改为真实注销账号两步确认+邮箱验证码并跳登录；8 张桌面/移动截图 diff 全部达标（桌面 0.1974%–0.8710%、移动 0.4278%–1.2963%），真实浏览器验证真实 Worker 导出/导入/下载、错误路径、回收站与注销全链路通过（详见 ADR-0045、`docs/ui_fidelity_and_acceptance.md` 6.14 与 `docs/testing_standards.md` 6.14）。站点管理 UI-15 与隐私政策/用户协议/备案 UI-16/17 已落地（`src/app/(app)/admin/site-config/`、`src/lib/ui/site_config.ts`、`src/components/ui/public_footer.tsx`、`src/components/ui/public_policy_page.tsx`、`src/lib/site_config/public_page.ts`、`/privacy`、`/terms`、`/about`、`/login`）：仅当前管理员（role 且命中当前 `ADMIN_EMAILS`）可见「站点配置」菜单并访问管理页，非管理员菜单隐藏、页面显示无权限、API 返回 403；管理页复用设置页壳层与卡片，真实接入 `PATCH /api/v1/admin/site-config` 与 `POST /api/v1/admin/site-config/logo`（PNG/JPG/WebP/SVG ≤2MB 消毒落盘），支持站点名、Logo/Favicon 地址、ICP 备案号、协议地址与全站公告，客户端镜像服务端边界拦截危险 URL/控制字符且失败保留草稿并展示真实错误；公开页脚在配置有效时展示 ICP 外链与站内协议链接，`/privacy`、`/terms` 动态读取站点配置并展示当前真实数据处理/服务边界说明（明确标注正式文本待运营方确认、上线前发布，不构成最终法律文本），`/login`、`/about` 同步应用安全 Favicon 与协议/备案入口；无原型新页面按现有设置页/公开页 token 自检，1440×900/390×844 无横向溢出，真实浏览器验证管理员保存/上传持久化、非管理员隔离、失败恢复与协议页/页脚/登录页联动通过（详见 ADR-0046、`docs/ui_fidelity_and_acceptance.md` 6.15 与 `docs/testing_standards.md` 6.15）。正式隐私政策/用户协议文本与 ICP 备案主体/备案号仍待运营方提供后由管理员填入配置。T33 响应式、全局状态与视觉总收口已完成：新增应用内 404 稳定页（`src/app/(app)/not-found.tsx` 与 `.not-found-*` 样式，复刻原型文案与返回入口，替换 Next 默认英文 404）；真实浏览器以独立验收账号完成 19 条路由 × 5 视口（1440×900/1280×800/760×900/390×844/360×780）共 95 次渲染、23 个弹窗/菜单/面板/侧栏状态与 8 次兼容别名跳转审计，覆盖长站点名/长公告/长知识库名/长文档名/长记忆/长对话与引用等极值，全部无横向溢出、无越界元素、无文本裁切、无 console/pageerror（仅预期 404 资源日志）；汇总 T18–T32 逐页 diff 全部达标（桌面最高 0.871%/合规掩码后 0.52%，移动最高 1.482%/合规掩码后 1.354%），登录与关于页 UI-17 合规新增以批准区域掩码复核且掩码外差异在阈值内，UI-15/16 无原型基准按 token 自检与几何验收，P0/P1=0、P2 四条登记（详见 ADR-0047、`docs/ui_fidelity_and_acceptance.md` 6.16、`docs/testing_standards.md` 6.16 与 `output/t33_ui_closure_report.json`）。其余页面正文仍为「暂未开放」占位，下一阶段进入 T34。
- 认证全栈改造（2026-12-24）：在既有站点骨架上将 UI-14 升级为 DeepSeek 式白底极简三页——`/login` 支持密码登录与已注册邮箱验证码登录（未知邮箱不自动建号并内嵌引导注册）、`/register` 开放注册（邮箱+验证码+12–128 位密码，单事务创建用户与 credential 账号并自动登录）、`/forgot` 两步重置（未登录忘记密码与通用设置“修改登录密码”共用，验证码→10 分钟 HttpOnly/SameSite=Strict 重置票据→新密码，成功后撤销全部会话且不自动登录）；新增迁移 `0010_add_auth_email_codes`（`auth_email_codes` 表与 4 个索引，记录 30 天清理）与对应错误码/限流/失败计数/审计日志；用户菜单不新增菜单项（退出登录回 `/login?logout=1` 显示反馈），注销仍走 `/settings/data` 并回 `/login?deleted=1`，业务 API 401 与受保护布局统一回 `/login?next=...`；隐私政策与用户协议同步开放注册、密码哈希、验证码用途与重置票据口径。认证集成（14/14）、迁移集成（4/4）与认证 E2E（7/7）、全流程 E2E（1/1）已在本地对生产同构 PostgreSQL 19 + pgvector 1.0.0 + Redis 实跑通过；全量 Vitest 仍由远程 CI 执行。
- 原型：`docs/prototype/ragbase_personal.html`，仅作为页面、交互和文案基线，不作为生产实现。
- 开发环境：本机云主机 `vm`，Node.js `22.24.0`，npm `10.9.9`；本地 PostgreSQL `19.0` + pgvector `1.0.0`、Redis `8.12.2`、Playwright `1.66.1` + Chromium 已就绪。
- 工程脚手架：Next.js `16.5.3`、React `19.3.1`、TypeScript `7.1.2`、Tailwind CSS `4.3.5`、ESLint、Prettier、Vitest、Pino、Zod 已落地并锁定精确依赖；`npm run build` 与 `GET /api/v1/health` 已验证。
- 数据库基线：Drizzle schema `src/lib/db/schema/` 与迁移链 `src/lib/db/migrations/` 已建立（`0000_enable_pgvector`、`0001_init_schema`、`0002_add_updated_at_triggers`、`0003_auth_tables`、`0004_auth_updated_at_triggers`、`0005_fix_collections_parent_name_unique`、`0006_add_idempotency_response_json`、`0007_add_import_jobs_reindex_snapshot`、`0008_create_cleanup_jobs`），创建 26 张表（21 张 P0 业务表 + 4 张认证/注销验证码表 + `cleanup_jobs` 清理任务表）、52 个显式索引（含 `halfvec(2048)` + HNSW 与 GIN 全文索引）与 20 个 `updated_at` 触发器；认证后端（Better Auth emailOTP + 会话、SMTP 适配、Redis 限流与错误映射）、站点配置/管理员能力（公开站点配置、管理员 PATCH 与审计、Logo 上传与本地/OSS 适配、账号停用恢复脚本）、知识库/文件夹 API（列表/创建/详情/编辑/删除/恢复、分页搜索、配额、跨用户 404、软删除级联与恢复、同父目录重名约束）及资料上传与管理 API（multipart 上传、格式/魔数校验、reject/skip/overwrite/keep 去重、配额、私有对象存储本地/OSS 适配、`/documents` 列表/详情/编辑/删除/批量、幂等键）已落地，详见 `docs/data_dictionary.md` 第 9 节与 `docs/development_task_queue.md`。文档解析/清洗/分块库（`src/lib/ingestion/document_parser.ts`、`chunking.ts`、`text_cleaning.ts`、`html_extraction.ts`、`markdown_extraction.ts`）支持 TXT/MD/CSV/JSON/HTML/PDF/DOCX/PPTX/XLSX、页面/幻灯片/工作表/标题 metadata、默认 1000 字符分块与 64 字符重叠及可识别 `IMPORT_FAILED` 解析错误，合成 fixture 位于 `tests/fixtures/`。说明：T06 真实阿里云 OSS 尚未联调（缺测试 Bucket/RAM），本地以真实文件适配器验证；T07 解析/分块库与 T11 URL 抓取/SSRF 已通过定向测试；OCR 与自定义文本导入尚未落地，仍按后续任务推进。模型服务模块（`src/lib/model/` 与 `/api/v1/model-services`、`/api/v1/models`、`/api/v1/model-bindings`）支持服务商/模型 CRUD、AES-256-GCM 加密与尾号脱敏、连接测试（默认 30 秒单次探测）、默认/备用绑定（数据库即时生效）、引用停用/删除保护与首次登录预设初始化；真实 AMD 主对话/Embedding 与天翼 AI 备用对话连接测试均已完成脱敏实测（见 `docs/testing_standards.md` 与 ADR-0022）。导入 Worker（`src/lib/ingestion/queue.ts`、`import_processor.ts`、`import_worker.ts`、`import_jobs.ts`、`src/lib/model/gateway.ts`、`src/workers/import_worker.ts` 与 `/api/v1/import-jobs/{id}` 查询/重试/取消）通过真实 BullMQ + Redis 实现最多 3 次尝试（500ms/1500ms 退避）、手动重试、取消中止上游、恢复扫描与 2048 维 chunks 原子写入；图片仅存档；真实 AMD Embedding 经 Worker 脱敏探针 `ok=true`（见 ADR-0023 与 `docs/testing_standards.md`）。分块与重建索引模块（`src/lib/ingestion/{chunks,reindex}.ts` 与 `/api/v1/documents/{id}/chunks`、`/api/v1/documents/{id}/reindex`、`/api/v1/chunks/{id}`）支持分块严格编辑、stale 排除检索、后台单块向量重建、文档全量重建幂等创建、成功原子替换及失败/取消按 `import_jobs.reindex_snapshot_json` 恢复原状态，并覆盖跨用户 404 与活动任务冲突（见 ADR-0024 与 `docs/testing_standards.md`）。URL 导入模块（`src/lib/ingestion/{url_policy,url_fetcher,url_import}.ts` 与 `/api/v1/knowledge-bases/{kbId}/documents/import-url`）支持 1–10 个 URL 批量创建幂等任务、协议/凭证/本机与内网字面量校验、逐跳 DNS 公网校验与连接固定已校验 IP、重定向复验、15 秒总预算、10MB 响应体上限、HTML 类型/反爬/登录墙识别及 `URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT` 异步错误码（见 ADR-0025 与 `docs/testing_standards.md`）。回收站模块（`src/lib/trash/` 与 `/api/v1/trash`、`/restore`、`/purge`、`/empty`）支持四类顶层条目列表与计数、恢复（资料缺失向量分块转 stale、会话保留 runs、记忆保留 enabled）、事务内物理删除资料/会话/记忆数据库记录、知识库 `deleting` 异步清理、30 天幂等到期扫描，以及持久化 `cleanup_jobs` + BullMQ `ragbase-trash-cleanup` Worker 的 OSS/数据库清理、3 次尝试（500ms/1500ms 退避）、失败重置重试与 queued 补投；说明：T12 真实阿里云 OSS 清理尚未联调（本地以真实私有文件存储适配器验证），全量 Vitest 交远程 CI（见 ADR-0026 与 `docs/testing_standards.md`）。混合检索与检索日志模块（`src/lib/retrieval/` 与 `POST /api/v1/knowledge-bases/{kbId}/search`、`GET /api/v1/retrieval-logs`）支持严格请求校验、显式同源 Origin、本人 active 知识库归属校验（跨用户/删除 404）、只检索未删除/启用/已索引资料与分块、Latin 整词 + CJK bigram 关键词覆盖率与 FTS/bigram 双路径候选、`pgvector` cosine 向量候选、可配置权重归一融合、含边界阈值与稳定排序 TopK、无命中 `answer_type=no_hit` 且不调用对话模型、混合模式 Embedding 未配置/不可用时降级关键词（显式 vector 返回 503）、每次成功检索写入不含正文快照的 `retrieval_logs` 摘要；未新增迁移、依赖、环境变量或错误码（见 ADR-0027 与 `docs/testing_standards.md`）。会话问答与 SSE 流式模块（`src/lib/chat/{validation,prompts,service,sse}.ts`、`src/lib/model/{chat_client,pricing}.ts` 与 `/api/v1/chat/sessions`、`/chat/sessions/{id}`、`/chat/sessions/{id}/runs`、`/chat/runs/{id}/retry`）支持会话列表分页/创建/详情/重命名/软删除与跨用户 404、会话知识库默认范围（省略 `kb_ids` 沿用会话、显式 `[]` 不使用知识库）、附件严格归属/类型/就绪校验（最多 5 个文本附件，图片 400、未就绪 409）、会话行锁并发单活跃 run（冲突 409）、真实混合检索复用与无命中固定拒答（不调模型、不写用量、写检索日志）、固定系统约束 + 不可信资料/附件分隔块 + 历史轮次的 Token 预算提示词组装、真实 HTTP OpenAI 兼容 SSE 客户端（15 秒首字超时、120 秒阶段总预算、主模型最多 3 次尝试与 500ms/1500ms 退避、仅网络/超时/429/5xx 重试、仅未输出有效内容时切换有效 `fallback_chat` 并标记 `provider_fallback`、4xx 不重试不降级、`reasoning_content` 单独保存 `thinking`）、`meta→retrieval→delta*→done/error` 与 `[DONE]` 协议、取消持久化 `cancelled` 并返回 done、流中失败持久化 `partial`、无输出失败 `failed`、引用编号过滤与快照（资料删除后动态标记 `document_deleted`）、重试创建新 run 原 run 不变、`Idempotency-Key` 24 小时重放/冲突与每次尝试 `usage_events`（未核验单价估算为 0）；真实 AMD 主对话与天翼备用对话已使用 `config/.env.local` 中现有有效 Key 完成真实 SSE 流式探针（`stream_options.include_usage` 兼容并返回真实 usage；AMD 主对话存在间歇 429，冷却后成功；证据见 `output/t14_real_*`），服务层重试/降级编排仍由本地真实 HTTP SSE 测试替身覆盖，未执行真实主→备降级端到端；未新增迁移、依赖或环境变量（见 ADR-0028 与 `docs/testing_standards.md`）。长期记忆、反馈、用量与通用设置模块（`src/lib/memory/`、`src/lib/chat/feedback_{validation,service}.ts`、`src/lib/usage/summary.ts`、`src/lib/settings/general.ts` 与 `/api/v1/memories`、`/memories/{id}`、`/memory-settings`、`/chat/runs/{id}/feedback`、`/feedbacks`、`/feedbacks/{id}`、`/usage/summary`、`/settings/general`）支持记忆严格校验（1–500 字符）、用户行锁下 `QUOTA_MAX_MEMORIES`（默认 200，1–5000）配额、跨用户/已删除统一 404、软删除释放名额、总开关与最近 20 条按 `updated_at DESC, id DESC` 过滤，记忆作为固定 `system` 之后的独立 `user` 消息在 `<long_term_memory>` 分隔块内注入并转义尖括号、受 1,500 token 预算整条截断且仅注入时记 `chat.memory_injected`（run_id/count）；反馈仅允许本人基于本人 run 快照提交（服务端保存 question/answer、`status=pending`、`note` ≤1000 且空白归一 null），列表仅本人分页，`PATCH /feedbacks/{id}` 严格只允许改 `note`；用量摘要仅聚合本人 `usage_events` 的 `24h/7d/30d` 滚动窗口（requests 含失败、成本 6 位/延迟 2 位/错误率 4 位、无记录为 0）；通用设置默认 `theme=light/font_size=14/send_mode=enter/accent=blue/reduce_motion=false`，缺失自动补齐，PATCH 严格部分更新并在单事务原子保存，失败保留原值，`accent` 按 DB CHECK 限定 `indigo/blue/teal/violet/rose`；用户自助操作不写 `audit_logs`，不记录记忆正文/反馈备注/问题回答/用量明细；新增配置 `QUOTA_MAX_MEMORIES` 与错误码 `FEEDBACK_NOT_FOUND`/`MEMORY_NOT_FOUND`/`MEMORY_LIMIT_EXCEEDED`，未新增迁移、表、依赖或队列（见 ADR-0029 与 `docs/testing_standards.md`）。备份导出/导入与账号注销模块（`src/lib/backup/`、`src/lib/account/deletion.ts` 与 `/api/v1/backups`、`/backups/{id}`、`/backups/{id}/download`、`/backups/import`、`/account/delete`）支持仅本人任务分页与幂等/单活跃任务约束、JSON 标准备份脱敏范围与 `include_trash`、PBKDF2-HMAC-SHA256 600,000 次 + AES-256-GCM 加密信封（密码仅密文暂存并终态清除）、BullMQ `ragbase-backup` Worker（`npm run worker:backup`）异步处理与 queued 补投、900 秒 HMAC 签名附件下载、同步验密后异步覆盖导入（新 UUID 全量引用重映射、旧 OSS 对象 `cleanup_jobs` 清理、分块 stale 无向量、按 embedding 绑定自动重建、事务失败整体回滚 `BACKUP_IMPORT_FAILED`）、`delete_account` 验证码校验后即时注销（删除个人数据与备份对象、用户行匿名化并释放邮箱、知识库 `deleting` + 异步清理、`account.delete` 审计）；未新增迁移、表、依赖或环境变量（见 ADR-0030 与 `docs/testing_standards.md`）。
- 正式域名：`odopen.top` 的二级子域名待定，代码禁止写死域名，统一读取 `PUBLIC_BASE_URL`。
- 公开上线：需要隐私政策、用户协议、ICP 备案信息展示和合规确认。

## 产品范围

公开网站，个人用户注册后拥有自己的个人工作区，核心能力：

1. 邮箱验证码登录、会话管理、账号注销。
2. 个人知识库：创建、编辑、删除、文件夹、标签、回收站。
3. 资料导入：本地文件、网页 URL、自定义文本、批量导入、异步解析与索引。
4. 检索与问答：关键词 / 向量 / 混合检索，引用回链，多知识库联合检索，SSE 流式回答。
5. 模型服务：供应商、模型、默认绑定、连接测试、用量与成本统计。
6. 长期记忆、会话搜索、回答反馈、数据备份与恢复、站点 Logo 与品牌配置。
7. 用量统计、检索日志和质量观察仅用户本人可见；管理员默认不可浏览用户私人内容，P0 管理员仅可修改站点配置并记录审计。

企业版原型中的团队协作、管理员用户列表、企业预置锁定等能力不进入个人版 P0。

## 技术栈基线

版本于 2026-12-22 通过 npm registry 与官方发布页核对锁定；开发时写入 `package.json` 并提交 lockfile，禁止使用浮动版本。

| 层级 | 选型 | 版本 |
|---|---|---|
| 运行时 | Node.js | 22.24.0 |
| 全栈框架 | Next.js App Router | 16.5.3 |
| UI | React / TypeScript | 19.3.1 / 7.1.2 |
| 样式 | Tailwind CSS | 4.3.5 |
| 数据库 | PostgreSQL + pgvector + Drizzle ORM | PostgreSQL 19.0 / pgvector 1.0.0 / Drizzle 0.45.4 |
| 缓存与队列 | Redis + ioredis + BullMQ | Redis 8.12.2 / ioredis 6.2.0 / BullMQ 6.9.0 |
| 反向代理 | Nginx stable | 1.30.9 |
| 认证 | Better Auth（emailOTP 插件 + 会话管理） | 1.7.31 |
| AI 接入 | Vercel AI SDK | 7.1.17 |
| 校验 | Zod | 4.6.7 |
| 对象存储 | 阿里云 OSS（ali-oss） | 6.23.0 |
| 邮件 | 阿里云 SMTP（Nodemailer） | 10.6.10 |
| 文档解析 | pdfjs-dist / mammoth / officeparser / tesseract.js | 6.5.438 / 1.13.1 / 8.9.1 / 7.0.0 |
| 日志 | Pino | 10.4.0 |
| 测试 | Vitest / Playwright | 5.1.2 / 1.66.1 |

说明：PDF、DOCX、PPTX、XLSX、图片等解析在生产环境由服务端异步任务执行；不把 API Key、文件解析和向量检索放在浏览器。`Qwen3-Embedding-8B` 实测支持 `dimensions=2048`；P0 固定 2048 维并使用 `halfvec(2048)` + `halfvec_cosine_ops` HNSW（`vector` 的 HNSW 最多 2000 维、`halfvec` 最多 4000 维；默认 4096 维不能建 HNSW）。

TypeScript 类型检查使用 `typescript@7.1.2`（npm 别名 `@typescript/native`）；因 `typescript-eslint@8.77.0` 尚不支持 TypeScript 7 编译器 API，`typescript` 包说明符按官方 side-by-side 方案别名到 `@typescript/typescript6@6.0.3`，仅供 ESLint/Next 读取 API，不降低 `tsc` 版本；记录见 ADR-0014。

### 版本基线与与时俱进规则

- 2026-12-22 核验结果：文档表内 npm 包版本均等于 npm registry 当前 `latest`；PostgreSQL 19.0（官方 2026-11-19 发布）、pgvector 1.0.0（官方 2026-12-08 发布）、Redis 8.12.2、Nginx stable 1.30.9（官方 2026-12-09 发布）。
- 每次进入新里程碑、每月第一周、发布前，以及收到安全公告时，必须重新核对 npm registry、PostgreSQL/Redis/pgvector/Nginx 官方发布页与安全公告。
- 升级流程：读官方 release notes 与安全说明 → 评估兼容性、迁移与回滚 → 更新对应文档 → 改锁文件与部署镜像 → 跑定向测试 → 记录升级日期、版本、来源和结论。
- 禁止直接使用 `latest` 标签、禁止把未核验的版本写成“最新”、禁止静默升级。开发环境、测试环境、生产环境必须使用同一锁定版本。

## 已实测的模型服务

以下结果于 2026-12-22 在本机云主机实测；密钥只写服务器环境变量，不在仓库或文档中出现。

| 用途 | Base URL | 模型 | 实测 |
|---|---|---|---|
| 对话主模型 | `https://developer.amd.com.cn/radeon/api/v1` | `DeepSeek-V4.1-Flash` | `/chat/completions` 200，回复 OK；2026-12-22 真实 SSE 流式探针成功并返回 usage（首事件约 2.8–9.9 秒；存在间歇 429，冷却后成功） |
| Embedding | `https://developer.amd.com.cn/radeon/api/v1` | `Qwen3-Embedding-8B` | `/embeddings` 200，返回向量 |
| 对话备用模型 | `https://api-maas.teleai.com.cn/v1` | `Xing4.1-Preview` | `/chat/completions` 200，回复 OK；2026-12-22 真实 SSE 流式探针成功并返回 usage（首事件约 0.4 秒、首内容约 0.8–1.6 秒），默认带 `reasoning_content` |

- 不启用 Rerank：AMD 模型列表未发现重排模型，采用向量分数 + 关键词分数融合。
- 模型名、地址和调用细节见 `docs/ai_rag_and_model_spec.md`。
- 两套密钥已在历史对话中出现，上线前应轮换；新密钥只写入 `config/.env.local`。

## 文档索引

正式开发规范共 19 份；另有本 README、`AGENTS.md` 和 `docs/development_task_queue.md`（执行队列，不计入正式规范）。规范之间按主题单一事实源，变更规则见 `docs/documentation_and_decision_records.md`。

| 文件 | 用途 |
|---|---|
| `README.md` | 项目总览、运行与文档索引 |
| `AGENTS.md` | AI 编码规则、禁止事项与完成标准 |
| `docs/prd_personal.md` | 个人版 PRD、范围、流程和成功标准 |
| `docs/business_rules_and_states.md` | 业务规则、状态流转、计数和删除关联 |
| `docs/data_dictionary.md` | 数据实体、字段约束、索引和迁移 |
| `docs/api_contract.yaml` | OpenAPI 3.1 接口契约 |
| `docs/api_design_and_error_catalog.md` | API 设计规则、错误响应与稳定错误码目录 |
| `docs/architecture_and_deployment.md` | 架构、模块、部署、备份与可观测性 |
| `docs/ai_rag_and_model_spec.md` | 模型接入、RAG、提示词、评测与成本 |
| `docs/security_privacy_compliance.md` | 权限、安全、隐私、备案与合规 |
| `docs/test_acceptance_and_runbook.md` | 测试验收、发布回滚与运维手册 |
| `docs/ui_fidelity_and_acceptance.md` | 前端界面还原规范、截图 diff 与逐页视觉验收 |
| `docs/git_workflow.md` | 分支、提交、PR、标签、热修复与外部标识规则 |
| `docs/coding_standards.md` | 目录、命名、TypeScript、Next.js/React、后端与注释规范 |
| `docs/configuration_and_secrets_standard.md` | 环境变量目录、启动校验与密钥生命周期 |
| `docs/testing_standards.md` | 测试分层、测试数据、mock 边界与本地/CI 验证 |
| `docs/database_change_standards.md` | 数据库迁移、兼容演进、查询/事务与向量索引规则 |
| `docs/ci_cd_and_release_standard.md` | CI 门禁、必需检查、发布流程、版本与回滚 |
| `docs/observability_and_logging_standard.md` | 日志字段、脱敏、审计事件、指标、告警与保留期 |
| `docs/documentation_and_decision_records.md` | 文档维护、冲突处理、ADR 流程与已接受决策 |
| `docs/dependency_and_license_policy.md` | 依赖版本、升级步骤、漏洞处理与许可证策略 |
| `docs/development_task_queue.md` | 定时开发任务队列、逐项验收、人类操作与进度记录 |

依赖许可证清单与复核证据：`docs/dependency_license_report.md`（生成于 2026-12-22，653 个第三方条目，0 个未批准；属于审计报告而非正式规范，规则见 `docs/dependency_and_license_policy.md` 与 ADR-0015）。

RAG 能力基准与差距对照（**参考基准，非正式规范，不计入上述 19 份**，按 GB/Z 253—2026 逐条取证）：

| 文件 | 内容 |
|---|---|
| `docs/rag_capability_2026/rag_required_capabilities_2026.md` | 「应」级必备条款基准与本项目实现对照（唯一来源） |
| `docs/rag_capability_2026/rag_recommended_capabilities_2026.md` | 「宜」级推荐条款基准、2026-12 前沿增量与本项目对照（唯一来源） |

## 目录结构

```text
.
├── README.md
├── AGENTS.md
├── .gitignore
├── docs/
│   ├── prd_personal.md
│   ├── business_rules_and_states.md
│   ├── data_dictionary.md
│   ├── api_contract.yaml
│   ├── api_design_and_error_catalog.md
│   ├── architecture_and_deployment.md
│   ├── ai_rag_and_model_spec.md
│   ├── security_privacy_compliance.md
│   ├── test_acceptance_and_runbook.md
│   ├── ui_fidelity_and_acceptance.md
│   ├── git_workflow.md
│   ├── coding_standards.md
│   ├── configuration_and_secrets_standard.md
│   ├── testing_standards.md
│   ├── database_change_standards.md
│   ├── ci_cd_and_release_standard.md
│   ├── observability_and_logging_standard.md
│   ├── documentation_and_decision_records.md
│   ├── dependency_and_license_policy.md
│   ├── development_task_queue.md
│   ├── rag_capability_2026/
│   │   ├── rag_required_capabilities_2026.md
│   │   └── rag_recommended_capabilities_2026.md
│   └── prototype/
│       └── ragbase_personal.html
├── config/
│   └── .env.example
├── assets/logo/
├── src/
├── scripts/
├── tests/
├── tmp/
└── output/
```

## 本地开发（代码阶段开始后）

```bash
cp config/.env.example config/.env.local   # 填入本机密钥，禁止提交
npm ci
npm run dev
```

已建立的 npm 脚本：`dev`、`build`、`start`、`lint`、`typecheck`、`format`、`format:check`、`config:check`、`db:migrate`、`worker:import`（导入 Worker 独立进程，加载 `config/.env.local` 或 `CONFIG_ENV_FILE`）、`worker:cleanup`（回收站清理 Worker 独立进程）、`worker:backup`（备份导出/导入 Worker 独立进程）、`trash:cleanup`（30 天到期扫描、重置 failed 清理任务并补投 queued 任务，可由外部 cron/systemd timer 每日执行）、`test:unit`、`test:integration`、`license:check`、`license:report`、`ui:baseline`（原型界面基准采集脚本，Playwright 1.66.1；本地 `PLAYWRIGHT_BROWSERS_PATH` 缺失时脚本自动回退 `~/.cache/ms-playwright`）、`test:e2e`（Playwright 真实浏览器 E2E，含认证与全流程）、`test:visual`（T17 基准完整性与收口状态校验）。E2E 失败证据输出到 gitignored `output/playwright_artifacts/`，流程后执行 `npx tsx scripts/generate_e2e_summary_report.ts` 生成逐页截图 diff 汇总报告 `output/t35_e2e_diff_report.{json,md}`。

### 本机依赖服务（2026-12-28 重建，apt 不可用时的源码路径）

云主机 apt 源返回 503，PostgreSQL / Redis 均以源码编译落地，版本与锁定基线一致：

```bash
# 1) PostgreSQL 19.0（需 bison + flex；两者也由源码装到 /usr/local）
./configure --prefix=/opt/pg19 --without-readline --without-zlib --without-icu && make -j2 && make install
make -C contrib install                      # pg_trgm 等迁移依赖的扩展

# 2) pgvector 1.0.0 指向 PG19
make PG_CONFIG=/opt/pg19/bin/pg_config && make PG_CONFIG=/opt/pg19/bin/pg_config install

# 3) 初始化并启动（端口/套接字与 DATABASE_URL 对齐）
/opt/pg19/bin/initdb -D ~/pgdata19 -U ragbase --auth-local=trust --auth-host=md5 -E UTF8
/opt/pg19/bin/pg_ctl -D ~/pgdata19 -o "-p 55432 -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/pg55432.log start
/opt/pg19/bin/psql -h /tmp -p 55432 -U ragbase -d postgres -c "SET password_encryption='scram-sha-256'; ALTER USER ragbase PASSWORD '<DATABASE_URL 中的口令>';"
/opt/pg19/bin/createdb -h /tmp -p 55432 -U ragbase ragbase
# pg_hba.conf 的 md5 改 scram-sha-256 后 reload

# 4) Redis 8.12.2（口令与 REDIS_URL 对齐）
make -j2 MALLOC=libc
./src/redis-server --port 6379 --bind 127.0.0.1 --requirepass '<REDIS_URL 中的口令>' --daemonize yes --dir /tmp --save "" --appendonly no
```

`next dev` 在本机不可用（CSP `script-src 'self' 'unsafe-inline'` 不含 `unsafe-eval`，React Refresh 无法执行 → 页面停在骨架屏）。本地预览必须 `npm run build` 后 `next start -p 3121`，且启动前先 `set -a; . ./config/.env.local; set +a`（否则 `ConfigValidationError`）。

数据库迁移（读取 `config/.env.local` 或 `CONFIG_ENV_FILE` 指定的非生产配置，校验 PostgreSQL 19 与 pgvector 1.0.0，可重复执行）：

```bash
npm run db:migrate
```

数据库集成测试需要独立测试库，数据库名必须包含 `test` 且管理员已安装 `vector` 扩展；`TEST_DATABASE_URL` 不可指向开发库或生产库：

```bash
export TEST_DATABASE_URL="$(node -e "process.loadEnvFile('config/.env.local'); const u=new URL(process.env.DATABASE_URL); u.pathname='/ragbase_test'; process.stdout.write(u.toString())")"
npm run test:integration
```

迁移回滚/前滚与验证说明见 `docs/database_change_standards.md` 第 9 节；已落地索引、约束与外键行为见 `docs/data_dictionary.md` 第 9 节。

`config:check` 与本地 `next dev` 读取 `config/.env.local`（仅非生产环境）；生产环境只从进程环境读取，缺少必填配置或跨字段校验失败时在 `next start` 阶段拒绝启动且不打印配置值。

## AI 评测

- 评测集：`tests/fixtures/ai_eval_v1.json`（AI 生成、完全虚构脱敏，10 份资料与 40 条问题，覆盖直接命中、跨文档、长文档、资料冲突、格式噪声、提示词注入与无命中）。
- 执行：`npm run eval:ai -- --output=output/eval_v1.json`。脚本 `scripts/run_ai_evaluation.ts` 在真实 PostgreSQL、Redis、AMD Embedding、AMD 主对话与天翼备用对话上复用现有检索和 SSE 服务链路，临时评测用户及数据在 `finally` 中清理；只读取受控 `config/.env.local`，不输出密钥。
- v1 实测记录（2026-12-23）：无命中拒答 100%、Top5 命中 100%、有用性自动代理 85.29%、流式失败率 0%；自动引用代理 88.24% 与主模型首包 P95 14994ms 未达门槛。运行期间 AMD Embedding 限流导致 18/40 次检索降级关键词、主对话 429/超时导致 16/34 条回答切换备用；报告 `output/eval_v1.json`、人工抽检清单 `output/eval_v1_review.md` 与人工抽检汇总 `output/eval_v1_human_audit_summary.md` 均 gitignored；人类于 2026-12-23 接受评测集 v1、不要求修订并完成 40 条逐条抽检：人工引用准确率 97.50%（39/40）、有用性 87.50%（35/40），无命中 6/6 正确拒答，自动代理分数与首包延迟未达标原因继续保留，T36 已完成。

## CI 与部署

- 远程 CI：`.github/workflows/ci.yml` 在 push/PR 到 `develop`、`main` 时运行 `static`、`unit`、`security`、`integration`、`migration`、`e2e`、`visual`、`build` 作业，PR→`main` 追加 `release-gate`；`main` 已将这些作业设为 required status checks（见 `docs/ci_cd_and_release_standard.md`）。CI 使用临时测试凭据与官方 `pgvector/pgvector:1.0.0-pg19`、`redis:8.12.2`，不使用真实生产密钥。
- 部署模板：`config/docker-compose.yml`（staging 固定镜像栈）、`config/nginx.conf`（HTTPS 跳转、`client_max_body_size 30m`、SSE 关闭缓冲）、`config/ragbase-*.service`/`.timer`（web、import/cleanup/backup Worker、每日 trash cleanup 与数据库备份）。
- 部署/运维脚本：`scripts/deploy_release.sh`、`scripts/backup_database.sh`、`scripts/restore_database.sh`、`scripts/rollback_release.sh`（均支持 `--dry-run`；恢复需 `--confirm`）；运行 `bash scripts/deployment_dry_run.sh` 可在不接触数据库/文件/服务的情况下完成 dry-run 验收。生产部署需人类提供服务器、域名/DNS/TLS、OSS、PostgreSQL、Redis 资源并批准后执行，AI 不自行上线。

## 分支策略

- `main`：可发布分支。已开启分支保护，禁止直接推送、强制推送和删除；必须通过 PR 合并，且要求线性历史与对话解决。
- `develop`：日常开发与集成分支。AI 定时任务默认在 `develop` 上提交并推送，推送后触发远程 CI；已开启保护，禁止强制推送和删除，允许直接推送。
- 功能/修复/文档/测试/工程/热修复分支：较大改动从 `develop` 拉出 `feature/*`、`fix/*`、`docs/*`、`test/*`、`chore/*`，通过 PR 回到 `develop`；`hotfix/*` 从 `main` 拉出，合并回 `main` 后再回合 `develop`；详见 `docs/git_workflow.md`。
- 发布流程：里程碑完成后开 `develop → main` PR，CI 通过后由用户合并；`main` 的保护规则不依赖个别人工批准，因为当前只有单一 GitHub 账号，无法自审自批。
- `main` 已启用 required status checks（`static`、`unit`、`security`、`integration`、`migration`、`e2e`、`visual`、`build`、`release-gate`），并保留 PR、禁直推、禁强推、禁删除与线性历史；`develop` 允许直接推送并禁强推/删除。

### 提交与外部标识规则

- 提交信息统一使用 `<type>(<scope>): <subject>`（如 `feat(auth): add email otp login`），具体 type、scope、破坏性变更和正文要求见 `AGENTS.md` 的「Git 规范」。
- 分支名、提交信息、PR、代码注释、TODO 和测试名均不引用 `M0`–`M4`、`T00`–`T38`、对话/定时任务 ID；这些编号只用于任务队列。需要追踪时，由任务队列记录对应提交 hash。
- 代码注释规范见 `AGENTS.md` 的「注释规范」：解释原因、边界和业务不变量，不写任务编号或变更历史。

## 开发原则

- 开发时按 `AGENTS.md` 的「开发 Skill 按需启用」执行：后端改动读后端开发 Skill，前端改动读前端开发 Skill，编写/修改/运行单元测试或回归时读单元测试与回归验证 Skill；全栈与测试叠加使用，纯文档不强制加载。Skill 是工作方法，不能替代正式规范和验收。
- 前端界面必须与 `docs/prototype/ragbase_personal.html` 保持一致，按 `docs/ui_fidelity_and_acceptance.md` 由 AI 逐页截图 diff 并自动修正到达标，未通过不得上线。
- 不做演示数据替代真实流程；生产环境所有核心读写走后端和数据库。
- 公开网站默认多用户隔离：每个用户只能访问自己的知识库、文件、对话和记忆。
- 基础设施与系统预设密钥只存环境变量；用户模型 API Key 仅由服务端接收并加密入库，浏览器不得持有任何模型 API Key、SMTP 密码或完整密钥。
- 遇到不确定的技术事实，先查官方文档并写入文档，不编造接口、模型名、版本或备案结论。
- 详细规则见 `AGENTS.md` 和各专题文档。