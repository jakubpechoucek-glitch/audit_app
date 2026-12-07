import { defineConfig } from '@playwright/test';
import path from 'node:path';

const API = 'http://localhost:4000';
const WEB = 'http://localhost:3010';
const dbPw = process.env.APP_DB_PASSWORD ?? 'app_dev_pw';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: [
    {
      // Requires `pnpm build` and `bash scripts/e2e-prepare.sh` first.
      command: 'node ../api/dist/main.js',
      cwd: __dirname, // also correct when another config (e.g. guides/) reuses this one
      url: `${API}/api/health/ready`,
      reuseExistingServer: false, // must run against the audit_e2e database
      timeout: 60_000,
      env: {
        APP_ENV: 'test',
        AUTH_MODE: 'dev',
        PORT: '4000',
        LOG_LEVEL: 'error',
        DATABASE_URL: `postgres://audit_app:${dbPw}@localhost:5432/audit_e2e`,
        SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123456789',
        WEB_ORIGIN: WEB,
        MIGRATIONS_DIR: path.resolve(__dirname, '../../infra/migrations'),
        FS_STORAGE_PATH: '/tmp/audit-e2e-storage',
        RATE_LIMIT_PER_MINUTE: '100000',
        AUTH_RATE_LIMIT_PER_MINUTE: '100000',
      },
    },
    {
      command: 'pnpm exec next start -p 3010',
      cwd: __dirname,
      url: `${WEB}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { API_URL: API }, // note: next.config rewrites are fixed at build time; the default build already targets :4000
    },
  ],
});
