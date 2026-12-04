// =================================================================
// Tarjeta de comprobante de transferencia generado.
// Muestra los datos que se incluirán en la imagen y permite generarla
// con un <canvas> nativo (ver utils/generateTransferReceiptImage.ts).
// =================================================================
import React, { useState } from 'react';
import { MdReceipt } from 'react-icons/md';
import {
  generateTransferReceiptImage,
  type TransferReceiptData,
} from '../../../../utils/generateTransferReceiptImage';

export interface ReceiptTransferInfo {
  id?: string;
  sender?: string;
  amount?: number;
  bank_name?: string;
  timestamp?: string;
  raw_text?: string;
}

interface TransferReceiptCardProps {
  transfer?: ReceiptTransferInfo | null;
  amount: number;
  orderNumber?: string;
  cashierName?: string;
  disabled?: boolean;
  onGenerated: (file: File) => void;
  onError?: (message: string) => void;
}

const TransferReceiptCard: React.FC<TransferReceiptCardProps> = ({
  transfer,
  amount,
  orderNumber,
  cashierName,
  disabled = false,
  onGenerated,
  onError,
}) => {
  const [isGenerating, setIsGenerating] = useState(false);

  const formatMoney = (value: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(value);

  const transferAmount = transfer?.amount ?? amount;
  const transferDate = transfer?.timestamp || new Date().toISOString();
  const bankName = transfer?.bank_name || 'No especificado';
  const sender = transfer?.sender || 'No especificado';
  const reference = transfer?.id || '—';
  const rawExcerpt = transfer?.raw_text
    ? transfer.raw_text.slice(0, 400)
    : 'Sin detalle de notificación (transferencia registrada manualmente).';

  const receiptData: TransferReceiptData = {
    bankName,
    sender,
    amount: transferAmount,
    transferDate,
    transferReference: reference,
    orderNumber: orderNumber || '—',
    cashierName: cashierName || '—',
    rawText: transfer?.raw_text || rawExcerpt,
  };

  const handleGenerate = async () => {
    try {
      setIsGenerating(true);
      const file = await generateTransferReceiptImage(receiptData);
      onGenerated(file);
    } catch (err) {
      console.error('❌ Error al generar comprobante de transferencia:', err);
      onError?.('No se pudo generar el comprobante. Intenta nuevamente.');
    } finally {
      setIsGenerating(false);
    }
  };

  const summaryRows: Array<{ label: string; value: string }> = [
    { label: 'Banco', value: bankName },
    { label: 'Remitente', value: sender },
    { label: 'Monto', value: formatMoney(transferAmount) },
    { label: 'Referencia', value: reference },
    { label: 'Orden', value: orderNumber || '—' },
    { label: 'Atendido por', value: cashierName || '—' },
  ];

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3">
      <div className="mb-2 flex items-center gap-2">
        <div className="rounded-full bg-indigo-100 p-1.5 text-indigo-700">
          <MdReceipt size={18} />
        </div>
        <div>
          <p className="text-sm font-bold text-indigo-900">Comprobante de transferencia</p>
          <p className="text-xs text-indigo-600">Se genera una imagen con los datos del pago</p>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
        {summaryRows.map((row) => (
          <div key={row.label} className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-400">{row.label}</p>
            <p className="truncate text-xs font-semibold text-indigo-900">{row.value}</p>
          </div>
        ))}
      </div>

      <p className="mb-2 line-clamp-2 text-[11px] italic text-indigo-500">{rawExcerpt}</p>

      <button
        type="button"
        onClick={handleGenerate}
        disabled={disabled || isGenerating}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white shadow transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isGenerating ? (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></span>
            Generando comprobante...
          </>
        ) : (
          <>🧾 Generar comprobante</>
        )}
      </button>
    </div>
  );
};

export default TransferReceiptCard;
