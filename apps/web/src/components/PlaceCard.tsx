import type { PlaceSuggestion } from "@hisab/contracts";
import { CalendarPlusIcon, MapPinIcon, PhoneIcon, ReceiptIcon, StarIcon, ThumbsDownIcon, ThumbsUpIcon } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Card } from "./Screen";

export function PlaceCard({
  place,
  onAddToPlan,
  onLogExpense,
}: {
  place: PlaceSuggestion;
  onAddToPlan?: (place: PlaceSuggestion) => void;
  onLogExpense?: (place: PlaceSuggestion) => void;
}) {
  const { t } = useTranslation();

  return (
    <Card className="overflow-hidden p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-brand-800 dark:text-brand-300">
              {t(`plan.types.${place.category}`)}
            </span>
            {place.vegFriendly && (
              <span className="rounded-full bg-owed-50 px-2 py-0.5 text-[11px] font-bold text-owed-700">Veg</span>
            )}
          </div>
          <h3 className="mt-1.5 text-base font-extrabold leading-snug text-ink">{place.name}</h3>
          <p className="mt-0.5 truncate text-xs text-muted">{place.address}</p>
        </div>
        <div className="shrink-0 text-right">
          <span className="inline-flex items-center gap-1 rounded-xl bg-saffron-100 px-2 py-1 text-xs font-extrabold text-saffron-700">
            <StarIcon size={13} weight="fill" />
            {place.rating.toFixed(1)}
          </span>
          <p className="mt-1 text-[11px] text-muted">{t("explore.reviewsCount", { count: place.reviewCount })}</p>
        </div>
      </div>

      <p className="num text-sm font-extrabold text-brand-800 dark:text-brand-300">{place.priceLabel}</p>

      {(place.pros.length > 0 || place.cons.length > 0) && (
        <div className="space-y-1.5 rounded-2xl bg-canvas p-3 text-xs">
          {place.pros.map((pro, idx) => (
            <p key={idx} className="flex items-start gap-1.5 text-owed-700">
              <ThumbsUpIcon size={14} weight="bold" className="mt-0.5 shrink-0" />
              <span>{pro}</span>
            </p>
          ))}
          {place.cons.map((con, idx) => (
            <p key={idx} className="flex items-start gap-1.5 text-saffron-700">
              <ThumbsDownIcon size={14} weight="bold" className="mt-0.5 shrink-0" />
              <span>{con}</span>
            </p>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        {place.phone && (
          <a
            href={`tel:${place.phone}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-brand-300"
          >
            <PhoneIcon size={14} weight="bold" className="text-owed-700" />
            {t("plan.call")}
          </a>
        )}
        <a
          href={place.mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-brand-300"
        >
          <MapPinIcon size={14} weight="bold" className="text-owe-600" />
          {t("plan.maps")}
        </a>
        {onAddToPlan && (
          <button
            type="button"
            onClick={() => onAddToPlan(place)}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
          >
            <CalendarPlusIcon size={14} weight="bold" />
            {t("plan.addToPlan")}
          </button>
        )}
        {onLogExpense && (
          <button
            type="button"
            onClick={() => onLogExpense(place)}
            className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-bold text-brand-800 hover:bg-brand-100"
          >
            <ReceiptIcon size={14} weight="bold" />
            {t("plan.logExpense")}
          </button>
        )}
      </div>
    </Card>
  );
}
