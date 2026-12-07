# Workflow and state diagrams

State machines are rows in `workflow_transitions` (seeded in `seed-reference.ts`, **default design – NEEDS_BUSINESS_CONFIRMATION**).

## Assessment

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED: submit
  RETURNED --> SUBMITTED: submit
  SUBMITTED --> IN_REVIEW: start_review (not assessor)
  SUBMITTED --> RETURNED: return (comment)
  IN_REVIEW --> RETURNED: return (comment)
  IN_REVIEW --> CALIBRATED: calibrate
  CALIBRATED --> IN_REVIEW: reopen_review
  CALIBRATED --> PENDING_APPROVAL: request_approval
  PENDING_APPROVAL --> APPROVED: approve (approval step)
  PENDING_APPROVAL --> RETURNED: reject (comment)
  APPROVED --> LOCKED: lock
```

A composite override raises a separate `COMPOSITE_OVERRIDE` approval (permission `assessment.override.approve`).
Editing an assessment after an approval was requested marks the open approval `STALE_APPROVAL`.

## Cycle

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> DATA_COLLECTION: start_collection
  DATA_COLLECTION --> CALIBRATION: start_calibration
  CALIBRATION --> DATA_COLLECTION: reopen_collection
  CALIBRATION --> PENDING_APPROVAL: request_approval
  PENDING_APPROVAL --> APPROVED: approve
  PENDING_APPROVAL --> CALIBRATION: reject
  APPROVED --> LOCKED: lock
  APPROVED --> [*]: revise → new cycle revision
```

## Plan version

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> REVIEW: submit_review
  REVISED --> REVIEW: submit_review
  REVIEW --> DRAFT: return_to_draft
  REVIEW --> PENDING_APPROVAL: request_approval
  PENDING_APPROVAL --> APPROVED: approve
  PENDING_APPROVAL --> REVIEW: reject
  APPROVED --> SUPERSEDED: newer version approved
```

## Approval request (any subject)

```mermaid
sequenceDiagram
  participant A as Requester
  participant S as ApprovalService
  participant R as Approver (permission + SoD)
  A->>S: request_approval(subject, version)
  S-->>R: inbox item (approval_steps)
  R->>S: decide(approve|reject, comment)
  S->>S: STALE check, SoD check, demo-rules gate
  S-->>A: subject transitions via handler; notification + audit events
```
