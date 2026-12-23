import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  varchar,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/** Firma bilgileri. Tek satır tutulur (id = 1). */
export const company = pgTable("company", {
  id: integer().primaryKey().default(1),
  name: text().notNull(),
  title: text().notNull().default(""),
  taxOffice: text().notNull().default(""),
  taxNumber: varchar({ length: 11 }).notNull().default(""),
  tradeRegistryNo: text().notNull().default(""),
  mersisNo: varchar({ length: 16 }).notNull().default(""),
  address: text().notNull().default(""),
  district: text().notNull().default(""),
  city: text().notNull().default(""),
  postalCode: varchar({ length: 10 }).notNull().default(""),
  country: text().notNull().default("Türkiye"),
  phone: text().notNull().default(""),
  email: text().notNull().default(""),
  website: text().notNull().default(""),
  baseCurrency: varchar({ length: 3 }).notNull().default("TRY"),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const roles = pgTable("roles", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull().unique(),
  description: text().notNull().default(""),
  permissions: text().array().notNull().default(sql`'{}'::text[]`),
  /** Sistem rolü (Yönetici) silinemez, yetkileri değiştirilemez. */
  isSystem: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  username: varchar({ length: 50 }).notNull().unique(),
  fullName: text().notNull(),
  passwordHash: text().notNull(),
  roleId: integer()
    .notNull()
    .references(() => roles.id),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
  lastLoginAt: timestamp({ withTimezone: true }),
});

export const sessions = pgTable(
  "sessions",
  {
    /** Çerezdeki jetonun SHA-256 özeti; jetonun kendisi saklanmaz. */
    id: varchar({ length: 64 }).primaryKey(),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ip: text().notNull().default(""),
    userAgent: text().notNull().default(""),
  },
  (t) => [index().on(t.userId)],
);

export const currencies = pgTable("currencies", {
  code: varchar({ length: 3 }).primaryKey(),
  name: text().notNull(),
  symbol: varchar({ length: 8 }).notNull(),
  active: boolean().notNull().default(true),
  sortOrder: smallint().notNull().default(0),
});

export const exchangeRates = pgTable(
  "exchange_rates",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    currencyCode: varchar({ length: 3 })
      .notNull()
      .references(() => currencies.code),
    date: date({ mode: "string" }).notNull(),
    forexBuying: numeric({ precision: 19, scale: 6 }).notNull(),
    forexSelling: numeric({ precision: 19, scale: 6 }).notNull(),
    banknoteBuying: numeric({ precision: 19, scale: 6 }),
    banknoteSelling: numeric({ precision: 19, scale: 6 }),
    /** TCMB veya MANUEL */
    source: varchar({ length: 10 }).notNull(),
    updatedBy: integer().references(() => users.id),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.currencyCode, t.date)],
);

/** Kim, ne zaman, neyi değiştirdi. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    userId: integer().references(() => users.id),
    action: varchar({ length: 40 }).notNull(),
    entity: varchar({ length: 40 }).notNull(),
    entityId: text(),
    details: jsonb(),
    ip: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.createdAt)],
);

export const settings = pgTable("settings", {
  key: varchar({ length: 60 }).primaryKey(),
  value: jsonb().notNull(),
});
