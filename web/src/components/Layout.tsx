import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Banknote,
  Building2,
  ChevronDown,
  FileText,
  History,
  House,
  KeyRound,
  Landmark,
  LogOut,
  Menu,
  Package,
  ScanBarcode,
  ScrollText,
  ShieldCheck,
  TrendingUp,
  Users,
  UsersRound,
  Wallet,
  Warehouse,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router";
import { formatDate, formatRate, todayIso } from "../../../shared/format.ts";
import type { Permission } from "../../../shared/permissions.ts";
import { api, type RatesResponse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ChangePasswordDialog } from "./ChangePasswordDialog.tsx";

interface NavItem {
  to: string;
  label: string;
  icon: typeof House;
  permission?: Permission;
}

const MAIN: NavItem[] = [
  { to: "/", label: "Ana Sayfa", icon: House },
  { to: "/hizli-satis", label: "Hızlı Satış", icon: ScanBarcode, permission: "satis.hizli" },
  { to: "/cariler", label: "Cari Hesaplar", icon: UsersRound, permission: "cari.gor" },
  { to: "/stok", label: "Stok ve Depo", icon: Package, permission: "stok.gor" },
  { to: "/faturalar", label: "Faturalar", icon: FileText, permission: "fatura.gor" },
  { to: "/kasa", label: "Kasa ve Banka", icon: Wallet, permission: "kasa.gor" },
  { to: "/cekler", label: "Çek ve Senet", icon: Banknote, permission: "cek.gor" },
  { to: "/kurlar", label: "Döviz Kurları", icon: TrendingUp, permission: "kur.gor" },
];

/** Sonraki aşamalarda gelecek bölümler; menüde "yakında" olarak görünür. */
const UPCOMING = [
  { label: "Raporlar", icon: BarChart3 },
];

const SETTINGS: NavItem[] = [
  { to: "/ayarlar/firma", label: "Firma Bilgileri", icon: Building2 },
  { to: "/ayarlar/depolar", label: "Depolar", icon: Warehouse, permission: "depo.yonet" },
  { to: "/ayarlar/kasalar", label: "Kasa ve Banka Hesapları", icon: Landmark, permission: "kasa.yonet" },
  { to: "/ayarlar/kullanicilar", label: "Kullanıcılar", icon: Users, permission: "kullanici.yonet" },
  { to: "/ayarlar/roller", label: "Roller ve Yetkiler", icon: ShieldCheck, permission: "kullanici.yonet" },
  { to: "/ayarlar/islem-gecmisi", label: "İşlem Geçmişi", icon: History, permission: "islem_gecmisi.gor" },
];

function NavSection({ title, items }: { title?: string; items: NavItem[] }) {
  const { can } = useAuth();
  const visible = items.filter((i) => !i.permission || can(i.permission));
  if (visible.length === 0) return null;
  return (
    <div className="mb-4">
      {title && <div className="mb-1 px-3 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{title}</div>}
      {visible.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === "/"}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
              isActive ? "bg-brand-600 font-medium text-white" : "text-slate-300 hover:bg-navy-800 hover:text-white"
            }`
          }
        >
          <item.icon className="size-4 shrink-0" />
          {item.label}
        </NavLink>
      ))}
    </div>
  );
}

function Sidebar() {
  return (
    <nav className="flex h-full flex-col overflow-y-auto bg-navy-900 px-2 py-4">
      <NavSection items={MAIN} />
      <div className="mb-4">
        <div className="mb-1 px-3 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Yakında</div>
        {UPCOMING.map((u) => (
          <div key={u.label} className="flex cursor-default items-center gap-2.5 px-3 py-2 text-sm text-slate-500" title="Sonraki aşamalarda eklenecek">
            <u.icon className="size-4 shrink-0" />
            {u.label}
          </div>
        ))}
      </div>
      <NavSection title="Ayarlar" items={SETTINGS} />
    </nav>
  );
}

function TopRates() {
  const { can } = useAuth();
  const { data } = useQuery({
    queryKey: ["rates", todayIso()],
    queryFn: () => api.get<RatesResponse>(`/api/rates?date=${todayIso()}`),
    enabled: can("kur.gor"),
    refetchInterval: 15 * 60_000,
  });
  if (!data) return null;
  return (
    <div className="hidden items-center gap-4 text-xs lg:flex">
      {data.rates
        .filter((r) => r.forexSelling)
        .slice(0, 3)
        .map((r) => (
          <span key={r.currencyCode} className="text-slate-500">
            <span className="font-semibold text-slate-700">{r.currencyCode}</span>{" "}
            <span className="num">{formatRate(r.forexSelling)}</span>
          </span>
        ))}
    </div>
  );
}

function UserMenu({ onChangePassword }: { onChangePassword: () => void }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const logout = useMutation({
    mutationFn: () => api.post("/api/auth/logout"),
    onSettled: () => {
      qc.clear();
      qc.setQueryData(["me"], null);
    },
  });

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const initials = me.user.fullName
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toLocaleUpperCase("tr-TR");

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-slate-100"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
          {initials}
        </span>
        <span className="hidden text-left sm:block">
          <span className="block text-sm leading-tight font-medium text-slate-800">{me.user.fullName}</span>
          <span className="block text-[11px] leading-tight text-slate-500">{me.user.roleName}</span>
        </span>
        <ChevronDown className="size-4 text-slate-400" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-48 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onChangePassword();
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"
          >
            <KeyRound className="size-4 text-slate-400" /> Şifre Değiştir
          </button>
          <button
            type="button"
            onClick={() => logout.mutate()}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50"
          >
            <LogOut className="size-4" /> Çıkış Yap
          </button>
        </div>
      )}
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMobileOpen(false), [location.pathname]);

  return (
    <div className="flex h-full flex-col print:block print:h-auto">
      <header className="flex print:hidden h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
        <button type="button" className="rounded p-1.5 hover:bg-slate-100 md:hidden" onClick={() => setMobileOpen((o) => !o)} aria-label="Menü">
          <Menu className="size-5" />
        </button>
        <div className="flex items-center gap-2">
          <ScrollText className="size-5 text-brand-600" />
          <span className="max-w-[40vw] truncate font-semibold text-slate-900">{me.companyName}</span>
        </div>
        <div className="ml-auto flex items-center gap-5">
          <TopRates />
          <span className="num hidden text-xs text-slate-500 sm:inline">{formatDate(todayIso())}</span>
          <UserMenu onChangePassword={() => setPwOpen(true)} />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 print:block">
        <aside className={`${mobileOpen ? "fixed inset-y-14 left-0 z-20 w-60" : "hidden"} md:static md:block md:w-56 md:shrink-0 print:hidden`}>
          <Sidebar />
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6 print:overflow-visible print:p-0">{children}</main>
      </div>
      <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}
