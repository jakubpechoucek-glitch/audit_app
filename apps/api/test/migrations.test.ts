import { afterAll, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { runMigrations } from '../src/db/migrate';
import { uuidv7 } from '../src/common/uuid';
import { GENESIS_HASH, computeEventHash, type HashableEvent } from '@audit/audit-logging';

const app = new Pool({ connectionString: process.env.DATABASE_URL });
afterAll(() => app.end());

describe('migrations', () => {
  it('are idempotent and checksum-verified', async () => {
    const r = await runMigrations(process.env.MIGRATION_DATABASE_URL!);
    expect(r.applied).toEqual([]);
    expect(r.skipped.length).toBeGreaterThanOrEqual(4);
  });

  it('create all required tables', async () => {
    const need = [
      'users',
      'roles',
      'permissions',
      'user_roles',
      'role_permissions',
      'departments',
      'teams',
      'resource_access_grants',
      'audit_cycles',
      'auditable_entities',
      'auditable_entity_versions',
      'risk_categories',
      'risk_category_versions',
      'risk_assessments',
      'risk_assessment_items',
      'identified_controls',
      'assessment_comments',
      'calibration_sessions',
      'calibration_changes',
      'annual_audit_plans',
      'annual_audit_plan_versions',
      'annual_audit_plan_items',
      'rating_scales',
      'rating_values',
      'scoring_rule_sets',
      'scoring_matrix_entries',
      'composite_risk_rules',
      'workflow_definitions',
      'workflow_transitions',
      'approval_requests',
      'approval_steps',
      'approval_decisions',
      'attachments',
      'attachment_versions',
      'evidence_links',
      'malware_scan_results',
      'audit_events',
      'status_history',
      'notifications',
      'outbox_events',
      'data_retention_rules',
    ];
    const { rows } = await app.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public'`,
    );
    const have = new Set(rows.map((r) => r.table_name));
    expect(need.filter((t) => !have.has(t))).toEqual([]);
  });

  it('application role has no DDL and cannot see migration bookkeeping', async () => {
    await expect(app.query('CREATE TABLE evil (id int)')).rejects.toThrow(/permission denied/);
    await expect(app.query('SELECT * FROM schema_migrations')).rejects.toThrow(/permission denied/);
  });

  it('refuses a modified migration (checksum)', async () => {
    const { mkdtempSync, writeFileSync, cpSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { migrationsDir } = await import('../src/db/migrate');
    const tmp = mkdtempSync('/tmp/mig-');
    cpSync(migrationsDir(), tmp, { recursive: true });
    writeFileSync(join(tmp, '001_identity_and_access.sql'), '-- tampered\n');
    await expect(runMigrations(process.env.MIGRATION_DATABASE_URL!, tmp)).rejects.toThrow(
      /checksum mismatch/,
    );
  });
});

describe('append-only audit_events (database level)', () => {
  /** Appends a VALID chained event so that chain verification in later test files stays meaningful. */
  const insert = async (c: Pool) => {
    const k = await c.connect();
    try {
      await k.query('BEGIN');
      await k.query('SELECT pg_advisory_xact_lock(727275)');
      const last = (await k.query('SELECT event_hash FROM audit_events ORDER BY seq DESC LIMIT 1')).rows[0];
      const prev = (last?.event_hash as string | undefined) ?? GENESIS_HASH;
      const ev: HashableEvent = {
        id: uuidv7(),
        occurredAt: new Date().toISOString(),
        actorUserId: null,
        actorSubject: null,
        impersonatorUserId: null,
        action: 'MIGRATION_TEST',
        entityType: null,
        entityId: null,
        entityVersion: null,
        before: null,
        after: null,
        changedFields: [],
        reason: null,
        correlationId: null,
        sourceIp: null,
        userAgent: null,
        sourceApp: 'api',
        metadata: {},
      };
      await k.query(
        `INSERT INTO audit_events (id, occurred_at, action, source_app, metadata, prev_hash, event_hash) VALUES ($1,$2,$3,'api','{}',$4,$5)`,
        [ev.id, ev.occurredAt, ev.action, prev, computeEventHash(prev, ev)],
      );
      await k.query('COMMIT');
    } finally {
      k.release();
    }
  };

  it('app role can INSERT', async () => {
    await insert(app);
  });
  it('app role cannot UPDATE or DELETE (privilege)', async () => {
    await expect(app.query(`UPDATE audit_events SET action='X'`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`DELETE FROM audit_events`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`TRUNCATE audit_events`)).rejects.toThrow(/permission denied/);
  });
  it('even the table owner is blocked by triggers', async () => {
    const owner = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await owner.connect();
    try {
      await expect(owner.query(`UPDATE audit_events SET action='X'`)).rejects.toThrow(/append-only/);
      await expect(owner.query(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
      await expect(owner.query(`TRUNCATE audit_events`)).rejects.toThrow(/append-only/);
    } finally {
      await owner.end();
    }
  });
  it('status_history is append-only too', async () => {
    const u = uuidv7();
    await app.query(
      `INSERT INTO status_history (subject_type, subject_id, to_status, action) VALUES ('X',$1,'A','t')`,
      [u],
    );
    await expect(app.query(`UPDATE status_history SET to_status='B'`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`DELETE FROM status_history`)).rejects.toThrow(/permission denied/);
  });
});
