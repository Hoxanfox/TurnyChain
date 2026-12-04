// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/ComandasFeedPanel.tsx
// Panel de comandas filtradas que comparte el espacio horizontal con el
// mapa de mesas. Los botones de estado (Todas / Por Verificar / Por Cobrar /
// Pagadas) muestran aquí las comandas correspondientes.
// =================================================================
import React, { useMemo } from 'react';
import type { Order } from '../../../../types/orders';
import type { FilterStatus } from '../cashierDashboardShared/CashierFilters';

interface ComandasFeedPanelProps {
  orders: Order[];
  counts: { todas: number; porVerificar: number; porCobrar: number; pagadas: number };
  filterStatus: FilterStatus;
  onFilterStatusChange: (status: FilterStatus) => void;
  onSelectTable: (tableNumber: number) => void;
  onViewDetail: (orderId: string) => void;
  onOpenCheckout: (orderId: string, total: number, tableNumber: number) => void;
  onConfirmPayment: (orderId: string) => void;
  onRejectPayment: (orderId: string) => void;
}

const isPorCobrarStatus = (status: string) => status === 'entregado' || status === 'pendiente_aprobacion';

const STATUS_TABS: { key: FilterStatus; label: string; icon: string; activeClass: string }[] = [
  { key: 'all', label: 'Todas', icon: '📋', activeClass: 'bg-slate-800 text-white' },
  { key: 'por_verificar', label: 'Verificar', icon: '⚠️', activeClass: 'bg-gradient-to-r from-orange-500 to-red-500 text-white' },
  { key: 'entregado', label: 'Cobrar', icon: '🧾', activeClass: 'bg-gradient-to-r from-blue-500 to-indigo-600 text-white' },
  { key: 'pagado', label: 'Pagadas', icon: '💰', activeClass: 'bg-gradient-to-r from-green-600 to-emerald-600 text-white' },
];

export const ComandasFeedPanel: React.FC<ComandasFeedPanelProps> = ({
  orders,
  counts,
  filterStatus,
  onFilterStatusChange,
  onSelectTable,
  onViewDetail,
  onOpenCheckout,
  onConfirmPayment,
  onRejectPayment,
}) => {
  const sortedOrders = useMemo(
    () => [...orders].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [orders]
  );

  const countFor = (key: FilterStatus): number => {
    if (key === 'all') return counts.todas;
    if (key === 'por_verificar') return counts.porVerificar;
    if (key === 'entregado') return counts.porCobrar;
    return counts.pagadas;
  };

  return (
    <aside className="w-[360px] xl:w-[400px] shrink-0 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col min-h-0 overflow-hidden">
      {/* Encabezado */}
      <div className="px-4 pt-4 pb-3 border-b border-slate-100 shrink-0">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="font-black text-slate-800 leading-tight">Comandas</h2>
            <p className="text-xs text-slate-500">
              {sortedOrders.length} comanda{sortedOrders.length === 1 ? '' : 's'} en vista
            </p>
          </div>
        </div>

        {/* Tabs de estado */}
        <div className="grid grid-cols-4 gap-1.5">
          {STATUS_TABS.map((tab) => {
            const count = countFor(tab.key);
            return (
              <button
                key={tab.key}
                onClick={() => onFilterStatusChange(tab.key)}
                className={`flex flex-col items-center gap-0.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  filterStatus === tab.key
                    ? `${tab.activeClass} shadow-md`
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
                title={tab.label}
              >
                <span className="text-base leading-none">{tab.icon}</span>
                <span className="leading-none">{count}</span>
                <span className="text-[9px] font-semibold opacity-80 leading-none">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Lista de comandas */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
        {sortedOrders.length === 0 ? (
          <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-slate-400">
            <span className="text-4xl mb-3">🗂️</span>
            <p className="text-sm font-semibold">Sin comandas en esta vista</p>
            <p className="text-xs mt-1">Prueba con otro filtro de estado</p>
          </div>
        ) : (
          sortedOrders.map((order) => (
            <div
              key={order.id}
              className="bg-slate-50 rounded-2xl border border-slate-200 p-3 hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  onClick={() => onSelectTable(order.table_number)}
                  className="text-left"
                  title="Ver comandas de la mesa"
                >
                  <p className="font-black text-slate-800 leading-tight">Mesa {order.table_number}</p>
                  <p className="text-xs text-slate-400 font-semibold">#{order.id.slice(0, 8)}</p>
                </button>
                <div className="text-right shrink-0">
                  <p className="font-black text-slate-800">${order.total.toFixed(2)}</p>
                  <p
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      order.status === 'por_verificar'
                        ? 'bg-orange-100 text-orange-700'
                        : isPorCobrarStatus(order.status)
                        ? 'bg-blue-100 text-blue-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {isPorCobrarStatus(order.status) ? 'por cobrar' : order.status.replace('_', ' ')}
                  </p>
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
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-100 transition-colors"
                >
                  📋 Detalle
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
