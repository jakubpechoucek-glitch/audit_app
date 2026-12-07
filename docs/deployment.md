# Deployment

1. **Build images**: `infra/docker/api.Dockerfile` (API + migration runner), `infra/docker/web.Dockerfile` (Next standalone;
   `API_URL` build arg sets the `/api` rewrite target). _Images were not built in the authoring sandbox._
2. **Database**: PostgreSQL 16; run `infra/docker/postgres/10-roles.sh` logic once (roles `audit_migrator`, `audit_app`, strong
   unique passwords). Run the migration job with `MIGRATION_DATABASE_URL` (migrator role) before every release:
   `node dist/db/migrate-cli.js` (checksummed, advisory-locked, idempotent). Then
   `node dist/db/seed-cli.js --reference-only` (never the demo seed in production – it refuses).
3. **Configuration** (see `.env.example`): `APP_ENV=production`, `AUTH_MODE=oidc`, `COOKIE_SECURE=true`, random
   `SESSION_SECRET` ≥ 32 chars, `WEB_ORIGIN=https://…`, `QUEUE_DRIVER=bullmq` + `REDIS_URL`, `STORAGE_DRIVER=s3` + bucket with
   SSE/KMS and versioning, `SCANNER_DRIVER=clamav`. Startup validation fails fast on unsafe combinations.
4. **Edge**: terminate TLS in front, forward `X-Forwarded-*`, restrict `/api/health/ready` and `/api/docs` to internal networks.
5. **Scale**: API is stateless (sessions in DB); run ≥ 2 instances; use a shared rate limiter if needed.
6. **Go-live gates**: business approves a real scoring rule set (DEMO sets are blocked for production cycles), role mapping,
   retention rules and the approval workflow; complete [business-confirmations](business-confirmations.md).
7. **Rollback**: migrations are forward-only; roll back by restoring the pre-release backup ([backup-restore](backup-restore.md)).
