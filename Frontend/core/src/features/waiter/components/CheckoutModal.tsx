import React, { useMemo, useState, useRef } from 'react';
import { MdClose, MdAttachMoney, MdPhoneAndroid, MdCameraAlt, MdDelete, MdCheck, MdImage, MdListAlt, MdAdd } from 'react-icons/md';
import { FaQrcode } from 'react-icons/fa';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../app/store';
import { getOrderDetails, uploadSplitPayments, updateOrderStatus, searchBankTransfers, linkBankTransfer } from '../../shared/orders/api/ordersAPI.ts';
import type { PaymentInput } from '../../shared/orders/api/ordersAPI.ts';
import { compressImage, validateImageFile } from '../../../utils/imageUtils';
import QRModal from './QRModal';
import PaymentItemsSelectionModal, {
  type ItemPaymentAllocation,
  type PaymentItemOption,
} from './PaymentItemsSelectionModal';
import GenerateTransferReceiptButton, { type ReceiptTransferInfo } from '../../shared/orders/components/GenerateTransferReceiptButton';
import { Button } from '../../../components/ui/Button';
import { IconButton } from '../../../components/ui/IconButton';
import { Label, MoneyInput } from '../../../components/ui/Fields';
import { Badge } from '../../../components/ui/Badge';
import { Banner, EmptyState, Spinner } from '../../../components/ui/Feedback';
import { Modal } from '../../../components/ui/Modal';

interface CheckoutModalProps {
  orderId: string;
  groupOrderInfos?: { id: string, total: number }[];
  orderTotal: number;
  tableNumber: number;
  forcePaidAfterCheckout?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

type PaymentState = 'summary' | 'adding_payment';

const CheckoutModal: React.FC<CheckoutModalProps> = ({
  orderId, groupOrderInfos, orderTotal, tableNumber, forcePaidAfterCheckout = false, onClose, onSuccess
}) => {
  const token = useSelector((state: RootState) => state.auth.token);
  const currentUserName = useSelector((state: RootState) => state.auth.user?.username);
  const activeOrders = useSelector((state: RootState) => state.orders.activeOrders);
  const myOrders = useSelector((state: RootState) => state.orders.myOrders);
  const targetOrderIds = groupOrderInfos && groupOrderInfos.length > 0 ? groupOrderInfos.map(info => info.id) : [orderId];
  const isGlobalCheckout = groupOrderInfos && groupOrderInfos.length > 1;

  // Estados
  const [showQR, setShowQR] = useState(false);
  type LocalPaymentInput = PaymentInput & {
    transferToLink?: any;
    itemAllocations?: ItemPaymentAllocation[];
  };
  const [payments, setPayments] = useState<LocalPaymentInput[]>([]);
  const [paymentState, setPaymentState] = useState<PaymentState>('summary');
  const [currentMethod, setCurrentMethod] = useState<'efectivo' | 'transferencia'>('efectivo');
  const [currentAmount, setCurrentAmount] = useState<number | ''>('');
  const [showItemSelection, setShowItemSelection] = useState(false);
  const [showPaymentsSummary, setShowPaymentsSummary] = useState(false);
  const [showPaymentMethodPicker, setShowPaymentMethodPicker] = useState(false);
  const [showConfirmClose, setShowConfirmClose] = useState(false);
  const [addPaymentStep, setAddPaymentStep] = useState<0 | 1 | 2>(0);
  const [pendingItemAllocations, setPendingItemAllocations] = useState<ItemPaymentAllocation[]>([]);
  const [currentProofImage, setCurrentProofImage] = useState<File | null>(null);
  const [currentPreviewUrl, setCurrentPreviewUrl] = useState<string | null>(null);
  const [tipAmount, setTipAmount] = useState<number | ''>('');

  const [matchingTransfers, setMatchingTransfers] = useState<any[]>([]);
  const [selectedTransferForCurrentPayment, setSelectedTransferForCurrentPayment] = useState<any>(null);
  const [isSearchingTransfers, setIsSearchingTransfers] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);
  const [hasReadOrder, setHasReadOrder] = useState(false);
  const [readbackOrders, setReadbackOrders] = useState<import('../../../types/orders').Order[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const targetOrderKey = targetOrderIds.join('|');
  const paymentItems = useMemo<PaymentItemOption[]>(
    () => readbackOrders.flatMap((order, orderIndex) =>
      (order.items || []).map((item, itemIndex) => ({
        key: `${order.id}:${itemIndex}`,
        orderId: order.id,
        orderLabel: readbackOrders.length > 1
          ? `Comanda ${orderIndex + 1} · Mesa ${order.table_number}`
          : `Mesa ${order.table_number}`,
        name: item.menu_item_name,
        quantity: item.quantity,
        total: item.quantity * item.price_at_order,
      }))
    ),
    [readbackOrders]
  );
  const previousItemAllocations = useMemo(
    () => payments.flatMap((payment) => payment.itemAllocations || []),
    [payments]
  );

  React.useEffect(() => {
    let cancelled = false;
    setHasReadOrder(false);

    const loadReadbackOrders = async () => {
      const knownOrders = targetOrderIds
        .map((id) => activeOrders.find((order) => order.id === id) || myOrders.find((order) => order.id === id))
        .filter((order): order is import('../../../types/orders').Order => Boolean(order));

      if (!token) {
        if (!cancelled) setReadbackOrders(knownOrders);
        return;
      }

      const details = await Promise.all(targetOrderIds.map(async (id) => {
        try {
          return await getOrderDetails(id, token);
        } catch {
          return knownOrders.find((order) => order.id === id);
        }
      }));

      if (!cancelled) {
        setReadbackOrders(details.filter((order): order is import('../../../types/orders').Order => Boolean(order)));
      }
    };

    void loadReadbackOrders();
    return () => {
      cancelled = true;
    };
  }, [token, targetOrderKey]);

  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const tip = typeof tipAmount === 'number' ? tipAmount : 0;
  const totalToCollect = orderTotal + tip;
  const remaining = totalToCollect - totalPaid;

  const formatMoney = (amount: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(amount);

  React.useEffect(() => {
    return () => {
      if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
    };
  }, [currentPreviewUrl]);

  if (!hasReadOrder) {
    const readbackTotal = readbackOrders.reduce((sum, order) => sum + order.total, 0);

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
        <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-slate-900 px-5 py-4 text-white">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-300">Confirmación antes del cobro</p>
              <h2 className="mt-1 text-xl font-bold">Lee la comanda al cliente</h2>
              <p className="mt-1 text-sm text-slate-300">Mesa {tableNumber}{readbackOrders.length > 1 ? ` · ${readbackOrders.length} comandas` : ''}</p>
            </div>
            <button onClick={onClose} className="rounded-full p-2 text-2xl hover:bg-white/10" aria-label="Cerrar">×</button>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Confirma con el cliente cada producto, cantidad y valor antes de continuar al cobro.
            </div>

            {readbackOrders.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">Cargando el detalle de la comanda...</p>
            ) : (
              <div className="space-y-4">
                {readbackOrders.map((order, orderIndex) => (
                  <section key={order.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <h3 className="font-bold text-slate-900">{readbackOrders.length > 1 ? `Comanda ${orderIndex + 1}` : 'Resumen de la comanda'}</h3>
                        <p className="text-xs text-slate-500">{order.waiter_name || 'Mesero'} · Mesa {order.table_number}</p>
                      </div>
                      <span className="font-bold text-slate-900">{formatMoney(order.total)}</span>
                    </div>
                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                      {(order.items || []).map((item, itemIndex) => (
                        <div key={`${order.id}-${itemIndex}`} className="flex items-start justify-between gap-4 px-3 py-2.5 text-sm">
                          <div>
                            <p className="font-semibold text-slate-800">{item.quantity}x {item.menu_item_name}</p>
                            {item.notes && <p className="text-xs text-slate-500">Nota: {item.notes}</p>}
                          </div>
                          <span className="whitespace-nowrap font-semibold text-slate-700">{formatMoney(item.quantity * item.price_at_order)}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {readbackOrders.length > 1 && (
              <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 text-lg font-extrabold text-slate-900">
                <span>Total grupo</span>
                <span>{formatMoney(readbackTotal)}</span>
              </div>
            )}
          </div>

          <div className="flex gap-3 border-t border-slate-200 bg-white p-4">
            <button onClick={onClose} className="flex-1 rounded-lg border border-slate-300 px-4 py-3 font-semibold text-slate-700 hover:bg-slate-50">No, volver</button>
            <button
              onClick={() => setHasReadOrder(true)}
              disabled={readbackOrders.length === 0}
              className="flex-1 rounded-lg bg-emerald-600 px-4 py-3 font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Sí, continuar al cobro
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleStartAddingPayment = (method: 'efectivo' | 'transferencia') => {
    setPaymentState('adding_payment');
    setAddPaymentStep(0);
    setCurrentMethod(method);
    setCurrentAmount(remaining > 0 ? remaining : '');
    setPendingItemAllocations([]);
    setShowItemSelection(false);
    setCurrentProofImage(null);
    setCurrentPreviewUrl(null);
    setSelectedTransferForCurrentPayment(null);
    setError(null);
    
    if (method === 'transferencia') {
      searchMatchingTransfers(remaining > 0 ? remaining : 0);
    }
  };

  const orderCreatedAt = targetOrderIds.reduce((oldest, id) => {
    const order = activeOrders.find(o => o.id === id) || myOrders.find(o => o.id === id);
    if (!order) return oldest;
    if (!oldest || new Date(order.created_at) < new Date(oldest)) {
      return order.created_at;
    }
    return oldest;
  }, undefined as string | undefined);

  const searchMatchingTransfers = async (amountToMatch: number) => {
    if (!token || amountToMatch <= 0) return;
    try {
      setIsSearchingTransfers(true);
      let startDate = new Date();
      let endDate = new Date();
      if (orderCreatedAt) {
        const orderDate = new Date(orderCreatedAt);
        startDate = new Date(orderDate.getTime() - 60 * 60 * 1000);
        endDate = new Date(orderDate.getTime() + 60 * 60 * 1000);
      } else {
        startDate = new Date(Date.now() - 60 * 60 * 1000);
        endDate = new Date(Date.now() + 60 * 60 * 1000);
      }
      
      const res = await searchBankTransfers(
        token,
        startDate.toISOString(),
        endDate.toISOString(),
        Math.round(amountToMatch),
        1,
        20
      );
      
      if (res && res.data) {
        const unusedMatch = res.data.filter(t => !t.is_used);
        setMatchingTransfers(unusedMatch);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsSearchingTransfers(false);
    }
  };

  const handleApplyItemAllocations = (allocations: ItemPaymentAllocation[]) => {
    const amount = allocations.reduce((total, allocation) => total + allocation.amount, 0);
    if (amount <= 0 || amount > remaining) {
      setError('El total de los ítems seleccionados no es válido para el saldo restante.');
      return;
    }

    setPendingItemAllocations(allocations);
    setCurrentAmount(amount);
    setShowItemSelection(false);
    setError(null);
    if (currentMethod === 'transferencia') {
      searchMatchingTransfers(amount);
    }
  };

  const handleLinkBrebTransfer = (t: any) => {
    setSelectedTransferForCurrentPayment(t);
  };

  const handleUnlinkBrebTransfer = () => {
    setSelectedTransferForCurrentPayment(null);
  };

  const handleCancelAdding = () => {
    setPaymentState('summary');
    setPendingItemAllocations([]);
    setShowItemSelection(false);
    if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateImageFile(file);
    if (!validation.valid) {
      setError(validation.error || 'Archivo inválido');
      return;
    }

    try {
      setIsCompressing(true);
      setError(null);

      console.log('📸 Imagen capturada (modal cajero):', {
        nombre: file.name,
        tamaño: `${(file.size / 1024).toFixed(2)} KB`,
        tipo: file.type
      });

      const compressedFile = await compressImage(file, 1200, 0.8);
      setCurrentProofImage(compressedFile);

      const url = URL.createObjectURL(compressedFile);
      setCurrentPreviewUrl(url);
      setError(null);
      console.log('✅ Imagen procesada y lista');
    } catch (err) {
      console.error('❌ Error al procesar imagen:', err);
      setError('Error al procesar la imagen. Intenta nuevamente.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleRemovePhoto = () => {
    setCurrentProofImage(null);
    if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
    setCurrentPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // El comprobante generado entra por el mismo camino de subida que una foto.
  const handleGeneratedReceipt = (file: File) => {
    if (currentPreviewUrl) URL.revokeObjectURL(currentPreviewUrl);
    setCurrentProofImage(file);
    setCurrentPreviewUrl(URL.createObjectURL(file));
    setError(null);
  };

  const handleAddPaymentToArray = () => {
    if (!currentAmount || Number(currentAmount) <= 0) {
      setError('Ingresa un monto válido');
      return;
    }
    const amt = Number(currentAmount);
    if (amt > remaining) {
      setError('El monto no puede ser mayor al saldo restante');
      return;
    }
    // Para transferencias el comprobante es OBLIGATORIO: debe existir una imagen
    // (foto adjunta o comprobante generado desde la notificación BREB vinculada).
    if (currentMethod === 'transferencia' && !currentProofImage) {
      setError('Adjunta el comprobante de la transferencia (foto o comprobante generado) para continuar.');
      return;
    }
    const selectedItemsTotal = pendingItemAllocations.reduce((total, allocation) => total + allocation.amount, 0);
    if (pendingItemAllocations.length > 0 && Math.abs(selectedItemsTotal - amt) > 0.01) {
      setError('El monto debe coincidir con la suma de los ítems seleccionados.');
      return;
    }

    setPayments((current) => [...current, {
      method: currentMethod, 
      amount: amt, 
      file: currentProofImage,
      transferToLink: selectedTransferForCurrentPayment,
      itemAllocations: pendingItemAllocations,
    }]);
    setPendingItemAllocations([]);
    setShowItemSelection(false);
    setPaymentState('summary');
  };

  const handleRemovePaymentFromArray = (index: number) => {
    const newPayments = [...payments];
    newPayments.splice(index, 1);
    setPayments(newPayments);
  };

  const handleSubmitAll = async () => {
    if (tip < 0) {
      setError('La propina no puede ser negativa');
      return;
    }
    if (remaining < 0) {
      setError('Los pagos agregados superan el total de la cuenta');
      return;
    }
    if (remaining > 0) {
      setError('Aún queda saldo por pagar');
      return;
    }
    if (payments.length === 0) {
      setError('No hay pagos agregados');
      return;
    }
    if (!token) {
      setError('Sesión expirada. Por favor inicie sesión nuevamente.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      // El WebSocket puede dejar la lista local atrasada. Siempre valida el estado
      // real antes de reenviar un pago, especialmente después de por_verificar.
      const liveOrders = await Promise.all(targetOrderIds.map((id) => getOrderDetails(id, token)));
      const alreadyPaid = liveOrders.filter((order) => order.status === 'pagado');
      if (alreadyPaid.length > 0) {
        setError(
          alreadyPaid.length === 1
            ? 'Esta comanda ya fue pagada. Se actualizó su estado y no se reenviará el cobro.'
            : `${alreadyPaid.length} comandas ya fueron pagadas. No se reenviará el cobro.`
        );
        return;
      }

      const unavailableOrders = liveOrders.filter((order) =>
        !['entregado', 'pendiente_aprobacion', 'por_verificar'].includes(order.status)
      );
      if (unavailableOrders.length > 0) {
        setError('La comanda cambió de estado y ya no está disponible para cobro. Actualiza la lista e inténtalo de nuevo.');
        return;
      }

      if (groupOrderInfos && groupOrderInfos.length > 0) {
        let paymentPool = payments.map(p => ({ ...p, remaining: p.amount }));

        for (const orderInfo of groupOrderInfos) {
          const isLastOrder = orderInfo.id === groupOrderInfos[groupOrderInfos.length - 1].id;
          let needed = orderInfo.total + (isLastOrder ? tip : 0);
          let orderPayments: PaymentInput[] = [];

          for (let p of paymentPool) {
            if (needed <= 0) break;
            if (p.remaining <= 0) continue;

            let take = Math.min(needed, p.remaining);
            p.remaining -= take;
            needed -= take;

            orderPayments.push({
              method: p.method,
              amount: take,
              file: p.file
            });
          }

            if (orderPayments.length > 0) {
              await uploadSplitPayments(orderInfo.id, orderPayments, token);
              if (forcePaidAfterCheckout) {
                await updateOrderStatus(orderInfo.id, 'pagado', token);
              }
            }
          }
        } else {
          await uploadSplitPayments(orderId, payments, token);
          if (forcePaidAfterCheckout) {
            await updateOrderStatus(orderId, 'pagado', token);
          }
        }

        // Vincular transferencias de los pagos
        for (const p of payments) {
          if (p.transferToLink) {
            try {
              await linkBankTransfer(token, p.transferToLink.id, orderId);
            } catch (err) {
              console.error(`Error al vincular transferencia ${p.transferToLink.id}:`, err);
            }
          }
        }

        onSuccess();
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
        err.response?.data?.error ||
        'Error al procesar el pago. Intente nuevamente.'
      );
      console.error('Upload error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
      <div className={`bg-white w-full rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[92vh] ${paymentState === 'summary' ? 'max-w-5xl' : 'max-w-lg'}`}>
        {/* HEADER */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <MdAttachMoney size={24} />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-800 leading-tight truncate">Cobrar Mesa {tableNumber}</h2>
              <p className="text-xs text-slate-500 truncate">
                {isGlobalCheckout ? `Pago global · ${targetOrderIds.length} comandas` : 'Pagos de la orden'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <IconButton
              icon={<FaQrcode size={20} />}
              label="Mostrar QR"
              tone="indigo"
              onClick={() => setShowQR(true)}
              disabled={isSubmitting}
            />
            <IconButton
              icon={<MdClose size={20} />}
              label="Cerrar"
              onClick={onClose}
              disabled={isSubmitting}
            />
          </div>
        </div>

        {paymentState === 'summary' ? (
          /* VISTA PRINCIPAL: RESUMEN | ACCIONES (dos columnas en escritorio) */
          <>
            <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden md:flex md:flex-row">
            {/* Columna izquierda: resumen de totales */}
            <div className="md:w-[380px] md:shrink-0 border-b md:border-b-0 md:border-r border-slate-200 md:overflow-y-auto">
              {/* Saldos */}
              <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-500">Total</span>
                  <span className="text-lg font-bold text-slate-800">{formatMoney(orderTotal)}</span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="checkout-tip">Propina</Label>
                  <div className="w-36">
                    <MoneyInput
                      id="checkout-tip"
                      value={tipAmount}
                      onChange={(value) => setTipAmount(value === '' ? '' : Math.max(0, value))}
                      disabled={isSubmitting}
                      placeholder="0"
                    />
                  </div>
                </div>

                {tip > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-500">Total con propina</span>
                    <span className="text-sm font-bold text-indigo-700">{formatMoney(totalToCollect)}</span>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-500">Pagado</span>
                  <span className="text-lg font-bold text-emerald-600">{formatMoney(totalPaid)}</span>
                </div>

                <div className="flex items-center justify-between pt-2.5 border-t border-slate-200">
                  <span className="text-sm font-bold text-slate-700">Restante</span>
                  <span className={`text-xl font-bold ${remaining === 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                    {formatMoney(remaining)}
                  </span>
                </div>
              </div>

              {/* Ayudas de consulta: ítems de la comanda y pagos */}
              <div className="px-5 py-4 flex items-center gap-2">
                <IconButton
                  icon={<MdListAlt size={20} />}
                  label="Ver ítems de la comanda (pagados y pendientes)"
                  tone="amber"
                  onClick={() => setShowItemSelection(true)}
                  disabled={paymentItems.length === 0}
                />
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setShowPaymentsSummary(true)}
                >
                  Ver pagos registrados ({payments.length})
                </Button>
              </div>

            </div>

            {/* Columna derecha: acciones de cobro */}
            <div className="flex-1 min-w-0 md:flex md:flex-col md:min-h-0">
              <div className="px-5 py-5 md:flex-1 md:min-h-0 md:overflow-y-auto">
                <h3 className="hidden md:block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Añadir pago</h3>

                {remaining > 0 ? (
                  <>
                    <div className="hidden md:grid md:grid-cols-2 gap-3">
                    <button
                      onClick={() => handleStartAddingPayment('efectivo')}
                      disabled={isSubmitting}
                      className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-6 min-h-[140px] text-center transition-colors hover:border-emerald-300 hover:bg-emerald-50/50 disabled:opacity-50"
                    >
                      <span className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                        <MdAttachMoney size={26} />
                      </span>
                      <span className="text-base font-bold text-slate-800">Efectivo</span>
                      <span className="text-xs text-slate-500">Registrar un pago en efectivo</span>
                    </button>

                    <button
                      onClick={() => handleStartAddingPayment('transferencia')}
                      disabled={isSubmitting}
                      className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-6 min-h-[140px] text-center transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 disabled:opacity-50"
                    >
                      <span className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                        <MdPhoneAndroid size={26} />
                      </span>
                      <span className="text-base font-bold text-slate-800">Transferencia</span>
                      <span className="text-xs text-slate-500">Nequi / BREB, con comprobante obligatorio</span>
                    </button>
                    </div>
                    <p className="md:hidden text-sm text-slate-500">
                      Pulsa <span className="font-semibold text-slate-700">Añadir pago</span> para registrar un cobro en efectivo o por transferencia.
                    </p>
                  </>
                ) : (
                  <Banner tone="success" title="Cuenta saldada">
                    El total está cubierto. Confirma para cerrar la cuenta.
                  </Banner>
                )}

                {error && (
                  <div className="mt-4">
                    <Banner tone="error">{error}</Banner>
                  </div>
                )}
              </div>

            </div>
            </div>

            {/* Acción principal (siempre visible) */}
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 space-y-2 shrink-0">
              {remaining === 0 ? (
                <Button
                  fullWidth
                  size="lg"
                  variant="primary"
                  loading={isSubmitting}
                  disabled={isSubmitting}
                  icon={isSubmitting ? undefined : <MdCheck size={20} />}
                  onClick={() => setShowConfirmClose(true)}
                >
                  {isSubmitting ? 'Procesando...' : 'Confirmar y cerrar cuenta'}
                </Button>
              ) : (
                <>
                  <Button
                    fullWidth
                    size="lg"
                    variant="primary"
                    icon={<MdAdd size={20} />}
                    onClick={() => setShowPaymentMethodPicker(true)}
                    disabled={isSubmitting}
                  >
                    Añadir pago
                  </Button>
                  <p className="text-center text-xs text-slate-500">
                    Faltan <span className="font-semibold text-slate-700">{formatMoney(remaining)}</span> por registrar
                  </p>
                </>
              )}
            </div>
          </>
        ) : (
          /* VISTA SECUNDARIA: FORMULARIO AÑADIR PAGO */
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-200 shrink-0">
              <button
                type="button"
                onClick={handleCancelAdding}
                aria-label="Volver"
                title="Volver"
                className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors"
              >
                <MdClose size={18} />
              </button>
              <h3 className="text-sm font-bold text-slate-800 capitalize">
                Añadir pago · {currentMethod === 'efectivo' ? 'Efectivo' : 'Transferencia'}
              </h3>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-5">
              {addPaymentStep === 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <Label htmlFor="checkout-payment-amount">Monto a pagar</Label>
                    <IconButton
                      icon={<MdListAlt size={20} />}
                      label="Abrir lista de ítems para calcular el monto"
                      tone="amber"
                      onClick={() => setShowItemSelection(true)}
                      disabled={paymentItems.length === 0 || isSubmitting}
                    />
                  </div>
                  <MoneyInput
                    id="checkout-payment-amount"
                    value={currentAmount}
                    onChange={(val) => {
                      setPendingItemAllocations([]);
                      setCurrentAmount(val);
                      if (currentMethod === 'transferencia' && typeof val === 'number') {
                        searchMatchingTransfers(val);
                      }
                    }}
                    max={remaining}
                    disabled={isSubmitting}
                  />
                  {pendingItemAllocations.length > 0 && (
                    <p className="mt-1.5 text-xs font-medium text-amber-700">
                      Monto calculado con {pendingItemAllocations.length} ítems. Si lo editas, se quitará esa selección.
                    </p>
                  )}
                  <div className="mt-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => {
                        setCurrentAmount(remaining);
                        setPendingItemAllocations([]);
                      }}
                    >
                      Pagar restante ({formatMoney(remaining)})
                    </Button>
                  </div>
                </div>
              )}

              {addPaymentStep === 1 && (
                <>
                  {currentMethod === 'transferencia' && (
                    <div>
                      <div className="mb-3">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <Label>Transferencias Nequi/BREB encontradas</Label>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => searchMatchingTransfers(Number(currentAmount))}
                            disabled={isSearchingTransfers || !currentAmount}
                            loading={isSearchingTransfers}
                          >
                            {isSearchingTransfers ? 'Buscando...' : 'Buscar de nuevo'}
                          </Button>
                        </div>

                        {isSearchingTransfers ? (
                          <div className="flex items-center gap-2 text-sm text-slate-500 py-2">
                            <Spinner className="h-4 w-4 text-indigo-600" />
                            Buscando transferencias por {formatMoney(Number(currentAmount))}...
                          </div>
                        ) : selectedTransferForCurrentPayment ? (
                          <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/60 p-3">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <Badge tone="indigo" icon={<MdCheck size={14} />}>Notificación vinculada</Badge>
                              <span className="text-xs text-slate-500">{new Date(selectedTransferForCurrentPayment.timestamp).toLocaleTimeString()}</span>
                            </div>
                            <p className="text-sm text-slate-700 mb-2">
                              De: <span className="font-semibold">{selectedTransferForCurrentPayment.sender}</span>{' '}
                              <span className="text-slate-500">({selectedTransferForCurrentPayment.bank_name || 'Bancolombia/Nequi'})</span>
                            </p>
                            <Button variant="secondary" size="sm" fullWidth onClick={handleUnlinkBrebTransfer}>
                              Cambiar / Desvincular
                            </Button>
                          </div>
                        ) : matchingTransfers.length > 0 ? (
                          <div className="space-y-2">
                            {matchingTransfers.map((t) => (
                              <div key={t.id} className="rounded-2xl border border-slate-200 bg-white p-3 transition-colors hover:border-indigo-300">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-sm font-semibold text-slate-800">Llegó pago de {formatMoney(t.amount)}</span>
                                  <span className="text-xs text-slate-500">{new Date(t.timestamp).toLocaleTimeString()}</span>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  De: {t.sender} ({t.bank_name || 'Bancolombia/Nequi'})
                                </p>
                                <Button
                                  className="mt-2"
                                  size="sm"
                                  fullWidth
                                  onClick={() => handleLinkBrebTransfer(t)}
                                  disabled={isSearchingTransfers || isSubmitting}
                                >
                                  Vincular notificación
                                </Button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <EmptyState
                            title="Sin transferencias por este monto"
                            description="No se detectaron pagos recientes por el monto exacto. Puedes continuar sin vincular."
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {/* Comprobante: obligatorio para transferencias */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <Label hint="Obligatorio para transferencias">Comprobante de la transferencia</Label>
                      {selectedTransferForCurrentPayment ? (
                        <GenerateTransferReceiptButton
                          transfer={selectedTransferForCurrentPayment as ReceiptTransferInfo | null}
                          amount={Number(currentAmount) || 0}
                          orderNumber={targetOrderIds.length > 1 ? `${targetOrderIds.length} comandas` : orderId}
                          cashierName={currentUserName}
                          disabled={isCompressing || isSubmitting}
                          onGenerated={handleGeneratedReceipt}
                          onError={setError}
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400 text-right">
                          Vincula una notificación BREB para generarlo
                        </span>
                      )}
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      ref={cameraInputRef}
                      onChange={handleFileChange}
                    />
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      ref={fileInputRef}
                      onChange={handleFileChange}
                    />
                    {!currentPreviewUrl ? (
                      <>
                        <div className="flex gap-2 w-full">
                          <button
                            onClick={() => cameraInputRef.current?.click()}
                            disabled={isCompressing || isSubmitting}
                            className={`flex-1 h-28 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-2 transition-colors ${
                              isCompressing
                                ? 'border-indigo-300 bg-indigo-50 cursor-wait text-indigo-600'
                                : 'border-slate-300 text-slate-500 hover:bg-slate-50 hover:border-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {isCompressing ? (
                              <Spinner className="h-7 w-7 text-indigo-600" />
                            ) : (
                              <>
                                <MdCameraAlt size={32} />
                                <span className="font-semibold text-sm">Tomar foto</span>
                              </>
                            )}
                          </button>
                          <button
                            onClick={() => fileInputRef.current?.click()}
                            disabled={isCompressing || isSubmitting}
                            className={`flex-1 h-28 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-2 transition-colors ${
                              isCompressing
                                ? 'border-indigo-300 bg-indigo-50 cursor-wait text-indigo-600'
                                : 'border-slate-300 text-slate-500 hover:bg-slate-50 hover:border-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {isCompressing ? (
                              <Spinner className="h-7 w-7 text-indigo-600" />
                            ) : (
                              <>
                                <MdImage size={32} />
                                <span className="font-semibold text-sm">Adjuntar archivo</span>
                              </>
                            )}
                          </button>
                        </div>
                        <p className="mt-2 text-center text-xs text-slate-400">Adjunta una foto o genera el comprobante para continuar</p>
                      </>
                    ) : (
                      <div className="relative rounded-2xl overflow-hidden border border-slate-200">
                        <img loading="lazy" decoding="async" src={currentPreviewUrl} alt="Comprobante" className="w-full h-40 object-cover" />
                        <button
                          onClick={handleRemovePhoto}
                          disabled={isSubmitting}
                          title="Quitar comprobante"
                          className="absolute top-2 right-2 bg-white/90 text-red-600 border border-red-200 px-2.5 py-1.5 rounded-full shadow-sm hover:bg-red-50 transition-colors flex items-center gap-1"
                        >
                          <MdDelete size={18} />
                          <span className="text-xs font-bold">Quitar</span>
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {addPaymentStep === 2 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Confirmación del pago</h3>
                  <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                    <div className="flex items-center justify-between px-4 py-3">
                      <span className="text-sm text-slate-500">Método</span>
                      <Badge tone={currentMethod === 'efectivo' ? 'emerald' : 'indigo'}>
                        {currentMethod === 'efectivo' ? 'Efectivo' : 'Transferencia'}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3">
                      <span className="text-sm text-slate-500">Monto</span>
                      <span className="text-sm font-bold text-slate-800">{formatMoney(Number(currentAmount) || 0)}</span>
                    </div>
                    {currentMethod === 'transferencia' && (
                      <div className="flex items-center justify-between px-4 py-3">
                        <span className="text-sm text-slate-500">Comprobante</span>
                        {currentPreviewUrl ? (
                          <img loading="lazy" decoding="async" src={currentPreviewUrl} alt="Comprobante" className="w-12 h-12 object-cover rounded-lg border border-slate-200" />
                        ) : (
                          <span className="text-xs font-semibold text-red-500">Falta comprobante (obligatorio)</span>
                        )}
                      </div>
                    )}
                    {currentMethod === 'transferencia' && (
                      <div className="flex items-center justify-between gap-3 px-4 py-3">
                        <span className="text-sm text-slate-500">Notificación BREB</span>
                        <span className="text-xs font-semibold text-slate-700 text-right">
                          {selectedTransferForCurrentPayment
                            ? `${selectedTransferForCurrentPayment.sender} (${selectedTransferForCurrentPayment.bank_name || 'Bancolombia/Nequi'})`
                            : 'Sin vincular (opcional)'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {error && <Banner tone="error">{error}</Banner>}
            </div>

            {/* Navegación del wizard */}
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 flex items-center gap-3 shrink-0">
              {addPaymentStep > 0 ? (
                <Button
                  variant="secondary"
                  onClick={() => setAddPaymentStep(addPaymentStep === 2 && currentMethod === 'efectivo' ? 0 : (addPaymentStep - 1) as 0 | 1 | 2)}
                >
                  Volver
                </Button>
              ) : (
                <Button variant="secondary" onClick={handleCancelAdding}>
                  Cancelar
                </Button>
              )}

              {addPaymentStep < 2 ? (
                <Button
                  variant="primary"
                  className="flex-1"
                  disabled={
                    (addPaymentStep === 0 && (!currentAmount || Number(currentAmount) <= 0)) ||
                    (addPaymentStep === 1 && currentMethod === 'transferencia' && !currentPreviewUrl)
                  }
                  onClick={() => setAddPaymentStep(addPaymentStep === 0 ? (currentMethod === 'efectivo' ? 2 : 1) : 2)}
                >
                  Continuar
                </Button>
              ) : (
                <Button
                  variant="primary"
                  className="flex-1"
                  size="lg"
                  loading={isCompressing}
                  disabled={isCompressing || isSubmitting}
                  onClick={handleAddPaymentToArray}
                >
                  {isCompressing ? 'Procesando imagen...' : 'Añadir a la cuenta'}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal: confirmar cierre de cuenta */}
      <Modal
        open={showConfirmClose}
        onClose={() => setShowConfirmClose(false)}
        title="Confirmar cierre de cuenta"
        subtitle={`Mesa ${tableNumber} · ${formatMoney(totalToCollect)}`}
        size="sm"
        footer={
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={isSubmitting}
              onClick={() => setShowConfirmClose(false)}
            >
              Cancelar
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              icon={<MdCheck size={18} />}
              onClick={() => {
                setShowConfirmClose(false);
                handleSubmitAll();
              }}
            >
              Sí, cerrar cuenta
            </Button>
          </div>
        }
      >
        <div className="px-5 py-4 space-y-2">
          <p className="text-sm text-slate-600">
            ¿Seguro que deseas cerrar la cuenta de la mesa {tableNumber} con {formatMoney(totalToCollect)} cobrados?
          </p>
          <p className="text-xs text-slate-400">
            La cuenta se marcará como pagada y no se podrá deshacer.
          </p>
        </div>
      </Modal>

      {/* Modal: elegir forma de pago */}
      <Modal
        open={showPaymentMethodPicker}
        onClose={() => setShowPaymentMethodPicker(false)}
        title="Añadir pago"
        subtitle={`Faltan ${formatMoney(remaining)} por registrar`}
        size="md"
      >
        <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setShowPaymentMethodPicker(false);
              handleStartAddingPayment('efectivo');
            }}
            disabled={isSubmitting}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-5 min-h-[130px] text-center transition-colors hover:border-emerald-300 hover:bg-emerald-50/50 disabled:opacity-50"
          >
            <span className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <MdAttachMoney size={26} />
            </span>
            <span className="text-base font-bold text-slate-800">Efectivo</span>
            <span className="text-xs text-slate-500">Registrar un pago en efectivo</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowPaymentMethodPicker(false);
              handleStartAddingPayment('transferencia');
            }}
            disabled={isSubmitting}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-5 min-h-[130px] text-center transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 disabled:opacity-50"
          >
            <span className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <MdPhoneAndroid size={26} />
            </span>
            <span className="text-base font-bold text-slate-800">Transferencia</span>
            <span className="text-xs text-slate-500">Nequi / BREB, con comprobante obligatorio</span>
          </button>
        </div>
      </Modal>

      {/* Modal: detalle de pagos registrados */}
      <Modal
        open={showPaymentsSummary}
        onClose={() => setShowPaymentsSummary(false)}
        title="Pagos registrados"
        subtitle={`${payments.length} pago${payments.length !== 1 ? 's' : ''} · ${formatMoney(totalPaid)}`}
        size="md"
      >
        <div className="px-5 py-4">
          {payments.length === 0 ? (
            <EmptyState
              title="Aún no hay pagos añadidos"
              description="Los pagos que registres aparecerán aquí."
            />
          ) : (
            <div className="space-y-2">
              {payments.map((p, index) => (
                <div key={index} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${p.method === 'efectivo' ? 'bg-emerald-50 text-emerald-600' : 'bg-indigo-50 text-indigo-600'}`}>
                      {p.method === 'efectivo' ? <MdAttachMoney size={20} /> : <MdPhoneAndroid size={20} />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 capitalize">{p.method}</p>
                      {p.method === 'transferencia' && p.file && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <img loading="lazy" decoding="async"
                            src={URL.createObjectURL(p.file)}
                            alt="Comprobante"
                            className="w-12 h-12 object-cover rounded-lg border border-slate-200 cursor-pointer hover:opacity-80 transition-opacity"
                            onClick={() => setFullscreenImage(URL.createObjectURL(p.file!))}
                          />
                          <span className="text-xs text-slate-500">Comprobante adjunto</span>
                        </div>
                      )}
                      {p.transferToLink && (
                        <p className="text-xs text-indigo-600 font-semibold mt-1 truncate">
                          Notificación vinculada: {p.transferToLink.sender} ({p.transferToLink.bank_name || 'Bancolombia/Nequi'})
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-bold text-slate-700">{formatMoney(p.amount)}</span>
                    <IconButton
                      icon={<MdDelete size={18} />}
                      label="Quitar pago"
                      onClick={() => handleRemovePaymentFromArray(index)}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="mt-4 text-xs text-slate-400">Puedes quitar un pago antes de confirmar la cuenta.</p>
        </div>
      </Modal>

      {showQR && <QRModal onClose={() => setShowQR(false)} />}
      {showItemSelection && (
        <PaymentItemsSelectionModal
          items={paymentItems}
          previousAllocations={previousItemAllocations}
          pendingAllocations={pendingItemAllocations}
          method={currentMethod}
          remainingBalance={remaining}
          onClose={() => setShowItemSelection(false)}
          onApply={handleApplyItemAllocations}
        />
      )}

      {fullscreenImage && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/90 backdrop-blur-md" onClick={() => setFullscreenImage(null)}>
          <div className="relative max-w-full max-h-full flex flex-col items-center">
            <button
              onClick={() => setFullscreenImage(null)}
              className="absolute -top-12 right-0 text-white bg-white/20 hover:bg-white/40 p-2 rounded-full transition-colors"
            >
              <MdClose size={24} />
            </button>
            <img loading="lazy" decoding="async" src={fullscreenImage} alt="Comprobante Completo" className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl" />
          </div>
        </div>
      )}
    </div>
  );
};

export default CheckoutModal;
