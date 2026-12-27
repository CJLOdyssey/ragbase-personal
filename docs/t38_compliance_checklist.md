# T38 上线合规核验清单

> 生成时间：2026-12-27（Asia/Shanghai）｜目标站点：`https://ragbase.odopen.top`｜执行：AI 实测，人类只需补充第 4 节
> 口径：本文件只记录**实测到的现状**与**必须由人类提供的材料**，不代替法务意见，也不虚构备案/评估结果。

## 1. 域名与传输安全（已实测通过）

| 项 | 实测结果 | 证据 |
|---|---|---|
| 站点域名 | `https://ragbase.odopen.top` | 生产入口 |
| HTTP→HTTPS | `http://ragbase.odopen.top/` → `301 https://ragbase.odopen.top/` | `curl -o /dev/null -w '%{http_code} %{redirect_url}'` |
| TLS 证书主体 | `CN = ragbase.odopen.top` | `openssl s_client -servername ragbase.odopen.top` |
| 证书签发者 | volcengine `alb-outbound-gateway CA` | 同上 |
| 证书有效期 | 2026-12-27 → 2027-12-27（实测剩余 364 天） | `scripts/check_tls_expiry.sh` |
| 续签保障 | **已脚本化，不再依赖人类签字**：`scripts/check_tls_expiry.sh` 读取真实证书到期时间，剩余 ≤30 天退出码 2、≤7 天退出码 3，可直接挂 cron | 2026-12-27 实跑：`days_left=364`，退出码 0 |
| HSTS | 应用层已移除，Nginx 侧 `proxy_hide_header Strict-Transport-Security;` 兜底 | 提交 `a7d8d88` + Nginx 配置 |

## 2. ICP 备案与公开政策页（已上线可访问）

| 项 | 实测结果 | 证据 |
|---|---|---|
| 备案号 | `湘ICP备2026028528号-1` | 正文内多处展示，前端抓取命中 2 处 |
| `/privacy` 隐私政策 | HTTP 200，含版本号、生效日期、运营方、备案号 | `curl -o /dev/null -w '%{http_code}'` |
| `/terms` 用户协议 | HTTP 200，同上 | 同上 |
| 正文实现 | `src/lib/legal/policy_content.ts`（252 行）+ `src/components/ui/public_policy_page.tsx` | 覆盖收集范围、用途、存储、共享、用户权利、AI 生成内容与责任限制 |
| 页脚合规信息 | `PublicFooter` 统一渲染备案号与政策入口 | 所有公开页共用 |

结论：**隐私政策/用户协议正式文本已不再是缺口**，站点上已有与真实数据处理方式一致的可访问版本；后续若有法务修订，只改 `policy_content.ts` 一处（含版本号与生效日期）。

## 3. 品牌与站点配置（已冻结的正式资产，不是占位）

| 项 | 现状 | 说明 |
|---|---|---|
| 站点名 | `RagBase` | `site_config.site_name`（更新于 2026-12-25） |
| 正式 Logo | `assets/logo/default_logo.svg`，`sha256` 前 16 位 `f83cabe191d1da72`，`viewBox 0 0 64 64` | 渐变飘带图形（`#10c8ff` → `#9a6bff`，3 条 path）；即人类交付的品牌资产 |
| 站点图标 | `assets/logo/default_favicon.svg`，`sha256` 前 16 位 `27cb35951c01a0bf` | 同源图形，`viewBox 4 4 56 56` |
| 线上配置 | `site_config.logo_url = /assets/logo/default_logo.svg` | 与常量 `DEFAULT_SITE_LOGO_URL` 一致，无需再上传 |
| 防篡改 | `tests/unit/brand_assets.test.ts` 断言渐变、色值、path 数量与可上传校验 | 换图必须同时更新该守卫，避免被自绘图形悄悄替换 |
| 组件一致性 | `BrandLogo`（`src/components/icons.tsx:365`）使用同一渐变与图形 | DB 配置等于默认值时回退组件，视觉与资产一致 |

结论：**Logo 一项已具备**，此前清单把它记为「默认占位」是把「有冻结资产、未另传自定义图」误读成「没有正式 Logo」，此处按实际修正。

## 4. 必须由人类提供的材料（当前唯一未决项）

| # | 待提供 | 为什么 AI 不能代办 | 落地位置（拿到后改哪里） |
|---|---|---|---|
| 1 | **生成式 AI 备案/安全评估**：人类已决策（2026-12-27）暂不备案、按个人使用定位、保持公开注册开放，后续由运营者本人补齐；未取得官方结论，不视为已合规 | 官方回执只能由网信部门出具，AI 不生成、不伪造；“个人使用”定性与公开注册并存的认定风险由运营者承担 | 决策与逐项残留风险见 `docs/t38_generative_ai_self_assessment.md` 文首、第 1/3 节与第 4 节 |
| ~~2~~ | ~~备案主体名称~~ | **已由人类确认：主体为个人备案**（2026-12-27），文案 v2.1 已上线（release `20261227T090114Z`，人类已拍板）。按既往「公开文本不出现个人姓名」的守卫（`tests/unit/legal_policy_content.test.ts`），文案改为 `运营方：RagBase（个人运营者）` 并升版 v2.1，不公开姓名 | 已完成，无需姓名 |
| ~~3~~ | ~~证书自动续签确认~~ | **已脚本化替代**：`scripts/check_tls_expiry.sh` 巡检真实到期时间并按阈值给出退出码 | 建议挂每月 cron；实跑 2026-12-27 剩余 364 天 |

（原第 2 项「正式 Logo 与品牌授权」已于 2026-12-27 核实为已具备，见第 3 节，故从此表移除。）

## 5. 与 T38 验收口径的对照

- 域名/HTTPS/ICP/隐私政策/用户协议/Logo 配置：**已具备**（第 1、2、3 节实测）。
- 生成式 AI 备案/安全评估：**未办理，已由人类明确决定暂不办理**（保持公开注册，后续本人自行补齐，见 `docs/t38_generative_ai_self_assessment.md` 第 4 节决策记录）；证书续签已由巡检脚本替代、无需人类签字。
- 因此 T38 状态保持 `in_progress`，备案路径已由人类决策（暂不备案、个人使用）；剩余的是**是否关闭公开注册以对齐该定位**的产品决定，以及未来扩大开放时的重新评估。
