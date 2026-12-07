import { z } from 'zod';
import {
  CLASSIFICATIONS,
  ENTITY_STATUSES,
  PLAN_AUDIT_TYPES,
  PLAN_ITEM_CLASSIFICATIONS,
  QUARTERS,
  ATTACHMENT_LINK_TYPES,
  RETENTION_CATEGORIES,
} from './domain';

export const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const text = (max = 4000) => z.string().trim().max(max);
const textArr = z.array(z.string().trim().min(1).max(500)).max(100).default([]);

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PageQuery = z.infer<typeof pageQuery>;

// ----------------------------------------------------------------------------- entities
export const entityInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9][A-Z0-9._-]{1,39}$/, 'Use 2-40 chars: A-Z, 0-9, ".", "_", "-"'),
  name: text(300).min(2),
  ownerUserId: uuid.nullish(),
  ownerName: text(200).nullish(),
  segmentId: uuid.nullish(),
  departmentId: uuid.nullish(),
  relatedDepartmentIds: z.array(uuid).max(50).default([]),
  description: text().nullish(),
  background: text().nullish(),
  keyItApplications: textArr,
  keyProductsServices: textArr,
  keyRegulations: textArr,
  keyStrategiesProjects: textArr,
  otherInformation: text().nullish(),
  effectiveFrom: isoDate.nullish(),
  effectiveTo: isoDate.nullish(),
  classification: z.enum(CLASSIFICATIONS).default('INTERNAL'),
  previousAuditDate: isoDate.nullish(),
  auditFrequencyMonths: z.number().int().min(1).max(120).nullish(),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});
export type EntityInput = z.infer<typeof entityInput>;

export const entityUpdate = entityInput
  .omit({ code: true })
  .partial()
  .extend({
    expectedVersion: z.number().int().min(1),
    reason: text(1000).min(3, 'A change reason is required'),
  });
export type EntityUpdate = z.infer<typeof entityUpdate>;

export const entityListQuery = pageQuery.extend({
  q: z.string().trim().max(200).optional(),
  classification: z.enum(CLASSIFICATIONS).optional(),
  departmentId: uuid.optional(),
  segmentId: uuid.optional(),
  status: z.enum(ENTITY_STATUSES).optional(),
  includeArchived: z.coerce.boolean().default(false),
  sort: z.enum(['code', 'name', 'updated', 'previousAudit']).default('code'),
  dir: z.enum(['asc', 'desc']).default('asc'),
});
export const archiveInput = z.object({ expectedVersion: z.number().int().min(1), reason: text(1000).min(3) });

// ----------------------------------------------------------------------------- cycles
export const cycleCreate = z.object({
  year: z.number().int().min(2000).max(2100),
  name: text(200).min(2),
  scoringRuleSetId: uuid,
  isProduction: z.boolean().default(true),
});
export const cycleTransition = z.object({
  action: z.string().min(1).max(60),
  comment: text(2000).optional(),
  expectedVersion: z.number().int().min(1),
});
export const cycleRevisionInput = z.object({ reason: text(2000).min(5, 'A revision reason is required') });

// ----------------------------------------------------------------------------- assessments
export const assessmentCreate = z.object({ cycleId: uuid, entityId: uuid });
export const assessmentListQuery = pageQuery.extend({
  cycleId: uuid.optional(),
  entityId: uuid.optional(),
  status: z.string().optional(),
  mine: z.coerce.boolean().optional(),
});
export const itemUpdate = z.object({
  expectedVersion: z.number().int().min(1),
  applicable: z.boolean().optional(),
  inherentCode: z.string().max(20).nullish(),
  inherentRationale: text().nullish(),
  controlCode: z.string().max(20).nullish(),
  controlRationale: text().nullish(),
  residualRationale: text().nullish(),
  sourceReferences: z.array(text(500)).max(30).optional(),
});
export const controlsReplace = z.object({
  controls: z
    .array(
      z.object({ reference: text(60).nullish(), description: text(2000).min(1), owner: text(200).nullish() }),
    )
    .max(50),
});
export const assessmentTransition = z.object({
  action: z.string().min(1).max(60),
  comment: text(4000).optional(),
  expectedVersion: z.number().int().min(1),
});
export const commentInput = z.object({
  itemId: uuid.nullish(),
  kind: z.enum(['REVIEW', 'GENERAL']).default('REVIEW'),
  body: text(4000).min(1),
});
export const reviseInput = z.object({ reason: text(2000).min(5, 'A revision reason is required') });
export const overrideInput = z.object({
  newRating: z.string().min(1).max(20),
  reason: text(4000).min(10, 'Override justification must be at least 10 characters'),
  expectedVersion: z.number().int().min(1),
});

// ----------------------------------------------------------------------------- approvals
export const approvalDecision = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: text(4000).optional(),
  expectedSubjectVersion: z.number().int().min(1),
});

// ----------------------------------------------------------------------------- calibration
export const calibrationSessionCreate = z.object({
  cycleId: uuid,
  name: text(200).min(2),
  scheduledAt: z.string().datetime().optional(),
});
export const calibrationChangeCreate = z.object({
  assessmentId: uuid,
  itemId: uuid,
  field: z.enum(['inherent', 'control', 'applicable']),
  proposedValue: z.string().min(1).max(20),
  rationale: text(2000).min(5),
});
export const calibrationDecision = z.object({
  decision: z.enum(['ACCEPT', 'REJECT']),
  comment: text(2000).optional(),
});

// ----------------------------------------------------------------------------- plans
export const planGenerate = z.object({
  cycleId: uuid,
  name: text(200).min(2),
  capacityDaysByQuarter: z.record(z.enum(QUARTERS), z.number().min(0)).optional(),
});
export const planItemUpdate = z.object({
  expectedVersion: z.number().int().min(1),
  decision: z.enum(['PENDING', 'INCLUDED', 'EXCLUDED']).optional(),
  exclusionJustification: text(2000).nullish(),
  auditType: z.enum(PLAN_AUDIT_TYPES).nullish(),
  classification: z.enum(PLAN_ITEM_CLASSIFICATIONS).nullish(),
  priority: z.number().int().min(1).max(5).nullish(),
  plannedQuarter: z.enum(QUARTERS).nullish(),
  estStart: isoDate.nullish(),
  estEnd: isoDate.nullish(),
  estEffortDays: z.number().min(0).max(5000).nullish(),
  requiredSkills: z.array(text(100)).max(20).optional(),
  assignedManagerId: uuid.nullish(),
  assignedTeam: text(200).nullish(),
  rationale: text(2000).nullish(),
  dependencies: text(2000).nullish(),
});
export const planTransition = z.object({
  action: z.string().min(1).max(60),
  comment: text(2000).optional(),
  expectedVersion: z.number().int().min(1),
});
export const planCapacityUpdate = z.object({
  expectedVersion: z.number().int().min(1),
  capacityDaysByQuarter: z.record(z.enum(QUARTERS), z.number().min(0)),
});

// ----------------------------------------------------------------------------- attachments
export const attachmentMeta = z.object({
  linkedType: z.enum(ATTACHMENT_LINK_TYPES),
  linkedId: uuid,
  classification: z.enum(CLASSIFICATIONS).default('INTERNAL'),
  retentionCategory: z.enum(RETENTION_CATEGORIES).default('EVIDENCE'),
  note: text(500).optional(),
});

// ----------------------------------------------------------------------------- audit log
export const auditEventQuery = pageQuery.extend({
  action: z.string().optional(),
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  actorUserId: uuid.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  correlationId: z.string().max(100).optional(),
});

// ----------------------------------------------------------------------------- config
export const categoryUpsert = z.object({
  code: z
    .string()
    .regex(/^[A-Z0-9_]{2,40}$/)
    .optional(),
  name: text(200).min(2),
  description: text(1000).nullish(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000),
});
export const ruleSetUpsert = z.object({
  name: text(200).min(2),
  description: text(2000).nullish(),
  effectiveFrom: isoDate.nullish(),
  calculationRuleVersion: text(50).default('1'),
  compositeStrategy: z.enum(['WEIGHTED_AVERAGE', 'WORST_CASE']).default('WEIGHTED_AVERAGE'),
  values: z
    .array(
      z.object({
        scaleCode: z.enum(['INHERENT', 'CONTROL', 'RESIDUAL', 'COMPOSITE']),
        code: z.string().max(20),
        label: z.string().max(60),
        ordinal: z.number().int(),
        weight: z
          .string()
          .regex(/^\d+(\.\d+)?$/)
          .default('0'),
        isNotApplicable: z.boolean().default(false),
      }),
    )
    .min(1),
  matrix: z
    .array(
      z.object({
        inherentCode: z.string(),
        controlCode: z.string(),
        residualCode: z.string(),
        provenance: z.string().max(40).default('CONFIGURED'),
      }),
    )
    .min(1),
  thresholds: z
    .array(z.object({ ratingCode: z.string(), minScore: z.string().regex(/^\d+(\.\d+)?$/) }))
    .min(1),
});
export const settingsUpdate = z.object({ value: z.unknown() });

// ----------------------------------------------------------------------------- admin
export const userCreate = z.object({
  email: z.string().email().max(254),
  displayName: text(200).min(2),
  departmentId: uuid.nullish(),
  timezone: z.string().max(60).default('Asia/Manila'),
});
export const userUpdate = z.object({
  displayName: text(200).min(2).optional(),
  departmentId: uuid.nullish(),
  timezone: z.string().max(60).optional(),
  isActive: z.boolean().optional(),
});
export const rolesAssign = z.object({ roleCodes: z.array(z.string().max(60)).max(20) });
export const rolePermissionsSet = z.object({ permissions: z.array(z.string().max(80)).max(100) });
export const grantCreate = z.object({
  userId: uuid,
  resourceType: z.enum(['ENTITY']),
  resourceId: uuid,
  accessLevel: z.enum(['VIEW', 'EDIT']).default('VIEW'),
  reason: text(1000).min(5),
  expiresAt: z.string().datetime().optional(),
});
export const devLogin = z.object({ email: z.string().email() });
