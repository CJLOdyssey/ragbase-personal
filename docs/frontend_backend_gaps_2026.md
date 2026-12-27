# 前端有字段 / 后端未实现 登记（知识库模块全盘扫描，2026-12-27）

> 范围：知识库模块的全部前端页面（导入、详情、条目列表、条目详情、重索引、知识库列表）与全部相关 API 路由。只登记经源码核对成立的项。
>
> 证据口径：每条给出「文件 + 符号/行号」。否定性结论（“后端没有”）已做四轮复查，方法与结果见第 6 节。本文件始终只有这一份，历次复查在原文上修订，不另存副本。上一轮从**格式白名单、URL 抓取参数、重复处理选项**三个角度新增 4 项（F26/F27/F28/R06），已修复，记录见第 10 节；本轮（第五轮）改查**任务生命周期、标签与日志、分页与重复判定**三类此前未碰过的面，新增 F29–F35、R07–R11，并排除 13 个候选误报（见 6.4）。
>
> 本轮只做登记与定性，不改代码、不改界面、不提交。

## 1. 判定口径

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

## 2. 扫描范围

前端 6 个页面组件共 7,030 行：`knowledge_bases_client.tsx`(1027)、`knowledge_base_detail_client.tsx`(2315)、`knowledge_base_import_client.tsx`(1265)、`knowledge_items_client.tsx`(1173)、`knowledge_item_detail_client.tsx`(625)、`knowledge_item_reindex_client.tsx`(546)；UI 逻辑 `src/lib/ui/{kb_detail,kb_import,knowledge_item_detail,knowledge_items}.ts`。

> **2026-12-27 范围变更**：`knowledge_items_client.tsx` / `knowledge_item_detail_client.tsx` / `knowledge_item_reindex_client.tsx` 与对应 `src/lib/ui/knowledge_items.ts`、`knowledge_item_detail.ts` 已随「资料管理整簇删除」移除（见 §11）。当前扫描范围为 3 个页面组件 + `kb_detail.ts` / `kb_import.ts` / `import_job.ts`。

后端：`src/lib/knowledge/{service,validation}.ts`、`src/lib/ingestion/*`（20 个文件）、`src/app/api/v1/{knowledge-bases,documents,chunks,import-jobs,collections,trash}` 全部路由。

前端共发出 **41 处 API 调用**：GET 18、POST 13、PATCH 7、DELETE 3，覆盖 **17 个端点**（初次统计写作「GET 19 / POST 15 / PATCH 6 / DELETE 2」与「13 组路由」，逐文件重算后更正）。

第五轮额外核对的面：`import-jobs/{id}/cancel`、`import-jobs/{id}/retry`（后端实现 vs 前端入口）、`retrieval-logs` 接口与 `retrievalLogs` 表、`chunks.tags` 在检索链路的引用情况、知识库列表与资料列表的 `has_more` 处理、`upload.ts` 的 `matchReasons` 与前端 `applyDuplicates` 判重口径、`ALLOWED_UPLOAD_FIELDS` 的 `collection_id`、`documents?tag=` 与前端 `ItemsFilters`。

第四轮额外核对的契约面：`src/lib/ui/kb_import.ts` 全部 21 个导出、`src/lib/ingestion/file_validation.ts` 的 `FORMAT_DEFINITIONS`(14) 与 `EXTENSION_ALIASES`(3)、`importUrlSchema`、`upload.ts` 四值 policy 分支、`documents.ts` 批量分支、`import_processor.ts` 图片分支、配置层配额常量。

## 3. 结论总表

| ID | 项 | 位置 | 判定 | 严重度 |
| --- | --- | --- | --- | --- |
| F01 | 处理方式（分块存储 / 问答对提取） | 导入页参数设置 | 仅前端 | 高 |
| F02 | 分块条件「原文长度大于 N」 | 导入页参数设置 | 仅前端 | 中 |
| F03 | 索引增强「将标题加入索引」 | 导入页参数设置 | 仅前端 | 高 |
| F04 | 索引增强「自动生成补充索引」 | 导入页参数设置 | 仅前端 | 高 |
| F05 | 分块参数 默认 / 自定义 切换 | 导入页参数设置 | 仅前端（控制流） | 低 |
| F06 | 知识库 `settings` | 创建/更新知识库 | 装饰字段（前端读 2 键、后端零读） | 中 |
| F07 | 知识库 `embedding_model_id` | 创建/更新知识库 | 装饰字段，但**参与展示** | 高 |
| F08 | 数据预览分块算法（20% 重叠） | 导入页数据预览 | 前端模拟 | 中 |
| F09 | 上传进度条（定时器递增） | 导入页确认上传 | 前端模拟 | 中 |
| F10 | 上传结果不回显 stage/progress/indexed | 导入页确认上传 | 反馈缺失 | 高 |
| F11 | 自定义文本 / URL 导入无分块参数 | 导入页另两页签 | 能力不对等 | 中 |
| F12 | 详情页「评测」tab | 详情页 | 诚实占位（可点，仅 toast） | 低 |
| F13 | 搜索结果卡「编辑数据」 | 详情页搜索 | 诚实占位（仅 toast） | 中 |
| F14 | 分块页「插入」按钮 | 条目详情页 | 诚实占位（disabled） | 低 · **已作废**（页已删，见 §11） |
| F15 | 搜索配置「结果重排」页签 | 详情页搜索配置 | 诚实占位（disabled） | 低 |
| F16 | 搜索配置「问题优化」页签 | 详情页搜索配置 | 诚实占位（disabled） | 低 |
| F17 | 「保存配置」写 `settings.search` 但不影响后端默认 | 详情页搜索配置 | 半真实（仅 UI 记忆） | 中 |
| F18 | 元数据面板 7 个字段全仓不存在 | 条目详情页元数据 | 假展示 | 高 · **已作废**（页已删，见 §11） |
| F19 | 分块页「N 组数据，N 组索引」 | 条目详情页 | 假统计 | 中 · **已作废**（页已删，见 §11） |
| F20 | 资料列表固定取前 100 条、无翻页 | 详情页数据集 | 分页缺失 | 高 |
| F21 | 知识库 / 资料列表排序为前端本地排序 | 列表页 | 半真实（仅当前页） | 中 |
| F22 | 知识库 `avatar` 死字段 | 列表/详情/表单 | 死字段 | 低 |
| F23 | 分块页搜索为本地过滤 | 条目详情页 | 半真实（仅当前页） | 低 · **已作废**（页已删，见 §11） |
| F24 | 「分块上限」恒显示 8000、无设置入口 | 详情页库信息 | 假展示 | 中 |
| F25 | 「索引模型」控件看似可选、实为跳转 | 详情页库信息 | 假控件 | 高 |
| F26 | URL 导入「内容选择器」从不提交 | 导入页网址页签 | 仅前端 → **已修复**（第 10 节） | 高 |
| F27 | 重复文件三选只剩两值（`skip` 丢失） | 导入页数据预览 | 仅前端 → **已修复**（第 10 节） | 中 |
| F28 | 格式白名单：前端声明 29 种、后端实认 18 种 | 导入页选择文件 | 契约不一致 → **已修复**（第 10 节） | 高 |
| F29 | 「测试历史」只存内存、刷新即清空 | 详情页搜索 | 假持久化（后端有检索日志与接口） | 高 |
| F30 | 分块标签可编辑、检索零读取 | 条目详情页 | 装饰字段 | 中 · **已作废**（页已删，见 §11） |
| F31 | 「文本理解模型」控件只跳转 | 详情页库信息 | 假控件（与 F25 同构） | 中 |
| F32 | 知识库列表固定 100 条、无翻页 | 知识库列表 | 分页缺失（当前配额 50，尚未可触发） | 低 |
| F33 | 分块重建失败无原因、无重试入口 | 条目详情页 | 反馈缺失 | 中 · **已作废**（页已删，见 §11） |
| F34 | 重复判定口径不一致：前端只看文件名、后端看名称+内容哈希 | 导入页数据预览 | 契约不一致 | 高 |
| F35 | 文件图标仍把 `bmp` 判为图片 | `kb_detail.ts` | 残留分支（与 F28 冲突） | 低 |
| F36 | 资料管理「更多」浮层：原型无「批量选择」入口，实现有（原型资料页无批量模式） | 资料管理页 ⋯ 浮层 | 原型缺能力（实现为基准，未改实现、未在原型造死按钮） | 低 · **已作废**（页已删，见 §11） |
| R01 | `chunk_overlap` 后端可配、前端写死 64 | 导入页 | 反向缺口 | 中 |
| R02 | `duplicate_policy` 四值、`skip` 永不产生（成因见 F27） | 导入页 | 反向缺口 | 低 |
| R03 | 文件夹重命名 / 删除 | 后台 `PATCH`+`DELETE /collections/{id}` 完整，前端只有新建 | 反向缺口 | 中 |
| R04 | 单文档移动到文件夹（`PATCH documents.collection_id` 支持，前端只用批量移动） | 详情页/条目页 | 反向缺口 | 低 |
| R05 | `embedding_model_id` 无任何设置入口 | 知识库表单 | 反向缺口 | 中 |
| R06 | `import_jobs.stage/progress` 全站零展示 | 导入页/详情页/条目页 | 反向缺口 → **已修复**（第 10 节） | 中 |

## 4. 分组明细

### 4.1 导入页（`knowledge_base_import_client.tsx`）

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

### 4.2 详情页（`knowledge_base_detail_client.tsx`）

**F12 评测 tab**：`setTab('eval')` + `showToast('评测功能将在后续版本开放')`（L949–956）；无 `eval` 路由（全仓 `find api -iname '*eval*'` 仅命中 `retrieval-logs`，属日志）。tab 带 `aria-disabled` 但仍可点击。

**F13 编辑数据**：搜索结果卡按钮 `showToast('资料详情与分块编辑将在后续版本开放')`（L1571），无跳转。

**F15 / F16 重排与问题优化**：页签 `['rerank','结果重排']`、`['optimize','问题优化']`（L2201–2203）；面板为 `<input type="checkbox" disabled>` + 「当前版本未配置 Rerank 能力 / 未开放」（L2300–2311）；结果「测试参数」表两列硬编码「关闭」（L1533–1545）。与后端 `RAG_RERANK_ENABLED` 启动强制 false 一致 → 诚实占位。

**F17 保存配置**：`saveSearchConfig`（L757–780）PATCH `{settings: {...kb.settings, search}}`；读回 `effectiveSearchConfig`（`kb_detail.ts:139`）。检索接口每次要求显式传 `top_k/threshold/search_mode`（`buildSearchRequestBody`，`kb_detail.ts:199`），聊天问答用 env 默认 → 保存值只作面板初值。

**F20 资料列表分页**：固定 `{page:1, page_size:100}`（L371/L403）；后端两处均返回 `has_more`（`documents.ts:225`、`knowledge/service.ts:288`），前端不读、无翻页控件、无滚动加载（复查 grep `IntersectionObserver|loadMore|onScroll|setPage` 零命中）→ 第 101 份起不可见。

**F21 排序**：`sortDocuments(...)`（L528）本地排序；两个 list 接口均无 `sort` 参数 → 仅当页内有效。

**F24 分块上限**：库信息区展示 `chunkLimitFromSettings(kb.settings)`（L1652 → `kb_detail.ts:399–404`），默认 8000；全仓无 `chunk_limit` 写入点 → 恒显示 8000，且无任何设置入口。

**F25 索引模型控件**：库信息区「索引模型」是 `button.fg-model-select` 带下拉箭头（L1656–1675），`onClick` 仅 `router.push('/ai-services')`；显示的模型名来自 `resolveModelNames`（优先 `kb.embedding_model_id`）。→ 看似库级模型选择器，实际是跳转，且在此处无法修改 `embedding_model_id`。

**R06 `stage`/`progress` 零展示（第四轮发现，已修复，见 10.4）**

- 后端有：`import_jobs.stage`、`import_jobs.progress` 两列，`GET /api/v1/import-jobs/{id}` 返回完整 job。
- 前端三处都不展示：① 导入页丢弃返回的 `ImportJobDto[]`（F10）；② 条目详情页虽真轮询该接口（L128–168），但只读 `status` 判断 `['queued','running','pending']` 决定是否继续轮询，`stage`/`progress` 从不渲染；③ 详情页「处理状态」弹窗（L1845–1905）只有失败原因列表与空态「所有资料均已成功处理」，无任何进度或阶段。
- 后果：`stage`（如 parsing/embedding）与 `progress`（百分比）这两个最有价值的过程信号，前端一处都没用上；用户在等待期间看不到「卡在哪一步」。

### 4.3 条目详情页（`knowledge_item_detail_client.tsx`，已删除）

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

### 4.4 重索引页（`knowledge_item_reindex_client.tsx`，已删除）

> 页面已删；后端重建索引服务保留（被备份导入自动重建使用），见 §11。

`POST /api/v1/documents/{id}/reindex` 带 `{chunk_size, chunk_overlap}`（L156），后端 `reindex.ts` 真接收并重建 → 真实，未发现假字段。

### 4.5 知识库列表页（`knowledge_bases_client.tsx`）

**F22 avatar**：创建/编辑只提交 `{name, description}`（L282/L300）；列表卡片（L645–650）与详情页库信息（L1628）都渲染固定 `Icon name="book-open"`，从不读 `kb.avatar`；该列只在备份里被搬运 → 死字段。

**F21 排序**：`sortKnowledgeBases(items, sortKey)`（L233）本地排序，后端 list 无 sort 参数。

### 4.6 第五轮新发现（跨页面：任务生命周期 / 标签 / 日志 / 分页）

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

## 5. 反向缺口（后端支持、前端未暴露）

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

## 6. 复查记录

### 6.1 第二轮

| 复查项 | 方法 | 结果 |
| --- | --- | --- |
| F01–F04 有无后端 | 全仓 grep 四组键名（排除导入页） | 仅 `knowledge_item_detail.ts` 展示层命中 → 后端确无，并发现 F18 |
| F06 是否被读 | grep `settings.search` | 仅前端读回 → 当时判「后端不读」 |
| F07 是否参与选模型 | grep `embeddingModelId` + `embedTexts` 签名 | 仅 service 读写 + 删除校验 |
| F20 分页 | 后端 `has_more` 两处 vs 前端 | 前端不用 |
| F21 排序 | grep `sort` in 两个 list query | 无参数 → 本地排序 |
| 调用是否存在路由 | 41 处逐条比对 `route.ts` | 全部存在，无 404 级调用 |
| 删除单文档载荷 | 复核 `knowledge_items_client.tsx:335–341` | 实为 `DELETE` 无 body，撤回误报 |

### 6.2 第三轮（本轮，重点复查否定性结论）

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

### 6.3 第四轮（换角度：不再重复已登记项，专查此前没碰过的三条契约面）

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

### 6.4 第五轮（换角度：任务生命周期 / 标签与日志 / 分页 / 重复判定）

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

## 7. 处置建议（等你拍板，不动手）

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

## 8. 与 T39 / GB-Z 253—2026 的关系

- 评测只用三个真实生效参数：`chunk_size=1000`、`chunk_overlap=64`、`duplicate_policy=reject`，不受 F01–F28 影响。
- F01、F03、F04、F18 属「能力声明与实际不符」，对应 GB/Z 253—2026 的 6.3.1（切分规则应可配置）与 6.4（知识增强）；F07/F25 涉及 6.5（索引与向量模型一致性），应在 T44/T45 之前先定性。
- F28（格式白名单）属「可用性缺陷」而非能力声明问题，但它会让 T39 的正式上传链路在选到上述 12 类文件时必然失败 —— 因此 T39 的语料文件必须限定在 `pdf/docx/pptx/xlsx/txt/md/csv/json/html/png/jpg/webp/gif` 之内。

## 9. 复查与变更记录

按时间倒序，全部改动都写在本文这一份文件里，不产生副本、不编号版本。

- **2026-12-27（原型死代码清理，按实现为基准）**：把原型里「实现没有、也无后端」的东西一次删净，并核对「更多」浮层。① 评测：删占位面板 CSS 与 `_psPrevViewKbDetail`/`renderFgCollections` 包装（`ui.kbTab==='eval'` 归零），评测 tab 与实现一致只弹「评测功能将在后续版本开放」；② 结构化标签底座：删 `state.kbTags` 种子、`fgTagsOf/fgTagTypeLabel/fgTagValText/fgColTagList`、`fgOpenColTagSet/fgSaveColTags/renderFgColTagSet/fgOpenBatchTag/fgBatchTagSelect/fgBatchTagToggle/renderFgBatchTags`、`colTags` 字段与持久化键、v17「停用标签」补丁与 `.fg-tag-manage*`/`.fg-tag-pill*`/`.fg-tagfilter-group`/`.fg-coll-tags` 样式；自由文本标签（chips、按标签筛选、批量加/移除标签）保留，与实现一致；③ 更多浮层：删无后端的「下载」「分配知识库」与不可达 `ui.kbItemMenu`（设为 null 后无人打开）、`assignKb` 分支与 `renderAssignKbModal`/`assignItemKb`，补「查看详情」，现为查看详情/重命名/标签/删除；④ 文案：备份说明去掉「评测」、关于弹窗版本行改「多库检索与问答」。复核结果：`colTags/kbTags/fgTagsOf/fgColTagList/fgOpenColTagSet/renderFgColTagSet/renderFgBatchTags/fgOpenBatchTag/fgBatchTagSelect/fgSaveBatchTag/fgBatchDownloadCollections/assignKb/kbItemMenu` 全部 0 命中；33 个 script 块逐块 `node --check` 通过；六页回归零 JS 报错。遗留一条新缺口（见 F36）。
- **2026-12-27（第五轮复查）**：改查任务生命周期、标签与日志、分页与重复判定四类面。新增 F29（测试历史仅内存，后端检索日志与接口都在）、F30（分块标签检索零读取）、F31（文本理解模型只跳转）、F32（知识库列表无翻页，配额 50 下不可触发）、F33（分块重建失败无原因无重试）、F34（重复判定前端只按名、后端按名+内容哈希）、F35（图标正则残留 bmp）；新增反向缺口 R07（取消任务无入口）、R08（重试任务无入口）、R09（检索日志无入口）、R10（导入不能指定文件夹）、R11（全局列表无标签筛选）；排除 13 个候选误报（见 6.4）。
- **2026-12-27（第四轮复查）**：换角度查未扫过的契约面。新增 F26（URL 内容选择器从不提交）、F27（重复三选丢失 `skip`，`duplicatePolicyForAction` 为死代码）、F28（格式白名单前端 29 / 后端 18，差 12 项）、R06（`stage`/`progress` 零展示）；排除 6 项候选误报（列表统计为真、配额一致、图片已如实标注、重索引诚实禁用、批量标签真实、文件夹可逐层进入）。
- **2026-12-27（第四轮修复）**：修复上述四项，代码与用例落地，细节见第 10 节。
- **2026-12-27（第三轮复查）**：加强 F18 证据（5 键全仓零命中）、修正 F06/F07 表述、新增 F24/F25、补 R03 方法核实、纠正 API 调用计数（19/15/6/2 → 18/13/7/3）、补「无滚动加载 / 无评测接口」两条反证。
- **2026-12-27（第二轮复查）**：全模块扫描，新增 F12–F23、R03–R05，撤回删除载荷误报。
- **2026-12-27（首轮）**：导入页 F01–F11、R01–R02 初版。

## 10. 修复记录（2026-12-27）

四项修复均已落到源码与用例，**未提交、未部署**；界面截图因本机无 PostgreSQL/Redis 无法加载真实数据，见 10.5。

### 10.1 F28 格式白名单对齐

- 后端：`src/lib/ingestion/file_validation.ts` 的 `EXTENSION_ALIASES` 增加 11 条纯文本等价映射（`tsv/xml/yaml/yml/log/js/ts/py/css/sql → txt`、`ipynb → json`）；新增导出 `ACCEPTED_UPLOAD_EXTENSIONS`（格式名 + 别名全集）。
- 前端：`src/lib/ui/kb_import.ts` 的 `IMPORT_FORMATS` 与 `isImageImportName` 移除 `.bmp`（后端无 bmp magic 定义，bmp 文件本就 415）。
- 守卫：`tests/unit/ui_kb_import.test.ts` 新增「IMPORT_FORMATS ⊆ ACCEPTED_UPLOAD_EXTENSIONS」断言，并断言 `bmp` 不被接受 → 任一侧再漂移即红。
- 结果：前端 28 项全部被后端接受，不再出现「走完四步最后 415」。

### 10.2 F27 重复处理恢复四值语义

- `SourceItem.overwrite: boolean` → `duplicateChoice: DuplicateAction | null`；`applyDuplicates` 按每个文件的选择写回（skip 的文件移出队列，overwrite/keep 写进对应字段）。
- 提交改为调用 `duplicatePolicyForItem(choice, hasSameName)`：用户选择优先，否则同名兜底 `keep`、无同名 `reject`。
- 删除死代码 `duplicatePolicyForAction`（全仓零调用），用可测的 `duplicatePolicyForItem` 取代；单测覆盖 `null/reject`、`null/keep`、`skip`、`overwrite`、`keep` 五种组合。
- 结果：勾「跳过」真的发 `skip`，「覆盖」发 `overwrite`，「仍要导入」发 `keep`，R02 同步消失。

### 10.3 F26 内容选择器接通后端

- 后端：`importUrlSchema` 增加可选 `selector`（1–200 字，strict 白名单仍限 url/selector 两键）；`parseImportUrlInput` 返回归一化后的 `selector`；`createUrlImports` 把它写进 `documents.parse_config.web_selector`，并纳入 `buildImportUrlRequestHash`（避免不同选择器命中同一幂等键）。
- 抓取侧：`html_extraction.ts` 新增 `selectHtmlScope(html, selector)`，支持 `tag` / `.class` / `#id` 及空格后代组合（不支持属性选择器与伪类），命中后只把该元素内部交给现有分词器；`document_parser` 的 html 分支接受 `htmlSelector`，**匹配不到抛 `IMPORT_FAILED / selector_not_matched`**（不静默回落整页）。
- worker：`import_processor.ts` 新增 `readWebSelector(parse_config)`，URL 分支按它裁剪正文。
- 前端：提交体按是否填写附带 `selector`，提示文案补「支持标签/.class/#id 与后代组合；匹配不到会明确报错」。
- 用例：`tests/unit/document_parser.test.ts` 覆盖后代选择器命中、复合选择器 `main div.content` 命中、`#not-exist .inner` 明确报错，并断言导航文字与脚本内容不被抽取。

### 10.4 R06 / F10 真实进度与 indexed 判定

- 删除导入页的假进度定时器（原 `setInterval` 每 160ms `+21%`、封顶 92）。
- 上传/URL/自定义三条分支统一解析响应里的任务（上传与 URL 返回 `jobs[]`，自定义文本返回单个 job 对象），把 `jobId`、`documentId`、`stage` 写进条目，状态改为 `processing`。
- 新增轮询：每 2.5s 查 `GET /api/v1/import-jobs/{id}` 刷新 `stage/progress`；`status=failed` 显示失败原因；`status=succeeded` 后再查 `GET /api/v1/documents/{id}`，**只有 `status=indexed` 才标完成**，`documents.status=failed` 显示「索引失败，请在资料列表重新处理」。
- 展示：文件行表头「文件上传进度」→「处理进度」，文案为「阶段 + 百分比」（如「向量化 40%」）；确认页新增 `processing` 标签同样显示阶段与百分比。
- 防重复：`processing` 项不再被重新提交，上传按钮在处理中禁用。
- 自动跳转只在**全部资料 `indexed` 之后**触发（提示「导入完成，资料已可检索」+ 480ms 后进入知识库）；排队/处理中不跳转。E2E 完成态等待由 15s 放宽到 60s，与「必须等 indexed」的新语义对齐。
- 阶段文案：`kb_import.ts` 新增 `importStageLabel`（upload/parse/clean/chunk/embed/index → 上传/解析/清洗/分块/向量化/写索引）。

### 10.5 验证结果与未完成项

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 通过（零错误） |
| `eslint`（11 个改动文件，`--max-warnings=0`） | 通过 |
| `prettier --write`（同 11 个文件） | 通过 |
| 定向单测 `ui_kb_import` / `document_parser` / `ingestion_validation` | 3 文件 32 例全绿 |
| 界面截图（改前/改后） | **未完成**：本机无 PostgreSQL/Redis，导入页停在「加载失败」，无法截到真实进度与重复弹窗。需在带数据库的环境（生产实例或 CI 集成环境）补拍后由你拍板 |
| `next build` | 未跑：本机 3 GB 内存、2 核，按既定分工交给 CI |

留待你拍板的两点：① 详情页「处理状态」弹窗仍只列失败明细，若要显示进度需后端给 documents 附带最新 job 或按 document_id 查询 job（新接口）；② `.bmp` 已从前端白名单移除，若你确实要支持 bmp，需要后端补 `bm` magic 检测与图片格式定义，而不是只改前端。

## 11. 资料管理整簇删除（2026-12-27）

> 结论：`/knowledge-items`（资料管理列表）、`/knowledge-items/{id}`（资料详情/分块编辑）、`/knowledge-items/{id}/reindex`（重建索引）三页被判定为历史残留（用户定性「三流 / 残留没删干净」），**前端与后端一起删净**，不再按缺口补齐。

### 11.1 删了什么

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

### 11.2 保留了什么（刻意未删）

- 后端重建索引能力：`src/lib/ingestion/reindex.ts` 与 `POST /api/v1/documents/{id}/reindex` 仍在，被「备份导入后自动重建索引」链路使用；`documents` / `chunks` 数据层与全部检索接口未动。
- 资料的全部管理动作（重命名/删除/移动/标签/批量）都以**知识库详情页**（`/knowledge-bases/{id}`）为唯一入口，能力未缩水。

### 11.3 入 → 出

- 入口侧：全站 `href="/knowledge-items"` 归零；知识库列表卡片、详情页数据集、搜索结果、备份恢复流程均不指向该簇。
- 出口侧：直接访问 `/knowledge-items*` 在构建产物路由清单（`.next/app-path-routes-manifest.json`）中不存在，`grep -r "knowledge-items" .next` 零命中；应用层由登录中间件先重定向到 `/login`，登录后落到 Next 的 404。

### 11.4 验证

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 通过 |
| `npx eslint src scripts tests --max-warnings=0` | 通过 |
| 全量单测 `tests/unit` | 68 文件 448 例全绿（含新增反向断言；另修既有脆弱点：`security_regression_scan` 对 git status 里已删除文件 `statSync` 抛 ENOENT，改为 `existsSync` 守卫） |
| `npm run build` | 成功，路由清单无 `knowledge-items` |
| 原型语法 | 33 个 `<script>` 块逐块 `node --check` 通过；31 个 style 块 postcss 解析 **0 错误**（既有笔误 `just-center` 已一并修正） |
| 原型回归 | `/knowledge-items` 显示「页面不存在」，其余 6 页零 pageerror；两轮样式清理前后 7 屏逐像素差异均为 0（`output/ui_evidence/tag_survey/72_deadcss_*.png` vs `71_after_css_*.png`） |
| 实现侧截图 | **已补（2026-12-28）**：云主机从源码重建 PostgreSQL 19.0 + pgvector 1.0.0 + Redis 8.12.2 后，真实登录 `dev@local.test` 抓 7 屏：知识库列表 / 知识库详情（3 份资料、chips 正常）/ 对话 / 模型服务 / 设置 / 用量 / **`/knowledge-items` → HTTP 404「页面不存在」**，零 pageerror；图见 `output/ui_evidence/local_start/` |

### 11.5 关联作废

F14 / F18 / F19 / F23 / F30 / F33 / F36 与 R04 中「条目页」那一半随页面删除作废；知识库详情页相关的 F20 / F21 / F24 / F25 / F29 / F31 / F35、导入页相关的 F01–F13 / F26–F28 / F34、以及 R01–R03 / R05 / R07–R11 仍然有效。
