import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { formatDateTime } from "../../../shared/format.ts";
import { api, type RoleRow, type UserRow } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Alert, Badge, Button, Card, Checkbox, Dialog, Field, Input, PageHeader, Select, Spinner, table, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

type Editing = { mode: "new" } | { mode: "edit"; user: UserRow } | null;

export function UsersPage() {
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<UserRow[]>("/api/users") });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api.get<RoleRow[]>("/api/roles") });
  const [editing, setEditing] = useState<Editing>(null);

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Kullanıcılar"
        subtitle="Programı kullanacak kişiler ve rolleri"
        actions={
          <Button onClick={() => setEditing({ mode: "new" })}>
            <Plus className="size-4" /> Yeni Kullanıcı
          </Button>
        }
      />
      <Card>
        {users.isPending ? (
          <Spinner />
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Ad soyad</th>
                  <th className={table.th}>Kullanıcı adı</th>
                  <th className={table.th}>Rol</th>
                  <th className={table.th}>Durum</th>
                  <th className={table.th}>Son giriş</th>
                  <th className={table.th} />
                </tr>
              </thead>
              <tbody>
                {users.data?.map((u) => (
                  <tr key={u.id} className={table.row} onDoubleClick={() => setEditing({ mode: "edit", user: u })}>
                    <td className={`${table.td} font-medium text-slate-900`}>{u.fullName}</td>
                    <td className={table.td}>{u.username}</td>
                    <td className={table.td}>{u.roleName}</td>
                    <td className={table.td}>{u.active ? <Badge tone="green">Aktif</Badge> : <Badge>Pasif</Badge>}</td>
                    <td className={`${table.td} num text-slate-500`}>{formatDateTime(u.lastLoginAt)}</td>
                    <td className={`${table.td} text-right`}>
                      <Button variant="ghost" className="h-8 px-2" onClick={() => setEditing({ mode: "edit", user: u })} aria-label="Düzenle">
                        <Pencil className="size-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && roles.data && (
        <UserDialog key={editing.mode === "edit" ? editing.user.id : "new"} editing={editing} roles={roles.data} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function UserDialog({ editing, roles, onClose }: { editing: NonNullable<Editing>; roles: RoleRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const isNew = editing.mode === "new";
  const u = editing.mode === "edit" ? editing.user : null;
  const defaultRole = roles.find((r) => !r.isSystem) ?? roles[0];
  const form = useForm({
    fullName: u?.fullName ?? "",
    username: u?.username ?? "",
    password: "",
    roleId: String(u?.roleId ?? defaultRole?.id ?? ""),
    active: u?.active ?? true,
  });
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form.values, roleId: Number(form.values.roleId) };
      if (isNew) await api.post("/api/users", body);
      else await api.put(`/api/users/${u!.id}`, body);
      await qc.invalidateQueries({ queryKey: ["users"] });
      await qc.invalidateQueries({ queryKey: ["roles"] });
      toast(isNew ? "Kullanıcı eklendi" : "Kullanıcı güncellendi");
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
      title={isNew ? "Yeni Kullanıcı" : "Kullanıcıyı Düzenle"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="user-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} className="space-y-3">
        {form.formError && <Alert>{form.formError}</Alert>}
        <Field label="Ad soyad *" error={form.errors.fullName}>
          <Input autoFocus maxLength={100} {...form.bind("fullName")} />
        </Field>
        <Field label="Kullanıcı adı *" error={form.errors.username} hint="Türkçe karakter olmadan, örn: ayse.k">
          <Input autoComplete="off" maxLength={50} {...form.bind("username")} />
        </Field>
        <Field
          label={isNew ? "Şifre *" : "Yeni şifre"}
          error={form.errors.password}
          hint={isNew ? "En az 6 karakter" : "Değiştirmek istemiyorsanız boş bırakın"}
        >
          <Input type="password" autoComplete="new-password" {...form.bind("password")} />
        </Field>
        <Field label="Rol *" error={form.errors.roleId}>
          <Select {...form.bind("roleId")}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </Select>
        </Field>
        <Checkbox
          label="Aktif (programa giriş yapabilir)"
          checked={form.values.active}
          disabled={u?.id === me.user.id}
          onChange={(e) => form.set("active", e.target.checked)}
        />
      </form>
    </Dialog>
  );
}
