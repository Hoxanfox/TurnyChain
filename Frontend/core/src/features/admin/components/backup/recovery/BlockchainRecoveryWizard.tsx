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
  getContractTransactions,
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
  type ContractTransactionPage,
  type InvoicePage,
  type ProbeResult,
  type RestoreRequest,
  type RestoreResult,
} from './api/blockchainRecoveryAPI';
import { useBlockchainScanProgress } from './hooks/useBlockchainScanProgress';
import InvoiceRecoveryTable from './InvoiceRecoveryTable';

type Step = 'diagnostico' | 'escaneo' | 'revision' | 'restauracion';
type InvoiceFilter = 'all' | 'missing' | 'existing' | 'error' | 'unverified';
type RestoreMode = 'missing_only' | 'deep_repair';

const STEPS: { id: Step; label: string }[] = [
  { id: 'diagnostico', label: 'Diagnóstico' },
  { id: 'escaneo', label: 'Descubrir' },
  { id: 'revision', label: 'Revisar' },
  { id: 'restauracion', label: 'Restaurar' },
];

const fmt = new Intl.NumberFormat('es-CO');
const formatInt = (n: number) => fmt.format(n ?? 0);

const confidenceLabel: Record<string, string> = {
  unknown: 'desconocida',
  low: 'baja',
  medium: 'media',
  high: 'alta',
};

/**
 * Asistente de recuperación de comandas desde blockchain.
 *
 * Cuatro pasos: descubrir qué hay en la cadena, escanearlo con progreso en vivo,
 * revisar qué falta y restaurarlo sin duplicar registros.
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

  // Escaneo
  const [scanMode, setScanMode] = useState<'all' | 'range'>('all');
  const [scanSource, setScanSource] = useState<'auto' | 'transactions' | 'explorer' | 'rpc'>('auto');
  const [fromBlock, setFromBlock] = useState('');
  const [toBlock, setToBlock] = useState('');
  const [resumeScanChecked, setResumeScanChecked] = useState(true);

  // Transacciones del contrato (vista previa)
  const [contractTx, setContractTx] = useState<ContractTransactionPage | null>(null);
  const [contractTxLoading, setContractTxLoading] = useState(false);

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
    enabled: step === 'escaneo',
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
      const result = await probeRecovery(token);
      setProbe(result);
      setNotice('Reconocimiento completado.');
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo ejecutar el reconocimiento.'));
    } finally {
      setBusy(false);
    }
  };

  // Muestra las transacciones hechas al contrato: una por notarización.
  const loadContractTransactions = async () => {
    if (!token) return;
    resetFeedback();
    setContractTxLoading(true);
    try {
      setContractTx(await getContractTransactions(token, 50));
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudieron leer las transacciones del contrato.'));
    } finally {
      setContractTxLoading(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Escaneo
  // ---------------------------------------------------------------------------

  const handleStartScan = async () => {
    if (!token) return;
    resetFeedback();
    setBusy(true);
    try {
      if (scanMode === 'range') {
        const from = Number(fromBlock);
        const to = Number(toBlock);
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
          setError('Indica un rango de bloques válido (from_block ≤ to_block).');
          return;
        }
        await startScan(token, { mode: 'range', source: scanSource, from_block: from, to_block: to, resume: resumeScanChecked });
      } else {
        await startScan(token, { mode: 'all', source: scanSource, resume: resumeScanChecked });
      }
      await refreshProgress();
      setNotice('Escaneo iniciado.');
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo iniciar el escaneo.'));
    } finally {
      setBusy(false);
    }
  };

  const runScanAction = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!token) return;
    resetFeedback();
    try {
      if (action === 'pause') await pauseScan(token);
      else if (action === 'resume') await resumeScan(token);
      else await cancelScan(token);
      await refreshProgress();
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo actualizar el escaneo.'));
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
      setError(errMessage(e, 'No se pudo restaurar las comandas.'));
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

  const scanRunning = progress?.status === 'running';
  const scanPaused = progress?.status === 'paused';

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="rounded-xl border border-teal-200 bg-teal-50 p-5">
        <div className="flex items-center gap-2 text-teal-800">
          <FaDatabase />
          <h2 className="text-xl font-bold">Recuperación de comandas desde Blockchain</h2>
        </div>
        <p className="mt-1 text-sm text-teal-700">
          Descubre, escanea y restaura tus comandas notarizadas sin duplicar registros. Todo el proceso es
          pausable, reanudable y reversible mediante una simulación previa.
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
                Mide los límites reales de tu nodo RPC y localiza la ventana de actividad del contrato. No hace
                falta barrer toda la cadena.
              </p>
            </div>
            <button
              onClick={runProbe}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FaSearch />
              {busy ? 'Analizando…' : 'Ejecutar reconocimiento'}
            </button>
          </div>

          {status && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Comandas cacheadas" value={formatInt(status.cached_invoices)} tone="text-indigo-700" />
              <StatCard label="Ya existen en la BD" value={formatInt(status.existing_in_db)} tone="text-emerald-700" />
              <StatCard label="Faltan por restaurar" value={formatInt(status.missing_in_db)} tone="text-amber-700" />
              <StatCard label="No legibles" value={formatInt(status.decrypt_errors)} tone="text-red-700" />
            </div>
          )}

          {probe && (
            <div className="space-y-3">
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900">
                <p>
                  <strong>Contrato:</strong> <span className="font-mono">{probe.contract_address || '—'}</span>
                </p>
                <p>
                  <strong>Fuentes para leer sus eventos:</strong> {probe.sources?.join(' · ') || 'rpc'}
                </p>
                {probe.explorer_message && (
                  <p className="mt-1 text-indigo-800">🔎 {probe.explorer_message}</p>
                )}
                {!probe.activity && (
                  <p className="mt-2 font-medium text-amber-800">
                    ⚠ El muestreo por RPC no alcanza a ver las comandas (pocos eventos en muchos millones de bloques).
                    Con la API del explorador se leen todos de una vez: usá «Iniciar escaneo» con fuente
                    <strong> explorador</strong>.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Red" value={probe.network} tone="text-slate-800" />
                <StatCard
                  label="Límite del RPC"
                  value={`${formatInt(probe.limits.max_block_range)} bloques/llamada`}
                  tone="text-slate-800"
                />
                <StatCard label="Comandas estimadas" value={`~${formatInt(probe.scan_plan.estimated_events)}`} tone="text-indigo-700" />
                <StatCard label="ETA del escaneo" value={probe.scan_plan.eta_pretty} tone="text-amber-700" />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                <p>
                  <strong>Ventana de actividad:</strong>{' '}
                  {probe.activity
                    ? `bloques ${formatInt(probe.activity.from_block)} → ${formatInt(probe.activity.to_block)} (${formatInt(probe.activity.blocks)} bloques, ±${formatInt(probe.activity.margin_blocks)})`
                    : 'sin actividad detectada'}
                </p>
                <p>
                  <strong>Proveedores:</strong> {probe.provider} · <strong>Último bloque:</strong>{' '}
                  {formatInt(probe.latest_block)} · <strong>Confianza de la estimación:</strong>{' '}
                  {confidenceLabel[probe.scan_plan.events_confidence] ?? probe.scan_plan.events_confidence}
                </p>
                <p>
                  <strong>Llamadas estimadas:</strong> {formatInt(probe.scan_plan.rpc_calls_needed)} ·{' '}
                  <strong>Tamaño del respaldo:</strong> ~{formatInt(Math.round(probe.scan_plan.estimated_backup_kb / 1024))} MB
                </p>
                {probe.scan_plan.notes?.map((n) => (
                  <p key={n} className="mt-1 text-amber-700">
                    ⚠ {n}
                  </p>
                ))}
              </div>

              <button
                onClick={() => setStep('escaneo')}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700"
              >
                Continuar al escaneo →
              </button>
            </div>
          )}

          {/* Transacciones del contrato (una por notarización) */}
          <div className="rounded-lg border border-teal-200 bg-teal-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-semibold text-teal-900">Transacciones del contrato</h4>
                <p className="text-sm text-teal-800">
                  Cada notarización de comanda es una transacción hacia el contrato. Acá se listan
                  directamente, sin recorrer bloques.
                </p>
              </div>
              <button
                onClick={loadContractTransactions}
                disabled={contractTxLoading}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <FaSearch />
                {contractTxLoading ? 'Leyendo…' : 'Ver transacciones'}
              </button>
            </div>

            {contractTx && (
              <div className="mt-3">
                <p className="text-sm text-teal-900">
                  <strong>{formatInt(contractTx.total)}</strong> transacción(es) vía {contractTx.source}
                  {contractTx.truncated ? ' (mostrando las primeras)' : ''} · {contractTx.seconds.toFixed(2)} s
                </p>
                <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-teal-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-teal-100 text-teal-800">
                      <tr>
                        <th className="px-2 py-1">Tx</th>
                        <th className="px-2 py-1">Bloque</th>
                        <th className="px-2 py-1">Fecha</th>
                        <th className="px-2 py-1">Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contractTx.items.map((t) => (
                        <tr key={t.tx_hash} className="border-t border-teal-50">
                          <td className="px-2 py-1 font-mono">{t.tx_hash.slice(0, 14)}…</td>
                          <td className="px-2 py-1">{formatInt(t.block_number)}</td>
                          <td className="px-2 py-1">
                            {t.timestamp ? new Date(t.timestamp).toLocaleString('es-CO') : '—'}
                          </td>
                          <td className="px-2 py-1">
                            {t.failed ? (
                              <span className="text-red-700">revertida</span>
                            ) : (
                              <span className="text-emerald-700">ok</span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {contractTx.items.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-2 py-4 text-center text-slate-500">
                            No se encontraron transacciones hacia el contrato.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Respaldo del cache: fuera de esta máquina */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-semibold text-slate-800">Respaldo del cache local</h4>
                <p className="text-sm text-slate-600">
                  Descargá un archivo <code className="rounded bg-slate-200 px-1">.json.gz</code> con todas las
                  comandas cacheadas y guardalo fuera de esta computadora. Podés importarlo en otra instalación
                  sin volver a escanear la blockchain.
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
                {importResult.invalid_lines > 0 ? `${formatInt(importResult.invalid_lines)} línea(s) inválidas · ` : ''}
                {importResult.gzipped ? 'archivo comprimido' : 'JSON plano'} · {importResult.seconds.toFixed(2)} s
              </p>
            )}

            {verifyResult && (
              <div className="mt-3 text-sm text-slate-700">
                <p>
                  Verificación: <strong>{formatInt(verifyResult.checked)}</strong> comprobadas ·{' '}
                  <strong className="text-emerald-700">{formatInt(verifyResult.valid)} válidas</strong> ·{' '}
                  <strong className="text-rose-700">{formatInt(verifyResult.hash_invalid)} con hash inválido</strong> ·{' '}
                  {formatInt(verifyResult.unreadable)} ilegibles · {formatInt(verifyResult.updated)} flag(s)
                  corregido(s)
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

      {/* ---------------- 2. Escaneo ---------------- */}
      {step === 'escaneo' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-800">2 · Descubrir comandas</h3>

          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700">¿Qué querés escanear?</label>
              <div className="mt-1 flex gap-3">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="scan-mode"
                    checked={scanMode === 'all'}
                    onChange={() => setScanMode('all')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  Actividad detectada (recomendado)
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="scan-mode"
                    checked={scanMode === 'range'}
                    onChange={() => setScanMode('range')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  Rango de bloques
                </label>
              </div>
            </div>

            {scanMode === 'range' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700" htmlFor="rc-from">
                    Bloque inicial
                  </label>
                  <input
                    id="rc-from"
                    type="number"
                    min={0}
                    value={fromBlock}
                    onChange={(e) => setFromBlock(e.target.value)}
                    className="mt-1 w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700" htmlFor="rc-to">
                    Bloque final
                  </label>
                  <input
                    id="rc-to"
                    type="number"
                    min={0}
                    value={toBlock}
                    onChange={(e) => setToBlock(e.target.value)}
                    className="mt-1 w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700">Fuente de lectura</label>
              <div className="mt-1 flex flex-wrap gap-3">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="scan-source"
                    checked={scanSource === 'transactions'}
                    onChange={() => setScanSource('transactions')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  <strong>Transacciones del contrato (recomendado)</strong>
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="scan-source"
                    checked={scanSource === 'auto'}
                    onChange={() => setScanSource('auto')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  Automática
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="scan-source"
                    checked={scanSource === 'explorer'}
                    onChange={() => setScanSource('explorer')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  API del explorador (logs)
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="radio"
                    name="scan-source"
                    checked={scanSource === 'rpc'}
                    onChange={() => setScanSource('rpc')}
                    className="text-teal-600 focus:ring-teal-500"
                  />
                  Nodo RPC (ventanas de bloques)
                </label>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Cada notarización es una transacción hacia el contrato: listarlas es directo y no hay que recorrer
                bloques.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={resumeScanChecked}
                onChange={(e) => setResumeScanChecked(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              Reanudar desde el cursor guardado
            </label>

            <button
              onClick={handleStartScan}
              disabled={busy || scanRunning}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-medium text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <FaPlay />
              Iniciar escaneo
            </button>
          </div>

          {progress && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-700">
                  Estado: <span className="capitalize">{progress.status}</span>
                  {progress.source ? ` · fuente ${progress.source}` : ''}
                  {progress.message ? ` · ${progress.message}` : ''}
                </p>
                <div className="flex gap-2">
                  {scanRunning && (
                    <button
                      onClick={() => void runScanAction('pause')}
                      className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-800 transition hover:bg-amber-100"
                    >
                      <FaPause /> Pausar
                    </button>
                  )}
                  {scanPaused && (
                    <button
                      onClick={() => void runScanAction('resume')}
                      className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm text-emerald-800 transition hover:bg-emerald-100"
                    >
                      <FaPlay /> Reanudar
                    </button>
                  )}
                  {(scanRunning || scanPaused) && (
                    <button
                      onClick={() => void runScanAction('cancel')}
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
                <div
                  className="h-full rounded-full bg-teal-500 transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm text-slate-700 lg:grid-cols-4">
                <p>
                  {progress.source === 'transactions' ? (
                    <>
                      🧾 <strong>{formatInt(progress.processed_tx ?? 0)}</strong> transacción(es) leídas
                    </>
                  ) : (
                    <>
                      <strong>{progress.percent.toFixed(1)}%</strong> · {formatInt(progress.scanned_blocks)} /{' '}
                      {formatInt(progress.total_blocks)} bloques
                    </>
                  )}
                </p>
                <p>
                  📦 <strong>{formatInt(progress.saved_invoices)}</strong> comandas guardadas ·{' '}
                  {formatInt(progress.logs_found)} eventos
                </p>
                <p>
                  ⚡ {formatInt(Math.round(progress.blocks_per_second))} bloques/s · ⏱ ETA {progress.eta_pretty}
                </p>
                <p>
                  {progress.errors > 0 ? `⚠ ${formatInt(progress.errors)} errores` : 'Sin errores'} · ventana{' '}
                  {formatInt(progress.step)} bloques
                </p>
              </div>

              {progress.providers && progress.providers.length > 0 && (
                <div className="space-y-1">
                  <div className="flex flex-wrap gap-2">
                    {progress.providers.map((p) => (
                      <span
                        key={p.provider}
                        className={`rounded-full px-3 py-1 text-xs font-medium ${
                          p.healthy ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {p.provider} · {formatInt(p.calls)} llamadas
                        {p.errors > 0 ? ` · ${formatInt(p.errors)} err` : ''}
                      </span>
                    ))}
                  </div>
                  {progress.providers
                    .filter((p) => p.last_error)
                    .map((p) => (
                      <p key={`err-${p.provider}`} className="text-xs text-red-700">
                        <FaExclamationTriangle className="mr-1 inline" />
                        {p.provider}: {p.last_error}
                      </p>
                    ))}
                </div>
              )}

              {progress.failed_ranges && progress.failed_ranges.length > 0 && (
                <p className="text-xs text-red-700">
                  <FaExclamationTriangle className="mr-1 inline" />
                  Rangos con error (se pueden re-escanear): {progress.failed_ranges.join(', ')}
                </p>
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
              Se restaurarán <strong>TODAS</strong> las comandas que faltan, no solo las marcadas. Usá
              «Limpiar selección» para volver a la selección manual.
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
                <StatCard label="Omitidas (ya existían)" value={formatInt(restoreResult.orders_skipped)} tone="text-slate-600" />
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
