import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import type { RootState } from '../../../app/store';
import { receptionsAPI, RECEPTION_ITEM_TYPES, type StockBag } from '../api/receptionsAPI';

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

/**
 * Panel de bodega: bolsas/piezas disponibles para sacar, con reservas,
 * usos y mermas. Cada movimiento queda registrado en el historial.
 */
const StockBagsPage: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const navigate = useNavigate();

  const [bags, setBags] = useState<StockBag[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState('available');
  const [typeFilter, setTypeFilter] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [bagNames, setBagNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadBags = async () => {
    if (!token) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const result = await receptionsAPI.listBags(token, {
        status: statusFilter || undefined,
        item_type: typeFilter || undefined,
        item_name: nameFilter || undefined,
      });
      setBags(result.data);
      setTotal(result.total);
    } catch {
      setErrorMsg('No se pudieron cargar las bolsas.');
    } finally {
      setLoading(false);
    }
  };

  // Productos/cortes distintos en bodega (para el filtro por producto).
  useEffect(() => {
    if (!token) return;
    void receptionsAPI.listBagNames(token).then(setBagNames).catch(() => setBagNames([]));
  }, [token]);

  useEffect(() => {
    void loadBags();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, statusFilter, typeFilter, nameFilter]);

  const summary = useMemo(() => {
    const byType = new Map<string, { count: number; kg: number }>();
    bags.forEach((b) => {
      const entry = byType.get(b.item_type) ?? { count: 0, kg: 0 };
      entry.count += 1;
      entry.kg += Number(b.weight_kg) || 0;
      byType.set(b.item_type, entry);
    });
    return Array.from(byType.entries());
  }, [bags]);

  const totalKg = useMemo(
    () => bags.reduce((sum, b) => sum + (Number(b.weight_kg) || 0), 0),
    [bags],
  );

  const handleMovement = async (bag: StockBag, action: 'reservar' | 'usar' | 'merma' | 'devolver') => {
    if (!token) return;
    const labels = { reservar: 'reservar', usar: 'dar de baja (usar)', merma: 'marcar como merma', devolver: 'devolver a disponible' };
    if (!window.confirm(`¿${labels[action]} la bolsa de ${bag.item_name} (${bag.weight_kg} kg)?`)) return;
    const reason = action === 'merma' ? (window.prompt('Motivo de la merma (opcional):') ?? '') : '';
    try {
      await receptionsAPI.bagMovement(bag.id, action, reason, token);
      await loadBags();
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'No se pudo registrar el movimiento.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">🏬 Bodega: bolsas disponibles</h1>
            <p className="text-sm text-slate-500">
              {total} bolsa(s) en la vista actual · {totalKg.toFixed(3)} kg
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

        {/* Filtros */}
        <div className="mb-4 flex flex-wrap gap-2">
          {[
            { value: 'available', label: 'Disponibles' },
            { value: 'reserved', label: 'Reservadas' },
            { value: 'used', label: 'Usadas' },
            { value: 'waste', label: 'Mermas' },
            { value: '', label: 'Todas' },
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
            {bagNames.map((name) => (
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
        </div>

        {/* Resumen por tipo */}
        {summary.length > 0 && (
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {summary.map(([type, data]) => (
              <div key={type} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                <p className="text-xs text-slate-500">
                  {RECEPTION_ITEM_TYPES.find((t) => t.value === type)?.label ?? type}
                </p>
                <p className="text-lg font-bold text-slate-900">{data.count}</p>
                <p className="text-xs text-slate-500">{data.kg.toFixed(2)} kg</p>
              </div>
            ))}
          </div>
        )}

        {/* Listado de bolsas */}
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <p className="px-5 py-6 text-sm text-slate-400">Cargando…</p>
          ) : bags.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-400">
              No hay bolsas con este filtro. Confirma una recepción para crear bolsas.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {bags.map((bag) => (
                <li key={bag.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {bag.item_name} <span className="font-normal text-slate-500">· {Number(bag.weight_kg).toFixed(3)} kg</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {bag.folio || 'sin folio'} · {RECEPTION_ITEM_TYPES.find((t) => t.value === bag.item_type)?.label ?? bag.item_type}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[bag.status] ?? ''}`}>
                      {STATUS_LABEL[bag.status] ?? bag.status}
                    </span>
                    {bag.status === 'available' && (
                      <>
                        <button
                          onClick={() => handleMovement(bag, 'reservar')}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-100"
                        >
                          Reservar
                        </button>
                        <button
                          onClick={() => handleMovement(bag, 'usar')}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          Usar / sacar
                        </button>
                        <button
                          onClick={() => handleMovement(bag, 'merma')}
                          className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                        >
                          Merma
                        </button>
                      </>
                    )}
                    {bag.status === 'reserved' && (
                      <>
                        <button
                          onClick={() => handleMovement(bag, 'usar')}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          Usar / sacar
                        </button>
                        <button
                          onClick={() => handleMovement(bag, 'devolver')}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          Devolver
                        </button>
                        <button
                          onClick={() => handleMovement(bag, 'merma')}
                          className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                        >
                          Merma
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default StockBagsPage;
