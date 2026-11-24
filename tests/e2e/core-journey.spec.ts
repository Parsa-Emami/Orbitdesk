import { expect, test } from '@playwright/test';
import { ACME_SEED_WORK_ITEM_TITLE, ACME_USERS, loginViaUi } from './helpers.js';

test.describe('Authenticated Core Work Item Journey', () => {
  test('logs in, creates a Work Item, transitions open -> in_progress -> completed, and records Audit Entries', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.owner);

    // Seeded work item is visible in the queue
    await expect(page.getByRole('link', { name: ACME_SEED_WORK_ITEM_TITLE })).toBeVisible();

    // Open creation dialog and create a new Task
    const uniqueTitle = `E2E Core Task ${Date.now()}`;
    await page.getByRole('button', { name: 'New Work Item' }).first().click();

    const dialog = page.getByRole('dialog', { name: 'New Work Item' });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Kind').selectOption('task');
    await dialog.getByLabel('Priority').selectOption('high');
    await dialog.getByLabel('Title').fill(uniqueTitle);
    await dialog.getByLabel('Description').fill('Created during Playwright core E2E journey.');
    await dialog.getByRole('button', { name: 'Create Work Item' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText(`Created Work Item "${uniqueTitle}".`);

    // Navigate to Work Item detail page
    const itemLink = page.getByRole('link', { name: uniqueTitle });
    await expect(itemLink).toBeVisible();
    await itemLink.click();

    await expect(page).toHaveURL(/\/w\/acme-ops\/work-items\/[0-9a-f-]+$/i);
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();
    await expect(page.getByText('v1', { exact: true })).toBeVisible();
    await expect(page.getByText('Open', { exact: true })).toBeVisible();
    await expect(page.getByText('work_item.created')).toBeVisible();

    // Transition open -> in_progress
    await page.getByRole('button', { name: 'Start Work' }).click();
    await expect(page.getByText('v2', { exact: true })).toBeVisible();
    await expect(page.getByText('In Progress', { exact: true })).toBeVisible();
    await expect(
      page.getByText('work_item.status_changed (status: open → in_progress)'),
    ).toBeVisible();

    // Transition in_progress -> completed
    await page.getByRole('button', { name: 'Mark Completed' }).click();
    await expect(page.getByText('v3', { exact: true })).toBeVisible();
    await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();
    await expect(
      page.getByText('No further status transitions are available from Completed.'),
    ).toBeVisible();
    await expect(
      page.getByText('work_item.status_changed (status: in_progress → completed)'),
    ).toBeVisible();
  });
});
