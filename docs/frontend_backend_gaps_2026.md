# 前端有字段 / 后端未实现 登记（知识库模块全盘扫描 v5，2026-12-27）

> 范围：知识库模块的全部前端页面（导入、详情、条目列表、条目详情、重索引、知识库列表）与全部相关 API 路由。只登记经源码核对成立的项。
>
> 证据口径：每条给出「文件 + 符号/行号」。否定性结论（“后端没有”）已做四轮复查，方法与结果见第 6 节。v3 修正了 v2 的 3 处表述与 1 处数字错误；v4 从**格式白名单、URL 抓取参数、重复处理选项**三个未扫过的角度新增 4 项，并排除 6 个候选误报；v5 修复了 v4 新增的 F26/F27/F28/R06，修复记录见第 10 节。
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

后端：`src/lib/knowledge/{service,validation}.ts`、`src/lib/ingestion/*`（20 个文件）、`src/app/api/v1/{knowledge-bases,documents,chunks,import-jobs,collections,trash}` 全部路由。

前端共发出 **41 处 API 调用**：GET 18、POST 13、PATCH 7、DELETE 3，覆盖 **17 个端点**（`v2` 里写作「GET 19 / POST 15 / PATCH 6 / DELETE 2」与「13 组路由」，v3 逐文件重算后更正）。

第四轮（v4）额外核对的契约面：`src/lib/ui/kb_import.ts` 全部 21 个导出、`src/lib/ingestion/file_validation.ts` 的 `FORMAT_DEFINITIONS`(14) 与 `EXTENSION_ALIASES`(3)、`importUrlSchema`、`upload.ts` 四值 policy 分支、`documents.ts` 批量分支、`import_processor.ts` 图片分支、配置层配额常量。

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
| F14 | 分块页「插入」按钮 | 条目详情页 | 诚实占位（disabled） | 低 |
| F15 | 搜索配置「结果重排」页签 | 详情页搜索配置 | 诚实占位（disabled） | 低 |
| F16 | 搜索配置「问题优化」页签 | 详情页搜索配置 | 诚实占位（disabled） | 低 |
| F17 | 「保存配置」写 `settings.search` 但不影响后端默认 | 详情页搜索配置 | 半真实（仅 UI 记忆） | 中 |
| F18 | 元数据面板 7 个字段全仓不存在 | 条目详情页元数据 | 假展示 | 高 |
| F19 | 分块页「N 组数据，N 组索引」 | 条目详情页 | 假统计 | 中 |
| F20 | 资料列表固定取前 100 条、无翻页 | 详情页数据集 | 分页缺失 | 高 |
| F21 | 知识库 / 资料列表排序为前端本地排序 | 列表页 | 半真实（仅当前页） | 中 |
| F22 | 知识库 `avatar` 死字段 | 列表/详情/表单 | 死字段 | 低 |
| F23 | 分块页搜索为本地过滤 | 条目详情页 | 半真实（仅当前页） | 低 |
| F24 | 「分块上限」恒显示 8000、无设置入口 | 详情页库信息 | 假展示 | 中 |
| F25 | 「索引模型」控件看似可选、实为跳转 | 详情页库信息 | 假控件 | 高 |
| F26 | URL 导入「内容选择器」从不提交 | 导入页网址页签 | 仅前端 → **已修复**（第 10 节） | 高 |
| F27 | 重复文件三选只剩两值（`skip` 丢失） | 导入页数据预览 | 仅前端 → **已修复**（第 10 节） | 中 |
| F28 | 格式白名单：前端声明 29 种、后端实认 18 种 | 导入页选择文件 | 契约不一致 → **已修复**（第 10 节） | 高 |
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
- 修正 v2 表述：v2 写「业务链路不读」不够准确，实际是**前端读 2 个键、后端零读**。`chunk_limit` 全仓无写入点 → 恒 8000（见 F24）。

**F07 `embedding_model_id`（本轮修正）**

- 实际向量化：`ModelGateway.embedTexts(userId, …)` → `resolveBoundModel(userId, 'embedding')`（`gateway.ts:109`），检索侧 `retrieval/service.ts:302–303` 同样只传 `userId`。→ 库级模型**不参与入库与检索**。
- 但它**参与展示**：`resolveModelNames(kb, models, bindings)`（`kb_detail.ts:384–397`）优先取 `kb.embedding_model_id` 对应的模型名，无则回落用户绑定；详情页「索引模型」直接显示该值（L1665）。
- 后果：若某库 `embedding_model_id` 与用户绑定不同，界面会显示 A、实际用 B → 比“纯装饰字段”更严重，属**误导性展示**。
- 该列唯一的后端业务用途是 `model/service.ts`（L203/667/728）的「被引用模型不许删」校验。

**F08 数据预览**：`buildPreviewChunks(item.text, params.chunkSize)`（L262 → `kb_import.ts:135`）按空行切块，超长块 `step = chunkSize − round(chunkSize × 0.2)`（`kb_import.ts:151`，即 20% 重叠），最多展示 10 块；后端真实重叠 64、切分依据解析器 block（md 按标题、表格按行）→ 预览块数 ≠ `chunk_count`。

**F09 上传进度**：`setInterval` 每 160ms 对 `progress + 21`、封顶 92（L245–256），与 `import_jobs.progress` 无关。

**F10 上传完成判定**：成功后 `patchSource(status:'finish')`、toast「导入成功，请等待训练」、480ms 跳详情页；返回的 `ImportJobDto[]` 被丢弃。真实状态在 `import_jobs.stage/progress` 与 `documents.status`，导入页不展示、不确认 `indexed`。

**F11 三来源差异**：`custom-text` 体仅 `{name, text}`（`customTextSchema` strict，`validation.ts:582`）；`import-url` 体仅 `{urls}`；两者用 env 默认分块参数，无法按次覆盖。

**F26 URL 导入「内容选择器」（v4 新增）**

- 前端：`const [selector, setSelector] = useState('')`（L132），输入框 `fgi-selector-input`（L731–735）+ 可展开说明 `fgi-selector-hint`（L736–737），placeholder 为 `body .content #document`。
- 出：`selector` 变量全文件只出现 7 次，**全部是 state / value / 提示渲染，无一处进入提交体**；网址页签提交体只有 `{ urls }`（L413 附近）。
- 入（后端）：`importUrlSchema` 只含 `urls`，`parseImportUrlInput`（`validation.ts:604`）只做 URL 归一化去重；抓取链路 `url_fetcher.ts` / `html_extraction.ts` / `url_import.ts` grep `selector|css` **零命中** → 后端没有「按 CSS 选择器抽取正文」的概念。
- 后果：用户按提示填了选择器，抓取结果仍由解析器默认规则决定，参数完全无效；而条目详情元数据面板还会展示 `web_selector`（F18 之一），形成「有输入、有回显、实际不动」的闭环假象。

**F27 重复文件三选只剩两值（v4 新增，R02 的成因）**

- UI 提供三选：`(['skip','overwrite','keep'] as const)`（L1227）。
- `applyDuplicates`（L354–365）只把选 `overwrite` 的文件标记 `overwrite: true`，`skip` 与 `keep` 都落为 `overwrite: false`。
- 提交（L392–398）：`item.overwrite ? 'overwrite' : 同名已存在 ? 'keep' : 'reject'` → **`skip` 永不可能发出**。
- 后端四值行为确实不同：`'reject'` 抛错（`upload.ts:355`）、`'keep'` 另存新名（L519）、`'skip'` 直接跳过（L529）。
- `duplicatePolicyForAction`（`kb_import.ts:183`）本来能把三选映射成四值，但**全仓零调用** → 死代码。
- 后果：选「跳过」与选「保留两者」结果相同（都会多存一份），是用户可感知的行为偏差。

**F28 格式白名单不一致（v4 新增，最直接的真实失败）**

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

**R06 `stage`/`progress` 零展示（v4 新增）**

- 后端有：`import_jobs.stage`、`import_jobs.progress` 两列，`GET /api/v1/import-jobs/{id}` 返回完整 job。
- 前端三处都不展示：① 导入页丢弃返回的 `ImportJobDto[]`（F10）；② 条目详情页虽真轮询该接口（L128–168），但只读 `status` 判断 `['queued','running','pending']` 决定是否继续轮询，`stage`/`progress` 从不渲染；③ 详情页「处理状态」弹窗（L1845–1905）只有失败原因列表与空态「所有资料均已成功处理」，无任何进度或阶段。
- 后果：`stage`（如 parsing/embedding）与 `progress`（百分比）这两个最有价值的过程信号，前端一处都没用上；用户在等待期间看不到「卡在哪一步」。

### 4.3 条目详情页（`knowledge_item_detail_client.tsx`）

**F14 插入分块**：`<button disabled title="插入分块暂未开放">`（L388–400）；`/api/v1/chunks` 只有 `[id]` 子路由，无 POST 创建分块 → 诚实占位。

**F18 元数据面板（本轮再复查，结论加强）**

- `buildDocumentMetaFields(doc)` 注释写「only from real document fields」，实际读 `doc.parse_config`（`knowledge_item_detail.ts:208–258`）。
- 展示字段 7 个：`pdf_enhance`、`processing_mode`、`include_title`、`index_images`、`auto_indexes`、`index_size`、`web_selector`。
- 复查（第三次）：全仓 grep 这 5 个下划线键名，**除该展示函数外零命中**；`parse_config` 的写入点共 5 处（`upload.ts:127/471`、`custom_text.ts:231`、`import_processor.ts:1016`、`reindex.ts:87/349/377`），全部只写 `chunk_size` 与 `chunk_overlap`。
- 出：7 行恒为兜底值——「处理模式」永远「分块存储」（恰与真实行为一致）、「索引大小」永远 512、其余永远「No」、`pdf_enhance` 恒等于「是不是 PDF」。

**F19 分块统计**：`{chunks.length} 组数据, {chunks.length} 组索引`（L412）——索引数复用分块数，未按 `index_status`/`enabled` 统计。

**F23 分块搜索**：`keyword = query.trim().toLowerCase()` 本地过滤（L185–188），`CHUNK_PAGE_SIZE = 100`（L40）→ 只在已加载的当页内搜索。

**真实项（反证）**：分块编辑 PATCH `/api/v1/chunks/{id}` 带 `{text, enabled, tags}`（L280），后端 `updateChunkSchema` 三项皆支持；「导出分块」「下载文件」为前端 Blob 直出；「调整训练参数」跳重索引页。

### 4.4 重索引页（`knowledge_item_reindex_client.tsx`）

`POST /api/v1/documents/{id}/reindex` 带 `{chunk_size, chunk_overlap}`（L156），后端 `reindex.ts` 真接收并重建 → 真实，未发现假字段。

### 4.5 知识库列表页（`knowledge_bases_client.tsx`）

**F22 avatar**：创建/编辑只提交 `{name, description}`（L282/L300）；列表卡片（L645–650）与详情页库信息（L1628）都渲染固定 `Icon name="book-open"`，从不读 `kb.avatar`；该列只在备份里被搬运 → 死字段。

**F21 排序**：`sortKnowledgeBases(items, sortKey)`（L233）本地排序，后端 list 无 sort 参数。

## 5. 反向缺口（后端支持、前端未暴露）

| ID | 能力 | 后端证据 | 前端现状 |
| --- | --- | --- | --- |
| R01 | `chunk_overlap` 按次可配（0–400 且 < chunk_size） | `parseUploadForm` + `resolveChunkConfig` | 硬编码 `'64'`，无输入项 |
| R02 | `duplicate_policy` 四值 | `upload.ts` 分支 | 只推导 `overwrite/keep/reject` |
| R03 | 文件夹重命名 / 删除 | `collections/[id]/route.ts` 的 `PATCH`(L21) 与 `DELETE`(L48) | 只有「新建文件夹」 |
| R04 | 单文档移动到文件夹 | `updateDocumentSchema.collection_id` | 详情页 `collection_id` 只作查询过滤（L375），修改只有批量 move（L693） |
| R05 | 库级 `embedding_model_id` 设置 | `assertEmbeddingModelAssignable` | 表单无入口；详情页「索引模型」只跳转（F25） |
| R06 | 任务阶段与进度 | `import_jobs.stage`/`progress` + `GET /import-jobs/{id}` | 三处前端均不渲染，只用 `status` |

## 6. 复查记录

### 6.1 第二轮（v2 时）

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
| F06 是否真的零读 | 全仓 grep `settings.<key>` | **推翻 v2 表述**：前端读 `settings.search`（面板初值）与 `settings.chunk_limit`（展示）；后端零读。新增 F24 |
| F07 是否只是装饰 | 读 `resolveModelNames` 实现 | **修正 v2 表述**：该字段参与「索引模型」展示，但真实向量化用用户绑定 → 误导性展示 |
| 库信息区其余控件 | 逐项读 L1624–1680 | **新增 F25**：「索引模型」是跳转按钮，非选择器 |
| R03 方法是否真存在 | 读 `collections/[id]/route.ts` 导出 | `PATCH` + `DELETE` 均在，R03 升级为“接口完整、前端缺入口” |
| R04 是否另有入口 | grep `移动到\|collection_id` in 详情页 | 仅查询过滤与批量 move → 无单文档移动 |
| 检索侧是否用 kb 模型 | grep `embedTexts` in `retrieval/` | 只传 `userId` → F06/F07 结论成立 |
| F12 是否有隐藏评测实现 | `find api -iname '*eval*'` | 仅 `retrieval-logs` → 无评测接口 |
| F20 是否有滚动加载 | grep `IntersectionObserver\|loadMore\|onScroll\|setPage` | 零命中 → 无隐式分页 |
| 调用计数 | 逐文件重算 41 处 | **纠正 v2 数字**：GET 18 / POST 13 / PATCH 7 / DELETE 3（v2 写的 19/15/6/2 有误），端点 17 个 |

### 6.3 第四轮（v4，换角度：不再重复已登记项，专查此前没碰过的三条契约面）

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
| P2 | R01–R05 | 补入口或写明不支持 |

## 8. 与 T39 / GB-Z 253—2026 的关系

- 评测只用三个真实生效参数：`chunk_size=1000`、`chunk_overlap=64`、`duplicate_policy=reject`，不受 F01–F28 影响。
- F01、F03、F04、F18 属「能力声明与实际不符」，对应 GB/Z 253—2026 的 6.3.1（切分规则应可配置）与 6.4（知识增强）；F07/F25 涉及 6.5（索引与向量模型一致性），应在 T44/T45 之前先定性。
- F28（格式白名单）属「可用性缺陷」而非能力声明问题，但它会让 T39 的正式上传链路在选到上述 12 类文件时必然失败 —— 因此 T39 的语料文件必须限定在 `pdf/docx/pptx/xlsx/txt/md/csv/json/html/png/jpg/webp/gif` 之内。

## 9. 变更记录

- 2026-12-27 v5：按用户要求修复 v4 新增的四项（F26/F27/F28/R06），代码与用例均已落地，未提交、未部署；细节见第 10 节。
- 2026-12-27 v4：第四轮复查，换角度查未扫过的契约面。新增 F26（URL 内容选择器从不提交）、F27（重复三选丢失 `skip`，`duplicatePolicyForAction` 为死代码）、F28（格式白名单前端 29 / 后端 18，差 12 项）、R06（`stage`/`progress` 零展示）；排除 6 项候选误报（列表统计为真、配额一致、图片已如实标注、重索引诚实禁用、批量标签真实、文件夹可逐层进入）。未改代码、未提交。
- 2026-12-27 v3：第三轮复查。加强 F18 证据（5 键全仓零命中）、修正 F06/F07 表述、新增 F24/F25、补 R03 方法核实、纠正 API 调用计数（19/15/6/2 → 18/13/7/3）、补“无滚动加载/无评测接口”两条反证。未改代码、未提交。
- 2026-12-27 v2：全模块扫描，新增 F12–F23、R03–R05，撤回删除载荷误报。
- 2026-12-27 v1：导入页 F01–F11、R01–R02 初版。

## 10. 修复记录（v5，2026-12-27）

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
