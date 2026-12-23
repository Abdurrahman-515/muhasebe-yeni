import { useQueryClient } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { useState } from "react";
import { api } from "../api.ts";
import { CompanyFields, emptyCompany } from "../components/CompanyFields.tsx";
import { Alert, Button, Card, Field, Input } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

/** İlk açılışta firma bilgileri ve yönetici kullanıcısı oluşturulur. */
export function SetupPage() {
  const qc = useQueryClient();
  const [step, setStep] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);
  const company = useForm({ ...emptyCompany });
  const admin = useForm({ fullName: "", username: "", password: "", repeat: "" });

  const nextStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.values.name.trim()) {
      company.handleError(null);
      company.setFormError("Firma adı zorunlu");
      return;
    }
    company.setFormError("");
    setStep(2);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (admin.values.password !== admin.values.repeat) {
      admin.setFormError("Şifreler birbirini tutmuyor");
      return;
    }
    setSaving(true);
    try {
      const { repeat: _repeat, ...adminValues } = admin.values;
      await api.post("/api/setup", { company: company.values, admin: adminValues });
      await qc.invalidateQueries();
    } catch (err) {
      admin.handleError(err, "admin.");
      company.handleError(err, "company.");
      // Firma bilgilerinde hata varsa o adıma dön
      if (Object.keys((err as { fields?: object }).fields ?? {}).some((k) => k.startsWith("company."))) setStep(1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-full bg-gradient-to-b from-navy-950 to-navy-800 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center gap-3 text-white">
          <ScrollText className="size-8 text-brand-200" />
          <div>
            <h1 className="text-xl font-semibold">Programa hoş geldiniz</h1>
            <p className="text-sm text-slate-300">İlk kurulum, iki adımda tamamlanır.</p>
          </div>
        </div>

        <div className="mb-4 flex gap-2 text-sm">
          {["Firma bilgileri", "Yönetici kullanıcısı"].map((label, i) => (
            <div
              key={label}
              className={`flex-1 rounded-md px-3 py-2 ${step === i + 1 ? "bg-white font-medium text-navy-900" : "bg-white/10 text-slate-300"}`}
            >
              {i + 1}. {label}
            </div>
          ))}
        </div>

        <Card className="p-6">
          {step === 1 ? (
            <form onSubmit={nextStep} className="space-y-4">
              {company.formError && <Alert>{company.formError}</Alert>}
              <CompanyFields bind={company.bind as never} errors={company.errors} compact />
              <p className="text-xs text-slate-500">Diğer bilgileri daha sonra Ayarlar &gt; Firma Bilgileri'nden ekleyebilirsiniz.</p>
              <div className="flex justify-end">
                <Button type="submit">Devam</Button>
              </div>
            </form>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <p className="text-sm text-slate-600">
                Bu kullanıcı programdaki her şeye erişebilir. Diğer çalışanlar için kullanıcıları daha sonra siz eklersiniz.
              </p>
              {admin.formError && <Alert>{admin.formError}</Alert>}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Ad soyad *" error={admin.errors.fullName} className="sm:col-span-2">
                  <Input autoFocus maxLength={100} {...admin.bind("fullName")} />
                </Field>
                <Field label="Kullanıcı adı *" error={admin.errors.username} hint="Örn: ahmet (Türkçe karakter olmadan)">
                  <Input autoComplete="username" maxLength={50} {...admin.bind("username")} />
                </Field>
                <div className="hidden sm:block" />
                <Field label="Şifre *" error={admin.errors.password} hint="En az 6 karakter">
                  <Input type="password" autoComplete="new-password" {...admin.bind("password")} />
                </Field>
                <Field label="Şifre (tekrar) *">
                  <Input type="password" autoComplete="new-password" {...admin.bind("repeat")} />
                </Field>
              </div>
              <div className="flex justify-between">
                <Button type="button" variant="secondary" onClick={() => setStep(1)}>Geri</Button>
                <Button type="submit" loading={saving}>Kurulumu Tamamla</Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
