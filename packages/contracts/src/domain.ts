/** Shared enumerations & labels (single source for API validation and UI rendering). */
export const ASSESSMENT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'IN_REVIEW',
  'RETURNED',
  'CALIBRATED',
  'PENDING_APPROVAL',
  'APPROVED',
  'LOCKED',
  'SUPERSEDED',
] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];
export const CYCLE_STATUSES = [
  'DRAFT',
  'DATA_COLLECTION',
  'CALIBRATION',
  'PENDING_APPROVAL',
  'APPROVED',
  'LOCKED',
  'SUPERSEDED',
] as const;
export type CycleStatus = (typeof CYCLE_STATUSES)[number];
export const PLAN_STATUSES = [
  'DRAFT',
  'REVIEW',
  'PENDING_APPROVAL',
  'APPROVED',
  'REVISED',
  'SUPERSEDED',
] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  IN_REVIEW: 'In Review',
  RETURNED: 'Returned',
  CALIBRATED: 'Calibrated',
  PENDING_APPROVAL: 'Pending Approval',
  APPROVED: 'Approved',
  LOCKED: 'Locked',
  SUPERSEDED: 'Superseded',
  DATA_COLLECTION: 'Data Collection',
  CALIBRATION: 'Calibration',
  REVIEW: 'Review',
  REVISED: 'Revised',
};

export const CLASSIFICATIONS = ['INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'] as const;
export const ENTITY_STATUSES = ['ACTIVE', 'INACTIVE', 'ARCHIVED'] as const;
export const PLAN_ITEM_CLASSIFICATIONS = [
  'MANDATORY',
  'RISK_DRIVEN',
  'CYCLICAL',
  'TARGETED',
  'PROJECT',
  'ONGOING_MONITORING',
] as const;
export const PLAN_AUDIT_TYPES = [
  'FULL_SCOPE',
  'THEMATIC',
  'FOLLOW_UP',
  'ADVISORY',
  'CONTINUOUS_MONITORING',
] as const;
export const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;
export const RATING_SCALES = ['INHERENT', 'CONTROL', 'RESIDUAL', 'COMPOSITE'] as const;
export const NA_CODE = 'NA';

export const SUBJECT_TYPES = ['ASSESSMENT', 'PLAN_VERSION', 'CYCLE', 'COMPOSITE_OVERRIDE'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export const ATTACHMENT_LINK_TYPES = ['ENTITY', 'ASSESSMENT', 'ASSESSMENT_ITEM'] as const;
export const RETENTION_CATEGORIES = ['EVIDENCE', 'WORKING_PAPER', 'REFERENCE', 'OTHER'] as const;
