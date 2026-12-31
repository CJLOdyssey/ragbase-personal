#!/usr/bin/env bash
# Local Next.js web service control (no build, no e2e, no visual regression).
# Usage: scripts/local/service.sh start|stop|restart|status
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

CMD="${1:-status}"
RUN_DIR="$ROOT/.local/run"
LOG_DIR="$ROOT/.local/logs"
PID_FILE="$RUN_DIR/web.pid"
LOG_FILE="$LOG_DIR/web.log"

if [ -f config/.env.local ]; then
  # shellcheck disable=SC1091
  set -a; . config/.env.local; set +a
fi
PORT="${PORT:-3000}"

mkdir -p "$RUN_DIR" "$LOG_DIR"

is_running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

start() {
  if is_running; then
    echo "Web already running (pid $(cat "$PID_FILE"))."
    return 0
  fi
  if [ ! -d node_modules ]; then
    echo "node_modules missing: run npm ci first." >&2
    exit 1
  fi
  nohup npx next dev --hostname 127.0.0.1 --port "$PORT" >"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"
  echo "Started web dev server on http://127.0.0.1:$PORT (pid $(cat "$PID_FILE"), log $LOG_FILE)."
  echo "Import worker (optional, separate terminal): npm run worker:import"
}

stop() {
  if is_running; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      is_running || break
      sleep 1
    done
    if is_running; then kill -9 "$(cat "$PID_FILE")" 2>/dev/null || true; fi
    echo "Stopped web server."
  else
    echo "Web server is not running."
  fi
  rm -f "$PID_FILE"
}

case "$CMD" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status)
    if is_running; then
      echo "Web running (pid $(cat "$PID_FILE")) on port $PORT; log: $LOG_FILE"
    else
      echo "Web not running."
    fi
    ;;
  *) echo "Usage: scripts/local/service.sh start|stop|restart|status" >&2; exit 2 ;;
esac
