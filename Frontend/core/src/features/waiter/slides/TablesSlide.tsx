import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { FaMotorcycle, FaShoppingBag, FaUtensils } from 'react-icons/fa';
import { fetchTables } from '../../admin/components/tables/api/tablesSlice.ts';
import { fetchActiveOrders } from '../../shared/orders/api/ordersSlice.ts';
import SimpleTableMapModal from '../components/SimpleTableMapModal';
import type { AppDispatch, RootState } from '../../../app/store';
import { getTableOccupancyStatus } from '../utils/tableOccupancy';
import { getTableRanges } from '../utils/waiterUtils';

interface TablesSlideProps {
  selectedTableId: string;
  orderType: string;
  onSelectTable: (tableId: string) => void;
  onOrderTypeChange: (orderType: string) => void;
  onRequestDeliveryInfo?: () => void;
}

const TablesSlide: React.FC<TablesSlideProps> = ({
  selectedTableId,
  orderType,
  onSelectTable,
  onOrderTypeChange,
  onRequestDeliveryInfo
}) => {
  const dispatch = useDispatch<AppDispatch>();
  const { tables, status, error } = useSelector((state: RootState) => state.tables);
  const { activeOrders, status: activeOrdersStatus } = useSelector((state: RootState) => state.orders);
  const [isTableModalOpen, setIsTableModalOpen] = useState(false);
  const handleCloseTableModal = useCallback(() => setIsTableModalOpen(false), []);

  useEffect(() => {
    if (activeOrdersStatus === 'idle') {
      dispatch(fetchActiveOrders({ teamOrders: true }));
    }
  }, [activeOrdersStatus, dispatch]);

  const tableRanges = useMemo(() => getTableRanges(tables), [tables]);

  const tableCounts = useMemo(() => {
    const activeTables = tables.filter(table => table.table_number < 9998 && table.is_active);
    return activeTables.reduce(
      (counts, table) => {
        if (getTableOccupancyStatus(activeOrders, table.table_number) === 'available') {
          counts.available += 1;
        } else {
          counts.occupied += 1;
        }
        return counts;
      },
      { available: 0, occupied: 0 }
    );
  }, [tables, activeOrders]);

  const selectedTable = orderType === 'mesa'
    ? tables.find(table => table.id === selectedTableId && table.table_number < 9998)
    : undefined;
  const selectedTakeoutTable = orderType === 'llevar'
    ? tables.find(table => table.id === selectedTableId && table.table_number === 9999)
    : undefined;
  const selectedDeliveryTable = orderType === 'domicilio'
    ? tables.find(table => table.id === selectedTableId && table.table_number === 9998)
    : undefined;

  const handleOrderTypeChange = (type: 'mesa' | 'llevar' | 'domicilio') => {
    onOrderTypeChange(type);

    if (type === 'mesa') {
      setIsTableModalOpen(true);
      return;
    }

    const virtualTableNumber = type === 'llevar' ? 9999 : 9998;
    const virtualTable = tables.find(table => table.table_number === virtualTableNumber);

    if (!virtualTable) return;

    onSelectTable(virtualTable.id);
    if (type === 'domicilio') {
      onRequestDeliveryInfo?.();
    }
  };

  return (
    <div className="h-full min-h-0 overflow-hidden bg-slate-50">
      <div className="flex h-full items-center justify-center p-4">
        <div className="grid w-full max-w-md grid-cols-1 gap-3">
          <button
            type="button"
            onClick={() => handleOrderTypeChange('mesa')}
            aria-pressed={orderType === 'mesa'}
            aria-label={selectedTable
              ? `Tipo de orden: consumo en local. Mesa ${selectedTable.table_number} seleccionada`
              : `Mesa: ${tableCounts.available} disponibles y ${tableCounts.occupied} ocupadas`}
            className={`flex min-h-24 w-full items-center justify-center gap-3 rounded-xl border bg-white p-3 text-left shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
              orderType === 'mesa'
                ? 'border-emerald-500 bg-emerald-50 text-slate-900 ring-1 ring-emerald-200'
                : 'border-slate-200 text-slate-800 hover:border-emerald-300 hover:bg-slate-50'
            }`}
          >
            <FaUtensils aria-hidden="true" focusable="false" className="shrink-0 text-2xl text-emerald-800" />
            <span className="min-w-0">
              <span className="block text-sm font-bold">Mesa</span>
              {selectedTable ? (
                <span
                  aria-live="polite"
                  aria-atomic="true"
                  className="mt-1 inline-flex flex-wrap items-center gap-1.5 rounded-md bg-emerald-100/70 px-2 py-1 text-[11px] font-medium leading-4 text-emerald-900"
                >
                  <span className="font-semibold">Mesa {selectedTable.table_number}</span>
                  <span aria-hidden="true">·</span>
                  <span>Consumo en local</span>
                </span>
              ) : (
                <span
                  aria-live="polite"
                  aria-atomic="true"
                  className="mt-1 flex flex-wrap gap-x-2 text-[11px] leading-4 text-slate-600"
                >
                  <span>{tableCounts.available} disponibles</span>
                  <span>{tableCounts.occupied} ocupadas</span>
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleOrderTypeChange('llevar')}
            aria-pressed={orderType === 'llevar'}
            aria-label={selectedTakeoutTable
              ? `Tipo de orden: para llevar. Mesa ${selectedTakeoutTable.table_number} seleccionada`
              : 'Tipo de orden: para llevar'}
            className={`flex min-h-24 w-full items-center justify-center gap-3 rounded-xl border bg-white p-3 text-left shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
              orderType === 'llevar'
                ? 'border-emerald-500 bg-emerald-50 text-slate-900 ring-1 ring-emerald-200'
                : 'border-slate-200 text-slate-800 hover:border-emerald-300 hover:bg-slate-50'
            }`}
          >
            <FaShoppingBag aria-hidden="true" focusable="false" className="shrink-0 text-2xl text-emerald-800" />
            <span className="min-w-0">
              <span className="block text-sm font-bold">Llevar</span>
              {selectedTakeoutTable && (
                <span
                  aria-live="polite"
                  aria-atomic="true"
                  className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-emerald-100/70 px-2 py-1 text-[11px] font-medium leading-4 text-emerald-900"
                >
                  <span className="font-semibold">Mesa {selectedTakeoutTable.table_number}</span>
                  <span aria-hidden="true">·</span>
                  <span>Para llevar</span>
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleOrderTypeChange('domicilio')}
            aria-pressed={orderType === 'domicilio'}
            aria-label={selectedDeliveryTable
              ? `Tipo de orden: domicilio. Mesa ${selectedDeliveryTable.table_number} seleccionada`
              : 'Tipo de orden: domicilio'}
            className={`flex min-h-24 w-full items-center justify-center gap-3 rounded-xl border bg-white p-3 text-left shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
              orderType === 'domicilio'
                ? 'border-emerald-500 bg-emerald-50 text-slate-900 ring-1 ring-emerald-200'
                : 'border-slate-200 text-slate-800 hover:border-emerald-300 hover:bg-slate-50'
            }`}
          >
            <FaMotorcycle aria-hidden="true" focusable="false" className="shrink-0 text-2xl text-emerald-800" />
            <span className="min-w-0">
              <span className="block text-sm font-bold">Domicilio</span>
              {selectedDeliveryTable && (
                <span
                  aria-live="polite"
                  aria-atomic="true"
                  className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-emerald-100/70 px-2 py-1 text-[11px] font-medium leading-4 text-emerald-900"
                >
                  <span className="font-semibold">Mesa {selectedDeliveryTable.table_number}</span>
                  <span aria-hidden="true">·</span>
                  <span>Entrega a domicilio</span>
                </span>
              )}
            </span>
          </button>
        </div>
      </div>

      <SimpleTableMapModal
        isOpen={isTableModalOpen}
        onClose={handleCloseTableModal}
        tableRanges={tableRanges}
        tablesStatus={status}
        tablesError={error}
        onRetry={() => dispatch(fetchTables())}
        selectedTableId={selectedTableId}
        onSelectTable={onSelectTable}
      />
    </div>
  );
};

export default TablesSlide;
