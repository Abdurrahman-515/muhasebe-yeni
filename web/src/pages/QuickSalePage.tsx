import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Decimal } from "decimal.js";
import { Minus, Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatAmount, formatPrice, formatQuantity, parseDecimal, todayIso } from "../../../shared/format.ts";
import { lineAmounts, sumAmounts } from "../../../shared/invoice.ts";
import { UNITS, type Unit } from "../../../shared/validation.ts";
import { api, ApiError, type CashAccount, type PickAccount, type PickProduct, type QuickSaleReceipt, type QuickSalesToday, type Warehouse } from "../api.ts";
import { AccountPicker } from "../components/AccountPicker.tsx";
import { Combobox } from "../components/Combobox.tsx";
import { InvoiceLink } from "../components/InvoiceLink.tsx";
import { StockWarning, stockOf, type LineStock } from "../components/StockWarning.tsx";
import { Receipt } from "../components/Receipt.tsx";
import { Alert, Badge, Button, Card, Dialog, Field, Input, PageHeader, Select, Spinner, table, useToast } from "../components/ui.tsx";

const METHODS = { NAKIT: "Nakit", KART: "Kart", PARCALI: "Parçalı", VERESIYE: "Veresiye" } as const;
type Method = keyof typeof METHODS;

interface Line {
  productId: number;
  description: string;
  unit: Unit;
  quantity: string;
  unitPrice: string;
  vatRate: number;
  stock: LineStock | null;
}

export function QuickSalePage() {
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.get<Warehouse[]>("/api/warehouses") });
  const cash = useQuery({ queryKey: ["cash", "accounts"], queryFn: () => api.get<CashAccount[]>("/api/cash-accounts") });
  const error = warehouses.error ?? cash.error;
  if (error) return <Alert>{error.message}</Alert>;
  if (!warehouses.data || !cash.data) return <Spinner />;
  return (
    <QuickSale
      warehouses={warehouses.data.filter((w) => w.active)}
      cashAccounts={cash.data.filter((a) => a.active && a.currencyCode === "TRY")}
    />
  );
}

function QuickSale({ warehouses, cashAccounts }: { warehouses: Warehouse[]; cashAccounts: CashAccount[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const drawers = cashAccounts.filter((a) => a.type === "KASA");
  const banks = cashAccounts.filter((a) => a.type === "BANKA");
  // Depo, kasa ve banka seçimi satıştan satışa korunur.
  const [warehouseId, setWarehouseId] = useState(String(warehouses[0]?.id ?? ""));
  const [drawerId, setDrawerId] = useState(String(drawers[0]?.id ?? ""));
  const [bankId, setBankId] = useState(String(banks[0]?.id ?? ""));
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState("");
  const [account, setAccount] = useState<PickAccount | null>(null);
  const [method, setMethod] = useState<Method>("NAKIT");
  const [received, setReceived] = useState("");
  const [split, setSplit] = useState({ cash: "", card: "" });
  const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ sale: QuickSaleReceipt; change: Decimal | null } | null>(null);
  /** Değişince ürün kutusu yenilenir ve imleç oraya döner. */
  const [saleNo, setSaleNo] = useState(0);

  const today = useQuery({ queryKey: ["quick-sales", "today"], queryFn: () => api.get<QuickSalesToday>("/api/quick-sales/today") });

  const discountRate = parseDecimal(discount, 2) ?? "0";
  const amounts = lines.map((l) =>
    lineAmounts(
      { quantity: parseDecimal(l.quantity, 3) ?? "0", unitPrice: parseDecimal(l.unitPrice, 4) ?? "0", discountRate, vatRate: l.vatRate },
      true,
    ),
  );
  const total = sumAmounts(amounts).total;
  const receivedAmount = parseDecimal(received, 2);
  const change = method === "NAKIT" && receivedAmount ? new Decimal(receivedAmount).minus(total) : null;
  const splitPaid = new Decimal(parseDecimal(split.cash, 2) ?? 0).plus(parseDecimal(split.card, 2) ?? 0);
  const splitLeft = total.minus(splitPaid);

  const changeLines = (update: (lines: Line[]) => Line[]) => {
    setLines(update);
    setError(null);
  };
  const setLine = (id: number, patch: Partial<Line>) => changeLines((ls) => ls.map((l) => (l.productId === id ? { ...l, ...patch } : l)));
  const step = (l: Line, by: number) => {
    const next = new Decimal(parseDecimal(l.quantity, 3) ?? 0).plus(by);
    if (next.gt(0)) setLine(l.productId, { quantity: formatQuantity(next.toFixed(3)) });
  };

  const addProduct = (p: PickProduct) => {
    if (p.unitPrice === null) toast("Döviz kuru bulunamadığı için fiyatı elle girin", "error");
    changeLines((ls) => {
      const same = ls.find((l) => l.productId === p.id);
      const rest = ls.filter((l) => l !== same);
      const quantity = new Decimal((same && parseDecimal(same.quantity, 3)) ?? 0).plus(1);
      const line = same ?? {
        productId: p.id, description: p.name, unit: p.unit, vatRate: p.vatRate, unitPrice: p.unitPrice === null ? "" : formatPrice(p.unitPrice),
      };
      // Son okutulan ürün en üstte
      return [{ ...line, stock: stockOf(p, warehouseId), quantity: formatQuantity(quantity.toFixed(3)) }, ...rest];
    });
  };

  const productParams = (search: string) =>
    new URLSearchParams({
      search, type: "SATIS", currency: "TRY", rate: "", date: todayIso(), vatIncluded: "1", warehouse: warehouseId,
    }).toString();

  const clear = () => {
    setLines([]);
    setDiscount("");
    setAccount(null);
    setMethod("NAKIT");
    setReceived("");
    setSplit({ cash: "", card: "" });
    setError(null);
    setSaleNo((n) => n + 1);
  };

  // Pencere açıkken kutu odak alamaz; kapanırken yenilenir ki sonraki barkod doğrudan okutulabilsin.
  const nextSale = () => {
    setDone(null);
    setSaleNo((n) => n + 1);
  };

  const problem =
    lines.length === 0
      ? "Önce ürün ekleyin"
      : method === "NAKIT" && change?.isNegative()
        ? "Alınan para satış tutarından az"
        : (method === "NAKIT" && !drawerId) || (method === "KART" && !bankId)
          ? `${method === "NAKIT" ? "Kasa" : "Banka hesabı"} yok; Ayarlar'daki Kasa ve Banka Hesapları'ndan ekleyin`
          : method === "PARCALI" && splitLeft.isNegative()
            ? "Ödemeler satış tutarını aşıyor"
            : (method === "VERESIYE" || (method === "PARCALI" && splitLeft.gt(0))) && !account
              ? "Veresiye kısım için cari seçin"
              : null;

  const complete = async () => {
    if (saving || done) return;
    if (problem) return setError({ message: problem, fields: {} });
    const pay = (cashAccountId: string, amount: string) => ({ cashAccountId: Number(cashAccountId), amount });
    // Sunucu tutarları Türkçe yazımla da kabul eder; hesaplanan tutar virgülle gönderilir.
    const all = formatAmount(total.toFixed(2));
    const payments =
      total.isZero() || method === "VERESIYE"
        ? []
        : method === "NAKIT"
          ? [pay(drawerId, all)]
          : method === "KART"
            ? [pay(bankId, all)]
            : [
                ...(Number(parseDecimal(split.cash, 2) ?? 0) > 0 ? [pay(drawerId, split.cash)] : []),
                ...(Number(parseDecimal(split.card, 2) ?? 0) > 0 ? [pay(bankId, split.card)] : []),
              ];
    setSaving(true);
    setError(null);
    try {
      const sale = await api.post<QuickSaleReceipt>("/api/quick-sales", {
        warehouseId: Number(warehouseId),
        accountId: account?.id ?? null,
        payments,
        notes: "",
        lines: lines.map(({ unit: _unit, stock: _stock, ...l }) => ({ ...l, discountRate: discount })),
      });
      for (const key of ["invoices", "accounts", "products", "cash", "quick-sales"]) void qc.invalidateQueries({ queryKey: [key] });
      setDone({ sale, change });
      clear();
    } catch (err) {
      setError(err instanceof ApiError ? { message: err.message, fields: err.fields ?? {} } : { message: "Satış kaydedilemedi", fields: {} });
    } finally {
      setSaving(false);
    }
  };

  // F9 her yerden satışı tamamlar.
  const latest = useRef(complete);
  latest.current = complete;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F9" || e.repeat) return;
      e.preventDefault();
      void latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const accountSelect = (label: string, list: CashAccount[], value: string, onChange: (v: string) => void) =>
    list.length > 0 ? (
      <Field label={label}>
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </Field>
    ) : null;

  return (
    <>
      <div className="max-w-6xl print:hidden">
        <PageHeader
          title="Hızlı Satış"
          actions={
            warehouses.length > 1 && (
              <div className="w-48">
                <Select aria-label="Depo" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
              </div>
            )
          }
        />
        <div className="grid items-start gap-4 lg:grid-cols-[1fr_20rem]">
          <Card className="p-4">
            <Combobox<PickProduct>
              key={saleNo}
              autoFocus
              label="Ürün ekle"
              placeholder="Barkod okutun ya da ürün adı yazın"
              queryKey={["products", "pick", productParams("")]}
              search={(text) => api.get(`/api/invoice-products?${productParams(text)}`)}
              render={(p) => (
                <span className="flex justify-between gap-3">
                  <span>{p.name} <span className="num text-slate-500">{p.code}</span></span>
                  <span className="num whitespace-nowrap text-slate-600">
                    {p.type === "URUN" && `${formatQuantity(p.quantity)} ${UNITS[p.unit]} · `}
                    {p.unitPrice === null ? "kur yok" : `${formatPrice(p.unitPrice)} TL`}
                  </span>
                </span>
              )}
              onPick={addProduct}
              onNotFound={(text) => toast(`"${text}" bulunamadı`, "error")}
            />
            <div className={`${table.wrap} mt-3`}>
              <table className={table.table}>
                <thead>
                  <tr>
                    <th className={table.th}>Ürün</th>
                    <th className={`${table.th} w-44 text-center`}>Miktar</th>
                    <th className={`${table.th} w-32 text-right`}>Fiyat (KDV dahil)</th>
                    <th className={`${table.th} text-right`}>Tutar</th>
                    <th className={`${table.th} w-10`} />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const problems = ["quantity", "unitPrice", "productId"].map((k) => error?.fields[`lines.${i}.${k}`]).filter(Boolean);
                    return (
                      <tr key={l.productId}>
                        <td className={table.td}>
                          <span className="font-medium text-slate-900">{l.description}</span>
                          <StockWarning stock={l.stock} warehouseId={warehouseId} quantity={l.quantity} unit={l.unit} />
                          {problems.length > 0 && <span className="block text-xs text-red-600">{problems.join(", ")}</span>}
                        </td>
                        <td className={table.td}>
                          <div className="flex items-center gap-1">
                            <Button variant="secondary" className="px-2" aria-label={`${l.description} azalt`} onClick={() => step(l, -1)}><Minus className="size-4" /></Button>
                            <Input
                              aria-label={`${l.description} miktar`}
                              inputMode="decimal"
                              maxLength={20}
                              className="num text-center"
                              value={l.quantity}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => setLine(l.productId, { quantity: e.target.value })}
                            />
                            <Button variant="secondary" className="px-2" aria-label={`${l.description} artır`} onClick={() => step(l, 1)}><Plus className="size-4" /></Button>
                          </div>
                        </td>
                        <td className={table.td}>
                          <Input
                            aria-label={`${l.description} fiyat`}
                            inputMode="decimal"
                            maxLength={20}
                            className="num text-right"
                            value={l.unitPrice}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => setLine(l.productId, { unitPrice: e.target.value })}
                          />
                        </td>
                        <td className={`${table.td} num text-right font-medium whitespace-nowrap`}>{formatAmount(amounts[i]!.total.toFixed(2))}</td>
                        <td className={table.td}>
                          <Button variant="ghost" className="h-8 px-2" aria-label={`${l.description} sil`} onClick={() => changeLines((ls) => ls.filter((x) => x !== l))}>
                            <Trash2 className="size-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {lines.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-10 text-center text-slate-500">Satışa başlamak için barkod okutun.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="space-y-3 p-4">
            <div className="rounded-md bg-slate-900 px-4 py-3 text-right text-white">
              <div className="text-xs text-slate-300">Toplam</div>
              <div className="num text-3xl font-bold" data-testid="toplam">{formatAmount(total.toFixed(2))} TL</div>
            </div>
            <Field label="İskonto %" error={error?.fields["lines.0.discountRate"]}>
              <Input inputMode="decimal" maxLength={6} className="num text-right" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            </Field>
            <div className="grid grid-cols-4 gap-1" role="group" aria-label="Ödeme türü">
              {(Object.keys(METHODS) as Method[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={m === method}
                  onClick={() => {
                    setMethod(m);
                    setError(null);
                  }}
                  className={`rounded-md border px-1 py-2 text-[13px] font-semibold ${
                    m === method ? "border-brand-500 bg-brand-50 text-slate-900" : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {METHODS[m]}
                </button>
              ))}
            </div>
            {method === "NAKIT" && (
              <>
                {drawers.length > 1 && accountSelect("Kasa", drawers, drawerId, setDrawerId)}
                <Field label="Alınan para" hint="Para üstü için; boş bırakılabilir">
                  <Input inputMode="decimal" className="num text-right" value={received} onChange={(e) => setReceived(e.target.value)} />
                </Field>
                {change && !change.isNegative() && (
                  <div className="flex justify-between text-base font-semibold text-emerald-700">
                    <span>Para üstü</span>
                    <span className="num">{formatAmount(change.toFixed(2))} TL</span>
                  </div>
                )}
              </>
            )}
            {method === "KART" && accountSelect("Kartın geçeceği banka hesabı", banks, bankId, setBankId)}
            {method === "PARCALI" && (
              <>
                {accountSelect("Kasa", drawers, drawerId, setDrawerId)}
                {drawers.length > 0 && (
                  <Field label="Nakit tutar">
                    <Input inputMode="decimal" className="num text-right" value={split.cash} onChange={(e) => setSplit((s) => ({ ...s, cash: e.target.value }))} />
                  </Field>
                )}
                {accountSelect("Banka hesabı", banks, bankId, setBankId)}
                {banks.length > 0 && (
                  <Field label="Kart tutarı">
                    <Input inputMode="decimal" className="num text-right" value={split.card} onChange={(e) => setSplit((s) => ({ ...s, card: e.target.value }))} />
                  </Field>
                )}
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Veresiye kalan</span>
                  <span className={`num font-semibold ${splitLeft.isNegative() ? "text-red-700" : ""}`}>{formatAmount(splitLeft.toFixed(2))} TL</span>
                </div>
              </>
            )}
            <AccountPicker label={method === "VERESIYE" ? "Cari *" : "Cari (isteğe bağlı)"} account={account} error={error?.fields.accountId} onChange={setAccount} />
            {error && <Alert>{error.message}</Alert>}
            <Button className="h-12 w-full justify-center text-base" loading={saving} onClick={complete}>Satışı Tamamla (F9)</Button>
            {lines.length > 0 && <Button variant="ghost" className="w-full justify-center" onClick={clear}>Vazgeç, sepeti boşalt</Button>}
          </Card>
        </div>

        {today.data && <TodaySummary data={today.data} />}
      </div>

      {done && (
        <>
          <Dialog
            open
            title="Satış tamamlandı"
            onClose={nextSale}
            width="max-w-sm"
            footer={
              <>
                <Button variant="secondary" onClick={() => window.print()}>
                  <Printer className="size-4" /> Bilgi Fişi Yazdır
                </Button>
                <Button autoFocus onClick={nextSale}>Yeni Satış</Button>
              </>
            }
          >
            <div className="space-y-2 text-center">
              <div className="num text-sm text-slate-500">{done.sale.number}</div>
              <div className="num text-2xl font-bold text-slate-900">{formatAmount(done.sale.grandTotal)} TL</div>
              {done.change?.gt(0) && <div className="num text-lg font-semibold text-emerald-700">Para üstü: {formatAmount(done.change.toFixed(2))} TL</div>}
              {Number(done.sale.credit) > 0 && (
                <div className="num text-sm text-slate-700">{done.sale.accountName} hesabına {formatAmount(done.sale.credit)} TL veresiye yazıldı.</div>
              )}
            </div>
          </Dialog>
          <Receipt sale={done.sale} />
        </>
      )}
    </>
  );
}

const time = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Istanbul" });

/** Bugünün toplamları üstte, son satışlar en yeniden eskiye. */
function TodaySummary({ data }: { data: QuickSalesToday }) {
  const tiles = [
    { label: `Bugünkü satış (${data.count} adet)`, value: data.total },
    ...data.payments.map((p) => ({ label: p.name, value: p.total })),
    ...(Number(data.credit) > 0 ? [{ label: "Veresiye", value: data.credit }] : []),
  ];
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-semibold text-slate-900">Bugün</h2>
      <div className="mb-3 flex flex-wrap gap-3">
        {tiles.map((t) => (
          <Card key={t.label} className="px-4 py-3">
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className="num text-base font-semibold text-slate-900">{formatAmount(t.value)} TL</div>
          </Card>
        ))}
      </div>
      {data.sales.length > 0 && (
        <Card>
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Saat</th>
                  <th className={table.th}>Fatura no</th>
                  <th className={table.th}>Cari</th>
                  <th className={`${table.th} text-right`}>Tutar</th>
                </tr>
              </thead>
              <tbody>
                {data.sales.map((s) => (
                  <tr key={s.id} className={table.row}>
                    <td className={`${table.td} num`}>{time.format(new Date(s.createdAt))}</td>
                    <td className={`${table.td} num`}><InvoiceLink id={s.id}>{s.number}</InvoiceLink> {s.cancelled && <Badge tone="red">İptal</Badge>}</td>
                    <td className={table.td}>{s.accountName}</td>
                    <td className={`${table.td} num text-right font-medium ${s.cancelled ? "text-slate-400 line-through" : ""}`}>{formatAmount(s.grandTotal)} TL</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </section>
  );
}
