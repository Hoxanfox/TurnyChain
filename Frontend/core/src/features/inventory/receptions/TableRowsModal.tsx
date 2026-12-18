import React, { useEffect, useState } from 'react';

interface TableRowsModalProps {
  open: boolean;
  rows: string[];
  /** Productos cargados en la recepción: se agregan con un toque. */
  itemNames: string[];
  onChange: (rows: string[]) => void;
  onClose: () => void;
}

/**
 * Modal para diseñar la tabla de pesajes: agrega, renombra, reordena y quita
 * las filas (cortes/productos). La fila especial `{items}` se expande a los
 * productos reales de cada recepción al imprimir.
 */
const TableRowsModal: React.FC<TableRowsModalProps> = ({ open, rows, itemNames, onChange, onClose }) => {
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!open) setDraft('');
  }, [open]);

  if (!open) return null;

  const add = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    onChange([...rows, clean]);
    setDraft('');
  };

  const rename = (index: number, value: string) => {
    onChange(rows.map((r, i) => (i === index ? value : r)));
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const remove = (index: number) => {
    onChange(rows.filter((_, i) => i !== index));
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-[2px] sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Cortes de la tabla</h3>
            <p className="text-xs text-slate-500">
              Cada fila es un corte/producto. Se imprime una columna por pesaje.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Filas actuales */}
          <div className="space-y-1.5">
            {rows.length === 0 && (
              <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-400">
                Aún no hay filas. Agrega los cortes abajo.
              </p>
            )}
            {rows.map((row, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-6 text-center text-xs font-bold text-slate-400">{i + 1}.</span>
                <input
                  value={row}
                  onChange={(e) => rename(i, e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                />
                <button
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                  aria-label="Subir"
                >
                  ↑
                </button>
                <button
                  onClick={() => move(i, 1)}
                  disabled={i === rows.length - 1}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                  aria-label="Bajar"
                >
                  ↓
                </button>
                <button
                  onClick={() => remove(i)}
                  className="rounded-lg border border-red-200 px-2 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                  aria-label="Quitar"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>

          {/* Agregar fila */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="block text-xs font-semibold text-slate-500">
              Nuevo corte / producto
              <div className="mt-1 flex gap-2">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') add(draft);
                  }}
                  placeholder="Ej: Costilla"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm font-normal"
                />
                <button
                  onClick={() => add(draft)}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Agregar
                </button>
              </div>
            </label>

            {itemNames.length > 0 && (
              <div className="mt-3">
                <p className="mb-1.5 text-xs font-semibold text-slate-500">Productos de la recepción</p>
                <div className="flex flex-wrap gap-1.5">
                  {itemNames.map((name, idx) => (
                    <button
                      key={`${name}-${idx}`}
                      onClick={() => add(name)}
                      className="rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      + {name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              onClick={() => add('{items}')}
              className="mt-3 w-full rounded-lg border border-dashed border-indigo-300 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
            >
              + Fila dinámica: productos de cada recepción ({'{items}'})
            </button>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
};

export default React.memo(TableRowsModal);
