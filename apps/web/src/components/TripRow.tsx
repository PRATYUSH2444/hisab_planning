import type { TripSummary } from "@hisab/contracts";
import { CaretRightIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { formatDateRange } from "../lib/format";
import { GroupIcon } from "./icons";
import { Money } from "./Money";

export function TripRow({ trip }: { trip: TripSummary }) {
  const { t, i18n } = useTranslation();
  const lines = Object.entries(trip.mine).sort(([a], [b]) =>
    a === trip.currency ? -1 : b === trip.currency ? 1 : a.localeCompare(b),
  );
  const dateRange = formatDateRange(trip.startDate, trip.endDate, i18n.language);

  return (
    <Link to={`/trips/${trip.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-canvas/60">
      <GroupIcon type={trip.type} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold">{trip.name}</span>
        <span className="block truncate text-sm text-muted">
          {t("common.members", { count: trip.memberCount })}
          {trip.destination && <span> · {trip.destination}</span>}
          {dateRange && <span> · {dateRange}</span>}
        </span>
      </span>
      <span className="text-right text-sm">
        {lines.length === 0 ? (
          trip.settlementCount > 0 ? (
            <span className="text-muted">{t("balance.settled")}</span>
          ) : (
            <span className="text-muted">{t("balance.noExpenses")}</span>
          )
        ) : (
          lines.map(([cur, v]) => (
            <span key={cur} className="block">
              <span className={v > 0 ? "block text-xs text-owed-700" : "block text-xs text-owe-600"}>
                {t(v > 0 ? "balance.getBack" : "balance.owe")}
              </span>
              <Money minor={Math.abs(v)} currency={cur} tone={v > 0 ? "owed" : "owe"} className="font-bold" />
            </span>
          ))
        )}
      </span>
      <CaretRightIcon size={16} className="text-muted" />
    </Link>
  );
}
