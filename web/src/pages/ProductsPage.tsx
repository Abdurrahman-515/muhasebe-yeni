import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate } from "react-router";
import { currencyLabel, formatPrice, formatQuantity } from "../../../shared/format.ts";
import { UNITS } from "../../../shared/validation.ts";
import { api, type ProductsResponse, type Warehouse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ProductDialog } from "../components/ProductDialog.tsx";
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Spinner, table } from "../components/ui.tsx";

const emptyFilter = { search: "", category: "", stock: "", warehouse: "", status: "aktif" };

export function ProductsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState(emptyFilter);
  const [creating, setCreating] = useState(false);
  const query = useDeferredValue(new URLSearchParams(filter).toString());
  const q = useQuery({
    queryKey: ["products", "list", query],
    queryFn: () => api.get<ProductsResponse>(`/api/products?${query}`),
    placeholderData: keepPreviousData,
  });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.get<Warehouse[]>("/api/warehouses") });
  const set = (key: keyof typeof filter) => (e: { target: { value: string } }) =>
    setFilter((f) => ({ ...f, [key]: e.target.value }));
  const filtered = Object.entries(emptyFilter).some(([k, v]) => filter[k as keyof typeof filter] !== v);

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Stok ve Depo"
        subtitle="Ürünler, hizmetler ve depolardaki miktarları"
        actions={
          can("stok.duzenle") && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Yeni Ürün
            </Button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-slate-400" />
          <Input
            autoFocus
            type="search"
            aria-label="Ürün ara"
            placeholder="Ad, kod veya barkod ile ara"
            className="pl-8"
            value={filter.search}
            onChange={set("search")}
          />
        </div>
        <div className="w-44">
          <Select aria-label="Kategori" value={filter.category} onChange={set("category")}>
            <option value="">Tüm kategoriler</option>
            {q.data?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
        <div className="w-40">
          <Select aria-label="Depo" value={filter.warehouse} onChange={set("warehouse")}>
            <option value="">Tüm depolar</option>
            {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        </div>
        <div className="w-44">
          <Select aria-label="Stok durumu" value={filter.stock} onChange={set("stock")}>
            <option value="">Tüm stoklar</option>
            <option value="kritik">Azalanlar</option>
            <option value="var">Stokta olanlar</option>
            <option value="yok">Stokta olmayanlar</option>
            <option value="eksi">Eksiye düşenler</option>
          </Select>
        </div>
        <div className="w-28">
          <Select aria-label="Durum" value={filter.status} onChange={set("status")}>
            <option value="aktif">Aktif</option>
            <option value="pasif">Pasif</option>
            <option value="hepsi">Hepsi</option>
          </Select>
        </div>
      </div>

      {q.isError && <Alert>{q.error.message}</Alert>}
      {q.isPending && <Spinner />}
      {q.data && (
        <>
          <Card>
            <div className={table.wrap}>
              <table className={table.table}>
                <thead>
                  <tr>
                    <th className={table.th}>Kod</th>
                    <th className={table.th}>Ürün</th>
                    <th className={table.th}>Kategori</th>
                    <th className={table.th}>Barkod</th>
                    <th className={`${table.th} text-right`}>Satış fiyatı</th>
                    <th className={`${table.th} text-right`}>Stok</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.products.map((p) => (
                    <tr key={p.id} className={`${table.row} cursor-pointer`} onClick={() => navigate(`/stok/${p.id}`)}>
                      <td className={`${table.td} num text-slate-500`}>{p.code}</td>
                      <td className={`${table.td} font-medium`}>
                        <Link to={`/stok/${p.id}`} onClick={(e) => e.stopPropagation()} className="text-slate-900 hover:text-brand-700 hover:underline">
                          {p.name}
                        </Link>{" "}
                        {!p.active && <Badge>Pasif</Badge>}
                      </td>
                      <td className={table.td}>{p.category || "—"}</td>
                      <td className={`${table.td} num`}>{p.barcode || "—"}</td>
                      <td className={`${table.td} num text-right whitespace-nowrap`}>
                        {Number(p.salePrice) ? (
                          <>
                            {formatPrice(p.salePrice)} {currencyLabel(p.saleCurrency)}
                            <span className="block text-xs text-slate-500">
                              {p.saleVatIncluded ? "KDV dahil" : `+ %${p.vatRate} KDV`}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className={`${table.td} num text-right whitespace-nowrap`}>
                        {p.type === "HIZMET" ? (
                          <span className="text-slate-500">Hizmet</span>
                        ) : (
                          <>
                            {p.quantity.startsWith("-") ? <Badge tone="red">Eksi</Badge> : p.low && <Badge tone="amber">Azaldı</Badge>}{" "}
                            <span className={`font-medium ${p.quantity.startsWith("-") ? "text-red-700" : ""}`}>{formatQuantity(p.quantity)}</span> {UNITS[p.unit]}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                  {q.data.products.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        {filtered ? "Aramanıza uyan ürün bulunamadı." : "Henüz ürün yok. İlk ürününüzü ya da hizmetinizi ekleyerek başlayın."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="mt-2 text-xs text-slate-500">
            {q.data.total} kayıt
            {q.data.total > q.data.products.length && `; ilk ${q.data.products.length} tanesi gösteriliyor, diğerleri için arama yapın`}
          </p>
        </>
      )}

      {creating && (
        <ProductDialog
          categories={q.data?.categories ?? []}
          onClose={() => setCreating(false)}
          onCreated={(id) => navigate(`/stok/${id}`)}
        />
      )}
    </div>
  );
}
