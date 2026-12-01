import type { TripSummary } from "@hisab/contracts";
import { formatMoney } from "@hisab/core";
import { CaretRightIcon, CheckCircleIcon } from "@phosphor-icons/react";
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
    <Link to={`/trips/${trip.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-canvas/70">
      <GroupIcon type={trip.type} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold text-ink">{trip.name}</span>
        <span className="mt-0.5 block truncate text-xs text-muted">
          {t("common.members", { count: trip.memberCount })}
          {trip.destination && <span> · {trip.destination}</span>}
          {dateRange && <span> · {dateRange}</span>}
          {typeof trip.totalSpentMinor === "number" && trip.totalSpentMinor > 0 && (
            <span className="num"> · {formatMoney(trip.totalSpentMinor, trip.currency, i18n.language, { compact: true })}</span>
          )}
        </span>
      </span>
      <span className="shrink-0 text-right text-sm">
        {lines.length === 0 ? (
          trip.settlementCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded border border-owed-300/30 bg-owed-50 px-2 py-0.5 text-[11px] font-bold text-owed-700">
              <CheckCircleIcon size={12} weight="bold" />
              {t("balance.settled")}
            </span>
          ) : (
            <span className="text-xs font-medium text-muted">{t("balance.noExpenses")}</span>
          )
        ) : (
          lines.map(([cur, v]) => (
            <span key={cur} className="block">
              <span className={v > 0 ? "block text-[11px] font-semibold text-owed-700" : "block text-[11px] font-semibold text-owe-600"}>
                {t(v > 0 ? "balance.getBack" : "balance.owe")}
              </span>
              <Money minor={Math.abs(v)} currency={cur} tone={v > 0 ? "owed" : "owe"} className="text-sm font-extrabold" />
            </span>
          ))
        )}
      </span>
      <CaretRightIcon size={15} className="shrink-0 text-muted" />
    </Link>
  );
}
