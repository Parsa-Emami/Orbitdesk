import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { expect, test } from '@playwright/test';
import {
  ACME_USER_IDS,
  ACME_USERS,
  ACME_WORKSPACE_ID,
  ACME_WORK_ITEM_URLS,
  createWorkItemViaUi,
  DEFAULT_DATABASE_URL,
  DEFAULT_REDIS_URL,
  loginViaUi,
  logoutViaUi,
} from './helpers.js';

interface NotificationsEnvelope {
  data?: {
    items?: Array<{ id: string; workItemId: string | null; readAt: string | null }>;
    unreadCount?: number;
  };
}

test.describe('Approvals Lifecycle & Worker-Delivered In-App Notifications', () => {
  let workerProcess: ChildProcess | undefined;

  test.beforeAll(() => {
    workerProcess = spawn('npx', ['tsx', 'apps/api/src/worker.ts'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        DATABASE_URL: process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL,
        REDIS_URL: process.env['REDIS_URL'] ?? DEFAULT_REDIS_URL,
        LOG_LEVEL: 'error',
      },
    });
    workerProcess.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(`[e2e-worker-stderr] ${chunk.toString()}`);
    });
  });

  test.afterAll(async () => {
    const child = workerProcess;
    if (
      child === undefined ||
      child.killed ||
      child.exitCode !== null ||
      child.signalCode !== null
    ) {
      return;
    }

    if (process.platform === 'win32') {
      if (child.pid !== undefined) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill();
      }
      return;
    }

    await new Promise<void>((resolveStop) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolveStop();
      }, 5_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolveStop();
      });
      child.kill('SIGTERM');
    });
  });

  test('executes atomic approval lifecycle (submit, self-approval guard, request changes, resubmit, approve)', async ({
    page,
  }) => {
    await loginViaUi(page, ACME_USERS.member);

    const uniqueTitle = `E2E Approval Request ${Date.now()}`;
    const created = await createWorkItemViaUi(page, {
      kind: 'request',
      title: uniqueTitle,
      description: 'Requesting production change window approval.',
    });

    await expect(page.getByRole('heading', { name: 'Approval', level: 2 })).toBeVisible();
    await expect(page.getByText('No active approval request')).toBeVisible();

    await page.getByLabel('Approver').selectOption(ACME_USER_IDS.admin);
    await page.getByRole('button', { name: 'Request Approval' }).click();

    await expect(page.getByText('In Review', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('v2', { exact: true })).toBeVisible();
    await expect(page.getByText('Pending', { exact: true })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('Submitted for approval (v2).');
    await expect(page.getByText('approval.submitted')).toBeVisible();

    // Requester self-approval guard
    await expect(page.getByText('Requesters cannot approve their own work item.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Request Changes' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reject' })).toBeDisabled();

    // Switch to designated approver (Bob Patel, Admin)
    await logoutViaUi(page);
    await loginViaUi(page, ACME_USERS.admin);
    await page.goto(created.url);
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();

    // Empty rationale validation on Request Changes
    await page.getByRole('button', { name: 'Request Changes' }).click();
    const rationaleField = page.getByLabel('Rationale');
    await expect(rationaleField).toHaveAttribute('aria-invalid', 'true');
    await expect(
      page.getByText('Rationale is required when requesting changes or rejecting.'),
    ).toBeVisible();
    await expect(rationaleField).toBeFocused();

    // Submit Request Changes with rationale -> Open (v3)
    await rationaleField.fill('Please include rollback window.');
    await page.getByRole('button', { name: 'Request Changes' }).click();

    await expect(page.getByText('Open', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('v3', { exact: true })).toBeVisible();
    await expect(page.getByText('Changes Requested', { exact: true })).toBeVisible();
    await expect(page.getByText('approval.decided').first()).toBeVisible();

    // Switch back to requester (Carol) and resubmit -> In Review (v4)
    await logoutViaUi(page);
    await loginViaUi(page, ACME_USERS.member);
    await page.goto(created.url);
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();

    await page.getByLabel('Approver').selectOption(ACME_USER_IDS.admin);
    await page.getByRole('button', { name: 'Request Approval' }).click();
    await expect(page.getByText('In Review', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('v4', { exact: true })).toBeVisible();

    // Switch to Admin and Approve -> Completed (v5)
    await logoutViaUi(page);
    await loginViaUi(page, ACME_USERS.admin);
    await page.goto(created.url);
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();

    await page.getByLabel('Rationale').fill('Rollback window verified.');
    await page.getByRole('button', { name: 'Approve' }).click();

    await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('v5', { exact: true })).toBeVisible();
    await expect(page.getByText('Approved', { exact: true })).toBeVisible();
    await expect(page.getByText('approval.decided').first()).toBeVisible();
  });

  test('delivers worker-backed notifications, updates unread badge, marks read, and deep-links to Work Item', async ({
    page,
  }) => {
    // 1. Carol creates a Work Item and submits it for Bob's approval
    await loginViaUi(page, ACME_USERS.member);
    const uniqueTitle = `E2E Notify Target ${Date.now()}`;
    const created = await createWorkItemViaUi(page, {
      kind: 'request',
      title: uniqueTitle,
      description: 'Triggers approval decision and comment notifications for Carol.',
    });

    await page.getByLabel('Approver').selectOption(ACME_USER_IDS.admin);
    await page.getByRole('button', { name: 'Request Approval' }).click();
    await expect(page.getByText('In Review', { exact: true }).first()).toBeVisible();

    // 2. Bob approves AND posts a comment -> generates 2 outbox events targeting Carol
    await logoutViaUi(page);
    await loginViaUi(page, ACME_USERS.admin);
    await page.goto(created.url);
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();

    await page.getByLabel('Rationale').fill('Approved for notification E2E.');
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();

    await page.getByLabel('Add a comment').fill('Following up with deployment notes.');
    await page.getByRole('button', { name: 'Post Comment' }).click();
    await expect(page.getByRole('status')).toContainText('Comment posted.');

    // 3. Carol signs in and polls until the worker delivers >= 2 unread notifications including created.workItemId
    await logoutViaUi(page);
    await loginViaUi(page, ACME_USERS.member);

    await expect
      .poll(
        async () => {
          const res = await page.request.get(
            `/api/workspaces/${ACME_WORKSPACE_ID}/notifications?limit=20`,
          );
          if (!res.ok()) {
            return { unreadCount: 0, hasItem: false };
          }
          const body = (await res.json()) as NotificationsEnvelope;
          const items = body.data?.items ?? [];
          return {
            unreadCount: body.data?.unreadCount ?? 0,
            hasItem: items.some((item) => item.workItemId === created.workItemId),
          };
        },
        { timeout: 15_000, intervals: [250, 500, 1000] },
      )
      .toEqual(expect.objectContaining({ hasItem: true }));

    await expect
      .poll(
        async () => {
          const res = await page.request.get(
            `/api/workspaces/${ACME_WORKSPACE_ID}/notifications?limit=20`,
          );
          if (!res.ok()) return 0;
          const body = (await res.json()) as NotificationsEnvelope;
          return body.data?.unreadCount ?? 0;
        },
        { timeout: 15_000, intervals: [250, 500, 1000] },
      )
      .toBeGreaterThanOrEqual(2);

    // 4. Reload queue so NotificationsPanel fetches fresh unread count
    await page.goto(ACME_WORK_ITEM_URLS.queue);
    const notifTrigger = page.getByRole('button', {
      name: /^Notifications \(\d+ unread\)$/,
    });
    await expect(notifTrigger).toBeVisible();

    const initialLabel = (await notifTrigger.getAttribute('aria-label')) ?? '';
    const countMatch = /\((\d+) unread\)/.exec(initialLabel);
    const initialUnread = Number(countMatch?.[1] ?? '0');
    expect(initialUnread).toBeGreaterThanOrEqual(2);

    // 5. Open Notifications dialog and mark first unread notification as read
    await notifTrigger.click();
    const dialog = page.getByRole('dialog', { name: 'Notifications' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Unread', { exact: true }).first()).toBeVisible();

    const firstMarkReadBtn = dialog.getByRole('button', { name: 'Mark as read' }).first();
    await firstMarkReadBtn.click();
    await expect(dialog.getByText(`${initialUnread - 1} unread`)).toBeVisible();
    await expect(dialog.getByText('Read', { exact: true }).first()).toBeVisible();

    // 6. Mark all as read -> 0 unread, button disabled, trigger resets to "Notifications"
    const markAllBtn = dialog.getByRole('button', { name: 'Mark all as read' });
    await markAllBtn.click();
    await expect(dialog.getByText('0 unread')).toBeVisible();
    await expect(markAllBtn).toBeDisabled();

    // 7. Deep-link to created Work Item from notification list
    const deepLink = dialog.locator(`a[href="${ACME_WORK_ITEM_URLS.detail(created.workItemId)}"]`);
    await expect(deepLink.first()).toBeVisible();
    await deepLink.first().click();

    await expect(page).toHaveURL(new RegExp(`/w/acme-ops/work-items/${created.workItemId}$`));
    await expect(page.getByRole('heading', { name: uniqueTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  });
});
