#!/usr/bin/env bash
#
# 生产构建。它存在的唯一理由是：本机（4 GiB 内存、2 核、hpvs_fs 文件系统）
# 上直接跑 `next build` 会以三种方式失败，且失败时没有任何可读输出：
#
#   1. `.next` 里会出现 `.fuse*` 保留名文件，`rm -rf .next` 报 EBUSY / Directory not empty，
#      清理不掉就留下半成品产物，下一次构建读到脏状态；
#   2. 全量 Turbopack 编译峰值约 3.5 GiB，叠加任何残留 node 进程就会被内核 OOM Kill，
#      日志里只有一行 `Killed`；
#   3. `next build 2>&1 | tail -n` 会把输出缓冲到进程结束，构建期间完全静默，
#      看起来就像卡死。
#
# 因此这里固定四件事：单窗口构建锁、用改名代替删除、把堆限制在 1400 MiB、输出同时落盘。
# 并发构建会立即退出并返回 75，避免两个窗口互相覆盖 .next。
set -euo pipefail

cd "$(dirname "$0")/.."

LOG="tmp/build.log"
mkdir -p tmp/stale
LOCK_FILE="tmp/next_build.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[error] 已有窗口正在构建 .next（锁：$LOCK_FILE）；请等待该构建结束，不要并发执行构建。" >&2
  exit 75
fi

if pgrep -f "next-server" >/dev/null 2>&1; then
  echo "[warn] 检测到正在运行的 Next 服务；构建会替换 .next，可能中断该服务的截图或验收请求。" >&2
fi

BACKUP=""
if [ -d .next ]; then
  BACKUP="tmp/stale/next_$(date +%s)"
  # 不删除：沙箱文件系统拒绝 unlink .next/.fuse*，只能整体挪走
  mv .next "$BACKUP"
  if [ -d "$BACKUP/cache" ]; then
    mkdir -p .next
    # 同文件系统硬链接复用 Turbopack 缓存；Next 替换/新增缓存项时不会破坏旧备份。
    if cp -al "$BACKUP/cache" .next/cache 2>/dev/null; then
      echo "[i] 已复用上一轮 .next/cache"
    else
      echo "[warn] 未能复用上一轮 .next/cache，本次将冷构建" >&2
    fi
  fi
fi

START_TS=$(date +%s)
echo "==> 开始构建（全量；构建期间可用 tail -f $LOG 观察）"
set +e
NODE_OPTIONS=--max-old-space-size=1400 NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production \
  npx next build >"$LOG" 2>&1
STATUS=$?
set -e

if [ $STATUS -ne 0 ] || [ ! -f .next/BUILD_ID ]; then
  echo "构建失败，最后 20 行日志："
  tail -20 "$LOG"
  if [ -n "$BACKUP" ] && [ -d "$BACKUP" ]; then
    if [ -d .next ]; then
      mv .next "tmp/stale/next_failed_$(date +%s)" || true
    fi
    if mv "$BACKUP" .next; then
      echo "[i] 已恢复构建前的 .next"
    else
      echo "[warn] 恢复构建前的 .next 失败，原目录：$BACKUP" >&2
    fi
  fi
  exit 1
fi

END_TS=$(date +%s)
echo "==> 构建完成 BUILD_ID=$(cat .next/BUILD_ID)，用时 $((END_TS - START_TS)) 秒"
