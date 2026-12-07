import { useAddSettlement, useFxRates, useUpdateSettlement, useUserQrUrl } from "@hisab/api-client";
import type { PaymentMethod, TripDetail } from "@hisab/contracts";
import { amountToText, convertMinorAmount, formatMoney, getFxRate, isCurrency, parseAmount } from "@hisab/core";
import {
  ArrowDownIcon,
  ArrowsDownUpIcon,
  BankIcon,
  CheckIcon,
  CopyIcon,
  DeviceMobileIcon,
  DotsThreeIcon,
  InfoIcon,
  MoneyIcon,
  type Icon,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { Field, inputClass } from "../components/controls";
import { CurrencyPicker } from "../components/CurrencyPicker";
import { ErrorNote, PaymentProofPicker, showSnackbar } from "../components/feedback";
import { Card, PrimaryButton, Screen } from "../components/Screen";
import { RAIL_LABEL, cn, methodsForCurrency, todayIso } from "../lib/format";
import { TripLoader } from "./TripDetail";

const METHOD_ICON: Record<PaymentMethod, Icon> = {
  upi: DeviceMobileIcon,
  cash: MoneyIcon,
  bank: BankIcon,
  other: DotsThreeIcon,
};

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
  const update = useUpdateSettlement(trip.id);
  const fxRates = useFxRates();
  const backTo = trip.isDirect ? `/direct/${trip.id}` : `/trips/${trip.id}`;

  const editId = params.get("edit");
  const editing = editId ? trip.settlements.find((s) => s.id === editId) : undefined;

  const memberParam = (key: string) => trip.members.find((m) => m.id === params.get(key))?.id;
  const paramCur = editing?.currency ?? params.get("currency") ?? "";
  const suggested = Number(params.get("amount"));
  const initialCurrency = isCurrency(paramCur) ? paramCur : trip.currency;

  const [from, setFrom] = useState(editing?.from ?? memberParam("from") ?? trip.myMemberId);
  const [to, setTo] = useState(
    () => editing?.to ?? memberParam("to") ?? trip.members.find((m) => m.id !== trip.myMemberId)?.id ?? trip.myMemberId,
  );
  const [currency, setCurrency] = useState(initialCurrency);
  const [amountText, setAmountText] = useState(() =>
    editing
      ? amountToText(editing.amount, editing.currency)
      : Number.isSafeInteger(suggested) && suggested > 0
        ? amountToText(suggested, initialCurrency)
        : "",
  );
  const [date, setDate] = useState(() => editing?.date ?? todayIso());
  const [method, setMethod] = useState<PaymentMethod>(() => editing?.method ?? methodsForCurrency(initialCurrency)[0]!);
  const [note, setNote] = useState(() => editing?.note ?? "");
  const [reference, setReference] = useState(() => editing?.reference ?? "");
  const [proofKey, setProofKey] = useState<string | null>(() => editing?.proofKey ?? null);
  const [convertToInr, setConvertToInr] = useState(() => Boolean(editing?.paidCurrency === "INR" && editing.currency !== "INR"));
  const [customFxText, setCustomFxText] = useState(() => (editing?.fxRate ? String(editing.fxRate) : ""));
  const [copiedId, setCopiedId] = useState(false);

  const amount = parseAmount(amountText, currency);
  const defaultRate = currency !== "INR" ? getFxRate(currency, "INR", fxRates.data?.perUsd) : null;
  const parsedCustom = Number(customFxText);
  const effectiveFxRate =
    convertToInr && currency !== "INR"
      ? (Number.isFinite(parsedCustom) && parsedCustom > 0 ? parsedCustom : defaultRate)
      : null;
  const inrEquivalentMinor =
    convertToInr && currency !== "INR" && amount && effectiveFxRate
      ? convertMinorAmount(amount, currency, "INR", effectiveFxRate)
      : null;

  const busy = add.isPending || update.isPending;
  const valid = amount !== null && from !== to && !busy;
  const receiver = trip.members.find((m) => m.id === to);
  const receiverQr = useUserQrUrl(receiver?.userId, Boolean(receiver?.paymentQrKey));
  const methodList = convertToInr ? methodsForCurrency("INR") : methodsForCurrency(currency);
  const activeUpiMinor = currency === "INR" ? amount : inrEquivalentMinor;
  const upiUri =
    method === "upi" && activeUpiMinor && receiver?.upiId
      ? `upi://pay?pa=${encodeURIComponent(receiver.upiId)}&pn=${encodeURIComponent(receiver.name)}&am=${amountToText(activeUpiMinor, "INR")}&cu=INR`
      : null;

  const submit = () => {
    const fxNote =
      convertToInr && currency !== "INR" && effectiveFxRate && inrEquivalentMinor
        ? t("settle.fxPaidNote", {
            inrAmount: formatMoney(inrEquivalentMinor, "INR", i18n.language),
            from: currency,
            rate: effectiveFxRate,
          })
        : "";
    const trimmedNote = note.trim();
    const finalNote = (fxNote && !trimmedNote.includes("INR") ? [trimmedNote, fxNote].filter(Boolean).join(" · ") : trimmedNote) || null;
    const payload = {
      currency,
      from,
      to,
      amount: amount!,
      date,
      method,
      reference: reference.trim() || null,
      proofKey,
      paidCurrency: convertToInr && currency !== "INR" && inrEquivalentMinor ? "INR" : null,
      paidAmount: convertToInr && currency !== "INR" && inrEquivalentMinor ? inrEquivalentMinor : null,
      fxRate: convertToInr && currency !== "INR" && effectiveFxRate ? effectiveFxRate : null,
      note: finalNote,
    };
    const onDone = (res?: { offlineQueued?: boolean }) => {
      if (res?.offlineQueued) {
        showSnackbar({ message: t("offline.savedToast") });
      }
      navigate(backTo, { replace: true });
    };
    if (editing) {
      update.mutate({ settlementId: editing.id, input: payload }, { onSuccess: onDone });
    } else {
      add.mutate(payload, { onSuccess: onDone });
    }
  };

  return (
    <Screen
      back={backTo}
      action={
        <div className="space-y-2">
          <ErrorNote error={add.error ?? update.error} />
          <PrimaryButton disabled={!valid} onClick={submit}>
            <CheckIcon size={20} weight="bold" />
            {editing ? t("settle.saveChanges") : t("settle.record")}
            {amount !== null && <span className="num">· {formatMoney(amount, currency, i18n.language)}</span>}
          </PrimaryButton>
        </div>
      }
    >
      <h1 className="mb-1 px-1 text-2xl font-extrabold tracking-tight">{editing ? t("settle.editTitle") : t("settle.title")}</h1>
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
      {currency !== "INR" && (
        <Card className="mb-3 space-y-2.5 p-3.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-bold text-ink">
            <span>{t("settle.convertToInrToggle")}</span>
            <input
              type="checkbox"
              checked={convertToInr}
              onChange={(e) => {
                const next = e.target.checked;
                setConvertToInr(next);
                if (next) {
                  setMethod("upi");
                  if (!customFxText && defaultRate) setCustomFxText(String(defaultRate));
                }
              }}
              className="size-4 accent-amber-500"
            />
          </label>
          {convertToInr && (
            <div className="space-y-1.5 border-t border-line pt-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-muted">{t("settle.fxRateLabel", { from: currency })}</span>
                <input
                  inputMode="decimal"
                  value={customFxText || (defaultRate ? String(defaultRate) : "")}
                  onChange={(e) => setCustomFxText(e.target.value.replace(/[^\d.]/g, ""))}
                  className={cn(inputClass, "num w-28 py-1.5 text-right text-sm font-bold")}
                />
              </div>
              {inrEquivalentMinor !== null && (
                <p className="num text-xs font-bold text-owed-700">
                  {t("settle.convertedEquivalent", { amount: formatMoney(inrEquivalentMinor, "INR", i18n.language) })}
                </p>
              )}
            </div>
          )}
        </Card>
      )}
      <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t("settle.method")}>
        {methodList.map((value) => {
          const Glyph = METHOD_ICON[value];
          return (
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
              <Glyph size={20} weight={method === value ? "fill" : "duotone"} />
              {t(`settle.methods.${value}`)}
            </button>
          );
        })}
      </div>

      {(upiUri || receiver?.upiId || receiverQr.data?.url) && (
        <Card className="mt-5 flex flex-col items-center gap-3 p-4 text-center">
          {upiUri && activeUpiMinor && (
            <a
              href={upiUri}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-owed-700 py-3 font-bold text-white hover:opacity-95"
            >
              <DeviceMobileIcon size={20} weight="bold" />
              {t("settle.payViaUpi", { amount: formatMoney(activeUpiMinor, "INR", i18n.language) })}
            </a>
          )}
          {receiver?.upiId && (
            <div className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2 text-xs">
              <span className="truncate font-mono font-semibold text-ink">
                <span className="mr-1.5 rounded bg-surface px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase text-muted">
                  {RAIL_LABEL[receiver.paymentRail ?? "upi"]}
                </span>
                {receiver.upiId}
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(receiver.upiId!).catch(() => {});
                  setCopiedId(true);
                  setTimeout(() => setCopiedId(false), 1800);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 font-bold text-ink hover:border-ink"
              >
                {copiedId ? <CheckIcon size={12} weight="bold" /> : <CopyIcon size={12} weight="bold" />}
                {copiedId ? t("publicPay.copiedHandle") : t("publicPay.copyHandle")}
              </button>
            </div>
          )}
          {upiUri && (
            <div className="receipt-divider w-full pt-3">
              <p className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted">{t("settle.scanUpiQr")}</p>
              <div className="inline-block rounded-md border border-line bg-white p-3 shadow-card">
                <QRCodeSVG value={upiUri} size={136} />
              </div>
            </div>
          )}
          {!upiUri && receiverQr.data?.url && (
            <div className="w-full space-y-2 pt-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">{t("publicPay.scanStaticQr")}</p>
              <div className="inline-block rounded-md border border-line bg-white p-2 shadow-card">
                <img src={receiverQr.data.url} alt="Payment QR" className="mx-auto max-h-52 w-auto object-contain" />
              </div>
            </div>
          )}
        </Card>
      )}

      <div className="mt-6 space-y-4">
        <Field label={t("settle.date")} htmlFor="settle-date">
          <input id="settle-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </Field>
        <Field label={t("settle.referenceLabel")} htmlFor="settle-ref">
          <input id="settle-ref" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
        </Field>
        <PaymentProofPicker proofKey={proofKey} onChange={setProofKey} disabled={busy} />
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
  const { pathname } = useLocation();
  const back = pathname.startsWith("/direct/") ? "/friends" : "/trips";
  return <TripLoader back={back}>{(trip) => <SettleForm key={trip.id} trip={trip} />}</TripLoader>;
}
