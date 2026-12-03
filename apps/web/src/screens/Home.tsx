import {
  useChillarMaaf,
  useConfirmCollectionContribution,
  useConfirmLoan,
  useConfirmPayClaim,
  useConfirmRepayment,
  useCreateQuickTab,
  useFriendLedgers,
  useMySpend,
  usePostRecurringBill,
  useTodayFeed,
  useTrips,
  useUpdateMe,
  useUser,
} from "@hisab/api-client";
import { GROUP_TYPES, PAYMENT_RAILS, isTripSettled, type GroupType, type PaymentRail, type QuickTabTag, type TodayItem } from "@hisab/contracts";
import { amountToText, formatMoney, minorDigits, parseAmount, splitByWeights, suggestBaariPayer } from "@hisab/core";
import {
  ArrowRightIcon,
  BellRingingIcon,
  CameraIcon,
  CheckCircleIcon,
  CheckIcon,
  CoffeeIcon,
  CompassIcon,
  EyeIcon,
  EyeSlashIcon,
  HandCoinsIcon,
  PiggyBankIcon,
  PlusIcon,
  ReceiptIcon,
  SparkleIcon,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { Segmented, inputClass } from "../components/controls";
import { EmptyState, LoadError, Loading, Sheet } from "../components/feedback";
import { LogoArcs } from "../components/Logo";
import { Card, PrimaryButton, Screen, SectionTitle } from "../components/Screen";
import { TripRow } from "../components/TripRow";
import { RAIL_LABEL, cn, defaultRailForCurrency, firstName, railPlaceholder } from "../lib/format";

const HOME_MODE_KEY = "hisab_home_mode";

function readInitialMode(): "chhota" | "bada" {
  try {
    return localStorage.getItem(HOME_MODE_KEY) === "bada" ? "bada" : "chhota";
  } catch {
    return "chhota";
  }
}

const CHHOTA_CHIPS: { label: string; tag: QuickTabTag }[] = [
  { label: "Chai", tag: "chai" },
  { label: "Food", tag: "lunch" },
  { label: "Auto", tag: "auto" },
  { label: "Snacks", tag: "snacks" },
  { label: "Movie", tag: "other" },
];

export function NewTripLink() {
  const { t } = useTranslation();
  return (
    <Link to="/trips/new" className="inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-sm font-bold text-canvas transition hover:opacity-90">
      <PlusIcon size={17} weight="bold" />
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
  const friendLedgers = useFriendLedgers();
  const today = useTodayFeed();
  const mySpend = useMySpend();
  const updateMe = useUpdateMe();
  const confirmClaim = useConfirmPayClaim();
  const confirmLoan = useConfirmLoan();
  const confirmRepayment = useConfirmRepayment();
  const postRecurring = usePostRecurringBill();
  const createQuickTab = useCreateQuickTab();
  const chillarMaaf = useChillarMaaf();

  const [mode, setMode] = useState<"chhota" | "bada">(readInitialMode);
  const [groupFilter, setGroupFilter] = useState<"all" | GroupType>("all");
  const [showSettled, setShowSettled] = useState(false);
  const [aiQuery, setAiQuery] = useState("");
  const [dueRecurring, setDueRecurring] = useState<TodayItem | null>(null);
  const [varAmountText, setVarAmountText] = useState("");
  const [upiDraft, setUpiDraft] = useState("");
  const [railDraft, setRailDraft] = useState<PaymentRail>(() => defaultRailForCurrency(me.currency));

  // Chhota Inline 5-second Quick Add state
  const [qaAmount, setQaAmount] = useState("");
  const [qaChipIdx, setQaChipIdx] = useState(0);
  const [qaSelectedKeys, setQaSelectedKeys] = useState<string[]>([]);
  const [qaFriendName, setQaFriendName] = useState("");
  const [qaFeedback, setQaFeedback] = useState<string | null>(null);

  const switchMode = (next: "chhota" | "bada") => {
    setMode(next);
    try {
      localStorage.setItem(HOME_MODE_KEY, next);
    } catch {}
  };

  const owed: Record<string, number> = {};
  const owe: Record<string, number> = {};
  if (friendLedgers.data) {
    for (const f of friendLedgers.data) {
      for (const [cur, v] of Object.entries(f.nets)) {
        if (v > 0) owed[cur] = (owed[cur] ?? 0) + v;
        else if (v < 0) owe[cur] = (owe[cur] ?? 0) - v;
      }
    }
  } else {
    for (const g of trips.data ?? []) {
      for (const [cur, v] of Object.entries(g.mine)) {
        if (v > 0) owed[cur] = (owed[cur] ?? 0) + v;
        else owe[cur] = (owe[cur] ?? 0) - v;
      }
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
  const filteredTrips = useMemo(
    () => (groupFilter === "all" ? allTrips : allTrips.filter((g) => g.type === groupFilter)),
    [allTrips, groupFilter],
  );
  const settled = filteredTrips.filter(isTripSettled);
  const active = filteredTrips.filter((g) => !isTripSettled(g));
  const primaryTrip = allTrips.filter((g) => !isTripSettled(g))[0] ?? allTrips[0];

  const todayItems = today.data ?? [];
  const actionableCount = todayItems.filter((it) => it.priority <= 5).length;
  const stateGreeting =
    actionableCount > 0
      ? t("finalSpec.modes.greetingPending", { count: actionableCount })
      : mainNet === 0 && (owed[main] ?? 0) === 0 && (owe[main] ?? 0) === 0
        ? t("finalSpec.modes.greetingSorted")
        : t("finalSpec.modes.greetingReady");

  const friendsList = friendLedgers.data ?? [];
  const parsedQaMinor = parseAmount(qaAmount, main);
  const selectedTargets = friendsList.filter((f) => qaSelectedKeys.includes(f.friendKey));
  const targetCount = selectedTargets.length + (qaFriendName.trim() ? 1 : 0);

  const handleInlineQuickAdd = async () => {
    if (!parsedQaMinor || parsedQaMinor <= 0 || targetCount === 0 || createQuickTab.isPending) return;
    const chip = CHHOTA_CHIPS[qaChipIdx]!;
    // Total split equally across payer (you) + selected friends
    const shares = splitByWeights(parsedQaMinor, Array.from({ length: targetCount + 1 }, () => 1));
    try {
      let idx = 1;
      for (const f of selectedTargets) {
        const shareMinor = shares[idx++] ?? 0;
        if (shareMinor > 0) {
          await createQuickTab.mutateAsync({
            direction: "they_owe",
            counterpartyName: f.name,
            counterpartyEmail: f.email,
            counterpartyUserId: f.userId,
            currency: main,
            amount: shareMinor,
            tag: chip.tag,
            note: chip.label,
          });
        }
      }
      if (qaFriendName.trim()) {
        const shareMinor = shares[idx] ?? 0;
        if (shareMinor > 0) {
          await createQuickTab.mutateAsync({
            direction: "they_owe",
            counterpartyName: qaFriendName.trim(),
            currency: main,
            amount: shareMinor,
            tag: chip.tag,
            note: chip.label,
          });
        }
      }
      setQaAmount("");
      setQaSelectedKeys([]);
      setQaFriendName("");
      setQaFeedback("Added ✓");
      setTimeout(() => setQaFeedback(null), 1600);
    } catch {}
  };

  const quickActions = [
    {
      key: "add",
      icon: ReceiptIcon,
      label: t("home.actions.add"),
      to: primaryTrip ? `/trips/${primaryTrip.id}/expenses/new` : "/expense/new",
    },
    {
      key: "scan",
      icon: CameraIcon,
      label: t("home.actions.scan"),
      to: primaryTrip ? `/trips/${primaryTrip.id}/expenses/new?scan=1` : "/expense/new?scan=1",
    },
    {
      key: "collections",
      icon: PiggyBankIcon,
      label: t("finalSpec.collections.title"),
      to: "/collections",
    },
    {
      key: "explore",
      icon: CompassIcon,
      label: t("home.actions.explore"),
      to: "/explore",
    },
  ];

  return (
    <Screen tabs addExpenseFor>
      {/* Shared Greeting & Mode Switcher */}
      <div className="flex items-center justify-between gap-2 px-1">
        <Link to="/account" className="group flex min-w-0 items-center gap-2.5">
          <Avatar id={me.id} name={me.name} avatar={me.avatar} size="md" />
          <div className="min-w-0">
            <p className="truncate text-base font-extrabold tracking-tight text-ink group-hover:underline">
              {t("home.greeting", { name: firstName(me.name) })}
            </p>
            <p className="truncate text-xs font-semibold text-saffron-700">{stateGreeting}</p>
          </div>
        </Link>
      </div>

      <div className="mt-3">
        <Segmented
          label="Hisab mode"
          value={mode}
          onChange={switchMode}
          options={[
            { value: "chhota", label: t("finalSpec.modes.chhota") },
            { value: "bada", label: t("finalSpec.modes.bada") },
          ]}
        />
      </div>

      {/* Inverted Obsidian Balance Hero Card */}
      <div className="relative mt-4 overflow-hidden rounded-card border border-zinc-800 bg-[#0b0b0e] p-5 text-white shadow-float dark:border-line dark:bg-surface dark:shadow-card">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-10 -top-12 size-44 rounded-full bg-saffron-400/[0.06] blur-2xl"
        />
        <LogoArcs className="pointer-events-none absolute -right-12 -top-14 size-52 text-white/[0.04]" />

        <div className="relative flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              {mainNet === 0 ? t("home.allSettled") : mainNet > 0 ? t("home.overall") : t("home.overallOwe")}
            </p>
            <p className="num mt-1 text-4xl font-extrabold tracking-tight text-white">{formatMoney(Math.abs(mainNet), main, lang)}</p>
          </div>
          <span className="rounded border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] font-bold tracking-wider text-zinc-300">
            {mode === "chhota" ? t("finalSpec.modes.chhotaSub") : t("finalSpec.modes.badaSub")}
          </span>
        </div>

        <div className="relative mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-md border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{t("home.youAreOwed")}</p>
            <p className="num mt-0.5 text-lg font-extrabold text-owed-300">{formatMoney(owed[main] ?? 0, main, lang)}</p>
          </div>
          <div className="rounded-md border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{t("home.youOwe")}</p>
            <p className="num mt-0.5 text-lg font-extrabold text-owe-300">{formatMoney(owe[main] ?? 0, main, lang)}</p>
          </div>
        </div>

        {others.length > 0 && (
          <p className="relative mt-4 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            {t("home.otherCurrencies")}
            {others.map(([cur, v]) => (
              <span key={cur} className={`num rounded border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-bold ${v > 0 ? "text-owed-300" : "text-owe-300"}`}>
                {formatMoney(v, cur, lang, { signed: true })}
              </span>
            ))}
          </p>
        )}
      </div>

      {/* First-Time Gentle Receive Setup Nudge (UPI / eSewa / Khalti / Fonepay / Bank) */}
      {!me.upiId && !me.paymentQrKey && (
        <Card className="mt-4 border-saffron-400/50 bg-saffron-100/40 p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-extrabold text-ink">{t("finalSpec.chrome.upiPromptTitle")}</p>
              <p className="mt-0.5 text-[11px] text-muted">{t("finalSpec.chrome.upiPromptBody")}</p>
            </div>
            <Link to="/account" className="shrink-0 text-[11px] font-bold text-saffron-700 underline">
              QR
            </Link>
          </div>
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {PAYMENT_RAILS.filter((r) => r !== "other").map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRailDraft(r)}
                className={cn(
                  "shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition",
                  railDraft === r ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
                )}
              >
                {RAIL_LABEL[r]}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (upiDraft.trim()) updateMe.mutate({ upiId: upiDraft.trim(), paymentRail: railDraft });
            }}
            className="mt-2 flex gap-2"
          >
            <input
              value={upiDraft}
              onChange={(e) => setUpiDraft(e.target.value)}
              placeholder={railPlaceholder(railDraft)}
              className={cn(inputClass, "py-1.5 text-xs")}
            />
            <button
              type="submit"
              disabled={!upiDraft.trim() || updateMe.isPending}
              className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas disabled:opacity-50"
            >
              {t("finalSpec.chrome.upiPromptBtn")}
            </button>
          </form>
        </Card>
      )}

      {/* Today Actionable Strip */}
      {todayItems.length > 0 && (
        <section>
          <SectionTitle aside={<Link to="/friends" className="text-xs font-bold text-ink underline">{t("nav.friends")}</Link>}>
            {t("today.title")}
          </SectionTitle>
          <Card className="divide-y divide-line overflow-hidden">
            {todayItems.slice(0, 4).map((item) => {
              const handleInlineConfirm = () => {
                if (item.claimId) confirmClaim.mutate(item.claimId);
                else if (item.loanId && item.kind === "loan_confirm_needed") confirmLoan.mutate(item.loanId);
                else if (item.repaymentId) confirmRepayment.mutate(item.repaymentId);
              };
              const isInlineConfirm =
                item.kind === "pay_claim_confirm" ||
                item.kind === "chillar_maaf_confirm" ||
                item.kind === "loan_confirm_needed" ||
                item.kind === "repayment_confirm_needed";
              const targetUrl = item.collectionId
                ? `/collections/${item.collectionId}`
                : item.friendKey
                  ? `/friends/${encodeURIComponent(item.friendKey)}`
                  : item.loanId
                    ? `/loans/${item.loanId}`
                    : item.tripId
                      ? `/trips/${item.tripId}`
                      : "/friends";

              return (
                <div key={item.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink">
                    {item.kind === "nudge_ready" || item.kind === "nudge_reminder" ? (
                      <BellRingingIcon size={17} weight="duotone" className="text-saffron-400" />
                    ) : (
                      <HandCoinsIcon size={17} weight="duotone" />
                    )}
                  </span>
                  <Link to={targetUrl} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{item.title}</p>
                    <p className="truncate text-xs text-muted">{item.subtitle}</p>
                  </Link>
                  {isInlineConfirm ? (
                    <button
                      type="button"
                      onClick={handleInlineConfirm}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
                    >
                      {t("today.confirm")}
                    </button>
                  ) : item.kind === "collection_claim_confirm" && item.collectionId && item.claimId ? (
                    <TodayCollectionConfirm collectionId={item.collectionId} contribId={item.claimId} />
                  ) : item.kind === "recurring_due" && item.recurringId ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDueRecurring(item);
                        setVarAmountText(
                          item.amountMinor && item.currency ? amountToText(item.amountMinor, item.currency) : "",
                        );
                      }}
                      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
                    >
                      {t("phase5.postNow")}
                    </button>
                  ) : (
                    <Link
                      to={targetUrl}
                      className="shrink-0 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink hover:border-ink"
                    >
                      {item.kind === "you_owe_friend"
                        ? t("today.pay")
                        : item.kind === "nudge_ready" || item.kind === "nudge_reminder"
                          ? t("today.nudge")
                          : t("today.review")}
                    </Link>
                  )}
                </div>
              );
            })}
          </Card>
        </section>
      )}

      {/* CHHOTA HOME: 5-second Quick Add + Your People */}
      {mode === "chhota" && (
        <>
          <SectionTitle
            aside={
              qaFeedback ? <span className="text-xs font-bold text-owed-700">{qaFeedback}</span> : undefined
            }
          >
            {t("finalSpec.quickAdd.title")}
          </SectionTitle>
          <Card className="space-y-3 p-4">
            <div className="flex items-center gap-2">
              <input
                inputMode={minorDigits(main) > 0 ? "decimal" : "numeric"}
                value={qaAmount}
                onChange={(e) => setQaAmount(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={`${main} 0`}
                className={cn(inputClass, "num text-lg font-extrabold")}
              />
              <span className="shrink-0 rounded-md border border-line bg-canvas px-2.5 py-2 text-[11px] font-bold text-muted">
                {t("finalSpec.quickAdd.paidBy")}
              </span>
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {CHHOTA_CHIPS.map((c, idx) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => setQaChipIdx(idx)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold transition",
                    qaChipIdx === idx ? "border-ink bg-ink text-canvas" : "border-line bg-canvas text-muted hover:text-ink",
                  )}
                >
                  <CoffeeIcon size={12} weight="bold" />
                  {c.label}
                </button>
              ))}
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">{t("finalSpec.quickAdd.withWho")}</p>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
                {friendsList.slice(0, 8).map((f) => {
                  const picked = qaSelectedKeys.includes(f.friendKey);
                  return (
                    <button
                      key={f.friendKey}
                      type="button"
                      onClick={() =>
                        setQaSelectedKeys((prev) =>
                          prev.includes(f.friendKey) ? prev.filter((k) => k !== f.friendKey) : [...prev, f.friendKey],
                        )
                      }
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full border py-1 pl-1.5 pr-2.5 text-xs font-bold transition",
                        picked ? "border-saffron-400 bg-saffron-100 text-saffron-700" : "border-line bg-canvas text-ink",
                      )}
                    >
                      <Avatar id={f.userId ?? f.friendKey} name={f.name} avatar={f.avatar} size="xs" />
                      {firstName(f.name)}
                      {picked && <CheckIcon size={11} weight="bold" />}
                    </button>
                  );
                })}
              </div>
              <input
                value={qaFriendName}
                onChange={(e) => setQaFriendName(e.target.value)}
                placeholder={t("finalSpec.quickAdd.orTypeFriend")}
                className={cn(inputClass, "mt-2 py-1.5 text-xs")}
              />
            </div>

            <PrimaryButton
              disabled={!parsedQaMinor || targetCount === 0 || createQuickTab.isPending}
              onClick={() => void handleInlineQuickAdd()}
            >
              {t("finalSpec.quickAdd.addBtn")}
              {parsedQaMinor && targetCount > 0
                ? ` · ${formatMoney(parsedQaMinor, main, lang)} (${targetCount + 1} ${t("expense.modes.equal").toLowerCase()})`
                : ""}
            </PrimaryButton>
          </Card>

          {/* Compact My Spend Spotlight */}
          {mySpend.data && (() => {
            const monthSpent = mySpend.data.spentThisMonthByCurrency[main] ?? 0;
            const budget = me.monthlyAllowanceMinor;
            const pct = budget && budget > 0 ? Math.min(100, Math.round((monthSpent / budget) * 100)) : null;
            return (
              <Link
                to="/account"
                className="mt-4 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-card transition hover:border-ink/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      {t("finalSpec.accountExtra.thisMonth", { month: mySpend.data.month })}
                    </p>
                    {pct !== null && <span className="num text-[11px] font-bold text-saffron-700">{pct}%</span>}
                  </div>
                  <p className="num mt-0.5 text-lg font-extrabold text-ink">{formatMoney(monthSpent, main, lang)}</p>
                  {pct !== null && (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                      <div className="h-full rounded-full bg-saffron-400" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <ArrowRightIcon size={16} weight="bold" className="shrink-0 text-muted" />
              </Link>
            );
          })()}

          <SectionTitle
            aside={
              <Link to="/friends" className="text-xs font-bold text-ink underline">
                {t("nav.friends")}
              </Link>
            }
          >
            {t("friends.title")}
          </SectionTitle>
          {friendLedgers.isPending ? (
            <Loading />
          ) : friendsList.length === 0 ? (
            <EmptyState
              title={t("friends.title")}
              text={t("finalSpec.friendsExtra.contactsEmpty")}
              action={
                <Link to="/friends" className="inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-sm font-bold text-canvas">
                  <PlusIcon size={16} weight="bold" />
                  {t("finalSpec.friendsExtra.addFriend")}
                </Link>
              }
            />
          ) : (
            <Card className="divide-y divide-line overflow-hidden">
              {friendsList.slice(0, 8).map((f) => {
                const netMain = f.nets[main] ?? Object.values(f.nets)[0] ?? 0;
                const netCur = f.nets[main] !== undefined ? main : Object.keys(f.nets)[0] ?? main;
                const baari = suggestBaariPayer({
                  memberIds: [me.id, f.friendKey],
                  netByMember: { [me.id]: netMain, [f.friendKey]: -netMain },
                });
                const isChillarEligible = netMain !== 0 && Math.abs(netMain) <= 100 * 10 ** minorDigits(netCur);

                return (
                  <div key={f.friendKey} className="flex items-center gap-3 px-4 py-3">
                    <Link to={`/friends/${encodeURIComponent(f.friendKey)}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar id={f.userId ?? f.friendKey} name={f.name} avatar={f.avatar} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold text-ink">{f.name}</p>
                        <p className="truncate text-[11px] text-muted">
                          {baari?.memberId === f.friendKey
                            ? t("finalSpec.friendsExtra.baariHint", { name: firstName(f.name) })
                            : f.groupCount > 0
                              ? `${f.groupCount} ${t("friends.groupLabel")}`
                              : t("friends.udhaarLabel")}
                        </p>
                      </div>
                    </Link>

                    <div className="flex items-center gap-2">
                      {isChillarEligible && (
                        <button
                          type="button"
                          disabled={chillarMaaf.isPending}
                          onClick={() => chillarMaaf.mutate({ friendKey: f.friendKey, currency: netCur })}
                          className="rounded border border-saffron-400/60 bg-saffron-100/70 px-2 py-1 text-[10px] font-extrabold text-saffron-700"
                        >
                          {t("finalSpec.friendsExtra.chillarMaaf")}
                        </button>
                      )}
                      <Link to={`/friends/${encodeURIComponent(f.friendKey)}`} className="text-right">
                        {netMain === 0 ? (
                          <span className="text-xs font-semibold text-muted">{t("friends.settled")}</span>
                        ) : (
                          <>
                            <span className={cn("num block text-sm font-extrabold", netMain > 0 ? "text-owed-700" : "text-owe-600")}>
                              {formatMoney(Math.abs(netMain), netCur, lang)}
                            </span>
                            <span className="block text-[10px] font-bold uppercase text-muted">
                              {netMain > 0 ? t("friends.owesYou") : t("friends.youOwe")}
                            </span>
                          </>
                        )}
                      </Link>
                    </div>
                  </div>
                );
              })}
            </Card>
          )}
        </>
      )}

      {/* BADA HOME: Groups & Organised */}
      {mode === "bada" && (
        <>
          <div className="mt-4 grid grid-cols-4 gap-2">
            {quickActions.map(({ key, icon: Glyph, label, to }) => (
              <Link
                key={key}
                to={to}
                className="group flex flex-col items-center gap-1.5 rounded-card border border-line bg-surface px-1.5 py-3 text-center shadow-card transition hover:border-ink/40 active:scale-[0.98]"
              >
                <span className="inline-flex size-9 items-center justify-center rounded-md border border-line bg-canvas text-ink transition group-hover:bg-ink group-hover:text-canvas">
                  <Glyph size={18} weight="duotone" />
                </span>
                <span className="max-w-full truncate text-[11px] font-bold text-ink">{label}</span>
              </Link>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (aiQuery.trim()) navigate(`/explore?q=${encodeURIComponent(aiQuery.trim())}`);
            }}
            className="mt-4 flex items-center gap-2 rounded-card border border-line bg-surface p-1.5 pl-3.5 shadow-card focus-within:border-ink"
          >
            <SparkleIcon size={17} weight="duotone" className="shrink-0 text-saffron-400" />
            <input
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder={t("home.askAiPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
            />
            <button
              type="submit"
              aria-label={t("ai.send")}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded border border-line bg-canvas text-ink transition hover:border-ink hover:bg-ink hover:text-canvas"
            >
              <ArrowRightIcon size={14} weight="bold" />
            </button>
          </form>

          {trips.isPending ? (
            <Loading />
          ) : trips.isError ? (
            <LoadError error={trips.error} onRetry={() => void trips.refetch()} />
          ) : !hasTrips ? (
            <EmptyState title={t("home.emptyTitle")} text={t("home.emptyText")} action={<NewTripLink />} />
          ) : (
            <>
              <div className="mt-4 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                {(["all", ...GROUP_TYPES] as const).map((gt) => (
                  <button
                    key={gt}
                    type="button"
                    onClick={() => setGroupFilter(gt)}
                    className={cn(
                      "shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition",
                      groupFilter === gt ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
                    )}
                  >
                    {gt === "all" ? t("friends.filters.all") : t(`trips.types.${gt}`)}
                  </button>
                ))}
              </div>

              <SectionTitle
                aside={
                  settled.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowSettled((s) => !s)}
                      className="inline-flex items-center gap-1 text-xs font-bold text-ink hover:underline"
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
        </>
      )}

      <Sheet open={Boolean(dueRecurring)} onClose={() => setDueRecurring(null)} label={t("phase5.postNow")}>
        {dueRecurring && (() => {
          const cur = dueRecurring.currency ?? me.currency;
          const parsedAmt = parseAmount(varAmountText, cur);
          return (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-extrabold">{dueRecurring.title}</h2>
                <p className="text-xs text-muted">{dueRecurring.subtitle}</p>
              </div>
              <input
                inputMode={minorDigits(cur) > 0 ? "decimal" : "numeric"}
                autoFocus
                value={varAmountText}
                onChange={(e) => setVarAmountText(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder={`${cur} amount`}
                className={inputClass}
              />
              <PrimaryButton
                disabled={!parsedAmt || postRecurring.isPending}
                onClick={() =>
                  postRecurring.mutate(
                    { id: dueRecurring.recurringId!, amount: parsedAmt! },
                    { onSuccess: () => setDueRecurring(null) },
                  )
                }
              >
                {t("phase5.postNow")}
                {parsedAmt ? ` · ${formatMoney(parsedAmt, cur, lang)}` : ""}
              </PrimaryButton>
            </div>
          );
        })()}
      </Sheet>
    </Screen>
  );
}

function TodayCollectionConfirm({ collectionId, contribId }: { collectionId: string; contribId: string }) {
  const { t } = useTranslation();
  const confirm = useConfirmCollectionContribution(collectionId);
  return (
    <button
      type="button"
      disabled={confirm.isPending}
      onClick={() => confirm.mutate(contribId)}
      className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
    >
      {t("today.confirm")}
    </button>
  );
}
