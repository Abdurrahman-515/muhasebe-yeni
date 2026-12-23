import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type Company } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { CompanyFields, emptyCompany } from "../components/CompanyFields.tsx";
import { Alert, Button, Card, PageHeader, Spinner, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

export function CompanyPage() {
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const canEdit = can("firma.duzenle");
  const { data } = useQuery({ queryKey: ["company"], queryFn: () => api.get<Company>("/api/company") });
  const form = useForm<Company>({ ...emptyCompany });
  const [saving, setSaving] = useState(false);
  const { reset } = form;

  useEffect(() => {
    if (data) reset({ ...emptyCompany, ...pick(data) });
  }, [data]);

  if (!data) return <Spinner />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put("/api/company", form.values);
      await qc.invalidateQueries({ queryKey: ["company"] });
      await qc.invalidateQueries({ queryKey: ["me"] });
      form.setFormError("");
      toast("Firma bilgileri kaydedildi");
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl">
      <PageHeader title="Firma Bilgileri" subtitle="Faturalarda ve raporlarda bu bilgiler kullanılır." />
      <Card className="p-5">
        <form onSubmit={submit} className="space-y-4">
          {!canEdit && <Alert tone="amber">Firma bilgilerini değiştirme yetkiniz yok; yalnızca görüntüleyebilirsiniz.</Alert>}
          {form.formError && <Alert>{form.formError}</Alert>}
          <CompanyFields bind={form.bind as never} errors={form.errors} disabled={!canEdit} />
          {canEdit && (
            <div className="flex justify-end border-t border-slate-100 pt-4">
              <Button type="submit" loading={saving}>Kaydet</Button>
            </div>
          )}
        </form>
      </Card>
    </div>
  );
}

function pick(c: Company): Company {
  const out = { ...emptyCompany };
  for (const k of Object.keys(emptyCompany) as (keyof Company)[]) out[k] = c[k] ?? "";
  return out;
}
