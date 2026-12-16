import React from 'react';
import ReceptionFormDesigner from './ReceptionFormDesigner';

interface FormDesignerModalProps {
  open: boolean;
  itemNames: string[];
  onClose: () => void;
}

/**
 * Modal a pantalla completa con el diseñador del formato. Se abre desde el
 * wizard de recepción para ajustar el formato sin salir del flujo.
 */
const FormDesignerModal: React.FC<FormDesignerModalProps> = ({ open, itemNames, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-[2px] sm:p-4">
      <div className="flex h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <ReceptionFormDesigner itemNames={itemNames} onClose={onClose} />
      </div>
    </div>
  );
};

export default React.memo(FormDesignerModal);
