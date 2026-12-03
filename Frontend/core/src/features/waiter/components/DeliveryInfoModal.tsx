import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MdClose, MdLocationOn, MdPhone, MdNotes } from 'react-icons/md';

interface DeliveryInfoModalProps {
  onClose: () => void;
  onConfirm: (deliveryData: {
    address: string;
    phone: string;
    notes?: string;
  }) => void;
}

const DeliveryInfoModal: React.FC<DeliveryInfoModalProps> = ({ onClose, onConfirm }) => {
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{
    address?: string;
    phone?: string;
  }>({});
  const dialogRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    addressRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusableElements = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (!firstElement || !lastElement) {
        event.preventDefault();
      } else if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (!previousFocus?.isConnected) return;

      const openerSlide = previousFocus.closest('.swiper-slide');
      const activeSlide = document.querySelector<HTMLElement>('.swiper-slide-active');
      if (!openerSlide || openerSlide === activeSlide) {
        previousFocus.focus();
      } else {
        activeSlide?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
      }
    };
  }, [onClose]);

  const validatePhone = (phoneNumber: string): boolean => /^[0-9]{10}$/.test(phoneNumber.replace(/\s/g, ''));

  const handleSubmit = () => {
    const newErrors: typeof errors = {};

    if (!address.trim()) {
      newErrors.address = 'La dirección es obligatoria';
    } else if (address.trim().length < 10) {
      newErrors.address = 'La dirección debe tener al menos 10 caracteres';
    }

    if (!phone.trim()) {
      newErrors.phone = 'El teléfono es obligatorio';
    } else if (!validatePhone(phone)) {
      newErrors.phone = 'Debe ser un número de 10 dígitos';
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    onConfirm({
      address: address.trim(),
      phone: phone.replace(/\s/g, ''),
      notes: notes.trim() || undefined
    });
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="delivery-info-title"
        aria-describedby="delivery-info-description"
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between bg-gradient-to-r from-purple-900 to-purple-800 p-5 text-white">
          <div>
            <h2 id="delivery-info-title" className="flex items-center gap-2 text-xl font-bold">
              <MdLocationOn aria-hidden="true" size={24} />
              Datos de entrega
            </h2>
            <p id="delivery-info-description" className="mt-1 text-sm text-purple-200">
              Completa los datos de contacto para continuar
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar datos de entrega"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-purple-800 transition-colors hover:bg-purple-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <MdClose aria-hidden="true" size={24} />
          </button>
        </div>

        <div className="flex-grow space-y-4 overflow-y-auto p-5 sm:p-6">
          <div>
            <label htmlFor="address" className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-800">
              <MdLocationOn aria-hidden="true" className="text-purple-700" size={20} />
              Dirección de entrega *
            </label>
            <textarea
              ref={addressRef}
              id="address"
              value={address}
              onChange={event => {
                setAddress(event.target.value);
                setErrors(previous => ({ ...previous, address: undefined }));
              }}
              placeholder="Ej: Calle 123 #45-67, Apto 301, Torre B"
              rows={3}
              aria-invalid={Boolean(errors.address)}
              aria-describedby={errors.address ? 'address-error address-hint' : 'address-hint'}
              className={`min-h-24 w-full rounded-xl border-2 px-4 py-3 text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
                errors.address
                  ? 'border-red-400 focus-visible:outline-red-600'
                  : 'border-gray-300 focus-visible:outline-purple-700'
              }`}
            />
            {errors.address && (
              <p id="address-error" role="alert" className="mt-1 text-sm text-red-700">
                {errors.address}
              </p>
            )}
            <p id="address-hint" className="mt-1 text-xs text-gray-600">
              Incluye apartamento, torre y referencias.
            </p>
          </div>

          <div>
            <label htmlFor="phone" className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-800">
              <MdPhone aria-hidden="true" className="text-purple-700" size={20} />
              Teléfono de contacto *
            </label>
            <input
              type="tel"
              id="phone"
              value={phone}
              onChange={event => {
                setPhone(event.target.value.replace(/[^0-9]/g, ''));
                setErrors(previous => ({ ...previous, phone: undefined }));
              }}
              placeholder="3001234567"
              maxLength={10}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? 'phone-error phone-hint' : 'phone-hint'}
              className={`min-h-11 w-full rounded-xl border-2 px-4 py-3 text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
                errors.phone
                  ? 'border-red-400 focus-visible:outline-red-600'
                  : 'border-gray-300 focus-visible:outline-purple-700'
              }`}
            />
            {errors.phone && (
              <p id="phone-error" role="alert" className="mt-1 text-sm text-red-700">
                {errors.phone}
              </p>
            )}
            <p id="phone-hint" className="mt-1 text-xs text-gray-600">
              10 dígitos sin espacios.
            </p>
          </div>

          <div>
            <label htmlFor="notes" className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-800">
              <MdNotes aria-hidden="true" className="text-purple-700" size={20} />
              Notas adicionales (opcional)
            </label>
            <textarea
              id="notes"
              value={notes}
              onChange={event => setNotes(event.target.value)}
              placeholder="Ej: Llamar al llegar, portería cerrada después de las 8pm"
              rows={2}
              className="min-h-20 w-full rounded-xl border-2 border-gray-300 px-4 py-3 text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-700"
            />
          </div>

          <p role="status" aria-live="polite" className="text-sm text-purple-900">
            Todos los productos de domicilio se preparan empacados.
          </p>
        </div>

        <div className="flex gap-3 border-t border-gray-200 bg-gray-50 p-4 sm:p-5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 flex-1 rounded-xl bg-gray-200 px-4 py-3 font-semibold text-gray-800 transition-colors hover:bg-gray-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-700"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="min-h-11 flex-1 rounded-xl bg-purple-700 px-4 py-3 font-semibold text-white transition-colors hover:bg-purple-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-800"
          >
            Continuar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default DeliveryInfoModal;
