import Decimal from "decimal.js";
import { XMLParser } from "fast-xml-parser";

export interface TcmbRate {
  currencyCode: string;
  forexBuying: string;
  forexSelling: string;
  banknoteBuying: string | null;
  banknoteSelling: string | null;
}

export interface TcmbBulletin {
  /** Bültenin ilan tarihi (YYYY-AA-GG) */
  date: string;
  rates: TcmbRate[];
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false });

function perUnit(value: unknown, unit: Decimal): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  return new Decimal(value.trim()).div(unit).toDecimalPlaces(6).toFixed(6);
}

/** TCMB kur XML'ini çözer. 100 birim üzerinden verilen kurları (ör. JPY) 1 birime çevirir. */
export function parseTcmbXml(xml: string): TcmbBulletin {
  const doc = parser.parse(xml) as {
    Tarih_Date?: { Tarih?: string; Currency?: Record<string, unknown> | Record<string, unknown>[] };
  };
  const root = doc.Tarih_Date;
  const match = root?.Tarih?.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!root || !match) throw new Error("TCMB yanıtı anlaşılamadı");
  const list = Array.isArray(root.Currency) ? root.Currency : root.Currency ? [root.Currency] : [];

  const rates: TcmbRate[] = [];
  for (const c of list) {
    const code = String(c.CurrencyCode ?? c.Kod ?? "");
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const unit = new Decimal(String(c.Unit ?? "1").trim() || "1");
    const forexBuying = perUnit(c.ForexBuying, unit);
    const forexSelling = perUnit(c.ForexSelling, unit);
    if (!forexBuying || !forexSelling) continue;
    rates.push({
      currencyCode: code,
      forexBuying,
      forexSelling,
      banknoteBuying: perUnit(c.BanknoteBuying, unit),
      banknoteSelling: perUnit(c.BanknoteSelling, unit),
    });
  }
  return { date: `${match[3]}-${match[2]}-${match[1]}`, rates };
}

function bulletinUrl(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `https://www.tcmb.gov.tr/kurlar/${y}${m}/${d}${m}${y}.xml`;
}

function previousDay(isoDate: string): string {
  const t = new Date(`${isoDate}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

/**
 * Verilen tarihte ilan edilen bülteni getirir. O gün bülten yoksa (hafta sonu, tatil,
 * ya da 15:30'dan önce) geriye doğru en yakın bülteni bulur.
 */
export async function fetchTcmbBulletin(isoDate: string, fetchFn: typeof fetch = fetch): Promise<TcmbBulletin> {
  let day = isoDate;
  for (let i = 0; i < 10; i++) {
    const res = await fetchFn(bulletinUrl(day), { signal: AbortSignal.timeout(15000) });
    if (res.ok) return parseTcmbXml(await res.text());
    if (res.status !== 404) throw new Error(`TCMB'ye ulaşılamadı (HTTP ${res.status})`);
    day = previousDay(day);
  }
  throw new Error("Son 10 gün içinde TCMB kur bülteni bulunamadı");
}
