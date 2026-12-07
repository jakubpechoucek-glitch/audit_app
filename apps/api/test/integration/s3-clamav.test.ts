import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';
import { ClamAvScanner } from '../../src/attachments/scanner';
import { S3Storage } from '../../src/attachments/storage';

// Real services, supplied by CI (see .github/workflows/ci.yml):
//   INTEGRATION_S3_ENDPOINT=http://localhost:9000  (MinIO, minioadmin/minioadmin)
//   INTEGRATION_CLAMAV_HOST=localhost  INTEGRATION_CLAMAV_PORT=3310
const S3 = process.env.INTEGRATION_S3_ENDPOINT;
const CLAM = process.env.INTEGRATION_CLAMAV_HOST;
const EICAR = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');

describe.skipIf(!S3)('S3 / MinIO storage adapter (real service)', () => {
  const bucket = `it-${randomUUID().slice(0, 8)}`;
  let storage: S3Storage;
  beforeAll(async () => {
    const creds = { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' };
    const c = new S3Client({ region: 'us-east-1', endpoint: S3, forcePathStyle: true, credentials: creds });
    try {
      await c.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      await c.send(new CreateBucketCommand({ Bucket: bucket }));
    }
    storage = new S3Storage({
      S3_REGION: 'us-east-1',
      S3_ENDPOINT: S3,
      S3_FORCE_PATH_STYLE: true,
      S3_ACCESS_KEY_ID: creds.accessKeyId,
      S3_SECRET_ACCESS_KEY: creds.secretAccessKey,
      S3_BUCKET: bucket,
      S3_SSE: 'none',
    } as any);
  });

  it('round-trips bytes with integrity (SHA-256 identical)', async () => {
    const body = Buffer.from(`fictional evidence ${randomUUID()}`);
    const key = `evidence/${randomUUID()}/v1`;
    await storage.put(key, body, 'application/pdf');
    const back = await storage.get(key);
    expect(createHash('sha256').update(back).digest('hex')).toBe(
      createHash('sha256').update(body).digest('hex'),
    );
  });

  it('delete removes the object and a missing object fails loudly', async () => {
    const key = `evidence/${randomUUID()}/v1`;
    await storage.put(key, Buffer.from('x'), 'text/plain');
    await storage.delete(key);
    await expect(storage.get(key)).rejects.toThrow();
  });

  it('rejects keys that could escape the prefix', async () => {
    await expect(storage.put('../etc/passwd', Buffer.from('x'), 'text/plain')).rejects.toThrow(
      /Invalid storage key/,
    );
    await expect(storage.get('a//b')).rejects.toThrow(/Invalid storage key/);
  });
});

describe('ClamAV scanner failure handling (no service needed)', () => {
  it('never reports CLEAN when the scanner is unreachable', async () => {
    const r = await new ClamAvScanner('127.0.0.1', 1).scan(Buffer.from('hello'));
    expect(r.status).toBe('ERROR');
  });
});

describe.skipIf(!CLAM)('ClamAV scanner (real clamd)', () => {
  const scanner = () => new ClamAvScanner(CLAM!, Number(process.env.INTEGRATION_CLAMAV_PORT ?? 3310));
  it('flags the EICAR test file', async () => {
    const r = await scanner().scan(EICAR);
    expect(r.status).toBe('QUARANTINED');
    expect(r.signature).toMatch(/EICAR/i);
  });
  it('passes ordinary content, including a payload larger than one INSTREAM chunk', async () => {
    const r = await scanner().scan(Buffer.alloc(300 * 1024, 'a'));
    expect(r.status).toBe('CLEAN');
  });
});
