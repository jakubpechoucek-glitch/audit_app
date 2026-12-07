import { expect, test } from '@playwright/test';
import { signInAs } from './helpers';

test.describe('web security headers', () => {
  test('pages are served with a CSP, frame and sniffing protection', async ({ request }) => {
    const r = await request.get('/login');
    const h = r.headers();
    expect(h['content-security-policy']).toContain("default-src 'self'");
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['content-security-policy']).toContain("object-src 'none'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-powered-by']).toBeUndefined();
  });
});

test.describe('access and navigation', () => {
  test('unauthenticated users are sent to sign-in; dev banner is shown', async ({ page }) => {
    await page.goto('/cycles');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText('DEVELOPMENT IDENTITY PROVIDER – NOT FOR PRODUCTION').first()).toBeVisible();
  });

  test('Head of Internal Audit sees the dashboard and the demo-rules warning', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('DEMO Cycle 2026').first()).toBeVisible();
    await page.getByRole('link', { name: 'Audit cycles' }).click();
    await expect(page.getByRole('heading', { name: 'Audit cycles' })).toBeVisible();
    await expect(page.getByText('DEMO Cycle 2026 (fictional)').first()).toBeVisible();
  });

  test('a role without permission gets an access-denied state, not data', async ({ page }) => {
    await signInAs(page, 'Action Owner');
    await page.goto('/cycles');
    await expect(page.getByText('You do not have permission to view this.')).toBeVisible();
    await page.goto('/admin/users');
    await expect(page.getByText('You do not have permission to view this.')).toBeVisible();
  });

  test('business roles reach their own entities through the menu', async ({ page }) => {
    await signInAs(page, 'Action Owner');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Audit universe' })
      .click();
    await expect(page.getByRole('heading', { name: 'Audit universe' })).toBeVisible();
  });

  test('in-app help shows the process overview and the guide for the signed-in role', async ({ page }) => {
    await signInAs(page, 'Auditor');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Help' }).click();
    await expect(
      page.getByRole('heading', { name: 'Process overview: what the application is for' }),
    ).toBeVisible();
    await expect(page.locator('article table')).toBeVisible();
    await page.getByRole('link', { name: 'Auditor (your role)' }).click();
    await expect(page.getByRole('heading', { name: 'Guide: Auditor' })).toBeVisible();
    const img = page.locator('article img').first();
    await expect(img).toBeVisible();
    await expect
      .poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
      .toBe(true);
  });

  test('system administrator manages users but has no audit content', async ({ page }) => {
    await signInAs(page, 'System Administrator');
    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'Users & access' })).toBeVisible();
    await page.goto('/assessments');
    await expect(page.getByText('You do not have permission to view this.')).toBeVisible();
  });
});

test.describe('assessment editor', () => {
  test('autosaves a change, survives reload, and shows the demo-rules warning', async ({ page }) => {
    await signInAs(page, 'Auditor');
    await page.goto('/assessments');
    await page
      .getByRole('link', { name: /Fictional Customer Data Platform/ })
      .first()
      .click();
    await expect(page.getByText('DEMO – NOT APPROVED FOR PRODUCTION').first()).toBeVisible();
    await expect(page.getByText('1. Compliance Risk')).toBeVisible();

    const note = `E2E rationale ${Date.now()}`;
    const rationale = page.getByLabel('Control rationale');
    await rationale.fill(note);
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByLabel('Control rationale')).toHaveValue(note);
  });

  test('keyboard navigation moves between categories', async ({ page }) => {
    await signInAs(page, 'Auditor');
    await page.goto('/assessments');
    await page
      .getByRole('link', { name: /Fictional Customer Data Platform/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: 'Compliance Risk' })).toBeVisible();
    await page.getByRole('button', { name: /^1\. Compliance Risk/ }).click();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.getByRole('heading', { name: 'Credit Risk' })).toBeVisible();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page.getByRole('heading', { name: 'Compliance Risk' })).toBeVisible();
  });

  test('assessor cannot review their own work (no review actions offered to the assessor)', async ({
    page,
  }) => {
    await signInAs(page, 'Auditor');
    await page.goto('/assessments');
    await page
      .getByRole('link', { name: /Fictional Customer Data Platform/ })
      .first()
      .click();
    await expect(page.getByRole('button', { name: /^Start review$/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Approve$/ })).toHaveCount(0);
  });
});

test.describe('approvals, calibration, audit log', () => {
  test('approval inbox and calibration workspace load for the Head of IA', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await page.getByRole('link', { name: 'Approvals' }).click();
    await expect(page.getByRole('heading', { name: 'Approval inbox' })).toBeVisible();
    await page.getByRole('link', { name: 'Calibration' }).click();
    await expect(page.getByRole('heading', { name: 'Calibration workspace' })).toBeVisible();
  });

  test('audit log can be verified and the verification result is shown', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await page.goto('/audit-log');
    await page.getByRole('button', { name: 'Verify hash chain' }).click();
    await expect(page.getByText('Chain intact')).toBeVisible();
    await expect(page.getByText(/events verified/)).toBeVisible();
  });
});

test.describe('annual plan board', () => {
  test('moves a candidate into a quarter and back to pending', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await page.goto('/plans');
    await page
      .getByRole('link', { name: /DEMO Cycle 2026/ })
      .first()
      .click();
    await expect(page.getByText('DEMO Annual Audit Plan 2026')).toBeVisible();
    await expect(page.getByText(/not an approved plan/)).toBeVisible();

    const stat = (name: string) => page.getByText(name, { exact: true }).locator('xpath=..');
    await expect(stat('Pending')).toContainText('1');
    await page.getByLabel('Move Fictional Supplier Onboarding').selectOption('Q2');
    await expect(stat('Pending')).toContainText('0');
    await expect(stat('Included')).toContainText('2');
    // the decision is persisted by the API
    await page.reload();
    await expect(stat('Included')).toContainText('2');
    await page.getByLabel('Move Fictional Supplier Onboarding').selectOption('PENDING');
    await expect(stat('Pending')).toContainText('1');
  });

  test('excluding a candidate requires a justification', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await page.goto('/plans');
    await page
      .getByRole('link', { name: /DEMO Cycle 2026/ })
      .first()
      .click();
    await page.getByLabel('Move Fictional Supplier Onboarding').selectOption('EXCLUDED');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('button', { name: /save|exclude|confirm/i })
      .first()
      .click();
    await expect(dialog).toBeVisible(); // still open: justification missing
  });

  test('exports are offered and watermarked as draft', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await page.goto('/plans');
    await page
      .getByRole('link', { name: /DEMO Cycle 2026/ })
      .first()
      .click();
    await expect(page.getByRole('link', { name: 'Export XLSX' })).toBeVisible();
    await expect(page.getByText(/Exports are watermarked/)).toBeVisible();
  });
});

test.describe('universe', () => {
  test('confidential entities are hidden from roles without access', async ({ page }) => {
    await signInAs(page, 'Audit Client / Business Owner');
    await page.goto('/universe');
    await expect(page.getByText('Fictional Customer Data Platform')).toHaveCount(0);
  });
});

test.describe('phone layout (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('menu opens as a drawer, navigates and closes', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.getByRole('link', { name: 'Annual plan' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Annual audit plans' })).toBeVisible();
  });

  test('key pages do not scroll sideways', async ({ page }) => {
    await signInAs(page, 'Head of Internal Audit');
    for (const url of ['/', '/cycles', '/universe', '/assessments', '/audit-log', '/config', '/plans']) {
      await page.goto(url);
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForTimeout(800);
      // content must fit the screen; wide tables scroll inside their own container (the page itself never scrolls sideways)
      const widths = await page.evaluate(() => ({
        body: document.body.scrollWidth,
        main: document.querySelector('main')!.scrollWidth,
        overflowX: getComputedStyle(document.body).overflowX,
      }));
      expect(widths.body, `${url} body is wider than the screen`).toBeLessThanOrEqual(391);
      expect(widths.main, `${url} main is wider than the screen`).toBeLessThanOrEqual(391);
      expect(widths.overflowX).toBe('hidden');
    }
  });

  test('assessment editor works on a phone: edit a category and see it saved', async ({ page }) => {
    await signInAs(page, 'Auditor');
    await page.goto('/assessments');
    await page
      .getByRole('link', { name: /Fictional Customer Data Platform/ })
      .first()
      .click();
    await page.getByLabel('Control rationale').fill(`Phone edit ${Date.now()}`);
    await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 15_000 });
  });
});
