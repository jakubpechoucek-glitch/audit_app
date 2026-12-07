-- 003: audit universe, cycles, assessments, calibration, annual plan
CREATE TABLE auditable_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  current_version_no int NOT NULL DEFAULT 1,
  is_archived boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  archived_by uuid REFERENCES users(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX auditable_entities_code_uq ON auditable_entities (upper(code));

CREATE TABLE auditable_entity_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES auditable_entities(id),
  version_no int NOT NULL,
  name text NOT NULL,
  owner_user_id uuid REFERENCES users(id),
  owner_name text,
  segment_id uuid REFERENCES departments(id),
  department_id uuid REFERENCES departments(id),
  related_department_ids uuid[] NOT NULL DEFAULT '{}',
  description text,
  background text,
  key_it_applications text[] NOT NULL DEFAULT '{}',
  key_products_services text[] NOT NULL DEFAULT '{}',
  key_regulations text[] NOT NULL DEFAULT '{}',
  key_strategies_projects text[] NOT NULL DEFAULT '{}',
  other_information text,
  effective_from date,
  effective_to date,
  classification text NOT NULL DEFAULT 'INTERNAL' CHECK (classification IN ('INTERNAL','CONFIDENTIAL','RESTRICTED')),
  previous_audit_date date,
  audit_frequency_months int CHECK (audit_frequency_months IS NULL OR audit_frequency_months > 0),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  change_reason text,
  changed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity_id, version_no),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);
CREATE INDEX entity_versions_dept_idx ON auditable_entity_versions (department_id);
CREATE INDEX entity_versions_owner_idx ON auditable_entity_versions (owner_user_id);
CREATE INDEX entity_versions_name_idx ON auditable_entity_versions (lower(name));

CREATE TABLE audit_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year int NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  name text NOT NULL,
  revision int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','DATA_COLLECTION','CALIBRATION','PENDING_APPROVAL','APPROVED','LOCKED','SUPERSEDED')),
  scoring_rule_set_id uuid NOT NULL REFERENCES scoring_rule_sets(id),
  is_production boolean NOT NULL DEFAULT true,
  supersedes_cycle_id uuid REFERENCES audit_cycles(id),
  revision_reason text,
  version int NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  locked_at timestamptz,
  UNIQUE (year, revision)
);

CREATE TABLE risk_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES audit_cycles(id),
  entity_id uuid NOT NULL REFERENCES auditable_entities(id),
  entity_version_no int NOT NULL,
  revision int NOT NULL DEFAULT 1,
  supersedes_id uuid REFERENCES risk_assessments(id),
  carried_from_id uuid REFERENCES risk_assessments(id),
  revision_reason text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','IN_REVIEW','RETURNED','CALIBRATED','PENDING_APPROVAL','APPROVED','LOCKED','SUPERSEDED')),
  scoring_rule_set_id uuid NOT NULL REFERENCES scoring_rule_sets(id),
  assessor_id uuid NOT NULL REFERENCES users(id),
  reviewer_id uuid REFERENCES users(id),
  calibrated_by uuid REFERENCES users(id),
  submitted_by uuid REFERENCES users(id),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  calibrated_at timestamptz,
  approved_at timestamptz,
  locked_at timestamptz,
  count_high int NOT NULL DEFAULT 0,
  count_moderate_high int NOT NULL DEFAULT 0,
  count_moderate int NOT NULL DEFAULT 0,
  count_low int NOT NULL DEFAULT 0,
  applicable_count int NOT NULL DEFAULT 0,
  composite_score numeric(12,4),
  calculated_composite_code text,
  final_composite_code text,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cycle_id, entity_id, revision)
);
CREATE INDEX assessments_cycle_status_idx ON risk_assessments (cycle_id, status);
CREATE INDEX assessments_entity_idx ON risk_assessments (entity_id);
CREATE INDEX assessments_assessor_idx ON risk_assessments (assessor_id);

CREATE TABLE risk_assessment_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id) ON DELETE CASCADE,
  category_version_id uuid NOT NULL REFERENCES risk_category_versions(id),
  applicable boolean NOT NULL DEFAULT true,
  inherent_code text,
  inherent_rationale text,
  control_code text,
  control_rationale text,
  calculated_residual_code text,
  residual_rationale text,
  source_references text[] NOT NULL DEFAULT '{}',
  version int NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, category_version_id)
);

CREATE TABLE identified_controls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES risk_assessment_items(id) ON DELETE CASCADE,
  reference text,
  description text NOT NULL,
  owner text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX controls_item_idx ON identified_controls (item_id);

CREATE TABLE assessment_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id) ON DELETE CASCADE,
  item_id uuid REFERENCES risk_assessment_items(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('REVIEW','RETURN','GENERAL','SYSTEM')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_assessment_idx ON assessment_comments (assessment_id, created_at);

-- Composite overrides never overwrite the calculated rating; they are separate, approvable records.
CREATE TABLE composite_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id),
  old_rating text,
  new_rating text NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) >= 10),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','SUPERSEDED')),
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_comment text
);
CREATE INDEX overrides_assessment_idx ON composite_overrides (assessment_id, requested_at);

CREATE TABLE calibration_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES audit_cycles(id),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  scheduled_at timestamptz,
  facilitator_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE TABLE calibration_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES calibration_sessions(id),
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id),
  item_id uuid NOT NULL REFERENCES risk_assessment_items(id),
  field text NOT NULL CHECK (field IN ('inherent','control','applicable')),
  old_value text,
  proposed_value text NOT NULL,
  rationale text NOT NULL,
  status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED','ACCEPTED','REJECTED')),
  proposed_by uuid NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_comment text
);
CREATE INDEX calib_changes_session_idx ON calibration_changes (session_id);

CREATE TABLE annual_audit_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES audit_cycles(id),
  name text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cycle_id)
);
CREATE TABLE annual_audit_plan_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES annual_audit_plans(id),
  version_no int NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','REVIEW','PENDING_APPROVAL','APPROVED','REVISED','SUPERSEDED')),
  reason text,
  capacity_days_by_quarter jsonb NOT NULL DEFAULT '{}',
  version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid REFERENCES users(id),
  approved_at timestamptz,
  UNIQUE (plan_id, version_no)
);
CREATE TABLE annual_audit_plan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_version_id uuid NOT NULL REFERENCES annual_audit_plan_versions(id) ON DELETE CASCADE,
  entity_id uuid NOT NULL REFERENCES auditable_entities(id),
  entity_version_no int NOT NULL,
  assessment_id uuid NOT NULL REFERENCES risk_assessments(id),
  final_composite_code text,
  recommended boolean NOT NULL DEFAULT false,
  recommendation_reason text,
  decision text NOT NULL DEFAULT 'PENDING' CHECK (decision IN ('PENDING','INCLUDED','EXCLUDED')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  exclusion_justification text,
  audit_type text,
  classification text CHECK (classification IS NULL OR classification IN ('MANDATORY','RISK_DRIVEN','CYCLICAL','TARGETED','PROJECT','ONGOING_MONITORING')),
  priority int CHECK (priority IS NULL OR priority BETWEEN 1 AND 5),
  planned_quarter text CHECK (planned_quarter IS NULL OR planned_quarter IN ('Q1','Q2','Q3','Q4')),
  est_start date,
  est_end date,
  est_effort_days numeric(8,2) CHECK (est_effort_days IS NULL OR est_effort_days >= 0),
  required_skills text[] NOT NULL DEFAULT '{}',
  assigned_manager_id uuid REFERENCES users(id),
  assigned_team text,
  rationale text,
  previous_audit_date date,
  dependencies text,
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_version_id, entity_id),
  CHECK (est_end IS NULL OR est_start IS NULL OR est_end >= est_start),
  CHECK (decision <> 'EXCLUDED' OR length(trim(coalesce(exclusion_justification,''))) > 0)
);
CREATE INDEX plan_items_version_idx ON annual_audit_plan_items (plan_version_id);
