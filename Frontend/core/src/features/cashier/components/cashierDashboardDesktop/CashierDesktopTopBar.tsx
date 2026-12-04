// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/CashierDesktopTopBar.tsx
// Barra superior compacta: menú de herramientas + acciones globales.
// (Los filtros de estado viven en el panel de comandas, no aquí).
// =================================================================
import React from 'react';
import { MdAssessment, MdPrint, MdSmartphone, MdFilterAlt, MdMenu } from 'react-icons/md';

interface CashierDesktopTopBarProps {
  onToggleSidebar: () => void;
  showStats: boolean;
  activeFiltersCount: number;
  hasWsNotification: boolean;
  failedPrintsCount: number;
  onToggleStats: () => void;
  onOpenPrintMonitor: () => void;
  onOpenBrebPanel: () => void;
  onClearFilters: () => void;
}

export const CashierDesktopTopBar: React.FC<CashierDesktopTopBarProps> = ({
  onToggleSidebar,
  showStats,
  activeFiltersCount,
  hasWsNotification,
  failedPrintsCount,
  onToggleStats,
  onOpenPrintMonitor,
  onOpenBrebPanel,
  onClearFilters,
}) => {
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

      <h1 className="font-black text-slate-800 text-lg">Panel del Cajero</h1>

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
        className="relative flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 text-sm font-bold transition-colors"
        title="Impresión"
      >
        <MdPrint size={18} />
        <span className="hidden lg:inline">Impresión</span>
        {failedPrintsCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-black flex items-center justify-center border-2 border-white shadow">
            {failedPrintsCount}
          </span>
        )}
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
