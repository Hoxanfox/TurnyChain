import React, { useCallback, useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  FaCheckCircle,
  FaDatabase,
  FaDownload,
  FaExclamationTriangle,
  FaFileImport,
  FaPause,
  FaPlay,
  FaSearch,
  FaShieldAlt,
  FaStop,
  FaSyncAlt,
} from 'react-icons/fa';
import type { RootState } from '../../../../../app/store';
import {
  cancelScan,
  errMessage,
  exportBackupFile,
  getBackupStatus,
  getContractEvents,
  importBackupFile,
  listBackupInvoices,
  pauseScan,
  probeRecovery,
  restoreInvoices,
  resumeScan,
  startScan,
  verifyBackup,
  type BackupImportResult,
  type BackupStatus,
  type BackupVerifyResult,
  type ContractEventsPage,
  type InvoicePage,
  type ProbeResult,
  type RestoreRequest,
  type RestoreResult,
} from './api/blockchainRecoveryAPI';
import { useBlockchainScanProgress } from './hooks/useBlockchainScanProgress';
import InvoiceRecoveryTable from './InvoiceRecoveryTable';

type Step = 'diagnostico' | 'carga' | 'revision' | 'restauracion';
type InvoiceFilter = 'all' | 'missing' | 'existing' | 'error' | 'unverified';
type RestoreMode = 'missing_only' | 'deep_repair';

const STEPS: { id: Step; label: string }[] = [
  { id: 'diagnostico', label: 'Diagnóstico' },
  { id: 'carga', label: 'Cargar' },
  { id: 'revision', label: 'Revisar' },
  { id: 'restauracion', label: 'Restaurar' },
];

const fmt = new Intl.NumberFormat('es-CO');
const formatInt = (n: number) => fmt.format(n ?? 0);
const formatMoney = (n: number) => `$${(n ?? 0).toFixed(2)}`;

/**
 * Asistente de recuperación de comandas desde Arbiscan.
 *
 * Cuatro pasos: ver qué hay en la dirección del contrato, cargarlo al cache
 * local, revisar qué falta y restaurarlo sin duplicar registros.
 */
const BlockchainRecoveryWizard: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);

  const [step, setStep] = useState<Step>('diagnostico');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Diagnóstico
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [contractEvents, setContractEvents] = useState<ContractEventsPage | null>(null);
  const [eventsLoading, setEventsLoading] = useState(false);

  // Revisión
  const [page, setPage] = useState<InvoicePage | null>(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [filterStatus, setFilterStatus] = useState<InvoiceFilter>('missing');
  const [query, setQuery] = useState('');
  const [pageNum, setPageNum] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectAllMissing, setSelectAllMissing] = useState(false);

  // Restauración
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('missing_only');
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Respaldo (export / import / verificación)
  const [backupBusy, setBackupBusy] = useState(false);
  const [importResult, setImportResult] = useState<BackupImportResult | null>(null);
  const [verifyResult, setVerifyResult] = useState<BackupVerifyResult | null>(null);

  const { progress, refresh: refreshProgress } = useBlockchainScanProgress({
    token,
    enabled: step === 'carga',
  });

  const resetFeedback = () => {
    setError(null);
    setNotice(null);
  };

  // ---------------------------------------------------------------------------
  // Carga de datos
  // ---------------------------------------------------------------------------

  const loadStatus = useCallback(async () => {
    if (!token) return;
    try {
      setStatus(await getBackupStatus(token));
    } catch {
      // informativo
    }
  }, [token]);

  const loadInvoices = useCallback(async () => {
    if (!token) return;
    setTableLoading(true);
    try {
      const data = await listBackupInvoices(token, {
        status: filterStatus,
        q: query,
        page: pageNum,
        page_size: 50,
      });
      setPage(data);
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudieron cargar las comandas.'));
    } finally {
      setTableLoading(false);
    }
  }, [token, filterStatus, query, pageNum]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (step === 'revision') {
      void loadInvoices();
    }
  }, [step, loadInvoices]);

  // ---------------------------------------------------------------------------
  // Diagnóstico
  // ---------------------------------------------------------------------------

  const runProbe = async () => {
    if (!token) return;
    resetFeedback();
    setBusy(true);
    try {
      setProbe(await probeRecovery(token));
      setNotice('Comprobación completada.');
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo comprobar la conexión con Arbiscan.'));
    } finally {
      setBusy(false);
    }
  };

  // Muestra las comandas notarizadas del contrato, ya decodificadas.
  const loadContractEvents = async () => {
    if (!token) return;
    resetFeedback();
    setEventsLoading(true);
    try {
      setContractEvents(await getContractEvents(token, 50));
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudieron leer las comandas del contrato.'));
    } finally {
      setEventsLoading(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Carga al cache
  // ---------------------------------------------------------------------------

  const handleStartLoad = async () => {
    if (!token) return;
    resetFeedback();
    setBusy(true);
    try {
      await startScan(token, { mode: 'all' });
      await refreshProgress();
      setNotice('Carga iniciada.');
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo iniciar la carga.'));
    } finally {
      setBusy(false);
    }
  };

  const runLoadAction = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!token) return;
    resetFeedback();
    try {
      if (action === 'pause') await pauseScan(token);
      else if (action === 'resume') await resumeScan(token);
      else await cancelScan(token);
      await refreshProgress();
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo actualizar la carga.'));
    }
  };

  // ---------------------------------------------------------------------------
  // Revisión y restauración
  // ---------------------------------------------------------------------------

  const handleToggle = (txHash: string) => {
    setSelectAllMissing(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(txHash)) next.delete(txHash);
      else next.add(txHash);
      return next;
    });
  };

  const handleTogglePage = (checked: boolean) => {
    setSelectAllMissing(false);
    setSelected((prev) => {
      const next = new Set(prev);
      (page?.items ?? [])
        .filter((i) => !i.exists_in_db)
        .forEach((i) => {
          if (checked) next.add(i.tx_hash);
          else next.delete(i.tx_hash);
        });
      return next;
    });
  };

  const handleSelectAllMissing = () => {
    setSelectAllMissing(true);
    setSelected(new Set());
  };

  const handleClearSelection = () => {
    setSelectAllMissing(false);
    setSelected(new Set());
  };

  const handleRestore = async (dryRun: boolean) => {
    if (!token) return;
    resetFeedback();
    setRestoring(true);
    try {
      const useSelection = !selectAllMissing && selected.size > 0;
      const request: RestoreRequest = { mode: restoreMode, dry_run: dryRun };
      if (useSelection) {
        request.tx_hashes = Array.from(selected);
      }
      const response = await restoreInvoices(token, request);
      setRestoreResult(response.result);
      setNotice(response.message);
      if (!dryRun) {
        setSelected(new Set());
        setSelectAllMissing(false);
        void loadStatus();
        void loadInvoices();
      }
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudieron restaurar las comandas.'));
    } finally {
      setRestoring(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Respaldo del cache (export / import / verificación)
  // ---------------------------------------------------------------------------

  const handleExportBackup = async () => {
    if (!token) return;
    resetFeedback();
    setBackupBusy(true);
    try {
      const response = await exportBackupFile(token);
      const disposition = response.headers['content-disposition'] as string | undefined;
      const match = disposition?.match(/filename="?([^"]+)"?/i);
      const name = match?.[1] || `blockchain_invoices_${new Date().toISOString().slice(0, 10)}.json.gz`;

      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/gzip' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);

      setNotice('Respaldo descargado. Guardalo fuera de esta computadora (USB o nube).');
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo descargar el respaldo.'));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportBackup = async (file: File) => {
    if (!token) return;
    resetFeedback();
    setBackupBusy(true);
    try {
      const response = await importBackupFile(token, file);
      setImportResult(response.result);
      setNotice(response.message);
      void loadStatus();
      void loadInvoices();
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo importar el respaldo.'));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleVerifyBackup = async () => {
    if (!token) return;
    resetFeedback();
    setBackupBusy(true);
    try {
      setVerifyResult(await verifyBackup(token));
      setNotice('Verificación de integridad completada.');
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo verificar el respaldo.'));
    } finally {
      setBackupBusy(false);
    }
  };

  const downloadRestoreReport = () => {
    if (!restoreResult) return;
    const report = {
      generated_at: new Date().toISOString(),
      mode: restoreResult.mode,
      dry_run: restoreResult.dry_run,
      result: restoreResult,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `restore_report_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const loadRunning = progress?.status === 'running';
  const loadPaused = progress?.status === 'paused';

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="rounded-xl border border-teal-200 bg-teal-50 p-5">
        <div className="flex items-center gap-2 text-teal-800">
          <FaDatabase />
          <h2 className="text-xl font-bold">Recuperación de comandas desde Arbiscan</h2>
        </div>
        <p className="mt-1 text-sm text-teal-700">
          Con la API key de Arbiscan y la dirección del contrato se lee todo lo que hay en ella: cada
          notarización es una transacción que Arbiscan ya indexó. No se recorre la cadena de bloques.
        </p>
      </div>

      {/* Indicador de pasos */}
      <ol className="flex flex-wrap items-center gap-2">
        {STEPS.map((s, index) => {
          const currentIndex = STEPS.findIndex((x) => x.id === step);
          const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo';
          return (
            <li key={s.id} className="flex items-center gap-2">
              <button
                onClick={() => setStep(s.id)}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition ${
                  state === 'current'
                    ? 'bg-teal-600 text-white'
                    : state === 'done'
                      ? 'bg-teal-100 text-teal-800 hover:bg-teal-200'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                }`}
              >
                {state === 'done' ? <FaCheckCircle /> : <span>{index + 1}</span>}
                {s.label}
              </button>
              {index < STEPS.length - 1 && <span className="text-slate-300">→</span>}
            </li>
          );
        })}
      </ol>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-700">{error}</div>}

      {/* ---------------- 1. Diagnóstico ---------------- */}
      {step === 'diagnostico' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-slate-800">1 · Diagnóstico</h3>
              <p className="text-sm text-slate-600">
                Comprueba la conexión con Arbiscan y cuenta qué hay en la dirección del contrato.
              </p>
            </div>
            <button
              onClick={runProbe}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FaSearch />
              {busy ? 'Analizando…' : 'Comprobar ahora'}
            </button>
          </div>

          {probe && (
            <div className="space-y-3">
              <div
                className={`rounded-lg border p-4 text-sm ${
                  probe.configured ? 'border-indigo-200 bg-indigo-50 text-indigo-900' : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                <p>
                  <strong>Contrato:</strong> <span className="font-mono">{probe.contract_address || '—'}</span> ·{' '}
                  <strong>Red:</strong> {probe.network} · <strong>Fuente:</strong> {probe.provider}
                </p>
                <p>
                  <strong>Endpoint:</strong> <span className="font-mono text-xs">{probe.api_url || '—'}</span>
                </p>
                <p className="mt-1">🔎 {probe.api_message}</p>
                {!probe.configured && (
                  <p className="mt-2 font-medium">
                    Definí <code className="rounded bg-red-100 px-1">ARBISCAN_API_KEY</code> en el .env del backend y
                    reiniciá.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard
                  label="Notarizaciones encontradas"
                  value={probe.sample_truncated ? `${formatInt(probe.sample_events)}+` : formatInt(probe.sample_events)}
                  tone="text-indigo-700"
                />
                <StatCard label="Transacciones al contrato" value={formatInt(probe.total_tx)} tone="text-slate-800" />
                <StatCard label="Resultados por llamada" value={formatInt(probe.page_size)} tone="text-slate-800" />
                <StatCard label="Comprobación" value={`${probe.probe_seconds.toFixed(2)} s`} tone="text-amber-700" />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                <p>
                  <strong>API:</strong> {probe.rate_limit_per_sec} petición(es)/segundo ·{' '}
                  <strong>Resultados por página:</strong> {formatInt(probe.page_size)} ·{' '}
                  <strong>Comprobación:</strong> {probe.probe_seconds.toFixed(2)} s
                </p>
                {probe.notes?.map((n) => (
                  <p key={n} className="mt-1 text-amber-700">
                    ⚠ {n}
                  </p>
                ))}
              </div>

              {/* Ver las comandas del contrato */}
              <div className="rounded-lg border border-teal-200 bg-teal-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-semibold text-teal-900">Comandas en la dirección del contrato</h4>
                    <p className="text-sm text-teal-800">
                      Mirá qué hay antes de cargarlo: cada fila es una notarización, ya decodificada.
                    </p>
                  </div>
                  <button
                    onClick={loadContractEvents}
                    disabled={eventsLoading}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <FaSearch />
                    {eventsLoading ? 'Leyendo…' : 'Ver comandas'}
                  </button>
                </div>

                {contractEvents && (
                  <div className="mt-3">
                    <p className="text-sm text-teal-900">
                      <strong>{formatInt(contractEvents.total)}</strong> comanda(s) vía {contractEvents.source}
                      {contractEvents.truncated ? ' (mostrando las primeras)' : ''} ·{' '}
                      {contractEvents.seconds.toFixed(2)} s
                    </p>
                    <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-teal-200 bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-teal-100 text-teal-800">
                          <tr>
                            <th className="px-2 py-1">Comanda</th>
                            <th className="px-2 py-1">Mesa</th>
                            <th className="px-2 py-1">Mesero</th>
                            <th className="px-2 py-1">Total</th>
                            <th className="px-2 py-1">Estado</th>
                          </tr>
                        </thead>
                        <tbody>
                          {contractEvents.items.map((e) => (
                            <tr key={e.tx_hash} className="border-t border-teal-50">
                              <td className="px-2 py-1 font-mono">{(e.order_id || e.tx_hash).slice(0, 12)}…</td>
                              <td className="px-2 py-1">{e.table_number || '—'}</td>
                              <td className="px-2 py-1">{e.waiter_name || '—'}</td>
                              <td className="px-2 py-1">{e.readable ? formatMoney(e.total) : '—'}</td>
                              <td className="px-2 py-1">
                                {!e.readable ? (
                                  <span className="text-red-700">{e.error || 'no legible'}</span>
                                ) : e.hash_verified ? (
                                  <span className="text-emerald-700">ok</span>
                                ) : (
                                  <span className="text-rose-700">hash inválido</span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {contractEvents.items.length === 0 && (
                            <tr>
                              <td colSpan={5} className="px-2 py-4 text-center text-slate-500">
                                No se encontraron comandas en el contrato.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              <button
                onClick={() => setStep('carga')}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700"
              >
                Continuar a la carga →
              </button>
            </div>
          )}

          {status && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Comandas cacheadas" value={formatInt(status.cached_invoices)} tone="text-indigo-700" />
              <StatCard label="Ya existen en la BD" value={formatInt(status.existing_in_db)} tone="text-emerald-700" />
              <StatCard label="Faltan por restaurar" value={formatInt(status.missing_in_db)} tone="text-amber-700" />
              <StatCard label="No legibles" value={formatInt(status.decrypt_errors)} tone="text-red-700" />
            </div>
          )}

          {/* Respaldo del cache: fuera de esta máquina */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-semibold text-slate-800">Respaldo del cache local</h4>
                <p className="text-sm text-slate-600">
                  Descargá un archivo <code className="rounded bg-slate-200 px-1">.json.gz</code> con todas las
                  comandas cacheadas y guardalo fuera de esta computadora.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleExportBackup}
                  disabled={backupBusy}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FaDownload /> Descargar respaldo
                </button>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100">
                  <FaFileImport /> Importar respaldo
                  <input
                    type="file"
                    accept=".json,.gz,application/gzip,application/json"
                    className="hidden"
                    disabled={backupBusy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void handleImportBackup(file);
                      event.target.value = '';
                    }}
                  />
                </label>

                <button
                  onClick={handleVerifyBackup}
                  disabled={backupBusy}
                  className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-medium text-indigo-800 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FaShieldAlt /> Verificar integridad
                </button>
              </div>
            </div>

            {importResult && (
              <p className="mt-3 text-sm text-slate-700">
                Importación: <strong>{formatInt(importResult.records_saved)}</strong> de{' '}
                {formatInt(importResult.records_read)} registro(s) ·{' '}
                {importResult.invalid_lines > 0
                  ? `${formatInt(importResult.invalid_lines)} línea(s) inválidas · `
                  : ''}
                {importResult.gzipped ? 'archivo comprimido' : 'JSON plano'} · {importResult.seconds.toFixed(2)} s
              </p>
            )}

            {verifyResult && (
              <div className="mt-3 text-sm text-slate-700">
                <p>
                  Verificación: <strong>{formatInt(verifyResult.checked)}</strong> comprobadas ·{' '}
                  <strong className="text-emerald-700">{formatInt(verifyResult.valid)} válidas</strong> ·{' '}
                  <strong className="text-rose-700">{formatInt(verifyResult.hash_invalid)} con hash inválido</strong> ·{' '}
                  {formatInt(verifyResult.unreadable)} ilegibles · {formatInt(verifyResult.updated)} flag(s) corregido(s)
                </p>
                {verifyResult.warnings && verifyResult.warnings.length > 0 && (
                  <ul className="mt-2 max-h-32 space-y-1 overflow-auto rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                    {verifyResult.warnings.map((w) => (
                      <li key={w}>⚠ {w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- 2. Carga ---------------- */}
      {step === 'carga' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-slate-800">2 · Cargar comandas al cache local</h3>
              <p className="text-sm text-slate-600">
                Se leen todas las notarizaciones del contrato desde Arbiscan y se guardan en el cache local.
                Es idempotente: repetir la carga nunca duplica comandas.
              </p>
            </div>
            <button
              onClick={handleStartLoad}
              disabled={busy || loadRunning}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FaPlay />
              Iniciar carga
            </button>
          </div>

          {progress && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-700">
                  Estado: <span className="capitalize">{progress.status}</span>
                  {progress.message ? ` · ${progress.message}` : ''}
                </p>
                <div className="flex gap-2">
                  {loadRunning && (
                    <button
                      onClick={() => void runLoadAction('pause')}
                      className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-800 transition hover:bg-amber-100"
                    >
                      <FaPause /> Pausar
                    </button>
                  )}
                  {loadPaused && (
                    <button
                      onClick={() => void runLoadAction('resume')}
                      className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm text-emerald-800 transition hover:bg-emerald-100"
                    >
                      <FaPlay /> Reanudar
                    </button>
                  )}
                  {(loadRunning || loadPaused) && (
                    <button
                      onClick={() => void runLoadAction('cancel')}
                      className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-sm text-red-800 transition hover:bg-red-100"
                    >
                      <FaStop /> Cancelar
                    </button>
                  )}
                  <button
                    onClick={() => void refreshProgress()}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100"
                  >
                    <FaSyncAlt /> Actualizar
                  </button>
                </div>
              </div>

              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200">
                {progress.total_events > 0 ? (
                  <div
                    className="h-full rounded-full bg-teal-500 transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
                  />
                ) : (
                  <div
                    className={`h-full w-full rounded-full bg-gradient-to-r from-teal-300 via-teal-500 to-teal-300 ${
                      loadRunning ? 'animate-pulse' : 'opacity-70'
                    }`}
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm text-slate-700 lg:grid-cols-4">
                <p>
                  🧾 <strong className="text-lg">{formatInt(progress.processed_events)}</strong> comandas leídas
                  {progress.total_events > 0 ? ` / ${formatInt(progress.total_events)}` : ''}
                </p>
                <p>
                  📦 <strong>{formatInt(progress.saved_invoices)}</strong> guardadas ·{' '}
                  {formatInt(progress.skipped_existing)} ya estaban
                </p>
                <p>
                  ⚡ {formatInt(progress.requests)} llamadas · ⏱ ETA {progress.eta_pretty}
                </p>
                <p>
                  {progress.errors > 0 ? `⚠ ${formatInt(progress.errors)} errores` : 'Sin errores'}
                  {progress.events_per_second > 0
                    ? ` · ${progress.events_per_second.toFixed(1)} comandas/s`
                    : ''}
                </p>
              </div>

              {progress.errors_detail && progress.errors_detail.length > 0 && (
                <ul className="max-h-32 space-y-1 overflow-auto rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                  {progress.errors_detail.map((d) => (
                    <li key={d}>
                      <FaExclamationTriangle className="mr-1 inline" />
                      {d}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <button
            onClick={() => setStep('revision')}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700"
          >
            Revisar comandas →
          </button>
        </div>
      )}

      {/* ---------------- 3. Revisión ---------------- */}
      {step === 'revision' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-slate-800">3 · Revisar y seleccionar</h3>
              <p className="text-sm text-slate-600">
                Marcá las comandas que querés restaurar, o dejá la selección vacía para restaurar todo lo que falta.
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="rc-filter">
                  Filtro
                </label>
                <select
                  id="rc-filter"
                  value={filterStatus}
                  onChange={(e) => {
                    setFilterStatus(e.target.value as InvoiceFilter);
                    setPageNum(1);
                  }}
                  className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none"
                >
                  <option value="missing">Solo faltantes</option>
                  <option value="existing">Ya existen en la BD</option>
                  <option value="error">No legibles</option>
                  <option value="unverified">Hash inválido</option>
                  <option value="all">Todas</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="rc-search">
                  Buscar
                </label>
                <input
                  id="rc-search"
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPageNum(1);
                  }}
                  placeholder="tx, orden o mesero"
                  className="mt-1 w-56 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {selectAllMissing && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Se restaurarán <strong>TODAS</strong> las comandas que faltan, no solo las marcadas. Usá «Limpiar
              selección» para volver a la selección manual.
            </div>
          )}

          <InvoiceRecoveryTable
            page={page}
            loading={tableLoading}
            selected={selected}
            onToggle={handleToggle}
            onTogglePage={handleTogglePage}
            onPageChange={setPageNum}
            onSelectAllMissing={handleSelectAllMissing}
            onClearSelection={handleClearSelection}
          />

          <button
            onClick={() => setStep('restauracion')}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700"
          >
            Ir a restaurar →
          </button>
        </div>
      )}

      {/* ---------------- 4. Restauración ---------------- */}
      {step === 'restauracion' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-800">4 · Restaurar</h3>

          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700">Modo</label>
              <div className="mt-1 flex gap-3">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="restore-mode"
                    checked={restoreMode === 'missing_only'}
                    onChange={() => setRestoreMode('missing_only')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  Solo lo que falta
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="restore-mode"
                    checked={restoreMode === 'deep_repair'}
                    onChange={() => setRestoreMode('deep_repair')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  También reparar ítems incompletos
                </label>
              </div>
            </div>

            <p className="text-sm text-slate-600">
              {selectAllMissing
                ? 'Se restaurarán TODAS las comandas que faltan en la BD.'
                : selected.size > 0
                  ? `Se restaurarán ${selected.size} comanda(s) seleccionadas.`
                  : 'Sin selección: se restaurará todo lo que falta.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => void handleRestore(true)}
              disabled={restoring}
              className="inline-flex items-center gap-2 rounded-lg border border-teal-300 bg-teal-50 px-4 py-2.5 font-medium text-teal-800 transition hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FaSearch />
              {restoring ? 'Simulando…' : 'Vista previa (dry-run)'}
            </button>
            <button
              onClick={() => void handleRestore(false)}
              disabled={restoring}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 font-medium text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FaSyncAlt />
              {restoring ? 'Restaurando…' : 'Restaurar ahora'}
            </button>
          </div>

          {restoreResult && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-700">
                {restoreResult.dry_run ? 'Simulación' : 'Restauración'} completada en{' '}
                {restoreResult.seconds.toFixed(2)} s · modo {restoreResult.mode}
              </p>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Procesadas" value={formatInt(restoreResult.processed)} tone="text-slate-800" />
                <StatCard label="Creadas" value={formatInt(restoreResult.orders_created)} tone="text-emerald-700" />
                <StatCard label="Reparadas" value={formatInt(restoreResult.orders_repaired)} tone="text-indigo-700" />
                <StatCard
                  label="Omitidas (ya existían)"
                  value={formatInt(restoreResult.orders_skipped)}
                  tone="text-slate-600"
                />
                <StatCard label="Ítems restaurados" value={formatInt(restoreResult.items_restored)} tone="text-slate-800" />
                <StatCard label="No legibles" value={formatInt(restoreResult.unreadable)} tone="text-red-700" />
                <StatCard label="Hash inválido" value={formatInt(restoreResult.hash_invalid)} tone="text-rose-700" />
                <StatCard label="Fallidas" value={formatInt(restoreResult.failed)} tone="text-red-700" />
              </div>

              {restoreResult.warnings && restoreResult.warnings.length > 0 && (
                <ul className="max-h-48 space-y-1 overflow-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  {restoreResult.warnings.map((w) => (
                    <li key={w}>⚠ {w}</li>
                  ))}
                </ul>
              )}

              <button
                onClick={downloadRestoreReport}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
              >
                <FaDownload /> Descargar informe (.json)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// StatCard es una tarjeta de métrica reutilizable del asistente.
const StatCard: React.FC<{ label: string; value: string; tone?: string }> = ({ label, value, tone }) => (
  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
    <p className={`text-2xl font-black ${tone ?? 'text-slate-800'}`}>{value}</p>
    <p className="mt-1 text-xs font-medium text-slate-600">{label}</p>
  </div>
);

export default BlockchainRecoveryWizard;
