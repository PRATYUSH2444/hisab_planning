import type { ReactNode } from "react";
import type * as React from "react";
import { cn } from "../lib/format";
import { Avatar } from "./Avatar";

export function Button({
  variant = "primary",
  danger = false,
  icon,
  children,
  className,
  disabled,
  onClick,
  type = "button",
}: {
  variant?: "primary" | "secondary" | "ghost";
  danger?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-12 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-[14px] px-3 sm:px-4 text-sm font-bold transition duration-150 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:active:scale-100",
        variant === "primary" && "bg-ink text-canvas hover:opacity-90",
        variant === "secondary" && "border border-line bg-surface text-ink hover:border-ink/40",
        variant === "ghost" && (danger ? "text-owe-600 hover:bg-owe-50" : "text-ink hover:bg-surface"),
        className,
      )}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="truncate">{children}</span>
    </button>
  );
}

export function IconButton({
  ariaLabel,
  variant = "secondary",
  children,
  onClick,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onContextMenu,
  disabled,
  className,
}: {
  ariaLabel: string;
  variant?: "primary" | "secondary" | "ghost";
  children: ReactNode;
  onClick?: () => void;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
  onPointerLeave?: () => void;
  onPointerCancel?: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
      className={cn(
        "inline-flex size-12 min-h-12 min-w-12 shrink-0 items-center justify-center rounded-[14px] transition duration-150 ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:active:scale-100",
        variant === "primary" && "bg-ink text-canvas hover:opacity-90",
        variant === "secondary" && "border border-line bg-surface text-ink hover:border-ink/40",
        variant === "ghost" && "text-ink hover:bg-surface",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function HeroCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 overflow-hidden rounded-[20px] border border-line bg-surface p-4 shadow-card", className)}>
      {children}
    </div>
  );
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("text-[12px] font-semibold uppercase leading-4 tracking-[0.06em] text-muted", className)}>
      {children}
    </p>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded bg-canvas", className)} />;
}

export function MetaChip({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "amber" | "coral" | "teal";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold",
        tone === "neutral" && "border-line bg-canvas text-ink",
        tone === "amber" && "border-saffron-400/40 bg-saffron-100 text-saffron-700",
        tone === "coral" && "border-owe-300/40 bg-owe-50 text-owe-600",
        tone === "teal" && "border-owed-300/40 bg-owed-50 text-owed-700",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function ProgressBar({
  value,
  tone = "teal",
  className,
}: {
  value: number;
  tone?: "teal" | "amber" | "coral";
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-canvas", className)}>
      <div
        style={{ width: `${clamped}%` }}
        className={cn(
          "h-full rounded-full transition-all duration-200 ease-out motion-reduce:transition-none",
          tone === "teal" && "bg-owed-700",
          tone === "amber" && "bg-saffron-400",
          tone === "coral" && "bg-owe-600",
        )}
      />
    </div>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="grid w-full grid-flow-col auto-cols-fr rounded-[14px] border border-line bg-surface p-1"
    >
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex min-h-11 min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-[10px] px-1.5 text-xs font-bold transition duration-150",
              active ? "bg-ink text-canvas shadow-card" : "text-muted hover:text-ink",
            )}
          >
            <span className="truncate">{o.label}</span>
            {o.count !== undefined && (
              <span className={cn("num text-[11px]", active ? "text-canvas/80" : "text-muted")}>
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ListRow({
  avatarId,
  avatarName,
  leadingIcon,
  title,
  meta,
  right,
  onClick,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onContextMenu,
  ariaLabel,
  className,
}: {
  avatarId?: string;
  avatarName?: string;
  leadingIcon?: ReactNode;
  title: ReactNode;
  meta: ReactNode;
  right: ReactNode;
  onClick?: () => void;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
  onPointerLeave?: () => void;
  onPointerCancel?: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const inner = (
    <>
      {leadingIcon ? (
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-canvas text-ink">
          {leadingIcon}
        </span>
      ) : (
        <Avatar id={avatarId ?? ""} name={avatarName ?? ""} size="md" />
      )}
      <div className="min-w-0 flex-1 text-left">
        <p className="truncate text-[15px] font-semibold leading-[22px] text-ink">{title}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] font-medium leading-[18px] text-muted">
          {meta}
        </div>
      </div>
      <div className="shrink-0 text-right">{right}</div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onPointerCancel={onPointerCancel}
        onContextMenu={onContextMenu}
        aria-label={ariaLabel}
        className={cn("flex min-h-16 w-full items-center gap-3 px-4 py-3 transition hover:bg-canvas/60", className)}
      >
        {inner}
      </button>
    );
  }
  return (
    <div
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
      className={cn("flex min-h-16 items-center gap-3 px-4 py-3", className)}
    >
      {inner}
    </div>
  );
}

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

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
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

export function AmountField({
  id,
  label,
  symbol,
  value,
  onChange,
  inputMode = "numeric",
  autoFocus = false,
  placeholder = "0",
  compact = false,
  ariaLabel,
}: {
  id?: string;
  label?: string;
  symbol: string;
  value: string;
  onChange: (next: string) => void;
  inputMode?: "numeric" | "decimal";
  autoFocus?: boolean;
  placeholder?: string;
  compact?: boolean;
  ariaLabel?: string;
}) {
  return (
    <div className="min-w-0">
      {label && (
        <label htmlFor={id} className="mb-1 block text-[12px] font-semibold uppercase leading-4 tracking-[0.06em] text-muted">
          {label}
        </label>
      )}
      <div
        className={cn(
          "flex items-baseline gap-2 border-b border-line pb-1.5 focus-within:border-ink transition-colors",
          compact && "pb-1",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "num shrink-0 font-bold text-muted",
            compact ? "text-base" : "text-[28px] leading-[34px]",
          )}
        >
          {symbol}
        </span>
        <input
          id={id}
          type="text"
          inputMode={inputMode}
          autoFocus={autoFocus}
          aria-label={ariaLabel ?? label}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
          className={cn(
            "num min-w-0 w-full bg-transparent text-ink placeholder:text-muted/40 focus:outline-none",
            compact ? "min-h-11 text-lg font-bold" : "min-h-12 text-[40px] font-extrabold leading-[44px] tracking-tight",
          )}
        />
      </div>
    </div>
  );
}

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
