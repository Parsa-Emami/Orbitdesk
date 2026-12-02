'use client';

import * as React from 'react';
import { Alert, Button } from '@orbitdesk/ui';
import { ApiClientError } from '../../lib/api-client.js';

export interface RouteErrorBoundaryProps {
  error: Error & { digest?: string | undefined };
  reset: () => void;
  fallbackTitle?: string | undefined;
}

export function RouteErrorBoundary({
  error,
  reset,
  fallbackTitle = 'Something went wrong',
}: RouteErrorBoundaryProps) {
  const digest = error.digest;
  const isApiError = error instanceof ApiClientError;
  const title = isApiError ? error.title : fallbackTitle;
  const detail = isApiError
    ? error.detail
    : 'An unexpected error occurred while loading this page. Please try again.';
  const requestId = isApiError ? (error.requestId ?? digest) : digest;

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col justify-center gap-4 px-6 py-12">
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <Alert variant="error" title={title} requestId={requestId}>
          {detail}
        </Alert>

        <div className="mt-4 flex items-center gap-3">
          <Button type="button" onClick={reset}>
            Try again
          </Button>
        </div>
      </div>
    </main>
  );
}
