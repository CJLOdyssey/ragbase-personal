# 视觉测试策略（现行 · 本项目）

> **一句话**：视觉回归基线取舍、采集比对方式、人工签署与 triage 的唯一总纲。
>
> **读法**：先读 §0 结论、§6 治理规则、§7 落地批次；§9 是本项目适配，原文其余条款语义不变。
>
> **红线**：① 视觉回归基线只收当前实现、须人工签署（§0.2）；② 参考图（`ref`）不进基线目录、不参与签署与比对；③ 未签署或指纹不符的基线直接判红；④ 与 `docs/ui/ui.md`、`docs/platform/delivery.md` 冲突时以本文件为准。

> **来源**：用户提供的飞书云盘原生 Markdown `visual_testing_strategy.md`（`/drive/file/LmesbrdhqoXKA8xbZwHccngN6Ac`），2026-12-28 全文导入。
> **效力**：本文件是视觉基线治理的**唯一总纲**；与 `docs/ui/ui.md`（原型口径）、`docs/platform/delivery.md`（`visual` job 口径）冲突时以本文件为准，冲突处按 §9 本项目适配改写。

## 9. 本项目适配（导入时新增，不改原文语义）

| 项 | 原文（源仓库） | 本项目 |
| --- | --- | --- |
| 坐标 | `apps/web` | 单 app：`src/app`（页面）+ `src/lib/ui`（视图模型）+ `src/app/globals.css`（令牌） |
| 基线目录 | 未指定 | `output/ui_acceptance/baseline/`（原 234 张**原型**图已于 2026-12-28 整体出库；现由实现站采集 70 张实现基线：`<entry-id>/<viewport-id>.png` + `manifest.json` schemaVersion 2，均 gitignored） |
| 现有采集脚本 | `visual_pages_capture` | `scripts/capture_ui_baseline.ts`（已改为实现站点：读 `tests/fixtures/ui/screens.json` 一态一条 + `scripts/visual_states.mjs` 触发 + `scripts/seed_visual_baseline.ts` 固定种子账号 `visual.baseline@example.test`；默认打 `VISUAL_BASE_URL=http://127.0.0.1:3121`，登录态真实截图） |
| 现有校验 | — | `scripts/verify_visual_baseline.ts`（schemaVersion 2：清单结构 + 70 张齐全 + PNG 尺寸/字节/哈希 + `signoff` 绑定实现指纹）+ `scripts/signoff_ui_baseline.mjs`（签署同时写仓库侧摘要 `tests/fixtures/ui/visual_signoff.json`）；实现指纹见 `scripts/visual_fingerprint.mjs`（src 内容哈希 + package-lock + 构建产物路由清单 + 渲染配置） |
| 张数 | 516 → 约 90 | 本项目重算并已落地 L2 + L1：L2 70 张 = 10 屏 × 3 视口（desktop_1440x900 / laptop_1280x800 / mobile_390x844）+ 20 状态 × 2 视口（desktop_1440x900 / mobile_390x844）；2027-01-01 移除已下线的「默认模型视图」「导出加密备份弹窗」两个过期状态（原 22 状态 74 张）；L1 组件层 10 个 Showcase × 亮/暗 2 份 = 20 张快照（2027-01-01 B15 落地，`tests/component/__screenshots__/`），合计约 90 张 |
| 组件层前提 | 已具备 Vitest 浏览器模式 | **已具备（2027-01-01 用户授权后落地）**：新增 `@vitest/browser@5.1.2` + `@vitest/browser-playwright@5.1.2` 精确版本，独立 `vitest.browser.config.ts`（Chromium、1200×900、`toMatchScreenshot` pixelmatch `threshold 0.1 / allowedMismatchedPixels 0`），命令 `npm run test:component`；`vitest.config.ts` node 单测/集成配置与既有 CI job 未改动；快照落 `tests/component/__screenshots__/`，只在云主机同机比对，CI 不跨环境直比 |
| 组件 Showcase 覆盖 | — | 10 个 Showcase（亮/暗各一份共 20 张）：button、icon-button、input、list-item、card、modal-shell、table-row、notice-strip、tabs、dropdown-menu；每张 ≥5 组合态，hover/focus/disabled 有断言；复用 `src/components` 现有共享组件与 `globals.css` 既有样式，不新增业务组件、不改业务源码与锁定原型 |
| 采集机 | 云主机 | 云主机（本机 `vm`），CI 不做跨环境直比 |
| 工程事实 | — | 本机 PG 19 `127.0.0.1:55432`、Redis `6379` 已恢复；实现站 `next start -p 3121` 可截真实登录态 |

**落地批次（对应任务卡）**

| 原文批次 | 本项目任务 | 内容 |
| --- | --- | --- |
| 前置 | B-1 | 原型 234 张出库（✅ 2026-12-28 已完成）；采集目标改为实现站点 + 实现指纹（✅ 2026-12-28 完成：`capture_ui_baseline.ts`、`visual_fingerprint.mjs`、`verify_visual_baseline.ts` schemaVersion 2） |
| A | B-2 | 页面锚层：`screens.json`（一态一条）+ `visual_states.mjs`（态触发）+ `visual:sync` 出图；全部 `signed` 才可判回归。**状态：2026-12-28 已采 74/74、悬空 0/错误 0，待用户看图拍板后跑 `npm run signoff:ui` 写入签署** |
| — | B-3 | CI：`visual` job = 结构校验（`test:visual:structure`）+ 同机 `base-vs-head` 差分（`scripts/visual_ci_diff.mjs`，pixelmatch 页面级阈值 threshold 0.2 / maxDiffPixelRatio 0.001，变更驱动命中才跑）；HEAD 与 `tests/fixtures/ui/visual_signoff.json` 指纹一致时直接通过（✅ 2026-12-28 完成代码） |
| B（可选） | T50（B15，✅ 2027-01-01 已完成） | 组件层 Showcase 10 个（亮/暗 20 张快照），含 hover/focus/disabled 断言与组件层阈值；证据 `output/b15/` |
| C（可选） | 待排期 | L4 AI triage（本地 LLM 只做描述与排序） |

---
# 视觉测试策略（现行）

> 适用：`apps/web` 的像素级回归与视觉基线治理。所有基线图与采集脚本的取舍以本文件为准；与 `component_spec.md`、`README.md` 维护规则冲突时，本文件优先。

## 0. 结论

1. **截图不追求覆盖全部视觉**，它只承担"页面锚点"与"组件态锚点"两层；广度由组件层承担，正确性由人工审批承担。
2. **基线只收当前实现**：能对 HEAD 重采的才入库，某批次一次性证据不入库（现场生成或从 git 历史取回）。
3. **基线必须人工签署**才能当 golden；自动 accept 只用于"同步到 HEAD"，不等于验收。
4. **采集环境必须唯一**：只在云主机采集，CI 用同机 base-vs-head 差分；跨环境直比 golden 在本项目已实测不可行。
5. **AI 只做 triage**（描述差异、排序、识别不该比的图），不做"是否回归"的最终判定。

## 1. 本项目已实测的三条约束

| 事实 | 数字 | 出处 |
| --- | --- | --- |
| 跨环境直比 golden 不可行 | CI runner 无 CJK 字体，同一页文字区域 ratio 1.36%–6.12%、maxΔ 224，30 张里 27 张假红 | `ci.yml` 注释与执行账本第十六轮 |
| 原型截图不能当实现基线 | 98 张 `prototype_*.png` 与生产截图混库，无守卫校验时效，已全部出库 | 执行账本第十六轮 |
| 无人读 diff 的基线会失效 | 快照"通过"只证明与上次记录一致；盲目更新即同义反复 | 行业共识，见 §2 第 8 行 |

## 2. 行业坐标（2026-12 检索，标注来源与等级）

| # | 事实 | 来源 | 日期 | 等级 |
| --- | --- | --- | --- | --- |
| 1 | 组件态做法：每个状态写成 story，逐个截图；viewport/主题用 `modes` 叠乘，每档独立基线 | Storybook 官方 | 现行 | A |
| 2 | Storybook `test-runner` 官方支持已于 2026-09 结束，迁移到 Vitest addon | Argos 实测文 | 2026-10-13 | B |
| 3 | Vitest 浏览器模式自带 `toMatchScreenshot()`（Vitest 4.0 引入），Vitest 5.0 于 2026-09-03 发布 | Argos 工具对比 | 2026-10-27 | B |
| 4 | Playwright 组件测试在 1.62（2026-07-24）重建，1.63（2026-09-04）冻结旧实验包 | Argos 工具对比 | 2026-10-27 | B |
| 5 | 变更驱动执行：TurboSnap 按"代码依赖是否变化"决定跑哪些快照 | Chromatic 官方 | 现行 | A |
| 6 | 基线必须在 pre-submit 逐张 triage 并批准，未批准的图进 post-submit 直接失败 | Flutter 官方 golden 流程 | 2026-12-17 | A |
| 7 | 组件用 locator 截图、页面只留少量 full-page 截图用于排版风险 | Playwright 生态实践 | 2026-07-13 | B |
| 8 | 快照的头号失败模式是盲更新：快照失去断言力，回归随更新一起上线 | 工程文（Applied CS） | 现行 | B |
| 9 | AI 视觉测试：检测仍是算术，AI 主要做第一遍评审（描述/排序/识别不可比图），判定仍靠人 | Diffy | 2026-09-14 | B |
| 10 | 用多模态模型当判定 oracle 不稳定：非崩溃类缺陷假阳 42%（GPT-4o）/89%（GPT-4） | 研究综述引 arXiv 2407.19053 | 2026-12-24 | B |
| 11 | Applitools 2026 能力：`Regions Only`（只比约定区域）、Eyes MCP Server、Dynamic Match Level | Applitools 官方 | 2026-05-21 / 05-12 / 07-23 | A |
| 12 | 本地基线必须按操作系统各存一套（Mac 基线在 Linux runner 会失败） | 工具横评 | 2026-10-17 | B |

> 「最新 ≠ 采用」：上表第 2–4 行是 2026 年 7–10 月的能力变化，本项目的取舍写在 §4，理由随条目给出。

## 3. 五层防线（目标架构）

| 层 | 载体 | 规模预算 | 拦什么 | 成本 |
| --- | --- | --- | --- | --- |
| L0 语义守卫 | `vitest` 单元级规则（令牌、对比度、字号、图标配对、文案噪声、结构守卫） | 0 张图 | 用了错令牌、白底白图标、对比度不足、禁用文案出现 | 最低，已有 |
| L1 组件层 | Vitest 浏览器模式 + `toMatchScreenshot`；每个组件一份 **Showcase**（一图排多态） | 10 张左右覆盖约 60 个组合态 | hover/focus/disabled/长内容/暗色残留/图标与描边 | 中 |
| L2 页面锚层 | `visual_pages_capture`：10 屏 × 3 档默认态 + 20 个关键态 × 2 档 | 30 + 40 = 70 张 | 布局坍塌、断点溢出、弹窗错位、跨元素关系 | 中高（整轮约 5 分钟） |
| L3 流程层 | 变更驱动映射 + 人工签署清单 + 同源采集 + CI 同机差分 | 0 张图 | "改了没比"、"比了没人批"、"批的是别处采的图" | 低，已有 |
| L4 AI 辅助（可选） | 差异描述与排序（本地 LLM / 或 Applitools `Regions Only` 式区域契约） | 0 张图 | 人工 triage 耗时、噪声差异淹没真差异 | 按需 |

分层依据：Google 的「最小可行测试」与"多条小的链式集成测试优于一个巨型测试"（A，`swe-book` 第 14 章）；页面层只做锚点、组件层做广度（§2 第 1、7 行）。

## 4. 选型与理由

| 候选 | 采否 | 理由 |
| --- | --- | --- |
| Vitest 浏览器模式 + `toMatchScreenshot` | **采用** | 项目已用 Vitest；无需引入 Storybook 全家桶；组件测试与现有单测同一命令链 |
| Storybook + Vitest addon + Chromatic/Argos | 不采用（暂） | 单人维护，story 基础设施与 SaaS 外传截图都增加固定成本；Showcase 可用一个测试文件渲染多态替代 |
| Storybook `test-runner` | 不采用 | 官方支持 2026-09 已终止 |
| Playwright 组件测试 | 不采用 | 1.62 刚重建、1.63 刚冻结旧包，生态未稳；本项目 Playwright 只用于页面级采集 |
| Meticulous（录制回放 + 确定性 patch） | 不采用 | 需前端 SDK 与真实会话录制，引入第三方运行时依赖；其"确定性回放"思路可借（已用固定桩数据实现同类确定性） |
| SaaS 视觉服务（Chromatic / Percy / Argos / Applitools） | 不采用（暂） | 截图含产品界面，私有仓库不外传；如未来需要区域契约，用 `Regions Only` 思路自建 mask |
| VLM 当最终判定 | 不采用 | §2 第 10 行：假阳 42%–89%，会把噪声变成结论 |
| LLM 做差异描述/排序 | 可选用 | 只改 triage 效率，不改判定权，风险可控 |

## 5. 张数预算与收口

| 阶段 | 张数 | 说明 |
| --- | --- | --- |
| 现状 | 516（64M） | 页面 30 + 横切约 119 + 历史批次约 367 |
| 收敛后（L0–L2） | 约 90（70 + 20） | 历史批次退出、横切组被 L1 覆盖；L2 70 张 + L1 10 个 Showcase × 亮/暗 2 张 = 20 张 |
| 体积目标 | ≤ 20M | 2 倍 DPR 全页 PNG 是体积主因；按需在 `tmp/` 生成对照图，不入库 |

## 6. 治理规则（须写进 `README.md` 维护规则）

1. **只收当前实现**：入库条件 = 采集脚本随代码维护 + 能对 HEAD 重采。历史证据写 `tmp/` 或从 git 历史取回。
2. **未签不作数**：`manifest.json` 里 `status !== signed` 的条目不得用于判定回归。
3. **变更驱动**：改动文件 → 组件 → 页面态三级映射；映射不到就全量跑（宁可多跑，不可漏比）。
4. **同源采集**：只在云主机采集；CI 只做同机 base-vs-head 差分。
5. **假红四查**：字体、动画、DPR、时区；四项排除后才允许调阈值。
6. **阈值分档**：组件级 `threshold 0.1 / maxDiffPixels 0`；页面级 `threshold 0.2 / maxDiffPixelRatio 0.001`。

## 7. 落地批次与验收指标

| 批次 | 内容 | 验收 |
| --- | --- | --- |
| A（先做） | L2 页面锚层收敛：22 态写入 `screens.json` 一态一条、`visual_states.mjs` 提供触发、`visual:sync` 出图；历史批次组删库并改引用 | 22/22 态触发成功；74 张全部 signed；`check:docs-layout` 绿 |
| B（✅ 2027-01-01 已完成） | L1 组件层：按钮/图标按钮/输入框/列表项/卡片/弹窗外壳/表格行 共 10 个 Showcase（另含提示条/页签/下拉菜单） | 每张覆盖 ≥5 组合态；hover/focus/disabled 有断言；暗色单独一份（见 §9） |
| C（可选） | L4 AI triage：差异图交本地 LLM 生成一句话描述并排序；`Regions Only` 式区域契约用于高动态页 | 人工 triage 时长下降 ≥30%；无误判结论 |

量化指标（不以张数衡量覆盖）：

- **变更触发率** = 被 CI 比对到的改动屏/态 ÷ 应比对总数，目标 100%。
- **审批覆盖率** = signed 条目 ÷ entries，目标 100%。
- **假红率** = 非真实视觉变化导致的失败 ÷ 总失败，目标 < 2%。
- **采集时延** ≤ 6 分钟（L2 整轮）。

## 8. 未决

1. ~~L1 组件层是否引入 Playwright 组件测试（等 1.63 生态稳定后再评，届时对标 §2 第 4 行）~~ 已定（2027-01-01，T50）：不引入 Playwright 组件测试，采用 Vitest 5.1.2 浏览器模式 + `@vitest/browser` / `@vitest/browser-playwright` provider；Showcase 仅在云主机同机比对，CI 现有 job 不加跨环境 golden 直比。
2. 高动态页（对话流、用量图表）是否改用"区域契约"而非全页断言。
3. 体积压缩方案（Git LFS vs 按批次打包）仍未拍板。
