import { settingsAPI } from '../../settings/api/settingsAPI';

/**
 * Plantilla del formato impreso de recepción. Los elementos se colocan en
 * milímetros sobre una hoja (por defecto A4: 210 x 297 mm) y se mueven con
 * drag & drop en el diseñador.
 */
export interface FormElement {
  id: string;
  type: 'text' | 'image' | 'weighing' | 'line' | 'qr';
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  src?: string;   // imagen (dataURL) para type=image
  label?: string; // rótulo del bloque de pesaje
  slots?: number; // casillas del bloque de pesaje (1..10)
}

export interface FormTemplate {
  name: string;
  pageW: number;
  pageH: number;
  elements: FormElement[];
}

const TEMPLATE_KEY = 'reception_form_template';

export const MAX_WEIGHING_SLOTS = 10;

/** Plantilla por defecto: encabezado, logo, folio/fecha y un bloque de pesaje. */
export function defaultFormTemplate(): FormTemplate {
  return {
    name: 'Formato de recepción',
    pageW: 210,
    pageH: 297,
    elements: [
      { id: 'title', type: 'text', x: 60, y: 12, w: 90, h: 10, text: 'RECEPCIÓN DE MERCANCÍA', fontSize: 16, bold: true, align: 'center' },
      { id: 'logo', type: 'image', x: 15, y: 10, w: 35, h: 20 },
      { id: 'folio', type: 'text', x: 150, y: 12, w: 45, h: 8, text: 'FOLIO: {folio}', fontSize: 11, bold: true, align: 'right' },
      { id: 'fecha', type: 'text', x: 150, y: 20, w: 45, h: 8, text: 'FECHA: {fecha}', fontSize: 10, align: 'right' },
      { id: 'line1', type: 'line', x: 15, y: 34, w: 180, h: 0 },
      { id: 'proveedor', type: 'text', x: 15, y: 40, w: 120, h: 8, text: 'Proveedor: ____________________________', fontSize: 10 },
      { id: 'temp', type: 'text', x: 150, y: 40, w: 45, h: 8, text: 'Temp.: ______ °C', fontSize: 10 },
      { id: 'weighing1', type: 'weighing', x: 15, y: 55, w: 180, h: 60, label: '{item:0}', slots: 10 },
      { id: 'qr', type: 'qr', x: 168, y: 258, w: 27, h: 27 },
      { id: 'firma', type: 'text', x: 15, y: 275, w: 80, h: 8, text: 'Firma quien recibe: ________________', fontSize: 10 },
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
