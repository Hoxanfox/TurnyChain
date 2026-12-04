// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/StatusColumnsBoard.tsx
// Tablero de columnas por estado: ⚠️ Por Verificar | 🧾 Por Cobrar | 💰 Pagadas.
// Ocupa todo el ancho disponible y da acceso rápido a las acciones de cada comanda.
// =================================================================
import React, { useMemo } from 'react';
import type { Order } from '../../../../types/orders';
import { getOrderPaymentCategory } from '../../hooks/useCashierLogic';

interface StatusColumnsBoardProps {
  ordersByTable: Record<number, Order[]>;
  onConfirmPayment: (orderId: string) => void;
  onRejectPayment: (orderId: string) => void;
  onViewDetail: (orderId: string) => void;
  onOpenCheckout: (orderId: string, total: number, tableNumber: number) => void;
  onSelectTable: (tableNumber: number) => void;
}

interface ColumnDef {
  key: 'por_verificar' | 'por_cobrar' | 'pagadas';
  title: string;
  icon: string;
  headerClass: string;
  countClass: string;
}

const COLUMNS: ColumnDef[] = [
  {
    key: 'por_verificar',
    title: 'Por Verificar',
    icon: '⚠️',
    headerClass: 'from-orange-500 to-red-500',
    countClass: 'bg-orange-100 text-orange-700',
  },
  {
    key: 'por_cobrar',
    title: 'Por Cobrar',
    icon: '🧾',
    headerClass: 'from-blue-500 to-indigo-600',
    countClass: 'bg-blue-100 text-blue-700',
  },
  {
    key: 'pagadas',
    title: 'Pagadas',
    icon: '💰',
    headerClass: 'from-green-600 to-emerald-600',
    countClass: 'bg-emerald-100 text-emerald-700',
  },
];

const isPorCobrarStatus = (status: string) => status === 'entregado' || status === 'pendiente_aprobacion';

export const StatusColumnsBoard: React.FC<StatusColumnsBoardProps> = ({
  ordersByTable,
  onConfirmPayment,
  onRejectPayment,
  onViewDetail,
  onOpenCheckout,
  onSelectTable,
}) => {
  const columnsData = useMemo(() => {
    const all = Object.values(ordersByTable).flat();
    const byTime = (a: Order, b: Order) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    return {
      por_verificar: all.filter((o) => o.status === 'por_verificar').sort(byTime),
      por_cobrar: all.filter((o) => isPorCobrarStatus(o.status)).sort(byTime),
      pagadas: all.filter((o) => o.status === 'pagado').sort(byTime),
    };
  }, [ordersByTable]);

  const renderCard = (order: Order) => {
    const category = getOrderPaymentCategory(order);
    return (
      <div
        key={order.id}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition-shadow p-3"
      >
        <div className="flex items-start justify-between gap-2">
          <button
            onClick={() => onSelectTable(order.table_number)}
            className="text-left"
            title="Ver comandas de la mesa"
          >
            <p className="font-black text-slate-800 leading-tight">
              Mesa {order.table_number}
            </p>
            <p className="text-xs text-slate-400 font-semibold">#{order.id.slice(0, 8)}</p>
          </button>
          <div className="text-right shrink-0">
            <p className="font-black text-slate-800">${order.total.toFixed(2)}</p>
            {order.status === 'pagado' && (
              <p className="text-[10px] font-bold text-slate-400 uppercase">{category}</p>
            )}
          </div>
        </div>
        <p className="mt-1 text-xs text-slate-500 truncate">Mesero: {order.waiter_name || 'N/A'}</p>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {order.status === 'por_verificar' ? (
            <>
              <button
                onClick={() => onConfirmPayment(order.id)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-green-600 to-emerald-600 text-white text-xs font-bold hover:from-green-700 hover:to-emerald-700 transition-all"
              >
                ✓ Confirmar
              </button>
              <button
                onClick={() => onRejectPayment(order.id)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-red-600 to-pink-600 text-white text-xs font-bold hover:from-red-700 hover:to-pink-700 transition-all"
              >
                ✕ Rechazar
              </button>
            </>
          ) : isPorCobrarStatus(order.status) ? (
            <button
              onClick={() => onOpenCheckout(order.id, order.total, order.table_number)}
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-xs font-bold hover:from-blue-700 hover:to-indigo-700 transition-all"
            >
              💳 Cobrar
            </button>
          ) : null}
          <button
            onClick={() => onViewDetail(order.id)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200 transition-colors"
          >
            📋 Detalle
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-3 gap-3">
      {COLUMNS.map((column) => {
        const orders = columnsData[column.key];
        const total = orders.reduce((sum, o) => sum + o.total, 0);
        return (
          <div key={column.key} className="flex flex-col min-h-0 rounded-2xl bg-slate-50 border border-slate-200 overflow-hidden">
            <div className={`bg-gradient-to-r ${column.headerClass} px-4 py-2.5 flex items-center justify-between shrink-0`}>
              <div className="flex items-center gap-2 text-white">
                <span className="text-lg leading-none">{column.icon}</span>
                <p className="font-black text-sm">{column.title}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white/80">${total.toFixed(2)}</span>
                <span className={`text-xs font-black px-2 py-0.5 rounded-full ${column.countClass}`}>{orders.length}</span>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {orders.length === 0 ? (
                <div className="h-full min-h-[120px] flex flex-col items-center justify-center text-slate-400">
                  <span className="text-3xl mb-2">{column.icon}</span>
                  <p className="text-xs font-semibold">Sin comandas</p>
                </div>
              ) : (
                orders.map(renderCard)
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
