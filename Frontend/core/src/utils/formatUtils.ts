/**
 * Formatea un valor numérico como moneda colombiana (COP).
 * Ejemplo: 1500000 → "$ 1.500.000"
 */
export const formatMoney = (amount: number): string =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
  }).format(amount);

// Show fractional prices as cents, without adding ",00" to whole-peso prices.
export const formatPrice = (amount: number): string =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);

export const parsePriceInput = (value: string): number | null => {
  if (!/^\d*(?:[.,]\d{0,2})?$/.test(value)) return null;
  if (value === '' || value === '.' || value === ',') return 0;

  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};
