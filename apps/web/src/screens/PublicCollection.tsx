import { ApiError, resolveApiUrl, usePublicLink, useSubmitPublicCollectionPay } from "@hisab/api-client";
import type { PaymentMethod, PublicCollectionDetail } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  ArrowUpRightIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  MinusIcon,
  PlusIcon,
  UsersThreeIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams } from "react-router";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { Card, PrimaryButton } from "../components/Screen";
import { inputClass } from "../components/controls";
import { ErrorNote } from "../components/feedback";
import { RAIL_LABEL, cn, methodsForCurrency } from "../lib/format";

export default function PublicCollection() {
  const { token } = useParams();
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const linkQuery = usePublicLink(token);
  const submitPay = useSubmitPublicCollectionPay(token ?? "");

  const [tab, setTab] = useState<"pay" | "activity">("pay");
  const [name, setName] = useState("");
  const [amountText, setAmountText] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [method, setMethod] = useState<PaymentMethod>("upi");
  const [refText, setRefText] = useState("");
  const [noteText, setNoteText] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);

  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  useEffect(() => {
    if (linkQuery.data?.kind === "collection") {
      if (!name && linkQuery.data.viewerName) {
        setName(linkQuery.data.viewerName);
      }
      if (!amountText) {
        const def = linkQuery.data.perHeadAmount ?? linkQuery.data.targetAmount ?? 0;
        if (def > 0) setAmountText(amountToText(def, linkQuery.data.currency));
      }
      setMethod(methodsForCurrency(linkQuery.data.currency)[0]!);
    }
  }, [linkQuery.data]);

  const data = linkQuery.data as PublicCollectionDetail | undefined;
  const isFixedPerHead = Boolean(data && data.mode === "per_head" && data.perHeadAmount && data.perHeadAmount > 0);
  const effectiveAmtMinor = data
    ? isFixedPerHead && data.perHeadAmount
      ? data.perHeadAmount * quantity
      : (parseAmount(amountText, data.currency) ?? 0)
    : 0;

  const spends = data?.entries.filter((e) => e.isSpend) ?? [];
  const contributors = data?.entries.filter((e) => !e.isSpend) ?? [];
  const loginNext = encodeURIComponent(location.pathname + location.search);

  return (
    <div className="min-h-dvh bg-canvas px-4 py-6">
      <div className="mx-auto max-w-md space-y-3.5">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LogoMark size={28} />
            <span className="font-extrabold tracking-tight text-ink">Hisab</span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle />
          </div>
        </header>

        {linkQuery.isPending && (
          <Card className="p-8 text-center">
            <p className="text-base font-extrabold text-ink">{t("publicPay.waking")}</p>
            <p className="mt-1 text-xs text-muted">{t("publicPay.wakingHint")}</p>
          </Card>
        )}

        {linkQuery.isError && (
          <Card className="p-8 text-center space-y-2">
            <WarningCircleIcon size={36} weight="duotone" className="mx-auto text-owe-600" />
            <p className="text-base font-extrabold text-ink">
              {linkQuery.error instanceof ApiError && linkQuery.error.status === 404
                ? t("publicPay.notFoundTitle")
                : t("publicPay.waking")}
            </p>
            <PrimaryButton onClick={() => void linkQuery.refetch()}>{t("common.retry")}</PrimaryButton>
          </Card>
        )}

        {data && data.kind === "collection" && (
          <>
            {/* Optional Login / Sync Banner */}
            <Card className="p-3">
              {data.viewerLoggedIn ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-owed-700">
                    {t("finalSpec.collections.signedInBanner", { name: data.viewerName ?? "" })}
                  </p>
                  <div className="flex items-center gap-1.5">
                    {data.viewerCanAccessCollection && (
                      <Link
                        to={`/collections/${data.collectionId}`}
                        className="rounded border border-line bg-canvas px-2.5 py-1 text-[11px] font-bold text-ink hover:border-ink"
                      >
                        {t("finalSpec.collections.viewInCollections")}
                      </Link>
                    )}
                    {data.tripId && data.viewerCanAccessCollection && (
                      <Link
                        to={`/trips/${data.tripId}`}
                        className="inline-flex items-center gap-1 rounded bg-ink px-2.5 py-1 text-[11px] font-bold text-canvas"
                      >
                        <UsersThreeIcon size={12} weight="bold" />
                        {t("finalSpec.collections.openGroupBtn")}
                      </Link>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 text-xs text-muted">{t("finalSpec.collections.guestTrackBanner")}</p>
                  <Link
                    to={`/login?next=${loginNext}`}
                    className="shrink-0 whitespace-nowrap rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-ink hover:border-ink"
                  >
                    {t("finalSpec.collections.signInToJoin")}
                  </Link>
                </div>
              )}
            </Card>

            <Card className="p-5 space-y-4">
              {/* Header */}
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted">{data.organiserName}</p>
                  {data.collectionStatus === "closed" ? (
                    <span className="rounded bg-owe-50 px-2 py-0.5 text-[10px] font-bold uppercase text-owe-600">
                      {t("finalSpec.collections.endedBadge")}
                    </span>
                  ) : (data.startDate || data.deadline) && (
                    <span className="inline-flex items-center gap-1 rounded bg-canvas px-2 py-0.5 text-[11px] font-semibold text-muted">
                      <ClockIcon size={11} />
                      {data.startDate && data.deadline
                        ? `${data.startDate} → ${data.deadline}`
                        : data.deadline
                          ? t("finalSpec.collections.activeUntil", { date: data.deadline })
                          : data.startDate}
                    </span>
                  )}
                </div>
                <h1 className="text-2xl font-extrabold text-ink">{data.title}</h1>
                {data.description && <p className="text-xs text-muted">{data.description}</p>}
                {data.tripName && (
                  <p className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                    <UsersThreeIcon size={13} weight="duotone" />
                    {data.tripName}
                  </p>
                )}
              </div>

              {/* 4-Box Live Pool Summary */}
              <div className="rounded-card border border-line bg-canvas p-3.5 space-y-2.5">
                <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                  <div className="rounded border border-line bg-surface p-2">
                    <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.collected")}</p>
                    <p className="num text-sm font-extrabold text-owed-700">
                      {formatMoney(data.collectedMinor, data.currency, i18n.language)}
                    </p>
                  </div>
                  <div className="rounded border border-line bg-surface p-2">
                    <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.spent")}</p>
                    <p className="num text-sm font-extrabold text-owe-600">
                      {formatMoney(data.spentMinor, data.currency, i18n.language)}
                    </p>
                  </div>
                  <div className="rounded border border-line bg-surface p-2">
                    <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.leftInPot")}</p>
                    <p className="num text-sm font-extrabold text-ink">
                      {formatMoney(data.remainingMinor, data.currency, i18n.language)}
                    </p>
                  </div>
                  <div className="rounded border border-line bg-surface p-2">
                    <p className="text-[10px] font-bold uppercase text-muted">{t("finalSpec.collections.tabContributors")}</p>
                    <p className="num text-sm font-extrabold text-ink">{data.contributorCount}</p>
                  </div>
                </div>
                {data.targetAmount && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className="h-full rounded-full bg-saffron-400"
                      style={{ width: `${Math.min(100, Math.round((data.collectedMinor / data.targetAmount) * 100))}%` }}
                    />
                  </div>
                )}
                {data.pendingMinor > 0 && (
                  <p className="text-center text-[11px] font-semibold text-muted">
                    {formatMoney(data.pendingMinor, data.currency, i18n.language)} awaiting organiser confirmation
                  </p>
                )}
              </div>

              {/* Tabs */}
              <div className="grid grid-cols-2 gap-1.5 rounded-md border border-line bg-canvas p-1">
                <button
                  type="button"
                  onClick={() => setTab("pay")}
                  className={cn(
                    "rounded py-2 text-xs font-bold transition",
                    tab === "pay" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink",
                  )}
                >
                  {t("finalSpec.collections.tabPay")}
                </button>
                <button
                  type="button"
                  onClick={() => setTab("activity")}
                  className={cn(
                    "rounded py-2 text-xs font-bold transition",
                    tab === "activity" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink",
                  )}
                >
                  {t("finalSpec.collections.tabActivity", { count: data.entries.length })}
                </button>
              </div>

              {data.status !== "active" ? (
                <p className="py-4 text-center text-sm font-bold text-muted">{t("errors.link_inactive")}</p>
              ) : tab === "activity" ? (
                <div className="space-y-4">
                  {/* Where money went */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      {t("finalSpec.collections.spent")} ({spends.length})
                    </p>
                    {spends.length === 0 ? (
                      <p className="rounded-md border border-line bg-canvas px-3 py-3 text-xs text-muted">
                        {t("finalSpec.collections.noSpendsYet")}
                      </p>
                    ) : (
                      <div className="divide-y divide-line rounded-md border border-line bg-canvas">
                        {spends.map((s) => (
                          <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-ink">{s.contributorName}</p>
                              {s.note && <p className="truncate text-xs text-muted">{s.note}</p>}
                            </div>
                            <span className="num shrink-0 text-sm font-extrabold text-owe-600">
                              -{formatMoney(s.amount, data.currency, i18n.language)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Who paid */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      {t("finalSpec.collections.tabContributors")} ({contributors.length})
                    </p>
                    {contributors.length === 0 ? (
                      <p className="rounded-md border border-line bg-canvas px-3 py-3 text-xs text-muted">
                        {t("finalSpec.collections.noContributorsYet")}
                      </p>
                    ) : (
                      <div className="divide-y divide-line rounded-md border border-line bg-canvas">
                        {contributors.map((c) => (
                          <div key={c.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-ink">{c.contributorName}</p>
                              <p className="truncate text-xs text-muted">
                                {c.method.toUpperCase()}
                                {c.note ? ` · ${c.note}` : ""}
                                {c.status === "pending" ? ` · ${t("finalSpec.collections.pending")}` : ""}
                              </p>
                            </div>
                            <span
                              className={cn(
                                "num shrink-0 text-sm font-extrabold",
                                c.status === "confirmed" ? "text-owed-700" : "text-muted",
                              )}
                            >
                              +{formatMoney(c.amount, data.currency, i18n.language)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {submitted ? (
                    <div className="rounded-card border border-owed-300/40 bg-owed-50 p-4 text-center space-y-2">
                      <CheckCircleIcon size={32} weight="duotone" className="mx-auto text-owed-700" />
                      <p className="text-sm font-extrabold text-owed-700">{t("publicPay.claimedTitle")}</p>
                      <p className="text-xs text-muted">{t("publicPay.claimedBody", { name: data.organiserName })}</p>
                      <button
                        type="button"
                        onClick={() => setTab("activity")}
                        className="mt-1 inline-flex items-center gap-1 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("finalSpec.collections.tabActivity", { count: data.entries.length })}
                      </button>
                    </div>
                  ) : data.collectionStatus === "closed" ? (
                    <div className="rounded-card border border-line bg-canvas p-5 text-center space-y-2">
                      <p className="text-sm font-bold text-ink">{t("errors.collection_closed")}</p>
                      <button
                        type="button"
                        onClick={() => setTab("activity")}
                        className="inline-flex items-center gap-1 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("finalSpec.collections.tabActivity", { count: data.entries.length })}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {(data.organiserUpiId || data.organiserQrUrl) && (() => {
                        const amtMinor = effectiveAmtMinor > 0 ? effectiveAmtMinor : (data.perHeadAmount ?? 0);
                        const amtNum = amtMinor > 0 ? (amtMinor / 10 ** minorDigits(data.currency)).toFixed(2) : "";
                        const rail = data.organiserPaymentRail ?? (data.organiserUpiId ? "upi" : null);
                        const upiUri =
                          data.organiserUpiId && rail === "upi" && data.currency === "INR"
                            ? `upi://pay?pa=${encodeURIComponent(data.organiserUpiId)}&pn=${encodeURIComponent(data.organiserName)}&cu=INR${amtNum ? `&am=${amtNum}` : ""}`
                            : null;
                        return (
                          <div className="flex flex-col items-center gap-2.5 rounded-card border border-line bg-canvas p-3">
                            {upiUri && (
                              <>
                                <div className="rounded bg-white p-2">
                                  <QRCodeSVG value={upiUri} size={130} />
                                </div>
                                <a
                                  href={upiUri}
                                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-ink py-2.5 text-sm font-bold text-canvas"
                                >
                                  {t("publicPay.payUpi", { amount: amtMinor ? formatMoney(amtMinor, data.currency, i18n.language) : "" })}
                                  <ArrowUpRightIcon size={15} weight="bold" />
                                </a>
                              </>
                            )}
                            {!upiUri && data.organiserQrUrl && (
                              <div className="flex flex-col items-center gap-1.5">
                                <div className="rounded bg-white p-2">
                                  <img src={resolveApiUrl(data.organiserQrUrl)} alt="Payment QR" className="max-h-48 w-auto object-contain" />
                                </div>
                                <span className="text-[11px] font-semibold text-muted">{t("publicPay.scanStaticQr")}</span>
                              </div>
                            )}
                            {data.organiserUpiId && (
                              <div className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 py-2 text-xs">
                                <span className="truncate font-mono font-semibold text-ink">
                                  {rail && (
                                    <span className="mr-1.5 rounded bg-canvas px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase text-muted">
                                      {RAIL_LABEL[rail]}
                                    </span>
                                  )}
                                  {data.organiserUpiId}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(data.organiserUpiId!).catch(() => {});
                                    setCopiedUpi(true);
                                    setTimeout(() => setCopiedUpi(false), 1800);
                                  }}
                                  className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-canvas px-2 py-1 font-bold text-ink hover:border-ink"
                                >
                                  {copiedUpi ? <CheckIcon size={12} weight="bold" /> : <CopyIcon size={12} weight="bold" />}
                                  {copiedUpi ? t("publicPay.copiedHandle") : t("publicPay.copyHandle")}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t("finalSpec.claim.yourNamePlaceholder")}
                        className={inputClass}
                      />

                      {isFixedPerHead && data.perHeadAmount ? (
                        <div className="rounded-md border border-line bg-canvas p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="text-xs font-bold text-ink">
                                {t("finalSpec.collections.fixedPerHeadHint", {
                                  amount: formatMoney(data.perHeadAmount, data.currency, i18n.language),
                                })}
                              </p>
                              <p className="text-[11px] text-muted">{t("finalSpec.collections.quantityLabel")}</p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={quantity <= 1}
                                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                                className="inline-flex size-8 items-center justify-center rounded border border-line bg-surface text-ink disabled:opacity-40"
                                aria-label="Decrease"
                              >
                                <MinusIcon size={14} weight="bold" />
                              </button>
                              <span className="num min-w-[3.5rem] text-center text-xs font-extrabold text-ink">
                                {quantity === 1
                                  ? t("finalSpec.collections.personOne")
                                  : t("finalSpec.collections.personMany", { count: quantity })}
                              </span>
                              <button
                                type="button"
                                disabled={quantity >= 20}
                                onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                                className="inline-flex size-8 items-center justify-center rounded border border-line bg-surface text-ink disabled:opacity-40"
                                aria-label="Increase"
                              >
                                <PlusIcon size={14} weight="bold" />
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between border-t border-line pt-2 text-sm font-extrabold">
                            <span className="text-muted">Total</span>
                            <span className="num text-ink">{formatMoney(effectiveAmtMinor, data.currency, i18n.language)}</span>
                          </div>
                        </div>
                      ) : (
                        <input
                          inputMode={minorDigits(data.currency) > 0 ? "decimal" : "numeric"}
                          value={amountText}
                          onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                          placeholder={`${data.currency} amount`}
                          className={inputClass}
                        />
                      )}

                      <div className="grid grid-cols-3 gap-2">
                        {methodsForCurrency(data.currency).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setMethod(m)}
                            className={cn(
                              "rounded-md border py-2 text-xs font-bold",
                              method === m ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted",
                            )}
                          >
                            {t(`settle.methods.${m}`)}
                          </button>
                        ))}
                      </div>
                      <input
                        value={refText}
                        onChange={(e) => setRefText(e.target.value)}
                        placeholder={t("publicPay.utrPlaceholder")}
                        className={inputClass}
                      />
                      <input
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder="Note (optional, e.g. Paid via GPay)"
                        className={inputClass}
                      />
                      <ErrorNote error={submitPay.error} />
                      <PrimaryButton
                        disabled={!name.trim() || effectiveAmtMinor <= 0 || submitPay.isPending}
                        onClick={() => {
                          if (effectiveAmtMinor <= 0) return;
                          submitPay.mutate(
                            {
                              contributorName: name.trim(),
                              amount: effectiveAmtMinor,
                              quantity: isFixedPerHead ? quantity : undefined,
                              method,
                              reference: refText.trim() || null,
                              note: noteText.trim() || null,
                            },
                            { onSuccess: () => setSubmitted(true) },
                          );
                        }}
                      >
                        {t("finalSpec.collections.markPaid")}
                      </PrimaryButton>
                    </div>
                  )}
                </>
              )}
            </Card>
          </>
        )}

        <p className="text-center text-[11px] font-semibold text-muted">{t("publicPay.poweredBy")}</p>
      </div>
    </div>
  );
}
