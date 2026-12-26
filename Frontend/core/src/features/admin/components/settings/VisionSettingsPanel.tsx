import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../app/store';
import { settingsAPI } from '../../../settings/api/settingsAPI';
import {
  receptionsAPI,
  type VisionComparison,
  type VisionEngineResult,
} from '../../../inventory/api/receptionsAPI';

/**
 * Panel de Admin para el motor de lectura de fotos: configura la API de visión
 * (Gemini, DeepSeek, Qwen-VL, Groq o personalizada) y permite comparar los
 * motores con la misma foto (nube vs local) antes de fijar el definitivo.
 */

const SECRET_MASK = '********';

interface VisionPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
}

const VISION_PRESETS: VisionPreset[] = [
  {
    id: 'gemini',
    label: 'Gemini 3.5 Flash-Lite (barato, recomendado)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
  },
  {
    id: 'gemini25',
    label: 'Gemini 2.5 Flash-Lite (anterior, sigue disponible)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash-lite',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek (deepseek-flash)',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
  },
  {
    id: 'qwen',
    label: 'Qwen-VL (DashScope)',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-vl-max',
  },
  {
    id: 'groq',
    label: 'Groq (Llama Vision)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.2-90b-vision-preview',
  },
  { id: 'custom', label: 'Personalizado', baseUrl: '', model: '' },
];

const MODE_OPTIONS: { value: string; label: string }[] = [
  { value: 'auto', label: 'auto — nube con respaldo local (recomendado)' },
  { value: 'api', label: 'api — solo nube (estricto)' },
  { value: 'local', label: 'local — solo OCR local, sin nube ni costos' },
];

const inputClass =
  'mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none';

const EngineResultCard: React.FC<{ title: string; result: VisionEngineResult }> = ({ title, result }) => {
  const analysis = result.analysis;
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-gray-800">{title}</p>
        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-700">
          {result.engine || '—'}
        </span>
      </div>
      <p className="mt-1 text-xs text-gray-500">Latencia: {result.latency_ms} ms</p>

      {result.error && (
        <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
          {result.error}
        </p>
      )}

      {analysis && (
        <div className="mt-2">
          <p className="text-xs font-semibold text-gray-600">
            {analysis.weighings.length} pesaje(s) · total {Number(analysis.total_kg).toFixed(3)} kg
          </p>
          <ul className="mt-1 space-y-1">
            {analysis.weighings.slice(0, 10).map((w, i) => (
              <li key={i} className="flex items-center justify-between rounded bg-white px-2 py-1 text-xs">
                <span className="truncate text-gray-700">
                  {w.item_name || w.label || 'sin etiqueta'}
                </span>
                <span className="ml-2 font-semibold text-gray-900">{w.weight_kg} kg</span>
              </li>
            ))}
          </ul>
          {analysis.raw_text && (
            <p className="mt-2 max-h-24 overflow-y-auto rounded bg-white p-2 text-xs text-gray-500">
              {analysis.raw_text.replace(/\n/g, ' · ').slice(0, 300)}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

const VisionSettingsPanel: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);

  const [presetId, setPresetId] = useState('gemini');
  const [mode, setMode] = useState('auto');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [comparing, setComparing] = useState(false);
  const [comparison, setComparison] = useState<VisionComparison | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const settings = await settingsAPI.getSettings();
        const find = (key: string) => settings.find((s) => s.key === key)?.value || '';

        const savedMode = find('vision_provider') || 'auto';
        const savedBase = find('vision_base_url');
        const savedModel = find('vision_model');
        const savedKey = find('vision_api_key');

        setMode(savedMode);
        setBaseUrl(savedBase);
        setModel(savedModel);
        setApiKeyConfigured(savedKey !== '');
        setApiKey('');

        const preset = VISION_PRESETS.find(
          (p) => p.baseUrl === savedBase && p.model === savedModel,
        );
        setPresetId(preset ? preset.id : 'custom');
      } catch {
        // El panel sigue usable: se cargan los valores por defecto.
      }
    };
    void load();
  }, []);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = VISION_PRESETS.find((p) => p.id === id);
    if (preset && preset.id !== 'custom') {
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    }
  };

  const handleSave = async () => {
    if (!token) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await settingsAPI.updateSetting('vision_provider', mode, token);
      await settingsAPI.updateSetting('vision_base_url', baseUrl.trim(), token);
      await settingsAPI.updateSetting('vision_model', model.trim(), token);
      // La API key solo se envía si se escribió una nueva: si el campo está
      // vacío se mantiene la guardada (y cifrada) en la BD.
      if (apiKey.trim()) {
        await settingsAPI.updateSetting('vision_api_key', apiKey.trim(), token);
        setApiKeyConfigured(true);
        setApiKey('');
      }
      setMessage('Configuración de visión guardada. Se aplica sin reiniciar.');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo guardar la configuración.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (!token || !window.confirm('¿Borrar la API key guardada?')) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await settingsAPI.updateSetting('vision_api_key', '', token);
      setApiKeyConfigured(false);
      setApiKey('');
      setMessage('API key borrada. La lectura usará solo el motor local.');
    } catch {
      setError('No se pudo borrar la API key.');
    } finally {
      setSaving(false);
    }
  };

  const handleCompare = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setComparing(true);
    setComparison(null);
    setCompareError(null);
    try {
      setComparison(await receptionsAPI.comparePhoto(file, token));
    } catch (err: any) {
      setCompareError(err?.response?.data?.error || 'No se pudo comparar (¿servicio OCR activo?)');
    } finally {
      setComparing(false);
      e.target.value = '';
    }
  };

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-100">
          <span className="text-lg">📷</span>
        </div>
        <div>
          <h3 className="text-lg font-bold text-gray-800">Lectura de fotos (IA)</h3>
          <p className="text-xs text-gray-500">
            Motor que lee las fotos de báscula, tickets y planillas en la recepción.
          </p>
        </div>
      </div>

      {message && (
        <div className="mb-4 rounded-xl border border-green-200 bg-green-50 px-4 py-2 text-sm font-semibold text-green-700">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="text-xs font-semibold text-gray-500">
          Proveedor
          <select value={presetId} onChange={(e) => applyPreset(e.target.value)} className={inputClass}>
            {VISION_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-gray-500">
          Modo
          <select value={mode} onChange={(e) => setMode(e.target.value)} className={inputClass}>
            {MODE_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-gray-500">
          Endpoint (compatible con OpenAI)
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={inputClass} />
        </label>

        <label className="text-xs font-semibold text-gray-500">
          Modelo
          <input value={model} onChange={(e) => setModel(e.target.value)} className={inputClass} />
        </label>

        <label className="text-xs font-semibold text-gray-500">
          API key {apiKeyConfigured && <span className="text-green-600">(guardada y cifrada)</span>}
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={apiKeyConfigured ? `${SECRET_MASK} — escribe solo para cambiarla` : 'Pega aquí tu API key'}
            className={inputClass}
            autoComplete="off"
          />
          <span className="mt-1 block font-normal text-gray-400">
            Google AI Studio: la key debe estar restringida a la API de Gemini
            (“Restrict to Gemini API only”) y, si es nueva, tarda ~1 minuto en activarse.
          </span>
        </label>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Guardar configuración'}
        </button>
        {apiKeyConfigured && (
          <button
            onClick={handleClearKey}
            disabled={saving}
            className="rounded-xl border border-red-200 px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60"
          >
            Borrar API key
          </button>
        )}
      </div>

      {/* Herramienta de evaluación: misma foto, dos motores */}
      <div className="mt-6 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
        <h4 className="text-sm font-bold text-gray-800">🧪 Probar y comparar motores</h4>
        <p className="mt-1 text-xs text-gray-500">
          Sube una foto real (display de báscula, ticket o planilla marcada) y mira qué la lee mejor.
        </p>
        <label
          className={`mt-3 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 ${
            comparing ? 'opacity-60' : ''
          }`}
        >
          📷 {comparing ? 'Comparando motores…' : 'Subir foto y comparar'}
          <input type="file" accept="image/*" className="hidden" onChange={handleCompare} disabled={comparing} />
        </label>

        {compareError && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
            {compareError}
          </p>
        )}

        {comparison && (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            <EngineResultCard title="Nube (API de visión)" result={comparison.cloud} />
            <EngineResultCard title="Local (OCR del servidor)" result={comparison.local} />
          </div>
        )}
      </div>
    </div>
  );
};

export default VisionSettingsPanel;
