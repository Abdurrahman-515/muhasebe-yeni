import { describe, expect, it } from "vitest";
import { convertVat, lineAmounts, sumAmounts } from "./invoice.ts";

const calc = (quantity: string, unitPrice: string, discountRate: string, vatRate: number, included = false) => {
  const a = lineAmounts({ quantity, unitPrice, discountRate, vatRate }, included);
  return [a.discount.toFixed(2), a.net.toFixed(2), a.vat.toFixed(2), a.total.toFixed(2)];
};

describe("fatura hesabı", () => {
  it("KDV hariç", () => {
    expect(calc("3", "10", "0", 20)).toEqual(["0.00", "30.00", "6.00", "36.00"]);
    expect(calc("2,5".replace(",", "."), "19.99", "10", 10)).toEqual(["5.00", "44.98", "4.50", "49.48"]);
    expect(calc("1", "0.125", "0", 0)).toEqual(["0.00", "0.13", "0.00", "0.13"]);
  });
  it("KDV dahil: etiket fiyatı aynen korunur", () => {
    expect(calc("1", "219.90", "0", 20, true)).toEqual(["0.00", "183.25", "36.65", "219.90"]);
    expect(calc("3", "9.99", "0", 1, true)).toEqual(["0.00", "29.67", "0.30", "29.97"]);
  });
  it("%100 iskonto", () => expect(calc("1", "50", "100", 20)).toEqual(["50.00", "0.00", "0.00", "0.00"]));
  it("toplam, satırların toplamıdır", () => {
    const line = lineAmounts({ quantity: "1", unitPrice: "0.03", discountRate: "0", vatRate: 20 }, false);
    expect(sumAmounts([line, line, line]).vat.toFixed(2)).toBe("0.03");
  });
  it("fiyatı KDV dahil/hariç çevirir", () => {
    expect(convertVat("219.90", 20, false)).toBe("183.25");
    expect(convertVat("183.25", 20, true)).toBe("219.9");
  });
});
