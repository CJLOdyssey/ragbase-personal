# 原型索引（每模块一份基准）

规则：**每个模块有且仅有一份基准原型**，后续只改这份基准，禁止另生副本/并行版；不同模块可按各自平台拼凑（局部一致、非全站唯一），不跨模块套用。

## 基准清单

| 模块 | 基准文件 | 说明 |
|---|---|---|
| 全站主基线（页面结构/导航/大部分业务页） | `ragbase_personal.html` | `scripts/capture_ui_baseline.ts:98` 唯一读取的原型，`npm run ui:baseline` 据此出基准截图 |
| 桌面应用壳（侧栏 + 主区 + 移动端 head） | `home_replica_optimized.html` | 折叠状态持久化键 `ragbase.home.prototype.v2` |
| 顶栏行（折叠键图标/镜像/无下分界线） | `topbar_row_v3.html` | 桌面壳内顶栏行的唯一定义，v3 为最终版 |
| 模型服务页（Cherry 式主从结构） | `cherry_v2/cherry_v2_official_structure.html` | 见 `docs/status/gaps_and_plans.md` |
| 输入区附件卡 | `mobile_composer/composer_attachment_cards.html` | 见 `docs/ui/ui.md` 第 6 章唯一基准声明 |
| 移动端首页 | `mobile_home/ragbase_mobile_home_aligned.html` | 390×844 口径 |

## 历史稿

原 `archive/` 下 9 份探索稿与旧版副本已于 2026-12-28 删除（内容可从 git 历史取回），目录只保留上表 5 份模块基准。

## 新增原型的前提

新模块确需原型时，在 `docs/prototype/<module>/` 下**只放一份**，文件名不带版本号（版本靠 git 历史），并在上表登记；旧版直接移入 `archive/` 并在此记录取代关系。
