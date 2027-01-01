# 界面还原与视觉验收

> **一句话**：界面还原、截图 diff 阈值与逐页视觉验收规范。
>
> **设计体系**：组件、文字、间距、圆角、阴影、动效、层级、断点与可访问性规范见 `docs/ui/design_system.md`；配套令牌草案见 `docs/ui/design_tokens_draft.json`（草案未接入运行时）。
>
> **读法**：做页面前读 §2 视觉基线与 §3 页面范围；验收读 §4 环境基准、§5 方法、§7 门禁；复刻外部参照界面前读 §9。逐轮验收流水已移档，不做依据。
>
> **红线（不可违反）**：
> 1. 原型 `docs/prototype/` 是唯一**设计与交互**基线，禁止另建副本；**视觉回归基线**只收当前实现、须人工签署（见 `engineering/visual_testing_strategy.md` §0.2 / §6）。
> 2. diff 阈值（页面层）：桌面 ≤1.0%、移动 ≤1.5%，关键几何 ≤2px；组件层阈值按 `engineering/visual_testing_strategy.md` §6.6（`threshold 0.1 / maxDiffPixels 0`），两层不互相替代。
> 3. P0/P1 清零才算通过；不得靠 mask 或宽松阈值作弊。


本文件是界面还原、截图 diff 阈值与逐页视觉验收的唯一事实源；设计令牌仍是独立文件 `docs/ui/design_tokens.json`（色值唯一来源，改后跑 `node scripts/generate_tokens.mjs --write-css`）。

<!-- source: docs/ui/ui.md -->
## 1. 界面还原与逐页验收（原 ui_fidelity_and_acceptance.md）


- 日期：2026-12-31
- 验收基线：`docs/prototype/ragbase_personal.html`（关于页显示 v7.0.0）
- 适用范围：正式版全部用户可见页面、弹窗、抽屉、菜单、提示与状态
- 强制等级：**P0 上线硬门槛；界面验收未通过不得上线**

### 1. 决定与原则

#### 1.1 核心决定

**正式版前端界面必须与原型保持一致。** 原型是唯一的视觉、布局、交互和文案基线，不另做一套简化设计，不以“风格接近”“功能可用”代替还原验收。

“一致”指：页面结构、区域划分、导航层级、组件形态、间距尺寸、字体字号、颜色、圆角、图标、交互反馈和响应式行为与原型一致，并通过逐页截图 diff、DOM/几何自动化检查与 AI 自检完成验收；**阈值达标后仍须提交改前/改后截图由用户拍板，未拍板不算验收、不合入**。

#### 1.2 必须区分三类页面

| 类型 | 判定 | 还原要求 |
|---|---|---|
| 原型已有页面 | 原型中存在对应路由、弹窗或视图 | **逐页像素级还原**，按本规范做截图 diff 与自动化/AI 自检 |
| 原型已有视图的交互改造 | 原型有视图但 P0 交互必须改变（如 UI-14 登录） | 保留布局骨架、组件语法和视觉 token，仅改变业务必需交互；差异登记到 PRD |
| 新增 P0 页面 | 原型没有但 P0 必需 | 沿用原型同一套 design token、组件和布局语法实现，由 AI 采集截图做 diff 自检并修正；不得自创另一套视觉风格 |

原型中的企业版页面、团队管理、假登录、演示数据不属于“原型已有页面”的保留范围；个人版 P0 不展示。原型内部包含多个历史版本的脚本和样式片段，**以最终实际渲染结果为准**，不得照搬已被覆盖的旧样式。

明确分类：
- **UI-14 登录/注册/找回密码**：按 auth-v2 独立公开壳层（`/login`、`/register`、`/forgot`）验收，保留锁定原型视觉语法，实现真实密码+验证码登录、注册、找回密码与协议行内告知；不再按旧登录弹窗验收。
- **新增/补齐页面**：站点配置（`#/admin/site-config`，仅管理员）、隐私政策（`#/privacy`）、用户协议（`#/terms`）、公开页脚/备案信息、关于页；均沿用原型 token。

#### 1.3 允许的差异（仅限以下）

1. 品牌名称、Logo、Favicon、备案号、隐私政策/用户协议链接改为服务端站点配置返回。
2. Mock 数据替换为真实数据；内容长度不同导致的自然换行可不同，但容器、字号、间距规则必须一致。
3. 假登录替换为真实邮箱验证码登录：UI-14 按第 1.2 节“原型已有视图的交互改造”验收。
4. 企业版入口移除、个人版 P0 之外的能力隐藏。
5. 浏览器原生滚动条、日期控件、字体抗锯齿造成的细微渲染差异。
6. 安全与合规必需的新增内容（如协议确认、备案信息），使用原型的排版组件实现。

**除上述差异外，任何视觉或交互改动都必须登记差异并按原型实际样式修正；AI 不得自行发明风格、省略区块或降低还原标准。**

### 2. 视觉基线（从原型提取）

以下数值来自原型最终样式，是首版实现基线；实现时以原型实际 CSS 为准，不得用近似色替代。

**重要：原型颜色已统一为项目令牌（2026-12-28 起）。** 对话/首页为深色外壳，知识库页面通过 `fg-light-scope` 切浅色，设置页与模型服务页为浅色样式；这些页面作用域仍各自存在，但色值全部取自 `docs/ui/design_tokens.json` 的同一套 74 个 `--color-*` 令牌，不再有 FastGPT 旧色板（`--fg-blue:#3370ff` 系列）与页面私有色板。验收必须逐页采集原型最终渲染结果，禁止把全站统一改成深色或浅色，也禁止用一张主题样式表覆盖所有页面。

| 项目 | 基线值（通用 token；页面级样式可覆盖） |
|---|---|
| 默认主题 | **light 为默认且权威基准**（2026-12-28 实测原型与实现 body/侧栏均为 `#ffffff`）；dark 由设置页开关切换 |
| 主背景 | light：`#ffffff`（页面/侧栏/卡片主底）；dark：body 与侧栏 `#0f1117`、卡片 `#1c1e24`、浮层 `#24252d`（实测 `data-theme=dark` 时 body = `rgb(15,17,23)`）；浅色页面按 `fg-light-scope` / 页面 CSS 取值 |
| 主色 | `--color-accent` `#1c4fc2`；悬停 `--color-accent-hover` `#17439f`；弱化 `--color-accent-muted` `#9db9f2`；强调文字 `--color-accent-soft`；强调容器 `--color-accent-container`（`color-mix(in srgb, #1c4fc2 16%, transparent)`） |
| 文字颜色 | light：主文字 `#111827` 级深色（取 `docs/ui/design_tokens.json`）；dark：主文字 `#f1f1f1`、次级 `#c7ccd6`、弱化 `#9aa1ad`、更弱 `#858c9a` |
| 边框 | dark：默认 `rgba(255,255,255,.12)`、弱 `.08`、强 `.2`；light：按 `--color-border*` 令牌 |
| 状态色 | 成功 `#4cc38a`；警告 `#f5c451`；危险 `#ff9d99`；危险容器 `#3a1d1e` |
| 字体 | `"Geist","PingFang SC","Microsoft YaHei","Noto Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`；等宽 `"JetBrains Mono","SF Mono","Consolas",monospace` |
| 圆角 | xs 4px / sm 6px / md 8px / lg 12px / xl 16px / modal 20px / btn 8px |
| 侧栏 | 展开宽度 260px；按原型响应式规则折叠或隐藏 |
| 响应式断点 | 原型使用 1180 / 1120 / 980 / 820 / 760 / 640 / 600 / 520 / 360px 等断点，按页面原型实际规则实现 |
| 主题切换 | 设置页 `theme` 支持 `light` / `dark`；两种主题下每页都必须验收，具体底色按原型实际渲染 |

开发要求：这些变量即 `docs/ui/design_tokens.json` 的令牌（原型已同源引用），保留页面级 light/dark scope；组件直接引用 token；禁止使用 Tailwind 默认色板、默认圆角或默认阴影覆盖原型。图标使用原型同款或视觉一致的图标集，禁止用文字/emoji 替代。

> 基准采集补充（2026-12-22）：原型最终生效脚本 `applySettings()` 固定 `document.documentElement.dataset.theme='light'`，因此原型基准中 light 为最终渲染权威基准；dark 基准由脚本在运行时设置 `data-theme="dark"` 应用原型自带 dark CSS 得到，标记为 `forced_dark_reference`，仅作深色 token/样式参考，正式版仍必须按本规范实现并逐页验收 light/dark，深色页面需对照原型 dark CSS 变量逐页复核并保存自检记录。

### 3. 页面与范围清单

原型已有页面按以下路由和视图逐项验收；新增 P0 页面单独列出。

#### 3.1 原型已有页面（像素级还原）

| 编号 | 路由/视图 | 主要验收区域 | 必验状态 |
|---|---|---|---|
| UI-01 | `#/` 首页 / 新对话 | 侧栏、知识库选择、输入区、附件、欢迎区 | 默认、无知识库、未配置模型、生成中、无命中、错误 |
| UI-02 | `#/chat/:sid` 对话页 | 消息流、引用卡片、反馈按钮、输入区 | 加载中、流式输出、停止、失败、空会话 |
| UI-03 | `#/knowledge-bases` 知识库列表 | 列表/卡片、搜索、新建、批量操作 | 空态、搜索无结果、加载、错误 |
| UI-04 | `#/knowledge-bases/:id` 知识库详情 | 头部信息、资料列表、文件夹、检索测试、配置弹窗、移动端数据/配置页签 | 空库、导入中、解析失败、检索无结果、配置保存失败 |
| UI-05 | `#/knowledge-bases/:id/import` 导入向导 | 步骤、来源选择、上传区、参数、预览、确认 | 上传中、校验失败、重复文件、成功 |
| ~~UI-06/07/07A~~ | ~~`#/knowledge-items` 三页~~ | 2026-12-27 随「资料管理整簇删除」作废（ADR-0054），资料管理动作收口到 UI-04 知识库详情 | — |
| UI-08 | `#/ai-services` 模型服务（`#/models` 为兼容别名） | 服务商单页主从结构、添加流程、端点/密钥、模型列表、检测/同步、定价/费用 | 未配置、检测中/成功/失败、引用占用、密钥脱敏、空服务商 |
| UI-08A | `#/usage` 用量统计 | 统计卡片、筛选窗口、明细 | 无用量、有数据、加载/错误 |
| UI-09 | `/settings/account` 个人资料与账号 | 头像、用户名、邮箱、登录密码入口、保存栏 | 保存中、保存失败、上传校验失败 |
| UI-10 | `/settings/preferences` 偏好设置 | 主题、对话字号、发送方式、语言、时区、减少动效、移动端列表→详情 | 保存中、保存失败、分段不截断 |
| UI-11 | `/settings/data` 数据与隐私 | 个人设置备份导出/导入、回收站、账号注销 | 加密/覆盖确认、空回收站、注销两步验证码 |
| UI-12 | `/about` 关于 | 产品信息、能力与限制、协议入口、支持反馈 | 默认 |
| UI-13 | 全局组件 | 侧栏、账户菜单、弹窗、抽屉、下拉、Toast、确认框、分页、浮层 | 打开/关闭、悬停、焦点、禁用、加载 |
| UI-14 | `/login`、`/register`、`/forgot`（auth-v2） | 密码/验证码登录、注册、找回密码、协议行内告知、移动端/深色 | 倒计时、字段/全局错误、锁定、账号停用、SMTP 失败、票据失效 |

> 兼容/清理路由：`#/models` → `/ai-services`；`/settings/ai`、`/settings/general`、`/settings/memory`、`/settings/trash`、`/memories`、`/trash`、`/knowledge-items` 不再作为个人版功能入口，按兼容重定向或清理；旧 `monitoring`、`retrieval-logs`、`admin-users` 等企业版路由不展示。

#### 3.2 新增 P0 页面（同风格验收，AI 自检截图）

| 编号 | 页面 | 说明 |
|---|---|---|
| UI-15 | 站点配置（`#/admin/site-config`） | 仅管理员可见；最终两卡片：品牌标识（站点名称、Logo 上传、Favicon 上传）与备案信息（ICP 备案号）；无公告/协议 URL/账号安全卡 |
| UI-16 | 隐私政策、用户协议（`#/privacy`、`#/terms`） | 公开可访问；站内固定公开页面，公开站点页脚与关于页增加入口；不再配置外部协议 URL |
| UI-17 | 备案与页脚信息 | 公开协议页/关于页展示备案号并链接 `https://beian.miit.gov.cn/`、协议入口；认证页（登录/注册/忘记密码）表单内保留行内协议链接，页脚按 2026-12-24 移动端对齐要求仅居中展示单行备案号并贴底，不重复展示站点名与协议链接；仅站点配置有值时展示对应项 |

### 4. 验收环境与基准

#### 4.1 固定验收视口

| 视口 | 尺寸 | 用途 |
|---|---|---|
| 桌面标准 | 1440 × 900 | 主验收视口，必须逐页对比 |
| 桌面笔记本 | 1280 × 800 | 次验收视口 |
| 平板 | 760 × 900（及 980 边界） | 验证折叠/抽屉切换 |
| 手机 | 390 × 844 | 移动端主验收视口 |
| 小屏手机 | 360 × 800 | 最小宽度边界 |

每页至少在 1440、390 两个视口做截图 diff；响应式规则有改动的页面加测 1280、760、360 及对应临界宽度。

#### 4.2 基准数据（原型采集期历史口径，2026-12-28 起实现基线种子为 `scripts/seed_visual_baseline.ts`）

- 两套确定性数据夹具保存于仓库，页面固定时钟为 `2026-12-22T12:00:00+08:00`，所有 ISO 时间固定：
  - `tests/fixtures/ui/visual_baseline_dataset_a.json`：空态/首次使用（无知识库、资料、会话、记忆、回收站、用量与模型服务；sha256 `53f5e339dfc5e8ce525c9fe754708d9e33d4d17ff7fe1ace55db84c35336ba5e`）
  - `tests/fixtures/ui/visual_baseline_dataset_b.json`：完整演示数据（3 知识库、5 资料、1 会话/2 run（含引用与记忆引用）、2 条长期记忆、1 条回收站、2 条用量、1 个模型服务+3 个模型绑定；含占位假 Key `sk-visual-baseline-placeholder-a9f2`，不是真实凭据；sha256 `65dd79e88cde6e7a521623b84299bcc470e648d411cdb7e246bf2c6ddb92a1fc`）
- 原型截图与正式版截图使用同一套内容、同一路由、同一视口、同一主题、同一滚动位置和同一展开状态。
- 动态内容（时间、ID、用户名、头像、模型返回文本）在对比前用 mask 标记；mask 区域由 AI 结合 DOM/几何与视觉自检核对结构、字号、间距，不因 mask 跳过检查。
- 最终渲染 token 摘要固定保存于 `tests/fixtures/ui/prototype_design_tokens.json`（由采集脚本从 computed style 提取，完整 60 组详见 `output/ui_acceptance/baseline/tokens.json`）。

#### 4.3 基准采集（2026-12-22 已执行）

0. **2026-12-28 口径变更（ADR-0064 / ADR-0065 同批）**：视觉回归基线只收**当前实现**；原本按原型采的 234 张已于 2026-12-28 整体出库，`output/ui_acceptance/baseline/` 已于 2026-12-28 用实现站点重采 **74 张**（10 屏×3 视口 + 22 状态×2 视口，确定性种子 `scripts/seed_visual_baseline.ts`；2027-01-01 移除已下线的「默认模型视图」「导出加密备份弹窗」两个过期状态，现行清单 70 张 = 10 屏×3 + 20 状态×2），待用户拍板签署（`manifest.signoff` 非空后 `npm run test:visual` 才绿）。下文第 1–3 条保留为**原型采集期的历史口径**，不再代表现行基线。
1. （历史口径）使用 Playwright 1.66.1 加载 `docs/prototype/ragbase_personal.html`，按页面清单采集基准截图，保存到 `output/ui_acceptance/baseline/<route>/<viewport>/<caseId>__<theme>__<viewport>.png`。脚本为 `scripts/capture_ui_baseline.ts`，命令 `npm run ui:baseline`（支持 `--force`、`--only <caseId|slug>`、`--out <dir>`；本地 `PLAYWRIGHT_BROWSERS_PATH` 缺失时自动回退 `~/.cache/ms-playwright`）。
2. （历史口径）采集结果：共 **57 个用例、234 张原型基准图**、60 组最终渲染 computed style token，全部用例 0 console/page error、0 遗漏、PNG 尺寸与视口一致、文件 SHA-256 与 `manifest.json` 一致：
   - 12 个核心页（`/`、`/chat/{id}`、`/knowledge-bases`、`/knowledge-bases/{id}`、`/knowledge-bases/{id}/import`、`/ai-services`、`/usage`、`/settings/general`、`/settings/memory`、`/settings/data`、`/about`、未知路由 404）× 6 视口（1440×900、1280×800、980×900、760×900、390×844、360×800）× light+forced dark = 144 张；
   - 45 个组件与页面状态用例（无模型、浮层/抽屉/确认/Toast、空库/失败/检索测试、导入各步骤/重复文件、筛选/卡片/重建、模型默认/全部、设置/记忆/数据/重置/加密弹窗、登录/注册/错误等）× 1440/390 × light = 90 张。
   - 历史 T17 口径为「15 主路由 / 284 张」，其中 `items`、`item-detail`、`item-reindex` 随资料管理簇删除、4 个兼容别名并入路由跳转，均不再采集；`output/ui_acceptance/baseline/` 下残留的 50 张 `knowledge_item_detail/*` 已作为孤儿清理。
3. 采集脚本输出：`output/ui_acceptance/baseline/manifest.json`（原型 SHA-256、数据集 SHA-256、视口/主题/用例清单、每张截图 SHA-256、原型缺口与 UI-01~UI-17 状态覆盖矩阵）、`tokens.json`、`coverage.json`；这些产物与截图均在 gitignored 的 `output/`，可重复生成，仓库只提交夹具、token 摘要与脚本。
4. **现行**：用 `scripts/capture_ui_baseline.ts`（B-1 改造后目标改为实现站点）采集**实现**截图写入 `output/ui_acceptance/baseline/`；`current/` 只放本次运行产物。
5. 生成并排对比图与 diff 图，路径为 `output/ui_acceptance/diff/`，同时保存检查结果 JSON。
6. 基准截图一旦确认，后续如原型未变不得重拍覆盖；脚本默认跳过已存在截图并比对原型 SHA-256，原型变化或确需重拍时必须使用 `--force` 并记录变更原因后重新验收。
7. 确定性措施：每个截图用例独立 browser context（空存储，禁用原型 localStorage/IndexedDB 持久化）、冻结页面时钟、禁用过渡/动画与 caret、浏览器 `reducedMotion=reduce`、`deviceScaleFactor=1`；导航后等待原型 `hashchange` 处理完毕再注入瞬时界面状态并渲染，避免原型 hashchange 清空 `ui.kbTab`/`ui.kbTest`/`ui.chatMemoriesOpen` 等状态。

#### 4.4 原型缺口与状态覆盖登记（不伪造基准）

`manifest.json` 的 `prototypeGaps` 与 `stateCoverage` 已如实登记以下缺口，正式版实现对应任务必须补齐并在自检记录登记：

- 新增 P0 页面 UI-15 站点配置/Logo 管理、UI-16 隐私政策/用户协议、UI-17 备案与页脚在原型中不存在，无原型基准图；沿用本规范锁定 token 与组件样式实现，由正式版截图自检。
- UI-11 注销账号入口与确认弹窗未在原型最终渲染中实现；正式版按 UI-11 与设置页危险区样式补齐，后端 `/api/v1/account/delete` 已交付。
- UI-14 原型登录/注册为本地假登录，正式版保留弹窗布局骨架并改为真实邮箱验证码交互；`baseline/login/` 记录原型已有视图供布局对照。
- 原型最终固定 light；dark 为 `forced_dark_reference`，正式版 dark 以原型 dark CSS 变量为参考逐页复核。
- UI-06 资料管理无知识库状态：原型 `viewItems()` 直接读取 `state.kbs[0].id`，`state.kbs` 为空会运行时抛错；`items_empty` 基准使用保留知识库并清空 `items/chunks` 的 0 资料空态（dataset_b），无知识库场景由正式版增加空态与禁用导入守卫。
- 部分加载/错误状态原型未定义（如 KB 列表加载/错误、用量加载/错误、重建处理中/失败、对话流式失败中间帧）；`stateCoverage` 已标注说明，正式版沿用相邻空态/Toast/确认框样式实现并补充自检。
- 企业版路由 `/monitoring`、`/retrieval-logs`、`/admin-users` 在原型中重定向回首页，不纳入个人版页面验收。

### 5. 验收方法

#### 5.1 三层检查

| 层级 | 方法 | 通过条件 |
|---|---|---|
| 结构检查 | 自动化 DOM/几何对比 + AI 自检核对 | 页面区块、导航、组件数量与层级一致；无缺失、无多出、无错位 |
| 样式检查 | 计算样式与几何检查 | 关键容器尺寸/位置误差 ≤ 2px；颜色、字体、字号、字重、行高、圆角、边框与原型一致 |
| 截图对比 | 同条件截图 + 像素 diff | 页面层：非 mask 区域差异像素占比 ≤ 1.0%（桌面）/ ≤ 1.5%（移动）；组件层按 strategy §6.6 分档（0.1 / 0 diff pixels）；无可见错位、裁切、重叠、溢出 |

阈值放宽必须由用户书面确认；开发者不得为了让结果通过而调高阈值、扩大 mask 或修改基准截图。

#### 5.2 交互与状态检查

逐页验证并截图：

- 悬停、聚焦、按下、禁用状态样式；
- 弹窗/抽屉打开与关闭、遮罩、ESC、点击遮罩行为；
- 下拉菜单、右键菜单、Toast、确认框、分页、标签切换；
- 加载态、骨架屏（如原型有）、空态、错误态、无命中态；
- 长文本、超长文件名、多条引用、超大数字不破坏布局；
- 390px 下侧栏折叠/抽屉、表单、表格横向滚动或卡片化行为与原型一致；
- 键盘 Tab 顺序可见焦点，按钮有可读名称；不因无障碍改动破坏原型布局。

#### 5.3 视觉缺陷分级

| 等级 | 定义 | 上线要求 |
|---|---|---|
| P0 阻断 | 页面/区块缺失、路由错误、层级或布局崩坏、内容重叠/被裁切、横向溢出、关键操作不可见 | 必须清零 |
| P1 严重 | 颜色、字体、字号、间距、圆角、组件形态明显不符；状态缺失；响应式断点错误 | 必须清零 |
| P2 轻微 | 字体抗锯齿、1px 渲染、浏览器原生控件细微差异 | 逐条登记并说明原因后可接受 |

### 6. 逐页验收记录（历史流水已移档）

逐轮验收流水（原 §6.1–§6.60，含每轮改动、证据路径与上线 commit）已移入 `docs/archive/history.md`，只作追溯；本节保留记录字段与门禁口径。

### 7. 验收门禁

1. **开发前**：先采集并锁定该页面基准截图；没有基准不得开始页面实现验收。
2. **提交前**：每个页面必须完成 1440 与 390 截图 diff、状态核对，P0/P1 清零。
3. **AI 自检 + 用户拍板**：高保真原型已存在，AI 自己生成“基准截图 / 正式截图 / diff 图”，不达标即修改样式/布局并重跑，直到阈值达标且 P0/P1 清零；**达标后将改前/改后截图交用户拍板，拍板通过才计入验收，未拍板不算验收、不合入**。
4. **发布前**：全部页面清单通过，新增 P0 页面完成 AI 截图自检和记录，验收记录齐全。
5. **不通过处理**：回到实现修复并重新截图验收，禁止跳过或降低标准。同一处连续 3 轮 AI 自检仍不达标时，停止循环并标记 `blocked`，记录轮次、截图/diff、已尝试修复和根因判断；若根因是原型基线或产品要求冲突，先更新 `docs/product/product.md` 的原型差异记录并由用户决定是否调整基线，不得自行降低阈值、扩大 mask 或改基准截图。

### 8. 自动化与脚本

- E2E：Playwright 1.66.1 负责页面导航、状态构造、截图与响应式验证。
- 截图 diff：使用与 Playwright 配套的像素对比工具（如 `pixelmatch`）在 CI 或发布前运行；依赖版本锁定并写入 `package.json`。
- 变更范围控制：开发过程中本地只跑受影响页面的定向视觉测试；全量逐页对比放到发布前或 CI，避免本机资源不足。
- 测试失败必须保留失败截图与 diff 结果，不得自动删除或覆盖。
- 视觉验收结果属于交付证据，保存到 `output/`，不提交包含用户隐私数据的截图到公开仓库。
- 单模块预览（主原型参数化路由）：唯一真源 `docs/prototype/ragbase_personal.html` 自身支持 `?pv=<key>`（主原型内 v45 层：`#v45PvConfig` / `#v45PvPre` / `#v45-pv-style` / `#v45PvPreview`）——按 key 只放行该模块路由、只显示该模块侧栏入口；不带 `?pv=` 即普通全量原型。`scripts/build_module_preview.py` 只从主原型模块表生成 `output/preview/*_only.html`（约 0.6KB 跳转壳，已 gitignore），不复制原型、不注入脚本。无第二份原型、无回流合并步骤；模块与路由清单见 `docs/prototype/README.md` 的「单模块预览」一节。

#### 6.6 知识库详情 UI-04 验收记录（2026-12-23）
- 页面/路由：`/knowledge-bases/[id]`（`src/app/(app)/knowledge-bases/[id]/page.tsx` + `knowledge_base_detail_client.tsx`，纯函数 `src/lib/ui/kb_detail.ts`），真实读取 KB 详情/资料分页/文件夹/标签/模型绑定，资料筛选（q/tag/collection_id/status/format）、启停 PATCH、批量移动/标签/删除、新建文件夹、信息编辑与搜索配置 PATCH 均接入真实 API；检索测试调用 `POST /api/v1/knowledge-bases/{id}/search`，hybrid 缺 Embedding 时真实降级 keyword 并展示降级提示；导入中 `pending/processing` 轮询真实状态，失败记录来自后端 `status=failed`，不伪造任务或成功状态。
- 基准与截图：基准取 `output/ui_acceptance/baseline/knowledge_base_detail/{desktop_1440x900,mobile_390x844}/` 的 `core_kb_detail`、`kb_detail_empty`、`kb_detail_parse_failed`、`kb_detail_search_results`、`kb_detail_search_empty`，正式版存 `output/ui_acceptance/current/knowledge_base_detail/`；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异：桌面 0.5660% / 0.5494% / 0.6388% / 0.9946% / 0.6355%（阈值 ≤1.0%）；移动 1.1380% / 0.9117% / 1.3525% / 0.9628% / 0.9737%（阈值 ≤1.5%）；10 个场景全部通过，关键几何（桌面参数表 5 列起始 x=729/812/888/978/1055、结果卡边框 y=241/396/407/563；移动历史条边框 y=520/565、参数卡边框 y=622/730、结果卡顶 y=783，均与基准误差 ≤1px，≤2px 要求），无 console/page error，见 `diff_report.json`、`capture_report.json`、`geometry_report.json`（gitignored）。
- 关键还原与决策：资料名称使用原型 v13 品牌格式图标（PDF/MD/Word/Excel/图片/网页等内联 SVG），桌面参数表用 `table-layout:fixed` 精确列宽（86/76/91/76/auto + 首尾 padding 12/8），结果脚注沿用原型 `actions gap4 + margin-right6` 与 token/file 结构；移动端表格按原型卡片化、头部「失败记录」与主按钮第二行左对齐、无失败按钮时主按钮单独第二行，工具栏搜索/标签按钮按基准隐藏为 hover/focus-within 展示（`aria-label` 可访问、键盘聚焦显形，不改变静态基准）；空结果隐藏历史区并保留空态文案，空知识库/缺失知识库不崩溃。检索 citation 增补 `token_count`（可空，取 `chunks.token_count`，前端缺失时用 `tokensEstimate` 兜底），结果脚注显示真实分块 token 数而非估算；其余页面样式/覆盖层仅修改 `src/app/globals.css`，不改数据库 schema/迁移/依赖。
- 真实浏览器功能：`tmp/t23_functional.ts`（`next start -p 3107` + 真实邮箱验证码登录 + 真实 PostgreSQL/Redis `/15` + 真实 API）9 步全部通过：核心加载与右侧真实信息、新建文件夹真实落库、批量添加标签真实 PATCH 与标签筛选、`q` 文本搜索、搜索配置 PATCH 与 Toast、关键词检索真实降级（`degraded=true`、`search_mode=keyword`、引用与 token 60）、无结果检索不写历史、`processing` 轮询到 `indexed` 与失败记录弹窗展示真实错误、空知识库与不存在知识库无崩溃；`pageErrors=[]`、无意外 console error。
- 证据：`output/ui_acceptance/current/knowledge_base_detail/{desktop_1440x900,mobile_390x844}/` 5×2 正式截图与 `_diff.png`、`diff_report.json`、`capture_report.json`、`geometry_report.json`、`functional_report.json`、`functional/*.png`、`tmp/t23_unit_final.log`、`tmp/t23_build*.log`、`tmp/t23_functional.log`（均 gitignored）；临时采集/验证脚本 `tmp/t23_*` 不提交。

#### 6.5 知识库列表 UI-03 验收记录（2026-12-23）
- 页面/路由：`/knowledge-bases`（`src/app/(app)/knowledge-bases/page.tsx` + `knowledge_bases_client.tsx`，纯函数 `src/lib/ui/kb_list.ts`），服务端动态壳、受保护布局真实会话守卫；列表、搜索、创建、编辑、批量删除与撤销恢复全部调用真实 `/api/v1/knowledge-bases` 与 `/api/v1/trash/restore`，不读本地静态 fixture、不伪造成功状态；无会话时共享 `AppShell` 最近列表仅显示「还没有对话」以对齐原型空列表侧栏。
- 基准与截图：基准取 T17 `output/ui_acceptance/baseline/knowledge_bases/{desktop_1440x900,mobile_390x844}/` 的 `core_kb_list`、`kb_list_empty`、`kb_list_search_no_result`、`kb_list_batch_selected`，正式版存 `output/ui_acceptance/current/knowledge_bases/`；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异：桌面 `core_kb_list` 0.3889%、`kb_list_empty` 0.3245%、`kb_list_search_no_result` 0.2914%、`kb_list_batch_selected` 0.2934%（阈值 ≤1.0%）；移动 `core_kb_list` 1.0226%、`kb_list_empty` 1.186%、`kb_list_search_no_result` 0.8023%、`kb_list_batch_selected` 1.3191%（阈值 ≤1.5%）；
1440/390 均无横向溢出、无 console/page error，见 `diff_report.json` 与 `capture_report.json`（gitignored）。关键还原：卡片 364×150（桌面）/270×132（移动）、头部 70px/179px、描述 39.59px/35.63px 与原型一致；批量条按原型最终 computed 精确对齐（桌面 radius 12px + shadow `0 14px 36px rgba(18,33,62,.18)`；移动 padding 8px 10px、gap 6px、font 12px、checkbox 26×26、`.link` padding 4 gap 3），选中卡沿用原型最终白底蓝边覆盖；加载骨架、错误态、空态与搜索无结果态分别按原型呈现。
- 状态与交互边界：加载中显示 3 张骨架卡并标记 `aria-busy`/`role=status`；加载失败显示独立 `.kb-error-state[role=alert]` 与「重新加载」，不冒充空态；空态与搜索无结果使用不同文案/CTA；创建/编辑模态框校验名称 trim 1–80、介绍 ≤500，服务端错误内联展示；单删必须逐字输入知识库名称才解锁确认按钮，DELETE 为软删入回收站（`deleted_at` 非空），撤销调 `POST /api/v1/trash/restore` 恢复；批量模式支持卡片点击/Enter/Space、全选/取消选择与确认框，批量删除逐项顺序调用 DELETE，部分失败如实显示成功/失败计数并保留可恢复项，不宣称事务性原子删除；撤销恢复仅作用于当前页面最近一次软删，完整回收站/永久删除归 T31；排序为客户端对真实返回集合的稳定排序，卡片进入 `/knowledge-bases/{id}` 详情跳转归 T23；排序/更多菜单支持外部点击、Escape 与触发按钮焦点恢复，模态框支持 Escape 关闭（提交/删除进行中阻断关闭）。
- 真实浏览器功能：使用 `next start -p 3107`、真实 Better Auth 邮箱验证码登录（本地真实 TCP SMTP sink）、PostgreSQL（`embedded-postgres` 19 native 去 pgvector 兼容库，已说明环境边界）与 Redis `/15`，`tmp/t22_functional.ts` 11 项全部通过：加载骨架→空态、500 错误态→重新加载恢复、创建校验与真实写库、搜索防抖真实 `q` 请求/无结果/清空、排序菜单 Escape 焦点恢复与升降序、更多菜单 Escape 焦点恢复与真实 PATCH 编辑、单删错名禁用/正确名称解锁/真实 `deleted_at` 与撤销恢复 null、批量 Space 选择/全选/取消选择/故障注入部分失败（DB 预软删一项后批量 1 成功 1 失败、撤销只恢复成功项）、批量全部成功删除与撤销恢复、模态框 Escape 与重名 409 内联错误、390×844 批量条计算样式与无横向溢出；`pageErrors=[]`，console 仅人为触发 500/404/409 的预期资源错误。
- 证据：`output/ui_acceptance/current/knowledge_bases/diff_report.json`、`capture_report.json`、`functional_report.json`、`{desktop_1440x900,mobile_390x844}/` 正式截图与 `_diff.png`、`functional/*.png`、`tmp/t22_{unit,typecheck,lint,build,capture,functional}.log`（均 gitignored）；临时采集/验证脚本 `tmp/t22_*` 与本地兼容 PG/Redis 不提交。

#### 6.4 对话页 UI-02 验收记录（2026-12-23）
- 页面/路由：`/chat/[id]`（`src/app/(app)/chat/[id]/page.tsx` + `chat_client.tsx`，纯函数 `src/lib/ui/chat_page.ts`），服务端校验 UUID、读取真实会话详情并并行加载本人知识库/模型/设置/记忆与查询参数；不存在或跨用户会话返回 404；未登录由受保护布局重定向 `/login`。页面消费首页 handoff `/chat/{id}?ask=...&attachments=...` 自动提交一次，完成后用 `router.replace('/chat/{id}', { scroll: false })` 清理 URL，刷新不回放旧问题。
- 基准与截图：基准取 T17 `output/ui_acceptance/baseline/chat/{desktop_1440x900,mobile_390x844}/` 的 `core_chat`、`chat_sources_modal`、`chat_empty_session`、`chat_no_hit`，正式版存 `output/ui_acceptance/current/chat/`；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异：桌面 `core_chat` 0.478%（exact 0.716%）、`chat_sources_modal` 0.451%（exact 1.827%）、`chat_empty_session` 0.321%（exact 0.410%）、`chat_no_hit` 0.233%（exact 0.281%），阈值 ≤1.0%；移动 `core_chat` 0.833%（exact 1.276%）、`chat_sources_modal` 1.286%（exact 3.596%）、`chat_empty_session` 0.298%（exact 0.374%）、`chat_no_hit` 0.404%（exact 0.495%），阈值 ≤1.5%；
1440/390 均无横向溢出，无 console/page error，核心几何与原型实测误差 ≤0.03px（≤2px），见 `diff_report.json` 与 `*_compare.png`（gitignored）。`.recent-item.active` 对齐原型 `.recent-item.active { background:#10253b; color:#7ea5f2; }` 及 `.recent-more { opacity:1 }`；来源卡标题蓝色 `#6b8fe4` + 6px 缩进、正文/百分比 `#65748a`、vote 44px；来源弹窗按原型 `.kb-modal/.chunk-box` 对齐（白底 560px/移动 `calc(100vw - 28px)`、radius 16px、blur(3px) 遮罩、精确 padding/字号/分隔线/按钮尺寸），百分比显示一位小数，来源卡内联仍取整。
- 状态边界：原型 `chat_streaming` 为预置服务端 `generating` 静态状态，而正式版仅在客户端真实 SSE 活跃时显示红色「停止」按钮，因此不以静态 fixture 对基线宣称像素阈值通过，改为在真实本地 SSE 流式过程中采集 `functional/streaming_active.png` 与失败态 `functional/failure_retry.png` 作为证据；原型 `chat_memory_drawer` 为右侧长期记忆管理抽屉（新增/启用/删除/管理全部），当前 T21 仅实现只读「长期记忆」弹窗（`chat-memory-modal`，真实展示本轮注入记忆并支持 Escape/遮罩关闭），完整 CRUD 管理抽屉归 T30 长期记忆 UI，不计入 T21 阈值且如实记录为后续范围。
- 真实浏览器功能：使用真实 `next start -p 3106`、真实 PostgreSQL（容器无预装官方 PostgreSQL/pgvector，采用 npm `embedded-postgres` PostgreSQL 19 native + 去掉 pgvector 的兼容迁移，仅用于本地 UI/SSE 验证，不等价官方 `npm run db:migrate`）、真实 Better Auth session Cookie，以及本地 OpenAI 兼容 HTTP SSE stub（`/v1/embeddings`、`/v1/chat/completions`，按问题内容切换正常/慢速/中断/500）；13 项功能链路全部通过：Shift+Enter 仅换行、Enter 发起真实 SSE 并出现停止按钮、流式输出部分回答、点击停止后保留部分回答且 DB run `status=cancelled`、上游中途断流保留部分回答并显示重试、点击重新生成后新 run 完成且回答完整、点赞持久化且 UI 选中、`?ask=` handoff 自动发送并完成后 URL 清理、记忆只读弹窗打开与 Escape 关闭、无 console/page error；
12 项核心交互全部通过：查看全部/内联引用/点击第二条来源均可打开来源弹窗并聚焦对应条目、Escape/X/遮罩关闭及焦点恢复、附件选择生成/移除 chip、知识库选择更新工具栏、无 console error；刷新后历史反馈仍回显选中态（`aria-pressed=true`）。修复真实缺陷：前端反馈原提交 `good|bad` 被后端 400，改为提交 `up|down`、历史 `up→good/down→bad` 映射；handoff 后 `router.refresh()` 会恢复 `?ask=`，改为 `router.replace` 清理；「查看全部」改为聚焦第 1 条。
- 证据：`output/ui_acceptance/current/chat/diff_report.json`、`output/ui_acceptance/current/chat/{desktop_1440x900,mobile_390x844}/`、`output/ui_acceptance/current/chat/functional/{streaming_active,failure_retry}.png`、`functional_report.json`（13 项）、`core_interactions_report.json`（12 项）、`feedback_history_report.json`、`output/t21_unit.log`、`output/t21_build.log`（均 gitignored）；临时验证脚本 `tmp/t21_*.mjs|py` 与本地兼容数据库/服务不提交。

### 9. 参照界面复刻取证（逆向复刻截图）

适用：把外部参照产品的真实界面作为复刻对象、需要用 HTML/CSS 对位重建时（例：模型服务模块按 Cherry Studio 2.2.12 复刻）。
边界：本节产出的图是**取证用参考图（`ref`）**，不是本项目的回归基线；`baseline` 一词专指实现侧、须人工签署的 golden（见 `engineering/visual_testing_strategy.md` §0 与 §6）。

#### 9.1 前置固定项（缺一项则整组作废重拍）

| 项 | 要求 |
|---|---|
| 视口 | 取参照来源的真实视口并写明 px（如 1440×900、1104×722、390×844）；浏览器缩放 100% |
| DPR | 参照图与自建稿**同 DPR**；官图多为 2 倍密度，自建稿用 `deviceScaleFactor=2` 同倍率出图后再比。回归基线仍按 §4 固定 `deviceScaleFactor=1`，两套图不混用 |
| 动画/动态 | `reducedMotion=reduce`、禁用 transition/animation、隐藏 caret、等 `document.fonts.ready` 后再截 |
| 干扰 | 关掉悬浮提示、选中态与闪烁光标；一图只截一个状态，不用长滚动图充当多态证据 |

#### 9.2 六步流程

1. 采参考图：单状态单张（组件优先，辅以整页与细节图），命名 `<组件>-<状态>-ref.png`。
2. 对位开发：把 `ref` 半透明叠加（Overlay）在自建页面之上写 HTML/CSS；量测值（控件尺寸、列宽、内外距、节距）逐项写进表格，不靠目测。
3. 截实现图：同一视口、同 DPR、同状态截 `<组件>-<状态>-actual.png`。
4. 验收：拼成 `ref | actual | diff` 三列状态对比矩阵；diff 只用于查漏，阈值与门禁仍按 §5、§7 执行。
5. 响应式：每个断点重复第 1–4 步，断点取 §4 的 1440/1280/390 与本页实际断点（如左栏 ≤1080 降宽）。
6. 收尾：`ref` 放 `tmp/`（gitignored，兼顾版权与体积），只把结论数值与对比图摘要写回文档；`actual` 与对比图按 §8 证据路径存 `output/`。

#### 9.3 来源与冲突裁定

- 每条参考图标注来源、日期与等级：官方仓库/官网一手图 A、第三方 B、推断 C（C 必须写"推断"，未取到时写"未获取实图"）。
- 一手来源优先：官方仓库图（`.github/images`、docs assets）> 官网产品页 > 第三方文章；官方图缺失时可用源码类值换算，但必须标注"未获取实图"。
- 官方图与源码版本冲突时：**结构以实图、尺寸以源码**。先用已知令牌反推倍率证伪（如开关 44×22、行高 32 在图上恰为 88×44、64，即 2 倍密度无误），据此判定官图是否来自另一构建。
- 取色：用取色器对真实界面取实测色值，不凭观感转述；色值写入 `ui/design_tokens.json` 并记来源。对齐范围不含配色，主色沿用本项目体系（§1.1）。

#### 9.4 红线

1. 截图只作参考：文字与图标优先原生资源（真实字体、SVG 图标、真实 logo），禁止描图或用截图贴片冒充控件。
2. `ref` 图不得命名 `baseline`、不得放进 `output/ui_acceptance/baseline/`、不得参与 `verify_visual_baseline` 与签署。
3. 复刻取证不等于验收：仍需按 §7.3 交改前/改后截图由用户拍板。

### 10. 与其他文档的关系

- 功能与范围：`docs/product/product.md`
- 接口与字段：`docs/api/api_contract.yaml`、`docs/data/data.md`
- 业务状态与异常：`docs/product/product.md`
- 测试与发布：`docs/platform/delivery.md`
- 视觉基线与 CI：`docs/engineering/visual_testing_strategy.md`
- 本规范与上述文档冲突时，以用户确认的范围与最新指令为准；界面还原要求以本规范为强制验收依据。
