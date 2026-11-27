'use client';

import * as React from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation.js';
import type { AuthResponse, WorkspaceRole } from '@orbitdesk/contracts';
import { Alert, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import { NotificationsPanel } from '../../../features/workspace/notifications-panel.js';
import { WorkspaceContext } from '../../../features/workspace/workspace-context.js';
import { ApiClientError, getCurrentAuth, logoutUser } from '../../../lib/api-client.js';

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
};

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const params = useParams<{ workspaceSlug?: string }>();
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const routerRef = React.useRef(router);
  routerRef.current = router;
  const pathnameRef = React.useRef(pathname);
  pathnameRef.current = pathname;
  const workspaceSlug = typeof params.workspaceSlug === 'string' ? params.workspaceSlug : '';

  const [auth, setAuth] = React.useState<AuthResponse | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
    requestId?: string | undefined;
  } | null>(null);
  const [isSigningOut, setIsSigningOut] = React.useState(false);

  const loadAuth = React.useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await getCurrentAuth();
      setAuth(res.data);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        routerRef.current.push(`/login?next=${encodeURIComponent(pathnameRef.current)}`);
        return;
      }
      if (err instanceof ApiClientError) {
        setLoadError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setLoadError({
          title: 'Unable to Load Workspace',
          detail: 'Could not verify your session. Please try again.',
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadAuth();
  }, [loadAuth, workspaceSlug]);

  async function handleSignOut() {
    setIsSigningOut(true);
    try {
      await logoutUser();
    } catch {
      // Proceed to login even if session was already invalidated
    } finally {
      setIsSigningOut(false);
      router.push('/login');
    }
  }

  if (isLoading) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-10">
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm"
        >
          Loading workspace...
        </div>
      </main>
    );
  }

  if (loadError !== null || auth === null) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <Alert
          variant="error"
          title={loadError?.title ?? 'Unable to Load Workspace'}
          requestId={loadError?.requestId}
        >
          {loadError?.detail ?? 'Could not load workspace context.'}
        </Alert>
      </main>
    );
  }

  const activeWorkspace = auth.workspaces.find((w) => w.slug === workspaceSlug);

  if (activeWorkspace === undefined) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Access Denied</h1>
          <div className="mt-4">
            <Alert variant="error" title="Workspace Access Denied">
              You do not have access to workspace <span className="font-mono">{workspaceSlug}</span>
              .
            </Alert>
          </div>
          <div className="mt-6 space-y-3">
            {auth.workspaces.length > 0 ? (
              <div>
                <p className="text-sm font-medium text-slate-700">Your workspaces:</p>
                <ul className="mt-2 space-y-1">
                  {auth.workspaces.map((ws) => (
                    <li key={ws.id}>
                      <a
                        href={`/w/${encodeURIComponent(ws.slug)}/work-items`}
                        className={`inline-block rounded text-sm font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
                      >
                        {ws.name} ({ROLE_LABELS[ws.role]})
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <a
                href="/workspaces/new"
                className={`inline-block rounded text-sm font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
              >
                Create a new workspace
              </a>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const encodedSlug = encodeURIComponent(activeWorkspace.slug);
  const workItemsHref = `/w/${encodedSlug}/work-items`;
  const membersHref = `/w/${encodedSlug}/members`;

  return (
    <WorkspaceContext.Provider
      value={{
        user: auth.user,
        workspaces: auth.workspaces,
        activeWorkspace,
        refreshAuth: loadAuth,
      }}
    >
      <div className="min-h-screen bg-slate-50">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-semibold text-indigo-600">Orbitdesk</span>
              <span aria-hidden="true" className="text-slate-300">
                /
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">{activeWorkspace.name}</p>
                <p className="font-mono text-xs text-slate-500">{activeWorkspace.slug}</p>
              </div>
              <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                Role: {ROLE_LABELS[activeWorkspace.role]}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label htmlFor="workspace-switcher" className="sr-only">
                  Switch workspace
                </label>
                <select
                  id="workspace-switcher"
                  aria-label="Switch workspace"
                  value={activeWorkspace.slug}
                  onChange={(e) => {
                    const nextSlug = e.target.value;
                    if (nextSlug.length > 0 && nextSlug !== activeWorkspace.slug) {
                      router.push(`/w/${encodeURIComponent(nextSlug)}/work-items`);
                    }
                  }}
                  className={`h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 ${FOCUS_RING_CLASSES}`}
                >
                  {auth.workspaces.map((ws) => (
                    <option key={ws.id} value={ws.slug}>
                      {ws.name} ({ROLE_LABELS[ws.role]})
                    </option>
                  ))}
                </select>
              </div>

              <a
                href="/workspaces/new"
                className={`rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 ${FOCUS_RING_CLASSES}`}
              >
                New workspace
              </a>

              <NotificationsPanel
                workspaceId={activeWorkspace.id}
                workspaceSlug={activeWorkspace.slug}
              />

              <Button
                variant="secondary"
                size="sm"
                isLoading={isSigningOut}
                onClick={() => void handleSignOut()}
              >
                Sign out
              </Button>
            </div>
          </div>

          <nav aria-label="Workspace navigation" className="mx-auto flex max-w-5xl gap-6 px-6">
            <a
              href={workItemsHref}
              aria-current={pathname.startsWith(workItemsHref) ? 'page' : undefined}
              className={`border-b-2 py-2.5 text-sm font-medium ${
                pathname.startsWith(workItemsHref)
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              } ${FOCUS_RING_CLASSES}`}
            >
              Work Items
            </a>
            <a
              href={membersHref}
              aria-current={pathname.startsWith(membersHref) ? 'page' : undefined}
              className={`border-b-2 py-2.5 text-sm font-medium ${
                pathname.startsWith(membersHref)
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              } ${FOCUS_RING_CLASSES}`}
            >
              Members &amp; Invitations
            </a>
          </nav>
        </header>

        <main className="mx-auto max-w-5xl px-6 py-8">{children}</main>
      </div>
    </WorkspaceContext.Provider>
  );
}
