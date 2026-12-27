import type { ReactNode } from "react";
import { Link } from "react-router";
import { useAuth } from "../auth.tsx";

/** Hareket bir faturadan geldiyse (ve kullanıcı görebiliyorsa) faturaya bağlantı verir. */
export function InvoiceLink({ id, children }: { id: number | null; children: ReactNode }) {
  const { can } = useAuth();
  if (id === null || !can("fatura.gor")) return children;
  return <Link to={`/faturalar/${id}`} className="text-brand-700 hover:underline print:text-inherit">{children}</Link>;
}

/** Hareket bir çek ya da senetten geldiyse evraka bağlantı verir. */
export function ChequeLink({ id, children }: { id: number; children: ReactNode }) {
  const { can } = useAuth();
  if (!can("cek.gor")) return children;
  return <Link to={`/cekler/${id}`} className="text-brand-700 hover:underline print:text-inherit">{children}</Link>;
}
