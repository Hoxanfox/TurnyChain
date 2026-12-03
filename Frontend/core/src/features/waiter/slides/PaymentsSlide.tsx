// =================================================================
// ARCHIVO: /src/features/waiter/slides/PaymentsSlide.tsx
// =================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { MdAttachMoney, MdClose, MdGridOn, MdRestaurantMenu } from 'react-icons/md';
import { fetchActiveOrders, fetchMyOrders } from '../../shared/orders/api/ordersSlice.ts';
import type { AppDispatch, RootState } from '../../../app/store';
import type { Order } from '../../../types/orders';
import { formatMoney } from '../../../utils/formatUtils.ts';

interface PaymentsSlideProps {
  onViewOrderDetails: (orderId: string) => void;
  onCheckout: (orderId: string, total: number, tableNumber: number) => void;
  onCheckoutGroup?: (ordersInfo: { id: string, total: number }[], total: number, tableNumber: number) => void;
  onSelectParentOrder?: (order: Order) => void;
}

const normalizeStatusForFilter = (status: string): 'entregado' | 'por_verificar' | 'pagado' | 'cancelado' | null => {
  if (status === 'entregado' || status === 'pendiente_aprobacion') return 'entregado';
  if (status === 'por_verificar') return 'por_verificar';
  if (status === 'pagado') return 'pagado';
  if (status === 'cancelado') return 'cancelado';
  return null;
};

const resolveGroupFilterStatus = (orders: Order[]): 'entregado' | 'por_verificar' | 'pagado' | 'cancelado' => {
  const statusPriority: Array<'entregado' | 'por_verificar' | 'pagado' | 'cancelado'> = [
    'entregado',
    'por_verificar',
    'pagado',
    'cancelado',
  ];

  const normalized = orders
    .map((order) => normalizeStatusForFilter(order.status))
    .filter((status): status is 'entregado' | 'por_verificar' | 'pagado' | 'cancelado' => Boolean(status));

  if (normalized.length === 0) {
    return 'entregado';
  }

  const unique = Array.from(new Set(normalized));
  if (unique.length === 1) {
    return unique[0];
  }

  return normalized.reduce((current, next) =>
    statusPriority.indexOf(next) < statusPriority.indexOf(current) ? next : current
  );
};

const PaymentsSlide: React.FC<PaymentsSlideProps> = ({
  onViewOrderDetails,
  onCheckout,
  onCheckoutGroup,
  onSelectParentOrder
}) => {
  const dispatch = useDispatch<AppDispatch>();
  const { myOrders, myOrdersStatus, activeOrders, status: activeOrdersStatus } = useSelector((state: RootState) => state.orders);
  const currentWaiterId = useSelector((state: RootState) => state.auth.user?.id);
  const [filterStatus, setFilterStatus] = useState<'entregado' | 'por_verificar' | 'pagado' | 'all' | 'cancelado'>('entregado');
  const [tableNumberFilter, setTableNumberFilter] = useState('');
  const [minimumAmountFilter, setMinimumAmountFilter] = useState('');
  const [maximumAmountFilter, setMaximumAmountFilter] = useState('');
  const [itemNameFilter, setItemNameFilter] = useState('');
  const [activeFilterPanel, setActiveFilterPanel] = useState<'table' | 'value' | 'item' | null>(null);

  useEffect(() => {
    if (myOrdersStatus === 'idle') {
      dispatch(fetchMyOrders());
    }
  }, [myOrdersStatus, dispatch]);

  useEffect(() => {
    if (activeOrdersStatus === 'idle') {
      dispatch(fetchActiveOrders({ teamOrders: true }));
    }
  }, [activeOrdersStatus, dispatch]);

  // Función para abrir el modal de checkout
  const handleOpenCheckout = (orderId: string, total: number, tableNumber: number) => {
    onCheckout(orderId, total, tableNumber);
  };

  const getDayKey = (value: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);

  // Filtrar por día actual usando zona horaria fija para evitar desfases UTC/local
  const myTodayOrders = useMemo(() => {
    const todayKey = getDayKey(new Date());
    return (myOrders || []).filter((order) => getDayKey(new Date(order.created_at)) === todayKey);
  }, [myOrders]);

  // Órdenes del equipo de hoy para completar grupos vinculados
  const teamTodayOrders = useMemo(() => {
    const todayKey = getDayKey(new Date());
    return (activeOrders || []).filter((order) => getDayKey(new Date(order.created_at)) === todayKey);
  }, [activeOrders]);

  // Construir contexto de grupo: mis órdenes + órdenes de compañeros vinculadas
  const groupContextOrders = useMemo(() => {
    const merged = new Map<string, Order>();
    myTodayOrders.forEach((order) => merged.set(order.id, order));

    const relevantIds = new Set<string>();
    myTodayOrders.forEach((order) => {
      relevantIds.add(order.id);
      if (order.parent_order_id) relevantIds.add(order.parent_order_id);
    });

    let changed = true;
    while (changed) {
      changed = false;
      teamTodayOrders.forEach((order) => {
        const parentId = order.parent_order_id || '';
        const isRelated = relevantIds.has(order.id) || (!!parentId && relevantIds.has(parentId));
        if (isRelated) {
          if (!relevantIds.has(order.id)) {
            relevantIds.add(order.id);
            changed = true;
          }
          if (parentId && !relevantIds.has(parentId)) {
            relevantIds.add(parentId);
            changed = true;
          }
        }
      });
    }

    teamTodayOrders.forEach((order) => {
      if (relevantIds.has(order.id)) {
        merged.set(order.id, order);
      }
    });

    return Array.from(merged.values());
  }, [myTodayOrders, teamTodayOrders]);

  const childCountMap = useMemo(() => {
    const map = new Map<string, number>();
    groupContextOrders.forEach((order) => {
      if (order.parent_order_id) {
        map.set(order.parent_order_id, (map.get(order.parent_order_id) || 0) + 1);
      }
    });
    return map;
  }, [groupContextOrders]);

  // Contadores
  const counts = useMemo(() => {
    return {
      // Por Cobrar: entregadas/pedientes sin pago y también entregadas con pago rechazado
      entregado: myTodayOrders.filter(o =>
        ((o.status === 'entregado' || o.status === 'pendiente_aprobacion') && !o.payment_method) ||
        (o.status === 'entregado' && o.payment_method)
      ).length,
      // En Verificación: solo las que están siendo verificadas por el cajero
      por_verificar: myTodayOrders.filter(o => o.status === 'por_verificar').length,
      pagado: myTodayOrders.filter(o => o.status === 'pagado').length,
      cancelado: myTodayOrders.filter(o => o.status === 'cancelado').length,
    };
  }, [myTodayOrders]);

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'entregado':
      case 'pendiente_aprobacion':
        return 'bg-green-100 text-green-800';
      case 'por_verificar':
        return 'bg-yellow-100 text-yellow-800 animate-pulse';
      case 'pagado':
        return 'bg-blue-100 text-blue-800';
      case 'cancelado':
        return 'bg-red-100 text-red-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const getPrintSemaphore = (order: Order) => {
    if (order.print_status === 'printed') {
      return {
        dotClass: 'bg-emerald-500',
        chipClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        label: 'Impresa',
      };
    }

    if (order.print_status === 'failed') {
      return {
        dotClass: 'bg-red-500',
        chipClass: 'bg-red-50 text-red-700 border-red-200',
        label: 'Fallo impresion',
      };
    }

    if (order.print_status === 'processing' || order.print_status === 'printing') {
      return {
        dotClass: 'bg-amber-500',
        chipClass: 'bg-amber-50 text-amber-700 border-amber-200',
        label: 'Imprimiendo',
      };
    }

    return {
      dotClass: 'bg-slate-400',
      chipClass: 'bg-slate-50 text-slate-700 border-slate-200',
      label: 'Pendiente impresion',
    };
  };

  const orderById = useMemo(() => {
    const map = new Map<string, Order>();
    groupContextOrders.forEach((order) => map.set(order.id, order));
    return map;
  }, [groupContextOrders]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, Order[]>();

    groupContextOrders.forEach((order) => {
      if (!order.parent_order_id) return;
      const list = map.get(order.parent_order_id) || [];
      list.push(order);
      map.set(order.parent_order_id, list);
    });

    map.forEach((children, parentId) => {
      children.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      map.set(parentId, children);
    });

    return map;
  }, [groupContextOrders]);

  const rootOrders = useMemo(() => {
    const getRootId = (order: Order): string => {
      let current: Order | undefined = order;
      const visited = new Set<string>();

      while (current?.parent_order_id && !visited.has(current.parent_order_id)) {
        visited.add(current.id);
        const parent = orderById.get(current.parent_order_id);
        if (!parent) break;
        current = parent;
      }

      return current?.id || order.id;
    };

    const rootIds = new Set<string>();
    myTodayOrders.forEach((order) => {
      rootIds.add(getRootId(order));
    });

    const roots = Array.from(rootIds)
      .map((id) => orderById.get(id))
      .filter((order): order is Order => Boolean(order))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    if (filterStatus === 'all') {
      return roots;
    }

    return roots.filter((rootOrder) => {
      const children = childrenByParent.get(rootOrder.id) || [];
      const groupOrders = [rootOrder, ...children];
      return resolveGroupFilterStatus(groupOrders) === filterStatus;
    });
  }, [myTodayOrders, orderById, filterStatus, childrenByParent]);

  const availableTableNumbers = useMemo(
    () => Array.from(new Set(rootOrders.map((order) => order.table_number))).sort((a, b) => a - b),
    [rootOrders]
  );

  const isAmountRangeInvalid = minimumAmountFilter !== ''
    && maximumAmountFilter !== ''
    && Number(minimumAmountFilter) > Number(maximumAmountFilter);

  const visibleRootOrders = useMemo(() => {
    if (isAmountRangeInvalid) return [];

    const minimumAmount = minimumAmountFilter === '' ? null : Number(minimumAmountFilter);
    const maximumAmount = maximumAmountFilter === '' ? null : Number(maximumAmountFilter);
    const normalizedItemFilter = itemNameFilter.trim().toLocaleLowerCase();

    return rootOrders.filter((order) => {
      if (tableNumberFilter && String(order.table_number) !== tableNumberFilter) return false;

      const children = childrenByParent.get(order.id) || [];
      const groupOrders = [order, ...children];
      const groupTotal = groupOrders.reduce((total, groupOrder) => total + groupOrder.total, 0);

      if (minimumAmount !== null && groupTotal < minimumAmount) return false;
      if (maximumAmount !== null && groupTotal > maximumAmount) return false;
      if (normalizedItemFilter && !groupOrders.some((groupOrder) =>
        groupOrder.items?.some((item) => item.menu_item_name.toLocaleLowerCase().includes(normalizedItemFilter))
      )) return false;

      return true;
    });
  }, [
    rootOrders,
    tableNumberFilter,
    minimumAmountFilter,
    maximumAmountFilter,
    itemNameFilter,
    childrenByParent,
    isAmountRangeInvalid,
  ]);
  const hasActivePaymentFilters = Boolean(
    tableNumberFilter || minimumAmountFilter || maximumAmountFilter || itemNameFilter.trim()
  );

  const handleStatusFilterClick = (status: 'entregado' | 'por_verificar' | 'pagado' | 'cancelado') => {
    setFilterStatus((current) => current === status ? 'all' : status);
    setTableNumberFilter('');
    setMinimumAmountFilter('');
    setMaximumAmountFilter('');
    setItemNameFilter('');
  };

  const toggleFilterPanel = (panel: 'table' | 'value' | 'item') => {
    setActiveFilterPanel((current) => current === panel ? null : panel);
  };

  const renderPaymentCard = (order: Order, isChild = false) => {
    const childCount = childCountMap.get(order.id) || 0;
    const isParentOrder = !order.parent_order_id;
    const isPorCobrar = order.status === 'entregado' || order.status === 'pendiente_aprobacion';
    const statusLabel = order.status === 'pendiente_aprobacion' ? 'por_cobrar' : order.status;
    const isColleagueOrder = !!currentWaiterId && order.waiter_id !== currentWaiterId;
    const printSemaphore = getPrintSemaphore(order);

    return (
      <div
        key={order.id}
        className={`rounded-lg shadow-md overflow-hidden border-2 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.995] ${
          order.status === 'cancelado'
            ? 'border-red-300 hover:border-red-400'
            : 'border-gray-200 hover:border-amber-400'
        } ${isChild ? 'border-dashed' : ''} ${isColleagueOrder ? 'bg-amber-50/70' : 'bg-white'}`}
      >
        {order.status === 'cancelado' && (
          <div className="bg-red-500 text-white text-xs font-bold text-center py-1">
            ❌ ORDEN CANCELADA
          </div>
        )}
        {/* Header de la orden */}
        <div className={`p-3 border-b ${
          isPorCobrar
            ? 'bg-gradient-to-r from-red-100 to-rose-100'
            : order.status === 'por_verificar'
            ? 'bg-gradient-to-r from-yellow-100 to-amber-100'
            : order.status === 'pagado'
            ? 'bg-gradient-to-r from-green-100 to-emerald-100'
            : isColleagueOrder
            ? 'bg-gradient-to-r from-amber-50 to-orange-50'
            : 'bg-gradient-to-r from-amber-50 to-orange-50'
        }`}>
          <div className="flex justify-between items-start">
            <div>
              <h3 className="font-bold text-lg text-gray-800">Mesa {order.table_number}{isChild ? ' • Adicional' : ''}</h3>
              {isColleagueOrder && (
                <p className="text-[11px] font-semibold text-amber-700 mt-0.5">Comanda de compañero</p>
              )}
              <p className="text-xs text-gray-600">
                {new Date(order.created_at).toLocaleTimeString('es-ES', {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </p>
              <p className="text-xs text-gray-500 font-mono mt-1">
                ID: {order.id.substring(0, 8)}...
              </p>
              {(order.parent_order_id || childCount > 0) && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {order.parent_order_id && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onViewOrderDetails(order.parent_order_id as string);
                      }}
                      className="px-2 py-0.5 rounded text-[11px] bg-amber-100 text-amber-900 font-semibold hover:bg-amber-200 transition-colors"
                      title="Ver detalle de la comanda padre"
                    >
                      ↳ Adicional de {order.parent_order_id.substring(0, 8).toUpperCase()}
                    </button>
                  )}
                  {childCount > 0 && (
                    <span className="px-2 py-0.5 rounded text-[11px] bg-emerald-100 text-emerald-800 font-semibold">
                      🔗 {childCount} comanda(s) adicional(es)
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="text-right">
              {!isColleagueOrder && (
                <p className="text-2xl font-bold text-amber-800">{formatMoney(order.total)}</p>
              )}
              <div className="flex flex-col items-end gap-1">
                <span className={`text-xs font-semibold px-2 py-1 rounded-full ${getStatusBadgeClass(order.status)}`}>
                  {order.status === 'por_verificar' && '⏳ '}
                  {statusLabel}
                </span>
                <span className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full border font-semibold ${printSemaphore.chipClass}`}>
                  <span className={`h-2.5 w-2.5 rounded-full ${printSemaphore.dotClass}`} />
                  {printSemaphore.label}
                </span>
                {(order.status === 'entregado' && order.payment_method) && (
                  <span className="text-xs bg-orange-100 text-orange-700 px-2 py-1 rounded-full font-bold">
                    🔄 Pago Rechazado
                  </span>
                )}
                {(isPorCobrar && !order.payment_method) && (
                  <span className="text-xs bg-red-100 text-red-700 px-2 py-1 rounded-full font-bold">
                    ⚠️ Sin Cobrar
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Resumen de items */}
        <div className="p-3 bg-gray-50 border-b">
          <p className="text-xs text-gray-600 font-semibold mb-1">Resumen de la orden:</p>
          {/* Mostrar nombre del cliente si es para llevar y existe */}
          {order.order_type === 'llevar' && order.customer_name && (
            <div className="mb-2 text-xs text-green-700 font-bold">
              🧑 Cliente: {order.customer_name}
            </div>
          )}
          {/* Nota adicional si existe delivery_notes */}
          {order.delivery_notes && (
            <div className="mb-2 text-xs text-amber-800 font-bold">
              📝 Nota: {order.delivery_notes}
            </div>
          )}
          <div className="space-y-1">
            {(order.items || []).slice(0, 3).map((item, idx) => (
              <div key={idx} className="flex justify-between text-xs text-gray-700">
                <span>{item.quantity}x {item.menu_item_name}</span>
                <span className="font-semibold">{formatMoney(item.quantity * item.price_at_order)}</span>
              </div>
            ))}
            {(order.items?.length || 0) > 3 && (
              <p className="text-xs text-gray-500 italic">+ {(order.items?.length || 0) - 3} items más...</p>
            )}
          </div>
        </div>

        {/* Info de pago */}
        {order.payment_method && (
          <div className="p-3 bg-blue-50 border-b">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-xl">
                {order.payment_method === 'transferencia' ? '📱' : order.payment_method === 'mixto' ? '🔀' : '💵'}
              </span>
              <span className="font-semibold text-gray-700">
                {order.payment_method === 'transferencia' ? 'Transferencia' : order.payment_method === 'mixto' ? 'Mixto' : 'Efectivo'}
              </span>
              {order.payment_proof_path && (
                <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">
                  ✓ Con comprobante
                </span>
              )}
            </div>
          </div>
        )}

        {/* Acciones */}
        <div className="p-3 flex gap-2">
          <button
            onClick={() => onViewOrderDetails(order.id)}
            className="flex-1 py-2 px-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-colors font-medium text-sm"
          >
            👁️ Ver Detalles
          </button>

          {/* Botón para cobrar órdenes entregadas sin método de pago */}
          {isPorCobrar && !order.payment_method && (
            <button
              onClick={() => handleOpenCheckout(order.id, order.total, order.table_number)}
              className="flex-1 py-2 px-3 bg-gradient-to-r from-green-600 to-green-700 text-white rounded-lg hover:from-green-700 hover:to-green-800 transition-all font-bold text-sm shadow-md"
            >
              💳 Cobrar
            </button>
          )}

          {/* Botón para reintentar pago en órdenes por verificar O entregadas con método de pago */}
          {(order.status === 'por_verificar' || (order.status === 'entregado' && order.payment_method)) && (
            <button
              onClick={() => handleOpenCheckout(order.id, order.total, order.table_number)}
              className="flex-1 py-2 px-3 bg-gradient-to-r from-orange-600 to-orange-700 text-white rounded-lg hover:from-orange-700 hover:to-orange-800 transition-all font-bold text-sm shadow-md"
            >
              🔄 Reintentar Pago
            </button>
          )}

          {/* Indicador visual para órdenes pagadas */}
          {order.status === 'pagado' && (
            <div className="flex-1 py-2 px-3 bg-blue-100 text-blue-800 rounded-lg text-center font-medium text-sm">
              ✅ Pagado
            </div>
          )}

          {/* Indicador visual para órdenes canceladas */}
          {order.status === 'cancelado' && (
            <div className="flex-1 py-2 px-3 bg-red-100 text-red-800 rounded-lg text-center font-medium text-sm">
              ❌ Cancelada
            </div>
          )}
        </div>

        {onSelectParentOrder && isParentOrder && order.status !== 'cancelado' && (
          <div className="px-3 pb-3">
            <button
              onClick={() => onSelectParentOrder(order)}
              className="w-full py-2 px-3 bg-gradient-to-r from-emerald-600 to-emerald-700 text-white rounded-lg hover:from-emerald-700 hover:to-emerald-800 transition-all font-bold text-sm shadow-md"
            >
              ➕ Adicionar a esta comanda
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="h-full bg-gradient-to-br from-amber-50 to-orange-50 flex flex-col overflow-hidden">
      {/* Header - Fijo */}
      <div className="flex-shrink-0 bg-white shadow-md p-4 border-b-4 border-amber-500">
        {/* Estadísticas rápidas */}
        <div className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => handleStatusFilterClick('entregado')}
            aria-pressed={filterStatus === 'entregado'}
            aria-label={filterStatus === 'entregado'
              ? `Quitar filtro de cobrar y mostrar todos los estados: ${counts.entregado}`
              : `Filtrar comandas para cobrar: ${counts.entregado}`}
            className={`min-h-16 w-full rounded-lg border border-green-200 bg-green-50 p-2 text-center transition-colors hover:border-green-400 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700 ${
              filterStatus === 'entregado' ? 'border-green-500 ring-2 ring-green-200' : ''
            }`}
          >
            <p className="text-xs text-green-600 font-medium">Cobrar</p>
            <p className="text-xl font-bold text-green-700">{counts.entregado}</p>
          </button>
          <button
            type="button"
            onClick={() => handleStatusFilterClick('por_verificar')}
            aria-pressed={filterStatus === 'por_verificar'}
            aria-label={filterStatus === 'por_verificar'
              ? `Quitar filtro de verificación y mostrar todos los estados: ${counts.por_verificar}`
              : `Filtrar comandas en verificación: ${counts.por_verificar}`}
            className={`min-h-16 w-full rounded-lg border border-yellow-200 bg-yellow-50 p-2 text-center transition-colors hover:border-yellow-400 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-700 ${
              filterStatus === 'por_verificar' ? 'border-yellow-500 ring-2 ring-yellow-200' : ''
            }`}
          >
            <p className="text-xs text-yellow-600 font-medium">Verificación</p>
            <p className="text-xl font-bold text-yellow-700">{counts.por_verificar}</p>
          </button>
          <button
            type="button"
            onClick={() => handleStatusFilterClick('pagado')}
            aria-pressed={filterStatus === 'pagado'}
            aria-label={filterStatus === 'pagado'
              ? `Quitar filtro de pagadas y mostrar todos los estados: ${counts.pagado}`
              : `Filtrar comandas pagadas: ${counts.pagado}`}
            className={`min-h-16 w-full rounded-lg border border-blue-200 bg-blue-50 p-2 text-center transition-colors hover:border-blue-400 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
              filterStatus === 'pagado' ? 'border-blue-500 ring-2 ring-blue-200' : ''
            }`}
          >
            <p className="text-xs text-blue-600 font-medium">Pagadas</p>
            <p className="text-xl font-bold text-blue-700">{counts.pagado}</p>
          </button>
          <button
            type="button"
            onClick={() => handleStatusFilterClick('cancelado')}
            aria-pressed={filterStatus === 'cancelado'}
            aria-label={filterStatus === 'cancelado'
              ? `Quitar filtro de canceladas y mostrar todos los estados: ${counts.cancelado}`
              : `Filtrar comandas canceladas: ${counts.cancelado}`}
            className={`min-h-16 w-full rounded-lg border border-red-200 bg-red-50 p-2 text-center transition-colors hover:border-red-400 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 ${
              filterStatus === 'cancelado' ? 'border-red-500 ring-2 ring-red-200' : ''
            }`}
          >
            <p className="text-xs text-red-600 font-medium">Canceladas</p>
            <p className="text-xl font-bold text-red-700">{counts.cancelado}</p>
          </button>
        </div>
      </div>

      {/* Lista de órdenes */}
      <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
        <div className="sticky top-0 z-20 -mx-4 -mt-4 mb-3 border-b border-amber-200 bg-gradient-to-r from-amber-50/95 to-orange-50/95 px-4 pb-3 pt-3 backdrop-blur">
          <div className="rounded-xl border border-amber-200 bg-white p-3 shadow-sm">
            <p className="mb-2 hidden text-xs font-bold uppercase tracking-wide text-amber-900 lg:block">
              Filtros de comandas
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => toggleFilterPanel('table')}
                aria-label="Filtrar por mesa"
                aria-expanded={activeFilterPanel === 'table'}
                aria-controls="payments-extra-filter-panel"
                title="Filtrar por mesa"
                className={`relative inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 lg:px-3 ${
                  activeFilterPanel === 'table' || tableNumberFilter
                    ? 'bg-amber-100 text-amber-900'
                    : 'text-amber-800 hover:bg-amber-50'
                }`}
              >
                <MdGridOn aria-hidden="true" focusable="false" className="text-lg" />
                <span className="hidden lg:inline">Mesa</span>
              </button>
              <button
                type="button"
                onClick={() => toggleFilterPanel('value')}
                aria-label="Filtrar por valor"
                aria-expanded={activeFilterPanel === 'value'}
                aria-controls="payments-extra-filter-panel"
                title="Filtrar por valor"
                className={`relative inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 lg:px-3 ${
                  activeFilterPanel === 'value' || minimumAmountFilter || maximumAmountFilter
                    ? 'bg-amber-100 text-amber-900'
                    : 'text-amber-800 hover:bg-amber-50'
                }`}
              >
                <MdAttachMoney aria-hidden="true" focusable="false" className="text-lg" />
                <span className="hidden lg:inline">Valor</span>
              </button>
              <button
                type="button"
                onClick={() => toggleFilterPanel('item')}
                aria-label="Filtrar por producto"
                aria-expanded={activeFilterPanel === 'item'}
                aria-controls="payments-extra-filter-panel"
                title="Filtrar por producto"
                className={`relative inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 lg:px-3 ${
                  activeFilterPanel === 'item' || itemNameFilter.trim()
                    ? 'bg-amber-100 text-amber-900'
                    : 'text-amber-800 hover:bg-amber-50'
                }`}
              >
                <MdRestaurantMenu aria-hidden="true" focusable="false" className="text-lg" />
                <span className="hidden lg:inline">Ítems</span>
              </button>
            </div>

            {activeFilterPanel && (
              <div
                id="payments-extra-filter-panel"
                className={`mt-2 flex w-full flex-wrap items-end gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-2 ${
                  activeFilterPanel === 'value' ? 'max-w-xl' : activeFilterPanel === 'item' ? 'max-w-md' : 'max-w-xs'
                }`}
              >
                <p className="hidden basis-full text-xs font-semibold text-amber-900 lg:block">
                  {activeFilterPanel === 'table'
                    ? 'Mesa'
                    : activeFilterPanel === 'value'
                      ? 'Rango de valor'
                      : 'Producto'}
                </p>
                {activeFilterPanel === 'table' && (
                  <div className="min-w-40 flex-1">
                    <label htmlFor="payments-table-filter" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                      Número de mesa
                    </label>
                    <select
                      id="payments-table-filter"
                      value={tableNumberFilter}
                      onChange={(event) => setTableNumberFilter(event.target.value)}
                      disabled={availableTableNumbers.length === 0}
                      className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:cursor-not-allowed disabled:bg-gray-100"
                    >
                      <option value="">Todas las mesas</option>
                      {availableTableNumbers.map((tableNumber) => (
                        <option key={tableNumber} value={tableNumber}>
                          Mesa {tableNumber}
                        </option>
                      ))}
                    </select>
                    {tableNumberFilter && (
                      <button
                        type="button"
                        onClick={() => setTableNumberFilter('')}
                        aria-label="Limpiar filtro de mesa"
                        title="Limpiar filtro de mesa"
                        className="mt-1 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
                      >
                        <MdClose aria-hidden="true" focusable="false" />
                      </button>
                    )}
                  </div>
                )}

                {activeFilterPanel === 'value' && (
                  <>
                    <div className="min-w-32 flex-1">
                      <label htmlFor="payments-minimum-amount" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                        Valor mínimo
                      </label>
                      <input
                        id="payments-minimum-amount"
                        type="number"
                        min="0"
                        step="1"
                        inputMode="numeric"
                        value={minimumAmountFilter}
                        onChange={(event) => setMinimumAmountFilter(event.target.value)}
                        placeholder="Desde"
                        className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                      />
                    </div>
                    <div className="min-w-32 flex-1">
                      <label htmlFor="payments-maximum-amount" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                        Valor máximo
                      </label>
                      <input
                        id="payments-maximum-amount"
                        type="number"
                        min="0"
                        step="1"
                        inputMode="numeric"
                        value={maximumAmountFilter}
                        onChange={(event) => setMaximumAmountFilter(event.target.value)}
                        placeholder="Hasta"
                        className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                      />
                    </div>
                    {(minimumAmountFilter || maximumAmountFilter) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMinimumAmountFilter('');
                          setMaximumAmountFilter('');
                        }}
                        aria-label="Limpiar filtro por valor"
                        title="Limpiar filtro por valor"
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
                      >
                        <MdClose aria-hidden="true" focusable="false" />
                      </button>
                    )}
                    {isAmountRangeInvalid && (
                      <p role="alert" className="basis-full text-sm font-medium text-red-700">
                        El valor mínimo no puede superar el máximo.
                      </p>
                    )}
                  </>
                )}

                {activeFilterPanel === 'item' && (
                  <div className="min-w-48 flex-1">
                    <label htmlFor="payments-item-filter" className="sr-only lg:not-sr-only lg:mb-1 lg:block lg:text-xs lg:font-semibold lg:text-amber-900">
                      Buscar producto
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="payments-item-filter"
                        type="search"
                        value={itemNameFilter}
                        onChange={(event) => setItemNameFilter(event.target.value)}
                        placeholder="Nombre del producto"
                        className="min-h-11 min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 text-sm text-gray-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                      />
                      {itemNameFilter && (
                        <button
                          type="button"
                          onClick={() => setItemNameFilter('')}
                          aria-label="Limpiar filtro por producto"
                          title="Limpiar filtro por producto"
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
                        >
                          <MdClose aria-hidden="true" focusable="false" />
                        </button>
                      )}
                </div>
              </div>
            )}
          </div>
        )}
          </div>
        </div>

        {myOrdersStatus === 'loading' && (
          <div className="text-center py-8">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-amber-700 border-t-transparent"></div>
            <p className="mt-2 text-gray-600">Cargando órdenes...</p>
          </div>
        )}

        {myOrdersStatus === 'succeeded' && visibleRootOrders.length === 0 && (
          <div className="text-center py-8">
            <div className="text-6xl mb-3">📭</div>
            <p className="text-gray-600">
              {hasActivePaymentFilters
                ? 'No hay órdenes que coincidan con los filtros.'
                : filterStatus === 'all'
                  ? 'No hay órdenes.'
                  : `No hay órdenes con estado "${filterStatus}".`}
            </p>
          </div>
        )}

        {visibleRootOrders.map((parentOrder) => {
          const children = childrenByParent.get(parentOrder.id) || [];
          const groupOrders = [parentOrder, ...children];
          const payableOrders = groupOrders.filter(
            (order) => ((order.status === 'entregado' || order.status === 'pendiente_aprobacion') && !order.payment_method) || (order.status === 'entregado' && !!order.payment_method)
          );
          const payableGroupTotal = payableOrders.reduce((sum, current) => sum + current.total, 0);

          if (children.length === 0) {
            return renderPaymentCard(parentOrder);
          }

          return (
            <div key={parentOrder.id} className="group bg-slate-100 border border-slate-300 rounded-xl p-2.5 space-y-2 transition-all duration-200 hover:shadow-lg hover:border-amber-300">
              <div className="px-1 flex items-center justify-between transition-colors duration-200 group-hover:text-amber-900">
                <p className="text-xs font-semibold text-slate-700">Grupo de comandas enlazadas</p>
                <p className="text-xs font-bold text-slate-900">Total a cobrar: {formatMoney(payableGroupTotal)}</p>
              </div>

              {onCheckoutGroup && payableOrders.length > 0 && (
                <button
                  onClick={() => onCheckoutGroup(payableOrders.map(o => ({ id: o.id, total: o.total })), payableGroupTotal, parentOrder.table_number)}
                  className="w-full py-2 px-3 bg-gradient-to-r from-amber-700 to-amber-800 text-white rounded-lg hover:from-amber-800 hover:to-amber-900 transition-all font-bold text-sm shadow-md"
                >
                  {payableOrders.length > 1 ? '💳 Cobro Global del Grupo' : '💳 Cobrar Comanda Pendiente del Grupo'}
                </button>
              )}

              {renderPaymentCard(parentOrder)}

              <div className="pl-4 border-l-2 border-slate-300 space-y-2">
                {children.map((child) => (
                  <div key={child.id} className="relative transition-transform duration-200 hover:translate-x-1">
                    <div className="absolute -left-4 top-7 w-4 border-t-2 border-slate-300 transition-colors duration-200 group-hover:border-amber-300" />
                    {renderPaymentCard(child, true)}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

    </div>
  );
};

export default PaymentsSlide;

