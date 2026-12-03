import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import { FaArrowLeft, FaCheck, FaTimes } from 'react-icons/fa';
import type { Table } from '../../../types/tables';
import type { RootState } from '../../../app/store';
import { getTableOccupancyStatus } from '../utils/tableOccupancy';

interface TableRange {
  label: string;
  tables: Table[];
}

interface SimpleTableMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  tableRanges: TableRange[];
  tablesStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
  tablesError?: string | null;
  onRetry: () => void;
  selectedTableId: string;
  onSelectTable: (tableId: string) => void;
  clearSelectionOnRangeChange?: boolean;
}

const SimpleTableMapModal: React.FC<SimpleTableMapModalProps> = ({
  isOpen,
  onClose,
  tableRanges,
  tablesStatus,
  tablesError,
  onRetry,
  selectedTableId,
  onSelectTable,
  clearSelectionOnRangeChange = true
}) => {
  const activeOrders = useSelector((state: RootState) => state.orders.activeOrders);
  const [selectedRange, setSelectedRange] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const tablesInRange = tableRanges.find(range => range.label === selectedRange)?.tables ?? [];

  useEffect(() => {
    if (!isOpen) return;

    setSelectedRange('');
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
      if (!previousFocus?.isConnected) return;

      const openerSlide = previousFocus.closest('.swiper-slide');
      const activeSlide = document.querySelector<HTMLElement>('.swiper-slide-active');
      if (!openerSlide || openerSlide === activeSlide) {
        previousFocus.focus();
      } else {
        activeSlide?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
      }
    };
  }, [isOpen, onClose]);

  const handleTableClick = (table: Table) => {
    if (!table.is_active) return;
    onSelectTable(table.id);
    onClose();
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/70 p-3 sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-selection-title"
        aria-describedby="table-selection-description"
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex flex-shrink-0 items-center justify-between border-b border-slate-200 bg-white p-4 text-slate-900 sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            {selectedRange && (
              <button
                type="button"
                onClick={() => setSelectedRange('')}
                aria-label="Volver a los rangos de mesas"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                <FaArrowLeft aria-hidden="true" focusable="false" />
              </button>
            )}
            <div>
              <h2 id="table-selection-title" className="text-lg font-bold sm:text-xl">
                {selectedRange ? `Mesas ${selectedRange}` : 'Selecciona un rango'}
              </h2>
              <p id="table-selection-description" className="mt-1 text-sm text-slate-600">
                {selectedRange
                  ? 'Elige una mesa para continuar al menú'
                  : 'Primero elige el rango donde está tu mesa'}
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar selección de mesa"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <FaTimes aria-hidden="true" focusable="false" className="text-xl" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4 sm:p-6">
          {tablesStatus === 'idle' || tablesStatus === 'loading' ? (
            <p role="status" className="py-8 text-center text-sm text-gray-700">
              Cargando mesas...
            </p>
          ) : tablesStatus === 'failed' ? (
            <div role="alert" className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-center text-sm text-red-800">
              <p>{tablesError ?? 'No se pudieron cargar las mesas.'}</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg bg-red-700 px-4 py-2 font-semibold text-white hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
              >
                Reintentar
              </button>
            </div>
          ) : selectedRange ? (
            tablesInRange.length > 0 ? (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
                {tablesInRange.map(table => {
                  const isSelected = selectedTableId === table.id;
                  const occupancy = getTableOccupancyStatus(activeOrders, table.table_number);
                  const occupancyLabel = !table.is_active
                    ? 'inactiva'
                    : occupancy === 'to_collect'
                    ? 'por cobrar'
                    : occupancy === 'verification'
                    ? 'pago en verificación'
                    : 'disponible';

                  return (
                    <button
                      key={table.id}
                      type="button"
                      onClick={() => handleTableClick(table)}
                      disabled={!table.is_active}
                      aria-label={`Mesa ${table.table_number}: ${occupancyLabel}`}
                      aria-pressed={isSelected}
                      className={`flex aspect-square min-h-11 flex-col items-center justify-center gap-1 rounded-xl p-2 text-center font-semibold shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 ${
                        isSelected
                          ? 'bg-emerald-700 text-white ring-2 ring-emerald-300'
                          : occupancy === 'to_collect'
                          ? 'bg-red-100 text-red-800 hover:bg-red-200'
                          : occupancy === 'verification'
                          ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                          : table.is_active
                          ? 'bg-white text-slate-800 ring-1 ring-emerald-200 hover:bg-emerald-50'
                          : 'bg-gray-200 text-gray-500'
                      }`}
                    >
                      <span className="text-xl">{table.table_number}</span>
                      <span className="text-[11px] leading-tight">
                        {isSelected
                          ? 'Seleccionada'
                          : occupancy === 'to_collect'
                          ? 'Por cobrar'
                          : occupancy === 'verification'
                          ? 'Verificando'
                          : table.is_active
                          ? 'Disponible'
                          : 'Inactiva'}
                      </span>
                      {isSelected && <FaCheck aria-hidden="true" focusable="false" className="text-xs" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p role="status" className="py-8 text-center text-sm text-gray-700">
                No hay mesas en este rango.
              </p>
            )
          ) : tableRanges.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {tableRanges.map(range => (
                <button
                  key={range.label}
                  type="button"
                  onClick={() => {
                    setSelectedRange(range.label);
                    if (clearSelectionOnRangeChange) onSelectTable('');
                  }}
                  className="flex min-h-16 items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-slate-800 shadow-sm transition-colors hover:border-emerald-400 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  <span className="font-semibold">Mesas {range.label}</span>
                  <span className="text-sm text-slate-600">{range.tables.length} mesas</span>
                </button>
              ))}
            </div>
          ) : (
            <p role="status" className="py-8 text-center text-sm text-gray-700">
              No hay mesas configuradas.
            </p>
          )}
        </div>

        <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white p-4">
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-emerald-100" />Disponible</span>
            <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-red-200" />Por cobrar</span>
            <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-amber-200" />Verificando</span>
            <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-gray-300" />Inactiva</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg bg-slate-100 px-5 py-2 font-semibold text-slate-800 transition-colors hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SimpleTableMapModal;
