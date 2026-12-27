import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate } from "react-router";
import { currencyLabel, formatAmount, formatDate, todayIso } from "../../../shared/format.ts";
import { INVOICE_TYPES, type InvoiceType } from "../../../shared/invoice.ts";
import { api, type InvoicesResponse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Spinner, table } from "../components/ui.tsx";

const TYPES = Object.entries(INVOICE_TYPES) as [InvoiceType, (typeof INVOICE_TYPES)[InvoiceType]][];

export function InvoicesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState({
    search: "", type: "", status: "gecerli", from: `${todayIso().slice(0, 4)}-01-01`, to: "",
  });
  const query = useDeferredValue(new URLSearchParams(filter).toString());
  const q = useQuery({
    queryKey: ["invoices", "list", query],
    queryFn: () => api.get<InvoicesResponse>(`/api/invoices?${query}`),
    placeholderData: keepPreviousData,
  });
  const set = (key: keyof typeof filter) => (e: { target: { value: string } }) =>
    setFilter((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Faturalar"
        subtitle="Satış, alış ve iade faturaları. Kaydedilen fatura cari hesaba ve stoğa kendiliğinden işlenir."
        actions={
          can("fatura.duzenle") && (
            <>
              <div className="w-40">
                <Select aria-label="İade faturası" value="" onChange={(e) => e.target.value && navigate(`/faturalar/yeni/${e.target.value}`)}>
                  <option value="">İade faturası…</option>
                  <option value="SATIS_IADE">Satış iadesi</option>
                  <option value="ALIS_IADE">Alış iadesi</option>
                </Select>
              </div>
              <Button variant="secondary" onClick={() => navigate("/faturalar/yeni/ALIS")}>
                <Plus className="size-4" /> Alış Faturası
              </Button>
              <Button onClick={() => navigate("/faturalar/yeni/SATIS")}>
                <Plus className="size-4" /> Satış Faturası
              </Button>
            </>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-slate-400" />
          <Input
            autoFocus
            type="search"
            aria-label="Fatura ara"
            placeholder="Fatura no veya cari ile ara"
            className="pl-8"
            value={filter.search}
            onChange={set("search")}
          />
        </div>
        <div className="w-40">
          <Select aria-label="Tür" value={filter.type} onChange={set("type")}>
            <option value="">Tüm türler</option>
            {TYPES.map(([key, t]) => <option key={key} value={key}>{t.label}</option>)}
          </Select>
        </div>
        <div className="w-36">
          <Select aria-label="Durum" value={filter.status} onChange={set("status")}>
            <option value="gecerli">Geçerli</option>
            <option value="iptal">İptal edilen</option>
            <option value="hepsi">Hepsi</option>
          </Select>
        </div>
        <Input type="date" aria-label="Başlangıç tarihi" className="w-38!" value={filter.from} onChange={set("from")} />
        <Input type="date" aria-label="Bitiş tarihi" className="w-38!" value={filter.to} onChange={set("to")} />
      </div>

      {q.isError && <Alert>{q.error.message}</Alert>}
      {q.isPending && <Spinner />}
      {q.data && (
        <>
          {q.data.totals.length > 0 && (
            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {TYPES.map(([key, t]) => {
                const sum = q.data.totals.find((x) => x.type === key);
                return (
                  sum && (
                    <Card key={key} className="p-4">
                      <div className="text-xs text-slate-500">{t.label} ({sum.count} adet)</div>
                      <div className="num text-base font-semibold text-slate-900">{formatAmount(sum.baseTotal)} TL</div>
                    </Card>
                  )
                );
              })}
            </div>
          )}
          <Card>
            <div className={table.wrap}>
              <table className={table.table}>
                <thead>
                  <tr>
                    <th className={table.th}>Tarih</th>
                    <th className={table.th}>Fatura no</th>
                    <th className={table.th}>Tür</th>
                    <th className={table.th}>Cari</th>
                    <th className={table.th}>Vade</th>
                    <th className={`${table.th} text-right`}>Genel toplam</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.invoices.map((i) => (
                    <tr key={i.id} className={`${table.row} cursor-pointer`} onClick={() => navigate(`/faturalar/${i.id}`)}>
                      <td className={`${table.td} num whitespace-nowrap`}>{formatDate(i.date)}</td>
                      <td className={`${table.td} num font-medium`}>
                        <Link to={`/faturalar/${i.id}`} onClick={(e) => e.stopPropagation()} className="text-slate-900 hover:text-brand-700 hover:underline">
                          {i.number}
                        </Link>{" "}
                        {i.cancelled && <Badge tone="red">İptal</Badge>}
                      </td>
                      <td className={table.td}>{INVOICE_TYPES[i.type].label}</td>
                      <td className={table.td}>{i.accountName}</td>
                      <td className={`${table.td} num whitespace-nowrap`}>{formatDate(i.dueDate)}</td>
                      <td className={`${table.td} num text-right font-medium whitespace-nowrap ${i.cancelled ? "text-slate-400 line-through" : ""}`}>
                        {formatAmount(i.grandTotal)} {currencyLabel(i.currencyCode)}
                      </td>
                    </tr>
                  ))}
                  {q.data.invoices.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">Bu ölçülere uyan fatura yok.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="mt-2 text-xs text-slate-500">
            {q.data.total} fatura
            {q.data.total > q.data.invoices.length && `; en son ${q.data.invoices.length} tanesi gösteriliyor, diğerleri için tarih seçin`}
            {" · "}Dövizli faturalar toplamlara TL karşılığıyla girer.
          </p>
        </>
      )}
    </div>
  );
}
