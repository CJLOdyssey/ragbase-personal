#!/usr/bin/env bash
# B29B QA 兜底：生产构建在本机 4 GiB 内存下多次 OOM（next-build 被 Killed），
# 复用 B29A 的 next dev 方式在 3122 端口起开发服务并执行同一份截图对比脚本。
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${QE_PORT:-3122}"
ORIGIN="http://localhost:${PORT}"
LOG="tmp/b29b/dev_server.log"

set -a
# shellcheck disable=SC1091
source <(grep -v '^#' config/.env.local | grep '=')
set +a
export PORT="${QE_PORT:-3122}"
export NODE_ENV=development
export PUBLIC_BASE_URL="${ORIGIN}"
export BASE_URL="${ORIGIN}"
export ORIGIN
export NEXT_TELEMETRY_DISABLED=1
export WAVE_QA_URL="${ORIGIN}"

node node_modules/next/dist/bin/next dev -p "${PORT}" > "${LOG}" 2>&1 &
SERVER_PID=$!
cleanup() {
  kill "${SERVER_PID}" 2>/dev/null || true
  wait "${SERVER_PID}" 2>/dev/null || true
}
trap cleanup EXIT

for i in $(seq 1 120); do
  if curl -fsS "${ORIGIN}/api/v1/health" > /dev/null 2>&1; then
    echo "[b29b-qa] dev server ready at ${ORIGIN}"
    break
  fi
  if ! kill -0 "${SERVER_PID}" 2>/dev/null; then
    echo "[b29b-qa] dev server exited early:"; tail -20 "${LOG}"; exit 1
  fi
  sleep 1
done

WAVE_QA_URL="${ORIGIN}" node scripts/capture_settings_v7_wave_qa.mjs
