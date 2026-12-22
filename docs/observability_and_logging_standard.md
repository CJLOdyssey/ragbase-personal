# 可观测性与日志规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-22
- 适用：`web`、`worker`、数据库/队列/外部调用、安全审计与告警
- 关联文档：`docs/architecture_and_deployment.md`、`docs/security_privacy_compliance.md`、`docs/api_design_and_error_catalog.md`、`docs/test_acceptance_and_runbook.md`

## 1. 原则

1. 日志用于定位问题、审计和验证业务链路，不是“多打点”；每条日志必须有明确事件和可操作上下文。
2. 结构化优先：使用 Pino JSON 日志；禁止用字符串拼接代替字段，禁止在生产业务代码中使用 `console.log`。
3. 默认最小化敏感信息：不记录密钥、验证码、Cookie、密码、完整资料正文、完整用户问题/回答或原始第三方错误体。
4. 每次请求/任务可关联：`request_id` 贯穿 HTTP、队列、模型调用、错误响应和日志；Worker 记录 `job_id`。
5. 指标标签低基数：禁止把用户 ID、原始路径、问题文本、邮箱等放入指标标签；详细排障使用日志或受控追踪。

## 2. 日志格式与字段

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

## 3. 事件命名与审计

- 审计动作与日志事件统一使用 `<domain>.<action>` 小写点分形式，例如 `site_config.update`、`logo.update`、`key.rotate`、`auth.login`、`auth.logout_all`、`account.delete`、`backup.export_queued`、`backup.import_queued`、`backup.export_succeeded`、`backup.import_failed`、`document.import_failed`。
- 审计事件必须写入数据库 `audit_logs`，字段：`actor_user_id`、`target_user_id`、`action`、`resource_type`、`resource_id`、`metadata_json`、`ip_hash`、`created_at`；`metadata_json` 不得保存密钥/验证码/Cookie/正文。
- 安全与合规审计事件至少包含：登录成功/失败（脱敏）、验证码发送、退出全部设备、管理员配置/Logo/Key 变更、备份导出/导入、账号注销、模型 Key 更新、权限拒绝。
- 业务任务失败（导入/重建/备份/邮件/模型调用）必须记录任务 ID、错误码、重试次数和最终状态，不能只写“失败”。
- 不记录密码、验证码明文、完整 API Key、Cookie、Authorization 头、会话令牌、数据库连接串和完整第三方请求/响应原文。
- 认证后端已落地事件：`auth.otp_send`（脱敏邮箱、用途、成功/失败）、`auth.login`、`auth.logout`、`auth.logout_all`、`http.request`、`http.request_failed`；Pino 日志脱敏路径覆盖 `password`、`passwordHash`、`privateKey`、`apiKey`、`authorization`、`cookie`、`secret`、`token`、`sessionSecret`、`session_token`、`set-cookie`、`smtp_password` 等字段；审计写 `audit_logs` 的事件为 `auth.otp_send`、`auth.login`、`auth.login_failed`、`auth.logout`、`auth.logout_all`，不写验证码、Cookie 或 SMTP 凭据。
- 站点配置与管理员能力已落地日志事件：`site_config.update`、`site_config.logo_upload`、`admin.access_denied`；审计写 `audit_logs` 的事件为 `site_config.update`（PATCH 含 `changed_fields`/`before`/`after`，Logo 上传 `source=logo_upload` 含格式、大小、宽高与存储 key）、`admin.access_denied`（权限拒绝，记录操作者与路由）、`account.suspend` 与 `account.restore`（记录原因、前后状态与撤销会话数）；不记录会话 Cookie 或 OSS 密钥。
- 知识库与文件夹能力已落地日志事件：`knowledge_base.create`、`knowledge_base.update`、`knowledge_base.delete`、`knowledge_base.restore`、`collection.create`、`collection.update`、`collection.delete`；日志记录 `request_id`、`actor_user_id`、`kb_id`/`collection_id`，更新事件仅记录变更字段名 `changed_fields`，不记录知识库名称、描述、settings 内容或文档正文；这些用户自助 CRUD 不写 `audit_logs`，审计表仍保留给认证、安全、管理员与运维事件。
- 资料上传与管理已落地日志事件：`document.upload_accepted`（kb_id、collection_id、duplicate_policy、job_count、skipped_count、format 列表）、`document.upload_idempotent_replay`（idempotency_key 哈希、首 job id）、`document.update`（document_id、changed_fields）、`document.delete`（document_id）、`document.batch`（action、requested_count、updated_count）、`document.upload_cleanup_failed` 与 `document.storage_cleanup_failed`（失败计数、是否存在冲突与原因码）；不记录文件名、正文、SHA-256、签名 URL 或 OSS 密钥；用户自助资料 CRUD 不写 `audit_logs`。
- 导入 Worker 能力已落地日志事件：`import.enqueue_failed`（job_id，入队失败保留 queued）、`import.queue_recovered`（recovered_count）、`import.retry`（actor_user_id、job_id、document_id）、`import.cancel`（actor_user_id、job_id、document_id）、`import.cancel_remove_failed` / `import.cancel_publish_failed`（job_id）、`import.job_retry_scheduled` / `import.job_failed`（request_id、job_id、attempt、retry_count、cause_code、error_code）、`import.job_succeeded`（job_id、document_id、chunk_count、elapsed_ms、request_id）、`import.job_cancelled_observed`（job_id、stage）、`import.job_completed`（job_id、status）、`import.job_bullmq_failed`（job_id、attempts_made、error_name）、`import.job_failure_summary`（job_id、error_name）、`import.worker_error`、`import.unexpected_worker_error`、`import.failure_persist_failed`、`import.queue_recovery_failed`；不记录文件名、原文、分块正文、向量、API Key、Authorization、上游响应体、堆栈或完整异常消息。取消/重试用户操作不写 `audit_logs`。
- 分块与重建能力（T10）日志事件：`document.reindex_queued` / `document.reindex_idempotent_replay`（request_id、actor_user_id、document_id、job_id）、`chunk.edit` / `chunk.edit_queued_rebuild`（request_id、actor_user_id、chunk_id、document_id、changed_fields 仅字段名、previous_index_status、index_status、job_id）、`chunk.rebuild_succeeded`（request_id、job_id、document_id、chunk_id）；沿用 `import.job_failed` / `import.job_retry_scheduled` / `import.job_succeeded` / `import.job_cancelled_observed` 记录重建任务终态，不记录分块正文、标签值、向量或重建快照内容。
- URL 导入能力（T11）日志事件：`document.url_import_accepted` / `document.url_import_idempotent_replay`（request_id、actor_user_id、kb_id、job_count）；沿用 `import.job_retry_scheduled` / `import.job_failed` / `import.job_succeeded` / `import.job_cancelled_observed` 记录抓取任务终态，其中 `error_code` 为 `URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT` 之一，`cause_code` 为内部稳定原因（如 `ip_not_allowed`、`protocol_not_allowed`、`non_html`、`login_required`、`anti_bot`、`response_too_large`、`timeout`、`too_many_redirects`、`dns_failed`、`http_error`）。不记录目标 URL、重定向地址、页面正文、响应头、解析出的 IP 列表、`Idempotency-Key` 原文或底层异常堆栈。
- 回收站与清理能力（T12）日志事件：`trash.restore`（request_id、actor_user_id、resource_type、resource_id）、`trash.purge_accepted`（request_id、actor_user_id、resource_type、resource_id）、`trash.empty_accepted`（request_id、actor_user_id、accepted、cleanup_job_count）、`trash.expiration_sweep`（request_id、scanned_users、expired、counts）、`trash.cleanup_sweep`（request_id、expired、requeued、recovered）、`trash.cleanup_enqueue_failed` / `trash.cleanup_queue_recovered` / `trash.cleanup_requeued_failed`（cleanup_job_id、resource_type、recovered_count/requeued_count）、`trash.cleanup_retry_scheduled` / `trash.cleanup_failed`（request_id、cleanup_job_id、resource_type、attempt、retry_count、error_code、cause_code）、`trash.cleanup_succeeded`（cleanup_job_id、resource_type、request_id、elapsed_ms）、`trash.cleanup_failure_persist_failed`、`trash.cleanup_bullmq_failed`、`trash.cleanup_worker_error`、`trash.cleanup_unexpected_worker_error`、`trash.cleanup_queue_recovery_failed`、`trash.import_job_remove_failed`、`trash.cleanup_worker_started` / `trash.cleanup_worker_stopping`。不记录 `oss_key`、对象内容、资料正文、检索问题、向量、存储签名 URL 或底层异常堆栈；用户自助回收站操作不写 `audit_logs`。
- 模型服务能力已落地日志事件：`model.service_create`、`model.service_update`、`model.service_delete`、`model.create`、`model.update`、`model.delete`、`model.bindings_update`、`model.connection_test`；记录 `request_id`、`actor_user_id`、`service_id`/`model_id`、`provider_key`、`model_type`、`changed_fields` 或 `active_binding_keys`，连接测试仅记录 `ok`、`latency_ms`、`error_code`，不记录 API Key、密文、Authorization、上游响应体或完整 Base URL 查询串。首次登录预设初始化失败仅记录 `model.preset_init`（`status=failed`、`user_id`、`error_code`），不阻断登录；成功初始化不写普通日志。审计写 `audit_logs` 的事件为 `model.api_key_update`（`resource_type=model_service`，`metadata_json.operation=create|rotate|preset_init`、`provider_key`、`ip_hash`），不写密钥或密文；用户自助模型 CRUD/绑定/连接测试不写 `audit_logs`（Key 创建/轮换除外）。
- 混合检索与检索日志能力（T13）日志事件：`retrieval.search`（request_id、actor_user_id、kb_ids 仅有效本人 active 知识库、search_mode 实际模式、requested_mode、degraded、top_k、threshold、hit_count、min_score、max_score、latency_ms、candidate_count、answer_type）、`retrieval.embedding_fallback`（request_id、actor_user_id、requested_mode、fallback_mode=keyword、error_code、kb_count）、`retrieval.embedding_failed`（request_id、actor_user_id、requested_mode、error_code、kb_count）；不记录检索问题文本、分块正文、向量、Embedding 密钥、Authorization 或上游响应体。用户自助检索与查看本人检索日志不写 `audit_logs`；检索问题和引用摘要仅按用户隔离保存在 `retrieval_logs`。
- 会话问答能力日志事件：`chat.session_created`（session_id、kb_count）、`chat.session_updated`（session_id）、`chat.session_deleted`（session_id）、`chat.run_created`（run_id、session_id、kb_count、attachment_count）、`chat.run_replayed`（run_id、session_id）、`chat.run_retried`（source_run_id、run_id、session_id）、`chat.model_retry`（run_id、session_id、binding_key、attempt、delay_ms、error_code）、`chat.provider_fallback`（run_id、session_id、primary_model_id、fallback_model_id、error_code）、`chat.model_not_configured`（run_id、session_id、error_code）、`chat.fallback_config_invalid`（run_id、error_code）、`chat.retrieval_failed`（run_id、session_id、error_code）、`chat.retrieval_no_hit`（run_id、session_id）、`chat.run_completed` / `chat.run_failed` / `chat.run_cancelled`（run_id、session_id、status、answer_type、provider_fallback、error_code、latency_ms）。不记录用户问题原文、回答原文、思考过程正文、检索资料/附件正文、引用快照片段、模型密钥、Authorization、上游响应体或提示词原文；用户自助会话与问答操作不写 `audit_logs`。
- 长期记忆、反馈、用量与设置能力日志：仅在会话提示词实际注入记忆时写 `chat.memory_injected`（`run_id`、`count`）；其余记忆/反馈/设置/用量接口复用统一请求访问日志（请求 ID、方法、路径、状态码、延迟），不新增业务日志事件、不写 `audit_logs`。任何 T15 日志都不得记录记忆正文、反馈备注、问题/回答原文、逐条用量明细、用户设置完整内容、密钥、Authorization 或上游响应体。
- 备份与注销能力（T16）日志事件：`backup.export_queued` / `backup.import_queued`（request_id、actor_user_id、backup_job_id、encryption、include_trash/overwrite）、`backup.export_succeeded` / `backup.import_succeeded`（backup_job_id、file_size_bytes、reindex_requested 等计数字段）、`backup.export_failed` / `backup.import_failed`（backup_job_id、error_code、cause_code）；沿用 `backup.enqueue_failed` / `backup.queue_recovered`（job_id、recovered_count）记录入队失败与补投。审计写 `audit_logs` 的事件为 `account.delete`（resource_type=user，metadata 仅 `revoked_sessions`/`cleanup_jobs`/`cleanup_jobs_enqueued`/`backup_objects_removed` 计数，不记录对象 key 或正文）；备份导出/导入为用户自助异步任务，不写 `audit_logs`。日志与错误响应不得记录备份文件内容、密码/密文、签名 URL、存储 key、用户资料正文、记忆正文、邮箱原值或完整异常消息；备份任务错误只暴露安全错误码与固定中文消息。
- 解析与分块库（T07）不直接写应用日志，而是向调用方抛出 `AppError IMPORT_FAILED`（422，`details.format` 与 `details.reason` 为稳定枚举）；由 T09 Worker 捕获后记录 `import_job` 失败状态与结构化日志（job_id、document_id、format、reason、阶段），不得把文档原文、底层异常消息或堆栈写入用户可见错误或日志正文。

## 4. 请求与任务关联

- HTTP 入口：若客户端提供合法格式的 `X-Request-Id` 可沿用；否则服务端生成不可预测 ID，并在响应头与错误体返回同一值。
- 下游调用：向模型服务商、SMTP、OSS/抓取等调用传递或记录关联 ID（不传递会话 Cookie/密钥）；第三方请求 ID 可作为 `provider_request_id` 记录。
- 队列：入队消息携带 `request_id` 或由任务创建时生成 `job_id`；Worker 日志同时记录 `job_id`、`job_name`、尝试次数与耗时。
- 日志脱敏在输出前完成，禁止先打印再过滤；错误处理器不得把原始异常对象直接序列化给客户端。

## 5. 指标

### 5.1 必需指标

| 领域 | 指标示例 | 标签/备注 |
|---|---|---|
| HTTP | 请求计数、错误计数、P50/P95/P99 延迟 | `route` 为模板、`method`、`status_class`；不含用户 ID/原始 URL |
| 认证 | 验证码发送/失败、登录成功/失败、限流命中 | 脱敏邮箱域或计数，不记录完整邮箱标签 |
| 模型 | 调用次数、错误率、首字延迟、总延迟、Token 输入/输出、估算成本、降级次数 | `provider`、`model`、`type`（chat/embedding）、`fallback` |
| 检索 | 检索次数、命中/无命中率、TopK 分布、耗时 | 不记录问题文本或用户标签 |
| 队列 | 入队/完成/失败数、队列长度、最老任务等待时长、重试次数 | `queue`、`job_name`、`status` |
| 导入/解析 | 成功率、失败错误码分布、处理耗时 | `format`、`status`、`error_code` |
| 备份/清理 | 任务成功/失败、耗时、清理数量 | `kind`、`status` |
| 基础设施 | PostgreSQL/Redis 连接与延迟、磁盘/存储使用率、进程健康 | 低基数 |

### 5.2 使用规则

- 指标名称、标签和单位在实现前写入监控配置/代码注释，避免同义指标重复；变更指标时更新本文档或 `docs/architecture_and_deployment.md`。
- 成本与 Token 统计必须可追溯到 `usage_events` 和模型调用日志；估算口径与真实账单可能不同，应在文档中说明，不承诺精确财务对账。
- 日志/指标不用于存储用户资料正文；长期业务统计写入数据库表中并按保留期限清理。

## 6. 告警（初始阈值）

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

## 7. 留存与清理

- 运维/应用日志保留 30 天（可配置），到期轮转/清理；安全事件日志按事件单独保留。
- 用量与检索日志默认保留 90 天；审计日志至少保留 180 天；验证码相关元数据保留 30 天；以 `docs/security_privacy_compliance.md` 为准。
- 日志清理任务需有测试，清理不能删除未到期审计证据；备份中的日志按备份保留策略处理。
- 日志/监控系统访问权限最小化；生产日志不得公开可访问。

## 8. 验证与检查清单

- [ ] 请求、队列任务和错误响应都有同一个可追踪 `request_id`/`job_id`。
- [ ] 日志字段符合本文档，生产无 `console.log` 和敏感字段。
- [ ] 脱敏测试覆盖 Authorization/Cookie/API Key/验证码/密码/邮箱/问题原文。
- [ ] 关键业务失败有错误码、重试次数和最终状态记录。
- [ ] 审计动作写入 `audit_logs` 且 metadata 无敏感数据。
- [ ] 指标标签无用户 ID/原始路径/问题文本；指标与业务表口径一致。
- [ ] 告警阈值、通知渠道、负责人和 runbook 已配置（上线前）。
- [ ] 日志保留期与清理任务已验证，无无限增长。