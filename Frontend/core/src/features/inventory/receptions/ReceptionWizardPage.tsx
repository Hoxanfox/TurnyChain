import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import type { RootState } from '../../../app/store';
import {
  receptionsAPI,
  RECEPTION_ITEM_TYPES,
  type PhotoAnalysis,
  type Reception,
  type ReceptionItem,
} from '../api/receptionsAPI';
import { generateReceptionPDF } from './receptionPDF';
import { loadFormTemplate, MAX_WEIGHING_SLOTS, type FormTemplate } from './formTemplate';
import FormDesignerModal from './FormDesignerModal';

type DraftWeighing = { weight_kg: number; label: string; confidence?: number };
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

const MAX_PHOTO_SIZE_BYTES = 15 * 1024 * 1024;

/**
 * Traduce los errores de la lectura de fotos a mensajes amigables para el
 * usuario (foto corrupta, tiempo agotado, motores caídos...).
 */
const visionErrorMessage = (err: any): string => {
  const status = err?.response?.status;
  const serverError = typeof err?.response?.data?.error === 'string' ? err.response.data.error : '';
  if (/no se pudo abrir|inv[áa]lida/i.test(serverError)) {
    return 'La foto no se pudo abrir (formato no soportado o archivo corrupto). Intenta con otra imagen.';
  }
  if (err?.code === 'ECONNABORTED' || /timeout/i.test(err?.message || '')) {
    return 'La lectura tardó demasiado. Intenta con una foto más pequeña.';
  }
  if (status === 502 || status === 504) {
    return 'Ningún motor pudo leer la foto en este momento. Revisa que el servicio OCR o la API de visión estén activos (Admin → Lectura de fotos).';
  }
  return serverError || 'No se pudo analizar la foto. Intenta de nuevo.';
};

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

const toDraftItems = (reception: Reception): DraftItem[] => (
  reception.items.length > 0
    ? reception.items.map((item) => ({
      item_name: item.item_name,
      item_type: item.item_type,
      bag_count: item.bag_count,
      total_weight_kg: item.total_weight_kg,
      notes: item.notes ?? '',
      weighings: item.weighings.map((weighing) => ({
        weight_kg: weighing.weight_kg,
        label: weighing.label ?? '',
      })),
    }))
    : [emptyItem()]
);

const buildPhotoItems = (analysis: PhotoAnalysis, existingItems: DraftItem[]): DraftItem[] => {
  if (analysis.weighings.length === 0) return existingItems.length > 0 ? existingItems : [emptyItem()];

  const groupedWeighings = new Map<string, { itemName: string; weighings: DraftWeighing[] }>();
  analysis.weighings.forEach((weighing) => {
    const itemName = weighing.item_name?.trim() || '';
    const key = itemName.toLocaleLowerCase() || '__unassigned__';
    const group = groupedWeighings.get(key) ?? { itemName, weighings: [] };
    group.weighings.push({
      weight_kg: weighing.weight_kg,
      label: weighing.label ?? '',
      confidence: weighing.confidence,
    });
    groupedWeighings.set(key, group);
  });

  const fallbackItem = existingItems.find((item) => item.item_name.trim()) ?? existingItems[0];
  const groups = Array.from(groupedWeighings.values()).flatMap((group) =>
    Array.from(
      { length: Math.ceil(group.weighings.length / MAX_WEIGHING_SLOTS) },
      (_, index) => {
        const itemName = group.itemName || fallbackItem?.item_name.trim() || 'Lectura de foto';
        const existingItem = existingItems.find(
          (item) => item.item_name.trim().toLocaleLowerCase() === itemName.toLocaleLowerCase(),
        );
        const weighings = group.weighings.slice(
          index * MAX_WEIGHING_SLOTS,
          (index + 1) * MAX_WEIGHING_SLOTS,
        );
        const photoNote = analysis.raw_text
          ? `Leído de la foto (${analysis.engine || 'IA'}): ${analysis.raw_text.replace(/\n/g, ' · ').slice(0, 140)}`
          : '';
        return {
          item_name: group.weighings.length > MAX_WEIGHING_SLOTS
            ? `${itemName} (${index + 1})`
            : itemName,
          item_type: existingItem?.item_type ?? fallbackItem?.item_type ?? 'carne_cruda',
          bag_count: weighings.length,
          total_weight_kg: weighings.reduce((total, weighing) => total + weighing.weight_kg, 0),
          notes: [existingItem?.notes, photoNote].filter(Boolean).join(' · '),
          weighings,
        };
      },
    ),
  );
  return groups;
};

/**
 * Recepción de mercancía con tablero por estado, carga OCR desde la vista
 * principal, editor, diseñador del formato e impresión con folio y QR.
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
  const [printReception, setPrintReception] = useState<Reception | null>(null);
  const [copies, setCopies] = useState(1);
  const [printing, setPrinting] = useState(false);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [ocrRawText, setOcrRawText] = useState<string | null>(null);
  const [engineInfo, setEngineInfo] = useState<{ engine: string; fallback: boolean; reason?: string } | null>(null);

  const loadReceptions = async () => {
    if (!token) return;
    try {
      const firstPage = await receptionsAPI.list(token, 1, 100);
      const remainingPages = await Promise.all(
        Array.from(
          { length: Math.max(0, Math.ceil(firstPage.total / 100) - 1) },
          (_, index) => receptionsAPI.list(token, index + 2, 100),
        ),
      );
      setReceptions([
        ...firstPage.data,
        ...remainingPages.flatMap((page) => page.data),
      ]);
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
    setPhotoMessage(null);
    setOcrRawText(null);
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

  const handleEditReception = async (id: string) => {
    if (!token) return;
    setErrorMsg(null);
    try {
      const rec = await receptionsAPI.get(id, token);
      if (rec.status !== 'draft') {
        setDetail(null);
        setErrorMsg('Solo se pueden editar recepciones en estado borrador.');
        return;
      }
      setEditingId(rec.id);
      setSupplier(rec.supplier_name ?? '');
      setTemperature(rec.temperature_c == null ? '' : String(rec.temperature_c));
      setNotes(rec.notes ?? '');
      setItems(toDraftItems(rec));
      setPhotoMessage(null);
      setOcrRawText(null);
      setDetail(null);
      setFormOpen(true);
    } catch (e: unknown) {
      const message = axios.isAxiosError<{ error?: string }>(e) ? e.response?.data?.error : null;
      setErrorMsg(message || 'No se pudo abrir la recepción para editar.');
    }
  };

  // Imprimir varias copias del mismo borrador conserva su folio y QR.
  const handlePrint = async () => {
    if (!token) return;
    setPrinting(true);
    setErrorMsg(null);
    try {
      const template: FormTemplate = await loadFormTemplate();
      const receptionToPrint = printReception ?? await handleSave();
      if (!receptionToPrint) return;
      if (!printReception) setEditingId(receptionToPrint.id);
      const sheetCount = Math.max(1, Math.min(Number(copies) || 1, 30));
      await generateReceptionPDF(
        template,
        Array.from({ length: sheetCount }, () => receptionToPrint),
      );
      await loadReceptions();
      setPrintOpen(false);
      setPrintReception(null);
      if (!printReception) setFormOpen(false);
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.error || 'No se pudo generar el PDF.');
    } finally {
      setPrinting(false);
    }
  };

  // El folio detectado permite reabrir el borrador impreso sin crear otro registro.
  const handleAnalyzePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    if (file.size > MAX_PHOTO_SIZE_BYTES) {
      setErrorMsg('La imagen supera el límite de 15 MB. Elige una imagen más liviana.');
      e.target.value = '';
      return;
    }

    setAnalyzing(true);
    setErrorMsg(null);
    setPhotoMessage(null);
    setOcrRawText(null);
    setEngineInfo(null);
    try {
      const analysis = await receptionsAPI.analyzePhoto(file, token);
      setEngineInfo({
        engine: analysis.engine || 'IA',
        fallback: !!analysis.fallback,
        reason: analysis.fallback_reason,
      });
      const [receptionByID, receptionByFolio] = await Promise.all([
        analysis.reception_id
          ? receptionsAPI.getByIdOrNull(analysis.reception_id, token)
          : Promise.resolve(null),
        analysis.reception_folio
          ? receptionsAPI.getByFolio(analysis.reception_folio, token)
          : Promise.resolve(null),
      ]);
      setOcrRawText(analysis.raw_text || null);
      if (
        receptionByID &&
        receptionByFolio &&
        receptionByID.id !== receptionByFolio.id
      ) {
        setPhotoMessage(
          `El QR y el folio de la foto apuntan a recepciones diferentes. No se modificó ningún registro; verifica el formato.`,
        );
        return;
      }

      const existing = receptionByID ?? receptionByFolio;
      if ((analysis.reception_id || analysis.reception_folio) && !existing) {
        setPhotoMessage(
          `No se encontró una recepción para el ID o folio detectado. No se creó ni modificó ningún registro; verifica la foto o abre una recepción nueva.`,
        );
        return;
      }
      if (existing && existing.status !== 'draft') {
        setPhotoMessage(
          `El folio ${existing.folio} ya está ${STATUS_LABEL[existing.status]?.toLowerCase() ?? existing.status}. No se modificó; solo se pueden actualizar borradores.`,
        );
        return;
      }

      const existingItems = existing ? toDraftItems(existing) : [];
      const importedItems = buildPhotoItems(analysis, existingItems);
      setEditingId(existing?.id ?? null);
      setSupplier(existing?.supplier_name ?? '');
      setTemperature(existing?.temperature_c == null ? '' : String(existing.temperature_c));
      setNotes(existing?.notes ?? '');
      setItems(importedItems);
      // Campos del formato leídos de la foto (proveedor, temp, firma): solo
      // rellenan lo que siga vacío.
      setSupplier((prev) => prev || analysis.supplier_name || '');
      setTemperature((prev) => prev || (analysis.temperature_c != null ? String(analysis.temperature_c) : ''));
      if (analysis.received_by_name) {
        setNotes((prev) => prev || `Recibido por: ${analysis.received_by_name}`);
      }

      const folioMessage = existing
        ? `Se encontró el borrador ${existing.folio}; puedes revisar y guardar los cambios.`
        : 'No se detectó un folio; se preparó un nuevo borrador.';
      const weighingMessage = analysis.weighings.length > 0
        ? `${analysis.weighings.length} pesajes detectados. Revisa las lecturas antes de guardar; el OCR puede omitir o confundir números.`
        : 'No se detectaron pesos automáticamente. Puedes revisar el texto reconocido y agregarlos manualmente.';
      const fieldsMessage = analysis.received_by_name
        ? `Firma de quien recibe: ${analysis.received_by_name}.`
        : '';
      setPhotoMessage(`${folioMessage} ${weighingMessage} ${fieldsMessage}`.trim());
      setErrorMsg(null);
      setFormOpen(true);
    } catch (err: any) {
      setErrorMsg(visionErrorMessage(err));
    } finally {
      setAnalyzing(false);
      e.target.value = '';
    }
  };

  const handlePrintSavedReception = (reception: Reception) => {
    setDetail(null);
    setPrintReception(reception);
    setCopies(1);
    setPrintOpen(true);
  };

  const renderReceptionCard = (rec: Reception) => (
    <article key={rec.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow-md">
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
            try {
              setDetail(await receptionsAPI.get(rec.id, token));
            } catch {
              setErrorMsg('No se pudo cargar el detalle de la recepción.');
            }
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
    </article>
  );

  const draftReceptions = receptions.filter((rec) => rec.status === 'draft');
  const confirmedReceptions = receptions.filter((rec) => rec.status === 'confirmed');
  const cancelledReceptions = receptions.filter((rec) => rec.status === 'cancelled');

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
            Registra los pesajes, diseña el formato e imprime hojas con folio y QR. Las bolsas quedan listas en bodega.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => { resetForm(); setFormOpen(true); }}
              className="rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-indigo-900 shadow-md transition hover:bg-indigo-50"
            >
              + Nueva recepción
            </button>
            <label className={`inline-flex cursor-pointer items-center rounded-xl border border-white/40 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20 focus-within:ring-2 focus-within:ring-white/80 ${analyzing ? 'pointer-events-none opacity-60' : ''}`}>
              📷 {analyzing ? 'Leyendo foto…' : 'Cargar formato desde foto'}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={handleAnalyzePhoto}
                disabled={analyzing}
              />
            </label>
            <button
              onClick={() => setDesignerOpen(true)}
              className="rounded-xl border border-white/40 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              🎨 Diseñar formato
            </button>
            <button
              onClick={() => { resetForm(); setPrintReception(null); setPrintOpen(true); }}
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
        {photoMessage && !formOpen && (
          <div
            className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
              photoMessage.includes('No se modificó') ||
              photoMessage.includes('No se creó ni modificó') ||
              photoMessage.includes('No se encontró el folio')
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
            role="status"
            aria-live="polite"
          >
            {engineInfo && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${engineInfo.fallback ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'}`}>
                  📷 Leído con {engineInfo.engine}
                </span>
                {engineInfo.fallback && (
                  <span className="text-xs text-amber-700">
                    Respaldo local: la API de visión falló{engineInfo.reason ? ` (${engineInfo.reason.slice(0, 100)})` : ''}
                  </span>
                )}
              </div>
            )}
            <p>{photoMessage}</p>
            {ocrRawText && (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer font-semibold">Ver texto reconocido</summary>
                <p className="mt-1 whitespace-pre-wrap">{ocrRawText}</p>
              </details>
            )}
          </div>
        )}

        <h2 className="mb-3 text-lg font-bold text-slate-900">Recepciones por estado</h2>
        {receptions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-4xl">📦</p>
            <p className="mt-2 text-sm text-slate-500">Aún no hay recepciones. Crea la primera con “+ Nueva recepción”.</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {[
                {
                  title: 'Borradores',
                  records: draftReceptions,
                  headerStyle: 'border-amber-200 bg-amber-50 text-amber-900',
                  countStyle: 'bg-amber-100 text-amber-800',
                },
                {
                  title: 'Confirmadas',
                  records: confirmedReceptions,
                  headerStyle: 'border-emerald-200 bg-emerald-50 text-emerald-900',
                  countStyle: 'bg-emerald-100 text-emerald-800',
                },
              ].map((column) => (
                <section key={column.title} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-100/70">
                  <header className={`flex items-center justify-between border-b px-4 py-3 ${column.headerStyle}`}>
                    <h3 className="font-bold">{column.title}</h3>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${column.countStyle}`}>
                      {column.records.length}
                    </span>
                  </header>
                  <div className="space-y-3 p-3">
                    {column.records.length > 0
                      ? column.records.map(renderReceptionCard)
                      : <p className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-5 text-center text-sm text-slate-500">No hay recepciones en este estado.</p>}
                  </div>
                </section>
              ))}
            </div>
            {cancelledReceptions.length > 0 && (
              <details className="mt-4 rounded-2xl border border-slate-200 bg-slate-100/60">
                <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-500 marker:hidden">
                  Anuladas <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs">{cancelledReceptions.length}</span>
                  <span className="float-right text-xs">Mostrar / ocultar</span>
                </summary>
                <div className="space-y-3 border-t border-slate-200 p-3">
                  {cancelledReceptions.map(renderReceptionCard)}
                </div>
              </details>
            )}
          </>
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
                <p className="text-xs text-slate-500">Productos, pesajes y observaciones de la recepción.</p>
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

              {(photoMessage || ocrRawText) && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status" aria-live="polite">
                  {engineInfo && (
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${engineInfo.fallback ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'}`}>
                        📷 Leído con {engineInfo.engine}
                      </span>
                      {engineInfo.fallback && (
                        <span className="text-xs text-amber-700">
                          Respaldo local: la API de visión falló{engineInfo.reason ? ` (${engineInfo.reason.slice(0, 100)})` : ''}
                        </span>
                      )}
                    </div>
                  )}
                  {photoMessage && <p>{photoMessage}</p>}
                  {ocrRawText && (
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer font-semibold">Ver texto reconocido</summary>
                      <p className="mt-1 whitespace-pre-wrap">{ocrRawText}</p>
                    </details>
                  )}
                </div>
              )}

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
                        <div key={wIndex} className="flex flex-wrap items-center gap-2">
                          <span className="w-6 text-center text-xs font-bold text-slate-400">{wIndex + 1}.</span>
                          <input
                            value={w.label}
                            onChange={(e) => updateWeighing(index, wIndex, { label: e.target.value })}
                            placeholder="Etiqueta (opcional)"
                            className="w-full min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs sm:w-40 sm:flex-none"
                          />
                          <input
                            value={w.weight_kg || ''}
                            onChange={(e) => updateWeighing(index, wIndex, { weight_kg: Number(e.target.value) })}
                            placeholder="Peso kg"
                            inputMode="decimal"
                            className="w-24 rounded-lg border border-slate-200 px-2 py-1.5 text-xs sm:w-28"
                          />
                          {w.confidence !== undefined && w.confidence < 0.75 && (
                            <span
                              className="text-xs font-semibold text-amber-700"
                              title={`Confianza OCR: ${Math.round(w.confidence * 100)}%`}
                            >
                              Revisar lectura ({Math.round(w.confidence * 100)}%)
                            </span>
                          )}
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
                onClick={() => { setPrintReception(null); setPrintOpen(true); }}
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
              Se descargará un PDF con la cantidad de copias indicada. Todas usarán el mismo borrador, folio y QR para que puedas editar esa recepción después.
              Lo puedes guardar e imprimir cuando quieras.
            </p>
            {errorMsg && <p className="mt-3 text-sm text-red-700" role="alert">{errorMsg}</p>}
            <label className="mt-4 block text-xs font-semibold text-slate-500">
              Cantidad de copias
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
                onClick={() => { setPrintOpen(false); setPrintReception(null); }}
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
              <button onClick={() => setDetail(null)} className="text-slate-400 hover:text-slate-600" aria-label="Cerrar detalle">✕</button>
            </div>
            <div className="mt-4 space-y-3">
              <p className="text-sm text-slate-600">
                Temperatura: {detail.temperature_c == null ? 'Sin registrar' : `${detail.temperature_c} °C`}
              </p>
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
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              {detail.status === 'draft' && (
                <button
                  onClick={() => void handleEditReception(detail.id)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Editar borrador
                </button>
              )}
              <button
                onClick={() => handlePrintSavedReception(detail)}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Imprimir este formato
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReceptionWizardPage;
