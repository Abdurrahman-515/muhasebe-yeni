import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatQuantity, todayIso } from "../../../shared/format.ts";
import { STOCK_KINDS, UNITS, type StockKind } from "../../../shared/validation.ts";
import { api, type Product, type Warehouse } from "../api.ts";
import { useForm } from "../useForm.ts";
import { Alert, Button, Dialog, Field, Input, Select, useToast } from "./ui.tsx";

const HINTS: Partial<Record<StockKind, string>> = {
  SAYIM: "Saydığınız miktarı yazın; fark kendiliğinden işlenir",
  ACILIS: "Programa başlarken elinizde olan miktar için",
};

/** Stok giriş, çıkış, transfer ve sayım penceresi. */
export function StockDialog({
  product,
  warehouses,
  warehouseId,
  onClose,
}: {
  product: Product;
  warehouses: Warehouse[];
  warehouseId?: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const active = warehouses.filter((w) => w.active);
  const form = useForm({
    kind: "GIRIS" as StockKind,
    warehouseId: String(active.find((w) => w.id === warehouseId)?.id ?? active[0]?.id ?? ""),
    toWarehouseId: "",
    quantity: "",
    date: todayIso(),
    documentNo: "",
    description: "",
  });
  const [saving, setSaving] = useState(false);
  const { kind } = form.values;
  const current = product.stocks.find((s) => s.warehouseId === Number(form.values.warehouseId))?.quantity ?? "0";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const row = await api.post<{ id: number | null }>(`/api/products/${product.id}/movements`, {
        ...form.values,
        warehouseId: Number(form.values.warehouseId),
        toWarehouseId: kind === "TRANSFER" ? Number(form.values.toWarehouseId) || null : null,
      });
      await qc.invalidateQueries({ queryKey: ["products"] });
      toast(row.id === null ? "Sayım kayıtlı miktarla aynı; fark yok" : "Stok hareketi kaydedildi");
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
      title="Yeni Stok Hareketi"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="stock-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="stock-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <p className="text-sm font-medium text-slate-900 sm:col-span-2">{product.name}</p>
        {form.formError && <div className="sm:col-span-2"><Alert>{form.formError}</Alert></div>}
        <Field label="İşlem türü *" error={form.errors.kind} hint={HINTS[kind]} className="sm:col-span-2">
          <Select autoFocus {...form.bind("kind")}>
            {Object.entries(STOCK_KINDS).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        </Field>
        <Field
          label={kind === "TRANSFER" ? "Çıkan depo *" : "Depo *"}
          error={form.errors.warehouseId}
          hint={`Şu an: ${formatQuantity(current)} ${UNITS[product.unit]}`}
        >
          <Select {...form.bind("warehouseId")}>
            {active.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        </Field>
        {kind === "TRANSFER" && (
          <Field label="Giren depo *" error={form.errors.toWarehouseId}>
            <Select {...form.bind("toWarehouseId")}>
              <option value="">Seçin</option>
              {active
                .filter((w) => w.id !== Number(form.values.warehouseId))
                .map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label={`${kind === "SAYIM" ? "Sayılan miktar" : "Miktar"} (${UNITS[product.unit]}) *`} error={form.errors.quantity}>
          <Input inputMode="decimal" className="num text-right" {...form.bind("quantity")} />
        </Field>
        <Field label="Tarih *" error={form.errors.date}>
          <Input type="date" required {...form.bind("date")} />
        </Field>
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
