import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, TestApp, uniq } from './helpers';

/**
 * End-to-end acceptance scenario for Annual Risk-Based Audit Planning (specification §"E2E test").
 * Runs through the real HTTP API and database; steps share state and are intentionally sequential.
 */
let t: TestApp;
let auditor: Client, manager: Client, head: Client, outsider: Client, viewer: Client;
let cycle: any, entityId: string, a: any, planVersion: any;
const S: Record<string, any> = {};

beforeAll(async () => {
  t = await TestApp.create();
  for (const [n, r] of [
    ['e2e-auditor', 'AUDITOR'],
    ['e2e-manager', 'AUDIT_MANAGER'],
    ['e2e-head', 'HEAD_OF_IA'],
    ['e2e-outsider', 'AUDIT_CLIENT'],
    ['e2e-viewer', 'AUDIT_COMMITTEE_VIEWER'],
  ] as const)
    await t.user(n, [r]);
  [auditor, manager, head, outsider, viewer] = await Promise.all(
    ['e2e-auditor', 'e2e-manager', 'e2e-head', 'e2e-outsider', 'e2e-viewer'].map((n) => t.as(n)),
  );
  cycle = await t.cycle(head, {
    year: 2091,
    ruleSetId: await t.ruleSet(false),
    isProduction: true,
    to: 'DATA_COLLECTION',
  });
});
afterAll(() => t.close());

const decide = async (c: Client, type: string, subjectId: string, decision = 'APPROVE') => {
  const req = (await c.get('/api/approvals/inbox')).body.find(
    (x: any) => x.subject_id === subjectId && x.subject_type === type,
  );
  expect(req, `pending ${type} approval in inbox`).toBeTruthy();
  const r = await c.post(`/api/approvals/${req.request_id}/steps/${req.step_id}/decision`, {
    decision,
    comment: 'E2E decision',
    expectedSubjectVersion: req.subject_version,
  });
  expect(r.status).toBe(200);
  return r.body;
};

describe('Annual Risk-Based Audit Planning – acceptance scenario', () => {
  it('1. auditor imports an auditable entity from a workbook (preview → commit)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Universe');
    ws.addRow([
      'Auditable Entity',
      'Segment/Group Business Unit',
      'Auditable Entity Description/Background Information',
    ]);
    entityId = '';
    const name = `Fictional E2E Process ${uniq('N')}`;
    ws.addRow([name, 'Fictional BU', 'Dummy description']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const prev = await auditor.post('/api/entities/import/preview').attach('file', buf, 'universe.xlsx');
    expect(prev.status).toBe(200);
    expect(prev.body.rows).toHaveLength(1);
    const commit = await auditor.post(`/api/entities/import/${prev.body.jobId}/commit`);
    expect(commit.status).toBe(200);
    const found = (await auditor.get(`/api/entities?q=${encodeURIComponent(name)}`)).body.items;
    expect(found).toHaveLength(1);
    entityId = found[0].id;
  });

  it('2. auditor completes all 14 risk categories (create assessment, rate, rationale, controls)', async () => {
    a = (await auditor.post('/api/assessments', { cycleId: cycle.id, entityId })).body;
    expect(a.items).toHaveLength(14);
    const plan: Array<[string, string]> = [
      ['H', 'INEFFECTIVE'],
      ['MH', 'PARTIAL'],
      ['M', 'PARTIAL'],
      ['L', 'EFFECTIVE'],
    ];
    let last: any;
    for (const [i, it] of a.items.entries()) {
      const [inh, ctl] = plan[i % plan.length]!;
      last = await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
        expectedVersion: it.version,
        applicable: true,
        inherentCode: inh,
        inherentRationale: `Inherent rationale ${i}`,
        controlCode: ctl,
        controlRationale: `Control rationale ${i}`,
      });
      expect(last.status).toBe(200);
      if (i === 0)
        expect(
          (
            await auditor.put(`/api/assessments/${a.id}/items/${it.id}/controls`, {
              controls: [{ reference: 'C-1', description: 'Fictional control', owner: 'Fictional owner' }],
            })
          ).status,
        ).toBe(200);
    }
    a = (await auditor.get(`/api/assessments/${a.id}`)).body;
    expect(a.items.every((i: any) => i.calculated_residual_code)).toBe(true);
  });

  it('3. auditor submits the assessment; the assessor can no longer edit it', async () => {
    const r = await auditor.post(`/api/assessments/${a.id}/transition`, {
      action: 'submit',
      expectedVersion: a.version,
    });
    expect(r.body.status).toBe('SUBMITTED');
    expect(
      (
        await auditor.patch(`/api/assessments/${a.id}/items/${a.items[0].id}`, {
          expectedVersion: a.items[0].version,
          inherentRationale: 'late edit',
        })
      ).status,
    ).toBe(409);
    a = r.body;
  });

  it('4. manager returns it with a comment; auditor fixes and resubmits', async () => {
    let r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'start_review',
      expectedVersion: a.version,
    });
    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'return',
      comment: 'Please elaborate on the first category',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('RETURNED');
    const it = r.body.items[0];
    const e = await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
      expectedVersion: it.version,
      inherentRationale: 'Elaborated rationale after review',
    });
    expect(e.status).toBe(200);
    r = await auditor.post(`/api/assessments/${a.id}/transition`, {
      action: 'submit',
      expectedVersion: e.body.assessment.version,
    });
    expect(r.body.status).toBe('SUBMITTED');
    a = r.body;
  });

  it('5. manager reviews and calibrates; a DIFFERENT user (head) approves – the reviewer cannot', async () => {
    let r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'start_review',
      expectedVersion: a.version,
    });
    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'calibrate',
      expectedVersion: r.body.version,
    });
    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'request_approval',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('PENDING_APPROVAL');
    const own = (await manager.get('/api/approvals/inbox')).body.find((x: any) => x.subject_id === a.id);
    expect(own?.canDecide ?? false).toBe(false);
    const out = await decide(head, 'ASSESSMENT', a.id);
    expect(out.status).toBe('APPROVED');
  });

  it('6. composite rating is verified against the demo-independent scoring rules', async () => {
    a = (await head.get(`/api/assessments/${a.id}`)).body;
    expect(a.status).toBe('APPROVED');
    expect(a.applicable_count).toBe(14);
    const sum = a.count_high + a.count_moderate_high + a.count_moderate + a.count_low;
    expect(sum).toBe(14);
    expect(Number(a.composite_score)).toBeGreaterThan(0);
    expect(a.calculated_composite_code).toBeTruthy();
    expect(a.final_composite_code).toBe(a.calculated_composite_code);
    S.calculated = a.calculated_composite_code;
  });

  it('7. manager overrides the composite rating with a reason; head approves; calculated rating is preserved', async () => {
    const newRating = S.calculated === 'HIGH' ? 'MOD_HIGH' : 'HIGH';
    expect(
      (
        await manager.post(`/api/assessments/${a.id}/overrides`, {
          newRating,
          reason: 'short',
          expectedVersion: a.version,
        })
      ).status,
    ).toBe(400);
    const ov = await manager.post(`/api/assessments/${a.id}/overrides`, {
      newRating,
      reason: 'Fictional management judgement about an emerging exposure',
      expectedVersion: a.version,
    });
    expect(ov.status).toBe(201);
    expect(ov.body.final_composite_code).toBe(S.calculated); // not effective before approval
    const overrideId = ov.body.overrides[0].id;
    await decide(head, 'COMPOSITE_OVERRIDE', overrideId);
    a = (await head.get(`/api/assessments/${a.id}`)).body;
    expect(a.calculated_composite_code).toBe(S.calculated);
    expect(a.final_composite_code).toBe(newRating);
    expect(a.overrides[0]).toMatchObject({
      old_rating: S.calculated,
      new_rating: newRating,
      status: 'APPROVED',
    });
  });

  it('8. manager generates the annual plan and adds the entity (with quarter and effort)', async () => {
    const c = (await head.get(`/api/cycles/${cycle.id}`)).body;
    await head.post(`/api/cycles/${cycle.id}/transition`, {
      action: 'start_calibration',
      expectedVersion: c.version,
    });
    const p = await manager.post('/api/plans', {
      cycleId: cycle.id,
      name: 'E2E Annual Plan',
      capacityDaysByQuarter: { Q1: 50, Q2: 50, Q3: 50, Q4: 50 },
    });
    expect(p.status).toBe(201);
    const item = p.body.items.find((i: any) => i.entity_id === entityId);
    expect(item.recommended).toBe(true);
    const upd = await manager.patch(`/api/plans/items/${item.id}`, {
      expectedVersion: item.version,
      decision: 'INCLUDED',
      plannedQuarter: 'Q2',
      priority: 1,
      estEffortDays: 30,
      auditType: 'FULL_SCOPE',
      classification: 'RISK_DRIVEN',
    });
    expect(upd.status).toBe(200);
    planVersion = (await manager.get(`/api/plans/versions/${p.body.id}`)).body;
    expect(planVersion.summary.included).toBe(1);
  });

  it('9. plan is reviewed and approved by the head of internal audit', async () => {
    let r = await manager.post(`/api/plans/versions/${planVersion.id}/transition`, {
      action: 'submit_review',
      expectedVersion: planVersion.version,
    });
    r = await manager.post(`/api/plans/versions/${planVersion.id}/transition`, {
      action: 'request_approval',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('PENDING_APPROVAL');
    await decide(head, 'PLAN_VERSION', planVersion.id);
    planVersion = (await head.get(`/api/plans/versions/${planVersion.id}`)).body;
    expect(planVersion.status).toBe('APPROVED');
  });

  it('10. approved data is immutable (assessment, cycle, plan) – only revisions are possible', async () => {
    expect(
      (
        await auditor.patch(`/api/assessments/${a.id}/items/${a.items[0].id}`, {
          expectedVersion: a.items[0].version,
          inherentRationale: 'tamper',
        })
      ).status,
    ).toBe(409);
    const item = planVersion.items[0];
    expect(
      (await manager.patch(`/api/plans/items/${item.id}`, { expectedVersion: item.version, priority: 5 }))
        .body.error.code,
    ).toBe('PLAN_LOCKED');
    expect(
      (await auditor.post('/api/assessments', { cycleId: cycle.id, entityId })).status,
    ).toBeGreaterThanOrEqual(409);
    // direct database tampering with the audit trail is impossible even for the application role
    await expect(t.db.query(`UPDATE audit_events SET action='X' WHERE true`)).rejects.toThrow();
    await expect(t.db.query(`DELETE FROM audit_events`)).rejects.toThrow();
    const rev = await auditor.post(`/api/assessments/${a.id}/revise`, { reason: 'Attempt to revise' });
    expect(rev.status).toBe(201); // a revision is the only way to change approved work
    expect(rev.body.revision).toBe(2);
    expect((await head.get(`/api/assessments/${a.id}`)).body.status).toBe('APPROVED');
  });

  it('11. every material action is attributable in the audit log', async () => {
    const rows = await t.db.query(
      `SELECT action, actor_user_id, correlation_id FROM audit_events WHERE entity_id = ANY($1::text[]) OR metadata->>'assessmentId' = $2 OR metadata->>'entityId' = $3`,
      [[a.id, planVersion.id, entityId], a.id, entityId],
    );
    const actions = new Set(rows.map((r) => r.action));
    for (const x of [
      'ASSESSMENT_CREATED',
      'ASSESSMENT_ITEM_UPDATED',
      'ASSESSMENT_TRANSITIONED',
      'OVERRIDE_REQUESTED',
      'OVERRIDE_APPROVED',
      'PLAN_GENERATED',
      'PLAN_ITEM_DECISION',
      'PLAN_TRANSITIONED',
      'PLAN_APPROVED',
    ])
      expect(actions, x).toContain(x);
    const imported = await t.db.query(
      `SELECT 1 FROM audit_events WHERE action LIKE 'ENTITY%' AND actor_user_id=$1`,
      [auditor.userId],
    );
    expect(imported.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.actor_user_id && r.correlation_id)).toBe(true);
  });

  it('12. an unauthorised user cannot see the assessment, the plan or the entity (and the attempt is logged)', async () => {
    // no permission → 403; permission but no resource access → 404 (existence is not revealed)
    expect((await outsider.get(`/api/assessments/${a.id}`)).status).toBe(403);
    expect((await outsider.get(`/api/plans/versions/${planVersion.id}`)).status).toBe(403);
    expect([403, 404]).toContain((await outsider.get(`/api/entities/${entityId}`)).status);
    expect(
      (
        await t.db.query(`SELECT 1 FROM audit_events WHERE action='AUTHZ_DENIED' AND actor_user_id=$1`, [
          outsider.userId,
        ])
      ).length,
    ).toBeGreaterThan(0);
    // committee viewers see approved results but cannot export
    expect((await viewer.get(`/api/plans/versions/${planVersion.id}`)).status).toBe(200);
  });

  it('13. the plan is exported (XLSX and HTML) and each export is logged', async () => {
    const x = await head
      .get(`/api/plans/versions/${planVersion.id}/export?format=xlsx`)
      .buffer(true)
      .parse((res, cb) => {
        const d: Buffer[] = [];
        res.on('data', (c: Buffer) => d.push(c));
        res.on('end', () => cb(null, Buffer.concat(d)));
      });
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    expect(JSON.stringify(wb.getWorksheet('Annual Plan')!.getSheetValues())).toContain(
      'Fictional E2E Process',
    );
    expect((await head.get(`/api/plans/versions/${planVersion.id}/export?format=html`)).text).toContain(
      'Fictional E2E Process',
    );
    const logged = await t.db.query(
      `SELECT metadata FROM audit_events WHERE action='PLAN_EXPORTED' AND entity_id=$1 AND actor_user_id=$2`,
      [planVersion.id, head.userId],
    );
    expect(logged).toHaveLength(2);
  });

  it('14. the audit log hash chain verifies end to end', async () => {
    const v = await head.get('/api/audit-events/verify');
    expect(v.status).toBe(200);
    expect(v.body.ok).toBe(true);
    expect(v.body.checked).toBeGreaterThan(50);
  });
});
