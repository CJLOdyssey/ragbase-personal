# 原型索引（每模块一份基准）

规则：**每个模块有且仅有一份基准原型**，后续只改这份基准，禁止另生副本/并行版；不同模块可按各自平台拼凑（局部一致、非全站唯一），不跨模块套用。`archive/` 内文件一律**不是基准**，只作历史证据，不得作为实现或验收依据。

## 基准清单

| 模块 | 基准文件 | 说明 |
|---|---|---|
| 全站主基线（页面结构/导航/大部分业务页） | `ragbase_personal.html` | `scripts/capture_ui_baseline.ts:98` 唯一读取的原型，`npm run ui:baseline` 据此出基准截图 |
| 桌面应用壳（侧栏 + 主区 + 移动端 head） | `home_replica_optimized.html` | 折叠状态持久化键 `ragbase.home.prototype.v2` |
| 顶栏行（折叠键图标/镜像/无下分界线） | `topbar_row_v3.html` | 桌面壳内顶栏行的唯一定义，v3 为最终版 |
| 模型服务页（Cherry 式主从结构） | `cherry_v2/cherry_v2_official_structure.html` | 见 `docs/ai_services_cherry_v2_refactor_and_cleanup_plan.md` |
| 输入区附件卡 | `mobile_composer/composer_attachment_cards.html` | 见 `docs/ui_fidelity_and_acceptance.md` 第 6 章唯一基准声明 |
| 移动端首页 | `mobile_home/ragbase_mobile_home_aligned.html` | 390×844 口径 |

## 归档（非基准）

`archive/` 下 9 份均为 2026-12-26 迭代过程中的旧版或探索稿，已被上表基准取代：

- `home_replica_20261226_superseded.html` — 被 `home_replica_optimized.html` 取代
- `ragbase_mobile_home_after_20261226_superseded.html` — 被 `ragbase_mobile_home_aligned.html` 取代
- `ragbase_composer_alignment_20261226_superseded.html` — 输入区对齐稿，被 `composer_attachment_cards.html` 取代
- `composer_doubao_work_model` / `composer_model_effort` / `composer_model_research` / `composer_three_controls` / `generic_mobile_composer` / `generic_mobile_composer_model_near_send`（均 `_20261226_exploration`）— 输入区控件探索稿

## 新增原型的前提

新模块确需原型时，在 `docs/prototype/<module>/` 下**只放一份**，文件名不带版本号（版本靠 git 历史），并在上表登记；旧版直接移入 `archive/` 并在此记录取代关系。
