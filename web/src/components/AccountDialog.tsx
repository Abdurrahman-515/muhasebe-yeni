import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { currencyLabel } from "../../../shared/format.ts";
import { ACCOUNT_TYPES, type AccountInput } from "../../../shared/validation.ts";
import { api, type Account, type Currency } from "../api.ts";
import { useForm } from "../useForm.ts";
import { Alert, Button, Checkbox, Dialog, Field, Input, Select, useToast } from "./ui.tsx";

const emptyAccount: AccountInput = {
  code: "", name: "", type: "MUSTERI", contactName: "", taxOffice: "", taxNumber: "", address: "", district: "",
  city: "", phone: "", email: "", notes: "", currencyCode: "TRY", active: true,
};

/** Cari kart ekleme / düzenleme penceresi. */
export function AccountDialog({
  account,
  onClose,
  onCreated,
}: {
  account?: Account;
  onClose: () => void;
  onCreated?: (id: number) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const form = useForm<AccountInput>(account ? pick(account) : emptyAccount);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (account) {
        await api.put(`/api/accounts/${account.id}`, form.values);
        toast("Cari kart güncellendi");
      } else {
        const row = await api.post<{ id: number; code: string }>("/api/accounts", form.values);
        toast(`Cari kart eklendi (${row.code})`);
        onCreated?.(row.id);
      }
      await qc.invalidateQueries({ queryKey: ["accounts"] });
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
      title={account ? "Cari Kartı Düzenle" : "Yeni Cari Kart"}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="account-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="account-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field label="Cari adı / unvanı *" error={form.errors.name} className="sm:col-span-2">
          <Input autoFocus maxLength={250} {...form.bind("name")} />
        </Field>
        <Field label="Tür *" error={form.errors.type}>
          <Select {...form.bind("type")}>
            {Object.entries(ACCOUNT_TYPES).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cari kodu" error={form.errors.code} hint={account ? undefined : "Boş bırakırsanız otomatik verilir"}>
          <Input maxLength={30} {...form.bind("code")} />
        </Field>
        <Field label="Vergi dairesi" error={form.errors.taxOffice}>
          <Input maxLength={100} {...form.bind("taxOffice")} />
        </Field>
        <Field label="Vergi no / T.C. kimlik no" error={form.errors.taxNumber}>
          <Input inputMode="numeric" maxLength={11} {...form.bind("taxNumber")} />
        </Field>
        <Field label="Yetkili kişi" error={form.errors.contactName}>
          <Input maxLength={100} {...form.bind("contactName")} />
        </Field>
        <Field label="Telefon" error={form.errors.phone}>
          <Input type="tel" maxLength={50} {...form.bind("phone")} />
        </Field>
        <Field label="E-posta" error={form.errors.email}>
          <Input type="email" maxLength={200} {...form.bind("email")} />
        </Field>
        <Field label="Para birimi" error={form.errors.currencyCode} hint="Yeni kayıtlarda önerilir; başka dövizle de çalışılabilir">
          <Select {...form.bind("currencyCode")}>
            {(currencies.data ?? [{ code: form.values.currencyCode, name: "", active: true }])
              .filter((c) => c.active || c.code === form.values.currencyCode)
              .map((c) => (
                <option key={c.code} value={c.code}>{currencyLabel(c.code)} {c.name && `- ${c.name}`}</option>
              ))}
          </Select>
        </Field>
        <Field label="Adres" error={form.errors.address} className="sm:col-span-2">
          <Input maxLength={500} {...form.bind("address")} />
        </Field>
        <Field label="İlçe" error={form.errors.district}>
          <Input maxLength={100} {...form.bind("district")} />
        </Field>
        <Field label="İl" error={form.errors.city}>
          <Input maxLength={100} {...form.bind("city")} />
        </Field>
        <Field label="Notlar" error={form.errors.notes} className="sm:col-span-2">
          <Input maxLength={1000} {...form.bind("notes")} />
        </Field>
        <Checkbox
          label="Aktif (listelerde görünür, hareket girilebilir)"
          checked={form.values.active}
          onChange={(e) => form.set("active", e.target.checked)}
        />
      </form>
    </Dialog>
  );
}

function pick(a: Account): AccountInput {
  return Object.fromEntries(Object.keys(emptyAccount).map((k) => [k, a[k as keyof AccountInput]])) as AccountInput;
}
