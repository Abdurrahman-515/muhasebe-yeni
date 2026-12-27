import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { currencyLabel, formatPrice, formatQuantity } from "../../../shared/format.ts";
import { PRODUCT_TYPES, UNITS, VAT_RATES, type ProductInput } from "../../../shared/validation.ts";
import { api, type Currency, type Product } from "../api.ts";
import { useForm } from "../useForm.ts";
import { Alert, Button, Checkbox, Dialog, Field, Input, Select, useToast } from "./ui.tsx";

const emptyProduct: ProductInput = {
  code: "", barcode: "", name: "", type: "URUN", category: "", unit: "ADET", vatRate: 20, purchasePrice: "",
  purchaseCurrency: "TRY", salePrice: "", saleCurrency: "TRY", saleVatIncluded: false, minStock: "", notes: "", active: true,
};

/** Ürün / hizmet kartı ekleme ve düzenleme penceresi. */
export function ProductDialog({
  product,
  categories,
  onClose,
  onCreated,
}: {
  product?: Product;
  categories: string[];
  onClose: () => void;
  onCreated?: (id: number) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const currencies = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });
  const form = useForm<ProductInput>(product ? pick(product) : emptyProduct);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form.values, vatRate: Number(form.values.vatRate) };
      if (product) {
        await api.put(`/api/products/${product.id}`, body);
        toast("Ürün kartı güncellendi");
      } else {
        const row = await api.post<{ id: number; code: string }>("/api/products", body);
        toast(`Ürün kartı eklendi (${row.code})`);
        onCreated?.(row.id);
      }
      await qc.invalidateQueries({ queryKey: ["products"] });
      onClose();
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  const currencySelect = (key: "purchaseCurrency" | "saleCurrency", label: string) => (
    <div className="w-24 shrink-0">
      <Select aria-label={label} {...form.bind(key)}>
        {(currencies.data ?? [{ code: form.values[key], active: true }])
          .filter((c) => c.active || c.code === form.values[key])
          .map((c) => (
            <option key={c.code} value={c.code}>{currencyLabel(c.code)}</option>
          ))}
      </Select>
    </div>
  );

  return (
    <Dialog
      open
      title={product ? "Ürün Kartını Düzenle" : "Yeni Ürün / Hizmet"}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="product-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="product-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field label="Ad *" error={form.errors.name} className="sm:col-span-2">
          <Input autoFocus maxLength={250} {...form.bind("name")} />
        </Field>
        <Field label="Tür *" error={form.errors.type} hint={form.values.type === "HIZMET" ? "Hizmetin stoğu tutulmaz" : undefined}>
          <Select {...form.bind("type")}>
            {Object.entries(PRODUCT_TYPES).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Kategori" error={form.errors.category} hint="Yazdığınız yeni kategori listeye eklenir">
          <Input maxLength={100} list="product-categories" {...form.bind("category")} />
          <datalist id="product-categories">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </Field>
        <Field label="Ürün kodu" error={form.errors.code} hint={product ? undefined : "Boş bırakırsanız otomatik verilir"}>
          <Input maxLength={30} {...form.bind("code")} />
        </Field>
        <Field label="Barkod" error={form.errors.barcode}>
          <Input
            maxLength={50}
            {...form.bind("barcode")}
            // Barkod okuyucu kodun ardından Enter gönderir; form yarım kaydedilmesin.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          />
        </Field>
        <Field label="Birim *" error={form.errors.unit}>
          <Select {...form.bind("unit")}>
            {Object.entries(UNITS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        </Field>
        <Field label="KDV oranı *" error={form.errors.vatRate}>
          <Select value={form.values.vatRate} onChange={(e) => form.set("vatRate", Number(e.target.value))}>
            {VAT_RATES.map((v) => <option key={v} value={v}>%{v}</option>)}
          </Select>
        </Field>
        <Field label="Alış fiyatı (KDV hariç)" error={form.errors.purchasePrice}>
          <div className="flex gap-2">
            <Input inputMode="decimal" placeholder="0,00" className="num text-right" {...form.bind("purchasePrice")} />
            {currencySelect("purchaseCurrency", "Alış para birimi")}
          </div>
        </Field>
        <Field label={`Satış fiyatı (KDV ${form.values.saleVatIncluded ? "dahil" : "hariç"})`} error={form.errors.salePrice}>
          <div className="flex gap-2">
            <Input inputMode="decimal" placeholder="0,00" className="num text-right" {...form.bind("salePrice")} />
            {currencySelect("saleCurrency", "Satış para birimi")}
          </div>
        </Field>
        {form.values.type === "URUN" ? (
          <Field label="En az stok" error={form.errors.minStock} hint="Stok buna inince uyarılır; boşsa uyarı olmaz">
            <Input inputMode="decimal" className="num text-right" {...form.bind("minStock")} />
          </Field>
        ) : (
          <div />
        )}
        <div className="self-center">
          <Checkbox
            label="Satış fiyatına KDV dahil"
            checked={form.values.saleVatIncluded}
            onChange={(e) => form.set("saleVatIncluded", e.target.checked)}
          />
        </div>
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

function pick(p: Product): ProductInput {
  const values = Object.fromEntries(Object.keys(emptyProduct).map((k) => [k, p[k as keyof ProductInput]])) as ProductInput;
  return {
    ...values,
    purchasePrice: Number(p.purchasePrice) ? formatPrice(p.purchasePrice) : "",
    salePrice: Number(p.salePrice) ? formatPrice(p.salePrice) : "",
    minStock: Number(p.minStock) ? formatQuantity(p.minStock) : "",
  };
}
