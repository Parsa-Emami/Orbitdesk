import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ACME_USERS, ACME_WORKSPACE_ID, createWorkItemViaUi, loginViaUi } from './helpers.js';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectZeroA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function tabToButton(page: Page, accessibleName: string, maxTabs = 30): Promise<void> {
  for (let i = 0; i < maxTabs; i += 1) {
    await page.keyboard.press('Tab');
    const focusedText = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el?.textContent?.trim() ?? '';
    });
    if (focusedText === accessibleName) {
      return;
    }
  }
  throw new Error(`Could not reach button "${accessibleName}" via Tab within ${maxTabs} presses`);
}

test.describe('Keyboard-Only Navigation & WCAG 2.2 AA Accessibility', () => {
  test('supports full keyboard dialog/detail/transition flows with zero axe-core AA violations', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.admin);
    await page.request.post(`/api/workspaces/${ACME_WORKSPACE_ID}/notifications/read-all`, {
      headers: { Origin: 'http://localhost:3000' },
    });
    await page.reload();

    // WCAG 2.2 AA scan on queue page
    await expectZeroA11yViolations(page);

    // Tab to "New Work Item" trigger and verify focus-visible ring styling
    await tabToButton(page, 'New Work Item');
    const triggerClasses = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.className ?? '',
    );
    expect(triggerClasses).toContain('focus-visible:ring-2');

    // Open dialog with Enter, then dismiss with Escape and verify focus returns to trigger
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New Work Item' });
    await expect(dialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'New Work Item' }).first()).toBeFocused();

    // Reopen with Enter, submit empty title to verify accessible validation
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Create Work Item' }).focus();
    await page.keyboard.press('Enter');

    const titleInput = dialog.getByLabel('Title');
    await expect(titleInput).toHaveAttribute('aria-invalid', 'true');
    await expect(titleInput).toHaveAttribute('aria-describedby', 'work-item-title-error');
    await expect(titleInput).toBeFocused();

    // Type title via keyboard and submit with Enter
    const uniqueTitle = `E2E Keyboard Item ${Date.now()}`;
    await page.keyboard.type(uniqueTitle);
    await page.keyboard.press('Enter');

    await expect(dialog).toBeHidden();
    const statusRegion = page.getByRole('status');
    await expect(statusRegion).toHaveAttribute('aria-live', 'polite');
    await expect(statusRegion).toContainText(`Created Work Item "${uniqueTitle}".`);

    // Navigate to detail page via keyboard (focus + Enter)
    const itemLink = page.getByRole('link', { name: uniqueTitle });
    await itemLink.focus();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/w\/acme-ops\/work-items\/[0-9a-f-]+$/i);
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();
    await expectZeroA11yViolations(page);

    // Transition status via keyboard (focus + Enter)
    const startButton = page.getByRole('button', { name: 'Start Work' });
    await startButton.focus();
    await page.keyboard.press('Enter');

    await expect(page.getByText('In Progress', { exact: true })).toBeVisible();
    await expect(page.getByText('v2', { exact: true })).toBeVisible();
    await expect(
      page.getByText('work_item.status_changed (status: open → in_progress)'),
    ).toBeVisible();

    await expectZeroA11yViolations(page);
  });

  test('supports keyboard-only Phase 2 panels (Notifications, Comments, Approvals) with zero axe-core AA violations', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.admin);
    await page.request.post(`/api/workspaces/${ACME_WORKSPACE_ID}/notifications/read-all`, {
      headers: { Origin: 'http://localhost:3000' },
    });
    await page.reload();

    // 1. Notifications dialog: focus trigger, Enter to open, axe scan, Escape closes & restores focus
    const notifTrigger = page.getByRole('button', {
      name: /^Notifications(\s+\(\d+ unread\))?$/,
    });
    await notifTrigger.focus();
    await page.keyboard.press('Enter');

    const notifDialog = page.getByRole('dialog', { name: 'Notifications' });
    await expect(notifDialog).toBeVisible();
    await expectZeroA11yViolations(page);

    await page.keyboard.press('Escape');
    await expect(notifDialog).toBeHidden();
    await expect(notifTrigger).toBeFocused();

    // 2. Fresh Work Item detail: keyboard empty comment validation, valid comment, and axe scan
    const uniqueTitle = `E2E Phase2 A11y Item ${Date.now()}`;
    await createWorkItemViaUi(page, {
      kind: 'request',
      title: uniqueTitle,
      description: 'Phase 2 accessibility verification item.',
    });

    const postCommentBtn = page.getByRole('button', { name: 'Post Comment' });
    await postCommentBtn.focus();
    await page.keyboard.press('Enter');

    const commentField = page.getByLabel('Add a comment');
    await expect(commentField).toHaveAttribute('aria-invalid', 'true');
    await expect(commentField).toBeFocused();

    await page.keyboard.type('Keyboard accessibility verification comment.');
    await postCommentBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toContainText('Comment posted.');
    await expectZeroA11yViolations(page);

    // 3. Keyboard Request Approval -> Approval heading focus & axe scan on in_review state
    const requestApprovalBtn = page.getByRole('button', { name: 'Request Approval' });
    await requestApprovalBtn.focus();
    await page.keyboard.press('Enter');

    await expect(page.getByText('In Review', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Approval', level: 2 })).toBeFocused();
    await expectZeroA11yViolations(page);
  });
});
