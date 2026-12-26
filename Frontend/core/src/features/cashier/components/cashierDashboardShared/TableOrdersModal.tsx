import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MdListAlt, MdAttachMoney, MdWarning, MdCheckCircle, MdCancel } from 'react-icons/md';
import type { Order } from '../../../../types/orders';
import OrderGridView from '../../../shared/orders/components/OrderGridView';
import { QuickProofView } from './QuickProofView';
import { formatMoney } from '../../../../utils/formatUtils';
import { FailedPrintModal } from './FailedPrintModal';

// Iconos estáticos de los filtros del gestor de mesas
// (a nivel de módulo, fuera del render: regla rendering-hoist-jsx de vercel-react-best-practices)
const FILTER_TAB_ICONS: Record<string, React.ReactNode> = {
  all: <MdListAlt size={22} />,
  to_collect: <MdAttachMoney size={22} />,
  pending: <MdWarning size={22} />,
  paid: <MdCheckCircle size={22} />,
  cancelled: <MdCancel size={22} />,
};

interface ProofModalState {
  order: Order;
  relatedOrders?: Order[];
}

interface TableOrdersModalProps {
  isOpen: boolean;
  onClose: () => void;
  tableNumber: number | null;
  orders: Order[];
  onStatusChange: (orderId: string, status: string) => void;
  onConfirmPayment: (orderId: string) => void;
  onRejectPayment: (orderId: string) => void;
  onViewDetail: (orderId: string) => void;
  onPrintCommand?: (orderId: string) => void;
  onPrintFullCommand?: (orderId: string) => void;
  onPreviewTickets?: (orderId: string) => void;
  onOpenCheckout: (orderId: string, total: number, tableNumber: number) => void;
  onOpenCheckoutGroup: (ordersInfo: { id: string, total: number }[], total: number, tableNumber: number) => void;
  onCancelOrder: (orderId: string) => void;
  onRetryPrint: (orderId: string) => void;
  highlightOrderId?: string | null;
}

export const TableOrdersModal: React.FC<TableOrdersModalProps> = ({
  isOpen,
  onClose,
  tableNumber,
  orders,
  onStatusChange,
  onConfirmPayment,
  onRejectPayment,
  onViewDetail,
  onOpenCheckout,
  onOpenCheckoutGroup,
  onCancelOrder,
  highlightOrderId = null,
}) => {
  const isPorCobrarStatus = (status: string) => status === 'entregado' || status === 'pendiente_aprobacion';
  const isPayableStatus = (status: string) => status === 'por_verificar' || isPorCobrarStatus(status);

  const handleCancelOrder = (orderId: string) => {
    if (!window.confirm('¿Seguro que deseas cancelar esta orden? Esta acción no se puede deshacer fácilmente.')) {
      return;
    }
    onCancelOrder(orderId);
  };

  const [selectedProofOrder, setSelectedProofOrder] = useState<ProofModalState | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'to_collect' | 'pending' | 'paid' | 'cancelled'>('to_collect');
  const [retryPrintOrder, setRetryPrintOrder] = useState<Order | null>(null);

  const [page, setPage] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const suppressClickRef = useRef(false);

  // El carrusel de 2 columnas x 1 fila solo aplica en tablet/escritorio (>= 640px);
  // el movil conserva el listado vertical de siempre.
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 640px)').matches : false
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 640px)');
    const handleChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  // Escritorio (>= 1024px): 3 columnas x 1 fila. Tablet: 2 columnas x 1 fila.
  const [isWide, setIsWide] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : false
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleChange = (event: MediaQueryListEvent) => setIsWide(event.matches);
    setIsWide(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const orderMatchesTab = (order: Order) => {
    if (filterTab === 'all') return true;
    if (filterTab === 'to_collect') return isPorCobrarStatus(order.status);
    if (filterTab === 'pending') return order.status === 'por_verificar';
    if (filterTab === 'paid') return order.status === 'pagado';
    if (filterTab === 'cancelled') return order.status === 'cancelado';
    return true;
  };

  const groupMatchesTab = (members: Order[]) => {
    if (filterTab === 'all') return true;
    return members.some((member) => orderMatchesTab(member));
  };

  // Filtrar órdenes individuales para contador/vistas simples
  const filteredOrders = orders.filter(orderMatchesTab);

  // Calcular estadísticas
  const toCollectCount = orders.filter(o => isPorCobrarStatus(o.status)).length;
  const pendingCount = orders.filter(o => o.status === 'por_verificar').length;
  const paidCount = orders.filter(o => o.status === 'pagado').length;
  const cancelledCount = orders.filter(o => o.status === 'cancelado').length;
  const childCountMap = orders.reduce((acc, order) => {
    if (!order.parent_order_id) return acc;
    acc[order.parent_order_id] = (acc[order.parent_order_id] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const groupedFilteredOrders = useMemo(() => {
    const orderById = new Map<string, Order>();
    orders.forEach((order) => orderById.set(order.id, order));

    const childrenByParent = new Map<string, Order[]>();
    orders.forEach((order) => {
      if (!order.parent_order_id || !orderById.has(order.parent_order_id)) return;
      const list = childrenByParent.get(order.parent_order_id) || [];
      list.push(order);
      childrenByParent.set(order.parent_order_id, list);
    });

    childrenByParent.forEach((children, parentId) => {
      children.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      childrenByParent.set(parentId, children);
    });

    const roots = orders
      .filter((order) => !order.parent_order_id || !orderById.has(order.parent_order_id))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return roots.map((root) => {
      const members: Order[] = [root];

      const appendChildren = (parentId: string) => {
        const children = childrenByParent.get(parentId) || [];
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
        payableMembers: members.filter((member) => isPayableStatus(member.status)),
      };
    }).map((group) => ({
      ...group,
      payableTotal: group.payableMembers.reduce((sum, current) => sum + current.total, 0),
    })).filter((group) => groupMatchesTab(group.members));
  }, [orders, filterTab]);

  const ORDER_PAGE_SIZE = isWide ? 3 : 2;

  // En tablet/escritorio el grupo mas reciente va primero (orden descendente).
  // En movil se mantiene el orden ascendente actual del listado vertical.
  const displayedGroups = useMemo(
    () => (isDesktop ? [...groupedFilteredOrders].reverse() : groupedFilteredOrders),
    [groupedFilteredOrders, isDesktop]
  );

  // Paginas completas: 3 grupos en escritorio, 2 en tablet. Nunca mas de una fila.
  const orderPages = useMemo(() => {
    const pages: Array<typeof groupedFilteredOrders> = [];
    for (let index = 0; index < displayedGroups.length; index += ORDER_PAGE_SIZE) {
      pages.push(displayedGroups.slice(index, index + ORDER_PAGE_SIZE));
    }
    return pages;
  }, [displayedGroups, ORDER_PAGE_SIZE]);

  const safePage = Math.min(page, Math.max(0, orderPages.length - 1));

  useEffect(() => {
    setPage(0);
  }, [filterTab]);

  useEffect(() => {
    setPage((current) => Math.min(current, Math.max(0, orderPages.length - 1)));
  }, [orderPages.length]);

  const renderGroupCard = (group: (typeof groupedFilteredOrders)[number]) => (
    <div
                    key={group.root.id}
                    className={`${
                      group.isLinkedGroup
                        ? 'rounded-2xl border p-3 shadow-sm hover:shadow-md transition-shadow bg-white border-indigo-200'
                        : ''
                      }`}
                  >
                    {group.isLinkedGroup && (
                      <div className="mb-3 px-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-700">
                            Grupo enlazado • {group.members.length} comandas (1 padre + {group.members.length - 1} hijas)
                          </p>
                          <p className="text-xs font-bold text-slate-900">Total a cobrar: {formatMoney(group.payableTotal)}</p>
                        </div>

                        {(() => {
                          const pendingGroupMembers = group.members.filter((member) => member.status === 'por_verificar');
                          const toCollectGroupMembers = group.members.filter((member) => isPorCobrarStatus(member.status));
                          const toCollectGroupTotal = toCollectGroupMembers.reduce((sum, member) => sum + member.total, 0);

                          if (pendingGroupMembers.length === 0 && toCollectGroupMembers.length === 0) return null;

                          return (
                            <div className="mt-2 space-y-2">
                              {pendingGroupMembers.length > 0 && (
                                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2">
                                  <p className="text-[11px] font-semibold text-amber-800 mb-2">
                                    ⚠️ {pendingGroupMembers.length} comanda(s) del grupo pendiente(s) por verificar
                                  </p>
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      onClick={() => {
                                        if (!window.confirm(`¿Aprobar ${pendingGroupMembers.length} comanda(s) del grupo?`)) return;
                                        pendingGroupMembers.forEach((member) => onConfirmPayment(member.id));
                                      }}
                                      className="px-3 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 font-semibold text-xs"
                                    >
                                      ✓ Aprobar Grupo
                                    </button>
                                    <button
                                      onClick={() => {
                                        if (!window.confirm(`¿Rechazar ${pendingGroupMembers.length} comanda(s) del grupo?`)) return;
                                        pendingGroupMembers.forEach((member) => onRejectPayment(member.id));
                                      }}
                                      className="px-3 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-semibold text-xs"
                                    >
                                      ✕ Rechazar Grupo
                                    </button>
                                  </div>

                                  <button
                                    onClick={() => setSelectedProofOrder({ order: group.root, relatedOrders: group.members })}
                                    className="mt-2 w-full px-3 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold text-xs"
                                  >
                                    🔍 Ver Comprobante Global + Individuales
                                  </button>
                                </div>
                              )}

                              {toCollectGroupMembers.length > 0 && (
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                                  <p className="text-[11px] font-semibold text-emerald-800 mb-2">
                                    💰 {toCollectGroupMembers.length} comanda(s) lista(s) para cobrar • Total {formatMoney(toCollectGroupTotal)}
                                  </p>
                                  <button
                                    onClick={() => {
                                      onOpenCheckoutGroup(
                                        toCollectGroupMembers.map((member) => ({ id: member.id, total: member.total })),
                                        toCollectGroupTotal,
                                        group.root.table_number,
                                      );
                                    }}
                                    className="w-full px-3 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-semibold text-xs"
                                  >
                                    💳 Cobrar Grupo Completo
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {group.isLinkedGroup ? (
                      <div className="space-y-3">
                        {group.members.map((member, memberIndex) => {
                          const isChild = !!member.parent_order_id;
                          return (
                            <div key={member.id} className={`relative ${isChild ? 'ml-6' : ''}`}>
                              {isChild && (
                                <div className="absolute -left-4 top-4 bottom-4 w-1 rounded-full bg-gradient-to-b from-violet-300 to-fuchsia-300" />
                              )}
                              <div className={`rounded-2xl p-2.5 shadow-sm ${isChild
                                ? 'bg-gradient-to-br from-violet-100 to-fuchsia-50 border-2 border-dashed border-violet-300'
                                : 'bg-gradient-to-br from-indigo-100 to-blue-50 border-2 border-indigo-300'}`}>
                                <div className="mb-2 flex items-center gap-2 flex-wrap">
                                  <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-wide text-white shadow-sm ${isChild ? 'bg-violet-600' : 'bg-indigo-600'}`}>
                                    {isChild ? `🔗 COMANDA HIJA ${memberIndex}` : '👑 COMANDA PADRE'}
                                  </span>
                                  {isChild && (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-violet-700 bg-white/70 border border-violet-200 px-2 py-0.5 rounded-full">
                                      ↳ Adicional de #{(member.parent_order_id ?? '').slice(0, 8).toUpperCase()}
                                    </span>
                                  )}
                                </div>
                                <OrderGridView
                                  orders={[member]}
                                  highlightOrderId={highlightOrderId}
                                  gridClassName="grid grid-cols-1 gap-3"
                                  renderActions={(order) => {
                                const childCount = childCountMap[order.id] || 0;
                                return (
                                  <div className="space-y-2">
                                    {(order.parent_order_id || childCount > 0) && (
                                      <div className="flex flex-wrap items-center gap-2">
                                        {order.parent_order_id && (
                                          <span className="px-2 py-1 rounded-full text-[11px] font-semibold bg-indigo-100 text-indigo-800">
                                            🔗 Adicional de {order.parent_order_id.slice(0, 8).toUpperCase()}
                                          </span>
                                        )}
                                        {childCount > 0 && (
                                          <span className="px-2 py-1 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                                            ＋ {childCount} adicional(es)
                                          </span>
                                        )}
                                      </div>
                                    )}

                                    {order.status === 'por_verificar' && (
                                      <>
                                        <button
                                          onClick={() => setSelectedProofOrder({ order, relatedOrders: group.members })}
                                          className="w-full px-4 py-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 font-semibold transition-colors flex items-center justify-center gap-2"
                                        >
                                          <span className="text-xl">🧾</span>
                                          <span>Ver Comprobante</span>
                                        </button>
                                        <div className="grid grid-cols-2 gap-2">
                                          <button
                                            onClick={() => onConfirmPayment(order.id)}
                                            className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 font-semibold transition-colors"
                                          >
                                            ✓ Confirmar
                                          </button>
                                          <button
                                            onClick={() => onRejectPayment(order.id)}
                                            className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-semibold transition-colors"
                                          >
                                            ✕ Rechazar
                                          </button>
                                        </div>
                                      </>
                                    )}

                                    {isPorCobrarStatus(order.status) && (
                                      <button
                                        onClick={() => onOpenCheckout(order.id, order.total, order.table_number)}
                                        className="w-full px-4 py-2 bg-green-600 text-white rounded-xl hover:bg-green-700 font-semibold transition-colors"
                                      >
                                        💰 Cobrar y Marcar Pagado
                                      </button>
                                    )}

                                    {order.status === 'pagado' && (
                                      <div className="bg-emerald-600 text-white px-4 py-2.5 rounded-xl text-center font-semibold">
                                        ✓ Pagado Completamente
                                      </div>
                                    )}

                                    {order.status === 'cancelado' && (
                                      <div className="bg-red-600 text-white px-4 py-2.5 rounded-xl text-center font-semibold">
                                        🚫 Orden Cancelada
                                      </div>
                                    )}

                                    {!['por_verificar', 'pagado', 'cancelado'].includes(order.status) && !isPorCobrarStatus(order.status) && (
                                      <select
                                        value={order.status}
                                        onChange={(e) => onStatusChange(order.id, e.target.value)}
                                        className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 font-semibold text-gray-800 bg-white"
                                      >
                                        <option value="pendiente_aprobacion">⏳ Pendiente</option>
                                        <option value="recibido">📥 Recibido</option>
                                        <option value="en_preparacion">🍳 En Preparación</option>
                                        <option value="listo_para_servir">🍽️ Listo para Servir</option>
                                        <option value="entregado">✓ Entregado</option>
                                        <option value="pagado">💰 Pagado</option>
                                      </select>
                                    )}

                                    {/* Acciones comunes en todos los estados */}
                                    <button
                                      onClick={() => onViewDetail(order.id)}
                                      className="w-full px-4 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 font-semibold transition-colors flex items-center justify-center gap-2"
                                    >
                                      <span className="text-lg">📋</span>
                                      <span>Ver Detalle Completo</span>
                                    </button>
                                    <button
                                      onClick={() => setRetryPrintOrder(order)}
                                      className="w-full px-4 py-2 bg-white border border-purple-200 text-purple-700 rounded-xl hover:bg-purple-50 font-semibold transition-colors"
                                    >
                                      🖨️ Reintentar Impresión
                                    </button>
                                    {order.status !== 'cancelado' && (
                                      <button
                                        onClick={() => handleCancelOrder(order.id)}
                                        className="w-full px-4 py-2 bg-red-100 hover:bg-red-200 text-red-700 rounded-xl font-semibold transition-colors border border-red-200"
                                      >
                                        ❌ Cancelar Orden
                                      </button>
                                    )}
                                  </div>
                                );
                              }}
                                />
                                </div>
                              </div>
                          );
                        })}
                      </div>
                    ) : (
                        <OrderGridView
                          orders={group.members}
                          highlightOrderId={highlightOrderId}
                          gridClassName="grid grid-cols-1 gap-3"
                          renderActions={(order) => {
                                const childCount = childCountMap[order.id] || 0;
                                return (
                                  <div className="space-y-2">
                                    {(order.parent_order_id || childCount > 0) && (
                                      <div className="flex flex-wrap items-center gap-2">
                                        {order.parent_order_id && (
                                          <span className="px-2 py-1 rounded-full text-[11px] font-semibold bg-indigo-100 text-indigo-800">
                                            🔗 Adicional de {order.parent_order_id.slice(0, 8).toUpperCase()}
                                          </span>
                                        )}
                                        {childCount > 0 && (
                                          <span className="px-2 py-1 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                                            ＋ {childCount} adicional(es)
                                          </span>
                                        )}
                                      </div>
                                    )}

                                    {order.status === 'por_verificar' && (
                                      <>
                                        <button
                                          onClick={() => setSelectedProofOrder({ order, relatedOrders: group.members })}
                                          className="w-full px-4 py-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 font-semibold transition-colors flex items-center justify-center gap-2"
                                        >
                                          <span className="text-xl">🧾</span>
                                          <span>Ver Comprobante</span>
                                        </button>
                                        <div className="grid grid-cols-2 gap-2">
                                          <button
                                            onClick={() => onConfirmPayment(order.id)}
                                            className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 font-semibold transition-colors"
                                          >
                                            ✓ Confirmar
                                          </button>
                                          <button
                                            onClick={() => onRejectPayment(order.id)}
                                            className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-semibold transition-colors"
                                          >
                                            ✕ Rechazar
                                          </button>
                                        </div>
                                      </>
                                    )}

                                    {isPorCobrarStatus(order.status) && (
                                      <button
                                        onClick={() => onOpenCheckout(order.id, order.total, order.table_number)}
                                        className="w-full px-4 py-2 bg-green-600 text-white rounded-xl hover:bg-green-700 font-semibold transition-colors"
                                      >
                                        💰 Cobrar y Marcar Pagado
                                      </button>
                                    )}

                                    {order.status === 'pagado' && (
                                      <div className="bg-emerald-600 text-white px-4 py-2.5 rounded-xl text-center font-semibold">
                                        ✓ Pagado Completamente
                                      </div>
                                    )}

                                    {order.status === 'cancelado' && (
                                      <div className="bg-red-600 text-white px-4 py-2.5 rounded-xl text-center font-semibold">
                                        🚫 Orden Cancelada
                                      </div>
                                    )}

                                    {!['por_verificar', 'pagado', 'cancelado'].includes(order.status) && !isPorCobrarStatus(order.status) && (
                                      <select
                                        value={order.status}
                                        onChange={(e) => onStatusChange(order.id, e.target.value)}
                                        className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 font-semibold text-gray-800 bg-white"
                                      >
                                        <option value="pendiente_aprobacion">⏳ Pendiente</option>
                                        <option value="recibido">📥 Recibido</option>
                                        <option value="en_preparacion">🍳 En Preparación</option>
                                        <option value="listo_para_servir">🍽️ Listo para Servir</option>
                                        <option value="entregado">✓ Entregado</option>
                                        <option value="pagado">💰 Pagado</option>
                                      </select>
                                    )}

                                    {/* Acciones comunes en todos los estados */}
                                    <button
                                      onClick={() => onViewDetail(order.id)}
                                      className="w-full px-4 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 font-semibold transition-colors flex items-center justify-center gap-2"
                                    >
                                      <span className="text-lg">📋</span>
                                      <span>Ver Detalle Completo</span>
                                    </button>
                                    <button
                                      onClick={() => setRetryPrintOrder(order)}
                                      className="w-full px-4 py-2 bg-white border border-purple-200 text-purple-700 rounded-xl hover:bg-purple-50 font-semibold transition-colors"
                                    >
                                      🖨️ Reintentar Impresión
                                    </button>
                                    {order.status !== 'cancelado' && (
                                      <button
                                        onClick={() => handleCancelOrder(order.id)}
                                        className="w-full px-4 py-2 bg-red-100 hover:bg-red-200 text-red-700 rounded-xl font-semibold transition-colors border border-red-200"
                                      >
                                        ❌ Cancelar Orden
                                      </button>
                                    )}
                                  </div>
                                );
                              }}
                        />
                    )}


                  </div>
  );

  // Navegación del carrusel por swipe/arrastre (táctil o ratón).
  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (orderPages.length <= 1 || event.button !== 0) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const viewportWidth = event.currentTarget.clientWidth;
    let horizontalDrag = false;
    let lastDeltaX = 0;

    const handleMove = (moveEvent: PointerEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;

      if (!horizontalDrag) {
        // Se espera a un gesto claramente horizontal para no romper el scroll vertical.
        if (Math.abs(deltaX) < 8 || Math.abs(deltaY) > Math.abs(deltaX)) return;
        horizontalDrag = true;
        setIsDragging(true);
      }

      lastDeltaX = deltaX;
      const atStart = safePage === 0 && deltaX > 0;
      const atEnd = safePage >= orderPages.length - 1 && deltaX < 0;
      setDragX(atStart || atEnd ? deltaX * 0.3 : deltaX);
      if (Math.abs(deltaX) > 10) suppressClickRef.current = true;
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);

      if (horizontalDrag) {
        const threshold = Math.max(40, viewportWidth * 0.15);
        if (lastDeltaX <= -threshold && safePage < orderPages.length - 1) {
          setPage(safePage + 1);
        } else if (lastDeltaX >= threshold && safePage > 0) {
          setPage(safePage - 1);
        }
      }

      setIsDragging(false);
      setDragX(0);
      // Se limpia después de que se despache el click posterior al pointerup.
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
  };

  useEffect(() => {
    if (!isOpen || !highlightOrderId) return;

    setFilterTab('all');

    const highlightedGroupIndex = displayedGroups.findIndex((group) =>
      group.members.some((member) => member.id === highlightOrderId)
    );
    if (highlightedGroupIndex >= 0) {
      setPage(Math.floor(highlightedGroupIndex / ORDER_PAGE_SIZE));
    }

    const timer = window.setTimeout(() => {
      const target = document.getElementById(`order-card-${highlightOrderId}`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [isOpen, highlightOrderId]);

  if (!isOpen || !tableNumber) return null;

  return (
    <>
      <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-end sm:items-center justify-center">
        <div className="bg-slate-50 w-full h-full sm:max-w-5xl lg:max-w-6xl sm:max-h-[90vh] sm:rounded-2xl overflow-hidden flex flex-col text-gray-900" style={{ colorScheme: 'light' }}>
          {/* Cabecera compacta: mesa + pestañas + acciones */}
          <div className="bg-white border-b border-slate-200 px-4 py-3 space-y-2.5 text-gray-900">
            <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center text-xl">🪑</div>
              <div>
                <h2 className="text-lg font-black text-slate-800 leading-tight">Mesa {tableNumber}</h2>
                <p className="text-xs text-slate-500">{orders.length} comanda{orders.length !== 1 ? 's' : ''}</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-10 h-10 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 flex items-center justify-center transition-colors shrink-0"
              title="Cerrar"
            >
              ✕
            </button>
          </div>

          <div className="flex items-stretch justify-center gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible">
              {([
                { key: 'all', count: orders.length, title: 'Todas' },
                { key: 'to_collect', count: toCollectCount, title: 'Por Cobrar' },
                { key: 'pending', count: pendingCount, title: 'Por Verificar' },
                { key: 'paid', count: paidCount, title: 'Pagadas' },
                ...(cancelledCount > 0 ? [{ key: 'cancelled', count: cancelledCount, title: 'Canceladas' }] : []),
              ] as { key: typeof filterTab; count: number; title: string }[]).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilterTab(tab.key)}
                  title={tab.title}
                  aria-label={tab.title}
                  className={`flex flex-col lg:flex-row lg:items-center lg:gap-2 items-center justify-center gap-1 min-w-[62px] px-3 lg:px-4 py-2 rounded-2xl snap-start border transition-colors ${
                    filterTab === tab.key
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-md'
                      : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700'
                  }`}
                >
                  <span className="leading-none">{FILTER_TAB_ICONS[tab.key]}</span>
                  <span className="hidden lg:inline text-xs font-bold">{tab.title}</span>
                  <span className="text-xs font-black leading-none">{tab.count}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Lista de órdenes */}
          <div className={`flex-1 text-gray-900 ${isDesktop ? 'overflow-hidden' : 'overflow-y-auto'}`}>
            {filteredOrders.length === 0 ? (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <p className="text-6xl mb-4">📭</p>
                  <p className="text-gray-500 text-lg">No hay órdenes en esta categoría</p>
                </div>
              </div>
            ) : (
              <div className={isDesktop ? 'p-3 h-full min-h-0' : 'p-3'}>
                <div
                  className={`rounded-2xl border border-slate-200 bg-slate-100/80 p-3 ${isDesktop ? 'h-full flex flex-col min-h-0' : ''}`}
                  style={{ backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)', backgroundSize: '18px 18px' }}
                >
                  {isDesktop ? (
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div
                        className={`relative min-h-0 flex-1 overflow-hidden ${orderPages.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''} ${isDragging ? 'select-none' : ''}`}
                        style={{ touchAction: 'pan-y' }}
                        onPointerDown={handlePointerDown}
                        onClickCapture={handleClickCapture}
                      >
                        <div
                          className={`h-full transition-transform duration-300 ${
                            !isDragging && orderPages.length > 1
                              ? safePage < orderPages.length - 1
                                ? 'swipe-hint-next'
                                : 'swipe-hint-prev'
                              : ''
                          }`}
                        >
                          <div
                            className={`flex h-full ${isDragging ? '' : 'transition-transform duration-300 ease-out'}`}
                            style={{ transform: `translateX(calc(-${safePage * 100}% + ${dragX}px))` }}
                          >
                            {orderPages.map((pageGroups) => (
                              <div key={pageGroups[0].root.id} className="h-full w-full shrink-0">
                                <div className="grid h-full grid-cols-2 items-start gap-3 overflow-y-auto lg:grid-cols-3">
                                  {pageGroups.map((group) => renderGroupCard(group))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {orderPages.length > 1 && (
                        <div className="mt-3 flex shrink-0 items-center justify-center gap-3">
                          <div className="flex items-center gap-1.5">
                            {orderPages.map((pageGroups, index) => (
                              <button
                                key={pageGroups[0].root.id}
                                type="button"
                                onClick={() => setPage(index)}
                                aria-label={`Página ${index + 1}`}
                                aria-current={safePage === index ? 'true' : undefined}
                                className={`h-2 rounded-full transition-all ${
                                  safePage === index ? 'w-5 bg-indigo-600' : 'w-2 bg-slate-300 hover:bg-slate-400'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="text-xs font-semibold text-slate-500">
                            {safePage * ORDER_PAGE_SIZE + 1}–{Math.min(safePage * ORDER_PAGE_SIZE + ORDER_PAGE_SIZE, displayedGroups.length)} de {displayedGroups.length}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 items-start gap-3">
                      {groupedFilteredOrders.map((group) => renderGroupCard(group))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <FailedPrintModal order={retryPrintOrder} onClose={() => setRetryPrintOrder(null)} />

      {/* Modal de Comprobante */}
      {selectedProofOrder && (
        <QuickProofView
          order={selectedProofOrder.order}
          relatedOrders={selectedProofOrder.relatedOrders}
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
    </>
  );
};


