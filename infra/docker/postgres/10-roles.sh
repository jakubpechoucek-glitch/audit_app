#!/usr/bin/env bash
# Runs once on first container start (docker-entrypoint-initdb.d). Creates least-privilege roles.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE audit_migrator LOGIN PASSWORD '${MIGRATOR_PASSWORD}';
CREATE ROLE audit_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE ${APP_DB_NAME} OWNER audit_migrator;
SQL
