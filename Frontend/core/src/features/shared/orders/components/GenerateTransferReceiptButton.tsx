// =================================================================
// ARCHIVO: /src/features/shared/orders/components/GenerateTransferReceiptButton.tsx
// Botón auxiliar OPCIONAL del paso de transferencia: genera una imagen
// de comprobante con los datos de la transferencia/BREB vinculada y la
// usa como comprobante del pago (mismo camino de subida que una foto).
// Es una ayuda discreta del tamaño del botón de lista de ítems.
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

interface GenerateTransferReceiptButtonProps {
  transfer?: ReceiptTransferInfo | null;
  amount: number;
  orderNumber?: string;
  cashierName?: string;
  disabled?: boolean;
  onGenerated: (file: File) => void;
  onError?: (message: string) => void;
}

const GenerateTransferReceiptButton: React.FC<GenerateTransferReceiptButtonProps> = ({
  transfer,
  amount,
  orderNumber,
  cashierName,
  disabled = false,
  onGenerated,
  onError,
}) => {
  const [isGenerating, setIsGenerating] = useState(false);

  const handleGenerate = async () => {
    try {
      setIsGenerating(true);
      const receiptData: TransferReceiptData = {
        bankName: transfer?.bank_name || 'No especificado',
        sender: transfer?.sender || 'No especificado',
        amount: transfer?.amount ?? amount,
        transferDate: transfer?.timestamp || new Date().toISOString(),
        transferReference: transfer?.id || '—',
        orderNumber: orderNumber || '—',
        cashierName: cashierName || '—',
        rawText: transfer?.raw_text || 'Sin detalle de notificación (transferencia registrada manualmente).',
      };
      const file = await generateTransferReceiptImage(receiptData);
      onGenerated(file);
    } catch (err) {
      console.error('❌ Error al generar comprobante de transferencia:', err);
      onError?.('No se pudo generar el comprobante. Intenta nuevamente.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleGenerate}
      disabled={disabled || isGenerating}
      aria-label="Generar comprobante con los datos de la transferencia"
      title="Generar comprobante con los datos de la transferencia (opcional)"
      className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 transition-colors hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {isGenerating ? (
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
      ) : (
        <MdReceipt aria-hidden="true" focusable="false" className="text-xl" />
      )}
    </button>
  );
};

export default GenerateTransferReceiptButton;
