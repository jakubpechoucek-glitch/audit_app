#!/usr/bin/env bash
# Creates the two least-privilege roles and the dev/test databases on a LOCAL PostgreSQL (DEV ONLY passwords).
# Usage: bash scripts/setup-local-db.sh   (needs superuser access: runs psql as the postgres OS user if root)
set -euo pipefail
MIG_PW="${MIGRATOR_PASSWORD:-migrator_dev_pw}"
APP_PW="${APP_DB_PASSWORD:-app_dev_pw}"
if [ "$(id -u)" = "0" ]; then PSQL=(su postgres -c "psql -v ON_ERROR_STOP=1 -q -d postgres"); else PSQL=(psql -v ON_ERROR_STOP=1 -q -d postgres); fi
"${PSQL[@]}" <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='audit_migrator') THEN CREATE ROLE audit_migrator LOGIN PASSWORD '$MIG_PW'; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='audit_app') THEN CREATE ROLE audit_app LOGIN PASSWORD '$APP_PW' NOSUPERUSER NOCREATEDB NOCREATEROLE; END IF;
END \$\$;
SELECT 'CREATE DATABASE audit_dev OWNER audit_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='audit_dev')\gexec
SELECT 'CREATE DATABASE audit_test OWNER audit_migrator' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='audit_test')\gexec
SQL
echo "Local roles + databases ready (audit_dev, audit_test)."
