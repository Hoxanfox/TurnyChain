import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import type { RootState } from '../../../app/store';
import {
  defaultFormTemplate,
  loadFormTemplate,
  newElementId,
  saveFormTemplate,
  MAX_WEIGHING_SLOTS,
  type FormElement,
  type FormTemplate,
} from './formTemplate';

/**
 * Diseñador del formato impreso de recepción: los elementos (logo, textos,
 * líneas, QR y bloques de pesaje) se arrastran con el mouse/tacto y se
 * guardan como plantilla compartida. Lo que se ve aquí es lo que sale en el PDF.
 */
const ReceptionFormDesigner: React.FC = () => {
  const token = useSelector((state: RootState) => state.auth.token);
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLDivElement>(null);

  const [template, setTemplate] = useState<FormTemplate>(defaultFormTemplate());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; elX: number; elY: number } | null>(null);

  useEffect(() => {
    void loadFormTemplate().then(setTemplate);
  }, []);

  const selected = template.elements.find((el) => el.id === selectedId) ?? null;

  const updateElement = (id: string, patch: Partial<FormElement>) => {
    setTemplate((prev) => ({
      ...prev,
      elements: prev.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
    }));
  };

  const removeElement = (id: string) => {
    setTemplate((prev) => ({ ...prev, elements: prev.elements.filter((el) => el.id !== id) }));
    setSelectedId(null);
  };

  const addElement = (type: FormElement['type']) => {
    const base: FormElement = {
      id: newElementId(),
      type,
      x: 30,
      y: 80 + (template.elements.length % 8) * 18,
      w: type === 'line' ? 120 : type === 'qr' ? 25 : 80,
      h: type === 'weighing' ? 55 : type === 'qr' ? 25 : type === 'line' ? 0 : 8,
    };
    if (type === 'text') Object.assign(base, { text: 'Texto nuevo', fontSize: 11, align: 'left' });
    if (type === 'weighing') Object.assign(base, { label: 'Pesaje', slots: 10 });
    setTemplate((prev) => ({ ...prev, elements: [...prev.elements, base] }));
    setSelectedId(base.id);
  };

  const onAddImage = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const el: FormElement = {
        id: newElementId(),
        type: 'image',
        x: 20,
        y: 20,
        w: 35,
        h: 20,
        src: String(reader.result),
      };
      setTemplate((prev) => ({ ...prev, elements: [...prev.elements, el] }));
      setSelectedId(el.id);
    };
    reader.readAsDataURL(file);
  };

  // --- Drag & drop (pointer events: sirve con mouse y táctil) ---
  const onPointerDown = (e: React.PointerEvent, el: FormElement) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { id: el.id, startX: e.clientX, startY: e.clientY, elX: el.x, elY: el.y };
    setSelectedId(el.id);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!drag || !rect) return;
    const dxMM = ((e.clientX - drag.startX) / rect.width) * template.pageW;
    const dyMM = ((e.clientY - drag.startY) / rect.height) * template.pageH;
    const el = template.elements.find((x) => x.id === drag.id);
    if (!el) return;
    const snap = (n: number) => Math.round(n); // cuadrícula de 1 mm
    updateElement(drag.id, {
      x: snap(Math.max(0, Math.min(drag.elX + dxMM, template.pageW - el.w))),
      y: snap(Math.max(0, Math.min(drag.elY + dyMM, template.pageH - (el.h || 2)))),
    });
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const handleSave = async () => {
    if (!token) return;
    setSaving(true);
    setMessage(null);
    try {
      await saveFormTemplate(template, token);
      setMessage('Plantilla guardada. Se usará en las próximas impresiones.');
    } catch {
      setMessage('No se pudo guardar la plantilla.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 p-4 sm:p-6">
      <div className="mx-auto max-w-6xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">🎨 Diseñador del formato</h1>
            <p className="text-sm text-slate-500">
              Arrastra los elementos para moverlos. Placeholders: {'{folio}'}, {'{fecha}'}, {'{item:N}'}.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => navigate('/inventory/receptions')}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              ← Volver
            </button>
            <button
              onClick={() => setTemplate(defaultFormTemplate())}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Restaurar diseño
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? 'Guardando…' : 'Guardar plantilla'}
            </button>
          </div>
        </div>

        {message && (
          <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700">{message}</div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_280px]">
          {/* Hoja */}
          <div
            ref={canvasRef}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            className="relative mx-auto w-full max-w-[800px] touch-none overflow-hidden rounded bg-white shadow-lg"
            style={{ aspectRatio: `${template.pageW} / ${template.pageH}` }}
          >
            {template.elements.map((el) => {
              const pct = (v: number, total: number) => `${(v / total) * 100}%`;
              const common: React.CSSProperties = {
                position: 'absolute',
                left: pct(el.x, template.pageW),
                top: pct(el.y, template.pageH),
                width: pct(el.w, template.pageW),
                height: el.type === 'line' ? 0 : pct(el.h, template.pageH),
              };
              const border = el.id === selectedId ? '2px solid #4f46e5' : '1px dashed transparent';

              return (
                <div
                  key={el.id}
                  onPointerDown={(e) => onPointerDown(e, el)}
                  style={{ ...common, border, cursor: 'move' }}
                  className="hover:outline hover:outline-1 hover:outline-indigo-300"
                >
                  {el.type === 'text' && (
                    <span
                      className="block w-full select-none truncate text-slate-800"
                      style={{ fontSize: `${(el.fontSize ?? 10) * 0.32}vw`, fontWeight: el.bold ? 700 : 400, textAlign: el.align ?? 'left' }}
                    >
                      {el.text}
                    </span>
                  )}
                  {el.type === 'image' && (
                    el.src
                      ? <img src={el.src} alt="" className="h-full w-full object-contain" draggable={false} />
                      : <div className="flex h-full w-full items-center justify-center rounded border border-dashed border-slate-300 text-xs text-slate-400">Imagen</div>
                  )}
                  {el.type === 'line' && <div className="w-full border-t border-slate-700" />}
                  {el.type === 'qr' && (
                    <div className="flex h-full w-full items-center justify-center rounded border border-dashed border-slate-400 text-xs text-slate-500">QR</div>
                  )}
                  {el.type === 'weighing' && (
                    <div className="flex h-full w-full flex-col rounded border border-slate-400 bg-slate-50 px-2 py-1">
                      <span className="select-none text-xs font-bold text-slate-800">{el.label || 'Pesaje'}</span>
                      <div className="mt-1 flex-1 space-y-0.5 overflow-hidden">
                        {Array.from({ length: Math.min(el.slots ?? 5, MAX_WEIGHING_SLOTS) }).map((_, i) => (
                          <div key={i} className="flex items-center justify-between rounded-sm border border-slate-200 bg-white px-1 text-slate-500" style={{ height: `${100 / Math.min(el.slots ?? 5, MAX_WEIGHING_SLOTS)}%` }}>
                            <span className="text-slate-400">{i + 1}.</span>
                            <span className="text-slate-300">kg ________</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Panel de propiedades */}
          <div className="space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-bold text-slate-900">Agregar elementos</h3>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => addElement('text')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ Texto</button>
                <label className="cursor-pointer rounded-lg border border-slate-200 px-3 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  + Imagen
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onAddImage(f);
                    e.target.value = '';
                  }} />
                </label>
                <button onClick={() => addElement('weighing')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ Pesaje</button>
                <button onClick={() => addElement('line')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ Línea</button>
                <button onClick={() => addElement('qr')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ QR</button>
              </div>
            </div>

            {selected ? (
              <div className="rounded-2xl border border-indigo-200 bg-white p-4">
                <h3 className="mb-2 text-sm font-bold text-slate-900">Propiedades ({selected.type})</h3>
                <div className="space-y-2 text-xs">
                  {selected.type === 'text' && (
                    <>
                      <label className="block font-semibold text-slate-500">
                        Texto
                        <input
                          value={selected.text ?? ''}
                          onChange={(e) => updateElement(selected.id, { text: e.target.value })}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                        />
                      </label>
                      <div className="flex gap-2">
                        <label className="flex-1 font-semibold text-slate-500">
                          Tamaño
                          <input
                            type="number"
                            value={selected.fontSize ?? 10}
                            onChange={(e) => updateElement(selected.id, { fontSize: Number(e.target.value) })}
                            className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                          />
                        </label>
                        <label className="flex items-end gap-1 pb-1.5 font-semibold text-slate-500">
                          <input
                            type="checkbox"
                            checked={!!selected.bold}
                            onChange={(e) => updateElement(selected.id, { bold: e.target.checked })}
                          />
                          Negrita
                        </label>
                      </div>
                      <label className="block font-semibold text-slate-500">
                        Alineación
                        <select
                          value={selected.align ?? 'left'}
                          onChange={(e) => updateElement(selected.id, { align: e.target.value as FormElement['align'] })}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                        >
                          <option value="left">Izquierda</option>
                          <option value="center">Centro</option>
                          <option value="right">Derecha</option>
                        </select>
                      </label>
                    </>
                  )}

                  {selected.type === 'weighing' && (
                    <>
                      <label className="block font-semibold text-slate-500">
                        Rótulo
                        <input
                          value={selected.label ?? ''}
                          onChange={(e) => updateElement(selected.id, { label: e.target.value })}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                        />
                      </label>
                      <label className="block font-semibold text-slate-500">
                        Casillas (1-{MAX_WEIGHING_SLOTS})
                        <input
                          type="number"
                          min={1}
                          max={MAX_WEIGHING_SLOTS}
                          value={selected.slots ?? 5}
                          onChange={(e) => updateElement(selected.id, { slots: Math.max(1, Math.min(MAX_WEIGHING_SLOTS, Number(e.target.value))) })}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                        />
                      </label>
                    </>
                  )}

                  <div className="grid grid-cols-4 gap-2">
                    {(['x', 'y', 'w', 'h'] as const).map((prop) => (
                      <label key={prop} className="font-semibold text-slate-500">
                        {prop.toUpperCase()} (mm)
                        <input
                          type="number"
                          value={Math.round(selected[prop])}
                          onChange={(e) => updateElement(selected.id, { [prop]: Number(e.target.value) } as Partial<FormElement>)}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                        />
                      </label>
                    ))}
                  </div>

                  <button
                    onClick={() => removeElement(selected.id)}
                    className="w-full rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                  >
                    Eliminar elemento
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-400">
                Toca un elemento de la hoja para editarlo.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReceptionFormDesigner;
