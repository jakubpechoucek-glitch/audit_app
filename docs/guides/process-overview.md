# Process overview: what the application is for

[← all guides](README.md)

## In one sentence

The platform replaces the spreadsheet-based **annual risk assessment and audit planning** of an Internal Audit team with a
controlled, versioned, reviewable and fully traceable workflow: from "which areas could be audited and how risky are they"
to an **approved annual audit plan**.

![Annual risk-based audit planning: eight steps](img/process-overview.svg)

## The process step by step

| #   | Step                      | Who does it              | What happens in the application                                                                                                | Result                                    |
| --- | ------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| 1   | Set up the cycle          | Head of Internal Audit   | Create the annual cycle (e.g. 2027). It pins the scoring rules and category set that will be used.                             | Cycle in _Draft_ / _Data Collection_      |
| 2   | Maintain the universe     | Audit Manager, Auditor   | Keep the list of auditable entities (owner, department, confidentiality, last audit date, frequency). Import from CSV/XLSX.    | Current, versioned audit universe         |
| 3   | Assess 14 risk categories | Auditor                  | For each entity rate inherent risk and control effectiveness, write the rationale, attach evidence. Residual risk is computed. | Assessment _Submitted_                    |
| 4   | Review                    | Audit Team Lead, Manager | Read, comment, or **return** it to the auditor. The auditor fixes it and resubmits.                                            | Assessment _In Review_ / _Returned_       |
| 5   | Calibrate                 | Audit Manager            | Compare assessments side by side and propose rating changes so the ratings are consistent across entities.                     | Assessment _Calibrated_                   |
| 6   | Approve and lock          | Head of Internal Audit   | Check the composite rating (High / Moderate-High / Moderate / Low). Optionally override it with a reason and approval.         | Assessment _Approved_, then _Locked_      |
| 7   | Build the plan            | Audit Manager            | The system proposes candidates from approved assessments; people decide: include in a quarter or exclude with justification.   | Draft annual plan, capacity, coverage     |
| 8   | Approve the plan          | Head of Internal Audit   | Review, request approval, approve. Export to XLSX or print-ready HTML. The Audit Committee can view the result.                | Approved plan (a later change = revision) |

Throughout, **System Administrator** manages users, roles and access reviews (but sees no audit content), and the
**Read-only Reviewer** and **Audit Committee Viewer** can look at results without changing anything.

## What makes it different from a spreadsheet

- **Traceable:** every change is stored in an append-only, tamper-evident audit log with who, when and why.
- **Controlled:** nobody approves their own work, and approved data cannot be edited in place; changes create a revision.
- **Consistent:** one versioned set of scoring rules for everybody. A manual override never replaces the calculated rating;
  both are kept and the override needs a reason.
- **Confidential:** people see only entities allowed by their role, department, grants and the confidentiality level.
- **Planned from evidence:** the annual plan is generated from approved assessments, with capacity and risk coverage.

## When to use it

- Annual risk-based audit planning for a single organisation.
- Replacing a shared risk-assessment spreadsheet with review, calibration and approval.
- Showing management or the Audit Committee how the plan follows from risk.

## What it does not do (yet)

Phase 1 covers **only annual planning**. Engagements, fieldwork and working papers, reports, issues and management action
plans, continuous monitoring and AI assistance are prepared as disabled modules and are **not available**. The scoring
matrix in the demo is a placeholder labelled _DEMO – NOT APPROVED FOR PRODUCTION_; the business must confirm the real rules
(see [business confirmations](../business-confirmations.md)).

## Where to go next

Open the guide for your role from the [guide index](README.md): each shows the screens and the tasks you can perform.
