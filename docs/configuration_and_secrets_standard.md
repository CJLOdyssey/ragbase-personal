# 配置与密钥管理规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-22
- 模板：`config/.env.example`（唯一可提交模板）
- 关联文档：`docs/architecture_and_deployment.md`、`docs/security_privacy_compliance.md`、`docs/dependency_and_license_policy.md`

## 1. 基本原则

1. 所有环境差异通过环境变量注入；代码不得写死域名、密钥、数据库地址、Bucket、SMTP 账号或模型 Key。
2. `config/.env.example` 只包含占位符与说明，允许提交；`config/.env.local`、服务器 `shared/config.env` 与任何真实环境文件禁止提交。
3. 密钥只在服务端读取；不得出现在前端 bundle、日志、错误信息、URL、测试 fixture、任务队列、文档或聊天消息中。
4. 开发、测试、生产环境使用独立凭据与资源；禁止用生产数据库/OSS/SMTP 做本地测试或 E2E。
5. 配置变更必须更新模板、本文档、启动校验和相关测试；任何新增变量都不得只存在于某台服务器上。

## 2. 文件、权限与加载顺序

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

## 3. 环境变量目录

### 3.1 基础与运行

| 变量 | 必需环境 | 默认 | 校验与说明 |
|---|---|---|---|
| `NODE_ENV` | 全部 | `development` | 仅 `development`/`test`/`production`；生产必须显式 `production` |
| `PORT` | 全部 | `3000` | 1–65535 整数 |
| `PUBLIC_BASE_URL` | 全部 | 无 | 合法 URL；生产必须 `https://`，用于链接、Cookie/回调与站点地址，不含路径末尾斜杠 |
| `APP_NAME` | 全部 | `个人知识库` | 非空，≤80 字符 |
| `ADMIN_EMAILS` | 生产必需 | 空 | 逗号分隔合法邮箱，去重；仅服务端使用，不返回公开接口 |
| `AUTH_ALLOWED_EMAILS` | 可选 | 空 | 逗号分隔合法邮箱，去重；非空时仅这些邮箱可获取登录验证码并完成登录，留空表示不限制登录邮箱（个人版生产建议仅填写管理员邮箱） |

### 3.2 数据库、Redis 与会话

| 变量 | 必需环境 | 默认 | 校验与说明 |
|---|---|---|---|
| `DATABASE_URL` | 全部 | 无 | PostgreSQL 连接串；生产必须独立账号、强密码、内网地址 |
| `REDIS_URL` | 全部 | 无 | Redis 连接串；生产必须密码与内网访问 |
| `SESSION_SECRET` | 全部 | 无 | 至少 32 字节随机值；占位符或过短拒绝启动 |
| `APP_ENCRYPTION_KEY` | 全部 | 无 | 标准 base64 编码的 32 字节密钥，用于 AES-256-GCM 加密模型 Key（envelope `v1.<iv>.<tag>.<ciphertext>`，AAD 固定 `ragbase:model_api_key:v1`）；生产优先由 KMS/保密配置注入；格式非法或解密失败统一 `ENCRYPTION_FAILED` 且不输出密钥信息 |

### 3.3 存储、邮件与模型

| 变量组 | 必需环境 | 默认/说明 |
|---|---|---|
| `ALIYUN_OSS_*`（region/endpoint/bucket/access_key_id/access_key_secret/prefix） | 生产必需；开发/测试可选 | 生产全部必填；开发/测试全空时使用本地存储适配器（真实本地文件，不是假成功）：站点公开资源写 `assets/site/`，用户私有资料写 `tmp/private_storage/ragbase/`（无新增环境变量，位于已忽略的 `tmp/`）；只要填写任一项，则该组必填且校验非占位符；`ALIYUN_OSS_PREFIX` 仅用于用户私有资料前缀，资料对象不设 public-read，不进入 `site/` 公共前缀 |
| `ALIYUN_SMTP_*`（host/port/secure/user/password）与 `MAIL_FROM` | 生产必需；开发/测试可选 | 生产全部必填；开发/测试全空允许启动，但发送验证码必须返回 `AUTH_SMTP_FAILED` 并记录日志，不伪造发送成功；部分填写视为配置错误 |
| `AI_PRIMARY_*`（provider/base_url/chat_model/api_key） | 生产必需；开发/测试可选 | 生产必填；`AI_PRIMARY_PROVIDER` 须匹配 `^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`；首次登录且用户无模型配置时，服务端按预设初始化服务商/模型/绑定并将 Key 加密入库，不覆盖已有配置、不返回前端；预设 provider/base_url/model/key 缺任一项不创建该预设；开发/测试缺 Key 时 UI 显示未配置，禁止返回假模型回答；仅测试环境可使用受控 ModelGateway 测试适配器 |
| `AI_EMBEDDING_*`（provider/base_url/model/api_key/dimension） | 生产必需；开发/测试可选 | `AI_EMBEDDING_PROVIDER` 格式同 primary；`AI_EMBEDDING_DIMENSION` P0 固定为 `2048`（每次请求显式传 `dimensions=2048`，匹配 `halfvec(2048)`；实测 AMD 返回 2048 维）；维度变化必须走数据迁移方案，不能只改环境变量；预设 Key 首次登录时加密写入用户 `model_services` |
| `AI_FALLBACK_ENABLED` 与 `AI_FALLBACK_*` | `AI_FALLBACK_ENABLED=true` 时必需 | 仅允许 `true`/`false`；启用时 provider/base_url/chat_model/api_key 必填（provider 格式同 primary），`AI_FALLBACK_MAX_COMPLETION_TOKENS` 为正整数；生产默认启用需有有效 Key |
| 共享 endpoint 预设 Key 一致性 | 全部 | 主对话、Embedding 与已启用备用对话中，若两项预设的归一 provider（小写）+ 归一 Base URL 相同，则 API Key 必须一致；否则启动校验失败并在后出现的 KEY 字段（如 `AI_EMBEDDING_API_KEY`/`AI_FALLBACK_API_KEY`）报错且不回显值。这对应 `model_services` 的 `(user_id, provider_key, base_url)` 未删除唯一约束与单一服务商单一 Key 模型，避免预设在同 endpoint 上混用不同 Key。 |

### 3.4 RAG、配额与站点默认值

| 变量组 | 校验与说明 |
|---|---|
| `RAG_CHUNK_SIZE` / `RAG_CHUNK_OVERLAP` | 分块大小 200–4000 字符，重叠 0–400 字符，且重叠小于分块大小 |
| `RAG_TOP_K` / `RAG_SIMILARITY_THRESHOLD` | `top_k` 1–20，阈值 0–1 |
| `RAG_HYBRID_KEYWORD_WEIGHT` / `RAG_HYBRID_VECTOR_WEIGHT` | 均在 0–1，且两者之和为 1（允许浮点误差 ≤0.001） |
| `RAG_EMBEDDING_BATCH_SIZE` | Embedding 每批文本条数，默认 `16`，整数范围 1–64；导入 Worker 按该值分批顺序调用 `ModelGateway.embedTexts`，遇上游 413 自动二分单批重试；`.env.example` 提供示例值 `16`，本地 `.env.local` 未显式设置时使用默认值 |
| `RAG_RERANK_ENABLED` | 仅 `true`/`false`；当前 AMD 无 Rerank 模型，生产必须为 `false`，启用前需有实现与评测 |
| `QUOTA_*` | 均须为正整数且符合产品配额；`QUOTA_MAX_FILES_PER_IMPORT` 1–5，`QUOTA_STORAGE_BYTES` 足够容纳单文件上限，`QUOTA_MAX_MEMORIES` 默认 200、范围 1–5000（按未删除长期记忆计数） |
| `SITE_LOGO_URL` / `SITE_FAVICON_URL` | 允许站内 `/assets/...`、https URL 或 OSS 公开站点前缀（`site/`）资源；禁止 `javascript:`、`data:`、`file:`；仅作为首次初始化默认值，后续由 `site_config` 管理 |

## 4. 启动校验与失败策略

1. 启动时用 Zod 对完整配置做一次性校验；任何必填项缺失、格式错误、占位符未替换、跨字段约束失败，都必须拒绝启动并打印**字段名和原因**，不打印值。
2. 禁止用 `||` 给密钥/连接串提供默认值；非密钥默认值必须与 `.env.example` 一致。
3. 生产环境额外校验：`NODE_ENV=production`、`PUBLIC_BASE_URL` 为 HTTPS、OSS/SMTP/AI 主与 Embedding 配置完整、`ADMIN_EMAILS` 非空、日志中无占位符。
4. 测试环境允许缺少外部服务配置，但必须通过受控依赖注入使用测试适配器；不得在 `NODE_ENV=production` 下启用测试适配器或假成功分支。
5. 配置错误属于启动阻塞，不允许“先启动再运行时报错”；动态业务配置（站点 Logo、模型绑定、配额）读取数据库配置并按业务规则处理。

## 5. 密钥生命周期

1. 生成：使用密码学安全随机源；会话密钥至少 32 字节，加密主密钥为 32 字节 base64；禁止手写弱口令。
2. 分发：通过加密通道或平台 Secret 注入；不在聊天、工单、文档、截图或提交中传递真实值。
3. 使用：只在服务端最小范围内解密/读取；模型 Key 入库用 AES-256-GCM，主密钥与数据库分离；接口仅返回掩码尾号。
4. 轮换：定期轮换；人员变动、泄露迹象、历史暴露或上线前必须轮换。历史对话中出现过的 AMD/天翼/SMTP 凭据上线前必须吊销并更换。
5. 加密主密钥轮换：必须先在备份与维护窗口内重加密所有模型 Key 并验证，再切换新密钥；禁止直接替换导致已存密钥不可解密。模型 Key 密文格式版本为 `v1`，格式/主密钥/篡改错误映射 `ENCRYPTION_FAILED`（500），日志与 API 响应只可出现 `api_key_last4`，禁止记录密文、明文、Authorization 或上游响应体。
6. 会话密钥轮换：轮换会使已有会话失效，需提前记录影响并在维护窗口执行。
7. 安全事故：立即吊销、轮换、检查调用与访问日志，按 `docs/security_privacy_compliance.md` 处理并记录决策。

## 6. 环境差异与验证

| 检查项 | 开发 | 测试 | 生产 |
|---|---|---|---|
| 数据库/Redis | 本地服务或容器 | 独立测试实例 | 独立生产实例，内网，最小权限 |
| 存储 | 本地存储适配器或测试 Bucket | 测试 Bucket/临时目录 | 私有 OSS Bucket + 生命周期 |
| 邮件 | 可缺省；发送失败明确报错 | 测试 SMTP sink/受控测试适配器 | 阿里云 SMTP，SPF/DKIM/DMARC 已验证 |
| 模型 | 可缺省但 UI 显示未配置 | 受控测试适配器或测试 Key | 真实 AMD/天翼 Key，轮换后实测 |
| HTTPS | 否 | 可选 | 必须，HTTP 跳转 HTTPS |
| 配置权限 | `.env.local` 600 | CI Secret | `shared/config.env` 600 |

每次部署前运行配置校验脚本/测试，确认字段存在性与格式；**不得打印或上传真实值**。

## 7. 变更流程

1. 修改 `.env.example`，写明用途、必需环境和安全级别（密钥/非密钥）。
2. 更新本文档变量目录与 `docs/architecture_and_deployment.md` 必要章节。
3. 实现/更新配置 schema 校验和相关单元测试（缺失、非法、跨字段冲突、占位符）。
4. 更新部署脚本/CI Secret 说明（不写值），在测试环境验证后由人类配置生产。
5. 记录是否涉及密钥轮换、是否需要重启或维护窗口；在任务队列执行记录写明验证结果。

## 8. 禁止事项与检查清单

- [ ] 代码/仓库/日志/文档/任务队列无真实密钥或验证码。
- [ ] `.env.local` 被 `.gitignore` 忽略且权限为 600。
- [ ] 新增或修改变量已同步模板、本文档、校验和部署配置。
- [ ] 启动校验对缺失/占位符/非法值拒绝启动且不泄露值。
- [ ] 未在 `NODE_ENV=production` 启用测试适配器或假成功逻辑。
- [ ] 生产必需项已配置，历史暴露凭据已在上线前轮换。
- [ ] 未在客户端 bundle 中出现服务端密钥或数据库连接串。

## 主密钥轮换与信封加密（2026-12-25）

模型服务 API Key 使用 AES-256-GCM 信封加密，密文格式 `v2.<keyId>.<iv>.<tag>.<ciphertext>`，AAD 绑定 keyId。轮换流程：

1. 生成新的 32 字节主密钥，写入 `APP_ENCRYPTION_KEY`，并把 `APP_ENCRYPTION_KEY_ID` 提升为新值（如 `k2`）。
2. 把旧密钥以 `k1:<base64>` 追加到 `APP_ENCRYPTION_PREVIOUS_KEYS`，重启 web/worker/cleanup 进程；旧密文在此期间仍可解密。
3. `npx tsx scripts/rotate_model_keys.ts` 预演，确认 `pending_reencrypt` 数量。
4. `npx tsx scripts/rotate_model_keys.ts --apply` 重加密；脚本幂等，已在新主密钥下的行自动跳过。
5. 脚本报告 `unreadable=0` 后，从 `APP_ENCRYPTION_PREVIOUS_KEYS` 移除旧密钥。

约束：旧密钥一旦丢失，对应密文永久不可解，唯一恢复方式是账号主重新填写 API Key；脚本只报告、不伪造成功。
