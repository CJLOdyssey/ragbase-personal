# 数据库变更与数据访问规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-22
- 数据基线：`docs/data_dictionary.md`（字段与索引）、`docs/business_rules_and_states.md`（状态与计数）
- 关联文档：`docs/architecture_and_deployment.md`、`docs/coding_standards.md`、`docs/security_privacy_compliance.md`

## 1. 原则

1. PostgreSQL 19.0 + pgvector 1.0.0 是业务数据与向量的唯一持久化来源；业务状态不得以浏览器存储或 Redis 临时值代替。
2. 所有结构变更使用版本化迁移，禁止手工修改线上库结构、约束、索引或迁移历史表。
3. 生产迁移必须可前滚修复；破坏性变更采用 expand → migrate/backfill → contract 分阶段，禁止同一发布内直接删列/改语义。
4. 数据访问必须租户隔离、参数化、可审计；用户删除与注销必须可清理、可验证、可恢复（除明确不可恢复操作）。
5. 迁移脚本、数据字典、业务规则、测试和备份/回滚方案必须同步更新。

## 2. 迁移文件与执行

- 迁移由 Drizzle 生成并保存在 `src/lib/db/migrations/`（Drizzle 配置 `drizzle.config.ts`）；文件名使用 `NNNN_lower_snake_description.sql`，序号连续、单一逻辑变更。
- **已应用迁移不可修改或删除**；修正只能新增前向迁移，禁止修补历史文件来改变已部署环境。
- 每个迁移必须包含：目的、影响表/索引/约束、锁表风险、回滚或前滚方案、验证查询、数据字典更新。
- `npm run db:migrate` 必须可重复执行（幂等检查或迁移表保护），在全新 PostgreSQL 19.0 + pgvector 1.0.0 环境与已有数据副本上分别验证。
- 生产迁移前备份；长耗时回填拆成独立后台脚本/任务，分批提交、可暂停、可重入、记录进度，不阻塞业务表长时间锁。
- 索引创建评估锁表时间；需要 `CONCURRENTLY` 的索引必须作为非事务迁移单独执行并验证失败残留，禁止把 `CREATE INDEX CONCURRENTLY` 放进事务迁移中导致失败。
- 迁移失败不得把应用版本标记为已发布；保留失败日志和数据库状态，优先前滚修复，必要时按恢复手册回滚备份。

## 3. 兼容演进（Expand / Contract）

1. **Expand**：新增可空字段或带默认值字段、新表、新索引，不改变旧读写路径。
2. **Migrate**：应用双读/双写或后台回填；回填脚本可重入并验证行数/抽样一致性；为回填设置批大小与限速。
3. **Switch**：新代码开始使用新结构；旧结构保持可读，涉及双写时确保事务一致。
4. **Contract**：至少观察一个发布周期且确认无旧代码/旧数据依赖后，再删除旧字段/索引；删除前列出回滚方案。

禁止：

- 直接修改已有向量维度、字段类型或枚举语义而不提供迁移路径。
- 在同一发布中新增约束并立即清理“不符合约束”的线上数据；必须先回填/修正数据。
- 用数据库原生 ENUM 造成难以演进；统一使用 `varchar + CHECK` 或应用层 Zod 枚举（以数据字典为准）。

## 4. 表、约束与索引

- 表名/字段名使用 `snake_case`；主键 UUID；时间字段用 `timestamptz`；JSON 扩展字段使用 `jsonb` 并明确结构约束。
- 用户资源表必须含 `user_id` 且 `NOT NULL`；查询、更新、删除和唯一约束均按用户隔离，例如同名知识库唯一约束包含 `user_id`。
- 外键行为明确（restrict/cascade/set null）；软删除资源仍需保证子资源不可被越权访问；彻底删除时按关联顺序清理。
- 列表与检索常用路径建立复合索引（通常以 `user_id` 开头）；分页避免深偏移无界查询；索引命名遵循数据库命名约定并写入数据字典。
- 枚举字段使用 `CHECK` 或应用层约束并保持前后端共享；状态转换不能只靠数据库默认值。
- `chunks.embedding` 固定为 `halfvec(2048)`（Embedding 请求显式 `dimensions=2048`），HNSW 索引使用 `halfvec_cosine_ops`；禁止对 4096 维向量建 HNSW（`halfvec` 上限 4000 维）。分块编辑后 `index_status=stale`，重建完成前关键词与向量检索均排除。
- 更换 Embedding 模型或维度时，必须新建列/表、双写或重建索引并完成重嵌入与质量评测，禁止原地修改维度或混用不同模型向量。

## 5. 查询与事务

1. 业务代码通过 Drizzle 参数化查询；禁止字符串拼接 SQL、用用户输入拼接表名/排序字段。
2. 所有用户资源查询带 `user_id = currentUser.id`；跨用户访问统一 404/403；管理员排障访问需授权和审计。
3. 多表写入（如创建资料 + 导入任务 + 配额计数）必须在事务中；事务内不执行长耗时外部网络调用。
4. 数据库与队列协作：先提交业务记录，再入队；入队失败时记录可恢复状态并由重试/扫描任务补投，禁止先返回成功造成丢任务。
5. 更新配额、计数、状态时使用条件更新/行锁/唯一约束防止并发超卖；冲突返回明确业务错误而非静默覆盖。
6. 列表使用分页（默认 20、最大 100）；避免 N+1，必要时批量查询与映射；只查需要字段。
7. 软删除与回收站 30 天清理为异步任务，清理必须幂等、可重试、记录失败；彻底删除前确认关联 OSS key、分块、向量与引用快照处理策略。
8. 账号注销按立即生效执行：撤销会话、置 `deleted`、匿名化邮箱并释放原邮箱、软删除/匿名化个人数据，异步清理 OSS/分块/向量；邮箱匿名化值使用 `deleted+<user_id>@invalid.local` 约定。

## 6. 数据类型与安全

- 密钥字段只存 AES-256-GCM 密文与必要元数据（如密钥版本/尾号），禁止明文；主密钥不入库。
- 验证码只存哈希，禁止存明文；会话 Cookie 不落业务表明文。
- 备份文件不包含 API Key、SMTP 配置、会话；加密备份使用 PBKDF2-SHA256 ≥600,000 次 + AES-256-GCM，密码至少 8 位。
- 审计日志 `metadata_json` 不保存密钥、验证码、Cookie、完整资料正文或用户完整问答。
- 日志/检索/用量记录按保留期限清理（用量与检索默认 90 天，审计至少 180 天，验证码元数据 30 天），清理任务需有测试。
- 禁止把生产数据库凭据写入迁移、seed、fixture 或任务队列；测试库独立。

## 7. 备份、恢复与验证

- 备份策略遵循 `docs/architecture_and_deployment.md`：PostgreSQL 每日全量 + WAL/增量、保留 30 天、每季度恢复演练；OSS 开启版本控制或复制。
- 迁移与备份版本必须匹配；恢复后验证表、索引（含 HNSW）、迁移记录和应用健康检查。
- 生产迁移前测试：全新库迁移 + 含数据副本迁移 + 应用读写 + 失败恢复演练；记录命令与结果。
- 回滚不能直接逆向删除已写入数据；优先回滚应用代码并保留兼容结构，数据损坏时按备份恢复并评估数据丢失范围。

## 8. 迁移评审与检查清单

- [ ] 数据字典、业务规则、OpenAPI（如字段变化）和测试已同步。
- [ ] 迁移在全新库与有数据副本上通过，且可重复执行/可前滚修复。
- [ ] 已评估锁表、索引构建、回填耗时与并发影响；长任务拆分并限速。
- [ ] 新字段可空/有默认值，旧代码兼容；破坏性变更分阶段。
- [ ] 所有查询带用户隔离条件，索引支持主要查询路径。
- [ ] 向量维度与索引类型正确（`halfvec(2048)` + `halfvec_cosine_ops`），未原地修改维度。
- [ ] 事务、幂等、唯一约束与队列入队失败恢复路径已验证。
- [ ] 备份与恢复步骤、回滚方案、验证查询已记录。
- [ ] 未包含密钥、验证码明文、真实用户隐私或生产连接串。

## 9. 当前数据库基线与运维说明（2026-12-22）

### 9.1 迁移链与运行器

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
- `npm run db:migrate` 读取 `config/.env.local`（非生产环境，或 `CONFIG_ENV_FILE` 指定文件）中的校验后配置；连接后校验 PostgreSQL 主版本必须为 19，获取会话级 advisory lock `842736251` 防止并发迁移竞争，调用 Drizzle 迁移器记录到 `drizzle.__drizzle_migrations`，最后校验 `vector` 扩展版本为 `1.0.0`。重复执行由迁移表保护，不重复建对象。
- 每个迁移文件头部均写有目的、影响对象、锁风险、回滚/前滚说明、验证查询与数据字典更新说明；已提交或已应用迁移不可修改/删除，只能追加前向迁移（即使是注释变更也会改变迁移哈希，禁止对已发布文件做“只改注释”的修改）。

### 9.2 验证、回滚与前滚

- 全新环境验证：准备 PostgreSQL 19 空库并安装 pgvector 1.0.0，执行 `npm run db:migrate`，应输出 `9/9 applied`（26 张表、52 个显式索引、20 个 `updated_at` 触发器）；再次执行仍输出 `9/9 applied` 且对象数量不变。
- 独立集成测试：`TEST_DATABASE_URL` 必须指向数据库名包含 `test` 的专用测试库；`npm run test:integration` 会清理专用库后验证迁移、表/索引/触发器目录（含 T03 认证表与注销验证码表）、约束/部分唯一索引、`updated_at` 触发器、2048 维 `halfvec` 读写与 HNSW/GIN 查询计划、重复迁移幂等；认证集成测试另在同一测试库验证真实迁移、Redis 限流与本地 SMTP sink 的完整验证码登录链路。测试前需由管理员在测试库预先 `CREATE EXTENSION vector`。
- 前滚（首选）：对已运行环境的修正，使用新序号迁移文件，先备份，再执行 `npm run db:migrate`；结构加列/加索引优先可空/带默认值/非阻塞方式，长回填拆后台任务。
- 回滚：禁止直接删除已写入业务数据来逆向迁移；优先回滚应用代码并保留兼容结构，或恢复迁移前备份并评估数据丢失范围。仅在一次性开发/测试环境可按 `docs/data_dictionary.md` 第 9 节清理 public 对象与 `drizzle` schema 后重跑完整迁移链。
- 生产迁移前必须演练：备份恢复验证、含数据副本验证、应用读写冒烟、失败日志与回退步骤记录；`0001_init_schema.sql` 中的 `CREATE INDEX` 为非并发构建，禁止直接对已有大数据量的生产库执行基线迁移。