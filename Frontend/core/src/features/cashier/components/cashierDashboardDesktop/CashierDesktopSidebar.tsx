// =================================================================
// ARCHIVO: /src/features/cashier/components/cashierDashboardDesktop/CashierDesktopSidebar.tsx
// Panel lateral desplegable para la vista de escritorio del cajero.
// Se abre/cierra con el botón hamburguesa de la barra superior (no es fijo).
// =================================================================
import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { logout, setActiveRole } from '../../../auth/authSlice';
import type { AppDispatch, RootState } from '../../../../app/store';
import type { UserRole } from '../../../../types/auth';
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
  MdFilterAlt,
  MdReceiptLong,
  MdInventory,
  MdRestaurantMenu,
  MdFileDownload,
  MdLink,
  MdInsights,
  MdLogout,
  MdBuild,
  MdLocalShipping,
  MdShoppingBag,
} from 'react-icons/md';

interface CashierDesktopSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  quickTablesCount: number;
  pendingBlockchainCount: number;
  hasWsNotification: boolean;
  failedPrintCount: number;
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
  onOpenFilters: () => void;
  onOpenBlockchainModal: () => void;
  onExportReport: () => void;
}

interface SidebarItemProps {
  icon: React.ReactNode;
  text: string;
  onClick: () => void;
  isActive?: boolean;
  badge?: number;
  badgeClass?: string;
  accent?: string;
}

const SidebarItem: React.FC<SidebarItemProps> = ({ icon, text, onClick, isActive = false, badge, badgeClass = 'bg-indigo-500 text-white', accent = 'text-slate-300' }) => (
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
    <span className="text-sm font-semibold truncate">{text}</span>
    {badge !== undefined && badge > 0 && (
      <span className={`ml-auto text-xs px-2 py-0.5 rounded-full font-black ${isActive ? 'bg-white text-indigo-700' : badgeClass}`}>
        {badge}
      </span>
    )}
  </button>
);

export const CashierDesktopSidebar: React.FC<CashierDesktopSidebarProps> = ({
  isOpen,
  onClose,
  quickTablesCount,
  pendingBlockchainCount,
  hasWsNotification,
  failedPrintCount,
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
  onOpenFilters,
  onOpenBlockchainModal,
  onExportReport,
}) => {
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();
  const user = useSelector((state: RootState) => state.auth.user);
  const roles = user?.roles?.length ? user.roles : user?.role ? [user.role] : [];

  const handleLogout = () => {
    dispatch(logout());
    navigate('/login');
  };

  // Cada acción cierra el panel para que no tape el área de trabajo
  const run = (action: () => void) => {
    action();
    onClose();
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-black/50 z-[55] transition-opacity duration-300 ${isOpen ? 'opacity-100 visible' : 'opacity-0 invisible'}`}
        onClick={onClose}
      />

      {/* Panel lateral */}
      <aside
        className={`fixed inset-y-0 left-0 z-[60] w-72 max-w-[85vw] bg-slate-900 text-slate-200 flex flex-col shadow-2xl transform transition-transform duration-300 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Marca */}
        <div className="flex items-center gap-3 px-4 py-4 border-b border-white/10">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white text-xl font-black shrink-0 shadow-md">
            T
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-white font-black leading-tight truncate">TurnyChain</p>
            <p className="text-xs text-slate-400 truncate">Herramientas del Cajero</p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
            aria-label="Cerrar menú"
          >
            ✕
          </button>
        </div>

        {/* Navegación */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 space-y-6">
          <div className="space-y-1">
            <p className="px-2 pb-1 text-[10px] font-black text-slate-500 uppercase tracking-widest">Búsqueda y Vistas</p>
            <SidebarItem icon={<MdSearch />} text="Buscar por Orden" onClick={() => run(onOpenOrderIdSearch)} isActive={!!orderIdQuery} />
            <SidebarItem icon={<MdPerson />} text="Buscar por Mesero" onClick={() => run(onOpenWaiterPicker)} isActive={!!waiterQuery} />
            <SidebarItem icon={<MdAssessment />} text="Ver Estadísticas" onClick={() => run(onToggleStats)} />
            <SidebarItem icon={<MdFilterAlt />} text="Filtros Avanzados" onClick={() => run(onOpenFilters)} />
            <SidebarItem icon={<MdHistory />} text="Historial Facturas" onClick={() => run(() => navigate('/cashier/history'))} />
          </div>

          <div className="space-y-1">
            <p className="px-2 pb-1 text-[10px] font-black text-slate-500 uppercase tracking-widest">Operaciones</p>
            <SidebarItem icon={<MdStore />} text="Control de Caja" onClick={() => run(onOpenCashRegister)} accent="text-emerald-300" />
            <SidebarItem icon={<MdEventSeat />} text="Mesas Activas" onClick={() => run(onOpenQuickTablePicker)} badge={quickTablesCount} />
            <SidebarItem icon={<MdNoteAdd />} text="Tomar Comanda" onClick={() => run(() => navigate('/cashier/take-order'))} accent="text-teal-300" />
            <SidebarItem icon={<MdMenuBook />} text="Cuaderno Asistencias" onClick={() => run(onOpenAttendanceModal)} />
            <SidebarItem icon={<MdSmartphone />} text="Notificaciones BREB" onClick={() => run(onOpenBrebPanel)} badge={hasWsNotification ? 1 : undefined} />
            <SidebarItem icon={<MdMap />} text="Editar Plano de Mesas" onClick={() => run(onOpenLayoutEditor)} accent="text-amber-300" />
            <SidebarItem icon={<MdPrint />} text="Monitor de Impresión" onClick={() => run(onOpenPrintMonitor)} badge={failedPrintCount} badgeClass="bg-red-500 text-white" />
            <SidebarItem icon={<MdBuild />} text="Impresoras y Estaciones" onClick={() => run(() => navigate('/cashier/printers'))} />
            <SidebarItem icon={<MdLocalShipping />} text="Recepción de Mercancía" onClick={() => run(() => navigate('/inventory/receptions'))} accent="text-teal-300" />
            <SidebarItem icon={<MdShoppingBag />} text="Bodega de Bolsas" onClick={() => run(() => navigate('/inventory/bags'))} accent="text-teal-300" />
          </div>

          <div className="space-y-1">
            <p className="px-2 pb-1 text-[10px] font-black text-slate-500 uppercase tracking-widest">Avanzado</p>
            <SidebarItem icon={<MdSettings />} text="Ajustes de Impresión" onClick={() => run(onOpenPrintSettings)} />
            <SidebarItem icon={<MdReceiptLong />} text="Historial Recepciones" onClick={() => run(() => navigate('/inventory/receipts/history'))} />
            <SidebarItem icon={<MdInventory />} text="Ajustar Existencias" onClick={() => run(() => navigate('/inventory/managed-stock'))} />
            <SidebarItem icon={<MdRestaurantMenu />} text="Productos y Menú" onClick={() => run(() => navigate('/cashier/menu-tools'))} />
            <SidebarItem icon={<MdFileDownload />} text="Exportar Reporte" onClick={() => run(onExportReport)} />
            <SidebarItem icon={<MdLink />} text="Panel de Blockchain" onClick={() => run(onOpenBlockchainModal)} badge={pendingBlockchainCount} accent="text-amber-300" />
            <SidebarItem icon={<MdInsights />} text="Métricas del Sistema" onClick={() => run(() => navigate('/cashier/metrics'))} />
          </div>
        </nav>

        {/* Rol y sesión */}
        <div className="border-t border-white/10 p-3 space-y-2">
          {roles.length > 1 && (
            <select
              value={user?.role || roles[0]}
              onChange={(event) => {
                dispatch(setActiveRole(event.target.value as UserRole));
                window.location.assign('/dashboard');
              }}
              className="w-full rounded-xl bg-white/10 border border-white/10 px-3 py-2.5 text-sm font-semibold text-white focus:outline-none focus:ring-2 focus:ring-indigo-400"
              aria-label="Cambiar rol"
            >
              {roles.map((role) => (
                <option key={role} value={role} className="text-slate-800">
                  {role[0].toUpperCase() + role.slice(1)}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-red-500/90 hover:bg-red-600 text-white font-semibold transition-colors"
          >
            <span className="w-6 flex justify-center text-xl shrink-0">
              <MdLogout size={20} />
            </span>
            <span className="text-sm">Cerrar Sesión</span>
          </button>
          <p className="text-center text-xs text-slate-500 font-semibold pt-1">TurnyChain OS v1.0</p>
        </div>
      </aside>
    </>
  );
};
