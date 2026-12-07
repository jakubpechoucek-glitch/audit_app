import { describe, expect, it } from 'vitest';
import { loadEnv } from './index';

const base = { DATABASE_URL: 'postgres://x', SESSION_SECRET: 'x'.repeat(40) };
describe('loadEnv', () => {
  it('refuses dev auth in production', () => {
    expect(() => loadEnv({ ...base, APP_ENV: 'production', AUTH_MODE: 'dev' })).toThrow(/AUTH_MODE=dev/);
  });
  it('refuses dev auth in staging', () => {
    expect(() => loadEnv({ ...base, APP_ENV: 'staging', AUTH_MODE: 'dev' })).toThrow(/AUTH_MODE=dev/);
  });
  it('defaults to oidc and then requires OIDC settings', () => {
    expect(() => loadEnv({ ...base, APP_ENV: 'development' })).toThrow(/OIDC_ISSUER/);
  });
  it('accepts dev auth in development', () => {
    const e = loadEnv({ ...base, APP_ENV: 'development', AUTH_MODE: 'dev' });
    expect(e.DEFAULT_TIMEZONE).toBe('Asia/Manila');
    expect(e.WEB_ORIGIN).toEqual(['http://localhost:3000']);
  });
  it('refuses filesystem storage and dev secrets in production', () => {
    expect(() =>
      loadEnv({
        ...base,
        SESSION_SECRET: 'dev-only-'.padEnd(40, 'x'),
        APP_ENV: 'production',
        AUTH_MODE: 'oidc',
        OIDC_ISSUER: 'a',
        OIDC_CLIENT_ID: 'b',
        OIDC_CLIENT_SECRET: 'c',
        OIDC_REDIRECT_URI: 'd',
      }),
    ).toThrow(/development secret|Filesystem/);
  });
  it('rejects short session secrets', () => {
    expect(() => loadEnv({ ...base, SESSION_SECRET: 'short', AUTH_MODE: 'dev' })).toThrow(/at least 32/);
  });
});
