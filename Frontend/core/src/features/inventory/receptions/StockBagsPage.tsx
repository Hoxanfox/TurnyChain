import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import type { RootState } from '../../../app/store';
import {
  receptionsAPI,
  RECEPTION_ITEM_TYPES,
  type StockBag,
  type Reception,
} from '../api/receptionsAPI';

const STATUS_LABEL: Record<string, string> = {
  available: 'Disponible',
  reserved: 'Reservada',
  used: 'Usada',
  waste: 'Merma',
};

const STATUS_STYLE: Record<string, string> = {
  available: 'bg-emerald-100 text-emerald-700',
  reserved: 'bg-amber-100 text-amber-700',
  used: 'bg-slate-200 text-slate-600',
  waste: 'bg-red-100 text-red-600',
};

type BagAction = 'reservar' | 'usar' | 'merma' | 'devolver';

const ACTION_LABEL: Record<BagAction, string> = {
  reservar: 'Reservar',
  usar: 'Usar / sacar',
  merma: 'Marcar como merma',
  devolver: 'Devolver a disponible',
};

const fmtFecha = (iso: string) => new Date(iso).toLocaleString('es-CO');

/**
 * Acciones disponibles según el estado actual de la bolsa: el modal de
 * gestión solo muestra lo que tiene sentido para ese estado.
 */
const actionsFor = (status: string): { action: BagAction; primary?: boolean; danger?: boolean }[] => {
  switch (status) {
    case 'available':
      return [
        { action: 'reservar', primary: true },
        { action: 'usar' },
        { action: 'merma', danger: true },
      ];
    case 'reserved':
      return [
        { action: 'usar', primary: true },
        { action: 'devolver' },
        { action: 'merma', danger: true },
      ];
    default:
      // Usada o en merma: se puede regresar a disponible.
      return [{ action: 'devolver', primary: true }];
  }
};

/**
 * Panel de bodega: bolsas agrupadas por recepción, con filtros instantáneos,
 * modal de detalles de la recepción (hora, proveedor, pesajes) y gestión de
 * estados por bolsa desde un solo botón.
 */
const StockBagsPage: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const navigate = useNavigate();

  const [bags, setBags] = useState<StockBag[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [manageBag, setManageBag] = useState<StockBag | null>(null);
  const [moving, setMoving] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Reception | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadBags = async () => {
    if (!token) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      // Se cargan las bolsas recientes y los filtros se aplican al instante
      // en el cliente: así los chips, conteos y resumen siempre concuerdan.
      const result = await receptionsAPI.listBags(token, { limit: 200 });
      setBags(result.data);
      setTotal(result.total);
    } catch {
      setErrorMsg('No se pudieron cargar las bolsas.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBags();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // --- Filtros instantáneos (sin recargas ni sorpresas) ---
  const filtered = useMemo(
    () =>
      bags.filter(
        (b) =>
          (!statusFilter || b.status === statusFilter) &&
          (!typeFilter || b.item_type === typeFilter) &&
          (!nameFilter || b.item_name === nameFilter),
      ),
    [bags, statusFilter, typeFilter, nameFilter],
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { available: 0, reserved: 0, used: 0, waste: 0 };
    bags.forEach((b) => {
      counts[b.status] = (counts[b.status] ?? 0) + 1;
    });
    return counts;
  }, [bags]);

  const nameOptions = useMemo(() => Array.from(new Set(bags.map((b) => b.item_name))).sort(), [bags]);

  const totalKg = useMemo(
    () => filtered.reduce((sum, b) => sum + (Number(b.weight_kg) || 0), 0),
    [filtered],
  );

  // --- Agrupación por recepción (comparten reception_id / folio) ---
  const groups = useMemo(() => {
    const map = new Map<string, { folio: string; date: string; bags: StockBag[] }>();
    filtered.forEach((b) => {
      const key = b.reception_id || 'sin-recepcion';
      const entry = map.get(key) ?? { folio: b.folio || 'Sin folio', date: b.created_at, bags: [] };
      entry.bags.push(b);
      map.set(key, entry);
    });
    return Array.from(map.entries()).sort((a, b) => (a[1].date < b[1].date ? 1 : -1));
  }, [filtered]);

  const openDetail = async (receptionId?: string) => {
    if (!receptionId || !token) return;
    setDetailId(receptionId);
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await receptionsAPI.get(receptionId, token));
    } catch {
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const performAction = async (bag: StockBag, action: BagAction) => {
    if (!token) return;
    if (!window.confirm(`¿${ACTION_LABEL[action]} la bolsa de ${bag.item_name} (${bag.weight_kg} kg)?`)) return;
    const reason = action === 'merma' ? (window.prompt('Motivo de la merma (opcional):') ?? '') : '';
    setMoving(true);
    try {
      await receptionsAPI.bagMovement(bag.id, action, reason, token);
      setManageBag(null);
      await loadBags();
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'No se pudo registrar el movimiento.');
    } finally {
      setMoving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">🏬 Bodega: bolsas disponibles</h1>
            <p className="text-sm text-slate-500">
              {filtered.length} bolsa(s) · {totalKg.toFixed(3)} kg en la vista actual
              {total > 200 && ` · cargando las ${total} más recientes`}
            </p>
          </div>
          <button
            onClick={() => navigate('/inventory/receptions')}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            📥 Recepciones
          </button>
        </div>

        {errorMsg && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{errorMsg}</div>
        )}

        {/* Filtros instantáneos con conteos */}
        <div className="mb-4 flex flex-wrap gap-2">
          {[
            { value: '', label: 'Todas' },
            { value: 'available', label: `Disponibles (${statusCounts.available ?? 0})` },
            { value: 'reserved', label: `Reservadas (${statusCounts.reserved ?? 0})` },
            { value: 'used', label: `Usadas (${statusCounts.used ?? 0})` },
            { value: 'waste', label: `Mermas (${statusCounts.waste ?? 0})` },
          ].map((opt) => (
            <button
              key={opt.value}
              onClick={() => setStatusFilter(opt.value)}
              className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                statusFilter === opt.value
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <select
            value={nameFilter}
            onChange={(e) => setNameFilter(e.target.value)}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600"
          >
            <option value="">Todos los productos</option>
            {nameOptions.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600"
          >
            <option value="">Todos los tipos</option>
            {RECEPTION_ITEM_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
          {(statusFilter || typeFilter || nameFilter) && (
            <button
              onClick={() => { setStatusFilter(''); setTypeFilter(''); setNameFilter(''); }}
              className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100"
            >
              ✕ Limpiar filtros
            </button>
          )}
        </div>

        {/* Bolsas agrupadas por recepción */}
        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-6 text-sm text-slate-400">Cargando…</div>
        ) : groups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center">
            <p className="text-4xl">🏬</p>
            <p className="mt-2 text-sm text-slate-500">
              No hay bolsas con estos filtros. Confirma una recepción para crear bolsas.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map(([key, group]) => {
              const groupKg = group.bags.reduce((sum, b) => sum + (Number(b.weight_kg) || 0), 0);
              return (
                <section key={key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  {/* Encabezado de la recepción */}
                  <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-5 py-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">📦 {group.folio}</p>
                      <p className="text-xs text-slate-500">
                        {fmtFecha(group.date)} · {group.bags.length} bolsa(s) · {groupKg.toFixed(3)} kg
                      </p>
                    </div>
                    <button
                      onClick={() => openDetail(group.bags.find((b) => b.reception_id)?.reception_id)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      Ver detalle
                    </button>
                  </header>

                  {/* Bolsas de esta recepción */}
                  <ul className="divide-y divide-slate-100">
                    {group.bags.map((bag) => (
                      <li key={bag.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
                        <div>
                          <p className="text-sm font-bold text-slate-900">
                            {bag.item_name}{' '}
                            <span className="font-normal text-slate-500">· {Number(bag.weight_kg).toFixed(3)} kg</span>
                          </p>
                          <p className="text-xs text-slate-500">
                            {RECEPTION_ITEM_TYPES.find((t) => t.value === bag.item_type)?.label ?? bag.item_type}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[bag.status] ?? ''}`}>
                            {STATUS_LABEL[bag.status] ?? bag.status}
                          </span>
                          <button
                            onClick={() => setManageBag(bag)}
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            Gestionar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal: gestión de estado de la bolsa (acciones según el estado) */}
      {manageBag && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{manageBag.item_name}</h3>
                <p className="text-xs text-slate-500">
                  {Number(manageBag.weight_kg).toFixed(3)} kg · {manageBag.folio || 'sin folio'}
                </p>
              </div>
              <button onClick={() => setManageBag(null)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>

            <div className="mt-3">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[manageBag.status] ?? ''}`}>
                Estado: {STATUS_LABEL[manageBag.status] ?? manageBag.status}
              </span>
            </div>

            <div className="mt-5 space-y-2">
              {actionsFor(manageBag.status).map(({ action, primary, danger }) => (
                <button
                  key={action}
                  onClick={() => performAction(manageBag, action)}
                  disabled={moving}
                  className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
                    danger
                      ? 'border border-red-200 text-red-600 hover:bg-red-50'
                      : primary
                        ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                        : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {ACTION_LABEL[action]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: detalle de la recepción (hora, proveedor, pesajes) */}
      {detailId && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{detail?.folio ?? 'Recepción'}</h3>
                {detail && (
                  <p className="text-xs text-slate-500">
                    {fmtFecha(detail.created_at)} · {STATUS_LABEL[detail.status] ?? detail.status}
                  </p>
                )}
              </div>
              <button onClick={() => setDetailId(null)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>

            {detailLoading ? (
              <p className="mt-4 text-sm text-slate-400">Cargando…</p>
            ) : detail ? (
              <div className="mt-4 space-y-3 text-sm">
                <div className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600">
                  <p><strong>Proveedor:</strong> {detail.supplier_name || 'sin proveedor'}</p>
                  <p><strong>Temperatura:</strong> {detail.temperature_c != null ? `${detail.temperature_c} °C` : '—'}</p>
                  <p><strong>Recibida por:</strong> {detail.received_by_name || '—'}</p>
                  {detail.notes && <p><strong>Observaciones:</strong> {detail.notes}</p>}
                  {detail.confirmed_at && <p><strong>Confirmada:</strong> {fmtFecha(detail.confirmed_at)}</p>}
                </div>
                {detail.items?.map((it) => (
                  <div key={it.id} className="rounded-xl border border-slate-200 p-3">
                    <p className="text-sm font-bold text-slate-900">
                      {it.item_name}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({RECEPTION_ITEM_TYPES.find((t) => t.value === it.item_type)?.label ?? it.item_type})
                      </span>
                    </p>
                    <p className="text-xs text-slate-500">
                      Total: {Number(it.total_weight_kg).toFixed(3)} kg · {it.bag_count} bolsa(s)
                    </p>
                    {it.weighings?.length > 0 && (
                      <p className="mt-1 text-xs text-slate-600">
                        Pesajes: {it.weighings.map((w) => `${w.weight_kg} kg`).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-sm text-slate-400">No se pudo cargar la recepción.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default StockBagsPage;
