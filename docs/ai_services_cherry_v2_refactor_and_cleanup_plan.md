# 模型服务页 Cherry Studio v2 结构对齐：改造方案与清理方案

- 文档状态：三项确认已答复（2026-12-25），清理已按 5.2 执行完毕；改造 P1 起待授权进入实现
- 编写日期：2026-12-25
- 事实基准：Cherry Studio v2.2.11 官方文档仓库（`CherryHQ/cherry-studio-website`）当前内容与截图
- 作用范围：`设置 → 模型服务`（服务商 / 默认模型 / 全部模型），不改知识库、对话、工具与 MCP

---

## 一、现状核查（已实测，非推断）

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

## 二、差距清单（当前实现 vs Cherry v2 官方）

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

## 三、改造方案

### 3.1 前置：P0 基线与提交分层（必须最先做）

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

#### 3.1.1 `globals.css` 改动性质裁定（已核实，2026-12-25）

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

### 3.2 P1 数据层：服务商启用态与多端点

| 改动 | 内容 |
| --- | --- |
| 数据表 | `ai_service` 增加 `is_enabled boolean not null default true`、`sort_order int`；新增 `ai_service_endpoint` 表（`service_id`、`type`、`base_url`、`is_default`、`auth_kind`） |
| 迁移 | 新增迁移脚本，现有服务商回填 `is_enabled = true`，并把现有 `base_url` 迁为一条默认端点 |
| DTO | 服务商列表返回 `enabled` 与 `endpoints[]`；未携带新字段的旧客户端按 `true` 处理 |
| 语义 | 「启用」只影响是否出现在对话模型选择器，不删除配置、不影响已绑定默认模型 |

**验收**：迁移在本地数据库执行通过；回填后服务商数量与启用数量与原状一致；关闭启用后该服务商模型不出现在选择器，重新开启可恢复。

**人类动作**：确认迁移可执行窗口（需停本地服务）；确认“启用”语义是否只影响选择器。

---

### 3.3 P2 布局骨架：左栏分组与详情态

| 文件 | 改动 |
| --- | --- |
| `ai_services_client.tsx` | 左栏分组改为「已启用 (n) / 未启用 (n)」；行结构 = 品牌图标 + 名称 + （OAuth/自定义标签）+ 开关；开关直接调 P1 接口，失败回滚并走 Toast（单通道，不叠内联错误） |
| 同上 | 移除左栏内联的“可接入”预设 chip 区块，改为底部「＋ 添加服务商」单一入口 |
| 同上 | 右侧从“编辑表单”改为“详情态”：标题 + 齿轮 + 右上启用开关 → API 密钥 → API 地址 → 模型区 |
| `globals.css` | 新增 `fg-cs-*` 命名空间下的分组标题、开关行、详情字段块样式；复用现有令牌，不引入 Cherry 品牌色 |

**验收**：桌面 1440×900、1280×800 两档截图；切换服务商时详情随之刷新；空服务商列表时有空态文案；键盘 Tab 可依次到达搜索、列表项、开关、添加按钮。

**人类动作**：无。

---

### 3.4 P3 服务商详情与模型区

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

### 3.5 P4 两个弹窗

| 弹窗 | 字段顺序（严格按官方） |
| --- | --- |
| 添加自定义提供商 | 头像（图片上传 / 内置头像 / 重置头像）→ 提供商名称（必填，≤32 字）→ API 密钥（可留空，稍后配置）→ 端点设置（OpenAI、Anthropic 默认展示；更多设置含 OpenAI Responses、Gemini、图像生成、图像编辑）→ 取消 / 添加 |
| 添加模型 | 模型 ID（必填）→ 模型名称 → 分组名称 → 更多设置（折叠）→ 取消 / 添加模型 |

**明确不做**：不恢复旧版“提供商类型”下拉（G10），协议由端点表达。

**验收**：两弹窗的 Tab 焦点锁在弹窗内、Esc 关闭、遮罩点击关闭；名称超长与 ID 重复有字段级内联错误；提交中按钮禁用且不重复提交。

**人类动作**：无。

---

### 3.6 P5 默认模型 Tab（角色已定稿）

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

### 3.7 P6 全部模型 Tab

官方无该独立页，RagBase 保留但重新定形：

- 定位为**跨服务商汇总与检索视图**，不重复服务商内的管理操作；
- 列：模型（图标 + 显示名 + ID）、服务商、类型、能力、上下文、操作（查看 / 编辑 / 删除）；
- 编辑走 P3 的模型编辑；删除时若被默认模型或智能体引用，先提示再拦截。

**验收**：筛选（服务商 / 类型 / 关键词）组合有效；空结果显示空态；删除被引用模型有拦截提示。

**人类动作**：无。

---

### 3.8 P7 验收与留痕

按项目既有 UI 保真标准执行：

| 项 | 标准 |
| --- | --- |
| 桌面差异 | ≤ 1.0% |
| 移动差异 | ≤ 1.5% |
| 关键尺寸/位置误差 | ≤ 2px |
| 证据 | 与官方原图同宽并排 + 视口中线 + 内容边界 + 实测尺寸表 |
| 覆盖 | 服务商列表、详情空态、详情列表态、两个弹窗、默认模型、全部模型，桌面与移动各一套 |
| 测试 | 只跑改动相关定向测试；全量交远程 CI |
| 文档 | 同步 `docs/ui_fidelity_and_acceptance.md`、`docs/development_task_queue.md`，非平凡决策记入决策记录 |

**人类动作**：授权推送与触发 CI；最终截图验收。

---

## 四、实施顺序与依赖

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

## 五、清理方案

### 5.1 分类判定与执行结果（已于 2026-12-25 执行）

| 类别 | 目录/文件 | 体量 | 实际处置 |
| --- | --- | --- | --- |
| A 证据 | `output/cherry_v2_official_20261225/` 17 个文件、`output/cherry_v2_html_check_20261225/` 4 张、`output/cherry_research_20261225/` 12 个 | 2.6M | **已归档**到 `output/ui_evidence/20261225_cherry_v2/{official,prototype,research_legacy}`，文件数逐一核对一致（17=17、4=4、12=12）；旧版调研图单独放 `research_legacy/`，避免再被当新版依据 |
| A 证据（保留） | `output/ui_acceptance/`、`output/test_execution_20261225/`、`output/dark_theme_audit/`、`output/online_test_20261224/` | 91M | 保留，未动 |
| B 原型 | `tmp/cherry_v2_html/`、`tmp/cherry_v2_latest/`、`tmp/cherry_provider_demo/` | — | **仅最新一版**移入 `docs/prototype/cherry_v2/cherry_v2_official_structure.html`，三个旧目录已删 |
| C 本地开发环境 | `tmp/postgresql-19.0/`、`tmp/pg19.tar.gz`、`tmp/pg19build/`、`tmp/t21_services/`、`tmp/t21_pgdata/` | 375M | **已删构建物 215M**（`postgresql-19.0` 174M + `pg19.tar.gz` 31M + `pg19build` 9.5M）；`t21_services`(92M)、`t21_pgdata`(68M) **原地保留**——`scripts/setup_local_pgvector.sh` 与 `docs/development_task_queue.md` 直接引用，迁移会断本地 PG 环境 |
| D 一次性截图 | `tmp/*.png` 297 张 | 28M | **已删 294 张**；仅保留被 `docs/development_task_queue.md` 引用的 3 张：`t17_final_sheet.png`、`t17_statecheck_sheet.png`、`t17_memcheck_sheet.png` |
| E 审计脚本 | `tmp/audit_*.ts`、`tmp/audit_ui.json` | <1M | 已收拢到 `tmp/_scratch/`，可随时清空 |
| F 对比实验 | `tmp/multidevice_compare/`、`tmp/deepseek_compare/` | 1.7M | 已删；`tmp/auth_mobile/`(6.1M) **保留**——被文档引用 4 处 |
| G 缓存 | `.next/`、`tsconfig.tsbuildinfo` | — | 未清（随下一次构建重建，无需手动） |

**未删清单及原因**（防止后续误清）：`tmp/t21_services`、`tmp/t21_pgdata`、`tmp/redis-server-bin`、`tmp/pgvector-1.0.0`（本地 PG/Redis 运行时）、`tmp/auth_mobile`、`tmp/test_suite_v3`、`tmp/private_storage`、`tmp/tests`（文档与脚本引用）。

### 5.2 落地目录树（已创建）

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

### 5.3 执行顺序与安全规则

1. **先击杀占用**：`pgrep -a postgres`、`pgrep -a redis-server` 确认无进程后再动 C 类。
2. **只删不搬的两类**：`tmp/*.png` 一次性截图、`.next/`、`tsconfig.tsbuildinfo`。
3. **先归档后删除**：A、B 类先 `cp -r` 到目标目录并校验文件数，再删源。
4. **禁止操作**：`node_modules/`、`src/`、`docs/` 现有文档、`output/ui_acceptance/` 等已归档证据、任何 git 命令（未授权）。
5. **不移动被程序读写的文件**：`tmp/t21_pgdata`、`tmp/t21_services` 若仍被脚本引用，先改脚本路径再迁移。

### 5.4 实际收益（实测）

| 项 | 清理前 | 清理后 |
| --- | --- | --- |
| `tmp/` | 436M | **194M**（回收 242M） |
| `tmp/` 根级散落文件 | 987 | 685（其中 317 个 `.log`、113 个 `.ts` 调试脚本，均在 gitignore 内，未逐个判定） |
| `tmp/` 根级 PNG | 297 张 / 28M | 3 张（仅文档引用的三张） |
| 可复用原型 | 3 份并存、版本混淆 | 1 份，固定在 `docs/prototype/cherry_v2/` |
| `output/` | 100M | 102M（证据归档后略增，结构取代散放） |

**剩余优化空间（本轮未做，需你决定是否继续）**：`tmp/` 根级仍有 685 个 `.log`/`.ts`/`.mjs`/`.mts` 一次性调试文件，进一步瘦身需按“是否被文档引用”逐个判定，属低收益操作。

---

## 六、确认结论与遗留决策

**已确认（你的答复）**

1. `globals.css` 964 个 diff 块：**已自查定性**——是我本轮在这台机器上执行的样式治理（13:12–20:10 连续 14 份备份可证），属真实改动，不回滚；只补 1 处缺失样式 `fg-cs-error`。
2. 默认模型角色：**取 对话模型 / 嵌入模型 / 图片模型**，不做快速、翻译、绘画。
3. 清理：**按 5.2 执行**——已完成，回收 242M。

**遗留决策（需要你一句话）**

1. **图片模型怎么落**：B 方案（角色位先建、显式标注“能力未接入”并禁用）还是 A 方案（同批实现图像生成通道，独立追加一个阶段）？
2. **`fallback_chat` 归置**：同意收进「对话模型」卡片作为“降级模型”高级项，还是保留为并列第四角色？
3. **提交分层授权**：P0 的 4 个提交仍在本机待你授权，未执行任何 commit / push。

---

## 七、本轮执行结果（2026-12-25 执行轮，未提交）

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

## 八、闭环审计（2026-12-25 复核，问题与处置）

**结论：上一轮未闭环。审计出 4 个问题，其中 3 个已修，1 个需产品决策。**

| 编号 | 问题 | 判定依据（实测） | 处置 |
| --- | --- | --- | --- |
| A1 | 左栏「启用/停用」开关在真实使用态必然失败：服务商下的对话与嵌入模型同时是默认绑定，`updateModelService` 先跑 `assertModelsNotInUse`，直接返回 `MODEL_IN_USE` | 点击后分组仍为「已启用 1 / 未启用 0」，Toast 提示"该服务商下有模型正被默认绑定或知识库引用，请先解除绑定再停用"，开关回弹为开、无错误视觉残留、无双播（`check_disabled_state.png`） | **未修，待决策**：无"停用确认→解除/替换绑定"路径，等于给了一个只能报错的控件。三选一见 8.1 |
| A2 | e2e 回归（本轮引入）：`tests/e2e/full_flow.spec.ts` 的 `model_config` 阶段依赖 `.fg-cs-providerlist .fg-preset-chip` | 页面实测该选择器数量 **0**（预设已收进"添加服务商"选择器）；CI `e2e` job 跑 `npm run test:e2e`，该阶段会 30s 超时失败 | **已修**：改为 `.fg-cs-addproviderbtn → .fg-cs-pickergrid → .fg-cs-pickercard(DeepSeek) → #paBaseUrl`；并用真实应用验证该链路可走通。完整 spec 未本地起栈跑，交 CI 复验 |
| A3 | 对比度不达标（本轮引入）：新增 `.fg-cs-fallbackhint`（11.5px）用 `--color-text-subtle` | 实测 4.01:1 < AA 4.5（自底向上合成背景后计算） | **已修**：改用 `--color-text-muted`，复测 4.76:1（暗色 7.26:1） |
| A4 | 死样式：`.fg-cs-providerbadge`（徽标已移除） | 页面该 class 数量 0 | **已清**；`.fg-preset-chip` 系列为历史样式，页面无渲染方，保留待统一清理 |

**复核后判定无问题的项**：选择器打开时全页仅 1 个搜索框（`input[type=search]` 计数 1，`#fgAiSvcSearch` 卸载）；桌面行内箭头 `isVisible=false`、名称列 142px 完整显示，移动端箭头可见；详情、全部模型（2 行）、默认模型绑定读取正常；0 console error；`tsc --noEmit` 干净、`eslint` 改动文件 0 warning、`vitest` 9/9。

**方法说明**：`tests/e2e/text_contrast.spec.ts` 在本地无法执行（它访问 `BRAND_CHECK_BASE_URL` 但未开 `ignoreHTTPSErrors`，撞本地自签证书），故用等效脚本读 `getComputedStyle` 并按 WCAG 2.1 自底向上合成背景算比值，作为该项的替代证据。

### 8.1 A1 待决策的三个方向

- **A**：允许停用，停用前弹确认并列出受影响绑定/知识库，确认后清空相关默认绑定（可再绑）。
- **B**：仅允许无绑定的服务商停用，有绑定时开关置灰 + 说明文案（不为用户制造必失败操作）。
- **C**：把"启用态"与 `status` 分离（新增 `is_enabled`），恢复 Cherry 的纯可见性语义，停用只影响可见与可选范围。

## 九、本轮执行结果：页签收敛与用量统计页重建（2026-12-25，未提交）

### 9.1 依据（官方 v2.2.11）

- 官方设置左栏无「全部模型」页；模型只在各服务商详情里通过「获取模型列表 / 添加」管理。
- 官方用量统计页结构：`概览`（标题 + 区间切换 30/90/365 天）→ 2 列分隔线网格 8 项指标（每项：标签 / 大号数值 / 说明 / 右侧趋势线）→ `每日活动`（标题 + Token·成本 切换 + 覆盖最近一年的热力图 + 少→多 图例）→ `分析`（分组 / 指标 / 粒度 + 柱状·折线·饼图 + 图例）→ `请求` 明细。
- 官方热力图固定覆盖最近一年，不随统计区间切换；已据此实现（`heatmap` 字段独立于 `range`）。

### 9.2 代码改动

| 文件 | 改动 | 验证 |
| --- | --- | --- |
| `src/app/(app)/ai-services/ai_services_client.tsx` | 删除「全部模型」页签、`'models'` 视图、`renderAllModelsPanel`、`renderAddGroup` | tsc、eslint 0 warning |
| `src/lib/usage/report.ts`（新） | 服务端聚合：30d/90d/1y + 独立 `heatmap`（365 天）；本地日口径 `AT TIME ZONE 'Asia/Shanghai'`；`daily_avg` 按区间天数 | 实机接口 200，90d/1y/非法 range=400 |
| `src/app/api/v1/usage/report/route.ts`（新） | `GET /api/v1/usage/report?range=` | 未登录 401、登录 200 |
| `src/lib/ui/usage_report.ts`（新） | DTO 解析、热力图分列、分组×时间桶矩阵、请求过滤、单位格式化、`rangeCoveringDate` | 单测 18/18 |
| `src/app/(app)/usage/usage_client.tsx` | 重建为 概览 / 每日活动 / 分析 / 请求 四段；删除旧 4 卡 + 模型表；删除页内「全部模型」导航 | 实机截图，0 console error |
| `src/app/globals.css` | 新增 `.fg-usage-*` 样式，全部使用项目既有令牌（`--color-*`、`--cs-*`） | 明暗两套令牌生效 |
| `src/lib/ui/usage_page.ts`、`tests/unit/ui_usage_page.test.ts` | 删除（旧用量页 helper 已无生产引用） | grep 确认 0 引用 |

### 9.3 与官方的差异（有意保留）

1. 顶部页签形态保留本项目原有设计（用户此前明确「顶部的tab不变」），未改回 Cherry 的左侧竖向设置导航。
2. 配色 / 字体 / 图标 / 文案体系沿用本项目令牌；官方趋势线为绿色，本项目为强调色蓝。
3. 「缓存命中率」在本项目无数据源，显示灰色占位「—」并注明「尚未采集提示词缓存计量」，不填假数字。
4. 「总成本」在模型未配置单价时显示占位「¥—」并注明原因（与官方无成本时的占位形态一致）。

### 9.4 数据现实（本机真实库）

- `usage_events` 本月窗口内真实记录 18 条、1 个活跃日、11,895 Token、成本 0.0738；`operation` 目前只有 `chat`。
- 因此真实截图热力图仅 1 个深色格、柱图仅 1 根柱；为对比密度另提供一份**明确标注为示例数据**的截屏（路由拦截注入，不写库、不影响真实数据）。

### 9.5 证据清单（`output/ui_evidence/20261225_cherry_v2/`）

| 文件 | 内容 |
| --- | --- |
| `official/desktop_usage_statistics.jpg` | 官方用量统计原图（2102×1366） |
| `runtime/compare_usage_desktop_vs_official.png` | 官方 vs 实现（示例数据）并排对比 |
| `runtime/compare_usage_desktop_realdata.png` | 官方 vs 实现（真实数据）并排对比 |
| `runtime/desktop_usage_v2.png` / `mobile_usage_v2.png` | 真实数据整页截图（桌面 / 移动） |
| `runtime/preview_usage_desktop_sample_data.png` 等 | 示例数据布局截图（桌面、移动、热力图、折线、饼图） |
| `runtime/desktop_usage_v2_requests.png` | 请求明细表 |
| `runtime/preview_sample_data.json` | 示例数据全文（可复现） |

### 9.6 未闭环项

1. A1（服务商启用/停用与默认绑定冲突）仍待决策，本轮未改动语义。
2. 模型价格表对 `DeepSeek-V4.1-Flash` / `Xing4.1-Preview` 仍为 0，成本与「总成本」指标受此限制；补价属独立任务。
3. `usage_events` 尚未记录 `embedding` / `connection_test` 与缓存命中，热力图与分组维度目前只反映对话调用。
4. 未提交、未推送、未部署。

## 十、全栈闭环补强（2026-12-25 第二轮，未提交）

上一轮只做到“页面结构与官方一致”，但三条链路仍是断的：停用会被 409 顶回来且没有出口、成本恒为 0 且说不清原因、用量只统计对话。本章记录把这四条链路真正接通的做法与证据。

### 10.1 A1 决策落地：停用改为“先解释、再引导”（方案 B）

不改数据库语义，也不做“确认后自动清绑定”的隐式破坏：停用前先查引用，有引用就把开关点击变成一次可解释的拦截，并给出解除入口。

| 环节 | 实现 |
| --- | --- |
| 新读接口 | `GET /api/v1/model-services/{id}/references` → `{ binding_keys, knowledge_bases:[{id,name}] }`（`src/app/api/v1/model-services/[id]/references/route.ts` + `getModelServiceReferences`） |
| 客户端预检查 | 点击停用先拉引用；为空才发 PATCH，非空则选中该服务并在详情页顶部渲染拦截说明 |
| 兜底 | 若仍收到 409 `MODEL_IN_USE`，解析 `details.binding_keys / knowledge_base_ids` 渲染同一说明，不再只弹 Toast |
| 文案与出口 | “该服务商正在被使用，暂不能停用” + 引用清单（对话默认模型 / 嵌入默认模型 / 知识库名）+ 「去默认模型」「去知识库」「知道了」 |

### 10.2 成本闭环：单价进库、按真实 token 折算

原来 `pricing.ts` 里两张模型单价写死为 0，报表只能显示“未配置”。改为单价跟着模型走，由使用者在模型编辑里填。

| 层 | 改动 |
| --- | --- |
| 数据库 | 迁移 `0011_add_model_unit_prices.sql`：`models.input_price_per_million / output_price_per_million numeric(12,6) not null default 0` + 两条 0–1e6 范围 check |
| 校验 | `createModelSchema / updateModelSchema` 增加单价字段（0–1e6，`strict`），`ModelDto` 暴露 `input_price_per_million / output_price_per_million` |
| 计价 | `src/lib/model/pricing.ts` 改为纯函数 `estimateCostFromPrice`；`0` 表示未配置，不猜价格 |
| 记录 | 新增 `src/lib/usage/record.ts`：按 `(user, provider, model)` 查单价 → 计算 6 位小数成本 → 写 `usage_events`，写失败只记 warn，不影响主流程 |
| UI | 模型编辑器新增「输入单价 / 输出单价（元 / 百万 token）」，留空即 0；对话模型显示输出单价，嵌入模型只显示输入单价 |
| 报表 | `GET /api/v1/usage/report` 新增 `unpriced_models / unpriced_requests`；总成本卡区分“全未配置→¥—”与“部分未配置→金额 + 另有 N 条未配置单价” |

### 10.3 计量闭环：embedding 与 connection_test 也进用量

| 调用 | 改动 |
| --- | --- |
| 对话 | `chat/service.ts` 内部函数改名为 `recordChatUsage`，转调统一记录器（成本改由数据库单价决定） |
| 嵌入 | `requestEmbeddingBatch` 返回 `{ vectors, usage }`，解析上游 `usage.prompt_tokens / total_tokens`；网关按每次实际 HTTP 请求记录 `operation='embedding'`，失败也记 `failed`，上游不给 usage 时 token 记 0 而不估算 |
| 连接测试 | `testModelConnection` 结束后记录 `operation='connection_test'`，写真实 `latency_ms` 与成功/失败状态 |

### 10.4 实测证据（本机真实库，2026-12-25）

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

### 10.5 证据清单（`output/ui_evidence/20261225_cherry_v2/closure/`）

| 文件 | 内容 |
| --- | --- |
| `desktop_disable_blocked.png` | 停用拦截说明：引用清单 + 三个出口 |
| `mobile_disable_blocked.png` | 移动端同一拦截态（390×844） |
| `desktop_model_price_editor.png` | 模型编辑器的输入/输出单价（值为 2 / 8） |
| `desktop_usage_cost.png` | 用量统计：总成本 ¥0.07（按单价折算）、请求数 22 含三类操作 |

### 10.6 仍然没有闭环的部分（如实列出）

1. **缓存命中率**：`usage_events` 无缓存字段，上游也未返回缓存计量，继续显示「—」并注明未采集；要真做需要新增字段并在网关侧解析 `cached_tokens`。
2. **价格需要人工填**：系统不会内置任何厂商价格（不臆造）。未填单价的模型成本为 0，报表会点名是哪些模型。
3. **模型级停用仍是 Toast**：模型行没有像服务商那样的引用说明块，删除/停用被拦时只提示原因；如需一致体验可复用 `references` 思路增加模型级接口。
4. **验证产生的数据**：本机新增 4 个验证会话（成本闭环验证 / 2 / 3）与 4 条 usage 记录，均为本地验收数据，未提交、未同步任何远程环境。
5. 全部改动仍未 commit / push / deploy。

## 十一、把“未闭环”补到终点（2026-12-25 第三轮，未提交）

第十章 10.6 列出的前三条，这一轮全部落到可验证终点：缓存计量有了真实字段与真实采集、未定价模型能一键跳到对应模型去填价、模型级删除不再是“只弹一句 Toast”。

### 11.1 缓存命中率：字段、解析、统计、展示四段打通

| 层 | 改动 |
| --- | --- |
| 数据库 | 迁移 `0012_add_usage_cached_tokens.sql`：`usage_events.cached_tokens integer NULL` + `check (cached_tokens >= 0)`；**NULL 表示上游没返回，绝不写成 0**，否则会把“未采集”伪装成“零命中” |
| 上游解析 | `ChatUsage` 增 `cached_tokens?: number \| null`；`normalizeUsage` 优先读 `usage.prompt_tokens_details.cached_tokens`，其次读 DeepSeek 原生 `usage.prompt_cache_hit_tokens`，都缺失则为 `null` |
| 落库 | `recordUsageEvent` 增 `cachedTokens` 入参；`chat/service.ts` 透传 `input.usage.cached_tokens ?? null` |
| 统计 | `report.ts` 逐行判断：仅 `cached_tokens` 非 NULL 的行计入 `cached_tokens / cache_reported / cache_hit_rate`（分母只算这些行的 `prompt_tokens`），混合数据不会被摊薄成假命中率 |
| 展示 | 用量页「缓存命中率」卡：`cache_reported` 为真显示百分比 + 「命中 X / 输入 Y」；为假显示「—」+「上游未返回缓存计量」 |

### 11.2 未定价模型：从“点名”到“能点”

`unpriced_models` 由 `string[]` 改为 `[{ id, name }]`（`report.ts` 用 `unpricedModelIds` 映射模型表主键），前端在概览下方渲染一行提示，模型名是可点按钮，跳 `/ai-services?model=<id>`。

模型服务页新增一次性深链处理：读 `window.location.search` 的 `model`，命中则切到「服务商」页签、选中所属服务商并直接打开该模型的编辑表单（带单价输入）。只处理一次，避免刷新数据后反复抢视图；模型已不存在时提示「未找到要配置的模型，可能已被删除」。

### 11.3 模型级删除：复用服务商那套“先解释再给出口”

| 环节 | 实现 |
| --- | --- |
| 新读接口 | `GET /api/v1/models/{id}/references` → `{ binding_keys, knowledge_bases:[{id,name}] }`（`getModelReferences`，按 `model_bindings.model_id` 与 `knowledge_bases.embedding_model_id` 反查） |
| 客户端预检查 | 删除按钮不再直接弹确认框：先查引用，有引用就渲染 `#fgAiModelBlock` 说明块；无引用才弹「删除模型」确认 |
| 兜底 | 仍收到 409 `MODEL_IN_USE` 时解析 `details` 渲染同一说明块（服务商停用分支同样改为说明块，不再落到列表横幅） |
| 文案与出口 | 「「X」正在被使用，暂不能删除」+ 引用清单（默认绑定：对话/嵌入/降级模型，知识库名）+ 「去默认模型」「去知识库」「知道了」 |

### 11.4 实测证据（本机真实库，2026-12-26）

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

### 11.5 证据清单（`output/ui_evidence/20261225_cherry_v2/closure/`）

| 文件 | 内容 |
| --- | --- |
| `desktop_usage_cache_unpriced.png` | 缓存命中率 0%（命中 0 / 输入 1.1万）+ 未定价提示与可点模型名 |
| `desktop_unpriced_jump_editor.png` | 从用量页点模型名跳到模型编辑，单价输入已带出 |
| `desktop_model_delete_blocked.png` | 模型级删除拦截说明：引用清单 + 三个出口 |
| `mobile_usage_cache.png` | 移动端缓存卡 |
| `mobile_model_delete_blocked.png` | 移动端模型级拦截说明 |

### 11.6 仍未闭环 / 需人类决定

1. **上游不返回缓存计量时没有数字**：AMD Radeon 连接池只给 `cached_tokens=0`，没有命中场景可造；要看到非零命中率必须换支持 `prompt_cache_hit_tokens / prompt_tokens_details.cached_tokens` 的上游并真实命中缓存，本系统不做任何模拟写入。
2. **单价仍需人工填**：这是设计选择（不内置厂商价目），当前闭环在“能一键定位到要填的模型”，不是“自动定价”。
3. **本机验收数据留存**：本轮新增会话「缓存计量闭环验证」与相关 usage 记录留在本地开发库，未同步远程。
4. **git**：全部改动仍在工作树，未 commit / push（沿用“未授权不动远程”的约定）。

## 附录：本次核查命令与输出摘要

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
