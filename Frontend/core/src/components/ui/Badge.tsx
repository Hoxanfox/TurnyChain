import type * as React from 'react';

export interface BadgeProps {
  children: React.ReactNode;
  tone?: 'slate' | 'indigo' | 'emerald' | 'amber' | 'red';
  icon?: React.ReactNode;
}

const toneClasses: Record<NonNullable<BadgeProps['tone']>, string> = {
  slate: 'bg-slate-100 border-slate-200 text-slate-600',
  indigo: 'bg-indigo-50 border-indigo-200 text-indigo-700',
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  red: 'bg-red-50 border-red-200 text-red-700',
};

export const Badge: React.FC<BadgeProps> = ({ children, tone = 'slate', icon }) => (
  <span
    className={[
      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold',
      toneClasses[tone],
    ].join(' ')}
  >
    {icon != null && <span className="inline-flex shrink-0">{icon}</span>}
    {children}
  </span>
);
