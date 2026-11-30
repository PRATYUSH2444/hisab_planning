import { useTrips } from "@hisab/api-client";
import { isTripSettled } from "@hisab/contracts";
import { EyeIcon, EyeSlashIcon, PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { EmptyState, LoadError, Loading } from "../components/feedback";
import { Card, Screen } from "../components/Screen";
import { TripRow } from "../components/TripRow";
import { NewTripLink } from "./Home";

export function Trips() {
  const { t } = useTranslation();
  const trips = useTrips();
  const [showSettled, setShowSettled] = useState(false);

  const all = trips.data ?? [];
  const has = all.length > 0;
  const settled = all.filter(isTripSettled);
  const active = all.filter((g) => !isTripSettled(g));

  return (
    <Screen tabs addExpenseFor={has ? true : undefined}>
      <div className="mb-4 flex items-center justify-between px-1">
        <h1 className="text-2xl font-extrabold tracking-tight">{t("trips.title")}</h1>
        <div className="flex items-center gap-2">
          {settled.length > 0 && active.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSettled((s) => !s)}
              className="mr-1 inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline dark:text-brand-300"
            >
              {showSettled ? <EyeSlashIcon size={14} weight="bold" /> : <EyeIcon size={14} weight="bold" />}
              {showSettled ? t("home.hideSettled") : t("home.showSettled", { count: settled.length })}
            </button>
          )}
          <Link
            to="/trips/new"
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-4 py-2 text-sm font-bold text-brand-800 hover:border-brand-300 dark:text-brand-300"
          >
            <PlusIcon size={16} weight="bold" />
            {t("trips.create")}
          </Link>
        </div>
      </div>

      {trips.isPending ? (
        <Loading />
      ) : trips.isError ? (
        <LoadError error={trips.error} onRetry={() => void trips.refetch()} />
      ) : !has ? (
        <EmptyState title={t("home.emptyTitle")} text={t("home.emptyText")} action={<NewTripLink />} />
      ) : (
        <Card className="divide-y divide-line overflow-hidden">
          {active.map((g) => (
            <TripRow key={g.id} trip={g} />
          ))}
          {showSettled && settled.map((g) => <TripRow key={g.id} trip={g} />)}
        </Card>
      )}
    </Screen>
  );
}
