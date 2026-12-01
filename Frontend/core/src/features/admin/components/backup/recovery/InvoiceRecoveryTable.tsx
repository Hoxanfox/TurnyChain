import React from 'react';
import type { InvoicePage, InvoiceSummary } from './api/blockchainRecoveryAPI';

interface Props {
  page: InvoicePage | null;
  loading: boolean;
  selected: Set<string>;
  onToggle: (txHash: string) => void;
  onTogglePage: (checked: boolean) => void;
  onPageChange: (nextPage: number) => void;
  onSelectAllMissing: () => void;
  onClearSelection: () => void;
}

const formatMoney = (value: number) => `$${(value ?? 0).toFixed(2)}`;

const formatBlockTime = (iso?: string) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const statusBadge = (item: InvoiceSummary) => {
  if (item.decrypt_error) {
    return <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">No legible</span>;
  }
  if (!item.hash_verified) {
    return <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">Hash inválido</span>;
  }
  if (item.exists_in_db) {
    return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">En BD</span>;
  }
  return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700">Falta en BD</span>;
};

/**
 * Tabla paginada de comandas descubiertas en la blockchain.
 *
 * Se pagina en el servidor (page_size acotado) en lugar de virtualizar: así la
 * lista puede tener miles de filas sin consumir memoria en el navegador.
 */
const InvoiceRecoveryTable: React.FC<Props> = ({
  page,
  loading,
  selected,
  onToggle,
  onTogglePage,
  onPageChange,
  onSelectAllMissing,
  onClearSelection,
}) => {
  const items = page?.items ?? [];
  const total = page?.total ?? 0;
  const currentPage = page?.page ?? 1;
  const totalPages = page?.total_pages ?? 0;

  const selectableHashes = items.filter((i) => !i.exists_in_db).map((i) => i.tx_hash);
  const allPageSelected = selectableHashes.length > 0 && selectableHashes.every((h) => selected.has(h));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onTogglePage(!allPageSelected)}
            disabled={selectableHashes.length === 0}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {allPageSelected ? 'Deseleccionar página' : 'Seleccionar faltantes de esta página'}
          </button>
          <button
            onClick={onSelectAllMissing}
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-800 transition hover:bg-amber-100"
          >
            Seleccionar todo lo que falta
          </button>
          <button
            onClick={onClearSelection}
            disabled={selected.size === 0}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Limpiar selección
          </button>
        </div>

        <p className="text-sm text-slate-600">
          <strong className="text-slate-800">{selected.size}</strong> seleccionada(s) · {total} comanda(s) en el filtro
        </p>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-100 text-xs uppercase text-slate-500">
            <tr>
              <th className="w-10 px-3 py-2">
                <span className="sr-only">Seleccionar</span>
              </th>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Mesa</th>
              <th className="px-3 py-2">Mesero</th>
              <th className="px-3 py-2">Total</th>
              <th className="px-3 py-2">Tx</th>
              <th className="px-3 py-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                  Cargando comandas…
                </td>
              </tr>
            )}

            {!loading && items.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                  No hay comandas para este filtro. Escanea la blockchain o cambia el filtro.
                </td>
              </tr>
            )}

            {!loading &&
              items.map((item) => (
                <tr key={item.tx_hash} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar comanda ${item.tx_hash.slice(0, 10)}`}
                      checked={selected.has(item.tx_hash)}
                      disabled={item.exists_in_db}
                      onChange={() => onToggle(item.tx_hash)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                    />
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600">{formatBlockTime(item.block_time)}</td>
                  <td className="px-3 py-2 font-semibold text-slate-800">{item.table_number || '—'}</td>
                  <td className="px-3 py-2 text-slate-700">{item.waiter_name || '—'}</td>
                  <td className="px-3 py-2 text-slate-800">{item.decrypt_error ? '—' : formatMoney(item.total)}</td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{item.tx_hash.slice(0, 12)}…</td>
                  <td className="px-3 py-2">{statusBadge(item)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="mt-3 flex items-center justify-between">
          <button
            onClick={() => onPageChange(currentPage - 1)}
            disabled={currentPage <= 1 || loading}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Anterior
          </button>
          <p className="text-sm text-slate-600">
            Página {currentPage} de {totalPages}
          </p>
          <button
            onClick={() => onPageChange(currentPage + 1)}
            disabled={currentPage >= totalPages || loading}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Siguiente
          </button>
        </div>
      )}
    </div>
  );
};

export default InvoiceRecoveryTable;
