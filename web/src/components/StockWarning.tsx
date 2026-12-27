import { formatQuantity, parseDecimal } from "../../../shared/format.ts";
import { UNITS, type Unit } from "../../../shared/validation.ts";
import type { PickProduct } from "../api.ts";

/** Ürün eklenirken depodaki miktar */
export interface LineStock {
  warehouseId: string;
  quantity: string;
}

/** Hizmetlerin stoğu olmadığı için boş döner. */
export const stockOf = (p: PickProduct, warehouseId: string): LineStock | null =>
  p.type === "URUN" ? { warehouseId, quantity: p.quantity } : null;

/** Satışı durdurmaz; yalnızca stoğun eksiye düşeceğini haber verir. */
export function StockWarning({ stock, warehouseId, quantity, unit }: { stock: LineStock | null; warehouseId: string; quantity: string; unit: Unit }) {
  // Depo sonradan değiştiyse eldeki miktar bilgisi geçersizdir.
  if (!stock || stock.warehouseId !== warehouseId) return null;
  if (Number(parseDecimal(quantity, 3) ?? 0) <= Number(stock.quantity)) return null;
  return (
    <span className="mt-1 block text-xs text-amber-700">
      Stokta {formatQuantity(stock.quantity)} {UNITS[unit]} var, eksiye düşecek
    </span>
  );
}
