#!/usr/bin/env bash
#
# 发布一个不可变 release 到生产机。
#
# 为什么需要脚本：手工部署曾两次踩同一个坑——只替换 .next 却忘了同步
# src/lib/db/migrations，结果新代码带着旧约束启动；以及历史 release 从不清理，
# 磁盘写满把 PostgreSQL 打崩。这两件事都在这里固化成步骤。
#
# 用法：
#   RAGBASE_HOST=root@1.2.3.4 \
#   RAGBASE_SSH_KEY=~/.ssh/deploy_key \
#   scripts/deploy_prod.sh
#
# 可选：
#   SKIP_BUILD=1            复用现有 .next（构建产物已在本地验证过）
#   ARTIFACT_RUN=<run-id>   从 GitHub Actions 拉取 next-build 产物，跳过本机构建
#                           （本机内存不足以跑 Turbopack 时用这条路径）
#   RAGBASE_REMOTE_ROOT     远端根目录，默认 /opt/ragbase
#   RAGBASE_ENV_FILE        远端环境文件，默认 $RAGBASE_REMOTE_ROOT/shared/config.env
set -euo pipefail

HOST="${RAGBASE_HOST:?需要设置 RAGBASE_HOST，例如 root@1.2.3.4}"
KEY="${RAGBASE_SSH_KEY:?需要设置 RAGBASE_SSH_KEY 指向部署私钥}"
REMOTE_ROOT="${RAGBASE_REMOTE_ROOT:-/opt/ragbase}"
ENV_FILE="${RAGBASE_ENV_FILE:-$REMOTE_ROOT/shared/config.env}"
RELEASE="$(date -u +%Y%m%dT%H%M%SZ)"
TARBALL="tmp/release_${RELEASE}.tgz"
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=no "$HOST")
SCP=(scp -i "$KEY" -o StrictHostKeyChecking=no -q)

cd "$(dirname "$0")/.."

if [ -n "${ARTIFACT_RUN:-}" ]; then
  echo "==> 拉取 CI 构建产物 run=$ARTIFACT_RUN"
  rm -rf tmp/artifact
  mkdir -p tmp/artifact
  gh run download "$ARTIFACT_RUN" --name next-build --dir tmp/artifact
  tar xzf tmp/artifact/next-build.tgz -C .
  echo "==> 产物 $(cat .next/BUILD_ID)"
elif [ "${SKIP_BUILD:-0}" != "1" ]; then
  scripts/build_prod.sh
fi
echo "==> 产物 $(cat .next/BUILD_ID)"

echo "==> 打包 .next、完整 src 与迁移"
tar czf "$TARBALL" .next src package.json next.config.ts
"${SCP[@]}" "$TARBALL" "$HOST:/tmp/"

echo "==> 远端准备 release $RELEASE"
"${SSH[@]}" bash -s <<REMOTE
set -euo pipefail
PREV=\$(readlink -f "$REMOTE_ROOT/current")
DST="$REMOTE_ROOT/releases/$RELEASE"
rm -rf "\$DST"
cp -a "\$PREV" "\$DST"
# 整个 src 一起替换：Worker 用 tsx 直接运行 src/workers/*，只换 .next 会让 Worker 跑旧代码。
rm -rf "\$DST/.next" "\$DST/src"
tar xzf "/tmp/$(basename "$TARBALL")" -C "\$DST"
mkdir -p "\$DST/tmp"
chown -R ragbase:ragbase "\$DST"

cd "\$DST"
echo "==> 远端配置校验"
CONFIG_ENV_FILE="$ENV_FILE" NODE_ENV=production NODE_OPTIONS=--max-old-space-size=512 \\
  timeout 120 ./node_modules/.bin/tsx scripts/check_config.ts

echo "==> 迁移前备份数据库与配置（失败即中止，旧版本保持运行）"
"\$DST/scripts/backup_database.sh" --root "$REMOTE_ROOT" --config "$ENV_FILE"

echo "==> 执行数据库迁移（失败即中止，current 仍指向旧版本）"
CONFIG_ENV_FILE="$ENV_FILE" NODE_OPTIONS=--max-old-space-size=512 \\
  timeout 300 ./node_modules/.bin/tsx scripts/db_migrate.ts

ln -sfn "\$DST" "$REMOTE_ROOT/current.next"
mv -Tf "$REMOTE_ROOT/current.next" "$REMOTE_ROOT/current"

systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
# Next 冷启动 1.5–4 秒，固定 sleep 会误判成发布失败（曾因此中断并漏掉 prune）。
for i in \$(seq 1 20); do
  if curl -fsS -o /dev/null http://127.0.0.1:3000/api/v1/health 2>/dev/null; then break; fi
  sleep 2
done
echo "BUILD_ID=\$(cat "\$DST/.next/BUILD_ID")"
systemctl is-active ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
curl -fsS -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:3000/api/v1/health
REMOTE

echo "==> 清理历史 release（只保留当前一份）"
"${SSH[@]}" "$REMOTE_ROOT/bin/prune_releases.sh" || true
rm -f "$TARBALL"
echo "==> 完成"
