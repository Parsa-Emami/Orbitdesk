// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPanel } from './features/workspace/notifications-panel.js';

const WORKSPACE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORKSPACE_SLUG = 'acme-ops';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const WORK_ITEM_ID = '22222222-2222-4222-8222-222222222222';
const NOTIF_1_ID = '33333333-3333-4333-8333-333333333333';
const NOTIF_2_ID = '44444444-4444-4444-8444-444444444444';
const NOTIF_3_ID = '55555555-5555-4555-8555-555555555555';

function createJsonResponse(
  body: unknown,
  init: { status: number; headers?: Record<string, string> },
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

function makeNotification(overrides: {
  id: string;
  title: string;
  body: string;
  readAt: string | null;
  workItemId: string | null;
}) {
  return {
    id: overrides.id,
    workspaceId: WORKSPACE_ID,
    recipientUserId: USER_ID,
    workItemId: overrides.workItemId,
    type: 'approval.submitted',
    title: overrides.title,
    body: overrides.body,
    readAt: overrides.readAt,
    createdAt: '2026-11-26T10:00:00.000Z',
  };
}

describe('NotificationsPanel', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('fetches notifications on mount and renders unread badge count (including 99+ cap and zero state)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              items: [],
              unreadCount: 2,
              nextCursor: null,
            },
            meta: { requestId: 'req_n_1' },
          },
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              items: [],
              unreadCount: 120,
              nextCursor: null,
            },
            meta: { requestId: 'req_n_2' },
          },
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              items: [],
              unreadCount: 0,
              nextCursor: null,
            },
            meta: { requestId: 'req_n_3' },
          },
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <NotificationsPanel workspaceId={WORKSPACE_ID} workspaceSlug={WORKSPACE_SLUG} />,
    );

    const trigger2 = await screen.findByRole('button', { name: 'Notifications (2 unread)' });
    expect(trigger2.textContent).toContain('2');
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/workspaces/${WORKSPACE_ID}/notifications?limit=20`,
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );

    rerender(
      <NotificationsPanel
        workspaceId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        workspaceSlug="beta-team"
      />,
    );
    const trigger99 = await screen.findByRole('button', { name: 'Notifications (120 unread)' });
    expect(trigger99.textContent).toContain('99+');

    rerender(
      <NotificationsPanel
        workspaceId="cccccccc-cccc-4ccc-8ccc-cccccccccccc"
        workspaceSlug="gamma-team"
      />,
    );
    const trigger0 = await screen.findByRole('button', { name: 'Notifications' });
    expect(trigger0.textContent).toBe('Notifications');
  });

  it('opens Radix dialog, lists items with deep links, and restores focus on close', async () => {
    const items = [
      makeNotification({
        id: NOTIF_1_ID,
        title: 'Approval requested',
        body: 'Laptop procurement needs your approval.',
        readAt: null,
        workItemId: WORK_ITEM_ID,
      }),
      makeNotification({
        id: NOTIF_2_ID,
        title: 'Workspace notice',
        body: 'Welcome to Acme Ops.',
        readAt: '2026-11-26T09:00:00.000Z',
        workItemId: null,
      }),
    ];

    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse(
        {
          data: {
            items,
            unreadCount: 1,
            nextCursor: null,
          },
          meta: { requestId: 'req_n_open' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<NotificationsPanel workspaceId={WORKSPACE_ID} workspaceSlug={WORKSPACE_SLUG} />);

    const trigger = await screen.findByRole('button', { name: 'Notifications (1 unread)' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Notifications' })).toBeTruthy();
    expect(within(dialog).getByText('Approval requested')).toBeTruthy();
    expect(within(dialog).getByText('Laptop procurement needs your approval.')).toBeTruthy();
    expect(within(dialog).getByText('Unread')).toBeTruthy();
    expect(within(dialog).getByText('Read')).toBeTruthy();

    const links = within(dialog).getAllByRole('link', { name: 'View work item' });
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe(`/w/${WORKSPACE_SLUG}/work-items/${WORK_ITEM_ID}`);
    expect(links[0]?.className).toContain('focus-visible:ring-2');

    const closeBtn = within(dialog).getByRole('button', { name: 'Close notifications' });
    fireEvent.click(closeBtn);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('marks a single notification as read and announces via polite status region', async () => {
    const unreadItem = makeNotification({
      id: NOTIF_1_ID,
      title: 'Approval requested',
      body: 'Please review request #1.',
      readAt: null,
      workItemId: WORK_ITEM_ID,
    });
    const readItem = {
      ...unreadItem,
      readAt: '2026-11-26T10:05:00.000Z',
    };

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith(`/notifications/${NOTIF_1_ID}/read`) && init?.method === 'POST') {
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                notification: readItem,
                unreadCount: 0,
              },
              meta: { requestId: 'req_mark_1' },
            },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              items: [unreadItem],
              unreadCount: 1,
              nextCursor: null,
            },
            meta: { requestId: 'req_list_1' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<NotificationsPanel workspaceId={WORKSPACE_ID} workspaceSlug={WORKSPACE_SLUG} />);

    const trigger = await screen.findByRole('button', { name: 'Notifications (1 unread)' });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    const markReadBtn = await within(dialog).findByRole('button', { name: 'Mark as read' });
    fireEvent.click(markReadBtn);

    await waitFor(() => {
      expect(within(dialog).queryByRole('button', { name: 'Mark as read' })).toBeNull();
    });

    expect(within(dialog).getByText('Read')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Notifications', hidden: true })).toBeTruthy();
    const statuses = within(dialog).getAllByRole('status');
    expect(statuses.some((el) => el.textContent?.includes('Notification marked as read.'))).toBe(
      true,
    );
  });

  it('marks all notifications as read, disables Mark all as read, and announces count', async () => {
    const items = [
      makeNotification({
        id: NOTIF_1_ID,
        title: 'First unread',
        body: 'Body 1',
        readAt: null,
        workItemId: null,
      }),
      makeNotification({
        id: NOTIF_2_ID,
        title: 'Second unread',
        body: 'Body 2',
        readAt: null,
        workItemId: WORK_ITEM_ID,
      }),
      makeNotification({
        id: NOTIF_3_ID,
        title: 'Already read',
        body: 'Body 3',
        readAt: '2026-11-26T08:00:00.000Z',
        workItemId: null,
      }),
    ];

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/notifications/read-all') && init?.method === 'POST') {
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                markedCount: 2,
                unreadCount: 0,
              },
              meta: { requestId: 'req_mark_all' },
            },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              items,
              unreadCount: 2,
              nextCursor: null,
            },
            meta: { requestId: 'req_list_all' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<NotificationsPanel workspaceId={WORKSPACE_ID} workspaceSlug={WORKSPACE_SLUG} />);

    const trigger = await screen.findByRole('button', { name: 'Notifications (2 unread)' });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    const markAllBtn = await within(dialog).findByRole('button', { name: 'Mark all as read' });
    fireEvent.click(markAllBtn);

    await waitFor(() => {
      expect((markAllBtn as HTMLButtonElement).disabled).toBe(true);
    });

    expect(within(dialog).getAllByText('Read')).toHaveLength(3);
    expect(within(dialog).queryByRole('button', { name: 'Mark as read' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Notifications', hidden: true })).toBeTruthy();
    const statuses = within(dialog).getAllByRole('status');
    expect(statuses.some((el) => el.textContent?.includes('Marked 2 notifications as read.'))).toBe(
      true,
    );
  });

  it('renders empty state and disables Mark all as read when there are no notifications', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        createJsonResponse(
          {
            data: {
              items: [],
              unreadCount: 0,
              nextCursor: null,
            },
            meta: { requestId: 'req_empty' },
          },
          { status: 200 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<NotificationsPanel workspaceId={WORKSPACE_ID} workspaceSlug={WORKSPACE_SLUG} />);

    const trigger = await screen.findByRole('button', { name: 'Notifications' });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('No notifications in this workspace yet.')).toBeTruthy();
    const markAllBtn = within(dialog).getByRole('button', {
      name: 'Mark all as read',
    }) as HTMLButtonElement;
    expect(markAllBtn.disabled).toBe(true);
  });

  it('renders RFC 9457 error alert with requestId and supports Retry without crashing', async () => {
    let callCount = 0;
    const fetchMock = vi.fn(() => {
      callCount += 1;
      if (callCount <= 2) {
        return Promise.resolve(
          createJsonResponse(
            {
              type: 'https://orbitdesk.example/problems/internal-error',
              title: 'Notifications Unavailable',
              status: 500,
              detail: 'Could not query notifications.',
              code: 'INTERNAL_SERVER_ERROR',
              requestId: 'req_notif_500',
            },
            { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              items: [],
              unreadCount: 0,
              nextCursor: null,
            },
            meta: { requestId: 'req_notif_ok' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<NotificationsPanel workspaceId={WORKSPACE_ID} workspaceSlug={WORKSPACE_SLUG} />);

    const trigger = await screen.findByRole('button', { name: 'Notifications' });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Could not query notifications.');
    expect(alert.textContent).toContain('req_notif_500');

    const retryBtn = within(dialog).getByRole('button', { name: 'Retry' });
    fireEvent.click(retryBtn);

    expect(await within(dialog).findByText('No notifications in this workspace yet.')).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });
});
