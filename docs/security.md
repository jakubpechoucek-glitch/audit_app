# Security

| Area           | Control                                                                                                                                                                                     | Where                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Authentication | Entra ID OIDC (auth-code + PKCE, `jose` validation); dev IdP only when `AUTH_MODE=dev` **and** `APP_ENV` is development/test (startup refuses otherwise)                                    | `apps/api/src/auth`               |
| Sessions       | Signed JWT in `HttpOnly; SameSite=Lax` cookie `ia_session`, re-checked against `user_sessions` on every request (revocable, TTL `SESSION_TTL_MINUTES`)                                      | auth module                       |
| CSRF           | `x-csrf-token` header required on mutations (token delivered by `/auth/me`), `SameSite=Lax` cookie and CORS allow-list (`WEB_ORIGIN`)                                                       | auth guard                        |
| Authorization  | Permission guard + resource-level decision (classification/owner/department/grant); 404 vs 403 policy; SoD rules                                                                            | `packages/authorization`          |
| Input          | Zod validation of every body/query; body size limit `MAX_BODY_KB`; parameterised SQL only                                                                                                   | contracts, DbService              |
| Rate limiting  | Global `RATE_LIMIT_PER_MINUTE`, stricter `AUTH_RATE_LIMIT_PER_MINUTE` on auth routes                                                                                                        | common                            |
| Headers        | API: helmet (CSP `default-src 'none'`, HSTS in production, no-referrer, CORP same-site, `x-powered-by` off) plus strict CORS allow-list; web: CSP and security headers in `next.config.mjs` | web/api                           |
| Audit          | Immutable, hash-chained; denials, exports, role changes and log views are themselves logged                                                                                                 | [audit-logging](audit-logging.md) |
| Data at rest   | Evidence in object storage with SHA-256 integrity check on download; DB encryption/KMS delegated to the platform (see deployment)                                                           | attachments                       |
| Uploads        | MIME allow-list + magic-byte sniffing, size cap, malware scan, **quarantine** until clean, versioned, soft-delete only                                                                      | attachments                       |
| Downloads      | Short-lived (`DOWNLOAD_URL_TTL_SECONDS`) HMAC-signed URLs bound to user and version                                                                                                         | attachments                       |
| Secrets        | Environment variables only; `.env*` git-ignored; `.env.example` has dev placeholders; no secrets in logs                                                                                    | config                            |
| DB             | Least-privilege roles, append-only triggers, advisory-locked checksummed migrations                                                                                                         | infra/migrations                  |
| AI             | Disabled by default; advisory suggestions only, never auto-applied; human decision recorded; no reference documents leave the host                                                          | `src/ai`                          |
| Supply chain   | `pnpm audit` and SBOM (`scripts/sbom.sh`) in CI; lockfile frozen                                                                                                                            | `.github/workflows/ci.yml`        |

## Known gaps / hardening backlog

- **CSP `script-src 'unsafe-inline'`** is currently needed by Next.js inline bootstrap; move to nonce-based CSP.
- Builtin scanner only recognises the EICAR test string – use `SCANNER_DRIVER=clamav` (untested here) or an enterprise scanner.
- No MFA / conditional access of its own – delegated to the IdP.
- Field-level encryption and DLP are not implemented. Penetration test and independent security review not performed.
- Rate limiting is in-process (per instance); use a gateway/WAF or Redis-backed limiter for multi-instance deployments.
- **Accepted advisory GHSA-mrhx-c7xc-m3w5 (zod 3.x, memory use on oversized constrained collections).** The fix exists only in zod ≥ 4.6.6
  (breaking migration). Mitigated by the request body limit (`MAX_BODY_KB`, 1 MB default); ignored explicitly in CI. Revisit by migrating to zod 4.
