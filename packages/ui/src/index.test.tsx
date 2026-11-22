// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Alert, Button } from './index.js';

afterEach(() => {
  cleanup();
});

describe('Button', () => {
  it('renders with default type="button", accessible text, and focus-visible ring', () => {
    render(<Button>Submit request</Button>);

    const button = screen.getByRole('button', { name: 'Submit request' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.className).toContain('focus-visible:ring-2');
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it('sets aria-busy="true", disables button, renders decorative spinner, and prevents onClick when isLoading', () => {
    const onClick = vi.fn();
    render(
      <Button isLoading={true} onClick={onClick}>
        Saving
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect((button as HTMLButtonElement).disabled).toBe(true);

    const spinner = button.querySelector('svg');
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('supports primary, secondary, and danger variants', () => {
    const { rerender } = render(<Button variant="primary">Primary</Button>);
    expect(screen.getByRole('button', { name: 'Primary' }).className).toContain('bg-indigo-600');

    rerender(<Button variant="secondary">Secondary</Button>);
    expect(screen.getByRole('button', { name: 'Secondary' }).className).toContain('bg-white');

    rerender(<Button variant="danger">Danger</Button>);
    expect(screen.getByRole('button', { name: 'Danger' }).className).toContain('bg-red-700');
  });
});

describe('Alert', () => {
  it('renders role="alert" with optional title, body message, and optional requestId', () => {
    render(
      <Alert variant="error" title="Version Conflict" requestId="req_01J8Z9X2">
        Work item was modified by another request.
      </Alert>,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Version Conflict');
    expect(alert.textContent).toContain('Work item was modified by another request.');
    expect(alert.textContent).toContain('req_01J8Z9X2');
  });
});
