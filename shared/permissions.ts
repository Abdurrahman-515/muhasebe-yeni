/**
 * Programdaki tüm yetkiler. Yeni bir bölüm eklendiğinde yetkileri buraya eklenir;
 * rol ekranı bu listeden otomatik oluşur.
 */
export const PERMISSION_GROUPS = [
  {
    label: "Cari Hesaplar",
    permissions: [
      { key: "cari.gor", label: "Cari hesapları, bakiyeleri ve ekstreleri görme" },
      { key: "cari.duzenle", label: "Cari kart ekleme, değiştirme ve silme" },
      { key: "cari.hareket", label: "Cari hareket girme, değiştirme ve silme" },
    ],
  },
  {
    label: "Stok ve Depo",
    permissions: [
      { key: "stok.gor", label: "Ürünleri, fiyatları ve stok miktarlarını görme" },
      { key: "stok.duzenle", label: "Ürün kartı ekleme, değiştirme ve silme" },
      { key: "stok.hareket", label: "Stok giriş, çıkış, sayım ve transfer yapma; hareket silme" },
      { key: "depo.yonet", label: "Depo ekleme, değiştirme ve silme" },
    ],
  },
  {
    label: "Faturalar",
    permissions: [
      { key: "fatura.gor", label: "Faturaları görme" },
      { key: "fatura.duzenle", label: "Fatura kesme ve değiştirme (cari ve stoğu da etkiler)" },
      { key: "fatura.iptal", label: "Fatura iptal etme" },
    ],
  },
  {
    label: "Hızlı Satış",
    permissions: [{ key: "satis.hizli", label: "Hızlı satış yapma (fatura, stok, kasa ve cariye işler)" }],
  },
  {
    label: "Kasa ve Banka",
    permissions: [
      { key: "kasa.gor", label: "Kasa ve banka hareketlerini, bakiyelerini görme" },
      { key: "kasa.hareket", label: "Tahsilat, ödeme, gelir, gider ve transfer girme; hareket silme" },
      { key: "kasa.yonet", label: "Kasa ve banka hesabı ekleme, değiştirme ve silme" },
    ],
  },
  {
    label: "Çek ve Senet",
    permissions: [
      { key: "cek.gor", label: "Çek ve senetleri görme" },
      { key: "cek.duzenle", label: "Çek ve senet girme, tahsil etme, ödeme, ciro ve geri alma (kasa ve cariye işler)" },
    ],
  },
  {
    label: "Raporlar",
    permissions: [{ key: "rapor.gor", label: "Raporları görme (kâr, KDV, cari bakiyeler, stok değeri, gelir-gider)" }],
  },
  {
    label: "Ayarlar",
    permissions: [
      { key: "firma.duzenle", label: "Firma bilgilerini değiştirme" },
      { key: "kullanici.yonet", label: "Kullanıcı ve rol yönetimi" },
      { key: "islem_gecmisi.gor", label: "İşlem geçmişini görme" },
    ],
  },
  {
    label: "Döviz",
    permissions: [
      { key: "kur.gor", label: "Döviz kurlarını görme" },
      { key: "kur.duzenle", label: "Kur girme / TCMB'den çekme" },
    ],
  },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]["permissions"][number]["key"];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((g) =>
  g.permissions.map((p) => p.key),
);

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as string[]).includes(value);
}

export const ADMIN_ROLE_NAME = "Yönetici";
