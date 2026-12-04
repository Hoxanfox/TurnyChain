// =================================================================
// ARCHIVO: /src/features/cashier/CashierDashboardDesktop.tsx
// Dashboard de escritorio del cajero: barra superior con acciones
// (Estadísticas / Impresión / BREB), panel lateral desplegable y el
// mapa de mesas ocupando el área de trabajo. La gestión de mesas y
// comandas se hace por medio de modales.
// =================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Order } from '../../../../types/orders';
import type { FilterStatus, PaymentMethodFilter, SortBy } from '../cashierDashboardShared/CashierFilters';
import { StatisticsCard } from '../cashierDashboardShared/StatisticsCard';
import { FilterModal } from '../cashierDashboardShared/FilterModal';
import { FailedPrintQueue } from '../cashierDashboardShared/FailedPrintQueue';
import { PrintMonitorModal } from '../cashierDashboardShared/PrintMonitorModal';
import { TableMapOverviewCard } from '../cashierDashboardShared/TableMapOverviewCard';
import { getOrderPaymentCategory } from '../../hooks/useCashierLogic';
import { OrderIdSearchModal } from '../cashierDashboardShared/OrderIdSearchModal';
import { WaiterPickerModal } from '../cashierDashboardShared/WaiterPickerModal';
import { QuickTablePickerModal } from '../cashierDashboardShared/QuickTablePickerModal';
import { TableOrdersModal } from '../cashierDashboardShared/TableOrdersModal';
import type { CashierNotification, CashierStatistics } from '../../types/cashierDashboardTypes';
import { Notification } from '../../../../components/Notification';
import OrderDetailModal from '../../../shared/orders/components/OrderDetailModal';
import { AttendanceNotebookModal } from '../cashierDashboardShared/AttendanceNotebookModal';
import { TablePaginationModal } from '../cashierDashboardMobile/components/TablePaginationModal';
import { CashRegisterModal } from '../cashierDashboardMobile/components/cashRegister/CashRegisterModal';
import { LayoutEditorModal } from '../layoutEditor/LayoutEditorModal';
import { CashierDesktopSidebar } from './CashierDesktopSidebar';
import { CashierDesktopTopBar } from './CashierDesktopTopBar';
import { ComandasFeedPanel } from './ComandasFeedPanel';

interface CashierDashboardDesktopProps {
  // Estado
  showStats: boolean;
  filterStatus: FilterStatus;
  paymentMethodFilter: PaymentMethodFilter;
  searchQuery: string;
  waiterQuery: string;
  orderIdQuery: string;
  sortBy: SortBy;
  selectedTable: number | null;

  // Datos
  statistics: CashierStatistics;
  ordersByTable: Record<number, Order[]>;
  sortedSelectedOrders: Order[];
  activeOrders?: Order[];
  pendingVerificationCount: number;
  pendingBlockchainCount: number;
  isLoading: boolean;
  hasFailed: boolean;

  // Notificaciones
  notification: CashierNotification | null;

  // Handlers
  onToggleStats: () => void;
  onFilterStatusChange: (status: FilterStatus) => void;
  onPaymentMethodFilterChange: (method: PaymentMethodFilter) => void;
  onSearchQueryChange: (query: string) => void;
  onWaiterQueryChange: (query: string) => void;
  onOrderIdQueryChange: (query: string) => void;
  onSortByChange: (sortBy: SortBy) => void;
  onClearFilters: () => void;
  onExportReport: () => void;
  onOpenPrintSettings: () => void;
  onOpenBlockchainModal: () => void;
  onOpenBrebPanel?: () => void;
  onCloseNotification: () => void;
  onSelectTable: (tableNumber: number) => void;
  onStatusChange: (orderId: string, status: string) => void;
  onConfirmPayment: (orderId: string) => void;
  onRejectPayment: (orderId: string) => void;
  onPrintCommand: (orderId: string) => void;
  onPrintFullCommand: (orderId: string) => void;
  onPreviewTickets: (orderId: string) => void;
  onOpenCheckout: (orderId: string, total: number, tableNumber: number) => void;
  onOpenCheckoutGroup: (ordersInfo: { id: string, total: number }[], total: number, tableNumber: number) => void;
  onRetryPrint: (orderId: string) => void;
  onViewProof: () => void;
  onRetryLoadOrders: () => void;
  shortcutTarget?: { tableNumber: number; orderId: string } | null;
  shortcutNonce?: number;
  hasWsNotification?: boolean;
}

export const CashierDashboardDesktop: React.FC<CashierDashboardDesktopProps> = ({
  showStats,
  filterStatus,
  paymentMethodFilter,
  searchQuery,
  waiterQuery,
  orderIdQuery,
  sortBy,
  selectedTable,
  statistics,
  ordersByTable,
  activeOrders,
  pendingVerificationCount,
  pendingBlockchainCount,
  notification,
  onToggleStats,
  onFilterStatusChange,
  onPaymentMethodFilterChange,
  onSearchQueryChange,
  onWaiterQueryChange,
  onOrderIdQueryChange,
  onSortByChange,
  onClearFilters,
  onExportReport,
  onOpenPrintSettings,
  onOpenBlockchainModal,
  onOpenBrebPanel,
  onCloseNotification,
  onSelectTable,
  onStatusChange,
  onConfirmPayment,
  onRejectPayment,
  onPrintCommand,
  onPrintFullCommand,
  onPreviewTickets,
  onOpenCheckout,
  onOpenCheckoutGroup,
  onRetryPrint,
  shortcutTarget = null,
  shortcutNonce = 0,
  hasWsNotification = false,
}) => {
  const navigate = useNavigate();
  const [selectedOrderIdForDetail, setSelectedOrderIdForDetail] = useState<string | null>(null);
  const [focusedOrderId, setFocusedOrderId] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isPrintQueueOpen, setIsPrintQueueOpen] = useState(false);
  const [isPrintMonitorOpen, setIsPrintMonitorOpen] = useState(false);
  const [isTableModalOpen, setIsTableModalOpen] = useState(false);
  const [isOrderSearchModalOpen, setIsOrderSearchModalOpen] = useState(false);
  const [isWaiterPickerOpen, setIsWaiterPickerOpen] = useState(false);
  const [isQuickTablePickerOpen, setIsQuickTablePickerOpen] = useState(false);
  const [isAttendanceModalOpen, setIsAttendanceModalOpen] = useState(false);
  const [isPaginationModalOpen, setIsPaginationModalOpen] = useState(false);
  const [isLayoutEditorOpen, setIsLayoutEditorOpen] = useState(false);
  const [isCashRegisterOpen, setIsCashRegisterOpen] = useState(false);

  const isPorCobrarStatus = (status: string) => status === 'entregado' || status === 'pendiente_aprobacion';

  // Datos derivados de las órdenes filtradas (panel de comandas)
  const allOrders = Object.values(ordersByTable).flat();

  // Órdenes reales (sin filtrar): el mapa siempre muestra el estado verdadero de cada mesa
  const mapOrders = activeOrders ?? allOrders;
  const mapUrgent = mapOrders.filter((o) => o.status === 'por_verificar');
  const mapDelivered = mapOrders.filter((o) => isPorCobrarStatus(o.status));
  const mapPaid = mapOrders.filter((o) => o.status === 'pagado');

  const cashPayments = allOrders.filter((o) => o.status === 'pagado' && getOrderPaymentCategory(o) === 'efectivo').length;
  const transferPayments = allOrders.filter((o) => o.status === 'pagado' && getOrderPaymentCategory(o) === 'transferencia').length;
  const mixedPayments = allOrders.filter((o) => o.status === 'pagado' && getOrderPaymentCategory(o) === 'mixto').length;
  const paidOrders = allOrders.filter((o) => o.status === 'pagado');
  const tableNumbers = useMemo(
    () => Array.from(new Set(mapOrders.map((o) => o.table_number))).sort((a, b) => a - b),
    [mapOrders]
  );

  // Buckets de mesas por estado (para el mapa)
  const porVerificarTables = Array.from(new Set(mapUrgent.map((o) => o.table_number)));
  const porCobrarTables = Array.from(new Set(mapDelivered.map((o) => o.table_number)));
  const pagadasTables = Array.from(new Set(mapPaid.map((o) => o.table_number)));

  // Contadores globales (para los botones de estado)
  const panelCounts = {
    todas: mapOrders.length,
    porVerificar: mapUrgent.length,
    porCobrar: mapDelivered.length,
    pagadas: mapPaid.length,
  };

  const waiterOptions = useMemo(() => {
    const waiterMap = new Map<string, { ordersCount: number; tables: Set<number> }>();

    allOrders.forEach((order) => {
      const waiterName = (order.waiter_name || '').trim();
      if (!waiterName) return;

      const current = waiterMap.get(waiterName) || { ordersCount: 0, tables: new Set<number>() };
      current.ordersCount += 1;
      current.tables.add(order.table_number);
      waiterMap.set(waiterName, current);
    });

    return Array.from(waiterMap.entries())
      .map(([name, value]) => ({
        name,
        ordersCount: value.ordersCount,
        tablesCount: value.tables.size,
      }))
      .sort((a, b) => b.ordersCount - a.ordersCount || a.name.localeCompare(b.name));
  }, [allOrders]);

  // Datos para StatisticsCard
  const statsForCard = {
    totalOrders: statistics.ordersCount,
    totalRevenue: statistics.totalPaid,
    pendingPayments: pendingVerificationCount,
    verifiedPayments: paidOrders.length,
    cashPayments,
    transferPayments,
    mixedPayments,
    averageOrderValue: statistics.averageOrderValue,
    // Analíticas diarias
    dailyRevenue: statistics.dailyRevenue,
    dailyCash: statistics.dailyCash,
    dailyTransfer: statistics.dailyTransfer,
    dailyOrdersCount: statistics.dailyOrdersCount,
    dailyAverageTicket: statistics.dailyAverageTicket,
  };

  // Calcular filtros activos
  const activeFiltersCount = [
    filterStatus !== 'all',
    paymentMethodFilter !== 'all',
    searchQuery.trim() !== '',
    waiterQuery.trim() !== '',
    orderIdQuery.trim() !== '',
  ].filter(Boolean).length;

  const handleDesktopTableSelect = (tableNumber: number) => {
    onSelectTable(tableNumber);
    setFocusedOrderId(null);
    setIsTableModalOpen(true);
  };

  useEffect(() => {
    if (!shortcutTarget || shortcutNonce === 0) return;
    onSelectTable(shortcutTarget.tableNumber);
    setFocusedOrderId(shortcutTarget.orderId);
    setIsTableModalOpen(true);
  }, [shortcutNonce, shortcutTarget, onSelectTable]);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-100 text-slate-800">
      {/* Panel lateral desplegable */}
      <CashierDesktopSidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        quickTablesCount={tableNumbers.length}
        pendingBlockchainCount={pendingBlockchainCount}
        hasWsNotification={hasWsNotification}
        orderIdQuery={orderIdQuery}
        waiterQuery={waiterQuery}
        onOpenOrderIdSearch={() => setIsOrderSearchModalOpen(true)}
        onOpenWaiterPicker={() => setIsWaiterPickerOpen(true)}
        onToggleStats={onToggleStats}
        onOpenQuickTablePicker={() => setIsQuickTablePickerOpen(true)}
        onOpenCashRegister={() => setIsCashRegisterOpen(true)}
        onOpenAttendanceModal={() => setIsAttendanceModalOpen(true)}
        onOpenBrebPanel={() => onOpenBrebPanel && onOpenBrebPanel()}
        onOpenLayoutEditor={() => setIsLayoutEditorOpen(true)}
        onOpenPrintMonitor={() => setIsPrintMonitorOpen(true)}
        onOpenPrintSettings={onOpenPrintSettings}
        onOpenFilters={() => setIsFiltersOpen(true)}
        onOpenBlockchainModal={onOpenBlockchainModal}
        onExportReport={onExportReport}
      />

      {/* Columna principal */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Notificaciones */}
        {notification && (
          <Notification
            title={notification.title}
            message={notification.message}
            type={notification.type}
            onClose={onCloseNotification}
          />
        )}

        <CashierDesktopTopBar
          onToggleSidebar={() => setIsSidebarOpen(true)}
          porVerificarCount={panelCounts.porVerificar}
          porCobrarCount={panelCounts.porCobrar}
          pagadasCount={panelCounts.pagadas}
          filterStatus={filterStatus}
          showStats={showStats}
          activeFiltersCount={activeFiltersCount}
          hasWsNotification={hasWsNotification}
          onQuickFilter={(status) => onFilterStatusChange(filterStatus === status ? 'all' : status)}
          onToggleStats={onToggleStats}
          onOpenPrintMonitor={() => setIsPrintQueueOpen(true)}
          onOpenBrebPanel={() => onOpenBrebPanel && onOpenBrebPanel()}
          onClearFilters={onClearFilters}
        />

        {/* Área de trabajo: mapa de mesas + panel de comandas */}
        <main className="flex-1 min-h-0 p-4 flex gap-4">
          <div className="flex-1 min-w-0 flex flex-col">
            <TableMapOverviewCard
              tableNumbers={tableNumbers}
              porCobrarTables={porCobrarTables}
              pagadasTables={pagadasTables}
              porVerificarTables={porVerificarTables}
              onSelectTable={handleDesktopTableSelect}
              onOpenPagination={() => setIsPaginationModalOpen(true)}
              onOpenSearchId={() => setIsOrderSearchModalOpen(true)}
              onOpenSearchWaiter={() => setIsWaiterPickerOpen(true)}
            />
          </div>

          <ComandasFeedPanel
            orders={allOrders}
            counts={panelCounts}
            filterStatus={filterStatus}
            onFilterStatusChange={onFilterStatusChange}
            onSelectTable={handleDesktopTableSelect}
            onViewDetail={(orderId) => setSelectedOrderIdForDetail(orderId)}
            onOpenCheckout={onOpenCheckout}
            onConfirmPayment={onConfirmPayment}
            onRejectPayment={onRejectPayment}
          />
        </main>
      </div>

      {/* Estadísticas (superposición) */}
      {showStats ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-slate-50 w-full max-w-6xl max-h-[92vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-6 py-4 bg-white border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center text-2xl">📊</div>
                <div>
                  <h2 className="font-black text-slate-800 text-lg leading-tight">Estadísticas</h2>
                  <p className="text-xs text-slate-500">Resumen del día y estado de órdenes</p>
                </div>
              </div>
              <button
                onClick={onToggleStats}
                className="w-10 h-10 rounded-full border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 flex items-center justify-center shadow-sm transition-colors"
                aria-label="Cerrar estadísticas"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 lg:p-6">
              <StatisticsCard stats={statsForCard} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Cola de impresión fallida (superposición) */}
      {isPrintQueueOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setIsPrintQueueOpen(false)}
        >
          <div
            className="bg-slate-50 w-full max-w-3xl lg:max-w-4xl max-h-[88vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-6 py-4 bg-white border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center text-2xl">🖨️</div>
                <div>
                  <h3 className="font-black text-slate-800 text-lg leading-tight">Impresión</h3>
                  <p className="text-xs text-slate-500">Cola de fallos y monitor de impresión</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsPrintMonitorOpen(true)}
                  className="flex items-center gap-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-4 py-2.5 rounded-xl transition-colors shadow-sm"
                >
                  🖥️ Monitor
                </button>
                <button
                  onClick={() => setIsPrintQueueOpen(false)}
                  className="w-10 h-10 rounded-full border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 flex items-center justify-center shadow-sm transition-colors"
                  aria-label="Cerrar"
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4 lg:p-6">
              <FailedPrintQueue />
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal de Detalle de Orden */}
      {selectedOrderIdForDetail && (
        <OrderDetailModal
          orderId={selectedOrderIdForDetail}
          onClose={() => setSelectedOrderIdForDetail(null)}
          editable={true}
        />
      )}

      {/* Modal de órdenes por mesa con agrupación completa */}
      <TableOrdersModal
        isOpen={isTableModalOpen && selectedTable !== null}
        onClose={() => {
          setIsTableModalOpen(false);
          setFocusedOrderId(null);
        }}
        tableNumber={selectedTable}
        orders={selectedTable ? (ordersByTable[selectedTable] || []) : []}
        highlightOrderId={focusedOrderId}
        onStatusChange={onStatusChange}
        onConfirmPayment={onConfirmPayment}
        onRejectPayment={onRejectPayment}
        onViewDetail={(orderId) => setSelectedOrderIdForDetail(orderId)}
        onPrintCommand={onPrintCommand}
        onPrintFullCommand={onPrintFullCommand}
        onPreviewTickets={onPreviewTickets}
        onOpenCheckout={onOpenCheckout}
        onOpenCheckoutGroup={onOpenCheckoutGroup}
        onRetryPrint={onRetryPrint}
        onCancelOrder={(orderId) => onStatusChange(orderId, 'cancelado')}
      />

      <FilterModal
        isOpen={isFiltersOpen}
        onClose={() => setIsFiltersOpen(false)}
        filterStatus={filterStatus}
        paymentMethodFilter={paymentMethodFilter}
        searchQuery={searchQuery}
        sortBy={sortBy}
        onFilterStatusChange={onFilterStatusChange}
        onPaymentMethodFilterChange={onPaymentMethodFilterChange}
        onSearchQueryChange={onSearchQueryChange}
        onSortByChange={onSortByChange}
        onClearFilters={onClearFilters}
      />

      <OrderIdSearchModal
        isOpen={isOrderSearchModalOpen}
        value={orderIdQuery}
        onChange={onOrderIdQueryChange}
        onSubmit={(value) => {
          const normalized = value.trim();
          if (!normalized) return;
          setIsOrderSearchModalOpen(false);
          onOrderIdQueryChange('');
          navigate(`/cashier/search/${encodeURIComponent(normalized)}`);
        }}
        onClose={() => setIsOrderSearchModalOpen(false)}
      />

      <WaiterPickerModal
        isOpen={isWaiterPickerOpen}
        waiters={waiterOptions}
        selectedWaiter={waiterQuery}
        onSelectWaiter={(waiterName) => {
          const normalized = waiterName.trim();
          if (!normalized) return;
          onWaiterQueryChange(normalized);
          navigate(`/cashier/search/waiter/${encodeURIComponent(normalized)}`);
        }}
        onClear={() => onWaiterQueryChange('')}
        onClose={() => setIsWaiterPickerOpen(false)}
      />

      <QuickTablePickerModal
        isOpen={isQuickTablePickerOpen}
        tableNumbers={tableNumbers}
        selectedTable={selectedTable}
        onSelectTable={(tableNumber) => {
          onSelectTable(tableNumber);
          setFocusedOrderId(null);
          setIsTableModalOpen(true);
        }}
        onClose={() => setIsQuickTablePickerOpen(false)}
      />

      <AttendanceNotebookModal
        isOpen={isAttendanceModalOpen}
        onClose={() => setIsAttendanceModalOpen(false)}
      />

      <TablePaginationModal
        isOpen={isPaginationModalOpen}
        onClose={() => setIsPaginationModalOpen(false)}
        tableNumbers={tableNumbers}
        ordersByTable={ordersByTable}
        onViewOrders={(tableNumber) => {
          setIsPaginationModalOpen(false);
          handleDesktopTableSelect(tableNumber);
        }}
      />

      <LayoutEditorModal
        isOpen={isLayoutEditorOpen}
        onClose={() => setIsLayoutEditorOpen(false)}
      />

      <CashRegisterModal
        isOpen={isCashRegisterOpen}
        onClose={() => setIsCashRegisterOpen(false)}
      />

      <PrintMonitorModal
        isOpen={isPrintMonitorOpen}
        onClose={() => setIsPrintMonitorOpen(false)}
        orders={allOrders}
        onRetryPrint={onRetryPrint}
      />
    </div>
  );
};
