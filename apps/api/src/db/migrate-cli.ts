import { runMigrations } from './migrate';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required (use the migration role, not the application role).');
  process.exit(1);
}
runMigrations(url)
  .then((r) =>
    console.log(
      `Migrations applied: ${r.applied.length ? r.applied.join(', ') : 'none'} (up to date: ${r.skipped.length})`,
    ),
  )
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
