import { Client } from 'pg';

/**
 * Hosted databases (e.g. Render) give a single owner login. This creates/updates the least-privilege runtime role
 * `audit_app` from that owner connection so the API still runs without DDL rights. Idempotent. Needs CREATEROLE.
 */
export async function ensureAppRole(ownerUrl: string, password: string): Promise<void> {
  const c = new Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const exists = (await c.query(`SELECT 1 FROM pg_roles WHERE rolname='audit_app'`)).rowCount;
    const verb = exists
      ? 'ALTER ROLE audit_app WITH LOGIN'
      : 'CREATE ROLE audit_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE';
    const sql = (await c.query(`SELECT format('%s PASSWORD %L', $1::text, $2::text) AS s`, [verb, password]))
      .rows[0].s;
    await c.query(sql);
  } finally {
    await c.end();
  }
}
