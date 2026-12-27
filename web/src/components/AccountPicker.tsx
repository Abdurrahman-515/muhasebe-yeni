import { X } from "lucide-react";
import { api, type PickAccount } from "../api.ts";
import { Combobox } from "./Combobox.tsx";

/** Pencerelerde cari arama ve seçme kutusu. */
export function AccountPicker<T extends { id: number; name: string }>({
  label = "Cari *",
  account,
  error,
  onChange,
}: {
  label?: string;
  account: T | null;
  error?: string;
  onChange: (account: PickAccount | null) => void;
}) {
  return (
    <div>
      <span className="mb-1 block text-[13px] font-medium text-slate-700">{label}</span>
      {account ? (
        <div className="flex h-9 items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-3">
          <span className="truncate font-medium text-slate-900">{account.name}</span>
          <button type="button" onClick={() => onChange(null)} aria-label="Cariyi değiştir" className="rounded p-1 text-slate-500 hover:bg-slate-200">
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <Combobox<PickAccount>
          label="Cari"
          placeholder="Cari adı, kodu veya telefonu yazın"
          invalid={Boolean(error)}
          queryKey={["invoice-accounts"]}
          search={(text) => api.get(`/api/invoice-accounts?${new URLSearchParams({ search: text })}`)}
          render={(a) => <>{a.name} <span className="num text-slate-500">{a.code}</span></>}
          onPick={onChange}
        />
      )}
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </div>
  );
}
