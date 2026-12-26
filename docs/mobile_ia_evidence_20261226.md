# 国内同类产品移动端信息架构取证（2026-12-26）

## 1. 取证方法与口径

| 项 | 设定 |
|---|---|
| 环境 | 云主机 Chromium（Playwright 1.5x / chromium-1260），非真机 |
| 设备模拟 | `devices['iPhone 13']`：视口 390×844，DPR 2，`isMobile`、`hasTouch` 开启，`zh-CN` |
| 网络 | 忽略 TLS 代理证书错误（`ignoreHTTPSErrors: true`），否则本机代理链会导致全部站点 `ERR_CERT_AUTHORITY_INVALID` |
| 截图 | 首屏视口截图，未登录状态，未做任何 DOM 注入或样式覆盖 |
| 测量 | 页面内 `getComputedStyle` + `getBoundingClientRect`，只读；统计 `position: fixed/sticky` 且 `height ≥ 0.6×视口`、`left ≤ 8px`、`width 32–140px` 的元素作为"左侧常驻栏"候选 |
| RagBase 侧 | 生产站登录后首页截图（`output/mobile_audit_20261226/mobile_home_390x844.png`），用同一 390×844@2x 口径做像素量测 |

说明：以上为 Web 端移动视口（手机浏览器）实测。原生 App 的布局可能与 Web 不同，本文不把 Web 结论外推到 App。

## 2. 结论

**不是都这样。** 实测 6 家国内同类产品，**没有任何一家在 390px 视口下保留常驻左侧图标栏**：导航默认整体移出屏幕（宽度 0），需要时以浮层 + 全屏遮罩覆盖内容。

RagBase 生产站当前形态：63px 图标栏**真实占据布局宽度**，且首页输入卡垂直居中（距视口底 274.5px）。这两点是本次取证中最明确的形态差异。

## 3. 实测数据

| 产品 | 入口 URL | 左侧常驻栏 | 编辑区宽度 | 输入区距视口底 | 导航展开形态 |
|---|---|---|---|---|---|
| **RagBase 生产** | ragbase.odopen.top | **63px（常驻占位）** | 304px / 77.9% | **274.5px（居中）** | 已有 `mobile-expanded` 覆盖抽屉 |
| 豆包 | doubao.com/chat | 无（0） | 81.5% | 76px | `nav` 280px → 关闭 `translateX(-308px)`；展开 `left=0 / 220px / z-index:40` + 全屏遮罩 `z-index:39` |
| Kimi | kimi.com | 无（0） | 85.1% | 居中（440px） | `aside` 240px → 关闭 `translateX(-240px)`；展开 `left=0 / 240px / z-index:30` + 全屏遮罩 |
| 千问 | qianwen.com | 无（0） | 79.0% | 75px | 容器 256px 固定于 `x=-256`（屏外）；展开浮层 300px / `z-index:1000` |
| 腾讯元宝 | yuanbao.tencent.com/chat | 无（0） | 80.0% | 101px | 顶栏 + 抽屉 |
| 智谱清言 | chatglm.cn | 无（0） | 61.5%（底部行，含语音键） | 21px | 顶部横排 Tab（清言 / 最近 / 推荐） |
| 秘塔 AI 搜索 | metaso.cn | 无（0） | 81.5% | 499px（搜索式首屏） | 底部 Tab（首页 / 专题） |

补充：智谱清言把"最近"做成**顶部横排 Tab**，而不是左侧栏；豆包、Kimi、千问三家都把历史会话收进左上角触发的离屏抽屉。

## 4. 口径更正（重要）

上一轮我表述为"RagBase 内容区被压到 296px、明显窄于行业"，这个说法**不严谨**，现更正：

- 296px 是 360px 视口减 64px 的算术结果；在 390px 视口上，内容区为 327px（83.8%）。
- 竞品输入框宽度占视口 79%–85%，其两侧留白同样消耗 15%–21%。
- 因此**只比"宽度比例"，RagBase（77.9%）与竞品（79%–85%）差距很小，不能作为主要论据**。

真正站得住的结构差异只有两条：

1. **竞品默认把导航宽度让给内容（导航宽 0），RagBase 永久让出 63px**——这是"是否常驻占位"的差异，不是"留白多少"的差异。
2. **竞品 5 家中 4 家首页输入贴底（21–101px），RagBase 首页输入距底 274.5px**——Kimi 首页居中属唯一例外。

附带发现一处可修的界面缺陷：RagBase 输入卡左距侧栏 16.5px、右距视口 6.5px，左右不对称 10px，与 `.home-wrap .chat-input-card { left: 4px }` 相关，不是设计意图。

## 5. 未能取证项（如实记录）

| 目标 | 结果 | 原因 |
|---|---|---|
| DeepSeek | 仅取到登录页 | `chat.deepseek.com` → `/sign_in`，无账号无法进入对话页 |
| MaxKB 移动模式 | 未取到 | 官方演示 `ui/chat/3?mode=mobile` → 跳转 `/admin/login`；备用域名 `maxkb-fit2cloud.com` 无法解析 |
| Dify | 未取到 | `cloud.dify.ai` 返回 `upstream connect error ... connection timeout` |
| FastGPT | 仅取到官网 | `tryfastgpt.ai` → `fastgpt.io` 营销页；`demo.fastgpt.cn`、`sandbox.dify.ai` 无法解析 |
| 腾讯 ima | 仅取到下载页 | `ima.qq.com/chat` → `/download` |
| 扣子/Coze | 仅取到介绍页 | 已更名 TRAE 轻量版，无免登录对话页 |

结论影响：知识库/RAG 类产品的**移动端对话页普遍有登录墙**，本次无法用免登录截图证明其内部对话页形态。因此第 3 节的强证据来自 6 家可公开访问的产品首页；对 MaxKB / Dify / FastGPT，只能依据其官方文档（MaxKB 官方 PDF 的 `mode=mobile` 嵌入参数、官方更新说明的移动端问答优化）说明"存在移动端专用形态"，不据此断言其导航结构。

## 6. 证据文件

| 文件 | 内容 |
|---|---|
| `output/mobile_evidence_20261226/cn_mobile_side_by_side.png` | 6 栏同宽并排：RagBase 现状 + 豆包 + Kimi + 千问 + 元宝 + 智谱清言，标注实测值 |
| `output/mobile_evidence_20261226/cn_mobile_drawer_behavior.png` | 豆包 / Kimi / 千问 点击左上角后的抽屉展开态与 z-index、位移实测 |
| `output/mobile_evidence_20261226/metrics/*.png` | 豆包 / Kimi / 千问 干净的首页原图（390×844@2x） |
| `output/mobile_evidence_20261226/probe/*.png` | 元宝 / 智谱清言 / 秘塔 / 元宝等探测原图 |
| `output/mobile_evidence_20261226/drawer/*.png` | 三张抽屉展开态原图 |
| `output/mobile_evidence_20261226/cn_mobile_evidence_report.json` | 第一轮采集原始结果（含几何指标） |
| `output/mobile_evidence_20261226/probe/probe_report.json`、`probe3/probe_report.json` | 第二、三轮探测原始结果 |
| `output/mobile_evidence_20261226/drawer/drawer_report.json` | 抽屉前后位移与 z-index 原始测量 |
| `tmp/cn_mobile_evidence.mjs`、`tmp/cn_mobile_probe2.mjs`、`tmp/cn_mobile_probe3.mjs`、`tmp/cn_mobile_metrics.mjs`、`tmp/cn_mobile_drawer.mjs` | 可复跑的一次性采集脚本 |
| `tmp/cn_mobile_contact_sheet.py` | 证据图合成脚本 |

复跑方式：

```bash
cd /home/user/Doubao/chats/38461353245764866
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright node tmp/cn_mobile_metrics.mjs
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright node tmp/cn_mobile_drawer.mjs
```

## 7. 对改造的含义

若目标是向行业主流形态靠拢，需要改的是**导航占位方式**，而不是把输入框"做宽一点"：

1. 移动端默认让导航宽度归零，改为左上角触发 + 覆盖抽屉 + 遮罩（RagBase 已有 `mobile-expanded` 逻辑，缺的是"默认态不占布局宽度"）。
2. 首页输入区改为贴底，并与底部安全区（`env(safe-area-inset-bottom)`）对齐。
3. 修正输入卡 `left: 4px` 造成的左右不对称。
4. 历史会话入口收敛到抽屉内；若保持四个一级模块，则用底部 Tab 承载，而不是左侧窄栏。

以上为界面形态层面的结论，未涉及真实会话、知识库检索、模型绑定等业务闭环。

## 8. 折叠/收起按钮到底放哪（2026-12-26 补充实测）

针对"侧边栏内不放折叠按钮、统一放顶部"的主张，在桌面 1440×900 与手机 390×844 两档逐一实拍，判定依据为按钮 aria-label / title 文本 + 截图像素位置 + 侧栏实际宽度。

### 8.1 桌面端：不统一，且多数派在侧栏内

| 产品 | 侧栏宽 | 折叠键位置 | 实测坐标 | 是否在侧栏内 |
|---|---|---|---|---|
| 豆包 | 约 300px | 内容区顶栏最左端 | x≈296、y≈24（32×32） | 否（在内容区） |
| Kimi | 240px | 侧栏内右上角，紧邻 K 标 | x=206、y=9 | 是 |
| 千问 | 280px | 侧栏内右上角 | x≈236、y≈32（36×36） | 是 |
| 元宝 | 254px | 侧栏内右上角，紧邻品牌 | x≈200、y≈40 | 是 |

结论：4 家中 3 家把折叠键放在侧栏内部右上角，只有豆包放在内容区顶栏。**"都放顶部"不成立**。

### 8.2 手机端：3 家中 2 家在抽屉内保留收起键

| 产品 | 打开抽屉的触发键 | 抽屉内是否另有收起键 |
|---|---|---|
| 豆包 | 顶栏左上角（390 宽下 x=16、y=8，32×32） | 无，只有品牌名；靠点遮罩关闭 |
| Kimi | 顶栏左上角 | 有，抽屉内右上角"◧" |
| 千问 | 顶栏左上角 | 有，抽屉内右上角"◧"（此前记录有误，本轮更正） |

结论：**打开**抽屉的入口统一在顶栏左上角；**收起**入口在抽屉内保留与否各家不一，豆包是唯一"抽屉内不放收起键"的一家。

### 8.3 RagBase 现状与判断

生产代码 `src/components/shell/app_shell.tsx` 第 283–299 行，`.sidebar-collapse` 按钮位于 `.sidebar-top` 内，即桌面端现状与 Kimi / 千问 / 元宝 一致（侧栏内右上角），与豆包相反。

按"侧边栏不放折叠按钮"的主张执行时：

- 手机端可执行且成立。抽屉是模态层，已有遮罩点击、ESC、点导航自动收起三个出口，抽屉内收起键属第四个冗余出口；豆包即此形态。
- 桌面端属少数派选择。桌面侧栏常驻且非模态，没有遮罩可点，折叠键若移出侧栏，需新增一条顶栏承载，会占用内容区纵向空间；豆包能这么做是因为它桌面本来就有顶栏。

证据图：`output/mobile_evidence_20261226/collapse_probe_position.png`（上排 4 家桌面、下排 4 家手机抽屉，含 RagBase 改后态）。
原始脚本：`tmp/collapse_probe.mjs`（第一轮）、`tmp/collapse_probe2.mjs`（Kimi 桌面补拍，需 networkidle + 9s 等待）、`tmp/collapse_position_sheet.py`（拼图）。
