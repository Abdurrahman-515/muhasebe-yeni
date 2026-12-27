import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { api, type Warehouse } from "../api.ts";
import { Alert, Badge, Button, Card, Checkbox, Dialog, Field, Input, PageHeader, Spinner, table, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

export function WarehousesPage() {
  const q = useQuery({ queryKey: ["warehouses"], queryFn: () => api.get<Warehouse[]>("/api/warehouses") });
  const [editing, setEditing] = useState<{ warehouse?: Warehouse } | null>(null);

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Depolar"
        subtitle="Ürünlerin durduğu yerler: depo, mağaza, araç vb."
        actions={
          <Button onClick={() => setEditing({})}>
            <Plus className="size-4" /> Yeni Depo
          </Button>
        }
      />
      {q.isError && <Alert>{q.error.message}</Alert>}
      <Card>
        {q.isPending ? (
          <Spinner />
        ) : (
          <table className={table.table}>
            <thead>
              <tr>
                <th className={table.th}>Depo adı</th>
                <th className={table.th}>Durum</th>
                <th className={table.th} />
              </tr>
            </thead>
            <tbody>
              {q.data?.map((w) => (
                <tr key={w.id} className={table.row} onDoubleClick={() => setEditing({ warehouse: w })}>
                  <td className={`${table.td} font-medium text-slate-900`}>{w.name}</td>
                  <td className={table.td}>{w.active ? <Badge tone="green">Aktif</Badge> : <Badge>Pasif</Badge>}</td>
                  <td className={`${table.td} text-right`}>
                    <Button variant="ghost" className="h-8 px-2" onClick={() => setEditing({ warehouse: w })} aria-label="Düzenle">
                      <Pencil className="size-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {editing && <WarehouseDialog warehouse={editing.warehouse} onClose={() => setEditing(null)} />}
    </div>
  );
}

function WarehouseDialog({ warehouse, onClose }: { warehouse?: Warehouse; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const form = useForm({ name: warehouse?.name ?? "", active: warehouse?.active ?? true });
  const [saving, setSaving] = useState(false);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setSaving(true);
    try {
      await action();
      await qc.invalidateQueries({ queryKey: ["warehouses"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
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
      title={warehouse ? "Depoyu Düzenle" : "Yeni Depo"}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          {warehouse && (
            <Button
              variant="danger"
              type="button"
              className="mr-auto"
              disabled={saving}
              onClick={() => run(() => api.del(`/api/warehouses/${warehouse.id}`), "Depo silindi")}
            >
              Sil
            </Button>
          )}
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="warehouse-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form
        id="warehouse-form"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => (warehouse ? api.put(`/api/warehouses/${warehouse.id}`, form.values) : api.post("/api/warehouses", form.values)),
            warehouse ? "Depo güncellendi" : "Depo eklendi",
          );
        }}
      >
        {form.formError && <Alert>{form.formError}</Alert>}
        <Field label="Depo adı *" error={form.errors.name}>
          <Input autoFocus maxLength={100} {...form.bind("name")} />
        </Field>
        <Checkbox label="Aktif" checked={form.values.active} onChange={(e) => form.set("active", e.target.checked)} />
      </form>
    </Dialog>
  );
}
