import {
  discardOfflineMutation,
  fetchSignedReceiptUrl,
  flushOfflineMutations,
  flushOfflineQuickTabs,
  getQueuedMutations,
  getQueuedQuickTabs,
  isOfflineBlobKey,
  retryOfflineMutation,
  subscribeOfflineMutations,
  subscribeOfflineQuickTabs,
  useAcceptFriendRequest,
  useActivity,
  useBatchImportSms,
  useCollections,
  useConfirmCollectionContribution,
  useConfirmLoan,
  useConfirmPayClaim,
  useConfirmRepayment,
  useDeclineFriendRequest,
  useFriendLedgers,
  useLoans,
  useRejectCollectionContribution,
  useRejectLoan,
  useRejectPayClaim,
  useRejectRepayment,
  useTodayFeed,
  useTrips,
  useUser,
  type QueuedMutation,
  type QueuedQuickTab,
} from "@hisab/api-client";
import { formatMoney, parseBatchPaymentAlerts, parseOneLineExpense, parsePaymentAlertText, type ParsedBatchPaymentAlert } from "@hisab/core";
import {
  ArrowsClockwiseIcon,
  BellIcon,
  CheckIcon,
  DiceFiveIcon,
  HandCoinsIcon,
  LightningIcon,
  MagnifyingGlassIcon,
  PiggyBankIcon,
  ReceiptIcon,
  SparkleIcon,
  TrashIcon,
  UsersIcon,
  UsersThreeIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "./Avatar";
import { inputClass } from "./controls";
import { ErrorNote, LoadError, Loading, Sheet, showSnackbar } from "./feedback";
import { PrimaryButton } from "./Screen";
import { cn } from "../lib/format";

export function GlobalSearchSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const friends = useFriendLedgers();
  const trips = useTrips();
  const loans = useLoans();
  const collections = useCollections();
  const activity = useActivity();
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const matchingFriends = useMemo(() => {
    if (!q) return (friends.data ?? []).slice(0, 4);
    return (friends.data ?? []).filter(
      (f) => f.name.toLowerCase().includes(q) || (f.email ?? "").toLowerCase().includes(q),
    );
  }, [friends.data, q]);

  const matchingTrips = useMemo(() => {
    if (!q) return (trips.data ?? []).slice(0, 4);
    return (trips.data ?? []).filter(
      (g) => g.name.toLowerCase().includes(q) || (g.destination ?? "").toLowerCase().includes(q),
    );
  }, [trips.data, q]);

  const matchingLoans = useMemo(() => {
    if (!q) return [];
    return (loans.data ?? [])
      .filter((l) => {
        const other = l.viewerRole === "lender" ? l.borrowerName : l.lenderName;
        return other.toLowerCase().includes(q) || (l.note ?? "").toLowerCase().includes(q);
      })
      .slice(0, 5);
  }, [loans.data, q]);

  const matchingCollections = useMemo(() => {
    if (!q) return [];
    return (collections.data ?? []).filter((c) => c.title.toLowerCase().includes(q)).slice(0, 4);
  }, [collections.data, q]);

  const matchingExpenses = useMemo(() => {
    if (!q) return [];
    return (activity.data ?? [])
      .filter(
        (a) =>
          !a.tripDeleted &&
          ((a.type === "expense_added" || a.type === "expense_updated") && Boolean(a.data.expenseId) ||
            a.type === "quick_tab_added") &&
          ((a.data.description ?? "").toLowerCase().includes(q) ||
            a.tripName.toLowerCase().includes(q) ||
            (a.data.category ?? "").toLowerCase().includes(q) ||
            (a.data.note ?? "").toLowerCase().includes(q)),
      )
      .slice(0, 6);
  }, [activity.data, q]);

  const isLoading = (friends.isPending && !friends.data) || (trips.isPending && !trips.data);
  const hasAny =
    matchingFriends.length > 0 ||
    matchingTrips.length > 0 ||
    matchingLoans.length > 0 ||
    matchingCollections.length > 0 ||
    matchingExpenses.length > 0;

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.chrome.searchTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.chrome.searchTitle")}</h2>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <div className="relative">
          <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("finalSpec.chrome.searchPlaceholder")}
            className={cn(inputClass, "pl-9")}
          />
        </div>

        {isLoading ? (
          <Loading className="py-8" />
        ) : friends.isError || trips.isError ? (
          <LoadError
            error={friends.error ?? trips.error}
            onRetry={() => {
              void friends.refetch();
              void trips.refetch();
            }}
          />
        ) : !hasAny ? (
          <p className="py-8 text-center text-xs text-muted">{t("finalSpec.chrome.searchEmpty")}</p>
        ) : (
          <div className="space-y-3">
            {matchingFriends.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nav.friends")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingFriends.map((f) => {
                    const entry = Object.entries(f.nets)[0];
                    return (
                      <button
                        key={f.friendKey}
                        type="button"
                        onClick={() => {
                          onClose();
                          navigate(`/friends/${encodeURIComponent(f.friendKey)}`);
                        }}
                        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                      >
                        <Avatar id={f.userId ?? f.friendKey} name={f.name} avatar={f.avatar} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{f.name}</span>
                        {entry && (
                          <span className={cn("num text-xs font-extrabold", entry[1] > 0 ? "text-owed-700" : "text-owe-600")}>
                            {formatMoney(entry[1], entry[0], i18n.language, { signed: true })}
                          </span>
                        )}
                        <UsersIcon size={14} className="text-muted" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {matchingTrips.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("nav.groups")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingTrips.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(`/trips/${g.id}`);
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-ink">
                        <UsersThreeIcon size={16} weight="duotone" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{g.name}</span>
                      <span className="text-[11px] font-semibold uppercase text-muted">{g.currency}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matchingExpenses.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("trips.expenses")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingExpenses.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        if (a.type === "quick_tab_added") {
                          navigate(a.data.friendKey ? `/friends/${encodeURIComponent(a.data.friendKey)}` : "/activity");
                        } else {
                          navigate(`/trips/${a.tripId}/expenses/${a.data.expenseId}`);
                        }
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-ink">
                        <ReceiptIcon size={16} weight="duotone" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-ink">
                          {a.data.description || a.data.note || a.data.category || t("quickTab.title")}
                        </span>
                        <span className="block truncate text-[11px] text-muted">
                          {a.type === "quick_tab_added" ? `${t("quickTab.title")} · ${a.actorName}` : a.tripName}
                        </span>
                      </span>
                      {a.data.amount && a.data.currency && (
                        <span className="num text-xs font-extrabold text-ink">
                          {formatMoney(a.data.amount, a.data.currency, i18n.language)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matchingLoans.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("udhaar.title")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingLoans.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(`/loans/${l.id}`);
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-ink">
                        <HandCoinsIcon size={16} weight="duotone" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-ink">
                          {l.viewerRole === "lender" ? l.borrowerName : l.lenderName}
                        </span>
                        <span className="block truncate text-[11px] text-muted">{l.note || l.date}</span>
                      </span>
                      <span className="num text-xs font-extrabold text-ink">
                        {formatMoney(l.remainingMinor > 0 ? l.remainingMinor : l.principal, l.currency, i18n.language)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matchingCollections.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted">{t("finalSpec.collections.title")}</p>
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-canvas">
                  {matchingCollections.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(`/collections/${c.id}`);
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-surface"
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-ink">
                        <PiggyBankIcon size={16} weight="duotone" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{c.title}</span>
                      <span className="num text-xs font-extrabold text-ink">
                        {formatMoney(c.collectedMinor, c.currency, i18n.language)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function NotificationsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const today = useTodayFeed();
  const confirmClaim = useConfirmPayClaim();
  const rejectClaim = useRejectPayClaim();
  const confirmLoan = useConfirmLoan();
  const rejectLoan = useRejectLoan();
  const confirmRepayment = useConfirmRepayment();
  const rejectRepayment = useRejectRepayment();
  const acceptFriend = useAcceptFriendRequest();
  const declineFriend = useDeclineFriendRequest();
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [loadingProofId, setLoadingProofId] = useState<string | null>(null);

  const openProof = async (itemId: string, proofKey: string) => {
    setLoadingProofId(itemId);
    try {
      const res = await fetchSignedReceiptUrl(proofKey);
      setProofUrl(res.url);
    } finally {
      setLoadingProofId(null);
    }
  };

  const items = today.data ?? [];
  const mutError =
    acceptFriend.error ??
    declineFriend.error ??
    confirmClaim.error ??
    rejectClaim.error ??
    confirmLoan.error ??
    rejectLoan.error ??
    confirmRepayment.error ??
    rejectRepayment.error;

  return (
    <>
    <Sheet open={open} onClose={onClose} label={t("finalSpec.chrome.notificationsTitle")}>
      <div className="space-y-3">
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface">
              <BellIcon size={17} weight="bold" className="text-saffron-400" />
            </span>
            <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.chrome.notificationsTitle")}</h2>
            {items.length > 0 && (
              <span className="num rounded-full bg-saffron-400 px-2 py-0.5 text-[11px] font-extrabold text-zinc-950">
                {items.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink"
          >
            <XIcon size={16} weight="bold" />
          </button>
        </div>

        <ErrorNote error={mutError} />

        {today.isPending ? (
          <Loading className="py-8" />
        ) : today.isError ? (
          <LoadError error={today.error} onRetry={() => void today.refetch()} />
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">{t("finalSpec.chrome.notificationsEmpty")}</p>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const target = item.collectionId
                ? `/collections/${item.collectionId}`
                : item.friendKey
                  ? `/friends/${encodeURIComponent(item.friendKey)}`
                  : item.loanId
                    ? `/loans/${item.loanId}`
                    : item.tripId
                      ? `/trips/${item.tripId}`
                      : "/friends";

              const isClaim = item.kind === "pay_claim_confirm" || item.kind === "chillar_maaf_confirm";
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-card border border-line bg-surface p-3.5 shadow-card"
                >
                  <div className="min-w-0 flex-1">
                    <Link to={target} onClick={onClose} className="block min-w-0">
                      <p className="truncate text-sm font-bold text-ink">{item.title}</p>
                      <p className="mt-0.5 truncate text-xs text-muted">{item.subtitle}</p>
                    </Link>
                    {item.kind === "pay_claim_confirm" && item.proofKey && (
                      <button
                        type="button"
                        disabled={loadingProofId === item.id}
                        onClick={() => void openProof(item.id, item.proofKey!)}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-[11px] font-bold text-ink hover:border-ink/40"
                      >
                        <ReceiptIcon size={12} weight="bold" />
                        {loadingProofId === item.id ? t("common.loading") : t("today.viewProof")}
                      </button>
                    )}
                  </div>
                  {item.kind === "friend_request_received" && item.requestId ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={declineFriend.isPending}
                        onClick={() => declineFriend.mutate(item.requestId!)}
                        className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
                      >
                        {t("finalSpec.friendsExtra.declineBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={acceptFriend.isPending}
                        onClick={() => acceptFriend.mutate(item.requestId!)}
                        className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("finalSpec.friendsExtra.acceptBtn")}
                      </button>
                    </div>
                  ) : isClaim && item.claimId ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={rejectClaim.isPending}
                        onClick={() => rejectClaim.mutate(item.claimId!)}
                        className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
                      >
                        {t("udhaar.rejectBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={confirmClaim.isPending}
                        onClick={() => confirmClaim.mutate(item.claimId!)}
                        className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("today.confirm")}
                      </button>
                    </div>
                  ) : item.kind === "collection_claim_confirm" && item.collectionId && item.claimId ? (
                    <CollectionConfirmMini collectionId={item.collectionId} contribId={item.claimId} />
                  ) : item.kind === "loan_confirm_needed" && item.loanId ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={rejectLoan.isPending}
                        onClick={() => rejectLoan.mutate(item.loanId!)}
                        className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
                      >
                        {t("udhaar.rejectBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={confirmLoan.isPending}
                        onClick={() => confirmLoan.mutate(item.loanId!)}
                        className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("today.confirm")}
                      </button>
                    </div>
                  ) : item.kind === "repayment_confirm_needed" && item.repaymentId ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={rejectRepayment.isPending}
                        onClick={() => rejectRepayment.mutate(item.repaymentId!)}
                        className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
                      >
                        {t("udhaar.rejectBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={confirmRepayment.isPending}
                        onClick={() => confirmRepayment.mutate(item.repaymentId!)}
                        className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
                      >
                        {t("today.confirm")}
                      </button>
                    </div>
                  ) : (
                    <Link
                      to={target}
                      onClick={onClose}
                      className="shrink-0 rounded-md border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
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
          </div>
        )}
      </div>
    </Sheet>

      <Sheet open={Boolean(proofUrl)} onClose={() => setProofUrl(null)} label={t("today.paymentProofTitle")}>
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-line pb-2.5">
            <h3 className="text-base font-extrabold text-ink">{t("today.paymentProofTitle")}</h3>
            <button
              type="button"
              onClick={() => setProofUrl(null)}
              aria-label={t("common.close")}
              className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink"
            >
              <XIcon size={16} weight="bold" />
            </button>
          </div>
          {proofUrl && (
            <img
              src={proofUrl}
              alt={t("today.paymentProofTitle")}
              className="max-h-[65dvh] w-full rounded-card border border-line bg-surface object-contain"
            />
          )}
        </div>
      </Sheet>
    </>
  );
}

function CollectionConfirmMini({ collectionId, contribId }: { collectionId: string; contribId: string }) {
  const { t } = useTranslation();
  const confirm = useConfirmCollectionContribution(collectionId);
  const reject = useRejectCollectionContribution(collectionId);
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={reject.isPending || confirm.isPending}
          onClick={() => reject.mutate(contribId)}
          className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-bold text-muted hover:text-owe-600"
        >
          {t("today.reject")}
        </button>
        <button
          type="button"
          disabled={confirm.isPending || reject.isPending}
          onClick={() => confirm.mutate(contribId)}
          className="rounded-md bg-ink px-3 py-1.5 text-xs font-bold text-canvas"
        >
          {t("today.confirm")}
        </button>
      </div>
      {(confirm.error ?? reject.error) && (
        <ErrorNote error={confirm.error ?? reject.error} />
      )}
    </div>
  );
}

export function OneLineEntrySheet({
  open,
  onClose,
  tripId,
}: {
  open: boolean;
  onClose: () => void;
  tripId?: string;
}) {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const navigate = useNavigate();
  const [text, setText] = useState("");

  const parsed = useMemo(() => {
    const one = parseOneLineExpense(text, me.currency);
    if (one) return one;
    const sms = parsePaymentAlertText(text, me.currency);
    if (!sms) return null;
    return {
      description: sms.merchant,
      amountMinor: sms.amountMinor,
      currency: sms.currency,
      category: sms.category,
      friendNames: [] as string[],
    };
  }, [text, me.currency]);

  const handleGo = () => {
    if (!parsed) return;
    onClose();
    const params = new URLSearchParams({
      desc: parsed.description,
      amt: String(parsed.amountMinor),
      cat: parsed.category,
      cur: parsed.currency,
    });
    if (parsed.friendNames.length > 0) {
      params.set("with", parsed.friendNames.join(","));
    }
    if (tripId) {
      navigate(`/trips/${tripId}/expenses/new?${params.toString()}`);
    } else {
      params.set("tab", "friend");
      navigate(`/expense/new?${params.toString()}`);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.quickAdd.oneLineLabel")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <LightningIcon size={18} weight="fill" className="text-saffron-400" />
              {t("finalSpec.quickAdd.oneLineLabel")}
            </h2>
            <p className="text-xs text-muted">{t("finalSpec.quickAdd.oneLineHint")}</p>
          </div>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("finalSpec.quickAdd.oneLinePlaceholder")}
          className={inputClass}
        />

        {parsed && (
          <div className="rounded-card border border-line bg-canvas p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-ink">{parsed.description}</span>
              <span className="num text-base font-extrabold text-saffron-700">
                {formatMoney(parsed.amountMinor, parsed.currency, i18n.language)}
              </span>
            </div>
            <p className="text-xs text-muted">
              {t(`categories.${parsed.category}`)}
              {parsed.friendNames.length > 0 ? ` · ${t("finalSpec.quickAdd.withWho")}: ${parsed.friendNames.join(", ")}` : ""}
            </p>
          </div>
        )}

        <PrimaryButton disabled={!parsed} onClick={handleGo}>
          <SparkleIcon size={16} weight="bold" />
          {t("finalSpec.quickAdd.oneLineBtn")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

export function BillRouletteSheet({ open, onClose, tripId }: { open: boolean; onClose: () => void; tripId?: string }) {
  const { t } = useTranslation();
  const me = useUser();
  const friends = useFriendLedgers();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const names = [me.name, ...(friends.data ?? []).map((f) => f.name)];
    return [...new Set(names)].slice(0, 12);
  }, [me.name, friends.data]);

  const activePool = selected.length >= 2 ? selected : candidates.slice(0, 4);

  const toggle = (name: string) => {
    setWinner(null);
    setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const spin = () => {
    if (activePool.length < 2 || spinning) return;
    setSpinning(true);
    setWinner(null);
    let step = 0;
    const targetIdx = Math.floor(Math.random() * activePool.length);
    const totalSteps = 10 + targetIdx;
    const timer = setInterval(() => {
      const idx = step % activePool.length;
      setWinner(activePool[idx]!);
      step += 1;
      if (step > totalSteps) {
        clearInterval(timer);
        setWinner(activePool[targetIdx]!);
        setSpinning(false);
      }
    }, 95);
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.quickAdd.rouletteTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <DiceFiveIcon size={20} weight="duotone" className="text-saffron-400" />
              {t("finalSpec.quickAdd.rouletteTitle")}
            </h2>
            <p className="text-xs text-muted">{t("finalSpec.quickAdd.rouletteSub")}</p>
          </div>
          <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {candidates.map((name) => {
            const isPicked = activePool.includes(name);
            const isWinner = winner === name;
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggle(name)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition",
                  isWinner
                    ? "border-saffron-400 bg-saffron-400 text-zinc-950 scale-105 shadow-md"
                    : isPicked
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-surface text-muted",
                )}
              >
                {isPicked && <CheckIcon size={12} weight="bold" />}
                {name}
              </button>
            );
          })}
        </div>

        {winner && !spinning && (
          <div className="space-y-2.5 rounded-card border border-saffron-400/60 bg-saffron-100/70 p-4 text-center">
            <p className="text-base font-extrabold text-saffron-700">
              {t("finalSpec.quickAdd.rouletteWinner", { name: winner })}
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                if (tripId) {
                  navigate(`/trips/${tripId}/expenses/new?payerName=${encodeURIComponent(winner)}`);
                } else {
                  navigate(`/expense/new?tab=friend&payerName=${encodeURIComponent(winner)}`);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-2 text-xs font-bold text-canvas"
            >
              {t("finalSpec.quickAdd.rouletteUseWinner")}
            </button>
          </div>
        )}

        <PrimaryButton disabled={activePool.length < 2 || spinning} onClick={spin}>
          <DiceFiveIcon size={18} weight="bold" />
          {t("finalSpec.quickAdd.rouletteSpin")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

export function OfflineSyncQueueSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [mutations, setMutations] = useState<QueuedMutation[]>(() => getQueuedMutations());
  const [quickTabs, setQuickTabs] = useState<QueuedQuickTab[]>(() => getQueuedQuickTabs());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMutations(getQueuedMutations());
    setQuickTabs(getQueuedQuickTabs());
    const unsubM = subscribeOfflineMutations(setMutations);
    const unsubQ = subscribeOfflineQuickTabs(setQuickTabs);
    return () => {
      unsubM();
      unsubQ();
    };
  }, [open]);

  const failedCount = mutations.filter((m) => m.status === "failed").length;
  const totalCount = mutations.length + quickTabs.length;

  const handleSyncAll = async (includeFailed: boolean) => {
    setBusy(true);
    try {
      await Promise.all([flushOfflineQuickTabs(), flushOfflineMutations({ includeFailed })]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("offline.queueTitle")}>
      <div className="space-y-4">
        <div className="flex items-center justify-between border-b border-line pb-2.5">
          <div className="flex items-center gap-2">
            <ArrowsClockwiseIcon size={18} weight="bold" className="text-saffron-400" />
            <h2 className="text-lg font-extrabold text-ink">{t("offline.queueTitle")}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink"
          >
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        {totalCount === 0 ? (
          <p className="py-8 text-center text-xs font-medium text-muted">{t("offline.queueEmpty")}</p>
        ) : (
          <div className="max-h-[55dvh] space-y-2.5 overflow-y-auto pr-0.5">
            {mutations.map((m) => {
              const hasLocalPhoto =
                isOfflineBlobKey(m.payload.receiptKey as string | undefined) ||
                isOfflineBlobKey(m.payload.proofKey as string | undefined);
              const isFailed = m.status === "failed";
              return (
                <div
                  key={m.localId}
                  className={cn(
                    "space-y-2 rounded-card border p-3 text-xs",
                    isFailed ? "border-owe-300/60 bg-owe-50/40" : "border-line bg-surface",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-ink">
                          {m.method ?? "POST"} · {m.kind}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold",
                            isFailed ? "bg-owe-100 text-owe-600" : "bg-amber-500/15 text-amber-800 dark:text-amber-200",
                          )}
                        >
                          {isFailed ? <WarningCircleIcon size={11} weight="fill" /> : null}
                          {isFailed ? t("offline.failedStatus") : t("offline.pendingStatus")}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-bold text-ink">{m.label || m.path}</p>
                      {hasLocalPhoto && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-saffron-700">
                          <ReceiptIcon size={12} weight="bold" />
                          {t("offline.photoSavedLocal")}
                        </p>
                      )}
                      {isFailed && m.lastError && (
                        <p className="mt-0.5 text-[11px] font-semibold text-owe-600">
                          {t(`errors.${m.lastError}`, { defaultValue: m.lastError })}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={busy || (typeof navigator !== "undefined" && navigator.onLine === false)}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await retryOfflineMutation(m.localId);
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] font-bold text-ink hover:border-ink disabled:opacity-45"
                      >
                        {t("offline.retryBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void discardOfflineMutation(m.localId)}
                        aria-label={t("offline.discardBtn")}
                        className="rounded-md border border-line bg-canvas p-1.5 text-owe-600 hover:bg-owe-50"
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {quickTabs.map((qt) => {
              const qtTotal = qt.payload.entries.reduce((s, e) => s + (e.amountMinor ?? 0), 0);
              const qtCurrency = qt.payload.currency ?? "INR";
              return (
                <div key={qt.localId} className="rounded-card border border-line bg-surface p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-ink">
                        Quick Tab
                      </span>
                      <p className="mt-1 truncate text-sm font-bold text-ink">
                        {qt.payload.note || qt.friendNames.join(", ")}
                      </p>
                      <p className="text-[11px] text-muted">
                        {formatMoney(qtTotal, qtCurrency, i18n.language)} · {t("offline.pendingStatus")}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {totalCount > 0 && (
          <div className="flex gap-2">
            {failedCount > 0 && (
              <button
                type="button"
                disabled={busy || (typeof navigator !== "undefined" && navigator.onLine === false)}
                onClick={() => void handleSyncAll(true)}
                className="flex-1 rounded-md border border-line bg-surface py-2.5 text-xs font-bold text-ink hover:border-ink disabled:opacity-45"
              >
                {t("offline.retryAllBtn")}
              </button>
            )}
            <PrimaryButton
              disabled={busy || (typeof navigator !== "undefined" && navigator.onLine === false)}
              onClick={() => void handleSyncAll(false)}
            >
              <ArrowsClockwiseIcon size={16} weight="bold" className={busy ? "animate-spin" : ""} />
              {busy ? t("offline.syncing") : t("offline.syncNow")}
            </PrimaryButton>
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function BatchSmsImportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const me = useUser();
  const trips = useTrips();
  const friends = useFriendLedgers();
  const batchImport = useBatchImportSms();

  const [rawText, setRawText] = useState("");
  const [parsed, setParsed] = useState<ParsedBatchPaymentAlert[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [targetType, setTargetType] = useState<"direct" | "group">("direct");
  const [tripId, setTripId] = useState("");
  const [friendKey, setFriendKey] = useState("");
  const [customFriendName, setCustomFriendName] = useState("");
  const [splitEqually, setSplitEqually] = useState(true);
  const [emptyParsed, setEmptyParsed] = useState(false);

  const nonDirectTrips = useMemo(() => (trips.data ?? []).filter((g) => !g.isDirect), [trips.data]);

  useEffect(() => {
    if (!tripId && nonDirectTrips[0]) setTripId(nonDirectTrips[0].id);
    if (!friendKey && friends.data?.[0]) setFriendKey(friends.data[0].friendKey);
  }, [nonDirectTrips, friends.data, tripId, friendKey]);

  const handleParse = () => {
    const items = parseBatchPaymentAlerts(rawText, me.currency);
    setParsed(items);
    setSelectedIds(new Set(items.map((x) => x.id)));
    setEmptyParsed(items.length === 0);
  };

  const selectedItems = parsed.filter((p) => selectedIds.has(p.id));
  const pickedFriend = (friends.data ?? []).find((f) => f.friendKey === friendKey);
  const resolvedFriendName = customFriendName.trim() || pickedFriend?.name || "";
  const canImport =
    selectedItems.length > 0 &&
    !batchImport.isPending &&
    (targetType === "group" ? Boolean(tripId) : Boolean(customFriendName.trim() || friendKey));

  const handleImport = () => {
    if (!canImport) return;
    batchImport.mutate(
      {
        items: selectedItems.map((it) => ({
          description: it.merchant,
          amountMinor: it.amountMinor,
          currency: it.currency,
          category: it.category === "general" ? "general" : it.category,
          date: it.date,
          reference: it.reference ?? null,
          targetType,
          ...(targetType === "group"
            ? { tripId }
            : {
                friendKey: customFriendName.trim() ? undefined : friendKey,
                friendName: resolvedFriendName,
              }),
          splitEqually,
        })),
      },
      {
        onSuccess: (res) => {
          setRawText("");
          setParsed([]);
          setSelectedIds(new Set());
          onClose();
          showSnackbar({ message: t("finalSpec.accountExtra.smsBatchImportedToast", { count: res.importedCount }) });
        },
      },
    );
  };

  return (
    <Sheet open={open} onClose={onClose} label={t("finalSpec.accountExtra.smsBatchTitle")}>
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold text-ink">{t("finalSpec.accountExtra.smsBatchTitle")}</h2>
            <p className="text-xs text-muted">{t("finalSpec.accountExtra.smsBatchSub")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink"
          >
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <textarea
          rows={4}
          value={rawText}
          onChange={(e) => {
            setRawText(e.target.value);
            setEmptyParsed(false);
          }}
          placeholder={t("finalSpec.accountExtra.smsBatchPlaceholder")}
          className={cn(inputClass, "font-mono text-xs")}
        />

        <button
          type="button"
          disabled={!rawText.trim()}
          onClick={handleParse}
          className="w-full rounded-md border border-line bg-surface py-2.5 text-xs font-bold text-ink transition hover:border-ink disabled:opacity-45"
        >
          {t("finalSpec.accountExtra.smsBatchParseBtn")}
        </button>

        {emptyParsed && (
          <p className="rounded-md border border-line bg-canvas px-3 py-2 text-xs text-muted">
            {t("finalSpec.accountExtra.smsBatchEmpty")}
          </p>
        )}

        {parsed.length > 0 && (
          <>
            <div className="max-h-44 divide-y divide-line overflow-y-auto rounded-card border border-line bg-surface">
              {parsed.map((item) => {
                const checked = selectedIds.has(item.id);
                return (
                  <label key={item.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2.5 text-xs hover:bg-canvas/60">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = new Set(selectedIds);
                        if (checked) next.delete(item.id);
                        else next.add(item.id);
                        setSelectedIds(next);
                      }}
                      className="size-4 accent-ink"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-ink">{item.merchant}</p>
                      <p className="truncate text-[11px] text-muted">
                        {item.date} · {t(`categories.${item.category}`)}
                        {item.reference ? ` · ${item.reference}` : ""}
                      </p>
                    </div>
                    <span className="num shrink-0 font-extrabold text-ink">
                      {formatMoney(item.amountMinor, item.currency, i18n.language)}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="space-y-2.5 rounded-card border border-line bg-canvas p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                {t("finalSpec.accountExtra.smsBatchTargetLabel")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTargetType("direct")}
                  className={cn(
                    "rounded-md border px-3 py-2 text-xs font-bold transition",
                    targetType === "direct" ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted",
                  )}
                >
                  {t("finalSpec.accountExtra.smsBatchDirectTarget")}
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType("group")}
                  className={cn(
                    "rounded-md border px-3 py-2 text-xs font-bold transition",
                    targetType === "group" ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted",
                  )}
                >
                  {t("finalSpec.accountExtra.smsBatchGroupTarget")}
                </button>
              </div>

              {targetType === "group" ? (
                <select value={tripId} onChange={(e) => setTripId(e.target.value)} className={inputClass}>
                  {nonDirectTrips.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="space-y-2">
                  {(friends.data ?? []).length > 0 && (
                    <select
                      value={friendKey}
                      onChange={(e) => {
                        setFriendKey(e.target.value);
                        setCustomFriendName("");
                      }}
                      className={inputClass}
                    >
                      {(friends.data ?? []).map((f) => (
                        <option key={f.friendKey} value={f.friendKey}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    value={customFriendName}
                    onChange={(e) => setCustomFriendName(e.target.value)}
                    placeholder={t("trips.personName")}
                    className={inputClass}
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-xs font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={splitEqually}
                  onChange={(e) => setSplitEqually(e.target.checked)}
                  className="size-4 accent-ink"
                />
                {splitEqually ? t("finalSpec.accountExtra.smsBatchSplitEqually") : t("finalSpec.accountExtra.smsBatchPersonalOnly")}
              </label>
            </div>

            <ErrorNote error={batchImport.error} />
            <PrimaryButton disabled={!canImport} onClick={handleImport}>
              <ReceiptIcon size={17} weight="bold" />
              {t("finalSpec.accountExtra.smsBatchImportBtn", { count: selectedItems.length })}
            </PrimaryButton>
          </>
        )}
      </div>
    </Sheet>
  );
}
