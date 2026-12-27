import { useQuery } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router";
import { api } from "./api.ts";
import { AuthProvider, useAuth, useMeQuery } from "./auth.tsx";
import { Layout } from "./components/Layout.tsx";
import { Alert, Spinner } from "./components/ui.tsx";
import { AccountPage } from "./pages/AccountPage.tsx";
import { AccountsPage } from "./pages/AccountsPage.tsx";
import { AuditPage } from "./pages/AuditPage.tsx";
import { CashAccountsPage } from "./pages/CashAccountsPage.tsx";
import { CashPage } from "./pages/CashPage.tsx";
import { ChequePage } from "./pages/ChequePage.tsx";
import { ChequesPage } from "./pages/ChequesPage.tsx";
import { CompanyPage } from "./pages/CompanyPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { InvoiceFormPage } from "./pages/InvoiceFormPage.tsx";
import { InvoicePage } from "./pages/InvoicePage.tsx";
import { InvoicesPage } from "./pages/InvoicesPage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { ProductPage } from "./pages/ProductPage.tsx";
import { ProductsPage } from "./pages/ProductsPage.tsx";
import { RatesPage } from "./pages/RatesPage.tsx";
import { QuickSalePage } from "./pages/QuickSalePage.tsx";
import { ReportsPage } from "./pages/ReportsPage.tsx";
import { RolesPage } from "./pages/RolesPage.tsx";
import { SetupPage } from "./pages/SetupPage.tsx";
import { UsersPage } from "./pages/UsersPage.tsx";
import { WarehousesPage } from "./pages/WarehousesPage.tsx";
import type { Permission } from "../../shared/permissions.ts";
import type { ReactNode } from "react";

export function App() {
  const setup = useQuery({
    queryKey: ["setup-status"],
    queryFn: () => api.get<{ needsSetup: boolean }>("/api/setup/status"),
    staleTime: Infinity,
    // Sunucu kapalıysa birkaç saniyede bir yeniden dener; açılınca kendiliğinden bağlanır.
    refetchInterval: (query) => (query.state.status === "error" ? 3000 : false),
  });
  const me = useMeQuery();

  if (setup.isError) {
    return (
      <div className="mx-auto max-w-md space-y-3 p-10">
        <Alert>
          Program sunucusuna bağlanılamadı. Ana bilgisayarda <b>Muhasebe Baslat</b> dosyasını çalıştırın ve açılan siyah
          pencereyi kapatmayın.
        </Alert>
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <span className="size-3.5 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
          Yeniden deneniyor… Sunucu açılınca bu sayfa kendiliğinden devam eder.
        </p>
      </div>
    );
  }
  if (setup.isPending || me.isPending) return <Spinner />;
  if (setup.data.needsSetup) return <SetupPage />;
  if (!me.data) return <LoginPage />;

  return (
    <AuthProvider me={me.data}>
      <Layout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/cariler" element={<Guard permission="cari.gor"><AccountsPage /></Guard>} />
          <Route path="/cariler/:id" element={<Guard permission="cari.gor"><AccountPage /></Guard>} />
          <Route path="/stok" element={<Guard permission="stok.gor"><ProductsPage /></Guard>} />
          <Route path="/stok/:id" element={<Guard permission="stok.gor"><ProductPage /></Guard>} />
          <Route path="/faturalar" element={<Guard permission="fatura.gor"><InvoicesPage /></Guard>} />
          <Route path="/faturalar/yeni/:type" element={<Guard permission="fatura.duzenle"><InvoiceFormPage /></Guard>} />
          <Route path="/faturalar/:id" element={<Guard permission="fatura.gor"><InvoicePage /></Guard>} />
          <Route path="/faturalar/:id/duzenle" element={<Guard permission="fatura.duzenle"><InvoiceFormPage /></Guard>} />
          <Route path="/hizli-satis" element={<Guard permission="satis.hizli"><QuickSalePage /></Guard>} />
          <Route path="/kasa" element={<Guard permission="kasa.gor"><CashPage /></Guard>} />
          <Route path="/cekler" element={<Guard permission="cek.gor"><ChequesPage /></Guard>} />
          <Route path="/cekler/:id" element={<Guard permission="cek.gor"><ChequePage /></Guard>} />
          <Route path="/raporlar" element={<Guard permission="rapor.gor"><ReportsPage /></Guard>} />
          <Route path="/kurlar" element={<Guard permission="kur.gor"><RatesPage /></Guard>} />
          <Route path="/ayarlar/firma" element={<CompanyPage />} />
          <Route path="/ayarlar/depolar" element={<Guard permission="depo.yonet"><WarehousesPage /></Guard>} />
          <Route path="/ayarlar/kasalar" element={<Guard permission="kasa.yonet"><CashAccountsPage /></Guard>} />
          <Route path="/ayarlar/kullanicilar" element={<Guard permission="kullanici.yonet"><UsersPage /></Guard>} />
          <Route path="/ayarlar/roller" element={<Guard permission="kullanici.yonet"><RolesPage /></Guard>} />
          <Route path="/ayarlar/islem-gecmisi" element={<Guard permission="islem_gecmisi.gor"><AuditPage /></Guard>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </AuthProvider>
  );
}

function Guard({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useAuth();
  if (!can(permission)) return <Alert tone="amber">Bu sayfayı görmek için yetkiniz yok.</Alert>;
  return children;
}
