import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { getEnv } from './common/env';
import { JsonLogger } from './common/logger';

export async function createApp(opts: { logger?: boolean } = {}): Promise<NestExpressApplication> {
  const env = getEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    logger: opts.logger === false ? false : undefined,
  });
  if (opts.logger !== false) app.useLogger(new JsonLogger(env.LOG_LEVEL));
  app.setGlobalPrefix('api', { exclude: [] });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: `${env.MAX_BODY_KB}kb` });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
      hsts: env.APP_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(cookieParser());
  // Strict CORS allowlist (credentials allowed only for configured web origins).
  app.enableCors({
    origin: (origin, cb) => cb(null, !origin || env.WEB_ORIGIN.includes(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'x-csrf-token', 'idempotency-key', 'x-request-id'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
  return app;
}

export function buildOpenApi(app: NestExpressApplication) {
  const cfg = new DocumentBuilder()
    .setTitle('Internal Audit Management Platform API')
    .setDescription(
      'Phase 1: Annual Risk-Based Audit Planning. Cookie session auth (ia_session) + X-CSRF-Token for state-changing requests.',
    )
    .setVersion('0.1.0')
    .addCookieAuth('ia_session')
    .build();
  return SwaggerModule.createDocument(app, cfg);
}
