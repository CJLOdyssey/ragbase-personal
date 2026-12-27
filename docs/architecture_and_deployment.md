# 系统架构与部署规范

- 日期：2026-12-23
- 目标：个人版公开网站，本机云主机开发，后续部署到 `odopen.top` 二级子域名（前缀待定）
- 原则：生产级模块化单体优先，异步任务独立 Worker，外部依赖可替换，禁止把原型浏览器逻辑直接搬到生产

## 1. 总体架构

```mermaid
flowchart LR
  U[浏览器 PC / 移动端] -->|HTTPS| N[Nginx / Caddy 反向代理]
  N --> W[Next.js 16 Web + Route Handlers]
  W -->|SQL| P[(PostgreSQL + pgvector)]
  W -->|会话 / 缓存 / 限流| R[(Redis)]
  W -->|对象读写| O[(阿里云 OSS 私有 Bucket)]
  W -->|入队| Q[BullMQ 队列]
  Q --> K[Worker 进程]
  K -->|解析 / 清洗 / 分块| D[文档解析器]
  K -->|Embedding| E[AMD Qwen3-Embedding-8B]
  K -->|写入向量| P
  W -->|流式对话| C[AMD DeepSeek-V4.1-Flash]
  W -->|降级备用| T[天翼 AI Xing4.1-Preview]
  W -->|验证码邮件| M[阿里云 SMTP]
```

### 运行进程

| 进程 | 职责 | 扩展方式 |
|---|---|---|
| `web` | Next.js 页面、认证、REST API、SSE、后台管理 | 无状态，可横向扩展 |
| `worker` | 导入解析、分块、Embedding、重建索引、回收站清理、备份生成 | 按队列并发横向扩展 |
| `postgres` | 业务数据、全文检索、pgvector 向量 | 主从/云数据库；定期备份 |
| `redis` | 队列、限流、短期缓存、会话辅助 | 持久化开启，独立实例 |
| `nginx/caddy` | TLS 终止、反向代理、静态缓存、上传大小限制 | 单机或负载均衡 |
| `oss` | 原始文件、图片、备份临时文件 | 私有 Bucket + 生命周期规则 |

模块化单体边界：`auth`、`knowledge`、`ingestion`、`retrieval`、`chat`、`model`、`memory`、`billing_usage`、`site_config`、`admin`。跨模块只能通过明确的服务接口调用，禁止在页面组件中直接写 SQL。

模型模块（`src/lib/model/`）当前包含 `encryption.ts`（AES-256-GCM 密文 envelope 与尾号）、`validation.ts`（严格请求/配置校验）、`provider_client.ts`（OpenAI 兼容连接探测 HTTP 客户端）、`service.ts`（服务商/模型/绑定 CRUD、`resolveBoundModel`、连接测试与审计）和 `initialization.ts`（首次登录环境预设初始化）；API 路由位于 `/api/v1/model-services`、`/api/v1/models` 与 `/api/v1/model-bindings`。

## 2. 技术选型（2026-12-22 实测 npm registry）

| 组件 | 选型 | 版本 | 用途 |
|---|---|---|---|
| 运行时 | Node.js | 22.24.0 | 本机已安装；生产使用同主版本 |
| 全栈框架 | Next.js App Router | 16.5.3 | 页面、Route Handlers、Server Actions |
| UI | React + TypeScript | 19.3.1 / 7.1.2 | 前端与严格类型 |
| 样式 | Tailwind CSS | 4.3.5 | 设计 token 与响应式 |
| ORM | Drizzle ORM + pg | 0.45.4 / 8.23.1 | 类型安全 SQL 与迁移 |
| 数据库 | PostgreSQL + pgvector | 19.0 / 1.0.0 | 业务数据、全文 + 向量检索（`halfvec(2048)`，请求 `dimensions=2048`）；`halfvec` HNSW 上限 4000 维，默认 4096 维不可建 HNSW |
| 缓存与队列 | Redis + BullMQ + ioredis | Redis 8.12.2 / BullMQ 6.9.0 / ioredis 6.2.0 | 队列、限流、短期缓存 |
| 反向代理 | Nginx stable | 1.30.9 | TLS、反向代理、静态缓存、上传大小限制 |
| 认证 | Better Auth（emailOtp + emailAndPassword + 会话管理） | 1.7.31 | 开放注册、密码/验证码登录、会话管理；`autoSignIn:false`、`disableSignUp:true`（验证码不为未知邮箱建号）、重置密码撤销全部会话；`auth_email_codes` 管理注册/重置票据，限流、失败计数与注销验证码由应用路由层封装 |
| AI SDK | Vercel AI SDK | 7.1.17 | 流式调用与 provider 适配 |
| 校验 | Zod | 4.6.7 | API、环境变量、表单校验 |
| 对象存储 | ali-oss | 6.23.0 | 阿里云 OSS |
| 邮件 | Nodemailer | 10.6.10 | 阿里云 SMTP |
| 解析 | pdfjs-dist / mammoth / officeparser / tesseract.js | 6.5.438 / 1.13.1 / 8.9.1 / 7.0.0 | PDF / DOCX / PPTX·XLSX 等 Office 文件 / OCR（OCR 按需）；officeparser 为 MIT，Node 版本要求与项目 Node 22.24.0 兼容 |
| 日志 | Pino | 10.4.0 | 结构化 JSON 日志 |
| 测试 | Vitest / Playwright | 5.1.2 / 1.66.1 | 单元、接口、E2E |

说明：npm 版本为 2026-12-22 查询到的 `latest`；基础设施版本同日从官方发布页核对：PostgreSQL 19.0（2026-11-19 发布）、pgvector 1.0.0（2026-12-08 发布，支持 PostgreSQL 15+）、Redis 8.12.2（2026-12-08 发布）、Nginx stable 1.30.9（2026-12-09 发布）。来源：<https://www.postgresql.org/>、<https://www.pgxn.org/dist/vector/1.0.0/>、<https://redis.io/>、<https://nginx.org/en/download.html>。初始化项目时写入精确版本并生成 `package-lock.json`；不使用 `^`/`~` 浮动升级。升级依赖需先查官方 release note 与安全公告，在测试环境验证，更新 README/本文档并记录核验日期后再升级；“与时俱进”不等于直接装 `latest`。

工具链兼容说明：TypeScript `7.1.2` 通过 `@typescript/native` 提供 `tsc` 用于类型检查；`typescript` 说明符按官方 side-by-side 方式别名为 `@typescript/typescript6@6.0.3`，仅供 `typescript-eslint@8.77.0`/ESLint 与 Next 读取编译器 API，详见 ADR-0014。许可证核对使用 `license-checker-rseidelsohn@4.4.2`，报告见 `docs/dependency_license_report.md`，例外评审见 ADR-0015。

### 2.1 版本时效门禁

1. 每个里程碑开始、每月第一周、发布前及收到安全公告时复查官方来源，并记录核验日期与结论。
2. 先更新文档与锁文件/部署镜像，再升级；文档未同步视为未完成。
3. PostgreSQL 主版本、pgvector 扩展、Redis、Nginx 的补丁版本必须在部署记录中写明并校验，不使用浮动标签。
4. 若官方新版本存在破坏性变更或不兼容依赖，保持已验证版本并写明阻塞原因与复审日期，不能口头声称“已是最新”。

## 3. 请求链路

### 3.1 登录

`POST /api/v1/auth/email-code` → 校验邮箱格式、频率限制（Redis）→ 通过 Better Auth emailOTP 插件（`sendVerificationOTP` 回调接 Nodemailer/阿里云 SMTP）发送 6 位验证码；应用侧记录限流与审计元数据，不重复存明文验证码；成功返回 204（无论邮箱是否已注册均不泄露）。
`POST /api/v1/auth/verify` → 调用 Better Auth emailOTP 校验（`allowedAttempts=5`、`expiresIn=600` 秒）→ 创建用户（首次）→ 创建服务端会话 → 设置 HttpOnly Cookie；应用路由层把失败映射为本契约的错误码，不返回框架内部错误。

### 3.2 模型服务与绑定

`POST/PATCH/DELETE /api/v1/model-services`、`/api/v1/models` 与 `PUT /api/v1/model-bindings` 走统一 `runApiRoute`：校验登录与显式同源 Origin → 严格解析请求体 → 用户行锁事务（`for update`）串行化配额、唯一约束、绑定校验与引用检查 → 模型 Key 以 AES-256-GCM 加密入库并只返回 `api_key_last4`；创建/轮换写 `audit_logs`（`model.api_key_update`）。`resolveBoundModel` 每次直接 join `model_bindings`/`models`/`model_services` 校验未删除、启用、服务商 active 与类型匹配，成功后仅在服务端内存解密，不缓存，确保绑定变更对下一次请求立即生效；缺失或失效返回 `503 MODEL_NOT_CONFIGURED`。知识库创建/更新与模型停用/删除均锁定用户行，防止并发把 `embedding_model_id` 指向已删除模型。

连接测试 `POST /api/v1/model-services/{id}/test` 由服务端调用 `provider_client.ts` 单次探测 OpenAI 兼容接口（不自动重试、默认总预算 30 秒），并把 `testing` → `ok`/`failed`、测试时间与脱敏错误（≤500 字符）写回 `model_services`；上游失败以 HTTP 200 + `ok=false` 的脱敏结果返回，不暴露上游响应体或密钥。首次邮箱验证登录成功后若用户无任何 `model_services`（含软删除），`service.ts` 在独立事务里按环境预设创建服务商/模型/绑定（共享 endpoint 复用同一服务商），初始化异常只记录 `model.preset_init` 失败日志而不阻断登录。

当前边界：Base URL 校验限制为 http/https、拒绝用户名密码/查询串/片段与末尾斜杠；尚未在连接测试层拦截私有网段/回环地址的 SSRF 目标，生产部署需用出站网络策略限制服务端可达范围，并在后续安全加固中统一收敛模型调用出站校验。

### 3.3 导入与索引

浏览器上传 → Route Handler 校验同源/字段/格式/大小（扩展名白名单 + 服务端魔数/UTF-8，不信任客户端 MIME）→ 文件写入私有对象存储临时 key（`users/{userId}/documents/{uuid}.{ext}`，不进入公开 `site/` 前缀）→ 单事务锁定用户与知识库行：幂等重放 → 知识库/文件夹校验 → 同名/同内容去重（reject/skip/overwrite/keep）→ 资料数与存储配额 → 创建/覆盖 `documents` 与 `queued` `import_jobs` → 写入幂等账本（成功响应含 `jobs`/`skipped` 存入 `response_json`）→ 事务提交后清理被覆盖/跳过/失败遗留的临时对象（尽力而为，失败仅记录日志）→ BullMQ 入队（T09 Worker 链路）→ Worker 下载文件 → `parseDocument`（PDF `pdfjs-dist`、DOCX `mammoth`、PPTX/XLSX `officeparser`、文本/HTML/CSV/JSON 内置受控解析）→ `cleanExtractedText`/去除跨页页眉页脚 → `chunkDocument`（默认 1000 字符/重叠 64，段落优先、超长按字符窗口，保留 page/slide/sheet/heading metadata）→ 调用 AMD `Qwen3-Embedding-8B`（显式 `dimensions=2048`）→ 写 chunks 与 `halfvec(2048)` → 更新 `documents.status=indexed` → 前端轮询/SSE 获取进度。`202` 仍仅表示上传事务已提交且已尝试入队，不代表解析完成。T09 已交付 `src/lib/ingestion/queue.ts`（BullMQ 队列 `ragbase-document-import`、确定性 job id、3 次尝试与 500ms/1500ms 自定义退避、取消 Redis 频道 `ragbase:import:cancel`、恢复扫描）、`import_processor.ts`（阶段/进度、解析清洗分块、ModelGateway Embedding、原子写 chunks 与终态）、`import_worker.ts`（BullMQ Worker、取消订阅与 AbortController、终态兜底）、`import_jobs.ts`（手动重试/取消）、`src/lib/model/{embedding_client,gateway}.ts` 与 `src/workers/import_worker.ts`（`npm run worker:import`）。上传/重试事务提交后入队；入队失败返回 `503 QUEUE_UNAVAILABLE` 但保留 `queued` 任务供 Worker 启动及每 30s 恢复扫描补投；重复投递对已终态任务幂等跳过。

T10 在既有导入链路上增加分块与重建边界：`src/lib/ingestion/chunks.ts` 提供按 `chunk_index` 分页查询、`text/enabled/tags` 严格 PATCH 与事务内 stale/入队；`src/lib/ingestion/reindex.ts` 提供 `POST /documents/{id}/reindex` 的幂等账本/活动任务冲突检查、旧分块快照与状态恢复助手。单块文本编辑与整文档重建均复用 `import_jobs(source_type=reindex)` + 同一 BullMQ Worker：单块任务 `stage=embed`，只重算该块向量并在提交时核验 `content_hash/stale` 防覆盖更新；整文档任务 `stage=parse`，重新解析原始文件（无对象文件时使用保留的 `raw_text`），按目标分块参数重建并原子替换。`import_jobs.reindex_snapshot_json` 保存旧资料状态、旧分块状态与目标参数，使自动重试期间继续隐藏旧分块，而最终失败/取消/Worker 兜底失败能恢复原检索状态；分块编辑要求在资料 `indexed` 时执行，后台检索统一以 `index_status='indexed'`、`enabled=true`、资料 `indexed` 且未删除为过滤条件。

T11 增加 URL 导入链路：`POST /knowledge-bases/{kbId}/documents/import-url` 在 Route Handler 内严格校验 1–10 个 URL（http/https、无凭证/空白、拒绝 localhost/内网/云元数据主机与字面量私网/保留 IP），单事务写 `documents(source=url)` 与 `import_jobs(source_type=url, stage=parse)`、幂等账本并提交后入队，不向浏览器暴露抓取过程。Worker 的 `startAttempt` 对 `url` 来源保存 `source_ref`，调用 `src/lib/ingestion/url_fetcher.ts`：`url_policy.ts` 纯函数解析 IPv4/IPv6 并拒绝私网、环回、链路本地、CGNAT、组播/广播、文档/基准测试/保留地址、ULA、IPv4-mapped 私有、NAT64 私有、6to4/Teredo；抓取器对每一跳先校验 URL 语法再解析 DNS（`dns.promises.lookup({all:true})`），任一答案不合法即拒绝，全部合法时选首地址并通过一次性 `lookup` 回调把 socket 固定到该 IP（不进行第二次 DNS 解析，防 DNS rebinding）。重定向逐跳复用同样校验，最多 3 次；DNS、重定向与响应读取共享 15 秒总 deadline；声明或流式响应体（gzip/deflate/br 解压后）上限 10MB；仅接受 `text/html`/`application/xhtml+xml`，并识别 401/403/429、Cloudflare/captcha 挑战页与登录墙。成功返回按响应/meta 字符集解码的 UTF-8 HTML，复用 `parseDocument(html)` → 清洗 → 分块（默认 1000/64）→ `ModelGateway.embedTexts(2048)` → 原子写 chunks，同时回写资料 `size_bytes/mime_type/content_hash/raw_text`。取消会通过同一 AbortSignal 中止进行中的 DNS/HTTP 请求；手动重试重置 `stage=parse` 并复用原资料与 `source_ref`。

私有存储适配位于 `src/lib/ingestion/storage.ts`，站点素材适配位于 `src/lib/site_config/storage.ts`，二者共用 `src/lib/oss_v4_signer.ts`：生产环境要求配置完整 OSS，使用 OSS V4 请求头签名（`OSS4-HMAC-SHA256`、`x-oss-date`、`x-oss-content-sha256: UNSIGNED-PAYLOAD`）直连（PUT/GET/DELETE，超时 30s/60s/10s，不设置用户对象 public-read ACL，读取使用短期签名 URL），缺配置返回 `503 SERVICE_UNAVAILABLE` 而不降级。阿里云已拒绝 V1 签名，真实私有 Bucket 的 PUT/GET/DELETE 已在 2026-12-24 通过 V4 签名实测；开发/测试未配置 OSS 时使用真实本地文件适配器写入 `tmp/private_storage/ragbase/users/...`（真实落盘、拒绝路径穿越与公共前缀，不提供静态公开访问，不是假成功分支）。对象存储上传在事务前完成，事务失败或幂等重放时清理本次已写对象；覆盖/删除后的旧对象在提交后清理。

T12 增加回收站与持久清理链路：新增 `cleanup_jobs` 表（迁移 `0008`）作为彻底删除异步清理的事实源，记录 `resource_type`（`knowledge_base`/`document`）、资源 ID、状态（`queued/running/succeeded/failed`）、重试计数与安全错误码。`/api/v1/trash`（GET）、`/restore`、`/purge`、`/empty`（POST）提供顶层条目列表、恢复、彻底删除与清空；资料/会话/记忆的数据库行、分块/向量与关联 `import_jobs` 在 API 事务内立即物理删除，知识库置 `deleting`；需要删除 OSS 对象的知识库/资料任务在事务提交后投递 BullMQ 队列 `ragbase-trash-cleanup`（job 名 `cleanup-resource`，确定性 BullMQ job id 即 `cleanup_jobs.id`）。独立 Worker `src/lib/trash/cleanup_worker.ts`（入口 `src/workers/cleanup_worker.ts`，`npm run worker:cleanup`）按资料任务删除 `payload_json.oss_key`，对知识库任务先逐项删除所属全部资料对象，再单事务锁知识库删除 `import_jobs`/`chunks`/`documents`/`collections`/`knowledge_bases` 并将任务置 `succeeded`；存储失败保持知识库 `deleting`，按 500ms/1500ms 自定义退避最多尝试 3 次，耗尽后任务置 `failed`（`retry_count=2`、`error_code=CLEANUP_FAILED`），其他队列任务不阻塞。入队失败仅记日志，Worker 启动及每 30 秒调用 `recoverQueuedCleanupJobs` 补投陈旧 `queued` 任务；`npm run trash:cleanup`（入口 `scripts/cleanup_trash.ts`）幂等执行 30 天到期清理 `expireTrashItems`、重置 `failed` 任务为 `queued` 的 `requeueFailedCleanupJobs` 与补投，可由外部 cron/systemd timer 每日调用（生产外部定时配置尚未创建，属部署人类事项）。

T16 增加备份导出/导入与账号注销链路：`src/lib/backup/{validation,crypto,queue,service,processor,worker}.ts` 实现 `ragbase-backup` BullMQ 队列（job 名 `process-backup`，jobId `backup-${jobId}`）与独立 Worker（入口 `src/workers/backup_worker.ts`，`npm run worker:backup`，默认 concurrency=1、lockDuration 120000，启动及恢复扫描补投 queued 任务）。`/api/v1/backups`（GET 列表/POST 导出）、`/backups/{id}`（GET 状态与签名 URL）、`/backups/{id}/download`（GET 签名流式下载）、`/backups/import`（POST multipart 同步验密校验后创建异步导入任务）与 `src/lib/account/deletion.ts` + `/api/v1/account/delete` 落地；导出 payload 仅包含未删除知识库（或 `include_trash` 顶层条目）/文件夹/资料（含 `raw_text`、解析配置与错误字段）/分块文本标签元数据/会话与 run 引用快照/记忆/通用设置，明确排除模型服务/绑定/API Key、向量、OSS 原始文件、Cookie、SMTP 配置、用量与审计。加密使用 PBKDF2-SHA256 600,000 次 + AES-256-GCM，密码以 `APP_ENCRYPTION_KEY` 密文暂存并在终态清理；成功导出生成 900 秒 HMAC 签名下载 URL。导入在单用户行锁事务中写旧文档 `cleanup_jobs`、清空并新 UUID 重建所有引用、分块置 stale 无向量、事务后排队 embedding 重建并清理临时对象；失败整体回滚为 `failed/BACKUP_IMPORT_FAILED`。账号注销事务内删除个人数据、匿名化用户行并释放邮箱、删除备份任务、为知识库置 `deleting` 并复用/重置 `cleanup_jobs` 入队，提交后尽力删除备份对象并写 `account.delete` 审计。生产部署需新增独立常驻进程 `npm run worker:backup`；未新增迁移、依赖或环境变量，版本继续锁定 README 2026-12-22 核验值。

失败策略：上传/解析/重建任务失败记录 `error_code=IMPORT_FAILED` 与固定安全 `error_message`；URL 抓取任务记录 `URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT`（具体内部原因仅进结构化日志 `cause_code`），错误摘要不暴露目标响应正文或堆栈；首次尝试之外最多自动重试 2 次（总尝试 ≤3，BullMQ 自定义退避 500ms、1500ms），不可重试的 URL SSRF、非 HTML/登录墙/反爬、响应超限与配置错误立即失败；第 3 次仍失败进入 `failed`，不阻塞队列；模型配置非法/未配置不自动重试直接失败。首次导入（含 URL）资料最终失败同步资料 `failed`；文档重建最终失败/取消/兜底失败按快照恢复原分块状态与资料可检索状态（原无索引则保持 `failed`），单块重建最终失败仅将该块置 `failed` 并保留新文本，取消保留 `stale`。手动重试复用同一任务与原来源（上传文件或 URL）并重置计数，提交后替换旧 BullMQ 记录重新入队；取消仅允许 `queued/running` 且 index 提交前，先广播取消信号中止上游请求（包括 URL 抓取）并回滚未提交状态，事务提交前再次确认任务仍 running，失败/取消不得留下可检索半成品。图片资料仅存档，Worker 标记成功但 0 分块。

### 3.4 问答

浏览器/前端 → `GET/POST /api/v1/chat/sessions`、`GET/PATCH/DELETE /api/v1/chat/sessions/{id}` 管理本人会话（软删除、重命名、按 `updated_at` 倒序分页）→ 提问时 `POST /api/v1/chat/sessions/{id}/runs`（可选 `Idempotency-Key`）→ 认证 + 显式同源 Origin + 严格请求体校验 → 校验会话归属/active 与 `kb_ids`（省略沿会话默认，显式则严格归属本人 active）/附件（本人 indexed 且未禁用文本，最多 5 个，图片 400、未就绪 409、跨用户 404）→ 会话行锁事务检查无进行中 run 并插入 `pending` run（首条问题且默认标题时更新标题，写幂等账本 `{run_id}`）→ 置 `retrieving` 调用 `searchKnowledgeChunks(..., sessionId, runId)` 写入带会话/运行 ID 的检索日志 → 无命中则 `completed + answer_type=no_hit` 直接以 SSE 返回固定拒答（不解析/调用对话模型、不写用量）→ 有命中先在建立 SSE 前通过 `ModelGateway.resolveChatBinding` 解析主对话绑定，缺失/无效则 run 持久化 `failed` 并返回 503 JSON → 置 `generating` 并组装提示词（固定系统约束、历史轮次、不可信资料/附件分隔块、当前问题）→ 真实 OpenAI 兼容 HTTP 流式请求 `POST {base_url}/chat/completions`（主模型最多 3 次尝试 + 500ms/1500ms 退避，仅网络/超时/429/5xx 可重试且仅限尚未输出有效内容前；耗尽后有效 `fallback_chat` 可降级并标记 `provider_fallback`；共享 120 秒阶段预算与 15 秒首字超时）→ 通过 `ReadableStream` 输出 SSE `meta`、`retrieval`、`delta`、最终 `done`/`error` 与 `[DONE]`（响应头 `no-cache, no-transform`、`x-accel-buffering: no`）→ 每次 HTTP 尝试写 `usage_events`，终态持久化 `answer`、独立 `thinking`、`status`、`answer_type`、校验后的 `citations_json`、实际 `model_id`、`provider_fallback`、`error_code`、`latency_ms` 与累计 tokens。客户端断开/停止时通过 AbortSignal 中止上游，保留已收内容并持久化 `cancelled`；已输出内容后上游失败为 `partial`，未输出任何内容失败为 `failed`。重试通过 `POST /api/v1/chat/runs/{id}/retry` 复制原问题/范围/附件创建新 run，原 run 不变。会话引用读取时按当前资料是否删除动态覆盖 `document_deleted`，快照文本与 metadata 不重写。

会话问答实现模块（`src/lib/chat/{validation,prompts,service,sse}.ts`、`src/lib/model/{chat_client,pricing}.ts`、`ModelGateway` 扩展 `resolveChatBinding/streamChat`，以及 `src/app/api/v1/chat/sessions/**`、`runs/{id}/retry` 路由）：不新增数据库迁移、第三方依赖、队列或环境变量；复用现有 `chat_sessions/chat_runs/retrieval_logs/usage_events/idempotency_keys` 表与 `RagBase` 配置中的 `RAG_*` 参数，对话阶段预算（120s/15s/500ms/1500ms/输出 2000）暂以代码常量集中定义；`src/lib/model/pricing.ts` 集中价格表，未核验模型单价估算为 0 不伪造费用。`runApiRoute` 仅在处理器未设置 `cache-control` 时补 `no-store`，保留 SSE 的 `no-cache, no-transform`。无新增 vault/密钥配置。长期记忆、反馈、用量与通用设置模块（T15）：新增 `src/lib/memory/{validation,service}.ts`（记忆 CRUD、`memory_settings` 总开关、用户行锁事务配额与最近 20 条注入加载）、`src/lib/chat/{feedback_validation,feedback_service}.ts`（本人 run 快照反馈、仅 note 修改）、`src/lib/usage/summary.ts`（本人滚动窗口聚合）、`src/lib/settings/general.ts`（默认设置与事务原子部分更新），以及 `/api/v1/memories`、`/api/v1/memories/{id}`、`/api/v1/memory-settings`、`/api/v1/chat/runs/{id}/feedback`、`/api/v1/feedbacks`、`/api/v1/feedbacks/{id}`、`/api/v1/usage/summary`、`/api/v1/settings/general` 路由；`src/lib/chat/{prompts,service}.ts` 接入长期记忆作为固定 system 之后的独立 user 消息（`<long_term_memory>` 分隔、尖括号转义、1,500 token 预算整条截断、关闭总开关/无启用记忆不注入），注入数量 >0 时记 `chat.memory_injected` 脱敏日志。模型数据发送范围因此包含用户主动保存且启用、未删除的最近 20 条记忆（受预算截断），不发送已禁用、回收站或他人记忆。新增配置 `QUOTA_MAX_MEMORIES`（默认 200，1–5000）与错误码 `FEEDBACK_NOT_FOUND`/`MEMORY_NOT_FOUND`/`MEMORY_LIMIT_EXCEEDED`；无新增数据库迁移、表、第三方依赖、队列或 Worker。用户自助操作不写 `audit_logs`，不记录记忆正文/反馈备注/问题回答/用量明细。核心决策见 ADR-0029。

T13 已交付独立检索基础层 `src/lib/retrieval/`：`validation.ts`（严格请求/模式/分页与配置解析）、`scoring.ts`（关键词词项、覆盖率、加权融合、阈值与稳定排序）、`service.ts`（本人 active 范围解析、关键词 FTS + bigram 兜底、pgvector `halfvec(2048)` 向量候选、混合融合与 Embedding 降级、检索日志持久化）与 `logs.ts`（仅本人分页日志查询）。对外提供 `POST /api/v1/knowledge-bases/{kb_id}/search` 与 `GET /api/v1/retrieval-logs`；单 KB 路由先做 `getKnowledgeBase` 归属/active 校验（跨用户/删除返回 404 `KB_NOT_FOUND`），服务层多 KB 入口只保留本人 active 知识库，供 T14 会话多库检索与附件复用。查询 Embedding 只通过既有 `ModelGateway.embedTexts` 调用当前用户绑定模型，不新增独立服务、迁移、队列或部署组件；检索服务不调用对话模型，T14 负责把 `answer_type=no_hit`、引用、会话/运行 ID 接入问答与 SSE，并继续写入 `session_id/run_id`。日志与审计边界：每次成功检索（含无命中）写入 `retrieval_logs` 的 `sources_json` 仅保存引用摘要，不保存分块正文或查询向量；`GET /api/v1/retrieval-logs` 按 `user_id` 强隔离，不写 `audit_logs`。

降级：主模型在首次尝试外的 2 次重试耗尽后仍超时/5xx/限流，且已配置备用模型时，切换天翼 AI `Xing4.1-Preview`，在事件中标记 `provider_fallback`；备用模型执行相同尝试约束，整体仍受 120 秒对话模型阶段总预算约束；仍失败则返回 `MODEL_UNAVAILABLE`，保留问题允许重试。用户取消不重试、不降级。

### 3.5 Logo 与站点配置

`site_config` 单行表保存 `site_name`、`logo_url`、`favicon_url`、`icp_number`、`privacy_policy_url`、`terms_url`、`announcement`。首次 `GET /api/v1/site-config` 时按 `APP_NAME`、`SITE_LOGO_URL`、`SITE_FAVICON_URL` 初始化默认行；响应 `Cache-Control: no-store`（立即生效且不超过 60 秒），前端通过该接口获取并注入。管理员通过 `PATCH /api/v1/admin/site-config` 更新配置，每次请求同时校验 `role=admin` 与当前 `ADMIN_EMAILS`，Cookie 写请求校验同源 Origin，变更与前后值原子写入 `audit_logs`（`site_config.update`）。

Logo 上传 `POST /api/v1/admin/site-config/logo`（multipart 字段 `file`）先按魔数识别 PNG/JPG/WebP/SVG（不信任文件名与客户端 MIME），位图 32–2000px 且 ≤2MB，SVG 拒绝脚本/事件属性/外部引用/DOCTYPE 并去除注释；通过后上传到 OSS `site/` 公开前缀并写 `site_config.logo_url` 与审计。生产环境使用阿里云 OSS 适配器；开发/测试未配置 OSS 时使用真实本地文件适配器写入 `assets/site/` 并由 `/assets/[...slug]` 路由提供公开访问（不是假成功分支），默认占位 Logo/Favicon 位于 `assets/logo/`。上传成功但配置写入失败时会尽力删除刚上传的对象。公告为纯文本 ≤500 字符；登录页与主界面顶部公告条的展示/关闭由前端任务实现。

受控账号状态脚本：`npm run user:status -- suspend|restore <email> "<reason>"`，仅允许 `active → suspended`（同事务撤销全部会话）与 `suspended → active`，每次变更写入 `audit_logs`（`account.suspend` / `account.restore`），已注销账号不可变更；不提供绕过审计的后台入口。

## 4. 安全边界

- 浏览器 ↔ Web：全站 HTTPS，Secure Cookie，CSRF 防护，输入校验，CSP。
- Web ↔ 模型服务商：只允许服务端出站；Key 来自环境变量或加密存储，不返回前端。
- Web/Worker ↔ OSS：默认私有 Bucket + 最小权限 RAM；用户文件下载使用短期签名 URL；仅 `site/` 前缀的 Logo/Favicon 公开读，禁止把用户资料写入该前缀。
- Web/Worker ↔ PostgreSQL/Redis：仅内网访问，强密码，最小权限账号。
- 管理员：独立角色校验 + 审计日志；默认不能读取用户知识库正文，如需排障必须临时授权并记录。

详细规则见 `security_privacy_compliance.md`。

## 5. 部署拓扑（本机云主机开发 → 生产）

### 开发环境

- 本机云主机运行 Node.js 22.24.0；使用 `config/.env.local` 注入密钥。
- 本地页面地址 `http://localhost:3000`；`PUBLIC_BASE_URL` 同步设置。
- PostgreSQL、Redis 可用容器或本机服务；开发环境可使用测试 Bucket，或实现一套遵循同一对象存储接口的本地测试适配器（不改变生产 OSS 路径，也不把本地适配器当作生产依赖）。

### 生产环境（单机起步，可平滑扩展）

```text
/opt/ragbase/
├── releases/<timestamp>/     # 发布版本（npm ci && npm run build 产物）
├── shared/
│   ├── config.env            # 仅 root/部署用户可读，chmod 600
│   └── uploads-tmp/          # 临时解析文件，定期清理
└── current -> releases/...
```

- 反向代理：Nginx stable 1.30.9 终止 TLS；模板位于 `config/nginx.conf`（安装为 `/etc/nginx/conf.d/ragbase.conf`），上传上限 `client_max_body_size 30m`（高于 UI/API 20MB 单文件上限与 ≥25MB 验收线），`/api/` 设置 `proxy_buffering off`、`proxy_cache off`、`gzip off` 与 300s 读写超时，HTTP 301 跳转 HTTPS，证书放 `/etc/nginx/tls/{fullchain,privkey}.pem` 并由人类替换 `server_name`。
- 进程管理：systemd 单元模板位于 `config/ragbase-{web,import-worker,cleanup-worker,backup-worker,trash-cleanup}.service` 与 `config/ragbase-{trash-cleanup,database-backup}.{service,timer}`，覆盖 `web`、导入/重建 Worker、回收站清理 Worker、备份 Worker、每日 `npm run trash:cleanup` 与每日 PostgreSQL+配置备份；Worker 显式设置 `NODE_OPTIONS=--conditions=react-server`。单机 staging 可用 `config/docker-compose.yml`（固定 `pgvector/pgvector:1.0.0-pg19`、`redis:8.12.2`、`node:22.24.0-bookworm-slim`，DB/Redis 仅绑定 127.0.0.1），生产采用 `/opt/ragbase` + systemd 布局。
- 域名：绑定 `PUBLIC_BASE_URL=https://<子域名>.odopen.top`；DNS 解析和证书签发由人类提供后配置，不在代码写死。
- HTTPS：Let's Encrypt 或阿里云证书；HTTP 自动跳转 HTTPS。
- 邮件：阿里云 SMTP；发信域名配置 SPF、DKIM、DMARC；SMTP 密码仅环境变量。
- 对象存储：阿里云 OSS 默认私有 Bucket，按用户目录隔离；仅 `site/` 公开站点前缀用于 Logo/Favicon；生命周期规则清理临时导出和备份文件。

### 环境变量

`config/.env.example` 是唯一模板；真实值写入 `config/.env.local`（本地）或服务器 `shared/config.env`（生产），权限 600，禁止提交。启动时用 Zod 校验缺失或非法值，失败即拒绝启动。

## 6. 可观测性与备份

- 日志：Pino JSON 日志，字段包含 `request_id`、`user_id`、`route`、`status`、`latency_ms`；禁止记录密钥、验证码、用户问题全文（可按配置脱敏）。
- 指标：接口延迟/错误率、模型调用 Token/成本/错误率、导入任务成功率、检索命中率、无命中率、队列积压、Redis/PostgreSQL 连接状态。
- 告警：5xx 比例、模型连续失败、Worker 队列超时、磁盘/存储接近上限、邮件发送失败率。
- 备份：PostgreSQL 每日全量 + WAL/增量（云数据库快照优先）；OSS 开启版本控制或跨区复制；备份保留 30 天；每季度演练恢复。
- 恢复目标：个人网站初始目标 RPO ≤ 24 小时、RTO ≤ 4 小时；上线后按实际规模调整。

## 7. 性能与容量

- 初始容量目标：50 个并发用户、单用户 2000 份资料、单库 10 万级分块；通过 pgvector HNSW、全文 GIN 索引、分页与缓存支撑。
- 导入任务并发默认 2–4；Embedding 批量大小按 AMD 接口实测限制配置（初始 16–32 条/请求，超限或 413 时减小批量），不把未经验证的批量值写死。
- 模型流式响应设置首字超时（如 15s）与总超时（如 120s），支持取消请求；模型配置时的连接测试为非流式单次探测，默认总预算 30 秒（实测 AMD 主对话需约 11–17 秒），不自动重试。
- 静态页面与 Logo 走 CDN/长缓存；API 默认 `no-store` 或短缓存。

## 8. 部署步骤（生产上线时由人类批准执行）

仓库已提供可审计的部署脚本与配置模板：`scripts/deploy_release.sh`、`scripts/deploy_prod.sh`、`scripts/backup_database.sh`、`scripts/restore_database.sh`、`scripts/rollback_release.sh` 与 `config/{nginx.conf,docker-compose.yml,ragbase-*.service,ragbase-*.timer}`。

**现网实际执行方式（2026-12-27 实测，取代旧口径「AI 不执行生产部署」）**：生产更新走「CI 出构建产物 → 部署脚本取产物发布」，由 Agent 在用户明确授权后执行，不再在服务器上 `npm run build`。

**推荐入口：本地一键发布（一条命令）**

```bash
RAGBASE_HOST=root@39.108.61.123 \
RAGBASE_SSH_KEY=$HOME/.ssh/agentstudio_sandbox \
bash scripts/release_one_click.sh
```

它会依次完成：工作树干净且已推送 → 自动选中「当前 HEAD 的绿色 CI run」→ 下载产物（失败只重试一次）→ tar 与 `BUILD_ID` 校验 → 用产物替换本地 `.next` → 调 `deploy_prod.sh SKIP_BUILD=1` 发布 → 比对线上 `BUILD_ID` 与产物一致 → 健康检查 200 → 打印 release 路径。任一环节不通过即失败退出，不会出现「线上产物与 CI 不一致却报成功」。可选 `--run <id>` 指定 run、`--dry-run` 只校验不部署。

**手动分步（需要单步控制时）**：

```bash
RAGBASE_HOST=root@39.108.61.123 \
RAGBASE_SSH_KEY=$HOME/.ssh/agentstudio_sandbox \
ARTIFACT_RUN=<成功 CI run id> \
bash scripts/deploy_prod.sh
```

注意：`SKIP_BUILD=1` 只在确认本地 `.next` 来自本次 CI 产物时使用；跨批复用会把旧产物带上线（2026-12-27 曾发生一次，已由一键脚本的 `BUILD_ID` 比对堵住）。

本地/测试环境仍只跑 `scripts/deployment_dry_run.sh` 或各脚本 `--dry-run`；数据库迁移由部署脚本内的 `db:migrate` 执行，不手工在线上建库改表。

### 8.1 现网事实（2026-12-27 实测）

| 项 | 值 |
|---|---|
| 主机 | `39.108.61.123`（root，22），生产 2 核 / 1.6 GiB |
| 部署根 | `/opt/ragbase/{releases,shared,bin,current}`，配置 `/opt/ragbase/shared/config.env` |
| 站点 | `https://ragbase.odopen.top`，健康检查 `/api/v1/health` → 200 |
| 当前 BUILD_ID | `41YB7Xm_uD4-qLpeghZBm`（2026-12-27 一键发布，含政策文案 v2.1；以页面 `/api/v1/health` 返回为准） |
| 当前 release | `20261227T090114Z`（`/opt/ragbase/releases/` 下实存，prune 只保留当前一份） |
| 已应用迁移 | 20（`drizzle.__drizzle_migrations` 计数；仓库 `src/lib/db/migrations` 含 meta 共 21 条目） |
| systemd 单元 | `ragbase-web`、`ragbase-import-worker`、`ragbase-cleanup-worker` 均 active |
| 数据服务 | docker `ragbase-core-postgres` / `ragbase-core-redis`，库名/用户 `ragbase` |

**模型链现状（`models` / `model_bindings` 实测）**：全部 `provider_key=amd`、共用同一把密钥、`model_services.status=active`、`enabled=true`、`deleted_at` 为空。chat 模型 `DeepSeek-V4.1-Flash`(`ff47d9c0-fe1f-428e-a8b2-a0882c7b7ce7`)、`GLM-5.3-Flash`(`45a5f8e6-d1c2-4b94-aba1-4b69e7918c09`)、`Qwen3.8-Flash-Next`(`ab4528c5-8a7f-47c0-8f51-7e6ebebc3307`)，embedding 模型 `Qwen3-Embedding-8B`(`78af78d5-b843-4e66-b701-7d7316270252`)。`model_bindings` 只有 `chat` 与 `embedding` 两类（各 2 行，分属两个账号），**`fallback_chat` 未配置**：模型不可用时直接返回 `MODEL_UNAVAILABLE`，不做静默顶替。模型由用户在输入框按会话/按次选择（`model_source=session`），不是账户级绑定；默认不选知识库。

1. 人类准备服务器、DNS 解析、TLS 证书、PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2、私有 OSS Bucket、备份存储与 systemd 运行用户 `ragbase`。
2. 创建 `/opt/ragbase/{releases,shared}`，`/opt/ragbase/shared/config.env` 权限 `chmod 600`；将 `config/ragbase-*.service`/`.timer` 安装到 `/etc/systemd/system/` 并 `systemctl daemon-reload`，`config/nginx.conf` 安装到 `/etc/nginx/conf.d/` 并替换 `server_name`/证书路径。
3. 数据库确认 `CREATE EXTENSION IF NOT EXISTS vector`。人工批准后执行 `scripts/deploy_release.sh --root /opt/ragbase --config /opt/ragbase/shared/config.env`（脚本先生产配置校验、`pg_dump` 备份、`git archive` 干净提交到新发布目录、`npm ci`/`build`、`db:migrate`、原子切 `current`、重启 web/workers、检查 `/api/v1/health`，失败自动回滚）；迁移后核对 26 张表与 `chunks_embedding_hnsw_idx`（`USING hnsw` + `halfvec_cosine_ops`）。
4. 启用并启动 `ragbase-web`、`ragbase-import-worker`、`ragbase-cleanup-worker`、`ragbase-backup-worker`、`ragbase-trash-cleanup.timer`、`ragbase-database-backup.timer`，检查 `/api/v1/health` 与首页。
5. 管理员配置站点名称、Logo、备案号、隐私政策和用户协议链接。
6. 用测试账号验证邮箱登录、导入、检索、问答、备份、回收站；确认每日备份文件可被 `pg_restore --list` 读取，并按 `docs/test_acceptance_and_runbook.md` 做恢复演练（`restore_database.sh --confirm`）与代码回滚演练（`rollback_release.sh`）。
7. 观察监控指标和日志，确认无异常后再开放访问；回滚仅切换代码/发布目录，数据库迁移需保持向后兼容一个发布周期。

## 9. 已知限制与待确认

- 子域名前缀未定：不写死，使用环境变量。
- AMD 接口无 Rerank 模型：不启用重排，混合检索使用向量与关键词分数融合。
- 天翼 AI 曾有一次旧密钥 401；新密钥已实测可用，上线时使用有效 Key 并轮换历史暴露密钥。
- OSS/PostgreSQL/Redis 的具体资源规格需根据实际访问量评估，不在文档中编造容量承诺。
## 本机复现向量检索（与线上一致）

本机开发环境使用 `@embedded-postgres`（PostgreSQL 19.0），它不带服务端头文件与 `pg_config`，因此 `create extension vector` 会直接失败。复现步骤已脚本化：

1. `scripts/setup_local_pgvector.sh`：下载 PostgreSQL 19.0 源码与 pgvector v1.0.0，用源码树的头文件与 PGXS 编译 `vector.so`，安装到 embedded 的 `lib/`（同时放一份到 `lib/postgresql/`，多架构布局下服务端按 `$libdir` 查找）与 `share/postgresql/extension/`。
   - 两个坑：① PostgreSQL 发布包已含生成的解析器，但 `configure` 强制检查 `bison`/`flex`，脚本用仅打印版本号的占位程序绕过；② PGXS 安装到 `lib/postgresql/pgxs` 后 `top_srcdir` 会多算一级，编译时直接指定源码树的 `pgxs.mk`。
2. `scripts/enable_pgvector_and_repair.ts`：`create extension vector`，把 `chunks.embedding` 从 `text` 收敛为 `halfvec(2048)`（维度不是 2048 的历史值置空，交由重索引重建），并创建 `chunks_embedding_hnsw_idx`（`halfvec_cosine_ops`）。
3. 重索引：`NODE_OPTIONS="--conditions=react-server" npx tsx src/workers/import_worker.ts`，再通过上传接口写入新文档触发 embedding。

2026-12-25 本机验收结果：`pgvector=1.0.0`，`chunks.embedding=halfvec`，HNSW 索引存在；新上传文档 `indexed` 且 `count(embedding)=1`；检索日志 `search_mode=hybrid`、`degraded=false`；同义提问「那台水下设备最近做了什么维护？」命中原文「编号 QX-77 的深海探测器…」，匹配度 43%，证明语义通道而非关键词。
