import { useAddSettlement } from "@hisab/api-client";
import type { PaymentMethod, TripDetail } from "@hisab/contracts";
import { amountToText, formatMoney, isCurrency, parseAmount } from "@hisab/core";
import { ArrowDownIcon, ArrowsDownUpIcon, BankIcon, CheckIcon, DeviceMobileIcon, DotsThreeIcon, InfoIcon, MoneyIcon, type Icon } from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { Field, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ErrorNote } from "../components/feedback";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import { cn, todayIso } from "../lib/format";
import { TripLoader } from "./TripDetail";

const METHODS: { value: PaymentMethod; icon: Icon }[] = [
  { value: "upi", icon: DeviceMobileIcon },
  { value: "cash", icon: MoneyIcon },
  { value: "bank", icon: BankIcon },
  { value: "other", icon: DotsThreeIcon },
];

function PersonSelect({ trip, value, onChange, label }: { trip: TripDetail; value: string; onChange: (v: string) => void; label: string }) {
  const { t } = useTranslation();
  const current = trip.members.find((m) => m.id === value);
  return (
    <label className="flex items-center gap-3">
      <Avatar id={value} name={current?.name ?? "?"} avatar={current?.avatar} size="lg" />
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 appearance-none rounded-xl bg-transparent py-2 text-lg font-bold text-ink focus:outline-none">
        {trip.members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.id === trip.myMemberId ? t("common.you") : m.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function SettleForm({ trip }: { trip: TripDetail }) {
  const [params] = useSearchParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const add = useAddSettlement(trip.id);
  const backTo = `/trips/${trip.id}`;

  const memberParam = (key: string) => trip.members.find((m) => m.id === params.get(key))?.id;
  const paramCur = params.get("currency") ?? "";
  const suggested = Number(params.get("amount"));

  const [from, setFrom] = useState(memberParam("from") ?? trip.myMemberId);
  const [to, setTo] = useState(() => memberParam("to") ?? trip.members.find((m) => m.id !== trip.myMemberId)?.id ?? trip.myMemberId);
  const [currency, setCurrency] = useState(isCurrency(paramCur) ? paramCur : trip.currency);
  const [amountText, setAmountText] = useState(() => (Number.isSafeInteger(suggested) && suggested > 0 ? amountToText(suggested, currency) : ""));
  const [method, setMethod] = useState<PaymentMethod>("upi");
  const [note, setNote] = useState("");

  const amount = parseAmount(amountText, currency);
  const valid = amount !== null && from !== to && !add.isPending;
  const receiver = trip.members.find((m) => m.id === to);
  const upiUri =
    method === "upi" && currency === "INR" && amount && receiver?.upiId
      ? `upi://pay?pa=${encodeURIComponent(receiver.upiId)}&pn=${encodeURIComponent(receiver.name)}&am=${amountToText(amount, "INR")}&cu=INR`
      : null;

  const submit = () =>
    add.mutate(
      { currency, from, to, amount: amount!, date: todayIso(), method, note: note.trim() || null },
      { onSuccess: () => navigate(backTo, { replace: true }) },
    );

  return (
    <Screen
      back={backTo}
      action={
        <div className="space-y-2">
          <ErrorNote error={add.error} />
          <PrimaryButton disabled={!valid} onClick={submit}>
            <CheckIcon size={20} weight="bold" />
            {t("settle.record")}
            {amount !== null && <span className="num">· {formatMoney(amount, currency, i18n.language)}</span>}
          </PrimaryButton>
        </div>
      }
    >
      <h1 className="mb-1 px-1 text-2xl font-extrabold tracking-tight">{t("settle.title")}</h1>
      <p className="mb-4 px-1 text-sm text-muted">{trip.name}</p>

      <Card className="p-4">
        <PersonSelect trip={trip} value={from} onChange={setFrom} label={t("settle.payer")} />
        <div className="my-2 flex items-center gap-3 pl-4">
          <ArrowDownIcon size={22} weight="bold" className="text-saffron-400" />
          <span className="h-px flex-1 bg-line" />
          <button
            type="button"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
            aria-label={t("settle.swap")}
            className="inline-flex size-10 items-center justify-center rounded-md border border-line bg-surface text-ink hover:border-ink/40"
          >
            <ArrowsDownUpIcon size={18} weight="bold" />
          </button>
        </div>
        <PersonSelect trip={trip} value={to} onChange={setTo} label={t("settle.receiver")} />
      </Card>

      <Card className="mt-4 p-4">
        <div className="flex items-center justify-between">
          <label htmlFor="amount" className="text-sm font-semibold text-muted">
            {t("settle.amount")}
          </label>
          <CurrencyPicker value={currency} onChange={setCurrency} />
        </div>
        <input
          id="amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
          className="num mt-1 w-full bg-transparent text-5xl font-extrabold tracking-tight text-ink placeholder:text-line focus:outline-none"
        />
      </Card>

      <h2 className="mb-2 mt-6 px-1 font-bold">{t("settle.method")}</h2>
      <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t("settle.method")}>
        {METHODS.map(({ value, icon: Glyph }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={method === value}
            onClick={() => setMethod(value)}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-md border px-1 py-3 text-xs font-semibold transition",
              method === value ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
            )}
          >
            <Glyph size={22} weight={method === value ? "fill" : "duotone"} />
            {t(`settle.methods.${value}`)}
          </button>
        ))}
      </div>

      {upiUri && amount && (
        <Card className="mt-5 flex flex-col items-center gap-3 p-4 text-center">
          <a
            href={upiUri}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-owed-700 py-3 font-bold text-white hover:opacity-95"
          >
            <DeviceMobileIcon size={20} weight="bold" />
            {t("settle.payViaUpi", { amount: formatMoney(amount, "INR", i18n.language) })}
          </a>
          <div className="receipt-divider w-full pt-3">
            <p className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted">{t("settle.scanUpiQr")}</p>
            <div className="inline-block rounded-md border border-line bg-white p-3 shadow-card">
              <QRCodeSVG value={upiUri} size={136} />
            </div>
          </div>
        </Card>
      )}

      <div className="mt-6">
        <Field label={t("settle.note")} htmlFor="note">
          <input id="note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
      </div>

      <p className="mt-5 flex gap-2 px-1 text-sm text-muted">
        <InfoIcon size={18} className="mt-0.5 shrink-0" />
        {t("settle.disclaimer")}
      </p>
    </Screen>
  );
}

export function SettleUp() {
  return <TripLoader back="/trips">{(trip) => <SettleForm key={trip.id} trip={trip} />}</TripLoader>;
}
