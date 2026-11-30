import { expect, test } from '@playwright/test';
import {
  ACME_SEED_WORK_ITEM_TITLE,
  ACME_USERS,
  ACME_WORK_ITEM_URLS,
  BETA_LEAK_TITLES,
  createWorkItemViaUi,
  loginViaUi,
} from './helpers.js';

test.describe('Comments, Attachments, and Workspace-Scoped Full-Text Search', () => {
  test('posts append-only comments in oldest-first order and persists across reload', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.owner);

    const uniqueTitle = `E2E Comments Item ${Date.now()}`;
    await createWorkItemViaUi(page, {
      kind: 'task',
      title: uniqueTitle,
      description: 'Testing append-only comments ordering and persistence.',
    });

    await expect(page.getByRole('heading', { name: 'Comments', level: 2 })).toBeVisible();

    const firstBody = `First E2E comment ${Date.now()}`;
    const secondBody = `Second E2E comment ${Date.now() + 1}`;

    await page.getByLabel('Add a comment').fill(firstBody);
    await page.getByRole('button', { name: 'Post Comment' }).click();
    await expect(page.getByRole('status')).toContainText('Comment posted.');

    await page.getByLabel('Add a comment').fill(secondBody);
    await page.getByRole('button', { name: 'Post Comment' }).click();
    await expect(page.getByRole('status')).toContainText('Comment posted.');

    const commentsSection = page.locator('section', {
      has: page.getByRole('heading', { name: 'Comments', level: 2 }),
    });
    const listItems = commentsSection.locator('ol > li');
    await expect(listItems).toHaveCount(2);
    await expect(listItems.nth(0)).toContainText(firstBody);
    await expect(listItems.nth(1)).toContainText(secondBody);
    await expect(page.getByText('comment.created').first()).toBeVisible();

    // Reload and verify persistence & oldest-first ordering
    await page.reload();
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();
    const reloadedItems = commentsSection.locator('ol > li');
    await expect(reloadedItems).toHaveCount(2);
    await expect(reloadedItems.nth(0)).toContainText(firstBody);
    await expect(reloadedItems.nth(1)).toContainText(secondBody);
  });

  test('uploads allowed attachment, verifies download headers/body, and rejects disallowed MIME', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.owner);

    const uniqueTitle = `E2E Attachments Item ${Date.now()}`;
    await createWorkItemViaUi(page, {
      kind: 'task',
      title: uniqueTitle,
      description: 'Testing attachment MIME validation, upload, and download.',
    });

    await expect(page.getByRole('heading', { name: 'Attachments', level: 2 })).toBeVisible();

    const fileInput = page.getByLabel('Upload attachment');
    const uploadBtn = page.getByRole('button', { name: 'Upload', exact: true });

    // 1. Disallowed MIME type -> role="alert" Unsupported File Type
    await fileInput.setInputFiles({
      name: 'bad.html',
      mimeType: 'text/html',
      buffer: Buffer.from('<script>alert(1)</script>', 'utf8'),
    });
    await uploadBtn.click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Unsupported File Type' }),
    ).toBeVisible();

    // 2. Allowed text/plain attachment -> uploads and persists
    const payload = 'Orbitdesk E2E attachment payload';
    await fileInput.setInputFiles({
      name: 'e2e-notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(payload, 'utf8'),
    });
    await uploadBtn.click();

    await expect(page.getByRole('status')).toContainText('Uploaded "e2e-notes.txt".');
    await expect(page.getByText('attachment.created').first()).toBeVisible();

    const downloadLink = page.getByRole('link', { name: 'Download e2e-notes.txt' });
    await expect(downloadLink).toBeVisible();

    const href = await downloadLink.getAttribute('href');
    expect(href).toBeTruthy();

    const downloadRes = await page.request.get(href ?? '');
    expect(downloadRes.status()).toBe(200);
    expect(downloadRes.headers()['content-type']).toMatch(/^text\/plain/);
    expect(downloadRes.headers()['content-disposition']).toContain('attachment');
    expect(downloadRes.headers()['content-disposition']).toContain('e2e-notes.txt');
    expect(downloadRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(await downloadRes.text()).toBe(payload);

    // 3. Reload and verify attachment persists
    await page.reload();
    await expect(page.getByRole('link', { name: 'Download e2e-notes.txt' })).toBeVisible();
  });

  test('executes debounced workspace-scoped full-text search (?q=) with zero cross-workspace leakage', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.owner);

    const rareToken = `kestreltoken${Date.now()}`;
    const uniqueTitle = `Search Target ${rareToken}`;
    await createWorkItemViaUi(page, {
      kind: 'task',
      title: uniqueTitle,
      description: `Unique search body for ${rareToken}`,
    });

    await page.goto(ACME_WORK_ITEM_URLS.queue);
    await expect(page.getByRole('heading', { name: 'Work Items', level: 1 })).toBeVisible();

    const searchInput = page.getByLabel('Search');
    await searchInput.fill(rareToken);

    await expect(page).toHaveURL(new RegExp(`[?&]q=${rareToken}`));
    await expect(page.getByRole('link', { name: uniqueTitle })).toBeVisible();
    await expect(page.getByText('Rotate staging API signing keys')).toBeHidden();

    // Cross-workspace isolation: Beta Studio keyword must return empty state with zero leak
    await searchInput.fill('Figma');
    await expect(page).toHaveURL(/[?&]q=Figma/);
    await expect(page.getByText('No work items found matching your search query.')).toBeVisible();

    const bodyText = await page.locator('body').innerText();
    for (const betaTitle of BETA_LEAK_TITLES) {
      expect(bodyText).not.toContain(betaTitle);
    }

    // Clear search restores queue and removes ?q=
    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(page).not.toHaveURL(/[?&]q=/);
    await expect(page.getByRole('link', { name: ACME_SEED_WORK_ITEM_TITLE })).toBeVisible();
  });
});
