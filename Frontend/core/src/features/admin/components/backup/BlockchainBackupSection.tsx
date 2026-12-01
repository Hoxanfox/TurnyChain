import React, { useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { FaDownload, FaFileImport, FaLink, FaSearch, FaSyncAlt } from 'react-icons/fa';
import type { RootState } from '../../../../app/store';
import {
  previewBlockchainBackup,
  exportBlockchainBackup,
  restoreBlockchainBackup,
  restoreBlockchainBackupFromFile,
  type BlockchainOrdersBackup,
  type BlockchainOrdersRestoreResult,
} from './api/backupAPI';

const formatMoney = (value: number) => `$${value.toFixed(2)}`;

const formatBlockTime = (unix: number) => {
  if (!unix) return '—';
  return new Date(unix * 1000).toLocaleString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const BlockchainBackupSection: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);

  const [preview, setPreview] = useState<BlockchainOrdersBackup | null>(null);
  const [fromBlock, setFromBlock] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<BlockchainOrdersRestoreResult | null>(null);

  const isBusy = isScanning || isExporting || isRestoring;

  const parseFromBlock = (): number | undefined => {
    const trimmed = fromBlock.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new Error('El bloque inicial debe ser un número entero válido.');
    }
    return parsed;
  };

  const resetFeedback = () => {
    setMessage(null);
    setError(null);
    setRestoreResult(null);
  };

  const handleScan = async () => {
    if (!token) {
      setError('No hay sesion activa. Inicia sesion nuevamente.');
      return;
    }

    resetFeedback();
    setIsScanning(true);
    try {
      const start = parseFromBlock();
      const data = await previewBlockchainBackup(token, start);
      setPreview(data);
      if (data.total_on_chain === 0) {
        setMessage('No se encontraron comandas notarizadas en la blockchain (para el rango consultado).');
      }
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: string } }; message?: string };
      setError(err.response?.data?.error || err.message || 'No se pudo consultar la blockchain.');
      setPreview(null);
    } finally {
      setIsScanning(false);
    }
  };

  const handleExport = async () => {
    if (!token) {
      setError('No hay sesion activa. Inicia sesion nuevamente.');
      return;
    }

    resetFeedback();
    setIsExporting(true);
    try {
      const start = parseFromBlock();
      const response = await exportBlockchainBackup(token, start);
      const contentDisposition = response.headers['content-disposition'] as string | undefined;
      const filenameMatch = contentDisposition?.match(/filename="?([^\"]+)"?/i);
      const downloadName = filenameMatch?.[1] || `blockchain_orders_backup_${new Date().toISOString()}.json`;

      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = downloadName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);

      setMessage('Backup de comandas descargado correctamente.');
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: string } }; message?: string };
      setError(err.response?.data?.error || err.message || 'No se pudo descargar el backup.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleRestore = async () => {
    if (!token) {
      setError('No hay sesion activa. Inicia sesion nuevamente.');
      return;
    }
    if (!preview) {
      setError('Primero consulta la blockchain para obtener las comandas disponibles.');
      return;
    }

    resetFeedback();
    setIsRestoring(true);
    try {
      const response = await restoreBlockchainBackup(token, preview);
      setRestoreResult(response.result);
      setMessage(response.message);
      // Re-escanear para ver el nuevo estado (todo debería quedar "en BD")
      const data = await previewBlockchainBackup(token, parseFromBlock());
      setPreview(data);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: string } }; message?: string };
      setError(err.response?.data?.error || err.message || 'No se pudieron restaurar las comandas.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleRestoreFromFile = async (file: File) => {
    if (!token) {
      setError('No hay sesion activa. Inicia sesion nuevamente.');
      return;
    }

    resetFeedback();
    setIsRestoring(true);
    try {
      const response = await restoreBlockchainBackupFromFile(token, file);
      setRestoreResult(response.result);
      setMessage(response.message);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: string } }; message?: string };
      setError(err.response?.data?.error || err.message || 'No se pudo restaurar desde el archivo.');
    } finally {
      setIsRestoring(false);
    }
  };

  const summaryCards = useMemo(() => {
    if (!preview) return [];
    return [
      { label: 'Comandas en la blockchain', value: preview.total_on_chain, color: 'text-indigo-700' },
      { label: 'Ya existen en la BD', value: preview.existing_in_db, color: 'text-emerald-700' },
      { label: 'Faltan recuperar', value: preview.missing_in_db, color: 'text-amber-700' },
      { label: 'No se pudieron leer', value: preview.decrypt_errors, color: 'text-red-700' },
    ];
  }, [preview]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-5">
        <div className="flex items-center gap-2 text-indigo-800">
          <FaLink />
          <h2 className="text-xl font-bold">Comandas Notarizadas en Blockchain</h2>
        </div>
        <p className="mt-1 text-sm text-indigo-700">
          Recupera tus comandas desde la blockchain en caso de pérdida de información: consulta los registros
          notarizados, descarga un respaldo JSON o restaura directamente las comandas que falten en la base de datos.
          La blockchain funciona como tu respaldo inmutable: nunca se pierde lo que ya fue notarizado.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700" htmlFor="bc-from-block">
              Bloque inicial (opcional)
            </label>
            <input
              id="bc-from-block"
              type="number"
              min={0}
              value={fromBlock}
              onChange={(e) => setFromBlock(e.target.value)}
              placeholder="0 (todos)"
              className="mt-1 w-44 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <p className="mt-1 text-xs text-slate-500">Déjalo vacío para escanear desde el bloque 0.</p>
          </div>

          <button
            onClick={handleScan}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FaSearch />
            {isScanning ? 'Consultando…' : 'Consultar Blockchain'}
          </button>

          <button
            onClick={handleExport}
            disabled={isBusy || !preview}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 font-medium text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FaDownload />
            {isExporting ? 'Descargando…' : 'Descargar Backup (.json)'}
          </button>

          <button
            onClick={handleRestore}
            disabled={isBusy || !preview || preview.missing_in_db === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 font-medium text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FaSyncAlt />
            {isRestoring ? 'Restaurando…' : 'Restaurar faltantes a la BD'}
          </button>
        </div>

        <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">
          <FaFileImport />
          Restaurar desde archivo JSON descargado
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleRestoreFromFile(file);
              event.target.value = '';
            }}
          />
        </label>
      </div>

      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800">{message}</div>}

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-700">{error}</div>}

      {preview && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-slate-800">Resultado de la consulta</h3>
            <p className="text-xs text-slate-500">
              Contrato: <span className="font-mono">{preview.contract_address || '—'}</span> · Red ID:{' '}
              {preview.chain_id || '—'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {summaryCards.map((card) => (
              <div key={card.label} className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
                <p className={`text-3xl font-black ${card.color}`}>{card.value}</p>
                <p className="mt-1 text-xs font-medium text-slate-600">{card.label}</p>
              </div>
            ))}
          </div>

          {preview.invoices.length > 0 && (
            <div className="mt-4 max-h-80 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Mesa</th>
                    <th className="px-3 py-2">Total</th>
                    <th className="px-3 py-2">Mesero</th>
                    <th className="px-3 py-2">Fecha</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.invoices.map((entry) => (
                    <tr key={entry.tx_hash} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-semibold">
                        {entry.invoice ? `Mesa ${entry.invoice.table_number}` : '—'}
                      </td>
                      <td className="px-3 py-2">{entry.invoice ? formatMoney(entry.invoice.total) : '—'}</td>
                      <td className="px-3 py-2">{entry.invoice?.waiter_name || '—'}</td>
                      <td className="px-3 py-2 text-xs">{formatBlockTime(entry.block_time_unix)}</td>
                      <td className="px-3 py-2">
                        {entry.decrypt_error ? (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                            No legible
                          </span>
                        ) : entry.exists_in_db ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">
                            En BD
                          </span>
                        ) : (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700">
                            Falta recuperar
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-slate-500">
                        {entry.tx_hash.slice(0, 12)}…
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {restoreResult && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-lg font-semibold text-slate-800">Resumen de restauración</h3>
          <div className="grid grid-cols-1 gap-2 text-sm text-slate-700 md:grid-cols-2">
            <p>Comandas procesadas: {restoreResult.total_processed}</p>
            <p>Comandas restauradas: <strong className="text-emerald-700">{restoreResult.orders_restored}</strong></p>
            <p>Items restaurados: {restoreResult.items_restored}</p>
            <p>Omitidas (ya existian): {restoreResult.orders_skipped}</p>
            <p>No legibles: {restoreResult.decrypt_failed}</p>
          </div>
          {restoreResult.warnings && restoreResult.warnings.length > 0 && (
            <ul className="mt-4 max-h-40 space-y-1 overflow-auto text-xs text-amber-700">
              {restoreResult.warnings.map((warning) => (
                <li key={warning}>⚠ {warning}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default BlockchainBackupSection;
