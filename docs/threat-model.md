# Threat model (STRIDE, MVP scope)

Assets: audit judgements and ratings, entity classification, evidence files, identity/role assignments, audit log integrity.
Trust boundaries: browser ↔ web/API; API ↔ DB/storage/queue; API ↔ IdP; operators ↔ infrastructure.

| # | Threat | STRIDE | Mitigation | Residual / status |
|---|---|---|---|---|
| T1 | Forged login via dev IdP in production | S | Startup guard; dev routes not mounted unless dev/test; red banner | Low |
| T2 | Stolen session cookie | S | HttpOnly, Secure (set `COOKIE_SECURE=true`), short TTL, server-side revocation | Medium – depends on TLS/endpoint |
| T3 | CSRF on mutations | T | CSRF header + SameSite + origin check | Low |
| T4 | Horizontal access (viewing restricted entity by ID) | I | Resource-level decision on every read path; 404 for hidden records; tests incl. E2E outsider | Low |
| T5 | Vertical privilege escalation via role admin | E | SoD guards (no self role change, last-admin protection), audited | Low |
| T6 | Tampering with audit log | T/R | Append-only triggers, hash chain, `verify` endpoint, app role has no DDL | DB superuser can still alter; ship logs/hash anchors to WORM storage (backlog) |
| T7 | Rating manipulation after approval | T | Approved/locked immutability, `STALE_APPROVAL`, overrides separate from calculated rating | Low |
| T8 | Self-approval / collusion | E | SoD rules per transition; approver ≠ requester | Collusion not detectable |
| T9 | Malicious upload (malware, polyglot, path traversal) | T/E | MIME allow-list + magic bytes, scan, quarantine, generated storage keys, size cap | Builtin scanner is a stub; enable ClamAV |
| T10 | Download link sharing | I | Signed, short-lived, user-bound URLs; each download audited | Low |
| T11 | Injection (SQL, XSS, CSV/formula in XLSX export) | T/I | Parameterised SQL, React escaping, CSP, export cell sanitisation of leading `= + - @` (`common/csv.ts`) | CSP has `unsafe-inline` (see security.md) |
| T12 | Replay / duplicate submission | T | Idempotency keys, optimistic locking | Low |
| T13 | Brute force / DoS | D | Rate limits, body limits, pagination caps | Per-instance limits only |
| T14 | AI misuse (data leakage, auto-decisions) | I/T | Disabled by default; advisory only; human decision logged; provider is a port | Real provider not integrated |
| T15 | Reference documents leaking | I | `/references` git-ignored, `.dockerignore`d, never sent to services, fictional demo data only | Process control |
| T16 | Weak scoring rules used for real decisions | R | Demo rule banner; production cycles refuse DEMO rule sets; activation needs approval | Business must approve real rules |
| T17 | Secret exposure in logs/config | I | Redaction, env-only secrets | Low |
