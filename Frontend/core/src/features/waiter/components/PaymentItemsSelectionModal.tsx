import React, { useMemo, useState } from 'react';
import { MdClose } from 'react-icons/md';

export type ItemPaymentMethod = 'efectivo' | 'transferencia';

export interface PaymentItemOption {
  key: string;
  orderId: string;
  orderLabel: string;
  name: string;
  quantity: number;
  total: number;
}

export interface ItemPaymentAllocation {
  itemKey: string;
  orderId: string;
  amount: number;
  method: ItemPaymentMethod;
}

interface PaymentItemsSelectionModalProps {
  items: PaymentItemOption[];
  previousAllocations: ItemPaymentAllocation[];
  pendingAllocations: ItemPaymentAllocation[];
  method: ItemPaymentMethod;
  remainingBalance: number;
  onClose: () => void;
  onApply: (allocations: ItemPaymentAllocation[]) => void;
}

const formatMoney = (amount: number) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
  }).format(amount);

const PaymentItemsSelectionModal: React.FC<PaymentItemsSelectionModalProps> = ({
  items,
  previousAllocations,
  pendingAllocations,
  method,
  remainingBalance,
  onClose,
  onApply,
}) => {
  const [selectedAmounts, setSelectedAmounts] = useState<Record<string, string>>(() =>
    pendingAllocations.reduce<Record<string, string>>((amounts, allocation) => {
      amounts[allocation.itemKey] = String(allocation.amount);
      return amounts;
    }, {})
  );

  const previousPaymentTotals = useMemo(() => {
    const totals = new Map<string, { amount: number; cash: number; transfer: number }>();

    previousAllocations.forEach((allocation) => {
      const current = totals.get(allocation.itemKey) || { amount: 0, cash: 0, transfer: 0 };
      current.amount += allocation.amount;
      if (allocation.method === 'efectivo') current.cash += allocation.amount;
      else current.transfer += allocation.amount;
      totals.set(allocation.itemKey, current);
    });

    return totals;
  }, [previousAllocations]);

  const getSelectedAmount = (itemKey: string) => {
    const rawAmount = selectedAmounts[itemKey] || '';
    const amount = rawAmount === '' ? 0 : Number(rawAmount);
    return Number.isFinite(amount) ? amount : 0;
  };

  const selectedTotal = items.reduce((total, item) => total + getSelectedAmount(item.key), 0);
  const itemAmountInvalid = items.some((item) => {
    const selectedAmount = getSelectedAmount(item.key);
    const paidAmount = previousPaymentTotals.get(item.key)?.amount || 0;
    return selectedAmount < 0 || selectedAmount > Math.max(0, item.total - paidAmount) + 0.01;
  });
  const orderBalanceExceeded = selectedTotal > remainingBalance + 0.01;
  const selectionInvalid = itemAmountInvalid || orderBalanceExceeded;
  const methodColor = method === 'efectivo'
    ? 'text-emerald-800 bg-emerald-100'
    : 'text-blue-800 bg-blue-100';

  const toggleItem = (item: PaymentItemOption) => {
    const selectedAmount = getSelectedAmount(item.key);
    if (selectedAmount > 0) {
      setSelectedAmounts((current) => ({ ...current, [item.key]: '' }));
      return;
    }

    const paidAmount = previousPaymentTotals.get(item.key)?.amount || 0;
    const itemBalance = Math.max(0, item.total - paidAmount);
    const otherSelectedTotal = selectedTotal - selectedAmount;
    const availableBalance = Math.max(0, remainingBalance - otherSelectedTotal);
    const amountToSelect = Math.min(itemBalance, availableBalance);

    if (amountToSelect > 0) {
      setSelectedAmounts((current) => ({ ...current, [item.key]: String(amountToSelect) }));
    }
  };

  const handleApply = () => {
    if (selectedTotal <= 0 || selectionInvalid) return;

    onApply(items.flatMap((item) => {
      const amount = getSelectedAmount(item.key);
      return amount > 0
        ? [{ itemKey: item.key, orderId: item.orderId, amount, method }]
        : [];
    }));
  };

  const paymentMethodLabel = method === 'efectivo' ? 'Efectivo' : 'Transferencia';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-items-title"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div>
            <h2 id="payment-items-title" className="text-lg font-bold text-slate-900">
              Seleccionar ítems
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Selecciona el total o escribe un abono por producto.
            </p>
            <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${methodColor}`}>
              Se añadirá como {paymentMethodLabel.toLowerCase()}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selección de ítems"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
          >
            <MdClose aria-hidden="true" focusable="false" className="text-xl" />
          </button>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-4">
          {items.map((item) => {
            const previous = previousPaymentTotals.get(item.key) || { amount: 0, cash: 0, transfer: 0 };
            const itemBalance = Math.max(0, item.total - previous.amount);
            const selectedAmount = getSelectedAmount(item.key);
            const isFullyPaid = itemBalance <= 0.01;
            const isSelectedInFull = selectedAmount > 0 && selectedAmount >= itemBalance - 0.01;

            return (
              <article
                key={item.key}
                className={`rounded-xl border p-3 transition-colors ${
                  isFullyPaid
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : selectedAmount > 0
                      ? method === 'efectivo'
                        ? 'border-emerald-300 bg-emerald-50/50'
                        : 'border-blue-300 bg-blue-50/50'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <p className="mb-1 text-xs font-semibold text-slate-500">{item.orderLabel}</p>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold text-slate-900 ${isFullyPaid || isSelectedInFull ? 'line-through decoration-2' : ''}`}>
                      {item.quantity} × {item.name}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      Total: {formatMoney(item.total)}
                    </p>

                    {(previous.cash > 0 || previous.transfer > 0) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {previous.cash > 0 && (
                          <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">
                            Efectivo · {formatMoney(previous.cash)}
                          </span>
                        )}
                        {previous.transfer > 0 && (
                          <span className="rounded-full bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-800">
                            Transferencia · {formatMoney(previous.transfer)}
                          </span>
                        )}
                      </div>
                    )}

                    <p className={`mt-1 text-xs font-medium ${isFullyPaid ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {isFullyPaid
                        ? 'Marcado como cubierto'
                        : `Pendiente: ${formatMoney(itemBalance)}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedAmount > 0}
                      disabled={isFullyPaid}
                      onChange={() => toggleItem(item)}
                      aria-label={`Seleccionar el saldo completo de ${item.name}`}
                      className="h-5 w-5 accent-amber-700"
                    />
                    <div className="w-32">
                      <label htmlFor={`payment-item-amount-${item.key}`} className="sr-only">
                        Abono para {item.name}
                      </label>
                      <input
                        id={`payment-item-amount-${item.key}`}
                        type="number"
                        min="0"
                        max={itemBalance}
                        step="1"
                        inputMode="numeric"
                        value={selectedAmounts[item.key] || ''}
                        disabled={isFullyPaid}
                        onChange={(event) => {
                          setSelectedAmounts((current) => ({
                            ...current,
                            [item.key]: event.target.value,
                          }));
                        }}
                        placeholder="Abono"
                        className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-right text-sm font-semibold text-slate-800 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                </div>
                {selectedAmount > 0 && (
                  <p className={`mt-2 text-right text-xs font-bold ${method === 'efectivo' ? 'text-emerald-800' : 'text-blue-800'}`}>
                    En este pago ({paymentMethodLabel.toLowerCase()}): {formatMoney(selectedAmount)}
                  </p>
                )}
              </article>
            );
          })}

          {selectionInvalid && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              El valor seleccionado supera el saldo disponible de la comanda o de un ítem.
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 p-4">
          <div>
            <p className="text-xs font-semibold text-slate-500">Total seleccionado</p>
            <p className="text-lg font-black text-slate-900">{formatMoney(selectedTotal)}</p>
          </div>
          <div className="flex flex-1 justify-end gap-2 sm:flex-none">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-white"
            >
              Volver
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={selectedTotal <= 0 || selectionInvalid}
              className="min-h-11 rounded-lg bg-amber-700 px-4 text-sm font-bold text-white transition-colors hover:bg-amber-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              Usar selección
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
};

export default PaymentItemsSelectionModal;
