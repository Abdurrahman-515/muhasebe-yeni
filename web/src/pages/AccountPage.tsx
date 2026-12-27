import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { currencyLabel, formatAmount, formatDate, formatRate, todayIso } from "../../../shared/format.ts";
import { ACCOUNT_TYPES, TRANSACTION_LABELS } from "../../../shared/validation.ts";
import { api, ApiError, type Account, type Statement, type StatementLine } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { AccountDialog } from "../components/AccountDialog.tsx";
import { CashDialog } from "../components/CashDialog.tsx";
import { BalanceText } from "../components/BalanceText.tsx";
import { ChequeLink, InvoiceLink } from "../components/InvoiceLink.tsx";
import { TransactionDialog } from "../components/TransactionDialog.tsx";
import { Alert, Badge, Button, Card, Dialog, Input, Spinner, table, useToast } from "../components/ui.tsx";

export function AccountPage() {
  const id = Number(useParams().id);
  const q = useQuery({
    queryKey: ["accounts", "card", id],
    queryFn: () => api.get<Account>(`/api/accounts/${id}`),
    retry: false,
  });
  if (q.isPending) return <Spinner />;
  if (!q.data) return <Alert>{q.error?.message}</Alert>;
  return <AccountDetail key={id} account={q.data} />;
}

function AccountDetail({ account }: { account: Account }) {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const canMove = can("cari.hareket");
  const [currency, setCurrency] = useState(account.currencyCode);
  const [from, setFrom] = useState(`${todayIso().slice(0, 4)}-01-01`);
  const [to, setTo] = useState("");
  const [editingCard, setEditingCard] = useState(false);
  const [moving, setMoving] = useState<{ line?: StatementLine } | null>(null);
  const [deleting, setDeleting] = useState<{ line?: StatementLine } | null>(null);
  const [paying, setPaying] = useState<"TAHSILAT" | "ODEME" | null>(null);
  const [busy, setBusy] = useState(false);

  const params = new URLSearchParams({ currency, ...(from && { from }), ...(to && { to }) }).toString();
  const statement = useQuery({
    queryKey: ["accounts", "statement", account.id, params],
    queryFn: () => api.get<Statement>(`/api/accounts/${account.id}/statement?${params}`),
    placeholderData: keepPreviousData,
  });

  const tabs = [...new Set([account.currencyCode, ...account.balances.map((b) => b.currencyCode), currency])];
  const foreign = currency !== "TRY";
  const s = statement.data;
  const columns = 6 + (foreign ? 2 : 0) + (canMove ? 1 : 0);

  const confirmDelete = async () => {
    setBusy(true);
    try {
      if (deleting?.line) {
        await api.del(`/api/account-transactions/${deleting.line.id}`);
        toast("Hareket silindi");
        await qc.invalidateQueries({ queryKey: ["accounts"] });
      } else {
        await api.del(`/api/accounts/${account.id}`);
        toast("Cari kart silindi");
        navigate("/cariler", { replace: true });
        void qc.invalidateQueries({ queryKey: ["accounts", "list"] });
      }
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Silinemedi", "error");
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const info = [
    account.contactName,
    account.phone,
    account.email,
    [account.address, account.district, account.city].filter(Boolean).join(", "),
    [account.taxOffice && `${account.taxOffice} V.D.`, account.taxNumber].filter(Boolean).join(" "),
  ].filter(Boolean);

  return (
    <div className="max-w-6xl print:max-w-none">
      <Link to="/cariler" className="mb-2 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline print:hidden">
        <ArrowLeft className="size-4" /> Cari Hesaplar
      </Link>
      <div className="mb-3 hidden text-sm print:block">
        <b>{me.companyName}</b> · Cari Hesap Ekstresi ({currencyLabel(currency)}) ·{" "}
        {from ? formatDate(from) : "Başlangıç"} - {formatDate(to || todayIso())}
      </div>

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-900">{account.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span className="num">{account.code}</span>
            <Badge tone="blue">{ACCOUNT_TYPES[account.type]}</Badge>
            {!account.active && <Badge tone="amber">Pasif</Badge>}
          </div>
          {info.length > 0 && <p className="mt-1 text-sm text-slate-600">{info.join(" · ")}</p>}
          {account.notes && <p className="mt-1 text-sm text-slate-500 print:hidden">Not: {account.notes}</p>}
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {can("cari.duzenle") && (
            <>
              <Button variant="danger" onClick={() => setDeleting({})}>
                <Trash2 className="size-4" /> Kartı Sil
              </Button>
              <Button variant="secondary" onClick={() => setEditingCard(true)}>
                <Pencil className="size-4" /> Kartı Düzenle
              </Button>
            </>
          )}
          {can("kasa.hareket") && account.active && (
            <>
              <Button variant="secondary" onClick={() => setPaying("TAHSILAT")}>
                <ArrowDownLeft className="size-4" /> Tahsilat
              </Button>
              <Button variant="secondary" onClick={() => setPaying("ODEME")}>
                <ArrowUpRight className="size-4" /> Ödeme
              </Button>
            </>
          )}
          {canMove && account.active && (
            <Button onClick={() => setMoving({})}>
              <Plus className="size-4" /> Yeni Hareket
            </Button>
          )}
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
        {tabs.map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={code === currency}
            onClick={() => setCurrency(code)}
            className={`rounded-md border px-3 py-1.5 text-left text-sm ${
              code === currency ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <span className="block text-xs text-slate-500">{currencyLabel(code)} bakiyesi</span>
            <span className="font-semibold">
              <BalanceText value={account.balances.find((b) => b.currencyCode === code)?.balance ?? "0"} />
            </span>
          </button>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <Input type="date" aria-label="Başlangıç tarihi" className="w-38!" value={from} onChange={(e) => setFrom(e.target.value)} />
          –
          <Input type="date" aria-label="Bitiş tarihi" className="w-38!" value={to} onChange={(e) => setTo(e.target.value)} />
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer className="size-4" /> Yazdır
          </Button>
        </div>
      </div>

      {statement.isError && <Alert>{statement.error.message}</Alert>}
      {statement.isPending && <Spinner />}
      {s && (
        <Card>
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Tarih</th>
                  <th className={table.th}>İşlem</th>
                  <th className={table.th}>Açıklama</th>
                  <th className={`${table.th} text-right`}>Borç</th>
                  <th className={`${table.th} text-right`}>Alacak</th>
                  <th className={`${table.th} text-right`}>Bakiye</th>
                  {foreign && <th className={`${table.th} text-right`}>Kur</th>}
                  {foreign && <th className={`${table.th} text-right`}>TL karşılığı</th>}
                  {canMove && <th className={`${table.th} print:hidden`} />}
                </tr>
              </thead>
              <tbody>
                {Number(s.opening) !== 0 && (
                  <tr className="bg-slate-50 text-slate-600">
                    <td className={`${table.td} num`}>{formatDate(from)}</td>
                    <td className={table.td} colSpan={4}>Önceki dönemden devir</td>
                    <td className={`${table.td} text-right`}><BalanceText value={s.opening} /></td>
                    {columns > 6 && <td className={table.td} colSpan={columns - 6} />}
                  </tr>
                )}
                {s.lines.map((l) => (
                  <tr key={l.id} className={table.row} title={l.createdByName ? `Kaydeden: ${l.createdByName}` : undefined}>
                    <td className={`${table.td} num whitespace-nowrap`}>{formatDate(l.date)}</td>
                    <td className={table.td}>
                      {l.chequeId ? (
                        <ChequeLink id={l.chequeId}>{TRANSACTION_LABELS[l.kind]}</ChequeLink>
                      ) : (
                        <InvoiceLink id={l.invoiceId}>{TRANSACTION_LABELS[l.kind]}</InvoiceLink>
                      )}
                    </td>
                    <td className={table.td}>
                      {l.description || (l.documentNo ? "" : "—")}
                      {l.documentNo && <span className="text-slate-500"> Belge: {l.documentNo}</span>}
                    </td>
                    <td className={`${table.td} num text-right`}>{l.direction === "B" && formatAmount(l.amount)}</td>
                    <td className={`${table.td} num text-right`}>{l.direction === "A" && formatAmount(l.amount)}</td>
                    <td className={`${table.td} text-right`}><BalanceText value={l.balance} /></td>
                    {foreign && <td className={`${table.td} num text-right text-slate-500`}>{formatRate(l.exchangeRate)}</td>}
                    {foreign && <td className={`${table.td} num text-right text-slate-500`}>{formatAmount(l.baseAmount)}</td>}
                    {canMove && (
                      <td className={`${table.td} text-right whitespace-nowrap print:hidden`}>
                        {l.invoiceId === null && l.cashTransactionId === null && !l.chequeId && (
                          <>
                            <Button variant="ghost" className="h-8 px-2" onClick={() => setMoving({ line: l })} aria-label="Hareketi düzenle">
                              <Pencil className="size-4" />
                            </Button>
                            <Button variant="ghost" className="h-8 px-2" onClick={() => setDeleting({ line: l })} aria-label="Hareketi sil">
                              <Trash2 className="size-4" />
                            </Button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {s.lines.length === 0 && (
                  <tr>
                    <td colSpan={columns} className="p-8 text-center text-slate-500">Bu tarih aralığında hareket yok.</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-3 py-2.5" colSpan={3}>Toplam</td>
                  <td className="num px-3 py-2.5 text-right">{formatAmount(s.debit)}</td>
                  <td className="num px-3 py-2.5 text-right">{formatAmount(s.credit)}</td>
                  <td className="px-3 py-2.5 text-right"><BalanceText value={s.closing} /></td>
                  {columns > 6 && <td colSpan={columns - 6} />}
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}

      {paying && (
        <CashDialog initial={{ kind: paying, account, accountCurrency: currency }} onClose={() => setPaying(null)} />
      )}
      {editingCard && <AccountDialog account={account} onClose={() => setEditingCard(false)} />}
      {moving && (
        <TransactionDialog
          account={account}
          line={moving.line}
          currency={currency}
          onClose={() => setMoving(null)}
          onSaved={setCurrency}
        />
      )}
      {deleting && (
        <Dialog
          open
          title={deleting.line ? "Hareketi sil" : "Cari kartı sil"}
          onClose={() => setDeleting(null)}
          width="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>Vazgeç</Button>
              <Button variant="danger" loading={busy} onClick={confirmDelete}>Sil</Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            {deleting.line
              ? `${formatDate(deleting.line.date)} tarihli ${formatAmount(deleting.line.amount)} ${currencyLabel(deleting.line.currencyCode)} tutarındaki hareket silinecek ve bakiye değişecek. Emin misiniz?`
              : `"${account.name}" kartı silinecek. Hareketi olan kartlar silinemez; onları pasif yapabilirsiniz.`}
          </p>
        </Dialog>
      )}
    </div>
  );
}
