// =================================================================
// ARCHIVO: /src/features/cashier/CashierDashboard.tsx
// =================================================================
import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useLocation, useNavigate } from 'react-router-dom';
import { fetchActiveOrders, changeOrderStatus, fetchOrderDetails } from '../shared/orders/api/ordersSlice';
import type { AppDispatch, RootState } from '../../app/store';
import { useCashierWebSocket } from '../../hooks/useCashierWebSocket';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import { useCashierLogic } from './hooks/useCashierLogic';
import { CashierDashboardDesktop } from './components/cashierDashboardDesktop/CashierDashboardDesktop';
import { CashierDashboardMobile } from './components/cashierDashboardMobile/CashierDashboardMobile';
import { PrintSettingsModal } from './components/cashierDashboardShared/PrintSettingsModal';
import { KitchenTicketsPreviewModal } from './components/cashierDashboardShared/KitchenTicketsPreviewModal';
import { BlockchainStatusModal } from './components/cashierDashboardShared/BlockchainStatusModal';
import type { CashierNotification } from './types/cashierDashboardTypes';
import { printKitchenTicketsFrontend, getPrintSettings } from '../../utils/printUtils';
import { kitchenTicketsAPI } from '../shared/orders/api/kitchenTicketsAPI';
import CheckoutModal from '../waiter/components/CheckoutModal';
import BrebTransfersPanel from './components/BrebTransfersPanel';
import { getCurrentSessionDetails } from './components/cashierDashboardMobile/api/cashRegisterApi';
import { CashRegisterModal } from './components/cashierDashboardMobile/components/cashRegister/CashRegisterModal';

const CashierDashboard: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();
  const { activeOrders, status } = useSelector((state: RootState) => state.orders);
  const isDesktop = useIsDesktop();

  const [notification, setNotification] = useState<CashierNotification | null>(null);
  const [isPrintSettingsOpen, setIsPrintSettingsOpen] = useState(false);
  const [isBlockchainModalOpen, setIsBlockchainModalOpen] = useState(false);
  const [isTicketsPreviewOpen, setIsTicketsPreviewOpen] = useState(false);
  const [selectedOrderIdForPreview, setSelectedOrderIdForPreview] = useState<string | null>(null);
  const [isBrebPanelOpen, setIsBrebPanelOpen] = useState(false);
  const [lastBrebMessage, setLastBrebMessage] = useState<any>(null);

  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null);
  const [checkoutGroupOrderInfos, setCheckoutGroupOrderInfos] = useState<{ id: string, total: number }[]>([]);
  const [checkoutOrderTotal, setCheckoutOrderTotal] = useState<number>(0);
  const [checkoutTableNumber, setCheckoutTableNumber] = useState<number>(0);
  const [shortcutTarget, setShortcutTarget] = useState<{ tableNumber: number; orderId: string } | null>(null);
  const [shortcutNonce, setShortcutNonce] = useState(0);

  const [hasWsNotification, setHasWsNotification] = useState(false);
  const [cashRegisterWarning, setCashRegisterWarning] = useState<'closed' | 'pending_close' | null>(null);
  const [cashRegisterWarningDismissed, setCashRegisterWarningDismissed] = useState(false);
  const [showCashRegisterModal, setShowCashRegisterModal] = useState(false);

  const cashierLogic = useCashierLogic(activeOrders);

  useCashierWebSocket(
    (options) => {
      setNotification(options);
    },
    (message) => {
      if (message.type === 'ATTENDANCE_UPDATED') {
        window.dispatchEvent(new Event('attendance_updated'));
      }
      if (message.type === 'BREB_TRANSFER_RECEIVED' || message.type === 'BREB_TRANSFER_USED') {
        setLastBrebMessage(message);
        if (message.type === 'BREB_TRANSFER_RECEIVED') {
          setHasWsNotification(true);
        }
      }
    }
  );

  useEffect(() => {
    dispatch(fetchActiveOrders());
  }, [dispatch]);

  useEffect(() => {
    let active = true;
    const checkCashRegister = async () => {
      try {
        const details = await getCurrentSessionDetails();
        if (!active) return;
        if (!details.session) {
          setCashRegisterWarning('closed');
          setCashRegisterWarningDismissed(false);
        } else if (details.session.status === 'pending_close') {
          setCashRegisterWarning('pending_close');
          setCashRegisterWarningDismissed(false);
        } else setCashRegisterWarning(null);
      } catch {
        // The cash register endpoint may be unavailable temporarily; do not block the UI.
      }
    };
    void checkCashRegister();
    const interval = window.setInterval(checkCashRegister, 60000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const stateWithShortcut = location.state as { cashierShortcut?: { tableNumber: number; orderId: string } } | null;
    const incomingShortcut = stateWithShortcut?.cashierShortcut;

    if (!incomingShortcut || status === 'loading') return;

    cashierLogic.setSelectedTable(incomingShortcut.tableNumber);
    setShortcutTarget(incomingShortcut);
    setShortcutNonce((prev) => prev + 1);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate, status]);

  const handleStatusChange = (orderId: string, newStatus: string) => {
    dispatch(changeOrderStatus({ orderId, status: newStatus }));
  };

  const handleConfirmPayment = async (orderId: string) => {
    if (!confirm('¿Confirmar que el pago es válido?')) return;

    try {
      await dispatch(changeOrderStatus({ orderId, status: 'pagado' })).unwrap();
      const orderDetails = await dispatch(fetchOrderDetails(orderId)).unwrap();
      setNotification({
        title: '✅ Pago Confirmado',
        message: `Mesa ${orderDetails.table_number} - Pago confirmado correctamente.`,
        type: 'success',
      });
    } catch {
      setNotification({
        title: '❌ Error',
        message: 'No se pudo confirmar el pago. Intenta nuevamente.',
        type: 'error',
      });
    }
  };

  const handleRejectPayment = (orderId: string) => {
    if (!confirm('¿Rechazar este comprobante? La orden volverá a "entregado".')) return;
    dispatch(changeOrderStatus({ orderId, status: 'entregado' }));
  };

  const handlePreviewTickets = (orderId: string) => {
    setSelectedOrderIdForPreview(orderId);
    setIsTicketsPreviewOpen(true);
  };

  const handleCloseTicketsPreview = () => {
    setIsTicketsPreviewOpen(false);
    setSelectedOrderIdForPreview(null);
  };

  const handlePrintCommand = async (orderId: string) => {
    try {
      const orderDetails = await dispatch(fetchOrderDetails(orderId)).unwrap();
      const printSettings = getPrintSettings();

      if (printSettings.ticketPrintMethod === 'backend') {
        try {
          const printResult = await kitchenTicketsAPI.print(orderId, true);

          if (printResult.success) {
            const ticketsCount = printResult.tickets_sent;
            const failedCount = printResult.failed_prints?.length || 0;

            if (failedCount > 0) {
              const failedStations = printResult.failed_prints.map((f) => f.station_name).join(', ');
              setNotification({
                title: '⚠️ Re-impresión Parcial',
                message: `Mesa ${orderDetails.table_number} - ${ticketsCount} enviados, ${failedCount} fallaron (${failedStations}).`,
                type: 'warning',
              });
            } else {
              setNotification({
                title: '✅ Tickets Re-impresos',
                message: `Mesa ${orderDetails.table_number} - ${ticketsCount} ticket(s) enviados correctamente.`,
                type: 'success',
              });
            }
          } else {
            throw new Error(printResult.message || 'Error al reimprimir tickets');
          }
        } catch {
          const printed = await printKitchenTicketsFrontend(orderDetails);
          setNotification({
            title: printed ? '⚠️ Tickets Re-impresos (Frontend)' : '❌ Error',
            message: printed
              ? `Mesa ${orderDetails.table_number} - Tickets impresos desde el navegador (fallback).`
              : 'No se pudo re-imprimir los tickets. Intenta nuevamente.',
            type: printed ? 'warning' : 'error',
          });
        }
      } else {
        const printed = await printKitchenTicketsFrontend(orderDetails);
        setNotification({
          title: printed ? '✅ Tickets Re-impresos' : '❌ Error',
          message: printed
            ? `Mesa ${orderDetails.table_number} - Tickets impresos desde el navegador.`
            : 'No se pudo re-imprimir los tickets. Intenta nuevamente.',
          type: printed ? 'success' : 'error',
        });
      }
    } catch {
      setNotification({
        title: '❌ Error',
        message: 'No se pudo obtener los detalles de la orden.',
        type: 'error',
      });
    }
  };

  const handlePrintFullCommand = async (orderId: string) => {
    try {
      const orderDetails = await dispatch(fetchOrderDetails(orderId)).unwrap();
      const printResult = await kitchenTicketsAPI.printCashierGlobal(orderId);

      if (printResult.success) {
        setNotification({
          title: '✅ Ticket Caja Impreso',
          message: `Mesa ${orderDetails.table_number} - Ticket global enviado a impresión.`,
          type: 'success',
        });
      } else {
        setNotification({
          title: '⚠️ Impresión con advertencias',
          message: printResult.message || 'No se pudo imprimir ticket de caja.',
          type: 'warning',
        });
      }
    } catch {
      setNotification({
        title: '❌ Error',
        message: 'No se pudo imprimir el ticket global de caja.',
        type: 'error',
      });
    }
  };

  const handleRetryPrint = async (orderId: string) => {
    try {
      const orderDetails = await dispatch(fetchOrderDetails(orderId)).unwrap();
      const retryResponse = await kitchenTicketsAPI.retryPrint(orderId);

      setNotification({
        title: '🧾 Reintento en cola',
        message: `Mesa ${orderDetails.table_number} - ${retryResponse.message}`,
        type: 'info',
      });

      dispatch(fetchActiveOrders());
    } catch (error: any) {
      const backendMessage = error?.response?.data?.error || error?.response?.data?.message;
      setNotification({
        title: '❌ Error',
        message: backendMessage || 'No se pudo encolar el reintento de impresión.',
        type: 'error',
      });
    }
  };

  const handleOpenCheckout = (orderId: string, total: number, tableNumber: number) => {
    setCheckoutOrderId(orderId);
    setCheckoutGroupOrderInfos([{ id: orderId, total }]);
    setCheckoutOrderTotal(total);
    setCheckoutTableNumber(tableNumber);
  };

  const handleOpenCheckoutGroup = (ordersInfo: { id: string, total: number }[], total: number, tableNumber: number) => {
    if (ordersInfo.length === 0) return;
    setCheckoutOrderId(ordersInfo[0].id);
    setCheckoutGroupOrderInfos(ordersInfo);
    setCheckoutOrderTotal(total);
    setCheckoutTableNumber(tableNumber);
  };

  const closeCheckout = () => {
    setCheckoutOrderId(null);
    setCheckoutGroupOrderInfos([]);
    setCheckoutOrderTotal(0);
    setCheckoutTableNumber(0);
  };

  const handleCheckoutSuccess = () => {
    closeCheckout();
    dispatch(fetchActiveOrders());
    setNotification({
      title: '✅ Cobro Registrado',
      message: 'Se registró el pago correctamente.',
      type: 'success',
    });
  };

  const commonProps = {
    showStats: cashierLogic.showStats,
    filterStatus: cashierLogic.filterStatus,
    paymentMethodFilter: cashierLogic.paymentMethodFilter,
    searchQuery: cashierLogic.searchQuery,
    waiterQuery: cashierLogic.waiterQuery,
    orderIdQuery: cashierLogic.orderIdQuery,
    sortBy: cashierLogic.sortBy,

    statistics: cashierLogic.statistics,
    ordersByTable: cashierLogic.ordersByTable,
    pendingVerificationCount: cashierLogic.pendingVerificationCount,
    pendingBlockchainCount: cashierLogic.pendingBlockchainCount,
    isLoading: status === 'loading',
    hasFailed: status === 'failed',

    notification,

    onToggleStats: () => cashierLogic.setShowStats(!cashierLogic.showStats),
    onFilterStatusChange: cashierLogic.setFilterStatus,
    onPaymentMethodFilterChange: cashierLogic.setPaymentMethodFilter,
    onSearchQueryChange: cashierLogic.setSearchQuery,
    onWaiterQueryChange: cashierLogic.setWaiterQuery,
    onOrderIdQueryChange: cashierLogic.setOrderIdQuery,
    onSortByChange: cashierLogic.setSortBy,
    onClearFilters: cashierLogic.clearFilters,
    onExportReport: cashierLogic.exportReport,
    onOpenPrintSettings: () => setIsPrintSettingsOpen(true),
    onOpenBlockchainModal: () => setIsBlockchainModalOpen(true),
    onOpenBrebPanel: () => {
      setIsBrebPanelOpen(true);
      setHasWsNotification(false);
    },
    onCloseNotification: () => setNotification(null),
    onRetryLoadOrders: () => dispatch(fetchActiveOrders()),

    onStatusChange: handleStatusChange,
    onConfirmPayment: handleConfirmPayment,
    onRejectPayment: handleRejectPayment,
    onPrintCommand: handlePrintCommand,
    onPrintFullCommand: handlePrintFullCommand,
    onPreviewTickets: handlePreviewTickets,
    onOpenCheckout: handleOpenCheckout,
    onOpenCheckoutGroup: handleOpenCheckoutGroup,
    onRetryPrint: handleRetryPrint,
  };

  return (
    <>
      {cashRegisterWarning && !cashRegisterWarningDismissed && (
        <div className="relative z-30 mx-3 mt-3 rounded-2xl border border-red-300 bg-red-600 px-4 py-3 text-white shadow-lg">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-2xl" aria-hidden="true">⚠️</span>
              <div>
                <p className="font-black">
                  {cashRegisterWarning === 'pending_close'
                    ? 'Cierre de caja pendiente'
                    : 'La caja está cerrada'}
                </p>
                <p className="text-xs text-red-100">
                  {cashRegisterWarning === 'pending_close'
                    ? 'Debes realizar el arqueo del día anterior antes de cobrar o registrar nuevas ventas.'
                    : 'Abre la caja antes de cobrar o registrar una comanda.'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setShowCashRegisterModal(true)}
                className="rounded-lg bg-white px-3 py-2 text-xs font-black text-red-700"
              >
                Revisar caja
              </button>
              <button
                type="button"
                onClick={() => setCashRegisterWarningDismissed(true)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-lg text-red-100 hover:bg-white/10"
                aria-label="Ocultar aviso de cierre"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      )}

      {isDesktop ? (
        <CashierDashboardDesktop
          {...commonProps}
          activeOrders={activeOrders}
          selectedTable={cashierLogic.selectedTable}
          sortedSelectedOrders={cashierLogic.sortedSelectedOrders}
          onSelectTable={cashierLogic.setSelectedTable}
          shortcutTarget={shortcutTarget}
          shortcutNonce={shortcutNonce}
          onViewProof={() => {}}
          hasWsNotification={hasWsNotification}
        />
      ) : (
        <CashierDashboardMobile
          {...commonProps}
          shortcutTarget={shortcutTarget}
          shortcutNonce={shortcutNonce}
          hasWsNotification={hasWsNotification}
        />
      )}

      <PrintSettingsModal
        isOpen={isPrintSettingsOpen}
        onClose={() => setIsPrintSettingsOpen(false)}
      />

      <KitchenTicketsPreviewModal
        isOpen={isTicketsPreviewOpen}
        orderId={selectedOrderIdForPreview}
        onClose={handleCloseTicketsPreview}
        onPrint={handlePrintCommand}
      />

      {checkoutOrderId && (
        <CheckoutModal
          orderId={checkoutOrderId}
          groupOrderInfos={checkoutGroupOrderInfos}
          orderTotal={checkoutOrderTotal}
          tableNumber={checkoutTableNumber}
          forcePaidAfterCheckout={true}
          onClose={closeCheckout}
          onSuccess={handleCheckoutSuccess}
        />
      )}

      <BlockchainStatusModal
        isOpen={isBlockchainModalOpen}
        onClose={() => setIsBlockchainModalOpen(false)}
        token={cashierLogic.token}
        onChanged={cashierLogic.refreshPendingBlockchainCount}
      />

      <BrebTransfersPanel
        isOpen={isBrebPanelOpen}
        onClose={() => setIsBrebPanelOpen(false)}
        wsMessage={lastBrebMessage}
      />

      <CashRegisterModal
        isOpen={showCashRegisterModal}
        onClose={() => {
          setShowCashRegisterModal(false);
          void getCurrentSessionDetails().then(details => {
            if (!details.session) setCashRegisterWarning('closed');
            else if (details.session.status === 'pending_close') setCashRegisterWarning('pending_close');
            else setCashRegisterWarning(null);
          }).catch(() => undefined);
        }}
      />
    </>
  );
};

export default CashierDashboard;
