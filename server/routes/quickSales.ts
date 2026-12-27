import { Decimal } from "decimal.js";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { formatAmount, todayIso } from "../../shared/format.ts";
import { quickSaleSchema } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { accounts, accountTransactions, cashAccounts, cashTransactions, company, invoices } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requirePermission } from "../lib/auth.ts";
import { lockCashAccounts } from "../lib/cash.ts";
import { AppError, parse } from "../lib/errors.ts";
import type { Tx } from "../lib/stock.ts";
import { searchTextOf } from "./accounts.ts";
import { nextNumber, prepare, writeEffects } from "./invoices.ts";

const RETAIL_CODE = "PERAKENDE";
const RECENT_LIMIT = 10;

/** Hızlı satış: satış faturası ile tahsilatı tek işlemde yazar. */
export function quickSaleRoutes(app: FastifyInstance, db: Db) {
  /** Bugünün toplamları ve en son satışlar (en yeni en üstte). */
  app.get("/api/quick-sales/today", async (req) => {
    requirePermission(req, "satis.hizli");
    const today = and(eq(invoices.quickSale, true), eq(invoices.date, todayIso()));
    const valid = and(today, isNull(invoices.cancelledAt));
    const [sum] = await db
      .select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${invoices.grandTotal}), 0)` })
      .from(invoices)
      .where(valid);
    const payments = await db
      .select({ name: cashAccounts.name, total: sql<string>`sum(${cashTransactions.amount})` })
      .from(cashTransactions)
      .innerJoin(invoices, eq(invoices.id, cashTransactions.invoiceId))
      .innerJoin(cashAccounts, eq(cashAccounts.id, cashTransactions.cashAccountId))
      .where(valid)
      .groupBy(cashAccounts.id)
      .orderBy(desc(cashAccounts.type), cashAccounts.id);
    const paid = payments.reduce((s, p) => s.plus(p.total), new Decimal(0));
    const sales = await db
      .select({
        id: invoices.id,
        number: invoices.number,
        createdAt: invoices.createdAt,
        accountName: accounts.name,
        grandTotal: invoices.grandTotal,
        cancelled: sql<boolean>`${invoices.cancelledAt} IS NOT NULL`,
      })
      .from(invoices)
      .innerJoin(accounts, eq(accounts.id, invoices.accountId))
      .where(today)
      .orderBy(desc(invoices.id))
      .limit(RECENT_LIMIT);
    return { count: sum!.count, total: sum!.total, payments, credit: new Decimal(sum!.total).minus(paid).toFixed(2), sales };
  });

  app.post("/api/quick-sales", async (req) => {
    const me = requirePermission(req, "satis.hizli");
    const input = parse(quickSaleSchema, req.body);
    const date = todayIso();
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424247)`);
      const number = await nextNumber(tx, "SATIS", date);
      const accountId = input.accountId ?? (await retailAccount(tx));
      const { header, lines } = await prepare(tx, {
        type: "SATIS", number, accountId, warehouseId: input.warehouseId, date, dueDate: "", currencyCode: "TRY",
        exchangeRate: "1", vatIncluded: true, notes: input.notes, lines: input.lines,
      });

      const total = new Decimal(header.grandTotal);
      const paid = input.payments.reduce((s, p) => s.plus(p.amount), new Decimal(0));
      if (paid.gt(total)) throw new AppError(400, `Ödeme, satış tutarından (${formatAmount(header.grandTotal)} TL) fazla olamaz`);
      const credit = total.minus(paid);
      if (credit.gt(0) && !input.accountId) {
        throw new AppError(400, `Kalan ${formatAmount(credit.toFixed(2))} TL veresiye yazılacak; bunun için cari seçin`, { accountId: "Cari seçin" });
      }

      const [invoice] = await tx.insert(invoices).values({ ...header, quickSale: true, createdBy: me.id }).returning();
      await writeEffects(tx, invoice!, lines, me.id);

      const cash = input.payments.length ? await lockCashAccounts(tx, input.payments.map((p) => p.cashAccountId)) : [];
      const payments = [];
      for (const p of input.payments) {
        const account = cash.find((c) => c.id === p.cashAccountId)!;
        if (!account.active || account.currencyCode !== "TRY") throw new AppError(400, "Ödeme için aktif bir TL hesabı seçin");
        const amount = new Decimal(p.amount).toFixed(2);
        const common = {
          date, kind: "TAHSILAT", accountId, amount, exchangeRate: "1", baseAmount: amount, documentNo: number, description: "", createdBy: me.id,
        };
        const [row] = await tx
          .insert(cashTransactions)
          .values({ ...common, cashAccountId: account.id, direction: "G", invoiceId: invoice!.id })
          .returning({ id: cashTransactions.id });
        await tx.insert(accountTransactions).values({ ...common, currencyCode: "TRY", direction: "A", cashTransactionId: row!.id });
        payments.push({ name: account.name, amount });
      }
      await audit(tx, {
        userId: me.id, action: "ekle", entity: "fatura", entityId: invoice!.id,
        details: { hizliSatis: true, ...header, satirlar: lines, odemeler: payments }, ip: req.ip,
      });

      const [firm] = await tx.select().from(company).where(eq(company.id, 1));
      const [account] = await tx.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId));
      // Fişe basılacak bilgiler
      return {
        id: invoice!.id,
        number,
        createdAt: invoice!.createdAt,
        company: firm ? { name: firm.title || firm.name, phone: firm.phone } : null,
        accountName: input.accountId ? account!.name : null,
        lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, totalAmount: l.totalAmount })),
        discountTotal: header.discountTotal,
        vatTotal: header.vatTotal,
        grandTotal: header.grandTotal,
        payments,
        credit: credit.toFixed(2),
      };
    });
  });
}

/** Cari seçilmeyen satışların işlendiği hazır kart; ilk satışta açılır. */
async function retailAccount(tx: Tx) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(424244)`);
  const [found] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, RETAIL_CODE));
  if (found) return found.id;
  const values = { code: RETAIL_CODE, name: "Perakende Müşteri", type: "MUSTERI", notes: "Hızlı satışta cari seçilmediğinde kullanılır." };
  const blank = { contactName: "", taxNumber: "", phone: "", city: "" };
  const [row] = await tx
    .insert(accounts)
    .values({ ...values, searchText: searchTextOf({ ...blank, ...values }) })
    .returning({ id: accounts.id });
  return row!.id;
}
