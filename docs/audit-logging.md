# Audit logging

Table `audit_events` (append-only; `UPDATE/DELETE/TRUNCATE` blocked by triggers for all roles) and `status_history`.

**Event fields:** `seq`, `occurred_at`, `actor_user_id`, `action`, `entity_type`, `entity_id`, `entity_version`, `before_json`/`after_json`,
`changed_fields`, `reason`, `correlation_id`, `source_ip`, `user_agent`, `source_app`, `metadata`, `prev_hash`, `event_hash`.

**Hash chain:** `event_hash = SHA-256(prev_hash ‖ canonicalJson(event))` (`computeEventHash`) (`packages/audit-logging`, keys sorted, stable timestamps).
Writes take a transaction-level advisory lock so the chain is linear. `GET /api/audit-events/verify` recomputes the chain and
reports the first broken sequence number; the UI exposes *Verify hash chain*. Tests confirm that UPDATE/DELETE/TRUNCATE on `audit_events` are rejected for the application role and that the chain verifies end to end (E2E step 14).
`test/audit-integrity.test.ts` deliberately corrupts a row (as the schema owner with triggers disabled), asserts `verify` reports the exact `seq` with `HASH_MISMATCH`, then restores it.

**What is logged:** authentication events, every state transition, create/update/delete of business records (with before/after),
overrides and approvals, calibration changes, plan changes/exports, attachment upload/download/delete/scan results,
role/grant/session administration, configuration changes, **access denials**, and **audit-log views/exports**.

**Access:** `auditlog.view` / `auditlog.export`; entity-scoped events are filtered by the same resource-level rule.
No secrets or full file contents are ever written to the log.

**Retention:** see [data-retention](data-retention.md) (not defined yet – NEEDS_BUSINESS_CONFIRMATION).
**Limitation:** the chain proves tampering within the DB, not deletion of the tail; anchor periodic hashes externally (backlog).
