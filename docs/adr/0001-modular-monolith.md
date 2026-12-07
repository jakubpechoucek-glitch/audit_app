# ADR-0001 Modular monolith (NestJS) + Next.js

Status: accepted (MVP)

## Context

Phase 1 needs strong consistency across assessments, approvals, plans and audit events; future modules are not specified.

## Decision

One NestJS API with feature modules and a Next.js web app in a pnpm monorepo; shared Zod contracts.

## Consequences

Simple transactions and deployment; module boundaries are conventions, not network boundaries.
