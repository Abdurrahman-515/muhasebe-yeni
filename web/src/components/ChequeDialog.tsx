import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CHEQUE_DIRECTIONS, CHEQUE_TYPES, type ChequeDirection, type ChequeType } from "../../../shared/cheque.ts";
import { currencyLabel, todayIso } from "../../../shared/format.ts";
import { api, type Currency, type PickAccount } from "../api.ts";
import { useForm } from "../useForm.ts";
import { AccountPicker } from "./AccountPicker.tsx";
import { Alert, Button, Dialog, Field, Input, Select, useToast } from "./ui.tsx";

/** Yeni çek ya da senet girişi. */
export function ChequeDialog({ direction, onClose }: { direction: ChequeDirection; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const [account, setAccount] = useState<PickAccount | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useForm({
    type: "CEK" as ChequeType,
    number: "",
    bankName: "",
    drawer: "",
    date: todayIso(),
    dueDate: "",
    amount: "",
    currencyCode: "TRY",
    exchangeRate: "",
    notes: "",
  });
  const v = form.values;
  const received = direction === "A";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/api/cheques", {
        ...v,
        direction,
        accountId: account?.id ?? 0,
        exchangeRate: v.currencyCode === "TRY" ? "" : v.exchangeRate,
        bankName: v.type === "CEK" ? v.bankName : "",
        drawer: received ? v.drawer : "",
      });
      for (const key of ["cheques", "accounts"]) await qc.invalidateQueries({ queryKey: [key] });
      toast(`${CHEQUE_TYPES[v.type]} kaydedildi`);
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
      title={`${CHEQUE_DIRECTIONS[direction]} Çek / Senet`}
      onClose={onClose}
      width="max-w-xl"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="cheque-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="cheque-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field label="Tür *" error={form.errors.type}>
          <Select autoFocus {...form.bind("type")}>
            {Object.entries(CHEQUE_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </Field>
        <Field label={`${CHEQUE_TYPES[v.type]} no`} error={form.errors.number}>
          <Input maxLength={50} className="num" {...form.bind("number")} />
        </Field>
        <div className="sm:col-span-2">
          <AccountPicker
            account={account}
            error={form.errors.accountId}
            onChange={(a) => {
              setAccount(a);
              if (a) form.set("currencyCode", a.currencyCode);
            }}
          />
        </div>
        <Field label="Tutar *" error={form.errors.amount}>
          <Input inputMode="decimal" placeholder="0,00" className="num text-right" {...form.bind("amount")} />
        </Field>
        <Field label="Para birimi *" error={form.errors.currencyCode}>
          <Select {...form.bind("currencyCode")}>
            {(currencies.data ?? [{ code: v.currencyCode, active: true }])
              .filter((c) => c.active || c.code === v.currencyCode)
              .map((c) => <option key={c.code} value={c.code}>{currencyLabel(c.code)}</option>)}
          </Select>
        </Field>
        <Field label={received ? "Alındığı tarih *" : "Verildiği tarih *"} error={form.errors.date}>
          <Input type="date" required {...form.bind("date")} />
        </Field>
        <Field label="Vade tarihi *" error={form.errors.dueDate}>
          <Input type="date" required {...form.bind("dueDate")} />
        </Field>
        {v.currencyCode !== "TRY" && (
          <Field label={`Kur (1 ${v.currencyCode} = ? TL)`} error={form.errors.exchangeRate} hint="Boşsa o günün döviz alış kuru">
            <Input inputMode="decimal" className="num text-right" {...form.bind("exchangeRate")} />
          </Field>
        )}
        {v.type === "CEK" && (
          <Field label="Çekin bankası" error={form.errors.bankName}>
            <Input maxLength={100} {...form.bind("bankName")} />
          </Field>
        )}
        {received && (
          <Field label="Asıl borçlu" error={form.errors.drawer} hint="Cariden farklıysa yazın">
            <Input maxLength={150} {...form.bind("drawer")} />
          </Field>
        )}
        <Field label="Not" error={form.errors.notes} className="sm:col-span-2">
          <Input maxLength={500} {...form.bind("notes")} />
        </Field>
      </form>
    </Dialog>
  );
}
