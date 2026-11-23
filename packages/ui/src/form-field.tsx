import * as React from 'react';
import { FOCUS_RING_CLASSES } from './tokens.js';

export interface FormFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string;
  label: string;
  error?: string | undefined;
  helperText?: string | undefined;
}

export const FormField = React.forwardRef<HTMLInputElement, FormFieldProps>(function FormField(
  { id, label, error, helperText, className, ...rest },
  ref,
) {
  const hasError = typeof error === 'string' && error.trim().length > 0;
  const hasHelper = typeof helperText === 'string' && helperText.trim().length > 0;
  const helperId = `${id}-helper`;
  const errorId = `${id}-error`;
  const describedBy =
    [hasHelper ? helperId : undefined, hasError ? errorId : undefined].filter(Boolean).join(' ') ||
    undefined;

  const inputClasses = [
    'mt-1 block w-full rounded border bg-white px-3 py-2 text-sm text-slate-900',
    'placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:opacity-60',
    FOCUS_RING_CLASSES,
    hasError ? 'border-red-700' : 'border-slate-300',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-900">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        aria-invalid={hasError ? 'true' : undefined}
        aria-describedby={describedBy}
        className={inputClasses}
        {...rest}
      />
      {hasHelper ? (
        <p id={helperId} className="mt-1 text-xs text-slate-600">
          {helperText}
        </p>
      ) : null}
      {hasError ? (
        <p id={errorId} className="mt-1 text-xs font-medium text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
});
