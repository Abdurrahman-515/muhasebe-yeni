import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Pencil, Printer, Wallet } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { currencyLabel, formatAmount, formatDate, formatPrice, formatQuantity, formatRate } from "../../../shared/format.ts";
import { INVOICE_TYPES } from "../../../shared/invoice.ts";
import { UNITS } from "../../../shared/validation.ts";
import { api, ApiError, type Invoice, type InvoiceParty } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { CashDialog } from "../components/CashDialog.tsx";
import { Alert, Badge, Button, Card, Dialog, Spinner, table, useToast } from "../components/ui.tsx";
import { TotalRow } from "./InvoiceFormPage.tsx";

export function InvoicePage() {
  const id = Number(useParams().id);
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [cancelling, setCancelling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ["invoices", "card", id],
    queryFn: () => api.get<Invoice>(`/api/invoices/${id}`),
    retry: false,
  });
  if (q.isPending) return <Spinner />;
  if (!q.data) return <Alert>{q.error?.message}</Alert>;
  const invoice = q.data;
  const info = INVOICE_TYPES[invoice.type];
  const currency = currencyLabel(invoice.currencyCode);
  // Cariyi borçlandıran faturada para bize gelir, alacaklandıranda bizden çıkar.
  const collects = info.account === "B";
  // Hızlı satışta alınan ödemeler düşülür; sonradan girilen tahsilatlar faturaya bağlanmaz.
  const unpaid = Number(invoice.grandTotal) - invoice.payments.reduce((s, p) => s + Number(p.amount), 0);
  const hasDiscount = Number(invoice.discountTotal) > 0;

  const cancel = async () => {
    setBusy(true);
    try {
      await api.post(`/api/invoices/${id}/cancel`);
      for (const key of ["invoices", "accounts", "products", "cash", "quick-sales"]) await qc.invalidateQueries({ queryKey: [key] });
      toast("Fatura iptal edildi");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "İptal edilemedi", "error");
    } finally {
      setBusy(false);
      setCancelling(false);
    }
  };

  return (
    <div className="max-w-5xl print:max-w-none">
      <Link to="/faturalar" className="mb-2 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline print:hidden">
        <ArrowLeft className="size-4" /> Faturalar
      </Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {info.label} <span className="num">{invoice.number}</span> {invoice.cancelled && <Badge tone="red">İptal edildi</Badge>}
          </h1>
          <p className="num mt-1 text-sm text-slate-600">
            Tarih: {formatDate(invoice.date)} · Vade: {formatDate(invoice.dueDate)}
            <span className="print:hidden"> · Depo: {invoice.warehouseName}</span>
            {invoice.currencyCode !== "TRY" && ` · Kur: ${formatRate(invoice.exchangeRate)}`}
          </p>
          {invoice.createdByName && <p className="mt-0.5 text-xs text-slate-500 print:hidden">Kaydeden: {invoice.createdByName}</p>}
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {!invoice.cancelled && can("fatura.iptal") && (
            <Button variant="danger" onClick={() => setCancelling(true)}>
              <Ban className="size-4" /> İptal Et
            </Button>
          )}
          {!invoice.cancelled && !invoice.quickSale && can("fatura.duzenle") && (
            <Button variant="secondary" onClick={() => navigate(`/faturalar/${id}/duzenle`)}>
              <Pencil className="size-4" /> Düzenle
            </Button>
          )}
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer className="size-4" /> Yazdır
          </Button>
          {!invoice.cancelled && can("kasa.hareket") && unpaid > 0 && (
            <Button onClick={() => setPaying(true)}>
              <Wallet className="size-4" /> {collects ? "Tahsilat Gir" : "Ödeme Gir"}
            </Button>
          )}
        </div>
      </div>

      {invoice.cancelled && (
        <div className="mb-4">
          <Alert tone="amber">Bu fatura iptal edildi; cari hesaba ve stoğa etkisi yok.</Alert>
        </div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 print:grid-cols-2">
        <Party title={info.issued ? "Düzenleyen" : "Alan"} party={invoice.company} />
        <Party title={info.issued ? "Sayın" : "Düzenleyen"} party={invoice.account} link={can("cari.gor") ? `/cariler/${invoice.account.id}` : undefined} />
      </div>

      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>#</th>
                <th className={table.th}>Ürün / hizmet</th>
                <th className={`${table.th} text-right`}>Miktar</th>
                <th className={`${table.th} text-right`}>Birim fiyat{invoice.vatIncluded && " (KDV dahil)"}</th>
                {hasDiscount && <th className={`${table.th} text-right`}>İskonto</th>}
                <th className={`${table.th} text-right`}>KDV</th>
                <th className={`${table.th} text-right`}>Net tutar</th>
                <th className={`${table.th} text-right`}>Toplam</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l, i) => (
                <tr key={l.id}>
                  <td className={`${table.td} num text-slate-500`}>{i + 1}</td>
                  <td className={`${table.td} font-medium text-slate-900`}>{l.description}</td>
                  <td className={`${table.td} num text-right whitespace-nowrap`}>{formatQuantity(l.quantity)} {UNITS[l.unit]}</td>
                  <td className={`${table.td} num text-right`}>{formatPrice(l.unitPrice)}</td>
                  {hasDiscount && <td className={`${table.td} num text-right`}>{Number(l.discountRate) ? `%${formatQuantity(l.discountRate)}` : ""}</td>}
                  <td className={`${table.td} num text-right`}>%{l.vatRate}</td>
                  <td className={`${table.td} num text-right`}>{formatAmount(l.netAmount)}</td>
                  <td className={`${table.td} num text-right font-medium`}>{formatAmount(l.totalAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap justify-between gap-6 p-4">
          <p className="max-w-md text-sm whitespace-pre-wrap text-slate-600">{invoice.notes && `Not: ${invoice.notes}`}</p>
          <div className="w-72 space-y-1 text-sm">
            {hasDiscount && <TotalRow label="İskonto" value={invoice.discountTotal} currency={currency} />}
            <TotalRow label="Ara toplam (KDV hariç)" value={invoice.netTotal} currency={currency} />
            <TotalRow label="KDV" value={invoice.vatTotal} currency={currency} />
            <TotalRow label="Genel toplam" value={invoice.grandTotal} currency={currency} strong />
            {invoice.payments.map((p, i) => <TotalRow key={i} label={`Ödenen (${p.name})`} value={p.amount} currency={currency} />)}
            {invoice.quickSale && !invoice.cancelled && unpaid > 0.004 && <TotalRow label="Veresiye" value={unpaid.toFixed(2)} currency={currency} />}
            {invoice.currencyCode !== "TRY" && <TotalRow label="TL karşılığı" value={invoice.baseTotal} currency="TL" />}
          </div>
        </div>
      </Card>
      <p className="mt-3 text-xs text-slate-500">Bu döküm bilgi amaçlıdır; resmî fatura, e-Fatura veya e-Arşiv belgesi yerine geçmez.</p>

      {paying && (
        <CashDialog
          initial={{
            kind: collects ? "TAHSILAT" : "ODEME",
            account: invoice.account,
            accountCurrency: invoice.currencyCode,
            amount: unpaid.toFixed(2),
            documentNo: invoice.number,
          }}
          onClose={() => setPaying(false)}
        />
      )}
      {cancelling && (
        <Dialog
          open
          title="Faturayı iptal et"
          onClose={() => setCancelling(false)}
          width="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setCancelling(false)}>Vazgeç</Button>
              <Button variant="danger" loading={busy} onClick={cancel}>Faturayı İptal Et</Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            {invoice.number} numaralı fatura iptal edilecek; cari bakiye ve stok eski haline dönecek.
            {invoice.payments.length > 0 && " Alınan ödeme de kasa/banka hesabından düşülecek."} Fatura listede "iptal edilen"
            olarak kalır. Bu işlem geri alınamaz.
          </p>
        </Dialog>
      )}
    </div>
  );
}

function Party({ title, party, link }: { title: string; party: InvoiceParty; link?: string }) {
  return (
    <Card className="p-4 text-sm text-slate-600">
      <div className="text-xs text-slate-500">{title}</div>
      <div className="font-semibold text-slate-900">
        {link ? <Link to={link} className="hover:text-brand-700 hover:underline">{party.name}</Link> : party.name}
      </div>
      {party.address && <div>{party.address}</div>}
      {party.phone && <div className="num">{party.phone}</div>}
      {(party.taxOffice || party.taxNumber) && (
        <div className="num">{[party.taxOffice && `${party.taxOffice} V.D.`, party.taxNumber].filter(Boolean).join(" ")}</div>
      )}
    </Card>
  );
}
