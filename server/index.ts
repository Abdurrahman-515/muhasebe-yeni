import { spawn } from "node:child_process";
import { desc, eq } from "drizzle-orm";
import { HOST, PORT } from "./config.ts";
import { createDb, runMigrations, type Db } from "./db/client.ts";
import { startDatabase } from "./db/postgres.ts";
import { exchangeRates } from "./db/schema.ts";
import { seed } from "./db/seed.ts";
import { buildApp } from "./app.ts";
import { todayInTurkey } from "./lib/dates.ts";
import { fetchAndSave } from "./routes/rates.ts";

/** Bugünün TCMB kurları yoksa arka planda çeker (internet yoksa sessizce vazgeçer). */
async function autoFetchRates(db: Db) {
  const today = todayInTurkey();
  const [latest] = await db
    .select({ date: exchangeRates.date })
    .from(exchangeRates)
    .where(eq(exchangeRates.source, "TCMB"))
    .orderBy(desc(exchangeRates.date))
    .limit(1);
  if (latest && latest.date >= today) return;
  await fetchAndSave(db, today, null).catch(() => {});
}

/** Programı Edge'in uygulama penceresinde (adres çubuğu olmadan) açar. */
function openAppWindow(url: string) {
  spawn("cmd", ["/c", "start", "", "msedge", `--app=${url}`], { detached: true, stdio: "ignore" }).unref();
}

async function main() {
  console.log("Veritabanı başlatılıyor...");
  const database = await startDatabase();
  const { db, pool } = createDb(database.url);
  await runMigrations(db);
  await seed(db);

  const app = await buildApp(db, { logger: process.env.LOG === "1" });
  await app.listen({ host: HOST, port: PORT });
  console.log(`Program hazır: http://localhost:${PORT}`);
  if (process.env.OPEN_WINDOW === "1") openAppWindow(`http://localhost:${PORT}`);

  void autoFetchRates(db);
  const timer = setInterval(() => void autoFetchRates(db), 30 * 60_000);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    await app.close();
    await pool.end();
    await database.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Program başlatılamadı:", err);
  process.exit(1);
});
