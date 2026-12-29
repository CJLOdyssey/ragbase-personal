# 发布记录（按时间倒序追加，不维护版本号）

<!-- source: docs/releases/release_log.md -->
## 1. 2026-12-26 发布（develop / b59b476，原 releases/release_log.md）

> 决策：按 **A 路径**发布——在生产主机上直接从 `develop` 的 `b59b476` 出包，不经过 `main` 合并。
> 记录人：AI（生成摘要）；批准与执行：项目负责人 + 受控生产主机。

### 1. 发布基准

| 项 | 值 |
| --- | --- |
| 分支 | `develop`（跳过 `main`，`main` 仍停在 `43716b1` 初始提交） |
| 提交 | 代码基准 `b59b476`（模型面板条目统一 40 高）；其后只有发布文档追加，不影响运行时代码，部署取 `develop` HEAD 即可 |
| 相对 `main` | 领先 **119** 个提交（本次上线会把生产代码一次性对齐到 `develop` HEAD） |
| 工作树 | 干净（`deploy_release.sh` 要求，未提交改动会被脚本拒绝） |

### 2. 本次含的迁移

| 迁移 | 内容 | 幂等性 |
| --- | --- | --- |
| `0014_chat_runs_reasoning_effort` | `chat_runs` 增加可空列 `reasoning_effort varchar(12)` + 值域 check（low/medium/high/xhigh/max） | `ADD COLUMN IF NOT EXISTS` + `DO $$ pg_constraint $$`，重跑不失败 |
| `0015_reasoning_effort_five_tiers` | `DROP CONSTRAINT IF EXISTS` 后重建五值 check | 幂等 |

注意：`0014` 原先在 journal 里的 `when` 比 `0013` 小 12.7 小时，Drizzle 会判为过期条目**静默跳过**，导致列不建出来、代码插入即报 `column does not exist`。本次已把 `when` 修正为 `1798310400001`，并由 `tests/unit/db_migration_order.test.ts` 守卫。

### 3. 门禁证据

- `tsc --noEmit`：通过
- `eslint`（改动文件）：通过
- `npm run build`：通过
- 定向 Vitest：`ui_chat_home` / `ui_chat_page` / `theme_token_guard` / `ui_feedback_contract` / `ui_reasoning` / `chat_client` / `db_migration_order` 共 **67 项通过**
- `scripts/deploy_release.sh --dry-run`：**8/8 步通过**（配置校验 → 备份 → 归档 → 依赖与构建 → 迁移 → 切链 → 重启 → 健康检查/自动回滚）
- CI：push `develop` 已触发全量工作流，执行结果以 GitHub Actions 为准（本机无法读取 Actions 运行列表）

### 4. 执行步骤（在 /opt/ragbase 生产主机）

```bash
# 0) 确认基准与干净工作树
cd <仓库工作副本>
git fetch origin develop
git checkout b59b476
git status --porcelain   # 必须为空

# 1) 一键发布：配置校验 → 备份库与配置 → 归档到 releases/<ts> → npm ci + build
#    → db:migrate → 原子切 current → 重启 web/worker → /api/v1/health，失败自动回滚
bash scripts/deploy_release.sh --config /opt/ragbase/shared/config.env --reload-nginx
```

脚本会打印 `releases/<timestamp>`，记下来用于回滚。

### 5. 冒烟清单（发布后立即执行）

1. `/api/v1/health` 返回 `status: ok`
2. `/api/v1/site-config` 返回站名、logo、ICP 号正常
3. 邮箱密码登录成功，进入首页
4. 输入区：点击模型胶囊 → 面板自上而下为「模型列表 → 添加模型 ↗ → 分割线 → 推理强度 高 ›」；点推理强度浮出五档（低/中/高/极高/最高），选中打勾
5. 发一条问题：带档位请求成功、无 400；回答正常流式返回
6. 上传一个小文件，等待索引完成
7. 建库 / 回收站 / 站点配置各点一次

### 6. 回滚

```bash
bash scripts/rollback_release.sh --root /opt/ragbase \
  --config /opt/ragbase/shared/config.env \
  --previous-of /opt/ragbase/releases/<本次时间戳>
```

数据库迁移向后兼容：`reasoning_effort` 为可空列，旧版本代码不读该列也能正常工作，回滚代码不需要删列；不要执行逆向 DDL。

### 7. 观察期（≥30 分钟）

- 5xx 数量、`chat_runs` 写入失败、`reasoning_effort` check 违反
- 导入队列堆积、清理任务、备份任务
- 模型服务失败率与首字延迟
- SMTP 失败、内存与磁盘水位

### 8. 已知风险

1. **一次跨 119 个提交**：生产会直接对齐 `develop` HEAD，而不是只上本轮几处输入框改动。上线前请确认这段时间内 `develop` 上没有未验证的功能。
2. **模型名与知识库来自真实接口**：面板空态（没有可用模型/知识库）属于正常分支，不应视为故障。
3. e2e 视觉与交互断言需要真实实例，本机无 DB/Redis，未在发布前执行；发布后靠第 5 节冒烟覆盖。

### 9. 执行结果（2026-12-26 17:12 CST）

| 项 | 结果 |
| --- | --- |
| 发布目录 | `/opt/ragbase/releases/20261226T090301Z`（BUILD_ID `CFDJee4gcar_-5xSLosM2`） |
| 基准提交 | `d9d1b86`（代码基准 `b59b476`） |
| 迁移 | 16/16 应用；`chat_runs.reasoning_effort` 可空列存在，五值约束生效 |
| 备份 | `database_20261226T090303Z.dump`（`pg_restore --list` 通过） |
| 服务 | web + 三个 worker + nginx 全 active，`-p err` 日志为空 |
| 健康检查 | 重启窗口两次 502 后 200，脚本判定 `deploy complete` |
| 冒烟 1–3、5 | 通过：health 200、site-config 200、`/` 307、`/login` `/register` `/privacy` 200、CSS 产物含 `.cmp-effort-pop` / `.is-effort` / `.cmp-pop.is-model` |
| 冒烟 4（登录后面板与五档实点） | 未执行：需可用账号，避免触发真实登录验证码 |
| 回滚目标 | `20261225T231309Z`、`20261225T173705Z` 保留 |

<!-- source: docs/releases/release_log.md -->
## 2. 2026-12-27 发布（develop / 66aa5d9，原 releases/release_log.md）

> 记录人：AI（生成摘要）；批准与执行：项目负责人 + 受控生产主机。
> 本批含「首字等待总预算」性能修复、写入类契约扫描脚本与 T38 合规核验清单。

### 1. 发布基准

| 项 | 值 |
| --- | --- |
| 分支 | `develop` |
| 提交 | `66aa5d9`（feat(chat): 首个 delta 前加 25s 总预算并补写入类契约扫描与 T38 合规清单） |
| CI | run `52077980584` success（wall≈99s） |
| 构建产物 | 下载 CI artifact `next-build`，`BUILD_ID=1KFT5c-fIKCS2d7vMIzA6` |
| release 目录 | `/opt/ragbase/releases/20261227T080409Z` |
| 迁移 | 20/20 applied（本批无新增迁移） |

### 2. 本次变更

| 文件 | 内容 |
| --- | --- |
| `src/lib/model/chat_client.ts` | 新增 `CHAT_FIRST_CONTENT_BUDGET_MS = 25_000` |
| `src/lib/chat/service.ts` | 首个 delta 前按剩余预算缩短每次首字超时；剩余 ≤1s 直接判超时；切 fallback 重置预算 |
| `tests/unit/chat_provider_retry.test.ts` | 新增「首个 delta 之前的等待有独立预算」4 例 |
| `scripts/contract_sweep_writes.mjs` | 新增：隔离资源实测写入类端点，`finally` 软删 + 彻底清除并核验零残留 |
| `docs/archive/history.md` | 新增：T38 合规实测清单（含人类决策与 4 项待人类提供项） |
| `docs/platform/delivery.md` | 新增「写入类端点实测」小节 |

### 3. 门禁证据

- `tsc --noEmit`：通过
- `eslint`（改动文件）：通过
- `prettier --check`（改动文件 + 文档）：通过
- 定向单测：`chat_provider_retry` + `chat_client` 共 10 例全绿
- 契约扫描（生产）：只读 `pass 41 / fail 0 / skip 52`；写入类 `pass 15 / fail 0`，跑完活库与回收站零残留
- 部署后：`systemctl` 三个 unit 均 active，`/api/v1/health` 200

### 4. 部署事故与纠正（记录在案）

- 首次部署误用本地陈旧 `.next`（`BUILD_ID=qw1_LLY1Oh6T6YKf1PgsW`），线上产物与 CI artifact 不一致。发现方式：比对 artifact 内 `BUILD_ID` 与线上 `/opt/ragbase/current/.next/BUILD_ID`。
- 纠正：`rm -rf .next` 后用 artifact 重新解包，重量 `20261227T080409Z`，线上 `BUILD_ID` 与 artifact 一致，并在线上 chunk 内确认存在 `b=r.i-a; if(b<=1e3)` 的预算分支。
- 结论：`SKIP_BUILD=1` 只在确认 `.next` 来自本次 CI 产物时使用；跨批复用会把旧产物带上线。

### 5. 部署后线上复测（首字 / 总时长）

| 模型 | 首字 | 总时长 | 结果 |
| --- | --- | --- | --- |
| 默认 `DeepSeek-V4.1-Flash` | 11397ms | 12544ms | ok |
| 显式 `Qwen3.8-Flash-Next` | 13463ms | 14042ms | ok |

- 同日更早（部署前）实测：默认 28452ms、Qwen 首字超时 47s 后报 `MODEL_UNAVAILABLE`。
- 该轮服务商已部分恢复（基线 1773ms 仍差 6–8 倍），故本次数据同时反映「上游变快」与「不再 15s 误杀重试」两个因素；25s 总预算的兜底效果由单测与 chunk 证据保证，不以单轮时延冒充。
- 复测产生的会话已删除并 `trash/purge`，库里 `latency-*` / `probe-*` 会话 0、孤儿 run 0。

### 6. 本地一键发布落地并完成端到端验证

- 新增 `scripts/release_one_click.sh`：工作树干净且已推送 → 自动选中当前 HEAD 的绿色 CI run → 下载产物（失败只重试一次）→ tar 与 `BUILD_ID` 校验 → 用产物替换本地 `.next` → 调 `deploy_prod.sh SKIP_BUILD=1` → 比对线上 `BUILD_ID` 与产物一致 → 健康检查 200 → 打印 release 路径。
- 该脚本自身经过三次真机迭代（`gh run list --branch` 不支持 → 改按 `headSha` 过滤；`workflowName` 字段不存在 → 改 `name`），最终一次完整跑通。
- 验证结果：`a19790c` → release `20261227T083556Z`，`BUILD_ID=n_ja9BXYw5C8x7LybNgl3`，线上与产物一致，三个 unit active，公网 `/api/v1/health` 200。
- 第 4 节的“陈旧产物上线”事故由此脚本的 `BUILD_ID` 比对从流程上堵住，不再依赖人工记忆。

### 7. 政策文案 v2.1（个人备案口径）与身份信息清理

- **变更**：`运营方：RagBase 服务运营方` → `运营方：RagBase（个人运营者）`（元信息、第 1 节首段、联系方式项共 6 处），`POLICY_VERSION` v2.0 → v2.1，生效日期 2026-12-24 → 2026-12-27。布局与其余条款未动。
- **发布**：`a747e03` → release `20261227T090114Z`，`BUILD_ID=41YB7Xm_uD4-qLpeghZBm`，线上 `/privacy` `/terms` 均 200 且正文已是 v2.1。
- **截图拍板**：`output/ui_evidence/privacy_before_after/{privacy,terms}_{before,after}_1440.png`，人类 2026-12-27 通过。
- **身份信息清理**：
  - `tests/unit/legal_policy_content.test.ts` 原先直接写死姓名与个人邮箱做「不得出现」断言，等于把它们留在仓库里；已改为结构化断言（运营方字段必须等于固定主体表述）+ 个人邮箱域名黑名单（`@qq.com`/`@163.com`/`@126.com`/`@gmail.com`），守卫本身不再含真实身份。
  - 删除工具结果落盘目录 `.tmp-tool-results/`（含历史对话中的姓名、邮箱与口令明文），该目录本就被 `.gitignore` 忽略，仅存在于本机。
  - 脱敏 `output/` 下证据文件：`dependency_report/licenses_raw.json`、`online_test_20261224/phase2_results.json` 中的姓名/个人邮箱/口令替换为「（已脱敏…）」占位。
  - 复查结果：工作区对姓名、个人邮箱、口令的匹配为 0（`config/.env.local` 中的 `ADMIN_EMAILS` 属本地运行配置、不入库，保留）。
- **仍未消除的历史暴露（需人类决策）**：姓名出现在 `96cca6c`、`e94a75f`、`b927b43`、`e544e9d` 四个提交，个人邮箱出现在 6 个提交，仓库当前为 **public**。清理历史需改写提交并用 `git push --force`，属不可逆操作，默认禁止，需人类明确授权（可选：① 把仓库改为 private；② 授权用 `git filter-repo` 改写后强推；③ 接受现状）。

### 8. 敏感身份信息的历史改写（2026-12-27 执行，人类授权）

- **授权**：人类选择「改写历史并强推」（选项 2），明确知悉不可逆。
- **范围**：全部 185 个提交；把姓名 `（已脱敏姓名）` 与个人邮箱 `（已脱敏邮箱）` 两处字面量在所有提交里替换为脱敏占位。口令未进入过历史（`git log -S` 为 0），无需处理。
- **前置备份**：`/home/user/backup/ragbase-pre-filter-20261227T091826Z.bundle`（`git bundle --all`，3.2M）。
- **流程**：备份 → 临时放开 `develop`/`main` 的 allow_force_pushes（原值 `enforce_admins=true`、`allow_deletions=false`、`required_linear_history=true`）→ `git filter-repo --replace-text` → 强推 `develop`（`main` 内容不含身份信息、哈希未变，`Everything up-to-date`）→ **恢复分支保护为原值**。
- **核验**：从远端全新 `--mirror` 克隆后 `git log --all -S` 对姓名与邮箱均为 **0**；提交总数 185 与改写前一致。
- **哈希变更**：全部提交哈希已变化，`develop` 现为 `8062584`。文档里引用的旧哈希已按 `.git/filter-repo/commit-map` 精确重映射（`development_task_queue`、`online_test_report_20261224`、`release_20261226`、`release_20261227`、`t38_compliance_checklist`、`testing_standards`、`ui_fidelity_and_acceptance` 共 7 份），校验后无令牌仍指向旧哈希。
- **残留边界**：GitHub 侧被丢弃的对象在服务端 GC 前仍可能通过旧 SHA 直接访问，且任何既有 clone/fork 仍保有旧历史。彻底消除需 GitHub 支持介入或删除重建仓库；本仓库为 public，若仍需强保障，可再执行「改 private」。

## 3. 2026-12-29 发布（develop / ba8e98d，批次 12 T38 上线总验收）

> 记录人：AI（生成摘要）；批准与执行：项目负责人（授权「T38 授权；差异已过目，修复指纹并重签」）+ 受控生产主机。
> 本批含 T35 视觉指纹修复与重签后、T38 生产部署、密钥轮换、生产冒烟与资源清理。

### 1. 发布基准

| 项 | 值 |
| --- | --- |
| 分支 | `develop` |
| 提交 | `ba8e98d`（fix(ci): 同机视觉差分返回采集结果参与比较） |
| CI | run `52489650755` success（build、e2e 2 shard、integration 4 shard、migration、security、static、unit、visual 5m49s 全绿；`release-gate` push 事件 skipped） |
| 构建产物 | GitHub Actions artifact `next-build`（103MB），`BUILD_ID=l8FcIIPOvh4s51L3L7tqd` |
| release 目录 | `/opt/ragbase/releases/20261229T093052Z` |
| 迁移 | 20 → 23 applied（`0020_model_type_image`、`0021_drop_kb_avatar`、`0022_rerank_and_rewrite`） |
| 备份 | `/opt/ragbase/shared/backups/database_20261229T093157Z.dump`（127K，`pg_restore --list` 通过；并实际恢复到临时库 `ragbase_t38_restore_check`，校验 27 张公共表/20 条迁移后删除） |

### 2. 密钥轮换（未入库）

- 主密钥信封：原生产仅有 `APP_ENCRYPTION_KEY`（默认 k1）；轮换生成新 32 字节密钥并设 `APP_ENCRYPTION_KEY_ID=k2`，旧 k1 暂置 `APP_ENCRYPTION_PREVIOUS_KEYS`。
- 模型密钥重加密：`rotate_model_keys` dry-run 扫描 2 行（pending_reencrypt=2、unreadable=0）→ apply（reencrypted=2、unreadable=0）→ verify（already_primary=2、pending=0、unreadable=0）。
- `SESSION_SECRET` 同步轮换为新随机值；随后移除 `APP_ENCRYPTION_PREVIOUS_KEYS`，重启 web/import-worker/cleanup-worker/backup-worker 4 个 unit 均 active、health 200，`config.env` 为 `ragbase:ragbase 600`。
- 旧配置备份 `config.env.t38bak`、`backups/config_20261229T093157Z.env` 已 shredded 删除；日志 `tmp/t38_rotate_{dryrun,apply,verify}.log`。

### 3. 生产冒烟（30/30）

- 报告 `output/t38_prod_smoke_report.json`（日志 `tmp/t38_prod_smoke_run5.log`）：公网/站点配置 6 项；注册、密码登录、SMTP 接口（register 与 delete_account 均返回 204，收件箱到达未人工确认）4 项；克隆管理员模型配置并逐模型连接测试：DeepSeek 14732ms、GLM 10289ms、Qwen 28740ms 均 ok，Embedding 939ms ok；建库/小文件上传/异步索引进度 100；混合检索 `mode=hybrid degraded=false hit_count=1 citations=1`（1022ms）；流式问答 HTTP 200、14794ms、命中关键字；回收站软删/恢复；注销后残余核验全 0。
- 排障记录：前几轮冒烟出现 `retrieval.embedding_fallback` 的 `MODEL_UNAVAILABLE` 与导入失败；查日志与 `import_jobs.error_message` 确认是上游 AMD OneClick 限流 `HTTP 429`（`Retry-After: 10`，文案上限 4 请求/分钟），非代码路径故障；直连 Embedding 得 2048 维成功。按 4 RPM 节拍（模型调用间隔 16–45s）重跑通过。
- 清理：合成账号/知识库/会话/验证码全部清除（`auth_email_codes` 按设计保留 30 天仅哈希，合成记录随后主动删除）；生产临时脚本与 `shared/config.env.t38k2` 已删除。

### 4. 已知限制与回滚口径

- 上游凭据（AI/Embedding/SMTP/OSS）需人类在服务商控制台吊销更换；AI 无法生成真实上游 Key。
- AMD OneClick 账号上游限流 4 请求/分钟；应用未加自动 Retry-After 重试，突发时检索降级为关键词、导入任务 3 次快速重试可能失败，建议升级 AMD 额度或后续批次补 429 退避重试。
- 外部监控告警通道未配置、上线后 30 分钟观察未执行；SMTP 实测到发送接口 204，收件箱到达未人工确认。
- 回滚限制：本次新增迁移 `0021_drop_kb_avatar` 为破坏性丢列；旧 release 已被 `prune_releases.sh` 清理，k1 旧密钥已销毁。代码回退不可直接切旧目录，只能先以 `database_20261229T093157Z.dump` 恢复数据库并重新部署旧代码；恢复会丢失发布后新写入数据。

### 5. 关联提交与验证

- T34 安全回归、T37 部署/CI 脚本修复、T35 E2E 与指纹修复/基线重签：`ebe2926`、`bb682f8`、`33dcaa8`、`235303a`、`c76e7d3`、`ba8e98d`；配套 CI 红灯修复记录见 `docs/status/development_task_queue.md` §8。
- 生产部署后 4 units active、公网 `/api/v1/health` 200、线上 `BUILD_ID` 与产物一致；`docs/platform/delivery.md`、`docs/archive/history.md`、`docs/status/development_task_queue.md` 已同步。
