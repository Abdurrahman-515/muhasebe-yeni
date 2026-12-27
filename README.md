# Muhasebe

Toptan, perakende ve hizmet işleri için ön muhasebe programı.

## Nasıl çalışır

- Programın sunucusu ve veritabanı ana bilgisayarda çalışır. PostgreSQL programın içine gömülüdür, ayrıca kurulması gerekmez. Veriler `data/` klasöründe durur.
- Diğer bilgisayarlar işyeri ağı üzerinden tarayıcıyla bağlanır. Bağlantı adresi, yönetici girişinde Ana Sayfa'da görünür.
- Program ileride internetteki bir sunucuya taşınırken `DATABASE_URL` tanımlanır. Bu durumda gömülü veritabanı kullanılmaz.

## Gereksinimler (ana bilgisayar)

- Node.js 24
- Microsoft Visual C++ Yeniden Dağıtılabilir Paketi (x64). Gömülü PostgreSQL bunu kullanır:
  `winget install Microsoft.VCRedist.2015+.x64`

## Komutlar

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme: sunucu (4000) + ekranlar (5173, değişiklikleri anında gösterir) |
| `Muhasebe Baslat.cmd` | Programı başlatır ve ayrı pencerede açar |
| `npm test` | Testleri çalıştırır |
| `npm run typecheck` | Tür kontrolü |
| `npm run db:generate` | `server/db/schema.ts` değişince yeni veritabanı göçü üretir |

## Bölümler

- **Cari Hesaplar**: müşteri/tedarikçi kartları, borç/alacak ve açılış kayıtları, para birimine göre ekstre
- **Stok ve Depo**: ürün/hizmet kartları, barkod, depo bazında miktar, giriş/çıkış, transfer, sayım, kritik stok
- **Faturalar**: satış, alış ve iade; iskonto, KDV, döviz; cari ve stoğa kendiliğinden işler. Resmî e-Fatura/e-Arşiv göndermez.
- **Hızlı Satış**: barkodla kasa satışı; nakit, kart, parçalı veya veresiye; para üstü ve bilgi fişi
- **Kasa ve Banka**: tahsilat, ödeme, gelir, gider, hesaplar arası transfer; tahsilat ve ödeme cariye kendiliğinden işler
- **Çek ve Senet**: alınan ve verilen evrak, vade takibi, bankaya verme, tahsil, ciro, iade, karşılıksız, ödeme
- **Raporlar**: satış ve kâr, KDV özeti, gelir-gider, cari bakiyeler, stok değeri. Maliyet, alış faturalarının ağırlıklı ortalamasıdır; alış yoksa karttaki alış fiyatı kullanılır.
- **Döviz Kurları**: TCMB kurları ve elle kur girişi
- **Ayarlar**: firma bilgileri, depolar, kasa ve banka hesapları, kullanıcılar, roller, işlem geçmişi

## Klasörler

- `server/`: Fastify sunucusu, veritabanı şeması (Drizzle), uç noktalar
- `web/`: React ekranları (Vite + Tailwind)
- `shared/`: sunucu ve ekranların ortak kullandığı doğrulama, yetki listesi ve biçimlendirme
