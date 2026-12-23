import { useQueryClient } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { useState } from "react";
import { api } from "../api.ts";
import { Alert, Button, Field, Input } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

export function LoginPage() {
  const qc = useQueryClient();
  const form = useForm({ username: "", password: "" });
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post("/api/auth/login", form.values);
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      form.handleError(err);
      form.set("password", "");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-b from-navy-950 to-navy-800 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-white">
          <ScrollText className="mb-2 size-10 text-brand-200" />
          <h1 className="text-lg font-semibold">Muhasebe</h1>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-lg bg-white p-6 shadow-xl">
          {form.formError && <Alert>{form.formError}</Alert>}
          <Field label="Kullanıcı adı" error={form.errors.username}>
            <Input autoFocus autoComplete="username" {...form.bind("username")} />
          </Field>
          <Field label="Şifre" error={form.errors.password}>
            <Input type="password" autoComplete="current-password" {...form.bind("password")} />
          </Field>
          <Button type="submit" className="w-full" loading={loading}>Giriş Yap</Button>
        </form>
        <p className="mt-4 text-center text-xs text-slate-400">Şifrenizi unuttuysanız yöneticinize başvurun.</p>
      </div>
    </div>
  );
}
