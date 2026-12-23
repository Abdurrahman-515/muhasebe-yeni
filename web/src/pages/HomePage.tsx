import { useQuery } from "@tanstack/react-query";
import { Monitor, TrendingUp } from "lucide-react";
import { Link } from "react-router";
import { formatDate, formatRate, todayIso } from "../../../shared/format.ts";
import { api, type RatesResponse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { Card } from "../components/ui.tsx";

export function HomePage() {
  const { me, can } = useAuth();
  const rates = useQuery({
    queryKey: ["rates", todayIso()],
    queryFn: () => api.get<RatesResponse>(`/api/rates?date=${todayIso()}`),
    enabled: can("kur.gor"),
  });
  const addresses = useQuery({
    queryKey: ["addresses"],
    queryFn: () => api.get<{ addresses: string[] }>("/api/system/addresses"),
    enabled: me.user.isAdmin,
  });

  const firstName = me.user.fullName.split(" ")[0];

  return (
    <div className="max-w-5xl">
      <h1 className="text-xl font-semibold text-slate-900">Hoş geldiniz, {firstName}</h1>
      <p className="mt-0.5 mb-6 text-sm text-slate-500">{formatDate(todayIso())}</p>

      {can("kur.gor") && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <TrendingUp className="size-4 text-brand-600" /> Bugünün kurları
            </h2>
            <Link to="/kurlar" className="text-sm text-brand-700 hover:underline">Tüm kurlar</Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {rates.data?.rates.map((r) => (
              <Card key={r.currencyCode} className="p-4">
                <div className="flex items-baseline justify-between">
                  <span className="font-semibold text-slate-900">{r.currencyCode}</span>
                  <span className="text-xs text-slate-400">{formatDate(r.rateDate)}</span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">Alış</div>
                    <div className="num font-medium">{formatRate(r.forexBuying)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Satış</div>
                    <div className="num font-medium">{formatRate(r.forexSelling)}</div>
                  </div>
                </div>
              </Card>
            ))}
            {rates.data && rates.data.rates.every((r) => !r.forexSelling) && (
              <Card className="p-4 text-sm text-slate-500 sm:col-span-3">
                Henüz kur alınmadı. İnternet bağlantısı varsa kurlar birkaç dakika içinde otomatik gelir; Döviz Kurları sayfasından elle de alabilirsiniz.
              </Card>
            )}
          </div>
        </section>
      )}

      {me.user.isAdmin && addresses.data && addresses.data.addresses.length > 0 && (
        <Card className="p-4">
          <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-700">
            <Monitor className="size-4 text-brand-600" /> Diğer bilgisayarlardan bağlanma
          </h2>
          <p className="mb-2 text-sm text-slate-600">
            İşyerindeki diğer bilgisayarlarda tarayıcıya aşağıdaki adreslerden birini yazarak programa girebilirsiniz:
          </p>
          <ul className="space-y-1">
            {addresses.data.addresses.map((a) => (
              <li key={a} className="num font-mono text-sm text-brand-700 select-all">{a}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
