// =================================================================
// ARCHIVO: /src/hooks/useWaiterWebSocket.ts
// Hook personalizado para el Mesero con notificaciones en tiempo real
// =================================================================
import { useEffect, useRef } from 'react';
import { useDispatch } from 'react-redux';
import toast from 'react-hot-toast';
import { orderUpdated, fetchMyOrders, fetchActiveOrders } from '../features/shared/orders/api/ordersSlice';
import { setSoldOutMenuId, setSoldOutAccompanimentId, setSoldOutIngredientId, setSyncSoldOut, stockUpdated } from '../features/admin/components/menu/api/menuSlice.ts';
import { logout } from '../features/auth/authSlice';
import type { AppDispatch } from '../app/store';
import type { Order } from '../types/orders';
import { getManagedStock } from '../features/inventory/api/managedStockAPI';

interface WebSocketMessage {
  type: string;
  payload: any;
}

interface NotificationOptions {
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  orderId?: string;
}

export const useWaiterWebSocket = (
  onNotification?: (options: NotificationOptions) => void,
  onRawMessage?: (msg: WebSocketMessage) => void
) => {
  const dispatch = useDispatch<AppDispatch>();
  const ws = useRef<WebSocket | null>(null);
  const heartbeatInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const refreshDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackRefreshInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttempts = useRef(0);
  const shouldReconnect = useRef(true);
  const lastRefreshByOrder = useRef<Record<string, number>>({});
  const onNotificationRef = useRef(onNotification);
  const onRawMessageRef = useRef(onRawMessage);

  useEffect(() => {
    onNotificationRef.current = onNotification;
    onRawMessageRef.current = onRawMessage;
  }, [onNotification, onRawMessage]);

  useEffect(() => {
    // Conectar si es mesero o cajero (porque el cajero puede usar la vista de mesero)
    const userRole = localStorage.getItem('user_role')?.toLowerCase();
    if (userRole !== 'mesero' && userRole !== 'cajero') {
      console.log('⚠️ useWaiterWebSocket: Usuario no es mesero ni cajero, omitiendo conexión');
      return;
    }

    shouldReconnect.current = true;

    const userId = localStorage.getItem('user_id') || 'unknown';
    const scheduleOrdersRefresh = (
      orderId?: string,
      options?: { force?: boolean; includeTeamOrders?: boolean }
    ) => {
      const force = options?.force === true;
      const includeTeamOrders = options?.includeTeamOrders === true;

      if (orderId) {
        const now = Date.now();
        const lastRefresh = lastRefreshByOrder.current[orderId] || 0;

        // Evita doble refresh cuando llegan eventos consecutivos
        // de la misma orden (p. ej. ORDER_UPDATED y ORDER_PRINT_STATUS_UPDATED).
        if (!force && now - lastRefresh < 2000) {
          return;
        }

        lastRefreshByOrder.current[orderId] = now;
      }

      if (refreshDebounce.current) {
        clearTimeout(refreshDebounce.current);
      }

      refreshDebounce.current = setTimeout(() => {
        dispatch(fetchMyOrders());
        if (includeTeamOrders) {
          dispatch(fetchActiveOrders({ teamOrders: true }));
        }
      }, force ? 120 : 250);
    };
    const handleWebSocketMessage = (message: WebSocketMessage) => {
      if (message.type === 'CART_RESERVATIONS_UPDATED') {
        const payload = message.payload as { items?: any[]; affected_item_ids?: string[] } | any[] | null;
        const stock = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.items)
            ? payload.items
            : null;
        if (stock) {
          dispatch(stockUpdated(stock.map(item => ({
            id: item.id,
            quantity: item.quantity,
            warehouse_quantity: item.warehouse_quantity,
            display_quantity: item.display_quantity,
            available_quantity: item.available_quantity,
          }))));
        } else {
          const token = localStorage.getItem('token') || '';
          if (token) {
            void getManagedStock(token).then(stock => {
              dispatch(stockUpdated(stock.map(item => ({
                id: item.id,
                quantity: item.quantity,
                warehouse_quantity: item.warehouse_quantity,
                display_quantity: item.display_quantity,
                available_quantity: item.available_quantity,
              }))));
            }).catch(() => undefined);
          }
        }
        return;
      }
      if (message.type === 'STOCK_UPDATED') {
        const token = localStorage.getItem('token') || '';
        if (token) {
          void getManagedStock(token).then(stock => {
            dispatch(stockUpdated(stock.map(item => ({
              id: item.id,
              quantity: item.quantity,
              warehouse_quantity: item.warehouse_quantity,
              display_quantity: item.display_quantity,
              available_quantity: item.available_quantity,
            }))));
          }).catch(() => undefined);
        }
        window.dispatchEvent(new Event('stock_updated'));
        return;
      }

      switch (message.type) {
        case 'NEW_PENDING_ORDER': {
          const orderPayload = message.payload as Order | undefined;
          if (orderPayload?.waiter_id === userId) {
            break;
          }
          scheduleOrdersRefresh();
          break;
        }

        case 'ORDER_STATUS_UPDATED':
          handleOrderStatusUpdate(message.payload);
          break;

        case 'ORDER_UPDATED':
          handleOrderUpdate(message.payload);
          break;

        case 'ORDER_ITEMS_UPDATED':
          handleOrderUpdate(message.payload);
          break;

        case 'ORDER_MANAGED':
          handleOrderUpdate(message.payload);
          break;

        case 'ORDER_PRINT_STATUS_UPDATED':
          handleOrderPrintStatusUpdate(message.payload);
          break;

        case 'PAYMENT_VERIFICATION_PENDING':
          console.log('⏳ [Mesero] Pago en verificación:', message.payload);
          if (message.payload.order) {
            dispatch(orderUpdated(message.payload.order as Order));
            scheduleOrdersRefresh((message.payload.order as Order).id);
          }
          break;

        case 'PAYMENT_ALREADY_PAID': {
          const paidPayload = message.payload || {};
          if (paidPayload.order) {
            dispatch(orderUpdated(paidPayload.order as Order));
          }
          onNotificationRef.current?.({
            title: '⚠️ Pago ya registrado',
            message: paidPayload.message || `La comanda de la mesa ${paidPayload.table_number || ''} ya fue pagada.`,
            type: 'warning',
            orderId: paidPayload.order_id,
          });
          playNotificationSound();
          if (paidPayload.order_id) {
            scheduleOrdersRefresh(paidPayload.order_id, { force: true });
          }
          break;
        }

        case 'SOLD_OUT_TOGGLED':
          if (message.payload.type === 'menu') {
            dispatch(setSoldOutMenuId({ id: message.payload.id, isSoldOut: message.payload.isSoldOut }));
          } else if (message.payload.type === 'accompaniment') {
            dispatch(setSoldOutAccompanimentId({ id: message.payload.id, isSoldOut: message.payload.isSoldOut }));
          } else if (message.payload.type === 'ingredient') {
            dispatch(setSoldOutIngredientId({ id: message.payload.id, isSoldOut: message.payload.isSoldOut }));
          }
          break;

        case 'SYNC_SOLD_OUT':
          dispatch(setSyncSoldOut({ 
            menus: message.payload.menus || [], 
            accompaniments: message.payload.accompaniments || [],
            ingredients: message.payload.ingredients || []
          }));
          break;

        case 'DAY_RESET': {
          // Reinicio automático del día de trabajo: las reservas del día
          // anterior fueron borradas en el backend. Los clientes vacían sus
          // comandas (evento day_reset) y refrescan las existencias.
          const dayPayload = message.payload as { items?: any[] } | null;
          const dayStock = Array.isArray(dayPayload?.items) ? dayPayload.items : null;
          if (dayStock && dayStock.length > 0) {
            dispatch(stockUpdated(dayStock.map(item => ({
              id: item.id,
              quantity: item.quantity,
              warehouse_quantity: item.warehouse_quantity,
              display_quantity: item.display_quantity,
              available_quantity: item.available_quantity,
            }))));
          } else {
            const token = localStorage.getItem('token') || '';
            if (token) {
              void getManagedStock(token).then(stock => {
                dispatch(stockUpdated(stock.map(item => ({
                  id: item.id,
                  quantity: item.quantity,
                  warehouse_quantity: item.warehouse_quantity,
                  display_quantity: item.display_quantity,
                  available_quantity: item.available_quantity,
                }))));
              }).catch(() => undefined);
            }
          }
          window.dispatchEvent(new CustomEvent('day_reset', { detail: message.payload }));
          toast('🌅 Nuevo día: se liberaron las reservas y se vaciaron las comandas', { duration: 6000 });
          break;
        }

        case 'INVENTORY_STOCK_UPDATED':
          window.dispatchEvent(new CustomEvent('inventory_stock_updated', {
            detail: message.payload
          }));
          break;

        case 'BREB_TRANSFER_RECEIVED':
          console.log('📲 [Mesero] Nueva transferencia recibida:', message.payload);
          playNotificationSound();
          if (onNotificationRef.current) {
            onNotificationRef.current({
              title: '📲 Nueva Transferencia BREB',
              message: `Se ha recibido una transferencia por $${message.payload.amount || ''} de ${message.payload.sender || 'Nequi'}`,
              type: 'success'
            });
          }
          break;

        case 'STAFF_CALL':
          // Llamado rápido entre personal: lo consume useStaffCall (vibración + sonido).
          window.dispatchEvent(new CustomEvent('staff_call', { detail: message.payload }));
          break;

        case 'STAFF_CALL_ACK':
          window.dispatchEvent(new CustomEvent('staff_call_ack', { detail: message.payload }));
          break;

        default:
          console.log('📬 [Mesero] Evento:', message.type);
      }
      
      if (onRawMessageRef.current) {
        onRawMessageRef.current(message);
      }
    };

    const handleOrderStatusUpdate = (order: unknown) => {
      console.log('🔄 [Mesero] Estado de orden actualizado:', order);

      const orderData = order as Order;
      if (orderData) {
        dispatch(orderUpdated(orderData));

        // Si la orden fue rechazada, notificar
        if (orderData.status === 'entregado' && orderData.payment_method) {
          if (onNotificationRef.current) {
            onNotificationRef.current({
              title: '❌ Pago Rechazado',
              message: `Mesa ${orderData.table_number} - Por favor reenviar comprobante`,
              type: 'warning',
              orderId: orderData.id,
            });
          }
          playNotificationSound();
        }

        // Si la orden fue aprobada, notificar
        if (orderData.status === 'pagado') {
          if (onNotificationRef.current) {
            onNotificationRef.current({
              title: '✅ Pago Aprobado',
              message: `Mesa ${orderData.table_number} - Pago verificado exitosamente`,
              type: 'success',
              orderId: orderData.id,
            });
          }
        }

        scheduleOrdersRefresh(orderData.id);
      }
    };

    const handleOrderUpdate = (order: unknown) => {
      console.log('📊 [Mesero] Orden actualizada:', order);

      if (order) {
        const orderData = order as Order;
        dispatch(orderUpdated(orderData));
        scheduleOrdersRefresh(orderData.id);
      }
    };

    const handleOrderPrintStatusUpdate = (order: unknown) => {
      const orderData = order as Order;
      if (!orderData) {
        return;
      }

      dispatch(orderUpdated(orderData));

      if (orderData.print_status === 'failed' && onNotificationRef.current) {
        onNotificationRef.current({
          title: '❌ Error de impresion',
          message: `Mesa ${orderData.table_number}: la comanda no se pudo imprimir`,
          type: 'warning',
          orderId: orderData.id,
        });
      }

      if (orderData.print_status === 'printed' && onNotificationRef.current) {
        onNotificationRef.current({
          title: '✅ Comanda impresa',
          message: `Mesa ${orderData.table_number}: impresion confirmada`,
          type: 'success',
          orderId: orderData.id,
        });
      }

      scheduleOrdersRefresh(orderData.id, { force: true, includeTeamOrders: true });
    };

    const playNotificationSound = () => {
      try {
        const audio = new Audio('/sounds/notification.mp3');
        audio.volume = 0.5;
        audio.play().catch(err =>
          console.warn('No se pudo reproducir sonido:', err)
        );
      } catch (error) {
        console.warn('Error al reproducir sonido:', error);
      }
    };

    const clearReconnectTimer = () => {
      if (reconnectTimeout.current) {
        clearTimeout(reconnectTimeout.current);
        reconnectTimeout.current = null;
      }
    };

    const connectWebSocket = () => {
      if (
        ws.current?.readyState === WebSocket.OPEN ||
        ws.current?.readyState === WebSocket.CONNECTING
      ) {
        return;
      }

      const currentRole = localStorage.getItem('user_role') || 'unknown';
      const currentUserID = localStorage.getItem('user_id') || userId;
      const token = localStorage.getItem('token') || '';
      if (!token) {
        console.log('⚠️ [Mesero] Token no encontrado. Omitiendo conexión WebSocket.');
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const wsUrl = `${protocol}://${window.location.host}/ws?token=${encodeURIComponent(token)}`;

      console.log(`🔌 [Mesero] Conectando WebSocket como ${currentRole} (${currentUserID})`);

      ws.current = new WebSocket(wsUrl);

      ws.current.onopen = () => {
        console.log('✅ [Mesero] WebSocket conectado exitosamente');
        reconnectAttempts.current = 0;
        clearReconnectTimer();

        // Sincroniza datos al reconectar por si se perdieron eventos mientras estuvo caído.
        scheduleOrdersRefresh(undefined, { force: true, includeTeamOrders: true });
        
        // Solicita sincronización de productos agotados
        if (ws.current?.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'REQUEST_SOLD_OUT_SYNC' }));
        }

        // Heartbeat
        heartbeatInterval.current = setInterval(() => {
          if (ws.current?.readyState === WebSocket.OPEN) {
            ws.current.send(JSON.stringify({ type: 'ping' }));
          }
        }, 30000);
      };

      ws.current.onmessage = (event) => {
        try {
          const message: WebSocketMessage = JSON.parse(event.data);
          console.log('📨 [Mesero] Mensaje recibido:', message);

          handleWebSocketMessage(message);
        } catch (error) {
          console.error('❌ [Mesero] Error al parsear mensaje:', error);
        }
      };

      ws.current.onerror = (error) => {
        console.error('❌ [Mesero] Error en WebSocket:', error);
      };

      ws.current.onclose = (event) => {
        console.log('👋 [Mesero] WebSocket desconectado');

        if (heartbeatInterval.current) {
          clearInterval(heartbeatInterval.current);
          heartbeatInterval.current = null;
        }

        ws.current = null;

        if (event.code === 1008) {
          shouldReconnect.current = false;
          sessionStorage.setItem('auth_error', 'Sesion revocada. Inicia sesion nuevamente.');
          dispatch(logout());
          window.location.assign('/login');
          return;
        }

        if (!shouldReconnect.current) {
          return;
        }

        const nextAttempt = reconnectAttempts.current + 1;
        reconnectAttempts.current = nextAttempt;
        const delayMs = Math.min(1000 * Math.pow(2, nextAttempt-1), 10000);

        console.log(`🔁 [Mesero] Reintentando WebSocket en ${delayMs}ms (intento ${nextAttempt})`);
        clearReconnectTimer();
        reconnectTimeout.current = setTimeout(() => {
          connectWebSocket();
        }, delayMs);
      };
    };

    connectWebSocket();

    // Respaldo HTTP para cuando el WebSocket está caído o pierde eventos.
    const refreshOrdersFallback = () => {
      dispatch(fetchMyOrders());
      dispatch(fetchActiveOrders({ teamOrders: true }));
    };
    fallbackRefreshInterval.current = setInterval(refreshOrdersFallback, 30000);
    window.addEventListener('online', refreshOrdersFallback);
    window.addEventListener('focus', refreshOrdersFallback);

    return () => {
      shouldReconnect.current = false;

      if (heartbeatInterval.current) {
        clearInterval(heartbeatInterval.current);
        heartbeatInterval.current = null;
      }

      clearReconnectTimer();

      if (refreshDebounce.current) {
        clearTimeout(refreshDebounce.current);
        refreshDebounce.current = null;
      }

      if (fallbackRefreshInterval.current) {
        clearInterval(fallbackRefreshInterval.current);
        fallbackRefreshInterval.current = null;
      }
      window.removeEventListener('online', refreshOrdersFallback);
      window.removeEventListener('focus', refreshOrdersFallback);

      lastRefreshByOrder.current = {};

      if (ws.current && ws.current.readyState !== WebSocket.CLOSED && ws.current.readyState !== WebSocket.CLOSING) {
        ws.current.close(1000, 'Component unmounted');
      }

      ws.current = null;
    };
  }, [dispatch]);

  const sendMessage = (type: string, payload: any) => {
    if (ws.current && ws.current.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type, payload }));
    } else {
      console.warn('⚠️ [Mesero] No se puede enviar mensaje, WebSocket no conectado');
    }
  };

  return { sendMessage };
};
