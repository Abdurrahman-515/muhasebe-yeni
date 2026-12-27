import { useInfiniteQuery } from "@tanstack/react-query";
import { formatDateTime } from "../../../shared/format.ts";
import { api, type AuditRow } from "../api.ts";
import { Button, Card, PageHeader, Spinner, table } from "../components/ui.tsx";

const ACTIONS: Record<string, string> = {
  kurulum: "Program kurulumu",
  giris: "Giriş yaptı",
  cikis: "Çıkış yaptı",
  ekle: "Ekledi",
  guncelle: "Güncelledi",
  sil: "Sildi",
  iptal: "İptal etti",
  sifre_degistir: "Şifresini değiştirdi",
  tcmb_cek: "TCMB kurlarını aldı",
  elle_kur: "Elle kur girdi",
};

const ENTITIES: Record<string, string> = {
  firma: "Firma bilgileri",
  oturum: "Oturum",
  kullanici: "Kullanıcı",
  rol: "Rol",
  doviz: "Döviz",
  kur: "Kur",
  cari: "Cari hesap",
  urun: "Ürün kartı",
  stok_hareket: "Stok hareketi",
  depo: "Depo",
  fatura: "Fatura",
  kasa: "Kasa / banka hesabı",
  kasa_hareket: "Kasa / banka hareketi",
  cek: "Çek / senet",
  cari_hareket: "Cari hareket",
};

export function AuditPage() {
  const q = useInfiniteQuery({
    queryKey: ["audit"],
    queryFn: ({ pageParam }) => api.get<AuditRow[]>(`/api/audit${pageParam ? `?before=${pageParam}` : ""}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === 100 ? last[last.length - 1]!.id : undefined),
  });

  return (
    <div className="max-w-5xl">
      <PageHeader title="İşlem Geçmişi" subtitle="Programda kim, ne zaman, ne yaptı" />
      <Card>
        {q.isPending ? (
          <Spinner />
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Zaman</th>
                  <th className={table.th}>Kullanıcı</th>
                  <th className={table.th}>İşlem</th>
                  <th className={table.th}>Kayıt</th>
                  <th className={table.th}>Bilgisayar</th>
                </tr>
              </thead>
              <tbody>
                {q.data?.pages.flat().map((r) => (
                  <tr key={r.id} className={table.row}>
                    <td className={`${table.td} num whitespace-nowrap text-slate-500`}>{formatDateTime(r.createdAt)}</td>
                    <td className={table.td}>{r.userName ?? "Sistem"}</td>
                    <td className={table.td}>{ACTIONS[r.action] ?? r.action}</td>
                    <td className={table.td}>
                      {ENTITIES[r.entity] ?? r.entity}
                      {r.entityId && <span className="text-slate-400"> #{r.entityId}</span>}
                    </td>
                    <td className={`${table.td} num text-slate-500`}>{r.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {q.hasNextPage && (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Daha eski kayıtlar</Button>
        </div>
      )}
    </div>
  );
}
