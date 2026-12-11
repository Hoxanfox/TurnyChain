// =================================================================
// ARCHIVO: /src/hooks/useCashierWebSocket.ts
// Hook personalizado para el Cajero con notificaciones en tiempo real
// =================================================================
import { useEffect, useRef } from 'react';
import { useDispatch } from 'react-redux';
import { stockUpdated } from '../features/admin/components/menu/api/menuSlice.ts';
import { orderUpdated, fetchActiveOrders } from '../features/shared/orders/api/ordersSlice';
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
}

export const useCashierWebSocket = (
  onNotification?: (options: NotificationOptions) => void,
  onMessage?: (message: WebSocketMessage) => void
) => {
  const dispatch = useDispatch<AppDispatch>();
  const ws = useRef<WebSocket | null>(null);
  const heartbeatInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttempts = useRef(0);
  const shouldReconnect = useRef(true);
  const refreshDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onNotificationRef = useRef(onNotification);

  const onMessageRef = useRef(onMessage);

  useEffect(() => {
    onNotificationRef.current = onNotification;
  }, [onNotification]);

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  useEffect(() => {
    // Solo conectar si es cajero
    const userRole = localStorage.getItem('user_role')?.toLowerCase();
    if (userRole !== 'cajero') {
      console.log('⚠️ useCashierWebSocket: Usuario no es cajero, omitiendo conexión');
      return;
    }

    shouldReconnect.current = true;
    const userId = localStorage.getItem('user_id') || 'unknown';

    const scheduleActiveOrdersRefresh = (options?: { force?: boolean }) => {
      const force = options?.force === true;

      if (refreshDebounce.current) {
        clearTimeout(refreshDebounce.current);
      }

      refreshDebounce.current = setTimeout(() => {
        dispatch(fetchActiveOrders());
      }, force ? 120 : 250);
    };

    const handleWebSocketMessage = (message: WebSocketMessage) => {
      if (onMessageRef.current) {
        onMessageRef.current(message);
      }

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

      if (message.type === 'DAY_RESET') {
        // Reinicio automático del día de trabajo: se borraron las reservas de
        // items del día anterior; se refrescan existencias y se vacían comandas.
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
        return;
      }

      switch (message.type) {
        case 'PAYMENT_VERIFICATION_PENDING':
          handlePaymentVerificationPending(message.payload);
          break;

        case 'ORDER_READY_FOR_PAYMENT':
          handleOrderReadyForPayment(message.payload);
          break;

        case 'ORDER_UPDATED':
          handleOrderUpdate(message.payload);
          break;

        case 'ORDER_STATUS_UPDATED':
          handleOrderStatusUpdate(message.payload);
          break;

        case 'ORDER_PRINT_STATUS_UPDATED':
          handleOrderPrintStatusUpdate(message.payload);
          break;

        case 'NEW_PENDING_ORDER':
          console.log('🆕 [Cajero] Nueva orden pendiente:', message.payload);
          if (message.payload) {
            dispatch(orderUpdated(message.payload as Order));
          }
          break;

        case 'BREB_TRANSFER_RECEIVED':
          console.log('📲 [Cajero] Nueva transferencia recibida:', message.payload);
          playNotificationSound();
          if (onNotificationRef.current) {
            onNotificationRef.current({
              title: '📲 Nueva Transferencia BREB',
              message: `Se ha recibido una transferencia por $${message.payload.amount || ''} de ${message.payload.sender || 'Nequi'}`,
              type: 'success'
            });
          }
          break;

        case 'setting_updated':
          console.log('⚙️ [Cajero] Configuración actualizada:', message.payload);
          // Emitir un evento global para que componentes como el LayoutEditor puedan reaccionar
          window.dispatchEvent(new MessageEvent('ws_setting_updated', {
            data: JSON.stringify(message)
          }));
          break;

        case 'INVENTORY_STOCK_UPDATED':
          window.dispatchEvent(new CustomEvent('inventory_stock_updated', {
            detail: message.payload
          }));
          break;

        case 'ATTENDANCE_UPDATED':
          // CashierDashboard reenvía este evento a los componentes de asistencias.
          break;

        case 'STAFF_CALL':
          // Llamado rápido entre personal: lo consume useStaffCall (vibración + sonido).
          window.dispatchEvent(new CustomEvent('staff_call', { detail: message.payload }));
          break;

        case 'STAFF_CALL_ACK':
          window.dispatchEvent(new CustomEvent('staff_call_ack', { detail: message.payload }));
          break;

        default:
          console.log('📬 [Cajero] Evento no manejado:', message.type);
      }
    };

    const handlePaymentVerificationPending = (payload: unknown) => {
      console.log('🔔 [Cajero] Nueva verificación de pago:', payload);

      const data = payload as { order?: Order; table_number?: number; method?: string; total?: number; action?: string };
      const order = data.order;
      if (order) {
        // Actualizar Redux
        dispatch(orderUpdated(order as Order));

        // Notificación visual
        if (onNotificationRef.current) {
          const isResubmit = data.action === 'resubmitted';
          onNotificationRef.current({
            title: isResubmit ? '🔄 Pago Reenviado' : '🔔 Nueva Verificación de Pago',
            message: `Mesa ${data.table_number} - ${data.method} ($${data.total})`,
            type: 'info'
          });
        }

        // Reproducir sonido
        playNotificationSound();

        // Recargar órdenes para asegurar sincronización
        scheduleActiveOrdersRefresh();
      }
    };

    const handleOrderReadyForPayment = (payload: unknown) => {
      console.log('💰 [Cajero] Orden lista para cobrar:', payload);

      const data = payload as { order?: Order; table_number?: number; total?: number };
      const order = data.order;
      if (order) {
        dispatch(orderUpdated(order as Order));

        if (onNotificationRef.current) {
          onNotificationRef.current({
            title: '💰 Orden Lista para Cobrar',
            message: `Mesa ${data.table_number} - $${data.total}`,
            type: 'success'
          });
        }

        scheduleActiveOrdersRefresh();
      }
    };

    const handleOrderUpdate = (order: unknown) => {
      console.log('📊 [Cajero] Orden actualizada:', order);

      if (order) {
        dispatch(orderUpdated(order as Order));
        scheduleActiveOrdersRefresh();
      }
    };

    const handleOrderStatusUpdate = (order: unknown) => {
      console.log('🔄 [Cajero] Estado actualizado:', order);

      const orderData = order as Order;
      if (orderData) {
        dispatch(orderUpdated(orderData));

        // Notificar si la orden fue pagada
        if (orderData.status === 'pagado') {
          if (onNotificationRef.current) {
            onNotificationRef.current({
              title: '✅ Pago Verificado',
              message: `Mesa ${orderData.table_number} - Pago aprobado`,
              type: 'success'
            });
          }
        }

        scheduleActiveOrdersRefresh();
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
          title: '⚠️ Impresion fallida',
          message: `Mesa ${orderData.table_number}: la comanda no se imprimio`,
          type: 'warning'
        });
      }

      scheduleActiveOrdersRefresh();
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
        console.log('⚠️ [Cajero] Token no encontrado. Omitiendo conexión WebSocket.');
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const wsUrl = `${protocol}://${window.location.host}/ws?token=${encodeURIComponent(token)}`;

      console.log(`🔌 [Cajero] Conectando WebSocket como ${currentRole} (${currentUserID})`);

      ws.current = new WebSocket(wsUrl);

      ws.current.onopen = () => {
        console.log('✅ [Cajero] WebSocket conectado exitosamente');
        reconnectAttempts.current = 0;
        clearReconnectTimer();

        // Sincroniza datos al reconectar por si se perdieron eventos.
        scheduleActiveOrdersRefresh({ force: true });

        // Heartbeat
        if (heartbeatInterval.current) {
          clearInterval(heartbeatInterval.current);
        }
        heartbeatInterval.current = setInterval(() => {
          if (ws.current?.readyState === WebSocket.OPEN) {
            ws.current.send(JSON.stringify({ type: 'ping' }));
          }
        }, 30000);
      };

      ws.current.onmessage = (event) => {
        try {
          const message: WebSocketMessage = JSON.parse(event.data);
          console.log('📨 [Cajero] Mensaje recibido:', message);

          handleWebSocketMessage(message);
        } catch (error) {
          console.error('❌ [Cajero] Error al parsear mensaje:', error);
        }
      };

      ws.current.onerror = (error) => {
        console.error('❌ [Cajero] Error en WebSocket:', error);
      };

      ws.current.onclose = (event) => {
        console.log('👋 [Cajero] WebSocket desconectado');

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
        const delayMs = Math.min(1000 * Math.pow(2, nextAttempt - 1), 10000);

        console.log(`🔁 [Cajero] Reintentando WebSocket en ${delayMs}ms (intento ${nextAttempt})`);
        clearReconnectTimer();
        reconnectTimeout.current = setTimeout(() => {
          connectWebSocket();
        }, delayMs);
      };
    };

    connectWebSocket();

    return () => {
      console.log('🧹 [Cajero] Limpiando WebSocket...');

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

      if (ws.current && ws.current.readyState !== WebSocket.CLOSED && ws.current.readyState !== WebSocket.CLOSING) {
        ws.current.close(1000, 'Component unmounted');
      }

      ws.current = null;

      reconnectAttempts.current = 0;
    };
  }, [dispatch]);

  return ws.current;
};
