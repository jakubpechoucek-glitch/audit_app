import { expect, type Page } from '@playwright/test';

/** Signs in through the development identity provider (seeded FICTIONAL demo users). */
export async function signInAs(page: Page, role: string) {
  await page.goto('/login');
  await expect(page.getByText('DEVELOPMENT IDENTITY PROVIDER – NOT FOR PRODUCTION').first()).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: role }).first();
  await row.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}
