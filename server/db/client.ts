import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = ReturnType<typeof createDb>["db"];

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // Boştaki bir bağlantı koparsa (ör. veritabanı kapanırken) program çökmesin; havuz gerektiğinde yenisini açar.
  // Sorgu sırasındaki hatalar bundan etkilenmez, sorguyu yapan yere ulaşır.
  pool.on("error", (err) => console.error("Veritabanı bağlantısı koptu:", err.message));
  pool.on("connect", (client) => client.on("error", () => {}));
  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  return { db, pool };
}

export async function runMigrations(db: Db) {
  await migrate(db, { migrationsFolder: path.join(import.meta.dirname, "migrations") });
}
