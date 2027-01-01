# API 设计与契约

> **一句话**：API 设计规则、错误体与稳定错误码目录。接口路径与字段以 `api_contract.yaml` 为准。
>
> **读法**：新增/修改接口先读设计规则与错误码表；返回结构、`request_id`、`no-store`、SSE 约定都在此。
>
> **红线（不可违反）**：
> 1. 所有错误走统一错误体 + 稳定错误码，错误码不复用、不复改语义。
> 2. 受保护接口一律 `cache-control: no-store`。
> 3. SSE 与普通响应共用同一套鉴权与错误映射。


本文件是 API 设计规则、错误体与稳定错误码目录的唯一事实源；机器可读契约仍是独立文件 `docs/api/api_contract.yaml`（OpenAPI 3.1，工具解析用，不并入本文）。

接口路径与字段以 `api_contract.yaml` 为准；错误码含义与响应约定以本文件为准。

<!-- source: docs/api/api.md -->
## 1. API 设计与错误码（原 api_design_and_error_catalog.md）


- 状态：生效
- 更新日期：2026-12-22
- 契约源：`docs/api/api_contract.yaml`（OpenAPI 3.1.0）
- 关联文档：`docs/product/product.md`、`docs/data/data.md`、`docs/platform/architecture.md`、`docs/engineering/engineering.md`

### 1. 契约优先

1. `docs/api/api_contract.yaml` 是接口路径、方法、参数、响应结构和状态码的唯一契约源；本文件补充不可机械表达的设计规则和完整错误码目录。
2. 修改接口前先更新 OpenAPI 与本文件，再实现代码；代码行为与契约冲突时以契约为准并立即修正，禁止“先写代码再补文档”。
3. 新增/删除路径、请求字段、响应字段、SSE 事件或错误码时，必须同步更新 OpenAPI、错误码目录、相关测试和 `docs/status/development_task_queue.md` 的验收记录。
4. OpenAPI 必须能通过 YAML 解析与 schema 校验；所有响应引用 `Error` 的地方必须是 `{"error": {...}}` 结构。

### 2. URL、方法与格式

- 所有接口前缀 `/api/v1`；资源名用复数、小写连字符：`/knowledge-bases`、`/model-services`、`/chat/sessions`、`/retrieval-logs`。
- 路径参数使用 `{id}`、`{kbId}`、`{documentId}` 等语义名；ID 为 UUID 字符串。
- 查询参数与 JSON 字段统一 `snake_case`；布尔值用 `true/false`，时间用 ISO 8601 UTC，分页参数 `page`（默认 1）与 `page_size`（默认 20，最大 100）。
- 读接口使用 `GET`；创建使用 `POST`；完整替换/局部更新按契约使用 `PATCH`/`PUT`；删除优先软删除；禁止用 `GET` 执行任何状态变更。
- 列表成功响应使用 `{ "items": [...], "pagination": { "page", "page_size", "total", "has_more" } }`；详情/创建/更新直接返回资源对象，不额外套无意义外壳。
- 文件上传使用 `multipart/form-data`；普通请求使用 `application/json`；流式问答使用 `text/event-stream`。
- 禁止在 URL 查询参数中传递 API Key、验证码、密码、会话令牌或其他敏感值。

### 3. 认证、授权与隔离

- 除 `/health`、`/site-config` 和认证入口外，所有接口要求服务端会话 Cookie；Cookie 属性遵循安全规范。
- 用户身份只从服务端会话解析；客户端不得传 `user_id`，请求中出现也必须忽略或拒绝。
- 所有资源接口必须校验归属；跨用户访问统一返回 `404` 或约定错误码，不泄露对象是否存在。
- 管理员接口必须服务端校验 `role=admin`，并在 `audit_logs` 记录操作者、动作、资源和结果；禁止仅靠前端隐藏入口。
- 写接口按接口风险启用限流；Cookie 认证写请求校验 Origin/CSRF；错误响应不得泄露内部权限判断细节。

### 4. 请求校验

- 所有 body、query、path、header 参数使用 Zod 或等价 schema 校验；校验失败返回 `400` 与 `VALIDATION_FAILED`，`details` 可包含字段级错误但不回显敏感原值。
- 字符串长度、数组数量、数值范围、枚举、URL 协议、文件大小/MIME 必须在边界校验；不能只依赖前端。
- 未知字段默认拒绝或显式忽略并记录策略；安全相关字段（如 `role`、`user_id`、`status`）禁止客户端直接赋值。
- 大文件/长文本边界：单文件 20MB、图片 10MB、单次导入最多 5 个文件、问题最多 4000 字符、分块大小 200–4000 字符、重叠 0–400 字符；以业务文档和 OpenAPI 为准。

### 5. 幂等、并发与状态码

- 异步创建接口（导入、问答 run、备份创建/导入、资料重建）在 OpenAPI 中显式声明 `Idempotency-Key` 参数；同一用户 + 同一端点 + 同一 key 返回同一资源，不重复创建任务或扣配额；未在契约声明该参数的接口不支持幂等头，按普通请求处理。
- 幂等记录保存到 `idempotency_keys` 表（同一用户、同一端点、同一 key 唯一），至少保留 24 小时或与任务生命周期一致。
- 同一幂等键但请求体不同返回 `409 IDEMPOTENCY_CONFLICT`。
- 并发冲突（重复名称、资源被引用、会话已有进行中回答、任务不可重试/取消）返回 `409` 与具体错误码，不能覆盖或静默成功。
- 状态码约定：

| HTTP | 使用场景 |
|---|---|
| 200 | 同步读取、更新、删除成功或流式响应成功 |
| 201 | 同步创建资源成功 |
| 202 | 已接受异步任务（如上传/备份）且任务已持久化 |
| 204 | 无响应体成功（退出、发送验证码等） |
| 400 | 参数/格式/业务前置校验失败 |
| 401 | 未登录、会话无效或已过期 |
| 403 | 已登录但无角色/权限，或账号已停用（`ACCOUNT_SUSPENDED`） |
| 404 | 资源不存在或对当前用户不可见（含跨用户） |
| 409 | 名称重复、状态冲突、幂等冲突、配额/引用冲突 |
| 413 | 请求体或文件超过限制 |
| 415 | 文件类型不支持 |
| 422 | 内容无法处理（解析失败、备份文件损坏、URL 抓取内容失败） |
| 429 | 触发限流或验证码尝试超限 |
| 500 | 未预期内部错误 |
| 502/504 | 上游模型/抓取服务返回无效响应或超时（仅在同步代理场景） |
| 503 | 依赖不可用或未配置（模型、SMTP、队列/存储） |

- 所有响应带 `X-Request-Id`（服务端生成或校验后传播）；错误体必须回填同一个 `request_id`。
- 限流响应带 `Retry-After` 和剩余次数头（按契约），不返回内部 Redis key。

### 6. 错误响应与错误码目录

统一错误体：

```json
{
  "error": {
    "code": "KB_NOT_FOUND",
    "message": "知识库不存在或已删除",
    "details": {},
    "request_id": "req_01j..."
  }
}
```

规则：

- `code` 只能使用下表错误码，大写蛇形；禁止把异常消息、第三方错误或动态字符串当错误码。
- `message` 是面向用户的中文提示，不得包含堆栈、SQL、密钥、Cookie、内部路径或第三方原始响应。
- `details` 为可选对象；字段必须是稳定、可公开的结构，不放敏感原文。
- 新增错误码必须先生成本文件与 OpenAPI 更新，再改代码；废弃错误码至少保留一个发布周期并在本文件标记。
- `error_code` 字段（任务/备份/模型测试记录）使用同一目录；未预期异常统一记录 `INTERNAL_ERROR`，具体原因只进脱敏日志。

#### 6.1 通用错误

| 错误码 | HTTP | 触发条件 |
|---|---|---|
| `VALIDATION_FAILED` | 400 | 参数、请求体、状态或业务前置校验失败 |
| `UNAUTHENTICATED` | 401 | 未登录、会话无效或已过期 |
| `FORBIDDEN` | 403 | 已登录但角色或权限不足 |
| `RESOURCE_NOT_FOUND` | 404 | 通用资源不存在（优先使用具体错误码） |
| `CONFLICT` | 409 | 通用状态冲突（优先使用具体错误码） |
| `PAYLOAD_TOO_LARGE` | 413 | 请求体超过通用限制 |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | 请求内容类型不支持 |
| `RATE_LIMITED` | 429 | 触发接口限流 |
| `IDEMPOTENCY_CONFLICT` | 409 | 幂等键相同但请求内容不同 |
| `QUOTA_EXCEEDED` | 409 | 用户配额不足；`details` 含资源、上限、已用 |
| `ENCRYPTION_FAILED` | 500 | 密钥加解密失败或密文/主密钥格式非法（含模型 API Key 加密入库与测试连接解密；不返回密钥、密文或原文） |
| `QUEUE_UNAVAILABLE` | 503 | 队列/Redis 不可用，任务未成功入队 |
| `INTERNAL_ERROR` | 500 | 未预期内部错误 |
| `SERVICE_UNAVAILABLE` | 503 | 必要依赖不可用或服务维护中 |

#### 6.2 认证与账号

| 错误码 | HTTP | 触发条件 |
|---|---|---|
| `AUTH_CODE_INVALID` | 400 | 验证码错误、已使用、尝试超限或已作废 |
| `AUTH_CODE_EXPIRED` | 400 | 验证码超过 10 分钟有效期 |
| `AUTH_EMAIL_RATE_LIMITED` | 429 | 同邮箱发送/验证触发频率限制 |
| `AUTH_IP_RATE_LIMITED` | 429 | 同 IP 触发发送频率限制 |
| `AUTH_SMTP_FAILED` | 503 | 验证码邮件发送失败，未返回假成功 |
| `AUTH_ACCOUNT_NOT_FOUND` | 404 | 登录验证码发送/校验时邮箱未注册或账号已注销（不自动建号） |
| `AUTH_INVALID_CREDENTIALS` | 401 | 密码登录邮箱或密码不正确（统一文案，不区分账号是否存在） |
| `EMAIL_ALREADY_REGISTERED` | 409 | 注册发码或注册提交时邮箱已注册 |
| `PASSWORD_POLICY_VIOLATION` | 400 | 注册/重置密码不符合策略；`details.reason` 为 `too_short` / `too_long` / `same_as_email` / `too_common` / `invalid_characters` |
| `RESET_TICKET_INVALID` | 400 | 重置密码票据缺失、无效、过期或已使用 |
| `AUTH_LOGIN_RATE_LIMITED` | 429 | 验证码校验、密码登录或重置提交失败次数超限；`Retry-After` 与 `details.retry_after_seconds` |
| `ACCOUNT_SUSPENDED` | 403 | 账号处于 `suspended`，不创建会话（验证码登录在验码通过后返回；密码登录在验密前返回） |
| `ACCOUNT_DELETE_CONFIRMATION_INVALID` | 400 | 注销账号时确认验证码无效或过期（仅接受 `delete_account` 用途） |

认证路由约定：`POST /api/v1/auth/email-code` 支持 `purpose=login|register|reset_password|delete_account`（跨用途共用发送限流：同邮箱 60 秒/5 次每小时、同 IP 20 次每小时）；`POST /api/v1/auth/verify` 仅登录已注册账号；`POST /api/v1/auth/register`、`POST /api/v1/auth/login/password`、`POST /api/v1/auth/password-reset/verify`、`POST /api/v1/auth/password-reset` 均需严格 Zod 请求体与同源 Origin（重置提交/注册要求显式 Origin）；`reset_ticket` Cookie 为 HttpOnly/Secure/SameSite=Strict/Path=/api/v1/auth/password-reset/Max-Age=600，数据库仅存 SHA-256 并绑定 `user_id` 与独立过期时间；`auth_email_codes` 保留 30 天。设置中心“个人资料与账号”页的修改登录密码入口复用 `/forgot` 流程（旧 `/settings/general` 设置页已移除；`/settings/general` 仅作为偏好设置读写接口路径保留）。

#### 6.3 知识库、资料与导入

| 错误码 | HTTP | 触发条件 |
|---|---|---|
| `KB_NOT_FOUND` | 404 | 知识库不存在、已删除或不属于当前用户（普通 CRUD 与回收站恢复均用于不存在/非本人资源；恢复本人 active/deleting 知识库返回 409 CONFLICT） |
| `KB_NAME_CONFLICT` | 409 | 同用户知识库名称冲突（大小写不敏感） |
| `KB_LIMIT_EXCEEDED` | 409 | 当前用户 active 知识库数量超过 `QUOTA_MAX_KBS`（创建或恢复时校验；`details` 含 `resource`、`limit`、`used`） |
| `KB_TRAINING_IN_PROGRESS` | 409 | 切换索引模型（`embedding_model_id` 变更）时知识库仍存在未删除的 `pending`/`processing` 资料；`details.training_document_count` 为数量，同名或未变更索引模型的 PATCH 不受影响 |
| `COLLECTION_NOT_FOUND` | 404 | 文件夹不存在或不属于当前用户 |
| `COLLECTION_NAME_CONFLICT` | 409 | 同一知识库同一父目录（根目录或相同 `parent_id`）下文件夹名称大小写不敏感冲突；不同父目录允许同名 |
| `DOCUMENT_NOT_FOUND` | 404 | 资料不存在、已删除、所属知识库非 active 或不属于当前用户；列表/批量/编辑/删除/详情统一返回该码且无副作用 |
| `DOCUMENT_DUPLICATE` | 409 | 上传、URL 导入与自定义文本导入的 `duplicate_policy=reject` 命中重复项（上传按同名/同内容，URL 按派生同名/同链接，自定义文本按同名/同内容）；`details.duplicates` 为 `{file_index,name,reasons,existing_document_id,existing_name}[]`，`reasons` 取值 `name`/`content`/`url`，批内前序项重复时 `existing_document_id=null`；事务回滚，不创建资料或任务并清理临时对象 |
| `DOCUMENT_TOO_LARGE` | 413 | 单个文件超过 `QUOTA_MAX_FILE_MB`（初始 20MB；图片超过 `QUOTA_MAX_IMAGE_MB` 初始 10MB）或整个 multipart 请求超限；不落库 |
| `DOCUMENT_TYPE_UNSUPPORTED` | 415 | 扩展名不在白名单（pdf/docx/pptx/xlsx/md/txt/csv/json/html/png/jpg/webp/gif，`.markdown`/`.htm`/`.jpeg` 归一）或服务端魔数/UTF-8 校验失败；不信任客户端 MIME |
| `DOCUMENT_QUOTA_EXCEEDED` | 409 | 单次文件数、未删除资料数或存储字节合计超配额；`details` 为 `{resource:'files_per_import'\|'documents'\|'storage_bytes', limit, used, requested?}`，整批事务回滚 |
| `DOCUMENT_NOT_READY` | 409 | 资料尚未成功索引或仍在解析/重建中，分块编辑等操作不可执行 |
| `CHUNK_NOT_FOUND` | 404 | 分块不存在、已删除或不属于当前用户（跨用户与不存在统一返回） |
| `CHUNK_READONLY` | 409 | 目标分块是 `metadata.auto_index_kind` 补充索引行（question/summary），只读不支持编辑 |
| `RETRIEVAL_LOG_NOT_FOUND` | 404 | 搜索测试历史不存在、已删除、属于他人或为带 `session_id` 的会话检索日志（`DELETE /retrieval-logs/{id}` 仅删除 `session_id IS NULL` 的独立搜索测试记录） |
| `ARCHIVE_INVALID_FILE` | 400 | 批量下载选中资料缺少私有对象存储中的原文文件（URL 导入/自定义文本等无原文文件资料） |
| `ARCHIVE_LIMIT_EXCEEDED` | 413 | 批量下载选中数量超过 100 份或原文总大小超过 200 MiB 的归档限制 |
| `ARCHIVE_INVALID_TICKET` | 410 | 批量下载凭证过期、已使用、不属于当前用户或凭证数据无效 |
| `ARCHIVE_UNAVAILABLE` | 503 | 批量下载凭证存储（Redis）或原文对象存储暂不可用 |
| `IMPORT_FAILED` | 422 | 上传、解析、分块参数或 Embedding 导入/重建任务失败。解析库失败时 `details` 含 `{format, reason}`，`reason` 为 `unsupported_format` / `invalid_encoding` / `empty_content` / `no_extractable_text` / `corrupt_file` / `encrypted_file` / `parse_failed` 之一；异步任务 `error_message` 仅保存固定安全摘要（含可重试/配置原因，不含底层异常消息、堆栈、原文、Key 或上游响应体） |
| `IMPORT_NOT_RETRYABLE` | 409 | 当前导入任务状态不允许重试 |
| `IMPORT_NOT_CANCELLABLE` | 409 | 当前导入任务状态不允许取消 |
| `URL_FORBIDDEN` | 400 / 异步 | URL 协议、凭证、本机/内网/云元数据主机名或字面量私网/保留 IP 在创建接口同步拒绝返回 400；Worker 解析 DNS 后任一答案为私网/环回/链路本地/云元数据/保留地址，或重定向到危险协议/非法地址时，任务与资料以该 `error_code` 异步失败且不发起连接 |
| `URL_FETCH_FAILED` | 422 / 异步 | 目标不可达、DNS 解析失败、非 HTML/XHTML、反爬/登录墙、HTTP 4xx、无效重定向、重定向超过 3 次、读取/解码失败或非重试型抓取失败；`error_message` 为不含底层响应体/堆栈的固定安全摘要（如“不是 HTML”“需要登录”“反爬或访问限制”） |
| `URL_TOO_LARGE` | 413 / 异步 | 声明或流式抓取响应体（含解压后）超过 10MB 上限；任务与资料以该 `error_code` 失败且不写分块 |
| `URL_TIMEOUT` | 504 / 异步 | URL 导入任务抓取超过总预算 15 秒（DNS、重定向与读取共用同一 deadline），可自动重试，最终失败以该 `error_code` 记录；同步校验场景才返回 HTTP 504 |

#### 6.4 模型与问答

| 错误码 | HTTP | 触发条件 |
|---|---|---|
| `MODEL_SERVICE_NOT_FOUND` | 404 | 模型服务商不存在或不属于当前用户 |
| `MODEL_NOT_FOUND` | 404 | 模型不存在或不属于当前用户 |
| `MODEL_CONFIG_INVALID` | 400 | 服务商标识、Base URL、API Key、模型名、类型、capabilities 或知识库模型配置非法/启用状态不可用；错误消息不回显密钥 |
| `MODEL_IN_USE` | 409 | 服务商/模型被未删除知识库的 `embedding_model_id` 或 `settings.dataset_text_model_id`/`settings.dataset_image_model_id` 引用，禁止删除或停用；`details` 含 `knowledge_base_ids` |
| `MODEL_NOT_CONFIGURED` | 503 | 未配置可用对话/Embedding 模型，不能生成假回答；问答无可用对话模型（请求/会话/自动选模均无结果）或知识库未配置可用索引模型时返回该码并给出前往模型服务的指引；问答会将 run 持久化为 failed |
| `MODEL_UNAVAILABLE` | 503 | 模型服务超时、限流或上游失败且无可用降级 |
| `CHAT_SESSION_NOT_FOUND` | 404 | 会话不存在或不属于当前用户 |
| `CHAT_RUN_NOT_FOUND` | 404 | 回答 run 不存在或不属于当前用户 |
| `CHAT_RUN_IN_PROGRESS` | 409 | 同一会话已有进行中的回答，或 run 状态不允许该操作 |
| `FEEDBACK_NOT_FOUND` | 404 | 反馈不存在或不属于当前用户 |
| `MEMORY_NOT_FOUND` | 404 | 历史遗留错误码（已移除：长期记忆移出个人版，待契约清理） |
| `MEMORY_LIMIT_EXCEEDED` | 409 | 历史遗留错误码（已移除：长期记忆移出个人版，待契约清理） |
| `OUTPUT_COMPLIANCE_BLOCKED` | 422 / SSE | 生成回答命中输出侧合规拦截规则（凭据/私钥泄露、系统提示泄露、危险操作指引、自伤指引）；不提交违规增量、不保留回答，run 持久化 `status=failed`、`answer=null`、`citations=[]`，不重试/不降级，以 `error` 事件返回固定可见提示且 `details.rule_ids` 仅列规则 ID、不回显原文；命中标注规则（敏感话题、身份证件号码）不拦截，回答末尾追加可见提示 |

#### 6.5 备份、回收站与站点

| 错误码 | HTTP | 触发条件 |
|---|---|---|
| `BACKUP_NOT_FOUND` | 404 | 备份任务不存在或不属于当前用户 |
| `BACKUP_PASSWORD_WEAK` | 400 | 加密导出密码少于 8 位 |
| `BACKUP_DECRYPT_FAILED` | 400 | 加密备份密码错误或密文校验失败 |
| `BACKUP_INVALID_FILE` | 422 | 备份文件损坏、格式或版本不支持 |
| `BACKUP_IMPORT_FAILED` | 422 | 导入事务失败，原数据已回滚 |
| `BACKUP_IN_PROGRESS` | 409 | 同一用户已有进行中的导出或导入任务 |
| `TRASH_ITEM_NOT_FOUND` | 404 | 当前用户顶层回收站条目不存在、不属于当前用户，或知识库尚未彻底删除完成；跨用户统一返回该码 |
| `CLEANUP_FAILED` | 500 | 回收站异步清理任务失败（内部 Worker 持久化到 `cleanup_jobs.error_code`，不作为普通同步 API 响应；清理业务校验如配额/名称冲突分别返回对应错误码） |
| `SITE_CONFIG_INVALID` | 400 | 站点名称、Logo/协议/备案 URL 非法或协议不允许 |
| `LOGO_TYPE_UNSUPPORTED` | 415 | Logo 不是 PNG/JPG/WebP/SVG |
| `LOGO_TOO_LARGE` | 413 | Logo 超过 2MB |
| `LOGO_DIMENSIONS_INVALID` | 400 | Logo 尺寸/像素不符合限制 |

### 7. SSE 流式问答约定

- 入口为 `POST /api/v1/chat/sessions/{id}/runs`，成功响应 `text/event-stream; charset=utf-8`，响应头 `cache-control: no-cache, no-transform`、`x-accel-buffering: no`；路由层不得用 `no-store` 覆盖流式 no-transform。服务端在 120 秒模型阶段总预算与客户端断开信号下运行。
- 请求体严格校验：`question` 去首尾空白后 1–4000 字符；`kb_ids` 省略时沿用会话 `kb_ids`（仅保留当前仍为本人 active 的知识库），显式传 `[]` 表示不选知识库；`attachments` 最多 5 项，仅允许本人 `indexed` 且未禁用的文本资料，非本人/不存在统一 404 `DOCUMENT_NOT_FOUND`，图片资料返回 400 `VALIDATION_FAILED`，未就绪/禁用返回 409 `DOCUMENT_NOT_READY`。实际检索范围为 `kb_ids` 与附件所属知识库并集去重；未选任何范围或检索无命中时按无命中处理且仍写 `retrieval_logs`。
- 多轮改写与重排：检索前若会话存在 `completed`/`partial` 且回答非空的历史轮次且 `RAG_QUERY_REWRITE_ENABLED=true`（默认），先由确定性自动选出的对话模型把追问改写为独立检索问题（取最近 4 轮，总预算 800ms，超时/失败/空响应/非法/未变化回落原句）；原句写 `retrieval_logs.query`、改写句写 `rewritten_query`。开启重排时按 §8.4 约定对融合候选池重排，失败回落融合分；改写与重排调用记 `usage_events`。
- 事件顺序固定：`meta` → `retrieval` → `delta*` → `done`；上游失败时发送 `error` 后以 `data: [DONE]` 结束，不再发送 `done`。每帧格式 `event: <name>\ndata: <json>\n\n`，结尾 `data: [DONE]`。事件 data 字段以 OpenAPI 的 `ChatSseMetaData`/`ChatSseRetrievalData`/`ChatSseDeltaData`/`ChatSseDoneData`/`ChatSseErrorData` 为准。
- 输出侧合规检查：对累计生成的回答执行确定性规则（不调用外部模型或网络）。命中拦截规则时不提交违规增量、不保留该回答（run 持久化 `status=failed`、`answer=null`、`citations=[]`、`error_code=OUTPUT_COMPLIANCE_BLOCKED`），不重试/不降级，发送 `error`（`code=OUTPUT_COMPLIANCE_BLOCKED`，规则级可见提示）；幂等重放同码并返回固定通用提示（run 只持久化错误码）；命中标注规则时保留回答，在 `done` 前追加一次仅含提示的 `delta` 并将提示随回答持久化。`chat.output_compliance` 日志只记 `action`/`error_code`/`rule_ids` 与 run/session ID，不记回答原文或命中词。
- `meta` 含 `run_id`、`session_id`、实际使用的模型 `model_id`/`model_name`/`provider_key`；`provider_fallback` 为兼容字段固定 `false`（不再静默切换备用模型）。`retrieval` 含 `answer_type`、`search_mode`、`degraded`、`top_k`、`threshold`、`hit_count`、`latency_ms` 与引用快照数组；`delta` 含 `{run_id, content}`；`done` 含最终 `status`（`completed`/`cancelled`）、`answer_type`、实际 `model_id`、`provider_fallback`、校验后的 `citations`、`usage` 与 `latency_ms`；`error` 含 `code`、`message`、`status`（`failed`/`partial`）、`request_id`、`provider_fallback` 与 `answer_type`。
- 无命中不调用模型，通过 `done` 的 `status=completed` + `answer_type=no_hit` 表达，固定拒答文案作为一次 `delta` 发出，`citations=[]`、`usage` 为零、不写 `usage_events`，仍写检索日志。
- 会话模型选择固定为「本次请求 `model_id` > 会话 `model_id` > 自动选模（首个启用服务商下首个启用 chat 模型，按服务商/模型创建时间与 ID 确定性排序）」。有命中的 RAG run 在建立 SSE 流前解析主对话模型；无可用模型或配置无效时 run 持久化为 `failed`（`error_code=MODEL_NOT_CONFIGURED` 等）并返回 503 与前往「模型服务」配置的指引，不建立假的流式成功，也不生成假回答。
- 对话模型调用为真实 OpenAI 兼容 `POST {base_url}/chat/completions`（`stream:true`、`stream_options.include_usage:true`；`teleai` 使用 `max_completion_tokens`，其余使用 `max_tokens`，输出预留 2000）。每次 HTTP 尝试连接/首字超时 15 秒；仅网络错误、超时、429、5xx 可重试，首次之外最多 2 次（总尝试 ≤3），退避 500ms/1500ms；4xx 与配置错误不重试、不降级；仅在尚未向客户端发出任何有效 `content` delta 时允许按同一主模型重试；主模型失败不静默切换其他模型，`provider_fallback` 固定为 `false`。
- 用户点击停止或客户端断开时立即中止上游请求并保存 `cancelled`，保留已收回答与引用校验结果，不重试/降级/计费；连接仍可写时发送 `done`（`status=cancelled`）后 `[DONE]`。上游在产生任何有效 `content` delta 之前失败保存 `failed`（`answer=null`），已产生有效 `content` delta 后失败保存 `partial`（保留已收回答与已引用快照），均发送 `error` 后 `[DONE]`；输出合规拦截例外，始终保存 `failed` 且不保留回答；`thinking` 单独保存，不混入正式回答。SSE 中断后的重试通过 `POST /chat/runs/{id}/retry` 创建新 run，复制原问题/范围/附件，原 run 及内容不变；原 run 进行中或会话已有进行中 run 返回 409 `CHAT_RUN_IN_PROGRESS`。
- `Idempotency-Key` 为可选请求头（1–128 可打印字符），同一用户+端点+键在 24 小时内同内容重放返回原 run 的 SSE（`meta.replay=true`，不再调用模型/不新建 run），同键异内容返回 409 `IDEMPOTENCY_CONFLICT`；重放时若原 run 仍在进行返回 409 `CHAT_RUN_IN_PROGRESS`。重试接口幂等键同样以原 run 与请求内容计算冲突。
- 引用只在回答实际出现合法 `[编号]`（1..本次检索引用数）时保存对应快照，丢弃不存在的编号；`citations_json` 保存资料 ID/分块 ID/资料名/分块序号/相似度/片段文本/metadata 快照/`document_deleted`，资料删除后会话详情仍返回快照并动态标记 `document_deleted=true`。
- 会话列表仅返回本人 active 且未删除会话，按 `updated_at DESC, id DESC`，默认 20/最大 100；会话详情 run 按创建时间升序；会话存在进行中 run 时禁止删除，返回 409 `CHAT_RUN_IN_PROGRESS`。所有会话/run 跨用户访问统一 404（`CHAT_SESSION_NOT_FOUND`/`CHAT_RUN_NOT_FOUND`）。
- SSE 数据不得包含密钥、内部提示词原文、用户问题/回答原文日志或未脱敏日志字段；结构化日志只记录事件名、run/session ID、状态、错误码、耗时、重试与降级等可观测元数据。

### 8. 文件上传与 URL 导入接口

- 上传接口必须校验：同源写来源、文件数（1–`QUOTA_MAX_FILES_PER_IMPORT`）、单文件大小、扩展名白名单、服务端魔数/UTF-8 编码与压缩包/ZIP 结构风险；不信任客户端 MIME 与文件名路径；对象 key 使用 `${prefix}users/${userId}/documents/{uuid}.${ext}` 随机化，写入私有存储且不进入公开 `site/` 前缀。
- 上传成功先在事务内持久化 `documents` 与 `queued` `import_jobs`、扣减配额并写幂等账本，提交后再由队列模块入队；入队失败要返回明确错误或保留可恢复任务，不能返回假成功。`202` 只表示接受上传，解析完成由任务状态/SSE 反映。
- 重复检测统一在服务端导入事务内执行（覆盖本地上传、URL 导入与自定义文本），默认 `duplicate_policy=reject` 返回 `409 DOCUMENT_DUPLICATE` 与重复项列表；用户选择 `skip`/`overwrite`/`keep` 后按策略重新提交，不静默覆盖。`skip` 在响应 `skipped` 返回 `{file_index,name,reasons,existing_document_ids,existing_names}` 且不占用配额；`overwrite` 复用已有主资料（上传/自定义文本优先同名、否则最早匹配；URL 优先同 `source_ref`、其次同名/最早）、取消其未完成旧任务并清理旧分块，删除其余匹配资料后重建 `pending` 资料与 `queued` 任务；`keep` 保留两份新建。上传、URL 导入与自定义文本导入的 202 响应均返回 `{jobs, skipped}`，幂等指纹覆盖 `duplicate_policy`；旧自定义文本单 job 幂等记录可重放为 `{jobs:[job], skipped:[]}`。
- 上传幂等：`Idempotency-Key` 1–128 个可打印字符；账本按用户+路由模板+key 保存首次 202 响应的 `jobs`/`skipped`（`response_json`，至少 24h）；同 key 同请求哈希重放原响应并清理本次临时对象，不同请求体返回 `409 IDEMPOTENCY_CONFLICT`；4xx/5xx 失败不写账本。
- URL 导入只允许 `http/https`，由服务端抓取并执行 SSRF 校验、重定向逐跳复验、超时与大小限制；不得让浏览器代抓或绕过。URL 导入严格接收 `{urls, selector?, duplicate_policy?, ...分块参数}`，判重依据为派生资料名（忽略大小写）与 `source_ref` 原链接；`skip` 跳过重复 URL 且配额只统计实际新建数，`overwrite` 复用已有主资料并重置其 `source_ref`/`parse_config`/`status=pending`/`chunk_count=0`。
- 自定义文本导入按同一资料/分块流水线处理；严格接收 `{name, text, duplicate_policy?, ...分块参数}`，202 响应统一为 `{jobs, skipped}`（`skip` 命中时 `jobs=[]`），按 `lower(name)` 或内容 SHA-256 判重。

#### 8.2 导入任务查询、重试与取消接口

- `GET /api/v1/import-jobs/{id}` 要求登录，仅返回当前用户、未删除知识库、未删除任务的 `ImportJob`（`id`、`kb_id`、`document_id`、`status`、`stage`、`progress`、`retry_count`、`error_code`、`error_message`、`started_at`、`finished_at` 等）；不存在/已删除/他人统一 `404 RESOURCE_NOT_FOUND`。
- `POST /api/v1/import-jobs/{id}/retry` 要求登录与显式同源 Origin/Sec-Fetch-Site。仅 `failed`/`cancelled` 可重试，否则 `409 IMPORT_NOT_RETRYABLE`；同一事务锁定任务/知识库/资料，重置同一任务为 `queued`、`stage=upload`、`progress=0`、`retry_count=0`、清空错误和起止时间；首次上传任务恢复被取消软删的同一资料（`deleted_at=null`、`status=pending`、清空错误/`raw_text`/`chunk_count`、物理清理旧 chunks），保留原始文件。提交后移除旧 BullMQ 任务记录并重新入队；入队失败返回 `503 QUEUE_UNAVAILABLE`，数据库仍保留 `queued` 行供恢复扫描补投，不返回假成功。
- `POST /api/v1/import-jobs/{id}/cancel` 要求登录与显式同源 Origin/Sec-Fetch-Site。仅 `queued`/`running` 可取消，否则 `409 IMPORT_NOT_CANCELLABLE`。取消在 index 提交前生效：提交前 Worker 的事务提交会检测到任务不再是 `running` 并丢弃全部结果；事务记录 `cancelled`/`finished_at`，首次上传任务对尚未 `indexed` 的资料及未删除 chunks 写入同一 `deleted_at`（保留任务、资料行和原文件以支持手动重试）。提交后等待中的任务从 BullMQ 移除，运行中的任务通过 Redis `ragbase:import:cancel` 频道收到信号并由 Worker `AbortController` 立即中止 Embedding 上游请求。

#### 8.3 回收站接口约定

- `GET /api/v1/trash` 要求登录，只返回当前用户顶层条目：`status=deleted` 且有 `deleted_at` 的知识库、所属知识库为 `active` 且自身已软删除的资料、已软删除会话（旧长期记忆已移除，不再纳入回收站）；已删除/正在删除知识库内的资料不单列，知识库恢复后先前单独删除的资料重新成为顶层条目。各类型摘要最多返回 100 条，`counts.total` 为知识库/资料/会话三类计数之和；不返回正文、向量或 OSS key。
- `POST /api/v1/trash/restore` 与 `POST /api/v1/trash/purge` 要求登录并校验显式同源 `Origin`，请求体严格只允许 `resource_type` 与 `id`；跨用户或不在回收站统一 `404 TRASH_ITEM_NOT_FOUND`。知识库恢复复用名称唯一与活跃配额校验，且只恢复与知识库 `deleted_at` 完全相同的级联子资源；资料恢复要求所属知识库 `active` 且未删除，否则 `409 CONFLICT`，同时恢复与该资料 `deleted_at` 相同的分块/任务并将缺失向量的 `indexed` 分块标为 `stale`，会话恢复保留原关联（旧长期记忆已移除，不再纳入回收站恢复）。
- `POST /api/v1/trash/purge` 对知识库置 `deleting`、对资料/会话在事务内物理删除数据库记录（旧长期记忆已移除）；知识库与资料的私有存储删除通过持久化 `cleanup_jobs` 异步执行，由独立 BullMQ Worker（`ragbase-trash-cleanup`）按 500ms/1500ms 退避最多自动尝试 3 次，失败保持资源 `deleting`/清理任务 `failed` 并在下一轮定时清理重新入队。资料的分块与 `import_jobs` 随事务删除，向量随分块记录删除；会话级联 `chat_runs`；返回 202 仅表示已受理，不代表 OSS 清理完成。
- `POST /api/v1/trash/empty` 在一个用户行锁事务内处理全部顶层条目，返回 `{accepted}` 为已受理顶层条目数（含会话等同步物理删除项，旧长期记忆已移除），无条目返回 0 且可重复调用；500ms/1500ms 退避与队列补投由清理服务统一负责，不暴露内部清理任务 ID 给前端。
- 定时清理脚本 `npm run trash:cleanup` 幂等扫描超过 30 天的顶层回收站条目执行上述彻底删除，并重置 `failed` 清理任务进入下一轮有界重试、补投 `queued` 任务；重复执行不重复计数或创建重复活动任务。

#### 8.4 混合检索与检索日志约定

- `POST /api/v1/knowledge-bases/{kbId}/search` 要求登录并校验显式同源 `Origin`/`Sec-Fetch-Site`；`kbId` 须为当前用户 `active` 且未删除知识库，不存在/已删除/正在删除/他人统一 `404 KB_NOT_FOUND`，且在任何 Embedding 调用或日志写入前拒绝。
  - 请求体严格只允许 `query`（trim 后 1–4000 字符）、`top_k`（1–20，缺省取 `RAG_TOP_K`，默认 5）、`threshold`（0–1）、`search_mode`（`keyword`/`vector`/`hybrid`）以及 11 项搜索测试表单覆盖字段：`searchMode`（`local`/`embedding`/`mixed`）、`embeddingWeight`（0.1–0.9）、`usingReRank`、`rerankModelId`（UUID 或 null）、`rerankWeight`（0.1–1）、`rerankCandidateNum`（10–100 整数）、`similarity`（0–1）、`limit`（100–20000 整数，最大 token 引用上限）、`usingExtensionQuery`、`extensionModelId`（UUID 或 null）、`extensionBg`（≤2000 字符，trim 后保存本次值）；未知字段/非法值返回 `400 VALIDATION_FAILED` 与 `details.issues`。
  - 缺省值来自用户应用级检索配置 `GET/PATCH /api/v1/settings/retrieval`（无配置行时回落 `config.rag`），不再读取知识库 `settings.search`；11 项表单字段仅覆盖本次请求，不写入知识库配置。`searchMode` 映射 `local→keyword`/`embedding→vector`/`mixed→hybrid`，`similarity` 覆盖 `threshold`（四位小数归一），`embeddingWeight` 映射向量权重、`1-embeddingWeight` 映射关键词权重；同时出现时表单字段优先于旧 `search_mode`/`threshold`。
  - `limit` 控制本次返回引用正文的总 token 预算（中文按 1、英文按 0.25 估算），按排序依次截断/截留引用；响应返回本次生效 `limit`。检索日志记录实际执行的模式、`top_k`、生效阈值、命中数与引用摘要。
- 检索范围必须同时满足：`chunks.user_id=当前用户` 且 `knowledge_bases.user_id=当前用户`、`chunks.deleted_at IS NULL`、`chunks.enabled=true`、`chunks.index_status='indexed'`、`documents.deleted_at IS NULL`、`documents.status='indexed'`、`documents.is_disabled=false`、`knowledge_bases.status='active'`、`knowledge_bases.deleted_at IS NULL`；知识库 ID 限定在当前用户范围内，多知识库服务入参混入他人/已删除 KB 时静默排除不泄漏。`stale`/`failed` 分块、禁用分块/资料、软删资料、非 active 知识库与他人数据均不返回。
- 关键词：提取小写拉丁/数字词与 CJK 连续串的重叠 bigram（单字保留 unigram）作为查询词，关键词分数为命中不同查询词数占查询词总数的比例（0–1）。先使用 PostgreSQL `simple` 全文索引与 `plainto_tsquery` 取候选，若候选数不足阈值或为 0 则用相同过滤谓词的 `strpos(lower(text), term)` bigram 子串路径补足，两路合并去重；仅使用已绑定查询参数，不拼接 SQL。
- 向量：调用知识库 `embedding_model_id` 指定的 Embedding 模型（缺失时返回带修复指引的 `503 MODEL_NOT_CONFIGURED`；每次显式 `dimensions=2048`，带请求取消信号与网关 60 秒总超时），将查询向量以参数化 `::halfvec(2048)` 绑定执行 `embedding <=> query::halfvec(2048)` cosine 距离排序，向量分数为 `clamp(1 - distance, 0, 1)`。`vector` 模式 Embedding 未配置返回 `503 MODEL_NOT_CONFIGURED`，上游超时/5xx/非法响应返回 `503 MODEL_UNAVAILABLE`，失败请求不写检索日志。
- 混合融合：`hybrid` 模式并行执行关键词与向量候选查询；分数=`clamp(weight_k*keyword_score + weight_v*vector_score, 0, 1)/clamp(weight_k+weight_v)`，权重取本次 `embeddingWeight`/应用级检索配置，缺省回落 `RAG_HYBRID_KEYWORD_WEIGHT`/`RAG_HYBRID_VECTOR_WEIGHT`（默认 0.35/0.65，两权重均非正时退回算术平均）。按最终分数 `>= threshold`（含边界）过滤，依次按最终分数、关键词分数、向量分数降序、资料内 `chunk_index` 升序、`chunk_id` 字典序排序后截取 TopK；所有模式单次候选池上限 200。
- 重排：本次 `usingReRank` 为真（缺省取应用级配置 `usingReRank`，再回落 `RAG_RERANK_ENABLED`）时取融合粗排候选池前 `rerankCandidateNum`（缺省应用级配置，夹紧 10–100）条，调用 `rerankModelId`（缺省应用级配置；为空时按模型服务/模型顺序选择首个启用的 rerank 模型；无可用 rerank 模型则关闭本次重排）的 `POST {base_url}/rerank` 接口，请求体 `{model, query, documents, top_n}`，解析 `results[].index/relevance_score`（0 起始，分数夹紧 0–1，覆盖不足一半或非法响应按 `invalid_response` 处理）。重排分权重为 `rerankWeight`（缺省 1，即只用重排分；<1 时与融合分线性混合），以 `RAG_RERANK_THRESHOLD`（默认 0.8，评测阈值未改）替代融合阈值过滤与 no_hit 判定，引用 `similarity` 记重排分/混合分；超时（`RAG_RERANK_TIMEOUT_MS`，默认 5000ms）/上游失败/非法响应/模型不可用回落融合分（排序、阈值与未开启时一致）并记 `retrieval.rerank_fallback`；重排调用记 `usage_events`。
- 复合题拆解：`RAG_QUERY_DECOMPOSITION_ENABLED=true`（默认）时，检索前由确定性规则（`src/lib/retrieval/query_plan.ts`，不调模型）判定单跳/复合：仅当问题含 ≥2 个带疑问词的独立子句时拆为最多 4 个去重子查询（引号/括号内分隔符不切，顿号/和/分别等单句枚举不拆）；复合题把原句与子查询一次批量向量化、关键词与向量各路并行检索后按 `chunk_id` 合并（关键词/向量分取最大）再融合，重排仍以原句打分；单跳题检索路径不变。响应体结构不变，`retrieval.search` 日志记 `query_type/query_classification/sub_query_count/retrieval_query_count`。
- 降级：仅 `hybrid` 在 Embedding 未配置（知识库 `embedding_model_id` 为空返回带指引的 `MODEL_NOT_CONFIGURED`）、配置无效（`MODEL_CONFIG_INVALID`）或不可用（`MODEL_UNAVAILABLE`）且非取消时降级为关键词检索，记录 `retrieval.embedding_fallback` 告警日志，响应 `search_mode='keyword'`、`degraded=true`；`vector` 不降级，取消不降级。`keyword` 模式完全不调用 Embedding。未开启重排时不调用重排模型；搜索路由在 `usingExtensionQuery=true` 且 `extensionBg` 非空时调用问题优化模型（`extensionModelId` 缺省由 `ModelGateway.resolveChatModel` 自动选模，3 秒超时/失败回落原句；`extensionBg` 为空不调用），查询测试日志记 `rewritten_query`；`answer_type=no_hit` 表示应跳过对话模型，由会话问答沿用该结果与固定资料不足文案。
- 响应：`answer_type`（`rag`/`no_hit`）、`search_mode`（实际执行模式）、`degraded`、`top_k`、`threshold`（本次生效阈值：重排生效时为重排分阈值，否则为融合/相似度阈值）、`limit`（本次生效最大 token 引用上限）、`hit_count`、`latency_ms`、`citations`、`rerank_applied`、`query_optimized`、`rewritten_query`。每条引用含 `kb_id`、`document_id`、`chunk_id`、`document_name`、`chunk_index`、`similarity`（最终分数四舍五入 6 位）、`text`（受 `limit` 预算裁剪）、`metadata`、`document_deleted=false`；无命中返回 `answer_type=no_hit`、`hit_count=0`、`citations=[]`，仍写入一条检索日志。
- 检索日志：`GET /api/v1/retrieval-logs` 要求登录，只按 `user_id=当前用户` 且 `session_id IS NULL` 查询（仅知识库搜索测试历史，不混入带会话/run 的问答检索日志），按 `created_at DESC, id DESC` 使用标准分页（默认 20、最大 100，非法 `page`/`page_size` 返回 `VALIDATION_FAILED`）。每条返回 `id`、`query`（用户原句）、`rewritten_query`（问题优化/改写后实际检索句，未改写为 null）、`kb_ids`（实际有效本人 active 知识库 ID）、`search_mode`（实际模式）、`top_k`、`threshold`（实际生效阈值）、`hit_count`、`min_score`/`max_score`（无命中为 null）、`latency_ms`、`rerank_enabled`（本次是否实际应用重排，未开启或回落为 false）、`sources`（仅引用摘要，不含 `text` 正文快照）、`created_at`。只有成功完成并持久化日志的检索会写表；认证/校验/归属/Embedding 失败不写假日志。用户自助检索与日志查看不写 `audit_logs`。
- 本接口复用既有错误码 `VALIDATION_FAILED`、`UNAUTHENTICATED`、`FORBIDDEN`、`KB_NOT_FOUND`、`MODEL_NOT_CONFIGURED`、`MODEL_UNAVAILABLE`，不新增错误码；结构化日志事件与字段见 `docs/platform/architecture.md`。

#### 8.1 模型服务接口

- 所有模型写接口（`POST/PATCH/DELETE`）要求登录并校验显式同源 `Origin` / `Sec-Fetch-Site`；请求体严格拒绝未知字段，`provider_key` 归一为小写并匹配 `^[a-z0-9][a-z0-9_-]*$`。服务商端点采用多端点模型（迁移 `0030`）：`POST /model-services` 与 `PATCH /model-services/{id}` 通过 `endpoints[]`（`type` ∈ `openai-chat/openai-responses/anthropic/gemini/image-gen/image-edit`、`base_url`、`is_default_chat`，更新时可带 `id`）提交，端点 `base_url` 仅允许 `http/https`、拒绝用户名密码/查询串/片段并去除末尾斜杠（最长 500 字符）；旧 `base_url` 字段保留为兼容入参（等价于一条 `openai-chat` 默认对话端点；PATCH 时更新默认对话端点），与 `endpoints` 同时出现返回 400 `MODEL_CONFIG_INVALID`；不再接受并已移除对用户开放的「接口类型」字段；模型 Key 为 8–512 个非空白字符。
- 响应只返回 `api_key_last4`（密钥列表/详情同时返回可选 `label`）；`api_key_ciphertext` 永不返回。密文使用 AES-256-GCM `v1.<iv>.<tag>.<ciphertext>`（base64url，12 字节随机 IV、16 字节 tag，AAD 固定 `ragbase:model_api_key:v1`），任何格式/主密钥/篡改失败统一映射 `ENCRYPTION_FAILED` 且不记录明文。完整密钥仅由显式 `POST /model-services/{id}/keys/{keyId}/reveal` 在同源 Origin 校验通过后解密返回，响应 `cache-control: no-store`，写 `model.api_key_reveal` 审计但不记录完整密钥；列表、详情、日志与错误均不回显完整值或密文。
- 多 API 密钥：`GET/POST /model-services/{id}/keys` 与 `PATCH/DELETE /model-services/{id}/keys/{keyId}` 管理每个服务商最多 10 把密钥（新密钥默认启用；`label` 去首尾空白后 1–64 字符，空串/全空白归一为 `null`）。同一服务商内重复密钥返回 `409 CONFLICT`（该密钥已存在）；停用或删除最后一把启用密钥返回 `400 MODEL_CONFIG_INVALID`（至少保留一把启用的密钥）。`PATCH` 可在同一条记录上更新 `enabled`/`label`/`api_key`（改值原地替换密文与尾号，不新增行，不改变启用状态），并写 `model.api_key_update` 审计（`operation=enabled 变更/update_label/rotate`，不含密钥）。
- 密钥检查：`POST /model-services/{id}/keys/{keyId}/check` 与 `POST /model-services/{id}/keys/check-all` 复用默认对话端点与连接测试脱敏口径（单次上游探测、不自动重试；chat 探测优先取该服务商首个启用 chat 模型名，否则用 `ping`；无默认对话端点返回 HTTP 200 `ok=false` 且 `error_code=MODEL_CONFIG_INVALID`；解密失败返回 `ENCRYPTION_FAILED` 固定脱敏文案）。单条与全部检查均不写 `last_test_*`、不落库、不写审计；`check-all` 按密钥列表顺序包含停用密钥，无密钥返回 `400 MODEL_CONFIG_INVALID`。
- 服务商/模型列表只返回当前用户未删除记录；服务商数量上限 20、模型上限 100，超限返回 `QUOTA_EXCEEDED`（`details={resource,limit,used}`）；同用户 `(provider_key, 默认对话端点地址)` 与同服务商 `(name, model_type)` 仅在未删除记录中唯一，重复返回 `CONFLICT`。
- 删除/停用约束：服务商停用或其下任一模型被未删除知识库 `embedding_model_id` 或 `settings.dataset_text_model_id`/`settings.dataset_image_model_id` 引用时返回 `409 MODEL_IN_USE`（`details` 含 `knowledge_base_ids` 与 `retrieval_settings`）；模型改为禁用同样检查引用；仅改名/编辑 capabilities 不受引用限制。更换知识库的模型配置或删除被引用的知识库后再执行删除/停用。
- 默认选模：账户级默认模型绑定已下线（`/model-bindings` 与 `model_bindings` 表已删除）。对话、知识库文本理解等需要缺省对话模型的场景统一使用确定性自动选模 helper：按服务商创建时间/ID、模型创建时间/ID 排序，取首个启用服务商下首个启用且匹配类型的模型；无可用模型返回带 `guide_path=/ai-services` 的 `503 MODEL_NOT_CONFIGURED`。
- 端点路由：拉取模型 `POST /model-services/{id}/fetch-models` 固定走 `openai-chat` 端点（`GET {base_url}/models`）；连接测试与运行期调用按模型类型路由——对话/图片理解走默认对话端点，嵌入/重排走 `openai-chat` 端点；当前里程碑仅 `openai-chat` 已接入协议适配，所选端点为其它类型时直接返回明确错误（`MODEL_CONFIG_INVALID`，文案含「端点暂未接入协议适配」）且不回落到其它端点；服务商缺失所需端点同样返回 `MODEL_CONFIG_INVALID`。
- 连接测试 `POST /model-services/{id}/test` 为单次上游探测（不自动重试，默认总预算 30 秒；对话走 `/chat/completions`、Embedding 走 `/embeddings` 并校验 2048 维、Rerank 走 `/rerank` 发送 `query=ping`、`documents=[ping]`、`top_n=1` 并校验 `results` 的 `index`/`relevance_score`），对上游 HTTP 错误、超时、网络错误、非法响应与维度错误统一以 HTTP 200 返回 `ok=false`、固定脱敏中文 `message` 和 `error_code`，并持久化 `last_test_status`/`last_test_at`/`last_test_error`（≤500 字符）；上游业务失败不等于 API 调用失败。
- 首次登录预设初始化：仅首次邮箱验证成功且用户不存在任何 `model_services`（含软删除）时，在登录事务提交后以独立事务按环境变量创建默认服务商/模型（不再创建账户级绑定）；预设四项（provider/base_url/model/key）不齐不创建，缺项不生成假模型；共享同一 provider+归一 Base URL 的预设要求 API Key 一致（启动配置校验阻塞）；初始化异常仅记录 `model.preset_init` 失败日志，不阻断登录，页面按未配置处理。

#### 8.5 反馈、用量与通用设置接口（旧长期记忆已移除）

- 通用设置 `GET /api/v1/settings/general` 要求登录，缺省返回 `theme=light`、`font_size=14`、`send_mode=enter`、`accent=blue`、`reduce_motion=false`，缺失设置行时自动补齐默认值；`PATCH` 要求登录与显式同源 `Origin`/`Sec-Fetch-Site`，请求体为严格部分更新（`additionalProperties=false`、至少一个字段），未知字段或任一非法值返回 `400 VALIDATION_FAILED` 且不产生部分写入；服务端在同一事务内以单条更新原子保存，失败保留原值。`accent` 仅允许 `indigo/blue/teal/violet/rose`，`font_size` 整数 12–20；设置中心起 `theme` 追加 `system` 并新增 `language`（`zh-CN/zh-TW/en-US`）与 `timezone`（锁定原型时区清单内的 IANA 值，迁移 `0025_settings_preferences_fields`）。
- 应用级检索配置 `GET/PATCH /api/v1/settings/retrieval` 仅作为后端接口（锁定原型设置中心仅 account/preferences/data 三页，无检索页入口，不新增 `/settings/retrieval` 页面/路由/导航/预览参数；检索入口登记为原型外缺口待人类确认）。登录后 `GET` 返回 11 项 FastGPT 对齐字段：`searchMode`、`embeddingWeight`、`usingReRank`、`rerankModelId`、`rerankWeight`、`rerankCandidateNum`、`similarity`、`limit`、`usingExtensionQuery`、`extensionModelId`、`extensionBg`。
  - 默认值回落：用户无配置行时全部字段回落 `config.rag`——`searchMode=mixed`、`embeddingWeight=RAG_HYBRID_VECTOR_WEIGHT`（0.65，夹紧 0.1–0.9）、`usingReRank=RAG_RERANK_ENABLED`（false）、`rerankModelId=null`、`rerankWeight=1`、`rerankCandidateNum=RAG_RERANK_CANDIDATE_LIMIT`（20，夹紧 10–100）、`similarity=RAG_SIMILARITY_THRESHOLD`（0.35）、`limit=5000`（最大 token 引用上限）、`usingExtensionQuery=RAG_QUERY_REWRITE_ENABLED`（true）、`extensionModelId=null`、`extensionBg=""`。
  - `PATCH` 校验：要求登录与显式同源 Origin，严格部分更新（至少一字段、未知字段整体 400 `VALIDATION_FAILED`）；`embeddingWeight` 0.1–0.9、`rerankWeight` 0.1–1、`rerankCandidateNum` 整数 10–100、`similarity` 0–1、`limit` 整数 100–20000、`extensionBg` ≤2000 字符；`rerankModelId` 仅可设 `null` 或已启用的 rerank 模型，`extensionModelId` 仅可设 `null` 或已启用的 chat 模型（不存在/非本人 404 `MODEL_NOT_FOUND`，类型或状态不符 400 `MODEL_CONFIG_INVALID`）；同一事务原子保存。
  - 引用保护：被检索配置 `rerankModelId`/`extensionModelId` 引用的模型停用或删除返回 409 `MODEL_IN_USE`，`GET /models/{id}/references` 与 `GET /model-services/{id}/references` 返回 `retrieval_settings.{rerank_model,extension_model}`。
- 资料页资料读取走服务端会话，`PATCH /api/v1/settings/profile` 要求登录与显式同源 Origin、严格请求体至少含 `display_name`（去空白 1–40 字符）或 `avatar`（`null` 清空，或 PNG/JPEG/WebP base64 data URL 且解码 ≤5 MB）之一，返回 `AccountProfile`；`POST /api/v1/auth/password` 同源写入当前用户 credential 密码，已有密码时必须校验 `current_password`（错误 `AUTH_INVALID_CREDENTIALS`），新密码遵循共享密码策略（不合规 `PASSWORD_POLICY_VIOLATION`）。
- 长期记忆（已移除）：原 `GET/POST /api/v1/memories`、`PATCH/DELETE /api/v1/memories/{id}` 与 `GET/PATCH /api/v1/memory-settings` 及会话提示词注入（`<long_term_memory>`）已随功能体系 §9 移出个人版，契约与代码待清理；不再作为当前能力。
- 回答反馈：`POST /api/v1/chat/runs/{id}/feedback` 要求登录与显式同源 Origin，仅允许当前用户自己的 run（跨用户/不存在/非 UUID 统一 `404 CHAT_RUN_NOT_FOUND` 或参数 400），服务端复制 run 的 `question`/`answer` 作为快照；`rating` 为 `up/down`，`note` 可选、去首尾空白后 ≤1000 字符（空白归一为 null），`status` 固定为 `pending`，请求体出现 `status` 等未知字段返回 400。`GET /api/v1/feedbacks` 仅返回当前用户反馈，按 `created_at DESC, id DESC` 标准分页（默认 20、最大 100）。`PATCH /api/v1/feedbacks/{id}` 请求体严格只允许 `note`，允许空字符串清除为 null；跨用户或不存在返回 `404 FEEDBACK_NOT_FOUND`，`rating`/`status` 保持不变。
- 用量摘要：`GET /api/v1/usage/summary?window=24h|7d|30d` 要求登录，缺省 `7d`（非法值 400），仅聚合当前用户 `usage_events` 的滚动窗口数据；`requests` 包含成功和失败调用，`prompt_tokens/completion_tokens/reasoning_tokens/estimated_cost` 为合计，`avg_latency_ms` 仅平均非空 `latency_ms`（无记录为 0），`error_rate=failed/requests`（无请求为 0）；返回比例保留 4 位小数、延迟 2 位、成本 6 位；`breakdown` 按 `operation + model_name` 聚合调用次数、输入/输出 Token 与最近调用时间（同一用户与窗口，按最近调用时间倒序，无调用为空数组）。`GET /api/v1/retrieval-logs` 继续强制按 `user_id=当前用户` 过滤，用量与检索日志均不提供跨用户或管理员接口。
- 本组接口不新增数据库迁移与第三方依赖；反馈新增错误码 `FEEDBACK_NOT_FOUND`；`QUOTA_MAX_MEMORIES` 与 `MEMORY_*` 错误码属已移除长期记忆的遗留配置/码表，待清理；其余复用既有错误码。用户自助反馈、用量与设置操作不写 `audit_logs`，结构化日志不记录反馈备注、问题/回答或用量明细行。

#### 8.6 备份导出/导入与账号注销接口

- 备份任务：`GET /api/v1/backups` 仅返回当前用户任务并按 `created_at DESC, id DESC` 标准分页；`POST /api/v1/backups` 要求登录、显式同源 Origin、严格 JSON（`encryption=none|aes256gcm`、`password` 8–256 位、`include_trash` 默认 false，未知字段 400），支持 `Idempotency-Key` 24 小时幂等；同一用户存在 `queued/running` 任务时返回 `409 BACKUP_IN_PROGRESS`（同键同内容重放原任务，同键异内容 `409 IDEMPOTENCY_CONFLICT`），弱密码返回 `400 BACKUP_PASSWORD_WEAK`。任务通过 BullMQ `ragbase-backup` + 真实 Worker 异步执行，终态清除暂存密码密文与错误详情；`GET /api/v1/backups/{id}` 跨用户统一 `404 BACKUP_NOT_FOUND`，仅成功导出任务返回 900 秒签名下载地址。
- 备份下载：`GET /api/v1/backups/{id}/download?exp=&sig=` 无需 Cookie，仅校验绑定 `jobId+exp` 的 HMAC-SHA256 短期签名（非法/过期/篡改 `403 FORBIDDEN`），成功流式返回 attachment JSON 且 `cache-control: private, no-store`；任务不存在/非成功导出 `404 BACKUP_NOT_FOUND`，非法 ID `400 VALIDATION_FAILED`。下载链接与密码不写日志。
- 备份内容与加密：标准备份是 `ragbase-backup` v2 JSON，仅含个人设置 `user_settings`；`include_trash=true` 时额外含 `data.trash`（已删知识库及其文件夹/资料/分块、活跃知识库下的顶层已删资料及分块、已删会话与 run，带完整可恢复内容；不含 `deleting` 知识库）。明确不包含活跃知识库/资料/会话、模型服务与 API Key、向量、OSS 原始文件、Cookie、SMTP 配置、用量与审计（旧长期记忆已移除）。加密信封使用 PBKDF2-HMAC-SHA256 600,000 次（16B salt）+ AES-256-GCM（12B IV、16B tag、32B key、AAD `ragbase:backup:v2`）。
- 备份导入：`POST /api/v1/backups/import` 为 multipart 严格字段 `file`/`password`/`overwrite`，`overwrite` 必须为字符串 `"true"`，文件最大 50MB；只接受 v2，旧版 v1 全量备份（已移除）按 `422 BACKUP_INVALID_FILE` 拒绝；路由先同步解析/验密校验（错密码 `400 BACKUP_DECRYPT_FAILED`，损坏/版本不支持 `422 BACKUP_INVALID_FILE`），不创建任务也不触碰数据；通过后以 `Idempotency-Key` 创建异步任务并私有暂存文件。Worker 在单事务内锁用户，仅替换个人设置；`data.trash` 存在时替换当前回收站（为旧回收站资料写 `cleanup_jobs` 并清理旧条目），导入的回收站条目生成新 UUID 并以已删除状态写回，分块统一 `index_status=stale` 且不写向量，run `model_id=null`；活跃知识库、资料、会话、模型服务/API Key、用量与审计完全不受影响（旧长期记忆已移除）。顶层已删资料的所属活跃知识库若不在目标账号，按来源知识库名重建同名活跃知识库作为容器（同名复用），导入容器 `embedding_model_id=null`；不会自动重建索引，需用户选择嵌入模型后再恢复/重建。事务失败整体回滚并记录异步 `BACKUP_IMPORT_FAILED`，并清理临时导入对象。
- 账号注销：`POST /api/v1/account/delete` 要求登录、显式同源 Origin 与严格 `{code}`（6 位数字），仅接受 `delete_account` 用途验证码；错误码 `400 ACCOUNT_DELETE_CONFIRMATION_INVALID`（先独立事务消耗验证码，若后续删除事务失败需重新获取码）。成功后 204 并清除 `session`/`__Secure-session` Cookie；旧会话后续访问 401；用户行改为 `deleted`、`email=deleted+<id>@deleted.invalid`、清空展示名/头像/邮箱验证字段；会话、认证账号、登录/注销验证码、会话与 run、反馈、检索日志、设置、用量事件（旧长期记忆已移除，遗留表待清理）、幂等账本、模型服务/模型、备份任务及对象均清理；知识库置 `deleting` 并创建 `cleanup_jobs(knowledge_base)` 异步清理；写审计 `account.delete`（仅计数字段，不记对象 key/正文）。

#### 8.7 资料详情 DTO 扩展

`DocumentDto` 新增 `parse_config`（对象，资料当前解析/分块参数）与 `raw_text_length`（整数）；`GET /api/v1/documents/{id}` 的详情响应额外包含 `raw_text`（字符串或 null，自定义文本资料保留的原始文本，其他来源无安全原文时为 null；仍不返回私有 `oss_key`）。其他列表/写接口响应不返回 `raw_text`。分块编辑、重建参数校验与幂等语义沿用既有接口，不新增路由/错误码/迁移。

`GET /api/v1/documents/{id}/chunks` 支持服务端分页与关键词搜索：查询参数 `q`（trim 后最多 80 字符，按分块正文或 ID 不区分大小写包含匹配）与 `focus_chunk_id`（UUID，深链定位目标分块所在页）；响应顶层返回 `total`（当前筛选下真实总数，等于 `pagination.total`）与 `truncated`（`total > 2000` 时仅前 2000 条分块可翻页访问，页面需明确提示已截断并引导搜索缩小范围），`index_total` 仍为资料全量补充索引数。

#### 8.8 资料标签筛选与批量标签下线

`GET /api/v1/knowledge-bases/{kbId}/documents` 与 `GET /api/v1/documents` 的 `tag` 查询参数已删除，传入按未知参数忽略；`POST /api/v1/documents/batch` 仅支持 `delete`/`move`，`add_tags`/`remove_tags` 动作与 `tags` 字段按严格 schema 返回 400 `VALIDATION_FAILED`。单条 `PATCH /api/v1/documents/{id}` 的 `tags` 编辑保留。

#### 8.9 知识库收尾：测试历史删除、批量下载原文与分块计数

- 测试历史单条删除（对齐 FastGPT `TestHistories.tsx` hover 删除）：新增 `DELETE /api/v1/retrieval-logs/{id}`，要求登录并携带显式同源 Origin/Sec-Fetch-Site；仅允许删除当前用户且 `session_id IS NULL` 的独立搜索测试历史（物理删除），带会话的问答检索日志、不存在、已删除或属于他人的记录统一 `404 RETRIEVAL_LOG_NOT_FOUND`。前端历史条目新增 `.hdel` 删除按钮（`trash` 图标、`title="删除记录"`，阻止冒泡不触发行选中），删除当前选中条目时清空选中结果并回退到有效页；成功响应 `{id, deleted: true}`。
- 批量下载原文（对齐 FastGPT `batch_download` 与归档下载口径）：`POST /api/v1/documents/batch-download` 以 `ids`（1–100 个不重复 UUID，须同一 active 知识库且均有原文文件）签发 60 秒一次性凭证 `{ticket, expires_at}`（Redis 存储、绑定当前用户、GET+DEL 原子消费）；`GET /api/v1/documents/batch-download?ticket=...` 返回 `application/zip`（Content-Disposition `<知识库名>_<yyyyMMdd_HHmm>.zip`），ZIP 按知识库名与文件夹层级建目录，同名文件按 `(1)` 递增去重；跨知识库 `400 VALIDATION_FAILED`，无原文文件 `400 ARCHIVE_INVALID_FILE`，超过 100 份/200 MiB `413 ARCHIVE_LIMIT_EXCEEDED`，凭证失效 `410 ARCHIVE_INVALID_TICKET`，Redis/对象存储不可用 `503 ARCHIVE_UNAVAILABLE`。锁定原型中的 XLSX 导出仅为无后端示意，实际实现以本接口原文归档 ZIP 为准。
- 分块卡片计数（对齐锁定原型与 FastGPT `DataCard` 字数口径）：`Chunk` DTO 新增 `token_count`（整数或 null，读取 `chunks.token_count` 真实字段）；分块卡片左下移除 `file-text` 图标，改为字符数文案「N 字」（Unicode 码点统计，`Array.from(text).length`），仅当 `token_count` 为非负整数真实值时才追加「· M tokens」；缺失/非法值不显示 token。

### 9. 版本兼容与废弃

- `/api/v1` 内新增可选字段属于向后兼容；删除字段、修改字段含义、收紧校验或改变错误码属于破坏性变更，必须升级版本或提供迁移窗口。
- 枚举新增值前必须确认前端与旧客户端可容忍未知值；不能把未知枚举当成功。
- 废弃接口需在 OpenAPI 标记 `deprecated: true`、本文件记录替代路径与移除日期，并至少保留一个发布周期；期间继续修复安全问题。
- 禁止在未更新契约的情况下通过环境变量或前端逻辑改变接口语义。

### 10. 测试与评审清单

- [ ] OpenAPI 可解析，路径/字段/错误引用与实现一致。
- [ ] 新增错误码已写入本目录，未使用临时字符串。
- [ ] 越权访问返回 404/403 且无数据泄露；管理员接口有服务端角色校验。
- [ ] 请求校验覆盖成功、失败、边界、恶意输入。
- [ ] 幂等键、并发冲突、限流和重试语义有测试。
- [ ] SSE 顺序、取消、失败和 `[DONE]` 有测试，无代理缓冲配置验证。
- [ ] 错误响应无堆栈、SQL、密钥或完整隐私内容；`request_id` 一致。
- [ ] 兼容性变化已记录并通知相关页面/任务。

## 2026-12-29 批次 11（P12–P15）：服务端排序、知识库搜索配置生效、检索日志过滤

- 列表服务端排序：`GET /api/v1/knowledge-bases`、`GET /api/v1/knowledge-bases/{kbId}/documents`、`GET /api/v1/documents` 新增可选查询参数 `sort`，取值 `updated_desc`（缺省）/ `updated_asc` / `created_desc` / `created_asc` / `name_asc` / `name_desc`，非法值返回 `400 VALIDATION_FAILED`；分页仍为 `page`/`page_size`，响应 `pagination` 携带 `total` 与 `has_more`。前端知识库列表与资料列表按 20 条/页请求服务端分页与排序，不再本地排序。
- ~~`POST /api/v1/knowledge-bases/{kbId}/search` 缺省值优先读取知识库 `settings.search`~~（已由 2027-01-01 B22C/T68 取代，见 §8.4）（原型 camelCase 字段：`searchMode` local/embedding/mixed、`limit`、`similarity`、`usingReRank`、`embeddingWeight`、`rerankCandidateNum`、`rerankWeight`、`usingQueryOptimize`、`queryOptimizeBg`），未保存时回落服务端 `RAG_*` 配置；请求体显式 `top_k`/`threshold`/`search_mode` 仍可覆盖。`embeddingWeight` 映射向量权重、`1 - embeddingWeight` 映射关键词权重；`rerankWeight`（0.1–1，缺省 1）为最终得分中重排分权重，剩余权重给融合分。`usingQueryOptimize=true` 且 `queryOptimizeBg` 非空时，先调用确定性自动选出的对话模型补全问题（3 秒超时，失败回落原句）。响应新增 `rerank_applied`（是否实际应用重排）、`query_optimized`（问题优化是否生效）、`rewritten_query`（实际检索句或 null）。检索测试页只提交 `query`，保存「知识库搜索配置」后默认检索链路即按新配置执行。
- `GET /api/v1/retrieval-logs` 新增可选查询参数 `kb_id`（UUID），仅返回 `kb_ids` 包含该知识库的检索日志；非法 UUID 返回 `400 VALIDATION_FAILED`。检索测试「测试历史」改为读取该接口（8 条/页，带加载/空/错误态与分页），刷新页面后历史仍在；历史记录不含分块正文快照。


## 2026-12-29 批次 10（T44/T46）：索引增强、检索去重与质量分、回答置信度、索引版本回溯、切分规则扩展

- 索引增强（T44）：`RAG_INDEX_ENRICHMENT_ENABLED`（默认 `true`）且导入参数 `auto_indexes=true`（默认改为 `true`）时，入库为每个分块生成 1 条摘要与最多 3 条潜在问题并向量化写入独立索引行（`chunk_index>=100000`，`metadata` 含 `auto_index_kind=summary|question`、`auto_index_source_chunk=源分块序号`）。单分块生成或向量化失败仅降级跳过并记 `import.index_enrichment_failed` 告警，不阻断主入库；全部完成后记 `import.index_enrichment` 统计。检索命中索引行时仅在源分块自身通过阈值的前提下折算为源分块的排序增强分（索引行不参与阈值准入），再参与排序与引用（不把模型生成的问题/摘要当引用正文），源分块已删除/禁用则丢弃该命中。
- 检索去重与质量分（T46 7.2.2 d）：融合排序与重排候选池按正文归一化重复度去重（整串相等、长文本相互包含或字符 3-gram 包含度 ≥ 0.90 视为重复，保留排序靠前者），重复分块不再占 TopK；`retrieval.search` 日志新增 `deduped_count`、`auto_index_hit_count`。引用与检索日志 `sources` 新增 `quality_score`（0–1：`0.80×相关度分 + 0.12×来源结构完整度 + 0.08×关键词/向量双路一致性`）与 `matched_via`（`chunk`/`auto_index_question`/`auto_index_summary`）；历史日志缺字段时分别回退 `similarity` 与 `chunk`。
- 回答置信度（T46 7.4.2 b）：`chat_runs.confidence_json` 持久化，`ChatRun.confidence` 与 SSE `done` 事件 `confidence` 返回 `{level, score, reason, notice}`；`score = 前 3 条引用的 (0.75×similarity + 0.25×quality_score) 均值 × 引用接地系数（正文含有效 [n] 记 1，否则 0.85）`，`>=0.80 high`、`>=0.60 medium`、其余 `low`；直答/无命中/无引用为 `none`。`low` 时在回答正文末尾追加固定用户可见提示并随 `delta` 帧下发，不静默当正常答案。
- ~~索引版本回溯（T46 6.5.4 b）：新增 `GET /api/v1/documents/{id}/index-versions` 与 `POST /api/v1/documents/{id}/index-versions/{version}/restore`~~（已移除：2027-01-01 B24D/T82 清理前端无入口且 FastGPT 无对应的未引用路由与服务；`index_versions` 表结构暂留，应用读写引用清零）
- 切分规则扩展（T46 6.3.1 d）：`chunk_split_mode` 新增 `sentence`（按中英文句末标点/换行优先切分再由 chunk_size 兜底）与 `heading`（按 Markdown 标题分节，标题写入 `metadata.heading`，其余来源元数据不丢），需 `chunk_setting_mode=custom` 且触发方式为 `forceChunk` 或正文超过 `chunk_trigger_min_size` 时才分多块（与既有 FastGPT 对齐行为一致）。
- 迁移 `0023_index_enrichment_versions_confidence.sql`；契约新增 `AnswerConfidence`（`IndexVersion`/`IndexVersionList`/`IndexVersionRestoreResult` 已由 2027-01-01 B24D/T82 移除），`Citation` 与 `ChatSseDoneData` 字段扩展。不新增错误码。
