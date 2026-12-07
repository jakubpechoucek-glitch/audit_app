import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Env } from '@audit/config';

/** Object storage abstraction. Keys are server-generated (never user input). */
export interface StorageAdapter {
  put(key: string, body: Buffer, contentType: string): Promise<{ versionId?: string }>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9][a-z0-9/_.-]{0,200}$/i;
function assertKey(key: string) {
  if (!KEY_RE.test(key) || key.includes('..') || key.includes('//')) throw new Error('Invalid storage key');
}

export class FsStorage implements StorageAdapter {
  private readonly root: string;
  constructor(root: string) {
    this.root = path.resolve(root);
  }
  private file(key: string) {
    assertKey(key);
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return p;
  }
  async put(key: string, body: Buffer, _contentType?: string) {
    const f = this.file(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, body, { mode: 0o600 });
    return {};
  }
  async get(key: string) {
    return fs.readFile(this.file(key));
  }
  async delete(key: string) {
    await fs.rm(this.file(key), { force: true });
  }
}

export class S3Storage implements StorageAdapter {
  private readonly client: S3Client;
  constructor(private readonly env: Env) {
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: env.S3_ACCESS_KEY_ID
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY! }
        : undefined,
    });
  }
  async put(key: string, body: Buffer, contentType: string) {
    assertKey(key);
    const r = await this.client.send(
      new PutObjectCommand({
        Bucket: this.env.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        ...(this.env.S3_SSE && this.env.S3_SSE !== 'none' ? { ServerSideEncryption: this.env.S3_SSE } : {}),
      }),
    );
    return { versionId: r.VersionId };
  }
  async get(key: string) {
    assertKey(key);
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async delete(key: string) {
    assertKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
  }
}

export const STORAGE = Symbol('STORAGE');
export const createStorage = (env: Env): StorageAdapter =>
  env.STORAGE_DRIVER === 's3' ? new S3Storage(env) : new FsStorage(env.FS_STORAGE_PATH);
