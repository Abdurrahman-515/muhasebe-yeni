/**
 * Programdaki tüm yetkiler. Yeni bir bölüm eklendiğinde yetkileri buraya eklenir;
 * rol ekranı bu listeden otomatik oluşur.
 */
export const PERMISSION_GROUPS = [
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
