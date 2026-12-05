import React, { useMemo, useState, useRef } from 'react';
import { MdClose, MdAttachMoney, MdPhoneAndroid, MdCameraAlt, MdDelete, MdAdd, MdImage, MdListAlt } from 'react-icons/md';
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
    // El comprobante es opcional: la evidencia puede ser la notificación BREB
    // vinculada, un comprobante generado o una foto adjunta.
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* HEADER */}
        <div className="bg-gradient-to-r from-gray-900 to-gray-800 text-white p-5 flex justify-between items-center">
          <div>
            <h2 className="text-xl font-bold">💳 Cobrar Mesa {tableNumber}</h2>
            <p className="text-gray-400 text-sm">
              {isGlobalCheckout ? `Pago global para ${targetOrderIds.length} comandas` : 'Pagos de la orden'}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setShowQR(true)}
              className="p-2 bg-gray-800 text-indigo-400 rounded-full hover:bg-gray-700 hover:text-indigo-300 transition-colors"
              title="Mostrar QR"
              disabled={isSubmitting}
            >
              <FaQrcode size={24} />
            </button>
            <button
              onClick={onClose}
              className="p-2 bg-gray-800 rounded-full hover:bg-gray-700 hover:text-red-400 transition-colors"
              disabled={isSubmitting}
            >
              <MdClose size={24} />
            </button>
          </div>
        </div>

        {paymentState === 'summary' ? (
          /* VISTA PRINCIPAL: RESUMEN Y LISTA DE PAGOS */
          <div className="flex flex-col flex-grow overflow-hidden">
            {/* SALDOS */}
            <div className="bg-gray-50 p-6 text-center border-b border-gray-200">
              <div className="flex justify-between items-center mb-2">
                <span className="text-gray-500 font-semibold">Total:</span>
                <span className="text-xl font-bold text-gray-800">{formatMoney(orderTotal)}</span>
              </div>
              <div className="flex items-center justify-between gap-3 mb-2">
                <label htmlFor="checkout-tip" className="text-gray-500 font-semibold">Propina:</label>
                <div className="relative w-36">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-bold">$</span>
                  <input
                    id="checkout-tip"
                    type="number"
                    min="0"
                    step="100"
                    value={tipAmount}
                    onChange={(event) => {
                      const value = event.target.value;
                      setTipAmount(value === '' ? '' : Math.max(0, Number(value)));
                    }}
                    disabled={isSubmitting}
                    placeholder="0"
                    className="w-full pl-7 pr-2 py-1.5 bg-white border border-gray-300 rounded-lg text-right font-bold text-gray-800 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              {tip > 0 && (
                <div className="flex justify-between items-center mb-2 text-sm text-indigo-700">
                  <span className="font-semibold">Total con propina:</span>
                  <span className="font-black">{formatMoney(totalToCollect)}</span>
                </div>
              )}
              <div className="flex justify-between items-center mb-2">
                <span className="text-gray-500 font-semibold">Pagado:</span>
                <span className="text-xl font-bold text-green-600">{formatMoney(totalPaid)}</span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-gray-200">
                <span className="text-gray-600 font-black text-lg">Restante:</span>
                <span className={`text-2xl font-black ${remaining === 0 ? 'text-green-600' : 'text-red-500'}`}>
                  {formatMoney(remaining)}
                </span>
              </div>
            </div>

            {/* LISTA DE PAGOS */}
            <div className="p-4 overflow-y-auto flex-grow bg-white">
              <h3 className="font-bold text-gray-700 mb-3 text-sm uppercase tracking-wide">Pagos Añadidos</h3>
              {payments.length === 0 ? (
                <div className="text-center p-4 bg-gray-50 rounded-lg text-gray-400 border border-dashed border-gray-300">
                  Aún no hay pagos añadidos.
                </div>
              ) : (
                <div className="space-y-2">
                  {payments.map((p, index) => (
                    <div key={index} className="flex justify-between items-center p-3 border border-gray-200 rounded-xl bg-gray-50 shadow-sm">
                      <div className="flex items-center gap-3">
                        {p.method === 'efectivo' ? (
                          <div className="bg-green-100 p-2 rounded-full text-green-700"><MdAttachMoney size={20}/></div>
                        ) : (
                          <div className="bg-blue-100 p-2 rounded-full text-blue-700"><MdPhoneAndroid size={20}/></div>
                        )}
                        <div>
                          <p className="font-bold text-gray-800 capitalize">{p.method}</p>
                          {p.method === 'transferencia' && p.file && (
                            <div className="mt-2">
                              <p className="text-xs text-gray-500 mb-1">📷 Comprobante adjunto:</p>
                              <img 
                                src={URL.createObjectURL(p.file)} 
                                alt="Comprobante" 
                                className="w-16 h-16 object-cover rounded-md border border-gray-300 cursor-pointer hover:opacity-80 transition-opacity" 
                                onClick={() => setFullscreenImage(URL.createObjectURL(p.file!))}
                              />
                            </div>
                          )}
                          {p.transferToLink && (
                            <p className="text-xs text-indigo-600 font-semibold mt-1">
                              🔗 Notificación Vinculada: <br/>{p.transferToLink.sender} ({p.transferToLink.bank_name || 'Bancolombia/Nequi'})
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-black text-gray-700">{formatMoney(p.amount)}</span>
                        <button
                          onClick={() => handleRemovePaymentFromArray(index)}
                          className="text-red-400 hover:text-red-600 p-1 bg-white rounded-full shadow-sm"
                        >
                          <MdDelete size={20}/>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* BOTONES PARA AÑADIR PAGOS */}
              {remaining > 0 && (
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => handleStartAddingPayment('efectivo')}
                    className="flex-1 py-3 bg-green-50 text-green-700 font-bold rounded-xl border border-green-200 hover:bg-green-100 transition-colors flex justify-center items-center gap-1"
                  >
                    <MdAdd /> Efectivo
                  </button>
                  <button
                    onClick={() => handleStartAddingPayment('transferencia')}
                    className="flex-1 py-3 bg-blue-50 text-blue-700 font-bold rounded-xl border border-blue-200 hover:bg-blue-100 transition-colors flex justify-center items-center gap-1"
                  >
                    <MdAdd /> Transf.
                  </button>
                </div>
              )}
            </div>

            {/* ERROR SUMMARY */}
            {error && (
              <div className="mx-6 my-2 p-3 bg-red-50 border-2 border-red-300 rounded-lg">
                <p className="text-sm text-red-700 font-semibold">⚠️ {error}</p>
              </div>
            )}

            {/* FOOTER CONFIRMAR TODO */}
            <div className="p-4 border-t border-gray-200 bg-gray-50">
              <button
                onClick={handleSubmitAll}
                disabled={isSubmitting || remaining > 0}
                className={`w-full py-4 rounded-xl font-black text-lg shadow-lg flex items-center justify-center gap-2 transition-all ${
                  isSubmitting || remaining > 0
                    ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                    : 'bg-gradient-to-r from-indigo-600 to-purple-700 hover:from-indigo-700 hover:to-purple-800 text-white shadow-indigo-300'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full"></span>
                    <span>PROCESANDO...</span>
                  </>
                ) : (
                  <>✅ CONFIRMAR Y CERRAR CUENTA</>
                )}
              </button>
            </div>
          </div>
        ) : (
          /* VISTA SECUNDARIA: FORMULARIO AÑADIR PAGO */
          <div className="flex flex-col flex-grow overflow-y-auto">
            <div className="bg-gray-100 p-4 border-b border-gray-200 flex items-center gap-3">
              <button onClick={handleCancelAdding} className="text-gray-500 hover:text-gray-800">
                <MdClose size={24} />
              </button>
              <h3 className="font-bold text-gray-700 capitalize">Añadir Pago: {currentMethod}</h3>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label htmlFor="checkout-payment-amount" className="block text-sm font-semibold text-gray-600">
                    Monto a pagar
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowItemSelection(true)}
                    disabled={paymentItems.length === 0 || isSubmitting}
                    aria-label="Abrir lista de ítems para calcular el monto"
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <MdListAlt aria-hidden="true" focusable="false" className="text-xl" />
                  </button>
                </div>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-bold">$</span>
                  <input
                    id="checkout-payment-amount"
                    type="number"
                    value={currentAmount}
                    onChange={(e) => {
                      const val = e.target.value === '' ? '' : Number(e.target.value);
                      setPendingItemAllocations([]);
                      setCurrentAmount(val);
                      if (currentMethod === 'transferencia' && typeof val === 'number') {
                        searchMatchingTransfers(val);
                      }
                    }}
                    max={remaining}
                    className="w-full pl-8 pr-4 py-3 bg-gray-50 border-2 border-gray-200 rounded-xl font-bold text-gray-800 focus:outline-none focus:border-indigo-500 transition-colors"
                  />
                </div>
                {pendingItemAllocations.length > 0 && (
                  <p className="mt-1 text-xs font-medium text-amber-800">
                    Monto calculado con {pendingItemAllocations.length} ítems. Si lo editas, se quitará esa selección visual.
                  </p>
                )}
                <div className="mt-2 text-right">
                  <button 
                    onClick={() => {
                      setCurrentAmount(remaining);
                      setPendingItemAllocations([]);
                    }}
                    className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded hover:bg-indigo-100"
                  >
                    Pagar Restante ({formatMoney(remaining)})
                  </button>
                </div>
              </div>

              {currentMethod === 'transferencia' && (
                <div>
                  <div className="mb-4">
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-sm font-semibold text-gray-600">Transferencias Nequi/BREB Encontradas</label>
                      <button 
                        onClick={() => searchMatchingTransfers(Number(currentAmount))}
                        disabled={isSearchingTransfers || !currentAmount}
                        className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded hover:bg-indigo-100 disabled:opacity-50"
                      >
                        {isSearchingTransfers ? 'Buscando...' : 'Buscar de nuevo'}
                      </button>
                    </div>
                    {isSearchingTransfers ? (
                      <p className="text-xs text-gray-500">Buscando transferencias por {formatMoney(Number(currentAmount))}...</p>
                    ) : selectedTransferForCurrentPayment ? (
                      <div className="p-3 rounded-lg border-2 border-indigo-400 bg-indigo-50 shadow-sm transition-all animate-fade-in">
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-bold text-indigo-800">✅ Notificación Vinculada</span>
                          <span className="text-xs text-indigo-600">{new Date(selectedTransferForCurrentPayment.timestamp).toLocaleTimeString()}</span>
                        </div>
                        <p className="text-sm text-indigo-900 mb-2">
                          De: {selectedTransferForCurrentPayment.sender} <span className="font-bold opacity-80">({selectedTransferForCurrentPayment.bank_name || 'Bancolombia/Nequi'})</span>
                        </p>
                        <button
                          onClick={handleUnlinkBrebTransfer}
                          className="w-full bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-700 font-bold py-1.5 rounded-lg text-sm transition-colors"
                        >
                          Cambiar / Desvincular
                        </button>
                      </div>
                    ) : matchingTransfers.length > 0 ? (
                      <div className="space-y-2">
                        {matchingTransfers.map((t) => (
                          <div 
                            key={t.id} 
                            className="p-3 rounded-lg border bg-gray-50 border-gray-200 shadow-sm hover:border-indigo-300 transition-colors"
                          >
                            <div className="flex justify-between items-center">
                              <span className="font-bold text-gray-700">Llegó pago de {formatMoney(t.amount)}</span>
                              <span className="text-xs text-gray-500">{new Date(t.timestamp).toLocaleTimeString()}</span>
                            </div>
                            <p className="text-sm text-gray-600">
                              De: {t.sender} <span className="font-bold opacity-80">({t.bank_name || 'Bancolombia/Nequi'})</span>
                            </p>
                            <button
                              onClick={() => handleLinkBrebTransfer(t)}
                              disabled={isSearchingTransfers || isSubmitting}
                              className="mt-2 w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-1.5 rounded-lg text-sm transition-colors"
                            >
                              Vincular Notificación
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-gray-500 bg-gray-50 p-2 rounded">No se detectaron pagos recientes por este monto exacto.</p>
                    )}
                  </div>

                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-sm font-semibold text-gray-600">
                      Comprobante (opcional)
                    </label>
                    {(selectedTransferForCurrentPayment || Number(currentAmount) > 0) && (
                      <GenerateTransferReceiptButton
                        transfer={selectedTransferForCurrentPayment as ReceiptTransferInfo | null}
                        amount={Number(currentAmount) || 0}
                        orderNumber={targetOrderIds.length > 1 ? `${targetOrderIds.length} comandas` : orderId}
                        cashierName={currentUserName}
                        disabled={isCompressing || isSubmitting}
                        onGenerated={handleGeneratedReceipt}
                        onError={setError}
                      />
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
                      <div className="flex gap-2 w-full mt-2">
                      <button
                        onClick={() => cameraInputRef.current?.click()}
                        disabled={isCompressing || isSubmitting}
                        className={`flex-1 h-28 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-2 transition-all ${
                          isCompressing
                            ? 'border-blue-400 bg-blue-50 cursor-wait text-blue-600'
                            : 'border-gray-300 text-gray-500 hover:bg-blue-50 hover:border-blue-400 hover:text-blue-600 active:scale-95'
                        }`}
                      >
                        {isCompressing ? (
                          <div className="animate-spin rounded-full h-7 w-7 border-4 border-blue-600 border-t-transparent"></div>
                        ) : (
                          <>
                            <MdCameraAlt size={32} />
                            <div className="text-center">
                              <span className="font-bold text-sm block">Tomar Foto</span>
                            </div>
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isCompressing || isSubmitting}
                        className={`flex-1 h-28 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-2 transition-all ${
                          isCompressing
                            ? 'border-blue-400 bg-blue-50 cursor-wait text-blue-600'
                            : 'border-gray-300 text-gray-500 hover:bg-blue-50 hover:border-blue-400 hover:text-blue-600 active:scale-95'
                        }`}
                      >
                        {isCompressing ? (
                          <div className="animate-spin rounded-full h-7 w-7 border-4 border-blue-600 border-t-transparent"></div>
                        ) : (
                          <>
                            <MdImage size={32} />
                            <div className="text-center">
                              <span className="font-bold text-sm block">Adjuntar Archivo</span>
                            </div>
                          </>
                        )}
                      </button>
                      </div>
                      <p className="mt-2 text-center text-xs text-gray-400">Sin comprobante adjunto (opcional)</p>
                    </>
                  ) : (
                    <div className="relative rounded-2xl overflow-hidden border-2 border-green-300 shadow-md">
                      <img src={currentPreviewUrl} alt="Comprobante" className="w-full h-40 object-cover" />
                      <button
                        onClick={handleRemovePhoto}
                        disabled={isSubmitting}
                        title="Quitar comprobante"
                        className="absolute top-2 right-2 bg-red-600 text-white px-2.5 py-1.5 rounded-full shadow-lg hover:bg-red-700 transition-all active:scale-90 flex items-center gap-1"
                      >
                        <MdDelete size={18} />
                        <span className="text-xs font-bold">Quitar</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
                  <p className="text-xs text-red-700 font-semibold text-center">{error}</p>
                </div>
              )}

              <button
                onClick={handleAddPaymentToArray}
                disabled={isCompressing || isSubmitting}
                className={`w-full mt-4 py-3 font-bold rounded-xl shadow transition-colors ${
                  isCompressing || isSubmitting
                    ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                    : 'bg-gray-900 text-white hover:bg-gray-800'
                }`}
              >
                {isCompressing ? 'Procesando imagen...' : 'Añadir a la cuenta'}
              </button>
            </div>
          </div>
        )}
      </div>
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
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md" onClick={() => setFullscreenImage(null)}>
          <div className="relative max-w-full max-h-full animate-fade-in flex flex-col items-center">
            <button 
              onClick={() => setFullscreenImage(null)}
              className="absolute -top-12 right-0 text-white bg-white/20 hover:bg-white/40 p-2 rounded-full transition-colors"
            >
              <MdClose size={24} />
            </button>
            <img src={fullscreenImage} alt="Comprobante Completo" className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl" />
          </div>
        </div>
      )}
    </div>
  );
};

export default CheckoutModal;
