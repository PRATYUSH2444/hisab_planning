import {
  ApiError,
  api,
  downloadPeopleStatement,
  fetchSignedReceiptUrl,
  getQueuedQuickTabs,
  subscribeOfflineQuickTabs,
  useAcceptFriendRequest,
  useCancelFriendRequest,
  useConfirmPayClaim,
  useCreatePayLink,
  useDeclineFriendRequest,
  useDeletePeopleActivity,
  useFxRates,
  usePeopleActivity,
  usePeopleBreakdown,
  usePeoplePatch,
  usePeopleRemove,
  usePeopleSummary,
  usePeopleUdhaar,
  useRejectPayClaim,
  useResendFriendRequest,
  useRestorePeopleActivity,
  useUser,
  type QueuedQuickTab,
} from "@hisab/api-client";
import type { PeopleActivityItem, PeopleUdhaarItem, QuickTabRecord } from "@hisab/contracts";
import { buildWhatsAppUrl, convertNetsToCurrency, formatMoney } from "@hisab/core";
import {
  ArrowsClockwiseIcon,
  BellIcon,
  BellSlashIcon,
  CalendarBlankIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CheckIcon,
  CoffeeIcon,
  CopyIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  FilePdfIcon,
  HandCoinsIcon,
  LinkSimpleIcon,
  MagnifyingGlassIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  PushPinIcon,
  PushPinSlashIcon,
  QrCodeIcon,
  ReceiptIcon,
  ShareNetworkIcon,
  SparkleIcon,
  TrashIcon,
  UsersThreeIcon,
  WhatsappLogoIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Avatar } from "../components/Avatar";
import { FriendQuickTabsSheet, QuickTabSheet } from "../components/QuickTabSheet";
import {
  Button,
  HeroCard,
  IconButton,
  ListRow,
  MetaChip,
  SectionLabel,
  SegmentedControl,
  inputClass,
} from "../components/controls";
import {
  ConfirmSheet,
  EmptyState,
  ErrorNote,
  LoadError,
  MilestoneConfetti,
  OverflowMenu,
  ProofPreviewSheet,
  Sheet,
  showSnackbar,
  type OverflowAction,
} from "../components/feedback";
import {
  ActivityActionSheet,
  BaariPreviewSheet,
  EditFriendSheet,
  ExtendDueSheet,
  FriendDetailSkeleton,
  PayLinkQrSheet,
  UnifiedSettleSheet,
} from "../components/FriendDetailSheets";
import { NudgeSheet } from "../components/NudgeSheet";
import { Screen } from "../components/Screen";
import {
  cn,
  firstName,
  formatDayGroupLabel,
  formatDueRelative,
  formatRowTime,
  relativeTime,
  todayIso,
} from "../lib/format";

type TabKind = "breakdown" | "activity" | "udhaar";
type ActivityFilter = "all" | "expense" | "settlement" | "udhaar" | "nudge";

export function FriendDetail() {
  const { key, id } = useParams();
  const rawParam = key ?? id;
  const decodedKey = rawParam ? decodeURIComponent(rawParam) : undefined;
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const me = useUser();

  const [tab, setTab] = useState<TabKind>("breakdown");
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);
  const [actFilter, setActFilter] = useState<ActivityFilter>("all");
  const [actSearch, setActSearch] = useState("");
  const [actCursor, setActCursor] = useState<string | undefined>(undefined);
  const [extraActivity, setExtraActivity] = useState<PeopleActivityItem[]>([]);

  const [isOnline, setIsOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  const [moreOpen, setMoreOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [chaiOpen, setChaiOpen] = useState(false);
  const [quickTabsListOpen, setQuickTabsListOpen] = useState(false);
  const [editQuickTab, setEditQuickTab] = useState<QuickTabRecord | null>(null);
  const [queuedTabs, setQueuedTabs] = useState<QueuedQuickTab[]>(() => getQueuedQuickTabs());
  const [baariOpen, setBaariOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [actProofKey, setActProofKey] = useState<string | null>(null);
  const fxRates = useFxRates();
  const [extendLoan, setExtendLoan] = useState<PeopleUdhaarItem | null>(null);
  const [actionItem, setActionItem] = useState<PeopleActivityItem | null>(null);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [settledMilestone, setSettledMilestone] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);

  const payLongPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const payLongPressedRef = useRef(false);
  const rowLongPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const unsubQueue = subscribeOfflineQuickTabs(setQueuedTabs);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      unsubQueue();
    };
  }, []);

  useEffect(() => {
    const qNudge = searchParams.get("nudge");
    const qSettle = searchParams.get("settle");
    const qTab = searchParams.get("tab");
    if (qNudge === "1") {
      setNudgeOpen(true);
      setSearchParams({}, { replace: true });
    } else if (qSettle === "1") {
      setSettleOpen(true);
      setSearchParams({}, { replace: true });
    } else if (qTab === "quicktabs") {
      setQuickTabsListOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const summaryQuery = usePeopleSummary(decodedKey);
  const breakdownQuery = usePeopleBreakdown(decodedKey);
  const activityQuery = usePeopleActivity(decodedKey, {
    cursor: actCursor,
    q: actSearch.trim() || undefined,
    type: actFilter,
  });
  const udhaarQuery = usePeopleUdhaar(decodedKey);

  const createPayLink = useCreatePayLink();
  const patchFriend = usePeoplePatch(decodedKey ?? "");
  const removeFriend = usePeopleRemove();
  const confirmClaim = useConfirmPayClaim();
  const rejectClaim = useRejectPayClaim();
  const acceptFriendReq = useAcceptFriendRequest();
  const declineFriendReq = useDeclineFriendRequest();
  const resendFriendReq = useResendFriendRequest();
  const cancelFriendReq = useCancelFriendRequest();
  const delActivity = useDeletePeopleActivity(decodedKey ?? "");
  const restoreActivity = useRestorePeopleActivity(decodedKey ?? "");

  useEffect(() => {
    setActCursor(undefined);
    setExtraActivity([]);
  }, [decodedKey, actFilter, actSearch]);

  useEffect(() => {
    const items = activityQuery.data?.items;
    if (!items) return;
    if (!actCursor) {
      setExtraActivity(items);
    } else {
      setExtraActivity((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...items.filter((i) => !seen.has(i.id))];
      });
    }
  }, [activityQuery.data, actCursor]);

  const groupedActivity = useMemo(() => {
    const groups: Array<{ label: string; items: PeopleActivityItem[] }> = [];
    for (const item of extraActivity) {
      const lbl = formatDayGroupLabel(item.createdAt, i18n.language);
      const last = groups[groups.length - 1];
      if (last && last.label === lbl) {
        last.items.push(item);
      } else {
        groups.push({ label: lbl, items: [item] });
      }
    }
    return groups;
  }, [extraActivity, i18n.language]);

  if (summaryQuery.isPending && !summaryQuery.data) {
    return (
      <Screen back="/friends" detailTitle={t("friends.title")}>
        <FriendDetailSkeleton />
      </Screen>
    );
  }

  if (summaryQuery.isError && !summaryQuery.data) {
    if (summaryQuery.error instanceof ApiError && summaryQuery.error.status === 404) {
      return (
        <Screen back="/friends" detailTitle={t("friends.title")}>
          <EmptyState
            title={t("friends.empty")}
            text={t("friendsDetail.breakdownEmptyText", { name: t("friends.title") })}
            action={<Button onClick={() => navigate("/friends")}>{t("nav.friends")}</Button>}
          />
        </Screen>
      );
    }
    return (
      <Screen back="/friends" detailTitle={t("friends.title")}>
        <LoadError error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />
      </Screen>
    );
  }

  const summary = summaryQuery.data;
  const breakdown = breakdownQuery.data ?? [];
  const udhaarList = udhaarQuery.data ?? [];

  const netEntries = Object.entries(summary.nets);
  const activeEntry =
    (selectedCurrency ? netEntries.find(([c]) => c === selectedCurrency) : undefined) ??
    netEntries.find(([c]) => c === summary.primaryCurrency) ??
    netEntries[0] ??
    ([summary.primaryCurrency || me.currency, 0] as const);
  const activeCur = activeEntry[0];
  const activeVal = activeEntry[1];

  const isSettled = netEntries.length === 0 || activeVal === 0;
  const heroToneClass =
    activeVal > 0 ? "text-owed-700" : activeVal < 0 ? "text-owe-600" : "text-muted";
  const heroStatusText =
    activeVal > 0
      ? t("friends.owesYou")
      : activeVal < 0
        ? t("friends.youOwe")
        : t("friendsDetail.allSettledBadge");

  const breakdownForCur = breakdown.filter((b) => b.currency === activeCur);
  const breakdownSumMinor = breakdownForCur.reduce((s, b) => s + b.amountMinor, 0);

  const ensurePayLink = (onReady: (fullUrl: string) => void) => {
    const amt = activeVal > 0 ? activeVal : undefined;
    createPayLink.mutate(
      { friendKey: summary.friendKey, currency: activeCur, amount: amt },
      {
        onSuccess: (res) => {
          const full = `${window.location.origin}${res.url}`;
          setQrUrl(full);
          onReady(full);
        },
      },
    );
  };

  const handlePayLinkTap = () => {
    if (payLongPressedRef.current) {
      payLongPressedRef.current = false;
      return;
    }
    ensurePayLink(async (full) => {
      await navigator.clipboard?.writeText(full).catch(() => {});
      showSnackbar({ message: t("friends.copiedPayLink") });
    });
  };

  const handleOpenPayQr = () => {
    setQrOpen(true);
    ensurePayLink(() => {});
  };

  const handleDownloadStatement = async (fmt: "csv" | "pdf") => {
    try {
      const blob = await downloadPeopleStatement(summary.friendKey, fmt);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const slug = summary.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "friend";
      a.href = url;
      a.download = `hisab-${slug}-statement.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showSnackbar({ message: t("errors.generic") });
    }
  };

  const handleShareStatement = async () => {
    const balLine =
      activeVal > 0
        ? `${t("friends.owesYou")}: ${formatMoney(activeVal, activeCur, i18n.language)}`
        : activeVal < 0
          ? `${t("friends.youOwe")}: ${formatMoney(Math.abs(activeVal), activeCur, i18n.language)}`
          : t("friendsDetail.allSettledBadge");
    const lines = [
      `Hisab · ${summary.name}`,
      balLine,
      ...breakdown.slice(0, 6).map((b) => `- ${b.title}: ${b.amountMinor > 0 ? "+" : "-"}${formatMoney(Math.abs(b.amountMinor), b.currency, i18n.language)}`),
    ].join("\n");
    if (typeof navigator.share === "function") {
      await navigator.share({ title: `Hisab · ${summary.name}`, text: lines }).catch(() => {});
    } else {
      await navigator.clipboard?.writeText(lines).catch(() => {});
      showSnackbar({ message: t("nudge.copied") });
    }
  };

  const newLoanSearch = new URLSearchParams({
    name: summary.name,
    ...(summary.email ? { email: summary.email } : {}),
    ...(summary.userId ? { userId: summary.userId } : {}),
  }).toString();

  const overflowActions: OverflowAction[] = [
    {
      id: "edit",
      label: t("friendsDetail.editContact"),
      icon: <PencilSimpleIcon size={20} weight="regular" />,
      onSelect: () => setEditOpen(true),
    },
    {
      id: "qr",
      label: t("friendsDetail.qrCardTitle"),
      icon: <QrCodeIcon size={20} weight="regular" />,
      onSelect: handleOpenPayQr,
    },
    {
      id: "pin",
      label: summary.pinned ? t("friendsDetail.unpinFriend") : t("friendsDetail.pinFriend"),
      icon: summary.pinned ? (
        <PushPinSlashIcon size={20} weight="regular" />
      ) : (
        <PushPinIcon size={20} weight="regular" />
      ),
      onSelect: () =>
        patchFriend.mutate(
          { pinned: !summary.pinned },
          { onSuccess: () => showSnackbar({ message: t("account.saved") }) },
        ),
    },
    {
      id: "mute",
      label: summary.muted ? t("friendsDetail.unmuteReminders") : t("friendsDetail.muteReminders"),
      icon: summary.muted ? (
        <BellIcon size={20} weight="regular" />
      ) : (
        <BellSlashIcon size={20} weight="regular" />
      ),
      onSelect: () =>
        patchFriend.mutate(
          { muted: !summary.muted },
          { onSuccess: () => showSnackbar({ message: t("account.saved") }) },
        ),
    },
    {
      id: "csv",
      label: t("friendsDetail.exportCsv"),
      icon: <DownloadSimpleIcon size={20} weight="regular" />,
      onSelect: () => void handleDownloadStatement("csv"),
    },
    {
      id: "pdf",
      label: t("friendsDetail.exportPdf"),
      icon: <FilePdfIcon size={20} weight="regular" />,
      onSelect: () => void handleDownloadStatement("pdf"),
    },
    {
      id: "share",
      label: t("friendsDetail.shareStatement"),
      icon: <ShareNetworkIcon size={20} weight="regular" />,
      onSelect: () => void handleShareStatement(),
    },
    {
      id: "remove",
      label: t("friendsDetail.removeFriend"),
      icon: <TrashIcon size={20} weight="regular" />,
      danger: true,
      onSelect: () => setRemoveConfirmOpen(true),
    },
  ];

  const handleMarkUdhaarPaid = async (item: PeopleUdhaarItem) => {
    try {
      await api("POST", `/ledger/loans/${item.loanId}/repayments`, {
        amount: Math.abs(item.netMinor),
        date: todayIso(),
        method: "upi",
        note: "Settled from Friend Detail",
      });
      await summaryQuery.refetch();
      await breakdownQuery.refetch();
      await udhaarQuery.refetch();
      await activityQuery.refetch();
      showSnackbar({ message: t("friendsDetail.markPaidSuccessToast") });
    } catch {
      showSnackbar({ message: t("errors.generic") });
    }
  };

  return (
    <Screen
      back="/friends"
      detailTitle={summary.name}
      headerRight={
        <IconButton
          ariaLabel={t("friendsDetail.moreActions")}
          variant="ghost"
          onClick={() => setMoreOpen(true)}
          className="-mr-2"
        >
          <DotsThreeIcon size={24} weight="regular" />
        </IconButton>
      }
    >
      <MilestoneConfetti trigger={settledMilestone} />

      <div className="space-y-4">
        {!isOnline && (
          <div
            role="status"
            className="rounded-[14px] border border-saffron-400/40 bg-saffron-100 px-3.5 py-2.5 text-xs font-bold text-saffron-700"
          >
            {t("friendsDetail.offlineBanner")}
          </div>
        )}

        {queuedTabs
          .filter((qt) => qt.payload.entries.some((e) => e.friendId === summary.friendKey))
          .map((qt) => {
            const ent = qt.payload.entries.find((e) => e.friendId === summary.friendKey)!;
            const amt = ent.amountMinor ?? ent.amount_minor ?? 0;
            const signed = qt.payload.direction === "i_paid" ? amt : -amt;
            const cur = qt.payload.currency ?? activeCur;
            return (
              <div
                key={qt.localId}
                className="flex items-center justify-between gap-2 rounded-[14px] border border-saffron-400/40 bg-surface px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-ink">
                    {qt.payload.note || t(`quickTab.categories.${qt.payload.category}`)}
                  </p>
                  <p className="text-[11px] font-medium text-saffron-700">{t("quickTab.offlinePendingChip")}</p>
                </div>
                <span className={cn("num text-sm font-bold", signed >= 0 ? "text-owed-700" : "text-owe-600")}>
                  {signed >= 0 ? "+" : "-"}
                  {formatMoney(Math.abs(signed), cur, i18n.language)}
                </span>
              </div>
            );
          })}

        {/* Pending Friend Connection Banner */}
        {summary.connectionStatus === "pending_outgoing" && summary.requestId && (
          <div className="space-y-3 rounded-[20px] border border-saffron-400/50 bg-surface p-4 shadow-card">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="inline-block rounded border border-saffron-400/50 bg-saffron-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-saffron-700">
                  {t("finalSpec.friendsExtra.pendingBadge")}
                </span>
                <p className="mt-1.5 text-sm font-bold text-ink">
                  {t("finalSpec.friendsExtra.waitingApproveHint", { name: firstName(summary.name) })}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {summary.inviteUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const full =
                        typeof window !== "undefined"
                          ? `${window.location.origin}${summary.inviteUrl}`
                          : summary.inviteUrl!;
                      void navigator.clipboard?.writeText(full);
                      showSnackbar({ message: t("finalSpec.friendsExtra.copiedInviteToast") });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
                  >
                    <CopyIcon size={14} weight="bold" />
                    {t("finalSpec.friendsExtra.copyInviteBtn")}
                  </button>
                  <a
                    href={buildWhatsAppUrl(
                      t("finalSpec.friendsExtra.whatsappInviteText", {
                        name: summary.name,
                        url:
                          typeof window !== "undefined"
                            ? `${window.location.origin}${summary.inviteUrl}`
                            : summary.inviteUrl,
                      }),
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white hover:opacity-95"
                  >
                    <WhatsappLogoIcon size={14} weight="fill" />
                    {t("finalSpec.friendsExtra.shareWhatsappInvite")}
                  </a>
                </>
              )}
              {summary.email && (
                <button
                  type="button"
                  disabled={resendFriendReq.isPending}
                  onClick={() =>
                    resendFriendReq.mutate(summary.requestId!, {
                      onSuccess: () => showSnackbar({ message: t("finalSpec.friendsExtra.resentToast") }),
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
                >
                  <PaperPlaneTiltIcon size={14} weight="bold" />
                  {t("finalSpec.friendsExtra.resendBtn")}
                </button>
              )}
              <button
                type="button"
                disabled={cancelFriendReq.isPending}
                onClick={() => cancelFriendReq.mutate(summary.requestId!)}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
              >
                {t("finalSpec.friendsExtra.cancelInviteBtn")}
              </button>
            </div>
          </div>
        )}

        {summary.connectionStatus === "pending_incoming" && summary.requestId && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-saffron-400/50 bg-saffron-100/40 p-4 shadow-card">
            <p className="text-sm font-bold text-ink">
              {t("finalSpec.friendsExtra.incomingRequestHint", { name: firstName(summary.name) })}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={declineFriendReq.isPending}
                onClick={() =>
                  declineFriendReq.mutate(summary.requestId!, {
                    onSuccess: () => {
                      showSnackbar({ message: t("finalSpec.friendsExtra.declinedToast") });
                      navigate("/friends", { replace: true });
                    },
                  })
                }
                className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
              >
                {t("finalSpec.friendsExtra.declineBtn")}
              </button>
              <button
                type="button"
                disabled={acceptFriendReq.isPending}
                onClick={() =>
                  acceptFriendReq.mutate(summary.requestId!, {
                    onSuccess: () =>
                      showSnackbar({
                        message: t("finalSpec.friendsExtra.connectedToast", { name: summary.name }),
                      }),
                  })
                }
                className="inline-flex items-center gap-1 rounded-md bg-ink px-3.5 py-1.5 text-xs font-bold text-canvas"
              >
                <CheckIcon size={13} weight="bold" />
                {t("finalSpec.friendsExtra.acceptBtn")}
              </button>
            </div>
          </div>
        )}

        {/* Single Hero Card: identity + divider + balance answer */}
        <HeroCard className="space-y-3.5">
          <div className="flex items-center gap-3">
            <Avatar
              id={summary.userId || summary.friendKey}
              name={summary.name}
              avatar={summary.avatar}
              size="avatar48"
              shape="circle"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-[17px] font-bold leading-6 text-ink">{summary.name}</p>
                {summary.pinned && (
                  <MetaChip tone="amber" className="h-6 px-2 text-[11px]">
                    {t("friendsDetail.pinnedChip")}
                  </MetaChip>
                )}
                {summary.muted && (
                  <MetaChip tone="neutral" className="h-6 px-2 text-[11px]">
                    {t("friendsDetail.mutedChip")}
                  </MetaChip>
                )}
              </div>
              {summary.email && (
                <p className="truncate text-[13px] font-medium leading-[18px] text-muted">{summary.email}</p>
              )}
              {summary.note && (
                <p className="mt-0.5 truncate text-[13px] font-medium leading-[18px] text-muted">{summary.note}</p>
              )}
            </div>
          </div>

          <div className="border-t border-line pt-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <SectionLabel className={heroToneClass}>{heroStatusText}</SectionLabel>
              {netEntries.length > 1 && (
                <div className="flex gap-1.5">
                  {netEntries.map(([cur]) => (
                    <button
                      key={cur}
                      type="button"
                      onClick={() => setSelectedCurrency(cur)}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-xs font-semibold transition",
                        activeCur === cur
                          ? "border-ink bg-ink text-canvas"
                          : "border-line bg-canvas text-muted hover:text-ink",
                      )}
                    >
                      {cur}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <p className={cn("num text-[40px] font-extrabold leading-[44px] tracking-tight", heroToneClass)}>
              {activeVal < 0 ? "-" : ""}
              {formatMoney(Math.abs(activeVal), activeCur, i18n.language)}
            </p>
            {netEntries.length > 1 && (() => {
              const targetBase = summary.primaryCurrency || me.currency;
              const est = convertNetsToCurrency(summary.nets, targetBase, fxRates.data?.perUsd);
              if (est.convertedCurrencies.length === 0) return null;
              return (
                <p className="num text-xs font-semibold text-saffron-700">
                  {t("home.combinedEstNet", { amount: formatMoney(est.totalMinor, targetBase, i18n.language, { signed: true }) })}
                </p>
              );
            })()}

            <p className="text-[13px] font-medium leading-[18px] text-muted">
              {isSettled
                ? t("friendsDetail.settledCardSub")
                : t("friendsDetail.summaryCountsLine", {
                    groups: t("friendsDetail.groupsCount", { count: summary.groupsCount }),
                    udhaar: summary.udhaarCount,
                    chai: t("friendsDetail.chaiCount", { count: summary.chaiCount }),
                  })}
            </p>

            {(summary.lastNudgedAt || summary.lastSettledDaysAgo !== null || summary.usuallyPaysDays !== null) && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium leading-[18px] text-muted">
                {summary.lastNudgedAt && (
                  <span>{t("friends.lastNudged", { when: relativeTime(summary.lastNudgedAt, i18n.language) })}</span>
                )}
                {summary.usuallyPaysDays !== null && (
                  <span>
                    {summary.lastNudgedAt ? "· " : ""}
                    {summary.usuallyPaysDays === 0
                      ? t("friendsDetail.usuallyPaysFast")
                      : t("friendsDetail.usuallyPaysDays", { count: summary.usuallyPaysDays })}
                  </span>
                )}
                {summary.lastSettledDaysAgo !== null && (
                  <span>
                    {summary.lastNudgedAt || summary.usuallyPaysDays !== null ? "· " : ""}
                    {summary.lastSettledDaysAgo === 0
                      ? t("friendsDetail.lastSettledToday")
                      : t("friendsDetail.lastSettledDays", { count: summary.lastSettledDaysAgo })}
                  </span>
                )}
              </div>
            )}

            {summary.baari && (
              <div className="flex w-fit max-w-full min-w-0 items-center gap-1 overflow-hidden rounded-full border border-saffron-400/40 bg-saffron-100 pl-3 pr-1 py-0.5 text-xs font-semibold text-saffron-700">
                <button
                  type="button"
                  onClick={() => setBaariOpen(true)}
                  className="inline-flex min-h-9 min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left"
                >
                  <SparkleIcon size={16} weight="fill" className="shrink-0" />
                  <span className="truncate">
                    {summary.baari.payerIsViewer
                      ? t("friendsDetail.baariActionSelf")
                      : t("friendsDetail.baariAction", { name: firstName(summary.name) })}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={t("common.close")}
                  onClick={() =>
                    patchFriend.mutate(
                      { baariDismissedUntil: Date.now() + 7 * 86_400_000 },
                      { onSuccess: () => showSnackbar({ message: t("friendsDetail.baariDismissedToast") }) },
                    )
                  }
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-saffron-700 hover:bg-saffron-400/20"
                >
                  <XIcon size={14} weight="bold" />
                </button>
              </div>
            )}
          </div>
        </HeroCard>

        {/* Primary Action Row: 1 wide + max 2 square 48px IconButtons */}
        {(() => {
          const openDirectSplit = () => {
            const qs = new URLSearchParams({
              tab: "friend",
              withFriend: summary.friendKey,
              name: summary.name,
              returnTo: `/friends/${encodeURIComponent(summary.friendKey)}`,
            });
            if (summary.email) qs.set("email", summary.email);
            if (summary.userId) qs.set("userId", summary.userId);
            navigate(`/expense/new?${qs.toString()}`);
          };
          return (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                {isSettled ? (
                  <>
                    <Button
                      variant="primary"
                      className="flex-1"
                      onClick={openDirectSplit}
                      icon={<PlusIcon size={20} weight="regular" />}
                    >
                      {t("friendsDetail.addSplit")}
                    </Button>
                    <IconButton
                      ariaLabel={t("friendsDetail.qrCardTitle")}
                      disabled={createPayLink.isPending}
                      onClick={handleOpenPayQr}
                    >
                      <QrCodeIcon size={20} weight="regular" />
                    </IconButton>
                  </>
                ) : (
                  <>
                    <Button
                      variant="primary"
                      className="flex-1"
                      onClick={() => setSettleOpen(true)}
                      icon={<CheckCircleIcon size={20} weight="regular" />}
                    >
                      {t("friendsDetail.settleUpBtn")}
                    </Button>
                    <IconButton
                      ariaLabel={t("friends.payLink")}
                      disabled={createPayLink.isPending}
                      onClick={handlePayLinkTap}
                      onPointerDown={() => {
                        payLongPressedRef.current = false;
                        payLongPressRef.current = setTimeout(() => {
                          payLongPressedRef.current = true;
                          handleOpenPayQr();
                        }, 500);
                      }}
                      onPointerUp={() => {
                        if (payLongPressRef.current) clearTimeout(payLongPressRef.current);
                      }}
                      onPointerLeave={() => {
                        if (payLongPressRef.current) clearTimeout(payLongPressRef.current);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        handleOpenPayQr();
                      }}
                    >
                      <LinkSimpleIcon size={20} weight="regular" />
                    </IconButton>
                    {activeVal > 0 && (
                      <IconButton
                        ariaLabel={t("friendsDetail.sendGentleNudge")}
                        onClick={() => setNudgeOpen(true)}
                      >
                        <BellIcon size={20} weight="regular" />
                      </IconButton>
                    )}
                  </>
                )}
              </div>

              {/* Secondary Action Row */}
              <div className={cn("grid gap-2", isSettled ? "grid-cols-2" : "grid-cols-3")}>
                {!isSettled && (
                  <Button
                    variant="secondary"
                    className="px-2.5 text-xs"
                    onClick={openDirectSplit}
                    icon={<PlusIcon size={17} weight="regular" />}
                  >
                    <span className="truncate">{t("friendsDetail.addSplit")}</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  className={isSettled ? undefined : "px-2.5 text-xs"}
                  onClick={() => navigate(`/loans/new?${newLoanSearch}`)}
                  icon={<HandCoinsIcon size={isSettled ? 20 : 17} weight="regular" />}
                >
                  <span className="truncate">{t("friendsDetail.newUdhaarShort")}</span>
                </Button>
                <Button
                  variant="secondary"
                  className={isSettled ? undefined : "px-2.5 text-xs"}
                  onClick={() => setChaiOpen(true)}
                  icon={<CoffeeIcon size={isSettled ? 20 : 17} weight="regular" />}
                >
                  <span className="truncate">{t("friendsDetail.chaiTabShort")}</span>
                </Button>
              </div>
            </div>
          );
        })()}

        <ErrorNote error={createPayLink.error ?? removeFriend.error ?? delActivity.error} />

        {/* Pending Claims Confirmation */}
        {summary.pendingClaims.length > 0 && (
          <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-saffron-400/40 bg-surface">
            {summary.pendingClaims.map((claim) => (
              <div key={claim.id} className="space-y-3 p-4">
                <div>
                  <p className="text-[15px] font-bold leading-[22px] text-ink">
                    {t("friends.claimedPaid", {
                      name: claim.fromName,
                      amount: formatMoney(claim.amount, claim.currency, i18n.language),
                    })}
                  </p>
                  <p className="text-[13px] font-medium text-muted">
                    {t(`settle.methods.${claim.method}`)}
                    {claim.reference ? ` · ${claim.reference}` : ""}
                  </p>
                  {claim.proofKey && (
                    <button
                      type="button"
                      onClick={async () => {
                        setProofOpen(true);
                        setProofLoading(true);
                        setProofUrl(null);
                        try {
                          const signed = await fetchSignedReceiptUrl(claim.proofKey!);
                          setProofUrl(signed.url);
                        } catch {
                          setProofUrl(null);
                        } finally {
                          setProofLoading(false);
                        }
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-bold text-ink hover:border-ink/40"
                    >
                      <ReceiptIcon size={14} weight="duotone" className="text-saffron-700" />
                      {t("publicPay.viewProof")}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    danger
                    disabled={rejectClaim.isPending}
                    onClick={() => rejectClaim.mutate(claim.id)}
                  >
                    {t("friends.notReceived")}
                  </Button>
                  <Button
                    variant="primary"
                    disabled={confirmClaim.isPending}
                    onClick={() => confirmClaim.mutate(claim.id)}
                    icon={<CheckIcon size={20} weight="regular" />}
                  >
                    {t("friends.confirmReceived")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Sticky Segmented Tabs */}
        <div className="sticky top-14 z-10 -mx-4 bg-canvas/95 px-4 py-1.5 backdrop-blur-sm">
          <SegmentedControl
            label={t("friends.breakdown")}
            value={tab}
            onChange={setTab}
            options={[
              { value: "breakdown", label: t("friendsDetail.tabBreakdown"), count: summary.counts.breakdown },
              { value: "activity", label: t("friendsDetail.tabActivity"), count: summary.counts.activity },
              { value: "udhaar", label: t("friendsDetail.tabUdhaar"), count: summary.counts.udhaar },
            ]}
          />
        </div>

        {/* Breakdown Tab */}
        {tab === "breakdown" && (
          <section className="space-y-2.5">
            {breakdownForCur.length === 0 ? (
              <div className="rounded-[20px] border border-line bg-surface">
                <EmptyState
                  title={t("friendsDetail.breakdownEmptyTitle")}
                  text={t("friendsDetail.breakdownEmptyText", { name: summary.name })}
                  action={
                    <Button variant="secondary" onClick={() => navigate("/expense/new")} icon={<PlusIcon size={20} weight="regular" />}>
                      {t("friendsDetail.addSplit")}
                    </Button>
                  }
                />
              </div>
            ) : (
              <>
                <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface shadow-card">
                  {breakdownForCur.map((item) => {
                    const RowIcon =
                      item.kind === "group" ? UsersThreeIcon : item.kind === "chai" ? CoffeeIcon : HandCoinsIcon;
                    const kindText =
                      item.kind === "group"
                        ? t("friends.groupLabel")
                        : item.kind === "chai"
                          ? t("friendsDetail.chaiLabel")
                          : t("friends.udhaarLabel");
                    const due = formatDueRelative(item.dueDate, i18n.language);
                    return (
                      <ListRow
                        key={item.id}
                        leadingIcon={<RowIcon size={20} weight="regular" />}
                        title={item.title}
                        meta={
                          <>
                            <MetaChip tone="neutral" className="h-6 px-2 text-[11px]">
                              {kindText}
                            </MetaChip>
                            {item.kind === "chai" && item.count !== undefined && (
                              <span>{t("friendsDetail.chaiCount", { count: item.count })}</span>
                            )}
                            {due && (
                              <span className={cn(due.overdue && "font-semibold text-owe-600")}>{due.label}</span>
                            )}
                          </>
                        }
                        right={
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "num text-[15px] font-bold",
                                item.amountMinor >= 0 ? "text-owed-700" : "text-owe-600",
                              )}
                            >
                              {item.amountMinor >= 0 ? "+" : "-"}
                              {formatMoney(Math.abs(item.amountMinor), item.currency, i18n.language)}
                            </span>
                            <CaretRightIcon size={20} weight="regular" className="text-muted" />
                          </div>
                        }
                        onClick={() => {
                          if (item.kind === "chai") setQuickTabsListOpen(true);
                          else navigate(item.linkTo);
                        }}
                      />
                    );
                  })}
                </div>
                <p className="px-2 text-right text-[13px] font-medium text-muted">
                  {t("friendsDetail.breakdownTotalCheck", {
                    amount: formatMoney(Math.abs(breakdownSumMinor), activeCur, i18n.language),
                  })}
                </p>
              </>
            )}
          </section>
        )}

        {/* Activity Tab */}
        {tab === "activity" && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <MagnifyingGlassIcon size={18} weight="regular" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={actSearch}
                  onChange={(e) => setActSearch(e.target.value)}
                  placeholder={t("friendsDetail.activitySearchPlaceholder")}
                  aria-label={t("friendsDetail.activitySearchPlaceholder")}
                  className={cn(inputClass, "min-h-11 pl-9 py-2 text-sm")}
                />
              </div>
              <IconButton
                ariaLabel={t("friendsDetail.refresh")}
                variant="secondary"
                onClick={() => {
                  void summaryQuery.refetch();
                  void activityQuery.refetch();
                }}
              >
                <ArrowsClockwiseIcon size={20} weight="regular" />
              </IconButton>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {(
                [
                  ["all", t("friendsDetail.activityFilterAll")],
                  ["expense", t("friendsDetail.activityFilterExpense")],
                  ["settlement", t("friendsDetail.activityFilterSettlement")],
                  ["udhaar", t("friendsDetail.activityFilterUdhaar")],
                  ["nudge", t("friendsDetail.activityFilterNudge")],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setActFilter(val)}
                  className={cn(
                    "min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition",
                    actFilter === val
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-surface text-muted hover:text-ink",
                  )}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {groupedActivity.length === 0 ? (
              <div className="rounded-[20px] border border-line bg-surface">
                <EmptyState
                  title={t("friendsDetail.activityEmptyTitle")}
                  text={t("friendsDetail.activityEmptyText", { name: summary.name })}
                  action={
                    <Button variant="secondary" onClick={() => setChaiOpen(true)} icon={<CoffeeIcon size={20} weight="regular" />}>
                      {t("friendsDetail.chaiTabShort")}
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="space-y-4">
                {groupedActivity.map((grp) => (
                  <div key={grp.label} className="space-y-2">
                    <SectionLabel className="px-1">{grp.label}</SectionLabel>
                    <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface shadow-card">
                      {grp.items.map((it) => {
                        const RowIcon =
                          it.type === "nudge"
                            ? BellIcon
                            : it.type === "settlement"
                              ? CheckCircleIcon
                              : it.type === "chai"
                                ? CoffeeIcon
                                : it.type === "udhaar"
                                  ? HandCoinsIcon
                                  : UsersThreeIcon;
                        return (
                          <div
                            key={it.id}
                            onTouchStart={(e) => {
                              touchStartXRef.current = e.touches[0]?.clientX ?? null;
                            }}
                            onTouchEnd={(e) => {
                              const start = touchStartXRef.current;
                              touchStartXRef.current = null;
                              const end = e.changedTouches[0]?.clientX ?? null;
                              if (start !== null && end !== null && start - end > 64) {
                                setActionItem(it);
                              }
                            }}
                          >
                            <ListRow
                              leadingIcon={<RowIcon size={20} weight="regular" />}
                              title={it.title}
                              meta={
                                <>
                                  <span>{formatRowTime(it.createdAt, i18n.language)}</span>
                                  {it.disputeStatus === "disputed" && (
                                    <MetaChip tone="coral" className="h-6 px-2 text-[11px]">
                                      {t("quickTab.disputedTag")}
                                    </MetaChip>
                                  )}
                                  {it.proofKey && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActProofKey(it.proofKey!);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-bold text-ink hover:border-ink/40"
                                    >
                                      <ReceiptIcon size={11} weight="bold" />
                                      {t("friendsDetail.viewProof")}
                                    </button>
                                  )}
                                  {it.subtitle && <span className="truncate">· {it.subtitle}</span>}
                                </>
                              }
                              right={
                                it.amountMinor !== null && it.currency ? (
                                  <span
                                    className={cn(
                                      "num text-[15px] font-bold",
                                      it.amountMinor >= 0 ? "text-owed-700" : "text-owe-600",
                                    )}
                                  >
                                    {it.amountMinor >= 0 ? "+" : "-"}
                                    {formatMoney(Math.abs(it.amountMinor), it.currency, i18n.language)}
                                  </span>
                                ) : (
                                  <CaretRightIcon size={20} weight="regular" className="text-muted" />
                                )
                              }
                              onClick={() => {
                                if (it.type === "chai") setQuickTabsListOpen(true);
                                else if (it.linkTo) navigate(it.linkTo);
                                else setActionItem(it);
                              }}
                              onPointerDown={() => {
                                rowLongPressRef.current = setTimeout(() => setActionItem(it), 500);
                              }}
                              onPointerUp={() => {
                                if (rowLongPressRef.current) clearTimeout(rowLongPressRef.current);
                              }}
                              onPointerLeave={() => {
                                if (rowLongPressRef.current) clearTimeout(rowLongPressRef.current);
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setActionItem(it);
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {activityQuery.data?.nextCursor && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => setActCursor(activityQuery.data?.nextCursor ?? undefined)}
                  >
                    {t("friendsDetail.loadMore")}
                  </Button>
                )}
              </div>
            )}
          </section>
        )}

        {/* Udhaar Tab */}
        {tab === "udhaar" && (
          <section className="space-y-3">
            {udhaarList.length === 0 ? (
              <div className="rounded-[20px] border border-line bg-surface">
                <EmptyState
                  title={t("friendsDetail.udhaarEmptyTitle")}
                  text={t("friendsDetail.udhaarEmptyText", { name: summary.name })}
                  action={
                    <Button
                      variant="secondary"
                      onClick={() => navigate(`/loans/new?${newLoanSearch}`)}
                      icon={<HandCoinsIcon size={20} weight="regular" />}
                    >
                      {t("friendsDetail.newUdhaarShort")}
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-surface shadow-card">
                {udhaarList.map((ln) => {
                  const due = formatDueRelative(ln.dueDate, i18n.language);
                  const activeBalance = Math.abs(ln.netMinor) > 0;
                  return (
                    <div key={ln.loanId} className="space-y-2.5 p-4">
                      <button
                        type="button"
                        onClick={() => navigate(`/loans/${ln.loanId}`)}
                        className="flex w-full items-center gap-3 text-left"
                      >
                        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-canvas text-ink">
                          <HandCoinsIcon size={20} weight="regular" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[15px] font-semibold leading-[22px] text-ink">
                            {ln.note || t("friends.udhaarLabel")}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] font-medium leading-[18px] text-muted">
                            {!ln.confirmed && (
                              <MetaChip tone="amber" className="h-6 px-2 text-[11px]">
                                {t("friendsDetail.pendingConfirmChip")}
                              </MetaChip>
                            )}
                            {due && (
                              <span className={cn(due.overdue && "font-semibold text-owe-600")}>{due.label}</span>
                            )}
                          </div>
                        </div>
                        <span
                          className={cn(
                            "num shrink-0 text-[15px] font-bold",
                            ln.netMinor >= 0 ? "text-owed-700" : "text-owe-600",
                          )}
                        >
                          {ln.netMinor >= 0 ? "+" : "-"}
                          {formatMoney(Math.abs(ln.netMinor), ln.currency, i18n.language)}
                        </span>
                      </button>

                      {activeBalance && ln.confirmed && (
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            variant="secondary"
                            onClick={() => void handleMarkUdhaarPaid(ln)}
                            icon={<CheckIcon size={20} weight="regular" />}
                          >
                            {t("friendsDetail.markPaidBtn")}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => setExtendLoan(ln)}
                            icon={<CalendarBlankIcon size={20} weight="regular" />}
                          >
                            {t("friendsDetail.extendDueBtn")}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Sheets */}
      <UnifiedSettleSheet
        open={settleOpen}
        onClose={() => setSettleOpen(false)}
        summary={summary}
        breakdown={breakdown}
        currency={activeCur}
        defaultMode={breakdownForCur.length > 1 ? "net_all" : "single"}
        onSettledToZero={() => setSettledMilestone(true)}
      />

      <NudgeSheet
        open={nudgeOpen}
        onClose={() => setNudgeOpen(false)}
        friendKey={summary.friendKey}
        friendName={summary.name}
        currency={activeCur}
        amountMinor={Math.max(0, activeVal)}
        context={breakdown[0]?.title || t("friends.udhaarLabel")}
        lastNudgeAt={summary.lastNudgedAt}
        nudgeCount7d={summary.nudgeCount7d}
        nudgeCap7d={summary.nudgeCap7d}
        autoRemindEveryDays={summary.autoRemindEveryDays}
        friendPhone={summary.phone}
      />

      <PayLinkQrSheet
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        friendName={summary.name}
        amountMinor={Math.max(0, activeVal)}
        currency={activeCur}
        url={qrUrl}
      />

      <BaariPreviewSheet open={baariOpen} onClose={() => setBaariOpen(false)} summary={summary} />

      <EditFriendSheet open={editOpen} onClose={() => setEditOpen(false)} summary={summary} />

      <ExtendDueSheet loan={extendLoan} onClose={() => setExtendLoan(null)} />

      <ActivityActionSheet
        item={actionItem}
        onClose={() => setActionItem(null)}
        onDelete={(it) => {
          delActivity.mutate(it.id, {
            onSuccess: () => {
              showSnackbar({
                message: t("friendsDetail.entryDeletedToast"),
                undoLabel: t("friendsDetail.undoBtn"),
                onUndo: () => restoreActivity.mutate(it.id),
              });
            },
          });
        }}
      />

      <OverflowMenu
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title={t("friendsDetail.moreActions")}
        actions={overflowActions}
      />

      <ConfirmSheet
        open={removeConfirmOpen}
        onClose={() => setRemoveConfirmOpen(false)}
        confirmLabel={
          summary.permissions.canRemove ? t("friendsDetail.removeFriend") : t("friendsDetail.settleUpBtn")
        }
        danger={summary.permissions.canRemove}
        title={
          summary.permissions.canRemove
            ? t("friendsDetail.removeAllowedHint", { name: summary.name })
            : t("friendsDetail.removeBlockedHint", {
                count: summary.permissions.outstandingCount,
                name: summary.name,
              })
        }
        onConfirm={() => {
          if (!summary.permissions.canRemove) {
            setSettleOpen(true);
            return;
          }
          removeFriend.mutate(summary.friendKey, {
            onSuccess: () => {
              showSnackbar({ message: t("friendsDetail.removedToast") });
              navigate("/friends", { replace: true });
            },
          });
        }}
      />

      <QuickTabSheet
        open={chaiOpen || Boolean(editQuickTab)}
        onClose={() => {
          setChaiOpen(false);
          setEditQuickTab(null);
        }}
        defaultFriend={{
          friendKey: summary.friendKey,
          name: summary.name,
          email: summary.email,
          userId: summary.userId,
          phone: summary.phone,
        }}
        lockFriend={!editQuickTab}
        source="friend_detail"
        editTab={editQuickTab}
        onRemindFriend={() => setNudgeOpen(true)}
        onSettleFriend={() => setSettleOpen(true)}
      />

      <FriendQuickTabsSheet
        open={quickTabsListOpen}
        onClose={() => setQuickTabsListOpen(false)}
        friendKey={summary.friendKey}
        friendName={summary.name}
        primaryCurrency={activeCur}
        stats={summary.quickTabStats}
        onLogNew={() => setChaiOpen(true)}
        onEditTab={(qt) => setEditQuickTab(qt)}
      />

      <ProofPreviewSheet proofKey={actProofKey} onClose={() => setActProofKey(null)} />

      <Sheet open={proofOpen} onClose={() => setProofOpen(false)} label={t("publicPay.viewProof")}>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-ink">{t("publicPay.viewProof")}</h2>
            <IconButton ariaLabel={t("common.close")} variant="ghost" onClick={() => setProofOpen(false)}>
              <XIcon size={18} weight="bold" />
            </IconButton>
          </div>
          {proofLoading ? (
            <div className="py-12 text-center text-xs font-medium text-muted">{t("common.loading")}</div>
          ) : proofUrl ? (
            <img src={proofUrl} alt="Payment proof" className="max-h-[65dvh] w-full rounded-md border border-line object-contain bg-canvas" />
          ) : (
            <p className="py-8 text-center text-xs text-muted">{t("errors.load")}</p>
          )}
        </div>
      </Sheet>
    </Screen>
  );
}
