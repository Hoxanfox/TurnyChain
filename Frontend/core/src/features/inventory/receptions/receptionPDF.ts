import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { FormTemplate } from './formTemplate';
import { FORM_COLORS, MAX_WEIGHING_SLOTS } from './formTemplate';
import type { Reception, ReceptionItem } from '../api/receptionsAPI';

/**
 * Genera copias del formato de una recepción, usando el mismo folio y QR en
 * cada hoja y precargando los datos que ya están guardados.
 *
 * Placeholders disponibles en los textos de la plantilla:
 *   {folio}   -> folio de la recepción (REC-2026-000123)
 *   {fecha}   -> fecha de creación (DD/MM/YYYY HH:mm)
 *   {proveedor} -> proveedor registrado
 *   {temperatura} -> temperatura registrada
 *   {item:N}  -> nombre del producto N (empezando en 0)
 */

function fmtFecha(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function interpolate(text: string, rec: Reception): string {
  const supplier = rec.supplier_name.trim() || '____________________________';
  const temperature = rec.temperature_c == null ? '______' : String(rec.temperature_c);
  return text
    .replace(/\{folio\}/g, rec.folio)
    .replace(/\{fecha\}/g, fmtFecha(rec.created_at))
    .replace(/\{proveedor\}/g, () => supplier)
    .replace(/\{temperatura\}/g, () => temperature)
    .replace(/(Proveedor:\s*)_+/gi, (_match, prefix: string) => `${prefix}${supplier}`)
    .replace(/(Temp\.\s*:?\s*)_+/i, (_match, prefix: string) => `${prefix}${temperature}`)
    .replace(/\{item:(\d+)\}/g, (_m, idx: string) => rec.items[Number(idx)]?.item_name ?? '');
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
        const configuredProducts = (el.rows ?? []).flatMap((row) =>
          row === '{items}' ? rec.items.map((item) => item.item_name) : [row],
        );
        const availableItems = new Map<string, ReceptionItem[]>();
        rec.items.forEach((item) => {
          const key = item.item_name.trim().toLocaleLowerCase();
          const matches = availableItems.get(key);
          if (matches) matches.push(item);
          else availableItems.set(key, [item]);
        });
        const products = configuredProducts
          .map((name) => {
            const matches = availableItems.get(name.trim().toLocaleLowerCase());
            return { name, item: matches?.shift() };
          })
          .filter((product) => product.name.trim());
        const columns = products.length > 0
          ? products
          : Array.from({ length: 4 }, (_, index) => ({ name: `PRODUCTO ${index + 1}`, item: undefined }));
        const configuredRows = Math.min(Math.max(el.slots ?? 10, 1), MAX_WEIGHING_SLOTS);
        const weighingRows = Math.max(
          configuredRows,
          ...columns.map((column) => column.item?.weighings.length ?? 0),
        );
        const indexW = Math.min(26, Math.max(20, el.w * 0.18));
        const cellW = (el.w - indexW) / columns.length;
        const headerH = 11;
        const totalH = 9;
        const countH = 8;
        const rowH = Math.max((el.h - headerH - totalH - countH) / weighingRows, 5);
        const tableH = headerH + rowH * weighingRows + totalH + countH;

        const [br, bg, bb] = hexToRgb(el.bg ?? FORM_COLORS.accent);
        doc.setFillColor(br, bg, bb);
        doc.rect(el.x, el.y, el.w, headerH, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.text('N.º / PESAJE', el.x + indexW / 2, el.y + headerH / 2 + 1, { align: 'center' });
        columns.forEach((column, index) => {
          const fontSize = Math.max(5.5, Math.min(8, cellW * 0.2));
          const lines = doc.splitTextToSize(column.name.toLocaleUpperCase(), Math.max(cellW - 2, 8)).slice(0, 2);
          const lineStep = fontSize * 0.42;
          const firstLineY = el.y + (headerH - lines.length * lineStep) / 2 + lineStep;
          doc.setFontSize(fontSize);
          doc.text(lines, el.x + indexW + index * cellW + cellW / 2, firstLineY, {
            align: 'center',
            maxWidth: cellW - 2,
          });
        });

        doc.setFont('helvetica', 'normal');
        const bodyY = el.y + headerH;
        for (let row = 0; row < weighingRows; row++) {
          const ry = bodyY + row * rowH;
          if (row % 2 === 1) {
            const [sr, sg, sb] = hexToRgb(FORM_COLORS.stripe);
            doc.setFillColor(sr, sg, sb);
          } else {
            doc.setFillColor(255, 255, 255);
          }
          doc.rect(el.x, ry, el.w, rowH, 'F');
          doc.setFontSize(7);
          doc.setTextColor(71, 85, 105);
          doc.text(`Pesaje ${String(row + 1).padStart(2, '0')}`, el.x + indexW / 2, ry + rowH / 2 + 1, {
            align: 'center',
            maxWidth: indexW - 2,
          });

          columns.forEach((column, index) => {
            const weighing = column.item?.weighings[row];
            if (!weighing) return;
            const value = Number(weighing.weight_kg).toLocaleString('es-CO', {
              maximumFractionDigits: 3,
            });
            doc.setTextColor(15, 23, 42);
            doc.setFontSize(8);
            doc.text(
              value,
              el.x + indexW + index * cellW + cellW / 2,
              ry + rowH / 2 + 1,
              { align: 'center', maxWidth: cellW - 2 },
            );
          });
        }

        const totalsY = bodyY + weighingRows * rowH;
        const [tr, tg, tb] = hexToRgb('#eaf0ff');
        doc.setFillColor(tr, tg, tb);
        doc.rect(el.x, totalsY, el.w, totalH, 'F');
        doc.setFillColor(248, 250, 252);
        doc.rect(el.x, totalsY + totalH, el.w, countH, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(30, 58, 138);
        doc.text('TOTAL (kg)', el.x + indexW / 2, totalsY + totalH / 2 + 1, { align: 'center' });
        doc.text('BOLSAS', el.x + indexW / 2, totalsY + totalH + countH / 2 + 1, { align: 'center' });
        columns.forEach((column, index) => {
          const weightTotal = column.item?.weighings.length
            ? column.item.weighings.reduce((sum, weighing) => sum + (Number(weighing.weight_kg) || 0), 0)
            : Number(column.item?.total_weight_kg) || 0;
          const bagCount = column.item
            ? column.item.weighings.length || Number(column.item.bag_count) || 0
            : 0;
          const centerX = el.x + indexW + index * cellW + cellW / 2;
          doc.setFontSize(7);
          doc.text(
            column.item ? weightTotal.toLocaleString('es-CO', { maximumFractionDigits: 3 }) : '—',
            centerX,
            totalsY + totalH / 2 + 1,
            { align: 'center', maxWidth: cellW - 2 },
          );
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.5);
          doc.text(column.item ? String(bagCount) : '—', centerX, totalsY + totalH + countH / 2 + 1, {
            align: 'center',
            maxWidth: cellW - 2,
          });
          doc.setFont('helvetica', 'bold');
        });

        // Draw the full grid last so every product and weighing cell has a clear boundary.
        doc.setDrawColor(52, 68, 90);
        doc.setLineWidth(0.25);
        doc.rect(el.x, el.y, el.w, tableH);
        for (let column = 1; column < columns.length; column++) {
          const x = el.x + indexW + column * cellW;
          doc.line(x, el.y, x, el.y + tableH);
        }
        doc.line(el.x + indexW, el.y, el.x + indexW, el.y + tableH);
        const rowBoundaries = [
          bodyY,
          ...Array.from({ length: weighingRows }, (_, index) => bodyY + (index + 1) * rowH),
          totalsY + totalH,
        ];
        rowBoundaries.forEach((y) => doc.line(el.x, y, el.x + el.w, y));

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
