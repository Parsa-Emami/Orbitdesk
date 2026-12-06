'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation.js';
import { createWorkspaceRequestSchema } from '@orbitdesk/contracts';
import { Alert, Button, FormField } from '@orbitdesk/ui';
import { ApiClientError, createWorkspace } from '../../../lib/api-client.js';

interface AlertErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

function slugifyWorkspaceName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export default function NewWorkspacePage() {
  const router = useRouter();
  const nameRef = React.useRef<HTMLInputElement>(null);
  const slugRef = React.useRef<HTMLInputElement>(null);

  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [alertError, setAlertError] = React.useState<AlertErrorState | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  function focusFirstInvalidField(errors: Record<string, string>) {
    const fieldOrder: Array<[string, React.RefObject<HTMLInputElement | null>]> = [
      ['name', nameRef],
      ['slug', slugRef],
    ];
    for (const [key, ref] of fieldOrder) {
      if (errors[key] !== undefined) {
        ref.current?.focus();
        return;
      }
    }
  }

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugEdited) {
      setSlug(slugifyWorkspaceName(nextName));
    }
  }

  function handleSlugChange(nextSlug: string) {
    setSlugEdited(true);
    setSlug(nextSlug);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAlertError(null);
    setFieldErrors({});

    const parsed = createWorkspaceRequestSchema.safeParse({ name, slug });
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (typeof field === 'string' && nextErrors[field] === undefined) {
          nextErrors[field] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      setAlertError({
        title: 'Validation Error',
        detail: 'Please correct the highlighted fields.',
      });
      focusFirstInvalidField(nextErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await createWorkspace(parsed.data);
      router.push(`/w/${encodeURIComponent(res.data.workspace.slug)}/work-items`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          router.push('/login?next=/workspaces/new');
          return;
        }
        setAlertError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
        if (err.errors.length > 0) {
          const nextErrors = err.getFieldErrorsMap();
          setFieldErrors(nextErrors);
          focusFirstInvalidField(nextErrors);
        } else if (err.code === 'DUPLICATE_WORKSPACE_SLUG') {
          setFieldErrors({ slug: err.detail });
          slugRef.current?.focus();
        } else {
          nameRef.current?.focus();
        }
      } else {
        setAlertError({
          title: 'Request Failed',
          detail: 'Unable to create workspace. Please try again.',
        });
        nameRef.current?.focus();
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <header className="mb-6 space-y-1">
          <p className="text-sm font-medium text-indigo-600">Orbitdesk</p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Create workspace</h1>
          <p className="text-sm text-slate-600">
            Set up a new team workspace for requests, tasks, and approvals.
          </p>
        </header>

        {alertError !== null ? (
          <div className="mb-4">
            <Alert variant="error" title={alertError.title} requestId={alertError.requestId}>
              {alertError.detail}
            </Alert>
          </div>
        ) : null}

        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <FormField
            ref={nameRef}
            id="workspace-name"
            name="name"
            type="text"
            label="Workspace name"
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            error={fieldErrors['name']}
            required
          />

          <FormField
            ref={slugRef}
            id="workspace-slug"
            name="slug"
            type="text"
            label="Workspace URL slug"
            helperText="3 to 40 characters: lowercase letters, digits, or hyphens."
            value={slug}
            onChange={(e) => handleSlugChange(e.target.value)}
            error={fieldErrors['slug']}
            required
          />

          <Button type="submit" isLoading={isSubmitting} className="w-full">
            Create workspace
          </Button>
        </form>
      </div>
    </main>
  );
}
