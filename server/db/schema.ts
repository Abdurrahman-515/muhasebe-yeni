import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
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
  uuid,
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

/** Cari hesap kartları (müşteri ve tedarikçiler). */
export const accounts = pgTable("accounts", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  code: varchar({ length: 30 }).notNull().unique(),
  name: text().notNull(),
  /** MUSTERI, TEDARIKCI veya HER_IKISI */
  type: varchar({ length: 10 }).notNull(),
  contactName: text().notNull().default(""),
  taxOffice: text().notNull().default(""),
  taxNumber: varchar({ length: 11 }).notNull().default(""),
  address: text().notNull().default(""),
  district: text().notNull().default(""),
  city: text().notNull().default(""),
  phone: text().notNull().default(""),
  email: text().notNull().default(""),
  notes: text().notNull().default(""),
  /** Yeni hareketlerde önerilen para birimi; hesap başka para birimleriyle de çalışabilir. */
  currencyCode: varchar({ length: 3 })
    .notNull()
    .default("TRY")
    .references(() => currencies.code),
  active: boolean().notNull().default(true),
  /** Aramada kullanılan, küçük harfe ve Türkçe karaktersiz hale çevrilmiş metin. */
  searchText: text().notNull().default(""),
  createdAt: createdAt(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Cari hesap hareketleri. Bakiye saklanmaz, her zaman bu tablodan hesaplanır. */
export const accountTransactions = pgTable(
  "account_transactions",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    accountId: integer()
      .notNull()
      .references(() => accounts.id),
    date: date({ mode: "string" }).notNull(),
    /** ACILIS, DEKONT ya da fatura türü (SATIS, ALIS, ...); sonraki aşamalarda tahsilat vb. eklenecek. */
    kind: varchar({ length: 20 }).notNull(),
    /** B: borç (cari bize borçlanır), A: alacak (cari bizden alacaklanır) */
    direction: varchar({ length: 1 }).notNull(),
    amount: numeric({ precision: 19, scale: 2 }).notNull(),
    currencyCode: varchar({ length: 3 })
      .notNull()
      .references(() => currencies.code),
    exchangeRate: numeric({ precision: 19, scale: 6 }).notNull(),
    /** İşlem tarihindeki kurla TL karşılığı */
    baseAmount: numeric({ precision: 19, scale: 2 }).notNull(),
    /** Hareketi oluşturan fatura; elle girilenlerde boş */
    invoiceId: integer().references(() => invoices.id),
    /** Hareketi oluşturan tahsilat ya da ödeme */
    cashTransactionId: integer().references(() => cashTransactions.id),
    /** Hareketi oluşturan çek/senet işlemi */
    chequeMovementId: integer().references(() => chequeMovements.id),
    documentNo: text().notNull().default(""),
    description: text().notNull().default(""),
    createdBy: integer().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.cashTransactionId),
    index().on(t.chequeMovementId),
    index().on(t.invoiceId),
    index().on(t.accountId, t.currencyCode, t.date),
    check("account_transactions_direction_check", sql`${t.direction} IN ('B', 'A')`),
    check("account_transactions_amount_check", sql`${t.amount} > 0`),
  ],
);

export const warehouses = pgTable("warehouses", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull().unique(),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
});

/** Ürün ve hizmet kartları. */
export const products = pgTable("products", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  code: varchar({ length: 30 }).notNull().unique(),
  barcode: varchar({ length: 50 }).unique(),
  name: text().notNull(),
  /** URUN veya HIZMET; hizmetin stoğu tutulmaz. */
  type: varchar({ length: 10 }).notNull(),
  category: text().notNull().default(""),
  unit: varchar({ length: 10 }).notNull(),
  vatRate: smallint().notNull(),
  /** KDV hariç alış fiyatı */
  purchasePrice: numeric({ precision: 19, scale: 4 }).notNull().default("0"),
  purchaseCurrency: varchar({ length: 3 })
    .notNull()
    .default("TRY")
    .references(() => currencies.code),
  salePrice: numeric({ precision: 19, scale: 4 }).notNull().default("0"),
  saleCurrency: varchar({ length: 3 })
    .notNull()
    .default("TRY")
    .references(() => currencies.code),
  saleVatIncluded: boolean().notNull().default(false),
  /** Stok bu miktara inince uyarılır; 0 ise uyarı yok. */
  minStock: numeric({ precision: 19, scale: 3 }).notNull().default("0"),
  notes: text().notNull().default(""),
  active: boolean().notNull().default(true),
  searchText: text().notNull().default(""),
  createdAt: createdAt(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Stok hareketleri. Miktar saklanmaz, her zaman bu tablodan hesaplanır. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    productId: integer()
      .notNull()
      .references(() => products.id),
    warehouseId: integer()
      .notNull()
      .references(() => warehouses.id),
    date: date({ mode: "string" }).notNull(),
    /** ACILIS, GIRIS, CIKIS, FIRE, SAYIM, TRANSFER ya da fatura türü (SATIS, ALIS, ...) */
    kind: varchar({ length: 20 }).notNull(),
    /** G: giriş, C: çıkış */
    direction: varchar({ length: 1 }).notNull(),
    quantity: numeric({ precision: 19, scale: 3 }).notNull(),
    /** Depolar arası transferin çıkış ve giriş satırlarını birbirine bağlar. */
    transferId: uuid(),
    /** Hareketi oluşturan fatura; elle girilenlerde boş */
    invoiceId: integer().references(() => invoices.id),
    documentNo: text().notNull().default(""),
    description: text().notNull().default(""),
    createdBy: integer().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.invoiceId),
    index().on(t.productId, t.date),
    index().on(t.warehouseId),
    check("stock_movements_direction_check", sql`${t.direction} IN ('G', 'C')`),
    check("stock_movements_quantity_check", sql`${t.quantity} > 0`),
  ],
);

/** Faturalar. Tutarlar fatura para birimindedir; iptal edilen fatura silinmez, cari ve stok etkisi kaldırılır. */
export const invoices = pgTable(
  "invoices",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    /** SATIS, ALIS, SATIS_IADE veya ALIS_IADE */
    type: varchar({ length: 20 }).notNull(),
    number: varchar({ length: 30 }).notNull(),
    accountId: integer()
      .notNull()
      .references(() => accounts.id),
    warehouseId: integer()
      .notNull()
      .references(() => warehouses.id),
    date: date({ mode: "string" }).notNull(),
    dueDate: date({ mode: "string" }).notNull(),
    currencyCode: varchar({ length: 3 })
      .notNull()
      .references(() => currencies.code),
    exchangeRate: numeric({ precision: 19, scale: 6 }).notNull(),
    /** Satırlardaki birim fiyatlara KDV dahil mi */
    vatIncluded: boolean().notNull(),
    discountTotal: numeric({ precision: 19, scale: 2 }).notNull(),
    netTotal: numeric({ precision: 19, scale: 2 }).notNull(),
    vatTotal: numeric({ precision: 19, scale: 2 }).notNull(),
    grandTotal: numeric({ precision: 19, scale: 2 }).notNull(),
    /** Genel toplamın TL karşılığı */
    baseTotal: numeric({ precision: 19, scale: 2 }).notNull(),
    notes: text().notNull().default(""),
    /** Hızlı satış ekranından, tahsilatıyla birlikte girildi */
    quickSale: boolean().notNull().default(false),
    cancelledAt: timestamp({ withTimezone: true }),
    createdBy: integer().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.date), index().on(t.accountId)],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    invoiceId: integer()
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    position: smallint().notNull(),
    productId: integer()
      .notNull()
      .references(() => products.id),
    /** Faturada yazan ad ve birim; kart sonradan değişse de fatura değişmez. */
    description: text().notNull(),
    unit: varchar({ length: 10 }).notNull(),
    quantity: numeric({ precision: 19, scale: 3 }).notNull(),
    unitPrice: numeric({ precision: 19, scale: 4 }).notNull(),
    discountRate: numeric({ precision: 5, scale: 2 }).notNull(),
    vatRate: smallint().notNull(),
    netAmount: numeric({ precision: 19, scale: 2 }).notNull(),
    vatAmount: numeric({ precision: 19, scale: 2 }).notNull(),
    totalAmount: numeric({ precision: 19, scale: 2 }).notNull(),
  },
  (t) => [index().on(t.invoiceId), index().on(t.productId)],
);

/** Kasalar ve banka hesapları. Her hesap tek para birimiyle çalışır. */
export const cashAccounts = pgTable("cash_accounts", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull().unique(),
  /** KASA veya BANKA; kasa eksiye düşemez, banka hesabı düşebilir. */
  type: varchar({ length: 10 }).notNull(),
  currencyCode: varchar({ length: 3 })
    .notNull()
    .references(() => currencies.code),
  bankName: text().notNull().default(""),
  iban: varchar({ length: 34 }).notNull().default(""),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
});

/** Kasa ve banka hareketleri. Bakiye saklanmaz, her zaman bu tablodan hesaplanır. */
export const cashTransactions = pgTable(
  "cash_transactions",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    cashAccountId: integer()
      .notNull()
      .references(() => cashAccounts.id),
    date: date({ mode: "string" }).notNull(),
    /** TAHSILAT, ODEME, GELIR, GIDER, TRANSFER, ACILIS, CEK_TAHSIL veya CEK_ODEME */
    kind: varchar({ length: 20 }).notNull(),
    /** G: giriş, C: çıkış */
    direction: varchar({ length: 1 }).notNull(),
    /** Hesabın para biriminde */
    amount: numeric({ precision: 19, scale: 2 }).notNull(),
    exchangeRate: numeric({ precision: 19, scale: 6 }).notNull(),
    baseAmount: numeric({ precision: 19, scale: 2 }).notNull(),
    /** Tahsilat ve ödemede cari */
    accountId: integer().references(() => accounts.id),
    /** Hızlı satışın tahsilatıysa faturası */
    invoiceId: integer().references(() => invoices.id),
    /** Gelir ve giderde kategori (kira, elektrik vb.) */
    category: text().notNull().default(""),
    /** Hesaplar arası transferin çıkış ve giriş satırlarını birbirine bağlar. */
    transferId: uuid(),
    /** Hareketi oluşturan çek/senet işlemi */
    chequeMovementId: integer().references(() => chequeMovements.id),
    documentNo: text().notNull().default(""),
    description: text().notNull().default(""),
    createdBy: integer().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.cashAccountId, t.date),
    index().on(t.invoiceId),
    index().on(t.chequeMovementId),
    index().on(t.date),
    index().on(t.accountId),
    check("cash_transactions_direction_check", sql`${t.direction} IN ('G', 'C')`),
    check("cash_transactions_amount_check", sql`${t.amount} > 0`),
  ],
);

/** Alınan ve verilen çek ve senetler. */
export const cheques = pgTable(
  "cheques",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    /** CEK veya SENET */
    type: varchar({ length: 10 }).notNull(),
    /** A: alınan, V: verilen */
    direction: varchar({ length: 1 }).notNull(),
    /** Son işlemin getirdiği durum; adları shared/cheque.ts içinde */
    status: varchar({ length: 20 }).notNull(),
    number: text().notNull().default(""),
    /** Alınan evrakta veren, verilen evrakta alan cari */
    accountId: integer()
      .notNull()
      .references(() => accounts.id),
    bankName: text().notNull().default(""),
    /** Asıl borçlu (cariden farklıysa) */
    drawer: text().notNull().default(""),
    date: date({ mode: "string" }).notNull(),
    dueDate: date({ mode: "string" }).notNull(),
    amount: numeric({ precision: 19, scale: 2 }).notNull(),
    currencyCode: varchar({ length: 3 })
      .notNull()
      .references(() => currencies.code),
    exchangeRate: numeric({ precision: 19, scale: 6 }).notNull(),
    notes: text().notNull().default(""),
    createdBy: integer().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.direction, t.status, t.dueDate),
    index().on(t.accountId),
    check("cheques_direction_check", sql`${t.direction} IN ('A', 'V')`),
    check("cheques_amount_check", sql`${t.amount} > 0`),
  ],
);

/** Çek ve senedin geçmişi: kayıt, bankaya verme, tahsil, ciro, iade, karşılıksız, ödeme. */
export const chequeMovements = pgTable(
  "cheque_movements",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    chequeId: integer()
      .notNull()
      .references(() => cheques.id),
    date: date({ mode: "string" }).notNull(),
    action: varchar({ length: 20 }).notNull(),
    /** İşlemden sonraki durum */
    status: varchar({ length: 20 }).notNull(),
    accountId: integer().references(() => accounts.id),
    cashAccountId: integer().references(() => cashAccounts.id),
    description: text().notNull().default(""),
    createdBy: integer().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.chequeId)],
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
