import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { currencyLabel, formatAmount, todayIso } from "../../../shared/format.ts";
import { CASH_KINDS, type CashKind } from "../../../shared/validation.ts";
import { api, type CashAccount, type Currency, type PickAccount } from "../api.ts";
import { useForm } from "../useForm.ts";
import { Combobox } from "./Combobox.tsx";
import { Alert, Button, Dialog, Field, Input, Select, Spinner, useToast } from "./ui.tsx";

const COMMON_EXPENSES = ["Banka masrafı", "Elektrik", "İnternet ve telefon", "Kargo", "Kira", "Maaş", "SGK", "Su", "Vergi", "Yakıt", "Yemek"];

export interface CashInitial {
  kind?: CashKind;
  cashAccountId?: number;
  account?: { id: number; name: string };
  accountCurrency?: string;
  /** accountCurrency para biriminde önerilen tutar */
  amount?: string;
  documentNo?: string;
}

/** Tahsilat, ödeme, gelir, gider ve transfer penceresi. */
export function CashDialog({ initial = {}, onClose }: { initial?: CashInitial; onClose: () => void }) {
  const cash = useQuery({ queryKey: ["cash", "accounts"], queryFn: () => api.get<CashAccount[]>("/api/cash-accounts") });
  const active = cash.data?.filter((a) => a.active);
  if (active && active.length > 0) return <CashForm initial={initial} cashAccounts={active} onClose={onClose} />;
  return (
    <Dialog open title="Yeni Kasa / Banka Hareketi" onClose={onClose}>
      {cash.isPending ? <Spinner /> : <Alert>{cash.error?.message ?? "Aktif kasa ya da banka hesabı yok; Ayarlar'dan ekleyin."}</Alert>}
    </Dialog>
  );
}

function CashForm({ initial, cashAccounts, onClose }: { initial: CashInitial; cashAccounts: CashAccount[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  // Önce seçili hesap, yoksa carinin para birimiyle çalışan ilk hesap
  const first =
    cashAccounts.find((a) => a.id === initial.cashAccountId) ??
    cashAccounts.find((a) => a.currencyCode === initial.accountCurrency) ??
    cashAccounts[0]!;
  const form = useForm({
    kind: initial.kind ?? ("TAHSILAT" as CashKind),
    cashAccountId: String(first.id),
    toCashAccountId: "",
    accountCurrency: initial.accountCurrency ?? first.currencyCode,
    amount: initial.amount && first.currencyCode === initial.accountCurrency ? formatAmount(initial.amount) : "",
    otherAmount: initial.amount && first.currencyCode !== initial.accountCurrency ? formatAmount(initial.amount) : "",
    exchangeRate: "",
    date: todayIso(),
    category: "",
    documentNo: initial.documentNo ?? "",
    description: "",
  });
  const [account, setAccount] = useState<{ id: number; name: string } | null>(initial.account ?? null);
  const [saving, setSaving] = useState(false);
  const v = form.values;
  const own = cashAccounts.find((a) => a.id === Number(v.cashAccountId)) ?? first;
  const target = cashAccounts.find((a) => a.id === Number(v.toCashAccountId));
  const withAccount = v.kind === "TAHSILAT" || v.kind === "ODEME";
  const withCategory = v.kind === "GELIR" || v.kind === "GIDER";
  const otherCurrency = withAccount ? v.accountCurrency : v.kind === "TRANSFER" ? target?.currencyCode : undefined;
  const differs = otherCurrency !== undefined && otherCurrency !== own.currencyCode;

  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const categories = useQuery({
    queryKey: ["cash", "categories"],
    queryFn: () => api.get<{ kind: string; category: string }[]>("/api/cash-categories"),
    enabled: withCategory,
  });
  const suggestions = [
    ...new Set([
      ...(categories.data ?? []).filter((c) => c.kind === v.kind).map((c) => c.category),
      ...(v.kind === "GIDER" ? COMMON_EXPENSES : []),
    ]),
  ];

  // Hesap ya da tür değişince eski kurla yazılmış karşılık tutarı yanlışlıkla gönderilmesin.
  const { cashAccountId, toCashAccountId, kind } = v;
  const [context, setContext] = useState(`${cashAccountId}/${toCashAccountId}/${kind}`);
  useEffect(() => {
    const now = `${cashAccountId}/${toCashAccountId}/${kind}`;
    if (now === context) return;
    setContext(now);
    form.set("otherAmount", "");
    form.set("exchangeRate", "");
  }, [cashAccountId, toCashAccountId, kind]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/api/cash-transactions", {
        ...v,
        cashAccountId: Number(v.cashAccountId),
        toCashAccountId: v.kind === "TRANSFER" ? Number(v.toCashAccountId) || null : null,
        accountId: withAccount ? (account?.id ?? null) : null,
        accountCurrency: withAccount ? v.accountCurrency : "",
        otherAmount: differs ? v.otherAmount : "",
        exchangeRate: own.currencyCode === "TRY" ? "" : v.exchangeRate,
      });
      for (const key of ["cash", "accounts"]) await qc.invalidateQueries({ queryKey: [key] });
      toast("Hareket kaydedildi");
      onClose();
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  const options = (list: CashAccount[]) =>
    list.map((a) => (
      <option key={a.id} value={a.id}>{a.name} ({formatAmount(a.balance)} {currencyLabel(a.currencyCode)})</option>
    ));

  return (
    <Dialog
      open
      title="Yeni Kasa / Banka Hareketi"
      onClose={onClose}
      width="max-w-xl"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="cash-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="cash-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field label="İşlem türü *" error={form.errors.kind} className="sm:col-span-2">
          <Select autoFocus={!initial.account} {...form.bind("kind")}>
            {Object.entries(CASH_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </Field>
        {withAccount && (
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
                label="Cari"
                placeholder="Cari adı, kodu veya telefonu yazın"
                invalid={Boolean(form.errors.accountId)}
                queryKey={["invoice-accounts"]}
                search={(text) => api.get(`/api/invoice-accounts?${new URLSearchParams({ search: text })}`)}
                render={(a) => <>{a.name} <span className="num text-slate-500">{a.code}</span></>}
                onPick={(a) => {
                  setAccount(a);
                  form.set("accountCurrency", a.currencyCode);
                }}
              />
            )}
            {form.errors.accountId && <span className="mt-1 block text-xs text-red-600">{form.errors.accountId}</span>}
          </div>
        )}
        <Field label={v.kind === "TRANSFER" ? "Çıkan hesap *" : "Kasa / banka *"} error={form.errors.cashAccountId} className={v.kind === "TRANSFER" ? "" : "sm:col-span-2"}>
          <Select {...form.bind("cashAccountId")}>{options(cashAccounts)}</Select>
        </Field>
        {v.kind === "TRANSFER" && (
          <Field label="Giren hesap *" error={form.errors.toCashAccountId}>
            <Select {...form.bind("toCashAccountId")}>
              <option value="">Seçin</option>
              {options(cashAccounts.filter((a) => a.id !== own.id))}
            </Select>
          </Field>
        )}
        <Field label={`Tutar (${currencyLabel(own.currencyCode)}) *`} error={form.errors.amount}>
          <Input inputMode="decimal" placeholder="0,00" autoFocus={Boolean(initial.account)} className="num text-right" {...form.bind("amount")} />
        </Field>
        <Field label="Tarih *" error={form.errors.date}>
          <Input type="date" required {...form.bind("date")} />
        </Field>
        {withAccount && (
          <Field label="Carinin hangi bakiyesine işlensin" error={form.errors.accountCurrency}>
            <Select {...form.bind("accountCurrency")}>
              {(currencies.data ?? [{ code: v.accountCurrency, active: true }])
                .filter((c) => c.active || c.code === v.accountCurrency)
                .map((c) => <option key={c.code} value={c.code}>{currencyLabel(c.code)} bakiyesi</option>)}
            </Select>
          </Field>
        )}
        {differs && (
          <Field
            label={`${withAccount ? "Cariye işlenecek" : "Hesaba girecek"} tutar (${currencyLabel(otherCurrency)})`}
            error={form.errors.otherAmount}
            hint="Boş bırakırsanız günün kuruyla hesaplanır"
          >
            <Input inputMode="decimal" className="num text-right" {...form.bind("otherAmount")} />
          </Field>
        )}
        {own.currencyCode !== "TRY" && (
          <Field label={`Kur (1 ${own.currencyCode} = ? TL)`} error={form.errors.exchangeRate} hint="Boşsa o günün döviz alış kuru">
            <Input inputMode="decimal" className="num text-right" {...form.bind("exchangeRate")} />
          </Field>
        )}
        {withCategory && (
          <Field label="Kategori *" error={form.errors.category} hint="Listeden seçin ya da yenisini yazın">
            <Input maxLength={100} list="cash-categories" {...form.bind("category")} />
            <datalist id="cash-categories">{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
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
