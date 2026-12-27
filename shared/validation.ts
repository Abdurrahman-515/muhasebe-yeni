import { z } from "zod";
import { parseAmount } from "./format.ts";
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
