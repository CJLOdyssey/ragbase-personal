#!/usr/bin/env bash
# 快速启动/检查本机测试依赖：PostgreSQL 19 + pgvector + Redis + ragbase_test。
# 用法：bash scripts/start_local_test_services.sh [start|status|stop]
# 脚本只读取 config/.env.local 中的连接串，不打印任何密码。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ENV_FILE="${CONFIG_ENV_FILE:-$ROOT/config/.env.local}"
MODE="${1:-start}"
case "$MODE" in
  start|status|stop) ;;
  *)
    echo "Usage: bash scripts/start_local_test_services.sh [start|status|stop]" >&2
    exit 2
    ;;
esac

if [[ ! -f "$ENV_FILE" ]]; then
  echo "[error] 未找到配置文件：$ENV_FILE" >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[error] 需要 node 来读取环境变量和执行 Redis PING" >&2
  exit 1
fi

# 从 .env.local 读取连接串；最后几行输出解析后的参数。
mapfile -t ENV_VALUES < <(node - "$ENV_FILE" <<'NODE'
const envFile = process.argv[2];
process.loadEnvFile(envFile);

const db = new URL(process.env.DATABASE_URL || '');
const test = new URL(process.env.TEST_DATABASE_URL || '');
const redis = new URL(process.env.REDIS_URL || '');

if (!process.env.DATABASE_URL || !process.env.TEST_DATABASE_URL || !process.env.REDIS_URL) {
  console.error('[error] config/.env.local 缺少 DATABASE_URL / TEST_DATABASE_URL / REDIS_URL');
  process.exit(1);
}

const testDb = decodeURIComponent(test.pathname.replace(/^\//, ''));
const devDb = decodeURIComponent(db.pathname.replace(/^\//, ''));
if (!/test/i.test(testDb)) {
  console.error('[error] TEST_DATABASE_URL 的数据库名必须包含 test');
  process.exit(1);
}
if (testDb === devDb) {
  console.error('[error] TEST_DATABASE_URL 不能指向开发库');
  process.exit(1);
}
if (test.hostname !== db.hostname || (test.port || '5432') !== (db.port || '5432')) {
  console.error('[error] TEST_DATABASE_URL 必须与 DATABASE_URL 使用同一 PostgreSQL 实例');
  process.exit(1);
}

const admin = new URL(process.env.DATABASE_URL);
admin.pathname = '/postgres';

function line(value) {
  console.log(String(value ?? '').replace(/[\r\n]+/g, ' '));
}

line(process.env.DATABASE_URL);
line(process.env.TEST_DATABASE_URL);
line(process.env.REDIS_URL);
line(admin.toString());
line(db.hostname || '127.0.0.1');
line(db.port || '5432');
line(decodeURIComponent(db.username || ''));
line(decodeURIComponent(db.password || ''));
line(devDb);
line(testDb);
line(redis.hostname || '127.0.0.1');
line(redis.port || '6379');
line(decodeURIComponent(redis.password || ''));
NODE
)

if [[ ${#ENV_VALUES[@]} -lt 13 ]]; then
  echo "[error] 解析 config/.env.local 失败" >&2
  exit 1
fi

DATABASE_URL="${ENV_VALUES[0]}"
TEST_DATABASE_URL="${ENV_VALUES[1]}"
REDIS_URL="${ENV_VALUES[2]}"
ADMIN_URL="${ENV_VALUES[3]}"
PG_HOST="${ENV_VALUES[4]}"
PG_PORT="${ENV_VALUES[5]}"
PG_USER="${ENV_VALUES[6]}"
PG_DB="${ENV_VALUES[8]}"
TEST_DB="${ENV_VALUES[9]}"
REDIS_HOST="${ENV_VALUES[10]}"
REDIS_PORT="${ENV_VALUES[11]}"
REDIS_PASSWORD="${ENV_VALUES[12]}"

if [[ ! "$TEST_DB" =~ ^[A-Za-z0-9_]+$ ]]; then
  echo "[error] 测试库名只允许字母、数字、下划线：$TEST_DB" >&2
  exit 1
fi

# 定位 PostgreSQL 19。
PG_BIN_DIR="${PG_BIN_DIR:-}"
if [[ -z "$PG_BIN_DIR" ]]; then
  for candidate in /home/user/pg19/bin /opt/pg19/bin "$ROOT/tmp/pg19/bin"; do
    if [[ -x "$candidate/pg_ctl" && -x "$candidate/psql" ]]; then
      PG_BIN_DIR="$candidate"
      break
    fi
  done
fi
if [[ -z "$PG_BIN_DIR" || ! -x "$PG_BIN_DIR/pg_ctl" ]]; then
  echo "[error] 未找到 PostgreSQL 19（可用 PG_BIN_DIR 指定 pg_ctl/psql 所在目录）" >&2
  exit 1
fi
PG_LIB_DIR="$(cd "$PG_BIN_DIR/.." && pwd)/lib"
export LD_LIBRARY_PATH="$PG_LIB_DIR${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
if [[ -z "${PGDATA_DIR:-}" ]]; then
  if [[ -f /home/user/pgdata19_new/PG_VERSION ]]; then
    PGDATA_DIR="/home/user/pgdata19_new"
  else
    PGDATA_DIR="/home/user/pgdata19"
  fi
fi
PG_SOCKET_DIR="${PG_SOCKET_DIR:-/tmp}"
PG_LOG="${PG_LOG:-/tmp/ragbase_local_pg_${PG_PORT}.log}"

# 定位 Redis server。
REDIS_SERVER_BIN="${REDIS_SERVER_BIN:-}"
if [[ -z "$REDIS_SERVER_BIN" ]]; then
  for candidate in \
    /home/user/.local/redis-build/redis-7.2.5/src/redis-server \
    /usr/local/bin/redis-server \
    /usr/bin/redis-server; do
    if [[ -x "$candidate" ]]; then
      REDIS_SERVER_BIN="$candidate"
      break
    fi
  done
fi
if [[ -z "$REDIS_SERVER_BIN" || ! -x "$REDIS_SERVER_BIN" ]]; then
  echo "[error] 未找到 redis-server（可用 REDIS_SERVER_BIN 指定）" >&2
  exit 1
fi
REDIS_CONF="${REDIS_CONF:-/tmp/ragbase_local_redis_${REDIS_PORT}.conf}"
REDIS_PID="${REDIS_PID:-/tmp/ragbase_local_redis_${REDIS_PORT}.pid}"
REDIS_LOG="${REDIS_LOG:-/tmp/ragbase_local_redis_${REDIS_PORT}.log}"

pg_running() {
  "$PG_BIN_DIR/pg_ctl" -D "$PGDATA_DIR" status >/dev/null 2>&1
}

pg_ready() {
  "$PG_BIN_DIR/pg_isready" -h "$PG_HOST" -p "$PG_PORT" -q >/dev/null 2>&1
}

redis_cmd() {
  # 通过原始 RESP 协议发送 AUTH/PING 或 SHUTDOWN，不依赖 redis-cli。
  REDIS_HOST="$REDIS_HOST" REDIS_PORT="$REDIS_PORT" REDIS_PASSWORD="$REDIS_PASSWORD" \
    REDIS_COMMAND="$1" node <<'NODE'
const net = require('net');
const host = process.env.REDIS_HOST || '127.0.0.1';
const port = Number(process.env.REDIS_PORT || 6379);
const pass = process.env.REDIS_PASSWORD || '';
const command = process.env.REDIS_COMMAND || 'PING';
function encode(args) {
  return '*' + args.length + '\r\n' + args.map((arg) => {
    const text = String(arg);
    return '$' + Buffer.byteLength(text) + '\r\n' + text + '\r\n';
  }).join('');
}
// AUTH 与 PING/SHUTDOWN 必须是两个独立的 RESP 命令；
// 混在同一数组会被当成 AUTH <username> <password> 三参数形式。
let payload = '';
if (pass) payload += encode(['AUTH', pass]);
payload += command === 'SHUTDOWN' ? encode(['SHUTDOWN', 'NOSAVE']) : encode([command]);

const socket = net.createConnection({ host, port: Number(port) });
const timer = setTimeout(() => {
  socket.destroy();
  process.exit(2);
}, 2000);
let buffer = '';
let closed = false;

socket.on('connect', () => socket.write(payload));
socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  if (command === 'PING' && buffer.includes('+PONG')) {
    clearTimeout(timer);
    socket.destroy();
    process.exit(0);
  }
  if (buffer.startsWith('-')) {
    clearTimeout(timer);
    socket.destroy();
    process.exit(1);
  }
});
socket.on('close', () => {
  if (command === 'SHUTDOWN' && !closed) {
    closed = true;
    clearTimeout(timer);
    process.exit(0);
  }
});
socket.on('error', () => {
  clearTimeout(timer);
  process.exit(2);
});
NODE
}

redis_ready() {
  redis_cmd PING >/dev/null 2>&1
}

wait_for_pg() {
  local i
  for i in $(seq 1 60); do
    if pg_ready; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

wait_for_redis() {
  local i
  for i in $(seq 1 60); do
    if redis_ready; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

psql_exec() {
  "$PG_BIN_DIR/psql" "$@" -v ON_ERROR_STOP=1
}

start_pg() {
  if pg_ready; then
    echo "[ok] PostgreSQL 已在运行：$PG_HOST:$PG_PORT"
    return 0
  fi
  if pg_running; then
    if wait_for_pg; then
      echo "[ok] PostgreSQL 已启动：$PG_HOST:$PG_PORT"
      return 0
    fi
    echo "[error] PostgreSQL 进程存在但端口未就绪：$PG_HOST:$PG_PORT" >&2
    return 1
  fi

  local start_ts
  start_ts=$(date +%s%3N)
  "$PG_BIN_DIR/pg_ctl" -D "$PGDATA_DIR" \
    -o "-p $PG_PORT -k $PG_SOCKET_DIR -c listen_addresses=$PG_HOST" \
    -l "$PG_LOG" -w -t 20 start >/dev/null
  wait_for_pg || {
    echo "[error] PostgreSQL 启动超时，查看日志：$PG_LOG" >&2
    tail -n 30 "$PG_LOG" >&2 || true
    return 1
  }
  local end_ts
  end_ts=$(date +%s%3N)
  echo "[ok] PostgreSQL 已启动：$PG_HOST:$PG_PORT（$((end_ts - start_ts)) ms）"
}

start_redis() {
  if redis_ready; then
    echo "[ok] Redis 已在运行：$REDIS_HOST:$REDIS_PORT"
    return 0
  fi

  local start_ts
  start_ts=$(date +%s%3N)
  local escaped_password
  escaped_password=$(printf '%s' "$REDIS_PASSWORD" | sed 's/\\/\\\\/g; s/"/\\"/g')
  umask 077
  {
    printf 'bind %s\n' "$REDIS_HOST"
    printf 'port %s\n' "$REDIS_PORT"
    printf 'requirepass "%s"\n' "$escaped_password"
    printf 'protected-mode yes\n'
    printf 'daemonize yes\n'
    printf 'dir /tmp\n'
    printf 'save ""\n'
    printf 'appendonly no\n'
    printf 'pidfile %s\n' "$REDIS_PID"
    printf 'logfile %s\n' "$REDIS_LOG"
  } > "$REDIS_CONF"

  "$REDIS_SERVER_BIN" "$REDIS_CONF" >/dev/null
  wait_for_redis || {
    echo "[error] Redis 启动超时，查看日志：$REDIS_LOG" >&2
    tail -n 30 "$REDIS_LOG" >&2 || true
    return 1
  }
  local end_ts
  end_ts=$(date +%s%3N)
  echo "[ok] Redis 已启动：$REDIS_HOST:$REDIS_PORT（$((end_ts - start_ts)) ms）"
}

ensure_test_db() {
  local exists
  exists=$(psql_exec "$ADMIN_URL" -At -c "SELECT 1 FROM pg_database WHERE datname = '$TEST_DB'")
  if [[ "$exists" != "1" ]]; then
    local start_ts
    start_ts=$(date +%s%3N)
    psql_exec "$ADMIN_URL" -q -c "CREATE DATABASE \"$TEST_DB\"" >/dev/null
    local end_ts
    end_ts=$(date +%s%3N)
    echo "[ok] 已创建测试库 $TEST_DB（$((end_ts - start_ts)) ms）"
  else
    echo "[ok] 测试库已存在：$TEST_DB"
  fi

  psql_exec "$TEST_DATABASE_URL" -q \
    -c "SET client_min_messages TO WARNING" \
    -c "CREATE EXTENSION IF NOT EXISTS vector" >/dev/null
  local ext_version
  ext_version=$(psql_exec "$TEST_DATABASE_URL" -At -c "SELECT extversion FROM pg_extension WHERE extname = 'vector'")
  if [[ -z "$ext_version" ]]; then
    echo "[error] 测试库 $TEST_DB 未安装 vector 扩展" >&2
    return 1
  fi
  echo "[ok] 测试库就绪：$TEST_DB（pgvector $ext_version）"
}

print_status() {
  local failed=0
  if pg_ready; then
    echo "[ok] PostgreSQL：$PG_HOST:$PG_PORT 可用"
  else
    echo "[--] PostgreSQL：$PG_HOST:$PG_PORT 未运行"
    failed=1
  fi
  if redis_ready; then
    echo "[ok] Redis：$REDIS_HOST:$REDIS_PORT 可用"
  else
    echo "[--] Redis：$REDIS_HOST:$REDIS_PORT 未运行"
    failed=1
  fi
  if [[ "$failed" -eq 0 ]]; then
    local db_exists
    db_exists=$(psql_exec "$ADMIN_URL" -At -c "SELECT 1 FROM pg_database WHERE datname = '$TEST_DB'" 2>/dev/null || true)
    if [[ "$db_exists" == "1" ]]; then
      echo "[ok] 测试库：$TEST_DB 已存在"
    else
      echo "[--] 测试库：$TEST_DB 不存在"
      failed=1
    fi
  fi
  echo "[i] 测试连接串已包含在 config/.env.local 中，脚本不会打印凭据。"
  return "$failed"
}

case "$MODE" in
  start)
    start_pg
    start_redis
    ensure_test_db
    echo "[done] 本地测试依赖已就绪；可运行定向单测或单文件集成分片（--maxWorkers=1）。"
    ;;
  status)
    print_status
    ;;
  stop)
    if redis_ready; then
      redis_cmd SHUTDOWN >/dev/null 2>&1 || true
      echo "[ok] 已请求停止 Redis：$REDIS_HOST:$REDIS_PORT"
    else
      echo "[i] Redis 未运行"
    fi
    if pg_running; then
      "$PG_BIN_DIR/pg_ctl" -D "$PGDATA_DIR" -m fast -w -t 20 stop >/dev/null
      echo "[ok] 已停止 PostgreSQL：$PGDATA_DIR"
    else
      echo "[i] PostgreSQL 未运行"
    fi
    ;;
esac
