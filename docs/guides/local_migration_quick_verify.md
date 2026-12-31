# 本地迁移与快速验证说明（RAGBase Personal）

本文覆盖“迁移到本地电脑后尽快启动、初始化数据库、跑定向单测与分片集成测试”，不引入全量测试默认执行。

## 1. Git 代码迁移

1. 本机安装 Git、Node.js >= 20、npm，以及 PostgreSQL（含 pgvector 扩展）/ Redis 或可用 Docker。
2. 以云端仓库/本地仓库任选其一获取代码（不要复制 `node_modules`、`.next`、数据库文件）：
   ```bash
   git clone <repo-url> ragbase-personal
   cd ragbase-personal
   git checkout <target-branch>
   git status --short
   npm ci
   ```
3. 复制本地环境模板并填写：
   ```bash
   cp config/.env.local.example config/.env.local
   # 修改 DATABASE_URL / TEST_DATABASE_URL / REDIS_URL / SESSION_SECRET / APP_ENCRYPTION_KEY / SMTP
   ```
4. 预检：`scripts/local/check_env.sh`（只读，不打印密钥）。

## 2. 禁止提交的内容（必须留在本机）

| 类别 | 位置/变量 | 说明 |
|---|---|---|
| 环境与密钥 | `config/.env.local`、`config/*.local`、`.env*`、`*.pem`、`*.key` | 含 API Key、SMTP、加密密钥；仅提交示例模板 |
| 真实 API 密钥 | 数据库 `model_service_keys` 密文、`API_KEY` 类环境变量 | 迁移后通过界面重新录入或从安全凭据库导入 |
| 本地上传文件 | `tmp/private_storage/`（私有对象存储根目录） | 用户文档原件，不入库 |
| 站点资产 | `assets/site/*` | 本地生成/上传的站点图片，不入库 |
| 数据库数据 | PostgreSQL 数据目录、`*.sql`/`*.dump` 备份 | 数据库文件不提交；用迁移脚本重建结构 |
| 向量数据 | 数据库 `chunks.embedding` / `chunks.embedding_flex` | 随数据库迁移，不单独提交；换维度/模型后需重建索引 |
| Redis 快照 | `dump.rdb` | 已忽略，不入库 |
| 构建/依赖产物 | `node_modules/`、`.next/`、`dist/`、`coverage/`、`*.tsbuildinfo` | 重新安装/生成 |
| 运行与测试输出 | `output/`、`tmp/*`、`.local/`、`.playwright/`、`*.log` | 本机重跑生成 |

## 3. 迁移后需重新生成

- 依赖：`npm ci`
- 本地数据库结构：`scripts/local/db.sh init`（启动本地 PostgreSQL/Redis 并执行迁移）
- 上传目录：首次导入时自动创建 `tmp/private_storage/`；如需保留旧文件，手动从原机单独拷贝（不经过 Git）
- Redis：本地常驻，无需导入旧快照
- 前端开发产物：本地 `npm run dev` 按需生成 `.next/`，不要求生产构建
- 测试数据库：集成测试的 `beforeEach` 自动重置表数据，无需种子脚本

## 4. 数据库初始化/迁移/种子/启动/停止/重置

```bash
# 启动本地 PostgreSQL(55432) 与 Redis(6379)
bash scripts/start_local_test_services.sh start

# 结构初始化 + 迁移（默认 DATABASE_URL；--test 使用 TEST_DATABASE_URL）
scripts/local/db.sh init
scripts/local/db.sh migrate
scripts/local/db.sh status

# 重置本地数据库（仅 localhost 且必须 --yes；会清空数据）
scripts/local/db.sh reset --yes
scripts/local/db.sh reset --yes --test

# 停止本地基础设施
bash scripts/start_local_test_services.sh stop

# Web 服务（dev，不执行生产构建）
scripts/local/service.sh start | stop | restart | status

# 导入 worker（单独终端，本地常驻时保持运行）
npm run worker:import
```

种子数据：当前项目没有独立 seed 脚本；注册账号后通过界面配置模型服务/知识库，集成测试通过 `tests/support/test_db_reset.ts` 自动清理表数据。旧项目 `ragbase/backend/scripts/seed_demo_data.py` 仅作只读参考，因表结构与认证体系不同，不直接复用。

## 5. scripts/local/ 脚本清单

| 脚本 | 用途 | 默认行为 |
|---|---|---|
| `check_env.sh` | 本地环境检查（Node、依赖、配置、Postgres/Redis、内存、锁定原型哈希） | 只读，不启动服务 |
| `db.sh init\|migrate\|status\|reset` | 启动依赖 + 迁移；重置需 `--yes` 且仅本地库 | 不会重置 |
| `service.sh start\|stop\|restart\|status` | Next dev 服务控制（pid 在 `.local/run/web.pid`，日志 `.local/logs/web.log`） | 不 build |
| `test_unit.sh [files...]` | 定向单元测试 | 默认仅模型服务相关单测子集，不跑全量 |
| `test_integration.sh <shard...>` | 按模块分片集成测试 | 必须显式给分片：`models`/`embedding`/`retrieval`/`import`/`auth`/`migration` |
| `test_single.sh <path>` | 单文件或目录验证 | 必须显式给路径 |

## 6. 老项目 RAGBase 可复用项（只读检查结论）

老项目位于 `RAGBase-master/ragbase`（FastAPI + Vue），未复制或覆盖当前项目文件，仅借鉴脚本思路：

| 老项目文件 | 可复用点 | 当前落地 |
|---|---|---|
| `scripts/dev/preflight.py` | 迁移前检查 Python/配置/服务可用性 | 改写为 `scripts/local/check_env.sh`（Node/本地 DB/Redis/内存） |
| `scripts/dev/run-backend.sh` | 前台启动后端 | 改写为 `scripts/local/service.sh`（后台 pid + 日志） |
| `scripts/dev/e2e-env.sh` | 重置 e2e 环境变量 | 整合进 `db.sh reset --test` 与测试服务脚本 |
| `backend/scripts/seed_demo_data.py` | 演示数据种子 | 不适用：当前 schema/认证不同，改为界面或集成测试夹具 |
| `backend/alembic` 迁移 | 数据库迁移 | 当前已使用 Drizzle SQL 迁移（`src/lib/db/migrations`） |
| `.env.example` | 环境变量模板 | 新增 `config/.env.local.example`，字段按当前项目对齐 |

## 7. 快速验证口径

### 只需单元测试（无需数据库/Redis）
- 纯函数与客户端构造：`embedding_client`、`embedding_dimension`、`model_validation`、`model_provider_client`、`ui_ai_services`、`retrieval_rerank`
- 迁移顺序检查：`db_migration_order`（读取迁移文件，不连库）
- 命令：`scripts/local/test_unit.sh` 或 `scripts/local/test_single.sh tests/unit/<file>.test.ts`

### 需要数据库 / 向量库 / Redis
- 模型服务与引用保护：`tests/integration/models.integration.test.ts`（PostgreSQL、Redis、SMTP sink）
- 嵌入维度与检索：`tests/integration/embedding_dimension.integration.test.ts`、`retrieval.integration.test.ts`（PostgreSQL + pgvector + Redis + 本地假 Embedding 服务）
- 导入/迁移：`import`、`migration` 分片需要 PostgreSQL + Redis + 本地上传目录
- 命令：`scripts/local/test_integration.sh models`（一次只跑一个分片，避免内存峰值）

### 可本地常驻的服务
- PostgreSQL（55432）与 Redis（6379）：`scripts/start_local_test_services.sh start` 后常驻，勿每次测试重启
- Web dev server：`scripts/local/service.sh start` 后常驻；修改代码热更新
- Import worker：需要验证导入任务时再启动 `npm run worker:import`

### 内存有限时跳过
- `npm run build`、`npm run test:e2e`、`npm run test:visual`、`npm run test:visual:structure`、`visual:ci`、`visual:seed`
- 全量 `npm run test:unit` / `npm run test:integration`（改跑定向文件或分片）
- Playwright/截图基线类脚本（`scripts/capture_*`、`scripts/test_*_v*.mjs`）
- 建议在 CI 上跑全量 lint/typecheck/构建与完整集成
