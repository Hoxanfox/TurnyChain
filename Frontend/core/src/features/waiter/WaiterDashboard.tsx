// =================================================================
// ARCHIVO: /src/features/waiter/WaiterDashboard.tsx (REFACTORIZADO CON SWIPER)
// =================================================================
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { addNewOrder, fetchMyOrders } from '../shared/orders/api/ordersSlice.ts';
import { fetchTables } from '../admin/components/tables/api/tablesSlice.ts';
import type { AppDispatch, RootState } from '../../app/store';
import { logout } from '../auth/authSlice';
import { validatePaymentSession, validatePrinterOperational } from '../auth/sessionValidation';
import type { MenuItem, CartItem } from '../../types/menu';
import type { Order } from '../../types/orders';
import { FaQrcode } from 'react-icons/fa';
import {
  MdNotificationsActive,
  MdNotificationsNone,
  MdTableRestaurant,
  MdRestaurantMenu,
  MdReceiptLong,
  MdPayments,
  MdSwapHoriz,
  MdWarning,
  MdBuild,
  MdGroup,
  MdInventory,
  MdArrowBack,
  MdStars,
} from 'react-icons/md';
import OrderDetailModal from '../shared/orders/components/OrderDetailModal.tsx';
import CheckoutModal from './components/CheckoutModal';
import CheckoutBeforeSendModal from './components/CheckoutBeforeSendModal';
import ConfirmSendWithoutChargeModal from './components/ConfirmSendWithoutChargeModal';
import PaymentValidationModal from './components/PaymentValidationModal';
import ColleagueOrdersModal from './components/ColleagueOrdersModal';
import WaiterProfileMenu from './components/WaiterProfileMenu';
import CustomizeOrderItemModal from './components/CustomizeOrderItemModal';
import QRModal from './components/QRModal';
import PanicButtonModal from './components/PanicButtonModal';
import OrderTabsModal from './components/OrderTabsModal';
import { Swiper, SwiperSlide } from 'swiper/react';
import type { Swiper as SwiperType } from 'swiper';
import 'swiper/swiper-bundle.css';

// Importar los slides
import TablesSlide from './slides/TablesSlide';
import MenuSlide from './slides/MenuSlide';
import CartSlide from './slides/CartSlide';
import PaymentsSlide from './slides/PaymentsSlide';
import TransfersSlide from './slides/TransfersSlide';

// Importar hook de media query y vista desktop
import { useIsDesktop } from '../../hooks/useMediaQuery';
import WaiterDashboardDesktop from './WaiterDashboardDesktop';
import StaffCallWidget from '../shared/staffCalls/components/StaffCallWidget';
import { useWaiterWebSocket } from '../../hooks/useWaiterWebSocket';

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

import { formatMoney } from '../../utils/formatUtils.ts';
import { getColombiaBusinessDate } from '../../utils/colombiaTime.ts';
import { uploadSplitPayments } from '../shared/orders/api/ordersAPI.ts';
import type { PaymentInput } from '../shared/orders/api/ordersAPI.ts';
// Importar el modal de delivery
import DeliveryInfoModal from './components/DeliveryInfoModal';
// Importar toast y confetti
import toast, { Toaster } from 'react-hot-toast';
import { useWaiterGamification } from './hooks/useWaiterGamification';
import './styles/Gamification.css';
import { syncCartReservations, releaseCartReservations, getManagedStock } from '../inventory/api/managedStockAPI';
import { stockUpdated } from '../admin/components/menu/api/menuSlice';

const WAITER_NAV_ITEMS = [
  { slide: 0, label: 'Mesas', icon: MdTableRestaurant, iconClass: 'text-emerald-700', activeClass: 'bg-emerald-50 text-emerald-800', focusClass: 'focus-visible:outline-emerald-700', dividerClass: 'border-emerald-200' },
  { slide: 1, label: 'Menú', icon: MdRestaurantMenu, iconClass: 'text-sky-700', activeClass: 'bg-sky-50 text-sky-800', focusClass: 'focus-visible:outline-sky-700', dividerClass: 'border-sky-200' },
  { slide: 2, label: 'Pedido', icon: MdReceiptLong, iconClass: 'text-indigo-700', activeClass: 'bg-indigo-50 text-indigo-800', focusClass: 'focus-visible:outline-indigo-700', dividerClass: 'border-indigo-200' },
  { slide: 3, label: 'Pagos', icon: MdPayments, iconClass: 'text-amber-800', activeClass: 'bg-amber-50 text-amber-900', focusClass: 'focus-visible:outline-amber-700', dividerClass: 'border-amber-200' },
  { slide: 4, label: 'Avisos', icon: MdSwapHoriz, iconClass: 'text-cyan-800', activeClass: 'bg-cyan-50 text-cyan-900', focusClass: 'focus-visible:outline-cyan-700', dividerClass: 'border-cyan-200' },
];

interface OrderTab {
  id: string;
  name: string;
  cart: CartItem[];
  tableId: string;
  orderType: string;
}

const WaiterDashboard: React.FC = () => {
    // Estado para nota especial de checkout en pedidos para llevar
    const [checkoutTakeoutNotes, setCheckoutTakeoutNotes] = useState<string>("");
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const { tables } = useSelector((state: RootState) => state.tables);
  const { createOrderStatus, myOrders } = useSelector((state: RootState) => state.orders);
  const { token, user } = useSelector((state: RootState) => state.auth);
  const menuItems = useSelector((state: RootState) => state.menu.items);
  const swiperRef = useRef<SwiperType | null>(null);
  const isDesktop = useIsDesktop();

  const [hasWsNotification, setHasWsNotification] = useState(false);
  const [lastWsNotification, setLastWsNotification] = useState<string | null>(null);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showPanicModal, setShowPanicModal] = useState(false);

  const [lastRawWsMessage, setLastRawWsMessage] = useState<any>(null);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [isOrderTabsModalOpen, setIsOrderTabsModalOpen] = useState(false);
  const handleCloseOrderTabsModal = useCallback(() => setIsOrderTabsModalOpen(false), []);

  // 🏆 Hook de Gamificación
  const { isMaestro, isCelebrating, stopCelebrating } = useWaiterGamification();

  const handleWaiterWsNotification = useCallback((options: { title: string; message: string; type: 'info' | 'success' | 'warning' | 'error'; orderId?: string }) => {
    if (options.orderId) {
      toast.dismiss(`print-status-${options.orderId}`);
    }

    const isPayment = options.title.toLowerCase().includes('pago') || 
                      options.message.toLowerCase().includes('pago') ||
                      options.title.toLowerCase().includes('cobro');

    if (options.title.toLowerCase().includes('pago ya registrado')) {
      toast.error(options.message, { duration: 5000 });
    }

    if (isPayment) {
      setHasWsNotification(true);
      setLastWsNotification(options.message || options.title);
    }
  }, []);

  const handleRawWsMessage = useCallback((msg: any) => {
    setLastRawWsMessage(msg);
    if (msg.type === 'BREB_TRANSFER_RECEIVED') {
      setHasWsNotification(true);
      setLastWsNotification(`Nueva transferencia por ${formatMoney(msg.payload.amount)}`);
    }
  }, []);

  const { sendMessage } = useWaiterWebSocket(handleWaiterWsNotification, handleRawWsMessage);

  const [tabs, setTabs] = useState<OrderTab[]>([
    { id: '1', name: 'Comanda 1', cart: [], tableId: '', orderType: 'mesa' }
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('1');
  const reservationSyncVersion = useRef(0);

  const activeTab = tabs.find(t => t.id === activeTabId) || tabs[0];
  const cart = activeTab.cart;
  const tableId = activeTab.tableId;
  const orderType = activeTab.orderType;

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
    setTabs(currTabs => currTabs.map(tab => 
      tab.id === activeTabId 
        ? { ...tab, cart: nextCart }
        : tab
    ));
    if (token) {
      const syncVersion = ++reservationSyncVersion.current;
      const nextTabs = tabs.map(tab => tab.id === activeTabId ? { ...tab, cart: nextCart } : tab);
      const items = nextTabs.flatMap(tab => tab.cart)
        .filter(item => item.tracks_stock)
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
          setTabs(currTabs => currTabs.map(tab =>
            tab.id === activeTabId ? { ...tab, cart } : tab
          ));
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

  const setTableId = (newTableId: string) => {
    setTabs(currTabs => currTabs.map(tab => tab.id === activeTabId ? { ...tab, tableId: newTableId } : tab));
  };

  const setOrderType = (newOrderType: string) => {
    setTabs(currTabs => currTabs.map(tab => tab.id === activeTabId ? { ...tab, orderType: newOrderType } : tab));
  };

  const closeTab = (idToClose: string) => {
    if (tabs.length === 1) {
      // Clear the last tab instead of removing it
      setTabs([{ id: '1', name: 'Comanda 1', cart: [], tableId: '', orderType: 'mesa' }]);
      setActiveTabId('1');
    } else {
      const newTabs = tabs.filter(t => t.id !== idToClose);
      setTabs(newTabs);
      if (activeTabId === idToClose) {
        setActiveTabId(newTabs[newTabs.length - 1].id);
      }
    }
  };

  const handleCreateTab = () => {
    const newId = globalThis.crypto?.randomUUID?.() ?? Date.now().toString();
    const nextTabNumber = tabs.reduce((highestNumber, tab) => {
      const match = tab.name.match(/^Comanda (\d+)$/);
      return Math.max(highestNumber, match ? Number(match[1]) : 0);
    }, 0) + 1;

    setTabs(currentTabs => [
      ...currentTabs,
      { id: newId, name: `Comanda ${nextTabNumber}`, cart: [], tableId: '', orderType: 'mesa' }
    ]);
    setActiveTabId(newId);
    setIsOrderTabsModalOpen(false);
    swiperRef.current?.slideTo(1);
  };

  const [deliveryData, setDeliveryData] = useState<{
    address: string;
    phone: string;
    notes?: string;
  } | null>(null);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [editingCartItem, setEditingCartItem] = useState<CartItem | null>(null);
  const [viewingOrderId, setViewingOrderId] = useState<string | null>(null);
  const [isColleagueModalOpen, setIsColleagueModalOpen] = useState(false);
  const [selectedParentOrder, setSelectedParentOrder] = useState<Order | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null);
  const [checkoutGroupOrderInfos, setCheckoutGroupOrderInfos] = useState<{ id: string, total: number }[]>([]);
  const [checkoutOrderTotal, setCheckoutOrderTotal] = useState<number>(0);
  const [checkoutTableNumber, setCheckoutTableNumber] = useState<number>(0);
  const [isCheckoutBeforeSend, setIsCheckoutBeforeSend] = useState(false);
  const [isValidationModalOpen, setIsValidationModalOpen] = useState(false);
  const [validationStep, setValidationStep] = useState<'session' | 'printer' | 'saving'>('session');
  const [isPaymentFlowRunning, setIsPaymentFlowRunning] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [lastPaymentAttempt, setLastPaymentAttempt] = useState<{ paymentMethod: 'efectivo' | 'transferencia' | 'mixto'; proofFile: File | null; splitPayments?: PaymentInput[]; tipAmount?: number } | null>(null);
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

    if (hasToCollect) return { gradient: 'from-red-600 via-red-700 to-rose-800', border: 'border-red-700' };
    if (hasVerification) return { gradient: 'from-amber-500 via-yellow-600 to-orange-600', border: 'border-amber-600' };
    if (allPaid) return { gradient: 'from-green-600 via-emerald-700 to-teal-800', border: 'border-emerald-700' };
    return { gradient: 'from-indigo-600 to-indigo-700', border: 'border-indigo-700' };
  })();

  const buildRequestId = () =>
    globalThis.crypto?.randomUUID?.() ||
    `req-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;

  const waitForMinStepDuration = async (stepStartMs: number, minDurationMs = 800) => {
    const elapsed = Date.now() - stepStartMs;
    if (elapsed < minDurationMs) {
      await new Promise((resolve) => setTimeout(resolve, minDurationMs - elapsed));
    }
  };

  // 🆕 MEJORA UX #1: Persistencia del carrito (Efecto Zeigarnik)
  // Recuperar carrito guardado al montar el componente
  useEffect(() => {
    const savedDraft = localStorage.getItem('waiter-tabs-draft');
    if (savedDraft) {
      try {
        const parsed = JSON.parse(savedDraft);
        const hoursSinceLastUpdate = (Date.now() - parsed.timestamp) / (1000 * 60 * 60);

        // Solo recuperar si tiene menos de 4 horas (un turno) y pertenece al
        // día de trabajo actual (las reservas se borran al cambiar el día).
        if (parsed.tabs && parsed.tabs.length > 0 && hoursSinceLastUpdate < 4 && parsed.businessDate === getColombiaBusinessDate()) {
          setTabs(parsed.tabs);
          setActiveTabId(parsed.activeTabId || parsed.tabs[0].id);
          toast('📦 Tienes comandas sin terminar', {
            icon: '💡',
            duration: 4000,
          });
        } else {
          localStorage.removeItem('waiter-tabs-draft');
        }
      } catch (error) {
        console.error('Error al recuperar carrito guardado:', error);
        localStorage.removeItem('waiter-tabs-draft');
      }
    }
  }, []);

  // Guardar carrito en localStorage cada vez que cambie
  useEffect(() => {
    const hasData = tabs.some(t => t.cart.length > 0 || t.tableId !== '');
    if (hasData) {
      localStorage.setItem('waiter-tabs-draft', JSON.stringify({
        tabs,
        activeTabId,
        businessDate: getColombiaBusinessDate(),
        timestamp: Date.now()
      }));
    } else {
      localStorage.removeItem('waiter-tabs-draft');
    }
  }, [tabs, activeTabId]);

  // 🌅 Reinicio automático del día de trabajo: el backend borró las reservas
  // del día anterior, así que se vacían las comandas en todos los dispositivos.
  useEffect(() => {
    const handleDayReset = () => {
      reservationSyncVersion.current++;
      setTabs([{ id: '1', name: 'Comanda 1', cart: [], tableId: '', orderType: 'mesa' }]);
      setActiveTabId('1');
      setDeliveryData(null);
      localStorage.removeItem('waiter-tabs-draft');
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

    // Navegar automáticamente al carrito después de agregar
    handleNavigateToCart();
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

  const handleSelectTable = (selectedTableId: string) => {
    if (selectedParentOrder) {
      setSelectedParentOrder(null);
    }
    setTableId(selectedTableId);
  };

  const handleOrderTypeChange = (newOrderType: string) => {
    if (selectedParentOrder) {
      setSelectedParentOrder(null);
    }
    if (newOrderType === 'mesa' && orderType !== 'mesa') {
      setTableId('');
    }
    setOrderType(newOrderType);
    // Limpiar datos de delivery si cambia de tipo
    if (newOrderType !== 'domicilio') {
      setDeliveryData(null);
    }
  };

  const handleToggleTakeout = (cartItemId: string) => {
    setCart(currentCart => toggleItemTakeout(currentCart, cartItemId));
  };

  const handleRequestDeliveryInfo = () => {
    if (deliveryData) return;

    setPendingSubmissionMode(null);
    setPendingTakeoutNotes('');
    setShowDeliveryModal(true);
  };

  const handleDeliveryInfoClose = useCallback(() => {
    setShowDeliveryModal(false);
    setPendingSubmissionMode(null);
    setPendingTakeoutNotes('');
  }, []);

  const handleNavigateToMenu = () => {
    swiperRef.current?.slideTo(1);
  };

  const handleNavigateToCart = () => {
    swiperRef.current?.slideTo(2);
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

      // Close tab on success
      closeTab(activeTabId);
      
      setDeliveryData(null);
      setSelectedParentOrder(null);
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

  const handleSendOrder = (
    notes?: string,
    mode: 'charge' | 'send' = 'charge',
    deliveryDataOverride?: { address: string; phone: string; notes?: string }
  ) => {
    if (!canSendOrderWithConnectivity(cart, tableId, isOnline)) {
      if (!isOnline) {
        toast.error('Sin conexion a internet. Revisa tu red antes de enviar.');
      }
      return;
    }

    // Validar nota especial obligatoria para llevar
    if (orderType === 'llevar') {
      if (!notes || notes.trim() === '') {
        toast.error('Debes ingresar el nombre de la persona que reclama el pedido.');
        return;
      }
      setCheckoutTakeoutNotes(notes);
    } else {
      setCheckoutTakeoutNotes("");
    }

    // Si es domicilio y no hay datos de entrega, mostrar modal
    if (orderType === 'domicilio' && !deliveryDataOverride && !deliveryData) {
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

    // Abrir modal de checkout antes de enviar
    setCheckoutOrderTotal(total);
    setCheckoutTableNumber(selectedTable.table_number);
    setIsCheckoutBeforeSend(true);
  };

  const handleDeliveryInfoConfirm = (data: {
    address: string;
    phone: string;
    notes?: string;
  }) => {
    const submissionMode = pendingSubmissionMode;
    const submissionNotes = pendingTakeoutNotes;
    setDeliveryData(data);
    setShowDeliveryModal(false);
    setPendingSubmissionMode(null);
    setPendingTakeoutNotes('');

    if (submissionMode) {
      handleSendOrder(submissionNotes, submissionMode, data);
    }
  };

  const handleConfirmSendWithoutCharge = async () => {
    setIsSendWithoutChargeModalOpen(false);
    await submitOrderWithoutCharge(pendingSendWithoutChargeNotes);
    setPendingSendWithoutChargeNotes('');
  };

  const handleSelectParentOrder = (order: Order) => {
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
    swiperRef.current?.slideTo(1);
  };

  const handleCheckout = (orderId: string, total: number, tableNumber: number) => {
    setCheckoutOrderId(orderId);
    setCheckoutGroupOrderInfos([{ id: orderId, total }]);
    setCheckoutOrderTotal(total);
    setCheckoutTableNumber(tableNumber);
  };

  const handleCheckoutGroup = (ordersInfo: { id: string, total: number }[], total: number, tableNumber: number) => {
    if (ordersInfo.length === 0) return;
    setCheckoutOrderId(ordersInfo[0].id);
    setCheckoutGroupOrderInfos(ordersInfo);
    setCheckoutOrderTotal(total);
    setCheckoutTableNumber(tableNumber);
  };

  const handleCheckoutSuccess = () => {
    setCheckoutOrderId(null);
    setCheckoutGroupOrderInfos([]);
    setCheckoutOrderTotal(0);
    setCheckoutTableNumber(0);
    dispatch(fetchMyOrders()); // Recargar órdenes después del pago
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

      const payload = buildOrderPayload(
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

      // Limpiar estado
      closeTab(activeTabId);
      
      setDeliveryData(null);
      setSelectedParentOrder(null);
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

  const selectedTable = findTableById(tables, tableId);
  const orderTabSummaries = tabs.map(tab => {
    const tabTable = findTableById(tables, tab.tableId);
    const description = tab.orderType === 'llevar'
      ? 'Para llevar · Mesa 9999'
      : tab.orderType === 'domicilio'
        ? 'Domicilio · Mesa 9998'
        : tabTable
          ? `Mesa ${tabTable.table_number} · Consumo en local`
          : 'Mesa sin seleccionar';

    return {
      id: tab.id,
      name: tab.name,
      itemCount: tab.cart.length,
      description
    };
  });

  // Keep the responsive branch after all hooks so resizing never changes hook order.
  if (isDesktop) {
    return (
      <WaiterDashboardDesktop
        sendMessage={sendMessage}
        hasWsNotification={hasWsNotification}
        lastWsNotification={lastWsNotification}
        onClearWsNotification={() => setHasWsNotification(false)}
      />
    );
  }

  return (
    <>
      {/* Toaster para notificaciones */}
      <Toaster position="top-center" />

      <div className="flex flex-col h-screen-mobile bg-gray-100">

        {/* Overlay de Video de Celebración */}
        {isCelebrating && (
          <div className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="relative w-full max-w-md rounded-2xl overflow-hidden shadow-[0_0_30px_rgba(255,140,0,0.5)] animate-[float-up_0.5s_ease-out]">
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

        <header className={`relative z-50 flex items-center justify-between px-3 py-2 shadow-md transition-all duration-500 bg-gradient-to-r sm:px-4 ${waiterHeaderTone.gradient}`}>
          {/* Capa de Fondos Gamificación */}
          <div className="gamification-bg-container rounded-b-lg">
          </div>
          <div className="z-10 flex min-w-0 items-center gap-2">
            <h1 
              onClick={() => {
                if (hasWsNotification) {
                  setHasWsNotification(false);
                }
              }}
              className={`font-bold cursor-pointer inline-block ${hasWsNotification ? 'drop-shadow-md text-yellow-300' : ''} ${isMaestro ? 'maestro-text text-lg tracking-wide' : 'text-lg text-white'}`}
              title={hasWsNotification ? (lastWsNotification || 'Nuevas notificaciones - Clic para limpiar') : ''}
            >
              {isMaestro ? (
                <span className="inline-flex items-center gap-1">
                  <MdStars aria-hidden="true" focusable="false" className="text-amber-300" />
                  Consagrado
                </span>
              ) : 'Mesero'}
            </h1>
          </div>
          <div className="z-10 flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              onClick={() => {
                swiperRef.current?.slideTo(4);
                setHasWsNotification(false);
              }}
              aria-label="Notificaciones de transferencias"
              className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/30 bg-white/15 text-white shadow-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              title="Notificaciones de Transferencias"
            >
              {hasWsNotification ? (
                <>
                  <MdNotificationsActive aria-hidden="true" focusable="false" className="animate-pulse text-xl text-yellow-300" />
                  <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-red-500" />
                </>
              ) : (
                <MdNotificationsNone aria-hidden="true" focusable="false" className="text-xl" />
              )}
            </button>

            {/* Botón de Pánico (Meseros y Cajeros) */}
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
            
            {/* Tools Dropdown */}
            <div className="relative">
              <button 
                onClick={() => setShowToolsMenu(!showToolsMenu)}
                data-tools-menu-trigger="true"
                className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/30 text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                  showToolsMenu ? 'bg-white/30' : 'bg-white/15 hover:bg-white/25'
                }`}
                title="Herramientas"
                aria-label="Herramientas"
                aria-expanded={showToolsMenu}
              >
                <MdBuild aria-hidden="true" focusable="false" className="text-xl" />
              </button>
              
              {showToolsMenu && (
                <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-xl overflow-hidden z-50 border border-gray-100 animate-fade-in">
                  <div className="py-1">
                    <StaffCallWidget role={user?.role === 'cajero' ? 'cajero' : 'mesero'} variant="menu" />
                    <button
                      onClick={() => {
                        setShowToolsMenu(false);
                        setIsOrderTabsModalOpen(true);
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-emerald-50 text-gray-700 font-medium flex items-center gap-3 transition-colors"
                    >
                      <MdReceiptLong className="text-emerald-700 text-lg" aria-hidden="true" />
                      Comandas
                      <span className="ml-auto rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                        {tabs.length}
                      </span>
                    </button>

                    <button
                      onClick={() => {
                        setShowQRModal(true);
                        setShowToolsMenu(false);
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-indigo-50 text-gray-700 font-medium flex items-center gap-3 transition-colors"
                    >
                      <FaQrcode className="text-indigo-600 text-lg" /> Código QR
                    </button>
                    
                    <button
                      onClick={() => {
                        setIsColleagueModalOpen(true);
                        setShowToolsMenu(false);
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-violet-50 text-gray-700 font-medium flex items-center gap-3 transition-colors border-t border-gray-50"
                    >
                      <MdGroup aria-hidden="true" focusable="false" className="text-lg text-violet-700" />
                      Cobrar a Compañeros
                    </button>

                    <button
                      onClick={() => {
                        navigate('/inventory/receipts/new');
                        setShowToolsMenu(false);
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-amber-50 text-amber-700 font-medium flex items-center gap-3 transition-colors border-t border-gray-50"
                    >
                      <MdInventory aria-hidden="true" focusable="false" className="text-lg text-amber-700" />
                      Registrar mercancía
                    </button>

                    {user?.role === 'cajero' && (
                      <button
                        onClick={() => navigate('/dashboard')}
                        className="w-full text-left px-4 py-3 hover:bg-amber-50 text-amber-700 font-bold flex items-center gap-3 transition-colors border-t border-gray-50"
                      >
                        <MdArrowBack aria-hidden="true" focusable="false" className="text-lg" />
                        Volver al Cajero
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            
            <WaiterProfileMenu />
          </div>
        </header>

        {/* Cierra dropdown si se hace clic afuera (hack rápido cubriendo el resto) */}
        {showToolsMenu && (
          <div className="fixed inset-0 z-40" onClick={() => setShowToolsMenu(false)}></div>
        )}

        {selectedParentOrder && (
          <div className="bg-emerald-50 border-y border-emerald-200 px-4 py-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-emerald-800">
              Comanda hija de {selectedParentOrder.id.substring(0, 8).toUpperCase()} • Mesa {selectedParentOrder.table_number}
            </p>
            <button
              onClick={() => setSelectedParentOrder(null)}
              className="text-xs text-emerald-700 hover:text-emerald-900 font-bold"
            >
              Quitar
            </button>
          </div>
        )}

        {/* Swiper Container */}
        <div className="min-h-0 min-w-0 flex-grow overflow-hidden">
          <Swiper
            onSwiper={(swiper) => (swiperRef.current = swiper)}
            onSlideChange={(swiper) => setActiveSlide(swiper.activeIndex)}
            spaceBetween={0}
            slidesPerView={1}
            className="h-full w-full min-w-0 overflow-hidden"
            speed={400}
            resistanceRatio={0.85}
            allowTouchMove={true}
            touchStartPreventDefault={false}
            touchStartForcePreventDefault={false}
            preventInteractionOnTransition={false}
            touchReleaseOnEdges={true}
            threshold={10}
            nested={false}
          >
            {/* Slide 1: Selector de Mesas */}
            <SwiperSlide className="min-w-0">
              <TablesSlide
                selectedTableId={tableId}
                orderType={orderType}
                onSelectTable={handleSelectTable}
                onOrderTypeChange={handleOrderTypeChange}
                onRequestDeliveryInfo={handleRequestDeliveryInfo}
              />
            </SwiperSlide>

            {/* Slide 2: Menú */}
            <SwiperSlide className="min-w-0">
              <MenuSlide
                selectedTableId={tableId}
                tableNumber={selectedTable?.table_number}
                orderType={orderType}
                onAddToCart={handleAddToCart}
              />
            </SwiperSlide>

            {/* Slide 3: Carrito/Comanda */}
            <SwiperSlide className="min-w-0">
              <CartSlide
                key={activeTabId}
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
                onNavigateToMenu={handleNavigateToMenu}
              />
            </SwiperSlide>

            {/* Slide 4: Pagos */}
            <SwiperSlide className="min-w-0">
              <PaymentsSlide
                onViewOrderDetails={(orderId) => setViewingOrderId(orderId)}
                onCheckout={(orderId, total, tableNumber) => handleCheckout(orderId, total, tableNumber)}
                onCheckoutGroup={handleCheckoutGroup}
                onSelectParentOrder={handleSelectParentOrder}
              />
            </SwiperSlide>

            {/* Slide 5: Notificaciones (Transferencias) */}
            <SwiperSlide className="min-w-0">
              <TransfersSlide 
                isOpen={true} 
                onClose={() => swiperRef.current?.slideTo(0)} 
                wsMessage={lastRawWsMessage}
              />
            </SwiperSlide>
          </Swiper>
        </div>

        {/* Navegación inferior entre las secciones del mesero */}
        <footer className={`flex-shrink-0 border-t-2 ${waiterHeaderTone.border} bg-white px-1 pt-1.5 pb-[env(safe-area-inset-bottom)] shadow-md`}>
          <nav aria-label="Secciones del mesero" className="grid grid-cols-5">
            {WAITER_NAV_ITEMS.map(({ slide, label, icon: Icon, iconClass, activeClass, focusClass, dividerClass }) => {
              const isActive = activeSlide === slide;
              return (
                <button
                  key={slide}
                  type="button"
                  onClick={() => swiperRef.current?.slideTo(slide)}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={slide === 4 ? 'Avisos y transferencias' : label}
                  className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 border-r ${dividerClass} last:border-r-0 px-0.5 py-1 text-xs font-semibold transition-colors focus-visible:z-10 focus-visible:outline focus-visible:outline-2 ${focusClass} ${
                    isActive
                      ? activeClass
                      : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                  }`}
                >
                  <Icon aria-hidden="true" focusable="false" className={`h-5 w-5 shrink-0 ${isActive ? '' : iconClass}`} />
                  <span className="leading-none">{label}</span>
                </button>
              );
            })}
          </nav>
        </footer>
      </div>

      {/* Modales */}
      {viewingOrderId && (
        <OrderDetailModal
          orderId={viewingOrderId}
          onClose={() => setViewingOrderId(null)}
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
      {checkoutOrderId && (
        <CheckoutModal
          orderId={checkoutOrderId}
          groupOrderInfos={checkoutGroupOrderInfos}
          orderTotal={checkoutOrderTotal}
          tableNumber={checkoutTableNumber}
          onClose={() => {
            setCheckoutOrderId(null);
            setCheckoutGroupOrderInfos([]);
          }}
          onSuccess={handleCheckoutSuccess}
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
      {showPanicModal && (
        <PanicButtonModal 
          onClose={() => setShowPanicModal(false)} 
          sendMessage={sendMessage}
        />
      )}
      {showDeliveryModal && (
        <DeliveryInfoModal
          onClose={handleDeliveryInfoClose}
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
      {isColleagueModalOpen && (
        <ColleagueOrdersModal
          onClose={() => setIsColleagueModalOpen(false)}
          onCheckout={(orderId, total, tableNumber) => {
            setIsColleagueModalOpen(false);
            handleCheckout(orderId, total, tableNumber);
          }}
          onCheckoutGroup={(orderIds, total, tableNumber) => {
            setIsColleagueModalOpen(false);
            handleCheckoutGroup(orderIds, total, tableNumber);
          }}
          onViewDetails={(orderId) => {
            setIsColleagueModalOpen(false);
            setViewingOrderId(orderId);
          }}
          onSelectParentOrder={(order) => {
            setIsColleagueModalOpen(false);
            handleSelectParentOrder(order);
          }}
        />
      )}
      {/* QR Modal */}
      {showQRModal && (
        <QRModal onClose={() => setShowQRModal(false)} />
      )}
      {isOrderTabsModalOpen && (
        <OrderTabsModal
          tabs={orderTabSummaries}
          activeTabId={activeTabId}
          onClose={handleCloseOrderTabsModal}
          onSelectTab={setActiveTabId}
          onCreateTab={handleCreateTab}
          onCloseTab={closeTab}
        />
      )}
    </>
  );
};

export default WaiterDashboard;
