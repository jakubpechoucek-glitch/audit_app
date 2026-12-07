import 'reflect-metadata';
import { loadEnv } from '@audit/config';
import { createApp } from '../bootstrap';
import { DbService, asQueryable } from './db.service';
import { seedReference } from './seed-reference';
import { seedDemo } from './seed-demo';

async function main() {
  const env = loadEnv();
  const withDemo = !process.argv.includes('--reference-only');
  if (withDemo && (!['development', 'test'].includes(env.APP_ENV) || env.AUTH_MODE !== 'dev')) {
    throw new Error(
      'Demo data is for development/test only (APP_ENV=development|test and AUTH_MODE=dev). Use --reference-only for production reference data.',
    );
  }
  const app = await createApp({ logger: false });
  await app.init();
  const db = app.get(DbService);
  await seedReference(asQueryable(db));
  console.log('Reference data seeded (permissions, roles, 14 risk categories, workflows, settings).');
  if (withDemo) await seedDemo(app);
  await app.close();
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
