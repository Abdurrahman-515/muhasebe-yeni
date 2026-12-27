import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { currencyLabel, formatAmount } from "../../../shared/format.ts";
import { CASH_ACCOUNT_TYPES, type CashAccountInput } from "../../../shared/validation.ts";
import { api, type CashAccount, type Currency } from "../api.ts";
import { Alert, Badge, Button, Card, Checkbox, Dialog, Field, Input, PageHeader, Select, Spinner, table, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

export function CashAccountsPage() {
  const q = useQuery({ queryKey: ["cash", "accounts"], queryFn: () => api.get<CashAccount[]>("/api/cash-accounts") });
  const [editing, setEditing] = useState<{ account?: CashAccount } | null>(null);

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Kasa ve Banka Hesapları"
        subtitle="Her hesap tek para birimiyle çalışır. Döviz kasanız ya da hesabınız için ayrı kart açın."
        actions={
          <Button onClick={() => setEditing({})}>
            <Plus className="size-4" /> Yeni Hesap
          </Button>
        }
      />
      {q.isError && <Alert>{q.error.message}</Alert>}
      <Card>
        {q.isPending ? (
          <Spinner />
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Hesap adı</th>
                  <th className={table.th}>Tür</th>
                  <th className={table.th}>Banka / IBAN</th>
                  <th className={table.th}>Durum</th>
                  <th className={`${table.th} text-right`}>Bakiye</th>
                  <th className={table.th} />
                </tr>
              </thead>
              <tbody>
                {q.data?.map((a) => (
                  <tr key={a.id} className={table.row} onDoubleClick={() => setEditing({ account: a })}>
                    <td className={`${table.td} font-medium text-slate-900`}>{a.name}</td>
                    <td className={table.td}>{CASH_ACCOUNT_TYPES[a.type]}</td>
                    <td className={`${table.td} num`}>{[a.bankName, a.iban].filter(Boolean).join(" · ") || "—"}</td>
                    <td className={table.td}>{a.active ? <Badge tone="green">Aktif</Badge> : <Badge>Pasif</Badge>}</td>
                    <td className={`${table.td} num text-right whitespace-nowrap`}>{formatAmount(a.balance)} {currencyLabel(a.currencyCode)}</td>
                    <td className={`${table.td} text-right`}>
                      <Button variant="ghost" className="h-8 px-2" onClick={() => setEditing({ account: a })} aria-label="Düzenle">
                        <Pencil className="size-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <CashAccountDialog account={editing.account} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CashAccountDialog({ account, onClose }: { account?: CashAccount; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const form = useForm<CashAccountInput>({
    name: account?.name ?? "",
    type: account?.type ?? "BANKA",
    currencyCode: account?.currencyCode ?? "TRY",
    bankName: account?.bankName ?? "",
    iban: account?.iban ?? "",
    active: account?.active ?? true,
  });
  const [saving, setSaving] = useState(false);
  const isBank = form.values.type === "BANKA";

  const run = async (action: () => Promise<unknown>, message: string) => {
    setSaving(true);
    try {
      await action();
      await qc.invalidateQueries({ queryKey: ["cash"] });
      toast(message);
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
      title={account ? "Hesabı Düzenle" : "Yeni Kasa / Banka Hesabı"}
      onClose={onClose}
      footer={
        <>
          {account && (
            <Button
              variant="danger"
              type="button"
              className="mr-auto"
              disabled={saving}
              onClick={() => run(() => api.del(`/api/cash-accounts/${account.id}`), "Hesap silindi")}
            >
              Sil
            </Button>
          )}
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="cash-account-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form
        id="cash-account-form"
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const body = isBank ? form.values : { ...form.values, bankName: "", iban: "" };
          void run(
            () => (account ? api.put(`/api/cash-accounts/${account.id}`, body) : api.post("/api/cash-accounts", body)),
            account ? "Hesap güncellendi" : "Hesap eklendi",
          );
        }}
      >
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field label="Hesap adı *" error={form.errors.name} className="sm:col-span-2">
          <Input autoFocus maxLength={100} {...form.bind("name")} />
        </Field>
        <Field label="Tür *" error={form.errors.type}>
          <Select {...form.bind("type")}>
            {Object.entries(CASH_ACCOUNT_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </Field>
        <Field label="Para birimi *" error={form.errors.currencyCode}>
          <Select {...form.bind("currencyCode")}>
            {(currencies.data ?? [{ code: form.values.currencyCode, active: true }])
              .filter((c) => c.active || c.code === form.values.currencyCode)
              .map((c) => <option key={c.code} value={c.code}>{currencyLabel(c.code)}</option>)}
          </Select>
        </Field>
        {isBank && (
          <>
            <Field label="Banka" error={form.errors.bankName}>
              <Input maxLength={100} {...form.bind("bankName")} />
            </Field>
            <Field label="IBAN" error={form.errors.iban}>
              <Input maxLength={42} className="num" {...form.bind("iban")} />
            </Field>
          </>
        )}
        <Checkbox label="Aktif" checked={form.values.active} onChange={(e) => form.set("active", e.target.checked)} />
      </form>
    </Dialog>
  );
}
