import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import type { AppDispatch } from '../../../../app/store';
import type { Order } from '../../../../types/orders';
import type { KitchenTicketsPreview, PrintKitchenTicketsResponse } from '../../../../types/kitchen_tickets';
import { kitchenTicketsAPI } from '../../../shared/orders/api/kitchenTicketsAPI';
import { fetchActiveOrders } from '../../../shared/orders/api/ordersSlice';

interface FailedPrintModalProps {
  order: Order | null;
  onClose: () => void;
}

type ModalStatus = 'loading' | 'ready' | 'printing' | 'done';

// Icono representativo de cada destino de impresión según su nombre
const stationIcon = (name: string): string => {
  const n = (name || '').toLowerCase();
  if (n.includes('cocin')) return '🍳';
  if (n.includes('bar')) return '🍹';
  if (n.includes('café') || n.includes('cafe')) return '☕';
  if (n.includes('postre') || n.includes('pastel')) return '🍰';
  if (n.includes('parrill') || n.includes('carne')) return '🥩';
  if (n.includes('pizza') || n.includes('horno')) return '🍕';
  if (n.includes('ensalada') || n.includes('frío') || n.includes('frio')) return '🥗';
  return '🎫';
};

export const FailedPrintModal: React.FC<FailedPrintModalProps> = ({ order, onClose }) => {
  const dispatch = useDispatch<AppDispatch>();
  const [preview, setPreview] = useState<KitchenTicketsPreview | null>(null);
  const [status, setStatus] = useState<ModalStatus>('loading');
  const [selectedStations, setSelectedStations] = useState<Set<string>>(new Set());
  const [includeCashier, setIncludeCashier] = useState(true);
  const [result, setResult] = useState<PrintKitchenTicketsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const orderId = order?.id ?? null;

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;

    setStatus('loading');
    setError(null);
    setResult(null);
    setIncludeCashier(true);

    kitchenTicketsAPI
      .preview(orderId)
      .then((data) => {
        if (cancelled) return;
        setPreview(data);
        setSelectedStations(new Set(data.summary.map((s) => s.station_id)));
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setError('No se pudieron cargar las estaciones de esta comanda.');
        setStatus('ready');
      });

    return () => {
      cancelled = true;
    };
  }, [orderId]);

  // Resumen en vivo de lo que se va a imprimir (estado derivado, sin efectos)
  const printSummary = useMemo(() => {
    const parts: string[] = [];
    if (includeCashier) parts.push('🧾 Ticket de caja');
    (preview?.summary ?? [])
      .filter((s) => selectedStations.has(s.station_id))
      .forEach((s) => parts.push(`${stationIcon(s.station_name)} Ticket de ${s.station_name}`));
    return parts;
  }, [includeCashier, selectedStations, preview]);

  if (!order) return null;

  const allStationIds = preview ? preview.summary.map((s) => s.station_id) : [];
  const allSelected = allStationIds.length > 0 && selectedStations.size === allStationIds.length;
  const isPrinting = status === 'printing';
  const isLoading = status === 'loading';
  const isDone = status === 'done';
  const canPrint =
    status === 'ready' && preview !== null && (selectedStations.size > 0 || includeCashier);

  const applyPreset = (preset: 'cashier' | 'kitchen' | 'both') => {
    setSelectedStations(new Set(preset === 'cashier' ? [] : allStationIds));
    setIncludeCashier(preset !== 'kitchen');
  };

  const toggleStation = (stationId: string) => {
    setSelectedStations((prev) => {
      const next = new Set(prev);
      if (next.has(stationId)) {
        next.delete(stationId);
      } else {
        next.add(stationId);
      }
      return next;
    });
  };

  const toggleAllStations = () => {
    setSelectedStations(allSelected ? new Set() : new Set(allStationIds));
  };

  const handlePrint = async () => {
    if (!orderId || !canPrint) return;
    setStatus('printing');
    setError(null);
    try {
      const response = await kitchenTicketsAPI.printSelected(orderId, {
        station_ids: Array.from(selectedStations),
        include_cashier: includeCashier,
      });
      setResult(response);
      dispatch(fetchActiveOrders());
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo enviar a imprimir. Verifica las impresoras.');
    } finally {
      setStatus('done');
    }
  };

  const handleMarkResolved = async () => {
    if (!orderId) return;
    const confirmed = window.confirm(
      '¿Marcar esta comanda como resuelta? Úsalo solo si ya la imprimiste manualmente.'
    );
    if (!confirmed) return;
    setStatus('printing');
    setError(null);
    try {
      await kitchenTicketsAPI.printSelected(orderId, {
        station_ids: [],
        include_cashier: false,
        mark_resolved: true,
      });
      dispatch(fetchActiveOrders());
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo marcar la comanda como resuelta.');
      setStatus('ready');
    }
  };

  const failedDestinations = result?.failed_prints ?? [];

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-hidden flex flex-col"
        style={{ colorScheme: 'light' }}
      >
        {/* Cabecera */}
        <div className="px-5 py-4 flex items-center justify-between border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center text-xl">
              🖨️
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-800 leading-tight">Reimprimir comanda</h2>
              <p className="text-xs text-slate-500">
                Mesa {order.table_number} · {order.waiter_name || 'Sin mesero'} · #{order.id.slice(0, 8)}
              </p>
            </div>
          </div>
          {!isPrinting && (
            <button
              onClick={onClose}
              className="w-9 h-9 flex items-center justify-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-100 transition-colors"
              aria-label="Cerrar"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Motivo del fallo */}
          {order.last_print_error && !isDone && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-start gap-2.5">
              <span className="text-lg leading-none">⚠️</span>
              <div>
                <p className="text-xs font-bold text-red-700">Motivo del último fallo</p>
                <p className="text-xs text-red-600 mt-1 break-words">{order.last_print_error}</p>
              </div>
            </div>
          )}

          {isLoading && (
            <div className="flex flex-col items-center justify-center py-10 gap-3">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-indigo-600" />
              <p className="text-slate-500 text-sm font-medium">Cargando destinos de impresión…</p>
            </div>
          )}

          {(error && !isDone) && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center">
              <p className="text-red-600 font-semibold text-sm">❌ {error}</p>
            </div>
          )}

          {/* Resultado de la impresión */}
          {isDone && result && (
            <div className="space-y-3">
              <div
                className={`rounded-2xl p-4 border flex items-start gap-3 ${
                  result.success ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'
                }`}
              >
                <span className="text-2xl leading-none">{result.success ? '✅' : '⚠️'}</span>
                <div>
                  <p className={`font-bold text-sm ${result.success ? 'text-emerald-800' : 'text-amber-800'}`}>
                    {result.success ? 'Impresión completa' : 'Impresión con pendientes'}
                  </p>
                  <p className="text-xs text-slate-600 mt-1">{result.message}</p>
                </div>
              </div>
              {failedDestinations.map((f, i) => (
                <div key={`${f.station_name}-${i}`} className="flex items-start gap-3 rounded-2xl p-3 border bg-red-50 border-red-200">
                  <span className="text-xl mt-0.5">❌</span>
                  <div>
                    <p className="font-semibold text-sm text-red-800">{f.station_name}</p>
                    <p className="text-xs mt-0.5 text-red-600">{f.error}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {error && isDone && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center">
              <p className="text-red-600 font-semibold text-sm">❌ {error}</p>
            </div>
          )}

          {/* Selección de destinos */}
          {!isLoading && !isDone && preview && (
            <div className="space-y-3">
              <p className="text-xs font-black text-slate-400 uppercase tracking-wider">¿Qué quieres imprimir?</p>

              {/* Atajos */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => applyPreset('cashier')}
                  className="py-2.5 rounded-xl text-xs font-bold border-2 border-amber-200 text-amber-700 hover:bg-amber-50 transition-colors"
                >
                  🧾 Solo caja
                </button>
                <button
                  onClick={() => applyPreset('kitchen')}
                  className="py-2.5 rounded-xl text-xs font-bold border-2 border-indigo-200 text-indigo-700 hover:bg-indigo-50 transition-colors"
                  disabled={allStationIds.length === 0}
                >
                  🎫 Solo tickets
                </button>
                <button
                  onClick={() => applyPreset('both')}
                  className="py-2.5 rounded-xl text-xs font-bold border-2 border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  🖨️ Ambos
                </button>
              </div>

              {/* Ticket de caja */}
              <button
                onClick={() => setIncludeCashier((v) => !v)}
                className={`w-full text-left rounded-2xl border-2 p-4 transition-all ${
                  includeCashier ? 'bg-amber-50 border-amber-400 shadow-sm' : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-6 h-6 rounded-md border-2 flex items-center justify-center flex-shrink-0 ${
                      includeCashier ? 'bg-amber-500 border-amber-500' : 'bg-white border-slate-300'
                    }`}
                  >
                    {includeCashier && (
                      <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center text-xl shrink-0">
                    🧾
                  </div>
                  <div className="flex-1">
                    <p className={`font-bold text-sm ${includeCashier ? 'text-amber-800' : 'text-slate-800'}`}>
                      Ticket de caja
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">Se imprime: todos los items en un solo ticket</p>
                  </div>
                </div>
              </button>

              {/* Tickets por estación */}
              {allStationIds.length > 0 && (
                <>
                  <button
                    onClick={toggleAllStations}
                    className={`w-full py-2.5 rounded-xl font-bold text-xs border-2 transition-all ${
                      allSelected
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white border-indigo-200 text-indigo-700 hover:bg-indigo-50'
                    }`}
                  >
                    {allSelected ? '✕ Deseleccionar todos los tickets' : '✓ Seleccionar todos los tickets'}
                  </button>

                  {preview.summary.map((station) => {
                    const isSelected = selectedStations.has(station.station_id);
                    return (
                      <button
                        key={station.station_id}
                        onClick={() => toggleStation(station.station_id)}
                        className={`w-full text-left rounded-2xl border-2 p-4 transition-all ${
                          isSelected ? 'bg-indigo-50 border-indigo-400 shadow-sm' : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-6 h-6 rounded-md border-2 flex items-center justify-center flex-shrink-0 ${
                              isSelected ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-slate-300'
                            }`}
                          >
                            {isSelected && (
                              <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                              </svg>
                            )}
                          </div>
                          <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center text-xl shrink-0">
                            {stationIcon(station.station_name)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className={`font-bold text-sm ${isSelected ? 'text-indigo-800' : 'text-slate-800'}`}>
                              Ticket de {station.station_name}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Se imprime: {station.unique_items} item{station.unique_items !== 1 ? 's' : ''} ·{' '}
                              {station.total_quantity} unidad{station.total_quantity !== 1 ? 'es' : ''}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </>
              )}

              {/* Resumen en vivo de lo que se imprimirá */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">Se imprimirá</p>
                {printSummary.length === 0 ? (
                  <p className="text-xs text-slate-400 font-medium">Nada seleccionado — marca al menos un destino</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {printSummary.map((label) => (
                      <span key={label} className="text-xs font-semibold text-slate-700 bg-white border border-slate-200 px-2.5 py-1 rounded-full">
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Acciones */}
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 space-y-2 shrink-0">
          {isDone ? (
            <div className="flex gap-3">
              {!result?.success && (
                <button
                  onClick={() => setStatus('ready')}
                  className="flex-1 py-3 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-100 transition-colors"
                >
                  Volver a seleccionar
                </button>
              )}
              <button
                onClick={onClose}
                className="flex-1 py-3 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-800 transition-colors"
              >
                Cerrar
              </button>
            </div>
          ) : (
            <>
              <div className="flex gap-3">
                <button
                  onClick={onClose}
                  disabled={isPrinting}
                  className="flex-1 py-3 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-100 transition-colors disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={handlePrint}
                  disabled={!canPrint}
                  className="flex-[2] py-3 bg-indigo-600 text-white rounded-xl font-bold shadow-sm hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {isPrinting ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                      <span>Imprimiendo…</span>
                    </>
                  ) : (
                    <>
                      <span>🖨️</span>
                      <span>Imprimir {printSummary.length > 0 ? `(${printSummary.length})` : ''}</span>
                    </>
                  )}
                </button>
              </div>
              <button
                onClick={handleMarkResolved}
                disabled={isPrinting || isLoading}
                className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-700 underline transition-colors disabled:opacity-50"
              >
                Ya la reimprimí manualmente: marcar como resuelta
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
