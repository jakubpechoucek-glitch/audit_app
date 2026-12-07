import { DEFAULT_ROLES, PERMISSIONS } from '@audit/authorization';
import { SETTING_DEFAULTS } from '../common/settings.service';

export interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export const RISK_CATEGORIES = [
  'Compliance Risk',
  'Credit Risk',
  'Fiduciary & Conduct Risk',
  'Financial Crime Risk',
  'Financial Reporting Risk',
  'Interest Rate Risk',
  'IT Risk',
  'Liquidity Risk',
  'Market Risk',
  'Model Risk',
  'Operational Risk',
  'People Risk',
  'Strategic Risk',
  'Data Management Risk',
];
const catCode = (name: string) =>
  name
    .toUpperCase()
    .replace(/&/g, 'AND')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/**
 * Reference data required in EVERY environment (idempotent): permission catalogue, system roles, the 14 risk categories,
 * rating scales, workflow definitions (default – to be changed by the business later), settings and retention placeholders.
 * It deliberately contains NO scoring rule set: production scoring must be configured and approved by the business.
 */
export async function seedReference(db: Queryable) {
  for (const [code, description] of Object.entries(PERMISSIONS))
    await db.query(
      'INSERT INTO permissions (code, description) VALUES ($1,$2) ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description',
      [code, description],
    );

  for (const r of DEFAULT_ROLES) {
    const ins = await db.query(
      'INSERT INTO roles (code, name, description, is_system) VALUES ($1,$2,$3,true) ON CONFLICT (code) DO NOTHING RETURNING id',
      [r.code, r.name, r.description],
    );
    if (ins.rows.length)
      for (const p of r.permissions)
        await db.query(
          'INSERT INTO role_permissions (role_id, permission_code) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [ins.rows[0].id, p],
        );
  }

  for (const [code, name] of [
    ['INHERENT', 'Inherent risk'],
    ['CONTROL', 'Control effectiveness'],
    ['RESIDUAL', 'Residual risk'],
    ['COMPOSITE', 'Composite risk rating'],
  ])
    await db.query('INSERT INTO rating_scales (code, name) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
      code,
      name,
    ]);

  let i = 0;
  for (const name of RISK_CATEGORIES) {
    i++;
    const cat = await db.query(
      'INSERT INTO risk_categories (code) VALUES ($1) ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id',
      [catCode(name)],
    );
    await db.query(
      'INSERT INTO risk_category_versions (category_id, version_no, name, sort_order, is_active) VALUES ($1,1,$2,$3,true) ON CONFLICT DO NOTHING',
      [cat.rows[0].id, name, i * 10],
    );
  }

  await seedWorkflows(db);

  for (const [key, d] of Object.entries(SETTING_DEFAULTS))
    await db.query(
      'INSERT INTO system_settings (key, value, description) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [key, JSON.stringify(d.value), d.description],
    );

  // NEEDS_BUSINESS_CONFIRMATION: no retention periods are invented; rules are disabled until confirmed.
  for (const [cat, desc] of [
    ['AUDIT_EVENTS', 'Immutable audit log'],
    ['RISK_ASSESSMENTS', 'Approved risk assessments and history'],
    ['ANNUAL_PLANS', 'Annual audit plans and revisions'],
    ['EVIDENCE_ATTACHMENTS', 'Attachments and evidence files'],
    ['USER_SESSIONS', 'Session records'],
    ['NOTIFICATIONS', 'In-app notifications'],
  ])
    await db.query(
      'INSERT INTO data_retention_rules (data_category, description) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [cat, desc],
    );
}

type T = [
  action: string,
  from: string,
  to: string,
  perm: string | null,
  opts?: { comment?: boolean; creates?: boolean; via?: boolean; sod?: string[] },
];

const ASSESSMENT: T[] = [
  ['submit', 'DRAFT', 'SUBMITTED', 'assessment.submit'],
  ['submit', 'RETURNED', 'SUBMITTED', 'assessment.submit'],
  ['start_review', 'SUBMITTED', 'IN_REVIEW', 'assessment.review', { sod: ['assessor'] }],
  ['return', 'SUBMITTED', 'RETURNED', 'assessment.review', { comment: true, sod: ['assessor'] }],
  ['return', 'IN_REVIEW', 'RETURNED', 'assessment.review', { comment: true, sod: ['assessor'] }],
  ['calibrate', 'IN_REVIEW', 'CALIBRATED', 'assessment.calibrate', { sod: ['assessor'] }],
  ['reopen_review', 'CALIBRATED', 'IN_REVIEW', 'assessment.calibrate', { sod: ['assessor'] }],
  [
    'request_approval',
    'CALIBRATED',
    'PENDING_APPROVAL',
    'assessment.review',
    { creates: true, sod: ['assessor'] },
  ],
  ['approve', 'PENDING_APPROVAL', 'APPROVED', null, { via: true }],
  ['reject', 'PENDING_APPROVAL', 'RETURNED', null, { via: true, comment: true }],
  ['lock', 'APPROVED', 'LOCKED', 'assessment.lock'],
];
const CYCLE: T[] = [
  ['start_collection', 'DRAFT', 'DATA_COLLECTION', 'cycle.manage'],
  ['start_calibration', 'DATA_COLLECTION', 'CALIBRATION', 'cycle.manage'],
  ['reopen_collection', 'CALIBRATION', 'DATA_COLLECTION', 'cycle.manage'],
  ['request_approval', 'CALIBRATION', 'PENDING_APPROVAL', 'cycle.manage', { creates: true }],
  ['approve', 'PENDING_APPROVAL', 'APPROVED', null, { via: true }],
  ['reject', 'PENDING_APPROVAL', 'CALIBRATION', null, { via: true, comment: true }],
  ['lock', 'APPROVED', 'LOCKED', 'cycle.approve'],
];
const PLAN: T[] = [
  ['submit_review', 'DRAFT', 'REVIEW', 'plan.edit'],
  ['submit_review', 'REVISED', 'REVIEW', 'plan.edit'],
  ['return_to_draft', 'REVIEW', 'DRAFT', 'plan.review', { comment: true }],
  ['request_approval', 'REVIEW', 'PENDING_APPROVAL', 'plan.review', { creates: true }],
  ['approve', 'PENDING_APPROVAL', 'APPROVED', null, { via: true }],
  ['reject', 'PENDING_APPROVAL', 'REVIEW', null, { via: true, comment: true }],
];
const STEPS: Record<string, Array<[string, string, string, string]>> = {
  ASSESSMENT: [
    ['ASSESSMENT', '1', 'Assessment approval', 'assessment.approve'],
    ['COMPOSITE_OVERRIDE', '1', 'Composite rating override approval', 'assessment.override.approve'],
  ],
  CYCLE: [['CYCLE', '1', 'Head of Internal Audit approval', 'cycle.approve']],
  PLAN: [['PLAN_VERSION', '1', 'Head of Internal Audit approval', 'plan.approve']],
};

async function seedWorkflows(db: Queryable) {
  for (const [code, ts] of [
    ['ASSESSMENT', ASSESSMENT],
    ['CYCLE', CYCLE],
    ['PLAN', PLAN],
  ] as const) {
    const ex = await db.query('SELECT id FROM workflow_definitions WHERE code = $1 AND is_active', [code]);
    if (ex.rows.length) continue;
    const def = await db.query(
      'INSERT INTO workflow_definitions (code, version, description) VALUES ($1,1,$2) RETURNING id',
      [code, `Default ${code} workflow (design placeholder – NEEDS_BUSINESS_CONFIRMATION)`],
    );
    for (const [action, from, to, perm, o] of ts)
      await db.query(
        `INSERT INTO workflow_transitions (definition_id, action, from_state, to_state, required_permission, requires_comment, creates_approval, via_approval, sod_forbidden_actors) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [def.rows[0].id, action, from, to, perm, !!o?.comment, !!o?.creates, !!o?.via, o?.sod ?? []],
      );
    for (const [subject, no, name, perm] of STEPS[code]!)
      await db.query(
        'INSERT INTO workflow_approval_steps (definition_id, subject_type, step_no, name, required_permission) VALUES ($1,$2,$3,$4,$5)',
        [def.rows[0].id, subject, Number(no), name, perm],
      );
  }
}
