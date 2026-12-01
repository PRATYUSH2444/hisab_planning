import type { ReactNode } from "react";
import { cn } from "../lib/format";

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md border border-line bg-canvas p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex-1 rounded px-2 py-2 text-sm font-semibold transition",
            value === o.value ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-md border transition-colors",
        checked ? "border-ink bg-ink" : "border-line bg-canvas",
      )}
    >
      <span
        className={cn(
          "inline-block size-5 rounded-sm shadow transition-transform",
          checked ? "translate-x-[1.375rem] bg-canvas" : "translate-x-[0.2rem] bg-muted",
        )}
      />
    </button>
  );
}

export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 rounded-md border py-1.5 pl-1.5 pr-3.5 text-sm font-semibold transition",
        selected ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-ink hover:border-ink/40",
      )}
    >
      {children}
    </button>
  );
}

export const inputBase =
  "rounded-md border border-line bg-surface px-3.5 py-3 text-base text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-line";
export const inputClass = `${inputBase} w-full`;

export function Field({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block px-1 text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}
