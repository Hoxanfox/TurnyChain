import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { FormTemplate } from './formTemplate';
import { MAX_WEIGHING_SLOTS } from './formTemplate';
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
      case 'text': {
        const raw = interpolate(el.text ?? '', rec);
        // En hojas en blanco, si no hay producto N se dejan casillas libres.
        const text = raw.replace(/\{item:\d+\}/g, '');
        doc.setFontSize(el.fontSize ?? 10);
        doc.setFont('helvetica', el.bold ? 'bold' : 'normal');
        const align = el.align ?? 'left';
        const x = align === 'center' ? el.x + el.w / 2 : align === 'right' ? el.x + el.w : el.x;
        doc.text(text, x, el.y + (el.fontSize ?? 10) * 0.36, { align, maxWidth: el.w });
        break;
      }

      case 'line':
        doc.setLineWidth(0.3);
        doc.line(el.x, el.y, el.x + el.w, el.y + el.h);
        break;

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
        const label = interpolate(el.label ?? 'Pesaje', rec).replace(/\{item:\d+\}/g, '');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(el.fontSize ?? 10);
        doc.text(label || 'Pesaje', el.x, el.y + 4);

        const slots = Math.min(Math.max(el.slots ?? 5, 1), MAX_WEIGHING_SLOTS);
        const rowH = Math.max((el.h - 8) / slots, 6);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        for (let s = 1; s <= slots; s++) {
          const ry = el.y + 8 + (s - 1) * rowH;
          doc.setLineWidth(0.2);
          doc.rect(el.x, ry, el.w, rowH);
          doc.text(`${s}.`, el.x + 2, ry + rowH / 2 + 1.2);
          doc.text('kg ______________', el.x + el.w - 42, ry + rowH / 2 + 1.2);
        }
        break;
      }
    }
  }

  // Número de hoja discreto abajo a la izquierda.
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(130);
  doc.text(`${rec.folio} · hoja ${pageIndex + 1}`, 15, t.pageH - 6);
  doc.setTextColor(0);
}
