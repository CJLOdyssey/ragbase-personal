#!/usr/bin/env bash
# Shared helpers for deployment scripts. Callers must set -euo pipefail before sourcing.

info() {
  printf '[deploy] %s\n' "$*"
}

warn() {
  printf '[deploy] WARNING: %s\n' "$*" >&2
}

die() {
  printf '[deploy] ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "required command not found: $1"
}

load_env_file() {
  local file="$1"
  local line key value lineno=0 first_char last_char
  [[ -f "$file" ]] || die "config file not found: $file"
  while IFS= read -r line || [[ -n "$line" ]]; do
    lineno=$((lineno + 1))
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      value="${BASH_REMATCH[2]}"
      if [[ ${#value} -ge 2 ]]; then
        first_char="${value:0:1}"
        last_char="${value: -1}"
        if [[ ( "$first_char" == '"' || "$first_char" == "'" ) && "$first_char" == "$last_char" ]]; then
          value="${value:1:${#value}-2}"
        fi
      fi
      export "$key=$value"
    else
      die "invalid config line $lineno in $file"
    fi
  done < "$file"
}

print_command() {
  local arg
  printf '[dry-run]'
  for arg in "$@"; do
    printf ' %q' "$arg"
  done
  printf '\n'
}

# Run a command, or print it when DRY_RUN=true.
run_cmd() {
  if [[ "${DRY_RUN:-false}" == "true" ]]; then
    print_command "$@"
  else
    "$@"
  fi
}

absolute_path() {
  local path="$1"
  if [[ -d "$path" ]]; then
    (cd "$path" && pwd)
  else
    local dir base
    dir="$(dirname "$path")"
    base="$(basename "$path")"
    (cd "$dir" 2>/dev/null && printf '%s/%s\n' "$(pwd)" "$base") || printf '%s\n' "$path"
  fi
}

check_config_file_permissions() {
  local file="$1"
  [[ -f "$file" ]] || die "config file not found: $file"
  local mode
  mode="$(stat -c '%a' "$file")"
  if [[ "$mode" != "600" && "$mode" != "400" ]]; then
    die "config file $file must be chmod 600 (current $mode)"
  fi
}

healthcheck_url() {
  local base="${PUBLIC_BASE_URL:-}"
  [[ -n "$base" ]] || die "PUBLIC_BASE_URL is required for health check"
  printf '%s/api/v1/health\n' "${base%/}"
}