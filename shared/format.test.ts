import { describe, expect, it } from "vitest";
import { foldText, formatAmount, formatPrice, formatQuantity, parseAmount, parseDecimal } from "./format.ts";

describe("tutar biçimi", () => {
  it.each([
    ["1.234,56", "1234.56"],
    ["1234,5", "1234.5"],
    ["1.250", "1250"],
    ["1.250.000", "1250000"],
    ["12.5", "12.5"],
    ["0.25", "0.25"],
    ["0.250", null],
    [" 100 ", "100"],
    ["1,234", null],
    ["1.25,00", null],
    ["12a", null],
    ["-5", null],
    ["", null],
  ])("%s -> %s", (input, expected) => expect(parseAmount(input)).toBe(expected));

  it("kuruş kaybetmeden yazar", () => {
    expect(formatAmount("12345678901234567.89")).toBe("12.345.678.901.234.567,89");
    expect(formatAmount("-1234.5")).toBe("-1.234,50");
  });
});

it("miktar ve fiyatı okur ve yazar", () => {
  expect(parseDecimal("0.250", 3)).toBe("0.250");
  expect(parseDecimal("1,250", 3)).toBe("1.250");
  expect(parseDecimal("1.250", 3)).toBe("1250");
  expect(formatQuantity("1250.500")).toBe("1.250,5");
  expect(formatPrice("3.1250")).toBe("3,125");
  expect(formatPrice("3.0000")).toBe("3,00");
});

it("aramada Türkçe harfleri sadeleştirir", () => {
  expect(foldText("ŞİRKET Işık ÇÖĞÜ")).toBe("sirket isik cogu");
});
