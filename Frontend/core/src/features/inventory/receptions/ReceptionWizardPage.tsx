import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import type { RootState } from '../../../app/store';
import {
  receptionsAPI,
  RECEPTION_ITEM_TYPES,
  type Reception,
  type ReceptionItem,
} from '../api/receptionsAPI';
import { generateReceptionPDF } from './receptionPDF';
import { loadFormTemplate, MAX_WEIGHING_SLOTS, type FormTemplate } from './formTemplate';
import FormDesignerModal from './FormDesignerModal';

type DraftWeighing = { weight_kg: number; label: string };
type DraftItem = {
  item_name: string;
  item_type: string;
  bag_count: number;
  total_weight_kg: number;
  notes: string;
  weighings: DraftWeighing[];
};

const emptyItem = (): DraftItem => ({
  item_name: '',
  item_type: 'carne_cruda',
  bag_count: 0,
  total_weight_kg: 0,
  notes: '',
  weighings: [],
});

const fmtFecha = (iso: string) => new Date(iso).toLocaleString('es-CO');

const STATUS_LABEL: Record<string, string> = {
  draft: 'Borrador',
  confirmed: 'Confirmada',
  cancelled: 'Anulada',
};

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-amber-100 text-amber-700',
  confirmed: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-red-100 text-red-600',
};

/**
 * Recepción de mercancía con flujo por modales: crear recepción (con lectura
 * de foto por IA local), diseñar el formato con drag & drop e imprimir N hojas
 * con folio y QR. Todo el flujo se maneja en modales para una UI fluida.
 */
const ReceptionWizardPage: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const navigate = useNavigate();

  const [receptions, setReceptions] = useState<Reception[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [designerOpen, setDesignerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [supplier, setSupplier] = useState('');
  const [temperature, setTemperature] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [detail, setDetail] = useState<Reception | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [copies, setCopies] = useState(1);
  const [printing, setPrinting] = useState(false);

  const loadReceptions = async () => {
    if (!token) return;
    try {
      const result = await receptionsAPI.list(token);
      setReceptions(result.data);
    } catch {
      setErrorMsg('No se pudieron cargar las recepciones.');
    }
  };

  useEffect(() => {
    void loadReceptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const resetForm = () => {
    setEditingId(null);
    setSupplier('');
    setTemperature('');
    setNotes('');
    setItems([emptyItem()]);
    setErrorMsg(null);
  };

  const updateItem = (index: number, patch: Partial<DraftItem>) => {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  };

  const addWeighing = (index: number) => {
    setItems((prev) => prev.map((it, i) => {
      if (i !== index || it.weighings.length >= MAX_WEIGHING_SLOTS) return it;
      return { ...it, weighings: [...it.weighings, { weight_kg: 0, label: '' }] };
    }));
  };

  const updateWeighing = (itemIndex: number, wIndex: number, patch: Partial<DraftWeighing>) => {
    setItems((prev) => prev.map((it, i) => {
      if (i !== itemIndex) return it;
      return {
        ...it,
        weighings: it.weighings.map((w, j) => (j === wIndex ? { ...w, ...patch } : w)),
      };
    }));
  };

  const itemTotal = (item: DraftItem): number =>
    item.weighings.reduce((sum, w) => sum + (Number(w.weight_kg) || 0), 0);

  const itemNames = items
    .map((it) => it.item_name.trim())
    .filter((name) => name.length > 0);

  const buildPayload = () => ({
    supplier_name: supplier.trim(),
    temperature_c: temperature.trim() ? Number(temperature) : null,
    notes: notes.trim(),
    items: items
      .filter((it) => it.item_name.trim())
      .map((it) => ({
        item_name: it.item_name.trim(),
        item_type: it.item_type,
        bag_count: it.bag_count || it.weighings.length,
        total_weight_kg: itemTotal(it) || it.total_weight_kg,
        notes: it.notes,
        weighings: it.weighings
          .filter((w) => Number(w.weight_kg) > 0)
          .map((w) => ({ weight_kg: Number(w.weight_kg), label: w.label })),
      })),
  });

  const handleSave = async (): Promise<Reception | null> => {
    if (!token) return null;
    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = buildPayload();
      const rec = editingId
        ? await receptionsAPI.update(editingId, payload, token)
        : await receptionsAPI.create(payload, token);
      await loadReceptions();
      return rec;
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'No se pudo guardar la recepción.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndContinue = async () => {
    const rec = await handleSave();
    if (rec) setEditingId(rec.id);
  };

  const handleConfirm = async (id: string) => {
    if (!token || !window.confirm('¿Confirmar la recepción? Se crearán las bolsas en el inventario.')) return;
    try {
      await receptionsAPI.confirm(id, token);
      await loadReceptions();
      setDetail(null);
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'No se pudo confirmar.');
    }
  };

  const handleCancel = async (id: string) => {
    if (!token || !window.confirm('¿Anular esta recepción?')) return;
    try {
      await receptionsAPI.cancel(id, token);
      await loadReceptions();
      setDetail(null);
    } catch {
      setErrorMsg('No se pudo anular.');
    }
  };

  // Imprimir: crea N borradores (uno por hoja, cada uno con su folio + QR) y
  // genera el PDF con la plantilla del diseñador.
  const handlePrint = async () => {
    if (!token) return;
    setPrinting(true);
    setErrorMsg(null);
    try {
      const template: FormTemplate = await loadFormTemplate();
      const payload = buildPayload();
      const created: Reception[] = [];
      const sheetCount = Math.max(1, Math.min(Number(copies) || 1, 30));
      for (let i = 0; i < sheetCount; i++) {
        created.push(await receptionsAPI.create(payload, token));
      }
      await generateReceptionPDF(template, created);
      await loadReceptions();
      setPrintOpen(false);
      setFormOpen(false);
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'No se pudo generar el PDF.');
    } finally {
      setPrinting(false);
    }
  };

  // Lectura de foto con el modelo de visión LOCAL: precarga los pesos que
  // encuentra en la foto (báscula, ticket o planilla) como un producto nuevo.
  const handleAnalyzePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const analysis = await receptionsAPI.analyzePhoto(file, token);
      if (analysis.weighings.length === 0) {
        setErrorMsg('La foto se leyó pero no se encontraron pesos claros. Regístralos a mano.');
      } else {
        setItems((prev) => [...prev, {
          item_name: 'Lectura de foto',
          item_type: 'otro',
          bag_count: analysis.weighings.length,
          total_weight_kg: analysis.total_kg,
          notes: analysis.raw_text ? `Leído de la foto (${analysis.engine || 'IA'}): ${analysis.raw_text.replace(/\n/g, ' · ').slice(0, 140)}` : '',
          weighings: analysis.weighings.map((w) => ({ weight_kg: w.weight_kg, label: w.label ?? '' })),
        }]);
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'No se pudo analizar la foto (¿servicio OCR activo?).');
    } finally {
      setAnalyzing(false);
      e.target.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Encabezado con presencia */}
      <div className="bg-gradient-to-r from-slate-900 to-indigo-900 px-4 py-7 text-white sm:px-8">
        <div className="mx-auto max-w-5xl">
          <button
            onClick={() => navigate('/dashboard')}
            className="mb-3 inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white/90 transition hover:bg-white/20"
          >
            ← Volver al panel del cajero
          </button>
          <h1 className="text-2xl font-bold sm:text-3xl">📥 Recepción de mercancía</h1>
          <p className="mt-1 max-w-2xl text-sm text-indigo-100">
            Registra los pesajes, diseña el formato e imprime las hojas con folio y QR. Las bolsas quedan listas en bodega.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => { resetForm(); setFormOpen(true); }}
              className="rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-indigo-900 shadow-md transition hover:bg-indigo-50"
            >
              + Nueva recepción
            </button>
            <button
              onClick={() => setDesignerOpen(true)}
              className="rounded-xl border border-white/40 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              🎨 Diseñar formato
            </button>
            <button
              onClick={() => { resetForm(); setPrintOpen(true); }}
              className="rounded-xl border border-white/40 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              🖨️ Imprimir formatos
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        {errorMsg && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{errorMsg}</div>
        )}

        {/* Listado */}
        <h2 className="mb-3 text-lg font-bold text-slate-900">Recepciones registradas</h2>
        {receptions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-4xl">📦</p>
            <p className="mt-2 text-sm text-slate-500">Aún no hay recepciones. Crea la primera con “+ Nueva recepción”.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {receptions.map((rec) => (
              <div key={rec.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow-md">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-slate-900">{rec.folio}</p>
                    <p className="text-xs text-slate-500">
                      {fmtFecha(rec.created_at)} · {rec.supplier_name || 'sin proveedor'} · {rec.received_by_name}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[rec.status] ?? ''}`}>
                    {STATUS_LABEL[rec.status] ?? rec.status}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={async () => {
                      if (!token) return;
                      setDetail(await receptionsAPI.get(rec.id, token));
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Ver detalle
                  </button>
                  {rec.status === 'draft' && (
                    <>
                      <button
                        onClick={() => handleConfirm(rec.id)}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Confirmar
                      </button>
                      <button
                        onClick={() => handleCancel(rec.id)}
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        Anular
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal: formulario de recepción */}
      {formOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-[2px] sm:p-4">
          <div className="flex max-h-[95vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {editingId ? 'Editando recepción' : 'Nueva recepción'}
                </h2>
                <p className="text-xs text-slate-500">Productos, pesajes y lectura de foto.</p>
              </div>
              <button
                onClick={() => setFormOpen(false)}
                className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {/* Datos */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-slate-500">
                  Proveedor
                  <input
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    placeholder="Nombre del proveedor"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-slate-500">
                  Temperatura (°C)
                  <input
                    value={temperature}
                    onChange={(e) => setTemperature(e.target.value)}
                    placeholder="Ej: 4.5"
                    inputMode="decimal"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-slate-500">
                  Observaciones
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Opcional"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal"
                  />
                </label>
              </div>

              {/* Lectura de foto */}
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3">
                <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 ${analyzing ? 'opacity-60' : ''}`}>
                  📷 {analyzing ? 'Leyendo foto…' : 'Leer foto (IA local)'}
                  <input type="file" accept="image/*" className="hidden" onChange={handleAnalyzePhoto} disabled={analyzing} />
                </label>
                <p className="text-xs text-indigo-700">
                  Precarga los pesos desde una foto de báscula, ticket o planilla marcada.
                </p>
              </div>

              {/* Productos y pesajes */}
              <div className="space-y-4">
                {items.map((item, index) => (
                  <div key={index} className="overflow-hidden rounded-xl border border-slate-200">
                    <div className="flex flex-wrap items-end gap-3 bg-slate-50 px-4 py-3">
                      <label className="min-w-40 flex-1 text-xs font-semibold text-slate-500">
                        Producto
                        <input
                          value={item.item_name}
                          onChange={(e) => updateItem(index, { item_name: e.target.value })}
                          placeholder="Ej: Carne de cerdo"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
                        />
                      </label>
                      <label className="text-xs font-semibold text-slate-500">
                        Tipo
                        <select
                          value={item.item_type}
                          onChange={(e) => updateItem(index, { item_type: e.target.value })}
                          className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal"
                        >
                          {RECEPTION_ITEM_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>{t.label}</option>
                          ))}
                        </select>
                      </label>
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                        <span className="text-xs text-slate-500">Total: </span>
                        <strong>{itemTotal(item).toFixed(3)} kg</strong>
                      </div>
                      <button
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                        className="rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-red-600 hover:bg-red-50"
                      >
                        Quitar
                      </button>
                    </div>

                    {/* Casillas de pesaje (hasta 10) */}
                    <div className="space-y-1.5 p-4">
                      {item.weighings.map((w, wIndex) => (
                        <div key={wIndex} className="flex items-center gap-2">
                          <span className="w-6 text-center text-xs font-bold text-slate-400">{wIndex + 1}.</span>
                          <input
                            value={w.label}
                            onChange={(e) => updateWeighing(index, wIndex, { label: e.target.value })}
                            placeholder="Etiqueta (opcional)"
                            className="w-40 rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                          />
                          <input
                            value={w.weight_kg || ''}
                            onChange={(e) => updateWeighing(index, wIndex, { weight_kg: Number(e.target.value) })}
                            placeholder="Peso kg"
                            inputMode="decimal"
                            className="w-28 rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                          />
                          <button
                            onClick={() => setItems((prev) => prev.map((it, i) => i === index
                              ? { ...it, weighings: it.weighings.filter((_, j) => j !== wIndex) }
                              : it))}
                            className="text-xs text-red-500 hover:underline"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                      {item.weighings.length < MAX_WEIGHING_SLOTS && (
                        <button
                          onClick={() => addWeighing(index)}
                          className="rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-600"
                        >
                          + Agregar pesaje ({item.weighings.length}/{MAX_WEIGHING_SLOTS})
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <button
                  onClick={() => setItems((prev) => [...prev, emptyItem()])}
                  className="w-full rounded-xl border border-dashed border-slate-300 py-3 text-sm font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-600"
                >
                  + Agregar producto
                </button>
              </div>
            </div>

            {/* Footer del modal */}
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4">
              <button
                onClick={() => setFormOpen(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cerrar
              </button>
              <button
                onClick={handleSaveAndContinue}
                disabled={saving}
                className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {saving ? 'Guardando…' : 'Guardar borrador'}
              </button>
              <button
                onClick={() => setPrintOpen(true)}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
              >
                🖨️ Imprimir formato
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: diseñador del formato (productos dinámicos incluidos) */}
      <FormDesignerModal
        open={designerOpen}
        itemNames={itemNames}
        onClose={() => setDesignerOpen(false)}
      />

      {/* Modal: imprimir formatos */}
      {printOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900">Imprimir formato</h3>
            <p className="mt-1 text-sm text-slate-500">
              Se descargará un PDF con la cantidad de hojas indicadas; cada hoja lleva su propio folio y QR.
              Lo puedes guardar e imprimir cuando quieras.
            </p>
            <label className="mt-4 block text-xs font-semibold text-slate-500">
              Cantidad de hojas
              <input
                value={copies || ''}
                onChange={(e) => setCopies(Number(e.target.value) || 0)}
                inputMode="numeric"
                min={1}
                max={30}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setPrintOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                onClick={handlePrint}
                disabled={printing}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {printing ? 'Generando…' : 'Generar PDF'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: detalle */}
      {detail && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{detail.folio}</h3>
                <p className="text-xs text-slate-500">{fmtFecha(detail.created_at)} · {detail.supplier_name || 'sin proveedor'}</p>
              </div>
              <button onClick={() => setDetail(null)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <div className="mt-4 space-y-3">
              {detail.items?.map((it: ReceptionItem) => (
                <div key={it.id} className="rounded-xl border border-slate-200 p-3">
                  <p className="text-sm font-bold text-slate-900">
                    {it.item_name} <span className="text-xs font-normal text-slate-500">({it.item_type})</span>
                  </p>
                  <p className="text-xs text-slate-500">Total: {Number(it.total_weight_kg).toFixed(3)} kg · {it.bag_count} bolsa(s)</p>
                  {it.weighings?.length > 0 && (
                    <p className="mt-1 text-xs text-slate-600">
                      Pesajes: {it.weighings.map((w) => `${w.weight_kg} kg`).join(' · ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReceptionWizardPage;
