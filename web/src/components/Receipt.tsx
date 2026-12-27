import { formatAmount, formatQuantity } from "../../../shared/format.ts";
import { UNITS } from "../../../shared/validation.ts";
import type { QuickSaleReceipt } from "../api.ts";

const timeFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Istanbul" });

/** Yalnızca yazdırırken görünen, 80 mm fiş yazıcısına uygun döküm. */
export function Receipt({ sale }: { sale: QuickSaleReceipt }) {
  const row = (label: string, value: string, strong = false) => (
    <div className={`flex justify-between gap-2 ${strong ? "text-base font-bold" : ""}`}>
      <span>{label}</span>
      <span className="num whitespace-nowrap">{value}</span>
    </div>
  );
  return (
    <div className="hidden w-[72mm] text-xs text-black print:block">
      <style>{"@page { margin: 3mm }"}</style>
      <div className="text-center">
        <div className="text-sm font-bold">{sale.company?.name}</div>
        {sale.company?.phone && <div className="num">{sale.company.phone}</div>}
      </div>
      <div className="my-2 border-y border-dashed border-black py-1">
        {row(sale.number, timeFormat.format(new Date(sale.createdAt)))}
        {sale.accountName && <div>Müşteri: {sale.accountName}</div>}
      </div>
      {sale.lines.map((l, i) => (
        <div key={i} className="mb-1">
          <div>{l.description}</div>
          {row(`${formatQuantity(l.quantity)} ${UNITS[l.unit]}`, formatAmount(l.totalAmount))}
        </div>
      ))}
      <div className="mt-2 border-t border-dashed border-black pt-1">
        {row("KDV (dahil)", formatAmount(sale.vatTotal))}
        {row("TOPLAM", `${formatAmount(sale.grandTotal)} TL`, true)}
        {sale.payments.map((p, i) => <div key={i}>{row(p.name, formatAmount(p.amount))}</div>)}
        {Number(sale.credit) > 0 && row("Veresiye", formatAmount(sale.credit))}
      </div>
      <p className="mt-3 text-center">Bilgi fişidir, mali değeri yoktur.</p>
    </div>
  );
}
