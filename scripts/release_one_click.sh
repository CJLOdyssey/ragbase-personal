#!/usr/bin/env bash
#
# 本地一键发布：一条命令完成「取 CI 产物 → 校验 → 部署 → 版本比对 → 健康检查」。
#
# 为什么需要它：手工发布踩过两种坑——① 用本机陈旧 .next 上线，线上 BUILD_ID 与 CI 产物不一致却仍报成功；
# ② gh run download 偶发 EOF/挂起，脚本中途失败留下半成品。这里把两种坑都变成硬校验：
#   - 产物必须来自「当前 HEAD 的绿色 CI run」，BUILD_ID 必须与线上一致，否则整体失败；
#   - 下载失败只重试一次，仍失败即退出，不重跑后续步骤。
#
# 用法：
#   RAGBASE_HOST=root@1.2.3.4 RAGBASE_SSH_KEY=~/.ssh/deploy_key scripts/release_one_click.sh
#   RAGBASE_HOST=... scripts/release_one_click.sh --run 52077980584   # 指定 run
#   RAGBASE_HOST=... scripts/release_one_click.sh --dry-run           # 只校验不部署
#
# 环境变量：
#   RAGBASE_HOST           生产主机，必填
#   RAGBASE_SSH_KEY        部署私钥，必填
#   RAGBASE_REMOTE_ROOT    远端根目录，默认 /opt/ragbase
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

RED='\033[0;31m'; GREEN='\033[0;32m'; BOLD='\033[1m'; NC='\033[0m'
die() { printf "${RED}✗ %s${NC}\n" "$1" >&2; exit 1; }
step() { printf "${BOLD}%s${NC}\n" "$1"; }
ok() { printf "${GREEN}✓ %s${NC}\n" "$1"; }

DRY_RUN=false
RUN_ID=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --run) RUN_ID="${2:?--run 需要 run id}"; shift 2 ;;
    --dry-run) DRY_RUN=true; shift ;;
    -h|--help) sed -n '2,25p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done

REMOTE_ROOT="${RAGBASE_REMOTE_ROOT:-/opt/ragbase}"

# ---------- 1. 前置校验：工作树干净且已推送 ----------
step "== 前置校验"
[[ -z "$(git status --porcelain)" ]] || die "工作树有未提交改动，先提交再发布"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
HEAD_SHA="$(git rev-parse HEAD)"
SHA_SHORT="${HEAD_SHA:0:7}"
git fetch --quiet origin "$BRANCH" || die "无法拉取 origin/$BRANCH"
REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"
[[ "$HEAD_SHA" == "$REMOTE_SHA" ]] || die "本地 $SHA_SHORT 未推送（origin/$BRANCH=$REMOTE_SHA），先 push"
ok "工作树干净，$BRANCH @ $SHA_SHORT 已推送"

# ---------- 2. 选定绿色 CI run ----------
step "== 选定 CI run"
if [[ -z "$RUN_ID" ]]; then
  # gh run list 在本机版本无 --branch，改按 headSha 精确过滤（同 sha 的 run 属于同一提交，无需再按分支筛）
  RUN_ID="$(gh run list --limit 40 \
      --json databaseId,headSha,status,conclusion \
      --jq "[.[] | select(.headSha == \"$HEAD_SHA\" and .conclusion == \"success\")][0].databaseId")"
  [[ -n "$RUN_ID" && "$RUN_ID" != "null" ]] || die "当前提交还没有成功的 CI run，等 CI 绿后再发布"
fi
RUN_META="$(gh run view "$RUN_ID" --json headSha,conclusion,workflowName -q '"\(.headSha) \(.conclusion) \(.workflowName)"')"
RUN_SHA="$(echo "$RUN_META" | cut -d' ' -f1)"
RUN_CONC="$(echo "$RUN_META" | cut -d' ' -f2)"
[[ "$RUN_SHA" == "$HEAD_SHA" ]] || die "run $RUN_ID 属于 $RUN_SHA，不是当前 HEAD $HEAD_SHA"
[[ "$RUN_CONC" == "success" ]] || die "run $RUN_ID 结论是 $RUN_CONC，拒绝发布非绿色产物"
ok "run $RUN_ID（$RUN_CONC，对应 $SHA_SHORT）"

# ---------- 3. 取产物并校验 ----------
step "== 取构建产物"
ARTIFACT_DIR="tmp/one_click_artifact"
download_ok=false
for attempt in 1 2; do
  rm -rf "$ARTIFACT_DIR"; mkdir -p "$ARTIFACT_DIR"
  if gh run download "$RUN_ID" --name next-build --dir "$ARTIFACT_DIR" 2>/dev/null; then
    download_ok=true; break
  fi
  echo "  下载失败（第 $attempt 次）"
done
[[ "$download_ok" == "true" ]] || die "产物下载两次均失败，停止发布（不重跑后续步骤）"
[[ -f "$ARTIFACT_DIR/next-build.tgz" ]] || die "产物目录缺少 next-build.tgz"
tar tzf "$ARTIFACT_DIR/next-build.tgz" >/dev/null 2>&1 || die "next-build.tgz 已损坏（tar 校验失败）"
ARTIFACT_BUILD_ID="$(tar xzOf "$ARTIFACT_DIR/next-build.tgz" .next/BUILD_ID | tr -d '\n')"
[[ -n "$ARTIFACT_BUILD_ID" ]] || die "产物里读不到 BUILD_ID"
ok "产物完整：$(du -h "$ARTIFACT_DIR/next-build.tgz" | cut -f1)，BUILD_ID=$ARTIFACT_BUILD_ID"

# ---------- 4. 用产物替换本地 .next ----------
step "== 替换本地 .next"
rm -rf .next
tar xzf "$ARTIFACT_DIR/next-build.tgz" -C .
LOCAL_BUILD_ID="$(cat .next/BUILD_ID | tr -d '\n')"
[[ "$LOCAL_BUILD_ID" == "$ARTIFACT_BUILD_ID" ]] || die "解包后 BUILD_ID 不一致（$LOCAL_BUILD_ID ≠ $ARTIFACT_BUILD_ID）"
ok "本地 .next 已对齐产物：$LOCAL_BUILD_ID"

if [[ "$DRY_RUN" == "true" ]]; then
  rm -rf "$ARTIFACT_DIR"
  ok "dry-run 结束：可发布，未执行部署"
  exit 0
fi

# ---------- 5. 部署 ----------
step "== 部署到生产"
RAGBASE_HOST="${RAGBASE_HOST:?需要 RAGBASE_HOST}" \
RAGBASE_SSH_KEY="${RAGBASE_SSH_KEY:?需要 RAGBASE_SSH_KEY}" \
RAGBASE_REMOTE_ROOT="$REMOTE_ROOT" \
SKIP_BUILD=1 bash scripts/deploy_prod.sh

# ---------- 6. 线上版本与健康核验 ----------
step "== 线上核验"
SSH_KEY="${RAGBASE_SSH_KEY:?需要 RAGBASE_SSH_KEY}"
HOST="${RAGBASE_HOST:?需要 RAGBASE_HOST}"
REMOTE_BUILD_ID="$(ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$HOST" "cat $REMOTE_ROOT/current/.next/BUILD_ID" | tr -d '\n')"
[[ "$REMOTE_BUILD_ID" == "$ARTIFACT_BUILD_ID" ]] || die "线上 BUILD_ID=$REMOTE_BUILD_ID 与产物 $ARTIFACT_BUILD_ID 不一致（可能复用了旧产物）"
ok "线上 BUILD_ID 与 CI 产物一致：$REMOTE_BUILD_ID"

HEALTH="$(ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$HOST" "curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/v1/health")"
[[ "$HEALTH" == "200" ]] || die "线上健康检查返回 $HEALTH"
RELEASE_DIR="$(ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$HOST" "readlink -f $REMOTE_ROOT/current")"
ok "健康检查 200，release=$RELEASE_DIR"

rm -rf "$ARTIFACT_DIR"
printf "\n${GREEN}${BOLD}发布完成${NC}：%s → %s（BUILD_ID %s）\n" "$SHA_SHORT" "$RELEASE_DIR" "$ARTIFACT_BUILD_ID"
