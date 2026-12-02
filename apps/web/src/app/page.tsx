import * as React from 'react';
import LinkImport from 'next/link.js';
import { FOCUS_RING_CLASSES } from '@orbitdesk/ui';

type NextLinkComponent = React.ComponentType<{
  href: string;
  className?: string;
  children: React.ReactNode;
}>;

const linkModule: unknown = LinkImport;
const Link: NextLinkComponent =
  typeof linkModule === 'object' && linkModule !== null && 'default' in linkModule
    ? (linkModule as { default: NextLinkComponent }).default
    : (linkModule as NextLinkComponent);

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-6 px-6 py-12">
      <header className="space-y-2">
        <p className="text-sm font-medium text-indigo-600">Orbitdesk</p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
          Workspace Operations Shell
        </h1>
        <p className="text-base text-slate-600">
          Manage requests, tasks, comments, and atomic single-stage approvals with immutable audit
          history across your team workspaces.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/login"
          className={`inline-flex h-10 items-center justify-center rounded-md bg-indigo-600 px-4 text-sm font-medium text-white transition-colors hover:bg-indigo-700 ${FOCUS_RING_CLASSES}`}
        >
          Sign in
        </Link>
        <Link
          href="/register"
          className={`inline-flex h-10 items-center justify-center rounded-md border border-slate-200 bg-white px-4 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-50 ${FOCUS_RING_CLASSES}`}
        >
          Create account
        </Link>
      </div>
    </main>
  );
}
