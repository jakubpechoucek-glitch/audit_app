import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { Client, TestApp, uniq } from './helpers';

let t: TestApp;
let auditor: Client, manager: Client, head: Client, viewer: Client;
let cycle: any;
const entities: Array<{ id: string; rating: string }> = [];

const mkEntity = async (c: Client, extra: Record<string, unknown> = {}) =>
  (
    await c.post('/api/entities', {
      code: uniq('PL'),
      name: `Fictional Unit ${uniq('U')}`,
      classification: 'INTERNAL',
      ...extra,
    })
  ).body.id as string;

async function fill(c: Client, a: any, inh: string, ctl: string) {
  let last: any;
  for (const it of a.items) {
    last = await c.patch(`/api/assessments/${a.id}/items/${it.id}`, {
      expectedVersion: it.version,
      applicable: true,
      inherentCode: inh,
      inherentRationale: 'Rationale for planning test',
      controlCode: ctl,
      controlRationale: 'Control rationale for planning test',
    });
    if (last.status !== 200) throw new Error(JSON.stringify(last.body));
  }
  return last.body;
}
async function approved(cycleId: string, entityId: string, inh: string, ctl: string) {
  const b = (await auditor.post('/api/assessments', { cycleId, entityId })).body;
  const f = await fill(auditor, b, inh, ctl);
  let s = (
    await auditor.post(`/api/assessments/${b.id}/transition`, {
      action: 'submit',
      expectedVersion: f.assessment.version,
    })
  ).body;
  s = (
    await manager.post(`/api/assessments/${b.id}/transition`, {
      action: 'start_review',
      expectedVersion: s.version,
    })
  ).body;
  s = (
    await manager.post(`/api/assessments/${b.id}/transition`, {
      action: 'calibrate',
      expectedVersion: s.version,
    })
  ).body;
  s = (
    await manager.post(`/api/assessments/${b.id}/transition`, {
      action: 'request_approval',
      expectedVersion: s.version,
    })
  ).body;
  const req = s.approvals[0];
  const step = await t.db.one('SELECT id FROM approval_steps WHERE request_id=$1', [req.id]);
  const ap = await head.post(`/api/approvals/${req.id}/steps/${step.id}/decision`, {
    decision: 'APPROVE',
    expectedSubjectVersion: s.version,
  });
  if (ap.status !== 200) throw new Error(JSON.stringify(ap.body));
  return (await head.get(`/api/assessments/${b.id}`)).body;
}
async function decide(c: Client, reqId: string, version: number, decision = 'APPROVE', comment?: string) {
  const step = await t.db.one(`SELECT id FROM approval_steps WHERE request_id=$1 AND status='PENDING'`, [
    reqId,
  ]);
  return c.post(`/api/approvals/${reqId}/steps/${step.id}/decision`, {
    decision,
    comment,
    expectedSubjectVersion: version,
  });
}

beforeAll(async () => {
  t = await TestApp.create();
  for (const [n, r] of [
    ['pl-auditor', 'AUDITOR'],
    ['pl-manager', 'AUDIT_MANAGER'],
    ['pl-head', 'HEAD_OF_IA'],
    ['pl-viewer', 'AUDIT_COMMITTEE_VIEWER'],
  ] as const)
    await t.user(n, [r]);
  [auditor, manager, head, viewer] = await Promise.all(
    ['pl-auditor', 'pl-manager', 'pl-head', 'pl-viewer'].map((n) => t.as(n)),
  );
  const rs = await t.ruleSet(false);
  cycle = await t.cycle(head, { year: 2071, ruleSetId: rs, isProduction: true, to: 'DATA_COLLECTION' });
  for (const [inh, ctl] of [
    ['H', 'INEFFECTIVE'],
    ['MH', 'PARTIAL'],
    ['L', 'EFFECTIVE'],
  ]) {
    const id = await mkEntity(manager, { previousAuditDate: '2025-01-15' });
    const a = await approved(cycle.id, id, inh, ctl);
    entities.push({ id, rating: a.final_composite_code });
  }
  const c = (await head.get(`/api/cycles/${cycle.id}`)).body;
  await head.post(`/api/cycles/${cycle.id}/transition`, {
    action: 'start_calibration',
    expectedVersion: c.version,
  });
});
afterAll(() => t.close());

describe('annual audit plan', () => {
  let v: any;

  it('requires permission and generates candidates from approved assessments with recommendations (no auto-decisions)', async () => {
    expect((await auditor.post('/api/plans', { cycleId: cycle.id, name: 'Annual Plan 2071' })).status).toBe(
      403,
    );
    const r = await manager.post('/api/plans', {
      cycleId: cycle.id,
      name: 'Annual Plan 2071',
      capacityDaysByQuarter: { Q1: 40, Q2: 40, Q3: 40, Q4: 40 },
    });
    expect(r.status).toBe(201);
    v = r.body;
    expect(v.status).toBe('DRAFT');
    expect(v.items).toHaveLength(3);
    expect(v.items.every((i: any) => i.decision === 'PENDING')).toBe(true);
    const byRating = (rt: string) => v.items.find((i: any) => i.final_composite_code === rt);
    const hi =
      v.items.find((i: any) => i.final_composite_code === 'HIGH') ??
      v.items.find((i: any) => i.final_composite_code === 'MOD_HIGH');
    expect(hi.recommended).toBe(true);
    expect(hi.recommendation_reason).toMatch(/Final composite rating/);
    expect(byRating(entities[2]!.rating)).toBeTruthy();
    expect((await manager.post('/api/plans', { cycleId: cycle.id, name: 'Dup plan' })).body.error.code).toBe(
      'PLAN_EXISTS',
    );
    expect((await head.get(`/api/plans/by-cycle/${cycle.id}`)).body.versions).toHaveLength(1);
  });

  it('refuses generation when there is nothing approved or the cycle is not ready', async () => {
    const rs = await t.ruleSet(false);
    const early = await t.cycle(head, {
      year: 2072,
      ruleSetId: rs,
      isProduction: false,
      to: 'DATA_COLLECTION',
    });
    expect(
      (await manager.post('/api/plans', { cycleId: early.id, name: 'Too early plan' })).body.error.code,
    ).toBe('CYCLE_NOT_READY');
  });

  it('exclusion needs a justification; edits are versioned and audited; decisions are attributable', async () => {
    const [i0, i1, i2] = v.items;
    const bad = await manager.patch(`/api/plans/items/${i2.id}`, {
      expectedVersion: i2.version,
      decision: 'EXCLUDED',
    });
    expect(bad.body.error.code).toBe('JUSTIFICATION_REQUIRED');
    const ex = await manager.patch(`/api/plans/items/${i2.id}`, {
      expectedVersion: i2.version,
      decision: 'EXCLUDED',
      exclusionJustification: 'Covered by external review this year',
    });
    expect(ex.status).toBe(200);
    expect(ex.body.decided_by).toBe(manager.userId);
    expect(
      (await manager.patch(`/api/plans/items/${i2.id}`, { expectedVersion: i2.version, priority: 2 })).body
        .error.code,
    ).toBe('STALE_VERSION');
    expect(
      (
        await manager.patch(`/api/plans/items/${i0.id}`, {
          expectedVersion: i0.version,
          decision: 'INCLUDED',
          estStart: '2071-05-01',
          estEnd: '2071-04-01',
        })
      ).body.error.code,
    ).toBe('INVALID_DATES');
    expect(
      (
        await manager.patch(`/api/plans/items/${i0.id}`, {
          expectedVersion: i0.version,
          decision: 'INCLUDED',
          plannedQuarter: 'Q2',
          priority: 1,
          estEffortDays: 30,
          auditType: 'FULL_SCOPE',
          classification: 'RISK_DRIVEN',
          requiredSkills: ['IT audit'],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await manager.patch(`/api/plans/items/${i1.id}`, {
          expectedVersion: i1.version,
          decision: 'INCLUDED',
          plannedQuarter: 'Q2',
          priority: 2,
          estEffortDays: 20,
        })
      ).status,
    ).toBe(200);
    expect(
      (await auditor.patch(`/api/plans/items/${i1.id}`, { expectedVersion: 9, priority: 3 })).status,
    ).toBe(403);
    const ev = await t.db.query(
      `SELECT action FROM audit_events WHERE entity_type='plan_item' AND entity_id=$1 ORDER BY seq`,
      [i2.id],
    );
    expect(ev.map((e) => e.action)).toContain('PLAN_ITEM_DECISION');
  });

  it('computes capacity and coverage; flags over-capacity quarters', async () => {
    const cov = (await manager.get(`/api/plans/versions/${v.id}/coverage`)).body.summary;
    expect(cov).toMatchObject({
      totalCandidates: 3,
      included: 2,
      excluded: 1,
      pending: 0,
      totalPlannedDays: 50,
      totalCapacityDays: 160,
    });
    const q2 = cov.byQuarter.find((q: any) => q.quarter === 'Q2');
    expect(q2).toMatchObject({
      audits: 2,
      plannedDays: 50,
      capacityDays: 40,
      remainingDays: -10,
      overCapacity: true,
    });
    const cur = (await manager.get(`/api/plans/versions/${v.id}`)).body;
    const cap = await manager.put(`/api/plans/versions/${v.id}/capacity`, {
      expectedVersion: cur.version,
      capacityDaysByQuarter: { Q1: 40, Q2: 60, Q3: 40, Q4: 40 },
    });
    expect(cap.body.summary.byQuarter[1].overCapacity).toBe(false);
  });

  it('only completed, decided plans move forward; approval uses another user (SoD) and locks the version', async () => {
    let cur = (await manager.get(`/api/plans/versions/${v.id}`)).body;
    expect(
      (
        await auditor.post(`/api/plans/versions/${v.id}/transition`, {
          action: 'submit_review',
          expectedVersion: cur.version,
        })
      ).status,
    ).toBe(403);
    let r = await manager.post(`/api/plans/versions/${v.id}/transition`, {
      action: 'submit_review',
      expectedVersion: cur.version,
    });
    expect(r.body.status).toBe('REVIEW');
    // direct approval attempt is not possible
    expect(
      (
        await head.post(`/api/plans/versions/${v.id}/transition`, {
          action: 'approve',
          expectedVersion: r.body.version,
        })
      ).body.error.code,
    ).toMatch(/APPROVAL_REQUIRED|INVALID_TRANSITION/);
    r = await manager.post(`/api/plans/versions/${v.id}/transition`, {
      action: 'request_approval',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('PENDING_APPROVAL');
    const pend = r.body.approvals[0];
    // in-place edits are blocked now
    const it = r.body.items[0];
    expect(
      (await manager.patch(`/api/plans/items/${it.id}`, { expectedVersion: it.version, priority: 5 })).body
        .error.code,
    ).toBe('PLAN_LOCKED');
    expect((await decide(manager, pend.id, r.body.version)).status).toBe(403); // managers cannot approve plans
    const ok = await decide(head, pend.id, r.body.version);
    expect(ok.body.status).toBe('APPROVED');
    cur = (await head.get(`/api/plans/versions/${v.id}`)).body;
    expect(cur.status).toBe('APPROVED');
    expect(
      (
        await manager.put(`/api/plans/versions/${v.id}/capacity`, {
          expectedVersion: cur.version,
          capacityDaysByQuarter: { Q1: 1 },
        })
      ).body.error.code,
    ).toBe('PLAN_LOCKED');
    v = cur;
  });

  it('revises an approved plan with a reason; the new version compares against the old and supersedes it on approval', async () => {
    expect((await manager.post(`/api/plans/versions/${v.id}/revise`, { reason: 'x' })).status).toBe(400);
    const rev = await manager.post(`/api/plans/versions/${v.id}/revise`, {
      reason: 'Regulator requested an additional audit',
    });
    expect(rev.status).toBe(201);
    expect(rev.body.status).toBe('REVISED');
    expect(rev.body.version_no).toBe(2);
    expect(
      (await manager.post(`/api/plans/versions/${v.id}/revise`, { reason: 'Second revision attempt' })).body
        .error.code,
    ).toBe('REVISION_IN_PROGRESS');
    const ex = rev.body.items.find((i: any) => i.decision === 'EXCLUDED');
    const inc = await manager.patch(`/api/plans/items/${ex.id}`, {
      expectedVersion: ex.version,
      decision: 'INCLUDED',
      plannedQuarter: 'Q4',
      estEffortDays: 15,
    });
    expect(inc.status).toBe(200);
    const cmp = (await manager.get(`/api/plans/versions/${rev.body.id}/compare?with=${v.id}`)).body;
    expect(cmp.changed).toBe(1);
    expect(cmp.rows.find((r: any) => r.change === 'CHANGED').changes.map((c: any) => c.field)).toEqual(
      expect.arrayContaining(['decision', 'planned_quarter']),
    );
    let s = (
      await manager.post(`/api/plans/versions/${rev.body.id}/transition`, {
        action: 'submit_review',
        expectedVersion: (await manager.get(`/api/plans/versions/${rev.body.id}`)).body.version,
      })
    ).body;
    s = (
      await manager.post(`/api/plans/versions/${rev.body.id}/transition`, {
        action: 'request_approval',
        expectedVersion: s.version,
      })
    ).body;
    // rejection returns it to review with the comment
    const rj = await decide(head, s.approvals[0].id, s.version, 'REJECT', 'Capacity not sufficient');
    expect(rj.body.status).toBe('REJECTED');
    expect((await manager.get(`/api/plans/versions/${rev.body.id}`)).body.status).toBe('REVIEW');
    let s2 = (await manager.get(`/api/plans/versions/${rev.body.id}`)).body;
    s2 = (
      await manager.post(`/api/plans/versions/${rev.body.id}/transition`, {
        action: 'request_approval',
        expectedVersion: s2.version,
      })
    ).body;
    const pend = s2.approvals.find((a: any) => a.status === 'PENDING');
    expect((await decide(head, pend.id, s2.version)).body.status).toBe('APPROVED');
    expect((await head.get(`/api/plans/versions/${v.id}`)).body.status).toBe('SUPERSEDED');
    expect((await head.get(`/api/plans/versions/${rev.body.id}`)).body.status).toBe('APPROVED');
    v = (await head.get(`/api/plans/versions/${rev.body.id}`)).body;
  });

  it('exports XLSX and PDF-ready HTML, logs each export, and respects visibility', async () => {
    expect((await auditor.get(`/api/plans/versions/${v.id}/export`)).status).toBe(403);
    const x = await head
      .get(`/api/plans/versions/${v.id}/export?format=xlsx`)
      .buffer(true)
      .parse((res, cb) => {
        const d: Buffer[] = [];
        res.on('data', (c: Buffer) => d.push(c));
        res.on('end', () => cb(null, Buffer.concat(d)));
      });
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    expect(wb.getWorksheet('Annual Plan')!.rowCount).toBeGreaterThan(4);
    const h = await head.get(`/api/plans/versions/${v.id}/export?format=html`);
    expect(h.text).toContain('<table>');
    expect(h.text).not.toContain('PENDING');
    const logs = await t.db.query(
      `SELECT metadata FROM audit_events WHERE action='PLAN_EXPORTED' AND entity_id=$1`,
      [v.id],
    );
    expect(logs.map((l) => l.metadata.format).sort()).toEqual(['html', 'xlsx']);
    // committee viewer sees the approved plan but cannot export
    expect((await viewer.get(`/api/plans/versions/${v.id}`)).status).toBe(200);
    expect((await viewer.get(`/api/plans/versions/${v.id}/export`)).status).toBe(403);
  });

  it('hides draft plans from users without plan.view.draft and entities they cannot see', async () => {
    const rs = await t.ruleSet(false);
    const c2 = await t.cycle(head, { year: 2073, ruleSetId: rs, isProduction: true, to: 'DATA_COLLECTION' });
    const eid = await mkEntity(manager);
    await approved(c2.id, eid, 'M', 'PARTIAL');
    const cc = (await head.get(`/api/cycles/${c2.id}`)).body;
    await head.post(`/api/cycles/${c2.id}/transition`, {
      action: 'start_calibration',
      expectedVersion: cc.version,
    });
    const draft = (await manager.post('/api/plans', { cycleId: c2.id, name: 'Draft only plan' })).body;
    expect((await viewer.get(`/api/plans/versions/${draft.id}`)).status).toBe(404);
    expect((await viewer.get(`/api/plans/by-cycle/${c2.id}`)).body.versions).toEqual([]);
  });

  it('records the plan lifecycle in the audit log', async () => {
    const ev = await t.db.query(`SELECT DISTINCT action FROM audit_events WHERE action LIKE 'PLAN_%'`);
    const a = ev.map((e) => e.action);
    for (const x of [
      'PLAN_GENERATED',
      'PLAN_ITEM_DECISION',
      'PLAN_TRANSITIONED',
      'PLAN_APPROVED',
      'PLAN_REVISION_CREATED',
      'PLAN_SUPERSEDED',
      'PLAN_REJECTED',
      'PLAN_EXPORTED',
    ])
      expect(a).toContain(x);
  });
});
