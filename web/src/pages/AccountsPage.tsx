import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate } from "react-router";
import { currencyLabel, formatAmount } from "../../../shared/format.ts";
import { ACCOUNT_TYPES } from "../../../shared/validation.ts";
import { api, type AccountsResponse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { AccountDialog } from "../components/AccountDialog.tsx";
import { BalanceText } from "../components/BalanceText.tsx";
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Spinner, table } from "../components/ui.tsx";

export function AccountsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState({ search: "", type: "", status: "aktif", balance: "" });
  const [creating, setCreating] = useState(false);
  const query = useDeferredValue(new URLSearchParams(filter).toString());
  const q = useQuery({
    queryKey: ["accounts", "list", query],
    queryFn: () => api.get<AccountsResponse>(`/api/accounts?${query}`),
    placeholderData: keepPreviousData,
  });
  const set = (key: keyof typeof filter) => (e: { target: { value: string } }) =>
    setFilter((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Cari Hesaplar"
        subtitle="Müşteriler, tedarikçiler ve bakiyeleri"
        actions={
          can("cari.duzenle") && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Yeni Cari
            </Button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-slate-400" />
          <Input
            autoFocus
            type="search"
            aria-label="Cari ara"
            placeholder="Ad, kod, telefon, vergi no veya il ile ara"
            className="pl-8"
            value={filter.search}
            onChange={set("search")}
          />
        </div>
        <div className="w-40">
          <Select aria-label="Tür" value={filter.type} onChange={set("type")}>
            <option value="">Tüm türler</option>
            <option value="MUSTERI">Müşteriler</option>
            <option value="TEDARIKCI">Tedarikçiler</option>
          </Select>
        </div>
        <div className="w-44">
          <Select aria-label="Bakiye" value={filter.balance} onChange={set("balance")}>
            <option value="">Tüm bakiyeler</option>
            <option value="borclu">Bize borçlu olanlar</option>
            <option value="alacakli">Borçlu olduklarımız</option>
          </Select>
        </div>
        <div className="w-36">
          <Select aria-label="Durum" value={filter.status} onChange={set("status")}>
            <option value="aktif">Aktif</option>
            <option value="pasif">Pasif</option>
            <option value="hepsi">Hepsi</option>
          </Select>
        </div>
      </div>

      {q.isError && <Alert>{q.error.message}</Alert>}
      {q.isPending && <Spinner />}
      {q.data && (
        <>
          {q.data.totals.length > 0 && (
            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {q.data.totals.map((t) => (
                <Card key={t.currencyCode} className="grid grid-cols-2 gap-2 p-4">
                  <div>
                    <div className="text-xs text-slate-500">Alacağımız ({currencyLabel(t.currencyCode)})</div>
                    <div className="num font-semibold text-emerald-700">{formatAmount(t.receivable)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Borcumuz ({currencyLabel(t.currencyCode)})</div>
                    <div className="num font-semibold text-red-700">{formatAmount(t.payable)}</div>
                  </div>
                </Card>
              ))}
            </div>
          )}
          <Card>
            <div className={table.wrap}>
              <table className={table.table}>
                <thead>
                  <tr>
                    <th className={table.th}>Kod</th>
                    <th className={table.th}>Cari adı</th>
                    <th className={table.th}>Tür</th>
                    <th className={table.th}>Telefon</th>
                    <th className={table.th}>İl</th>
                    <th className={`${table.th} text-right`}>Bakiye</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.accounts.map((a) => (
                    <tr key={a.id} className={`${table.row} cursor-pointer`} onClick={() => navigate(`/cariler/${a.id}`)}>
                      <td className={`${table.td} num text-slate-500`}>{a.code}</td>
                      <td className={`${table.td} font-medium`}>
                        <Link to={`/cariler/${a.id}`} onClick={(e) => e.stopPropagation()} className="text-slate-900 hover:text-brand-700 hover:underline">
                          {a.name}
                        </Link>{" "}
                        {!a.active && <Badge>Pasif</Badge>}
                      </td>
                      <td className={table.td}>{ACCOUNT_TYPES[a.type]}</td>
                      <td className={`${table.td} num`}>{a.phone || "—"}</td>
                      <td className={table.td}>{a.city || "—"}</td>
                      <td className={`${table.td} text-right font-medium`}>
                        {a.balances.length === 0 && <BalanceText value="0" />}
                        {a.balances.map((b) => (
                          <div key={b.currencyCode}><BalanceText value={b.balance} currency={b.currencyCode} /></div>
                        ))}
                      </td>
                    </tr>
                  ))}
                  {q.data.accounts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        {filter.search || filter.type || filter.balance || filter.status !== "aktif"
                          ? "Aramanıza uyan cari bulunamadı."
                          : "Henüz cari kart yok. İlk müşterinizi ya da tedarikçinizi ekleyerek başlayın."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="mt-2 text-xs text-slate-500">
            {q.data.total} cari
            {q.data.total > q.data.accounts.length && `; ilk ${q.data.accounts.length} tanesi gösteriliyor, diğerleri için arama yapın`}
            {" · "}(B) cari bize borçlu, (A) biz cariye borçluyuz
          </p>
        </>
      )}

      {creating && <AccountDialog onClose={() => setCreating(false)} onCreated={(id) => navigate(`/cariler/${id}`)} />}
    </div>
  );
}
