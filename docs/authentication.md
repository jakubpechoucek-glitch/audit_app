# Authentication

## Production: Microsoft Entra ID (OIDC)

Set `AUTH_MODE=oidc`, `OIDC_ISSUER` (`https://login.microsoftonline.com/<tenant>/v2.0`), `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
`OIDC_REDIRECT_URI` (`https://<host>/api/auth/oidc/callback`). Flow: `/api/auth/oidc/login` → IdP (code + PKCE, `state`, `nonce`)
→ callback validates ID token (issuer, audience, signature via JWKS, nonce, expiry) → user is matched by `oid`/email and must
already exist and be active (no self-registration) → session row + cookie. Group/app-role → platform-role mapping is
**NEEDS_BUSINESS_CONFIRMATION**; for now roles are assigned in _Admin → Users_. Unit tests cover token validation with a local
test issuer; a live Entra tenant was **not** tested.

## Development: dev identity provider

Only with `AUTH_MODE=dev` and `APP_ENV=development|test`. Lists seeded demo users and logs in without a password; the UI shows a
red "DEVELOPMENT IDENTITY PROVIDER – NOT FOR PRODUCTION" banner. Config validation rejects dev mode in staging/production.

## Sessions & logout

Cookie `ia_session` (JWT with session id) → verified against `user_sessions` (revoked/expired rows rejected). Admins can revoke
a user's sessions. `POST /api/auth/logout` revokes the current session. CSRF token returned from `/api/auth/me`.
