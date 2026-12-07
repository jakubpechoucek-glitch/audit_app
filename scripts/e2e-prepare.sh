#!/usr/bin/env bash
# Recreates the throw-away audit_e2e database, migrates it and loads the FICTIONAL demo data. Used by the Playwright suite.
# Needs superuser access to create the DB (root: runs as the postgres OS user; otherwise uses PGHOST/PGUSER) and a built workspace.
set -euo pipefail
if [ "$(id -u)" = "0" ] && command -v su >/dev/null && id postgres >/dev/null 2>&1; then
  PSQL=(su postgres -c "psql -v ON_ERROR_STOP=1 -q -d postgres")
else PSQL=(psql -v ON_ERROR_STOP=1 -q -d postgres); fi
"${PSQL[@]}" <<SQL
DROP DATABASE IF EXISTS audit_e2e;
CREATE DATABASE audit_e2e OWNER audit_migrator;
SQL
export APP_ENV=test AUTH_MODE=dev LOG_LEVEL=error QUEUE_DRIVER=inline STORAGE_DRIVER=fs FS_STORAGE_PATH=/tmp/audit-e2e-storage
export SESSION_SECRET=e2e-session-secret-0123456789abcdef0123456789
export MIGRATION_DATABASE_URL=postgres://audit_migrator:${MIGRATOR_PASSWORD:-migrator_dev_pw}@localhost:5432/audit_e2e
export DATABASE_URL=postgres://audit_app:${APP_DB_PASSWORD:-app_dev_pw}@localhost:5432/audit_e2e
pnpm --filter @audit/api db:migrate
pnpm --filter @audit/api db:seed
