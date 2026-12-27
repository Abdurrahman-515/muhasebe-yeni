import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { currencyLabel, formatAmount, formatDate, todayIso } from "../../../shared/format.ts";
import { CASH_ACCOUNT_TYPES, CASH_LABELS } from "../../../shared/validation.ts";
import { api, ApiError, type CashAccount, type CashLine, type CashStatement } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { CashDialog } from "../components/CashDialog.tsx";
import { ChequeLink, InvoiceLink } from "../components/InvoiceLink.tsx";
import { Alert, Button, Card, Dialog, Input, PageHeader, Spinner, table, useToast } from "../components/ui.tsx";

export function CashPage() {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const canMove = can("kasa.hareket");
  const [selected, setSelected] = useState<number>();
  const [from, setFrom] = useState(`${todayIso().slice(0, 4)}-01-01`);
  const [to, setTo] = useState("");
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<CashLine | null>(null);
  const [busy, setBusy] = useState(false);

  const accounts = useQuery({ queryKey: ["cash", "accounts"], queryFn: () => api.get<CashAccount[]>("/api/cash-accounts") });
  const params = new URLSearchParams({ cashAccount: String(selected ?? ""), from, to }).toString();
  const q = useQuery({
    queryKey: ["cash", "lines", params],
    queryFn: () => api.get<CashStatement>(`/api/cash-transactions?${params}`),
    placeholderData: keepPreviousData,
  });

  const shown = accounts.data?.filter((a) => a.active || a.id === selected) ?? [];
  const account = shown.find((a) => a.id === selected);
  const summary = q.data?.summary;
  const columns = (summary ? 7 : 6) + (canMove ? 1 : 0);

  const remove = async () => {
    setBusy(true);
    try {
      await api.del(`/api/cash-transactions/${deleting!.id}`);
      for (const key of ["cash", "accounts"]) await qc.invalidateQueries({ queryKey: [key] });
      toast("Hareket silindi");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Silinemedi", "error");
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const tab = (id: number | undefined, small: string, content: React.ReactNode) => (
    <button
      key={id ?? "all"}
      type="button"
      aria-pressed={id === selected}
      onClick={() => setSelected(id)}
      className={`rounded-md border px-3 py-2 text-left text-sm ${
        id === selected ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:bg-slate-50"
      }`}
    >
      <span className="block text-xs text-slate-500">{small}</span>
      {content}
    </button>
  );

  return (
    <div className="max-w-6xl print:max-w-none">
      <div className="mb-3 hidden text-sm print:block">
        <b>{me.companyName}</b> · {account ? `${CASH_ACCOUNT_TYPES[account.type]} Dökümü (${currencyLabel(account.currencyCode)})` : "Kasa ve Banka Hareketleri"} ·{" "}
        {from ? formatDate(from) : "Başlangıç"} - {formatDate(to || todayIso())}
      </div>
      <PageHeader
        title={account ? account.name : "Kasa ve Banka"}
        subtitle={account ? [account.bankName, account.iban].filter(Boolean).join(" · ") || undefined : "Tahsilat, ödeme, gelir, gider ve transferler"}
        actions={
          canMove && (
            <span className="print:hidden">
              <Button onClick={() => setAdding(true)}>
                <Plus className="size-4" /> Yeni Hareket
              </Button>
            </span>
          )
        }
      />

      {accounts.isError && <Alert>{accounts.error.message}</Alert>}
      <div className="mb-3 flex flex-wrap items-stretch gap-2 print:hidden">
        {tab(undefined, "Tüm hesaplar", <span className="font-semibold">Son hareketler</span>)}
        {shown.map((a) =>
          tab(
            a.id,
            `${a.name} · ${CASH_ACCOUNT_TYPES[a.type]}`,
            <span className={`num font-semibold ${a.balance.startsWith("-") ? "text-red-700" : "text-slate-900"}`}>
              {formatAmount(a.balance)} {currencyLabel(a.currencyCode)}
            </span>,
          ),
        )}
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2 text-sm text-slate-500 print:hidden">
        <Input type="date" aria-label="Başlangıç tarihi" className="w-38!" value={from} onChange={(e) => setFrom(e.target.value)} />
        –
        <Input type="date" aria-label="Bitiş tarihi" className="w-38!" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer className="size-4" /> Yazdır
        </Button>
      </div>

      {q.isError && <Alert>{q.error.message}</Alert>}
      {q.isPending && <Spinner />}
      {q.data && (
        <Card>
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Tarih</th>
                  <th className={table.th}>İşlem</th>
                  <th className={table.th}>Hesap</th>
                  <th className={table.th}>Açıklama</th>
                  <th className={`${table.th} text-right`}>Giriş</th>
                  <th className={`${table.th} text-right`}>Çıkış</th>
                  {summary && <th className={`${table.th} text-right`}>Bakiye</th>}
                  {canMove && <th className={`${table.th} print:hidden`} />}
                </tr>
              </thead>
              <tbody>
                {summary && (
                  <tr className="num bg-brand-50 font-semibold">
                    <td className={table.td} colSpan={4}>Toplam</td>
                    <td className={`${table.td} text-right`}>{formatAmount(summary.incoming)}</td>
                    <td className={`${table.td} text-right`}>{formatAmount(summary.outgoing)}</td>
                    <td className={`${table.td} text-right`}>{formatAmount(summary.closing)}</td>
                    {canMove && <td className={`${table.td} print:hidden`} />}
                  </tr>
                )}
                {q.data.lines.map((l) => {
                  const money = `${formatAmount(l.amount)}${summary ? "" : ` ${currencyLabel(l.currencyCode)}`}`;
                  return (
                    <tr key={l.id} className={table.row} title={l.createdByName ? `Kaydeden: ${l.createdByName}` : undefined}>
                      <td className={`${table.td} num whitespace-nowrap`}>{formatDate(l.date)}</td>
                      <td className={table.td}>
                        {l.chequeId ? (
                          <ChequeLink id={l.chequeId}>{CASH_LABELS[l.kind]}</ChequeLink>
                        ) : (
                          <InvoiceLink id={l.invoiceId}>{CASH_LABELS[l.kind]}</InvoiceLink>
                        )}
                      </td>
                      <td className={table.td}>{l.cashAccountName}</td>
                      <td className={table.td}>
                        {l.accountId !== null &&
                          (can("cari.gor") ? (
                            <Link to={`/cariler/${l.accountId}`} className="text-brand-700 hover:underline print:text-inherit">{l.accountName}</Link>
                          ) : (
                            l.accountName
                          ))}
                        {l.category && <span className="font-medium">{l.category}</span>}{" "}
                        {l.description}
                        {l.documentNo && <span className="text-slate-500"> Belge: {l.documentNo}</span>}
                      </td>
                      <td className={`${table.td} num text-right whitespace-nowrap text-emerald-700`}>{l.direction === "G" && money}</td>
                      <td className={`${table.td} num text-right whitespace-nowrap text-red-700`}>{l.direction === "C" && money}</td>
                      {summary && <td className={`${table.td} num text-right font-medium whitespace-nowrap`}>{formatAmount(l.balance)}</td>}
                      {canMove && (
                        <td className={`${table.td} text-right print:hidden`}>
                          {!l.chequeId && !l.invoiceId && (
                            <Button variant="ghost" className="h-8 px-2" onClick={() => setDeleting(l)} aria-label="Hareketi sil">
                              <Trash2 className="size-4" />
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {q.data.lines.length === 0 && (
                  <tr>
                    <td colSpan={columns} className="p-8 text-center text-slate-500">Bu tarih aralığında hareket yok.</td>
                  </tr>
                )}
                {summary && Number(summary.opening) !== 0 && (
                  <tr className="bg-slate-50 text-slate-600">
                    <td className={`${table.td} num`}>{formatDate(from)}</td>
                    <td className={table.td} colSpan={5}>Önceki dönemden devir</td>
                    <td className={`${table.td} num text-right`}>{formatAmount(summary.opening)}</td>
                    {canMove && <td className={`${table.td} print:hidden`} />}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {!summary && q.data?.lines.length === 500 && (
        <p className="mt-2 text-xs text-slate-500">En son 500 hareket gösteriliyor; diğerleri için hesap ya da tarih seçin.</p>
      )}

      {adding && <CashDialog initial={{ cashAccountId: selected }} onClose={() => setAdding(false)} />}
      {deleting && (
        <Dialog
          open
          title="Hareketi sil"
          onClose={() => setDeleting(null)}
          width="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>Vazgeç</Button>
              <Button variant="danger" loading={busy} onClick={remove}>Sil</Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            {formatDate(deleting.date)} tarihli {formatAmount(deleting.amount)} {currencyLabel(deleting.currencyCode)} tutarındaki{" "}
            {CASH_LABELS[deleting.kind].toLocaleLowerCase("tr")} silinecek.
            {deleting.accountId !== null && " Carinin bakiyesi de eski haline döner."}
            {deleting.kind === "TRANSFER" && " Transferin iki hesaptaki kaydı da silinir."} Emin misiniz?
          </p>
        </Dialog>
      )}
    </div>
  );
}
