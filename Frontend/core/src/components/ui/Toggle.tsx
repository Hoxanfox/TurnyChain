import type * as React from 'react';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export const Toggle: React.FC<ToggleProps> = ({ checked, onChange, disabled = false, label }) => (
  <div className="inline-flex items-center gap-2.5">
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={[
        'relative inline-flex h-[30px] w-[52px] shrink-0 items-center rounded-full transition-colors',
        'focus-visible:outline-2 focus-visible:outline-indigo-600 focus-visible:outline-offset-2',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        checked ? 'bg-indigo-600' : 'bg-slate-300',
      ].join(' ')}
    >
      <span
        aria-hidden="true"
        className={[
          'inline-block h-6 w-6 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-1',
        ].join(' ')}
      />
    </button>
    {label != null && <span className="text-sm font-medium text-slate-700">{label}</span>}
  </div>
);
