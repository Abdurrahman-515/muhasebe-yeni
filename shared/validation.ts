import { chequeAction, CHEQUE_ACTIONS, type ChequeAction } from "./cheque.ts";
import { z } from "zod";
import { parseAmount, parseDecimal } from "./format.ts";
import { INVOICE_TYPES, type InvoiceType } from "./invoice.ts";
import { ALL_PERMISSIONS } from "./permissions.ts";

/** 10 haneli vergi kimlik numarası kontrol hanesi doğrulaması. */
export function isValidVkn(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  let total = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (Number(value[i]) + 9 - i) % 10;
    let p = (tmp * 2 ** (9 - i)) % 9;
    if (tmp !== 0 && p === 0) p = 9;
    total += p;
  }
  return (10 - (total % 10)) % 10 === Number(value[9]);
}

/** 11 haneli T.C. kimlik numarası doğrulaması (şahıs firmaları için). */
export function isValidTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const d = [...value].map(Number);
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const even = d[1]! + d[3]! + d[5]! + d[7]!;
  if ((((odd * 7 - even) % 10) + 10) % 10 !== d[9]) return false;
  return d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

const trimmed = (max: number) => z.string().trim().max(max);

const taxNumber = z
  .string()
  .trim()
  .refine((v) => v === "" || isValidVkn(v) || isValidTckn(v), {
    message: "Vergi no 10 haneli VKN ya da 11 haneli T.C. kimlik no olmalı",
  });

export const companySchema = z.object({
  name: trimmed(100).min(1, "Firma adı zorunlu"),
  title: trimmed(250),
  taxOffice: trimmed(100),
  taxNumber,
  tradeRegistryNo: trimmed(50),
  mersisNo: z
    .string()
    .trim()
    .refine((v) => v === "" || /^\d{16}$/.test(v), { message: "MERSİS no 16 haneli olmalı" }),
  address: trimmed(500),
  district: trimmed(100),
  city: trimmed(100),
  postalCode: trimmed(10),
  country: trimmed(100),
  phone: trimmed(50),
  email: z
    .string()
    .trim()
    .refine((v) => v === "" || z.email().safeParse(v).success, { message: "E-posta geçersiz" }),
  website: trimmed(200),
});
export type CompanyInput = z.infer<typeof companySchema>;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,50}$/, "Kullanıcı adı 3-50 karakter; harf, rakam, nokta, tire olabilir (Türkçe karakter olmadan)");

export const passwordSchema = z
  .string()
  .min(6, "Şifre en az 6 karakter olmalı")
  .max(200, "Şifre çok uzun");

export const setupSchema = z.object({
  company: companySchema,
  admin: z.object({
    fullName: trimmed(100).min(1, "Ad soyad zorunlu"),
    username: usernameSchema,
    password: passwordSchema,
  }),
});
export type SetupInput = z.infer<typeof setupSchema>;

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, "Kullanıcı adı girin"),
  password: z.string().min(1, "Şifre girin"),
});

export const userCreateSchema = z.object({
  fullName: trimmed(100).min(1, "Ad soyad zorunlu"),
  username: usernameSchema,
  password: passwordSchema,
  roleId: z.number().int().positive("Rol seçin"),
  active: z.boolean(),
});

export const userUpdateSchema = userCreateSchema.extend({
  /** Boş bırakılırsa şifre değişmez. */
  password: z.union([z.literal(""), passwordSchema]),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Mevcut şifreyi girin"),
  newPassword: passwordSchema,
});

export const roleSchema = z.object({
  name: trimmed(50).min(1, "Rol adı zorunlu"),
  description: trimmed(200),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])),
});

const rateValue = z
  .string()
  .trim()
  .transform((v) => v.replace(",", "."))
  .refine((v) => /^\d{1,12}(\.\d{1,6})?$/.test(v) && Number(v) > 0, {
    message: "Kur 0'dan büyük bir sayı olmalı (en fazla 6 ondalık)",
  });

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih YYYY-AA-GG biçiminde olmalı")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) && v >= "1900";
  }, "Geçersiz tarih");

export const manualRateSchema = z.object({
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  date: isoDate,
  forexBuying: rateValue,
  forexSelling: rateValue,
});

export const ACCOUNT_TYPES = { MUSTERI: "Müşteri", TEDARIKCI: "Tedarikçi", HER_IKISI: "Müşteri ve Tedarikçi" } as const;
export type AccountType = keyof typeof ACCOUNT_TYPES;

const optionalEmail = companySchema.shape.email;

export const accountSchema = z.object({
  /** Boş bırakılırsa sunucu sıradaki kodu verir. */
  code: trimmed(30),
  name: trimmed(250).min(1, "Cari adı / unvanı zorunlu"),
  type: z.enum(["MUSTERI", "TEDARIKCI", "HER_IKISI"], "Cari türünü seçin"),
  contactName: trimmed(100),
  taxOffice: trimmed(100),
  taxNumber,
  address: trimmed(500),
  district: trimmed(100),
  city: trimmed(100),
  phone: trimmed(50),
  email: optionalEmail,
  notes: trimmed(1000),
  currencyCode: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
  active: z.boolean(),
});
export type AccountInput = z.infer<typeof accountSchema>;

export const TRANSACTION_KINDS = { DEKONT: "Dekont", ACILIS: "Açılış (devir)" } as const;
export type TransactionKind = keyof typeof TRANSACTION_KINDS;

/** Türkçe yazılmış tutarı ("1.234,56") "1234.56" biçimine çevirir. */
const amountValue = z.string().transform((v, ctx) => {
  const parsed = parseAmount(v);
  if (parsed === null || Number(parsed) <= 0) {
    ctx.addIssue({ code: "custom", message: "Tutar 0'dan büyük olmalı, örn: 1.250,50" });
    return z.NEVER;
  }
  return parsed;
});

export const accountTransactionSchema = z.object({
  date: isoDate,
  kind: z.enum(["DEKONT", "ACILIS"], "İşlem türünü seçin"),
  direction: z.enum(["B", "A"], "Borç ya da alacak seçin"),
  amount: amountValue,
  currencyCode: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
  /** Boş bırakılırsa işlem tarihindeki döviz alış kuru kullanılır. */
  exchangeRate: z.union([z.string().trim().length(0), rateValue], "Kur 0'dan büyük bir sayı olmalı (en fazla 6 ondalık)"),
  documentNo: trimmed(50),
  description: trimmed(300),
});

export const PRODUCT_TYPES = { URUN: "Ürün", HIZMET: "Hizmet" } as const;
export type ProductType = keyof typeof PRODUCT_TYPES;

export const UNITS = {
  ADET: "Adet", KG: "Kg", GR: "Gram", LT: "Litre", MT: "Metre", M2: "m²", M3: "m³", PAKET: "Paket", KOLI: "Koli",
  KUTU: "Kutu", TAKIM: "Takım", SAAT: "Saat",
} as const;
export type Unit = keyof typeof UNITS;

export const VAT_RATES = [20, 10, 1, 0];

/** Boş bırakılabilen, 0 veya daha büyük sayı. */
const optionalNumber = (decimals: number, message: string) =>
  z.string().transform((v, ctx) => {
    const parsed = v.trim() === "" ? "0" : parseDecimal(v, decimals);
    if (parsed === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    return parsed;
  });
const price = optionalNumber(4, "Fiyat geçersiz, örn: 1.250,50 (en fazla 4 ondalık)");

export const productSchema = z.object({
  /** Boş bırakılırsa sunucu sıradaki kodu verir. */
  code: trimmed(30),
  barcode: trimmed(50),
  name: trimmed(250).min(1, "Ürün adı zorunlu"),
  type: z.enum(["URUN", "HIZMET"], "Tür seçin"),
  category: trimmed(100),
  unit: z.enum(Object.keys(UNITS) as [Unit, ...Unit[]], "Birim seçin"),
  vatRate: z.number().refine((v) => VAT_RATES.includes(v), "KDV oranı seçin"),
  purchasePrice: price,
  purchaseCurrency: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
  salePrice: price,
  saleCurrency: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
  saleVatIncluded: z.boolean(),
  minStock: optionalNumber(3, "Miktar geçersiz (en fazla 3 ondalık)"),
  notes: trimmed(1000),
  active: z.boolean(),
});
export type ProductInput = z.infer<typeof productSchema>;

export const warehouseSchema = z.object({
  name: trimmed(100).min(1, "Depo adı zorunlu"),
  active: z.boolean(),
});

export const STOCK_KINDS = {
  GIRIS: "Stok girişi",
  CIKIS: "Stok çıkışı",
  TRANSFER: "Depolar arası transfer",
  SAYIM: "Sayım",
  FIRE: "Fire / kayıp",
  ACILIS: "Açılış (devir)",
} as const;
export type StockKind = keyof typeof STOCK_KINDS;

export const stockMovementSchema = z
  .object({
    date: isoDate,
    kind: z.enum(Object.keys(STOCK_KINDS) as [StockKind, ...StockKind[]], "İşlem türünü seçin"),
    warehouseId: z.number().int().positive("Depo seçin"),
    /** Yalnızca transferde: malın gideceği depo */
    toWarehouseId: z.number().int().positive().nullable(),
    /** Sayımda, depoda sayılan miktar (0 olabilir); diğerlerinde hareket miktarı */
    quantity: z.string().transform((v, ctx) => {
      const parsed = parseDecimal(v, 3);
      if (parsed === null) {
        ctx.addIssue({ code: "custom", message: "Miktar geçersiz, örn: 12 ya da 2,5 (en fazla 3 ondalık)" });
        return z.NEVER;
      }
      return parsed;
    }),
    documentNo: trimmed(50),
    description: trimmed(300),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== "SAYIM" && Number(v.quantity) <= 0) {
      ctx.addIssue({ code: "custom", path: ["quantity"], message: "Miktar 0'dan büyük olmalı" });
    }
    if (v.kind === "TRANSFER" && (!v.toWarehouseId || v.toWarehouseId === v.warehouseId)) {
      ctx.addIssue({ code: "custom", path: ["toWarehouseId"], message: "Farklı bir hedef depo seçin" });
    }
  });

const invoiceLabels = Object.fromEntries(Object.entries(INVOICE_TYPES).map(([k, v]) => [k, v.label])) as Record<
  InvoiceType,
  string
>;
/** Ekstrelerde görünen tüm hareket adları: elle girilenler ve faturadan gelenler. */
export const TRANSACTION_LABELS = { ...TRANSACTION_KINDS, ...invoiceLabels, TAHSILAT: "Tahsilat", ODEME: "Ödeme",
  CEK_ALINDI: "Çek/senet alındı", CEK_VERILDI: "Çek/senet verildi", CEK_CIRO: "Çek/senet cirosu",
  CEK_IADE: "Çek/senet iadesi", CEK_KARSILIKSIZ: "Karşılıksız çek/senet",
};
export const STOCK_LABELS = { ...STOCK_KINDS, ...invoiceLabels };

export const invoiceLineSchema = z.object({
  productId: z.number().int().positive("Ürün seçin"),
  description: trimmed(250).min(1, "Ad zorunlu"),
  quantity: optionalNumber(3, "Miktar geçersiz").refine((v) => Number(v) > 0, "Miktar 0'dan büyük olmalı"),
  unitPrice: price,
  discountRate: optionalNumber(2, "İskonto geçersiz").refine((v) => Number(v) <= 100, "İskonto en çok %100"),
  vatRate: z.number().refine((v) => VAT_RATES.includes(v), "KDV oranı seçin"),
});

export const invoiceSchema = z
  .object({
    type: z.enum(Object.keys(INVOICE_TYPES) as [InvoiceType, ...InvoiceType[]], "Fatura türünü seçin"),
    /** Boş bırakılırsa sıradaki numara verilir. */
    number: trimmed(30),
    accountId: z.number("Cari seçin").int().positive("Cari seçin"),
    warehouseId: z.number("Depo seçin").int().positive("Depo seçin"),
    date: isoDate,
    /** Boşsa fatura tarihi */
    dueDate: z.union([z.literal(""), isoDate], "Geçersiz tarih"),
    currencyCode: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
    exchangeRate: z.union([z.string().trim().length(0), rateValue], "Kur 0'dan büyük bir sayı olmalı (en fazla 6 ondalık)"),
    vatIncluded: z.boolean(),
    notes: trimmed(1000),
    lines: z.array(invoiceLineSchema).min(1, "En az bir ürün ekleyin").max(500, "En çok 500 satır girilebilir"),
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.date, { path: ["dueDate"], message: "Vade, fatura tarihinden önce olamaz" });
export type InvoiceInput = z.infer<typeof invoiceSchema>;

export const CASH_ACCOUNT_TYPES = { KASA: "Kasa", BANKA: "Banka" } as const;
export type CashAccountType = keyof typeof CASH_ACCOUNT_TYPES;

/** IBAN kontrol hanesi doğrulaması (mod 97). */
export function isValidIban(value: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value) || (value.startsWith("TR") && value.length !== 26)) return false;
  let rest = 0;
  for (const c of value.slice(4) + value.slice(0, 4)) {
    for (const digit of String(parseInt(c, 36))) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

export const cashAccountSchema = z.object({
  name: trimmed(100).min(1, "Hesap adı zorunlu"),
  type: z.enum(["KASA", "BANKA"], "Tür seçin"),
  currencyCode: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
  bankName: trimmed(100),
  iban: z
    .string()
    .transform((v) => v.replace(/\s/g, "").toUpperCase())
    .refine((v) => v === "" || isValidIban(v), "IBAN hatalı"),
  active: z.boolean(),
});
export type CashAccountInput = z.infer<typeof cashAccountSchema>;

export const CASH_KINDS = {
  TAHSILAT: "Tahsilat (cariden para girişi)",
  ODEME: "Ödeme (cariye para çıkışı)",
  GIDER: "Gider",
  GELIR: "Diğer gelir",
  TRANSFER: "Hesaplar arası transfer",
  ACILIS: "Açılış (devir)",
} as const;
export type CashKind = keyof typeof CASH_KINDS;
/** Listelerde görünen kısa adlar */
export const CASH_LABELS: Record<CashKind | "CEK_TAHSIL" | "CEK_ODEME", string> = {
  TAHSILAT: "Tahsilat", ODEME: "Ödeme", GIDER: "Gider", GELIR: "Gelir", TRANSFER: "Transfer", ACILIS: "Açılış (devir)",
  CEK_TAHSIL: "Çek/senet tahsili", CEK_ODEME: "Çek/senet ödemesi",
};

const optionalAmount = optionalNumber(2, "Tutar geçersiz, örn: 1.250,50");

export const cashTransactionSchema = z
  .object({
    kind: z.enum(Object.keys(CASH_KINDS) as [CashKind, ...CashKind[]], "İşlem türünü seçin"),
    cashAccountId: z.number("Hesap seçin").int().positive("Hesap seçin"),
    date: isoDate,
    /** Seçilen hesabın para biriminde */
    amount: amountValue,
    /** Hesap dövizliyse kur; boşsa günün kuru */
    exchangeRate: z.union([z.string().trim().length(0), rateValue], "Kur 0'dan büyük bir sayı olmalı (en fazla 6 ondalık)"),
    /** Transferde paranın gideceği hesap */
    toCashAccountId: z.number().int().positive().nullable(),
    /** Tahsilat ve ödemede cari ve carinin hangi para birimindeki bakiyesine işleneceği */
    accountId: z.number().int().positive().nullable(),
    accountCurrency: z.string().regex(/^([A-Z]{3})?$/),
    /** Karşı taraftaki tutar (para birimleri farklıysa); 0 ya da boşsa kurla hesaplanır */
    otherAmount: optionalAmount,
    category: trimmed(100),
    documentNo: trimmed(50),
    description: trimmed(300),
  })
  .superRefine((v, ctx) => {
    const need = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if ((v.kind === "TAHSILAT" || v.kind === "ODEME") && !v.accountId) need("accountId", "Cari seçin");
    if ((v.kind === "GELIR" || v.kind === "GIDER") && !v.category) need("category", "Kategori yazın");
    if (v.kind === "TRANSFER" && (!v.toCashAccountId || v.toCashAccountId === v.cashAccountId)) {
      need("toCashAccountId", "Farklı bir hesap seçin");
    }
  });

export const chequeSchema = z.object({
  type: z.enum(["CEK", "SENET"], "Çek ya da senet seçin"),
  direction: z.enum(["A", "V"], "Alınan ya da verilen seçin"),
  number: trimmed(50),
  accountId: z.number("Cari seçin").int().positive("Cari seçin"),
  bankName: trimmed(100),
  drawer: trimmed(150),
  date: isoDate,
  dueDate: isoDate,
  amount: amountValue,
  currencyCode: z.string().regex(/^[A-Z]{3}$/, "Para birimi seçin"),
  /** Boşsa günün kuru */
  exchangeRate: z.union([z.string().trim().length(0), rateValue], "Kur 0'dan büyük bir sayı olmalı (en fazla 6 ondalık)"),
  notes: trimmed(500),
});
export type ChequeInput = z.infer<typeof chequeSchema>;

export const chequeActionSchema = z
  .object({
    action: z.enum(Object.keys(CHEQUE_ACTIONS) as [ChequeAction, ...ChequeAction[]], "İşlem seçin"),
    date: isoDate,
    cashAccountId: z.number().int().positive().nullable(),
    accountId: z.number().int().positive().nullable(),
    description: trimmed(300),
  })
  .superRefine((v, ctx) => {
    const { needs } = chequeAction(v.action);
    if (needs === "account" && !v.accountId) ctx.addIssue({ code: "custom", path: ["accountId"], message: "Cari seçin" });
    if ((needs === "cash" || needs === "bank") && !v.cashAccountId) {
      ctx.addIssue({ code: "custom", path: ["cashAccountId"], message: "Hesap seçin" });
    }
  });

/** Hızlı satış: fiyatlar TL ve KDV dahil, tarih bugün. Ödenmeyen kısım seçilen cariye veresiye yazılır. */
export const quickSaleSchema = z.object({
  warehouseId: z.number("Depo seçin").int().positive("Depo seçin"),
  /** Boşsa satış "Perakende Müşteri" kartına işlenir. */
  accountId: z.number().int().positive().nullable(),
  payments: z.array(z.object({ cashAccountId: z.number("Hesap seçin").int().positive("Hesap seçin"), amount: amountValue })).max(5),
  notes: trimmed(1000),
  lines: z.array(invoiceLineSchema).min(1, "En az bir ürün ekleyin").max(500, "En çok 500 satır girilebilir"),
});
