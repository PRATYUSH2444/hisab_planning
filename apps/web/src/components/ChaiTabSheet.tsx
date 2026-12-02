import { useCreateQuickTab, useFriends, useUser } from "@hisab/api-client";
import { QUICK_TAB_TAGS, type QuickTabTag } from "@hisab/contracts";
import { formatMoney, minorDigits, parseAmount } from "@hisab/core";
import { CheckIcon, CoffeeIcon, ForkKnifeIcon, HamburgerIcon, SparkleIcon, TaxiIcon } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { CurrencyPicker } from "./CurrencyPicker";
import { Segmented, inputClass } from "./controls";
import { ErrorNote, Sheet } from "./feedback";
import { PrimaryButton } from "./Screen";
import { cn } from "../lib/format";

const TAG_ICONS: Record<QuickTabTag, typeof CoffeeIcon> = {
  chai: CoffeeIcon,
  auto: TaxiIcon,
  snacks: HamburgerIcon,
  lunch: ForkKnifeIcon,
  other: SparkleIcon,
};

const QUICK_INR_AMOUNTS = ["20", "40", "60", "100", "150", "250"];

export function ChaiTabSheet({
  open,
  onClose,
  defaultFriend,
}: {
  open: boolean;
  onClose: () => void;
  defaultFriend?: { name: string; email?: string | null; userId?: string | null };
}) {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const friends = useFriends();
  const create = useCreateQuickTab();

  const [direction, setDirection] = useState<"they_owe" | "i_owe">("they_owe");
  const [name, setName] = useState(defaultFriend?.name ?? "");
  const [email, setEmail] = useState(defaultFriend?.email ?? "");
  const [userId, setUserId] = useState<string | null>(defaultFriend?.userId ?? null);
  const [currency, setCurrency] = useState(me.currency);
  const [amountText, setAmountText] = useState("");
  const [tag, setTag] = useState<QuickTabTag>("chai");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    if (defaultFriend) {
      setName(defaultFriend.name);
      setEmail(defaultFriend.email ?? "");
      setUserId(defaultFriend.userId ?? null);
    }
    setAmountText("");
    setNote("");
  }, [open, defaultFriend?.name, defaultFriend?.email, defaultFriend?.userId]);

  const amount = parseAmount(amountText, currency);
  const valid = name.trim().length > 0 && amount !== null && !create.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || amount === null) return;
    create.mutate(
      {
        direction,
        counterpartyName: name.trim(),
        counterpartyEmail: email.trim() || null,
        counterpartyUserId: userId,
        currency,
        amount,
        tag,
        note: note.trim() || null,
      },
      {
        onSuccess: () => onClose(),
      },
    );
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("chai.title")}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold tracking-tight text-ink">{t("chai.title")}</h2>
          <p className="text-xs text-muted">{t("chai.subtitle")}</p>
        </div>

        <Segmented
          label={t("chai.title")}
          value={direction}
          onChange={setDirection}
          options={[
            { value: "they_owe", label: t("chai.theyOwe") },
            { value: "i_owe", label: t("chai.iOwe") },
          ]}
        />

        {!defaultFriend && (friends.data ?? []).length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {(friends.data ?? []).map((f) => (
              <button
                key={`${f.name}-${f.email ?? ""}`}
                type="button"
                onClick={() => {
                  setName(f.name);
                  setEmail(f.email ?? "");
                  setUserId(f.userId);
                }}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition",
                  name === f.name ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted hover:text-ink",
                )}
              >
                {f.name}
              </button>
            ))}
          </div>
        )}

        {!defaultFriend && (
          <input
            required
            maxLength={80}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setUserId(null);
            }}
            placeholder={t("udhaar.whoPlaceholder")}
            className={inputClass}
          />
        )}

        <div className="space-y-2.5 rounded-card border border-line bg-canvas p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted">{t("udhaar.amount")}</span>
            <CurrencyPicker value={currency} onChange={setCurrency} />
          </div>
          <input
            inputMode={minorDigits(currency) > 0 ? "decimal" : "numeric"}
            placeholder="0"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
            className="num w-full bg-transparent text-4xl font-extrabold tracking-tight text-ink placeholder:text-line focus:outline-none"
          />
          {currency === "INR" && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {QUICK_INR_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountText(amt)}
                  className={cn(
                    "num rounded-md border px-2.5 py-1 text-xs font-bold transition",
                    amountText === amt
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-surface text-ink hover:border-ink/40",
                  )}
                >
                  ₹{amt}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {QUICK_TAB_TAGS.map((tg) => {
            const Icon = TAG_ICONS[tg];
            const selected = tag === tg;
            return (
              <button
                key={tg}
                type="button"
                onClick={() => setTag(tg)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 text-[11px] font-bold transition",
                  selected ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted hover:text-ink",
                )}
              >
                <Icon size={16} weight={selected ? "fill" : "duotone"} />
                <span className="truncate max-w-full">{t(`chai.tags.${tg}`)}</span>
              </button>
            );
          })}
        </div>

        <input
          maxLength={120}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("udhaar.note")}
          className={inputClass}
        />

        <ErrorNote error={create.error} />
        <PrimaryButton type="submit" disabled={!valid}>
          <CheckIcon size={18} weight="bold" />
          {t("chai.save")}
          {amount !== null && <span className="num">· {formatMoney(amount, currency, i18n.language)}</span>}
        </PrimaryButton>
      </form>
    </Sheet>
  );
}
