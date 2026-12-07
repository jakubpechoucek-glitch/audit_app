# Business confirmations (NEEDS_BUSINESS_CONFIRMATION)

Nothing below is an approved business rule. Each item has a working default so the MVP runs; **none may go to production unconfirmed.**
Status: ☐ open.

| # | Topic | Default in MVP | Where | Owner decision needed |
|---|---|---|---|---|
| BC-01 | **Scoring matrix** (inherent × control effectiveness → residual) | DEMO matrix, labelled "DEMO – NOT APPROVED FOR PRODUCTION"; 9 of 12 cells `REFERENCE_OBSERVED` from the reference workbook, 3 `ASSUMED` | `domain/demo-rules.ts`, `scoring_matrix_entries` | Approved matrix, scales and cell provenance |
| BC-02 | **Composite rating formula** | Weighted average of residual ratings, weights 4/3/2/1, thresholds 0 / 1.5 / 2.5 / 3.5 | `demo-rules.ts` | Approved formula, weights, thresholds, treatment of N/A categories |
| BC-03 | **Rating scales & labels** (H / MH / M / L, control effectiveness values) | As observed in reference | `rating_scales` | Confirm names and order |
| BC-04 | **Approval workflow** | Assessment: submit → review → calibrate → approval (Head of IA); cycle and plan approvals by Head of IA; designed by the delivery team | `workflow_*` tables | Real steps, approvers, thresholds, parallel/sequential approval |
| BC-05 | **Role names & permission matrix** | 10 roles from the requirement text | [authorization-matrix](authorization-matrix.md) | Final role catalogue and permissions |
| BC-06 | Who maintains the universe | Auditor role has `universe.manage` + `universe.import` | `packages/authorization` | Confirm or move to Manager/Team Lead |
| BC-07 | **Segregation of duties** | Assessor ≠ reviewer/calibrator/requester; requester ≠ approver; admin self-protection | `workflow_transitions.sod_forbidden_actors`, setting | Confirm SoD policy |
| BC-08 | **Composite override** | Needs reason + separate approval (`assessment.override.approve`); calculated rating preserved | approvals | Who may override, limits (e.g. max notches), evidence required |
| BC-09 | **Plan recommendation rule** | Recommend HIGH / MOD-HIGH entities with no audit in the last **48 months** | setting `plan.recommendation_rules` | Confirm criteria and look-back (derived from reference note) |
| BC-10 | Capacity model | Days per quarter per team; planned-days per entity | plan capacity | Confirm units, calendar, leave, reserves |
| BC-11 | **Retention periods** | None – rules disabled | [data-retention](data-retention.md) | Periods per data category, legal hold |
| BC-12 | **Entity classification** (INTERNAL/CONFIDENTIAL/RESTRICTED) and visibility | As in authorization doc | `decideEntityAccess` | Confirm levels and who sees what |
| BC-13 | Entra role/group → platform role mapping | Manual assignment in Admin | [authentication](authentication.md) | Mapping rules; provisioning (SCIM?) |
| BC-14 | Default time zone / calendar | `Asia/Manila` (from reference) | `DEFAULT_TIMEZONE` | Confirm |
| BC-15 | Cycle structure | One cycle per year, revisions after approval | cycles | Confirm cadence, mid-year re-assessment |
| BC-16 | Category list (14) and applicability rules | Seeded from reference | `risk_categories` | Confirm list, owners, versioning policy |
| BC-17 | Attachment rules | Allowed MIME list, 25 MB, quarantine until scanned | settings | Allowed types, size, classification of evidence, scanner product |
| BC-18 | AI assistance | Disabled; advisory only | `AI_PROVIDER` | Whether permitted, provider, data-handling approval |
| BC-19 | Export format & watermarks for unapproved plans | XLSX + print-ready HTML, watermark on non-approved | plans export | Templates, PDF generation, distribution list |
| BC-20 | Notifications | In-app only; email not implemented | notifications | Channels, escalation timing |
| BC-21 | CSP hardening | `unsafe-inline` for scripts | web | Security sign-off on nonce rollout |
| BC-22 | Future modules (fieldwork, issues, actions, reporting) | Placeholders, "Not enabled" | `/admin/modules` | Scope and sequencing |

Regulatory approvals, formulas and retention periods have deliberately **not** been invented.
