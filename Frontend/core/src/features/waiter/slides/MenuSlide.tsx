import React from 'react';
import { FaMotorcycle, FaShoppingBag, FaUtensils } from 'react-icons/fa';
import MenuDisplay from '../components/MenuDisplay';
import type { MenuItem } from '../../../types/menu';

interface MenuSlideProps {
  selectedTableId: string;
  tableNumber?: number;
  orderType: string;
  onAddToCart: (item: MenuItem) => void;
}

const MenuSlide: React.FC<MenuSlideProps> = ({
  selectedTableId,
  tableNumber,
  orderType,
  onAddToCart
}) => {
  const orderTypeInfo = orderType === 'llevar'
    ? { label: 'Para llevar', Icon: FaShoppingBag }
    : orderType === 'domicilio'
      ? { label: 'Domicilio', Icon: FaMotorcycle }
      : { label: 'Consumo en mesa', Icon: FaUtensils };
  const OrderTypeIcon = orderTypeInfo.Icon;

  return (
    <div className="h-full overflow-hidden bg-slate-100">
      <div className="flex h-full min-h-0 flex-col gap-3 p-3">
        <header className="flex-shrink-0">
          {selectedTableId ? (
            <div className="flex min-h-14 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-800">
                  <OrderTypeIcon aria-hidden="true" focusable="false" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{orderTypeInfo.label}</p>
                </div>
              </div>
              {tableNumber !== undefined && (
                <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                  {orderType === 'mesa' ? `Mesa ${tableNumber}` : `Mesa virtual ${tableNumber}`}
                </span>
              )}
            </div>
          ) : (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm font-medium text-amber-900">
              Selecciona primero el tipo de orden.
            </p>
          )}
        </header>

        <div className="min-h-0 flex-1">
          <MenuDisplay onAddToCart={onAddToCart} />
        </div>
      </div>
    </div>
  );
};

export default MenuSlide;
