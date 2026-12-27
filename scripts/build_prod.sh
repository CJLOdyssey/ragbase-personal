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
# 因此这里固定三件事：用改名代替删除、把堆限制在 1400 MiB、输出同时落盘。
# 预计耗时 10–12 分钟（2 核全量），期间可用 `tail -f tmp/build.log` 观察。
set -euo pipefail

cd "$(dirname "$0")/.."

LOG="tmp/build.log"
mkdir -p tmp/stale

if [ -d .next ]; then
  # 不删除：沙箱文件系统拒绝 unlink .next/.fuse*，只能整体挪走
  mv .next "tmp/stale/next_$(date +%s)"
fi

echo "==> 开始构建（全量约 10-12 分钟）"
set +e
NODE_OPTIONS=--max-old-space-size=1400 NEXT_TELEMETRY_DISABLED=1 \
  npx next build >"$LOG" 2>&1
STATUS=$?
set -e

if [ $STATUS -ne 0 ] || [ ! -f .next/BUILD_ID ]; then
  echo "构建失败，最后 20 行日志："
  tail -20 "$LOG"
  exit 1
fi

echo "==> 构建完成 BUILD_ID=$(cat .next/BUILD_ID)"
