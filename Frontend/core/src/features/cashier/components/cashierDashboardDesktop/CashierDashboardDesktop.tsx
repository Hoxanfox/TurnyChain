// =================================================================
// ARCHIVO: /src/features/cashier/CashierDashboardDesktop.tsx
// Dashboard de escritorio del cajero: sidebar izquierdo + área de trabajo
// a todo el ancho (mapa de mesas | columnas de comandas | monitor de impresión).
// =================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Order } from '../../../../types/orders';
import { CashierFilters } from '../cashierDashboardShared/CashierFilters';
import type { FilterStatus, PaymentMethodFilter, SortBy } from '../cashierDashboardShared/CashierFilters';
import { StatisticsCard } from '../cashierDashboardShared/StatisticsCard';
import { CinemaTablesSelector } from '../cashierDashboardShared/CinemaTablesSelector';
import { FailedPrintQueue } from '../cashierDashboardShared/FailedPrintQueue';
import { PrintMonitorModal } from '../cashierDashboardShared/PrintMonitorModal';
import { TableMapOverviewCard } from '../cashierDashboardShared/TableMapOverviewCard';
import { getOrderPaymentCategory } from '../../hooks/useCashierLogic';
import { OrderIdSearchModal } from '../cashierDashboardShared/OrderIdSearchModal';
import { WaiterPickerModal } from '../cashierDashboardShared/WaiterPickerModal';
import { QuickTablePickerModal } from '../cashierDashboardShared/QuickTablePickerModal';
import { OrdersPanel } from '../cashierDashboardShared/OrdersPanel';
import { TableOrdersModal } from '../cashierDashboardShared/TableOrdersModal';
import { QuickProofView } from '../cashierDashboardShared/QuickProofView';
import type { CashierNotification, CashierStatistics } from '../../types/cashierDashboardTypes';
import { Notification } from '../../../../components/Notification';
import OrderDetailModal from '../../../shared/orders/components/OrderDetailModal';
import { AttendanceNotebookModal } from '../cashierDashboardShared/AttendanceNotebookModal';
import { TablePaginationModal } from '../cashierDashboardMobile/components/TablePaginationModal';
import { CashRegisterModal } from '../cashierDashboardMobile/components/cashRegister/CashRegisterModal';
import { LayoutEditorModal } from '../layoutEditor/LayoutEditorModal';
import { CashierDesktopSidebar } from './CashierDesktopSidebar';
import { CashierDesktopTopBar } from './CashierDesktopTopBar';
import { StatusColumnsBoard } from './StatusColumnsBoard';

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

type DesktopViewMode = 'columns' | 'tables' | 'urgent';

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
  sortedSelectedOrders,
  pendingVerificationCount,
  pendingBlockchainCount,
  isLoading,
  hasFailed,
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
  onRetryLoadOrders,
  shortcutTarget = null,
  shortcutNonce = 0,
  hasWsNotification = false,
}) => {
  const navigate = useNavigate();
  const [selectedProofOrder, setSelectedProofOrder] = useState<Order | null>(null);
  const [selectedOrderIdForDetail, setSelectedOrderIdForDetail] = useState<string | null>(null);
  const [focusedOrderId, setFocusedOrderId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DesktopViewMode>('columns');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isPrintPanelOpen, setIsPrintPanelOpen] = useState(false);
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
  const isPayableStatus = (status: string) => status === 'por_verificar' || isPorCobrarStatus(status);

  // Datos para CashierFilters
  const allOrders = Object.values(ordersByTable).flat();
  const totalOrders = allOrders.length;
  const cashPayments = allOrders.filter((o) => o.status === 'pagado' && getOrderPaymentCategory(o) === 'efectivo').length;
  const transferPayments = allOrders.filter((o) => o.status === 'pagado' && getOrderPaymentCategory(o) === 'transferencia').length;
  const mixedPayments = allOrders.filter((o) => o.status === 'pagado' && getOrderPaymentCategory(o) === 'mixto').length;
  const urgentOrders = allOrders.filter((o) => o.status === 'por_verificar');
  const deliveredOrders = allOrders.filter((o) => isPorCobrarStatus(o.status));
  const paidOrders = allOrders.filter((o) => o.status === 'pagado');
  const tableNumbers = useMemo(() => Object.keys(ordersByTable).map(Number).sort((a, b) => a - b), [ordersByTable]);

  // Buckets de mesas por estado (para el mapa)
  const porVerificarTables = Array.from(new Set(urgentOrders.map((o) => o.table_number)));
  const porCobrarTables = Array.from(new Set(deliveredOrders.map((o) => o.table_number)));
  const pagadasTables = Array.from(new Set(paidOrders.map((o) => o.table_number)));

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

  const urgentGroupedOrders = useMemo(() => {
    const orderById = new Map<string, Order>();
    allOrders.forEach((order) => orderById.set(order.id, order));

    const childrenByParent = new Map<string, Order[]>();
    allOrders.forEach((order) => {
      if (!order.parent_order_id || !orderById.has(order.parent_order_id)) return;
      const list = childrenByParent.get(order.parent_order_id) || [];
      list.push(order);
      childrenByParent.set(order.parent_order_id, list);
    });

    const roots = allOrders
      .filter((order) => !order.parent_order_id || !orderById.has(order.parent_order_id))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return roots
      .map((root) => {
        const members: Order[] = [root];

        const appendChildren = (parentId: string) => {
          const children = childrenByParent.get(parentId) || [];
          children.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
          children.forEach((child) => {
            members.push(child);
            appendChildren(child.id);
          });
        };

        appendChildren(root.id);

        return {
          root,
          members,
          isLinkedGroup: members.length > 1,
          payableTotal: members
            .filter((member) => isPayableStatus(member.status))
            .reduce((sum, current) => sum + current.total, 0),
          pendingMembers: members.filter((member) => member.status === 'por_verificar'),
        };
      })
      .filter((group) => group.pendingMembers.length > 0);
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

  const handleQuickFilterByStatus = (status: FilterStatus) => {
    onFilterStatusChange(status);
    setViewMode('columns');
  };

  const handleDesktopTableSelect = (tableNumber: number) => {
    onSelectTable(tableNumber);
    setFocusedOrderId(null);
    setIsTableModalOpen(true);
  };

  useEffect(() => {
    if (!shortcutTarget || shortcutNonce === 0) return;
    setViewMode('columns');
    onSelectTable(shortcutTarget.tableNumber);
    setFocusedOrderId(shortcutTarget.orderId);
    setIsTableModalOpen(true);
  }, [shortcutNonce, shortcutTarget, onSelectTable]);

  const viewModeTabs: { key: DesktopViewMode; label: string }[] = [
    { key: 'columns', label: '📋 Columnas' },
    { key: 'tables', label: '🪑 Por Mesa' },
    { key: 'urgent', label: `⚠️ Urgentes (${urgentGroupedOrders.length})` },
  ];

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-100 text-slate-800">
      {/* Sidebar izquierdo */}
      <CashierDesktopSidebar
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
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
          porVerificarCount={urgentOrders.length}
          porCobrarCount={deliveredOrders.length}
          pagadasCount={paidOrders.length}
          filterStatus={filterStatus}
          showStats={showStats}
          activeFiltersCount={activeFiltersCount}
          hasWsNotification={hasWsNotification}
          onQuickFilter={handleQuickFilterByStatus}
          onToggleStats={onToggleStats}
          onOpenPrintMonitor={() => setIsPrintMonitorOpen(true)}
          onOpenBrebPanel={() => onOpenBrebPanel && onOpenBrebPanel()}
          onClearFilters={onClearFilters}
        />

        {/* Área de trabajo a todo el ancho */}
        <main className="flex-1 min-h-0 relative">
          <div className="h-full grid gap-4 p-4 grid-cols-1 lg:grid-cols-[minmax(280px,22rem)_minmax(0,1fr)] xl:grid-cols-[minmax(300px,23rem)_minmax(0,1fr)_minmax(280px,21rem)]">
            {/* Columna izquierda: mapa de mesas */}
            <section className="flex flex-col gap-3 min-h-0 overflow-y-auto">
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
              <div className="flex items-center gap-2 flex-wrap bg-white rounded-2xl border border-slate-200 p-3">
                <p className="w-full text-[10px] font-black text-slate-400 uppercase tracking-wider">Estado de mesas</p>
                <span className="flex items-center gap-1.5 text-xs font-bold text-orange-700 bg-orange-50 px-2.5 py-1 rounded-full">
                  <span className="w-2.5 h-2.5 rounded-full bg-orange-500" /> {porVerificarTables.length} por verificar
                </span>
                <span className="flex items-center gap-1.5 text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-full">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> {porCobrarTables.length} por cobrar
                </span>
                <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> {pagadasTables.length} pagadas
                </span>
                <button
                  onClick={() => setIsLayoutEditorOpen(true)}
                  className="ml-auto text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-full transition-colors"
                >
                  🗺️ Editar plano
                </button>
              </div>
            </section>

            {/* Columna central: comandas */}
            <section className="flex flex-col gap-3 min-h-0">
              {showStats && (
                <div className="shrink-0 max-h-[45vh] overflow-y-auto rounded-2xl">
                  <StatisticsCard stats={statsForCard} />
                </div>
              )}

              <div className="shrink-0">
                <CashierFilters
                  filterStatus={filterStatus}
                  paymentMethodFilter={paymentMethodFilter}
                  searchQuery={searchQuery}
                  sortBy={sortBy}
                  onFilterStatusChange={onFilterStatusChange}
                  onPaymentMethodFilterChange={onPaymentMethodFilterChange}
                  onSearchQueryChange={onSearchQueryChange}
                  onSortByChange={onSortByChange}
                  onClearFilters={onClearFilters}
                  totalOrders={totalOrders}
                  pendingVerificationCount={pendingVerificationCount}
                  cashPayments={cashPayments}
                  transferPayments={transferPayments}
                  mixedPayments={mixedPayments}
                />
              </div>

              {/* Tabs de vista */}
              <div className="shrink-0 flex items-center gap-2 bg-white rounded-2xl border border-slate-200 p-1.5">
                {viewModeTabs.map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => setViewMode(tab.key)}
                    className={`px-4 py-2 rounded-xl text-sm font-bold transition-all ${
                      viewMode === tab.key
                        ? 'bg-indigo-600 text-white shadow-md'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
                {isLoading && (
                  <span className="ml-auto pr-2 text-xs font-semibold text-slate-400 animate-pulse">Actualizando…</span>
                )}
              </div>

              {viewMode === 'columns' && (
                <StatusColumnsBoard
                  ordersByTable={ordersByTable}
                  onConfirmPayment={onConfirmPayment}
                  onRejectPayment={onRejectPayment}
                  onViewDetail={(orderId) => setSelectedOrderIdForDetail(orderId)}
                  onOpenCheckout={onOpenCheckout}
                  onSelectTable={handleDesktopTableSelect}
                />
              )}

              {viewMode === 'tables' && (
                <div className="flex-1 min-h-0 flex gap-3">
                  <div className="w-72 shrink-0 overflow-y-auto">
                    <CinemaTablesSelector
                      ordersByTable={ordersByTable}
                      selectedTable={selectedTable}
                      onSelectTable={handleDesktopTableSelect}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <OrdersPanel
                      orders={sortedSelectedOrders}
                      selectedTable={selectedTable}
                      isLoading={isLoading}
                      hasFailed={hasFailed}
                      onStatusChange={onStatusChange}
                      onConfirmPayment={onConfirmPayment}
                      onRejectPayment={onRejectPayment}
                      onViewProof={(order) => setSelectedProofOrder(order)}
                      onViewDetail={(orderId) => setSelectedOrderIdForDetail(orderId)}
                      onPrintCommand={onPrintCommand}
                      onPrintFullCommand={onPrintFullCommand}
                      onPreviewTickets={onPreviewTickets}
                      onRetryLoadOrders={onRetryLoadOrders}
                      onRetryPrint={onRetryPrint}
                      openPrintMonitorSignal={0}
                    />
                  </div>
                </div>
              )}

              {viewMode === 'urgent' && (
                <div className="flex-1 min-h-0 overflow-y-auto pr-2 pb-4 space-y-4">
                  {urgentGroupedOrders.length === 0 ? (
                    <div className="bg-white rounded-2xl shadow-md p-10 text-center border border-emerald-200">
                      <p className="text-5xl mb-3">✅</p>
                      <p className="text-gray-600 font-semibold">No hay pagos por verificar</p>
                    </div>
                  ) : (
                    urgentGroupedOrders.map((group) => (
                      <div
                        key={group.root.id}
                        className={`rounded-2xl shadow-lg p-4 border-2 ${group.isLinkedGroup ? 'bg-orange-50 border-orange-300' : 'bg-white border-orange-300'}`}
                      >
                        <div className="flex items-center justify-between mb-3">
                          <div>
                            <h3 className="text-xl font-bold">Mesa {group.root.table_number}</h3>
                            {group.isLinkedGroup ? (
                              <p className="text-sm text-orange-700 font-semibold">
                                Grupo enlazado: {group.members.length} comandas
                              </p>
                            ) : (
                              <p className="text-sm text-gray-600">Comanda individual</p>
                            )}
                          </div>
                          <div className="text-right">
                            <p className="text-2xl font-bold text-green-600">${group.payableTotal.toFixed(2)}</p>
                            <p className="text-xs text-orange-700 font-semibold">
                              {group.pendingMembers.length} por verificar
                            </p>
                          </div>
                        </div>

                        <div className="relative pl-3">
                          <div className="absolute left-0 top-2 bottom-2 w-1 rounded-full bg-gradient-to-b from-orange-300 to-violet-300" />
                          {group.members.map((order, index) => {
                            const isPending = order.status === 'por_verificar';
                            return (
                              <div
                                key={order.id}
                                className="relative"
                                style={{ marginLeft: `${index * 12}px` }}
                              >
                                {index > 0 && (
                                  <span className="absolute -left-3 top-7 h-[2px] w-3 rounded-full bg-indigo-200" />
                                )}
                                <div className={`rounded-xl border p-3 shadow-sm ${order.parent_order_id ? 'bg-violet-50 border-violet-200' : 'bg-indigo-50 border-indigo-200'}`}>
                                  <div className="flex items-start justify-between mb-2">
                                    <div>
                                      <p className="text-sm font-bold">
                                        {group.isLinkedGroup ? (index === 0 ? 'Padre' : `Hija ${index}`) : 'Comanda'} #{order.id.slice(0, 8)}
                                      </p>
                                      <p className="text-xs text-gray-600">Mesero: {order.waiter_name || 'N/A'}</p>
                                    </div>
                                    <div className="text-right">
                                      <p className="text-lg font-bold text-green-700">${order.total.toFixed(2)}</p>
                                      <p className={`text-xs font-semibold ${isPending ? 'text-orange-700' : 'text-gray-500'}`}>
                                        {order.status}
                                      </p>
                                    </div>
                                  </div>

                                  {isPending ? (
                                    <div className="grid grid-cols-2 gap-2">
                                      <button
                                        onClick={() => onConfirmPayment(order.id)}
                                        className="px-3 py-2 bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-lg hover:from-green-700 hover:to-emerald-700 font-semibold shadow-sm"
                                      >
                                        ✓ Confirmar
                                      </button>
                                      <button
                                        onClick={() => onRejectPayment(order.id)}
                                        className="px-3 py-2 bg-gradient-to-r from-red-600 to-pink-600 text-white rounded-lg hover:from-red-700 hover:to-pink-700 font-semibold shadow-sm"
                                      >
                                        ✕ Rechazar
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="rounded-lg bg-gray-100 text-gray-600 text-xs font-semibold px-3 py-2">
                                      Esta comanda no está en verificación
                                    </div>
                                  )}

                                  <button
                                    onClick={() => setSelectedOrderIdForDetail(order.id)}
                                    className="mt-2 w-full px-3 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-lg hover:from-blue-700 hover:to-indigo-700 font-semibold shadow-sm"
                                  >
                                    📋 Ver Detalle
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>

            {/* Columna derecha: monitor de impresión (drawer en pantallas < xl) */}
            <aside
              className={`${isPrintPanelOpen ? 'flex' : 'hidden'} xl:flex flex-col gap-3 min-h-0 overflow-y-auto bg-white xl:bg-transparent border-l border-slate-200 xl:border-0 shadow-2xl xl:shadow-none fixed xl:static right-0 top-16 bottom-0 xl:top-auto xl:bottom-auto w-80 xl:w-auto max-w-[90vw] z-30 xl:z-auto p-4 xl:p-0`}
            >
              <div className="flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <span className="text-xl">🖨️</span>
                  <div>
                    <h3 className="font-black text-slate-800 text-sm leading-tight">Impresión</h3>
                    <p className="text-xs text-slate-500">Cola de fallos y monitor</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setIsPrintMonitorOpen(true)}
                    className="text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 rounded-lg transition-colors"
                  >
                    Monitor
                  </button>
                  <button
                    onClick={() => setIsPrintPanelOpen(false)}
                    className="xl:hidden w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                    aria-label="Cerrar panel de impresión"
                  >
                    ✕
                  </button>
                </div>
              </div>
              <FailedPrintQueue />
            </aside>
          </div>
        </main>
      </div>

      {/* Botón flotante del panel de impresión en pantallas < xl */}
      {!isPrintPanelOpen && (
        <button
          onClick={() => setIsPrintPanelOpen(true)}
          className="xl:hidden fixed bottom-5 right-5 z-40 flex items-center gap-2 px-4 py-3 rounded-2xl bg-slate-900 text-white font-bold shadow-2xl hover:bg-slate-800 transition-colors"
          title="Ver impresión"
        >
          🖨️ Impresión
        </button>
      )}

      {/* Modal de Comprobante */}
      {selectedProofOrder && (
        <QuickProofView
          order={selectedProofOrder}
          onClose={() => setSelectedProofOrder(null)}
          onConfirm={(targetOrderId) => {
            onConfirmPayment(targetOrderId);
            setSelectedProofOrder(null);
          }}
          onReject={(targetOrderId) => {
            onRejectPayment(targetOrderId);
            setSelectedProofOrder(null);
          }}
        />
      )}

      {/* Modal de Detalle de Orden */}
      {selectedOrderIdForDetail && (
        <OrderDetailModal
          orderId={selectedOrderIdForDetail}
          onClose={() => setSelectedOrderIdForDetail(null)}
          editable={true}
        />
      )}

      {/* Modal de órdenes por mesa con agrupación completa (paridad mobile) */}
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
          setViewMode('columns');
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
