import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus } from "lucide-react";
import { useState } from "react";
import { PERMISSION_GROUPS } from "../../../shared/permissions.ts";
import { api, ApiError, type RoleRow } from "../api.ts";
import { Alert, Button, Card, Checkbox, Dialog, Field, Input, PageHeader, Spinner, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

type Editing = { mode: "new" } | { mode: "edit"; role: RoleRow } | null;

export function RolesPage() {
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api.get<RoleRow[]>("/api/roles") });
  const [editing, setEditing] = useState<Editing>(null);

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Roller ve Yetkiler"
        subtitle="Her rol, kullanıcıların programda neleri görüp yapabileceğini belirler."
        actions={
          <Button onClick={() => setEditing({ mode: "new" })}>
            <Plus className="size-4" /> Yeni Rol
          </Button>
        }
      />
      {roles.isPending ? (
        <Spinner />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {roles.data?.map((r) => (
            <Card key={r.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                    {r.isSystem && <Lock className="size-3.5 text-slate-400" />}
                    {r.name}
                  </div>
                  <div className="text-sm text-slate-500">{r.description || "—"}</div>
                </div>
                <Button variant="secondary" className="h-8" onClick={() => setEditing({ mode: "edit", role: r })}>
                  {r.isSystem ? "Görüntüle" : "Düzenle"}
                </Button>
              </div>
              <div className="mt-3 text-xs text-slate-500">
                {r.userCount} kullanıcı · {r.isSystem ? "Tüm yetkiler" : `${r.permissions.length} yetki`}
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <RoleDialog key={editing.mode === "edit" ? editing.role.id : "new"} editing={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RoleDialog({ editing, onClose }: { editing: NonNullable<Editing>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const role = editing.mode === "edit" ? editing.role : null;
  const readOnly = role?.isSystem ?? false;
  const form = useForm({ name: role?.name ?? "", description: role?.description ?? "" });
  const [perms, setPerms] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const toggle = (key: string, on: boolean) =>
    setPerms((p) => {
      const next = new Set(p);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const refresh = () => qc.invalidateQueries({ queryKey: ["roles"] });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form.values, permissions: [...perms] };
      if (role) await api.put(`/api/roles/${role.id}`, body);
      else await api.post("/api/roles", body);
      await refresh();
      toast(role ? "Rol güncellendi" : "Rol eklendi");
      onClose();
    } catch (err) {
      form.handleError(err);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      await api.del(`/api/roles/${role!.id}`);
      await refresh();
      toast("Rol silindi");
      onClose();
    } catch (err) {
      setConfirmDelete(false);
      form.setFormError(err instanceof ApiError ? err.message : "Silinemedi");
    }
  };

  return (
    <Dialog
      open
      title={role ? (readOnly ? role.name : "Rolü Düzenle") : "Yeni Rol"}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        readOnly ? (
          <Button variant="secondary" onClick={onClose}>Kapat</Button>
        ) : (
          <>
            {role && (
              <div className="mr-auto">
                {confirmDelete ? (
                  <span className="flex items-center gap-2 text-sm">
                    Emin misiniz?
                    <Button variant="danger" type="button" onClick={remove}>Evet, sil</Button>
                    <Button variant="ghost" type="button" onClick={() => setConfirmDelete(false)}>Hayır</Button>
                  </span>
                ) : (
                  <Button variant="danger" type="button" onClick={() => setConfirmDelete(true)}>Sil</Button>
                )}
              </div>
            )}
            <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
            <Button type="submit" form="role-form" loading={saving}>Kaydet</Button>
          </>
        )
      }
    >
      <form id="role-form" onSubmit={submit} className="space-y-4">
        {readOnly && <Alert tone="blue">Yönetici rolü her zaman tüm yetkilere sahiptir ve değiştirilemez.</Alert>}
        {form.formError && <Alert>{form.formError}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Rol adı *" error={form.errors.name}>
            <Input autoFocus maxLength={50} disabled={readOnly} {...form.bind("name")} />
          </Field>
          <Field label="Açıklama" error={form.errors.description}>
            <Input maxLength={200} disabled={readOnly} {...form.bind("description")} />
          </Field>
        </div>
        <div className="space-y-3">
          {PERMISSION_GROUPS.map((g) => {
            const keys = g.permissions.map((p) => p.key);
            const all = readOnly || keys.every((k) => perms.has(k));
            return (
              <div key={g.label} className="rounded-md border border-slate-200">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-2">
                  <span className="text-sm font-semibold text-slate-700">{g.label}</span>
                  {!readOnly && (
                    <button
                      type="button"
                      className="text-xs text-brand-700 hover:underline"
                      onClick={() => keys.forEach((k) => toggle(k, !all))}
                    >
                      {all ? "Hiçbirini seçme" : "Tümünü seç"}
                    </button>
                  )}
                </div>
                <div className="grid gap-2 p-3 sm:grid-cols-2">
                  {g.permissions.map((p) => (
                    <Checkbox
                      key={p.key}
                      label={p.label}
                      checked={readOnly || perms.has(p.key)}
                      disabled={readOnly}
                      onChange={(e) => toggle(p.key, e.target.checked)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </form>
    </Dialog>
  );
}
