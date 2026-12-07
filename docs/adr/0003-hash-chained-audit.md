# ADR-0003 Hash-chained append-only audit log

Status: accepted (MVP)

## Context

Audit trail must be tamper-evident.

## Decision

SHA-256 chain over canonical JSON, serialised with an advisory lock, verify endpoint, triggers blocking UPDATE/DELETE.

## Consequences

Writes are serialised (throughput cap); tail deletion needs external anchoring (backlog).
