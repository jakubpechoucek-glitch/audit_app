import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, TestApp, uniq } from './helpers';

let t: TestApp;
let auditor: Client, manager: Client, head: Client, auditor2: Client;
let ruleSetId: string;
const CATS = 14;

const entity = async (c: Client) =>
  (
    await c.post('/api/entities', {
      code: uniq('AE'),
      name: `Fictional Process ${uniq('P')}`,
      classification: 'INTERNAL',
    })
  ).body.id as string;

/** Fills all 14 categories; returns last assessment payload. */
async function fill(c: Client, a: any, plan: Array<[string, string]> | 'NA-last') {
  const items = a.items as any[];
  let last: any;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const naLast = plan === 'NA-last' && i >= items.length - 3;
    const [inh, ctl] = plan === 'NA-last' ? ['MH', 'EFFECTIVE'] : plan[i % plan.length]!;
    const body = naLast
      ? {
          expectedVersion: it.version,
          applicable: false,
          inherentRationale: 'Not applicable to this process',
        }
      : {
          expectedVersion: it.version,
          applicable: true,
          inherentCode: inh,
          inherentRationale: `Inherent rationale ${i}`,
          controlCode: ctl,
          controlRationale: `Control rationale ${i}`,
        };
    last = await c.patch(`/api/assessments/${a.id}/items/${it.id}`, body);
    if (last.status !== 200) throw new Error(`item patch failed: ${JSON.stringify(last.body)}`);
  }
  return last.body;
}

beforeAll(async () => {
  t = await TestApp.create();
  for (const [n, r] of [
    ['as-auditor', 'AUDITOR'],
    ['as-auditor2', 'AUDITOR'],
    ['as-manager', 'AUDIT_MANAGER'],
    ['as-head', 'HEAD_OF_IA'],
  ] as const)
    await t.user(n, [r]);
  [auditor, auditor2, manager, head] = await Promise.all(
    ['as-auditor', 'as-auditor2', 'as-manager', 'as-head'].map((n) => t.as(n)),
  );
  ruleSetId = await t.ruleSet(true);
});
afterAll(() => t.close());

describe('assessment lifecycle', () => {
  let cycle: any, entityId: string, a: any;

  it('creates an assessment with one item per active category (14 seeded)', async () => {
    cycle = await t.cycle(head, { year: 2061, ruleSetId, to: 'DATA_COLLECTION' });
    entityId = await entity(manager);
    const r = await auditor.post('/api/assessments', { cycleId: cycle.id, entityId });
    expect(r.status).toBe(201);
    a = r.body;
    expect(a.items).toHaveLength(CATS);
    expect(a.items.map((i: any) => i.category_name)).toContain('Data Management Risk');
    expect(a.status).toBe('DRAFT');
    expect(a.ruleSet.warning).toContain('DEMO');
    expect((await auditor.post('/api/assessments', { cycleId: cycle.id, entityId })).body.error.code).toBe(
      'ASSESSMENT_EXISTS',
    );
  });

  it('calculates residual via the configured matrix and the composite from the reference-style formula', async () => {
    const plan: Array<[string, string]> = [
      ['H', 'PARTIAL'],
      ['MH', 'EFFECTIVE'],
      ['M', 'EFFECTIVE'],
      ['H', 'EFFECTIVE'],
    ];
    const res = await fill(auditor, a, plan);
    expect(res.assessment).toMatchObject({ applicable_count: 14 });
    const fresh = (await auditor.get(`/api/assessments/${a.id}`)).body;
    const residuals = fresh.items.map((i: any) => i.calculated_residual_code);
    // pattern: HIGH, MODERATE, LOW, MOD_HIGH repeated over 14 categories
    expect(residuals.slice(0, 4)).toEqual(['HIGH', 'MODERATE', 'LOW', 'MOD_HIGH']);
    expect(fresh.count_high).toBe(4);
    expect(fresh.count_moderate_high).toBe(3);
    expect(fresh.count_moderate).toBe(4);
    expect(fresh.count_low).toBe(3);
    // (4*4 + 3*3 + 4*2 + 3*1) / 14 = 36/14 = 2.5714 → Moderate-High
    expect(fresh.composite_score).toBe('2.5714');
    expect(fresh.calculated_composite_code).toBe('MOD_HIGH');
    expect(fresh.final_composite_code).toBe('MOD_HIGH');
    expect(fresh.validation).toEqual([]);
    a = fresh;
  });

  it('rejects invalid ratings and enforces item-level optimistic locking', async () => {
    const it = a.items[0];
    expect(
      (
        await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
          expectedVersion: it.version,
          inherentCode: 'XL',
        })
      ).body.error.code,
    ).toBe('INVALID_RATING');
    const stale = await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
      expectedVersion: it.version - 1,
      inherentRationale: 'x',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_VERSION');
  });

  it('only the assessor (or a reviewer) may edit', async () => {
    const it = a.items[0];
    const r = await auditor2.patch(`/api/assessments/${a.id}/items/${it.id}`, {
      expectedVersion: it.version,
      inherentRationale: 'hijack',
    });
    expect(r.status).toBe(403);
  });

  it('submission validates completeness (N/A needs a justification)', async () => {
    const b = await auditor.post('/api/assessments', { cycleId: cycle.id, entityId: await entity(manager) });
    const sub = await auditor.post(`/api/assessments/${b.body.id}/transition`, {
      action: 'submit',
      expectedVersion: b.body.version,
    });
    expect(sub.status).toBe(422);
    expect(sub.body.error.code).toBe('ASSESSMENT_INCOMPLETE');
    expect(sub.body.error.details.length).toBeGreaterThan(10);
  });

  it('submit → return with comments → resubmit → review → calibrate with a proposed change → request approval', async () => {
    let r = await auditor.post(`/api/assessments/${a.id}/transition`, {
      action: 'submit',
      expectedVersion: a.version,
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('SUBMITTED');
    // approvals cannot be skipped
    expect(
      (
        await manager.post(`/api/assessments/${a.id}/transition`, {
          action: 'approve',
          expectedVersion: r.body.version,
        })
      ).body.error.code,
    ).toMatch(/APPROVAL_REQUIRED|INVALID_TRANSITION/);
    // the assessor cannot review their own work (SoD)
    expect(
      (
        await auditor.post(`/api/assessments/${a.id}/transition`, {
          action: 'start_review',
          expectedVersion: r.body.version,
        })
      ).status,
    ).toBe(403);
    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'start_review',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('IN_REVIEW');
    const noComment = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'return',
      expectedVersion: r.body.version,
    });
    expect(noComment.body.error.code).toBe('COMMENT_REQUIRED');
    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'return',
      comment: 'Please substantiate IT risk controls',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('RETURNED');
    expect(r.body.comments.some((c: any) => c.kind === 'RETURN')).toBe(true);
    expect((await auditor.get(`/api/assessments/${a.id}`)).body.canEdit).toBe(true); // returned work is editable by the assessor again
    const notified = await t.db.query(
      `SELECT 1 FROM notifications WHERE user_id=$1 AND kind='ASSESSMENT_RETURNED'`,
      [auditor.userId],
    );
    expect(notified.length).toBeGreaterThan(0);

    // returned assessments are editable again; submitted ones are not
    const it = r.body.items[1];
    const e = await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
      expectedVersion: it.version,
      controlRationale: 'Updated control rationale after review',
    });
    expect(e.status).toBe(200);
    r = await auditor.post(`/api/assessments/${a.id}/transition`, {
      action: 'submit',
      expectedVersion: e.body.assessment.version,
    });
    expect(r.body.status).toBe('SUBMITTED');
    expect(
      (
        await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
          expectedVersion: it.version + 1,
          controlRationale: 'sneaky',
        })
      ).body.error.code,
    ).toBe('ASSESSMENT_LOCKED');

    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'start_review',
      expectedVersion: r.body.version,
    });
    expect(r.body.status).toBe('IN_REVIEW');

    // calibration session: propose + accept a change (changes M/EFFECTIVE→ inherent H on item 2)
    const cal = await manager.post('/api/calibration/sessions', {
      cycleId: cycle.id,
      name: 'Q4 calibration',
    });
    expect(cal.status).toBe(201);
    const target = r.body.items[2];
    const prop = await manager.post(`/api/calibration/sessions/${cal.body.id}/changes`, {
      assessmentId: a.id,
      itemId: target.id,
      field: 'inherent',
      proposedValue: 'H',
      rationale: 'Peer comparison shows higher exposure',
    });
    expect(prop.status).toBe(201);
    expect(prop.body.old_value).toBe('M');
    const dec = await manager.post(`/api/calibration/changes/${prop.body.id}/decision`, {
      decision: 'ACCEPT',
      comment: 'Agreed in session',
    });
    expect(dec.body.status).toBe('ACCEPTED');
    const after = (await manager.get(`/api/assessments/${a.id}`)).body;
    expect(after.items[2].inherent_code).toBe('H');
    expect(after.items[2].calculated_residual_code).toBe('MOD_HIGH'); // H × EFFECTIVE
    // 36 - 1 (LOW→) : LOW→MOD_HIGH = +2 points → 38/14 = 2.7143
    expect(after.composite_score).toBe('2.7143');
    const closeFail = await manager.post(`/api/calibration/sessions/${cal.body.id}/close`);
    expect(closeFail.status).toBe(200);
    // the assessor may not decide calibration changes on their own assessment: auditor lacks permission altogether
    expect(
      (await auditor.post(`/api/calibration/changes/${prop.body.id}/decision`, { decision: 'REJECT' }))
        .status,
    ).toBe(403);

    r = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'calibrate',
      expectedVersion: after.version,
    });
    expect(r.body.status).toBe('CALIBRATED');
    a = r.body;
  });

  it('blocks approval while demo rules are active in a PRODUCTION cycle', async () => {
    const pc = await t.cycle(head, { year: 2062, ruleSetId, isProduction: true, to: 'DATA_COLLECTION' });
    const e2 = await entity(manager);
    const b = (await auditor.post('/api/assessments', { cycleId: pc.id, entityId: e2 })).body;
    await fill(auditor, b, 'NA-last');
    let s = (
      await auditor.post(`/api/assessments/${b.id}/transition`, {
        action: 'submit',
        expectedVersion: (await auditor.get(`/api/assessments/${b.id}`)).body.version,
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
    expect(s.applicable_count).toBe(11);
    const req = await manager.post(`/api/assessments/${b.id}/transition`, {
      action: 'request_approval',
      expectedVersion: s.version,
    });
    expect(req.status).toBe(422);
    expect(req.body.error.code).toBe('DEMO_RULES_ACTIVE');
    // cycle approval is blocked too
    const blockers = (await head.get(`/api/cycles/${pc.id}`)).body.blockers.map((x: any) => x.code);
    expect(blockers).toContain('DEMO_RULES_ACTIVE');
    // the same flow with an approved (non-demo) rule set is allowed
    const prodRs = await t.ruleSet(false);
    const pc2 = await t.cycle(head, {
      year: 2063,
      ruleSetId: prodRs,
      isProduction: true,
      to: 'DATA_COLLECTION',
    });
    expect((await head.get(`/api/cycles/${pc2.id}`)).body.demoRulesWarning).toBeNull();
  });

  it('enforces segregation of duties and stale-approval protection, then approves with a different user', async () => {
    const req = await manager.post(`/api/assessments/${a.id}/transition`, {
      action: 'request_approval',
      expectedVersion: a.version,
    });
    expect(req.status).toBe(200);
    expect(req.body.status).toBe('PENDING_APPROVAL');
    const pending = req.body.approvals[0];

    // inbox: manager is blocked by SoD (reviewer/requester), head can decide, auditor sees nothing
    const mInbox = (await manager.get('/api/approvals/inbox')).body.find((x: any) => x.subject_id === a.id);
    expect(mInbox.canDecide).toBe(false);
    const hInbox = (await head.get('/api/approvals/inbox')).body.find((x: any) => x.subject_id === a.id);
    expect(hInbox.canDecide).toBe(true);
    expect(
      (await auditor.get('/api/approvals/inbox')).body.find((x: any) => x.subject_id === a.id),
    ).toBeUndefined();

    const step = await t.db.one('SELECT id FROM approval_steps WHERE request_id=$1', [pending.id]);
    const own = await manager.post(`/api/approvals/${pending.id}/steps/${step.id}/decision`, {
      decision: 'APPROVE',
      expectedSubjectVersion: req.body.version,
    });
    expect(own.status).toBe(403);
    expect(own.body.error.code).toBe('SOD_VIOLATION');
    expect(
      (
        await auditor.post(`/api/approvals/${pending.id}/steps/${step.id}/decision`, {
          decision: 'APPROVE',
          expectedSubjectVersion: req.body.version,
        })
      ).status,
    ).toBe(403);

    // stale: someone changed the record after the approval was requested
    await t.db.query('UPDATE risk_assessments SET version=version+1 WHERE id=$1', [a.id]);
    const stale = await head.post(`/api/approvals/${pending.id}/steps/${step.id}/decision`, {
      decision: 'APPROVE',
      expectedSubjectVersion: req.body.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_APPROVAL');
    await t.db.query('UPDATE risk_assessments SET version=version-1 WHERE id=$1', [a.id]);

    expect(
      (
        await head.post(`/api/approvals/${pending.id}/steps/${step.id}/decision`, {
          decision: 'REJECT',
          expectedSubjectVersion: req.body.version,
        })
      ).body.error.code,
    ).toBe('COMMENT_REQUIRED');
    const ok = await head
      .post(`/api/approvals/${pending.id}/steps/${step.id}/decision`, {
        decision: 'APPROVE',
        comment: 'Approved',
        expectedSubjectVersion: req.body.version,
      })
      .set('Idempotency-Key', 'k-' + uniq('x'));
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('APPROVED');
    const done = (await head.get(`/api/assessments/${a.id}`)).body;
    expect(done.status).toBe('APPROVED');
    expect(done.final_composite_code).toBe('MOD_HIGH');
    expect(done.calculated_composite_code).toBe('MOD_HIGH');
    // can't decide twice
    expect(
      (
        await head.post(`/api/approvals/${pending.id}/steps/${step.id}/decision`, {
          decision: 'APPROVE',
          expectedSubjectVersion: req.body.version,
        })
      ).status,
    ).toBe(409);
    a = done;
  });

  it('approved assessments are immutable; changes need a revision', async () => {
    const it = a.items[0];
    expect(
      (
        await auditor.patch(`/api/assessments/${a.id}/items/${it.id}`, {
          expectedVersion: it.version,
          inherentRationale: 'edit approved',
        })
      ).body.error.code,
    ).toBe('ASSESSMENT_LOCKED');
    expect(
      (
        await auditor.post(`/api/assessments/${a.id}/transition`, {
          action: 'submit',
          expectedVersion: a.version,
        })
      ).body.error.code,
    ).toBe('INVALID_TRANSITION');
    expect((await auditor.post(`/api/assessments/${a.id}/revise`, { reason: 'x' })).status).toBe(400);
    const rev = await auditor.post(`/api/assessments/${a.id}/revise`, {
      reason: 'New regulation requires reassessment',
    });
    expect(rev.status).toBe(201);
    expect(rev.body.revision).toBe(2);
    expect(rev.body.status).toBe('DRAFT');
    expect(rev.body.items).toHaveLength(CATS);
    expect(rev.body.items[2].inherent_code).toBe('H'); // content carried over
    expect(
      (await auditor.post(`/api/assessments/${a.id}/revise`, { reason: 'Second attempt while open' })).body
        .error.code,
    ).toBe('REVISION_IN_PROGRESS');
    // original stays approved until the revision itself is approved
    expect((await auditor.get(`/api/assessments/${a.id}`)).body.status).toBe('APPROVED');
    const cmp = await auditor.get(`/api/assessments/${rev.body.id}/compare?with=${a.id}`);
    expect(cmp.body.rows).toHaveLength(CATS);
    expect(cmp.body.rows.every((r: any) => !r.changed)).toBe(true);
  });

  it('records overrides separately, requires reason + approval, never overwrites the calculated rating', async () => {
    const short = await manager.post(`/api/assessments/${a.id}/overrides`, {
      newRating: 'HIGH',
      reason: 'short',
      expectedVersion: a.version,
    });
    expect(short.status).toBe(400);
    const nochange = await manager.post(`/api/assessments/${a.id}/overrides`, {
      newRating: 'MOD_HIGH',
      reason: 'Same rating as before',
      expectedVersion: a.version,
    });
    expect(nochange.body.error.code).toBe('NO_CHANGE');
    expect(
      (
        await auditor.post(`/api/assessments/${a.id}/overrides`, {
          newRating: 'HIGH',
          reason: 'Auditors cannot override',
          expectedVersion: a.version,
        })
      ).status,
    ).toBe(403);
    const ov = await manager.post(`/api/assessments/${a.id}/overrides`, {
      newRating: 'HIGH',
      reason: 'Pending regulatory investigation raises exposure',
      expectedVersion: a.version,
    });
    expect(ov.status).toBe(201);
    expect(ov.body.final_composite_code).toBe('MOD_HIGH'); // not effective until approved
    expect(ov.body.overrides[0]).toMatchObject({
      status: 'PENDING',
      old_rating: 'MOD_HIGH',
      new_rating: 'HIGH',
    });
    const pend = ov.body.approvals.find(
      (x: any) => x.subject_type === 'COMPOSITE_OVERRIDE' && x.status === 'PENDING',
    );
    const step = await t.db.one('SELECT id FROM approval_steps WHERE request_id=$1', [pend.id]);
    // requester cannot approve own override
    expect(
      (
        await manager.post(`/api/approvals/${pend.id}/steps/${step.id}/decision`, {
          decision: 'APPROVE',
          expectedSubjectVersion: pend.subject_version,
        })
      ).status,
    ).toBe(403);
    const ap = await head.post(`/api/approvals/${pend.id}/steps/${step.id}/decision`, {
      decision: 'APPROVE',
      comment: 'Justified',
      expectedSubjectVersion: pend.subject_version,
    });
    expect(ap.body.status).toBe('APPROVED');
    const fin = (await head.get(`/api/assessments/${a.id}`)).body;
    expect(fin.calculated_composite_code).toBe('MOD_HIGH');
    expect(fin.final_composite_code).toBe('HIGH');
    expect(fin.overrides[0]).toMatchObject({
      status: 'APPROVED',
      requested_by_name: 'as-manager',
      decided_by_name: 'as-head',
    });
    const ev = await t.db.query(
      `SELECT action, reason, before_json, after_json FROM audit_events WHERE entity_id=$1 AND action LIKE 'OVERRIDE_%' ORDER BY seq`,
      [a.id],
    );
    expect(ev.map((e) => e.action)).toEqual(['OVERRIDE_REQUESTED', 'OVERRIDE_APPROVED']);
    expect(ev[1].after_json.finalComposite).toBe('HIGH');
    expect(ev[0].reason).toContain('regulatory');
  });

  it('every material step is in the immutable audit log, attributable and chained', async () => {
    const ev = await t.db.query(
      `SELECT action, actor_user_id, correlation_id FROM audit_events WHERE entity_id=$1 OR metadata->>'assessmentId'=$1 ORDER BY seq`,
      [a.id],
    );
    const actions = ev.map((e) => e.action);
    for (const x of [
      'ASSESSMENT_CREATED',
      'ASSESSMENT_ITEM_UPDATED',
      'ASSESSMENT_TRANSITIONED',
      'ASSESSMENT_APPROVED',
      'OVERRIDE_REQUESTED',
      'OVERRIDE_APPROVED',
      'ASSESSMENT_APPROVED',
    ])
      expect(actions).toContain(x);
    expect(ev.every((e) => e.actor_user_id && e.correlation_id)).toBe(true);
    const hist = (await head.get(`/api/assessments/${a.id}`)).body.history.map(
      (h: any) => `${h.from_status}>${h.to_status}`,
    );
    expect(hist).toEqual(
      expect.arrayContaining([
        'DRAFT>SUBMITTED',
        'SUBMITTED>IN_REVIEW',
        'IN_REVIEW>RETURNED',
        'RETURNED>SUBMITTED',
        'CALIBRATED>PENDING_APPROVAL',
        'PENDING_APPROVAL>APPROVED',
      ]),
    );
  });

  it('idempotency keys replay the stored response and reject payload reuse', async () => {
    const key = 'idem-' + uniq('k');
    const cc = await t.cycle(head, { year: 2064, ruleSetId, to: 'DATA_COLLECTION' });
    const e3 = await entity(manager);
    const first = await auditor.post('/api/assessments', { cycleId: cc.id, entityId: e3 }); // no key → normal
    const body = { action: 'submit', expectedVersion: first.body.version };
    const r1 = await auditor
      .post(`/api/assessments/${first.body.id}/transition`, body)
      .set('Idempotency-Key', key);
    expect(r1.status).toBe(422); // incomplete – error responses are not stored, key is released
    const r2 = await auditor
      .post(`/api/assessments/${first.body.id}/transition`, { ...body, comment: 'other' })
      .set('Idempotency-Key', key);
    expect(r2.status).toBe(422);
    const filled = await fill(auditor, first.body, [['M', 'EFFECTIVE']]);
    const ok = { action: 'submit', expectedVersion: filled.assessment.version };
    const a1 = await auditor
      .post(`/api/assessments/${first.body.id}/transition`, ok)
      .set('Idempotency-Key', key + 'b');
    const a2 = await auditor
      .post(`/api/assessments/${first.body.id}/transition`, ok)
      .set('Idempotency-Key', key + 'b');
    expect(a1.status).toBe(200);
    expect(a2.status).toBe(200);
    expect(a2.headers['idempotent-replay']).toBe('true');
    expect(a2.body.status).toBe('SUBMITTED');
    const reuse = await auditor
      .post(`/api/assessments/${first.body.id}/transition`, { ...ok, comment: 'different' })
      .set('Idempotency-Key', key + 'b');
    expect(reuse.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

/** Drives one assessment to APPROVED through the real workflow (non-demo rules). */
async function approvedAssessment(cycleId: string) {
  const e = await entity(manager);
  const b = (await auditor.post('/api/assessments', { cycleId, entityId: e })).body;
  const f = await fill(auditor, b, [
    ['M', 'PARTIAL'],
    ['MH', 'EFFECTIVE'],
  ]);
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

describe('cycle immutability and revisions', () => {
  it('approved cycles cannot be edited in place; a revision carries forward approved work with a reason and approval trail', async () => {
    const rs = await t.ruleSet(false);
    const c = await t.cycle(head, { year: 2065, ruleSetId: rs, isProduction: true, to: 'CALIBRATION' });
    const done = await approvedAssessment(c.id).catch(async () => {
      // assessments can only be created in DATA_COLLECTION: reopen, create, then go back to calibration
      const fresh0 = (await head.get(`/api/cycles/${c.id}`)).body;
      await head.post(`/api/cycles/${c.id}/transition`, {
        action: 'reopen_collection',
        expectedVersion: fresh0.version,
      });
      const d = await approvedAssessment(c.id);
      const fresh1 = (await head.get(`/api/cycles/${c.id}`)).body;
      await head.post(`/api/cycles/${c.id}/transition`, {
        action: 'start_calibration',
        expectedVersion: fresh1.version,
      });
      return d;
    });
    expect(done.status).toBe('APPROVED');

    const fresh = (await head.get(`/api/cycles/${c.id}`)).body;
    expect(fresh.blockers).toEqual([]);
    const r = await manager.post(`/api/cycles/${c.id}/transition`, {
      action: 'request_approval',
      expectedVersion: fresh.version,
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('PENDING_APPROVAL');
    const q = r.body.approvals[0];
    const step = await t.db.one('SELECT id FROM approval_steps WHERE request_id=$1', [q.id]);
    expect(
      (
        await manager.post(`/api/approvals/${q.id}/steps/${step.id}/decision`, {
          decision: 'APPROVE',
          expectedSubjectVersion: r.body.version,
        })
      ).status,
    ).toBe(403);
    const ap = await head.post(`/api/approvals/${q.id}/steps/${step.id}/decision`, {
      decision: 'APPROVE',
      expectedSubjectVersion: r.body.version,
    });
    expect(ap.body.status).toBe('APPROVED');
    const approved = (await head.get(`/api/cycles/${c.id}`)).body;
    expect(approved.status).toBe('APPROVED');

    // nothing can change in place any more
    const e2 = await entity(manager);
    expect((await auditor.post('/api/assessments', { cycleId: c.id, entityId: e2 })).body.error.code).toBe(
      'CYCLE_NOT_OPEN',
    );
    expect(
      (await auditor.post(`/api/assessments/${done.id}/revise`, { reason: 'Cycle is approved already' })).body
        .error.code,
    ).toBe('CYCLE_NOT_OPEN');
    const it = done.items[0];
    expect(
      (
        await auditor.patch(`/api/assessments/${done.id}/items/${it.id}`, {
          expectedVersion: it.version,
          inherentRationale: 'x',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await head.post(`/api/cycles/${c.id}/transition`, {
          action: 'start_collection',
          expectedVersion: approved.version,
        })
      ).body.error.code,
    ).toBe('INVALID_TRANSITION');

    // a change needs a revision with a reason
    expect((await head.post(`/api/cycles/${c.id}/revisions`, { reason: 'x' })).status).toBe(400);
    const rev = await head.post(`/api/cycles/${c.id}/revisions`, {
      reason: 'Regulatory change requires re-rating of one process',
    });
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ year: 2065, revision: 2, status: 'DRAFT', supersedes_cycle_id: c.id });
    expect(
      (await head.post(`/api/cycles/${c.id}/revisions`, { reason: 'Second revision attempt' })).body.error
        .code,
    ).toBe('REVISION_IN_PROGRESS');
    const carried = (await head.get(`/api/assessments?cycleId=${rev.body.id}`)).body.items;
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({ status: 'APPROVED', final_composite_code: done.final_composite_code });
    // the new revision is editable through the normal flow
    const rc = (await head.get(`/api/cycles/${rev.body.id}`)).body;
    const col = await head.post(`/api/cycles/${rev.body.id}/transition`, {
      action: 'start_collection',
      expectedVersion: rc.version,
    });
    expect(col.body.status).toBe('DATA_COLLECTION');
    const rea = await auditor.post(`/api/assessments/${carried[0].id}/revise`, {
      reason: 'Re-rating after regulatory change',
    });
    expect(rea.status).toBe(201);
    const trail = await t.db.query(`SELECT action FROM audit_events WHERE entity_id=$1 ORDER BY seq`, [
      rev.body.id,
    ]);
    expect(trail.map((x) => x.action)).toContain('CYCLE_REVISION_CREATED');
  });
});
