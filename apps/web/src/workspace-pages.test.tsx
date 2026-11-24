// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pushMock = vi.fn();
let mockParams: Record<string, string> = {};
let mockPathname = '/';

vi.mock('next/navigation.js', () => ({
  useRouter: () => ({
    push: pushMock,
  }),
  useParams: () => mockParams,
  usePathname: () => mockPathname,
}));

import AcceptInvitationPage from './app/invitations/[token]/page.js';
import WorkspaceLayout from './app/w/[workspaceSlug]/layout.js';
import WorkspaceMembersPage from './app/w/[workspaceSlug]/members/page.js';
import NewWorkspacePage from './app/workspaces/new/page.js';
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

function submitParentForm(element: HTMLElement): void {
  const form = element.closest('form');
  if (form === null) {
    throw new Error('Expected element to be inside a <form>');
  }
  fireEvent.submit(form);
}

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const WORKSPACE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORKSPACE_2_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const INVITATION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('NewWorkspacePage (/workspaces/new)', () => {
  beforeEach(() => {
    pushMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('validates name/slug, shows role="alert" on 409 DUPLICATE_WORKSPACE_SLUG, and routes on 201', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            type: 'https://orbitdesk.example/problems/duplicate-workspace-slug',
            title: 'Duplicate Workspace Slug',
            status: 409,
            detail: 'A workspace with this slug already exists.',
            code: 'DUPLICATE_WORKSPACE_SLUG',
            requestId: 'req_dup_slug',
          },
          { status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              workspace: {
                id: WORKSPACE_ID,
                slug: 'acme-ops',
                name: 'Acme Ops',
                createdByUserId: OWNER_ID,
                role: 'owner',
                createdAt: '2026-11-24T10:00:00.000Z',
                updatedAt: '2026-11-24T10:00:00.000Z',
              },
            },
            meta: { requestId: 'req_ws_ok' },
          },
          { status: 201 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<NewWorkspacePage />);

    const nameInput = screen.getByLabelText('Workspace name') as HTMLInputElement;
    const slugInput = screen.getByLabelText('Workspace URL slug') as HTMLInputElement;

    // Invalid empty submit
    submitParentForm(nameInput);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');

    // Auto-slugify from name
    fireEvent.change(nameInput, { target: { value: 'Acme Ops' } });
    expect(slugInput.value).toBe('acme-ops');

    // 409 duplicate slug
    submitParentForm(nameInput);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Duplicate Workspace Slug');
    expect(alert.textContent).toContain('req_dup_slug');

    // 201 success -> redirect to /w/acme-ops/work-items
    submitParentForm(nameInput);
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/w/acme-ops/work-items');
    });
  });
});

describe('WorkspaceLayout (/w/[workspaceSlug]/layout)', () => {
  beforeEach(() => {
    pushMock.mockReset();
    mockParams = { workspaceSlug: 'acme-ops' };
    mockPathname = '/w/acme-ops/members';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders active Workspace and Role and switches workspaces via keyboard-accessible select', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse(
        {
          data: {
            user: { id: OWNER_ID, email: 'owner@example.com', displayName: 'Owner' },
            workspaces: [
              { id: WORKSPACE_ID, slug: 'acme-ops', name: 'Acme Ops', role: 'owner' },
              { id: WORKSPACE_2_ID, slug: 'beta-team', name: 'Beta Team', role: 'member' },
            ],
          },
          meta: { requestId: 'req_me_1' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <WorkspaceLayout>
        <div>Workspace child content</div>
      </WorkspaceLayout>,
    );

    expect(await screen.findByText('Workspace child content')).toBeTruthy();
    expect(screen.getByText('Role: Owner')).toBeTruthy();

    const switcher = screen.getByLabelText('Switch workspace') as HTMLSelectElement;
    expect(switcher.className).toContain('focus-visible:ring-2');
    fireEvent.change(switcher, { target: { value: 'beta-team' } });
    expect(pushMock).toHaveBeenCalledWith('/w/beta-team/work-items');
  });

  it('renders Access Denied with role="alert" and hides children on unauthorized workspace slug', async () => {
    mockParams = { workspaceSlug: 'secret-ws' };
    mockPathname = '/w/secret-ws/work-items';

    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse(
        {
          data: {
            user: { id: OWNER_ID, email: 'owner@example.com', displayName: 'Owner' },
            workspaces: [{ id: WORKSPACE_ID, slug: 'acme-ops', name: 'Acme Ops', role: 'owner' }],
          },
          meta: { requestId: 'req_me_2' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <WorkspaceLayout>
        <div>Secret child content</div>
      </WorkspaceLayout>,
    );

    expect(await screen.findByRole('heading', { name: 'Access Denied' })).toBeTruthy();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('secret-ws');
    expect(screen.queryByText('Secret child content')).toBeNull();
  });
});

describe('AcceptInvitationPage (/invitations/[token])', () => {
  beforeEach(() => {
    pushMock.mockReset();
    mockParams = { token: 'inv_token_1234567890abcdef' };
    mockPathname = '/invitations/inv_token_1234567890abcdef';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('prompts unauthenticated user to sign in or create an account', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/unauthenticated',
          title: 'Unauthenticated',
          status: 401,
          detail: 'Authentication is required.',
          code: 'UNAUTHENTICATED',
          requestId: 'req_401',
        },
        { status: 401 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<AcceptInvitationPage />);

    const signInLink = await screen.findByRole('link', { name: 'Sign in to accept' });
    expect(signInLink.getAttribute('href')).toBe(
      '/login?next=%2Finvitations%2Finv_token_1234567890abcdef',
    );
  });

  it('renders role="alert" on 422/410 errors and redirects to /w/[slug]/work-items on 200', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              user: { id: MEMBER_ID, email: 'invitee@example.com', displayName: 'Invitee' },
              workspaces: [],
            },
            meta: { requestId: 'req_me_inv' },
          },
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            type: 'https://orbitdesk.example/problems/invitation-email-mismatch',
            title: 'Invitation Email Mismatch',
            status: 422,
            detail: 'This invitation was issued for a different email address.',
            code: 'INVITATION_EMAIL_MISMATCH',
            requestId: 'req_mismatch',
          },
          { status: 422 },
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              workspace: { id: WORKSPACE_ID, slug: 'acme-ops', name: 'Acme Ops', role: 'admin' },
            },
            meta: { requestId: 'req_acc_ok' },
          },
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<AcceptInvitationPage />);

    const acceptBtn = await screen.findByRole('button', { name: 'Accept invitation' });
    fireEvent.click(acceptBtn);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invitation Email Mismatch');
    expect(alert.textContent).toContain('req_mismatch');

    fireEvent.click(acceptBtn);
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/w/acme-ops/work-items');
    });
  });
});

describe('WorkspaceMembersPage (/w/[workspaceSlug]/members)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderWithWorkspaceRole(role: 'owner' | 'admin' | 'member') {
    const userId = role === 'owner' ? OWNER_ID : role === 'admin' ? ADMIN_ID : MEMBER_ID;
    return render(
      <WorkspaceContext.Provider
        value={{
          user: { id: userId, email: `${role}@example.com`, displayName: role.toUpperCase() },
          workspaces: [{ id: WORKSPACE_ID, slug: 'acme-ops', name: 'Acme Ops', role }],
          activeWorkspace: { id: WORKSPACE_ID, slug: 'acme-ops', name: 'Acme Ops', role },
          refreshAuth: async () => {},
        }}
      >
        <WorkspaceMembersPage />
      </WorkspaceContext.Provider>,
    );
  }

  it('lists members and invitations for Owner, invites via Dialog, revokes, and surfaces 409 LAST_OWNER_PROTECTED', async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url.endsWith('/members') && method === 'GET') {
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                members: [
                  {
                    userId: OWNER_ID,
                    displayName: 'Alice Owner',
                    email: 'owner@example.com',
                    role: 'owner',
                    joinedAt: '2026-11-24T10:00:00.000Z',
                  },
                  {
                    userId: MEMBER_ID,
                    displayName: 'Bob Member',
                    email: 'member@example.com',
                    role: 'member',
                    joinedAt: '2026-11-24T11:00:00.000Z',
                  },
                ],
              },
              meta: { requestId: 'req_m_list' },
            },
            { status: 200 },
          ),
        );
      }

      if (url.endsWith('/invitations') && method === 'GET') {
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                invitations: [
                  {
                    id: INVITATION_ID,
                    workspaceId: WORKSPACE_ID,
                    email: 'pending@example.com',
                    role: 'member',
                    invitedByUserId: OWNER_ID,
                    status: 'pending',
                    expiresAt: '2026-12-01T10:00:00.000Z',
                    acceptedAt: null,
                    revokedAt: null,
                    createdAt: '2026-11-24T10:00:00.000Z',
                  },
                ],
              },
              meta: { requestId: 'req_i_list' },
            },
            { status: 200 },
          ),
        );
      }

      if (url.endsWith('/invitations') && method === 'POST') {
        return Promise.resolve(
          createJsonResponse(
            {
              data: {
                invitation: {
                  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                  workspaceId: WORKSPACE_ID,
                  email: 'newbie@example.com',
                  role: 'admin',
                  invitedByUserId: OWNER_ID,
                  status: 'pending',
                  expiresAt: '2026-12-01T10:00:00.000Z',
                  acceptedAt: null,
                  revokedAt: null,
                  createdAt: '2026-11-24T12:00:00.000Z',
                },
                token: 'raw_invite_token_123456',
                inviteUrl: '/invitations/raw_invite_token_123456',
              },
              meta: { requestId: 'req_i_create' },
            },
            { status: 201 },
          ),
        );
      }

      if (url.endsWith(`/invitations/${INVITATION_ID}`) && method === 'DELETE') {
        return Promise.resolve(new Response(null, { status: 204 }));
      }

      if (url.endsWith(`/members/${OWNER_ID}`) && method === 'PATCH') {
        return Promise.resolve(
          createJsonResponse(
            {
              type: 'https://orbitdesk.example/problems/last-owner-protected',
              title: 'Last Owner Protected',
              status: 409,
              detail: 'A workspace must retain at least one owner.',
              code: 'LAST_OWNER_PROTECTED',
              requestId: 'req_last_owner',
            },
            { status: 409 },
          ),
        );
      }

      return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspaceRole('owner');

    expect(await screen.findByText('Alice Owner (You)')).toBeTruthy();
    expect(screen.getByText('pending@example.com')).toBeTruthy();

    // Open Radix Dialog to invite member
    fireEvent.click(screen.getByRole('button', { name: 'Invite member' }));
    const dialog = screen.getByRole('dialog', { name: 'Invite workspace member' });
    fireEvent.change(within(dialog).getByLabelText('Email address'), {
      target: { value: 'newbie@example.com' },
    });
    fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: 'admin' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));

    expect(await screen.findByText('newbie@example.com')).toBeTruthy();

    // Revoke pending invitation
    fireEvent.click(
      screen.getByRole('button', { name: 'Revoke invitation for pending@example.com' }),
    );
    await waitFor(() => {
      expect(screen.getByText('revoked')).toBeTruthy();
    });

    // Trigger 409 LAST_OWNER_PROTECTED
    fireEvent.change(screen.getByLabelText('Role for Alice Owner'), {
      target: { value: 'member' },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Last Owner Protected');
    expect(alert.textContent).toContain('req_last_owner');
  });

  it('hides invite, role-edit, remove, and invitations list for Member role', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            members: [
              {
                userId: MEMBER_ID,
                displayName: 'Bob Member',
                email: 'member@example.com',
                role: 'member',
                joinedAt: '2026-11-24T11:00:00.000Z',
              },
            ],
          },
          meta: { requestId: 'req_m_only' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderWithWorkspaceRole('member');

    expect(await screen.findByText('Bob Member (You)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invite member' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole('heading', { level: 2, name: /^Invitations/ })).toBeNull();
  });
});
