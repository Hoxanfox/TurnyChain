import axios from 'axios';

// Cliente de la API de recuperación de comandas desde blockchain (Fases 0-3).
// Sigue el mismo patrón que backupAPI.ts: URL base configurable por entorno.

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const API_URL = '/api/blockchain/backup';

const withBaseURL = (path: string) => (API_BASE_URL ? `${API_BASE_URL}${path}` : path);

const authConfig = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

// ---------------------------------------------------------------------------
// Tipos (espejo exacto de los DTOs del backend)
// ---------------------------------------------------------------------------

export interface ProbeLimits {
  max_block_range: number;
  max_logs_per_call: number;
  detail: string;
}

export interface ActivityRegion {
  from_block: number;
  to_block: number;
  blocks: number;
  samples_total: number;
  samples_with_events: number;
  events_found: number;
  estimated_events: number;
}

export interface ActivitySpan {
  from_block: number;
  to_block: number;
  blocks: number;
  margin_blocks: number;
}

export interface ScanPlan {
  active_blocks: number;
  blocks_to_scan: number;
  rpc_calls_needed: number;
  parallelism: number;
  eta_seconds: number;
  eta_pretty: string;
  estimated_events: number;
  events_confidence: 'unknown' | 'low' | 'medium' | 'high';
  estimated_backup_kb: number;
  notes?: string[];
}

export interface ProbeResult {
  network: string;
  provider: string;
  contract_address: string;
  chain_id: number;
  latest_block: number;
  scanned_samples: number;
  rpc_calls_used: number;
  probe_seconds: number;
  limits: ProbeLimits;
  regions: ActivityRegion[];
  activity?: ActivitySpan;
  /** Fuentes disponibles para leer los eventos del contrato. */
  sources?: string[];
  /** Resumen de la comprobación de la API de explorador, si está configurada. */
  explorer_message?: string;
  scan_plan: ScanPlan;
  probed_at: string;
}

export interface ProviderStat {
  provider: string;
  calls: number;
  errors: number;
  last_error?: string;
  healthy: boolean;
}

export type ScanStatus = 'idle' | 'running' | 'paused' | 'cancelling' | 'done' | 'error';

export interface ScanProgress {
  status: ScanStatus;
  mode: string;
  /** Fuente con la que se está leyendo: 'explorer' o 'rpc'. */
  source?: string;
  from_block: number;
  to_block: number;
  total_blocks: number;
  scanned_blocks: number;
  last_scanned_block: number;
  percent: number;
  logs_found: number;
  saved_invoices: number;
  errors: number;
  rpc_calls: number;
  windows_total: number;
  windows_done: number;
  step: number;
  blocks_per_second: number;
  eta_seconds: number;
  eta_pretty: string;
  /** Avance cuando se leen transacciones del contrato (no hay bloques). */
  total_tx?: number;
  processed_tx?: number;
  started_at?: string;
  updated_at: string;
  providers?: ProviderStat[];
  failed_ranges?: string[];
  message?: string;
}

export interface ScanRequest {
  mode?: 'all' | 'range';
  /**
   * Fuente de lectura:
   * - 'auto' (por defecto): transacciones del contrato si se pueden leer, si no
   *   explorador, y como último recurso ventanas de bloques por RPC.
   * - 'transactions': lista las transacciones hechas al contrato (camino directo).
   * - 'explorer': eventos vía API de explorador.
   * - 'rpc': ventanas de bloques sobre el nodo RPC.
   */
  source?: 'auto' | 'transactions' | 'explorer' | 'rpc';
  from_block?: number;
  to_block?: number;
  window?: number;
  parallelism?: number;
  resume?: boolean;
}

export interface ScanState {
  id: string;
  chain_id?: number;
  contract_address?: string;
  from_block?: number;
  to_block?: number;
  last_scanned_block?: number;
  status: string;
  logs_found: number;
  errors: number;
  started_at?: string;
  updated_at: string;
}

export interface BackupStatus {
  cached_invoices: number;
  readable_invoices: number;
  verified_invoices: number;
  decrypt_errors: number;
  existing_in_db: number;
  missing_in_db: number;
  first_block?: number;
  last_block?: number;
  last_discovered_at?: string;
  scan?: ScanState;
}

export interface InvoiceSummary {
  tx_hash: string;
  order_id?: string;
  block_number: number;
  block_time?: string;
  total: number;
  table_number: number;
  waiter_name: string;
  hash_verified: boolean;
  decrypt_error?: string;
  source: string;
  discovered_at: string;
  exists_in_db: boolean;
}

export interface InvoicePage {
  items: InvoiceSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface InvoiceQuery {
  status?: 'all' | 'missing' | 'existing' | 'error' | 'unverified';
  q?: string;
  page?: number;
  page_size?: number;
}

export interface RestoreRequest {
  mode?: 'missing_only' | 'deep_repair';
  dry_run?: boolean;
  tx_hashes?: string[];
  limit?: number;
}

export interface RestoreResult {
  dry_run: boolean;
  mode: string;
  processed: number;
  orders_created: number;
  orders_repaired: number;
  orders_skipped: number;
  items_restored: number;
  unreadable: number;
  hash_invalid: number;
  failed: number;
  warnings?: string[];
  started_at: string;
  finished_at: string;
  seconds: number;
}

export interface RestoreResponse {
  message: string;
  result: RestoreResult;
}

export interface BackupImportResult {
  records_read: number;
  records_saved: number;
  invalid_lines: number;
  gzipped: boolean;
  seconds: number;
}

export interface BackupVerifyResult {
  checked: number;
  valid: number;
  hash_invalid: number;
  unreadable: number;
  updated: number;
  seconds: number;
  warnings?: string[];
}

export interface ImportResponse {
  message: string;
  result: BackupImportResult;
}

/** Transacción enviada al contrato inteligente (una por notarización). */
export interface ContractTransaction {
  tx_hash: string;
  block_number: number;
  from: string;
  to: string;
  timestamp?: string;
  failed?: boolean;
}

/** Vista previa de las transacciones del contrato. */
export interface ContractTransactionPage {
  contract: string;
  source: string;
  items: ContractTransaction[];
  total: number;
  truncated: boolean;
  seconds: number;
}

// ---------------------------------------------------------------------------
// Llamadas
// ---------------------------------------------------------------------------

export const probeRecovery = async (token: string, options?: {
  sample_depth?: number;
  parallelism?: number;
  window?: number;
}): Promise<ProbeResult> => {
  const params: Record<string, number> = {};
  if (options?.sample_depth) params.sample_depth = options.sample_depth;
  if (options?.parallelism) params.parallelism = options.parallelism;
  if (options?.window) params.window = options.window;

  const response = await axios.post(withBaseURL(`${API_URL}/probe`), {}, {
    ...authConfig(token),
    params,
  });
  return response.data as ProbeResult;
};

export const getBackupStatus = async (token: string): Promise<BackupStatus> => {
  const response = await axios.get(withBaseURL(`${API_URL}/status`), authConfig(token));
  return response.data as BackupStatus;
};

export const listBackupInvoices = async (token: string, query: InvoiceQuery = {}): Promise<InvoicePage> => {
  const params: Record<string, string | number> = {};
  if (query.status && query.status !== 'all') params.status = query.status;
  if (query.q) params.q = query.q;
  if (query.page) params.page = query.page;
  if (query.page_size) params.page_size = query.page_size;

  const response = await axios.get(withBaseURL(`${API_URL}/invoices`), {
    ...authConfig(token),
    params,
  });
  return response.data as InvoicePage;
};

export const startScan = async (token: string, req: ScanRequest = {}): Promise<ScanProgress> => {
  const response = await axios.post(withBaseURL(`${API_URL}/scan`), req, authConfig(token));
  return response.data as ScanProgress;
};

export const pauseScan = async (token: string): Promise<ScanProgress> => {
  const response = await axios.post(withBaseURL(`${API_URL}/scan/pause`), {}, authConfig(token));
  return response.data as ScanProgress;
};

export const resumeScan = async (token: string): Promise<ScanProgress> => {
  const response = await axios.post(withBaseURL(`${API_URL}/scan/resume`), {}, authConfig(token));
  return response.data as ScanProgress;
};

export const cancelScan = async (token: string): Promise<ScanProgress> => {
  const response = await axios.post(withBaseURL(`${API_URL}/scan/cancel`), {}, authConfig(token));
  return response.data as ScanProgress;
};

export const getScanProgress = async (token: string): Promise<ScanProgress> => {
  const response = await axios.get(withBaseURL(`${API_URL}/scan/progress`), authConfig(token));
  return response.data as ScanProgress;
};

export const restoreInvoices = async (token: string, req: RestoreRequest = {}): Promise<RestoreResponse> => {
  const response = await axios.post(withBaseURL(`${API_URL}/restore`), req, authConfig(token));
  return response.data as RestoreResponse;
};

/** Descarga el respaldo completo del cache como archivo .json.gz (streaming). */
export const exportBackupFile = async (token: string) => {
  return axios.get(withBaseURL(`${API_URL}/export`), {
    ...authConfig(token),
    responseType: 'blob' as const,
  });
};

/** Importa un respaldo exportado (.json.gz o JSON plano). No duplica comandas. */
export const importBackupFile = async (token: string, file: File): Promise<ImportResponse> => {
  const formData = new FormData();
  formData.append('file', file);

  const response = await axios.post(withBaseURL(`${API_URL}/import`), formData, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' },
  });
  return response.data as ImportResponse;
};

/** Re-verifica el hash de integridad de todas las comandas cacheadas. */
export const verifyBackup = async (token: string): Promise<BackupVerifyResult> => {
  const response = await axios.post(withBaseURL(`${API_URL}/verify`), {}, authConfig(token));
  return response.data as BackupVerifyResult;
};

/** Lista las transacciones hechas al contrato (una por notarización). */
export const getContractTransactions = async (token: string, limit = 50): Promise<ContractTransactionPage> => {
  const response = await axios.get(withBaseURL(`${API_URL}/contract/transactions`), {
    ...authConfig(token),
    params: { limit },
  });
  return response.data as ContractTransactionPage;
};

// errMessage extrae un mensaje legible de un error de axios/fetch.
export const errMessage = (e: unknown, fallback: string): string => {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err.response?.data?.error || err.message || fallback;
};
