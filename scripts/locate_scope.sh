#!/usr/bin/env bash
# 快速定位候选范围：按固定字符串搜索页面、组件、业务模块、接口契约、测试与锁定原型锚点。
# 只读操作，不修改任何文件。
# 用法：bash scripts/locate_scope.sh <关键字>
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ $# -ne 1 || -z "$1" ]]; then
  echo "用法: bash scripts/locate_scope.sh <关键字>" >&2
  exit 2
fi

KEYWORD="$1"

show_matches() {
  local label="$1"
  shift
  echo "== $label =="
  local out
  out="$("$@" 2>/dev/null | head -n 30 || true)"
  if [[ -z "$out" ]]; then
    echo "(无匹配)"
  else
    printf '%s\n' "$out" | cut -c1-240
  fi
}

show_matches "页面与路由（src/app）" \
  rg -n -F --glob 'page.tsx' --glob 'route.ts' --glob 'layout.tsx' -- "$KEYWORD" src/app
show_matches "组件（src/components）" \
  rg -n -F -- "$KEYWORD" src/components
show_matches "业务逻辑（src/lib）" \
  rg -n -F -- "$KEYWORD" src/lib
show_matches "接口契约（docs/api/api_contract.yaml）" \
  rg -n -F -- "$KEYWORD" docs/api/api_contract.yaml
show_matches "单元测试（tests/unit）" \
  rg -l -F -- "$KEYWORD" tests/unit
show_matches "集成测试（tests/integration）" \
  rg -l -F -- "$KEYWORD" tests/integration
show_matches "锁定原型锚点（docs/prototype/ragbase_personal.html）" \
  rg -n -F -m 20 -- "$KEYWORD" docs/prototype/ragbase_personal.html

echo
echo "[i] 仅返回候选文件；确认后把明确文件列表传给 scripts/fast_verify.sh，不要自动把其他窗口改动纳入验证。"
