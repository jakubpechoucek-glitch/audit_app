# Backup and restore

- **Database**: nightly `pg_dump -Fc` (or managed PITR/WAL archiving) of the application database; keep ≥ the retention period
  once confirmed. Backups contain audit data – encrypt and restrict access.
- **Evidence**: object-storage versioning + replication; objects are addressed by generated keys; SHA-256 is stored in
  `attachment_versions` and re-checked on download (a mismatch is reported and audited).
- **Restore drill**: restore dump to a scratch DB with `pg_restore`, run `node dist/db/migrate-cli.js` (no-op if current), then
  call `GET /api/audit-events/verify` – the hash chain must report valid. Verify attachment samples by downloading them.
- **Order**: restore DB first, then point storage at the matching bucket snapshot. Orphan objects are harmless; missing objects
  show as integrity failures.
- Status: procedure documented; a full restore drill was **not** executed in the authoring environment.
