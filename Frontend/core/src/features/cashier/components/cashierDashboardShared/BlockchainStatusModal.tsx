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
type Severity = 'ok' | 'warn' | 'error';

const formatMoney = (value: number) => `$${value.toFixed(2)}`;

const formatWaitTime = (minutes: number) => {
  if (minutes < 1) return 'hace instantes';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `hace ${hours}h ${rest}min` : `hace ${hours}h`;
};

const shortId = (id: string) => id.replace(/-/g, '').slice(0, 6).toUpperCase();

/** Formatea montos ETH (strings con hasta 18 decimales) a algo legible. */
const formatEth = (value?: string): string => {
  if (value === undefined || value === null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs < 0.000001) return n > 0 ? '< 0.000001' : '> -0.000001';
  if (abs < 0.01) return n.toFixed(6).replace(/\.?0+$/, '');
  if (abs < 1) return n.toFixed(4).replace(/\.?0+$/, '');
  return n.toLocaleString('es-CO', { maximumFractionDigits: 4 });
};

const formatTxs = (txs: number) => txs.toLocaleString('es-CO');

// ---------------------------------------------------------------------------
// Velocímetro de gas (gauge SVG en forma de arco)
// ---------------------------------------------------------------------------
// Escala fija 0..50 transacciones para que las zonas de alerta mantengan un
// tamaño legible siempre: rojo 0-5 (sin gas / low_gas), ámbar 5-15, verde 15+.
const GAUGE_FULL_TXS = 50;
const GAUGE_RED_END = 5;
const GAUGE_AMBER_END = 15;

const GAUGE = { cx: 100, cy: 104, r: 78 };

const polar = (deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return { x: GAUGE.cx + GAUGE.r * Math.cos(rad), y: GAUGE.cy - GAUGE.r * Math.sin(rad) };
};

/** Trayectoria de arco entre dos ángulos (180° = izquierda, 0° = derecha). */
const arcPath = (fromDeg: number, toDeg: number) => {
  const start = polar(fromDeg);
  const end = polar(toDeg);
  const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${GAUGE.r} ${GAUGE.r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
};

const txsToDeg = (txs: number) => {
  const pct = Math.max(0, Math.min(1, txs / GAUGE_FULL_TXS));
  return 180 - pct * 180;
};

// Pequeños huecos entre zonas para que se lean como secciones separadas.
const ZONES: Array<{ from: number; to: number; color: string }> = [
  { from: 180, to: txsToDeg(GAUGE_RED_END) + 1, color: '#ef4444' },
  { from: txsToDeg(GAUGE_RED_END) - 1, to: txsToDeg(GAUGE_AMBER_END) + 1, color: '#f59e0b' },
  { from: txsToDeg(GAUGE_AMBER_END) - 1, to: 2, color: '#10b981' },
];

const GasGauge: React.FC<{ txs: number | null; severity: Severity }> = ({ txs, severity }) => {
  const deg = txs === null ? 180 : txsToDeg(txs);
  const needleColor = txs === null ? '#94a3b8' : severity === 'ok' ? '#059669' : severity === 'warn' ? '#d97706' : '#dc2626';

  return (
    <div className="flex w-[240px] shrink-0 flex-col items-center">
      <svg viewBox="0 0 200 124" className="h-[120px] w-full" aria-hidden="true">
        {/* Pista de fondo */}
        <path d={arcPath(180, 0)} fill="none" stroke="#e2e8f0" strokeWidth={14} strokeLinecap="round" />
        {/* Zonas de estado */}
        {ZONES.map((zone) => (
          <path key={zone.from} d={arcPath(zone.from, zone.to)} fill="none" stroke={zone.color} strokeWidth={14} strokeLinecap="round" opacity={0.9} />
        ))}
        {/* Aguja (apunta al este en reposo; -deg la lleva al ángulo del arco) */}
        <g
          style={{
            transform: `rotate(${-deg}deg)`,
            transformOrigin: `${GAUGE.cx}px ${GAUGE.cy}px`,
            transformBox: 'view-box',
            transition: 'transform .8s cubic-bezier(.4,0,.2,1)',
          }}
        >
          <line x1={GAUGE.cx} y1={GAUGE.cy} x2={GAUGE.cx + 62} y2={GAUGE.cy} stroke={needleColor} strokeWidth={4} strokeLinecap="round" />
          <circle cx={GAUGE.cx + 62} cy={GAUGE.cy} r={5} fill={needleColor} />
        </g>
        <circle cx={GAUGE.cx} cy={GAUGE.cy} r={9} fill="#0f172a" />
        <circle cx={GAUGE.cx} cy={GAUGE.cy} r={3.5} fill="#ffffff" />
        {/* Etiquetas de escala */}
        <text x={14} y={121} className="fill-slate-400" fontSize="10" fontWeight="700">0</text>
        <text x={170} y={121} className="fill-slate-400" fontSize="10" fontWeight="700">50+</text>
      </svg>
      {/* Lectura digital debajo del arco */}
      <div className="-mt-1 text-center">
        <p className={`text-3xl font-black leading-none tabular-nums ${txs === null ? 'text-slate-400' : 'text-slate-900'}`}>
          {txs === null ? '—' : formatTxs(txs)}
        </p>
        <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">transacciones</p>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Modal principal
// ---------------------------------------------------------------------------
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
  const walletSeverity: Severity = !wallet || !wallet.configured || !!wallet.network_error || (wallet.connected && wallet.no_gas) || wallet.not_contract_owner
    ? 'error'
    : wallet.low_gas
      ? 'warn'
      : 'ok';

  const hasWalletData = !!wallet?.configured && !!wallet?.connected;
  const gaugeTxs = hasWalletData ? (wallet?.estimated_remaining_txs ?? 0) : null;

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

  // ¿El saldo alcanza para cubrir todas las comandas pendientes?
  const pendingCount = status?.total_pending ?? 0;
  const txsCoversPending = gaugeTxs !== null && gaugeTxs >= pendingCount;

  const severityBanner: Record<Severity, string> = {
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-800',
    error: 'border-red-200 bg-red-50 text-red-800',
  };

  const filterTabs: Array<{ key: OrderFilter; label: string; count: number; tone: string }> = [
    { key: 'all', label: 'Todas', count: orders.length, tone: 'text-slate-700' },
    { key: 'ready', label: 'Listas (>1h)', count: status?.ready_count ?? 0, tone: 'text-emerald-700' },
    { key: 'grace', label: 'En gracia', count: status?.grace_count ?? 0, tone: 'text-amber-700' },
    { key: 'error', label: 'Con error', count: status?.failed_count ?? 0, tone: 'text-red-700' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden transform transition-all ring-1 ring-slate-900/5">
        {/* ---------------- Header ---------------- */}
        <div className="relative shrink-0 bg-gradient-to-br from-slate-950 via-indigo-950 to-purple-900 px-6 py-5 text-white overflow-hidden">
          <div className="absolute -right-8 -top-10 h-40 w-40 rounded-full bg-purple-500/20 blur-2xl" />
          <div className="absolute right-24 -bottom-12 h-32 w-32 rounded-full bg-indigo-500/20 blur-2xl" />
          <div className="relative flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-2xl ring-1 ring-white/20">⛓️</span>
              <div>
                <h2 className="text-lg font-black tracking-tight">Notarización en Blockchain</h2>
                <p className="text-indigo-200/80 text-xs font-medium">
                  Comandas pagadas pendientes por certificar en cadena
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void load()}
                disabled={loading}
                className="h-9 w-9 grid place-items-center rounded-xl bg-white/10 hover:bg-white/20 ring-1 ring-white/15 transition-colors disabled:opacity-50"
                title="Actualizar estado"
              >
                <span className={loading ? 'animate-spin text-sm' : 'text-sm'}>{loading ? '⟳' : '↻'}</span>
              </button>
              <button
                onClick={onClose}
                className="h-9 w-9 grid place-items-center rounded-xl bg-white/10 hover:bg-white/20 ring-1 ring-white/15 transition-colors"
                title="Cerrar"
              >
                <span className="text-sm font-bold">✕</span>
              </button>
            </div>
          </div>

          {/* Contadores rápidos en el header */}
          {status && (
            <div className="relative mt-4 grid grid-cols-3 gap-2">
              {[
                { label: 'Listas', value: status.ready_count, cls: 'text-emerald-300' },
                { label: 'En gracia', value: status.grace_count, cls: 'text-amber-300' },
                { label: 'Con error', value: status.failed_count, cls: 'text-red-300' },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-white/5 px-3 py-2 ring-1 ring-white/10">
                  <p className={`text-xl font-black leading-none tabular-nums ${item.cls}`}>{item.value}</p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-indigo-200/70">{item.label}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* ---------------- Velocímetro de la wallet ---------------- */}
          {wallet && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <GasGauge txs={gaugeTxs} severity={walletSeverity} />

                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Combustible de la wallet</p>

                  {hasWalletData ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-slate-800">
                        {wallet.no_gas ? (
                          <>🚨 Sin saldo: <strong>0</strong> notarizaciones disponibles</>
                        ) : wallet.low_gas ? (
                          <>⚠️ Saldo bajo: alcanza para <strong className="text-amber-600">~{formatTxs(wallet.estimated_remaining_txs)}</strong> notarizaciones más</>
                        ) : (
                          <>✅ Alcanza para <strong className="text-emerald-600">~{formatTxs(wallet.estimated_remaining_txs)}</strong> notarizaciones más</>
                        )}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        Cada notarización cuesta ≈ <strong className="text-slate-700">{formatEth(wallet.estimated_cost_per_tx_eth)} ETH</strong>
                        {' '}(150k gas × {wallet.gas_price_gwei ?? '—'} gwei). Tu saldo de{' '}
                        <strong className="text-slate-700">{formatEth(wallet.balance_eth)} ETH</strong> se divide entre ese costo para
                        obtener el número de arriba.
                      </p>

                      {pendingCount > 0 && (
                        <p className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold ${txsCoversPending ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-red-50 text-red-700 ring-1 ring-red-200'}`}>
                          {txsCoversPending ? '✓' : '✗'} El saldo cubre las {pendingCount} comandas pendientes
                          {!txsCoversPending && gaugeTxs !== null ? ` (solo ${formatTxs(gaugeTxs)})` : ''}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="mt-1 text-sm font-bold text-slate-800">Sin datos de la wallet</p>
                  )}

                  {/* Chips de información */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {wallet.connected && wallet.wallet_address && (
                      <button
                        onClick={() => void navigator.clipboard?.writeText(wallet.wallet_address ?? '')}
                        className="max-w-full truncate rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-200 transition-colors"
                        title={`${wallet.wallet_address} — clic para copiar`}
                      >
                        {wallet.wallet_address.slice(0, 10)}…{wallet.wallet_address.slice(-6)} ⧉
                      </button>
                    )}
                    {wallet.chain_id !== undefined && (
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">
                        Chain #{wallet.chain_id}
                      </span>
                    )}
                    {wallet.gas_price_gwei !== undefined && (
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">
                        ⛽ {wallet.gas_price_gwei} gwei
                      </span>
                    )}
                    {hasWalletData && (
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">
                        💰 {formatEth(wallet.balance_eth)} ETH
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Banner de estado / problemas */}
              <div className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs font-semibold leading-relaxed ${severityBanner[walletSeverity]}`}>
                {wallet.no_gas ? (
                  <><strong>Las comandas no se pueden enviar:</strong> la wallet no tiene saldo para pagar el gas. Recarga la wallet con ETH (moneda nativa de la red) y vuelve a intentar.</>
                ) : wallet.not_contract_owner ? (
                  <><strong>Las comandas serán rechazadas:</strong> la wallet configurada (WALLET_PRIVATE_KEY) no es la dueña (owner) del contrato InvoiceNotary.</>
                ) : !wallet.configured ? (
                  <><strong>Sin configurar:</strong> faltan las variables de entorno BLOCKCHAIN_RPC_URL, WALLET_PRIVATE_KEY o CONTRACT_ADDRESS en el servidor.</>
                ) : wallet.network_error ? (
                  <><strong>Sin conexión con la red:</strong> {wallet.network_error}</>
                ) : wallet.low_gas ? (
                  <><strong>Saldo de gas bajo:</strong> solo alcanza para ~{formatTxs(wallet.estimated_remaining_txs)} notarizaciones. Recarga pronto.</>
                ) : (
                  <span className="text-emerald-700">{wallet.status_message}</span>
                )}
              </div>
            </div>
          )}

          {/* ---------------- Error de carga ---------------- */}
          {loadError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
              {loadError}
            </div>
          )}

          {/* ---------------- Resultado del lote ---------------- */}
          {batchResult && (
            <div
              className={`rounded-2xl border p-4 text-sm ${
                batchResult.failed === 0 && batchResult.succeeded > 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <div className="flex justify-between items-start gap-3">
                <div className="min-w-0">
                  <p className="font-bold">{batchResult.message}</p>
                  {batchResult.stopped_by_gas && (
                    <p className="text-xs mt-1">
                      El lote se detuvo automáticamente por falta de gas: no se enviaron transacciones que iban a fallar.
                    </p>
                  )}
                  {batchResult.results.length > 0 && (
                    <ul className="text-xs mt-2 space-y-1">
                      {batchResult.results.map((r) => (
                        <li key={r.order_id} className="flex items-start gap-1.5">
                          <span>{r.success ? '✅' : r.error_code === 'SKIPPED' ? '⏭️' : '❌'}</span>
                          <span className="min-w-0 break-words">
                            Mesa {r.table_number || '—'}
                            {r.success ? ` · tx ${r.tx_hash?.slice(0, 14)}…` : ` · ${r.error}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <button onClick={() => setBatchResult(null)} className="text-lg shrink-0 hover:opacity-70">×</button>
              </div>
            </div>
          )}

          {/* ---------------- Filtros ---------------- */}
          <div className="flex flex-wrap gap-2">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setFilter(tab.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold ring-1 transition-all ${
                  filter === tab.key
                    ? 'bg-indigo-600 text-white ring-indigo-600 shadow-md shadow-indigo-600/25'
                    : 'bg-white text-slate-500 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {tab.label}
                <span className={`ml-1.5 tabular-nums ${filter === tab.key ? 'text-indigo-100' : tab.tone}`}>{tab.count}</span>
              </button>
            ))}
          </div>

          {/* ---------------- Acciones en lote ---------------- */}
          {orders.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void handleBatch(readyIds)}
                  disabled={batchLoading || !canSend || readyIds.length === 0}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl shadow-lg shadow-indigo-600/20 transition-all active:scale-[0.98]"
                >
                  {batchLoading ? '⏳ Notarizando…' : `⛓️ Notarizar listas (${readyIds.length})`}
                </button>
                <button
                  onClick={() => void handleBatch(selectedIds)}
                  disabled={batchLoading || !canSend || selectedIds.length === 0}
                  className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl shadow-lg shadow-purple-600/20 transition-all active:scale-[0.98]"
                >
                  Notarizar seleccionadas ({selectedIds.length})
                </button>
                {!canSend && (
                  <span className="text-xs text-red-600 font-semibold">
                    ✦ Revisa la alerta de la wallet para habilitar el envío
                  </span>
                )}
              </div>
            </div>
          )}

          {/* ---------------- Estados de la lista ---------------- */}
          {loading && !status && (
            <div className="flex items-center justify-center gap-3 py-10 text-slate-500 text-sm font-semibold">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />
              Cargando comandas pendientes…
            </div>
          )}

          {!loading && orders.length === 0 && !loadError && (
            <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-8 text-center">
              <p className="text-4xl mb-2">🎉</p>
              <p className="text-emerald-800 font-black">Todo en orden</p>
              <p className="text-emerald-600 text-sm mt-0.5">No hay comandas pendientes por notarizar.</p>
            </div>
          )}

          {orders.length > 0 && filteredOrders.length === 0 && (
            <div className="text-center py-6 text-slate-400 text-sm font-semibold">
              No hay comandas en este filtro.
            </div>
          )}

          {/* ---------------- Lista de comandas ---------------- */}
          <div className="space-y-2">
            {filteredOrders.map((order) => {
              const localError = orderErrors[order.id];
              const storedError = order.blockchain_last_error;
              const hasError = !!(localError || storedError);
              const isBusy = busyOrderId === order.id;
              const isSelected = selected.has(order.id);

              return (
                <div
                  key={order.id}
                  className={`group rounded-xl border p-3 flex items-start gap-3 transition-all ${
                    hasError
                      ? 'border-red-200 bg-red-50/60 border-l-4 border-l-red-500'
                      : order.ready_for_auto
                        ? 'border-slate-200 bg-white border-l-4 border-l-emerald-500 hover:shadow-md hover:border-slate-300'
                        : 'border-slate-200 bg-white border-l-4 border-l-amber-400 hover:shadow-md hover:border-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelected(order.id)}
                    disabled={isBusy || batchLoading}
                    className="mt-1.5 w-4 h-4 shrink-0 accent-indigo-600"
                    title="Seleccionar comanda"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black text-slate-900">Mesa {order.table_number}</span>
                      <span className="text-[11px] text-slate-400 font-mono font-semibold">#{shortId(order.id)}</span>
                      <span className="text-sm font-black text-slate-700">{formatMoney(order.total)}</span>
                      {order.ready_for_auto ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-black uppercase tracking-wide ring-1 ring-emerald-200">
                          Lista para notarizar
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-black uppercase tracking-wide ring-1 ring-amber-200">
                          Gracia: faltan {order.minutes_remaining_grace} min
                        </span>
                      )}
                      {order.blockchain_attempts > 0 && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-black uppercase tracking-wide ring-1 ring-red-200">
                          {order.blockchain_attempts} intento{order.blockchain_attempts > 1 ? 's' : ''} fallido{order.blockchain_attempts > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-1 font-medium">
                      Mesero: {order.waiter_name || '—'} · Pagada {formatWaitTime(order.minutes_since_paid)}
                    </p>
                    {hasError && (
                      <p className="text-xs text-red-600 font-bold mt-1.5 break-words bg-red-100/70 rounded-lg px-2 py-1.5 ring-1 ring-red-200">
                        ✕ {localError || storedError}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => void handleNotarizeOne(order)}
                    disabled={isBusy || batchLoading || !canSend}
                    className="shrink-0 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg shadow-sm transition-all active:scale-95"
                  >
                    {isBusy ? '⏳' : 'Notarizar'}
                  </button>
                </div>
              );
            })}
          </div>

          {/* ---------------- Nota al pie ---------------- */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-500 leading-relaxed">
            ℹ️ El sistema notariza automáticamente las comandas pagadas después de 1 hora (tiempo de gracia para posibles
            ediciones). Aquí puedes forzar la notarización de cualquier comanda pagada en cualquier momento.
          </div>
        </div>
      </div>
    </div>
  );
};
