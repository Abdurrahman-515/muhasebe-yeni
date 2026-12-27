import { and, desc, eq, lte } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { currencies, exchangeRates } from "../db/schema.ts";
import { AppError } from "./errors.ts";

/** Veritabanı ya da açık işlem (transaction) */
type Reader = Pick<Db, "select">;

export async function ensureCurrency(db: Reader, code: string) {
  const [row] = await db.select({ code: currencies.code }).from(currencies).where(eq(currencies.code, code));
  if (!row) throw new AppError(400, "Para birimi bulunamadı", { currencyCode: "Para birimi bulunamadı" });
}

/** Verilen tarihte geçerli döviz alış kuru (o güne kadarki en son kur); yoksa null. */
export async function rateOn(db: Reader, currency: string, date: string): Promise<string | null> {
  if (currency === "TRY") return "1";
  const [rate] = await db
    .select({ value: exchangeRates.forexBuying })
    .from(exchangeRates)
    .where(and(eq(exchangeRates.currencyCode, currency), lte(exchangeRates.date, date)))
    .orderBy(desc(exchangeRates.date))
    .limit(1);
  return rate?.value ?? null;
}

/** İşlemin kuru: TL için 1, elle girilmişse o, girilmemişse günün kuru. */
export async function resolveRate(db: Reader, input: { currencyCode: string; exchangeRate: string; date: string }) {
  await ensureCurrency(db, input.currencyCode);
  if (input.currencyCode !== "TRY" && input.exchangeRate) return input.exchangeRate;
  const rate = await rateOn(db, input.currencyCode, input.date);
  if (!rate) throw new AppError(400, "Bu tarih için kayıtlı kur yok", { exchangeRate: "Kayıtlı kur yok, kuru elle girin" });
  return rate;
}
