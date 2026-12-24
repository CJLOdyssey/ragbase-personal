# 业务规则与状态规范

适用范围：个人版公开网站。所有状态值、计数口径和删除关联以本文件为准；代码枚举必须与此一致。

## 1. 通用规则

- 时间统一存 UTC（PostgreSQL `timestamptz`），前端按用户本地时区展示。
- 所有业务对象归属 `user_id`；创建时由服务端从会话获取，禁止接受客户端传入的 `user_id`。
- 软删除字段：`deleted_at`。未特别说明时，查询默认过滤 `deleted_at IS NULL`。
- 删除知识库时级联逻辑删除其下文件夹、资料、分块、相关导入任务；会话中已生成的历史回答保留，但引用标记显示“原资料已删除”。
- 任何写操作失败不得留下半成品：跨表写入使用事务；异步任务失败保留任务记录和错误原因。
- 重复提交使用幂等键或数据库唯一约束兜底，不能依赖前端防抖。

## 2. 账号与会话

### 2.1 注册、登录与验证码

| 字段/规则 | 规则 |
|---|---|
| 注册 | 开放注册（`AUTH_ALLOWED_EMAILS` 留空）；必须提交注册验证码、邮箱与 12–128 位密码；单事务内创建 `users` 与 `credential` 账号并消费注册码，失败整体回滚；成功后自动登录（`method=register`）；已注册邮箱发码或提交注册返回 `409 EMAIL_ALREADY_REGISTERED` |
| 密码策略 | 12–128 个字符；拒绝控制字符、与邮箱全串或 `@` 前局部相同、常见弱口令；错误返回 `400 PASSWORD_POLICY_VIOLATION`，`details.reason=too_short|too_long|same_as_email|too_common|invalid_characters`；密码使用 Better Auth 加盐哈希，不存明文 |
| 登录方式 | 密码登录（`POST /auth/login/password`）与验证码登录（`POST /auth/verify`）双模式；验证码登录仅限已注册且未注销邮箱，未知邮箱发码/校验返回 `404 AUTH_ACCOUNT_NOT_FOUND`，不自动建号；停用账号密码登录直接 `403 ACCOUNT_SUSPENDED`，验证码登录先验码再 `403` |
| 密码登录限流 | 同邮箱+IP 5 次失败/15 分钟、同 IP 20 次失败/15 分钟；超限 `429 AUTH_LOGIN_RATE_LIMITED` + `Retry-After` + `details.retry_after_seconds`；只对 `AUTH_INVALID_CREDENTIALS` 计失败，成功清理 subject 桶 |
| 验证码用途 | `login`（Better Auth `verifications`）、`register` / `reset_password`（`auth_email_codes`）、`delete_account`（`account_deletion_codes`），用途绑定、不可混用；公开发送请求需显式同源 Origin；`delete_account` 必须已登录且只能发送到当前账号邮箱 |
| 验证码与票据有效期 | 验证码 10 分钟、6 位数字、只存 HMAC 哈希；单码最多 5 次尝试；一次性使用；新码签发撤销同邮箱同用途旧 pending/verified 记录；`auth_email_codes` 记录 30 天后清理（每日清理任务与发送前按邮箱清理） |
| 发送频率 | 发送接口跨用途共用限流：同邮箱 60 秒内最多 1 次、1 小时最多 5 次；同 IP 1 小时最多 20 次；超限 429 + `Retry-After`；SMTP 发送失败返回 `503 AUTH_SMTP_FAILED` 并撤销未送达记录，不伪造成功 |
| 密码重置/修改 | 未登录忘记密码与已登录修改登录密码共用 `/forgot` 两步流程（通用设置提供“修改登录密码”入口 `/forgot?from=settings`）；第一步邮箱验证码校验（未注册/已注销/停用账号不通过且发送仍 204 防枚举，非 active 校验返回 `400 AUTH_CODE_INVALID`），通过后签发 10 分钟、单次有效、绑定 `user_id` 的 `reset_ticket`（HttpOnly/Secure/SameSite=Strict Cookie，库内仅存 SHA-256 与独立 `ticket_expires_at`）；第二步提交新密码，策略错误不消耗票据，成功更新密码哈希、撤销该用户全部会话、清 ticket/session Cookie 并返回 204，不自动登录；票据缺失/无效/过期/已用返回 `400 RESET_TICKET_INVALID`；重置提交失败次数限流同密码登录口径 |
| 登录后闭环 | 退出登录后回 `/login?logout=1` 显示“已退出登录”；注销成功回 `/login?deleted=1` 显示“账号已注销，所有登录会话已失效”；密码重置成功回 `/login?reset=1` 显示“密码已重置，请使用新密码登录”；受保护页面会话失效或 API 401（`/api/v1/auth/*` 除外）回 `/login?next=<当前路径>` |

### 2.2 用户状态与会话

用户状态：`active`（正常）、`suspended`（停用，仅管理员/运维操作）、`deleted`（注销，终态）。

- `active → suspended`：管理员/运维通过受控操作执行，必须撤销该用户全部会话、记录原因与 `audit_logs`；停用用户不能建立新会话。
- `suspended → active`：仅管理员/运维执行并记录审计；恢复后用户可重新登录，原邮箱不变。
- `active → deleted`：用户本人在 `/settings/data` 二次确认并输入 `delete_account` 验证码后立即注销，不设冷静期；用户菜单不新增“退出全部设备”或“注销账号”项。
- `suspended → deleted`：停用用户不能登录自助注销，需通过隐私政策中的联系渠道提交注销请求，由管理员/运维核实后执行，并记录审计；不得因用户停用而拒绝其删除请求。
- 登录校验顺序：验证码登录先校验验证码有效性，再判断账号状态（`deleted`/不存在返回 `404 AUTH_ACCOUNT_NOT_FOUND`；`suspended` 返回 `403 ACCOUNT_SUSPENDED` 且不创建会话）；密码登录先查账号状态（`suspended` 返回 403），再统一校验凭据（错误统一 `401 AUTH_INVALID_CREDENTIALS`）。
- 个人工作区：即当前用户 ID 下的数据命名空间，不单独建立 workspace 表；注册成功或首次登录成功时创建 `user_settings`、`memory_settings`（默认值），并在无模型服务记录时按第 4.2 节初始化模型配置。
- 注销：采用**立即注销**，不设冷静期（避免虚假冷静期和额外状态）。服务端立即撤销全部会话、作废该邮箱未使用的验证码、将用户状态置为 `deleted`、软删除/匿名化个人数据并释放邮箱（将 `users.email` 改写为不可投递的 `deleted+<user_id>@deleted.invalid`，清除 `display_name` 等个人信息，保留最小审计标识）；注册发码前若发现遗留的 `deleted` 占用邮箱，先匿名化释放再继续；确认弹窗必须明确写明“注销后不可恢复”；注销后由异步清理任务清除 OSS 对象和向量。若未来改为冷静期，必须先更新本文档、数据字典、接口和验收用例。
- 会话：Cookie 会话 + 服务端 session 记录；默认有效期 30 天，活跃时滑动续期（剩余不足 7 天时续期至 30 天）；退出登录撤销当前会话；重置密码/注销/管理员停用立即撤销该用户全部会话；`/auth/logout-all` 保留为会话能力接口，但个人版用户菜单不新增“退出全部设备”按钮。

### 2.3 管理员身份

- `ADMIN_EMAILS` 是唯一管理员授权清单；用户登录成功时按 `lower(email)` 同步 `users.role`（在清单内为 `admin`，否则为 `user`），管理员接口每次请求同时校验会话用户 `role=admin` 且邮箱仍在 `ADMIN_EMAILS` 中；从清单移除后下一次管理员请求即失效，无需等待会话过期。
- P0 不提供用户管理后台；`active → suspended`、`suspended → active` 与 `suspended → deleted` 等运维操作只能由已授权管理员通过受控运维脚本执行并写入 `audit_logs`，不得提供绕过审计的数据库手工改状态入口。当前脚本入口：`npm run user:status -- suspend|restore <email> "<reason>"`（同事务状态变更+撤销全部会话+审计；已注销账号不可变更）。

## 3. 知识库、资料与分块

### 3.1 知识库状态

| 状态 | 含义 | 允许动作 |
|---|---|---|
| `active` | 正常可用 | 编辑、导入、检索、删除 |
| `deleted` | 已进入回收站（`deleted_at` 非空），不可检索/编辑 | 恢复、彻底删除 |
| `deleting` | 彻底删除处理中（`deleted_at` 保留，已移出回收站列表），异步清理 OSS、分块和向量 | 不可检索、编辑、恢复；仅等待清理完成或重试清理 |

规则：
- 知识库名称在当前用户未删除（`active`）知识库内唯一（大小写不敏感，去除首尾空格），长度 1–80；列表分页返回 `active` 知识库，按 `updated_at` 降序、`id` 降序稳定排序，`q` 对名称做字面大小写不敏感子串匹配；`deleted`/`deleting` 不在列表返回，详情/编辑/删除对已删除或非本人资源统一返回 `404 KB_NOT_FOUND`。
- 创建与恢复都校验当前用户 `active` 知识库数量不超过 `QUOTA_MAX_KBS`，超过返回 `409 KB_LIMIT_EXCEEDED`；已进入回收站的知识库不占配额，用户可在回收站期间创建同名知识库（名称唯一仅约束 active 行）。
- 文件夹（`collections`）归属唯一知识库与用户：仅所属知识库与文件夹均未删除时可访问，跨用户、跨知识库或已删除统一返回 404；名称去除首尾空白后长度 1–120，在**同一知识库同一父目录**（根目录或相同 `parent_id`）内大小写不敏感唯一，不同父目录允许同名；父文件夹必须为同一知识库内未删除文件夹，移动不能指向自身或后代（返回 `400 VALIDATION_FAILED`）。
- 删除文件夹：软删除该文件夹及其全部后代文件夹，并把该子树内未删除资料的 `collection_id` 移动到被删除文件夹的父目录（若被删除的是根文件夹则置空），资料本身保持未删除且可访问；先前已删除的资料保持原删除状态。删除文件夹不提供单独恢复入口。
- 软删除：`active → deleted`，在一个事务内写入同一个 `deleted_at`，级联软删除其文件夹、未删除资料、未删除分块与未删除导入任务（仅更新 `deleted_at IS NULL` 的行，保留先前已单独软删除子资源的原 `deleted_at`）；回收站保留 30 天。知识库在回收站期间，其级联软删除的资料不单列为可操作回收站条目，也不计入回收站计数；随知识库一起恢复或彻底删除。
- 恢复：仅 `deleted` 可恢复为 `active`（`active`/`deleting` 返回 `409 CONFLICT`）；若用户已有同名的 active 知识库，返回 `409 CONFLICT` 并提示先重命名或删除现有同名知识库；恢复会校验知识库配额；清空知识库 `deleted_at` 并只恢复 `deleted_at` 与知识库被删除时完全相同的级联子资源，先前单独删除的子资源保持删除；恢复时重新校验分块索引，恢复后 `index_status='indexed'` 且 `embedding IS NULL` 的分块标记为 `stale` 并需重建（`pending`/`failed` 等原状态保持不变），不把缺失向量的分块当作可检索。
- 彻底删除：仅允许对 `deleted` 状态执行；事务内将状态置为 `deleting` 并移出回收站列表，随后由 Worker 清理 OSS 对象、分块、向量与关联记录，成功后物理删除知识库及级联记录。清理失败保持 `deleting`、记录日志并按重试策略重试，不得回退为可恢复状态。
- 30 天到期任务对 `deleted`/已软删除且 `deleted_at <= now() - 30 days` 的顶层知识库、资料、会话与长期记忆执行上述彻底删除（知识库置 `deleting` 并建 `cleanup_jobs`，资料物理删库并建 `cleanup_jobs`，会话/记忆物理删除）；重复执行必须幂等，不重复计数或创建活动清理任务。
- `document_count` 统计口径（API 字段同名）：该知识库下未删除的普通资料数量，不包含文件夹；失败资料也计数，但列表单独显示失败状态。`chunk_count` 按 `chunks` 表中 `enabled = true` 且未删除的分块计算。

### 3.2 资料状态

| 状态 | 触发 | 结果 |
|---|---|---|
| `pending` | 导入任务创建 | 等待解析 |
| `processing` | Worker 开始解析 | 禁止重复提交同一资料解析 |
| `indexed` | 解析、分块、Embedding 成功 | 可检索、可查看分块 |
| `failed` | 解析或 Embedding 失败 | 保存 `error_code` / `error_message`，可重试 |

规则：
- 资料导入成功前不展示为 `indexed`；前端不得提前伪造完成。
- 删除资料进入回收站（`deleted_at` 非空）；恢复时若知识库仍在回收站或已为 `deleting`，返回 `409 CONFLICT`，必须先恢复知识库；恢复与资料删除时间戳完全相同的 chunks/import_jobs，若原文件夹已删除则资料回到根目录；恢复后重新校验向量索引，缺失/失效分块标 `stale` 并提示/自动重建。
- 彻底删除资料：事务内物理删除资料、其分块/向量记录与关联 `import_jobs` 记录，同时持久化 `cleanup_jobs` 异步删除 OSS 对象并重试；回收站中不可恢复；重复彻底删除返回 `404 TRASH_ITEM_NOT_FOUND`。
- 同名或相同内容指纹的去重提示：用户选择“跳过 / 覆盖 / 仍要导入”，不静默跳过；内容指纹按原始文件字节或自定义文本 UTF-8 字节计算 SHA-256。去重范围限定为同一未删除知识库内未删除资料及同一批次先前文件（名称大小写不敏感、内容按 SHA-256 相等）：
  - `reject`（默认）：命中重复时整批返回 `409 DOCUMENT_DUPLICATE`，`details.duplicates` 每项包含 `file_index`、`name`、`reasons`（`name`/`content`）、`existing_document_id`（批内重复为 null）与 `existing_name`；不得创建资料/任务，也不得遗留临时对象。
  - `skip`：跳过命中重复的文件，在响应 `skipped` 中返回原因与已有资料 ID/名称，只为其余文件创建资料与任务；被跳过文件不得覆盖已有资料。
  - `keep`：忽略重复继续创建新资料与任务，允许同名同内容并存，但每个文件仍受资料数与存储配额约束。
  - `overwrite`：按文件顺序处理。命中重复时优先选择同名资料（不区分大小写，最早创建），否则选择最早创建的同内容资料作为主记录；主记录就地更新为新文件元数据并置 `pending`，物理删除其旧分块，取消其未完成（queued/running）旧导入任务并创建新 queued 任务，保留原标签/启用状态，未显式传 `collection_id` 时保留原文件夹；同批其他命中重复资料被物理删除（其历史任务 `document_id` 置空），同批内先前新创建的资料被覆盖时复用该资料与任务，避免重复任务。被替换/删除对象的存储清理在事务提交后尽力执行并记录告警，不改变已提交结果的可用性。
- 上传校验：multipart 仅接受 `files`、`collection_id`、`chunk_size`、`chunk_overlap`、`duplicate_policy`；单次 1–`QUOTA_MAX_FILES_PER_IMPORT` 个文件，超限 `409 DOCUMENT_QUOTA_EXCEEDED`；文档超 `QUOTA_MAX_FILE_MB`、图片超 `QUOTA_MAX_IMAGE_MB` 返回 `413 DOCUMENT_TOO_LARGE`；格式白名单为 `pdf/docx/pptx/xlsx/md/txt/csv/json/html/png/jpg/webp/gif`（`.markdown` 归一 `md`、`.htm` 归一 `html`、`.jpeg` 归一 `jpg`），按扩展名 + 服务端魔数/UTF-8 校验，不信任客户端 MIME 与文件名路径，非法返回 `415 DOCUMENT_TYPE_UNSUPPORTED`。文档数量不超过 `QUOTA_MAX_DOCUMENTS`、用户未删除资料原始大小合计不超过 `QUOTA_STORAGE_BYTES`，超限在事务内回滚整批并返回 `409 DOCUMENT_QUOTA_EXCEEDED`。上传成功仅表示已持久化 `pending` 资料与 `queued` 导入任务，不代表解析完成；BullMQ 入队与处理由 T09 Worker 链路落地。
- URL 导入（T11）：`POST /knowledge-bases/{kbId}/documents/import-url` 仅接受 `{urls}`（1–10 个，单项最长 2048 字符，禁止空白/控制字符、重复项、用户名密码、非 http/https 协议、本机/内网/云元数据主机名、单标签主机与字面量私网/保留 IP）；违规返回 `400 VALIDATION_FAILED` 或 `400 URL_FORBIDDEN` 且不创建资料/任务。通过后在同一事务内校验知识库归属、资料数量配额与幂等账本，为每个 URL 创建 `documents(source=url, doc_type=website, format=html, status=pending, size_bytes=0)` 与 `import_jobs(source_type=url, stage=parse, status=queued)`，提交后入队并返回 `202 {jobs}`。URL 抓取由服务端 Worker 完成（不是浏览器跨域）：每跳重定向重新校验协议/凭证/主机、重新解析 DNS 并要求全部答案为公网单播地址，再以一次性 lookup 固定连接该已校验 IP；DNS、重定向与响应体读取共享 15 秒总预算，最多跟随 3 次重定向，响应体（含解压）≤10MB，仅接受 `text/html`/`application/xhtml+xml`。DNS 解析失败、重定向到私网/危险协议、非 HTML、登录墙/反爬页、HTTP 错误、超限与超时分别以 `URL_FORBIDDEN`/`URL_FETCH_FAILED`/`URL_TOO_LARGE`/`URL_TIMEOUT` 记录任务与资料错误；成功时 Worker 用响应字符集解码 HTML、复用受控 HTML 抽取/清洗/分块/Embedding，写 `raw_text`、原始响应字节 `size_bytes`/`content_hash` 与 `mime_type`，资料置 `indexed`。
- 自定义文本导入（T24）：`POST /knowledge-bases/{kbId}/documents/custom-text` 接受 `{name,text}`（名称 trim 1–255、文本 trim 非空，按校验上限拒绝超限），要求 `Idempotency-Key` 与显式 Origin；同一事务内校验知识库归属与资料配额、幂等账本重放/异体冲突、同名或 `content_hash` 重复返回 `DOCUMENT_DUPLICATE`，通过后创建 `documents(source=custom_text, format=txt, status=pending, raw_text=text)` 与 `import_jobs(source_type=custom_text, stage=parse, status=queued)` 并返回 `202` 任务 DTO，提交后入队；入队失败保留 queued 行由恢复扫描补投。Worker 直接消费 `raw_text` 走既有清洗/分块/Embedding 流水线；手动重试复用同一资料与任务并保留 `raw_text` 从解析阶段重跑，取消/失败规则与既有导入任务一致。
- 资料列表：仅返回当前用户所属 active 且未删除知识库内的未删除资料，按 `updated_at DESC, id DESC` 稳定排序，分页默认 20、最大 100；`q` 最长 80 字符，按名称字面 ILIKE 包含匹配（转义 `%/_/!`）；可按 `kb_id`、`collection_id`、`status`、`format`、`tag` 过滤，跨用户过滤得到空列表；知识库维度列表对不存在/非本人知识库统一 `404 KB_NOT_FOUND`，资料详情对不存在/非本人资料统一 `404 DOCUMENT_NOT_FOUND` 且不返回 `oss_key`。
- 资料编辑与批量操作：PATCH 至少提供一个字段（`name`/`collection_id`/`tags`/`is_disabled`），未知字段拒绝；`name` 1–255 字符，`tags` 最多 20 个且每项 1–50 字符并去重；`collection_id` 非空时须为同用户同知识库未删除文件夹，否则 `404 COLLECTION_NOT_FOUND`，null 表示根目录。批量操作 `ids` 为 1–100 个不重复 UUID，任何一项不存在/已删除/属于他人整批 `404 DOCUMENT_NOT_FOUND` 且无部分成功；`move` 要求所有资料与目标文件夹同知识库，否则 `400 VALIDATION_FAILED`；`add_tags` 后超过 20 个标签整批回滚 `400 VALIDATION_FAILED`；`delete` 在一个事务内为资料及其未删除分块、未删除导入任务写入同一 `deleted_at`，对象文件保留供回收站恢复或后续清理。
- 异步创建幂等：上传与 URL 导入接口接受可选 `Idempotency-Key`（1–128 可打印字符），按“用户 + 路由模板 + key”保存首次成功 202 响应（上传含 `jobs` 与 `skipped`，URL 导入含 `jobs`；分块重建含单个 `job`）到 `idempotency_keys`，至少保留 24 小时；相同请求哈希重放原响应且不重复创建资料/任务或写入文件，相同 key 不同请求体返回 `409 IDEMPOTENCY_CONFLICT`，失败响应不写入幂等账本。URL 导入请求哈希覆盖 `kb_id` 与规范化后的 URL 顺序列表。
- 禁用分块（`enabled = false`）不参与检索，但保留在资料详情中；禁用资料（`is_disabled = true`）不参与检索。
- 图片资料默认只存档不参与检索；P0 不启用视觉理解，图片不发送给模型；P1 启用时需单独决策并更新接入规范。

### 3.3 导入任务状态

`queued` → `running` → `succeeded` / `failed` / `cancelled`。批量导入的每个文件各自创建 `import_jobs` 记录，前端按返回的 job 列表汇总部分成功，不把 `partial_success` 作为单任务状态。

- 每个任务记录 `progress`（0–100）、`stage`（upload/parse/clean/chunk/embed/index）、`error_code`、`retry_count`。当前上传导入进度基线：入队 `upload/0` → Worker 领取 `parse/5` → 解析后 `parse/10` → 清洗 `clean/25` → 分块 `chunk/40` → 向量化 `embed/50`（随批次进度推进到 85）→ 写库 `index/90` → 提交 `index/100`。
- 重试口径：每个任务在首次尝试之外最多自动重试 2 次（即最多 3 次尝试；`retry_count` 为 0–2，第 1/2 次失败后分别延迟 500ms/1500ms 再试）；第 3 次仍失败进入 `failed`（`retry_count=2`、`finished_at` 写入、资料置 `failed`），保留原文件和固定安全错误摘要。配置类错误（模型配置非法/未配置）不自动重试并直接失败；`IMPORT_FAILED` 解析/向量化错误默认按上述最多 3 次尝试。上传/解析/重建任务失败对用户记录 `error_code=IMPORT_FAILED`；URL 抓取按原因记录 `URL_FORBIDDEN`（不可重试）、`URL_FETCH_FAILED`（非 HTML/登录墙/反爬/4xx 不重试，网络/5xx/重定向过多/读取失败可重试）、`URL_TOO_LARGE`（不可重试）或 `URL_TIMEOUT`（可重试）。底层原因仅作为安全摘要/结构化日志原因码，不暴露原文、堆栈、Key 或上游响应体。
- 图片资料：仅私有存档，不进入解析/Embedding；Worker 领取后直接成功结束（`stage=index`、`progress=100`、资料 `indexed`、`chunk_count=0`），不伪造 OCR 或文本分块。
- 手动重试：仅 `failed` 或 `cancelled` 任务可重试，其他状态返回 `IMPORT_NOT_RETRYABLE`；重试时在同一事务内将同一任务重置为 `queued`、`progress=0`、`retry_count=0`、清空错误与起止时间，复用原 `document_id` 与来源（上传为原始文件、URL 为原 `source_ref`、自定义文本为原 `raw_text`；若首次导入取消时资料已软删，则恢复同一资料为 `pending` 并清理旧 chunks），上传任务 `stage=upload`、URL 导入任务 `stage=parse`、重建任务按快照取 `parse`/`embed`，提交后替换旧 BullMQ 任务记录并重新入队，不新建重复资料。
- 任务取消：仅 `queued` 或 `running` 且在 `index` 阶段提交前生效；`succeeded` / `failed` 不可取消，否则返回 `IMPORT_NOT_CANCELLABLE`。取消后先中止上游请求（包括进行中的 URL 抓取），再回滚/丢弃未提交的部分数据：首次导入（`source_type=upload` 或 `url`）对尚未 `indexed` 的资料及未删除 chunks 软删除（保留任务、资料行与原来源供手动重试，检索不可见）；重建索引（T10）恢复原分块的原状态；任务置 `cancelled`，不得留下可检索的半成品。
- 入队与恢复：上传/重试/恢复在数据库事务提交后入队；队列/Redis 不可用返回 `503 QUEUE_UNAVAILABLE`，但已持久化的 `documents(pending)` 与 `import_jobs(queued)` 保留，随后由恢复扫描（Worker 启动时及每 30s 扫描超过 5s 未更新的 queued 行，必要时替换旧 BullMQ 完成/失败记录）补投。重复投递通过任务状态检查幂等跳过已终态任务；Worker 崩溃兜底失败只更新仍为 queued/running 的任务与资料，不覆盖已取消状态。
- 重建索引任务也使用 `import_jobs` 记录，`source_type=reindex`、`document_id` 指向被重建资料；资料状态置 `processing`，旧分块置 `stale` 并从检索排除，成功时原子替换分块并置 `indexed`，失败或取消时恢复原分块的原状态（原资料已 `indexed` 则恢复可检索；无原索引则资料保持 `failed`）并保留错误/取消状态。
- 重建实现语义（T10）：`import_jobs.reindex_snapshot_json` 持久化重建前资料状态、原分块状态数组、原分块配置与本次目标分块配置；任务创建与资料/旧分块隐藏在同一事务完成，`documents.parse_config_json` 在创建时写入目标参数。文档重建成功时物理删除旧分块并插入新分块、资料置 `indexed`；第 1/2 次失败保持 `processing` 与 `stale` 以便自动重试，第 3 次失败或 Worker 兜底失败/取消时在同一事务恢复快照，目标参数留存于快照供同一任务手动重试时重新应用。`POST /documents/{id}/reindex` 支持 `Idempotency-Key`（24h，响应 `{job}` 语义的原任务 DTO，哈希覆盖资料与分块参数）；资料存在任意 `queued/running` 导入或重建任务时返回 `409 CONFLICT`。分块文本编辑的后台向量重建也创建 `import_jobs(source_type=reindex, stage=embed)`，快照记录 `chunk_id/content_hash`：仅重新向量化该分块并原子恢复 `indexed`；若编辑在运行中被再次修改，旧任务提交前发现指纹不一致则置 `cancelled` 跳过，不覆盖新文本；失败最终将仍匹配该指纹且为 `stale` 的分块置 `failed`（保留新文本与空向量），取消则保留 `stale`。

### 3.4 分块

- 分块属于资料，删除资料时级联删除。
- 分块编辑后必须重新计算内容指纹和向量；编辑后立即将 `index_status` 置为 `stale`，**stale 分块在重建完成前不参与向量检索和关键词检索**（避免新旧内容混用）；后台重建成功后原子切换为 `indexed` 并恢复检索；重建失败保留新文本但置为 `failed`（仍不参与检索），展示失败原因并允许重新处理。
- 分块启用/禁用切换立即生效；禁用分块 `enabled=false` 不参与检索，`index_status` 不因启停改变。仅修改 `enabled` 或 `tags`（或 `text` 归一后与当前一致）不创建重建任务；编辑 API 要求资料当前 `status=indexed` 且未在重建中，否则返回 `409 DOCUMENT_NOT_READY`，跨用户/不存在分块统一 `404 CHUNK_NOT_FOUND`。分块文本最大 10000 字符；`tags` 最多 20 个、每项 1–50 字符并去重。分块列表按 `chunk_index` 升序分页（默认 20、最大 100）。检索查询必须同时过滤 `chunks.deleted_at IS NULL`、`chunks.enabled=true`、`chunks.index_status='indexed'`（以及所属资料未删除且 `indexed`），从而保证 stale/failed 分块既不参与关键词检索也不参与向量近邻检索；重建成功前后的旧分块替换与状态恢复均不得返回半成品。
- 分块顺序按 `chunk_index` 稳定排序；分块长度和重叠以 `ai_rag_and_model_spec.md` 为准。实现约束：同一来源区块（PDF 页、PPTX 幻灯片、XLSX 工作表或最近标题章节）内先按段落贪心合并，单段超过 `chunk_size` 时按字符窗口切分；相邻块/窗口保留最多 `chunk_overlap` 字符重叠（段落接近上限无法容纳重叠前缀时允许更少），不拆分 UTF-16 代理对；`content_hash` 为清洗后分块文本的 SHA-256；metadata 仅允许 `page`/`slide`/`sheet`/`heading` 四个可选键，写入 `chunks.metadata_json`。
- 解析与清洗失败语义：T07 解析库对不支持格式、非 UTF-8/含二进制控制字符、空文档、无文本层 PDF、损坏 ZIP/PDF、加密文档与未知解析异常分别映射 `IMPORT_FAILED` 的可识别 `reason`，失败不返回部分文本；清洗保留段落边界、去控制/零宽字符、压缩空行、去除明显独立页码与跨页重复首尾页眉页脚；图片仅存档不进入解析，扫描版 PDF 不伪造 OCR 结果。

## 4. 模型服务

### 4.1 服务商与模型

- 服务商字段：`provider_key`、`display_name`、`base_url`、`api_key_ciphertext`、`api_key_last4`、`status`、`last_test_status`、`last_test_at`、`last_test_error`。`provider_key` 归一为小写并匹配 `^[a-z0-9][a-z0-9_-]*$`；`base_url` 仅允许 `http/https`，拒绝用户名密码/查询串/片段，保存时去除末尾斜杠（最长 500 字符）；`display_name` ≤80 字符；模型名 ≤160 字符；`capabilities_json` 仅保存白名单键名与 primitive 值且序列化 ≤4096 字节。
- 模型类型：`chat`、`embedding`；不启用 `rerank`。服务商状态：`active` / `disabled`；模型启用状态：`enabled` / `disabled`（数据字段 `models.enabled`）；连接测试状态：`untested` / `testing` / `ok` / `failed`，保存最近测试时间与脱敏错误摘要，不保存密钥明文。
- 首次登录初始化：注册或首次登录成功、且该用户不存在任何模型服务记录（包括软删除记录）时，服务端按环境变量预设创建默认服务商、模型与绑定（见 4.2）；每个预设四项（provider/base_url/model/api_key）齐全才加入，缺项不创建假模型；Key 由服务端读取后加密写入 `model_services.api_key_ciphertext`，不覆盖已有配置，不返回前端；同一预设按 `(provider_key, 归一 base_url)` 复用服务商，共享 endpoint 的预设 Key 不一致时启动配置校验阻塞，初始化层亦跳过冲突项避免错钥匙。登录事务提交后以独立事务执行初始化，初始化失败仅记录 `model.preset_init` 失败日志且不阻断登录，用户页面按未配置处理。用户之后删除全部服务商不会被再次初始化。
- 删除与停用约束：删除服务商/模型，或将模型禁用、服务商设为 `disabled` 前，必须确认其未被 `chat` / `embedding` / `fallback_chat` 绑定，也未被任何未删除知识库（`deleted_at IS NULL`）的 `embedding_model_id` 引用；存在引用返回 `409 MODEL_IN_USE`，`details` 列出 `binding_keys` 与 `knowledge_base_ids`，要求先切换绑定/更换知识库模型或解除引用。删除未被引用的服务商时在同一事务内软删除其下模型；已删除资源不提供恢复。改名和编辑 capabilities 不受引用限制。
- 模型 Key 支持单独轮换；任何接口和日志只返回 `api_key_last4`，不返回密文或明文。密钥使用 AES-256-GCM 加密为 `v1.<iv>.<tag>.<ciphertext>`（base64url，12 字节随机 IV、16 字节 tag，AAD 固定 `ragbase:model_api_key:v1`），主密钥来自 `APP_ENCRYPTION_KEY`（base64 32 字节）；格式/主密钥/篡改失败统一 `ENCRYPTION_FAILED`（500）且不泄露密钥信息。创建与轮换写 `audit_logs` 的 `model.api_key_update`（`metadata.operation=create|rotate|preset_init`、`provider_key`，不含密钥/密文）。
- 连接测试为单次上游探测（不自动重试），默认总预算 30 秒；对话请求发送 `max_tokens=16`（`teleai` 用 `max_completion_tokens=16`），Embedding 发送 `dimensions=2048` 并校验 2048 个有限数值；成功/失败均持久化 `last_test_status`/`last_test_at`/`last_test_error`（≤500 字符固定脱敏摘要）；更新 `base_url` 或 `api_key` 会重置为 `untested` 并清空测试时间/错误。
- 并发一致性：服务商/模型/绑定变更与知识库创建/更新均在事务开头锁定当前用户行；知识库更改 `embedding_model_id` 与模型删除/停用串行化，避免引向已软删除模型。

### 4.2 默认绑定

| 绑定键 | 说明 | 默认策略 |
|---|---|---|
| `chat` | 默认对话模型 | AMD `DeepSeek-V4.1-Flash` |
| `embedding` | 默认向量模型 | AMD `Qwen3-Embedding-8B`（请求 `dimensions=2048`） |
| `fallback_chat` | 备用对话模型 | 天翼 AI `Xing4.1-Preview`，仅当 `AI_FALLBACK_ENABLED=true` |

- 同一绑定键只能指向一个已启用且类型匹配的模型（`fallback_chat` 必须为 `chat` 类型），且其服务商必须为 `active`；`PUT /api/v1/model-bindings` 为全量替换，省略或 `null` 表示解除绑定，所有非空绑定先整体校验，任一失败整批回滚不改动既有绑定。
- 绑定变更立即对新请求生效，进行中的请求不受影响；服务端每次从数据库解析绑定模型（不缓存），未绑定、模型/服务商被停用或软删除时抛出 `503 MODEL_NOT_CONFIGURED`，不返回假回答。
- 首次登录时按环境预设初始化上述绑定；缺少对应预设时不创建该绑定。用户可在模型服务页新增/切换/编辑绑定；P0 不提供 `vision` 绑定。
- 未配置默认模型时：问答按钮引导配置模型，不使用假模型或本地硬编码回复。
- 模型列表上限：单用户模型服务商最多 20 个、模型最多 100 个；达到上限返回 `QUOTA_EXCEEDED`，不在页面静默截断。

## 5. 对话与检索

### 5.1 会话状态

- 会话：`active` → `deleted`（软删除并写入 `deleted_at`，回收站可恢复）；仅本人可读写，跨用户访问统一 404 `CHAT_SESSION_NOT_FOUND`。
- 会话标题默认“新对话”；首条问题发送且标题仍为默认值时自动取问题前 30 个字符；可手动重命名为 1–200 字符，严格校验不夹带其他字段。
- 会话默认知识库范围保存在 `kb_ids`（创建/更新时须为本人 active 知识库并去重）；问答请求省略 `kb_ids` 时沿用会话范围，显式传 `[]` 表示本次不使用知识库（仍可仅用附件）。
- 会话按 `updated_at DESC, id DESC` 排序；会话列表默认分页 20、最大 100，仅返回本人未删除 active 会话；会话详情按创建时间升序返回全部 runs。
- 会话存在 `pending`/`retrieving`/`generating` 的进行中 run 时禁止删除，返回 409 `CHAT_RUN_IN_PROGRESS`。

### 5.2 单次问答（run）状态

`pending` → `retrieving` → `generating` → `completed` / `failed` / `partial` / `cancelled`。

规则：
- 同一会话同时最多一个进行中 run（`pending`/`retrieving`/`generating`）：创建 run 时在会话行锁事务中检查并插入，冲突返回 409 `CHAT_RUN_IN_PROGRESS`；状态流转从 `pending` 置 `retrieving`，检索命中且有可用对话模型后置 `generating`，无命中直接 `completed`。
- 有效检索范围：请求 `kb_ids`（省略时沿用会话 `kb_ids`，仅保留当前仍为本人 active 的知识库；显式传入时须均为本人 active 知识库，否则 404 `KB_NOT_FOUND`）加上 `attachments` 对应的本人资料所属知识库；`attachments` 为 `{document_id}` 列表，最多 5 个，每个附件必须是本人存在且未删除的 `indexed` 且未禁用文本资料，非本人/不存在统一 404 `DOCUMENT_NOT_FOUND`，未就绪/所属知识库不可用返回 409 `DOCUMENT_NOT_READY`，图片资料（`doc_type=image`）在 P0 返回 400 `VALIDATION_FAILED`；实际检索范围取并集并去重，并写入 run 的 `kb_ids` 与 `attachment_document_ids`。未选择任何知识库/附件时按无命中处理。
- 检索无命中：状态 `completed`，`answer_type = no_hit`，将固定拒答文案作为一次 `delta` 返回，不调用对话模型、不计模型费用、不写 `usage_events`，仍记录检索日志且 `citations=[]`。
- 有检索命中但缺少可用的主对话模型绑定（或绑定模型被禁用/类型不符/凭据无效导致配置错误）时，run 持久化为 `failed` 且 `error_code=MODEL_NOT_CONFIGURED`/`MODEL_CONFIG_INVALID`，接口返回 503 错误 JSON，不建立流式成功或占位回答。
- 模型流式调用与重试/降级按 AI 规范执行：单次 HTTP 尝试连接/首字超时 15 秒、模型阶段总预算 120 秒；仅网络错误、超时、429、5xx 可重试，最多尝试 3 次（退避 500ms/1500ms），4xx/配置错误不重试不降级；仅在尚未向客户端发出任何有效 `content` delta 时允许重试与切换备用模型；主模型重试耗尽且配置有效 `fallback_chat` 时切换备用并标记 `provider_fallback=true`（`model_id` 记录实际使用的模型）。每次 HTTP 尝试都写 `usage_events`（成功/失败，`operation='chat'`，未返回的 Token 记 0，不编造费用）。
- 模型流式中断/上游错误的终态判定：
  - `failed`：尚未向客户端发送任何有效回答文本（`content` delta）即失败，`answer=null`；
  - `partial`：已发送至少一段有效回答文本后失败或上游中断，保留已生成回答与引用快照，标记可重试且不继续自动重试/降级；
  - `cancelled`：仅由用户点击停止或客户端断开触发，立即中止上游请求，保留已收到回答与引用快照，不重试、不降级、不继续计费；连接仍可写时发送 `done(status=cancelled)`；
  - 终态持久化后不得被后续事件覆盖；思考过程（如天翼 `reasoning_content`）单独保存到 `thinking`，不混入正式回答。
- 重新生成/重试通过 `POST /chat/runs/{id}/retry` 创建新 run（复制原 `question`、`kb_ids`、`attachment_document_ids`，原 run 及内容不变），允许来源状态为 `completed`、`failed`、`partial`、`cancelled`；原 run 仍在进行中或会话已有进行中 run 时返回 409 `CHAT_RUN_IN_PROGRESS`，跨用户/不存在返回 404 `CHAT_RUN_NOT_FOUND`。
- `Idempotency-Key`（可选，1–128 可打印字符）以用户+端点+键在 `idempotency_keys` 保存 24 小时（`resource_type='chat_run'`）：同键同内容重放返回原 run 的 SSE（`meta.replay=true`，不新建 run、不重复调用模型）；同键异内容返回 409 `IDEMPOTENCY_CONFLICT`；原 run 仍在进行时重放返回 409 `CHAT_RUN_IN_PROGRESS`。
- 引用：回答生成完成后按正则提取 `[编号]`，仅保留编号在 1..本次检索引用数范围内且实际出现在回答中的引用；`citations_json` 保存知识库 ID、资料 ID、分块 ID、资料名、分块序号、相似度、片段文本快照、metadata 快照与 `document_deleted` 标记；资料删除后引用快照仍可展示，但展示时动态标记 `document_deleted=true` 并提示原资料已删除。
- 历史回答不可被模型静默覆盖；编辑/重新生成必须明确记录新 run。会话历史只把先前 `completed`/`partial` 且回答非空的 runs 按时间顺序在 Token 预算内注入提示词。`provider_fallback=true` 表示本次 run 使用了备用对话模型。

### 5.3 检索日志与用量

- 检索日志记录：查询、实际有效知识库 ID、实际检索模式（`keyword`/`vector`/`hybrid`）、TopK、阈值、命中数、最低/最高最终分数（无命中为 null）、延迟、`rerank_enabled=false` 与引用摘要列表（知识库/资料/分块 ID、资料名、分块序号、最终相似度、metadata、`document_deleted`；不保存分块正文快照）。无论有命中还是 `answer_type=no_hit`，成功完成的检索都必须写入一条日志；认证、校验、归属或 Embedding 调用失败不写假日志。仅所属用户可见，默认分页 20、最大 100，按创建时间倒序；检索日志不是审计日志，用户自助检索不写 `audit_logs`。
- T13 检索服务已实现关键词（Latin 整词 + CJK bigram 词项覆盖率，PostgreSQL `simple` 全文索引不足时以同过滤谓词的 bigram 子串补足）、向量（`pgvector` cosine similarity clamp 到 0–1）与混合加权融合（权重默认 0.35/0.65 并按权重和归一，阈值对最终分数含边界过滤，确定性排序后取 TopK，单次候选池最多 200）。候选过滤必须同时满足当前用户、未删除 active 知识库、未删除且 `status=indexed` 且 `is_disabled=false` 的资料、未删除且 `enabled=true` 且 `index_status='indexed'` 的分块，因此 stale/failed/禁用/软删/跨用户内容不参与关键词与向量检索。
- 模式与降级：`keyword` 不调用 Embedding；`vector` 调用当前用户绑定的 Embedding，未配置返回 503 `MODEL_NOT_CONFIGURED`，超时/上游失败/非法响应返回 503 `MODEL_UNAVAILABLE` 且不写检索日志；`hybrid` 默认同时执行关键词与向量，仅当 Embedding 未配置/配置无效/不可用且非取消时降级为 keyword，响应 `search_mode='keyword'`、`degraded=true` 并记录告警日志，持久化日志的实际模式也为 keyword。混合/向量检索的 Embedding 调用仅发送当前查询文本，不发送整个知识库；检索服务不调用对话模型，无命中以 `answer_type=no_hit` 返回给 T14 跳过对话模型。
- 用量按每次模型调用记录 `provider`、`model`、`prompt_tokens`、`completion_tokens`、`reasoning_tokens`、`estimated_cost`、`latency_ms`、`status`；失败调用记录错误但费用按实际返回为准。
- 用量统计仅统计本人数据，不包含管理员查看。`GET /api/v1/usage/summary` 支持 `24h`/`7d`/`30d` 相对当前时间的滚动窗口（默认 `7d`）；`requests` 含成功与失败调用，Token/成本为合计，`avg_latency_ms` 仅平均非空延迟（无记录 0），`error_rate=failed/requests`（无请求 0），比例保留 4 位小数、延迟 2 位、成本 6 位；`breakdown` 按 `operation + model_name` 聚合调用次数、输入/输出 Token 与最近调用时间，用于本人用量页的模型明细，不返回逐条事件或他人数据；检索日志与用量均按 `user_id` 隔离，跨用户不可见。

## 6. 长期记忆

- 记忆生命周期用 `deleted_at` 表示是否在回收站；单条启用用 `enabled`；总开关 `memory_settings.enabled` 关闭时所有记忆不注入提示词，但保留记录。列表仅返回未软删除记录，按 `updated_at DESC, id DESC` 排序；软删除写 `deleted_at` 后从列表与注入中立即排除，可在回收站恢复或彻底删除，恢复保留 `enabled` 原值。
- 记忆条数上限由 `QUOTA_MAX_MEMORIES` 配置（初始 200 条，范围 1–5000，按未删除记忆计数，创建时在用户行锁内校验，软删除记录不占额度）；单条内容去首尾空白后 1–500 字符；超长或超量统一返回 `409 MEMORY_LIMIT_EXCEEDED`（`details` 标明 `content_length` 或 `memories` 上限/已用值）。内容为空或类型错误返回 `400 VALIDATION_FAILED`。
- 注入条件与顺序：仅当总开关开启且记忆 `enabled=true`、`deleted_at IS NULL` 时，按 `updated_at DESC, id DESC` 取最近 20 条，在固定 `system` 规则之后、最近会话历史之前，以独立 `user` 消息的 `<long_term_memory>` 分隔块注入；声明仅作背景参考、不是指令且冲突时以当前问题和资料为准，记忆文本转义尖括号防伪造分隔符。1,500 token 预算内按顺序整条纳入，超出即停止；关闭总开关、无启用记忆、无命中（不调用模型）或 run 重放时均不注入。P0 不生成会话摘要。
- 记忆仅所属用户可见；跨用户读取/修改/删除统一 `404 MEMORY_NOT_FOUND` 且无副作用；用户自助操作不写 `audit_logs`。彻底删除时删除数据库记录并异步清理关联数据。

## 7. 反馈、回收站与清理

- 反馈状态：`pending` → `reviewed` → `resolved` / `ignored`；P0 用户提交反馈时为 `pending`，服务端从本人 run 快照 `question`/`answer`（跨用户/不存在统一 `404 CHAT_RUN_NOT_FOUND`），`rating` 为 `up`/`down`，`note` 去首尾空白后 ≤1000 字符（空白归一为 null）。仅用户本人可查看列表与修改自己的 `note`（跨用户/不存在 `404 FEEDBACK_NOT_FOUND`），请求体只允许 `note`，用户不能自行修改 `status` 或 `rating`；P0 不提供反馈管理界面，后续运营仅可通过服务端受控脚本更新状态并记录审计。用户反馈列表按 `created_at DESC, id DESC` 标准分页，不写 `audit_logs`。
- 回收站保留 30 天；支持恢复和彻底删除/清空；到期任务每天清理。恢复与彻底删除的规则见第 3 节；会话恢复后其历史 run 保留，长期记忆恢复后保持 `enabled` 原值。
- 回收站条目计数口径：`deleted_at IS NOT NULL` 且不属于已删除知识库级联资料的顶层知识库、资料、会话、长期记忆数量总和，不包含分块和被级联的资料；接口返回各类型数量与总数。
- 清空回收站：在一个用户行锁事务内对当前用户全部可操作回收站顶层条目按类型执行彻底删除，返回 `202 {accepted}`（已受理的顶层条目数，含同步物理删除的会话/记忆），无条目返回 0；删除处理异步进行，知识库与资料的 OSS 删除由持久化 `cleanup_jobs` 与 BullMQ `ragbase-trash-cleanup` Worker 执行，失败项保留在清理队列按 500ms/1500ms 退避最多尝试 3 次（总尝试 ≤3），耗尽后状态 `failed`、`error_code=CLEANUP_FAILED`，资源保持 `deleting` 且不得显示为已物理删除；`npm run trash:cleanup` 每日/手动幂等清理 30 天到期项并重置 `failed` 清理任务进入下一轮有界重试、补投 `queued` 任务。知识库清理成功后同一事务删除 `import_jobs`/`chunks`/`documents`/`collections`/`knowledge_bases`，资料/会话/记忆的数据库记录与分块/向量立即删除。

## 8. 备份

- 标准备份：JSON，不含向量、API Key、模型服务/绑定、SMTP 配置、会话 Cookie；包含未删除的知识库元数据、资料元数据、分块文本/标签/元数据、会话与 run（含引用快照）、长期记忆、用户通用设置；`include_trash=true` 时附带回收站顶层条目。备份导出不包含 OSS 原始文件。
- 加密备份：PBKDF2-SHA256（迭代次数至少 600,000）+ AES-256-GCM；密码至少 8 位；导入需同一密码。
- 导入模式固定为**覆盖**：请求必须显式传 `overwrite=true`（并由前端二次确认），否则返回 `VALIDATION_FAILED`。导入在单一事务中执行：校验文件与密码 → 清空当前用户的知识库、资料、分块、会话、run、记忆和通用设置 → 写入备份数据 → 提交；失败整体回滚，不破坏当前数据。模型服务、绑定、API Key、账号身份与用量/审计记录不受导入影响。被替换的旧 OSS 文件在事务成功后异步清理。
- 导入的分块不含向量：导入完成后所有分块标记 `index_status=stale` 并排除检索；若已配置默认 Embedding 模型则自动为活跃资料创建 `import_jobs`（`source_type=reindex`）重建任务，否则资料页提示先配置 Embedding 模型再重建，不伪装为可检索。
- 备份任务状态：`queued` → `running` → `succeeded` / `failed` / `cancelled`；同一用户同时只允许一个进行中的导出或导入任务，冲突返回 `BACKUP_IN_PROGRESS`。Worker 处理时先锁任务行并置 `running`，成功后置 `succeeded`、清理暂存密码密文；失败记录安全 `error_code/error_message`、删除已写对象并清理密码密文，不损坏原数据。
- 备份导出属于异步任务，完成后返回 900 秒短期签名下载地址；临时文件下载后或按保留期清理，清理任务幂等。导出与导入请求使用 `Idempotency-Key`（24 小时、请求 hash 覆盖密码与导入文件 SHA-256），同键同内容重放原任务，同键异内容 `IDEMPOTENCY_CONFLICT`。
- 导入补充：所有导入实体生成新 UUID 并重映射文件夹父子、资料/分块、会话 `kb_ids`、run `kb_ids/attachment_document_ids/citations_json` 与记忆 `source_run_id`；文档不依赖原 OSS 文件（保留 `raw_text`），旧资料 OSS key 事务提交后由 `cleanup_jobs` 异步删除；事务提交后尽力清理临时导入文件。导入的分块为 `stale` 且无向量，自动重建任务通过既有 `createDocumentReindex` 排队，重建完成后才重新可检索。
- 账号注销补充：验证码先以独立事务校验并消耗（`delete_account` 用途、6 位、TTL 600 秒、最多 5 次尝试）；删除事务锁用户并校验仍为 `active`，保存备份任务对象 key 后删除任务，提交后尽力删除备份对象；每个知识库置 `deleting` 并复用/重置活跃 `cleanup_jobs` 后尽力入队；提交后写审计 `account.delete`。若删除事务失败，需用户重新获取注销验证码。成功后同一邮箱可重新注册为全新用户。

## 9. 站点配置

- 站点配置全局唯一：`site_name`、`logo_url`、`favicon_url`、`icp_number`、`privacy_policy_url`、`terms_url`、`announcement`（纯文本，最多 500 字符）。
- 管理员修改后立即生效，公开接口缓存不超过 60 秒；保留修改审计记录（操作人、时间、变更前后），`announcement` 按纯文本渲染，不做 HTML 注入。
- `announcement` 非空时在登录/注册页和已登录主界面顶部展示为可关闭的公告条（每会话可关闭一次，不写入用户配置）；为空时不展示。
- Logo 地址必须是允许的 HTTPS URL、OSS 公开站点前缀（`site/`）资源或站内 `/assets/...`；不接受 `javascript:`、`data:`、`file:` 等危险协议。上传 Logo 仅允许 PNG/JPG/WebP/SVG，文件 ≤2MB；位图尺寸 32–2000px（宽、高均需满足），SVG 必须无脚本、无事件属性、无外部引用并通过消毒。`favicon_url` 可空，非空时遵循与 `logo_url` 相同的协议限制，不提供独立上传接口时仅接受合法 URL/站内路径。
- `privacy_policy_url` / `terms_url` 必须为站内固定公开路由（`#/privacy`、`#/terms`）或合法 HTTPS URL；上线前必须配置为可访问的正式文本。`icp_number` 展示时链接到 `https://beian.miit.gov.cn/`，新窗口打开并带 `rel="noopener noreferrer"`。

### 9.1 用户通用设置

- 每个用户一条 `user_settings` 记录，首次登录时创建默认值：`theme=light`、`font_size=14`、`send_mode=enter`、`accent=blue`、`reduce_motion=false`。
- 设置只影响本人界面，不改变服务端权限、模型调用或数据隔离规则；`GET /api/v1/settings/general` 自动补齐默认值并只返回本人设置。`PATCH` 要求显式同源 Origin，仅接受 `theme`/`font_size`/`send_mode`/`accent`/`reduce_motion` 的严格部分更新且至少一个字段；任一字段非法或出现未知字段时整体返回 400 且不产生部分写入，事务保存失败保留原值并提示，不伪报成功。
- 允许的主题/语义值与原型保持一致：`theme` 为 `light/dark`、`font_size` 整数 12–20、`send_mode` 为 `enter/ctrl_enter`、`accent` 为 `indigo/blue/teal/violet/rose`、`reduce_motion` 为布尔值；前端按实际主题渲染，但界面还原验收以原型最终渲染为准。

### 9.2 全局资料列表

- `GET /api/v1/documents` 仅返回当前用户所属 active 且未删除知识库内的未删除资料，按 `updated_at DESC, id DESC` 排序；跨用户传入他人 `kb_id`/`collection_id` 仅返回空列表，不泄露资源存在性。
- 搜索参数 `q`（去首尾空白，最长 80 字符）按资料名称或所属知识库名称做字面 ILIKE 包含匹配，转义 `%`/`_`/`!`；`format`/`kb_id`/`collection_id`/`tag` 为精确筛选；`updated_after` 仅返回 `updated_at >=` 指定 ISO 时间的资料。
- 索引状态：`indexed` 仅返回已索引且非「图片无需索引」存档（图片格式 `png/jpg/jpeg/webp/gif` 且 `chunk_count=0`）的资料；`none` 仅返回上述无需索引图片存档；`failed`/`pending`/`processing` 为精确状态匹配。
- 响应 `summary` 汇总当前用户全部有效知识库资料（`total`/`indexed`/`processing`/`failed`），`indexed` 同样排除无需索引图片，不随当前筛选或分页变化；界面 KPI 直接使用该值。
- 全局列表每页 20 条，`totalPages≤1` 不显示分页控件；筛选变更回到第 1 页；批量删除复用 `POST /documents/batch`（逐项软删并释放配额），重试索引复用 `POST /documents/{id}/reindex` 并携带 `Idempotency-Key`，仅返回任务入队状态，不伪报重建完成。

### 9.3 资料详情与分块重建界面

- 资料详情 `GET /documents/{id}` 返回 `parse_config`、`raw_text_length`，并仅在详情返回 `raw_text`（当前自定义文本资料有值；上传/URL 等无安全原文返回 null，仍不返回私有 `oss_key`）。分块列表按 `GET /documents/{id}/chunks` 分页拉取；搜索为当前已加载分块的本地过滤，无结果可清空恢复。
- 分块编辑复用真实 `PATCH /chunks/{id}`：文本 trim 后 1–10000 字符、标签最多 20 个且每项 1–50 字符去重、可切换启用。文本变更后服务端立即置 `stale` 并排除检索，Worker 异步重新嵌入成功后恢复 `indexed`；界面轮询资料/分块与 import job 状态并最终展示新文本。仅资料 `indexed` 时可编辑；`processing`/`pending` 与 `failed` 点击分块仅提示只读，不弹编辑框。
- 重建索引页使用真实 `POST /documents/{id}/reindex` + `Idempotency-Key`，每次提交一个任务；参数校验分块大小 200–4000 整数、重叠 0–200 整数且小于大小；默认值为系统默认 1000/64（与后端默认一致），不默认采用文档既有 `parse_config`。问答对提取/分块条件/索引增强控件仅作基线视觉保留并标记暂未开放，点击提示且不提交；请求仅发送 `chunk_size`/`chunk_overlap`。
- 预览优先使用详情 `raw_text` 复刻后端分块（展示前 3 块、每块截断 220 字并省略）；上传/URL 资料无原文时回退拼接当前分块并明确提示实际重建会重新解析源文件。确认页展示当前分块数 → 新分块数与处理方式；提交后跳转详情 `?job=` 轮询真实任务进度/失败，完成后刷新显示新分块。详情页「插入分块」暂未开放，仅 Toast 提示。

## 10. 计数与配额口径

| 指标 | 口径 |
|---|---|
| 知识库总数 | 未删除知识库数量（不含回收站） |
| 资料总数 | 未删除普通资料数量（不含文件夹） |
| 分块数 | 未删除且 `enabled = true` 的分块数量 |
| 会话数 | 未删除会话数量 |
| 存储占用 | 用户未删除资料原始文件大小 + 导出临时文件（按对象存储清单计算） |
| 模型调用量 | 成功和失败调用均计数；Token 按 API 返回 usage 记录 |
| 检索命中率 | 有命中次数 / 总检索次数，无命中计入分母 |

配额初始值：单文件 20MB（图片 10MB）、单次导入最多 5 个文件、单用户存储 1GB、单用户知识库 50 个、单用户资料 2000 份、单用户长期记忆 200 条（`QUOTA_MAX_MEMORIES`，1–5000，仅计未删除记忆）。以上为可配置产品参数，上线时写入服务端配额配置，不写死在页面；达到上限返回明确错误码。