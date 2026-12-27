import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { currencyLabel, formatAmount, formatPrice, formatQuantity, parseDecimal, todayIso } from "../../../shared/format.ts";
import { convertVat, INVOICE_TYPES, lineAmounts, sumAmounts, type InvoiceType } from "../../../shared/invoice.ts";
import { UNITS, VAT_RATES, type Unit } from "../../../shared/validation.ts";
import { api, type Currency, type Invoice, type PickAccount, type PickProduct, type Warehouse } from "../api.ts";
import { Combobox } from "../components/Combobox.tsx";
import { Alert, Button, Card, Checkbox, Field, Input, PageHeader, Select, Spinner, table, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

interface Line {
  key: number;
  productId: number;
  description: string;
  unit: Unit;
  quantity: string;
  unitPrice: string;
  discountRate: string;
  vatRate: number;
}

/** Yeni fatura (/faturalar/yeni/:type) ve düzenleme (/faturalar/:id/duzenle) ekranı. */
export function InvoiceFormPage() {
  const { id, type } = useParams();
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.get<Warehouse[]>("/api/warehouses") });
  const invoice = useQuery({
    queryKey: ["invoices", "card", Number(id)],
    queryFn: () => api.get<Invoice>(`/api/invoices/${id}`),
    enabled: id !== undefined,
    // Düzenlemeye eski kopyayla değil, sunucudaki güncel faturayla başlanır.
    refetchOnMount: "always",
  });
  if (!id && !(type! in INVOICE_TYPES)) return <Navigate to="/faturalar" replace />;
  if (invoice.isError || warehouses.isError) return <Alert>{(invoice.error ?? warehouses.error)?.message}</Alert>;
  if (!warehouses.data || (id && !(invoice.data && invoice.isFetchedAfterMount))) return <Spinner />;
  if (invoice.data?.cancelled) return <Alert tone="amber">Bu fatura iptal edilmiş, değiştirilemez.</Alert>;
  return (
    <InvoiceForm
      key={id ?? type}
      type={invoice.data?.type ?? (type as InvoiceType)}
      invoice={invoice.data}
      warehouses={warehouses.data}
    />
  );
}

function InvoiceForm({ type, invoice, warehouses }: { type: InvoiceType; invoice?: Invoice; warehouses: Warehouse[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const info = INVOICE_TYPES[type];
  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const form = useForm({
    number: invoice?.number ?? "",
    date: invoice?.date ?? todayIso(),
    dueDate: invoice && invoice.dueDate !== invoice.date ? invoice.dueDate : "",
    warehouseId: String(invoice?.warehouseId ?? warehouses.find((w) => w.active)?.id ?? ""),
    currencyCode: invoice?.currencyCode ?? "TRY",
    exchangeRate: invoice && invoice.currencyCode !== "TRY" ? invoice.exchangeRate.replace(/\.?0+$/, "").replace(".", ",") : "",
    vatIncluded: invoice?.vatIncluded ?? false,
    notes: invoice?.notes ?? "",
  });
  const [account, setAccount] = useState<{ id: number; name: string } | null>(invoice?.account ?? null);
  const nextKey = useRef(0);
  const [lines, setLines] = useState<Line[]>(
    () =>
      invoice?.lines.map((l) => ({
        key: nextKey.current++,
        productId: l.productId,
        description: l.description,
        unit: l.unit,
        quantity: formatQuantity(l.quantity),
        unitPrice: formatPrice(l.unitPrice),
        discountRate: Number(l.discountRate) ? formatQuantity(l.discountRate) : "",
        vatRate: l.vatRate,
      })) ?? [],
  );
  const [saving, setSaving] = useState(false);
  const v = form.values;
  const foreign = v.currencyCode !== "TRY";
  const currency = currencyLabel(v.currencyCode);

  const amounts = lines.map((l) =>
    lineAmounts(
      {
        quantity: parseDecimal(l.quantity, 3) ?? "0",
        unitPrice: parseDecimal(l.unitPrice, 4) ?? "0",
        discountRate: parseDecimal(l.discountRate, 2) ?? "0",
        vatRate: l.vatRate,
      },
      v.vatIncluded,
    ),
  );
  const totals = sumAmounts(amounts);

  /** Satırlar değişince satır numaralı hata işaretleri anlamını yitirir. */
  const changeLines = (update: (lines: Line[]) => Line[]) => {
    setLines(update);
    form.reset(form.values);
  };
  const setLine = (key: number, patch: Partial<Line>) =>
    changeLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const addProduct = (p: PickProduct) => {
    if (p.unitPrice === null) toast("Döviz kuru bulunamadığı için fiyatı elle girin", "error");
    changeLines((ls) => {
      // Aynı ürün yeniden okutulursa miktarı bir artar.
      const same = ls.find((l) => l.productId === p.id);
      const quantity = same && parseDecimal(same.quantity, 3);
      if (same && quantity) {
        return ls.map((l) => (l === same ? { ...l, quantity: formatQuantity(String(Number(quantity) + 1)) } : l));
      }
      return [
        ...ls,
        {
          key: nextKey.current++,
          productId: p.id,
          description: p.name,
          unit: p.unit,
          quantity: "1",
          unitPrice: p.unitPrice === null ? "" : formatPrice(p.unitPrice),
          discountRate: "",
          vatRate: p.vatRate,
        },
      ];
    });
  };

  const toggleVat = (vatIncluded: boolean) => {
    // Yazılmış fiyatlar yeni biçime çevrilir.
    setLines((ls) =>
      ls.map((l) => {
        const price = parseDecimal(l.unitPrice, 4);
        return price ? { ...l, unitPrice: formatPrice(convertVat(price, l.vatRate, vatIncluded)) } : l;
      }),
    );
    form.set("vatIncluded", vatIncluded);
  };

  const productParams = (search: string) =>
    new URLSearchParams({
      search,
      type,
      currency: v.currencyCode,
      rate: v.exchangeRate,
      date: v.date || todayIso(),
      vatIncluded: v.vatIncluded ? "1" : "0",
      warehouse: v.warehouseId,
    }).toString();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = {
        ...v,
        type,
        accountId: account?.id,
        warehouseId: Number(v.warehouseId),
        exchangeRate: foreign ? v.exchangeRate : "",
        lines: lines.map(({ key: _key, unit: _unit, ...l }) => l),
      };
      const id = invoice
        ? (await api.put(`/api/invoices/${invoice.id}`, body), invoice.id)
        : (await api.post<{ id: number }>("/api/invoices", body)).id;
      for (const key of ["invoices", "accounts", "products"]) await qc.invalidateQueries({ queryKey: [key] });
      toast("Fatura kaydedildi");
      navigate(`/faturalar/${id}`, { replace: true });
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-6xl">
      <Link to={invoice ? `/faturalar/${invoice.id}` : "/faturalar"} className="mb-2 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" /> {invoice ? invoice.number : "Faturalar"}
      </Link>
      <PageHeader title={invoice ? `${info.label} düzenle` : `Yeni ${info.label.toLocaleLowerCase("tr")}`} />
      {/* Kutularda Enter'a basınca fatura yarım kaydedilmesin; kayıt yalnızca Kaydet düğmesiyle yapılır. */}
      <form
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Enter" && e.target instanceof HTMLInputElement && e.preventDefault()}
        className="space-y-4"
      >
        <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <span className="mb-1 block text-[13px] font-medium text-slate-700">Cari *</span>
            {account ? (
              <div className="flex h-9 items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-3">
                <span className="truncate font-medium text-slate-900">{account.name}</span>
                <button type="button" onClick={() => setAccount(null)} aria-label="Cariyi değiştir" className="rounded p-1 text-slate-500 hover:bg-slate-200">
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <Combobox<PickAccount>
                autoFocus
                label="Cari"
                placeholder="Cari adı, kodu veya telefonu yazın"
                invalid={Boolean(form.errors.accountId)}
                queryKey={["invoice-accounts"]}
                search={(text) => api.get(`/api/invoice-accounts?${new URLSearchParams({ search: text })}`)}
                render={(a) => <>{a.name} <span className="num text-slate-500">{a.code}</span></>}
                onPick={(a) => {
                  setAccount(a);
                  if (lines.length === 0) form.set("currencyCode", a.currencyCode);
                }}
              />
            )}
            {form.errors.accountId && !account && <span className="mt-1 block text-xs text-red-600">{form.errors.accountId}</span>}
          </div>
          <Field label="Fatura no" error={form.errors.number} hint={info.issued ? "Boş bırakırsanız otomatik verilir" : "Size gelen faturanın numarası"}>
            <Input maxLength={30} {...form.bind("number")} />
          </Field>
          <Field label="Depo *" error={form.errors.warehouseId} hint={info.stock === "C" ? "Mal bu depodan çıkar" : "Mal bu depoya girer"}>
            <Select {...form.bind("warehouseId")}>
              {warehouses
                .filter((w) => w.active || w.id === invoice?.warehouseId)
                .map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <Field label="Tarih *" error={form.errors.date}>
            <Input type="date" required {...form.bind("date")} />
          </Field>
          <Field label="Vade" error={form.errors.dueDate} hint="Boşsa fatura tarihi">
            <Input type="date" {...form.bind("dueDate")} />
          </Field>
          <Field label="Para birimi *" error={form.errors.currencyCode} hint={lines.length ? "Değiştirmek için önce satırları silin" : undefined}>
            <Select {...form.bind("currencyCode")} disabled={lines.length > 0}>
              {(currencies.data ?? [{ code: v.currencyCode, active: true }])
                .filter((c) => c.active || c.code === v.currencyCode)
                .map((c) => <option key={c.code} value={c.code}>{currencyLabel(c.code)}</option>)}
            </Select>
          </Field>
          {foreign && (
            <Field label="Kur" error={form.errors.exchangeRate} hint="Boşsa o günün döviz alış kuru">
              <Input inputMode="decimal" className="num text-right" {...form.bind("exchangeRate")} />
            </Field>
          )}
        </Card>

        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-4">
            <div className="min-w-64 flex-1">
              <Combobox<PickProduct>
                label="Ürün ekle"
                placeholder="Ürün eklemek için ad yazın ya da barkod okutun"
                invalid={Boolean(form.errors.lines)}
                queryKey={["products", "pick", productParams("")]}
                search={(text) => api.get(`/api/invoice-products?${productParams(text)}`)}
                render={(p) => (
                  <span className="flex justify-between gap-3">
                    <span>{p.name} <span className="num text-slate-500">{p.code}</span></span>
                    <span className="num whitespace-nowrap text-slate-600">
                      {p.type === "URUN" && `${formatQuantity(p.quantity)} ${UNITS[p.unit]} · `}
                      {p.unitPrice === null ? "kur yok" : `${formatPrice(p.unitPrice)} ${currency}`}
                    </span>
                  </span>
                )}
                onPick={addProduct}
                onNotFound={(text) => toast(`"${text}" bulunamadı`, "error")}
              />
              {form.errors.lines && lines.length === 0 && <span className="mt-1 block text-xs text-red-600">{form.errors.lines}</span>}
            </div>
            <Checkbox label="Fiyatlara KDV dahil" checked={v.vatIncluded} onChange={(e) => toggleVat(e.target.checked)} />
          </div>

          <div className={table.wrap}>
            <table className={`${table.table} min-w-200`}>
              <thead>
                <tr>
                  <th className={table.th}>Ürün / hizmet</th>
                  <th className={`${table.th} w-36 text-right`}>Miktar</th>
                  <th className={`${table.th} w-32 text-right`}>Birim fiyat</th>
                  <th className={`${table.th} w-24 text-right`}>İsk. %</th>
                  <th className={`${table.th} w-24`}>KDV</th>
                  <th className={`${table.th} w-32 text-right`}>Tutar</th>
                  <th className={`${table.th} w-10`} />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const error = (key: string) => form.errors[`lines.${i}.${key}`];
                  const cell = (key: "description" | "quantity" | "unitPrice" | "discountRate", label: string, numeric = true) => (
                    <>
                      <Input
                        aria-label={`${i + 1}. satır ${label}`}
                        inputMode={numeric ? "decimal" : undefined}
                        maxLength={numeric ? 20 : 250}
                        className={numeric ? "num text-right" : ""}
                        value={l[key]}
                        invalid={Boolean(error(key))}
                        onFocus={(e) => numeric && e.target.select()}
                        onChange={(e) => setLine(l.key, { [key]: e.target.value })}
                      />
                      {error(key) && <span className="mt-1 block text-xs text-red-600">{error(key)}</span>}
                    </>
                  );
                  return (
                    <tr key={l.key}>
                      <td className={table.td}>
                        {cell("description", "ad", false)}
                        {error("productId") && <span className="mt-1 block text-xs text-red-600">{error("productId")}</span>}
                      </td>
                      <td className={table.td}>
                        <div className="flex items-center gap-1.5">
                          <div className="flex-1">{cell("quantity", "miktar")}</div>
                          <span className="text-xs text-slate-500">{UNITS[l.unit]}</span>
                        </div>
                      </td>
                      <td className={table.td}>{cell("unitPrice", "birim fiyat")}</td>
                      <td className={table.td}>{cell("discountRate", "iskonto")}</td>
                      <td className={table.td}>
                        <Select aria-label={`${i + 1}. satır KDV`} className="min-w-18 px-2!" value={l.vatRate} onChange={(e) => setLine(l.key, { vatRate: Number(e.target.value) })}>
                          {VAT_RATES.map((r) => <option key={r} value={r}>%{r}</option>)}
                        </Select>
                      </td>
                      <td className={`${table.td} num text-right font-medium whitespace-nowrap`}>
                        {formatAmount((v.vatIncluded ? amounts[i]!.total : amounts[i]!.net).toFixed(2))}
                      </td>
                      <td className={table.td}>
                        <Button type="button" variant="ghost" className="h-8 px-2" aria-label={`${i + 1}. satırı sil`} onClick={() => changeLines((ls) => ls.filter((x) => x !== l))}>
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {lines.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500">Yukarıdaki kutudan ürün ekleyin.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="flex flex-wrap items-start justify-between gap-6 p-4">
          <Field label="Not" error={form.errors.notes} className="min-w-64 flex-1">
            <Input maxLength={1000} {...form.bind("notes")} />
          </Field>
          <div className="w-72 space-y-1 text-sm">
            {!totals.discount.isZero() && <TotalRow label="İskonto" value={totals.discount.toFixed(2)} currency={currency} />}
            <TotalRow label="Ara toplam (KDV hariç)" value={totals.net.toFixed(2)} currency={currency} />
            <TotalRow label="KDV" value={totals.vat.toFixed(2)} currency={currency} />
            <TotalRow label="Genel toplam" value={totals.total.toFixed(2)} currency={currency} strong />
          </div>
        </Card>

        {form.formError && <Alert>{form.formError}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => navigate(invoice ? `/faturalar/${invoice.id}` : "/faturalar")}>Vazgeç</Button>
          <Button type="submit" loading={saving}>Faturayı Kaydet</Button>
        </div>
      </form>
    </div>
  );
}

export function TotalRow({ label, value, currency, strong }: { label: string; value: string; currency: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "border-t border-slate-200 pt-1.5 text-base font-semibold text-slate-900" : "text-slate-600"}`}>
      <span>{label}</span>
      <span className="num whitespace-nowrap">{formatAmount(value)} {currency}</span>
    </div>
  );
}
