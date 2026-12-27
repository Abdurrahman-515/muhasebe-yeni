import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { currencyLabel, formatDate, formatPrice, formatQuantity, todayIso } from "../../../shared/format.ts";
import { PRODUCT_TYPES, STOCK_LABELS, UNITS } from "../../../shared/validation.ts";
import { api, ApiError, type Product, type ProductsResponse, type StockLine, type StockStatement, type Warehouse } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { InvoiceLink } from "../components/InvoiceLink.tsx";
import { ProductDialog } from "../components/ProductDialog.tsx";
import { StockDialog } from "../components/StockDialog.tsx";
import { Alert, Badge, Button, Card, Dialog, Input, Spinner, table, useToast } from "../components/ui.tsx";

export function ProductPage() {
  const id = Number(useParams().id);
  const q = useQuery({
    queryKey: ["products", "card", id],
    queryFn: () => api.get<Product>(`/api/products/${id}`),
    retry: false,
  });
  if (q.isPending) return <Spinner />;
  if (!q.data) return <Alert>{q.error?.message}</Alert>;
  return <ProductDetail key={id} product={q.data} />;
}

function ProductDetail({ product }: { product: Product }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const hasStock = product.type === "URUN";
  const canMove = can("stok.hareket") && hasStock;
  const unit = UNITS[product.unit];
  const [warehouse, setWarehouse] = useState<number>();
  const [from, setFrom] = useState(`${todayIso().slice(0, 4)}-01-01`);
  const [to, setTo] = useState("");
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState<{ line?: StockLine } | null>(null);
  const [busy, setBusy] = useState(false);

  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => api.get<Warehouse[]>("/api/warehouses") });
  const list = useQuery({
    queryKey: ["products", "list", ""],
    queryFn: () => api.get<ProductsResponse>("/api/products"),
    enabled: editing,
  });
  const params = new URLSearchParams({
    ...(warehouse && { warehouse: String(warehouse) }),
    ...(from && { from }),
    ...(to && { to }),
  }).toString();
  const statement = useQuery({
    queryKey: ["products", "movements", product.id, params],
    queryFn: () => api.get<StockStatement>(`/api/products/${product.id}/movements?${params}`),
    placeholderData: keepPreviousData,
    enabled: hasStock,
  });
  const s = statement.data;
  const low = hasStock && Number(product.minStock) > 0 && Number(product.quantity) <= Number(product.minStock);

  const confirmDelete = async () => {
    setBusy(true);
    try {
      if (deleting?.line) {
        await api.del(`/api/stock-movements/${deleting.line.id}`);
        toast("Hareket silindi");
        await qc.invalidateQueries({ queryKey: ["products"] });
      } else {
        await api.del(`/api/products/${product.id}`);
        toast("Ürün kartı silindi");
        navigate("/stok", { replace: true });
        void qc.invalidateQueries({ queryKey: ["products", "list"] });
      }
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Silinemedi", "error");
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const price = (value: string, currency: string, note: string) =>
    Number(value) ? `${formatPrice(value)} ${currencyLabel(currency)} (${note})` : "—";
  const tab = (key: number | undefined, label: string, quantity: string) => (
    <button
      key={key ?? "all"}
      type="button"
      aria-pressed={key === warehouse}
      onClick={() => setWarehouse(key)}
      className={`rounded-md border px-3 py-1.5 text-left text-sm ${
        key === warehouse ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:bg-slate-50"
      }`}
    >
      <span className="block text-xs text-slate-500">{label}</span>
      <span className={`num font-semibold ${quantity.startsWith("-") ? "text-red-700" : ""}`}>{formatQuantity(quantity)} {unit}</span>
    </button>
  );

  return (
    <div className="max-w-6xl">
      <Link to="/stok" className="mb-2 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" /> Stok ve Depo
      </Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-900">{product.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span className="num">{product.code}</span>
            <Badge tone="blue">{PRODUCT_TYPES[product.type]}</Badge>
            {product.category && <Badge>{product.category}</Badge>}
            {!product.active && <Badge tone="amber">Pasif</Badge>}
            {low && <Badge tone="amber">Stok azaldı (en az {formatQuantity(product.minStock)})</Badge>}
          </div>
          <p className="num mt-1 text-sm text-slate-600">
            Satış: {price(product.salePrice, product.saleCurrency, product.saleVatIncluded ? "KDV dahil" : "KDV hariç")} · Alış:{" "}
            {price(product.purchasePrice, product.purchaseCurrency, "KDV hariç")} · KDV %{product.vatRate}
            {product.barcode && ` · Barkod: ${product.barcode}`}
          </p>
          {product.notes && <p className="mt-1 text-sm text-slate-500">Not: {product.notes}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {can("stok.duzenle") && (
            <>
              <Button variant="danger" onClick={() => setDeleting({})}>
                <Trash2 className="size-4" /> Kartı Sil
              </Button>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil className="size-4" /> Kartı Düzenle
              </Button>
            </>
          )}
          {canMove && product.active && (
            <Button onClick={() => setMoving(true)} disabled={!warehouses.data}>
              <Plus className="size-4" /> Yeni Hareket
            </Button>
          )}
        </div>
      </div>

      {!hasStock && <Alert tone="blue">Bu bir hizmet kartı; stok miktarı tutulmaz.</Alert>}
      {hasStock && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {tab(undefined, "Tüm depolar", product.quantity)}
          {product.stocks.map((w) => tab(w.warehouseId, w.name, w.quantity))}
          {/* Seçili deponun stoğu sıfırlanırsa düğmesi kaybolmasın */}
          {warehouse !== undefined &&
            !product.stocks.some((w) => w.warehouseId === warehouse) &&
            tab(warehouse, warehouses.data?.find((w) => w.id === warehouse)?.name ?? "Depo", "0")}
          <div className="ml-auto flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <Input type="date" aria-label="Başlangıç tarihi" className="w-38!" value={from} onChange={(e) => setFrom(e.target.value)} />
            –
            <Input type="date" aria-label="Bitiş tarihi" className="w-38!" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      )}

      {statement.isError && <Alert>{statement.error.message}</Alert>}
      {statement.isLoading && <Spinner />}
      {hasStock && s && (
        <Card>
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th className={table.th}>Tarih</th>
                  <th className={table.th}>İşlem</th>
                  <th className={table.th}>Depo</th>
                  <th className={table.th}>Açıklama</th>
                  <th className={`${table.th} text-right`}>Giriş</th>
                  <th className={`${table.th} text-right`}>Çıkış</th>
                  <th className={`${table.th} text-right`}>Kalan</th>
                  {canMove && <th className={table.th} />}
                </tr>
              </thead>
              <tbody>
                <tr className="num bg-brand-50 font-semibold">
                  <td className={table.td} colSpan={4}>Toplam</td>
                  <td className={`${table.td} text-right`}>{formatQuantity(s.incoming)}</td>
                  <td className={`${table.td} text-right`}>{formatQuantity(s.outgoing)}</td>
                  <td className={`${table.td} text-right`}>{formatQuantity(s.closing)}</td>
                  {canMove && <td className={table.td} />}
                </tr>
                {/* Sunucu eskiden yeniye gönderir; ekranda en son işlem üstte durur. */}
                {s.lines.toReversed().map((l) => (
                  <tr key={l.id} className={table.row} title={l.createdByName ? `Kaydeden: ${l.createdByName}` : undefined}>
                    <td className={`${table.td} num whitespace-nowrap`}>{formatDate(l.date)}</td>
                    <td className={table.td}><InvoiceLink id={l.invoiceId}>{STOCK_LABELS[l.kind]}</InvoiceLink></td>
                    <td className={table.td}>{l.warehouseName}</td>
                    <td className={table.td}>
                      {l.description || (l.documentNo ? "" : "—")}
                      {l.documentNo && <span className="text-slate-500"> Belge: {l.documentNo}</span>}
                    </td>
                    <td className={`${table.td} num text-right text-emerald-700`}>{l.direction === "G" && formatQuantity(l.quantity)}</td>
                    <td className={`${table.td} num text-right text-red-700`}>{l.direction === "C" && formatQuantity(l.quantity)}</td>
                    <td className={`${table.td} num text-right font-medium`}>{formatQuantity(l.balance)}</td>
                    {canMove && (
                      <td className={`${table.td} text-right`}>
                        {l.invoiceId === null && (
                          <Button variant="ghost" className="h-8 px-2" onClick={() => setDeleting({ line: l })} aria-label="Hareketi sil">
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {s.lines.length === 0 && (
                  <tr>
                    <td colSpan={canMove ? 8 : 7} className="p-8 text-center text-slate-500">Bu tarih aralığında hareket yok.</td>
                  </tr>
                )}
                {Number(s.opening) !== 0 && (
                  <tr className="bg-slate-50 text-slate-600">
                    <td className={`${table.td} num`}>{formatDate(from)}</td>
                    <td className={table.td} colSpan={5}>Önceki dönemden devir</td>
                    <td className={`${table.td} num text-right`}>{formatQuantity(s.opening)}</td>
                    {canMove && <td className={table.td} />}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {editing && <ProductDialog product={product} categories={list.data?.categories ?? []} onClose={() => setEditing(false)} />}
      {moving && warehouses.data && (
        <StockDialog product={product} warehouses={warehouses.data} warehouseId={warehouse} onClose={() => setMoving(false)} />
      )}
      {deleting && (
        <Dialog
          open
          title={deleting.line ? "Hareketi sil" : "Ürün kartını sil"}
          onClose={() => setDeleting(null)}
          width="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>Vazgeç</Button>
              <Button variant="danger" loading={busy} onClick={confirmDelete}>Sil</Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            {deleting.line
              ? `${formatDate(deleting.line.date)} tarihli ${formatQuantity(deleting.line.quantity)} ${unit} hareketi silinecek ve stok değişecek.${
                  deleting.line.kind === "TRANSFER" ? " Transferin iki depodaki kaydı da silinir." : ""
                } Emin misiniz?`
              : `"${product.name}" kartı silinecek. Hareketi olan kartlar silinemez; onları pasif yapabilirsiniz.`}
          </p>
        </Dialog>
      )}
    </div>
  );
}
