// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RootError from './app/error.js';
import HomePage from './app/page.js';
import WorkspaceError from './app/w/[workspaceSlug]/error.js';
import { ApiClientError } from './lib/api-client.js';

describe('HomePage (/)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders accessible navigation links to /login and /register with no dead buttons', () => {
    render(<HomePage />);

    const signInLink = screen.getByRole('link', { name: /sign in/i });
    const registerLink = screen.getByRole('link', { name: /create account/i });

    expect(signInLink.getAttribute('href')).toBe('/login');
    expect(registerLink.getAttribute('href')).toBe('/register');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('Route error boundaries (error.tsx)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders ApiClientError title, detail, requestId and invokes reset() on Try again', () => {
    const reset = vi.fn();
    const apiErr = new ApiClientError({
      status: 503,
      code: 'DEPENDENCY_UNAVAILABLE',
      title: 'Service Unavailable',
      detail: 'Unable to reach workspace data right now.',
      requestId: 'req_err_boundary_1',
    });

    render(<RootError error={apiErr} reset={reset} />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Service Unavailable');
    expect(alert.textContent).toContain('Unable to reach workspace data right now.');
    expect(alert.textContent).toContain('req_err_boundary_1');

    const tryAgainButton = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(tryAgainButton);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('renders safe fallback copy and error digest on workspace error boundary without leaking internals', () => {
    const reset = vi.fn();
    const internalErr = Object.assign(new Error('SELECT * FROM sessions failed'), {
      digest: 'dig_ws_500',
    });

    render(<WorkspaceError error={internalErr} reset={reset} />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Workspace Error');
    expect(alert.textContent).toContain('dig_ws_500');
    expect(alert.textContent).not.toContain('SELECT * FROM sessions');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
