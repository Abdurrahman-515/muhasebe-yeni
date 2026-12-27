import { currencyLabel, formatAmount } from "../../../shared/format.ts";

/** Bakiyeyi "1.250,00 TL (B)" biçiminde yazar. B: cari bize borçlu, A: biz cariye borçluyuz. */
export function BalanceText({ value, currency }: { value: string; currency?: string }) {
  const zero = Number(value) === 0;
  const credit = value.startsWith("-");
  return (
    <span
      className={`num whitespace-nowrap ${zero ? "text-slate-500" : credit ? "text-red-700" : "text-emerald-700"}`}
      title={zero ? "Bakiye yok" : credit ? "Biz borçluyuz" : "Cari bize borçlu"}
    >
      {formatAmount(value.replace("-", ""))}
      {currency && ` ${currencyLabel(currency)}`}
      {!zero && (credit ? " (A)" : " (B)")}
    </span>
  );
}
