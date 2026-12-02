// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ATTACHMENT_BYTES } from '@orbitdesk/contracts';
import type {
  Approval,
  AttachmentMetadata,
  AuditEntryDto,
  Comment,
  WorkItem,
  WorkspaceMember,
  WorkspaceRole,
} from '@orbitdesk/contracts';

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
const APPROVAL_1_ID = '77777777-7777-4777-8777-777777777777';
const COMMENT_1_ID = '88888888-8888-4888-8888-888888888888';
const COMMENT_2_ID = '8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a';
const COMMENT_3_ID = '8b8b8b8b-8b8b-4b8b-8b8b-8b8b8b8b8b8b';
const ATTACHMENT_1_ID = '99999999-9999-4999-8999-999999999999';
const ATTACHMENT_2_ID = '9a9a9a9a-9a9a-4a9a-9a9a-9a9a9a9a9a9a';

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

const WORK_ITEM_IN_REVIEW: WorkItem = {
  ...WORK_ITEM_1,
  status: 'in_review',
  version: 2,
  updatedAt: '2026-11-24T12:00:00.000Z',
};

const PENDING_APPROVAL: Approval = {
  id: APPROVAL_1_ID,
  workspaceId: WORKSPACE_ID,
  workItemId: WORK_ITEM_1_ID,
  status: 'pending',
  requestedByUserId: OWNER_ID,
  approverId: MEMBER_ID,
  decidedByUserId: null,
  rationale: null,
  decidedAt: null,
  createdAt: '2026-11-24T12:00:00.000Z',
  updatedAt: '2026-11-24T12:00:00.000Z',
};

const COMMENT_1: Comment = {
  id: COMMENT_1_ID,
  workspaceId: WORKSPACE_ID,
  workItemId: WORK_ITEM_1_ID,
  authorId: OWNER_ID,
  body: 'Staging access is provisioned for the diagnostics window.',
  createdAt: '2026-11-24T14:00:00.000Z',
  updatedAt: '2026-11-24T14:00:00.000Z',
};

const ATTACHMENT_1: AttachmentMetadata = {
  id: ATTACHMENT_1_ID,
  workspaceId: WORKSPACE_ID,
  workItemId: WORK_ITEM_1_ID,
  uploadedByUserId: MEMBER_ID,
  fileName: 'staging-notes.txt',
  mimeType: 'text/plain',
  byteSize: 2048,
  storageKey: `${WORKSPACE_ID}_${WORK_ITEM_1_ID}_${ATTACHMENT_1_ID}`,
  checksumSha256: null,
  createdAt: '2026-11-24T15:00:00.000Z',
};

function renderWithWorkspace(
  ui: React.ReactElement,
  context: { userId?: string; role?: WorkspaceRole } = {},
) {
  const role = context.role ?? 'owner';
  const user =
    context.userId === MEMBER_ID
      ? { id: MEMBER_ID, email: 'maya@acme.test', displayName: 'Maya Member' }
      : { id: OWNER_ID, email: 'owner@acme.test', displayName: 'Olivia Owner' };

  return render(
    <WorkspaceContext.Provider
      value={{
        user,
        workspaces: [
          {
            id: WORKSPACE_ID,
            slug: 'acme-ops',
            name: 'Acme Ops',
            role,
          },
        ],
        activeWorkspace: {
          id: WORKSPACE_ID,
          slug: 'acme-ops',
          name: 'Acme Ops',
          role,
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

  it('loads additional pages with nextCursor and resets pagination when filters change', async () => {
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
      if (url.includes('kind=task')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [WORK_ITEM_2], nextCursor: null }, meta: { requestId: 'req_task' } },
            { status: 200 },
          ),
        );
      }
      const page = url.includes('cursor=cursor-page-2')
        ? { items: [WORK_ITEM_1, WORK_ITEM_2], nextCursor: null }
        : { items: [WORK_ITEM_1], nextCursor: 'cursor-page-2' };
      return Promise.resolve(
        createJsonResponse({ data: page, meta: { requestId: 'req_list' } }, { status: 200 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemsPage />);

    expect(
      await screen.findByRole('link', { name: 'Provision staging database access' }),
    ).toBeTruthy();

    const loadMoreButton = screen.getByRole('button', { name: 'Load more' });
    fireEvent.click(loadMoreButton);

    expect(await screen.findByRole('link', { name: 'Rotate API staging keys' })).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: 'Provision staging database access' }),
    ).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    const listUrls = fetchMock.mock.calls
      .map(([req]) => String(req))
      .filter((url) => url.includes('/work-items'));
    expect(listUrls.some((url) => url.includes('cursor=cursor-page-2'))).toBe(true);

    fireEvent.change(screen.getByLabelText('Filter by kind'), { target: { value: 'task' } });
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Provision staging database access' })).toBeNull();
      expect(screen.getByRole('link', { name: 'Rotate API staging keys' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    });
  });
});

interface DetailStubOptions {
  comments?: { items: Comment[]; nextCursor: string | null } | undefined;
  attachments?: AttachmentMetadata[] | undefined;
  handle?: ((url: string, init?: RequestInit) => Response | undefined) | undefined;
}

function stubDetailFetch({
  comments = { items: [], nextCursor: null },
  attachments = [],
  handle,
}: DetailStubOptions = {}) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const handled = handle?.(url, init);
    if (handled !== undefined) {
      return Promise.resolve(handled);
    }
    if (url.endsWith('/members')) {
      return Promise.resolve(
        createJsonResponse(
          { data: { members: MEMBERS }, meta: { requestId: 'req_m' } },
          { status: 200 },
        ),
      );
    }
    if (url.includes('/comments')) {
      return Promise.resolve(
        createJsonResponse(
          { data: comments, meta: { requestId: 'req_comments' } },
          { status: 200 },
        ),
      );
    }
    return Promise.resolve(
      createJsonResponse(
        {
          data: { workItem: WORK_ITEM_1, approvals: [], attachments, auditEntries: [AUDIT_1] },
          meta: { requestId: 'req_detail' },
        },
        { status: 200 },
      ),
    );
  });
}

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
      if (url.includes('/comments')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_comments' } },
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
      if (url.includes('/comments')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_comments' } },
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

  it('requests approval, excludes the requester from approver options, and shows the Pending badge', async () => {
    const submittedBodies: unknown[] = [];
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
      if (url.includes('/comments')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_comments' } },
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/submit-approval') && init?.method === 'POST') {
        submittedBodies.push(JSON.parse(String(init.body)));
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                workItem: WORK_ITEM_IN_REVIEW,
                approval: PENDING_APPROVAL,
                auditEntry: {
                  ...AUDIT_1,
                  id: AUDIT_2_ID,
                  entityType: 'approval',
                  entityId: APPROVAL_1_ID,
                  action: 'approval.submitted',
                },
              },
              meta: { requestId: 'req_submit' },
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

    expect(await screen.findByText('No active approval request')).toBeTruthy();
    const approverSelect = screen.getByLabelText('Approver');
    expect(within(approverSelect).queryByRole('option', { name: 'Olivia Owner' })).toBeNull();

    fireEvent.change(approverSelect, { target: { value: MEMBER_ID } });
    fireEvent.click(screen.getByRole('button', { name: 'Request Approval' }));

    expect(await screen.findByText('Pending')).toBeTruthy();
    expect(submittedBodies).toEqual([{ approverId: MEMBER_ID, version: 1 }]);
    expect(screen.getByRole('status').textContent).toContain('Submitted for approval (v2).');
  });

  it('disables the approval decisions for the requester with an explicit explanation', async () => {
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
      if (url.includes('/comments')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_comments' } },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              workItem: WORK_ITEM_IN_REVIEW,
              approvals: [PENDING_APPROVAL],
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

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />, { userId: OWNER_ID, role: 'owner' });

    await screen.findByRole('heading', { name: 'Provision staging database access' });
    expect(screen.getByText('Requesters cannot approve their own work item.')).toBeTruthy();

    for (const name of ['Approve', 'Request Changes', 'Reject']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('requires a rationale for Request Changes and Reject before sending the decision', async () => {
    const rejectedItem: WorkItem = {
      ...WORK_ITEM_IN_REVIEW,
      status: 'rejected',
      version: 3,
      updatedAt: '2026-11-24T13:00:00.000Z',
    };
    const rejectedApproval: Approval = {
      ...PENDING_APPROVAL,
      status: 'rejected',
      decidedByUserId: MEMBER_ID,
      rationale: 'Needs more detail.',
      decidedAt: '2026-11-24T13:00:00.000Z',
    };
    const decisionBodies: unknown[] = [];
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
      if (url.includes('/comments')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_comments' } },
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/approval/decide') && init?.method === 'POST') {
        decisionBodies.push(JSON.parse(String(init.body)));
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                workItem: rejectedItem,
                approval: rejectedApproval,
                auditEntry: {
                  ...AUDIT_1,
                  id: AUDIT_2_ID,
                  entityType: 'approval',
                  entityId: APPROVAL_1_ID,
                  action: 'approval.decided',
                },
              },
              meta: { requestId: 'req_decide' },
            },
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              workItem: WORK_ITEM_IN_REVIEW,
              approvals: [PENDING_APPROVAL],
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

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />, { userId: MEMBER_ID, role: 'member' });

    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));

    const rationaleInput = screen.getByLabelText('Rationale') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(rationaleInput.getAttribute('aria-invalid')).toBe('true');
      expect(rationaleInput.getAttribute('aria-describedby')).toContain('approval-rationale-error');
      expect(document.activeElement).toBe(rationaleInput);
    });
    expect(decisionBodies).toHaveLength(0);

    fireEvent.change(rationaleInput, { target: { value: 'Needs more detail.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));

    await waitFor(() => {
      expect(decisionBodies).toEqual([
        { decision: 'rejected', rationale: 'Needs more detail.', version: 2 },
      ]);
    });
    expect(
      await screen.findByText(
        'Approval recorded: Rejected. Work Item status is now Rejected (v3).',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText('Rejected').length).toBeGreaterThan(0);
  });

  it('shows an accessible alert with Reload latest state on a 409 approval conflict', async () => {
    const approvedApproval: Approval = {
      ...PENDING_APPROVAL,
      status: 'approved',
      decidedByUserId: MEMBER_ID,
      rationale: null,
      decidedAt: '2026-11-24T13:00:00.000Z',
    };
    let detailCalls = 0;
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
      if (url.includes('/comments')) {
        return Promise.resolve(
          createJsonResponse(
            { data: { items: [], nextCursor: null }, meta: { requestId: 'req_comments' } },
            { status: 200 },
          ),
        );
      }
      if (url.endsWith('/approval/decide') && init?.method === 'POST') {
        return Promise.resolve(
          createJsonResponse(
            {
              type: 'https://orbitdesk.example/problems/version-conflict',
              title: 'Version Conflict',
              status: 409,
              detail: 'Work item was modified by another request. Reload the latest version.',
              code: 'VERSION_CONFLICT',
              requestId: 'req_conflict_approval',
            },
            { status: 409 },
          ),
        );
      }
      detailCalls += 1;
      const workItem =
        detailCalls === 1
          ? WORK_ITEM_IN_REVIEW
          : { ...WORK_ITEM_IN_REVIEW, status: 'completed' as const, version: 3 };
      return Promise.resolve(
        createJsonResponse(
          {
            data: {
              workItem,
              approvals: detailCalls === 1 ? [PENDING_APPROVAL] : [approvedApproval],
              attachments: [],
              auditEntries: [AUDIT_1],
            },
            meta: { requestId: `req_detail_${detailCalls}` },
          },
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />, { userId: MEMBER_ID, role: 'member' });

    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Version Conflict');
    expect(alert.textContent).toContain('req_conflict_approval');

    fireEvent.click(within(alert).getByRole('button', { name: 'Reload latest state' }));

    await waitFor(() => {
      expect(screen.getByText('v3')).toBeTruthy();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders the comment thread and posts a new comment with an audit entry', async () => {
    const createdComment: Comment = {
      ...COMMENT_1,
      id: COMMENT_2_ID,
      body: 'Please attach the staging logs.',
    };
    const commentAudit: AuditEntryDto = {
      ...AUDIT_1,
      id: AUDIT_2_ID,
      entityType: 'comment',
      entityId: COMMENT_2_ID,
      action: 'comment.created',
      metadata: { workItemId: WORK_ITEM_1_ID },
    };
    const postedBodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      stubDetailFetch({
        comments: { items: [COMMENT_1], nextCursor: null },
        handle: (url, init) => {
          if (init?.method !== 'POST' || !url.includes('/comments')) {
            return undefined;
          }
          postedBodies.push(JSON.parse(String(init.body)));
          return createJsonResponse(
            {
              data: { comment: createdComment, auditEntry: commentAudit },
              meta: { requestId: 'req_comment' },
            },
            { status: 201 },
          );
        },
      }),
    );

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    expect(await screen.findByText(COMMENT_1.body)).toBeTruthy();
    expect(screen.getAllByText('Olivia Owner').length).toBeGreaterThan(0);

    const commentBox = screen.getByLabelText('Add a comment') as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole('button', { name: 'Post Comment' }));
    await waitFor(() => {
      expect(commentBox.getAttribute('aria-invalid')).toBe('true');
      expect(commentBox.getAttribute('aria-describedby')).toBe('comment-body-error');
      expect(document.activeElement).toBe(commentBox);
    });
    expect(postedBodies).toHaveLength(0);

    fireEvent.change(commentBox, { target: { value: '  Please attach the staging logs.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post Comment' }));

    await waitFor(() => {
      expect(postedBodies).toEqual([{ body: 'Please attach the staging logs.' }]);
    });
    expect(await screen.findByText('Please attach the staging logs.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Comment posted.');
    expect(screen.getByText('comment.created')).toBeTruthy();
  });

  it('loads the next page of comments through the cursor without duplicating entries', async () => {
    const secondPageComment: Comment = {
      ...COMMENT_1,
      id: COMMENT_3_ID,
      body: 'Follow-up: rotated the keys.',
      createdAt: '2026-11-24T16:00:00.000Z',
    };
    const commentUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      stubDetailFetch({
        handle: (url) => {
          if (!url.includes('/comments')) {
            return undefined;
          }
          commentUrls.push(url);
          const page = url.includes('cursor=cursor-page-2')
            ? { items: [secondPageComment], nextCursor: null }
            : { items: [COMMENT_1], nextCursor: 'cursor-page-2' };
          return createJsonResponse(
            { data: page, meta: { requestId: 'req_comments' } },
            { status: 200 },
          );
        },
      }),
    );

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    expect(await screen.findByText(COMMENT_1.body)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Follow-up: rotated the keys.')).toBeTruthy();
    expect(screen.getByText(COMMENT_1.body)).toBeTruthy();
    expect(commentUrls.some((url) => url.includes('cursor=cursor-page-2'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('lists attachments with a download link to the authenticated endpoint', async () => {
    vi.stubGlobal('fetch', stubDetailFetch({ attachments: [ATTACHMENT_1] }));

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    const downloadLink = await screen.findByRole('link', { name: 'Download staging-notes.txt' });
    expect(downloadLink.getAttribute('href')).toBe(
      `/api/workspaces/${WORKSPACE_ID}/work-items/${WORK_ITEM_1_ID}/attachments/${ATTACHMENT_1_ID}/download`,
    );
    expect(downloadLink.getAttribute('download')).toBe('staging-notes.txt');
    expect(screen.getByText(/2 KB/)).toBeTruthy();
  });

  it('uploads a valid text file through metadata registration and the stub PUT', async () => {
    const createdAttachment: AttachmentMetadata = {
      ...ATTACHMENT_1,
      id: ATTACHMENT_2_ID,
      fileName: 'deploy-notes.txt',
      byteSize: 11,
      storageKey: `${WORKSPACE_ID}_${WORK_ITEM_1_ID}_${ATTACHMENT_2_ID}`,
    };
    const attachmentAudit: AuditEntryDto = {
      ...AUDIT_1,
      id: AUDIT_2_ID,
      entityType: 'attachment',
      entityId: ATTACHMENT_2_ID,
      action: 'attachment.created',
      metadata: { workItemId: WORK_ITEM_1_ID },
    };
    const postedBodies: unknown[] = [];
    const putUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      stubDetailFetch({
        handle: (url, init) => {
          if (url.endsWith('/attachments') && init?.method === 'POST') {
            postedBodies.push(JSON.parse(String(init.body)));
            return createJsonResponse(
              {
                data: {
                  attachment: createdAttachment,
                  uploadUrl: `/api/storage/stub/${createdAttachment.storageKey}`,
                  storageKey: createdAttachment.storageKey,
                  auditEntry: attachmentAudit,
                },
                meta: { requestId: 'req_attach' },
              },
              { status: 201 },
            );
          }
          if (init?.method === 'PUT') {
            putUrls.push(url);
            return createJsonResponse(
              {
                data: {
                  storageKey: createdAttachment.storageKey,
                  byteSize: createdAttachment.byteSize,
                },
                meta: { requestId: 'req_put' },
              },
              { status: 200 },
            );
          }
          return undefined;
        },
      }),
    );

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    expect(await screen.findByText('No attachments yet.')).toBeTruthy();

    const file = new File(['hello world'], 'deploy-notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Upload attachment'), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));

    await waitFor(() => {
      expect(putUrls).toHaveLength(1);
    });
    expect(postedBodies).toEqual([
      { fileName: 'deploy-notes.txt', mimeType: 'text/plain', byteSize: 11 },
    ]);
    expect(putUrls[0]).toBe(`/api/storage/stub/${createdAttachment.storageKey}`);
    expect(await screen.findByText('deploy-notes.txt')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Uploaded "deploy-notes.txt".');
  });

  it('rejects oversized and disallowed files before any request', async () => {
    const postedBodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      stubDetailFetch({
        handle: (url, init) => {
          if (!url.endsWith('/attachments') || init?.method !== 'POST') {
            return undefined;
          }
          postedBodies.push(JSON.parse(String(init.body)));
          return createJsonResponse(
            { data: {}, meta: { requestId: 'req_unexpected' } },
            { status: 500 },
          );
        },
      }),
    );

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />);

    expect(await screen.findByText('No attachments yet.')).toBeTruthy();

    const fileInput = screen.getByLabelText('Upload attachment');
    const oversizedFile = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(oversizedFile, 'size', { value: MAX_ATTACHMENT_BYTES + 1 });

    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect((await screen.findByRole('alert')).textContent).toContain('File Too Large');

    const zipFile = new File(['x'], 'bundle.zip', { type: 'application/zip' });
    fireEvent.change(fileInput, { target: { files: [zipFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Unsupported File Type');
    });

    expect(postedBodies).toHaveLength(0);
  });

  it('hides Mark Completed on in_progress Requests while showing it on in_progress Tasks, and hides transition buttons for unrelated Members', async () => {
    const inProgressRequest: WorkItem = {
      ...WORK_ITEM_1,
      kind: 'request',
      status: 'in_progress',
      requesterId: OWNER_ID,
      assigneeId: null,
      version: 2,
    };

    vi.stubGlobal(
      'fetch',
      stubDetailFetch({
        handle: (url) => {
          if (url.endsWith(`/work-items/${WORK_ITEM_1_ID}`)) {
            return createJsonResponse(
              {
                data: {
                  workItem: inProgressRequest,
                  approvals: [],
                  attachments: [],
                  auditEntries: [AUDIT_1],
                },
                meta: { requestId: 'req_detail_req' },
              },
              { status: 200 },
            );
          }
          return undefined;
        },
      }),
    );

    const { unmount } = renderWithWorkspace(<WorkspaceWorkItemDetailPage />, {
      userId: OWNER_ID,
      role: 'owner',
    });

    await screen.findByRole('heading', { name: inProgressRequest.title });
    expect(screen.queryByRole('button', { name: 'Mark Completed' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel Work Item' })).toBeTruthy();
    unmount();

    // Unrelated Member (neither requester nor assignee) cannot see status transition buttons
    const { unmount: unmountMember } = renderWithWorkspace(<WorkspaceWorkItemDetailPage />, {
      userId: MEMBER_ID,
      role: 'member',
    });
    await screen.findByRole('heading', { name: inProgressRequest.title });
    expect(screen.queryByRole('button', { name: 'Cancel Work Item' })).toBeNull();
    unmountMember();

    // In-progress Task DOES show Mark Completed and Cancel Work Item for Owner/requester/assignee
    const inProgressTask: WorkItem = {
      ...WORK_ITEM_2,
      id: WORK_ITEM_1_ID,
      kind: 'task',
      status: 'in_progress',
      version: 2,
    };

    vi.stubGlobal(
      'fetch',
      stubDetailFetch({
        handle: (url) => {
          if (url.endsWith(`/work-items/${WORK_ITEM_1_ID}`)) {
            return createJsonResponse(
              {
                data: {
                  workItem: inProgressTask,
                  approvals: [],
                  attachments: [],
                  auditEntries: [AUDIT_1],
                },
                meta: { requestId: 'req_detail_task' },
              },
              { status: 200 },
            );
          }
          return undefined;
        },
      }),
    );

    renderWithWorkspace(<WorkspaceWorkItemDetailPage />, { userId: MEMBER_ID, role: 'member' });
    await screen.findByRole('heading', { name: inProgressTask.title });
    expect(screen.getByRole('button', { name: 'Mark Completed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel Work Item' })).toBeTruthy();
  });
});
