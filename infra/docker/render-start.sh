#!/bin/sh
# Entrypoint for single-owner hosted databases (Render). Not used by docker-compose.
set -eu
# 1) runtime role + migrations + reference data, all through the owner connection
node dist/db/migrate-cli.js --ensure-app-role
# 2) the API itself connects as the least-privilege role
DATABASE_URL=$(node -e "const u=new URL(process.env.MIGRATION_DATABASE_URL);u.username='audit_app';u.password=process.env.APP_DB_PASSWORD;process.stdout.write(u.toString())")
export DATABASE_URL
if [ "${SEED_DEMO:-false}" = "true" ]; then
  node dist/db/seed-cli.js   # refuses unless APP_ENV=development|test and AUTH_MODE=dev; fictional data only
else
  node dist/db/seed-cli.js --reference-only
fi
exec node dist/main.js
