# 数据与迁移

> **一句话**：数据实体、字段约束、索引，以及迁移与查询规则的唯一事实源（两卷合订）。
>
> **读法**：加字段、查约束、核对唯一索引 → 卷一；写迁移、事务、expand/contract、备份验证 → 卷二。
>
> **红线（不可违反）**：
> 1. 已应用的迁移文件不可修改，只能前滚新增。
> 2. 破坏性变更走 expand/contract 两阶段，禁止一步改完。
> 3. 软删除实体的唯一约束必须带 `deleted_at IS NULL` 条件。
> 4. 向量固定 `halfvec(2048)` + HNSW，维度变更需评测召回。


本文件是数据实体、字段约束、迁移与查询规则的**唯一事实源**，由原 `data_dictionary`、`database_change_standards` 合并而成。

| 问题 | 卷 |
|---|---|
| 实体、字段、约束、索引、已落地迁移对象清单 | 卷一（**字段权威卷**） |
| 迁移文件规范、expand/contract、查询与事务、备份验证、评审清单 | 卷二（**迁移权威卷**） |

卷一第 8 节为概览，迁移细则以卷二为准。

<!-- source: docs/data/data.md -->
## 1. 数据字典与字段约束（原 data_dictionary.md）


数据库：PostgreSQL 19.0 + pgvector 1.0.0（版本核验日期 2026-12-22）。ORM：Drizzle。所有表主键默认 `uuid`（`gen_random_uuid()`），时间默认 `timestamptz`。字段名使用 `snake_case`，接口 JSON 也保持 `snake_case`。

实现与迁移基线（2026-12-28 复核）：Drizzle schema 位于 `src/lib/db/schema/`（按 domain 分模块，由 `index.ts` 聚合），迁移文件位于 `src/lib/db/migrations/`，Drizzle 配置为 `drizzle.config.ts`。当前已落地 **32 个迁移**（`0000_enable_pgvector` … `0031_model_service_key_label`），在全新 PostgreSQL 19.0 + pgvector 1.0.0 上创建 **30 张表**（`pg_tables` 实测）、**94 个索引**（`pg_indexes` 含主键实测）、全部命名 CHECK 约束与 21 个 `updated_at` 触发器（2027-01-01 迁移集成测试实测）。Better Auth 1.7.31 认证表与独立的注销验证码表 `account_deletion_codes` 已在 T03 随迁移落地；`0005` 修正文件夹同父目录唯一索引，物理字段与逻辑契约的映射见第 2 节及第 9 节。历史基线快照：迁移 `0026` 已删除 `model_bindings` 表，长期记忆相关表/字段已随功能体系 §9 移出当前个人版并待清理；后续迁移以 `src/lib/db/migrations/` 为准。

### 1. 通用约束

- `id`：`uuid PRIMARY KEY DEFAULT gen_random_uuid()`。
- `created_at` / `updated_at`：`timestamptz NOT NULL DEFAULT now()`；`updated_at` 由数据库触发器 `set_updated_at()` 在 `BEFORE UPDATE` 时写入 `now()`（或由 ORM 同步更新），共覆盖 `users`、`site_config`、`knowledge_bases`、`collections`、`documents`、`chunks`、`import_jobs`、`model_services`、`models`、`model_bindings`、`chat_sessions`、`chat_runs`、`memories`、`memory_settings`、`user_settings`、`feedbacks`、`accounts`、`sessions`、`verifications` 共 19 张表（历史口径：`model_bindings` 已随迁移 0026 删除，`memories`/`memory_settings` 属已移除长期记忆遗留表；当前清单以迁移文件为准）；对应触发器命名为 `trg_<table>_updated_at`。
- `deleted_at`：`timestamptz NULL`；未删除为 `NULL`。
- 金额/成本使用 `numeric(12,6)`，币种 `currency` 默认 `CNY`。
- 向量维度以 Embedding 模型实际输出为准。AMD `Qwen3-Embedding-8B` 默认输出 4096 维，实测请求参数 `dimensions=2048` 返回 **2048 维**；P0 固定请求 `dimensions=2048` 并使用 **`halfvec(2048)`**。pgvector 的 `vector` 类型 HNSW 索引最多 2000 维，`halfvec` 最多 4000 维，因此 4096 维不能建 HNSW；P0 使用 `halfvec(2048)` + `halfvec_cosine_ops` HNSW，锁定 pgvector 1.0.0（支持 PostgreSQL 15+，要求 ≥ 0.7 能力基线）。切换其他维度模型必须新建列/表并重建索引，禁止运行时随意改维度。
- 除 `users`、`accounts`、`sessions`、`verifications`、`account_deletion_codes`、`site_config`、`audit_logs` 等账号、全局配置和审计表外，用户拥有的业务表含 `user_id uuid NOT NULL REFERENCES users(id)` 并建立 `(user_id, ...)` 复合索引。

### 2. 账号与会话

#### users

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

#### accounts（Better Auth 物理表）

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

#### sessions（Better Auth 物理表）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 会话 ID |
| user_id | uuid | FK users.id ON DELETE CASCADE NOT NULL | 所属用户 |
| token | text | NOT NULL, UNIQUE | Better Auth 生成的会话令牌（库自身存储形式）；会话 Cookie 使用同值签名并设置 `HttpOnly`、`Secure`、`SameSite=Lax`、`Path=/`、`Max-Age=2592000` |
| expires_at | timestamptz | NOT NULL | 会话过期时间，默认 30 天；剩余不足 7 天时滑动续期至 30 天并与 Cookie `Max-Age` 对齐 |
| ip_address / user_agent | text | NULL | 会话创建时的请求元信息，供安全审计；接口与日志不直接返回 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`sessions_token_unique (token)`、`sessions_user_id_idx (user_id)`、`sessions_expires_at_idx (expires_at)`；触发器 `trg_sessions_updated_at`。退出当前会话删除对应行，退出全部会话删除该用户全部行，因此不需要 `revoked_at` 列。

#### verifications（Better Auth emailOTP 存储）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 记录 ID |
| identifier | text | NOT NULL | 绑定登录用途与邮箱：`sign-in-otp-<normalized_email>` |
| value | text | NOT NULL | `<HMAC-SHA256(otp, SESSION_SECRET)>:<failedAttempts>`；不存明文验证码 |
| expires_at | timestamptz | NOT NULL | 默认 10 分钟后过期 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`verifications_identifier_idx (identifier)`、`verifications_expires_at_idx (expires_at)`；触发器 `trg_verifications_updated_at`。验证码为 6 位数字、一次性使用、最多尝试 5 次；新码签发时旧验证记录被轮换，达到 5 次失败后 Better Auth 删除该记录，此后的正确码也返回 `AUTH_CODE_INVALID`（“验证码错误次数过多，请重新获取”）。

#### account_deletion_codes（注销账号确认验证码）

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

#### auth_email_codes（注册与重置密码验证码/票据）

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

### 3. 站点配置

#### site_config

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | smallint | PK DEFAULT 1 | 单行配置 |
| site_name | varchar(80) | NOT NULL | 站点名称 |
| logo_url | text | NOT NULL | 历史遗留列（已移除：功能体系 §9 站点配置仅保留 Logo 上传；字段待迁移清理） |
| favicon_url | text | NULL | 历史遗留列（已移除：Favicon 上传；字段待迁移清理） |
| icp_number | varchar(80) | NULL | ICP 备案号 |
| privacy_policy_url | text | NULL | 历史遗留列（已移除：公开协议页回退站内 `/privacy`；字段待迁移清理） |
| terms_url | text | NULL | 历史遗留列（已移除：公开协议页回退站内 `/terms`；字段待迁移清理） |
| announcement | varchar(500) | NULL | 历史遗留列（已移除：站点公告功能已移除；字段待迁移清理） |
| updated_by | uuid | FK users.id ON DELETE SET NULL | 修改管理员 |
| updated_at | timestamptz | NOT NULL | |

约束：`site_config_single_row_check`（`id = 1`）保证单行配置；无额外显式索引。

### 4. 知识库与资料

#### knowledge_bases

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | FK users.id NOT NULL | 所有者 |
| name | varchar(80) | NOT NULL | 同用户内大小写不敏感唯一 |
| description | text | NULL | |
| embedding_model_id | uuid | FK models.id NULL | 知识库索引模型；新建/保存须显式选择（旧默认绑定已移除），回收站导入容器可为 NULL |
| kb_type | varchar(20) | NOT NULL DEFAULT 'dataset' | P0 固定 `dataset`；`website` / `api` 不在 P0 创建入口出现，启用前必须更新业务规则 |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `deleting` / `deleted` |
| settings_json | jsonb | NOT NULL DEFAULT '{}' | 检索参数：mode、top_k、threshold、rerank=false、citation_limit |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 回收站 |

索引：`UNIQUE(user_id, lower(name)) WHERE deleted_at IS NULL`、`INDEX(user_id, updated_at DESC)`。

#### collections（文件夹）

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

#### documents（资料）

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

#### chunks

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
| metadata_json | jsonb | NOT NULL DEFAULT '{}' | 来源/锚点元数据；解析分块固定允许 `page`（PDF 页码）、`slide`（PPTX 幻灯片号）、`sheet`（XLSX 工作表名）、`heading`（章节标题）、`region`（版面区域：`text`/`table`/`code`/`formula`）、`table_header`（表头单元格数组，最多 64 列）、`table_row_start`/`table_row_end`（表格块覆盖的 1 起始数据行范围，`end >= start`）可选键；检索引用快照与回链原样透传这些字段 |
| enabled | boolean | NOT NULL DEFAULT true | 是否参与检索 |
| content_hash | varchar(64) | NOT NULL | 清洗后分块文本的 SHA-256 内容哈希（解析分块库计算） |
| embedding | halfvec(2048) | NULL | 请求 `dimensions=2048` 的半精度存储；满足 pgvector HNSW 4000 维上限；4096 维不能建 HNSW |
| index_status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `indexed` / `stale` / `failed` |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE INDEX chunks_document_chunk_unique (document_id, chunk_index) WHERE deleted_at IS NULL`、`INDEX chunks_kb_enabled_idx (kb_id, enabled)`、`INDEX chunks_user_kb_idx (user_id, kb_id)`、`INDEX chunks_embedding_hnsw_idx USING hnsw (embedding halfvec_cosine_ops)`、`INDEX chunks_text_fts_idx USING gin (to_tsvector('simple', text))`。

实现语义补充（T10）：分块文本编辑时立即更新 `text` 与 `content_hash`（SHA-256）、将 `embedding` 清空并把 `index_status` 置 `stale`；后台单块向量重建成功后原子写回 `halfvec(2048)` 并置 `indexed`。`enabled`/`tags` 更新不改变 `index_status` 也不触发重建。关键词与向量检索必须过滤 `deleted_at IS NULL AND enabled = true AND index_status = 'indexed'` 且所属资料 `deleted_at IS NULL AND status = 'indexed'`，stale/failed 分块不返回。文档重建期间旧分块保留原向量但状态为 `stale`，成功提交时物理删除并整体替换，失败/取消按 `import_jobs.reindex_snapshot_json` 恢复原状态。

命名 CHECK：`chunks_chunk_index_check`（`chunk_index >= 0`）、`chunks_token_count_check`（`token_count` 为空或 ≥0）、`chunks_index_status_check`（`pending` / `indexed` / `stale` / `failed`）、`chunks_content_hash_not_blank_check`（`char_length(content_hash) = 64`）。`user_id` 与 `kb_id` 为冗余过滤列，不设外键；应用写入时必须与所属文档保持一致。

#### import_jobs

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

实现语义补充（T09，未改表结构）：`import_jobs` 同时作为 BullMQ 队列载荷与持久状态源，BullMQ 队列名 `ragbase-document-import`、job 名 `process-document`、确定性 BullMQ job id 为数据库 `import_jobs.id`（手动重试/恢复先替换旧 BullMQ 记录再入队）。Worker 领取 `queued/running` 后写 `running`、`stage=parse`、`progress=5` 并更新 `started_at`，后续阶段基线为 `parse/10 → clean/25 → chunk/40 → embed/50..85 → index/90 → index/100`；成功时同一事务再次锁任务/资料/知识库、确认仍 `running` 且资料未删，物理删除旧 chunks 后插入带 2048 维向量的 `chunks`（`index_status=indexed`、`enabled=true`），写 `documents.raw_text`/`chunk_count` 并置任务 `succeeded`。
失败对上传/解析/重建任务向用户写 `error_code=IMPORT_FAILED` 与安全 `error_message`（URL 来源使用下述 T11 抓取错误码）；第 1/2 次失败保留 `running` 并递增 `retry_count`（0–2），第 3 次或不可重试错误置任务 `failed` 与资料 `failed`（保留原文件或 URL 来源）。`queued/running` 取消时任务置 `cancelled`，首次上传尚未 `indexed` 的资料及未删除 chunks 写 `deleted_at`（保留资料行与原始文件供手动重试恢复）；`failed/cancelled` 手动重试重置同一任务并复用 `document_id`。图片资料仅存档成功（`indexed`、`chunk_count=0`）。

实现语义补充（T10）：`import_jobs.reindex_snapshot_json` 为可空 jsonb 列（迁移 `0007`），仅在 `source_type=reindex` 时由服务端写入，不对 API 直接暴露。文档重建快照保存重建前资料状态、原 `parse_config_json`、目标分块参数、错误信息与旧分块 `id/index_status` 数组；创建事务将旧分块置 `stale`、资料置 `processing` 并写目标配置，自动重试期间保持隐藏；最终失败/取消时逐块恢复原状态，并把资料恢复为 `indexed`（原资料已索引）或 `failed`（无原索引），前者恢复原错误字段、后者保留本次失败安全摘要；手动重试同一任务时按快照目标配置重新隐藏旧分块并置 `processing`。分块文本编辑创建 `stage=embed` 的 `reindex` 任务，只重算该分块向量；提交前校验 `content_hash` 仍匹配且状态仍 `stale`，否则将旧任务置 `cancelled` 跳过；最终失败仅把匹配该指纹的 stale 分块置 `failed`，取消保持 `stale`，均不破坏资料其他分块。Worker 兜底失败复用同一恢复逻辑。

实现语义补充（T11，未改表结构）：URL 导入任务 `source_type='url'`、`document_id` 指向创建事务中生成的网站资料，初始 `stage='parse'`、`progress=0`。Worker 在 `parse/5` 状态调用服务端抓取器，抓取及重定向复验完成后推进 `parse/10`，再进入既有清洗/分块/Embedding/索引链路。每条 URL 任务对应独立资料与任务，无跨 URL 原子批次；一个任务失败不影响同批其他任务。`error_code` 按抓取原因写 `URL_FORBIDDEN`（SSRF/危险协议，不可重试）、`URL_FETCH_FAILED`（非 HTML、登录墙、反爬、HTTP 4xx 或网络/DNS/无效重定向等）、`URL_TOO_LARGE`（超过 10MB，不可重试）或 `URL_TIMEOUT`（超过 15 秒总预算）；`error_message` 仅保存固定安全中文摘要，`cause_code` 结构化日志字段记录内部原因枚举，不保存目标响应正文或堆栈。`size_bytes` 与 `content_hash` 仅在抓取并成功提交索引时回写，失败/取消保持 0/NULL；重试沿用同一 `document_id` 与 `source_ref`。

实现语义补充（T12）：回收站顶层条目由 `knowledge_bases(status='deleted')`、所属知识库 `active` 且 `documents.deleted_at` 非空的资料、`chat_sessions.deleted_at` 非空的会话、（旧长期记忆已移除，不再计入）；知识库 `deleting` 与已删除知识库内的资料不计入。资料软删除时写入同一 `deleted_at` 的 chunks/import_jobs 随资料恢复；恢复后 `index_status='indexed'` 但 `embedding IS NULL` 的分块改为 `stale`，不保留无效索引。会话恢复回到 `active` 并保留 `chat_runs`；会话彻底删除级联 `chat_runs`。旧长期记忆已移除，不再纳入回收站恢复。超过 30 天的顶层条目由 `expireTrashItems` 按用户事务处理：知识库转 `deleting` 并建 `cleanup_jobs`，资料物理删除数据库记录并建 `cleanup_jobs` 清理 OSS，会话物理删除（旧长期记忆已移除）；重复运行不重复计数或创建活动清理任务。

### 5. 模型服务

> 仅首次登录且用户无模型服务记录（含软删除）时，服务端按环境变量预设写入默认服务商/模型/绑定；Key 加密存储，不覆盖已有记录，用户删除后不再初始化。环境变量与初始化规则见 `docs/product/product.md`。

#### model_services

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| provider_key | varchar(40) | NOT NULL | 如 `amd`、`teleai`、`custom` |
| display_name | varchar(80) | NOT NULL | 用户可见名称 |
| base_url | text | NOT NULL | 已废弃（迁移 0030）：端点迁至 `model_service_endpoints`，本列仅作默认对话端点兼容镜像；服务端校验 URL 合法性 |
| api_key_ciphertext | text | NOT NULL | AES-256-GCM 密文，实现格式 `v1.<iv base64url>.<tag base64url>.<ciphertext base64url>`（12 字节随机 IV、16 字节 tag，AAD `ragbase:model_api_key:v1`）；主密钥来自 KMS/`APP_ENCRYPTION_KEY`（base64 32 字节）；任何接口/日志不返回密文或明文 |
| api_key_last4 | varchar(4) | NOT NULL | 仅用于展示掩码（API Key 最后 4 个字符）；列表/详情仅返回该字段，完整值仅显式 reveal 端点返回 |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `disabled` |
| last_test_status | varchar(20) | NOT NULL DEFAULT 'untested' | `untested` / `testing` / `ok` / `failed` |
| last_test_at | timestamptz | NULL | |
| last_test_error | text | NULL | 固定映射后的脱敏中文错误摘要，最多 500 字符；不保存上游响应体、请求头或密钥；成功测试清空，更新 `base_url` 或 `api_key` 时连同 `last_test_status`/`last_test_at` 重置 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |
| request_timeout_seconds / stream_enabled / custom_headers | int / bool / jsonb | 见迁移 0024 | 单次上游请求超时、流式开关与自定义请求头 |

索引：`INDEX(user_id, created_at)`、`UNIQUE(user_id, provider_key, base_url) WHERE deleted_at IS NULL`。

说明：迁移 0030 起 `interface_type` 列不再对外暴露（仅保留为兼容镜像，已加废弃注释）；服务商端点改由 `model_service_endpoints` 表达，旧 `base_url` 列仅作默认对话端点地址的兼容镜像（写入端点时同步回写）。

#### model_service_keys

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | FK users.id NOT NULL | `ON DELETE RESTRICT` |
| service_id | uuid | FK model_services.id NOT NULL | `ON DELETE CASCADE` |
| api_key_ciphertext | text | NOT NULL | AES-256-GCM 密文（与 `model_services.api_key_ciphertext` 同一 envelope 与 AAD）；任何列表/详情/日志/错误不返回，仅显式 reveal 在服务端解密 |
| api_key_last4 | varchar(4) | NOT NULL | 掩码尾号，用于列表/详情展示 |
| label | varchar(64) | NULL, CHECK `model_service_keys_label_length_check` | 可选密钥标签，trim 后 1–64 字符，空串/未填归一为 NULL（迁移 0031） |
| enabled | boolean | NOT NULL DEFAULT true | 启用状态；同一服务商至少保留一把启用密钥，停用/删除最后一把启用密钥返回 400 `MODEL_CONFIG_INVALID` |
| created_at / updated_at | timestamptz | NOT NULL | `updated_at` 由 `trg_model_service_keys_updated_at` 维护 |

索引：`model_service_keys_service_idx (service_id, created_at, id)`。业务约束：每个服务商最多 10 把密钥；同服务商内重复密钥（解密后明文比较）由服务层拒绝并返回 `409 CONFLICT`；标签编辑与密钥改值均原地更新同一行，不新增记录、不改变 `enabled` 状态；`model_services` 的主密钥密文/尾号镜像跟随第一条启用密钥并在值变化时重置连接测试状态。

#### model_service_endpoints

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | FK users.id NOT NULL | `ON DELETE RESTRICT` |
| service_id | uuid | FK model_services.id NOT NULL | `ON DELETE CASCADE` |
| type | varchar(20) | NOT NULL, CHECK | `openai-chat` / `openai-responses` / `anthropic` / `gemini` / `image-gen` / `image-edit`；同一 `service_id` 每类型至多一条 |
| base_url | text | NOT NULL, CHECK 非空白 | 端点根地址（去末尾斜杠，仅 http/https，无用户信息/查询串/片段） |
| is_default_chat | boolean | NOT NULL DEFAULT false, CHECK | 仅对话类端点（`openai-chat` / `openai-responses` / `anthropic` / `gemini`）可设为 true；同一 `service_id` 至多一条默认对话端点 |
| created_at / updated_at | timestamptz | NOT NULL | `updated_at` 由 `trg_model_service_endpoints_updated_at` 维护 |

索引：`UNIQUE(service_id, type)`、`UNIQUE(service_id) WHERE is_default_chat = true`、`INDEX(service_id, created_at, id)`。迁移 0030 将既有非空 `model_services.base_url` 回填为一条 `openai-chat` 默认对话端点（不按旧 `interface_type` 映射）；无端点行的旧数据在服务层读取时回落合成一条 `openai-chat` 默认端点，写入时始终落真实行。

#### models

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| service_id | uuid | FK model_services.id NOT NULL | |
| name | varchar(160) | NOT NULL | 模型 ID，如 `DeepSeek-V4.1-Flash` |
| model_type | varchar(20) | NOT NULL | `chat` / `embedding` / `image` / `rerank` |
| capabilities_json | jsonb | NOT NULL DEFAULT '{}' | 能力标记（如 `streaming`、`thinking`）；P0 不启用 `vision` |
| enabled | boolean | NOT NULL DEFAULT true | |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE INDEX models_service_name_type_unique (service_id, name, model_type) WHERE deleted_at IS NULL`、`INDEX models_user_service_idx (user_id, service_id)`。

#### model_bindings（已删除，迁移 0026）

原账户级默认模型绑定表已随迁移 `0026_remove_model_bindings_and_auto_model` 删除并回填知识库 `embedding_model_id`；旧 `/api/v1/model-bindings`、`fallback_chat` 与 `resolveBoundModel` 已移除，不再存在。

实现语义补充（历史）：`model_services` 活跃记录上限 20、`models` 活跃记录上限 100（超限 `QUOTA_EXCEEDED`）；`model_services` 的 `(provider_key, base_url)` 部分唯一约束与 `models` 的 `(service_id, name, model_type)` 部分唯一约束仅约束未删除记录；迁移 0030 起服务层唯一性按「`provider_key` + 默认对话端点地址」判断（旧列 `base_url` 镜像保持同步）。`api_key_ciphertext` 使用 `encryption.ts` 的 AES-256-GCM envelope；解密或加密失败统一 `ENCRYPTION_FAILED`（500）。`models`/`model_services` 删除均为软删除且不提供恢复；被未删除知识库 `embedding_model_id` 或数据集引用时禁止删除或停用并返回 `MODEL_IN_USE`（409，`details.knowledge_base_ids`）。首次登录预设写入复用已存在 `(user_id, provider_key, base_url)` 服务商。

### 6. 对话与检索

#### chat_sessions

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

#### chat_runs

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
| model_id | uuid | NULL | 实际使用模型（不再切换备用模型）；无命中/未进入模型阶段为 NULL |
| provider_fallback | boolean | NOT NULL DEFAULT false | 兼容字段固定 false（不再切换到备用对话模型） |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `retrieving` / `generating` / `completed` / `failed` / `partial` / `cancelled` |
| citations_json | jsonb | NOT NULL DEFAULT '[]' | 引用快照：kb_id、document_id、chunk_id、document_name、chunk_index、similarity、text、metadata、document_deleted；保存时仅保留回答中实际出现的合法 [编号]，响应展示时按当前资料是否删除动态覆盖 document_deleted |
| memory_refs_json | jsonb | NOT NULL DEFAULT '[]' | 已移除：长期记忆移出个人版，遗留列待迁移清理 |
| error_code | varchar(64) | NULL | 终态失败/部分失败错误码；取消与成功为 NULL |
| latency_ms | integer | NULL | |
| prompt_tokens / completion_tokens / reasoning_tokens | integer | NOT NULL DEFAULT 0 | 本次 run 全部模型 HTTP 尝试（含失败/降级）累计 usage；未返回 usage 的尝试记 0 |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`INDEX(session_id, created_at)`、`INDEX(user_id, created_at DESC)`。P0 会话搜索对当前用户 `chat_sessions.title` 与 `chat_runs.question` 使用 `ILIKE` 包含查询并强制分页上限；后续如加 `pg_trgm` GIN 索引须走迁移与依赖核验。

#### retrieval_logs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | 仅本人检索日志可见；联合检索不跨用户 |
| session_id | uuid | NULL | 会话问答 run 调用检索时写入；独立知识库检索接口为空 |
| run_id | uuid | NULL | 会话问答 run 调用检索时写入；独立知识库检索接口为空 |
| query | text | NOT NULL | 用户原始检索问题（多轮改写后仍记原句），去除首尾空白后最多 4000 字符 |
| rewritten_query | text | NULL | 多轮改写生效时实际用于检索的改写句（`btrim` 后 1–500 字符）；未改写为 NULL |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | 实际生效的本人 active 知识库 ID（排序去重）；多库入参中他人/已删除 KB 被排除且不记录 |
| search_mode | varchar(20) | NOT NULL | 实际执行模式 `keyword` / `vector` / `hybrid`；hybrid 降级时记录 `keyword` |
| top_k | integer | NOT NULL | 实际生效 TopK（1–20，缺省取配置默认 5） |
| threshold | numeric(5,4) | NULL | 实际生效阈值（四位小数）：重排生效时为重排分阈值，否则为融合阈值（默认 0.3500） |
| hit_count | integer | NOT NULL | 命中引用数；无命中为 0 |
| min_score / max_score | numeric(8,6) | NULL | 命中引用的最低/最高最终分数；无命中为 NULL |
| latency_ms | integer | NOT NULL | 检索耗时（毫秒，含 Embedding 调用与评分排序） |
| rerank_enabled | boolean | NOT NULL DEFAULT false | 本次重排是否实际生效；未开启或超时/失败回落融合分时为 false（`RAG_RERANK_ENABLED=true` 才可能为 true） |
| sources_json | jsonb | NOT NULL DEFAULT '[]' | 引用摘要数组（kb_id/document_id/chunk_id/document_name/chunk_index/similarity/metadata/document_deleted），不含 `text` 正文快照或查询向量 |
| created_at | timestamptz | NOT NULL | 检索日志排序键（配合 id 倒序稳定分页） |

索引：`INDEX(user_id, created_at DESC)`、`INDEX(user_id, hit_count)`。

检索范围与写入约定（T13）：只读取当前用户、`status='active'` 且未删除的知识库，未删除、`status='indexed'` 且 `is_disabled=false` 的资料，以及未删除、`enabled=true` 且 `index_status='indexed'` 的分块；关键词与向量候选均应用同一过滤谓词。每次成功检索（含 `no_hit`）写入一条日志，认证/校验/归属/Embedding 失败不写日志；`sources_json` 中最终 `similarity` 与 API 引用值一致（6 位小数）。

#### usage_events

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

会话问答实现语义补充：创建 run 在会话行锁事务中检查同一会话无其他进行中 run（`pending`/`retrieving`/`generating`），会话存在进行中 run 时禁止删除；会话细节按创建时间升序返回 runs。`Idempotency-Key` 以 `resource_type='chat_run'` 保存首次创建 run 的 `{run_id}`（`response_status=200`，TTL 24 小时），同键同 hash 重放原 run 的 SSE（不重复调用模型），同键异 hash 返回冲突，原 run 仍进行中返回 409。回复生成/取消/失败/部分失败均在同一行更新终态与 usage 累计值；每次模型 HTTP 尝试单独写 `usage_events`（`operation='chat'`、`status='success'/'failed'`、`estimated_cost` 由集中价格表计算，未核验单价记 0，不伪造费用）。用量摘要 `GET /api/v1/usage/summary` 按当前用户与 `24h`/`7d`/`30d` 滚动窗口聚合 `usage_events`（默认 `7d`）：`requests` 含成功和失败，tokens 与 `estimated_cost` 求和（成本保留 6 位小数），`avg_latency_ms` 仅平均非空值（无记录 0，保留 2 位），`error_rate=failed/requests`（无请求 0，保留 4 位）；`breakdown` 按 `operation + model_name` 聚合调用次数、输入/输出 Token 与最近调用时间（仅当前用户、同一窗口，按最近调用时间倒序），不返回逐条事件、请求正文、密钥或他人数据。

### 7. 反馈、回收站与备份（长期记忆已移除）

#### memories（已移除：长期记忆移出个人版，遗留表待清理）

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

#### memory_settings（已移除：长期记忆移出个人版，遗留表待清理）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| user_id | uuid | PK | |
| enabled | boolean | NOT NULL DEFAULT true | 总开关 |
| updated_at | timestamptz | NOT NULL | |

API 语义：登录初始化缺失时默认 `enabled=true`；`GET/PATCH /api/v1/memory-settings` 仅读写本人行，关闭后提示词不注入任何长期记忆，但保留记忆记录；`PATCH` 要求显式同源 Origin 且严格校验未知字段。

#### user_settings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| user_id | uuid | PK | |
| theme | varchar(10) | NOT NULL DEFAULT 'light' | `light` / `dark` / `system` |
| font_size | smallint | NOT NULL DEFAULT 14 | 12–20 |
| send_mode | varchar(10) | NOT NULL DEFAULT 'enter' | `enter` / `ctrl_enter` |
| accent | varchar(20) | NOT NULL DEFAULT 'blue' | `indigo` / `blue` / `teal` / `violet` / `rose` |
| reduce_motion | boolean | NOT NULL DEFAULT false | 减少动效 |
| language | varchar(10) | NOT NULL DEFAULT 'zh-CN' | `zh-CN` / `zh-TW` / `en-US` |
| timezone | varchar(64) | NOT NULL DEFAULT 'Asia/Shanghai' | IANA 时区，非空 |
| updated_at | timestamptz | NOT NULL | |

API 语义：`GET/PATCH /api/v1/settings/general` 仅读写本人行，缺失时自动补齐默认值；`PATCH` 为严格部分更新（至少一字段、未知字段整体 400）并在单事务内原子保存；`accent` 仅允许 `indigo/blue/teal/violet/rose`；`theme` 追加 `system`，`language`/`timezone` 由迁移 `0025_settings_preferences_fields` 新增。

#### user_retrieval_settings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| user_id | uuid | PK | ON DELETE RESTRICT 引用 users(id) |
| search_mode | varchar(20) | NOT NULL DEFAULT 'mixed' | `local` / `embedding` / `mixed` |
| embedding_weight | double precision | NOT NULL DEFAULT 0.65 | 0.1–0.9 |
| using_rerank | boolean | NOT NULL DEFAULT false | 是否启用重排 |
| rerank_model_id | uuid | NULL | 引用 models(id)，可空；仅可引用已启用 rerank 模型 |
| rerank_weight | double precision | NOT NULL DEFAULT 1 | 0.1–1 |
| rerank_candidate_num | integer | NOT NULL DEFAULT 20 | 10–100 |
| similarity | double precision | NOT NULL DEFAULT 0.35 | 0–1 |
| limit_tokens | integer | NOT NULL DEFAULT 5000 | 100–20000，最大 token 引用上限（API 字段名 `limit`） |
| using_extension_query | boolean | NOT NULL DEFAULT true | 是否启用问题优化 |
| extension_model_id | uuid | NULL | 引用 models(id)，可空；仅可引用已启用 chat 模型 |
| extension_bg | text | NOT NULL DEFAULT '' | ≤2000 字符 |
| updated_at | timestamptz | NOT NULL DEFAULT now() | |

API 语义：`GET/PATCH /api/v1/settings/retrieval` 仅读写当前用户行；无行时 GET 返回 `config.rag` 回落默认值（不自动建行），PATCH 首次保存时整行写入默认值与补丁并在同一事务原子提交。锁定原型设置中心无检索页，本表仅由后端 API 与检索读取链路使用，不新增前端页面/导航。被 `rerank_model_id`/`extension_model_id` 引用的模型停用或删除返回 409 `MODEL_IN_USE`。账号注销时删除本表行。

#### feedbacks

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

#### backup_jobs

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

#### cleanup_jobs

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

实现语义补充（T12）：清理任务在 `documents`/`knowledge_bases` 彻底删除请求事务提交前写入；知识库置 `deleting` 后不再出现在回收站也不可恢复。Worker 对资料任务异步删除 `payload_json.oss_key` 对应私有对象；对知识库任务逐项删除所属全部资料的私有对象后，再在单事务内锁知识库、删除 `import_jobs`、`chunks`、`documents`、`collections`、`knowledge_bases` 并在同一事务将任务置 `succeeded`。存储失败时保留知识库 `deleting` 与对象，任务在 500ms/1500ms 退避下最多尝试 3 次；耗尽后状态为 `failed`、`retry_count=2`、`error_code=CLEANUP_FAILED`，由 `npm run trash:cleanup` 的定时清理重置为 `queued` 进入下一轮有界重试。资料/会话的数据库记录与分块/向量在 API 事务内立即物理删除（旧长期记忆已移除），只有 OSS 删除异步执行。

#### idempotency_keys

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

#### audit_logs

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

### 8. 迁移与演进规则

- 所有结构变更通过版本化迁移文件完成，禁止手工修改线上库；每次迁移必须可回滚或提供数据修复脚本。
- 新增字段先可空或带默认值，再分阶段回填；删除字段先停止写入并保留至少一个发布周期。
- 枚举新增值要兼容旧数据读取；不使用数据库原生 ENUM 时用 `varchar + CHECK` 或应用层 Zod 枚举。
- 向量维度变更必须新建列/表并重建索引，不能直接改已有 vector 维度。
- 原型 localStorage/IndexedDB 中旧数据迁移到服务端只作为可选导入工具，不能直接信任客户端传入的用户 ID 或密钥。

### 9. 已落地迁移对象清单（2026-12-22 基线）

> 历史快照：以下对象清单为 2026-12-29 实测基线；迁移 `0026` 已删除 `model_bindings`（模型绑定/备用相关条目属已删除历史），长期记忆相关条目属已移除功能遗留；后续迁移以迁移文件为准。

#### 9.1 迁移链

迁移链（`0000`～`0024`，共 25 个，含各迁移目的、锁风险与前滚/回滚说明）与运行器行为见本文件卷二 §9.1；本节只列对象清单（索引、CHECK、外键、触发器），不重复迁移叙述。

#### 9.2 显式索引（59 个，2026-12-29 实测）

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
| `chunks` | `chunks_auto_index_source_idx`（partial）、`chunks_document_chunk_unique`（partial）、`chunks_kb_enabled_idx`、`chunks_user_kb_idx`、`chunks_embedding_hnsw_idx`（HNSW `halfvec_cosine_ops`）、`chunks_text_fts_idx`（GIN `to_tsvector('simple', text)`） |
| `cleanup_jobs` | `cleanup_jobs_user_status_idx`、`cleanup_jobs_status_updated_idx`、`cleanup_jobs_active_resource_unique`（partial: `(resource_type, resource_id) WHERE status IN ('queued','running','failed')`） |
| `import_jobs` | `import_jobs_user_kb_created_idx`、`import_jobs_user_status_idx` |
| `index_versions`（表结构暂留；应用接口与读写引用已移除，B24D/T82） | `index_versions_document_version_unique`、`index_versions_user_document_idx` |
| `model_services` | `model_services_user_created_idx`、`model_services_user_provider_url_unique`（partial） |
| `model_service_endpoints` | `model_service_endpoints_service_type_unique`、`model_service_endpoints_default_chat_unique`（partial: `WHERE is_default_chat = true`）、`model_service_endpoints_service_created_idx` |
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

#### 9.3 命名 CHECK 约束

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
| `model_service_endpoints` | `model_service_endpoints_type_check`（六种端点类型）、`model_service_endpoints_base_url_not_blank_check`、`model_service_endpoints_default_chat_type_check`（`is_default_chat = false` 或对话类端点） |
| `models` | `models_model_type_check`（`chat`/`embedding`/`image`/`rerank`）、`models_name_not_blank_check` |
| `model_bindings` | `model_bindings_binding_key_check`（`chat`/`embedding`/`fallback_chat`） |
| `chat_sessions` | `chat_sessions_status_check`、`chat_sessions_title_not_blank_check` |
| `chat_runs` | `chat_runs_answer_type_check`、`chat_runs_status_check`、`chat_runs_attachment_limit_check`（`cardinality(attachment_document_ids) <= 5`）、`chat_runs_latency_ms_check`、`chat_runs_prompt_tokens_check`、`chat_runs_completion_tokens_check`、`chat_runs_reasoning_tokens_check` |
| `retrieval_logs` | `retrieval_logs_search_mode_check`、`retrieval_logs_top_k_check`（1–20）、`retrieval_logs_threshold_check`（NULL 或 0–1）、`retrieval_logs_hit_count_check`（≥0）、`retrieval_logs_score_range_check`、`retrieval_logs_latency_ms_check`、`retrieval_logs_rewritten_query_check`（NULL 或 `btrim(rewritten_query)` 长度 1–500） |
| `usage_events` | `usage_events_operation_check`、`usage_events_status_check`、`usage_events_prompt_tokens_check`、`usage_events_completion_tokens_check`、`usage_events_reasoning_tokens_check`、`usage_events_estimated_cost_check`、`usage_events_latency_ms_check` |
| `memories` | `memories_content_length_check`（`btrim(content)` 1–500） |
| `user_settings` | `user_settings_theme_check`、`user_settings_font_size_check`（12–20）、`user_settings_send_mode_check`、`user_settings_accent_check` |
| `user_retrieval_settings` | `user_retrieval_settings_search_mode_check`、`user_retrieval_settings_embedding_weight_check`（0.1–0.9）、`user_retrieval_settings_rerank_weight_check`（0.1–1）、`user_retrieval_settings_rerank_candidate_num_check`（10–100）、`user_retrieval_settings_similarity_check`（0–1）、`user_retrieval_settings_limit_tokens_check`（100–20000）、`user_retrieval_settings_extension_bg_length_check`（≤2000） |
| `feedbacks` | `feedbacks_rating_check`、`feedbacks_status_check` |
| `backup_jobs` | `backup_jobs_kind_check`、`backup_jobs_encryption_check`、`backup_jobs_status_check`、`backup_jobs_file_size_bytes_check` |
| `idempotency_keys` | `idempotency_keys_resource_type_check`、`idempotency_keys_response_status_check`（NULL 或 100–599）、`idempotency_keys_endpoint_not_blank_check`、`idempotency_keys_key_not_blank_check` |
| `cleanup_jobs` | `cleanup_jobs_resource_type_check`（`knowledge_base`/`document`）、`cleanup_jobs_status_check`（`queued`/`running`/`succeeded`/`failed`）、`cleanup_jobs_retry_count_check`（0–2） |

#### 9.4 外键与删除行为

- `user_id` 外键：除 `users`、`accounts`、`sessions`、`verifications`、`site_config`、`audit_logs` 外，所有业务表均以 `ON DELETE RESTRICT` 引用 `users(id)`（包括 `memory_settings`、`user_settings` 的 `user_id` 主键、`account_deletion_codes.user_id` 与 `cleanup_jobs.user_id`）；`accounts.user_id` 与 `sessions.user_id` 为 `ON DELETE CASCADE`（认证库会话/账号记录随用户行清理）；`site_config.updated_by` 为 `ON DELETE SET NULL`。账号注销走应用层匿名化/软删除与后台清理，不依赖级联物理删除用户行。
- 资源层级：`collections.kb_id`、`documents.kb_id`、`collections.parent_id`、`chunks.document_id`、`chat_runs.session_id`、`models.service_id`、`model_service_endpoints.service_id` 为 `ON DELETE CASCADE`；`model_service_endpoints.user_id` 为 `ON DELETE RESTRICT`；`documents.collection_id`、`import_jobs.document_id`、`knowledge_bases.embedding_model_id`、`site_config.updated_by` 为 `ON DELETE SET NULL`；`model_bindings.model_id` 为 `ON DELETE RESTRICT`。
- 历史/审计快照列不设外键：`chat_runs.model_id`、`retrieval_logs.session_id`、`retrieval_logs.run_id`、`memories.source_run_id`、`feedbacks.run_id`、`audit_logs.actor_user_id`、`audit_logs.target_user_id` 保持可空 UUID 快照，避免源记录物理删除后丢失历史证据。

#### 9.5 `updated_at` 触发器

- 函数：`set_updated_at()`（`NEW.updated_at := now(); RETURN NEW;`）。
- 触发器（21 个）：`trg_users_updated_at`、`trg_site_config_updated_at`、`trg_knowledge_bases_updated_at`、`trg_collections_updated_at`、`trg_documents_updated_at`、`trg_chunks_updated_at`、`trg_import_jobs_updated_at`、`trg_cleanup_jobs_updated_at`、`trg_model_services_updated_at`、`trg_model_service_endpoints_updated_at`、`trg_models_updated_at`、`trg_model_bindings_updated_at`、`trg_chat_sessions_updated_at`、`trg_chat_runs_updated_at`、`trg_memories_updated_at`、`trg_memory_settings_updated_at`、`trg_user_settings_updated_at`、`trg_feedbacks_updated_at`、`trg_accounts_updated_at`、`trg_sessions_updated_at`、`trg_verifications_updated_at`。
- 无 `updated_at` 列的表（`retrieval_logs`、`usage_events`、`backup_jobs`、`idempotency_keys`、`audit_logs`）不建该触发器。
<!-- source: docs/data/data.md -->
## 2. 数据库变更与数据访问（原 database_change_standards.md）


- 状态：生效
- 更新日期：2026-12-22
- 数据基线：`docs/data/data.md`（字段与索引）、`docs/product/product.md`（状态与计数）
- 关联文档：`docs/platform/architecture.md`、`docs/engineering/engineering.md`

### 1. 原则

1. PostgreSQL 19.0 + pgvector 1.0.0 是业务数据与向量的唯一持久化来源；业务状态不得以浏览器存储或 Redis 临时值代替。
2. 所有结构变更使用版本化迁移，禁止手工修改线上库结构、约束、索引或迁移历史表。
3. 生产迁移必须可前滚修复；破坏性变更采用 expand → migrate/backfill → contract 分阶段，禁止同一发布内直接删列/改语义。
4. 数据访问必须租户隔离、参数化、可审计；用户删除与注销必须可清理、可验证、可恢复（除明确不可恢复操作）。
5. 迁移脚本、数据字典、业务规则、测试和备份/回滚方案必须同步更新。

### 2. 迁移文件与执行

- 迁移由 Drizzle 生成并保存在 `src/lib/db/migrations/`（Drizzle 配置 `drizzle.config.ts`）；文件名使用 `NNNN_lower_snake_description.sql`，序号连续、单一逻辑变更。
- **已应用迁移不可修改或删除**；修正只能新增前向迁移，禁止修补历史文件来改变已部署环境。
- 每个迁移必须包含：目的、影响表/索引/约束、锁表风险、回滚或前滚方案、验证查询、数据字典更新。
- `npm run db:migrate` 必须可重复执行（幂等检查或迁移表保护），在全新 PostgreSQL 19.0 + pgvector 1.0.0 环境与已有数据副本上分别验证。
- 生产迁移前备份；长耗时回填拆成独立后台脚本/任务，分批提交、可暂停、可重入、记录进度，不阻塞业务表长时间锁。
- 索引创建评估锁表时间；需要 `CONCURRENTLY` 的索引必须作为非事务迁移单独执行并验证失败残留，禁止把 `CREATE INDEX CONCURRENTLY` 放进事务迁移中导致失败。
- 迁移失败不得把应用版本标记为已发布；保留失败日志和数据库状态，优先前滚修复，必要时按恢复手册回滚备份。

### 3. 兼容演进（Expand / Contract）

1. **Expand**：新增可空字段或带默认值字段、新表、新索引，不改变旧读写路径。
2. **Migrate**：应用双读/双写或后台回填；回填脚本可重入并验证行数/抽样一致性；为回填设置批大小与限速。
3. **Switch**：新代码开始使用新结构；旧结构保持可读，涉及双写时确保事务一致。
4. **Contract**：至少观察一个发布周期且确认无旧代码/旧数据依赖后，再删除旧字段/索引；删除前列出回滚方案。

禁止：

- 直接修改已有向量维度、字段类型或枚举语义而不提供迁移路径。
- 在同一发布中新增约束并立即清理“不符合约束”的线上数据；必须先回填/修正数据。
- 用数据库原生 ENUM 造成难以演进；统一使用 `varchar + CHECK` 或应用层 Zod 枚举（以数据字典为准）。

### 4. 表、约束与索引

- 表名/字段名使用 `snake_case`；主键 UUID；时间字段用 `timestamptz`；JSON 扩展字段使用 `jsonb` 并明确结构约束。
- 用户资源表必须含 `user_id` 且 `NOT NULL`；查询、更新、删除和唯一约束均按用户隔离，例如同名知识库唯一约束包含 `user_id`。
- 外键行为明确（restrict/cascade/set null）；软删除资源仍需保证子资源不可被越权访问；彻底删除时按关联顺序清理。
- 列表与检索常用路径建立复合索引（通常以 `user_id` 开头）；分页避免深偏移无界查询；索引命名遵循数据库命名约定并写入数据字典。
- 枚举字段使用 `CHECK` 或应用层约束并保持前后端共享；状态转换不能只靠数据库默认值。
- `chunks.embedding` 固定为 `halfvec(2048)`（Embedding 请求显式 `dimensions=2048`），HNSW 索引使用 `halfvec_cosine_ops`；禁止对 4096 维向量建 HNSW（`halfvec` 上限 4000 维）。分块编辑后 `index_status=stale`，重建完成前关键词与向量检索均排除。
- 更换 Embedding 模型或维度时，必须新建列/表、双写或重建索引并完成重嵌入与质量评测，禁止原地修改维度或混用不同模型向量。

### 5. 查询与事务

1. 业务代码通过 Drizzle 参数化查询；禁止字符串拼接 SQL、用用户输入拼接表名/排序字段。
2. 所有用户资源查询带 `user_id = currentUser.id`；跨用户访问统一 404/403；管理员排障访问需授权和审计。
3. 多表写入（如创建资料 + 导入任务 + 配额计数）必须在事务中；事务内不执行长耗时外部网络调用。
4. 数据库与队列协作：先提交业务记录，再入队；入队失败时记录可恢复状态并由重试/扫描任务补投，禁止先返回成功造成丢任务。
5. 更新配额、计数、状态时使用条件更新/行锁/唯一约束防止并发超卖；冲突返回明确业务错误而非静默覆盖。
6. 列表使用分页（默认 20、最大 100）；避免 N+1，必要时批量查询与映射；只查需要字段。
7. 软删除与回收站 30 天清理为异步任务，清理必须幂等、可重试、记录失败；彻底删除前确认关联 OSS key、分块、向量与引用快照处理策略。
8. 账号注销按立即生效执行：撤销会话、置 `deleted`、匿名化邮箱并释放原邮箱、软删除/匿名化个人数据，异步清理 OSS/分块/向量；邮箱匿名化值使用 `deleted+<user_id>@invalid.local` 约定。

### 6. 数据类型与安全

- 密钥字段只存 AES-256-GCM 密文与必要元数据（如密钥版本/尾号），禁止明文；主密钥不入库。
- 验证码只存哈希，禁止存明文；会话 Cookie 不落业务表明文。
- 备份文件不包含 API Key、SMTP 配置、会话；加密备份使用 PBKDF2-SHA256 ≥600,000 次 + AES-256-GCM，密码至少 8 位。
- 审计日志 `metadata_json` 不保存密钥、验证码、Cookie、完整资料正文或用户完整问答。
- 日志/检索/用量记录按保留期限清理（用量与检索默认 90 天，审计至少 180 天，验证码元数据 30 天），清理任务需有测试。
- 禁止把生产数据库凭据写入迁移、seed、fixture 或任务队列；测试库独立。

### 7. 备份、恢复与验证

- 备份策略遵循 `docs/platform/architecture.md`：PostgreSQL 每日全量 + WAL/增量、保留 30 天、每季度恢复演练；OSS 开启版本控制或复制。
- 迁移与备份版本必须匹配；恢复后验证表、索引（含 HNSW）、迁移记录和应用健康检查。
- 生产迁移前测试：全新库迁移 + 含数据副本迁移 + 应用读写 + 失败恢复演练；记录命令与结果。
- 回滚不能直接逆向删除已写入数据；优先回滚应用代码并保留兼容结构，数据损坏时按备份恢复并评估数据丢失范围。

### 8. 迁移评审与检查清单

- [ ] 数据字典、业务规则、OpenAPI（如字段变化）和测试已同步。
- [ ] 迁移在全新库与有数据副本上通过，且可重复执行/可前滚修复。
- [ ] 已评估锁表、索引构建、回填耗时与并发影响；长任务拆分并限速。
- [ ] 新字段可空/有默认值，旧代码兼容；破坏性变更分阶段。
- [ ] 所有查询带用户隔离条件，索引支持主要查询路径。
- [ ] 向量维度与索引类型正确（`halfvec(2048)` + `halfvec_cosine_ops`），未原地修改维度。
- [ ] 事务、幂等、唯一约束与队列入队失败恢复路径已验证。
- [ ] 备份与恢复步骤、回滚方案、验证查询已记录。
- [ ] 未包含密钥、验证码明文、真实用户隐私或生产连接串。

### 9. 当前数据库基线与运维说明（2026-12-22）

#### 9.1 迁移链与运行器

- 配置与代码：`drizzle.config.ts`、`src/lib/db/schema/`（Drizzle schema 模块）、`src/lib/db/migrate.ts`（迁移运行器）、`scripts/db_migrate.ts`（CLI 入口）。
- 迁移链：
  1. `0000_enable_pgvector.sql`：启用 `vector` 扩展；若数据库角色无建扩展权限，由数据库 owner 预先执行 `CREATE EXTENSION vector`。
  2. `0001_init_schema.sql`：21 张 P0 业务表、外键、命名 CHECK、39 个显式索引（含 `chunks_embedding_hnsw_idx` 的 `hnsw (embedding halfvec_cosine_ops)` 与 `chunks_text_fts_idx` 的 GIN 全文表达式索引）。认证库表（`sessions`、emailOTP 存储与注销验证码存储）由后续认证迁移落地，不在此基线内臆造。
  3. `0002_add_updated_at_triggers.sql`：`set_updated_at()` 与 16 个表级 `BEFORE UPDATE` 触发器。
  4. `0003_auth_tables.sql`：Better Auth 表 `accounts`、`sessions`、`verifications` 与应用侧注销验证码表 `account_deletion_codes`；`users` 增加 `email_verified`（默认 false）与 `image`（可空）列；10 个显式索引、外键与命名 CHECK；头部注明非生产回滚需备份后删表/删列、生产优先前滚或恢复备份。
  5. `0004_auth_updated_at_triggers.sql`：为 `accounts`、`sessions`、`verifications` 增加 3 个 `BEFORE UPDATE` 触发器（复用 `set_updated_at()`）。
  6. `0005_fix_collections_parent_name_unique.sql`：将 `collections_kb_parent_name_unique` 重建为 `(kb_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL AND deleted_at IS NULL`，修复同知识库不同父目录无法同名的问题；实施前确认现有 active 非根文件夹在同父目录内无重复，锁表窗口为 DROP/CREATE INDEX 的短时排他锁。
  7. `0006_add_idempotency_response_json.sql`：为 `idempotency_keys` 增加可空 `response_json jsonb`，保存异步创建接口首次成功响应快照（如批量上传的 `jobs`/`skipped`）；元数据级加列，无既有行重写，旧代码忽略新列可兼容回滚。
  8. `0007_add_import_jobs_reindex_snapshot.sql`：为 `import_jobs` 增加可空 `reindex_snapshot_json jsonb`，由 T10 文档/分块重建保存重建前资料与分块状态、目标参数用于失败/取消原子恢复；仅新增可空列、默认无回填，属元数据级加列，旧代码忽略新列可兼容前滚/回滚。
  9. `0008_create_cleanup_jobs.sql`：新增 `cleanup_jobs` 表（13 列、1 个外键、3 个显式索引含活动任务部分唯一索引、3 个 CHECK 约束）与 `trg_cleanup_jobs_updated_at` 触发器，供 T12 回收站彻底删除持久化异步 OSS/数据库清理任务与失败重试状态；仅新建空表与索引，属 Expand 变更，不锁定既有业务表，旧代码忽略新表可兼容前滚/回滚（生产回滚优先保留空表，必要时备份后 `DROP TABLE cleanup_jobs CASCADE`）。
  10. `0009`～`0020`：任务队列/用量计量/模型与绑定/会话模型与运行来源/图片模型等增量演进，逐条目的、锁风险与回滚说明见各迁移文件头部注释，本节不重复抄录。
  11. `0021_drop_kb_avatar.sql`：删除 `knowledge_bases.avatar`（无任何读取方，前端库图标为固定组件而非字段）。`DROP COLUMN IF EXISTS` 幂等；回滚需重建可空列（历史值不恢复，备份包中的 `avatar` 字段已改为可选并忽略）。
  12. `0022_rerank_and_rewrite.sql`：`retrieval_logs` 去掉仅允许 `rerank_enabled=false` 的占位 CHECK 并新增 `rewritten_query`（1–500 字符或 NULL）。
  13. `0023_index_enrichment_versions_confidence.sql`：`chat_runs` 新增 `confidence_json`（回答置信度快照，可空）；新增 `index_versions` 表（文档级索引版本快照：`version_no` 文档内唯一、`restored_from_version`、`chunk_count`、`parse_config_json`、`chunks_json`，含 `chunk_index/text/token_count/tags/metadata_json/enabled/content_hash/embedding_text/index_status`）及 `(user_id, document_id, version_no DESC)` 索引；新增部分索引 `chunks_auto_index_source_idx` 加速索引增强行按 `auto_index_source_chunk` 回链。`chunks_json` 保存 `embedding::text`（halfvec 字面量），回滚时以 `::halfvec(2048)` 参数化回写，保证检索分数可复现。
  14. `0024_model_service_cherry_fields.sql`：模型服务回流字段——`model_services` 增 `interface_type`（CHECK openai/anthropic/custom）、`request_timeout_seconds`、`stream_enabled`、`custom_headers`；`models` 增 `model_group`、`display_name`、`model_kinds`、`context_window`、`max_output_tokens`；新增 `model_service_keys` 表（多 API 密钥，含 `trg_model_service_keys_updated_at` 触发器与 `model_service_keys_service_idx` 索引）并回填旧单密钥。
  15. `0028_user_retrieval_settings.sql`：新增 `user_retrieval_settings` 表（11 项应用级检索字段 + `updated_at`，`user_id` 主键、两个可空模型外键 `ON DELETE SET NULL` 与 7 个 CHECK 约束），缺省无行时由服务层回落 `config.rag`；属新建空表 Expand 变更，回滚优先保留空表或应用代码忽略，必要时备份后 `DROP TABLE user_retrieval_settings`。
  16. `0030_model_service_endpoints.sql`：新增 `model_service_endpoints` 表（多端点：`service_id`、`type`、`base_url`、`is_default_chat`，含 3 个 CHECK、3 个显式索引与 `trg_model_service_endpoints_updated_at` 触发器），将既有非空 `model_services.base_url` 回填为 `openai-chat` 默认对话端点；旧 `base_url`/`interface_type` 列暂保留作兼容镜像并加废弃注释（Expand 变更，不锁旧表已有行；回滚优先回退应用代码并保留新表）。
  17. `0031_model_service_key_label.sql`：`model_service_keys` 新增可空 `label varchar(64)` 与命名 CHECK `model_service_keys_label_length_check`（`label IS NULL OR char_length(btrim(label)) BETWEEN 1 AND 64`），不回填既有行、不改索引/触发器；属元数据级 Expand 变更，回滚优先回退应用并保留可空列（一次性环境备份后可删列与约束）。
- `npm run db:migrate` 读取 `config/.env.local`（非生产环境，或 `CONFIG_ENV_FILE` 指定文件）中的校验后配置；连接后校验 PostgreSQL 主版本必须为 19，获取会话级 advisory lock `842736251` 防止并发迁移竞争，调用 Drizzle 迁移器记录到 `drizzle.__drizzle_migrations`，最后校验 `vector` 扩展版本为 `1.0.0`。重复执行由迁移表保护，不重复建对象。
- 每个迁移文件头部均写有目的、影响对象、锁风险、回滚/前滚说明、验证查询与数据字典更新说明；已提交或已应用迁移不可修改/删除，只能追加前向迁移（即使是注释变更也会改变迁移哈希，禁止对已发布文件做“只改注释”的修改）。

#### 9.2 验证、回滚与前滚

- 全新环境验证：准备 PostgreSQL 19 空库并安装 pgvector 1.0.0，执行 `npm run db:migrate`，应输出 `32/32 applied`（30 张表、94 个 `pg_indexes`（含主键）、21 个 `updated_at` 触发器）；再次执行仍输出 `32/32 applied` 且对象数量不变。
- 独立集成测试：`TEST_DATABASE_URL` 必须指向数据库名包含 `test` 的专用测试库；`npm run test:integration` 会清理专用库后验证迁移、表/索引/触发器目录（含 T03 认证表与注销验证码表）、约束/部分唯一索引、`updated_at` 触发器、2048 维 `halfvec` 读写与 HNSW/GIN 查询计划、重复迁移幂等；认证集成测试另在同一测试库验证真实迁移、Redis 限流与本地 SMTP sink 的完整验证码登录链路。测试前需由管理员在测试库预先 `CREATE EXTENSION vector`。
- 前滚（首选）：对已运行环境的修正，使用新序号迁移文件，先备份，再执行 `npm run db:migrate`；结构加列/加索引优先可空/带默认值/非阻塞方式，长回填拆后台任务。
- 回滚：禁止直接删除已写入业务数据来逆向迁移；优先回滚应用代码并保留兼容结构，或恢复迁移前备份并评估数据丢失范围。仅在一次性开发/测试环境可按 `docs/data/data.md` 第 9 节清理 public 对象与 `drizzle` schema 后重跑完整迁移链。
- 生产迁移前必须演练：备份恢复验证、含数据副本验证、应用读写冒烟、失败日志与回退步骤记录；`0001_init_schema.sql` 中的 `CREATE INDEX` 为非并发构建，禁止直接对已有大数据量的生产库执行基线迁移。
