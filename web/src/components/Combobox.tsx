import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useId, useState, type ReactNode } from "react";
import { Input } from "./ui.tsx";

/**
 * Yazdıkça sunucuda arayan seçim kutusu. Ok tuşları ve Enter ile kullanılır.
 * Barkod okuyucu kodu yazıp hemen Enter gönderdiği için Enter, listenin gelmesini beklemeden arama yapar.
 */
export function Combobox<T extends { id: number }>({
  label,
  placeholder,
  queryKey,
  search,
  render,
  onPick,
  onNotFound,
  invalid,
  autoFocus,
}: {
  label: string;
  placeholder: string;
  queryKey: unknown[];
  search: (text: string) => Promise<T[]>;
  render: (item: T) => ReactNode;
  onPick: (item: T) => void;
  onNotFound?: (text: string) => void;
  invalid?: boolean;
  autoFocus?: boolean;
}) {
  const listId = useId();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const term = useDeferredValue(text);
  const options = (value: string) => ({ queryKey: [...queryKey, value], queryFn: () => search(value), staleTime: 0 });
  const q = useQuery({ ...options(term), enabled: open, placeholderData: keepPreviousData });
  const items = q.data ?? [];
  const highlighted = Math.min(index, items.length - 1);

  const pick = (item: T) => {
    setText("");
    setIndex(0);
    setOpen(false);
    onPick(item);
  };

  const enter = async () => {
    // Barkod okuyucunun gönderdiği fazladan Enter, boş kutuda listedeki ilk kaydı seçmesin.
    if (!text.trim() && index === 0) return;
    if (term === text && !q.isPlaceholderData && !q.isFetching) {
      const item = items[highlighted];
      if (item) pick(item);
      else if (text.trim()) onNotFound?.(text.trim());
      return;
    }
    const value = text;
    const found = await qc.fetchQuery(options(value)).catch(() => []);
    if (found.length > 0) pick(found[0]!);
    else if (value.trim()) onNotFound?.(value.trim());
  };

  return (
    <div className="relative">
      <Input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        invalid={invalid}
        value={text}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setText(e.target.value);
          setIndex(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setIndex(Math.max(0, Math.min(items.length - 1, highlighted + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            void enter();
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          {items.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === highlighted}
              // Kutudan odak gitmeden önce seçilsin
              onMouseDown={(e) => {
                e.preventDefault();
                pick(item);
              }}
              onMouseEnter={() => setIndex(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === highlighted ? "bg-brand-50" : ""}`}
            >
              {render(item)}
            </li>
          ))}
          {items.length === 0 && (
            <li className="px-3 py-2 text-sm text-slate-500">{q.isFetching ? "Aranıyor…" : q.isError ? q.error.message : "Sonuç yok"}</li>
          )}
        </ul>
      )}
    </div>
  );
}
