'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation.js';
import { loginRequestSchema } from '@orbitdesk/contracts';
import { Alert, Button, FOCUS_RING_CLASSES, FormField } from '@orbitdesk/ui';
import {
  ApiClientError,
  loginUser,
  resolvePostAuthRedirect,
  sanitizeNextRedirect,
} from '../../../lib/api-client.js';

interface AlertErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const safeNext = sanitizeNextRedirect(searchParams.get('next'));
  const emailRef = React.useRef<HTMLInputElement>(null);
  const passwordRef = React.useRef<HTMLInputElement>(null);

  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [alertError, setAlertError] = React.useState<AlertErrorState | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  function focusFirstInvalidField(errors: Record<string, string>) {
    const fieldOrder: Array<[string, React.RefObject<HTMLInputElement | null>]> = [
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

    const parsed = loginRequestSchema.safeParse({ email, password });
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
      const res = await loginUser(parsed.data);
      router.push(resolvePostAuthRedirect({ next: safeNext, workspaces: res.data.workspaces }));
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
        } else {
          emailRef.current?.focus();
        }
      } else {
        setAlertError({
          title: 'Request Failed',
          detail: 'Unable to complete the request. Please try again.',
        });
        emailRef.current?.focus();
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
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Sign in</h1>
          <p className="text-sm text-slate-600">
            Access your workspace requests, tasks, and approvals.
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
            autoComplete="current-password"
            label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fieldErrors['password']}
            required
          />

          <Button type="submit" isLoading={isSubmitting} className="w-full">
            Sign in
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Need an account?{' '}
          <a
            href={
              safeNext !== null ? `/register?next=${encodeURIComponent(safeNext)}` : '/register'
            }
            className={`font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES} rounded`}
          >
            Create an account
          </a>
        </p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense fallback={null}>
      <LoginForm />
    </React.Suspense>
  );
}
