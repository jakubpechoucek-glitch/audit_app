import { Client } from 'pg';
import { runMigrations } from '../src/db/migrate';
import { seedReference } from '../src/db/seed-reference';

/** Recreates the test schema from scratch so migrations are exercised on every run. */
export default async function setup() {
  const url =
    process.env.MIGRATION_DATABASE_URL ??
    'postgres://audit_migrator:migrator_dev_pw@localhost:5432/audit_test';
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await c.end();
  await runMigrations(url);
  const s = new Client({ connectionString: url });
  await s.connect();
  await seedReference(s);
  await s.end();
}
