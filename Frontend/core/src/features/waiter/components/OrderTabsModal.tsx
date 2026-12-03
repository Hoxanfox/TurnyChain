import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FaPlus, FaTimes } from 'react-icons/fa';

export interface OrderTabSummary {
  id: string;
  name: string;
  itemCount: number;
  description: string;
}

interface OrderTabsModalProps {
  tabs: OrderTabSummary[];
  activeTabId: string;
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTab: (tabId: string) => void;
}

const OrderTabsModal: React.FC<OrderTabsModalProps> = ({
  tabs,
  activeTabId,
  onClose,
  onSelectTab,
  onCreateTab,
  onCloseTab
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusableElements = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (!firstElement || !lastElement) {
        event.preventDefault();
      } else if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      } else {
        document.querySelector<HTMLElement>('[data-tools-menu-trigger="true"]')?.focus();
      }
    };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/60 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-tabs-title"
        aria-describedby="order-tabs-description"
        tabIndex={-1}
        className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="order-tabs-title" className="text-lg font-bold text-slate-900">
              Comandas
            </h2>
            <p id="order-tabs-description" className="mt-1 text-sm text-slate-600">
              Cambia de comanda o crea una nueva.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar administración de comandas"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <FaTimes aria-hidden="true" focusable="false" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {tabs.map(tab => {
            const isActive = activeTabId === tab.id;
            return (
              <div
                key={tab.id}
                className={`flex items-stretch gap-2 rounded-xl border p-2 transition-colors ${
                  isActive
                    ? 'border-emerald-300 bg-emerald-50/70'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectTab(tab.id);
                    onClose();
                  }}
                  aria-pressed={isActive}
                  className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-slate-900">{tab.name}</span>
                    <span className="mt-1 block truncate text-sm text-slate-600">{tab.description}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                    {tab.itemCount} {tab.itemCount === 1 ? 'artículo' : 'artículos'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onCloseTab(tab.id)}
                  aria-label={`${tabs.length === 1 ? 'Vaciar' : 'Cerrar'} ${tab.name}`}
                  title={tabs.length === 1 ? 'Vaciar comanda' : 'Cerrar comanda'}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center self-center rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                >
                  <FaTimes aria-hidden="true" focusable="false" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 p-4">
          <button
            type="button"
            onClick={onCreateTab}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800"
          >
            <FaPlus aria-hidden="true" focusable="false" />
            Nueva comanda
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default OrderTabsModal;
