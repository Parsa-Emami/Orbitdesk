// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pushMock = vi.fn();
let mockSearch = '';

vi.mock('next/navigation.js', () => ({
  useRouter: () => ({
    push: pushMock,
  }),
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

import LoginPage from './app/(auth)/login/page.js';
import RegisterPage from './app/(auth)/register/page.js';
import { ApiClientError, loginUser, resolvePostAuthRedirect } from './lib/api-client.js';

function submitParentForm(input: HTMLElement): void {
  const form = input.closest('form');
  if (form === null) {
    throw new Error('Expected input to be inside a <form>');
  }
  fireEvent.submit(form);
}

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

describe('api-client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses RFC 9457 problem+json responses (401, 422, 429 with Retry-After) into ApiClientError', async () => {
    const fetch422 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/validation-error',
          title: 'Validation Error',
          status: 422,
          detail: 'Request validation failed.',
          code: 'VALIDATION_ERROR',
          requestId: 'req_422_test',
          errors: [
            { field: 'email', message: 'Invalid email' },
            { field: 'password', message: 'Password required' },
          ],
        },
        { status: 422 },
      ),
    );

    let captured422: unknown;
    try {
      await loginUser({ email: 'alice@example.com', password: 'secret-password' }, fetch422);
    } catch (err) {
      captured422 = err;
    }

    expect(captured422).toBeInstanceOf(ApiClientError);
    const err422 = captured422 as ApiClientError;
    expect(err422.status).toBe(422);
    expect(err422.code).toBe('VALIDATION_ERROR');
    expect(err422.detail).toBe('Request validation failed.');
    expect(err422.requestId).toBe('req_422_test');
    expect(err422.getFieldErrorsMap()).toEqual({
      email: 'Invalid email',
      password: 'Password required',
    });

    const fetch429 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/rate-limit',
          title: 'Too Many Requests',
          status: 429,
          detail: 'Too many login attempts. Please try again later.',
          code: 'RATE_LIMIT_EXCEEDED',
          requestId: 'req_429_test',
        },
        { status: 429, headers: { 'Retry-After': '45' } },
      ),
    );

    let captured429: unknown;
    try {
      await loginUser({ email: 'alice@example.com', password: 'secret-password' }, fetch429);
    } catch (err) {
      captured429 = err;
    }

    expect(captured429).toBeInstanceOf(ApiClientError);
    const err429 = captured429 as ApiClientError;
    expect(err429.status).toBe(429);
    expect(err429.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(err429.retryAfterSeconds).toBe(45);
    expect(err429.requestId).toBe('req_429_test');
  });

  it('resolvePostAuthRedirect prioritizes lastWorkspaceSlug, then first workspace, then /workspaces/new', () => {
    expect(
      resolvePostAuthRedirect({
        lastWorkspaceSlug: 'ops-team',
        workspaces: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            slug: 'acme-ops',
            name: 'Acme Ops',
            role: 'owner',
          },
        ],
      }),
    ).toBe('/w/ops-team');

    expect(
      resolvePostAuthRedirect({
        workspaces: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            slug: 'acme-ops',
            name: 'Acme Ops',
            role: 'owner',
          },
        ],
      }),
    ).toBe('/w/acme-ops');

    expect(resolvePostAuthRedirect({ workspaces: [] })).toBe('/workspaces/new');
  });

  it('resolvePostAuthRedirect honors safe relative next paths and rejects open-redirect payloads', () => {
    const workspaces = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'acme-ops',
        name: 'Acme Ops',
        role: 'owner' as const,
      },
    ];

    expect(
      resolvePostAuthRedirect({
        next: '/invitations/inv_tok_123',
        workspaces,
      }),
    ).toBe('/invitations/inv_tok_123');

    expect(
      resolvePostAuthRedirect({
        next: '/w/acme-ops/work-items?status=open',
        workspaces,
      }),
    ).toBe('/w/acme-ops/work-items?status=open');

    for (const unsafeNext of [
      '//evil.com',
      'https://evil.com',
      '/\\evil',
      'javascript:alert(1)',
      '/invitations/tok\r\nSet-Cookie:a=b',
      '   ',
    ]) {
      expect(
        resolvePostAuthRedirect({
          next: unsafeNext,
          workspaces,
        }),
      ).toBe('/w/acme-ops');
    }
  });
});

describe('LoginPage', () => {
  beforeEach(() => {
    pushMock.mockReset();
    mockSearch = '';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('submits credentials with credentials: "include" and redirects to /w/acme-ops or /workspaces/new', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'alice@example.com',
              displayName: 'Alice',
            },
            workspaces: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                slug: 'acme-ops',
                name: 'Acme Ops',
                role: 'owner',
              },
            ],
          },
          meta: { requestId: 'req_login_ok' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LoginPage />);

    const emailInput = screen.getByLabelText('Email address') as HTMLInputElement;
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;

    fireEvent.change(emailInput, { target: { value: 'alice@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'very-secure-password' } });
    submitParentForm(emailInput);

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/w/acme-ops');
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
      }),
    );

    cleanup();
    pushMock.mockReset();

    const fetchEmptyWorkspaces = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'alice@example.com',
              displayName: 'Alice',
            },
            workspaces: [],
          },
          meta: { requestId: 'req_login_empty' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchEmptyWorkspaces);

    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'very-secure-password' },
    });
    submitParentForm(screen.getByLabelText('Email address'));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/workspaces/new');
    });
  });

  it('handles client validation, 422, 401, and 429 errors with role="alert", aria-invalid, and focus movement', async () => {
    render(<LoginPage />);

    const emailInput = screen.getByLabelText('Email address') as HTMLInputElement;
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;

    // Client validation failure
    fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
    submitParentForm(emailInput);

    const clientAlert = await screen.findByRole('alert');
    expect(clientAlert.textContent).toContain('Please correct the highlighted fields.');
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    expect(emailInput.getAttribute('aria-describedby')).toBe('email-error');
    expect(document.activeElement).toBe(emailInput);

    // Server 422 validation error targeting password
    const fetch422 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/validation-error',
          title: 'Validation Error',
          status: 422,
          detail: 'Password format invalid.',
          code: 'VALIDATION_ERROR',
          requestId: 'req_422_login',
          errors: [{ field: 'password', message: 'Password is required.' }],
        },
        { status: 422 },
      ),
    );
    vi.stubGlobal('fetch', fetch422);

    fireEvent.change(emailInput, { target: { value: 'alice@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'secret-password' } });
    submitParentForm(emailInput);

    const alert422 = await screen.findByRole('alert');
    expect(alert422.textContent).toContain('Password format invalid.');
    expect(alert422.textContent).toContain('req_422_login');
    expect(passwordInput.getAttribute('aria-invalid')).toBe('true');
    expect(passwordInput.getAttribute('aria-describedby')).toBe('password-error');
    expect(document.activeElement).toBe(passwordInput);

    // Server 401 invalid credentials
    const fetch401 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/invalid-credentials',
          title: 'Invalid Credentials',
          status: 401,
          detail: 'Email or password is incorrect.',
          code: 'INVALID_CREDENTIALS',
          requestId: 'req_401_login',
        },
        { status: 401 },
      ),
    );
    vi.stubGlobal('fetch', fetch401);

    submitParentForm(emailInput);
    const alert401 = await screen.findByRole('alert');
    expect(alert401.textContent).toContain('Email or password is incorrect.');
    expect(alert401.textContent).toContain('req_401_login');
    expect(document.activeElement).toBe(emailInput);

    // Server 429 rate limit
    const fetch429 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/rate-limit',
          title: 'Too Many Requests',
          status: 429,
          detail: 'Rate limit exceeded. Try again shortly.',
          code: 'RATE_LIMIT_EXCEEDED',
          requestId: 'req_429_login',
        },
        { status: 429, headers: { 'Retry-After': '60' } },
      ),
    );
    vi.stubGlobal('fetch', fetch429);

    submitParentForm(emailInput);
    const alert429 = await screen.findByRole('alert');
    expect(alert429.textContent).toContain('Rate limit exceeded. Try again shortly.');
    expect(alert429.textContent).toContain('req_429_login');
    expect(document.activeElement).toBe(emailInput);
  });

  it('redirects to safe ?next path after login and preserves ?next on register link', async () => {
    mockSearch = 'next=%2Finvitations%2Finv_tok_123';
    const fetchMock = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'alice@example.com',
              displayName: 'Alice',
            },
            workspaces: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                slug: 'acme-ops',
                name: 'Acme Ops',
                role: 'owner',
              },
            ],
          },
          meta: { requestId: 'req_login_next' },
        },
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<LoginPage />);

    const registerLink = screen.getByRole('link', { name: 'Create an account' });
    expect(registerLink.getAttribute('href')).toBe('/register?next=%2Finvitations%2Finv_tok_123');

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'very-secure-password' },
    });
    submitParentForm(screen.getByLabelText('Email address'));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/invitations/inv_tok_123');
    });
  });

  it('rejects open-redirect ?next payloads on login and falls back to workspace redirect', async () => {
    for (const payload of ['//evil.com', 'https://evil.com', '/\\evil']) {
      cleanup();
      pushMock.mockReset();
      mockSearch = `next=${encodeURIComponent(payload)}`;

      const fetchMock = vi.fn().mockResolvedValueOnce(
        createJsonResponse(
          {
            data: {
              user: {
                id: '22222222-2222-4222-8222-222222222222',
                email: 'alice@example.com',
                displayName: 'Alice',
              },
              workspaces: [
                {
                  id: '11111111-1111-4111-8111-111111111111',
                  slug: 'acme-ops',
                  name: 'Acme Ops',
                  role: 'owner',
                },
              ],
            },
            meta: { requestId: 'req_login_unsafe' },
          },
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);

      render(<LoginPage />);

      const registerLink = screen.getByRole('link', { name: 'Create an account' });
      expect(registerLink.getAttribute('href')).toBe('/register');

      fireEvent.change(screen.getByLabelText('Email address'), {
        target: { value: 'alice@example.com' },
      });
      fireEvent.change(screen.getByLabelText('Password'), {
        target: { value: 'very-secure-password' },
      });
      submitParentForm(screen.getByLabelText('Email address'));

      await waitFor(() => {
        expect(pushMock).toHaveBeenCalledWith('/w/acme-ops');
      });
    }
  });
});

describe('RegisterPage', () => {
  beforeEach(() => {
    pushMock.mockReset();
    mockSearch = '';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('validates password length (<12 chars), handles 409 CONFLICT, and redirects to /workspaces/new on 201', async () => {
    render(<RegisterPage />);

    const displayNameInput = screen.getByLabelText('Display name') as HTMLInputElement;
    const emailInput = screen.getByLabelText('Email address') as HTMLInputElement;
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;

    fireEvent.change(displayNameInput, { target: { value: 'Alice Doe' } });
    fireEvent.change(emailInput, { target: { value: 'alice@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'short' } });
    submitParentForm(displayNameInput);

    const clientAlert = await screen.findByRole('alert');
    expect(clientAlert.textContent).toContain('Please correct the highlighted fields.');
    expect(passwordInput.getAttribute('aria-invalid')).toBe('true');
    expect(passwordInput.getAttribute('aria-describedby')).toBe('password-helper password-error');
    expect(document.activeElement).toBe(passwordInput);

    // 409 CONFLICT focuses email
    const fetch409 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          type: 'https://orbitdesk.example/problems/conflict',
          title: 'Conflict',
          status: 409,
          detail: 'An account with this email already exists.',
          code: 'CONFLICT',
          requestId: 'req_409_reg',
        },
        { status: 409 },
      ),
    );
    vi.stubGlobal('fetch', fetch409);

    fireEvent.change(passwordInput, { target: { value: 'super-secure-password' } });
    submitParentForm(displayNameInput);

    const alert409 = await screen.findByRole('alert');
    expect(alert409.textContent).toContain('An account with this email already exists.');
    expect(alert409.textContent).toContain('req_409_reg');
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(emailInput);

    // 201 Created redirects to /workspaces/new
    const fetch201 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'alice@example.com',
              displayName: 'Alice Doe',
            },
          },
          meta: { requestId: 'req_201_reg' },
        },
        { status: 201 },
      ),
    );
    vi.stubGlobal('fetch', fetch201);

    submitParentForm(displayNameInput);
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/workspaces/new');
    });
  });

  it('redirects to safe ?next path after registration, preserves ?next on login link, and rejects unsafe ?next', async () => {
    mockSearch = 'next=%2Finvitations%2Finv_tok_456';
    const fetch201 = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'alice@example.com',
              displayName: 'Alice Doe',
            },
          },
          meta: { requestId: 'req_201_next' },
        },
        { status: 201 },
      ),
    );
    vi.stubGlobal('fetch', fetch201);

    render(<RegisterPage />);

    const loginLink = screen.getByRole('link', { name: 'Sign in' });
    expect(loginLink.getAttribute('href')).toBe('/login?next=%2Finvitations%2Finv_tok_456');

    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Alice Doe' } });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'super-secure-password' },
    });
    submitParentForm(screen.getByLabelText('Display name'));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/invitations/inv_tok_456');
    });

    // Unsafe open-redirect payload falls back to /workspaces/new
    cleanup();
    pushMock.mockReset();
    mockSearch = `next=${encodeURIComponent('//evil.com')}`;

    const fetchUnsafe = vi.fn().mockResolvedValueOnce(
      createJsonResponse(
        {
          data: {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'alice@example.com',
              displayName: 'Alice Doe',
            },
          },
          meta: { requestId: 'req_201_unsafe' },
        },
        { status: 201 },
      ),
    );
    vi.stubGlobal('fetch', fetchUnsafe);

    render(<RegisterPage />);

    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');

    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Alice Doe' } });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'super-secure-password' },
    });
    submitParentForm(screen.getByLabelText('Display name'));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/workspaces/new');
    });
  });
});
