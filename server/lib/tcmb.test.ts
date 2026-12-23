import { describe, expect, it } from "vitest";
import { fetchTcmbBulletin, parseTcmbXml } from "./tcmb.ts";

const xml = (tarih: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Tarih_Date Tarih="${tarih}" Date="12/19/2026" Bulten_No="2026/240">
  <Currency CrossOrder="0" Kod="USD" CurrencyCode="USD">
    <Unit>1</Unit><Isim>ABD DOLARI</Isim>
    <ForexBuying>42.1234</ForexBuying><ForexSelling>42.2001</ForexSelling>
    <BanknoteBuying>42.0939</BanknoteBuying><BanknoteSelling>42.2634</BanknoteSelling>
  </Currency>
  <Currency CrossOrder="11" Kod="JPY" CurrencyCode="JPY">
    <Unit>100</Unit><Isim>JAPON YENİ</Isim>
    <ForexBuying>27.0110</ForexBuying><ForexSelling>27.1900</ForexSelling>
    <BanknoteBuying></BanknoteBuying><BanknoteSelling></BanknoteSelling>
  </Currency>
  <Currency CrossOrder="20" Kod="XDR" CurrencyCode="XDR">
    <Unit>1</Unit><Isim>ÖZEL ÇEKME HAKKI</Isim>
    <ForexBuying>55.1</ForexBuying><ForexSelling></ForexSelling>
  </Currency>
</Tarih_Date>`;

describe("TCMB kurları", () => {
  it("bülteni çözer, 100 birimlik kurları 1 birime çevirir", () => {
    const b = parseTcmbXml(xml("19.12.2026"));
    expect(b.date).toBe("2026-12-19");
    expect(b.rates).toHaveLength(2);
    expect(b.rates[0]).toEqual({
      currencyCode: "USD",
      forexBuying: "42.123400",
      forexSelling: "42.200100",
      banknoteBuying: "42.093900",
      banknoteSelling: "42.263400",
    });
    expect(b.rates[1]).toMatchObject({ currencyCode: "JPY", forexBuying: "0.270110", banknoteBuying: null });
  });

  it("hafta sonu bülten yoksa önceki günlere gider", async () => {
    const urls: string[] = [];
    const fakeFetch = (async (url: string) => {
      urls.push(url);
      if (url.endsWith("19122026.xml")) return new Response(xml("19.12.2026"));
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const b = await fetchTcmbBulletin("2026-12-21", fakeFetch);
    expect(b.date).toBe("2026-12-19");
    expect(urls[0]).toBe("https://www.tcmb.gov.tr/kurlar/202612/21122026.xml");
    expect(urls).toHaveLength(3);
  });
});
