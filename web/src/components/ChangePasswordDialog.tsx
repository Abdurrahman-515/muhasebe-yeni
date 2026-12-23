import { useState } from "react";
import { api } from "../api.ts";
import { useForm } from "../useForm.ts";
import { Alert, Button, Dialog, Field, Input, useToast } from "./ui.tsx";

export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const form = useForm({ currentPassword: "", newPassword: "", repeat: "" });
  const [saving, setSaving] = useState(false);

  const close = () => {
    form.reset({ currentPassword: "", newPassword: "", repeat: "" });
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.values.newPassword !== form.values.repeat) {
      form.handleError(null);
      form.setFormError("Yeni şifreler birbirini tutmuyor");
      return;
    }
    setSaving(true);
    try {
      await api.post("/api/auth/change-password", {
        currentPassword: form.values.currentPassword,
        newPassword: form.values.newPassword,
      });
      toast("Şifreniz değiştirildi");
      close();
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      title="Şifre Değiştir"
      onClose={close}
      width="max-w-sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={close}>Vazgeç</Button>
          <Button type="submit" form="pw-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="pw-form" onSubmit={submit} className="space-y-3">
        {form.formError && <Alert>{form.formError}</Alert>}
        <Field label="Mevcut şifre" error={form.errors.currentPassword}>
          <Input type="password" autoComplete="current-password" autoFocus {...form.bind("currentPassword")} />
        </Field>
        <Field label="Yeni şifre" error={form.errors.newPassword} hint="En az 6 karakter">
          <Input type="password" autoComplete="new-password" {...form.bind("newPassword")} />
        </Field>
        <Field label="Yeni şifre (tekrar)">
          <Input type="password" autoComplete="new-password" {...form.bind("repeat")} />
        </Field>
      </form>
    </Dialog>
  );
}
