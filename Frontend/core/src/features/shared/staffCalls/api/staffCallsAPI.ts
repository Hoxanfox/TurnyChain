import axios from 'axios';

// Cliente de la API de llamados rápidos entre meseros y cajeros.
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const API_URL = '/api/calls';

const withBaseURL = (path: string) => (API_BASE_URL ? `${API_BASE_URL}${path}` : path);
const authConfig = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

/** Llamado rápido entre personal (mesero ↔ cajero). */
export interface StaffCall {
  id: string;
  from_user_id: string;
  from_name: string;
  from_role: string;
  to_user_id?: string;
  to_role?: string;
  kind: string;
  message: string;
  status: 'pending' | 'acked' | 'cancelled';
  created_at: string;
  acked_at?: string;
  acked_by?: string;
  acked_by_name?: string;
}

export interface CreateStaffCallRequest {
  /** Llamar a una persona concreta (opcional). */
  to_user_id?: string;
  /** Llamar a un rol: 'mesero' o 'cajero'. */
  to_role?: string;
  /** call | help | payment | custom */
  kind?: string;
  message: string;
}

export const createStaffCall = async (token: string, req: CreateStaffCallRequest): Promise<StaffCall> => {
  const response = await axios.post(withBaseURL(API_URL), req, authConfig(token));
  return response.data as StaffCall;
};

export const listMyStaffCalls = async (token: string): Promise<StaffCall[]> => {
  const response = await axios.get(withBaseURL(`${API_URL}/mine`), authConfig(token));
  return (response.data as StaffCall[]) ?? [];
};

export const acknowledgeStaffCall = async (token: string, id: string): Promise<StaffCall> => {
  const response = await axios.post(withBaseURL(`${API_URL}/${id}/ack`), {}, authConfig(token));
  return response.data as StaffCall;
};

export const cancelStaffCall = async (token: string, id: string): Promise<StaffCall> => {
  const response = await axios.post(withBaseURL(`${API_URL}/${id}/cancel`), {}, authConfig(token));
  return response.data as StaffCall;
};

export const errMessage = (e: unknown, fallback: string): string => {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err.response?.data?.error || err.message || fallback;
};
