import { sql } from "drizzle-orm";
import { ADMIN_ROLE_NAME, ALL_PERMISSIONS } from "../../shared/permissions.ts";
import type { Db } from "./client.ts";
import { cashAccounts, currencies, roles, warehouses } from "./schema.ts";

/** Her açılışta çalışır; eksik temel kayıtları ekler, var olanlara dokunmaz (Yönetici yetkileri hariç). */
export async function seed(db: Db) {
  await db
    .insert(currencies)
    .values([
      { code: "TRY", name: "Türk Lirası", symbol: "₺", sortOrder: 0 },
      { code: "USD", name: "ABD Doları", symbol: "$", sortOrder: 1 },
      { code: "EUR", name: "Euro", symbol: "€", sortOrder: 2 },
      { code: "GBP", name: "İngiliz Sterlini", symbol: "£", active: false, sortOrder: 3 },
      { code: "CHF", name: "İsviçre Frangı", symbol: "CHF", active: false, sortOrder: 4 },
    ])
    .onConflictDoNothing();

  // Hiç depo yoksa stok girilebilmesi için bir tane açılır.
  await db.execute(
    sql`INSERT INTO ${warehouses} (name) SELECT 'Merkez Depo' WHERE NOT EXISTS (SELECT 1 FROM ${warehouses})`,
  );

  await db.execute(
    sql`INSERT INTO ${cashAccounts} (name, type, currency_code) SELECT 'Merkez Kasa', 'KASA', 'TRY' WHERE NOT EXISTS (SELECT 1 FROM ${cashAccounts})`,
  );

  // Yönetici rolü her zaman tüm yetkilere sahiptir; yeni bölümler eklendikçe yetkileri de güncellenir.
  await db
    .insert(roles)
    .values({
      name: ADMIN_ROLE_NAME,
      description: "Programdaki her şeye erişebilir",
      permissions: ALL_PERMISSIONS,
      isSystem: true,
    })
    .onConflictDoUpdate({
      target: roles.name,
      set: { permissions: ALL_PERMISSIONS, isSystem: true },
    });

  await db.execute(sql`DELETE FROM sessions WHERE expires_at < now()`);
}
