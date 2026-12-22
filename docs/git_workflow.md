# Git 工作流与协作规范

- 状态：生效
- 版本：v1.0
- 更新日期：2026-12-22
- 适用范围：所有人类成员与 AI 定时任务
- 关联文档：`README.md`、`AGENTS.md`、`docs/development_task_queue.md`、`docs/ci_cd_and_release_standard.md`

## 1. 原则

1. `develop` 是可集成的开发基线，`main` 是已批准发布的稳定基线。
2. 任何提交都必须可独立理解、可验证、可回滚；禁止把未验证或半成品伪装成完成。
3. Git 元数据（分支名、提交信息、PR 标题与正文）必须自描述，不依赖任务队列或聊天记录才能理解。
4. 共享历史只追加，不通过强推改写；禁止在受保护分支上 force push。
5. 密钥、Cookie、验证码、真实用户隐私数据和本地环境文件永不进入 Git。

## 2. 分支模型

| 分支 | 用途 | 来源 | 合并目标 | 规则 |
|---|---|---|---|---|
| `main` | 可发布版本 | — | — | 受保护；只接受 PR；禁止直接推送、强推、删除 |
| `develop` | 日常集成与 AI 推进基线 | `main` 初始化后持续演进 | `main`（发布 PR） | 受保护；禁强推、禁删除；允许直接推送；线性历史 |
| `feature/<slug>` | 新功能或较大改动 | `develop` | `develop` | 通过 PR 合并；不直接推送 `main` |
| `fix/<slug>` | 非紧急缺陷修复 | `develop` | `develop` | 通过 PR 合并 |
| `docs/<slug>` | 纯文档变更 | `develop` | `develop` | 可合并到常规提交，较大文档集用 PR |
| `test/<slug>` | 测试补齐或测试基础设施 | `develop` | `develop` | 通过 PR 合并 |
| `chore/<slug>` | 工程、依赖、脚本、配置模板 | `develop` | `develop` | 依赖变更须符合 `docs/dependency_and_license_policy.md` |
| `hotfix/<slug>` | 生产紧急修复 | `main` | `main` 和 `develop` | 必须同时回合 `develop`，不得只修 `main` |

规则：

- 小型、低风险且范围单一的改动可直接提交到 `develop`；涉及多模块、迁移、认证、权限、支付/额度的改动由人类/多人协作时走分支 PR。
- AI 定时任务在单一执行者且无并行人类改动时，完成与 PR 同等的自检、定向测试和文档同步后，可直接提交并推送 `develop`；若改动触及 `main`、生产部署或存在并行人类改动，则必须停下并记录 `awaiting_human`。`main` 始终只接受 PR。
- 分支保持短生命周期；同一分支只解决一个主题，不顺手混入无关重构。
- 分支合并到 `develop` 后及时删除远端分支；本地未合并分支不得随意删除。

## 3. 分支命名

格式：`<type>/<slug>`。

- `type` 仅限 `feature`、`fix`、`docs`、`test`、`chore`、`hotfix`。
- `slug` 使用小写英文字母、数字和连字符，2–5 个英文词，例如 `auth-email-otp`、`kb-upload-dedupe`、`chat-sse-cancel`。
- 禁止中文、空格、下划线、括号、emoji、人名、日期和任务编号。
- 禁止使用 `feature/new`、`fix/bug`、`update` 等无法表达范围的名字。
- 禁止在分支名中写 `M0`–`M4`、`T00`–`T38`、对话 ID、定时任务 ID。

示例：

```text
feature/kb-hybrid-search
fix/chat-run-cancel
docs/ci-release-standard
chore/lock-dependency-versions
hotfix/email-otp-rate-limit
```

## 4. 提交信息

### 4.1 格式

```text
<type>(<scope>): <subject>

<body>

<footer>
```

- `subject` 使用祈使句，描述“做了什么”，不超过 72 个字符，不以句号结尾。
- `body` 按需说明“为什么改、影响范围、验证方式”，每行不超过 72 个字符；无必要时省略。
- 破坏性变更在 `type(scope)` 后加 `!`，并在 footer 写 `BREAKING CHANGE: 具体影响与迁移方式`。
- 一个提交只表达一个逻辑改动；不得把功能、重构、格式化、依赖升级混在一个提交里。

### 4.2 type

| type | 用途 |
|---|---|
| `feat` | 新增用户可见能力或对外接口行为 |
| `fix` | 修复缺陷或错误行为 |
| `refactor` | 不改变外部行为的结构重构 |
| `perf` | 性能优化 |
| `test` | 新增或修正测试，不改变生产行为 |
| `docs` | 仅文档或规范变更 |
| `chore` | 构建配置、脚本、依赖、工具链维护 |
| `build` | 构建系统或打包配置变更 |
| `ci` | CI/CD 配置变更 |
| `style` | 仅格式、空白、lint 自动修复，不改变逻辑 |
| `revert` | 回滚已有提交 |

### 4.3 scope

使用稳定的模块或领域名，小写英文，例如：

`auth`、`account`、`settings`、`kb`、`documents`、`import`、`chunks`、`search`、`chat`、`models`、`memory`、`usage`、`trash`、`backup`、`site`、`admin`、`ui`、`db`、`config`、`infra`、`deps`、`docs`、`ci`。

跨模块改动选择最主要影响域，必要时在正文列出其余模块；不要创造一次性的 scope。

### 4.4 示例

```text
feat(auth): add email otp verification
fix(chat): cancel upstream request when client disconnects
docs(api): add stable error code catalog
chore(deps): pin next to verified baseline
feat(db)!: replace vector column with halfvec index

BREAKING CHANGE: existing 4096-dimensional vector rows must be re-embedded into chunks.embedding with dimensions=2048.
```

### 4.5 外部标识禁令

- `M0`–`M4`、`T00`–`T38`、对话 ID、定时任务 ID、工具运行 ID 不得出现在分支名、提交标题/正文、PR 标题/正文、代码注释、TODO 和测试名中。
- 提交信息不得只写“完成任务”“按计划修改”“fix bug”“update”等空泛内容。
- 追踪关系由 `docs/development_task_queue.md` 的执行记录主动记录提交 hash；Git 历史不反向依赖任务编号。
- 关联外部 Issue 时仅在 footer 写 `Refs: #123`；标题和正文仍须完整自述变更，不得让 Issue 编号代替描述。

## 5. 提交粒度与提交前检查

提交前必须满足：

1. 仅包含本次逻辑改动的文件；审阅 `git diff --staged`，排除临时文件、调试输出、生成产物和无关格式变化。
2. 不包含任何密钥、`.env.local`、Cookie、验证码、真实用户数据、`tmp/` 产物或未授权素材。
3. 运行与改动直接相关的定向检查：类型检查、lint、相关单元/接口测试；涉及 UI 时附截图 diff 证据；涉及迁移时附迁移验证记录。
4. 提交信息符合本节格式，且不引用外部任务标识。
5. 不绕过 hook（禁止 `--no-verify`）；如 hook 本身有误，先修复或记录并走人类确认，不得静默跳过。

本地不默认运行全量测试；全量测试由远程 CI 执行。提交前检查通过后，再推送 `develop` 触发 CI。

## 6. PR 与合并

PR 标题使用与提交相同的 `<type>(<scope>): <subject>` 格式，正文至少包含：

- 变更目标与范围；
- 关键实现或设计取舍（必要时链接 `docs/documentation_and_decision_records.md` 中的决策记录）；
- 实际执行的验证命令与结果、证据路径；
- UI 改动附视觉验收结论（阈值、P0/P1 数量、截图路径）；
- 风险、回滚方式与未完成项；
- 关联 Issue 仅在需要时写 `Refs: #123`，不得只写任务编号。

合并规则：

- `develop` 保持线性历史；PR 采用 squash 或 rebase 后快进，禁止制造无意义 merge commit。
- `main` 只接受 `develop → main` 的发布 PR 或 `hotfix/* → main`；需要 CI 通过、保护规则满足、用户批准后由用户合并。
- 所有 review conversation 必须标记解决；不得用强制合并绕过失败检查。
- 当前只有单一 GitHub 账号时，不要求自审批准，但仍必须保留 PR、CI 和人工发布确认。

## 7. 发布、标签与热修复

- 版本遵循语义化版本 `vMAJOR.MINOR.PATCH`；公开上线版本为 `v1.0.0`，此前开发版本可使用 `v0.x.y`。
- 标签只打在通过发布门禁的 `main` 提交上，使用 annotated tag，并附发布摘要；仅在用户批准发布时创建。
- 发布 PR 必须包含：变更摘要、迁移说明、配置变更、验证结果、回滚步骤、已知限制。
- 热修复从 `main` 拉出 `hotfix/<slug>`，完成修复与验证后先 PR 合入 `main` 并打补丁标签，再回合 `develop`；回合不得丢失后续开发提交。
- 禁止在 tag 或发布后移动、覆盖已有 tag；错误发布通过新补丁版本修复，并保留事故记录。

## 8. AI 定时任务与冲突处理

1. 启动前执行 `git fetch origin develop`、`git checkout develop`、`git pull --ff-only`；工作区有未提交改动时先记录并保留，不覆盖。
2. 若本地分支与 `origin/develop` 分叉且存在未推送提交，先检查差异；只允许对未推送本地提交做 rebase 到 `origin/develop`，禁止 rebase 已推送提交。
3. 推送被拒绝时不得强推；重新 fetch 检查，必要时把本地改动重放到最新 `origin/develop` 后再提交。
4. 每个任务结束必须更新任务队列并提交推送 `develop`，执行记录写明实际提交 hash；无法推送时如实记录并标 `blocked`。
5. 同一任务连续两次因同一远程冲突失败，停止重试并记录冲突文件、commit 与所需人类操作。

## 9. 提交前检查清单

- [ ] 分支名符合 `<type>/<slug>`，未包含外部任务编号。
- [ ] 提交信息符合 Conventional Commits，自描述、单一逻辑改动。
- [ ] 未提交密钥、`.env.local`、临时文件、构建产物或真实用户数据。
- [ ] 已运行改动相关检查，失败项有解释与证据。
- [ ] PR 包含范围、验证、风险、回滚与必要决策记录。
- [ ] 不引用 `M0`–`M4`、`T00`–`T38`、对话或定时任务 ID；追踪由任务队列记录提交 hash。