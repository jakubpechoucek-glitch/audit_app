# User guides – Internal Audit Management Platform

One guide per role. Each shows what that role sees and can do, with screenshots taken from the running application
(fictional demo data only – every name, e-mail and rating below is invented).

> **Demo scope:** Phase 1 – _Annual Risk-Based Audit Planning_. Scoring rules in the demo are labelled
> **DEMO – NOT APPROVED FOR PRODUCTION**; role names, the approval flow and other points are placeholders listed in
> [business-confirmations](../business-confirmations.md). Screens differ per role because access is data-driven
> ([authorization matrix](../authorization-matrix.md)).

**New here? Start with the [process overview](process-overview.md)** – what the application is for and how the
annual planning process runs from start to finish.

## Pick your role

| Role                          | What you mostly do                                                              | Guide                                                  |
| ----------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Head of Internal Audit        | Final approver of cycles, assessments, overrides and the annual plan; oversight | [head-of-internal-audit.md](head-of-internal-audit.md) |
| Audit Manager                 | Reviews and calibrates assessments, builds the annual plan                      | [audit-manager.md](audit-manager.md)                   |
| Audit Team Lead               | First-line review of assessors' work, plan input                                | [audit-team-lead.md](audit-team-lead.md)               |
| Auditor                       | Prepares risk assessments, maintains auditable entities                         | [auditor.md](auditor.md)                               |
| Read-only Reviewer            | Reads approved results                                                          | [read-only-reviewer.md](read-only-reviewer.md)         |
| Audit Committee Viewer        | Sees approved plans and dashboards                                              | [audit-committee-viewer.md](audit-committee-viewer.md) |
| System Administrator          | Users, roles, access reviews, modules – **no audit content**                    | [system-administrator.md](system-administrator.md)     |
| Audit Client / Business Owner | Sees only entities you own or were granted                                      | [audit-client.md](audit-client.md)                     |
| Issue Owner                   | Reserved for a later module (not enabled in Phase 1)                            | [issue-owner.md](issue-owner.md)                       |
| Action Owner                  | Reserved for a later module (not enabled in Phase 1)                            | [action-owner.md](action-owner.md)                     |

## Signing in

![Sign-in page with the demo users](img/common/01-sign-in.png)

- **Demo / evaluation:** the page lists the fictional demo users. Click **Sign in** next to the role you want to try.
  The red banner _DEVELOPMENT IDENTITY PROVIDER – NOT FOR PRODUCTION_ is always shown in this mode.
- **Production:** you sign in with your organisation account (Microsoft Entra ID). There is no password form.
- **Phone:** the left menu is behind the **☰** button in the top-left corner. The same address works on PC and mobile.
- Sessions expire after a few hours; if a page says you are signed out, sign in again.

## Words you will see everywhere

| Term                      | Meaning                                                                                                                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cycle**                 | One year's assessment round. Statuses: Draft → Data collection → Calibration → Pending approval → Approved → Locked. Approved cycles are never edited in place – you create a _revision_.                                                |
| **Assessment**            | One entity's risk assessment inside a cycle. Statuses: Draft → Submitted → In review → Calibrated → Pending approval → Approved → Locked (or Returned for changes).                                                                      |
| **Category**              | One of the 14 risk categories rated in an assessment (Compliance, Credit, IT …).                                                                                                                                                         |
| **Ratings**               | **H** High · **MH** Moderate-high · **M** Moderate · **L** Low. _Calculated_ is what the scoring rules produce; _Final_ is the calculated rating unless an approved **override** changed it. The calculated rating is never overwritten. |
| **Calibration**           | Comparing assessments across entities and proposing rating changes with a written reason.                                                                                                                                                |
| **Override**              | A reasoned request to change the composite rating; it needs its own approval.                                                                                                                                                            |
| **Plan version**          | Annual plan states: Draft → Review → Pending approval → Approved (older ones become Superseded).                                                                                                                                         |
| **Segregation of duties** | You cannot review, calibrate or approve your own work. The button simply is not offered, or the approval shows as a conflict.                                                                                                            |
| **Hash chain**            | Every important action is written to a tamper-evident audit log.                                                                                                                                                                         |

## Rules that apply to everyone

1. Nothing is deleted silently – changes are versioned and recorded with who/when/why.
2. If you can't see a record, it is hidden from you on purpose (classification, ownership or department rules). The system will not tell you it exists.
3. The **DEMO** banner means the scoring rules are placeholders: do not use demo results for real decisions.
4. Autosave protects your typing in the assessment editor, but wait for **All changes saved** before leaving the page.

## Refreshing these screenshots

`pnpm build && bash scripts/e2e-prepare.sh && pnpm --filter @audit/web guides:capture` re-creates all images from the current UI.
