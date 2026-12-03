import {
  usePeopleBaariApply,
  usePeoplePatch,
  usePeopleSettle,
  useUpdateLoan,
  useUserQrUrl,
} from "@hisab/api-client";
import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type PeopleActivityItem,
  type PeopleBreakdownItem,
  type PeopleSettleMode,
  type PeopleSummary,
  type PeopleUdhaarItem,
} from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  ArrowSquareOutIcon,
  BankIcon,
  CalendarBlankIcon,
  CheckIcon,
  CopyIcon,
  DeviceMobileIcon,
  DownloadSimpleIcon,
  MinusIcon,
  MoneyIcon,
  PencilSimpleIcon,
  PlusIcon,
  QrCodeIcon,
  ShareNetworkIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { buildWhatsAppShareUrl, cn, methodsForCurrency } from "../lib/format";
import {
  Button,
  Field,
  HeroCard,
  IconButton,
  MetaChip,
  SectionLabel,
  SegmentedControl,
  Skeleton,
  inputClass,
} from "./controls";
import { ErrorNote, Sheet, showSnackbar } from "./feedback";
import { PrimaryButton } from "./Screen";

export function FriendDetailSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4">
      <HeroCard className="space-y-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-12 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-48" />
          </div>
        </div>
        <div className="border-t border-line pt-3 space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-10 w-36" />
          <Skeleton className="h-3 w-44" />
        </div>
      </HeroCard>
      <div className="flex gap-2">
        <Skeleton className="h-12 flex-1 rounded-[14px]" />
        <Skeleton className="size-12 rounded-[14px]" />
        <Skeleton className="size-12 rounded-[14px]" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Skeleton className="h-12 rounded-[14px]" />
        <Skeleton className="h-12 rounded-[14px]" />
      </div>
      <Skeleton className="h-12 w-full rounded-[14px]" />
      <div className="divide-y divide-line rounded-[20px] border border-line bg-surface">
        {[0, 1, 2].map((k) => (
          <div key={k} className="flex min-h-16 items-center gap-3 px-4 py-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function UnifiedSettleSheet({
  open,
  onClose,
  summary,
  breakdown,
  currency,
  defaultMode = "net_all",
  onSettledToZero,
}: {
  open: boolean;
  onClose: () => void;
  summary: PeopleSummary;
  breakdown: PeopleBreakdownItem[];
  currency: string;
  defaultMode?: PeopleSettleMode;
  onSettledToZero?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const settle = usePeopleSettle(summary.friendKey);
  const netVal = summary.nets[currency] ?? 0;
  const absNet = Math.abs(netVal);
  const curItems = breakdown.filter((b) => b.currency === currency && b.amountMinor !== 0);
  const groupItems = curItems.filter((b) => b.kind === "group");

  const [mode, setMode] = useState<PeopleSettleMode>(defaultMode);
  const [selectedTripId, setSelectedTripId] = useState<string>(groupItems[0]?.refId ?? "");
  const [partialText, setPartialText] = useState<string>(() => amountToText(absNet, currency));
  const [method, setMethod] = useState<PaymentMethod>(() => methodsForCurrency(currency)[0] ?? "upi");
  const [note, setNote] = useState("");

  const qrQuery = useUserQrUrl(summary.userId, open && netVal < 0 && Boolean(summary.upiId));

  useEffect(() => {
    if (!open) return;
    setMode(defaultMode);
    setSelectedTripId(groupItems[0]?.refId ?? "");
    setPartialText(amountToText(absNet, currency));
    setMethod(methodsForCurrency(currency)[0] ?? "upi");
    setNote("");
  }, [open, currency, defaultMode, absNet]);

  const parsedPartial = parseAmount(partialText, currency);
  const selectedGroup = groupItems.find((g) => g.refId === selectedTripId) ?? groupItems[0] ?? curItems[0];
  const settleAmtMinor =
    mode === "net_all"
      ? absNet
      : mode === "single"
        ? Math.abs(selectedGroup?.amountMinor ?? absNet)
        : parsedPartial ?? 0;

  const partialInvalid = mode === "partial" && (!parsedPartial || parsedPartial <= 0 || parsedPartial > absNet);
  const upiUrl =
    netVal < 0 && summary.upiId && settleAmtMinor > 0
      ? `upi://pay?pa=${encodeURIComponent(summary.upiId)}&pn=${encodeURIComponent(summary.name)}&am=${(settleAmtMinor / 10 ** minorDigits(currency)).toFixed(minorDigits(currency))}&cu=${currency}`
      : null;

  const availMethods: readonly PaymentMethod[] = methodsForCurrency(currency).includes("cash")
    ? (["cash", ...PAYMENT_METHODS.filter((m) => m !== "cash")] as const)
    : PAYMENT_METHODS;

  const adjustPartial = (deltaMajor: number) => {
    const unit = 10 ** minorDigits(currency);
    const curMinor = parseAmount(partialText, currency) ?? 0;
    const nextMinor = Math.min(absNet, Math.max(unit, curMinor + deltaMajor * unit));
    setPartialText(amountToText(nextMinor, currency));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (absNet <= 0 || partialInvalid || settle.isPending) return;
    settle.mutate(
      {
        mode,
        currency,
        amountMinor: mode === "partial" ? parsedPartial! : undefined,
        tripId: mode === "single" && selectedGroup?.kind === "group" ? selectedGroup.refId : undefined,
        method,
        note: note.trim() || null,
      },
      {
        onSuccess: (res) => {
          onClose();
          showSnackbar({
            message: t("friendsDetail.settledToast", {
              amount: formatMoney(res.settledMinor, res.currency, i18n.language),
            }),
          });
          if (res.settledMinor >= absNet) {
            onSettledToZero?.();
          }
        },
      },
    );
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("friendsDetail.settleSheetTitle", { name: summary.name })}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-extrabold text-ink">
              {t("friendsDetail.settleSheetTitle", { name: summary.name })}
            </h2>
            <p className="text-xs font-medium text-muted">
              {netVal > 0 ? t("friends.owesYou") : t("friends.youOwe")} ·{" "}
              <span className="num font-bold text-ink">{formatMoney(absNet, currency, i18n.language)}</span>
            </p>
          </div>
          <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={onClose} className="-mr-2">
            <XIcon size={20} weight="regular" />
          </IconButton>
        </div>

        <SegmentedControl
          label={t("friendsDetail.settleSheetTitle", { name: summary.name })}
          value={mode}
          onChange={setMode}
          options={[
            { value: "single", label: t("friendsDetail.settleModeSingle") },
            { value: "net_all", label: t("friendsDetail.settleModeNetAll") },
            { value: "partial", label: t("friendsDetail.settleModePartial") },
          ]}
        />

        {mode === "single" && groupItems.length > 1 && (
          <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
            {groupItems.map((item) => {
              const active = selectedGroup?.refId === item.refId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedTripId(item.refId)}
                  className={cn(
                    "flex min-h-12 w-full items-center justify-between px-4 py-3 text-left text-sm transition",
                    active ? "bg-canvas font-bold text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  <span className="truncate">{item.title}</span>
                  <span className={cn("num shrink-0 font-bold", item.amountMinor > 0 ? "text-owed-700" : "text-owe-600")}>
                    {formatMoney(Math.abs(item.amountMinor), currency, i18n.language)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {mode === "net_all" && (
          <div className="rounded-[20px] border border-line bg-canvas p-3.5 space-y-2">
            <SectionLabel>{t("friendsDetail.netAllPreviewTitle")}</SectionLabel>
            {curItems.length <= 1 ? (
              <p className="text-xs font-medium text-muted">{t("friendsDetail.netAllNothing")}</p>
            ) : (
              <div className="space-y-1.5">
                {curItems.map((it) => (
                  <div key={it.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-semibold text-ink">{it.title}</span>
                    <span className={cn("num shrink-0 font-bold", it.amountMinor > 0 ? "text-owed-700" : "text-owe-600")}>
                      {it.amountMinor > 0 ? "+" : "-"}
                      {formatMoney(Math.abs(it.amountMinor), currency, i18n.language)}
                    </span>
                  </div>
                ))}
                <div className="border-t border-line pt-2 flex items-center justify-between text-xs font-extrabold">
                  <span className="text-muted">→ ₹0</span>
                  <span className="num text-ink">{formatMoney(absNet, currency, i18n.language)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {mode === "partial" && (
          <div className="space-y-2.5">
            <SectionLabel>{t("friendsDetail.partialAmountLabel")}</SectionLabel>
            <div className="flex items-center gap-2">
              <IconButton ariaLabel="-50" variant="secondary" onClick={() => adjustPartial(-50)}>
                <MinusIcon size={20} weight="regular" />
              </IconButton>
              <input
                inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
                value={partialText}
                onChange={(e) => setPartialText(e.target.value.replace(/[^\d.,]/g, ""))}
                className={cn(inputClass, "num text-center text-lg font-extrabold")}
                aria-label={t("friendsDetail.partialAmountLabel")}
              />
              <IconButton ariaLabel="+50" variant="secondary" onClick={() => adjustPartial(50)}>
                <PlusIcon size={20} weight="regular" />
              </IconButton>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[25, 50, 100].map((pct) => {
                const amt = pct === 100 ? absNet : Math.max(1, Math.round((absNet * pct) / 100));
                return (
                  <Button
                    key={pct}
                    variant="secondary"
                    onClick={() => setPartialText(amountToText(amt, currency))}
                    className="min-h-11 text-xs"
                  >
                    {t("friendsDetail.partialPercent", { pct })}
                  </Button>
                );
              })}
            </div>
          </div>
        )}

        {(upiUrl || qrQuery.data?.url) && (
          <div className="flex items-center justify-between gap-3 rounded-[20px] border border-line bg-canvas p-3">
            {qrQuery.data?.url && (
              <img src={qrQuery.data.url} alt="" className="size-16 shrink-0 rounded-[12px] border border-line bg-white object-contain p-1" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-ink">{summary.upiId}</p>
              <p className="text-[11px] font-medium text-muted">{formatMoney(settleAmtMinor, currency, i18n.language)}</p>
            </div>
            {upiUrl && (
              <a
                href={upiUrl}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[14px] border border-line bg-surface px-3 text-xs font-bold text-ink transition hover:border-ink/40"
              >
                <ArrowSquareOutIcon size={18} weight="regular" />
                <span>{t("friendsDetail.upiPayNow")}</span>
              </a>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <SectionLabel>{t("friendsDetail.methodLabel")}</SectionLabel>
          <div className="grid grid-cols-4 gap-1.5">
            {availMethods.map((m) => {
              const IconComp = m === "upi" ? DeviceMobileIcon : m === "bank" ? BankIcon : MoneyIcon;
              const selected = method === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={cn(
                    "inline-flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-[14px] border px-2 text-xs font-bold transition",
                    selected ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
                  )}
                >
                  <IconComp size={16} weight="regular" />
                  <span>{t(`settle.methods.${m}`)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("friendsDetail.noteOptional")}
          className={inputClass}
        />

        <ErrorNote error={settle.error} />
        <PrimaryButton type="submit" disabled={absNet <= 0 || partialInvalid || settle.isPending}>
          <CheckIcon size={20} weight="regular" />
          <span>{t("friendsDetail.confirmSettleBtn")}</span>
        </PrimaryButton>
      </form>
    </Sheet>
  );
}

export function PayLinkQrSheet({
  open,
  onClose,
  friendName,
  amountMinor,
  currency,
  url,
}: {
  open: boolean;
  onClose: () => void;
  friendName: string;
  amountMinor: number;
  currency: string;
  url: string | null;
}) {
  const { t, i18n } = useTranslation();
  const qrWrapRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);

  const handleDownloadCard = () => {
    if (!url || !qrWrapRef.current) return;
    const svgEl = qrWrapRef.current.querySelector("svg");
    if (!svgEl) return;
    const svgData = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
    const blobUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 720;
      canvas.height = 840;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#09090b";
      ctx.fillRect(0, 0, 720, 840);
      ctx.strokeStyle = "#27272a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(28, 28, 664, 784, 32);
      ctx.fillStyle = "#111114";
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#f59e0b";
      ctx.font = "bold 28px sans-serif";
      ctx.fillText("hisab.", 64, 92);

      ctx.fillStyle = "#fafafa";
      ctx.font = "bold 38px sans-serif";
      ctx.fillText(friendName.slice(0, 26), 64, 158);

      ctx.fillStyle = "#34d399";
      ctx.font = "bold 34px sans-serif";
      ctx.fillText(
        amountMinor > 0 ? formatMoney(amountMinor, currency, i18n.language) : t("friends.payLink"),
        64,
        212,
      );

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(180, 260, 360, 360, 24);
      ctx.fill();
      ctx.drawImage(img, 200, 280, 320, 320);

      ctx.fillStyle = "#a1a1aa";
      ctx.font = "500 20px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Scan QR or open link · Zero signup required", 360, 700);

      const png = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = png;
      a.download = `hisab-pay-${friendName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    };
    img.src = blobUrl;
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("friendsDetail.qrCardTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-ink">{t("friendsDetail.qrCardTitle")}</h2>
          <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={onClose} className="-mr-2">
            <XIcon size={20} weight="regular" />
          </IconButton>
        </div>

        <div className="rounded-[20px] border border-line bg-canvas p-5 text-center space-y-3">
          <p className="text-sm font-bold text-ink">{friendName}</p>
          {amountMinor > 0 && (
            <p className="num text-2xl font-extrabold text-owed-700">
              {formatMoney(amountMinor, currency, i18n.language)}
            </p>
          )}
          {url ? (
            <div ref={qrWrapRef} className="mx-auto inline-flex rounded-[14px] bg-white p-3">
              <QRCodeSVG value={url} size={172} />
            </div>
          ) : (
            <Skeleton className="mx-auto size-44 rounded-[14px]" />
          )}
          {url && <p className="truncate font-mono text-xs text-muted">{url}</p>}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            disabled={!url}
            onClick={async () => {
              if (!url) return;
              await navigator.clipboard?.writeText(url).catch(() => {});
              setCopied(true);
              showSnackbar({ message: t("friends.copiedPayLink") });
              setTimeout(() => setCopied(false), 1800);
            }}
            icon={copied ? <CheckIcon size={20} weight="regular" /> : <CopyIcon size={20} weight="regular" />}
          >
            {copied ? t("friends.copiedPayLink") : t("friends.copyPayLink")}
          </Button>
          <Button
            variant="secondary"
            disabled={!url}
            onClick={handleDownloadCard}
            icon={<DownloadSimpleIcon size={20} weight="regular" />}
          >
            {t("friendsDetail.downloadQrCard")}
          </Button>
        </div>
        <Button
          variant="primary"
          className="w-full"
          disabled={!url}
          onClick={() => {
            if (!url) return;
            window.open(
              buildWhatsAppShareUrl(`${t("friends.payLink")} · ${friendName}: ${url}`),
              "_blank",
              "noopener,noreferrer",
            );
          }}
          icon={<ShareNetworkIcon size={20} weight="regular" />}
        >
          {t("finalSpec.chrome.whatsappShare")}
        </Button>
      </div>
    </Sheet>
  );
}

export function BaariPreviewSheet({
  open,
  onClose,
  summary,
}: {
  open: boolean;
  onClose: () => void;
  summary: PeopleSummary;
}) {
  const { t, i18n } = useTranslation();
  const applyBaari = usePeopleBaariApply(summary.friendKey);
  const baari = summary.baari;
  const [amtText, setAmtText] = useState("");

  useEffect(() => {
    if (!open || !baari) return;
    setAmtText(amountToText(baari.suggestedAmountMinor, baari.currency));
  }, [open, baari]);

  if (!baari) return null;
  const parsed = parseAmount(amtText, baari.currency);

  return (
    <Sheet open={open} onClose={onClose} label={t("friendsDetail.baariApplyTitle")}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!parsed || applyBaari.isPending) return;
          applyBaari.mutate(
            {
              currency: baari.currency,
              amountMinor: parsed,
              tripId: baari.tripId,
              note: `Baari · ${baari.payerName}`,
            },
            {
              onSuccess: () => {
                onClose();
                showSnackbar({ message: t("friendsDetail.baariAppliedToast") });
              },
            },
          );
        }}
        className="space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SparkleIcon size={20} weight="fill" className="text-saffron-400" />
            <h2 className="text-lg font-extrabold text-ink">{t("friendsDetail.baariApplyTitle")}</h2>
          </div>
          <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={onClose} className="-mr-2">
            <XIcon size={20} weight="regular" />
          </IconButton>
        </div>

        <p className="text-sm text-muted">{t("friendsDetail.baariApplyDesc", { name: baari.payerName })}</p>

        <Field label={t("friendsDetail.baariRoundAmount")} htmlFor="baari-amt">
          <input
            id="baari-amt"
            inputMode={minorDigits(baari.currency) > 0 ? "decimal" : "numeric"}
            value={amtText}
            onChange={(e) => setAmtText(e.target.value.replace(/[^\d.,]/g, ""))}
            className={cn(inputClass, "num text-lg font-extrabold")}
          />
        </Field>

        {baari.tripName && (
          <MetaChip tone="neutral">{baari.tripName}</MetaChip>
        )}

        <ErrorNote error={applyBaari.error} />
        <PrimaryButton type="submit" disabled={!parsed || parsed <= 0 || applyBaari.isPending}>
          {t("friendsDetail.baariApplyBtn")}
        </PrimaryButton>
      </form>
    </Sheet>
  );
}

export function EditFriendSheet({
  open,
  onClose,
  summary,
}: {
  open: boolean;
  onClose: () => void;
  summary: PeopleSummary;
}) {
  const { t } = useTranslation();
  const patch = usePeoplePatch(summary.friendKey);
  const [name, setName] = useState(summary.name);
  const [email, setEmail] = useState(summary.email ?? "");
  const [phone, setPhone] = useState(summary.phone ?? "");
  const [note, setNote] = useState(summary.note ?? "");

  useEffect(() => {
    if (!open) return;
    setName(summary.name);
    setEmail(summary.email ?? "");
    setPhone(summary.phone ?? "");
    setNote(summary.note ?? "");
  }, [open, summary]);

  return (
    <Sheet open={open} onClose={onClose} label={t("friendsDetail.editContactTitle")}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || patch.isPending) return;
          patch.mutate(
            {
              name: name.trim(),
              email: email.trim() || null,
              phone: phone.trim() || null,
              note: note.trim() || null,
            },
            {
              onSuccess: () => {
                onClose();
                showSnackbar({ message: t("account.saved") });
              },
            },
          );
        }}
        className="space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-ink">{t("friendsDetail.editContactTitle")}</h2>
          <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={onClose} className="-mr-2">
            <XIcon size={20} weight="regular" />
          </IconButton>
        </div>

        <Field label={t("friendsDetail.contactName")} htmlFor="edit-fr-name">
          <input id="edit-fr-name" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("friendsDetail.contactEmail")} htmlFor="edit-fr-email">
          <input id="edit-fr-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("friendsDetail.contactPhone")} htmlFor="edit-fr-phone">
          <input id="edit-fr-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("friendsDetail.privateNote", { name: summary.name })} htmlFor="edit-fr-note">
          <textarea
            id="edit-fr-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("friendsDetail.privateNotePlaceholder")}
            className={inputClass}
          />
        </Field>

        <ErrorNote error={patch.error} />
        <PrimaryButton type="submit" disabled={!name.trim() || patch.isPending}>
          {t("common.save")}
        </PrimaryButton>
      </form>
    </Sheet>
  );
}

export function ExtendDueSheet({
  loan,
  onClose,
}: {
  loan: PeopleUdhaarItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updateLoan = useUpdateLoan(loan?.loanId ?? "");
  const [dueDate, setDueDate] = useState(loan?.dueDate ?? "");

  useEffect(() => {
    if (!loan) return;
    setDueDate(loan.dueDate ?? new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10));
  }, [loan]);

  return (
    <Sheet open={Boolean(loan)} onClose={onClose} label={t("friendsDetail.extendDueTitle")}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!loan || !dueDate || updateLoan.isPending) return;
          updateLoan.mutate(
            { dueDate },
            {
              onSuccess: () => {
                onClose();
                showSnackbar({ message: t("friendsDetail.dueExtendedToast") });
              },
            },
          );
        }}
        className="space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-ink">{t("friendsDetail.extendDueTitle")}</h2>
          <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={onClose} className="-mr-2">
            <XIcon size={20} weight="regular" />
          </IconButton>
        </div>
        <Field label={t("udhaar.dueDateLabel")} htmlFor="extend-due-date">
          <input
            id="extend-due-date"
            type="date"
            required
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className={inputClass}
          />
        </Field>
        <ErrorNote error={updateLoan.error} />
        <PrimaryButton type="submit" disabled={!dueDate || updateLoan.isPending}>
          <CalendarBlankIcon size={20} weight="regular" />
          <span>{t("friendsDetail.extendDueSave")}</span>
        </PrimaryButton>
      </form>
    </Sheet>
  );
}

export function ActivityActionSheet({
  item,
  onClose,
  onDelete,
}: {
  item: PeopleActivityItem | null;
  onClose: () => void;
  onDelete: (item: PeopleActivityItem) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <Sheet open={Boolean(item)} onClose={onClose} label={item?.title ?? ""}>
      {item && (
        <div className="space-y-3">
          <div className="px-1">
            <p className="truncate text-base font-bold text-ink">{item.title}</p>
            {item.subtitle && <p className="text-xs text-muted">{item.subtitle}</p>}
          </div>
          <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface">
            {item.linkTo && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(item.linkTo!);
                }}
                className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-ink transition hover:bg-canvas/70"
              >
                <PencilSimpleIcon size={20} weight="regular" className="text-muted" />
                <span>{t("friendsDetail.entryEditAction")}</span>
              </button>
            )}
            {item.deletable && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onDelete(item);
                }}
                className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold text-owe-600 transition hover:bg-owe-50"
              >
                <TrashIcon size={20} weight="regular" />
                <span>{t("friendsDetail.entryDeleteAction")}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}
