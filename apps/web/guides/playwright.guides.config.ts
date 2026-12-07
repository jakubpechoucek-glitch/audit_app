import base from '../playwright.config';
import { defineConfig } from '@playwright/test';

// Captures the screenshots used in docs/guides (fictional demo data only). Run: pnpm --filter @audit/web guides:capture
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: /capture\.spec\.ts/,
  timeout: 180_000,
  retries: 0,
  use: { ...base.use, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, screenshot: 'off' },
});
