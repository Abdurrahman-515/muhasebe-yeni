import { Decimal } from "decimal.js";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { foldText, formatQuantity } from "../../shared/format.ts";
import { convertVat, INVOICE_TYPES, lineAmounts, sumAmounts, type InvoiceType } from "../../shared/invoice.ts";
import { invoiceSchema, isoDate, type InvoiceInput } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import {
  accounts,
  accountTransactions,
  cashAccounts,
  cashTransactions,
  company,
  invoiceLines,
  invoices,
  products,
  stockMovements,
  users,
  warehouses,
} from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requireAnyPermission, requirePermission } from "../lib/auth.ts";
import { ensureRemovable, lockCashAccounts } from "../lib/cash.ts";
import { AppError, parse } from "../lib/errors.ts";
import { rateOn, resolveRate } from "../lib/exchange.ts";
import { ensureActiveWarehouse, quantityIn, signedSum, type Tx } from "../lib/stock.ts";

const idParam = z.object({ id: z.coerce.number().int().positive() });
const invoiceType = z.enum(Object.keys(INVOICE_TYPES) as [InvoiceType, ...InvoiceType[]]);
const LIST_LIMIT = 500;
const PICK_LIMIT = 20;

export function invoiceRoutes(app: FastifyInstance, db: Db) {
  // ---- Liste ----
  app.get("/api/invoices", async (req) => {
    requirePermission(req, "fatura.gor");
    const q = parse(
      z.object({
        search: z.string().max(200).default(""),
        type: z.union([z.literal(""), invoiceType]).default(""),
        status: z.enum(["gecerli", "iptal", "hepsi"]).default("gecerli"),
        from: z.union([z.literal(""), isoDate]).default(""),
        to: z.union([z.literal(""), isoDate]).default(""),
      }),
      req.query,
    );
    const where = and(
      q.type ? eq(invoices.type, q.type) : undefined,
      q.status === "hepsi" ? undefined : q.status === "iptal" ? isNotNull(invoices.cancelledAt) : isNull(invoices.cancelledAt),
      q.from ? gte(invoices.date, q.from) : undefined,
      q.to ? lte(invoices.date, q.to) : undefined,
      ...foldText(q.search)
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => sql`strpos(lower(${invoices.number}) || ' ' || ${accounts.searchText}, ${w}) > 0`),
    );
    const rows = await db
      .select({
        id: invoices.id,
        type: invoices.type,
        number: invoices.number,
        date: invoices.date,
        dueDate: invoices.dueDate,
        accountId: invoices.accountId,
        accountName: accounts.name,
        currencyCode: invoices.currencyCode,
        grandTotal: invoices.grandTotal,
        cancelled: sql<boolean>`${invoices.cancelledAt} IS NOT NULL`,
      })
      .from(invoices)
      .innerJoin(accounts, eq(accounts.id, invoices.accountId))
      .where(where)
      // En son kesilen fatura en üstte
      .orderBy(desc(invoices.date), desc(invoices.id))
      .limit(LIST_LIMIT);
    // Toplamlar TL karşılığıyla, iptal edilenler hariç.
    const totals = await db
      .select({ type: invoices.type, count: count(), baseTotal: sql<string>`sum(${invoices.baseTotal})` })
      .from(invoices)
      .innerJoin(accounts, eq(accounts.id, invoices.accountId))
      .where(and(where, isNull(invoices.cancelledAt)))
      .groupBy(invoices.type);
    const [all] = await db
      .select({ n: count() })
      .from(invoices)
      .innerJoin(accounts, eq(accounts.id, invoices.accountId))
      .where(where);
    return { total: all?.n ?? 0, invoices: rows, totals };
  });

  // ---- Fatura ekranındaki seçim listeleri ----
  // Kasa ile çek ve senet ekranlarında da kullanılır.
  app.get("/api/invoice-accounts", async (req) => {
    requireAnyPermission(req, ["fatura.duzenle", "kasa.hareket", "cek.duzenle", "satis.hizli"]);
    const { search } = parse(z.object({ search: z.string().max(200).default("") }), req.query);
    const rows = await db
      .select({ id: accounts.id, code: accounts.code, name: accounts.name, currencyCode: accounts.currencyCode })
      .from(accounts)
      .where(and(eq(accounts.active, true), ...searchWords(search, accounts.searchText)));
    return rows.sort((a, b) => a.name.localeCompare(b.name, "tr")).slice(0, PICK_LIMIT);
  });

  /** Ürünleri, fiyatı fatura para birimine ve KDV biçimine çevrilmiş olarak verir. Kur yoksa fiyat boş gelir. */
  app.get("/api/invoice-products", async (req) => {
    requireAnyPermission(req, ["fatura.duzenle", "satis.hizli"]);
    const q = parse(
      z.object({
        search: z.string().max(200).default(""),
        type: invoiceType,
        currency: z.string().regex(/^[A-Z]{3}$/),
        rate: z.string().max(30).default(""),
        date: isoDate,
        vatIncluded: z.enum(["0", "1"]),
        warehouse: z.coerce.number().int().positive(),
      }),
      req.query,
    );
    const rows = (
      await db
        .select()
        .from(products)
        .where(and(eq(products.active, true), ...searchWords(q.search, products.searchText)))
    )
      // Okutulan barkod ya da tam kod en üstte
      .sort((a, b) => Number(isExact(b, q.search)) - Number(isExact(a, q.search)) || a.name.localeCompare(b.name, "tr"))
      .slice(0, PICK_LIMIT);
    if (rows.length === 0) return [];

    const manualRate = Number(q.rate.replace(",", "."));
    const invoiceRate = q.currency !== "TRY" && manualRate > 0 ? String(manualRate) : await rateOn(db, q.currency, q.date);
    const isSale = q.type === "SATIS" || q.type === "SATIS_IADE";
    const rates = new Map<string, string | null>([[q.currency, invoiceRate]]);
    for (const p of rows) {
      const c = isSale ? p.saleCurrency : p.purchaseCurrency;
      if (!rates.has(c)) rates.set(c, await rateOn(db, c, q.date));
    }
    const stocks = await db
      .select({ productId: stockMovements.productId, quantity: signedSum })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.warehouseId, q.warehouse),
          inArray(
            stockMovements.productId,
            rows.map((r) => r.id),
          ),
        ),
      )
      .groupBy(stockMovements.productId);
    return rows.map((p) => {
      const own = isSale ? p.saleCurrency : p.purchaseCurrency;
      let unitPrice: string | null = isSale ? p.salePrice : p.purchasePrice;
      if (own !== q.currency) {
        const from = rates.get(own);
        const to = rates.get(q.currency);
        unitPrice = from && to ? new Decimal(unitPrice).times(from).div(to).toDecimalPlaces(4).toFixed() : null;
      }
      const priceHasVat = isSale && p.saleVatIncluded;
      if (unitPrice !== null && priceHasVat !== (q.vatIncluded === "1")) {
        unitPrice = convertVat(unitPrice, p.vatRate, q.vatIncluded === "1");
      }
      return {
        id: p.id,
        code: p.code,
        barcode: p.barcode,
        name: p.name,
        type: p.type,
        unit: p.unit,
        vatRate: p.vatRate,
        unitPrice,
        quantity: stocks.find((s) => s.productId === p.id)?.quantity ?? "0",
      };
    });
  });

  // ---- Tek fatura ----
  app.get("/api/invoices/:id", async (req) => {
    requirePermission(req, "fatura.gor");
    const { id } = parse(idParam, req.params);
    const [row] = await db
      .select({ invoice: invoices, account: accounts, warehouseName: warehouses.name, createdByName: users.fullName })
      .from(invoices)
      .innerJoin(accounts, eq(accounts.id, invoices.accountId))
      .innerJoin(warehouses, eq(warehouses.id, invoices.warehouseId))
      .leftJoin(users, eq(users.id, invoices.createdBy))
      .where(eq(invoices.id, id));
    if (!row) throw new AppError(404, "Fatura bulunamadı");
    const lines = await db
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, id))
      .orderBy(asc(invoiceLines.position));
    const payments = await db
      .select({ name: cashAccounts.name, amount: cashTransactions.amount })
      .from(cashTransactions)
      .innerJoin(cashAccounts, eq(cashAccounts.id, cashTransactions.cashAccountId))
      .where(eq(cashTransactions.invoiceId, id))
      .orderBy(asc(cashTransactions.id));
    const [firm] = await db.select().from(company).where(eq(company.id, 1));
    const party = (p: typeof row.account | typeof firm) =>
      p && {
        name: ("title" in p && p.title) || p.name,
        taxOffice: p.taxOffice,
        taxNumber: p.taxNumber,
        address: [p.address, p.district, p.city].filter(Boolean).join(", "),
        phone: p.phone,
      };
    return {
      ...row.invoice,
      cancelled: row.invoice.cancelledAt !== null,
      account: { id: row.account.id, ...party(row.account) },
      company: party(firm),
      warehouseName: row.warehouseName,
      createdByName: row.createdByName,
      payments,
      lines,
    };
  });

  app.post("/api/invoices", async (req) => {
    const me = requirePermission(req, "fatura.duzenle");
    const input = parse(invoiceSchema, req.body);
    const exchangeRate = await resolveRate(db, input);
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424247)`);
      const number = input.number || (await nextNumber(tx, input.type, input.date));
      await ensureNumberFree(tx, { ...input, number });
      const { header, lines } = await prepare(tx, { ...input, number, exchangeRate });
      const [row] = await tx
        .insert(invoices)
        .values({ ...header, createdBy: me.id })
        .returning();
      await writeEffects(tx, row!, lines, me.id);
      await audit(tx, {
        userId: me.id,
        action: "ekle",
        entity: "fatura",
        entityId: row!.id,
        details: { ...header, satirlar: lines },
        ip: req.ip,
      });
      return { id: row!.id, number };
    });
  });

  app.put("/api/invoices/:id", async (req) => {
    const me = requirePermission(req, "fatura.duzenle");
    const { id } = parse(idParam, req.params);
    const input = parse(invoiceSchema, req.body);
    const exchangeRate = await resolveRate(db, input);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424247)`);
      const current = await lockInvoice(tx, id);
      if (input.type !== current.type) throw new AppError(400, "Faturanın türü değiştirilemez");
      if (current.quickSale) throw new AppError(400, "Hızlı satış değiştirilemez; iptal edip yeniden girin");
      const number = input.number || current.number;
      await ensureNumberFree(tx, { ...input, number }, id);
      const previous = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      const { header, lines } = await prepare(
        tx,
        { ...input, number, exchangeRate },
        { accountId: current.accountId, productIds: previous.map((l) => l.productId) },
      );
      const removed = await clearEffects(tx, id);
      await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      const [row] = await tx
        .update(invoices)
        .set({ ...header, updatedAt: new Date() })
        .where(eq(invoices.id, id))
        .returning();
      await writeEffects(tx, row!, lines, me.id);
      await ensureStock(tx, removed);
      await audit(tx, {
        userId: me.id,
        action: "guncelle",
        entity: "fatura",
        entityId: id,
        details: { eski: { ...current, satirlar: previous }, yeni: { ...header, satirlar: lines } },
        ip: req.ip,
      });
    });
    return { ok: true };
  });

  /** İptal: fatura kayıtlarda kalır, cari ve stok hareketleri (hızlı satışta tahsilatı da) silinir. Geri alınamaz. */
  app.post("/api/invoices/:id/cancel", async (req) => {
    const me = requirePermission(req, "fatura.iptal");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424247)`);
      const current = await lockInvoice(tx, id);
      const lines = await tx.select({ productId: invoiceLines.productId }).from(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      await lockProducts(tx, lines.map((l) => l.productId));
      const removed = await clearEffects(tx, id);
      // Pasif depoya sessizce stok dönmesin.
      if (removed.length > 0) await ensureActiveWarehouse(tx, current.warehouseId, "warehouseId");
      await ensureStock(tx, removed);
      if (current.quickSale) await removePayments(tx, id);
      await tx.update(invoices).set({ cancelledAt: new Date(), updatedAt: new Date() }).where(eq(invoices.id, id));
      await audit(tx, {
        userId: me.id,
        action: "iptal",
        entity: "fatura",
        entityId: id,
        details: { type: current.type, number: current.number, grandTotal: current.grandTotal },
        ip: req.ip,
      });
    });
    return { ok: true };
  });
}

const searchWords = (search: string, column: typeof accounts.searchText | typeof products.searchText) =>
  foldText(search)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => sql`strpos(${column}, ${w}) > 0`);

const isExact = (p: { barcode: string | null; code: string }, search: string) =>
  p.barcode === search.trim() || foldText(p.code) === foldText(search.trim());

async function lockInvoice(tx: Tx, id: number) {
  const [row] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update");
  if (!row) throw new AppError(404, "Fatura bulunamadı");
  if (row.cancelledAt) throw new AppError(400, "Bu fatura iptal edilmiş");
  return row;
}

/** Ürünleri hep aynı sırayla kilitler; aynı anda kesilen iki fatura birbirini kilitlemez. */
async function lockProducts(tx: Tx, ids: number[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  return tx.select().from(products).where(inArray(products.id, unique)).orderBy(asc(products.id)).for("update");
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

/** Cari, depo ve ürünleri denetler, tutarları hesaplar. Düzenlemede, faturada zaten olan pasif kartlara izin verilir. */
export async function prepare(
  tx: Tx,
  input: InvoiceInput & { exchangeRate: string },
  existing: { accountId: number | null; productIds: number[] } = { accountId: null, productIds: [] },
) {
  const cards = await lockProducts(tx, [...input.lines.map((l) => l.productId), ...existing.productIds]);
  await ensureActiveWarehouse(tx, input.warehouseId, "warehouseId");
  const [account] = await tx.select().from(accounts).where(eq(accounts.id, input.accountId)).for("share");
  if (!account || (!account.active && account.id !== existing.accountId)) {
    throw new AppError(400, "Seçilen cari kullanılamıyor", { accountId: "Aktif bir cari seçin" });
  }

  const lines = input.lines.map((line, i) => {
    const product = cards.find((c) => c.id === line.productId);
    if (!product || (!product.active && !existing.productIds.includes(product.id))) {
      throw new AppError(400, `${i + 1}. satırdaki ürün kullanılamıyor`, { [`lines.${i}.productId`]: "Aktif bir ürün seçin" });
    }
    const amounts = lineAmounts(line, input.vatIncluded);
    return {
      ...line,
      position: i + 1,
      unit: product.unit,
      hasStock: product.type === "URUN",
      netAmount: amounts.net.toFixed(2),
      vatAmount: amounts.vat.toFixed(2),
      totalAmount: amounts.total.toFixed(2),
      amounts,
    };
  });
  const totals = sumAmounts(lines.map((l) => l.amounts));
  const baseTotal = totals.total.times(input.exchangeRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (baseTotal.gte("1e15") || totals.total.plus(totals.discount).gte("1e15")) throw new AppError(400, "Fatura tutarı çok büyük");

  const { lines: _lines, ...rest } = input;
  return {
    header: {
      ...rest,
      dueDate: input.dueDate || input.date,
      discountTotal: totals.discount.toFixed(2),
      netTotal: totals.net.toFixed(2),
      vatTotal: totals.vat.toFixed(2),
      grandTotal: totals.total.toFixed(2),
      baseTotal: baseTotal.toFixed(2),
    },
    lines: lines.map(({ amounts: _amounts, ...l }) => l),
  };
}

/** Fatura satırlarını, cari hareketini ve stok hareketlerini yazar. */
export async function writeEffects(tx: Tx, invoice: typeof invoices.$inferSelect, lines: Prepared["lines"], userId: number) {
  const kind = INVOICE_TYPES[invoice.type as InvoiceType];
  const base = { invoiceId: invoice.id, date: invoice.date, kind: invoice.type, documentNo: invoice.number, createdBy: userId };
  await tx.insert(invoiceLines).values(lines.map(({ hasStock: _hasStock, ...l }) => ({ ...l, invoiceId: invoice.id })));
  if (Number(invoice.grandTotal) > 0) {
    await tx.insert(accountTransactions).values({
      ...base,
      accountId: invoice.accountId,
      direction: kind.account,
      amount: invoice.grandTotal,
      currencyCode: invoice.currencyCode,
      exchangeRate: invoice.exchangeRate,
      baseAmount: invoice.baseTotal,
    });
  }
  const stock = lines.filter((l) => l.hasStock);
  if (stock.length === 0) return;
  const movements = stock.map((l) => ({
    ...base,
    productId: l.productId,
    warehouseId: invoice.warehouseId,
    direction: kind.stock,
    quantity: l.quantity,
  }));
  await tx.insert(stockMovements).values(movements);
  await ensureStock(tx, movements, lines);
}

async function clearEffects(tx: Tx, invoiceId: number) {
  await tx.delete(accountTransactions).where(eq(accountTransactions.invoiceId, invoiceId));
  return tx
    .delete(stockMovements)
    .where(eq(stockMovements.invoiceId, invoiceId))
    .returning({ productId: stockMovements.productId, warehouseId: stockMovements.warehouseId });
}

/** Hızlı satışın tahsilatlarını kasa/banka ve cariden siler; kasadaki para harcanmışsa izin vermez. */
async function removePayments(tx: Tx, invoiceId: number) {
  const rows = await tx.select().from(cashTransactions).where(eq(cashTransactions.invoiceId, invoiceId));
  if (rows.length === 0) return;
  const locked = await lockCashAccounts(tx, rows.map((r) => r.cashAccountId));
  const ids = rows.map((r) => r.id);
  await tx.delete(accountTransactions).where(inArray(accountTransactions.cashTransactionId, ids));
  await tx.delete(cashTransactions).where(inArray(cashTransactions.id, ids));
  for (const account of locked) await ensureRemovable(tx, account);
}

/** Etkilenen ürünlerin depoda eksiye düşmediğini denetler; düştüyse tüm işlem geri alınır. */
async function ensureStock(tx: Tx, touched: { productId: number; warehouseId: number }[], lines: Prepared["lines"] = []) {
  const pairs = new Map(touched.map((t) => [`${t.productId}/${t.warehouseId}`, t]));
  for (const t of pairs.values()) {
    const left = await quantityIn(tx, t.productId, t.warehouseId);
    if (!left.isNegative()) continue;
    const [product] = await tx.select({ name: products.name }).from(products).where(eq(products.id, t.productId));
    const index = lines.findIndex((l) => l.productId === t.productId);
    const missing = formatQuantity(left.abs().toFixed(3));
    throw new AppError(
      400,
      `"${product?.name}" için depoda yeterli stok yok (${missing} eksik)`,
      index >= 0 ? { [`lines.${index}.quantity`]: `${missing} eksik` } : undefined,
    );
  }
}

/** Otomatik numara: SF2026000001 (tür + yıl + sıra) */
export async function nextNumber(tx: Tx, type: InvoiceType, date: string) {
  const prefix = `${INVOICE_TYPES[type].prefix}${date.slice(0, 4)}`;
  const result = await tx.execute<{ n: number }>(
    sql`SELECT coalesce(max(substr(number, 7)::int), 0) + 1 AS n FROM ${invoices}
        WHERE type = ${type} AND number ~ ${`^${prefix}[0-9]{6}$`}`,
  );
  return `${prefix}${String(result.rows[0]!.n).padStart(6, "0")}`;
}

/**
 * Kendi kestiğimiz faturalarda numara tektir (iptal edilenler dahil).
 * Bize gelenlerde numarayı karşı taraf verir; yalnızca aynı carinin geçerli faturaları arasında tek olmalıdır.
 */
async function ensureNumberFree(tx: Tx, input: { type: InvoiceType; number: string; accountId: number }, exceptId?: number) {
  const [row] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(
      and(
        eq(invoices.type, input.type),
        eq(invoices.number, input.number),
        exceptId ? ne(invoices.id, exceptId) : undefined,
        INVOICE_TYPES[input.type].issued ? undefined : and(eq(invoices.accountId, input.accountId), isNull(invoices.cancelledAt)),
      ),
    )
    .limit(1);
  if (row) throw new AppError(409, "Bu fatura numarası kullanılmış", { number: "Bu numara kullanılmış" });
}
