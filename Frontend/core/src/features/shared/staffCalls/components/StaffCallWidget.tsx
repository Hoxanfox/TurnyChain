import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import axios from 'axios';
import {
  FaBullhorn,
  FaCheck,
  FaPaperPlane,
  FaTimes,
} from 'react-icons/fa';
import { MdCampaign } from 'react-icons/md';
import type { RootState } from '../../../../app/store';
import {
  type CreateStaffCallRequest,
} from '../api/staffCallsAPI';
import { useStaffCall } from '../hooks/useStaffCall';

interface StaffCallWidgetProps {
  /** Rol del usuario que ve el widget. */
  role: 'mesero' | 'cajero';
  /**
   * 'button' (botón del header), 'menu' (ítem dentro de un menú) o
   * 'sidebar' (ítem del panel Herramientas del cajero móvil).
   */
  variant?: 'button' | 'menu' | 'sidebar';
  /** Se ejecuta cuando se abre el modal (útil para cerrar menú o sidebar). */
  onOpen?: () => void;
}

interface UserOption {
  id: string;
  username: string;
  role: string;
}

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

/**
 * StaffCallWidget es el botón de "llamar" entre personal: abre un panel para
 * enviar un llamado rápido y ver los pendientes, y muestra una alerta con
 * vibración y sonido cuando llega uno nuevo.
 */
const StaffCallWidget: React.FC<StaffCallWidgetProps> = ({ role, variant = 'button', onOpen }) => {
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
        // Sin mensaje predeterminado: se envía tal cual (si queda vacío, el
        // backend usa su texto por defecto según el tipo de llamado).
        message: message.trim(),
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
        onClick={() => {
          setOpen(true);
          onOpen?.();
        }}
        aria-label="Llamar al personal"
        title="Llamar al personal"
        className={
          variant === 'sidebar'
            ? 'w-full flex items-center justify-between px-3 py-3 rounded-xl transition-all duration-200 font-semibold text-teal-700 hover:bg-teal-50'
            : variant === 'menu'
              ? 'w-full text-left px-4 py-3 hover:bg-teal-50 text-gray-700 font-medium flex items-center gap-3 transition-colors border-t border-gray-50'
              : 'relative inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/30 bg-white/15 px-3 font-semibold text-white shadow-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'
        }
      >
        {variant === 'sidebar' ? (
          <>
            <span className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/5 bg-teal-100 shadow-sm">
                <MdCampaign aria-hidden="true" focusable="false" className="text-lg text-teal-700" />
              </span>
              <span className="text-[15px]">Llamar al personal</span>
            </span>
            {pending.length > 0 && (
              <span className="rounded-full bg-blue-600 px-2.5 py-1 text-xs font-black text-white shadow-sm">
                {pending.length > 9 ? '9+' : pending.length}
              </span>
            )}
          </>
        ) : (
          <>
            <MdCampaign aria-hidden="true" focusable="false" className="text-xl text-teal-600" />
            <span>Llamar</span>
            {pending.length > 0 && (
              <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white">
                {pending.length > 9 ? '9+' : pending.length}
              </span>
            )}
          </>
        )}
      </button>

      {/* Los modales se renderizan en un portal del body para que queden
          siempre centrados sobre toda la interfaz, sin importar si el botón
          vive dentro de un menú, un sidebar con transform o cualquier contenedor. */}
      {open && createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Llamados del personal"
        >
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            {/* Header con color de la app */}
            <div className="flex items-center justify-between bg-gradient-to-r from-teal-600 to-emerald-600 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20">
                  <FaBullhorn className="text-white" />
                </div>
                <div>
                  <h2 className="text-lg font-bold leading-tight text-white">Llamados del personal</h2>
                  <p className="text-xs text-teal-50">Envía un llamado y revisa quién te busca</p>
                </div>
              </div>
              <button
                onClick={() => setOpen(false)}
                aria-label="Cerrar"
                className="rounded-full p-2 text-white/80 transition hover:bg-white/20 hover:text-white"
              >
                <FaTimes />
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto p-5">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {error}
                </div>
              )}
              {sentOk && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
                  {sentOk}
                </div>
              )}

              {/* Enviar llamado */}
              <section>
                <label
                  htmlFor="staff-call-message"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500"
                >
                  Mensaje (opcional)
                </label>
                <textarea
                  id="staff-call-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Escribe un mensaje corto"
                  rows={2}
                  maxLength={255}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800 placeholder-slate-400 transition focus:border-teal-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-slate-600">
                    Destino (rol)
                    <select
                      value={targetRole}
                      onChange={(e) => {
                        setTargetRole(e.target.value as 'mesero' | 'cajero');
                        setTargetUser('');
                      }}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal text-slate-800 transition focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                    >
                      <option value={role === 'mesero' ? 'cajero' : 'mesero'}>
                        {role === 'mesero' ? 'A caja' : 'A meseros'}
                      </option>
                      <option value={role === 'mesero' ? 'mesero' : 'cajero'}>
                        {role === 'mesero' ? 'A otro mesero' : 'A otro cajero'}
                      </option>
                    </select>
                  </label>

                  <label className="text-xs font-semibold text-slate-600">
                    Persona concreta
                    <select
                      value={targetUser}
                      onChange={(e) => setTargetUser(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal text-slate-800 transition focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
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
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-3 font-semibold text-white shadow-md shadow-teal-600/20 transition hover:from-teal-700 hover:to-emerald-700 active:scale-[0.99] disabled:opacity-60"
                >
                  <FaPaperPlane /> {sending ? 'Enviando…' : 'Enviar llamado'}
                </button>
              </section>

              {/* Pendientes */}
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Llamados pendientes ({pending.length})
                </h3>
                {pending.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-500">
                    Nadie te ha llamado todavía.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {pending.map((call) => (
                      <li
                        key={call.id}
                        className="rounded-xl border border-amber-200 bg-gradient-to-b from-amber-50 to-white p-3.5 shadow-sm"
                      >
                        <p className="text-sm font-medium text-slate-800">{call.message}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          De <strong>{call.from_name || call.from_role}</strong> ·{' '}
                          {new Date(call.created_at).toLocaleString('es-CO')}
                        </p>
                        <div className="mt-3 flex gap-2">
                          <button
                            onClick={() => void acknowledge(call.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98]"
                          >
                            <FaCheck /> Voy
                          </button>
                          <button
                            onClick={() => void cancel(call.id)}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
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
        , document.body,
      )}

      {/* Alerta de llamado entrante con vibración y trompeta */}
      {incoming && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[2px]"
          role="alertdialog"
          aria-modal="true"
          aria-label="Nuevo llamado"
        >
          <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center gap-3 bg-gradient-to-r from-amber-400 to-orange-500 px-5 py-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/25">
                <FaBullhorn className="animate-bounce text-lg text-white" />
              </div>
              <div>
                <h3 className="text-lg font-bold leading-tight text-white">¡Te llaman!</h3>
                <p className="text-xs text-amber-50">Alguien del personal te está buscando</p>
              </div>
            </div>
            <div className="p-5">
              <p className="text-slate-800">{incoming.message}</p>
              <p className="mt-1.5 text-xs text-slate-500">
                De <strong>{incoming.from_name || incoming.from_role}</strong> ·{' '}
                {new Date(incoming.created_at).toLocaleTimeString('es-CO')}
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  onClick={() => setIncoming(null)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
                >
                  Cerrar
                </button>
                <button
                  onClick={() => void acknowledge(incoming.id)}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98]"
                >
                  <FaCheck /> Voy
                </button>
              </div>
            </div>
          </div>
        </div>
        , document.body,
      )}
    </>
  );
};

export default StaffCallWidget;
