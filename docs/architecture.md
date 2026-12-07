# Architecture

```mermaid
flowchart LR
  Browser -->|HTTPS| Web[Next.js web :3000]
  Web -->|/api/* rewrite| API[NestJS API :4000]
  API --> PG[(PostgreSQL 16)]
  API -.optional.-> Redis[(Redis / BullMQ)]
  API -.optional.-> S3[(S3-compatible)]
  API -.optional.-> AV[ClamAV]
  API -.optional.-> IdP[Entra ID OIDC]
  Migrate[migrate job: audit_migrator role] --> PG
```

## Principles

- **Modular monolith.** Feature modules (`universe`, `risk-config`, `assessments`, `plans`, `attachments`, `admin`) are registered
  through `apps/api/src/features.ts`; future modules are stubs surfaced as _Not enabled_ (`/admin/modules`).
- **Rules are data.** Scoring rule sets, rating scales, categories, workflows, approval steps, settings and retention rules are
  versioned tables. Calculations (`src/domain`) are pure functions fed by a rule set – no thresholds in code paths.
- **Two DB roles.** `audit_migrator` owns the schema and runs migrations; `audit_app` has DML only. `audit_events` and
  `status_history` are append-only (triggers reject UPDATE/DELETE/TRUNCATE for every role).
- **Transactions via AsyncLocalStorage** (`DbService`): a request's writes and its audit events commit or roll back together.
- **Optimistic locking** (`version` columns, `expectedVersion` in request bodies → `409 CONFLICT`) and **idempotency keys**
  (`Idempotency-Key` header on mutating calls).
- **Ports/adapters** for infrastructure: `StorageAdapter` (fs | S3), `Scanner` (builtin EICAR | ClamAV), `QueueService`
  (inline | BullMQ) with a transactional outbox, `AiService` (disabled by default, advisory only), `IntegrationsService` (mock).
- **Contracts first.** Zod schemas in `packages/contracts` validate on both sides; OpenAPI is generated from controllers.

## Request pipeline

correlation id → security headers/CORS → rate limit → session cookie JWT (re-checked against `user_sessions`) → CSRF header on
mutations → permission guard → resource-level decision (service) → validated DTO → transaction → domain/workflow → audit events.

## Web

Next.js 15 App Router; client-side `AuthGate` loads `/api/auth/me` (user, permissions, CSRF token). Pages use TanStack Query;
forms use React Hook Form + Zod. The assessment editor autosaves each category (900 ms debounce), sends `expectedVersion`,
handles conflicts, warns on unsaved changes (`beforeunload`) and supports `Alt+↑/↓` and `Ctrl+S`.

## Observability

Structured JSON logs with correlation id and actor; `/api/health/live` and `/ready` (DB check); optional OpenTelemetry via
`OTEL_EXPORTER_OTLP_ENDPOINT` (packages loaded lazily).
