import { useEffect } from 'react';
import type * as React from 'react';
import { MdClose } from 'react-icons/md';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: React.ReactNode;
  footer?: React.ReactNode;
  closeDisabled?: boolean;
}

const sizeClasses: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
};

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  children,
  footer,
  closeDisabled = false,
}) => {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const showHeader = title != null || subtitle != null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={[
          'flex w-full flex-col overflow-hidden rounded-2xl bg-white shadow-xl max-h-[90vh]',
          sizeClasses[size],
        ].join(' ')}
      >
        {showHeader && (
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              {title != null && <h2 className="text-lg font-bold text-slate-800">{title}</h2>}
              {subtitle != null && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
            </div>
            {!closeDisabled && (
              <button
                type="button"
                aria-label="Cerrar"
                title="Cerrar"
                onClick={onClose}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
              >
                <MdClose className="h-5 w-5" />
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">{children}</div>

        {footer != null && (
          <div className="border-t border-slate-200 bg-slate-50 px-5 py-4">{footer}</div>
        )}
      </div>
    </div>
  );
};
