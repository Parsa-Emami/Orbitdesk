'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation.js';
import { registerRequestSchema } from '@orbitdesk/contracts';
import { Alert, Button, FOCUS_RING_CLASSES, FormField } from '@orbitdesk/ui';
import {
  ApiClientError,
  registerUser,
  resolvePostAuthRedirect,
  sanitizeNextRedirect,
} from '../../../lib/api-client.js';

interface AlertErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeNextRedirect(searchParams.get('next'));
  const displayNameRef = React.useRef<HTMLInputElement>(null);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const passwordRef = React.useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [alertError, setAlertError] = React.useState<AlertErrorState | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  function focusFirstInvalidField(errors: Record<string, string>) {
    const fieldOrder: Array<[string, React.RefObject<HTMLInputElement | null>]> = [
      ['displayName', displayNameRef],
      ['email', emailRef],
      ['password', passwordRef],
    ];
    for (const [key, ref] of fieldOrder) {
      if (errors[key] !== undefined) {
        ref.current?.focus();
        return;
      }
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAlertError(null);
    setFieldErrors({});

    const parsed = registerRequestSchema.safeParse({ displayName, email, password });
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
      await registerUser(parsed.data);
      router.push(resolvePostAuthRedirect({ next: safeNext, workspaces: [] }));
    } catch (err) {
      if (err instanceof ApiClientError) {
        setAlertError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
        if (err.errors.length > 0) {
          const nextErrors = err.getFieldErrorsMap();
          setFieldErrors(nextErrors);
          focusFirstInvalidField(nextErrors);
        } else if (err.status === 409) {
          setFieldErrors({ email: err.detail });
          emailRef.current?.focus();
        } else {
          displayNameRef.current?.focus();
        }
      } else {
        setAlertError({
          title: 'Request Failed',
          detail: 'Unable to complete the request. Please try again.',
        });
        displayNameRef.current?.focus();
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
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Create account</h1>
          <p className="text-sm text-slate-600">
            Start managing requests, tasks, and approvals with your team.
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
            ref={displayNameRef}
            id="displayName"
            name="displayName"
            type="text"
            autoComplete="name"
            label="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            error={fieldErrors['displayName']}
            required
          />

          <FormField
            ref={emailRef}
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            label="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors['email']}
            required
          />

          <FormField
            ref={passwordRef}
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            label="Password"
            helperText="Use at least 12 characters."
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fieldErrors['password']}
            required
          />

          <Button type="submit" isLoading={isSubmitting} className="w-full">
            Create account
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Already have an account?{' '}
          <a
            href={safeNext !== null ? `/login?next=${encodeURIComponent(safeNext)}` : '/login'}
            className={`font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES} rounded`}
          >
            Sign in
          </a>
        </p>
      </div>
    </main>
  );
}

export default function RegisterPage() {
  return (
    <React.Suspense fallback={null}>
      <RegisterForm />
    </React.Suspense>
  );
}
