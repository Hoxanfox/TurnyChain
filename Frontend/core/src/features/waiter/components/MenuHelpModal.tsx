import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FaTimes } from 'react-icons/fa';

interface MenuHelpModalProps {
  onClose: () => void;
}

const MenuHelpModal: React.FC<MenuHelpModalProps> = ({ onClose }) => {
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
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [onClose]);

  const steps = [
    { number: '1', title: 'Elige una categoría' },
    { number: '2', title: 'Toca un producto para sumarlo' },
    { number: '3', title: 'Usa «Categorías» para cambiar' }
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/60 p-4"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="menu-help-title"
        aria-describedby="menu-help-description"
        tabIndex={-1}
        className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="menu-help-title" className="text-lg font-bold text-slate-900">
              ¿Cómo elegir productos?
            </h2>
            <p id="menu-help-description" className="mt-1 text-sm text-slate-600">
              Sigue estos tres pasos.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar ayuda del menú"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <FaTimes aria-hidden="true" focusable="false" />
          </button>
        </div>

        <ol className="space-y-3 p-4">
          {steps.map(step => (
            <li key={step.number} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">
                {step.number}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-800">{step.title}</p>
                <div aria-hidden="true" className="mt-2 flex h-8 items-center gap-2">
                  {step.number === '1' && (
                    <>
                      <span className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">Comidas</span>
                      <span className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] text-slate-500">Bebidas</span>
                    </>
                  )}
                  {step.number === '2' && (
                    <span className="flex w-full max-w-40 items-center justify-between rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] text-slate-600">
                      Producto
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white">+</span>
                    </span>
                  )}
                  {step.number === '3' && (
                    <span className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">
                      ← Categorías
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>

        <div className="border-t border-slate-200 bg-slate-50 p-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 w-full rounded-xl bg-emerald-700 px-4 py-2.5 font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default MenuHelpModal;
