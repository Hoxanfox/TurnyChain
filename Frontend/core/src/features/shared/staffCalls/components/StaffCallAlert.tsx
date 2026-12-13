import React, { useEffect } from 'react';
import { useSelector } from 'react-redux';
import { FaBullhorn, FaCheck, FaTimes } from 'react-icons/fa';
import type { RootState } from '../../../../app/store';
import { useStaffCall } from '../hooks/useStaffCall';
import { primeAudioOnFirstGesture, setRingtone, setCustomRingtoneUrl, stopRingtone } from '../haptics';
import { settingsAPI } from '../../../settings/api/settingsAPI';

/**
 * StaffCallAlert escucha los llamados del personal SIEMPRE (aunque ningún
 * menú ni panel esté abierto): muestra la alerta "¡Te llaman!" y dispara
 * vibración + trompeta. Se monta una sola vez en App junto al WebSocketManager.
 *
 * (Antes la alerta vivía dentro del widget de los menús, que solo existe
 * cuando el menú está abierto: por eso no sonaba nada.)
 */
const StaffCallAlert: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const { incoming, setIncoming, acknowledge } = useStaffCall(token);

  // Desbloquea el audio en el primer gesto del usuario (política de autoplay)
  // y aplica el ringtone configurado desde el admin.
  useEffect(() => {
    primeAudioOnFirstGesture();

    const loadRingtone = async () => {
      try {
        const settings = await settingsAPI.getSettings();
        const ring = settings.find((s) => s.key === 'staff_call_ringtone');
        if (ring?.value) setRingtone(ring.value);
        const audio = settings.find((s) => s.key === 'staff_call_ringtone_audio');
        if (audio?.value) setCustomRingtoneUrl(audio.value);
      } catch {
        // Sin configuración se mantiene el tono por defecto.
      }
    };
    void loadRingtone();

    // Si el admin cambia el tono (o el audio personalizado), se aplica sin recargar.
    const onSetting = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: string }>).detail;
      if (detail?.key === 'staff_call_ringtone' && detail?.value) {
        setRingtone(detail.value);
      }
      if (detail?.key === 'staff_call_ringtone_audio' && detail?.value) {
        setCustomRingtoneUrl(detail.value);
      }
    };
    window.addEventListener('ws_setting_updated', onSetting as EventListener);
    return () => window.removeEventListener('ws_setting_updated', onSetting as EventListener);
  }, []);

  if (!incoming) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      role="alertdialog"
      aria-modal="true"
      aria-label="Nuevo llamado"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50">
            <FaBullhorn className="animate-bounce text-indigo-600" />
          </div>
          <div>
            <h3 className="text-lg font-semibold leading-tight text-slate-900">¡Te llaman!</h3>
            <p className="text-xs text-slate-500">Alguien del personal te está buscando</p>
          </div>
        </div>
        <div className="p-5">
          <p className="text-sm text-slate-800">{incoming.message}</p>
          <p className="mt-1.5 text-xs text-slate-500">
            De <strong className="font-semibold text-slate-600">{incoming.from_name || incoming.from_role}</strong>{' '}
            · {new Date(incoming.created_at).toLocaleTimeString('es-CO')}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button
              onClick={() => {
                stopRingtone();
                setIncoming(null);
              }}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            >
              <FaTimes className="mr-1 inline" /> Cerrar
            </button>
            <button
              onClick={() => void acknowledge(incoming.id)}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[0.98]"
            >
              <FaCheck /> Voy
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default StaffCallAlert;
