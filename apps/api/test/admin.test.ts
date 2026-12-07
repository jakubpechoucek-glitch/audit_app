import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, TestApp, uniq } from './helpers';
import { OutboxDispatcher } from '../src/queue/queue.service';

let t: TestApp;
let admin: Client, admin2: Client, head: Client, auditor: Client, manager: Client, viewer: Client;
let entityId: string, restrictedId: string;

beforeAll(async () => {
  t = await TestApp.create();
  for (const [n, r] of [
    ['ad-admin', 'SYSTEM_ADMIN'],
    ['ad-admin2', 'SYSTEM_ADMIN'],
    ['ad-head', 'HEAD_OF_IA'],
    ['ad-auditor', 'AUDITOR'],
    ['ad-manager', 'AUDIT_MANAGER'],
    ['ad-viewer', 'AUDIT_COMMITTEE_VIEWER'],
  ] as const)
    await t.user(n, [r]);
  [admin, admin2, head, auditor, manager, viewer] = await Promise.all(
    ['ad-admin', 'ad-admin2', 'ad-head', 'ad-auditor', 'ad-manager', 'ad-viewer'].map((n) => t.as(n)),
  );
  entityId = (
    await manager.post('/api/entities', {
      code: uniq('AD'),
      name: `Fictional Admin Unit ${uniq('A')}`,
      classification: 'INTERNAL',
    })
  ).body.id;
  restrictedId = (
    await head.post('/api/entities', {
      code: uniq('AX'),
      name: `Fictional Secret Unit ${uniq('S')}`,
      classification: 'RESTRICTED',
    })
  ).body.id;
});
afterAll(() => t.close());

describe('user and role administration', () => {
  it('is limited to administrators and audits role changes', async () => {
    expect((await auditor.get('/api/admin/users')).status).toBe(403);
    const created = await admin.post('/api/admin/users', {
      email: `${uniq('new')}@example.invalid`,
      displayName: 'Fictional New User',
    });
    expect(created.status).toBe(201);
    expect(
      (await admin.post('/api/admin/users', { email: created.body.email.toUpperCase(), displayName: 'Dup' }))
        .body.error.code,
    ).toBe('USER_EXISTS');
    const r = await admin.put(`/api/admin/users/${created.body.id}/roles`, { roleCodes: ['AUDITOR'] });
    expect(r.body.roles).toEqual(['AUDITOR']);
    expect(
      (await admin.put(`/api/admin/users/${created.body.id}/roles`, { roleCodes: ['NOPE'] })).body.error.code,
    ).toBe('UNKNOWN_ROLE');
    const ev = await t.db.query(
      `SELECT before_json, after_json FROM audit_events WHERE action='USER_ROLES_CHANGED' AND entity_id=$1`,
      [created.body.id],
    );
    expect(ev[0]!.after_json.roles).toEqual(['AUDITOR']);
    // segregation: no self role changes
    expect(
      (
        await admin.put(`/api/admin/users/${admin.userId}/roles`, {
          roleCodes: ['SYSTEM_ADMIN', 'HEAD_OF_IA'],
        })
      ).body.error.code,
    ).toBe('SELF_ROLE_CHANGE');
    // system admin cannot read audit content
    expect((await admin.get('/api/assessments')).status).toBe(403);
  });

  it('deactivation revokes live sessions immediately', async () => {
    const victim = await t.user('ad-victim', ['AUDITOR']);
    const vc = await t.as('ad-victim');
    expect((await vc.get('/api/auth/me')).status).toBe(200);
    expect((await admin.patch(`/api/admin/users/${victim.id}`, { isActive: false })).body.is_active).toBe(
      false,
    );
    expect((await vc.get('/api/auth/me')).status).toBe(401);
    expect((await admin.patch(`/api/admin/users/${admin.userId}`, { isActive: false })).body.error.code).toBe(
      'SELF_DEACTIVATION',
    );
  });

  it('role permission changes are audited and cannot lock administrators out', async () => {
    expect(
      (await admin.put('/api/admin/roles/SYSTEM_ADMIN/permissions', { permissions: ['admin.users'] })).body
        .error.code,
    ).toBe('ADMIN_LOCKOUT');
    expect(
      (await admin.put('/api/admin/roles/AUDITOR/permissions', { permissions: ['not.a.permission'] })).body
        .error.code,
    ).toBe('UNKNOWN_PERMISSION');
    const roles = (await admin.get('/api/admin/roles')).body;
    expect(roles.map((x: any) => x.code)).toContain('HEAD_OF_IA');
  });

  it('grants resource access with a reason, optional expiry, revocation and access-review reporting', async () => {
    const grantee = await t.user('ad-grantee', ['AUDITOR']);
    const gc = await t.as('ad-grantee');
    expect((await gc.get(`/api/entities/${restrictedId}`)).status).toBe(404);
    expect(
      (
        await admin.post('/api/admin/grants', {
          userId: grantee.id,
          resourceType: 'ENTITY',
          resourceId: restrictedId,
          reason: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.post('/api/admin/grants', {
          userId: grantee.id,
          resourceType: 'ENTITY',
          resourceId: restrictedId,
          reason: 'Needed for fictional review',
          expiresAt: '2001-01-01T00:00:00Z',
        })
      ).body.error.code,
    ).toBe('INVALID_EXPIRY');
    const g = await admin.post('/api/admin/grants', {
      userId: grantee.id,
      resourceType: 'ENTITY',
      resourceId: restrictedId,
      reason: 'Needed for fictional review',
    });
    expect(g.status).toBe(201);
    expect((await gc.get(`/api/entities/${restrictedId}`)).status).toBe(200);
    expect((await admin.get(`/api/admin/grants?userId=${grantee.id}`)).body).toHaveLength(1);
    const rv = (await admin.get('/api/admin/access-review')).body;
    expect(rv.users.find((u: any) => u.id === grantee.id).active_grants).toBe(1);
    expect(rv.grantsWithoutExpiry).toBeGreaterThan(0);
    expect((await admin.del(`/api/admin/grants/${g.body.id}`, { reason: 'Review finished' })).status).toBe(
      200,
    );
    expect((await gc.get(`/api/entities/${restrictedId}`)).status).toBe(404);
    expect(
      (await admin.del(`/api/admin/grants/${g.body.id}`, { reason: 'Again please' })).body.error.code,
    ).toBe('ALREADY_REVOKED');
    expect(
      (
        await admin.post('/api/admin/grants', {
          userId: admin.userId,
          resourceType: 'ENTITY',
          resourceId: entityId,
          reason: 'Self-service grant',
        })
      ).body.error.code,
    ).toBe('SELF_GRANT');
    const actions = (
      await t.db.query(`SELECT action FROM audit_events WHERE action IN ('ACCESS_GRANTED','ACCESS_REVOKED')`)
    ).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['ACCESS_GRANTED', 'ACCESS_REVOKED']));
  });
});

describe('modules, integrations, AI', () => {
  it('future modules are listed as "Not enabled"; integrations are mocks and disabled by default', async () => {
    expect((await auditor.get('/api/admin/modules')).status).toBe(403);
    const m = (await admin.get('/api/admin/modules')).body;
    expect(m.modules.length).toBeGreaterThan(10);
    expect(m.modules.every((x: any) => !x.enabled && x.label === 'Not enabled')).toBe(true);
    expect(m.integrations.map((i: any) => i.code)).toEqual(
      expect.arrayContaining([
        'sharepoint',
        'databricks',
        'data-warehouse',
        'teams-outlook',
        'power-bi',
        'legacy-audit-import',
      ]),
    );
    expect(m.integrations.every((i: any) => i.mode === 'MOCK' && !i.enabled)).toBe(true);
    expect((await admin.post('/api/admin/integrations/sharepoint/test')).body.error.code).toBe(
      'INTEGRATION_DISABLED',
    );
    expect((await admin.post('/api/admin/integrations/nope/test')).status).toBe(404);
  });

  it('AI is inactive by default and cannot be used', async () => {
    const st = (await auditor.get('/api/ai/status')).body;
    expect(st).toMatchObject({ providerConfigured: false, active: false });
    const rnd = '00000000-0000-4000-8000-000000000000';
    expect(
      (await auditor.post(`/api/ai/assessments/${rnd}/items/${rnd}/suggest-rationale`)).body.error.code,
    ).toBe('AI_DISABLED');
  });
});

describe('notifications, outbox and dashboard', () => {
  it('delivers notifications through the outbox and lets users mark them read', async () => {
    const n = await t.db.query('SELECT 1 FROM notifications WHERE user_id=$1', [head.userId]);
    if (!n.length)
      await t.db.query(
        `INSERT INTO notifications (user_id, kind, title) VALUES ($1,'TEST','Fictional notice')`,
        [head.userId],
      );
    const list = (await head.get('/api/notifications')).body;
    expect(list.length).toBeGreaterThan(0);
    expect((await auditor.post(`/api/notifications/${list[0].id}/read`)).status).toBe(200); // other user: no effect
    expect((await head.get('/api/notifications')).body[0].read_at).toBeNull();
    await head.post(`/api/notifications/${list[0].id}/read`);
    expect(
      (await head.get('/api/notifications')).body.find((x: any) => x.id === list[0].id).read_at,
    ).not.toBeNull();
    await t.db.query(`INSERT INTO outbox_events (topic, payload) VALUES ('notification.created','{}')`);
    const delivered = await t.app.get(OutboxDispatcher).drain();
    expect(delivered).toBeGreaterThan(0);
    expect(
      (
        await t.db.one(
          `SELECT count(*)::int AS n FROM outbox_events WHERE processed_at IS NULL AND attempts < 10`,
        )
      ).n,
    ).toBe(0);
  });

  it('dashboards are role-aware and never leak names of entities the user cannot see', async () => {
    const rs = await t.ruleSet(false);
    const cyc = await t.cycle(head, { year: 2081, ruleSetId: rs, isProduction: true, to: 'DATA_COLLECTION' });
    const a = (await head.post('/api/assessments', { cycleId: cyc.id, entityId: restrictedId })).body;
    expect(a.id).toBeTruthy();
    await t.db.query(`UPDATE risk_assessments SET updated_at = now() - interval '60 days' WHERE id=$1`, [
      a.id,
    ]);
    const mine = await t.user('ad-dash-auditor', ['AUDITOR']);
    void mine;
    const ac = await t.as('ad-dash-auditor');
    const headDash = (await head.get('/api/dashboard')).body;
    expect(headDash.widgets).toEqual(
      expect.arrayContaining(['cycles', 'assessmentsByStatus', 'pendingApprovals']),
    );
    expect(headDash.overdueAssessments.items.some((i: any) => i.id === a.id)).toBe(true);
    const auditorDash = (await ac.get('/api/dashboard')).body;
    expect(JSON.stringify(auditorDash)).not.toMatch(/Fictional Secret Unit/);
    expect(auditorDash.overdueAssessments.items.some((i: any) => i.id === a.id)).toBe(false);
    // committee viewer: results only (no work in progress, no task widgets)
    const vd = (await viewer.get('/api/dashboard')).body;
    expect(vd.assessmentsByStatus.DRAFT).toBeUndefined();
    expect(vd.overdueAssessments).toBeUndefined();
    expect((await admin.get('/api/dashboard')).body.assessmentsByStatus).toBeUndefined();
    void admin2;
  });
});
