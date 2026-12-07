import type { NestExpressApplication } from '@nestjs/platform-express';
import { DEFAULT_ROLES } from '@audit/authorization';
import { insertRuleSet } from '../config/rule-set.repo';
import { demoRuleSet } from '../domain/demo-rules';
import { DbService, asQueryable } from './db.service';

/**
 * DEMO DATA – entirely fictional and sanitized. No real organisation, person, process or regulation is represented.
 * Everything is created through the public API as the demo users, so the audit log, workflow history and
 * approvals look exactly as they would in real use. Development/test only.
 */
export const DEMO_CYCLE_NAME = 'DEMO Cycle 2026 (fictional)';

class Api {
  private cookie = '';
  private csrf = '';
  constructor(private readonly base: string) {}
  static async login(base: string, email: string) {
    const c = new Api(base);
    const r = await fetch(`${base}/api/auth/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (!r.ok) throw new Error(`login failed for ${email}: ${r.status}`);
    c.cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; ');
    c.csrf = ((await r.json()) as any).csrfToken;
    return c;
  }
  private async req(method: string, path: string, body?: unknown, form?: FormData) {
    const r = await fetch(`${this.base}/api${path}`, {
      method,
      headers: {
        cookie: this.cookie,
        'x-csrf-token': this.csrf,
        ...(form ? {} : { 'content-type': 'application/json' }),
      },
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j)}`);
    return j as any;
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b?: unknown) => this.req('POST', p, b ?? {});
  patch = (p: string, b: unknown) => this.req('PATCH', p, b);
  put = (p: string, b: unknown) => this.req('PUT', p, b);
  upload = (p: string, f: FormData) => this.req('POST', p, undefined, f);
}

const FICTIONAL_BUS = [
  { code: 'DEMO-BU-ALPHA', name: 'Fictional BU Alpha (demo)' },
  { code: 'DEMO-BU-BETA', name: 'Fictional BU Beta (demo)' },
  { code: 'DEMO-BU-GAMMA', name: 'Fictional BU Gamma (demo)' },
];
const ENTITIES = [
  { code: 'DEMO-E-001', name: 'Fictional Payments Processing', bu: 0, cls: 'INTERNAL', prev: '2021-03-01' },
  { code: 'DEMO-E-002', name: 'Fictional Supplier Onboarding', bu: 0, cls: 'INTERNAL', prev: '2025-06-15' },
  { code: 'DEMO-E-003', name: 'Fictional Customer Data Platform', bu: 1, cls: 'CONFIDENTIAL', prev: null },
  { code: 'DEMO-E-004', name: 'Fictional Treasury Operations', bu: 1, cls: 'INTERNAL', prev: '2023-09-30' },
  { code: 'DEMO-E-005', name: 'Fictional Facilities Management', bu: 2, cls: 'INTERNAL', prev: '2022-11-20' },
];
const DEMO_PASSWORDLESS_USERS = DEFAULT_ROLES.map((r) => ({
  role: r.code,
  email: `demo.${r.code.toLowerCase().replace(/_/g, '-')}@example.invalid`,
  name: `Demo ${r.name}`,
}));

export async function seedDemo(app: NestExpressApplication, log: (m: string) => void = console.log) {
  const db = app.get(DbService);
  if (await db.maybeOne('SELECT 1 FROM audit_cycles WHERE name=$1', [DEMO_CYCLE_NAME])) {
    log('Demo data already present – nothing to do.');
    return false;
  }

  if (await db.maybeOne(`SELECT 1 FROM auditable_entities WHERE code = $1`, [ENTITIES[0]!.code]))
    throw new Error(
      'Partial demo data found from an earlier failed run. Reset the development database and run the seed again.',
    );

  // --- departments (3 fictional business units) and one demo user per role
  const dept: string[] = [];
  for (const b of FICTIONAL_BUS)
    dept.push(
      (
        await db.one(
          `INSERT INTO departments (code, name, kind) VALUES ($1,$2,'BUSINESS_UNIT') ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
          [b.code, b.name],
        )
      ).id,
    );
  const extra = [{ role: 'AUDITOR', email: 'demo.auditor-2@example.invalid', name: 'Demo Auditor 2' }];
  for (const u of [...DEMO_PASSWORDLESS_USERS, ...extra]) {
    const row = await db.one(
      `INSERT INTO users (email, display_name, is_dev_user, department_id) VALUES ($1,$2,true,$3) ON CONFLICT ((lower(email))) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING id`,
      [u.email, u.name, ['AUDIT_CLIENT', 'ISSUE_OWNER', 'ACTION_OWNER'].includes(u.role) ? dept[0] : null],
    );
    await db.query(
      'INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code=$2 ON CONFLICT DO NOTHING',
      [row.id, u.role],
    );
  }
  const rule = await insertRuleSet(
    asQueryable(db),
    { ...demoRuleSet(), name: 'DEMO scoring rules v1 (NOT APPROVED FOR PRODUCTION)', isDemo: true },
    { status: 'ACTIVE', createdBy: null },
  );

  // --- serve the app on an ephemeral local port and act as the demo users through the API
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  const email = (r: string) => `demo.${r.toLowerCase().replace(/_/g, '-')}@example.invalid`;
  const head = await Api.login(base, email('HEAD_OF_IA'));
  const manager = await Api.login(base, email('AUDIT_MANAGER'));
  const auditor = await Api.login(base, email('AUDITOR'));
  const auditor2 = await Api.login(base, 'demo.auditor-2@example.invalid');

  const entityIds: string[] = [];
  for (const e of ENTITIES) {
    const r = await manager.post('/entities', {
      code: e.code,
      name: e.name,
      classification: e.cls,
      departmentId: dept[e.bu],
      segmentId: dept[e.bu],
      description: 'Fictional demo process used for illustration only.',
      keyItApplications: ['Fictional Core System'],
      previousAuditDate: e.prev ?? undefined,
      auditFrequencyMonths: 36,
    });
    entityIds.push(r.id);
  }
  // the confidential demo entity is visible to the demo auditors only through an explicit, time-boxed grant
  const head0 = await db.one(`SELECT id FROM users WHERE lower(email)=lower($1)`, [email('HEAD_OF_IA')]);
  for (const e of [email('AUDITOR'), 'demo.auditor-2@example.invalid']) {
    const u = await db.one(`SELECT id FROM users WHERE lower(email)=lower($1)`, [e]);
    await db.query(
      `INSERT INTO resource_access_grants (user_id, resource_type, resource_id, access_level, reason, granted_by, expires_at) VALUES ($1,'ENTITY',$2,'EDIT','Demo: assessor for a fictional confidential entity',$3, now() + interval '365 days')`,
      [u.id, entityIds[2], head0.id],
    );
  }
  log(`Created ${entityIds.length} fictional entities in ${dept.length} business units`);

  let cycle = await head.post('/cycles', {
    year: 2026,
    name: DEMO_CYCLE_NAME,
    scoringRuleSetId: rule,
    isProduction: false,
  });
  cycle = await head.post(`/cycles/${cycle.id}/transition`, {
    action: 'start_collection',
    expectedVersion: cycle.version,
  });

  const fill = async (c: Api, a: any, ratings: Array<[string, string]>, upTo = 99) => {
    let last: any = { assessment: a };
    for (const [i, it] of (a.items as any[]).entries()) {
      if (i >= upTo) break;
      const [inh, ctl] = ratings[i % ratings.length]!;
      last = await c.patch(`/assessments/${a.id}/items/${it.id}`, {
        expectedVersion: it.version,
        applicable: true,
        inherentCode: inh,
        inherentRationale: `Fictional rationale for ${it.category_name}: illustrative exposure only.`,
        controlCode: ctl,
        controlRationale: `Fictional control description for ${it.category_name}.`,
      });
    }
    return last;
  };
  const tr = (c: Api, id: string, action: string, version: number, comment?: string) =>
    c.post(`/assessments/${id}/transition`, { action, expectedVersion: version, comment });
  const approve = async (aid: string) => {
    const inbox = await head.get('/approvals/inbox');
    const req = inbox.find((x: any) => x.subject_id === aid);
    return head.post(`/approvals/${req.request_id}/steps/${req.step_id}/decision`, {
      decision: 'APPROVE',
      comment: 'Approved (demo data)',
      expectedSubjectVersion: req.subject_version,
    });
  };
  const toCalibrated = async (idx: number, ratings: Array<[string, string]>, assessor = auditor) => {
    const a = await assessor.post('/assessments', { cycleId: cycle.id, entityId: entityIds[idx] });
    const f = await fill(assessor, a, ratings);
    let s = await tr(assessor, a.id, 'submit', f.assessment.version);
    s = await tr(manager, a.id, 'start_review', s.version);
    return { id: a.id as string, s };
  };

  // 1 – approved, with an approved composite-rating override
  const a1 = await toCalibrated(0, [
    ['H', 'PARTIAL'],
    ['MH', 'INEFFECTIVE'],
    ['M', 'PARTIAL'],
  ]);
  let s1 = await tr(manager, a1.id, 'calibrate', a1.s.version);
  s1 = await tr(manager, a1.id, 'request_approval', s1.version);
  await approve(a1.id);
  const cur = await head.get(`/assessments/${a1.id}`);
  const newRating = cur.calculated_composite_code === 'HIGH' ? 'MOD_HIGH' : 'HIGH';
  await manager.post(`/assessments/${a1.id}/overrides`, {
    newRating,
    reason: 'Demo: management judgement on a fictional emerging exposure not captured by the matrix.',
    expectedVersion: cur.version,
  });
  const ovInbox = (await head.get('/approvals/inbox')).find(
    (x: any) => x.subject_type === 'COMPOSITE_OVERRIDE',
  );
  await head.post(`/approvals/${ovInbox.request_id}/steps/${ovInbox.step_id}/decision`, {
    decision: 'APPROVE',
    comment: 'Justified (demo data)',
    expectedSubjectVersion: ovInbox.subject_version,
  });
  // evidence attached to the first entity
  const form = new FormData();
  form.set(
    'file',
    new Blob(['Fictional evidence note – demo data only.\n'], { type: 'text/plain' }),
    'demo-evidence.txt',
  );
  form.set('linkedType', 'ENTITY');
  form.set('linkedId', entityIds[0]!);
  form.set('classification', 'INTERNAL');
  await auditor.upload('/attachments', form);

  // 2 – approved (low risk profile)
  const a2 = await toCalibrated(
    1,
    [
      ['L', 'EFFECTIVE'],
      ['M', 'EFFECTIVE'],
    ],
    auditor2,
  );
  const s2 = await tr(manager, a2.id, 'calibrate', a2.s.version);
  await tr(manager, a2.id, 'request_approval', s2.version);
  await approve(a2.id);

  // 3 – returned to the assessor with comments
  const a3 = await toCalibrated(2, [
    ['MH', 'PARTIAL'],
    ['H', 'EFFECTIVE'],
  ]);
  await tr(
    manager,
    a3.id,
    'return',
    a3.s.version,
    'Demo: please substantiate the data-protection control descriptions.',
  );

  // 4 – in review
  await toCalibrated(
    3,
    [
      ['M', 'EFFECTIVE'],
      ['L', 'PARTIAL'],
    ],
    auditor2,
  );

  // 5 – draft, partially completed
  const a5 = await auditor.post('/assessments', { cycleId: cycle.id, entityId: entityIds[4] });
  await fill(auditor, a5, [['L', 'EFFECTIVE']], 6);

  cycle = await head.post(`/cycles/${cycle.id}/transition`, {
    action: 'start_calibration',
    expectedVersion: (await head.get(`/cycles/${cycle.id}`)).version,
  });

  // calibration session with one pending proposal on the in-review assessment
  const inRev = (await manager.get(`/assessments?cycleId=${cycle.id}&status=IN_REVIEW`)).items[0];
  if (inRev) {
    const d = await manager.get(`/assessments/${inRev.id}`);
    const session = await manager.post('/calibration/sessions', {
      cycleId: cycle.id,
      name: 'Demo calibration session',
    });
    await manager.post(`/calibration/sessions/${session.id}/changes`, {
      assessmentId: inRev.id,
      itemId: d.items[0].id,
      field: 'inherent',
      proposedValue: 'MH',
      rationale: 'Demo: peer comparison suggests a higher inherent exposure.',
    });
  }

  // draft annual plan from the two approved assessments
  const plan = await manager.post('/plans', {
    cycleId: cycle.id,
    name: 'DEMO Annual Audit Plan 2026',
    capacityDaysByQuarter: { Q1: 60, Q2: 60, Q3: 60, Q4: 60 },
  });
  const first = plan.items[0];
  await manager.patch(`/plans/items/${first.id}`, {
    expectedVersion: first.version,
    decision: 'INCLUDED',
    plannedQuarter: 'Q1',
    priority: 1,
    estEffortDays: 40,
    auditType: 'FULL_SCOPE',
    classification: 'RISK_DRIVEN',
    rationale: 'Demo: highest final rating in the cycle.',
  });
  log(
    'Demo data created: 1 cycle, 5 assessments (approved+override, approved, returned, in review, draft), 1 draft plan, 1 calibration proposal',
  );
  return true;
}
