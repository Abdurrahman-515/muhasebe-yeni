import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isoDate, manualRateSchema } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { currencies, exchangeRates, settings } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requirePermission, requireUser } from "../lib/auth.ts";
import { todayInTurkey } from "../lib/dates.ts";
import { AppError, parse } from "../lib/errors.ts";
import { fetchTcmbBulletin, type TcmbBulletin } from "../lib/tcmb.ts";

const LAST_FETCH_KEY = "tcmb.son_cekim";

/**
 * TCMB bültenini veritabanına yazar. Elle girilmiş kurların üzerine yazmaz.
 * Programda tanımlı (aktif ya da pasif) tüm dövizler için kayıt tutulur.
 */
export async function saveBulletin(db: Db, bulletin: TcmbBulletin, userId: number | null) {
  const known = new Set((await db.select({ code: currencies.code }).from(currencies)).map((c) => c.code));
  const rows = bulletin.rates
    .filter((r) => known.has(r.currencyCode))
    .map((r) => ({ ...r, date: bulletin.date, source: "TCMB", updatedBy: userId, updatedAt: new Date() }));
  if (rows.length === 0) return 0;
  await db
    .insert(exchangeRates)
    .values(rows)
    .onConflictDoUpdate({
      target: [exchangeRates.currencyCode, exchangeRates.date],
      set: {
        forexBuying: sql`excluded.forex_buying`,
        forexSelling: sql`excluded.forex_selling`,
        banknoteBuying: sql`excluded.banknote_buying`,
        banknoteSelling: sql`excluded.banknote_selling`,
        updatedBy: sql`excluded.updated_by`,
        updatedAt: sql`excluded.updated_at`,
      },
      setWhere: sql`${exchangeRates.source} = 'TCMB'`,
    });
  return rows.length;
}

export async function fetchAndSave(db: Db, date: string, userId: number | null) {
  try {
    const bulletin = await fetchTcmbBulletin(date);
    const count = await saveBulletin(db, bulletin, userId);
    await recordFetch(db, { ok: true, at: new Date().toISOString(), bulletinDate: bulletin.date });
    return { bulletinDate: bulletin.date, count };
  } catch (err) {
    const message =
      err instanceof Error && err.name !== "TypeError" && err.name !== "TimeoutError"
        ? err.message
        : "TCMB'ye bağlanılamadı. İnternet bağlantısını kontrol edin.";
    await recordFetch(db, { ok: false, at: new Date().toISOString(), error: message });
    throw new AppError(502, message);
  }
}

async function recordFetch(db: Db, value: Record<string, unknown>) {
  await db
    .insert(settings)
    .values({ key: LAST_FETCH_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

export function rateRoutes(app: FastifyInstance, db: Db) {
  // Para birimi listesi tüm işlem ekranlarında gerekir; kur görme yetkisi aranmaz.
  app.get("/api/currencies", async (req) => {
    requireUser(req);
    return db.select().from(currencies).orderBy(asc(currencies.sortOrder));
  });

  app.put("/api/currencies/:code", async (req) => {
    const me = requirePermission(req, "kur.duzenle");
    const { code } = parse(z.object({ code: z.string().regex(/^[A-Z]{3}$/) }), req.params);
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    if (code === "TRY") throw new AppError(400, "TL kapatılamaz");
    const [row] = await db.update(currencies).set({ active }).where(eq(currencies.code, code)).returning();
    if (!row) throw new AppError(404, "Döviz bulunamadı");
    await audit(db, { userId: me.id, action: "guncelle", entity: "doviz", entityId: code, details: { active }, ip: req.ip });
    return row;
  });

  /** Verilen tarihte geçerli kurlar: her döviz için o tarihe kadarki en son kur. */
  app.get("/api/rates", async (req) => {
    requirePermission(req, "kur.gor");
    const { date } = parse(z.object({ date: isoDate.optional() }), req.query);
    const day = date ?? todayInTurkey();
    const result = await db.execute<{
      code: string;
      name: string;
      symbol: string;
      id: number | null;
      date: string | null;
      forex_buying: string | null;
      forex_selling: string | null;
      banknote_buying: string | null;
      banknote_selling: string | null;
      source: string | null;
    }>(sql`
      SELECT c.code, c.name, c.symbol, r.id, r.date, r.forex_buying, r.forex_selling,
             r.banknote_buying, r.banknote_selling, r.source
      FROM ${currencies} c
      LEFT JOIN LATERAL (
        SELECT * FROM ${exchangeRates} er
        WHERE er.currency_code = c.code AND er.date <= ${day}
        ORDER BY er.date DESC LIMIT 1
      ) r ON true
      WHERE c.active AND c.code <> 'TRY'
      ORDER BY c.sort_order`);
    const [last] = await db.select().from(settings).where(eq(settings.key, LAST_FETCH_KEY));
    return {
      date: day,
      lastFetch: last?.value ?? null,
      rates: result.rows.map((r) => ({
        currencyCode: r.code,
        name: r.name,
        symbol: r.symbol,
        id: r.id,
        rateDate: r.date,
        forexBuying: r.forex_buying,
        forexSelling: r.forex_selling,
        banknoteBuying: r.banknote_buying,
        banknoteSelling: r.banknote_selling,
        source: r.source,
      })),
    };
  });

  app.get("/api/rates/history", async (req) => {
    requirePermission(req, "kur.gor");
    const q = parse(
      z.object({ currency: z.string().regex(/^[A-Z]{3}$/), from: isoDate, to: isoDate }),
      req.query,
    );
    return db
      .select()
      .from(exchangeRates)
      .where(
        and(eq(exchangeRates.currencyCode, q.currency), gte(exchangeRates.date, q.from), lte(exchangeRates.date, q.to)),
      )
      .orderBy(desc(exchangeRates.date))
      .limit(400);
  });

  app.post("/api/rates/fetch", async (req) => {
    const me = requirePermission(req, "kur.duzenle");
    const { date } = parse(z.object({ date: isoDate.optional() }), req.body ?? {});
    const day = date ?? todayInTurkey();
    if (day > todayInTurkey()) throw new AppError(400, "İleri tarihli kur çekilemez");
    const result = await fetchAndSave(db, day, me.id);
    await audit(db, { userId: me.id, action: "tcmb_cek", entity: "kur", details: result, ip: req.ip });
    return result;
  });

  app.put("/api/rates", async (req) => {
    const me = requirePermission(req, "kur.duzenle");
    const input = parse(manualRateSchema, req.body);
    if (input.currencyCode === "TRY") throw new AppError(400, "TL için kur girilmez");
    const [cur] = await db.select().from(currencies).where(eq(currencies.code, input.currencyCode));
    if (!cur) throw new AppError(404, "Döviz bulunamadı");
    if (Number(input.forexSelling) < Number(input.forexBuying)) {
      throw new AppError(400, "Satış kuru alış kurundan küçük olamaz", { forexSelling: "Alış kurundan küçük olamaz" });
    }
    const values = {
      forexBuying: input.forexBuying,
      forexSelling: input.forexSelling,
      banknoteBuying: null,
      banknoteSelling: null,
      source: "MANUEL",
      updatedBy: me.id,
      updatedAt: new Date(),
    };
    await db
      .insert(exchangeRates)
      .values({ currencyCode: input.currencyCode, date: input.date, ...values })
      .onConflictDoUpdate({ target: [exchangeRates.currencyCode, exchangeRates.date], set: values });
    await audit(db, { userId: me.id, action: "elle_kur", entity: "kur", entityId: input.currencyCode, details: input, ip: req.ip });
    return { ok: true };
  });

  app.delete("/api/rates/:id", async (req) => {
    const me = requirePermission(req, "kur.duzenle");
    const { id } = parse(z.object({ id: z.coerce.number().int().positive() }), req.params);
    const [row] = await db.delete(exchangeRates).where(eq(exchangeRates.id, id)).returning();
    if (!row) throw new AppError(404, "Kur bulunamadı");
    await audit(db, { userId: me.id, action: "sil", entity: "kur", entityId: id, details: row, ip: req.ip });
    return { ok: true };
  });
}
