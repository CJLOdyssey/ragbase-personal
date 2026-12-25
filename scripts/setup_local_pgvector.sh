#!/usr/bin/env bash
# 在本机复现线上向量检索能力：为 embedded PostgreSQL 编译并安装 pgvector 1.0.0。
#
# 背景：@embedded-postgres 只带运行期二进制，没有 server headers 与 pg_config，
# 因此需要从同版本 PostgreSQL 源码生成头文件，再借源码树的 PGXS 编译扩展。
# 目标版本与 docs/architecture_and_deployment.md 锁定的一致：PostgreSQL 19.0 + pgvector 1.0.0。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG="$ROOT/tmp/t21_services/node_modules/@embedded-postgres/linux-x64/native"
TMP="$ROOT/tmp"
PGVER=19.0
VECVER=1.0.0

command -v gcc >/dev/null || { echo "需要 gcc"; exit 1; }
command -v make >/dev/null || { echo "需要 make"; exit 1; }

# PostgreSQL 源码 configure 需要 bison/flex，但发布 tar 包已包含生成的解析器，
# 这里只提供版本号占位，不会真正触发生成步骤。
mkdir -p "$TMP/fakebin"
printf '#!/bin/sh\necho "bison (GNU Bison) 3.8.2"\n' > "$TMP/fakebin/bison"
printf '#!/bin/sh\necho "flex 2.6.4"\n' > "$TMP/fakebin/flex"
chmod +x "$TMP/fakebin/bison" "$TMP/fakebin/flex"
export PATH="$TMP/fakebin:$PATH"

cd "$TMP"
[ -f pg${PGVER}.tar.gz ] || curl -fsSL -o pg${PGVER}.tar.gz "https://ftp.postgresql.org/pub/source/v${PGVER}/postgresql-${PGVER}.tar.gz"
[ -d postgresql-${PGVER} ] || tar xzf pg${PGVER}.tar.gz
[ -d pgvector-${VECVER} ] || { curl -fsSL -o vector-gh.tar.gz "https://github.com/pgvector/pgvector/archive/refs/tags/v${VECVER}.tar.gz"; tar xzf vector-gh.tar.gz; }

cd postgresql-${PGVER}
[ -f config.status ] || ./configure --prefix="$TMP/pg19build" --without-readline --without-zlib --without-icu
make -C src/backend generated-headers
make -C src/include install
make -C src/makefiles install
make -C src/bin/pg_config install

cd ../pgvector-${VECVER}
make clean >/dev/null 2>&1 || true
# 直接用源码树里的 pgxs.mk：安装到 lib/postgresql/pgxs 时 top_srcdir 会算错一级。
make PG_CONFIG="$TMP/pg19build/bin/pg_config" PGXS="$TMP/postgresql-${PGVER}/src/makefiles/pgxs.mk"

mkdir -p "$PG/lib/postgresql" "$PG/share/postgresql/extension"
cp vector.so "$PG/lib/" "$PG/lib/postgresql/"
cp vector.control "$PG/share/postgresql/extension/"
cp sql/vector--${VECVER}.sql "$PG/share/postgresql/extension/"

echo "pgvector ${VECVER} 已安装到 $PG"
echo "下一步：npx tsx scripts/enable_pgvector_and_repair.ts"
