import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api, type PickAccount } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { BalanceText } from "./BalanceText.tsx";
import { Combobox } from "./Combobox.tsx";

/** Cari arama ve seçme kutusu; carinin güncel bakiyesini de gösterir. */
export function AccountPicker<T extends { id: number; name: string }>({
  label = "Cari *",
  account,
  error,
  autoFocus,
  onChange,
}: {
  label?: string;
  account: T | null;
  error?: string;
  autoFocus?: boolean;
  onChange: (account: PickAccount | null) => void;
}) {
  const { can } = useAuth();
  const card = useQuery({
    queryKey: ["accounts", "balance", account?.id],
    queryFn: () => api.get<{ balances: PickAccount["balances"] }>(`/api/accounts/${account!.id}`),
    enabled: account !== null && can("cari.gor"),
  });
  return (
    <div>
      <span className="mb-1 block text-[13px] font-medium text-slate-700">{label}</span>
      {account ? (
        <div className="flex min-h-9 items-center gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 py-1">
          <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{account.name}</span>
          <Balances list={card.data?.balances ?? null} />
          <button type="button" onClick={() => onChange(null)} aria-label="Cariyi değiştir" className="rounded p-1 text-slate-500 hover:bg-slate-200">
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <Combobox<PickAccount>
          label="Cari"
          autoFocus={autoFocus}
          placeholder="Cari adı, kodu veya telefonu yazın"
          invalid={Boolean(error)}
          queryKey={["invoice-accounts"]}
          search={(text) => api.get(`/api/invoice-accounts?${new URLSearchParams({ search: text })}`)}
          render={(a) => (
            <span className="flex items-start justify-between gap-3">
              <span>{a.name} <span className="num text-slate-500">{a.code}</span></span>
              <Balances list={a.balances} />
            </span>
          )}
          onPick={onChange}
        />
      )}
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </div>
  );
}

function Balances({ list }: { list: PickAccount["balances"] }) {
  if (!list) return null;
  return (
    <span className="flex shrink-0 flex-col items-end text-sm">
      {list.length === 0 && <BalanceText value="0" currency="TRY" />}
      {list.map((b) => <BalanceText key={b.currencyCode} value={b.balance} currency={b.currencyCode} />)}
    </span>
  );
}
