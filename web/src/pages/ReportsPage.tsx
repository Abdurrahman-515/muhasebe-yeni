import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { currencyLabel, formatAmount, formatDate, formatPrice, formatQuantity, todayIso } from "../../../shared/format.ts";
import type { BalanceReport, IncomeReport, SalesReport, SalesRow, StockReport, VatReport } from "../../../shared/reports.ts";
import { UNITS, type Unit } from "../../../shared/validation.ts";
import { api } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Alert, Badge, Button, Card, Input, PageHeader, Spinner, table } from "../components/ui.tsx";

const REPORTS = {
  satis: { label: "Satış ve Kâr", path: "sales", range: true },
  kdv: { label: "KDV Özeti", path: "vat", range: true },
  gelir: { label: "Gelir ve Gider", path: "income", range: true },
  cari: { label: "Cari Bakiyeler", path: "balances", range: false },
  stok: { label: "Stok Değeri", path: "stock", range: false },
} as const;
type ReportKey = keyof typeof REPORTS;

const pad = (n: number) => String(n).padStart(2, "0");
/** Ayın son günü */
const monthEnd = (year: number, month: number) => `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;

function presets() {
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const [lastYear, lastMonth] = month === 1 ? [year - 1, 12] : [year, month - 1];
  return [
    { label: "Bugün", from: today, to: today },
    { label: "Bu ay", from: `${year}-${pad(month)}-01`, to: monthEnd(year, month) },
    { label: "Geçen ay", from: `${lastYear}-${pad(lastMonth)}-01`, to: monthEnd(lastYear, lastMonth) },
    { label: "Bu yıl", from: `${year}-01-01`, to: `${year}-12-31` },
  ];
}

export function ReportsPage() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const wanted = params.get("tur") ?? "";
  const key: ReportKey = wanted in REPORTS ? (wanted as ReportKey) : "satis";
  const report = REPORTS[key];
  const [range, setRange] = useState(() => ({ from: presets()[1]!.from, to: presets()[1]!.to }));
  const [day, setDay] = useState(todayIso);
  const valid = report.range ? Boolean(range.from && range.to) : Boolean(day);
  const dates = report.range ? `${formatDate(range.from)} - ${formatDate(range.to)}` : `${formatDate(day)} itibarıyla`;
  const query = new URLSearchParams(report.range ? range : { to: day }).toString();

  return (
    <div className="max-w-6xl print:max-w-none">
      <div className="mb-3 hidden text-sm print:block">
        <b>{me.companyName}</b> · {valid && dates}
      </div>
      <PageHeader
        title={report.label}
        actions={
          <span className="print:hidden">
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="size-4" /> Yazdır
            </Button>
          </span>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2 print:hidden">
        {(Object.keys(REPORTS) as ReportKey[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === key}
            onClick={() => setParams({ tur: k }, { replace: true })}
            className={`rounded-md border px-4 py-2 text-sm font-semibold ${
              k === key ? "border-brand-500 bg-brand-50 text-slate-900" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {REPORTS[k].label}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-slate-500 print:hidden">
        {report.range ? (
          <>
            {presets().map((p) => (
              <Button
                key={p.label}
                variant="secondary"
                aria-pressed={p.from === range.from && p.to === range.to}
                className={p.from === range.from && p.to === range.to ? "border-brand-500!" : ""}
                onClick={() => setRange({ from: p.from, to: p.to })}
              >
                {p.label}
              </Button>
            ))}
            <Input type="date" aria-label="Başlangıç tarihi" className="w-38!" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
            –
            <Input type="date" aria-label="Bitiş tarihi" className="w-38!" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          </>
        ) : (
          <>
            <Input type="date" aria-label="Tarih" className="w-38!" value={day} onChange={(e) => setDay(e.target.value)} />
            gün sonu itibarıyla
          </>
        )}
      </div>
      {valid ? <Report key={key} reportKey={key} path={`/api/reports/${report.path}?${query}`} /> : <Alert tone="amber">Tarih seçin.</Alert>}
    </div>
  );
}

function Report({ reportKey, path }: { reportKey: ReportKey; path: string }) {
  // Kayıtlar başka ekranlarda değiştiği için rapor her açılışta yeniden hesaplanır.
  const q = useQuery({ queryKey: ["reports", path], queryFn: () => api.get<unknown>(path), placeholderData: keepPreviousData, staleTime: 0 });
  if (q.isError) return <Alert>{q.error.message}</Alert>;
  if (q.isPending) return <Spinner />;
  switch (reportKey) {
    case "satis": return <Sales data={q.data as SalesReport} />;
    case "kdv": return <Vat data={q.data as VatReport} />;
    case "gelir": return <Income data={q.data as IncomeReport} />;
    case "cari": return <Balances data={q.data as BalanceReport} />;
    case "stok": return <Stock data={q.data as StockReport} />;
  }
}

const right = `${table.td} num text-right whitespace-nowrap`;
const rightHead = `${table.th} text-right`;
const tone = (value: string) => (value.startsWith("-") ? "text-red-700" : "");

function Tiles({ items }: { items: { label: string; value: ReactNode; tone?: string }[] }) {
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4">
      {items.map((t) => (
        <Card key={t.label} className="p-4">
          <div className="text-xs text-slate-500">{t.label}</div>
          <div className={`num text-lg font-semibold ${t.tone || "text-slate-900"}`}>{t.value}</div>
        </Card>
      ))}
    </div>
  );
}

function Empty({ columns, children }: { columns: number; children: ReactNode }) {
  return <tr><td colSpan={columns} className="p-8 text-center text-slate-500">{children}</td></tr>;
}

const Note = ({ children }: { children: ReactNode }) => <p className="mt-3 text-xs text-slate-500">{children}</p>;

function Sales({ data }: { data: SalesReport }) {
  const { can } = useAuth();
  const [view, setView] = useState<"urun" | "gun">("urun");
  const t = data.total;
  const unknown = data.products.filter((p) => !p.costKnown).length;
  const amounts = (r: SalesRow) => (
    <>
      <td className={right}>{formatAmount(r.net)}</td>
      <td className={right}>{formatAmount(r.cost)}</td>
      <td className={`${right} font-medium ${tone(r.profit)}`}>{formatAmount(r.profit)}</td>
      <td className={right}>{r.margin === null ? "—" : `%${formatQuantity(r.margin)}`}</td>
    </>
  );
  const heads = ["Satış", "Maliyet", "Kâr", "Kâr oranı"].map((h) => <th key={h} className={rightHead}>{h}</th>);
  return (
    <>
      <Tiles
        items={[
          { label: `Satış, KDV hariç (${t.invoiceCount} fatura)`, value: `${formatAmount(t.net)} TL` },
          { label: "Satılan malın maliyeti", value: `${formatAmount(t.cost)} TL` },
          { label: "Kâr", value: `${formatAmount(t.profit)} TL`, tone: tone(t.profit) || "text-emerald-700" },
          { label: "Kâr oranı", value: t.margin === null ? "—" : `%${formatQuantity(t.margin)}` },
        ]}
      />
      {unknown > 0 && (
        <div className="mb-4">
          <Alert tone="amber">
            {unknown} ürünün maliyeti bilinmiyor; kâr olduğundan yüksek görünüyor. Alış faturasını girin ya da ürün kartına alış fiyatı yazın.
          </Alert>
        </div>
      )}
      <div className="mb-3 flex gap-2 print:hidden">
        <Button variant={view === "urun" ? "primary" : "secondary"} onClick={() => setView("urun")}>Ürünlere göre</Button>
        <Button variant={view === "gun" ? "primary" : "secondary"} onClick={() => setView("gun")}>Günlere göre</Button>
      </div>
      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            {view === "urun" ? (
              <>
                <thead><tr><th className={table.th}>Ürün / hizmet</th><th className={rightHead}>Miktar</th>{heads}</tr></thead>
                <tbody>
                  {data.products.map((p) => (
                    <tr key={p.id} className={table.row}>
                      <td className={table.td}>
                        {can("stok.gor") ? <Link to={`/stok/${p.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{p.name}</Link> : p.name}{" "}
                        <span className="num text-slate-500">{p.code}</span> {!p.costKnown && <Badge tone="amber">Maliyet yok</Badge>}
                      </td>
                      <td className={right}>{formatQuantity(p.quantity)} {UNITS[p.unit as Unit]}</td>
                      {amounts(p)}
                    </tr>
                  ))}
                  {data.products.length === 0 && <Empty columns={6}>Bu dönemde satış yok.</Empty>}
                </tbody>
              </>
            ) : (
              <>
                <thead><tr><th className={table.th}>Tarih</th><th className={rightHead}>Fatura</th>{heads}</tr></thead>
                <tbody>
                  {data.days.map((d) => (
                    <tr key={d.date} className={table.row}>
                      <td className={`${table.td} num`}>{formatDate(d.date)}</td>
                      <td className={right}>{d.invoiceCount}</td>
                      {amounts(d)}
                    </tr>
                  ))}
                  {data.days.length === 0 && <Empty columns={6}>Bu dönemde satış yok.</Empty>}
                </tbody>
              </>
            )}
          </table>
        </div>
      </Card>
      <Note>
        Tutarlar TL ve KDV hariçtir; satış iadeleri düşülür. Maliyet, alış faturalarının ortalamasıdır; alış yoksa ürün kartındaki alış fiyatı kullanılır.
      </Note>
    </>
  );
}

function Vat({ data }: { data: VatReport }) {
  const carried = data.difference.startsWith("-");
  const cells = (r: VatReport["total"]) =>
    ([r.salesNet, r.salesVat, r.purchaseNet, r.purchaseVat] as const).map((v, i) => <td key={i} className={right}>{formatAmount(v)}</td>);
  return (
    <>
      <Tiles
        items={[
          { label: "Hesaplanan KDV (satış)", value: `${formatAmount(data.total.salesVat)} TL` },
          { label: "İndirilecek KDV (alış)", value: `${formatAmount(data.total.purchaseVat)} TL` },
          { label: carried ? "Sonraki döneme devreden" : "Ödenecek KDV", value: `${formatAmount(data.difference.replace("-", ""))} TL`, tone: carried ? "text-emerald-700" : "text-red-700" },
        ]}
      />
      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>KDV oranı</th>
                {["Satış matrahı", "Hesaplanan KDV", "Alış matrahı", "İndirilecek KDV"].map((h) => <th key={h} className={rightHead}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.rows.length > 0 && <tr className="bg-brand-50 font-semibold"><td className={table.td}>Toplam</td>{cells(data.total)}</tr>}
              {data.rows.map((r) => <tr key={r.rate} className={table.row}><td className={`${table.td} num`}>%{r.rate}</td>{cells(r)}</tr>)}
              {data.rows.length === 0 && <Empty columns={5}>Bu dönemde fatura yok.</Empty>}
            </tbody>
          </table>
        </div>
      </Card>
      <Note>
        Alış iadeleri satış, satış iadeleri alış tarafına yazılır. Önceki dönemden devreden KDV, tevkifat ve fatura olarak girilmeyen giderler dahil
        değildir; beyanname yerine geçmez.
      </Note>
    </>
  );
}

function Income({ data }: { data: IncomeReport }) {
  return (
    <>
      <Tiles
        items={[
          { label: "Satış kârı", value: `${formatAmount(data.grossProfit)} TL`, tone: tone(data.grossProfit) },
          { label: "Diğer gelirler", value: `${formatAmount(data.income)} TL` },
          { label: "Giderler", value: `${formatAmount(data.expense)} TL` },
          { label: "Tahmini net sonuç", value: `${formatAmount(data.result)} TL`, tone: tone(data.result) || "text-emerald-700" },
        ]}
      />
      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>Kategori</th>
                <th className={rightHead}>Kayıt</th>
                <th className={rightHead}>Gelir</th>
                <th className={rightHead}>Gider</th>
              </tr>
            </thead>
            <tbody>
              {data.categories.map((c) => (
                <tr key={c.kind + c.category} className={table.row}>
                  <td className={`${table.td} font-medium text-slate-900`}>{c.category}</td>
                  <td className={right}>{c.count}</td>
                  <td className={`${right} text-emerald-700`}>{c.kind === "GELIR" && formatAmount(c.total)}</td>
                  <td className={`${right} text-red-700`}>{c.kind === "GIDER" && formatAmount(c.total)}</td>
                </tr>
              ))}
              {data.categories.length === 0 && <Empty columns={4}>Bu dönemde gelir ya da gider kaydı yok.</Empty>}
            </tbody>
          </table>
        </div>
      </Card>
      <Note>
        Gelir ve giderler Kasa ve Banka'da bu türle girilen kayıtlardır, dövizliler TL karşılığıyla sayılır. Hizmet alış faturaları (elektrik, kargo vb.)
        gider sayılmaz; giderse Kasa ve Banka'dan girin.
      </Note>
    </>
  );
}

function Balances({ data }: { data: BalanceReport }) {
  const { can } = useAuth();
  const sums = (key: "receivable" | "payable") => {
    const list = data.totals.filter((t) => Number(t[key]) > 0);
    return list.length === 0 ? "Yok" : list.map((t) => <div key={t.currencyCode}>{formatAmount(t[key])} {currencyLabel(t.currencyCode)}</div>);
  };
  return (
    <>
      <Tiles
        items={[
          { label: "Bize borçlu olanlar (alacağımız)", value: sums("receivable"), tone: "text-emerald-700" },
          { label: "Bizim borcumuz", value: sums("payable"), tone: "text-red-700" },
        ]}
      />
      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>Cari</th>
                <th className={table.th}>Son hareket</th>
                <th className={rightHead}>Alacağımız</th>
                <th className={rightHead}>Borcumuz</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const money = `${formatAmount(r.balance.replace("-", ""))} ${currencyLabel(r.currencyCode)}`;
                const owed = r.balance.startsWith("-");
                return (
                  <tr key={`${r.accountId}/${r.currencyCode}`} className={table.row}>
                    <td className={table.td}>
                      {can("cari.gor") ? <Link to={`/cariler/${r.accountId}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{r.name}</Link> : r.name}{" "}
                      <span className="num text-slate-500">{r.code}</span>
                    </td>
                    <td className={`${table.td} num`}>{formatDate(r.lastDate)}</td>
                    <td className={`${right} text-emerald-700`}>{!owed && money}</td>
                    <td className={`${right} text-red-700`}>{owed && money}</td>
                  </tr>
                );
              })}
              {data.rows.length === 0 && <Empty columns={4}>Bu tarihte bakiyesi olan cari yok.</Empty>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function Stock({ data }: { data: StockReport }) {
  const { can } = useAuth();
  return (
    <>
      <Tiles
        items={[
          { label: "Stok değeri, KDV hariç", value: `${formatAmount(data.total)} TL` },
          { label: "Eksiye düşen ürün", value: data.negativeCount, tone: data.negativeCount ? "text-red-700" : "" },
          { label: "Maliyeti bilinmeyen ürün", value: data.unknownCount, tone: data.unknownCount ? "text-amber-700" : "" },
        ]}
      />
      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>Ürün</th>
                <th className={rightHead}>Miktar</th>
                <th className={rightHead}>Birim maliyet</th>
                <th className={rightHead}>Değer (TL)</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className={table.row}>
                  <td className={table.td}>
                    {can("stok.gor") ? <Link to={`/stok/${r.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{r.name}</Link> : r.name}{" "}
                    <span className="num text-slate-500">{r.code}</span>
                  </td>
                  <td className={`${right} ${tone(r.quantity)}`}>{formatQuantity(r.quantity)} {UNITS[r.unit as Unit]}</td>
                  <td className={right}>{r.unitCost === null ? "—" : formatPrice(r.unitCost)}</td>
                  <td className={`${right} font-medium`}>{r.value === null ? "—" : formatAmount(r.value)}</td>
                </tr>
              ))}
              {data.rows.length === 0 && <Empty columns={4}>Bu tarihte stokta ürün yok.</Empty>}
            </tbody>
          </table>
        </div>
      </Card>
      <Note>
        Bütün depoların toplamıdır. Birim maliyet alış faturalarının ortalamasıdır; alış yoksa ürün kartındaki alış fiyatı kullanılır. Eksiye düşen ve
        maliyeti bilinmeyen ürünler toplam değere katılmaz.
      </Note>
    </>
  );
}
