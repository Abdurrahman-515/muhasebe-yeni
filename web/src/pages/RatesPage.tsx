import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pencil, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { formatDate, formatDateTime, formatRate, todayIso } from "../../../shared/format.ts";
import { api, ApiError, type Currency, type CurrentRate, type RateHistoryRow, type RatesResponse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Alert, Badge, Button, Card, Checkbox, Dialog, Field, Input, PageHeader, Spinner, table, useToast } from "../components/ui.tsx";
import { useForm } from "../useForm.ts";

function daysBefore(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function RatesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = can("kur.duzenle");
  const [date, setDate] = useState(todayIso());
  const [selected, setSelected] = useState("USD");
  const [manual, setManual] = useState<CurrentRate | null>(null);
  const [currencyDialog, setCurrencyDialog] = useState(false);
  const [fetching, setFetching] = useState(false);

  const rates = useQuery({
    queryKey: ["rates", date],
    queryFn: () => api.get<RatesResponse>(`/api/rates?date=${date}`),
  });
  const history = useQuery({
    queryKey: ["rate-history", selected, date],
    queryFn: () =>
      api.get<RateHistoryRow[]>(`/api/rates/history?currency=${selected}&from=${daysBefore(date, 30)}&to=${date}`),
  });

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["rates"] });
    await qc.invalidateQueries({ queryKey: ["rate-history"] });
  };

  const fetchTcmb = async () => {
    setFetching(true);
    try {
      const r = await api.post<{ bulletinDate: string; count: number }>("/api/rates/fetch", { date });
      await refresh();
      toast(`${formatDate(r.bulletinDate)} tarihli TCMB kurları alındı`);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Kurlar alınamadı", "error");
    } finally {
      setFetching(false);
    }
  };

  const removeRate = async (row: RateHistoryRow) => {
    try {
      await api.del(`/api/rates/${row.id}`);
      await refresh();
      toast("Kur silindi");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Silinemedi", "error");
    }
  };

  const last = rates.data?.lastFetch;

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Döviz Kurları"
        subtitle="Dövizli işlemlerde kullanılacak kurlar. TCMB kurları program açıkken her gün otomatik alınır."
        actions={
          <>
            <Input type="date" value={date} max={todayIso()} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
            {canEdit && (
              <>
                <Button variant="secondary" onClick={() => setCurrencyDialog(true)}>
                  <Settings2 className="size-4" /> Dövizler
                </Button>
                <Button onClick={fetchTcmb} loading={fetching}>
                  <Download className="size-4" /> TCMB'den Al
                </Button>
              </>
            )}
          </>
        }
      />

      {last && !last.ok && (
        <div className="mb-4">
          <Alert tone="amber">
            Son otomatik kur alma denemesi başarısız oldu ({formatDateTime(last.at)}): {last.error} Kurları elle de girebilirsiniz.
          </Alert>
        </div>
      )}

      <Card>
        {rates.isPending ? (
          <Spinner />
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Döviz</th>
                  <th className={table.th}>Kur tarihi</th>
                  <th className={`${table.th} text-right`}>Döviz alış</th>
                  <th className={`${table.th} text-right`}>Döviz satış</th>
                  <th className={`${table.th} text-right`}>Efektif alış</th>
                  <th className={`${table.th} text-right`}>Efektif satış</th>
                  <th className={table.th}>Kaynak</th>
                  {canEdit && <th className={table.th} />}
                </tr>
              </thead>
              <tbody>
                {rates.data?.rates.map((r) => (
                  <tr
                    key={r.currencyCode}
                    onClick={() => setSelected(r.currencyCode)}
                    className={`${table.row} cursor-pointer ${selected === r.currencyCode ? "bg-brand-50" : ""}`}
                  >
                    <td className={table.td}>
                      <span className="font-semibold text-slate-900">{r.currencyCode}</span>{" "}
                      <span className="text-slate-500">{r.name}</span>
                    </td>
                    <td className={`${table.td} num`}>
                      {formatDate(r.rateDate)}
                      {r.rateDate && r.rateDate < date && (
                        <span className="ml-1 text-xs text-slate-400" title="Seçilen gün için kur yok; en son kur gösteriliyor">(önceki)</span>
                      )}
                    </td>
                    <td className={`${table.td} num text-right`}>{formatRate(r.forexBuying)}</td>
                    <td className={`${table.td} num text-right font-medium`}>{formatRate(r.forexSelling)}</td>
                    <td className={`${table.td} num text-right text-slate-500`}>{formatRate(r.banknoteBuying)}</td>
                    <td className={`${table.td} num text-right text-slate-500`}>{formatRate(r.banknoteSelling)}</td>
                    <td className={table.td}>
                      {r.source === "TCMB" ? <Badge tone="blue">TCMB</Badge> : r.source ? <Badge tone="amber">Elle</Badge> : "—"}
                    </td>
                    {canEdit && (
                      <td className={`${table.td} text-right`}>
                        <Button
                          variant="ghost"
                          className="h-8 px-2"
                          onClick={(e) => {
                            e.stopPropagation();
                            setManual(r);
                          }}
                          title="Bu tarih için kuru elle gir"
                        >
                          <Pencil className="size-4" />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
                {rates.data?.rates.length === 0 && (
                  <tr>
                    <td colSpan={8} className={`${table.td} py-8 text-center text-slate-500`}>Aktif döviz yok.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {last?.ok && last.bulletinDate && (
        <p className="mt-2 text-xs text-slate-500">
          Son TCMB bülteni: {formatDate(last.bulletinDate)} · alındığı zaman {formatDateTime(last.at)}
        </p>
      )}

      <h2 className="mt-8 mb-3 text-base font-semibold text-slate-900">{selected} — son 30 gün</h2>
      <Card>
        {history.isPending ? (
          <Spinner />
        ) : history.data && history.data.length > 0 ? (
          <div className={`${table.wrap} max-h-80`}>
            <table className={table.table}>
              <thead className="sticky top-0">
                <tr>
                  <th className={table.th}>Tarih</th>
                  <th className={`${table.th} text-right`}>Döviz alış</th>
                  <th className={`${table.th} text-right`}>Döviz satış</th>
                  <th className={table.th}>Kaynak</th>
                  {canEdit && <th className={table.th} />}
                </tr>
              </thead>
              <tbody>
                {history.data.map((h) => (
                  <tr key={h.id} className={table.row}>
                    <td className={`${table.td} num`}>{formatDate(h.date)}</td>
                    <td className={`${table.td} num text-right`}>{formatRate(h.forexBuying)}</td>
                    <td className={`${table.td} num text-right`}>{formatRate(h.forexSelling)}</td>
                    <td className={table.td}>{h.source === "TCMB" ? <Badge tone="blue">TCMB</Badge> : <Badge tone="amber">Elle</Badge>}</td>
                    {canEdit && (
                      <td className={`${table.td} text-right`}>
                        {h.source !== "TCMB" && (
                          <Button variant="ghost" className="h-8 px-2 text-red-600" onClick={() => removeRate(h)} title="Elle girilen kuru sil">
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-6 text-center text-sm text-slate-500">Bu dönemde kayıtlı kur yok.</p>
        )}
      </Card>

      {manual && (
        <ManualRateDialog rate={manual} date={date} onClose={() => setManual(null)} onSaved={refresh} />
      )}
      {currencyDialog && <CurrencyDialog onClose={() => setCurrencyDialog(false)} onSaved={refresh} />}
    </div>
  );
}

function ManualRateDialog({
  rate,
  date,
  onClose,
  onSaved,
}: {
  rate: CurrentRate;
  date: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const toInput = (v: string | null) => (v ? String(Number(v)).replace(".", ",") : "");
  const form = useForm({
    date,
    forexBuying: toInput(rate.forexBuying),
    forexSelling: toInput(rate.forexSelling),
  });
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put("/api/rates", { currencyCode: rate.currencyCode, ...form.values });
      await onSaved();
      toast(`${rate.currencyCode} kuru kaydedildi`);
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
      title={`${rate.currencyCode} kurunu elle gir`}
      onClose={onClose}
      width="max-w-sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" form="rate-form" loading={saving}>Kaydet</Button>
        </>
      }
    >
      <form id="rate-form" onSubmit={submit} className="space-y-3">
        {form.formError && <Alert>{form.formError}</Alert>}
        <Field label="Tarih" error={form.errors.date}>
          <Input type="date" max={todayIso()} {...form.bind("date")} />
        </Field>
        <Field label="Döviz alış" error={form.errors.forexBuying}>
          <Input inputMode="decimal" autoFocus className="num text-right" {...form.bind("forexBuying")} />
        </Field>
        <Field label="Döviz satış" error={form.errors.forexSelling}>
          <Input inputMode="decimal" className="num text-right" {...form.bind("forexSelling")} />
        </Field>
        <p className="text-xs text-slate-500">Elle girilen kur, aynı gün için TCMB'den gelen kurun yerine geçer ve üzerine yazılmaz.</p>
      </form>
    </Dialog>
  );
}

function CurrencyDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currency[]>("/api/currencies") });

  const toggle = async (c: Currency, active: boolean) => {
    try {
      await api.put(`/api/currencies/${c.code}`, { active });
      await qc.invalidateQueries({ queryKey: ["currencies"] });
      await onSaved();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Kaydedilemedi", "error");
    }
  };

  return (
    <Dialog open title="Kullanılan dövizler" onClose={onClose} width="max-w-sm" footer={<Button onClick={onClose}>Tamam</Button>}>
      {!data ? (
        <Spinner />
      ) : (
        <div className="space-y-2.5">
          {data
            .filter((c) => c.code !== "TRY")
            .map((c) => (
              <Checkbox
                key={c.code}
                checked={c.active}
                onChange={(e) => toggle(c, e.target.checked)}
                label={
                  <>
                    <span className="w-9 font-semibold">{c.code}</span> {c.name}
                  </>
                }
              />
            ))}
          <p className="pt-2 text-xs text-slate-500">İşaretli dövizler kur listesinde ve dövizli işlemlerde görünür.</p>
        </div>
      )}
    </Dialog>
  );
}
