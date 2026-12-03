import React, { useCallback, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import CurrentOrder from '../components/CurrentOrder';
import SimpleTableMapModal from '../components/SimpleTableMapModal';
import { fetchTables } from '../../admin/components/tables/api/tablesSlice.ts';
import type { AppDispatch, RootState } from '../../../app/store';
import type { CartItem } from '../../../types/menu';
import type { Table } from '../../../types/tables';
import { getTableRanges } from '../utils/waiterUtils';

interface CartSlideProps {
  cart: CartItem[];
  tableId: string;
  tables: Table[];
  orderType: string; // "mesa" | "llevar" | "domicilio"
  onTableChange: (value: string) => void;
  onCartAction: (item: CartItem, action: 'delete') => void;
  onSendOrderWithoutCharge: (customerName?: string) => void;
  onEditItem: (item: CartItem) => void;
  onUpdateItemPrice?: (cartItemId: string, newPrice: number) => void;
  onIncrementQuantity?: (cartItemId: string) => void;
  onDecrementQuantity?: (cartItemId: string) => void;
  onToggleTakeout?: (cartItemId: string) => void;
  onNavigateToMenu?: () => void;
}

const CartSlide: React.FC<CartSlideProps> = ({
  cart,
  tableId,
  tables,
  orderType,
  onTableChange,
  onCartAction,
  onSendOrderWithoutCharge,
  onEditItem,
  onUpdateItemPrice,
  onIncrementQuantity,
  onDecrementQuantity,
  onToggleTakeout,
  onNavigateToMenu
}) => {
  const dispatch = useDispatch<AppDispatch>();
  const { status: tablesStatus, error: tablesError } = useSelector((state: RootState) => state.tables);
  const [showTableMap, setShowTableMap] = useState(false);
  const tableRanges = useMemo(() => getTableRanges(tables), [tables]);
  const handleCloseTableMap = useCallback(() => setShowTableMap(false), []);

  const activeTable = orderType === 'mesa' ? tables.find(table => table.id === tableId) : undefined;
  const orderTypeLabel = orderType === 'mesa'
    ? 'Consumo en mesa'
    : orderType === 'llevar'
    ? 'Para llevar'
    : 'Domicilio';
  const orderContext = orderType === 'mesa'
    ? activeTable ? `Mesa ${activeTable.table_number}` : 'Selecciona una mesa'
    : orderType === 'llevar'
    ? 'Nombre para reclamar en el local'
    : 'Datos de entrega';

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">
      <div className="shrink-0 border-b border-slate-200 bg-white p-3 shadow-sm sm:p-4">
        <div className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-1">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700" aria-hidden="true">
            {orderType === 'mesa' ? (
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 10h18M5 10V6h14v4M5 10v8m14-8v8M8 18v2m8-2v2" />
              </svg>
            ) : orderType === 'llevar' ? (
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M5 8h14l-1 12H6L5 8Zm4 0a3 3 0 0 1 6 0" />
              </svg>
            ) : (
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
                <circle cx="12" cy="10" r="2" strokeWidth={1.8} />
              </svg>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase leading-3 tracking-wide text-slate-500">Tipo de pedido</p>
            <p className="truncate text-sm font-bold leading-4 text-slate-900">
              {orderTypeLabel}
              <span className="font-normal text-slate-600"> · {orderContext}</span>
            </p>
          </div>
          {orderType === 'mesa' && (
            <button
              type="button"
              onClick={() => setShowTableMap(true)}
              className="min-h-11 shrink-0 rounded-xl border border-indigo-200 bg-white px-2 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 sm:px-3 sm:text-sm"
            >
              {activeTable ? 'Cambiar mesa' : 'Elegir mesa'}
            </button>
          )}
        </div>

        {cart.length === 0 && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
            <p className="text-center text-sm text-amber-800">
              Carrito vacío.{' '}
              <button
                type="button"
                onClick={onNavigateToMenu}
                className="font-semibold underline underline-offset-2 hover:text-amber-950"
              >
                Ir al menú
              </button>
            </p>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden px-3 sm:px-4">
        <CurrentOrder
          cart={cart}
          tableId={tableId}
          tables={tables}
          orderType={orderType}
          onTableChange={onTableChange}
          onCartAction={onCartAction}
          onSendOrderWithoutCharge={onSendOrderWithoutCharge}
          onEditItem={onEditItem}
          onUpdateItemPrice={onUpdateItemPrice}
          onIncrementQuantity={onIncrementQuantity}
          onDecrementQuantity={onDecrementQuantity}
          onToggleTakeout={onToggleTakeout}
        />
      </div>

      <SimpleTableMapModal
        isOpen={showTableMap}
        onClose={handleCloseTableMap}
        tableRanges={tableRanges}
        tablesStatus={tablesStatus}
        tablesError={tablesError}
        onRetry={() => dispatch(fetchTables())}
        selectedTableId={tableId}
        onSelectTable={onTableChange}
        clearSelectionOnRangeChange={false}
      />
    </div>
  );
};

export default CartSlide;

