import { expect, type Page } from '@playwright/test';
import { clearRateLimitKeys } from './global-setup.js';

export const DEFAULT_DATABASE_URL = 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
export const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6379';

export const SEED_PASSWORD = 'Orbitdesk-Seed-Password-2026!';
export const ACME_WORKSPACE_ID = '20000000-0000-4000-8000-000000000001';
export const BETA_WORKSPACE_ID = '20000000-0000-4000-8000-000000000002';

export const ACME_USER_IDS = {
  owner: '10000000-0000-4000-8000-000000000001',
  admin: '10000000-0000-4000-8000-000000000002',
  member: '10000000-0000-4000-8000-000000000003',
} as const;

export const ACME_USERS = {
  owner: 'alice@acme-ops.example.com',
  admin: 'bob@acme-ops.example.com',
  member: 'carol@acme-ops.example.com',
} as const;

export const ACME_WORK_ITEM_URLS = {
  queue: '/w/acme-ops/work-items',
  detail: (workItemId: string) => `/w/acme-ops/work-items/${workItemId}`,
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
  await clearRateLimitKeys(process.env['REDIS_URL'] ?? DEFAULT_REDIS_URL);
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/w\/acme-ops\/work-items$/);
  await expect(page.getByRole('heading', { name: 'Work Items', level: 1 })).toBeVisible();
}

export async function logoutViaUi(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

export interface CreateWorkItemViaUiOptions {
  title: string;
  description?: string;
  kind?: 'request' | 'task';
  priority?: 'low' | 'medium' | 'high' | 'urgent';
}

export interface CreatedWorkItemHandle {
  workItemId: string;
  url: string;
}

export async function createWorkItemViaUi(
  page: Page,
  options: CreateWorkItemViaUiOptions,
): Promise<CreatedWorkItemHandle> {
  if (!page.url().includes(ACME_WORK_ITEM_URLS.queue)) {
    await page.goto(ACME_WORK_ITEM_URLS.queue);
    await expect(page.getByRole('heading', { name: 'Work Items', level: 1 })).toBeVisible();
  }

  await page.getByRole('button', { name: 'New Work Item' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New Work Item' });
  await expect(dialog).toBeVisible();

  if (options.kind !== undefined) {
    await dialog.getByLabel('Kind').selectOption(options.kind);
  }
  if (options.priority !== undefined) {
    await dialog.getByLabel('Priority').selectOption(options.priority);
  }
  await dialog.getByLabel('Title').fill(options.title);
  if (options.description !== undefined) {
    await dialog.getByLabel('Description').fill(options.description);
  }

  await dialog.getByRole('button', { name: 'Create Work Item' }).click();
  await expect(dialog).toBeHidden();

  const itemLink = page.getByRole('link', { name: options.title });
  await expect(itemLink).toBeVisible();
  await itemLink.click();

  await expect(page).toHaveURL(/\/w\/acme-ops\/work-items\/[0-9a-f-]+$/i);
  await expect(page.getByRole('heading', { name: options.title, level: 1 })).toBeVisible();

  const match = /\/w\/acme-ops\/work-items\/([0-9a-f-]+)$/i.exec(page.url());
  const workItemId = match?.[1];
  if (workItemId === undefined) {
    throw new Error(`Could not extract workItemId from URL: ${page.url()}`);
  }

  return { workItemId, url: page.url() };
}
