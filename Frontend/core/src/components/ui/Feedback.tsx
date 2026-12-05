import type * as React from 'react';
import { MdCheckCircleOutline, MdClose, MdErrorOutline, MdInfoOutline, MdWarningAmber } from 'react-icons/md';

export interface SpinnerProps {
  className?: string;
}

export const Spinner: React.FC<SpinnerProps> = ({ className = 'h-5 w-5' }) => (
  <span
    role="status"
    aria-label="Cargando"
    className={['inline-block animate-spin rounded-full border-2 border-current border-t-transparent', className]
      .filter(Boolean)
      .join(' ')}
  />
);

export interface BannerProps {
  tone?: 'info' | 'success' | 'warning' | 'error';
  title?: React.ReactNode;
  children?: React.ReactNode;
  onClose?: () => void;
}

const bannerTones: Record<NonNullable<BannerProps['tone']>, string> = {
  info: 'bg-indigo-50 border-indigo-200 text-indigo-700',
  success: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  warning: 'bg-amber-50 border-amber-200 text-amber-800',
  error: 'bg-red-50 border-red-200 text-red-700',
};

const bannerIcons: Record<NonNullable<BannerProps['tone']>, React.ReactNode> = {
  info: <MdInfoOutline className="mt-0.5 h-4 w-4 shrink-0" />,
  success: <MdCheckCircleOutline className="mt-0.5 h-4 w-4 shrink-0" />,
  warning: <MdWarningAmber className="mt-0.5 h-4 w-4 shrink-0" />,
  error: <MdErrorOutline className="mt-0.5 h-4 w-4 shrink-0" />,
};

export const Banner: React.FC<BannerProps> = ({ tone = 'info', title, children, onClose }) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={['flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm', bannerTones[tone]].join(' ')}
  >
    {bannerIcons[tone]}
    <div className="min-w-0 flex-1">
      {title != null && <p className="font-semibold">{title}</p>}
      {children != null && <div className={title != null ? 'mt-0.5' : ''}>{children}</div>}
    </div>
    {onClose && (
      <button
        type="button"
        aria-label="Cerrar aviso"
        title="Cerrar aviso"
        onClick={onClose}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-black/5"
      >
        <MdClose className="h-4 w-4" />
      </button>
    )}
  </div>
);

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon, title, description }) => (
  <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
    {icon != null && (
      <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
        {icon}
      </div>
    )}
    <p className="text-sm font-semibold text-slate-600">{title}</p>
    {description != null && description !== '' && <p className="text-xs text-slate-400">{description}</p>}
  </div>
);
