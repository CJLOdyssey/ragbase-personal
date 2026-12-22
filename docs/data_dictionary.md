# 数据字典与字段约束

数据库：PostgreSQL 19.0 + pgvector 1.0.0（版本核验日期 2026-12-22）。ORM：Drizzle。所有表主键默认 `uuid`（`gen_random_uuid()`），时间默认 `timestamptz`。字段名使用 `snake_case`，接口 JSON 也保持 `snake_case`。

## 1. 通用约束

- `id`：`uuid PRIMARY KEY DEFAULT gen_random_uuid()`。
- `created_at` / `updated_at`：`timestamptz NOT NULL DEFAULT now()`；`updated_at` 由数据库触发器或 ORM 更新。
- `deleted_at`：`timestamptz NULL`；未删除为 `NULL`。
- 金额/成本使用 `numeric(12,6)`，币种 `currency` 默认 `CNY`。
- 向量维度以 Embedding 模型实际输出为准。AMD `Qwen3-Embedding-8B` 实测输出 **4096 维**，P0 固定使用 **`halfvec(4096)`**；切换其他维度模型必须新建列/表并重建索引，禁止运行时随意改维度。pgvector 的 `vector` 类型 HNSW/IVFFlat 索引最多支持 2000 维，`halfvec` 最多支持 4000 维，因此 4096 维不能直接对 `vector(4096)` 建 HNSW 索引；P0 使用 `halfvec(4096)` + `halfvec_cosine_ops` HNSW，锁定 pgvector 1.0.0（支持 PostgreSQL 15+，要求 ≥ 0.7 能力基线），并在评测中验证半精度召回率。
- 除 `users`、`sessions`、`email_verification_codes`、`site_config`、`audit_logs` 等账号、全局配置和审计表外，用户拥有的业务表含 `user_id uuid NOT NULL REFERENCES users(id)` 并建立 `(user_id, ...)` 复合索引。

## 2. 账号与会话

### users

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 用户 ID |
| email | varchar(320) | NOT NULL | 邮箱，统一转小写；唯一性由表达式索引保证；注销时改写为不可投递的 `deleted+<user_id>@invalid.local` 以释放原邮箱 |
| display_name | varchar(80) | NULL | 显示名，默认邮箱前缀；注销时清空 |
| role | varchar(20) | NOT NULL DEFAULT 'user' | `user` / `admin` |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `suspended` / `deleted` |
| email_verified_at | timestamptz | NULL | 完成验证码登录的时间 |
| last_active_at | timestamptz | NULL | 最近活跃时间 |
| deleted_at | timestamptz | NULL | 注销软删除时间 |

索引：`UNIQUE INDEX users_email_lower_unique ON users (lower(email))`、`INDEX(status)`。

### email_verification_codes（逻辑契约；物理表以 Better Auth emailOTP 迁移为准）

> 认证实现固定为 Better Auth 1.7.31 + emailOTP 插件；插件负责验证码生成、哈希、过期与尝试次数（`allowedAttempts=5`、`expiresIn=600`）。若插件表缺少 `purpose=delete_account` 或 `ip_hash` 字段，只新增应用侧审计表 `email_otp_audit` 记录限流与用途，不复制或改写插件校验状态。落地时以实际迁移结果回写本节。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| email | varchar(320) | NOT NULL | 接收邮箱 |
| code_hash | varchar(128) | NOT NULL | 由认证库/插件存储的哈希，不存明文 |
| purpose | varchar(20) | NOT NULL | `login` / `delete_account` |
| expires_at | timestamptz | NOT NULL | 默认 10 分钟后 |
| attempts | smallint | NOT NULL DEFAULT 0 | 尝试次数 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `used` / `expired` / `revoked` |
| ip_hash | varchar(64) | NULL | 请求 IP 哈希，用于限流审计 |
| created_at | timestamptz | NOT NULL | |

索引：`(email, purpose, created_at DESC)`、`(status, expires_at)`。

### sessions（由 Better Auth 会话管理；逻辑字段）

> 物理表由 Better Auth 迁移生成；下表为逻辑字段映射。若需记录 `ip_hash`、`user_agent` 等审计信息，单独写应用侧 `session_meta` 表，不修改认证库表结构。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | 会话 ID |
| user_id | uuid | FK users.id NOT NULL | |
| token_hash | varchar(128) | NOT NULL UNIQUE | 会话令牌哈希 |
| user_agent | text | NULL | 设备信息 |
| ip_hash | varchar(64) | NULL | 登录 IP 哈希 |
| expires_at | timestamptz | NOT NULL | 会话过期时间 |
| revoked_at | timestamptz | NULL | 退出登录时间 |
| created_at | timestamptz | NOT NULL | |

## 3. 站点配置

### site_config

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | smallint | PK DEFAULT 1 | 单行配置 |
| site_name | varchar(80) | NOT NULL | 站点名称 |
| logo_url | text | NOT NULL | Logo 地址，允许 HTTPS 或站内 `/assets/...` |
| favicon_url | text | NULL | Favicon 地址 |
| icp_number | varchar(80) | NULL | ICP 备案号 |
| privacy_policy_url | text | NULL | 隐私政策地址 |
| terms_url | text | NULL | 用户协议地址 |
| announcement | text | NULL | 全站公告 |
| updated_by | uuid | FK users.id NULL | 修改管理员 |
| updated_at | timestamptz | NOT NULL | |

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
| kb_type | varchar(20) | NOT NULL DEFAULT 'dataset' | `dataset` / `website` / `api`；个人版默认 `dataset` |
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
| parse_config_json | jsonb | NOT NULL DEFAULT '{}' | 分块参数、OCR/图片索引开关 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `processing` / `indexed` / `failed` |
| error_code | varchar(64) | NULL | 失败错误码 |
| error_message | text | NULL | 面向用户的失败原因（不暴露堆栈） |
| chunk_count | integer | NOT NULL DEFAULT 0 | 有效分块计数缓存 |
| tags | text[] | NOT NULL DEFAULT '{}' | 资料标签，用户可编辑 |
| is_disabled | boolean | NOT NULL DEFAULT false | 禁用后不参与检索 |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 回收站 |

索引：`INDEX(kb_id, status)`、`INDEX(user_id, updated_at DESC)`、`INDEX(kb_id, content_hash)`、`INDEX(kb_id, lower(name))`。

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
| metadata_json | jsonb | NOT NULL DEFAULT '{}' | 页码、章节、来源锚点 |
| enabled | boolean | NOT NULL DEFAULT true | 是否参与检索 |
| content_hash | varchar(64) | NOT NULL | 分块内容哈希 |
| embedding | halfvec(4096) | NULL | 4096 维向量的半精度存储；满足 pgvector HNSW 4000 维上限；Qwen3-Embedding-8B 实测 4096 维 |
| index_status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `indexed` / `stale` / `failed` |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE(document_id, chunk_index) WHERE deleted_at IS NULL`、`INDEX(kb_id, enabled)`、HNSW 向量索引（`embedding halfvec_cosine_ops`）、GIN 全文/`tsvector` 索引用于关键词检索。

### import_jobs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| kb_id | uuid | NOT NULL | |
| document_id | uuid | FK documents.id NULL | 导入后关联 |
| idempotency_key | varchar(128) | NULL | 客户端幂等键，同用户唯一 |
| source_type | varchar(20) | NOT NULL | `upload` / `url` / `custom_text` |
| status | varchar(20) | NOT NULL DEFAULT 'queued' | `queued` / `running` / `succeeded` / `failed` / `cancelled`；批量导入的多个文件各自创建 job，由前端汇总部分成功 |
| stage | varchar(20) | NOT NULL DEFAULT 'upload' | `upload` / `parse` / `clean` / `chunk` / `embed` / `index` |
| progress | smallint | NOT NULL DEFAULT 0 | 0–100 |
| retry_count | smallint | NOT NULL DEFAULT 0 | 自动重试次数 |
| error_code | varchar(64) | NULL | |
| error_message | text | NULL | |
| started_at / finished_at | timestamptz | NULL | |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | 随知识库/资料进入回收站时软删除 |

索引：`INDEX(user_id, kb_id, created_at DESC)`、`UNIQUE(user_id, idempotency_key)`。

## 5. 模型服务

### model_services

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| provider_key | varchar(40) | NOT NULL | 如 `amd`、`teleai`、`custom` |
| display_name | varchar(80) | NOT NULL | 用户可见名称 |
| base_url | text | NOT NULL | 服务地址，服务端校验 URL 合法性 |
| api_key_ciphertext | text | NOT NULL | AES-256-GCM 密文；密钥来自 KMS/环境变量 |
| api_key_last4 | varchar(4) | NOT NULL | 仅用于展示掩码 |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `disabled` |
| last_test_status | varchar(20) | NOT NULL DEFAULT 'untested' | `untested` / `testing` / `ok` / `failed` |
| last_test_at | timestamptz | NULL | |
| last_test_error | text | NULL | 脱敏错误摘要 |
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
| capabilities_json | jsonb | NOT NULL DEFAULT '{}' | `streaming`、`vision`、`thinking` 等 |
| enabled | boolean | NOT NULL DEFAULT true | |
| created_at / updated_at | timestamptz | NOT NULL | |
| deleted_at | timestamptz | NULL | |

索引：`UNIQUE(service_id, name, model_type) WHERE deleted_at IS NULL`。

### model_bindings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| binding_key | varchar(30) | NOT NULL | `chat` / `embedding` / `fallback_chat` / `vision` |
| model_id | uuid | FK models.id NOT NULL | |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`UNIQUE(user_id, binding_key)`。

## 6. 对话与检索

### chat_sessions

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| title | varchar(200) | NOT NULL DEFAULT '新对话' | |
| status | varchar(20) | NOT NULL DEFAULT 'active' | `active` / `deleted`（回收站） |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | 最近一次使用的知识库集合 |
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
| answer | text | NULL | 最终/流式累计回答 |
| thinking | text | NULL | 模型思考摘要（如返回） |
| answer_type | varchar(20) | NOT NULL DEFAULT 'rag' | `rag` / `no_hit` / `direct` |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | 实际检索知识库 |
| model_id | uuid | NULL | 实际使用模型 |
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `retrieving` / `generating` / `completed` / `failed` / `partial` / `cancelled` |
| citations_json | jsonb | NOT NULL DEFAULT '[]' | 引用快照：document_id、chunk_id、name、similarity、text、page |
| error_code | varchar(64) | NULL | |
| latency_ms | integer | NULL | |
| prompt_tokens / completion_tokens / reasoning_tokens | integer | NOT NULL DEFAULT 0 | 模型返回 usage |
| created_at / updated_at | timestamptz | NOT NULL | |

索引：`INDEX(session_id, created_at)`、`INDEX(user_id, created_at DESC)`；全文索引用于会话搜索（或应用层 `ILIKE` + trigram）。

### retrieval_logs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| session_id | uuid | NULL | |
| run_id | uuid | NULL | |
| query | text | NOT NULL | |
| kb_ids | uuid[] | NOT NULL DEFAULT '{}' | |
| search_mode | varchar(20) | NOT NULL | `keyword` / `vector` / `hybrid` |
| top_k | integer | NOT NULL | |
| threshold | numeric(5,4) | NULL | |
| hit_count | integer | NOT NULL | |
| min_score / max_score | numeric(8,6) | NULL | |
| latency_ms | integer | NOT NULL | |
| rerank_enabled | boolean | NOT NULL DEFAULT false | 个人版固定 false |
| sources_json | jsonb | NOT NULL DEFAULT '[]' | 来源摘要，不含正文全文可用快照 |
| created_at | timestamptz | NOT NULL | |

索引：`INDEX(user_id, created_at DESC)`、`INDEX(user_id, hit_count)`。

### usage_events

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| provider_key | varchar(40) | NOT NULL | |
| model_name | varchar(160) | NOT NULL | |
| operation | varchar(30) | NOT NULL | `chat` / `embedding` / `connection_test` / `vision` |
| status | varchar(20) | NOT NULL | `success` / `failed` |
| prompt_tokens / completion_tokens / reasoning_tokens | integer | NOT NULL DEFAULT 0 | |
| estimated_cost | numeric(12,6) | NOT NULL DEFAULT 0 | |
| currency | varchar(8) | NOT NULL DEFAULT 'CNY' | |
| latency_ms | integer | NULL | |
| request_id | varchar(64) | NULL | 链路追踪 |
| created_at | timestamptz | NOT NULL | |

索引：`INDEX(user_id, created_at DESC)`、`INDEX(user_id, model_name)`。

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
| deleted_at | timestamptz | NULL | |

### memory_settings

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| user_id | uuid | PK | |
| enabled | boolean | NOT NULL DEFAULT true | 总开关 |
| updated_at | timestamptz | NOT NULL | |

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
| status | varchar(20) | NOT NULL DEFAULT 'pending' | `pending` / `reviewed` / `resolved` / `ignored` |
| created_at / updated_at | timestamptz | NOT NULL | |

### backup_jobs

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| id | uuid | PK | |
| user_id | uuid | NOT NULL | |
| kind | varchar(20) | NOT NULL | `export` / `import` |
| encryption | varchar(20) | NOT NULL DEFAULT 'none' | `none` / `aes256gcm` |
| status | varchar(20) | NOT NULL DEFAULT 'queued' | `queued` / `running` / `succeeded` / `failed` / `cancelled` |
| options_json | jsonb | NOT NULL DEFAULT '{}' | 导出/导入选项：是否包含回收站、是否包含设置等 |
| oss_key | text | NULL | 临时导出文件 |
| file_size_bytes | bigint | NULL | |
| error_code / error_message | varchar(64) / text | NULL | |
| created_at | timestamptz | NOT NULL | |
| finished_at | timestamptz | NULL | |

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