-- 004: approvals, documents, governance
CREATE TABLE approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('ASSESSMENT','PLAN_VERSION','CYCLE','COMPOSITE_OVERRIDE')),
  subject_id uuid NOT NULL,
  subject_version int NOT NULL,
  entity_id uuid REFERENCES auditable_entities(id),
  summary text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX approval_one_pending_uq ON approval_requests (subject_type, subject_id) WHERE status = 'PENDING';
CREATE INDEX approval_status_idx ON approval_requests (status, requested_at);

CREATE TABLE approval_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
  step_no int NOT NULL,
  name text NOT NULL,
  required_permission text NOT NULL REFERENCES permissions(code),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','SKIPPED')),
  decided_at timestamptz,
  UNIQUE (request_id, step_no)
);
CREATE TABLE approval_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  step_id uuid NOT NULL REFERENCES approval_steps(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
  decided_by uuid NOT NULL REFERENCES users(id),
  decision text NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  comment text,
  subject_version_seen int NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  original_filename text NOT NULL,
  sanitized_filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  classification text NOT NULL DEFAULT 'INTERNAL' CHECK (classification IN ('INTERNAL','CONFIDENTIAL','RESTRICTED')),
  owner_id uuid NOT NULL REFERENCES users(id),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  storage_key text NOT NULL,
  storage_version_id text,
  scan_status text NOT NULL DEFAULT 'PENDING' CHECK (scan_status IN ('PENDING','CLEAN','QUARANTINED','ERROR')),
  retention_category text NOT NULL DEFAULT 'EVIDENCE',
  current_version_no int NOT NULL DEFAULT 1,
  is_deleted boolean NOT NULL DEFAULT false
);
CREATE TABLE attachment_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL REFERENCES attachments(id),
  version_no int NOT NULL,
  storage_key text NOT NULL,
  storage_version_id text,
  sha256 text NOT NULL,
  size_bytes bigint NOT NULL,
  mime_type text NOT NULL,
  scan_status text NOT NULL DEFAULT 'PENDING' CHECK (scan_status IN ('PENDING','CLEAN','QUARANTINED','ERROR')),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attachment_id, version_no)
);
CREATE TABLE evidence_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL REFERENCES attachments(id),
  linked_type text NOT NULL CHECK (linked_type IN ('ENTITY','ASSESSMENT','ASSESSMENT_ITEM')),
  linked_id uuid NOT NULL,
  entity_id uuid REFERENCES auditable_entities(id),
  note text,
  linked_by uuid NOT NULL REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evidence_links_target_idx ON evidence_links (linked_type, linked_id);
CREATE TABLE malware_scan_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_version_id uuid NOT NULL REFERENCES attachment_versions(id),
  scanner text NOT NULL,
  status text NOT NULL CHECK (status IN ('CLEAN','QUARANTINED','ERROR')),
  signature text,
  scanned_at timestamptz NOT NULL DEFAULT now()
);

-- Append-only audit event store with SHA-256 hash chain.
CREATE TABLE audit_events (
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  id uuid PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  actor_user_id uuid,
  actor_subject text,
  impersonator_user_id uuid,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  entity_version int,
  before_json jsonb,
  after_json jsonb,
  changed_fields text[] NOT NULL DEFAULT '{}',
  reason text,
  correlation_id text,
  source_ip text,
  user_agent text,
  source_app text NOT NULL DEFAULT 'api',
  metadata jsonb NOT NULL DEFAULT '{}',
  prev_hash char(64) NOT NULL,
  event_hash char(64) NOT NULL UNIQUE
);
CREATE INDEX audit_events_entity_idx ON audit_events (entity_type, entity_id, seq);
CREATE INDEX audit_events_actor_idx ON audit_events (actor_user_id, seq);
CREATE INDEX audit_events_action_idx ON audit_events (action, seq);
CREATE INDEX audit_events_time_idx ON audit_events (occurred_at);

CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is forbidden: table is append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END $$;

CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE status_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  from_status text,
  to_status text NOT NULL,
  action text NOT NULL,
  actor_id uuid REFERENCES users(id),
  comment text,
  correlation_id text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_history_subject_idx ON status_history (subject_type, subject_id, id);
CREATE TRIGGER status_history_no_update BEFORE UPDATE OR DELETE ON status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER status_history_no_truncate BEFORE TRUNCATE ON status_history
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error text
);
CREATE INDEX outbox_pending_idx ON outbox_events (created_at) WHERE processed_at IS NULL;

-- Retention periods are NEEDS_BUSINESS_CONFIRMATION: rules are seeded disabled with no period.
CREATE TABLE data_retention_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  data_category text NOT NULL UNIQUE,
  description text,
  retention_months int CHECK (retention_months IS NULL OR retention_months > 0),
  action_after text NOT NULL DEFAULT 'REVIEW' CHECK (action_after IN ('REVIEW','ARCHIVE','DELETE')),
  is_enabled boolean NOT NULL DEFAULT false,
  confirmed_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  key text NOT NULL,
  user_id uuid NOT NULL,
  route text NOT NULL,
  request_hash text NOT NULL,
  status text NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS','COMPLETED')),
  response_status int,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, user_id, route)
);

CREATE TABLE import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'ENTITIES',
  filename text NOT NULL,
  file_sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'PREVIEWED' CHECK (status IN ('PREVIEWED','COMMITTED','EXPIRED')),
  rows jsonb NOT NULL,
  summary jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);

-- AI governance (no provider is enabled by default; suggestions are never authoritative).
CREATE TABLE ai_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  provider text NOT NULL,
  model text NOT NULL,
  model_version text NOT NULL,
  prompt_template_version text NOT NULL,
  generated_at timestamptz NOT NULL,
  source_references jsonb NOT NULL DEFAULT '[]',
  original_suggestion text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','EDITED','REJECTED')),
  final_value text,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  CHECK (status <> 'EDITED' OR final_value IS NOT NULL)
);
