// =================================================================
// ARCHIVO 2: /src/features/waiter/components/CurrentOrder.tsx (MEJORADO)
// =================================================================
import React, { useEffect, useState } from 'react';
import type { CartItem } from '../../../types/menu';
import type { Table } from '../../../types/tables';
import { formatPrice, parsePriceInput } from '../../../utils/formatUtils.ts';

interface CurrentOrderProps {
  cart: CartItem[];
  tableId: string;
  tables: Table[];
  orderType: string; // "mesa" | "llevar" | "domicilio"
  onTableChange: (value: string) => void;
  onCartAction: (item: CartItem, action: 'delete') => void;
  onSendOrderWithoutCharge: (customerName?: string) => void;
  onEditItem: (item: CartItem) => void;
  onUpdateItemPrice?: (cartItemId: string, newPrice: number) => void;
  onIncrementQuantity?: (cartItemId: string) => void; // Nueva función
  onDecrementQuantity?: (cartItemId: string) => void; // Nueva función
  onToggleTakeout?: (cartItemId: string) => void; // Nueva función para toggle is_takeout
}

const CurrentOrder: React.FC<CurrentOrderProps> = ({
  cart,
  tableId,
  tables: _tables,
  orderType,
  onTableChange: _onTableChange,
  onCartAction,
  onSendOrderWithoutCharge,
  onEditItem,
  onUpdateItemPrice,
  onIncrementQuantity,
  onDecrementQuantity,
  onToggleTakeout
}) => {
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [tempPriceInput, setTempPriceInput] = useState('');
  const [takeoutName, setTakeoutName] = useState('');

  const total = cart.reduce((sum, item) => sum + item.finalPrice, 0);
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const parsedTempPrice = parsePriceInput(tempPriceInput);
  const tempPriceError = parsedTempPrice === null
    ? 'Ingresa un precio válido.'
    : parsedTempPrice <= 0
    ? 'El precio debe ser mayor que cero.'
    : null;

  useEffect(() => {
    if (orderType !== 'llevar') setTakeoutName('');
  }, [orderType]);

  const handleStartEditPrice = (item: CartItem) => {
    setEditingPriceId(item.cartItemId);
    setTempPriceInput(String(item.finalPrice));
  };

  const handleSavePrice = (item: CartItem) => {
    if (!onUpdateItemPrice || parsedTempPrice === null || parsedTempPrice <= 0) return;

    onUpdateItemPrice(item.cartItemId, parsedTempPrice);
    setEditingPriceId(null);
  };

  const handleCancelEditPrice = () => {
    setEditingPriceId(null);
    setTempPriceInput('');
  };


  return (
    <div className="flex h-full min-h-0 flex-col pb-3">
      <div className="mb-3 mt-3 flex shrink-0 items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-indigo-900">Tu pedido</h2>
        {cart.length > 0 && (
          <span className="rounded-full bg-indigo-100 px-3 py-1 text-sm font-semibold text-indigo-800">
            {totalItems} {totalItems === 1 ? 'producto' : 'productos'}
          </span>
        )}
      </div>

      {orderType === 'llevar' && (
        <div className="mb-3 shrink-0 rounded-2xl border border-amber-200 bg-amber-50 p-3">
          <label htmlFor="takeout-customer-name" className="mb-1.5 block text-sm font-semibold text-slate-900">
            Nombre para reclamar <span className="text-red-700">*</span>
          </label>
          <input
            id="takeout-customer-name"
            type="text"
            value={takeoutName}
            onChange={event => setTakeoutName(event.target.value)}
            placeholder="Nombre de la persona"
            maxLength={80}
            aria-required="true"
            className="min-h-11 w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
            required
          />
          <p className="mt-1 text-xs text-slate-600">Este nombre aparecerá en la comanda.</p>
        </div>
      )}

      {orderType === 'mesa' && !tableId && (
        <div className="mb-3 shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
          <p className="text-center text-sm font-medium text-amber-900">
            Selecciona una mesa para continuar.
          </p>
        </div>
      )}

      <div className="mb-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
        {cart.length === 0 && (
          <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center">
            <p className="font-semibold text-slate-700">Aún no hay productos</p>
            <p className="mt-1 text-sm text-slate-500">Agrégalos desde el menú.</p>
          </div>
        )}
        {cart.map((item) => {
          const removedIngredients = item.removedIngredients || [];
          const selectedAccompaniments = item.selectedAccompaniments || [];
          const selectedIngredients = (item.ingredients || []).filter(
            ingredient => !removedIngredients.some(removed => removed.id === ingredient.id)
          );
          const itemDestination = orderType === 'llevar'
            ? 'Para llevar'
            : orderType === 'domicilio'
            ? 'Domicilio'
            : item.is_takeout
            ? 'Para llevar'
            : 'En mesa';
          const itemAccentClass = itemDestination === 'En mesa'
            ? 'border-l-4 border-emerald-200 border-l-emerald-600 bg-emerald-50/40'
            : itemDestination === 'Para llevar'
            ? 'border-l-4 border-amber-200 border-l-amber-500 bg-amber-50/40'
            : 'border-l-4 border-violet-200 border-l-violet-500 bg-violet-50/40';

          return (
            <div
              key={item.cartItemId}
              className={`rounded-2xl border border-slate-200 p-3 shadow-sm ${itemAccentClass}`}
            >
              <div className="flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                    {item.image_url ? (
                      <img loading="lazy" decoding="async"
                        src={item.image_url}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-400" aria-hidden="true">
                        <svg className="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 3v7a4 4 0 0 0 8 0V3m-4 0v18m10-18v18m0-18c2 2 3 5 3 8h-3" />
                        </svg>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="break-words text-sm font-bold text-slate-900">{item.name}</h3>
                  </div>

                  {editingPriceId === item.cartItemId ? (
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-slate-500">$</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={tempPriceInput}
                          onChange={(event) => setTempPriceInput(event.target.value)}
                          aria-label={`Nuevo total para ${item.name}`}
                          aria-invalid={tempPriceError !== null}
                          aria-describedby={tempPriceError ? 'cart-item-price-error' : undefined}
                          className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleSavePrice(item)}
                          disabled={tempPriceError !== null}
                          aria-label="Guardar precio"
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelEditPrice}
                          aria-label="Cancelar edición del precio"
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-red-700 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                        >
                          ✕
                        </button>
                      </div>
                      {tempPriceError && (
                        <span id="cart-item-price-error" role="alert" className="text-right text-xs text-red-700">
                          {tempPriceError}
                        </span>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onUpdateItemPrice && handleStartEditPrice(item)}
                      aria-label={onUpdateItemPrice ? `Editar total de ${item.name}` : `Total de ${item.name}`}
                      className={`shrink-0 text-right ${onUpdateItemPrice ? 'cursor-pointer hover:opacity-75' : 'cursor-default'}`}
                      disabled={!onUpdateItemPrice}
                    >
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        Total
                      </span>
                      <span className="text-sm font-bold text-indigo-700">
                        {formatPrice(item.finalPrice)}
                      </span>
                    </button>
                  )}
                </div>

                <section className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Destino</h4>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                    itemDestination === 'Para llevar'
                      ? 'bg-amber-100 text-amber-900'
                      : itemDestination === 'Domicilio'
                      ? 'bg-purple-100 text-purple-900'
                      : 'bg-emerald-100 text-emerald-900'
                  }`}>
                    {itemDestination}
                  </span>
                </section>

                <div className="grid gap-2 sm:grid-cols-2">
                  <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-2.5">
                    <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Ingredientes
                    </h4>
                    {selectedIngredients.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedIngredients.map(ingredient => (
                          <span
                            key={ingredient.id}
                            className="inline-flex max-w-full items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-xs text-emerald-900"
                          >
                            <span className="break-words">{ingredient.name}</span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Sin ingredientes incluidos</p>
                    )}
                  </section>

                  <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-2.5">
                    <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Acompañantes
                    </h4>
                    {selectedAccompaniments.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedAccompaniments.map(accompaniment => (
                          <span
                            key={accompaniment.id}
                            className="inline-flex max-w-full items-center gap-1 rounded-lg bg-indigo-50 px-2 py-1 text-xs text-indigo-900"
                          >
                            <span className="break-words">{accompaniment.name}</span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Sin acompañantes seleccionados</p>
                    )}
                  </section>
                </div>

                {item.notes && (
                  <section className="rounded-xl border-l-2 border-amber-400 bg-amber-50 px-3 py-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-900">Nota</h4>
                    <p className="mt-1 break-words text-sm text-amber-950">{item.notes}</p>
                  </section>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  {onIncrementQuantity && onDecrementQuantity ? (
                    <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                      <span className="pl-2 text-xs font-medium text-slate-600">Cantidad</span>
                      <button
                        type="button"
                        onClick={() => onDecrementQuantity(item.cartItemId)}
                        disabled={item.quantity <= 1}
                        aria-label={`Quitar una unidad de ${item.name}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-lg font-bold text-slate-700 transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="min-w-6 text-center text-sm font-bold text-slate-900" aria-label={`Cantidad ${item.quantity}`}>
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onIncrementQuantity(item.cartItemId)}
                        aria-label={`Agregar una unidad de ${item.name}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-lg font-bold text-slate-700 transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700"
                      >
                        +
                      </button>
                    </div>
                  ) : (
                    <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700">
                      Cantidad: {item.quantity}
                    </span>
                  )}

                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    {orderType === 'mesa' && onToggleTakeout && (
                      <button
                        type="button"
                        onClick={() => onToggleTakeout(item.cartItemId)}
                        aria-label={`Cambiar ${item.name} a ${item.is_takeout ? 'consumo en mesa' : 'para llevar'}`}
                        title={item.is_takeout ? 'Cambiar a consumo en mesa' : 'Cambiar a para llevar'}
                        className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 ${
                          item.is_takeout
                            ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                        }`}
                      >
                        {item.is_takeout ? (
                          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 10h18M5 10V6h14v4M5 10v8m14-8v8M8 18v2m8-2v2" />
                          </svg>
                        ) : (
                          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M5 8h14l-1 12H6L5 8Zm4 0a3 3 0 0 1 6 0" />
                          </svg>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onEditItem(item)}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-indigo-200 bg-white text-indigo-700 transition-colors hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
                      aria-label={`Editar ${item.name}, ingredientes y acompañantes`}
                      title="Modificar producto"
                    >
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="m16.862 4.487 2.651 2.651M5 19l4.5-1 10.6-10.6a1.875 1.875 0 0 0-2.65-2.65L6.85 15.35 5 19Z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCartAction(item, 'delete')}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-red-200 bg-white text-red-700 transition-colors hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                      aria-label={`Eliminar ${item.name}`}
                      title="Eliminar producto"
                    >
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="shrink-0 space-y-3 border-t border-slate-200 bg-white px-3 py-3 sm:px-4">
        <div className="flex items-center justify-between gap-3">
          <span className="font-semibold text-slate-800">Total del pedido</span>
          <span className="text-xl font-extrabold text-indigo-800">
            {formatPrice(total)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onSendOrderWithoutCharge(orderType === 'llevar' ? takeoutName.trim() : undefined)}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 font-bold text-white shadow-sm transition-colors hover:bg-amber-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
          disabled={!tableId || cart.length === 0 || (orderType === 'llevar' && takeoutName.trim() === '')}
        >
          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13" />
          </svg>
          Enviar sin cobrar
        </button>
      </div>
    </div>
  );
};

export default CurrentOrder;
