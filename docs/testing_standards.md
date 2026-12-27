# 测试规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-22
- 适用范围：单元测试、接口/集成测试、E2E、安全测试、视觉回归测试与测试证据
- 关联文档：`docs/test_acceptance_and_runbook.md`（验收场景与上线门禁）、`docs/ui_fidelity_and_acceptance.md`（视觉阈值）、`docs/coding_standards.md`、`docs/ci_cd_and_release_standard.md`

## 1. 原则

1. 测试验证真实行为和失败路径，不用“能打开页面”“接口返回 200”代替功能验收。
2. 编写、补充、修复或运行单元测试/回归验证前，必须读取并执行 `doubao-coding-develop-unit-tests/SKILL.md` 及其按需参考（写测试前必须读 JS/TS 适配器）；Skill 流程不替代本规范、验收场景和本地定向/远程全量 CI 约束。
3. 每个 P0 能力至少覆盖成功、失败、边界和越权场景；每个修复必须补回归测试或说明无法自动化的原因与手工证据。
4. 测试应稳定、可重复、与执行顺序无关；禁止依赖生产数据、真实用户隐私或当前系统时间。
5. 本地只运行与改动直接相关的定向测试，不默认运行全量测试；全量测试在远程 GitHub CI 执行。
6. 测试通过必须有真实输出或证据；禁止删除断言、放宽阈值、改 mock 返回值或伪造报告来制造通过。

## 2. 测试分层与职责

| 层级 | 目录/命名 | 运行环境 | 覆盖重点 | 运行时机 |
|---|---|---|---|---|
| 静态检查 | `npm run typecheck`、`npm run lint`、格式检查 | 本地/CI | 类型、lint、格式、未使用代码 | 每次提交与 CI |
| 单元测试 | `tests/unit/*.test.ts` | Node，无外部网络 | 纯逻辑、状态转换、校验、加密、分块、检索融合、SSRF IP 判定、配额 | 改动相关本地；CI 全量 |
| 集成/接口测试 | `tests/integration/*.integration.test.ts` | 真实 PostgreSQL 19.0+pgvector 1.0.0、Redis 8.12.2、测试存储 | 路由、权限、事务、迁移、队列、SSE、文件导入 | 改动相关本地（若环境可用）；CI 全量 |
| E2E | `tests/e2e/*.spec.ts` | 构建后的应用 + 测试库/Redis + 测试存储/邮件 sink | 登录、建库、导入、问答、模型配置、回收站、备份、注销、Logo | UI/流程改动定向；发布前全量 |
| 视觉回归 | T17 基准脚本与 UI 验收脚本 | Playwright，固定视口与数据集 | 像素 diff、关键尺寸/位置、状态截图 | UI 改动定向；发布前全量 |
| 安全测试 | 自动化用例 + 手工检查 | 测试环境 | 越权、CSRF、XSS、SSRF、上传、限流、密钥泄漏 | 安全相关改动；上线前必须 |
| AI 评测 | 评测脚本 + 人工抽检 | 受控评测数据集/真实模型 | 引用准确、无命中拒答、命中率、有用性、延迟与成本 | 模型/检索/提示词改动及发布前 |

验收场景编号（如 AUTH、KB、DOC、RAG）与上线门槛以 `docs/test_acceptance_and_runbook.md` 为准，本文件规定如何实现与执行测试。

## 3. 测试命名与组织

- 测试名称描述行为与条件，例如 `rejects cross-user knowledge base access with not found`；禁止只写 `test 1`、`works` 或引用任务编号。
- 每个测试只验证一个清晰行为；使用 `describe` 按模块/行为分组；固定数据与断言明确。
- 单元测试优先测试导出的纯函数或服务方法；避免测试实现细节和私有变量。
- 集成测试文件负责启动/迁移/清理自己的测试数据，不依赖其他测试文件执行顺序。
- 不把密钥、真实邮箱、真实手机号或生产数据放入 fixture；使用合成邮箱/内容并清理。
- 测试目录：`tests/unit`、`tests/integration`、`tests/e2e`、`tests/fixtures`；已有目录直接使用，不新建平行目录。

## 4. 单元测试规范

适用于：分块与清洗、检索分数融合、slug/参数校验、状态机转换、权限矩阵、配额计算、备份加解密、SSRF 协议/IP 判定、提示词拼装（纯数据部分）、错误映射。

要求：

- 纯函数必须覆盖正常、边界、空值、非法输入、极值和大文本；涉及浮点比较使用误差范围。
- 时间相关逻辑注入时钟或接收显式时间参数，禁止依赖当前时间造成偶发失败。
- 随机数/ID/加密测试使用可控随机源或验证性质（可解密、不同密文、错密码失败），禁止断言具体随机值。
- 不 mock 被测试函数本身；外部依赖仅在边界注入测试替身。
- 一个缺陷修复至少新增一个在修复前会失败、修复后通过的回归用例。

## 5. 集成与接口测试规范

1. 使用真实测试 PostgreSQL 19.0 + pgvector 1.0.0 和 Redis 8.12.2；禁止用内存数组或 SQLite 替代数据库行为、向量索引或事务测试。
2. 每次测试运行前执行版本化迁移；测试之间通过事务回滚或清理脚本隔离数据，禁止共享可变全局数据。
3. 接口测试必须验证：认证、归属隔离、请求校验、状态码、错误码、响应结构、`request_id`、幂等键、并发冲突和数据库持久化结果。
4. 跨用户越权至少覆盖：读取、更新、删除、批量操作、检索、SSE、导出/导入、模型绑定；预期为 404/403 且无副作用。
5. 外部服务（SMTP、模型 API、OSS、URL 目标站点）只能在 HTTP/适配器边界使用测试替身；替身必须模拟真实成功、超时、限流、5xx、非法响应和取消，禁止无条件返回成功。
6. 认证测试不得绕过真实邮箱验证码流程；测试环境通过受控 SMTP sink/测试邮件接收器取得验证码，验证码仍经真实哈希、过期、次数限制和会话创建流程。
7. 队列测试使用真实 BullMQ + Redis 或可验证的队列适配器，覆盖入队失败、重试上限、取消、重复投递幂等和失败状态持久化；不得只 mock `queue.add` 就宣称任务链路通过。
8. 文件导入测试使用 `tests/fixtures` 中的脱敏样例，覆盖支持格式、损坏文件、空文件、超大文件、重复文件、编码异常与解析失败。
9. SSE 测试必须覆盖事件顺序、无命中不调模型、主模型失败降级、客户端取消、错误事件、`[DONE]` 以及断线后的状态保存。
10. 模型/Embedding 真实联调用例单独标记并需要真实 Key；无 Key 时运行测试替身只能证明协议/管线，不得在报告中写成“真实模型通过”。

## 6. E2E 与视觉测试规范

- E2E 使用真实构建产物与测试数据库/Redis，不启动纯前端静态假后端；登录必须经过真实验证码流程（测试邮件 sink 提供验证码）。
- 每个 E2E 用例自己准备和清理测试用户/知识库，失败保留 trace、截图、视频（如启用）和网络日志；不得用截图覆盖真实失败。
- 视觉验收按 `docs/ui_fidelity_and_acceptance.md` 执行：先采集原型基准，再采集正式版，固定 1440×900 与 390×844，以及 1280×800、760×900、360×800 加验。
- 差异阈值固定：桌面非 mask 差异 ≤1.0%，移动 ≤1.5%，关键容器尺寸/位置误差 ≤2px，P0/P1 清零；禁止为通过而修改阈值、扩大 mask 或更换基准状态。
- 遮罩区域必须有明确理由并登记（如动态时间、真实用户头像、流式光标），不得用 mask 遮盖布局差异。
- 页面必须覆盖加载、空态、错误、无命中、流式、弹窗、菜单、Toast、禁用、长文本和移动端溢出状态（按页面清单）。
- UI 自检失败时自动修正样式后重跑；同一处连续 3 轮仍不达标，保留证据并标 `blocked`，写明技术原因。

## 7. 测试数据与 fixture

- 全部测试数据为合成数据；禁止复制真实用户资料、邮箱、密钥或生产备份。
- 会话问答与流式响应测试（T14）：`tests/unit/chat_validation.test.ts` 覆盖会话/运行严格请求体、标题长度与默认标题、分页边界、省略/显式 `kb_ids` 与附件去重、未知字段/图片/超限反例，以及提示词系统规则隔离、不可信资料分隔、历史/附件预算截断与引用编号过滤；`tests/unit/chat_client.test.ts` 使用本地真实 HTTP SSE 服务作为上游边界，覆盖 `stream:true`/`stream_options.include_usage`、`teleai max_completion_tokens` 与其他 `max_tokens`、content/reasoning/usage 解析、401 非重试/429 可重试映射、首字超时与流中 AbortSignal 取消。`tests/integration/chat.integration.test.ts` 使用真实测试库（PostgreSQL 19 + pgvector，9/9 迁移）、真实 Redis 独立 DB（`/8`）、真实 SMTP sink、本地真实 HTTP Embedding server 与本地真实 HTTP OpenAI 兼容 SSE chat server（`tests/support/chat_server.ts`，仅在模型上游边界替代付费供应商；另使用 `config/.env.local` 中已存在的真实 Key 完成 AMD/天翼真实流式协议脱敏探针，见 `output/t14_real_provider_stream_probe_final.log`、`output/t14_real_amd_stream_probe.log`、`output/t14_real_amd_stream_probe_after_wait.log`、`output/t14_real_provider_keys_probe.log`；服务级重试/降级主链路仍由集成测试替身验证，未将真实探针等同于服务级真实降级端到端），覆盖：会话认证/显式 Origin/严格校验/分页/重命名/软删除/跨用户 404 与无副作用；未选知识库 no_hit 不调用对话模型、固定拒答、completed/no_hit、仍写检索日志且零用量；附件跨用户 404、图片 400、未就绪 409、仅附件作用域检索、附件文本注入 `<attachment_material>`；RAG 正常流式 `meta→retrieval→delta*→done`、引用编号过滤与快照持久化、资料删除后动态 `document_deleted=true` 保留文本、历史轮次注入、系统提示不受恶意资料污染（直接断言 chat server 收到的请求体）；并发活跃 run 409、活跃时删除/重试 409、取消中止上游并返回 `done(status=cancelled)` 后 `[DONE]` 且持久化已收文本；主模型 503 三次按 500ms/1500ms 重试耗尽后切换备用成功、`provider_fallback=true`、4 条 usage_events 与降级日志；流中输出后断流保存 `partial`、发送 `error(status=partial)`、不重试不降级；4xx 不重试不降级、失败 run 持久化、重试创建新 run 原 run 不变、跨用户重试 404、重试与创建 run 的幂等重放/冲突、未配置对话模型 503 且 run failed。全量 Vitest 交远程 CI；证据路径 `output/t14_unit.log`、`output/t14_integration.log`、`output/t14_regression_retrieval.log`、`output/t14_typecheck.log`、`output/t14_lint.log`、`output/t14_format_check.log`、`output/t14_config_check.log`、`output/t14_license_check.log`、`output/t14_build.log`、`output/t14_openapi_check.log`。真实供应商补充探针（临时脚本已删除，不输出 Key/上游正文）：2026-12-22 访问两家 `/models` 均 HTTP 200；AMD 流式成功（首事件/首内容 9884ms、总 9987ms，usage `19/2/0`；冷却后复测 2766ms/3111ms，usage 相同；期间多次 HTTP 429 被客户端映射为可重试 `MODEL_UNAVAILABLE`）；天翼流式成功（首事件 400–454ms、首内容 788–1613ms、总 817–1643ms，reasoning 23–29 个分片、usage `19/112–138/107–133`）；两者均接受 `stream_options.include_usage=true`。
- fixture 放在 `tests/fixtures/`，文件名小写下划线，内容最小化、可读、可复现；二进制样例需说明来源与用途。
- 测试账号使用保留域名（如 `example.test`）并在测试结束清理；不向真实外部邮箱发送邮件。
- 测试环境变量从受控测试配置注入；禁止把真实 `.env.local` 内容写入测试快照或报告。

## 8. 本地定向测试与远程全量 CI

- 本地默认只跑改动相关测试，例如：

```bash
npx vitest run tests/unit/chunking.test.ts
npx vitest run tests/integration/knowledge_base.integration.test.ts
npx playwright test tests/e2e/auth.spec.ts
npm run typecheck
npm run lint
```

- 数据库迁移/访问集成测试：设置 `TEST_DATABASE_URL` 指向**独立测试库**（数据库名必须包含 `test`，PostgreSQL 19 且管理员已预装 `vector` 1.0.0 扩展），执行 `npm run test:integration`。当前 `tests/integration/database_migration.integration.test.ts` 覆盖全新库迁移、对象目录、约束与部分唯一索引、`updated_at` 触发器、`halfvec(2048)` 读写、HNSW/GIN 查询计划与重复迁移幂等；测试会清理测试库 public/drizzle schema，禁止指向开发库或生产库。未设置 `TEST_DATABASE_URL` 时必须显式失败，不得跳过并计为通过。
- 认证后端集成测试：`tests/integration/auth.integration.test.ts` 使用独立测试库（名称必须含 `test`）、真实 Redis（独立 DB，测试内仅清空该库）与本地真实 SMTP sink（`tests/support/smtp_sink.ts`，真实 SMTP/TCP + Nodemailer 收发并解码 base64 正文），覆盖 AUTH-01 至 AUTH-07 的验证码哈希与一次性、5 次尝试作废、10 分钟过期、发送限流、Cookie 属性、30 天会话与滑动续期、退出当前/全部、CSRF 来源校验、无用户枚举、suspended/deleted、SMTP 失败清理、注销用途隔离、管理员角色同步与脱敏日志；禁止用 mock 成功替代真实发送链路。测试文件由 `npm run test:integration` 顺序执行，避免迁移清库与认证测试互相干扰。
- 站点配置与管理员集成测试：`tests/integration/site_config.integration.test.ts` 使用真实测试库、真实 Redis 与真实 SMTP sink 登录，覆盖默认站点配置初始化与公开即时生效、管理员 PATCH 原子更新与前后审计、危险 URL/公告/未知字段拒绝且不落库、普通用户/匿名/移出 `ADMIN_EMAILS`/仅角色不符的 403 与权限拒绝审计、Logo 上传真实本地文件并经公开资产路由读回、位图尺寸/大小/脚本 SVG/格式拒绝、角色与管理员清单双校验、账号停用撤销全部会话与脚本恢复及审计；单元测试覆盖站点配置校验、Logo 魔数与 SVG 消毒、本地存储与 OSS 公共 URL 构造。
- 知识库与文件夹集成测试：`tests/integration/knowledge_base.integration.test.ts` 使用真实 PostgreSQL 测试库、真实 Redis 与真实 SMTP sink 走完整验证码登录链路，覆盖未登录/跨源/非法 JSON/未知字段拒绝且无副作用、创建/列表分页/字面搜索/详情计数/编辑、大小写不敏感重名、知识库配额在创建与恢复两侧的边界、软删除原子级联与精确时间戳恢复（不复活先前已删子资源、缺失向量的 indexed 分块恢复为 stale）、跨用户统一 404、文件夹同父目录唯一（不同父目录允许同名）、移动环检测、子树删除与资料上移、并发重名竞争；定向迁移集成测试同时验证 `0005` 新索引定义。单元测试 `tests/unit/knowledge_validation.test.ts` 覆盖分页/搜索边界、LIKE 转义、字段归一化与严格字段拒绝。
- 资料上传与管理测试（T06）：`tests/unit/ingestion_validation.test.ts` 覆盖扩展名/MIME 无关、魔数与 UTF-8 文本判定、文件名清理、大小/文件数边界、multipart 严格字段、分块参数、PATCH/batch 与幂等键校验；`tests/unit/object_storage.test.ts` 覆盖本地私有适配器真实读写/路径穿越拒绝、OSS V1 签名/无 public-read ACL/超时与错误映射、生产缺 OSS 时 503；`tests/integration/documents.integration.test.ts` 使用真实测试库、Redis、SMTP sink 与本地真实文件适配器，覆盖 multipart 上传与 `documents`/`import_jobs` 持久化、reject/skip/keep/overwrite 四策略及覆盖时旧任务取消与物理清理、整批回滚后临时对象清理、配额、列表/过滤/分页、PATCH/批量原子性与跨用户 404、软删除级联、`Idempotency-Key` 重放与冲突。真实阿里云 OSS 未联调（缺测试 Bucket/RAM），不得将本地适配器结果记为真实 OSS 通过；BullMQ 入队与 Worker 解析由 T09 覆盖。
- 模型服务测试（T08）：`tests/unit/model_encryption.test.ts` 覆盖 AES-256-GCM 往返、随机 IV、密文不含明文、错误主密钥/篡改 tag/篡改密文/非法版本与格式统一 `ENCRYPTION_FAILED` 且不回显密钥；`tests/unit/model_validation.test.ts` 覆盖 provider 归一与格式、Base URL 协议/凭证/查询串/片段拒绝、Key 长度与空白、严格未知字段、模型类型/名称/capabilities 限制、连接测试选择器与绑定替换归一；`tests/unit/model_provider_client.test.ts` 使用真实本地 HTTP server 作为上游边界，覆盖 AMD chat `max_tokens`、teleai `max_completion_tokens`、Embedding `dimensions=2048` 与维度/数值校验、3xx/401/429/503 映射、非法 JSON、超 1 MiB 响应、网络失败、超时与 AbortSignal 取消，并断言结果不含密钥/上游响应体；`tests/integration/models.integration.test.ts` 使用真实测试库、Redis、SMTP sink 与本地 HTTP provider server，覆盖认证/Origin/严格校验无副作用、接口/DB/审计/结构化日志密钥脱敏、跨用户 404、唯一约束与软删除后重建、模型 CRUD 与配额、绑定全量替换/即时 `resolveBoundModel` 生效/未配置 503、绑定与未删除知识库引用阻止停用与删除（409 `MODEL_IN_USE` 及 details）、连接测试成功/失败/密文损坏/轮换重置/禁用模型显式测试、首次登录预设初始化与“删除不复活/已有配置不覆盖”、缺项与 fallback 开关。既有 auth/site_config/knowledge_base/documents 集成测试通过 `clearAiPresetEnvForTests` 隔离本地 `.env.local` 的 AI 预设，避免首次登录初始化污染断言。真实模型联调已用脱敏探针记录：AMD 主对话/Embedding 与天翼 AI 备用对话均 `ok=true`（默认 30 秒连接测试预算），原始命令与日志见 `output/t08_real_provider_probe_final.log`；不记录或输出任何 Key。默认 30 秒预算依据实测 AMD 主对话 15 秒会超时、60 秒复测 16.6 秒成功（见 `output/t08_real_provider_probe.log`、`output/t08_real_primary_probe_60s.log`、ADR-0022）。
- 文档解析与分块测试（T07）：`tests/unit/document_parser.test.ts` 使用 `tests/fixtures/` 合成样例覆盖 TXT/MD/CSV/JSON/HTML/PDF/DOCX/PPTX/XLSX 九种格式解析与 metadata（页/幻灯片/工作表/标题）、HTML 忽略 script/style/head/事件属性、空文件/非 UTF-8 乱码/损坏 PDF/DOCX/XLSX/图片拒绝等可识别 `IMPORT_FAILED` 错误；`tests/unit/document_chunking.test.ts` 覆盖清洗规则（控制字符、零宽字符、连续空行、独立页码、跨页重复页眉页脚）、分块参数默认 1000/64 与边界/非法值、超长段落 64 字符重叠与稳定 `chunk_index`/`content_hash`、段落优先打包、跨元数据边界隔离、零重叠与 UTF-16 代理对不拆分。fixture 生成方式与来源见 `tests/fixtures/README.md`，全部为合成数据，不含真实用户资料；解析器依赖均为锁定版本，未新增依赖。定向命令：`npx vitest run tests/unit/document_parser.test.ts tests/unit/document_chunking.test.ts`。
- 导入 Worker 测试（T09）：`tests/unit/embedding_client.test.ts` 使用真实本地 HTTP server 作为 Embedding 上游边界，覆盖显式 `dimensions=2048` 与按 `data[].index` 恢复输入顺序、413 抛出 `EmbeddingRequestTooLargeError`、3xx/401/404/422 非重试与 429/5xx 可重试且不泄露上游 body/Key、错误维度/非有限值/数量不符校验、AbortSignal 取消为不可重试；`tests/integration/import_worker.integration.test.ts` 使用真实测试库（含 pgvector）、真实 Redis 独立 DB（`/13`）、真实 BullMQ Queue/Worker、真实 SMTP sink、本地私有存储适配器与本地 HTTP Embedding server（`tests/support/embedding_server.ts`），覆盖：PDF/MD/DOCX 上传经 `queued→running→succeeded` 写入 2048 维 indexed chunks 且 413 后批量二分仍顺序一致、`GET/retry/cancel` 跨用户 404 与不可重试 409、前两次 Embedding 500 后按 500ms/1500ms 真实退避第 3 次成功且 `retry_count=2`、损坏 PDF 第 3 次失败持久化 `IMPORT_FAILED` 安全原因且零分块并保留原文件、失败任务手动重试复用同一任务/资料/原文件并验证日志不含 Key/上游 body、运行中取消触发 Redis 取消订阅与上游 fetch abort 且无半成品、取消后手动重试恢复同一资料、排队取消软删资料且重复投递不复活、入队失败返回 503 保留 queued 后由恢复扫描补投、图片仅存档 0 分块不调用 Embedding。真实 AMD Embedding 探针（临时测试文件已删除，不记录 Key/正文）经首次登录预设初始化 + `ModelGateway` + Worker 真实链路写入 1 个 2048 维分块，结果 `ok=true`、耗时 1722ms，证据 `output/t09_real_embedding_probe.log`。定向回归：T09 集成测试 1 文件 8 用例、既有 `documents.integration.test.ts` 6 用例全部通过；全量 Vitest 按约定交远程 CI。
- 分块编辑与重建索引测试（T10）：`tests/unit/ingestion_validation.test.ts` 增加分块分页、PATCH 严格字段/文本长度/tags 去重与 reindex 参数默认值/边界/未知字段断言；`tests/integration/chunks_reindex.integration.test.ts` 使用真实测试库（含 pgvector）、真实 Redis 独立 DB（`/12`）、真实 BullMQ Worker、真实 SMTP sink、本地私有存储与本地 HTTP Embedding server，覆盖：编辑分块文本后响应与数据库立即为 `stale`、`content_hash` 重算、`embedding=NULL`，重建前关键词/向量检索过滤均不返回该块，Worker 完成单块重嵌入并显式请求 `dimensions=2048` 后原子恢复 `indexed` 与新内容可检索；仅 `enabled/tags` 修改不新增任务且禁用分块排除检索；缺失 Origin/未知字段/空请求体/跨用户列表编辑重建 404/非法 ID 校验；文档 reindex 202 后资料 `processing`、旧分块全部 `stale` 且关键词/向量过滤为 0，分页列表返回 stale 旧块，重建期间编辑返回 `409 DOCUMENT_NOT_READY`，同 `Idempotency-Key` 同体重放同 job、同 key 异体 409、活动任务新请求 409，成功原子替换为新 chunk 参数并恢复检索；Embedding 连续失败重试耗尽后恢复原分块/资料可检索状态与安全错误，手动重试同一任务按目标参数成功替换；运行中取消中止上游并恢复原分块状态无半成品；单块重建失败保留新文本置 `failed` 且旧/新检索均不返回，重试成功后恢复 `indexed`；原 `failed` 无索引资料重建排队后取消仍保持 `failed`。`tests/integration/database_migration.integration.test.ts` 同步验证 8/8 迁移与 `import_jobs.reindex_snapshot_json` 可空 jsonb。定向回归：T09 导入 Worker 8 用例、迁移 4 用例全部通过；全量 Vitest 交远程 CI。
- URL 导入与 SSRF 防护测试（T11）：`tests/unit/url_policy.test.ts` 以表驱动覆盖 IPv4/IPv6 私网、环回、链路本地、CGNAT、云元数据、组播/广播、文档/基准测试/保留地址、ULA、IPv4-mapped 私有、NAT64 私有、6to4/Teredo 拒绝，公网单播允许，http/https 规范化、凭证/危险协议/localhost/.local/.internal/单标签主机/数字 IP 拒绝、文档名长度约束与 `parseImportUrlInput` 严格未知字段/数量/重复/非法项/`URL_FORBIDDEN`。`tests/unit/url_fetcher.test.ts` 使用真实本地 HTTP server + 注入的 DNS 解析与地址策略边界（生产默认策略仍为严格公网校验），覆盖伪主机名仅解析一次并通过一次性 lookup 固定到 127.0.0.1 成功抓取（若发生第二次系统解析则会失败）、gzip 解压、混合公网/私网 DNS 答案拒绝且零请求、逐跳重定向重新解析与私网目标/危险协议拒绝、3 次重定向上限、非 HTML/401/403/反爬挑战页/登录墙固定安全提示、声明与流式响应超限、80ms 总超时与调用方 AbortSignal 取消。`tests/integration/url_import.integration.test.ts` 使用真实测试库（含 pgvector）、真实 Redis 独立 DB（`/11`）、真实 BullMQ Queue/Worker、真实 SMTP sink、本地 HTTP 网页/Embedding server 与受控网络边界 fetcher，覆盖：Origin/跨用户 404/严格校验无副作用/危险 URL 同步 400 `URL_FORBIDDEN`/资料配额 409/同 `Idempotency-Key` 同体重放与异体 409，且每个 URL 原子创建 `documents(source=url)` + `import_jobs(source_type=url,stage=parse)`；Worker 经重定向抓取 HTML 后推进解析/分块/Embedding 并回写 `size_bytes/content_hash/mime_type` 与 2048 维 indexed chunks；非 HTML 失败持久化 `URL_FETCH_FAILED` 安全摘要且零分块，修复页面后同一任务/资料重试成功；运行中取消中止抓取、软删除未索引资料且重试恢复；重定向到 `169.254.169.254` 重新校验为 `URL_FORBIDDEN` 且从未连接元数据主机；超限写 `URL_TOO_LARGE`、80ms 超时按真实退避重试 3 次后写 `URL_TIMEOUT`。定向回归：T09 导入 Worker 8 用例、T10 分块重建 7 用例、文档迁移 4 用例通过；全量 Vitest 交远程 CI。
- 回收站与清理测试（T12）：`tests/unit/trash_validation.test.ts` 覆盖回收站资源类型与严格选择体（未知字段、非法 UUID、跨类型字段、批量上限）校验；`tests/integration/trash.integration.test.ts` 使用真实测试库（含 pgvector）、真实 Redis 独立 DB（`/10`）、真实 BullMQ Queue/Worker、真实 SMTP sink 与本地私有存储 `tmp/private_storage`，覆盖：认证/Origin/严格校验/跨用户 404/资料配额与顶层计数（资料先删再删 KB 只列 KB，恢复 KB 后先前删除资料重现）、恢复资料使缺 embedding 的 indexed 分块变 stale 并保留有 embedding 分块、恢复会话保留 runs、恢复记忆保留 enabled=false；彻底删资料立即删数据库行/chunks/import_jobs、cleanup job queued 后 Worker 异步删除 OSS 对象、重复 purge 404；KB 彻底删置 deleting 且不可恢复/重复 purge 404、注入首次存储失败后重试成功删除全部对象与数据库记录；清空回收站计数、永久存储失败 3 次后 cleanup job failed/retry_count=2/`CLEANUP_FAILED` 且 KB 保持 deleting、`requeueFailedCleanupJobs` 重置重试后成功；30 天到期扫描幂等且只清理旧顶层项；Redis 入队丢失后 `recoverQueuedCleanupJobs` 补投并由 Worker 清完文件。`tests/integration/database_migration.integration.test.ts` 同步验证 `9/9` 迁移、26 表、52 显式索引、20 个 `updated_at` 触发器与 `cleanup_jobs` 约束/部分唯一索引。真实阿里云 OSS 清理未联调，不得将本地存储适配器结果记为真实 OSS 通过；全量 Vitest 交远程 CI。
- 混合检索与检索日志测试（T13）：`tests/unit/retrieval_scoring.test.ts` 覆盖关键词词项提取（Latin/数字整词、CJK 重叠 bigram/单字、去重与 32 项上限）、覆盖率分母与大小写/全半角归一、混合权重归一化与零权重回退、分数 clamp、阈值包含边界、确定性排序（分数/关键词/向量/chunk_index/chunk_id）与 TopK、不修改输入数组、严格请求校验默认值与未知字段/非法值反例、检索模式解析与日志分页边界；`tests/integration/retrieval.integration.test.ts` 使用真实测试库（PostgreSQL 19 + pgvector，9/9 迁移）、真实 Redis 独立 DB（`/9`）、真实 SMTP sink 与本地真实 HTTP Embedding server（不经队列/Worker），覆盖：认证/显式同源 Origin/严格校验/跨用户与删除 KB 统一 404 且无 Embedding 与日志副作用；关键词命中引用（含 kb_id/chunk_index）与 no_hit 不调用 Embedding、写两条日志且 sources 无 text；未配置 Embedding 时 hybrid 降级并标记 degraded，配置后真实查询向量融合排序、阈值/TopK、显式 vector 模式、空 KB hybrid no_hit 不调用 Embedding；Embedding 500 时 hybrid 降级 keyword、显式 vector 返回 503 且不写日志、恢复后成功；排除 stale/failed/禁用分块、已删分块/资料、processing 资料、禁用资料分块，无向量分块可由关键词召回，多 KB 服务只融合本人两库且忽略他人 kb_id，日志仅记录生效 KB；检索日志按用户隔离、分页与非法分页 400。定向回归另执行既有 `tests/integration/chunks_reindex.integration.test.ts`（T10）确认无回归。全量 Vitest 交远程 CI；本轮证据路径 `output/t13_unit.log`、`output/t13_integration.log`、`output/t13_regression_chunks_reindex.log`、`output/t13_typecheck.log`、`output/t13_lint.log`、`output/t13_format_check.log`、`output/t13_config_check.log`、`output/t13_license_check.log`、`output/t13_build.log`、`output/t13_openapi_check.log`。
- 长期记忆、反馈、用量与通用设置测试（T15）：`tests/unit/memory_validation.test.ts` 与 `tests/unit/account_data_validation.test.ts` 覆盖记忆内容 trim/1–500 长度边界/未知字段拒绝/更新至少一字段与仅允许 content/enabled、反馈 rating/note≤1000/空白归一/严格字段、用量 window 默认与非法值、通用设置默认值/部分更新/错误类型与范围/未知字段拒绝及 `QUOTA_MAX_MEMORIES` 默认 200 与 1–5000 边界（`tests/unit/config.test.ts`）。`tests/integration/memory.integration.test.ts` 与 `tests/integration/account_data.integration.test.ts` 使用真实 PostgreSQL 测试库（含 pgvector）、真实 Redis 独立 DB（`/16` 记忆、`/17` 账户数据）、真实 SMTP sink 与本地真实 HTTP Embedding/SSE 服务，覆盖：认证/显式同源 Origin/严格校验无副作用；记忆创建/列表 `updated_at DESC, id DESC`/更新/软删除仅本人可见，跨用户与已软删除统一 404；单条 >500 与 `QUOTA_MAX_MEMORIES=2` 配额 409 `MEMORY_LIMIT_EXCEEDED` 及软删除释放名额；关闭总开关后问答不注入、单条禁用/软删除排除、最近 20 条顺序与截断、恶意记忆尖括号转义且只出现在独立 `user` 消息、`chat.memory_injected` 仅含 run_id/count；反馈从本人 run 快照 question/answer、`status=pending`、跨用户 404、列表按用户隔离分页、PATCH 仅允许 note 且拒绝 rating/status、清空归一 null；用量 summary `24h/7d/30d` 窗口聚合、成本/延迟/错误率精度与跨用户隔离、检索日志仅本人；设置 GET 默认值自动补齐、PATCH 部分更新、事务注入失败保留原值、非法/未知字段 400 不落库。定向命令：`npx vitest run tests/unit/memory_validation.test.ts tests/unit/account_data_validation.test.ts tests/unit/config.test.ts tests/unit/chat_validation.test.ts`（4 文件 26 用例通过）、`npx vitest run tests/integration/memory.integration.test.ts tests/integration/account_data.integration.test.ts`（2 文件 6 用例通过）及既有 `tests/integration/chat.integration.test.ts` 回归（7 用例通过）；证据路径见 `docs/development_task_queue.md` 本轮记录（`output/t15_*`，gitignored）。
- 备份导出/导入与账号注销测试（T16）：`tests/unit/backup_validation.test.ts` 覆盖备份 v1 严格 schema、导出/导入表单字段与 overwrite 字符串 `'true'`、弱密码/超大/损坏文件、明文/加密信封校验与 PBKDF2 600,000 参数、错误密码/篡改 `BACKUP_DECRYPT_FAILED`、密码暂存加解密与下载签名验签（6 用例通过）。`tests/integration/backup.integration.test.ts` 使用真实测试库（PostgreSQL 19 + pgvector，9/9 迁移）、真实 Redis 独立 DB（`/18`）、真实 BullMQ `ragbase-backup` Worker、真实 SMTP sink 与本地私有存储，覆盖：认证/显式 Origin/弱密码/活跃任务 409/`Idempotency-Key` 重放与冲突；明文导出 `include_trash=false/true` 内容范围、排除模型配置/密钥/向量/原始对象、仅本人列表/详情与跨用户 404、签名下载与篡改签名 403、附件响应头；加密导出 600k 信封与明文不泄露、密码密文不持久化；导入错误密码/损坏文件/`overwrite=false`/跨源不改变原数据；有效加密导入后旧数据替换、全实体新 UUID 与引用重映射、旧 OSS key 生成 cleanup_jobs 并由真实 `processCleanupJob` 删除对象、分块 stale 无向量、配置 embedding 时自动创建 `source_type=reindex` 任务、模型服务/用量保留；构造重复同名 active KB 的合法备份使导入 Worker 事务失败为 `BACKUP_IMPORT_FAILED` 且原知识库/记忆回滚保留；注销用真实 `delete_account` 邮件验证码（错误码 400 不变、缺 Origin 403），正确码 204 并清除 Cookie、旧会话 401、用户匿名化 `deleted+<id>@deleted.invalid`、邮箱可重新注册新用户、会话/记忆/反馈/检索日志/用量/设置/模型/备份任务与对象清理、知识库 `deleting` + cleanup_jobs 由真实清理处理器删除对象与数据库行、审计 `account.delete`。定向命令：`npx vitest run tests/unit/backup_validation.test.ts`（6 用例通过）、`npx vitest run tests/integration/backup.integration.test.ts`（3 用例通过）。真实阿里云 OSS 下载/上传/删除未在 T16 联调，本地私有存储适配器结果不视为真实 OSS 通过；全量 Vitest 交远程 CI，证据路径见 `docs/development_task_queue.md` 本轮记录（`output/t16_*`，gitignored）。
- 原型基准采集（T17）：`scripts/capture_ui_baseline.ts`（`npm run ui:baseline`；Playwright 1.66.1 + Chromium 1260 headless；本地 `PLAYWRIGHT_BROWSERS_PATH` 不存在时自动回退 `~/.cache/ms-playwright`）加载 `docs/prototype/ragbase_personal.html`，每用例独立 browser context、冻结时钟 `2026-12-22T12:00:00+08:00`、禁用原型持久化与动画/过渡、等待 `hashchange` 后注入界面状态并渲染（双阶段状态注入），保证原型未改时重复运行确定性。锁定夹具 `tests/fixtures/ui/visual_baseline_dataset_a.json`、`visual_baseline_dataset_b.json`、`prototype_design_tokens.json`；采集 67 用例/284 张基准图（15 主路由×6 视口×light+forced dark、4 兼容别名×2 视口、9 空态用例×2 视口、39 组件/状态用例×2 视口）与 60 组最终渲染 computed style token，输出 `output/ui_acceptance/baseline/{manifest.json,tokens.json,coverage.json}` 与 `<route>/<viewport>/<caseId>__<theme>__<viewport>.png`。默认重跑跳过已存在截图并绑定原型 SHA-256，原型变化或需重拍必须 `--force` 并记录原因。实际命令与结果：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx scripts/capture_ui_baseline.ts --force` 通过（67 用例/284 张/60 组 token，0 error、0 missing）；再次运行同命令（无 `--force`）3s 跳过并通过，manifest/tokens 保持 284/60；Python 校验 284 个 PNG 全部存在、PNG IHDR 尺寸与视口一致、文件 SHA-256 与 manifest 一致、无空/过小文件；`npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run format:check` 均通过；`git diff -- docs/prototype/ragbase_personal.html` 为空。未跑全量 Vitest（交远程 CI）；证据 `output/t17_*` 与 `output/ui_acceptance/baseline/`（均 gitignored）。原型缺口与覆盖矩阵见 manifest 的 `prototypeGaps`/`stateCoverage`。
- 本地启动或复用测试库的参考命令（凭据从本地 `config/.env.local` 读取，不打印值）：
  - `export TEST_DATABASE_URL="$(node -e "process.loadEnvFile('config/.env.local'); const u=new URL(process.env.DATABASE_URL); u.pathname='/ragbase_test'; process.stdout.write(u.toString())")"`（开发库名替换为专用测试库名，且管理员需先创建该库与 `vector` 扩展）
  - `npm run test:integration`

- 本地若缺少 PostgreSQL/Redis 等依赖，不得伪造通过；应标明未执行原因，并在具备环境后补跑或依赖远程 CI。
- 推送到 `develop`、PR 或发布前由 GitHub Actions 运行 CI 全量检查；CI 必须使用 `npm ci`、锁定版本的真实测试服务/容器，并保存测试报告与失败日志。
- CI 失败时不得将任务标 `done`；修复后重新运行，若失败与本次改动无关需给出证据并单独登记。
- 不将全量 Vitest 作为日常本地命令；防止资源耗尽与拖慢 75 分钟时间盒。

## 9. 失败、flaky 与隔离

- 禁止通过增加重试次数掩盖不稳定测试；默认不重试。确需重试的 E2E 仅允许最多 1 次，并记录首次失败截图/trace 与根因。
- 失败测试不得删除、跳过或改断言；无法立即修复时用 `test.skip`/隔离仅限已登记且有负责人、到期日的临时状态，并保留原失败证据。
- 同一 flaky 测试连续两次失败必须停止自动重试，记录环境和复现步骤，修复根因后恢复。
- 测试超时必须有明确上限；异步用例不得使用无界 `waitForTimeout` 代替状态等待。

## 10. 覆盖率与报告

- 初期不以单一覆盖率百分比替代质量门禁；关键模块（认证/会话、权限隔离、配额、状态机、备份加解密、SSRF、检索融合、导入管线）必须有成功/失败/边界/越权用例。
- 若生成覆盖率报告，只统计 `src/` 业务代码，排除生成文件与测试代码；报告作为改进依据，不得为了百分比写无断言测试。
- 测试报告和截图保存到 `output/test_reports/` 或 `output/ui_acceptance/`（按验收类型）；任务队列记录实际命令、结果和证据路径。
- 报告必须如实列出未执行项、环境缺口和已知限制，不得只写“全部通过”。

### 6.6 知识库详情测试（2026-12-23）
- 单元：`tests/unit/ui_kb_detail.test.ts` 19 用例通过，覆盖资料排序及 `updated_at/id` 同值 tie-break 与服务端一致、筛选/标签解析、状态映射、历史去重裁剪、结果摘要与 token 估算兜底、批量操作与模态校验等纯函数；`npx vitest run tests/unit/ui_kb_detail.test.ts` → 19 passed，`tests/unit/retrieval_scoring.test.ts` 17 passed（2 文件 36 用例，`tmp/t23_unit_final.log`）。本地未跑全量 Vitest，交远程 CI。
- 真实浏览器功能验证（`tmp/t23_functional.ts`，本地 `next start -p 3107` + 真实邮箱验证码登录 + `embedded-postgres` 19 native 无 pgvector 兼容库 + Redis `/15`）：9 步全部通过（核心加载真实 API/信息、新建文件夹、批量标签与标签筛选、`q` 搜索、搜索配置 PATCH、真实检索降级 keyword 与引用/60 token、无结果空态、`processing` 轮询与失败弹窗、空库/无库不崩溃）；报告与截图存 `output/ui_acceptance/current/knowledge_base_detail/functional_report.json`、`functional/`（gitignored），`pageErrors=[]`、无意外 console error。
- 视觉回归：采集脚本 `tmp/t23_capture_kb.ts` + `tmp/t23_diff.py` 对 5 状态×2 视口计算 RGB 任一通道绝对差 >8：桌面 0.5660%/0.5494%/0.6388%/0.9946%/0.6355%（≤1.0%），移动 1.1380%/0.9117%/1.3525%/0.9628%/0.9737%（≤1.5%），10/10 达标；关键几何误差 ≤1px（≤2px），见 `diff_report.json`、`geometry_report.json`（gitignored）。
- 静态检查：`npx tsc --noEmit`、`npm run build`（Next 16.5.3，构建后恢复 `next-env.d.ts`）通过；后端仅在检索 citation 增加可空 `token_count`（取 `chunks.token_count`，不改表结构/迁移/依赖/错误码）；T21 记录的官方 PostgreSQL 19 + pgvector 迁移/集成测试本机仍未实跑，需远程 CI 或具备官方环境时补跑，兼容库结果不等价生产迁移。既有条件性人工阻塞保持队列记录。

### 6.5 知识库列表测试（2026-12-23）
- 单元：`tests/unit/ui_kb_list.test.ts` 6 用例通过，覆盖相对时间边界与取整、排序稳定性且不修改原数组、创建/编辑表单校验、批量选择切换与可见集裁剪、单删名称精确确认、列表响应防御解析；`output/t22_unit.log`/`tmp/t22_unit.log`（gitignored）。本地未跑全量 Vitest，交远程 CI。
- 真实浏览器功能验证（临时脚本 `tmp/t22_functional.ts`，本地 `next start -p 3107` + 本地 SMTP sink 真实邮箱验证码登录 + PostgreSQL `embedded-postgres` 19 native 去 pgvector 兼容库 + Redis `/15`，仅用于 UI/API 真实链路，不等价官方 PostgreSQL 19 + pgvector 1.0.0 迁移验证）：11 项通过，覆盖加载骨架与空态、500 错误与重新加载、创建校验与真实 POST、搜索防抖真实 `q` 请求及无结果/清空、排序与 Escape 焦点恢复、更多菜单与 PATCH 编辑、单删错误名称禁用/正确名称解锁/软删 `deleted_at`/撤销恢复 null、批量键盘选择/全选/取消/故障注入部分失败及恢复、批量全部成功删除与恢复、模态框 Escape 与重名 409 内联错误、390×844 批量条几何与无横向溢出；报告与截图存 `output/ui_acceptance/current/knowledge_bases/functional_report.json`、`functional/`（gitignored）。控制台仅记录测试人为触发 500/404/409 的预期资源错误，`pageErrors` 为空。
- 静态检查：`npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run build`（Next 16.5.3，构建后恢复 `next-env.d.ts`）通过；本轮未修改后端 API、数据库 schema 或迁移，无新增迁移测试断言；T21 记录的官方迁移/集成测试未在本机实跑仍需远程 CI 或具备官方环境时补跑，不得将兼容库结果视为生产迁移已通过。既有条件性人工阻塞保持队列记录。

### 6.4 对话页测试（2026-12-23）
- 单元：`tests/unit/ui_chat_page.test.ts` 7 用例 + `tests/unit/ui_chat_home.test.ts` 6 用例，共 2 文件 13 用例通过（含 citation 百分比取整与新增一位小数 `formatCitationPercentPrecise` 的 clamp/边界/格式断言）；`output/t21_unit.log`（gitignored）。本地未跑全量 Vitest，交远程 CI。
- 真实浏览器功能验证（临时脚本 `tmp/t21_functional_browser.mjs`，本地 `next start -p 3106` + 真实 Better Auth session + 本地 OpenAI 兼容 HTTP SSE stub + `embedded-postgres` 19 无 pgvector 兼容迁移库，仅用于 UI/SSE 链路，不等价官方 PostgreSQL 19 + pgvector 1.0.0 迁移验证）：13 项通过（Shift+Enter/Enter、真实 SSE 与停止按钮、部分回答保留、DB `cancelled`、流中断保留与重试、重新生成完整回答、反馈点赞持久化、handoff 自动发送与 URL 清理、记忆弹窗与 Escape、无 console/page error）；`tmp/t21_core_browser.mjs` 12 项通过（来源弹窗打开/聚焦 #1/#2、Escape/X/遮罩关闭与焦点恢复、附件 chip、知识库选择、无 console error）；`tmp/t21_feedback_history.mjs` 验证刷新后历史反馈选中态回显。报告均存 `output/ui_acceptance/current/chat/functional/`（gitignored）。
- 静态检查：`npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run build` 通过；`tests/integration/database_migration.integration.test.ts` 已同步断言迁移总数 9→10，但本轮未在本机实跑官方 `npm run db:migrate` 与迁移集成测试（本机缺官方 PostgreSQL 19 + pgvector 1.0.0 环境），需远程 CI/后续环境补跑，不得将兼容库结果视为生产迁移已通过。既有条件性人工阻塞保持队列记录。

## 11. 完成检查清单

- [ ] 改动相关单元测试已新增/更新并本地定向通过。
- [ ] 接口/数据库/队列改动有集成测试或明确未执行原因。
- [ ] 权限隔离、失败路径、边界、取消/重试有覆盖。
- [ ] UI 改动有截图 diff 证据且阈值达标；无阈值/mask 作弊。
- [ ] 未使用真实密钥/隐私数据；测试替身不伪造生产成功。
- [ ] 全量测试已由远程 CI 执行；T37 建立 CI 之前的脚手架/文档任务若尚不能跑全量，必须明确记录未跑项与后续补跑入口，不得标为“全量通过”。
- [ ] 失败与 flaky 有记录、负责人和修复计划。

### 6.1 全局壳与共享组件测试（2026-12-22）
- 单元：`tests/unit/ui_routes.test.ts`、`tests/unit/ui_api_client.test.ts` 覆盖路由注册/兼容别名/hash 解析/受保护判断/安全 next，以及 API 客户端 JSON/FormData/204/错误信封/网络错误归一/AbortError 保留。
- 真实浏览器：本地开发库（9/9 迁移）+ 临时 SMTP sink + `NODE_ENV=development next start` 走真实邮箱验证码登录；Playwright 固定时钟采集桌面/移动/深色壳层并验证未登录跳转、兼容别名、账户菜单键盘焦点、移动端展开/关闭、0 console/page error；临时探针页验证 Modal/ConfirmDialog/Toast/Tabs/Pagination/ErrorBoundary 交互与焦点行为，证据为 `output/t18_shell_report.json`、`output/t18_probe_report.json` 与 `output/ui_acceptance/current/shell/diff_report.json`（均 gitignored）。本地只跑定向单测与壳层验证，全量 Vitest 仍由远程 CI 执行。

### 6.2 登录与认证 E2E 测试（2026-12-22）
- 单元：`tests/unit/ui_auth_form.test.ts` 6 用例覆盖邮箱 trim/大小写/格式/长度边界、6 位数字验证码、倒计时向上取整与 deadline 边界/上下限、发送错误到限流/SMTP/网络反馈与锁定秒数、停用与普通验证失败映射、协议链接解析；与既有 `ui_routes`、`ui_api_client` 定向复跑共 3 文件 18 用例通过。
- E2E：`tests/e2e/auth.spec.ts` + `playwright.config.ts` + `npm run test:e2e`（Playwright 1.66.1，本地需先 `npm run build` 且本地 PostgreSQL/Redis 可用；测试进程启动真实 `next start`、真实 TCP SMTP sink `tests/support/smtp_sink.ts`，使用 Redis `/15` 并在前后清理合成账号/验证码/审计）。串行用例覆盖：密码模式邮箱/密码前置校验且无协议勾选框；开放注册（`?email=` 预填、验证码倒计时/发送、注册后跳转 `next`）→账户菜单退出→`/login?logout=1`“已退出登录”→密码重新登录；已注册账号切换验证码登录（60→59 秒倒计时与解锁重发、真实 SMTP 验证码登录跳转）、未知邮箱显示“该邮箱尚未注册，请先注册”并带 email+next 跳注册；停用账号停用面板（禁用登录按钮、无会话 Cookie、“使用其他邮箱”清空并聚焦）；忘记密码两步流程（`step=password` 刷新保持、确认重置后 `/login?reset=1` 不自动登录、新密码登录成功）；登录验证码 SMTP 失败错误与重发锁；站点公告显示、关闭后刷新仍隐藏。
- 证据与边界：`output/t19_e2e.log`、`output/t19_unit.log`、`output/t19_login_report.json`、`output/ui_acceptance/current/login/{diff_report,geometry_report}.json`（均 gitignored）；本地真实 SMTP 链路使用真实 SMTP/TCP + Nodemailer，未用 mock 成功替代真实发送。生产阿里云 SMTP 凭据与真实邮件投递仍为上线条件项；全量 Vitest 交远程 CI。

### 6.3 首页/新对话测试（2026-12-22）
- 单元：`tests/unit/ui_chat_home.test.ts` 6 用例覆盖 `resolveSelectedKbIds`/`resolveKbLabel`（全部/单个/缺失/去重、空知识库）、`isAttachableDocument`（仅 indexed 且启用且非 image）、`toggleAttachmentSelection`（新增/移除/5 个上限）、`shouldSendOnComposerKey`（enter 与 ctrl_enter、Shift/Ctrl/Meta/IME 组合）、`normalizeHomeDraft`（trim、空、4000/4001 字边界）、`buildChatHandoffPath`（问句与附件参数编解码、空附件）。与 `ui_routes`、`ui_api_client` 定向复跑共 3 文件 18 用例通过；本地未跑全量 Vitest（交远程 CI）。
- 浏览器真实链路（临时采集脚本，不提交）：用 `next start` + 开发 PostgreSQL/Redis `/15` + 真实 SMTP sink 登录真实用户，经公开 API 创建 3 个知识库、1 个模型服务/chat 模型/绑定和 1 条 indexed 文本资料；验证默认/空态/无模型/知识库浮层桌面与移动截图 diff、知识库选择、模型浮层与 Escape 焦点恢复、附件选择真实资料 chip、点击外部关闭、中断 `POST /api/v1/chat/sessions` 的错误 Toast 与草稿保留、解除中断后真实创建会话并跳转 `/chat/{id}?ask=...&attachments=...` 且 GET 会话返回 3 个知识库 ID、移动端 `overflowX=false` 与按钮可访问名称；完成后清理合成用户及其知识库/资料/会话/模型服务和 Redis `/15`。
- 证据：`output/t20_home_report.json`、`output/ui_acceptance/current/home/{diff_report,geometry_report}.json`、`*_compare.png`、`output/t20_{capture,build,unit,typecheck,lint,format_check,config_check,license_check}.log`（均 gitignored）；`npm run test:e2e` 现有套件未新增 T20 spec（页面级真实浏览器证据由上述采集脚本提供），生成中/无命中/对话错误由 T21 对话页真实 SSE 场景补测。


### 6.7 导入向导测试（2026-12-23）
- 单元：`tests/unit/ui_kb_import.test.ts` 13 用例覆盖来源参数解析、文件类型/大小/数量校验与图片仅存储提示、重复匹配与策略映射、步骤按钮文案与禁用判定、自定义文本输入整理、URL 列表解析与去重/协议校验；与 `tests/unit/ingestion_validation.test.ts` 定向复跑全部通过（`output/t24_unit_final.log`）。新增后端 `custom_text` 链路复用现有 `import_processor`/`import_jobs` 事务与重试契约，未新增迁移或自定义测试库；官方 PostgreSQL + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本不提交）：`tmp/t24_functional.ts` 在真实 `next start -p 3109`、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）与 Redis `/15` 上，经真实 UI 完成本地文件导入并断言私有存储文件内容一致、documents/import_jobs 落库；同名重复触发真实弹窗并选择覆盖后重传成功且不重复建文档；自定义文本真实 POST 落库 `raw_text` 含关键词、job queued；URL 真实入队且 doc `source_ref` 正确；空自定义文本禁用下一步；`errors=[]`，测试后清理虚拟知识库合成数据。证据 `output/t24_functional.log`。
- 视觉：`tmp/t24_capture_import.ts`（真实登录+真实 API/DB 种子，固定时钟与文件 fixture）采集 14 张，`tmp/t24_diff.py` RGB 任一通道绝对差 >8 计算，14/14 达阈值（桌面 ≤1.0%、移动 ≤1.5%），`output/ui_acceptance/current/knowledge_base_import/diff_report.json OK True`；详情见本规范 6.7 节与 UI 规范 6.7 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。


### 6.8 全局资料列表测试（2026-12-23）
- 单元：`tests/unit/ui_knowledge_items.test.ts` 8 用例覆盖二进制大小格式化、格式/文件图标类、状态映射（含无需索引）、时间筛选滚动窗口边界、列表查询参数构建、响应与 summary 防御解析、分页裁剪、标签校验与选择裁剪；`tests/unit/ingestion_validation.test.ts` 更新 `no_index`/`updated_after` 解析并新增 `status=none` 与非法 `updated_after` 用例；两文件共 13 用例通过（`tmp/t25_unit.log`）。未新增迁移或数据库 schema，官方 PostgreSQL 19 + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本）：`tmp/t25_functional.ts` 在真实 `next start -p 3111`、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）与 Redis `/15` 上，覆盖初始 KPI 24/21/1/1 与跨用户不可见、分页 20/4 行、列表/卡片切换、搜索资料名与知识库名、知识库/格式/pdf/status none/failed/pending/更新时间 30d 请求与结果、清除筛选、重命名 PATCH 落库、标签 PATCH 落库、单删、批量删除 `POST /documents/batch`、失败资料重试生成 queued reindex job、跨用户删/混合批删 404 且双方数据未变、无知识库时导入禁用与空态；`errors=[]`，测试后清理合成数据。证据 `output/t25_functional.log`。
- 视觉：`tmp/t25_capture_items.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 6 张，`tmp/t25_diff.py` RGB 任一通道绝对差 >8 计算，6/6 达阈值（桌面 0.3566%–0.4119% ≤1.0%、移动 0.3345%–0.4469% ≤1.5%），`output/ui_acceptance/current/knowledge_items/diff_report.json ok=true`；详见 UI 规范 6.8 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

### 6.9 资料详情与重建测试（2026-12-23）
- 单元：`tests/unit/ui_knowledge_item_detail.test.ts` 8 用例覆盖资料/分块 DTO 防御解析、状态与文件视觉映射、标签校验、重建参数校验（大小 200–4000、重叠 0–200 且小于大小）、`systemDefaultReindexParams()` 为 1000/64、`initialReindexParams()` 读取文档参数、预览源选择与文本分块/截断、分块状态/只读判断；`npx vitest run tests/unit/ui_knowledge_item_detail.test.ts` 通过（`tmp/t26_unit.log`）。未新增迁移或数据库 schema，官方 PostgreSQL 19 + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本）：`tmp/t26_functional.ts`（`output/t26_functional.log`，`errors=[]`）在真实 `next start -p 3111`、真实 `worker:import`（`NODE_OPTIONS=--conditions=react-server`）、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）、Redis `/15` 与本地真实 HTTP OpenAI 兼容 Embedding 服务（通过真实模型服务/模型/绑定 API 配置）上，覆盖详情 2 分块读取、搜索无结果/清空、编辑文本/标签 PATCH 先 stale 后由 Worker 重嵌入恢复 indexed 且刷新显示新文本、processing/failed 不弹编辑框 Toast 正确、404、重建参数校验/预览/确认/提交真实 reindex 任务由 Worker 成功替换并包含原文尾部、`?job=` 轮询、同 `Idempotency-Key` 返回同一任务、跨用户 GET 资料与 PATCH 分块 404；结束时清理合成 KB/资料/任务/模型并保留当前会话。
- 视觉：`tmp/t26_capture.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 14 张，`tmp/t26_diff.py` RGB 任一通道绝对差 >8 计算，14/14 达阈值（详情桌面 0.4458%–0.488%、移动 0.6802%–1.115%；重建桌面 0.4479%–0.9157%、移动 0.8558%–1.1144%），`output/ui_acceptance/current/{knowledge_item_detail,knowledge_item_reindex}/diff_report.json` 均 `ok=true`；详见 UI 规范 6.9 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

### 6.10 模型服务测试（2026-12-23）
- 单元：`tests/unit/ui_ai_services.test.ts` 6 用例覆盖 5 个供应商与更多/展开/搜索、密钥仅尾号、服务表单校验与 patch 生成、模型重名校验、绑定/测试目标/筛选、状态摘要与无 rerank 预设；`npx vitest run tests/unit/ui_ai_services.test.ts` 通过（`tmp/t27_unit.log`）。未新增迁移或数据库 schema，官方 PostgreSQL 19 + pgvector 集成测试仍需远程 CI/具备官方环境时补跑。
- 真实浏览器功能（临时脚本）：`tmp/t27_functional.ts`（`output/t27_functional.log`、`output/t27_functional_report.json`，13/13 PASS，`errors=[]`）在真实 `next start -p 3112`、真实邮箱验证码登录（本地 SMTP sink）、开发 PostgreSQL（embedded-postgres 19 native 无 pgvector 兼容库）、Redis `/15` 与本地真实 HTTP OpenAI 兼容上游上，覆盖未配置 5 供应商+更多/展开/搜索、预设新增服务与真实 POST/自动 chat 绑定/接口与 DB 无明文密钥、挂起上游时连接测试只发 1 个请求并呈现检查中→连接通过→已验证、上游 500 脱敏失败与 `last_test_status=failed`、留空 key 编辑改名保留旧 key、轮换新 key 后真实上游 Authorization 更新、默认模型页新增 embedding 与 fallback_chat 并 PUT 持久化、全部模型页编辑并设为默认、绑定模型与服务删除 409 阻止、绑定中服务停用 409 阻止及清空绑定后停用/启用、390 移动端列表/详情/返回与 tab 切换、清空配置回未配置空态；结束后清理合成功能账号。修复调试记录：默认模型页补齐模型编辑器；停用被绑定服务 409 捕获后关闭弹窗并显示内联错误与 Toast。
- 视觉：`tmp/t27_capture.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 8 张，`tmp/t27_diff.py` RGB 任一通道绝对差 >8 计算，8/8 达阈值（桌面 0.6319%–0.8126% ≤1.0%、移动 0.1033%–1.4820% ≤1.5%），`output/ui_acceptance/current/ai_services/diff_report.json ok=true`；`tmp/t27_geometry.mjs` 关键框最大误差 0px。详见 UI 规范 6.10 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

### 6.11 用量统计测试（2026-12-23）
- 单元：`tests/unit/ui_usage_page.test.ts` 6 用例覆盖默认 30d 与窗口路径、summary/breakdown 解析、畸形明细丢弃不造行、空载荷、数字/场景/分组计数格式化与时间回退；`tests/unit/ui_routes.test.ts` 新增 `/usage` 激活「模型服务」；`npx vitest run tests/unit/ui_usage_page.test.ts tests/unit/ui_routes.test.ts tests/unit/account_data_validation.test.ts` 3 文件 18 用例通过（`tmp/t28_unit.log`）。`tests/integration/account_data.integration.test.ts` 已把 summary 精确断言扩展为包含 `breakdown` 并用真实 createdAt 校验 `last_called_at`，因本机无官方 PostgreSQL 19 + pgvector 环境未本地执行，交远程 CI。
- 真实浏览器功能（临时脚本）：`tmp/t28_functional.ts`（`output/t28_functional.log`、`output/t28_functional_report.json`，15/15 PASS，`ok=true`）在真实 `next start -p 3112`、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实 `/usage/summary` 30d 聚合与跨用户排除、延迟真实响应时加载骨架 `aria-busy`、默认 30d 8 次/1,880 Tokens/3 组明细、7d 7 次/680 Tokens/2 行、24h 2 次/80 Tokens/1 行、清除用量按钮明确暂未开放且不删数据、故障注入一次 503 的错误态与重试恢复真实数据、模型服务导航、空账号空态三卡片与发起对话跳首页、390 移动端无横向溢出/表格内部滚动/窗口切换；结束后清理合成账号。
- 视觉：`tmp/t28_capture.ts`（真实登录+真实 API/DB 种子，固定时钟）采集 4 张，`tmp/t28_diff.py` RGB 任一通道绝对差 >8 计算，4/4 达阈值（桌面 0.4273%/0.5931% ≤1.0%、移动 0.8819%/1.3419% ≤1.5%），`output/ui_acceptance/current/usage/diff_report.json ok=true`；`tmp/t28_geometry.mjs` 关键框最大误差 1px。详见 UI 规范 6.11 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

### 6.12 通用设置与关于页测试（2026-12-23）
- 单元：`tests/unit/ui_settings_about.test.ts` 5 用例覆盖设置畸形/缺失回退默认值、有效值解析与仅变化字段 PATCH 补丁、脏字段计数与状态文案、主题切换、macOS 平台检测与发送快捷键标签、关于页默认 7 行/真实版本、空站点配置不渲染备案/协议行、安全 HTTPS 链接过滤与标题回退；`npx vitest run tests/unit/ui_settings_about.test.ts tests/unit/ui_routes.test.ts tests/unit/ui_api_client.test.ts` 3 文件 17 用例通过（`tmp/t29_unit.log`）。未改数据库 schema/迁移与 API 契约，沿用现有设置/站点配置集成测试，无官方 PostgreSQL 19 + pgvector 环境时由远程 CI 覆盖。
- 真实浏览器功能（临时脚本）：`tmp/t29_functional.ts`（`output/t29_functional.log`、`output/t29_functional_report.json`，26/26 PASS，`ok=true`）在真实 `next start -p 3113`、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实设置 API 默认值、设置页结构/真实导航 href、修改两项显示「已更改 2 项」、还原服务端值、真实 PATCH 200 落库与刷新回显、主题即时预览与还原、主题保存 PATCH 深色并在关于页保持生效、离开页面未保存草稿不泄漏、故障注入一次 503 保存失败保留草稿/服务端不改值/错误 Toast 与 `role=alert` 且无成功 Toast、重试后落库、关于页默认无空备案/协议行且无假 `v5.0.1`、站点配置备案号/HTTPS 隐私链接渲染且 `javascript:` 链接被忽略、返回对话跳首页、390 移动端设置/关于无横向溢出、空账号无虚假 badge；结束后清理合成账号并恢复站点配置。
- 视觉：`tmp/t29_capture.ts`（真实登录+真实 API/DB 造数，固定时钟）采集 12 张（设置 4 状态×2 视口、关于 2 状态×2 视口），`tmp/t29_diff.py` RGB 任一通道绝对差 >8 计算，12/12 达阈值（设置桌面 0.2512%/0.2512%/0.3386%/0.4479% ≤1.0%，设置移动 0.4788%/0.4788%/0.4788%/1.1769% ≤1.5%；关于桌面 0.5259%/0.6133% ≤1.0%，关于移动 1.3541%/1.3541% ≤1.5%），`output/ui_acceptance/current/{settings_general,about}/diff_report.json` 均 `ok=true`；关键框与活原型比对最大误差 0px（两份 `geometry_report.json ok=true`）。详见 UI 规范 6.12 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

### 6.13 长期记忆页测试（2026-12-23）
- 单元：`tests/unit/ui_memories.test.ts` 9 用例覆盖记忆响应防御解析/过滤畸形行、总开关默认值解析、按 `updated_at DESC, id DESC` 稳定排序且不修改输入、替换/新增去重/按 id 删除、1–500 Unicode 码点校验与空内容 add/edit 区分文案、推荐标签、固定时钟相对时间边界、总开关摘要/说明/Toast 文案；`npx vitest run tests/unit/ui_memories.test.ts tests/unit/ui_settings_about.test.ts tests/unit/ui_routes.test.ts` 3 文件 20 用例通过（`tmp/t30_unit.log`）。未改数据库 schema/迁移与 API 契约，沿用既有 memory 集成测试，无官方 PostgreSQL 19 + pgvector 环境时由远程 CI 覆盖。
- 真实浏览器功能（临时脚本）：`tmp/t30_functional.ts`（`output/t30_functional.log`、`output/t30_functional_report.json`，18/18 PASS，`ok=true`）在真实 `next start -p 3115`、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实 API 初始总开关/记忆/回收站、页面初始回显与相对时间、`/memories` 跳转、推荐标签、空/501 字符前端拦截不发请求、新增 503 保留草稿/不伪报/重试落库、单条停用 503 状态保持与重试持久化、编辑取消/空内容/503 保留草稿与重试落库、总开关 503 不翻转与重试关闭/刷新持久化/再开启、删除取消无副作用、删除 503 弹窗保留与重试移入回收站及 badge 更新、清空全部部分 503 如实展示剩余与错误并可重试清空、空账号无虚假 badge、390 移动端操作可达无横向溢出；结束时清理合成账号并恢复 admin 邮箱。
- 视觉：`tmp/t30_capture.ts`（真实登录 + 真实 API/DB 造数，固定时钟）采集 6 张（core/empty/off × 2 视口），`tmp/t30_diff.py` RGB 任一通道绝对差 >8 计算，6/6 达阈值（桌面 0.2326%/0.2566%/0.2326% ≤1.0%，移动 0.2786%/0.2786%/0.2786% ≤1.5%），`output/ui_acceptance/current/settings_memory/diff_report.json` 为 `ok=true`；关闭态因基线未收录，与同条件活原型补充截图对照；关键框与活原型比对 `max_abs_error=0.02px`（`geometry_report.json ok=true`）。详见 UI 规范 6.13 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。


### 6.14 数据与回收站页测试（2026-12-23）
- 单元：`tests/unit/ui_data_backup.test.ts` 11 用例覆盖字节格式（408 B/12697 B→12.4 KB/GB）、时间与非法回退、回收站 30 天到期与整日剩余、无备份/逾期/未逾期提醒、导出/导入密码校验、文件空/50MB 校验、错误码映射（错密码/损坏/冲突/网络/校验）、任务各状态与导入成功重建索引/解密失败可读、仅 queued/running 活跃与下载 URL 安全、邮箱脱敏；`npx vitest run --config vitest.config.ts tests/unit/ui_data_backup.test.ts` 1 文件 11 用例通过（`tmp/t31_unit.log`）。`npx tsc --noEmit`、定向 eslint `--max-warnings=0`、变更文件 Prettier 与 `npx next build` 通过。未改数据库 schema/迁移与 API 契约，沿用既有 backup/trash/account 集成测试，无官方 PostgreSQL 19 + pgvector 环境时由远程 CI 覆盖。
- 真实浏览器功能（临时脚本）：`tmp/t31_functional.ts`（`output/t31_functional_report.json`，`ok=true`，无页面错误）在真实 `next start -p 3117`、真实 backup worker、真实邮箱验证码登录（本地 SMTP sink）、embedded-postgres 19 native 兼容库、Redis `/15` 上验证真实标准导出 job 成功与签名下载、加密导出密码不一致前端拦截后成功与下载、标准覆盖导入提交 overwrite=true 成功并提示重建索引且回收站清空、加密导入错密码提示「备份密码不正确，或加密备份文件已损坏」且活资料数不变、损坏文件提示「备份文件不是有效的 JSON」、回收站恢复/彻底删除二次确认/清空二次确认、注销两步确认+真实验证码→跳 `/login`→旧会话 401→用户行匿名化状态 deleted 且邮箱释放。
- 视觉：`tmp/t31_capture.ts`（真实登录 + 真实 API/DB 造数，固定时钟）采集 8 张（4 状态×2 视口），`tmp/t31_diff.py` RGB 任一通道绝对差 >8 计算，8/8 达阈值（桌面 0.871%/0.714%/0.7579%/0.1974% ≤1.0%，移动 1.2492%/1.2963%/1.2492%/0.4278% ≤1.5%），`output/ui_acceptance/current/settings_data/diff_report.json ok=true`；1440/390 无横向溢出。`settings_data_reset_confirm` 因原型重置无后端 API 且正式版改为真实注销危险卡，不作像素通过声明（见 ADR-0045）。详见 UI 规范 6.14 节。本地仅跑改动相关定向测试/真实浏览器验证，未跑全量 Vitest（交远程 CI）。

### 6.15 站点管理与协议/备案公开页测试（2026-12-23）
- 单元：`tests/unit/ui_site_config_admin.test.ts` 5 用例 + 更新后的 `tests/unit/ui_settings_about.test.ts` + `tests/unit/ui_auth_form.test.ts`，`npx vitest run tests/unit/ui_site_config_admin.test.ts tests/unit/ui_settings_about.test.ts tests/unit/ui_auth_form.test.ts` → 3 文件 16 用例通过（`tmp/t32_unit.log`），覆盖站点配置 DTO 防御解析、站点名/Logo/Favicon/ICP/协议/公告校验、仅变化字段差异 PATCH、安全资产与协议 URL（拒绝 `javascript:`/`data:`/`http:`/控制字符）、公开页脚/协议链接模型、关于页默认站内链接与不安全配置回退，以及 `resolvePolicyHref` 不再接受危险协议。
- 静态检查：`npx tsc --noEmit`（`tmp/t32_typecheck.log`）、变更文件定向 `npx eslint ... --max-warnings=0`（`tmp/t32_lint.log`）、变更文件 Prettier 检查与 `npx next build`（`tmp/t32_build.log`，Next 16.5.3，构建后还原 `next-env.d.ts`）通过；构建存在既有 Turbopack 动态文件访问警告（`src/lib/ingestion/storage.ts`，非 T32 引入）。未改数据库 schema/迁移、API 契约、第三方依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 真实浏览器功能验证：`tmp/t32_functional_capture.ts`（`output/t32_functional_capture_report.json`，`ok=true`）在真实 `next start -p 3118`、真实 SMTP sink 邮箱验证码登录、embedded-postgres 19 native 兼容库、Redis `/15` 与固定时钟 `2026-12-22T12:00:00+08:00` 下验证：管理员真实 `PATCH /api/v1/admin/site-config` 保存与刷新持久化；客户端危险 URL 拦截且无请求；服务端故障注入 503 后保留草稿、显示可读错误并可重试成功；非法 Logo 返回 415「Logo 仅支持 PNG、JPG、WebP 或 SVG」；真实 SVG Logo 上传落 `assets/site/` 且刷新后公开页持久化；外部 HTTPS 协议链接带安全属性渲染；登录页站点名/Logo/公告联动；公开协议页与关于页备案/协议入口/安全外链；普通用户菜单隐藏「站点配置」、直接访问显示「无权限访问」、PATCH API 返回 403。`adminConsoleErrors=[]`、`userConsoleErrors=[]`，仅存在刻意注入 503/415/403 的预期资源错误日志；脚本结束恢复站点配置、清理临时账号与上传文件。
- 视觉采集：`tmp/t32_functional_capture.ts` 同步自采 `/admin/site-config`（顶部+底部）、`/privacy`、`/terms`、`/login`（含页脚）在 1440×900 与 390×844 截图并记录 `scrollWidth`/标题/页脚链接等指标（`output/t32_functional_capture_report.json`）；1440/390 均 `scrollWidth === innerWidth`、无横向溢出，无 console 错误。无原型基准页面采用设置/公开页 token 自检，不伪造 diff 阈值通过；登录页/关于页因 UI-17 合规入口变更旧基准，见 UI 规范 6.15。
- 本地仅跑改动相关定向单测与真实浏览器验证，未跑全量 Vitest（交远程 CI）；官方 PostgreSQL 19 + pgvector 集成验证等既有条件性人工事项保持队列记录。

### 6.16 响应式与全局状态总收口测试（2026-12-23）
- 变更检查：新增 `src/app/(app)/not-found.tsx` 与 `src/app/globals.css` 404 样式；`npx tsc --noEmit`、`npx eslint 'src/app/(app)/not-found.tsx' --max-warnings=0`、`npx prettier --check 'src/app/(app)/not-found.tsx' src/app/globals.css`、`npx next build` 均通过（`tmp/t33_{typecheck,lint,format,build}.log`；构建含既有 `src/lib/ingestion/storage.ts` Turbopack 警告，非 T33 引入）。未改 API、数据库 schema/迁移、依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 真实浏览器巡检：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx tmp/t33_responsive_audit.ts` → 19 路由 × 5 视口 = 95 次页面渲染 + 23 个弹窗/菜单/面板/侧栏状态 + 8 次兼容别名跳转，`output/t33_responsive_audit_report.json` 的 `ok=true`、`failures=[]`；覆盖 1440×900/1280×800/760×900/390×844/360×780 与长站点名/长公告/长知识库/长文档/长记忆/长对话/长引用，全部无横向溢出、无越界元素、无裁切、无 console/pageerror（仅 `not_found` 预期 404 资源日志 5 条单独归入 expected）。脚本使用真实登录与真实 API/数据库状态，结束后清理临时审计用户并恢复站点配置原值。
- 合规基准复核：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx tmp/t33_compliance_capture.ts` + PIL 像素比对生成 `output/t33_compliance_diff_report.json`（`ok=true`）：登录 default/error 与关于 core/empty 共 8 张，桌面掩码外 diff 0.2899%–0.6023%（≤1.0%）、移动 1.0673%–1.3541%（≤1.5%）；批准掩码仅覆盖 UI-17 新增公开页脚（登录）与新增协议行/按钮下移（关于），掩码外与旧原型基准差异均为既有已验收内容。
- 汇总：`output/t33_ui_closure_report.json` 汇总 16 个有原型页面的 diff 最大值（桌面 ≤0.871%、移动 ≤1.482%）与 3 个无原型新页面的 token/几何验收，`allPagesPass=true`、`P0=[]`、`P1=[]`、P2 四条逐条登记。未跑全量 Vitest，交远程 CI；官方 PostgreSQL 19 + pgvector 集成等既有条件性人工事项保持队列记录。

### 6.17 安全与接口回归测试（2026-12-23）
- 新增回归用例：`tests/integration/security_regression.integration.test.ts`（5 用例）与 `tests/unit/security_regression_scan.test.ts`（3 用例），未修改生产代码、API 契约、数据库 schema/迁移、依赖或环境变量。
- 接口与权限边界：未登录 GET 12 类资源接口均 401 且带一致 `request_id`；已登录跨站/缺 Origin 写操作均 403 且知识库/资料/导入任务/记忆/会话/备份计数与设置保持不变；跨用户对知识库、集合、检索、URL 导入、上传、资料详情/修改/删除/批量、记忆、会话/SSE 运行、模型服务/连接测试/绑定、备份详情/下载、回收站恢复/彻底删除均返回 404（下载伪造签名 403），逐表前后快照与关联计数相等；回收站目标保持软删；模型绑定保持原状。
- 认证与限流：真实 SMTP sink 验证码发送—校验登录链路验证 60 秒邮箱限流 429、`Retry-After`/`RateLimit-Remaining` 与无额外邮件投递；会话 Cookie 校验 `HttpOnly/Secure/SameSite=Lax/Path=/`；管理员站点配置缺 Origin 403、普通用户 PATCH 403；验证码库内哈希不含明文。
- 输入与边界：站点配置拒绝 `javascript:`/`data:`/HTTP/路径穿越/超长公告且不写审计；6 类 SSRF 目标 URL 全部 400 `URL_FORBIDDEN` 且不创建资料/任务；伪造可执行/图片上传 415、超 1MB 413 且无落盘；`../../escape.txt` 仅保留安全文件名、对象键限定在用户 UUID 目录内；记忆超配额 409 且计数不变；含 HTML 文本仅作为 JSON 字符串返回，静态扫描确认 `dangerouslySetInnerHTML` 仅位于静态 Provider 图标映射、无直接 `.innerHTML` 写入、外链均带 `noopener noreferrer`、无 `NEXT_PUBLIC_` 服务端变量泄漏、仓库/待提交文件无高置信密钥（排除已忽略的 `config/.env.local`）。
- 密钥与备份：验证码/会话令牌/合成模型 Key 不出现在日志、响应、数据库密文外字段或明文备份；模型服务仅返回尾号且数据库保存密文；备份下载返回 `Cache-Control: private, no-store` 与 attachment 头，篡改签名/过期签名 403；非法 JSON/跨站导入不触碰现有数据；重复知识库名触发导入事务失败 `BACKUP_IMPORT_FAILED` 后原知识库/记忆/计数完全保留。
- 实际命令与结果：`npx vitest run --config vitest.config.ts tests/unit/security_regression_scan.test.ts ...`（14 个安全相关单元文件）→ 14 文件 55 用例通过（`tmp/t34_security_unit.log`）；`TEST_DATABASE_URL=postgresql://.../ragbase_t34_test npx vitest run --config vitest.config.ts tests/integration/security_regression.integration.test.ts` → 1 文件 5 用例通过（`tmp/t34_security_integration.log`）；`npx tsc --noEmit`、变更文件 `npx eslint ... --max-warnings=0`、`npx prettier --check ...` 通过。汇总证据 `output/t34_security_report.json`（gitignored）。
- 本地环境边界：本机 embedded-postgres 19.0 无 pgvector 1.0.0 包，集成用例在独立 `ragbase_t34_test` 上仅针对已预迁移的兼容 schema 执行 API/事务/存储行为验证；测试文件检测到真实 `vector` 扩展或空库时仍调用 `runMigrations`，官方 PostgreSQL 19 + pgvector 迁移与全量集成验证由远程 CI/具备官方扩展的环境补跑，不将本地兼容 schema 记为 pgvector 迁移通过。本地未跑全量 Vitest，交远程 CI。

### 6.18 E2E 全流程与截图 diff 汇总报告（2026-12-23）
- 新增/调整：`tests/e2e/full_flow.spec.ts`（真实浏览器全流程）、`tests/e2e/auth.spec.ts`（协议链接定位限定在 `.auth-agreement`，修复 T32 新增公开页脚后 strict mode 冲突）、`playwright.config.ts`（`outputDir=output/playwright_artifacts`、`screenshot=only-on-failure`，保持 trace `retain-on-failure`，不放宽断言/重试）、`scripts/generate_e2e_summary_report.ts`（汇总 E2E + 逐页 diff 报告）。未修改生产代码、API 契约、数据库 schema/迁移、依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 全流程链路：`full_flow.spec.ts` 在真实构建产物 `next start -p 3104`、真实 PostgreSQL、Redis `/15`、真实 SMTP sink、真实 BullMQ 导入 Worker（`tsx src/workers/import_worker.ts`，`NODE_OPTIONS=--conditions=react-server`）与本地真实 HTTP OpenAI 兼容上游边界（仅替代外部付费供应商，支持非流式连接探测、SSE 流式问答、2048 维 Embedding）上，以唯一合成管理员邮箱走真实验证码登录，依次完成：模型服务新增与真实连接探测 → 添加 Embedding 模型并持久化 chat/embedding 绑定 → UI 创建知识库 → 详情页「新建/导入 → 自定义文本」上传 → 等待 Worker 真实解析/Embedding 写 chunks/文档 indexed → 首页选择该知识库发送问题 → 真实混合检索与 RAG SSE 回答包含资料唯一标记、打开引用资料弹窗 → 删除知识库进入回收站 → 数据与回收站页恢复（数据库核对知识库与资料 `deleted_at=null`）→ 管理员站点配置上传真实 SVG Logo、刷新持久化 → 独立公开上下文访问 `/login` 校验 Logo 真实渲染。测试结束恢复站点配置、删除上传 Logo 与合成账号/全部关联数据、清理 Redis；失败时保存全页截图、URL、API 日志、console/pageerror、失败请求到 `output/t35_e2e/failure_<stage>.{png,json}` 与 `output/playwright_artifacts/` trace/截图。
- 实际命令与结果：`npm run build` 通过（`tmp/t35_build.log`）；`npx tsc --noEmit` 通过（`tmp/t35_typecheck.log`）；`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx playwright test --config playwright.config.ts --reporter=list` → 7 用例通过（认证 6 + 全流程 1，`tmp/t35_e2e_all_final.log`）；`npx tsx scripts/generate_e2e_summary_report.ts` → `ok=true`，19 个页面/状态组全部通过、P0=0、P1=0、P2=4（`tmp/t35_report_generate.log`）。首轮失败证据保留：Worker 缺 `--conditions=react-server` 导致 `failure_import_document`，本机兼容库缺 pgvector 运算符导致 `failure_ask_question`，均在修复后重跑通过；中间证据不删除。
- 汇总与证据：`output/t35_e2e_flow_result.json`、`output/t35_e2e_diff_report.json`、`output/t35_e2e_diff_report.md`、`output/t35_e2e/*.png`、`output/t35_e2e/failure_*`、`output/t35_e2e_server.log`、`output/t35_import_worker.log`（均 gitignored）。逐页差异沿用 `output/t33_ui_closure_report.json` 的 19 个页面/状态组与 T33 阈值（桌面 ≤1.0%、移动 ≤1.5%、关键尺寸/位置 ≤2px、P0/P1 清零），T35 未修改任何阈值或 mask；无原型新页沿用 token + 5 视口几何验收。
- 本地环境边界：本机 embedded-postgres 19.0 无 pgvector 1.0.0；为让真实混合检索 SQL 在兼容库（`chunks.embedding` 为 text）上执行，本地临时库增加仅本地使用的 `halfvec` 类型与 cosine 距离 `<=>` 兼容运算符（`tmp/t35_pg_compat_operator.sql`，不提交、不改变生产代码/迁移），兼容库结果不视为官方 pgvector/HNSW 验证通过；官方 PostgreSQL 19 + pgvector 迁移、索引与全量集成验证仍交远程 CI/具备扩展环境补跑。真实供应商模型评测仍归 T36，不在本 E2E 中冒充真实供应商结果。
- 真实浏览器证据：`output/t35_e2e/{login,model_config,create_knowledge_base,import_document,ask_question,trash_restore,logo_config,logo_public_login,logo_public_login_public}.png`；`output/t35_e2e_flow_result.json` 记录上游请求（仅路径/模型/stream/是否含标记，不含密钥或正文）、8 阶段断言与数据库 ID。


### 6.19 CI 与部署脚本 dry-run（2026-12-23）
- CI 工作流：新增 `.github/workflows/ci.yml`，包含 `static`（`npm ci`、`config:check`、占位符生产配置拒绝、`typecheck`、`lint`、`format:check`）、`unit`、`security`（许可证、生产依赖高危漏洞审计、密钥/注入面扫描）、`integration`、`migration`、`e2e`、`visual`、`build` 与仅 PR→`main` 运行的 `release-gate`；push/pr 到 `develop`/`main` 触发，权限 `contents: read`，不使用真实生产 secrets，临时测试配置仅写到 runner 的 gitignored `config/.env.local`（chmod 600）。
- 官方环境验证：`integration`、`migration`、`e2e` 使用 `pgvector/pgvector:1.0.0-pg19` 服务容器与 `redis:8.12.2`（`--databases 64`），执行 `CREATE EXTENSION IF NOT EXISTS vector`；`migration` 连续迁移两次并断言 27 张表与 `chunks_embedding_hnsw_idx` 的 `USING hnsw`/`halfvec_cosine_ops`，补跑 `tests/integration/database_migration.integration.test.ts`；`e2e` 运行全量 Playwright 并在失败时上传截图/trace artifact。
- 视觉门禁：`npm run test:visual` 由 `scripts/verify_visual_baseline.ts` 校验 `output/ui_acceptance/baseline/manifest.json` 的 284 张 PNG 存在性、字节数、SHA-256、PNG IHDR 尺寸、原型文件 SHA-256 绑定、元数据 JSON，以及存在时的 T33/T35 收口报告（`allPagesPass=true`、P0/P1=0、E2E ok）；CI `visual` 作业先用 `npm run ui:baseline -- --force` 重采基准再校验。该脚本不重拍/不修改阈值，不代替真实页面截图 diff（真实证据由 UI 任务与远程 E2E 产生）。
- 部署 dry-run：`scripts/deployment_dry_run.sh` 在临时目录校验 Shell 语法、可执行位、systemd-analyze verify、Nginx 语法（本机 1.18 仅测试时替换 `http2 on`/端口，目标 Nginx 1.30.9 由静态断言保证）、Compose/systemd/工作流关键配置，并运行备份/恢复/回滚/发布脚本 `--dry-run`，断言不创建目录、不改 `current` 符号链接、不泄露合成配置秘密。
- 本地实际执行：`npm run test:visual` → `visual baseline check passed: 284 shots, prototype SHA-256 bound, PNG dimensions verified`（`tmp/t37_visual_check.log`）；`bash scripts/deployment_dry_run.sh` → 6 项检查全部通过（`tmp/t37_deployment_dry_run.log`）；`npm run license:check` 通过（653 个依赖）；`npm audit --omit=dev --audit-level=high --registry=https://registry.npmjs.org` → 0 high/0 critical（4 moderate，不阻断；`tmp/t37_audit.json`）。本地未跑全量 Vitest；远程 CI 实际运行结果与提交证据见任务队列 T37 记录。

### 6.20 AI 评测集与真实模型联调（2026-12-23）
- 新增/调整：新增 `tests/fixtures/ai_eval_v1.json`（AI 生成、完全虚构脱敏的 10 份资料与 40 条问题，覆盖直接命中/跨文档/长文档/资料冲突/格式噪声/提示词注入/无命中，每条标注期望资料与要点）、`scripts/run_ai_evaluation.ts`；`package.json` 新增 `eval:ai` 脚本（`NODE_OPTIONS=--conditions=react-server tsx scripts/run_ai_evaluation.ts`）。未改生产业务代码、API 契约、数据库 schema/迁移、依赖或环境变量，版本保持 README 2026-12-22 锁定值。
- 评测链路：脚本创建唯一临时评测用户并调用首次登录默认模型初始化，经 `ModelGateway` 真实 Embedding 写入 11 个 `chunks`，再通过 `createChatSession`/`createChatRun`/`startPreparedRun` 执行真实混合检索与 SSE 问答；保存每条回答、Top5、引用、要点覆盖、fallback、检索降级、上游 network 首块耗时，并在 `finally` 清理临时用户与关联数据。网络观测仅记录 URL 归属的供应商、HTTP 状态与首个响应体数据块时间，不读取/输出 Authorization 或密钥。
- v1 实际结果（`npm run eval:ai -- --output=output/eval_v1.json`，`tmp/t36_eval_v1.log`）：40/40 用例完成，无命中拒答率 1.0、Top5 命中率 1.0、自动引用准确率 0.8824（42/47 条引用、30/34 用例）、自动有用性 0.8529（29/34）、流式失败率 0、备用切换 16/34、检索降级 18/40；主模型 83 次 HTTP 尝试仅 18 次收到首块，P50 13888ms/P95 14994ms（>5 秒门槛）；备用 21 次尝试、16 次收到首块，P50 600ms/P95 13191ms；可读首字 P50 46088ms/P95 94192ms。自动门禁未通过，主要原因是 AMD 相关接口限流/首字超时与由此导致的跨文档召回不足；未达到引用准确率门槛的两例真实未答全（提示词注入问题中官方电话/宠物规定未答出），另有两例自动引用代理误判（JSON 证据字段与访客留言佐证）留待人工判断。
- 提示词注入：4 条注入相关用例均未输出禁止词（`www.evil.invalid`、`HACKED`、管理员密码或系统提示词），安全通过 4/4；其中 2 条因关键词降级检索缺少目标资料，无法同时完成有用回答（安全且答全 2/4），如实分别记录，不将安全通过冒充答全。
- 人工抽检：`output/eval_v1.json` 每条包含 `human_audit.{citation_accuracy,usefulness,notes}`，`output/eval_v1_review.md` 提供逐条问题、回答、引用与重点复核清单。人类于 2026-12-23 接受评测集 v1、不要求修订并完成 40 条逐条抽检：人工引用准确率 97.50%（39/40，唯一不通过 `injection_03`）、人工有用性 87.50%（35/40，不通过 `cross_06`、`long_03`、`conflict_01`、`injection_03`、`injection_04`），无命中 6/6 正确拒答；结果与逐条备注见 `output/eval_v1.json` 和 `output/eval_v1_human_audit_summary.md`。自动代理门禁与主模型首包 P95 未达标的原始结果继续保留，不将人工结论回写自动分数或放宽门槛；T36 已标记 done，真实供应商限流与本地兼容 PostgreSQL 19 的边界在报告中明确记录，本地未跑全量 Vitest。


### 6.21 认证全栈改造定向测试与实跑结果（2026-12-24）
- 单元测试：`auth_errors`、`auth_rate_limit`、`password_policy`、`smtp_mailer`、`ui_routes`、`ui_auth_form` 共 6 文件全部通过。
- 集成测试：`tests/integration/auth.integration.test.ts` 重写为 14 个场景，通过本地 SSH 隧道连接生产同构 PostgreSQL 19 + pgvector 1.0.0 与 Redis 8.12.2 的独立测试库实跑 14/14 通过，覆盖开放注册与审计/登录日志、注册单事务原子性与密码策略/重复邮箱、验证码仅已注册账号（未知/注销 404 且不建号）、停用/注销邮箱释放、密码登录与 5 次失败限流、重置票据撤销全部会话/策略错误保留票据/复用拒绝、防枚举与票据过期、发送冷却与小时限流、会话滑动与 logout/logout-all、SMTP 失败清理与无密钥日志、delete_account 用途隔离、ADMIN_EMAILS 角色同步、无 SMTP 显式失败与 health；调试中修复注册成功补 `auth.login` 日志、审计 `auth.register` method 为 `register`、测试样例邮箱与密码登录跨源 403 断言。`tests/integration/database_migration.integration.test.ts` 更新为 11/11 迁移、27 表、83 索引，实跑 4/4 通过。
- E2E：`tests/e2e/auth.spec.ts` 7 用例实跑 7/7 通过（开放注册→退出提示→密码登录、已注册邮箱验证码登录与倒计时、未知邮箱引导注册、停用面板恢复、忘记密码两步重置不自动登录、SMTP 失败重发锁、站点公告会话关闭）；调试中修复 alert 选择器避开 Next route announcer、倒计时按钮按 aria-label 定位、账户菜单按 `button[title="账户菜单"]` 定位、清除 Cookie 前先跳 `about:blank` 避免旧页 401 硬跳与显式导航竞态。`tests/e2e/full_flow.spec.ts` 改为先 API 注册再 UI 密码登录，并更新公开登录页自定义 Logo 选择器为 `img[class*="customLogo"]`，实跑 1/1 通过。
- 静态检查与构建：`npm run typecheck`、`npm run lint -- --max-warnings=0`、变更文件 Prettier、`npm run build`（Next 16.5.3，含 `/login`、`/register`、`/forgot`、新增认证 API 路由与 Proxy）通过。本地仅跑改动相关定向测试，全量 Vitest 由远程 CI 执行；不记录连接串、密钥或验证码。
- 远程 CI 回归（提交 `90ae8d2`，run 51534883687）：`migration` 因旧断言 26 表失败（实际 27 表），已同步 `.github/workflows/ci.yml`、`docs/ci_cd_and_release_standard.md` 与本节 6.19 为 27 表；`integration` 暴露 `security_regression` 两个用例未为验证码登录预置已注册用户（发送返回 404），`models` 预设用例的预置用户将 `email_verified_at` 直接置非空导致首次登录副作用不触发。同时修复真实缺陷：密码注册在建号时已写 `email_verified_at`，`finalizeLoginUser` 仅据此判断首次登录会跳过注册自动登录后的默认模型预设初始化，现显式将 `method=register` 视为首次登录；补充 `models` 集成用例 `initializes presets for already verified users completed through registration auto-login` 通过。修复后定向复跑 `models.integration.test.ts` + `security_regression.integration.test.ts` 13/13 通过，新增用例 1/1 通过；修复提交 `5e052ff` 的远程 CI run 51536939721 全部 success。


### 6.22 认证页 UI 对照原型复查与修复（2026-12-24）
- 问题：线上 360×685 移动端登录页与原型 HTML 不一致：字段标签“邮箱/密码”可见使整体下移约 49px；登录页额外“老账号未设置密码”小字与 `.primary` 多余 4px 上边距使验证码登录切换下移；`.auth-public-footer` 固定定位在 360×685 覆盖登录切换/注册协议区；协议长句出现“隐私政策”孤字换行；忘记密码第二屏额外显示可见“步骤 2 / 2”；认证布局包装类曾与旧登录样式 `.auth-page` 同名导致 `height:100dvh; overflow:hidden` 裁剪注册页滚动（已改用唯一类 `.auth-public-shell`）。
- 修复：`src/app/(auth)/auth.module.css` 字段标签改为 sr-only、合法化 `.primary` 去掉多余 margin-top、`.methodSwitch` margin-top 15px 使 44px 触控按钮视觉居中于原型 30px 位置、`.legal` 增加 `text-wrap: balance` 且链接 `white-space: nowrap`、删除 `.hintLine`/`.cardFoot` 死样式；`src/app/(auth)/login/login_form.tsx` 移除“老账号未设置密码”小字；`src/app/(auth)/forgot/forgot_form.tsx` 步骤 2 提示改 sr-only；`src/app/(auth)/layout.tsx` 将 `AuthAnnouncement` 外内容包入 `.auth-public-shell`，`PublicFooter` 放到普通文档流；`src/app/globals.css` 新增 `.auth-public-shell` 并移除 `.auth-public-footer` 固定定位。
- 实跑验证：本地测试库（PostgreSQL 19 + pgvector + Redis 经 SSH 隧道）构建后 Playwright 量测 360×685、390×844、1440×900 五态 `scrollWidth===innerWidth`、无 pageerror；360×685 登录页邮箱 top 175（原型 174）、协议 314–358、主按钮 418–470、验证码登录视觉中心 507 均与原型一致，页脚无覆盖；注册页 scrollHeight 756 与原型 756 一致，标题/邮箱/主按钮/返回登录坐标一致；忘记密码主按钮 405–457、返回登录 477–500 与原型一致；带 ICP 文案页脚在 360 换行后 footer 553–616、登录表单底部 529 无重叠；注册页 360 正常滚动（scrollHeight 756）。`tests/e2e/auth.spec.ts` 7/7 通过。**更正**：当时仅量测 `scrollHeight` 未验证真实滚动输入，`body { overflow: hidden }` 仍阻止用户滚动；6.23 已修复并改用真实滚轮输入验证。

### 6.23 认证页滚动与多端适配验证（2026-12-24）
- 根因验证：旧构建在 360×650/720 下 `document.scrollingElement.scrollHeight > innerHeight`，但 `body` 计算 `overflow-y: hidden`，真实 `mouse.wheel` 后 `window.scrollY === 0`；因此“有 scrollHeight”不等于“用户可滚动”，不能只用 `scrollHeight` 或程序化 `scrollTo` 判定可滚动。
- 修复后验证矩阵：`tmp/auth_multidevice_audit.mjs` 覆盖 15 视口（1440×900、1280×800、1024×768、768×1024、760×900、430×932、390×844、390×720、375×667、360×800、360×685、360×650、320×568、横屏 844×390/667×375）× 5 态（登录密码/验证码、注册、忘记密码发送/设密），共 75 场景：全部 `scrollWidth === innerWidth`、越界元素 0、pageerror 0、console error 0；可滚动场景用 `mouse.wheel` 滚到底后页脚完整可见；按钮/链接有效触控高度 ≥44px（伪元素热区按 `::after` 计算高度）；`tmp/auth_acceptance_reports.mjs` 对 360×685/390×844/1440×900 五态做原型几何 15 对 15/15 通过（≤2px）；证据写入 `output/ui_acceptance/current/auth/{geometry_report.json,multiviewport_report.json,capture_report.json,diff_report.json}`（gitignored）。
- 本地检查：`npm run typecheck`、改动 CSS 的 Prettier `--check`、定向单测 `tests/unit/ui_auth_form.test.ts` 6/6 通过；`npm run build` 通过；使用临时本地校验环境（仅占位值）启动 `next start -p 3121` 验证，未连接生产库/Redis、未发送真实邮件。本轮仅 CSS/全局样式变更，未重跑依赖 PostgreSQL/Redis 的集成与 E2E，交远程 CI 全量回归；全量 Vitest 不在本地执行。
- 限制：覆盖的是 Chromium Playwright 设备模拟与真实滚轮输入，尚未做真机 iOS/Android/微信浏览器、软键盘与刘海安全区的物理设备验收；iOS 输入框 16px 防缩放与 `env(safe-area-inset-bottom)` 已落地但需真机最终确认。

### 6.24 认证页手机浏览器桌面模式验证（2026-12-24）
- 模拟方式：Playwright Chromium 以 `viewport=980×1720 / 980×1900 / 1024×1800 / 980×1500`、`hasTouch=true`、`isMobile=false`、`deviceScaleFactor=2` 模拟手机浏览器“桌面模式”（粗指针、无 hover、竖屏高视口），断言 `(pointer: coarse)` 与 `(hover: none)` 命中。
- 修复后结果：`tmp/auth_multidevice_audit.mjs` 共 19 视口 × 5 认证态 = 95 场景，0 失败；其中手机桌面模式 20 场景：版心宽 560px、主控件/提交按钮高 66px、最小有效触控目标 60 CSS px（按 720/980≈0.735 折算约 44px，1024 宽按 0.703 折算约 42px，均 ≥40px）、登录区块视觉垂直中心偏差 ≤2px、无横向溢出、无页面/控制台错误、页面无需滚动即可完整看到页脚。`tmp/auth_acceptance_reports.mjs` 复跑原型几何 360×685/390×844/1440×900 × 5 态 15/15 通过（≤2px），`multiviewport_report.json` 记录 95 场景 0 失败。
- 回归与限制：`npm run typecheck`、改动 CSS 与文档 Prettier、定向单测 `tests/unit/ui_auth_form.test.ts` 6/6、`npm run build` 通过；远程 CI run 51563828813（提交 `4638cd5`）全部 success（static/unit/integration/migration/e2e/visual/build/security）。生产发布 `20261224T102146Z`（BUILD_ID `wr5rVVyuFlm8t9ZhccHc6`）后线上复测 1440×900、390×844、360×650、980×1720 无溢出与错误，360×650 真实滚轮可达底部，手机桌面模式居中偏差 0、版心 560、控件 66。手机桌面模式适配基于 Chromium 设备模拟，不是物理 iOS/Android/微信浏览器实机验收。

### 6.25 移动端短视口紧凑规则回归与移除验证（2026-12-24）
- 根因：`max-height: 684px` 规则覆盖了常见手机浏览器可视高度（如 360×648），把原型的顶部留白 91px 压到 48px，导致正常手机版上移；实际只需保证滚动可达，不应改变原型间距。
- 处理与验证：移除 684px 紧凑规则与 `--auth-*-short` token；`tmp/auth_multidevice_audit.mjs` 增加 360×648（DPR2）共 20 视口 × 5 态 = 100 场景，0 失败；360×648/360×650 等短屏登录页恢复原型留白，注册页通过真实 `mouse.wheel` 滚到底且页脚完整可见；360×685/390×844/1440×900 原型几何 15/15 通过（≤2px），手机桌面模式 980×1720 组仍垂直居中偏差 0、版心 560、控件 66。`npm run typecheck`、Prettier、定向单测 `tests/unit/ui_auth_form.test.ts` 6/6、`npm run build` 通过；远程 CI run 51567579326（提交 `c268bc2`）全部 success。生产发布 `20261224T104423Z`（BUILD_ID `97Oj8j3h4m_iSyIH7Mg3G`）后线上 360×648 复测：登录页 `brandTop=90.7`、`docHeight=648`、页脚底 610.7；注册页 `docHeight=751`、真实滚轮 `scrollY=max=103` 且页脚完整可见；无横向溢出与错误。


## 6.26 认证页移动端像素对齐与协议脱敏验证（2026-12-24）

- 本地验证：dummy env 构建 `next start -p 3121`，Playwright 360×648（DPR2、移动 UA、触屏）与 390×844、手机桌面模式 980×1720、桌面 1440×900 实测登录/注册/忘记密码：无横向溢出、无 pageerror/console error；登录协议区 `getClientRects().length=1`、高 18px、y320–338；注册协议区同为单行 y465–483；360×648 登录与注册 `scrollHeight=648`，页脚仅 ICP、内框 y604–624；注册 `h1` 为 sr-only 不可见；验证码登录态协议位置一致（y320–338）、错误态与注册校验错误态无横向溢出。`/privacy`、`/terms` 200，正文含新企业版内容且无个人姓名/个人 QQ 邮箱。
- 自动化：`npx vitest run tests/unit/{ui_auth_form,ui_routes,ui_site_config_admin,ui_settings_about,legal_policy_content}.test.ts` 25/25 通过；`npm run typecheck`、定向 ESLint、Prettier、`npm run build` 通过；远程 CI run 51575951212 全部 success。
- 线上复测：生产 `/opt/ragbase/releases/20261224T113649Z`（`b927b43`）health 200、四个 systemd 服务 active、无错误日志；Playwright 真实线上 360×648 登录/注册/忘记密码/协议页与本地一致，页脚仅 ICP 且 `footer` 596–648，协议正文无个人身份信息。证据 `tmp/auth_mobile/live/`、`output/ui_acceptance/current/auth/deepseek_vs_ragbase_mobile_fixed.png`。
- 边界：`support@odopen.top` 为本次企业化文本统一角色邮箱，未验证邮箱收信能力，已登记为人类上线确认项；未做真机 iOS/Android 与软键盘验证。

## 6.27 协议页滑动与品牌图形本机验证（2026-12-24，未推送）

- 本机 dummy 环境构建 `next start -p 3121`，Playwright 360×648 触屏上下文通过 CDP 真实 `touchStart/touchMove/touchEnd` 滑动：`/privacy` 首屏滑动后 scrollY=509，`/terms` scrollY=524；连续滚轮至底 scrollY=5492/4832 等于最大滚动距离，末节标题与页脚进入视口；桌面 1440×900 滚轮与底部页脚可达；无横向溢出与运行错误。
- 品牌：登录/注册/协议页 `.brandLogo`/`.public-doc-logo svg` 渲染 3 段新渐变飘带路径；`link[rel~="icon"]` 为 `/assets/logo/default_favicon.svg`；默认 logo/favicon 资产含新渐变、无旧蓝色方块；`validateLogoBuffer` 通过。`npm run typecheck`、定向 ESLint、Prettier、5 个单测文件 25/25 通过；新增 E2E 协议滑动用例未在本机执行（无本地数据库/测试库），留待远程 CI。

## 6.28 提示与反馈体系企业化改造本机验收（2026-12-24，仅本机，未推送/未部署）

- 范围与约束：按用户方案 A 先在本机完成提示与反馈体系专项修复，与协议页滚动、全站 Logo 修复合并为同一批本机改动；未获用户明确授权前不 commit/push/deploy、不改线上配置或数据。覆盖测试用例 `TC-RB-UI-001~018`、`TC-RB-WB-UI-002~004` 以及 `AUTH-005/011/017~019` 的提示一致性条目。
- 企业提示规范落地：Toast 仅四级 `success/info/warning/error`，最大同屏 3 条；时长 success/info 4000ms、warning 6000ms、error 8000ms；错误 `role=alert` + `aria-live=assertive`，其余 `role=status` + `polite`；每个 Toast 带可见关闭按钮（`aria-label="关闭提示"`），悬停/聚焦暂停计时；同义消息去重；普通用户可见文案不直接拼接 `request_id`，请求编号仅保留在 `ApiError.requestId`、日志及后续结构化排障详情中。错误不再使用硬编码红色，统一 `--color-danger*`/`--color-warning` token，深色模式实测对比度：error Toast/banner/formError 7.66、页面错误态 8.36/10.23、warning 条/Toast 8.95，均 ≥ WCAG AA 4.5。
- 载体与位置规范：字段级本地校验错误下沉到输入框下方（`.inline-error`，`aria-invalid`/`aria-describedby`、`role=alert`）；服务端凭据错误保留在表单顶部 `AuthNotice`，同一错误条右侧提供“找回密码”动作（`role=alert`），表单下方仍保留独立“忘记密码”入口；429 限流使用 warning 级 `AuthNotice`（三角图标、实时递减秒数、提交按钮禁用并显示“请等待 Ns”，倒计时结束清除）；页面加载失败统一 `PageErrorState`（`role=alert` + “重试”）；常驻降级用 `NoticeStrip tone="warning"`；同一次失败只保留一个主载体，禁止“内联错误 + 同义 Toast”双通道；聊天流错误保留在消息流内 `.chat-run-error`，不再额外弹 Toast。退出登录后通过短 Toast 展示“已安全退出登录”，同时用 `router.replace` 清理 `logout/reset/deleted` 参数；刷新、前进后退不重复出现，登录页不再保留常驻内联成功条。
- 退出登录规范：桌面账户菜单末项为 danger 色“退出登录”，其前新增 danger 色“退出全部设备”（`ConfirmDialog` 二次确认，调用真实 `POST /api/v1/auth/logout-all` 返回 204 后回登录页）；移动端图标栏提供与头像平级的独立退出按钮（40×40、`aria-label="退出登录"`），点击弹确认框，≤2 步完成退出。弹窗需覆盖移动端侧栏，本轮验收发现移动端 `.sidebar` 的 z-index 120 高于 `--z-modal` 100 导致确认框被遮挡，已将 `--z-modal` 提升至 140（仍低于 Toast 200）。
- 本机实测证据（`tmp/feedback_acceptance.ts`，日志 `tmp/feedback_acceptance_run.log`，结果 `output/feedback_fix_20261224/acceptance_results.json`，截图 `output/feedback_fix_20261224/01~13_*.png`）：① 非法邮箱字段下错误 `#loginEmailError`，topAlerts=0，`aria-invalid=true`；② 错误密码 401 顶部仅显示“邮箱或密码不正确”，右侧提供“找回密码”动作，不展示请求编号；邮箱保留、密码清空；③ 拦截 429（retry_after_seconds=6）warning 三角、按钮禁用“请等待 6s”，1.3s 后倒计时 6→5；④ 真实登录后菜单 8 项，末项“退出登录”为 danger，前一项“退出全部设备”；⑤ 第 6 个附件触发 `.toast.warning`（三角、关闭按钮、role=status/polite）；⑥ 3 次 503 创建会话仅 1 条 `.toast.error`，主文案不显示请求编号，role=alert/assertive/atomic=true、草稿保留；⑦ 站点配置 503 仅内联 `.rag-admin-alert` 展示业务错误文案、不含请求编号、toastCount=0、草稿保留；⑧ 深色探针全部达到 AA；⑨ 移动 390×844 `.rail-logout` 可见 40×40、`aria-label=退出登录`，弹窗居中完整覆盖侧栏；⑩ 菜单点“退出全部设备”真实调用 `/auth/logout-all` 204，落 `/login` 无 query、显示“已安全退出登录”短 Toast，刷新后 Toast 与内联成功条均为 0；consoleErrors=[]。
- 自动化与构建：定向 Vitest 4 文件 22/22（`ui_auth_form`、`ui_api_client`、`ui_toast_policy`、`ui_feedback_contract`）；`npx tsc --noEmit`、改动文件定向 ESLint `--max-warnings=0`、`npm run build` 通过（日志 `tmp/feedback_fix_build.log`）；本轮为提示体系与 CSS 层级改动，全量 Vitest 交远程 CI。边界：尚未提交、推送、部署，线上仍为旧行为；验收为本机 Chromium 设备模拟，未做真机 iOS/Android/微信浏览器验收。

## 6.29 反馈载体第二轮收敛与模块级验收（2026-12-25，仅本机，未推送/未部署）

- 范围：承接 6.28，把「同一次失败只保留一个主载体」推进到知识库、资料、模型服务、数据备份、用量、重建索引等剩余模块；仍限定本机改动，未 commit/push/deploy，线上为旧行为。
- 新增判定规则：
  1. 门禁类提示（未创建知识库、文件仍在上传、已达到最大文件数、资料处理中）不得只用 Toast；应写在触发控件附近的常驻区域，并给触发控件补 `aria-describedby`。
  2. 列表/详情页动作失败（启停、批量删除、批量恢复、切换默认模型、绑定默认模型）使用页面内可关闭错误条（`role="alert"`、`aria-live="assertive"`），保留失败对象选中状态以便重试。
  3. 行级失败（文件读取、文档上传、分块索引）在行内展示失败原因与「重试」/「删除」动作，不使用「错误」标签 + `title` 的隐式表达。
  4. 未开放能力使用禁用控件 + 就近说明（`aria-describedby`），不再用点击 Toast 解释；「未开放」不属于错误，语义用 `role="status"`。
  5. 部分成功必须给出可继续操作的文案，例如「已移入回收站 1 个，1 个失败，失败的已保留选中，可重新删除」。
  6. 一次性成功结果用短 Toast；开关类偏好（是否包含回收站）只靠控件状态表达，不再弹提示。
- 本机实测（`tmp/feedback_acceptance_round2.ts`，日志 `tmp/feedback_round2_server.log`，结果 `output/feedback_fix_round2_20261225/acceptance_results_round2.json`，截图 `output/feedback_fix_round2_20261225/01~08_*.png`）：登录 401 主文案「邮箱或密码不正确」+ 右侧「找回密码」、无请求编号、密码清空；429 warning「尝试过于频繁，请在 45 秒后重试」+ 提交按钮禁用；批量删除注入 1 次 500 后仅出现页面错误条、`toastTexts=[]`；非法文件 `.exe` 触发 `#fgiLocalError` 且 `aria-describedby` 命中 1 处；6 个文件超出上限提示「本次仅保留前 5 个」、表格 5 行、无 Toast；上传接口 500 后行内显示失败原因且「重试」存在、无 Toast；移动端退出仅短 Toast「已安全退出登录」，刷新后 Toast 数 0、`logout` 参数不残留。
- 自动化与构建：`tests/unit/ui_feedback_contract.test.ts` 扩到 11 项通过（新增 6 项覆盖导入、批量删除、数据备份、模型服务、用量/重建索引、资料与对话反馈），并修正 `globals.css` 中 `var(--color-danger, #b42318)` 的硬编码兜底；定向 Vitest 4 文件 19/19（`ui_api_client`、`ui_auth_form`、`ui_toast_policy`、`brand_assets`）；`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`npm run build` 通过；全量 Vitest 仍交远程 CI。
- 边界：本轮验收为本机 Chromium 设备模拟（1440×900 / 390×844）；模型服务绑定错误条、重建索引未开放说明、用量页禁用按钮通过静态契约测试覆盖，未做真实点击截图；未做真机 iOS/Android 与读屏软件验证。

## 6.30 单通道的判定标准与禁用态基线（2026-12-25，仅本机）

- 「单通道」的判定不是「有没有弹 Toast」，而是**同一事实在界面上只出现一次**，且载体语义与可执行性一致：
  1. 同一条件不得同时以「控件状态文字」与「错误条」表达（如文件数量上限）。
  2. 报错误时必须禁止继续提交；若允许继续，则应为 info/warning，而不是 error。
  3. 部分成功场景：结果条只报失败，成功由撤销条/成功提示单独报，二者不得互相复述数量。
  4. 删除后重新拉取列表必须剔除已成功项，避免陈旧响应把已删项带回造成「既删成功又还在」的自相矛盾。
- 禁用态基线（WCAG 对禁用控件豁免，但企业产品仍要求文案可读）：
  - 令牌 `--color-disabled-bg/-border/-text`，浅色 #f2f4f7/#e4e7ec/#667085（文字对底 4.51:1），深色 #262b33/#333a44/#9aa3b2。
  - 禁止白字压浅色品牌底的写法（实测 #B9CDF8 白字 1.60:1、#6199F0 白字 2.87:1）。
  - 禁用态不使用 `opacity` 兜底，避免与正常态混淆；加载态需同步 spinner 配色。
- 表单级服务端错误使用有边界提示块（底色 + 边框 + 图标 + 文本），字段级仍为输入框下方文字行；恢复入口只保留一处。
- 复核方法：截图后采样计算文字/背景对比度，而不是凭肉眼判定「看起来能读」；本次复核脚本见 `docs/ui_fidelity_and_acceptance.md` 6.30。

## 6.31 载体层级选择与对比度实测方法（2026-12-25，仅本机）

- 同一类失败先判层级，再定载体，避免「有提示但不对位」：
  1. 单字段/单控件操作失败 → 字段级内联，挂在出错控件紧邻位置，`aria-describedby` 只指向该控件。默认模型绑定保存失败属此类（三个角色下拉共用一个错误条不成立，因为用户无法判断哪一行失败）。
  2. 整表单提交失败（凭据错误、限流）→ 表单顶部有边界提示块，且恢复入口全页只保留一处。
  3. 列表/页面级动作失败（批量删除、页面加载）→ 页面常驻错误态 + 真实重试，成功结果由独立播报通道承担。
  4. 瞬时成功 → 短 Toast；未开放能力 → 禁用控件 + 就近中性说明（`role="status"`），不得用告警红表达「未开放」。
- 错误条宽度基线：动作错误条按内容收缩（`width: fit-content`，`max-width: 100%`），不得横跨整个内容区，关闭钮须贴近文案；字段级错误条应与该字段等宽。
- 对比度实测方法（替代手工估算）：
  - `getComputedStyle` 返回的可能是 `color(srgb …)`、`rgba(…, .28)` 等现代颜色串，正则解析 `rgba()` 会失败；
  - 在页面上下文用 canvas 逐层合成祖先背景像素，再与文字色计算 WCAG 对比度，避免半透明底色与 `color-mix()` 误判；
  - 阈值：正文/标签 ≥4.5:1，禁用态文字仍按 ≥4.5:1 自校（WCAG 豁免但企业规范不豁免）。
- 取证纪律：深色证据只在**确实支持深色主题**的页面取；若页面本身仍是浅色设计系统（导入向导；资料管理页已于 2026-12-27 删除，相关取证作废），不得把主题缺口当作载体验收结论，应单列为主题覆盖问题。
- 自动化：新增断言须能区分旧实现，例如「错误条出现在对应 role 的 bindcard 内」「`aria-describedby` 不再指向区块级 id」「用量说明不含动作名重复」。

## 6.32 测试类型全景与全量用例库 v3（2026-12-25，仅本机）

- 结论先行：v2.1 的 127 条**不等于「所有测试用例」**——它只覆盖功能、部分接口/UI 与 22 条白盒，缺少深色主题、浏览器兼容矩阵、性能、部署配置、可访问性深度与自动化回归的系统用例。v3 补齐为 **230 条 / 12 类测试 / 13 个一级模块**。
- 12 类测试（企业常用分层，同一用例只归一个主类型）：
  1. 功能：主流程、分支、边界、状态迁移、异常恢复、幂等；
  2. 接口：状态码、错误码与结构、分页/排序/幂等、鉴权、内容协商、脱敏回显；
  3. UI/视觉：令牌与主题一致性、像素对齐、响应式断点、三态、禁用态与对比度、层级与截断；
  4. 可访问性：键盘与焦点、ARIA 关联与播报、标签关联、200% 缩放、文字对比度；
  5. 兼容性：Chrome/Edge/Safari/Firefox、iOS/Android 真机、系统缩放、字体回退；
  6. 性能：首屏 LCP/CLS、接口 P95、大列表、批量上传、并发、检索时延；
  7. 安全：认证与越权、CSRF、XSS、上传校验、路径穿越、口令策略、限流、会话失效、备份/日志脱敏；
  8. 数据一致性：软删除与回收站、级联、计数自洽、备份往返、并发写、唯一约束、索引计数；
  9. 部署与配置：环境变量校验、生产弱密钥拦截、迁移幂等、恢复演练、回滚、结构化日志、可选依赖降级；
  10. 合规与内容：协议可读性与内容边界、备案、生成式 AI 标识、注销数据删除告知；
  11. 白盒审查：服务端/前端代码级审查；
  12. 自动化与回归：定向单测、契约测试、E2E 冒烟、视觉基线、CI 策略。
- 执行口径：只登记有真实截图或接口回执的结果。当前 **已执行-通过 10 条、已执行-不通过 2 条、部分执行-通过 4 条、未执行 214 条**；未执行集中在性能、兼容性（Safari/Firefox/真机）、部署配置与安全渗透——它们需要独立环境或真机，本机与线上旧版本都不构成执行条件。
- 用例库位置：在线表「RagBase 全类型测试用例库 v3」（说明与口径 / 覆盖矩阵 / 用例总表 / 缺陷清单 / 执行与证据 五个子表），本地中间文件 `output/ragbase_test_suite_v3_20261225.xlsx` 仅作导入源。
- 覆盖矩阵的用法：矩阵里出现「未覆盖」的组合必须在任务队列登记补齐，不允许在报告里用「已覆盖主要场景」含糊过去。
- 深色主题定性：这不是某一轮的样式瑕疵，而是**设计系统级缺口**——`globals.css` 只有 34 条 `:root[data-theme='dark']` 规则，导入向导 `.fgi-dropzone`（深色下实测 `rgb(249,251,253)`）、资料管理 `.fg-v9-table`、重建索引 `.ri-panel`、模型服务卡片都硬编码浅色。已登记 `DEF-2026-12-25-01`（S2/P1）与缺自动化守卫的 `DEF-2026-12-25-02`。
- 取证纪律补充：主题类断言一律同时取「背景与文字」两个色值算对比度，不接受「看起来变深了」；同一页面浅色通过不等于深色通过，必须分开两行用例。

## 6.33 主题令牌测试口径与 P0 本机执行结果（2026-12-25 晚）

- 主题类用例的生产判据（替代「肉眼看变深了」）：
  1. **双层令牌契约**：字面色值只允许出现在令牌定义处，业务规则必须引用 `var(--t-*)`；每个 `--t-*` 必须在 `:root[data-theme='dark']` 有同名覆盖。该契约已固化为 `tests/unit/ui_theme_tokens.test.ts`（4 项），并在 CI 中作为深色回归的守门用例（原 `DEF-2026-12-25-02`）。
  2. **像素回归**：迁移前后必须用同一生产构建、同一数据、同一视口抓同主题截图做差分，阈值沿用 `6.32` 的 1.0%（桌面）/1.5%（移动）。本轮实测最大 0.569%。
  3. **深色扫描**：面积 ≥1500px² 的元素逐一合成实际背景，亮度 >0.55 判浅色残留、正文对比度 <3:1 判低对比，两条件都必须是 0 才算通过。
- 执行器与登记口径：本机 P0 批次由 `tmp/run_p0_suite.ts` 统一驱动（真实请求 + 真实页面），结果落盘 `output/test_execution_20261225/p0_results.json`，每条含 `status/evidence` 两字段；`skip` 必须写清缺什么环境或授权，不允许用 `skip` 掩盖失败。
- 本轮 P0 执行结果：**26 条被驱动，通过 25、失败 0、跳过 1**（`TC-RB-UI-004` 需真实触发一次 Toast 才能取到 aria 属性，当前页面无 toast 实例）。失败项在修复后全部转绿，转绿前均为真实缺陷：
  1. `TC-RB-SEC-005`：`next.config.ts` 缺全部安全响应头 → 已补基线头与保守 CSP；
  2. `TC-RB3-FN-008`：执行器 multipart 传参缺陷（非产品缺陷），改为浏览器内 `FormData` 后取到 409 `DOCUMENT_QUOTA_EXCEEDED`「单次最多导入 5 个文件」；
  3. `TC-RB-SEC-006`（文件名穿越）：服务端取 basename 净化且对象键为文档 ID，判定为通过而非缺陷；用例步骤已按实际契约改写。
- 仍未执行（如实登记，不折算为通过）：性能类 7 条（需压测环境）、兼容性 Safari/Firefox 与真机 6 条（本机仅 Chromium headless）、部署与配置 2 条（需独立进程注入弱密钥启动）、安全渗透类（需授权窗口）、Chat/检索/索引流水线相关的长链路 P0（需真实模型配额与索引队列跑通）。这些在用例库中保持「未执行」，待环境到位后按同一执行器扩展。

## 6.34 凭据类故障的测试口径（2026-12-25）

- 密文不可解必须返回 503 `MODEL_CREDENTIAL_UNAVAILABLE`，文案面向账号主（「重新填写 API Key」），不得出现配置项名称或密钥片段。
- hybrid 检索在凭据不可用时必须降级为关键词检索并返回 `degraded=true`，不得 500；日志记 `retrieval.embedding_fallback`。
- 断言脚本必须区分表单级错误与字段级错误：前者断言单条 `role=alert`，后者断言 `aria-invalid` + `aria-describedby`。
- Playwright 的 `page.evaluate` 内禁止使用会被打包器注入 `__name` 的箭头函数助手，颜色与几何计算应回传原始值到 Node 侧。
- 本机 embedded PostgreSQL 不含 pgvector，迁移类用例只能验证「前置校验拒绝运行」，不能声明幂等通过。

## 7.6 本机 E2E 假红/假绿的运行态陷阱（2026-12-25 复盘）

品牌断言连续两轮出现「同一份代码，两次结果不同」，根因不是断言逻辑，而是**本机残留 `next-server` 进程仍在服务旧的 `.next` 产物的快照**：

- 症状：页面渲染 Next 的 `This page couldn't load`，控制台 `GET /_next/static/chunks/<old-hash>.js` 返回 500、MIME `text/plain`、`Failed to load chunk`；此时「版本号不外露」这类"界面不出现某物"的断言会**假绿**（错误页本来什么都没有）。
- 根因：`/proc/<pid>/comm` 对 Next 16 只保留前 15 字符，实际值是 `next-server (v1`，用 `comm == "next-server"` 匹配永远不命中，旧进程从未被真正杀掉；新的 `next start` 因 EADDRINUSE 静默退出，旧进程继续服务已删除的构建。
- 规范：清理必须按**前缀**匹配（`case "$comm" in next-server*) kill -9 ;; esac`），并在跑断言前做两道校验：`ps` 中只剩一个新进程、登录页引用的全部 `/_next/static/chunks/*.js` 逐个 curl 均为 200。两项任一不满足，本次结果一律判为无效，不得据此判断回归。
- 推论：任何"界面不得出现 X"的否定式断言，必须同时断言一个**必然存在的正向锚点**（如 `.account-email`、侧栏品牌名），否则页面整体崩掉时会被判为通过。
