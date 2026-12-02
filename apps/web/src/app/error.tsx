'use client';

import * as React from 'react';
import { RouteErrorBoundary } from '../features/errors/route-error-boundary.js';

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string | undefined };
  reset: () => void;
}) {
  return <RouteErrorBoundary error={error} reset={reset} />;
}
