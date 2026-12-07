// Test environment (DEV/TEST-ONLY values; no real secrets).
process.env.APP_ENV = 'test';
process.env.AUTH_MODE = 'dev';
process.env.DATABASE_URL ??= 'postgres://audit_app:app_dev_pw@localhost:5432/audit_test';
process.env.MIGRATION_DATABASE_URL ??= 'postgres://audit_migrator:migrator_dev_pw@localhost:5432/audit_test';
process.env.SESSION_SECRET ??= 'test-session-secret-0123456789abcdef0123456789';
process.env.STORAGE_DRIVER ??= 'fs';
process.env.FS_STORAGE_PATH ??= '/tmp/audit-test-storage';
process.env.WEB_ORIGIN ??= 'http://localhost:3000';
process.env.RATE_LIMIT_PER_MINUTE ??= '100000';
process.env.AUTH_RATE_LIMIT_PER_MINUTE ??= '100000';
process.env.LOG_LEVEL ??= 'error';
