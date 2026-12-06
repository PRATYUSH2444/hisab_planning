import { ApiError, resolveApiUrl, uploadPayClaimProof, usePublicLink, useSubmitPublicPayClaim } from "@hisab/api-client";
import type { PaymentMethod } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  CameraIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  DeviceMobileIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { inputClass } from "../components/controls";
import { ErrorNote } from "../components/feedback";
import { Card, PrimaryButton } from "../components/Screen";
import { RAIL_LABEL, cn, methodsForCurrency } from "../lib/format";
import { extractPaymentScreenshotHint } from "../lib/ocrClient";

export default function PublicPay() {
  const { token } = useParams();
  const { t, i18n } = useTranslation();
  const q = usePublicLink(token);
  const submitClaim = useSubmitPublicPayClaim(token ?? "");
  const fileRef = useRef<HTMLInputElement>(null);

  const [waking, setWaking] = useState(false);
  const [amountText, setAmountText] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("upi");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [claimSent, setClaimSent] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [proofKey, setProofKey] = useState<string | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [proofErr, setProofErr] = useState<Error | null>(null);

  useEffect(() => {
    return () => {
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    };
  }, [proofPreviewUrl]);

  // Prevent search engine indexing
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);

  useEffect(() => {
    if (!q.isPending) {
      setWaking(false);
      return;
    }
    const timer = setTimeout(() => setWaking(true), 600);
    return () => clearTimeout(timer);
  }, [q.isPending]);

  const payData = q.data?.kind === "pay" ? q.data : null;

  useEffect(() => {
    if (payData && !amountText && payData.amountDueMinor > 0) {
      setAmountText(amountToText(payData.amountDueMinor, payData.currency));
    }
    if (payData) {
      setMethod(methodsForCurrency(payData.currency)[0]!);
    }
  }, [payData?.amountDueMinor, payData?.currency]);

  const handleScreenshot = async (file: File) => {
    if (!token) return;
    setOcrBusy(true);
    setProofErr(null);
    const localUrl = URL.createObjectURL(file);
    setProofPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return localUrl;
    });
    try {
      const [hint, uploaded] = await Promise.all([
        extractPaymentScreenshotHint(file).catch(() => ({ amountText: null, reference: null })),
        uploadPayClaimProof(token, file),
      ]);
      if (hint.amountText) setAmountText(hint.amountText);
      if (hint.reference) setReference(hint.reference);
      setProofKey(uploaded.key);
    } catch (err) {
      setProofKey(null);
      setProofPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setProofErr(err instanceof Error ? err : new Error(t("errors.generic")));
    } finally {
      setOcrBusy(false);
    }
  };

  const currency = payData?.currency ?? "INR";
  const methodList = methodsForCurrency(currency);
  const parsedAmount = parseAmount(amountText, currency);
  const payeeRail = payData?.payeePaymentRail ?? (payData?.payeeUpiId ? "upi" : null);
  const upiUri =
    payData?.payeeUpiId &&
    payeeRail === "upi" &&
    payData.currency === "INR" &&
    (parsedAmount ?? payData.amountDueMinor) > 0
      ? `upi://pay?pa=${encodeURIComponent(payData.payeeUpiId)}&pn=${encodeURIComponent(payData.payeeName)}&am=${amountToText(parsedAmount ?? payData.amountDueMinor, "INR")}&cu=INR`
      : null;

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-md items-center gap-2.5 px-4">
          <LogoMark size={28} />
          <p className="flex-1 text-base font-extrabold tracking-tight">{t("app.name")}</p>
          <ThemeToggle />
          <LanguageToggle />
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-6">
        {q.isPending && (
          <Card className="space-y-3 p-6 text-center">
            <div className="mx-auto h-5 w-32 animate-pulse rounded bg-line" />
            <div className="mx-auto h-10 w-44 animate-pulse rounded bg-line" />
            {waking && (
              <div className="pt-2 text-xs text-muted">
                <p className="font-bold text-ink">{t("publicPay.waking")}</p>
                <p className="mt-1">{t("publicPay.wakingHint")}</p>
              </div>
            )}
          </Card>
        )}

        {q.isError && (
          <Card className="space-y-3 p-6 text-center">
            <WarningCircleIcon size={34} className="mx-auto text-owe-600" />
            <p className="text-base font-extrabold">
              {q.error instanceof ApiError && q.error.status === 404 ? t("publicPay.notFoundTitle") : t("errors.load")}
            </p>
            <PrimaryButton onClick={() => void q.refetch()}>{t("common.retry")}</PrimaryButton>
          </Card>
        )}

        {payData && (payData.status === "expired" || payData.status === "revoked") && (
          <Card className="space-y-2 p-6 text-center">
            <ClockIcon size={34} className="mx-auto text-muted" />
            <h1 className="text-lg font-extrabold">
              {payData.status === "expired" ? t("publicPay.expiredTitle") : t("publicPay.revokedTitle")}
            </h1>
            <p className="text-xs text-muted">{t("errors.link_inactive")}</p>
          </Card>
        )}

        {payData && payData.status === "active" && (
          <div className="space-y-4">
            <Card className="space-y-3 p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-muted">
                {t("publicPay.payTo", { name: payData.payeeName })}
              </p>
              {payData.amountDueMinor === 0 ? (
                <div className="flex items-center gap-2 py-2 text-owed-700">
                  <CheckCircleIcon size={24} weight="fill" />
                  <p className="font-bold">{t("publicPay.settledAlready")}</p>
                </div>
              ) : (
                <>
                  <p className="text-xs text-muted">{t("publicPay.liveBalance")}</p>
                  <p className="num text-4xl font-extrabold text-ink">
                    {formatMoney(payData.amountDueMinor, payData.currency, i18n.language)}
                  </p>
                </>
              )}

              {payData.breakdown.length > 0 && (
                <div className="divide-y divide-line rounded-md border border-line bg-canvas text-xs">
                  {payData.breakdown.map((b, idx) => (
                    <div key={idx} className="flex items-center justify-between px-3 py-2">
                      <span className="truncate font-semibold text-ink">{b.label}</span>
                      <span className="num font-bold text-ink">{formatMoney(b.amountMinor, payData.currency, i18n.language)}</span>
                    </div>
                  ))}
                </div>
              )}

              {(upiUri || payData.payeeUpiId || payData.payeeQrUrl) && (
                <div className="space-y-3 border-t border-line pt-4 text-center">
                  {upiUri && (
                    <>
                      <a
                        href={upiUri}
                        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-ink px-4 text-sm font-bold text-canvas transition hover:opacity-90"
                      >
                        <DeviceMobileIcon size={18} weight="bold" />
                        {t("publicPay.payUpi", {
                          amount: formatMoney(parsedAmount ?? payData.amountDueMinor, "INR", i18n.language),
                        })}
                      </a>
                      <div className="inline-flex flex-col items-center gap-1.5 rounded-md border border-line bg-white p-3">
                        <QRCodeSVG value={upiUri} size={148} />
                        <span className="text-[11px] font-semibold text-zinc-600">{t("publicPay.orScanQr")}</span>
                      </div>
                    </>
                  )}
                  {!upiUri && payData.payeeQrUrl && (
                    <div className="inline-flex flex-col items-center gap-1.5 rounded-md border border-line bg-white p-3">
                      <img src={resolveApiUrl(payData.payeeQrUrl)} alt="Payment QR" className="max-h-52 w-auto object-contain" />
                      <span className="text-[11px] font-semibold text-zinc-600">{t("publicPay.scanStaticQr")}</span>
                    </div>
                  )}
                  {payData.payeeUpiId && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2 text-xs">
                      <span className="truncate font-mono font-semibold text-ink">
                        {payeeRail && (
                          <span className="mr-1.5 rounded bg-surface px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase text-muted">
                            {RAIL_LABEL[payeeRail]}
                          </span>
                        )}
                        {payData.payeeUpiId}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(payData.payeeUpiId!).catch(() => {});
                          setCopiedUpi(true);
                          setTimeout(() => setCopiedUpi(false), 1800);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 font-bold text-ink hover:border-ink"
                      >
                        {copiedUpi ? <CheckIcon size={12} weight="bold" /> : <CopyIcon size={12} weight="bold" />}
                        {copiedUpi ? t("publicPay.copiedHandle") : t("publicPay.copyHandle")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </Card>

            {claimSent || payData.pendingClaims.length > 0 ? (
              <Card className="space-y-2 border-owed-700/40 bg-owed-50 p-5 text-center">
                <CheckCircleIcon size={32} weight="fill" className="mx-auto text-owed-700" />
                <h2 className="text-base font-extrabold text-ink">{t("publicPay.claimedTitle")}</h2>
                <p className="text-xs text-muted">{t("publicPay.claimedBody", { name: payData.payeeName })}</p>
              </Card>
            ) : (
              <Card className="space-y-3.5 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold text-ink">{t("publicPay.ivePaid")}</h2>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void handleScreenshot(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={ocrBusy}
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[11px] font-bold text-ink hover:border-ink"
                  >
                    <CameraIcon size={14} weight="bold" />
                    {ocrBusy ? t("common.loading") : t("publicPay.scanScreenshot")}
                  </button>
                </div>
                <p className="text-[11px] text-muted">{t("publicPay.scanHint")}</p>

                {proofPreviewUrl && proofKey && (
                  <div className="flex items-center gap-3 rounded-md border border-owed-300/50 bg-owed-50/70 p-2.5">
                    <img src={proofPreviewUrl} alt="Payment proof" className="size-12 shrink-0 rounded border border-line object-cover" />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1 text-xs font-bold text-owed-700">
                        <CheckCircleIcon size={14} weight="fill" />
                        {t("publicPay.proofAttached")}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setProofKey(null);
                          setProofPreviewUrl((prev) => {
                            if (prev) URL.revokeObjectURL(prev);
                            return null;
                          });
                        }}
                        className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-owe-600"
                      >
                        <XIcon size={11} weight="bold" />
                        {t("publicPay.proofRemove")}
                      </button>
                    </div>
                  </div>
                )}

                <ErrorNote error={proofErr} />

                <input
                  inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
                  value={amountText}
                  onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                  placeholder={t("expense.amount")}
                  className={inputClass}
                />

                <div className="grid grid-cols-4 gap-1.5">
                  {methodList.map((m) => (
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
                  maxLength={80}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={t("publicPay.utrPlaceholder")}
                  className={inputClass}
                />

                <input
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("settle.note")}
                  className={inputClass}
                />

                <ErrorNote error={submitClaim.error} />
                <PrimaryButton
                  disabled={!parsedAmount || submitClaim.isPending || ocrBusy}
                  onClick={() =>
                    submitClaim.mutate(
                      {
                        amount: parsedAmount!,
                        method,
                        reference: reference.trim() || null,
                        note: note.trim() || null,
                        payerName: payData.payerName,
                        proofKey,
                      },
                      { onSuccess: () => setClaimSent(true) },
                    )
                  }
                >
                  {t("publicPay.ivePaid")}
                </PrimaryButton>
              </Card>
            )}
          </div>
        )}

        <p className="mt-6 text-center text-[11px] font-semibold text-muted">{t("publicPay.poweredBy")}</p>
      </main>
    </div>
  );
}
