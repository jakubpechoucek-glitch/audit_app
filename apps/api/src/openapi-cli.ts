import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildOpenApi, createApp } from './bootstrap';

// Generates docs/openapi.json from the live controller metadata (no database access needed for generation).
createApp({ logger: false })
  .then(async (app) => {
    await app.init();
    const out = resolve(__dirname, '../../../docs/openapi.json');
    writeFileSync(out, JSON.stringify(buildOpenApi(app), null, 2) + '\n');
    console.log(`OpenAPI written to ${out}`);
    await app.close();
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
