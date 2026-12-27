import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import { and, asc, count, eq, inArray, lte, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { foldText, formatQuantity } from "../../shared/format.ts";
import { isoDate, productSchema, stockMovementSchema, warehouseSchema, type ProductInput } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { currencies, products, stockMovements, users, warehouses } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requirePermission, requireUser } from "../lib/auth.ts";
import { AppError, parse } from "../lib/errors.ts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const idParam = z.object({ id: z.coerce.number().int().positive() });
const LIST_LIMIT = 500;

/** Girişler artı, çıkışlar eksi. */
const signedSum = sql<string>`sum(CASE WHEN ${stockMovements.direction} = 'G' THEN ${stockMovements.quantity} ELSE -${stockMovements.quantity} END)`;

const searchTextOf = (p: ProductInput) => foldText([p.code, p.barcode, p.name, p.category].join(" "));

export function productRoutes(app: FastifyInstance, db: Db) {
  // ---- Ürün kartları ----
  app.get("/api/products", async (req) => {
    requirePermission(req, "stok.gor");
    const q = parse(
      z.object({
        search: z.string().max(200).default(""),
        category: z.string().max(100).default(""),
        status: z.enum(["aktif", "pasif", "hepsi"]).default("aktif"),
        stock: z.enum(["", "kritik", "var", "yok"]).default(""),
        warehouse: z.union([z.literal(""), z.coerce.number().int().positive()]).default(""),
      }),
      req.query,
    );
    const words = foldText(q.search).split(/\s+/).filter(Boolean);
    const rows = await db
      .select({
        id: products.id,
        code: products.code,
        barcode: products.barcode,
        name: products.name,
        type: products.type,
        category: products.category,
        unit: products.unit,
        vatRate: products.vatRate,
        salePrice: products.salePrice,
        saleCurrency: products.saleCurrency,
        saleVatIncluded: products.saleVatIncluded,
        minStock: products.minStock,
        active: products.active,
      })
      .from(products)
      .where(
        and(
          q.status === "hepsi" ? undefined : eq(products.active, q.status === "aktif"),
          q.category ? eq(products.category, q.category) : undefined,
          ...words.map((w) => sql`strpos(${products.searchText}, ${w}) > 0`),
        ),
      );
    const stocks = await db
      .select({ productId: stockMovements.productId, warehouseId: stockMovements.warehouseId, quantity: signedSum })
      .from(stockMovements)
      .groupBy(stockMovements.productId, stockMovements.warehouseId);
    const total = new Map<number, Decimal>();
    const shown = new Map<number, Decimal>();
    for (const s of stocks) {
      total.set(s.productId, (total.get(s.productId) ?? new Decimal(0)).plus(s.quantity));
      if (!q.warehouse || s.warehouseId === q.warehouse) {
        shown.set(s.productId, (shown.get(s.productId) ?? new Decimal(0)).plus(s.quantity));
      }
    }

    const list = rows
      .map((r) => ({
        ...r,
        quantity: (shown.get(r.id) ?? new Decimal(0)).toFixed(3),
        // Kritik stok uyarısı, seçilen depoya değil tüm depoların toplamına bakar.
        low: r.type === "URUN" && Number(r.minStock) > 0 && (total.get(r.id) ?? new Decimal(0)).lte(r.minStock),
      }))
      .filter((r) => {
        if (q.stock === "") return true;
        if (r.type !== "URUN") return false;
        return q.stock === "kritik" ? r.low : Number(r.quantity) > 0 === (q.stock === "var");
      })
      .sort((a, b) => a.name.localeCompare(b.name, "tr") || a.id - b.id);
    const categories = await db.selectDistinct({ name: products.category }).from(products).where(ne(products.category, ""));
    return {
      total: list.length,
      products: list.slice(0, LIST_LIMIT),
      categories: categories.map((c) => c.name).sort((a, b) => a.localeCompare(b, "tr")),
    };
  });

  app.get("/api/products/:id", async (req) => {
    requirePermission(req, "stok.gor");
    const { id } = parse(idParam, req.params);
    const [row] = await db.select().from(products).where(eq(products.id, id));
    if (!row) throw new AppError(404, "Ürün bulunamadı");
    const { searchText: _searchText, ...product } = row;
    const stocks = await db
      .select({ warehouseId: warehouses.id, name: warehouses.name, quantity: signedSum })
      .from(stockMovements)
      .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
      .where(eq(stockMovements.productId, id))
      .groupBy(warehouses.id)
      .having(sql`${signedSum} <> 0`)
      .orderBy(asc(warehouses.id));
    const quantity = stocks.reduce((sum, s) => sum.plus(s.quantity), new Decimal(0)).toFixed(3);
    return { ...product, barcode: product.barcode ?? "", stocks, quantity };
  });

  app.post("/api/products", async (req) => {
    const me = requirePermission(req, "stok.duzenle");
    const input = parse(productSchema, req.body);
    await ensureCurrencies(db, input);
    return db.transaction(async (tx) => {
      // Aynı anda eklenen iki ürüne aynı kodun verilmesini engeller.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424245)`);
      const values = { ...input, code: input.code || (await nextCode(tx)) };
      await ensureUnique(tx, values);
      const [row] = await tx
        .insert(products)
        .values({ ...values, barcode: values.barcode || null, searchText: searchTextOf(values) })
        .returning({ id: products.id, code: products.code });
      await audit(tx, { userId: me.id, action: "ekle", entity: "urun", entityId: row!.id, details: values, ip: req.ip });
      return row;
    });
  });

  app.put("/api/products/:id", async (req) => {
    const me = requirePermission(req, "stok.duzenle");
    const { id } = parse(idParam, req.params);
    const input = parse(productSchema, req.body);
    await ensureCurrencies(db, input);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424245)`);
      const current = await lockProduct(tx, id);
      const values = { ...input, code: input.code || current.code };
      await ensureUnique(tx, values, id);
      if ((values.type !== current.type || values.unit !== current.unit) && (await movementCount(tx, id)) > 0) {
        const field = values.type !== current.type ? "type" : "unit";
        throw new AppError(400, "Stok hareketi olan ürünün türü ve birimi değiştirilemez", { [field]: "Değiştirilemez" });
      }
      await tx
        .update(products)
        .set({ ...values, barcode: values.barcode || null, searchText: searchTextOf(values), updatedAt: new Date() })
        .where(eq(products.id, id));
      await audit(tx, { userId: me.id, action: "guncelle", entity: "urun", entityId: id, details: values, ip: req.ip });
    });
    return { ok: true };
  });

  app.delete("/api/products/:id", async (req) => {
    const me = requirePermission(req, "stok.duzenle");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const current = await lockProduct(tx, id);
      if ((await movementCount(tx, id)) > 0) {
        throw new AppError(400, "Hareketi olan ürün silinemez. Kullanmayacaksanız kartını pasif yapabilirsiniz.");
      }
      await tx.delete(products).where(eq(products.id, id));
      await audit(tx, {
        userId: me.id,
        action: "sil",
        entity: "urun",
        entityId: id,
        details: { code: current.code, name: current.name },
        ip: req.ip,
      });
    });
    return { ok: true };
  });

  // ---- Stok hareketleri ----
  app.get("/api/products/:id/movements", async (req) => {
    requirePermission(req, "stok.gor");
    const { id } = parse(idParam, req.params);
    const q = parse(
      z.object({
        warehouse: z.coerce.number().int().positive().optional(),
        from: isoDate.optional(),
        to: isoDate.optional(),
      }),
      req.query,
    );
    const rows = await db
      .select({
        id: stockMovements.id,
        date: stockMovements.date,
        kind: stockMovements.kind,
        direction: stockMovements.direction,
        quantity: stockMovements.quantity,
        warehouseName: warehouses.name,
        documentNo: stockMovements.documentNo,
        description: stockMovements.description,
        createdByName: users.fullName,
      })
      .from(stockMovements)
      .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
      .leftJoin(users, eq(users.id, stockMovements.createdBy))
      .where(
        and(
          eq(stockMovements.productId, id),
          q.warehouse ? eq(stockMovements.warehouseId, q.warehouse) : undefined,
          q.to ? lte(stockMovements.date, q.to) : undefined,
        ),
      )
      .orderBy(asc(stockMovements.date), asc(stockMovements.id));

    let balance = new Decimal(0);
    let opening = new Decimal(0);
    let incoming = new Decimal(0);
    let outgoing = new Decimal(0);
    const lines = [];
    for (const row of rows) {
      balance = row.direction === "G" ? balance.plus(row.quantity) : balance.minus(row.quantity);
      if (q.from && row.date < q.from) {
        opening = balance;
        continue;
      }
      if (row.direction === "G") incoming = incoming.plus(row.quantity);
      else outgoing = outgoing.plus(row.quantity);
      lines.push({ ...row, balance: balance.toFixed(3) });
    }
    return {
      opening: opening.toFixed(3),
      incoming: incoming.toFixed(3),
      outgoing: outgoing.toFixed(3),
      closing: balance.toFixed(3),
      lines,
    };
  });

  app.post("/api/products/:id/movements", async (req) => {
    const me = requirePermission(req, "stok.hareket");
    const { id } = parse(idParam, req.params);
    const { toWarehouseId, ...input } = parse(stockMovementSchema, req.body);
    return db.transaction(async (tx) => {
      // Ürün satırı kilitlenir; aynı ürünün hareketleri sırayla işlenir ve stok eksiye düşemez.
      const product = await lockProduct(tx, id);
      if (product.type !== "URUN") throw new AppError(400, "Hizmet kartına stok hareketi girilemez");
      if (!product.active) throw new AppError(400, "Pasif ürüne hareket girilemez");
      await ensureActiveWarehouse(tx, input.warehouseId, "warehouseId");

      const base = { ...input, productId: id, createdBy: me.id };
      let rows: (typeof stockMovements.$inferInsert)[];
      if (input.kind === "TRANSFER") {
        await ensureActiveWarehouse(tx, toWarehouseId!, "toWarehouseId");
        const transferId = randomUUID();
        rows = [
          { ...base, direction: "C", transferId },
          { ...base, direction: "G", transferId, warehouseId: toWarehouseId! },
        ];
      } else if (input.kind === "SAYIM") {
        // Sayılan miktar ile o günün sonundaki kayıtlı miktar arasındaki fark hareket olarak yazılır.
        const difference = new Decimal(input.quantity).minus(await quantityIn(tx, id, input.warehouseId, input.date));
        if (difference.isZero()) return { id: null };
        rows = [{ ...base, direction: difference.isPositive() ? "G" : "C", quantity: difference.abs().toFixed(3) }];
      } else {
        rows = [{ ...base, direction: input.kind === "CIKIS" || input.kind === "FIRE" ? "C" : "G" }];
      }
      const inserted = await tx.insert(stockMovements).values(rows).returning({ id: stockMovements.id });
      if (rows[0]!.direction === "C") await ensureNotNegative(tx, id, input.warehouseId, rows[0]!.quantity);
      await audit(tx, {
        userId: me.id,
        action: "ekle",
        entity: "stok_hareket",
        entityId: inserted[0]!.id,
        details: { urun: product.code, ...input, toWarehouseId, kayitlar: rows.map((r) => `${r.direction} ${r.quantity}`) },
        ip: req.ip,
      });
      return inserted[0];
    });
  });

  app.delete("/api/stock-movements/:id", async (req) => {
    const me = requirePermission(req, "stok.hareket");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const [found] = await tx.select().from(stockMovements).where(eq(stockMovements.id, id));
      if (!found) throw new AppError(404, "Hareket bulunamadı");
      await lockProduct(tx, found.productId);
      // Transferin iki satırı birlikte silinir.
      const removed = await tx
        .delete(stockMovements)
        .where(found.transferId ? eq(stockMovements.transferId, found.transferId) : eq(stockMovements.id, id))
        .returning();
      if (removed.length === 0) throw new AppError(404, "Hareket bulunamadı");
      for (const r of removed) {
        if (r.direction === "G" && (await quantityIn(tx, r.productId, r.warehouseId)).isNegative()) {
          throw new AppError(400, "Bu giriş silinirse depodaki stok eksiye düşer. Önce sonraki çıkışları silin.");
        }
      }
      await audit(tx, { userId: me.id, action: "sil", entity: "stok_hareket", entityId: id, details: removed, ip: req.ip });
    });
    return { ok: true };
  });

  // ---- Depolar ----
  // Depo listesi tüm işlem ekranlarında gerekir; ayrı yetki aranmaz.
  app.get("/api/warehouses", async (req) => {
    requireUser(req);
    return db.select({ id: warehouses.id, name: warehouses.name, active: warehouses.active }).from(warehouses).orderBy(asc(warehouses.id));
  });

  app.post("/api/warehouses", async (req) => {
    const me = requirePermission(req, "depo.yonet");
    const input = parse(warehouseSchema, req.body);
    const [row] = await db.insert(warehouses).values(input).returning({ id: warehouses.id });
    await audit(db, { userId: me.id, action: "ekle", entity: "depo", entityId: row!.id, details: input, ip: req.ip });
    return row;
  });

  app.put("/api/warehouses/:id", async (req) => {
    const me = requirePermission(req, "depo.yonet");
    const { id } = parse(idParam, req.params);
    const input = parse(warehouseSchema, req.body);
    await db.transaction(async (tx) => {
      const current = await lockWarehouse(tx, id);
      if (current.active && !input.active) {
        await ensureOtherActiveWarehouse(tx, id);
        const [stock] = await tx
          .select({ productId: stockMovements.productId })
          .from(stockMovements)
          .where(eq(stockMovements.warehouseId, id))
          .groupBy(stockMovements.productId)
          .having(sql`${signedSum} <> 0`)
          .limit(1);
        if (stock) throw new AppError(400, "İçinde stok olan depo pasif yapılamaz. Önce ürünleri başka depoya aktarın.");
      }
      await tx.update(warehouses).set(input).where(eq(warehouses.id, id));
      await audit(tx, { userId: me.id, action: "guncelle", entity: "depo", entityId: id, details: input, ip: req.ip });
    });
    return { ok: true };
  });

  app.delete("/api/warehouses/:id", async (req) => {
    const me = requirePermission(req, "depo.yonet");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const current = await lockWarehouse(tx, id);
      const [used] = await tx.select({ n: count() }).from(stockMovements).where(eq(stockMovements.warehouseId, id));
      if ((used?.n ?? 0) > 0) throw new AppError(400, "Hareketi olan depo silinemez; boşsa pasif yapabilirsiniz.");
      if (current.active) await ensureOtherActiveWarehouse(tx, id);
      await tx.delete(warehouses).where(eq(warehouses.id, id));
      await audit(tx, { userId: me.id, action: "sil", entity: "depo", entityId: id, details: { name: current.name }, ip: req.ip });
    });
    return { ok: true };
  });
}

async function lockProduct(tx: Tx, id: number) {
  const [row] = await tx.select().from(products).where(eq(products.id, id)).for("update");
  if (!row) throw new AppError(404, "Ürün bulunamadı");
  return row;
}

/** Aynı anda iki deponun birden pasif yapılıp hiç aktif depo kalmamasını da engeller. */
async function lockWarehouse(tx: Tx, id: number) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(424246)`);
  const [row] = await tx.select().from(warehouses).where(eq(warehouses.id, id)).for("update");
  if (!row) throw new AppError(404, "Depo bulunamadı");
  return row;
}

async function ensureOtherActiveWarehouse(tx: Tx, id: number) {
  const [others] = await tx
    .select({ n: count() })
    .from(warehouses)
    .where(and(eq(warehouses.active, true), ne(warehouses.id, id)));
  if ((others?.n ?? 0) === 0) throw new AppError(400, "En az bir aktif depo kalmalı");
}

async function ensureActiveWarehouse(tx: Tx, id: number, field: string) {
  const [row] = await tx.select().from(warehouses).where(eq(warehouses.id, id)).for("share");
  if (!row?.active) throw new AppError(400, "Seçilen depo kullanılamıyor", { [field]: "Aktif bir depo seçin" });
}

async function movementCount(tx: Tx, productId: number) {
  const [row] = await tx.select({ n: count() }).from(stockMovements).where(eq(stockMovements.productId, productId));
  return row?.n ?? 0;
}

/** Ürünün depodaki miktarı; tarih verilirse o günün sonundaki miktar. */
async function quantityIn(tx: Tx, productId: number, warehouseId: number, until?: string) {
  const [row] = await tx
    .select({ quantity: signedSum })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.productId, productId),
        eq(stockMovements.warehouseId, warehouseId),
        until ? lte(stockMovements.date, until) : undefined,
      ),
    );
  return new Decimal(row?.quantity ?? 0);
}

/** Çıkış yazıldıktan sonra çağrılır; stok yetmiyorsa işlem geri alınır. */
async function ensureNotNegative(tx: Tx, productId: number, warehouseId: number, taken: string) {
  const left = await quantityIn(tx, productId, warehouseId);
  if (left.isNegative()) {
    const available = formatQuantity(left.plus(taken).toFixed(3));
    throw new AppError(400, "Depoda yeterli stok yok", { quantity: `Depoda ${available} var` });
  }
}

/** Otomatik kod: S0001, S0002, ... */
async function nextCode(tx: Tx) {
  const result = await tx.execute<{ n: number }>(
    sql`SELECT coalesce(max(substr(code, 2)::int), 0) + 1 AS n FROM ${products} WHERE code ~ '^S[0-9]{4,8}$'`,
  );
  return `S${String(result.rows[0]!.n).padStart(4, "0")}`;
}

async function ensureUnique(tx: Tx, input: ProductInput, exceptId?: number) {
  const others = exceptId ? ne(products.id, exceptId) : undefined;
  const [code] = await tx.select({ name: products.name }).from(products).where(and(eq(products.code, input.code), others));
  if (code) throw new AppError(409, "Bu ürün kodu kullanılıyor", { code: `Bu kod "${code.name}" ürününde kullanılıyor` });
  if (!input.barcode) return;
  const [barcode] = await tx.select({ name: products.name }).from(products).where(and(eq(products.barcode, input.barcode), others));
  if (barcode) throw new AppError(409, "Bu barkod kullanılıyor", { barcode: `Bu barkod "${barcode.name}" ürününde kullanılıyor` });
}

async function ensureCurrencies(db: Db, input: ProductInput) {
  const codes = [...new Set([input.purchaseCurrency, input.saleCurrency])];
  const rows = await db.select({ code: currencies.code }).from(currencies).where(inArray(currencies.code, codes));
  if (rows.length !== codes.length) throw new AppError(400, "Para birimi bulunamadı");
}
