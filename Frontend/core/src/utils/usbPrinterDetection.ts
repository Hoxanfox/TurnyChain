// =================================================================
// ARCHIVO: /src/utils/usbPrinterDetection.ts
// Detección de impresoras USB desde el navegador usando WebUSB.
// Requiere Chrome/Edge (o cualquier navegador con navigator.usb) y
// contexto seguro (HTTPS). Se usa desde la gestión de impresoras
// (Admin y Cajero) para identificar la impresora y precargar el alta.
// =================================================================

// Tipos mínimos de WebUSB: la librería DOM de este proyecto no incluye
// las definiciones oficiales, así que se declaran los fragmentos usados.
interface UsbDeviceLike {
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  vendorId: number;
  productId: number;
}

interface UsbDeviceFilterLike {
  classCode?: number;
  vendorId?: number;
  productId?: number;
}

interface UsbApiLike {
  getDevices(): Promise<UsbDeviceLike[]>;
  requestDevice(options: { filters?: UsbDeviceFilterLike[] }): Promise<UsbDeviceLike>;
}

export interface UsbPrinterDevice {
  productName: string;
  manufacturerName?: string;
  vendorId: number;
  productId: number;
  serialNumber?: string;
}

const getUsbApi = (): UsbApiLike | null => {
  if (typeof navigator === 'undefined') return null;
  return ((navigator as unknown as { usb?: UsbApiLike }).usb ?? null);
};

export const isUsbDetectionSupported = (): boolean => getUsbApi() !== null;

const toInfo = (device: UsbDeviceLike): UsbPrinterDevice => ({
  productName: device.productName || 'Dispositivo USB',
  manufacturerName: device.manufacturerName || undefined,
  vendorId: device.vendorId,
  productId: device.productId,
  serialNumber: device.serialNumber || undefined,
});

// Impresoras ya autorizadas previamente en este navegador (sin pedir permiso)
export const listAuthorizedUsbPrinters = async (): Promise<UsbPrinterDevice[]> => {
  const usb = getUsbApi();
  if (!usb) return [];
  const devices = await usb.getDevices();
  return devices.map(toInfo);
};

// Abre el selector del navegador para elegir la impresora USB conectada.
// Filtra por clase 7 (impresora) y clase 0xFF (vendor-specific, común en
// térmicas ESC/POS); con `unrestricted` se listan todos los dispositivos.
export const requestUsbPrinter = async (options?: { unrestricted?: boolean }): Promise<UsbPrinterDevice | null> => {
  const usb = getUsbApi();
  if (!usb) return null;
  const requestOptions = options?.unrestricted
    ? {}
    : { filters: [{ classCode: 0x07 }, { classCode: 0xff }] };
  try {
    const device = await usb.requestDevice(requestOptions);
    return toInfo(device);
  } catch (err: any) {
    // El usuario canceló el selector o no hay permisos
    if (err?.name === 'NotFoundError') return null;
    throw err;
  }
};

export const formatUsbIds = (device: UsbPrinterDevice): string =>
  `VID:${device.vendorId.toString(16).padStart(4, '0')} PID:${device.productId.toString(16).padStart(4, '0')}`;
