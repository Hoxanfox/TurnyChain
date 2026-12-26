import type * as React from 'react';

import { Spinner } from './Feedback';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: React.ReactNode;
  /** Texto accesible: se usa como aria-label y title. */
  label: string;
  tone?: 'default' | 'indigo' | 'amber' | 'emerald';
  loading?: boolean;
}

const toneClasses: Record<NonNullable<IconButtonProps['tone']>, string> = {
  default: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-800',
  indigo: 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100',
  amber: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
};

export const IconButton: React.FC<IconButtonProps> = ({
  icon,
  label,
  tone = 'default',
  loading = false,
  disabled,
  className,
  type = 'button',
  ...rest
}) => {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      disabled={isDisabled}
      className={[
        'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border transition-colors',
        'focus-visible:outline-2 focus-visible:outline-indigo-600 focus-visible:outline-offset-2',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        toneClasses[tone],
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {loading ? <Spinner className="h-4 w-4" /> : icon}
    </button>
  );
};
