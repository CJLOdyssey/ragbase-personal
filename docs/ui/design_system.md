# RagBase 设计体系规范（草案）

- 日期：2026-12-31
- 状态：**草案 / 仅规范与令牌草案**，未修改 `src/`、未修改锁定原型、未改动生产令牌 `docs/ui/design_tokens.json`
- 配套令牌草案：`docs/ui/design_tokens_draft.json`
- 适用范围：RagBase 个人版全部前端页面、共享组件、浮层、状态与响应式实现
- 优先级：**锁定主原型 `docs/prototype/ragbase_personal.html`（视觉/交互/文案唯一基准） > 本设计体系规范（工程一致性） > 未重构旧 `src/` 实现**

> 本规范解决“组件、样式、文字、间距、圆角、阴影、动效、层级、断点没有体系”的问题；不改变锁定原型的视觉结论。原型与规范冲突时，先按锁定原型实现，并在差异清单登记，不修改原型。

---

## 1. 调研摘要与企业最佳实践依据

### 1.1 调研方法与口径

- 调研日期：2026-12-31
- 证据等级：**A 官方一手文档/标准**；B 第三方；C 推断（必须写明“推断”）。
- 原则：**横向对标、提取共性、不照搬视觉皮肤**；最新≠采用，必须说明采用/不采用理由。
- 对标对象：Material Design 3、Apple Human Interface Guidelines、Microsoft Fluent 2（Windows 设计规范）、IBM Carbon、Shopify Polaris、GitHub Primer、Tailwind CSS v4、W3C WCAG 2.2。

### 1.2 一手来源清单

| 来源 | 关键事实（原文要点） | 等级 | 信息/访问日期 | 链接 |
|---|---|---|---|---|
| Material Design 3 — Type scale & tokens | 一套 type scale 用 15 个基础 + 15 个强调样式；每个样式由字体、字号、行高、字距、字重 token 组成；产品不必使用全部样式；CJK 等语言属于 medium language height，行高需更高；Web 用 rem | A | 2026-12-31 访问 | https://m3.material.io/styles/typography/type-scale-tokens |
| Material Design 3 — Spacing | padding 以 4dp 为增量；spacer 固定 24dp；不同 window size class 用不同 margin；按邻近与留白建立分组和层级 | A | 2026-12-31 访问 | https://m3.material.io/foundations/layout/understanding-layout/spacing |
| Material Design 3 — Corner radius scale | 10 级形状/圆角刻度：0、4、8、12、16、20、28、32、48、full；嵌套圆角应遵循 outer radius - padding；信息密集卡片避免大圆角 | A | 2026-12-31 访问 | https://m3.material.io/styles/shape/corner-radius-scale |
| Material Design 3 — Elevation tokens | elevation 用 0–5 级 token 表达；modal/dialog 为 level 3，menu/navigation bar 为 level 2，card（elevated）为 level 1；默认不靠阴影本身，而是层级关系 | A | 2026-12-31 访问 | https://m3.material.io/styles/elevation/tokens |
| Material Design 3 — Motion easing & duration | short 50/100/150/200ms，medium 250/300/350/400ms，long 450–600ms；standard/emphasized easing；小工具型过渡用 short，大范围过渡用 medium/long | A | 2026-12-31 访问 | https://m3.material.io/styles/motion/easing-and-duration/tokens-specs |
| Apple HIG — Typography | 使用清晰字号层级，如 macOS Body 13pt/16pt 行高、Headline 13pt/16pt、Title 3 15pt/20pt；最小字号 iOS 11pt、macOS 10pt；强调字重与可读性优先 | A | 2026-12-31 访问 | https://developer.apple.com/design/human-interface-guidelines/typography |
| Microsoft Windows 设计规范 — Typography | 全应用统一一个 UI 字体；不要用小于 12px 的正文；遵循统一 type ramp；默认左对齐；每行约 50–60 字母；避免随意混用字体 | A | 2026-12-31 访问 | https://learn.microsoft.com/en-us/windows/apps/design/style/typography |
| Microsoft Windows 设计规范 — Timing and easing | 标准动画时长 250ms、快速 167ms、更快 83ms；进入使用 Fast Out Slow In `cubic-bezier(0,0,0,1)`，退出使用 Slow Out Fast In；文档更新日期 2026-02-28 | A | 2026-12-31 访问 | https://learn.microsoft.com/en-us/windows/apps/design/motion/timing-and-easing |
| IBM Carbon — Spacing | spacing scale 使用 2/4/8 的倍数：2、4、8、12、16、24、32、40、48、64、80、96、160px；按邻近关系建立关系，按留白建立层级 | A | 2026-12-31 访问 | https://carbondesignsystem.com/elements/spacing/overview/ |
| IBM Carbon — Typography | type tokens 是字号、字重、行高的预设组合；Productive type set 用于产品内密集、聚焦任务，Expressive 用于编辑/营销；主字重建议 300/400/600，600 适合区块标题不适合长文 | A | 2026-12-31 访问 | https://carbondesignsystem.com/elements/typography/overview/ |
| IBM Carbon — Motion | Productive motion 服务任务效率、微交互快速克制；Expressive motion 只用于重要时刻；标准/进入/退出 easing 有明确定义；duration token 为 70/110/150/240/400/700ms；必须考虑 reduced motion | A | 2026-12-31 访问 | https://carbondesignsystem.com/elements/motion/overview/ |
| Shopify Polaris — Space tokens | 4px 基准的 space 梯度（2/4/6/8/12/16/20/24/32/40/48/64/80/96/112/128px），并给 button-group-gap、card-gap、card-padding、table-cell-padding 等语义别名 | A | 2026-12-31 访问 | https://polaris-react.shopify.com/tokens/space |
| Shopify Polaris — Breakpoints tokens | xs 0 / sm 490 / md 768 / lg 1040 / xl 1440px；建议 mobile-first 使用 `up` | A | 2026-12-31 访问 | https://polaris-react.shopify.com/tokens/breakpoints |
| Shopify Polaris — Shadow tokens | shadow-0 到 shadow-600 的有限层级，另有 button/inset 专用阴影；不为每个组件随意造阴影 | A | 2026-12-31 访问 | https://polaris-react.shopify.com/tokens/shadow |
| Shopify Polaris — Font tokens | 字体族、字号梯度 11–40px、字重 450/550/650/700、行高 12–48px、字距均有 token | A | 2026-12-31 访问 | https://polaris-react.shopify.com/tokens/font |
| GitHub Primer — Primitives/Size | 提供 base、border、breakpoint、viewport、layout、size 等基础 token 分类；组件引用基础 token 而非局部字面值 | A | 2026-12-31 访问 | https://primer.style/foundations/primitives/size |
| Tailwind CSS v4 — Theme variables | `@theme` 命名空间覆盖 `--spacing-*`、`--radius-*`、`--text-*`、`--font-*`、`--breakpoint-*`、`--shadow-*` 等；主题变量同时生成 CSS 变量 | A | 2026-12-31 访问 | https://tailwindcss.com/docs/theme |
| W3C WCAG 2.2 | 正文对比度至少 4.5:1，大文本至少 3:1；Target Size Minimum(AA) 至少 24×24 CSS px，Target Size Enhanced(AAA) 44×44；Focus Appearance(AAA) 2px 周界面与 3:1 对比；支持 200% 文本缩放与 320px 重排 | A | 2026-12-31 访问 | https://www.w3.org/TR/WCAG22/ |

### 1.3 对标结论（共性 → RagBase 采用决策）

| 结论 | 对标依据 | RagBase 采用决策 | 不采用/调整理由 |
|---|---|---|---|
| 设计令牌分层：基础尺度 → 语义别名 → 组件映射 | Material / Carbon / Polaris / Tailwind / Primer | 采用；颜色继续走现有 `design_tokens.json`，新增文字/间距/圆角/阴影/动效/层级/断点/尺寸令牌 | 现有项目只有颜色完整令牌，其他层是本次补齐对象 |
| 产品型界面优先“Productive/紧凑”密度 | Carbon productive type/motion；Polaris dense scale | 采用：正文 14px、次级 13px、标签 12px、说明 11px 上限兜底 | 不采用 Material Expressive 大标题/大圆角作为后台默认；RagBase 是桌面优先的 AI 工作台 |
| 字号层级少而清晰，不堆中间档 | Material 明确“产品不需要使用全部样式”；Carbon type sets | 采用 11/12/13/14/16/20/24/28px 语义角色；12.5/13.5 仅作为旧页面兼容值，不进入新组件 | 现有 `globals.css` 中 12.5/13.5 高频出现，是为历史像素对齐；新实现必须按锁定原型页面差异优先，但不新增同类中间档 |
| 间距采用 4px 基准，允许 2px 微调 | Material 4dp padding；Carbon 2/4/8 倍数；Polaris 4px 基准 | 采用 2/4/6/8/12/16/20/24/32/40/48/64/80/96px；组件必须用语义别名（cardPadding/formFieldGap 等） | 不把所有 2px 都合法化；2px 仅用于 hairline/紧凑徽标等微调 |
| 圆角是有限刻度，按容器大小映射 | Material 10 级 shape scale；现有项目 4/6/8/12/16/20 | 采用 0/4/6/8/12/16/20/pill/full；按钮 8、输入 8、卡片 12、弹窗 20、徽标 pill | 不引入 28/32/48 等大圆角到信息密集组件；嵌套圆角按 outer - padding 计算 |
| 阴影只服务浮层与抬升，静态卡片先靠描边 | Material elevation 语义；Polaris shadow 0–600；现有项目 border-first 视觉 | 采用语义 0–4 级：静态卡片 0，hover 1，dropdown/popover 2，modal/drawer 3，toast 4 | 不照搬 Tailwind 默认 shadow-2xl/大量多层阴影；深色主题阴影更克制 |
| 动效微交互 70–150ms，浮层/弹窗 200–300ms，统一 enter/exit easing | Carbon 70/110/150/240ms；Windows 83/167/250ms；Material short/medium | 采用 70/110/150/200/240/300/400ms；standard/enter/exit 三条曲线；支持 prefers-reduced-motion | 不采用 Material Expressive spring 动效作为默认：项目是桌面工作台，过强弹性会干扰长时任务 |
| z-index 分层命名而非局部魔法数 | Polaris z-index token；现有项目已有 20/80/140/200 锚点 | 沿用既有锚点，补全 sticky/header/popover/tooltip 层级，浮层 portal 到 body | 不照搬 Polaris 100–520 的极细碎层级，保持够用且可审计 |
| 断点 mobile-first、数量收敛 | Polaris 5 档；Tailwind 5 档；现有原型页面自定义断点多 | 新组件用 7 档语义断点；锁定原型页面已有的 520/600/760/820/980/1120/1180 等作为页面兼容断点，不改原型 | 不强行用统一 5 档覆盖所有已锁定原型页面；避免破坏像素还原 |
| 无障碍作为组件硬门槛 | WCAG 2.2 AA/AAA 目标、对比度、焦点、reflow | 采用：文字 4.5:1、大字 3:1、UI/焦点 3:1、命中 ≥24×24、移动建议 44×44、focus-visible 2px、reduced motion、200% zoom/320px 不横向溢出 | 不把 AAA 全部作为强阻断；可访问性 AA 为硬门槛，增强项登记为最佳实践 |

> 推断（C）：上述跨体系“收敛为紧凑产品型 4px/语义 token/有限层级”的组合是**基于对标事实的工程推断**，不是某一家规范原文；最终以 RagBase 锁定原型视觉与用户拍板为准。

---

## 2. 体系总架构

### 2.1 四层结构

```text
基础尺度 Token（Primitive）
  字号/字重/间距/圆角/时长/层级/断点
        ↓
语义 Token（Semantic）
  bodyMedium / labelSmall / cardPaddingMd / radius.card / motion.modal / z.modal
        ↓
组件 Token（Component）
  button.height.md / modal.radius / dropdown.shadow / input.border.focus
        ↓
组件与页面实现（Components / Pages）
  src/components/ui/* + src/app/** 页面（只引用语义/组件 token，不写字面值）
```

### 2.2 唯一来源文件规划

| 层 | 当前状态 | 目标落点 |
|---|---|---|
| 颜色令牌 | 已存在，唯一来源 | `docs/ui/design_tokens.json`（**不改名、不重写**） |
| 字体/间距/圆角/阴影/动效/层级/断点/尺寸 | 未体系化 | `docs/ui/design_tokens_draft.json` → 用户确认后合并/生成到 `docs/ui/design_tokens.json` 与 `src/app/globals.css` |
| CSS 生成 | 已有颜色生成脚本 `scripts/generate_tokens.mjs` | 扩展生成脚本与守卫，生成 `--font-*`、`--text-*`、`--space-*`、`--radius-*`、`--shadow-*`、`--motion-*`、`--z-*`、`--bp-*` 变量 |
| 组件实现 | 现有 `src/components/ui/*` 与大量业务页面直写 | 新组件统一 `src/components/ui`，旧实现按批次删除重建，禁止双轨 |

### 2.3 命名规范

- CSS 变量：`--{category}-{role}-{size?}`，语义优先，尺寸后缀仅在基础刻度使用；禁止 `--a1`、`--tmp` 等无语义命名。
- 颜色继续用 `--color-*`；文字 `--text-*` / `--type-*`；间距 `--space-*`；圆角 `--radius-*`；阴影 `--shadow-*`；动效 `--motion-*`；层级 `--z-*`；断点 `--bp-*`；控件尺寸 `--size-control-*`。
- 新共享组件统一 `ui-` 类前缀 + kebab-case（如 `ui-button`、`ui-modal`）；旧页面历史类名（`fg-*`、`cs-*`、`kb-*` 等）只允许在未重构旧页面保留，重建页面时随旧结构一起删除。

---

## 3. 基础体系规范

### 3.1 颜色体系

- 唯一来源：`docs/ui/design_tokens.json`（当前 75 个颜色/主题令牌，浅深成对；guard 以 `tests/unit/design_tokens_guard.test.ts` 验证）。
- 组件和页面只允许使用 `var(--color-*)`，禁止直接写 `#hex`、`rgb()/rgba()`；品牌位图文件例外仍按现有冻结基线。
- 颜色语义使用表：

| 语义 | 令牌 | 说明 |
|---|---|---|
| 页面主底 | `--color-bg` | 浅色 `#ffffff`，深色 `#0f1117` |
| 卡片/面板主底 | `--color-surface-card` | 优先描边分层，不靠灰底分区 |
| 控件/次级面 | `--color-surface-control` | 仅近白次级面；不得做页面/侧栏/卡片主底 |
| 主文字 | `--color-text` | 正文与标题 |
| 次级文字 | `--color-text-muted` | 说明、元信息 |
| 弱文字 | `--color-text-subtle` | 占位、辅助 |
| 主操作 | `--color-accent` / `--color-accent-hover` | 主按钮、链接强调 |
| 默认描边 | `--color-border` | 1px 默认描边 |
| 弱描边 | `--color-border-subtle` | 分割线/次级边界 |
| 危险/成功/警告 | `--color-danger` / `--color-success` / `--color-warning` | 状态语义；不得用纯红/纯绿字面色 |
| 遮罩 | `--color-overlay` | 弹窗/抽屉遮罩 |

- 新颜色必须先进入 `design_tokens.json`，同步生成 CSS 与 deep/dark 覆盖，并跑令牌守卫；不允许在业务 CSS 新增十六进制。
- 状态色使用规则：危险动作/错误提示用 danger 语义；成功只用成功语义；警告不只靠颜色，必须同时有图标/文案；正文允许彩色语义文字但避免装饰性彩色文字。

### 3.2 文字体系（Typography）

**字体族**

- Sans：`'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
- Mono：`'JetBrains Mono', 'SF Mono', 'Consolas', monospace`
- 全站 UI 字体保持统一；不新增第三套字体族；代码/ID/密钥/数值等可用 mono。
- 字重只允许 400 / 500 / 600 / 700；禁止新增 550/650/680 等中间字重，旧页面迁移时映射到 500/600。

**语义文字角色**

| 角色 | 字号/行高 | 字重 | 使用场景 | 备注 |
|---|---|---|---|---|
| `display` | 28/36px | 600 | 空状态/欢迎页大标题，非后台页常用 | 不用于弹窗/表格 |
| `metric` | 24/32px | 600 | 统计数值 | 数字等宽可选 mono |
| `pageTitle` | 20/28px | 600 | 页面主标题 | 顶栏标题 |
| `sectionTitle` | 16/24px | 600 | 区块/卡片组标题 | |
| `itemTitle` | 14/22px | 600 | 列表项/表单区标题 | |
| `bodyLarge` | 16/26px | 400 | 长文本/空态正文 | |
| `bodyMedium` | 14/22px | 400 | 默认正文 | 基准正文 |
| `bodySmall` | 13/20px | 400 | 次级说明、表格密集正文 | |
| `labelMedium` | 13/18px | 500 | 表单标签、按钮/菜单主文案 | |
| `labelSmall` | 12/16px | 500 | 次级标签、徽标、表头 | |
| `caption` | 11/16px | 400 | 辅助说明、时间戳、脚注 | 不作为关键正文；Windows 建议正文不小于 12px，因此关键信息禁用 11px |
| `overline` | 11/16px | 600 | 分组眉题/全大写英文标签 | 字距 0.06em，仅短标签 |
| `monoMedium` | 13/20px | 400 | 代码、模型 ID、密钥、URL | 仅 mono 字体 |

**CJK 行高要求**：Material 中文等 CJK 属于 medium language height，行高需比拉丁文本更高；本规范正文行高统一按上表（14px 字号配 22px 行高，13px 配 20px，12px 配 16px）。禁止压缩行高做“紧凑感”。

**兼容旧值**：现有 `globals.css` 中 11.5/12.5/13.5px 和 550/650 字重仅允许在未重构旧页面保留；新组件/新重建页面使用语义角色，不新增这些值。

### 3.3 间距体系（Spacing）

- 基准：**4px**；最小微调 2px，仅用于 hairline/紧凑徽标/图标对齐。
- 刻度：`0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96px`。
- 组件禁止直接写 `margin: 13px` 等刻度外值；确需例外必须写明原因并在评审记录登记。

**语义间距别名**

| 语义 | 值 | 用途 |
|---|---|---|
| `inlineTight` | 4px | 图标+文字、标签内元素 |
| `inlineDefault` | 8px | 按钮组、工具行 |
| `inlineLoose` | 12px | 工具栏/筛选组 |
| `stackTight` | 4px | 标题与辅助说明 |
| `stackDefault` | 8px | 表单字段内元素 |
| `stackSection` | 24px | 区块之间 |
| `formFieldGap` | 4–6px | label 与控件 |
| `formGroupGap` | 16px | 表单字段之间 |
| `controlPaddingInlineSm` | 8px | 小按钮/小控件 |
| `controlPaddingInlineMd` | 12px | 默认按钮/输入框 |
| `controlPaddingInlineLg` | 16px | 大按钮/大输入框 |
| `cardPaddingSm` | 12px | 紧凑卡片 |
| `cardPaddingMd` | 16px | 默认卡片 |
| `cardPaddingLg` | 24px | 大卡片/弹窗内容 |
| `modalPadding` | 24px | Modal 内容与头尾 |
| `pageGutterMobile` | 16px | 手机页面左右 |
| `pageGutterDesktop` | 24px | 桌面主内容左右 |
| `sectionGap` | 32px | 页面大区块间距 |

**布局原则**

- 间距表达关系：越靠近越相关；大留白表达分组而非画更多边界线。
- 卡片内边距按 `cardPaddingSm/Md/Lg`，禁止每个页面各写一套。
- 响应式允许在断点处跳一档 spacing token；不得用百分比做组件内外边距（布局分栏除外）。
- 栅格：桌面内容区按 12 列、gutter 24px、页边 24px；手机 4 列、gutter 16px、页边 16px；侧栏固定 `260px`（沿用现有 `--da-sidebar-width`）。

### 3.4 圆角体系（Radius）

| 令牌 | 值 | 语义映射 |
|---|---|---|
| `radius.none` | 0px | 表格单元格/直角容器 |
| `radius.xs` | 4px | 极紧凑标签、复选/单选小元素 |
| `radius.sm` | 6px | 小标签/tooltip/菜单项 hover 面 |
| `radius.md` | 8px | 按钮、输入框、选择器（沿用现有 `--radius-md`） |
| `radius.lg` | 12px | 卡片、下拉菜单、popover |
| `radius.xl` | 16px | 大面板/卡片容器（按原型） |
| `radius.2xl` | 20px | Modal、抽屉 |
| `radius.pill` | 9999px | 徽标、胶囊标签、开关 |
| `radius.full` | 50% | 头像、圆形图标按钮 |

- 嵌套圆角遵循 Material 的 `outerRadius - padding = innerRadius`；禁止父子同半径造成视觉失衡。
- 信息密集组件（表格、代码块、信息列表）不用 20px 以上圆角；只有弹窗/抽屉可使用 20px。
- 现有原型页面已有圆角值优先按原型实现；本体系用于新增/重建组件的一致性映射。

### 3.5 描边与分割线

- 默认描边：1px `var(--color-border)`；弱描边：1px `var(--color-border-subtle)`。
- 选中态/焦点态：2px `var(--color-accent)`；危险选中/错误：2px `var(--color-danger)`。
- 静态卡片默认 `1px border`，不加阴影；hover 可抬到 `shadow.1` + `--color-card-hover-border`。
- 分割线优先用弱描边；不允许用粗灰块/大面积灰底代替层级。

### 3.6 阴影与层级（Elevation）

| 语义层 | 令牌 | 使用场景 | 亮色值 | 暗色值 |
|---|---|---|---|---|
| 0 | `shadow.0` | 静态卡片、按钮、表格 | `none` | `none` |
| 1 | `shadow.1` | 卡片 hover、轻抬升 | `0 1px 2px rgba(18,32,58,.06)` | `0 1px 2px rgba(0,0,0,.28)` |
| 2 | `shadow.2` | dropdown、popover、菜单 | `0 4px 12px rgba(18,32,58,.10)` | `0 4px 12px rgba(0,0,0,.36)` |
| 3 | `shadow.3` | modal、drawer（沿用 `--shadow-elevated` 语义） | `0 18px 50px rgba(18,32,58,.18)` | `0 8px 32px rgba(0,0,0,.40)` |
| 4 | `shadow.4` | toast、全局提示 | `0 8px 24px rgba(18,32,58,.14)` | `0 8px 24px rgba(0,0,0,.36)` |

- 浮层必须有清晰边界：阴影 + 1px 描边 + 背景 `--color-surface-elevated/overlay`；深色主题优先描边，阴影只辅助层级。
- 禁止多层叠加阴影、禁止给静态卡片默认加 `shadow-2xl`、禁止用阴影代替 modal 遮罩。
- 浮层必须 portal 到 `document.body`，避免被父级 `overflow:hidden`/`transform` 裁切。

### 3.7 动效体系（Motion）

**时长**

| 令牌 | 值 | 语义 |
|---|---|---|
| `duration.instant` | 70ms | 按下/勾选/开关微反馈 |
| `duration.fast` | 110ms | hover/focus 颜色与描边 |
| `duration.quick` | 150ms | 菜单展开、tab 指示、tooltip 出现 |
| `duration.base` | 200ms | modal 进入/退出默认 |
| `duration.expand` | 240ms | drawer、toast、折叠展开 |
| `duration.slow` | 300ms | 页面级过渡上限 |
| `duration.ambient` | 400ms | 非交互背景动效（少用） |

**缓动**

- `easing.standard`: `cubic-bezier(0.2, 0, 0, 1)`（元素在屏幕内移动/状态切换）
- `easing.enter`: `cubic-bezier(0, 0, 0, 1)`（弹窗/菜单/提示进入，快进慢停）
- `easing.exit`: `cubic-bezier(0.3, 0, 1, 1)`（退出加速离场）
- 不使用弹跳、拉伸、突然停止；禁止对大面积页面做持续动画。

**组件动效映射**

- hover/focus：110ms `fast + standard`；press：70ms；开关/复选：150ms。
- dropdown/popover：150ms `enter/exit`；modal：200ms `enter/exit`；drawer/toast：240ms。
- 流式输出/打字光标等业务动画不套用入场动效，不能用布局抖动模拟进度。
- `@media (prefers-reduced-motion: reduce)`：非必要动画与过渡时长降为 0/1ms，保留状态可见性；不依赖动画传递关键信息（Carbon 明确要求提供 reduced motion 替代）。

### 3.8 z-index 层级

| 令牌 | 值 | 使用对象 |
|---|---|---|
| `z.base` | 0 | 普通内容 |
| `z.sticky` | 10 | sticky 表头/工具栏 |
| `z.sidebar` | 20 | 侧栏（沿用 `--z-side`） |
| `z.header` | 30 | 顶栏 |
| `z.dropdown` | 80 | 下拉菜单（沿用 `--z-menu`） |
| `z.popover` | 100 | popover、选择器浮层 |
| `z.modalBackdrop` | 130 | 弹窗遮罩 |
| `z.modal` | 140 | 弹窗/抽屉（沿用 `--z-modal`） |
| `z.toast` | 200 | Toast（沿用 `--z-toast`） |
| `z.tooltip` | 210 | Tooltip（高于模态） |

规则：业务组件禁止写任意 `z-index: 9999`；必须使用令牌；嵌套浮层（如 modal 内下拉）由 portal 与层级 token 管理，不靠父级局部 z-index 硬压。

### 3.9 断点与响应式

**新共享组件断点（mobile-first）**

| 令牌 | 值 | 语义 |
|---|---|---|
| `bp.xs` | 360px | 最小支持手机宽度 |
| `bp.sm` | 520px | 大手机/小屏切换 |
| `bp.md` | 640px | 小平板/两列边界 |
| `bp.lg` | 760px | 平板/侧栏切换 |
| `bp.xl` | 980px | 紧凑桌面/侧栏折叠 |
| `bp.2xl` | 1180px | 桌面标准 |
| `bp.wide` | 1440px | 宽屏基准 |

- 锁定原型页面已有的 600/820/1120px 等细分断点保留为**页面作用域兼容断点**，按原型实现，不扩展到新共享组件。
- 固定验收视口：1440×900、1000×760、390×844；必要时增测 1280×800、760×900、360×800。
- 响应式要求：无横向溢出、无内容裁切/重叠；移动端侧栏转抽屉/折叠；表格允许横向滚动或卡片化（按原型）；触控热区不小于 24×24，移动端优先 44×44。

### 3.10 控件尺寸与图标

| 令牌 | 值 | 用途 |
|---|---|---|
| `size.control.sm` | 28px | 小按钮/紧凑工具行 |
| `size.control.md` | 32px | 默认按钮/图标按钮/菜单项 |
| `size.control.lg` | 40px | 主要操作/大输入框 |
| `size.control.touch` | 44px | 移动端点按热区 |
| `size.input.sm/md/lg` | 32/36/40px | 输入框/选择器 |
| `size.icon.xs/sm/md/lg` | 12/16/20/24px | 图标可视尺寸（不是热区） |
| `size.layout.sidebarWidth` | 260px | 侧栏宽度（沿用现有） |
| `size.layout.modalSm/Md/Lg/Xl` | 400/520/640/800px | 弹窗宽度档位 |

- 图标：优先沿用 `src/components/icons.tsx` 与官方服务商 glyph；禁止用 emoji/文字字符替代可交互图标；同一按钮内图标与文字间距 4–8px；图标按钮必须有可读 `aria-label` 与 tooltip（如需要）。
- 品牌：只使用已验收冻结的品牌资产；禁止自绘 Logo/图形；品牌色位图不转成 CSS 变量。

### 3.11 可访问性与交互状态

**硬门槛（WCAG 2.2 AA）**

1. 正文文字对比度 ≥ 4.5:1；大文本（18px 常规或 14px 粗体以上）≥ 3:1；边框/控件/图标等 UI 组件 ≥ 3:1。
2. 所有可交互元素有可见 focus-visible 样式：2px 实线 `var(--color-accent)` + 2px offset，且与背景对比 ≥ 3:1；禁止 `outline: none` 后不补焦点环。
3. 指针目标最小 24×24 CSS px（AA）；移动端建议 44×44；图标视觉小但热区必须补足。
4. 页面支持 200% 文本缩放、320px 宽度不横向溢出（reflow）。
5. 表单错误必须文字+状态可读，不只靠红框；`aria-invalid`/`aria-describedby` 正确关联。
6. 浮层遵循 WAI-ARIA：焦点圈闭、ESC 关闭（可关闭类）、关闭后焦点归还触发元素；禁用背景滚动；`role="dialog"`/`aria-modal="true"`。
7. `prefers-reduced-motion` 下关闭非必要动画；不自动播放背景动效。

**统一交互状态**

| 状态 | 视觉要求 | 行为要求 |
|---|---|---|
| default | 语义令牌默认值 | 可交互 |
| hover | 背景/描边使用 hover/row-hover 令牌，110ms | 触屏不依赖 hover |
| active/pressed | `--color-surface-pressed`，70ms | 反馈即时 |
| focus-visible | 2px accent 焦点环 + offset 2px | 键盘可见，不可被内容遮挡 |
| disabled | disabled 文字/底/边框令牌，禁止仅降低 opacity 到不可读 | 不发请求、不可聚焦（或 aria-disabled 可读） |
| loading | 按钮内 spinner + 锁定重复提交，保持宽高不跳 | 有超时/失败恢复 |
| selected | 2px accent 边框或 accent-container 底 | 与 hover 可区分 |
| error | danger 边框 + 错误文案 | 可读、可修正 |

---

## 4. 组件体系

### 4.1 现有基础组件（必须复用/对齐）

现有 `src/components/ui` 已具备：

| 组件 | 现状职责 | 体系要求 |
|---|---|---|
| `Modal` | portal、焦点陷阱、ESC、焦点归还、size default/narrow/wide | 统一圆角 20、阴影 3、padding 24、z-modal 140、移动端全宽/底部安全区按原型 |
| `ConfirmDialog` | 确认弹窗，支持 danger/busy | 统一按钮尺寸/间距，危险动作使用 danger 样式 |
| `DropdownMenu` | 菜单项、分隔线、禁用、选中 | 使用半径 12、阴影 2、菜单项高度 32、z-dropdown 80、键盘上下/回车/ESC |
| `ToastProvider/useToast` | 全局 toast | 使用阴影 4、z-toast 200、aria-live polite/assertive、超时可关闭 |
| `Tabs` | tablist、键盘左右切换 | 统一 tab 高度 36、指示条 2px accent、焦点可见 |
| `Pagination` | 分页 | 统一按钮尺寸 28/32、间距 4、当前页 aria-current |
| `NoticeStrip` | success/warning/error/info 提示条 | 使用语义 tint、icon+文案、关闭按钮可聚焦 |
| `InlineError` | 表单内联错误 | `role="alert"` 或 aria-live 与字段关联 |
| `ErrorBoundary` / `PageErrorState` | 页面级错误 | 统一间距/按钮/错误文案结构 |
| `PublicFooter` / `PublicPolicyPage` | 公共页脚与协议页 | 沿用现有公开页样式，站点配置真实数据，无硬编码 |

### 4.2 需补齐的统一基础组件（新共享层）

| 组件 | 必须覆盖的状态 | 关键尺寸/令牌 | 可访问性要求 |
|---|---|---|---|
| `Button` / `IconButton` | default/hover/active/focus/disabled/loading/danger/ghost/outline | 高度 28/32/40；radius.md；labelMedium；图标 16/20 | 原生 `button`，loading `aria-busy`，图标按钮 `aria-label` |
| `Input` / `Textarea` / `Select` | default/hover/focus/error/disabled/readonly/clear | 高 32/36/40；radius.md；border 1px；focus 2px | label 关联、错误 aria-describedby、select 键盘操作 |
| `FormField` | label/required/help/error | stack 4–8、formGroupGap 16 | 统一 label/for、错误关联，禁止只靠 placeholder |
| `Checkbox` / `Radio` / `Switch` | checked/unchecked/indeterminate/disabled/focus | 热区 ≥24（移动 44）；radius.xs/pill | 原生控件或 ARIA 完整键盘支持 |
| `Badge` / `Tag` | 语义色/可移除/可选中 | 高 20–22；radius.pill；labelSmall/caption | 状态不只靠颜色 |
| `Card` | 默认/可点击/hover/selected/disabled | radius.lg；padding 12/16/24；无默认阴影 | 可点击卡片用语义 link/button 结构，不用 div+onclick |
| `Table` | 表头/排序/空态/加载/选中/横向滚动 | 行高 40/44；cell padding 8–12；divider | 原生 table 或 grid 语义，表头可读 |
| `Modal` | open/close/loading/error | radius.2xl；shadow.3；z-modal | 焦点陷阱、ESC、遮罩点击策略明确、焦点归还 |
| `Drawer` | left/right/bottom，open/close | radius.2xl（按侧）；shadow.3；z-modal | 移动端安全区、焦点陷阱、背景 inert |
| `ConfirmDialog` | default/danger/busy | 按钮间距 8/12；max width 400–520 | 初始焦点、危险动作二次语义 |
| `DropdownMenu` / `Popover` | open/close/selected/disabled/submenu | shadow.2；radius.lg；item 32；z-dropdown/popover | 菜单键盘导航、typeahead、ESC、焦点归还 |
| `Tooltip` | show/hide | radius.sm；padding 6/8；max width 280；z-tooltip | 不承载关键/唯一信息，hover/focus 均可触发 |
| `Toast` | success/error/info/warning | radius.lg；shadow.4；z-toast | aria-live，可关闭，超时合理 |
| `NoticeStrip` | 4 种语义 | 1px border + tint；radius.md | 关闭按钮可聚焦，图标+文字 |
| `EmptyState` / `PageErrorState` / `Skeleton` | 空/错/加载 | 统一间距与文案层级 | 加载不造成布局抖动，错误可重试 |
| `PageHeader` | 标题/描述/操作区 | 标题 pageTitle；动作右侧；移动端换行规则 | 标题层级唯一 h1 |
| `SegmentedControl` | 2–4 项单选 | 高 32；radius.md/pill；单行不折行 | role=tablist/radiogroup 按语义，键盘可切换 |
| `Stepper` | 导入向导步骤 | 步骤间距 24；进度清晰 | aria-current、可读步骤状态 |

**组件 API 约定**

- 变体只允许通过枚举 props 表达（`variant`、`size`、`tone`），禁止在业务页复制一套类名另起变体。
- 扩展样式仅允许 `className` 限定布局（宽/外边距）；禁止业务侧用 `style` 覆盖颜色/圆角/阴影/字号。
- 所有浮层/菜单/Toast 必须 portal；所有交互组件必须可被键盘完整操作。
- 表单组件统一 `name`、`value`、`onChange`、`disabled`、`readOnly`、`error`、`aria-description` 语义。
- 一个视觉组件有一个实现源；旧页面内联的同类控件在重建该页面时删除旧实现，不允许两套并存。

### 4.3 页面模式规范

- **列表页**：`PageHeader` + 筛选/工具栏 + 内容列表/卡片 + 空/错/加载态；移动端筛选不挤压标题，操作不横向溢出。
- **详情页**：返回/标题区 + 信息区 + 主操作区；移动端侧栏/右栏折叠为纵向区块，弹窗底部操作固定按原型。
- **表单页**：label 在上；必填星号；错误紧跟字段；保存按钮位置固定；手机端保存不孤行。
- **弹窗/抽屉**：头部标题+说明+关闭按钮；内容可滚动；底部操作右对齐（移动端适当全宽/底部栏）；危险确认用 danger 按钮并写清不可逆后果。
- **空/错/加载**：同一模块使用同一套 `EmptyState/PageErrorState/Skeleton`；不使用伪造数据填充空态；骨架屏形状贴合真实布局。
- **流式/长任务**：真实进度、真实状态、可停止/取消；不伪造百分比；失败可见并可重试；停止操作禁用态明确。

---

## 5. 工程落地与迁移步骤（本草案之后）

> 本轮只交付规范与令牌草案，不动 `src/` 与锁定原型。以下为后续实施顺序，需用户确认后分批次执行。

1. **确认草案**：用户审阅 `design_tokens_draft.json` 与本文档，确认命名/取值/断点/兼容策略。
2. **令牌落地（不改视觉）**：扩展 `scripts/generate_tokens.mjs` 与 `docs/ui/design_tokens.json`，生成新增 CSS 变量；先建立 legacy 映射，使旧页面视觉零变化；补齐守卫测试（浅深成对、禁止字面量、命名规范）。
3. **共享组件升级**：在 `src/components/ui` 按 §4.2 补齐/重构组件，单测 + 视觉用例覆盖 default/hover/focus/disabled/loading/error、键盘与 reduced motion。
4. **按批次重建页面**：沿既有并行批次，凡触及页面先删除旧前端结构，按锁定原型 + 新体系重建；每批 1440×900、1000×760、390×844（含深色）截图对照锁定原型拍板。
5. **全量审计**：`globals.css` 字面色值/字号/间距/圆角/阴影逐项清零或登记例外；旧组件/旧类名/旧文案/旧路由残留清零；T130 最终验收。

**验收检查清单**

- [ ] 无新增字面色值；所有颜色走 `--color-*`。
- [ ] 新组件无 12.5/13.5px、550/650 字重等旧兼容值。
- [ ] 间距为 4px 基准（2px 仅微调并登记）。
- [ ] 圆角/阴影/动效/z-index 只引语义令牌。
- [ ] 浮层键盘可操作、焦点可归还、ESC/关闭符合约定。
- [ ] 文字对比度 ≥4.5:1（大字 3:1），焦点/控件对比度 ≥3:1。
- [ ] 1440/1000/390 无横向溢出；200% 缩放/320px 基本可用。
- [ ] `prefers-reduced-motion` 生效。
- [ ] 锁定原型 sha256 不变；旧前端残留清零。
