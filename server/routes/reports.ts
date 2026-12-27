import { Decimal } from "decimal.js";
import { and, asc, count, eq, gte, inArray, isNull, lte, max, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { InvoiceType } from "../../shared/invoice.ts";
import {
  balanceReport, incomeReport, salesReport, stockReport, vatReport, type IncomeReport, type ReportLine, type ReportProduct,
} from "../../shared/reports.ts";
import { isoDate } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { accounts, accountTransactions, cashTransactions, invoiceLines, invoices, products, stockMovements } from "../db/schema.ts";
import { requirePermission } from "../lib/auth.ts";
import { parse } from "../lib/errors.ts";
import { rateOn } from "../lib/exchange.ts";
import { signedSum } from "../lib/stock.ts";

const period = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to, { path: ["to"], message: "Bitiş tarihi başlangıçtan önce olamaz" });
type Period = z.infer<typeof period>;

/** Raporlar yalnızca okur; iptal edilen faturalar hiçbirine girmez. */
export function reportRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/reports/sales", async (req) => {
    requirePermission(req, "rapor.gor");
    return sales(db, parse(period, req.query));
  });

  app.get("/api/reports/vat", async (req) => {
    requirePermission(req, "rapor.gor");
    return vatReport(await linesIn(db, parse(period, req.query)));
  });

  app.get("/api/reports/income", async (req) => {
    requirePermission(req, "rapor.gor");
    const p = parse(period, req.query);
    const categories = await db
      .select({
        kind: cashTransactions.kind,
        category: cashTransactions.category,
        count: count(),
        total: sql<string>`sum(${cashTransactions.baseAmount})`,
      })
      .from(cashTransactions)
      .where(and(inArray(cashTransactions.kind, ["GELIR", "GIDER"]), gte(cashTransactions.date, p.from), lte(cashTransactions.date, p.to)))
      .groupBy(cashTransactions.kind, cashTransactions.category);
    return incomeReport((await sales(db, p)).total.profit, categories as IncomeReport["categories"]);
  });

  /** Seçilen günün sonundaki stok, birim maliyetle. */
  app.get("/api/reports/stock", async (req) => {
    requirePermission(req, "rapor.gor");
    const { to } = parse(z.object({ to: isoDate }), req.query);
    const stocks = await db
      .select({ productId: stockMovements.productId, quantity: signedSum })
      .from(stockMovements)
      .where(lte(stockMovements.date, to))
      .groupBy(stockMovements.productId);
    return stockReport(stocks, await productsWithCost(db, to));
  });

  /** Seçilen günün sonundaki cari bakiyeler. */
  app.get("/api/reports/balances", async (req) => {
    requirePermission(req, "rapor.gor");
    const { to } = parse(z.object({ to: isoDate }), req.query);
    const balance = sql<string>`sum(CASE WHEN ${accountTransactions.direction} = 'B' THEN ${accountTransactions.amount} ELSE -${accountTransactions.amount} END)`;
    const rows = await db
      .select({
        accountId: accounts.id,
        code: accounts.code,
        name: accounts.name,
        currencyCode: accountTransactions.currencyCode,
        balance,
        lastDate: max(accountTransactions.date),
      })
      .from(accountTransactions)
      .innerJoin(accounts, eq(accounts.id, accountTransactions.accountId))
      .where(lte(accountTransactions.date, to))
      .groupBy(accounts.id, accountTransactions.currencyCode)
      .having(sql`${balance} <> 0`);
    return balanceReport(rows.map((r) => ({ ...r, lastDate: r.lastDate! })));
  });
}

async function sales(db: Db, p: Period) {
  return salesReport(await linesIn(db, p), await productsWithCost(db, p.to));
}

/** Dönemin geçerli fatura satırları; dövizli tutarlar faturanın kuruyla TL'ye çevrilir. */
async function linesIn(db: Db, p: Period): Promise<ReportLine[]> {
  const rows = await db
    .select({
      invoiceId: invoices.id,
      date: invoices.date,
      type: invoices.type,
      productId: invoiceLines.productId,
      quantity: invoiceLines.quantity,
      net: sql<string>`round(${invoiceLines.netAmount} * ${invoices.exchangeRate}, 2)`,
      vat: sql<string>`round(${invoiceLines.vatAmount} * ${invoices.exchangeRate}, 2)`,
      vatRate: invoiceLines.vatRate,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(and(isNull(invoices.cancelledAt), gte(invoices.date, p.from), lte(invoices.date, p.to)))
    .orderBy(asc(invoiceLines.id));
  return rows.map((r) => ({ ...r, type: r.type as InvoiceType }));
}

/**
 * Birim maliyet: o güne kadarki alış faturalarının ağırlıklı ortalaması; hiç alış yoksa karttaki alış fiyatı.
 * İkisi de yoksa ürünün maliyeti bilinmiyor sayılır; hizmetlerde sıfırdır.
 */
async function productsWithCost(db: Db, to: string): Promise<ReportProduct[]> {
  const averages = await db
    .select({
      productId: invoiceLines.productId,
      cost: sql<string>`sum(${invoiceLines.netAmount} * ${invoices.exchangeRate}) / sum(${invoiceLines.quantity})`,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(and(eq(invoices.type, "ALIS"), isNull(invoices.cancelledAt), lte(invoices.date, to)))
    .groupBy(invoiceLines.productId);
  const average = new Map(averages.map((a) => [a.productId, a.cost]));
  const cards = await db.select().from(products);
  const rates = new Map<string, string | null>();
  for (const c of new Set(cards.map((p) => p.purchaseCurrency))) rates.set(c, await rateOn(db, c, to));
  return cards.map((p) => {
    const rate = rates.get(p.purchaseCurrency);
    const card = Number(p.purchasePrice) > 0 && rate ? new Decimal(p.purchasePrice).times(rate).toFixed(4) : null;
    const known = average.has(p.id) ? new Decimal(average.get(p.id)!).toFixed(4) : card;
    return { id: p.id, code: p.code, name: p.name, unit: p.unit, unitCost: known ?? (p.type === "HIZMET" ? "0" : null) };
  });
}
