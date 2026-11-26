// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditEntryDto, WorkItem, WorkspaceMember } from '@orbitdesk/contracts';

let mockParams: Record<string, string> = {};
let mockSearch = '';

vi.mock('next/navigation.js', () => ({
  useParams: () => mockParams,
  usePathname: () => '/w/acme-ops/work-items',
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

import WorkspaceWorkItemsPage from './app/w/[workspaceSlug]/work-items/page.js';
import WorkspaceWorkItemDetailPage from './app/w/[workspaceSlug]/work-items/[workItemId]/page.js';
import { WorkspaceContext } from './features/workspace/workspace-context.js';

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

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const WORKSPACE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORK_ITEM_1_ID = '33333333-3333-4333-8333-333333333333';
const WORK_ITEM_2_ID = '44444444-4444-4444-8444-444444444444';
const AUDIT_1_ID = '55555555-5555-4555-8555-555555555555';
const AUDIT_2_ID = '66666666-6666-4666-8666-666666666666';

const MEMBERS: WorkspaceMember[] = [
  {
    userId: OWNER_ID,
    email: 'owner@acme.test',
    displayName: 'Olivia Owner',
    role: 'owner',
    joinedAt: '2026-11-20T10:00:00.000Z',
  },
  {
    userId: MEMBER_ID,
    email: 'maya@acme.test',
    displayName: 'Maya Member',
    role: 'member',
    joinedAt: '2026-11-21T10:00:00.000Z',
  },
];

const WORK_ITEM_1: WorkItem = {
  id: WORK_ITEM_1_ID,
  workspaceId: WORKSPACE_ID,
  kind: 'request',
  status: 'open',
  priority: 'high',
  title: 'Provision staging database access',
  description: 'Need read-only credentials for staging diagnostics.',
  requesterId: OWNER_ID,
  assigneeId: MEMBER_ID,
  dueAt: null,
  version: 1,
  createdAt: '2026-11-24T09:00:00.000Z',
  updatedAt: '2026-11-24T09:00:00.000Z',
};

const WORK_ITEM_2: WorkItem = {
  id: WORK_ITEM_2_ID,
  workspaceId: WORKSPACE_ID,
  kind: 'task',
  status: 'open',
  priority: 'medium',
  title: 'Rotate API staging keys',
  description: '',
  requesterId: MEMBER_ID,
  assigneeId: null,
  dueAt: '2026-11-28T23:59:59.000Z',
  version: 1,
  createdAt: '2026-11-24T10:00:00.000Z',
  updatedAt: '2026-11-24T10:00:00.000Z',
};

const AUDIT_1: AuditEntryDto = {
  id: AUDIT_1_ID,
  workspaceId: WORKSPACE_ID,
  actorUserId: OWNER_ID,
  entityType: 'work_item',
  entityId: WORK_ITEM_1_ID,
  action: 'work_item.created',
  metadata: { kind: 'request', priority: 'high' },
  createdAt: '2026-11-24T09:00:00.000Z',
};

const AUDIT_2: AuditEntryDto = {
  id: AUDIT_2_ID,
  workspaceId: WORKSPACE_ID,
  actorUserId: OWNER_ID,
  entityType: 'work_item',
  entityId: WORK_ITEM_1_ID,
  action: 'work_item.updated',
  metadata: {
    changes: {
      status: { from: 'open', to: 'in_progress' },
    },
  },
  createdAt: '2026-11-24T11:00:00.000Z',
};

function renderWithWorkspace(ui: React.ReactElement) {
  return render(
    <WorkspaceContext.Provider
      value={{
        user: {
          id: OWNER_ID,
          email: 'owner@acme.test',
          displayName: 'Olivia Owner',
        },
        workspaces: [
          {
            id: WORKSPACE_ID,
            slug: 'acme-ops',
            name: 'Acme Ops',
            role: 'owner',
          },
        ],
        activeWorkspace: {
          id: WORKSPACE_ID,
          slug: 'acme-ops',
          name: 'Acme Ops',
          role: 'owner',
        },
        refreshAuth: vi.fn().mockResolvedValue(undefined),
      }}
    >
      {ui}
    </WorkspaceContext.Provider>,
  );
}

describe('WorkItemQueue (/w/[workspaceSlug]/work-items)', () => {
  beforeEach(() => {
    mockParams = { workspaceSlug: 'acme-ops' };
    mockSearch = '';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('renders loading status, displays badges and detail links, refetches on filter change, and clears filters on empty state', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      if (url.includes('kind=task') && url.includes('status=open')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_empty' } },
            { status: 200 },
          ),
        );
      }
      if (url.includes('kind=task')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [WORK_ITEM_2], nextCursor: null }, meta: { requestId: 'req_task' } },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: { items: [WORK_ITEM_1, WORK_ITEM_2], nextCursor: null },
            meta: { requestId: 'req_list' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);

    const loadingStatus = screen.getByRole('status');
    expect(loadingStatus.getAttribute('aria-live')).toBe('polite');
    expect(loadingStatus.textContent).toContain('Loading work items...');

    const link1 = await screen.findByRole('link', { name: 'Provision staging database access' });
    expect(link1.getAttribute('href')).toBe(`/w/acme-ops/work-items/${WORK_ITEM_1_ID}`);
    expect(screen.getByText('Assignee: Maya Member')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter by kind'), { target: { value: 'task' } });
    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'open' } });

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([req]) => String(req));
      expect(urls.some((u) => u.includes('kind=task') && u.includes('status=open'))).toBe(true);
    });

    expect(
      await screen.findByText('No work items match this filter — Create a Request or Task'),
    ).toBeTruthy();

    const clearFiltersBtn = screen.getAllByRole('button', { name: 'Clear filters' })[0];
    if (clearFiltersBtn === undefined) {
      throw new Error('Expected Clear filters button');
    }
    fireEvent.click(clearFiltersBtn);
    expect(
      await screen.findByRole('link', { name: 'Provision staging database access' }),
    ).toBeTruthy();
  });

  it('validates empty title in New Work Item dialog, submits POST, closes dialog, updates queue, and announces creation', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/work-items') && init?.method === 'POST') {
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                workItem: WORK_ITEM_2,
                auditEntry: {
                  ...AUDIT_1,
                  id: AUDIT_2_ID,
                  entityId: WORK_ITEM_2_ID,
                },
              },
              meta: { requestId: 'req_create' },
            },
            { status: 201 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          { data: { items: [], nextCursor: null }, meta: { requestId: 'req_list_empty' } },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);

    expect(await screen.findByText('No work items in this workspace yet')).toBeTruthy();

    // Open dialog using the header trigger
    const newItemTrigger = screen.getAllByRole('button', { name: 'New Work Item' })[0];
    if (newItemTrigger === undefined) {
      throw new Error('Expected New Work Item button');
    }
    fireEvent.click(newItemTrigger);
    const dialog = await screen.findByRole('dialog', { name: 'New Work Item' });

    // Submit empty title -> client-side validation sets aria-invalid and focuses title
    const createBtn = within(dialog).getByRole('button', { name: 'Create Work Item' });
    fireEvent.click(createBtn);

    const titleInput = within(dialog).getByLabelText('Title') as HTMLInputElement;
    await waitFor(() => {
      expect(titleInput.getAttribute('aria-invalid')).toBe('true');
      expect(titleInput.getAttribute('aria-describedby')).toBe('work-item-title-error');
      expect(document.activeElement).toBe(titleInput);
    });

    // Escape closes dialog, then reopen and submit valid item
    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    const reopenTrigger = screen.getAllByRole('button', { name: 'New Work Item' })[0];
    if (reopenTrigger === undefined) {
      throw new Error('Expected New Work Item button');
    }
    fireEvent.click(reopenTrigger);
    const reopened = await screen.findByRole('dialog', { name: 'New Work Item' });
    fireEvent.change(within(reopened).getByLabelText('Kind'), { target: { value: 'task' } });
    fireEvent.change(within(reopened).getByLabelText('Title'), {
      target: { value: 'Rotate API staging keys' },
    });
    fireEvent.click(within(reopened).getByRole('button', { name: 'Create Work Item' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    const statusBanner = screen.getByRole('status');
    expect(statusBanner.getAttribute('aria-live')).toBe('polite');
    expect(statusBanner.textContent).toContain('Created Work Item "Rotate API staging keys".');
    expect(screen.getByRole('link', { name: 'Rotate API staging keys' })).toBeTruthy();
  });

  it('renders role="alert" on queue load failure and retries cleanly', async () => {
    let attempts = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      attempts += 1;
      if (attempts === 1) {
        return Promise.resolve(
          createJsonResponse(
            {
              type: 'https://orbitdesk.example/problems/internal',
              title: 'Internal Error',
              status: 500,
              detail: 'Database unavailable.',
              code: 'INTERNAL_SERVER_ERROR',
              requestId: 'req_fail_1',
            },
            { status: 500 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          { data: { items: [WORK_ITEM_1], nextCursor: null }, meta: { requestId: 'req_ok' } },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Database unavailable.');
    expect(alert.textContent).toContain('req_fail_1');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByRole('link', { name: 'Provision staging database access' }),
    ).toBeTruthy();
  });

  it('debounces typing into one ?q= request and announces the in-flight search', async () => {
    let resolveSearch: ((response: Response) => void) | undefined;
    const pendingSearch = new Promise<Response>((resolve) => {
      resolveSearch = resolve;
    });

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      if (url.includes('q=staging')) {
        return pendingSearch;
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: { items: [WORK_ITEM_1, WORK_ITEM_2], nextCursor: null },
            meta: { requestId: 'req_list' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);
    await screen.findByRole('link', { name: 'Rotate API staging keys' });

    const searchInput = screen.getByLabelText('Search') as HTMLInputElement;
    for (const value of ['s', 'st', 'stag', 'staging']) {
      fireEvent.change(searchInput, { target: { value } });
    }

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Searching work items...');
    });

    const searchRequests = fetchMock.mock.calls
      .map(([req]) => String(req))
      .filter((url) => url.includes('/work-items?') && url.includes('q='));
    expect(searchRequests).toHaveLength(1);
    expect(searchRequests[0]).toContain('q=staging');

    if (resolveSearch === undefined) {
      throw new Error('Expected the search request to be pending');
    }
    resolveSearch(
      createJsonResponse(
        { data: { items: [WORK_ITEM_1], nextCursor: null }, meta: { requestId: 'req_search' } },
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Rotate API staging keys' })).toBeNull();
    });
    expect(screen.getByRole('link', { name: 'Provision staging database access' })).toBeTruthy();
  });

  it('shows the search no-results state and restores the queue from Clear search', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      if (url.includes('q=zzz')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_no_match' } },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: { items: [WORK_ITEM_1, WORK_ITEM_2], nextCursor: null },
            meta: { requestId: 'req_list' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);
    await screen.findByRole('link', { name: 'Provision staging database access' });

    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'zzz' } });

    expect(await screen.findByText('No work items found matching your search query.')).toBeTruthy();
    expect(window.location.search).toContain('q=zzz');

    const clearSearchButton = screen.getAllByRole('button', { name: 'Clear search' })[0];
    if (clearSearchButton === undefined) {
      throw new Error('Expected Clear search button');
    }
    fireEvent.click(clearSearchButton);

    expect(
      await screen.findByRole('link', { name: 'Provision staging database access' }),
    ).toBeTruthy();
    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('');
    expect(window.location.search).not.toContain('q=');
  });

  it('seeds the search input and the first request from the ?q= query param', async () => {
    mockSearch = 'q=staging';
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: { items: [WORK_ITEM_1], nextCursor: null },
            meta: { requestId: 'req_list' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);

    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('staging');

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([req]) => String(req));
      expect(urls.some((url) => url.includes('q=staging'))).toBe(true);
    });
  });
});

describe('WorkItemDetail (/w/[workspaceSlug]/work-items/[workItemId])', () => {
  beforeEach(() => {
    mockParams = { workspaceSlug: 'acme-ops', workItemId: WORK_ITEM_1_ID };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders fields and audit timeline, and updates status + version + audit timeline on transition', async () => {
    const updatedItem: WorkItem = {
      ...WORK_ITEM_1,
      status: 'in_progress',
      version: 2,
      updatedAt: '2026-11-24T11:00:00.000Z',
    };

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      if (url.endsWith(`/work-items/${WORK_ITEM_1_ID}`) && init?.method === 'PATCH') {
        const parsedBody = JSON.parse(String(init.body)) as { status: string; version: number };
        expect(parsedBody).toEqual({ status: 'in_progress', version: 1 });
        return Promise.resolve(
          createJsonResponse(
            {
              data: { workItem: updatedItem, auditEntry: AUDIT_2 },
              meta: { requestId: 'req_patch_ok' },
            },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              workItem: WORK_ITEM_1,
              approvals: [],
              attachments: [],
              auditEntries: [AUDIT_1],
            },
            meta: { requestId: 'req_detail' },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    expect(
      await screen.findByRole('heading', { name: 'Provision staging database access' }),
    ).toBeTruthy();
    expect(screen.getByText('v1')).toBeTruthy();
    expect(screen.getByText('work_item.created')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Start Work' }));

    await waitFor(() => {
      expect(screen.getByText('v2')).toBeTruthy();
      expect(screen.getByText('In Progress')).toBeTruthy();
    });

    expect(screen.getByText('work_item.updated (status: open → in_progress)')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Status updated to In Progress (v2).');
  });

  it('handles 409 VERSION_CONFLICT with role="alert" and Reload latest state button', async () => {
    let getCount = 0;
    const latestItem: WorkItem = {
      ...WORK_ITEM_1,
      status: 'completed',
      version: 3,
      updatedAt: '2026-11-24T12:00:00.000Z',
    };

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/members')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
            { status: 200 },
          ),
        );
      }
      if (url.endsWith(`/work-items/${WORK_ITEM_1_ID}`) && init?.method === 'PATCH') {
        return Promise.resolve(
          createJsonResponse(
            {
              type: 'https://orbitdesk.example/problems/version-conflict',
              title: 'Version Conflict',
              status: 409,
              detail: 'Work item has been modified by another user.',
              code: 'VERSION_CONFLICT',
              requestId: 'req_conflict_409',
            },
            { status: 409 },
          ),
        );
      }
      getCount += 1;
      const itemToReturn = getCount === 1 ? WORK_ITEM_1 : latestItem;
      const entriesToReturn = getCount === 1 ? [AUDIT_1] : [AUDIT_2, AUDIT_1];
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              workItem: itemToReturn,
              approvals: [],
              attachments: [],
              auditEntries: entriesToReturn,
            },
            meta: { requestId: `req_detail_${getCount}` },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    await screen.findByRole('heading', { name: 'Provision staging database access' });
    fireEvent.click(screen.getByRole('button', { name: 'Start Work' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Version Conflict');
    expect(alert.textContent).toContain('Work item has been modified by another user.');
    expect(alert.textContent).toContain('req_conflict_409');

    const reloadBtn = within(alert).getByRole('button', { name: 'Reload latest state' });
    fireEvent.click(reloadBtn);

    await waitFor(() => {
      expect(screen.getByText('v3')).toBeTruthy();
      expect(screen.getAllByText('Completed').length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
