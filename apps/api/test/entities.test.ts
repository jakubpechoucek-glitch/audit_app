import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestApp, uniq } from './helpers';

let t: TestApp;
let deptA: string, deptB: string;
const mk = (o: Record<string, unknown> = {}) => ({
  code: uniq('ENT'),
  name: `Dummy Entity ${uniq('N')}`,
  classification: 'INTERNAL',
  ...o,
});

beforeAll(async () => {
  t = await TestApp.create();
  deptA = await t.department('DEPT-A', 'Department A');
  deptB = await t.department('DEPT-B', 'Department B');
  await t.user('ent-head', ['HEAD_OF_IA']);
  await t.user('ent-manager', ['AUDIT_MANAGER']);
  await t.user('ent-auditor', ['AUDITOR']);
  await t.user('ent-client', ['AUDIT_CLIENT'], { departmentId: deptA });
  await t.user('ent-readonly', ['READ_ONLY_REVIEWER']);
  await t.user('ent-admin', ['SYSTEM_ADMIN']);
});
afterAll(() => t.close());

describe('auditable entity registry', () => {
  it('creates, reads and versions an entity; audit event is written', async () => {
    const m = await t.as('ent-manager');
    const body = mk({ keyItApplications: ['App One'], departmentId: deptA, relatedDepartmentIds: [deptB] });
    const c = await m.post('/api/entities', body);
    expect(c.status).toBe(201);
    expect(c.body.version).toBe(1);
    const id = c.body.id;
    const u = await m.patch(`/api/entities/${id}`, {
      expectedVersion: 1,
      reason: 'Clarify scope',
      description: 'New description',
    });
    expect(u.status).toBe(200);
    expect(u.body.version).toBe(2);
    expect(u.body.key_it_applications).toEqual(['App One']); // untouched fields carried over
    const versions = await m.get(`/api/entities/${id}/versions`);
    expect(versions.body.map((v: any) => v.version_no)).toEqual([2, 1]);
    expect(versions.body[1].snapshot.description).toBeNull(); // history not overwritten
    const ev = await t.db.query(
      `SELECT action, changed_fields, reason FROM audit_events WHERE entity_id=$1 ORDER BY seq`,
      [id],
    );
    expect(ev.map((e) => e.action)).toEqual(['ENTITY_CREATED', 'ENTITY_UPDATED']);
    expect(ev[1].changed_fields).toContain('description');
    expect(ev[1].reason).toBe('Clarify scope');
  });

  it('enforces optimistic locking and requires a change reason', async () => {
    const m = await t.as('ent-manager');
    const id = (await m.post('/api/entities', mk())).body.id;
    expect(
      (await m.patch(`/api/entities/${id}`, { expectedVersion: 1, reason: 'r1 change', description: 'a' }))
        .status,
    ).toBe(200);
    const stale = await m.patch(`/api/entities/${id}`, {
      expectedVersion: 1,
      reason: 'r2 change',
      description: 'b',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_VERSION');
    const noReason = await m.patch(`/api/entities/${id}`, { expectedVersion: 2, description: 'b' });
    expect(noReason.status).toBe(400);
  });

  it('detects duplicate codes and names', async () => {
    const m = await t.as('ent-manager');
    const b = mk();
    await m.post('/api/entities', b);
    expect((await m.post('/api/entities', { ...b, name: 'Other name entirely' })).body.error.code).toBe(
      'DUPLICATE_CODE',
    );
    const dup = await m.post('/api/entities', mk({ name: b.name.toUpperCase() }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_SUSPECTED');
    expect((await m.post('/api/entities', mk({ name: b.name, allowDuplicate: true }))).status).toBe(201);
  });

  it('validates input at the trust boundary', async () => {
    const m = await t.as('ent-manager');
    const r = await m.post('/api/entities', { code: 'x', name: '', classification: 'SECRET' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('archives (new version) and blocks edits afterwards', async () => {
    const m = await t.as('ent-manager');
    const id = (await m.post('/api/entities', mk())).body.id;
    const a = await m.post(`/api/entities/${id}/archive`, {
      expectedVersion: 1,
      reason: 'No longer in scope',
    });
    expect(a.status).toBe(200);
    expect(a.body.is_archived).toBe(true);
    expect(a.body.status).toBe('ARCHIVED');
    expect(
      (await m.patch(`/api/entities/${id}`, { expectedVersion: 2, reason: 'try edit', name: 'Edited name' }))
        .body.error.code,
    ).toBe('ENTITY_ARCHIVED');
  });
});

describe('resource-level authorization', () => {
  it('permission-less roles are forbidden; unauthorized records are indistinguishable from missing ones', async () => {
    const m = await t.as('ent-manager');
    const restricted = (
      await m.post('/api/entities', mk({ classification: 'RESTRICTED', departmentId: deptB }))
    ).body;
    const internal = (await m.post('/api/entities', mk({ departmentId: deptB }))).body;
    const admin = await t.as('ent-admin');
    expect((await admin.get('/api/entities')).status).toBe(403); // sys admin has no audit-content access
    const aud = await t.as('ent-auditor');
    expect((await aud.get(`/api/entities/${internal.id}`)).status).toBe(200);
    const denied = await aud.get(`/api/entities/${restricted.id}`);
    const missing = await aud.get(`/api/entities/00000000-0000-4000-8000-000000000000`);
    expect(denied.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(denied.body.error.message).toBe(missing.body.error.message);
    const list = await aud.get('/api/entities?pageSize=100&q=Dummy');
    expect(list.body.items.some((e: any) => e.id === restricted.id)).toBe(false);
    // the Audit Manager has CONFIDENTIAL but not RESTRICTED permission → still hidden; Head of IA sees it
    expect((await m.get(`/api/entities/${restricted.id}`)).status).toBe(404);
    const head = await t.as('ent-head');
    expect((await head.get(`/api/entities/${restricted.id}`)).status).toBe(200);
    const denials = await t.db.query(
      `SELECT 1 FROM audit_events WHERE action='AUTHZ_DENIED' AND entity_id=$1 AND actor_user_id=$2`,
      [restricted.id, aud.userId],
    );
    expect(denials.length).toBeGreaterThan(0);
    const reads = await t.db.query(
      `SELECT 1 FROM audit_events WHERE action='READ_SENSITIVE' AND entity_id=$1 AND actor_user_id=$2`,
      [restricted.id, head.userId],
    );
    expect(reads.length).toBeGreaterThan(0);
  });

  it('explicit grants and department membership open restricted records; revoked/expired grants do not', async () => {
    const m = await t.as('ent-manager');
    const head = await t.as('ent-head');
    const e = (await head.post('/api/entities', mk({ classification: 'RESTRICTED', departmentId: deptB })))
      .body;
    const aud = await t.as('ent-auditor');
    expect((await aud.get(`/api/entities/${e.id}`)).status).toBe(404);
    await t.db.query(
      `INSERT INTO resource_access_grants (user_id, resource_type, resource_id, reason, granted_by) VALUES ($1,'ENTITY',$2,'test grant',$3)`,
      [aud.userId, e.id, head.userId],
    );
    expect((await aud.get(`/api/entities/${e.id}`)).status).toBe(200);
    await t.db.query(
      `UPDATE resource_access_grants SET expires_at = now() - interval '1 minute' WHERE resource_id=$1`,
      [e.id],
    );
    expect((await aud.get(`/api/entities/${e.id}`)).status).toBe(404);
    await t.db.query(
      `UPDATE resource_access_grants SET expires_at = NULL, revoked_at = now() WHERE resource_id=$1`,
      [e.id],
    );
    expect((await aud.get(`/api/entities/${e.id}`)).status).toBe(404);
    void m;
  });

  it('business owners only see their own / their department entities', async () => {
    const m = await t.as('ent-manager');
    const mine = (await m.post('/api/entities', mk({ departmentId: deptA }))).body;
    const other = (await m.post('/api/entities', mk({ departmentId: deptB }))).body;
    const client = await t.as('ent-client');
    expect((await client.get(`/api/entities/${mine.id}`)).status).toBe(200);
    expect((await client.get(`/api/entities/${other.id}`)).status).toBe(404);
    const ids = (await client.get('/api/entities?pageSize=100')).body.items.map((e: any) => e.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(other.id);
    expect((await client.post('/api/entities', mk())).status).toBe(403);
  });

  it('filters and paginates server-side', async () => {
    const m = await t.as('ent-manager');
    const tag = uniq('FIND');
    for (let i = 0; i < 3; i++) await m.post('/api/entities', mk({ name: `${tag} entity ${i}` }));
    const p1 = await m.get(`/api/entities?q=${tag}&pageSize=2&page=1&sort=name`);
    expect(p1.body.total).toBe(3);
    expect(p1.body.items).toHaveLength(2);
    expect((await m.get(`/api/entities?q=${tag}&pageSize=2&page=2`)).body.items).toHaveLength(1);
    expect((await m.get('/api/entities?pageSize=1000')).status).toBe(400); // unbounded queries are rejected
    expect((await m.get(`/api/entities?q=${encodeURIComponent("'; DROP TABLE users; --")}`)).status).toBe(
      200,
    ); // parameterised
  });
});

async function xlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Auditable Entity');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('import / export', () => {
  const header = [
    'No.',
    'Auditable Entity Owner',
    'Segment/Group Business Unit',
    'Division / Department Function',
    'Auditable Entity',
    'Related \nDepartment/Unit',
    'Auditable Entity Description/\nBackground Information',
    'Key IT Application',
    'Key Product and Service',
    'Key Regulation',
    'Key Strategy/ Project/ Initiative',
    'Other key significant i.e.,  Minute of BOD meeting',
  ];

  it('previews with row-level validation, commits valid rows and reports rejected ones', async () => {
    const m = await t.as('ent-manager');
    const tag = uniq('IMP');
    const existing = (await m.post('/api/entities', mk({ name: `${tag} Existing` }))).body;
    const buf = await xlsx([
      ['Audit Universe 2027 (dummy)'],
      header,
      [
        1,
        'Owner X',
        'Fictional BU',
        'Fictional Dept',
        `${tag} New Product`,
        '- Sales\n- Operations',
        'desc',
        '- App A\n- App B',
        '1. Flow\n2. Other',
        'Reg 1\nReg 2',
        '',
        '',
      ],
      [2, '', 'Fictional BU', '', '', '', '', '', '', '', '', ''], // missing name → skipped as empty-name row? name required → rejected
      [3, 'Owner Y', '', '', existing.name, '', '', '', '', '', '', ''], // duplicate
    ]);
    const prev = await m.post('/api/entities/import/preview').attach('file', buf, 'universe.xlsx');
    expect(prev.status).toBe(200);
    const byStatus = (s: string) => prev.body.rows.filter((r: any) => r.status === s);
    expect(byStatus('WARNING')).toHaveLength(1); // new departments will be created
    expect(byStatus('DUPLICATE')).toHaveLength(1);
    expect(prev.body.rows[0].data.keyItApplications).toEqual(['App A', 'App B']);
    expect(prev.body.rows[0].data.keyProductsServices).toEqual(['Flow', 'Other']);
    const commit = await m.post(`/api/entities/import/${prev.body.jobId}/commit`);
    expect(commit.status).toBe(200);
    expect(commit.body.created).toBe(1);
    expect((await m.post(`/api/entities/import/${prev.body.jobId}/commit`)).status).toBe(409);
    const errs = await m.get(`/api/entities/import/${prev.body.jobId}/errors.csv`);
    expect(errs.text).toContain('DUPLICATE');
    const found = await m.get(`/api/entities?q=${tag} New`);
    expect(found.body.items[0].key_regulations).toEqual(['Reg 1', 'Reg 2']);
    expect(found.body.items[0].code).toMatch(/^AE-\d+$/);
  });

  it('rejects wrong file types and spoofed xlsx', async () => {
    const m = await t.as('ent-manager');
    expect(
      (await m.post('/api/entities/import/preview').attach('file', Buffer.from('MZ binary'), 'evil.exe'))
        .status,
    ).toBe(400);
    expect(
      (await m.post('/api/entities/import/preview').attach('file', Buffer.from('not a zip'), 'fake.xlsx'))
        .status,
    ).toBe(400);
    expect((await m.post('/api/entities/import/preview')).status).toBe(400);
  });

  it('imports CSV', async () => {
    const m = await t.as('ent-manager');
    const tag = uniq('CSV');
    const csv = `Code,Name,Classification\n${tag}-1,${tag} One,CONFIDENTIAL\n${tag}-2,,INTERNAL\n${tag}-3,${tag} Three,BOGUS\n`;
    const prev = await m.post('/api/entities/import/preview').attach('file', Buffer.from(csv), 'x.csv');
    expect(prev.body.summary).toMatchObject({ total: 3, rejected: 2 }); // blank name + invalid classification
    expect(prev.body.summary.valid).toBe(1);
  });

  it('exports csv/xlsx within visibility, neutralises formulas and logs the export', async () => {
    const m = await t.as('ent-manager');
    const tag = uniq('EXP');
    await m.post('/api/entities', mk({ name: `=HYPERLINK("http://evil","${tag}")` }));
    const csv = await m.get('/api/entities/export?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(`"'=HYPERLINK`);
    const x = await m
      .get('/api/entities/export?format=xlsx')
      .buffer(true)
      .parse((res, cb) => {
        const d: Buffer[] = [];
        res.on('data', (c) => d.push(c));
        res.on('end', () => cb(null, Buffer.concat(d)));
      });
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    expect(wb.worksheets[0]!.rowCount).toBeGreaterThan(1);
    const ev = await t.db.query(
      `SELECT metadata FROM audit_events WHERE action='ENTITIES_EXPORTED' AND actor_user_id=$1`,
      [m.userId],
    );
    expect(ev.length).toBe(2);
    // exports respect resource-level visibility and permission
    const aud = await t.as('ent-auditor');
    expect((await aud.get('/api/entities/export?format=csv')).status).toBe(403);
    void tag;
  });
});
