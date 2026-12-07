# Internal Audit Management Platform – MVP (Phase 1: Annual Risk-Based Audit Planning)

Enterprise-style monorepo: NestJS REST API + Next.js web app + PostgreSQL 16, with RBAC and resource-level authorization,
an immutable hash-chained audit log, versioned scoring rules, assessment/calibration/approval workflows, annual plan
generation, evidence attachments and role-aware dashboards.

> **All scoring rules shipped here are `DEMO – NOT APPROVED FOR PRODUCTION`.** Role names, approval flow, retention periods and
> several other items are design placeholders – see [docs/business-confirmations.md](docs/business-confirmations.md).
> All data in this repository is fictional (`@example.invalid`, `DEMO-*`). Original reference files live only in the
> git-ignored `/references` folder and were never committed or sent to an external service.

## Quick start (Docker Compose, development only)

```bash
cp .env.example .env            # optional – compose has dev defaults
docker compose up --build       # postgres, redis, S3 mock, migrate, reference seed, api (:4000), web (:3000)
docker compose --profile seed run --rm seed   # load the FICTIONAL demo data (dev only)
open http://localhost:3000      # pick a demo user on the sign-in page
```

> Status: the compose file and Dockerfiles are provided but **could not be executed in the authoring sandbox**
> (no usable Docker daemon). The same steps were verified natively (below). Treat the first `docker compose up` as a smoke test.

## Quick start (native, verified)

Requires Node ≥ 20, pnpm 10, PostgreSQL 16.

```bash
pnpm install
pnpm db:setup-local             # creates roles audit_migrator / audit_app and DBs audit_dev, audit_test (dev passwords)
export APP_ENV=development AUTH_MODE=dev SESSION_SECRET=dev-only-change-me-dev-only-change-me-0000 \
  DATABASE_URL=postgres://audit_app:app_dev_pw@localhost:5432/audit_dev \
  MIGRATION_DATABASE_URL=postgres://audit_migrator:migrator_dev_pw@localhost:5432/audit_dev
pnpm build:packages
pnpm db:migrate && pnpm db:seed # reference data + fictional demo data
pnpm dev                        # api :4000, web :3000
```

## Quality gates

```bash
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test                        # needs the audit_test DB (pnpm db:setup-local); 105 API tests incl. 14-step E2E
pnpm --filter @audit/api test:coverage   # ≈83 % overall, 100 % of src/domain
pnpm openapi                     # regenerates docs/openapi.json
```

## Layout

| Path                     | Purpose                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `apps/api`               | NestJS API (auth, universe, risk config, assessments, approvals, plans, attachments, audit, admin) |
| `apps/web`               | Next.js App Router UI (Tailwind, TanStack Query, React Hook Form + Zod)                            |
| `packages/contracts`     | Zod schemas shared by API and web                                                                  |
| `packages/authorization` | Permissions, default roles, resource-level access decisions                                        |
| `packages/audit-logging` | Canonical JSON + SHA-256 hash chain                                                                |
| `packages/config`        | Environment validation                                                                             |
| `packages/ui`            | shadcn-style component library                                                                     |
| `infra/migrations`       | Hand-written SQL migrations (checksummed) · `infra/docker` Dockerfiles, DB role init               |
| `docs/`                  | Architecture, security, threat model, matrices, ADRs, OpenAPI                                      |

## Documentation

**[Role guides with screenshots](docs/guides/README.md)** (also in the app under **Help**) · [Architecture](docs/architecture.md) · [Domain model + ER](docs/domain-model.md) · [Workflows](docs/workflows.md) ·
[Security](docs/security.md) · [Threat model](docs/threat-model.md) · [Audit logging](docs/audit-logging.md) ·
[Authentication](docs/authentication.md) · [Authorization matrix](docs/authorization-matrix.md) ·
[Data retention](docs/data-retention.md) · [Deployment](docs/deployment.md) · [Backup/restore](docs/backup-restore.md) ·
[Business confirmations](docs/business-confirmations.md) · [Requirements traceability](docs/requirements-traceability.md) ·
[OpenAPI](docs/openapi.json) · [ADRs](docs/adr)

## Known limitations (honest status)

Not exercised in the authoring environment: Docker/compose builds and the AI `mock` provider path. BullMQ/Redis was tested
locally; S3-compatible storage and ClamAV integration tests exist but could only run in CI (no such services in the authoring sandbox). The web app is covered by 17 Playwright tests (incl. a 390 px phone layout) (`pnpm --filter @audit/web e2e`, after `bash scripts/e2e-prepare.sh`).
Details: [requirements-traceability](docs/requirements-traceability.md).
