import React from 'react';
import { MdAttachMoney, MdClose, MdGridOn, MdRestaurantMenu } from 'react-icons/md';

export type PaymentsFilterPanel = 'table' | 'value' | 'item' | null;

interface PaymentsFilterBarProps {
  activeFilterPanel: PaymentsFilterPanel;
  onToggleFilterPanel: (panel: Exclude<PaymentsFilterPanel, null>) => void;
  availableTableNumbers: number[];
  tableNumberFilter: string;
  setTableNumberFilter: React.Dispatch<React.SetStateAction<string>>;
  minimumAmountFilter: string;
  setMinimumAmountFilter: React.Dispatch<React.SetStateAction<string>>;
  maximumAmountFilter: string;
  setMaximumAmountFilter: React.Dispatch<React.SetStateAction<string>>;
  itemNameFilter: string;
  setItemNameFilter: React.Dispatch<React.SetStateAction<string>>;
  isAmountRangeInvalid: boolean;
}

const PaymentsFilterBar: React.FC<PaymentsFilterBarProps> = ({
  activeFilterPanel,
  onToggleFilterPanel,
  availableTableNumbers,
  tableNumberFilter,
  setTableNumberFilter,
  minimumAmountFilter,
  setMinimumAmountFilter,
  maximumAmountFilter,
  setMaximumAmountFilter,
  itemNameFilter,
  setItemNameFilter,
  isAmountRangeInvalid,
}) => (
  <section
    aria-label="Filtros de comandas"
    className="-mt-1 mb-1 shrink-0 border-b border-amber-300 bg-gradient-to-r from-amber-50/95 to-orange-50/95 px-3 py-1"
  >
    <div className="mx-auto w-full rounded-lg border border-amber-200 bg-white p-1 shadow-sm">
      <div className="flex items-center gap-2">
        <p className="hidden shrink-0 text-[11px] font-bold uppercase tracking-wide text-amber-900 lg:block">
          Filtros de comandas
        </p>
        <div className="grid flex-1 grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => onToggleFilterPanel('table')}
            aria-label="Filtrar por mesa"
            aria-expanded={activeFilterPanel === 'table'}
            aria-controls="payments-extra-filter-panel"
            title="Filtrar por mesa"
            className={`inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 lg:px-3 ${
              activeFilterPanel === 'table' || tableNumberFilter ? 'bg-amber-100 text-amber-900' : ''
            }`}
          >
            <MdGridOn aria-hidden="true" focusable="false" className="text-lg" />
            <span className="hidden lg:inline">Mesa</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleFilterPanel('value')}
            aria-label="Filtrar por valor"
            aria-expanded={activeFilterPanel === 'value'}
            aria-controls="payments-extra-filter-panel"
            title="Filtrar por valor"
            className={`inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 lg:px-3 ${
              activeFilterPanel === 'value' || minimumAmountFilter || maximumAmountFilter
                ? 'bg-amber-100 text-amber-900'
                : ''
            }`}
          >
            <MdAttachMoney aria-hidden="true" focusable="false" className="text-lg" />
            <span className="hidden lg:inline">Valor</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleFilterPanel('item')}
            aria-label="Filtrar por producto"
            aria-expanded={activeFilterPanel === 'item'}
            aria-controls="payments-extra-filter-panel"
            title="Filtrar por producto"
            className={`inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 lg:px-3 ${
              activeFilterPanel === 'item' || itemNameFilter.trim() ? 'bg-amber-100 text-amber-900' : ''
            }`}
          >
            <MdRestaurantMenu aria-hidden="true" focusable="false" className="text-lg" />
            <span className="hidden lg:inline">Ítems</span>
          </button>
        </div>
      </div>

      {activeFilterPanel && (
        <div
          id="payments-extra-filter-panel"
          className={`mx-auto mt-1 flex w-full flex-wrap items-end gap-2 rounded-lg border border-amber-200 bg-amber-50/60 p-1 ${
            activeFilterPanel === 'value' ? 'max-w-xl' : activeFilterPanel === 'item' ? 'max-w-md' : 'max-w-xs'
          }`}
        >
          <p className="hidden basis-full text-xs font-semibold text-amber-900 lg:block">
            {activeFilterPanel === 'table'
              ? 'Mesa'
              : activeFilterPanel === 'value'
                ? 'Rango de valor'
                : 'Producto'}
          </p>
          {activeFilterPanel === 'table' && (
            <div className="flex min-w-40 flex-1 items-end gap-2">
              <div className="min-w-0 flex-1">
                <label htmlFor="payments-table-filter" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                  Número de mesa
                </label>
                <select
                  id="payments-table-filter"
                  value={tableNumberFilter}
                  onChange={(event) => setTableNumberFilter(event.target.value)}
                  disabled={availableTableNumbers.length === 0}
                  className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:cursor-not-allowed disabled:bg-gray-100"
                >
                  <option value="">Todas las mesas</option>
                  {availableTableNumbers.map((tableNumber) => (
                    <option key={tableNumber} value={tableNumber}>
                      Mesa {tableNumber}
                    </option>
                  ))}
                </select>
              </div>
              {tableNumberFilter && (
                <button
                  type="button"
                  onClick={() => setTableNumberFilter('')}
                  aria-label="Limpiar filtro de mesa"
                  title="Limpiar filtro de mesa"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
                >
                  <MdClose aria-hidden="true" focusable="false" />
                </button>
              )}
            </div>
          )}

          {activeFilterPanel === 'value' && (
            <>
              <div className="min-w-32 flex-1">
                <label htmlFor="payments-minimum-amount" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                  Valor mínimo
                </label>
                <input
                  id="payments-minimum-amount"
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={minimumAmountFilter}
                  onChange={(event) => setMinimumAmountFilter(event.target.value)}
                  placeholder="Desde"
                  className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                />
              </div>
              <div className="min-w-32 flex-1">
                <label htmlFor="payments-maximum-amount" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                  Valor máximo
                </label>
                <input
                  id="payments-maximum-amount"
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={maximumAmountFilter}
                  onChange={(event) => setMaximumAmountFilter(event.target.value)}
                  placeholder="Hasta"
                  className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                />
              </div>
              {(minimumAmountFilter || maximumAmountFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setMinimumAmountFilter('');
                    setMaximumAmountFilter('');
                  }}
                  aria-label="Limpiar filtro por valor"
                  title="Limpiar filtro por valor"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
                >
                  <MdClose aria-hidden="true" focusable="false" />
                </button>
              )}
              {isAmountRangeInvalid && (
                <p role="alert" className="basis-full text-sm font-medium text-red-700">
                  El valor mínimo no puede superar el máximo.
                </p>
              )}
            </>
          )}

          {activeFilterPanel === 'item' && (
            <div className="min-w-48 flex-1">
              <label htmlFor="payments-item-filter" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                Buscar producto
              </label>
              <div className="flex gap-2">
                <input
                  id="payments-item-filter"
                  type="search"
                  value={itemNameFilter}
                  onChange={(event) => setItemNameFilter(event.target.value)}
                  placeholder="Nombre del producto"
                  className="min-h-11 min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                />
                {itemNameFilter && (
                  <button
                    type="button"
                    onClick={() => setItemNameFilter('')}
                    aria-label="Limpiar filtro por producto"
                    title="Limpiar filtro por producto"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
                  >
                    <MdClose aria-hidden="true" focusable="false" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  </section>
);

export default PaymentsFilterBar;
