# 文档索引（docs/）

本目录是项目全部文档的单一入口。两条硬规则：**每种文档只有一份**（同主题多份即合并，历史过程并入留档）；**版本演进只由 ADR 与发布记录表达**，正文不写版本号与修订记录（ADR-0059、ADR-0060）。

类型标记：**正文** = 正式规范合订本（可据以验收）；**机器** = 工具解析的文件，不能并入正文；**参考** = 标准条款对照或生成物；**过程** = 迭代台账；**留档** = 冻结历史，不作依据。

## 一、正式规范正文（11 份）

| 文件 | 卷目录 | 适用问题 |
|---|---|---|
| `product/product.md` | 一 个人版 PRD ／ 二 业务规则与状态 ／ 三 AI、RAG 与模型接入 ／ 四 检索与回答策略（现行） | 范围、状态机、配额、检索与回答口径 |
| `product/functional_system.md` | 单卷：功能体系规范 | 功能地图、模块清单、角色权限、状态机、接口映射、缺口与口径冲突 |
| `platform/architecture.md` | 一 系统架构与部署 ／ 二 安全隐私与合规 ／ 三 可观测性 ／ 四 配置与密钥 | 部署、安全红线、日志、环境变量 |
| `api/api.md` | 单卷：API 设计与错误码 | 统一错误体、稳定错误码、SSE 约定 |
| `data/data.md` | 一 数据字典与字段约束 ／ 二 数据库变更与数据访问 | 字段、索引、迁移、查询规则 |
| `engineering/engineering.md` | 一 编码规范 ／ 二 Git 工作流 ／ 三 依赖与许可证 ／ 四 测试规范 | 写代码、提交、加依赖、写测试 |
| `platform/delivery.md` | 一 CI/CD 与发布 ／ 二 验收与运维 ／ 三 企业级用例 ／ 四 线上用例 | 流水线、发布、回滚、用例 |
| `ui/ui.md` | 单卷：界面还原与逐页视觉验收 | 视觉基线、diff 阈值、验收门禁 |
| `ui/design_system.md` | 单卷：RagBase 设计体系规范（草案） | 组件、文字、间距、圆角、阴影、动效、层级、断点、可访问性与调研依据 |
| `engineering/visual_testing_strategy.md` | 单卷：视觉测试策略总纲（五层防线 / 张数预算 / 治理规则 / 行业坐标） | 基线取舍、CI 比对方式、签名与 triage |
| `engineering/decisions.md` | 单卷：文档治理 + ADR 追加日志（目录见文首） | 决策背景与文档规则 |

每份正文文首都有「速读卡」：一句话定位、读法、红线，先读 10 行即可判断要不要读全文。

## 二、机器可读文件（3 份）

| 文件 | 内容 |
|---|---|
| `api/api_contract.yaml` | OpenAPI 3.1 接口契约，路径/字段/状态码以此为准；改路由必须同提交改它，`tests/unit/api_contract_guard.test.ts` 与实现双向比对（ADR-0063） |
| `ui/design_tokens.json` | 设计令牌登记簿，**色值唯一来源**；改后跑 `node scripts/generate_tokens.mjs --write-css`，守卫见 `tests/unit/design_tokens_guard.test.ts` |
| `ui/design_tokens_draft.json` | 设计体系令牌草案（文字/间距/圆角/阴影/动效/层级/断点/尺寸），**未接入运行时**，用户确认后再合并生成 |

## 三、参考基准与生成物（2 份）

| 文件 | 内容 |
|---|---|
| `reference/gb_z_rag_capabilities_2026.md` | GB/Z 253—2026 能力基准两卷：「应」级（必做）与「宜」级（前沿增量），逐条对照实现状态 |
| `reference/dependency_license_report.md` | 依赖许可证审计报告（`npm run license:check` 生成，不做手改） |

## 四、过程台账与指南（5 份，迭代结束归档）

| 文件 | 内容 |
|---|---|
| `status/development_task_queue.md` | 任务队列、逐项验收、人类操作与执行记录 |
| `status/gaps_and_plans.md` | 两卷：前后端差距登记（F/R 编号）与模型服务页 Cherry v2 改造方案；方案落地后移入留档 |
| `status/batch_execution_protocol.md` | 批次执行协议：开工前清单、并行窗口互斥、验证顺序、提交推送、验收证据与耗时复盘 |
| `ci/ci_optimization.md` | CI 优化机制：影响面审计、动态分片、构建复用、失败分类、重试与耗时报告 |
| `guides/local_migration_quick_verify.md` | 本地迁移、初始化数据库、定向单测与分片集成测试操作说明 |

## 五、留档与发布（2 份，只追溯、不作依据）

| 文件 | 内容 |
|---|---|
| `archive/history.md` | 七卷：逐任务/逐轮验收流水、颜色令牌台账、移动端 IA 取证、线上测试报告、体系性问题复盘、T38 合规清单与生成式 AI 自评估底稿 |
| `releases/release_log.md` | 发布记录（按时间追加：基准 commit、迁移、门禁证据、执行步骤、事故与纠正） |
| `data/model_bindings_drop_backup.md` | 删除 `model_bindings` 前的备份 SQL、回填迁移、前滚与回滚说明 |

## 六、原型（每模块一份基准）

`prototype/` 下每模块只有一份基准，不得另生副本；清单见 `prototype/README.md`。2026-12-28 已删除 9 份探索稿与旧版副本（git 可回溯）。

## 七、新增文档的前提

1. 先判断能否并入既有正文的对应卷——能并入就不新建文件。
2. 确属新主题域才建新文件：先在此表登记「文件 → 权威范围 → 由谁引用」，再写内容。
3. 不得新增第二份同主题文档；不得在正文写版本号、修订记录或"第 N 版"字样。
4. 过程性内容（逐轮记录、验证日志、探索稿）不进正文，直接进 `archive/history.md`。
5. 改完文档跑一次 `npx vitest run tests/unit/docs_structure_guard.test.ts`：它校验登记表双向一致、全仓路径与锚点有效、速读卡与卷结构齐全、ADR 目录同步、正文无版本记录、单文件不超阈值、根 README 目录树覆盖实际一级目录、原型索引份数与磁盘一致、正文单行不超 800 字符（ADR-0061、ADR-0062）。

历史整理过程（19 份规范 → 8 份正文、多份过程文档 → 每类 1 份、原型副本清理）见 ADR-0055、ADR-0056、ADR-0057、ADR-0060。
