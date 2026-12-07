/**
 * Permission catalogue, default role matrix and pure resource-level authorization rules.
 * Role→permission assignments are DEFAULTS that are seeded into the database; the database is the
 * runtime source of truth and administrators can change it. All role names/assignments are
 * NEEDS_BUSINESS_CONFIRMATION (see docs/business-confirmations.md).
 */
export const PERMISSIONS = {
  'dashboard.view': 'View role-aware dashboards',
  'cycle.view': 'View audit cycles',
  'cycle.manage': 'Create audit cycles and drive their lifecycle',
  'cycle.approve': 'Approve audit cycles and cycle revisions',
  'universe.view.all': 'View auditable entities (subject to confidentiality rules)',
  'universe.view.own': 'View only auditable entities owned by / granted to the user or their department',
  'universe.view.confidential': 'View CONFIDENTIAL entities without an explicit grant',
  'universe.view.restricted': 'View RESTRICTED entities without an explicit grant',
  'universe.manage': 'Create, edit and archive auditable entities',
  'universe.import': 'Bulk import auditable entities',
  'universe.export': 'Export auditable entities',
  'assessment.view': 'View risk assessments',
  'assessment.view.wip': 'View assessments that are not yet approved (drafts, in review)',
  'assessment.create': 'Create risk assessments',
  'assessment.edit': 'Edit draft / returned assessments',
  'assessment.submit': 'Submit assessments for review',
  'assessment.review': 'Review, return and comment on assessments',
  'assessment.calibrate': 'Run calibration sessions and propose / decide calibration changes',
  'assessment.approve': 'Approve assessments',
  'assessment.lock': 'Lock approved assessments',
  'assessment.override.request': 'Request a manual override of a calculated composite rating',
  'assessment.override.approve': 'Approve composite rating overrides',
  'plan.view': 'View approved annual audit plans',
  'plan.view.draft': 'View draft / in-review annual audit plans',
  'plan.create': 'Generate and revise annual audit plans',
  'plan.edit': 'Edit annual audit plan items',
  'plan.review': 'Move annual audit plans through review',
  'plan.approve': 'Approve annual audit plans',
  'plan.export': 'Export annual audit plans',
  'config.view': 'View risk configuration (categories, scales, scoring rules)',
  'config.manage': 'Manage risk categories, scales, scoring rules and workflow settings',
  'attachment.view': 'View / download attachments of accessible records',
  'attachment.upload': 'Upload attachments and evidence',
  'auditlog.view': 'View the immutable audit log',
  'auditlog.export': 'Export the immutable audit log',
  'admin.users': 'Administer users and role assignments',
  'admin.roles': 'Administer roles and role permissions',
  'admin.access_review': 'Run access reviews and manage access grants',
  'admin.modules.view': 'View feature modules and integrations status',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const CLASSIFICATIONS = ['INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export interface RoleDefinition {
  code: string;
  name: string;
  description: string;
  permissions: Permission[];
}

const auditorBase: Permission[] = [
  'dashboard.view',
  'cycle.view',
  'universe.view.all',
  'assessment.view',
  'assessment.view.wip',
  'assessment.create',
  'assessment.edit',
  'assessment.submit',
  'plan.view',
  'plan.view.draft',
  'config.view',
  'attachment.view',
  'attachment.upload',
];

export const DEFAULT_ROLES: RoleDefinition[] = [
  {
    code: 'SYSTEM_ADMIN',
    name: 'System Administrator',
    description:
      'Technical administration. Deliberately has NO access to audit content (segregation of duties).',
    permissions: [
      'admin.users',
      'admin.roles',
      'admin.access_review',
      'admin.modules.view',
      'config.view',
      'auditlog.view',
    ],
  },
  {
    code: 'HEAD_OF_IA',
    name: 'Head of Internal Audit',
    description: 'Final approver of cycles, assessments, overrides and annual plans.',
    permissions: [
      ...auditorBase,
      'cycle.manage',
      'cycle.approve',
      'universe.view.confidential',
      'universe.view.restricted',
      'universe.manage',
      'universe.import',
      'universe.export',
      'assessment.review',
      'assessment.calibrate',
      'assessment.approve',
      'assessment.lock',
      'assessment.override.request',
      'assessment.override.approve',
      'plan.create',
      'plan.edit',
      'plan.review',
      'plan.approve',
      'plan.export',
      'config.manage',
      'auditlog.view',
      'auditlog.export',
      'admin.access_review',
    ],
  },
  {
    code: 'AUDIT_MANAGER',
    name: 'Audit Manager',
    description: 'Reviews and calibrates assessments, builds the annual plan.',
    permissions: [
      ...auditorBase,
      'cycle.manage',
      'universe.view.confidential',
      'universe.manage',
      'universe.import',
      'universe.export',
      'assessment.review',
      'assessment.calibrate',
      'assessment.approve',
      'assessment.override.request',
      'plan.create',
      'plan.edit',
      'plan.review',
      'plan.export',
    ],
  },
  {
    code: 'AUDIT_TEAM_LEAD',
    name: 'Audit Team Lead',
    description: 'Leads assessors, performs first-line review.',
    permissions: [...auditorBase, 'universe.manage', 'assessment.review', 'plan.edit'],
  },
  // NEEDS_BUSINESS_CONFIRMATION: the specification has auditors create/import auditable entities; every change is versioned and audited.
  {
    code: 'AUDITOR',
    name: 'Auditor',
    description: 'Prepares risk assessments and maintains auditable entities.',
    permissions: [...auditorBase, 'universe.manage', 'universe.import'],
  },
  {
    code: 'AUDIT_CLIENT',
    name: 'Audit Client / Business Owner',
    description: 'Sees only entities they own or are granted.',
    permissions: ['universe.view.own'],
  },
  {
    code: 'ISSUE_OWNER',
    name: 'Issue Owner',
    description: 'Reserved for the Issue Monitoring module (not enabled in Phase 1).',
    permissions: ['universe.view.own'],
  },
  {
    code: 'ACTION_OWNER',
    name: 'Action Owner',
    description: 'Reserved for the Management Action Plans module (not enabled in Phase 1).',
    permissions: ['universe.view.own'],
  },
  {
    code: 'READ_ONLY_REVIEWER',
    name: 'Read-only Reviewer',
    description: 'Read access to approved results.',
    permissions: [
      'dashboard.view',
      'cycle.view',
      'universe.view.all',
      'assessment.view',
      'plan.view',
      'attachment.view',
    ],
  },
  {
    code: 'AUDIT_COMMITTEE_VIEWER',
    name: 'Audit Committee Viewer',
    description: 'Sees approved plans and dashboards only.',
    permissions: ['dashboard.view', 'cycle.view', 'universe.view.all', 'assessment.view', 'plan.view'],
  },
];

// ---------------------------------------------------------------------------------------------
// Pure authorization helpers
// ---------------------------------------------------------------------------------------------
export interface Principal {
  id: string;
  departmentId: string | null;
  permissions: ReadonlySet<string> | readonly string[];
}

export function hasPermission(p: Pick<Principal, 'permissions'>, perm: Permission): boolean {
  const set = p.permissions as ReadonlySet<string> | readonly string[];
  return Array.isArray(set) ? set.includes(perm) : (set as ReadonlySet<string>).has(perm);
}

export function hasAll(p: Pick<Principal, 'permissions'>, perms: Permission[]): boolean {
  return perms.every((x) => hasPermission(p, x));
}

export interface EntityAccessFacts {
  entityId: string;
  classification: Classification;
  ownerUserId: string | null;
  departmentIds: string[]; // department + segment + related departments
  hasGrant: boolean; // explicit, unexpired, unrevoked resource grant or engagement membership
}

export type EntityAccessDecision = { allowed: true; via: string } | { allowed: false; reason: string };

/**
 * Resource-level rule for auditable entities (and, transitively, their assessments / attachments).
 *  - `universe.view.all`: INTERNAL is visible; CONFIDENTIAL/RESTRICTED need the matching classification
 *    permission OR owner / department match OR an explicit grant.
 *  - `universe.view.own`: only owner / department match / explicit grant, whatever the classification.
 *  - otherwise: denied.
 */
export function decideEntityAccess(p: Principal, f: EntityAccessFacts): EntityAccessDecision {
  const viaOwner = f.ownerUserId !== null && f.ownerUserId === p.id;
  const viaDept = p.departmentId !== null && f.departmentIds.includes(p.departmentId);
  if (hasPermission(p, 'universe.view.all')) {
    if (f.classification === 'INTERNAL') return { allowed: true, via: 'classification:INTERNAL' };
    if (f.classification === 'CONFIDENTIAL' && hasPermission(p, 'universe.view.confidential'))
      return { allowed: true, via: 'permission:universe.view.confidential' };
    if (f.classification === 'RESTRICTED' && hasPermission(p, 'universe.view.restricted'))
      return { allowed: true, via: 'permission:universe.view.restricted' };
  } else if (!hasPermission(p, 'universe.view.own')) {
    return { allowed: false, reason: 'missing universe.view permission' };
  }
  if (viaOwner) return { allowed: true, via: 'owner' };
  if (viaDept) return { allowed: true, via: 'department' };
  if (f.hasGrant) return { allowed: true, via: 'grant' };
  return { allowed: false, reason: 'no classification, ownership, department or grant match' };
}

/** Structured visibility description used by the API to build the equivalent SQL predicate. */
export interface EntityVisibilityRule {
  mode: 'none' | 'all' | 'own';
  classifications: Classification[]; // classifications visible without ownership/dept/grant
  principalId: string;
  departmentId: string | null;
}

export function entityVisibilityRule(p: Principal): EntityVisibilityRule {
  const base = { principalId: p.id, departmentId: p.departmentId };
  if (hasPermission(p, 'universe.view.all')) {
    const cls: Classification[] = ['INTERNAL'];
    if (hasPermission(p, 'universe.view.confidential')) cls.push('CONFIDENTIAL');
    if (hasPermission(p, 'universe.view.restricted')) cls.push('RESTRICTED');
    return { mode: 'all', classifications: cls, ...base };
  }
  if (hasPermission(p, 'universe.view.own')) return { mode: 'own', classifications: [], ...base };
  return { mode: 'none', classifications: [], ...base };
}

/** Segregation of duties: the approver must not be any of the listed prior actors. */
export function violatesSegregation(actorId: string, priorActors: Array<string | null | undefined>): boolean {
  return priorActors.some((a) => a != null && a === actorId);
}
