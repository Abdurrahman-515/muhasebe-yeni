import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import { and, asc, count, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { formatAmount } from "../../shared/format.ts";
import { cashAccountSchema, cashTransactionSchema, isoDate } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { accounts, accountTransactions, cashAccounts, cashTransactions, users } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requireAnyPermission, requirePermission } from "../lib/auth.ts";
import { AppError, parse } from "../lib/errors.ts";
import { ensureCurrency, rateOn, resolveRate } from "../lib/exchange.ts";
import type { Tx } from "../lib/stock.ts";

const idParam = z.object({ id: z.coerce.number().int().positive() });
const LIST_LIMIT = 500;

const signedSum = sql<string>`coalesce(sum(CASE WHEN ${cashTransactions.direction} = 'G' THEN ${cashTransactions.amount} ELSE -${cashTransactions.amount} END), 0)`;

export function cashRoutes(app: FastifyInstance, db: Db) {
  // ---- Hesaplar ----
  app.get("/api/cash-accounts", async (req) => {
    requireAnyPermission(req, ["kasa.gor", "kasa.hareket", "kasa.yonet"]);
    return db
      .select({
        id: cashAccounts.id,
        name: cashAccounts.name,
        type: cashAccounts.type,
        currencyCode: cashAccounts.currencyCode,
        bankName: cashAccounts.bankName,
        iban: cashAccounts.iban,
        active: cashAccounts.active,
        balance: signedSum,
      })
      .from(cashAccounts)
      .leftJoin(cashTransactions, eq(cashTransactions.cashAccountId, cashAccounts.id))
      .groupBy(cashAccounts.id)
      .orderBy(desc(cashAccounts.type), asc(cashAccounts.id));
  });

  app.post("/api/cash-accounts", async (req) => {
    const me = requirePermission(req, "kasa.yonet");
    const input = parse(cashAccountSchema, req.body);
    await ensureCurrency(db, input.currencyCode);
    const [row] = await db.insert(cashAccounts).values(input).returning({ id: cashAccounts.id });
    await audit(db, { userId: me.id, action: "ekle", entity: "kasa", entityId: row!.id, details: input, ip: req.ip });
    return row;
  });

  app.put("/api/cash-accounts/:id", async (req) => {
    const me = requirePermission(req, "kasa.yonet");
    const { id } = parse(idParam, req.params);
    const input = parse(cashAccountSchema, req.body);
    await ensureCurrency(db, input.currencyCode);
    await db.transaction(async (tx) => {
      const current = (await lockCashAccounts(tx, [id]))[0]!;
      const changed = current.currencyCode !== input.currencyCode ? "currencyCode" : current.type !== input.type ? "type" : null;
      if (changed && (await transactionCount(tx, id)) > 0) {
        throw new AppError(400, "Hareketi olan hesabın türü ve para birimi değiştirilemez", { [changed]: "Değiştirilemez" });
      }
      if (current.active && !input.active && !(await balanceOf(tx, id)).isZero()) {
        throw new AppError(400, "Bakiyesi olan hesap pasif yapılamaz. Önce bakiyeyi başka hesaba aktarın.");
      }
      await tx.update(cashAccounts).set(input).where(eq(cashAccounts.id, id));
      await audit(tx, { userId: me.id, action: "guncelle", entity: "kasa", entityId: id, details: input, ip: req.ip });
    });
    return { ok: true };
  });

  app.delete("/api/cash-accounts/:id", async (req) => {
    const me = requirePermission(req, "kasa.yonet");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const current = (await lockCashAccounts(tx, [id]))[0]!;
      if ((await transactionCount(tx, id)) > 0) {
        throw new AppError(400, "Hareketi olan hesap silinemez; bakiyesi sıfırsa pasif yapabilirsiniz.");
      }
      await tx.delete(cashAccounts).where(eq(cashAccounts.id, id));
      await audit(tx, { userId: me.id, action: "sil", entity: "kasa", entityId: id, details: { name: current.name }, ip: req.ip });
    });
    return { ok: true };
  });

  // ---- Hareketler ----
  /** En yeni hareket en üstte. Tek hesap seçilirse devir, toplamlar ve yürüyen bakiye de gelir. */
  app.get("/api/cash-transactions", async (req) => {
    requirePermission(req, "kasa.gor");
    const q = parse(
      z.object({
        cashAccount: z.union([z.literal(""), z.coerce.number().int().positive()]).default(""),
        from: z.union([z.literal(""), isoDate]).default(""),
        to: z.union([z.literal(""), isoDate]).default(""),
      }),
      req.query,
    );
    const select = db
      .select({
        id: cashTransactions.id,
        date: cashTransactions.date,
        kind: cashTransactions.kind,
        direction: cashTransactions.direction,
        amount: cashTransactions.amount,
        currencyCode: cashAccounts.currencyCode,
        cashAccountId: cashTransactions.cashAccountId,
        cashAccountName: cashAccounts.name,
        accountId: cashTransactions.accountId,
        accountName: accounts.name,
        category: cashTransactions.category,
        documentNo: cashTransactions.documentNo,
        description: cashTransactions.description,
        createdByName: users.fullName,
      })
      .from(cashTransactions)
      .innerJoin(cashAccounts, eq(cashAccounts.id, cashTransactions.cashAccountId))
      .leftJoin(accounts, eq(accounts.id, cashTransactions.accountId))
      .leftJoin(users, eq(users.id, cashTransactions.createdBy));
    const until = q.to ? lte(cashTransactions.date, q.to) : undefined;

    if (!q.cashAccount) {
      const lines = await select
        .where(and(until, q.from ? gte(cashTransactions.date, q.from) : undefined))
        .orderBy(desc(cashTransactions.date), desc(cashTransactions.id))
        .limit(LIST_LIMIT);
      return { summary: null, lines: lines.map((l) => ({ ...l, balance: null })) };
    }

    const rows = await select
      .where(and(eq(cashTransactions.cashAccountId, q.cashAccount), until))
      .orderBy(asc(cashTransactions.date), asc(cashTransactions.id));
    let balance = new Decimal(0);
    let opening = new Decimal(0);
    let incoming = new Decimal(0);
    let outgoing = new Decimal(0);
    const lines = [];
    for (const row of rows) {
      balance = row.direction === "G" ? balance.plus(row.amount) : balance.minus(row.amount);
      if (q.from && row.date < q.from) {
        opening = balance;
        continue;
      }
      if (row.direction === "G") incoming = incoming.plus(row.amount);
      else outgoing = outgoing.plus(row.amount);
      lines.push({ ...row, balance: balance.toFixed(2) });
    }
    return {
      summary: {
        opening: opening.toFixed(2),
        incoming: incoming.toFixed(2),
        outgoing: outgoing.toFixed(2),
        closing: balance.toFixed(2),
      },
      lines: lines.reverse(),
    };
  });

  /** Daha önce kullanılmış gelir/gider kategorileri (öneri listesi için). */
  app.get("/api/cash-categories", async (req) => {
    requirePermission(req, "kasa.hareket");
    const rows = await db
      .selectDistinct({ kind: cashTransactions.kind, category: cashTransactions.category })
      .from(cashTransactions)
      .where(ne(cashTransactions.category, ""));
    return rows.sort((a, b) => a.category.localeCompare(b.category, "tr"));
  });

  app.post("/api/cash-transactions", async (req) => {
    const me = requirePermission(req, "kasa.hareket");
    const input = parse(cashTransactionSchema, req.body);
    const { kind, date, amount } = input;
    const isTransfer = kind === "TRANSFER";
    const withAccount = kind === "TAHSILAT" || kind === "ODEME";
    const direction = kind === "ODEME" || kind === "GIDER" || isTransfer ? "C" : "G";

    return db.transaction(async (tx) => {
      const ids = isTransfer ? [input.cashAccountId, input.toCashAccountId!] : [input.cashAccountId];
      const locked = await lockCashAccounts(tx, ids);
      const own = locked.find((a) => a.id === input.cashAccountId)!;
      const target = locked.find((a) => a.id === input.toCashAccountId);
      for (const a of locked) {
        const field = a === own ? "cashAccountId" : "toCashAccountId";
        if (!a.active) throw new AppError(400, "Pasif hesaba hareket girilemez", { [field]: "Aktif bir hesap seçin" });
      }

      const exchangeRate = await resolveRate(tx, { ...input, currencyCode: own.currencyCode });
      const baseAmount = new Decimal(amount).times(exchangeRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (baseAmount.gte("1e15")) throw new AppError(400, "Tutar çok büyük", { amount: "Tutar ya da kur çok büyük" });
      const from = { currency: own.currencyCode, amount, exchangeRate, baseAmount: baseAmount.toFixed(2) };

      const common = { date, kind, documentNo: input.documentNo, description: input.description, createdBy: me.id };
      const transferId = isTransfer ? randomUUID() : null;
      const [row] = await tx
        .insert(cashTransactions)
        .values({
          ...common,
          cashAccountId: own.id,
          direction,
          amount,
          exchangeRate,
          baseAmount: from.baseAmount,
          accountId: withAccount ? input.accountId : null,
          category: kind === "GELIR" || kind === "GIDER" ? input.category : "",
          transferId,
        })
        .returning({ id: cashTransactions.id });

      if (isTransfer) {
        const { currencyCode: _currency, ...other } = await otherSide(tx, from, target!.currencyCode, input.otherAmount, date);
        await tx.insert(cashTransactions).values({ ...common, ...other, cashAccountId: target!.id, direction: "G", transferId });
      }
      if (withAccount) {
        const [account] = await tx.select().from(accounts).where(eq(accounts.id, input.accountId!)).for("share");
        if (!account?.active) throw new AppError(400, "Seçilen cari kullanılamıyor", { accountId: "Aktif bir cari seçin" });
        const currency = input.accountCurrency || own.currencyCode;
        await ensureCurrency(tx, currency);
        await tx.insert(accountTransactions).values({
          ...common,
          ...(await otherSide(tx, from, currency, input.otherAmount, date)),
          accountId: account.id,
          // Tahsilat carinin borcunu azaltır (alacak), ödeme bizim borcumuzu azaltır (borç).
          direction: kind === "TAHSILAT" ? "A" : "B",
          cashTransactionId: row!.id,
        });
      }
      if (direction === "C") await ensureNotNegative(tx, own, amount);
      await audit(tx, {
        userId: me.id,
        action: "ekle",
        entity: "kasa_hareket",
        entityId: row!.id,
        details: { hesap: own.name, ...input, exchangeRate },
        ip: req.ip,
      });
      return row;
    });
  });

  app.delete("/api/cash-transactions/:id", async (req) => {
    const me = requirePermission(req, "kasa.hareket");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const [found] = await tx.select().from(cashTransactions).where(eq(cashTransactions.id, id));
      if (!found) throw new AppError(404, "Hareket bulunamadı");
      // Transferin iki satırı birlikte silinir.
      const same = found.transferId ? eq(cashTransactions.transferId, found.transferId) : eq(cashTransactions.id, id);
      const affected = await tx.select({ id: cashTransactions.cashAccountId }).from(cashTransactions).where(same);
      const locked = await lockCashAccounts(tx, affected.map((a) => a.id));
      await tx.delete(accountTransactions).where(eq(accountTransactions.cashTransactionId, id));
      const removed = await tx.delete(cashTransactions).where(same).returning();
      if (removed.length === 0) throw new AppError(404, "Hareket bulunamadı");
      for (const r of removed.filter((r) => r.direction === "G")) {
        const account = locked.find((a) => a.id === r.cashAccountId)!;
        if (account.type === "KASA" && (await balanceOf(tx, account.id)).isNegative()) {
          throw new AppError(400, `Bu giriş silinirse "${account.name}" eksiye düşer. Önce sonraki çıkışları silin.`);
        }
      }
      await audit(tx, { userId: me.id, action: "sil", entity: "kasa_hareket", entityId: id, details: removed, ip: req.ip });
    });
    return { ok: true };
  });
}

/** Hesapları hep aynı sırayla kilitler; bakiye denetimi sırasında başka hareket giremez. */
async function lockCashAccounts(tx: Tx, ids: number[]) {
  const unique = [...new Set(ids)];
  const rows = await tx.select().from(cashAccounts).where(inArray(cashAccounts.id, unique)).orderBy(asc(cashAccounts.id)).for("update");
  if (rows.length !== unique.length) throw new AppError(404, "Kasa ya da banka hesabı bulunamadı");
  return rows;
}

async function transactionCount(tx: Tx, id: number) {
  const [row] = await tx.select({ n: count() }).from(cashTransactions).where(eq(cashTransactions.cashAccountId, id));
  return row?.n ?? 0;
}

async function balanceOf(tx: Tx, id: number) {
  const [row] = await tx.select({ balance: signedSum }).from(cashTransactions).where(eq(cashTransactions.cashAccountId, id));
  return new Decimal(row?.balance ?? 0);
}

/** Kasada olmayan para çıkamaz. Banka hesabı (kredili mevduat vb. nedeniyle) eksiye düşebilir. */
async function ensureNotNegative(tx: Tx, account: typeof cashAccounts.$inferSelect, taken: string) {
  if (account.type !== "KASA") return;
  const left = await balanceOf(tx, account.id);
  if (left.isNegative()) {
    throw new AppError(400, "Kasada yeterli para yok", { amount: `Kasada ${formatAmount(left.plus(taken).toFixed(2))} var` });
  }
}

/**
 * İşlemin karşı tarafındaki (cari ya da transferin gittiği hesap) tutarı belirler.
 * Para birimi aynıysa tutar aynıdır; farklıysa yazılan tutar, yazılmamışsa günün kuruyla hesaplanan tutar kullanılır.
 */
async function otherSide(
  tx: Tx,
  from: { currency: string; amount: string; exchangeRate: string; baseAmount: string },
  currency: string,
  typed: string,
  date: string,
) {
  if (currency === from.currency) {
    return { currencyCode: currency, amount: from.amount, exchangeRate: from.exchangeRate, baseAmount: from.baseAmount };
  }
  let amount = new Decimal(typed);
  if (amount.isZero()) {
    const rate = await rateOn(tx, currency, date);
    if (!rate) throw new AppError(400, "Bu tarih için kayıtlı kur yok", { otherAmount: "Kayıtlı kur yok, tutarı elle girin" });
    amount = new Decimal(from.baseAmount).div(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  if (amount.isZero()) throw new AppError(400, "Tutar çok küçük", { otherAmount: "Karşılığı 0 çıkıyor, tutarı elle girin" });
  if (currency === "TRY") return { currencyCode: currency, amount: amount.toFixed(2), exchangeRate: "1", baseAmount: amount.toFixed(2) };
  return {
    currencyCode: currency,
    amount: amount.toFixed(2),
    exchangeRate: Decimal.max(new Decimal(from.baseAmount).div(amount), "0.000001").toFixed(6),
    baseAmount: from.baseAmount,
  };
}
