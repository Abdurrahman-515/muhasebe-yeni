import { Decimal } from "decimal.js";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { formatAmount } from "../../shared/format.ts";
import { cashAccounts, cashTransactions } from "../db/schema.ts";
import { AppError } from "./errors.ts";
import type { Tx } from "./stock.ts";

export type CashAccountRow = typeof cashAccounts.$inferSelect;

export const cashSum = sql<string>`coalesce(sum(CASE WHEN ${cashTransactions.direction} = 'G' THEN ${cashTransactions.amount} ELSE -${cashTransactions.amount} END), 0)`;

/** Hesapları hep aynı sırayla kilitler; bakiye denetimi sırasında başka hareket giremez. */
export async function lockCashAccounts(tx: Tx, ids: number[]) {
  const unique = [...new Set(ids)];
  const rows = await tx.select().from(cashAccounts).where(inArray(cashAccounts.id, unique)).orderBy(asc(cashAccounts.id)).for("update");
  if (rows.length !== unique.length) throw new AppError(404, "Kasa ya da banka hesabı bulunamadı");
  return rows;
}

export async function cashBalance(tx: Tx, id: number) {
  const [row] = await tx.select({ balance: cashSum }).from(cashTransactions).where(eq(cashTransactions.cashAccountId, id));
  return new Decimal(row?.balance ?? 0);
}

/** Kasada olmayan para çıkamaz. Banka hesabı (kredili mevduat vb. nedeniyle) eksiye düşebilir. */
export async function ensureNotNegative(tx: Tx, account: CashAccountRow, taken: string, field = "amount") {
  if (account.type !== "KASA") return;
  const left = await cashBalance(tx, account.id);
  if (left.isNegative()) {
    throw new AppError(400, "Kasada yeterli para yok", { [field]: `Kasada ${formatAmount(left.plus(taken).toFixed(2))} var` });
  }
}

/** Bir giriş silindikten sonra çağrılır: harcanmış paranın girişi silinemez. */
export async function ensureRemovable(tx: Tx, account: CashAccountRow) {
  if (account.type === "KASA" && (await cashBalance(tx, account.id)).isNegative()) {
    throw new AppError(400, `Bu giriş silinirse "${account.name}" eksiye düşer. Önce sonraki çıkışları silin.`);
  }
}
