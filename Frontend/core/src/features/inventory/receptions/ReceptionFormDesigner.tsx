import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import type { RootState } from '../../../app/store';
import {
  defaultFormTemplate,
  loadFormTemplate,
  newElementId,
  saveFormTemplate,
  FORM_COLORS,
  MAX_WEIGHING_SLOTS,
  type FormElement,
  type FormTemplate,
} from './formTemplate';
import TableRowsModal from './TableRowsModal';

interface ReceptionFormDesignerProps {
  /** Productos dinámicos de la recepción: cada uno puede insertar su bloque de pesaje. */
  itemNames?: string[];
  /** Si está presente, el diseñador corre dentro de un modal. */
  onClose?: () => void;
}

/**
 * Diseñador del formato impreso de recepción: logo, imágenes, textos, líneas,
 * QR y bloques de pesaje se arrastran con mouse/tacto sobre la hoja. Los
 * productos de la recepción se insertan como bloques de pesaje desde el panel
 * lateral. Lo que se ve es lo que sale en el PDF.
 */
const ReceptionFormDesigner: React.FC<ReceptionFormDesignerProps> = ({ itemNames = [], onClose }) => {
  const token = useSelector((state: RootState) => state.auth.token);
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLDivElement>(null);

  const [template, setTemplate] = useState<FormTemplate>(defaultFormTemplate());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [scale, setScale] = useState(3); // px por mm
  const [tableEditorOpen, setTableEditorOpen] = useState(false);
  const dragRef = useRef<{ id: string; startX: number; startY: number; elX: number; elY: number } | null>(null);

  useEffect(() => {
    void loadFormTemplate().then(setTemplate);
  }, []);

  // Escala de la hoja (px por mm) para que el preview se vea como el PDF.
  useEffect(() => {
    const measure = () => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0) setScale(rect.width / template.pageW);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [template.pageW]);

  const selected = template.elements.find((el) => el.id === selectedId) ?? null;

  const updateElement = useCallback((id: string, patch: Partial<FormElement>) => {
    setTemplate((prev) => ({
      ...prev,
      elements: prev.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
    }));
  }, []);

  const removeElement = (id: string) => {
    setTemplate((prev) => ({ ...prev, elements: prev.elements.filter((el) => el.id !== id) }));
    setSelectedId(null);
  };

  const addElement = (type: FormElement['type'], extra: Partial<FormElement> = {}) => {
    const base: FormElement = {
      id: newElementId(),
      type,
      x: 20,
      y: 90 + (template.elements.length % 8) * 16,
      w: type === 'line' ? 120 : type === 'qr' ? 28 : type === 'rect' ? 100 : type === 'table' ? 182 : 80,
      h: type === 'weighing' ? 60 : type === 'qr' ? 28 : type === 'rect' ? 12 : type === 'line' ? 0 : type === 'table' ? 120 : 8,
      ...extra,
    };
    if (type === 'text') Object.assign(base, { text: 'Texto nuevo', fontSize: 11, align: 'left', color: FORM_COLORS.ink });
    if (type === 'rect') Object.assign(base, { bg: FORM_COLORS.soft });
    if (type === 'weighing') Object.assign(base, { label: 'Pesaje', slots: 10, bg: FORM_COLORS.accent });
    if (type === 'table') Object.assign(base, { slots: 10, rows: ['{items}'], bg: FORM_COLORS.accent });
    setTemplate((prev) => ({ ...prev, elements: [...prev.elements, base] }));
    setSelectedId(base.id);
  };

  // Inserta una columna (producto) en la tabla de pesajes: en la tabla
  // seleccionada, o en la primera si no hay selección.
  const addProductColumn = (name: string) => {
    const target = selected?.type === 'table'
      ? selected
      : template.elements.find((el) => el.type === 'table');
    if (target) {
      updateElement(target.id, { rows: [...(target.rows ?? []), name] });
      setSelectedId(target.id);
    } else {
      addElement('table', { rows: [name], slots: 10, x: 14, y: 62, w: 182, h: 120 });
    }
  };

  const onAddImage = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const el: FormElement = {
        id: newElementId(),
        type: 'image',
        x: 14,
        y: 12,
        w: 30,
        h: 18,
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

  // Altura de fuente en px equivalente a los puntos del PDF.
  const pt = (size: number) => `${Math.max(size * 0.3528 * scale, 8)}px`;

  // Columnas visibles de producto: expande `{items}` y muestra cuatro
  // columnas vacías para que el formato también sirva como plantilla manual.
  const tablePreviewProducts = (el: FormElement): string[] => {
    const expanded = (el.rows ?? []).flatMap((r) =>
      r === '{items}' ? itemNames : [r],
    ).filter((name) => name.trim());
    return expanded.length > 0 ? expanded : Array.from({ length: 4 }, (_, i) => `Producto ${i + 1}`);
  };

  const renderTablePreview = (el: FormElement) => {
    const products = tablePreviewProducts(el);
    const indexWidth = Math.min(26, Math.max(20, el.w * 0.18));
    const gridTemplateColumns = `${indexWidth * scale}px repeat(${products.length}, minmax(0, 1fr))`;
    const weighingRows = Math.min(Math.max(el.slots ?? 10, 1), MAX_WEIGHING_SLOTS);

    return (
      <div className="flex h-full w-full flex-col overflow-hidden border border-slate-700 bg-white">
        <div
          className="grid shrink-0 border-b border-slate-700 text-white"
          style={{ gridTemplateColumns, background: el.bg ?? FORM_COLORS.accent, height: 11 * scale }}
        >
          <div className="flex items-center justify-center border-r border-slate-500 px-1 text-center font-bold" style={{ fontSize: pt(7) }}>
            N.º / PESAJE
          </div>
          {products.map((name, index) => (
            <div
              key={`${name}-${index}`}
              title={name}
              className="flex min-w-0 items-center justify-center border-r border-slate-500 px-1 text-center font-bold last:border-r-0"
              style={{ fontSize: pt(7) }}
            >
              <span className="truncate">{name}</span>
            </div>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {Array.from({ length: weighingRows }).map((_, index) => (
            <div
              key={index}
              className="grid min-h-0 flex-1 border-b border-slate-500 last:border-b-0"
              style={{ gridTemplateColumns }}
            >
              <div
                className="flex items-center justify-center border-r border-slate-500 px-1 text-center font-medium text-slate-600"
                style={{ fontSize: pt(6.5), background: index % 2 === 1 ? FORM_COLORS.stripe : '#ffffff' }}
              >
                Pesaje {String(index + 1).padStart(2, '0')}
              </div>
              {products.map((name, productIndex) => (
                <div
                  key={`${name}-${productIndex}`}
                  className="border-r border-slate-500 last:border-r-0"
                  style={{ background: index % 2 === 1 ? FORM_COLORS.stripe : '#ffffff' }}
                />
              ))}
            </div>
          ))}
          {['TOTAL (kg)', 'BOLSAS'].map((label, rowIndex) => (
            <div
              key={label}
              className="grid shrink-0 border-b border-slate-700 last:border-b-0"
              style={{
                gridTemplateColumns,
                background: rowIndex === 0 ? '#eaf0ff' : '#f8fafc',
                height: (rowIndex === 0 ? 9 : 8) * scale,
              }}
            >
              <div
                className="flex items-center justify-center border-r border-slate-700 px-1 text-center font-bold text-indigo-900"
                style={{ fontSize: pt(6.5) }}
              >
                {label}
              </div>
              {products.map((name, productIndex) => (
                <div key={`${name}-${productIndex}`} className="border-r border-slate-700 last:border-r-0" />
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const rootClass = onClose
    ? 'flex h-full min-h-0 flex-col'
    : 'flex min-h-screen flex-col bg-slate-100';

  return (
    <div className={rootClass}>
      {/* Barra superior */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          {!onClose && (
            <button
              onClick={() => navigate('/inventory/receptions')}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              ← Volver
            </button>
          )}
          <div>
            <h2 className="text-lg font-bold text-slate-900">🎨 Diseñador del formato</h2>
            <p className="text-xs text-slate-500">
              Arrastra para mover · Placeholders: {'{folio}'}, {'{fecha}'}, {'{item:N}'}, {'{items}'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setTemplate(defaultFormTemplate())}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Restaurar diseño
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving ? 'Guardando…' : 'Guardar plantilla'}
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Listo
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="border-b border-slate-200 bg-indigo-50 px-4 py-2 text-xs text-indigo-700">{message}</div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[1fr_300px]">
        {/* Hoja (preview con vida) */}
        <div
          ref={canvasRef}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className="relative mx-auto w-full max-w-[820px] touch-none overflow-hidden rounded-md bg-white shadow-2xl ring-1 ring-slate-200"
          style={{ aspectRatio: `${template.pageW} / ${template.pageH}` }}
        >
          {template.elements.map((el) => {
            const pct = (v: number, total: number) => `${(v / total) * 100}%`;
            const style: React.CSSProperties = {
              position: 'absolute',
              left: pct(el.x, template.pageW),
              top: pct(el.y, template.pageH),
              width: pct(el.w, template.pageW),
              height: el.type === 'line' ? 0 : pct(el.h, template.pageH),
            };
            const outline = el.id === selectedId ? '2px solid #4f46e5' : '1px dashed transparent';

            return (
              <div
                key={el.id}
                onPointerDown={(e) => onPointerDown(e, el)}
                style={{ ...style, outline, cursor: 'move' }}
                className="rounded-sm hover:outline hover:outline-1 hover:outline-indigo-300"
              >
                {el.type === 'rect' && (
                  <div className="h-full w-full rounded-sm" style={{ background: el.bg ?? FORM_COLORS.soft }} />
                )}

                {el.type === 'text' && (
                  <span
                    className="block w-full select-none leading-tight"
                    style={{
                      fontSize: pt(el.fontSize ?? 10),
                      fontWeight: el.bold ? 700 : 400,
                      color: el.color ?? FORM_COLORS.ink,
                      textAlign: el.align ?? 'left',
                    }}
                  >
                    {el.text}
                  </span>
                )}

                {el.type === 'image' && (
                  el.src
                    ? <img src={el.src} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain" draggable={false} />
                    : <div className="flex h-full w-full items-center justify-center rounded border border-dashed border-slate-300 text-xs text-slate-400">Imagen</div>
                )}

                {el.type === 'line' && <div className="w-full border-t" style={{ borderColor: el.color ?? FORM_COLORS.muted }} />}

                {el.type === 'qr' && (
                  <div className="flex h-full w-full flex-col items-center justify-center rounded border border-dashed border-slate-400 text-xs text-slate-500">
                    <span className="text-lg">▦</span> QR
                  </div>
                )}

                {el.type === 'weighing' && (
                  <div className="flex h-full w-full flex-col overflow-hidden rounded">
                    <div
                      className="flex items-center px-2 py-1 text-white"
                      style={{ background: el.bg ?? FORM_COLORS.accent, fontSize: pt(el.fontSize ?? 10), fontWeight: 700 }}
                    >
                      {el.label || 'Pesaje'}
                    </div>
                    <div className="flex flex-1 flex-col">
                      {Array.from({ length: Math.min(el.slots ?? 5, MAX_WEIGHING_SLOTS) }).map((_, i) => (
                        <div
                          key={i}
                          className="flex flex-1 items-center justify-between border-b border-slate-200 px-2 last:border-b-0"
                          style={{ background: i % 2 === 1 ? FORM_COLORS.stripe : '#ffffff' }}
                        >
                          <span className="text-slate-400" style={{ fontSize: pt(8) }}>{i + 1}.</span>
                          <span className="text-slate-300" style={{ fontSize: pt(8) }}>kg __________</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {el.type === 'table' && renderTablePreview(el)}
              </div>
            );
          })}
        </div>

        {/* Panel lateral */}
        <div className="space-y-3">
          {/* Productos dinámicos */}
          {itemNames.length > 0 && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4">
              <h3 className="mb-1 text-sm font-bold text-slate-900">Productos de la recepción</h3>
              <p className="mb-2 text-xs text-slate-500">Toca uno para agregarlo como columna de producto.</p>
              <div className="space-y-1.5">
                {itemNames.map((name, idx) => (
                  <button
                    key={`${name}-${idx}`}
                    onClick={() => addProductColumn(name)}
                    className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-left text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    + Columna: {name}
                  </button>
                ))}
              </div>
            </div>
          )}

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
              <button onClick={() => addElement('table')} className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">+ Tabla</button>
              <button onClick={() => addElement('rect')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ Fondo</button>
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

                {selected.type === 'table' && (
                  <>
                    <label className="block font-semibold text-slate-500">
                      Filas de pesaje (1-{MAX_WEIGHING_SLOTS})
                      <input
                        type="number"
                        min={1}
                        max={MAX_WEIGHING_SLOTS}
                        value={selected.slots ?? 10}
                        onChange={(e) => updateElement(selected.id, { slots: Math.max(1, Math.min(MAX_WEIGHING_SLOTS, Number(e.target.value))) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-normal"
                      />
                    </label>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                      <p className="font-semibold text-slate-500">Productos ({selected.rows?.length ?? 0})</p>
                      <p className="mt-0.5 line-clamp-3 text-slate-400">
                        {(selected.rows ?? []).map((r) => (r === '{items}' ? 'Productos de cada recepción' : r)).join(' · ') || 'Sin productos'}
                      </p>
                      <button
                        onClick={() => setTableEditorOpen(true)}
                        className="mt-2 w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        ✏️ Editar productos de la tabla
                      </button>
                    </div>
                  </>
                )}

                {(selected.type === 'weighing' || selected.type === 'rect' || selected.type === 'table') && (
                  <label className="block font-semibold text-slate-500">
                    Color de fondo
                    <input
                      type="color"
                      value={selected.bg ?? FORM_COLORS.accent}
                      onChange={(e) => updateElement(selected.id, { bg: e.target.value })}
                      className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200"
                    />
                  </label>
                )}

                {(selected.type === 'text' || selected.type === 'line') && (
                  <label className="block font-semibold text-slate-500">
                    Color
                    <input
                      type="color"
                      value={selected.color ?? FORM_COLORS.ink}
                      onChange={(e) => updateElement(selected.id, { color: e.target.value })}
                      className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200"
                    />
                  </label>
                )}

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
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

      {/* Modal: diseñar las columnas de producto de la tabla */}
      {selected?.type === 'table' && (
        <TableRowsModal
          open={tableEditorOpen}
          rows={selected.rows ?? []}
          itemNames={itemNames}
          onChange={(rows) => updateElement(selected.id, { rows })}
          onClose={() => setTableEditorOpen(false)}
        />
      )}
    </div>
  );
};

export default ReceptionFormDesigner;
