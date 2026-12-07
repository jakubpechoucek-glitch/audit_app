import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await TestApp.create();
  await t.user('auth-auditor', ['AUDITOR']);
  await t.user('auth-admin', ['SYSTEM_ADMIN']);
});
afterAll(() => t.close());

describe('authentication', () => {
  it('rejects unauthenticated calls', async () => {
    expect((await t.anonymous().get('/api/auth/me')).status).toBe(401);
    expect((await t.anonymous().get('/api/audit-events')).status).toBe(401);
  });
  it('health endpoints are public', async () => {
    expect((await t.anonymous().get('/api/health/live')).status).toBe(200);
    expect((await t.anonymous().get('/api/health/ready')).body.status).toBe('ready');
  });
  it('dev login works only for dev users and exposes roles + permissions', async () => {
    expect(
      (await t.anonymous().post('/api/auth/dev/login').send({ email: 'nobody@test.invalid' })).status,
    ).toBe(403);
    const c = await t.as('auth-auditor');
    const me = await c.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.roles).toEqual(['AUDITOR']);
    expect(me.body.permissions).toContain('assessment.edit');
    expect(me.body.permissions).not.toContain('assessment.approve');
  });
  it('enforces CSRF on state-changing requests', async () => {
    const c = await t.as('auth-auditor');
    const r = await t.anonymous().post('/api/auth/logout'); // no cookie
    expect(r.status).toBe(401);
    // valid session, missing csrf header
    const agent = (await import('supertest')).default.agent(t.server);
    await agent.post('/api/auth/dev/login').send({ email: c.email });
    const bad = await agent.post('/api/auth/logout');
    expect(bad.status).toBe(403);
    expect(bad.body.error.code).toBe('CSRF_INVALID');
  });
  it('revoked sessions stop working immediately', async () => {
    const agent = (await import('supertest')).default.agent(t.server);
    const login = await agent.post('/api/auth/dev/login').send({ email: 'auth-auditor@test.invalid' });
    expect((await agent.get('/api/auth/me')).status).toBe(200);
    await agent.post('/api/auth/logout').set('x-csrf-token', login.body.csrfToken);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });
  it('deactivated users lose access on the next request', async () => {
    const u = await t.user('auth-temp', ['AUDITOR']);
    const c = await t.as('auth-temp');
    expect((await c.get('/api/auth/me')).status).toBe(200);
    await t.db.query('UPDATE users SET is_active=false WHERE id=$1', [u.id]);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });
});

describe('authorization is enforced by the API', () => {
  it('returns 403 and writes an AUTHZ_DENIED audit event', async () => {
    const c = await t.as('auth-auditor');
    const res = await c.get('/api/audit-events');
    expect(res.status).toBe(403);
    const ev = await t.db.query(
      `SELECT 1 FROM audit_events WHERE action='AUTHZ_DENIED' AND actor_user_id=$1`,
      [c.userId],
    );
    expect(ev.length).toBeGreaterThan(0);
  });
  it('system administrator can read the audit log and access to it is itself logged', async () => {
    const c = await t.as('auth-admin');
    expect((await c.get('/api/audit-events?pageSize=5')).status).toBe(200);
    const ev = await t.db.query(
      `SELECT 1 FROM audit_events WHERE action='AUDIT_LOG_VIEWED' AND actor_user_id=$1`,
      [c.userId],
    );
    expect(ev.length).toBeGreaterThan(0);
  });
  it('audit chain verifies after all events written so far', async () => {
    const c = await t.as('auth-admin');
    const v = await c.get('/api/audit-events/verify');
    expect(v.body.ok).toBe(true);
    expect(v.body.checked).toBeGreaterThan(3);
  });
  it('sends security headers and hides internals in errors', async () => {
    const res = await t.anonymous().get('/api/nope');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(JSON.stringify(res.body)).not.toMatch(/stack|node_modules/);
    expect(res.headers['x-request-id']).toBeTruthy();
  });
  it('applies a strict CORS allowlist', async () => {
    const ok = await t.anonymous().get('/api/health/live').set('Origin', 'http://localhost:3000');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const bad = await t.anonymous().get('/api/health/live').set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});
