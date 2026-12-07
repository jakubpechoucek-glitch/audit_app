# Data retention

**No retention periods have been invented.** `data_retention_rules` is seeded with the categories below, all _disabled_ and without
a period, until the business confirms (NEEDS_BUSINESS_CONFIRMATION): audit events, assessments & history, plans, evidence
attachments, notifications, idempotency keys (technical TTL only), user sessions.

Design notes

- Deletion of business records is **soft** (status/`deleted_at`); evidence versions are never overwritten.
- Audit events are never deleted by the application; any future purge must be an auditable, approved, separate job.
- Legal hold and privacy/erasure handling are not implemented – confirm requirements.
- Personal data in the platform: display name, email, department, actions in audit log.
