import axios from 'axios';
import { compressImage } from '../../../utils/imageUtils';
import { settingsAPI } from '../../settings/api/settingsAPI';

const API_URL = '/api';

export interface ReceptionWeighing {
  id?: string;
  seq?: number;
  weight_kg: number;
  label?: string;
}

export interface ReceptionItem {
  id?: string;
  item_name: string;
  item_type: string;
  bag_count: number;
  total_weight_kg: number;
  notes?: string;
  weighings: ReceptionWeighing[];
}

export interface Reception {
  id: string;
  folio: string;
  status: 'draft' | 'confirmed' | 'cancelled';
  received_by: string;
  received_by_name?: string;
  supplier_name: string;
  temperature_c?: number | null;
  photo_url?: string;
  notes?: string;
  created_at: string;
  confirmed_at?: string | null;
  items: ReceptionItem[];
}

export interface PhotoAnalysis {
  raw_text: string;
  reception_id?: string;
  reception_folio?: string;
  weighings: { weight_kg: number; label?: string; item_name?: string; confidence?: number }[];
  total_kg: number;
  /** Motor que leyó la foto: modelo de la API ("gemini-2.5-flash-lite"...) o "ocr-local". */
  engine?: string;
  /** true si se usó el respaldo local porque la API de visión falló (modo auto). */
  fallback?: boolean;
  /** Motivo del respaldo (error de la API), para avisar al usuario. */
  fallback_reason?: string;
  /** true si la lectura salió del caché (la misma foto no se paga dos veces). */
  cached?: boolean;
  /** Proveedor leído del formato ("Proveedor:"). */
  supplier_name?: string;
  /** Temperatura en °C leída del formato ("Temp.:"). */
  temperature_c?: number | null;
  /** Nombre de quien firma/recibe ("Firma quien recibe:"), aunque esté a mano. */
  received_by_name?: string;
}

/** Resultado de un motor en la comparación de la Fase 2 (Admin). */
export interface VisionEngineResult {
  engine: string;
  latency_ms: number;
  analysis?: PhotoAnalysis;
  error?: string;
}

/** Misma foto leída por la API de visión y por el OCR local. */
export interface VisionComparison {
  cloud: VisionEngineResult;
  local: VisionEngineResult;
}

export interface StockBag {
  id: string;
  reception_id?: string;
  folio?: string;
  item_name: string;
  item_type: string;
  weight_kg: number;
  lot?: string;
  status: 'available' | 'reserved' | 'used' | 'waste';
  created_at: string;
}

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

// Lado máximo (px) de la foto que sube a la lectura de fotos (setting
// vision_max_side_px). Menos píxeles = menos tokens y latencia; se cachea
// unos minutos para no consultar settings en cada lectura.
const DEFAULT_VISION_MAX_SIDE = 1600;
let visionMaxSideCache: { value: number; fetchedAt: number } | null = null;

const resolveVisionMaxSide = async (): Promise<number> => {
  if (visionMaxSideCache && Date.now() - visionMaxSideCache.fetchedAt < 5 * 60 * 1000) {
    return visionMaxSideCache.value;
  }
  try {
    const setting = await settingsAPI.getSetting('vision_max_side_px');
    const parsed = Number(setting?.value);
    const value = Number.isFinite(parsed) && parsed >= 320 && parsed <= 4096 ? parsed : DEFAULT_VISION_MAX_SIDE;
    visionMaxSideCache = { value, fetchedAt: Date.now() };
    return value;
  } catch {
    return visionMaxSideCache?.value ?? DEFAULT_VISION_MAX_SIDE;
  }
};

export const receptionsAPI = {
  create: async (data: Partial<Reception>, token: string): Promise<Reception> => {
    const response = await axios.post<Reception>(`${API_URL}/receptions`, data, auth(token));
    return response.data;
  },
  update: async (id: string, data: Partial<Reception>, token: string): Promise<Reception> => {
    const response = await axios.put<Reception>(`${API_URL}/receptions/${id}`, data, auth(token));
    return response.data;
  },
  get: async (id: string, token: string): Promise<Reception> => {
    const response = await axios.get<Reception>(`${API_URL}/receptions/${id}`, auth(token));
    return response.data;
  },
  getByFolio: async (folio: string, token: string): Promise<Reception | null> => {
    try {
      const response = await axios.get<Reception>(
        `${API_URL}/receptions/folio/${encodeURIComponent(folio)}`,
        auth(token),
      );
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null;
      throw error;
    }
  },
  getByIdOrNull: async (id: string, token: string): Promise<Reception | null> => {
    try {
      const response = await axios.get<Reception>(`${API_URL}/receptions/${id}`, auth(token));
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null;
      throw error;
    }
  },
  list: async (token: string, page = 1, limit = 20): Promise<{ data: Reception[]; total: number }> => {
    const response = await axios.get(`${API_URL}/receptions`, { params: { page, limit }, ...auth(token) });
    return response.data as { data: Reception[]; total: number };
  },
  confirm: async (id: string, token: string): Promise<Reception> => {
    const response = await axios.post<Reception>(`${API_URL}/receptions/${id}/confirm`, {}, auth(token));
    return response.data;
  },
  cancel: async (id: string, token: string): Promise<void> => {
    await axios.post(`${API_URL}/receptions/${id}/cancel`, {}, auth(token));
  },
  listBags: async (token: string, params: { status?: string; item_type?: string; item_name?: string; page?: number; limit?: number } = {}): Promise<{ data: StockBag[]; total: number }> => {
    const response = await axios.get(`${API_URL}/inventory/bags`, { params, ...auth(token) });
    return response.data as { data: StockBag[]; total: number };
  },
  listBagNames: async (token: string): Promise<string[]> => {
    const response = await axios.get(`${API_URL}/inventory/bags/names`, auth(token));
    return (response.data as { data: string[] }).data ?? [];
  },
  bagMovement: async (id: string, action: 'reservar' | 'usar' | 'merma' | 'devolver', reason: string, token: string): Promise<void> => {
    await axios.post(`${API_URL}/inventory/bags/${id}/movement`, { action, reason }, auth(token));
  },
  analyzePhoto: async (file: File, token: string): Promise<PhotoAnalysis> => {
    // Comprime antes de subir: menos tokens en la API de visión y menos latencia.
    const compressed = await compressImage(file, await resolveVisionMaxSide(), 0.85);
    const formData = new FormData();
    formData.append('photo', compressed);
    const response = await axios.post<PhotoAnalysis>(`${API_URL}/receptions/analyze-photo`, formData, {
      headers: { ...auth(token).headers, 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },
  comparePhoto: async (file: File, token: string): Promise<VisionComparison> => {
    const compressed = await compressImage(file, await resolveVisionMaxSide(), 0.85);
    const formData = new FormData();
    formData.append('photo', compressed);
    const response = await axios.post<VisionComparison>(`${API_URL}/receptions/analyze-photo/compare`, formData, {
      headers: { ...auth(token).headers, 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },
};

export const RECEPTION_ITEM_TYPES: { value: string; label: string }[] = [
  { value: 'carne_cruda', label: 'Carne cruda' },
  { value: 'carne_adobada', label: 'Carne adobada (bolsas)' },
  { value: 'bolsa_otro', label: 'Otro producto en bolsa' },
  { value: 'semicocido', label: 'Producto con cocción parcial' },
  { value: 'otro', label: 'Otro' },
];
