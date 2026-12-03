import { ApiError, resolveApiUrl, usePublicLink, useSubmitPublicCollectionPay } from "@hisab/api-client";
import type { PaymentMethod, PublicCollectionDetail } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import { ArrowUpRightIcon, CheckCircleIcon, CheckIcon, CopyIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { Card, PrimaryButton } from "../components/Screen";
import { inputClass } from "../components/controls";
import { ErrorNote } from "../components/feedback";
import { RAIL_LABEL, cn, methodsForCurrency } from "../lib/format";

export default function PublicCollection() {
  const { token } = useParams();
  const { t, i18n } = useTranslation();
  const linkQuery = usePublicLink(token);
  const submitPay = useSubmitPublicCollectionPay(token ?? "");

  const [name, setName] = useState("");
  const [amountText, setAmountText] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("upi");
  const [refText, setRefText] = useState("");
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
      if (!amountText) {
        const def = linkQuery.data.perHeadAmount ?? linkQuery.data.targetAmount ?? 0;
        if (def > 0) setAmountText(amountToText(def, linkQuery.data.currency));
      }
      setMethod(methodsForCurrency(linkQuery.data.currency)[0]!);
    }
  }, [linkQuery.data]);

  const data = linkQuery.data as PublicCollectionDetail | undefined;

  return (
    <div className="min-h-dvh bg-canvas px-4 py-6">
      <div className="mx-auto max-w-md space-y-4">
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
            {data.status !== "active" ? (
              <Card className="p-8 text-center">
                <p className="text-base font-extrabold text-ink">
                  {data.status === "revoked" ? t("publicPay.revokedTitle") : t("publicPay.expiredTitle")}
                </p>
              </Card>
            ) : (
              <Card className="p-5 space-y-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-muted">{data.organiserName}</p>
                  <h1 className="mt-1 text-2xl font-extrabold text-ink">{data.title}</h1>
                  {data.deadline && <p className="text-xs text-muted">Due {data.deadline}</p>}
                </div>

                <div className="rounded-card border border-line bg-canvas p-4 space-y-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-bold text-muted">{t("finalSpec.collections.collected")}</span>
                    <span className="num text-xl font-extrabold text-owed-700">
                      {formatMoney(data.collectedMinor, data.currency, i18n.language)}
                      {data.targetAmount ? ` / ${formatMoney(data.targetAmount, data.currency, i18n.language)}` : ""}
                    </span>
                  </div>
                  {data.targetAmount && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full bg-saffron-400"
                        style={{ width: `${Math.min(100, Math.round((data.collectedMinor / data.targetAmount) * 100))}%` }}
                      />
                    </div>
                  )}
                  <p className="text-xs text-muted">{data.contributorCount} contributors</p>
                </div>

                {submitted ? (
                  <div className="rounded-card border border-owed-300/40 bg-owed-50 p-4 text-center space-y-1.5">
                    <CheckCircleIcon size={32} weight="duotone" className="mx-auto text-owed-700" />
                    <p className="text-sm font-extrabold text-owed-700">{t("publicPay.claimedTitle")}</p>
                    <p className="text-xs text-muted">{t("publicPay.claimedBody", { name: data.organiserName })}</p>
                  </div>
                ) : data.collectionStatus === "closed" ? (
                  <p className="py-4 text-center text-sm font-bold text-muted">{t("finalSpec.collections.closedBadge")}</p>
                ) : (
                  <div className="space-y-3">
                    {(data.organiserUpiId || data.organiserQrUrl) && (() => {
                      const amtMinor = parseAmount(amountText, data.currency) ?? data.perHeadAmount ?? 0;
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
                    <input
                      inputMode={minorDigits(data.currency) > 0 ? "decimal" : "numeric"}
                      value={amountText}
                      onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                      placeholder={`${data.currency} amount`}
                      className={inputClass}
                    />
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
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
                    <ErrorNote error={submitPay.error} />
                    <PrimaryButton
                      disabled={!name.trim() || !parseAmount(amountText, data.currency) || submitPay.isPending}
                      onClick={() => {
                        const amt = parseAmount(amountText, data.currency);
                        if (!amt) return;
                        submitPay.mutate(
                          { contributorName: name.trim(), amount: amt, method, reference: refText.trim() || null },
                          { onSuccess: () => setSubmitted(true) },
                        );
                      }}
                    >
                      {t("finalSpec.collections.markPaid")}
                    </PrimaryButton>
                  </div>
                )}
              </Card>
            )}
          </>
        )}

        <p className="text-center text-[11px] font-semibold text-muted">{t("publicPay.poweredBy")}</p>
      </div>
    </div>
  );
}
