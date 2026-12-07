# Guide: System Administrator

[← all guides](README.md)

**Your job in the system:** manage users, roles and access reviews and operate the platform. You deliberately have **no access to
audit content** (assessments, plans, entities) – separation between administration and audit work.

## 1. Users and access

![Users](img/system-administrator/01-users.png)

Create or disable users, assign roles, and see sessions. Role changes are logged.

## 2. Roles

![Roles](img/system-administrator/02-roles.png)

Read the permissions bundled in each role. See also [authorization matrix](../authorization-matrix.md).

## 3. Access review

![Access review](img/system-administrator/03-access-review.png)

Periodic review of who has which role; confirm or revoke.

## 4. Modules

![Modules](img/system-administrator/04-modules.png)

Enable or disable platform modules (phase 1 contains Annual Planning).

## 5. Audit log

![Audit log](img/system-administrator/05-audit-log.png)

Review who did what and verify the hash chain. The log records actions, not business content.

## 6. What is blocked

![No access to audit content](img/system-administrator/06-no-audit-content.png)

Opening assessments or plans shows an access-denied page; this is by design.
