import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { getScanProgress, type ScanProgress } from '../api/blockchainRecoveryAPI';

// El backend emite el progreso por WebSocket con este nombre de evento DOM
// (ver useWebSockets.ts). Como respaldo se sondea el endpoint periódicamente,
// así el panel sigue vivo aunque se pierda la conexión o se recargue la página.
const WS_EVENT_NAME = 'blockchain_scan_progress';
const POLL_INTERVAL_MS = 3000;

interface UseBlockchainScanProgressOptions {
  token: string | null;
  /** Activa el sondeo de respaldo (p. ej. mientras el paso de escaneo está visible). */
  enabled: boolean;
}

interface UseBlockchainScanProgressResult {
  progress: ScanProgress | null;
  refresh: () => Promise<void>;
  setProgress: Dispatch<SetStateAction<ScanProgress | null>>;
}

export const useBlockchainScanProgress = ({
  token,
  enabled,
}: UseBlockchainScanProgressOptions): UseBlockchainScanProgressResult => {
  const [progress, setProgress] = useState<ScanProgress | null>(null);

  // Ref para leer el token más reciente dentro de callbacks sin re-crearlos.
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const refresh = useCallback(async () => {
    const currentToken = tokenRef.current;
    if (!currentToken) return;
    try {
      const data = await getScanProgress(currentToken);
      setProgress(data);
    } catch {
      // El progreso es informativo: un fallo transitorio no debe romper la UI.
    }
  }, []);

  // 1) Actualización instantánea vía WebSocket.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ScanProgress>).detail;
      if (detail && typeof detail.percent === 'number') {
        setProgress(detail);
      }
    };
    window.addEventListener(WS_EVENT_NAME, handler);
    return () => window.removeEventListener(WS_EVENT_NAME, handler);
  }, []);

  // 2) Respaldo: sondeo acotado mientras el panel está en uso.
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const id = setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [enabled, refresh]);

  return { progress, refresh, setProgress };
};
