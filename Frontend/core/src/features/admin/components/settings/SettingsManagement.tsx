import React, { useState } from 'react';
import { settingsAPI } from '../../../settings/api/settingsAPI';
import type { Setting } from '../../../settings/api/settingsAPI';
import { PrintCashierTicketToggle } from '../../../settings/components/PrintCashierTicketToggle';
import VisionSettingsPanel from './VisionSettingsPanel';
import { FaLock, FaUpload, FaImage, FaQrcode } from 'react-icons/fa';
import { RINGTONE_PRESETS, playRingtone, setRingtone as applyRingtone, setCustomRingtoneUrl } from '../../../shared/staffCalls/haptics';
import { useSelector } from 'react-redux';
import { type RootState } from '../../../../app/store';

const SettingsManagement: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [qrCodePath, setQrCodePath] = useState<string | null>(null);
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [appName, setAppName] = useState<string>('TurnyChain');
  const [gmailUser, setGmailUser] = useState<string>('');
  const [gmailAppPassword, setGmailAppPassword] = useState<string>('');
  const [gmailPassConfigured, setGmailPassConfigured] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [savingGmail, setSavingGmail] = useState(false);
  const [ringtone, setRingtone] = useState<string>('trumpet');
  const [savingRingtone, setSavingRingtone] = useState(false);
  const [ringtoneAudioUrl, setRingtoneAudioUrl] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setLoading(true);
    setError(null);
    try {
      if (!token) throw new Error('No token found');
      await settingsAPI.verifyPassword(password, token);
      setIsUnlocked(true);
      loadSettings();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Contraseña incorrecta');
    } finally {
      setLoading(false);
    }
  };

  const loadSettings = async () => {
    try {
      const settings = await settingsAPI.getSettings();
      const qr = settings.find((s: Setting) => s.key === 'qr_code');
      const logo = settings.find((s: Setting) => s.key === 'logo');
      const name = settings.find((s: Setting) => s.key === 'app_name');
      const gUser = settings.find((s: Setting) => s.key === 'gmail_user');
      const gPass = settings.find((s: Setting) => s.key === 'gmail_app_password');
      if (qr) setQrCodePath(qr.value);
      if (logo) setLogoPath(logo.value);
      if (name) setAppName(name.value);
      if (gUser) setGmailUser(gUser.value);
      // La contraseña nunca se devuelve en claro (viene enmascarada del
      // backend): solo se sabe si está configurada.
      setGmailPassConfigured((gPass?.value ?? '') !== '');
      setGmailAppPassword('');

      // Ringtone de los llamados al personal.
      const ring = settings.find((s: Setting) => s.key === 'staff_call_ringtone');
      const ringValue = ring?.value || 'trumpet';
      setRingtone(ringValue);
      applyRingtone(ringValue);

      // Audio personalizado (si se subió uno).
      const ringAudio = settings.find((s: Setting) => s.key === 'staff_call_ringtone_audio');
      setRingtoneAudioUrl(ringAudio?.value || '');
      if (ringAudio?.value) setCustomRingtoneUrl(ringAudio.value);
    } catch (err) {
      console.error("Error loading settings:", err);
    }
  };

  const handleSaveName = async () => {
    if (!appName.trim() || !token) return;
    setSavingName(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await settingsAPI.updateSetting('app_name', appName.trim(), token);
      setSuccessMsg('Nombre de la aplicación actualizado correctamente.');
      window.dispatchEvent(new Event('app-name-updated'));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Error al guardar el nombre de la aplicación.');
    } finally {
      setSavingName(false);
    }
  };

  const handleSaveGmail = async () => {
    if (!token) return;
    setSavingGmail(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await settingsAPI.updateSetting('gmail_user', gmailUser.trim(), token);
      // La contraseña solo se envía si se escribió una nueva: si el campo está
      // vacío se mantiene la guardada.
      if (gmailAppPassword.trim()) {
        await settingsAPI.updateSetting('gmail_app_password', gmailAppPassword.trim(), token);
        setGmailPassConfigured(true);
        setGmailAppPassword('');
      }
      setSuccessMsg('Credenciales de correo actualizadas correctamente. El servicio IMAP se reconectará automáticamente.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Error al guardar las credenciales.');
    } finally {
      setSavingGmail(false);
    }
  };

  const handleSaveRingtone = async () => {
    if (!token) return;
    setSavingRingtone(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await settingsAPI.updateSetting('staff_call_ringtone', ringtone, token);
      applyRingtone(ringtone);
      setSuccessMsg('Ringtone de llamados actualizado. Se aplica de inmediato en las sesiones conectadas.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Error al guardar el ringtone.');
    } finally {
      setSavingRingtone(false);
    }
  };

  const handleUploadRingtoneAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploading(true);
    setSuccessMsg(null);
    setError(null);
    try {
      const response = await settingsAPI.uploadImage('staff_call_ringtone_audio', file, token);
      setRingtoneAudioUrl(response.url);
      setCustomRingtoneUrl(response.url);
      setRingtone('custom');
      setSuccessMsg('Audio personalizado cargado. Toca "Guardar Ringtone" para aplicarlo a todos.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Error al subir el audio.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleUpload = async (key: 'qr_code' | 'logo', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setSuccessMsg(null);
    setError(null);
    try {
      if (!token) throw new Error('No token found');
      const response = await settingsAPI.uploadImage(key, file, token);
      // Cambia la versión estable de caché para que el navegador recargue la imagen.
      localStorage.setItem('app_asset_version', String(Date.now()));
      if (key === 'qr_code') setQrCodePath(response.url);
      if (key === 'logo') {
        setLogoPath(response.url);
        // Dispatch custom event to notify App.tsx to update logo globally
        window.dispatchEvent(new Event('app-logo-updated'));
      }
      setSuccessMsg(`Imagen de ${key === 'qr_code' ? 'QR' : 'Logo'} actualizada correctamente.`);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Error al subir la imagen.');
    } finally {
      setUploading(false);
    }
  };

  const getFullUrl = (path: string) => {
    if (path.startsWith('http')) return path;
    // Replace old /uploads paths to /api/static if necessary
    const normalizedPath = path.startsWith('/uploads/') ? path.replace('/uploads/', '/api/static/') : path;
    const API_URL = import.meta.env.VITE_API_URL || '/api';
    const base = API_URL.startsWith('http') ? API_URL : `${window.location.origin}${API_URL}`;
    // Cache buster estable: solo cambia cuando se sube un logo/QR nuevo, para
    // que el navegador pueda cachear la imagen entre recargas.
    return `${base.replace('/api', '')}${normalizedPath}?v=${localStorage.getItem('app_asset_version') || '1'}`;
  };

  if (!isUnlocked) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4">
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full border border-gray-100 text-center">
          <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <FaLock className="text-red-500 text-2xl" />
          </div>
          <h2 className="text-2xl font-bold text-gray-800 mb-2">Área Restringida</h2>
          <p className="text-gray-600 mb-6 text-sm">
            Para acceder a las configuraciones globales, por favor ingresa tu contraseña nuevamente.
          </p>
          
          <form onSubmit={handleUnlock}>
            <input
              type="password"
              placeholder="Contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-indigo-500 focus:ring-0 transition-colors mb-4"
              required
            />
            {error && <p className="text-red-500 text-sm mb-4 font-semibold">{error}</p>}
            <button
              type="submit"
              disabled={loading || !password}
              className={`w-full py-3 rounded-xl font-bold text-white transition-all ${
                loading || !password ? 'bg-gray-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 shadow-md hover:shadow-lg'
              }`}
            >
              {loading ? 'Verificando...' : 'Desbloquear'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fadeIn p-4">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-gray-800">Ajustes Globales</h2>
        <p className="text-gray-600 text-sm">Administra imágenes y configuraciones para toda la aplicación.</p>
      </div>

      {successMsg && (
        <div className="mb-6 bg-green-50 text-green-700 p-4 rounded-xl border border-green-200 font-semibold text-sm">
          ✅ {successMsg}
        </div>
      )}
      {error && (
        <div className="mb-6 bg-red-50 text-red-700 p-4 rounded-xl border border-red-200 font-semibold text-sm">
          ❌ {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

        {/* PRINT CASHIER TICKET (setting del servidor) */}
        <div className="md:col-span-2">
          <PrintCashierTicketToggle />
        </div>

        {/* VISION (IA para leer fotos de la recepcion) */}
        <div className="md:col-span-2">
          <VisionSettingsPanel />
        </div>

        {/* APP NAME CARD */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 md:col-span-2">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
              <FaLock className="text-blue-600" />
            </div>
            <h3 className="text-lg font-bold text-gray-800">Nombre de la Aplicación</h3>
          </div>
          <p className="text-sm text-gray-500 mb-4">Este nombre aparecerá en la pestaña del navegador y como título principal.</p>
          
          <div className="flex flex-col sm:flex-row gap-4">
            <input
              type="text"
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="Ej: Mi Restaurante"
              className="flex-1 px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-indigo-500 focus:ring-0 transition-colors"
            />
            <button
              onClick={handleSaveName}
              disabled={savingName || !appName.trim()}
              className={`px-6 py-3 rounded-xl font-bold text-white transition-all ${
                savingName || !appName.trim() ? 'bg-gray-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 shadow-md hover:shadow-lg'
              }`}
            >
              {savingName ? 'Guardando...' : 'Guardar Nombre'}
            </button>
          </div>
        </div>

        {/* GMAIL IMAP CARD */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 md:col-span-2">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-red-100 rounded-full flex items-center justify-center">
              <span className="text-xl">📧</span>
            </div>
            <h3 className="text-lg font-bold text-gray-800">Lector Automático de Nequi (IMAP)</h3>
          </div>
          <p className="text-sm text-gray-500 mb-4">Configura un correo de Gmail y una Contraseña de Aplicación para leer las transferencias automáticamente.</p>
          
          <div className="flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row gap-4">
              <input
                type="email"
                value={gmailUser}
                onChange={(e) => setGmailUser(e.target.value)}
                placeholder="correo@gmail.com"
                className="flex-1 px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-indigo-500 focus:ring-0 transition-colors"
              />
              <input
                type="password"
                value={gmailAppPassword}
                onChange={(e) => setGmailAppPassword(e.target.value)}
                placeholder={gmailPassConfigured ? 'Contraseña configurada — deja vacío para mantenerla' : 'Contraseña de Aplicación (16 letras)'}
                className="flex-1 px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-indigo-500 focus:ring-0 transition-colors"
              />
            </div>
            <button
              onClick={handleSaveGmail}
              disabled={savingGmail}
              className={`w-full py-3 rounded-xl font-bold text-white transition-all ${
                savingGmail ? 'bg-gray-400 cursor-not-allowed' : 'bg-red-600 hover:bg-red-700 shadow-md hover:shadow-lg'
              }`}
            >
              {savingGmail ? 'Guardando...' : 'Guardar Credenciales de Correo'}
            </button>
          </div>
        </div>
        {/* STAFF CALL RINGTONE CARD */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center">
              <span className="text-xl">🔔</span>
            </div>
            <h3 className="text-lg font-bold text-gray-800">Sonido de Llamados</h3>
          </div>
          <p className="text-sm text-gray-500 mb-4">
            Ringtone que suena en meseros y cajeros cuando alguien del personal llama.
          </p>
          <div className="flex flex-col gap-4">
            <select
              value={ringtone}
              onChange={(e) => setRingtone(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border-2 border-gray-200 focus:border-indigo-500 focus:ring-0 transition-colors"
            >
              {RINGTONE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} — {p.description}
                </option>
              ))}
            </select>

            {ringtone === 'custom' && (
              <div className="rounded-xl border-2 border-dashed border-gray-200 p-4">
                <p className="text-sm text-gray-600 mb-2">
                  {ringtoneAudioUrl
                    ? 'Audio personalizado cargado. Puedes reemplazarlo con otro archivo.'
                    : 'Sube un audio (mp3, wav, ogg, m4a... hasta 10 MB). Sonará completo; si el llamado se contesta, se corta al instante.'}
                </p>
                <input
                  type="file"
                  accept=".mp3,.wav,.ogg,.m4a,.aac,audio/*"
                  onChange={handleUploadRingtoneAudio}
                  disabled={uploading}
                  className="block w-full text-sm text-gray-600 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-4 file:py-2 file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                />
                {ringtoneAudioUrl && (
                  <audio src={getFullUrl(ringtoneAudioUrl)} controls preload="none" className="mt-3 w-full" />
                )}
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                onClick={() => playRingtone(ringtone)}
                className="flex-1 py-3 rounded-xl font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-all"
              >
                Probar sonido
              </button>
              <button
                onClick={handleSaveRingtone}
                disabled={savingRingtone}
                className={`flex-1 py-3 rounded-xl font-bold text-white transition-all ${
                  savingRingtone ? 'bg-gray-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 shadow-md hover:shadow-lg'
                }`}
              >
                {savingRingtone ? 'Guardando...' : 'Guardar Ringtone'}
              </button>
            </div>
          </div>
        </div>
        {/* LOGO CARD */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-indigo-100 rounded-full flex items-center justify-center">
              <FaImage className="text-indigo-600" />
            </div>
            <h3 className="text-lg font-bold text-gray-800">Logo del Restaurante</h3>
          </div>
          <p className="text-sm text-gray-500 mb-4">Este logo reemplazará el ícono por defecto en la pestaña del navegador y en la interfaz.</p>
          
          <div className="bg-gray-50 rounded-xl border-2 border-dashed border-gray-300 p-6 flex flex-col items-center justify-center mb-4">
            {logoPath ? (
              <img loading="lazy" decoding="async" src={getFullUrl(logoPath)} alt="Logo" className="h-32 object-contain mb-4 rounded" />
            ) : (
              <div className="text-gray-400 mb-4 flex flex-col items-center">
                <FaImage className="text-4xl mb-2 opacity-50" />
                <span>Sin logo configurado</span>
              </div>
            )}
            
            <label className={`cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${uploading ? 'bg-gray-200 text-gray-500' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}>
              <FaUpload />
              {uploading ? 'Subiendo...' : 'Subir Nuevo Logo'}
              <input 
                type="file" 
                accept="image/*" 
                className="hidden" 
                onChange={(e) => handleUpload('logo', e)} 
                disabled={uploading}
              />
            </label>
          </div>
        </div>

        {/* QR CARD */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-green-100 rounded-full flex items-center justify-center">
              <FaQrcode className="text-green-600" />
            </div>
            <h3 className="text-lg font-bold text-gray-800">Código QR (Pagos/Menú)</h3>
          </div>
          <p className="text-sm text-gray-500 mb-4">Esta imagen se le mostrará a los clientes desde la tablet del mesero para escanear fácilmente.</p>
          
          <div className="bg-gray-50 rounded-xl border-2 border-dashed border-gray-300 p-6 flex flex-col items-center justify-center mb-4">
            {qrCodePath ? (
              <img loading="lazy" decoding="async" src={getFullUrl(qrCodePath)} alt="QR Code" className="h-48 w-48 object-contain mb-4 rounded" />
            ) : (
              <div className="text-gray-400 mb-4 flex flex-col items-center">
                <FaQrcode className="text-5xl mb-2 opacity-50" />
                <span>Sin QR configurado</span>
              </div>
            )}
            
            <label className={`cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${uploading ? 'bg-gray-200 text-gray-500' : 'bg-green-50 text-green-700 hover:bg-green-100'}`}>
              <FaUpload />
              {uploading ? 'Subiendo...' : 'Subir Nuevo QR'}
              <input 
                type="file" 
                accept="image/*" 
                className="hidden" 
                onChange={(e) => handleUpload('qr_code', e)} 
                disabled={uploading}
              />
            </label>
          </div>
        </div>

      </div>
    </div>
  );
};

export default SettingsManagement;
