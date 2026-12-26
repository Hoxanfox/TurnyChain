// =================================================================
// Generador de imagen de comprobante de transferencia (canvas nativo)
// Renderiza un comprobante estilo recibo y lo convierte en un File PNG
// para que fluya por el mismo camino de subida que una foto adjunta.
// No requiere dependencias externas: solo la API <canvas> del navegador.
// =================================================================

export interface TransferReceiptData {
  bankName?: string | null;
  sender?: string | null;
  amount: number;
  transferDate?: string | Date | null;
  transferReference?: string | null;
  orderNumber?: string | null;
  cashierName?: string | null;
  rawText?: string | null;
}

const CANVAS_WIDTH = 800;
const CANVAS_HEIGHT = 1000;

const INDIGO = '#4f46e5';
const TEXT_DARK = '#1f2937';
const TEXT_MUTED = '#6b7280';
const BORDER = '#e2e8f0';
const PANEL_BG = '#f8fafc';

const formatMoney = (amount: number) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(amount);

const toDate = (value?: string | Date | null) => {
  if (!value) return new Date();
  return value instanceof Date ? value : new Date(value);
};

const formatDateTime = (value?: string | Date | null) => {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
};

// Limpia texto proveniente de correos/webhooks (la notificación BREB puede
// traer HTML del correo): quita etiquetas, decodifica entidades básicas y
// colapsa espacios para que no se dibuje "HTML raro" en el comprobante.
function sanitizeText(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function roundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.split('\n');
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function drawRow(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  x: number,
  y: number,
  maxWidth: number
) {
  ctx.textAlign = 'left';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = '500 22px sans-serif';
  ctx.fillText(label, x, y);

  ctx.fillStyle = TEXT_DARK;
  ctx.font = 'bold 24px sans-serif';
  const valueWidth = ctx.measureText(value).width;
  if (valueWidth <= maxWidth) {
    ctx.textAlign = 'right';
    ctx.fillText(value, x + maxWidth, y);
    ctx.textAlign = 'left';
  } else {
    // Valor largo: se recorta por la derecha para no salirse del recibo
    let truncated = value;
    while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
      truncated = truncated.slice(0, -1);
    }
    ctx.textAlign = 'right';
    ctx.fillText(`${truncated}…`, x + maxWidth, y);
    ctx.textAlign = 'left';
  }
}

/**
 * Genera la imagen del comprobante de transferencia y la devuelve como File PNG.
 */
export async function generateTransferReceiptImage(data: TransferReceiptData): Promise<File> {
  // Saneado global de los datos antes de dibujar (evita HTML/entidades raras)
  data = {
    ...data,
    bankName: data.bankName ? sanitizeText(data.bankName) : data.bankName,
    sender: data.sender ? sanitizeText(data.sender) : data.sender,
    orderNumber: data.orderNumber ? sanitizeText(data.orderNumber) : data.orderNumber,
    cashierName: data.cashierName ? sanitizeText(data.cashierName) : data.cashierName,
    transferReference: data.transferReference ? sanitizeText(data.transferReference) : data.transferReference,
    rawText: data.rawText ? sanitizeText(data.rawText) : data.rawText,
  };

  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el canvas para el comprobante');
  }

  // Fondo blanco
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  const cardX = 30;
  const cardY = 30;
  const cardW = CANVAS_WIDTH - 60;
  const cardH = CANVAS_HEIGHT - 60;

  // Tarjeta con borde redondeado y sombra sutil
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#ffffff';
  roundedPath(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedPath(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.clip();

  // Cabecera indigo
  ctx.fillStyle = INDIGO;
  ctx.fillRect(cardX, cardY, cardW, 160);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText('Comprobante de Transferencia', CANVAS_WIDTH / 2, cardY + 72);
  ctx.font = '400 22px sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillText('Registro de pago · TurnyChain', CANVAS_WIDTH / 2, cardY + 116);

  // Cuerpo
  const contentX = cardX + 50;
  const contentW = cardW - 100;
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Banco', value: data.bankName || 'No especificado' },
    { label: 'Remitente', value: data.sender || 'No especificado' },
    { label: 'Monto', value: formatMoney(data.amount) },
    { label: 'Fecha y hora', value: formatDateTime(data.transferDate) },
    { label: 'Referencia', value: data.transferReference || '—' },
    { label: 'Orden', value: data.orderNumber || '—' },
    { label: 'Atendido por', value: data.cashierName || '—' },
  ];

  let rowY = cardY + 210;
  for (const row of rows) {
    const isAmount = row.label === 'Monto';
    if (isAmount) {
      ctx.textAlign = 'left';
      ctx.fillStyle = TEXT_MUTED;
      ctx.font = '500 22px sans-serif';
      ctx.fillText(row.label, contentX, rowY);
      ctx.fillStyle = INDIGO;
      ctx.font = 'bold 34px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(row.value, contentX + contentW, rowY);
      ctx.textAlign = 'left';
    } else {
      drawRow(ctx, row.label, row.value, contentX, rowY, contentW);
    }
    rowY += isAmount ? 62 : 50;
  }

  // Separador
  rowY += 6;
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(contentX, rowY);
  ctx.lineTo(contentX + contentW, rowY);
  ctx.stroke();

  // Detalle de la notificación BREB
  rowY += 40;
  ctx.fillStyle = TEXT_DARK;
  ctx.textAlign = 'left';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('Detalle de la notificación', contentX, rowY);

  const rawExcerptSource = (data.rawText || 'Sin detalle de notificación disponible.').slice(0, 400);
  const rawExcerpt = data.rawText && data.rawText.length > 400 ? `${rawExcerptSource}…` : rawExcerptSource;

  rowY += 22;
  const panelX = contentX;
  const panelW = contentW;
  const lineHeight = 26;
  ctx.font = '400 18px sans-serif';
  // El recorte se ajusta para que el detalle siempre quepa dentro de la tarjeta
  const maxPanelH = cardY + cardH - 78 - rowY;
  const maxLines = Math.max(1, Math.floor((maxPanelH - 40) / lineHeight));
  let excerptLines = wrapText(ctx, rawExcerpt, panelW - 48);
  if (excerptLines.length > maxLines) {
    excerptLines = excerptLines.slice(0, maxLines);
    let lastLine = excerptLines[maxLines - 1];
    while (lastLine.length > 1 && ctx.measureText(`${lastLine}…`).width > panelW - 48) {
      lastLine = lastLine.slice(0, -1);
    }
    excerptLines[maxLines - 1] = `${lastLine}…`;
  }
  const panelH = Math.max(72, excerptLines.length * lineHeight + 40);
  ctx.fillStyle = PANEL_BG;
  roundedPath(ctx, panelX, rowY, panelW, panelH, 16);
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 2;
  roundedPath(ctx, panelX, rowY, panelW, panelH, 16);
  ctx.stroke();

  ctx.fillStyle = TEXT_DARK;
  let textY = rowY + 32;
  for (const line of excerptLines) {
    ctx.fillText(line, panelX + 24, textY);
    textY += lineHeight;
  }

  // Pie de página
  ctx.fillStyle = TEXT_MUTED;
  ctx.textAlign = 'center';
  ctx.font = '400 18px sans-serif';
  ctx.fillText('Documento generado automáticamente · No reemplaza el extracto bancario', CANVAS_WIDTH / 2, cardY + cardH - 36);

  ctx.restore();

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('No se pudo generar la imagen del comprobante'));
        return;
      }
      resolve(new File([blob], `comprobante_transferencia_${Date.now()}.png`, { type: 'image/png' }));
    }, 'image/png');
  });
}
