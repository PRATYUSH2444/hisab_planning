import { useTrips, useUser } from "@hisab/api-client";
import { isTripSettled } from "@hisab/contracts";
import { formatMoney } from "@hisab/core";
import { CheckCircleIcon, EyeIcon, EyeSlashIcon, PlusIcon, SparkleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { EmptyState, LoadError, Loading } from "../components/feedback";
import { LogoArcs } from "../components/Logo";
import { Card, Screen, SectionTitle } from "../components/Screen";
import { TripRow } from "../components/TripRow";
import { firstName } from "../lib/format";

export function NewTripLink() {
  const { t } = useTranslation();
  return (
    <Link to="/trips/new" className="inline-flex h-12 items-center gap-2 rounded-full bg-brand-800 px-6 font-bold text-white hover:bg-brand-700">
      <PlusIcon size={18} weight="bold" />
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
  const [showSettled, setShowSettled] = useState(false);
  const [aiQuery, setAiQuery] = useState("");

  const owed: Record<string, number> = {};
  const owe: Record<string, number> = {};
  for (const g of trips.data ?? []) {
    for (const [cur, v] of Object.entries(g.mine)) {
      if (v > 0) owed[cur] = (owed[cur] ?? 0) + v;
      else owe[cur] = (owe[cur] ?? 0) - v;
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

  return (
    <Screen tabs addExpenseFor={hasTrips ? true : undefined}>
      <p className="px-1 text-sm font-medium text-muted">{t("home.greeting", { name: firstName(me.name) })}</p>

      <div className="relative mt-3 overflow-hidden rounded-card bg-brand-800 p-5 text-white shadow-float dark:border dark:border-[#35335d] dark:bg-[#232244] dark:shadow-none">
        <LogoArcs className="pointer-events-none absolute -right-14 -top-16 size-56 text-white/[0.045]" />
        <p className="text-sm font-medium text-brand-200 dark:text-muted">
          {mainNet === 0 ? t("home.allSettled") : mainNet > 0 ? t("home.overall") : t("home.overallOwe")}
        </p>
        <p className="num mt-1 text-4xl font-extrabold tracking-tight">{formatMoney(Math.abs(mainNet), main, lang)}</p>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white/[0.08] px-3.5 py-3 dark:border dark:border-white/[0.06] dark:bg-black/30">
            <p className="text-xs font-medium text-brand-200 dark:text-muted">{t("home.youAreOwed")}</p>
            <p className="num mt-0.5 text-lg font-bold text-owed-300">{formatMoney(owed[main] ?? 0, main, lang)}</p>
          </div>
          <div className="rounded-2xl bg-white/[0.08] px-3.5 py-3 dark:border dark:border-white/[0.06] dark:bg-black/30">
            <p className="text-xs font-medium text-brand-200 dark:text-muted">{t("home.youOwe")}</p>
            <p className="num mt-0.5 text-lg font-bold text-owe-300">{formatMoney(owe[main] ?? 0, main, lang)}</p>
          </div>
        </div>

        {others.length > 0 && (
          <p className="mt-4 flex flex-wrap items-center gap-2 text-xs text-brand-200 dark:text-muted">
            {t("home.otherCurrencies")}
            {others.map(([cur, v]) => (
              <span key={cur} className={`num rounded-full bg-white/[0.08] px-2.5 py-1 font-bold ${v > 0 ? "text-owed-300" : "text-owe-300"}`}>
                {formatMoney(v, cur, lang, { signed: true })}
              </span>
            ))}
          </p>
        )}
      </div>

      {/* Quick AI Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (aiQuery.trim()) navigate(`/explore?q=${encodeURIComponent(aiQuery.trim())}`);
        }}
        className="mt-4 flex items-center gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2 shadow-card"
      >
        <SparkleIcon size={20} weight="duotone" className="shrink-0 text-saffron-400" />
        <input
          value={aiQuery}
          onChange={(e) => setAiQuery(e.target.value)}
          placeholder={t("home.askAiPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
        />
      </form>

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
                  className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline dark:text-brand-300"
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
    </Screen>
  );
}
