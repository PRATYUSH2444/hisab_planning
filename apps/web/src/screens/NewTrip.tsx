import { useCreateTrip, useUser } from "@hisab/api-client";
import { GROUP_TYPES, type GroupType } from "@hisab/contracts";
import { parseAmount } from "@hisab/core";
import { CheckIcon } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { Field, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ErrorNote } from "../components/feedback";
import { GROUP_ICONS } from "../components/icons";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import { cn } from "../lib/format";

export function NewTrip() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useUser();
  const create = useCreateTrip();
  const [name, setName] = useState("");
  const [destination, setDestination] = useState("");
  const [type, setType] = useState<GroupType>("trip");
  const [currency, setCurrency] = useState(me.currency);
  const [budgetText, setBudgetText] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const budgetMinor = budgetText ? parseAmount(budgetText, currency) : null;
    create.mutate(
      {
        name: name.trim(),
        type,
        destination: destination.trim() || null,
        currency,
        budgetMinor,
        startDate: startDate || null,
        endDate: endDate || null,
      },
      { onSuccess: ({ id }) => navigate(`/trips/${id}`, { replace: true }) },
    );
  };

  return (
    <Screen back="/trips">
      <form onSubmit={submit} className="space-y-5">
        <h1 className="px-1 text-2xl font-extrabold tracking-tight">{t("trips.create")}</h1>

        <Field label={t("trips.name")} htmlFor="name">
          <input id="name" required maxLength={60} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t("trips.namePlaceholder")} className={inputClass} />
        </Field>

        <Field label={t("trips.destination")} htmlFor="destination">
          <input id="destination" maxLength={80} value={destination} onChange={(e) => setDestination(e.target.value)} placeholder={t("trips.destinationPlaceholder")} className={inputClass} />
        </Field>

        <div>
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted">{t("trips.typeLabel")}</h2>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("trips.typeLabel")}>
            {GROUP_TYPES.map((value) => {
              const Glyph = GROUP_ICONS[value];
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={type === value}
                  onClick={() => setType(value)}
                  className={cn(
                    "flex items-center gap-3 rounded-card border p-3 text-left transition",
                    type === value ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-ink hover:border-ink/40",
                  )}
                >
                  <Glyph size={22} weight={type === value ? "fill" : "duotone"} className="shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">{t(`trips.types.${value}`)}</span>
                    <span className={cn("mt-0.5 block text-[11px] leading-snug", type === value ? "text-canvas/80" : "text-muted")}>
                      {t(`trips.archetypeHints.${value}`)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t("trips.startDate")} htmlFor="startDate">
            <input id="startDate" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
          </Field>
          <Field label={t("trips.endDate")} htmlFor="endDate">
            <input id="endDate" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className={inputClass} />
          </Field>
        </div>

        <Field label={t("trips.budget")} htmlFor="budget">
          <input id="budget" inputMode="decimal" value={budgetText} onChange={(e) => setBudgetText(e.target.value.replace(/[^\d.,]/g, ""))} placeholder="40000" className={cn(inputClass, "num")} />
        </Field>

        <Card className="overflow-hidden">
          <CurrencyPicker value={currency} onChange={setCurrency} variant="row" label={t("trips.currencyLabel")} />
        </Card>

        <div className="pt-2 space-y-3">
          <ErrorNote error={create.error} />
          <PrimaryButton type="submit" disabled={name.trim() === "" || create.isPending}>
            <CheckIcon size={20} weight="bold" />
            {t("trips.createButton")}
          </PrimaryButton>
        </div>
      </form>
    </Screen>
  );
}
