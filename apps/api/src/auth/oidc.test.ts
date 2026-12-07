import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { validateIdToken } from './oidc';

const issuer = 'https://login.example.test/tenant/v2.0';
const clientId = 'client-123';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const sign = (
    claims: Record<string, unknown>,
    o: { iss?: string; aud?: string; exp?: string; key?: any } = {},
  ) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(o.iss ?? issuer)
      .setAudience(o.aud ?? clientId)
      .setSubject('sub-1')
      .setIssuedAt()
      .setExpirationTime(o.exp ?? '5m')
      .sign(o.key ?? privateKey);
  return { jwks, sign };
}

describe('validateIdToken', () => {
  it('accepts a valid token', async () => {
    const { jwks, sign } = await setup();
    const c = await validateIdToken(await sign({ nonce: 'n1', oid: 'o1' }), {
      jwks,
      issuer,
      clientId,
      nonce: 'n1',
    });
    expect(c.oid).toBe('o1');
  });
  it('rejects wrong nonce, issuer, audience and expiry', async () => {
    const { jwks, sign } = await setup();
    const opts = { jwks, issuer, clientId, nonce: 'n1' };
    await expect(validateIdToken(await sign({ nonce: 'other' }), opts)).rejects.toThrow(/nonce/);
    await expect(
      validateIdToken(await sign({ nonce: 'n1' }, { iss: 'https://evil' }), opts),
    ).rejects.toThrow();
    await expect(validateIdToken(await sign({ nonce: 'n1' }, { aud: 'other' }), opts)).rejects.toThrow();
    await expect(validateIdToken(await sign({ nonce: 'n1' }, { exp: '-5m' }), opts)).rejects.toThrow();
  });
  it('rejects a token signed with an unknown key', async () => {
    const { jwks, sign } = await setup();
    const other = await generateKeyPair('RS256');
    await expect(
      validateIdToken(await sign({ nonce: 'n1' }, { key: other.privateKey }), {
        jwks,
        issuer,
        clientId,
        nonce: 'n1',
      }),
    ).rejects.toThrow();
  });
  it('rejects unsigned (alg=none) tokens', async () => {
    const { jwks } = await setup();
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ iss: issuer, aud: clientId, sub: 'x', nonce: 'n1', exp: 9999999999 })).toString('base64url')}.`;
    await expect(validateIdToken(none, { jwks, issuer, clientId, nonce: 'n1' })).rejects.toThrow();
  });
});
