import { fetchActivityPage, useActivityPaged, useRevertActivity, useUser } from "@hisab/api-client";
import type { ActivityItem } from "@hisab/contracts";
import { ArrowUUpLeftIcon, ArrowsLeftRightIcon, CoffeeIcon, HandCoinsIcon, ReceiptIcon, TrashIcon, UsersThreeIcon, type Icon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ErrorNote, LoadError, Loading } from "../components/feedback";
import { useMoney } from "../components/Money";
import { Card, Screen } from "../components/Screen";
import { cn, firstName, formatTimestamp } from "../lib/format";

function useDescribe() {
  const { t } = useTranslation();
  const money = useMoney();
  const me = useUser();

  return (item: ActivityItem): { text: string; detail: { text: string; good: boolean } | null } => {
    const d = item.data;
    const group = item.tripName;
    const mine = item.actorId === me.id;
    const actor = firstName(item.actorName);
    const who = mine ? t("activity.actorYou") : t("activity.actorOther", { name: actor });
    const amount = d.amount !== undefined && d.currency ? money(d.amount, d.currency) : "";
    const what = d.description ?? "";

    let text: string;
    switch (item.type) {
      case "group_created":
        text = item.isDirect ? t("activity.direct_started", { who }) : t("activity.group_created", { who, group });
        break;
      case "group_deleted":
        text = t("activity.group_deleted", { who, group });
        break;
      case "member_added":
        text = t("activity.member_added", { who, group, name: d.userId === me.id ? t("common.you") : (d.name ?? "") });
        break;
      case "member_joined":
        text = t("activity.member_joined", { group, name: mine ? t("common.you") : actor });
        break;
      case "payment_added": {
        const from = firstName(d.fromName ?? "");
        const to = firstName(d.toName ?? "");
        if (d.fromUserId === me.id) text = t("activity.youPaid", { to, amount, group });
        else if (d.toUserId === me.id) text = t("activity.paidYou", { from, amount, group });
        else text = t("activity.paid", { from, to, amount, group });
        break;
      }
      case "payment_deleted":
        text = t("activity.payment_deleted", { who, amount, group });
        break;
      case "quick_tab_added":
        text = t("activity.quick_tab_added", { who, what });
        break;
      case "loan_added":
        text = t("activity.loan_added", {
          from: firstName(d.fromName ?? ""),
          to: firstName(d.toName ?? ""),
          what: amount,
        });
        break;
      case "loan_repaid":
        text = t("activity.loan_repaid", {
          from: firstName(d.fromName ?? ""),
          to: firstName(d.toName ?? ""),
          amount,
        });
        break;
      case "friend_settled":
        text = t("activity.friend_settled", { what: d.description ?? "" });
        break;
      default:
        text = t(`activity.${item.type}`, { who, what, group });
    }

    const net = d.nets?.[me.id];
    const detail =
      net && d.currency && item.type !== "expense_deleted"
        ? { text: `${t(net > 0 ? "trips.youLent" : "trips.youBorrowed")} ${money(Math.abs(net), d.currency)}`, good: net > 0 }
        : null;
    return { text, detail };
  };
}

function iconFor(type: ActivityItem["type"]): { Glyph: Icon; tone: string } {
  if (type === "quick_tab_added") return { Glyph: CoffeeIcon, tone: "border border-saffron-400/40 bg-saffron-100/60 text-saffron-700" };
  if (type === "loan_added" || type === "loan_repaid") return { Glyph: HandCoinsIcon, tone: "border border-line bg-canvas text-ink" };
  if (type === "friend_settled" || type.startsWith("payment")) return { Glyph: ArrowsLeftRightIcon, tone: "border border-owed-300/30 bg-owed-50 text-owed-700" };
  if (type.startsWith("expense")) return { Glyph: ReceiptIcon, tone: "border border-line bg-canvas text-ink" };
  if (type === "group_deleted") return { Glyph: TrashIcon, tone: "border border-owe-300/30 bg-owe-50 text-owe-600" };
  return { Glyph: UsersThreeIcon, tone: "border border-line bg-canvas text-ink" };
}

export function Activity() {
  const { t, i18n } = useTranslation();
  const activity = useActivityPaged(40);
  const describe = useDescribe();
  const revert = useRevertActivity();
  const [filter, setFilter] = useState<"all" | "everyday" | "expense" | "payment" | "group">("all");
  const [extraRows, setExtraRows] = useState<ActivityItem[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  useEffect(() => {
    setExtraRows([]);
    setNextCursor(activity.data?.nextCursor ?? null);
  }, [activity.data]);

  const allRows = useMemo(() => {
    const base = activity.data?.items ?? [];
    if (extraRows.length === 0) return base;
    const seen = new Set(base.map((it) => it.id));
    return [...base, ...extraRows.filter((it) => !seen.has(it.id))];
  }, [activity.data?.items, extraRows]);

  const filtered = useMemo(() => {
    const rows = allRows;
    if (filter === "all") return rows;
    return rows.filter((item) => {
      if (filter === "everyday") {
        return (
          Boolean(item.isDirect) ||
          item.type === "quick_tab_added" ||
          item.type === "loan_added" ||
          item.type === "loan_repaid" ||
          item.type === "friend_settled"
        );
      }
      if (filter === "expense") return item.type.startsWith("expense") || item.type === "quick_tab_added";
      if (filter === "payment") return item.type.startsWith("payment") || item.type === "loan_repaid" || item.type === "friend_settled";
      return !item.isDirect && (item.type.startsWith("group") || item.type.startsWith("member") || item.type === "itinerary_added");
    });
  }, [allRows, filter]);

  const handleLoadOlder = async () => {
    if (!nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await fetchActivityPage(nextCursor, 40);
      setExtraRows((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
      });
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <Screen back="/account">
      <h1 className="mb-3 px-1 text-2xl font-extrabold tracking-tight">{t("activity.title")}</h1>
      <div className="mb-4 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
        {(
          [
            ["all", t("activity.filterAll")],
            ["everyday", t("activity.filterEveryday")],
            ["expense", t("activity.filterExpenses")],
            ["payment", t("activity.filterPayments")],
            ["group", t("activity.filterGroups")],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1 text-xs font-bold transition",
              filter === key ? "border-ink bg-ink text-canvas" : "border-line bg-surface text-muted hover:text-ink",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mb-3 empty:hidden"><ErrorNote error={revert.error} /></div>
      {activity.isPending && !activity.data ? (
        <Loading />
      ) : activity.isError && !activity.data ? (
        <LoadError error={activity.error} onRetry={() => void activity.refetch()} />
      ) : filtered.length === 0 ? (
        <p className="px-6 py-16 text-center text-muted">{t("activity.empty")}</p>
      ) : (
        <>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-line">
              {filtered.map((item) => {
                const { text, detail } = describe(item);
                const { Glyph, tone } = iconFor(item.type);
                const isDeleted = item.type === "group_deleted" || item.tripDeleted;
                const isDeletedType = item.type === "group_deleted" || item.type === "expense_deleted" || item.type === "payment_deleted";

                const content = (
                  <>
                    <span aria-hidden="true" className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-md", tone)}>
                      <Glyph size={20} weight={item.type.startsWith("payment") ? "bold" : "duotone"} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] leading-snug">{text}</span>
                      {detail && (
                        <span className={cn("num mt-0.5 block text-sm font-semibold", detail.good ? "text-owed-700" : "text-owe-600")}>
                          {detail.text}
                        </span>
                      )}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="num text-xs text-muted">{formatTimestamp(item.createdAt, i18n.language)}</span>
                      {item.canRevert && (
                        <button
                          type="button"
                          disabled={revert.isPending}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            revert.mutate(item.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:border-ink/40"
                        >
                          <ArrowUUpLeftIcon size={14} weight="bold" />
                          {revert.isPending && revert.variables === item.id ? t("activity.reverting") : t("activity.revert")}
                        </button>
                      )}
                      {isDeletedType && !item.canRevert && <span className="text-xs font-semibold text-muted">✓ {t("activity.reverted")}</span>}
                    </div>
                  </>
                );

                const rowTarget =
                  item.data.loanId
                    ? `/loans/${item.data.loanId}`
                    : item.data.friendKey
                      ? `/friends/${encodeURIComponent(item.data.friendKey)}`
                      : item.tripId
                        ? item.isDirect
                          ? `/direct/${item.tripId}`
                          : `/trips/${item.tripId}`
                        : "/friends";

                return (
                  <li key={item.id}>
                    {isDeleted ? (
                      <div className="flex items-start gap-3 bg-canvas/40 px-4 py-3.5">{content}</div>
                    ) : (
                      <Link to={rowTarget} className="flex items-start gap-3 px-4 py-3.5 hover:bg-canvas/60">
                        {content}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
          {nextCursor !== null && (
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => void handleLoadOlder()}
              className="mt-4 flex w-full items-center justify-center rounded-md border border-line bg-surface py-2.5 text-xs font-bold text-ink hover:border-ink/40 disabled:opacity-50"
            >
              {loadingOlder ? t("activity.loadingOlder") : t("activity.loadOlder")}
            </button>
          )}
        </>
      )}
    </Screen>
  );
}
