// Copies docs/guides (markdown + screenshots) into apps/web/public/guides so the app can serve them.
import { cpSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'docs/guides');
const dst = resolve(root, 'apps/web/public/guides');
if (!existsSync(src)) {
  console.warn('sync-guides: docs/guides not found, skipping');
  process.exit(0);
}
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log('sync-guides: copied to', dst);
