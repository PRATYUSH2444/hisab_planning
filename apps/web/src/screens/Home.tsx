import {
  useConfirmLoan,
  useConfirmPayClaim,
  useConfirmRepayment,
  useFriendLedgers,
  usePostRecurringBill,
  useTodayFeed,
  useTrips,
  useUser,
} from "@hisab/api-client";
import { isTripSettled, type TodayItem } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount } from "@hisab/core";
import {
  ArrowRightIcon,
  ArrowsLeftRightIcon,
  BellRingingIcon,
  CameraIcon,
  CheckCircleIcon,
  CompassIcon,
  EyeIcon,
  EyeSlashIcon,
  HandCoinsIcon,
  PlusIcon,
  ReceiptIcon,
  SparkleIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { EmptyState, LoadError, Loading, Sheet } from "../components/feedback";
import { inputClass } from "../components/controls";
import { LogoArcs } from "../components/Logo";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { TripRow } from "../components/TripRow";
import { firstName } from "../lib/format";

export function NewTripLink() {
  const { t } = useTranslation();
  return (
    <Link to="/trips/new" className="inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-sm font-bold text-canvas transition hover:opacity-90">
      <PlusIcon size={17} weight="bold" />
      {t("trips.create")}
    </Link>
  );
}

export function Home() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const me = useUser();
  const trips = useTrips();
  const friendLedgers = useFriendLedgers();
  const today = useTodayFeed();
  const confirmClaim = useConfirmPayClaim();
  const confirmLoan = useConfirmLoan();
  const confirmRepayment = useConfirmRepayment();
  const postRecurring = usePostRecurringBill();
  const [showSettled, setShowSettled] = useState(false);
  const [aiQuery, setAiQuery] = useState("");
  const [dueRecurring, setDueRecurring] = useState<TodayItem | null>(null);
  const [varAmountText, setVarAmountText] = useState("");

  const owed: Record<string, number> = {};
  const owe: Record<string, number> = {};
  // Prefer friend-level totals across groups + confirmed Udhaar when loaded; fall back to trips summary while pending
  if (friendLedgers.data) {
    for (const f of friendLedgers.data) {
      for (const [cur, v] of Object.entries(f.nets)) {
        if (v > 0) owed[cur] = (owed[cur] ?? 0) + v;
        else if (v < 0) owe[cur] = (owe[cur] ?? 0) - v;
      }
    }
  } else {
    for (const g of trips.data ?? []) {
      for (const [cur, v] of Object.entries(g.mine)) {
        if (v > 0) owed[cur] = (owed[cur] ?? 0) + v;
        else owe[cur] = (owe[cur] ?? 0) - v;
      }
    }
  }
  const main = me.currency;
  const mainNet = (owed[main] ?? 0) - (owe[main] ?? 0);
  const others = [...new Set([...Object.keys(owed), ...Object.keys(owe)])]
    .filter((cur) => cur !== main)
    .map((cur) => [cur, (owed[cur] ?? 0) - (owe[cur] ?? 0)] as const)
    .filter(([, v]) => v !== 0);

  const allTrips = trips.data ?? [];
  const hasTrips = allTrips.length > 0;
  const settled = allTrips.filter(isTripSettled);
  const active = allTrips.filter((g) => !isTripSettled(g));
  const primaryTrip = active[0] ?? allTrips[0];

  const quickActions = [
    {
      key: "add",
      icon: ReceiptIcon,
      to: primaryTrip ? `/trips/${primaryTrip.id}/expenses/new` : "/trips/new",
    },
    {
      key: "scan",
      icon: CameraIcon,
      to: primaryTrip ? `/trips/${primaryTrip.id}/expenses/new?scan=1` : "/trips/new",
    },
    {
      key: "settle",
      icon: ArrowsLeftRightIcon,
      to: primaryTrip ? `/trips/${primaryTrip.id}/settle` : "/trips",
    },
    {
      key: "explore",
      icon: CompassIcon,
      to: "/explore",
    },
  ] as const;

  return (
    <Screen tabs addExpenseFor={hasTrips ? true : undefined}>
      {/* Personalized Greeting Header */}
      <Link to="/account" className="group flex items-center gap-3 px-1">
        <Avatar id={me.id} name={me.name} avatar={me.avatar} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-extrabold tracking-tight text-ink group-hover:underline">
            {t("home.greeting", { name: firstName(me.name) })}
          </p>
          <p className="truncate text-xs text-muted">{me.email}</p>
        </div>
      </Link>

      {/* Inverted Obsidian Balance Hero Card */}
      <div className="relative mt-4 overflow-hidden rounded-card border border-zinc-800 bg-[#0b0b0e] p-5 text-white shadow-float dark:border-line dark:bg-surface dark:shadow-card">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-10 -top-12 size-44 rounded-full bg-saffron-400/[0.06] blur-2xl"
        />
        <LogoArcs className="pointer-events-none absolute -right-12 -top-14 size-52 text-white/[0.04]" />

        <div className="relative flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              {mainNet === 0 ? t("home.allSettled") : mainNet > 0 ? t("home.overall") : t("home.overallOwe")}
            </p>
            <p className="num mt-1 text-4xl font-extrabold tracking-tight text-white">{formatMoney(Math.abs(mainNet), main, lang)}</p>
          </div>
          <span className="rounded border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] font-bold tracking-wider text-zinc-300">
            {main}
          </span>
        </div>

        <div className="relative mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-md border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{t("home.youAreOwed")}</p>
            <p className="num mt-0.5 text-lg font-extrabold text-owed-300">{formatMoney(owed[main] ?? 0, main, lang)}</p>
          </div>
          <div className="rounded-md border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{t("home.youOwe")}</p>
            <p className="num mt-0.5 text-lg font-extrabold text-owe-300">{formatMoney(owe[main] ?? 0, main, lang)}</p>
          </div>
        </div>

        {others.length > 0 && (
          <p className="relative mt-4 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            {t("home.otherCurrencies")}
            {others.map(([cur, v]) => (
              <span key={cur} className={`num rounded border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-bold ${v > 0 ? "text-owed-300" : "text-owe-300"}`}>
                {formatMoney(v, cur, lang, { signed: true })}
              </span>
            ))}
          </p>
        )}
      </div>

      {/* 4 Quick Actions Grid */}
      <div className="mt-4 grid grid-cols-4 gap-2">
        {quickActions.map(({ key, icon: Glyph, to }) => (
          <Link
            key={key}
            to={to}
            className="group flex flex-col items-center gap-1.5 rounded-card border border-line bg-surface px-1.5 py-3 text-center shadow-card transition hover:border-ink/40 active:scale-[0.98]"
          >
            <span className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-canvas text-ink transition group-hover:bg-ink group-hover:text-canvas">
              <Glyph size={18} weight="duotone" />
            </span>
            <span className="truncate text-[11px] font-bold text-ink">{t(`home.actions.${key}`)}</span>
          </Link>
        ))}
      </div>

      {/* Quick AI Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (aiQuery.trim()) navigate(`/explore?q=${encodeURIComponent(aiQuery.trim())}`);
        }}
        className="mt-4 flex items-center gap-2 rounded-card border border-line bg-surface p-1.5 pl-3.5 shadow-card focus-within:border-ink"
      >
        <SparkleIcon size={17} weight="duotone" className="shrink-0 text-saffron-400" />
        <input
          value={aiQuery}
          onChange={(e) => setAiQuery(e.target.value)}
          placeholder={t("home.askAiPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
        />
        <button
          type="submit"
          aria-label={t("ai.send")}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded border border-line bg-canvas text-ink transition hover:border-ink hover:bg-ink hover:text-canvas"
        >
          <ArrowRightIcon size={14} weight="bold" />
        </button>
      </form>

      {/* Today Actionable Feed */}
      {(today.data ?? []).length > 0 && (
        <section>
          <SectionTitle aside={<Link to="/friends" className="text-xs font-bold text-ink underline">{t("nav.friends")}</Link>}>
            {t("today.title")}
          </SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {(today.data ?? []).slice(0, 5).map((item) => {
              const handleInlineConfirm = () => {
                if (item.claimId) confirmClaim.mutate(item.claimId);
                else if (item.loanId && item.kind === "loan_confirm_needed") confirmLoan.mutate(item.loanId);
                else if (item.repaymentId) confirmRepayment.mutate(item.repaymentId);
              };
              const isInlineConfirm =
                item.kind === "pay_claim_confirm" ||
                item.kind === "loan_confirm_needed" ||
                item.kind === "repayment_confirm_needed";
              const targetUrl = item.friendKey
                ? `/friends/${encodeURIComponent(item.friendKey)}`
                : item.loanId
                  ? `/loans/${item.loanId}`
                  : "/friends";

              return (
                <div key={item.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                    {item.kind === "nudge_ready" || item.kind === "nudge_reminder" ? (
                      <BellRingingIcon size={17} weight="duotone" className="text-saffron-400" />
                    ) : (
                      <HandCoinsIcon size={17} weight="duotone" />
                    )}
                  </span>
                  <Link to={targetUrl} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{item.title}</p>
                    <p className="truncate text-xs text-muted">{item.subtitle}</p>
                  </Link>
                  {isInlineConfirm ? (
                    <button
                      type="button"
                      onClick={handleInlineConfirm}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
                    >
                      {t("today.confirm")}
                    </button>
                  ) : item.kind === "recurring_due" && item.recurringId ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDueRecurring(item);
                        setVarAmountText(
                          item.amountMinor && item.currency ? amountToText(item.amountMinor, item.currency) : "",
                        );
                      }}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
                    >
                      {t("phase5.postNow")}
                    </button>
                  ) : (
                    <Link
                      to={targetUrl}
                      className="shrink-0 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink hover:border-ink"
                    >
                      {item.kind === "you_owe_friend"
                        ? t("today.pay")
                        : item.kind === "nudge_ready" || item.kind === "nudge_reminder"
                          ? t("today.nudge")
                          : t("today.review")}
                    </Link>
                  )}
                </div>
              );
            })}
          </Card>
        </section>
      )}

      {trips.isPending ? (
        <Loading />
      ) : trips.isError ? (
        <LoadError error={trips.error} onRetry={() => void trips.refetch()} />
      ) : !hasTrips ? (
        <EmptyState title={t("home.emptyTitle")} text={t("home.emptyText")} action={<NewTripLink />} />
      ) : (
        <>
          <SectionTitle
            aside={
              settled.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowSettled((s) => !s)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-ink hover:underline"
                >
                  {showSettled ? (
                    <>
                      <EyeSlashIcon size={14} weight="bold" />
                      {t("home.hideSettled")}
                    </>
                  ) : (
                    <>
                      <EyeIcon size={14} weight="bold" />
                      {t("home.showSettled", { count: settled.length })}
                    </>
                  )}
                </button>
              ) : undefined
            }
          >
            {t("home.trips")}
          </SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {active.length > 0 ? (
              <>
                {active.map((g) => (
                  <TripRow key={g.id} trip={g} />
                ))}
                {showSettled && settled.map((g) => <TripRow key={g.id} trip={g} />)}
              </>
            ) : showSettled ? (
              settled.map((g) => <TripRow key={g.id} trip={g} />)
            ) : (
              <div className="flex flex-col items-center px-4 py-8 text-center">
                <CheckCircleIcon size={40} weight="duotone" className="text-owed-700" />
                <p className="mt-2 text-sm font-bold text-ink">{t("home.allSettledTitle")}</p>
                <p className="mt-0.5 text-xs text-muted">{t("home.allSettledText")}</p>
              </div>
            )}
          </Card>
        </>
      )}

      <Sheet open={Boolean(dueRecurring)} onClose={() => setDueRecurring(null)} label={t("phase5.postNow")}>
        {dueRecurring && (() => {
          const cur = dueRecurring.currency ?? me.currency;
          const parsedAmt = parseAmount(varAmountText, cur);
          return (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-extrabold">{dueRecurring.title}</h2>
                <p className="text-xs text-muted">{dueRecurring.subtitle}</p>
              </div>
              <input
                inputMode={minorDigits(cur) > 0 ? "decimal" : "numeric"}
                autoFocus
                value={varAmountText}
                onChange={(e) => setVarAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={`${cur} amount`}
                className={inputClass}
              />
              <PrimaryButton
                disabled={!parsedAmt || postRecurring.isPending}
                onClick={() =>
                  postRecurring.mutate(
                    { id: dueRecurring.recurringId!, amount: parsedAmt! },
                    { onSuccess: () => setDueRecurring(null) },
                  )
                }
              >
                {t("phase5.postNow")}
                {parsedAmt ? ` · ${formatMoney(parsedAmt, cur, lang)}` : ""}
              </PrimaryButton>
            </div>
          );
        })()}
      </Sheet>
    </Screen>
  );
}
