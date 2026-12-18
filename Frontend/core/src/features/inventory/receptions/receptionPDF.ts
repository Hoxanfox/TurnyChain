import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { FormTemplate } from './formTemplate';
import { FORM_COLORS, MAX_WEIGHING_SLOTS } from './formTemplate';
import type { Reception } from '../api/receptionsAPI';

/**
 * Genera el PDF de formatos de recepción: una hoja por recepción, cada una
 * con su folio, su QR y los bloques de pesaje con sus casillas.
 *
 * Placeholders disponibles en los textos de la plantilla:
 *   {folio}   -> folio de la recepción (REC-2026-000123)
 *   {fecha}   -> fecha de creación (DD/MM/YYYY HH:mm)
 *   {item:N}  -> nombre del producto N (empezando en 0)
 */

function fmtFecha(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function interpolate(text: string, rec: Reception): string {
  return text
    .replace(/\{folio\}/g, rec.folio)
    .replace(/\{fecha\}/g, fmtFecha(rec.created_at))
    .replace(/\{item:(\d+)\}/g, (_m, idx) => rec.items[Number(idx)]?.item_name ?? '');
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#000000').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export async function generateReceptionPDF(template: FormTemplate, receptions: Reception[]): Promise<void> {
  const doc = new jsPDF({ unit: 'mm', format: [template.pageW, template.pageH] });

  for (let i = 0; i < receptions.length; i++) {
    if (i > 0) doc.addPage([template.pageW, template.pageH]);
    await renderPage(doc, template, receptions[i], i);
  }

  const name = receptions.length === 1
    ? `recepcion-${receptions[0].folio}.pdf`
    : `recepciones-${receptions.length}-hojas.pdf`;
  doc.save(name);
}

async function renderPage(doc: jsPDF, t: FormTemplate, rec: Reception, pageIndex: number): Promise<void> {
  for (const el of t.elements) {
    switch (el.type) {
      case 'rect': {
        const [r, g, b] = hexToRgb(el.bg ?? FORM_COLORS.soft);
        doc.setFillColor(r, g, b);
        doc.rect(el.x, el.y, el.w, el.h || 6, 'F');
        break;
      }

      case 'text': {
        const raw = interpolate(el.text ?? '', rec);
        const text = raw.replace(/\{item:\d+\}/g, '');
        const [r, g, b] = hexToRgb(el.color ?? FORM_COLORS.ink);
        doc.setTextColor(r, g, b);
        doc.setFontSize(el.fontSize ?? 10);
        doc.setFont('helvetica', el.bold ? 'bold' : 'normal');
        const align = el.align ?? 'left';
        const x = align === 'center' ? el.x + el.w / 2 : align === 'right' ? el.x + el.w : el.x;
        doc.text(text, x, el.y + (el.fontSize ?? 10) * 0.36, { align, maxWidth: el.w });
        doc.setTextColor(0);
        break;
      }

      case 'line': {
        const [r, g, b] = hexToRgb(el.color ?? FORM_COLORS.muted);
        doc.setDrawColor(r, g, b);
        doc.setLineWidth(0.3);
        doc.line(el.x, el.y, el.x + el.w, el.y + el.h);
        doc.setDrawColor(0);
        break;
      }

      case 'image':
        if (el.src) {
          try {
            const fmt = el.src.includes('image/jpeg') ? 'JPEG' : 'PNG';
            doc.addImage(el.src, fmt, el.x, el.y, el.w, el.h);
          } catch {
            // Imagen inválida: se omite sin romper el PDF.
          }
        }
        break;

      case 'qr': {
        const url = `${window.location.origin}/receptions/${rec.id}`;
        const dataUrl = await QRCode.toDataURL(url, { margin: 0, width: 256 });
        doc.addImage(dataUrl, 'PNG', el.x, el.y, el.w, el.h);
        break;
      }

      case 'weighing': {
        const label = interpolate(el.label ?? 'Pesaje', rec).replace(/\{item:\d+\}/g, '') || 'Pesaje';
        const slots = Math.min(Math.max(el.slots ?? 5, 1), MAX_WEIGHING_SLOTS);
        const headerH = 7;
        const rowH = Math.max((el.h - headerH) / slots, 6);

        // Cabecera del bloque (con color).
        const [br, bg, bb] = hexToRgb(el.bg ?? FORM_COLORS.accent);
        doc.setFillColor(br, bg, bb);
        doc.rect(el.x, el.y, el.w, headerH, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text(label, el.x + 3, el.y + headerH / 2 + 1.2);

        // Filas numeradas con sombreado alterno.
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        for (let s = 1; s <= slots; s++) {
          const ry = el.y + headerH + (s - 1) * rowH;
          if (s % 2 === 0) {
            const [sr, sg, sb] = hexToRgb(FORM_COLORS.stripe);
            doc.setFillColor(sr, sg, sb);
            doc.rect(el.x, ry, el.w, rowH, 'F');
          }
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.15);
          doc.rect(el.x, ry, el.w, rowH);
          doc.setTextColor(100, 116, 139);
          doc.text(`${s}.`, el.x + 2, ry + rowH / 2 + 1.2);
          doc.text('kg ______________', el.x + el.w - 42, ry + rowH / 2 + 1.2);
        }
        doc.setTextColor(0);
        break;
      }

      case 'table': {
        // Tabla PRODUCTO | PESAJES: una fila por corte/producto y una columna
        // por pesaje (casillas en blanco para marcar a mano). La fila `{items}`
        // se reemplaza por los productos reales de la recepción.
        const expanded = (el.rows ?? []).flatMap((r) =>
          r === '{items}' ? rec.items.map((it) => it.item_name) : [r],
        );
        const rows = expanded.length > 0 ? expanded : Array.from({ length: 8 }, () => '');
        const cols = Math.min(Math.max(el.slots ?? 10, 1), MAX_WEIGHING_SLOTS);
        const nameW = el.w * 0.3;
        const cellW = (el.w - nameW) / cols;
        const headerH = 8;
        const rowH = Math.max((el.h - headerH) / rows.length, 6);

        // Cabecera: PRODUCTO | PESAJES
        const [br, bg, bb] = hexToRgb(el.bg ?? FORM_COLORS.accent);
        doc.setFillColor(br, bg, bb);
        doc.rect(el.x, el.y, el.w, headerH, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.text('PRODUCTO', el.x + 2, el.y + headerH / 2 + 1.2);
        doc.text('PESAJES', el.x + nameW + (el.w - nameW) / 2, el.y + headerH / 2 + 1.2, { align: 'center' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        rows.forEach((name, i) => {
          const ry = el.y + headerH + i * rowH;
          if (i % 2 === 1) {
            const [sr, sg, sb] = hexToRgb(FORM_COLORS.stripe);
            doc.setFillColor(sr, sg, sb);
            doc.rect(el.x, ry, el.w, rowH, 'F');
          }
          // Rejilla de la tabla.
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.15);
          doc.rect(el.x, ry, el.w, rowH);
          doc.line(el.x + nameW, ry, el.x + nameW, ry + rowH);
          for (let c = 1; c < cols; c++) {
            doc.line(el.x + nameW + c * cellW, ry, el.x + nameW + c * cellW, ry + rowH);
          }
          doc.setTextColor(30, 41, 59);
          doc.text(name, el.x + 2, ry + rowH / 2 + 1.2);
        });
        doc.setTextColor(0);
        break;
      }
    }
  }

  // Número de hoja discreto abajo a la izquierda.
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184);
  doc.text(`${rec.folio} · hoja ${pageIndex + 1}`, 14, t.pageH - 6);
  doc.setTextColor(0);
}
