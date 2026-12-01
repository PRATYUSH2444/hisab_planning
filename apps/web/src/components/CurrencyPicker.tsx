import { CURRENCY_CODES, DEFAULT_CURRENCY, currencyName, currencySymbol } from "@hisab/core";
import { CaretDownIcon, CheckIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../lib/format";
import { inputClass } from "./controls";

const SUGGESTED = [DEFAULT_CURRENCY, "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"];

export function CurrencyPicker({
  value,
  onChange,
  variant = "chip",
  label,
}: {
  value: string;
  onChange: (code: string) => void;
  variant?: "chip" | "row";
  label?: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");

  const all = useMemo(
    () =>
      CURRENCY_CODES.map((code) => ({
        code,
        name: currencyName(code, lang),
        english: currencyName(code, "en"),
        symbol: currencySymbol(code, lang),
      })),
    [lang],
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const suggested = SUGGESTED.map((c) => all.find((x) => x.code === c)!);
      return [...suggested, ...all.filter((x) => !SUGGESTED.includes(x.code))];
    }
    return all.filter((x) => x.code.toLowerCase().includes(q) || x.name.toLowerCase().includes(q) || x.english.toLowerCase().includes(q));
  }, [all, query]);

  useEffect(() => {
    const d = dialog.current;
    const reset = () => setQuery("");
    d?.addEventListener("close", reset);
    return () => d?.removeEventListener("close", reset);
  }, []);

  const pick = (code: string) => {
    onChange(code);
    dialog.current?.close();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        aria-label={`${t("expense.currency")}: ${currencyName(value, lang)}`}
        className={
          variant === "chip"
            ? "inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-sm font-bold text-ink hover:border-ink/40"
            : "flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
        }
      >
        {variant === "chip" ? (
          <>
            <span className="num">{currencySymbol(value, lang)}</span>
            {value}
            <CaretDownIcon size={14} weight="bold" className="text-muted" />
          </>
        ) : (
          <>
            <span className="font-semibold">{label}</span>
            <span className="flex items-center gap-1.5 text-muted">
              {value} · {currencyName(value, lang)}
              <CaretDownIcon size={14} weight="bold" />
            </span>
          </>
        )}
      </button>

      <dialog
        ref={dialog}
        aria-label={t("expense.currency")}
        className="m-0 mt-auto h-[85dvh] max-h-none w-full max-w-none rounded-t-lg border border-line bg-surface p-0 text-ink backdrop:bg-black/60 sm:m-auto sm:h-[70dvh] sm:max-w-md sm:rounded-lg"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 border-b border-line p-4">
            <div className="relative flex-1">
              <MagnifyingGlassIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("expense.searchCurrency")}
                className={cn(inputClass, "pl-10")}
              />
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label={t("common.close")}
              className="inline-flex size-10 items-center justify-center rounded-md text-muted hover:bg-line/60"
            >
              <XIcon size={20} weight="bold" />
            </button>
          </div>
          <ul className="flex-1 overflow-y-auto px-2 py-2">
            {list.map((c) => (
              <li key={c.code}>
                <button
                  type="button"
                  onClick={() => pick(c.code)}
                  className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-canvas"
                >
                  <span className="num inline-flex h-9 min-w-12 items-center justify-center rounded border border-line bg-canvas px-2 text-sm font-bold text-ink">
                    {c.symbol}
                  </span>
                  <span className="flex-1">
                    <span className="block font-semibold">{c.name}</span>
                    <span className="block text-xs text-muted">{c.code}</span>
                  </span>
                  {c.code === value && <CheckIcon size={20} weight="bold" className="text-ink" />}
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="px-3 py-8 text-center text-muted">{t("expense.noCurrency", { query })}</li>}
          </ul>
        </div>
      </dialog>
    </>
  );
}
