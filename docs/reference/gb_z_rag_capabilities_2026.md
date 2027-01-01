# GB/Z 253—2026 RAG 能力基准（应级 / 宜级）

<!-- source: docs/reference/gb_z_rag_capabilities_2026.md -->
## 1. 「应」级能力基准与实现对照（原 reference/gb_z_rag_capabilities_2026.md）

> **性质声明**：这是能力基准与差距对照，**不是合规结论、不是测评报告**。依据是 GB/Z 253—2026《人工智能 检索增强生成通用技术要求》，该文件为**国家标准化指导性技术文件**（"Z"类），其中的"应"表示该文件内的必备项，**不具有强制力**，也不构成对任何监管要求的替代。
>
> **单一来源声明**：本文是 ragbase 项目「GB/Z 253—2026 应级条款」的**唯一**记录，条款、入出链、状态与证据只在此处维护；「宜」级条款与 2026-12 前沿增量见同目录 `docs/reference/gb_z_rag_capabilities_2026.md`。禁止另建副本、并行版本或精简重写版；任何更新回写本文并更新文末变更记录。
>
> 取证时间：2026-12-27。项目状态以该日 `develop`(`1e2ccb9`) 的代码为准；标准条款以发布版正文为准。

### 1. 依据与取证方法

| 项 | 内容 |
|---|---|
| 标准 | GB/Z 253—2026《人工智能 检索增强生成通用技术要求》，2026-08-27 发布，SAC/TC 28 归口，中国电子技术标准化研究院等三十余家单位起草 |
| 标准原文 | `https://lf-mcphubtraining.100xfl.com/obj/flow-vm-tool-train/tpidl7iupokt7w_0/GBZ253-2026人工智能检索增强生成通用技术要求.pdf` |
| 结构 | 第 5 章通用框架：查询理解 → 知识检索 → 语义排序 → 答案生成；知识库：数据接入 → 知识获取 → 知识切分 → 知识增强 → 知识索引 |
| 状态判定口径 | **达标**＝条款要求已由真实服务端链路实现；**部分**＝具备部分子项或仅覆盖单一模态；**缺失**＝无实现 |
| 证据来源 | 只引仓库内代码、接口与文档路径；不引印象、不写"已实现"而没有落点 |

### 2. 逻辑约定：入 / 出 / 闭环

每一行条款都按同一条链标注 **入 → 出**，用于判断它是不是闭环：

- **入**：该能力接收什么输入（谁触发、什么数据）。
- **出**：该能力产出什么、交给下游哪一环。
- **闭环**：出的东西能不能回到下一环并被真实验证（能被检索命中、能被引用、能被评测、能被清理）。

对**缺失**条款，入→出 写的是标准要求的接口形态（用来定义"补齐时要接在哪一环"），不是现状。`应`级条款的闭环判据只有两条：**链路不绕过**（没有人工补台才能跑通）、**结果可验证**（能被接口或测试读到）。

### 3. 闭环场景（端到端）

| 闭环 | 入 | 主链 | 出 | 当前是否闭合 |
|---|---|---|---|---|
| **S1 入库** | 文件 / URL / 自定义文本 | 上传 → 解析（`document_parser.ts`，Markdown/HTML/CSV/XLSX 输出表格/代码块/公式块结构块）→ 清洗 → 切分（`chunking.ts` 1000/64；表格按数据行切分并重复表头）→ Embedding（`dimensions=2048`）→ 写 `chunks` → `indexed` | 可被检索的分块 + 引用元数据（page/slide/sheet/heading/region/table_header/table_row_start/table_row_end、`chunk_index`） | **闭合**（6.1–6.5 多数达标） |
| **S2 维护** | 分块编辑（`PATCH /api/v1/chunks/{id}`）或全量重建（`POST /api/v1/documents/{id}/reindex`） | 标记 `stale` → 排除检索 → 后台单块重嵌入 / 全量原子替换 → 成功更新、失败按 `reindex_snapshot_json` 恢复 | 检索结果立即按新内容生效 | **闭合**（6.3.1 c、6.5.4 a） |
| **S3 问答** | 问题 + 用户选定知识库（空选＝不检索）+ 可选附件 | 多轮改写（7.1.1）→ 分类与复合题拆解（7.1.2/7.1.3，`query_plan.ts`）→ 检索（`searchKnowledgeChunks`，hybrid，单跳 1 路 / 复合题原句+子查询并行按块合并）→ 加权融合（0.35/0.65）→ 重排（7.3.2，默认关）→ 阈值过滤 → topK → 三态判定（`src/lib/chat/miss_gate.ts`：`rag` / `direct` / `no_hit`）→ 提示词组装（系统约束 + 切片 + 记忆 ≤20 条）→ SSE 生成 → 引用接地清理 → 落库 `chat_runs` + `retrieval_logs` | `rag`：答案 + 引用；`direct`：直接作答无引用；`no_hit`：固定拒答不调模型 | **闭合**（7.2.1、7.4.1 a–e） |
| **S4 评测** | 评测集（`scripts/run_ai_evaluation.ts`：Recall@1/3/5、MRR、`no_hit` 准确率、分类误判统计、引用/有用性代理） | 造题 → 跑评测 → 改动前后同集对比（表格指标见 `scripts/evaluate_table_layout.ts`） | 可复核的指标表 | **部分**：脚本/指标已有，线上分块量太少，尚无 nDCG/faithfulness 类自动评测 |

**S3 中的断点（就是下面第 6 节的缺口）**：

```
问题 ──[改写/拆解：7.1.1 / 7.1.2 / 7.1.3 已实现]──▶ 检索 ──▶ 融合 ──[重排：7.3.2 已实现，默认关]──▶ 提示词 ──▶ 生成 ──[合规检查：缺失 7.4.1 f]──▶ 输出
                                                                       ▲
                                              知识增强（6.4）：入库侧未做问题生成/摘要/实体，措辞不一致时只能靠字面 bigram 兜底
```

**结论**：S1、S2、S3 的主链已闭合；S3 的多轮改写、复合题拆解与重排已接入（重排默认关闭），**剩余断点是 S3 出口的生成后合规检查（7.4.1 f）与入库侧的知识增强层（6.4）**。

### 4. 知识库侧「应」级条款（第 6 章）

| 条款 | 要求（摘要） | 入 → 出 | 状态 | 项目证据 |
|---|---|---|---|---|
| 6.1 a | 支持多种来源数据接入（数据库/数仓/存储/本地或云端） | 入：本地文件、URL、自定义文本｜出：`documents` 行 + 存储对象 | 部分 | `src/lib/ingestion/upload.ts`、`url_import.ts`、`custom_text.ts`；无数据库/数仓直连、无对象存储扫描 |
| 6.1 b | 支持结构化、半结构化、非结构化数据接入 | 入：文件字节流｜出：带格式的文档记录 | 部分 | TXT/MD/CSV/JSON/HTML/PDF/DOCX/PPTX/XLSX 与图片存档；无结构化库表接入 |
| 6.2.1 a | 不同格式文档转统一文本或结构化数据并存储 | 入：原始文件｜出：`raw_text` 与解析块 | 达标 | `src/lib/ingestion/document_parser.ts`（图片仅存档、不可解析） |
| 6.2.1 b | 文档切分、分类、标记等结构化处理 | 入：文档记录｜出：格式/状态/标签字段 | 达标 | `documents` 状态机、标签、`ChunkMetadata` |
| 6.2.1 c | 版面分析与逻辑结构识别（标题、段落、列表、表格、图片、公式、代码块及层级） | 入：解析块｜出：带 page/slide/sheet/heading/region/table_header 的结构元数据 | 达标 | `document_parser.ts` 提取 PDF 页码、PPTX 幻灯片、XLSX 工作表、MD 标题；Markdown 管道表/HTML `<table>`/CSV/XLSX 输出 `region='table'` + `table_header`，围栏代码块/`<pre>` 输出 `region='code'`，`$$` 公式块/`<math>` 输出 `region='formula'`；`chunking.ts` 保留 region（图片仅存档不解析，见 6.2.3 a；无版面坐标） |
| 6.2.2 a | 表格数据转统一结构化数据并存储 | 入：XLSX/CSV｜出：结构化表 + 可检索块 | 达标 | XLSX（工作表名）/CSV 解析为带 `table_header` 的表格块（`document_parser.ts`），`chunking.ts` 按数据行切块且每块重复表头行并带 `table_header/table_row_start/table_row_end`；`tests/unit/document_parser.test.ts`、`document_chunking.test.ts` |
| 6.2.3 a | 图像、视音频解析并统一格式存储 | 入：图片/音频/视频｜出：统一格式对象 | 缺失 | 图片仅存档，不参与检索；无音视频通道（`document_parser.ts` 明确拒绝解析） |
| 6.2.3 b | 图像描述生成 | 入：图片｜出：可检索的文字描述 | 缺失 | 无 |
| 6.3.1 a | 多种段落切分规则（指定字符、字符数量、语义边界） | 入：清洗后文本｜出：分块序列 | 达标 | `chunking.ts` 字符窗口 200–4000、重叠 0–400、默认 1000/64；`chunk_split_mode` 支持 `sentence`（中英文句末标点/换行边界）与 `heading`（Markdown 标题分节并写 `metadata.heading`），见 `chunk_pipeline.ts`、`tests/unit/batch10_index_enhancement.test.ts` |
| 6.3.1 b | 切分结果与原始文档结构映射（文件标识、页码、段落标题、索引位置） | 入：分块 + 来源块元数据｜出：可回链引用 | 达标 | `ChunkMetadata{page,slide,sheet,heading}` + `DocumentChunk.chunk_index`，引用卡片可回链 |
| 6.3.1 c | 已切片信息的补全与拓展 | 入：手工编辑 / 全量重建｜出：更新后的分块与向量 | 部分 | `PATCH /api/v1/chunks/{id}`、`POST /api/v1/documents/{id}/reindex`；**无自动补全（上下文前缀）** |
| 6.3.2 a | 表格切分（按行、列、单元格） | 入：表格｜出：按行/列切出的块 + 表头 | 达标 | `chunking.ts` 对 `region='table'` 块按数据行切分：每块重复表头行，`table_header` 记表头单元格、`table_row_start/table_row_end` 记 1 起始数据行范围，不切断单行；超长单行退化为按单元格/字符窗口切分 |
| 6.3.3 a | 文档中图像、视频切分数据生成 | 入：文档内嵌媒体｜出：媒体切片 | 缺失 | 无 |
| 6.3.3 b | 图像、视频描述信息语义生成 | 入：媒体切片｜出：文字描述 | 缺失 | 无 |
| 6.4.1 a | 针对知识点生成潜在检索问题 | 入：分块｜出：该分块的潜在问题集（检索时可命中） | 达标 | `import_processor.ts` 在 `RAG_INDEX_ENRICHMENT_ENABLED && auto_indexes` 时为每块生成 ≤3 条潜在问题（`auto_index_kind=auto_index_question`）写入 chunks 独立索引行；检索命中索引行仅在源分块自身通过阈值时折算排序增强分（`resolveAutoIndexAliases`，索引行不参与阈值准入）；单块失败告警跳过不影响主入库；`tests/unit/batch10_index_enhancement.test.ts` |
| 6.4.2 a | 长文本核心要素提炼 | 入：长文本｜出：核心观点/实体摘要 | 部分 | 索引增强为每块生成 1 条非结构化摘要（`auto_index_kind=auto_index_summary`）写入索引用于召回；不做实体/核心观点结构化抽取 |
| 6.4.2 b | 结构化与非结构化摘要生成 | 入：文本｜出：结构化/非结构化摘要 | 部分 | 非结构化分块摘要已实现（同上，`auto_index_kind=auto_index_summary`）；结构化摘要未实现 |
| 6.4.3 a | 实体、属性、关系自动化提取 | 入：文本｜出：实体/属性/关系 | 缺失 | 无 |
| 6.4.4 a | 跨文档/跨上下文实体对齐与消歧 | 入：跨文档实体｜出：统一实体 | 缺失 | 无 |
| 6.5.1 a | 知识向量数据库存储 | 入：2048 维向量｜出：`chunks.embedding`（`halfvec(2048)`） | 达标 | `src/lib/db/schema/knowledge.ts` |
| 6.5.1 b | 查询与知识的向量化表示 | 入：分块文本 / 查询文本｜出：2048 维向量 | 达标 | `EMBEDDING_DIMENSION = 2048`（`src/lib/model/provider_client.ts`），由 `src/lib/model/gateway.ts` 以 `dimensions: EMBEDDING_DIMENSION` 发起 |
| 6.5.1 c | 向量索引结构构建（哈希/树/图） | 入：向量列｜出：HNSW 索引 | 达标 | `chunks_embedding_hnsw_idx`（`halfvec_cosine_ops`） |
| 6.5.1 d | 基于近似最近邻算法向量匹配 | 入：查询向量｜出：TopN 候选 + 余弦分 | 达标 | `src/lib/retrieval/service.ts` 用 `<=>` 距离算分，走 HNSW |
| 6.5.2 a | 倒排索引构建与维护 | 入：分块文本｜出：可查询 GIN 索引 | 达标 | `chunks_text_fts_idx`（GIN，`to_tsvector('simple', text)`）+ `chunks_text_trgm_idx`（GIN，`pg_trgm`，migration `0017`），见 `src/lib/db/schema/knowledge.ts` |
| 6.5.2 b | 基于知识点的层次化检索 | 入：问题｜出：按父/子层级返回证据 | 缺失 | 仅平坦分块检索，无父子/层级结构 |
| 6.5.3 | 向量索引与全文索引联合查询 | 入：查询｜出：两路候选合并结果 | 达标 | `search_mode=hybrid` 双路召回后融合（`src/lib/retrieval/service.ts`） |
| 6.5.4 a | 索引动态更新（实时/定时同步增删改） | 入：导入/编辑/删除事件｜出：分块与索引即时一致 | 达标 | 导入 Worker 写分块、重建索引、`stale` 排除、软删/清理队列（`src/lib/ingestion/reindex.ts`、`queue.ts`） |

### 5. 检索生成侧「应」级条款（第 7 章）

| 条款 | 要求（摘要） | 入 → 出 | 状态 | 项目证据 |
|---|---|---|---|---|
| 7.1.1 a | 查询优化：语法规范化、语义增强、关键词扩展 | 入：原始问题｜出：改写过的问题（再进检索） | 部分 | 多轮有历史时由绑定 chat 模型把追问改写为独立可检索问题（`src/lib/retrieval/query_rewrite.ts`，受 `RAG_QUERY_REWRITE_ENABLED` 控制）；单轮不做同义扩展/关键词扩展 |
| 7.1.1 b | 查询个性化调整：上下文语境重构、意图保持、语义一致性 | 入：问题 + 对话历史｜出：消解指代后的问题 | 达标 | `rewriteRetrievalQuery` 取近 4 轮历史消解代词与省略、只输出一行改写句（≤500 字符）；800ms 预算超时/失败/空响应/未变化回落原句；`chat/service.ts` 用改写句检索，原句与改写句记 `retrieval_logs.query/rewritten_query`（迁移 0022），观测事件 `chat.query_rewrite`；单测 `tests/unit/query_rewrite.test.ts`、集成用例见 `tests/integration/chat.integration.test.ts` |
| 7.1.2 a | 问题分类：复杂度判定、多轮与复合识别 | 入：问题｜出：类型标签（决定后续流程） | 达标 | `src/lib/retrieval/query_plan.ts` 确定性分类：`single_hop`（单句，含顿号/和/分别枚举、引号内问号均不拆）与 `compound`（≥2 个带疑问词的独立子句，封顶 4 子查询）；检索后 `resolveRetrievalClassification` 将零命中或有效范围为空归 `out_of_scope`；`RAG_QUERY_DECOMPOSITION_ENABLED` 默认 `true`，`retrieval.search` 记 `query_type/query_classification/sub_query_count/retrieval_query_count`；分类夹具 `tests/fixtures/ai_eval_v2_query_plan.json`（44 题标注 + 10 条回归），误判统计见评测报告 `query_classification` |
| 7.1.3 | 复杂问题拆解为多个简单问题 | 入：复合问题｜出：多个子查询 + 合并策略 | 达标 | `query_plan.ts` 拆分子查询（去连接词、去重、封顶 4），`retrieval/service.ts` 将原句与子查询一次批量 Embedding、关键词/向量各路并行检索后按 `chunk_id` 合并（keywordScore/vectorScore 取 max）再融合、重排仍用原句；单跳题不拆；单测 `tests/unit/query_plan.test.ts`、集成 `tests/integration/retrieval.integration.test.ts` |
| 7.2.1 a | 至少一种全文检索（关键词/实体/事件） | 入：查询词｜出：`keywordScore` 候选 | 达标 | `src/lib/retrieval/service.ts` 的 `keywordScoreExpression`（词长加权 ≤4） |
| 7.2.1 b | 语义检索（向量空间模型、高维向量） | 入：查询向量｜出：`vectorScore` 候选 | 达标 | halfvec 2048 + cosine |
| 7.2.1 c | 混合检索 | 入：两路候选｜出：融合分 + topK | 达标 | `src/lib/retrieval/scoring.ts` `fuseScores`（默认关键词 0.35 / 向量 0.65） |
| 7.2.2 a | 检索筛选：按标签、文件标识等元信息限定范围 | 入：知识库集合 / 资料过滤条件｜出：受限候选集 | 部分 | 检索范围限定为选定知识库集合（`kbIds`），检索请求仅接受 `query/top_k/threshold/search_mode`（`src/lib/retrieval/validation.ts`）；**标签级过滤未下沉到检索接口** |
| 7.2.2 b | 语义检索优化（向量模型优化） | 入：绑定配置｜出：不同 Embedding 模型 | 部分 | Embedding 模型可按绑定配置；无领域微调或量化优化 |
| 7.2.2 c | 全文检索优化（关键词表、构建知识点） | 入：查询词表策略｜出：词面分 | 部分 | 32 词上限 + CJK bigram + 词长加权（≤4）；无 IDF 加权、无知识点级索引 |
| 7.2.3 a | 基于角色或权限的文档与知识点访问控制 | 入：当前用户｜出：仅本人的候选与引用 | 达标 | 全链路 `user_id` 隔离，跨用户统一 404 |
| 7.3.1 a | 统一粗排：批量召回切片并排序（时间/来源/相关性、权重可配） | 入：两路候选｜出：阈值过滤 + topK 有序列表 | 达标 | 权重归一融合 + 阈值（`RAG_SIMILARITY_THRESHOLD`）+ topK + 稳定排序 |
| 7.3.2 a | 精准重排：基于查询与切片语义精排 | 入：候选池｜出：重排后的有序证据 | 达标 | `src/lib/retrieval/rerank.ts` + `service.ts`：融合分粗排取候选池前 `RAG_RERANK_CANDIDATE_LIMIT` 个分块，由绑定 chat 模型零样本打分 0–10 归一 0–1，按重排分阈值过滤并排序 topK；超时/失败/非法响应/不可用回落融合分（告警 `retrieval.rerank_fallback` + 观测字段 `rerank_applied/rerank_fallback_reason/rerank_latency_ms`）；迁移 `0022` 移除 `retrieval_logs_rerank_disabled_check` 并允许 `rerank_enabled=true`；`RAG_RERANK_ENABLED` 默认 `false`、评审可开（阈值 `RAG_RERANK_THRESHOLD` 经评测集 v2 标定） |
| 7.3.2 b | 深度语义匹配 | 入：查询 + 切片联合编码｜出：重排分 | 部分 | 用绑定 chat 模型对“查询 + 候选片段”联合打分近似深度语义匹配（非专用交叉编码器）；默认关闭，开启后产生额外对话模型调用与用量记录 |
| 7.4.1 a | 接入生成式模型 | 入：提示词｜出：SSE 流式响应 | 达标 | `src/lib/model/chat_client.ts`（OpenAI 兼容 SSE） |
| 7.4.1 b | 知识与记忆上下文接入 | 入：切片 + 长期记忆｜出：注入提示词的上下文块 | 达标 | 检索片段以不可信资料分隔块注入；记忆 ≤20 条（`MAX_PROMPT_MEMORIES = 20`）且按 token 预算截断 |
| 7.4.1 c | 用户查询作为模型输入 | 入：原问题｜出：提示词中的问题段 | 达标 | `src/lib/chat/prompts.ts` |
| 7.4.1 d | 文档切片信息作为模型输入 | 入：引用片段｜出：带编号的上下文块 | 达标 | 同上（编号 + 不可信资料分隔） |
| 7.4.1 e | 用户提示词作为模型输入 | 入：用户输入｜出：提示词中的用户段 | 达标 | 固定系统约束 + 历史轮次预算 |
| 7.4.1 f | **生成内容合规性检查** | 入：模型输出｜出：通过/拦截标记 | 缺失 | 无输出侧审核链路（输入输出均不过滤） |
| 7.4.2 a | 生成性能优化（吞吐、单 token 时延） | 入：生成请求｜出：更短首字时延 | 部分 | SSE 流式 + 首字 25s 总预算（`CHAT_FIRST_CONTENT_BUDGET_MS = 25_000`，2026-12-27 部署）；无吞吐类指标与压测 |

### 6. 「应」级缺口与补齐条目（入 → 出 → 验收）

按投入产出排序；补齐时按此顺序推进，**不动已闭合的主链**。

| 序 | 缺口 | 条款 | 补齐后的 入 → 出 | 验收（闭环判据） |
|---|---|---|---|---|
| 1 | 精准重排（已补齐，2026-12-29） | 7.3.2 a/b | 入：检索候选池（≤200）｜出：重排后 topK（引用 `similarity` 记重排分） | 评测集上 Recall@5 提升且阈值重新标定；`retrieval_logs.rerank_enabled` 与 CHECK 同步放开——证据见 `output/eval_v2_rerank.json` 与 `docs/product/product.md` 卷四 §6 |
| 2 | 多轮改写（已补齐，2026-12-29） | 7.1.1 a/b | 入：原问题 + 近轮对话｜出：改写后查询（原句保留作日志） | 800ms 超时、失败回落原句；评测集对比改写前后 Recall@5——证据见 `output/eval_v2_multiturn.json` 与 `docs/product/product.md` 卷四 §6 |
| 3 | 问题分类与拆解（已补齐，2026-12-29） | 7.1.2 a、7.1.3 | 入：问题｜出：类型标签（单跳/复合/超范围）→ 子查询列表 | 复合问题拆解后召回率提升；单跳问题不被误拆——证据见 `output/eval_v2_batch9.json` 的 `query_classification` 与 `output/eval_v2_decompose_{off,on}.json` |
| 4 | 知识增强（已补齐 2 项，2026-12-29） | 6.4.1 a、6.4.2 a/b | 入：分块｜出：摘要 + ≤3 条潜在问题（写入独立索引行并回链源分块） | 新索引可被检索命中（`matched_via=auto_index_*`）；对照评测集验证召回/MRR 不降——证据见 `output/eval_v2_batch10_rerank.json`（官方门禁，自动门禁全过）与 `output/eval_v2_batch10_{enrichment_off,main}.json`（消融对照） |
| 5 | 生成内容合规性检查 | 7.4.1 f | 入：模型输出｜出：通过/拦截 + 记录 | 命中规则时有稳定错误码与用户可见提示，不静默吞掉 |
| 6 | 表格与版面结构（已补齐，2026-12-29） | 6.2.1 c、6.2.2 a、6.3.2 a | 入：表格/条款文档｜出：按行切分且带表头的块 | 表格类问题的引用准确率提升；不破坏现有分块回链——证据见 `output/table_layout_before.json` / `output/table_layout_after.json`、`output/eval_v2_batch9.json` |
| 7 | 多模态与层次化 | 6.2.3、6.3.3、6.5.2 b | 入：图片/音视频或父子结构｜出：可检索描述或父块 | 二选一：实现，或**在范围声明中明示不支持**（现有定位为纯文本知识库） |

> 缺口 1–3 属于「检索质量」主线，与 `docs/product/product.md` 第 5 节（未开放能力与开启前置条件）保持同一口径，不另立参数；缺口 5 与 `docs/archive/history.md` 的 AI 标识/内容审核差距为同一事项。

### 7. 与既有文档的关系

`docs/product/product.md`（本文只做条款对照，不复述参数）。
- 回答三态（`rag` / `direct` / `no_hit`）与拒答：`docs/product/product.md` 第 1 节、`src/lib/chat/miss_gate.ts`（`resolveAnswerType` / `shouldRefuseOnMiss`）。
- 合规侧（备案、AI 标识）：`docs/archive/history.md`、`docs/archive/history.md`。

### 8. 变更记录

| 日期 | 变更 | 依据 |
|---|---|---|
| 2026-12-27 | 首版：按 GB/Z 253—2026 逐条建立「应」级基准并对照 `8824840` 实现 | 标准正文 + 代码取证 |
| 2026-12-27 | 复核修订：补齐每条的「入 → 出」与闭环场景（第 2、3 节）；修正 5 处与代码不符的证据（重排为配置校验 + DB CHECK 而非"硬编码"；三态定名 `rag`/`direct`/`no_hit`；关键词为词长加权覆盖而非无加权；全文索引为 tsvector GIN + pg_trgm GIN；ChunkMetadata 字段按实际四字段 + `chunk_index`）；新增第 6 节补齐条目的入出验收 | 逐条代码复核（`config/schema.ts`、`db/schema/chat.ts`、`retrieval/service.ts`、`chat/miss_gate.ts`） |

<!-- source: docs/reference/gb_z_rag_capabilities_2026.md -->
## 2. 「宜」级能力基准与前沿增量（原 reference/gb_z_rag_capabilities_2026.md）

> **性质声明**：这是能力基准与差距对照，**不是合规结论、不是测评报告**。依据 GB/Z 253—2026《人工智能 检索增强生成通用技术要求》（国家标准化指导性技术文件，2026-08-27 发布）中的「宜」级条款，以及 2026-11 至 2026-12 的公开综述与厂商文档。「宜」在本文件内表示可选/推荐项，**不具强制力**。
>
> **单一来源声明**：本文是 ragbase 项目「GB/Z 253—2026 宜级条款 + 2026-12 前沿增量」的**唯一**记录；「应」级必备条款、入出链与闭环场景见同目录 `docs/reference/gb_z_rag_capabilities_2026.md`。禁止另建副本、并行版本或精简重写版；任何更新回写本文并更新文末变更记录。
>
> 取证时间：2026-12-27。项目状态以该日 `develop`(`1e2ccb9`) 代码为准。

### 1. 依据

| 类型 | 来源 | 时间 |
|---|---|---|
| 国家标准指导性技术文件 | GB/Z 253—2026，SAC/TC 28 归口 | 发布 2026-08-27 |
| 综述（生命周期视角） | *Retrieval-Augmented Generation in the Agentic Era: Tradition, Present, and Prospect*（arXiv 2611.30181，v2 修订） | v1 2026-11-23，v2 2026-12-18 |
| 工业实证（检索增强） | *Retrieval Enhancements for RAG: Insights from a Deployed Customer Support Chatbot*（EACL 2026 Industry） | 2026 |
| 厂商文档（agentic 检索） | Microsoft Foundry IQ / Azure AI Search，REST API `2026-10-01` GA | 文档更新 2026-12-12 |
| 检索器基准综述报道 | 关于"调优 BM25 仍是强基线"的综述解读 | 2026-12-06 |

### 2. 逻辑约定：入 / 出 / 闭环

本文与「应」级文档共用同一套标注口径：

- **入**：该能力接收什么输入（谁触发、什么数据）。
- **出**：该能力产出什么、交给下游哪一环。
- **闭环**：产物能否回到下一环并被真实验证。对**缺失/部分**项，入→出 写的是标准要求的接口形态，用来定义"若要做，接在哪一环、怎么验"，不是现状。
- 判读规则：**宜级不是欠债清单**；它只在与「应」级主线收益重叠（影响检索质量 7.x，或影响合规敞口 7.2.3 / 7.4.1 f）时才进入排期，其余在多模态/知识图谱等方向可**在范围声明中明示不做**。

### 3. 闭环场景（与「应」级文档同一条链）

| 闭环 | 入 | 主链 | 出 | 当前闭环性 |
|---|---|---|---|---|
| **S1 入库** | 文件 / URL / 自定义文本 | 上传 → 解析 → 清洗 → 切分（1000/64）→ Embedding（2048）→ 写 `chunks` → `indexed` | 可检索分块 + 引用元数据 | **闭合**（`document_parser.ts`、`chunking.ts`） |
| **S2 维护** | 编辑分块 / 重建 | `stale` → 后台重嵌入 / 全量原子替换 → 失败快照恢复 | 检索立即按新内容生效 | **闭合**（`reindex.ts`、`reindex_snapshot_json`） |
| **S3 问答** | 问题 + 选定知识库 + 可选附件 | 检索 → 融合 → 阈值 → 三态（`rag`/`direct`/`no_hit`，`src/lib/chat/miss_gate.ts`）→ 提示词 → SSE → 引用清理 → 落库 | 答案 + 引用 / 直接答 / 拒答 | **闭合** |
| **S4 评测** | 评测集 | `scripts/run_ai_evaluation.ts` → Recall@1/3/5、MRR、`no_hit` 准确率 | 指标表 | **部分**（线上分块量少，无 nDCG/faithfulness） |

**宜级与前沿增量在 S1–S4 上的挂点**（虚线为未实现）：

```
S1 入库：解析 ──[6.2.1 d 语义标注 / 6.4 知识增强（宜级 6.4.1b/c、6.4.2c、6.4.3b-e、6.4.4b/c）]──▶ 切分 ──[6.3.1 d 自定义规则]──▶ 索引 ──[6.5.1 e/f 框架接入/多模态]──▶ 可检索
S2 维护：编辑/重建 ──[6.5.4 b 索引版本回溯（已移除）]──▶ 当前可检索索引
S3 问答：问题 ──[7.1.1 c 上下文改写 / 7.1.2 b 意图分类]──▶ 检索 ──[7.2.2 d 去重质量 / 7.2.2 e 图谱]──▶ 融合 ──[7.3.2 c 级联排序]──▶ 生成 ──[7.4.2 b 置信度]──▶ 输出
S4 评测：补充 nDCG/faithfulness/citation P/R，让 6.2 与 7.x 的改动可对比
```

### 4. 知识库侧「宜」级条款（第 6 章）

| 条款 | 要求（摘要） | 入 → 出 | 状态 | 项目证据/说明 |
|---|---|---|---|---|
| 6.1 c | 周期性接入数据（按时间间隔定期接入） | 入：定时器 + 数据源｜出：新文档 | 缺失 | 仅手动上传/URL/自定义文本 |
| 6.1 d | 通过数据连接器获取其他系统数据 | 入：外部系统连接｜出：文档 | 缺失 | 无连接器层 |
| 6.1 e | 对数据的查询、更新与管理 | 入：用户操作｜出：资料/分块状态变更 | 达标 | 资料与分块 CRUD、重建索引、回收站 |
| 6.1 f | 数据质量保障（格式校验、重复检测、缺失值识别） | 入：上传文件｜出：校验结果 / 去重决策 | 部分 | 魔数/格式校验 + `reject/skip/overwrite/keep` 去重（`src/lib/ingestion/validation.ts`）；缺失值识别无 |
| 6.1 g | 多种接入方式（文件、FTP、API） | 入：文件/URL/API｜出：文档 | 部分 | 文件、URL、自定义文本；FTP 无 |
| 6.1 h | 接入异常处理（失败重试、错误日志、告警通知） | 入：失败任务｜出：重试后成功或稳定错误码 | 部分 | `IMPORT_RETRY_DELAYS_MS = [500, 1500]` 重试与稳定错误码、日志；无告警通道 |
| 6.2.1 d | 语义标注与知识抽取（NER、事件、关系） | 入：文本块｜出：实体/关系标注 | 缺失 | 无 |
| 6.2.1 e | 多语种统一解析与翻译 | 入：多语种文本｜出：统一文本/译文 | 部分 | UTF-8 解码 + NFKC 归一（`src/lib/retrieval/scoring.ts`）；无翻译 |
| 6.2.2 b | 待索引列数据配置 | 入：表格列配置｜出：仅索引指定列 | 缺失 | 无 |
| 6.2.3 c | 文档中图像/视频或图像视频文件导入 | 入：媒体文件｜出：可检索媒体对象 | 缺失 | 图片仅存档，不导入索引 |
| 6.2.3 d | 图像中文本与特征提取 | 入：图片｜出：文本/特征 | 缺失 | 无 OCR |
| 6.2.3 e | 视频内容摘要生成 | 入：视频｜出：摘要 | 缺失 | 无 |
| 6.2.3 f | 视频目标识别（物体/场景/文本） | 入：视频帧｜出：目标/场景/文本 | 缺失 | 无 |
| 6.2.3 g | 音频通道解析（语音识别、声纹、情绪） | 入：音频｜出：转写/特征 | 缺失 | 无 |
| 6.3.1 d | 切分规则自定义与扩展 | 入：自定义参数｜出：按规则切出的分块 | 达标 | 重建页可调 200–4000 / 0–400 与触发参数；`chunk_split_mode` 新增 `sentence`（句界/换行）与 `heading`（标题分节，写 `metadata.heading` 且保留来源元数据），校验/归一/UI 类型同步（`chunk_pipeline.ts`、`validation.ts`、`import_params.ts`）；仍支持 `chunk_setting_mode=custom` 与 `forceChunk`/`chunk_trigger_min_size` 触发；`tests/unit/batch10_index_enhancement.test.ts` |
| 6.3.2 b | 表格元信息与切分关联（标题、脚注、编号、上下文） | 入：表格元数据｜出：带表头/脚注的表格块 | 部分 | `chunking.ts` 为表格块写入 `table_header`、`table_row_start/table_row_end`、`region='table'` 并在块正文重复表头行，紧邻表格的短引导段（含“如下表”）并入首个表格块；无表格标题/脚注/编号抽取 |
| 6.3.3 c | 图像、视频文件切片数据生成 | 入：媒体文件｜出：媒体切片 | 缺失 | 无 |
| 6.4.1 b | 结合上下文生成多样化问题 | 入：分块 + 上下文｜出：多样化问题集 | 缺失 | 与「应」6.4.1 a 同族，整族未实现 |
| 6.4.1 c | 生成问题合理性过滤（去重、去无意义） | 入：生成的问题｜出：过滤后的问题 | 缺失 | 无 |
| 6.4.2 c | 多粒度摘要 | 入：长文｜出：多粒度摘要 | 缺失 | 无 |
| 6.4.3 b | 切片数据挖掘与信息泛化（聚类、图谱） | 入：切片集｜出：主题簇/关系 | 缺失 | 无 |
| 6.4.3 c | 实体间显式/隐式关联网络（时序、因果、逻辑） | 入：实体｜出：关联网络 | 缺失 | 无 |
| 6.4.3 d | 图片、视频描述信息生成 | 入：媒体｜出：文字描述 | 缺失 | 无 |
| 6.4.3 e | 标注实体类型与置信度 | 入：实体｜出：类型 + 置信度 | 缺失 | 无 |
| 6.4.4 b | 上下文关联或图谱嵌入实现语义消歧 | 入：同名实体｜出：消歧结果 | 缺失 | 无 |
| 6.4.4 c | 合并冲突属性并补缺失，形成统一实体表达 | 入：多源实体属性｜出：统一实体 | 缺失 | 无 |
| 6.5.1 e | 向量检索工具或框架接入 | 入：向量库/检索框架｜出：统一检索调用 | 部分 | 直接用 pgvector SQL（`src/lib/retrieval/service.ts`），未抽象检索框架层 |
| 6.5.1 f | 多模态向量索引构建 | 入：多模态向量｜出：多模态索引 | 缺失 | 无 |
| 6.5.4 b | 索引版本控制（版本回溯） | 入：旧版本号｜出：可回滚的索引版本 | 不达标（已移除） | 2026-12-29 曾以迁移 0023 `index_versions` 与列表/回滚接口实现；2027-01-01 B24D/T82 因前端无入口且 FastGPT 无对应接口，清理路由/服务/契约/导入写入死代码，`index_versions` 表结构暂留但应用读写引用清零，不再宣称达标 |

### 5. 检索生成侧「宜」级条款（第 7 章）

| 条款 | 要求（摘要） | 入 → 出 | 状态 | 项目证据/说明 |
|---|---|---|---|---|
| 7.1.1 c | 根据对话上下文改写问题 | 入：问题 + 对话历史｜出：消解指代后的查询 | 达标 | `src/lib/retrieval/query_rewrite.ts` + `chat/service.ts`：有历史轮次时由绑定 chat 模型消解指代并改写检索句；800ms 超时/失败回落原句；`retrieval_logs.query/rewritten_query` 与 `chat.query_rewrite` 观测；证据见 §7 补齐条目与 `output/eval_v2_multiturn.json` |
| 7.1.2 b | 按问题类型/意图动态调整流程（敏感或超范围识别、引导或拒识） | 入：问题｜出：路由到 `rag`/`direct`/`no_hit` 或拒识 | 部分 | 三态分流与 `no_hit` 固定拒答引导（`src/lib/chat/miss_gate.ts`、`docs/product/product.md` 第 1 节）；`query_plan.ts` 检索后按零命中/有效范围为空归 `out_of_scope` 并走 `no_hit`；无敏感意图分类 |
| 7.2.1 d | 多模态检索（图片/音频/视频内容检索） | 入：多模态查询｜出：多模态证据 | 缺失 | 无 |
| 7.2.2 d | 检索结果去重与质量评估 | 入：候选集｜出：去重后候选 + 质量分 | 达标 | `scoring.ts` 正文归一化重复判定（整串相等/≥20 字包含/3-gram 包含度 ≥0.90）在排序后折叠重复、统计 `deduped_count` 写入检索日志；引用与日志 sources 输出 `quality_score=0.80×相关度+0.12×来源结构完整度+0.08×双路一致性` 与 `matched_via`；`tests/unit/batch10_index_enhancement.test.ts` |
| 7.2.2 e | 基于知识图谱的检索 | 入：问题｜出：图谱路径证据 | 缺失 | 无 |
| 7.2.3 b | 敏感信息脱敏（掩码关键字段、动态隐藏） | 入：文本/输出｜出：脱敏后文本 | 缺失 | 无 |
| 7.2.3 c | 集成安全合规检查模块 | 入：输入/输出｜出：拦截或放行 | 缺失 | 无输入输出过滤链路 |
| 7.3.1 b | 排序权重配置 | 入：权重配置｜出：融合分（权重生效） | 达标 | `RAG_HYBRID_KEYWORD_WEIGHT` / `RAG_HYBRID_VECTOR_WEIGHT`（`src/lib/config/schema.ts`，和必须为 1）→ `config.rag.hybridKeywordWeight/hybridVectorWeight` → `fuseScores`；**为全局配置，非按知识库配置** |
| 7.3.2 c | 级联或多阶段排序，平衡质量与延迟 | 入：候选池｜出：多阶段打分后的 topK | 缺失 | 单阶段融合，无级联 |
| 7.4.1 g | 切片中多模态数据作为模型输入 | 入：多模态切片｜出：含多模态的提示词 | 缺失 | 纯文本链路 |
| 7.4.1 h | 模型输入组合方式优化 | 入：系统约束/资料/记忆/历史｜出：受预算约束的提示词 | 部分 | 固定系统约束 + 不可信资料分隔块 + token 预算（`src/lib/chat/prompts.ts`、`src/lib/memory/validation.ts`） |
| 7.4.2 b | 生成结果可信度评估（置信度分数） | 入：回答｜出：置信度 | 达标 | `src/lib/chat/confidence.ts` 本地确定性计算（top3 引用相关度×质量分均值 × 引用接地系数，high/medium/low/none 四档）；`chat_runs.confidence_json` 持久化并随 `ChatRun.confidence`、SSE `done.confidence` 返回；low 时正文末尾追加固定可见提示并下发 `delta`；`tests/unit/batch10_index_enhancement.test.ts` |

### 6. 2026-12 前沿增量（**非标准条款**，仅作对照参考）

以下能力不出现在 GB/Z 253—2026 的「宜」级清单里，或仅以「宜」覆盖，但已被 2026 年 11–12 月的综述与厂商文档列为生产实践方向。**它们不构成本项目的达标义务**，列为增量是为了判断"下一步该不该做"。入→出 同样标注，便于和 S1–S4 对照。

| 能力 | 入 → 出 | 依据 | 与标准的关系 | 项目状态 |
|---|---|---|---|---|
| 查询路由（是否检索、检索预算、选哪个模型/源） | 入：问题｜出：路由决策 | arXiv 2611.30181 §4.1 Routing | 标准无对应条款 | 缺失 |
| 查询扩展（HyDE、Query2Doc） | 入：问题｜出：假设答案/伪文档（再检索） | arXiv 2611.30181 §4.2 Expansion | 可归入 7.1.1「语义增强」 | 缺失 |
| 动态重排（按查询自适应输出证据条数） | 入：候选池｜出：可变条数的重排证据 | arXiv 2611.30181 §6.1 Dynamic reranking | 对应 7.3.2 的更高级形态 | 缺失 |
| 上下文精炼（抽取/剪枝/压缩，对抗 lost-in-the-middle） | 入：长上下文｜出：精简后的证据 | arXiv 2611.30181 §6.2 Refinement | 标准仅在 7.3.2 c 提到级联排序 | 缺失 |
| 查询时结构化（推理时按问题选图/表/目录组织证据） | 入：候选文档｜出：按问题结构组织的证据 | arXiv 2611.30181 §6.2 Query-time structuring | 标准无 | 缺失 |
| 编排谱系：线性→分支→迭代→递归→智能体 | 入：问题｜出：执行路径 | arXiv 2611.30181 §7 | 标准无 | 仅线性 |
| Agentic RAG（自反思检索、检索轨迹控制、多智能体） | 入：问题 + 检索反馈｜出：自适应检索轨迹 | arXiv 2611.30181 §8 | 标准无 | 缺失 |
| Agentic 检索产品化：LLM 查询规划、并行子查询、带 grounding/citation/执行元数据的结构化响应 | 入：问题｜出：结构化响应 + 引用 + 执行元数据 | Azure Foundry IQ（REST API `2026-10-01` GA） | 标准无 | 部分（确定性复合题拆解 + 并行子查询按块合并，非 LLM 规划；无 grounding 执行元数据） |
| RRF 融合 + LLM 重排优于交叉编码器 | 入：多路排名｜出：融合重排分 | EACL 2026 Industry | 对应 7.3.2 a/b 的一种实现选型 | 缺失（现为加权求和） |
| 上下文感知嵌入 + 多样化切分策略 | 入：分块 + 上下文｜出：上下文感知的向量 | EACL 2026 Industry | 对应 6.3.1 / 6.2.1 的增强 | 缺失 |
| 评测口径：nDCG@10、Recall@k、faithfulness、citation P/R、abstention-aware、搜索次数与成本 | 入：评测集｜出：分层指标 | arXiv 2611.30181 §9 | 标准无评测章节 | 部分（有 40 条评测集、引用准确率、拒答率；无 nDCG/faithfulness） |
| 调优 BM25 仍是强基线，平均超越它的只有文档扩展、late interaction、交叉编码器重排 | —（证据性结论） | 检索器基准综述解读 | 佐证 7.2.1 a 与 6.4.1 的价值 | 现用 bigram 覆盖率替代 BM25，无 IDF |

### 7. 宜级/前沿的补齐条目（入 → 出 → 验收）

只列与「应」级主线重叠、或补齐成本低且能闭环的项；其余（多模态、知识图谱、实体消歧）在「纯文本 + 个人自用」定位下**在范围声明中明示不做**。

| 序 | 能力 | 条款/依据 | 补齐后的 入 → 出 | 验收（闭环判据） |
|---|---|---|---|---|
| 1 | 检索结果去重与质量分（已补齐，2026-12-29） | 7.2.2 d | 入：候选集｜出：去重后候选 + `quality_score` | 重复 chunk 不再占 topK；评测集官方门禁不降（MRR/按类召回与引用准确率均 1.0，自动门禁全过）——证据见 `output/eval_v2_batch10_rerank.json` 与 `tests/unit/batch10_index_enhancement.test.ts` |
| 2 | 生成结果置信度（已补齐，2026-12-29） | 7.4.2 b | 入：回答 + 引用｜出：置信度标（或"无依据"） | 低置信度有可见提示，不静默当正常答案——证据见 `output/eval_v2_batch10_rerank.json` 的 `answer_confidence` 与 `tests/unit/batch10_index_enhancement.test.ts` |
| 3 | 上下文改写（指代消解）（已补齐，2026-12-29） | 7.1.1 c | 入：问题 + 近轮对话｜出：独立可检索问题 | 多轮追问的 Recall@5 提升；改写失败回落原句——证据见 `output/eval_v2_multiturn.json` 与 `tests/unit/query_rewrite.test.ts` |
| 4 | 意图分类与拒识 | 7.1.2 b | 入：问题｜出：意图标签 → 路由 | 超范围问题被识别并给引导，不硬答 |
| 5 | 索引版本回溯（已移除，2026-12-29 曾补齐→2027-01-01 移除） | 6.5.4 b | 入：版本号｜出：可回滚索引（已移除） | 已移除：前端无入口且 FastGPT 无对应 `documents/[id]/index-versions` 系列路由；路由/服务/契约/导入写入与死代码清零，`index_versions` 表结构暂留（B24D/T82，ADR-0075） |
| 6 | 切分规则扩展（分隔符/语义边界）（已补齐，2026-12-29） | 6.3.1 d | 入：规则配置｜出：对应分块 | 规则生效且引用元数据不丢——证据见 `chunk_pipeline.ts` 与 `tests/unit/batch10_index_enhancement.test.ts` |

### 8. 与既有文档的关系

- 「应」级必备条款与硬缺口：`docs/reference/gb_z_rag_capabilities_2026.md`。
- 检索参数与融合实现：`docs/product/product.md`
- 回答三态与拒答：`docs/product/product.md` 第 1 节、`src/lib/chat/miss_gate.ts`。
- 评测脚本与指标：`scripts/run_ai_evaluation.ts`、`docs/product/product.md` 第 6 节（量化局限）。

### 9. 变更记录

| 日期 | 变更 | 依据 |
|---|---|---|
| 2026-12-27 | 首版：宜级条款基准 + 2026-12 前沿增量 + 项目对照（`8824840`） | 标准正文、arXiv 2611.30181、EACL 2026、Azure 文档 |
| 2026-12-27 | 复核修订：补齐每条的「入 → 出」、新增第 2/3 节逻辑约定与闭环挂点、新增第 7 节补齐条目；修正 3 处与代码不符的证据（切分重叠上限 0–400 非 0–200；三态定名 `rag`/`direct`/`no_hit`；排序权重为全局环境变量而非按知识库）；新增评测脚本指向 `scripts/run_ai_evaluation.ts` | 逐条代码复核（`ingestion/validation.ts`、`chat/miss_gate.ts`、`config/schema.ts`） |
| 2026-12-29 | 7.3.2 a 精准重排 → 达标、7.3.2 b → 部分、7.1.1 b → 达标、7.1.1 a → 部分；§6 精准重排与 §7 上下文改写标记已补齐（附评测证据文件） | `src/lib/retrieval/{rerank,query_rewrite,service}.ts`、迁移 0022、`output/eval_v2_{rerank,multiturn}.json` |
| 2026-12-29 | 7.1.1 c 上下文改写 → 达标（与应级 7.1.1 b/§7 上下文改写补齐同步） | `src/lib/retrieval/query_rewrite.ts`、§1 §7 上下文改写条 |
| 2026-12-29 | 6.2.1 c / 6.2.2 a / 6.3.2 a、7.1.2 a、7.1.3 → 达标；6.3.2 b → 部分；7.1.2 b 补超范围判定；§6 补齐条目 2/3/6 标记已补齐并附证据；前沿表「Agentic 检索」改部分 | `src/lib/ingestion/{document_parser,markdown_extraction,html_extraction,chunking}.ts`、`src/lib/retrieval/{query_plan,service}.ts`、`tests/fixtures/ai_eval_v2_query_plan.json`、`output/{eval_v2_batch9,eval_v2_decompose_off,eval_v2_decompose_on,table_layout_before,table_layout_after}.json` |
| 2026-12-29 | 6.3.1 a / 6.3.1 d / 6.4.1 a / 6.5.4 b / 7.2.2 d / 7.4.2 b → 达标；6.4.2 a/b → 部分；§6 知识增强条目 4 与 §7 宜级条目 1/2/5/6 标记已补齐（附评测与单测证据） | `src/lib/{ingestion/{import_processor,chunk_pipeline,index_versions},retrieval/{scoring,service},chat/confidence}.ts`、迁移 0023、`output/eval_v2_batch10*.json`、`tests/unit/batch10_index_enhancement.test.ts` |
| 2027-01-01 | 6.5.4 b 索引版本回溯标记已移除（前端无入口且 FastGPT 无对应；路由/服务/契约/导入写入清理，`index_versions` 表结构暂留） | B24D/T82、ADR-0075 |
