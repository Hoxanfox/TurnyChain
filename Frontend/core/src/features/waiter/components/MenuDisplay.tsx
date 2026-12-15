// =================================================================
// ARCHIVO 9: /src/features/waiter/components/MenuDisplay.tsx (ACTUALIZADO)
// =================================================================
import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { FaPlus, FaUtensils } from 'react-icons/fa';
import { fetchMenu } from '../../admin/components/menu/api/menuSlice.ts';
import type { AppDispatch, RootState } from '../../../app/store';
import type { MenuItem } from '../../../types/menu';
import { formatPrice } from '../../../utils/formatUtils.ts';
import MenuHelpModal from './MenuHelpModal';
import MenuSearchBar from './MenuSearchBar';

interface MenuDisplayProps {
  onAddToCart: (item: MenuItem) => void;
}

const MenuDisplay: React.FC<MenuDisplayProps> = ({ onAddToCart }) => {
  const dispatch = useDispatch<AppDispatch>();
  const { items: menuItems, status: menuStatus, soldOutMenuIds, soldOutAccompanimentIds, soldOutIngredientIds } = useSelector((state: RootState) => state.menu);

  // Estados para filtros y búsqueda
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [previewItem, setPreviewItem] = useState<MenuItem | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setIsHelpOpen(false), []);

  useEffect(() => {
    if (menuStatus === 'idle') {
      dispatch(fetchMenu());
    }
  }, [menuStatus, dispatch]);

  // Extraer categorías únicas del menú
  const categories = useMemo(() => {
    const categoryMap = new Map<string, { id: string; name: string; image: string }>();

    menuItems.forEach(item => {
      if (item.category_id && !categoryMap.has(item.category_id)) {
        categoryMap.set(item.category_id, {
          id: item.category_id,
          name: item.category_name || `Categoría ${item.category_id}`,
          image: item.category_image_url || ''
        });
      }
    });

    return Array.from(categoryMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [menuItems]);

  // Filtrar y ordenar items
  const filteredAndSortedItems = useMemo(() => {
    let filtered = menuItems.filter(item => item.is_available);

    // Filtrar por categoría
    if (selectedCategory) {
      filtered = filtered.filter(item => item.category_id === selectedCategory);
    }

    // Filtrar por búsqueda
    if (searchTerm.trim()) {
      const searchLower = searchTerm.toLowerCase();
      filtered = filtered.filter(item =>
        item.name.toLowerCase().includes(searchLower) ||
        item.description?.toLowerCase().includes(searchLower) ||
        item.category_name?.toLowerCase().includes(searchLower)
      );
    }

    // Ordenar por popularidad (Principio de Pareto)
    // Items con order_count más alto primero
    return [...filtered].sort((a, b) => {
      const countA = a.order_count || 0;
      const countB = b.order_count || 0;

      if (countA !== countB) {
        return countB - countA; // Más populares primero
      }

      // Si tienen el mismo order_count, ordenar alfabéticamente
      return a.name.localeCompare(b.name);
    });
  }, [menuItems, selectedCategory, searchTerm]);

  // Calcular threshold de popularidad (top 20%)
  const popularityThreshold = useMemo(() => {
    const sortedByCount = [...menuItems]
      .filter(item => item.order_count && item.order_count > 0)
      .sort((a, b) => (b.order_count || 0) - (a.order_count || 0));

    if (sortedByCount.length === 0) return Infinity;

    const top20Index = Math.max(0, Math.floor(sortedByCount.length * 0.2) - 1);
    return sortedByCount[top20Index]?.order_count || 0;
  }, [menuItems]);

  // Contar items por categoría para los badges
  const itemsCountByCategory = useMemo(() => {
    const counts: { [key: string]: number } = {
      all: menuItems.filter(item => item.is_available).length
    };

    menuItems.forEach(item => {
      if (item.is_available && item.category_id) {
        counts[item.category_id] = (counts[item.category_id] || 0) + 1;
      }
    });

    return counts;
  }, [menuItems]);
  const activeCategory = categories.find(category => category.id === selectedCategory);

  // Función para determinar si un item es popular
  const isPopular = (item: MenuItem): boolean => {
    return (item.order_count || 0) >= popularityThreshold && (item.order_count || 0) > 0;
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {menuStatus === 'loading' && (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <div className="flex flex-col items-center gap-2">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-sky-600"></div>
            <p className="text-gray-500 text-sm">Cargando menú...</p>
          </div>
        </div>
      )}

      {menuStatus === 'succeeded' && (
        <>
          {/* Selección de Categoría */}
          {!selectedCategory && (
            <section className="flex min-h-0 flex-1 flex-col rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="flex justify-end pb-2">
                <button
                  type="button"
                  onClick={() => setIsHelpOpen(true)}
                  aria-label="Ayuda para elegir productos"
                  title="Ayuda"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-lg font-bold text-sky-800 transition-colors hover:border-sky-300 hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                >
                  ?
                </button>
              </div>
              {categories.length > 0 ? (
                <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-3 overflow-y-auto overscroll-contain sm:grid-cols-3">
                  {categories.map(cat => {
                    const itemCount = itemsCountByCategory[cat.id] || 0;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategory(cat.id)}
                        className="relative flex min-h-28 min-w-0 flex-col justify-end overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left transition-colors hover:border-sky-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                      >
                        {cat.image ? (
                          <>
                            {/* Imagen de portada que cubre toda la tarjeta */}
                            <img loading="lazy" decoding="async"
                              src={cat.image}
                              alt=""
                              className="absolute inset-0 h-full w-full object-cover"
                            />
                            {/* Degradado para que el texto se lea sobre la imagen */}
                            <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-900/85 via-slate-900/45 to-transparent px-3 pb-2.5 pt-10">
                              <span title={cat.name} className="line-clamp-2 block text-sm font-bold text-white">
                                {cat.name}
                              </span>
                              <span className="mt-0.5 block text-xs text-white/80">
                                {itemCount} {itemCount === 1 ? 'producto' : 'productos'}
                              </span>
                            </span>
                          </>
                        ) : (
                          <span className="flex h-full w-full flex-col justify-between p-3">
                            <span
                              aria-hidden="true"
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-sm font-bold text-sky-800 shadow-sm"
                            >
                              {cat.name.charAt(0).toLocaleUpperCase()}
                            </span>
                            <span className="mt-3 min-w-0">
                              <span title={cat.name} className="line-clamp-2 block text-sm font-bold text-slate-900">
                                {cat.name}
                              </span>
                              <span className="mt-1 block text-xs text-slate-500">
                                {itemCount} {itemCount === 1 ? 'producto' : 'productos'}
                              </span>
                            </span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-600">
                  No hay categorías disponibles.
                </div>
              )}
            </section>
          )}

          {/* Si hay categoría seleccionada, mostrar buscador, botón para cambiar y los items */}
          {selectedCategory && (
            <section className="flex min-h-0 flex-1 flex-col">
              <div className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
                <h3 title={activeCategory?.name} className="min-w-0 truncate text-sm font-bold text-slate-900">
                  {activeCategory?.name || 'Categoría'}
                </h3>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => { setSelectedCategory(null); setSearchTerm(''); }}
                    aria-label="Volver a todas las categorías"
                    className="inline-flex min-h-11 items-center rounded-lg px-3 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                  >
                    Categorías
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsHelpOpen(true)}
                    aria-label="Ayuda para elegir productos"
                    title="Ayuda"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-lg font-bold text-sky-800 transition-colors hover:border-sky-300 hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                  >
                    ?
                  </button>
                </div>
              </div>
              <div className="shrink-0">
                <MenuSearchBar
                  searchTerm={searchTerm}
                  onSearchChange={setSearchTerm}
                  placeholder={`Buscar en ${activeCategory?.name || 'esta categoría'}...`}
                />
              </div>
              {/* Contador de resultados */}
              {searchTerm && (
                <div aria-live="polite" className="shrink-0 pb-2 text-sm text-slate-600">
                  {filteredAndSortedItems.length === 0 ? (
                    <p className="text-center">
                      No se encontraron resultados para “{searchTerm}”.
                    </p>
                  ) : (
                    <p>
                      {filteredAndSortedItems.length} {filteredAndSortedItems.length === 1 ? 'producto encontrado' : 'productos encontrados'}
                    </p>
                  )}
                </div>
              )}
              {/* Grid de items filtrados por categoría y búsqueda */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="grid grid-cols-2 gap-3 pb-2 md:grid-cols-3 lg:grid-cols-4">
                {filteredAndSortedItems.map(item => {
                  const isSoldOut = soldOutMenuIds?.includes(item.id);
                  const isStockManaged = item.tracks_stock === true;
                  const availableQuantity = item.available_quantity ?? item.stock_quantity;
                  const isStockEmpty = isStockManaged && availableQuantity <= 0;
                  const isUnavailable = isSoldOut || isStockEmpty;
                  const hasMissingAcc = item.accompaniments?.some(acc => soldOutAccompanimentIds?.includes(acc.id));
                  const hasMissingIng = item.ingredients?.some(ing => soldOutIngredientIds?.includes(ing.id));
                  const isPartiallySoldOut = !isSoldOut && (hasMissingAcc || hasMissingIng);
                  const cardState = isStockEmpty
                    ? 'border-purple-300 bg-purple-50'
                    : isSoldOut
                      ? 'border-red-300 bg-red-50'
                      : isPartiallySoldOut
                        ? 'border-amber-300 bg-amber-50'
                        : 'border-slate-200 bg-white hover:border-sky-300 hover:shadow-md';

                  return (
                    <button
                      key={item.id}
                      onClick={() => !isUnavailable && onAddToCart(item)}
                      disabled={isUnavailable}
                      aria-label={isUnavailable
                        ? `${item.name}, agotado`
                        : `Agregar ${item.name} por ${formatPrice(item.price)}`}
                      className={`group relative flex min-h-64 min-w-0 flex-col overflow-hidden rounded-xl border text-left shadow-sm transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 disabled:cursor-not-allowed disabled:opacity-80 ${cardState}`}
                    >
                      <div className="relative h-28 w-full shrink-0 overflow-hidden bg-slate-100">
                        {item.image_url ? (
                          <img loading="lazy" decoding="async"
                            src={item.image_url}
                            alt=""
                            onClick={(event) => {
                              event.stopPropagation();
                              setPreviewItem(item);
                            }}
                            className="h-full w-full cursor-zoom-in object-cover transition-transform group-hover:scale-[1.02]"
                          />
                        ) : (
                          <div aria-hidden="true" className="flex h-full w-full items-center justify-center text-3xl text-sky-600">
                            <FaUtensils />
                          </div>
                        )}
                        {isPopular(item) && !isUnavailable && !isPartiallySoldOut && (
                          <span className="absolute left-2 top-2 rounded-full bg-amber-400 px-2 py-1 text-[10px] font-bold text-amber-950 shadow-sm">
                            Popular
                          </span>
                        )}
                        {(isStockEmpty || isSoldOut || isPartiallySoldOut) && (
                          <span className={`absolute right-2 top-2 rounded-full px-2 py-1 text-[10px] font-bold ${
                            isStockEmpty
                              ? 'bg-purple-700 text-white'
                              : isSoldOut
                                ? 'bg-red-600 text-white'
                                : 'bg-amber-300 text-amber-950'
                          }`}>
                            {isPartiallySoldOut ? 'Parcial' : 'Agotado'}
                          </span>
                        )}
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col p-3">
                        <p className="line-clamp-2 min-h-10 text-sm font-bold leading-5 text-slate-900">
                          {item.name}
                        </p>
                        {item.description && (
                          <p className="mt-1 line-clamp-2 text-xs leading-4 text-slate-600">
                            {item.description}
                          </p>
                        )}
                        {isStockManaged && (
                          <p className="mt-2 text-xs font-semibold text-purple-700">
                            Disponibles: {availableQuantity.toLocaleString('es-CO', { maximumFractionDigits: 3 })}
                          </p>
                        )}
                        <div className="mt-auto flex items-end justify-between gap-2 border-t border-slate-100 pt-2.5">
                          <div className="min-w-0">
                            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Precio</p>
                            <p className="truncate text-base font-bold text-sky-800">{formatPrice(item.price)}</p>
                          </div>
                          {!isUnavailable && (
                            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-700 text-white">
                              <FaPlus className="text-xs" />
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
                </div>
                {/* Mensaje si no hay items disponibles en la categoría */}
                {filteredAndSortedItems.length === 0 && !searchTerm && (
                  <div className="flex min-h-32 items-center justify-center rounded-xl bg-white p-4 text-center">
                    <p className="text-sm text-slate-600">No hay productos disponibles en esta categoría.</p>
                  </div>
                )}
              </div>
            </section>
          )}
        </>
      )}

      {menuStatus === 'failed' && (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <p className="text-red-500">Error al cargar el menú. Intenta recargar.</p>
        </div>
      )}

      {isHelpOpen && <MenuHelpModal onClose={closeHelp} />}

      {previewItem && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setPreviewItem(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Imagen ampliada de ${previewItem.name}`}
        >
          <div
            className="relative max-h-[90vh] w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewItem(null)}
              className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-xl font-black text-slate-700 shadow"
              aria-label="Cerrar imagen"
            >
              ×
            </button>
            <img loading="lazy" decoding="async"
              src={previewItem.image_url}
              alt={`Imagen de ${previewItem.name}`}
              className="max-h-[85vh] w-full object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default MenuDisplay;
