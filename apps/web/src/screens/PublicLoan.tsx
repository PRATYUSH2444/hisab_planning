import { ApiError, usePublicLink, useSubmitPublicLoanConfirm } from "@hisab/api-client";
import { formatMoney } from "@hisab/core";
import { CheckCircleIcon, ClockIcon, WarningCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { LanguageToggle } from "../components/LanguageToggle";
import { LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { ErrorNote } from "../components/feedback";
import { Card, PrimaryButton } from "../components/Screen";

export default function PublicLoan() {
  const { token } = useParams();
  const { t, i18n } = useTranslation();
  const q = usePublicLink(token);
  const act = useSubmitPublicLoanConfirm(token ?? "");
  const [waking, setWaking] = useState(false);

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

  const loanData = q.data?.kind === "loan" ? q.data : null;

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
            {waking && <p className="text-xs font-bold text-ink">{t("publicPay.waking")}</p>}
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

        {loanData && (loanData.status === "expired" || loanData.status === "revoked") && (
          <Card className="space-y-2 p-6 text-center">
            <ClockIcon size={34} className="mx-auto text-muted" />
            <h1 className="text-lg font-extrabold">{t("errors.link_inactive")}</h1>
          </Card>
        )}

        {loanData && loanData.status === "active" && (
          <Card className="space-y-4 p-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("publicLoan.title")}</p>
              <h1 className="mt-1 text-lg font-extrabold">
                {loanData.lenderName} → {loanData.borrowerName}
              </h1>
            </div>

            <div className="rounded-md border border-line bg-canvas p-4">
              <p className="text-xs font-bold uppercase text-muted">{t("publicLoan.principal")}</p>
              <p className="num mt-1 text-4xl font-extrabold text-ink">
                {formatMoney(loanData.principal, loanData.currency, i18n.language)}
              </p>
              {loanData.note && <p className="mt-2 text-sm font-semibold text-ink">{loanData.note}</p>}
              <p className="mt-1 text-xs text-muted">
                {t("publicLoan.date")}: {loanData.date}
                {loanData.dueDate ? ` · ${t("publicLoan.dueDate")}: ${loanData.dueDate}` : ""}
              </p>
            </div>

            <ErrorNote error={act.error} />
            {loanData.loanStatus === "pending_confirm" ? (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() => act.mutate("reject")}
                  className="inline-flex min-h-12 items-center justify-center rounded-md border border-line bg-canvas px-4 text-sm font-bold text-owe-600"
                >
                  {t("publicLoan.decline")}
                </button>
                <PrimaryButton disabled={act.isPending} onClick={() => act.mutate("confirm")}>
                  {t("publicLoan.confirm")}
                </PrimaryButton>
              </div>
            ) : loanData.confirmedByCounterparty ? (
              <div className="flex items-center gap-2 rounded-md border border-owed-700/40 bg-owed-50 p-3 text-sm font-bold text-owed-700">
                <CheckCircleIcon size={20} weight="fill" />
                {t("publicLoan.confirmedDone")}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-owe-600/40 bg-owe-50 p-3 text-sm font-bold text-owe-600">
                <XCircleIcon size={20} weight="fill" />
                {t("publicLoan.rejectedDone")}
              </div>
            )}
          </Card>
        )}

        <p className="mt-6 text-center text-[11px] font-semibold text-muted">{t("publicPay.poweredBy")}</p>
      </main>
    </div>
  );
}
