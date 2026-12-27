import { Decimal } from "decimal.js";
import type { InvoiceType } from "./invoice.ts";

/** Fatura satırı; tutarlar TL karşılığıyla ve KDV hariç. */
export interface ReportLine {
  invoiceId: number;
  date: string;
  type: InvoiceType;
  productId: number;
  quantity: string;
  net: string;
  vat: string;
  vatRate: number;
}
export interface ReportProduct {
  id: number;
  code: string;
  name: string;
  unit: string;
  /** KDV hariç birim maliyet (TL); bilinmiyorsa null */
  unitCost: string | null;
}

export interface SalesRow {
  net: string;
  cost: string;
  profit: string;
  /** Kârın net satışa oranı (%); satış sıfırsa null */
  margin: string | null;
}
export interface SalesReport {
  total: SalesRow & { invoiceCount: number; vat: string };
  products: (SalesRow & { id: number; code: string; name: string; unit: string; quantity: string; costKnown: boolean })[];
  /** En yeni gün en üstte */
  days: (SalesRow & { date: string; invoiceCount: number })[];
}

const ZERO = new Decimal(0);

class Sum {
  net = ZERO;
  cost = ZERO;
  invoices = new Set<number>();
  row(): SalesRow {
    const profit = this.net.minus(this.cost);
    return {
      net: this.net.toFixed(2),
      cost: this.cost.toFixed(2),
      profit: profit.toFixed(2),
      margin: this.net.gt(0) ? profit.div(this.net).times(100).toFixed(1) : null,
    };
  }
}

/** Satışlar artı, satış iadeleri eksi sayılır; alış satırları dikkate alınmaz. */
export function salesReport(lines: ReportLine[], products: ReportProduct[]): SalesReport {
  const cards = new Map(products.map((p) => [p.id, p]));
  const total = new Sum();
  let vat = ZERO;
  const byProduct = new Map<number, Sum & { quantity: Decimal }>();
  const byDay = new Map<string, Sum>();
  for (const l of lines) {
    if (l.type !== "SATIS" && l.type !== "SATIS_IADE") continue;
    const sign = l.type === "SATIS" ? 1 : -1;
    const quantity = new Decimal(l.quantity).times(sign);
    const net = new Decimal(l.net).times(sign);
    const cost = quantity.times(cards.get(l.productId)?.unitCost ?? 0);
    const product = byProduct.get(l.productId) ?? Object.assign(new Sum(), { quantity: ZERO });
    const day = byDay.get(l.date) ?? new Sum();
    byProduct.set(l.productId, product);
    byDay.set(l.date, day);
    product.quantity = product.quantity.plus(quantity);
    vat = vat.plus(new Decimal(l.vat).times(sign));
    for (const s of [total, product, day]) {
      s.net = s.net.plus(net);
      s.cost = s.cost.plus(cost);
      if (l.type === "SATIS") s.invoices.add(l.invoiceId);
    }
  }
  return {
    total: { ...total.row(), invoiceCount: total.invoices.size, vat: vat.toFixed(2) },
    products: [...byProduct]
      .sort(([, a], [, b]) => b.net.comparedTo(a.net))
      .map(([id, s]) => {
        const card = cards.get(id)!;
        return {
          id, code: card.code, name: card.name, unit: card.unit, quantity: s.quantity.toFixed(3), costKnown: card.unitCost !== null, ...s.row(),
        };
      }),
    days: [...byDay]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, s]) => ({ date, invoiceCount: s.invoices.size, ...s.row() })),
  };
}

export interface VatAmounts {
  salesNet: string;
  salesVat: string;
  purchaseNet: string;
  purchaseVat: string;
}
export interface VatReport {
  rows: (VatAmounts & { rate: number })[];
  total: VatAmounts;
  /** Hesaplanan eksi indirilecek KDV; eksiyse sonraki döneme devreder */
  difference: string;
}

/** Alış iadesinin KDV'si hesaplanan, satış iadesinin KDV'si indirilecek tarafa yazılır. */
export function vatReport(lines: ReportLine[]): VatReport {
  const rates = new Map<number, Record<keyof VatAmounts, Decimal>>();
  const total = { salesNet: ZERO, salesVat: ZERO, purchaseNet: ZERO, purchaseVat: ZERO };
  for (const l of lines) {
    const row = rates.get(l.vatRate) ?? { salesNet: ZERO, salesVat: ZERO, purchaseNet: ZERO, purchaseVat: ZERO };
    rates.set(l.vatRate, row);
    const sale = l.type === "SATIS" || l.type === "ALIS_IADE";
    for (const s of [row, total]) {
      if (sale) {
        s.salesNet = s.salesNet.plus(l.net);
        s.salesVat = s.salesVat.plus(l.vat);
      } else {
        s.purchaseNet = s.purchaseNet.plus(l.net);
        s.purchaseVat = s.purchaseVat.plus(l.vat);
      }
    }
  }
  const text = (r: Record<keyof VatAmounts, Decimal>): VatAmounts => ({
    salesNet: r.salesNet.toFixed(2), salesVat: r.salesVat.toFixed(2), purchaseNet: r.purchaseNet.toFixed(2), purchaseVat: r.purchaseVat.toFixed(2),
  });
  return {
    rows: [...rates].sort(([a], [b]) => b - a).map(([rate, r]) => ({ rate, ...text(r) })),
    total: text(total),
    difference: total.salesVat.minus(total.purchaseVat).toFixed(2),
  };
}

export interface IncomeReport {
  grossProfit: string;
  income: string;
  expense: string;
  /** Satış kârı + diğer gelir − gider */
  result: string;
  categories: { kind: "GELIR" | "GIDER"; category: string; count: number; total: string }[];
}

export function incomeReport(grossProfit: string, categories: IncomeReport["categories"]): IncomeReport {
  const sum = (kind: string) => categories.filter((c) => c.kind === kind).reduce((s, c) => s.plus(c.total), ZERO);
  return {
    grossProfit,
    income: sum("GELIR").toFixed(2),
    expense: sum("GIDER").toFixed(2),
    result: sum("GELIR").minus(sum("GIDER")).plus(grossProfit).toFixed(2),
    categories: categories.toSorted((a, b) => Number(b.total) - Number(a.total)),
  };
}

export interface StockReport {
  /** Eksiye düşen ürünler toplama katılmaz */
  total: string;
  negativeCount: number;
  unknownCount: number;
  rows: { id: number; code: string; name: string; unit: string; quantity: string; unitCost: string | null; value: string | null }[];
}

export function stockReport(stocks: { productId: number; quantity: string }[], products: ReportProduct[]): StockReport {
  const cards = new Map(products.map((p) => [p.id, p]));
  let total = ZERO;
  const rows = stocks
    .filter((s) => Number(s.quantity) !== 0)
    .map((s) => {
      const p = cards.get(s.productId)!;
      const quantity = new Decimal(s.quantity);
      const value = quantity.lt(0) || p.unitCost === null ? null : quantity.times(p.unitCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (value) total = total.plus(value);
      return { ...p, quantity: quantity.toFixed(3), unitCost: p.unitCost, value: value?.toFixed(2) ?? null };
    })
    .sort((a, b) => Number(b.value ?? -1) - Number(a.value ?? -1) || a.name.localeCompare(b.name, "tr"));
  return {
    total: total.toFixed(2),
    negativeCount: rows.filter((r) => r.quantity.startsWith("-")).length,
    unknownCount: rows.filter((r) => r.unitCost === null).length,
    rows,
  };
}

export interface BalanceReport {
  totals: { currencyCode: string; receivable: string; payable: string }[];
  /** Tutarı büyük olan üstte; balance artıysa cari bize borçlu */
  rows: { accountId: number; code: string; name: string; currencyCode: string; balance: string; lastDate: string }[];
}

export function balanceReport(rows: BalanceReport["rows"]): BalanceReport {
  const totals = new Map<string, { receivable: Decimal; payable: Decimal }>();
  for (const r of rows) {
    const t = totals.get(r.currencyCode) ?? { receivable: ZERO, payable: ZERO };
    totals.set(r.currencyCode, t);
    const b = new Decimal(r.balance);
    if (b.gt(0)) t.receivable = t.receivable.plus(b);
    else t.payable = t.payable.plus(b.abs());
  }
  const order = (c: string) => (c === "TRY" ? "" : c);
  const byCurrency = (a: string, b: string) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0);
  return {
    totals: [...totals]
      .sort(([a], [b]) => byCurrency(a, b))
      .map(([currencyCode, t]) => ({ currencyCode, receivable: t.receivable.toFixed(2), payable: t.payable.toFixed(2) })),
    rows: rows.toSorted((a, b) => byCurrency(a.currencyCode, b.currencyCode) || Math.abs(Number(b.balance)) - Math.abs(Number(a.balance))),
  };
}
