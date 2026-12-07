# Domain model

```mermaid
erDiagram
  departments ||--o{ users : "has"
  users ||--o{ user_roles : ""
  roles ||--o{ user_roles : ""
  roles ||--o{ role_permissions : ""
  permissions ||--o{ role_permissions : ""
  users ||--o{ user_sessions : ""
  auditable_entities ||--o{ auditable_entity_versions : "history"
  auditable_entities ||--o{ resource_access_grants : "explicit grants"
  departments ||--o{ auditable_entities : "owns"
  audit_cycles ||--o{ risk_assessments : ""
  auditable_entities ||--o{ risk_assessments : ""
  scoring_rule_sets ||--o{ scoring_matrix_entries : ""
  scoring_rule_sets ||--o{ composite_risk_rules : ""
  scoring_rule_sets ||--o{ rating_values : ""
  rating_scales ||--o{ rating_values : ""
  audit_cycles }o--|| scoring_rule_sets : "pinned"
  risk_categories ||--o{ risk_category_versions : ""
  risk_assessments ||--o{ risk_assessment_items : "per category"
  risk_categories ||--o{ risk_assessment_items : ""
  risk_assessment_items ||--o{ identified_controls : ""
  risk_assessments ||--o{ assessment_comments : ""
  risk_assessments ||--o| composite_overrides : "never overwrites calculated"
  calibration_sessions ||--o{ calibration_changes : ""
  audit_cycles ||--|| annual_audit_plans : ""
  annual_audit_plans ||--o{ annual_audit_plan_versions : ""
  annual_audit_plan_versions ||--o{ annual_audit_plan_items : ""
  auditable_entities ||--o{ annual_audit_plan_items : ""
  approval_requests ||--o{ approval_steps : ""
  approval_steps ||--o{ approval_decisions : ""
  attachments ||--o{ attachment_versions : ""
  attachments ||--o{ evidence_links : ""
  attachment_versions ||--o{ malware_scan_results : ""
  workflow_definitions ||--o{ workflow_transitions : ""
  workflow_definitions ||--o{ workflow_approval_steps : ""
  audit_events }o--o| users : "actor"
```

Also: `teams`, `team_members`, `system_settings`, `status_history` (append-only), `notifications`, `outbox_events`,
`data_retention_rules`, `idempotency_keys`, `import_jobs`, `ai_suggestions`.

## Key rules

- **Entity**: versioned (`auditable_entity_versions`), classification, owner, department/segment, soft-state `ACTIVE/RETIRED`.
- **Cycle**: `DRAFT → DATA_COLLECTION → CALIBRATION → PENDING_APPROVAL → APPROVED → LOCKED`; approved cycles are immutable –
  changes happen through a **revision** (new cycle row, carries approved work forward with reason + approval trail).
- **Assessment**: one per entity per cycle; one item per risk category (14 seeded); inherent rating × control effectiveness →
  residual via the **matrix** of the pinned rule set; composite = weighted average mapped by thresholds.
- **Override**: `composite_overrides` stores proposed rating + reason + approval; the _calculated_ rating is never overwritten –
  the UI shows `Calculated → Final`.
- **Plan**: one plan per cycle; versions `DRAFT/REVIEW/PENDING_APPROVAL/APPROVED/REVISED/SUPERSEDED`; items `PENDING/INCLUDED/EXCLUDED`
  (exclusion requires justification – enforced in the API and by a DB check).
- **Scoring rule set**: `DEMO` set provenance per matrix cell (`REFERENCE_OBSERVED` ×9, `ASSUMED` ×3); activation requires approval;
  production cycles refuse to use demo rules.
