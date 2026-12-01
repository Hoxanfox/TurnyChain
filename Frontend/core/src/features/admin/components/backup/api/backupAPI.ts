import axios from 'axios';

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const API_URL = '/api/backup';
const API_URL_FALLBACK = '/api/backups';

const withBaseURL = (path: string) => (API_BASE_URL ? `${API_BASE_URL}${path}` : path);

export interface CatalogRestoreResult {
  tables_imported: number;
  stations_imported: number;
  printers_imported: number;
  categories_imported: number;
  ingredients_imported: number;
  accompaniments_imported: number;
  menu_items_imported: number;
  menu_ingredient_links_imported: number;
  menu_accompaniment_links_imported: number;
  users_skipped: number;
  warning?: string;
}

export interface ImportCatalogResponse {
  message: string;
  result: CatalogRestoreResult;
}

const getAuthConfig = (token: string) => ({
  headers: { Authorization: `Bearer ${token}` },
});

export const exportCatalogBackup = async (token: string) => {
  const config = {
    ...getAuthConfig(token),
    responseType: 'blob' as const,
  };

  try {
    return await axios.get(withBaseURL(`${API_URL}/catalog`), config);
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } };
    if (err.response?.status === 404) {
      return axios.get(withBaseURL(`${API_URL_FALLBACK}/catalog`), config);
    }
    throw error;
  }
};

export const importCatalogBackup = async (token: string, file: File): Promise<ImportCatalogResponse> => {
  const formData = new FormData();
  formData.append('file', file);

  const config = {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'multipart/form-data',
    },
  };

  let response;
  try {
    response = await axios.post(withBaseURL(`${API_URL}/catalog/import`), formData, config);
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } };
    if (err.response?.status === 404) {
      response = await axios.post(withBaseURL(`${API_URL_FALLBACK}/catalog/import`), formData, config);
    } else {
      throw error;
    }
  }

  return response.data as ImportCatalogResponse;
};

// ============================================================
// Respaldo y recuperación de comandas desde Blockchain
// ============================================================

export interface BlockchainInvoiceItem {
  menu_item_id: string;
  menu_item_name: string;
  quantity: number;
  price_at_order: number;
  active_ingredients_ids?: string[];
  selected_accompaniments_ids?: string[];
  notes?: string;
}

export interface BlockchainInvoice {
  order_id: string;
  waiter_id: string;
  waiter_name: string;
  cashier_id?: string;
  table_number: number;
  total: number;
  items: BlockchainInvoiceItem[];
  timestamp: string;
  hash: string;
}

export interface NotarizedBlockchainLog {
  tx_hash: string;
  block_number: number;
  block_time_unix: number;
  invoice?: BlockchainInvoice;
  hash_verified: boolean;
  exists_in_db: boolean;
  decrypt_error?: string;
}

export interface BlockchainOrdersBackup {
  version: string;
  generated_at: string;
  contract_address: string;
  chain_id: number;
  total_on_chain: number;
  existing_in_db: number;
  missing_in_db: number;
  decrypt_errors: number;
  /** Comandas notarizadas omitidas por el tope de lectura por transacción (se muestran las más recientes). */
  known_orders_skipped?: number;
  invoices: NotarizedBlockchainLog[];
}

export interface BlockchainOrdersRestoreResult {
  total_processed: number;
  orders_restored: number;
  items_restored: number;
  orders_skipped: number;
  decrypt_failed: number;
  warnings?: string[];
}

export interface BlockchainRestoreResponse {
  message: string;
  result: BlockchainOrdersRestoreResult;
}

const BLOCKCHAIN_BACKUP_URL = '/api/backups/blockchain';
const BLOCKCHAIN_BACKUP_URL_FALLBACK = '/api/backup/blockchain';

const blockchainBackupConfig = (token: string, params?: Record<string, string | number>) => ({
  headers: { Authorization: `Bearer ${token}` },
  ...(params ? { params } : {}),
});

export const previewBlockchainBackup = async (
  token: string,
  fromBlock?: number,
  toBlock?: number,
): Promise<BlockchainOrdersBackup> => {
  const params: Record<string, string | number> = {};
  if (fromBlock !== undefined) params.from_block = fromBlock;
  if (toBlock !== undefined) params.to_block = toBlock;

  try {
    const response = await axios.get(withBaseURL(`${BLOCKCHAIN_BACKUP_URL}/preview`), blockchainBackupConfig(token, params));
    return response.data as BlockchainOrdersBackup;
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } };
    if (err.response?.status === 404) {
      const response = await axios.get(withBaseURL(`${BLOCKCHAIN_BACKUP_URL_FALLBACK}/preview`), blockchainBackupConfig(token, params));
      return response.data as BlockchainOrdersBackup;
    }
    throw error;
  }
};

export const exportBlockchainBackup = async (token: string, fromBlock?: number, toBlock?: number) => {
  const params: Record<string, string | number> = {};
  if (fromBlock !== undefined) params.from_block = fromBlock;
  if (toBlock !== undefined) params.to_block = toBlock;

  try {
    return await axios.get(withBaseURL(`${BLOCKCHAIN_BACKUP_URL}/export`), {
      ...blockchainBackupConfig(token, params),
      responseType: 'blob' as const,
    });
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } };
    if (err.response?.status === 404) {
      return axios.get(withBaseURL(`${BLOCKCHAIN_BACKUP_URL_FALLBACK}/export`), {
        ...blockchainBackupConfig(token, params),
        responseType: 'blob' as const,
      });
    }
    throw error;
  }
};

// Restaura desde el preview ya obtenido (evita re-escanear la cadena).
export const restoreBlockchainBackup = async (
  token: string,
  backup: BlockchainOrdersBackup,
): Promise<BlockchainRestoreResponse> => {
  const config = {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  };

  try {
    const response = await axios.post(withBaseURL(`${BLOCKCHAIN_BACKUP_URL}/restore`), backup, config);
    return response.data as BlockchainRestoreResponse;
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } };
    if (err.response?.status === 404) {
      const response = await axios.post(withBaseURL(`${BLOCKCHAIN_BACKUP_URL_FALLBACK}/restore`), backup, config);
      return response.data as BlockchainRestoreResponse;
    }
    throw error;
  }
};

// Restaura subiendo un archivo .json descargado previamente.
export const restoreBlockchainBackupFromFile = async (token: string, file: File): Promise<BlockchainRestoreResponse> => {
  const formData = new FormData();
  formData.append('file', file);

  const config = {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' },
  };

  try {
    const response = await axios.post(withBaseURL(`${BLOCKCHAIN_BACKUP_URL}/restore`), formData, config);
    return response.data as BlockchainRestoreResponse;
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } };
    if (err.response?.status === 404) {
      const response = await axios.post(withBaseURL(`${BLOCKCHAIN_BACKUP_URL_FALLBACK}/restore`), formData, config);
      return response.data as BlockchainRestoreResponse;
    }
    throw error;
  }
};
