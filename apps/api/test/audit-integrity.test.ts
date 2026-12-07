import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client as Pg } from 'pg';
import { TestApp, type Client } from './helpers';

let t: TestApp;
let head: Client;

beforeAll(async () => {
  t = await TestApp.create();
  await t.user('integrity-head', ['HEAD_OF_IA']);
  head = await t.as('integrity-head');
});
afterAll(() => t.close());

/** Runs `fn` as the schema owner with the append-only triggers disabled – simulating an attacker with DB superuser-like rights. */
async function asOwnerBypassingTriggers<T>(fn: (c: Pg) => Promise<T>): Promise<T> {
  const c = new Pg({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    await c.query('ALTER TABLE audit_events DISABLE TRIGGER USER');
    try {
      return await fn(c);
    } finally {
      await c.query('ALTER TABLE audit_events ENABLE TRIGGER USER');
    }
  } finally {
    await c.end();
  }
}

describe('audit log integrity', () => {
  it('verify() detects a modified event and reports where the chain breaks, then passes once restored', async () => {
    await head.get('/api/cycles'); // make sure there is recent history
    const before = (await head.get('/api/audit-events/verify')).body;
    expect(before.ok).toBe(true);

    const row = (
      await t.db.query(`SELECT seq::text AS seq, action FROM audit_events ORDER BY seq DESC LIMIT 1 OFFSET 1`)
    )[0];
    await asOwnerBypassingTriggers((c) =>
      c.query(`UPDATE audit_events SET action = 'TAMPERED' WHERE seq = $1`, [row.seq]),
    );
    try {
      const broken = (await head.get('/api/audit-events/verify')).body;
      expect(broken.ok).toBe(false);
      expect(String(broken.brokenAt.seq)).toBe(String(row.seq));
      expect(broken.brokenAt.reason).toBe('HASH_MISMATCH');
    } finally {
      await asOwnerBypassingTriggers((c) =>
        c.query(`UPDATE audit_events SET action = $2 WHERE seq = $1`, [row.seq, row.action]),
      );
    }
    expect((await head.get('/api/audit-events/verify')).body.ok).toBe(true);
  });

  it('the application role cannot update, delete or truncate audit events', async () => {
    await expect(t.db.query(`UPDATE audit_events SET action = 'X'`)).rejects.toThrow();
    await expect(t.db.query(`DELETE FROM audit_events`)).rejects.toThrow();
    await expect(t.db.query(`TRUNCATE audit_events`)).rejects.toThrow();
  });
});
