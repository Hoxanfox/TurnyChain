import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getBlockchainStatus,
  notarizeOrderNow,
  notarizeBatch,
  type BlockchainDashboardStatus,
  type BlockchainPendingOrder,
  type BlockchainBatchResponse,
} from '../../../shared/orders/api/ordersAPI';

interface BlockchainStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  token: string | null;
  /** Se invoca tras cualquier notarización exitosa para refrescar contadores externos. */
  onChanged?: () => void;
}

type OrderFilter = 'all' | 'ready' | 'grace' | 'error';

const formatMoney = (value: number) => `$${value.toFixed(2)}`;

const formatWaitTime = (minutes: number) => {
  if (minutes < 1) return 'hace instantes';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `hace ${hours}h ${rest}min` : `hace ${hours}h`;
};

const shortId = (id: string) => id.replace(/-/g, '').slice(0, 6).toUpperCase();

export const BlockchainStatusModal: React.FC<BlockchainStatusModalProps> = ({
  isOpen,
  onClose,
  token,
  onChanged,
}) => {
  const [status, setStatus] = useState<BlockchainDashboardStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<BlockchainBatchResponse | null>(null);
  const [orderErrors, setOrderErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getBlockchainStatus(token);
      setStatus(data);
      setSelected((prev) => {
        const validIds = new Set(data.pending_orders.map((o) => o.id));
        const next = new Set<string>();
        prev.forEach((id) => {
          if (validIds.has(id)) next.add(id);
        });
        return next;
      });
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      setLoadError(axiosErr?.response?.data?.error || 'No se pudo consultar el estado de blockchain.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (isOpen) {
      setBatchResult(null);
      setOrderErrors({});
      void load();
    }
  }, [isOpen, load]);

  const wallet = status?.wallet;
  const walletSeverity: 'ok' | 'warn' | 'error' = !wallet || !wallet.configured || !!wallet.network_error || (wallet.connected && wallet.no_gas) || wallet.not_contract_owner
    ? 'error'
    : wallet.low_gas
      ? 'warn'
      : 'ok';

  const orders = useMemo(() => status?.pending_orders ?? [], [status]);

  const filteredOrders = useMemo(() => {
    switch (filter) {
      case 'ready':
        return orders.filter((o) => o.ready_for_auto);
      case 'grace':
        return orders.filter((o) => !o.ready_for_auto);
      case 'error':
        return orders.filter((o) => !!o.blockchain_last_error || !!orderErrors[o.id]);
      default:
        return orders;
    }
  }, [orders, filter, orderErrors]);

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const extractError = (err: unknown): string => {
    const axiosErr = err as { response?: { data?: { error?: string } } };
    const raw = axiosErr?.response?.data?.error || 'Error desconocido al notarizar.';
    // El backend devuelve "[CODIGO] mensaje"
    return raw.replace(/^\[[A-Z_]+\]\s*/, '');
  };

  const handleNotarizeOne = async (order: BlockchainPendingOrder) => {
    if (!token) return;
    setBusyOrderId(order.id);
    setOrderErrors((prev) => ({ ...prev, [order.id]: '' }));
    try {
      await notarizeOrderNow(order.id, token);
      onChanged?.();
      await load();
    } catch (err) {
      setOrderErrors((prev) => ({ ...prev, [order.id]: extractError(err) }));
      // Recargar para refrescar el intento/error guardado en BD
      await load();
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleBatch = async (ids: string[]) => {
    if (!token || ids.length === 0) return;
    setBatchLoading(true);
    setBatchResult(null);
    try {
      const result = await notarizeBatch(token, ids);
      setBatchResult(result);
      onChanged?.();
      setSelected(new Set());
      await load();
    } catch (err) {
      setBatchResult({
        total_requested: ids.length,
        succeeded: 0,
        failed: ids.length,
        stopped_by_gas: false,
        message: extractError(err),
        results: [],
      });
      await load();
    } finally {
      setBatchLoading(false);
    }
  };

  if (!isOpen) return null;

  const readyIds = orders.filter((o) => o.ready_for_auto).map((o) => o.id);
  const selectedIds = orders.filter((o) => selected.has(o.id)).map((o) => o.id);
  const canSend = !!wallet?.configured && !!wallet?.connected && !wallet?.no_gas && walletSeverity !== 'error';

  const severityStyles = {
    ok: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    warn: 'bg-amber-50 border-amber-200 text-amber-800',
    error: 'bg-red-50 border-red-200 text-red-800',
  } as const;

  const severityIcon = { ok: '✅', warn: '⚠️', error: '🚨' } as const;

  const filterTabs: Array<{ key: OrderFilter; label: string; count: number }> = [
    { key: 'all', label: 'Todas', count: orders.length },
    { key: 'ready', label: 'Listas (>1h)', count: status?.ready_count ?? 0 },
    { key: 'grace', label: 'En gracia', count: status?.grace_count ?? 0 },
    { key: 'error', label: 'Con error', count: status?.failed_count ?? 0 },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden transform transition-all">
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 to-purple-600 p-5 text-white flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-3xl">🔗</span>
            <div>
              <h2 className="text-xl font-bold">Notarización en Blockchain</h2>
              <p className="text-white/70 text-sm">Comandas pagadas pendientes por certificar</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={loading}
              className="px-3 py-1.5 bg-white/15 hover:bg-white/25 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              title="Actualizar"
            >
              {loading ? '⏳' : '🔄'}
            </button>
            <button onClick={onClose} className="text-white/80 hover:text-white transition-colors">
              <span className="text-2xl">✕</span>
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* ---- Tarjeta de salud de la wallet ---- */}
          {wallet && (
            <div className={`rounded-xl border p-4 ${severityStyles[walletSeverity]}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <span className="text-2xl">{severityIcon[walletSeverity]}</span>
                  <div>
                    <p className="font-bold text-sm">{wallet.status_message}</p>
                    {wallet.connected && wallet.wallet_address && (
                      <p className="text-xs mt-1 font-mono break-all">
                        Wallet:{' '}
                        <button
                          onClick={() => void navigator.clipboard?.writeText(wallet.wallet_address ?? '')}
                          className="underline decoration-dotted"
                          title="Copiar dirección"
                        >
                          {wallet.wallet_address}
                        </button>
                        {wallet.balance_eth !== undefined && <> · Saldo: <strong>{wallet.balance_eth}</strong> ETH</>}
                        {wallet.gas_price_gwei !== undefined && <> · Gas: {wallet.gas_price_gwei} gwei</>}
                      </p>
                    )}
                    {wallet.configured && !wallet.connected && (
                      <p className="text-xs mt-1">
                        {wallet.network_error ? `Detalle: ${wallet.network_error}` : 'Sin conexión con el nodo RPC.'}
                      </p>
                    )}
                  </div>
                </div>
                {wallet.configured && wallet.connected && !wallet.no_gas && (
                  <div className="text-right shrink-0">
                    <p className="text-2xl font-black">{wallet.estimated_remaining_txs}</p>
                    <p className="text-[11px] uppercase font-semibold">txs aprox.</p>
                  </div>
                )}
              </div>

              {walletSeverity !== 'ok' && (
                <div className="mt-3 text-xs bg-white/70 rounded-lg p-2.5 border border-current/20">
                  {wallet.no_gas ? (
                    <>🚨 <strong>Las comandas no se pueden enviar:</strong> la wallet no tiene saldo para pagar el gas. Recarga la wallet con ETH/moneda nativa de la red y vuelve a intentar.</>
                  ) : wallet.not_contract_owner ? (
                    <>🚨 <strong>Las comandas serán rechazadas:</strong> la wallet configurada (WALLET_PRIVATE_KEY) no es la dueña (owner) del contrato InvoiceNotary.</>
                  ) : !wallet.configured ? (
                    <>🚨 <strong>Sin configurar:</strong> faltan las variables de entorno BLOCKCHAIN_RPC_URL, WALLET_PRIVATE_KEY o CONTRACT_ADDRESS en el servidor.</>
                  ) : wallet.network_error ? (
                    <>🚨 <strong>Sin conexión con la red:</strong> {wallet.network_error}</>
                  ) : wallet.low_gas ? (
                    <>⚠️ <strong>Saldo de gas bajo:</strong> solo alcanza para ~{wallet.estimated_remaining_txs} notarizaciones. Recarga pronto.</>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {/* ---- Error de carga ---- */}
          {loadError && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-sm">
              {loadError}
            </div>
          )}

          {/* ---- Resultado del lote ---- */}
          {batchResult && (
            <div
              className={`rounded-xl border p-4 text-sm ${
                batchResult.failed === 0 && batchResult.succeeded > 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <div className="flex justify-between items-start gap-3">
                <div>
                  <p className="font-bold">{batchResult.message}</p>
                  {batchResult.stopped_by_gas && (
                    <p className="text-xs mt-1">
                      El lote se detuvo automáticamente por falta de gas: no se enviaron transacciones que iban a fallar.
                    </p>
                  )}
                  {batchResult.results.length > 0 && (
                    <ul className="text-xs mt-2 space-y-0.5">
                      {batchResult.results.map((r) => (
                        <li key={r.order_id}>
                          {r.success ? '✅' : r.error_code === 'SKIPPED' ? '⏭️' : '❌'} Mesa {r.table_number || '—'}
                          {r.success ? ` · tx ${r.tx_hash?.slice(0, 14)}…` : ` · ${r.error}`}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <button onClick={() => setBatchResult(null)} className="text-lg shrink-0">×</button>
              </div>
            </div>
          )}

          {/* ---- Contadores / filtros ---- */}
          <div className="flex flex-wrap gap-2">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setFilter(tab.key)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                  filter === tab.key
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          {/* ---- Acciones en lote ---- */}
          {orders.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => void handleBatch(readyIds)}
                disabled={batchLoading || !canSend || readyIds.length === 0}
                className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl transition-colors"
              >
                {batchLoading ? '⏳ Notarizando…' : `⛓️ Notarizar listas (${readyIds.length})`}
              </button>
              <button
                onClick={() => void handleBatch(selectedIds)}
                disabled={batchLoading || !canSend || selectedIds.length === 0}
                className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl transition-colors"
              >
                Notarizar seleccionadas ({selectedIds.length})
              </button>
              {!canSend && (
                <span className="self-center text-xs text-red-600 font-semibold">
                  No se pueden enviar transacciones (revisa la alerta de la wallet)
                </span>
              )}
            </div>
          )}

          {/* ---- Lista de comandas ---- */}
          {loading && !status && (
            <div className="text-center py-8 text-gray-500">Cargando comandas pendientes…</div>
          )}

          {!loading && orders.length === 0 && !loadError && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 text-center">
              <p className="text-3xl mb-2">🎉</p>
              <p className="text-emerald-800 font-bold">Todo en orden</p>
              <p className="text-emerald-600 text-sm">No hay comandas pendientes por notarizar.</p>
            </div>
          )}

          {orders.length > 0 && filteredOrders.length === 0 && (
            <div className="text-center py-6 text-gray-500 text-sm">
              No hay comandas en este filtro.
            </div>
          )}

          <div className="space-y-2">
            {filteredOrders.map((order) => {
              const localError = orderErrors[order.id];
              const storedError = order.blockchain_last_error;
              const isBusy = busyOrderId === order.id;
              const isSelected = selected.has(order.id);

              return (
                <div
                  key={order.id}
                  className={`rounded-xl border p-3 flex items-start gap-3 transition-colors ${
                    localError || storedError ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelected(order.id)}
                    disabled={isBusy || batchLoading}
                    className="mt-1.5 w-4 h-4 accent-indigo-600"
                    title="Seleccionar comanda"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-gray-900">Mesa {order.table_number}</span>
                      <span className="text-xs text-gray-500 font-mono">#{shortId(order.id)}</span>
                      <span className="text-sm font-semibold text-gray-700">{formatMoney(order.total)}</span>
                      {order.ready_for_auto ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                          Lista para notarizar
                        </span>
                      ) : (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-bold">
                          Gracia: faltan {order.minutes_remaining_grace} min
                        </span>
                      )}
                      {order.blockchain_attempts > 0 && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
                          {order.blockchain_attempts} intento{order.blockchain_attempts > 1 ? 's' : ''} fallido{order.blockchain_attempts > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Mesero: {order.waiter_name || '—'} · Pagada {formatWaitTime(order.minutes_since_paid)}
                    </p>
                    {(localError || storedError) && (
                      <p className="text-xs text-red-600 font-semibold mt-1 break-words">
                        ❌ {localError || storedError}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => void handleNotarizeOne(order)}
                    disabled={isBusy || batchLoading || !canSend}
                    className="shrink-0 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-colors"
                  >
                    {isBusy ? '⏳' : 'Notarizar'}
                  </button>
                </div>
              );
            })}
          </div>

          <p className="text-xs text-gray-500 text-center">
            El sistema notariza automáticamente las comandas pagadas después de 1 hora (tiempo de gracia para posibles
            ediciones). Aquí puedes forzar la notarización de cualquier comanda pagada en cualquier momento.
          </p>
        </div>
      </div>
    </div>
  );
};
