# ADR-0007 Document, do not invent, business rules

Status: accepted (MVP)

## Context

The brief forbids inventing regulatory approvals, formulas, retention periods or role names.

## Decision

Every placeholder is labelled DEMO / NEEDS_BUSINESS_CONFIRMATION in code, UI and docs; retention rules ship disabled; production blocked on demo rules.

## Consequences

Go-live depends on closing items in business-confirmations.md.
