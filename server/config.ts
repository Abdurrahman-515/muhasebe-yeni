import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const ROOT_DIR = path.resolve(import.meta.dirname, "..");
export const DATA_DIR = process.env.MUHASEBE_DATA_DIR ?? path.join(ROOT_DIR, "data");

/** Diğer bilgisayarların bağlanabilmesi için varsayılan olarak tüm ağ arayüzlerini dinler. */
export const HOST = process.env.HOST ?? "0.0.0.0";
export const PORT = Number(process.env.PORT ?? 4000);
export const IS_PROD = process.env.NODE_ENV === "production";

interface LocalConfig {
  dbPassword: string;
  dbPort: number;
}

/**
 * İlk çalıştırmada veri klasöründe rastgele bir veritabanı şifresi üretir ve saklar.
 */
export function loadLocalConfig(): LocalConfig {
  mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, "config.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as LocalConfig;
  const config: LocalConfig = { dbPassword: randomBytes(24).toString("hex"), dbPort: 54329 };
  writeFileSync(file, JSON.stringify(config, null, 2));
  return config;
}
