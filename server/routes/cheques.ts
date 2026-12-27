import { Decimal } from "decimal.js";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actionsFor, chequeAction, CHEQUE_STATUSES, OPEN_STATUSES, type ChequeAction, type ChequeStatus } from "../../shared/cheque.ts";
import { foldText, formatDate, todayIso } from "../../shared/format.ts";
import { chequeActionSchema, chequeSchema } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { accounts, accountTransactions, cashAccounts, cashTransactions, chequeMovements, cheques, users } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requirePermission } from "../lib/auth.ts";
import { ensureNotNegative, ensureRemovable, lockCashAccounts } from "../lib/cash.ts";
import { AppError, parse } from "../lib/errors.ts";
import { rateOn, resolveRate } from "../lib/exchange.ts";
import type { Tx } from "../lib/stock.ts";

const idParam = z.object({ id: z.coerce.number().int().positive() });
const LIST_LIMIT = 500;
type Cheque = typeof cheques.$inferSelect;

export function chequeRoutes(app: FastifyInstance, db: Db) {
  /** Toplamlar bütün açık evraktan, liste süzgeçten gelir. */
  app.get("/api/cheques", async (req) => {
    requirePermission(req, "cek.gor");
    const q = parse(
      z.object({
        direction: z.enum(["A", "V"]),
        status: z.enum(["", "acik", ...(Object.keys(CHEQUE_STATUSES) as ChequeStatus[])]).default(""),
        sort: z.enum(["yeni", "vade"]).default("yeni"),
        search: z.string().default(""),
      }),
      req.query,
    );
    const lastMovement = sql<number>`(SELECT max(m.id) FROM cheque_movements m WHERE m.cheque_id = ${cheques.id})`;
    const rows = await db
      .select({ ...listColumns, accountName: accounts.name })
      .from(cheques)
      .innerJoin(accounts, eq(accounts.id, cheques.accountId))
      .where(
        and(
          eq(cheques.direction, q.direction),
          q.status === "acik" ? inArray(cheques.status, OPEN_STATUSES) : q.status ? eq(cheques.status, q.status) : undefined,
        ),
      )
      .orderBy(...(q.sort === "vade" ? [asc(cheques.dueDate), asc(cheques.id)] : [desc(lastMovement)]));
    const words = foldText(q.search).split(/\s+/).filter(Boolean);
    const found = rows.filter((r) => {
      const text = foldText(`${r.number} ${r.accountName} ${r.bankName} ${r.drawer}`);
      return words.every((w) => text.includes(w));
    });

    const today = todayIso();
    const soon = new Date(`${today}T12:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 7);
    const sumIf = (condition: ReturnType<typeof sql>) => sql<string>`coalesce(sum(${cheques.amount}) FILTER (WHERE ${condition}), 0)`;
    const totals = await db
      .select({
        currencyCode: cheques.currencyCode,
        count: sql<number>`count(*)::int`,
        open: sql<string>`sum(${cheques.amount})`,
        overdue: sumIf(sql`${cheques.dueDate} < ${today}`),
        week: sumIf(sql`${cheques.dueDate} BETWEEN ${today} AND ${soon.toISOString().slice(0, 10)}`),
      })
      .from(cheques)
      .where(and(eq(cheques.direction, q.direction), inArray(cheques.status, OPEN_STATUSES)))
      .groupBy(cheques.currencyCode)
      .orderBy(sql`${cheques.currencyCode} <> 'TRY'`, asc(cheques.currencyCode));
    return { totals, total: found.length, cheques: found.slice(0, LIST_LIMIT) };
  });

  app.get("/api/cheques/:id", async (req) => {
    requirePermission(req, "cek.gor");
    const { id } = parse(idParam, req.params);
    const [cheque] = await db
      .select({ ...listColumns, exchangeRate: cheques.exchangeRate, notes: cheques.notes, accountName: accounts.name })
      .from(cheques)
      .innerJoin(accounts, eq(accounts.id, cheques.accountId))
      .where(eq(cheques.id, id));
    if (!cheque) throw new AppError(404, "Çek ya da senet bulunamadı");
    const movements = await db
      .select({
        id: chequeMovements.id,
        date: chequeMovements.date,
        action: chequeMovements.action,
        status: chequeMovements.status,
        accountName: accounts.name,
        cashAccountName: cashAccounts.name,
        description: chequeMovements.description,
        createdByName: users.fullName,
      })
      .from(chequeMovements)
      .leftJoin(accounts, eq(accounts.id, chequeMovements.accountId))
      .leftJoin(cashAccounts, eq(cashAccounts.id, chequeMovements.cashAccountId))
      .leftJoin(users, eq(users.id, chequeMovements.createdBy))
      .where(eq(chequeMovements.chequeId, id))
      .orderBy(desc(chequeMovements.id));
    return { ...cheque, movements };
  });

  app.post("/api/cheques", async (req) => {
    const me = requirePermission(req, "cek.duzenle");
    const input = parse(chequeSchema, req.body);
    return db.transaction(async (tx) => {
      await ensureActiveAccount(tx, input.accountId);
      const exchangeRate = await resolveRate(tx, input);
      if (new Decimal(input.amount).times(exchangeRate).gte("1e15")) {
        throw new AppError(400, "Tutar çok büyük", { amount: "Tutar ya da kur çok büyük" });
      }
      const status = input.direction === "A" ? "PORTFOY" : "ODENECEK";
      const [cheque] = await tx.insert(cheques).values({ ...input, exchangeRate, status, createdBy: me.id }).returning();
      const movementId = await addMovement(tx, cheque!, {
        date: input.date, action: "GIRIS", status, accountId: input.accountId, description: "", userId: me.id,
      });
      // Alınan evrak carinin borcunu, verilen evrak bizim borcumuzu azaltır.
      await postToAccount(tx, cheque!, movementId, {
        date: input.date, accountId: input.accountId, userId: me.id,
        ...(input.direction === "A" ? { kind: "CEK_ALINDI", side: "A" } : { kind: "CEK_VERILDI", side: "B" }),
      });
      await audit(tx, { userId: me.id, action: "ekle", entity: "cek", entityId: cheque!.id, details: { ...input, exchangeRate }, ip: req.ip });
      return { id: cheque!.id };
    });
  });

  app.post("/api/cheques/:id/actions", async (req) => {
    const me = requirePermission(req, "cek.duzenle");
    const { id } = parse(idParam, req.params);
    const input = parse(chequeActionSchema, req.body);
    const { date, action } = input;
    const info = chequeAction(action);
    await db.transaction(async (tx) => {
      const cheque = await lockCheque(tx, id);
      if (!actionsFor(cheque.direction as "A" | "V", cheque.status as ChequeStatus).includes(action)) {
        throw new AppError(400, `Durumu "${CHEQUE_STATUSES[cheque.status as ChequeStatus]}" olan evrakta bu işlem yapılamaz. Sayfayı yenileyin.`);
      }
      const last = await lastMovement(tx, id);
      if (date < last.date) {
        throw new AppError(400, "Tarih hatalı", { date: `Önceki işlemden (${formatDate(last.date)}) eski olamaz` });
      }

      const endorsee = info.needs === "account" ? input.accountId! : null;
      if (endorsee) {
        if (endorsee === cheque.accountId) {
          throw new AppError(400, "Evrak alındığı cariye ciro edilemez", { accountId: "Geri vermek için İade Et'i kullanın" });
        }
        await ensureActiveAccount(tx, endorsee);
      }
      const cash = info.needs === "cash" || info.needs === "bank" ? (await lockCashAccounts(tx, [input.cashAccountId!]))[0]! : null;
      if (cash) {
        const problem = !cash.active
          ? "Aktif bir hesap seçin"
          : cash.currencyCode !== cheque.currencyCode
            ? `Para birimi ${cheque.currencyCode} olan bir hesap seçin`
            : info.needs === "bank" && cash.type !== "BANKA"
              ? "Banka hesabı seçin"
              : null;
        if (problem) throw new AppError(400, "Seçilen hesap kullanılamıyor", { cashAccountId: problem });
      }

      await tx.update(cheques).set({ status: info.to }).where(eq(cheques.id, id));
      const movementId = await addMovement(tx, cheque, {
        date, action, status: info.to, accountId: endorsee, cashAccountId: cash?.id, description: input.description, userId: me.id,
      });
      const post = (accountId: number, side: "A" | "B", kind: string) =>
        postToAccount(tx, cheque, movementId, { date, accountId, side, kind, userId: me.id });

      if (action === "CIRO_ET") await post(endorsee!, "B", "CEK_CIRO");
      if (action === "IADE_ET") await post(cheque.accountId, "B", "CEK_IADE");
      if (action === "GERI_AL") await post(cheque.accountId, "A", "CEK_IADE");
      if (action === "KARSILIKSIZ") {
        await post(cheque.accountId, "B", "CEK_KARSILIKSIZ");
        // Ciro edilen evrak ödenmediyse ciro ettiğimiz cariye borcumuz da geri gelir.
        if (cheque.status === "CIRO") await post(last.accountId!, "A", "CEK_KARSILIKSIZ");
      }
      if (info.needs === "cash") {
        const exchangeRate = cheque.currencyCode === "TRY" ? "1" : ((await rateOn(tx, cheque.currencyCode, date)) ?? cheque.exchangeRate);
        const incoming = action === "TAHSIL_ET";
        await tx.insert(cashTransactions).values({
          cashAccountId: cash!.id,
          date,
          kind: incoming ? "CEK_TAHSIL" : "CEK_ODEME",
          direction: incoming ? "G" : "C",
          amount: cheque.amount,
          exchangeRate,
          baseAmount: base(cheque.amount, exchangeRate),
          accountId: cheque.accountId,
          chequeMovementId: movementId,
          documentNo: cheque.number,
          description: input.description,
          createdBy: me.id,
        });
        if (!incoming) await ensureNotNegative(tx, cash!, cheque.amount, "cashAccountId");
      }
      await audit(tx, { userId: me.id, action: "guncelle", entity: "cek", entityId: id, details: { islem: info.label, ...input }, ip: req.ip });
    });
    return { ok: true };
  });

  /** Yalnızca en son işlem geri alınabilir; cari ve kasa kayıtları da silinir. */
  app.delete("/api/cheques/:id/actions/:movementId", async (req) => {
    const me = requirePermission(req, "cek.duzenle");
    const { id, movementId } = parse(idParam.extend({ movementId: z.coerce.number().int().positive() }), req.params);
    await db.transaction(async (tx) => {
      await lockCheque(tx, id);
      const [last, previous] = await tx
        .select()
        .from(chequeMovements)
        .where(eq(chequeMovements.chequeId, id))
        .orderBy(desc(chequeMovements.id))
        .limit(2);
      if (last?.id !== movementId) throw new AppError(400, "Yalnızca en son işlem geri alınabilir. Sayfayı yenileyin.");
      if (!previous) throw new AppError(400, "İlk kayıt geri alınamaz; evrakı silebilirsiniz");
      await removeMovement(tx, movementId);
      await tx.update(cheques).set({ status: previous.status }).where(eq(cheques.id, id));
      await audit(tx, { userId: me.id, action: "guncelle", entity: "cek", entityId: id, details: { geriAlinan: last }, ip: req.ip });
    });
    return { ok: true };
  });

  app.delete("/api/cheques/:id", async (req) => {
    const me = requirePermission(req, "cek.duzenle");
    const { id } = parse(idParam, req.params);
    await db.transaction(async (tx) => {
      const cheque = await lockCheque(tx, id);
      const movement = await lastMovement(tx, id);
      if (movement.action !== "GIRIS") throw new AppError(400, "İşlem görmüş evrak silinemez. Önce işlemlerini geri alın.");
      await removeMovement(tx, movement.id);
      await tx.delete(cheques).where(eq(cheques.id, id));
      await audit(tx, { userId: me.id, action: "sil", entity: "cek", entityId: id, details: cheque, ip: req.ip });
    });
    return { ok: true };
  });
}

const listColumns = {
  id: cheques.id,
  type: cheques.type,
  direction: cheques.direction,
  status: cheques.status,
  number: cheques.number,
  accountId: cheques.accountId,
  bankName: cheques.bankName,
  drawer: cheques.drawer,
  date: cheques.date,
  dueDate: cheques.dueDate,
  amount: cheques.amount,
  currencyCode: cheques.currencyCode,
};

const base = (amount: string, rate: string) => new Decimal(amount).times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

async function lockCheque(tx: Tx, id: number): Promise<Cheque> {
  const [row] = await tx.select().from(cheques).where(eq(cheques.id, id)).for("update");
  if (!row) throw new AppError(404, "Çek ya da senet bulunamadı");
  return row;
}

async function lastMovement(tx: Tx, chequeId: number) {
  const [row] = await tx.select().from(chequeMovements).where(eq(chequeMovements.chequeId, chequeId)).orderBy(desc(chequeMovements.id)).limit(1);
  return row!;
}

async function ensureActiveAccount(tx: Tx, id: number) {
  const [account] = await tx.select({ active: accounts.active }).from(accounts).where(eq(accounts.id, id)).for("share");
  if (!account?.active) throw new AppError(400, "Seçilen cari kullanılamıyor", { accountId: "Aktif bir cari seçin" });
}

async function addMovement(
  tx: Tx,
  cheque: Cheque,
  m: { date: string; action: ChequeAction | "GIRIS"; status: string; accountId: number | null; cashAccountId?: number; description: string; userId: number },
) {
  const { userId, ...values } = m;
  const [row] = await tx.insert(chequeMovements).values({ ...values, chequeId: cheque.id, createdBy: userId }).returning({ id: chequeMovements.id });
  return row!.id;
}

/** Cari kaydı hep evrakın kendi kuruyla yazılır; böylece iade ve karşılıksızda ilk kayıt tam kapanır. */
async function postToAccount(
  tx: Tx,
  cheque: Cheque,
  chequeMovementId: number,
  p: { date: string; accountId: number; side: "A" | "B"; kind: string; userId: number },
) {
  await tx.insert(accountTransactions).values({
    accountId: p.accountId,
    date: p.date,
    kind: p.kind,
    direction: p.side,
    amount: cheque.amount,
    currencyCode: cheque.currencyCode,
    exchangeRate: cheque.exchangeRate,
    baseAmount: base(cheque.amount, cheque.exchangeRate),
    chequeMovementId,
    documentNo: cheque.number,
    description: `Vade: ${formatDate(cheque.dueDate)}`,
    createdBy: p.userId,
  });
}

/** İşlemi cari ve kasa kayıtlarıyla birlikte siler. */
async function removeMovement(tx: Tx, id: number) {
  await tx.delete(accountTransactions).where(eq(accountTransactions.chequeMovementId, id));
  const [entry] = await tx.select().from(cashTransactions).where(eq(cashTransactions.chequeMovementId, id));
  if (entry) {
    const [account] = await lockCashAccounts(tx, [entry.cashAccountId]);
    await tx.delete(cashTransactions).where(eq(cashTransactions.id, entry.id));
    if (entry.direction === "G") await ensureRemovable(tx, account!);
  }
  await tx.delete(chequeMovements).where(eq(chequeMovements.id, id));
}
