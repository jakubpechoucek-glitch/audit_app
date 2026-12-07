# Guide: Auditor

[← all guides](README.md)

**Your job in the system:** prepare risk assessments for audit entities – score the 14 risk categories, justify the scores,
attach evidence and submit the assessment for review.

## 1. Dashboard

![Dashboard](img/auditor/01-dashboard.png)

Shows your assessments by status and what needs your attention (for example, assessments returned to you).

## 2. Universe

![Audit universe](img/auditor/02-universe.png)

You see non-confidential entities, entities in your department and entities granted to you. You can create entities:

![New entity](img/auditor/03-new-entity.png)

Fill in name, type, owner and department, and the confidentiality level. Each change is stored as a new version.

## 3. Assessments

![Assessments list](img/auditor/04-assessments.png)

Create an assessment for an entity in an open cycle, or open one from the list. Status _Draft_ or _Returned_ means you can edit it.

## 4. Editing an assessment

![Assessment editor](img/auditor/05-editor.png)

Pick a category in the left list. Choose a **likelihood** and an **impact** rating; the system calculates the category score
from the active, versioned scoring rules. Your work is auto-saved as a draft.

![Rating fields and rationale](img/auditor/06-editor-fields.png)

A **written rationale is mandatory** for each category. Add evidence references and comments. The _DEMO rules_ badge means the
matrix is demonstration-only.

### Attachments

![Attachments](img/auditor/07-attachments.png)

Upload evidence (PDF, Office, image or text files up to the size limit). Files are scanned for malware, stored with a SHA-256
checksum and downloaded only through short-lived links. Infected or blocked files are rejected.

### Submit

When all categories are complete choose **Submit**. The assessment becomes read-only for you and goes to first-line review.
If a reviewer returns it, a comment tells you what to fix.

## 5. History

![History](img/auditor/08-history.png)

Every status change, who made it and when. You can see this for assessments you can access.

## 6. Annual plan

![Plan (read-only)](img/auditor/09-plan-read-only.png)

You can see plans (read-only) to know what is scheduled.

## What you cannot do

- Review, calibrate or approve (including your own work – segregation of duties).
- Edit a submitted or approved assessment, or open entities outside your access.
- Change the plan, configuration or users, or view the audit log.
