# ADR-0002 Hand-written SQL migrations, two DB roles

Status: accepted (MVP)

## Context

Audit immutability and least privilege must be enforced by the database, not only the app.

## Decision

Checksummed SQL files run by a migrator role under an advisory lock; the app role has DML only; triggers make audit tables append-only.

## Consequences

No ORM schema sync; migrations are forward-only; superuser can still bypass (documented).
