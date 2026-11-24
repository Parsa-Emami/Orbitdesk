import { expect, type Page } from '@playwright/test';

export const SEED_PASSWORD = 'Orbitdesk-Seed-Password-2026!';
export const ACME_WORKSPACE_ID = '20000000-0000-4000-8000-000000000001';
export const BETA_WORKSPACE_ID = '20000000-0000-4000-8000-000000000002';

export const ACME_USERS = {
  owner: 'alice@acme-ops.example.com',
  admin: 'bob@acme-ops.example.com',
  member: 'carol@acme-ops.example.com',
} as const;

export const ACME_SEED_WORK_ITEM_TITLE = 'Provision production RDS read replica';

export const BETA_LEAK_TITLES = [
  'Request design system Figma seats',
  'Publish onboarding checklist',
] as const;

export async function loginViaUi(
  page: Page,
  email: string,
  password: string = SEED_PASSWORD,
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/w\/acme-ops\/work-items$/);
  await expect(page.getByRole('heading', { name: 'Work Items', level: 1 })).toBeVisible();
}
