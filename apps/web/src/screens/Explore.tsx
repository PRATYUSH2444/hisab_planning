import { useAddItinerary, useDiscoverySearch, useTrips } from "@hisab/api-client";
import { DISCOVERY_CATEGORIES, type DiscoveryCategory, type PlaceSuggestion } from "@hisab/contracts";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import { Segmented, Switch, inputClass } from "../components/controls";
import { EmptyState, LoadError, Loading, Sheet } from "../components/feedback";
import { PlaceCard } from "../components/PlaceCard";
import { PrimaryButton, Screen } from "../components/Screen";
import { cn } from "../lib/format";

export function Explore() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const trips = useTrips();
  const search = useDiscoverySearch();

  const [query, setQuery] = useState(params.get("q") ?? "Goa");
  const [category, setCategory] = useState<DiscoveryCategory>("stay");
  const [vegOnly, setVegOnly] = useState(false);
  const [topRatedOnly, setTopRatedOnly] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<PlaceSuggestion | null>(null);
  const [targetTripId, setTargetTripId] = useState<string>("");
  const [dayNumber, setDayNumber] = useState(1);
  const [addedToast, setAddedToast] = useState("");

  useEffect(() => {
    search.mutate({ query: query.trim() || "Goa", category, vegOnly });
  }, [category, vegOnly]);

  useEffect(() => {
    if (!targetTripId && trips.data?.[0]) setTargetTripId(trips.data[0].id);
  }, [trips.data, targetTripId]);

  const addItinerary = useAddItinerary(targetTripId || "_");

  const runSearch = (e: FormEvent) => {
    e.preventDefault();
    search.mutate({ query: query.trim() || "Goa", category, vegOnly });
  };

  return (
    <Screen tabs>
      <h1 className="px-1 text-2xl font-extrabold tracking-tight">{t("explore.title")}</h1>
      <p className="mb-4 px-1 text-sm text-muted">{t("explore.subtitle")}</p>

      <form onSubmit={runSearch} className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <MagnifyingGlassIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("explore.searchPlaceholder")}
            className={cn(inputClass, "pl-10")}
          />
        </div>
        <button type="submit" className="rounded-md bg-ink px-4 font-bold text-canvas hover:opacity-90">
          Go
        </button>
      </form>

      <Segmented
        label={t("explore.title")}
        value={category}
        onChange={setCategory}
        options={DISCOVERY_CATEGORIES.map((c) => ({ value: c, label: t(`explore.categories.${c}`) }))}
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTopRatedOnly(false)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-xs font-bold transition",
              !topRatedOnly ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
            )}
          >
            {t("explore.filterAll")}
          </button>
          <button
            type="button"
            onClick={() => setTopRatedOnly(true)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-xs font-bold transition",
              topRatedOnly ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
            )}
          >
            {t("explore.filterTopRated")}
          </button>
        </div>

        {category === "food" && (
          <div className="flex items-center gap-2.5 rounded-md border border-line bg-surface px-3 py-1.5">
            <span className="text-xs font-semibold text-ink">{t("explore.vegOnly")}</span>
            <Switch checked={vegOnly} onChange={setVegOnly} label={t("explore.vegOnly")} />
          </div>
        )}
      </div>

      {addedToast && (
        <p className="mt-3 rounded-md border border-owed-300/40 bg-owed-50 px-3.5 py-2 text-sm font-bold text-owed-700">{addedToast}</p>
      )}

      <div className="mt-4 space-y-3">
        {search.isPending ? (
          <Loading />
        ) : search.isError ? (
          <LoadError error={search.error} onRetry={() => search.mutate({ query: query.trim() || "Goa", category, vegOnly })} />
        ) : (() => {
          const list = (search.data ?? []).filter((p) => !topRatedOnly || p.rating >= 4);
          if (list.length === 0) {
            return <EmptyState title={t("explore.title")} text={t("explore.searchPlaceholder")} />;
          }
          return list.map((p) => (
            <PlaceCard
              key={p.placeId}
              place={p}
              onAddToPlan={(pl) => {
                if (!trips.data?.length) {
                  navigate("/trips/new");
                  return;
                }
                setSelectedPlace(pl);
              }}
              onLogExpense={(pl) => {
                const tid = trips.data?.[0]?.id;
                if (tid) navigate(`/trips/${tid}/expenses/new?desc=${encodeURIComponent(pl.name)}`);
                else navigate(`/expense/new?desc=${encodeURIComponent(pl.name)}`);
              }}
            />
          ));
        })()}
      </div>

      <Sheet open={Boolean(selectedPlace)} onClose={() => setSelectedPlace(null)} label={t("plan.addToPlan")}>
        {selectedPlace && (
          <div className="space-y-4">
            <h2 className="text-lg font-extrabold">{selectedPlace.name}</h2>
            <select value={targetTripId} onChange={(e) => setTargetTripId(e.target.value)} className={inputClass}>
              {(trips.data ?? []).map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-muted">{t("plan.day", { n: dayNumber })}</span>
              <div className="flex gap-2">
                {[1, 2, 3, 4, 5].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDayNumber(d)}
                    className={cn("size-9 rounded-md text-sm font-bold", dayNumber === d ? "bg-ink text-canvas" : "border border-line bg-surface")}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
            <PrimaryButton
              disabled={addItinerary.isPending || !targetTripId}
              onClick={() => {
                addItinerary.mutate(
                  {
                    dayNumber,
                    type: selectedPlace.category,
                    title: selectedPlace.name,
                    placeId: selectedPlace.placeId,
                    address: selectedPlace.address,
                    lat: selectedPlace.lat,
                    lng: selectedPlace.lng,
                    phone: selectedPlace.phone,
                    priceEstimate: selectedPlace.priceLabel,
                    rating: selectedPlace.rating,
                  },
                  {
                    onSuccess: () => {
                      const trName = trips.data?.find((x) => x.id === targetTripId)?.name ?? "";
                      setAddedToast(t("explore.addedToTrip", { trip: trName, day: dayNumber }));
                      setSelectedPlace(null);
                    },
                  },
                );
              }}
            >
              {t("plan.addToPlan")}
            </PrimaryButton>
          </div>
        )}
      </Sheet>
    </Screen>
  );
}
