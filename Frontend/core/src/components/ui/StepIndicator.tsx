import type * as React from 'react';

export interface StepIndicatorProps {
  steps: Array<{ label: string; icon?: React.ReactNode }>;
  /** Índice (base 0) del paso actual. */
  current: number;
  /** Permite saltar directamente a un paso (opcional). */
  onStepClick?: (index: number) => void;
}

export const StepIndicator: React.FC<StepIndicatorProps> = ({ steps, current, onStepClick }) => (
  <div className="overflow-x-auto">
    <div className="flex min-w-max items-start">
      {steps.map((step, index) => {
        const isDone = index < current;
        const isCurrent = index === current;
        const isReached = isDone || isCurrent;

        return (
          <div key={step.label} className="flex items-start">
            {index > 0 && (
              <div
                aria-hidden="true"
                className={[
                  'mx-2 mt-4 hidden h-px w-10 shrink-0 sm:block',
                  isDone ? 'bg-indigo-600' : 'bg-slate-200',
                ].join(' ')}
              />
            )}
            <button
              type="button"
              onClick={() => onStepClick?.(index)}
              disabled={!onStepClick}
              className={`flex w-20 flex-col items-center gap-1.5 ${onStepClick ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <div
                className={[
                  'flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition-colors',
                  isReached ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500',
                  isCurrent ? 'ring-2 ring-indigo-200 ring-offset-2' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {step.icon ?? index + 1}
              </div>
              <span
                className={[
                  'text-center text-xs whitespace-nowrap',
                  isReached ? 'font-semibold text-slate-700' : 'text-slate-400',
                ].join(' ')}
              >
                {step.label}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  </div>
);
