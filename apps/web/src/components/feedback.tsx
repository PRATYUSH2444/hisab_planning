import { ApiError, fetchSignedReceiptUrl, isOfflineBlobKey, uploadReceiptOfflineAware } from "@hisab/api-client";
import { ArrowClockwiseIcon, CheckIcon, ReceiptIcon, XIcon } from "@phosphor-icons/react";
import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { cn } from "../lib/format";
import { compressReceiptForUpload } from "../lib/ocrClient";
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

let openSheetCount = 0;
let prevHtmlOverflow = "";
let prevBodyOverflow = "";
let prevBodyOverscroll = "";

export function Sheet({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  if (!open || typeof document === "undefined") return null;
  return (
    <OpenSheet onClose={onClose} label={label}>
      {children}
    </OpenSheet>
  );
}

function OpenSheet({ onClose, label, children }: { onClose: () => void; label: string; children: ReactNode }) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStartY = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (openSheetCount === 0) {
      prevHtmlOverflow = document.documentElement.style.overflow;
      prevBodyOverflow = document.body.style.overflow;
      prevBodyOverscroll = document.body.style.overscrollBehavior;
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
      document.body.style.overscrollBehavior = "none";
    }
    openSheetCount += 1;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      openSheetCount = Math.max(0, openSheetCount - 1);
      if (openSheetCount === 0) {
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.overflow = prevBodyOverflow;
        document.body.style.overscrollBehavior = prevBodyOverscroll;
      }
    };
  }, []);

  const beginDrag = (clientY: number) => {
    dragStartY.current = clientY;
    setDragging(true);
  };
  const moveDrag = (clientY: number) => {
    if (dragStartY.current === null) return;
    const delta = clientY - dragStartY.current;
    setDragY(delta > 0 ? delta : 0);
  };
  const endDrag = () => {
    if (dragStartY.current === null) return;
    const shouldClose = dragY > 85;
    dragStartY.current = null;
    setDragging(false);
    setDragY(0);
    if (shouldClose) onCloseRef.current();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center sm:p-4"
    >
      {/* Fullscreen blurred backdrop covering header, content & bottom nav */}
      <div
        aria-hidden="true"
        onClick={() => onCloseRef.current()}
        className="fixed inset-0 bg-black/75 backdrop-blur-md transition-opacity duration-200"
      />

      {/* Drawer container */}
      <div
        style={{
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragging ? "none" : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className="relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border border-line bg-canvas text-ink shadow-float sm:max-w-lg sm:rounded-[24px]"
      >
        {/* Drag-to-dismiss handle */}
        <div
          onTouchStart={(e) => beginDrag(e.touches[0]?.clientY ?? 0)}
          onTouchMove={(e) => moveDrag(e.touches[0]?.clientY ?? 0)}
          onTouchEnd={endDrag}
          onPointerDown={(e) => {
            if (e.pointerType === "mouse") beginDrag(e.clientY);
          }}
          onPointerMove={(e) => {
            if (e.pointerType === "mouse" && dragging) moveDrag(e.clientY);
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="flex shrink-0 cursor-grab touch-none items-center justify-center py-3 active:cursor-grabbing sm:hidden"
        >
          <span aria-hidden="true" className="h-1.5 w-11 rounded-full bg-line" />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-1 sm:p-6">
          {children}
        </div>
      </div>
    </div>,
    document.body,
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
              "flex-1 rounded-[14px] py-3 font-bold transition hover:opacity-90",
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

type GlobalToastPayload = {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
};
type ToastListener = (toast: GlobalToastPayload | null) => void;
const toastListeners = new Set<ToastListener>();
let toastSeq = 0;

export function showSnackbar(payload: {
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}) {
  const item: GlobalToastPayload = { ...payload, id: ++toastSeq };
  for (const fn of toastListeners) fn(item);
}

export function GlobalSnackbarHost() {
  const [toast, setToast] = useState<GlobalToastPayload | null>(null);
  useEffect(() => {
    const fn: ToastListener = (t) => setToast(t);
    toastListeners.add(fn);
    return () => {
      toastListeners.delete(fn);
    };
  }, []);
  return (
    <Snackbar
      open={Boolean(toast)}
      message={toast?.message ?? ""}
      undoLabel={toast?.undoLabel}
      onUndo={toast?.onUndo}
      actionLabel={toast?.actionLabel}
      onAction={toast?.onAction}
      durationMs={toast?.durationMs}
      onClose={() => setToast(null)}
    />
  );
}

export function Snackbar({
  open,
  message,
  undoLabel,
  onUndo,
  actionLabel,
  onAction,
  durationMs = 5000,
  onClose,
}: {
  open: boolean;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(onClose, durationMs);
    return () => clearTimeout(id);
  }, [open, message, durationMs, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[110] flex justify-center px-4 pointer-events-none"
    >
      <div className="pointer-events-auto flex w-full max-w-md items-center justify-between gap-2 rounded-[14px] border border-line bg-ink px-4 py-3 text-sm font-semibold text-canvas shadow-float">
        <span className="min-w-0 flex-1 leading-snug">{message}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          {onAction && actionLabel && (
            <button
              type="button"
              onClick={() => {
                onAction();
                onClose();
              }}
              className="min-h-11 shrink-0 whitespace-nowrap rounded-md border border-canvas/25 px-3 py-1.5 text-xs font-extrabold text-canvas transition hover:bg-canvas/10"
            >
              {actionLabel}
            </button>
          )}
          {onUndo && undoLabel && (
            <button
              type="button"
              onClick={() => {
                onUndo();
                onClose();
              }}
              className="min-h-11 shrink-0 whitespace-nowrap rounded-md bg-saffron-400 px-3 py-1.5 text-xs font-extrabold text-zinc-950 transition hover:opacity-90"
            >
              {undoLabel}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface OverflowAction {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export function OverflowMenu({
  open,
  onClose,
  title,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  actions: OverflowAction[];
}) {
  const normal = actions.filter((a) => !a.danger);
  const danger = actions.filter((a) => a.danger);

  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <div className="space-y-3">
        <p className="px-1 text-xs font-semibold uppercase tracking-[0.06em] text-muted">{title}</p>
        <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
          {normal.map((act) => (
            <button
              key={act.id}
              type="button"
              disabled={act.disabled}
              onClick={() => {
                onClose();
                act.onSelect();
              }}
              className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-ink transition hover:bg-canvas/70 disabled:opacity-45"
            >
              {act.icon && <span className="shrink-0 text-muted">{act.icon}</span>}
              <span className="truncate">{act.label}</span>
            </button>
          ))}
        </div>
        {danger.length > 0 && (
          <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-owe-300/40 bg-surface">
            {danger.map((act) => (
              <button
                key={act.id}
                type="button"
                disabled={act.disabled}
                onClick={() => {
                  onClose();
                  act.onSelect();
                }}
                className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-owe-600 transition hover:bg-owe-50 disabled:opacity-45"
              >
                {act.icon && <span className="shrink-0 text-owe-600">{act.icon}</span>}
                <span className="truncate">{act.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function MilestoneConfetti({ trigger }: { trigger: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const firedRef = useRef(false);

  useEffect(() => {
    if (!trigger || firedRef.current || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    firedRef.current = true;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ["#f59e0b", "#10b981", "#fafafa", "#fbbf24"];
    const pieces = Array.from({ length: 42 }, (_, i) => ({
      x: canvas.width * (0.2 + 0.6 * ((i * 19) % 100) / 100),
      y: canvas.height * 0.25,
      vx: (((i * 37) % 10) - 5) * 1.4,
      vy: -(((i * 13) % 7) + 4),
      size: 5 + (i % 5),
      color: colors[i % colors.length]!,
      alpha: 1,
    }));
    let raf = 0;
    const step = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let anyVisible = false;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.alpha -= 0.015;
        if (p.alpha <= 0) continue;
        anyVisible = true;
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size * 0.6);
      }
      if (anyVisible) raf = requestAnimationFrame(step);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [trigger]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[120]"
    />
  );
}

export function PaymentProofPicker({
  proofKey,
  onChange,
  disabled,
}: {
  proofKey: string | null;
  onChange: (key: string | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const compressed = await compressReceiptForUpload(file);
      const res = await uploadReceiptOfflineAware(compressed);
      onChange(res.r2Key);
    } catch {
      setError(t("errors.generic"));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        disabled={disabled || uploading}
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      {proofKey ? (
        <div className="flex items-center justify-between gap-2 rounded-card border border-owed-300/40 bg-owed-50/70 px-3 py-2 text-xs font-bold text-owed-700">
          <span className="flex items-center gap-1.5 truncate">
            <CheckIcon size={14} weight="bold" className="shrink-0" />
            <span className="truncate">{isOfflineBlobKey(proofKey) ? t("offline.photoSavedLocal") : t("settle.proofAttached")}</span>
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(null)}
            className="shrink-0 rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-bold text-muted hover:text-owe-600"
          >
            {t("settle.removeProof")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-card border border-dashed border-line bg-surface px-3 py-2.5 text-xs font-bold text-ink transition hover:border-ink/40 disabled:opacity-50"
        >
          <ReceiptIcon size={15} weight="duotone" className="text-saffron-400" />
          <span>{uploading ? t("common.loading") : t("settle.attachProof")}</span>
        </button>
      )}
      {error && <p className="text-xs font-semibold text-owe-600">{error}</p>}
    </div>
  );
}

export function ProofPreviewSheet({
  proofKey,
  onClose,
  title,
}: {
  proofKey: string | null;
  onClose: () => void;
  title?: string;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!proofKey || isOfflineBlobKey(proofKey)) {
      setUrl(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setUrl(null);
    void fetchSignedReceiptUrl(proofKey)
      .then((res) => {
        if (alive) setUrl(res.url);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [proofKey]);

  const label = title ?? t("friendsDetail.proofTitle");
  return (
    <Sheet open={Boolean(proofKey)} onClose={onClose} label={label}>
      <div className="space-y-3">
        <div className="flex items-center justify-between border-b border-line pb-2.5">
          <h3 className="text-base font-extrabold text-ink">{label}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink"
          >
            <XIcon size={16} weight="bold" />
          </button>
        </div>
        {loading ? (
          <div className="py-12 text-center text-xs font-medium text-muted">{t("common.loading")}</div>
        ) : url ? (
          <img
            src={url}
            alt={label}
            className="max-h-[65dvh] w-full rounded-card border border-line bg-canvas object-contain"
          />
        ) : (
          <p className="py-8 text-center text-xs text-muted">{t("errors.load")}</p>
        )}
      </div>
    </Sheet>
  );
}
