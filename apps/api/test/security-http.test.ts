import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

// Limits are read when the modules are first loaded, so set them before importing the app.
process.env.RATE_LIMIT_PER_MINUTE = '15';
process.env.AUTH_RATE_LIMIT_PER_MINUTE = '4';

let t: import('./helpers').TestApp;
beforeAll(async () => {
  const { TestApp } = await import('./helpers');
  t = await TestApp.create();
});
afterAll(() => t.close());

describe('HTTP security headers', () => {
  it('sets hardened headers and hides the framework', async () => {
    const r = await request(t.server).get('/api/health/live');
    expect(r.status).toBe(200);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['strict-transport-security']).toBeUndefined(); // only enabled when APP_ENV=production
  });

  it('only echoes CORS credentials for configured web origins', async () => {
    const ok = await request(t.server).get('/api/health/live').set('Origin', 'http://localhost:3000');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await request(t.server).get('/api/health/live').set('Origin', 'https://evil.example.invalid');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects oversized JSON bodies', async () => {
    const big = { email: 'x'.repeat(2 * 1024 * 1024) };
    const r = await request(t.server).post('/api/auth/dev/login').send(big);
    expect(r.status).toBe(413);
  });
});

describe('rate limiting', () => {
  it('stricter limit on sign-in routes returns 429 RATE_LIMITED', async () => {
    const codes: number[] = [];
    let last: any;
    for (let i = 0; i < 8; i++) {
      last = await request(t.server).post('/api/auth/dev/login').send({ email: 'nobody@example.invalid' });
      codes.push(last.status);
    }
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
    expect(codes.slice(0, 3).every((c) => c !== 429)).toBe(true);
    const limited = codes.indexOf(429);
    expect(limited).toBeLessThanOrEqual(5); // limit is 4 per minute
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });

  it('global limit applies to ordinary routes', async () => {
    let limited = 0;
    for (let i = 0; i < 25; i++) {
      const r = await request(t.server).get('/api/auth/config'); // health probes are deliberately exempt
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
  });
});
