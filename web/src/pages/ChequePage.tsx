import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  actionsFor, chequeAction, CHEQUE_DIRECTIONS, CHEQUE_MOVEMENT_LABELS, CHEQUE_TYPES, OPEN_STATUSES, type ChequeAction,
} from "../../../shared/cheque.ts";
import { currencyLabel, formatAmount, formatDate, formatRate, todayIso } from "../../../shared/format.ts";
import { api, ApiError, type CashAccount, type ChequeDetail, type PickAccount } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { AccountPicker } from "../components/AccountPicker.tsx";
import { ChequeStatusBadge } from "../components/ChequeStatusBadge.tsx";
import { Alert, Badge, Button, Card, Dialog, Field, Input, PageHeader, Select, Spinner, table, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

const RELATED = ["cheques", "accounts", "cash"];

export function ChequePage() {
  const { id } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [action, setAction] = useState<ChequeAction | null>(null);
  const [confirming, setConfirming] = useState<"undo" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["cheques", "detail", id], queryFn: () => api.get<ChequeDetail>(`/api/cheques/${id}`) });

  if (q.isPending) return <Spinner />;
  if (q.isError) return <Alert>{q.error.message}</Alert>;
  const c = q.data;
  const last = c.movements[0]!;
  const canEdit = can("cek.duzenle");
  const fresh = last.action === "GIRIS";
  const back = c.direction === "V" ? "/cekler?yon=V" : "/cekler";

  const confirm = async () => {
    setBusy(true);
    try {
      if (confirming === "delete") {
        await api.del(`/api/cheques/${c.id}`);
        // Silinen evrak sunucudan yeniden istenmesin; yalnızca listeler yenilensin.
        await qc.invalidateQueries({ queryKey: ["cheques"], refetchType: "none" });
        for (const key of ["accounts", "cash"]) await qc.invalidateQueries({ queryKey: [key] });
        await navigate(back, { replace: true });
      } else {
        await api.del(`/api/cheques/${c.id}/actions/${last.id}`);
        for (const key of RELATED) await qc.invalidateQueries({ queryKey: [key] });
      }
      toast(confirming === "delete" ? "Evrak silindi" : "Son işlem geri alındı");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "İşlem yapılamadı", "error");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const info: [string, React.ReactNode][] = [
    [c.direction === "A" ? "Alındığı cari" : "Verildiği cari", can("cari.gor") ? <Link to={`/cariler/${c.accountId}`} className="text-brand-700 hover:underline">{c.accountName}</Link> : c.accountName],
    ["Tutar", <span className="num font-semibold">{formatAmount(c.amount)} {currencyLabel(c.currencyCode)}</span>],
    ["Vade", <><span className="num">{formatDate(c.dueDate)}</span> {OPEN_STATUSES.includes(c.status) && c.dueDate < todayIso() && <Badge tone="red">Geçti</Badge>}</>],
    [c.direction === "A" ? "Alındığı tarih" : "Verildiği tarih", <span className="num">{formatDate(c.date)}</span>],
    ...(c.currencyCode !== "TRY" ? [["Kur", <span className="num">{formatRate(c.exchangeRate)}</span>] as [string, React.ReactNode]] : []),
    ...(c.bankName ? [["Çekin bankası", c.bankName] as [string, React.ReactNode]] : []),
    ...(c.drawer ? [["Asıl borçlu", c.drawer] as [string, React.ReactNode]] : []),
    ...(c.notes ? [["Not", c.notes] as [string, React.ReactNode]] : []),
  ];

  return (
    <div className="max-w-5xl">
      <Link to={back} className="mb-2 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" /> Çek ve Senet
      </Link>
      <PageHeader
        title={`${CHEQUE_DIRECTIONS[c.direction]} ${CHEQUE_TYPES[c.type].toLocaleLowerCase("tr")} ${c.number}`}
        actions={
          canEdit && (
            <>
              {fresh ? (
                <Button variant="danger" onClick={() => setConfirming("delete")}>
                  <Trash2 className="size-4" /> Sil
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => setConfirming("undo")}>
                  <Undo2 className="size-4" /> Son İşlemi Geri Al
                </Button>
              )}
              {actionsFor(c.direction, c.status).map((key) => (
                <Button key={key} variant={key === "TAHSIL_ET" || key === "ODE" ? "primary" : "secondary"} onClick={() => setAction(key)}>
                  {chequeAction(key).label}
                </Button>
              ))}
            </>
          )
        }
      />
      <div className="mb-4"><ChequeStatusBadge status={c.status} /></div>

      <Card className="mb-4 p-4">
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {info.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>Tarih</th>
                <th className={table.th}>İşlem</th>
                <th className={table.th}>Hesap / cari</th>
                <th className={table.th}>Açıklama</th>
                <th className={table.th}>Kaydeden</th>
              </tr>
            </thead>
            <tbody>
              {c.movements.map((m) => (
                <tr key={m.id} className={table.row}>
                  <td className={`${table.td} num whitespace-nowrap`}>{formatDate(m.date)}</td>
                  <td className={`${table.td} font-medium`}>{CHEQUE_MOVEMENT_LABELS[m.action]}</td>
                  <td className={table.td}>{m.cashAccountName ?? m.accountName ?? "—"}</td>
                  <td className={table.td}>{m.description || "—"}</td>
                  <td className={table.td}>{m.createdByName ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {action && <ActionDialog cheque={c} action={action} onClose={() => setAction(null)} />}
      {confirming && (
        <Dialog
          open
          title={confirming === "delete" ? "Evrakı sil" : "Son işlemi geri al"}
          onClose={() => setConfirming(null)}
          width="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirming(null)}>Vazgeç</Button>
              <Button variant="danger" loading={busy} onClick={confirm}>{confirming === "delete" ? "Sil" : "Geri Al"}</Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            {confirming === "delete"
              ? "Evrak ve cari hesaptaki kaydı silinecek. Emin misiniz?"
              : `${formatDate(last.date)} tarihli "${CHEQUE_MOVEMENT_LABELS[last.action]}" işlemi, varsa cari ve kasa/banka kayıtlarıyla birlikte geri alınacak. Emin misiniz?`}
          </p>
        </Dialog>
      )}
    </div>
  );
}

function ActionDialog({ cheque, action, onClose }: { cheque: ChequeDetail; action: ChequeAction; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const info = chequeAction(action);
  const wantsCash = info.needs === "cash" || info.needs === "bank";
  const [account, setAccount] = useState<PickAccount | null>(null);
  const [saving, setSaving] = useState(false);
  const last = cheque.movements[0]!;
  const form = useForm({ date: todayIso() < last.date ? last.date : todayIso(), cashAccountId: "", description: "" });
  const cash = useQuery({
    queryKey: ["cash", "accounts"],
    queryFn: () => api.get<CashAccount[]>("/api/cash-accounts"),
    enabled: wantsCash,
  });
  const options = (cash.data ?? []).filter(
    (a) => a.active && a.currencyCode === cheque.currencyCode && (info.needs !== "bank" || a.type === "BANKA"),
  );
  // Bankaya verilmiş çek çoğunlukla o hesaba tahsil edilir.
  const suggested = options.find((a) => a.name === last.cashAccountName) ?? (options.length === 1 ? options[0] : undefined);
  const selected = form.values.cashAccountId || String(suggested?.id ?? "");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post(`/api/cheques/${cheque.id}/actions`, {
        action,
        date: form.values.date,
        description: form.values.description,
        cashAccountId: wantsCash ? Number(selected) || null : null,
        accountId: account?.id ?? null,
      });
      for (const key of RELATED) await qc.invalidateQueries({ queryKey: [key] });
      toast(CHEQUE_MOVEMENT_LABELS[action]);
      onClose();
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      title={`${info.label}: ${formatAmount(cheque.amount)} ${currencyLabel(cheque.currencyCode)}`}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="cheque-action-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="cheque-action-form" onSubmit={submit} className="grid gap-3">
        {form.formError && <Alert>{form.formError}</Alert>}
        <p className="text-sm text-slate-600">{info.hint}</p>
        {info.needs === "account" && <AccountPicker account={account} error={form.errors.accountId} onChange={setAccount} />}
        {wantsCash && (
          <Field label={info.needs === "bank" ? "Banka hesabı *" : "Kasa / banka *"} error={form.errors.cashAccountId}>
            <Select {...form.bind("cashAccountId")} value={selected}>
              <option value="">Seçin</option>
              {options.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatAmount(a.balance)} {currencyLabel(a.currencyCode)})</option>)}
            </Select>
          </Field>
        )}
        {wantsCash && cash.data && options.length === 0 && (
          <Alert tone="amber">Para birimi {currencyLabel(cheque.currencyCode)} olan uygun hesap yok. Ayarlar'daki Kasa ve Banka Hesapları'ndan ekleyin.</Alert>
        )}
        <Field label="Tarih *" error={form.errors.date}>
          <Input type="date" required min={last.date} {...form.bind("date")} />
        </Field>
        <Field label="Açıklama" error={form.errors.description}>
          <Input maxLength={300} {...form.bind("description")} />
        </Field>
      </form>
    </Dialog>
  );
}
