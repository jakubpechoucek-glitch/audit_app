import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { Client, TestApp, uniq } from './helpers';
import { sanitizeFilename, sniffMatches } from '../src/attachments/file-type';
import { BuiltinScanner } from '../src/attachments/scanner';
import { FsStorage } from '../src/attachments/storage';

let t: TestApp;
let auditor: Client, other: Client, manager: Client, viewer: Client, admin: Client, head: Client;
let entityId: string, restrictedId: string;
const pdf = Buffer.from('%PDF-1.4\nfictional evidence content\n%%EOF');
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const up = (
  c: Client,
  buf: Buffer,
  name: string,
  mime: string,
  linkedId = entityId,
  extra: Record<string, string> = {},
) =>
  c
    .post('/api/attachments')
    .field('linkedType', 'ENTITY')
    .field('linkedId', linkedId)
    .field('classification', extra.classification ?? 'INTERNAL')
    .attach('file', buf, { filename: name, contentType: mime });

beforeAll(async () => {
  t = await TestApp.create();
  const d1 = await t.db.one(
    `INSERT INTO departments (code, name) VALUES ($1,'Fictional Dept A') RETURNING id`,
    [uniq('DA')],
  );
  const d2 = await t.db.one(
    `INSERT INTO departments (code, name) VALUES ($1,'Fictional Dept B') RETURNING id`,
    [uniq('DB')],
  );
  await t.user('at-auditor', ['AUDITOR'], { departmentId: d1.id });
  await t.user('at-other', ['AUDITOR'], { departmentId: d2.id });
  await t.user('at-manager', ['AUDIT_MANAGER']);
  await t.user('at-viewer', ['AUDIT_COMMITTEE_VIEWER']);
  await t.user('at-admin', ['SYSTEM_ADMIN']);
  await t.user('at-head', ['HEAD_OF_IA']);
  [auditor, other, manager, viewer, admin, head] = await Promise.all(
    ['at-auditor', 'at-other', 'at-manager', 'at-viewer', 'at-admin', 'at-head'].map((n) => t.as(n)),
  );
  entityId = (
    await manager.post('/api/entities', {
      code: uniq('AT'),
      name: `Fictional Evidence Unit ${uniq('E')}`,
      classification: 'INTERNAL',
    })
  ).body.id;
  restrictedId = (
    await head.post('/api/entities', {
      code: uniq('AR'),
      name: `Fictional Restricted Unit ${uniq('R')}`,
      classification: 'RESTRICTED',
    })
  ).body.id;
});
afterAll(() => t.close());

describe('attachment helpers', () => {
  it('sanitises file names and sniffs content', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\x\\report<1>.pdf')).toBe('report_1_.pdf');
    expect(sanitizeFilename('...')).toBe('file');
    expect(sniffMatches('application/pdf', pdf)).toBe(true);
    expect(sniffMatches('application/pdf', Buffer.from('MZ\x90\x00'))).toBe(false);
    expect(sniffMatches('text/plain', Buffer.from([65, 0, 66]))).toBe(false);
    expect(sniffMatches('application/zip', Buffer.from('PK\x03\x04'))).toBe(false);
  });
  it('builtin scanner detects EICAR; fs storage refuses path traversal', async () => {
    expect((await new BuiltinScanner().scan(Buffer.from(EICAR))).status).toBe('QUARANTINED');
    expect((await new BuiltinScanner().scan(pdf)).status).toBe('CLEAN');
    const s = new FsStorage('/tmp/audit-storage-unit');
    await expect(s.put('../escape', Buffer.from('x'), 'text/plain')).rejects.toThrow();
    await expect(s.get('/etc/passwd')).rejects.toThrow();
  });
});

describe('attachments', () => {
  let att: any;

  it('uploads evidence, stores the SHA-256, scans it and audits the upload', async () => {
    const r = await up(auditor, pdf, 'Evidence 1.pdf', 'application/pdf');
    expect(r.status).toBe(201);
    att = r.body;
    expect(att).toMatchObject({
      scanStatus: 'CLEAN',
      sha256: createHash('sha256').update(pdf).digest('hex'),
      versionNo: 1,
    });
    const list = (await auditor.get(`/api/attachments?linkedType=ENTITY&linkedId=${entityId}`)).body;
    expect(list).toHaveLength(1);
    expect(list[0].storage_key).toBeUndefined();
    const ev = await t.db.query(`SELECT action, after_json FROM audit_events WHERE entity_id=$1`, [att.id]);
    expect(ev[0]).toMatchObject({ action: 'ATTACHMENT_UPLOADED' });
    expect(await t.db.query('SELECT 1 FROM malware_scan_results')).not.toHaveLength(0);
  });

  it('rejects disallowed types, content mismatches, empty files and users without upload permission', async () => {
    expect(
      (await up(auditor, Buffer.from('MZ binary'), 'a.exe', 'application/x-msdownload')).body.error.code,
    ).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(
      (await up(auditor, Buffer.from('not really a pdf'), 'fake.pdf', 'application/pdf')).body.error.code,
    ).toBe('FILE_CONTENT_MISMATCH');
    expect((await up(auditor, Buffer.alloc(0), 'e.txt', 'text/plain')).status).toBe(400);
    expect((await up(viewer, pdf, 'v.pdf', 'application/pdf')).status).toBe(403);
    expect(
      (
        await auditor
          .post('/api/attachments')
          .attach('file', pdf, { filename: 'x.pdf', contentType: 'application/pdf' })
      ).status,
    ).toBe(400);
  });

  it('quarantines infected files: recorded, never downloadable', async () => {
    const r = await up(auditor, Buffer.from(EICAR), 'bad.txt', 'text/plain');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ scanStatus: 'QUARANTINED', quarantined: true });
    const row = await t.db.one('SELECT storage_key, scan_status FROM attachments WHERE id=$1', [r.body.id]);
    expect(row.storage_key.startsWith('quarantine/')).toBe(true);
    expect((await auditor.post(`/api/attachments/${r.body.id}/download-url`)).body.error.code).toBe(
      'ATTACHMENT_NOT_CLEAN',
    );
    expect(
      (
        await t.db.query(
          `SELECT 1 FROM audit_events WHERE action='ATTACHMENT_QUARANTINED' AND entity_id=$1`,
          [r.body.id],
        )
      ).length,
    ).toBe(1);
  });

  it('issues short-lived user-bound URLs; authz is re-checked and every download is logged', async () => {
    const u = await auditor.post(`/api/attachments/${att.id}/download-url`);
    expect(u.status).toBe(200);
    const ok = await auditor
      .get(u.body.url)
      .buffer(true)
      .parse((res, cb) => {
        const d: Buffer[] = [];
        res.on('data', (c: Buffer) => d.push(c));
        res.on('end', () => cb(null, Buffer.concat(d)));
      });
    expect(ok.status).toBe(200);
    expect(Buffer.compare(ok.body, pdf)).toBe(0);
    expect(ok.headers['content-disposition']).toContain('Evidence 1.pdf');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    // somebody else using the same URL is refused
    expect((await manager.get(u.body.url)).body.error.code).toBe('DOWNLOAD_LINK_INVALID');
    // tampered signature / expiry
    expect((await auditor.get(u.body.url.replace(/sig=.{6}/, 'sig=AAAAAA'))).status).toBe(403);
    expect((await auditor.get(u.body.url.replace(/exp=\d+/, 'exp=1'))).status).toBe(403);
    expect(
      (
        await t.db.query(`SELECT 1 FROM audit_events WHERE action='ATTACHMENT_DOWNLOADED' AND entity_id=$1`, [
          att.id,
        ])
      ).length,
    ).toBe(1);
  });

  it('detects tampering of stored files', async () => {
    const r = await up(auditor, Buffer.from('%PDF-1.4 tamper test'), 'tamper.pdf', 'application/pdf');
    const row = await t.db.one('SELECT storage_key FROM attachments WHERE id=$1', [r.body.id]);
    const { FsStorage: F } = await import('../src/attachments/storage');
    await new F(process.env.FS_STORAGE_PATH!).put(
      row.storage_key,
      Buffer.from('%PDF-1.4 tampered!'),
      'application/pdf',
    );
    const u = await auditor.post(`/api/attachments/${r.body.id}/download-url`);
    const d = await auditor.get(u.body.url);
    expect(d.status).toBe(500);
    expect(d.body.error.code).toBe('INTEGRITY_FAILURE');
    expect(
      (
        await t.db.query(
          `SELECT 1 FROM audit_events WHERE action='ATTACHMENT_INTEGRITY_FAILURE' AND entity_id=$1`,
          [r.body.id],
        )
      ).length,
    ).toBe(1);
  });

  it('restricted entities: no upload, list or download for unauthorised users; no existence leak', async () => {
    expect((await up(other, pdf, 'x.pdf', 'application/pdf', restrictedId)).status).toBe(404);
    const ok = await up(head, pdf, 'restricted.pdf', 'application/pdf', restrictedId, {
      classification: 'RESTRICTED',
    });
    expect(ok.status).toBe(201);
    expect((await other.get(`/api/attachments?linkedType=ENTITY&linkedId=${restrictedId}`)).status).toBe(404);
    expect((await other.post(`/api/attachments/${ok.body.id}/download-url`)).status).toBe(404);
    // a RESTRICTED file attached to an INTERNAL entity is still hidden from users lacking the permission
    const hidden = await up(head, Buffer.from('%PDF-1.4 secret'), 'secret.pdf', 'application/pdf', entityId, {
      classification: 'RESTRICTED',
    });
    expect(
      (await auditor.get(`/api/attachments?linkedType=ENTITY&linkedId=${entityId}`)).body.map(
        (x: any) => x.id,
      ),
    ).not.toContain(hidden.body.id);
    expect((await auditor.post(`/api/attachments/${hidden.body.id}/download-url`)).status).toBe(404);
    // system admin has no audit-content access
    expect((await admin.post(`/api/attachments/${att.id}/download-url`)).status).toBe(403);
    expect(
      (
        await t.db.query(`SELECT 1 FROM audit_events WHERE action='AUTHZ_DENIED' AND entity_id=$1`, [
          ok.body.id,
        ])
      ).length,
    ).toBeGreaterThan(0);
  });

  it('keeps version history and soft-deletes with a reason', async () => {
    const v2 = await auditor
      .post(`/api/attachments/${att.id}/versions`)
      .attach('file', Buffer.from('%PDF-1.4 second version'), {
        filename: 'Evidence 1 v2.pdf',
        contentType: 'application/pdf',
      });
    expect(v2.body.versionNo).toBe(2);
    expect(
      (await auditor.get(`/api/attachments/${att.id}/versions`)).body.map((v: any) => v.version_no),
    ).toEqual([2, 1]);
    expect((await other.del(`/api/attachments/${att.id}`, { reason: 'not mine' })).status).toBe(403);
    expect((await auditor.del(`/api/attachments/${att.id}`, {})).status).toBe(400);
    expect(
      (await auditor.del(`/api/attachments/${att.id}`, { reason: 'Uploaded to the wrong record' })).status,
    ).toBe(200);
    expect(
      (await auditor.get(`/api/attachments?linkedType=ENTITY&linkedId=${entityId}`)).body.map(
        (x: any) => x.id,
      ),
    ).not.toContain(att.id);
    expect(
      (
        await t.db.query(`SELECT 1 FROM audit_events WHERE action='ATTACHMENT_REMOVED' AND entity_id=$1`, [
          att.id,
        ])
      ).length,
    ).toBe(1);
    expect(
      (await t.db.one('SELECT count(*)::int AS n FROM attachment_versions WHERE attachment_id=$1', [att.id]))
        .n,
    ).toBe(2); // evidence is retained
  });
});
