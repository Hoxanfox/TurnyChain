import { settingsAPI } from '../../settings/api/settingsAPI';

/**
 * Plantilla del formato impreso de recepción. Los elementos se colocan en
 * milímetros sobre una hoja (por defecto A4: 210 x 297 mm) y se mueven con
 * drag & drop en el diseñador. Lo que se ve en la previsualización es lo que
 * sale en el PDF.
 */
export interface FormElement {
  id: string;
  type: 'text' | 'image' | 'weighing' | 'line' | 'qr' | 'rect' | 'table';
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  color?: string;   // color del texto/línea (#hex)
  bg?: string;      // color de fondo (rect) o de cabecera (weighing/table)
  src?: string;     // imagen (dataURL) para type=image
  label?: string;   // rótulo del bloque de pesaje
  slots?: number;   // casillas (weighing) o columnas de pesaje (table)
  /**
   * Filas de la tabla de pesajes (cortes/productos). La fila especial
   * `{items}` se expande a los productos de la recepción al imprimir.
   */
  rows?: string[];
}

export interface FormTemplate {
  name: string;
  pageW: number;
  pageH: number;
  elements: FormElement[];
}

const TEMPLATE_KEY = 'reception_form_template';

export const MAX_WEIGHING_SLOTS = 10;

// Paleta del formato (sobria, con presencia).
export const FORM_COLORS = {
  ink: '#0f172a',      // tinta principal / banda oscura
  accent: '#4f46e5',   // índigo de marca
  soft: '#f8fafc',     // fondos suaves
  stripe: '#f1f5f9',   // filas alternas
  muted: '#64748b',    // textos secundarios
};

/** Plantilla por defecto con presencia visual: banda oscura, bloques con cabecera y filas alternas. */
export function defaultFormTemplate(): FormTemplate {
  return {
    name: 'Formato de recepción',
    pageW: 210,
    pageH: 297,
    elements: [
      // Banda de encabezado
      { id: 'header-band', type: 'rect', x: 0, y: 0, w: 210, h: 32, bg: FORM_COLORS.ink },
      { id: 'title', type: 'text', x: 14, y: 10, w: 110, h: 10, text: 'RECEPCIÓN DE MERCANCÍA', fontSize: 18, bold: true, color: '#ffffff', align: 'left' },
      { id: 'subtitle', type: 'text', x: 14, y: 20, w: 110, h: 6, text: 'Control de bodega · pesajes por bolsa', fontSize: 9, color: '#94a3b8', align: 'left' },
      { id: 'folio', type: 'text', x: 130, y: 10, w: 66, h: 8, text: '{folio}', fontSize: 13, bold: true, color: '#ffffff', align: 'right' },
      { id: 'fecha', type: 'text', x: 130, y: 20, w: 66, h: 6, text: '{fecha}', fontSize: 9, color: '#cbd5e1', align: 'right' },

      // Datos de la recepción
      { id: 'proveedor', type: 'text', x: 14, y: 42, w: 120, h: 8, text: 'Proveedor: ____________________________', fontSize: 10, color: FORM_COLORS.ink },
      { id: 'temp', type: 'text', x: 150, y: 42, w: 46, h: 8, text: 'Temp.: ______ °C', fontSize: 10, color: FORM_COLORS.ink, align: 'right' },
      { id: 'line1', type: 'line', x: 14, y: 52, w: 182, h: 0, color: FORM_COLORS.muted },

      // Tabla de pesajes (filas = cortes/productos dinámicos, columnas = pesajes)
      {
        id: 'weigh-table', type: 'table', x: 14, y: 60, w: 182, h: 170, slots: 10, bg: FORM_COLORS.accent,
        rows: ['{items}'],
      },

      // Pie
      { id: 'qr', type: 'qr', x: 166, y: 246, w: 30, h: 30 },
      { id: 'qr-note', type: 'text', x: 120, y: 278, w: 76, h: 6, text: 'Escanea para abrir en el celular', fontSize: 7, color: FORM_COLORS.muted, align: 'right' },
      { id: 'firma', type: 'text', x: 14, y: 268, w: 110, h: 8, text: 'Firma quien recibe: ________________', fontSize: 10, color: FORM_COLORS.ink },
    ],
  };
}

export function newElementId(): string {
  return `el-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

/** Carga la plantilla guardada (o la por defecto si no hay). */
export async function loadFormTemplate(): Promise<FormTemplate> {
  try {
    const setting = await settingsAPI.getSetting(TEMPLATE_KEY);
    if (setting?.value) {
      const parsed = JSON.parse(setting.value) as FormTemplate;
      if (parsed && Array.isArray(parsed.elements)) return parsed;
    }
  } catch {
    // Sin plantilla guardada se usa la por defecto.
  }
  return defaultFormTemplate();
}

/** Guarda la plantilla (visible para todos los usuarios con acceso). */
export async function saveFormTemplate(template: FormTemplate, token: string): Promise<void> {
  await settingsAPI.updateSetting(TEMPLATE_KEY, JSON.stringify(template), token);
}
