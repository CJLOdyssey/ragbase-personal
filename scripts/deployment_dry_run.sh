#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ragbase-deployment-dry-run.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

fail() {
  printf 'dry-run verification failed: %s\n' "$*" >&2
  exit 1
}

assert_contains() {
  local file="$1" pattern="$2"
  grep -Fq -- "$pattern" "$file" || fail "expected '$pattern' in $file"
}

assert_file_contains() {
  local file="$1" pattern="$2"
  grep -Fq -- "$pattern" "$file" || fail "expected '$pattern' in $file"
}

cd "$REPO_ROOT"

info() {
  printf '[dry-run-check] %s\n' "$*"
}

info "1/6: shell syntax and executable bits"
bash -n scripts/deployment_common.sh
bash -n scripts/backup_database.sh
bash -n scripts/restore_database.sh
bash -n scripts/deploy_release.sh
bash -n scripts/rollback_release.sh
bash -n scripts/deployment_dry_run.sh
bash -n scripts/deploy_prod.sh
bash -n scripts/release_one_click.sh
bash -n scripts/build_prod.sh
bash -n scripts/check_tls_expiry.sh
for script in scripts/deploy_release.sh scripts/deploy_prod.sh scripts/release_one_click.sh scripts/build_prod.sh scripts/check_tls_expiry.sh scripts/backup_database.sh scripts/restore_database.sh scripts/rollback_release.sh; do
  [[ -x "$script" ]] || fail "missing executable bit: $script"
done

info "2/6: Nginx, Compose, systemd and workflow static checks"
assert_file_contains config/nginx.conf 'client_max_body_size 30m;'
assert_file_contains config/nginx.conf 'proxy_buffering off;'
assert_file_contains config/nginx.conf 'return 301 https://$host$request_uri;'
assert_file_contains config/nginx.conf 'listen 443 ssl;'
assert_file_contains config/nginx.conf 'proxy_set_header X-Forwarded-Proto https;'
assert_file_contains config/nginx.conf 'proxy_read_timeout 300s;'
assert_file_contains config/docker-compose.yml 'image: pgvector/pgvector:1.0.0-pg19'
assert_file_contains config/docker-compose.yml 'image: redis:8.12.2'
assert_file_contains config/docker-compose.yml 'image: node:22.24.0-bookworm-slim'
for service in web import-worker cleanup-worker backup-worker trash-cleanup postgres redis; do
  grep -Eq "^  ${service}:" config/docker-compose.yml || fail "compose service missing: $service"
done
if grep -Eq 'image:.*:(latest)?$' config/docker-compose.yml; then
  fail 'compose image must use explicit pinned versions'
fi
assert_file_contains config/ragbase-web.service 'ExecStart=/opt/ragbase-node/bin/npm run start'
assert_file_contains config/ragbase-import-worker.service 'ExecStart=/opt/ragbase-node/bin/npm run worker:import'
assert_file_contains config/ragbase-cleanup-worker.service 'ExecStart=/opt/ragbase-node/bin/npm run worker:cleanup'
assert_file_contains config/ragbase-backup-worker.service 'ExecStart=/opt/ragbase-node/bin/npm run worker:backup'
assert_file_contains config/ragbase-import-worker.service 'Environment=NODE_OPTIONS=--conditions=react-server'
assert_file_contains config/ragbase-trash-cleanup.service 'ExecStart=/opt/ragbase-node/bin/npm run trash:cleanup'
assert_file_contains config/ragbase-trash-cleanup.timer 'OnCalendar='
assert_file_contains config/ragbase-database-backup.service 'scripts/backup_database.sh'
assert_file_contains config/ragbase-database-backup.timer 'OnCalendar='
for job in static unit security integration migration e2e visual build release-gate; do
  grep -Eq "^  ${job}:" .github/workflows/ci.yml || fail "workflow job missing: $job"
done
assert_file_contains .github/workflows/ci.yml 'npm run test:visual'
assert_file_contains .github/workflows/ci.yml 'tar -czf next-build.tgz .next src package.json next.config.ts'
assert_file_contains package.json '"test:visual": "tsx scripts/verify_visual_baseline.ts"'
assert_file_contains config/nginx.conf 'http2 on;'
assert_file_contains scripts/deploy_prod.sh 'systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker'
assert_file_contains scripts/deploy_prod.sh 'systemctl is-active ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker'
assert_file_contains scripts/deploy_prod.sh 'scripts/check_config.ts'
assert_file_contains scripts/deploy_prod.sh 'scripts/backup_database.sh'
assert_file_contains scripts/deploy_prod.sh 'rm -rf "\$DST/.next" "\$DST/src"'
assert_file_contains scripts/deploy_prod.sh 'mv -Tf'
assert_file_contains scripts/release_one_click.sh 'gh run download'
assert_file_contains scripts/release_one_click.sh 'BUILD_ID'
assert_file_contains scripts/release_one_click.sh 'SKIP_BUILD=1 bash scripts/deploy_prod.sh'
assert_file_contains scripts/build_prod.sh 'NODE_OPTIONS=--max-old-space-size=1400'
assert_file_contains scripts/check_tls_expiry.sh 'CRIT_DAYS="${CRIT_DAYS:-7}"'

if command -v systemd-analyze >/dev/null 2>&1; then
  VERIFY_DIR="$WORK_DIR/systemd"
  mkdir -p "$VERIFY_DIR"
  LOCAL_NPM_BIN="$(command -v npm || true)"
  for unit in config/ragbase-*.service config/ragbase-*.timer; do
    unit_base="$(basename "$unit")"
    sed -e "s#/opt/ragbase/current/scripts/#$REPO_ROOT/scripts/#g" \
      -e "s#/opt/ragbase-node/bin/npm#${LOCAL_NPM_BIN:-/usr/bin/npm}#g" \
      "$unit" > "$VERIFY_DIR/$unit_base"
    systemd-analyze verify "$VERIFY_DIR/$unit_base" || fail "systemd unit validation failed: $unit"
  done
fi

if command -v nginx >/dev/null 2>&1 && command -v openssl >/dev/null 2>&1; then
  NGINX_DIR="$WORK_DIR/nginx"
  mkdir -p "$NGINX_DIR/tls"
  openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj '/CN=localhost' \
    -keyout "$NGINX_DIR/tls/privkey.pem" -out "$NGINX_DIR/tls/fullchain.pem" >/dev/null 2>&1
  # Local nginx may predate the 1.25.1 `http2 on;` directive; target is Nginx 1.30.9.
  sed -e "s#/etc/nginx/tls/fullchain.pem#$NGINX_DIR/tls/fullchain.pem#" \
    -e "s#/etc/nginx/tls/privkey.pem#$NGINX_DIR/tls/privkey.pem#" \
    -e "s#/var/www/letsencrypt#$NGINX_DIR/acme#" \
    -e 's/^    http2 on;$/    # http2 on; tested by static assertion for Nginx 1.30.9/' \
    -e 's/^    listen 80;$/    listen 18080;/' \
    -e 's/^    listen \[::\]:80;$/    listen [::]:18080;/' \
    -e 's/^    listen 443 ssl;$/    listen 18443 ssl;/' \
    -e 's/^    listen \[::\]:443 ssl;$/    listen [::]:18443 ssl;/' \
    config/nginx.conf > "$NGINX_DIR/ragbase.conf"
  cat > "$NGINX_DIR/nginx.conf" <<EOF
pid $NGINX_DIR/nginx.pid;
error_log $NGINX_DIR/error.log;
events {}
http {
  access_log off;
  include $NGINX_DIR/ragbase.conf;
}
EOF
  nginx -t -c "$NGINX_DIR/nginx.conf" -p "$NGINX_DIR" >"$NGINX_DIR/nginx-check.log" 2>&1 \
    || fail "nginx syntax validation failed: $(tail -n 1 "$NGINX_DIR/nginx-check.log")"
fi

info "3/6: prepare temporary deployment layout with synthetic non-production config"
ROOT="$WORK_DIR/opt"
CONFIG="$ROOT/shared/config.env"
LOG_DIR="$WORK_DIR/logs"
mkdir -p "$ROOT/shared" "$ROOT/releases/20261222T000000Z" "$ROOT/releases/20261223T000000Z" "$LOG_DIR"
cat > "$CONFIG" <<'EOF'
NODE_ENV=production
PUBLIC_BASE_URL=https://kb.example.test
DATABASE_URL=postgresql://ragbase:DRY_RUN_SECRET_SENTINEL@127.0.0.1:5432/ragbase
REDIS_URL=redis://:DRY_RUN_REDIS_SENTINEL@127.0.0.1:6379/0
SESSION_SECRET=dry-run-session-secret-0123456789abcdef0123456789abcdef
APP_ENCRYPTION_KEY=BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=
EOF
chmod 600 "$CONFIG"
ln -s "$ROOT/releases/20261223T000000Z" "$ROOT/current"

info "4/6: backup, restore and rollback dry-run"
bash scripts/backup_database.sh --dry-run --root "$ROOT" --config "$CONFIG" >"$LOG_DIR/backup.log"
assert_contains "$LOG_DIR/backup.log" 'pg_dump --dbname'
assert_contains "$LOG_DIR/backup.log" 'pg_restore --list'
assert_contains "$LOG_DIR/backup.log" 'config_'
[[ ! -e "$ROOT/shared/backups" ]] || fail 'backup dry-run created output directory'

bash scripts/restore_database.sh --dry-run --root "$ROOT" --config "$CONFIG" \
  --backup "$ROOT/shared/backups/example.dump" >"$LOG_DIR/restore.log"
assert_contains "$LOG_DIR/restore.log" 'systemctl stop ragbase-web'
assert_contains "$LOG_DIR/restore.log" 'pg_restore --clean --if-exists --no-owner'
assert_contains "$LOG_DIR/restore.log" 'run db:migrate'
assert_contains "$LOG_DIR/restore.log" 'systemctl start ragbase-web'
assert_contains "$LOG_DIR/restore.log" 'curl -fsS'

bash scripts/rollback_release.sh --dry-run --root "$ROOT" --config "$CONFIG" >"$LOG_DIR/rollback.log"
assert_contains "$LOG_DIR/rollback.log" "rollback target: $ROOT/releases/20261222T000000Z"
assert_contains "$LOG_DIR/rollback.log" 'systemctl restart ragbase-web'
assert_contains "$LOG_DIR/rollback.log" 'curl -fsS'
[[ "$(readlink "$ROOT/current")" == "$ROOT/releases/20261223T000000Z" ]] || fail 'rollback dry-run changed current symlink'

info "5/6: deploy dry-run"
bash scripts/deploy_release.sh --dry-run --root "$ROOT" --config "$CONFIG" \
  --source "$REPO_ROOT" --release-id 20261224T000000Z >"$LOG_DIR/deploy.log"
assert_contains "$LOG_DIR/deploy.log" 'backup_database.sh'
assert_contains "$LOG_DIR/deploy.log" 'git -C'
assert_contains "$LOG_DIR/deploy.log" 'ci'
assert_contains "$LOG_DIR/deploy.log" 'run db:migrate'
assert_contains "$LOG_DIR/deploy.log" "ln -sfn $ROOT/releases/20261224T000000Z"
assert_contains "$LOG_DIR/deploy.log" 'mv -Tf'
assert_contains "$LOG_DIR/deploy.log" 'systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker'
assert_contains "$LOG_DIR/deploy.log" 'api/v1/health'
[[ ! -e "$ROOT/releases/20261224T000000Z" ]] || fail 'deploy dry-run created release directory'
[[ "$(readlink "$ROOT/current")" == "$ROOT/releases/20261223T000000Z" ]] || fail 'deploy dry-run changed current symlink'

info "6/6: secret redaction check"
if grep -Rq 'DRY_RUN_SECRET_SENTINEL\|DRY_RUN_REDIS_SENTINEL' "$LOG_DIR"; then
  fail 'synthetic secrets leaked into dry-run output'
fi

info "all deployment dry-run checks passed (no files, database or services changed)"