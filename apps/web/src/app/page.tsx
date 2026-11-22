import { Alert, Button } from '@orbitdesk/ui';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-6 px-6 py-12">
      <header className="space-y-2">
        <p className="text-sm font-medium text-indigo-600">Orbitdesk</p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
          Workspace Operations Shell
        </h1>
        <p className="text-base text-slate-600">
          Manage requests, tasks, comments, and atomic single-stage approvals across workspaces.
        </p>
      </header>

      <Alert variant="info" title="Same-Origin API Proxy Ready">
        All client requests to <code>/api/*</code> are proxied to the Orbitdesk API service.
      </Alert>

      <div className="flex items-center gap-3">
        <Button variant="primary">Get Started</Button>
        <Button variant="secondary">Documentation</Button>
      </div>
    </main>
  );
}
