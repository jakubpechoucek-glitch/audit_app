import 'reflect-metadata';
import { SwaggerModule } from '@nestjs/swagger';
import { buildOpenApi, createApp } from './bootstrap';
import { getEnv } from './common/env';
import { startTelemetry } from './telemetry';

async function main() {
  const env = getEnv();
  startTelemetry(env);
  const app = await createApp();
  if (env.APP_ENV !== 'production') SwaggerModule.setup('api/docs', app, buildOpenApi(app));
  await app.listen(env.PORT, '0.0.0.0');
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'info',
      msg: `API listening on :${env.PORT}`,
      authMode: env.AUTH_MODE,
      env: env.APP_ENV,
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
