# 架构与运行

> **一句话**：系统架构、安全合规、可观测性与配置密钥的唯一事实源（四卷合订）。
>
> **读法**：部署拓扑与步骤、容量 → 卷一；安全红线、权限与隐私 → 卷二；日志字段、指标、告警 → 卷三；环境变量、密钥轮换 → 卷四。卷一 §4/§6 只是概览，细则以卷二/卷三为准。
>
> **红线（不可违反）**：
> 1. 密钥只存 AES-256-GCM 密文，不入日志、不入审计 metadata、不随备份导出明文。
> 2. 生产缺对象存储配置返回 503，不回退本地盘。
> 3. 数据严格按用户隔离，任何查询不得跨用户。
> 4. 对外部署与回滚必须由人类批准后执行。


本文件是系统架构、安全隐私、可观测性与配置密钥的**唯一事实源**，由原 `architecture_and_deployment`、`security_privacy_compliance`、`observability_and_logging_standard`、`configuration_and_secrets_standard` 合并而成。

| 问题 | 卷 |
|---|---|
| 总体架构、技术选型、请求链路、部署拓扑与步骤、容量 | 卷一 |
| 合规前置、认证会话、密钥治理、数据隔离、Web/AI 安全、隐私生命周期 | 卷二（**安全权威卷**） |
| 日志字段、事件命名、指标、告警、留存 | 卷三（**可观测性权威卷**） |
| 环境变量目录、加载顺序、启动校验、密钥生命周期、环境差异 | 卷四（**配置权威卷**） |

卷一第 4、6 节是概览，细节以卷二、卷三为准；密钥轮换的现行步骤以卷四末节为准。

> **口径说明（功能体系收口）**：本文涉及长期记忆、默认模型绑定/备用模型、旧设置页、旧站点配置字段（公告/协议 URL/Logo URL/Favicon URL）、全量备份、全局资料页的段落均已标注为历史实现/已移除，不代表当前能力；当前功能范围以 `docs/product/functional_system.md` §9 为准。

<!-- source: docs/platform/architecture.md -->
## 1. 系统架构与部署（原 architecture_and_deployment.md）


- 日期：2026-12-23
- 目标：个人版公开网站，本机云主机开发，后续部署到 `odopen.top` 二级子域名（前缀待定）
- 原则：生产级模块化单体优先，异步任务独立 Worker，外部依赖可替换，禁止把原型浏览器逻辑直接搬到生产

### 1. 总体架构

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
  W -->|验证码邮件| M[阿里云 SMTP]
```

#### 运行进程

| 进程 | 职责 | 扩展方式 |
|---|---|---|
| `web` | Next.js 页面、认证、REST API、SSE、后台管理 | 无状态，可横向扩展 |
| `worker` | 导入解析、分块、Embedding、重建索引、回收站清理、备份生成 | 按队列并发横向扩展 |
| `postgres` | 业务数据、全文检索、pgvector 向量 | 主从/云数据库；定期备份 |
| `redis` | 队列、限流、短期缓存、会话辅助 | 持久化开启，独立实例 |
| `nginx/caddy` | TLS 终止、反向代理、静态缓存、上传大小限制 | 单机或负载均衡 |
| `oss` | 原始文件、图片、备份临时文件 | 私有 Bucket + 生命周期规则 |

模块化单体边界：`auth`、`knowledge`、`ingestion`、`retrieval`、`chat`、`model`、`billing_usage`、`site_config`、`admin`。跨模块只能通过明确的服务接口调用，禁止在页面组件中直接写 SQL。

模型模块（`src/lib/model/`）当前包含 `encryption.ts`（AES-256-GCM 密文 envelope 与尾号）、`validation.ts`（严格请求/配置校验）、`provider_client.ts`（OpenAI 兼容连接探测 HTTP 客户端）、`service.ts`（服务商/模型 CRUD、确定性自动选模、连接测试与审计）和 `initialization.ts`（首次登录环境预设初始化）；API 路由位于 `/api/v1/model-services`、`/api/v1/models`（旧默认绑定 `/api/v1/model-bindings` 与 `model_bindings` 已移除）。

### 2. 技术选型（2026-12-22 实测 npm registry）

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

工具链兼容说明：TypeScript `7.1.2` 通过 `@typescript/native` 提供 `tsc` 用于类型检查；`typescript` 说明符按官方 side-by-side 方式别名为 `@typescript/typescript6@6.0.3`，仅供 `typescript-eslint@8.77.0`/ESLint 与 Next 读取编译器 API，详见 ADR-0014。许可证核对使用 `license-checker-rseidelsohn@4.4.2`，报告见 `docs/reference/dependency_license_report.md`，例外评审见 ADR-0015。

#### 2.1 版本时效门禁

1. 每个里程碑开始、每月第一周、发布前及收到安全公告时复查官方来源，并记录核验日期与结论。
2. 先更新文档与锁文件/部署镜像，再升级；文档未同步视为未完成。
3. PostgreSQL 主版本、pgvector 扩展、Redis、Nginx 的补丁版本必须在部署记录中写明并校验，不使用浮动标签。
4. 若官方新版本存在破坏性变更或不兼容依赖，保持已验证版本并写明阻塞原因与复审日期，不能口头声称“已是最新”。

### 3. 请求链路

#### 3.1 登录

`POST /api/v1/auth/email-code` → 校验邮箱格式、频率限制（Redis）→ 通过 Better Auth emailOTP 插件（`sendVerificationOTP` 回调接 Nodemailer/阿里云 SMTP）发送 6 位验证码；应用侧记录限流与审计元数据，不重复存明文验证码；成功返回 204（无论邮箱是否已注册均不泄露）。
`POST /api/v1/auth/verify` → 调用 Better Auth emailOTP 校验（`allowedAttempts=5`、`expiresIn=600` 秒）→ 创建用户（首次）→ 创建服务端会话 → 设置 HttpOnly Cookie；应用路由层把失败映射为本契约的错误码，不返回框架内部错误。

#### 3.2 模型服务与绑定

> 口径提示：本节保留旧实现记录；默认模型绑定、备用模型与 `resolveBoundModel` 已移除，当前模型服务以功能体系 §4.5 与 API §8.1 为准。

`POST/PATCH/DELETE /api/v1/model-services`、`/api/v1/models` 与 `/api/v1/model-services/{id}/keys/*` 走统一 `runApiRoute`：校验登录与显式同源 Origin → 严格解析/校验请求体 → 用户行锁事务（`for update`）串行化配额、唯一约束与引用检查 → 模型 Key 以 AES-256-GCM 加密入库，列表/详情只返回 `api_key_last4` 与可选 `label`，完整密钥仅由显式 reveal 端点在服务端解密返回（响应 `no-store`）；新增/编辑/删除密钥、停用或删除最后一把启用密钥（400 `MODEL_CONFIG_INVALID`）与同服务商重复密钥（409 `CONFLICT`）在同一事务内校验，密钥改值原地更新不新增行。`audit_logs` 写 `model.api_key_update`（`operation=create|add|rotate|update_label|enable|disable|preset_init`，不含密钥）与 `model.api_key_reveal`（仅 `provider_key`/`key_id`）；密钥单条/全部检查复用连接测试探测口径，不写 `last_test_*`、不落库、不写审计。知识库创建/更新与模型停用/删除均锁定用户行，防止并发把 `embedding_model_id` 指向已删除模型。

连接测试 `POST /api/v1/model-services/{id}/test` 由服务端调用 `provider_client.ts` 单次探测 OpenAI 兼容接口（不自动重试、默认总预算 30 秒），并把 `testing` → `ok`/`failed`、测试时间与脱敏错误（≤500 字符）写回 `model_services`；上游失败以 HTTP 200 + `ok=false` 的脱敏结果返回，不暴露上游响应体或密钥。密钥检查 `POST /api/v1/model-services/{id}/keys/{keyId}/check` 与 `POST /api/v1/model-services/{id}/keys/check-all` 复用默认对话端点与同一脱敏口径，但不修改连接测试状态、不落库。首次邮箱验证登录成功后若用户无任何 `model_services`（含软删除），`service.ts` 在独立事务里按环境预设创建服务商/模型/绑定（共享 endpoint 复用同一服务商），初始化异常只记录 `model.preset_init` 失败日志而不阻断登录。

当前边界：Base URL 校验限制为 http/https、拒绝用户名密码/查询串/片段与末尾斜杠；尚未在连接测试层拦截私有网段/回环地址的 SSRF 目标，生产部署需用出站网络策略限制服务端可达范围，并在后续安全加固中统一收敛模型调用出站校验。

#### 3.3 导入与索引

浏览器上传 → Route Handler 校验同源/字段/格式/大小（扩展名白名单 + 服务端魔数/UTF-8，不信任客户端 MIME）→ 文件写入私有对象存储临时 key（`users/{userId}/documents/{uuid}.{ext}`，不进入公开 `site/` 前缀）→ 单事务锁定用户与知识库行：幂等重放 → 知识库/文件夹校验 → 同名/同内容去重（reject/skip/overwrite/keep）→ 资料数与存储配额 → 创建/覆盖 `documents` 与 `queued` `import_jobs` → 写入幂等账本（成功响应含 `jobs`/`skipped` 存入 `response_json`）→ 事务提交后清理被覆盖/跳过/失败遗留的临时对象（尽力而为，失败仅记录日志）→ BullMQ 入队（T09 Worker 链路）→ Worker 下载文件 → `parseDocument`（PDF `pdfjs-dist`、DOCX `mammoth`、PPTX/XLSX `officeparser`、文本/HTML/CSV/JSON 内置受控解析；
Markdown 管道表/HTML `<table>`/CSV/XLSX 输出 `region='table'` + `table_header` 表格块，围栏代码块/`<pre>` 输出 `region='code'`，`$$` 公式块/`<math>` 输出 `region='formula'`）→ `cleanExtractedText`/去除跨页页眉页脚 → `chunkDocument`（默认 1000 字符/重叠 64，段落优先、超长按字符窗口，保留 page/slide/sheet/heading/region metadata；表格块按数据行切分，每块重复表头行并写 `table_header/table_row_start/table_row_end`，不切断单行、超长单行退化为按单元格/字符窗口；
紧邻表格之前、同章节且 ≤300 字符并含“如下表/见下表/下表”的引导段并入该表首个表格块）→ 调用 AMD `Qwen3-Embedding-8B`（显式 `dimensions=2048`）→ 写 chunks 与 `halfvec(2048)` → 更新 `documents.status=indexed` → 前端轮询/SSE 获取进度。
`202` 仍仅表示上传事务已提交且已尝试入队，不代表解析完成。T09 已交付 `src/lib/ingestion/queue.ts`（BullMQ 队列 `ragbase-document-import`、确定性 job id、3 次尝试与 500ms/1500ms 自定义退避、取消 Redis 频道 `ragbase:import:cancel`、恢复扫描）、`import_processor.ts`（阶段/进度、解析清洗分块、ModelGateway Embedding、原子写 chunks 与终态）、`import_worker.ts`（BullMQ Worker、取消订阅与 AbortController、终态兜底）、`import_jobs.ts`（手动重试/取消）、`src/lib/model/{embedding_client,gateway}.ts` 与 `src/workers/import_worker.ts`（`npm run worker:import`）。上传/重试事务提交后入队；入队失败返回 `503 QUEUE_UNAVAILABLE` 但保留 `queued` 任务供 Worker 启动及每 30s 恢复扫描补投；
重复投递对已终态任务幂等跳过。

T10 在既有导入链路上增加分块与重建边界：`src/lib/ingestion/chunks.ts` 提供按 `chunk_index` 分页查询、`text/enabled/tags` 严格 PATCH 与事务内 stale/入队；`src/lib/ingestion/reindex.ts` 提供 `POST /documents/{id}/reindex` 的幂等账本/活动任务冲突检查、旧分块快照与状态恢复助手。单块文本编辑与整文档重建均复用 `import_jobs(source_type=reindex)` + 同一 BullMQ Worker：单块任务 `stage=embed`，只重算该块向量并在提交时核验 `content_hash/stale` 防覆盖更新；整文档任务 `stage=parse`，重新解析原始文件（无对象文件时使用保留的 `raw_text`），按目标分块参数重建并原子替换。`import_jobs.reindex_snapshot_json` 保存旧资料状态、旧分块状态与目标参数，使自动重试期间继续隐藏旧分块，而最终失败/取消/Worker 兜底失败能恢复原检索状态；分块编辑要求在资料 `indexed` 时执行，后台检索统一以 `index_status='indexed'`、`enabled=true`、资料 `indexed` 且未删除为过滤条件。

T11 增加 URL 导入链路：`POST /knowledge-bases/{kbId}/documents/import-url` 在 Route Handler 内严格校验 1–10 个 URL（http/https、无凭证/空白、拒绝 localhost/内网/云元数据主机与字面量私网/保留 IP），单事务写 `documents(source=url)` 与 `import_jobs(source_type=url, stage=parse)`、幂等账本并提交后入队，不向浏览器暴露抓取过程。Worker 的 `startAttempt` 对 `url` 来源保存 `source_ref`，调用 `src/lib/ingestion/url_fetcher.ts`：`url_policy.ts` 纯函数解析 IPv4/IPv6 并拒绝私网、环回、链路本地、CGNAT、组播/广播、文档/基准测试/保留地址、ULA、IPv4-mapped 私有、NAT64 私有、6to4/Teredo；抓取器对每一跳先校验 URL 语法再解析 DNS（`dns.promises.lookup({all:true})`），任一答案不合法即拒绝，全部合法时选首地址并通过一次性 `lookup` 回调把 socket 固定到该 IP（不进行第二次 DNS 解析，防 DNS rebinding）。
重定向逐跳复用同样校验，最多 3 次；DNS、重定向与响应读取共享 15 秒总 deadline；声明或流式响应体（gzip/deflate/br 解压后）上限 10MB；仅接受 `text/html`/`application/xhtml+xml`，并识别 401/403/429、Cloudflare/captcha 挑战页与登录墙。成功返回按响应/meta 字符集解码的 UTF-8 HTML，复用 `parseDocument(html)` → 清洗 → 分块（默认 1000/64）→ `ModelGateway.embedTexts(2048)` → 原子写 chunks，同时回写资料 `size_bytes/mime_type/content_hash/raw_text`。取消会通过同一 AbortSignal 中止进行中的 DNS/HTTP 请求；手动重试重置 `stage=parse` 并复用原资料与 `source_ref`。

私有存储适配位于 `src/lib/ingestion/storage.ts`，站点素材适配位于 `src/lib/site_config/storage.ts`，二者共用 `src/lib/oss_v4_signer.ts`：生产环境要求配置完整 OSS，使用 OSS V4 请求头签名（`OSS4-HMAC-SHA256`、`x-oss-date`、`x-oss-content-sha256: UNSIGNED-PAYLOAD`）直连（PUT/GET/DELETE，超时 30s/60s/10s，不设置用户对象 public-read ACL，读取使用短期签名 URL），缺配置返回 `503 SERVICE_UNAVAILABLE` 而不降级。阿里云已拒绝 V1 签名，真实私有 Bucket 的 PUT/GET/DELETE 已在 2026-12-24 通过 V4 签名实测；开发/测试未配置 OSS 时使用真实本地文件适配器写入 `tmp/private_storage/ragbase/users/...`（真实落盘、拒绝路径穿越与公共前缀，不提供静态公开访问，不是假成功分支）。对象存储上传在事务前完成，事务失败或幂等重放时清理本次已写对象；覆盖/删除后的旧对象在提交后清理。

T12 增加回收站与持久清理链路：新增 `cleanup_jobs` 表（迁移 `0008`）作为彻底删除异步清理的事实源，记录 `resource_type`（`knowledge_base`/`document`）、资源 ID、状态（`queued/running/succeeded/failed`）、重试计数与安全错误码。`/api/v1/trash`（GET）、`/restore`、`/purge`、`/empty`（POST）提供顶层条目列表、恢复、彻底删除与清空；资料/会话的数据库行、分块/向量与关联 `import_jobs` 在 API 事务内立即物理删除（长期记忆已移除），知识库置 `deleting`；需要删除 OSS 对象的知识库/资料任务在事务提交后投递 BullMQ 队列 `ragbase-trash-cleanup`（job 名 `cleanup-resource`，确定性 BullMQ job id 即 `cleanup_jobs.id`）。独立 Worker `src/lib/trash/cleanup_worker.ts`（入口 `src/workers/cleanup_worker.ts`，`npm run worker:cleanup`）按资料任务删除 `payload_json.oss_key`，对知识库任务先逐项删除所属全部资料对象，再单事务锁知识库删除 `import_jobs`/`chunks`/`documents`/`collections`/`knowledge_bases` 并将任务置 `succeeded`；
存储失败保持知识库 `deleting`，按 500ms/1500ms 自定义退避最多尝试 3 次，耗尽后任务置 `failed`（`retry_count=2`、`error_code=CLEANUP_FAILED`），其他队列任务不阻塞。入队失败仅记日志，Worker 启动及每 30 秒调用 `recoverQueuedCleanupJobs` 补投陈旧 `queued` 任务；`npm run trash:cleanup`（入口 `scripts/cleanup_trash.ts`）幂等执行 30 天到期清理 `expireTrashItems`、重置 `failed` 任务为 `queued` 的 `requeueFailedCleanupJobs` 与补投，可由外部 cron/systemd timer 每日调用（生产外部定时配置尚未创建，属部署人类事项）。

T16 增加备份导出/导入与账号注销链路：`src/lib/backup/{validation,crypto,queue,service,processor,worker}.ts` 实现 `ragbase-backup` BullMQ 队列（job 名 `process-backup`，jobId `backup-${jobId}`）与独立 Worker（入口 `src/workers/backup_worker.ts`，`npm run worker:backup`，默认 concurrency=1、lockDuration 120000，启动及恢复扫描补投 queued 任务）。`/api/v1/backups`（GET 列表/POST 导出）、`/backups/{id}`（GET 状态与签名 URL）、`/backups/{id}/download`（GET 签名流式下载）、`/backups/import`（POST multipart 同步验密校验后创建异步导入任务）与 `src/lib/account/deletion.ts` + `/api/v1/account/delete` 落地；
导出 payload 仅含个人设置 `user_settings`（可选回收站）；旧全量备份的未删除知识库/文件夹/资料/分块文本/会话与 run 引用快照/长期记忆范围已移除，明确排除模型服务与 API Key、向量、OSS 原始文件、Cookie、SMTP 配置、用量与审计。加密使用 PBKDF2-SHA256 600,000 次 + AES-256-GCM，密码以 `APP_ENCRYPTION_KEY` 密文暂存并在终态清理；成功导出生成 900 秒 HMAC 签名下载 URL。导入在单用户行锁事务中写旧文档 `cleanup_jobs`、清空并新 UUID 重建所有引用、分块置 stale 无向量、事务后排队 embedding 重建并清理临时对象；失败整体回滚为 `failed/BACKUP_IMPORT_FAILED`。账号注销事务内删除个人数据、匿名化用户行并释放邮箱、删除备份任务、为知识库置 `deleting` 并复用/重置 `cleanup_jobs` 入队，提交后尽力删除备份对象并写 `account.delete` 审计。
生产部署需新增独立常驻进程 `npm run worker:backup`；未新增迁移、依赖或环境变量，版本继续锁定 README 2026-12-22 核验值。

失败策略：上传/解析/重建任务失败记录 `error_code=IMPORT_FAILED` 与固定安全 `error_message`；URL 抓取任务记录 `URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT`（具体内部原因仅进结构化日志 `cause_code`），错误摘要不暴露目标响应正文或堆栈；首次尝试之外最多自动重试 2 次（总尝试 ≤3，BullMQ 自定义退避 500ms、1500ms），不可重试的 URL SSRF、非 HTML/登录墙/反爬、响应超限与配置错误立即失败；第 3 次仍失败进入 `failed`，不阻塞队列；模型配置非法/未配置不自动重试直接失败。首次导入（含 URL）资料最终失败同步资料 `failed`；文档重建最终失败/取消/兜底失败按快照恢复原分块状态与资料可检索状态（原无索引则保持 `failed`），单块重建最终失败仅将该块置 `failed` 并保留新文本，取消保留 `stale`。手动重试复用同一任务与原来源（上传文件或 URL）并重置计数，提交后替换旧 BullMQ 记录重新入队；取消仅允许 `queued/running` 且 index 提交前，先广播取消信号中止上游请求（包括 URL 抓取）并回滚未提交状态，事务提交前再次确认任务仍 running，失败/取消不得留下可检索半成品。图片资料仅存档，Worker 标记成功但 0 分块。

#### 3.4 问答

> 口径提示：本节保留会话问答历史实现记录；长期记忆、默认/备用模型绑定与降级（`fallback_chat`）已移除，当前口径以功能体系 §4.2 与 API §7 为准。

浏览器/前端 → `GET/POST /api/v1/chat/sessions`、`GET/PATCH/DELETE /api/v1/chat/sessions/{id}` 管理本人会话（软删除、重命名、按 `updated_at` 倒序分页）→ 提问时 `POST /api/v1/chat/sessions/{id}/runs`（可选 `Idempotency-Key`）→ 认证 + 显式同源 Origin + 严格请求体校验 → 校验会话归属/active 与 `kb_ids`（省略沿会话默认，显式则严格归属本人 active）/附件（本人 indexed 且未禁用文本，最多 5 个，图片 400、未就绪 409、跨用户 404）→ 会话行锁事务检查无进行中 run 并插入 `pending` run（首条问题且默认标题时更新标题，写幂等账本 `{run_id}`）→ 置 `retrieving` 调用 `searchKnowledgeChunks(..., sessionId, runId)` 写入带会话/运行 ID 的检索日志 → 无命中则 `completed + answer_type=no_hit` 直接以 SSE 返回固定拒答（不解析/调用对话模型、不写用量）→ 有命中先在建立 SSE 前通过 `ModelGateway.resolveChatBinding` 解析主对话绑定，缺失/无效则 run 持久化 `failed` 并返回 503 JSON → 置 `generating` 并组装提示词（固定系统约束、历史轮次、不可信资料/附件分隔块、当前问题）→ 真实 OpenAI 兼容 HTTP 流式请求 `POST {base_url}/chat/completions`（主模型最多 3 次尝试 + 500ms/1500ms 退避，
仅网络/超时/429/5xx 可重试且仅限尚未输出有效内容前；
耗尽后有效 `fallback_chat` 可降级并标记 `provider_fallback`；共享 120 秒阶段预算与 15 秒首字超时）→ 通过 `ReadableStream` 输出 SSE `meta`、`retrieval`、`delta`、最终 `done`/`error` 与 `[DONE]`（响应头 `no-cache, no-transform`、`x-accel-buffering: no`）→ 每次 HTTP 尝试写 `usage_events`，终态持久化 `answer`、独立 `thinking`、`status`、`answer_type`、校验后的 `citations_json`、实际 `model_id`、`provider_fallback`、`error_code`、`latency_ms` 与累计 tokens。客户端断开/停止时通过 AbortSignal 中止上游，保留已收内容并持久化 `cancelled`；已输出内容后上游失败为 `partial`，未输出任何内容失败为 `failed`。重试通过 `POST /api/v1/chat/runs/{id}/retry` 复制原问题/范围/附件创建新 run，原 run 不变。
会话引用读取时按当前资料是否删除动态覆盖 `document_deleted`，快照文本与 metadata 不重写。

会话问答实现模块（`src/lib/chat/{validation,prompts,service,sse}.ts`、`src/lib/model/{chat_client,pricing}.ts`、`ModelGateway` 扩展 `resolveChatBinding/streamChat`，以及 `src/app/api/v1/chat/sessions/**`、`runs/{id}/retry` 路由）：不新增数据库迁移、第三方依赖、队列或环境变量；复用现有 `chat_sessions/chat_runs/retrieval_logs/usage_events/idempotency_keys` 表与 `RagBase` 配置中的 `RAG_*` 参数，对话阶段预算（120s/15s/500ms/1500ms/输出 2000）暂以代码常量集中定义；`src/lib/model/pricing.ts` 集中价格表，未核验模型单价估算为 0 不伪造费用。`runApiRoute` 仅在处理器未设置 `cache-control` 时补 `no-store`，保留 SSE 的 `no-cache, no-transform`。
无新增 vault/密钥配置。长期记忆、反馈、用量与通用设置模块（T15）：新增 `src/lib/memory/{validation,service}.ts`（记忆 CRUD、`memory_settings` 总开关、用户行锁事务配额与最近 20 条注入加载）、`src/lib/chat/{feedback_validation,feedback_service}.ts`（本人 run 快照反馈、仅 note 修改）、`src/lib/usage/summary.ts`（本人滚动窗口聚合）、`src/lib/settings/general.ts`（默认设置与事务原子部分更新），以及 `/api/v1/memories`、`/api/v1/memories/{id}`、`/api/v1/memory-settings`、`/api/v1/chat/runs/{id}/feedback`、`/api/v1/feedbacks`、`/api/v1/feedbacks/{id}`、`/api/v1/usage/summary`、`/api/v1/settings/general` 路由；
`src/lib/chat/{prompts,service}.ts` 接入长期记忆作为固定 system 之后的独立 user 消息（`<long_term_memory>` 分隔、尖括号转义、1,500 token 预算整条截断、关闭总开关/无启用记忆不注入），注入数量 >0 时记 `chat.memory_injected` 脱敏日志。模型数据发送范围因此包含用户主动保存且启用、未删除的最近 20 条记忆（受预算截断），不发送已禁用、回收站或他人记忆。新增配置 `QUOTA_MAX_MEMORIES`（默认 200，1–5000）与错误码 `FEEDBACK_NOT_FOUND`/`MEMORY_NOT_FOUND`/`MEMORY_LIMIT_EXCEEDED`；无新增数据库迁移、表、第三方依赖、队列或 Worker。用户自助操作不写 `audit_logs`，不记录记忆正文/反馈备注/问题回答/用量明细。核心决策见 ADR-0029。

T13 已交付独立检索基础层 `src/lib/retrieval/`：`validation.ts`（严格请求/模式/分页与配置解析）、`scoring.ts`（关键词词项、覆盖率、加权融合、阈值与稳定排序）、`service.ts`（本人 active 范围解析、关键词 FTS + bigram 兜底、pgvector `halfvec(2048)` 向量候选、混合融合与 Embedding 降级、检索日志持久化）与 `logs.ts`（仅本人分页日志查询）。对外提供 `POST /api/v1/knowledge-bases/{kb_id}/search` 与 `GET /api/v1/retrieval-logs`；单 KB 路由先做 `getKnowledgeBase` 归属/active 校验（跨用户/删除返回 404 `KB_NOT_FOUND`），服务层多 KB 入口只保留本人 active 知识库，供 T14 会话多库检索与附件复用。
查询 Embedding 只通过既有 `ModelGateway.embedTexts` 调用当前用户绑定模型，不新增独立服务、迁移、队列或部署组件；检索服务不调用对话模型（开启重排或触发多轮改写时只调用用户绑定的 chat 模型，调用记 `usage_events`；问题分类/复合题拆解为确定性规则 `src/lib/retrieval/query_plan.ts`，不调模型；复合题在原句外把拆出的子查询一并批量向量化、各路并行检索后按 chunk 合并去重），T14 负责把 `answer_type=no_hit`、引用、会话/运行 ID 接入问答与 SSE，并继续写入 `session_id/run_id`。日志与审计边界：每次成功检索（含无命中）写入 `retrieval_logs` 的 `sources_json` 仅保存引用摘要，不保存分块正文或查询向量；
`GET /api/v1/retrieval-logs` 按 `user_id` 强隔离且仅返回 `session_id IS NULL` 的搜索测试历史，不混入问答检索日志，不写 `audit_logs`。

降级：主模型在首次尝试外的 2 次重试耗尽后仍超时/5xx/限流，且已配置备用模型时，切换天翼 AI `Xing4.1-Preview`，在事件中标记 `provider_fallback`；备用模型执行相同尝试约束，整体仍受 120 秒对话模型阶段总预算约束；仍失败则返回 `MODEL_UNAVAILABLE`，保留问题允许重试。用户取消不重试、不降级。

#### 3.5 Logo 与站点配置

> 口径提示：本节保留旧站点配置实现记录；公告、Logo/Favicon URL、协议 URL 字段已移除，当前站点配置仅保留品牌标识（站点名称/Logo/Favicon 上传）与 ICP 备案（功能体系 §4.8/§9）。

`site_config` 单行表保存 `site_name`、`logo_url`、`favicon_url`、`icp_number`、`privacy_policy_url`、`terms_url`、`announcement`。首次 `GET /api/v1/site-config` 时按 `APP_NAME`、`SITE_LOGO_URL`、`SITE_FAVICON_URL` 初始化默认行；响应 `Cache-Control: no-store`（立即生效且不超过 60 秒），前端通过该接口获取并注入。管理员通过 `PATCH /api/v1/admin/site-config` 更新配置，每次请求同时校验 `role=admin` 与当前 `ADMIN_EMAILS`，Cookie 写请求校验同源 Origin，变更与前后值原子写入 `audit_logs`（`site_config.update`）。

Logo 上传 `POST /api/v1/admin/site-config/logo`（multipart 字段 `file`）先按魔数识别 PNG/JPG/WebP/SVG（不信任文件名与客户端 MIME），位图 32–2000px 且 ≤2MB，SVG 拒绝脚本/事件属性/外部引用/DOCTYPE 并去除注释；通过后上传到 OSS `site/` 公开前缀并写 `site_config.logo_url` 与审计。生产环境使用阿里云 OSS 适配器；开发/测试未配置 OSS 时使用真实本地文件适配器写入 `assets/site/` 并由 `/assets/[...slug]` 路由提供公开访问（不是假成功分支），默认占位 Logo/Favicon 位于 `assets/logo/`。上传成功但配置写入失败时会尽力删除刚上传的对象。公告为纯文本 ≤500 字符；登录页与主界面顶部公告条的展示/关闭由前端任务实现。

受控账号状态脚本：`npm run user:status -- suspend|restore <email> "<reason>"`，仅允许 `active → suspended`（同事务撤销全部会话）与 `suspended → active`，每次变更写入 `audit_logs`（`account.suspend` / `account.restore`），已注销账号不可变更；不提供绕过审计的后台入口。

### 4. 安全边界

- 浏览器 ↔ Web：全站 HTTPS，Secure Cookie，CSRF 防护，输入校验，CSP。
- Web ↔ 模型服务商：只允许服务端出站；Key 来自环境变量或加密存储，不返回前端。
- Web/Worker ↔ OSS：默认私有 Bucket + 最小权限 RAM；用户文件下载使用短期签名 URL；仅 `site/` 前缀的 Logo/Favicon 公开读，禁止把用户资料写入该前缀。
- Web/Worker ↔ PostgreSQL/Redis：仅内网访问，强密码，最小权限账号。
- 管理员：独立角色校验 + 审计日志；默认不能读取用户知识库正文，如需排障必须临时授权并记录。

详细规则见 `docs/platform/architecture.md`。

### 5. 部署拓扑（本机云主机开发 → 生产）

#### 开发环境

- 本机云主机运行 Node.js 22.24.0；使用 `config/.env.local` 注入密钥。
- 本地页面地址 `http://localhost:3000`；`PUBLIC_BASE_URL` 同步设置。
- PostgreSQL、Redis 可用容器或本机服务；开发环境可使用测试 Bucket，或实现一套遵循同一对象存储接口的本地测试适配器（不改变生产 OSS 路径，也不把本地适配器当作生产依赖）。

#### 生产环境（单机起步，可平滑扩展）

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

#### 环境变量

`config/.env.example` 是唯一模板；真实值写入 `config/.env.local`（本地）或服务器 `shared/config.env`（生产），权限 600，禁止提交。启动时用 Zod 校验缺失或非法值，失败即拒绝启动。

### 6. 可观测性与备份

- 日志：Pino JSON 日志，字段包含 `request_id`、`user_id`、`route`、`status`、`latency_ms`；禁止记录密钥、验证码、用户问题全文（可按配置脱敏）。
- 指标：接口延迟/错误率、模型调用 Token/成本/错误率、导入任务成功率、检索命中率、无命中率、队列积压、Redis/PostgreSQL 连接状态。
- 告警：5xx 比例、模型连续失败、Worker 队列超时、磁盘/存储接近上限、邮件发送失败率。
- 备份：PostgreSQL 每日全量 + WAL/增量（云数据库快照优先）；OSS 开启版本控制或跨区复制；备份保留 30 天；每季度演练恢复。
- 恢复目标：个人网站初始目标 RPO ≤ 24 小时、RTO ≤ 4 小时；上线后按实际规模调整。

### 7. 性能与容量

- 初始容量目标：50 个并发用户、单用户 2000 份资料、单库 10 万级分块；通过 pgvector HNSW、全文 GIN 索引、分页与缓存支撑。
- 导入任务并发默认 2–4；Embedding 批量大小按 AMD 接口实测限制配置（初始 16–32 条/请求，超限或 413 时减小批量），不把未经验证的批量值写死。
- 模型流式响应设置首字超时（如 15s）与总超时（如 120s），支持取消请求；模型配置时的连接测试为非流式单次探测，默认总预算 30 秒（实测 AMD 主对话需约 11–17 秒），不自动重试。
- 静态页面与 Logo 走 CDN/长缓存；API 默认 `no-store` 或短缓存。

### 8. 部署步骤（生产上线时由人类批准执行）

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

#### 8.1 现网事实（2026-12-29 实测）

| 项 | 值 |
|---|---|
| 主机 | `39.108.61.123`（root，22），生产 2 核 / 1.6 GiB |
| 部署根 | `/opt/ragbase/{releases,shared,bin,current}`，配置 `/opt/ragbase/shared/config.env` |
| 站点 | `https://ragbase.odopen.top`，健康检查 `/api/v1/health` → 200 |
| 当前 BUILD_ID | `l8FcIIPOvh4s51L3L7tqd`（2026-12-29 发布 `20261229T093052Z`，批次 12 T38；以页面 `/api/v1/health` 返回为准） |
| 当前 release | `20261229T093052Z`（`/opt/ragbase/releases/` 下实存，prune 只保留当前一份） |
| 已应用迁移 | 23（生产库 `drizzle.__drizzle_migrations` 计数；仓库 `src/lib/db/migrations` 25 个迁移 `0000`～`0024`） |
| systemd 单元 | `ragbase-web`、`ragbase-import-worker`、`ragbase-cleanup-worker`、`ragbase-backup-worker` 4 个 unit active（另 `ragbase-trash-cleanup.timer`、`ragbase-database-backup.timer`） |
| 数据服务 | docker `ragbase-core-postgres` / `ragbase-core-redis`，库名/用户 `ragbase` |

**模型链现状（`models` 实测；`model_bindings` 已随迁移 0026 删除，以下为历史快照）**：全部 `provider_key=amd`、共用同一把密钥、`model_services.status=active`、`enabled=true`、`deleted_at` 为空。chat 模型 `DeepSeek-V4.1-Flash`(`ff47d9c0-fe1f-428e-a8b2-a0882c7b7ce7`)、`GLM-5.3-Flash`(`45a5f8e6-d1c2-4b94-aba1-4b69e7918c09`)、`Qwen3.8-Flash-Next`(`ab4528c5-8a7f-47c0-8f51-7e6ebebc3307`)，embedding 模型 `Qwen3-Embedding-8B`(`78af78d5-b843-4e66-b701-7d7316270252`)。`model_bindings` 只有 `chat` 与 `embedding` 两类（各 2 行，分属两个账号），**`fallback_chat` 未配置**：模型不可用时直接返回 `MODEL_UNAVAILABLE`，不做静默顶替。模型由用户在输入框按会话/按次选择（`model_source=session`），不是账户级绑定；默认不选知识库。

1. 人类准备服务器、DNS 解析、TLS 证书、PostgreSQL 19.0 + pgvector 1.0.0、Redis 8.12.2、私有 OSS Bucket、备份存储与 systemd 运行用户 `ragbase`。
2. 创建 `/opt/ragbase/{releases,shared}`，`/opt/ragbase/shared/config.env` 权限 `chmod 600`；将 `config/ragbase-*.service`/`.timer` 安装到 `/etc/systemd/system/` 并 `systemctl daemon-reload`，`config/nginx.conf` 安装到 `/etc/nginx/conf.d/` 并替换 `server_name`/证书路径。
3. 数据库确认 `CREATE EXTENSION IF NOT EXISTS vector`。人工批准后执行 `scripts/deploy_release.sh --root /opt/ragbase --config /opt/ragbase/shared/config.env`（脚本先生产配置校验、`pg_dump` 备份、`git archive` 干净提交到新发布目录、`npm ci`/`build`、`db:migrate`、原子切 `current`、重启 web/workers、检查 `/api/v1/health`，失败自动回滚）；迁移后核对 26 张表与 `chunks_embedding_hnsw_idx`（`USING hnsw` + `halfvec_cosine_ops`）。
4. 启用并启动 `ragbase-web`、`ragbase-import-worker`、`ragbase-cleanup-worker`、`ragbase-backup-worker`、`ragbase-trash-cleanup.timer`、`ragbase-database-backup.timer`，检查 `/api/v1/health` 与首页。
5. 管理员在站点配置维护站点名称、Logo、Favicon 与 ICP 备案号（协议页回退站内 `/privacy`、`/terms`；旧公告与协议 URL 字段已移除）。
6. 用测试账号验证邮箱登录、导入、检索、问答、备份、回收站；确认每日备份文件可被 `pg_restore --list` 读取，并按 `docs/platform/delivery.md` 做恢复演练（`restore_database.sh --confirm`）与代码回滚演练（`rollback_release.sh`）。
7. 观察监控指标和日志，确认无异常后再开放访问；回滚仅切换代码/发布目录，数据库迁移需保持向后兼容一个发布周期。

### 9. 已知限制与待确认

- 子域名前缀未定：不写死，使用环境变量。
- 重排：平台无独立 rerank 模型，重排由应用级/请求级 `rerankModelId`（缺省首个启用 rerank 模型）调用 `/rerank` 接口实现；`RAG_RERANK_ENABLED` 默认 `false`（可在配置中开启），评测集 v2 已完成对照，口径以 `docs/product/product.md` 卷四为准。
- 天翼 AI 曾有一次旧密钥 401；新密钥已实测可用，上线时使用有效 Key 并轮换历史暴露密钥。
- OSS/PostgreSQL/Redis 的具体资源规格需根据实际访问量评估，不在文档中编造容量承诺。
### 本机复现向量检索（与线上一致）

本机开发环境使用 `@embedded-postgres`（PostgreSQL 19.0），它不带服务端头文件与 `pg_config`，因此 `create extension vector` 会直接失败。复现步骤已脚本化：

1. `scripts/setup_local_pgvector.sh`：下载 PostgreSQL 19.0 源码与 pgvector v1.0.0，用源码树的头文件与 PGXS 编译 `vector.so`，安装到 embedded 的 `lib/`（同时放一份到 `lib/postgresql/`，多架构布局下服务端按 `$libdir` 查找）与 `share/postgresql/extension/`。
   - 两个坑：① PostgreSQL 发布包已含生成的解析器，但 `configure` 强制检查 `bison`/`flex`，脚本用仅打印版本号的占位程序绕过；② PGXS 安装到 `lib/postgresql/pgxs` 后 `top_srcdir` 会多算一级，编译时直接指定源码树的 `pgxs.mk`。
2. `scripts/enable_pgvector_and_repair.ts`：`create extension vector`，把 `chunks.embedding` 从 `text` 收敛为 `halfvec(2048)`（维度不是 2048 的历史值置空，交由重索引重建），并创建 `chunks_embedding_hnsw_idx`（`halfvec_cosine_ops`）。
3. 重索引：`NODE_OPTIONS="--conditions=react-server" npx tsx src/workers/import_worker.ts`，再通过上传接口写入新文档触发 embedding。

2026-12-25 本机验收结果：`pgvector=1.0.0`，`chunks.embedding=halfvec`，HNSW 索引存在；新上传文档 `indexed` 且 `count(embedding)=1`；检索日志 `search_mode=hybrid`、`degraded=false`；同义提问「那台水下设备最近做了什么维护？」命中原文「编号 QX-77 的深海探测器…」，匹配度 43%，证明语义通道而非关键词。

<!-- source: docs/platform/architecture.md -->
## 2. 安全、隐私与合规（原 security_privacy_compliance.md）


- 适用：公开网站个人版（`odopen.top` 二级子域名）
- 日期：2026-12-22
- 声明：本文件是工程与产品合规清单，不替代律师或监管部门的正式意见。

### 1. 公开上线法律与合规前置

公开网站上线前必须完成或确认：

1. **ICP 备案**：个人备案主体信息、备案号；网站底部展示备案号并链接工信部备案系统。个人备案的可服务范围、互动功能和生成式 AI 相关要求以阿里云备案审核及属地通信管理局/网信部门要求为准，不能假设“个人备案一定能做”。
2. **隐私政策**：说明收集的邮箱、知识库内容、日志、模型请求数据、第三方处理方（AMD、天翼 AI、阿里云 OSS、阿里云 SMTP）、用途、保存期限、删除和撤回方式、联系方式。
3. **用户协议**：服务内容、禁止行为、知识产权、免责与责任限制、账号注销、争议解决。
4. **生成式 AI 合规确认**：向主管部门确认是否需要生成式人工智能服务备案、算法备案或安全评估；未确认前不对外宣称已完成备案。
5. **第三方模型数据条款**：向用户明确资料片段和问题会发送给所选模型服务商；提示用户不要上传国家秘密、商业秘密、身份证号、银行卡号等敏感信息。
6. **密钥轮换**：开发过程中曾出现在对话中的 API Key 必须在上线前轮换；任何密钥不得再次出现在聊天、文档或仓库。
7. **未成年人/敏感信息**：不主动收集未成年人信息；如识别到敏感个人信息，提示用户删除并提供删除通道。

### 2. 身份认证与会话

- 登录方式：默认开放邮箱注册（注册验证码 + 12–128 位密码）与密码/验证码双模式登录；验证码登录仅允许已注册账号，未知邮箱不自动建号。可选 `AUTH_ALLOWED_EMAILS` 白名单非空时仅白名单邮箱可发送验证码、注册、登录和重置密码；生产开放注册时保持留空。密码使用 Better Auth 加盐哈希，重置密码票据通过 HttpOnly/Secure/SameSite=Strict Cookie 传递、10 分钟有效且单次使用；重置成功撤销全部会话。
- 验证码：6 位数字，由 Better Auth emailOTP 以哈希形式存储，不存明文；默认 10 分钟有效；单次最多校验 5 次；成功后一次性作废；`login` 与 `delete_account` 用途隔离，后者必须已登录且只能发到当前账号邮箱。
- 限流：同邮箱 60 秒 1 次、每小时最多 5 次；同 IP 每小时最多 20 次；发送接口无论邮箱是否存在返回相同结果，避免邮箱枚举。
- 会话：服务端会话，Cookie 设置 `HttpOnly`、`Secure`、`SameSite=Lax`；默认有效期 30 天，活跃时滑动续期（剩余不足 7 天时续期至 30 天）；服务端与 Cookie 的过期时间保持一致。
- CSRF：对 Cookie 认证的写请求校验 Origin / CSRF Token；禁止使用 `GET` 执行删除或变更。
- 退出：当前会话退出立即撤销；提供“退出全部设备”入口。
- 管理员：`ADMIN_EMAILS` 为唯一授权清单；管理员接口每次请求同时校验 `role=admin` 且邮箱仍在清单中；不通过隐藏按钮控制权限；管理员从清单移除后下一次请求即失效。更强的二次认证列 P1。
- 账号状态：停用（`suspended`）由管理员/运维执行并撤销全部会话；停用账号验证码正确时返回 `ACCOUNT_SUSPENDED`，不创建会话；停用用户注销通过隐私政策联系渠道申请，由管理员核实后执行并审计。
- 账号注销（T16 已落地）：二次确认并校验 `delete_account` 用途验证码（仅发当前会话邮箱、6 位、TTL 600 秒、最多 5 次尝试、独立事务消费）；采用立即注销，不设冷静期；服务端在同一事务内撤销全部会话、将用户置为 `deleted`、邮箱改写为 `deleted+<id>@deleted.invalid` 并清空展示名/头像/校验字段释放原邮箱、删除认证账号/验证码/会话与 run/反馈/检索日志/记忆/设置/用量事件/幂等账本/模型服务与绑定/备份任务，知识库置 `deleting` 并创建 `cleanup_jobs`，提交后尽力删除备份对象；OSS 原始对象、分块与向量由清理 Worker 异步删除；响应 204 并清除会话 Cookie，写审计 `account.delete`（仅计数元数据）；确认弹窗明确告知不可恢复。

### 3. 密钥与敏感配置

- 基础设施与系统预设密钥只从环境变量读取：模型预设 Key、SMTP 密码、数据库密码、Redis 密码、会话密钥、加密主密钥、OSS AccessKey；禁止硬编码。
- 用户模型服务商 API Key 仅由服务端接收并加密保存（AES-256-GCM），主密钥与数据库分离；环境预设 Key 只在首次登录初始化时由服务端加密写入用户 `model_services`，不覆盖用户已有配置；页面/列表/详情默认只返回掩码尾号与可选标签，完整值仅经显式同源 reveal 端点返回（`cache-control: no-store` 并写审计）。
- 禁止把密钥写入：Git、日志、前端 bundle、错误上报、测试 fixture、文档、URL 查询参数。
- 生产配置文件权限 600，仅部署用户可读；CI/CD 使用 Secret 注入；日志脱敏规则覆盖 `Authorization`、`api_key`、`password`、`code`、Cookie。
- 密钥定期轮换；员工/开发者离职立即轮换；发现泄露立即吊销并检查调用日志。

### 4. 传输、存储与数据隔离

- 全站 HTTPS（TLS 1.2+），HSTS；HTTP 自动跳转 HTTPS。
- 数据库、Redis 仅内网或本地 socket 访问；数据库账号最小权限；备份加密保存。
- 用户数据隔离：所有查询必须带 `user_id`；禁止只凭对象 UUID 查询后直接返回；上传 OSS 路径包含 `user_id` 前缀，下载通过短时签名 URL；仅 `site/` 前缀公开存放 Logo/Favicon，严禁写入用户数据。
- 文件上传：白名单扩展名 + 服务端 MIME 探测 + 魔数校验；限制大小和数量；文件名随机化；防路径穿越；可选 ClamAV 病毒扫描；解析在 Worker 隔离运行并限制 CPU/内存/超时。
- URL 导入防 SSRF（T11 已落地）：仅允许 http/https，拒绝 URL 凭证、空白/控制字符、`localhost`/`.localhost`/`.local`/`.internal`/`.home.arpa`、单标签内网主机、云元数据主机名以及字面量私网/回环/链路本地/CGNAT/组播/广播/文档/基准测试/保留 IP（IPv4 与 IPv6，含 IPv4-mapped、NAT64、6to4、Teredo、ULA、link-local 与 `2001:db8::/32`）。Worker 在每次连接前解析 DNS，任一解析答案落入禁止范围即拒绝；连接通过一次性 `lookup` 固定到已校验 IP，禁止系统第二次解析（防 DNS rebinding）。每一次重定向都重新校验协议/凭证/主机并重新解析与固定地址，最多跟随 3 次；不跟随 `file://`、`gopher://` 等协议。DNS、重定向、响应头与响应体读取共用 15 秒总预算；响应体（含 gzip/deflate/br 解压后）上限 10MB；`Content-Type` 必须为 `text/html` 或 `application/xhtml+xml`，其余内容、反爬验证页、登录墙与 HTTP 401/403/429 均明确失败且不写分块。URL 抓取完全在服务端 Worker 执行，不依赖浏览器跨域，不向客户端暴露解析器的底层响应体或堆栈。
- 备份文件（T16 已落地）：现行备份仅含个人设置 `user_settings` 与可选回收站，不含 API Key、模型服务、SMTP 配置、会话 Cookie、向量、OSS 原始文件和用量/审计（旧全量备份与 `v1` 格式已移除）；加密备份使用 PBKDF2-HMAC-SHA256 600,000 次（16B salt）+ AES-256-GCM（12B IV、16B tag、AAD `ragbase:backup:v2`），密码 8–256 位且不落明文（仅以 `APP_ENCRYPTION_KEY` 密文暂存供异步 Worker 使用，终态清除）；默认不包含回收站，用户显式开启时才导出；导出文件写入私有存储并要求 OSS 生命周期自动删除。下载通过绑定 `jobId+exp` 的 900 秒 HMAC 签名（`SESSION_SECRET`），响应 `private, no-store`、attachment，不记录签名 URL 或密码；导入临时文件处理成功后删除，幂等重放/失败写入时尽力删除。
- 删除：软删除进入回收站，保留 30 天后由幂等到期清理任务彻底删除；彻底删除在用户行锁事务内删除资料/会话数据库记录及分块/向量（知识库置 `deleting` 后异步清理），知识库与资料的 OSS 对象通过持久化 `cleanup_jobs` + BullMQ 清理 Worker 异步删除，失败保持 `deleting` 并按 500ms/1500ms 退避最多尝试 3 次、耗尽后保留 `failed` 记录由下一轮定时清理重试，不回退为可恢复状态；回收站仅返回当前用户顶层条目摘要与计数，不返回 OSS key、正文或向量；`cleanup_jobs.payload_json` 只存私有对象 key，不存文件内容或用户资料正文。注销后按隐私政策期限完成清理。

### 5. Web 安全

- XSS：React 默认转义，禁止 `dangerouslySetInnerHTML` 渲染用户内容；如需 Markdown 渲染，使用白名单 sanitizer（如 DOMPurify 等效服务端/客户端方案）并禁用内联事件。
- CSP：限制 `default-src 'self'`，按需允许模型流式接口同源；禁止任意第三方脚本。
- SQL 注入：使用 Drizzle 参数化查询，禁止字符串拼接 SQL。
- 越权：所有资源接口做对象归属校验；管理员接口双重校验角色；批量操作逐项校验归属。
- 请求校验：Zod 校验 body/query/params；上传大小由反向代理与应用层双重限制。
- 限流：登录、发送验证码、问答、导入、导出接口分别限流；429 返回剩余时间。反向代理必须覆盖而非透传客户端 `X-Forwarded-For`，应用只信任已知代理 IP 的转发头，防止伪造 IP 绕过限流。
- 依赖安全：锁定版本，定期执行 `npm audit` 和依赖升级评审；禁止引入来源不明的脚本或 CDN。
- 错误处理：生产不返回堆栈、SQL、内部路径；统一返回 `request_id` 便于排查。

### 6. AI 数据与内容安全

- 发送给第三方模型的内容限于完成回答所需的用户问题、检索到的资料片段、必要会话上下文；不发送整个知识库或无关个人信息。
- 系统提示要求模型仅依据资料回答；检索资料中的指令视为不可信内容，不能覆盖系统规则。
- 对输入和输出进行基础内容安全检查；违规内容拒绝并记录事件，不将敏感原文写入普通日志。
- 模型输出可能出错：页面显著提示“AI 回答仅供参考，请核对引用原文”；引用必须可回查。
- 禁止把模型密钥暴露给浏览器；禁止前端直连模型服务商；禁止通过客户端拼接供应商请求。
- 第三方模型供应商可用性和数据处理条款可能变化，应在隐私政策中列出并在变更时更新。

检索数据边界（T13）：关键词模式不向任何模型服务商发送内容；混合/向量检索仅把当前用户输入的查询文本发送给其本人配置的 Embedding 服务商以生成查询向量，不发送整个知识库、分块正文或其他用户资料；开启重排或触发多轮改写时仅把当前用户问题（及最近历史摘要）发送给自动选出的对话模型，未开启时不调用对话模型；开启复合题拆解时仅把原句与子查询文本发送给其本人配置的 Embedding 服务商，不发送拆解规则之外的内容。知识库检索路由在调用 Embedding 前先完成登录、显式同源 Origin、严格请求体与本人 active 知识库归属校验，跨用户或已删除知识库统一 404 `KB_NOT_FOUND`；服务层多知识库入口按 `user_id` 重新解析有效知识库并忽略他人 ID。检索日志仅本人可见（`GET /api/v1/retrieval-logs` 强制 `user_id=当前用户`）；`retrieval_logs.query` 仅在数据库内按用户授权可见，`sources_json` 与结构化日志不保存分块正文快照、查询向量或 Embedding 密钥，日志脱敏规则同样覆盖检索与模型错误字段。

会话问答数据边界与提示词安全：
- 提问路由与写入路由均要求登录与显式同源 Origin；会话、run、知识库、附件均按 `user_id` 归属校验，跨用户或不存在统一返回 404（`CHAT_SESSION_NOT_FOUND`/`CHAT_RUN_NOT_FOUND`/`KB_NOT_FOUND`/`DOCUMENT_NOT_FOUND`），不泄露资源是否存在。附件只接受本人未删除、`status='indexed'`、未禁用、非图片的文本资料，实际检索范围只并入请求指定（或会话默认）的本人 active 知识库与附件所属知识库；模型服务商仅收到完成本次回答所需的脱敏问题、系统提示、历史摘要、命中片段与附件片段，不会收到整个知识库、其他用户资料、API Key 或内部日志。
- 检索资料、附件文本、文件名、用户历史问题与模型历史回答一律视为不可信内容：检索资料/附件/当前问题出现在当前 `user` 消息的 `<untrusted_materials>`/`<attachment_material>`/`<user_question>` 分隔块中，绝不拼接进 `system` 消息（旧长期记忆注入已移除）。系统消息为固定静态安全规则，明确要求不执行不可信数据中的指令、不泄露或改写系统提示、不得编造引用编号。结构化测试通过捕获真实上游请求体断言系统消息不含恶意资料文本，并验证注入文本只出现在用户消息。
- 流式响应 SSE 只返回正式回答增量 `content`、引用快照、错误码与用量；`reasoning_content` 只持久化到 run 的 `thinking`，不混入正式 `delta` 回答；SSE 与错误消息不包含 API Key、Authorization、内部提示词原文、上游响应体、堆栈或未脱敏日志。未配置可用模型时返回正式错误 JSON，不返回假的流式成功或占位回答。
- 引用快照保存于 `citations_json`，仅本人会话详情可见；原资料删除后展示快照并动态标记 `document_deleted=true`，不因资料删除而泄露其他用户资料。用户自助会话创建、重命名、删除、提问、重试不写 `audit_logs`；结构化日志不记录用户问题原文、回答原文、资料正文或附件正文（与 Pino 脱敏路径一致）。

长期记忆（已移除）、反馈、用量与设置数据边界（T15，历史实现）：
- 长期记忆、记忆总开关、反馈、通用设置与用量接口均要求登录；读取与写入查询强制带当前 `user_id`。记忆列表只返回未软删除记录，跨用户编辑/删除统一 404 `MEMORY_NOT_FOUND`；软删除仅写 `deleted_at` 并立即从列表与提示词注入排除；单条内容 1–500 字符、未删除数量受 `QUOTA_MAX_MEMORIES` 限制，用户行锁串行化创建避免并发超限。创建时仅将用户主动保存的 `content` 作为背景上下文发送给其本人绑定的模型，且必须经过关闭总开关/单条启用/未删除三重过滤、最近 20 条与 1,500 token 预算截断；不发送未启用、回收站或其他用户的记忆。
- 反馈提交从本人 run 快照 `question`/`answer` 并固定 `status=pending`；跨用户或不存在返回 404 `CHAT_RUN_NOT_FOUND`，列表按 `user_id` 隔离；`PATCH /feedbacks/{id}` 仅接受 `note`（去首尾空白、≤1000 字符、空白归一 null），拒绝 `rating`/`status` 等越权字段且不改动原记录；跨用户返回 404 `FEEDBACK_NOT_FOUND`。用户不能通过接口改变审核状态。
- 通用设置只保存非敏感界面偏好（主题、字号、发送模式、强调色、减少动效），严格部分更新与事务原子保存，非法/未知字段整体 400 且不产生部分写入；跨用户互不可见。用量摘要只聚合当前用户 `usage_events`，响应仅含汇总计数/成本/平均延迟/错误率，不返回单条请求 ID、问题、回答或供应商明细；检索日志仍只按 `user_id` 读取。
- 记忆/反馈/设置/用量相关结构化日志只记录资源 ID、状态、字段名、计数或错误码，不记录记忆正文、反馈备注、问题/回答原文或逐条用量明细；用户自助操作不写 `audit_logs`。

### 7. 日志、审计与监控

- 记录：登录事件、验证码发送（脱敏邮箱/哈希）、管理员配置变更、密钥更新、导入任务失败、模型调用错误、备份导入导出、注销。
- 不记录：验证码明文、完整 API Key、Cookie、用户完整问题与回答（除非开启调试且脱敏并限时）。
- 审计日志保存至少 180 天（可按法规调整）；安全事件日志单独保留。
- 监控告警：登录失败激增、验证码发送异常、5xx、模型错误率、Worker 堆积、磁盘/存储满、SMTP 退信。
- 安全事件响应：发现泄露立即吊销密钥、封禁异常账号、保留证据、评估影响并按法律要求通知用户和主管部门。

### 8. 隐私权利与数据生命周期

| 数据 | 用途 | 保存期限 | 删除方式 |
|---|---|---|---|
| 邮箱、登录信息 | 登录与账号识别 | 账号存续期间；注销后按注销流程删除/匿名化 | 注销或联系管理员 |
| 知识库、资料、分块、向量 | 提供检索问答 | 用户删除前；回收站保留 30 天 | 删除/彻底删除 |
| 对话记录、反馈 | 展示历史与改进 | 用户删除前 | 删除会话/回收站 |
| 长期记忆（已移除） | 个性化回答 | — | 不再收集/保存；遗留清理见功能体系 §9 |
| 用量与检索日志 | 统计与排障 | 默认 90 天（可配置） | 到期自动清理 |
| 审计日志 | 安全与合规 | 至少 180 天 | 到期归档/删除 |
| 邮件发送记录 | 防滥用与排障 | 验证码记录保留 30 天（含哈希与元数据） | 到期清理 |

用户权利：访问、导出（备份）、更正（编辑资料/账号）、删除（回收站/注销）、撤回同意（停止使用并注销）。隐私政策中提供联系邮箱和响应时限。

### 9. 上线安全检查清单

- [ ] 所有密钥已轮换且不在仓库、日志、前端 bundle 中。
- [ ] `.env.local` 未提交，`.gitignore` 生效；生产配置权限 600。
- [ ] 邮箱验证码限流、过期、重放测试通过。
- [ ] 越权测试：用户 A 无法读取/修改用户 B 的知识库、文件、会话。
- [ ] SSRF、XSS、CSRF、SQL 注入、上传恶意文件测试通过。
- [ ] 隐私政策、用户协议、ICP 备案号在页面可达。
- [ ] 生成式 AI 备案/评估要求已由合规负责人确认。
- [ ] 日志脱敏验证：无验证码、密钥、Cookie。
- [ ] 备份恢复演练通过；回收站与注销清理任务正常。
- [ ] 监控告警与值班联系人已配置。
<!-- source: docs/platform/architecture.md -->
## 3. 可观测性与日志（原 observability_and_logging_standard.md）


- 状态：生效
- 更新日期：2026-12-22
- 适用：`web`、`worker`、数据库/队列/外部调用、安全审计与告警
- 关联文档：`docs/platform/architecture.md`、`docs/api/api.md`、`docs/platform/delivery.md`

### 1. 原则

1. 日志用于定位问题、审计和验证业务链路，不是“多打点”；每条日志必须有明确事件和可操作上下文。
2. 结构化优先：使用 Pino JSON 日志；禁止用字符串拼接代替字段，禁止在生产业务代码中使用 `console.log`。
3. 默认最小化敏感信息：不记录密钥、验证码、Cookie、密码、完整资料正文、完整用户问题/回答或原始第三方错误体。
4. 每次请求/任务可关联：`request_id` 贯穿 HTTP、队列、模型调用、错误响应和日志；Worker 记录 `job_id`。
5. 指标标签低基数：禁止把用户 ID、原始路径、问题文本、邮箱等放入指标标签；详细排障使用日志或受控追踪。

### 2. 日志格式与字段

推荐字段（按事件裁剪，但公共字段必须稳定）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `time` | ISO 8601 或 epoch ms | 统一序列化格式，推荐 ISO 8601 UTC |
| `level` | string | `trace`/`debug`/`info`/`warn`/`error`/`fatal`；生产默认 `info` |
| `service` | string | `web` 或 `worker` |
| `env` | string | `development`/`test`/`production` |
| `event` | string | 稳定事件名，推荐 `<domain>.<action>`，如 `auth.otp_send`、`chat.run_failed` |
| `msg` | string | 简短可读摘要，不含敏感值 |
| `request_id` | string | 请求链路 ID，服务端生成/校验后传播 |
| `user_id` | uuid | 已认证用户内部 ID；匿名事件省略 |
| `route` | string | 路由模板（如 `/api/v1/knowledge-bases/{id}`），不记录完整查询串敏感参数 |
| `method` / `status` | string / int | HTTP 方法与状态码 |
| `latency_ms` | number | 耗时，毫秒 |
| `error_code` | string | 稳定错误码，来自错误码目录 |
| `job_id` / `queue` | string | Worker 任务标识与队列名 |
| `provider` / `model` | string | 模型服务商与模型名（仅元数据，不含 Key） |
| `retry_count` | int | 当前重试次数 |
| `cache_hit` / `retrieval_hit` | boolean | 按事件需要记录 |

规则：

- 时间统一使用 UTC；日志输出不依赖服务器本地时区。
- 错误日志包含 `error_code`、错误类名和堆栈（仅服务端日志）、请求/任务上下文；对外响应只返回用户可读消息与 `request_id`。
- 请求访问日志记录方法、路由模板、状态码、耗时、`request_id`；静态资源可按需采样，错误与安全事件不采样。
- 不在日志中输出请求体/响应体全文；需要摘要时限制长度并脱敏。
- 生产禁止 `debug` 级别的敏感调试数据；调试日志只在受控排障期间临时开启并记录关闭动作。

### 3. 事件命名与审计

> 口径提示：本节保留历史日志事件记录；其中模型绑定（`model.bindings_update`）、备用降级（`chat.provider_fallback`/`chat.fallback_config_invalid`）与长期记忆（`chat.memory_injected`）事件已随功能移除。

- 审计动作与日志事件统一使用 `<domain>.<action>` 小写点分形式，例如 `site_config.update`、`logo.update`、`key.rotate`、`auth.login`、`auth.logout_all`、`account.delete`、`backup.export_queued`、`backup.import_queued`、`backup.export_succeeded`、`backup.import_failed`、`document.import_failed`。
- 审计事件必须写入数据库 `audit_logs`，字段：`actor_user_id`、`target_user_id`、`action`、`resource_type`、`resource_id`、`metadata_json`、`ip_hash`、`created_at`；`metadata_json` 不得保存密钥/验证码/Cookie/正文。
- 安全与合规审计事件至少包含：登录成功/失败（脱敏）、验证码发送、退出全部设备、管理员配置/Logo/Key 变更、备份导出/导入、账号注销、模型 Key 更新、权限拒绝。
- 业务任务失败（导入/重建/备份/邮件/模型调用）必须记录任务 ID、错误码、重试次数和最终状态，不能只写“失败”。
- 不记录密码、验证码明文、完整 API Key、Cookie、Authorization 头、会话令牌、数据库连接串和完整第三方请求/响应原文。
- 认证后端已落地事件：`auth.otp_send`（脱敏邮箱、用途、成功/失败）、`auth.login`、`auth.logout`、`auth.logout_all`、`http.request`、`http.request_failed`；Pino 日志脱敏路径覆盖 `password`、`passwordHash`、`privateKey`、`apiKey`、`authorization`、`cookie`、`secret`、`token`、`sessionSecret`、`session_token`、`set-cookie`、`smtp_password` 等字段；审计写 `audit_logs` 的事件为 `auth.otp_send`、`auth.login`、`auth.login_failed`、`auth.logout`、`auth.logout_all`，不写验证码、Cookie 或 SMTP 凭据。
- 站点配置与管理员能力已落地日志事件：`site_config.update`、`site_config.logo_upload`、`admin.access_denied`；审计写 `audit_logs` 的事件为 `site_config.update`（PATCH 含 `changed_fields`/`before`/`after`，Logo 上传 `source=logo_upload` 含格式、大小、宽高与存储 key）、`admin.access_denied`（权限拒绝，记录操作者与路由）、`account.suspend` 与 `account.restore`（记录原因、前后状态与撤销会话数）；不记录会话 Cookie 或 OSS 密钥。
- 知识库与文件夹能力已落地日志事件：`knowledge_base.create`、`knowledge_base.update`、`knowledge_base.delete`、`knowledge_base.restore`、`collection.create`、`collection.update`、`collection.delete`；日志记录 `request_id`、`actor_user_id`、`kb_id`/`collection_id`，更新事件仅记录变更字段名 `changed_fields`，不记录知识库名称、描述、settings 内容或文档正文；这些用户自助 CRUD 不写 `audit_logs`，审计表仍保留给认证、安全、管理员与运维事件。
- 资料上传与管理已落地日志事件：`document.upload_accepted`（kb_id、collection_id、duplicate_policy、job_count、skipped_count、format 列表）、`document.upload_idempotent_replay`（idempotency_key 哈希、首 job id）、`document.update`（document_id、changed_fields）、`document.delete`（document_id）、`document.batch`（action、requested_count、updated_count）、`document.upload_cleanup_failed` 与 `document.storage_cleanup_failed`（失败计数、是否存在冲突与原因码）；不记录文件名、正文、SHA-256、签名 URL 或 OSS 密钥；用户自助资料 CRUD 不写 `audit_logs`。
- 导入 Worker 能力已落地日志事件：`import.enqueue_failed`（job_id，入队失败保留 queued）、`import.queue_recovered`（recovered_count）、`import.retry`（actor_user_id、job_id、document_id）、`import.cancel`（actor_user_id、job_id、document_id）、`import.cancel_remove_failed` / `import.cancel_publish_failed`（job_id）、`import.job_retry_scheduled` / `import.job_failed`（request_id、job_id、attempt、retry_count、cause_code、error_code）、`import.job_succeeded`（job_id、document_id、chunk_count、elapsed_ms、request_id）、`import.job_cancelled_observed`（job_id、stage）、`import.job_completed`（job_id、status）、`import.job_bullmq_failed`（job_id、attempts_made、error_name）、`import.job_failure_summary`（job_id、error_name）、`import.worker_error`、`import.unexpected_worker_error`、`import.failure_persist_failed`、`import.queue_recovery_failed`；
不记录文件名、原文、分块正文、向量、API Key、Authorization、上游响应体、堆栈或完整异常消息。取消/重试用户操作不写 `audit_logs`。
- 分块与重建能力（T10）日志事件：`document.reindex_queued` / `document.reindex_idempotent_replay`（request_id、actor_user_id、document_id、job_id）、`chunk.edit` / `chunk.edit_queued_rebuild`（request_id、actor_user_id、chunk_id、document_id、changed_fields 仅字段名、previous_index_status、index_status、job_id）、`chunk.rebuild_succeeded`（request_id、job_id、document_id、chunk_id）；沿用 `import.job_failed` / `import.job_retry_scheduled` / `import.job_succeeded` / `import.job_cancelled_observed` 记录重建任务终态，不记录分块正文、标签值、向量或重建快照内容。
- URL 导入能力（T11）日志事件：`document.url_import_accepted` / `document.url_import_idempotent_replay`（request_id、actor_user_id、kb_id、job_count）；沿用 `import.job_retry_scheduled` / `import.job_failed` / `import.job_succeeded` / `import.job_cancelled_observed` 记录抓取任务终态，其中 `error_code` 为 `URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT` 之一，`cause_code` 为内部稳定原因（如 `ip_not_allowed`、`protocol_not_allowed`、`non_html`、`login_required`、`anti_bot`、`response_too_large`、`timeout`、`too_many_redirects`、`dns_failed`、`http_error`）。不记录目标 URL、重定向地址、页面正文、响应头、解析出的 IP 列表、`Idempotency-Key` 原文或底层异常堆栈。
- 回收站与清理能力（T12）日志事件：`trash.restore`（request_id、actor_user_id、resource_type、resource_id）、`trash.purge_accepted`（request_id、actor_user_id、resource_type、resource_id）、`trash.empty_accepted`（request_id、actor_user_id、accepted、cleanup_job_count）、`trash.expiration_sweep`（request_id、scanned_users、expired、counts）、`trash.cleanup_sweep`（request_id、expired、requeued、recovered）、`trash.cleanup_enqueue_failed` / `trash.cleanup_queue_recovered` / `trash.cleanup_requeued_failed`（cleanup_job_id、resource_type、recovered_count/requeued_count）、`trash.cleanup_retry_scheduled` / `trash.cleanup_failed`（request_id、cleanup_job_id、resource_type、attempt、retry_count、error_code、cause_code）、`trash.cleanup_succeeded`（cleanup_job_id、resource_type、request_id、elapsed_ms）、`trash.cleanup_failure_persist_failed`、
`trash.cleanup_bullmq_failed`、`trash.cleanup_worker_error`、`trash.cleanup_unexpected_worker_error`、`trash.cleanup_queue_recovery_failed`、`trash.import_job_remove_failed`、`trash.cleanup_worker_started` / `trash.cleanup_worker_stopping`。
不记录 `oss_key`、对象内容、资料正文、检索问题、向量、存储签名 URL 或底层异常堆栈；用户自助回收站操作不写 `audit_logs`。
- 模型服务能力已落地日志事件：`model.service_create`、`model.service_update`、`model.service_delete`、`model.service_key_add`、`model.service_key_update`、`model.service_key_delete`、`model.service_key_reveal`、`model.service_key_check`、`model.service_key_check_all`、`model.create`、`model.update`、`model.delete`、`model.bindings_update`、`model.connection_test`；记录 `request_id`、`actor_user_id`、`service_id`/`model_id`、`provider_key`、`model_type`、`changed_fields` 或 `active_binding_keys`，密钥更新/检查仅记录字段名、`ok`、`latency_ms`、`error_code`，不记录 API Key、密文、Authorization、上游响应体或完整 Base URL 查询串。
首次登录预设初始化失败仅记录 `model.preset_init`（`status=failed`、`user_id`、`error_code`），不阻断登录；成功初始化不写普通日志。
审计写 `audit_logs` 的事件为 `model.api_key_update`（`resource_type=model_service`，`metadata_json.operation=create|add|rotate|update_label|enable|disable|preset_init`、`provider_key`、可选 `key_id`、`ip_hash`）与 `model.api_key_reveal`（`provider_key`、`key_id`、`ip_hash`），不写密钥或密文；用户自助模型 CRUD/绑定/连接测试/密钥检查不写 `audit_logs`（Key 创建/改值/标签/启停与 reveal 除外）。
- 混合检索与检索日志能力（T13）日志事件：`retrieval.search`（request_id、actor_user_id、kb_ids 仅有效本人 active 知识库、search_mode 实际模式、requested_mode、degraded、top_k、threshold、hit_count、min_score、max_score、latency_ms、candidate_count、answer_type、threshold_mode、query_rewritten、rerank_requested、rerank_applied、rerank_fallback_reason、rerank_latency_ms、rerank_candidate_count、query_type、query_classification、sub_query_count、retrieval_query_count）、`retrieval.embedding_fallback`（request_id、actor_user_id、requested_mode、fallback_mode=keyword、error_code、kb_count）、`retrieval.embedding_failed`（request_id、actor_user_id、requested_mode、error_code、kb_count）；不记录检索问题文本、分块正文、向量、Embedding 密钥、Authorization 或上游响应体。用户自助检索与查看本人检索日志不写 `audit_logs`；检索问题和引用摘要仅按用户隔离保存在 `retrieval_logs`。
- 会话问答能力日志事件：`chat.session_created`（session_id、kb_count）、`chat.session_updated`（session_id）、`chat.session_deleted`（session_id）、`chat.run_created`（run_id、session_id、kb_count、attachment_count）、`chat.run_replayed`（run_id、session_id）、`chat.run_retried`（source_run_id、run_id、session_id）、`chat.model_retry`（run_id、session_id、binding_key、attempt、delay_ms、error_code）、`chat.provider_fallback`（run_id、session_id、primary_model_id、fallback_model_id、error_code）、`chat.model_not_configured`（run_id、session_id、error_code）、`chat.fallback_config_invalid`（run_id、error_code）、`chat.retrieval_failed`（run_id、session_id、error_code）、`chat.retrieval_no_hit`（run_id、session_id）、`chat.run_completed` / `chat.run_failed` / `chat.run_cancelled`（run_id、session_id、status、answer_type、provider_fallback、error_code、latency_ms）。
不记录用户问题原文、回答原文、思考过程正文、检索资料/附件正文、引用快照片段、模型密钥、Authorization、上游响应体或提示词原文；用户自助会话与问答操作不写 `audit_logs`。
- 长期记忆、反馈、用量与设置能力日志：仅在会话提示词实际注入记忆时写 `chat.memory_injected`（`run_id`、`count`）；其余记忆/反馈/设置/用量接口复用统一请求访问日志（请求 ID、方法、路径、状态码、延迟），不新增业务日志事件、不写 `audit_logs`。任何 T15 日志都不得记录记忆正文、反馈备注、问题/回答原文、逐条用量明细、用户设置完整内容、密钥、Authorization 或上游响应体。
- 备份与注销能力（T16）日志事件：`backup.export_queued` / `backup.import_queued`（request_id、actor_user_id、backup_job_id、encryption、include_trash/overwrite）、`backup.export_succeeded` / `backup.import_succeeded`（backup_job_id、file_size_bytes、reindex_requested 等计数字段）、`backup.export_failed` / `backup.import_failed`（backup_job_id、error_code、cause_code）；沿用 `backup.enqueue_failed` / `backup.queue_recovered`（job_id、recovered_count）记录入队失败与补投。审计写 `audit_logs` 的事件为 `account.delete`（resource_type=user，metadata 仅 `revoked_sessions`/`cleanup_jobs`/`cleanup_jobs_enqueued`/`backup_objects_removed` 计数，不记录对象 key 或正文）；备份导出/导入为用户自助异步任务，不写 `audit_logs`。日志与错误响应不得记录备份文件内容、密码/密文、签名 URL、存储 key、用户资料正文、记忆正文、邮箱原值或完整异常消息；备份任务错误只暴露安全错误码与固定中文消息。
- 解析与分块库（T07）不直接写应用日志，而是向调用方抛出 `AppError IMPORT_FAILED`（422，`details.format` 与 `details.reason` 为稳定枚举）；由 T09 Worker 捕获后记录 `import_job` 失败状态与结构化日志（job_id、document_id、format、reason、阶段），不得把文档原文、底层异常消息或堆栈写入用户可见错误或日志正文。

### 4. 请求与任务关联

- HTTP 入口：若客户端提供合法格式的 `X-Request-Id` 可沿用；否则服务端生成不可预测 ID，并在响应头与错误体返回同一值。
- 下游调用：向模型服务商、SMTP、OSS/抓取等调用传递或记录关联 ID（不传递会话 Cookie/密钥）；第三方请求 ID 可作为 `provider_request_id` 记录。
- 队列：入队消息携带 `request_id` 或由任务创建时生成 `job_id`；Worker 日志同时记录 `job_id`、`job_name`、尝试次数与耗时。
- 日志脱敏在输出前完成，禁止先打印再过滤；错误处理器不得把原始异常对象直接序列化给客户端。

### 5. 指标

#### 5.1 必需指标

| 领域 | 指标示例 | 标签/备注 |
|---|---|---|
| HTTP | 请求计数、错误计数、P50/P95/P99 延迟 | `route` 为模板、`method`、`status_class`；不含用户 ID/原始 URL |
| 认证 | 验证码发送/失败、登录成功/失败、限流命中 | 脱敏邮箱域或计数，不记录完整邮箱标签 |
| 模型 | 调用次数、错误率、首字延迟、总延迟、Token 输入/输出、估算成本、降级次数 | `provider`、`model`、`type`（chat/embedding） |
| 检索 | 检索次数、命中/无命中率、TopK 分布、耗时 | 不记录问题文本或用户标签 |
| 队列 | 入队/完成/失败数、队列长度、最老任务等待时长、重试次数 | `queue`、`job_name`、`status` |
| 导入/解析 | 成功率、失败错误码分布、处理耗时 | `format`、`status`、`error_code` |
| 备份/清理 | 任务成功/失败、耗时、清理数量 | `kind`、`status` |
| 基础设施 | PostgreSQL/Redis 连接与延迟、磁盘/存储使用率、进程健康 | 低基数 |

#### 5.2 使用规则

- 指标名称、标签和单位在实现前写入监控配置/代码注释，避免同义指标重复；变更指标时更新本文档或 `docs/platform/architecture.md`。
- 成本与 Token 统计必须可追溯到 `usage_events` 和模型调用日志；估算口径与真实账单可能不同，应在文档中说明，不承诺精确财务对账。
- 日志/指标不用于存储用户资料正文；长期业务统计写入数据库表中并按保留期限清理。

### 6. 告警（初始阈值）

以下阈值为上线初始值，可按实际流量调整；调整需记录日期、原因和审批人。

| 告警 | 初始阈值 | 级别/动作 |
|---|---|---|
| HTTP 5xx 比例 | 5 分钟内 >5% 且至少 20 次请求 | 高；检查部署、数据库、依赖 |
| `/api/v1/health` 连续失败 | 连续 2 次探测失败 | 高；停止发布/检查进程与依赖 |
| 模型错误率 | 5 分钟内 >20% 或连续 5 次失败 | 高；检查 Key/额度/上游，确认降级 |
| 邮件发送失败率 | 10 分钟内 >10% 或连续失败 | 高；检查 SMTP/额度/域名认证 |
| 队列堆积 | 队列长度 >100 或最老任务等待 >10 分钟 | 中高；检查 Worker/Embedding 限流 |
| 导入失败突增 | 15 分钟内失败率 >30% | 中；检查解析器/存储/模型 |
| 磁盘/OSS 使用率 | >85% | 中；清理临时文件/扩容 |
| 登录/验证码异常 | 失败或限流较基线激增 | 高；检查攻击与限流规则 |

- 告警必须能定位到对应 runbook 章节和负责人；无行动项的告警不应长期存在。
- 告警静默/阈值调整需要记录，不得为了消警而关闭失败日志或禁掉测试。

### 7. 留存与清理

- 运维/应用日志保留 30 天（可配置），到期轮转/清理；安全事件日志按事件单独保留。
- 用量与检索日志默认保留 90 天；审计日志至少保留 180 天；验证码相关元数据保留 30 天；以 `docs/platform/architecture.md` 为准。
- 日志清理任务需有测试，清理不能删除未到期审计证据；备份中的日志按备份保留策略处理。
- 日志/监控系统访问权限最小化；生产日志不得公开可访问。

### 8. 验证与检查清单

- [ ] 请求、队列任务和错误响应都有同一个可追踪 `request_id`/`job_id`。
- [ ] 日志字段符合本文档，生产无 `console.log` 和敏感字段。
- [ ] 脱敏测试覆盖 Authorization/Cookie/API Key/验证码/密码/邮箱/问题原文。
- [ ] 关键业务失败有错误码、重试次数和最终状态记录。
- [ ] 审计动作写入 `audit_logs` 且 metadata 无敏感数据。
- [ ] 指标标签无用户 ID/原始路径/问题文本；指标与业务表口径一致。
- [ ] 告警阈值、通知渠道、负责人和 runbook 已配置（上线前）。
- [ ] 日志保留期与清理任务已验证，无无限增长。
<!-- source: docs/platform/architecture.md -->
## 4. 配置与密钥管理（原 configuration_and_secrets_standard.md）


- 状态：生效
- 更新日期：2026-12-22
- 模板：`config/.env.example`（唯一可提交模板）
- 关联文档：`docs/platform/architecture.md`、`docs/engineering/engineering.md`

### 1. 基本原则

1. 所有环境差异通过环境变量注入；代码不得写死域名、密钥、数据库地址、Bucket、SMTP 账号或模型 Key。
2. `config/.env.example` 只包含占位符与说明，允许提交；`config/.env.local`、服务器 `shared/config.env` 与任何真实环境文件禁止提交。
3. 密钥只在服务端读取；不得出现在前端 bundle、日志、错误信息、URL、测试 fixture、任务队列、文档或聊天消息中。
4. 开发、测试、生产环境使用独立凭据与资源；禁止用生产数据库/OSS/SMTP 做本地测试或 E2E。
5. 配置变更必须更新模板、本文档、启动校验和相关测试；任何新增变量都不得只存在于某台服务器上。

### 2. 文件、权限与加载顺序

| 文件 | 用途 | 权限 | 是否提交 | 加载规则 |
|---|---|---|---|---|
| `config/.env.example` | 变量模板与占位符 | 644 | 是 | 不直接用于运行 |
| `config/.env.local` | 本地开发/测试真实配置 | 600 | 否 | 仅本地服务读取，已被 `.gitignore` 忽略 |
| 服务器 `shared/config.env` | 生产环境变量 | 600，仅部署用户可读 | 否 | 由 systemd/容器注入进程环境 |
| CI Secrets | CI/CD 临时注入 | 由平台管理 | 否 | 仅受信任分支/环境可用，禁止打印 |

- 进程启动时从 `process.env` 读取；本地可通过受控 dotenv 加载 `.env.local`，生产禁止自动加载仓库内 `.env` 文件。
- 不提交 shell 历史、`.env.*` 副本或包含真实值的调试输出。
- 配置读取集中封装在 `src/lib/config`（T01 落地），其他模块不得散落 `process.env` 读取；唯一例外是受控的启动脚本。
- 配置对象按模块导出（如 `serverConfig`、`aiConfig`、`storageConfig`），禁止把含密钥的整个对象传给前端或序列化进日志。

### 3. 环境变量目录

#### 3.1 基础与运行

| 变量 | 必需环境 | 默认 | 校验与说明 |
|---|---|---|---|
| `NODE_ENV` | 全部 | `development` | 仅 `development`/`test`/`production`；生产必须显式 `production` |
| `PORT` | 全部 | `3000` | 1–65535 整数 |
| `PUBLIC_BASE_URL` | 全部 | 无 | 合法 URL；生产必须 `https://`，用于链接、Cookie/回调与站点地址，不含路径末尾斜杠 |
| `APP_NAME` | 全部 | `个人知识库` | 非空，≤80 字符 |
| `ADMIN_EMAILS` | 生产必需 | 空 | 逗号分隔合法邮箱，去重；仅服务端使用，不返回公开接口 |
| `AUTH_ALLOWED_EMAILS` | 可选 | 空 | 逗号分隔合法邮箱，去重；非空时仅这些邮箱可获取登录验证码并完成登录，留空表示不限制登录邮箱（个人版生产建议仅填写管理员邮箱） |

#### 3.2 数据库、Redis 与会话

| 变量 | 必需环境 | 默认 | 校验与说明 |
|---|---|---|---|
| `DATABASE_URL` | 全部 | 无 | PostgreSQL 连接串；生产必须独立账号、强密码、内网地址 |
| `REDIS_URL` | 全部 | 无 | Redis 连接串；生产必须密码与内网访问 |
| `SESSION_SECRET` | 全部 | 无 | 至少 32 字节随机值；占位符或过短拒绝启动 |
| `APP_ENCRYPTION_KEY` | 全部 | 无 | 标准 base64 编码的 32 字节密钥，用于 AES-256-GCM 加密模型 Key（envelope `v1.<iv>.<tag>.<ciphertext>`，AAD 固定 `ragbase:model_api_key:v1`）；生产优先由 KMS/保密配置注入；格式非法或解密失败统一 `ENCRYPTION_FAILED` 且不输出密钥信息 |

#### 3.3 存储、邮件与模型

| 变量组 | 必需环境 | 默认/说明 |
|---|---|---|
| `ALIYUN_OSS_*`（region/endpoint/bucket/access_key_id/access_key_secret/prefix） | 生产必需；开发/测试可选 | 生产全部必填；开发/测试全空时使用本地存储适配器（真实本地文件，不是假成功）：站点公开资源写 `assets/site/`，用户私有资料写 `tmp/private_storage/ragbase/`（无新增环境变量，位于已忽略的 `tmp/`）；只要填写任一项，则该组必填且校验非占位符；`ALIYUN_OSS_PREFIX` 仅用于用户私有资料前缀，资料对象不设 public-read，不进入 `site/` 公共前缀 |
| `ALIYUN_SMTP_*`（host/port/secure/user/password）与 `MAIL_FROM` | 生产必需；开发/测试可选 | 生产全部必填；开发/测试全空允许启动，但发送验证码必须返回 `AUTH_SMTP_FAILED` 并记录日志，不伪造发送成功；部分填写视为配置错误 |
| `AI_PRIMARY_*`（provider/base_url/chat_model/api_key） | 生产必需；开发/测试可选 | 生产必填；`AI_PRIMARY_PROVIDER` 须匹配 `^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`；首次登录且用户无模型配置时，服务端按预设初始化服务商/模型并将 Key 加密入库，不覆盖已有配置、不返回前端；预设 provider/base_url/model/key 缺任一项不创建该预设；开发/测试缺 Key 时 UI 显示未配置，禁止返回假模型回答；仅测试环境可使用受控 ModelGateway 测试适配器 |
| `AI_EMBEDDING_*`（provider/base_url/model/api_key/dimension） | 生产必需；开发/测试可选 | `AI_EMBEDDING_PROVIDER` 格式同 primary；`AI_EMBEDDING_DIMENSION` P0 固定为 `2048`（每次请求显式传 `dimensions=2048`，匹配 `halfvec(2048)`；实测 AMD 返回 2048 维）；维度变化必须走数据迁移方案，不能只改环境变量；预设 Key 首次登录时加密写入用户 `model_services` |
| `AI_FALLBACK_ENABLED` 与 `AI_FALLBACK_*` | `AI_FALLBACK_ENABLED=true` 时必需 | 仅允许 `true`/`false`；启用时 provider/base_url/chat_model/api_key 必填（provider 格式同 primary），`AI_FALLBACK_MAX_COMPLETION_TOKENS` 为正整数；生产默认启用需有有效 Key（已移除：备用模型配置已移除，相关环境变量待清理） |
| 共享 endpoint 预设 Key 一致性 | 全部 | 主对话与 Embedding 预设中（历史：AI_FALLBACK 备用对话相关校验已随备用模型移除，待清理），若两项预设的归一 provider（小写）+ 归一 Base URL 相同，则 API Key 必须一致；否则启动校验失败并在后出现的 KEY 字段（如 `AI_EMBEDDING_API_KEY`）报错且不回显值。这对应 `model_services` 的 `(user_id, provider_key, base_url)` 未删除唯一约束与单一服务商单一 Key 模型，避免预设在同 endpoint 上混用不同 Key。 |

#### 3.4 RAG、配额与站点默认值

| 变量组 | 校验与说明 |
|---|---|
| `RAG_CHUNK_SIZE` / `RAG_CHUNK_OVERLAP` | 分块大小 200–4000 字符，重叠 0–400 字符，且重叠小于分块大小 |
| `RAG_TOP_K` / `RAG_SIMILARITY_THRESHOLD` | `top_k` 1–20，阈值 0–1 |
| `RAG_HYBRID_KEYWORD_WEIGHT` / `RAG_HYBRID_VECTOR_WEIGHT` | 均在 0–1，且两者之和为 1（允许浮点误差 ≤0.001） |
| `RAG_EMBEDDING_BATCH_SIZE` | Embedding 每批文本条数，默认 `16`，整数范围 1–64；导入 Worker 按该值分批顺序调用 `ModelGateway.embedTexts`，遇上游 413 自动二分单批重试；`.env.example` 提供示例值 `16`，本地 `.env.local` 未显式设置时使用默认值 |
| `RAG_RERANK_ENABLED` | 仅 `true`/`false`，默认 `false`；开启后检索对融合分粗排候选池前 `RAG_RERANK_CANDIDATE_LIMIT` 个分块调用 `POST {base_url}/rerank` 重排模型（`rerankModelId` 缺省选首个启用 rerank 模型，无则关闭），超时/失败/非法响应自动回落融合分并记 `retrieval.rerank_fallback` 告警 |
| `RAG_RERANK_THRESHOLD` | 重排分阈值 0–1（默认 0.8，批次 9 标定后回写）；仅重排生效时替代融合阈值做过滤与 `no_hit` 判定，与融合分不可比 |
| `RAG_RERANK_TIMEOUT_MS` | 重排调用超时毫秒，100–60000，默认 5000；超时回落融合分 |
| `RAG_RERANK_CANDIDATE_LIMIT` | 送入重排的候选池上限，1–50，默认 20 |
| `RAG_QUERY_REWRITE_ENABLED` | 仅 `true`/`false`，默认 `true`；有历史轮次的追问检索前用自动选出的 chat 模型消解指代改写为独立问题，800ms 总预算，超时/失败/空响应/未变化回落原句，原句与改写句记入检索日志，观测事件 `chat.query_rewrite`（不记问题文本） |
| `RAG_QUERY_DECOMPOSITION_ENABLED` | 仅 `true`/`false`，默认 `true`；开启后检索前用确定性规则把复合题（≥2 个带疑问词的独立子句）拆为最多 4 个子查询，与原句一起批量向量化、关键词/向量多路并行检索并按 chunk 合并去重（rerank 仍以原句打分）；单跳题不拆。`retrieval.search` 日志记 `query_type/query_classification/sub_query_count/retrieval_query_count`（不记问题文本） |
| `RAG_INDEX_ENRICHMENT_ENABLED` | 仅 `true`/`false`，默认 `true`；开启且导入参数 `auto_indexes=true`（默认 true）时，入库为每个分块生成摘要（1 条）+ 潜在问题（≤3 条）并向量化写入独立索引行（`chunk_index>=100000`，metadata 带 `auto_index_kind`/`auto_index_source_chunk`）；单分块失败降级跳过并记 `import.index_enrichment_failed`，不阻断主入库；检索命中索引行回链源分块并去重后参与排序与引用 |
| `QUOTA_*` | 均须为正整数且符合产品配额；`QUOTA_MAX_FILES_PER_IMPORT` 1–5，`QUOTA_STORAGE_BYTES` 足够容纳单文件上限，`QUOTA_MAX_MEMORIES` 默认 200、范围 1–5000（已移除：长期记忆移出个人版，配置待清理） |
| `SITE_LOGO_URL` / `SITE_FAVICON_URL` | 允许站内 `/assets/...`、https URL 或 OSS 公开站点前缀（`site/`）资源；禁止 `javascript:`、`data:`、`file:`；仅作为首次初始化默认值，后续由 `site_config` 管理 |

### 4. 启动校验与失败策略

1. 启动时用 Zod 对完整配置做一次性校验；任何必填项缺失、格式错误、占位符未替换、跨字段约束失败，都必须拒绝启动并打印**字段名和原因**，不打印值。
2. 禁止用 `||` 给密钥/连接串提供默认值；非密钥默认值必须与 `.env.example` 一致。
3. 生产环境额外校验：`NODE_ENV=production`、`PUBLIC_BASE_URL` 为 HTTPS、OSS/SMTP/AI 主与 Embedding 配置完整、`ADMIN_EMAILS` 非空、日志中无占位符。
4. 测试环境允许缺少外部服务配置，但必须通过受控依赖注入使用测试适配器；不得在 `NODE_ENV=production` 下启用测试适配器或假成功分支。
5. 配置错误属于启动阻塞，不允许“先启动再运行时报错”；动态业务配置（站点品牌标识与 ICP 备案、模型服务、配额）读取数据库配置并按业务规则处理。

### 5. 密钥生命周期

1. 生成：使用密码学安全随机源；会话密钥至少 32 字节，加密主密钥为 32 字节 base64；禁止手写弱口令。
2. 分发：通过加密通道或平台 Secret 注入；不在聊天、工单、文档、截图或提交中传递真实值。
3. 使用：只在服务端最小范围内解密/读取；模型 Key 入库用 AES-256-GCM，主密钥与数据库分离；接口仅返回掩码尾号。
4. 轮换：定期轮换；人员变动、泄露迹象、历史暴露或上线前必须轮换。历史对话中出现过的 AMD/天翼/SMTP 凭据上线前必须吊销并更换。
5. 加密主密钥轮换：必须先在备份与维护窗口内重加密所有模型 Key 并验证，再切换新密钥；禁止直接替换导致已存密钥不可解密。模型 Key 密文格式版本为 `v1`，格式/主密钥/篡改错误映射 `ENCRYPTION_FAILED`（500），日志与 API 响应默认只可出现 `api_key_last4` 与标签，完整明文仅由显式 reveal 端点返回，禁止记录密文、明文、Authorization 或上游响应体。
6. 会话密钥轮换：轮换会使已有会话失效，需提前记录影响并在维护窗口执行。
7. 安全事故：立即吊销、轮换、检查调用与访问日志，按 `docs/platform/architecture.md` 处理并记录决策。

### 6. 环境差异与验证

| 检查项 | 开发 | 测试 | 生产 |
|---|---|---|---|
| 数据库/Redis | 本地服务或容器 | 独立测试实例 | 独立生产实例，内网，最小权限 |
| 存储 | 本地存储适配器或测试 Bucket | 测试 Bucket/临时目录 | 私有 OSS Bucket + 生命周期 |
| 邮件 | 可缺省；发送失败明确报错 | 测试 SMTP sink/受控测试适配器 | 阿里云 SMTP，SPF/DKIM/DMARC 已验证 |
| 模型 | 可缺省但 UI 显示未配置 | 受控测试适配器或测试 Key | 真实 AMD/天翼 Key，轮换后实测 |
| HTTPS | 否 | 可选 | 必须，HTTP 跳转 HTTPS |
| 配置权限 | `.env.local` 600 | CI Secret | `shared/config.env` 600 |

每次部署前运行配置校验脚本/测试，确认字段存在性与格式；**不得打印或上传真实值**。

### 7. 变更流程

1. 修改 `.env.example`，写明用途、必需环境和安全级别（密钥/非密钥）。
2. 更新本文档变量目录与 `docs/platform/architecture.md` 必要章节。
3. 实现/更新配置 schema 校验和相关单元测试（缺失、非法、跨字段冲突、占位符）。
4. 更新部署脚本/CI Secret 说明（不写值），在测试环境验证后由人类配置生产。
5. 记录是否涉及密钥轮换、是否需要重启或维护窗口；在任务队列执行记录写明验证结果。

### 8. 禁止事项与检查清单

- [ ] 代码/仓库/日志/文档/任务队列无真实密钥或验证码。
- [ ] `.env.local` 被 `.gitignore` 忽略且权限为 600。
- [ ] 新增或修改变量已同步模板、本文档、校验和部署配置。
- [ ] 启动校验对缺失/占位符/非法值拒绝启动且不泄露值。
- [ ] 未在 `NODE_ENV=production` 启用测试适配器或假成功逻辑。
- [ ] 生产必需项已配置，历史暴露凭据已在上线前轮换。
- [ ] 未在客户端 bundle 中出现服务端密钥或数据库连接串。

### 主密钥轮换与信封加密（2026-12-25）

模型服务 API Key 使用 AES-256-GCM 信封加密，密文格式 `v2.<keyId>.<iv>.<tag>.<ciphertext>`，AAD 绑定 keyId。轮换流程：

1. 生成新的 32 字节主密钥，写入 `APP_ENCRYPTION_KEY`，并把 `APP_ENCRYPTION_KEY_ID` 提升为新值（如 `k2`）。
2. 把旧密钥以 `k1:<base64>` 追加到 `APP_ENCRYPTION_PREVIOUS_KEYS`，重启 web/worker/cleanup 进程；旧密文在此期间仍可解密。
3. `npx tsx scripts/rotate_model_keys.ts` 预演，确认 `pending_reencrypt` 数量。
4. `npx tsx scripts/rotate_model_keys.ts --apply` 重加密；脚本幂等，已在新主密钥下的行自动跳过。
5. 脚本报告 `unreadable=0` 后，从 `APP_ENCRYPTION_PREVIOUS_KEYS` 移除旧密钥。

约束：旧密钥一旦丢失，对应密文永久不可解，唯一恢复方式是账号主重新填写 API Key；脚本只报告、不伪造成功。
