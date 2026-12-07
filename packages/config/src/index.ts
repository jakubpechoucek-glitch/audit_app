import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
const csv = z.string().transform((s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
);

export const FEATURE_MODULES = [
  'engagement-planning',
  'pre-audit-analysis',
  'rara-msii',
  'risk-control-matrix',
  'audit-program-guide',
  'tod-toe',
  'sampling',
  'working-papers',
  'findings-issue-log',
  'reports',
  'management-action-plans',
  'audit-closure',
  'issue-monitoring',
  'validation-revalidation',
  'continuous-auditing',
  'knowledge-repository',
  'ai-assistant',
] as const;

export const INTEGRATIONS = [
  'sharepoint',
  'databricks',
  'data-warehouse',
  'teams-outlook',
  'power-bi',
  'legacy-audit-import',
] as const;

const DEV_SECRET_MARKER = 'dev-only';

export const envSchema = z
  .object({
    APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4000),
    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().optional(),
    REDIS_URL: z.string().optional(),
    QUEUE_DRIVER: z.enum(['inline', 'bullmq']).default('inline'),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    SESSION_TTL_MINUTES: z.coerce.number().int().positive().default(480),
    AUTH_MODE: z.enum(['dev', 'oidc']).default('oidc'),
    OIDC_ISSUER: z.string().optional(),
    OIDC_CLIENT_ID: z.string().optional(),
    OIDC_CLIENT_SECRET: z.string().optional(),
    OIDC_REDIRECT_URI: z.string().optional(),
    WEB_ORIGIN: csv.default('http://localhost:3000'),
    COOKIE_SECURE: bool.optional(),
    DEFAULT_TIMEZONE: z.string().default('Asia/Manila'),
    STORAGE_DRIVER: z.enum(['fs', 's3']).default('fs'),
    FS_STORAGE_PATH: z.string().default('./storage'),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().default('audit-evidence'),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    // Server-side encryption header. AWS S3: AES256 or aws:kms. Local S3 stand-ins and MinIO without a KMS reject it: use none.
    S3_SSE: z.enum(['none', 'AES256', 'aws:kms']).default('AES256'),
    S3_FORCE_PATH_STYLE: bool.default('true'),
    MAX_UPLOAD_MB: z.coerce.number().positive().default(25),
    ALLOWED_UPLOAD_MIME: csv.default(
      'application/pdf,image/png,image/jpeg,text/plain,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ),
    SCANNER_DRIVER: z.enum(['builtin', 'clamav']).default('builtin'),
    CLAMAV_HOST: z.string().default('localhost'),
    CLAMAV_PORT: z.coerce.number().default(3310),
    DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(120),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
    MAX_BODY_KB: z.coerce.number().int().positive().default(1024),
    ENABLED_MODULES: csv.default(''),
    ENABLED_INTEGRATIONS: csv.default(''),
    AI_PROVIDER: z.enum(['none', 'mock']).default('none'),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((e, ctx) => {
    const add = (message: string, path: string) => ctx.addIssue({ code: 'custom', message, path: [path] });
    if (e.AUTH_MODE === 'dev' && !['development', 'test'].includes(e.APP_ENV))
      add('AUTH_MODE=dev is only permitted when APP_ENV is development or test', 'AUTH_MODE');
    if (e.APP_ENV === 'production') {
      if (e.SESSION_SECRET.includes(DEV_SECRET_MARKER))
        add('SESSION_SECRET looks like a development secret', 'SESSION_SECRET');
      if (e.AI_PROVIDER === 'mock') add('Mock AI provider is not allowed in production', 'AI_PROVIDER');
    }
    if (e.AUTH_MODE === 'oidc') {
      for (const k of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_REDIRECT_URI'] as const)
        if (!e[k]) add(`${k} is required when AUTH_MODE=oidc`, k);
    }
    if (e.STORAGE_DRIVER === 's3' && (!e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY))
      add('S3 credentials are required when STORAGE_DRIVER=s3', 'S3_ACCESS_KEY_ID');
    if (e.QUEUE_DRIVER === 'bullmq' && !e.REDIS_URL)
      add('REDIS_URL is required when QUEUE_DRIVER=bullmq', 'REDIS_URL');
    if (e.APP_ENV === 'production' && e.STORAGE_DRIVER === 'fs')
      add('Filesystem storage is not allowed in production; use an approved object store', 'STORAGE_DRIVER');
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${msg}`);
  }
  return parsed.data;
}

export const isProduction = (e: Env) => e.APP_ENV === 'production';
