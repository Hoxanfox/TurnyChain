import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  acknowledgeStaffCall,
  cancelStaffCall,
  createStaffCall,
  errMessage,
  listMyStaffCalls,
  type CreateStaffCallRequest,
  type StaffCall,
} from '../api/staffCallsAPI';
import { removeCall, setPendingCalls, upsertCall } from '../api/staffCallsSlice';
import { notifyCall, stopRingtone } from '../haptics';
import type { AppDispatch, RootState } from '../../../../app/store';

// Nombre del evento DOM que emite el hook de WebSocket del rol.
const WS_NEW = 'staff_call';
const WS_ACK = 'staff_call_ack';

// Evita que suene/vibre en todas las pestañas abiertas a la vez.
const TAB_LOCK_KEY = 'staff_call_tab_lock';
const TAB_LOCK_MS = 2500;

interface UseStaffCallResult {
  pending: StaffCall[];
  incoming: StaffCall | null;
  setIncoming: (call: StaffCall | null) => void;
  refresh: () => Promise<void>;
  send: (req: CreateStaffCallRequest) => Promise<StaffCall>;
  acknowledge: (id: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  error: string | null;
  setError: (msg: string | null) => void;
}

/**
 * useStaffCall gestiona los llamados rápidos entre personal:
 * escucha los eventos en tiempo real, vibra y suena, y expone acciones
 * (crear, confirmar recibido, descartar).
 */
export function useStaffCall(token: string | null): UseStaffCallResult {
  const dispatch = useDispatch<AppDispatch>();
  const pending = useSelector((state: RootState) => state.staffCalls.pending);

  const [incoming, setIncoming] = useState<StaffCall | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const channelRef = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async () => {
    const t = tokenRef.current;
    if (!t) return;
    try {
      const calls = await listMyStaffCalls(t);
      dispatch(setPendingCalls(calls));
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudieron cargar los llamados.'));
    }
  }, [dispatch]);

  const send = useCallback(async (req: CreateStaffCallRequest) => {
    const t = tokenRef.current;
    if (!t) throw new Error('Sin sesión activa.');
    setError(null);
    try {
      return await createStaffCall(t, req);
    } catch (e: unknown) {
      const msg = errMessage(e, 'No se pudo enviar el llamado.');
      setError(msg);
      throw e;
    }
  }, []);

  const acknowledge = useCallback(async (id: string) => {
    const t = tokenRef.current;
    if (!t) return;
    // Al contestar se corta la reproducción del ringtone en curso.
    stopRingtone();
    try {
      await acknowledgeStaffCall(t, id);
      dispatch(removeCall(id));
      setIncoming(null);
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo confirmar el llamado.'));
    }
  }, [dispatch]);

  const cancel = useCallback(async (id: string) => {
    const t = tokenRef.current;
    if (!t) return;
    // Al descartar también se corta el sonido.
    stopRingtone();
    try {
      await cancelStaffCall(t, id);
      dispatch(removeCall(id));
      setIncoming(null);
    } catch (e: unknown) {
      setError(errMessage(e, 'No se pudo descartar el llamado.'));
    }
  }, [dispatch]);

  // Carga perezosa: NO se consulta al montar el header (evita que un error de
  // red o un 401 puntual saque al usuario del dashboard). Los pendientes se
  // cargan al abrir el panel y después de cada acción.
  useEffect(() => {
    if (token) void refresh();
  }, [token, refresh]);

  // Canal para evitar duplicar sonido/vibración en varias pestañas.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('staff_calls');
    channelRef.current = channel;
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  const shouldNotify = useCallback((id: string): boolean => {
    try {
      const now = Date.now();
      const raw = localStorage.getItem(TAB_LOCK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { id?: string; at?: number };
        if (parsed.id === id && parsed.at && now - parsed.at < TAB_LOCK_MS) {
          return false;
        }
      }
      localStorage.setItem(TAB_LOCK_KEY, JSON.stringify({ id, at: now }));
      channelRef.current?.postMessage({ type: 'notified', id });
      return true;
    } catch {
      return true;
    }
  }, []);

  // Suscripción a eventos en tiempo real.
  useEffect(() => {
    const onNew = (event: Event) => {
      const call = (event as CustomEvent<StaffCall>).detail;
      if (!call || !call.id) return;

      dispatch(upsertCall(call));
      setIncoming(call);

      if (shouldNotify(call.id)) {
        notifyCall(call.kind);
      }
    };

    const onAck = (event: Event) => {
      const call = (event as CustomEvent<StaffCall>).detail;
      if (!call || !call.id) return;
      dispatch(removeCall(call.id));
    };

    window.addEventListener(WS_NEW, onNew as EventListener);
    window.addEventListener(WS_ACK, onAck as EventListener);
    return () => {
      window.removeEventListener(WS_NEW, onNew as EventListener);
      window.removeEventListener(WS_ACK, onAck as EventListener);
    };
  }, [dispatch, shouldNotify]);

  return {
    pending,
    incoming,
    setIncoming,
    refresh,
    send,
    acknowledge,
    cancel,
    error,
    setError,
  };
}
