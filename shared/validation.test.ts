import { describe, expect, it } from "vitest";
import { companySchema, isValidTckn, isValidVkn, manualRateSchema } from "./validation.ts";

describe("vergi numarası", () => {
  it("geçerli VKN'yi kabul eder", () => {
    expect(isValidVkn("1234567890")).toBe(true);
  });
  it("kontrol hanesi yanlış VKN'yi reddeder", () => {
    expect(isValidVkn("1234567891")).toBe(false);
    expect(isValidVkn("123456789")).toBe(false);
  });
  it("geçerli TCKN'yi kabul eder, yanlışını reddeder", () => {
    expect(isValidTckn("10000000146")).toBe(true);
    expect(isValidTckn("10000000147")).toBe(false);
    expect(isValidTckn("00000000146")).toBe(false);
  });
  it("firma şemasında vergi no boş bırakılabilir", () => {
    const base = {
      name: "Deneme", title: "", taxOffice: "", taxNumber: "", tradeRegistryNo: "", mersisNo: "",
      address: "", district: "", city: "", postalCode: "", country: "Türkiye", phone: "", email: "", website: "",
    };
    expect(companySchema.safeParse(base).success).toBe(true);
    expect(companySchema.safeParse({ ...base, taxNumber: "1111111111" }).success).toBe(false);
  });
});

describe("elle kur girişi", () => {
  it("virgüllü kuru noktaya çevirir", () => {
    const r = manualRateSchema.parse({ currencyCode: "USD", date: "2026-12-21", forexBuying: "34,5", forexSelling: "34.6123" });
    expect(r.forexBuying).toBe("34.5");
  });
  it("sıfır veya harfli kuru reddeder", () => {
    expect(manualRateSchema.safeParse({ currencyCode: "USD", date: "2026-12-21", forexBuying: "0", forexSelling: "1" }).success).toBe(false);
    expect(manualRateSchema.safeParse({ currencyCode: "USD", date: "2026-12-21", forexBuying: "abc", forexSelling: "1" }).success).toBe(false);
  });
});
