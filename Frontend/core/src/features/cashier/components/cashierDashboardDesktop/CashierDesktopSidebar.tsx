// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/CashierDesktopSidebar.tsx
// Sidebar fijo para la vista de escritorio del cajero (colapsable a iconos).
// =================================================================
import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MdSearch,
  MdPerson,
  MdAssessment,
  MdHistory,
  MdStore,
  MdEventSeat,
  MdNoteAdd,
  MdMenuBook,
  MdSmartphone,
  MdMap,
  MdPrint,
  MdSettings,
  MdReceiptLong,
  MdInventory,
  MdRestaurantMenu,
  MdFileDownload,
  MdLink,
  MdInsights,
  MdChevronLeft,
} from 'react-icons/md';

interface CashierDesktopSidebarProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  quickTablesCount: number;
  pendingBlockchainCount: number;
  hasWsNotification: boolean;
  orderIdQuery: string;
  waiterQuery: string;
  onOpenOrderIdSearch: () => void;
  onOpenWaiterPicker: () => void;
  onToggleStats: () => void;
  onOpenQuickTablePicker: () => void;
  onOpenCashRegister: () => void;
  onOpenAttendanceModal: () => void;
  onOpenBrebPanel: () => void;
  onOpenLayoutEditor: () => void;
  onOpenPrintMonitor: () => void;
  onOpenPrintSettings: () => void;
  onOpenBlockchainModal: () => void;
  onExportReport: () => void;
}

interface SidebarItemProps {
  icon: React.ReactNode;
  text: string;
  onClick: () => void;
  isCollapsed: boolean;
  isActive?: boolean;
  badge?: number;
  accent?: string;
}

const SidebarItem: React.FC<SidebarItemProps> = ({ icon, text, onClick, isCollapsed, isActive = false, badge, accent = 'text-slate-300' }) => (
  <button
    onClick={onClick}
    title={text}
    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors duration-150 ${
      isActive
        ? 'bg-indigo-600 text-white shadow-md shadow-indigo-900/40'
        : `hover:bg-white/10 hover:text-white ${accent}`
    }`}
  >
    <span className="w-6 flex justify-center text-xl shrink-0">{icon}</span>
    {!isCollapsed && <span className="text-sm font-semibold truncate">{text}</span>}
    {!isCollapsed && badge !== undefined && badge > 0 && (
      <span className={`ml-auto text-xs px-2 py-0.5 rounded-full font-black ${isActive ? 'bg-white text-indigo-700' : 'bg-indigo-500 text-white'}`}>
        {badge}
      </span>
    )}
    {isCollapsed && badge !== undefined && badge > 0 && (
      <span className="absolute ml-6 -mt-6 min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-500 text-white text-[10px] font-black flex items-center justify-center">
        {badge}
      </span>
    )}
  </button>
);

export const CashierDesktopSidebar: React.FC<CashierDesktopSidebarProps> = ({
  isCollapsed,
  onToggleCollapse,
  quickTablesCount,
  pendingBlockchainCount,
  hasWsNotification,
  orderIdQuery,
  waiterQuery,
  onOpenOrderIdSearch,
  onOpenWaiterPicker,
  onToggleStats,
  onOpenQuickTablePicker,
  onOpenCashRegister,
  onOpenAttendanceModal,
  onOpenBrebPanel,
  onOpenLayoutEditor,
  onOpenPrintMonitor,
  onOpenPrintSettings,
  onOpenBlockchainModal,
  onExportReport,
}) => {
  const navigate = useNavigate();

  return (
    <aside
      className={`bg-slate-900 text-slate-200 flex flex-col shrink-0 h-full transition-all duration-300 ${
        isCollapsed ? 'w-[76px]' : 'w-64'
      }`}
    >
      {/* Marca */}
      <div className="flex items-center gap-3 px-4 py-4 border-b border-white/10">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white text-xl font-black shrink-0 shadow-md">
          T
        </div>
        {!isCollapsed && (
          <div className="min-w-0">
            <p className="text-white font-black leading-tight truncate">TurnyChain</p>
            <p className="text-xs text-slate-400 truncate">Panel del Cajero</p>
          </div>
        )}
      </div>

      {/* Navegación */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 space-y-6">
        {!isCollapsed && (
          <p className="px-2 text-[10px] font-black text-slate-500 uppercase tracking-widest">Búsqueda y Vistas</p>
        )}
        <div className="space-y-1">
          <SidebarItem icon={<MdSearch />} text="Buscar por Orden" onClick={onOpenOrderIdSearch} isCollapsed={isCollapsed} isActive={!!orderIdQuery} />
          <SidebarItem icon={<MdPerson />} text="Buscar por Mesero" onClick={onOpenWaiterPicker} isCollapsed={isCollapsed} isActive={!!waiterQuery} />
          <SidebarItem icon={<MdAssessment />} text="Ver Estadísticas" onClick={onToggleStats} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdHistory />} text="Historial Facturas" onClick={() => navigate('/cashier/history')} isCollapsed={isCollapsed} />
        </div>

        {!isCollapsed && (
          <p className="px-2 text-[10px] font-black text-slate-500 uppercase tracking-widest">Operaciones</p>
        )}
        <div className="space-y-1">
          <SidebarItem icon={<MdStore />} text="Control de Caja" onClick={onOpenCashRegister} isCollapsed={isCollapsed} accent="text-emerald-300" />
          <SidebarItem icon={<MdEventSeat />} text="Mesas Activas" onClick={onOpenQuickTablePicker} isCollapsed={isCollapsed} badge={quickTablesCount} />
          <SidebarItem icon={<MdNoteAdd />} text="Tomar Comanda" onClick={() => navigate('/cashier/take-order')} isCollapsed={isCollapsed} accent="text-teal-300" />
          <SidebarItem icon={<MdMenuBook />} text="Cuaderno Asistencias" onClick={onOpenAttendanceModal} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdSmartphone />} text="Notificaciones BREB" onClick={onOpenBrebPanel} isCollapsed={isCollapsed} badge={hasWsNotification ? 1 : undefined} />
          <SidebarItem icon={<MdMap />} text="Editar Plano de Mesas" onClick={onOpenLayoutEditor} isCollapsed={isCollapsed} accent="text-amber-300" />
          <SidebarItem icon={<MdPrint />} text="Monitor de Impresión" onClick={onOpenPrintMonitor} isCollapsed={isCollapsed} />
        </div>

        {!isCollapsed && (
          <p className="px-2 text-[10px] font-black text-slate-500 uppercase tracking-widest">Avanzado</p>
        )}
        <div className="space-y-1">
          <SidebarItem icon={<MdSettings />} text="Ajustes de Impresión" onClick={onOpenPrintSettings} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdReceiptLong />} text="Historial Recepciones" onClick={() => navigate('/inventory/receipts/history')} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdInventory />} text="Ajustar Existencias" onClick={() => navigate('/inventory/managed-stock')} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdRestaurantMenu />} text="Productos y Menú" onClick={() => navigate('/cashier/menu-tools')} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdFileDownload />} text="Exportar Reporte" onClick={onExportReport} isCollapsed={isCollapsed} />
          <SidebarItem icon={<MdLink />} text="Panel de Blockchain" onClick={onOpenBlockchainModal} isCollapsed={isCollapsed} badge={pendingBlockchainCount} accent="text-amber-300" />
          <SidebarItem icon={<MdInsights />} text="Métricas del Sistema" onClick={() => navigate('/cashier/metrics')} isCollapsed={isCollapsed} />
        </div>
      </nav>

      {/* Colapsar */}
      <div className="border-t border-white/10 p-3">
        <button
          onClick={onToggleCollapse}
          className="w-full flex items-center justify-center gap-2 py-2 rounded-xl text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
          title={isCollapsed ? 'Expandir menú' : 'Colapsar menú'}
        >
          <MdChevronLeft className={`text-xl transition-transform duration-300 ${isCollapsed ? 'rotate-180' : ''}`} />
          {!isCollapsed && <span className="text-xs font-semibold">Colapsar menú</span>}
        </button>
      </div>
    </aside>
  );
};
