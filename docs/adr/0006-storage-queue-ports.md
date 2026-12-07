# ADR-0006 Ports for storage, scanning, queue, AI

Status: accepted (MVP)

## Context

Production infrastructure (S3, ClamAV, Redis) differs from local dev.

## Decision

Adapters selected by configuration; defaults run with no extra services (fs, builtin scanner, inline queue); AI disabled.

## Consequences

Adapters beyond defaults are not covered by automated tests yet.
