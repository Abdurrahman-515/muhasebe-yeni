import { Decimal } from "decimal.js";
import { and, eq, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { products, stockMovements, warehouses } from "../db/schema.ts";
import { AppError } from "./errors.ts";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Girişler artı, çıkışlar eksi. */
export const signedSum = sql<string>`sum(CASE WHEN ${stockMovements.direction} = 'G' THEN ${stockMovements.quantity} ELSE -${stockMovements.quantity} END)`;

/** Ürün satırını kilitler; aynı ürünün stok işlemleri sırayla yürür. */
export async function lockProduct(tx: Tx, id: number) {
  const [row] = await tx.select().from(products).where(eq(products.id, id)).for("update");
  if (!row) throw new AppError(404, "Ürün bulunamadı");
  return row;
}

export async function ensureActiveWarehouse(tx: Tx, id: number, field: string) {
  const [row] = await tx.select().from(warehouses).where(eq(warehouses.id, id)).for("share");
  if (!row?.active) throw new AppError(400, "Seçilen depo kullanılamıyor", { [field]: "Aktif bir depo seçin" });
}

/** Ürünün depodaki miktarı; tarih verilirse o günün sonundaki miktar. */
export async function quantityIn(tx: Tx, productId: number, warehouseId: number, until?: string) {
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
