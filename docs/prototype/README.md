# 原型索引（每模块一份基准）

规则：**每个模块有且仅有一份基准原型**，后续只改这份基准，禁止另生副本/并行版；不同模块可按各自平台拼凑（局部一致、非全站唯一），不跨模块套用。

## 基准清单

| 模块 | 基准文件 | 说明 |
|---|---|---|
| 全站主基线（页面结构/导航/大部分业务页） | `ragbase_personal.html` | 唯一**设计与交互**基线；视觉回归基线已改为采集实现站（`scripts/capture_ui_baseline.ts` 读 `tests/fixtures/ui/screens.json`，见 `docs/engineering/visual_testing_strategy.md` §9），不再读取本原型 |
| 桌面应用壳（侧栏 + 主区 + 移动端 head） | `home_replica_optimized.html` | 折叠状态持久化键 `ragbase.home.prototype.v2` |
| 顶栏行（折叠键图标/镜像/无下分界线） | `topbar_row_v3.html` | 桌面壳内顶栏行的唯一定义，v3 为最终版 |
| 模型服务页（Cherry 式主从结构） | `cherry_v2/cherry_v2_official_structure.html` | 见 `docs/status/gaps_and_plans.md` |
| 输入区附件卡 | `mobile_composer/composer_attachment_cards.html` | 见 `docs/ui/ui.md` 第 6 章唯一基准声明 |
| 移动端首页 | `mobile_home/ragbase_mobile_home_aligned.html` | 390×844 口径 |

## 历史稿

原 9 份探索稿与旧版副本已于 2026-12-28 删除（内容可从 git 历史取回），目录只保留上表 6 份模块基准。

## 新增原型的前提

新模块确需原型时，在 `docs/prototype/<module>/` 下**只放一份**，文件名不带版本号（版本靠 git 历史），并在上表登记；旧版直接删除并在「历史稿」一节记录取代关系（仓库不保留第二份）。

## 导出切片（只读参照物，不是基准）

`docs/prototype/slices/` 放的是从基准原型派生出的**单模块静态导出物**，用于单独打开某一模块查看，不参与任何视觉基线判据，也不算第二份原型。

**入仓口径（2026-12-31 拍板：长期接受入仓）**：本切片作为 L2 只读参照物长期保留在仓库内（实测约 1.12 MiB），不因体积移出或改为纯按需生成；主原型冻结期间守卫持续比对 `source-sha256`，主原型若改动须重跑导出脚本并提交同步后的切片。

| 切片 | 文件 | 来源与再生成 |
|---|---|---|
| 仅「模型服务」模块（历史静态切片：服务商视图；默认模型已移除，用量统计归 `/usage`，约 1.0MB，双击即开） | `slices/model_service_provider.html` | 由 `ragbase_personal.html` 导出：`node scripts/build_model_service_slice.mjs`（入口直开主原型 `?pv=model-service`） |

三条约束：

1. **判据只有 `ragbase_personal.html`**；切片可以比基准旧，也可以比基准新，但不动判据。
2. 切片里的交互是死的：除三个页签可切换外，其余按钮点击只弹「只读切片」提示，真实交互回原型验证。
3. 基准原型改动后重跑上面的命令重新导出，避免切片长期漂移；导出文件头部注释写入 `source-sha256: <主原型 sha256>`，`tests/unit/prototype_preview_param.test.ts` 比对当前主原型 sha，不一致即判红并提示重跑 `node scripts/build_model_service_slice.mjs`。

## 单模块预览（主原型参数化路由，`?pv=<key>`）

**定位**：单模块查看已内建在唯一主原型 `ragbase_personal.html` 里——给主原型加查询参数 `?pv=<key>` 即进入该模块的「单模块预览」：只放行该模块路由、只显示该模块侧栏入口。同一份文档、同一套视图代码，**没有第二份 HTML，也没有副本，无回流合并步骤**；改主原型即改唯一真源。不带 `?pv=` 或 `pv` 不在模块表内 → 完全是普通全量原型（fail-open）。

**入口**：`python3 scripts/build_module_preview.py --module all`（`--list` 看清单，也可按名挑）在 `output/preview/` 生成 8 个约 0.6KB 的跳转壳（gitignored，可随时重生成），打开即 `location.replace` 到 `../../docs/prototype/ragbase_personal.html?pv=<key>#<默认路由>`；也可直接给主原型地址拼 `?pv=<key>`。
模块表唯一维护处是主原型内 `#v45PvConfig`（JSON：`title / default / allow / keepNav`），派生脚本只读它，不另抄一份。

**主原型的 v45 层（全部为追加，不改已有视图 HTML/CSS/原型逻辑）**：

1. `<head>` 内 `#v45PvConfig`（模块表 JSON）+ `#v45PvPre`：解析期读 `?pv=` → 给 `<html>` 写 `data-pv`、写 `document.title`；初始 hash / 外部 hash（地址栏、`<a href="#/…">`、前进后退）越界时先用 `history.replaceState` 改道默认路由。该脚本注册早于 v12 路由，v12 读到的已是校正后的 hash。
2. `<style id="v45-pv-style">`：纯 CSS，按 `html[data-pv=…]` 隐藏其它模块的 `.nav-item`（按 `onclick` / `data-nav-path` 匹配，不依赖中文文案）及 `.new-chat-row`、`.recent-wrap`；无 `data-pv` 时不命中任何规则。
3. 文末 `<script id="v45PvPreview">`（**必须是全文件最后一个脚本块**）：只包 `navigate`，越界的内部跳转改道该模块 `default` 路由，不写错 hash、无中间渲染；同时把被页面内脚本改回站点名的 `document.title` 收口为「模块 · 单模块预览」。
4. 侧栏导航模板（`render` 内知识库 / 模型服务两个按钮）加 `data-nav-path` 属性，锁样式不依赖 `onclick` 字面量也能命中。

**模块与路由**（`allow` 为正则，`default` 为默认路由）：

| key | 入口文件 | 放行路由（`allow`） | 默认路由 | 侧栏保留 |
|---|---|---|---|---|
| `knowledge-base` | `knowledge_base_only.html` 跳转壳 | `^/knowledge-bases(?:/\|$)` | `/knowledge-bases` | 知识库 |
| `model-service` | `model_service_only.html` 跳转壳 | `^/(?:ai-services\|usage)(?:/\|$)` | `/ai-services` | 模型服务 |
| `chat` | `chat_only.html` 跳转壳 | `^/(?:$\|chat(?:/\|$))` | `/` | 无（隐藏全部） |
| `settings` | `settings_only.html` 跳转壳 | `^/(?:settings/(?:account\|preferences\|general\|data\|memory)\|memories\|trash)(?:/\|$)` | `/settings/account` | 无 |
| `usage` | `usage_only.html` 跳转壳 | `^/usage(?:/\|$)` | `/usage` | 无 |
| `auth` | `auth_only.html` 跳转壳 | `^/(?:login\|register\|forgot)(?:/\|$)` | `/login` | 无侧栏 |
| `site-config` | `site_config_only.html` 跳转壳 | `^/admin/site-config(?:/\|$)` | `/admin/site-config` | 无 |
| `about-legal` | `about_legal_only.html` 跳转壳 | `^/(?:about\|privacy\|terms)(?:/\|$)` | `/about` | 无 |

**边界**：

1. 不手写第二份模块结构稿（手抄 UI 会与原型/实现双向漂移，违反「每模块一份基准」）；草稿只放 gitignored 的 `output/`，不扩展为独立模块稿，用完即删。
2. 不参与视觉基线判据；需要外发的小体积单模块文件走上面的「导出切片」（切片 `<html>` 带 `data-pv="model-service"` 沿用样式锁，不带走 v45 脚本）。
3. 不得在 `#v45PvPreview` 之后再追加 `<script>`，否则路由守门可能被覆盖：`scripts/build_module_preview.py` 与 `tests/unit/prototype_preview_param.test.ts` 会直接报错。
4. 改稿方式：用 `?pv=<key>` 或 `output/preview/<文件>` 打开后直接改 `ragbase_personal.html`；台账见 `docs/status/development_task_queue.md` T56–T63（批次 19）。
5. 视图归属：用量统计视图（`/usage`）归 T58（`?pv=usage`）；服务商视图归 T63（`?pv=model-service`）。默认模型页已移除，切片中的历史默认模型文字不代表当前功能；`model-service` 的 `allow` 含 `/usage` 仅为切片兼容，视图改动台账只记在 T58。

**验收口径**（2026-12-29 落地）：8 个 `?pv=` × 1440/1000/390 与改前注入式派生稿逐像素一致（24/24 diff=0）；越界内部 `navigate`、手改 hash、锚点、后退、初始越界 hash 均回到默认路由；无 `pv` 或 `pv=bogus` 时全量原型不变；`pageerror = 0`、无横向溢出。

## 资产分层与长期规则

- **L0 真源**：`ragbase_personal.html`（唯一入库判据；单模块预览 `?pv=<key>` 内建其中）。
- **L1 跳转壳**：`output/preview/*_only.html`（8 个约 0.6KB 入口，gitignored，可由 `python3 scripts/build_module_preview.py --module all` 随时重生成，可删除无副作用）。
- **L2 只读导出切片**：`docs/prototype/slices/model_service_provider.html` 一份（外发用，入库但非判据，带源原型 sha 校验）。不再按模块新增第二份导出切片。
- 新增模块只改 L0 两处：`#v45PvConfig` 加一项 + `#v45-pv-style` 加该 key 的隐藏规则，随后按需重跑壳脚本，不新建 HTML。
- 命名统一目标：查询参数 `?preview=<key>`、key 用 kebab-case（`knowledge-base`、`model-service` 等）；现行 `?pv=` 在下次改主原型时顺手重命名（涉及主原型 v45 脚本、`scripts/build_module_preview.py`、`scripts/build_model_service_slice.mjs`、本 README 与单测），不单独开批。

## 图标体系（官方来源，2026-12-30 核验）

口径：全原型图标一律引用官方/权威来源，禁止 AI 自绘、手抄路径或字母色块占位；主原型内统一走 `RB_ICON_BASE` 与 `rbFileIconMarkup` / `rbProviderIconMarkup` / `rbBrandLogoMarkup`。

| 类别 | 来源（版本/许可） | 落盘位置 | 备注 |
|---|---|---|---|
| 线条图标（约 123 个） | `lucide-static@1.96.0`（ISC，npm 2026-12-23） | 主原型 `ICONS` 内联官方 24×24 inner SVG | 10 个旧键为别名（如 help→circle-help、logout→log-out、ms-fetch→download） |
| 文件类型图标（18 个） | 微软 `@fluentui/react-file-type-icons@8.18.4`（MIT）官方 CDN 96px SVG | `assets/icons/file_types/` | 按扩展名映射（archive/audio/code/csv/docx/html/md/pdf/photo/pptx/rtf/txt/vector/video/xlsx/xml/zip/genericfile）；webp 官方未单列，归 photo；不提取 `imageres.dll.mun`（EULA 不可再分发、Office 类型图标不在 DLL） |
| 模型厂商标（10 个预设） | DeepSeek/Qwen/Gemini/Ollama/Moonshot/OpenRouter 取 Simple Icons 16.42.0（CC0）；OpenAI 取 Simple Icons 12.4.0；智谱取官方 `https://z-cdn.chatglm.cn/z-ai/static/logo.svg`；硅基流动取官方 `https://www.siliconflow.cn/logo-new.svg` mark；火山引擎取官方 favicon PNG | `assets/icons/brands/` | 文件名按 key：deepseek/qwen/gemini/ollama/moonshot/openrouter/openai/siliconflow/zhipu/volcengine；自定义服务商沿用既定正六边形 Y |
| 品牌 Logo | 冻结资产 `assets/logo/default_logo.svg`（唯一真源，`tests/unit/brand_assets.test.ts` 守卫） | `assets/logo/` | 原型只换文件不另起图形 |

已核验来源页：`https://www.npmjs.com/package/lucide-static`、`https://www.npmjs.com/package/@fluentui/react-file-type-icons`、`https://res.cdn.office.net/files/fabric-cdn-prod_20260917.001/assets/item-types/96/docx.svg`、`https://simpleicons.org`、`https://www.zhipuai.cn`、`https://www.siliconflow.cn`、`https://openai.com/brand/`。
