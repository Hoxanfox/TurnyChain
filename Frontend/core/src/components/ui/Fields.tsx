import type * as React from 'react';

const inputClasses =
  'w-full h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

export interface LabelProps {
  children: React.ReactNode;
  htmlFor?: string;
  hint?: string;
}

export const Label: React.FC<LabelProps> = ({ children, htmlFor, hint }) => (
  <div className="flex items-baseline justify-between gap-2">
    <label htmlFor={htmlFor} className="block text-sm font-semibold text-slate-700">
      {children}
    </label>
    {hint != null && hint !== '' && <span className="text-xs text-slate-400">{hint}</span>}
  </div>
);

export const TextInput: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  className,
  ...rest
}) => <input className={[inputClasses, className ?? ''].filter(Boolean).join(' ')} {...rest} />;

export interface MoneyInputProps {
  value: number | '';
  onChange: (value: number | '') => void;
  id?: string;
  max?: number;
  disabled?: boolean;
  placeholder?: string;
}

export const MoneyInput: React.FC<MoneyInputProps> = ({
  value,
  onChange,
  id,
  max,
  disabled,
  placeholder = '0.00',
}) => {
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    if (raw === '') {
      onChange('');
      return;
    }
    const parsed = Number(raw);
    onChange(Number.isNaN(parsed) ? '' : parsed);
  };

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400"
      >
        $
      </span>
      <input
        id={id}
        type="number"
        min={0}
        max={max}
        step="any"
        inputMode="decimal"
        value={value === '' ? '' : value}
        onChange={handleChange}
        disabled={disabled}
        placeholder={placeholder}
        className={[inputClasses, 'pl-9'].join(' ')}
      />
    </div>
  );
};

export const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
  className,
  children,
  ...rest
}) => (
  <select className={[inputClasses, className ?? ''].filter(Boolean).join(' ')} {...rest}>
    {children}
  </select>
);
