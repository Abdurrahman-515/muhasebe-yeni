import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { DATA_DIR, loadLocalConfig } from "../config.ts";

const DB_NAME = "muhasebe";

/**
 * Programla birlikte gelen PostgreSQL'i başlatır ve bağlantı adresini döndürür.
 * DATABASE_URL tanımlıysa (ör. ileride internetteki sunucu) gömülü veritabanı kullanılmaz.
 */
export async function startDatabase(): Promise<{ url: string; stop: () => Promise<void> }> {
  if (process.env.DATABASE_URL) {
    return { url: process.env.DATABASE_URL, stop: async () => {} };
  }

  const { dbPassword, dbPort } = loadLocalConfig();
  const databaseDir = path.join(DATA_DIR, "db");
  const server = new EmbeddedPostgres({
    databaseDir,
    port: dbPort,
    user: "postgres",
    password: dbPassword,
    authMethod: "scram-sha-256",
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    // Veritabanı yalnızca bu bilgisayardan erişilebilir; diğer bilgisayarlar programın sunucusu üzerinden bağlanır.
    postgresFlags: ["-c", "listen_addresses=localhost"],
    onLog: () => {},
  });

  if (!existsSync(path.join(databaseDir, "PG_VERSION"))) {
    await server.initialise();
  }
  await server.start();

  const client = server.getPgClient("postgres", "localhost");
  await client.connect();
  const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [DB_NAME]);
  await client.end();
  if (!rowCount) await server.createDatabase(DB_NAME);

  const url = `postgres://postgres:${encodeURIComponent(dbPassword)}@localhost:${dbPort}/${DB_NAME}`;
  return { url, stop: () => server.stop() };
}

// NUMERIC alanlar metin olarak gelsin (kuruş hassasiyeti kaybolmasın); DATE alanları da metin.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
