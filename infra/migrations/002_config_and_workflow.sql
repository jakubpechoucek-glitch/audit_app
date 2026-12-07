-- 002: versioned risk configuration, categories, workflow definitions
CREATE TABLE rating_scales (
  code text PRIMARY KEY CHECK (code IN ('INHERENT','CONTROL','RESIDUAL','COMPOSITE')),
  name text NOT NULL,
  description text
);

CREATE TABLE scoring_rule_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  version int NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','RETIRED')),
  is_demo boolean NOT NULL DEFAULT false,
  calculation_rule_version text NOT NULL DEFAULT '1',
  composite_strategy text NOT NULL DEFAULT 'WEIGHTED_AVERAGE' CHECK (composite_strategy IN ('WEIGHTED_AVERAGE','WORST_CASE')),
  description text,
  effective_from date,
  effective_to date,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_by uuid REFERENCES users(id),
  activated_at timestamptz,
  UNIQUE (name, version)
);

CREATE TABLE rating_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_set_id uuid NOT NULL REFERENCES scoring_rule_sets(id) ON DELETE CASCADE,
  scale_code text NOT NULL REFERENCES rating_scales(code),
  code text NOT NULL,
  label text NOT NULL,
  ordinal int NOT NULL,
  weight numeric(12,4) NOT NULL DEFAULT 0 CHECK (weight >= 0),
  is_not_applicable boolean NOT NULL DEFAULT false,
  UNIQUE (rule_set_id, scale_code, code),
  UNIQUE (rule_set_id, scale_code, ordinal)
);

CREATE TABLE scoring_matrix_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_set_id uuid NOT NULL REFERENCES scoring_rule_sets(id) ON DELETE CASCADE,
  inherent_code text NOT NULL,
  control_code text NOT NULL,
  residual_code text NOT NULL,
  provenance text NOT NULL DEFAULT 'CONFIGURED',
  UNIQUE (rule_set_id, inherent_code, control_code)
);

CREATE TABLE composite_risk_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_set_id uuid NOT NULL REFERENCES scoring_rule_sets(id) ON DELETE CASCADE,
  rating_code text NOT NULL,
  min_score numeric(12,4) NOT NULL CHECK (min_score >= 0),
  UNIQUE (rule_set_id, rating_code)
);

CREATE TABLE risk_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE risk_category_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES risk_categories(id),
  version_no int NOT NULL,
  name text NOT NULL,
  description text,
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  effective_from date NOT NULL DEFAULT current_date,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, version_no)
);

-- Configurable workflows. Transitions and approval chains are DATA so they can change without code changes.
CREATE TABLE workflow_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code IN ('ASSESSMENT','CYCLE','PLAN')),
  version int NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (code, version)
);
CREATE UNIQUE INDEX workflow_one_active_uq ON workflow_definitions (code) WHERE is_active;

CREATE TABLE workflow_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id uuid NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  action text NOT NULL,
  from_state text NOT NULL,
  to_state text NOT NULL,
  required_permission text REFERENCES permissions(code),
  requires_comment boolean NOT NULL DEFAULT false,
  creates_approval boolean NOT NULL DEFAULT false,
  via_approval boolean NOT NULL DEFAULT false,
  sod_forbidden_actors text[] NOT NULL DEFAULT '{}',
  UNIQUE (definition_id, action, from_state)
);

CREATE TABLE workflow_approval_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id uuid NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  subject_type text NOT NULL,
  step_no int NOT NULL,
  name text NOT NULL,
  required_permission text NOT NULL REFERENCES permissions(code),
  UNIQUE (definition_id, subject_type, step_no)
);
