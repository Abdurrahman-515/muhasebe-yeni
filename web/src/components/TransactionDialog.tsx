import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { currencyLabel, formatAmount, todayIso } from "../../../shared/format.ts";
import { TRANSACTION_KINDS } from "../../../shared/validation.ts";
import { api, type Account, type Currency, type StatementLine } from "../api.ts";
import { useForm } from "../useForm.ts";
import { Alert, Button, Dialog, Field, Input, Select, useToast } from "./ui.tsx";

/** Cari hareket ekleme / düzenleme penceresi. */
export function TransactionDialog({
  account,
  line,
  currency,
  onClose,
  onSaved,
}: {
  account: Account;
  line?: StatementLine;
  currency: string;
  onClose: () => void;
  onSaved: (currency: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const form = useForm({
    date: line?.date ?? todayIso(),
    kind: line?.kind ?? "DEKONT",
    direction: line?.direction ?? "B",
    amount: line ? formatAmount(line.amount) : "",
    currencyCode: line?.currencyCode ?? currency,
    exchangeRate: line && line.currencyCode !== "TRY" ? line.exchangeRate.replace(/\.?0+$/, "").replace(".", ",") : "",
    documentNo: line?.documentNo ?? "",
    description: line?.description ?? "",
  });
  const [saving, setSaving] = useState(false);
  const foreign = form.values.currencyCode !== "TRY";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form.values, exchangeRate: foreign ? form.values.exchangeRate : "" };
      if (line) await api.put(`/api/account-transactions/${line.id}`, body);
      else await api.post(`/api/accounts/${account.id}/transactions`, body);
      await qc.invalidateQueries({ queryKey: ["accounts"] });
      toast(line ? "Hareket güncellendi" : "Hareket kaydedildi");
      onSaved(form.values.currencyCode);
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
      title={line ? "Hareketi Düzenle" : "Yeni Cari Hareket"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="transaction-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="transaction-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <p className="text-sm font-medium text-slate-900 sm:col-span-2">{account.name}</p>
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field
          label="Borç / Alacak *"
          error={form.errors.direction}
          hint={form.values.direction === "B" ? "Carinin bize borcu artar" : "Carinin bizden alacağı artar"}
        >
          <Select autoFocus {...form.bind("direction")}>
            <option value="B">Borç</option>
            <option value="A">Alacak</option>
          </Select>
        </Field>
        <Field label="İşlem türü *" error={form.errors.kind} hint="Eski programdan gelen bakiyeler için Açılış seçin">
          <Select {...form.bind("kind")}>
            {Object.entries(TRANSACTION_KINDS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tutar *" error={form.errors.amount}>
          <Input inputMode="decimal" placeholder="0,00" className="num text-right" {...form.bind("amount")} />
        </Field>
        <Field label="Para birimi *" error={form.errors.currencyCode}>
          <Select
            {...form.bind("currencyCode")}
            onChange={(e) => {
              form.set("currencyCode", e.target.value);
              form.set("exchangeRate", "");
            }}
          >
            {(currencies.data ?? [{ code: form.values.currencyCode, active: true }])
              .filter((c) => c.active || c.code === form.values.currencyCode)
              .map((c) => (
                <option key={c.code} value={c.code}>{currencyLabel(c.code)}</option>
              ))}
          </Select>
        </Field>
        <Field label="Tarih *" error={form.errors.date}>
          <Input type="date" required {...form.bind("date")} />
        </Field>
        {foreign && (
          <Field label="Kur" error={form.errors.exchangeRate} hint="Boş bırakırsanız o günün döviz alış kuru kullanılır">
            <Input inputMode="decimal" className="num text-right" {...form.bind("exchangeRate")} />
          </Field>
        )}
        <Field label="Belge no" error={form.errors.documentNo}>
          <Input maxLength={50} {...form.bind("documentNo")} />
        </Field>
        <Field label="Açıklama" error={form.errors.description} className="sm:col-span-2">
          <Input maxLength={300} {...form.bind("description")} />
        </Field>
      </form>
    </Dialog>
  );
}
