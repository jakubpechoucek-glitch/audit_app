# ADR-0005 OIDC with server-side sessions

Status: accepted (MVP)

## Context

Entra ID is the corporate IdP; sessions must be revocable.

## Decision

OIDC code+PKCE; session JWT cookie re-checked against a DB table; CSRF header; dev IdP gated by APP_ENV and AUTH_MODE.

## Consequences

One DB lookup per request; no refresh-token handling needed.
