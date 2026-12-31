# 状态文档：差距登记与改造方案

<!-- source: docs/status/gaps_and_plans.md -->
## 1. 前后端差距登记（知识库与模型服务全盘扫描，原 status/gaps_and_plans.md）

> 范围：知识库模块的全部前端页面（导入、详情、条目列表、条目详情、重索引、知识库列表）与全部相关 API 路由。只登记经源码核对成立的项。
>
> 证据口径：每条给出「文件 + 符号/行号」。否定性结论（“后端没有”）已做四轮复查，方法与结果见第 6 节。本文件始终只有这一份，历次复查在原文上修订，不另存副本。上一轮从**格式白名单、URL 抓取参数、重复处理选项**三个角度新增 4 项（F26/F27/F28/R06），已修复，记录见第 10 节；本轮（第五轮）改查**任务生命周期、标签与日志、分页与重复判定**三类此前未碰过的面，新增 F29–F35、R07–R11，并排除 13 个候选误报（见 6.4）。
>
> 本轮只做登记与定性，不改代码、不改界面、不提交。

### 1. 判定口径

一个字段算「真实生效」需三问全过：

| 序号 | 问题 | 判据 |
| --- | --- | --- |
| Q1 | 请求里真的有这个字段吗 | 接口 zod schema 与 `ALLOWED_*` 白名单、前端实际提交体 |
| Q2 | 后端是否落库 | `documents.parse_config`、`chunks.metadata_json`、`knowledge_bases.*` 等列 |
| Q3 | 业务处理是否读它 | `import_processor` / `chunking` / `ModelGateway` / 检索链路是否真的读该值 |

| 类别 | 含义 |
| --- | --- |
| 仅前端 | Q1 即失败，值只活在组件 state |
| 装饰字段 | Q1、Q2 成立、Q3 失败（存了但没人读） |
| 半真实 | 有真实链路但语义不完整（如只作用于当前页） |
| 假展示 | 数据源是一个后端从不写入的键，界面恒显示兜底值 |
| 诚实占位 | 界面可见但明确标注「未开放 / 暂不可用」，且确实无后端 |

### 2. 扫描范围

前端 6 个页面组件共 7,030 行：`knowledge_bases_client.tsx`(1027)、`knowledge_base_detail_client.tsx`(2315)、`knowledge_base_import_client.tsx`(1265)、`knowledge_items_client.tsx`(1173)、`knowledge_item_detail_client.tsx`(625)、`knowledge_item_reindex_client.tsx`(546)；UI 逻辑 `src/lib/ui/{kb_detail,kb_import,knowledge_item_detail,knowledge_items}.ts`。

> **2026-12-27 范围变更**：`knowledge_items_client.tsx` / `knowledge_item_detail_client.tsx` / `knowledge_item_reindex_client.tsx` 与对应 `src/lib/ui/knowledge_items.ts`、`knowledge_item_detail.ts` 已随「资料管理整簇删除」移除（见 §11）。当前扫描范围为 3 个页面组件 + `kb_detail.ts` / `kb_import.ts` / `import_job.ts`。

后端：`src/lib/knowledge/{service,validation}.ts`、`src/lib/ingestion/*`（20 个文件）、`src/app/api/v1/{knowledge-bases,documents,chunks,import-jobs,collections,trash}` 全部路由。

前端共发出 **41 处 API 调用**：GET 18、POST 13、PATCH 7、DELETE 3，覆盖 **17 个端点**（初次统计写作「GET 19 / POST 15 / PATCH 6 / DELETE 2」与「13 组路由」，逐文件重算后更正）。

第五轮额外核对的面：`import-jobs/{id}/cancel`、`import-jobs/{id}/retry`（后端实现 vs 前端入口）、`retrieval-logs` 接口与 `retrievalLogs` 表、`chunks.tags` 在检索链路的引用情况、知识库列表与资料列表的 `has_more` 处理、`upload.ts` 的 `matchReasons` 与前端 `applyDuplicates` 判重口径、`ALLOWED_UPLOAD_FIELDS` 的 `collection_id`、`documents?tag=` 与前端 `ItemsFilters`。

第四轮额外核对的契约面：`src/lib/ui/kb_import.ts` 全部 21 个导出、`src/lib/ingestion/file_validation.ts` 的 `FORMAT_DEFINITIONS`(14) 与 `EXTENSION_ALIASES`(3)、`importUrlSchema`、`upload.ts` 四值 policy 分支、`documents.ts` 批量分支、`import_processor.ts` 图片分支、配置层配额常量。

### 3. 结论总表

| ID | 项 | 位置 | 判定 | 严重度 |
| --- | --- | --- | --- | --- |
| F01 | 处理方式（分块存储 / 问答对提取） | 导入页参数设置 | 仅前端 → **已实现**（批次 3） | 高 |
| F02 | 分块条件「原文长度大于 N」 | 导入页参数设置 | 仅前端 → **已实现**（批次 3） | 中 |
| F03 | 索引增强「将标题加入索引」 | 导入页参数设置 | 仅前端 → **已实现**（批次 3） | 高 |
| F04 | 索引增强「自动生成补充索引」 | 导入页参数设置 | 仅前端 → **已实现**（批次 3） | 高 |
| F05 | 分块参数 默认 / 自定义 切换 | 导入页参数设置 | 仅前端（控制流） → **已实现**（批次 3） | 低 |
| F06 | 知识库 `settings` | 创建/更新知识库 | 装饰字段（前端读 2 键、后端零读） → **已实现**（批次 3） | 中 |
| F07 | 知识库 `embedding_model_id` | 创建/更新知识库 | 装饰字段，但**参与展示** → **已实现**（批次 3） | 高 |
| F08 | 数据预览分块算法（20% 重叠） | 导入页数据预览 | 前端模拟 → **已定性：标注估算**（批次 2，P04） | 中 |
| F09 | 上传进度条（定时器递增） | 导入页确认上传 | 前端模拟 → **已修复**（批次 2，P04） | 中 |
| F10 | 上传结果不回显 stage/progress/indexed | 导入页确认上传 | 反馈缺失 → **已修复**（第 10 节） | 高 |
| F11 | 自定义文本 / URL 导入无分块参数 | 导入页另两页签 | 能力不对等 → **已修复**（§14） | 中 |
| F12 | 详情页「评测」tab | 详情页 | 诚实占位（可点，仅 toast） → **已闭环**（第 12 节，页签已删） | 低 |
| F13 | 搜索结果卡「编辑数据」 | 详情页搜索 | 诚实占位（仅 toast） → **已闭环**（批次 11，P14） | 中 |
| F14 | 分块页「插入」按钮 | 条目详情页 | 诚实占位（disabled） | 低 · **已作废**（页已删，见 §11） |
| F15 | 搜索配置「结果重排」页签 | 详情页搜索配置 | 诚实占位（disabled） → **已闭环**（批次 11，P13） | 低 |
| F16 | 搜索配置「问题优化」页签 | 详情页搜索配置 | 诚实占位（disabled） → **已闭环**（批次 11，P13） | 低 |
| F17 | 「保存配置」写 `settings.search` 但不影响后端默认 | 详情页搜索配置 | 半真实（仅 UI 记忆） → **已闭环**（批次 11，P13） | 中 |
| F18 | 元数据面板 7 个字段全仓不存在 | 条目详情页元数据 | 假展示 | 高 · **已作废**（页已删，见 §11） |
| F19 | 分块页「N 组数据，N 组索引」 | 条目详情页 | 假统计 | 中 · **已作废**（页已删，见 §11） |
| F20 | 资料列表固定取前 100 条、无翻页 | 详情页数据集 | 分页缺失 → **已闭环**（批次 11，P12） | 高 |
| F21 | 知识库 / 资料列表排序为前端本地排序 | 列表页 | 半真实（仅当前页） → **已闭环**（批次 11，P12） | 中 |
| F22 | 知识库 `avatar` 死字段 | 列表/详情/表单 | 死字段 → **已修复**（§14，列已删） | 低 |
| F23 | 分块页搜索为本地过滤 | 条目详情页 | 半真实（仅当前页） | 低 · **已作废**（页已删，见 §11） |
| F24 | 「分块上限」恒显示 8000、无设置入口 | 详情页库信息 | 假展示 → **已实现**（批次 3） | 中 |
| F25 | 「索引模型」控件看似可选、实为跳转 | 详情页库信息 | 假控件 → **已实现**（批次 3） | 高 |
| F26 | URL 导入「内容选择器」从不提交 | 导入页网址页签 | 仅前端 → **已修复**（第 10 节） | 高 |
| F27 | 重复文件三选只剩两值（`skip` 丢失） | 导入页数据预览 | 仅前端 → **已修复**（第 10 节） | 中 |
| F28 | 格式白名单：前端声明 29 种、后端实认 18 种 | 导入页选择文件 | 契约不一致 → **已修复**（第 10 节） | 高 |
| F29 | 「测试历史」只存内存、刷新即清空 | 详情页搜索 | 假持久化（后端有检索日志与接口） → **已闭环**（批次 11，P15） | 高 |
| F30 | 分块标签可编辑、检索零读取 | 条目详情页 | 装饰字段 | 中 · **已作废**（页已删，见 §11） |
| F31 | 「文本理解模型」控件只跳转 | 详情页库信息 | 假控件（与 F25 同构） → **已实现**（批次 3） | 中 |
| F32 | 知识库列表固定 100 条、无翻页 | 知识库列表 | 分页缺失（当前配额 50，尚未可触发） → **已闭环**（批次 11，P12） | 低 |
| F33 | 分块重建失败无原因、无重试入口 | 条目详情页 | 反馈缺失 | 中 · **已作废**（页已删，见 §11） |
| F34 | 重复判定口径不一致：前端只看文件名、后端看名称+内容哈希 | 导入页数据预览 | 契约不一致 → **未闭环**（2026-12-30 复核：导入页 `detectImportDuplicates` 仍只传文件名，后端 `matchReasons` 仍按名称+内容哈希） | 高 |
| F35 | 文件图标仍把 `bmp` 判为图片 | `kb_detail.ts` | 残留分支（与 F28 冲突） → **未闭环**（2026-12-30 复核：`src/lib/ui/kb_detail.ts:543` 仍把 `bmp` 判为图片） | 低 |
| F36 | 资料管理「更多」浮层：原型无「批量选择」入口，实现有（原型资料页无批量模式） | 资料管理页 ⋯ 浮层 | 原型缺能力（实现为基准，未改实现、未在原型造死按钮） | 低 · **已作废**（页已删，见 §11） |
| R01 | `chunk_overlap` 后端可配、前端写死 64 | 导入页 | 反向缺口 → **已实现**（批次 3） | 中 |
| R02 | `duplicate_policy` 四值、`skip` 永不产生（成因见 F27） | 导入页 | 反向缺口 → **已闭环**（第 10 节） | 低 |
| R03 | 文件夹重命名 / 删除 | 后台 `PATCH`+`DELETE /collections/{id}` 完整，前端只有新建 | 反向缺口 → **已闭环**（工作台知识库详情页已有文件夹重命名 / 删除：`knowledge_base_detail_client.tsx` 的 `folder_delete` 与重命名 toast） | 中 |
| R04 | 单文档移动到文件夹（`PATCH documents.collection_id` 支持，前端只用批量移动） | 详情页/条目页 | 反向缺口 → **已闭环**（第 12 节） | 低 |
| R05 | `embedding_model_id` 无任何设置入口 | 知识库表单 | 反向缺口 → **已闭环**（第 13 节：创建弹窗「索引模型」写入 `embedding_model_id`，详情页可改） | 中 |
| R06 | `import_jobs.stage/progress` 全站零展示 | 导入页/详情页/条目页 | 反向缺口 → **已修复**（第 10 节） | 中 |

> 状态同步（2026-12-30）：判定列已按 §10–§17、源码复核与任务队列执行记录回填；仅 `F34`、`F35` 仍未闭环。

### 4. 分组明细

#### 4.1 导入页（`knowledge_base_import_client.tsx`）

**F01–F05 参数设置页**

- 四步条：`STEP_LABELS = ['选择文件', '参数设置', '数据预览', '确认上传']`（L59）。
- 真实提交只有三键（L388–395）：`files`、`chunk_size = params.chunkSize`、`chunk_overlap` **硬编码 `'64'`**、`duplicate_policy`（由 `overwrite` + 同名检测推导）。
- 后端白名单 `ALLOWED_UPLOAD_FIELDS` 只含 `files / collection_id / chunk_size / chunk_overlap / duplicate_policy`，多传即 400。
- `DEFAULT_PARAMS`（L50）：`trainingType='chunk'`、`chunkSettingMode='auto'`、`chunkSize=1000`、`conditionLength=1000`、`includeTitle=false`、`autoIndexes=false`。
- 入 → 出：改动 F01–F04 后界面选中态变化，入库结果零变化；「问答对提取」与「分块存储」结果完全相同。
- 判定：F01–F04 仅前端；F05 只控制输入框是否可编辑，不构成参数。

**F06 `settings`（本轮修正）**

- 写入：`knowledge/service.ts` L364/L436 → `knowledge_bases.settings_json`。
- 读取：**只有前端两处**——`kb_detail.ts:142` 读 `settings.search` 作为搜索面板初值；`kb_detail.ts:402` 读 `settings.chunk_limit`（默认 8000）用于详情页展示。
- 后端业务链路（入库、检索、生成）零读取；备份只做搬运（`backup/processor.ts:211/486`）。
- 修正初次表述：「业务链路不读」不够准确，实际是**前端读 2 个键、后端零读**。`chunk_limit` 全仓无写入点 → 恒 8000（见 F24）。

**F07 `embedding_model_id`（本轮修正）**

- 实际向量化：`ModelGateway.embedTexts(userId, …)` → `resolveBoundModel(userId, 'embedding')`（`gateway.ts:109`），检索侧 `retrieval/service.ts:302–303` 同样只传 `userId`。→ 库级模型**不参与入库与检索**。
- 但它**参与展示**：`resolveModelNames(kb, models, bindings)`（`kb_detail.ts:384–397`）优先取 `kb.embedding_model_id` 对应的模型名，无则回落用户绑定；详情页「索引模型」直接显示该值（L1665）。
- 后果：若某库 `embedding_model_id` 与用户绑定不同，界面会显示 A、实际用 B → 比“纯装饰字段”更严重，属**误导性展示**。
- 该列唯一的后端业务用途是 `model/service.ts`（L203/667/728）的「被引用模型不许删」校验。

**F08 数据预览**：`buildPreviewChunks(item.text, params.chunkSize)`（L262 → `kb_import.ts:135`）按空行切块，超长块 `step = chunkSize − round(chunkSize × 0.2)`（`kb_import.ts:151`，即 20% 重叠），最多展示 10 块；后端真实重叠 64、切分依据解析器 block（md 按标题、表格按行）→ 预览块数 ≠ `chunk_count`。

**F09 上传进度（原状，已在第 10.4 节删除）**：`setInterval` 每 160ms 对 `progress + 21`、封顶 92（L245–256），与 `import_jobs.progress` 无关。现改为读真实 `stage/progress`。

**F10 上传完成判定（原状，已在第 10.4 节修复）**：原逻辑是成功后即 `patchSource(status:'finish')`、toast「导入成功，请等待训练」、480ms 跳详情页，返回的任务对象被丢弃。现改为按 `import_jobs.stage/progress` 展示、`documents.status=indexed` 才判完成。

**F11 三来源差异**：`custom-text` 体仅 `{name, text}`（`customTextSchema` strict，`validation.ts:582`）；`import-url` 体仅 `{urls}`；两者用 env 默认分块参数，无法按次覆盖。

**F26 URL 导入「内容选择器」（第四轮发现，已修复，见 10.3）**

- 前端：`const [selector, setSelector] = useState('')`（L132），输入框 `fgi-selector-input`（L731–735）+ 可展开说明 `fgi-selector-hint`（L736–737），placeholder 为 `body .content #document`。
- 出：`selector` 变量全文件只出现 7 次，**全部是 state / value / 提示渲染，无一处进入提交体**；网址页签提交体只有 `{ urls }`（L413 附近）。
- 入（后端）：`importUrlSchema` 只含 `urls`，`parseImportUrlInput`（`validation.ts:604`）只做 URL 归一化去重；抓取链路 `url_fetcher.ts` / `html_extraction.ts` / `url_import.ts` grep `selector|css` **零命中** → 后端没有「按 CSS 选择器抽取正文」的概念。
- 后果：用户按提示填了选择器，抓取结果仍由解析器默认规则决定，参数完全无效；而条目详情元数据面板还会展示 `web_selector`（F18 之一），形成「有输入、有回显、实际不动」的闭环假象。

**F27 重复文件三选只剩两值（第四轮发现，R02 的成因；已修复，见 10.2）**

- UI 提供三选：`(['skip','overwrite','keep'] as const)`（L1227）。
- `applyDuplicates`（L354–365）只把选 `overwrite` 的文件标记 `overwrite: true`，`skip` 与 `keep` 都落为 `overwrite: false`。
- 提交（L392–398）：`item.overwrite ? 'overwrite' : 同名已存在 ? 'keep' : 'reject'` → **`skip` 永不可能发出**。
- 后端四值行为确实不同：`'reject'` 抛错（`upload.ts:355`）、`'keep'` 另存新名（L519）、`'skip'` 直接跳过（L529）。
- `duplicatePolicyForAction`（`kb_import.ts:183`）本来能把三选映射成四值，但**全仓零调用** → 死代码。
- 后果：选「跳过」与选「保留两者」结果相同（都会多存一份），是用户可感知的行为偏差。

**F28 格式白名单不一致（第四轮发现，最直接的真实失败；已修复，见 10.1）**

- 前端 `IMPORT_FORMATS` 29 项（`kb_import.ts:15–43`），`isSupportedImportName` 与 `validateImportFile`（L92）都以它为白名单 → 选文件阶段全部放行。
- 后端 `SUPPORTED_DOCUMENT_FORMATS` = `FORMAT_DEFINITIONS` 的 14 个键：`csv docx gif html jpg json md pdf png pptx txt webp xlsx`；另 `EXTENSION_ALIASES` 3 条（`markdown→md`、`htm→html`、`jpeg→jpg`）→ 实际可接受 **18 项**。
- 差集 **12 项**：`tsv`、`xml`、`yaml`、`yml`、`log`、`js`、`ts`、`py`、`css`、`sql`、`ipynb`、`bmp`。
- 链路：这 12 类文件能过「选择文件→参数设置→数据预览（`readText` 对非文本返回空串，预览为空）」，点「确认上传」后后端 `file_validation.ts` 抛 `DOCUMENT_TYPE_UNSUPPORTED`（415「文件类型不受支持」）。
- 严重度高于 F01–F04：前者只让参数无效，这一条让**真实上传整批失败**，且失败发生在最后一步。

#### 4.2 详情页（`knowledge_base_detail_client.tsx`）

**F12 评测 tab**：`setTab('eval')` + `showToast('评测功能将在后续版本开放')`（L949–956）；无 `eval` 路由（全仓 `find api -iname '*eval*'` 仅命中 `retrieval-logs`，属日志）。tab 带 `aria-disabled` 但仍可点击。

**F13 编辑数据**：搜索结果卡按钮 `showToast('资料详情与分块编辑将在后续版本开放')`（L1571），无跳转。

**F15 / F16 重排与问题优化**：页签 `['rerank','结果重排']`、`['optimize','问题优化']`（L2201–2203）；面板为 `<input type="checkbox" disabled>` + 「当前版本未配置 Rerank 能力 / 未开放」（L2300–2311）；结果「测试参数」表两列硬编码「关闭」（L1533–1545）。后端 `RAG_RERANK_ENABLED` 现已可开（默认 false，2026-12-29 起生效）、多轮改写默认开启，但本页签仍为禁用占位、未接入配置项 → 诚实占位定性待 P05 残余（批次 3）随「实现 or 下线」拍板。

**F17 保存配置**：`saveSearchConfig`（L757–780）PATCH `{settings: {...kb.settings, search}}`；读回 `effectiveSearchConfig`（`kb_detail.ts:139`）。检索接口每次要求显式传 `top_k/threshold/search_mode`（`buildSearchRequestBody`，`kb_detail.ts:199`），聊天问答用 env 默认 → 保存值只作面板初值。

**F20 资料列表分页**：固定 `{page:1, page_size:100}`（L371/L403）；后端两处均返回 `has_more`（`documents.ts:225`、`knowledge/service.ts:288`），前端不读、无翻页控件、无滚动加载（复查 grep `IntersectionObserver|loadMore|onScroll|setPage` 零命中）→ 第 101 份起不可见。

**F21 排序**：`sortDocuments(...)`（L528）本地排序；两个 list 接口均无 `sort` 参数 → 仅当页内有效。

**F24 分块上限**：库信息区展示 `chunkLimitFromSettings(kb.settings)`（L1652 → `kb_detail.ts:399–404`），默认 8000；全仓无 `chunk_limit` 写入点 → 恒显示 8000，且无任何设置入口。

**F25 索引模型控件**：库信息区「索引模型」是 `button.fg-model-select` 带下拉箭头（L1656–1675），`onClick` 仅 `router.push('/ai-services')`；显示的模型名来自 `resolveModelNames`（优先 `kb.embedding_model_id`）。→ 看似库级模型选择器，实际是跳转，且在此处无法修改 `embedding_model_id`。

**R06 `stage`/`progress` 零展示（第四轮发现，已修复，见 10.4）**

- 后端有：`import_jobs.stage`、`import_jobs.progress` 两列，`GET /api/v1/import-jobs/{id}` 返回完整 job。
- 前端三处都不展示：① 导入页丢弃返回的 `ImportJobDto[]`（F10）；② 条目详情页虽真轮询该接口（L128–168），但只读 `status` 判断 `['queued','running','pending']` 决定是否继续轮询，`stage`/`progress` 从不渲染；③ 详情页「处理状态」弹窗（L1845–1905）只有失败原因列表与空态「所有资料均已成功处理」，无任何进度或阶段。
- 后果：`stage`（如 parsing/embedding）与 `progress`（百分比）这两个最有价值的过程信号，前端一处都没用上；用户在等待期间看不到「卡在哪一步」。

#### 4.3 条目详情页（`knowledge_item_detail_client.tsx`，已删除）

> 该页与重索引页已于 2026-12-27 整簇删除（见 §11），本节保留为历史证据，条目 F14/F18/F19/F23/F30/F33 同步作废。

**F14 插入分块**：`<button disabled title="插入分块暂未开放">`（L388–400）；`/api/v1/chunks` 只有 `[id]` 子路由，无 POST 创建分块 → 诚实占位。

**F18 元数据面板（本轮再复查，结论加强）**

- `buildDocumentMetaFields(doc)` 注释写「only from real document fields」，实际读 `doc.parse_config`（`knowledge_item_detail.ts:208–258`）。
- 展示字段 7 个：`pdf_enhance`、`processing_mode`、`include_title`、`index_images`、`auto_indexes`、`index_size`、`web_selector`。
- 复查（第三次）：全仓 grep 这 5 个下划线键名，**除该展示函数外零命中**；`parse_config` 的写入点共 5 处（`upload.ts:127/471`、`custom_text.ts:231`、`import_processor.ts:1016`、`reindex.ts:87/349/377`），全部只写 `chunk_size` 与 `chunk_overlap`。
- 出：7 行中 6 行恒为兜底值——「处理模式」永远「分块存储」（恰与真实行为一致）、「索引大小」永远 512、`include_title`/`index_images`/`auto_indexes` 永远「No」、`pdf_enhance` 恒等于「是不是 PDF」。**`web_selector` 已随 10.3 修复变真**（URL 导入填写选择器时写入，其余来源不显示该行），故 F18 的假字段数由 7 降为 6。

**F19 分块统计**：`{chunks.length} 组数据, {chunks.length} 组索引`（L412）——索引数复用分块数，未按 `index_status`/`enabled` 统计。

**F23 分块搜索**：`keyword = query.trim().toLowerCase()` 本地过滤（L185–188），`CHUNK_PAGE_SIZE = 100`（L40）→ 只在已加载的当页内搜索。

**真实项（反证）**：分块编辑 PATCH `/api/v1/chunks/{id}` 带 `{text, enabled, tags}`（L280），后端 `updateChunkSchema` 三项皆支持；「导出分块」「下载文件」为前端 Blob 直出；「调整训练参数」跳重索引页。

#### 4.4 重索引页（`knowledge_item_reindex_client.tsx`，已删除）

> 页面已删；后端重建索引服务保留（被备份导入自动重建使用），见 §11。

`POST /api/v1/documents/{id}/reindex` 带 `{chunk_size, chunk_overlap}`（L156），后端 `reindex.ts` 真接收并重建 → 真实，未发现假字段。

#### 4.5 知识库列表页（`knowledge_bases_client.tsx`）

**F22 avatar**：创建/编辑只提交 `{name, description}`（L282/L300）；列表卡片（L645–650）与详情页库信息（L1628）都渲染固定 `Icon name="book-open"`，从不读 `kb.avatar`；该列只在备份里被搬运 → 死字段。

**F21 排序**：`sortKnowledgeBases(items, sortKey)`（L233）本地排序，后端 list 无 sort 参数。

#### 4.6 第五轮新发现（跨页面：任务生命周期 / 标签 / 日志 / 分页）

**F29 测试历史只存内存（高）**

- 前端：`const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([])`（详情页 L344）；`pushSearchHistory` 只做内存 `slice(0, 8)`（`kb_detail.ts:376`）。全文件无 `localStorage` / `sessionStorage` 写读（grep 零命中）。
- 后端：每次检索都在 `retrievalLogs` 插一行（`retrieval/service.ts` 内 `insert(retrievalLogs).values({...})`，写入 query、mode、top_k、threshold、hit_count、min/max_score、latency、sources）；`GET /api/v1/retrieval-logs`（`retrieval-logs/route.ts`）调用 `listRetrievalLogs`（`retrieval/logs.ts:56`）做真分页查询。
- 后果：界面标「测试历史」，但记录只活在当前标签页内存里，刷新、切库、离开页面即全部消失；而后端已经把这些记录完整落库且提供了查询接口（前端零调用）。
- 入 → 出：检索一次 → 界面出现一条历史 → 刷新 → 归零；后端同一次检索 → 库里多一行 → 没有任何界面能看到。

**F30 分块标签只存不用（中）**

- 前端：分块编辑提交体 `{ text, enabled, tags }`（条目详情页 L282），卡片上渲染标签。
- 后端：`chunks.tags` 列真实存在（`db/schema/knowledge.ts:177`），`updateChunk` 落库（`ingestion/chunks.ts:217`）。
- 但检索侧 `retrieval/service.ts` 全文件对 `tags` **零引用**（grep `tags` 无命中），`retrievalScopeCondition` 只按用户、知识库、`indexed`、`enabled` 过滤。
- 后果：用户给分块打标签，预期是「能按标签限定召回范围」，实际标签只影响显示，对检索结果零影响。

**F31 「文本理解模型」控件只跳转（中）**

- 详情页库信息区第二个模型按钮（L1677–1697）：`button.fg-model-select` + 下拉箭头，`onClick` 只 `router.push('/ai-services')`。
- 显示值来自 `resolveModelNames`（`kb_detail.ts:385–401`）：`text` 一律取**用户全局 chat 绑定**，知识库表根本没有文本模型列（`db/schema/knowledge.ts` 只有 `embedding_model_id`）。
- 与 F25 同构：外观是库级选择器，实际是跳转按钮，且此处无法改变任何库级配置。

**F32 知识库列表无翻页（低，当前配额下不可触发）**

- 前端固定 `{ page: 1, page_size: 100 }`（列表页 L117 附近），`parseKnowledgeBasePage` 解析了 `has_more`（`kb_list.ts:179`），但页面里 `has_more` / 翻页控件 / 滚动加载 grep 零命中。
- 后端 `page_size` 上限 100（`knowledge/validation.ts:215`），并返回 `has_more`。
- 诚实标注：个人版配额 `QUOTA_MAX_KBS=50`，实际最多 50 个库，**当前不会触发**；一旦配额上调或多用户复用同一实例，第 101 个库就永久不可见。属防御性缺口。

**F33 分块重建失败无原因、无重试入口（中）**

- 编辑分块文本 → 后端把 `index_status` 置 `stale`、清空 `embedding`、入队 `reindex` 重建 job（`chunks.ts:199–240`，含 `enqueueQueuedImportJobs`）。
- 前端只 toast「已保存，正在重建索引」（L293–295），随后靠 2s 轮询 `loadAll`（L145–177）等状态变化。
- 一旦重建失败，`index_status=failed` → `chunksActive=false` 停止轮询，界面只剩一个「索引失败」小标签（`knowledge_item_detail.ts:186`），**没有失败原因、没有重试按钮**；而重试接口后端是有的（见 R08）。
- 对比：导入页的 job 失败会展示 `error_message`，这里却什么都没有。

**F34 重复判定口径不一致（高）**

- 前端：`applyDuplicates` 只按**文件名**判同名（导入页 L354 附近 `hasSameName`），只有同名才弹三选。
- 后端：`matchReasons(row, file)` 返回 `'name' | 'content'` 两类（`upload.ts:152`），`reject` 分支按名称**或内容哈希**收集 duplicates 后抛 409（`upload.ts:355–397`）。
- 后果：同一份文件换个名字再传，前端判定「无重复」、不弹选项、默认走 `reject`，上传后直接 409 报「文件已存在」；用户在前端看不到任何重复提示，也无法预先选择「保留两者 / 跳过」。F27 修好了三选语义，但触发三选的条件本身与后端不同构。

**F35 图标分支残留 `bmp`（低）**

- `fileIconKind` 的正则仍含 `bmp`（`kb_detail.ts:288`：`/^png$|^jpe?g$|^webp$|^gif$|^bmp$/`），而 F28 已把 `bmp` 移出导入白名单 → 该分支不可达，属上一轮修复的配套清理遗漏。

---

### 5. 反向缺口（后端支持、前端未暴露）

| ID | 能力 | 后端证据 | 前端现状 |
| --- | --- | --- | --- |
| R01 | `chunk_overlap` 按次可配（0–400 且 < chunk_size） | `parseUploadForm` + `resolveChunkConfig` | 硬编码 `'64'`，无输入项 |
| R02 | `duplicate_policy` 四值 | `upload.ts` 分支 | 只推导 `overwrite/keep/reject` |
| R03 | 文件夹重命名 / 删除 | `collections/[id]/route.ts` 的 `PATCH`(L21) 与 `DELETE`(L48) | 只有「新建文件夹」 |
| R04 | 单文档移动到文件夹 | `updateDocumentSchema.collection_id` | 详情页 `collection_id` 只作查询过滤（L375），修改只有批量 move（L693） |
| R05 | 库级 `embedding_model_id` 设置 | `assertEmbeddingModelAssignable` | 表单无入口；详情页「索引模型」只跳转（F25） |
| R06 | 任务阶段与进度 | `import_jobs.stage`/`progress` + `GET /import-jobs/{id}` | 三处前端均不渲染，只用 `status` |
| R07 | 取消导入任务 | `POST /import-jobs/{id}/cancel` + `cancelImportJob` 完整事务实现 | 前端零调用，处理中无法取消 |
| R08 | 重试失败/已取消任务 | `POST /import-jobs/{id}/retry` + `retryImportJob`（校验状态、软删未索引文档） | 前端零调用，只能整篇重索引 |
| R09 | 检索日志查询 | `GET /api/v1/retrieval-logs` + `listRetrievalLogs`（真分页） | 前端零调用，日志只能进库看 |
| R10 | 导入时指定落哪个文件夹 | `ALLOWED_UPLOAD_FIELDS` 含 `collection_id` | 导入页无该字段，导完必须手动移动 |
| R11 | 全局资料列表按标签筛选 | `documents?tag=` 完整解析与校验 | `ItemsFilters` 无 `tag`，详情页有、列表页无 |

### 6. 复查记录

#### 6.1 第二轮

| 复查项 | 方法 | 结果 |
| --- | --- | --- |
| F01–F04 有无后端 | 全仓 grep 四组键名（排除导入页） | 仅 `knowledge_item_detail.ts` 展示层命中 → 后端确无，并发现 F18 |
| F06 是否被读 | grep `settings.search` | 仅前端读回 → 当时判「后端不读」 |
| F07 是否参与选模型 | grep `embeddingModelId` + `embedTexts` 签名 | 仅 service 读写 + 删除校验 |
| F20 分页 | 后端 `has_more` 两处 vs 前端 | 前端不用 |
| F21 排序 | grep `sort` in 两个 list query | 无参数 → 本地排序 |
| 调用是否存在路由 | 41 处逐条比对 `route.ts` | 全部存在，无 404 级调用 |
| 删除单文档载荷 | 复核 `knowledge_items_client.tsx:335–341` | 实为 `DELETE` 无 body，撤回误报 |

#### 6.2 第三轮（本轮，重点复查否定性结论）

| 复查项 | 方法 | 结果 |
| --- | --- | --- |
| F18 是否在别处被写入 | 不限目录 grep `parseConfigJson\|parse_config:` + 5 个键名全仓 | 写入点仅 5 处、键仅 2 个；5 个键除展示函数外零命中 → **结论加强** |
| F06 是否真的零读 | 全仓 grep `settings.<key>` | **推翻初次表述**：前端读 `settings.search`（面板初值）与 `settings.chunk_limit`（展示）；后端零读。新增 F24 |
| F07 是否只是装饰 | 读 `resolveModelNames` 实现 | **修正初次表述**：该字段参与「索引模型」展示，但真实向量化用用户绑定 → 误导性展示 |
| 库信息区其余控件 | 逐项读 L1624–1680 | **新增 F25**：「索引模型」是跳转按钮，非选择器 |
| R03 方法是否真存在 | 读 `collections/[id]/route.ts` 导出 | `PATCH` + `DELETE` 均在，R03 升级为“接口完整、前端缺入口” |
| R04 是否另有入口 | grep `移动到\|collection_id` in 详情页 | 仅查询过滤与批量 move → 无单文档移动 |
| 检索侧是否用 kb 模型 | grep `embedTexts` in `retrieval/` | 只传 `userId` → F06/F07 结论成立 |
| F12 是否有隐藏评测实现 | `find api -iname '*eval*'` | 仅 `retrieval-logs` → 无评测接口 |
| F20 是否有滚动加载 | grep `IntersectionObserver\|loadMore\|onScroll\|setPage` | 零命中 → 无隐式分页 |
| 调用计数 | 逐文件重算 41 处 | **纠正初次数字**：GET 18 / POST 13 / PATCH 7 / DELETE 3（初次写的 19/15/6/2 有误），端点 17 个 |

#### 6.3 第四轮（换角度：不再重复已登记项，专查此前没碰过的三条契约面）

| 复查项 | 方法 | 结果 |
| --- | --- | --- |
| 导入页 21 个导出的每个参数是否都有后端 | 读 `kb_import.ts` 全部导出 + 逐项对照提交体 | **新增 F27**：三选映射函数 `duplicatePolicyForAction` 零调用；**新增 F26**（顺 URL 页签查到 `selector` 从不提交） |
| URL 抓取能否按选择器抽取 | grep `selector\|css` 于 `url_fetcher`/`html_extraction`/`url_import` | 零命中 → 后端无此能力，F26 成立 |
| 前端声明的格式 vs 后端白名单 | 取 `IMPORT_FORMATS`(29) 与 `FORMAT_DEFINITIONS`(14)+`EXTENSION_ALIASES`(3) 做差集 | **新增 F28**：差 12 项，且前端 `validateImportFile` 用同一份清单放行 → 最后一步 415 |
| 后端有、前端是否用了 stage/progress | 读三处前端对 `import_jobs` 的使用 | **新增 R06**：只用 `status`，`stage`/`progress` 零渲染 |
| 条目列表四个统计数字是否假统计 | 追 `parseItemsPage` → `documents.ts:313–317` | **排除**：`summary` 由后端并行 COUNT 返回，真实 |
| 前端硬编码配额是否与后端不一致 | 对比 `IMPORT_MAX_FILE_BYTES/MAX_FILES/MAX_URLS` 与 env `QUOTA_*` | **排除**：20 MB / 5 个 / 10 条完全一致 |
| 图片是否是「假支持」 | 读 `import_processor.ts:891–910` + 导入页预览分支 | **排除**：后端明确「仅归档不解析」，前端预览也如实写「图片仅存储，不参与检索」 |
| 重索引页参数块是否假控件 | 读 L240–330 | **排除**：`aria-disabled="true"` + 「暂未开放」「当前后端按分块大小对全部文本分块」，属诚实禁用 |
| 批量标签是否只有 UI | 读提交体 L721–745 + 后端 `documents.ts:525` 及 else 分支 | **排除**：`add_tags` 显式分支、`remove_tags` 走 else 剔除，均真实 |
| 文件夹是否只支持一层 | grep `parent_id\|childFolders` in 详情页 | **排除**：`filters.folderId` 逐层进入，`parent_id` 真实使用 |

#### 6.4 第五轮（换角度：任务生命周期 / 标签与日志 / 分页 / 重复判定）

| 复查项 | 方法 | 结果 |
| --- | --- | --- |
| 导入任务的取消与重试有没有实现 | 读 `cancelImportJob`/`retryImportJob` 全实现 | **新增 R07、R08**：两接口事务级完整，前端 grep 零调用 |
| 检索结果有没有日志落库 | 读 `retrieval/service.ts` 末尾 insert + `retrieval/logs.ts` | **新增 F29/R09**：日志真落库、接口真分页，前端却用内存数组当「历史」 |
| 分块标签是否影响召回 | grep `tags` 于 `retrieval/service.ts` 与 `retrievalScopeCondition` | **新增 F30**：零引用，只存不用 |
| 库信息第二个模型按钮 | 读 L1677–1697 + 查 kb 表列 | **新增 F31**：只跳转；表里连文本模型列都没有 |
| 知识库列表分页 | 前端 grep `has_more` + 后端 page_size 上限 | **新增 F32**，并核实配额 50 → 标注「当前不可触发」，不夸大 |
| 分块文本编辑后的重建闭环 | 读 `chunks.ts` 事务 + 前端轮询与失败分支 | 重建真实入队（排除「假 toast」）；**失败无原因无重试 → 新增 F33** |
| 前端重复检测依据 vs 后端 | 读 `applyDuplicates` 与 `matchReasons` | **新增 F34**：前端只按名、后端按名+内容哈希 |
| 导入能否指定文件夹 | 前端 grep `collection_id` 于导入页 + 后端白名单 | **新增 R10**：后端收、前端零提交 |
| 全局资料列表能否按标签筛 | 后端 `parseDocumentListQuery` 的 `tag` 解析 vs `ItemsFilters` | **新增 R11**：后端完整、前端字段都没有 |
| 分块列表是否也缺分页 | 读 `fetchAllChunks` | **排除**：真循环翻页，最多 50 页×100 |
| 库卡片统计是否假数字 | 读 `kbSelection` 的 `documentCount`/`chunkCount` SQL | **排除**：两条真 COUNT 子查询（分块还带 `enabled`） |
| 检索得分是否伪造 | 读 `citations` 构造 | **排除**：`similarity` 来自真实融合分 |
| 资料启用/禁用开关是否假 | grep `is_disabled` + 后端 `updateDocumentSchema` | **排除**：PATCH 真实落库 |
| 详情页标签筛选是否假 | 读 `FiltersState.tag` 到查询体 | **排除**：真传 `tag` 给后端 |
| 回收站能否恢复/彻底删 | 读 `settings/data` 页调用 | **排除**：trash / restore / purge / empty 四接口全用 |
| 批量四动作是否只有 UI | 对比 `BatchAction` 枚举与三处提交体 | **排除**：delete/move/add_tags/remove_tags 全实现 |
| 检索三模式是否只有一个真做 | 读 `searchKnowledgeChunks` 分支 | **排除**：keyword/vector/hybrid 三路各有 SQL，hybrid 还带降级 |
| `top_k`/`threshold` 取值是否前后端冲突 | 对比 `validateSearchConfig` 与 `Math.min(20,…)` | **排除**：1–20、0–1 一致 |

### 7. 处置建议（等你拍板，不动手）

| 优先级 | 项 | 建议 |
| --- | --- | --- |
| P0 | F10 | 接 `import_jobs` 真实 `stage/progress`，`indexed` 才算完成 |
| P0 | F18 | 下线 7 个不存在的元数据字段，或只保留 `chunk_size`；同时修正函数注释 |
| P0 | F01、F03、F04 | 逐项定性：实现（落 `parse_config` 并参与处理）或下线 |
| P0 | F25 | 「索引模型」改为真选择器（写 `embedding_model_id` 且检索链路读取），或明确只读展示 |
| P0 | F28 | 对齐格式白名单：前端收窄到后端 18 项，或后端补解析支持；**上线前必须二选一**，否则用户选到 12 类文件必失败 |
| P1 | F26 | 接 `selector` 到 `import-url` 并让解析器按选择器抽正文，或删除该输入与 `web_selector` 展示 |
| P1 | F27 | 恢复三选语义（直接调 `duplicatePolicyForAction`），让「跳过」真的发 `skip` |
| P1 | R06 | 「处理状态」弹窗接 `stage`/`progress`，导入完成以 `indexed` 为准 |
| P1 | F07、F17 | 二选一：做成真库级配置（检索链路读取）／标注「仅本页显示」 |
| P1 | F20 | 接 `has_more` 翻页 |
| P1 | F24、F22、F06 | 三选一：接入真实值 / 明确标注 / 下线 |
| P2 | F02、F05、F08、F09、F12–F16、F19、F21、F23 | 标注「估算 / 未开放 / 仅当前页」；F21 建议改服务端排序 |
| P0 | F34 | 把前端重复检测扩到「名称 + 内容哈希」，与后端 `matchReasons` 同构，否则三选语义修好了也触发不了 |
| P0 | F29 | 「测试历史」改为读 `GET /api/v1/retrieval-logs`（或本地持久化并把文案改成「本次会话」） |
| P1 | F30 | 分块标签接入检索过滤，或明确标注「标签仅用于整理」 |
| P1 | F31 | 与 F25 一并处理：做成真库级配置，或两个按钮都改成明确的「去模型服务配置」 |
| P1 | F33 | 重建失败展示 `error_message` 并调 `retry`（依赖 R08 入口） |
| P1 | R07、R08 | 导入页/条目页补「取消任务」「重试任务」按钮 |
| P1 | R09 | 检索日志给管理入口，或与 F29 一起解决 |
| P1 | R10 | 导入页补文件夹选择并提交 `collection_id` |
| P2 | R11 | 全局资料列表补标签筛选（后端已就绪） |
| P2 | F32、F35 | 防御性补齐 / 删残留正则 |
| P2 | R01–R05 | 补入口或写明不支持 |

### 8. 与 T39 / GB-Z 253—2026 的关系

- 评测只用三个真实生效参数：`chunk_size=1000`、`chunk_overlap=64`、`duplicate_policy=reject`，不受 F01–F28 影响。
- F01、F03、F04、F18 属「能力声明与实际不符」，对应 GB/Z 253—2026 的 6.3.1（切分规则应可配置）与 6.4（知识增强）；F07/F25 涉及 6.5（索引与向量模型一致性），应在 T44/T45 之前先定性。
- F28（格式白名单）属「可用性缺陷」而非能力声明问题，但它会让 T39 的正式上传链路在选到上述 12 类文件时必然失败 —— 因此 T39 的语料文件必须限定在 `pdf/docx/pptx/xlsx/txt/md/csv/json/html/png/jpg/webp/gif` 之内。

### 9. 复查与变更记录

按时间倒序，全部改动都写在本文这一份文件里，不产生副本、不编号版本。

- **2026-12-27（原型死代码清理，按实现为基准）**：把原型里「实现没有、也无后端」的东西一次删净，并核对「更多」浮层。① 评测：删占位面板 CSS 与 `_psPrevViewKbDetail`/`renderFgCollections` 包装（`ui.kbTab==='eval'` 归零），评测 tab 与实现一致只弹「评测功能将在后续版本开放」；② 结构化标签底座：删 `state.kbTags` 种子、`fgTagsOf/fgTagTypeLabel/fgTagValText/fgColTagList`、`fgOpenColTagSet/fgSaveColTags/renderFgColTagSet/fgOpenBatchTag/fgBatchTagSelect/fgBatchTagToggle/renderFgBatchTags`、`colTags` 字段与持久化键、v17「停用标签」补丁与 `.fg-tag-manage*`/`.fg-tag-pill*`/`.fg-tagfilter-group`/`.fg-coll-tags` 样式；
自由文本标签（chips、按标签筛选、批量加/移除标签）保留，与实现一致；③ 更多浮层：删无后端的「下载」「分配知识库」与不可达 `ui.kbItemMenu`（设为 null 后无人打开）、`assignKb` 分支与 `renderAssignKbModal`/`assignItemKb`，补「查看详情」，现为查看详情/重命名/标签/删除；④ 文案：备份说明去掉「评测」、关于弹窗版本行改「多库检索与问答」。复核结果：`colTags/kbTags/fgTagsOf/fgColTagList/fgOpenColTagSet/renderFgColTagSet/renderFgBatchTags/fgOpenBatchTag/fgBatchTagSelect/fgSaveBatchTag/fgBatchDownloadCollections/assignKb/kbItemMenu` 全部 0 命中；33 个 script 块逐块 `node --check` 通过；六页回归零 JS 报错。遗留一条新缺口（见 F36）。
- **2026-12-27（第五轮复查）**：改查任务生命周期、标签与日志、分页与重复判定四类面。新增 F29（测试历史仅内存，后端检索日志与接口都在）、F30（分块标签检索零读取）、F31（文本理解模型只跳转）、F32（知识库列表无翻页，配额 50 下不可触发）、F33（分块重建失败无原因无重试）、F34（重复判定前端只按名、后端按名+内容哈希）、F35（图标正则残留 bmp）；新增反向缺口 R07（取消任务无入口）、R08（重试任务无入口）、R09（检索日志无入口）、R10（导入不能指定文件夹）、R11（全局列表无标签筛选）；排除 13 个候选误报（见 6.4）。
- **2026-12-27（第四轮复查）**：换角度查未扫过的契约面。新增 F26（URL 内容选择器从不提交）、F27（重复三选丢失 `skip`，`duplicatePolicyForAction` 为死代码）、F28（格式白名单前端 29 / 后端 18，差 12 项）、R06（`stage`/`progress` 零展示）；排除 6 项候选误报（列表统计为真、配额一致、图片已如实标注、重索引诚实禁用、批量标签真实、文件夹可逐层进入）。
- **2026-12-27（第四轮修复）**：修复上述四项，代码与用例落地，细节见第 10 节。
- **2026-12-27（第三轮复查）**：加强 F18 证据（5 键全仓零命中）、修正 F06/F07 表述、新增 F24/F25、补 R03 方法核实、纠正 API 调用计数（19/15/6/2 → 18/13/7/3）、补「无滚动加载 / 无评测接口」两条反证。
- **2026-12-27（第二轮复查）**：全模块扫描，新增 F12–F23、R03–R05，撤回删除载荷误报。
- **2026-12-27（首轮）**：导入页 F01–F11、R01–R02 初版。

### 10. 修复记录（2026-12-27）

四项修复均已落到源码与用例，**未提交、未部署**；界面截图因本机无 PostgreSQL/Redis 无法加载真实数据，见 10.5。

#### 10.1 F28 格式白名单对齐

- 后端：`src/lib/ingestion/file_validation.ts` 的 `EXTENSION_ALIASES` 增加 11 条纯文本等价映射（`tsv/xml/yaml/yml/log/js/ts/py/css/sql → txt`、`ipynb → json`）；新增导出 `ACCEPTED_UPLOAD_EXTENSIONS`（格式名 + 别名全集）。
- 前端：`src/lib/ui/kb_import.ts` 的 `IMPORT_FORMATS` 与 `isImageImportName` 移除 `.bmp`（后端无 bmp magic 定义，bmp 文件本就 415）。
- 守卫：`tests/unit/ui_kb_import.test.ts` 新增「IMPORT_FORMATS ⊆ ACCEPTED_UPLOAD_EXTENSIONS」断言，并断言 `bmp` 不被接受 → 任一侧再漂移即红。
- 结果：前端 28 项全部被后端接受，不再出现「走完四步最后 415」。

#### 10.2 F27 重复处理恢复四值语义

- `SourceItem.overwrite: boolean` → `duplicateChoice: DuplicateAction | null`；`applyDuplicates` 按每个文件的选择写回（skip 的文件移出队列，overwrite/keep 写进对应字段）。
- 提交改为调用 `duplicatePolicyForItem(choice, hasSameName)`：用户选择优先，否则同名兜底 `keep`、无同名 `reject`。
- 删除死代码 `duplicatePolicyForAction`（全仓零调用），用可测的 `duplicatePolicyForItem` 取代；单测覆盖 `null/reject`、`null/keep`、`skip`、`overwrite`、`keep` 五种组合。
- 结果：勾「跳过」真的发 `skip`，「覆盖」发 `overwrite`，「仍要导入」发 `keep`，R02 同步消失。

#### 10.3 F26 内容选择器接通后端

- 后端：`importUrlSchema` 增加可选 `selector`（1–200 字，strict 白名单仍限 url/selector 两键）；`parseImportUrlInput` 返回归一化后的 `selector`；`createUrlImports` 把它写进 `documents.parse_config.web_selector`，并纳入 `buildImportUrlRequestHash`（避免不同选择器命中同一幂等键）。
- 抓取侧：`html_extraction.ts` 新增 `selectHtmlScope(html, selector)`，支持 `tag` / `.class` / `#id` 及空格后代组合（不支持属性选择器与伪类），命中后只把该元素内部交给现有分词器；`document_parser` 的 html 分支接受 `htmlSelector`，**匹配不到抛 `IMPORT_FAILED / selector_not_matched`**（不静默回落整页）。
- worker：`import_processor.ts` 新增 `readWebSelector(parse_config)`，URL 分支按它裁剪正文。
- 前端：提交体按是否填写附带 `selector`，提示文案补「支持标签/.class/#id 与后代组合；匹配不到会明确报错」。
- 用例：`tests/unit/document_parser.test.ts` 覆盖后代选择器命中、复合选择器 `main div.content` 命中、`#not-exist .inner` 明确报错，并断言导航文字与脚本内容不被抽取。

#### 10.4 R06 / F10 真实进度与 indexed 判定

- 删除导入页的假进度定时器（原 `setInterval` 每 160ms `+21%`、封顶 92）。
- 上传/URL/自定义三条分支统一解析响应里的任务（上传与 URL 返回 `jobs[]`，自定义文本返回单个 job 对象），把 `jobId`、`documentId`、`stage` 写进条目，状态改为 `processing`。
- 新增轮询：每 2.5s 查 `GET /api/v1/import-jobs/{id}` 刷新 `stage/progress`；`status=failed` 显示失败原因；`status=succeeded` 后再查 `GET /api/v1/documents/{id}`，**只有 `status=indexed` 才标完成**，`documents.status=failed` 显示「索引失败，请在资料列表重新处理」。
- 展示：文件行表头「文件上传进度」→「处理进度」，文案为「阶段 + 百分比」（如「向量化 40%」）；确认页新增 `processing` 标签同样显示阶段与百分比。
- 防重复：`processing` 项不再被重新提交，上传按钮在处理中禁用。
- 自动跳转只在**全部资料 `indexed` 之后**触发（提示「导入完成，资料已可检索」+ 480ms 后进入知识库）；排队/处理中不跳转。E2E 完成态等待由 15s 放宽到 60s，与「必须等 indexed」的新语义对齐。
- 阶段文案：`kb_import.ts` 新增 `importStageLabel`（upload/parse/clean/chunk/embed/index → 上传/解析/清洗/分块/向量化/写索引）。

#### 10.5 验证结果与未完成项

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 通过（零错误） |
| `eslint`（11 个改动文件，`--max-warnings=0`） | 通过 |
| `prettier --write`（同 11 个文件） | 通过 |
| 定向单测 `ui_kb_import` / `document_parser` / `ingestion_validation` | 3 文件 32 例全绿 |
| 界面截图（改前/改后） | 已补拍并获确认（2026-12-28 拍摄，2026-12-29 用户确认）：`output/import_batch2_evidence_20261228/`（改前 6 张 + 改后 12 张 + P04 估算标注预览 1 张 + 探针 JSON）；P04 预览块数验收选「标注估算」，文案已落源码（实际以入库 `chunk_count` 为准；不新增接口、未动 `api_contract.yaml`） |
| `next build` | 批次 2 收尾在云主机通过（2026-12-29，`NEXT_TELEMETRY_DISABLED=1 npm run build`，退出码 0）；全量 CI 以推送结果为准 |

留待你拍板的两点：① 详情页「处理状态」弹窗仍只列失败明细，若要显示进度需后端给 documents 附带最新 job 或按 document_id 查询 job（新接口）；② `.bmp` 已从前端白名单移除，若你确实要支持 bmp，需要后端补 `bm` magic 检测与图片格式定义，而不是只改前端。

### 11. 资料管理整簇删除（2026-12-27）

> 结论：`/knowledge-items`（资料管理列表）、`/knowledge-items/{id}`（资料详情/分块编辑）、`/knowledge-items/{id}/reindex`（重建索引）三页被判定为历史残留（用户定性「三流 / 残留没删干净」），**前端与后端一起删净**，不再按缺口补齐。

#### 11.1 删了什么

| 层 | 删除内容 |
| --- | --- |
| 页面 | `src/app/(app)/knowledge-items/` 整目录 6 个文件（`page.tsx`、`knowledge_items_client.tsx`、`[id]/page.tsx`、`[id]/knowledge_item_detail_client.tsx`、`[id]/reindex/page.tsx`、`[id]/reindex/knowledge_item_reindex_client.tsx`） |
| UI 逻辑 | `src/lib/ui/knowledge_items.ts`、`src/lib/ui/knowledge_item_detail.ts` |
| 依赖迁移 | `parseImportJob` / `ImportJobLite` 从 `knowledge_item_detail.ts` 迁到新文件 `src/lib/ui/import_job.ts`（导入页仍在用） |
| 路由 | `src/lib/ui/routes.ts` 删 3 个 `AppRouteId`、3 条 `APP_ROUTES`、2 条 `DYNAMIC_ROUTES`（含多行的 `/knowledge-items/:id/reindex`）、`activeSidebarNav` 两条判断 |
| 样式 | `src/app/globals.css` 删 108 条 `.reindex*` / `.ri-*` / `.item-back-row` / `.circle-back` 规则（658 行）；`body .fg-data-*` 响应式规则保留（设置页数据与备份仍在用） |
| 测试 | 删 `tests/unit/ui_knowledge_items.test.ts`、`ui_knowledge_item_detail.test.ts`；`ui_routes.test.ts` 改为反向断言（`isKnownAppPath=false`、`activeSidebarNav=null`）；`ui_feedback_contract.test.ts` 删 5 处引用；`design_tokens_guard` / `theme_token_guard` 删对应用例 |
| 脚本 | `scripts/capture_ui_baseline.ts` 删 10 个场景与 UI-06/07/07A 覆盖率行、相关 setup 与原型 URL 映射；`scripts/contract_sweep.mjs` 删 2 条 fixture |
| 原型 | `docs/prototype/ragbase_personal.html`：3 处路由分支、`render()` 分发、45 个函数（`viewItems` 两代、`renderItemsTable/Grid`、`viewItemDetail`、`viewItemReindex`、分块编辑整套、`exportChunks` 等）+ 9 段、364 条样式、PS 包装，以及「编辑数据 / 查看资料」入口改 toast；二轮再清 61 条 `.fg-v9-{table,tablecard,table-scroll,filterbar,filters,filter,search,badge,filebox,empty,status,muted,resulthead,actionbtn,actions,kbname,mobilehint}` 死样式（无任何 markup/JS 引用），并修正既有 CSS 笔误 `just-center`→`justify-content:center` |

#### 11.2 保留了什么（刻意未删）

- 后端重建索引能力：`src/lib/ingestion/reindex.ts` 与 `POST /api/v1/documents/{id}/reindex` 仍在，被「备份导入后自动重建索引」链路使用；`documents` / `chunks` 数据层与全部检索接口未动。
- 资料的全部管理动作（重命名/删除/移动/标签/批量）都以**知识库详情页**（`/knowledge-bases/{id}`）为唯一入口，能力未缩水。

#### 11.3 入 → 出

- 入口侧：全站 `href="/knowledge-items"` 归零；知识库列表卡片、详情页数据集、搜索结果、备份恢复流程均不指向该簇。
- 出口侧：直接访问 `/knowledge-items*` 在构建产物路由清单（`.next/app-path-routes-manifest.json`）中不存在，`grep -r "knowledge-items" .next` 零命中；应用层由登录中间件先重定向到 `/login`，登录后落到 Next 的 404。

#### 11.4 验证

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 通过 |
| `npx eslint src scripts tests --max-warnings=0` | 通过 |
| 全量单测 `tests/unit` | 68 文件 448 例全绿（含新增反向断言；另修既有脆弱点：`security_regression_scan` 对 git status 里已删除文件 `statSync` 抛 ENOENT，改为 `existsSync` 守卫） |
| `npm run build` | 成功，路由清单无 `knowledge-items` |
| 原型语法 | 33 个 `<script>` 块逐块 `node --check` 通过；31 个 style 块 postcss 解析 **0 错误**（既有笔误 `just-center` 已一并修正） |
| 原型回归 | `/knowledge-items` 显示「页面不存在」，其余 6 页零 pageerror；两轮样式清理前后 7 屏逐像素差异均为 0（`output/ui_evidence/tag_survey/72_deadcss_*.png` vs `71_after_css_*.png`） |
| 实现侧截图 | **已补（2026-12-28）**：云主机从源码重建 PostgreSQL 19.0 + pgvector 1.0.0 + Redis 8.12.2 后，真实登录 `dev@local.test` 抓 7 屏：知识库列表 / 知识库详情（3 份资料、chips 正常）/ 对话 / 模型服务 / 设置 / 用量 / **`/knowledge-items` → HTTP 404「页面不存在」**，零 pageerror；图见 `output/ui_evidence/local_start/` |

#### 11.5 关联作废

F14 / F18 / F19 / F23 / F30 / F33 / F36 与 R04 中「条目页」那一半随页面删除作废；知识库详情页相关的 F20 / F21 / F24 / F25 / F29 / F31 / F35、导入页相关的 F01–F13 / F26–F28 / F34、以及 R01–R03 / R05 / R07–R11 仍然有效。

### 12. 2026-12-28 实现侧两页对齐（评测/标签删除、行级四项、图片理解模型）

本轮把原型已定稿的知识库**列表页 + 详情页**落进 `src/`，方向为「实现向原型对齐」。定性结果：

| 项 | 结论 | 证据 |
| --- | --- | --- |
| F12 详情页「评测」tab | **已闭环**：删除页签、评测面板、`ActiveTab` 的 `'eval'` 成员；全仓无 `eval` 路由的现状未变 | `git diff` 中 `knowledge_base_detail_client.tsx` 无 `eval` 残留；`grep -n "评测" src/app` 为空 |
| 结构化标签（标签筛选按钮、名称列 chips、批量加/移除标签、`FiltersState.tag`） | **已闭环删除**：标签筛选按钮与浮层、chips、批量标签弹窗与 `submitBatchTags`、`allTags`/`tagOpen`/`batchTagText`/`MAX_TAGS` 一并移除；列表请求不再带 `tag` | 同上文件；`grep -n "tag" src/app/(app)/knowledge-bases/\[id\]/knowledge_base_detail_client.tsx` 只剩注释级与无参数名 |
| R11 资料列表按标签筛 | 随之**作废**（两端入口都不存在，后端 `documents?tag=` 已随后删除，见 §17） | 详情页查询体无 `tag` |
| R04 单文档移动 | **已闭环**：行级「移动」弹窗 + `PATCH /api/v1/documents/{id} {collection_id}`；实测 toast「资料已移动」 | `tmp/tag_shots/verify_impl_row_ops.mjs` 输出 |
| 行级重命名 / 删除 | **新增入口**：`PATCH {name}`、`DELETE`（入回收站）；实测 toast「已重命名」「已删除资料」 | 同上 |
| 行级「导出分块」 | **新增**：`GET /api/v1/documents/{id}/chunks/export` → 单表 `Data`、表头 `q/a`、上限 50000 行、文件名 `<资料名去扩展名>.xlsx`；空文档导出表头有效 | `output/ui_evidence/apply_impl/after/exported_chunks.xlsx`（openpyxl 校验：`['Data']`，首行 `['q','a']`） |
| 右栏「图片资料·仅存档」 | **改为「图片理解模型」**，值域来自模型服务；本批随后打通 image 模型类别与库级字段（见 §13），新建库可显示真实模型名 | 见 §13 / F37 |
| 工具栏「搜索」切换按钮 / 标签筛选按钮 | **移除**：搜索框常显，占位「搜索资料」，有值才出现清空 × | 截图 `02_kb_detail.png`、探针 `tools=[]` |

新增缺口：

| 编号 | 缺口 | 后端现状 | 前端现状 | 级别 |
| --- | --- | --- | --- | --- |
| F37 | 图片理解模型无数据源 | **已闭环（§13）**：`models.model_type` CHECK 扩 `'image'`（迁移 `0020_model_type_image`，21/21 已应用）；`binding_key` 显式收敛为 `chat/embedding/fallback_chat`，图片模型不参与全局默认 | 模型服务页可建图片模型，知识库创建弹窗与详情右栏可选/可显示真实模型名 | 已闭环 |
| F38 | 创建知识库弹窗字段未对齐 | **已闭环（§13）**：`POST/PATCH /knowledge-bases` 接受 `embedding_model_id` 与 `settings.dataset_text_model_id`/`dataset_image_model_id`，并校验「文本↔chat、图片↔image」归属 | 创建弹窗为「名称 + 索引模型 + 文本理解模型 + 图片理解模型」，三项默认「未配置」；编辑信息仍为「名称 + 介绍」，不放开模型字段 | 已闭环 |

保留说明（已闭环）：`documents?tag=` 与 `POST /documents/batch {add_tags/remove_tags}` 后端残留已在 2026-12-29 批次 7 彻底删除，校验/持久化/契约同步移除，见 §17。

### 13. 2026-12-28 创建知识库四段 + 图片模型类别（F37/F38 闭环）

用户口径：创建弹窗按原型改成四段（名称 + 索引 + 文本理解 + 图片理解），三项默认「未配置」、选项只从「模型服务」对应类别拉取；编辑知识库保持只改名称与介绍；模型服务页「添加模型」区域增加「添加图片模型」，让图片模型真实可建、创建时可选。

| 项 | 实现 | 证据 |
| --- | --- | --- |
| 创建弹窗四段（视觉对齐原型） | `FormModalState` 增 `indexModelId/textModelId/imageModelId`；打开弹窗拉 `/api/v1/models?page_size=200` 按 `model_type` 分三类填充，首项固定「未配置」(value=`''`)。字段头沿用原型：名称行含图标块 + 输入框；索引/文本理解模型带必填 `*` 与 `circle-help` 说明图标（title 文案与原型一致），图片理解模型无 `*`；三项选择器为「前置图形 + 文本 + 单箭头」外壳（原生 select 去默认箭头后叠加，避免双箭头） | `00_proto_create_modal.png`（原型）vs `01_create_modal_empty.png`（实现）；探针 `labels=[名称,索引模型*,文本理解模型*,图片理解模型]`、`stars=2`、三 select `value=''`、`hints=0` |
| 编辑知识库不变 | 弹窗在 `mode==='edit'` 才渲染介绍 textarea，不渲染三个 select；提交仅名称/介绍 | `11_edit_modal_from_list.png`（列表 ⋯ → 编辑信息）、`10_edit_modal.png`（详情页）；探针 `labels=["名称","介绍"]`、`selectCount=0` |
| 提交体 | 创建带 `embedding_model_id` 与 `settings.dataset_text_model_id`/`dataset_image_model_id` | `09_created_kb_detail.png` 右栏三项：索引=未配置、文本=`deepseek-flash`、图片=`qwen-vl-max` |
| 模型类别扩 image | `ModelType` 加 `'image'`；drizzle check + 迁移 `0020`；`createModelSchema.model_type` 加 image；`BindingKey` 收敛为三值 | 迁移 21/21；`pg_get_constraintdef` 含 `'image'` |
| 添加模型（统一入口 + 弹窗） | 服务详情 toolbar 只保留「获取模型列表」与单个「+」添加模型；原内联编辑器改为 `Modal` 弹窗（纵向表单），弹窗内「类型」可选 对话/向量/图片，改类型自动清空不适用的单价；编辑模型时类型只读 | `output/ui_evidence/model_add_dialog/01_service_toolbar.png`、`02_add_model_dialog.png`、`03_dialog_type_image.png`、`07_edit_model_dialog.png` |
| 默认模型页图片入口 | 「图片模型」卡不再是整体锁定：右侧显示「已添加 N 个图片模型，按库选用」+「添加图片模型」，点击打开同一个弹窗并预选类型=图片，不新增独立弹窗 | `05_default_page_image_card.png`、`06_default_add_image_dialog.png` |
| 图片模型不设全局默认 | 模型表「默认」列对 image 显示「知识库内按库选择」而非「设为默认」 | `04_service_detail.png`；探针 `hasSetDefaultBtn=false` |
| 知识库侧校验 | `settings.dataset_text_model_id` 必须是 chat、`dataset_image_model_id` 必须是 image（`VALIDATION_FAILED`）；模型占用判定覆盖 `settings_json` 两个键 | `tests/unit/knowledge_validation.test.ts` |

保留说明（已闭环）：`documents?tag=` 与 `POST /documents/batch {add_tags/remove_tags}` 已在 2026-12-29 批次 7 删除，见 §17。

### 14. 2026-12-28 导入分块参数与 avatar 下线（F11/F22 闭环）

用户口径：C 组两项按建议执行 —— ① 给 URL 导入与自定义文本补齐 `chunk_size`/`chunk_overlap`（不只补单值，按 P02 完整做）；② 删除无人使用的 `knowledge_bases.avatar` 列，删前先验证旧备份导入兼容性。

| 项 | 实现 | 证据 |
| --- | --- | --- |
| F11 入参 | `ImportUrlInput`/`CustomTextInput` 增加 `chunk_size?`/`chunk_overlap?`；schema 复用 `MIN/MAX_CHUNK_SIZE`（200–4000）与 `MAX_CHUNK_OVERLAP`（400），并由 `resolveImportChunkParams` 做「overlap 必须小于 size」交叉校验，两项都缺省时回落全局 RAG 配置 | `tests/unit/kb_import_chunk_guard.test.ts` 5 条 |
| F11 服务层 | `createUrlImports` / `createCustomTextImport` 用 `input.chunkSize ?? config.rag.chunkSize` 写 `documents.parse_config_json` | 端到端实测：请求 `chunk_size=800, chunk_overlap=80` → 落库 `{"chunk_size":800,"chunk_overlap":80}`；URL 请求 `600/60` → 落库一致 |
| F11 幂等指纹 | `buildImportUrlRequestHash` / `buildCustomTextRequestHash` 纳入分块参数，避免「同文档不同分块」被误判为重放 | 单测断言两两 hash 不等 |
| F11 前端 | 三条提交链路（上传 / URL / 自定义文本）统一带 `chunk_size=params.chunkSize` 与 `IMPORT_DEFAULT_CHUNK_OVERLAP`（=64，由守卫断言等于后端 `DEFAULT_CHUNK_OVERLAP`），移除硬编码字面值 | `tests/unit/kb_import_chunk_guard.test.ts` 首条 |
| F11 越界 | 400 VALIDATION_FAILED：`chunk_size=100`、`chunk_size=500 & chunk_overlap=500` 实测均 400 | curl 实测两条 |
| F22 迁移 | `0021_drop_kb_avatar.sql`：`ALTER TABLE knowledge_bases DROP COLUMN IF EXISTS avatar`；本地库实跑后 `information_schema` 已无该列，27 表/56 索引不变 | 迁移文件 + 列清单实测 |
| F22 代码 | 删 schema 字段、service 的选择列与 patch 分支、`MAX_KB_AVATAR_LENGTH`/`kbAvatarSchema`、备份导出的 `avatar` 搬运；`knowledge_bases` 建/改 schema 为 strict，旧客户端再传 `avatar` 会被明确拒绝 | `tests/unit/knowledge_validation.test.ts` |
| F22 旧备份兼容 | 备份校验里 `avatar` 改为可选并注明「0021 起下线、导入忽略」——含该字段的旧备份包仍可导入 | `tests/unit/backup_validation.test.ts` 新增「legacy backups」用例 |
| 契约 | `docs/api/api_contract.yaml`：两个导入端点补 `chunk_size`/`chunk_overlap`（含范围与交叉约束说明），`KnowledgeBase` 删 `avatar` | `tests/unit/api_contract_guard.test.ts` 2/2 |

**保留说明（已闭环）**：`documents?tag=` 与 `POST /documents/batch {add_tags/remove_tags}` 已在 2026-12-29 批次 7 删除，见 §17。

<!-- source: docs/status/gaps_and_plans.md -->
## 2. 模型服务页 Cherry Studio v2 对齐改造方案（原 status/gaps_and_plans.md）

- 文档状态：三项确认已答复（2026-12-25），清理已按 5.2 执行完毕；改造 P1 起待授权进入实现
- 编写日期：2026-12-25
- 事实基准：Cherry Studio v2.2.11 官方文档仓库（`CherryHQ/cherry-studio-website`）当前内容与截图
- 作用范围：`设置 → 模型服务`（服务商 / 默认模型 / 全部模型），不改知识库、对话、工具与 MCP

---

### 一、现状核查（已实测，非推断）

| 项目 | 实测结果 |
| --- | --- |
| 分支 | `develop`，工作树存在大量未提交改动（认证、企业级反馈整改、AI 服务页、`globals.css` 等 37 个文件） |
| 主组件 | `src/app/(app)/ai-services/ai_services_client.tsx`，2612 行，本次工作树内改动 403 行 |
| 样式 | `src/app/globals.css`，19041 行（HEAD 20550），未提交改动 **964 个 diff 块**；经裁定为**治理性改动而非纯重排**，详见 3.1 |
| 页签 | 左导航：服务商 / 默认模型 / 全部模型 / 用量统计。三者是同一页内的视图切换，符合“顶部 tab 不变”的前提 |
| 服务商列表 | 分组为「已接入 / 可接入」，可接入项以预设 chip 形式直接铺在左栏，行内无开关 |
| 添加服务商 | 已在左栏底部（`fg-cs-providerfoot`），点击后切到右侧渲染完整表单 |
| 默认模型绑定 | `chat` / `embedding` / `fallback_chat`（默认助手、知识库向量、备用对话），定义于 `src/lib/ui/ai_services.ts` |
| 模型管理 | 全部模型为跨服务商全局表格；服务商页内无“当前服务商模型列表”独立视图 |
| 临时产物 | `tmp/` 436M（987 个根级文件、297 张 PNG 共 28M）；`output/` 100M |
| 忽略规则 | `.gitignore` 已含 `tmp/*`、`output/*`、`.tmp-tool-results/`，两类目录均不在版本库内 |
| 本地进程 | 当前无 `postgres` / `redis-server` 进程运行，`tmp/t21_pgdata` 未被占用 |

---

### 二、差距清单（当前实现 vs Cherry v2 官方）

| # | 维度 | Cherry v2 官方 | RagBase 当前 | 差距性质 |
| --- | --- | --- | --- | --- |
| G1 | 服务商分组 | 「已启用 (n) / 未启用 (n)」+ 行内开关 | 「已接入 / 可接入」，无开关 | **数据缺口**：服务商无启用态字段 |
| G2 | 可接入服务商 | 收进「添加服务商」页/弹窗（含搜索、推荐、已添加标记） | 直接铺在左栏，占满列表 | 结构差异 |
| G3 | 添加自定义提供商 | 弹窗：头像操作 → 名称 → API 密钥 → 端点设置（OpenAI / Anthropic / 更多） | 右侧内联长表单 + 预设 chip 区 | 结构差异 |
| G4 | 服务商详情 | 标题 + 启用开关 + API 密钥（显隐/密钥管理/测试）+ API 地址（添加端点）+ 模型区 | 以编辑表单为主，字段顺序不同 | 结构差异 |
| G5 | 模型区 | 当前服务商内：搜索/筛选/「获取模型列表」/「＋」/ 空态「请选择模型」 | 无独立视图，混在全局表格 | 结构差异 |
| G6 | 端点/协议 | 多端点（OpenAI Chat、Anthropic Messages、OpenAI Responses、Gemini、图像生成、图像编辑） | 单一 Base URL + 服务商类型 | **数据缺口**：无多端点模型 |
| G7 | 模型字段 | 模型 ID、显示名称、分组、能力、上下文窗口、最大输入/输出、价格（含缓存与阶梯） | 名称/ID/类型提示 | 字段缺口 |
| G8 | 默认模型角色 | 默认助手、快速、翻译、绘画 | 默认助手、知识库向量、备用对话 | **已定稿**：改为 对话模型 / 嵌入模型 / 图片模型，不引入快速、翻译（详见 3.6） |
| G9 | 全部模型 | 无独立全局页（官方文档未提供该页截图），主路径在服务商内 | 有跨服务商全局表格 | 保留项，需重新定形 |
| G10 | 旧的“提供商类型”下拉 | v2 已废弃，由端点配置表达 | 代码中存在服务商类型选择 | 需清理，避免新旧混用 |

---

### 三、改造方案

#### 3.1 前置：P0 基线与提交分层（必须最先做）

**问题**：当前工作树把认证、企业级反馈整改、AI 服务页、`globals.css` 重排四类改动叠在一起，任何新改动都无法在 review 中与历史改动区分，也无法二分定位问题。

**动作**（只在本机，需授权后才执行 commit）：

1. 用 `git diff --stat` 与 `git diff -U0 -- src/app/globals.css | grep -c "^@@"` 固化当前快照数据，写入本文档附录。
2. 按功能拆成 4 个提交，顺序建议：
   - 认证与企业级反馈相关文件
   - `globals.css` 重排（独立成一次，提交信息明确“无视觉变更的重排”，并附重排前后截图对比）
   - `ai-services` 现有 Cherry 按钮位置改动
   - 文档同步
3. ~~拆分前先确认 964 个 hunk 是否为有意重排~~ **已裁定（见下方 3.1.1）**：不整份回滚，改为定向补齐 1 处缺失样式。

**验收**：每个提交单独 `npm run lint` + 定向测试通过；`globals.css` 提交附录用截图对比，确认页面像素一致。

**人类动作**：授权提交与推送。

##### 3.1.1 `globals.css` 改动性质裁定（已核实，2026-12-25）

**结论：这是本轮样式治理的真实改动，不是意外格式化噪声，因此不回滚。**

证据链：

| 核查项 | 结果 |
| --- | --- |
| 改动来源 | 同机 `tmp/` 下留有一整天的连续备份：`globals_before_merge.css`(13:12)、`_before_audit`(13:46)、`_before_debt`(14:04)、`_before_layer`(14:18)、`_before_hardcode`(14:23)、`_before_scope`(14:29)、`_before_deadcss`(15:06)、`_before_tmerge`(15:18)、`_before_pretty`(16:42)、`_before_tsunset`(17:07)、`_before_text_tokens`(17:42)、`_before_accent_merge`(17:50)、`_before_cherry`(19:22)，当前文件 20:10 → 即本轮会话中我逐轮执行的令牌化、死代码清理、格式化与 Cherry 新增 |
| 行数 | HEAD 20550 → 当前 19041 |
| 选择器集合 | HEAD 2617 个 → 当前 2485 个；仅 HEAD 有 206 个、仅当前有 74 个 → **不是纯重排** |
| 被删规则举例 | `.fg-ai-bindhead`、`.fg-ai-bindhint`、`.fg-ai-bindzone` 等已随代码移除而清理 |
| 新增规则举例 | `.alert-strip` 系列（企业级提示分层） |
| 变量完整性 | 代码引用 `var(--fg-*)` 变量 9 个，`globals.css` 定义 9 个，**缺失 0** |
| 类完整性 | 代码在用 `fg-*` 类 415 个，样式定义 456 个；在用但未定义的 6 个，其中 3 个是无害重复别名（元素同时挂了已定义类） |
| 真实缺陷 | `fg-cs-error` 无任何定义，且 `ai_services_client.tsx` 第 1332、1374、1496 行**只用它**承载字段错误 → API Key / Base URL / 模型名错误提示当前**没有红字样式** |

**处置**：不 `git checkout` 整份文件（会连带丢掉 74 条新增规则与令牌治理），改为在 P3 中补 `fg-cs-error` 定义并纳入令牌体系；提交信息按“样式治理 + 反馈分层 + 缺失样式补齐”如实描述，不写“无视觉变更的重排”。

---

#### 3.2 P1 数据层：服务商启用态与多端点

| 改动 | 内容 |
| --- | --- |
| 数据表 | `ai_service` 增加 `is_enabled boolean not null default true`、`sort_order int`；新增 `ai_service_endpoint` 表（`service_id`、`type`、`base_url`、`is_default`、`auth_kind`） |
| 迁移 | 新增迁移脚本，现有服务商回填 `is_enabled = true`，并把现有 `base_url` 迁为一条默认端点 |
| DTO | 服务商列表返回 `enabled` 与 `endpoints[]`；未携带新字段的旧客户端按 `true` 处理 |
| 语义 | 「启用」只影响是否出现在对话模型选择器，不删除配置、不影响已绑定默认模型 |

**验收**：迁移在本地数据库执行通过；回填后服务商数量与启用数量与原状一致；关闭启用后该服务商模型不出现在选择器，重新开启可恢复。

**人类动作**：确认迁移可执行窗口（需停本地服务）；确认“启用”语义是否只影响选择器。

---

#### 3.3 P2 布局骨架：左栏分组与详情态

| 文件 | 改动 |
| --- | --- |
| `ai_services_client.tsx` | 左栏分组改为「已启用 (n) / 未启用 (n)」；行结构 = 品牌图标 + 名称 + （OAuth/自定义标签）+ 开关；开关直接调 P1 接口，失败回滚并走 Toast（单通道，不叠内联错误） |
| 同上 | 移除左栏内联的“可接入”预设 chip 区块，改为底部「＋ 添加服务商」单一入口 |
| 同上 | 右侧从“编辑表单”改为“详情态”：标题 + 齿轮 + 右上启用开关 → API 密钥 → API 地址 → 模型区 |
| `globals.css` | 新增 `fg-cs-*` 命名空间下的分组标题、开关行、详情字段块样式；复用现有令牌，不引入 Cherry 品牌色 |

**验收**：桌面 1440×900、1280×800 两档截图；切换服务商时详情随之刷新；空服务商列表时有空态文案；键盘 Tab 可依次到达搜索、列表项、开关、添加按钮。

**人类动作**：无。

---

#### 3.4 P3 服务商详情与模型区

| 项 | 改动 |
| --- | --- |
| API 密钥 | 密码框 + 显隐、密钥管理、测试连接三个按钮；多密钥入口沿用现有能力，不新造 |
| API 地址 | Base URL 输入 + 齿轮；`添加端点` 打开端点管理（P1 的 `endpoints[]`） |
| 模型区 | 标题行：模型 + 清除/搜索/筛选；右侧：`获取模型列表` + `＋` |
| 空态 | 无模型时显示「请选择模型 / 点击上方的获取模型列表按钮添加模型」，与官方一致，不显示空表格 |
| 列表态 | 有模型时按类型分组（对话 / 向量 / 图像），行 = 图标 + 显示名 + 模型 ID + 能力标签 + 齿轮 |

**验收**：空态与列表态各一张截图；「获取模型列表」失败时错误落在模型区内联位置，不弹 Toast 重复播报；模型 ID 只读不可编辑（与官方一致）。

**人类动作**：无。

---

#### 3.5 P4 两个弹窗

| 弹窗 | 字段顺序（严格按官方） |
| --- | --- |
| 添加自定义提供商 | 头像（图片上传 / 内置头像 / 重置头像）→ 提供商名称（必填，≤32 字）→ API 密钥（可留空，稍后配置）→ 端点设置（OpenAI、Anthropic 默认展示；更多设置含 OpenAI Responses、Gemini、图像生成、图像编辑）→ 取消 / 添加 |
| 添加模型 | 模型 ID（必填）→ 模型名称 → 分组名称 → 更多设置（折叠）→ 取消 / 添加模型 |

**明确不做**：不恢复旧版“提供商类型”下拉（G10），协议由端点表达。

**验收**：两弹窗的 Tab 焦点锁在弹窗内、Esc 关闭、遮罩点击关闭；名称超长与 ID 重复有字段级内联错误；提交中按钮禁用且不重复提交。

**人类动作**：无。

---

#### 3.6 P5 默认模型 Tab（角色已定稿）

**你的决策**：不引入 Cherry 的「快速 / 翻译 / 绘画」，改为 **对话模型 / 嵌入模型 / 图片模型** 三个角色。

| 目标角色 | 现有绑定键 | 消费方现状（全库核查） |
| --- | --- | --- |
| 对话模型 | `chat` | 已具备，对话主链路在用 |
| 嵌入模型 | `embedding` | 已具备，知识库向量在用 |
| 图片模型 | 无 | **无**：全库无 `image_model` / `drawing` / `images/generations` / `generateImage` 命中，RagBase 当前没有任何图像生成链路 |
| （存量）备用对话模型 | `fallback_chat` | 已具备，主模型失败降级在用；不在你定的三角色内 |

**由此产生两个必须处理的问题**：

1. **图片模型没有消费方**。按项目硬约束（禁止只做 UI、禁止假成功状态），若只加下拉框，它就是一个选了也不生效的假配置。处理方式二选一：
   - **A 同批落地生成通道**：新增 `image` 绑定键 + 图像生成服务（含 Base URL、密钥、尺寸/张数参数、结果落盘与前端入口），工程量为一个独立阶段，不可塞进 P5；
   - **B 角色位先建、能力显式标注**：`image` 键与卡片落地，但文案明确写“图像生成能力未接入，暂不可选”，禁用选择器，不伪造可用状态（推荐，可与 P5 同批）。
2. **`fallback_chat` 不能凭空消失**。你给的三角色不含它，但它有真实降级消费方。建议归置为「对话模型」卡片内的高级项（主模型 + 降级模型成对配置），不作为并列第四角色——这样页面仍是你要的三个角色，能力不丢。

**页面形态**：单页三张角色卡（对话 / 嵌入 / 图片），每卡含当前模型、更换入口、清空、以及说明该角色的作用范围；对话卡额外带“降级模型”。

**验收**：每张卡可更换、可清空；清空被引用模型时给出拦截提示；图片模型在能力未接入时呈禁用态且不产生任何“可用”假象；`fallback_chat` 仍可配置且降级链路可验证。

**人类动作**：在 A / B 之间选定图片模型的处理方式（默认按 B 执行，除非你要求同批接入生成通道）。

---

#### 3.7 P6 全部模型 Tab

官方无该独立页，RagBase 保留但重新定形：

- 定位为**跨服务商汇总与检索视图**，不重复服务商内的管理操作；
- 列：模型（图标 + 显示名 + ID）、服务商、类型、能力、上下文、操作（查看 / 编辑 / 删除）；
- 编辑走 P3 的模型编辑；删除时若被默认模型或智能体引用，先提示再拦截。

**验收**：筛选（服务商 / 类型 / 关键词）组合有效；空结果显示空态；删除被引用模型有拦截提示。

**人类动作**：无。

---

#### 3.8 P7 验收与留痕

按项目既有 UI 保真标准执行：

| 项 | 标准 |
| --- | --- |
| 桌面差异 | ≤ 1.0% |
| 移动差异 | ≤ 1.5% |
| 关键尺寸/位置误差 | ≤ 2px |
| 证据 | 与官方原图同宽并排 + 视口中线 + 内容边界 + 实测尺寸表 |
| 覆盖 | 服务商列表、详情空态、详情列表态、两个弹窗、默认模型、全部模型，桌面与移动各一套 |
| 测试 | 只跑改动相关定向测试；全量交远程 CI |
| 文档 | 同步 `docs/ui/ui.md`、`docs/status/development_task_queue.md`，非平凡决策记入决策记录 |

**人类动作**：授权推送与触发 CI；最终截图验收。

---

### 四、实施顺序与依赖

```
P0 基线分层（含 globals.css 定性）
 └─ P1 数据层（启用态 + 端点）
     └─ P2 布局骨架（左栏分组 + 详情态）
         ├─ P3 详情与模型区
         │   └─ P4 两个弹窗
         ├─ P5 默认模型（依赖产品决策）
         └─ P6 全部模型
             └─ P7 验收与留痕
```

P5 的产品决策与 P1–P4 可并行；P6 依赖 P3 的模型编辑能力。

---

### 五、清理方案

#### 5.1 分类判定与执行结果（已于 2026-12-25 执行）

| 类别 | 目录/文件 | 体量 | 实际处置 |
| --- | --- | --- | --- |
| A 证据 | `output/cherry_v2_official_20261225/` 17 个文件、`output/cherry_v2_html_check_20261225/` 4 张、`output/cherry_research_20261225/` 12 个 | 2.6M | **已归档**到 `output/ui_evidence/20261225_cherry_v2/{official,prototype,research_legacy}`，文件数逐一核对一致（17=17、4=4、12=12）；旧版调研图单独放 `research_legacy/`，避免再被当新版依据 |
| A 证据（保留） | `output/ui_acceptance/`、`output/test_execution_20261225/`、`output/dark_theme_audit/`、`output/online_test_20261224/` | 91M | 保留，未动 |
| B 原型 | `tmp/cherry_v2_html/`、`tmp/cherry_v2_latest/`、`tmp/cherry_provider_demo/` | — | **仅最新一版**移入 `docs/prototype/cherry_v2/cherry_v2_official_structure.html`，三个旧目录已删 |
| C 本地开发环境 | `tmp/postgresql-19.0/`、`tmp/pg19.tar.gz`、`tmp/pg19build/`、`tmp/t21_services/`、`tmp/t21_pgdata/` | 375M | **已删构建物 215M**（`postgresql-19.0` 174M + `pg19.tar.gz` 31M + `pg19build` 9.5M）；`t21_services`(92M)、`t21_pgdata`(68M) **原地保留**——`scripts/setup_local_pgvector.sh` 与 `docs/status/development_task_queue.md` 直接引用，迁移会断本地 PG 环境 |
| D 一次性截图 | `tmp/*.png` 297 张 | 28M | **已删 294 张**；仅保留被 `docs/status/development_task_queue.md` 引用的 3 张：`t17_final_sheet.png`、`t17_statecheck_sheet.png`、`t17_memcheck_sheet.png` |
| E 审计脚本 | `tmp/audit_*.ts`、`tmp/audit_ui.json` | <1M | 已收拢到 `tmp/_scratch/`，可随时清空 |
| F 对比实验 | `tmp/multidevice_compare/`、`tmp/deepseek_compare/` | 1.7M | 已删；`tmp/auth_mobile/`(6.1M) **保留**——被文档引用 4 处 |
| G 缓存 | `.next/`、`tsconfig.tsbuildinfo` | — | 未清（随下一次构建重建，无需手动） |

**未删清单及原因**（防止后续误清）：`tmp/t21_services`、`tmp/t21_pgdata`、`tmp/redis-server-bin`、`tmp/pgvector-1.0.0`（本地 PG/Redis 运行时）、`tmp/auth_mobile`、`tmp/test_suite_v3`、`tmp/private_storage`、`tmp/tests`（文档与脚本引用）。

#### 5.2 落地目录树（已创建）

```
docs/
  prototype/
    cherry_v2/
      cherry_v2_official_structure.html      # 最终原型
output/
  ui_evidence/
    20261225_cherry_v2/
      official/                              # 官方原图 15 张
      prototype/                             # 原型截图
      compare/                               # 并排对比图
tmp/
  dev_env/                                   # 本地 PG/Redis 相关，集中存放
  _scratch/                                   # 一次性调试产物，可随时清空
```

#### 5.3 执行顺序与安全规则

1. **先击杀占用**：`pgrep -a postgres`、`pgrep -a redis-server` 确认无进程后再动 C 类。
2. **只删不搬的两类**：`tmp/*.png` 一次性截图、`.next/`、`tsconfig.tsbuildinfo`。
3. **先归档后删除**：A、B 类先 `cp -r` 到目标目录并校验文件数，再删源。
4. **禁止操作**：`node_modules/`、`src/`、`docs/` 现有文档、`output/ui_acceptance/` 等已归档证据、任何 git 命令（未授权）。
5. **不移动被程序读写的文件**：`tmp/t21_pgdata`、`tmp/t21_services` 若仍被脚本引用，先改脚本路径再迁移。

#### 5.4 实际收益（实测）

| 项 | 清理前 | 清理后 |
| --- | --- | --- |
| `tmp/` | 436M | **194M**（回收 242M） |
| `tmp/` 根级散落文件 | 987 | 685（其中 317 个 `.log`、113 个 `.ts` 调试脚本，均在 gitignore 内，未逐个判定） |
| `tmp/` 根级 PNG | 297 张 / 28M | 3 张（仅文档引用的三张） |
| 可复用原型 | 3 份并存、版本混淆 | 1 份，固定在 `docs/prototype/cherry_v2/` |
| `output/` | 100M | 102M（证据归档后略增，结构取代散放） |

**剩余优化空间（本轮未做，需你决定是否继续）**：`tmp/` 根级仍有 685 个 `.log`/`.ts`/`.mjs`/`.mts` 一次性调试文件，进一步瘦身需按“是否被文档引用”逐个判定，属低收益操作。

---

### 六、确认结论与遗留决策

**已确认（你的答复）**

1. `globals.css` 964 个 diff 块：**已自查定性**——是我本轮在这台机器上执行的样式治理（13:12–20:10 连续 14 份备份可证），属真实改动，不回滚；只补 1 处缺失样式 `fg-cs-error`。
2. 默认模型角色：**取 对话模型 / 嵌入模型 / 图片模型**，不做快速、翻译、绘画。
3. 清理：**按 5.2 执行**——已完成，回收 242M。

**遗留决策（需要你一句话）**

1. **图片模型怎么落**：B 方案（角色位先建、显式标注“能力未接入”并禁用）还是 A 方案（同批实现图像生成通道，独立追加一个阶段）？
2. **`fallback_chat` 归置**：同意收进「对话模型」卡片作为“降级模型”高级项，还是保留为并列第四角色？
3. **提交分层授权**：P0 的 4 个提交仍在本机待你授权，未执行任何 commit / push。

---

### 七、本轮执行结果（2026-12-25 执行轮，未提交）

**已落地（代码在工作树，未 commit）**

| 项 | 目标（对齐 Cherry v2） | 实际实现 | 证据 |
| --- | --- | --- | --- |
| 左栏分组 | `已启用 (n)` / `未启用 (n)` 两组，行内开关 | 已按 `status` 分组渲染，行内 `role="switch"`，空组给“没有未启用的服务商”文案 | runtime/desktop_providers.png、mobile_providers.png |
| 单一入口 | 添加服务商只在左栏底部，右栏不再重复放服务商/预设入口 | 左栏底部「+ 添加服务商」，右栏改为选择器面板；选择器打开时左栏搜索框隐藏，全程只有一个搜索框 | desktop_add_provider.png |
| 行内信息密度 | 行 = 图标 + 名称 + 开关（+移动端箭头） | 去掉行内 chevron（桌面）与「自定义」徽标，名称列实测 55px → 142px，完整显示“AMD Radeon 连接池”；移动端按 Cherry 保留右侧箭头 | measure.mjs 输出、两图对比 |
| 详情模型区 | 右侧「获取模型列表」+ `+` 工具条，无模型时空态提示 | 工具条已改；空态为“请选择模型 / 点击上方的获取模型列表按钮添加模型” | 代码 renderModelBlock |
| 默认模型 | 三个角色卡 + 绑定下拉 + 添加模型入口 | 对话模型（含“降级模型”行）/ 嵌入模型 / 图片模型（锁定态“图像生成能力未接入”） | desktop_default_models.png、mobile_default_models.png |
| 移动端角色卡 | 服务商来源不截断 | 来源行改成整行显示、“+ 添加xx模型”独立成行 | mobile_default_models.png |

**与方案的偏差（需知悉）**

1. 启用态复用既有 `model_services.status`，未新增 `is_enabled` 列：避免双轨语义与迁移风险；代价是“停用”会先过 `assertModelsNotInUse`，被默认绑定/知识库引用时返回 `MODEL_IN_USE`，前端 Toast 提示“请先解除绑定再停用”，与 Cherry 的纯可见性开关不同语义。
2. 图片模型按 B 方案落地（角色位已建、显式禁用并标注能力未接入），未实现图像生成通道。
3. `fallback_chat` 已收进对话模型卡片作为“降级模型”行，未做并列第四角色。

**本轮未做（下一轮候选）**

- P4 两个弹窗（添加自定义提供商按官方字段顺序：头像 → 名称 → API 密钥 → 端点 → 取消/添加；添加模型弹窗）仍是既有内联编辑器形态。
- P1 的 `endpoints[]` 多端点、`sort_order` 未落地。

**验证**

- `npx tsc --noEmit` 通过；`npx eslint` 对改动文件 0 warning；`vitest run tests/unit/ui_ai_services.test.ts` 9/9 通过（未跑全量）。
- `next build` 通过；生产模式 + 临时 TLS 反代 + 验收账号 `feedback.admin@local.test` 实机截图 5 张，console error 0。
- 截图在 `output/ui_evidence/20261225_cherry_v2/runtime/`。

### 八、闭环审计（2026-12-25 复核，问题与处置）

**结论：审计出 4 个问题，全部已修（A1 于 2026-12-26 按「先解释再给出口」方案闭环，见 11.3）。**

| 编号 | 问题 | 判定依据（实测） | 处置 |
| --- | --- | --- | --- |
| A1 | 左栏「启用/停用」开关在真实使用态必然失败：服务商下的对话与嵌入模型同时是默认绑定，`updateModelService` 先跑 `assertModelsNotInUse`，直接返回 `MODEL_IN_USE` | 点击后分组仍为「已启用 1 / 未启用 0」，Toast 提示"该服务商下有模型正被默认绑定或知识库引用，请先解除绑定再停用"，开关回弹为开、无错误视觉残留、无双播（`check_disabled_state.png`） | **已闭环（2026-12-26）**：停用前先查 `GET /model-services/{id}/references`，有引用即渲染说明块并给「去默认模型」「去知识库」「知道了」出口；409 兜底走同一块（`ai_services_client.tsx` 停用分支）。原「三选一」方案 A 落地，B/C 作废 |
| A2 | e2e 回归（本轮引入）：`tests/e2e/full_flow.spec.ts` 的 `model_config` 阶段依赖 `.fg-cs-providerlist .fg-preset-chip` | 页面实测该选择器数量 **0**（预设已收进"添加服务商"选择器）；CI `e2e` job 跑 `npm run test:e2e`，该阶段会 30s 超时失败 | **已修**：改为 `.fg-cs-addproviderbtn → .fg-cs-pickergrid → .fg-cs-pickercard(DeepSeek) → #paBaseUrl`；并用真实应用验证该链路可走通。完整 spec 未本地起栈跑，交 CI 复验 |
| A3 | 对比度不达标（本轮引入）：新增 `.fg-cs-fallbackhint`（11.5px）用 `--color-text-subtle` | 实测 4.01:1 < AA 4.5（自底向上合成背景后计算） | **已修**：改用 `--color-text-muted`，复测 4.76:1（暗色 7.26:1） |
| A4 | 死样式：`.fg-cs-providerbadge`（徽标已移除） | 页面该 class 数量 0 | **已清**；`.fg-preset-chip` 系列为历史样式，页面无渲染方，保留待统一清理 |

**复核后判定无问题的项**：选择器打开时全页仅 1 个搜索框（`input[type=search]` 计数 1，`#fgAiSvcSearch` 卸载）；桌面行内箭头 `isVisible=false`、名称列 142px 完整显示，移动端箭头可见；详情、全部模型（2 行）、默认模型绑定读取正常；0 console error；`tsc --noEmit` 干净、`eslint` 改动文件 0 warning、`vitest` 9/9。

**方法说明**：`tests/e2e/text_contrast.spec.ts` 在本地无法执行（它访问 `BRAND_CHECK_BASE_URL` 但未开 `ignoreHTTPSErrors`，撞本地自签证书），故用等效脚本读 `getComputedStyle` 并按 WCAG 2.1 自底向上合成背景算比值，作为该项的替代证据。

### 九、本轮执行结果：页签收敛与用量统计页重建（2026-12-25，未提交）

#### 9.1 依据（官方 v2.2.11）

- 官方设置左栏无「全部模型」页；模型只在各服务商详情里通过「获取模型列表 / 添加」管理。
- 官方用量统计页结构：`概览`（标题 + 区间切换 30/90/365 天）→ 2 列分隔线网格 8 项指标（每项：标签 / 大号数值 / 说明 / 右侧趋势线）→ `每日活动`（标题 + Token·成本 切换 + 覆盖最近一年的热力图 + 少→多 图例）→ `分析`（分组 / 指标 / 粒度 + 柱状·折线·饼图 + 图例）→ `请求` 明细。
- 官方热力图固定覆盖最近一年，不随统计区间切换；已据此实现（`heatmap` 字段独立于 `range`）。

#### 9.2 代码改动

| 文件 | 改动 | 验证 |
| --- | --- | --- |
| `src/app/(app)/ai-services/ai_services_client.tsx` | 删除「全部模型」页签、`'models'` 视图、`renderAllModelsPanel`、`renderAddGroup` | tsc、eslint 0 warning |
| `src/lib/usage/report.ts`（新） | 服务端聚合：30d/90d/1y + 独立 `heatmap`（365 天）；本地日口径 `AT TIME ZONE 'Asia/Shanghai'`；`daily_avg` 按区间天数 | 实机接口 200，90d/1y/非法 range=400 |
| `src/app/api/v1/usage/report/route.ts`（新） | `GET /api/v1/usage/report?range=` | 未登录 401、登录 200 |
| `src/lib/ui/usage_report.ts`（新） | DTO 解析、热力图分列、分组×时间桶矩阵、请求过滤、单位格式化、`rangeCoveringDate` | 单测 18/18 |
| `src/app/(app)/usage/usage_client.tsx` | 重建为 概览 / 每日活动 / 分析 / 请求 四段；删除旧 4 卡 + 模型表；删除页内「全部模型」导航 | 实机截图，0 console error |
| `src/app/globals.css` | 新增 `.fg-usage-*` 样式，全部使用项目既有令牌（`--color-*`、`--cs-*`） | 明暗两套令牌生效 |
| `src/lib/ui/usage_page.ts`、`tests/unit/ui_usage_page.test.ts` | 删除（旧用量页 helper 已无生产引用） | grep 确认 0 引用 |

#### 9.3 与官方的差异（有意保留）

1. 顶部页签形态保留本项目原有设计（用户此前明确「顶部的tab不变」），未改回 Cherry 的左侧竖向设置导航。
2. 配色 / 字体 / 图标 / 文案体系沿用本项目令牌；官方趋势线为绿色，本项目为强调色蓝。
3. 「缓存命中率」在本项目无数据源，显示灰色占位「—」并注明「尚未采集提示词缓存计量」，不填假数字。
4. 「总成本」在模型未配置单价时显示占位「¥—」并注明原因（与官方无成本时的占位形态一致）。

#### 9.4 数据现实（本机真实库）

- `usage_events` 本月窗口内真实记录 18 条、1 个活跃日、11,895 Token、成本 0.0738；`operation` 目前只有 `chat`。
- 因此真实截图热力图仅 1 个深色格、柱图仅 1 根柱；为对比密度另提供一份**明确标注为示例数据**的截屏（路由拦截注入，不写库、不影响真实数据）。

#### 9.5 证据清单（`output/ui_evidence/20261225_cherry_v2/`）

| 文件 | 内容 |
| --- | --- |
| `official/desktop_usage_statistics.jpg` | 官方用量统计原图（2102×1366） |
| `runtime/compare_usage_desktop_vs_official.png` | 官方 vs 实现（示例数据）并排对比 |
| `runtime/compare_usage_desktop_realdata.png` | 官方 vs 实现（真实数据）并排对比 |
| `runtime/desktop_usage_v2.png` / `mobile_usage_v2.png` | 真实数据整页截图（桌面 / 移动） |
| `runtime/preview_usage_desktop_sample_data.png` 等 | 示例数据布局截图（桌面、移动、热力图、折线、饼图） |
| `runtime/desktop_usage_v2_requests.png` | 请求明细表 |
| `runtime/preview_sample_data.json` | 示例数据全文（可复现） |

#### 9.6 未闭环项

2. 模型价格表对 `DeepSeek-V4.1-Flash` / `Xing4.1-Preview` 仍为 0，成本与「总成本」指标受此限制；补价属独立任务。
3. `usage_events` 尚未记录 `embedding` / `connection_test` 与缓存命中，热力图与分组维度目前只反映对话调用。

### 十、全栈闭环补强（2026-12-25 第二轮，未提交）

上一轮只做到“页面结构与官方一致”，但三条链路仍是断的：停用会被 409 顶回来且没有出口、成本恒为 0 且说不清原因、用量只统计对话。本章记录把这四条链路真正接通的做法与证据。

#### 10.1 A1 决策落地：停用改为“先解释、再引导”（方案 B）

不改数据库语义，也不做“确认后自动清绑定”的隐式破坏：停用前先查引用，有引用就把开关点击变成一次可解释的拦截，并给出解除入口。

| 环节 | 实现 |
| --- | --- |
| 新读接口 | `GET /api/v1/model-services/{id}/references` → `{ binding_keys, knowledge_bases:[{id,name}] }`（`src/app/api/v1/model-services/[id]/references/route.ts` + `getModelServiceReferences`） |
| 客户端预检查 | 点击停用先拉引用；为空才发 PATCH，非空则选中该服务并在详情页顶部渲染拦截说明 |
| 兜底 | 若仍收到 409 `MODEL_IN_USE`，解析 `details.binding_keys / knowledge_base_ids` 渲染同一说明，不再只弹 Toast |
| 文案与出口 | “该服务商正在被使用，暂不能停用” + 引用清单（对话默认模型 / 嵌入默认模型 / 知识库名）+ 「去默认模型」「去知识库」「知道了」 |

#### 10.2 成本闭环：单价进库、按真实 token 折算

原来 `pricing.ts` 里两张模型单价写死为 0，报表只能显示“未配置”。改为单价跟着模型走，由使用者在模型编辑里填。

| 层 | 改动 |
| --- | --- |
| 数据库 | 迁移 `0011_add_model_unit_prices.sql`：`models.input_price_per_million / output_price_per_million numeric(12,6) not null default 0` + 两条 0–1e6 范围 check |
| 校验 | `createModelSchema / updateModelSchema` 增加单价字段（0–1e6，`strict`），`ModelDto` 暴露 `input_price_per_million / output_price_per_million` |
| 计价 | `src/lib/model/pricing.ts` 改为纯函数 `estimateCostFromPrice`；`0` 表示未配置，不猜价格 |
| 记录 | 新增 `src/lib/usage/record.ts`：按 `(user, provider, model)` 查单价 → 计算 6 位小数成本 → 写 `usage_events`，写失败只记 warn，不影响主流程 |
| UI | 模型编辑器新增「输入单价 / 输出单价（元 / 百万 token）」，留空即 0；对话模型显示输出单价，嵌入模型只显示输入单价 |
| 报表 | `GET /api/v1/usage/report` 新增 `unpriced_models / unpriced_requests`；总成本卡区分“全未配置→¥—”与“部分未配置→金额 + 另有 N 条未配置单价” |

#### 10.3 计量闭环：embedding 与 connection_test 也进用量

| 调用 | 改动 |
| --- | --- |
| 对话 | `chat/service.ts` 内部函数改名为 `recordChatUsage`，转调统一记录器（成本改由数据库单价决定） |
| 嵌入 | `requestEmbeddingBatch` 返回 `{ vectors, usage }`，解析上游 `usage.prompt_tokens / total_tokens`；网关按每次实际 HTTP 请求记录 `operation='embedding'`，失败也记 `failed`，上游不给 usage 时 token 记 0 而不估算 |
| 连接测试 | `testModelConnection` 结束后记录 `operation='connection_test'`，写真实 `latency_ms` 与成功/失败状态 |

#### 10.4 实测证据（本机真实库，2026-12-25）

```text
GET  /model-services/{id}/references      200 {"binding_keys":["chat","embedding"],"knowledge_bases":[]}
PATCH /model-services/{id} {status:disabled} 409 MODEL_IN_USE {"binding_keys":["chat","embedding"],"knowledge_base_ids":[]}
PATCH /models/{id} {in:2,out:8}           200 → 2 / 8
PATCH /models/{id} {in:-1}                400
POST  /model-services/{id}/test           200，usage 新增 1 条 connection_test（latency 1303ms）
真实对话（带知识库、命中分块）            usage 303+19 token → cost 0.000758（= 303×2 + 19×8 折算，精确吻合）
真实嵌入（Qwen3-Embedding-8B）            prompt_tokens 9（上游返回）→ cost 0.000005（输入单价 0.5）
report.totals.requests 18 → 22            operations: chat / embedding / connection_test 三类齐全
unpriced_models                         先把 DeepSeek 配价后为 []；配价前为 ["DeepSeek-V4.1-Flash"]
```

界面：拦截说明（桌面 / 移动）、模型单价编辑、用量成本卡均已截图，移动端横向溢出 0，console error 0。

#### 10.5 证据清单（`output/ui_evidence/20261225_cherry_v2/closure/`）

| 文件 | 内容 |
| --- | --- |
| `desktop_disable_blocked.png` | 停用拦截说明：引用清单 + 三个出口 |
| `mobile_disable_blocked.png` | 移动端同一拦截态（390×844） |
| `desktop_model_price_editor.png` | 模型编辑器的输入/输出单价（值为 2 / 8） |
| `desktop_usage_cost.png` | 用量统计：总成本 ¥0.07（按单价折算）、请求数 22 含三类操作 |

#### 10.6 仍然没有闭环的部分（如实列出）

1. **缓存命中率**：`usage_events` 无缓存字段，上游也未返回缓存计量，继续显示「—」并注明未采集；要真做需要新增字段并在网关侧解析 `cached_tokens`。
2. **价格需要人工填**：系统不会内置任何厂商价格（不臆造）。未填单价的模型成本为 0，报表会点名是哪些模型。
3. **模型级停用仍是 Toast**：模型行没有像服务商那样的引用说明块，删除/停用被拦时只提示原因；如需一致体验可复用 `references` 思路增加模型级接口。
4. **验证产生的数据**：本机新增 4 个验证会话（成本闭环验证 / 2 / 3）与 4 条 usage 记录，均为本地验收数据，未提交、未同步任何远程环境。
5. 全部改动仍未 commit / push / deploy。

### 十一、把“未闭环”补到终点（2026-12-25 第三轮，未提交）

第十章 10.6 列出的前三条，这一轮全部落到可验证终点：缓存计量有了真实字段与真实采集、未定价模型能一键跳到对应模型去填价、模型级删除不再是“只弹一句 Toast”。

#### 11.1 缓存命中率：字段、解析、统计、展示四段打通

| 层 | 改动 |
| --- | --- |
| 数据库 | 迁移 `0012_add_usage_cached_tokens.sql`：`usage_events.cached_tokens integer NULL` + `check (cached_tokens >= 0)`；**NULL 表示上游没返回，绝不写成 0**，否则会把“未采集”伪装成“零命中” |
| 上游解析 | `ChatUsage` 增 `cached_tokens?: number \| null`；`normalizeUsage` 优先读 `usage.prompt_tokens_details.cached_tokens`，其次读 DeepSeek 原生 `usage.prompt_cache_hit_tokens`，都缺失则为 `null` |
| 落库 | `recordUsageEvent` 增 `cachedTokens` 入参；`chat/service.ts` 透传 `input.usage.cached_tokens ?? null` |
| 统计 | `report.ts` 逐行判断：仅 `cached_tokens` 非 NULL 的行计入 `cached_tokens / cache_reported / cache_hit_rate`（分母只算这些行的 `prompt_tokens`），混合数据不会被摊薄成假命中率 |
| 展示 | 用量页「缓存命中率」卡：`cache_reported` 为真显示百分比 + 「命中 X / 输入 Y」；为假显示「—」+「上游未返回缓存计量」 |

#### 11.2 未定价模型：从“点名”到“能点”

`unpriced_models` 由 `string[]` 改为 `[{ id, name }]`（`report.ts` 用 `unpricedModelIds` 映射模型表主键），前端在概览下方渲染一行提示，模型名是可点按钮，跳 `/ai-services?model=<id>`。

模型服务页新增一次性深链处理：读 `window.location.search` 的 `model`，命中则切到「服务商」页签、选中所属服务商并直接打开该模型的编辑表单（带单价输入）。只处理一次，避免刷新数据后反复抢视图；模型已不存在时提示「未找到要配置的模型，可能已被删除」。

#### 11.3 模型级删除：复用服务商那套“先解释再给出口”

| 环节 | 实现 |
| --- | --- |
| 新读接口 | `GET /api/v1/models/{id}/references` → `{ binding_keys, knowledge_bases:[{id,name}] }`（`getModelReferences`，按 `model_bindings.model_id` 与 `knowledge_bases.embedding_model_id` 反查） |
| 客户端预检查 | 删除按钮不再直接弹确认框：先查引用，有引用就渲染 `#fgAiModelBlock` 说明块；无引用才弹「删除模型」确认 |
| 兜底 | 仍收到 409 `MODEL_IN_USE` 时解析 `details` 渲染同一说明块（服务商停用分支同样改为说明块，不再落到列表横幅） |
| 文案与出口 | 「「X」正在被使用，暂不能删除」+ 引用清单（默认绑定：对话/嵌入/降级模型，知识库名）+ 「去默认模型」「去知识库」「知道了」 |

#### 11.4 实测证据（本机真实库，2026-12-26）

```text
GET  /api/v1/models/{chat}/references      200 {"binding_keys":["chat"],"knowledge_bases":[]}
GET  /api/v1/models/{embed}/references     200 {"binding_keys":["embedding"],"knowledge_bases":[]}
真实对话两次（知识库命中分块）             report.totals.cache_reported=false → true
                                           首行 [DeepSeek-V4.1-Flash, prompt 329, cached 0]
                                           另一行 cached=null（该调用上游未给计量，不伪造成 0）
用量卡实测文案                             "缓存命中率 0% / 命中 0 / 输入 1.1万"
单价清零后                                 unpriced_models=[{"id":"263e7b58-…","name":"DeepSeek-V4.1-Flash"}]
点提示里的模型名                           跳转 /ai-services?model=263e7b58-…，单价输入可见且值为 2
恢复单价                                   unpriced_models=[]，成本卡回到 ¥0.08
点模型行删除（有 chat 绑定）               #fgAiModelBlock 出现，文案含「默认绑定：对话默认模型」
点「知道了」                              说明块移除（count=0）
移动端 390×844                            同链路可用，横向溢出 0
console error                             0（桌面 / 移动全程）
```

定向单测：`ui_usage_report` 20 条（新增「缓存三态不混淆」「未定价对象 + 旧字符串兼容 + 脏数据过滤」两组）、`model_validation` 5、`ui_ai_services` 9，合计 34 条通过；`tsc --noEmit` 与 ESLint 对全部改动文件 0 错 0 警。

#### 11.5 证据清单（`output/ui_evidence/20261225_cherry_v2/closure/`）

| 文件 | 内容 |
| --- | --- |
| `desktop_usage_cache_unpriced.png` | 缓存命中率 0%（命中 0 / 输入 1.1万）+ 未定价提示与可点模型名 |
| `desktop_unpriced_jump_editor.png` | 从用量页点模型名跳到模型编辑，单价输入已带出 |
| `desktop_model_delete_blocked.png` | 模型级删除拦截说明：引用清单 + 三个出口 |
| `mobile_usage_cache.png` | 移动端缓存卡 |
| `mobile_model_delete_blocked.png` | 移动端模型级拦截说明 |

#### 11.6 仍未闭环 / 需人类决定

1. **上游不返回缓存计量时没有数字**：AMD Radeon 连接池只给 `cached_tokens=0`，没有命中场景可造；要看到非零命中率必须换支持 `prompt_cache_hit_tokens / prompt_tokens_details.cached_tokens` 的上游并真实命中缓存，本系统不做任何模拟写入。
2. **单价仍需人工填**：这是设计选择（不内置厂商价目），当前闭环在“能一键定位到要填的模型”，不是“自动定价”。
3. **本机验收数据留存**：本轮新增会话「缓存计量闭环验证」与相关 usage 记录留在本地开发库，未同步远程。

### 附录：本次核查命令与输出摘要

```text
git branch --show-current            → develop
git diff --stat -- src/app/globals.css → 964 个 hunk（忽略空白 2830 增 / 4339 删）
wc -l ai_services_client.tsx         → 2612
wc -l src/app/globals.css            → 19041
du -sh tmp / output                  → 436M / 100M
find tmp -maxdepth 1 -type f | wc -l → 987
find tmp -maxdepth 1 -name "*.png" | wc -l → 297（28M）
pgrep -a postgres / redis-server     → 无运行进程
grep -n "tmp\|output" .gitignore     → tmp/*、output/* 已忽略
```


## 批次 3 定性结论与落地状态（2026-12-29，已完成并提交推送）

- 用户拍板：F01–F07、R01、F24、F25、F31 以及扩展的图片自动索引、分块策略、文本预处理规则、PDF 增强解析、详情页图片理解模型选择器共 16 项**全部实现**，语义/参数/默认值/联动/回落对齐调研参考实现（不照搬源码）；`avatar` 契约残留清理（迁移 0021 已删列，不恢复）。
- 实现落点：导入参数统一进入 `parse_config_json` 与处理链（`import_params.ts`/`chunk_pipeline.ts`/`enrichment.ts`/`import_processor.ts`）；知识库模型绑定用于导入处理与检索（`kb_models.ts`/`retrieval/service.ts`），索引模型切换触发全库向量重建；详情页模型选择器与分块上限按模型能力展示；契约已单独推送 `766ac56`。
- 上述 F 项的「仅前端/假控件/恒 8000/跳转」旧结论均已作废，以本节与 `docs/status/development_task_queue.md` 批次 3 记录为准；代码与单测已完成，2026-12-29 已提交推送 `develop`。

### 17. 2026-12-29 批次 7：输出侧合规检查与资料标签后端残留删除

| 项 | 结论 | 证据 |
| --- | --- | --- |
| T43 输出侧合规 | 新增确定性规则模块 `src/lib/chat/compliance.ts` 并接入 `src/lib/chat/service.ts`：拦截凭据/私钥、系统提示泄露、危险操作指引、自伤指引，命中后不提交违规增量、不保留回答（run `failed`、`answer=null`、`citations=[]`、`error_code=OUTPUT_COMPLIANCE_BLOCKED`），不重试/不降级，SSE `error` 与重放均返回固定可见提示，前端按错误码展示同一提示；敏感话题与合法身份证号码仅标注，在 `done` 前追加一次提示 `delta` 并随回答持久化 | `tests/unit/chat_compliance.test.ts`、`tests/integration/chat.integration.test.ts`、`tests/unit/ui_chat_page.test.ts` |
| 日志脱敏 | `chat.output_compliance` 仅记录 `action`/`error_code`/`rule_ids` 与 run/session ID，不记回答原文、命中词或密钥 | 集成测试断言日志不含合成凭据 |
| 资料标签后端残留 | 删除 `documents?tag=` 解析/校验/过滤与 `POST /documents/batch` 的 `add_tags`/`remove_tags`/`tags` 校验与持久化；批量动作严格只收 `delete`/`move`，单条 PATCH `tags` 保留；契约与 API 文档同步，守卫断言契约不再声明 `tag` 查询参数、批量 `tags` 字段与标签动作 | `tests/unit/ingestion_validation.test.ts`、`tests/integration/documents.integration.test.ts`、`tests/unit/api_contract_guard.test.ts` |
| AI 生成标识 | 按 T38 原口径保留为独立缺口，不在本批宣称闭环 | `docs/status/development_task_queue.md` |

### 2027-01-01 B32C（T126 对话原型全量回流，已验收）缺口与偏离

1. **原型 DOM 有、CSS 缺失**：锁定原型 T56 新增 `.fg-quote-*`、`.fg-refs-meta`、`.fg-refs-card`、`.user-attach-*`、`.fg-src-*`、`.thinking-label` 等类没有对应 CSS 规则；实现按原型 DOM/class 与语义令牌补齐样式，未编辑或复制锁定原型（sha256 `43e392188eaa2ea9a89baba06b0605f52113d934df077e01f319adde64d9ad4a` 未变）。
2. **工具 / skill 调用思考流**：任务与台账提及「顶部总摘要条 + 能力盒内思考行与调用行交错」，但原型无 tool/skill 事件组件、后端 SSE 无 `tool`/`skill` 事件与持久化字段；本批未新增原型外 UI，待原型与后端补齐数据模型。
3. **会员积分前数字不带底色**：当前原型与 App 无积分体系/入口，本批不新增。
4. **上下文计数**：后端无独立 contexts 计数，引用卡 `.is-ctx` 暂按 `citations.length` 展示。
5. **「管理记忆」入口**：原型跳转 `/settings/memory`，设置中心已收敛为 3 页且无 memory 页；实现改为打开对话内既有长期记忆弹窗，需人类拍板确认。
6. **附件接口**：真实上传仅支持知识库文档，无「无知识库通用云附件」；对话 run 附件 DTO 由 `attachment_document_ids` 批量查文档得到，缺失文档跳过。
7. **思考时长**：完成态以 `latency_ms` 近似（至少 1 秒）；中断态无结束时间时回退 1 秒，SSR 初始值确定性避免水合不一致。
8. **原型与 App 路由差异**：原型 `?pv=chat` 为 hash 路由演示数据，App 为 `/` 与 `/chat/[id]`；验收截图对原型注入等价样例数据。
9. **短用户消息气泡宽度（用户拍板确认的偏离）**：锁定原型桌面规则 `min-width: 348px; height: 48px` 会把「你好」等短消息撑宽并在右侧留空；按人类「只改已发送的用户消息气泡、底部输入框不要动」要求，实现改为桌面 `width: fit-content; min-width: 0; min-height: 48px; height: auto; padding: 11px 20px`，移动端补 `width: fit-content`（保留 `max-width: 88%`）；输入框维持 `.composer-float` `158px` / textarea `94px` / toolbar `64px`，发送按钮与暖米灰气泡底色未改；锁定原型未改，原型外缺口仅登记。回归断言见 `tests/unit/ui_feedback_contract.test.ts`。

