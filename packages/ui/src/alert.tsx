import * as React from 'react';

export type AlertVariant = 'error' | 'warning' | 'success' | 'info';

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant | undefined;
  title?: string | undefined;
  requestId?: string | undefined;
}

const ALERT_VARIANT_CLASSES: Record<AlertVariant, string> = {
  error: 'border-red-300 bg-red-50 text-red-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  success: 'border-green-300 bg-green-50 text-green-900',
  info: 'border-slate-300 bg-slate-50 text-slate-900',
};

export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(function Alert(
  { variant = 'info', title, requestId, className, children, ...rest },
  ref,
) {
  const classes = ['rounded-md border px-4 py-3 text-sm', ALERT_VARIANT_CLASSES[variant], className]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={ref} role="alert" className={classes} {...rest}>
      {title !== undefined ? <p className="font-semibold">{title}</p> : null}
      <div className={title !== undefined ? 'mt-1' : undefined}>{children}</div>
      {requestId !== undefined ? (
        <p className="mt-1 font-mono text-xs opacity-80">Request ID: {requestId}</p>
      ) : null}
    </div>
  );
});
