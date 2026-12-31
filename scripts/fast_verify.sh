#!/usr/bin/env bash
# 定向快速验证：只检查显式传入的改动文件，不自动扫描 git diff，避免踩到其他并行窗口的改动。
# 用法：
#   bash scripts/fast_verify.sh [选项] <改动文件或测试文件> [...]
# 选项：
#   --no-typecheck       跳过 tsc --noEmit
#   --no-lint            跳过 eslint
#   --no-format          跳过 prettier --check
#   --no-start-services  不自动启动共享 PostgreSQL/Redis
#   --isolate-integration 集成测试恢复逐文件独立进程（默认合并为一次 --no-isolate 串行批跑）
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

usage() {
  cat <<'EOF'
用法: bash scripts/fast_verify.sh [选项] <改动文件或测试文件> [...]

说明:
  - 只检查命令行显式传入的文件，不读取或猜测 git 改动。
  - tests/unit/*.test.ts 合并为一次 vitest，--maxWorkers=1。
  - tests/integration/*.test.ts 默认合并为一次 vitest 串行批跑（--no-isolate --maxWorkers=1），复用模块图并避免重复 import；如怀疑跨文件污染可加 --isolate-integration 恢复逐文件独立进程。
  - 集成测试共用同一个测试库；同一时间只允许一个窗口跑集成测试。
  - 默认先确保共享 PostgreSQL/Redis 就绪；集成测试前会调用 start_local_test_services.sh。
  - 不做全量 build，不跑全量测试；全量门禁交给 CI。

选项:
  --no-typecheck       跳过 tsc --noEmit
  --no-lint            跳过 eslint
  --no-format          跳过 prettier --check
  --no-start-services  不自动启动共享 PostgreSQL/Redis
  --isolate-integration 集成测试逐文件独立进程（更稳但慢约 7 倍）
  -h, --help           显示帮助
EOF
}

DO_TYPECHECK=1
DO_LINT=1
DO_FORMAT=1
START_SERVICES=1
ISOLATE_INTEGRATION=0
INPUT_FILES=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-typecheck) DO_TYPECHECK=0 ;;
    --no-lint) DO_LINT=0 ;;
    --no-format) DO_FORMAT=0 ;;
    --no-start-services) START_SERVICES=0 ;;
    --isolate-integration) ISOLATE_INTEGRATION=1 ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      echo "[error] 未知选项：$1" >&2
      usage >&2
      exit 2
      ;;
    *)
      INPUT_FILES+=("$1")
      ;;
  esac
  shift
done

if [[ ${#INPUT_FILES[@]} -eq 0 ]]; then
  echo "[error] 至少传入一个改动文件或测试文件" >&2
  usage >&2
  exit 2
fi

LINT_FILES=()
FORMAT_FILES=()
SHELL_FILES=()
UNIT_FILES=()
INTEGRATION_FILES=()
SKIPPED_FILES=()

declare -A SEEN=()
for input in "${INPUT_FILES[@]}"; do
  if [[ "$input" = /* ]]; then
    abs="$input"
  else
    abs="$ROOT/$input"
  fi
  if [[ ! -f "$abs" ]]; then
    echo "[error] 文件不存在：$input" >&2
    exit 1
  fi
  abs="$(realpath "$abs")"
  case "$abs" in
    "$ROOT"/*) ;;
    *)
      echo "[error] 文件不在仓库内：$input" >&2
      exit 1
      ;;
  esac
  rel="${abs#"$ROOT"/}"
  if [[ -n "${SEEN[$rel]:-}" ]]; then
    continue
  fi
  SEEN["$rel"]=1

  case "$rel" in
    tests/unit/*.test.ts|tests/unit/*.test.tsx)
      UNIT_FILES+=("$rel")
      LINT_FILES+=("$rel")
      FORMAT_FILES+=("$rel")
      ;;
    tests/integration/*.test.ts|tests/integration/*.test.tsx)
      INTEGRATION_FILES+=("$rel")
      LINT_FILES+=("$rel")
      FORMAT_FILES+=("$rel")
      ;;
    *.ts|*.tsx|*.js|*.mjs|*.cjs)
      LINT_FILES+=("$rel")
      FORMAT_FILES+=("$rel")
      ;;
    *.css|*.json|*.md|*.yml|*.yaml)
      FORMAT_FILES+=("$rel")
      ;;
    *.sh)
      SHELL_FILES+=("$rel")
      ;;
    *)
      SKIPPED_FILES+=("$rel")
      ;;
  esac
done

TOTAL_START=$(date +%s%3N)
run_cmd() {
  local label="$1"
  shift
  echo "==> $label"
  local start
  start=$(date +%s%3N)
  "$@"
  local end
  end=$(date +%s%3N)
  echo "    [ok] $label（$((end - start)) ms）"
}

echo "[i] 目标文件：${#SEEN[@]} 个"
if [[ ${#SKIPPED_FILES[@]} -gt 0 ]]; then
  echo "[i] 以下文件无对应快速检查，已跳过：${SKIPPED_FILES[*]}"
fi

if [[ ${#SHELL_FILES[@]} -gt 0 && $DO_LINT -eq 1 ]]; then
  run_cmd "bash -n（${#SHELL_FILES[@]} 个脚本）" bash -n "${SHELL_FILES[@]}"
fi

if [[ ${#FORMAT_FILES[@]} -gt 0 && $DO_FORMAT -eq 1 ]]; then
  run_cmd "prettier --check（${#FORMAT_FILES[@]} 个文件）" \
    node_modules/.bin/prettier --check "${FORMAT_FILES[@]}"
fi

if [[ ${#LINT_FILES[@]} -gt 0 && $DO_LINT -eq 1 ]]; then
  run_cmd "eslint（${#LINT_FILES[@]} 个文件）" \
    node_modules/.bin/eslint --max-warnings=0 "${LINT_FILES[@]}"
fi

if [[ $DO_TYPECHECK -eq 1 ]]; then
  run_cmd "tsc --noEmit" node_modules/.bin/tsc --noEmit
fi

if [[ ${#UNIT_FILES[@]} -gt 0 ]]; then
  run_cmd "定向单测（${#UNIT_FILES[@]} 个文件）" \
    node_modules/.bin/vitest run --config vitest.config.ts "${UNIT_FILES[@]}" --maxWorkers=1
fi

if [[ ${#INTEGRATION_FILES[@]} -gt 0 ]]; then
  if [[ $START_SERVICES -eq 1 ]]; then
    run_cmd "确认共享测试依赖" bash scripts/start_local_test_services.sh start
  fi
  if [[ $ISOLATE_INTEGRATION -eq 1 ]]; then
    for file in "${INTEGRATION_FILES[@]}"; do
      run_cmd "集成测试（单文件隔离串行）$file" \
        node --env-file-if-exists=config/.env.local node_modules/vitest/vitest.mjs run \
        --config vitest.config.ts "$file" --maxWorkers=1
    done
  else
    run_cmd "集成测试（串行批跑 --no-isolate，${#INTEGRATION_FILES[@]} 个文件）" \
      node --env-file-if-exists=config/.env.local node_modules/vitest/vitest.mjs run \
      --config vitest.config.ts "${INTEGRATION_FILES[@]}" --maxWorkers=1 --no-isolate
  fi
fi

TOTAL_END=$(date +%s%3N)
echo "[done] 快速验证完成，总耗时 $((TOTAL_END - TOTAL_START)) ms（未执行全量 build / 全量测试）"
