import React, { useCallback, useEffect, useState } from 'react';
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
import { notifyCall } from '../haptics';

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
  /** Todos los roles del usuario (el campo role puede ser "admin,cajero"). */
  roles: string[];
  /** Usuario placeholder creado por la restauración blockchain (sin login). */
  isPlaceholder: boolean;
  /** Tiene una sesión abierta ahora mismo (está conectado). */
  hasActiveSession: boolean;
}

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

/*
 * Lenguaje visual "neutro minimalista": superficies blancas, bordes y textos
 * en grises suaves (slate) y UN solo acento de color (índigo-600) en íconos,
 * foco y acciones principales. Sin degradados.
 */

// Clases de los disparadores (estáticas para no reasignarlas en cada render).
const TRIGGER_CLASSES: Record<NonNullable<StaffCallWidgetProps['variant']>, string> = {
  button:
    'relative inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/30 bg-white/15 px-3 font-semibold text-white shadow-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
  menu:
    'w-full text-left px-4 py-3 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-3 transition-colors border-t border-slate-100',
  sidebar:
    'w-full flex items-center justify-between px-3 py-3 rounded-xl transition-all duration-200 font-semibold text-slate-700 hover:bg-slate-100',
};

const INPUT_CLASSES =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20';

const SECONDARY_BUTTON_CLASSES =
  'rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50';

const PRIMARY_BUTTON_CLASSES =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[0.98] disabled:opacity-60';

/**
 * StaffCallWidget es el botón de "llamar" entre personal: abre un panel para
 * enviar un llamado rápido y ver los pendientes, y muestra una alerta con
 * vibración y trompeta cuando llega uno nuevo.
 */
const StaffCallWidget: React.FC<StaffCallWidgetProps> = ({ role, variant = 'button', onOpen }) => {
  const token = useSelector((state: RootState) => state.auth.token);
  const {
    pending,
    send,
    acknowledge,
    cancel,
    error,
    setError,
  } = useStaffCall(token);

  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [targetRole, setTargetRole] = useState<string>(
    role === 'mesero' ? 'cajero' : 'mesero',
  );
  const [targetUser, setTargetUser] = useState('');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [sending, setSending] = useState(false);
  const [sentOk, setSentOk] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  // Se lee una sola vez al montar (no en cada render).
  const [currentUserId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('user_id') : null,
  );

  // Carga la lista de usuarios para poder llamar a una persona concreta.
  useEffect(() => {
    if (!open || !token) return;
    const load = async () => {
      try {
        const response = await axios.get(`${API_BASE_URL}/api/users`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const list = (response.data as {
          id: string;
          username: string;
          role: string;
          roles?: string[];
          is_placeholder?: boolean;
          has_active_session?: boolean;
        }[]).map((u) => ({
          id: u.id,
          username: u.username,
          role: u.role,
          roles: u.roles ?? [u.role],
          isPlaceholder: !!u.is_placeholder,
          hasActiveSession: !!u.has_active_session,
        }));
        setUsers(list);
      } catch {
        // Si no hay permiso para listar usuarios, solo se usa el rol destino.
      }
    };
    void load();
  }, [open, token]);

  const closeModal = useCallback(() => setOpen(false), []);

  // Esc para cerrar el panel de llamados (la alerta entrante pide respuesta
  // explícita, por eso no se cierra sola).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closeModal]);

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
        req.to_role = effectiveTargetRole;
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

  // Prueba de sonido: reproduce la trompeta + vibración en este dispositivo.
  const handleTest = () => {
    notifyCall('call');
    setTestMsg('Prueba reproducida: deberías haber escuchado la trompeta y sentido vibración.');
  };

  // Personas llamables: solo usuarios reales (con login) y con sesión activa
  // ahora mismo. Se excluye el propio usuario, los admin y los placeholders
  // creados por la restauración blockchain (no pueden iniciar sesión).
  const counterpartOptions = users.filter((u) => {
    if (u.id === currentUserId || u.isPlaceholder || !u.hasActiveSession) return false;
    return !u.roles.some((r) => r === 'admin');
  });

  // Roles destino: los de las personas conectadas (menos admin). Si nadie está
  // conectado, se ofrecen todos los roles llamables para poder dejar el
  // llamado pendiente (se ve al iniciar sesión).
  const roleLabels: Record<string, string> = {
    mesero: 'A meseros',
    cajero: 'A caja',
    gerente: 'A gerentes',
  };
  const callableUsers = users.filter(
    (u) => !u.isPlaceholder && !u.roles.some((r) => r === 'admin'),
  );
  const roleSource = counterpartOptions.length > 0 ? counterpartOptions : callableUsers;
  const roleOptions: string[] = [];
  for (const u of roleSource) {
    for (const r of u.roles) {
      if (r && r !== 'admin' && !roleOptions.includes(r)) {
        roleOptions.push(r);
      }
    }
  }
  if (roleOptions.length === 0) {
    roleOptions.push('mesero', 'cajero');
  }
  const effectiveTargetRole = roleOptions.includes(targetRole) ? targetRole : roleOptions[0];

  const pendingLabel = pending.length > 9 ? '9+' : String(pending.length);

  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          onOpen?.();
        }}
        aria-label="Llamar al personal"
        title="Llamar al personal"
        className={TRIGGER_CLASSES[variant]}
      >
        {variant === 'sidebar' ? (
          <>
            <span className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-100 bg-indigo-50 shadow-sm">
                <MdCampaign aria-hidden="true" focusable="false" className="text-lg text-indigo-600" />
              </span>
              <span className="text-[15px]">Llamar al personal</span>
            </span>
            {pending.length > 0 ? (
              <span className="rounded-full bg-indigo-600 px-2.5 py-1 text-xs font-black text-white shadow-sm">
                {pendingLabel}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <MdCampaign
              aria-hidden="true"
              focusable="false"
              className={variant === 'button' ? 'text-xl' : 'text-xl text-indigo-600'}
            />
            <span>Llamar</span>
            {pending.length > 0 ? (
              <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1 text-xs font-bold text-white">
                {pendingLabel}
              </span>
            ) : null}
          </>
        )}
      </button>

      {/* Los modales se renderizan en un portal del body para que queden
          siempre centrados sobre toda la interfaz, sin importar si el botón
          vive dentro de un menú, un sidebar con transform o cualquier contenedor. */}
      {open ? createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Llamados del personal"
          onClick={closeModal}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header neutro */}
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50">
                  <FaBullhorn className="text-indigo-600" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold leading-tight text-slate-900">Llamados del personal</h2>
                  <p className="text-xs text-slate-500">Envía un llamado y revisa quién te busca</p>
                </div>
              </div>
              <button
                onClick={closeModal}
                aria-label="Cerrar"
                className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              >
                <FaTimes />
              </button>
            </div>

            <div className="space-y-6 overflow-y-auto p-5">
              {error ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {error}
                </div>
              ) : null}
              {sentOk ? (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700">
                  <FaCheck className="text-indigo-600" />
                  {sentOk}
                </div>
              ) : null}

              {/* Enviar llamado */}
              <section>
                <label
                  htmlFor="staff-call-message"
                  className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-500"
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
                  className={INPUT_CLASSES}
                />

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-500">
                    Destino (rol)
                    <select
                      value={effectiveTargetRole}
                      onChange={(e) => {
                        setTargetRole(e.target.value);
                        setTargetUser('');
                      }}
                      className={`${INPUT_CLASSES} mt-1.5 font-normal`}
                    >
                      {roleOptions.map((r) => (
                        <option key={r} value={r}>
                          {roleLabels[r] ?? `A ${r}s`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="text-xs font-medium text-slate-500">
                    Persona conectada
                    <select
                      value={targetUser}
                      onChange={(e) => setTargetUser(e.target.value)}
                      className={`${INPUT_CLASSES} mt-1.5 font-normal`}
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
                  className={`${PRIMARY_BUTTON_CLASSES} mt-5 w-full py-3`}
                >
                  <FaPaperPlane /> {sending ? 'Enviando…' : 'Enviar llamado'}
                </button>
              </section>

              {/* Pendientes */}
              <section>
                <h3 className="mb-2.5 text-xs font-medium uppercase tracking-wider text-slate-500">
                  Llamados pendientes ({pending.length})
                </h3>
                {pending.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-4 text-center text-sm text-slate-400">
                    Nadie te ha llamado todavía.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {pending.map((call) => (
                      <li
                        key={call.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
                      >
                        <p className="text-sm font-medium text-slate-900">{call.message}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          De <strong className="font-semibold text-slate-600">{call.from_name || call.from_role}</strong>{' '}
                          · {new Date(call.created_at).toLocaleString('es-CO')}
                        </p>
                        <div className="mt-3 flex gap-2">
                          <button
                            onClick={() => void acknowledge(call.id)}
                            className={PRIMARY_BUTTON_CLASSES}
                          >
                            <FaCheck /> Voy
                          </button>
                          <button
                            onClick={() => void cancel(call.id)}
                            className={SECONDARY_BUTTON_CLASSES}
                          >
                            Descartar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Prueba de sonido y vibración */}
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-700">¿No escuchas los llamados?</p>
                  <p className="text-xs text-slate-500">Prueba el sonido de trompeta y la vibración en este dispositivo.</p>
                </div>
                <button onClick={handleTest} className={SECONDARY_BUTTON_CLASSES}>
                  Probar sonido
                </button>
              </section>
              {testMsg ? (
                <p className="text-xs text-indigo-600">{testMsg}</p>
              ) : null}
            </div>
          </div>
        </div>
        , document.body,
      ) : null}

    </>
  );
};

export default React.memo(StaffCallWidget);
