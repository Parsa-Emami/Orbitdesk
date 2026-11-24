'use client';

import * as React from 'react';
import { useParams, useRouter } from 'next/navigation.js';
import type { AuthUser } from '@orbitdesk/contracts';
import { Alert, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import { acceptInvitation, ApiClientError, getCurrentAuth } from '../../../lib/api-client.js';

interface AlertErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

export default function AcceptInvitationPage() {
  const params = useParams<{ token?: string }>();
  const router = useRouter();
  const token = typeof params.token === 'string' ? params.token : '';

  const [user, setUser] = React.useState<AuthUser | null>(null);
  const [isLoadingAuth, setIsLoadingAuth] = React.useState(true);
  const [isUnauthenticated, setIsUnauthenticated] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [alertError, setAlertError] = React.useState<AlertErrorState | null>(null);

  React.useEffect(() => {
    let active = true;
    async function load() {
      setIsLoadingAuth(true);
      setAlertError(null);
      try {
        const res = await getCurrentAuth();
        if (active) {
          setUser(res.data.user);
          setIsUnauthenticated(false);
        }
      } catch (err) {
        if (!active) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          setIsUnauthenticated(true);
        } else if (err instanceof ApiClientError) {
          setAlertError({
            title: err.title,
            detail: err.detail,
            requestId: err.requestId,
          });
        } else {
          setAlertError({
            title: 'Request Failed',
            detail: 'Unable to check your session. Please try again.',
          });
        }
      } finally {
        if (active) {
          setIsLoadingAuth(false);
        }
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  async function handleAccept() {
    if (token.length === 0) {
      return;
    }
    setAlertError(null);
    setIsSubmitting(true);
    try {
      const res = await acceptInvitation(token);
      router.push(`/w/${encodeURIComponent(res.data.workspace.slug)}/work-items`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          setIsUnauthenticated(true);
          return;
        }
        setAlertError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setAlertError({
          title: 'Request Failed',
          detail: 'Unable to accept this invitation. Please try again.',
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const nextUrl = encodeURIComponent(`/invitations/${token}`);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <header className="mb-6 space-y-1">
          <p className="text-sm font-medium text-indigo-600">Orbitdesk</p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Workspace invitation
          </h1>
          <p className="text-sm text-slate-600">
            Accept your 7-day single-use invitation to join the workspace.
          </p>
        </header>

        {alertError !== null ? (
          <div className="mb-4">
            <Alert variant="error" title={alertError.title} requestId={alertError.requestId}>
              {alertError.detail}
            </Alert>
          </div>
        ) : null}

        {isLoadingAuth ? (
          <div role="status" aria-live="polite" className="text-sm text-slate-600">
            Checking your session...
          </div>
        ) : isUnauthenticated ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              Sign in or create an account with the invited email address to accept this invitation.
            </p>
            <div className="flex flex-wrap gap-3">
              <a
                href={`/login?next=${nextUrl}`}
                className={`inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-700 ${FOCUS_RING_CLASSES}`}
              >
                Sign in to accept
              </a>
              <a
                href={`/register?next=${nextUrl}`}
                className={`inline-flex h-9 items-center justify-center rounded-md border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 ${FOCUS_RING_CLASSES}`}
              >
                Create account
              </a>
            </div>
          </div>
        ) : user !== null ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              Signed in as <span className="font-medium text-slate-900">{user.email}</span>.
            </p>
            <Button
              type="button"
              isLoading={isSubmitting}
              onClick={() => void handleAccept()}
              className="w-full"
            >
              Accept invitation
            </Button>
          </div>
        ) : null}
      </div>
    </main>
  );
}
