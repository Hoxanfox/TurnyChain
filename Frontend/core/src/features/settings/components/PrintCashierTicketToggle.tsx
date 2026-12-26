// =================================================================
// ARCHIVO: /src/features/settings/components/PrintCashierTicketToggle.tsx
// Interruptor global (guardado en el servidor) que controla si la
// COMANDA DE CAJA se imprime automáticamente al crear órdenes.
// La impresión manual (botón Comanda Completa / modal de reintento)
// siempre está disponible, este switch solo afecta la automática.
// Se usa desde Admin (SettingsManagement) y Cajero (PrintSettingsModal).
// =================================================================
import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { settingsAPI } from '../api/settingsAPI';
import type { RootState } from '../../../app/store';

export const PrintCashierTicketToggle: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const setting = await settingsAPI.getSetting('print_cashier_ticket');
        if (!cancelled && setting) {
          setEnabled(setting.value !== 'false');
        }
      } catch {
        // Si falla la carga, se mantiene el valor por defecto (habilitado)
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggle = async () => {
    if (!token || saving) return;
    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    setError(null);
    try {
      await settingsAPI.updateSetting('print_cashier_ticket', String(next), token);
    } catch (err: any) {
      setEnabled(!next); // revertir en fallo
      setError(err?.response?.data?.error || 'No se pudo guardar la opción.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center text-xl shrink-0">
          🧾
        </div>
        <div className="min-w-0">
          <p className="font-bold text-slate-800 text-sm leading-tight">Comanda de caja automática</p>
          <p className="text-xs text-slate-500 mt-0.5">
            Imprime la comanda de caja automáticamente al crear una orden.
            La impresión manual siempre está disponible desde las herramientas del cajero.
          </p>
          {error && <p className="text-xs text-red-600 font-semibold mt-1">{error}</p>}
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Comanda de caja automática"
        disabled={loading || saving}
        onClick={handleToggle}
        className={`relative w-[52px] h-[30px] rounded-full transition-colors shrink-0 disabled:opacity-60 ${
          enabled ? 'bg-indigo-600' : 'bg-slate-300'
        }`}
      >
        <span
          className={`absolute top-[3px] w-6 h-6 rounded-full bg-white shadow transition-all ${
            enabled ? 'left-[25px]' : 'left-[3px]'
          }`}
        />
      </button>
    </div>
  );
};

export default PrintCashierTicketToggle;
