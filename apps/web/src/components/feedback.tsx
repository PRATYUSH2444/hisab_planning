import { ApiError } from "@hisab/api-client";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../lib/format";
import { LogoArcs } from "./Logo";

export class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[Hisab ErrorBoundary]", error, info);
  }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 text-center text-ink">
        <LogoArcs className="mb-4 size-12 text-ink" />
        <h1 className="text-xl font-extrabold">Something went wrong</h1>
        <p className="mt-1 max-w-xs text-sm text-muted">
          An unexpected view error occurred. Your saved ledger data is safe.
        </p>
        <button
          type="button"
          onClick={() => window.location.assign("/")}
          className="mt-5 inline-flex items-center gap-2 rounded-md bg-ink px-5 py-2.5 text-sm font-bold text-canvas"
        >
          <ArrowClockwiseIcon size={16} weight="bold" />
          Reload Hisab
        </button>
      </div>
    );
  }
}

export function useErrorText() {
  const { t, i18n } = useTranslation();
  return (error: unknown): string => {
    const key = error instanceof ApiError ? `errors.${error.code}` : "";
    return key && i18n.exists(key) ? t(key as "errors.generic") : t("errors.generic");
  };
}

export function ErrorNote({ error }: { error: unknown }) {
  const text = useErrorText();
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md border border-owe-300/60 bg-owe-50 px-3.5 py-2.5 text-sm font-medium text-owe-600">
      {text(error)}
    </p>
  );
}

export function Loading({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("common.loading")} className={cn("flex justify-center py-16", className)}>
      <span className="size-8 animate-spin rounded-full border-[3px] border-line border-t-ink" />
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  const text = useErrorText();
  const offline = error instanceof ApiError && error.code === "offline";
  return (
    <div role="alert" className="py-16 text-center">
      <p className="text-muted">{offline ? text(error) : t("errors.load")}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 inline-flex items-center gap-2 rounded-md border border-line bg-surface px-4 py-2 text-sm font-bold text-ink hover:border-ink/40"
      >
        <ArrowClockwiseIcon size={16} weight="bold" />
        {t("common.retry")}
      </button>
    </div>
  );
}

export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="mb-5 inline-flex size-20 items-center justify-center rounded-lg border border-line bg-surface">
        <LogoArcs className="size-12 text-muted" />
      </span>
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mt-1 max-w-xs text-muted">{text}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Sheet({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 mt-auto max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-lg border border-line bg-canvas p-0 text-ink shadow-float backdrop:bg-black/65 backdrop:backdrop-blur-[2px] sm:m-auto sm:max-w-lg sm:rounded-lg"
    >
      {open && (
        <div className="p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div aria-hidden="true" className="mx-auto mb-4 h-1 w-10 rounded-full bg-line sm:hidden" />
          {children}
        </div>
      )}
    </dialog>
  );
}

export function ConfirmSheet({
  open,
  title,
  onConfirm,
  onClose,
  confirmLabel,
  danger = true,
}: {
  open: boolean;
  title: string;
  onConfirm: () => void;
  onClose: () => void;
  confirmLabel?: string;
  danger?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <div className="space-y-4">
        <h3 className="text-lg font-extrabold">{title}</h3>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-md border border-line bg-surface py-3 font-bold text-ink hover:bg-canvas"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className={cn(
              "flex-1 rounded-md py-3 font-bold transition hover:opacity-90",
              danger ? "bg-owe-600 text-white" : "bg-ink text-canvas",
            )}
          >
            {confirmLabel ?? t("common.delete")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
