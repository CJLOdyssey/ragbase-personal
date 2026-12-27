# RagBase 线上测试执行报告（黑盒 + 白盒）

- 执行日期：2026-12-24（Asia/Shanghai）
- 被测环境：`https://ragbase.odopen.top`（生产，commit `b927b43`，release `20261224T113649Z`）
- 用例基线：`docs/enterprise_test_case_spec_v2.md`（v2.1，127 条：黑盒 105 / 白盒 22）
- 执行凭据：用户提供的两个自有测试账号，仅在运行时通过环境变量注入；密码未写入本报告、CSV、脚本或日志。截图中的账号邮箱为用户自有测试账号，按用户要求原样交付。
- 事后口径变更（2026-12-27）：`/knowledge-items` 三页已整簇删除（ADR-0054），本报告涉及该页的记录仅作为当时的历史结果保留。
- 约束声明：**未执行任何 commit / push / 部署 / 线上配置修改 / 业务数据创建或删除**。本轮仅建立过登录会话并已退出；唯一额外副作用是 1 次针对不存在的随机邮箱的重置验证码请求（消耗 IP 每小时发送配额 1 次，无邮件发出）与同一随机邮箱 5 次失败登录计数（15 分钟自动过期，不涉及账号 A/B）。本机协议页滚动修复与 Logo 修复仍处于未提交、未部署状态。

## 1. 结论摘要

| 指标 | 结果 |
| --- | --- |
| 用例总数 | 127（黑盒 105 / 白盒 22） |
| 本轮给出结论 | 48（黑盒 26 / 白盒 22，其中白盒 1 条 BLOCKED） |
| PASS | 27（黑盒 11 / 白盒 16） |
| FAIL | 20（黑盒 15 / 白盒 5） |
| BLOCKED | 1（白盒运维 SSH 只读核验未授权） |
| NOT_RUN | 79（其余业务模块与未触发场景） |
| 线上截图 | 45 张留存于 `output/online_test_20261224/`，本报告附录列出索引，回复中精选关键 31 张交付 |
| 缺陷登记 | 16 条（沿用 `DEF-RB-UI-001~012`，新增 `DEF-RB-REL-001/002`、`DEF-RB-API-001/002`） |

**核心判断：**

1. **用户反馈的三个线上问题均被真实复现并定位**：协议页移动端 `scrollY` 恒为 0（`body{overflow-y:hidden}`，线上未含本机修复）；Logo/Favicon/默认资源与站点名未整体更新；登录失败、退出登录、Toast 等提示体系与“企业一致”仍有明确差距。
2. **认证安全底座扎实**：Cookie 属性（`HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`）、登出与退出全部设备撤销、密码/验证码/重置票据哈希存储、登录失败限流（第 6 次 429）、跨源写请求拒绝（403）、严格请求体校验、管理员“角色 + 邮箱白名单”双校验、用户归属谓词、模型 Key AES-256-GCM 加密、SSRF/上传/SVG 消毒均通过静态审查或线上验证。
3. **主要风险集中在提示与反馈体系（产品一致性）以及两处未部署的品牌/协议修复**：Toast 缺警告级、错误样式未适配深色主题、登录字段校验位置与注册页不一致、退出提示刷新重复、`request_id` 前端不展示、429 呈灰色 info 且无倒计时/不禁用。
4. **本轮未授权事项**：SSH 只读核验（`TC-RB-WB-OPS-001` BLOCKED）；本机修复的 commit/push/部署；禅道实例接入（仍仅交付可导入 CSV/报告）。

## 2. 测试范围与方法

- **黑盒**：用真实账号 A（`role=admin`）与账号 B（`role=user`）+ Playwright Chromium（1440×900 桌面、360×648 触屏），对公开/auth 页面、协议页、工作台 10 个路由、提示/错误通道、凭据错误、退出登录、移动端触达、权限隔离、限流、未授权 API、跨源请求进行实测。故障类场景通过 Playwright `route` 拦截只读接口注入 503（不改线上数据），深色主题通过页面内 `documentElement.dataset.theme='dark'` 与 DOM 探针验证（不改用户设置）。
- **白盒**：源码静态审查（认证、请求校验、CSRF、错误封装、归属谓词、事务幂等、AI 提示与检索、模型密钥加密、上传/URL 安全、站点配置与 SVG 消毒、前端 Toast/主题/文案普查）+ 对生产 API 的无害探针（未登录/普通账号权限、Cookie 属性、请求体注入、跨源拒绝）。
- **状态口径**：按核心断言判定 `PASS/FAIL`；若个别次要步骤未执行，在“实际结果”中明确标注。未触发的剩余场景记 `NOT_RUN`。

## 3. 黑盒执行结果

### 3.1 认证、权限与安全（15 条）

| 用例 | 结果 | 关键实测证据 | 缺陷 |
| --- | --- | --- | --- |
| AUTH-001 | PASS | 未登录 `/` → 307 `/login`；`/knowledge-bases` → 307 `/login?next=%2Fknowledge-bases` | — |
| AUTH-002 | PASS | 注册页非法邮箱/短密码：字段下方内联提示、`aria-invalid=true`、`aria-describedby` 指向错误、`role=alert`、输入保留、不发验证码请求 | — |
| AUTH-005 | PASS | 随机邮箱 401 `AUTH_INVALID_CREDENTIALS`，“邮箱或密码不正确”位于表单顶部（y=227 在邮箱 y=260 上方），无底色内联，密码清空/邮箱保留/焦点回密码框，字段未误标红 | — |
| AUTH-006 | PASS | 登录 200，`role=admin`，落地 `/`；`/auth/me` 不含密码；localStorage/sessionStorage 为空；刷新后仍为已登录；Cookie 属性完整 | — |
| AUTH-009 | PASS | 未注册邮箱重置请求 204（无枚举差异）；无 `reset_ticket` 提交 → 400 `RESET_TICKET_INVALID` | — |
| AUTH-011 | FAIL | 退出项位置/样式/无二次确认通过，logout 204；但 `/login?logout=1` 刷新后“已退出登录”重复出现 | DEF-RB-UI-008 |
| AUTH-012 | PASS | POST `/auth/logout-all` 204；两个独立会话均被撤销（`/auth/me` 均 401） | — |
| AUTH-013 | FAIL | 360×648：`/privacy`、`/terms` 6 次上滑后 `scrollY` 仍 0，maxScroll 5590/4930，`body overflow-y=hidden`，末节与页脚不可达 | DEF-RB-REL-001 |
| AUTH-015 | FAIL | 线上 `default_logo.svg`（SHA 前缀 `1572a132…`）与本机新版 `f83cabe1…` 不一致；工作台仍旧方形图标；`site_name`/title 仍“个人知识库” | DEF-RB-REL-002 |
| AUTH-017 | FAIL | 随机邮箱连错 6 次返回 `[401×5, 429]`；429 界面为灰色 info 图标“尝试过于频繁，请在 897 秒后重试”，按钮不禁用，秒数不递减、无倒计时 | DEF-RB-UI-007 |
| AUTH-018 | FAIL | 移动端需 3 步触达退出；菜单无“退出全部设备”；弹层贴底（top=369/bottom=648） | DEF-RB-UI-009/010 |
| ADMIN-001 | PASS | 账号 B 菜单无“站点配置”，访问页面显示“无权限访问”；B 同源 PATCH 管理员接口 → 403 `FORBIDDEN`；未登录 → 401 | — |
| SEC-001 | PASS | 未登录 `/api/v1/auth/me` 与管理员 PATCH 均为 401，`{error:{code,message,request_id}}` 完整，`x-request-id` 与 body 一致，无堆栈/SQL | — |
| SEC-002 | PASS | 恶意 Origin 登录 403、B 已登录恶意 Origin 创建会话 403 且无数据副作用；同源错误体正常进入参数校验；47/47 写路由有 Origin 校验 | — |
| SEC-005 | PASS | HTTP→301 HTTPS；HSTS/nosniff/Referrer-Policy 存在；未配置 CSP/X-Frame-Options（已登记）；Cookie 安全属性完整，JS 不可读、URL/本地存储无令牌 | — |

### 3.2 提示、错误态与深色主题（11 条）

| 用例 | 结果 | 关键实测证据 | 缺陷 |
| --- | --- | --- | --- |
| UI-001 | NOT_RUN | 仅部分载体场景被 UI-002~009 覆盖；完整六类载体矩阵未逐项执行 | — |
| UI-002 | FAIL | Toast 仅 `success/error/info`；无 warning tone/警告三角；`--color-warning*` 定义 0 引用 | DEF-RB-UI-001 |
| UI-003 | FAIL | 警告场景代码走 info/裸文本；资料页“导入”在无知识库时仅 `disabled + title`，无就地说明 | DEF-RB-UI-001/011 |
| UI-004 | FAIL | 容器统一 `role=status aria-live=polite`（错误也 polite）；无关闭按钮；固定 3200ms；无悬停暂停 | DEF-RB-UI-006 |
| UI-005 | FAIL | 注册页字段内联、知识库弹窗字段错误均通过；但登录页本地非法邮箱错误显示在表单顶部（y=227 < 260），未挂到字段下方 | DEF-RB-UI-003 |
| UI-006 | FAIL | 创建会话 503：底部错误 Toast、草稿保留；但无 `request_id`、Toast 为 polite 无关闭；站点配置保存失败代码同时 Toast+内联（双通道） | DEF-RB-UI-003/005/006 |
| UI-007 | FAIL | 知识库/用量/资料首屏 503 均显示中文页面错误态且重试可恢复；但按钮全是“重新加载”而非“重试”，资料页错误态无 `role=alert`，无 `request_id` | DEF-RB-UI-004 |
| UI-008 | FAIL | 503 响应带 `request_id=qa-req-*-503`，页面/Toast/错误态均不展示；`ApiError.requestId` 无 UI 消费 | DEF-RB-UI-005 |
| UI-009 | FAIL | 深色下错误横幅仍 `#fff5f5` 底、表单错误 `#fdeceb` 底；`.fg-ce-error`/`.fg-items-error` 对比度 2.87:1、`.fg-params-degraded` 3.48:1（<4.5:1）；34 条 dark 规则 0 条命中错误/提示类 | DEF-RB-UI-002 |
| UI-013 | PASS | 未知路由显示应用内中文“页面不存在”（保留工作台壳层）；客户端渲染异常注入步骤未执行 | — |
| UI-015 | FAIL | 连续 3 次失败出现 3 条同文案 Toast 同时可见，未去重、无堆叠上限 | DEF-RB-UI-006 |
| UI-017 | FAIL | 硬编码：`#b42318`×27、`#d92d20`×5、`#f53f3f`×4、`#b54708`×6、`#344054`×30、`#7a879a`×11；warning 令牌 0 引用；深浅主题未统一 | DEF-RB-UI-002/001 |

### 3.3 工作台 10 路由只读巡查

10 页（`/`、`/knowledge-bases`、`/knowledge-items`、`/ai-services`、`/usage`、`/settings/general`、`/settings/memory`、`/settings/data`、`/about`、`/admin/site-config`）均 HTTP 200、无横向溢出（`scrollWidth<=innerWidth`）、正常态无 `role=alert`，截图见 `20_page_*_desktop.png`。当前账号数据态为：知识库 0、资料 0、用量空、素材空；模型服务 1 个（AMD，验证失败）；最近对话 1 条“你是什么模型”。

## 4. 白盒执行结果（22 条）

| 用例 | 结果 | 代码审查 / 实测证据 |
| --- | --- | --- |
| WB-UI-001 | FAIL | 线上未部署本机修复（协议页 `scrollY=0`、Logo SHA 不一致）；本机代码已修复并保留未提交改动（`public_policy_page.tsx`、`assets/logo/*`、`brand_lockup.tsx` 等） |
| WB-UI-002 | FAIL | `toast.tsx`：`ToastTone` 缺 `warning`；无警告图标；容器固定 `role=status/polite`；无关闭按钮；`showToast` 无去重/上限；固定 3200ms；unmount 清理定时器（唯一通过点） |
| WB-UI-003 | FAIL | 34 条 `[data-theme=dark]` 规则无一条覆盖错误/提示类；硬编码色统计同上；`var(--color-warning*` 0 引用；无 `alert-strip` 实现 |
| WB-UI-004 | FAIL | 15 个客户端文件 146 处 `showToast`（error 59 / success 33 / info 或未标 54）；首页/站点配置/对话页双通道；重试文案混用；`requestId` 无 UI 消费；`retryAfterSeconds` 恒 `null`；`logout=1` 未清理 |
| WB-AUTH-001 | PASS | 密码经 Better Auth 哈希保存（`accounts.password` 仅哈希、无明文）；`toPublicUser` 不返回密码；日志脱敏含 `password/code/token/cookie/authorization`；DB 行需 SSH，归 OPS |
| WB-AUTH-002 | PASS | 注册/重置验证码 `HMAC(purpose:email:code)`、TTL 600s、5 次错误、`FOR UPDATE` 单次消费、重发撤销旧码、SMTP 失败撤销、事务回滚；登录 OTP 600s/5 次/HMAC 存储 |
| WB-AUTH-003 | PASS | 15 分钟滑动窗口：邮箱主体 5 次、IP 20 次；仅 `AUTH_INVALID_CREDENTIALS` 计数；429 带 `Retry-After`、`RateLimit-Remaining`、`details.retry_after_seconds`；成功清主体桶（观察：不清 IP 桶，NAT 下存在误伤可能） |
| WB-AUTH-004 | PASS | Cookie 属性线上验证；TTL 30 天/updateAge 23 天；logout 撤销服务端会话；logout-all 双会话失效；重置密码删除全部 sessions；禁用/删除账号会话拒绝并 signOut；48 个鉴权路由中 43 个透传续期 Cookie（例外为登出/删号等） |
| WB-AUTH-005 | PASS | 重置票据 `randomBytes(32)`、SHA-256 存库；Cookie `HttpOnly; Secure; SameSite=Strict; Max-Age=600`；行锁 + `status=verified` + 过期 + userId 绑定；错误验证码不消耗正确码；重置原子更新哈希并全量撤销会话 |
| WB-AUTH-006 | PASS | `safeNextPath` 拒绝 `//`、反斜杠与非站内路径并回落 `/`；登录页服务端与客户端均经此函数；无开放重定向 |
| WB-API-001 | PASS | 16 文件 43 处 `.strict()`；实测登录体注入 `user_id` → 400 `VALIDATION_FAILED`（`Unrecognized key`），认证前拒绝；归属 userId 只取会话 |
| WB-API-002 | PASS | 47/47 写路由调用 `assertWriteOrigin`；43 个 Cookie 写接口 `requireExplicit:true`，4 个登录前端点可选；实测恶意 Origin 登录/已登录写请求 403 且无副作用 |
| WB-API-003 | FAIL | 401/400/403/503 信封、`x-request-id` 一致、`no-store`、日志脱敏均通过；但未知 API 路径被中间件 307 重定向 HTML 登录页，405 为空响应体非 JSON；客户端 `request_id` 读取路径与服务端嵌套不一致（DEF-RB-API-001/002） |
| WB-DATA-001 | PASS | 检索 SQL 同时限定 `chunks/documents/knowledgeBases.userId` 与未删除/索引状态；会话先 `getActiveSessionRow(tx,userId)` 再更新；记忆/模型/备份查询均带 userId；跨租户运行态 IDOR 未构造（无第二租户数据） |
| WB-DATA-002 | PASS | 配额与关键资源 `SELECT … FOR UPDATE`；幂等键 `(userId,endpoint,key)` + `requestHash`，冲突返回 `IDEMPOTENCY_CONFLICT`；活跃 run 防并发 |
| WB-AI-001 | PASS | 系统提示声明检索资料/附件/记忆均为不可信数据；token 预算（材料 6000/附件 1500/历史 4000/记忆 1500）；记忆文本转义 `< >` |
| WB-AI-002 | PASS | 无命中直接 `FALLBACK_NO_HIT_ANSWER` 完成（`modelId=null`、zero usage、不调用模型）；引用快照复制并随资料删除标记 |
| WB-AI-003 | PASS | SSE `meta/retrieval/delta/done/error` + `[DONE]`，防代理缓冲头；Abort 取消映射 `cancelled` 终态落库；重试保留旧 run；同会话活跃 run 拒绝并发 |
| WB-MODEL-001 | PASS | API Key AES-256-GCM（随机 IV、AAD、16B tag）信封 `v1.iv.tag.ciphertext`；主密钥 32B；仅展示后 4 位；日志脱敏；被绑定模型删除返回 `MODEL_IN_USE` |
| WB-ING-001 | PASS | 上传 magic bytes + 扩展名白名单；URL 抓取拒绝内网/回环/链路本地/CGNAT/元数据/IPv6 映射并 DNS 复检，限 15s/10MB/3 跳；对象 key 禁 `..`/反斜杠/空段；导入事务行锁、重试≤2、失败快照持久化 |
| WB-SITE-001 | PASS | 管理员“持久化角色 + `ADMIN_EMAILS`”双校验每次复核；B 实测 403；URL 字段仅 https 或站内 `/assets/`；SVG 拒绝脚本/事件属性/外部引用/DOCTYPE；Logo 2MB、32–2000px；变更写审计 |
| WB-OPS-001 | BLOCKED | 未获 SSH 只读授权；公开侧仅核验 `/api/v1/health` → `{"status":"ok","version":"0.1.0"}` 与 HTTPS/安全响应头 |

## 5. 对用户三个原始问题的直接回答

| 问题 | 线上实际情况 | 企业常见做法 / 本轮用例口径 |
| --- | --- | --- |
| ① 两个协议页无法滑动、看不到下面内容 | **已复现**：移动端 360×648 在 `/privacy`、`/terms` 上滑 6 次 `scrollY` 仍为 0，`body{overflow-y:hidden}`，最大滚动距离 5590/4930，页脚和末节不可达（DEF-RB-REL-001，线上未部署本机修复） | 公开协议/认证页保留原生纵向滚动；本次本机已修复并通过本机验收，待授权提交/部署后在线上回归 `TC-RB-AUTH-013` |
| ② Logo 没有整体更新 | **已复现**：登录页是新飘带，但线上默认 `default_logo.svg` 仍为旧资源，工作台侧栏/首页是旧蓝色方形图标；`site_name`/title 仍“个人知识库”（DEF-RB-REL-002） | 认证、协议、工作台侧栏、首页空态、站点配置预览、favicon 与默认资源全部统一新版；本机已修复，待授权部署 |
| ③ 提示/警告展示方式是否与企业一致；退出登录位置；账号或密码错误位置 | **不一致项**：① Toast 只有 success/error/info，无 warning（警告场景用灰色 info 或裸文本）；② 错误横幅/字段错误在深色主题仍浅粉底、透明底错误对比度低至 2.87:1；③ 登录本地字段错误在表单顶部，与注册页字段内联不一致；④ 登录 429 为灰色 info、无倒计时、不禁用提交；⑤ 退出登录：桌面为账户卡片向上弹层末项、分隔线、危险色（**符合企业常见做法**），但移动端需 3 步、无“退出全部设备”、成功提示刷新重复；⑥ 凭据错误（401）放表单顶部属跨字段错误，可接受；但字段级错误应挂对应输入框下方 | 企业基线：字段级错误 → 输入框下方（`aria-invalid` + `aria-describedby`）；提交/凭据/429 → 表单顶部或提交区警告级 `alert`（错误红 / 警告黄橙，429 带倒计时并禁用提交）；列表/首屏失败 → 页面级错误态统一“重试”按钮并展示 `request_id`；操作结果 → 单一 Toast；退出登录 → 账户菜单末项危险色 + 二次确认可选 + 一次性成功提示（已编码进 `TC-RB-AUTH-005/011/017/019`、`TC-RB-UI-001~018`） |

## 6. 缺陷清单（16 条，详见 `output/ragbase_defect_list_20261224.csv`）

| 缺陷 | 严重度 | 标题 | 关联用例 | 状态 |
| --- | --- | --- | --- | --- |
| DEF-RB-REL-001 | S2 | 协议页移动端无法滚动 | AUTH-013、WB-UI-001 | 已确认，本机修复待部署 |
| DEF-RB-REL-002 | S2 | 全站 Logo/Favicon/站点名未整体更新 | AUTH-015、WB-UI-001 | 已确认，本机修复待部署 |
| DEF-RB-UI-001 | S3 | Toast 缺 warning 语义与警告图标 | UI-002/003、WB-UI-002/003 | 已确认 |
| DEF-RB-UI-002 | S3 | 深色主题错误/提示样式未适配、硬编码对比度不足 | UI-009/017、WB-UI-003 | 已确认 |
| DEF-RB-UI-003 | S3 | 缺统一载体规则（双通道）、登录字段错误在顶部 | UI-005/006、WB-UI-004 | 部分线上确认 |
| DEF-RB-UI-004 | S4 | “重新加载/重试”混用，资料页错误态无 `role=alert` | UI-007、WB-UI-004 | 已确认 |
| DEF-RB-UI-005 | S3 | 界面不展示 `request_id` | UI-006/007/008、WB-UI-004 | 已确认 |
| DEF-RB-UI-006 | S3 | Toast 错误也 polite、无关闭、固定 3.2s、无去重、遮挡底栏 | UI-004/006/010/015、WB-UI-002 | 已确认 |
| DEF-RB-UI-007 | S3 | 登录 429 呈灰色 info、无倒计时、不禁用提交 | AUTH-017、WB-UI-004 | 已确认 |
| DEF-RB-UI-008 | S4 | 退出成功提示刷新重复 | AUTH-011、WB-UI-004 | 已确认 |
| DEF-RB-UI-009 | S4 | 缺“退出全部设备”前端入口（后端可用） | AUTH-018/012 | 已确认 |
| DEF-RB-UI-010 | S4 | 移动端退出 3 步触达、菜单贴底 | AUTH-018 | 已确认 |
| DEF-RB-UI-011 | S4 | 原型常驻提示条 `.alert-strip` 未实现 | UI-003/018、WB-UI-003 | 静态确认 |
| DEF-RB-UI-012 | S4 | 登录失败提示与“忘记密码”不就近 | AUTH-019 | 静态+截图确认 |
| DEF-RB-API-001 | S4 | 未知 API 路径 307 HTML/405 空体，非统一 JSON 契约 | WB-API-003、SEC-001 | 已确认 |
| DEF-RB-API-002 | S4 | 前端读取 `request_id` 路径与服务端嵌套不一致 | WB-API-003、WB-UI-004 | 静态确认 |

## 7. 未执行 / 阻塞项

- **BLOCKED**：`TC-RB-WB-OPS-001` 需 SSH 只读授权（release/symlink、4 个 systemd 服务、迁移版本、备份清单、最近日志脱敏）。
- **NOT_RUN（主要）**：知识库/资料/收藏/检索/对话完整 CRUD 与导入队列（需创建/清理业务数据或独立测试租户）、一次性账号注册/改密/注销完整链路（需一次性邮箱）、模型服务配置与上游验证（需密钥）、备份导入/清空回收站/公告配置（高影响或需授权）、`TC-RB-AUTH-016` 三页键盘与多视口全量、`TC-RB-SEC-003` IDOR 构造、`TC-RB-SEC-004` XSS 渲染、`TC-RB-SEC-006` 前端包密钥扫描等。
- **本机未提交修复**：`assets/logo/*`、`src/app/globals.css`、`src/app/layout.tsx`、`src/components/auth/brand_lockup.tsx`、`src/components/icons.tsx`、`src/components/ui/public_policy_page.tsx`、`src/lib/site_config/public_page.ts`、`tests/e2e/auth.spec.ts`、新增 `tests/unit/brand_assets.test.ts`。按用户约束**未 commit/push/部署**。
- **禅道**：仍未接入（缺实例地址、账号、项目）；本轮已生成 127 条用例主表、274 行步骤表、执行结果表、缺陷清单四个 CSV，可直接导入禅道/飞书/Jira。

## 8. 建议的下一步顺序

1. 获得授权后，将本机协议页滚动 + Logo 修复按流程提交、评审并部署，线上回归 `AUTH-013/015` 与 `WB-UI-001`。
2. 开展提示体系专项改造（`DEF-RB-UI-001~012`）：Toast 四级语义/无障碍/去重/关闭、深色令牌化、字段内联与登录错误位置、429 警告+倒计时、退出一次性提示与退出全部设备入口；完成后执行 `TC-RB-UI-001~018` 全量回归并留浅/深色 × 桌面/移动截图。
3. 修复 API 契约边缘（`DEF-RB-API-001/002`）：`/api/v1/*` 未匹配路径与方法不允许返回统一 JSON 错误信封。
4. 提供一次性测试账号/邮箱与 SSH 只读授权后，补充注册-改密-注销全链路、429 后正确登录、业务 CRUD/导入、运维只读核验与跨租户 IDOR。
5. 确定禅道实例与导入字段映射，完成执行结果回填。

## 9. 产物索引

| 产物 | 路径 |
| --- | --- |
| 执行结果 CSV（127 行） | `output/ragbase_test_execution_20261224.csv` |
| 缺陷清单 CSV（16 条） | `output/ragbase_defect_list_20261224.csv` |
| 用例主表 / 步骤表（v2.1 基线） | `output/ragbase_enterprise_test_cases_v2.csv`、`output/ragbase_enterprise_test_case_steps_v2.csv` |
| 用例规范文档 | `docs/enterprise_test_case_spec_v2.md` |
| 线上截图与原始 JSON | `output/online_test_20261224/`（45 张 PNG；`phase1~5_results.json`、`api_security_results.json`、`login_field_validation.json`） |
| 可重跑脚本 | `tmp/live_qa_phase1.mjs` ~ `tmp/live_qa_phase5.mjs`、`tmp/live_qa_api_security.mjs` |

### 附录：截图索引（`output/online_test_20261224/`）

- 认证与字段提示：`01_login_desktop_1440x900.png`、`02_register_desktop_1440x900.png`、`03_forgot_desktop_1440x900.png`、`03_register_validation_desktop.png`、`03_register_password_policy.png`、`04_login_credential_error_desktop.png`、`04b_login_local_validation_desktop.png`、`04c_login_rate_limited.png`
- 登录后/退出/权限：`05_home_admin_desktop_1440x900.png`、`06_account_menu_admin_desktop.png`、`07_logout_success_login_notice.png`、`08_logout_notice_after_reload.png`、`09_home_userB_desktop_1440x900.png`、`09b_account_menu_userB_desktop.png`、`10_userB_admin_access_denied.png`
- 协议页移动端：`11_privacy_mobile_top_360x648.png`、`12_privacy_mobile_after_scroll_360x648.png`、`11_terms_mobile_top_360x648.png`、`12_terms_mobile_after_scroll_360x648.png`
- 移动端壳层：`13_login_mobile_360x648.png`、`14_home_mobile_360x648.png`、`15_sidebar_mobile_expanded_360x648.png`、`16_account_menu_mobile_360x648.png`
- 工作台 10 页：`20_page_*_desktop.png`
- 错误态/深色/Toast/校验/404：`21_error_state_knowledge_bases.png`、`22_dark_error_state_and_banner_probe.png`、`23_error_state_usage.png`、`24_error_state_knowledge_items.png`、`25_toast_info_restored.png`、`26_knowledge_items_import_disabled.png`、`27_toast_error_chat_create.png`、`28_toast_stacking_3.png`、`29_not_found_page.png`、`30_kb_create_modal.png`、`31_kb_create_validation.png`