#!/usr/bin/env bash
# 统一执行 CI job：记录耗时、分类失败、仅对基础设施类错误重试一次。
set -uo pipefail

NAME="${1:-job}"
shift

LOG_DIR="${CI_LOG_DIR:-output/ci}"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/${NAME}.log"
SUMMARY="$LOG_DIR/${NAME}.summary.json"
MAX_ATTEMPTS="${CI_MAX_TRANSIENT_RETRIES:-1}"

: > "$LOG"
attempt=1
total_ms=0

while true; do
  start_ms="$(date +%s%3N)"
  attempt_log="$LOG_DIR/${NAME}.attempt-${attempt}.log"
  "$@" 2>&1 | tee "$attempt_log"
  status="${PIPESTATUS[0]}"
  end_ms="$(date +%s%3N)"
  duration_ms="$((end_ms - start_ms))"
  total_ms="$((total_ms + duration_ms))"

  {
    echo "===== attempt ${attempt} (${duration_ms}ms) ====="
    cat "$attempt_log"
  } >> "$LOG"

  node scripts/ci_classify_failure.mjs \
    --log "$attempt_log" \
    --status "$status" \
    --name "$NAME" \
    --duration-ms "$total_ms" \
    --output "$SUMMARY" >/dev/null

  classification="$(node -e 'const fs=require("fs"); const r=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); process.stdout.write(r.classification || "unknown")' "$SUMMARY")"

  if [ "$status" -eq 0 ]; then
    echo "::notice::${NAME} completed in ${total_ms}ms"
    exit 0
  fi

  if [ "$classification" = "transient" ] && [ "$attempt" -le "$MAX_ATTEMPTS" ]; then
    echo "::warning::${NAME} 命中可重试的基础设施故障，第 ${attempt} 次重试。"
    attempt=$((attempt + 1))
    continue
  fi

  echo "::error::${NAME} failed after ${total_ms}ms; classification=${classification}"
  exit "$status"
done
