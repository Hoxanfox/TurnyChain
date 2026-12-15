// =================================================================
// ARCHIVO 2: /src/features/waiter/components/CustomizeOrderItemModal.tsx (ACTUALIZADO)
// =================================================================
import React, { useMemo, useState } from 'react';
import { formatPrice, parsePriceInput } from '../../../utils/formatUtils.ts';
import type { MenuItem, CartItem } from '../../../types/menu';
import type { Accompaniment } from '../../../types/accompaniments';
import type { Ingredient } from '../../../types/ingredients';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../app/store';

// Se define un tipo claro para los datos que devuelve el modal.
interface CustomizationData {
    price: number;
    finalPrice: number;
    selectedAccompaniments: Accompaniment[];
    removedIngredients: Ingredient[];
    notes: string;
    quantity: number; // NUEVO: cantidad del item
}

interface CustomizeOrderItemModalProps {
  item: MenuItem | CartItem;
  onConfirm: (customizationData: CustomizationData) => void;
  onClose: () => void;
  currentQuantity?: number;
}

const CustomizeOrderItemModal: React.FC<CustomizeOrderItemModalProps> = ({ item, onConfirm, onClose, currentQuantity = 0 }) => {
  const { soldOutAccompanimentIds, soldOutIngredientIds } = useSelector((state: RootState) => state.menu);
  const [stockWarning, setStockWarning] = useState('');
  const [isImagePreviewOpen, setIsImagePreviewOpen] = useState(false);
  const menuItems = useSelector((state: RootState) => state.menu.items);
  const [priceInput, setPriceInput] = useState(item.price === 0 ? '' : String(item.price));
  const parsedPrice = parsePriceInput(priceInput);
  const price = parsedPrice ?? 0;
  const [selectedAccompaniments, setSelectedAccompaniments] = useState<Accompaniment[]>(
    'selectedAccompaniments' in item && item.selectedAccompaniments
      ? item.selectedAccompaniments
      : item.accompaniments || []
  );
  const [removedIngredients, setRemovedIngredients] = useState<Ingredient[]>(
    'removedIngredients' in item && item.removedIngredients
      ? item.removedIngredients
      : []
  );
  const [notes, setNotes] = useState(
    'notes' in item && item.notes
      ? item.notes
      : ''
  );
  const [quantity, setQuantity] = useState(
    'quantity' in item && item.quantity
      ? item.quantity
      : 1
  ); // NUEVO: estado para cantidad

  const liveItem = menuItems.find(menuItem => menuItem.id === item.id);
  const availableQuantity = liveItem?.tracks_stock
    ? Math.max(0, (liveItem.available_quantity ?? liveItem.stock_quantity) + currentQuantity)
    : null;

  const handleAccompanimentToggle = (accompaniment: Accompaniment) => {
    setSelectedAccompaniments(prev => 
      prev.find(a => a.id === accompaniment.id)
        ? prev.filter(a => a.id !== accompaniment.id)
        : [...prev, accompaniment]
    );
  };

  const handleIngredientToggle = (ingredient: Ingredient) => {
    setRemovedIngredients(prev =>
      prev.find(i => i.id === ingredient.id)
        ? prev.filter(i => i.id !== ingredient.id)
        : [...prev, ingredient]
    );
  };

  const handlePriceChange = (value: string) => {
    setPriceInput(value);
  };

  const finalPrice = useMemo(() => {
    const includedAccompanimentIds = item.accompaniments?.map(a => a.id) || [];
    const extraCost = selectedAccompaniments
      .filter(a => !includedAccompanimentIds.includes(a.id))
      .reduce((sum, acc) => sum + acc.price, 0);
    return (price + extraCost) * quantity; // Multiplicar por cantidad
  }, [item, selectedAccompaniments, price, quantity]);

  const handleConfirmClick = () => {
    if (parsedPrice === null) return;

    if (availableQuantity !== null && quantity > availableQuantity) {
      const message = `Solo quedan ${availableQuantity} unidades disponibles de ${item.name}.`;
      setStockWarning(message);
      return;
    }
    onConfirm({
        price,
        finalPrice,
        selectedAccompaniments,
        removedIngredients,
        notes,
        quantity // NUEVO: incluir cantidad
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="customize-item-title"
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <h2 id="customize-item-title" className="min-w-0 text-lg font-bold text-slate-900">
            Personalizar: {item.name}
          </h2>
          {item.image_url && (
            <button
              type="button"
              onClick={() => setIsImagePreviewOpen(true)}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 p-1 shadow-sm transition hover:border-indigo-400 hover:bg-indigo-100"
              aria-label={`Ver imagen de ${item.name}`}
            >
              <img loading="lazy" decoding="async" src={item.image_url} alt="" className="h-9 w-9 rounded object-cover" />
            </button>
          )}
        </div>
        
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {/* NUEVO: Selector de Cantidad */}
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                <label className="block text-sm font-medium text-gray-700 mb-2">Cantidad</label>
                <div className="flex items-center justify-center gap-4">
                    <button
                        type="button"
                        onClick={() => setQuantity(Math.max(1, quantity - 1))}
                        className="w-12 h-12 flex items-center justify-center bg-red-500 text-white rounded-full hover:bg-red-600 active:scale-95 transition-all font-bold text-xl shadow-lg disabled:bg-gray-300 disabled:cursor-not-allowed"
                        disabled={quantity <= 1}
                    >
                        −
                    </button>
                    <div className="flex-1 text-center">
                        <span className="text-4xl font-black text-gray-800">{quantity}</span>
                        <p className="text-xs text-gray-500 mt-1">unidades</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                          if (availableQuantity !== null && quantity >= availableQuantity) {
                            setStockWarning(`Solo quedan ${availableQuantity} unidades disponibles de ${item.name}.`);
                            return;
                          }
                          setStockWarning('');
                          setQuantity(quantity + 1);
                        }}
                        disabled={availableQuantity !== null && quantity >= availableQuantity}
                        className="w-12 h-12 flex items-center justify-center bg-green-500 text-white rounded-full hover:bg-green-600 active:scale-95 transition-all font-bold text-xl shadow-lg disabled:bg-gray-300 disabled:cursor-not-allowed"
                    >
                        +
                    </button>
                </div>
                {availableQuantity !== null && (
                  <p className="mt-3 text-center text-sm font-bold text-purple-700">
                    Disponibles: {availableQuantity} unidades
                  </p>
                )}
                {stockWarning && (
                  <div role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-center text-sm font-bold text-red-700">
                    ⚠️ {stockWarning}
                  </div>
                )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="price" className="block text-sm font-semibold text-slate-800">
                      Precio base por unidad
                    </label>
                    <input
                      type="text"
                      id="price"
                      inputMode="decimal"
                      value={priceInput}
                      onChange={(event) => handlePriceChange(event.target.value)}
                      aria-invalid={parsedPrice === null}
                      aria-describedby={parsedPrice === null ? 'price-input-error' : undefined}
                      className="mt-2 block min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                    />
                    {parsedPrice === null && (
                      <p id="price-input-error" role="alert" className="mt-1 text-sm text-red-700">
                        Ingresa un precio válido.
                      </p>
                    )}
                  </div>
                  <div className="w-40 shrink-0 rounded-lg bg-emerald-50 px-3 py-2">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-800">Vista previa</p>
                    <p className="mt-0.5 text-lg font-bold text-emerald-900">
                      {parsedPrice === null ? '—' : formatPrice(price)}
                    </p>
                  </div>
                </div>
            </div>
            <div>
                <h3 className="font-semibold text-sm text-gray-700 mb-2">Ingredientes:</h3>
                <div className="flex flex-wrap gap-2">
                    {(item.ingredients || []).map(ingredient => {
                        const isRemoved = removedIngredients.some(i => i.id === ingredient.id);
                        const isSoldOut = soldOutIngredientIds?.includes(ingredient.id);
                        return (
                            <button
                                key={ingredient.id}
                                type="button"
                                disabled={isSoldOut}
                                onClick={() => handleIngredientToggle(ingredient)}
                                className={`px-3 py-1.5 rounded-full text-sm font-medium transition-all flex items-center gap-1 border-2 ${
                                    isSoldOut
                                        ? 'bg-red-50 border-red-200 text-red-500 opacity-75 cursor-not-allowed line-through'
                                        : isRemoved
                                        ? 'bg-gray-100 border-gray-300 text-gray-500 line-through'
                                        : 'bg-green-50 border-green-200 text-green-700 hover:bg-green-100 hover:border-green-300'
                                }`}
                            >
                                {ingredient.name}
                                {isSoldOut && <span className="text-[10px] uppercase font-bold text-red-500 ml-1">(Agotado)</span>}
                            </button>
                        );
                    })}
                </div>
            </div>
            <div>
                <h3 className="font-semibold text-sm text-gray-700">Acompañantes:</h3>
                <div className="flex flex-wrap gap-2 mt-2">
                    {(item.accompaniments || []).map(acc => {
                      const isSoldOut = soldOutAccompanimentIds?.includes(acc.id);
                      return (
                        <button key={acc.id} onClick={() => !isSoldOut && handleAccompanimentToggle(acc)}
                            disabled={isSoldOut}
                            className={`px-3 py-1 rounded-full text-sm ${isSoldOut ? 'bg-red-100 text-red-500 line-through opacity-75 cursor-not-allowed border border-red-300' : selectedAccompaniments.find(a => a.id === acc.id) ? 'bg-blue-200 text-blue-800' : 'bg-gray-200 text-gray-800'}`}>
                            {acc.name} {isSoldOut && '(Agotado)'}
                        </button>
                      );
                    })}
                </div>
            </div>
            <div>
                <label htmlFor="notes" className="block text-sm font-medium text-gray-700">Notas Adicionales</label>
                <textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 block w-full px-3 py-2 border rounded-md" />
            </div>
        </div>

        {isImagePreviewOpen && item.image_url && (
          <div
                className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4"
                onClick={() => setIsImagePreviewOpen(false)}
                role="dialog"
                aria-modal="true"
                aria-label={`Imagen de ${item.name}`}
          >
                <div
                  className="relative flex max-h-[90vh] w-full max-w-2xl items-center justify-center"
                  onClick={event => event.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => setIsImagePreviewOpen(false)}
                    className="absolute right-0 top-0 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-xl font-black text-slate-700 shadow"
                    aria-label="Cerrar imagen"
                  >
                    ×
                  </button>
                  <img loading="lazy" decoding="async" src={item.image_url} alt={`Imagen de ${item.name}`} className="max-h-[85vh] max-w-full rounded-xl object-contain shadow-2xl" />
                </div>
          </div>
        )}

        <div className="flex shrink-0 flex-col gap-3 border-t border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs text-slate-600">
              {formatPrice(finalPrice / quantity)} × {quantity} {quantity === 1 ? 'unidad' : 'unidades'}
            </p>
            <p className="mt-0.5 text-xl font-bold text-slate-900">
              Total: <span className="text-emerald-800">{formatPrice(finalPrice)}</span>
            </p>
          </div>
          <div className="flex gap-2 sm:shrink-0">
            <button type="button" onClick={onClose} className="min-h-11 flex-1 rounded-lg bg-slate-200 px-4 py-2 font-semibold text-slate-800 transition-colors hover:bg-slate-300 sm:flex-none">Cancelar</button>
            <button type="button" onClick={handleConfirmClick} disabled={parsedPrice === null} className="min-h-11 flex-1 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none">Añadir a la Orden</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CustomizeOrderItemModal;