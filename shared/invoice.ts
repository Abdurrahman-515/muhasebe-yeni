import { Decimal } from "decimal.js";

/** Faturanın cari hesaba ve stoğa etkisi. account: B borç, A alacak; stock: G giriş, C çıkış. */
export const INVOICE_TYPES = {
  SATIS: { label: "Satış faturası", account: "B", stock: "C", prefix: "SF", issued: true },
  ALIS: { label: "Alış faturası", account: "A", stock: "G", prefix: "AF", issued: false },
  SATIS_IADE: { label: "Satış iadesi", account: "A", stock: "G", prefix: "SI", issued: false },
  ALIS_IADE: { label: "Alış iadesi", account: "B", stock: "C", prefix: "AI", issued: true },
} as const;
export type InvoiceType = keyof typeof INVOICE_TYPES;

export interface LineAmounts {
  /** İskontodan sonra, KDV hariç */
  net: Decimal;
  vat: Decimal;
  total: Decimal;
  /** KDV hariç iskonto tutarı */
  discount: Decimal;
}

const round = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Bir satırın tutarları. Kuruş yuvarlaması satırda yapılır; fatura toplamları satırların toplamıdır. */
export function lineAmounts(
  line: { quantity: string; unitPrice: string; discountRate: string; vatRate: number },
  vatIncluded: boolean,
): LineAmounts {
  const gross = new Decimal(line.quantity).times(line.unitPrice);
  const afterDiscount = gross.times(new Decimal(100).minus(line.discountRate)).div(100);
  const vatFactor = new Decimal(line.vatRate).div(100);
  if (vatIncluded) {
    const total = round(afterDiscount);
    const net = round(total.div(vatFactor.plus(1)));
    return { net, vat: total.minus(net), total, discount: round(gross.div(vatFactor.plus(1))).minus(net) };
  }
  const net = round(afterDiscount);
  const vat = round(net.times(vatFactor));
  return { net, vat, total: net.plus(vat), discount: round(gross).minus(net) };
}

export function sumAmounts(lines: LineAmounts[]): LineAmounts {
  const sum = (key: keyof LineAmounts) => lines.reduce((s, l) => s.plus(l[key]), new Decimal(0));
  return { net: sum("net"), vat: sum("vat"), total: sum("total"), discount: sum("discount") };
}

/** Birim fiyatı KDV dahil / hariç arasında çevirir (4 ondalık). */
export function convertVat(price: string, vatRate: number, toIncluded: boolean): string {
  const factor = new Decimal(vatRate).div(100).plus(1);
  const p = new Decimal(price);
  return (toIncluded ? p.times(factor) : p.div(factor)).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed();
}
