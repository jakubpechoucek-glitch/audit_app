import { Inject, Injectable } from '@nestjs/common';
import { JWTVerifyGetKey, SignJWT, createRemoteJWKSet, jwtVerify } from 'jose';
import { createHash, randomBytes } from 'node:crypto';
import type { Env } from '@audit/config';
import { ENV } from '../common/env';
import { badRequest } from '../common/errors';

export interface IdTokenClaims {
  sub: string;
  oid?: string;
  email?: string;
  preferred_username?: string;
  upn?: string;
  name?: string;
  nonce?: string;
  tid?: string;
}

/**
 * Validates an OIDC id_token: signature (via JWKS), issuer, audience, expiry (jose) and nonce.
 * Exported separately so it can be unit-tested with a locally generated key set.
 */
export async function validateIdToken(
  idToken: string,
  opts: { jwks: JWTVerifyGetKey; issuer: string; clientId: string; nonce: string },
): Promise<IdTokenClaims> {
  const { payload } = await jwtVerify(idToken, opts.jwks, {
    issuer: opts.issuer,
    audience: opts.clientId,
    algorithms: ['RS256', 'ES256', 'PS256'],
    clockTolerance: 30,
  });
  if (payload.nonce !== opts.nonce) throw new Error('nonce mismatch');
  if (!payload.sub) throw new Error('missing sub');
  return payload as unknown as IdTokenClaims;
}

interface Discovery {
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  issuer: string;
}

@Injectable()
export class OidcService {
  private discovery?: Promise<Discovery>;
  private jwks?: JWTVerifyGetKey;
  private readonly key: Uint8Array;
  constructor(@Inject(ENV) private readonly env: Env) {
    this.key = new TextEncoder().encode(env.SESSION_SECRET);
  }

  private async disco(): Promise<Discovery> {
    this.discovery ??= fetch(
      `${this.env.OIDC_ISSUER!.replace(/\/$/, '')}/.well-known/openid-configuration`,
    ).then((r) => {
      if (!r.ok) throw new Error(`OIDC discovery failed: ${r.status}`);
      return r.json() as Promise<Discovery>;
    });
    return this.discovery;
  }

  /** Returns the redirect URL and a short-lived signed transaction cookie holding state, nonce and PKCE verifier. */
  async begin() {
    const d = await this.disco();
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const txn = await new SignJWT({ state, nonce, verifier })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('10m')
      .sign(this.key);
    const url = new URL(d.authorization_endpoint);
    url.search = new URLSearchParams({
      client_id: this.env.OIDC_CLIENT_ID!,
      response_type: 'code',
      redirect_uri: this.env.OIDC_REDIRECT_URI!,
      response_mode: 'query',
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    return { url: url.toString(), txn };
  }

  async complete(q: { code?: string; state?: string }, txnCookie?: string): Promise<IdTokenClaims> {
    if (!q.code || !q.state || !txnCookie)
      throw badRequest('OIDC_BAD_CALLBACK', 'Missing code, state or transaction cookie');
    let txn: { state: string; nonce: string; verifier: string };
    try {
      txn = (await jwtVerify(txnCookie, this.key, { algorithms: ['HS256'] })).payload as any;
    } catch {
      throw badRequest('OIDC_BAD_CALLBACK', 'Login transaction expired');
    }
    if (txn.state !== q.state) throw badRequest('OIDC_STATE_MISMATCH', 'State mismatch');
    const d = await this.disco();
    const res = await fetch(d.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: this.env.OIDC_REDIRECT_URI!,
        client_id: this.env.OIDC_CLIENT_ID!,
        client_secret: this.env.OIDC_CLIENT_SECRET!,
        code_verifier: txn.verifier,
      }),
    });
    if (!res.ok) throw badRequest('OIDC_TOKEN_EXCHANGE_FAILED', 'Token exchange failed');
    const tok = (await res.json()) as { id_token?: string };
    if (!tok.id_token) throw badRequest('OIDC_NO_ID_TOKEN', 'No id_token returned');
    this.jwks ??= createRemoteJWKSet(new URL(d.jwks_uri));
    try {
      return await validateIdToken(tok.id_token, {
        jwks: this.jwks,
        issuer: d.issuer,
        clientId: this.env.OIDC_CLIENT_ID!,
        nonce: txn.nonce,
      });
    } catch (e) {
      throw badRequest('OIDC_INVALID_ID_TOKEN', `id_token rejected: ${(e as Error).message}`);
    }
  }
}
