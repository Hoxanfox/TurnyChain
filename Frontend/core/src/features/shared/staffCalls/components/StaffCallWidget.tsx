import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import axios from 'axios';
import {
  FaBell,
  FaCheck,
  FaPaperPlane,
  FaTimes,
} from 'react-icons/fa';
import { MdCampaign } from 'react-icons/md';
import type { RootState } from '../../../../../app/store';
import {
  errMessage,
  type CreateStaffCallRequest,
  type StaffCall,
} from '../api/staffCallsAPI';
import { useStaffCall } from '../hooks/useStaffCall';

interface StaffCallWidgetProps {
  /** Rol del usuario que ve el widget. */
  role: 'mesero' | 'cajero';
}

interface UserOption {
  id: string;
  username: string;
  role: string;
}

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

const QUICK_MESSAGES = [
  'Por favor ven a caja',
  'Necesito una mano en mesa',
  'Trae cambio, por favor',
  'Revisa una cuenta conmigo',
];

/**
 * StaffCallWidget es el botón de "llamar" entre personal: abre un panel para
 * enviar un llamado rápido y ver los pendientes, y muestra una alerta con
 * vibración y sonido cuando llega uno nuevo.
 */
const StaffCallWidget: React.FC<StaffCallWidgetProps> = ({ role }) => {
  const token = useSelector((state: RootState) => state.auth.token);
  const {
    pending,
    incoming,
    setIncoming,
    send,
    acknowledge,
    cancel,
    error,
    setError,
  } = useStaffCall(token);

  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [targetRole, setTargetRole] = useState<'mesero' | 'cajero'>(
    role === 'mesero' ? 'cajero' : 'mesero',
  );
  const [targetUser, setTargetUser] = useState('');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [sending, setSending] = useState(false);
  const [sentOk, setSentOk] = useState<string | null>(null);

  // Carga la lista de usuarios para poder llamar a una persona concreta.
  useEffect(() => {
    if (!open || !token) return;
    const load = async () => {
      try {
        const response = await axios.get(`${API_BASE_URL}/api/users`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const list = (response.data as { id: string; username: string; role: string }[]).map((u) => ({
          id: u.id,
          username: u.username,
          role: u.role,
        }));
        setUsers(list);
      } catch {
        // Si no hay permiso para listar usuarios, solo se usa el rol destino.
      }
    };
    void load();
  }, [open, token]);

  const handleSend = async () => {
    setSending(true);
    setError(null);
    setSentOk(null);
    try {
      const req: CreateStaffCallRequest = {
        message: message.trim() || 'Por favor ven un momento',
        kind: 'call',
      };
      if (targetUser) {
        req.to_user_id = targetUser;
      } else {
        req.to_role = targetRole;
      }
      await send(req);
      setSentOk('Llamado enviado.');
      setMessage('');
      setTargetUser('');
    } catch {
      // El error ya queda en el estado del hook.
    } finally {
      setSending(false);
    }
  };

  // Cualquier usuario puede ser destinatario (el cajero también puede llamar a
  // cualquier mesero). Se excluye al propio usuario para no auto-llamarse.
  const currentUserId = typeof window !== 'undefined' ? localStorage.getItem('user_id') : null;
  const counterpartOptions = users.filter((u) => u.id !== currentUserId);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Llamar al personal"
        title="Llamar al personal"
        className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/30 bg-white/15 text-white shadow-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <MdCampaign aria-hidden="true" focusable="false" className="text-xl" />
        {pending.length > 0 && (
          <span className="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white">
            {pending.length > 9 ? '9+' : pending.length}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Llamados del personal"
        >
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-teal-600 to-indigo-700 px-4 py-3 text-white">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <FaBell /> Llamados del personal
              </h2>
              <button
                onClick={() => setOpen(false)}
                aria-label="Cerrar"
                className="rounded-full p-2 hover:bg-white/20"
              >
                <FaTimes />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}
              {sentOk && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  {sentOk}
                </div>
              )}

              {/* Enviar llamado */}
              <section className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <h3 className="mb-2 text-sm font-semibold text-slate-800">Enviar llamado</h3>

                <div className="mb-2 flex flex-wrap gap-2">
                  {QUICK_MESSAGES.map((m) => (
                    <button
                      key={m}
                      onClick={() => setMessage(m)}
                      className={`rounded-full border px-3 py-1 text-xs transition ${
                        message === m
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Escribe un mensaje corto (opcional)"
                  rows={2}
                  maxLength={255}
                  className="mb-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none"
                />

                <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-600">
                    Destino (rol)
                    <select
                      value={targetRole}
                      onChange={(e) => {
                        setTargetRole(e.target.value as 'mesero' | 'cajero');
                        setTargetUser('');
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
                    >
                      <option value={role === 'mesero' ? 'cajero' : 'mesero'}>
                        {role === 'mesero' ? 'A caja' : 'A meseros'}
                      </option>
                      <option value={role === 'mesero' ? 'mesero' : 'cajero'}>
                        {role === 'mesero' ? 'A otro mesero' : 'A otro cajero'}
                      </option>
                    </select>
                  </label>

                  <label className="text-xs font-medium text-slate-600">
                    Persona (cualquier mesero o cajero)
                    <select
                      value={targetUser}
                      onChange={(e) => setTargetUser(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
                    >
                      <option value="">Solo por rol</option>
                      {counterpartOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.username} ({u.role})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <button
                  onClick={handleSend}
                  disabled={sending}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 font-semibold text-white transition hover:bg-teal-700 disabled:opacity-60"
                >
                  <FaPaperPlane /> {sending ? 'Enviando…' : 'Enviar llamado'}
                </button>
              </section>

              {/* Pendientes */}
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-800">
                  Pendientes ({pending.length})
                </h3>
                {pending.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
                    No tienes llamados pendientes.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {pending.map((call) => (
                      <li
                        key={call.id}
                        className="rounded-xl border border-amber-200 bg-amber-50 p-3"
                      >
                        <p className="text-sm font-medium text-slate-800">{call.message}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          De <strong>{call.from_name || call.from_role}</strong> ·{' '}
                          {new Date(call.created_at).toLocaleString('es-CO')}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <button
                            onClick={() => void acknowledge(call.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <FaCheck /> Voy
                          </button>
                          <button
                            onClick={() => void cancel(call.id)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                          >
                            Descartar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* Alerta de llamado entrante con vibración y sonido */}
      {incoming && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="Nuevo llamado"
        >
          <div className="w-full max-w-sm rounded-2xl border-2 border-amber-400 bg-white p-5 shadow-2xl">
            <div className="mb-2 flex items-center gap-2 text-amber-600">
              <FaBell className="animate-bounce text-2xl" />
              <h3 className="text-lg font-bold text-slate-900">¡Te llaman!</h3>
            </div>
            <p className="text-slate-800">{incoming.message}</p>
            <p className="mt-1 text-xs text-slate-500">
              De <strong>{incoming.from_name || incoming.from_role}</strong> ·{' '}
              {new Date(incoming.created_at).toLocaleTimeString('es-CO')}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setIncoming(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-600 hover:bg-slate-100"
              >
                Cerrar
              </button>
              <button
                onClick={() => void acknowledge(incoming.id)}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <FaCheck /> Voy
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default StaffCallWidget;
