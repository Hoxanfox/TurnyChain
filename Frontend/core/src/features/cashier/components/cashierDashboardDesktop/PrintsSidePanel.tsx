// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/PrintsSidePanel.tsx
// Panel lateral de impresión: cola de comandas con impresión fallida y
// acceso al monitor. Se muestra junto al mapa de mesas en escritorio.
// =================================================================
import React, { useEffect, useState } from 'react';
import type { Order } from '../../../../types/orders';
import { FailedPrintModal } from '../cashierDashboardShared/FailedPrintModal';

interface PrintsSidePanelProps {
  failedPrints: Order[];
  onOpenPrintMonitor: () => void;
}

const referenceTime = (order: Order) =>
  new Date(order.last_print_attempt_at || order.created_at).getTime();

const formatWaiting = (ms: number) => {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 1) return 'hace menos de 1 min';
  if (minutes < 60) return `hace ${minutes} min`;
  return `hace ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

export const PrintsSidePanel: React.FC<PrintsSidePanelProps> = ({ failedPrints, onOpenPrintMonitor }) => {
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <aside className="w-[360px] xl:w-[400px] shrink-0 bg-white rounded-3xl shadow-sm border border-slate-200 flex flex-col min-h-0 overflow-hidden">
      {/* Encabezado */}
      <div className="px-4 pt-4 pb-3 border-b border-slate-100 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xl ${failedPrints.length > 0 ? 'bg-red-100 text-red-600' : 'bg-indigo-100 text-indigo-600'}`}>
              🖨️
            </div>
            <div>
              <h2 className="font-black text-slate-800 leading-tight">Impresión</h2>
              <p className="text-xs text-slate-500">
                {failedPrints.length > 0
                  ? `${failedPrints.length} comanda${failedPrints.length === 1 ? '' : 's'} con fallo`
                  : 'Sin fallos de impresión'}
              </p>
            </div>
          </div>
          <button
            onClick={onOpenPrintMonitor}
            className="text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-3 py-2 rounded-xl transition-colors shadow-sm"
          >
            🖥️ Monitor
          </button>
        </div>

        {/* Estado general */}
        <div className="mt-3">
          {failedPrints.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-full">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                {failedPrints.length} esperando reimprimir
              </span>
              <span className="text-xs text-slate-400">Haz clic en una comanda para reimprimir</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Todo impreso correctamente
            </div>
          )}
        </div>
      </div>

      {/* Lista de fallos */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
        {failedPrints.length === 0 ? (
          <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-slate-400">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-2xl mb-3">
              ✅
            </div>
            <p className="text-sm font-semibold text-slate-500">No hay comandas esperando impresión</p>
            <p className="text-xs mt-1">Los fallos aparecerán aquí automáticamente</p>
          </div>
        ) : (
          failedPrints.map((order, index) => (
            <button
              key={order.id}
              onClick={() => setSelectedOrder(order)}
              className="w-full text-left rounded-2xl border border-red-200 bg-red-50/60 hover:bg-red-50 hover:border-red-300 hover:shadow-md p-3 transition-all"
              title={order.last_print_error || 'Sin detalle de error'}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-full bg-red-600 text-white text-xs font-black flex items-center justify-center shrink-0">
                    {index + 1}
                  </span>
                  <div>
                    <p className="font-black text-slate-800 leading-tight">Mesa {order.table_number}</p>
                    <p className="text-xs text-slate-500 truncate">{order.waiter_name || 'Sin mesero'} · #{order.id.slice(0, 8)}</p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-bold text-red-700">⏱ {formatWaiting(now - referenceTime(order))}</p>
                  <p className="text-[10px] font-semibold text-slate-400 mt-0.5">Intentos: {order.print_attempts ?? 0}</p>
                </div>
              </div>

              {order.last_print_error && (
                <p className="mt-2 text-[11px] text-red-600 line-clamp-2 border-t border-red-200/70 pt-2">{order.last_print_error}</p>
              )}

              <div className="mt-2 flex items-center justify-end">
                <span className="text-[11px] font-bold text-red-700 bg-white border border-red-200 px-2.5 py-1 rounded-full">
                  🖨️ Reimprimir →
                </span>
              </div>
            </button>
          ))
        )}
      </div>

      <FailedPrintModal order={selectedOrder} onClose={() => setSelectedOrder(null)} />
    </aside>
  );
};
