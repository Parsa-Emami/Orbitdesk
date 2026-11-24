// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FormField,
} from './index.js';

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

describe('FormField', () => {
  it('associates label with input, renders focus-visible ring, and omits aria-invalid when valid', () => {
    render(
      <FormField id="email" label="Email address" type="email" helperText="Use your work email." />,
    );

    const input = screen.getByLabelText('Email address') as HTMLInputElement;
    expect(input.id).toBe('email');
    expect(input.type).toBe('email');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBe('email-helper');
    expect(input.className).toContain('focus-visible:ring-2');
    expect(screen.getByText('Use your work email.').id).toBe('email-helper');
  });

  it('sets aria-invalid="true", links helper and error in aria-describedby, and forwards ref', () => {
    const inputRef = React.createRef<HTMLInputElement>();

    render(
      <FormField
        ref={inputRef}
        id="password"
        label="Password"
        type="password"
        helperText="At least 12 characters."
        error="Password must be at least 12 characters."
      />,
    );

    const input = screen.getByLabelText('Password') as HTMLInputElement;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('password-helper password-error');
    expect(screen.getByText('Password must be at least 12 characters.').id).toBe('password-error');

    inputRef.current?.focus();
    expect(document.activeElement).toBe(input);
  });
});

describe('Dialog', () => {
  it('opens from trigger, exposes accessible title/description and focus-visible close, and closes on Escape or close click', () => {
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Invite member</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite workspace member</DialogTitle>
            <DialogDescription>Send a 7-day invitation link.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Invite member' }));
    const dialog = screen.getByRole('dialog', { name: 'Invite workspace member' });
    expect(dialog).toBeTruthy();
    expect(screen.getByText('Send a 7-day invitation link.')).toBeTruthy();

    const closeButton = screen.getByRole('button', { name: 'Close dialog' });
    expect(closeButton.className).toContain('focus-visible:ring-2');

    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Invite member' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Badge', () => {
  it('renders accessible text label, decorative aria-hidden="true" icon, and variant classes', () => {
    const cases = [
      { variant: 'neutral', label: 'Task', expectedClass: 'bg-slate-100' },
      { variant: 'info', label: 'Open', expectedClass: 'bg-indigo-50' },
      { variant: 'warning', label: 'In Review', expectedClass: 'bg-amber-50' },
      { variant: 'success', label: 'Completed', expectedClass: 'bg-green-50' },
      { variant: 'danger', label: 'Urgent', expectedClass: 'bg-red-50' },
    ] as const;

    const { rerender } = render(<Badge variant="neutral">Task</Badge>);

    for (const item of cases) {
      rerender(<Badge variant={item.variant}>{item.label}</Badge>);
      const badge = screen.getByText(item.label);
      expect(badge.className).toContain(item.expectedClass);
      const svg = badge.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
    }
  });
});
