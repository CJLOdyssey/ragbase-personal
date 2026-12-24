# 数据字典与字段约束

数据库：PostgreSQL 19.0 + pgvector 1.0.0（版本核验日期 2026-12-22）。ORM：Drizzle。所有表主键默认 `uuid`（`gen_random_uuid()`），时间默认 `timestamptz`。字段名使用 `snake_case`，接口 JSON 也保持 `snake_case`。

实现与迁移基线（2026-12-22）：Drizzle schema 位于 `src/lib/db/schema/`（按 domain 分模块，由 `index.ts` 聚合），迁移文件位于 `src/lib/db/migrations/`，Drizzle 配置为 `drizzle.config.ts`。当前已落地 10 个迁移（`0000_enable_pgvector`、`0001_init_schema`、`0002_add_updated_at_triggers`、`0003_auth_tables`、`0004_auth_updated_at_triggers`、`0005_fix_collections_parent_name_unique`、`0006_add_idempotency_response_json`、`0007_add_import_jobs_reindex_snapshot`、`0008_create_cleanup_jobs`、`0009_add_chat_run_memory_refs`），在全新 PostgreSQL 19.0 + pgvector 1.0.0 上创建 26 张表（21 张业务表 + 4 张认证/注销验证码表 + `cleanup_jobs` 清理任务表）、52 个显式索引、全部命名 CHECK 约束与 20 个 `updated_at` 触发器。Better Auth 1.7.31 认证表与独立的注销验证码表 `account_deletion_codes` 已在 T03 随迁移落地；`0005` 修正文件夹同父目录唯一索引，物理字段与逻辑契约的映射见第 2 节及第 9 节。

## 1. 通用约束

- `id`：`uuid PRIMARY KEY DEFAULT gen_random_uuid()`。
- `created_at` / `updated_at`：`timestamptz NOT NULL DEFAULT now()`；`updated_at` 由数据库触发器 `set_updated_at()` 在 `BEFORE UPDATE` 时写入 `now()`（或由 ORM 同步更新），共覆盖 `users`、`site_config`、`knowledge_bases`、`collections`、`documents`、`chunks`、`import_jobs`、`model_services`、`models`、`model_bindings`、`chat_sessions`、`chat_runs`、`memories`、`memory_settings`、`user_settings`、`feedbacks`、`accounts`、`sessions`、`verifications` 共 19 张表；对应触发器命名为 `trg_<table>_updated_at`。
- `deleted_at`：`timestamptz NULL`；未删除为 `NULL`。
- 金额/成本使用 `numeric(12,6)`，币种 `currency` 默认 `CNY`。
- 向量维度以 Embedding 模型实际输出为准。AMD `Qwen3-Embedding-8B` 默认输出 4096 维，实测请求参数 `dimensions=2048` 返回 **2048 维**；P0 固定请求 `dimensions=2048` 并使用 **`halfvec(2048)`**。pgvector 的 `vector` 类型 HNSW 索引最多 2000 维，`halfvec` 最多 4000 维，因此 4096 维不能建 HNSW；P0 使用 `halfvec(2048)` + `halfvec_cosine_ops` HNSW，锁定 pgvector 1.0.0（支持 PostgreSQL 15+，要求 ≥ 0.7 能力基线）。切换其他维度模型必须新建列/表并重建索引，禁止运行时随意改维度。
- 除 `users`、`accounts`、`sessions`、`verifications`、`account_deletion_codes`、`site_config`、`audit_logs` 等账号、全局配置和审计表外，用户拥有的业务表含 `user_id uuid NOT NULL REFERENCES users(id)` 并建立 `(user_id, ...)` 复合索引。

## 2. 账号与会话

### users

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 用户 ID |
| email | varchar(320) | NOT NULL | 邮箱，统一转小写；唯一性由表达式索引保证；注销时改写为不可投递的 `deleted+<user_id>@invalid.local` 以释放原邮箱 |
| display_name | varchar(80) | NULL | 显示名，默认邮箱前缀（Better Auth 用户 `name` 字段映射到此列）；注销时清空 |
| role | varchar(20) | NOT NULL DEFAULT 'user' | `user` / `admin`；登录时按 `ADMIN_EMAILS` 同步，管理员接口同时校验 `ADMIN_EMAILS` |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `suspended` / `deleted` |
| email_verified | boolean | NOT NULL DEFAULT false | Better Auth 核心用户字段，注册完成时置 true |
| image | text | NULL | Better Auth 核心用户字段，当前未使用 |
| email_verified_at | timestamptz | NULL | 完成注册或验证码登录的时间 |
| last_active_at | timestamptz | NULL | 最近活跃时间 |
| deleted_at | timestamptz | NULL | 注销软删除时间 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`UNIQUE INDEX users_email_lower_unique ON users (lower(email))`、`INDEX users_status_idx (status)`。

命名 CHECK：`users_role_check`（`user` / `admin`）、`users_status_check`（`active` / `suspended` / `deleted`）、`users_email_lowercase_check`（`email = lower(email)`）、`users_email_not_blank_check`（`btrim(email)` 非空）。

### accounts（Better Auth 物理表）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 账号记录 ID |
| account_id | text | NOT NULL | 外部认证账号标识（`UNIQUE(provider_id, account_id)`） |
| provider_id | text | NOT NULL | 认证提供方；当前为 `credential`（`account_id = user.id`，`password` 保存加盐密码哈希） |
| user_id | uuid | FK users.id ON DELETE CASCADE NOT NULL | 所属用户 |
| access_token / refresh_token / id_token | text | NULL | 预留 OAuth 令牌 |
| access_token_expires_at / refresh_token_expires_at | timestamptz | NULL | 预留令牌过期时间 |
| scope / password | text | NULL | 预留授权范围与密码哈希；`credential` 账号的 `password` 保存加盐哈希，不存明文 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`accounts_provider_account_unique (provider_id, account_id)`、`accounts_user_id_idx (user_id)`；触发器 `trg_accounts_updated_at`。

### sessions（Better Auth 物理表）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 会话 ID |
| user_id | uuid | FK users.id ON DELETE CASCADE NOT NULL | 所属用户 |
| token | text | NOT NULL, UNIQUE | Better Auth 生成的会话令牌（库自身存储形式）；会话 Cookie 使用同值签名并设置 `HttpOnly`、`Secure`、`SameSite=Lax`、`Path=/`、`Max-Age=2592000` |
| expires_at | timestamptz | NOT NULL | 会话过期时间，默认 30 天；剩余不足 7 天时滑动续期至 30 天并与 Cookie `Max-Age` 对齐 |
| ip_address / user_agent | text | NULL | 会话创建时的请求元信息，供安全审计；接口与日志不直接返回 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`sessions_token_unique (token)`、`sessions_user_id_idx (user_id)`、`sessions_expires_at_idx (expires_at)`；触发器 `trg_sessions_updated_at`。退出当前会话删除对应行，退出全部会话删除该用户全部行，因此不需要 `revoked_at` 列。

### verifications（Better Auth emailOTP 存储）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 记录 ID |
| identifier | text | NOT NULL | 绑定登录用途与邮箱：`sign-in-otp-<normalized_email>` |
| value | text | NOT NULL | `<HMAC-SHA256(otp, SESSION_SECRET)>:<failedAttempts>`；不存明文验证码 |
| expires_at | timestamptz | NOT NULL | 默认 10 分钟后过期 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`verifications_identifier_idx (identifier)`、`verifications_expires_at_idx (expires_at)`；触发器 `trg_verifications_updated_at`。验证码为 6 位数字、一次性使用、最多尝试 5 次；新码签发时旧验证记录被轮换，达到 5 次失败后 Better Auth 删除该记录，此后的正确码也返回 `AUTH_CODE_INVALID`（“验证码错误次数过多，请重新获取”）。

### account_deletion_codes（注销账号确认验证码）

> 应用侧独立表，与 Better Auth 登录验证码物理隔离，保证 `login` 与 `delete_account` 用途互不通用；T03 仅提供发送与校验服务，`/account/delete` 路由由后续注销任务实现。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 记录 ID |
| user_id | uuid | FK users.id ON DELETE RESTRICT NOT NULL | 绑定的当前会话用户 |
| email | varchar(320) | NOT NULL | 当前账号邮箱（转小写） |
| code_hash | varchar(128) | NOT NULL | HMAC-SHA256 哈希，不存明文 |
| expires_at | timestamptz | NOT NULL | 默认 10 分钟后过期 |
| attempts | smallint | NOT NULL DEFAULT 0 | 尝试次数，CHECK 0–5 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `used` / `expired` / `revoked` |
| ip_hash | varchar(64) | NULL | 请求 IP 的 HMAC 哈希，用于审计 |
| created_at | timestamptz | NOT NULL | |

索引：`account_deletion_codes_user_status_idx (user_id, status, expires_at)`、`account_deletion_codes_email_created_idx (email, created_at DESC)`、`account_deletion_codes_status_expires_idx (status, expires_at)`。CHECK：`account_deletion_codes_status_check`、`account_deletion_codes_attempts_check`、`account_deletion_codes_email_lowercase_check`、`account_deletion_codes_code_hash_not_blank_check`。签发新码时撤销旧 pending 码；SMTP 发送失败时撤销未送达的码；校验成功消费并置 `used`。

### auth_email_codes（注册与重置密码验证码/票据）

> 迁移 `0010_add_auth_email_codes` 新增。应用侧独立表，保存 `register` 与 `reset_password` 两种用途的验证码哈希及重置票据哈希，与 Better Auth `verifications` 登录码、`account_deletion_codes` 注销码物理隔离；登录码继续使用 `verifications`。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 记录 ID |
| email | varchar(320) | NOT NULL | 邮箱（统一小写，CHECK `email = lower(email)`） |
| user_id | uuid | FK users.id ON DELETE SET NULL | 重置密码验证通过后绑定的用户 ID（注册码为 NULL） |
| purpose | varchar(24) | NOT NULL | `register` / `reset_password`（CHECK） |
| code_hash | varchar(128) | NOT NULL | 验证码 HMAC-SHA256 哈希（SESSION_SECRET 派生 key），不存明文 |
| attempts | smallint | NOT NULL DEFAULT 0 | 尝试次数，CHECK 0–5 |
| status | varchar(20) | NOT NULL | `pending` / `verified` / `used` / `expired` / `revoked`（CHECK） |
| ticket_hash | varchar(64) | NULL | 重置票据 SHA-256 哈希（仅 `reset_password` 验证通过后写入） |
| verified_at | timestamptz | NULL | 重置验证码通过时间 |
| ticket_expires_at | timestamptz | NULL | 重置票据独立过期时间（10 分钟，默认取验证通过时） |
| expires_at | timestamptz | NOT NULL | 验证码过期时间（签发后 10 分钟） |
| consumed_at | timestamptz | NULL | 注册消费或重置提交时间 |
| ip_hash | varchar(64) | NULL | 请求 IP 哈希（审计用） |
| created_at | timestamptz | NOT NULL | 创建时间 |

索引：`auth_email_codes_email_purpose_created_idx (email, purpose, created_at DESC)`、部分唯一 `auth_email_codes_email_purpose_active_unique (email, purpose) WHERE status IN ('pending','verified')`、部分唯一 `auth_email_codes_ticket_hash_unique (ticket_hash) WHERE ticket_hash IS NOT NULL`、`auth_email_codes_status_expires_idx (status, expires_at)`。CHECK：`auth_email_codes_purpose_check`、`auth_email_codes_status_check`、`auth_email_codes_attempts_check`、`auth_email_codes_email_lowercase_check`、`auth_email_codes_code_hash_not_blank_check`、`auth_email_codes_ticket_hash_not_blank_check`。签发新码时撤销同邮箱同用途旧 pending/verified 记录，清理 30 天前记录；SMTP 发送失败撤销未送达记录；重置密码提交后票据置 `used`。

## 3. 站点配置

### site_config

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | smallint | PK DEFAULT 1 | 单行配置 |
| site_name | varchar(80) | NOT NULL | 站点名称 |
| logo_url | text | NOT NULL | Logo 地址，允许 HTTPS（含 OSS `site/` 公开前缀）或站内 `/assets/...` |
| favicon_url | text | NULL | Favicon 地址 |
| icp_number | varchar(80) | NULL | ICP 备案号 |
| privacy_policy_url | text | NULL | 隐私政策地址（站内 `#/privacy` 或 HTTPS） |
| terms_url | text | NULL | 用户协议地址（站内 `#/terms` 或 HTTPS） |
| announcement | varchar(500) | NULL | 全站公告纯文本 |
| updated_by | uuid | FK users.id ON DELETE SET NULL | 修改管理员 |
| updated_at | timestamptz | NOT NULL | |

约束：`site_config_single_row_check`（`id = 1`）保证单行配置；无额外显式索引。

## 4. 知识库与资料

### knowledge_bases

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | FK users.id NOT NULL | 所有者 |
| name | varchar(80) | NOT NULL | 同用户内大小写不敏感唯一 |
| description | text | NULL | |
| avatar | varchar(32) | NULL | 图标 key |
| embedding_model_id | uuid | FK models.id NULL | 为空表示跟随默认绑定 |
| kb_type | varchar(20) | NOT NULL DEFAULT 'dataset' | P0 固定 `dataset`；`website` / `api` 不在 P0 创建入口出现，启用前必须更新业务规则 |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `deleting` / `deleted` |
| settings_json | jsonb | NOT NULL DEFAULT '{}' | 检索参数：mode、top_k、threshold、rerank=false、citation_limit |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 回收站 |

索引：`UNIQUE(user_id, lower(name)) WHERE deleted_at IS NULL`、`INDEX(user_id, updated_at DESC)`。

### collections（文件夹）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| kb_id | uuid | FK knowledge_bases.id NOT NULL | |
| parent_id | uuid | FK collections.id NULL | 支持多级目录 |
| name | varchar(120) | NOT NULL | 同父目录唯一 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE INDEX collections_kb_parent_name_unique ON collections (kb_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL AND deleted_at IS NULL`（`0005` 修正，按父目录隔离重名）；根目录另建 `UNIQUE INDEX collections_kb_root_name_unique ON collections (kb_id, lower(name)) WHERE parent_id IS NULL AND deleted_at IS NULL`；`INDEX collections_user_kb_idx (user_id, kb_id)`。命名 CHECK：`collections_name_length_check`（`btrim(name)` 1–120 字符）。

### documents（资料）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 对应原型的 knowledge item |
| user_id | uuid | NOT NULL | |
| kb_id | uuid | FK knowledge_bases.id NOT NULL | |
| collection_id | uuid | FK collections.id NULL | |
| name | varchar(255) | NOT NULL | 文件名或标题 |
| doc_type | varchar(20) | NOT NULL DEFAULT 'document' | `document` / `website` / `image` / `virtual` |
| format | varchar(20) | NOT NULL | `pdf` / `docx` / `pptx` / `xlsx` / `md` / `txt` / `csv` / `json` / `html` / `png` 等 |
| mime_type | varchar(120) | NULL | 服务端探测 |
| size_bytes | bigint | NOT NULL DEFAULT 0 | 原始文件大小 |
| source | varchar(20) | NOT NULL | `upload` / `url` / `custom_text` |
| source_ref | text | NULL | URL 或原始来源 |
| oss_key | text | NULL | OSS 对象键 |
| content_hash | varchar(64) | NULL | SHA-256 内容指纹，用于重复检测 |
| raw_text | text | NULL | 清洗前的可检索文本（小文件）；大文件放 OSS |
| parse_config_json | jsonb | NOT NULL DEFAULT '{}' | 分块参数；P0 不启用 OCR/图片索引（属 P1），不写入启用标志 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `processing` / `indexed` / `failed` |
| error_code | varchar(64) | NULL | 失败错误码 |
| error_message | text | NULL | 面向用户的失败原因（不暴露堆栈） |
| chunk_count | integer | NOT NULL DEFAULT 0 | 有效分块计数缓存 |
| tags | text[] | NOT NULL DEFAULT '{}' | 资料标签，用户可编辑 |
| is_disabled | boolean | NOT NULL DEFAULT false | 禁用后不参与检索 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 回收站 |

索引：`INDEX(kb_id, status)`、`INDEX(user_id, updated_at DESC)`、`INDEX(kb_id, content_hash)`、`INDEX(kb_id, lower(name))`。

实现语义补充（T11）：URL 导入在创建事务中写入 `source='url'`、`doc_type='website'`、`format='html'`、`source_ref=规范化 URL`、`size_bytes=0`、`oss_key=NULL`、`content_hash=NULL`、`parse_config_json={chunk_size,chunk_overlap}` 与 `status='pending'`；Worker 成功抓取后回写解压后原始 HTML 字节数 `size_bytes`、`mime_type='text/html'|'application/xhtml+xml'`、`content_hash=SHA-256(原始响应体字节)`、`raw_text=清洗后正文`，URL 原文仅存在于 `raw_text`（不写私有对象存储，`oss_key` 保持 NULL）。最终抓取失败写入 `error_code=URL_FORBIDDEN|URL_FETCH_FAILED|URL_TOO_LARGE|URL_TIMEOUT` 与安全 `error_message`；取消未索引 URL 资料时软删除并可在同一任务手动重试时恢复。

### chunks

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | 冗余便于权限过滤 |
| document_id | uuid | FK documents.id NOT NULL | |
| kb_id | uuid | NOT NULL | 冗余便于检索过滤 |
| chunk_index | integer | NOT NULL | 文档内顺序，从 0 开始 |
| text | text | NOT NULL | 分块正文 |
| token_count | integer | NULL | 估算 token 数 |
| tags | text[] | NOT NULL DEFAULT '{}' | 标签 |
| metadata_json | jsonb | NOT NULL DEFAULT '{}' | 来源/锚点元数据；解析分块固定允许 `page`（PDF 页码）、`slide`（PPTX 幻灯片号）、`sheet`（XLSX 工作表名）、`heading`（章节标题）可选键 |
| enabled | boolean | NOT NULL DEFAULT true | 是否参与检索 |
| content_hash | varchar(64) | NOT NULL | 清洗后分块文本的 SHA-256 内容哈希（解析分块库计算） |
| embedding | halfvec(2048) | NULL | 请求 `dimensions=2048` 的半精度存储；满足 pgvector HNSW 4000 维上限；4096 维不能建 HNSW |
| index_status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `indexed` / `stale` / `failed` |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE INDEX chunks_document_chunk_unique (document_id, chunk_index) WHERE deleted_at IS NULL`、`INDEX chunks_kb_enabled_idx (kb_id, enabled)`、`INDEX chunks_user_kb_idx (user_id, kb_id)`、`INDEX chunks_embedding_hnsw_idx USING hnsw (embedding halfvec_cosine_ops)`、`INDEX chunks_text_fts_idx USING gin (to_tsvector('simple', text))`。

实现语义补充（T10）：分块文本编辑时立即更新 `text` 与 `content_hash`（SHA-256）、将 `embedding` 清空并把 `index_status` 置 `stale`；后台单块向量重建成功后原子写回 `halfvec(2048)` 并置 `indexed`。`enabled`/`tags` 更新不改变 `index_status` 也不触发重建。关键词与向量检索必须过滤 `deleted_at IS NULL AND enabled = true AND index_status = 'indexed'` 且所属资料 `deleted_at IS NULL AND status = 'indexed'`，stale/failed 分块不返回。文档重建期间旧分块保留原向量但状态为 `stale`，成功提交时物理删除并整体替换，失败/取消按 `import_jobs.reindex_snapshot_json` 恢复原状态。

命名 CHECK：`chunks_chunk_index_check`（`chunk_index >= 0`）、`chunks_token_count_check`（`token_count` 为空或 ≥0）、`chunks_index_status_check`（`pending` / `indexed` / `stale` / `failed`）、`chunks_content_hash_not_blank_check`（`char_length(content_hash) = 64`）。`user_id` 与 `kb_id` 为冗余过滤列，不设外键；应用写入时必须与所属文档保持一致。

### import_jobs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| kb_id | uuid | NOT NULL | |
| document_id | uuid | FK documents.id NULL | 导入/重建后关联；重建任务必填 |
| source_type | varchar(20) | NOT NULL | `upload` / `url` / `custom_text` / `reindex` |
| status | varchar(20) | NOT NULL DEFAULT 'queued' | `queued` / `running` / `succeeded` / `failed` / `cancelled`；批量导入的多个文件各自创建 job，由前端汇总部分成功 |
| stage | varchar(20) | NOT NULL DEFAULT 'upload' | `upload` / `parse` / `clean` / `chunk` / `embed` / `index`；URL 导入与重建任务从 `parse` 开始，单块重建从 `embed` 开始 |
| progress | smallint | NOT NULL DEFAULT 0 | 0–100 |
| retry_count | smallint | NOT NULL DEFAULT 0 | 自动重试次数，0–2（首次尝试之外最多 2 次） |
| error_code | varchar(64) | NULL | 上传/解析/重建失败为 `IMPORT_FAILED`；URL 抓取失败为 `URL_FORBIDDEN` / `URL_FETCH_FAILED` / `URL_TOO_LARGE` / `URL_TIMEOUT` |
| error_message | text | NULL | |
| started_at / finished_at | timestamptz | NULL | |
| reindex_snapshot_json | jsonb | NULL | T10 重建快照：`{mode:'document', previous_document_status, previous_parse_config, target_parse_config, previous_error_code, previous_error_message, chunks:[{id,index_status}]}` 或 `{mode:'chunk', chunk_id, content_hash}`；失败/取消按此恢复原状态 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 随知识库/资料进入回收站时软删除 |

索引：`INDEX(user_id, kb_id, created_at DESC)`、`INDEX(user_id, status)`。

实现语义补充（T09，未改表结构）：`import_jobs` 同时作为 BullMQ 队列载荷与持久状态源，BullMQ 队列名 `ragbase-document-import`、job 名 `process-document`、确定性 BullMQ job id 为数据库 `import_jobs.id`（手动重试/恢复先替换旧 BullMQ 记录再入队）。Worker 领取 `queued/running` 后写 `running`、`stage=parse`、`progress=5` 并更新 `started_at`，后续阶段基线为 `parse/10 → clean/25 → chunk/40 → embed/50..85 → index/90 → index/100`；成功时同一事务再次锁任务/资料/知识库、确认仍 `running` 且资料未删，物理删除旧 chunks 后插入带 2048 维向量的 `chunks`（`index_status=indexed`、`enabled=true`），写 `documents.raw_text`/`chunk_count` 并置任务 `succeeded`。失败对上传/解析/重建任务向用户写 `error_code=IMPORT_FAILED` 与安全 `error_message`（URL 来源使用下述 T11 抓取错误码）；第 1/2 次失败保留 `running` 并递增 `retry_count`（0–2），第 3 次或不可重试错误置任务 `failed` 与资料 `failed`（保留原文件或 URL 来源）。`queued/running` 取消时任务置 `cancelled`，首次上传尚未 `indexed` 的资料及未删除 chunks 写 `deleted_at`（保留资料行与原始文件供手动重试恢复）；`failed/cancelled` 手动重试重置同一任务并复用 `document_id`。图片资料仅存档成功（`indexed`、`chunk_count=0`）。

实现语义补充（T10）：`import_jobs.reindex_snapshot_json` 为可空 jsonb 列（迁移 `0007`），仅在 `source_type=reindex` 时由服务端写入，不对 API 直接暴露。文档重建快照保存重建前资料状态、原 `parse_config_json`、目标分块参数、错误信息与旧分块 `id/index_status` 数组；创建事务将旧分块置 `stale`、资料置 `processing` 并写目标配置，自动重试期间保持隐藏；最终失败/取消时逐块恢复原状态，并把资料恢复为 `indexed`（原资料已索引）或 `failed`（无原索引），前者恢复原错误字段、后者保留本次失败安全摘要；手动重试同一任务时按快照目标配置重新隐藏旧分块并置 `processing`。分块文本编辑创建 `stage=embed` 的 `reindex` 任务，只重算该分块向量；提交前校验 `content_hash` 仍匹配且状态仍 `stale`，否则将旧任务置 `cancelled` 跳过；最终失败仅把匹配该指纹的 stale 分块置 `failed`，取消保持 `stale`，均不破坏资料其他分块。Worker 兜底失败复用同一恢复逻辑。

实现语义补充（T11，未改表结构）：URL 导入任务 `source_type='url'`、`document_id` 指向创建事务中生成的网站资料，初始 `stage='parse'`、`progress=0`。Worker 在 `parse/5` 状态调用服务端抓取器，抓取及重定向复验完成后推进 `parse/10`，再进入既有清洗/分块/Embedding/索引链路。每条 URL 任务对应独立资料与任务，无跨 URL 原子批次；一个任务失败不影响同批其他任务。`error_code` 按抓取原因写 `URL_FORBIDDEN`（SSRF/危险协议，不可重试）、`URL_FETCH_FAILED`（非 HTML、登录墙、反爬、HTTP 4xx 或网络/DNS/无效重定向等）、`URL_TOO_LARGE`（超过 10MB，不可重试）或 `URL_TIMEOUT`（超过 15 秒总预算）；`error_message` 仅保存固定安全中文摘要，`cause_code` 结构化日志字段记录内部原因枚举，不保存目标响应正文或堆栈。`size_bytes` 与 `content_hash` 仅在抓取并成功提交索引时回写，失败/取消保持 0/NULL；重试沿用同一 `document_id` 与 `source_ref`。

实现语义补充（T12）：回收站顶层条目由 `knowledge_bases(status='deleted')`、所属知识库 `active` 且 `documents.deleted_at` 非空的资料、`chat_sessions.deleted_at` 非空的会话、`memories.deleted_at` 非空的记忆组成；知识库 `deleting` 与已删除知识库内的资料不计入。资料软删除时写入同一 `deleted_at` 的 chunks/import_jobs 随资料恢复；恢复后 `index_status='indexed'` 但 `embedding IS NULL` 的分块改为 `stale`，不保留无效索引。会话恢复回到 `active` 并保留 `chat_runs`；会话彻底删除级联 `chat_runs`。记忆恢复保留原 `enabled` 与 `source_run_id`。超过 30 天的顶层条目由 `expireTrashItems` 按用户事务处理：知识库转 `deleting` 并建 `cleanup_jobs`，资料物理删除数据库记录并建 `cleanup_jobs` 清理 OSS，会话/记忆物理删除；重复运行不重复计数或创建活动清理任务。

## 5. 模型服务

> 仅首次登录且用户无模型服务记录（含软删除）时，服务端按环境变量预设写入默认服务商/模型/绑定；Key 加密存储，不覆盖已有记录，用户删除后不再初始化。环境变量与初始化规则见 `docs/ai_rag_and_model_spec.md`。

### model_services

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| provider_key | varchar(40) | NOT NULL | 如 `amd`、`teleai`、`custom` |
| display_name | varchar(80) | NOT NULL | 用户可见名称 |
| base_url | text | NOT NULL | 服务地址，服务端校验 URL 合法性 |
| api_key_ciphertext | text | NOT NULL | AES-256-GCM 密文，实现格式 `v1.<iv base64url>.<tag base64url>.<ciphertext base64url>`（12 字节随机 IV、16 字节 tag，AAD `ragbase:model_api_key:v1`）；主密钥来自 KMS/`APP_ENCRYPTION_KEY`（base64 32 字节）；任何接口/日志不返回密文或明文 |
| api_key_last4 | varchar(4) | NOT NULL | 仅用于展示掩码（API Key 最后 4 个字符）；接口仅返回该字段 |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `disabled` |
| last_test_status | varchar(20) | NOT NULL DEFAULT 'untested' | `untested` / `testing` / `ok` / `failed` |
| last_test_at | timestamptz | NULL | |
| last_test_error | text | NULL | 固定映射后的脱敏中文错误摘要，最多 500 字符；不保存上游响应体、请求头或密钥；成功测试清空，更新 `base_url` 或 `api_key` 时连同 `last_test_status`/`last_test_at` 重置 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`INDEX(user_id, created_at)`、`UNIQUE(user_id, provider_key, base_url) WHERE deleted_at IS NULL`。

### models

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| service_id | uuid | FK model_services.id NOT NULL | |
| name | varchar(160) | NOT NULL | 模型 ID，如 `DeepSeek-V4.1-Flash` |
| model_type | varchar(20) | NOT NULL | `chat` / `embedding` |
| capabilities_json | jsonb | NOT NULL DEFAULT '{}' | 能力标记（如 `streaming`、`thinking`）；P0 不启用 `vision` |
| enabled | boolean | NOT NULL DEFAULT true | |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE INDEX models_service_name_type_unique (service_id, name, model_type) WHERE deleted_at IS NULL`、`INDEX models_user_service_idx (user_id, service_id)`。

### model_bindings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| binding_key | varchar(30) | NOT NULL | `chat` / `embedding` / `fallback_chat`；P0 不提供 `vision` 绑定 |
| model_id | uuid | FK models.id NOT NULL | |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`UNIQUE(user_id, binding_key)`。

实现语义补充（T08，未改表结构）：`model_services` 活跃记录上限 20、`models` 活跃记录上限 100（超限 `QUOTA_EXCEEDED`）；`model_services` 的 `(provider_key, base_url)` 部分唯一约束与 `models` 的 `(service_id, name, model_type)` 部分唯一约束仅约束未删除记录。`api_key_ciphertext` 使用 `encryption.ts` 的 `v1` AES-256-GCM envelope；解密或加密失败（主密钥格式/篡改/版本非法）统一 `ENCRYPTION_FAILED`（500）。绑定键 `chat`/`fallback_chat` 必须指向启用且服务商 active 的 `chat` 模型，`embedding` 必须指向启用且服务商 active 的 `embedding` 模型；`PUT /api/v1/model-bindings` 全量替换（省略/`null` 解绑），`resolveBoundModel` 每次查库不缓存并在缺失/失效时抛 `MODEL_NOT_CONFIGURED`（503）。`models`/`model_services` 删除均为软删除且不提供恢复；被绑定（含备用）或被未删除知识库引用时禁止删除或停用并返回 `MODEL_IN_USE`（409，`details.binding_keys`/`knowledge_base_ids`）。首次登录预设写入复用已存在 `(user_id, provider_key, base_url)` 服务商。

## 6. 对话与检索

### chat_sessions

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| title | varchar(200) | NOT NULL DEFAULT '新对话' | |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `deleted`（回收站） |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | 会话默认知识库集合（创建/更新时校验本人 active 并去重）；问答请求省略 kb_ids 时沿用 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`INDEX(user_id, updated_at DESC) WHERE deleted_at IS NULL`。

### chat_runs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| session_id | uuid | FK chat_sessions.id NOT NULL | |
| question | text | NOT NULL | |
| answer | text | NULL | 最终/流式累计回答；`failed` 时保持 NULL，`partial`/`cancelled` 保留已收到文本 |
| thinking | text | NULL | 本次 run 保存的思考/回答依据摘要（如模型返回）；通过 ChatRun DTO 只读返回 |
| answer_type | varchar(20) | NOT NULL DEFAULT 'rag' | `rag` / `no_hit`；未选择知识库/附件也记为 `no_hit` |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | 实际检索知识库（含附件所属知识库） |
| attachment_document_ids | uuid[] | NOT NULL DEFAULT '{}' | 本次关联的文本资料 ID（最多 5 个） |
| model_id | uuid | NULL | 实际使用模型（降级后为备用模型 ID）；无命中/未进入模型阶段为 NULL |
| provider_fallback | boolean | NOT NULL DEFAULT false | 是否切换到备用对话模型 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `retrieving` / `generating` / `completed` / `failed` / `partial` / `cancelled` |
| citations_json | jsonb | NOT NULL DEFAULT '[]' | 引用快照：kb_id、document_id、chunk_id、document_name、chunk_index、similarity、text、metadata、document_deleted；保存时仅保留回答中实际出现的合法 [编号]，响应展示时按当前资料是否删除动态覆盖 document_deleted |
| memory_refs_json | jsonb | NOT NULL DEFAULT '[]' | 本次 run 实际加载进上下文的长期记忆快照（`[{id, content}]`）；在 `generating` 开始前写入，之后不随记忆编辑/删除变化，ChatRun DTO 以 `memory_refs` 返回 |
| error_code | varchar(64) | NULL | 终态失败/部分失败错误码；取消与成功为 NULL |
| latency_ms | integer | NULL | |
| prompt_tokens / completion_tokens / reasoning_tokens | integer | NOT NULL DEFAULT 0 | 本次 run 全部模型 HTTP 尝试（含失败/降级）累计 usage；未返回 usage 的尝试记 0 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`INDEX(session_id, created_at)`、`INDEX(user_id, created_at DESC)`。P0 会话搜索对当前用户 `chat_sessions.title` 与 `chat_runs.question` 使用 `ILIKE` 包含查询并强制分页上限；后续如加 `pg_trgm` GIN 索引须走迁移与依赖核验。

### retrieval_logs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | 仅本人检索日志可见；联合检索不跨用户 |
| session_id | uuid | NULL | 会话问答 run 调用检索时写入；独立知识库检索接口为空 |
| run_id | uuid | NULL | 会话问答 run 调用检索时写入；独立知识库检索接口为空 |
| query | text | NOT NULL | 去除首尾空白后的检索问题，最多 4000 字符 |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | 实际生效的本人 active 知识库 ID（排序去重）；多库入参中他人/已删除 KB 被排除且不记录 |
| search_mode | varchar(20) | NOT NULL | 实际执行模式 `keyword` / `vector` / `hybrid`；hybrid 降级时记录 `keyword` |
| top_k | integer | NOT NULL | 实际生效 TopK（1–20，缺省取配置默认 5） |
| threshold | numeric(5,4) | NULL | 实际生效阈值（四位小数，缺省取配置默认 0.3500） |
| hit_count | integer | NOT NULL | 命中引用数；无命中为 0 |
| min_score / max_score | numeric(8,6) | NULL | 命中引用的最低/最高最终分数；无命中为 NULL |
| latency_ms | integer | NOT NULL | 检索耗时（毫秒，含 Embedding 调用与评分排序） |
| rerank_enabled | boolean | NOT NULL DEFAULT false | 个人版固定 false |
| sources_json | jsonb | NOT NULL DEFAULT '[]' | 引用摘要数组（kb_id/document_id/chunk_id/document_name/chunk_index/similarity/metadata/document_deleted），不含 `text` 正文快照或查询向量 |
| created_at | timestamptz | NOT NULL | 检索日志排序键（配合 id 倒序稳定分页） |

索引：`INDEX(user_id, created_at DESC)`、`INDEX(user_id, hit_count)`。

检索范围与写入约定（T13）：只读取当前用户、`status='active'` 且未删除的知识库，未删除、`status='indexed'` 且 `is_disabled=false` 的资料，以及未删除、`enabled=true` 且 `index_status='indexed'` 的分块；关键词与向量候选均应用同一过滤谓词。每次成功检索（含 `no_hit`）写入一条日志，认证/校验/归属/Embedding 失败不写日志；`sources_json` 中最终 `similarity` 与 API 引用值一致（6 位小数）。

### usage_events

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| provider_key | varchar(40) | NOT NULL | |
| model_name | varchar(160) | NOT NULL | |
| operation | varchar(30) | NOT NULL | `chat` / `embedding` / `connection_test`；`vision` 属 P1，P0 不写入 |
| status | varchar(20) | NOT NULL | `success` / `failed` |
| prompt_tokens / completion_tokens / reasoning_tokens | integer | NOT NULL DEFAULT 0 | |
| estimated_cost | numeric(12,6) | NOT NULL DEFAULT 0 | |
| currency | varchar(8) | NOT NULL DEFAULT 'CNY' | |
| latency_ms | integer | NULL | |
| request_id | varchar(64) | NULL | 链路追踪 |
| created_at | timestamptz | NOT NULL | |

索引：`INDEX(user_id, created_at DESC)`、`INDEX(user_id, model_name)`。

会话问答实现语义补充：创建 run 在会话行锁事务中检查同一会话无其他进行中 run（`pending`/`retrieving`/`generating`），会话存在进行中 run 时禁止删除；会话细节按创建时间升序返回 runs。`Idempotency-Key` 以 `resource_type='chat_run'` 保存首次创建 run 的 `{run_id}`（`response_status=200`，TTL 24 小时），同键同 hash 重放原 run 的 SSE（不重复调用模型），同键异 hash 返回冲突，原 run 仍进行中返回 409。回复生成/取消/失败/部分失败均在同一行更新终态与 usage 累计值；每次主/备用模型 HTTP 尝试单独写 `usage_events`（`operation='chat'`、`status='success'/'failed'`、`estimated_cost` 由集中价格表计算，未核验单价记 0，不伪造费用）。用量摘要 `GET /api/v1/usage/summary` 按当前用户与 `24h`/`7d`/`30d` 滚动窗口聚合 `usage_events`（默认 `7d`）：`requests` 含成功和失败，tokens 与 `estimated_cost` 求和（成本保留 6 位小数），`avg_latency_ms` 仅平均非空值（无记录 0，保留 2 位），`error_rate=failed/requests`（无请求 0，保留 4 位）；`breakdown` 按 `operation + model_name` 聚合调用次数、输入/输出 Token 与最近调用时间（仅当前用户、同一窗口，按最近调用时间倒序），不返回逐条事件、请求正文、密钥或他人数据。

## 7. 记忆、反馈、回收站与备份

### memories

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| content | varchar(500) | NOT NULL | |
| enabled | boolean | NOT NULL DEFAULT true | 单条启用状态 |
| source_run_id | uuid | NULL | 来源回答 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 回收站 |

索引：`INDEX(user_id, updated_at DESC) WHERE deleted_at IS NULL`。条数上限按未删除记录计数。API 语义：列表仅含当前用户 `deleted_at IS NULL`，按 `updated_at DESC, id DESC` 排序；创建/更新严格 trim，内容 1–500 字符；未删除总数受 `QUOTA_MAX_MEMORIES` 限制并在用户行锁事务内校验，超限或超长返回 `MEMORY_LIMIT_EXCEEDED`；跨用户/不存在/已删除统一 `MEMORY_NOT_FOUND`；DELETE 为软删除；提示词仅注入总开关与单条均启用且未删除的最近 20 条。

### memory_settings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| user_id | uuid | PK | |
| enabled | boolean | NOT NULL DEFAULT true | 总开关 |
| updated_at | timestamptz | NOT NULL | |

API 语义：登录初始化缺失时默认 `enabled=true`；`GET/PATCH /api/v1/memory-settings` 仅读写本人行，关闭后提示词不注入任何长期记忆，但保留记忆记录；`PATCH` 要求显式同源 Origin 且严格校验未知字段。

### user_settings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| user_id | uuid | PK | |
| theme | varchar(10) | NOT NULL DEFAULT 'light' | `light` / `dark` |
| font_size | smallint | NOT NULL DEFAULT 14 | 12–20 |
| send_mode | varchar(10) | NOT NULL DEFAULT 'enter' | `enter` / `ctrl_enter` |
| accent | varchar(20) | NOT NULL DEFAULT 'blue' | `indigo` / `blue` / `teal` / `violet` / `rose` |
| reduce_motion | boolean | NOT NULL DEFAULT false | 减少动效 |
| updated_at | timestamptz | NOT NULL | |

API 语义：`GET/PATCH /api/v1/settings/general` 仅读写本人行，缺失时自动补齐默认值 `light/14/enter/blue/false`；`PATCH` 为严格部分更新（至少一字段、未知字段整体 400）并在单事务内原子保存；`accent` 仅允许 `indigo/blue/teal/violet/rose`。无 schema 变更。

### feedbacks

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| run_id | uuid | NULL | |
| query | text | NOT NULL | |
| answer | text | NULL | |
| rating | varchar(10) | NOT NULL | `up` / `down` |
| note | varchar(1000) | NULL | 用户补充 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `reviewed` / `resolved` / `ignored`；P0 用户仅创建 `pending`，状态由服务端/运维更新 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`INDEX feedbacks_user_created_idx (user_id, created_at DESC)`。命名 CHECK：`feedbacks_rating_check`、`feedbacks_status_check`。API 语义：`POST /api/v1/chat/runs/{id}/feedback` 校验本人 run（否则 `CHAT_RUN_NOT_FOUND`），服务端复制 run 的 question/answer 快照，`rating` 为 `up/down`、`note` trim 后 ≤1000（空白归一 null）、`status` 固定写 `pending`；列表按 `created_at DESC, id DESC` 标准分页并仅限本人；`PATCH /api/v1/feedbacks/{id}` 仅允许修改 `note`（空串归一 null），禁止修改 `rating`/`status`，跨用户/不存在 `FEEDBACK_NOT_FOUND`；无唯一约束，每次提交新增一条。

### backup_jobs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| kind | varchar(20) | NOT NULL | `export` / `import` |
| encryption | varchar(20) | NOT NULL DEFAULT 'none' | `none` / `aes256gcm` |
| status | varchar(20) | NOT NULL DEFAULT 'queued' | `queued` / `running` / `succeeded` / `failed` / `cancelled`；同一用户同时只允许一个进行中任务 |
| options_json | jsonb | NOT NULL DEFAULT '{}' | 导出/导入选项：`include_trash`、`overwrite` 等 |
| oss_key | text | NULL | 临时导出文件；导入文件上传后的临时 key |
| file_size_bytes | bigint | NULL | |
| error_code / error_message | varchar(64) / text | NULL | |
| created_at | timestamptz | NOT NULL | |
| finished_at | timestamptz | NULL | |

索引：`INDEX backup_jobs_user_created_idx (user_id, created_at DESC)`、`INDEX backup_jobs_user_status_idx (user_id, status)`、`UNIQUE INDEX backup_jobs_user_active_unique (user_id) WHERE status IN ('queued', 'running')`。命名 CHECK：`backup_jobs_kind_check`、`backup_jobs_encryption_check`、`backup_jobs_status_check`、`backup_jobs_file_size_bytes_check`。API 语义：导出/导入任务通过 BullMQ `ragbase-backup` 异步执行；`options_json` 保存导出 `include_trash`、导入 `overwrite` 及用 `APP_ENCRYPTION_KEY` 加密暂存的密码密文（字段名 `password_ciphertext`，任务进入终态时清除）；`oss_key` 指向私有存储临时导出/导入对象，账号注销时随任务删除并清理对象。

### cleanup_jobs

回收站彻底删除的持久异步清理任务账本（T12 新增）；数据库行是事实源，事务提交后投递 BullMQ `ragbase-trash-cleanup`，入队失败或进程崩溃由恢复扫描按 `queued` 行补投。仅保存清理元数据（如资料的私有存储 `oss_key`），不保存文件内容或用户正文。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | BullMQ 确定性 job id 使用该值 |
| user_id | uuid | NOT NULL | 资源所有者；跨用户清理隔离 |
| resource_type | varchar(20) | NOT NULL | `knowledge_base` / `document` |
| resource_id | uuid | NOT NULL | 被彻底删除的资源 ID；无外键以保留成功/失败审计记录 |
| status | varchar(20) | NOT NULL DEFAULT `queued` | `queued` / `running` / `succeeded` / `failed` |
| payload_json | jsonb | NOT NULL DEFAULT `{}` | 资料任务保存 `{"oss_key": "<key>"}`；知识库任务为空对象 |
| retry_count | smallint | NOT NULL DEFAULT 0 | 已用重试次数 0–2（首次尝试之外最多 2 次，总尝试 ≤3）；最终失败的同一轮仍保持 2 |
| error_code / error_message | varchar(64) / text | NULL | 失败时存稳定 `CLEANUP_FAILED` 与固定安全中文摘要 |
| started_at / finished_at | timestamptz | NULL | Worker 开始与终态时间 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`INDEX cleanup_jobs_user_status_idx (user_id, status)`、`INDEX cleanup_jobs_status_updated_idx (status, updated_at)`、`UNIQUE INDEX cleanup_jobs_active_resource_unique (resource_type, resource_id) WHERE status IN ('queued', 'running', 'failed')`。命名 CHECK：`cleanup_jobs_resource_type_check`、`cleanup_jobs_status_check`、`cleanup_jobs_retry_count_check`。

实现语义补充（T12）：清理任务在 `documents`/`knowledge_bases` 彻底删除请求事务提交前写入；知识库置 `deleting` 后不再出现在回收站也不可恢复。Worker 对资料任务异步删除 `payload_json.oss_key` 对应私有对象；对知识库任务逐项删除所属全部资料的私有对象后，再在单事务内锁知识库、删除 `import_jobs`、`chunks`、`documents`、`collections`、`knowledge_bases` 并在同一事务将任务置 `succeeded`。存储失败时保留知识库 `deleting` 与对象，任务在 500ms/1500ms 退避下最多尝试 3 次；耗尽后状态为 `failed`、`retry_count=2`、`error_code=CLEANUP_FAILED`，由 `npm run trash:cleanup` 的定时清理重置为 `queued` 进入下一轮有界重试。资料/会话/记忆的数据库记录与分块/向量在 API 事务内立即物理删除，只有 OSS 删除异步执行。

### idempotency_keys

用于契约中声明支持 `Idempotency-Key` 的创建接口（含 `import_job`、`chat_run`、`backup_job`）；同一用户、同一端点、同一 key 返回同一结果，不重复创建任务、run 或扣配额；`chat_run` 记录 `response_json={"run_id":"..."}` 并以原 run 状态重放 SSE。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| endpoint | varchar(160) | NOT NULL | `METHOD /api/v1/...` 路由模板 |
| idempotency_key | varchar(128) | NOT NULL | 客户端请求头 |
| request_hash | varchar(64) | NOT NULL | 规范化请求体的 SHA-256，用于检测同 key 不同请求 |
| resource_type | varchar(40) | NOT NULL | `import_job` / `chat_run` / `backup_job` |
| resource_id | uuid | NULL | 首次创建的资源 ID（批量创建时为首个资源 ID） |
| response_status | smallint | NULL | 首次响应状态码 |
| response_json | jsonb | NULL | 首次成功响应体快照，用于批量上传等多资源结果的原样重放；不含密钥与用户内容 |
| expires_at | timestamptz | NOT NULL | 至少保留 24 小时或至任务生命周期结束 |
| created_at | timestamptz | NOT NULL | |

索引：`UNIQUE(user_id, endpoint, idempotency_key)`、`INDEX(expires_at)`。

### audit_logs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| actor_user_id | uuid | NULL | 操作人 |
| target_user_id | uuid | NULL | 被操作用户 |
| action | varchar(80) | NOT NULL | 如 `site_config.update`、`logo.update`、`key.rotate` |
| resource_type | varchar(40) | NULL | |
| resource_id | text | NULL | 统一存字符串形式 ID，避免 uuid/text 混用 |
| metadata_json | jsonb | NOT NULL DEFAULT '{}' | 不保存密钥/正文敏感内容 |
| ip_hash | varchar(64) | NULL | |
| created_at | timestamptz | NOT NULL | |

索引：`INDEX(actor_user_id, created_at DESC)`、`INDEX(action, created_at DESC)`。

## 8. 迁移与演进规则

- 所有结构变更通过版本化迁移文件完成，禁止手工修改线上库；每次迁移必须可回滚或提供数据修复脚本。
- 新增字段先可空或带默认值，再分阶段回填；删除字段先停止写入并保留至少一个发布周期。
- 枚举新增值要兼容旧数据读取；不使用数据库原生 ENUM 时用 `varchar + CHECK` 或应用层 Zod 枚举。
- 向量维度变更必须新建列/表并重建索引，不能直接改已有 vector 维度。
- 原型 localStorage/IndexedDB 中旧数据迁移到服务端只作为可选导入工具，不能直接信任客户端传入的用户 ID 或密钥。

## 9. 已落地迁移对象清单（2026-12-22 基线）

### 9.1 迁移链与执行入口

| 迁移文件 | 作用 |
|---|---|
| `src/lib/db/migrations/0000_enable_pgvector.sql` | 启用 `vector` 扩展；要求 pgvector `1.0.0`；需数据库 owner/superuser 预先安装扩展或在有权限时执行 `CREATE EXTENSION IF NOT EXISTS vector` |
| `src/lib/db/migrations/0001_init_schema.sql` | 创建 21 张 P0 业务表、外键、命名 CHECK 与 39 个显式索引（含 `halfvec(2048)` + HNSW `halfvec_cosine_ops` 与 GIN 全文表达式索引）；认证库表留待 Better Auth 迁移 |
| `src/lib/db/migrations/0002_add_updated_at_triggers.sql` | 创建 `set_updated_at()` 函数与 16 个 `BEFORE UPDATE` 触发器 |
| `src/lib/db/migrations/0003_auth_tables.sql` | 创建 Better Auth 表 `accounts`、`sessions`、`verifications` 与注销验证码表 `account_deletion_codes`，为 `users` 增加 `email_verified`、`image` 列，并创建 10 个显式索引与相关约束 |
| `src/lib/db/migrations/0004_auth_updated_at_triggers.sql` | 为 `accounts`、`sessions`、`verifications` 增加 `updated_at` 触发器 |
| `src/lib/db/migrations/0005_fix_collections_parent_name_unique.sql` | 重建 `collections_kb_parent_name_unique` 为 `(kb_id, parent_id, lower(name))` 部分唯一索引，修正同知识库不同父目录不能同名与前缀索引口径不一致问题；已有数据在无冲突前提下可前滚应用 |
| `src/lib/db/migrations/0006_add_idempotency_response_json.sql` | 为 `idempotency_keys` 增加可空 `response_json jsonb` 列，保存异步创建接口首次成功响应体以支持批量上传幂等重放；元数据级加列，不重写既有行 |
| `src/lib/db/migrations/0007_add_import_jobs_reindex_snapshot.sql` | 为 `import_jobs` 增加可空 `reindex_snapshot_json jsonb`，保存分块/文档重建快照用于失败与取消恢复 |
| `src/lib/db/migrations/0008_create_cleanup_jobs.sql` | 新增 `cleanup_jobs` 表（13 列、1 个外键、3 个显式索引、3 个 CHECK 约束）与 `trg_cleanup_jobs_updated_at` 触发器；仅新建空表，不锁定既有业务表 |
| `src/lib/db/migrations/0009_add_chat_run_memory_refs.sql` | 为 `chat_runs` 增加 `memory_refs_json jsonb NOT NULL DEFAULT '[]'::jsonb`，持久化本次 run 在 `generating` 前实际注入的长期记忆快照（`[{id, content}]`），不重写既有数据、不改变表/索引/触发器数量 |

- 迁移目录：`src/lib/db/migrations/`；Drizzle 配置：`drizzle.config.ts`；schema 入口：`src/lib/db/schema/index.ts`。
- 执行入口：`npm run db:migrate`（`scripts/db_migrate.ts` → `src/lib/db/migrate.ts`）。运行器先校验 PostgreSQL 主版本为 19，使用会话级 advisory lock `842736251` 串行化并发迁移，调用 Drizzle 迁移器（迁移记录在 `drizzle.__drizzle_migrations`），完成后校验 `vector` 扩展版本为 `1.0.0`。
- 幂等性：已应用记录由 Drizzle 迁移表保护，重复执行不会重复建表/建索引/建触发器；本地验证输出 `9/9 applied` 且迁移记录数保持 9（T12 基线）；T21 新增 `0009` 后目标为 10 个迁移，本机尚未用官方 PostgreSQL 19 + pgvector 1.0.0 运行器重验 `10/10`（详见 T21 记录与 ADR-0035）。
- 测试库要求：`TEST_DATABASE_URL` 必须指向数据库名包含 `test` 的独立 PostgreSQL 19 库，由管理员预先安装 `vector` 1.0.0 扩展；`npm run test:integration` 会清理该库 public schema 与 drizzle schema 后重新迁移，禁止指向开发库或生产库。

### 9.2 显式索引（52 个）

| 表 | 显式索引 |
|---|---|
| `users` | `users_email_lower_unique`、`users_status_idx` |
| `accounts` | `accounts_provider_account_unique`、`accounts_user_id_idx` |
| `sessions` | `sessions_token_unique`、`sessions_user_id_idx`、`sessions_expires_at_idx` |
| `verifications` | `verifications_identifier_idx`、`verifications_expires_at_idx` |
| `account_deletion_codes` | `account_deletion_codes_user_status_idx`、`account_deletion_codes_email_created_idx`、`account_deletion_codes_status_expires_idx` |
| `knowledge_bases` | `knowledge_bases_user_name_unique`（partial expression）、`knowledge_bases_user_updated_at_idx` |
| `collections` | `collections_kb_parent_name_unique`（`(kb_id, parent_id, lower(name))` partial expression）、`collections_kb_root_name_unique`（partial expression）、`collections_user_kb_idx` |
| `documents` | `documents_kb_status_idx`、`documents_user_updated_at_idx`、`documents_kb_content_hash_idx`、`documents_kb_lower_name_idx` |
| `chunks` | `chunks_document_chunk_unique`（partial）、`chunks_kb_enabled_idx`、`chunks_user_kb_idx`、`chunks_embedding_hnsw_idx`（HNSW `halfvec_cosine_ops`）、`chunks_text_fts_idx`（GIN `to_tsvector('simple', text)`） |
| `cleanup_jobs` | `cleanup_jobs_user_status_idx`、`cleanup_jobs_status_updated_idx`、`cleanup_jobs_active_resource_unique`（partial: `(resource_type, resource_id) WHERE status IN ('queued','running','failed')`） |
| `import_jobs` | `import_jobs_user_kb_created_idx`、`import_jobs_user_status_idx` |
| `model_services` | `model_services_user_created_idx`、`model_services_user_provider_url_unique`（partial） |
| `models` | `models_service_name_type_unique`（partial）、`models_user_service_idx` |
| `model_bindings` | `model_bindings_user_binding_unique` |
| `chat_sessions` | `chat_sessions_user_updated_idx`（partial） |
| `chat_runs` | `chat_runs_session_created_idx`、`chat_runs_user_created_idx` |
| `retrieval_logs` | `retrieval_logs_user_created_idx`、`retrieval_logs_user_hit_count_idx` |
| `usage_events` | `usage_events_user_created_idx`、`usage_events_user_model_idx` |
| `memories` | `memories_user_updated_idx`（partial） |
| `feedbacks` | `feedbacks_user_created_idx` |
| `backup_jobs` | `backup_jobs_user_created_idx`、`backup_jobs_user_status_idx`、`backup_jobs_user_active_unique`（partial） |
| `idempotency_keys` | `idempotency_keys_user_endpoint_key_unique`、`idempotency_keys_expires_at_idx` |
| `audit_logs` | `audit_logs_actor_created_idx`、`audit_logs_action_created_idx` |

### 9.3 命名 CHECK 约束

| 表 | CHECK 约束名与规则 |
|---|---|
| `users` | `users_role_check`、`users_status_check`、`users_email_lowercase_check`、`users_email_not_blank_check` |
| `account_deletion_codes` | `account_deletion_codes_status_check`、`account_deletion_codes_attempts_check`（0–5）、`account_deletion_codes_email_lowercase_check`、`account_deletion_codes_code_hash_not_blank_check` |
| `site_config` | `site_config_single_row_check`（`id = 1`） |
| `knowledge_bases` | `knowledge_bases_kb_type_check`（`dataset`/`website`/`api`）、`knowledge_bases_status_check`（`active`/`deleting`/`deleted`）、`knowledge_bases_name_length_check`（`btrim(name)` 1–80） |
| `collections` | `collections_name_length_check`（`btrim(name)` 1–120） |
| `documents` | `documents_doc_type_check`、`documents_source_check`、`documents_status_check`、`documents_size_bytes_check`（≥0）、`documents_chunk_count_check`（≥0）、`documents_name_not_blank_check`、`documents_format_not_blank_check` |
| `chunks` | `chunks_chunk_index_check`（≥0）、`chunks_token_count_check`（NULL 或 ≥0）、`chunks_index_status_check`（`pending`/`indexed`/`stale`/`failed`）、`chunks_content_hash_not_blank_check`（长度 64） |
| `import_jobs` | `import_jobs_source_type_check`、`import_jobs_status_check`、`import_jobs_stage_check`、`import_jobs_progress_check`（0–100）、`import_jobs_retry_count_check`（0–2） |
| `model_services` | `model_services_status_check`、`model_services_last_test_status_check`、`model_services_provider_key_not_blank_check`、`model_services_display_name_not_blank_check`、`model_services_base_url_not_blank_check` |
| `models` | `models_model_type_check`（`chat`/`embedding`）、`models_name_not_blank_check` |
| `model_bindings` | `model_bindings_binding_key_check`（`chat`/`embedding`/`fallback_chat`） |
| `chat_sessions` | `chat_sessions_status_check`、`chat_sessions_title_not_blank_check` |
| `chat_runs` | `chat_runs_answer_type_check`、`chat_runs_status_check`、`chat_runs_attachment_limit_check`（`cardinality(attachment_document_ids) <= 5`）、`chat_runs_latency_ms_check`、`chat_runs_prompt_tokens_check`、`chat_runs_completion_tokens_check`、`chat_runs_reasoning_tokens_check` |
| `retrieval_logs` | `retrieval_logs_search_mode_check`、`retrieval_logs_top_k_check`（1–20）、`retrieval_logs_threshold_check`（NULL 或 0–1）、`retrieval_logs_hit_count_check`（≥0）、`retrieval_logs_score_range_check`、`retrieval_logs_latency_ms_check`、`retrieval_logs_rerank_disabled_check`（`rerank_enabled = false`） |
| `usage_events` | `usage_events_operation_check`、`usage_events_status_check`、`usage_events_prompt_tokens_check`、`usage_events_completion_tokens_check`、`usage_events_reasoning_tokens_check`、`usage_events_estimated_cost_check`、`usage_events_latency_ms_check` |
| `memories` | `memories_content_length_check`（`btrim(content)` 1–500） |
| `user_settings` | `user_settings_theme_check`、`user_settings_font_size_check`（12–20）、`user_settings_send_mode_check`、`user_settings_accent_check` |
| `feedbacks` | `feedbacks_rating_check`、`feedbacks_status_check` |
| `backup_jobs` | `backup_jobs_kind_check`、`backup_jobs_encryption_check`、`backup_jobs_status_check`、`backup_jobs_file_size_bytes_check` |
| `idempotency_keys` | `idempotency_keys_resource_type_check`、`idempotency_keys_response_status_check`（NULL 或 100–599）、`idempotency_keys_endpoint_not_blank_check`、`idempotency_keys_key_not_blank_check` |
| `cleanup_jobs` | `cleanup_jobs_resource_type_check`（`knowledge_base`/`document`）、`cleanup_jobs_status_check`（`queued`/`running`/`succeeded`/`failed`）、`cleanup_jobs_retry_count_check`（0–2） |

### 9.4 外键与删除行为

- `user_id` 外键：除 `users`、`accounts`、`sessions`、`verifications`、`site_config`、`audit_logs` 外，所有业务表均以 `ON DELETE RESTRICT` 引用 `users(id)`（包括 `memory_settings`、`user_settings` 的 `user_id` 主键、`account_deletion_codes.user_id` 与 `cleanup_jobs.user_id`）；`accounts.user_id` 与 `sessions.user_id` 为 `ON DELETE CASCADE`（认证库会话/账号记录随用户行清理）；`site_config.updated_by` 为 `ON DELETE SET NULL`。账号注销走应用层匿名化/软删除与后台清理，不依赖级联物理删除用户行。
- 资源层级：`collections.kb_id`、`documents.kb_id`、`collections.parent_id`、`chunks.document_id`、`chat_runs.session_id`、`models.service_id` 为 `ON DELETE CASCADE`；`documents.collection_id`、`import_jobs.document_id`、`knowledge_bases.embedding_model_id`、`site_config.updated_by` 为 `ON DELETE SET NULL`；`model_bindings.model_id` 为 `ON DELETE RESTRICT`。
- 历史/审计快照列不设外键：`chat_runs.model_id`、`retrieval_logs.session_id`、`retrieval_logs.run_id`、`memories.source_run_id`、`feedbacks.run_id`、`audit_logs.actor_user_id`、`audit_logs.target_user_id` 保持可空 UUID 快照，避免源记录物理删除后丢失历史证据。

### 9.5 `updated_at` 触发器

- 函数：`set_updated_at()`（`NEW.updated_at := now(); RETURN NEW;`）。
- 触发器（20 个）：`trg_users_updated_at`、`trg_site_config_updated_at`、`trg_knowledge_bases_updated_at`、`trg_collections_updated_at`、`trg_documents_updated_at`、`trg_chunks_updated_at`、`trg_import_jobs_updated_at`、`trg_cleanup_jobs_updated_at`、`trg_model_services_updated_at`、`trg_models_updated_at`、`trg_model_bindings_updated_at`、`trg_chat_sessions_updated_at`、`trg_chat_runs_updated_at`、`trg_memories_updated_at`、`trg_memory_settings_updated_at`、`trg_user_settings_updated_at`、`trg_feedbacks_updated_at`、`trg_accounts_updated_at`、`trg_sessions_updated_at`、`trg_verifications_updated_at`。
- 无 `updated_at` 列的表（`retrieval_logs`、`usage_events`、`backup_jobs`、`idempotency_keys`、`audit_logs`）不建该触发器。