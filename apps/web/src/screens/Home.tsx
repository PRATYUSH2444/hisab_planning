import {
  getQueuedQuickTabs,
  subscribeOfflineQuickTabs,
  useAcceptFriendRequest,
  useChillarMaaf,
  useConfirmCollectionContribution,
  useConfirmLoan,
  useConfirmPayClaim,
  useConfirmRepayment,
  useDeclineFriendRequest,
  useFriendLedgers,
  useFriendRequests,
  useFxRates,
  useMySpend,
  usePostRecurringBill,
  useQuickTabSuggestions,
  useTodayFeed,
  useTrips,
  useUpdateMe,
  useUser,
  type QueuedQuickTab,
} from "@hisab/api-client";
import { GROUP_TYPES, PAYMENT_RAILS, isTripSettled, type GroupType, type PaymentRail, type TodayItem } from "@hisab/contracts";
import { amountToText, convertNetsToCurrency, formatMoney, minorDigits, parseAmount, suggestBaariPayer } from "@hisab/core";
import {
  ArrowCounterClockwiseIcon,
  ArrowRightIcon,
  BellRingingIcon,
  CameraIcon,
  CheckCircleIcon,
  CoffeeIcon,
  CompassIcon,
  EyeIcon,
  EyeSlashIcon,
  HandCoinsIcon,
  PiggyBankIcon,
  PlusIcon,
  ReceiptIcon,
  SparkleIcon,
  UserPlusIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { Button, MetaChip, Segmented, inputClass } from "../components/controls";
import { EmptyState, LoadError, Loading, Sheet, showSnackbar } from "../components/feedback";
import { BatchSmsImportSheet } from "../components/FinalSpecModals";
import { LogoArcs } from "../components/Logo";
import { CATEGORY_ICON, QuickTabSheet, type QuickTabPrefill } from "../components/QuickTabSheet";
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
  const friendRequests = useFriendRequests();
  const acceptFriendReq = useAcceptFriendRequest();
  const declineFriendReq = useDeclineFriendRequest();
  const today = useTodayFeed();
  const mySpend = useMySpend();
  const fxRates = useFxRates();
  const updateMe = useUpdateMe();
  const confirmClaim = useConfirmPayClaim();
  const confirmLoan = useConfirmLoan();
  const confirmRepayment = useConfirmRepayment();
  const postRecurring = usePostRecurringBill();
  const chillarMaaf = useChillarMaaf();
  const quickSuggestions = useQuickTabSuggestions({ currency: me.currency });

  const [mode, setMode] = useState<"chhota" | "bada">(readInitialMode);
  const [groupFilter, setGroupFilter] = useState<"all" | GroupType>("all");
  const [showSettled, setShowSettled] = useState(false);
  const [aiQuery, setAiQuery] = useState("");
  const [dueRecurring, setDueRecurring] = useState<TodayItem | null>(null);
  const [varAmountText, setVarAmountText] = useState("");
  const [upiDraft, setUpiDraft] = useState("");
  const [railDraft, setRailDraft] = useState<PaymentRail>(() => defaultRailForCurrency(me.currency));

  const [queuedTabs, setQueuedTabs] = useState<QueuedQuickTab[]>(() => getQueuedQuickTabs());
  const [qtOpen, setQtOpen] = useState(false);
  const [smsBatchOpen, setSmsBatchOpen] = useState(false);
  const [qtSource, setQtSource] = useState<"sheet" | "repeat">("sheet");
  const [qtPrefill, setQtPrefill] = useState<QuickTabPrefill | null>(null);

  useEffect(() => {
    return subscribeOfflineQuickTabs(setQueuedTabs);
  }, []);

  const switchMode = (next: "chhota" | "bada") => {
    setMode(next);
    try {
      localStorage.setItem(HOME_MODE_KEY, next);
    } catch {}
  };

  useEffect(() => {
    const onSetMode = (e: Event) => {
      const next = (e as CustomEvent<"chhota" | "bada">).detail;
      if (next === "chhota" || next === "bada") switchMode(next);
    };
    window.addEventListener("hisab:set-mode", onSetMode);
    return () => window.removeEventListener("hisab:set-mode", onSetMode);
  }, []);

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
  const combinedNetMap = Object.fromEntries(
    [...new Set([...Object.keys(owed), ...Object.keys(owe)])].map((cur) => [cur, (owed[cur] ?? 0) - (owe[cur] ?? 0)]),
  );
  const combinedEst =
    others.length > 0 ? convertNetsToCurrency(combinedNetMap, main, fxRates.data?.perUsd) : null;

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
  const openQuickTabFresh = () => {
    setQtPrefill(null);
    setQtSource("sheet");
    setQtOpen(true);
  };
  const openRepeatLastTab = () => {
    const rep = quickSuggestions.data?.repeatLast;
    if (!rep) return;
    setQtPrefill({
      direction: rep.direction,
      category: rep.category,
      currency: rep.currency,
      note: rep.note,
      entries: rep.entries.map((e) => {
        const matched = friendsList.find((f) => f.friendKey === e.friendId);
        return {
          friendId: e.friendId,
          name: matched?.name ?? e.friendName,
          userId: matched?.userId ?? null,
          email: matched?.email ?? null,
          amountMinor: e.amountMinor,
        };
      }),
    });
    setQtSource("repeat");
    setQtOpen(true);
  };

  const quickActions = [
    {
      key: "add",
      icon: ReceiptIcon,
      label: t("home.actions.add"),
      to: mode === "bada" && primaryTrip ? `/trips/${primaryTrip.id}/expenses/new` : "/expense/new?tab=friend",
    },
    {
      key: "scan",
      icon: CameraIcon,
      label: t("home.actions.scan"),
      to: mode === "bada" && primaryTrip ? `/trips/${primaryTrip.id}/expenses/new?scan=1` : "/expense/new?tab=friend&scan=1",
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

      <div className="mt-3" data-tour="mode-switch">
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
      <div
        data-tour="balance-hero"
        className="relative mt-4 overflow-hidden rounded-card border border-zinc-800 bg-[#0b0b0e] p-5 text-white shadow-float dark:border-line dark:bg-surface dark:shadow-card"
      >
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
            {combinedEst && combinedEst.convertedCurrencies.length > 0 && (
              <p className="num mt-1 text-xs font-semibold text-saffron-400">
                {t("home.combinedEstNet", { amount: formatMoney(combinedEst.totalMinor, main, lang, { signed: true }) })}
              </p>
            )}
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

      {/* First-Time Gentle Receive Setup Nudge (UPI / Bank / QR) */}
      {!me.upiId && !me.paymentQrKey && (
        <Card className="mt-4 border-saffron-400/50 bg-saffron-100/40 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-ink">{t("finalSpec.chrome.upiPromptTitle")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("finalSpec.chrome.upiPromptBody")}</p>
            </div>
            <Link to="/account" className="shrink-0 text-xs font-bold text-saffron-700 underline">
              QR
            </Link>
          </div>
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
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
                : item.kind === "friend_request_received"
                  ? "/friends"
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
                    {item.kind === "friend_request_received" ? (
                      <UserPlusIcon size={17} weight="duotone" className="text-saffron-700" />
                    ) : item.kind === "nudge_ready" || item.kind === "nudge_reminder" ? (
                      <BellRingingIcon size={17} weight="duotone" className="text-saffron-400" />
                    ) : (
                      <HandCoinsIcon size={17} weight="duotone" />
                    )}
                  </span>
                  <Link to={targetUrl} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{item.title}</p>
                    <p className="truncate text-xs text-muted">{item.subtitle}</p>
                  </Link>
                  {item.kind === "friend_request_received" && item.requestId ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={declineFriendReq.isPending}
                        onClick={() =>
                          declineFriendReq.mutate(item.requestId!, {
                            onSuccess: () => showSnackbar({ message: t("finalSpec.friendsExtra.declinedToast") }),
                          })
                        }
                        className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
                      >
                        {t("finalSpec.friendsExtra.declineBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={acceptFriendReq.isPending}
                        onClick={() =>
                          acceptFriendReq.mutate(item.requestId!, {
                            onSuccess: () =>
                              showSnackbar({
                                message: t("finalSpec.friendsExtra.connectedToast", { name: item.title.split(" ")[0] ?? "" }),
                              }),
                          })
                        }
                        className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas hover:opacity-90"
                      >
                        {t("finalSpec.friendsExtra.acceptBtn")}
                      </button>
                    </div>
                  ) : isInlineConfirm ? (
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

      {/* CHHOTA HOME: Offline pending tabs + Quick Tab launch / Repeat last tab + Monthly Recap */}
      {mode === "chhota" && (
        <>
          <div className="mt-4 space-y-4">
            {queuedTabs.length > 0 && (
              <div className="space-y-2">
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-[14px] border border-saffron-400/40 bg-saffron-100 px-3.5 py-2.5 text-xs font-bold text-saffron-700"
                >
                  <WarningCircleIcon size={18} className="shrink-0" />
                  <span>{t("quickTab.offlineBanner")}</span>
                </div>
                {queuedTabs.map((qt) => {
                  const cur = qt.payload.currency ?? main;
                  const sumMinor = qt.payload.entries.reduce(
                    (s, e) => s + (e.amountMinor ?? e.amount_minor ?? 0),
                    0,
                  );
                  return (
                    <div
                      key={qt.localId}
                      className="flex items-center justify-between gap-2 rounded-[14px] border border-line bg-surface px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-ink">
                          {qt.friendNames.map(firstName).join(", ")} · {t(`quickTab.categories.${qt.payload.category}`)}
                        </p>
                        <p className="text-[11px] font-medium text-saffron-700">{t("quickTab.offlinePendingChip")}</p>
                      </div>
                      <span className="num text-sm font-bold text-ink">{formatMoney(sumMinor, cur, lang)}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {quickSuggestions.data?.repeatLast ? (() => {
              const rep = quickSuggestions.data.repeatLast!;
              const CatIcon = CATEGORY_ICON[rep.category] ?? CoffeeIcon;
              const totalRep = rep.entries.reduce((s, e) => s + e.amountMinor, 0);
              const namesLabel = rep.entries.map((e) => firstName(e.friendName)).join(", ");
              return (
                <Card data-tour="quick-tab" className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-saffron-400 text-zinc-950">
                        <CatIcon size={20} weight="bold" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-extrabold text-ink">{t("quickTab.repeatLastTitle")}</p>
                        <p className="truncate text-xs text-muted">
                          {t("quickTab.repeatLastSub", {
                            category: t(`quickTab.categories.${rep.category}`),
                            friends: namesLabel,
                          })}
                        </p>
                      </div>
                    </div>
                    <span
                      className={cn(
                        "num shrink-0 text-base font-extrabold",
                        rep.direction === "i_paid" ? "text-owed-700" : "text-owe-600",
                      )}
                    >
                      {formatMoney(totalRep, rep.currency, lang)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      icon={<ArrowCounterClockwiseIcon size={18} weight="bold" />}
                      onClick={openRepeatLastTab}
                    >
                      {t("quickTab.repeatLastBtn")}
                    </Button>
                    <Button
                      variant="primary"
                      icon={<PlusIcon size={18} weight="bold" />}
                      onClick={openQuickTabFresh}
                    >
                      {t("quickTab.title")}
                    </Button>
                  </div>
                </Card>
              );
            })() : (
              <Card data-tour="quick-tab" className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-saffron-400 text-zinc-950">
                      <CoffeeIcon size={20} weight="bold" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-base font-extrabold text-ink">{t("quickTab.title")}</p>
                      <p className="truncate text-xs text-muted">{t("quickTab.tagline")}</p>
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    className="shrink-0"
                    icon={<PlusIcon size={18} weight="bold" />}
                    onClick={openQuickTabFresh}
                  >
                    {t("quickTab.ctaLogShort")}
                  </Button>
                </div>
              </Card>
            )}

            {quickSuggestions.data?.monthlyRecap && quickSuggestions.data.monthlyRecap.topCategoryTotalMinor > 0 && (() => {
              const recap = quickSuggestions.data.monthlyRecap!;
              const RecapIcon = CATEGORY_ICON[recap.topCategory] ?? CoffeeIcon;
              return (
                <div className="flex items-center justify-between gap-3 rounded-[20px] border border-line bg-surface px-4 py-3 shadow-card">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-canvas text-ink">
                      <RecapIcon size={20} weight="regular" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold leading-snug text-ink">
                        {t("quickTab.monthlyRecapBody", {
                          amount: formatMoney(recap.topCategoryTotalMinor, recap.currency, lang),
                          category: t(`quickTab.categories.${recap.topCategory}`).toLowerCase(),
                        })}
                      </p>
                      <p className="text-xs text-muted">{t("quickTab.monthlyRecapSub", { count: recap.count })}</p>
                    </div>
                  </div>
                  <MetaChip tone="neutral">{formatMoney(recap.totalMinor, recap.currency, lang)}</MetaChip>
                </div>
              );
            })()}

            {/* Compact My Spend Spotlight */}
            {mySpend.data && (() => {
              const monthSpent = mySpend.data.spentThisMonthByCurrency[main] ?? 0;
              const prevSpent = mySpend.data.spentPreviousMonthByCurrency?.[main] ?? 0;
              const budget = me.monthlyAllowanceMinor;
              const pct = budget && budget > 0 ? Math.min(100, Math.round((monthSpent / budget) * 100)) : null;
              const topCat = mySpend.data.byCategoryThisMonth?.[0];
              const topCatLabel = topCat
                ? (topCat.category === "chai" || topCat.category === "auto" || topCat.category === "snacks" || topCat.category === "other"
                    ? t(`quickTab.categories.${topCat.category}`)
                    : t(`categories.${topCat.category as "general"}`, { defaultValue: topCat.category }))
                : null;
              const deltaPct = prevSpent > 0 ? Math.round(((monthSpent - prevSpent) / prevSpent) * 100) : null;
              const hasOverCap = mySpend.data.byCategoryThisMonth?.some((c) => Boolean(c.overBudget));
              return (
                <div className="space-y-2">
                  <Link
                    to="/account"
                    className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3.5 shadow-card transition hover:border-ink/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                          {t("finalSpec.accountExtra.thisMonth", { month: mySpend.data.month })}
                        </p>
                        <div className="flex items-center gap-1.5">
                          {hasOverCap && (
                            <span className="rounded bg-owe-50 px-1.5 py-0.5 text-[10px] font-extrabold text-owe-600">
                              {t("finalSpec.accountExtra.overBudgetBadge")}
                            </span>
                          )}
                          {deltaPct !== null && (
                            <span className={cn("num text-[11px] font-bold", deltaPct > 0 ? "text-owe-600" : "text-owed-700")}>
                              {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
                            </span>
                          )}
                          {pct !== null && <span className="num text-[11px] font-bold text-saffron-700">{pct}%</span>}
                        </div>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                        <p className="num text-lg font-extrabold text-ink">{formatMoney(monthSpent, main, lang)}</p>
                        {topCatLabel && (
                          <span className="rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-semibold text-muted">
                            {t("finalSpec.accountExtra.topCategoryChip", { category: topCatLabel })}
                          </span>
                        )}
                      </div>
                      {pct !== null && (
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                          <div className={cn("h-full rounded-full", pct >= 100 ? "bg-owe-600" : "bg-saffron-400")} style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                    <ArrowRightIcon size={16} weight="bold" className="shrink-0 text-muted" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setSmsBatchOpen(true)}
                    className="flex w-full items-center justify-between gap-2 rounded-card border border-line bg-surface px-4 py-2.5 text-left text-xs font-bold text-ink transition hover:border-ink/40"
                  >
                    <span className="flex items-center gap-2">
                      <ReceiptIcon size={15} weight="duotone" className="text-saffron-400" />
                      <span>{t("finalSpec.accountExtra.smsBatchActionLabel")}</span>
                    </span>
                    <span className="text-[11px] font-semibold text-muted">{t("finalSpec.accountExtra.smsBatchParseBtn")}</span>
                  </button>
                </div>
              );
            })()}
          </div>

          <SectionTitle
            aside={
              <div className="flex items-center gap-3">
                <Link to="/friends?add=1" className="inline-flex items-center gap-1 text-xs font-bold text-saffron-700 hover:underline">
                  <UserPlusIcon size={13} weight="bold" />
                  <span>{t("finalSpec.friendsExtra.addFriend")}</span>
                </Link>
                <Link to="/friends" className="text-xs font-bold text-ink underline">
                  {t("nav.friends")}
                </Link>
              </div>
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
                <Link to="/friends?add=1" className="inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-sm font-bold text-canvas">
                  <UserPlusIcon size={16} weight="bold" />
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
                const incomingReq = (friendRequests.data?.incoming ?? []).find(
                  (r) => r.status === "pending" && r.friendKey === f.friendKey,
                );

                return (
                  <div key={f.friendKey} className="flex items-center gap-3 px-4 py-3">
                    <Link to={`/friends/${encodeURIComponent(f.friendKey)}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar id={f.userId ?? f.friendKey} name={f.name} avatar={f.avatar} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-bold text-ink">{f.name}</p>
                          {f.connectionStatus === "pending_outgoing" && (
                            <span className="shrink-0 rounded border border-saffron-400/50 bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold text-saffron-700">
                              {t("finalSpec.friendsExtra.pendingBadge")}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-muted">
                          {f.connectionStatus === "pending_outgoing"
                            ? t("finalSpec.friendsExtra.waitingApproveHint", { name: firstName(f.name) })
                            : baari?.memberId === f.friendKey
                              ? t("finalSpec.friendsExtra.baariHint", { name: firstName(f.name) })
                              : f.groupCount > 0
                                ? `${f.groupCount} ${t("friends.groupLabel")}`
                                : f.confirmedLoanCount > 0 || f.unconfirmedLoanCount > 0
                                  ? t("friends.udhaarLabel")
                                  : f.connectionStatus === "connected"
                                    ? t("finalSpec.friendsExtra.connectedBadge")
                                    : t("friends.udhaarLabel")}
                        </p>
                      </div>
                    </Link>

                    <div className="flex items-center gap-2">
                      {incomingReq && (
                        <button
                          type="button"
                          disabled={acceptFriendReq.isPending}
                          onClick={() =>
                            acceptFriendReq.mutate(incomingReq.id, {
                              onSuccess: () =>
                                showSnackbar({
                                  message: t("finalSpec.friendsExtra.connectedToast", { name: incomingReq.otherName }),
                                }),
                            })
                          }
                          className="rounded-md bg-ink px-2.5 py-1 text-[11px] font-bold text-canvas hover:opacity-90"
                        >
                          {t("finalSpec.friendsExtra.acceptBtn")}
                        </button>
                      )}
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

          {trips.isPending && !trips.data ? (
            <Loading />
          ) : trips.isError && !trips.data ? (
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

      <QuickTabSheet
        open={qtOpen}
        onClose={() => {
          setQtOpen(false);
          setQtPrefill(null);
        }}
        source={qtSource}
        prefill={qtPrefill}
      />
      <BatchSmsImportSheet open={smsBatchOpen} onClose={() => setSmsBatchOpen(false)} />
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
