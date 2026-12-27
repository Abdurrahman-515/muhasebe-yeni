/** Para birimi kodunu ekranda gösterilecek hale getirir (TRY yerine TL). */
export function currencyLabel(code: string): string {
  return code === "TRY" ? "TL" : code;
}

const rateFormatter = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 4, maximumFractionDigits: 6 });

export function formatRate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  return rateFormatter.format(Number(value));
}

/** "2026-12-21" -> "21.12.2026" */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Istanbul",
  }).format(new Date(value));
}

export function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(new Date());
}

const amountFormatter = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "1234.5" -> "1.234,50". Metin verilirse kuruş kaybı olmaz. */
export function formatAmount(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  return amountFormatter.format(value as Intl.StringNumericLiteral);
}

/**
 * Kullanıcının yazdığı sayıyı "1234.56" biçimine çevirir; anlaşılmıyorsa null döner.
 * Virgül ondalık ayracıdır. Nokta, üçlü gruplardaysa binlik ("1.250" = 1250), değilse ondalıktır ("12.5", "0.250").
 */
export function parseDecimal(input: string, maxDecimals: number): string | null {
  let v = input.trim().replace(/\s/g, "");
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replaceAll(".", "");
  v = v.replace(",", ".");
  const match = /^\d{1,12}(?:\.(\d+))?$/.exec(v);
  return match && (match[1]?.length ?? 0) <= maxDecimals ? v : null;
}

export const parseAmount = (input: string) => parseDecimal(input, 2);

const quantityFormatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 3 });
const priceFormatter = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** "1250.500" -> "1.250,5" */
export const formatQuantity = (value: string) => quantityFormatter.format(value as Intl.StringNumericLiteral);

/** Birim fiyat: en az 2, en çok 4 ondalık. */
export const formatPrice = (value: string) => priceFormatter.format(value as Intl.StringNumericLiteral);

const FOLD: Record<string, string> = { ı: "i", ş: "s", ğ: "g", ü: "u", ö: "o", ç: "c", â: "a", î: "i", û: "u" };

/** Arama için metni sadeleştirir: "ŞİRKET Işık" -> "sirket isik" */
export function foldText(text: string): string {
  return text.toLocaleLowerCase("tr-TR").replace(/[ışğüöçâîû]/g, (c) => FOLD[c]!);
}
