# 前端界面还原与验收规范

- 版本：v1.0
- 日期：2026-12-22
- 验收基线：`docs/prototype/ragbase_personal.html`（关于页显示 v5.0.1）
- 适用范围：正式版全部用户可见页面、弹窗、抽屉、菜单、提示与状态
- 强制等级：**P0 上线硬门槛；界面验收未通过不得上线**

## 1. 决定与原则

### 1.1 核心决定

**正式版前端界面必须与原型保持一致。** 原型是唯一的视觉、布局、交互和文案基线，不另做一套简化设计，不以“风格接近”“功能可用”代替还原验收。

“一致”指：页面结构、区域划分、导航层级、组件形态、间距尺寸、字体字号、颜色、圆角、图标、交互反馈和响应式行为与原型一致，并通过逐页截图 diff、DOM/几何自动化检查与 AI 自检完成验收；**阈值达标后仍须提交改前/改后截图由用户拍板，未拍板不算验收、不合入**。

### 1.2 必须区分三类页面

| 类型 | 判定 | 还原要求 |
|---|---|---|
| 原型已有页面 | 原型中存在对应路由、弹窗或视图 | **逐页像素级还原**，按本规范做截图 diff 与自动化/AI 自检 |
| 原型已有视图的交互改造 | 原型有视图但 P0 交互必须改变（如 UI-14 登录） | 保留布局骨架、组件语法和视觉 token，仅改变业务必需交互；差异登记到 PRD |
| 新增 P0 页面 | 原型没有但 P0 必需 | 沿用原型同一套 design token、组件和布局语法实现，由 AI 采集截图做 diff 自检并修正；不得自创另一套视觉风格 |

原型中的企业版页面、团队管理、假登录、演示数据不属于“原型已有页面”的保留范围；个人版 P0 不展示。原型内部包含多个历史版本的脚本和样式片段，**以最终实际渲染结果为准**，不得照搬已被覆盖的旧样式。

明确分类：
- **UI-14 登录/注册**：原型已有登录弹窗视图，属于“原型已有视图的交互改造”，保留布局骨架、表单节奏、按钮层级与视觉 token，把密码/注册/忘记密码交互替换为真实邮箱验证码流程；不再重复归类为新增 P0 页面。
- **新增 P0 页面**：站点配置/Logo 管理（`#/admin/site-config`，仅管理员）、隐私政策（`#/privacy`）、用户协议（`#/terms`）、公开页脚/备案信息；均沿用原型 token。

### 1.3 允许的差异（仅限以下）

1. 品牌名称、Logo、Favicon、备案号、隐私政策/用户协议链接改为服务端站点配置返回。
2. Mock 数据替换为真实数据；内容长度不同导致的自然换行可不同，但容器、字号、间距规则必须一致。
3. 假登录替换为真实邮箱验证码登录：UI-14 按第 1.2 节“原型已有视图的交互改造”验收。
4. 企业版入口移除、个人版 P0 之外的能力隐藏。
5. 浏览器原生滚动条、日期控件、字体抗锯齿造成的细微渲染差异。
6. 安全与合规必需的新增内容（如协议确认、备案信息），使用原型的排版组件实现。

**除上述差异外，任何视觉或交互改动都必须登记差异并按原型实际样式修正；AI 不得自行发明风格、省略区块或降低还原标准。**

## 2. 视觉基线（从原型提取）

以下数值来自原型最终样式，是首版实现基线；实现时以原型实际 CSS 为准，不得用近似色替代。

**重要：原型不是单一主题。** 对话/首页使用深色外壳，知识库页面通过 `fg-light-scope` 切换为浅色，设置页与模型服务页另有独立浅色样式（`--cs-*` 等）。验收必须逐页采集原型最终渲染结果，禁止把全站统一改成深色或浅色，也禁止用一张主题样式表覆盖所有页面。

| 项目 | 基线值（通用 token；页面级样式可覆盖） |
|---|---|
| 默认主题 | 深色对话外壳；内容页/设置页/模型服务页以原型实际浅色样式为准 |
| 主背景 | 深色 `#0f1117`，侧栏 `#0f1117`，卡片 `#1c1e24`，浮层 `#24252d`；浅色页面按 `fg-light-scope` / 页面 CSS 取值 |
| 主色 | `#2b5fd9`；悬停 `#1e4fc4`；浅色强调 `#5b8def`；强调文字 `#9db9f2`；强调容器 `#10253b` |
| 文字颜色 | 深色区域：主文字 `#f1f1f1`；次级 `#c7ccd6`；弱化 `#9aa1ad`；更弱 `#858c9a` |
| 边框 | 深色区域默认 `rgba(255,255,255,.12)`；弱 `rgba(255,255,255,.08)`；强 `rgba(255,255,255,.2)` |
| 状态色 | 成功 `#4cc38a`；警告 `#f5c451`；危险 `#ff9d99`；危险容器 `#3a1d1e` |
| 字体 | `"Geist","PingFang SC","Microsoft YaHei","Noto Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`；等宽 `"JetBrains Mono","SF Mono","Consolas",monospace` |
| 圆角 | xs 4px / sm 6px / md 8px / lg 12px / xl 16px / modal 20px / btn 8px |
| 侧栏 | 展开宽度 260px；按原型响应式规则折叠或隐藏 |
| 响应式断点 | 原型使用 1180 / 1120 / 980 / 820 / 760 / 640 / 600 / 520 / 360px 等断点，按页面原型实际规则实现 |
| 主题切换 | 设置页 `theme` 支持 `light` / `dark`；两种主题下每页都必须验收，具体底色按原型实际渲染 |

开发要求：把这些变量沉淀为全局 design token，保留页面级 light/dark scope；组件直接引用 token；禁止使用 Tailwind 默认色板、默认圆角或默认阴影覆盖原型。图标使用原型同款或视觉一致的图标集，禁止用文字/emoji 替代。

> 基准采集补充（2026-12-22）：原型最终生效脚本 `applySettings()` 固定 `document.documentElement.dataset.theme='light'`，因此原型基准中 light 为最终渲染权威基准；dark 基准由脚本在运行时设置 `data-theme="dark"` 应用原型自带 dark CSS 得到，标记为 `forced_dark_reference`，仅作深色 token/样式参考，正式版仍必须按本规范实现并逐页验收 light/dark，深色页面需对照原型 dark CSS 变量逐页复核并保存自检记录。

## 3. 页面与范围清单

原型已有页面按以下路由和视图逐项验收；新增 P0 页面单独列出。

### 3.1 原型已有页面（像素级还原）

| 编号 | 路由/视图 | 主要验收区域 | 必验状态 |
|---|---|---|---|
| UI-01 | `#/` 首页 / 新对话 | 侧栏、知识库选择、输入区、附件、欢迎区 | 默认、无知识库、未配置模型、生成中、无命中、错误 |
| UI-02 | `#/chat/:sid` 对话页 | 消息流、引用卡片、反馈按钮、输入区 | 加载中、流式输出、停止、失败、空会话 |
| UI-03 | `#/knowledge-bases` 知识库列表 | 列表/卡片、搜索、新建、批量操作 | 空态、搜索无结果、加载、错误 |
| UI-04 | `#/knowledge-bases/:id` 知识库详情 | 头部信息、资料列表、文件夹/标签、检索测试 | 空库、导入中、解析失败、检索无结果 |
| UI-05 | `#/knowledge-bases/:id/import` 导入向导 | 步骤、来源选择、上传区、参数、预览、确认 | 上传中、校验失败、重复文件、成功 |
| ~~UI-06/07/07A~~ | ~~`#/knowledge-items` 三页~~ | 2026-12-27 随「资料管理整簇删除」作废（ADR-0054），资料管理动作收口到 UI-04 知识库详情 | — |
| UI-08 | `#/ai-services` 模型服务（`#/models` 为兼容别名） | 服务商/模型主从结构、添加流程、默认绑定、测试连接 | 未配置、测试中、成功、失败、密钥脱敏 |
| UI-08A | `#/usage` 用量统计 | 统计卡片、筛选窗口、明细 | 无用量、有数据、加载/错误 |
| UI-09 | `#/settings/general` 通用设置 | 设置导航、表单、主题与偏好 | 保存中、保存失败 |
| UI-10 | `#/settings/memory` 长期记忆 | 开关、列表、增删改 | 空态、关闭状态 |
| UI-11 | `#/settings/data` 数据与回收站 | 备份导出/导入、回收站、注销账号 | 加密确认、导入覆盖确认、空回收站 |
| UI-12 | `#/about` 关于 | 版本、说明、合规信息 | 默认 |
| UI-13 | 全局组件 | 侧栏、顶栏、菜单、弹窗、抽屉、下拉、Toast、确认框、分页、标签 | 打开/关闭、悬停、焦点、禁用、加载 |
| UI-14 | 登录/注册（原型已有视图，交互改造） | 邮箱输入、验证码、协议确认、公告条 | 倒计时、错误、锁定、账号停用、SMTP 失败 |

> 兼容路由：`#/models`、`#/settings/ai` → `#/ai-services`；`#/trash` → `#/settings/data`；`#/memories` → `#/settings/memory`。个人版不验收最终重定向到首页的企业版路由（`monitoring`、`retrieval-logs`、`admin-users`）。

### 3.2 新增 P0 页面（同风格验收，AI 自检截图）

| 编号 | 页面 | 说明 |
|---|---|---|
| UI-15 | 站点配置 / Logo 管理（`#/admin/site-config`） | 仅管理员可见；站点名称、Logo/Favicon、备案号、隐私/协议链接、公告、账号安全；复用原型设置页布局与表单组件 |
| UI-16 | 隐私政策、用户协议（`#/privacy`、`#/terms`） | 公开可访问；公开站点页脚与关于页增加入口；站点配置可指向站内页或外部 HTTPS |
| UI-17 | 备案与页脚信息 | 公开协议页/关于页展示备案号并链接 `https://beian.miit.gov.cn/`、协议入口；认证页（登录/注册/忘记密码）表单内保留行内协议链接，页脚按 2026-12-24 移动端对齐要求仅居中展示单行备案号并贴底，不重复展示站点名与协议链接；仅站点配置有值时展示对应项 |

## 4. 验收环境与基准

### 4.1 固定验收视口

| 视口 | 尺寸 | 用途 |
|---|---|---|
| 桌面标准 | 1440 × 900 | 主验收视口，必须逐页对比 |
| 桌面笔记本 | 1280 × 800 | 次验收视口 |
| 平板 | 760 × 900（及 980 边界） | 验证折叠/抽屉切换 |
| 手机 | 390 × 844 | 移动端主验收视口 |
| 小屏手机 | 360 × 800 | 最小宽度边界 |

每页至少在 1440、390 两个视口做截图 diff；响应式规则有改动的页面加测 1280、760、360 及对应临界宽度。

### 4.2 基准数据（2026-12-22 已锁定）

- 两套确定性数据夹具保存于仓库，页面固定时钟为 `2026-12-22T12:00:00+08:00`，所有 ISO 时间固定：
  - `tests/fixtures/ui/visual_baseline_dataset_a.json`：空态/首次使用（无知识库、资料、会话、记忆、回收站、用量与模型服务；sha256 `53f5e339dfc5e8ce525c9fe754708d9e33d4d17ff7fe1ace55db84c35336ba5e`）
  - `tests/fixtures/ui/visual_baseline_dataset_b.json`：完整演示数据（3 知识库、5 资料、1 会话/2 run（含引用与记忆引用）、2 条长期记忆、1 条回收站、2 条用量、1 个模型服务+3 个模型绑定；含占位假 Key `sk-visual-baseline-placeholder-a9f2`，不是真实凭据；sha256 `65dd79e88cde6e7a521623b84299bcc470e648d411cdb7e246bf2c6ddb92a1fc`）
- 原型截图与正式版截图使用同一套内容、同一路由、同一视口、同一主题、同一滚动位置和同一展开状态。
- 动态内容（时间、ID、用户名、头像、模型返回文本）在对比前用 mask 标记；mask 区域由 AI 结合 DOM/几何与视觉自检核对结构、字号、间距，不因 mask 跳过检查。
- 最终渲染 token 摘要固定保存于 `tests/fixtures/ui/prototype_design_tokens.json`（由采集脚本从 computed style 提取，完整 60 组详见 `output/ui_acceptance/baseline/tokens.json`）。

### 4.3 基准采集（2026-12-22 已执行）

1. 使用 Playwright 1.66.1 加载 `docs/prototype/ragbase_personal.html`，按页面清单采集基准截图，保存到 `output/ui_acceptance/baseline/<route>/<viewport>/<caseId>__<theme>__<viewport>.png`。脚本为 `scripts/capture_ui_baseline.ts`，命令 `npm run ui:baseline`（支持 `--force`、`--only <caseId|slug>`、`--out <dir>`；本地 `PLAYWRIGHT_BROWSERS_PATH` 缺失时自动回退 `~/.cache/ms-playwright`）。
2. 采集结果：共 67 个用例、284 张基准图、60 组最终渲染 computed style token，全部用例 0 console/page error、0 遗漏、PNG 尺寸与视口一致、文件 SHA-256 与 `manifest.json` 一致：
   - 15 个主路由（home、chat、kb-list、kb-detail、kb-import、items、item-detail、item-reindex、ai-services、usage、settings-general、settings-memory、settings-data、about、not-found）× 6 视口（1440×900、1280×800、980×900、760×900、390×844、360×800）× light+forced dark = 180 张；
   - 4 个兼容别名（`/models`、`/settings/ai`、`/trash`、`/memories`）× 1440/390 × light = 8 张；
   - 9 个空态/首次使用用例 × 1440/390 × light = 18 张；
   - 39 个组件与页面状态用例（无模型、浮层/抽屉/确认/Toast、空库/失败/检索测试、导入各步骤/重复文件、筛选/卡片/重建、模型默认/全部、设置/记忆/数据/重置/加密弹窗、登录/注册/错误等）× 1440/390 × light = 78 张。
3. 采集脚本输出：`output/ui_acceptance/baseline/manifest.json`（原型 SHA-256、数据集 SHA-256、视口/主题/用例清单、每张截图 SHA-256、原型缺口与 UI-01~UI-17 状态覆盖矩阵）、`tokens.json`、`coverage.json`；这些产物与截图均在 gitignored 的 `output/`，可重复生成，仓库只提交夹具、token 摘要与脚本。
4. 正式版实现后，用同一脚本/视口/数据集采集正式版截图，路径为 `output/ui_acceptance/current/<route>/<viewport>/<state>.png`。
5. 生成并排对比图与 diff 图，路径为 `output/ui_acceptance/diff/`，同时保存检查结果 JSON。
6. 基准截图一旦确认，后续如原型未变不得重拍覆盖；脚本默认跳过已存在截图并比对原型 SHA-256，原型变化或确需重拍时必须使用 `--force` 并记录变更原因后重新验收。
7. 确定性措施：每个截图用例独立 browser context（空存储，禁用原型 localStorage/IndexedDB 持久化）、冻结页面时钟、禁用过渡/动画与 caret、浏览器 `reducedMotion=reduce`、`deviceScaleFactor=1`；导航后等待原型 `hashchange` 处理完毕再注入瞬时界面状态并渲染，避免原型 hashchange 清空 `ui.kbTab`/`ui.kbTest`/`ui.chatMemoriesOpen` 等状态。

### 4.4 原型缺口与状态覆盖登记（不伪造基准）

`manifest.json` 的 `prototypeGaps` 与 `stateCoverage` 已如实登记以下缺口，正式版实现对应任务必须补齐并在自检记录登记：

- 新增 P0 页面 UI-15 站点配置/Logo 管理、UI-16 隐私政策/用户协议、UI-17 备案与页脚在原型中不存在，无原型基准图；沿用本规范锁定 token 与组件样式实现，由正式版截图自检。
- UI-11 注销账号入口与确认弹窗未在原型最终渲染中实现；正式版按 UI-11 与设置页危险区样式补齐，后端 `/api/v1/account/delete` 已交付。
- UI-14 原型登录/注册为本地假登录，正式版保留弹窗布局骨架并改为真实邮箱验证码交互；`baseline/login/` 记录原型已有视图供布局对照。
- 原型最终固定 light；dark 为 `forced_dark_reference`，正式版 dark 以原型 dark CSS 变量为参考逐页复核。
- UI-06 资料管理无知识库状态：原型 `viewItems()` 直接读取 `state.kbs[0].id`，`state.kbs` 为空会运行时抛错；`items_empty` 基准使用保留知识库并清空 `items/chunks` 的 0 资料空态（dataset_b），无知识库场景由正式版增加空态与禁用导入守卫。
- 部分加载/错误状态原型未定义（如 KB 列表加载/错误、用量加载/错误、重建处理中/失败、对话流式失败中间帧）；`stateCoverage` 已标注说明，正式版沿用相邻空态/Toast/确认框样式实现并补充自检。
- 企业版路由 `/monitoring`、`/retrieval-logs`、`/admin-users` 在原型中重定向回首页，不纳入个人版页面验收。

## 5. 验收方法

### 5.1 三层检查

| 层级 | 方法 | 通过条件 |
|---|---|---|
| 结构检查 | 自动化 DOM/几何对比 + AI 自检核对 | 页面区块、导航、组件数量与层级一致；无缺失、无多出、无错位 |
| 样式检查 | 计算样式与几何检查 | 关键容器尺寸/位置误差 ≤ 2px；颜色、字体、字号、字重、行高、圆角、边框与原型一致 |
| 截图对比 | 同条件截图 + 像素 diff | 非 mask 区域差异像素占比 ≤ 1.0%（桌面）/ ≤ 1.5%（移动）；无可见错位、裁切、重叠、溢出 |

阈值放宽必须由用户书面确认；开发者不得为了让结果通过而调高阈值、扩大 mask 或修改基准截图。

### 5.2 交互与状态检查

逐页验证并截图：

- 悬停、聚焦、按下、禁用状态样式；
- 弹窗/抽屉打开与关闭、遮罩、ESC、点击遮罩行为；
- 下拉菜单、右键菜单、Toast、确认框、分页、标签切换；
- 加载态、骨架屏（如原型有）、空态、错误态、无命中态；
- 长文本、超长文件名、多条引用、超大数字不破坏布局；
- 390px 下侧栏折叠/抽屉、表单、表格横向滚动或卡片化行为与原型一致；
- 键盘 Tab 顺序可见焦点，按钮有可读名称；不因无障碍改动破坏原型布局。

### 5.3 视觉缺陷分级

| 等级 | 定义 | 上线要求 |
|---|---|---|
| P0 阻断 | 页面/区块缺失、路由错误、层级或布局崩坏、内容重叠/被裁切、横向溢出、关键操作不可见 | 必须清零 |
| P1 严重 | 颜色、字体、字号、间距、圆角、组件形态明显不符；状态缺失；响应式断点错误 | 必须清零 |
| P2 轻微 | 字体抗锯齿、1px 渲染、浏览器原生控件细微差异 | 逐条登记并说明原因后可接受 |

## 6. 逐页验收记录

每个页面完成后填写并留存，建议保存到 `output/ui_acceptance/record_<route>.md`：

| 字段 | 内容 |
|---|---|
| 页面/路由 | 如 `#/knowledge-bases/:id` |
| 原型截图 | 基准截图路径 |
| 正式版截图 | 当前截图路径 |
| 视口/主题 | 1440×900 深色 / 390×844 深色等 |
| diff 结果 | 差异占比、diff 图路径 |
| 计算样式核对 | 关键容器尺寸、色值、字号核对结果 |
| 状态核对 | 已验状态清单 |
| 缺陷列表 | P0/P1/P2 数量与说明 |
| 结论 | 通过 / 不通过 |
| 自检结论 | AI 是否通过、修正轮次与剩余 P2 说明 |

## 7. 验收门禁

1. **开发前**：先采集并锁定该页面基准截图；没有基准不得开始页面实现验收。
2. **提交前**：每个页面必须完成 1440 与 390 截图 diff、状态核对，P0/P1 清零。
3. **AI 自检 + 用户拍板**：高保真原型已存在，AI 自己生成“基准截图 / 正式截图 / diff 图”，不达标即修改样式/布局并重跑，直到阈值达标且 P0/P1 清零；**达标后将改前/改后截图交用户拍板，拍板通过才计入验收，未拍板不算验收、不合入**。
4. **发布前**：全部页面清单通过，新增 P0 页面完成 AI 截图自检和记录，验收记录齐全。
5. **不通过处理**：回到实现修复并重新截图验收，禁止跳过或降低标准。同一处连续 3 轮 AI 自检仍不达标时，停止循环并标记 `blocked`，记录轮次、截图/diff、已尝试修复和根因判断；若根因是原型基线或产品要求冲突，先更新 `docs/prd_personal.md` 的原型差异记录并由用户决定是否调整基线，不得自行降低阈值、扩大 mask 或改基准截图。

## 8. 自动化与脚本

- E2E：Playwright 1.66.1 负责页面导航、状态构造、截图与响应式验证。
- 截图 diff：使用与 Playwright 配套的像素对比工具（如 `pixelmatch`）在 CI 或发布前运行；依赖版本锁定并写入 `package.json`。
- 变更范围控制：开发过程中本地只跑受影响页面的定向视觉测试；全量逐页对比放到发布前或 CI，避免本机资源不足。
- 测试失败必须保留失败截图与 diff 结果，不得自动删除或覆盖。
- 视觉验收结果属于交付证据，保存到 `output/`，不提交包含用户隐私数据的截图到公开仓库。

### 6.6 知识库详情 UI-04 验收记录（2026-12-23）
- 页面/路由：`/knowledge-bases/[id]`（`src/app/(app)/knowledge-bases/[id]/page.tsx` + `knowledge_base_detail_client.tsx`，纯函数 `src/lib/ui/kb_detail.ts`），真实读取 KB 详情/资料分页/文件夹/标签/模型绑定，资料筛选（q/tag/collection_id/status/format）、启停 PATCH、批量移动/标签/删除、新建文件夹、信息编辑与搜索配置 PATCH 均接入真实 API；检索测试调用 `POST /api/v1/knowledge-bases/{id}/search`，hybrid 缺 Embedding 时真实降级 keyword 并展示降级提示；导入中 `pending/processing` 轮询真实状态，失败记录来自后端 `status=failed`，不伪造任务或成功状态。
- 基准与截图：基准取 `output/ui_acceptance/baseline/knowledge_base_detail/{desktop_1440x900,mobile_390x844}/` 的 `core_kb_detail`、`kb_detail_empty`、`kb_detail_parse_failed`、`kb_detail_search_results`、`kb_detail_search_empty`，正式版存 `output/ui_acceptance/current/knowledge_base_detail/`；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异：桌面 0.5660% / 0.5494% / 0.6388% / 0.9946% / 0.6355%（阈值 ≤1.0%）；移动 1.1380% / 0.9117% / 1.3525% / 0.9628% / 0.9737%（阈值 ≤1.5%）；10 个场景全部通过，关键几何（桌面参数表 5 列起始 x=729/812/888/978/1055、结果卡边框 y=241/396/407/563；移动历史条边框 y=520/565、参数卡边框 y=622/730、结果卡顶 y=783，均与基准误差 ≤1px，≤2px 要求），无 console/page error，见 `diff_report.json`、`capture_report.json`、`geometry_report.json`（gitignored）。
- 关键还原与决策：资料名称使用原型 v13 品牌格式图标（PDF/MD/Word/Excel/图片/网页等内联 SVG），桌面参数表用 `table-layout:fixed` 精确列宽（86/76/91/76/auto + 首尾 padding 12/8），结果脚注沿用原型 `actions gap4 + margin-right6` 与 token/file 结构；移动端表格按原型卡片化、头部「失败记录」与主按钮第二行左对齐、无失败按钮时主按钮单独第二行，工具栏搜索/标签按钮按基准隐藏为 hover/focus-within 展示（`aria-label` 可访问、键盘聚焦显形，不改变静态基准）；空结果隐藏历史区并保留空态文案，空知识库/缺失知识库不崩溃。检索 citation 增补 `token_count`（可空，取 `chunks.token_count`，前端缺失时用 `tokensEstimate` 兜底），结果脚注显示真实分块 token 数而非估算；其余页面样式/覆盖层仅修改 `src/app/globals.css`，不改数据库 schema/迁移/依赖。
- 真实浏览器功能：`tmp/t23_functional.ts`（`next start -p 3107` + 真实邮箱验证码登录 + 真实 PostgreSQL/Redis `/15` + 真实 API）9 步全部通过：核心加载与右侧真实信息、新建文件夹真实落库、批量添加标签真实 PATCH 与标签筛选、`q` 文本搜索、搜索配置 PATCH 与 Toast、关键词检索真实降级（`degraded=true`、`search_mode=keyword`、引用与 token 60）、无结果检索不写历史、`processing` 轮询到 `indexed` 与失败记录弹窗展示真实错误、空知识库与不存在知识库无崩溃；`pageErrors=[]`、无意外 console error。
- 证据：`output/ui_acceptance/current/knowledge_base_detail/{desktop_1440x900,mobile_390x844}/` 5×2 正式截图与 `_diff.png`、`diff_report.json`、`capture_report.json`、`geometry_report.json`、`functional_report.json`、`functional/*.png`、`tmp/t23_unit_final.log`、`tmp/t23_build*.log`、`tmp/t23_functional.log`（均 gitignored）；临时采集/验证脚本 `tmp/t23_*` 不提交。

### 6.5 知识库列表 UI-03 验收记录（2026-12-23）
- 页面/路由：`/knowledge-bases`（`src/app/(app)/knowledge-bases/page.tsx` + `knowledge_bases_client.tsx`，纯函数 `src/lib/ui/kb_list.ts`），服务端动态壳、受保护布局真实会话守卫；列表、搜索、创建、编辑、批量删除与撤销恢复全部调用真实 `/api/v1/knowledge-bases` 与 `/api/v1/trash/restore`，不读本地静态 fixture、不伪造成功状态；无会话时共享 `AppShell` 最近列表仅显示「还没有对话」以对齐原型空列表侧栏。
- 基准与截图：基准取 T17 `output/ui_acceptance/baseline/knowledge_bases/{desktop_1440x900,mobile_390x844}/` 的 `core_kb_list`、`kb_list_empty`、`kb_list_search_no_result`、`kb_list_batch_selected`，正式版存 `output/ui_acceptance/current/knowledge_bases/`；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异：桌面 `core_kb_list` 0.3889%、`kb_list_empty` 0.3245%、`kb_list_search_no_result` 0.2914%、`kb_list_batch_selected` 0.2934%（阈值 ≤1.0%）；移动 `core_kb_list` 1.0226%、`kb_list_empty` 1.186%、`kb_list_search_no_result` 0.8023%、`kb_list_batch_selected` 1.3191%（阈值 ≤1.5%）；1440/390 均无横向溢出、无 console/page error，见 `diff_report.json` 与 `capture_report.json`（gitignored）。关键还原：卡片 364×150（桌面）/270×132（移动）、头部 70px/179px、描述 39.59px/35.63px 与原型一致；批量条按原型最终 computed 精确对齐（桌面 radius 12px + shadow `0 14px 36px rgba(18,33,62,.18)`；移动 padding 8px 10px、gap 6px、font 12px、checkbox 26×26、`.link` padding 4 gap 3），选中卡沿用原型最终白底蓝边覆盖；加载骨架、错误态、空态与搜索无结果态分别按原型呈现。
- 状态与交互边界：加载中显示 3 张骨架卡并标记 `aria-busy`/`role=status`；加载失败显示独立 `.kb-error-state[role=alert]` 与「重新加载」，不冒充空态；空态与搜索无结果使用不同文案/CTA；创建/编辑模态框校验名称 trim 1–80、介绍 ≤500，服务端错误内联展示；单删必须逐字输入知识库名称才解锁确认按钮，DELETE 为软删入回收站（`deleted_at` 非空），撤销调 `POST /api/v1/trash/restore` 恢复；批量模式支持卡片点击/Enter/Space、全选/取消选择与确认框，批量删除逐项顺序调用 DELETE，部分失败如实显示成功/失败计数并保留可恢复项，不宣称事务性原子删除；撤销恢复仅作用于当前页面最近一次软删，完整回收站/永久删除归 T31；排序为客户端对真实返回集合的稳定排序，卡片进入 `/knowledge-bases/{id}` 详情跳转归 T23；排序/更多菜单支持外部点击、Escape 与触发按钮焦点恢复，模态框支持 Escape 关闭（提交/删除进行中阻断关闭）。
- 真实浏览器功能：使用 `next start -p 3107`、真实 Better Auth 邮箱验证码登录（本地真实 TCP SMTP sink）、PostgreSQL（`embedded-postgres` 19 native 去 pgvector 兼容库，已说明环境边界）与 Redis `/15`，`tmp/t22_functional.ts` 11 项全部通过：加载骨架→空态、500 错误态→重新加载恢复、创建校验与真实写库、搜索防抖真实 `q` 请求/无结果/清空、排序菜单 Escape 焦点恢复与升降序、更多菜单 Escape 焦点恢复与真实 PATCH 编辑、单删错名禁用/正确名称解锁/真实 `deleted_at` 与撤销恢复 null、批量 Space 选择/全选/取消选择/故障注入部分失败（DB 预软删一项后批量 1 成功 1 失败、撤销只恢复成功项）、批量全部成功删除与撤销恢复、模态框 Escape 与重名 409 内联错误、390×844 批量条计算样式与无横向溢出；`pageErrors=[]`，console 仅人为触发 500/404/409 的预期资源错误。
- 证据：`output/ui_acceptance/current/knowledge_bases/diff_report.json`、`capture_report.json`、`functional_report.json`、`{desktop_1440x900,mobile_390x844}/` 正式截图与 `_diff.png`、`functional/*.png`、`tmp/t22_{unit,typecheck,lint,build,capture,functional}.log`（均 gitignored）；临时采集/验证脚本 `tmp/t22_*` 与本地兼容 PG/Redis 不提交。

### 6.4 对话页 UI-02 验收记录（2026-12-23）
- 页面/路由：`/chat/[id]`（`src/app/(app)/chat/[id]/page.tsx` + `chat_client.tsx`，纯函数 `src/lib/ui/chat_page.ts`），服务端校验 UUID、读取真实会话详情并并行加载本人知识库/模型/设置/记忆与查询参数；不存在或跨用户会话返回 404；未登录由受保护布局重定向 `/login`。页面消费首页 handoff `/chat/{id}?ask=...&attachments=...` 自动提交一次，完成后用 `router.replace('/chat/{id}', { scroll: false })` 清理 URL，刷新不回放旧问题。
- 基准与截图：基准取 T17 `output/ui_acceptance/baseline/chat/{desktop_1440x900,mobile_390x844}/` 的 `core_chat`、`chat_sources_modal`、`chat_empty_session`、`chat_no_hit`，正式版存 `output/ui_acceptance/current/chat/`；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异：桌面 `core_chat` 0.478%（exact 0.716%）、`chat_sources_modal` 0.451%（exact 1.827%）、`chat_empty_session` 0.321%（exact 0.410%）、`chat_no_hit` 0.233%（exact 0.281%），阈值 ≤1.0%；移动 `core_chat` 0.833%（exact 1.276%）、`chat_sources_modal` 1.286%（exact 3.596%）、`chat_empty_session` 0.298%（exact 0.374%）、`chat_no_hit` 0.404%（exact 0.495%），阈值 ≤1.5%；1440/390 均无横向溢出，无 console/page error，核心几何与原型实测误差 ≤0.03px（≤2px），见 `diff_report.json` 与 `*_compare.png`（gitignored）。`.recent-item.active` 对齐原型 `.recent-item.active { background:#10253b; color:#7ea5f2; }` 及 `.recent-more { opacity:1 }`；来源卡标题蓝色 `#6b8fe4` + 6px 缩进、正文/百分比 `#65748a`、vote 44px；来源弹窗按原型 `.kb-modal/.chunk-box` 对齐（白底 560px/移动 `calc(100vw - 28px)`、radius 16px、blur(3px) 遮罩、精确 padding/字号/分隔线/按钮尺寸），百分比显示一位小数，来源卡内联仍取整。
- 状态边界：原型 `chat_streaming` 为预置服务端 `generating` 静态状态，而正式版仅在客户端真实 SSE 活跃时显示红色「停止」按钮，因此不以静态 fixture 对基线宣称像素阈值通过，改为在真实本地 SSE 流式过程中采集 `functional/streaming_active.png` 与失败态 `functional/failure_retry.png` 作为证据；原型 `chat_memory_drawer` 为右侧长期记忆管理抽屉（新增/启用/删除/管理全部），当前 T21 仅实现只读「长期记忆」弹窗（`chat-memory-modal`，真实展示本轮注入记忆并支持 Escape/遮罩关闭），完整 CRUD 管理抽屉归 T30 长期记忆 UI，不计入 T21 阈值且如实记录为后续范围。
- 真实浏览器功能：使用真实 `next start -p 3106`、真实 PostgreSQL（容器无预装官方 PostgreSQL/pgvector，采用 npm `embedded-postgres` PostgreSQL 19 native + 去掉 pgvector 的兼容迁移，仅用于本地 UI/SSE 验证，不等价官方 `npm run db:migrate`）、真实 Better Auth session Cookie，以及本地 OpenAI 兼容 HTTP SSE stub（`/v1/embeddings`、`/v1/chat/completions`，按问题内容切换正常/慢速/中断/500）；13 项功能链路全部通过：Shift+Enter 仅换行、Enter 发起真实 SSE 并出现停止按钮、流式输出部分回答、点击停止后保留部分回答且 DB run `status=cancelled`、上游中途断流保留部分回答并显示重试、点击重新生成后新 run 完成且回答完整、点赞持久化且 UI 选中、`?ask=` handoff 自动发送并完成后 URL 清理、记忆只读弹窗打开与 Escape 关闭、无 console/page error；12 项核心交互全部通过：查看全部/内联引用/点击第二条来源均可打开来源弹窗并聚焦对应条目、Escape/X/遮罩关闭及焦点恢复、附件选择生成/移除 chip、知识库选择更新工具栏、无 console error；刷新后历史反馈仍回显选中态（`aria-pressed=true`）。修复真实缺陷：前端反馈原提交 `good|bad` 被后端 400，改为提交 `up|down`、历史 `up→good/down→bad` 映射；handoff 后 `router.refresh()` 会恢复 `?ask=`，改为 `router.replace` 清理；「查看全部」改为聚焦第 1 条。
- 证据：`output/ui_acceptance/current/chat/diff_report.json`、`output/ui_acceptance/current/chat/{desktop_1440x900,mobile_390x844}/`、`output/ui_acceptance/current/chat/functional/{streaming_active,failure_retry}.png`、`functional_report.json`（13 项）、`core_interactions_report.json`（12 项）、`feedback_history_report.json`、`output/t21_unit.log`、`output/t21_build.log`（均 gitignored）；临时验证脚本 `tmp/t21_*.mjs|py` 与本地兼容数据库/服务不提交。

## 9. 与其他文档的关系

- 功能与范围：`docs/prd_personal.md`
- 接口与字段：`docs/api_contract.yaml`、`docs/data_dictionary.md`
- 业务状态与异常：`docs/business_rules_and_states.md`
- 测试与发布：`docs/test_acceptance_and_runbook.md`
- 本规范与上述文档冲突时，以用户确认的范围与最新指令为准；界面还原要求以本规范为强制验收依据。

### 6.1 全局壳层验收记录（2026-12-22）
- 受保护应用壳 `src/components/shell/app_shell.tsx` 按 T17 原型最终 CSS 实现桌面侧栏 260×900、主区 x=292 宽 1148、品牌 BrandLogo 32px + 18px/700 站点名、折叠按钮 32×32 白底细边框、新建对话按钮 40px 高白底圆角 10px、最近会话分组/26px 图标底座、账户栏 54px 高 `#f5f8fc` 圆角 10px 与版本 pill；≤980 窄屏默认 64px 常驻图标栏，展开为 260px 浮层 + 全宽遮罩。
- 视觉 diff 口径：从 T17 基准 `core_home__light__desktop_1440x900.png` 与 `core_home__light__mobile_390x844.png` 裁出侧栏区域（桌面 260×900、移动 64×844），与正式版 `desktop_sidebar_light.png`/`mobile_sidebar_light.png` 比较，差异像素定义为 RGB 任一通道绝对差 >8；最终桌面 0.743%（阈值 ≤1.0%）、移动 0.526%（阈值 ≤1.5%），关键矩形误差 ≤2px。对比图与报告保存在 `output/ui_acceptance/current/shell/`（gitignored）。
- 交互与焦点：截图脚本真实登录链路验证未登录跳登录、兼容别名服务端/客户端跳转、账户菜单键盘打开/首项获焦/ESC 恢复焦点、移动端图标栏展开/遮罩关闭；临时探针页验证 Modal 焦点陷阱/ESC/遮罩/滚动锁与焦点恢复、ConfirmDialog busy 阻断、Toast 自动消失、Tabs 方向键/Home/End、Pagination 翻页与 ErrorBoundary 降级，探针页已删除。页面正文仍为「暂未开放」占位，待后续页面任务替换。

### 6.2 登录/注册 UI-14 验收记录（2026-12-22）
- 页面/路由：公开登录/注册统一入口 `/login`（`src/app/login/page.tsx` + `login_form.tsx`），保留原型 `.app > .auth-gate > .modal.auth-modal` 布局骨架与 token：桌面卡片 x=0 y=256.38 420×387.25、移动 259×383.25，标题 18px/650、输入 38px 高圆角 8px、主按钮 38px 高、错误/成功/停用状态沿用相邻文案层级；交互改造为真实邮箱验证码（不提供假登录、独立密码/忘记密码或静态成功）。
- 截图与 diff：基准取 `output/ui_acceptance/baseline/login/{desktop_1440x900,mobile_390x844}/login_{default,error}__light__*.png`，正式版存 `output/ui_acceptance/current/login/` 同名目录，并补采 `login_code_sent`、`login_suspended`、`login_smtp_failed` 状态图；Pillow/numpy 按 RGB 任一通道绝对差 >8 计差异像素：桌面默认 0.290%、错误 0.355%（阈值 ≤1.0%），移动默认 1.067%、错误 1.315%（阈值 ≤1.5%），1440/390 均无横向溢出；关键容器/标题/描述/表单字段/主按钮坐标与原型 computed 误差 0px（阈值 ≤2px），见 `diff_report.json`、`geometry_report.json` 与 `compare_*.png`（gitignored）。原型 `login_register` 假注册模式由统一邮箱验证码登录替代，不单独计为新增 P0 页面或截图缺口。
- 状态与交互：默认、客户端邮箱/协议校验错误、验证码已发送（成功提示+60s 重发锁+聚焦验证码）、429 限流锁、SMTP 失败提示与重试锁、账号停用专用提示与「使用其他邮箱」恢复、协议勾选前置、站点公告（会话内可关闭且不写用户配置）均已实现并通过真实浏览器验证；发送/登录异步重叠由 ref 同步准入与 AbortController 卸载取消防护；错误通过 `role="alert"` 文本传达，不依赖颜色。
- E2E：`tests/e2e/auth.spec.ts`（`npm run test:e2e`，本地需已构建并配置本地 PostgreSQL/Redis 测试库）覆盖新认证三页与登录后闭环：密码模式校验、开放注册与退出反馈、已注册邮箱验证码登录与未知邮箱引导注册、停用面板恢复、忘记密码两步重置与不自动登录、SMTP 失败重发锁、公告会话关闭；已在本地通过 SSH 隧道连接生产同构 PostgreSQL 19 + pgvector 1.0.0 + Redis 测试库实跑通过 7/7，并完成全流程 E2E 1/1 回归；部署后由线上冒烟补充。

### 6.3 首页/新对话 UI-01 验收记录（2026-12-22）
- 页面/路由：根路由 `/`（`src/app/(app)/page.tsx` + `home_client.tsx`），原受保护可选 catch-all 调整为 `[...slug]` 仅为其他占位页保留；首页保留原型 `.home-wrap > .home-logo-tile + .home-title + .home-sub + .chat-input-card` 结构，知识库/模型/附件浮层复用 `.context-menu`/`.chat-pop` 原型 token，欢迎区文案与图标与原型一致。
- 基准与截图：基准 `output/ui_acceptance/baseline/home/{desktop_1440x900,mobile_390x844}/`，正式版存 `output/ui_acceptance/current/home/`；覆盖 default、kb_popover、no_model（桌面/移动）与 empty（桌面/移动），并补采 model_popover、error、empty_kb_popover 与 dark_reference 证据图。Pillow/numpy RGB 最大通道差 >8 计差异：桌面 default 0.134%、kb_popover 0.517%、no_model 0.407%、empty 0.222%（阈值 ≤1.0%）；移动 default 0.086%、kb_popover 0.687%、no_model 0.086%、empty 0.086%（阈值 ≤1.5%）；1440/390 均 `overflowX=false`；`.home-logo-tile/.home-title/.home-sub/.chat-input-card/textarea/.chat-toolbar/工具按钮/.chat-send` 的 x/y/w/h 与原型 computed 最大误差 0px（阈值 ≤2px），见 `diff_report.json`、`geometry_report.json` 与 `*_compare.png`（gitignored）。全页 diff 包含侧栏版本号 `v3.6` vs `v0.1.0` 的既有 T18 已知差异，仍在阈值内。forced dark 基准在原型中存在已知混用表面 token，正式版按深色变量审查（`home_dark_reference__dark__desktop_1440x900.png`），不参与像素阈值。
- 状态与交互：真实登录用户（无真实账号数据时为零用户）加载真实知识库列表与模型绑定；知识库浮层显示「全部知识库」+真实知识库并可选，选中标签即时更新；未绑定/禁用 chat 模型显示「未配置模型」，浮层显示「智能问答」与 `/ai-services` 入口；无知识库时浮层仅「全部知识库」；附件按后端与 PRD 契约打开已索引文本资料选择器（加载/空/错误重试、多选 chip、5 个上限、移除），不读取本地文件伪造附件；输入区遵循 `send_mode`（enter/ctrl_enter）与 IME 组合保护；发送真实 `POST /api/v1/chat/sessions`，失败保留草稿并显示错误 Toast，成功跳转 `/chat/{id}?ask=...&attachments=...`（T21 消费）；首页无独立生成/无命中视图（与 T17 manifest stateCoverage 一致），不伪造这两类状态。关闭浮层支持点击外部与 Escape（焦点回到触发按钮），移动端隐藏文字时四个按钮均有持久 `aria-label`，键盘焦点采用 `:focus-visible`。
- 浏览器证据：`output/t20_home_report.json` 记录知识库选项顺序与选择、模型浮层文本、Escape/焦点、附件选择 chip、点击外部关闭、错误态 Toast 与草稿保留、真实会话 handoff 及 GET 会话 `kb_ids` 核验；默认/移动采集无控制台错误，错误态仅含预期人为中断的 `net::ERR_FAILED`。临时采集脚本 `tmp/t20_capture_home.ts` 不提交；证据日志 `output/t20_*.log` 均 gitignored。


### 6.7 导入向导 UI-05 验收记录（2026-12-23）
- 页面/路由：`/knowledge-bases/[id]/import?source=local|url|custom`（`src/app/(app)/knowledge-bases/[id]/import/{page.tsx,knowledge_base_import_client.tsx}`），从知识库详情头部「新建/导入」菜单进入；覆盖来源选择、参数（处理方式/分块大小/重叠等）、预览、确认上传、上传中/校验错误/重复弹窗/成功返回，支持 1440×900 与 390×844 响应式，高保真基准 `docs/prototype/ragbase_personal.html`。
- 基准与截图：基准 `output/ui_acceptance/baseline/knowledge_base_import/{desktop_1440x900,mobile_390x844}/`，正式版 `output/ui_acceptance/current/knowledge_base_import/`；7 状态（core_kb_import、uploading、validation_error、params、preview、confirm、duplicate_dialog）×2 视口共 14 张，正式图与 `_diff.png`/`capture_report.json`/`diff_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异像素，`diff_report.json OK True`：桌面 0.3972%/0.4964%/0.4095%/0.7437%/0.5745%/0.3923%/0.6218%（阈值 ≤1.0%）；移动 0.8376%/1.2158%/0.8859%/0.7832%/0.8956%/0.713%/1.2435%（阈值 ≤1.5%）；无横向溢出。上传中状态通过真实 File 读取挂起 fixture 并在进度 42% 暂停计时器稳定截图，非伪造服务端进度；移动 duplicate 通过 banner/row 颜色 `#222`、默认按钮边框 `#d7dfeb`、主按钮阴影与字距校准达标。
- 真实链路与交互：本地文件选择真实校验（≤5 个、≤20MB、图片 ≤10MB 仅存储、空文件错误）与读取进度；步骤 0 的「下一步」触发真实资料列表页 `GET ?page=1&page_size=100` 与同名/哈希匹配，重复时弹窗支持跳过/覆盖/仍要导入，继续后按策略调用真实 `POST /documents/upload`（`overwrite`/`keep`/`reject`），全部跳过仅提示不提交；URL 调用真实 `POST /documents/import-url`；自定义文本调用新增真实 `POST /documents/custom-text`，事务内做 KB 归属/幂等/配额/判重并插入 documents/import_jobs 后入队，Worker 消费 `raw_text` 解析清洗分块，重试保留原文。上传阶段逐项显示创建中/完成/错误真实状态，错误行显示服务端真实错误原因，全部完成才 Toast 并返回详情页；不做 mock 成功、假登录或静态占位。重复弹窗打开时背景上传表格隐藏、下一步禁用，关闭恢复正常。
- 浏览器证据：`PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npx tsx tmp/t24_functional.ts`（`output/t24_functional.log`、`output/t24_functional_server.log`，gitignored）基于真实 `next start -p 3109` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15`，在虚拟空 KB 上验证真实本地上传文件内容与 `documents/import_jobs` 落库、重复弹窗覆盖成功后同文档新增 job、自定义文本 `raw_text` 落库与 job queued、URL 真实入队（`source_ref=https://example.com/`）、空自定义文本按钮禁用；`errors=[]`，结束时清理合成数据。临时采集/对比/功能脚本 `tmp/t24_{capture_import.ts,diff.py,functional.ts,fixtures}` 不提交。


### 6.8 全局资料列表 UI-06 验收记录（2026-12-23，页面已于 2026-12-27 删除）

> 本节与 6.9 为当时验收留档；`/knowledge-items` 三页整簇删除后，文中路径与脚本入口均不再存在（ADR-0054）。
- 页面/路由：`/knowledge-items`（`src/app/(app)/knowledge-items/{page.tsx,knowledge_items_client.tsx}`、`src/lib/ui/knowledge_items.ts`），高保真基准 `docs/prototype/ragbase_personal.html` v9 `viewItems()`。
- 基准与截图：基准 `output/ui_acceptance/baseline/knowledge_items/{desktop_1440x900,mobile_390x844}/`（core_items、items_empty、items_filter_no_result）；正式版 `output/ui_acceptance/current/knowledge_items/` 同名图、`_diff.png`、`capture_report.json`、`diff_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，6/6 达标（`ok=true`）：桌面 core_items 0.4119%、items_empty 0.385%、items_filter_no_result 0.3566%（阈值 ≤1.0%）；移动 0.4469%、0.4466%、0.3345%（阈值 ≤1.5%）；1440/390 无横向溢出。关键校准：桌面面板外边距 8px（对齐基准 x268/y8）、移动 KPI 2×2 网格、resulthead 换行 gap 4px 10px、清除筛选按钮透明无边框并保持 resulthead 行高；基准无结果搜索词为「不存在的资料」。
- 状态与交互：KPI 使用后端 `summary`（当前用户全部有效知识库资料，不受筛选影响）；跨库筛选含搜索（资料名/知识库名，280ms 防抖）、知识库、格式、索引状态（全部/已索引/失败/无需索引/未索引）、更新时间（24h/7d/30d 滚动窗口），筛选变更回第 1 页并显示「已应用筛选」与清除筛选；真实分页每页 20 条，`totalPages≤1` 隐藏分页控件；列表/卡片切换；行菜单支持查看详情、重命名（PATCH 校验 1–200 字）、标签（PATCH 1–20 个每项≤50 字符）、批量选择、删除确认；失败资料「重试索引」调用真实 reindex API 并携带幂等键；批量模式行复选框、全选当前页、批量删除与取消选择，操作后刷新服务端结果与 summary；无知识库时导入下拉禁用并 Toast 提示，0 资料与筛选无结果按原型区分文案。
- 浏览器证据：`tmp/t25_capture_items.ts` 真实登录+真实 API/DB 种子（3 知识库 5 资料、固定时钟 2026-12-22T12:00:00+08:00）采集 6 张；`tmp/t25_diff.py` 生成 `diff_report.json`。`tmp/t25_functional.ts`（`output/t25_functional.log`，`errors=[]`）在真实 `next start -p 3111` + 真实 SMTP sink 登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证 KPI/隔离、分页、视图切换、全部筛选请求与结果（含知识库名搜索、updated_after、status none/failed/pending）、清除筛选、重命名/标签/单删/批删落库、失败重试生成 queued reindex job、跨用户混合批删 404 不泄露不改数据、无知识库禁用导入与空态；结束后清理合成数据。临时脚本不提交。

### 6.9 资料详情与重建 UI-07/UI-07A 验收记录（2026-12-23，页面已于 2026-12-27 删除）

> 同 6.8 注记：页面与 `ui_knowledge_item_detail.test.ts` 已删除，本节仅作历史证据。
- 页面/路由：`/knowledge-items/{id}`（`src/app/(app)/knowledge-items/[id]/{page,knowledge_item_detail_client}.tsx`、`src/lib/ui/knowledge_item_detail.ts`）、`/knowledge-items/{id}/reindex`（`.../reindex/{page,knowledge_item_reindex_client}.tsx`），高保真基准 `docs/prototype/ragbase_personal.html` 资料详情 v9 与重建索引 v16 最终覆盖。
- 基准与截图：基准 `output/ui_acceptance/baseline/knowledge_item_detail/{desktop_1440x900,mobile_390x844}/`（core_item_detail、item_detail_search_no_result、item_detail_processing、item_detail_failed）与 `.../knowledge_item_reindex/{desktop_1440x900,mobile_390x844}/`（core_item_reindex、item_reindex_preview、item_reindex_confirm）；正式版 `output/ui_acceptance/current/...` 同名图、`__diff.png`、`capture_report.json`、`diff_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，14/14 达标：详情桌面 0.4458%/0.488%/0.4681%/0.4681%（≤1.0%），移动 0.6802%/1.115%/1.1058%/1.1058%（≤1.5%）；重建桌面 0.479%/0.9157%/0.4479%（≤1.0%），移动 1.1144%/0.8558%/0.9309%（≤1.5%），`ok=true`；1440/390 无横向溢出。关键校准：重建步骤条连接线用 `ri-step::before`、完成态浅底 `#eef1f5` + 蓝边/蓝✓、主按钮 `#2b5fd9`；预览双列不折叠、左列无分隔线、文件条蓝边浅底、正文 12px/行高 1.7、移动卡片 padding 12px 14px 与标题行高 1.7/margin 5px；确认清单 `steps-list` 12.5px/li margin 4px/top 1px。
- 状态与交互：详情页真实读取资料详情与分页分块，支持搜索/无结果清空、元数据、导出分块、下载原文、错误 banner；分块点击在 `indexed` 时打开编辑模态框（启用、标签、文本），PATCH 后显示 stale/重建中并 2000ms 轮询恢复 indexed；`processing`/`failed` 点击仅 Toast 只读提示；404/空态安全；「插入」仅提示暂未开放，「调整训练参数」进入重建页。重建页三步：参数（默认 1000/64 与后端默认一致，自定义 200–4000 与重叠 0–200 校验；问答对提取/分块条件/索引增强保留视觉并标记暂未开放，仅提交分块参数）、数据预览（`raw_text` 复刻分块展示前 3 块/220 字截断；无原文回退分块并提示实际重建重新解析）、确认处理（当前/新分块数），真实 POST 带 `Idempotency-Key`、防重复提交，`?job=` 真实轮询进度并在完成后刷新。
- 浏览器证据：`tmp/t26_capture.ts` 真实登录+真实 API/DB 种子（固定时钟 2026-12-22T12:00:00+08:00）采集 14 张，`tmp/t26_diff.py` 生成 `diff_report.json`；`tmp/t26_functional.ts`（`output/t26_functional.log`，`errors=[]`）在真实 `next start -p 3111` + 真实 `import:worker` + 真实 SMTP sink 登录 + embedded-postgres 19 native 兼容库 + Redis `/15` + 本地真实 HTTP Embedding 服务验证详情读取/搜索/清空/编辑 stale→worker indexed/新文本刷新、processing/failed 只读与 404、参数校验/预览/确认/真实 reindex 成功替换/`?job=` 轮询、幂等键重放同 job、跨用户资料与分块 404；测试后清理合成数据并保留当前会话。临时脚本不提交。

### 6.10 模型服务 UI-08 验收记录（2026-12-23）
- 页面/路由：`/ai-services`（`src/app/(app)/ai-services/{page.tsx,ai_services_client.tsx}`、`src/lib/ui/ai_services.ts`、`src/components/model/provider_brand_icon.tsx`），高保真基准 `docs/prototype/ragbase_personal.html` 最终 v26 模型服务页（Cherry Studio 式主从结构），并遵循已确认的“最多展示 5 个供应商 + 更多卡片”决策。
- 基准与截图：基准 `output/ui_acceptance/baseline/ai_services/{desktop_1440x900,mobile_390x844}/`（core_ai_services、ai_services_models_default、ai_services_models_all、ai_services_unconfigured）；正式版 `output/ui_acceptance/current/ai_services/` 同名图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t27_capture_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，8/8 达标：桌面 core 0.8126%、models_default 0.8066%、models_all 0.6787%、unconfigured 0.6319%（阈值 ≤1.0%）；移动 core 0.1033%、models_default 1.4710%、models_all 1.4276%、unconfigured 1.4820%（阈值 ≤1.5%）；1440/390 无横向溢出。关键几何（`.fg-ai-page`、`.fg-cs-workspace`、`.fg-cs-nav`、`.fg-cs-body`、`.fg-ai-panelhead`、`.fg-ai-tablewrap`）在 6 组状态与活原型比对最大误差 0px（`geometry_report.json ok=true`；桌面 `.fg-ai-page = {x:269,y:9,w:1162,h:876}`，移动 `{x:76,y:12,w:302,h:836}`）。关键校准：`.page-shell.fg-ai-page-shell > .page-shell__panel > .page.fg-st-page.fg-cs-page` 页面壳；未配置 V7 桌面左右分栏与移动 2 列网格（172px 截断高度）；v26 品牌 SVG innerHTML 与渐变 ID 去重；筛选 select 隐藏原生箭头、绑定 add link top 1px；5 供应商时「更多」固定第 4 行第 1 列并保留原型网格高度；密钥说明按真实服务端 AES-256-GCM 表述，fallback_chat 说明压缩为 2 行；未修改基线。
- 状态与交互：真实读取并写入模型服务/模型/绑定 API；左侧服务商列表（未搜索/未展开仅前 5 + 更多，展开 10 个、搜索定位）、右侧服务详情与模型列表、默认模型/全部模型页签；服务/模型添加与编辑、删除、默认绑定（chat/embedding/fallback_chat）、真实连接测试（测试中单请求门闩、成功/失败与持久化状态、失败不泄露密钥或上游响应体）、密钥仅显示尾号不假设 `sk-` 前缀；绑定中的服务/模型停用或删除被真实 API 409 `MODEL_IN_USE` 阻止时关闭确认弹窗并显示内联错误与 Toast；空态/未配置/测试中/失败状态完整，移动端支持列表→详情→返回与 tab 切换。无 mock 登录、假成功或静态占位。
- 浏览器证据：`tmp/t27_capture.ts` 真实登录 + 真实 API/DB 造数（固定时钟 2026-12-22T12:00:00+08:00）采集 8 张；`tmp/t27_diff.py` 生成 `diff_report.json`；`tmp/t27_geometry.mjs` 生成几何报告。`tmp/t27_functional.ts`（`output/t27_functional.log`、`output/t27_functional_report.json`，13/13 PASS，`errors=[]`）在真实 `next start -p 3112` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` + 本地真实 HTTP OpenAI 兼容上游上验证上述全链路，包括 Key 轮换后上游鉴权、连接失败脱敏与 `last_test_status=failed`、绑定保护 409 与清空绑定后停用/启用、移动端操作和清空回未配置；结束后清理功能测试账号。视觉 fixture 的 `last_test_status=ok` 仅用于静态截图，真实测试状态由功能脚本单独验证。临时脚本不提交。

### 6.11 用量统计 UI-08A 验收记录（2026-12-23）
- 页面/路由：`/usage`（`src/app/(app)/usage/{page.tsx,usage_client.tsx}`、`src/lib/ui/usage_page.ts`），高保真基准 `docs/prototype/ragbase_personal.html` 最终版用量统计页；侧边栏沿用「模型服务」激活态（`src/lib/ui/routes.ts`），页内导航与模型服务页互通。
- 基准与截图：基准 `output/ui_acceptance/baseline/usage/{desktop_1440x900,mobile_390x844}/`（core_usage、usage_empty）；正式版 `output/ui_acceptance/current/usage/` 同名图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t28_capture_report.json` 均 gitignored。RGB 任一通道绝对差 >8 计差异，4/4 达标：桌面 core_usage 0.4273%、usage_empty 0.5931%（≤1.0%）；移动 core_usage 0.8819%、usage_empty 1.3419%（≤1.5%）；1440/390 无横向溢出。关键校准：复用 `.page-shell.fg-ai-page-shell` 页面壳与 `.fg-cs-usagepage` 结构；四张统计卡片/明细表沿用原型布局；空态引导卡片 padding、间距与说明文案按原型高度对齐；共享统计口径说明与清除按钮行高固定为 `1` 并将说明上边距校准为 11px（空态在引导卡片后恢复 12px）对齐基准像素；新增紧凑统计窗口选择器（桌面右上、移动右上绝对定位不推高页头）满足窗口切换。
- 状态与交互：默认请求真实 `/api/v1/usage/summary?window=30d`；四卡展示调用次数、总 Token、输入 Token、输出 Token；模型明细来自响应 `breakdown`，按最近调用倒序显示场景（对话/向量化/连接测试）、模型、调用次数、输入/输出 Tokens、最近调用（本地时区 `YYYY-MM-DD HH:mm`）；统计窗口支持 24h/7d/30d 真实切换，AbortController + 请求序号防止旧响应覆盖；加载态骨架 `aria-busy=true`，错误态显示真实 API 错误与重新加载按钮并与空态区分；空态显示「还没有调用记录」、三张引导卡片与「发起对话」跳首页；清除用量记录按钮明确 Toast 暂未开放且不删数据。数据只来自当前登录用户的摘要，不展示他人数据。
- 浏览器证据：`tmp/t28_capture.ts` 真实登录 + 真实 API/DB 种子（固定时钟 2026-12-22T12:00:00+08:00）采集 4 张；`tmp/t28_diff.py` 生成 `diff_report.json`；`tmp/t28_geometry.mjs` 与活原型比对关键框，`geometry_report.json ok=true`、`max_abs_error=1`。`tmp/t28_functional.ts`（`output/t28_functional.log`、`output/t28_functional_report.json`，15/15 PASS，`ok=true`）在真实 `next start -p 3112` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证真实 30d 聚合与跨用户隔离、延迟响应下的加载态、7d/24h 窗口切换、清除按钮提示且不删数据、故障注入 503 的错误态与重试恢复、导航、空态与发起对话、移动端无溢出且表格内部滚动与窗口切换；结束后清理合成账号。临时脚本不提交。

### 6.12 通用设置 UI-09 + 关于 UI-12 验收记录（2026-12-23）
- 页面/路由：`/settings/general`（`src/app/(app)/settings/general/{page.tsx,settings_general_client.tsx}`）与 `/about`（`src/app/(app)/about/page.tsx`）；辅助纯函数 `src/lib/ui/settings_general.ts`；高保真基准 `docs/prototype/ragbase_personal.html` 最终版设置/关于页。
- 基准与截图：基准取 `output/ui_acceptance/baseline/settings_general/{desktop_1440x900,mobile_390x844}/`（core_settings_general、settings_general_appearance、settings_general_empty、settings_general_error_toast）与 `output/ui_acceptance/baseline/about/{desktop_1440x900,mobile_390x844}/`（core_about、about_empty）；正式版存 `output/ui_acceptance/current/settings_general/` 与 `output/ui_acceptance/current/about/` 同名图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t29_capture_report.json`（均 gitignored）。RGB 任一通道绝对差 >8 计差异，12/12 达标：设置桌面 `core_settings_general` 0.2512%、`settings_general_appearance` 0.2512%、`settings_general_empty` 0.3386%、`settings_general_error_toast` 0.4479%（≤1.0%）；设置移动 0.4788%/0.4788%/0.4788%/1.1769%（≤1.5%）；关于桌面 `core_about` 0.5259%、`about_empty` 0.6133%（≤1.0%）；关于移动 1.3541%/1.3541%（≤1.5%）；1440/390 无横向溢出。关键几何与活原型比对最大误差 0px（两份 `geometry_report.json ok=true`，阈值 ≤2px）。关键校准：设置页作用域化复刻 `.s18-*` 结构并补齐原型 v25 移动导航覆盖（≤820px nav padding 6/gap 6/radius 14/#eef2f7、navitem 高 40/pad 14/font 13、选中 weight 650 双阴影；≤600px 短标签；≤360px 紧凑尺寸）；关于页 `.rag-about-page` width:100% 防 flex 收缩、正文色 `#1d2129`、h2/sub 行高 1.45、row 仅在 `b` 上保留 line-height 1.6、按钮 13.5px 字号/550 字重/8px 圆角/阴影与原型一致；文案按真实能力校准并保持每行换行与 46.59px/68.19px 等行高（关于页整体高桌面 491.59px、移动 664.34px 与原型一致）。
- 状态与交互：设置页服务端读取真实登录用户、`getGeneralSettings`、`listMemories` 与 `getTrashOverview`；左侧导航「通用」active，长期记忆/数据与回收站显示真实数量 badge（为 0 不显示），链接指向 `/settings/memory`、`/settings/data`；发送方式分段按钮与「减少动态效果」开关维护真实草稿，底部保存栏显示「设置已保存 / 已更改 N 项 / 正在保存…」；保存调用真实 `PATCH /api/v1/settings/general`，`savingRef` 同步门闩 + disabled 防重复提交，成功 Toast「设置已保存并生效」并 `router.refresh()`，失败保留草稿与已保存状态、展示 `role="alert"` 错误详情与错误 Toast、不伪报成功。顶部主题按钮在草稿中即时切换 `documentElement.dataset.theme` 预览，还原/离开页面恢复已保存主题，保存后在 `/about` 等其他受保护页保持生效；无变化保存也提交当前草稿，确保真实网络/503 失败被如实暴露。关于页版本来自运行时 `APP_VERSION`，标题取自站点配置 `site_name`；`icp_number` 非空才追加备案信息，`privacy_policy_url`/`terms_url` 仅安全 HTTPS 才显示为协议与政策链接（新窗口 + `noopener noreferrer`），未配置不显示空行；「返回对话」真实进入 `/`。原型关于页固定展示 `v5.0.1` 与单文件浏览器存储/可选重排/OCR 联网引擎文案，正式版按真实服务端能力改写为 `v0.1.0`、PostgreSQL 数据库 + 对象存储 API、暂不含重排模型、OCR 当前未启用，不改基线（见 ADR-0043 与 PRD 原型差异记录）。
- 浏览器证据：`tmp/t29_capture.ts` 真实登录 + 真实 API/DB 造数（固定时钟 2026-12-22T12:00:00+08:00，合成 configured/empty 两账号并清理）采集 12 张；`tmp/t29_diff.py` 生成 `diff_report.json`；原型关键框对比生成 `geometry_report.json`。`tmp/t29_functional.ts`（`output/t29_functional.log`、`output/t29_functional_report.json`，26/26 PASS，`ok=true`）在真实 `next start -p 3113` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证设置默认值/脏计数/还原、真实 PATCH 保存与刷新回显、主题预览/还原/保存及跨页生效、未保存草稿不泄漏、PATCH 一次 503 失败不伪报成功且重试恢复、关于页版本与空配置行、备案号/HTTPS 隐私链接渲染及不安全链接过滤、返回对话、390 移动端无溢出与空账号无虚假 badge；结束后清理合成账号并恢复站点配置。临时脚本不提交。

### 6.13 长期记忆 UI-10 验收记录（2026-12-23）
- 页面/路由：`/settings/memory`（`src/app/(app)/settings/memory/{page.tsx,settings_memory_client.tsx}`）；辅助纯函数 `src/lib/ui/memories.ts`；高保真基准 `docs/prototype/ragbase_personal.html` 最终版长期记忆页（v18/v30）；别名 `/memories` 由既有 catch-all 规范跳转。
- 基准与截图：基线取 `output/ui_acceptance/baseline/settings_memory/{desktop_1440x900,mobile_390x844}/`（`core_settings_memory__light__*`、`settings_memory_empty__light__*`）；关闭态基线未收录，按同数据集 `visual_baseline_dataset_b.json`、固定时钟 `2026-12-22T12:00:00+08:00` 采集活原型补充对照图 `tmp/t30_proto_off_*`，不修改基线。正式版存 `output/ui_acceptance/current/settings_memory/{desktop_1440x900,mobile_390x844}/` 6 张正式图、`__diff.png`、`diff_report.json`、`geometry_report.json`、`output/t30_capture_report.json`（均 gitignored）。RGB 任一通道绝对差 >8 计差异，6/6 达标：桌面 `core_settings_memory` 0.2326%、`settings_memory_empty` 0.2566%、`settings_memory_off` 0.2326%（≤1.0%）；移动三项均 0.2786%（≤1.5%）；1440/390 无横向溢出。关键框（页面/壳层/顶栏/导航/标题区/摘要/卡片/总开关/输入框/推荐标签/列表行/元信息/操作按钮/空态与图标）与活原型 computed 框对比 `max_abs_error=0.02px`（阈值 ≤2px，`geometry_report.json ok=true`）；关键校准为总开关 38×22、18px 滑块位移 16px、移动设置页导航 v25 规则、卡片移动 padding 13px 14px 15px 与独立 14/16 卡片规则优先级、按钮 550 字重与 1 行高。固定时钟下真实两行显示「已启用·2 天前」「已停用·昨天」，与基准一致。
- 状态与交互：服务端读取真实登录用户、`getMemorySettings`、`listMemories`（`updated_at DESC, id DESC`）与 `getTrashOverview`；初始摘要开启「已启用 1 / 共 2 条」，关闭「已暂停 · 共 2 条」，总开关卡文案随状态切换；左侧长期记忆/数据与回收站显示真实 badge（为 0 不显示）。总开关调用真实 `PATCH /api/v1/memory-settings`，成功 Toast「已开启在对话中参考记忆」/「已在对话中暂停参考记忆」并刷新持久化；新增推荐标签填入、1–500 Unicode 码点校验（空内容「请输入要记住的内容」、超长「单条长期记忆不能超过 500 个字符」），校验失败内联 `role=alert` + Toast 且不发请求，保存调用真实 `POST /api/v1/memories` 并置顶；行内启停/编辑调用真实 `PATCH /api/v1/memories/{id}`，列表按服务端顺序重排，编辑支持取消/空内容「内容不能为空」/成功 Toast「记忆已更新」；删除与清空全部使用共享 `ConfirmDialog` 二次确认，真实调用 `DELETE /api/v1/memories/{id}` 软删除移入回收站，确认文案如实说明可在「数据与回收站」恢复，删除后本地同步回收站 badge +1 与 Toast「记忆已移入回收站」；清空全部逐条 DELETE 并汇总成功/失败数量，部分失败保持弹窗与剩余列表并展示错误，重试仅处理剩余项，全部成功后显示空态「还没有长期记忆」、摘要「已启用 0 / 共 0 条」、隐藏清空按钮。所有写操作采用同步 ref 门闩 + pending 禁用；任何失败保留草稿/编辑态/弹窗与已保存数据、不更新成功状态或列表、不伪报成功。原型单条 1000 字与「不进入回收站，无法恢复」不实描述已按真实能力校准（见 ADR-0044 与 PRD 原型差异记录）；本页按基准无顶部主题按钮。
- 浏览器证据：`tmp/t30_capture.ts` 真实登录 + 真实 API/DB 造数（固定时钟、合成 configured/empty 两账号并清理，回收站含 1 条已删除记忆）采集 6 张；`tmp/t30_diff.py` 生成 `diff_report.json`；`tmp/t30_proto_geo.ts` + `tmp/t30_geometry.py` 生成 `geometry_report.json`。`tmp/t30_functional.ts`（`output/t30_functional.log`、`output/t30_functional_report.json`，18/18 PASS，`ok=true`）在真实 `next start -p 3115` + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证真实初始值、页面回显/别名/推荐标签、校验拦截不发请求、新增/单条启停/编辑/总开关/删除/清空全部的成功、503 失败、重试与刷新持久化、部分清空失败如实计数、空账号空态、390 移动端无溢出；结束时清理合成账号并恢复 admin 邮箱。临时脚本不提交。


### 6.14 数据与回收站 UI-11 验收记录（2026-12-23）
- 页面/路由：`/settings/data`（`src/app/(app)/settings/data/{page.tsx,settings_data_client.tsx}`）；聚合 `src/lib/data/overview.ts`、纯函数 `src/lib/ui/data_backup.ts`；高保真基准 `docs/prototype/ragbase_personal.html` v18/v24/v29/v31 最终数据页与加密密码弹窗。
- 基准与截图：基线 `output/ui_acceptance/baseline/settings_data/{desktop_1440x900,mobile_390x844}/` 的 `core_settings_data`、`settings_data_empty`、`settings_data_empty_trash`、`settings_data_encrypted_export_dialog`；正式版存 `output/ui_acceptance/current/settings_data/` 同名图、`__diff.png`、`diff_report.json`、`output/t31_capture_report.json`（均 gitignored）。RGB 任一通道绝对差 >8 计差异，8/8 达标：桌面 0.871%/0.714%/0.7579%/0.1974%（≤1.0%）；移动 1.2492%/1.2963%/1.2492%/0.4278%（≤1.5%）；1440/390 无横向溢出、无 console/pageerror。关键校准：复用设置壳层与 `.rag-data-*` 作用域样式，复刻统计/存储/备份/回收站/危险卡/模态框及 980/820/600/360 响应式；存储盒边框 `rgba(24,33,50,.13)`、主按钮同色边框 + 阴影、次按钮 `#d8e0ec`、12px 按钮行高、移动端说明最小高度 70.5px 与显式三行换行对齐基线几何；文案按真实服务端存储/配额/加密事实改写并保持换行与关键位置。`settings_data_reset_confirm` 基线为原型「重置本地数据」弹窗，后端无重置 API，正式版不伪造该能力而改为真实注销账号两步确认，故不使用重置弹窗基线宣称像素通过，差异已登记 PRD/ADR-0045，未修改基线。
- 状态与交互：服务端读取真实统计（活跃知识库/资料/启用分块/未删除记忆/回收站计数与字节/真实导出文件与配额/最近成功导出/活跃 Job）；标准与加密导出调用 `POST /api/v1/backups`（幂等键、密码确认与 8–256 位校验），轮询 `GET /api/v1/backups/{id}` 展示真实 queued/running/succeeded/failed，成功后用真实 `download_url` 下载；标准/加密导入选文件→（加密密码）→覆盖确认（说明整体替换、清空回收站、失败回滚、成功待重建索引）→multipart `file`/`overwrite=true` 提交，错密码/损坏文件映射可读中文并留在弹窗，成功后提示真实排队重建索引并刷新回收站；回收站四类资源支持恢复、彻底删除/批量（逐项真实 purge 汇总失败）与清空，破坏操作二次确认并说明影响；注销两步确认（不可恢复/会话失效/数据备份永久删除/邮箱释放）→真实 `delete_account` 验证码→`POST /api/v1/account/delete`→跳登录。写操作同步 ref 门闩 + pending 禁用，失败保留状态并展示真实错误。
- 浏览器证据：`tmp/t31_capture.ts`（真实登录 + 真实 API/DB 造数、固定时钟 2026-12-22T12:00:00+08:00）采集 8 张；`tmp/t31_diff.py` 生成 `diff_report.json`。`tmp/t31_functional.ts`（`output/t31_functional_report.json`，`ok=true`）在真实 `next start -p 3117` + 真实 backup worker + 真实 SMTP sink 邮箱验证码登录 + embedded-postgres 19 native 兼容库 + Redis `/15` 验证导出/加密导出与下载、覆盖导入成功与重建索引提示、回收站清空、错密码与损坏文件可读且数据不变、回收站恢复/彻底删除/清空、注销两步+验证码+旧会话 401+用户匿名化/邮箱释放；临时脚本不提交。

### 6.15 站点管理与协议/备案公开页 UI-15/16/17 验收记录（2026-12-23）
- 页面/路由：管理页 `/admin/site-config`（`src/app/(app)/admin/site-config/{page.tsx,site_config_client.tsx}`、纯函数 `src/lib/ui/site_config.ts`）；公开协议页 `/privacy`、`/terms`（`src/components/ui/public_policy_page.tsx` 共享布局）；公开页脚 `src/components/ui/public_footer.tsx` 接入 `/login`、`/privacy`、`/terms`；`/about` 始终提供默认站内或安全配置协议入口；公开配置读取与 Favicon 元数据在 `src/lib/site_config/public_page.ts`。
- 基准口径：原型没有 UI-15 站点配置页与 UI-16 独立隐私/用户协议页，UI-17 页脚备案/协议入口也非原型内容，无对应像素基准。按 UI-17/ADR 要求，以现有设置页壳层、卡片和公开页 token 自检，并明确正式协议文本仍待运营方确认。可访问公开页与 `/admin/site-config` 在 1440×900 与 390×844 自采正式截图存 `output/ui_acceptance/current/{admin_site_config,privacy,terms,login}/`，包括管理页顶部/底部滚动位置、协议页核心/整页与登录页含页脚：全部 `scrollWidth === innerWidth`（1440/390）、无横向溢出、无 console/pageerror。
- 合规内容差异：`/login` 新增公开页脚（ICP 与协议入口）属于 UI-17 要求，会改变既有 T19 登录基准图；`/about` 新增/调整默认协议入口属于 UI-17 要求，会改变既有 T29 关于页基准图。T32 未对这两页运行旧基准像素 diff，也不宣称像素阈值通过；旧基准与历史 T19/T29 记录保留，后续统一重拍基线时需登记该合规差异。
- 布局与交互自检：管理页复用设置页两级导航/卡片/表单 token，桌面双列设置项、移动单列且底部操作栏与账号安全卡可达；Logo 预览、上传、校验错误与公告纯文本展示层级清晰；公开协议页采用居中阅读容器、清晰标题/更新日期/待确认提示、移动单列排版；页脚在登录页与协议页底部保持轻量且仅展示真实非空配置，ICP 外链 `https://beian.miit.gov.cn/` 使用 `target="_blank" rel="noopener noreferrer"`，站内协议使用同窗口导航，安全外链协议使用新窗口并带 `noopener noreferrer`。
- 真实链路与安全核对：真实浏览器以管理员保存配置/上传 SVG Logo 后刷新持久化、危险 URL 被客户端拦截且零请求、服务端 503 保留草稿并可重试、非法 Logo 返回可读错误、外部 HTTPS 协议链接安全属性、登录页站点名/Logo/公告联动、公开协议页与关于页备案/链接、普通用户菜单隐藏/直接访问显示「无权限访问」/PATCH API 403 全部通过；管理页无 console/pageerror（见 `docs/testing_standards.md` 6.15 与 `output/t32_functional_capture_report.json`）。正式隐私政策/用户协议文本与 ICP 主体/备案号未提供前，公开页仅展示当前真实能力边界说明并显著标注「正式文本尚待运营方确认，将在上线前发布，不构成最终法律文本」，不伪造备案号或法律文本。
- 证据：`output/ui_acceptance/current/{admin_site_config,privacy,terms,login}/{desktop_1440x900,mobile_390x844}/` 正式截图与 `output/t32_functional_capture_report.json`（均 gitignored）。

### 6.16 响应式、全局状态与视觉总收口 UI-15/16/17 与 404（2026-12-23）
- 总收口清单：按 T18–T32 已验收页面与组件汇总，覆盖主路由 `/`、`/knowledge-bases`、知识库详情、导入向导、知识库条目列表/详情/重建、`/ai-services`、`/usage`、`/settings/{general,memory,data}`、`/about`、`/login`、`/privacy`、`/terms`、`/admin/site-config` 以及壳层/共享组件；原 1440/390 页面 diff 记录保留，T33 追加 1280×800、760×900、360×780 与全部主路由 1440/390 的响应式几何巡检，汇总见 `output/t33_ui_closure_report.json`。逐页 diff 最大值：home 0.687%、shell 0.743%、chat 1.286%、KB 列表 1.3191%、KB 详情 1.3525%、导入 1.2435%、条目列表 0.4469%、条目详情 1.115%、重建 1.1144%、模型服务 1.482%、用量 1.3419%、通用设置 1.1769%、记忆 0.2786%、数据 1.2963%，全部在桌面 ≤1.0%、移动 ≤1.5% 阈值内；UI-15/16 无原型基准按现有设置页/公开页 token 自检与 5 视口几何验收。登录/关于因 UI-17 合规新增导致原始 diff 超出移动阈值，已按批准区域（登录公开页脚、关于协议行及按钮下移）掩码复核：桌面登录 0.2899%/0.3554%、关于 0.5149%/0.6023%，移动登录 1.0673%/1.3261%、关于 1.3541%/1.3541%，均达标（`output/t33_compliance_diff_report.json`，`ok=true`）；旧原型基准未篡改。
- 响应式与极值审计：`tmp/t33_responsive_audit.ts` 在真实 `next start -p 3119`、真实 SMTP sink 登录、embedded-postgres 与 Redis `/15`、固定时钟 `2026-12-22T12:00:00+08:00` 下，以独立临时用户注入真实长文本数据（78 字知识库名、490 字描述、110 字文档名、480 字记忆、长会话标题/回答与引用文本、60 字站点名与全站公告、48 条用量与真实模型服务/绑定）并验证 19 路由 × 5 视口共 95 次渲染；全部 `scrollWidth === innerWidth`、无越界元素、无 CSS 裁切文本、无 console/pageerror（仅 `/t33-missing-page` 预期 404 资源日志 5 条）。23 个交互态（知识库新建弹窗、卡片更多菜单、数据加密导出弹窗、记忆清空确认、对话来源弹窗、模型服务连接面板、账户菜单、移动端展开侧栏）在 1440/760/390 下均位于可视宽度内，弹窗完整位于视口内，移动侧栏/菜单触控可达；8 次兼容别名跳转（`/models`、`/memories`、`/trash`、`/settings/ai` × 1440/390）全部落到目标路由。
- 修复闭环：审计发现未知路由仍显示 Next 默认英文 404，未命中项目全局状态视觉要求；新增 `src/app/(app)/not-found.tsx` 与 `src/app/globals.css` 的 `.not-found-page/.not-found-card/.not-found-icon/.not-found-title/.not-found-desc`，复刻原型「页面不存在 / 你访问的页面可能已被移除，或链接地址有误。/ 返回首页」文案与主按钮，在 5 视口复验通过（`output/ui_acceptance/current/t33_responsive/*/not_found/core__light__*.png`）。
- 证据：`output/ui_acceptance/current/t33_responsive/{desktop_1440x900,wide_1280x800,tablet_760x900,mobile_390x844,small_360x780}/<route>/...`（95 张 core + 95 张 full，共 190 张）与 `.../states/`（23 张）、`output/ui_acceptance/current/t33_compliance/`（8 张合规复核图）、`output/t33_responsive_audit_report.json`（`ok=true`）、`output/t33_compliance_diff_report.json`（`ok=true`）、`output/t33_ui_closure_report.json`（均 gitignored）。P0/P1=0，P2 四条已在 closure report 逐条登记（无原型新页基准、UI-17 掩码基准维护、移动 AI 服务面板约 4px 纵向滚动、既有 storage.ts Turbopack 警告）。

### 6.17 T35 E2E 全流程与截图 diff 汇总（2026-12-23）
- 基线/阈值：沿用 T33 最终基线、批准掩码与阈值（桌面 ≤1.0%、移动 ≤1.5%、关键尺寸/位置 ≤2px、P0/P1 清零），T35 未修改阈值/mask/基准；逐页差异来源为 `output/t33_ui_closure_report.json` 的 19 个页面/状态组（16 个有原型页面取 diff 报告，3 个无原型新页按 token 自检 + 5 视口几何验收），旧原型基准与 diff 图保留。
- 真实链路与证据：`tests/e2e/full_flow.spec.ts` 真实浏览器完成登录→模型配置→建库→导入→问答→回收站→Logo 并留阶段截图；`tests/e2e/auth.spec.ts` 6 个认证用例回归通过。汇总报告 `output/t35_e2e_diff_report.{json,md}` 列出每页每用例差异、P0/P1/P2 与结论：`allPagesPass=true`、P0=0、P1=0、P2=4（沿用 T33 登记），未修改阈值或 mask 规避失败。失败截图与 trace 保留（含本轮已修复的 worker 启动与本地兼容库 pgvector 运算符问题证据），不作为最终验收图覆盖。

## 6.18 认证全栈改造（2026-12-24）

- 范围：`/login`（密码/验证码双模式）、`/register`（开放注册）、`/forgot`（未登录重置与 `?from=settings` 登录态修改密码，两步且 `?step=password` 可刷新保持）；共享白底极简三页与 `src/components/auth/*` 组件；用户菜单不新增任何菜单项（仅退出登录增加处理中禁用与 `/login?logout=1` 反馈，不提供“退出全部设备”）；注销仍位于 `/settings/data` 并回 `/login?deleted=1`；通用设置仅增加“登录密码 → 修改登录密码”链接；受保护布局会话失效与业务 API 401 统一回 `/login?next=<当前路径>`。
- 视觉约定：版心最大 400px，主色 `#1f6feb`、错误 `#d92d20`、成功 `#067647`、正文 `#101828`、辅助 `#667085`；390×844、360×685 与 1440×900 无横向溢出，交互控件触控高度不小于 44px，保留站点公告条与公开页脚（普通文档流排布，不固定覆盖内容）；协议改为表单行内告知，不设勾选框；保留站点品牌锁合与自托管 Outfit 600 字标字体。字段标签与忘记密码步骤提示沿用原型仅无障碍可见（sr-only）；按 2026-12-24 用户复查要求移除登录页“老账号未设置密码”小字，对齐原型 HTML 的按钮→验证码登录切换间距（44px 触控按钮居中于原型 30px 位置，margin-top 15px）。
- 验证：`npm run typecheck`、定向 ESLint（`--max-warnings=0`）、Prettier、单元测试（`auth_errors`、`auth_rate_limit`、`password_policy`、`smtp_mailer`、`ui_routes`、`ui_auth_form`）与 `npm run build` 本地通过；认证集成测试（`tests/integration/auth.integration.test.ts` 重写为开放注册/双模式登录/密码策略/限流/重置票据/注销码隔离/会话滑动等 14 个场景）14/14、迁移集成测试 4/4（11/11 迁移、27 表、83 索引）、认证 E2E 7/7 与全流程 E2E 1/1 已通过本地 SSH 隧道连接生产同构 PostgreSQL 19 + pgvector 1.0.0 + Redis 测试库实跑通过；全量 Vitest 由远程 CI 执行。
- 视觉自检：最终构建在 360×685、390×844 与 1440×900 检查登录密码/验证码、注册、忘记密码发送/设密五态，`scrollWidth === innerWidth`、无越界元素、无 pageerror；主按钮高 54/52px、输入框高 52/50px，验证码发送按钮 44px、密码显隐按钮 44×44px、登录方式切换按钮 44px。与原型 HTML 逐项量测对齐：360×685 登录页邮箱输入 top 175（原型 174）、协议区 314–358（一致）、主按钮 418–470（一致）、验证码登录切换视觉居中 507（一致）、页脚紧跟内容无覆盖；注册页 scrollHeight 756（原型 756）、标题/邮箱/主按钮/返回登录坐标一致；忘记密码主按钮 405–457、返回登录 477–500（一致）。登录页仅保留全站公开页脚（页面流末尾），协议长句使用 `text-wrap: balance` 且链接不拆行，避免“隐私政策”孤字换行；注册页内容超视口时正常滚动，公开页脚不再固定覆盖表单。**更正（见 6.23）**：本节当时仅量测了 `scrollHeight`，未验证真实滚动输入；全局 `body { overflow: hidden; }` 实际仍锁死滚动，已由 6.23 修复并以真实滚轮滚动验证。

## 6.23 认证页滚动与多端适配修复（2026-12-24）

- 问题与根因：用户反馈移动端注册页底部“返回登录”与页脚被浏览器底部工具栏截断。复现确认不是间距或固定像素问题：全局 `body { overflow: hidden; }` 用于工作台壳层锁滚动，认证页虽已将页脚改为文档流，但仍复用该 `body`；360×650 与 390×720 下注册页内容高于视口，真实 `mouse.wheel` 后 `scrollY` 恒为 0，用户无法滚动到底部。
- 修复：`src/app/globals.css` 对 `html:has(.auth-public-shell)` 与 `body:has(.auth-public-shell)` 解除固定高度并恢复 `overflow-y: auto`，认证页回归原生文档滚动；`.auth-public-shell` 增加 `100vh` 回退与 `100dvh`。新增全局 `--auth-*` design token（颜色、字体、缓动、版心、页面边距、品牌/标题/字段/法务/操作间距、控件高度、触控目标、Logo 尺寸、圆角与短视口紧凑 token），`src/app/(auth)/auth.module.css` 核心间距、尺寸、颜色、圆角、触控目标直接引用 token；1px 边框、sr-only、图标尺寸与媒体查询断点保留字面值。短手机视口 `max-width: 720px and max-height: 684px` 收紧纵向节奏且不改 360×685/390×844/1440×900 基线；横屏 `max-height: 560px` 降低顶部留白；iOS Safari 输入框 16px 防聚焦缩放；协议、操作与页脚文本链接用伪元素把有效触控热区扩到 ≥40px 且不改变基线排版。
- 多端实测：本地生产构建 `next start -p 3121` 用 Playwright 覆盖 15 视口 × 5 态 = 75 场景（1440×900、1280×800、1024×768、768×1024、760×900、430×932、390×844、390×720、375×667、360×800、360×685、360×650、320×568、横屏 844×390/667×375；登录密码/验证码、注册、忘记密码发送/设密）：全部 `scrollWidth === innerWidth`、越界元素 0、pageerror 0、console error 0、有效触控目标 ≥44px；短视口通过真实 `mouse.wheel` 可滚到底且页脚完整可见；360×650 与 360×663 注册页紧凑排版可一屏容纳，320×568 与横屏可滚动到底。关键几何对比 360×685/390×844/1440×900 × 5 态 15/15 通过（关键输入框、主按钮、返回链接误差 ≤2px，验证码登录切换视觉中心一致）。证据：`output/ui_acceptance/current/auth/{geometry_report.json,multiviewport_report.json,capture_report.json,diff_report.json}`（gitignored）；截图 `tmp/auth_final_*`、`tmp/auth_md_*`。边界：未做真机 iOS/Android/微信浏览器、软键盘与安全区实机验收。

## 6.24 认证页手机浏览器“桌面模式”适配（2026-12-24）

- 问题：手机浏览器开启“桌面版网站”时，以约 980px 宽的虚拟视口渲染再整体缩放到手机屏幕（720px 截图约 0.73 倍）。此前 `.frame` 仅用 `padding-top: clamp(56px, 15vh, 150px)` 顶部留白且缺少垂直居中，虚拟视口高达约 1700–1900 CSS px 时 `15vh` 被截到 150px，登录区停在页面上方、下方出现大片空白；同时桌面 400px 版心与 54px 控件缩小后观感偏小。
- 修复：新增全局 `--auth-*-coarse` token（版心 560px、Logo 60px、字标 46px、标题 28px、控件高 66px、输入字号 19px、主按钮字号 19px、触控目标 60px、页脚 15px 等）；`globals.css` 在 `(hover: none) and (pointer: coarse) and (orientation: portrait) and (min-width: 721px) and (min-height: 1100px) and (max-aspect-ratio: 2/3)` 下让 `.auth-public-shell` 垂直居中并扩大页脚字号/链接热区；`auth.module.css` 在同条件下放宽版心、放大标题/输入框/按钮/链接字号与控件高度，并按 720/980 缩放比保证有效触控目标折算后 ≥40px。媒体查询限定粗指针竖屏高视口，不匹配 1440×900、1280×800 等真实桌面，也不匹配 720px 以下普通手机移动布局与 768×1024 平板。
- 验证：本地构建在既有 15 视口 × 5 态基础上新增 4 个手机桌面模式视口（980×1720、980×1900、1024×1800、980×1500，非 mobile 布局 + 触屏粗指针），共 19 视口 × 5 态 = 95 场景 0 失败：桌面模式组垂直中心偏差 ≤2px、版心宽 560px、控件高 66px、有效触控目标折算 ≥40px、无横向溢出/无 pageerror/console error、页面无需滚动且页脚完整可见；原有 360×685/390×844/1440×900 原型几何 15/15 通过（≤2px）。截图 `tmp/auth_md_phone_desktop_980x1720_*.png` 等，报告 `output/ui_acceptance/current/auth/{multiviewport_report.json,geometry_report.json,capture_report.json,diff_report.json}`（gitignored）。生产发布：部署前备份 `database_20261224T102250Z.dump`，当前生产 `/opt/ragbase/current → /opt/ragbase/releases/20261224T102146Z`（提交 `4638cd5`，本地构建 BUILD_ID `wr5rVVyuFlm8t9ZhccHc6` 与远端一致，迁移幂等 11/11，`ragbase-web` 与三个 Worker 均 active，近期错误日志为空）。线上复测：1440×900（版心 400、控件 54）、390×844（版心 350、控件 52）、360×650 注册页真实滚轮可滚到底（`scrollY=max=10`）、手机桌面模式 980×1720（版心 560、控件 66、垂直中心偏差 0）均无横向溢出/越界/pageerror/console error，页脚可见；回滚保留 `20261224T081603Z`（`5ef0909`）。边界：为 Chromium 触屏/桌面模式模拟，真机 iOS/Android/微信浏览器仍待物理设备确认。

## 6.25 移除短视口紧凑规则、恢复移动端原型节奏（2026-12-24）

- 问题：6.23 新增的 `@media (max-width: 720px) and (max-height: 684px)` 会在常见手机浏览器可视高度（如 360×648，浏览器工具栏占用后）命中，把 `.frame` 顶部留白从原型约 91px 压到 48px 并收紧字段/协议/操作间距；页面虽能一屏容纳，但正常手机版显得上移、头重脚轻，属于为短屏兜底而牺牲主要移动端观感。原生文档滚动已在 6.23 恢复，不需要再靠压缩间距把内容硬塞一屏。
- 修复：移除上述 684px 紧凑媒体查询及仅供其使用的 `--auth-*-short` token；保留短屏原生滚动、横屏低高度规则、粗指针手机桌面模式放大规则、44px 触控热区与 token 化。恢复后 360×648/360×650 登录页回到原型留白（顶部约 91px），注册页内容高度超出视口时由真实滚轮/触摸滚动到底部页脚，不再裁切。
- 验证：本地生产构建新增 360×648（DPR2，与用户手机可视高度一致）审计，共 20 视口 × 5 认证态 = 100 场景 0 失败：无横向溢出、越界、pageerror、console error，可滚动场景真实 `mouse.wheel` 均可到底且页脚完整可见；360×685/390×844/1440×900 原型几何 15/15 通过（≤2px）；粗指针手机桌面模式 980×1720 等组仍居中放大（版心 560、控件 66、垂直中心偏差 0）。证据：`tmp/auth_md_mobile_360x648_*.png`、`output/ui_acceptance/current/auth/{multiviewport_report.json,geometry_report.json}`（gitignored）。**更正**：6.23/6.24 中关于 684px 紧凑规则与“360×650 一屏容纳”的描述自此不再适用，以本节为准。生产发布：备份 `database_20261224T104516Z.dump` 后切换 `/opt/ragbase/current → /opt/ragbase/releases/20261224T104423Z`（提交 `c268bc2`，BUILD_ID `97Oj8j3h4m_iSyIH7Mg3G`，迁移幂等 11/11，服务 active，错误日志为空）；线上 360×648 实测登录页 `brandTop=90.7`（恢复原型留白）、`docHeight=648`、页脚底 610.7 可见，注册页 `docHeight=751`、真实滚轮 `scrollY=max=103` 且页脚底=648 可达，无溢出/错误；截图 `tmp/live_mobile_360x648_{login,register}.png`。


## 6.26 认证页移动端像素级对齐与协议企业化改写（2026-12-24）

- 问题：用户反馈四项手机端缺陷——① 页脚备案号未贴底且多出“个人知识库”和“隐私政策/用户协议”；② 登录页“忘记密码”上方协议告知折成两行；③ 注册页出现额外的“注册账号”大标题；④ 隐私政策与用户协议正文/元信息泄露个人姓名与个人 QQ 邮箱。
- 修复：`src/components/auth/auth_shell.tsx` 支持仅视觉隐藏标题并在 `hideHeading` 时保留居中说明，新增 `pageKind` 标记；`register_form.tsx` 隐藏“注册账号”标题、保留 DeepSeek 同位置说明；`auth.module.css` 与 `globals.css` 按 DeepSeek 手机端真实几何对齐：12px 边距、336px 版心、登录品牌顶 96/注册 60、输入框 48px、字段间距 22px、协议 12px/18px 单行、操作链接 12px、主按钮 42px/14px、底部切换 44px 触控热区；`.stage` 自适应撑开使认证页脚贴底，认证页脚仅保留居中单行 ICP（13px、页脚内框 604–624，360×648 视口底 648），桌面与手机桌面模式同样隐藏品牌/协议重复入口；`policy_content.ts` 整体重写为企业版《隐私政策》v2.0（12 节）与《用户协议》v2.0（13 节），运营方统一为“RagBase 服务运营方”，联系邮箱统一为 `support@odopen.top`，移除个人姓名与个人 QQ 邮箱。
- 验证：本地生产构建（dummy env，`next start -p 3121`，注入真实备案号）360×648/390×844 量测：登录输入框 y180–228/250–298、协议 y320–338 单行、操作行 y362–380、按钮 y392–434、切换触控区 y438–482、页脚内框 y604–624；注册说明 y144–161、输入 y185/255/325/395（48px）、协议 y465–483 单行、按钮 y503–545、返回登录 y561–581、页脚同登录；h1 “注册账号”视觉不可见（sr-only）；错误态与验证码态协议仍单行、无横向溢出、无 console/pageerror。手机桌面模式 980×1720：版心 560、控件 66、主内容块视觉中心 y822.5（DeepSeek 828.8，差 6.3px）、页脚仅 ICP 贴底。`/privacy`、`/terms` 200，正文含“RagBase 服务运营方 / support@odopen.top / v2.0”，个人姓名与个人 QQ 邮箱计数 0。定向单测 `ui_auth_form`、`ui_routes`、`ui_site_config_admin`、`ui_settings_about`、`legal_policy_content` 共 25 用例通过；`npm run typecheck`、定向 ESLint、Prettier、`npm run build` 通过；远程 CI run 51575951212 全部 success。提交 `b927b43`。
- 生产发布与线上复测：备份 `database_20261224T113648Z.dump` 与配置；发布 `/opt/ragbase/releases/20261224T113649Z`（提交 `b927b43`，BUILD_ID `4voxURj07bKKJvYniTSjT`，配置校验通过、迁移幂等 11/11、web 与三个 Worker 均 active、错误日志为空、健康接口 200）。线上 360×648 复测与本地几何一致：登录/注册 `scrollHeight=648`、页脚仅显示“湘ICP备2026028528号-1”且内框 604–624、登录与注册协议均单行、注册页“注册账号”标题不可见、`/privacy` 与 `/terms` 无个人身份信息；证据图 `output/ui_acceptance/current/auth/deepseek_vs_ragbase_mobile_fixed.png`，线上原始截图 `tmp/auth_mobile/live/`。回滚版本保留 `20261224T104423Z`（`c268bc2`）等。
- 人类事项：协议联系邮箱使用角色地址 `support@odopen.top`，上线后请确认该邮箱已开通并可收信；如需改为既有企业邮箱，仅需替换 `policy_content.ts` 中常量并重新发布。历史提交/文档中的旧记录未改写，当前公开协议页已完全脱敏。

## 6.27 协议页滑动回归与全站品牌图形统一（2026-12-24，仅本机修复，未推送/未部署）

- 问题：① `/privacy`、`/terms` 长文无法滑动，页面底部内容不可达；② 新渐变飘带 Logo 仅登录/注册页生效，工作台侧栏、首页空态、站点配置预览、公开协议页页头及默认 logo/favicon 资源仍使用旧蓝色方形校徽。
- 修复：`globals.css` 将原生文档滚动恢复规则扩展到 `.public-doc-page`（`html/body height:auto; min-height:100%; body overflow-y:auto`），解决工作台全局 `body{overflow:hidden}` 导致协议页无法滑动的问题；`components/icons.tsx` 的 `BrandLogo` 替换为新版渐变飘带图形并支持 `className`，`brand_lockup.tsx` 复用同一组件；`assets/logo/default_logo.svg`、`default_favicon.svg` 同步更新为新图形；`public_page.ts` 为公开页元数据补充默认新 Favicon 回退；`app/layout.tsx` 默认标题改为 RagBase 并登记新 Favicon；首页透明图标阴影改用 `drop-shadow`。
- 验证（本机 dummy 环境生产构建 + `next start -p 3121`）：360×648 触屏真实滑动后 `/privacy` scrollY=509、`/terms` scrollY=524；滚到底 scrollY 分别 5492/4832（等于最大滚动距离），末节“12. 联系我们”“13. 联系方式”与页脚均在视口内（页脚 y597–648）；桌面 1440×900 滚轮滑动与底部可达；无横向溢出、无 pageerror/console error。登录/注册/协议页均渲染 3 段新飘带路径，Favicon 链接指向 `/assets/logo/default_favicon.svg`，两份默认 SVG 含新渐变且无旧 `#1f6feb`/`<rect>`；`validateLogoBuffer` 校验通过。`npm run typecheck`、定向 ESLint、Prettier 与 5 个相关单测文件 25/25 通过；新增 `tests/unit/brand_assets.test.ts` 与 `tests/e2e/auth.spec.ts` 协议滑动回归用例（E2E 待远程 CI 执行）。
- 边界：本轮按用户要求仅修改本机工作区，未提交、未推送、未部署；线上仍是 `20261224T113649Z`（`b927b43`），上述修复尚未上线。线上站点配置 `site_name` 仍为“个人知识库”，侧栏/公开协议页品牌文字读取该配置；本站本轮未修改远程配置，待允许动远程后可在站点配置中改为 RagBase。登录后工作台侧栏、首页空态与站点配置预览共用新版 `BrandLogo`，因本机无数据库未做登录态截图验证。

## 6.28 提示与反馈体系企业化改造本机验收（2026-12-24，仅本机，未推送/未部署）

- 触发与范围：方案 A 本机完成提示与反馈体系专项修复，并与 6.27 协议页滚动、全站 Logo 修复合并验收；在用户明确授权前未 commit/push/deploy，未改线上配置或数据。测试用例对应 `TC-RB-UI-001~018`、`TC-RB-WB-UI-002~004`、`TC-RB-AUTH-005/011/017~019`。
- 视觉规范：Toast 四级（success/info/warning/error）同屏最多 3 条，success/info 4000ms、warning 6000ms、error 8000ms；warning 采用三角图标与 `--color-warning`，error 采用 `--color-danger*` token，关闭按钮 `aria-label="关闭提示"`，普通用户主文案不直接展示请求编号，`request_id` 保留在错误对象、日志和后续结构化排障详情中；错误 `role=alert`/`assertive`，其余 `role=status`/`polite`。字段校验错误位于输入框下方（`.inline-error`）；服务端凭据错误位于表单顶部，错误条右侧提供“找回密码”，表单下方仍保留独立“忘记密码”；429 限流为 warning 级提示+实时倒计时+按钮禁用“请等待 Ns”；页面错误态统一 `PageErrorState` + “重试”；同一次失败只保留一个主载体（禁止内联错误与同义 Toast 双通道）。深色模式对比度实测：error 7.66、页面错误 8.36/10.23、warning 8.95。
- 退出体系：桌面账户菜单末项“退出登录”（danger），新增其前“退出全部设备”（danger，确认弹窗→真实 `/api/v1/auth/logout-all` 204）；移动端图标栏新增 40×40 平级退出按钮（`aria-label="退出登录"`），确认弹窗 ≤2 步退出；退出后登录页“已退出登录”仅展示一次，URL query 清理后刷新不再出现。验收中发现并修复移动端弹窗被 `.sidebar`（z-index 120）遮挡左侧的问题：将 `--z-modal` 由 100 提升至 140（Toast 200 仍最高）。
- 截图与实测（`output/feedback_fix_20261224/`，34 项行级证据见 `acceptance_results.json`）：`01_login_field_error_light.png` 字段下错误；`02_login_invalid_credentials_light.png` 401 顶部提示+找回密码；`03_login_rate_limit_warning_light.png` 429 warning+倒计时+禁用；`04_account_menu_admin_light.png` 8 项菜单与 danger 退出项；`05_toast_warning_attachment_limit_light.png` 第 6 附件警告 Toast；`06_toast_error_request_id_dedupe_light.png` 3 次错误去重+请求编号；`07_site_config_inline_error_light.png` 站点配置仅内联错误+请求编号；`08_toast_error_dark_request_id.png`、`09_toast_warning_dark.png` 深色 Toast；`10_mobile_rail_logout_light.png` 移动图标栏退出按钮；`11_mobile_logout_confirm_light.png` 移动确认弹窗（层级修复后居中完整）；`12_logout_notice_once_light.png` 退出后一次性提示；`13_logout_after_reload_no_notice.png` 刷新后无提示。验收脚本 `tmp/feedback_acceptance.ts`，日志 `tmp/feedback_acceptance_run.log`，`consoleErrors=[]`。
- 自动化：定向 Vitest 4 文件 22/22、`npx tsc --noEmit`、定向 ESLint、`npm run build` 通过；全量 Vitest 交远程 CI。限制：未真机 iOS/Android/微信浏览器验证；改动尚未提交推送与部署，线上仍为旧提示行为。

## 6.29 反馈载体第二轮收敛截图清单（2026-12-25，仅本机，未推送/未部署）

- 范围：知识库列表批量删除部分失败、知识库导入（本地文件校验/数量上限/上传失败）、移动端退出短 Toast；模型服务绑定失败、用量页禁用按钮、重建索引未开放说明由静态契约测试覆盖。
- 截图目录：`output/feedback_fix_round2_20261225/`；结构化结果：同目录 `acceptance_results_round2.json`（`allPassed=true`）；脚本：`tmp/feedback_acceptance_round2.ts`；服务日志：`tmp/feedback_round2_server.log`。
- 清单：
  1. `01_login_invalid_credentials_desktop.png`：1440×900 登录 401，表单顶部「邮箱或密码不正确」+ 右侧「找回密码」，无请求编号，邮箱保留、密码清空。
  2. `02_login_rate_limited_desktop.png`：429 warning「尝试过于频繁，请在 45 秒后重试」，提交按钮禁用并显示「请等待 Ns」。
  3. `03_kb_batch_delete_partial_failure_desktop.png`：批量删除 1 成功 1 失败，页面级红色错误条「已移入回收站 1 个，1 个失败，失败的已保留选中，可重新删除」，失败卡片保持选中，底部撤销条保留；无同义 Toast。
  4. `04_import_invalid_file_inline_error_desktop.png`：上传 `.exe` 后拖拽区下方红色内联错误「以下文件无法导入：not_allowed.exe（不支持的文件类型）」，`下一步` 禁用。
  5. `05_import_max_files_inline_error_desktop.png`：一次选 6 个文件，提示「本次仅保留前 5 个」，表格 5 行，无 Toast。
  6. `06_import_upload_failure_inline_desktop.png`：上传接口 500 后每行显示失败原因 + 「导入失败」标签 + 「重试」，无 Toast。
  7. `07_logout_toast_mobile.png`：390×844 退出后仅短 Toast「已安全退出登录」，无内联常驻成功条。
  8. `08_logout_after_reload_mobile.png`：刷新后 Toast 数 0、`logout` 参数不残留。
- 验收口径：同一次失败不得同时出现在内联错误与 Toast；行级失败必须有可见原因与恢复动作；门禁提示必须贴近触发控件并关联 `aria-describedby`；未开放能力使用禁用控件 + 就近说明。

## 6.30 反馈载体企业规范复核与第二次收口（2026-12-25，仅本机，未推送/未部署）

- 触发：用户质疑「这展示方式符合企业规范吗」。逐张复核 6.29 的 8 张截图并采样像素后，确认 6 项偏差，其中 3 项违反上一轮自定的单通道规则。**作废范围**：6.29 中「登录错误条右侧提供找回密码」「批量删除错误条同时报成功与失败」「导入上限以红色错误条提示」三项口径自本节起不再适用；其余（请求编号隐藏、退出短 Toast、行级重试）继续有效。
- 复核发现的偏差与判定：
  1. 导入页文件数量上限同屏两处播报（拖拽区「已达到最大文件数量」+ 红色错误条「本次仅保留前 5 个」），且拖拽区仍为激活态、错误条之下按钮仍可点 —— P1。
  2. 禁用主按钮白字压浅蓝：`下一步` #B9CDF8 底 vs 白字 1.60:1、限流按钮 #6199F0 vs 白字 2.87:1，形似可点 —— P1。
  3. 批量删除部分失败时成功项被陈旧列表响应带回，失败项勾选与蓝描边并存，成功与失败状态不可区分；结果条又复述了撤销条的成功数 —— P1。
  4. 上传失败行状态徽标与原因文本重复表达，「重试」为裸文字且紧贴删除图标；全失败时主按钮仍写「开始上传」 —— P2。
  5. 登录错误为无容器裸红字，且错误条「找回密码」与下方「忘记密码」并存 —— P1（重复入口）。
  6. 错误条横跨内容区、关闭钮距文案过远 —— P2（保留观察，本轮不改）。
- 修复：
  - 登录/注册/找回密码的表单级提示改为有边界提示块（`AuthNotice variant="block"`：`--color-danger-tint` 底、`--color-danger-border` 边框、圆角 10、图标 + 文本），凭据错误按用户确认的方案 B 收敛为「仅提示文案」，恢复入口只保留表单下方「忘记密码」。
  - 新增 `--color-disabled-bg/-border/-text`（浅色 #f2f4f7 / #e4e7ec / #667085，深色 #262b33 / #333a44 / #9aa3b2），`.btn`、`.fgi-btn`、`.fg-btn-primary/-default/-danger`、认证主按钮的禁用态一律改为中性灰；认证按钮加载态 spinner 配色同步；`opacity` 兜底全部移除。
  - 导入页数量上限只由拖拽区承载：达 5 个后拖拽区置灰（`--color-disabled-bg`、`cursor: not-allowed`、`aria-disabled`）并显示「已达上限，本次有 N 个文件未加入 / 请先在下方表格移除文件，再继续添加」，`localError` 不再承载上限；拖拽区说明由 3 行合并为 2 行。
  - 批量删除：结果条只报失败（「1 个知识库删除失败，已保留选中，可重新删除」），成功由 `kb-undo-bar` 单独播报并提供撤销；成功后重新拉取列表改为 `await` 并剔除已删除项，杜绝陈旧响应回填；单条删除与批量全成功的同义成功 Toast 移除。
  - 上传失败行：「重试」改为带边框 52×28 按钮、与删除图标间隔 8px；全部失败时主按钮文案为「共 N 个文件 | 全部重试」（`stepButtonLabel(..., allFailed)`）。
- 复测（本机，同一脚本 `tmp/feedback_acceptance_round2.ts`，结果 `output/feedback_fix_round2_20261225/acceptance_results_round2.json`，`allPassed=true`）：
  - 登录错误块 `background rgb(253,236,235)`、`border 1px rgb(242,184,181)`、文字 `#b42318` → **5.75:1**；`noticeHasRecoveryLink=false`、页面「忘记密码」入口 1 处、密码清空。
  - 禁用按钮文字 `#667085`：限流按钮 4.51:1（原 2.87）、`下一步` 4.51:1（原 1.60）。
  - 导入上限：拖拽区背景 `rgb(242,244,247)`、`cursor=not-allowed`、`.fgi-local-error` 数量 0、表格 5 行、无 Toast。
  - 批量删除：`cardsBefore 3 → after 2`（精确减 1）、结果条不含「已移入回收站」、撤销条「已将 1 个知识库移入回收站 / 撤销」、`toastTexts=[]`。
  - 上传失败：行内原因 + 带边框「重试」、主按钮「共 5 个文件 | 全部重试」、无 Toast。
- 验证链：`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`prettier --check`、`npm run build` 均通过；定向 Vitest 8 文件 **69/69**（`ui_feedback_contract` 12 项含新增「禁用态令牌与无 #b9cdf8」「上限不进 localError」断言）。全量 Vitest 仍交远程 CI。
- 截图（同目录，覆盖旧版）：`01_login_invalid_credentials_desktop.png`、`02_login_rate_limited_desktop.png`、`03_kb_batch_delete_partial_failure_desktop.png`、`04_import_invalid_file_inline_error_desktop.png`、`05_import_max_files_inline_error_desktop.png`、`06_import_upload_failure_inline_desktop.png`、`07/08_*mobile`。
- 已知遗留：错误条内容限宽（P2）未做；模型服务绑定错误条、用量禁用按钮、重建索引未开放说明仍只有静态契约覆盖；深色模式下新增提示块与禁用态未单独截图；未做真机与读屏软件验证；改动仍未提交、未推送、未部署。

## 6.31 反馈载体第三轮收口：限宽、字段级错误与中性提示（2026-12-25，仅本机，未推送/未部署）

- 触发：用户「修复所有问题，完美修复，不知道的参考企业常用方案」，并要求按前端开发 / 后端开发 / 单元测试与回归验证三个 Skill 执行。
- 本轮改动：
  1. 动作错误条内容限宽：`.kb-action-error` 增加 `width: fit-content; max-width: 100%; box-sizing: border-box`，关闭钮回到文案右侧，不再横跨整行（残留 P2 结清）。
  2. 认证错误红统一：`--auth-danger: #b42318`，认证输入框错误阴影改用 `color-mix(in srgb, var(--auth-danger) 12%, transparent)`；提示块、字段错误、按钮焦点同源。
  3. 未开放说明改中性：新增 `.ri-param-notice`（`--color-surface-low` 底、`--color-border` 边、`--color-text-variant` 字），重建索引「该参数暂未开放」由告警红改为中性说明，保留 `role="status"`。
  4. 模型绑定失败下沉到字段级：`bindingError` 由 `string` 改为 `{ key, message }`，错误条渲染在对应角色下拉正下方（`#fgAiBindingError`，宽度与下拉对齐），`aria-describedby` 只指向该行 select；移除「默认模型角色」区块顶部三行共用的错误条。
  5. 用量页清除入口：按钮与说明改为上下两行（`flex-direction: column; align-items: flex-end; gap: 6px`），说明文案去掉重复的动作名，改为「暂未开放，当前保留真实用量数据」，颜色提到 `--color-text-variant`。
  6. 修正上轮误用的不存在令牌（`--color-surface-muted`、`--color-text-secondary`）。
- 对比度测量方法修正：此前脚本按 `getComputedStyle` 字符串匹配 `rgba()`，遇到 `color(srgb …)` 或半透明底色会返回 `null`。本轮改为在页面内用 canvas 逐层合成祖先背景取实际像素，再算 WCAG 对比度，测量值可直接复算（`tmp/feedback_acceptance_round3.ts` 的 `measuredContrast`）。
- 本机验收（脚本 `tmp/feedback_acceptance_round3.ts`，端口 3112，结果 `output/feedback_fix_round3_20261225/acceptance_results_round3.json`，`allPassed=true`）：
  1. `01_kb_action_error_compact_light.png`：批量删除部分失败，错误条宽 **350px**（内容区 1180px），文字 `#b42318` / 底 `#f9eded` → **5.75:1**，`narrowerThanContent=true`。
  2. `02_kb_action_error_dark.png`：深色主题同一错误条，文字 `#ff9d99` / 合成底 `#362f36` → **6.52:1**。
  3. `03_import_local_error_light.png`：导入非法文件，`#fgiLocalError` 文字 `#b42318` / 底 `#fdeceb` → **5.75:1**；`下一步` 禁用态 `#667085` on `#f2f4f7` → **4.51:1**。
  4. `04_usage_clear_disabled_hint.png`：清除按钮 `disabled=true`、`aria-describedby=fgUsageClearHint`、说明「暂未开放，当前保留真实用量数据」、点击无效（`disabled-blocked`）。
  5. `05_ai_binding_error_inline.png`：注入 `PUT /api/v1/model-bindings` 500 后选择「暂未配置」，错误条出现在「默认助手模型」下拉正下方，宽 247px，`selectDescribedBy=fgAiBindingError`，`toastTexts=[]`，无请求编号，对比度 **5.75:1**。
  6. `06_reindex_option_notice.png`：点 `.ri-unsupported` 后 `.ri-param-notice` 显示「该参数暂未开放，当前仅支持分块存储，以及分块大小与重叠设置」，`role=status`，文字 `#46546a` / 底 `#f6f8fb` → **7.21:1**，`usesDangerColor=false`。
- 验证链：`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`prettier --check`、`npm run build` 全通过；定向 Vitest 8 文件 **73/73**（`ui_feedback_contract` 14 项，新增限宽/中性提示/字段级绑定错误/用量说明分行与令牌修正断言）；第二轮脚本回归 `allPassed=true`。全量 Vitest 仍交远程 CI。
- 已知遗留（本轮新发现，未在本任务内改动）：深色主题覆盖是**设计系统级缺口**——`reindex` 之外，导入向导（`.fgi-*`）与资料管理/资料列表（`.fg-v9-*`）等旧页面在上层切换深色后仍渲染浅色面板（实测 `.fgi-dropzone` 深色下仍为 `rgb(249,251,253)`、文字仍为浅色）。本轮取证改为「深色载体只在支持深色的页面取证」（知识库列表错误条），不再把主题缺口混入载体验收。建议单独立项「深色主题全站覆盖」，需另行排期。
- 说明：`.reindex-page` 的深色画布 + 白色卡片是原型既有设计（`background:#0f1117`），非主题缺陷，6.31-06 为该设计的浅色主题截图。
- 状态：改动仍在本机工作区，**未 commit、未 push、未部署**，线上 `https://ragbase.odopen.top` 仍为 20261224T113649Z。

## 6.32 深色主题从「遗留」升级为缺陷登记（2026-12-25）

- 定性变更：上节把深色覆盖写成「已知遗留，建议立项」，用户指出「深色主题这个也是测试缺陷」——本轮改为按缺陷管理，进入缺陷清单而不是留在设计说明里。
- `DEF-2026-12-25-01`（S2/P1）深色主题未覆盖早期设计系统页面：
  - 实测对象与值：导入向导 `.fgi-dropzone` 深色下背景仍 `rgb(249,251,253)`、文字仍为浅色；资料管理 `.fg-v9-table` / `.fg-v9-filterbar` 与模型服务卡片硬编码 `#fff` / `#f8fafc`；重建索引 `.ri-panel` 固定 `background:#fff; color:#1f2329`。
  - 根因：`src/app/globals.css` 全文只有 34 条 `:root[data-theme='dark']` 规则，早期页面用字面色值而非令牌，主题切换无法作用到它们。
  - 影响：切深色后同一页面出现浅色面板与深色外壳并存，正文对比度与观感均不达标；不涉及数据与安全。
  - 期望：面板、边框、文字、表格斑马纹、输入框全部走令牌，对比度 ≥4.5:1。
  - 修复路径（待立项）：① 先把四组页面的字面色值替换为令牌（`--color-surface` / `--color-border` / `--color-text` 系列）；② 补深色截图基线与「硬编码 #fff 背景」静态检查（对应 `DEF-2026-12-25-02`）；③ 逐页复测 `TC-RB3-UI-003/004` 与 `A11Y-005`。
- `DEF-2026-12-25-03`（S3/P2，观察项）：重建索引页 `.reindex-page` 固定深色画布 + 白色卡片，在浅色主题下仍为深色。属原型既有设计，未确认是否为最终意图，需产品确认后再决定是否跟随主题。
- 用例侧配套：`TC-RB3-UI-003` / `UI-004` 是**预期失败**用例（修复前必须失败），修复后转绿，作为缺陷关闭的判据；`TC-RB3-UI-002` 为深色提示块正向用例（6.52:1 通过），说明「深色部分达标」与「深色整体未覆盖」是两件事。

## 6.33 深色主题全站覆盖修复（DEF-2026-12-25-01 关闭，2026-12-25）

- 结论：`DEF-2026-12-25-01`（S2/P1）已修复。本机生产构建下 15 个页面深色扫描 offenders 全为 0，浅色主题像素回归最大差异 **0.569%**（阈值 1.0%），依赖的历史缺陷全部转绿。
- 方案选型（企业常用 + 2026 现行做法，逐项试过再定）：
  1. 先试 CSS 原生 `light-dark()` + 回退声明（渐进增强写法）。构建产物中该函数被 Next 16 的 Lightning CSS 按浏览器目标降级移除，产物内 `light-dark(` 计数为 0，深色完全不生效 → **否决**。
  2. 再试「字面色值整体替换为既有语义令牌」。浅色下出现可感知色阶漂移（`#8b8e96→#7a879a`、`#344054→#46546a`），违背「浅色像素不变」→ **否决**。
  3. 采用**双层令牌**：把字面色值升级为带属性语义的 `--t-<bg|fg|bd>-<原字面值>` 变量，`:root` 中取原字面值（浅色像素严格不变，可证明），`:root[data-theme='dark']` 中映射到语义令牌；灰阶按亮度分桶自动归类（色度 ≤48 视为灰阶，避免藏青 `#172033` 被误判为品牌色而漏映射），高彩度品牌色走显式映射表。最终规模：**1389 处 `var(--t-*)` 引用、416 个令牌变量**（浅色 416 + 深色 416），`color-scheme: light/dark` 与 `--color-accent-text`（深色 `#8fb2ff`）一并补齐。
  4. 二级色阶单独覆盖：`.fg-cs-page`（模型服务/用量页自带 15 个 `--cs-*` 令牌）在深色下提供整族覆盖，不再靠父级继承；`.rag-settings-savebar` 的 `rgba(255,255,255,.94)` 改为 `color-mix(in srgb, var(--t-bg-ffffff) 94%, transparent)`。
- 复测证据（生产构建 `npm run build` + `next start -p 3122`，脚本 `tmp/theme_shots.ts`，结果 `output/dark_theme_audit/after_dark5/`）：
  1. 深色 offenders：home / knowledge_bases / kb_detail / kb_import / knowledge_items / item_detail / item_reindex / ai_services / usage / settings_general / settings_memory / settings_data / about / site_config / login 全部 **0**。扫描口径：面积 ≥1500px² 元素，合成实际背景亮度 >0.55 视为浅色残留，正文对比度 <3:1 视为低对比。
  2. 浅色回归：以同一构建、未迁移版本（`ref_light`）为基线，与迁移后（`tok5_light`）逐页做像素差分（RGB 任一通道差 >6 计为差异像素）：14 页 0.000%，ai_services 0.182%、usage 0.211%、knowledge_bases 0.569%，最大 0.569% ≪ 1.0% 阈值。
  3. 深色下 `settings_data` 曾残留 2 处禁用按钮对比度 2.48，根因为激活态底色 `#e2e3e6` 未进灰阶桶；迁移后为 `var(--color-disabled-bg)`，禁用态与主题一致。
- 配套缺陷：`DEF-2026-12-25-02`（缺深色自动化守卫）一并关闭，新增 `tests/unit/ui_theme_tokens.test.ts` 4 项断言：① 两套主题都声明 `color-scheme`；② 每个 `--t-*` 在深色块必须有同名覆盖（防漏映射）；③ 全文件不允许出现 `background: #fff/#ffffff` 硬编码；④ `.fg-cs-page` 必须有深色整族覆盖且 `--color-accent-text` 双端齐全。
- 同轮发现的第二个真实缺陷（已修）：`next.config.ts` 未配置任何安全响应头，`/login` 响应缺少 `X-Content-Type-Options` / `X-Frame-Options` / `Referrer-Policy` / CSP。已按 2026 基线补齐 `nosniff`、`DENY`、`strict-origin-when-cross-origin`、`Permissions-Policy`、`COOP`、保守 CSP（`frame-ancestors 'none'`、`object-src 'none'`、`base-uri 'self'`、`form-action 'self'`，script/style 暂留 `'unsafe-inline'`，待 nonce 中间件后收紧）与 HSTS；对应用例 `TC-RB-SEC-005` 由失败转通过。
- 第三个真实缺陷（已修，本轮早前提交于工作区）：认证表单缺 `method`，JS 未水合时以 GET 原生提交会把密码写进 URL。三个认证页所有 `<form>` 补 `method="post"`，并新增 `tests/unit/ui_auth_form_markup.test.ts` 断言兜底。
- 验证链：`npx tsc --noEmit`、改动文件 `eslint --max-warnings=0`、`prettier --check`、`npm run build` 全通过；定向 Vitest **11 文件 84 项全绿**（原 8 文件 76 项 + 新增主题守卫 4 项 + 认证表单守卫 4 项）。
- 遗留与待确认：`DEF-2026-12-25-03`（重建索引页固定深色画布）仍待产品确认是否跟随主题；真机 Safari/Firefox 与深色系统偏好下的实机验证未执行（本机仅有 Chromium headless）；改动仍在本机工作区，**未 commit / 未 push / 未部署**，线上仍为 `20261224T113649Z`。

## 6.34 输入区信息架构收敛（＋ / 模型 / 发送，资料行移出输入卡，2026-12-26）

- 变更范围：首页 `src/app/(app)/home_client.tsx` 与会话页 `src/app/(app)/chat/[id]/chat_client.tsx` 的输入区，`src/lib/ui/chat_home.ts` 的 `HomePopover`，样式 `src/app/globals.css`，断言 `tests/e2e/chat_ui_states.spec.ts`。
- 结构（两页一致）：`.composer-stack` 为定位容器，内部自上而下为「卡外资料行 `.chat-attach-row`」→「输入卡（`.chat-input-card` / `.composer-float`）」→「浮层面板」。卡内工具行只保留三个控件：`＋`（`.chat-plus`，资料与知识库范围）、模型胶囊（`.chat-model-pill`，显示真实模型名）、发送（`.chat-send`）。
- 收进 `＋` 面板的能力：知识库范围单选、关联已索引资料多选（上限 5）、会话页另含长期记忆入口；模型面板只显示当前绑定模型名与跳转「模型服务」，不引入无数据支撑的推理强度档位。
- 原因：输入卡内堆叠知识库、模型、附件、语音等多个同类入口会让主操作（输入 + 发送）失焦；平台惯例是把低频的资料范围选择收进单一 `＋` 入口，已选资料以 chip 形式贴在卡外上方，卡片内只留模型与发送。
- 验证（本机，2026-12-26）：
  1. `npx tsc --noEmit` 通过；改动文件 `eslint` 无告警；`npm run build` 通过。
  2. 定向 Vitest `tests/unit/ui_chat_home.test.ts` 6 项通过。
  3. 结构级视觉验收：以生产构建产物 CSS + 新结构 DOM 在 390×844 与 1440×900 两个视口渲染（`tmp/harness_m_home.html`、`tmp/harness_d_chat.html`，截图在 `output/composer_ia_20261226/`）。实测：资料行高 30、位于卡片上方 8px；`＋` 32×32 触控块；模型胶囊高 32、圆角 12、底色为 5.5% 中性色（深色主题为 7% 白）；发送按钮靠右；`＋` 面板锚定在栈容器上方 8px，不遮挡资料行。
  4. 深色主题：胶囊/资料 chip/面板均走语义令牌，深色下分别为 7% 白、`#24252d`、`#24252d`，无白色残留。
- 未执行（如实记录）：本机无 Docker/PostgreSQL/Redis，无法起完整登录态实例，因此**未做登录后真机 E2E 截图**；`tests/e2e/chat_ui_states.spec.ts` 的输入区断言已按新 IA 改写但未在本机执行，留给具备数据库环境的 CI 跑。
- 已知取舍：桌面端会话输入卡高度仍为 158px（沿用既有版式），工具行贴底；移动端卡片高度由内容决定，资料行横向可滚动，超过 5 个不换行。

## 6.35 输入区第二轮落地（共享组件、真实上传、模型切换、空态，2026-12-26）

- 变更范围：新增共享组件 `src/components/composer/composer_parts.tsx`（`ComposerAttachmentTrack` / `ComposerPlusMenu` / `ComposerModelMenu`），重写 `src/lib/ui/chat_home.ts` 的知识库多选与附件模型，两页 `page.tsx` 注入模型列表与三个绑定 ID，`home_client.tsx` / `chat_client.tsx` 接入真实上传、解析轮询与模型切换，`globals.css` 清理旧 `.chat-attach-*` / `.chat-pop*` 面板样式并补 `.cmp-*`。
- 结构（两页一致，组件共享）：`.composer-stack` → 「卡外附件轨道 `.cmp-files`（`232×56` 卡，类型块 + 文件名 + 副行 + 圆形移除，横向滑动不折叠）」→「输入卡」→「浮窗」。卡内工具行只有 `＋`（`.chat-plus`）、模型胶囊（`.chat-model-pill`）、发送。
- `＋` 面板：主级只有两项「上传文件或图片」「选择知识库（tail 显示范围）」，会话页另有第三项「长期记忆（N 条）」（原入口只存在于旧面板，删面板会丢功能，故保留为第三行并在此记录）。知识库用面板内二级替换 + 16×16 复选（含「全部知识库」全选行、底部「已选 N 个 · 可多选 / 完成」），不右浮第二个面板。
- 模型面板：标题「选择模型」+ 模型单选（`role=menuitemradio`，选中显示 ✓）+ 分割线 + 「添加模型 ↗」→ `/ai-services`。切换模型即 `PUT /api/v1/model-bindings`，并且**必须整体回传** `embedding` / `fallback_chat`，否则绑定接口会按省略即清空的语义把向量模型解绑。
- 空态：无知识库 → 「还没有知识库 + 去创建知识库」，主行 tail 显示「无知识库」；无模型 → 胶囊显示「未配置模型」，面板显示「还没有可用模型 + 去添加模型」，不阻断发送；无附件 → 不渲染轨道行。
- 上传链路：`POST /api/v1/knowledge-bases/{kbId}/documents/upload`（multipart `files` + `Idempotency-Key`）→ 取 `jobs[].document_id`（或被 `skipped` 的既有文档 id）→ 轮询 `GET /api/v1/documents/{id}`，`indexed` 转「已就绪」，`failed` 转失败态可重试。上传目标知识库取当前选中集合里的第一个库，未选中则用目录第一个库。
- 发送约束：附件仍有 5 个上限（后端单次运行上限），卡片全量渲染不折叠；有上传中/解析中的文件时阻止发送并提示，避免静默丢附件。
- 推理强度：本项目**没有** reasoning effort 概念（只有 `reasoning_tokens` 计量），因此输入区不做五档推理强度；原型里的那一行仅为对齐豆包工作外观，不进入实现。
- 验证（本机，2026-12-26）：
  1. `npx tsc --noEmit` 通过；改动文件 `eslint` 0 error 0 warning；`npm run build` 通过。
  2. 定向 Vitest `tests/unit/ui_chat_home.test.ts` 7 项通过（多选范围顺序、标签四态、切换不丢其它库）。
  3. 结构级视觉验收：生产构建 CSS + 新结构 DOM，390×844 手机与 1280×900 桌面截图（`tmp/hx_*.html`，`output/composer_ia_20261226/hx_*.png`）。实测：首页卡片 366 宽、附件卡 232×56、`＋` 面板 208 宽（主级高 86，二级高 231）、模型面板 286 宽且右缘贴输入区、手机无横向溢出（`overflowX=0`）；未选中复选框不再显示灰勾（`.cmp-check svg{color:inherit}`）。
  4. `tests/e2e/chat_ui_states.spec.ts` 已按新 IA 重写（工具行 3 控件、附件轨道在卡外、`＋` 面板两项无分组标题、二级为面板内替换且只存在一个浮窗、模型面板含「添加模型」且跳 `/ai-services`、右缘贴边），需真实实例，留给 CI。
- 回归与收敛（同轮补做）：
  1. 文件类型块最初直写色值（`#d5342b` / `#1c4fc2` / `#16794a` / `#c25e12` / `#fff`），被既有 `tests/unit/theme_token_guard.test.ts`「color 声明不得直接写色值」拦下——这正是新组件触碰既有令牌体系的典型位置，已全部改为 `--color-text-danger / -info / -success / -warning / --color-text-on-accent`，守卫 24 项转绿。
  2. 会话页原 `resolveChatKbLabel`（`chat_page.ts`）与新 `resolveKbLabel`（`chat_home.ts`）是同一件事的两套实现，前者已无调用点，删除并同步精简 `ui_chat_page.test.ts`，避免标签语义双份漂移。
  3. 两个已无调用点的能力函数 `isAttachableDocument`、`toggleAttachmentSelection`（对应「挑历史已索引资料」入口）按用户要求删除，连同其单测；`HomeDocumentOption`、`MAX_HOME_ATTACHMENTS` 仍被页面与 handoff 回填使用，保留。当前附件唯一来源是本次上传。
  4. 定向回归全绿：`theme_token_guard`(24) / `ui_theme_tokens`(4) / `security_regression_scan` / `brand_copy_guard` / `ui_feedback_contract`(16) / `chat_client`(4) / `ui_chat_page`(7) / `ui_chat_home`(7)；`tsc`、`eslint`、`npm run build` 通过。
- 未执行 / 已知限制：本机无 DB/Redis，无法起登录态实例，上传、解析轮询、模型切换三条真实链路**未在浏览器里跑通**，只做了契约对接与类型/构建验证；桌面会话输入卡仍固定 158px 高。

## 6.36 浮窗定位修正与「模型名只认接口数据」（2026-12-26）

- 问题（用户三次就同一处提意见）：浮窗此前以输入卡为定位容器（`bottom: calc(100% + 8px)` + `left/right: 12px`），结果面板悬在输入卡顶边之上、离触发控件 30–68px，右缘也只能靠固定数值近似，桌面/会话页两套内边距下各差 8–23px。
- 修正：把两个浮窗的 DOM 从「输入卡直接子节点」移入 `.chat-toolbar` 内部（`home_client.tsx` / `chat_client.tsx`），`.chat-toolbar` 置 `position: relative`，成为唯一锚点；`.cmp-pop { left: var(--cmp-pad-x); bottom: calc(100% - 4px) }`、`.cmp-pop.is-model { right: var(--cmp-pad-x) }`。四套工具行内边距各自声明 `--cmp-pad-x`（首页桌面 16 / 首页手机 8 / 会话页桌面 23 / 会话页手机 8），删除会话页旧覆盖 `.composer-float .cmp-pop{left:0}`。
- 实测（390×844 / 1280×860）：模型面板右缘与发送按钮右缘**完全对齐（差 0px）**，底部距模型胶囊上沿 6px（手机）/ 11px（桌面）；`＋` 面板左缘对齐 `＋` 按钮，底部同距。此前为 8px 横向偏差 + 33px 纵向悬空。
- e2e 断言同步改写口径：不再用「距视口右缘 ≤16」（该口径在桌面居中布局下必然失败），改为「面板右缘 − 发送按钮右缘 ≤2」「面板底 − 胶囊顶 ∈ [−1, 12]」，`＋` 面板对齐 `＋` 按钮左缘。
- 模型名数据源：验收台与实现均不得写死模型名。输入区只渲染 `GET /api/v1/models` 里 `model_type==='chat'` 的启用项，当前账号没有任何 chat 模型时，胶囊显示「未配置模型」、面板显示「还没有可用模型 + 去添加模型」。截图数据源改为 `tmp/harness_models.json`（由真实接口导出；文件缺失或为空即空态），此前截图里的「豆包 2.2 Turbo」等名称属**渲染脚本编造，不是项目数据**，已删除。生产站点 `GET /api/v1/models` 需要登录态（未登录 401），本次未能取到该账号的真实模型列表，故本轮所有截图均为**空态**，不做任何虚构列表。
- 品牌标识：验收台此前自绘的蓝色方块 R 已替换为项目真实 `BrandLogo`（`src/components/icons.tsx`，三段 path + 两条渐变），侧栏 28px、首页 62px 与实现同源；站点配置 `GET /api/v1/site-config` 返回 `logo_url = /assets/logo/default_logo.svg` 即走该组件，故默认视觉就是这枚渐变标 + 站名。
- 验证：`tsc` / `eslint` 通过、`npm run build` 通过；定向 Vitest `ui_chat_home` / `theme_token_guard` / `ui_chat_page` 共 36 项通过；`npm run build` 产物 CSS 重出验收台后 22 张逐状态截图（`output/composer_states_20261226/`），面板位置为构建后实测值。

## 6.37 ＋ 面板对齐豆包样式、保留「添加模型」入口（2026-12-26）

- ＋ 主级面板按豆包实拍对齐：顶部新增一行说明「添加」（`.cmp-pop-caption`，12px、文字次要色、与条目左文对齐）；面板内边距 6→8、圆角 12→14、条目高 36→40、条目内边距 8→10、字号 13→13.5、图标与文字间距 8→10。知识库列表（二级）内部不加分组标题与分割线，保持既有口径。
- 豆包面板里的「我的作品库」与底部「搜索…」两项**没有实现**：项目没有作品库概念，也没有在 ＋ 面板内检索资料的能力，按「没有就没有」不铺空壳控件。
- 模型面板底部「添加模型 ↗ → /ai-services」与空态「去添加模型」入口**保留**（本轮曾一度删除，用户明确要求恢复：模型列表态需要这个出口，与豆包面板底部出入口的位置一致）。
- 截图数据源说明：`tmp/harness_models.json` 中的三条名称由脚本从 `src/lib/ui/ai_services.ts` 的**服务商预设** `{ type: 'chat', name }` 提取（deepseek-flash / qwen4-max / qwen3.7-plus），仅用于验证列表布局；实际显示以 `GET /api/v1/models` 返回为准，代码与组件内不写死任何模型名。
- 验证：`tsc` / `eslint` 通过、`npm run build` 通过；定向 Vitest `ui_chat_home` / `theme_token_guard` / `ui_feedback_contract` 45 项通过；e2e 断言同步（＋ 面板顶部说明等于「添加」、模型面板「添加模型」跳 `/ai-services`、面板右缘对齐发送按钮、底部贴胶囊上沿）。

## 6.38 模型面板补「推理强度」并接通请求链路（2026-12-26）

- 背景：豆包模型面板底部有「推理强度 高 ›」一行，本项目此前判定为"没有字段就不做"，用户连续追问后确认**要有**，故本轮改为真实落地而不是只画一行。
- 档位：只给 **低 / 中 / 高（low / medium / high）**，默认「高」。上游 OpenAI 兼容接口的 `reasoning_effort` 只有这三个合法值；豆包五档里的「极高 / 最高」在本项目没有对应的请求值，按「没有就没有」不摆选了也不生效的伪档位。
- 数据层：`chat_runs` 新增 nullable `reasoning_effort varchar(12)` + check 约束（迁移 `0014_chat_runs_reasoning_effort.sql`，手写最小 DDL，不引入历史表的重复建表）；随 run 落库，**重试沿用源 run 的档位**，幂等 `requestHash` 纳入该字段（同问题不同档位不算同一次请求）。
- 请求链：`parseCreateRunBody` 接受可选 `reasoning_effort` → `createChatRun` / `reserveRun` 落列 → `startPreparedRun` → `ModelGateway.streamChat({ reasoningEffort })` → `streamChatCompletion` → `buildStreamingRequestBody` **条件追加** `reasoning_effort`（不选则不传，保持原行为）。
- 兼容自愈：服务商不认这个字段时会回 400/422。此时**去掉字段重试一次**，让整轮对话照常完成（本次回答不带档位），避免一个可选开关把请求打死。
- 前端：模型面板在「模型列表 → 分隔线」之后新增一行「推理强度 {当前档} ›」（`brain` 图标 + 尾部档位 + `chevron-right`），点击在**该行上方**浮出右侧小卡（宽 148、右对齐面板内边距、选中项加粗 + ✓），展开时该行保持可见并高亮。选择结果写 `localStorage['ragbase.reasoning_effort']`，发送时随 `POST /api/v1/chat/sessions/{id}/runs` 一并提交。
- 空态：没有可用模型时面板只显示「还没有可用模型 + 去添加模型」，**不渲染**推理强度行（没有模型就没有可调的东西）。
- 验证：`tsc` 通过；`npm run build` 通过；定向 Vitest `chat_client`(6，含新增「只在选了档位时才带 `reasoning_effort`」「上游 400 时去字段重试一次并成功」) / `ui_reasoning`(5) / `ui_chat_home` / `ui_chat_page` 共 51 项通过；视觉验收台重出 28 张逐状态截图（`output/composer_states_20261226/`），`st12_model` 为推理强度行默认态、`st12b_model_effort` 为三档展开态，模型面板右缘与发送按钮差 0px、底部距胶囊 6px（手机）/ 11px（桌面）。
- 仍未闭环：本机无 DB/Redis，档位落库与真实上游 400 自愈只有单测覆盖，未在登录态实例里跑真流量；档位是否需要在回答气泡/运行详情里回显，尚未定。

## 6.39 推理强度改为豆包同款五档、浮层贴该行上方（2026-12-26）

- 更正：6.38 只给了低/中/高，判定依据是「上游只认这三档」。用户以豆包实拍（低/中/高/极高/最高）指出遗漏，本轮改为**五档全给**，不再按档位数做产品裁剪。
- 档位与落库：`REASONING_EFFORTS = low | medium | high | xhigh | max`（迁移 0014 的 check 约束同步扩到五值，该迁移尚未在任何库执行过，直接修正原文件而不是叠加 0015）。用户选的档位**原样落库**，不悄悄改写用户的选择。
- 下发收敛：OpenAI 兼容的 `reasoning_effort` 只有 low/medium/high，故 `toWireReasoningEffort()` 把「极高 / 最高」收敛成 `high` 再发；其余三档原样透传。**不传**一个上游会拒绝的值，也不在界面上假装这两个档位在当前服务商有独立效果——档位提示（`title`）写明「当前服务商按『高』发送」。
- 浮层几何：改为紧贴「推理强度」行**上方**展开（`.cmp-effort-wrap{position:relative}` + `.cmp-effort-pop{bottom:calc(100% + 4px); left:0; width:152px}`），行高 38、五档共需 202px；展开时该行灰底高亮保持可见，档位尾部同步显示当前选择。上一版用面板底部像素偏移定位，包含块不是面板而是工具行，导致高度和位置都算错、第五档被裁——本轮改成以行为锚点，不再依赖面板高度。
- 空态不变：没有可用模型时只有「还没有可用模型 + 去添加模型」，不渲染推理强度行。
- 验证：`tsc` 通过、`npm run build` 通过；定向 Vitest `ui_reasoning`(6) / `chat_client`(6) / `ui_chat_home` / `ui_chat_page` 共 52 项通过（含「极高/最高 下发为 high」与「五档标签顺序」两处断言）；e2e 新增「推理强度行存在 + 展开为五档 + 浮层贴该行上方 ≤6px」；验收台重出 29 个状态，`st12_model` / `st12b_model_effort`（浅色默认 / 五档展开）、`st24_dark_model` / `st24b_dark_model_effort`（深色默认 / 五档展开）。

## 6.40 面板底部顺序：添加模型在推理强度之上（2026-12-26）

- 顺序改为与豆包一致：模型列表 → 分隔线 → **添加模型 ↗** → **推理强度 {档} ›**（推理强度是面板最底一行）。
- 浮层几何随之调整：仍以「推理强度」行为锚点向上展开（`bottom: calc(100% + 4px)`），宽度改为铺满面板内容区（`left:0; right:0`）。此前窄卡（152px）只盖住左半边，右侧的「添加模型」↗ 图标会露在浮层外，形成半个孤零零的图标；铺满后浮层下的内容被完整遮住，没有残影。
- 验收台修正：`tmp/build_home_harness.py` 的 `model_pop()` 之前把推理强度拼在添加模型之前，与组件顺序相反，截图因此误导。已按组件顺序重拼并重出全部状态图（29 张）。
- 验证：`tsc` 通过、`npm run build` 通过、定向 Vitest 12 项通过；`st12_model` / `st12b_model_effort` / `st24b_dark_model_effort` 三张确认顺序与遮挡均符合预期。

## 6.41 选择模型浮窗以已验收原型为唯一基准（2026-12-26）

- 基准变更：`docs/prototype/mobile_composer/composer_attachment_cards.html`（第 114–153 行样式、第 476–512 行结构）是这一处**唯一基准**。此前 6.35–6.40 按豆包截图临时推断参数，导致同一处被反复修正（顺序、宽度、行高各返工一次），本节起一律照原型取值，不再凭截图重推。
- 结构（照原型）：`选择模型` 说明 → 模型条目 → **添加模型 ↗** → 分割线 → **推理强度 {档} ›**。撤销 6.40 里「分割线放在模型列表之后」的排法。
- 面板几何（照原型 `.pop.right` / `.menu-item` / `.pop-cap`）：宽 286、`padding: 6px`、`border-radius: 12px`、阴影 `0 18px 44px rgba(23,32,51,.16), 0 2px 6px rgba(23,32,51,.06)`；条目 `height: 36px`、`border-radius: 9px`、`font-size: 13px`、`padding: 0 8px`、图标 15、勾 13 且只在选中时出现；说明行 `font-size: 11.5px / 600 / padding 4px 8px 6px`；分割线 `margin: 5px 4px`。
- 推理强度浮层（照原型 `.effort-pop` / `.effort-item`）：宽 **136**、`padding: 4px`、`border-radius: 12px`、**无描边** + 双层阴影、左对齐面板左缘、底边贴在推理强度行上方；档位行高 **40**、字号 **15**、选中只显示末尾勾（不改字重字色）。
- 深色适配（原型只有浅色）：`[data-theme='dark'] .cmp-effort-pop` 补 1px 描边，否则浮层与面板同色糊成一片。浅色仍按原型无描边。
- 保留的偏差（待定）：＋ 面板条目仍是 40 高 / 13.5 号字（6.37 按豆包实拍调的），与本节模型面板的 36 / 13 相差 4px；原型里两面板同为 36。是否把 ＋ 面板一并回落到 36，等用户确认，未擅自改。
- 验证：`tsc` 通过、`npm run build` 通过；定向 Vitest 52 项（`ui_chat_home` / `ui_chat_page` / `theme_token_guard` / `ui_feedback_contract`）+ 12 项（`ui_reasoning` / `chat_client`）通过；截图 `st12_model`（顺序与 36 高条目）、`st12b_model_effort`（136 宽五档浮层）、`st24b_dark_model_effort`（深色描边）。

- 图标更正（6.41 补）：推理强度行此前用的是 `brain`，原型 `.effort-entry` 用的是小圆心 + 八向光芒的图标。已在 `src/components/icons.tsx` 新增 `sun-burst`（路径照原型，1.8 描边沿用 Icon 组件默认），替换推理强度行；不与主题切换的 `sun` 共用一个名字（同形不同义）。

## 6.42 体系复查：推理强度这一轮改动的破坏面（2026-12-26）

按体系逐层核对 6.38–6.41 的改动，结论是**两处真实破坏（已修）+ 一处体系分裂（待决策）**，其余为纯增量。

### 已修的破坏

1. **数据库迁移体系（致命，会被静默跳过）**：0014 在 `meta/_journal.json` 里的 `when` 是 `1798264651935`，比 0013 的 `1798310400000` 小 12.7 小时。Drizzle 的 migrator 只执行 `created_at` 大于库中最后一条记录的迁移，而 0013 早已应用 —— 于是 0014 会被判为"过期条目"**直接跳过**，`reasoning_effort` 列根本不会建出来；而新代码的 `INSERT ... reasoning_effort` 会报 `column does not exist`，对话功能整体 500。
   - 修复：0014 的 `when` 改为 `1798310400001`；0014 的 SQL 改为幂等（`ADD COLUMN IF NOT EXISTS` + `DO $$ ... pg_constraint ... $$`），这样已经跑过旧版 0014 的库重跑不会因重复列/重复约束失败。
   - 补 `0015_reasoning_effort_five_tiers.sql`：`DROP CONSTRAINT IF EXISTS` + 重建为五值，兜住"已应用三值约束"的库（Drizzle 不会因为改了 0014 文件内容而重跑它）。
   - 加守卫 `tests/unit/db_migration_order.test.ts`（3 项）：`when` 严格递增、`idx` 连续、journal 条目与 `.sql` 文件一一对应。这条守卫就是为防这类倒挂再次发生。

2. **设计令牌体系（视觉，深色主题）**：`6.41` 把原型里的字面阴影 `0 18px 44px rgba(23,32,51,.16), 0 2px 6px rgba(23,32,51,.06)` 直接写进 `.cmp-pop.is-model` 和 `.cmp-effort-pop`，绕过了 `--shadow-elevated`。该令牌在 `:root[data-theme='dark']` 下被重定义为 `0 8px 32px rgba(0,0,0,.4)`，字面值不会跟着换 —— 深色主题下这两个浮层会挂着浅色阴影。
   - 修复：两处都改用 `var(--shadow-elevated)`。与原型视觉差是 6px 模糊、0.02 透明度，肉眼不可分；原型本身是单主题静态页才写字面色值，多主题项目必须走令牌。

### 待决策的体系分裂

- `.cmp-item` 基础行高 40，`.cmp-pop.is-model .cmp-item` 覆盖成 36（照原型），而 ＋ 面板仍吃基础的 40（6.37 按豆包实拍调的）。同一组件族出现两套条目高度；原型里两个面板同为 36。未擅自统一，等用户定：把 ＋ 面板回落到 36（全站一致），还是把模型面板抬到 40（跟豆包实拍）。

### 核对过、未受影响的体系

- 图标体系：新增 `sun-burst` 符合 `Icon` 约定（24 viewBox / `currentColor` / 1.8 描边 / 路径数组），只被推理强度行引用。
- 领域枚举与下发出口：`REASONING_EFFORTS` 五值，`toWireReasoningEffort` 是唯一收敛点；全仓 grep 确认 `reasoning_effort` 只在 `chat_client.ts` 拼接一次，没有第二处把界面档位直接下发给服务商。
- API 契约：`reasoning_effort` 为可选字段，不选时请求体完全不含该键（单测断言）；400/422 去字段重试一次。
- 前端状态：首页与会话页共用同一 localStorage key，会话页 `useCallback` 依赖已含档位。
- 验证：`tsc` / `eslint` / `npm run build` 通过；定向 Vitest 34 项（`model_validation` / `chat_validation` / `ui_chat_home` / `ui_chat_page` / `ui_reasoning` / `chat_client` / `db_migration_order`）+ 48 项（主题令牌、品牌文案、提示契约、安全回归、迁移顺序）全绿。e2e 需真实实例，本轮未跑，交 CI。

- 条目高度定案（6.42 待决项）：采纳「抬到 40」，删除 `.cmp-pop.is-model .cmp-item` 的 36/9/13 覆盖，整族条目回落 `.cmp-item` 基础值（40 高 / 10 圆角 / 13.5 号字 / 8 内边距），与 ＋ 面板一致；原型里的 36 是单面板原型值，不适用于同组件族的两个面板。面板级几何（286 宽 / padding 6 / 圆角 12 / 说明行 11.5）与推理强度浮层（136 / 40 行高 / 15 号字 / 无描边 + 令牌阴影）保持 6.41 取值。

## 6.43 发布基准决策：A 路径（develop 直接出包）（2026-12-26）

- 决策：本日发布采用 A 路径——在生产主机上从 `develop` 的 `b59b476` 出包，不经 `main` 合并。理由：`main` 仍停在初始提交（`43716b1`），`develop` 已领先 119 个提交，走 B 路径等于一次性把 119 个提交合进 `main`，与本仓库实际发布惯例不符。
- 发布摘要与执行/冒烟/回滚清单见 `docs/release_20261226.md`。
- 执行主体：AI 只做本地 `--dry-run` 与摘要，生产执行由项目负责人在 `/opt/ragbase` 主机完成（`docs/ci_cd_and_release_standard.md` 第 3 条、`scripts/deploy_release.sh` usage 的同一条约束）。当前执行机是沙箱，无 `/opt/ragbase`、无 systemd，无法切链或重启服务。

## 6.44 侧栏折叠按钮与移动端抽屉定案（方案 1，2026-12-26）

- 实测基准（1920×993 现网）：豆包折叠按钮在**主内容区左上角**（约 x=29 / y=22），折叠后侧栏宽度归零、不留图标轨，aria 在「收起侧栏 / 显示侧栏」间翻转；Kimi 折叠按钮在**侧栏内品牌行右端**（侧栏 240，按钮约 x=208），折叠后侧栏同样归零、按钮跳到窗口左上（约 x=18）；Qwen 未登录首页不渲染侧栏（仅新建对话 / Select Model / 登录 / 注册），登录态形态与 Kimi 同型（公开截图佐证）。
- 定案（方案 1，混合路线）：按钮位置学 Kimi / Qwen（侧栏品牌行右端），折叠结果学 Ant / Carbon（64px 常驻图标轨，导航不失效），配 `Ctrl/⌘+B`；折叠前后使用同一枚 `#i-panel-left` 图标，不换图形，双态只靠 `aria-label` / `title` 表达。
- 原型定稿（2026-12-27 收敛）：桌面壳唯一基准为 `docs/prototype/home_replica_optimized.html`（补 `Ctrl/⌘+B`、折叠状态持久化 `ragbase.home.prototype.v2`、按钮 `title` 提示；移动端唤出按钮从 fixed 悬浮卡片改为主区 `.mobile-head` 内的静态图标按钮 44×44、无边框无阴影、hover 淡底，对齐 Qwen「对话面板头部菜单按钮」形态）。旧版 `home_replica.html` 已移入 `docs/prototype/archive/` 作为历史证据，不再同步、不再作为实现依据；原型索引见 `docs/prototype/README.md`。
- 定向验证（Playwright，`tmp/verify_collapse.mjs`）：初版 260→64、图标仍 `#i-panel-left`、`aria-label=展开侧边栏`、按钮在轨内 (16,54) 可见、`localStorage={"collapsed":true}`、刷新后仍 64；优化版 260→64、按钮 (16,88)、记忆含 `siderWidth/reasoning`；390 视口 `.mobile-head` display:flex 高 52、按钮 static / 无边框 / 无阴影且位于 main 内 (8,8)，点击抽屉 280（x=0）、遮罩 `rgba(15,20,30,0.45)`，点遮罩后 x=-280 且遮罩消失；两版 pageerror 均为 0。
- 发布：初版 `app_17mqzd91fcp`、优化版 `app_17mqwfdfpc7`，两个 release 均 `finished`。

## 6.45 侧栏按生产实现还原（作废 6.44 的移动端抽屉方案，2026-12-26）

- 触发：用户判定「仔细还原 HTML，目前左侧侧边栏功能和图标都不对」——上一轮按「企业常规」加的增强恰是线上没有的。基准改回唯一来源：`src/components/shell/app_shell.tsx` + `src/app/globals.css`（225–789）+ `src/components/icons.tsx`。
- 删除（线上不存在）：侧栏搜索框与其 `T` 快捷键、`/` 聚焦搜索、置顶分组、会话行 hover 更多菜单、侧栏宽度拖拽 resizer 与 `--sb-w-min/--sb-w-max`、`≤720px` 抽屉与 `.mobile-head` 唤出按钮、三档断点（721–980 / ≤720）改为生产的单一 `@media (max-width:980px)`。
- 功能项回到两项：知识库 `/knowledge-bases`（`book-open`）、模型服务 `/ai-services`（`key`）；账户菜单七项照 `menuItems`：通用设置 / 用量统计 / 长期记忆 / 数据与备份 / 关于 / 退出全部设备 / 退出登录（admin 的「站点配置」不渲染）。
- 图标修正：`i-book-open` 原用 lucide `brain` 双瓣路径（错误来源），改为生产 `book-open` 翻书两段 path；`Icon` 规格统一 viewBox 24 / `stroke-width 1.8` / round cap·join，尺寸由调用点给（导航 16、折叠 18、会话行 24）。
- 几何实测（1440×900，Playwright `tmp/verify_sidebar_restore.mjs`）：侧栏 260 / padding `4 16 16`；`.sidebar-top` 56 / gap 14 / padding `8 0 0`；logo 32 圆角 8；brand 18px/700；折叠按钮 32×32 圆角 8 描边 1；新建对话高 40 圆角 10 / 13.5px；导航项高 40 圆角 8 / 14px / 图标 16；`.recent-wrap` 上距 27；会话行高 32 圆角 7 / 12.5px、图标槽 28 内 svg 24；账户卡 54 圆角 10 / padding `0 12 0 20` / gap 15 / 头像 36。
- 窄屏：`≤980px` 常驻 64 图标轨（`.recent-wrap` 隐藏、`.rail-logout` 40×40 圆角 11 danger 出现），点折叠按钮 `.mobile-expanded` 覆盖 260 + `.scrim.is-on` 遮罩；390 视口同为 64 轨。三档视口 pageerror 均为 0。
- 修复两处自查缺陷：删除 `<main>` 内残留 `.mobile-head`（含已失效 `#mobileToggle`）；补回 `.scrim` 基础样式（随旧 CSS 段被误删）与 `.recent-empty[hidden]{display:none}`（空态与列表同时在渲染）。
- 发布：优化版 `app_17mqwfdfpc7`（release `7723549717723909114`）、初版 `app_17mqzd91fcp`（release `7723549661327543257`，同步 `book-open` 图标），均 `finished`。

## 6.46 侧栏改为 Kimi 式「宽度归零隐藏」多端形态（2026-12-26）

- 决策变更：6.45 的「折叠为 64px 图标轨」到此作废。依据 `docs/mobile_ia_evidence_20261226.md` 的第 7、8 节实测——Kimi 桌面侧栏 240px，收起后宽度归零、不留图标轨，折叠键从侧栏右上角落回窗口左上；手机端导航默认不占布局，左上角触发覆盖抽屉 + 全屏遮罩，抽屉内右上角保留收起键。RagBase 采用同一套形态，侧栏宽度沿用设计令牌 260px。
- 桌面（>980px）：展开 260 / 主区 1180；点品牌行右端的折叠键后 `.sidebar.is-hidden` 生效，宽度、`min-width`、`padding`、右边框全部归零，主区铺满 1440；`.sb-reveal` 在 (16,20) 出现 32×32 还原键（同图标 `#i-panel-left`，`aria-label=展开侧边栏`）。
- 窄屏（≤980px）：`.sidebar` 改 `position: fixed` + `translateX(-100%)`，默认 `x=-260` 不占布局（主区 900 全宽），`.sb-reveal` 常驻 (16,10)；点开后 `x=0`、`.scrim.is-on` 全屏遮罩、还原键隐藏，抽屉内品牌行右端按钮转为「收起导航」；四个出口全部可用——收起键、遮罩、ESC、点导航/新建/会话项自动收起。
- 状态与记忆：`localStorage['ragbase.home.prototype.v2'].collapsed` 只记桌面隐藏态，刷新保持；窄屏抽屉是临时态，跨断点切换时归零；`Ctrl/⌘+B` 桌面切隐藏、窄屏切抽屉。
- 实测（Playwright `tmp/verify_kimi_hide.mjs`）：桌面 260→0（主区 260→0 起点、宽 1180→1440）、还原键 (16,20,32,32)、刷新仍隐藏、Ctrl+B 双态往返正确；900 视口默认 `x=-260` / 还原键 (16,10) / 主区 900，开抽屉 `x=0` + 遮罩，收起键 / 导航项 / 遮罩三种关闭均复位；390 视口同型，抽屉 260 覆盖、右缘余 130 可点遮罩；三档 pageerror 均为 0。
- 实现改写：`tmp/apply_kimi_hide.py`（锚点唯一性断言 + 区间替换）删掉整段 64 轨 CSS 与 `--sb-rail-w`，新增 `.sidebar.is-hidden` / `.sb-reveal` / 窄屏抽屉段，新增 `#revealBtn` 与 `appEl`、`revealBtn` 引用；顺带修掉 `</script>    </script>` 双闭合与重复的「＋ 面板」注释。抽屉展开类挂到 `.app`（`.app.mobile-expanded`），避免只挂 `.sidebar` 时 `transform` 不生效。
- 发布：`docs/prototype/home_replica_optimized.html` → `app_17mqwfdfpc7`（release `7723557021300149426`，`finished`）。生产代码 `src/components/shell/app_shell.tsx` 仍是 6.45 的 64 轨实现，本次只改原型，未动仓库代码。

## 6.47 折叠键从侧栏迁到主内容区、改三条横线（2026-12-26）

- 用户定案：侧栏内不承载折叠键；主内容区左上角常驻一颗**三条横线**按钮，桌面与移动端同一颗；形态参考用户提供的 `cloud.fastgpt.cn` 手机截图（左上角无边框汉堡图标）。
- 桌面（>980px）：按钮放在 `<main>` 内的 `.page-topbar`（absolute，`left:16px / top:20px`），随主区移动——侧栏展开时落在主区左上 (276,20)，收起后随主区回到窗口左上 (16,20)；`.sidebar-top` 因按钮移除不再有 `margin-left:auto` 的尾巴，品牌行缩到 logo + 名称。
- 窄屏（≤980px）：按钮贴顶 (12,8) 常驻，导航默认归零；点按钮开覆盖抽屉 260 + 全屏遮罩，抽屉打开期间按钮 `visibility:hidden`（遮罩与抽屉同层覆盖，收起出口为遮罩、ESC、点导航项）——与 6.46 的四个出口相比少了「抽屉内收起键」，这是本次要求的直接结果。
- 图标：生产 `src/components/icons.tsx` 无 `menu`，按同一规格新增 symbol `i-menu`（viewBox 24 / `stroke-width 1.8` / round cap·join，三段 `M4 6h16`、`M4 12h16`、`M4 18h16`），渲染 20×20；按钮命中区 32×32、透明底、无边框、hover 淡底，文本色随主题。
- 实测（Playwright `tmp/verify_main_toggle.mjs`）：桌面展开 sb=260 / 按钮 (276,20) / 主区起点 260；收起 sb=0 / 按钮 (16,20) / 主区 1440；再点恢复 260；`.sidebar-collapse` 与 `#collapseBtn` 节点数为 0；900 与 390 视口按钮 (12,8)、抽屉开时按钮 hidden、点遮罩复位；三档 pageerror 均为 0。
- 改写脚本：`tmp/apply_main_toggle.py`（锚点唯一性断言）；发布 `app_17mqwfdfpc7`。生产代码未同步，仓库侧仍是 6.45 的 64 轨 + 侧栏内折叠键。

## 6.48 主内容区底色改为纯白（与原型的线上同款灰底分叉，2026-12-26）

- 起因：用户反馈「主区域颜色怎么变灰了，之前是白色」。实测为令牌既定值而非回归——`--color-bg: #eef1f5`，`before_sidebar_restore` / `before_kimi_hide` / `before_main_toggle` 三份备份同值，与生产 `src/app/globals.css:26`、`.chat-page`（第 2019 行）一致；观感变化来自侧栏收起后灰底面积扩大、白只剩输入卡。
- 用户据此要求改白，执行：`.chat-page { background: var(--color-surface) }`（原 `transparent`，即吃 `body` 的 `--color-bg`）。`body` 仍为 `--color-bg`，供侧栏外的滚动溢出区使用。
- 实测（Playwright `tmp/verify_white_main.mjs`）：1440 展开 / 1440 收起 / 390 三态 `main` 计算色均为 `rgb(255,255,255)`；侧栏 `rgb(255,255,255)`，两者靠 `.sidebar` 的 1px `rgba(24,33,50,.13)` 描边区分；输入卡另靠描边与阴影浮起；三态 pageerror 均为 0。
- 与线上差异（明确记录）：生产 `.chat-page` 仍取 `--color-bg` 灰底，本次只改原型。若要线上一致，需同步 `globals.css` 的 `.chat-page` 背景。
- 发布：`app_17mqwfdfpc7`。

## 6.49 灰色背景语义收敛：灰只给禁用态（2026-12-26）

- 扫描口径：解析 `src/app/globals.css`（20,325 行）中所有 `background` / `background-color` 引用灰令牌的规则，按选择器归类。结果：`--color-surface-low #f6f8fb` 155 处、`--color-bg #eef1f5` 100 处、`--color-surface-high rgba(24,33,50,.055)` 16 处、`--color-surface-control #f1f3f5` 7 处、`--color-surface-pressed` 1 处、`--color-disabled-bg #f2f4f7` 7 处。
- 分类结论：① 页面级大面（body/.main/.chat-page/.auth-page 等 100 处中的绝大多数）→ 保留为页面底色，原型主区已按 6.48 改白；② hover/pressed 反馈（surface-low/high 的多数，如 `.nav-item:hover`、`.chat-tool:hover`、`.recent-item:hover`）→ 属于交互反馈，保留但统一到最浅一档；③ **常态可交互控件的灰底 → 必须改白 + 描边**；④ 禁用态 → 唯一允许灰底的位置。
- 本轮改到的「③ 常态控件」：`.chat-model-pill`（模型胶囊，原 `--color-surface-high` 灰底）→ `--color-surface` 白底 + 1px `--color-border`，hover 走 `--color-surface-low`，`.is-empty` 同步改白；`.chat-send`（发送按钮，原 `--color-bg` 页面灰）→ 未就绪态显式取 `--color-disabled-bg` / `--color-disabled-text` / `--color-disabled-border`，`.ready` 品牌蓝 + 透明描边；`.control`（表单控件，原 `--color-surface-control` 灰底）→ `--color-surface`，保留既有 1px 描边。
- 令牌缺失修正：原型 `:root` 早前未复制 `--color-disabled-*` 三枚令牌，导致改后发送按钮取到 currentColor 与透明底；已补 `#f2f4f7` / `#e4e7ec` / `#667085`（与生产浅色同值）。
- 实测（Playwright `tmp/verify_grey.mjs`，1440×900）：禁用态发送按钮 `rgb(242,244,247)` + 文字 `rgb(102,112,133)` + 描边 `rgb(228,231,236)`；输入文字后转 `rgb(28,79,194)` + 白字 + 无描边；模型胶囊常态 `rgb(255,255,255)` + 描边 `rgba(24,33,50,0.13)`，打开态 `rgb(246,248,251)`；主区 `rgb(255,255,255)`；pageerror 0。
- 生产 CSS：`npx next build` 通过（NODE_OPTIONS=--max-old-space-size=2048，路由表正常产出）。改动已落本地 `src/app/globals.css`，**未提交、未推送**。
- 脚本：`tmp/apply_grey_semantics.py`（锚点唯一性断言，同时改 CSS 与原型）；备份 `tmp/globals.before_grey_semantics.css`、`tmp/home_replica_optimized.before_grey_semantics.html`。

## 6.50 输入区模型选择框去边框（裸文字 + 箭头，2026-12-26）

- 用户要求：输入框内的模型选择框不要方框边框。承接 6.49（该控件已由灰底改白底 + 描边），本轮进一步去掉描边与底色。
- 落改：生产 `src/app/globals.css` 的 `.chat-model-pill` → `border: 0` + `background: transparent`，`.chat-model-pill.is-empty` 同步透明；hover 仅保留 `--color-surface-low` 淡底作为反馈（唯一残留灰度，且只在指针悬停时出现）；原型 `docs/prototype/home_replica_optimized.html` 同改，`.chat-model-pill.is-open` 去掉 `border-color`。
- 实测（Playwright，1440×900）：胶囊计算样式 `background rgba(0,0,0,0)` / `border-width 0px`，展开态 `rgb(246,248,251)`；发送按钮禁用 `rgb(242,244,247)`、可用 `rgb(28,79,194)` 未受影响；主区 `rgb(255,255,255)`；pageerror 0。
- 发布：`app_17mqwfdfpc7`。生产 CSS 仍未提交、未推送。

## 6.51 侧栏收起形态落到生产：宽度归零 + 主区常驻折叠键（2026-12-26）

- 范围：把 6.45–6.50 在原型上验收过的形态同步进生产代码（`src/app/globals.css`、`src/components/shell/app_shell.tsx`、`src/components/icons.tsx`），并同步守卫测试与基线脚本。
- 收起语义（桌面）：删除原 `.sidebar.collapsed` 的 64px 图标轨整段，改为 `.sidebar.is-hidden` 宽度/内边距/右边框全部归零，子元素 `min-width: calc(var(--da-sidebar-width) - 32px)` 防挤压；aside 的类名由 `collapsed` 改为 `is-hidden`。
- 收起语义（≤980px）：删除 `:not(.mobile-expanded)` 的 64 轨整段，改为 `transform: translateX(-100%)` + `pointer-events: none`（不占布局）；`.main` 撤掉 `max-width: calc(100% - 64px) / margin-left: 64px` 的留位。窄屏块内再把 `.sidebar.is-hidden` 中和回 260，避免「桌面收起后进窄屏开抽屉」时抽屉宽度被压成 0。
- 折叠键位置：主区新增 `.page-topbar`（absolute，桌面 `left:16px / top:20px`，窄屏 `12px / 8px`）与 `.sb-toggle`（32×32、透明、无边框、hover 淡底），图标换三条横线；`icons.tsx` 新增 `menu: ['M4 6h16','M4 12h16','M4 18h16']`。
- 抽屉内收起键：`.sidebar-collapse` 基础 `display: none`（桌面不渲染），仅 `.sidebar.mobile-expanded` 下 `display: inline-flex`（34×34），图标保持 `panel-left`——按用户定案「还原之前那颗面板图标」，不与主区三横线重复语义。
- 可访问性与交互：抽屉打开时 aside 取 `role="dialog" aria-modal="true" tabindex={-1}` 并接收焦点，`main` 置 `aria-hidden`，关闭后焦点还给 `.sb-toggle`；新增 `Escape` 关闭与 `Ctrl/⌘+B` 切换（**生产原本两者都没有**，属本轮新增，已在代码注释标注）。
- 实测（`tmp/verify_sidebar_hidden_prod.mjs` + `tmp/verify_narrow_both_state.mjs`，用生产 `globals.css` 直渲染 `.app/.sidebar/.main/.page-topbar` 结构）：1440 展开侧栏 260 / 主区 x=260 w=1180 / 按钮 (276,20) / 侧栏收起键 `display:none`；1440 收起侧栏 0 / 主区 w=1440 / 按钮 (16,20)；900 默认侧栏 x=-260 / 主区 w=900 / 按钮 (12,8) / 收起键不显示，开抽屉侧栏 x=0 w=260 / 收起键可见；390 同型且主区 w=390 无横向溢出；桌面收起态 + 抽屉共存时抽屉仍 260。`#chatPage` 计算色全程 `rgb(255,255,255)`。
- 守卫：`tests/unit/ui_feedback_contract.test.ts` 断言 `.sidebar.is-hidden`/`.page-topbar`/`.sb-toggle` 存在、`.sidebar.collapsed` 不存在、`.sidebar-collapse` 基础 `display:none` 且抽屉内 `inline-flex`、shell 含 `page-topbar`/`is-hidden`/`aria-modal`；`scripts/capture_ui_baseline.ts` 的场景 `shared_sidebar_collapsed` 语义改为归零隐藏，setup 改为点击 `.sb-toggle`。
- 验证：`npx tsc --noEmit`、`npx eslint`（改动文件，零 warning）、`prettier --check`、`vitest run tests/unit/ui_feedback_contract.test.ts`（16/16）、`npx next build` 全部通过。真实登录态截图未跑：本机无 `config/.env.local`、PostgreSQL 与 Redis 均不可用，`next start` 因环境变量校验退出；视觉证据取自生产 CSS 直渲染探针（`output/prod_hidden_*.png`）。

## 6.52 本地整站跑通后的真实验收：主区灰底根因与折叠键让位（2026-12-26）

- 本地启动链路：`embedded-postgres`（临时装，`--no-save`，端口 55432）+ 去 pgvector 的迁移副本（`tmp/migrations_novector`，`halfvec(2048)`→`jsonb`、跳过 HNSW 索引）+ `config/.env.local` 指向本地库 + `NODE_ENV=development npx next start -p 3121`。账号经 `auth.api.signUpEmail/signInEmail` 直接生成（`tmp/seed_user.ts`），绕过 SMTP 与 Redis；`session` cookie 由 Playwright 注入，真实登录态访问 `/`、`/knowledge-bases`。
- 发现的真实缺陷（2 个，均由整站截图暴露、CSS 探针无法发现）：
  1. **主区灰底根因不在 `.chat-page`**：`.main`（774 行）、`.page-shell`（785 行）、`.fg-kb-page`（3367 行）、`.fg-ai-page-shell`（16208 行）各自带 `background: var(--color-bg)`，聊天页因 `.main.chat-main` 被覆盖才显白，业务页全部吃 `#eef1f5`。已统一改为 `var(--color-surface)`；`body`、`.public-page`、`.auth-page` 保持页面级灰。
  2. **折叠键与业务页标题重叠**：`.fg-kb-head` 原 `padding: 22px 28px 12px`，标题从 x=28 起，与 `left:16/32×32` 的折叠键区域重叠。已改 `padding-left: 60px`（16 + 32 + 12），折叠键与「我的知识库」标题同行且不重叠；`.page-header`（`padding: 16px 52px`）本身就避开该区域，未动。
- 实测（Playwright `tmp/shot_real_shell2.mjs`，真实登录态）：1440 首页/知识库页 侧栏 260 / 主区 x=260 w=1180 / 折叠键 (276,20) / `.sidebar-collapse` `display:none`；收起后侧栏 0 / 主区 1440 / 键 (16,20)；900 默认侧栏 x=-260 / 主区 900 / 键 (12,8) / aria-label「打开导航」，抽屉侧栏 x=0 / 键 aria「关闭导航」/ 抽屉内收起键 `display:flex`，`Escape` 关闭后回 x=-260；390 主区 390 无溢出；四组 `main` 计算色全部 `rgb(255,255,255)`；pageerror 全 0。
- 本地环境说明：`config/.env.local` 被改为 `DATABASE_URL=…:55432` 与 `PUBLIC_BASE_URL=http://127.0.0.1:3121`（原文件备份 `tmp/env.local.backup`）；`embedded-postgres` 用 `--no-save` 临时安装，不进入依赖与 lockfile。

## 6.53 生产发布：1019337 上线（2026-12-26）

- 发布内容：6.51（侧栏归零 + 主区折叠键）、6.52（主区统一白底 + 知识库页头让位）全部随 `1019337` 上线。
- 代码同步：本地 `git bundle create develop` → `scp` 到 `/root/ragbase-develop.bundle` → 生产 `/root/ragbase-personal` `git fetch origin` → `git reset --hard origin/develop`（生产 origin 指向该 bundle，非 GitHub）。同步前 HEAD 为 `96cca6c`、落后 45 个提交。
- **生产全量构建在本机不可行（已验证两次）**：`deploy_release.sh` 的 `next build` 在 1.6GB 内存机器上于 TypeScript 类型检查阶段 `FATAL ERROR: Reached heap limit` → `Failed to type check.`（进程被 apport 记录 SIGABRT）。与历史记录「1.6GB 上全量 build 可能中断，曾用本地构建 `.next` 安装」一致。
- 实际执行路径（等价于脚本 `--skip-build`）：生产 `git archive HEAD` 导出干净树到 `releases/20261226T124800Z` → 上传本地干净构建的 `.next`（`BUILD_ID=X-cv_1-zJEkC5KlOv16ol`，与生产解压后一致）→ `npm ci --omit=dev`（303 包，1m）→ `chown ragbase` → **跳过 `db:migrate`**（生产库 `drizzle.__drizzle_migrations` 已 16 条，与代码 16 个迁移文件一致，本次无 schema 变更）→ 先跑 `backup_database.sh`（`database_20261226T124821Z.dump`，`pg_restore --list` 校验通过）→ 原子切 `current` → 重启 web/import/cleanup/backup 四个 unit → 健康检查。
- 另外记录一处操作坑：`npm ci` 首次失败为 `EBADENGINE`（系统 `node v24.19.0 / npm 11.17.0`），项目要求 `node 22.24.0 / npm 10.9.9`；必须 `export PATH=/opt/ragbase-node/bin:$PATH`（systemd 单元里也是该 PATH）后再执行，失败的半成品 release 目录已清理。
- 结果：`/opt/ragbase/current` → `releases/20261226T124800Z`；`ragbase-web`/`-import-worker`/`-cleanup-worker`/`-backup-worker` 全 `active`；`https://ragbase.odopen.top/api/v1/health` → `{"status":"ok","version":"0.1.0"}`。
- 产物级验证（绕过登录态）：生产 `.next/static/chunks/1sgtq1-d6v2gk.css` 含 `.sidebar.is-hidden`；`.page-topbar{z-index:40;display:flex;position:absolute;top:20px;left:16px}` 与窄屏 `{top:8px;left:12px}`；`.fg-kb-head{padding:22px 28px 12px 60px}`；`.main{background:var(--color-surface)}`。
- 待办提示：`/opt` 已用 85%（5.9G 可用），现存 4 个 release 各约 1.1–1.3G（`20261225T173705Z`、`20261225T231309Z`、`20261226T090301Z`、`20261226T124800Z`）。建议保留最近 2 个用于回滚，其余可清理，待用户确认后执行。

## 6.54 移动端首屏验收与 e1a3cc7 上线（2026-12-26）

- 触发：按 390×844 截主要页面首屏时，暴露出两个只在真机视口出现的缺陷，先修再截，避免把带 bug 的画面当交付物。
- 缺陷 1「三横线被页头压住」：窄屏媒体块把页头左内边距写回 14–16px，覆盖了桌面为折叠键留的 60px。`.fg-kb-head`（≤600px）在 390 视口标题起点 x=14，与 (12,8,32,32) 的按钮完全叠印；`.rag-settings-top`（≤820px）同样压住齿轮图标；`.fg-v9-items-header`（≤760px）压住「资料管理」。修法定为统一左让 52px（12+32+8）：`.fg-kb-head` → `14px 14px 8px 52px`、`.rag-settings-top` → `12px 14px 12px 52px`（≤360px 为 `10px 12px 10px 50px`）、`.fg-v9-items-header` → `16px 16px 12px 52px`。模型服务/用量页无需处理，其首行是均分的分段控件，左侧天然留白。
- 缺陷 2「模型服务/用量页仍有灰容器底」：`.fg-cs-page` 与 `.fg-st-scroll` 用的 `--cs-bg` 仍指向 `--color-bg`（#eef1f5），`.fg-cs-usagepage .fg-st-scroll` 另写死 `--color-surface-low`。三处统一收敛到 `--color-surface`，灰只剩分段控件、描边与禁用态。
- 验证：9 个页面（首页、知识库、模型服务、用量、资料管理、设置三页、抽屉态）`overflowX` 全 false、主区 `rgb(255,255,255)`、折叠键盒 (12,8,32,32) 且 `elementFromPoint` 命中自身、`pageerror` 0；`tests/unit/ui_feedback_contract.test.ts` 16/16 通过。
- 发布：`e1a3cc7` 推 `develop` → bundle 同步 → 本地 `next build`（`BUILD_ID=rKsZId3XWX1mktLUVHKQH`，与生产解压一致）→ `releases/20261226T210000Z` + `npm ci --omit=dev`（303 包）→ 迁移 16 = 16 跳过 `db:migrate` → `backup_database.sh`（`database_20261226T130833Z.dump`，`pg_restore --list` 通过）→ 原子切 `current` → 重启四 unit。
- **新坑（可复用）**：切完 `current` 后四个 unit 全部 `status=226/NAMESPACE`，`journalctl` 给出真因 `Failed to set up mount namespacing: /opt/ragbase/releases/<新>/tmp: No such file or directory`。unit 的 `ReadWritePaths` 硬编码了 `/opt/ragbase/current/.next` 与 `/opt/ragbase/current/tmp`，而手工建的 release 目录没有 `tmp/`。补 `mkdir -p <release>/tmp` + `chown ragbase:ragbase` 后重启即 `active`。用 `deploy_release.sh` 走完整流程时该目录由脚本创建，所以历史上没暴露过。
- 顺带清理：删掉最旧两个 release（`20261225T173705Z`、`20261225T231309Z`），`/opt` 由 85%（5.7G 可用）降到 81%（7.2G 可用），保留 `20261226T090301Z` 与 `20261226T124800Z` 作回滚点。
- 产物级验证：生产 `.next/static/chunks/0j26r4tf-3hx5.css` 含 `padding:14px 14px 8px 52px` 与 `--cs-bg:var(--color-surface)`。线上 `/` → 307 → `/login` 200，`/api/health` → 200。

## 6.55 顶栏升级为内容区布局行 + 面板图标翻转（14bd006 上线，2026-12-26）

- 触发：用户在原型 `docs/prototype/topbar_row_v3.html` 上连提三点——折叠键图标要在展开/收起间翻转、两个图标要严格镜像、顶栏不能有下分界线；随后指出「折叠前后不在同一水平线」，实测手机抽屉打开时键中心 y=36、关闭时 y=22，落差 14px。原型改完并验收后才落生产。
- 结构性改造：`.page-topbar` 从 `position:absolute;left:16;top:20` 浮层改为内容区第一条 flex 布局行（桌面 48px / `padding:0 16px 0 12px`，窄屏 44px / `padding:0 12px`），只承载一颗折叠键，不画下分界线；正因为不再浮层，四处页头的让位补丁（`52px`）全部撤销——`.page-header` `16px 52px`→`16px 24px`、`.fg-kb-head` `…8px 52px`→`…8px`、`.fg-v9-items-header` `…12px 52px`→`…12px`、`.rag-settings-top` `12px 14px 12px 52px`→`12px 14px`。
- 图标层：`icons.tsx` 新增 `panel-right`；`panel-left` 由直角 `M3 4h18v16H3z` 改为圆角面板 `M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z`，两条图标的分界线分别为 `M9 4v16` / `M15 4v16`（9 与 15 关于 12 严格镜像）。壳层新增 `sidebarVisible = isNarrow ? mobileOpen : !collapsed`，按它切 `panel-left` / `panel-right`，替掉三条横线 `menu`。
- 同基线：抽屉内 `.sidebar-collapse` 由 34×34 带描边带底色改为 32×32 透明；窄屏 `.sidebar.mobile-expanded` 顶部内边距改 0、`.sidebar-top` 由 40px 改 44px 并与顶栏同高，键在其中居中 → 中心恒 y=22；`margin-right:-3px` 抵消 14px 内边距 + 1px 右边框，使键到窗口右缘 12px，与顶栏键到左缘 12px 镜像。
- 实测（本地真实登录态 + Playwright，`tmp/verify_topbar_prod.mjs`）：桌面展开键 (272,8,32,32) `cy=24` + `M9`、收起 (12,8) `cy=24` + `M15`；手机收起 (12,6) `cy=22` + `M15`、抽屉内 (216,6) `cy=22` + `M9`，右缘间距 12，品牌行 44 高 `cy=22`，抽屉展开时顶栏 `visibility:hidden`；四态 `cy` 差 0.00px；顶栏 `position:relative`、`borderBottomWidth 0px`、`paddingLeft 12px`。8 个页面 × 双视口：页头 `top` 全部 ≥ 顶栏底（48/44）、`overflowX` 全 false、`pageerror` 0。
- 守卫：`tests/unit/ui_feedback_contract.test.ts` 新增 1 条（顶栏相对定位 / 无 `border-bottom` / 两键均 32×32 / 抽屉键 `border:0` / 四处 52px 已撤 / 图标按 `sidebarVisible` 翻转 / 壳层不再用 `menu`），17/17 通过；`tsc --noEmit` 通过。
- 发布：`14bd006` 推 `develop` → bundle 同步 → 本地 `next build`（`BUILD_ID=cK-mvKg0ZYcxvmoz-njT_`）→ `releases/20261226T221800Z` + `npm ci --omit=dev`（303 包）→ 库内迁移 16 条、本次无 schema 变更跳过 `db:migrate` → `backup_database.sh`（`database_20261226T141828Z.dump`，`pg_restore --list` 通过）→ `mkdir tmp` + `chown` → 原子切 `current` → 重启四 unit 全 `active` → `/api/v1/health` `{"status":"ok","version":"0.1.0"}`。
- 产物级验证：生产 `.next/static/chunks/2iytueyfx7f0i.css` 含 `.page-topbar{z-index:40;background:var(--color-surface);flex:none;align-items:center;height:48px;padding:0 16px 0 12px;display:flex;position:relative}`、窄屏 `{height:44px;padding:0 12px}`、`.sidebar-collapse{width:32px;height:32px;…background:0 0;border:0}`，`padding:16px 52px` 计数 0；`.next/static/chunks/1dacsrwm3mlwt.js` 含 `M15 4v16`。

## 6.56 清除浮层折叠键的左侧让位残留（ea30d75 上线，2026-12-26）

- 触发：用户「设置页面左侧顶部有空白，是之前强制放折叠按钮导致，修复相关漏洞」。`tmp/probe_left_edges.mjs` 复测桌面内容左边界（settings 330 / kb 260 / ai 269 / items 269）、手机 14 / 0 / 12 / 0，定位到四处仍按 50–60px 让位排版。
- 修复：`.fg-kb-head` 桌面 `22px 28px 12px 60px`→`22px 28px 12px`；`.fg-cs-nav` 窄屏 `8px 8px 8px 54px`→`8px`、`≤760` 的 `padding-left:50px` 删除；`.rag-settings-top` `≤360` 的 `padding:10px 12px 10px 50px`→`10px 12px`。
- 守卫：补 4 条 `not.toContain`；实测 360 视口设置页页头左边界 62→12、390 视口 14，`output/fix_settings_360.png` / `fix_settings_390.png`。
- 发布：`releases/20261226T224500Z`，`BUILD_ID=3D4dT7JkfXruZ5t8-h2H7`，备份 `database_20261226T143634Z.dump`，四 unit `active`、health `ok`。
- 已知未收口：桌面设置页左上仍空 61px，来自 `.rag-settings-topin` / `.rag-settings-wrap` 的 `max-width:1040px;margin:0 auto` 居中列宽，非折叠键补丁；用户尚未表态是否收。

## 6.57 颜色体系：灰退到禁用态与状态，静态分区全白（2026-12-26）

- 触发：用户连续两轮指出「通用设置 / 长期记忆 / 回收站的背景颜色还没有改」，要求「颜色体系修复并健全，请尽量用白色，浅色体系下尽量不要用灰色」。
- 口径（沿用既有经验 `neutral-gray-states-only` / `grey-background-only-for-disabled`）：灰只允许出现在①禁用态（如发送按钮未就绪）、②文字层级与描边、③hover/active 等瞬时反馈、④进度与热力图的空槽、⑤遮罩。静态分区一律白或近白，靠 1px 描边分层。
- 令牌：`--color-bg` `#eef1f5`→`#f8fafc`（页面外壳近白）、`--color-surface-low` `#f8fafc`→`#ffffff`（静态分区纯白）、新增 `--color-track: rgba(24,33,50,.08)`（浅色）/ `rgba(255,255,255,.12)`（深色），专供进度条与热力图空槽。
- 批量归一：85 处组件级 `background: var(--color-bg)`→`var(--color-surface-low)`；63 处状态态（`:hover/:active/:focus/[aria-expanded]/.on/.is-*`）的静态底改回 `var(--color-surface-high)`，保住瞬时反馈不被"白化"抹平；页面外壳 `body/.public-page/.auth-page/.auth-gate/.public-doc-page` 与深色覆盖保留 `--color-bg`（6 处，白名单）。`.account-avatar`、`.cmp-file-bar` 两处静态半透明灰改 `--color-surface-low`。
- 分段控件：窄屏 `.rag-settings-nav` 的 `background: var(--color-bg)`（用户投诉的灰轨）改白底 + `--color-border` 描边，选中项 `.on` 由外阴影改 `box-shadow: inset 0 0 0 1px var(--color-border-strong)`；正文 `.rag-settings-seg` 去灰轨道（`transparent`）→ 按钮 `border:1px solid transparent`、`.on` 用描边 + 字重；用量页 `.fg-usage-ranges/.fg-usage-toggle/.fg-usage-charttabs` 同语言处理（`.is-active` 去 `box-shadow` 改描边）。
- 语义纠正：`.fg-cs-workspace .fg-cs-navitem.active` 原用 `var(--color-disabled-bg)`（`#f2f4f7`）当选中底——把"选中"误当"禁用"，改为 `var(--color-accent-container)` + `--color-accent-text` + 600。
- 实测（本地真实登录态，`tmp/probe_gray_surfaces.mjs` 逐元素取 `getComputedStyle` 背景，滤掉亮度 ≥0.93 的近白）：8 页（`/`、`/knowledge-bases`、`/knowledge-items`、`/ai-services`、`/usage`、`/settings/{general,memory,data}`）非近白背景只剩品牌蓝按钮/头像/标签、`.rag-settings-switch` 关闭态 `#cdd6e3`、`.chat-send` 未就绪态 `#f2f4f7`——即"灰只给禁用态"。截图：`output/colors_settings_{general,memory,data}_mobile.png`、`colors_settings_general_desktop.png`、`colors_home_mobile.png`、`colors_kb_mobile.png`、`colors_usage_mobile.png`、`colors_services_mobile.png`、`colors_items_mobile.png`、`colors_settings_dark_mobile.png`、`colors_drawer_dark_mobile.png`。
- 守卫：`tests/unit/ui_feedback_contract.test.ts` 新增「浅色表面体系」1 条（令牌值、`#eef1f5` 不再出现、两处分段控件白/透明轨道、禁用底不复用于选中、无状态规则不得用 `--color-bg`/`--color-surface-high` 作背景，外壳与深色白名单除外），18/18 通过；`tsc --noEmit` 通过。

## 6.58 颜色体系收尾：外壳纯白、页头左对齐、双主题零灰块（2026-12-26）

- 触发：用户看完 6.57 后回「全部修复」，范围按 `full-project-scan-not-minimal-patch` 经验理解为——把同类残留一次扫干净，不留待定项。
- 外壳：`--color-bg` `#f8fafc`→`#ffffff`，浅色下页面外壳与卡片同为纯白，只靠 1px 描边与侧栏右边框分层；深色 `--color-bg` 仍为 `#0f1117`。
- 页头左对齐：`.rag-settings-topin` / `.rag-settings-wrap` / `.rag-settings-savebar` 的 `margin: 0 auto` 全部改 `margin: 0`，`.rag-settings-top` 内边距 `18px 32px`→`20px 28px 12px` 并与 `.fg-kb-head` 同节奏，下边框由 `--color-border-strong` 降为 `--color-border`。实测 1440 下：面板 269 → 页头内容 297、左导航 301、正文卡 533、保存条 301 且其内操作区 533，居中造成的 29px 偏移消失（此前页头内容 330、内容卡 561）。
- 残留灰面清零：`.fg-usage-placeholder` 由 `--color-surface-control` 改为白底 + `--color-border` 描边；`.fg-usage-legendsel:hover` 改用 `--color-surface-high`。`--color-surface-control` 只剩骨架 `.fg-usage-skeleton span` 使用（骨架属允许的灰）。
- 双主题实测（`tmp/probe_final_scan2.mjs`，逐元素 `getComputedStyle`，彩度 >14 的品牌色与近白/深底阈值过滤；切换主题后等 700ms 规避 `background-color .2s` 过渡读值）：浅色 8 页（`/`、`/knowledge-bases`、`/knowledge-items`、`/ai-services`、`/usage`、`/settings/{general,memory,data}`）唯一非白实心灰是首页 `.chat-send`（未就绪禁用态 `#f2f4f7`）；深色 8 页全部 clean。
- 守卫：新增「设置页宽容器左对齐」断言（三个 `.rag-settings-*` 容器不得 `margin: 0 auto`），连同 6.57 的浅色表面体系条目，18/18 通过；`tsc --noEmit` 通过。
- 截图：`output/colors_settings_desktop_full.png`（1440 全屏，页头/左导航/正文/保存条对齐）、`colors_final_settings_mobile.png`、`colors_final_usage_mobile.png`、`colors_final_home_mobile.png`。
- 发布：见 6.59。

## 6.59 发布记录：5d77537 → releases/20261226T233200Z（2026-12-26）

- 路径沿用既有：`git bundle` 同步 → 生产 `git reset --hard origin/develop` → `git archive` 出 release → 上传本地 `next build` 产物（生产机 1.6GB 内存跑不动 `next build`）→ `mkdir tmp` + `chown` → `npm ci --omit=dev` → `backup_database.sh`（`database_20261226T153144Z.dump`，`pg_restore --list` 通过）→ 原子切 `current` → 重启四 unit。
- 结果：`BUILD_ID=VoT9fT833ESjrNbYh_VA8`；`ragbase-web / ragbase-import-worker / ragbase-cleanup-worker / ragbase-backup-worker` 全 `active running`；`/api/v1/health` `{"status":"ok","version":"0.1.0"}`。
- 产物校验（生产 `.next/static/chunks/0thyi5rxdiylo.css`）：`--color-bg:#fff`、`--color-surface-low:#fff`、`--color-track:#18213214`、`.rag-settings-topin{margin:0}`、`.rag-settings-top{padding:20px 28px 12px}` 全部命中。
- 线上实测：`https://ragbase.odopen.top/login` 手机 390×844 首屏 `body background-color = rgb(255,255,255)`、`pageerror 0`，截图 `output/prod_final_login_mobile.png`。
- 回滚点：`releases/20261226T230500Z`（`xoDjyu0kVlSzmNhAgGjCgv2`）、`20261226T224500Z`、`20261226T221800Z`。

## 6.60 知识库范围显式化：默认不使用知识库、去掉空即全选、回答头显示检索范围（2026-12-27）

- 触发：线上实测发现「未选知识库」与「选中知识库」回答完全一致——根因是前端两处兜底把空选择展开成全部知识库。用户确认执行第 1、2、4 条。
- 修正（同日回滚该条）：用户要求不新增「不使用知识库」条目、也不要在输入区新增解释文案，故面板条目与底部说明均回到原形态——只有「全部知识库」+ 各库列表，未选时底部只写「未选择」；`resolveKbLabel` 空选择文案回到 `未选择`。
- 2 去掉兜底：`home_client.tsx` 的 `selectedKbIds` 初值由 `knowledgeBases.map(...)` 改为 `[]`；`chat_client.tsx` 由 `bound.length > 0 ? bound : knowledgeBases.map(...)` 改为只保留 `session.kb_ids` 的真实绑定。空选择即空范围（后端 `resolveOwnedKbs([])` 原本就返回空，无需改动）。
- 4 范围可见：`chat_page.ts` 新增 `resolveRetrievalScope(citations)` → `{ kbCount, chunkCount, label }`（按 `kb_id` 去重计数，无引用返回 `null`）；`chat_client.tsx` 在「回答依据」标题行渲染 `.thinking-scope` 徽标；`.thinking-head .thinking-scope` 用 11px 文字 + `--color-border` 描边胶囊，不占灰底。
- 布局修正：面板底部说明变长后「完成」按钮被挤成两行，`.cmp-sub-foot .cmp-sub-done` 加 `flex: 0 0 auto; white-space: nowrap`，`.cmp-sub-count` 加 `min-width: 0; flex: 1 1 auto`。
- 守卫：新增 `tests/unit/chat_kb_scope.test.ts` 7 条（默认空选择、空即空范围、两处兜底不得回归、面板条目与文案、范围计数与徽标挂载），与 `chat_client.test.ts` 合并 13/13 通过；`tsc --noEmit` 通过。
- 提交与发布：`f09b651` → `origin/develop`；release `releases/20261227T003000Z`，`BUILD_ID=k_jWyvYnpVaSv1GHjsvyA`；`ragbase-web / import-worker / cleanup-worker` 全 `active`，`/api/v1/health` 200。
- 线上实测（`tmp/prod_verify_scope_badge.mjs`，390×844，真实登录态）：首页 ＋ → 选择知识库面板 `[不使用知识库 true, 全部知识库 false, 模型链路验证（临时） false]`；有知识库会话问「这份测试文档里，对话模式是怎么工作的？」→ Qwen3.8-Flash-Next 命中 1 条分块、匹配度 40%，标题行徽标 `1 个知识库 · 1 条分块`。截图 `output/prod_kb_scope_menu_mobile.png`、`prod_scope_badge_mobile.png`、`kb_scope_menu_desktop.png`。
- 待定项：未命中策略（默认拒答 vs 回退通用回答）尚未落地，等用户定口径；当前行为仍是拒答，文案已按此写实。
- 修正版发布：`2167104` → `origin/develop`；release `releases/20261227T063000Z`，`BUILD_ID=DU9lRn9nuJTu5Bup82ROL`，三 unit `active`，health 200。线上实测 `tmp/prod_verify_no_option.mjs`：面板条目 `[全部知识库 false, 模型链路验证（临时） false]`，底部 `未选择`，页面「不使用知识库」命中 0，触发按钮 aria-label `添加文件或选择知识库，当前知识库：未选择`。截图 `output/prod_kb_menu_final_mobile.png`、`kb_scope_menu_mobile.png`。回答头范围徽标（`resolveRetrievalScope`）保留不变。
