import { Decimal } from "decimal.js";
import { and, asc, count, eq, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { foldText } from "../../shared/format.ts";
import { accountSchema, accountTransactionSchema, isoDate, type AccountInput } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { accounts, accountTransactions, chequeMovements, currencies, users } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requirePermission } from "../lib/auth.ts";
import { AppError, parse } from "../lib/errors.ts";
import { ensureCurrency, resolveRate } from "../lib/exchange.ts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const idParam = z.object({ id: z.coerce.number().int().positive() });
const LIST_LIMIT = 500;

/** Borç artı, alacak eksi: artı bakiye carinin bize borçlu olduğunu gösterir. */
const signed = (direction: string, amount: string) => (direction === "B" ? new Decimal(amount) : new Decimal(amount).neg());

export const searchTextOf = (
  a: Pick<AccountInput, "code" | "name" | "contactName" | "taxNumber" | "phone" | "city">,
) =>
  foldText([a.code, a.name, a.contactName, a.taxNumber, a.phone, a.phone.replace(/\D/g, ""), a.city].join(" "));

export function accountRoutes(app: FastifyInstance, db: Db) {
  // ---- Cari kartlar ----
  app.get("/api/accounts", async (req) => {
    requirePermission(req, "cari.gor");
    const q = parse(
      z.object({
        search: z.string().max(200).default(""),
        type: z.enum(["", "MUSTERI", "TEDARIKCI"]).default(""),
        status: z.enum(["aktif", "pasif", "hepsi"]).default("aktif"),
        balance: z.enum(["", "borclu", "alacakli"]).default(""),
      }),
      req.query,
    );
    const words = foldText(q.search).split(/\s+/).filter(Boolean);
    const rows = await db
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        type: accounts.type,
        phone: accounts.phone,
        city: accounts.city,
        active: accounts.active,
      })
      .from(accounts)
      .where(
        and(
          q.status === "hepsi" ? undefined : eq(accounts.active, q.status === "aktif"),
          // Hem müşteri hem tedarikçi olanlar iki listede de görünür.
          q.type ? sql`${accounts.type} IN (${q.type}, 'HER_IKISI')` : undefined,
          ...words.map((w) => sql`strpos(${accounts.searchText}, ${w}) > 0`),
        ),
      );

    const balances = await balancesByAccount(db);
    const list = rows
      .map((r) => ({ ...r, balances: balances.get(r.id) ?? [] }))
      .filter((r) => {
        if (q.balance === "borclu") return r.balances.some((b) => !b.balance.startsWith("-"));
        if (q.balance === "alacakli") return r.balances.some((b) => b.balance.startsWith("-"));
        return true;
      })
      // Veritabanı Türkçe alfabe sırasını bilmediği için sıralama burada yapılır.
      .sort((a, b) => a.name.localeCompare(b.name, "tr") || a.id - b.id);

    const totals = new Map<string, { receivable: Decimal; payable: Decimal }>();
    for (const b of list.flatMap((r) => r.balances)) {
      const t = totals.get(b.currencyCode) ?? { receivable: new Decimal(0), payable: new Decimal(0) };
      const v = new Decimal(b.balance);
      if (v.isPositive()) t.receivable = t.receivable.plus(v);
      else t.payable = t.payable.minus(v);
      totals.set(b.currencyCode, t);
    }
    const order = await currencyOrder(db);
    return {
      total: list.length,
      accounts: list.slice(0, LIST_LIMIT),
      totals: [...totals]
        .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
        .map(([currencyCode, t]) => ({
          currencyCode,
          receivable: t.receivable.toFixed(2),
          payable: t.payable.toFixed(2),
        })),
    };
  });

  app.get("/api/accounts/:id", async (req) => {
    requirePermission(req, "cari.gor");
    const { id } = parse(idParam, req.params);
    const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
    if (!row) throw new AppError(404, "Cari hesap bulunamadı");
    const { searchText: _searchText, ...account } = row;
    return { ...account, balances: (await balancesByAccount(db, id)).get(id) ?? [] };
  });

  app.post("/api/accounts", async (req) => {
    const me = requirePermission(req, "cari.duzenle");
    const input = parse(accountSchema, req.body);
    await ensureCurrency(db, input.currencyCode);
    return db.transaction(async (tx) => {
      // Aynı anda eklenen iki cariye aynı kodun verilmesini engeller.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424244)`);
      const values = { ...input, code: input.code || (await nextCode(tx)) };
      await ensureCodeFree(tx, values.code);
      const [row] = await tx
        .insert(accounts)
        .values({ ...values, searchText: searchTextOf(values) })
        .returning({ id: accounts.id, code: accounts.code });
      await audit(tx, { userId: me.id, action: "ekle", entity: "cari", entityId: row!.id, details: values, ip: req.ip });
      return row;
    });
  });

  app.put("/api/accounts/:id", async (req) => {
    const me = requirePermission(req, "cari.duzenle");
    const { id } = parse(idParam, req.params);
    const input = parse(accountSchema, req.body);
    await ensureCurrency(db, input.currencyCode);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424244)`);
      const [current] = await tx.select().from(accounts).where(eq(accounts.id, id));
      if (!current) throw new AppError(404, "Cari hesap bulunamadı");
      const values = { ...input, code: input.code || current.code };
      await ensureCodeFree(tx, values.code, id);
      await tx
        .update(accounts)
        .set({ ...values, searchText: searchTextOf(values), updatedAt: new Date() })
        .where(eq(accounts.id, id));
      await audit(tx, { userId: me.id, action: "guncelle", entity: "cari", entityId: id, details: values, ip: req.ip });
    });
    return { ok: true };
  });

  app.delete("/api/accounts/:id", async (req) => {
    const me = requirePermission(req, "cari.duzenle");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(accounts).where(eq(accounts.id, id)).for("update");
      if (!current) throw new AppError(404, "Cari hesap bulunamadı");
      const [used] = await tx
        .select({ n: count() })
        .from(accountTransactions)
        .where(eq(accountTransactions.accountId, id));
      if ((used?.n ?? 0) > 0) {
        throw new AppError(400, "Hareketi olan cari silinemez. Kullanmayacaksanız kartını pasif yapabilirsiniz.");
      }
      await tx.delete(accounts).where(eq(accounts.id, id));
      await audit(tx, {
        userId: me.id,
        action: "sil",
        entity: "cari",
        entityId: id,
        details: { code: current.code, name: current.name },
        ip: req.ip,
      });
    });
    return { ok: true };
  });

  // ---- Ekstre ----
  app.get("/api/accounts/:id/statement", async (req) => {
    requirePermission(req, "cari.gor");
    const { id } = parse(idParam, req.params);
    const q = parse(
      z.object({ currency: z.string().regex(/^[A-Z]{3}$/), from: isoDate.optional(), to: isoDate.optional() }),
      req.query,
    );
    const rows = await db
      .select({
        id: accountTransactions.id,
        date: accountTransactions.date,
        kind: accountTransactions.kind,
        direction: accountTransactions.direction,
        amount: accountTransactions.amount,
        currencyCode: accountTransactions.currencyCode,
        exchangeRate: accountTransactions.exchangeRate,
        baseAmount: accountTransactions.baseAmount,
        documentNo: accountTransactions.documentNo,
        description: accountTransactions.description,
        invoiceId: accountTransactions.invoiceId,
        cashTransactionId: accountTransactions.cashTransactionId,
        chequeId: chequeMovements.chequeId,
        createdByName: users.fullName,
      })
      .from(accountTransactions)
      .leftJoin(chequeMovements, eq(chequeMovements.id, accountTransactions.chequeMovementId))
      .leftJoin(users, eq(users.id, accountTransactions.createdBy))
      .where(
        and(
          eq(accountTransactions.accountId, id),
          eq(accountTransactions.currencyCode, q.currency),
          q.to ? lte(accountTransactions.date, q.to) : undefined,
        ),
      )
      .orderBy(asc(accountTransactions.date), asc(accountTransactions.id));

    let balance = new Decimal(0);
    let opening = new Decimal(0);
    let debit = new Decimal(0);
    let credit = new Decimal(0);
    const lines = [];
    for (const row of rows) {
      balance = balance.plus(signed(row.direction, row.amount));
      // Başlangıç tarihinden önceki hareketler tek satırda "devir" olarak toplanır.
      if (q.from && row.date < q.from) {
        opening = balance;
        continue;
      }
      if (row.direction === "B") debit = debit.plus(row.amount);
      else credit = credit.plus(row.amount);
      lines.push({ ...row, balance: balance.toFixed(2) });
    }
    return {
      opening: opening.toFixed(2),
      debit: debit.toFixed(2),
      credit: credit.toFixed(2),
      closing: balance.toFixed(2),
      lines,
    };
  });

  // ---- Hareketler ----
  app.post("/api/accounts/:id/transactions", async (req) => {
    const me = requirePermission(req, "cari.hareket");
    const { id } = parse(idParam, req.params);
    const values = await transactionValues(db, req.body);
    return db.transaction(async (tx) => {
      const [account] = await tx.select().from(accounts).where(eq(accounts.id, id)).for("share");
      if (!account) throw new AppError(404, "Cari hesap bulunamadı");
      if (!account.active) throw new AppError(400, "Pasif cariye hareket girilemez");
      const [row] = await tx
        .insert(accountTransactions)
        .values({ ...values, accountId: id, createdBy: me.id })
        .returning({ id: accountTransactions.id });
      await audit(tx, {
        userId: me.id,
        action: "ekle",
        entity: "cari_hareket",
        entityId: row!.id,
        details: { cari: account.code, ...values },
        ip: req.ip,
      });
      return row;
    });
  });

  app.put("/api/account-transactions/:id", async (req) => {
    const me = requirePermission(req, "cari.hareket");
    const { id } = parse(idParam, req.params);
    const values = await transactionValues(db, req.body);
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(accountTransactions).where(eq(accountTransactions.id, id)).for("update");
      if (!current) throw new AppError(404, "Hareket bulunamadı");
      if (current.invoiceId) throw new AppError(400, "Faturadan gelen hareket buradan değiştirilemez; faturayı düzenleyin");
      if (current.cashTransactionId) throw new AppError(400, "Tahsilat ve ödemeler Kasa ve Banka bölümünden silinip yeniden girilir");
      if (current.chequeMovementId) throw new AppError(400, "Çek ve senet hareketleri Çek ve Senet bölümünden geri alınır");
      await tx
        .update(accountTransactions)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(accountTransactions.id, id));
      await audit(tx, {
        userId: me.id,
        action: "guncelle",
        entity: "cari_hareket",
        entityId: id,
        details: { eski: current, yeni: values },
        ip: req.ip,
      });
    });
    return { ok: true };
  });

  app.delete("/api/account-transactions/:id", async (req) => {
    const me = requirePermission(req, "cari.hareket");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const [row] = await tx.delete(accountTransactions).where(eq(accountTransactions.id, id)).returning();
      if (!row) throw new AppError(404, "Hareket bulunamadı");
      if (row.invoiceId) throw new AppError(400, "Faturadan gelen hareket buradan silinemez; faturayı iptal edin");
      if (row.cashTransactionId) throw new AppError(400, "Tahsilat ve ödemeler Kasa ve Banka bölümünden silinir");
      if (row.chequeMovementId) throw new AppError(400, "Çek ve senet hareketleri Çek ve Senet bölümünden geri alınır");
      await audit(tx, { userId: me.id, action: "sil", entity: "cari_hareket", entityId: id, details: row, ip: req.ip });
    });
    return { ok: true };
  });
}

/** Para birimlerinin ekranlardaki sırası (TL en başta). */
async function currencyOrder(db: Db) {
  const rows = await db.select({ code: currencies.code }).from(currencies).orderBy(asc(currencies.sortOrder));
  return rows.map((r) => r.code);
}

/** Her cari için sıfırdan farklı bakiyeler, para birimine göre ayrı ayrı. */
export async function balancesByAccount(db: Db, accountId?: number) {
  const balance = sql<string>`sum(CASE WHEN ${accountTransactions.direction} = 'B' THEN ${accountTransactions.amount} ELSE -${accountTransactions.amount} END)`;
  const rows = await db
    .select({ accountId: accountTransactions.accountId, currencyCode: accountTransactions.currencyCode, balance })
    .from(accountTransactions)
    .innerJoin(currencies, eq(currencies.code, accountTransactions.currencyCode))
    .where(accountId ? eq(accountTransactions.accountId, accountId) : undefined)
    .groupBy(accountTransactions.accountId, accountTransactions.currencyCode, currencies.sortOrder)
    .having(sql`${balance} <> 0`)
    .orderBy(asc(currencies.sortOrder));
  const map = new Map<number, { currencyCode: string; balance: string }[]>();
  for (const r of rows) {
    const list = map.get(r.accountId) ?? [];
    list.push({ currencyCode: r.currencyCode, balance: r.balance });
    map.set(r.accountId, list);
  }
  return map;
}

/** Otomatik kod: C0001, C0002, ... Elle verilmiş farklı biçimdeki kodlar dikkate alınmaz. */
async function nextCode(tx: Tx) {
  const result = await tx.execute<{ n: number }>(
    sql`SELECT coalesce(max(substr(code, 2)::int), 0) + 1 AS n FROM ${accounts} WHERE code ~ '^C[0-9]{4,8}$'`,
  );
  return `C${String(result.rows[0]!.n).padStart(4, "0")}`;
}

async function ensureCodeFree(tx: Tx, code: string, exceptId?: number) {
  const [row] = await tx.select({ id: accounts.id, name: accounts.name }).from(accounts).where(eq(accounts.code, code));
  if (row && row.id !== exceptId) {
    throw new AppError(409, "Bu cari kodu kullanılıyor", { code: `Bu kod "${row.name}" carisinde kullanılıyor` });
  }
}

/** İstekteki hareketi doğrular, kuru belirler ve TL karşılığını hesaplar. */
async function transactionValues(db: Db, body: unknown) {
  const input = parse(accountTransactionSchema, body);
  const exchangeRate = await resolveRate(db, input);
  const baseAmount = new Decimal(input.amount).times(exchangeRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (baseAmount.gte("1e15")) {
    throw new AppError(400, "Tutar çok büyük", { amount: "Tutar ya da kur çok büyük" });
  }
  return { ...input, exchangeRate, baseAmount: baseAmount.toFixed(2) };
}
