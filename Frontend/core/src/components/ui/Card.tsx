import type * as React from 'react';

export interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md';
}

const paddingClasses: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-5',
};

export const Card: React.FC<CardProps> = ({ children, className, padding = 'md' }) => (
  <div
    className={[
      'rounded-2xl border border-slate-200 bg-white shadow-sm',
      paddingClasses[padding],
      className ?? '',
    ]
      .filter(Boolean)
      .join(' ')}
  >
    {children}
  </div>
);
