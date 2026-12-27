import type { ChequeAction, ChequeDirection, ChequeStatus, ChequeType } from "../../shared/cheque.ts";
import type { InvoiceType } from "../../shared/invoice.ts";
import type { AccountInput, AccountType, CashAccountInput, CashKind, ProductInput, ProductType, StockKind, TransactionKind, Unit } from "../../shared/validation.ts";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Sunucuya bağlanılamadı. Ana bilgisayarın açık olduğundan emin olun.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("/api/auth/login")) {
      window.dispatchEvent(new Event("oturum-kapandi"));
    }
    throw new ApiError(res.status, data.error ?? "Beklenmeyen bir hata oluştu", data.fields);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body: unknown = {}) => request<T>("POST", url, body),
  put: <T>(url: string, body: unknown) => request<T>("PUT", url, body),
  del: <T>(url: string) => request<T>("DELETE", url),
};

// ---- Sunucudan gelen veri türleri ----

export interface Me {
  user: {
    id: number;
    username: string;
    fullName: string;
    roleName: string;
    isAdmin: boolean;
    permissions: string[];
  };
  companyName: string;
}

export interface Company {
  name: string;
  title: string;
  taxOffice: string;
  taxNumber: string;
  tradeRegistryNo: string;
  mersisNo: string;
  address: string;
  district: string;
  city: string;
  postalCode: string;
  country: string;
  phone: string;
  email: string;
  website: string;
}

export interface UserRow {
  id: number;
  username: string;
  fullName: string;
  roleId: number;
  roleName: string;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface RoleRow {
  id: number;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  userCount: number;
}

export interface Currency {
  code: string;
  name: string;
  symbol: string;
  active: boolean;
}

export interface CurrentRate {
  currencyCode: string;
  name: string;
  symbol: string;
  id: number | null;
  rateDate: string | null;
  forexBuying: string | null;
  forexSelling: string | null;
  banknoteBuying: string | null;
  banknoteSelling: string | null;
  source: string | null;
}

export interface RatesResponse {
  date: string;
  lastFetch: { ok: boolean; at: string; bulletinDate?: string; error?: string } | null;
  rates: CurrentRate[];
}

export interface RateHistoryRow {
  id: number;
  currencyCode: string;
  date: string;
  forexBuying: string;
  forexSelling: string;
  source: string;
}

export interface AuditRow {
  id: number;
  createdAt: string;
  userName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  details: unknown;
  ip: string;
}

export interface Balance {
  currencyCode: string;
  /** Artı: cari bize borçlu, eksi: biz cariye borçluyuz */
  balance: string;
}

export interface AccountRow {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  phone: string;
  city: string;
  active: boolean;
  balances: Balance[];
}

export interface AccountsResponse {
  total: number;
  accounts: AccountRow[];
  totals: { currencyCode: string; receivable: string; payable: string }[];
}

export interface Account extends AccountInput {
  id: number;
  balances: Balance[];
}

export interface StatementLine {
  id: number;
  date: string;
  kind: TransactionKind | InvoiceType | "TAHSILAT" | "ODEME" | "CEK_ALINDI" | "CEK_VERILDI" | "CEK_CIRO" | "CEK_IADE" | "CEK_KARSILIKSIZ";
  invoiceId: number | null;
  cashTransactionId: number | null;
  chequeId: number | null;
  direction: "B" | "A";
  amount: string;
  currencyCode: string;
  exchangeRate: string;
  baseAmount: string;
  documentNo: string;
  description: string;
  createdByName: string | null;
  balance: string;
}

export interface Statement {
  opening: string;
  debit: string;
  credit: string;
  closing: string;
  lines: StatementLine[];
}

export interface Warehouse {
  id: number;
  name: string;
  active: boolean;
}

export interface ProductRow {
  id: number;
  code: string;
  barcode: string | null;
  name: string;
  type: ProductType;
  category: string;
  unit: Unit;
  vatRate: number;
  salePrice: string;
  saleCurrency: string;
  saleVatIncluded: boolean;
  active: boolean;
  quantity: string;
  /** Miktar, karttaki en az stok miktarına inmiş */
  low: boolean;
}

export interface ProductsResponse {
  total: number;
  products: ProductRow[];
  categories: string[];
}

export interface Product extends ProductInput {
  id: number;
  quantity: string;
  stocks: { warehouseId: number; name: string; quantity: string }[];
}

export interface StockLine {
  id: number;
  date: string;
  kind: StockKind | InvoiceType;
  invoiceId: number | null;
  direction: "G" | "C";
  quantity: string;
  warehouseName: string;
  documentNo: string;
  description: string;
  createdByName: string | null;
  balance: string;
}

export interface StockStatement {
  opening: string;
  incoming: string;
  outgoing: string;
  closing: string;
  lines: StockLine[];
}

export interface InvoiceRow {
  id: number;
  type: InvoiceType;
  number: string;
  date: string;
  dueDate: string;
  accountId: number;
  accountName: string;
  currencyCode: string;
  grandTotal: string;
  cancelled: boolean;
}

export interface InvoicesResponse {
  total: number;
  invoices: InvoiceRow[];
  /** TL karşılığıyla, iptal edilenler hariç */
  totals: { type: InvoiceType; count: number; baseTotal: string }[];
}

export interface InvoiceParty {
  name: string;
  taxOffice: string;
  taxNumber: string;
  address: string;
  phone: string;
}

export interface InvoiceLine {
  id: number;
  productId: number;
  description: string;
  unit: Unit;
  quantity: string;
  unitPrice: string;
  discountRate: string;
  vatRate: number;
  netAmount: string;
  vatAmount: string;
  totalAmount: string;
}

export interface Invoice extends Omit<InvoiceRow, "accountId" | "accountName"> {
  account: InvoiceParty & { id: number };
  company: InvoiceParty;
  warehouseId: number;
  warehouseName: string;
  exchangeRate: string;
  vatIncluded: boolean;
  discountTotal: string;
  netTotal: string;
  vatTotal: string;
  baseTotal: string;
  notes: string;
  createdByName: string | null;
  /** Hızlı satışta birlikte alınan ödemeler */
  quickSale: boolean;
  payments: { name: string; amount: string }[];
  lines: InvoiceLine[];
}

export interface PickAccount {
  id: number;
  code: string;
  name: string;
  currencyCode: string;
  /** Cari hesapları görme yetkisi yoksa boş (null) */
  balances: { currencyCode: string; balance: string }[] | null;
}

export interface PickProduct {
  id: number;
  code: string;
  barcode: string | null;
  name: string;
  type: ProductType;
  unit: Unit;
  vatRate: number;
  /** Fatura para biriminde; kur yoksa boş */
  unitPrice: string | null;
  quantity: string;
}

export interface CashAccount extends CashAccountInput {
  id: number;
  balance: string;
}

export interface CashLine {
  id: number;
  date: string;
  kind: CashKind | "CEK_TAHSIL" | "CEK_ODEME";
  chequeId: number | null;
  /** Hızlı satışın tahsilatıysa faturası */
  invoiceId: number | null;
  direction: "G" | "C";
  amount: string;
  currencyCode: string;
  cashAccountId: number;
  cashAccountName: string;
  accountId: number | null;
  accountName: string | null;
  category: string;
  documentNo: string;
  description: string;
  createdByName: string | null;
  /** Yalnızca tek hesap seçiliyken */
  balance: string | null;
}

export interface CashStatement {
  summary: { opening: string; incoming: string; outgoing: string; closing: string } | null;
  lines: CashLine[];
}

export interface ChequeRow {
  id: number;
  type: ChequeType;
  direction: ChequeDirection;
  status: ChequeStatus;
  number: string;
  accountId: number;
  accountName: string;
  bankName: string;
  drawer: string;
  date: string;
  dueDate: string;
  amount: string;
  currencyCode: string;
}

export interface ChequesResponse {
  /** Açık evrak toplamları, para birimine göre */
  totals: { currencyCode: string; count: number; open: string; overdue: string; week: string }[];
  total: number;
  cheques: ChequeRow[];
}

export interface ChequeDetail extends ChequeRow {
  exchangeRate: string;
  notes: string;
  /** En yeni işlem en üstte */
  movements: {
    id: number;
    date: string;
    action: ChequeAction | "GIRIS";
    status: ChequeStatus;
    accountName: string | null;
    cashAccountName: string | null;
    description: string;
    createdByName: string | null;
  }[];
}

export interface QuickSaleReceipt {
  id: number;
  number: string;
  createdAt: string;
  company: { name: string; phone: string } | null;
  accountName: string | null;
  lines: { description: string; quantity: string; unit: Unit; totalAmount: string }[];
  discountTotal: string;
  vatTotal: string;
  grandTotal: string;
  payments: { name: string; amount: string }[];
  credit: string;
}

export interface QuickSalesToday {
  count: number;
  total: string;
  payments: { name: string; total: string }[];
  credit: string;
  sales: { id: number; number: string; createdAt: string; accountName: string; grandTotal: string; cancelled: boolean }[];
}
