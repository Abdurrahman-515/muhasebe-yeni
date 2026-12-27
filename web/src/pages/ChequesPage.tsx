import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { CHEQUE_DIRECTIONS, CHEQUE_STATUSES, CHEQUE_TYPES, OPEN_STATUSES, type ChequeDirection, type ChequeStatus } from "../../../shared/cheque.ts";
import { currencyLabel, formatAmount, formatDate, todayIso } from "../../../shared/format.ts";
import { api, type ChequesResponse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ChequeDialog } from "../components/ChequeDialog.tsx";
import { ChequeStatusBadge } from "../components/ChequeStatusBadge.tsx";
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Spinner, table } from "../components/ui.tsx";

const STATUSES: Record<ChequeDirection, ChequeStatus[]> = {
  A: ["PORTFOY", "BANKADA", "TAHSIL", "CIRO", "KARSILIKSIZ", "IADE"],
  V: ["ODENECEK", "ODENDI", "IADE"],
};

export function ChequesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  // Yön adreste durur; evraktan geri dönünce aynı sekme açılır.
  const [params, setParams] = useSearchParams();
  const direction: ChequeDirection = params.get("yon") === "V" ? "V" : "A";
  const [filter, setFilter] = useState({ search: "", status: "", sort: "yeni" });
  const [adding, setAdding] = useState<ChequeDirection | null>(null);
  const query = useDeferredValue(new URLSearchParams({ ...filter, direction }).toString());
  const q = useQuery({
    queryKey: ["cheques", "list", query],
    queryFn: () => api.get<ChequesResponse>(`/api/cheques?${query}`),
    placeholderData: keepPreviousData,
  });
  const set = (key: keyof typeof filter) => (e: { target: { value: string } }) => setFilter((f) => ({ ...f, [key]: e.target.value }));
  const show = (d: ChequeDirection) => {
    setParams(d === "V" ? { yon: "V" } : {}, { replace: true });
    setFilter((f) => ({ ...f, status: "" }));
  };
  const today = todayIso();

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Çek ve Senet"
        subtitle="Kayıtlar cari hesaba, kasaya ve bankaya kendiliğinden işlenir."
        actions={
          can("cek.duzenle") && (
            <>
              <Button variant="secondary" onClick={() => setAdding("V")}>
                <Plus className="size-4" /> Çek / Senet Ver
              </Button>
              <Button onClick={() => setAdding("A")}>
                <Plus className="size-4" /> Çek / Senet Al
              </Button>
            </>
          )
        }
      />

      <div className="mb-3 flex gap-2">
        {(["A", "V"] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={d === direction}
            onClick={() => show(d)}
            className={`rounded-md border px-4 py-2 text-sm font-semibold ${
              d === direction ? "border-brand-500 bg-brand-50 text-slate-900" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {CHEQUE_DIRECTIONS[d]}
          </button>
        ))}
      </div>

      {q.data && q.data.totals.length > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          {([
            [direction === "A" ? "Tahsil edilecek" : "Ödenecek", "open", "text-slate-900"],
            ["Vadesi 7 gün içinde", "week", "text-slate-900"],
            ["Vadesi geçmiş", "overdue", "text-red-700"],
          ] as const).map(([label, key, tone]) => {
            const sums = q.data.totals.filter((t) => Number(t[key]) > 0);
            return (
              <Card key={key} className="p-4">
                <div className="text-xs text-slate-500">{label}</div>
                {sums.map((t) => (
                  <div key={t.currencyCode} className={`num text-base font-semibold ${tone}`}>
                    {formatAmount(t[key])} {currencyLabel(t.currencyCode)}
                  </div>
                ))}
                {sums.length === 0 && <div className="text-base text-slate-400">Yok</div>}
              </Card>
            );
          })}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-slate-400" />
          <Input
            type="search"
            aria-label="Çek ya da senet ara"
            placeholder="Evrak no, cari, banka veya borçlu ile ara"
            className="pl-8"
            value={filter.search}
            onChange={set("search")}
          />
        </div>
        <div className="w-44">
          <Select aria-label="Durum" value={filter.status} onChange={set("status")}>
            <option value="">Tüm durumlar</option>
            <option value="acik">{direction === "A" ? "Tahsil edilmemiş" : "Ödenmemiş"}</option>
            {STATUSES[direction].map((s) => <option key={s} value={s}>{CHEQUE_STATUSES[s]}</option>)}
          </Select>
        </div>
        <div className="w-44">
          <Select aria-label="Sıralama" value={filter.sort} onChange={set("sort")}>
            <option value="yeni">Son işlem üstte</option>
            <option value="vade">Yakın vade üstte</option>
          </Select>
        </div>
      </div>

      {q.isError && <Alert>{q.error.message}</Alert>}
      {q.isPending && <Spinner />}
      {q.data && (
        <Card>
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Vade</th>
                  <th className={table.th}>Evrak</th>
                  <th className={table.th}>Cari</th>
                  <th className={table.th}>Banka / borçlu</th>
                  <th className={table.th}>Durum</th>
                  <th className={`${table.th} text-right`}>Tutar</th>
                </tr>
              </thead>
              <tbody>
                {q.data.cheques.map((c) => (
                  <tr key={c.id} className={`${table.row} cursor-pointer`} onClick={() => navigate(`/cekler/${c.id}`)}>
                    <td className={`${table.td} num whitespace-nowrap`}>
                      {formatDate(c.dueDate)}{" "}
                      {OPEN_STATUSES.includes(c.status) && c.dueDate < today && <Badge tone="red">Geçti</Badge>}
                      {OPEN_STATUSES.includes(c.status) && c.dueDate === today && <Badge tone="amber">Bugün</Badge>}
                    </td>
                    <td className={`${table.td} font-medium`}>
                      <Link to={`/cekler/${c.id}`} onClick={(e) => e.stopPropagation()} className="text-slate-900 hover:text-brand-700 hover:underline">
                        {CHEQUE_TYPES[c.type]} <span className="num">{c.number}</span>
                      </Link>
                    </td>
                    <td className={table.td}>{c.accountName}</td>
                    <td className={table.td}>{[c.bankName, c.drawer].filter(Boolean).join(" · ") || "—"}</td>
                    <td className={table.td}><ChequeStatusBadge status={c.status} /></td>
                    <td className={`${table.td} num text-right font-medium whitespace-nowrap`}>{formatAmount(c.amount)} {currencyLabel(c.currencyCode)}</td>
                  </tr>
                ))}
                {q.data.cheques.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">
                      {filter.search || filter.status ? "Bu ölçülere uyan evrak yok." : `${CHEQUE_DIRECTIONS[direction]} çek ya da senet yok.`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {q.data && q.data.total > q.data.cheques.length && (
        <p className="mt-2 text-xs text-slate-500">{q.data.total} evraktan {q.data.cheques.length} tanesi gösteriliyor; diğerleri için arama yapın.</p>
      )}

      {adding && (
        <ChequeDialog
          direction={adding}
          onClose={() => {
            if (adding !== direction) show(adding);
            setAdding(null);
          }}
        />
      )}
    </div>
  );
}
