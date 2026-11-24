import * as React from 'react';

export type BadgeVariant = 'neutral' | 'info' | 'warning' | 'success' | 'danger';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant | undefined;
  icon?: React.ReactNode | undefined;
}

const BADGE_VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'border-slate-300 bg-slate-100 text-slate-800',
  info: 'border-indigo-300 bg-indigo-50 text-indigo-800',
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  success: 'border-green-300 bg-green-50 text-green-800',
  danger: 'border-red-300 bg-red-50 text-red-800',
};

function DefaultBadgeIcon({ variant }: { variant: BadgeVariant }) {
  switch (variant) {
    case 'neutral':
      return (
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none">
          <circle cx="6" cy="6" r="3.5" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      );
    case 'info':
      return (
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none">
          <path d="M6 1.5L10.5 6L6 10.5L1.5 6Z" fill="currentColor" />
        </svg>
      );
    case 'warning':
      return (
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none">
          <path d="M6 1.75L10.75 10H1.25L6 1.75Z" fill="currentColor" />
        </svg>
      );
    case 'success':
      return (
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none">
          <path
            d="M2.25 6.25L4.75 8.75L9.75 3.25"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'danger':
      return (
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none">
          <path
            d="M3 3L9 9M9 3L3 9"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { variant = 'neutral', icon, className, children, ...rest },
  ref,
) {
  const classes = [
    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
    BADGE_VARIANT_CLASSES[variant],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span ref={ref} className={classes} {...rest}>
      {icon !== undefined ? icon : <DefaultBadgeIcon variant={variant} />}
      {children}
    </span>
  );
});
