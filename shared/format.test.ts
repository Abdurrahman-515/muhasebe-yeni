import { describe, expect, it } from "vitest";
import { foldText, formatAmount, parseAmount } from "./format.ts";

describe("tutar biçimi", () => {
  it.each([
    ["1.234,56", "1234.56"],
    ["1234,5", "1234.5"],
    ["1.250", "1250"],
    ["1.250.000", "1250000"],
    ["12.5", "12.5"],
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

it("aramada Türkçe harfleri sadeleştirir", () => {
  expect(foldText("ŞİRKET Işık ÇÖĞÜ")).toBe("sirket isik cogu");
});
