# Requirements traceability

Legend: ✅ implemented & automatically tested · 🟡 implemented, partly tested / manually smoke-tested · ⚪ stub / documented only · ❌ not done.
Tests: `apps/api/test/*`, `apps/api/src/**/*.test.ts` (105 tests). Web UI verified by a Playwright smoke run (no committed UI tests).

| Area                          | Requirement                                                                                     | Status                    | Evidence                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------- |
| Foundation                    | Monorepo layout, pnpm workspace, shared packages                                                | ✅                        | `pnpm build`, `typecheck`                                                          |
|                               | PostgreSQL 16 + hand-written migrations, checksums, advisory lock, least-privilege roles        | ✅                        | `migrations.test.ts`                                                               |
|                               | Redis/BullMQ abstraction (inline default + outbox)                                              | 🟡                        | inline path tested; **BullMQ/Redis not run**                                       |
|                               | S3/MinIO abstraction                                                                            | 🟡                        | code + config; **S3 not run** (fs tested)                                          |
|                               | Docker Compose + prod Dockerfiles                                                               | 🟡                        | files written; **not built/run** (no daemon)                                       |
|                               | `.env.example`, CI workflow, SBOM script                                                        | 🟡                        | CI file not executed on a runner                                                   |
| Security                      | Entra OIDC                                                                                      | 🟡                        | `oidc.test.ts` (local issuer); no live tenant                                      |
|                               | Dev IdP restricted to dev/test, warning banner                                                  | ✅                        | `auth.test.ts`, UI                                                                 |
|                               | RBAC + resource-level authz, 404/403 policy                                                     | ✅                        | `entities.test.ts`, `e2e-planning.test.ts`                                         |
|                               | SoD, admin self-protection                                                                      | ✅                        | `admin.test.ts`, `plans.test.ts`, `assessments.test.ts`                            |
|                               | CSRF, rate limits, security headers, body limits                                                | 🟡                        | CSRF in `auth.test.ts`; **rate limits and security headers not asserted in tests** |
|                               | Idempotency, optimistic locking                                                                 | ✅                        | entities/assessments/plans tests                                                   |
| Audit                         | Immutable hash-chained audit log, verify, denials logged                                        | ✅                        | `audit-integrity.test.ts`, E2E steps 13–14                                         |
| Universe                      | CRUD, versions, classification, import/export                                                   | ✅                        | `entities.test.ts`                                                                 |
| Risk config                   | 14 categories, versioned rule sets, DEMO matrix + provenance, activation approval               | ✅                        | `scoring.test.ts`, `assessments.test.ts`                                           |
| Assessments                   | Category editor, scoring, validation, autosave, optimistic conflicts                            | ✅ API / 🟡 UI            | `assessments.test.ts`; UI smoke                                                    |
|                               | Composite rating + override with reason + approval (calculated never overwritten)               | ✅                        | `assessments.test.ts`, E2E                                                         |
|                               | Workflow, calibration, approval inbox, STALE_APPROVAL, demo-rules gate                          | ✅                        | `assessments.test.ts`, E2E                                                         |
|                               | History / compare                                                                               | ✅ API / 🟡 UI            | tests; UI smoke only                                                               |
| Cycles                        | Lifecycle, immutability, revisions                                                              | ✅                        | `assessments.test.ts` (cycle immutability)                                         |
| Planning                      | Generate plan, recommendations, board, capacity, coverage, revisions, compare, XLSX/HTML export | ✅ API / 🟡 UI            | `plans.test.ts`, E2E                                                               |
| Attachments                   | Upload, versions, scan, quarantine, signed URLs, integrity, soft delete                         | ✅ (fs + builtin scanner) | `attachments.test.ts`; ClamAV/S3 not run                                           |
| Dashboards                    | Role-aware, visibility-aware                                                                    | ✅                        | `admin.test.ts`                                                                    |
| Admin                         | Users, roles, grants, sessions, access review                                                   | ✅                        | `admin.test.ts`                                                                    |
| Future modules / integrations | Stubs and mock adapters, "Not enabled"                                                          | ⚪                        | `admin.test.ts` (registry)                                                         |
| AI                            | Disabled by default; advisory only                                                              | 🟡                        | disabled path tested; mock provider not                                            |
| UX                            | All required screens present                                                                    | 🟡                        | build + Playwright smoke of main routes; no a11y audit                             |
| Data                          | Sanitized demo seed (fictional only), production guard                                          | ✅                        | seed CLI, E2E                                                                      |
| Tests                         | Unit + integration + 14-step E2E, ≥ 80 % domain coverage                                        | ✅                        | 105 tests; coverage 83 % overall / 100 % domain                                    |
| Docs                          | Full set                                                                                        | ✅                        | `docs/`                                                                            |
| Constraints                   | `/references` git-ignored, no external sends, no invented approvals                             | ✅                        | `.gitignore`, [business-confirmations](business-confirmations.md)                  |

## Not done / next

UI automated tests (Playwright suite in CI), rate-limit/header tests, compose/image verification, BullMQ/S3/ClamAV integration tests,
nonce-based CSP, external anchoring of audit hashes, email notifications, PDF export.
