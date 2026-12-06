import {
  fetchSignedReceiptUrl,
  uploadReceipt,
  useAddCollectionContribution,
  useAddCollectionInvitees,
  useAddCollectionMember,
  useCloseCollection,
  useCollection,
  useCollections,
  useConfirmCollectionContribution,
  useCreateCollection,
  useCreateCollectionGroup,
  useDeleteCollection,
  useDeleteCollectionContribution,
  useDeleteCollectionInvitee,
  useDuplicateCollection,
  useRejectCollectionContribution,
  useRemindCollectionInvitees,
  useRemoveCollectionMember,
  useReopenCollection,
  useRestoreCollection,
  useRestoreCollectionContribution,
  useSettleCollectionLeftover,
  useShareCollectionLink,
  useThankCollectionContribution,
  useTrips,
  useUpdateCollection,
  useUpdateCollectionContribution,
  useUser,
} from "@hisab/api-client";
import {
  COLLECTION_MODES,
  COLLECTION_OCCASIONS,
  PAYMENT_METHODS,
  REMINDER_TONES,
  type Collection,
  type CollectionContribution,
  type CollectionMode,
  type CollectionOccasion,
  type PaymentMethod,
  type ReminderTone,
} from "@hisab/contracts";
import { formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  BankIcon,
  BellRingingIcon,
  CameraIcon,
  CaretDownIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  DeviceMobileIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  EyeSlashIcon,
  HeartIcon,
  LinkSimpleIcon,
  LockIcon,
  MoneyIcon,
  PencilSimpleIcon,
  PlusIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShareNetworkIcon,
  TrashIcon,
  UserPlusIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { Avatar } from "../components/Avatar";
import {
  Button,
  Field,
  IconButton,
  ListRow,
  MetaChip,
  ProgressBar,
  Segmented,
  SegmentedControl,
  Switch,
  inputClass,
} from "../components/controls";
import {
  ConfirmSheet,
  EmptyState,
  ErrorNote,
  LoadError,
  OverflowMenu,
  Sheet,
  showSnackbar,
  type OverflowAction,
} from "../components/feedback";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import {
  buildWhatsAppShareUrl,
  cn,
  formatRelativeClose,
  formatRowTime,
  methodsForCurrency,
} from "../lib/format";

const OCCASION_PRESETS: Record<CollectionOccasion, { emoji: string; defaultMode: CollectionMode }> = {
  birthday: { emoji: "🎂", defaultMode: "per_head" },
  gift: { emoji: "🎁", defaultMode: "per_head" },
  farewell: { emoji: "💐", defaultMode: "per_head" },
  trip: { emoji: "✈️", defaultMode: "per_head" },
  fest: { emoji: "🎉", defaultMode: "target_split" },
  shagun: { emoji: "🧧", defaultMode: "open" },
  flat: { emoji: "🏠", defaultMode: "per_head" },
  other: { emoji: "🎯", defaultMode: "per_head" },
};

function MethodChip({ method }: { method: PaymentMethod }) {
  const { t } = useTranslation();
  const IconComp =
    method === "upi" ? DeviceMobileIcon : method === "bank" ? BankIcon : MoneyIcon;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-semibold text-muted">
      <IconComp size={13} weight="regular" />
      <span>{t(`settle.methods.${method}`)}</span>
    </span>
  );
}

function CollectionSkeleton() {
  return (
    <div aria-busy="true" className="animate-pulse space-y-4">
      <div className="rounded-[20px] border border-line bg-surface p-4 space-y-3">
        <div className="h-4 w-40 rounded bg-canvas" />
        <div className="h-3 w-20 rounded bg-canvas" />
        <div className="h-10 w-32 rounded bg-canvas" />
        <div className="h-2 w-full rounded-full bg-canvas" />
        <div className="h-3 w-48 rounded bg-canvas" />
      </div>
      <div className="flex gap-2">
        <div className="h-12 flex-1 rounded-[14px] bg-surface" />
        <div className="size-12 rounded-[14px] bg-surface" />
        <div className="size-12 rounded-[14px] bg-surface" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="h-12 rounded-[14px] bg-surface" />
        <div className="h-12 rounded-[14px] bg-surface" />
      </div>
      <div className="h-11 w-full rounded-[14px] bg-surface" />
      <div className="rounded-[20px] border border-line bg-surface divide-y divide-line">
        {[0, 1, 2].map((k) => (
          <div key={k} className="flex items-center gap-3 px-4 py-3.5">
            <div className="size-10 rounded-md bg-canvas" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-32 rounded bg-canvas" />
              <div className="h-3 w-24 rounded bg-canvas" />
            </div>
            <div className="h-4 w-14 rounded bg-canvas" />
          </div>
        ))}
      </div>
    </div>
  );
}

function MilestoneConfetti({ trigger }: { trigger: boolean }) {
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

function ShareQrCardSheet({
  open,
  onClose,
  col,
  shareUrl,
  onGenerateShareUrl,
}: {
  open: boolean;
  onClose: () => void;
  col: Collection;
  shareUrl: string | null;
  onGenerateShareUrl: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qrWrapRef = useRef<HTMLDivElement | null>(null);
  const closeMeta = formatRelativeClose(col.deadline, i18n.language);

  const genRef = useRef(onGenerateShareUrl);
  genRef.current = onGenerateShareUrl;

  useEffect(() => {
    if (open && !shareUrl) genRef.current();
  }, [open, shareUrl]);

  const handleDownloadCard = () => {
    if (!shareUrl || !qrWrapRef.current) return;
    const svgEl = qrWrapRef.current.querySelector("svg");
    if (!svgEl) return;
    const svgData = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 720;
      canvas.height = 880;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#09090b";
      ctx.fillRect(0, 0, 720, 880);
      ctx.strokeStyle = "#27272a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(28, 28, 664, 824, 32);
      ctx.fillStyle = "#111114";
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#f59e0b";
      ctx.font = "bold 26px sans-serif";
      ctx.fillText("hisab.", 64, 92);

      ctx.fillStyle = "#fafafa";
      ctx.font = "bold 40px sans-serif";
      ctx.fillText(`${col.emoji} ${col.title}`.slice(0, 28), 64, 165);

      const subtitle = col.perHeadAmount
        ? `${formatMoney(col.perHeadAmount, col.currency, i18n.language)} per head`
        : col.targetAmount
          ? `Goal ${formatMoney(col.targetAmount, col.currency, i18n.language)}`
          : "Any amount welcome";
      ctx.fillStyle = "#a1a1aa";
      ctx.font = "600 24px sans-serif";
      ctx.fillText(subtitle + (closeMeta ? ` · ${closeMeta.label}` : ""), 64, 212);

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(180, 260, 360, 360, 24);
      ctx.fill();
      ctx.drawImage(img, 200, 280, 320, 320);

      if (col.ownerUpiId) {
        ctx.fillStyle = "#fafafa";
        ctx.font = "600 22px monospace";
        ctx.textAlign = "center";
        ctx.fillText(col.ownerUpiId, 360, 680);
      }
      ctx.fillStyle = "#a1a1aa";
      ctx.font = "500 20px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`Scan QR or open link · Hosted by ${col.ownerName}`, 360, 760);

      const outUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = outUrl;
      a.download = `${col.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-card.png`;
      a.click();
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.collections.shareCardTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.collections.shareCardTitle")}</h2>
          <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={onClose}>
            <XIcon size={20} weight="regular" />
          </IconButton>
        </div>

        <div className="rounded-[20px] border border-line bg-surface p-5 text-center space-y-3">
          <p className="text-sm font-bold text-ink">
            {col.emoji} {col.title}
          </p>
          <p className="text-xs text-muted">
            {col.perHeadAmount
              ? t("finalSpec.collections.fixedPerHeadHint", {
                  amount: formatMoney(col.perHeadAmount, col.currency, i18n.language),
                })
              : col.targetAmount
                ? formatMoney(col.targetAmount, col.currency, i18n.language)
                : t("finalSpec.collections.anyAmountChip")}
            {closeMeta ? ` · ${closeMeta.label}` : ""}
          </p>
          {shareUrl ? (
            <div ref={qrWrapRef} className="mx-auto inline-flex rounded-[14px] bg-white p-3">
              <QRCodeSVG value={shareUrl} size={180} />
            </div>
          ) : (
            <div className="mx-auto flex size-48 items-center justify-center rounded-[14px] bg-canvas text-xs text-muted">
              {t("common.loading")}
            </div>
          )}
          {col.ownerUpiId && (
            <p className="font-mono text-xs font-semibold text-ink">{col.ownerUpiId}</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            disabled={!shareUrl}
            onClick={handleDownloadCard}
            icon={<DownloadSimpleIcon size={20} weight="regular" />}
          >
            {t("finalSpec.collections.downloadCard")}
          </Button>
          <Button
            variant="primary"
            disabled={!shareUrl}
            onClick={() => {
              if (!shareUrl) return;
              const txt = `${col.emoji} Chip in for *${col.title}*${
                col.perHeadAmount ? ` (${formatMoney(col.perHeadAmount, col.currency, i18n.language)} each)` : ""
              }${closeMeta ? ` · ${closeMeta.label}` : ""}:\n${shareUrl}`;
              window.open(buildWhatsAppShareUrl(txt), "_blank", "noopener,noreferrer");
            }}
            icon={<ShareNetworkIcon size={20} weight="regular" />}
          >
            {t("finalSpec.collections.shareWhatsApp")}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

export function Collections() {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const navigate = useNavigate();
  const cols = useCollections();
  const trips = useTrips();
  const create = useCreateCollection();
  const [newOpen, setNewOpen] = useState(false);

  const [occasion, setOccasion] = useState<CollectionOccasion>("birthday");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<CollectionMode>("per_head");
  const [currency, setCurrency] = useState(me.currency);
  const [amountText, setAmountText] = useState("");
  const [startDate, setStartDate] = useState("");
  const [deadline, setDeadline] = useState("");
  const [surprise, setSurprise] = useState(false);
  const [tripId, setTripId] = useState("");
  const [inviteeInput, setInviteeInput] = useState("");
  const [inviteesList, setInviteesList] = useState<{ name: string }[]>([]);

  const parsedAmt = parseAmount(amountText, currency);

  const pickOccasion = (occ: CollectionOccasion) => {
    setOccasion(occ);
    setMode(OCCASION_PRESETS[occ].defaultMode);
  };

  const addInviteeChip = () => {
    const clean = inviteeInput.trim();
    if (!clean) return;
    if (!inviteesList.some((x) => x.name.toLowerCase() === clean.toLowerCase())) {
      setInviteesList((prev) => [...prev, { name: clean }]);
    }
    setInviteeInput("");
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const extraInv = inviteeInput.trim() ? [{ name: inviteeInput.trim() }] : [];
    const allInvitees = [...inviteesList, ...extraInv];
    create.mutate(
      {
        title: title.trim(),
        description: description.trim() || null,
        occasion,
        emoji: OCCASION_PRESETS[occasion].emoji,
        mode,
        currency,
        perHeadAmount: mode === "per_head" ? parsedAmt : null,
        targetAmount: mode === "target_split" ? parsedAmt : null,
        startDate: startDate || null,
        deadline: deadline || null,
        surprise,
        tripId: tripId || null,
        invitees: allInvitees.length > 0 ? allInvitees : undefined,
      },
      {
        onSuccess: (res) => {
          setNewOpen(false);
          setTitle("");
          setDescription("");
          setAmountText("");
          setStartDate("");
          setDeadline("");
          setSurprise(false);
          setTripId("");
          setInviteesList([]);
          setInviteeInput("");
          navigate(`/collections/${res.collection.id}`);
        },
      },
    );
  };

  return (
    <Screen back="/">
      <Card className="mb-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-[22px] font-bold leading-7 tracking-tight text-ink">
              {t("finalSpec.collections.title")}
            </h1>
            <p className="mt-0.5 text-[13px] font-medium text-muted">{t("finalSpec.collections.subtitle")}</p>
          </div>
          <Button
            variant="primary"
            onClick={() => setNewOpen(true)}
            icon={<PlusIcon size={20} weight="regular" />}
          >
            {t("finalSpec.collections.newBtn")}
          </Button>
        </div>
      </Card>

      {cols.isPending && !cols.data && <CollectionSkeleton />}
      {cols.isError && !cols.data && <LoadError error={cols.error} onRetry={() => void cols.refetch()} />}

      {cols.data && cols.data.length === 0 && (
        <EmptyState
          title={t("finalSpec.collections.title")}
          text={t("finalSpec.collections.empty")}
          action={
            <Button variant="primary" onClick={() => setNewOpen(true)} icon={<PlusIcon size={20} weight="regular" />}>
              {t("finalSpec.collections.newBtn")}
            </Button>
          }
        />
      )}

      {(cols.data ?? []).length > 0 && (
        <div className="space-y-3">
          {(cols.data ?? []).map((col) => {
            const pot = col.collectedMinor - col.spentMinor;
            const paidCount = col.contributions.filter((c) => !c.isSpend && c.status === "confirmed").length;
            const closeMeta = formatRelativeClose(col.deadline, i18n.language);
            const expectedTotal =
              col.targetAmount ??
              (col.mode === "per_head" && col.perHeadAmount && col.invitees.length > 0
                ? col.perHeadAmount * col.invitees.length
                : null);
            const pct = expectedTotal ? Math.min(100, Math.round((col.collectedMinor / expectedTotal) * 100)) : null;

            return (
              <Link key={col.id} to={`/collections/${col.id}`} className="block">
                <Card className="p-4 transition hover:border-ink/40">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span aria-hidden="true" className="text-lg leading-none">{col.emoji}</span>
                        <p className="truncate text-[15px] font-bold text-ink">{col.title}</p>
                        {col.status === "closed" && (
                          <MetaChip tone="neutral">{t("finalSpec.collections.closedBadge")}</MetaChip>
                        )}
                      </div>
                      <p className="text-[13px] font-medium text-muted">
                        {paidCount} {t("finalSpec.collections.tabContributors").toLowerCase()}
                        {col.perHeadAmount ? ` · ${formatMoney(col.perHeadAmount, col.currency, i18n.language)} / head` : ""}
                        {closeMeta ? ` · ${closeMeta.label}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="num text-base font-extrabold text-owed-700">
                        {formatMoney(pot, col.currency, i18n.language)}
                      </p>
                      <p className="text-[11px] font-medium text-muted">{t("finalSpec.collections.leftInPot")}</p>
                    </div>
                  </div>
                  {pct !== null && (
                    <ProgressBar
                      value={pct}
                      tone={closeMeta?.urgency === "soon" ? "amber" : "teal"}
                      className="mt-3"
                    />
                  )}
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      <Sheet open={newOpen} onClose={() => setNewOpen(false)} label={t("finalSpec.collections.newBtn")}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.newBtn")}</h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setNewOpen(false)}>
              <XIcon size={20} weight="regular" />
            </IconButton>
          </div>

          <div>
            <p className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted">
              {t("finalSpec.collections.occasionLabel")}
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {COLLECTION_OCCASIONS.map((occ) => {
                const active = occasion === occ;
                return (
                  <button
                    key={occ}
                    type="button"
                    onClick={() => pickOccasion(occ)}
                    className={cn(
                      "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-bold transition",
                      active ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-ink hover:border-ink/40",
                    )}
                  >
                    <span>{OCCASION_PRESETS[occ].emoji}</span>
                    <span>{t(`finalSpec.collections.occasions.${occ}`)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <Field label={t("finalSpec.collections.titleLabel")} htmlFor="col-title">
            <input
              id="col-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("finalSpec.collections.titlePlaceholder")}
              className={inputClass}
            />
          </Field>

          <Field label={t("finalSpec.collections.descriptionLabel")} htmlFor="col-desc">
            <input
              id="col-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("finalSpec.collections.descriptionPlaceholder")}
              className={inputClass}
            />
          </Field>

          <Segmented
            label={t("finalSpec.collections.modeLabel")}
            value={mode}
            onChange={setMode}
            options={COLLECTION_MODES.map((m) => ({
              value: m,
              label:
                m === "per_head"
                  ? t("finalSpec.collections.modePerHead")
                  : m === "target_split"
                    ? t("finalSpec.collections.modeTargetSplit")
                    : t("finalSpec.collections.modeOpen"),
            }))}
          />

          {mode !== "open" && (
            <div className="flex items-center gap-2">
              <CurrencyPicker value={currency} onChange={setCurrency} />
              <input
                inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
                value={amountText}
                onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={
                  mode === "per_head"
                    ? t("finalSpec.collections.perHeadAmount")
                    : t("finalSpec.collections.targetAmount")
                }
                className={inputClass}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <Field label={t("finalSpec.collections.startDate")} htmlFor="col-start">
              <input id="col-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("finalSpec.collections.endDate")} htmlFor="col-deadline">
              <input id="col-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputClass} />
            </Field>
          </div>

          <Field label={t("finalSpec.collections.addInviteeTitle")} htmlFor="col-invitees">
            <div className="flex gap-2">
              <input
                id="col-invitees"
                value={inviteeInput}
                onChange={(e) => setInviteeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addInviteeChip();
                  }
                }}
                placeholder={t("finalSpec.collections.inviteeNamePlaceholder")}
                className={inputClass}
              />
              <Button variant="secondary" onClick={addInviteeChip} icon={<PlusIcon size={20} weight="regular" />}>
                {t("finalSpec.collections.addInviteeBtn")}
              </Button>
            </div>
            {inviteesList.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {inviteesList.map((inv, idx) => (
                  <span key={`${inv.name}-${idx}`} className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-xs font-semibold text-ink">
                    {inv.name}
                    <button
                      type="button"
                      onClick={() => setInviteesList((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${inv.name}`}
                      className="text-muted hover:text-ink"
                    >
                      <XIcon size={12} weight="bold" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </Field>

          <div className="flex items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">🤫 {t("finalSpec.collections.surpriseLabel")}</p>
              <p className="text-xs text-muted">{t("finalSpec.collections.surpriseHint")}</p>
            </div>
            <Switch checked={surprise} onChange={setSurprise} label={t("finalSpec.collections.surpriseLabel")} />
          </div>

          {(trips.data ?? []).length > 0 && (
            <Field label={t("finalSpec.collections.linkGroup")} htmlFor="col-trip">
              <select id="col-trip" value={tripId} onChange={(e) => setTripId(e.target.value)} className={inputClass}>
                <option value="">{t("finalSpec.collections.noGroup")}</option>
                {(trips.data ?? []).map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <ErrorNote error={create.error} />
          <PrimaryButton type="submit" disabled={!title.trim() || create.isPending}>
            {t("finalSpec.collections.newBtn")}
          </PrimaryButton>
        </form>
      </Sheet>
    </Screen>
  );
}

export function CollectionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const colQuery = useCollection(id);
  const trips = useTrips();

  const shareLink = useShareCollectionLink();
  const addEntry = useAddCollectionContribution(id ?? "");
  const editEntry = useUpdateCollectionContribution(id ?? "");
  const confirmEntry = useConfirmCollectionContribution(id ?? "");
  const rejectEntry = useRejectCollectionContribution(id ?? "");
  const delEntry = useDeleteCollectionContribution(id ?? "");
  const restoreEntry = useRestoreCollectionContribution(id ?? "");
  const thankEntry = useThankCollectionContribution(id ?? "");
  const addInvitees = useAddCollectionInvitees(id ?? "");
  const delInvitee = useDeleteCollectionInvitee(id ?? "");
  const remindInvitees = useRemindCollectionInvitees(id ?? "");
  const closePot = useCloseCollection(id ?? "");
  const reopenPot = useReopenCollection(id ?? "");
  const dupPot = useDuplicateCollection();
  const updateCol = useUpdateCollection(id ?? "");
  const deleteCol = useDeleteCollection();
  const restoreCol = useRestoreCollection();
  const createGroup = useCreateCollectionGroup();
  const settleLeftover = useSettleCollectionLeftover(id ?? "");
  const addMember = useAddCollectionMember(id ?? "");
  const removeMember = useRemoveCollectionMember(id ?? "");

  const [isOnline, setIsOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [wrapUpOpen, setWrapUpOpen] = useState(true);

  const [filterTab, setFilterTab] = useState<"all" | "paid" | "pending" | "spent">("all");
  const [entryMode, setEntryMode] = useState<"cash" | "spend" | null>(null);
  const [entryName, setEntryName] = useState("");
  const [entryAmt, setEntryAmt] = useState("");
  const [entryNote, setEntryNote] = useState("");
  const [entryMethod, setEntryMethod] = useState<PaymentMethod>("cash");
  const [entryInviteeId, setEntryInviteeId] = useState<string | null>(null);
  const [entryReceiptKey, setEntryReceiptKey] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  const [selectedEntry, setSelectedEntry] = useState<CollectionContribution | null>(null);
  const [selectedReceiptUrl, setSelectedReceiptUrl] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState(false);
  const [editEntryName, setEditEntryName] = useState("");
  const [editEntryAmt, setEditEntryAmt] = useState("");
  const [editEntryNote, setEditEntryNote] = useState("");

  const [addPersonName, setAddPersonName] = useState("");
  const [addPersonPhone, setAddPersonPhone] = useState("");
  const [remindOpen, setRemindOpen] = useState(false);
  const [remindTone, setRemindTone] = useState<ReminderTone>("polite");
  const [remindTargetIds, setRemindTargetIds] = useState<string[] | undefined>(undefined);
  const [preparedReminders, setPreparedReminders] = useState<{ inviteeId: string; name: string; text: string; whatsappUrl: string }[]>([]);

  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editOccasion, setEditOccasion] = useState<CollectionOccasion>("other");
  const [editStartDate, setEditStartDate] = useState("");
  const [editDeadline, setEditDeadline] = useState("");
  const [editSurprise, setEditSurprise] = useState(false);
  const [editTripId, setEditTripId] = useState("");

  const [leftoverOpen, setLeftoverOpen] = useState(false);
  const [treasurerOpen, setTreasurerOpen] = useState(false);
  const [treasurerEmail, setTreasurerEmail] = useState("");

  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDeleteEntryOpen, setConfirmDeleteEntryOpen] = useState(false);

  useEffect(() => {
    setSelectedReceiptUrl(null);
    if (selectedEntry?.receiptKey) {
      void fetchSignedReceiptUrl(selectedEntry.receiptKey)
        .then((res) => setSelectedReceiptUrl(res.url))
        .catch(() => setSelectedReceiptUrl(null));
    }
  }, [selectedEntry]);

  const col = colQuery.data;

  useEffect(() => {
    if (!col) return;
    if (col.publicTokenUrl) {
      setShareUrl(`${window.location.origin}${col.publicTokenUrl}`);
    } else {
      setShareUrl(null);
    }
  }, [col?.id, col?.publicTokenUrl]);

  const effectiveShareUrl =
    shareUrl ?? (col?.publicTokenUrl ? `${window.location.origin}${col.publicTokenUrl}` : null);

  const ensureShareUrl = (cb?: (url: string) => void) => {
    if (effectiveShareUrl) {
      cb?.(effectiveShareUrl);
      return;
    }
    if (!col || shareLink.isPending) return;
    shareLink.mutate(col.id, {
      onSuccess: (res) => {
        const full = `${window.location.origin}${res.url}`;
        setShareUrl(full);
        cb?.(full);
      },
    });
  };

  const handleCopyLink = () => {
    ensureShareUrl(async (full) => {
      await navigator.clipboard?.writeText(full).catch(() => {});
      setCopiedLink(true);
      showSnackbar({ message: t("finalSpec.collections.linkCopied") });
      setTimeout(() => setCopiedLink(false), 1800);
    });
  };

  const handleWhatsAppPrimary = () => {
    if (!col) return;
    ensureShareUrl((full) => {
      const closeMeta = formatRelativeClose(col.deadline, i18n.language);
      const amt = col.perHeadAmount
        ? ` (${formatMoney(col.perHeadAmount, col.currency, i18n.language)} each)`
        : col.targetAmount
          ? ` (Goal: ${formatMoney(col.targetAmount, col.currency, i18n.language)})`
          : "";
      const txt = `${col.emoji} Chip in for *${col.title}*${amt}${closeMeta ? ` · ${closeMeta.label}` : ""}:\n${full}`;
      window.open(buildWhatsAppShareUrl(txt), "_blank", "noopener,noreferrer");
    });
  };

  const handleExportCsv = () => {
    if (!col) return;
    const header = "Date,Type,Name,Amount,Method,Status,Note";
    const lines = col.contributions.map((c) =>
      [
        new Date(c.createdAt).toISOString().slice(0, 10),
        c.isSpend ? "SPEND" : "CONTRIBUTION",
        `"${c.contributorName.replace(/"/g, '""')}"`,
        (c.amount / 10 ** minorDigits(col.currency)).toFixed(minorDigits(col.currency)),
        c.method,
        c.status,
        `"${(c.note ?? "").replace(/"/g, '""')}"`,
      ].join(","),
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${col.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const visibleEntries = useMemo(() => {
    if (!col) return [];
    return col.contributions.filter((c) => {
      if (filterTab === "paid") return !c.isSpend && c.status !== "pending";
      if (filterTab === "spent") return c.isSpend;
      return true;
    });
  }, [col, filterTab]);

  if (colQuery.isPending) {
    return (
      <Screen back="/collections" detailTitle={t("finalSpec.collections.title")}>
        <CollectionSkeleton />
      </Screen>
    );
  }
  if (colQuery.isError || !col) {
    return (
      <Screen back="/collections" detailTitle={t("finalSpec.collections.title")}>
        <LoadError error={colQuery.error} onRetry={() => void colQuery.refetch()} />
      </Screen>
    );
  }

  const canManage = col.canManage !== false;
  const isOrganiser = col.role !== "treasurer" && canManage;
  const potMinor = col.collectedMinor - col.spentMinor;
  const overSpentMinor = Math.max(0, col.spentMinor - col.collectedMinor);
  const closeMeta = formatRelativeClose(col.deadline, i18n.language);
  const surpriseHidden = col.surprise && !canManage;

  const paidEntries = col.contributions.filter((c) => !c.isSpend && c.status !== "pending");
  const pendingClaims = col.contributions.filter((c) => !c.isSpend && c.status === "pending");
  const spentEntries = col.contributions.filter((c) => c.isSpend);
  const unpaidInvitees = col.invitees.filter((inv) => inv.status !== "paid");
  const paidInviteeCount = col.invitees.filter((inv) => inv.status === "paid").length;
  const pendingTotalCount = unpaidInvitees.length + pendingClaims.length;

  const expectedMinor =
    col.targetAmount ??
    (col.mode === "per_head" && col.perHeadAmount && col.invitees.length > 0
      ? col.perHeadAmount * col.invitees.length
      : null);
  const progressPct = expectedMinor ? Math.min(100, Math.round((col.collectedMinor / expectedMinor) * 100)) : null;
  const targetReached = Boolean(expectedMinor && col.collectedMinor >= expectedMinor && !surpriseHidden);
  const canReopen = Boolean(
    isOrganiser && col.status === "closed" && col.reopenUntil && col.reopenUntil > Date.now(),
  );

  const availMethods: readonly PaymentMethod[] = methodsForCurrency(col.currency).includes("cash")
    ? (["cash", ...PAYMENT_METHODS.filter((m) => m !== "cash")] as const)
    : PAYMENT_METHODS;

  const roleChipLabel =
    col.role === "treasurer"
      ? t("finalSpec.collections.treasurerChip")
      : canManage
        ? t("finalSpec.collections.organiserChip")
        : t("finalSpec.collections.contributorChip");

  const overflowActions: OverflowAction[] = [
    ...(isOrganiser
      ? [
          {
            id: "edit",
            label: t("finalSpec.collections.editDetails"),
            icon: <PencilSimpleIcon size={20} weight="regular" />,
            onSelect: () => {
              setEditTitle(col.title);
              setEditDesc(col.description ?? "");
              setEditOccasion(col.occasion ?? "other");
              setEditStartDate(col.startDate ?? "");
              setEditDeadline(col.deadline ?? "");
              setEditSurprise(Boolean(col.surprise));
              setEditTripId(col.tripId ?? "");
              setEditOpen(true);
            },
          },
        ]
      : []),
    {
      id: "csv",
      label: t("finalSpec.collections.exportCsv"),
      icon: <DownloadSimpleIcon size={20} weight="regular" />,
      onSelect: handleExportCsv,
    },
    ...(canManage
      ? [
          {
            id: "qr",
            label: t("finalSpec.collections.shareCardTitle"),
            icon: <QrCodeIcon size={20} weight="regular" />,
            onSelect: () => setQrOpen(true),
          },
        ]
      : []),
    ...(isOrganiser
      ? [
          {
            id: "dup",
            label: t("finalSpec.collections.duplicateBtn"),
            icon: <CopyIcon size={20} weight="regular" />,
            onSelect: () =>
              dupPot.mutate(col.id, {
                onSuccess: (res) => navigate(`/collections/${res.id}`),
              }),
          },
          {
            id: "treasurer",
            label: t("finalSpec.collections.treasurerSection"),
            icon: <UserPlusIcon size={20} weight="regular" />,
            onSelect: () => setTreasurerOpen(true),
          },
          {
            id: "delete",
            label: t("finalSpec.collections.deletePot"),
            icon: <TrashIcon size={20} weight="regular" />,
            danger: true,
            onSelect: () => setConfirmDeleteOpen(true),
          },
        ]
      : []),
  ];

  const openEntryDetail = (entry: CollectionContribution) => {
    setSelectedEntry(entry);
    setEditingEntry(false);
    setEditEntryName(entry.contributorName);
    setEditEntryAmt(String(entry.amount / 10 ** minorDigits(col.currency)));
    setEditEntryNote(entry.note ?? "");
  };

  const openRemindSheet = (ids?: string[]) => {
    setRemindTargetIds(ids);
    setPreparedReminders([]);
    setRemindOpen(true);
  };

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAmount(entryAmt, col.currency);
    if (!parsed || !entryName.trim() || !entryMode) return;
    addEntry.mutate(
      {
        contributorName: entryName.trim(),
        amount: parsed,
        method: entryMethod,
        note: entryNote.trim() || null,
        receiptKey: entryMode === "spend" ? entryReceiptKey : null,
        inviteeId: entryInviteeId,
        isSpend: entryMode === "spend",
      },
      {
        onSuccess: () => {
          setEntryMode(null);
          setEntryName("");
          setEntryAmt("");
          setEntryNote("");
          setEntryInviteeId(null);
          setEntryReceiptKey(null);
          showSnackbar({ message: t("finalSpec.collections.entryAddedAnnouncement") });
        },
      },
    );
  };

  const actionError =
    shareLink.error ??
    confirmEntry.error ??
    rejectEntry.error ??
    closePot.error ??
    reopenPot.error ??
    delEntry.error ??
    deleteCol.error ??
    createGroup.error ??
    remindInvitees.error ??
    settleLeftover.error;

  return (
    <Screen
      back="/collections"
      detailTitle={col.title}
      headerRight={
        <IconButton
          ariaLabel={t("finalSpec.collections.moreActions")}
          variant="ghost"
          onClick={() => setMoreOpen(true)}
          className="-mr-2"
        >
          <DotsThreeIcon size={24} weight="regular" />
        </IconButton>
      }
    >
      <MilestoneConfetti trigger={targetReached} />

      <div className="space-y-4">
        {!isOnline && (
          <div role="status" className="rounded-[14px] border border-saffron-400/40 bg-saffron-100 px-3.5 py-2.5 text-xs font-bold text-saffron-700">
            {t("finalSpec.collections.offlineBanner")}
          </div>
        )}

        {/* 4.2 Pot Hero Card */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-muted">
              <span aria-hidden="true" className="text-base leading-none">{col.emoji}</span>
              <span className="truncate">{t(`finalSpec.collections.occasions.${col.occasion}`)}</span>
              <span>·</span>
              <span className="truncate text-ink">{roleChipLabel}</span>
            </div>
            {targetReached && (
              <MetaChip tone="teal">{t("finalSpec.collections.targetReachedChip")}</MetaChip>
            )}
          </div>

          {surpriseHidden ? (
            <div className="rounded-[14px] border border-line bg-canvas p-4 text-center space-y-1">
              <EyeSlashIcon size={24} weight="regular" className="mx-auto text-muted" />
              <p className="text-sm font-bold text-ink">{t("finalSpec.collections.surpriseActive")}</p>
              {(col.viewerPaidMinor ?? 0) > 0 && (
                <p className="text-xs font-semibold text-owed-700">
                  {t("finalSpec.collections.yourContribution", {
                    amount: formatMoney(col.viewerPaidMinor!, col.currency, i18n.language),
                  })}
                </p>
              )}
            </div>
          ) : (
            <>
              <div>
                <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">
                  {col.status === "closed"
                    ? t("finalSpec.collections.closedBanner", {
                        spent: formatMoney(col.spentMinor, col.currency, i18n.language),
                        left: formatMoney(Math.max(0, potMinor), col.currency, i18n.language),
                      })
                    : t("finalSpec.collections.inThePot")}
                </p>
                <p
                  className={cn(
                    "num mt-0.5 text-[40px] font-extrabold leading-[44px] tracking-tight",
                    overSpentMinor > 0 ? "text-owe-600" : "text-ink",
                  )}
                >
                  {formatMoney(potMinor, col.currency, i18n.language)}
                </p>
              </div>

              {progressPct !== null && expectedMinor !== null ? (
                <div className="space-y-1.5">
                  <ProgressBar
                    value={progressPct}
                    tone={overSpentMinor > 0 ? "coral" : closeMeta?.urgency === "soon" ? "amber" : "teal"}
                  />
                  <p className="text-[13px] font-medium text-muted">
                    {col.mode === "per_head" && col.invitees.length > 0 && col.perHeadAmount
                      ? t("finalSpec.collections.progressOfExpected", {
                          paid: String(paidInviteeCount || paidEntries.length),
                          total: String(col.invitees.length),
                          remaining: formatMoney(
                            Math.max(0, expectedMinor - col.collectedMinor),
                            col.currency,
                            i18n.language,
                          ),
                        })
                      : t("finalSpec.collections.progressOfTarget", {
                          collected: formatMoney(col.collectedMinor, col.currency, i18n.language),
                          target: formatMoney(expectedMinor, col.currency, i18n.language),
                        })}
                  </p>
                </div>
              ) : (
                <p className="text-[13px] font-medium text-muted">
                  {t("finalSpec.collections.openContributorsSummary", { count: paidEntries.length })}
                </p>
              )}

              {/* Single secondary line: neutral by default, coral only when over-spent */}
              <div className="flex flex-wrap items-center gap-x-2 text-[13px] font-medium text-muted">
                <span>
                  {t("finalSpec.collections.heroSummaryLine", {
                    collected: formatMoney(col.collectedMinor, col.currency, i18n.language),
                    spent: formatMoney(col.spentMinor, col.currency, i18n.language),
                  })}
                </span>
                {overSpentMinor > 0 && (
                  <span className="font-bold text-owe-600">
                    · {t("finalSpec.collections.overSpentBadge", {
                      amount: formatMoney(overSpentMinor, col.currency, i18n.language),
                    })}
                  </span>
                )}
              </div>
            </>
          )}

          {/* Single row of equal-height meta chips */}
          <div className="flex gap-2 overflow-x-auto pb-0.5 no-scrollbar">
            <MetaChip>
              {col.mode === "per_head" && col.perHeadAmount
                ? t("finalSpec.collections.fixedPerHeadHint", {
                    amount: formatMoney(col.perHeadAmount, col.currency, i18n.language),
                  })
                : col.mode === "target_split" && col.targetAmount
                  ? formatMoney(col.targetAmount, col.currency, i18n.language)
                  : t("finalSpec.collections.anyAmountChip")}
            </MetaChip>
            {closeMeta && (
              <MetaChip tone={closeMeta.urgency === "overdue" ? "coral" : closeMeta.urgency === "soon" ? "amber" : "neutral"}>
                {closeMeta.label}
              </MetaChip>
            )}
            {col.surprise && <MetaChip tone="amber">🤫 {t("finalSpec.collections.surpriseChip")}</MetaChip>}
            {col.tripId && (
              <Link to={`/trips/${col.tripId}`}>
                <MetaChip tone="neutral">
                  <UsersThreeIcon size={14} weight="regular" />
                  <span>{col.tripName || t("finalSpec.collections.openGroupBtn")}</span>
                </MetaChip>
              </Link>
            )}
          </div>

          {col.description && <p className="text-[13px] font-medium text-muted">{col.description}</p>}
        </Card>

        {/* 4.3 Strict 2-row Action Zone */}
        {canManage && col.status === "open" && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                className="flex-1"
                disabled={shareLink.isPending}
                onClick={handleWhatsAppPrimary}
                icon={<ShareNetworkIcon size={20} weight="regular" />}
              >
                {t("finalSpec.collections.shareWhatsApp")}
              </Button>
              <IconButton
                ariaLabel={t("finalSpec.collections.shareLink")}
                disabled={shareLink.isPending}
                onClick={handleCopyLink}
              >
                {copiedLink ? <CheckIcon size={20} weight="regular" /> : <LinkSimpleIcon size={20} weight="regular" />}
              </IconButton>
              <IconButton
                ariaLabel={t("finalSpec.collections.shareCardTitle")}
                disabled={shareLink.isPending}
                onClick={() => setQrOpen(true)}
              >
                <QrCodeIcon size={20} weight="regular" />
              </IconButton>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setEntryMode("cash");
                  setEntryName("");
                  setEntryInviteeId(null);
                  setEntryAmt(col.perHeadAmount ? String(col.perHeadAmount / 10 ** minorDigits(col.currency)) : "");
                  setEntryNote("");
                  setEntryReceiptKey(null);
                }}
                icon={<MoneyIcon size={20} weight="regular" />}
              >
                {t("finalSpec.collections.addCash")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setEntryMode("spend");
                  setEntryName("");
                  setEntryInviteeId(null);
                  setEntryAmt("");
                  setEntryNote("");
                  setEntryReceiptKey(null);
                }}
                icon={<ReceiptIcon size={20} weight="regular" />}
              >
                {t("finalSpec.collections.logSpend")}
              </Button>
            </div>

            {pendingTotalCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (unpaidInvitees.length > 0) openRemindSheet(unpaidInvitees.map((i) => i.id));
                  else setFilterTab("pending");
                }}
                className="flex w-full items-center justify-between rounded-[14px] border border-saffron-400/40 bg-saffron-100 px-3.5 py-2.5 text-xs font-bold text-saffron-700"
              >
                <span className="inline-flex items-center gap-2">
                  <BellRingingIcon size={18} weight="regular" />
                  {t("finalSpec.collections.pendingNudgeStrip", { count: pendingTotalCount })}
                </span>
                <CaretRightIcon size={16} weight="regular" />
              </button>
            )}
          </div>
        )}

        {canManage && col.status === "closed" && (
          <div className="grid grid-cols-2 gap-2">
            {canReopen && (
              <Button
                variant="primary"
                disabled={reopenPot.isPending}
                onClick={() => reopenPot.mutate()}
              >
                {t("finalSpec.collections.reopenBtn")}
              </Button>
            )}
            {isOrganiser && (potMinor > 0 || overSpentMinor > 0) && (
              <Button variant="secondary" onClick={() => setLeftoverOpen(true)}>
                {t("finalSpec.collections.settleLeftoverBtn")}
              </Button>
            )}
          </div>
        )}

        <ErrorNote error={actionError} />

        {/* 4.4 Sticky 4-Tab Segmented Control + List */}
        {!surpriseHidden && (
          <div className="space-y-3">
            <div className="sticky top-14 z-10 bg-canvas/95 py-1 backdrop-blur-sm">
              <SegmentedControl
                label={t("finalSpec.collections.title")}
                value={filterTab}
                onChange={setFilterTab}
                options={[
                  { value: "all", label: t("finalSpec.collections.tabAll"), count: col.contributions.length },
                  { value: "paid", label: t("finalSpec.collections.tabContributors"), count: paidEntries.length },
                  { value: "pending", label: t("finalSpec.collections.tabPending"), count: pendingTotalCount },
                  { value: "spent", label: t("finalSpec.collections.tabSpends"), count: spentEntries.length },
                ]}
              />
            </div>

            {filterTab === "pending" ? (
              <Card className="divide-y divide-line overflow-hidden">
                {canManage && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!addPersonName.trim()) return;
                      addInvitees.mutate(
                        [{ name: addPersonName.trim(), phone: addPersonPhone.trim() || null }],
                        {
                          onSuccess: () => {
                            setAddPersonName("");
                            setAddPersonPhone("");
                          },
                        },
                      );
                    }}
                    className="flex flex-wrap gap-2 bg-canvas/50 p-3"
                  >
                    <input
                      value={addPersonName}
                      onChange={(e) => setAddPersonName(e.target.value)}
                      placeholder={t("finalSpec.collections.inviteeNamePlaceholder")}
                      className="min-w-[120px] flex-1 rounded-[10px] border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none"
                    />
                    <input
                      value={addPersonPhone}
                      onChange={(e) => setAddPersonPhone(e.target.value)}
                      placeholder={t("finalSpec.collections.inviteePhonePlaceholder")}
                      className="min-w-[110px] flex-1 rounded-[10px] border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!addPersonName.trim() || addInvitees.isPending}
                      className="inline-flex min-h-10 items-center gap-1 rounded-[10px] bg-ink px-3 text-xs font-bold text-canvas disabled:opacity-45"
                    >
                      <PlusIcon size={16} weight="regular" />
                      {t("finalSpec.collections.addInviteeBtn")}
                    </button>
                  </form>
                )}

                {pendingClaims.map((c) => (
                  <ListRow
                    key={c.id}
                    avatarId={c.contributorUserId ?? c.id}
                    avatarName={c.contributorName}
                    onClick={() => openEntryDetail(c)}
                    title={c.contributorName}
                    meta={
                      <>
                        <MethodChip method={c.method} />
                        <span>{formatRowTime(c.createdAt, i18n.language)}</span>
                        <MetaChip tone="amber" className="h-5 px-2 text-[10px]">
                          {t("finalSpec.collections.needsConfirmation")}
                        </MetaChip>
                      </>
                    }
                    right={
                      <span className="num text-[15px] font-bold text-ink">
                        +{formatMoney(c.amount, col.currency, i18n.language)}
                      </span>
                    }
                  />
                ))}

                {unpaidInvitees.map((inv) => (
                  <div key={inv.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
                    <Avatar id={inv.id} name={inv.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold text-ink">{inv.name}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                        {inv.status === "pledged" && inv.pledgeDate && (
                          <MetaChip tone="amber" className="h-5 px-2 text-[10px]">
                            {t("finalSpec.collections.pledgedBadge", { date: inv.pledgeDate })}
                          </MetaChip>
                        )}
                        {inv.reminderCount > 0 && (
                          <span>{t("finalSpec.collections.remindedTimes", { count: inv.reminderCount })}</span>
                        )}
                      </div>
                    </div>
                    {canManage && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={inv.reminderCount >= 3}
                          onClick={() => openRemindSheet([inv.id])}
                          className="inline-flex min-h-9 items-center rounded-[10px] border border-line bg-canvas px-2.5 text-xs font-bold text-ink disabled:opacity-40"
                        >
                          {t("finalSpec.collections.remindBtn")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEntryMode("cash");
                            setEntryName(inv.name);
                            setEntryInviteeId(inv.id);
                            setEntryAmt(col.perHeadAmount ? String(col.perHeadAmount / 10 ** minorDigits(col.currency)) : "");
                            setEntryNote("");
                            setEntryReceiptKey(null);
                          }}
                          className="inline-flex min-h-9 items-center rounded-[10px] bg-ink px-2.5 text-xs font-bold text-canvas"
                        >
                          {t("finalSpec.collections.markPaidCash")}
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {pendingClaims.length === 0 && unpaidInvitees.length === 0 && (
                  <EmptyState title={t("finalSpec.collections.tabPending")} text={t("finalSpec.collections.noPendingYet")} />
                )}
              </Card>
            ) : (
              <Card className="divide-y divide-line overflow-hidden">
                {filterTab === "spent" && spentEntries.length > 0 && (
                  <div className="flex items-center justify-between bg-canvas/50 px-4 py-2.5 text-xs font-bold text-muted">
                    <span>{t("finalSpec.collections.spent")}</span>
                    <span className="num text-ink">{formatMoney(col.spentMinor, col.currency, i18n.language)}</span>
                  </div>
                )}

                {visibleEntries.length === 0 ? (
                  <EmptyState
                    title={filterTab === "spent" ? t("finalSpec.collections.tabSpends") : t("finalSpec.collections.tabAll")}
                    text={
                      filterTab === "spent"
                        ? t("finalSpec.collections.noSpendsYet")
                        : t("finalSpec.collections.noContributorsYet")
                    }
                    action={
                      canManage && col.status === "open" ? (
                        <Button
                          variant="primary"
                          onClick={() =>
                            filterTab === "spent" ? setEntryMode("spend") : handleWhatsAppPrimary()
                          }
                        >
                          {filterTab === "spent" ? t("finalSpec.collections.logSpend") : t("finalSpec.collections.shareWhatsApp")}
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  visibleEntries.map((c) => (
                    <ListRow
                      key={c.id}
                      avatarId={c.contributorUserId ?? c.id}
                      avatarName={c.contributorName}
                      onClick={() => openEntryDetail(c)}
                      title={c.contributorName}
                      meta={
                        <>
                          <MethodChip method={c.method} />
                          <span>{formatRowTime(c.createdAt, i18n.language)}</span>
                          {c.receiptKey && (
                            <ReceiptIcon size={14} weight="regular" className="text-ink" />
                          )}
                          {!c.isSpend && c.status === "pending" && (
                            <MetaChip tone="amber" className="h-5 px-2 text-[10px]">
                              {t("finalSpec.collections.needsConfirmation")}
                            </MetaChip>
                          )}
                        </>
                      }
                      right={
                        <span
                          className={cn(
                            "num text-[15px] font-extrabold",
                            c.isSpend
                              ? overSpentMinor > 0
                                ? "text-owe-600"
                                : "text-ink"
                              : c.status === "confirmed"
                                ? "text-owed-700"
                                : "text-muted",
                          )}
                        >
                          {c.isSpend ? "−" : "+"}
                          {formatMoney(c.amount, col.currency, i18n.language)}
                        </span>
                      }
                    />
                  ))
                )}
              </Card>
            )}
          </div>
        )}

        {/* 4.5 Quiet Collapsible Wrap-up Card */}
        {isOrganiser && (
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setWrapUpOpen((o) => !o)}
              className="flex w-full items-center justify-between px-4 py-3.5 text-left"
            >
              <span className="text-xs font-semibold uppercase tracking-[0.06em] text-muted">
                {t("finalSpec.collections.wrapUpTitle")}
              </span>
              <CaretDownIcon
                size={18}
                weight="regular"
                className={cn("text-muted transition-transform", wrapUpOpen && "rotate-180")}
              />
            </button>

            {wrapUpOpen && (
              <div className="divide-y divide-line border-t border-line">
                {col.tripId ? (
                  <Link
                    to={`/trips/${col.tripId}`}
                    className="flex min-h-12 items-center justify-between px-4 py-3 text-sm font-semibold text-ink hover:bg-canvas/60"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <UsersThreeIcon size={20} weight="regular" className="text-muted" />
                      {col.tripName || t("finalSpec.collections.openGroupBtn")}
                    </span>
                    <CaretRightIcon size={18} weight="regular" className="text-muted" />
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={createGroup.isPending}
                    onClick={() =>
                      createGroup.mutate(col.id, { onSuccess: (res) => navigate(`/trips/${res.tripId}`) })
                    }
                    className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-canvas/60"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <UsersThreeIcon size={20} weight="regular" className="text-muted" />
                      {t("finalSpec.collections.createGroupBtn")}
                    </span>
                    <CaretRightIcon size={18} weight="regular" className="text-muted" />
                  </button>
                )}

                {(potMinor > 0 || overSpentMinor > 0) && (
                  <button
                    type="button"
                    onClick={() => setLeftoverOpen(true)}
                    className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-canvas/60"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <MoneyIcon size={20} weight="regular" className="text-muted" />
                      {t("finalSpec.collections.settleLeftoverBtn")}
                    </span>
                    <CaretRightIcon size={18} weight="regular" className="text-muted" />
                  </button>
                )}

                {col.status === "open" ? (
                  <button
                    type="button"
                    onClick={() => setConfirmCloseOpen(true)}
                    className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-saffron-700 hover:bg-canvas/60"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <LockIcon size={20} weight="regular" />
                      {t("finalSpec.collections.closePot")}
                    </span>
                    <CaretRightIcon size={18} weight="regular" />
                  </button>
                ) : canReopen ? (
                  <button
                    type="button"
                    disabled={reopenPot.isPending}
                    onClick={() => reopenPot.mutate()}
                    className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-canvas/60"
                  >
                    <span>{t("finalSpec.collections.reopenBtn")}</span>
                    <CaretRightIcon size={18} weight="regular" className="text-muted" />
                  </button>
                ) : null}
              </div>
            )}
          </Card>
        )}
      </div>

      {/* Entry Detail Sheet (Confirm/Reject, Thank, Edit, Receipt view, Soft Delete + Undo) */}
      <Sheet
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        label={selectedEntry?.contributorName ?? "Entry"}
      >
        {selectedEntry && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.06em] text-muted">
                  {selectedEntry.isSpend ? t("finalSpec.collections.spent") : t("finalSpec.collections.collected")}
                </p>
                <p className="num text-3xl font-extrabold text-ink">
                  {selectedEntry.isSpend ? "−" : "+"}
                  {formatMoney(selectedEntry.amount, col.currency, i18n.language)}
                </p>
                <p className="mt-1 text-sm font-bold text-ink">{selectedEntry.contributorName}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <MethodChip method={selectedEntry.method} />
                  <span>{formatRowTime(selectedEntry.createdAt, i18n.language)}</span>
                </div>
              </div>
              <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setSelectedEntry(null)}>
                <XIcon size={20} weight="regular" />
              </IconButton>
            </div>

            {selectedEntry.reference && (
              <p className="rounded-[14px] border border-line bg-surface px-3 py-2 font-mono text-xs text-ink">
                Ref: {selectedEntry.reference}
              </p>
            )}
            {selectedEntry.note && (
              <p className="rounded-[14px] border border-line bg-surface px-3 py-2 text-sm text-ink">
                {selectedEntry.note}
              </p>
            )}

            {selectedReceiptUrl && (
              <div className="overflow-hidden rounded-[14px] border border-line bg-surface p-2">
                <img src={selectedReceiptUrl} alt="Spend receipt" className="max-h-60 w-full rounded object-contain" />
              </div>
            )}

            {canManage && editingEntry ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseAmount(editEntryAmt, col.currency);
                  if (!parsed || !editEntryName.trim()) return;
                  editEntry.mutate(
                    {
                      contribId: selectedEntry.id,
                      contributorName: editEntryName.trim(),
                      amount: parsed,
                      note: editEntryNote.trim() || null,
                    },
                    {
                      onSuccess: () => {
                        setEditingEntry(false);
                        setSelectedEntry(null);
                      },
                    },
                  );
                }}
                className="space-y-3 border-t border-line pt-3"
              >
                <input value={editEntryName} onChange={(e) => setEditEntryName(e.target.value)} className={inputClass} required />
                <input
                  value={editEntryAmt}
                  onChange={(e) => setEditEntryAmt(e.target.value.replace(/[^\d.,]/g, ""))}
                  inputMode={minorDigits(col.currency) > 0 ? "decimal" : "numeric"}
                  className={inputClass}
                  required
                />
                <input
                  value={editEntryNote}
                  onChange={(e) => setEditEntryNote(e.target.value)}
                  placeholder="Note (optional)"
                  className={inputClass}
                />
                <ErrorNote error={editEntry.error} />
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" onClick={() => setEditingEntry(false)}>{t("common.cancel")}</Button>
                  <Button type="submit" variant="primary" disabled={editEntry.isPending}>{t("common.save")}</Button>
                </div>
              </form>
            ) : canManage ? (
              <div className="space-y-2 border-t border-line pt-3">
                {!selectedEntry.isSpend && selectedEntry.status === "pending" && (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="primary"
                      disabled={confirmEntry.isPending}
                      onClick={() => confirmEntry.mutate(selectedEntry.id, { onSuccess: () => setSelectedEntry(null) })}
                      icon={<CheckCircleIcon size={20} weight="regular" />}
                    >
                      {t("finalSpec.collections.confirmPaid")}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={rejectEntry.isPending}
                      onClick={() => rejectEntry.mutate(selectedEntry.id, { onSuccess: () => setSelectedEntry(null) })}
                      icon={<XIcon size={20} weight="regular" />}
                    >
                      {t("finalSpec.collections.rejectPaid")}
                    </Button>
                  </div>
                )}

                {!selectedEntry.isSpend && selectedEntry.status === "confirmed" && selectedEntry.contributorUserId && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    disabled={thankEntry.isPending}
                    onClick={() =>
                      thankEntry.mutate(selectedEntry.id, {
                        onSuccess: () => {
                          showSnackbar({ message: t("finalSpec.collections.thankedToast") });
                          setSelectedEntry(null);
                        },
                      })
                    }
                    icon={<HeartIcon size={20} weight="regular" />}
                  >
                    {t("finalSpec.collections.thankBtn")}
                  </Button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => setEditingEntry(true)}
                    icon={<PencilSimpleIcon size={20} weight="regular" />}
                  >
                    {t("finalSpec.collections.editDetails")}
                  </Button>
                  <Button
                    variant="ghost"
                    danger
                    onClick={() => setConfirmDeleteEntryOpen(true)}
                    icon={<TrashIcon size={20} weight="regular" />}
                  >
                    {t("common.delete")}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </Sheet>

      {/* Add Cash / Log Spend Sheet (with receipt upload for spends) */}
      <Sheet open={Boolean(entryMode)} onClose={() => setEntryMode(null)} label="Collection Entry">
        <form onSubmit={submitManual} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">
              {entryMode === "spend" ? t("finalSpec.collections.logSpend") : t("finalSpec.collections.addCash")}
            </h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setEntryMode(null)}>
              <XIcon size={20} weight="regular" />
            </IconButton>
          </div>
          <input
            required
            value={entryName}
            onChange={(e) => setEntryName(e.target.value)}
            placeholder={entryMode === "spend" ? "What was bought / ordered?" : "Contributor's name"}
            className={inputClass}
          />
          <input
            required
            inputMode={minorDigits(col.currency) > 0 ? "decimal" : "numeric"}
            value={entryAmt}
            onChange={(e) => setEntryAmt(e.target.value.replace(/[^\d.,]/g, ""))}
            placeholder={`${col.currency} amount`}
            className={inputClass}
          />
          <input
            value={entryNote}
            onChange={(e) => setEntryNote(e.target.value)}
            placeholder="Note / breakdown (optional)"
            className={inputClass}
          />
          {entryMode === "spend" && (
            <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-[14px] border border-dashed border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-ink/40">
              <CameraIcon size={20} weight="regular" />
              <span>
                {uploadingReceipt
                  ? t("common.loading")
                  : entryReceiptKey
                    ? `✓ ${t("finalSpec.collections.receiptAttached")}`
                    : t("finalSpec.collections.attachReceipt")}
              </span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingReceipt(true);
                  try {
                    const res = await uploadReceipt(file);
                    setEntryReceiptKey(res.r2Key);
                  } finally {
                    setUploadingReceipt(false);
                  }
                }}
              />
            </label>
          )}
          <div className="grid grid-cols-4 gap-1.5">
            {availMethods.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setEntryMethod(m)}
                className={cn(
                  "min-h-11 rounded-[14px] border text-xs font-bold",
                  entryMethod === m ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted",
                )}
              >
                {t(`settle.methods.${m}`)}
              </button>
            ))}
          </div>
          <ErrorNote error={addEntry.error} />
          <PrimaryButton type="submit" disabled={addEntry.isPending || uploadingReceipt}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      {/* Remind Pending Friends Sheet */}
      <Sheet open={remindOpen} onClose={() => setRemindOpen(false)} label={t("finalSpec.collections.remindSheetTitle")}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.remindSheetTitle")}</h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setRemindOpen(false)}>
              <XIcon size={20} weight="regular" />
            </IconButton>
          </div>
          <Segmented
            label={t("finalSpec.collections.remindToneLabel")}
            value={remindTone}
            onChange={setRemindTone}
            options={REMINDER_TONES.map((tone) => ({
              value: tone,
              label: t(`finalSpec.collections.tones.${tone}`),
            }))}
          />
          {preparedReminders.length === 0 ? (
            <Button
              variant="primary"
              className="w-full"
              disabled={remindInvitees.isPending}
              onClick={() => {
                ensureShareUrl((full) => {
                  remindInvitees.mutate(
                    {
                      inviteeIds: remindTargetIds,
                      tone: remindTone,
                      shareUrl: full,
                      lang: i18n.language === "hi" ? "hi" : "en",
                    },
                    {
                      onSuccess: (res) => {
                        setPreparedReminders(res.items);
                        showSnackbar({
                          message: t("finalSpec.collections.remindSentToast", { count: res.sentCount }),
                        });
                      },
                    },
                  );
                });
              }}
              icon={<BellRingingIcon size={20} weight="regular" />}
            >
              {t("finalSpec.collections.remindAllBtn")}
            </Button>
          ) : (
            <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
              {preparedReminders.map((item) => (
                <div key={item.inviteeId} className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-ink">{item.name}</p>
                    <p className="truncate text-xs text-muted">{item.text}</p>
                  </div>
                  <a
                    href={item.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 shrink-0 items-center rounded-[12px] bg-ink px-3 text-xs font-bold text-canvas"
                  >
                    {t("finalSpec.collections.sendWhatsApp")}
                  </a>
                </div>
              ))}
            </div>
          )}
          <ErrorNote error={remindInvitees.error} />
        </div>
      </Sheet>

      {/* Settle Leftover Sheet */}
      <Sheet open={leftoverOpen} onClose={() => setLeftoverOpen(false)} label={t("finalSpec.collections.settleLeftoverTitle")}>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.settleLeftoverTitle")}</h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setLeftoverOpen(false)}>
              <XIcon size={20} weight="regular" />
            </IconButton>
          </div>
          {potMinor > 0 && (
            <>
              <button
                type="button"
                disabled={settleLeftover.isPending}
                onClick={() => settleLeftover.mutate("refund_equal", { onSuccess: () => setLeftoverOpen(false) })}
                className="w-full rounded-[20px] border border-line bg-surface p-4 text-left transition hover:border-ink/40"
              >
                <p className="text-sm font-bold text-ink">{t("finalSpec.collections.refundEqualTitle")}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {t("finalSpec.collections.refundEqualDesc", {
                    amount: formatMoney(potMinor, col.currency, i18n.language),
                  })}
                </p>
              </button>
              <button
                type="button"
                disabled={settleLeftover.isPending}
                onClick={() =>
                  settleLeftover.mutate("carry_over", {
                    onSuccess: (res) => {
                      setLeftoverOpen(false);
                      if (res.nextCollectionId) navigate(`/collections/${res.nextCollectionId}`);
                    },
                  })
                }
                className="w-full rounded-[20px] border border-line bg-surface p-4 text-left transition hover:border-ink/40"
              >
                <p className="text-sm font-bold text-ink">{t("finalSpec.collections.carryOverTitle")}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {t("finalSpec.collections.carryOverDesc", {
                    amount: formatMoney(potMinor, col.currency, i18n.language),
                  })}
                </p>
              </button>
            </>
          )}
          {overSpentMinor > 0 && (
            <button
              type="button"
              disabled={settleLeftover.isPending}
              onClick={() => settleLeftover.mutate("ask_more", { onSuccess: () => setLeftoverOpen(false) })}
              className="w-full rounded-[20px] border border-owe-300/40 bg-owe-50 p-4 text-left"
            >
              <p className="text-sm font-bold text-owe-600">
                {t("finalSpec.collections.askMoreTitle", {
                  amount: formatMoney(overSpentMinor, col.currency, i18n.language),
                })}
              </p>
              <p className="mt-0.5 text-xs text-muted">{t("finalSpec.collections.askMoreDesc")}</p>
            </button>
          )}
          <ErrorNote error={settleLeftover.error} />
        </div>
      </Sheet>

      {/* Co-organiser / Treasurer Sheet */}
      <Sheet open={treasurerOpen} onClose={() => setTreasurerOpen(false)} label={t("finalSpec.collections.treasurerSection")}>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.treasurerSection")}</h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setTreasurerOpen(false)}>
              <XIcon size={20} weight="regular" />
            </IconButton>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!treasurerEmail.trim()) return;
              addMember.mutate({ email: treasurerEmail.trim() }, { onSuccess: () => setTreasurerEmail("") });
            }}
            className="flex gap-2"
          >
            <input
              type="email"
              value={treasurerEmail}
              onChange={(e) => setTreasurerEmail(e.target.value)}
              placeholder={t("finalSpec.collections.addTreasurerPlaceholder")}
              className={inputClass}
            />
            <Button type="submit" variant="primary" disabled={!treasurerEmail.trim() || addMember.isPending}>
              {t("finalSpec.collections.addTreasurerBtn")}
            </Button>
          </form>
          <ErrorNote error={addMember.error} />
          {(col.members ?? []).length > 0 && (
            <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
              {(col.members ?? []).map((m) => (
                <div key={m.id} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm font-bold text-ink">{m.name}</p>
                    <p className="text-xs text-muted">{t("finalSpec.collections.treasurerChip")}</p>
                  </div>
                  <IconButton
                    ariaLabel={t("common.delete")}
                    variant="ghost"
                    onClick={() => removeMember.mutate(m.id)}
                  >
                    <TrashIcon size={18} weight="regular" className="text-owe-600" />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </div>
      </Sheet>

      {/* Edit Details Sheet */}
      <Sheet open={editOpen} onClose={() => setEditOpen(false)} label={t("finalSpec.collections.editDetails")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editTitle.trim()) return;
            updateCol.mutate(
              {
                title: editTitle.trim(),
                description: editDesc.trim() || null,
                occasion: editOccasion,
                emoji: OCCASION_PRESETS[editOccasion].emoji,
                surprise: editSurprise,
                startDate: editStartDate.trim() || null,
                deadline: editDeadline.trim() || null,
                tripId: editTripId || null,
              },
              { onSuccess: () => setEditOpen(false) },
            );
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("finalSpec.collections.editDetails")}</h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setEditOpen(false)}>
              <XIcon size={20} weight="regular" />
            </IconButton>
          </div>
          <Field label={t("finalSpec.collections.titleLabel")} htmlFor="edit-col-title">
            <input id="edit-col-title" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t("finalSpec.collections.descriptionLabel")} htmlFor="edit-col-desc">
            <input id="edit-col-desc" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-2.5">
            <Field label={t("finalSpec.collections.startDate")} htmlFor="edit-col-start">
              <input id="edit-col-start" type="date" value={editStartDate} onChange={(e) => setEditStartDate(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("finalSpec.collections.endDate")} htmlFor="edit-col-deadline">
              <input id="edit-col-deadline" type="date" value={editDeadline} onChange={(e) => setEditDeadline(e.target.value)} className={inputClass} />
            </Field>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-3.5 py-3">
            <div>
              <p className="text-sm font-bold text-ink">🤫 {t("finalSpec.collections.surpriseLabel")}</p>
              <p className="text-xs text-muted">{t("finalSpec.collections.surpriseHint")}</p>
            </div>
            <Switch checked={editSurprise} onChange={setEditSurprise} label={t("finalSpec.collections.surpriseLabel")} />
          </div>
          {(trips.data ?? []).length > 0 && (
            <Field label={t("finalSpec.collections.linkGroup")} htmlFor="edit-col-trip">
              <select id="edit-col-trip" value={editTripId} onChange={(e) => setEditTripId(e.target.value)} className={inputClass}>
                <option value="">{t("finalSpec.collections.noGroup")}</option>
                {(trips.data ?? []).map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <ErrorNote error={updateCol.error} />
          <PrimaryButton type="submit" disabled={!editTitle.trim() || updateCol.isPending}>
            {t("common.save")}
          </PrimaryButton>
        </form>
      </Sheet>

      <ShareQrCardSheet
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        col={col}
        shareUrl={effectiveShareUrl}
        onGenerateShareUrl={() => ensureShareUrl()}
      />

      <OverflowMenu
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title={t("finalSpec.collections.moreActions")}
        actions={overflowActions}
      />

      <ConfirmSheet
        open={confirmCloseOpen}
        onClose={() => setConfirmCloseOpen(false)}
        danger={false}
        confirmLabel={t("finalSpec.collections.closePot")}
        title={t("finalSpec.collections.closePotConfirm")}
        onConfirm={() => closePot.mutate()}
      />

      <ConfirmSheet
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title={t("finalSpec.collections.deletePotConfirm")}
        onConfirm={() => {
          const colId = col.id;
          deleteCol.mutate(colId, {
            onSuccess: () => {
              navigate("/collections", { replace: true });
              showSnackbar({
                message: t("finalSpec.collections.potDeletedToast"),
                undoLabel: t("finalSpec.collections.undoBtn"),
                onUndo: () => restoreCol.mutate(colId),
              });
            },
          });
        }}
      />

      <ConfirmSheet
        open={confirmDeleteEntryOpen}
        onClose={() => setConfirmDeleteEntryOpen(false)}
        title={t("finalSpec.collections.deleteEntryConfirm")}
        onConfirm={() => {
          if (!selectedEntry) return;
          const entryId = selectedEntry.id;
          delEntry.mutate(entryId, {
            onSuccess: () => {
              setSelectedEntry(null);
              showSnackbar({
                message: t("finalSpec.collections.entryDeletedToast"),
                undoLabel: t("finalSpec.collections.undoBtn"),
                onUndo: () => restoreEntry.mutate(entryId),
              });
            },
          });
        }}
      />
    </Screen>
  );
}
