// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/CashierDesktopTopBar.tsx
// Barra superior compacta: contadores por estado + acciones rápidas.
// =================================================================
import React from 'react';
import { MdAssessment, MdPrint, MdSmartphone, MdFilterAlt, MdMenu } from 'react-icons/md';
import type { FilterStatus } from '../cashierDashboardShared/CashierFilters';

interface CashierDesktopTopBarProps {
  onToggleSidebar: () => void;
  porVerificarCount: number;
  porCobrarCount: number;
  pagadasCount: number;
  filterStatus: FilterStatus;
  showStats: boolean;
  activeFiltersCount: number;
  hasWsNotification: boolean;
  onQuickFilter: (status: FilterStatus) => void;
  onToggleStats: () => void;
  onOpenPrintMonitor: () => void;
  onOpenBrebPanel: () => void;
  onClearFilters: () => void;
}

export const CashierDesktopTopBar: React.FC<CashierDesktopTopBarProps> = ({
  onToggleSidebar,
  porVerificarCount,
  porCobrarCount,
  pagadasCount,
  filterStatus,
  showStats,
  activeFiltersCount,
  hasWsNotification,
  onQuickFilter,
  onToggleStats,
  onOpenPrintMonitor,
  onOpenBrebPanel,
  onClearFilters,
}) => {
  const pill = (active: boolean, gradient: string) =>
    `flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-sm transition-all shadow-sm border ${
      active ? `${gradient} text-white border-transparent shadow-md` : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
    }`;

  return (
    <header className="h-16 shrink-0 bg-white border-b border-slate-200 flex items-center gap-3 px-5">
      {/* Botón de menú (despliega el panel lateral) */}
      <button
        onClick={onToggleSidebar}
        className="flex items-center justify-center w-10 h-10 rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition-colors shadow-sm"
        title="Menú de herramientas"
        aria-label="Abrir menú de herramientas"
      >
        <MdMenu size={22} />
      </button>

      {/* Contadores de estado (filtros rápidos) */}
      <div className="flex items-center gap-2">
        <button onClick={() => onQuickFilter('por_verificar')} className={pill(filterStatus === 'por_verificar', 'bg-gradient-to-r from-orange-500 to-red-500')}>
          <span className="text-lg leading-none">⚠️</span>
          <span>{porVerificarCount}</span>
          <span className="hidden xl:inline text-xs font-semibold">Por Verificar</span>
        </button>
        <button onClick={() => onQuickFilter('entregado')} className={pill(filterStatus === 'entregado', 'bg-gradient-to-r from-blue-500 to-indigo-600')}>
          <span className="text-lg leading-none">🧾</span>
          <span>{porCobrarCount}</span>
          <span className="hidden xl:inline text-xs font-semibold">Por Cobrar</span>
        </button>
        <button onClick={() => onQuickFilter('pagado')} className={pill(filterStatus === 'pagado', 'bg-gradient-to-r from-green-600 to-emerald-600')}>
          <span className="text-lg leading-none">💰</span>
          <span>{pagadasCount}</span>
          <span className="hidden xl:inline text-xs font-semibold">Pagadas</span>
        </button>
      </div>

      <div className="flex-1" />

      {/* Filtros activos */}
      {activeFiltersCount > 0 && (
        <button
          onClick={onClearFilters}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 text-xs font-bold hover:bg-amber-100 transition-colors"
          title="Limpiar filtros"
        >
          <MdFilterAlt size={16} />
          {activeFiltersCount} filtro{activeFiltersCount > 1 ? 's' : ''} activo{activeFiltersCount > 1 ? 's' : ''}
          <span className="text-amber-500 font-black">✕</span>
        </button>
      )}

      {/* Acciones */}
      <button
        onClick={onToggleStats}
        className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold transition-colors ${
          showStats ? 'bg-indigo-600 text-white shadow-md' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
        }`}
        title="Estadísticas"
      >
        <MdAssessment size={18} />
        <span className="hidden lg:inline">Estadísticas</span>
      </button>

      <button
        onClick={onOpenPrintMonitor}
        className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 text-sm font-bold transition-colors"
        title="Monitor de impresión"
      >
        <MdPrint size={18} />
        <span className="hidden lg:inline">Impresión</span>
      </button>

      <button
        onClick={onOpenBrebPanel}
        className="relative flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 text-sm font-bold transition-colors"
        title="Notificaciones BREB"
      >
        <MdSmartphone size={18} />
        <span className="hidden lg:inline">BREB</span>
        {hasWsNotification && (
          <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-500 border-2 border-white" />
        )}
      </button>
    </header>
  );
};
