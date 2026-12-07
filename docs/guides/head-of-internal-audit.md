# Guide: Head of Internal Audit

[← all guides](README.md)

**Your job in the system:** you are the final approver of cycles, assessments, composite-rating overrides and the annual plan,
and you oversee everything: universe (including confidential and restricted entities), the audit log and the scoring rules.
You see every menu item except _Users & access_ (that belongs to the System Administrator).

## 1. Dashboard – your starting point

![Dashboard of the Head of Internal Audit](img/head-of-ia/01-dashboard.png)

Cards show the cycle and its status, assessments by status, the final composite ratings of approved assessments, **Approvals
awaiting your decision**, assessments that have stalled for more than 5 days and the annual plan. Figures only include
records you are allowed to see. The bell shows notifications (for example, a new approval request).

## 2. Audit cycles

![List of audit cycles](img/head-of-ia/02-cycles.png)
![Cycle detail](img/head-of-ia/03-cycle-detail.png)

- **New cycle** creates a cycle for a year and pins the scoring rule set it will use.
- On the cycle page move it through its lifecycle: start data collection → start calibration → request approval → approve → lock.
- An **approved cycle is immutable**. To change it, create a _revision_; approved work is carried forward with your reason and an approval trail.
- The **DEMO rules** badge means the cycle uses demonstration rules; such a cycle cannot be approved as a production cycle.

## 3. Audit universe

![Audit universe](img/head-of-ia/04-universe.png)
![Entity detail](img/head-of-ia/05-entity-detail.png)

You see all entities, also **Confidential** and **Restricted** ones. You can create, edit, **Import** and **Export** entities
(CSV/XLSX). Every change creates a new version of the entity – the detail page shows its history.

## 4. Risk assessments – review, override, approve, lock

![Assessments list](img/head-of-ia/06-assessments.png)
![An assessment under review](img/head-of-ia/07-assessment-in-review.png)

Open any assessment. The header shows the status and the actions _you_ may take. The summary cards show the number of
categories per rating, the score and **Calculated → Final** composite rating.

**Overrides** – tab _Review & overrides_:
![Override and approval trail](img/head-of-ia/08-override.png)

An override never replaces the calculated rating; it is stored separately with reason, requester and approval status.
You can request one and – because you hold the override-approval permission – approve one raised by someone else.

**History & approvals** shows every status change and approval decision:
![History and approvals](img/head-of-ia/09-history-approvals.png)

Typical path for an assessment you finalise: _Calibrated → Request approval → Approve → Lock_. **Lock** freezes it for good.

## 5. Approval inbox

![Approval inbox](img/head-of-ia/10-approvals.png)

Everything waiting for a decision you may make. Open an item, read the context, decide **Approve** or **Reject** and add a
comment (required when rejecting). Items where you are the requester show as segregation-of-duties conflicts and cannot be
decided by you. If the subject changed after the request, the approval is marked **stale** and must be requested again.

## 6. Calibration

![Calibration workspace](img/head-of-ia/11-calibration.png)

Compare submitted assessments side by side, propose rating changes with a rationale, and decide proposals in the session.

## 7. Annual plan

![Planning board](img/head-of-ia/12-plan-board.png)

The board has columns Q1–Q4, _Included – no quarter_, _Candidates to decide_ and _Excluded_. Use **Move to** on a card to
include a candidate in a quarter, set it back to pending or exclude it (a **written justification is mandatory** for exclusions).
Recommendations come from the configured rule (high or moderate-high risk and no audit within the look-back period).

![Capacity and coverage](img/head-of-ia/13-plan-capacity-coverage.png)

_Capacity & coverage_ compares planned days with available days per quarter and shows how much of the risk universe is covered.
_Compare versions_ diffs two plan versions. Use **Submit review**, then **Request approval**; as Head you approve the plan.
Unapproved versions export with a _draft_ watermark (**Export XLSX**, **PDF-ready HTML**).

![Plan approvals](img/head-of-ia/14-plan-approvals.png)

## 8. Audit log

![Audit log with verification](img/head-of-ia/15-audit-log.png)

Filter by date, user, action or record. **Verify hash chain** recalculates the chain and reports _Chain intact_ or the first
broken event. Viewing and exporting the log is itself logged.

## 9. Configuration

![Scoring rules](img/head-of-ia/16-scoring-rules.png)

Categories, scoring rule sets (matrix, composite weights and thresholds), settings and workflow definitions are data, not code.
You can clone a rule set, edit the clone and put it forward for activation. Cells marked _assumed_ in the demo matrix are
placeholders awaiting business confirmation.

## What you cannot do

- Manage users, roles or sessions (System Administrator).
- Approve something you requested yourself (segregation of duties).
- Edit an approved/locked cycle or assessment in place – use a revision.
