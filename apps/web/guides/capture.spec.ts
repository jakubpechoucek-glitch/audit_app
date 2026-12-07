import { test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { signInAs } from '../e2e/helpers';

const OUT = join(__dirname, '../../../docs/guides/img');
const ENTITY = {
  customer: /Fictional Customer Data Platform/,
  payments: /Fictional Payments Processing/,
  treasury: /Fictional Treasury Operations/,
  supplier: /Fictional Supplier Onboarding/,
};

let n = 0;
async function shot(page: Page, dir: string, name: string, opts: { full?: boolean; scrollTo?: string } = {}) {
  await page.waitForTimeout(900);
  if (opts.scrollTo)
    await page
      .getByText(opts.scrollTo)
      .first()
      .scrollIntoViewIfNeeded()
      .catch(() => {});
  mkdirSync(join(OUT, dir), { recursive: true });
  await page.screenshot({
    path: join(OUT, dir, `${String(++n).padStart(2, '0')}-${name}.png`),
    fullPage: !!opts.full,
  });
}
const go = async (page: Page, url: string) => {
  await page.goto(url);
  await page.waitForLoadState('networkidle').catch(() => {});
};
const openAssessment = async (page: Page, who: RegExp) => {
  await go(page, '/assessments');
  await page.getByRole('link', { name: who }).first().click();
  await page.waitForLoadState('networkidle').catch(() => {});
};
const tab = async (page: Page, name: string) =>
  page
    .getByRole('tab', { name })
    .click()
    .catch(() => {});
const openPlan = async (page: Page) => {
  await go(page, '/plans');
  await page
    .getByRole('link', { name: /DEMO Cycle 2026/ })
    .first()
    .click();
  await page.waitForLoadState('networkidle').catch(() => {});
};

test('sign-in page', async ({ page }) => {
  n = 0;
  await go(page, '/login');
  await shot(page, 'common', 'sign-in');
});

test('head of internal audit', async ({ page }) => {
  n = 0;
  const d = 'head-of-ia';
  await signInAs(page, 'Head of Internal Audit');
  await go(page, '/');
  await shot(page, d, 'dashboard');
  await go(page, '/cycles');
  await shot(page, d, 'cycles');
  await page
    .getByRole('link', { name: /DEMO Cycle 2026/ })
    .first()
    .click();
  await shot(page, d, 'cycle-detail');
  await go(page, '/universe');
  await shot(page, d, 'universe');
  await page.getByRole('link', { name: ENTITY.customer }).first().click();
  await shot(page, d, 'entity-detail');
  await go(page, '/assessments');
  await shot(page, d, 'assessments');
  await openAssessment(page, ENTITY.treasury);
  await shot(page, d, 'assessment-in-review');
  await openAssessment(page, ENTITY.payments);
  await tab(page, 'Review & overrides');
  await shot(page, d, 'override');
  await tab(page, 'History & approvals');
  await shot(page, d, 'history-approvals');
  await go(page, '/approvals');
  await shot(page, d, 'approvals');
  await go(page, '/calibration');
  await shot(page, d, 'calibration');
  await openPlan(page);
  await shot(page, d, 'plan-board');
  await tab(page, 'Capacity & coverage');
  await shot(page, d, 'plan-capacity-coverage');
  await tab(page, 'History & approvals');
  await shot(page, d, 'plan-approvals');
  await go(page, '/audit-log');
  await page.getByRole('button', { name: 'Verify hash chain' }).click();
  await shot(page, d, 'audit-log');
  await go(page, '/config');
  await tab(page, 'Scoring rules');
  await shot(page, d, 'scoring-rules');
});

test('audit manager', async ({ page }) => {
  n = 0;
  const d = 'audit-manager';
  await signInAs(page, 'Audit Manager');
  await go(page, '/');
  await shot(page, d, 'dashboard');
  await go(page, '/universe');
  await shot(page, d, 'universe');
  await go(page, '/assessments');
  await shot(page, d, 'assessments');
  await openAssessment(page, ENTITY.treasury);
  await shot(page, d, 'review-assessment');
  await tab(page, 'Review & overrides');
  await shot(page, d, 'review-tab');
  await go(page, '/calibration');
  await shot(page, d, 'calibration');
  await go(page, '/approvals');
  await shot(page, d, 'approvals');
  await openPlan(page);
  await shot(page, d, 'plan-board');
  await tab(page, 'Table');
  await shot(page, d, 'plan-table');
});

test('audit team lead', async ({ page }) => {
  n = 0;
  const d = 'audit-team-lead';
  await signInAs(page, 'Audit Team Lead');
  await go(page, '/');
  await shot(page, d, 'dashboard');
  await go(page, '/assessments');
  await shot(page, d, 'assessments');
  await openAssessment(page, ENTITY.treasury);
  await shot(page, d, 'first-line-review');
  await openPlan(page);
  await shot(page, d, 'plan-board');
});

test('auditor', async ({ page }) => {
  n = 0;
  const d = 'auditor';
  await signInAs(page, 'Auditor');
  await go(page, '/');
  await shot(page, d, 'dashboard');
  await go(page, '/universe');
  await shot(page, d, 'universe');
  await go(page, '/universe/new');
  await shot(page, d, 'new-entity');
  await go(page, '/assessments');
  await shot(page, d, 'assessments');
  await openAssessment(page, ENTITY.customer);
  await shot(page, d, 'editor');
  await page.getByLabel('Control rationale').scrollIntoViewIfNeeded();
  await shot(page, d, 'editor-fields');
  await tab(page, 'Attachments');
  await shot(page, d, 'attachments');
  await tab(page, 'History & approvals');
  await shot(page, d, 'history');
  await openPlan(page);
  await shot(page, d, 'plan-read-only');
});

test('read-only reviewer', async ({ page }) => {
  n = 0;
  const d = 'read-only-reviewer';
  await signInAs(page, 'Read-only Reviewer');
  await go(page, '/');
  await shot(page, d, 'dashboard');
  await go(page, '/cycles');
  await shot(page, d, 'cycles');
  await go(page, '/assessments');
  await shot(page, d, 'assessments');
  await openAssessment(page, ENTITY.payments);
  await shot(page, d, 'approved-assessment');
  await go(page, '/plans');
  await shot(page, d, 'plans');
});

test('audit committee viewer', async ({ page }) => {
  n = 0;
  const d = 'audit-committee-viewer';
  await signInAs(page, 'Audit Committee Viewer');
  await go(page, '/');
  await shot(page, d, 'dashboard');
  await go(page, '/cycles');
  await shot(page, d, 'cycles');
  await go(page, '/plans');
  await shot(page, d, 'plans');
});

test('system administrator', async ({ page }) => {
  n = 0;
  const d = 'system-administrator';
  await signInAs(page, 'System Administrator');
  await go(page, '/admin/users');
  await shot(page, d, 'users');
  await tab(page, 'Roles & permissions');
  await shot(page, d, 'roles');
  await tab(page, 'Access review & grants');
  await shot(page, d, 'access-review');
  await go(page, '/admin/modules');
  await shot(page, d, 'modules');
  await go(page, '/audit-log');
  await shot(page, d, 'audit-log');
  await go(page, '/assessments');
  await shot(page, d, 'no-audit-content');
});

for (const [role, dir] of [
  ['Audit Client / Business Owner', 'audit-client'],
  ['Issue Owner', 'issue-owner'],
  ['Action Owner', 'action-owner'],
] as const) {
  test(role, async ({ page }) => {
    n = 0;
    await signInAs(page, role);
    await go(page, '/');
    await shot(page, dir, 'home');
    await go(page, '/universe');
    await shot(page, dir, 'universe-own');
    await go(page, '/cycles');
    await shot(page, dir, 'no-access');
  });
}
