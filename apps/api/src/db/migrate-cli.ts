import { ensureAppRole } from './ensure-app-role';
import { runMigrations } from './migrate';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required (use the migration role, not the application role).');
  process.exit(1);
}
const bootstrapRole = process.argv.includes('--ensure-app-role');
if (bootstrapRole && !process.env.APP_DB_PASSWORD) {
  console.error('--ensure-app-role needs APP_DB_PASSWORD');
  process.exit(1);
}
(bootstrapRole ? ensureAppRole(url, process.env.APP_DB_PASSWORD!) : Promise.resolve())
  .then(() => runMigrations(url))
  .then((r) =>
    console.log(
      `Migrations applied: ${r.applied.length ? r.applied.join(', ') : 'none'} (up to date: ${r.skipped.length})`,
    ),
  )
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
