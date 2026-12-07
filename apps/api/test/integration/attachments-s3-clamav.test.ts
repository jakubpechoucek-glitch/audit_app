import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';

// Whole upload → scan → store → download flow through the HTTP API with the production adapters
// (S3 storage + ClamAV). Needs INTEGRATION_S3_ENDPOINT and INTEGRATION_CLAMAV_HOST (provided by CI).
const S3 = process.env.INTEGRATION_S3_ENDPOINT;
const CLAM = process.env.INTEGRATION_CLAMAV_HOST;
const enabled = !!S3 && !!CLAM;
const pdf = Buffer.from('%PDF-1.4\nfictional evidence content for the S3 + ClamAV flow\n%%EOF');
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

describe.skipIf(!enabled)('attachments through the API with S3 storage and ClamAV', () => {
  let t: import('./../helpers').TestApp;
  let c: import('./../helpers').Client;
  let entityId: string;
  const bucket = `it-api-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    const creds = { accessKeyId: 'dev-key', secretAccessKey: 'dev-secret' };
    const s3 = new S3Client({ region: 'us-east-1', endpoint: S3, forcePathStyle: true, credentials: creds });
    try {
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    }
    // adapters are chosen from the environment when the app is created
    Object.assign(process.env, {
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: S3,
      S3_BUCKET: bucket,
      S3_ACCESS_KEY_ID: creds.accessKeyId,
      S3_SECRET_ACCESS_KEY: creds.secretAccessKey,
      S3_SSE: 'none',
      S3_FORCE_PATH_STYLE: 'true',
      SCANNER_DRIVER: 'clamav',
      CLAMAV_HOST: CLAM,
      CLAMAV_PORT: process.env.INTEGRATION_CLAMAV_PORT ?? '3310',
    });
    const { TestApp, uniq } = await import('../helpers');
    t = await TestApp.create();
    await t.user('s3-head', ['HEAD_OF_IA']);
    c = await t.as('s3-head');
    entityId = (
      await c.post('/api/entities', {
        code: uniq('S3'),
        name: `Fictional S3 Unit ${uniq('E')}`,
        classification: 'INTERNAL',
      })
    ).body.id;
  });
  afterAll(() => t?.close());

  const upload = (buf: Buffer, name: string, mime: string) =>
    c
      .post('/api/attachments')
      .field('linkedType', 'ENTITY')
      .field('linkedId', entityId)
      .field('classification', 'INTERNAL')
      .attach('file', buf, { filename: name, contentType: mime });

  it('clean file: scanned by ClamAV, stored in S3, downloadable with matching bytes', async () => {
    const r = await upload(pdf, 'evidence.pdf', 'application/pdf');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      scanStatus: 'CLEAN',
      sha256: createHash('sha256').update(pdf).digest('hex'),
    });
    const scan = await t.db.one(`SELECT scanner FROM malware_scan_results ORDER BY scanned_at DESC LIMIT 1`);
    expect(scan.scanner).toBe('clamav');
    const u = await c.post(`/api/attachments/${r.body.id}/download-url`);
    const dl = await c
      .get(u.body.url)
      .buffer(true)
      .parse((res, cb) => {
        const d: Buffer[] = [];
        res.on('data', (x: Buffer) => d.push(x));
        res.on('end', () => cb(null, Buffer.concat(d)));
      });
    expect(dl.status).toBe(200);
    expect(Buffer.compare(dl.body, pdf)).toBe(0);
  });

  it('infected file: quarantined by ClamAV and never downloadable', async () => {
    const r = await upload(Buffer.from(EICAR), 'bad.txt', 'text/plain');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ scanStatus: 'QUARANTINED', quarantined: true });
    expect((await c.post(`/api/attachments/${r.body.id}/download-url`)).body.error.code).toBe(
      'ATTACHMENT_NOT_CLEAN',
    );
  });
});
