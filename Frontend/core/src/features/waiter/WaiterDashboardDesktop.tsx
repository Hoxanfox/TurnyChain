// =================================================================
// ARCHIVO: /src/features/waiter/WaiterDashboardDesktop.tsx
// Vista de escritorio con layout de columnas
// =================================================================
import React, { useState, useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { addNewOrder, fetchMyOrders } from '../shared/orders/api/ordersSlice.ts';
import { fetchTables } from '../admin/components/tables/api/tablesSlice.ts';
import { formatMoney } from '../../utils/formatUtils.ts';
import { getColombiaBusinessDate } from '../../utils/colombiaTime.ts';
import type { AppDispatch, RootState } from '../../app/store';
import { logout } from '../auth/authSlice';
import { validatePaymentSession, validatePrinterOperational } from '../auth/sessionValidation';
import { uploadSplitPayments } from '../shared/orders/api/ordersAPI.ts';
import type { PaymentInput } from '../shared/orders/api/ordersAPI.ts';
import type { MenuItem, CartItem } from '../../types/menu';
import type { Order } from '../../types/orders';
import OrderDetailModal from '../shared/orders/components/OrderDetailModal.tsx';
import MyOrdersModal from './components/MyOrdersModal';
import CheckoutBeforeSendModal from './components/CheckoutBeforeSendModal';
import ConfirmSendWithoutChargeModal from './components/ConfirmSendWithoutChargeModal';
import PaymentValidationModal from './components/PaymentValidationModal';
import WaiterProfileMenu from './components/WaiterProfileMenu';
import CustomizeOrderItemModal from './components/CustomizeOrderItemModal';
import MenuDisplay from './components/MenuDisplay';
import CurrentOrder from './components/CurrentOrder';
import QRModal from './components/QRModal';
import PanicButtonModal from './components/PanicButtonModal';
import { FaQrcode } from 'react-icons/fa';

// Importar funciones y tipos comunes del feature
import {
  createCartItemFromCustomization,
  validateCartStock,
  removeItemFromCart,
  updateCartItemPrice,
  incrementItemQuantity,
  decrementItemQuantity,
  toggleItemTakeout,
  buildOrderPayload,
  canSendOrderWithConnectivity,
  findTableById,
  isClientOnline,
  type CustomizationData
} from './utils/waiterUtils.ts';
import DeliveryInfoModal from './components/DeliveryInfoModal';
// Importar toast para versión desktop
import toast, { Toaster } from 'react-hot-toast';
import { useWaiterGamification } from './hooks/useWaiterGamification';
import './styles/Gamification.css';
import { getTableOccupancyStatus } from './utils/tableOccupancy';
import { syncCartReservations, releaseCartReservations, getManagedStock } from '../inventory/api/managedStockAPI';
import { stockUpdated } from '../admin/components/menu/api/menuSlice';
import { MdAdd, MdArrowBack, MdBuild, MdHistory, MdStars, MdToday, MdWarning } from 'react-icons/md';
import StaffCallWidget from '../shared/staffCalls/components/StaffCallWidget';

interface WaiterDashboardDesktopProps {
  sendMessage?: (type: string, payload: any) => void;
  hasWsNotification: boolean;
  lastWsNotification: string | null;
  onClearWsNotification: () => void;
}

const WaiterDashboardDesktop: React.FC<WaiterDashboardDesktopProps> = ({
  sendMessage,
  hasWsNotification,
  lastWsNotification,
  onClearWsNotification,
}) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const { tables } = useSelector((state: RootState) => state.tables);
  const { createOrderStatus, myOrders, activeOrders } = useSelector((state: RootState) => state.orders);
  const { token, user } = useSelector((state: RootState) => state.auth);
  const menuItems = useSelector((state: RootState) => state.menu.items);
  const { status } = useSelector((state: RootState) => state.tables);

  const [cart, setCartState] = useState<CartItem[]>([]);
  const reservationSyncVersion = useRef(0);
  const setCart = (updater: CartItem[] | ((curr: CartItem[]) => CartItem[])) => {
    const nextCart = typeof updater === 'function' ? updater(cart) : updater;
    const stockError = validateCartStock(nextCart, menuItems, cart);
    if (stockError) {
      toast.error(stockError);
      return;
    }
    const previousTotals = new Map<string, number>();
    const nextTotals = new Map<string, number>();
    cart.forEach(item => previousTotals.set(item.id, (previousTotals.get(item.id) || 0) + item.quantity));
    nextCart.forEach(item => nextTotals.set(item.id, (nextTotals.get(item.id) || 0) + item.quantity));
    const affectedItemIds = new Set<string>();
    for (const liveItem of menuItems) {
      if (!liveItem.tracks_stock) continue;
      const previousQuantity = previousTotals.get(liveItem.id);
      const nextQuantity = nextTotals.get(liveItem.id);
      if (previousQuantity === nextQuantity) continue;
      affectedItemIds.add(liveItem.id);
      const currentAvailable = liveItem.available_quantity ?? liveItem.stock_quantity;
      const optimisticAvailable = Math.max(0, currentAvailable + (previousQuantity || 0) - (nextQuantity || 0));
      dispatch(stockUpdated([{
        id: liveItem.id,
        quantity: liveItem.stock_quantity,
        warehouse_quantity: liveItem.warehouse_quantity,
        display_quantity: liveItem.display_quantity,
        available_quantity: optimisticAvailable,
      }]));
    }
    setCartState(nextCart);
    if (token) {
      const syncVersion = ++reservationSyncVersion.current;
      const items = nextCart.filter(item => item.tracks_stock)
        .map(item => ({ menu_item_id: item.id, quantity: item.quantity }));
      void syncCartReservations(items, token).then(stock => {
        if (syncVersion !== reservationSyncVersion.current) return;
        dispatch(stockUpdated(stock.filter(item => affectedItemIds.has(item.id)).map(item => ({
          id: item.id,
          quantity: item.quantity,
          warehouse_quantity: item.warehouse_quantity,
          display_quantity: item.display_quantity,
          available_quantity: item.available_quantity,
        }))));
      }).catch(error => {
        if (syncVersion !== reservationSyncVersion.current) return;
        if (error.response?.status === 409) {
          const serverMessage = error.response?.data?.error;
          toast.error(serverMessage
            ? `${serverMessage}. Se deshizo el último cambio.`
            : 'Las existencias cambiaron mientras modificabas el carrito. Se deshizo el último cambio; revisa nuevamente.');
          // El servidor rechazó la reserva: deshacer la última mutación del
          // carrito para no mostrar cantidades que no se pueden reservar.
          setCartState(cart);
        }
        void getManagedStock(token).then(stock => {
          dispatch(stockUpdated(stock.filter(item => affectedItemIds.has(item.id)).map(item => ({
            id: item.id,
            quantity: item.quantity,
            warehouse_quantity: item.warehouse_quantity,
            display_quantity: item.display_quantity,
            available_quantity: item.available_quantity,
          }))));
        }).catch(() => undefined);
      });
    }
  };
  const [tableId, setTableId] = useState('');
  const [orderType, setOrderType] = useState<string>('mesa');
  const [deliveryData, setDeliveryData] = useState<{
    address: string;
    phone: string;
    notes?: string;
  } | null>(null);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [editingCartItem, setEditingCartItem] = useState<CartItem | null>(null);
  const [viewingOrderId, setViewingOrderId] = useState<string | null>(null);
  const [isMyOrdersModalOpen, setIsMyOrdersModalOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isParentPickerOpen, setIsParentPickerOpen] = useState(false);
  const [selectedParentOrder, setSelectedParentOrder] = useState<Order | null>(null);
  const [isCheckoutBeforeSend, setIsCheckoutBeforeSend] = useState(false);
  const [isValidationModalOpen, setIsValidationModalOpen] = useState(false);
  const [validationStep, setValidationStep] = useState<'session' | 'printer' | 'saving'>('session');
  const [isPaymentFlowRunning, setIsPaymentFlowRunning] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [lastPaymentAttempt, setLastPaymentAttempt] = useState<{ paymentMethod: 'efectivo' | 'transferencia' | 'mixto'; proofFile: File | null; splitPayments?: PaymentInput[]; tipAmount?: number } | null>(null);
  const [checkoutOrderTotal, setCheckoutOrderTotal] = useState<number>(0);
  const [checkoutTableNumber, setCheckoutTableNumber] = useState<number>(0);
  const [returnToOrdersModal, setReturnToOrdersModal] = useState<'today' | 'history' | null>(null);
  const [pendingSubmissionMode, setPendingSubmissionMode] = useState<'charge' | 'send' | null>(null);
  const [pendingTakeoutNotes, setPendingTakeoutNotes] = useState<string>('');
  const [isSendWithoutChargeModalOpen, setIsSendWithoutChargeModalOpen] = useState(false);
  const [pendingSendWithoutChargeNotes, setPendingSendWithoutChargeNotes] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(isClientOnline());

  const waiterHeaderTone = (() => {
    const orders = myOrders || [];
    const hasToCollect = orders.some((order) => order.status === 'entregado' || order.status === 'pendiente_aprobacion');
    const hasVerification = orders.some((order) => order.status === 'por_verificar');
    const allPaid = orders.length > 0 && orders.every((order) => order.status === 'pagado');

    if (hasToCollect) return 'from-red-600 via-red-700 to-rose-800';
    if (hasVerification) return 'from-amber-500 via-yellow-600 to-orange-600';
    if (allPaid) return 'from-green-600 via-emerald-700 to-teal-800';
    return 'from-indigo-600 to-indigo-700';
  })();

  // 🏆 Hook de Gamificación
  const { isMaestro, isCelebrating, stopCelebrating } = useWaiterGamification();

  const buildRequestId = () =>
    globalThis.crypto?.randomUUID?.() ||
    `req-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;

  const waitForMinStepDuration = async (stepStartMs: number, minDurationMs = 800) => {
    const elapsed = Date.now() - stepStartMs;
    if (elapsed < minDurationMs) {
      await new Promise((resolve) => setTimeout(resolve, minDurationMs - elapsed));
    }
  };

  const [showQRModal, setShowQRModal] = useState(false);
  const [showPanicModal, setShowPanicModal] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);

  // 🆕 MEJORA UX #1: Persistencia del carrito (versión desktop)
  useEffect(() => {
    const savedDraft = localStorage.getItem('waiter-cart-draft-desktop');
    if (savedDraft) {
      try {
        const parsed = JSON.parse(savedDraft);
        const hoursSinceLastUpdate = (Date.now() - parsed.timestamp) / (1000 * 60 * 60);

        // Solo recuperar si tiene menos de 4 horas (un turno) y pertenece al
        // día de trabajo actual (las reservas se borran al cambiar el día).
        if (parsed.cart.length > 0 && hoursSinceLastUpdate < 4 && parsed.businessDate === getColombiaBusinessDate()) {
          setCart(parsed.cart);
          setTableId(parsed.tableId || '');
          setOrderType(parsed.orderType || 'mesa');
          toast('📦 Tienes una orden sin terminar', {
            icon: '💡',
            duration: 4000,
          });
        } else {
          localStorage.removeItem('waiter-cart-draft-desktop');
        }
      } catch (error) {
        console.error('Error al recuperar carrito guardado:', error);
        localStorage.removeItem('waiter-cart-draft-desktop');
      }
    }
  }, []);

  useEffect(() => {
    if (cart.length > 0) {
      localStorage.setItem('waiter-cart-draft-desktop', JSON.stringify({
        cart,
        tableId,
        orderType,
        businessDate: getColombiaBusinessDate(),
        timestamp: Date.now()
      }));
    } else {
      localStorage.removeItem('waiter-cart-draft-desktop');
    }
  }, [cart, tableId, orderType]);

  // 🌅 Reinicio automático del día de trabajo: el backend borró las reservas
  // del día anterior, así que se vacía la comanda en todos los dispositivos.
  useEffect(() => {
    const handleDayReset = () => {
      reservationSyncVersion.current++;
      setCartState([]);
      setTableId('');
      setOrderType('mesa');
      setDeliveryData(null);
      localStorage.removeItem('waiter-cart-draft-desktop');
      if (token) {
        void releaseCartReservations(token);
      }
    };
    window.addEventListener('day_reset', handleDayReset);
    return () => {
      window.removeEventListener('day_reset', handleDayReset);
    };
  }, [token]);


  useEffect(() => {
    if (!token) return;
    const release = () => { void releaseCartReservations(token); };
    window.addEventListener('beforeunload', release);
    return () => {
      window.removeEventListener('beforeunload', release);
      void releaseCartReservations(token);
    };
  }, [token]);

  useEffect(() => {
    dispatch(fetchTables());
    dispatch(fetchMyOrders());
  }, [dispatch]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      toast.success('Conexion restablecida. Ya puedes enviar comandas.');
    };
    const handleOffline = () => {
      setIsOnline(false);
      toast.error('Sin conexion. No se enviaran comandas hasta reconectar.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleConfirmCustomization = (customizationData: CustomizationData) => {
    if (!customizingItem) return;

    const newCartItem = createCartItemFromCustomization(customizingItem, customizationData);
    setCart(currentCart => [...currentCart, newCartItem]);
  };

  const handleAddToCart = (item: MenuItem) => {
    if (item.tracks_stock) {
      const availableQuantity = item.available_quantity ?? item.stock_quantity;
      if (availableQuantity <= 0) {
        toast.error(`No hay unidades disponibles de ${item.name}. Revisa las existencias e inténtalo nuevamente.`);
        return;
      }
    }
    setCustomizingItem(item);
  };

  const handleEditCartItem = (item: CartItem) => {
    setEditingCartItem(item);
  };

  const handleConfirmEditCartItem = (customizationData: CustomizationData) => {
    if (!editingCartItem) return;

    // Actualizar el item existente en el carrito
    setCart(currentCart =>
      currentCart.map(cartItem =>
        cartItem.cartItemId === editingCartItem.cartItemId
          ? {
              ...editingCartItem,
              ...customizationData,
            }
          : cartItem
      )
    );

    setEditingCartItem(null);
  };

  const handleCartAction = (item: CartItem, action: 'delete') => {
    if (action === 'delete') {
      setCart(currentCart => removeItemFromCart(currentCart, item.cartItemId));
    }
  };

  const handleUpdateItemPrice = (cartItemId: string, newPrice: number) => {
    setCart(currentCart => updateCartItemPrice(currentCart, cartItemId, newPrice));
  };

  const handleIncrementQuantity = async (cartItemId: string) => {
    const target = cart.find(item => item.cartItemId === cartItemId);
    if (!target) {
      setCart(currentCart => incrementItemQuantity(currentCart, cartItemId));
      return;
    }
    const liveItem = menuItems.find(menuItem => menuItem.id === target.id);
    if (liveItem?.tracks_stock) {
      const availableQuantity = liveItem.available_quantity ?? liveItem.stock_quantity;
      if (availableQuantity <= 0) {
        toast.error(`Solo quedan ${availableQuantity} unidades disponibles de ${target.name}.`);
        return;
      }
      setCart(currentCart => incrementItemQuantity(currentCart, cartItemId));
      return;
    }
    setCart(currentCart => incrementItemQuantity(currentCart, cartItemId));
  };

  const handleDecrementQuantity = (cartItemId: string) => {
    setCart(currentCart => decrementItemQuantity(currentCart, cartItemId));
  };

  const handleToggleTakeout = (cartItemId: string) => {
    setCart(currentCart => toggleItemTakeout(currentCart, cartItemId));
  };

  const handleOrderTypeChange = (newOrderType: string) => {
    if (selectedParentOrder) {
      setSelectedParentOrder(null);
    }
    setOrderType(newOrderType);
    if (newOrderType !== 'domicilio') {
      setDeliveryData(null);
    }

    // Auto-seleccionar mesa virtual según el tipo
    if (newOrderType === 'llevar') {
      const virtualTable = tables.find(t => t.table_number === 9999);
      if (virtualTable) {
        setTableId(virtualTable.id);
      }
    } else if (newOrderType === 'domicilio') {
      const virtualTable = tables.find(t => t.table_number === 9998);
      if (virtualTable) {
        setTableId(virtualTable.id);
      }
    } else if (newOrderType === 'mesa') {
      // Limpiar selección de mesa cuando se vuelve a tipo mesa
      setTableId('');
    }
  };

  // Estado para notas de checkout en orden para llevar
  const [checkoutTakeoutNotes, setCheckoutTakeoutNotes] = useState<string>("");

  const submitOrderWithoutCharge = async (notes?: string) => {
    if (createOrderStatus === 'loading' || isPaymentFlowRunning) return;
    if (!isOnline) {
      toast.error('Sin conexion a internet. Revisa tu red antes de enviar.');
      return;
    }

    setIsPaymentFlowRunning(true);

    try {
      setValidationError(null);
      setValidationStep('session');
      setIsValidationModalOpen(true);

      let stepStartedAt = Date.now();
      const sessionCheck = await validatePaymentSession(token);
      await waitForMinStepDuration(stepStartedAt);
      if (!sessionCheck.ok) {
        setValidationError(sessionCheck.message);
        toast.error(sessionCheck.message);
        if (sessionCheck.shouldLogout) {
          setIsValidationModalOpen(false);
          dispatch(logout());
          navigate('/login', { replace: true });
        }
        return;
      }

      setValidationStep('printer');
      stepStartedAt = Date.now();
      const printerCheck = await validatePrinterOperational(token);
      await waitForMinStepDuration(stepStartedAt);
      if (!printerCheck.ok) {
        setValidationError(printerCheck.message);
        toast.error(printerCheck.message);
        if (printerCheck.shouldLogout) {
          setIsValidationModalOpen(false);
          dispatch(logout());
          navigate('/login', { replace: true });
        }
        return;
      }

      setValidationStep('saving');
      stepStartedAt = Date.now();

      const customerNameForPayload =
        orderType === 'llevar'
          ? (notes || '')
          : orderType === 'domicilio'
          ? (deliveryData?.notes || `Cliente mesa ${checkoutTableNumber}`)
          : undefined;

      const payload = buildOrderPayload(
        cart,
        tableId,
        tables,
        orderType,
        selectedParentOrder?.id,
        customerNameForPayload,
        deliveryData || undefined
      );
      if (!payload) return;

      if (orderType === 'llevar' && notes) {
        payload.delivery_notes = notes;
      }

      await dispatch(addNewOrder({ orderData: payload })).unwrap();

      await waitForMinStepDuration(stepStartedAt, 700);

      setIsValidationModalOpen(false);
      setValidationError(null);

      setCart([]);
      setTableId('');
      setOrderType('mesa');
      setDeliveryData(null);
      setSelectedParentOrder(null);
      localStorage.removeItem('waiter-cart-draft-desktop');
    } catch (error: any) {
      if (error === 'CASH_REGISTER_CLOSED') {
        setValidationError('La caja está cerrada.');
        toast.error('La caja está cerrada. Pide al cajero que la abra antes de enviar comandas.');
      } else if (error === 'CASH_REGISTER_PENDING_CLOSE') {
        setValidationError('Cierre de caja pendiente.');
        toast.error('La caja tiene un cierre pendiente. Pide al cajero que realice el arqueo.');
      } else {
        setValidationError('No se pudo enviar la comanda. Intenta nuevamente.');
        toast.error('No se pudo enviar la comanda. Intenta nuevamente.');
      }
    } finally {
      setIsPaymentFlowRunning(false);
    }
  };

  const handleSendOrder = (notes?: string, mode: 'charge' | 'send' = 'charge') => {
    if (!canSendOrderWithConnectivity(cart, tableId, isOnline)) {
      if (!isOnline) {
        toast.error('Sin conexion a internet. Revisa tu red antes de enviar.');
      }
      return;
    }

    // Si es domicilio y no hay datos de entrega, mostrar modal
    if (orderType === 'domicilio' && !deliveryData) {
      setPendingSubmissionMode(mode);
      setPendingTakeoutNotes(notes || '');
      setShowDeliveryModal(true);
      return;
    }

    if (mode === 'send') {
      setPendingSendWithoutChargeNotes(notes || '');
      setIsSendWithoutChargeModalOpen(true);
      return;
    }

    // Calcular el total del carrito
    const total = cart.reduce((sum, item) => sum + item.finalPrice, 0);
    const selectedTable = findTableById(tables, tableId);

    if (!selectedTable) return;

    // Guardar notas para llevar si aplica (ahora se pasa por argumento)
    setCheckoutOrderTotal(total);
    setCheckoutTableNumber(selectedTable.table_number);
    setIsCheckoutBeforeSend(true);
    if (orderType === 'llevar' && notes) {
      setCheckoutTakeoutNotes(notes);
    } else {
      setCheckoutTakeoutNotes("");
    }
  };

  const handleDeliveryInfoConfirm = (data: {
    address: string;
    phone: string;
    notes?: string;
  }) => {
    setDeliveryData(data);
    setShowDeliveryModal(false);
    handleSendOrder(pendingTakeoutNotes, pendingSubmissionMode || 'charge');
    setPendingSubmissionMode(null);
    setPendingTakeoutNotes('');
  };

  const handleConfirmSendWithoutCharge = async () => {
    setIsSendWithoutChargeModalOpen(false);
    await submitOrderWithoutCharge(pendingSendWithoutChargeNotes);
    setPendingSendWithoutChargeNotes('');
  };

  const runPaymentFlow = async (paymentMethod: 'efectivo' | 'transferencia' | 'mixto', proofFile: File | null, splitPayments?: PaymentInput[], tipAmount = 0): Promise<boolean> => {
    if (createOrderStatus === 'loading' || isPaymentFlowRunning) return false;
    if (!isOnline) {
      toast.error('Sin conexion a internet. No se puede validar ni enviar la comanda.');
      return false;
    }

    setIsPaymentFlowRunning(true);

    try {
      setValidationError(null);
      setValidationStep('session');
      setIsValidationModalOpen(true);

      let stepStartedAt = Date.now();
      const sessionCheck = await validatePaymentSession(token);
      await waitForMinStepDuration(stepStartedAt);
      if (!sessionCheck.ok) {
        setValidationError(sessionCheck.message);
        toast.error(sessionCheck.message);
        if (sessionCheck.shouldLogout) {
          setIsValidationModalOpen(false);
          dispatch(logout());
          navigate('/login', { replace: true });
        }
        return false;
      }

      setValidationStep('printer');
      stepStartedAt = Date.now();
      const printerCheck = await validatePrinterOperational(token);
      await waitForMinStepDuration(stepStartedAt);
      if (!printerCheck.ok) {
        setValidationError(printerCheck.message);
        toast.error(printerCheck.message);
        if (printerCheck.shouldLogout) {
          setIsValidationModalOpen(false);
          dispatch(logout());
          navigate('/login', { replace: true });
        }
        return false;
      }

      setValidationStep('saving');
      stepStartedAt = Date.now();

    // Ahora sí enviar la orden con los datos de pago
    const customerNameForPayload =
      orderType === 'llevar'
        ? checkoutTakeoutNotes
        : orderType === 'domicilio'
        ? (deliveryData?.notes || `Cliente mesa ${checkoutTableNumber}`)
        : undefined;

      let payload = buildOrderPayload(
      cart,
      tableId,
      tables,
      orderType,
      selectedParentOrder?.id,
      customerNameForPayload,
      deliveryData || undefined
    );
      if (!payload) {
        setValidationError('No se pudo construir la comanda. Revisa mesa y productos.');
        return false;
      }

      // Agregar delivery_notes si es para llevar y hay notas
      if (orderType === 'llevar' && checkoutTakeoutNotes) {
        payload.delivery_notes = checkoutTakeoutNotes;
      }

      console.log("Enviando payload de la orden al backend con datos de pago:", {
        orderData: payload,
        paymentMethod,
        hasProofFile: !!proofFile
      });

      const total = cart.reduce((sum, item) => sum + item.finalPrice, 0);
      const selectedTable = findTableById(tables, tableId);

      const requestId = buildRequestId();
      const hasTip = tipAmount > 0;
      const createdOrder = await dispatch(addNewOrder({
        orderData: payload,
        paymentMethod: paymentMethod === 'mixto' || hasTip ? undefined : paymentMethod,
        paymentProofFile: paymentMethod === 'mixto' || hasTip ? undefined : proofFile,
        requestId,
      })).unwrap();

      if (paymentMethod === 'mixto' && splitPayments && splitPayments.length > 0) {
        toast.loading('💳 Procesando pagos mixtos...', { id: `split-payments-${createdOrder.id}` });
        try {
          await uploadSplitPayments(createdOrder.id, splitPayments, token || '');
          toast.success('✅ Pagos mixtos procesados', { id: `split-payments-${createdOrder.id}` });
        } catch (err: any) {
          toast.error(err.response?.data?.error || 'Error al procesar pagos mixtos. Revisa en detalle de la orden.', { id: `split-payments-${createdOrder.id}` });
          // We don't return false here because the order was already created
        }
      } else if (hasTip) {
        const directPaymentMethod = paymentMethod === 'transferencia' ? 'transferencia' : 'efectivo';
        await uploadSplitPayments(createdOrder.id, [{
          method: directPaymentMethod,
          amount: total + tipAmount,
          file: proofFile
        }], token || '');
      }

      await waitForMinStepDuration(stepStartedAt, 700);

      toast.success(
        `💾 Comanda guardada en backend\nMesa ${selectedTable?.table_number || 'N/A'} • ${formatMoney(total)}\nID ${createdOrder.id.substring(0, 8).toUpperCase()}`,
        {
          duration: 3200,
        }
      );

      toast.loading('🖨️ Enviando a impresora. Te avisaremos cuando termine.', {
        id: `print-status-${createdOrder.id}`,
        duration: 5000,
      });

      setIsValidationModalOpen(false);
      setValidationError(null);
      setIsCheckoutBeforeSend(false);

      setCart([]);
      setTableId('');
      setOrderType('mesa');
      setDeliveryData(null);
      setSelectedParentOrder(null);
      localStorage.removeItem('waiter-cart-draft-desktop');
      return true;
    } catch (error: any) {
      if (error === 'CASH_REGISTER_CLOSED') {
        setValidationError('La caja está cerrada.');
        toast.error('La caja está cerrada. Pide al cajero que la abra antes de cobrar.');
      } else if (error === 'CASH_REGISTER_PENDING_CLOSE') {
        setValidationError('Cierre de caja pendiente.');
        toast.error('La caja tiene un cierre pendiente. Pide al cajero que realice el arqueo.');
      } else {
        setValidationError('No se pudo cobrar y enviar la comanda. Intenta nuevamente.');
        toast.error('No se pudo cobrar y enviar la comanda. Intenta nuevamente.');
      }
      return false;
    } finally {
      setIsPaymentFlowRunning(false);
    }
  };

  const handleConfirmPaymentBeforeSend = async (paymentMethod: 'efectivo' | 'transferencia' | 'mixto', proofFile: File | null, splitPayments?: PaymentInput[], tipAmount?: number): Promise<boolean> => {
    setLastPaymentAttempt({ paymentMethod, proofFile, splitPayments, tipAmount });
    return runPaymentFlow(paymentMethod, proofFile, splitPayments, tipAmount);
  };

  const handleRetryPaymentFlow = async () => {
    if (!lastPaymentAttempt) {
      return;
    }
    await runPaymentFlow(lastPaymentAttempt.paymentMethod, lastPaymentAttempt.proofFile, lastPaymentAttempt.splitPayments, lastPaymentAttempt.tipAmount);
  };

  const handleBackToCheckout = () => {
    setIsValidationModalOpen(false);
    setValidationError(null);
  };

  const handleSelectOrder = (orderId: string, source?: 'today' | 'history') => {
    setIsMyOrdersModalOpen(false);
    setIsHistoryModalOpen(false);
    setReturnToOrdersModal(source || null);
    setViewingOrderId(orderId);
  };

  const handleSelectParentOrder = (order: Order) => {
    setIsParentPickerOpen(false);
    setSelectedParentOrder(order);

    const parentOrderType = order.order_type || 'mesa';
    setOrderType(parentOrderType);

    const matchedTable = tables.find((t) => t.table_number === order.table_number);
    if (matchedTable) {
      setTableId(matchedTable.id);
    }

    if (parentOrderType !== 'domicilio') {
      setDeliveryData(null);
    }

    toast.success(`Comanda adicional vinculada a la orden ${order.id.substring(0, 8).toUpperCase()}`);
  };

  const selectedTable = findTableById(tables, tableId);

  return (
    <>
      {/* Toaster para notificaciones */}
      <Toaster position="top-center" />

      <div className="flex flex-col h-screen bg-gray-100">
        
        {/* Overlay de Video de Celebración */}
        {isCelebrating && (
          <div className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="relative w-full max-w-4xl rounded-2xl overflow-hidden shadow-[0_0_50px_rgba(255,140,0,0.4)] animate-[float-up_0.5s_ease-out]">
              <video 
                autoPlay 
                playsInline 
                onEnded={stopCelebrating}
                className="w-full h-auto object-contain"
              >
                <source src="/mira_ayudame_a_realizar_una_an.mp4" type="video/mp4" />
              </video>
            </div>
          </div>
        )}

        {/* Header - Compacto */}
        <header className={`relative px-6 py-2.5 flex justify-between items-center shadow-md transition-all duration-500 bg-gradient-to-r ${waiterHeaderTone}`}>
          <div className="gamification-bg-container rounded-b-lg">
          </div>
          <div className="flex items-center gap-4 z-10">
            <h1 
              onClick={() => {
                if (hasWsNotification) {
                  onClearWsNotification();
                }
              }}
              className={`font-bold cursor-pointer inline-block ${hasWsNotification ? 'drop-shadow-md text-yellow-300' : ''} ${isMaestro ? 'maestro-text text-2xl tracking-wide' : 'text-xl text-white'}`}
              title={hasWsNotification ? (lastWsNotification || 'Nuevas notificaciones - Clic para limpiar') : ''}
            >
              {isMaestro ? (
                <span className="inline-flex items-center gap-1">
                  <MdStars aria-hidden="true" focusable="false" className="text-amber-300" />
                  Consagrado
                </span>
              ) : 'Panel Mesero'}
            </h1>
          </div>
          <div className="flex gap-3 items-center z-10">
            <button 
              onClick={() => setShowQRModal(true)}
              aria-label="Mostrar código QR"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/30 bg-white/15 text-white shadow-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              title="Mostrar Código QR"
            >
              <FaQrcode className="text-white text-lg" />
            </button>
            {(user?.role === 'mesero' || user?.role === 'cajero') && (
              <button 
                onClick={() => setShowPanicModal(true)}
                aria-label="Reportar producto agotado"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-red-200 bg-red-500/90 text-white shadow-sm transition-colors hover:bg-red-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                title="Reportar Agotado"
              >
                <MdWarning aria-hidden="true" focusable="false" className="text-xl" />
              </button>
            )}
            {user?.role === 'cajero' && (
              <button
                onClick={() => navigate('/dashboard')}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-amber-500 px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-amber-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <MdArrowBack aria-hidden="true" focusable="false" />
                Volver a Caja
              </button>
            )}
            <button
              onClick={() => setIsMyOrdersModalOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-4 text-sm font-medium text-indigo-700 shadow-sm transition-colors hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <MdToday aria-hidden="true" focusable="false" />
              Hoy
            </button>
            <button
              onClick={() => setIsHistoryModalOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-800 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <MdHistory aria-hidden="true" focusable="false" />
              Historial
            </button>
            <button
              onClick={() => setIsParentPickerOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <MdAdd aria-hidden="true" focusable="false" className="text-lg" />
              Comanda Adicional
            </button>
            {/* Menú Herramientas (igual que en móvil) */}
            <div className="relative">
              <button
                onClick={() => setShowToolsMenu(!showToolsMenu)}
                data-tools-menu-trigger="true"
                aria-label="Herramientas"
                aria-expanded={showToolsMenu}
                title="Herramientas"
                className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/30 text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                  showToolsMenu ? 'bg-white/30' : 'bg-white/15 hover:bg-white/25'
                }`}
              >
                <MdBuild aria-hidden="true" focusable="false" className="text-xl" />
              </button>

              {showToolsMenu && (
                <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-xl overflow-hidden z-50 border border-gray-100 animate-fade-in">
                  <div className="py-1">
                    <StaffCallWidget
                      role={user?.role === 'cajero' ? 'cajero' : 'mesero'}
                      variant="menu"
                    />
                  </div>
                </div>
              )}
            </div>
            <WaiterProfileMenu />
          </div>
        </header>

        {/* Contenido principal en 3 columnas */}
        <div className="flex-grow overflow-hidden flex gap-3 p-3">
          {/* Columna 1: Mesas (25%) */}
          <div className="w-1/4 bg-gradient-to-b from-white to-gray-50 rounded-lg shadow-lg p-3 flex flex-col border border-gray-200">
            <h2 className="text-lg font-bold mb-3 text-gray-800">Tipo de Orden</h2>

            {/* Selector de Tipo de Orden */}
            <div className="mb-3">
              <div className="grid grid-cols-1 gap-2">
                <button
                  onClick={() => handleOrderTypeChange('mesa')}
                  className={`p-2.5 rounded-lg transition-all shadow-md ${
                    orderType === 'mesa'
                      ? 'bg-indigo-600 text-white shadow-lg scale-105'
                      : 'bg-white text-indigo-700 border-2 border-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">🍽️</span>
                    <div className="text-left">
                      <p className="font-bold text-sm">MESA</p>
                      <p className="text-xs opacity-80">Consumo en local</p>
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => handleOrderTypeChange('llevar')}
                  className={`p-2.5 rounded-lg transition-all shadow-md ${
                    orderType === 'llevar'
                      ? 'bg-green-600 text-white shadow-lg scale-105'
                      : 'bg-white text-green-700 border-2 border-green-200 hover:bg-green-50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">🥡</span>
                    <div className="text-left">
                      <p className="font-bold text-sm">LLEVAR</p>
                      <p className="text-xs opacity-80">Para recoger</p>
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => handleOrderTypeChange('domicilio')}
                  className={`p-2.5 rounded-lg transition-all shadow-md ${
                    orderType === 'domicilio'
                      ? 'bg-purple-600 text-white shadow-lg scale-105'
                      : 'bg-white text-purple-700 border-2 border-purple-200 hover:bg-purple-50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">🏍️</span>
                    <div className="text-left">
                      <p className="font-bold text-sm">DOMICILIO</p>
                      <p className="text-xs opacity-80">Entrega a casa</p>
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {/* Selector de Mesa (solo para tipo "mesa") */}
            {orderType === 'mesa' && (
              <>
                <h3 className="text-sm font-semibold mb-2 text-gray-700">Seleccionar Mesa</h3>
                {status === 'loading' && <p className="text-gray-600 text-sm">Cargando mesas...</p>}
                <div className="flex-grow overflow-y-auto pr-1">
                  <div className="grid grid-cols-2 gap-2">
                    {tables.filter(t => t.table_number < 9998).map(table => (
                      (() => {
                        const occupancy = getTableOccupancyStatus(activeOrders, table.table_number);
                        return <button
                        key={table.id}
                        onClick={() => setTableId(table.id)}
                        title={occupancy === 'available' ? 'Mesa disponible' : occupancy === 'to_collect' ? 'Tiene cuenta por cobrar' : 'Pago en verificación'}
                        className={`p-3 rounded-lg shadow-md transition-all ${
                          tableId === table.id
                            ? 'bg-indigo-600 text-white shadow-lg scale-105'
                              : occupancy === 'to_collect'
                                ? 'bg-red-50 border-2 border-red-300 text-red-700 hover:bg-red-100'
                              : occupancy === 'verification'
                                ? 'bg-amber-50 border-2 border-amber-300 text-amber-700 hover:bg-amber-100'
                              : table.is_active
                              ? 'bg-white border-2 border-green-200 text-green-700 hover:bg-green-50'
                              : 'bg-gray-100 border-2 border-gray-300 text-gray-500'
                        }`}
                      >
                        <div className="text-center">
                          <p className="text-xl font-bold mb-0.5">{table.table_number}</p>
                          <p className="text-xs">{table.is_active ? occupancy === 'to_collect' ? '💳 Por cobrar' : occupancy === 'verification' ? '⏳ Verificando' : '✓ Disponible' : '✗ Inactiva'}</p>
                        </div>
                        </button>;
                      })()
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* Confirmación para llevar */}
            {orderType === 'llevar' && (
              <div className="flex-grow flex items-center justify-center">
                <div className="bg-gradient-to-br from-green-50 to-green-100 border-2 border-green-400 rounded-xl p-5 text-center shadow-lg">
                  <span className="text-4xl mb-2 block">🥡</span>
                  <h3 className="text-base font-bold text-green-800 mb-1">Para Llevar</h3>
                  <p className="text-sm text-green-700">Todo será empacado</p>
                  <div className="mt-2 bg-white rounded px-2 py-1 inline-block">
                    <p className="text-xs text-green-600 font-mono font-bold">Mesa: 9999</p>
                  </div>
                </div>
              </div>
            )}

            {/* Confirmación para domicilio */}
            {orderType === 'domicilio' && (
              <div className="flex-grow flex items-center justify-center">
                <div className="bg-gradient-to-br from-purple-50 to-purple-100 border-2 border-purple-400 rounded-xl p-5 text-center shadow-lg">
                  <span className="text-4xl mb-2 block">🏍️</span>
                  <h3 className="text-base font-bold text-purple-800 mb-1">Domicilio</h3>
                  <p className="text-sm text-purple-700">Entrega a casa</p>
                  <div className="mt-2 bg-white rounded px-2 py-1 inline-block">
                    <p className="text-xs text-purple-600 font-mono font-bold">Mesa: 9998</p>
                  </div>
                </div>
              </div>
            )}
            {tableId && selectedTable && (
              <div className="mt-3 p-2.5 bg-indigo-50 rounded-lg border-2 border-indigo-300 shadow-sm">
                <p className="text-sm font-bold text-indigo-800 text-center">
                  ✓ Mesa: {selectedTable.table_number}
                </p>
              </div>
            )}
          </div>

          {/* Columna 2: Menú (50%) */}
          <div className="w-1/2 bg-gradient-to-b from-gray-50 to-white rounded-lg shadow-lg p-3 flex flex-col border border-gray-200">
            <div className="mb-2 pb-2 border-b border-gray-200">
              <h2 className="text-lg font-bold text-gray-800">Menú</h2>
              {selectedTable && (
                <p className="text-xs text-gray-600 mt-0.5">
                  Agregando para <span className="font-bold text-indigo-700">Mesa {selectedTable.table_number}</span>
                </p>
              )}
              {!tableId && (
                <p className="text-xs text-red-600 mt-0.5 font-medium">
                  ⚠️ Primero selecciona una mesa
                </p>
              )}
            </div>
            <div className="flex-grow overflow-y-auto">
              <MenuDisplay onAddToCart={handleAddToCart} />
            </div>
          </div>

          {/* Columna 3: Comanda/Carrito (25%) */}
          <div className="w-1/4 bg-gradient-to-b from-white to-gray-50 rounded-lg shadow-lg p-3 flex flex-col border border-gray-200">
            <h2 className="text-lg font-bold mb-2 text-gray-800 pb-2 border-b border-gray-200">Comanda</h2>
            {selectedParentOrder && (
              <div className="mb-3 bg-emerald-50 border-2 border-emerald-300 rounded-lg p-2.5 shadow-sm">
                <p className="text-xs text-emerald-800 text-center font-semibold">
                  Comanda hija de {selectedParentOrder.id.substring(0, 8).toUpperCase()} • Mesa {selectedParentOrder.table_number}
                </p>
                <button
                  onClick={() => setSelectedParentOrder(null)}
                  className="w-full mt-2 text-xs font-bold text-emerald-700 hover:text-emerald-900"
                >
                  Quitar vínculo
                </button>
              </div>
            )}
            {cart.length === 0 && (
              <div className="mb-3 bg-gradient-to-br from-yellow-50 to-yellow-100 border-2 border-yellow-300 rounded-lg p-2.5 shadow-sm">
                <p className="text-xs text-yellow-800 text-center font-medium">
                  🛒 El carrito está vacío
                </p>
              </div>
            )}
            <div className="flex-grow overflow-hidden">
              <CurrentOrder
                cart={cart}
                tableId={tableId}
                tables={tables}
                orderType={orderType}
                onTableChange={setTableId}
                onCartAction={handleCartAction}
                onSendOrderWithoutCharge={(notes) => handleSendOrder(notes, 'send')}
                onEditItem={handleEditCartItem}
                onUpdateItemPrice={handleUpdateItemPrice}
                onIncrementQuantity={handleIncrementQuantity}
                onDecrementQuantity={handleDecrementQuantity}
                onToggleTakeout={handleToggleTakeout}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Modales */}
      {isMyOrdersModalOpen && (
        <MyOrdersModal
          onClose={() => setIsMyOrdersModalOpen(false)}
          onSelectOrder={(orderId) => handleSelectOrder(orderId, 'today')}
          filterByToday={true}
        />
      )}
      {isHistoryModalOpen && (
        <MyOrdersModal
          onClose={() => setIsHistoryModalOpen(false)}
          onSelectOrder={(orderId) => handleSelectOrder(orderId, 'history')}
          filterByToday={false}
        />
      )}
      {isParentPickerOpen && (
        <MyOrdersModal
          onClose={() => setIsParentPickerOpen(false)}
          onSelectOrder={(orderId) => handleSelectOrder(orderId)}
          onSelectParentOrder={handleSelectParentOrder}
          filterByToday={true}
        />
      )}
      {viewingOrderId && (
        <OrderDetailModal
          orderId={viewingOrderId}
          onClose={() => {
            setViewingOrderId(null);
            if (returnToOrdersModal === 'today') {
              setIsMyOrdersModalOpen(true);
            }
            if (returnToOrdersModal === 'history') {
              setIsHistoryModalOpen(true);
            }
            setReturnToOrdersModal(null);
          }}
        />
      )}
      {customizingItem && (
        <CustomizeOrderItemModal
          item={customizingItem}
          onClose={() => setCustomizingItem(null)}
          onConfirm={handleConfirmCustomization}
        />
      )}
      {editingCartItem && (
        <CustomizeOrderItemModal
          item={editingCartItem}
          onClose={() => setEditingCartItem(null)}
          onConfirm={handleConfirmEditCartItem}
          currentQuantity={editingCartItem.quantity}
        />
      )}
      {isCheckoutBeforeSend && (
        <CheckoutBeforeSendModal
          orderTotal={checkoutOrderTotal}
          tableNumber={checkoutTableNumber}
          onClose={() => setIsCheckoutBeforeSend(false)}
          onConfirm={handleConfirmPaymentBeforeSend}
          externalSubmitting={isPaymentFlowRunning}
          isOnline={isOnline}
        />
      )}
      <PaymentValidationModal
        isOpen={isValidationModalOpen}
        currentStep={validationStep}
        tableNumber={checkoutTableNumber}
        errorMessage={validationError}
        onRetry={handleRetryPaymentFlow}
        onBackToCheckout={handleBackToCheckout}
      />
      {showDeliveryModal && (
        <DeliveryInfoModal
          onClose={() => setShowDeliveryModal(false)}
          onConfirm={handleDeliveryInfoConfirm}
        />
      )}
      {isSendWithoutChargeModalOpen && (
        <ConfirmSendWithoutChargeModal
          onClose={() => {
            setIsSendWithoutChargeModalOpen(false);
            setPendingSendWithoutChargeNotes('');
          }}
          onConfirm={handleConfirmSendWithoutCharge}
        />
      )}

      {/* QR Modal */}
      {showQRModal && (
        <QRModal onClose={() => setShowQRModal(false)} />
      )}

      {/* Modal de Botón de Pánico */}
      {showPanicModal && (
        <PanicButtonModal 
          onClose={() => setShowPanicModal(false)} 
          sendMessage={sendMessage}
        />
      )}
    </>
  );
};

export default WaiterDashboardDesktop;

