import axios from 'axios';

// Cliente de la API de recuperación de comandas desde Arbiscan.
// Sigue el mismo patrón que backupAPI.ts: URL base configurable por entorno.

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const API_URL = '/api/blockchain/backup';

const withBaseURL = (path: string) => (API_BASE_URL ? `${API_BASE_URL}${path}` : path);

const authConfig = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

// ---------------------------------------------------------------------------
// Tipos (espejo exacto de los DTOs del backend)
// ---------------------------------------------------------------------------

/** Comprobación de la conexión con la API y de lo que hay en el contrato. */
export interface ProbeResult {
  network: string;
  provider: string;
  contract_address: string;
  chain_id: number;
  /** ¿Hay API key configurada? */
  configured: boolean;
  /** Endpoint que se está usando (sin la API key). */
  api_url: string;
  /** Resultado de la comprobación contra la API. */
  api_message: string;
  rate_limit_per_sec: number;
  page_size: number;
  /** Notarizaciones encontradas en la muestra rápida del diagnóstico. */
  sample_events: number;
  /** true si la muestra se llenó: hay más comandas de las mostradas. */
  sample_truncated: boolean;
  /** Transacciones enviadas al contrato. */
  total_tx: number;
  probe_seconds: number;
  notes?: string[];
  probed_at: string;
}

export type ScanStatus = 'idle' | 'running' | 'paused' | 'done' | 'error';

/** Estado de la carga de comandas desde Arbiscan. */
export interface ScanProgress {
  status: ScanStatus;
  mode: string;
  source: string;
  total_events: number;
  processed_events: number;
  saved_invoices: number;
  skipped_existing: number;
  page: number;
  page_size: number;
  requests: number;
  errors: number;
  percent: number;
  events_per_second: number;
  eta_seconds: number;
  eta_pretty: string;
  started_at?: string;
  updated_at: string;
  message?: string;
  errors_detail?: string[];
}

export interface ScanRequest {
  /** 'all' carga todo lo que hay en la dirección del contrato. */
  mode?: 'all' | 'range';
  from_block?: number;
  to_block?: number;
  /** Solo cuenta, sin guardar. */
  count_only?: boolean;
}

/** Transacción enviada al contrato (una por notarización). */
export interface ContractTransaction {
  tx_hash: string;
  block_number: number;
  from: string;
  to: string;
  timestamp?: string;
  failed?: boolean;
}

export interface ContractTransactionPage {
  contract: string;
  source: string;
  items: ContractTransaction[];
  total: number;
  truncated: boolean;
  seconds: number;
  rate_limit_per_sec: number;
}

/** Comanda notarizada tal como aparece en el contrato, ya decodificada. */
export interface ContractInvoicePreview {
  tx_hash: string;
  block_number: number;
  order_id?: string;
  table_number: number;
  waiter_name: string;
  total: number;
  timestamp?: string;
  readable: boolean;
  hash_verified: boolean;
  error?: string;
}

export interface ContractEventsPage {
  contract: string;
  source: string;
  items: ContractInvoicePreview[];
  total: number;
  truncated: boolean;
  seconds: number;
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

// ---------------------------------------------------------------------------
// Llamadas
// ---------------------------------------------------------------------------

/** Comprueba Arbiscan y cuenta qué hay en la dirección del contrato. */
export const probeRecovery = async (token: string): Promise<ProbeResult> => {
  const response = await axios.post(withBaseURL(`${API_URL}/probe`), {}, authConfig(token));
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

/** Inicia la carga de comandas desde Arbiscan. */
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

/** Muestra las comandas notarizadas del contrato, ya decodificadas. */
export const getContractEvents = async (token: string, limit = 50): Promise<ContractEventsPage> => {
  const response = await axios.get(withBaseURL(`${API_URL}/contract/events`), {
    ...authConfig(token),
    params: { limit },
  });
  return response.data as ContractEventsPage;
};

/** Muestra las transacciones hechas al contrato. */
export const getContractTransactions = async (token: string, limit = 50): Promise<ContractTransactionPage> => {
  const response = await axios.get(withBaseURL(`${API_URL}/contract/transactions`), {
    ...authConfig(token),
    params: { limit },
  });
  return response.data as ContractTransactionPage;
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

// errMessage extrae un mensaje legible de un error de axios.
export const errMessage = (e: unknown, fallback: string): string => {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err.response?.data?.error || err.message || fallback;
};
