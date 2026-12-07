import {
  QUICK_TAB_TAGS,
  peopleBaariApplyInputSchema,
  peopleNudgeInputSchema,
  peoplePatchInputSchema,
  peopleSettleInputSchema,
  type LoanStatus,
  type PeopleActivityItem,
  type PeopleBaariSuggestion,
  type PeopleBreakdownItem,
  type PeopleSummary,
  type PeopleUdhaarItem,
  type QuickTabTag,
} from "@hisab/contracts";
import {
  amountToText,
  canonicalFriendKey,
  computeLoanMetrics,
  convertMinorAmount,
  formatMoney,
  getFxRate,
  minorDigits,
  pairwiseDebts,
  renderNudgeMessage,
  suggestBaariPayer,
} from "@hisab/core";
import {
  activity,
  expenseShares,
  expenses,
  friendActivity,
  friendLinks,
  getDb,
  loanEvents,
  loanRepayments,
  loans,
  nudgeLogs,
  settlements,
  tripMembers,
  trips,
  userContacts,
  users,
} from "@hisab/db";
import { notifyUsersDirect } from "@hisab/notify-svc";
import { ApiError, newId, publishSyncEvent, readBody, requireUserId, sha256, type ServiceEnv } from "@hisab/service-kit";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { Hono } from "hono";
import { assertOwnedReceiptKey } from "./receiptVault";
import { DAY_MS, loadLoansForUser, loadViewerFriendContext, runWithIdempotency } from "./friendMoney";
import { ensureCanonicalPublicLink } from "./publicLinkHelpers";
import { getQuickTabMetaForFriend, normalizeQuickCategory } from "./quickTabs";

const QUICK_TAG_SET = new Set<string>([...QUICK_TAB_TAGS, "food"]);
const NUDGE_CAP_7D = 3;

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function pdfAsciiSafe(input: string): string {
  return input
    .replace(/₹/g, "INR ")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/** Generates a standards-compliant single-page PDF document buffer with zero external dependencies. */
function buildPdfStatementBuffer(lines: string[]): Uint8Array {
  const safeLines = lines.slice(0, 44).map(pdfAsciiSafe);
  const contentOps: string[] = ["BT", "/F1 11 Tf", "50 760 Td", "15 TL"];
  safeLines.forEach((line, idx) => {
    if (idx === 0) {
      contentOps.push("/F1 14 Tf");
      contentOps.push(`(${line}) Tj`);
      contentOps.push("/F1 10 Tf");
      contentOps.push("T*");
    } else {
      contentOps.push(`(${line}) Tj`);
      contentOps.push("T*");
    }
  });
  contentOps.push("ET");
  const stream = contentOps.join("\n");

  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(out.length);
    out += obj;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${objs.length + 1}\n`;
  out += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

export async function emitFriendBalanceUpdated(userIds: Array<string | null | undefined>, friendKey?: string) {
  const uniq = [...new Set(userIds.filter((u): u is string => Boolean(u)))];
  if (uniq.length === 0) return;
  publishSyncEvent(uniq, {
    kind: "friend",
    resourceId: friendKey,
    action: "FRIEND_BALANCE_UPDATED",
  });
}

async function resolveFriendMeta(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  friendKey: string,
) {
  const [linkRows, contactRows] = await Promise.all([
    db
      .select()
      .from(friendLinks)
      .where(and(eq(friendLinks.ownerId, userId), eq(friendLinks.friendKey, friendKey), isNull(friendLinks.deletedAt))),
    db
      .select()
      .from(userContacts)
      .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt))),
  ]);

  const matchedUserByEmail = new Map<string, string>();
  const emails = contactRows.map((c) => c.email?.toLowerCase()).filter((e): e is string => Boolean(e));
  if (emails.length > 0) {
    const matched = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(inArray(users.email, emails));
    for (const u of matched) matchedUserByEmail.set(u.email.toLowerCase(), u.id);
  }

  const contact =
    contactRows.find(
      (c) => canonicalFriendKey({ email: c.email, name: c.name }, matchedUserByEmail) === friendKey,
    ) ?? null;

  return { link: linkRows[0] ?? null, contact };
}

function buildBreakdownItems(
  friend: Awaited<ReturnType<typeof loadViewerFriendContext>>["aggregated"][number],
): PeopleBreakdownItem[] {
  const items: PeopleBreakdownItem[] = [];
  for (const g of friend.groups) {
    if (g.netMinor === 0) continue;
    items.push({
      id: `grp:${g.tripId}:${g.currency}`,
      kind: "group",
      title: g.isDirect ? "Direct split" : g.tripName,
      subtitle: g.isDirect ? "No group" : null,
      currency: g.currency,
      amountMinor: g.netMinor,
      refId: g.tripId,
      linkTo: g.isDirect ? `/direct/${g.tripId}` : `/trips/${g.tripId}`,
      dueDate: null,
      confirmed: true,
      status: "active",
      tag: null,
    });
  }

  const quickByCurrency = new Map<string, { netMinor: number; count: number; firstLoanId: string }>();

  for (const l of friend.loans) {
    if (!l.confirmed || l.status === "rejected" || l.status === "deleted" || l.netMinor === 0) continue;
    const isChai = Boolean(l.tag && QUICK_TAG_SET.has(l.tag));
    if (isChai) {
      const cur = quickByCurrency.get(l.currency) ?? { netMinor: 0, count: 0, firstLoanId: l.loanId };
      cur.netMinor += l.netMinor;
      cur.count += 1;
      quickByCurrency.set(l.currency, cur);
      continue;
    }
    items.push({
      id: `loan:${l.loanId}`,
      kind: "udhaar",
      title: l.note || "Udhaar",
      subtitle: l.dueDate ? `Due ${l.dueDate}` : null,
      currency: l.currency,
      amountMinor: l.netMinor,
      refId: l.loanId,
      linkTo: `/loans/${l.loanId}`,
      dueDate: l.dueDate,
      confirmed: l.confirmed,
      status: l.status,
      tag: l.tag ?? null,
    });
  }

  for (const [cur, qt] of quickByCurrency.entries()) {
    if (qt.count === 0) continue;
    items.push({
      id: `quicktabs:${cur}`,
      kind: "chai",
      title: "Quick Tabs",
      subtitle: `${qt.count} ${qt.count === 1 ? "Quick Tab" : "Quick Tabs"}`,
      currency: cur,
      amountMinor: qt.netMinor,
      refId: qt.firstLoanId,
      linkTo: `/friends/${encodeURIComponent(friend.friendKey)}?tab=quicktabs`,
      dueDate: null,
      confirmed: true,
      status: "active",
      tag: "chai",
      count: qt.count,
    });
  }

  items.sort((a, b) => Math.abs(b.amountMinor) - Math.abs(a.amountMinor) || a.title.localeCompare(b.title));
  return items;
}

async function buildPeopleActivity(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  friend: Awaited<ReturnType<typeof loadViewerFriendContext>>["aggregated"][number],
  ctx: Awaited<ReturnType<typeof loadViewerFriendContext>>,
): Promise<PeopleActivityItem[]> {
  const now = Date.now();
  const [hiddenActivityRows, customActivityRows] = await Promise.all([
    db
      .select()
      .from(friendActivity)
      .where(
        and(
          eq(friendActivity.ownerId, userId),
          eq(friendActivity.friendKey, friend.friendKey),
          isNotNull(friendActivity.deletedAt),
        ),
      ),
    db
      .select()
      .from(friendActivity)
      .where(
        and(
          eq(friendActivity.ownerId, userId),
          eq(friendActivity.friendKey, friend.friendKey),
          isNull(friendActivity.deletedAt),
        ),
      )
      .orderBy(desc(friendActivity.createdAt)),
  ]);

  const tombstonedRefs = new Set(
    hiddenActivityRows.map((r) => `${r.refType ?? r.type}:${r.refId ?? r.id}`),
  );

  const items: PeopleActivityItem[] = [];
  const seenKeys = new Set<string>();

  // 1. Shared trip expenses & settlements (live pair-wise delta)
  const emailSet = new Set<string>();
  const myMemberships = await db
    .select({ tripId: tripMembers.tripId, id: tripMembers.id })
    .from(tripMembers)
    .where(eq(tripMembers.userId, userId));
  const tripIds = [...new Set(myMemberships.map((m) => m.tripId))];
  const myMemberByTrip = new Map(myMemberships.map((m) => [m.tripId, m.id]));

  let lastSettledAt = 0;
  const settlementDurationsDays: number[] = [];
  const tripDirectSet = new Set<string>();

  if (tripIds.length > 0) {
    const [tripRows, allMembers, expRows, setRows] = await Promise.all([
      db.select().from(trips).where(and(inArray(trips.id, tripIds), isNull(trips.deletedAt))),
      db.select().from(tripMembers).where(inArray(tripMembers.tripId, tripIds)),
      db
        .select()
        .from(expenses)
        .where(and(inArray(expenses.tripId, tripIds), isNull(expenses.deletedAt)))
        .orderBy(desc(expenses.createdAt)),
      db
        .select()
        .from(settlements)
        .where(and(inArray(settlements.tripId, tripIds), isNull(settlements.deletedAt)))
        .orderBy(desc(settlements.createdAt)),
    ]);

    for (const m of allMembers) {
      if (m.email) emailSet.add(m.email.toLowerCase());
    }
    const emailToUid = new Map<string, string>();
    if (emailSet.size > 0) {
      const matched = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(inArray(users.email, [...emailSet]));
      for (const u of matched) emailToUid.set(u.email.toLowerCase(), u.id);
    }

    for (const t of tripRows) {
      if (t.isDirect) tripDirectSet.add(t.id);
    }
    const tripNameMap = new Map(tripRows.map((t) => [t.id, t.isDirect ? "Direct split" : t.name]));
    const friendMemberByTrip = new Map<string, string>();
    for (const m of allMembers) {
      const k = canonicalFriendKey({ userId: m.userId, email: m.email, name: m.name }, emailToUid);
      if (k === friend.friendKey) {
        friendMemberByTrip.set(m.tripId, m.id);
      }
    }

    const sharedTripIds = [...friendMemberByTrip.keys()].filter((tid) => myMemberByTrip.has(tid) && tripNameMap.has(tid));
    if (sharedTripIds.length > 0) {
      const sharedExpRows = expRows.filter((e) => sharedTripIds.includes(e.tripId));
      const expIds = sharedExpRows.map((e) => e.id);
      const shareRows =
        expIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, expIds)) : [];
      const sharesByExp = new Map<string, Array<{ memberId: string; paid: number; owed: number }>>();
      for (const s of shareRows) {
        const arr = sharesByExp.get(s.expenseId) ?? [];
        arr.push({ memberId: s.memberId, paid: s.paid, owed: s.owed });
        sharesByExp.set(s.expenseId, arr);
      }

      for (const exp of sharedExpRows) {
        const myM = myMemberByTrip.get(exp.tripId);
        const frM = friendMemberByTrip.get(exp.tripId);
        if (!myM || !frM) continue;
        if (exp.hiddenFromMember === myM || exp.hiddenFromMember === frM) continue;
        if (tombstonedRefs.has(`expense:${exp.id}`)) continue;

        const shList = sharesByExp.get(exp.id) ?? [];
        const paid: Record<string, number> = {};
        const owed: Record<string, number> = {};
        let touchesPair = false;
        for (const sh of shList) {
          paid[sh.memberId] = (paid[sh.memberId] ?? 0) + sh.paid;
          owed[sh.memberId] = (owed[sh.memberId] ?? 0) + sh.owed;
          if (sh.memberId === myM || sh.memberId === frM) touchesPair = true;
        }
        if (!touchesPair) continue;

        const pairTransfers = pairwiseDebts([{ paid, owed }], []);
        let pairNet = 0;
        for (const tr of pairTransfers) {
          if (tr.from === frM && tr.to === myM) pairNet += tr.amount;
          if (tr.from === myM && tr.to === frM) pairNet -= tr.amount;
        }
        if (pairNet === 0 && !(paid[myM] && paid[frM])) continue;

        const key = `expense:${exp.id}`;
        seenKeys.add(key);
        items.push({
          id: key,
          type: "expense",
          title: exp.description,
          subtitle: tripNameMap.get(exp.tripId) ?? null,
          currency: exp.currency,
          amountMinor: pairNet,
          createdAt: exp.createdAt,
          refType: "expense",
          refId: exp.id,
          tripId: exp.tripId,
          linkTo: tripDirectSet.has(exp.tripId) ? `/direct/${exp.tripId}/expenses/${exp.id}` : `/trips/${exp.tripId}/expenses/${exp.id}`,
          editable: true,
          deletable: true,
        });
      }

      for (const st of setRows) {
        const myM = myMemberByTrip.get(st.tripId);
        const frM = friendMemberByTrip.get(st.tripId);
        if (!myM || !frM) continue;
        const involvesPair =
          (st.fromMember === frM && st.toMember === myM) || (st.fromMember === myM && st.toMember === frM);
        if (!involvesPair) continue;
        if (st.createdAt > lastSettledAt) lastSettledAt = st.createdAt;
        if (tombstonedRefs.has(`settlement:${st.id}`)) continue;

        const friendPaidMe = st.fromMember === frM && st.toMember === myM;
        const key = `settlement:${st.id}`;
        seenKeys.add(key);
        items.push({
          id: key,
          type: "settlement",
          title: friendPaidMe ? `${friend.name} paid you` : `You paid ${friend.name}`,
          subtitle: [tripNameMap.get(st.tripId), st.reference ? `Ref: ${st.reference}` : null, st.note].filter(Boolean).join(" · ") || null,
          currency: st.currency,
          amountMinor: friendPaidMe ? st.amount : -st.amount,
          createdAt: st.createdAt,
          refType: "settlement",
          refId: st.id,
          tripId: st.tripId,
          linkTo: tripDirectSet.has(st.tripId) ? `/direct/${st.tripId}` : `/trips/${st.tripId}`,
          editable: false,
          deletable: true,
          proofKey: st.proofKey ?? null,
          reference: st.reference ?? null,
        });
      }
    }
  }

  // 2. Loans / Udhaar / Chai tabs + repayments
  const emailToUidMap = new Map<string, string>();
  if (friend.userId && friend.email) emailToUidMap.set(friend.email.toLowerCase(), friend.userId);
  const friendLoanIds = new Set(friend.loans.map((l) => l.loanId));

  for (const row of ctx.loanRows) {
    if (!friendLoanIds.has(row.id)) continue;
    const isLender = row.lenderUserId === userId || (ctx.viewer.email && row.lenderEmail?.toLowerCase() === ctx.viewer.email.toLowerCase());
    const isChai = Boolean(row.tag && QUICK_TAG_SET.has(row.tag));
    const reps = ctx.repaymentsByLoan.get(row.id) ?? [];
    for (const r of reps) {
      if (r.status === "confirmed") {
        const settledTs = r.resolvedAt ?? r.createdAt;
        if (settledTs > lastSettledAt) lastSettledAt = settledTs;
        if (settledTs >= row.createdAt) {
          settlementDurationsDays.push(Math.max(0, Math.round((settledTs - row.createdAt) / DAY_MS)));
        }
      }
      if (r.status !== "rejected" && !tombstonedRefs.has(`repayment:${r.id}`)) {
        const key = `repayment:${r.id}`;
        seenKeys.add(key);
        items.push({
          id: key,
          type: "settlement",
          title: isLender ? `${friend.name} repaid` : `Repayment to ${friend.name}`,
          subtitle: [row.note || (isChai ? "Chai Tab" : "Udhaar"), r.reference ? `Ref: ${r.reference}` : null].filter(Boolean).join(" · ") || null,
          currency: row.currency,
          amountMinor: isLender ? r.amount : -r.amount,
          createdAt: r.createdAt,
          refType: "loan",
          refId: row.id,
          tripId: null,
          linkTo: `/loans/${row.id}`,
          editable: false,
          deletable: false,
          proofKey: r.proofKey ?? null,
          reference: r.reference ?? null,
        });
      }
    }

    if (!tombstonedRefs.has(`loan:${row.id}`)) {
      const confirmedRepaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
      const { remainingMinor } = computeLoanMetrics({
        principal: row.principal,
        repaidMinor: confirmedRepaid,
        forgivenMinor: row.forgivenMinor,
      });
      const canDelete = (!row.confirmedByCounterparty && row.createdBy === userId) || remainingMinor === 0;
      const key = `loan:${row.id}`;
      seenKeys.add(key);
      let qtTitle = row.note || (isChai ? "Quick Tab" : "Udhaar");
      if (isChai) {
        const cat = normalizeQuickCategory(row.tag);
        const actorLabel = row.createdBy === userId ? "You" : friend.name.split(" ")[0] || friend.name;
        const amtText = formatMoney(row.principal, row.currency, "en");
        qtTitle = `${actorLabel} logged ${amtText} ${cat}`;
      }
      items.push({
        id: key,
        type: isChai ? "chai" : "udhaar",
        title: qtTitle,
        subtitle: row.confirmedByCounterparty
          ? isChai && row.note && row.note.toLowerCase() !== normalizeQuickCategory(row.tag)
            ? row.note
            : null
          : "Awaiting confirmation",
        currency: row.currency,
        amountMinor: isLender ? row.principal : -row.principal,
        createdAt: row.createdAt,
        refType: "loan",
        refId: row.id,
        tripId: null,
        linkTo: `/loans/${row.id}`,
        editable: !row.confirmedByCounterparty || row.status === "active",
        deletable: canDelete,
        category: isChai ? normalizeQuickCategory(row.tag) : null,
      });
    }
  }

  // 3. Pay claims
  for (const cl of ctx.claims) {
    if (cl.friendKey !== friend.friendKey) continue;
    if (cl.status === "confirmed") {
      const resolvedTs = cl.resolvedAt ?? cl.createdAt;
      if (resolvedTs > lastSettledAt) lastSettledAt = resolvedTs;
    }
    if (tombstonedRefs.has(`claim:${cl.id}`)) continue;
    const key = `claim:${cl.id}`;
    seenKeys.add(key);
    items.push({
      id: key,
      type: "claim",
      title: `${cl.fromName} paid via Pay Link`,
      subtitle: cl.status === "pending" ? "Pending confirmation" : cl.status === "confirmed" ? "Confirmed" : "Declined",
      currency: cl.currency,
      amountMinor: cl.amount,
      createdAt: cl.createdAt,
      refType: "claim",
      refId: cl.id,
      tripId: null,
      linkTo: null,
      editable: false,
      deletable: false,
      proofKey: cl.proofKey ?? null,
      reference: cl.reference ?? null,
    });
  }

  // 4. Nudges
  for (const nd of ctx.nudges) {
    if (nd.friendKey !== friend.friendKey || nd.channel === "remind_later") continue;
    if (tombstonedRefs.has(`nudge:${nd.id}`)) continue;
    const key = `nudge:${nd.id}`;
    seenKeys.add(key);
    items.push({
      id: key,
      type: "nudge",
      title: `Sent ${nd.tone} nudge`,
      subtitle: nd.channel.toUpperCase() === "SMS" ? "SMS" : nd.channel === "whatsapp" ? "WhatsApp" : "Copied",
      currency: nd.currency ?? null,
      amountMinor: nd.amount ?? null,
      createdAt: nd.createdAt,
      refType: "nudge",
      refId: nd.id,
      tripId: null,
      linkTo: null,
      editable: false,
      deletable: true,
    });
  }

  // 5. Explicit friend_activity records not already covered
  for (const fa of customActivityRows) {
    const refK = `${fa.refType ?? fa.type}:${fa.refId ?? fa.id}`;
    if (seenKeys.has(refK) || tombstonedRefs.has(refK)) continue;
    items.push({
      id: `fa:${fa.id}`,
      type: (["expense", "settlement", "udhaar", "chai", "nudge", "claim"].includes(fa.type)
        ? fa.type
        : "settlement") as PeopleActivityItem["type"],
      title: fa.summary,
      subtitle: typeof fa.meta?.subtitle === "string" ? fa.meta.subtitle : null,
      currency: fa.currency ?? null,
      amountMinor: fa.amountMinor ?? null,
      createdAt: fa.createdAt,
      refType: "friend_activity",
      refId: fa.id,
      tripId: fa.tripId ?? null,
      linkTo: fa.tripId ? (tripDirectSet.has(fa.tripId) ? `/direct/${fa.tripId}` : `/trips/${fa.tripId}`) : null,
      editable: false,
      deletable: true,
      proofKey: typeof fa.meta?.proofKey === "string" ? fa.meta.proofKey : null,
      reference: typeof fa.meta?.reference === "string" ? fa.meta.reference : null,
    });
  }

  items.sort((a, b) => b.createdAt - a.createdAt);
  // Attach stats via non-enumerable or return separate helper? Keep buildPeopleStats clean below!
  void now;
  void lastSettledAt;
  void settlementDurationsDays;
  return items;
}

function computeInsightStats(
  userId: string,
  friend: Awaited<ReturnType<typeof loadViewerFriendContext>>["aggregated"][number],
  ctx: Awaited<ReturnType<typeof loadViewerFriendContext>>,
  activityItems: PeopleActivityItem[],
): { lastSettledDaysAgo: number | null; usuallyPaysDays: number | null } {
  const now = Date.now();
  let lastSettledAt = 0;
  for (const it of activityItems) {
    if (it.type === "settlement" || (it.type === "claim" && it.subtitle === "Confirmed")) {
      if (it.createdAt > lastSettledAt) lastSettledAt = it.createdAt;
    }
  }
  const durations: number[] = [];
  const friendLoanIds = new Set(friend.loans.map((l) => l.loanId));
  for (const l of ctx.loanRows) {
    if (!friendLoanIds.has(l.id)) continue;
    const isLender = l.lenderUserId === userId || (ctx.viewer.email && l.lenderEmail?.toLowerCase() === ctx.viewer.email.toLowerCase());
    if (!isLender) continue;
    const reps = ctx.repaymentsByLoan.get(l.id) ?? [];
    for (const r of reps) {
      if (r.status === "confirmed") {
        const ts = r.resolvedAt ?? r.createdAt;
        if (ts >= l.createdAt) {
          durations.push(Math.max(0, Math.round((ts - l.createdAt) / DAY_MS)));
        }
      }
    }
  }
  const lastSettledDaysAgo = lastSettledAt > 0 ? Math.max(0, Math.floor((now - lastSettledAt) / DAY_MS)) : null;
  const usuallyPaysDays =
    durations.length > 0 ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : null;
  return { lastSettledDaysAgo, usuallyPaysDays };
}

export function mountPeopleRoutes(app: Hono<ServiceEnv>) {
  app.get("/people/:id/summary", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const db = await getDb();
    const ctx = await loadViewerFriendContext(userId);
    const f = ctx.aggregated.find((item) => item.friendKey === key);
    if (!f) throw new ApiError(404, "not_found");

    const netEntries = Object.entries(f.nets);
    const primaryEntry =
      netEntries.find(([cur]) => cur === ctx.viewer.currency) ??
      netEntries[0] ??
      ([ctx.viewer.currency, 0] as const);
    const primaryCurrency = primaryEntry[0];
    const primaryAmountMinor = primaryEntry[1];
    const direction = primaryAmountMinor > 0 ? "owed" : primaryAmountMinor < 0 ? "owe" : "settled";

    const [{ link, contact }, activityItems, quickTabMeta] = await Promise.all([
      resolveFriendMeta(db, userId, key),
      buildPeopleActivity(db, userId, f, ctx),
      getQuickTabMetaForFriend({
        viewerUserId: userId,
        friendKey: key,
        primaryCurrency,
        friendLoans: f.loans,
      }),
    ]);

    const breakdown = buildBreakdownItems(f);
    for (const item of activityItems) {
      if (item.refType === "loan") {
        const meta = quickTabMeta.entryMetaByLoanId.get(item.refId);
        if (meta) {
          item.quickTabId = meta.quickTabId;
          item.quickTabEntryId = meta.entryId;
          item.category = meta.category;
          item.disputeStatus = meta.disputeStatus;
          item.disputeReason = meta.disputeReason;
          item.canDispute = meta.canDispute;
        }
      }
    }

    const groupsCount = breakdown.filter((b) => b.kind === "group").length;
    const chaiCount = quickTabMeta.stats.count;
    const udhaarItemsCount = f.loans.filter((l) => !(l.tag && QUICK_TAG_SET.has(l.tag))).length;
    const udhaarActiveCount = breakdown.filter((b) => b.kind === "udhaar").length;

    const now = Date.now();
    const weekAgo = now - 7 * DAY_MS;
    const nudges7d = ctx.nudges.filter(
      (n) => n.friendKey === key && n.channel !== "remind_later" && n.createdAt >= weekAgo,
    );
    const latestNudgeTs = ctx.lastNudgeByKey.get(key) ?? link?.lastNudgedAt ?? null;
    const { lastSettledDaysAgo, usuallyPaysDays } = computeInsightStats(userId, f, ctx, activityItems);

    const baariDismissedUntil = link?.baariDismissedUntil ?? null;
    let baari: PeopleBaariSuggestion | null = null;
    if (primaryAmountMinor !== 0 && (!baariDismissedUntil || baariDismissedUntil < now)) {
      const suggestion = suggestBaariPayer({
        memberIds: [userId, f.friendKey],
        netByMember: { [userId]: primaryAmountMinor, [f.friendKey]: -primaryAmountMinor },
      });
      if (suggestion) {
        const defaultUnit = 100 * 10 ** minorDigits(primaryCurrency);
        const firstGroup = f.groups.find((g) => g.currency === primaryCurrency && g.netMinor !== 0) ?? f.groups[0] ?? null;
        baari = {
          payerMemberId: suggestion.memberId,
          payerIsViewer: suggestion.memberId === userId,
          payerName: suggestion.memberId === userId ? ctx.viewer.name : f.name,
          suggestedAmountMinor: Math.min(Math.abs(primaryAmountMinor) * 2, defaultUnit * 2),
          currency: primaryCurrency,
          tripId: firstGroup?.tripId ?? null,
          tripName: firstGroup?.tripName ?? null,
        };
      }
    }

    const outstandingCount = netEntries.filter(([, v]) => v !== 0).length;
    const pendingClaims = ctx.pendingClaimsByKey.get(key) ?? [];
    const conn = ctx.connectionByKey.get(key);

    const summary: PeopleSummary = {
      friendKey: f.friendKey,
      name: conn?.status === "pending_outgoing" ? (contact?.name || f.name) : (contact?.name || f.name),
      email: contact?.email ?? f.email,
      phone: contact?.phone ?? null,
      userId: f.userId,
      avatar: conn?.status === "pending_outgoing" ? null : f.avatar,
      upiId: conn?.status === "pending_outgoing" ? null : f.upiId,
      contactId: contact?.id ?? null,
      nets: f.nets,
      primaryCurrency,
      primaryAmountMinor,
      direction,
      groupsCount,
      udhaarCount: udhaarActiveCount,
      chaiCount,
      counts: {
        breakdown: breakdown.length,
        activity: activityItems.length,
        udhaar: udhaarItemsCount,
      },
      lastNudgedAt: latestNudgeTs,
      nudgeCount7d: nudges7d.length,
      nudgeCap7d: NUDGE_CAP_7D,
      lastSettledDaysAgo,
      usuallyPaysDays,
      pinned: link?.pinned ?? contact?.pinned ?? false,
      muted: link?.muted ?? contact?.muted ?? false,
      note: link?.note ?? contact?.note ?? null,
      baariDismissedUntil,
      autoRemindEveryDays: link?.autoRemindEveryDays ?? null,
      baari,
      pendingClaims,
      connectionStatus: conn?.status ?? (f.userId ? "connected" : "unlinked"),
      requestId: conn?.requestId ?? null,
      inviteUrl: conn?.inviteUrl ?? null,
      permissions: {
        canSettle: outstandingCount > 0,
        canNudge: primaryAmountMinor > 0 && nudges7d.length < NUDGE_CAP_7D,
        canRemove: outstandingCount === 0,
        outstandingCount,
      },
      quickTabStats: quickTabMeta.stats,
    };
    return c.json<PeopleSummary>(summary);
  });

  app.get("/people/:id/breakdown", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const ctx = await loadViewerFriendContext(userId);
    const f = ctx.aggregated.find((item) => item.friendKey === key);
    if (!f) throw new ApiError(404, "not_found");
    return c.json<PeopleBreakdownItem[]>(buildBreakdownItems(f));
  });

  app.get("/people/:id/activity", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const cursor = Number(c.req.query("cursor") ?? "0") || 0;
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? "25") || 25));
    const typeFilter = c.req.query("type")?.trim() ?? "";
    const q = (c.req.query("q") ?? "").trim().toLowerCase();

    const db = await getDb();
    const ctx = await loadViewerFriendContext(userId);
    const f = ctx.aggregated.find((item) => item.friendKey === key);
    if (!f) throw new ApiError(404, "not_found");

    let [list, quickTabMeta] = await Promise.all([
      buildPeopleActivity(db, userId, f, ctx),
      getQuickTabMetaForFriend({
        viewerUserId: userId,
        friendKey: key,
        primaryCurrency: ctx.viewer.currency,
        friendLoans: f.loans,
      }),
    ]);
    for (const item of list) {
      if (item.refType === "loan") {
        const meta = quickTabMeta.entryMetaByLoanId.get(item.refId);
        if (meta) {
          item.quickTabId = meta.quickTabId;
          item.quickTabEntryId = meta.entryId;
          item.category = meta.category;
          item.disputeStatus = meta.disputeStatus;
          item.disputeReason = meta.disputeReason;
          item.canDispute = meta.canDispute;
        }
      }
    }
    if (typeFilter && typeFilter !== "all") {
      list = list.filter((it) => it.type === typeFilter);
    }
    if (q) {
      list = list.filter(
        (it) => it.title.toLowerCase().includes(q) || (it.subtitle ?? "").toLowerCase().includes(q),
      );
    }
    const slice = list.slice(cursor, cursor + limit);
    return c.json({
      items: slice,
      nextCursor: cursor + slice.length < list.length ? String(cursor + slice.length) : null,
      totalCount: list.length,
    });
  });

  app.get("/people/:id/udhaar", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const ctx = await loadViewerFriendContext(userId);
    const f = ctx.aggregated.find((item) => item.friendKey === key);
    if (!f) throw new ApiError(404, "not_found");

    const breakdownById = new Map(f.loans.map((l) => [l.loanId, l]));
    const items: PeopleUdhaarItem[] = [];
    for (const row of ctx.loanRows) {
      const b = breakdownById.get(row.id);
      if (!b) continue;
      if (row.tag && QUICK_TAG_SET.has(row.tag)) continue;
      const reps = ctx.repaymentsByLoan.get(row.id) ?? [];
      const confirmedRepaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
      const viewerRole: "lender" | "borrower" =
        row.lenderUserId === userId || (ctx.viewer.email && row.lenderEmail?.toLowerCase() === ctx.viewer.email.toLowerCase())
          ? "lender"
          : "borrower";
      const canConfirm = !row.confirmedByCounterparty && row.createdBy !== userId && row.status === "pending_confirm";
      items.push({
        loanId: row.id,
        currency: row.currency,
        principal: row.principal,
        netMinor: b.netMinor,
        repaidMinor: confirmedRepaid,
        forgivenMinor: row.forgivenMinor,
        note: row.note,
        date: row.date,
        dueDate: row.dueDate,
        confirmed: row.confirmedByCounterparty,
        canConfirm,
        viewerRole,
        status: row.status as LoanStatus,
        tag: row.tag ?? null,
      });
    }
    items.sort((a, b) => Math.abs(b.netMinor) - Math.abs(a.netMinor) || b.date.localeCompare(a.date));
    return c.json<PeopleUdhaarItem[]>(items);
  });

  app.post("/people/:id/settle", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const body = await readBody(c, peopleSettleInputSchema);
    const idemKey = c.req.header("idempotency-key") || body.idempotencyKey;

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    const cur = (body.settleCurrency ?? body.currency).toUpperCase();
    const isConvertAll = body.mode === "convert_all";
    const matchingGroups = isConvertAll
      ? friend.groups.filter((g) => g.netMinor !== 0)
      : friend.groups.filter((g) => g.currency === cur && g.netMinor !== 0);
    const matchingLoans = isConvertAll
      ? friend.loans.filter((l) => l.confirmed && l.status !== "rejected" && l.status !== "deleted" && l.netMinor !== 0)
      : friend.loans.filter((l) => l.confirmed && l.status !== "rejected" && l.status !== "deleted" && l.currency === cur && l.netMinor !== 0);
    const currentNet = friend.nets[cur] ?? 0;

    if (matchingGroups.length === 0 && matchingLoans.length === 0) {
      throw new ApiError(400, "nothing_to_settle");
    }

    if (body.mode === "partial") {
      if (!body.amountMinor || body.amountMinor <= 0) throw new ApiError(400, "invalid_input");
      if (body.amountMinor > Math.abs(currentNet)) throw new ApiError(400, "overpayment_not_allowed");
    }

    const validProofKey = await assertOwnedReceiptKey(body.proofKey, userId);
    const refText = body.reference?.trim() || null;
    const method = body.method ?? "upi";
    const res = await runWithIdempotency(idemKey, userId, `people_settle_${key}_${cur}_${body.mode}`, async () => {
      const db = await getDb();
      const now = Date.now();
      const today = todayIsoDate();
      const settlementIds: string[] = [];
      const repaymentIds: string[] = [];
      const touchedTripIds = new Set<string>();
      let settledMinor = 0;

      const noteText =
        body.note?.trim() ||
        (isConvertAll
          ? `Converted & Settled in ${cur}`
          : body.mode === "net_all"
            ? "Net-All Settle"
            : body.mode === "partial"
              ? "Partial Settlement"
              : "Settled");

      await db.transaction(async (tx) => {
        const applyGroup = async (g: typeof matchingGroups[number], amt: number, friendPaidMe: boolean, entryNote: string) => {
          const sid = newId();
          await tx.insert(settlements).values({
            id: sid,
            tripId: g.tripId,
            currency: g.currency,
            fromMember: friendPaidMe ? g.friendMemberId : g.myMemberId,
            toMember: friendPaidMe ? g.myMemberId : g.friendMemberId,
            amount: amt,
            date: today,
            method,
            reference: refText,
            proofKey: validProofKey,
            note: entryNote,
            createdBy: userId,
            createdAt: now,
          });
          await tx.insert(activity).values({
            id: newId(),
            tripId: g.tripId,
            actorId: userId,
            type: "payment_added",
            data: {
              paymentId: sid,
              amount: amt,
              currency: g.currency,
              fromName: friendPaidMe ? friend.name : ctx.viewer.name,
              fromUserId: friendPaidMe ? friend.userId : userId,
              toName: friendPaidMe ? ctx.viewer.name : friend.name,
              toUserId: friendPaidMe ? userId : friend.userId,
            },
            createdAt: now,
          });
          settlementIds.push(sid);
          touchedTripIds.add(g.tripId);
        };

        const applyLoan = async (l: typeof matchingLoans[number], amt: number, entryNote: string) => {
          const repId = newId();
          const viewerIsLender = l.netMinor > 0;
          await tx.insert(loanRepayments).values({
            id: repId,
            loanId: l.loanId,
            amount: amt,
            date: today,
            method,
            reference: refText,
            proofKey: validProofKey,
            note: entryNote,
            enteredBy: userId,
            status: viewerIsLender ? "confirmed" : "pending",
            createdAt: now,
            resolvedAt: viewerIsLender ? now : null,
          });
          await tx.insert(loanEvents).values({
            id: newId(),
            loanId: l.loanId,
            actorId: userId,
            type: viewerIsLender ? "repayment_confirmed" : "repayment_submitted",
            data: { repaymentId: repId, amount: amt, via: `people_settle_${body.mode}` },
            createdAt: now,
          });
          if (viewerIsLender && amt >= Math.abs(l.netMinor)) {
            await tx.update(loans).set({ status: "settled", updatedAt: now }).where(eq(loans.id, l.loanId));
          }
          repaymentIds.push(repId);
        };

        let activitySignedMinor = 0;
        if (isConvertAll) {
          let netTargetMinor = 0;
          const rateFor = (fromCur: string): number => {
            if (fromCur === cur) return 1;
            const custom = body.fxRates?.[fromCur];
            if (typeof custom === "number" && Number.isFinite(custom) && custom > 0) return custom;
            const fb = getFxRate(fromCur, cur);
            if (!fb) throw new ApiError(400, "invalid_input");
            return fb;
          };
          for (const g of matchingGroups) {
            const r = rateFor(g.currency);
            const gNote = g.currency === cur ? noteText : `${noteText} (@ 1 ${g.currency} = ${r} ${cur})`;
            await applyGroup(g, Math.abs(g.netMinor), g.netMinor > 0, gNote);
            netTargetMinor += convertMinorAmount(g.netMinor, g.currency, cur, r);
          }
          for (const l of matchingLoans) {
            const r = rateFor(l.currency);
            const lNote = l.currency === cur ? noteText : `${noteText} (@ 1 ${l.currency} = ${r} ${cur})`;
            await applyLoan(l, Math.abs(l.netMinor), lNote);
            netTargetMinor += convertMinorAmount(l.netMinor, l.currency, cur, r);
          }
          settledMinor = Math.abs(netTargetMinor);
          activitySignedMinor = netTargetMinor;
        } else if (body.mode === "net_all") {
          for (const g of matchingGroups) await applyGroup(g, Math.abs(g.netMinor), g.netMinor > 0, noteText);
          for (const l of matchingLoans) await applyLoan(l, Math.abs(l.netMinor), noteText);
          settledMinor = Math.abs(currentNet);
          activitySignedMinor = currentNet >= 0 ? settledMinor : -settledMinor;
        } else if (body.mode === "single") {
          const targetGrp = body.tripId ? matchingGroups.find((g) => g.tripId === body.tripId) : matchingGroups[0];
          if (targetGrp) {
            const amt = body.amountMinor ? Math.min(body.amountMinor, Math.abs(targetGrp.netMinor)) : Math.abs(targetGrp.netMinor);
            await applyGroup(targetGrp, amt, targetGrp.netMinor > 0, noteText);
            settledMinor = amt;
          } else {
            const targetLoan = matchingLoans[0]!;
            const amt = body.amountMinor ? Math.min(body.amountMinor, Math.abs(targetLoan.netMinor)) : Math.abs(targetLoan.netMinor);
            await applyLoan(targetLoan, amt, noteText);
            settledMinor = amt;
          }
          activitySignedMinor = currentNet >= 0 ? settledMinor : -settledMinor;
        } else {
          let rem = body.amountMinor!;
          const netSign = currentNet >= 0 ? 1 : -1;
          for (const g of matchingGroups) {
            if (rem <= 0) break;
            if (Math.sign(g.netMinor) !== netSign) continue;
            const take = Math.min(rem, Math.abs(g.netMinor));
            await applyGroup(g, take, netSign > 0, noteText);
            rem -= take;
          }
          for (const l of matchingLoans) {
            if (rem <= 0) break;
            if (Math.sign(l.netMinor) !== netSign) continue;
            const take = Math.min(rem, Math.abs(l.netMinor));
            await applyLoan(l, take, noteText);
            rem -= take;
          }
          if (rem > 0) {
            const fallbackGroup = matchingGroups[0];
            if (fallbackGroup) {
              await applyGroup(fallbackGroup, rem, netSign > 0, noteText);
              rem = 0;
            }
          }
          settledMinor = body.amountMinor!;
          activitySignedMinor = currentNet >= 0 ? settledMinor : -settledMinor;
        }

        await tx.insert(friendActivity).values({
          id: newId(),
          ownerId: userId,
          friendKey: key,
          type: "settlement",
          refType: "settlement",
          refId: settlementIds[0] ?? repaymentIds[0] ?? null,
          tripId: matchingGroups[0]?.tripId ?? null,
          currency: cur,
          amountMinor: activitySignedMinor,
          summary: noteText,
          meta: {
            mode: body.mode,
            subtitle: method.toUpperCase(),
            ...(validProofKey ? { proofKey: validProofKey } : {}),
            ...(refText ? { reference: refText } : {}),
          },
          createdAt: now,
          deletedAt: null,
        });
      });

      await emitFriendBalanceUpdated([userId, friend.userId], key);
      for (const tid of touchedTripIds) {
        publishSyncEvent([userId, ...(friend.userId ? [friend.userId] : [])], {
          kind: "trip",
          resourceId: tid,
          action: "settlement_added",
        });
      }
      if (friend.userId && friend.userId !== userId) {
        void notifyUsersDirect({
          recipientUserIds: [friend.userId],
          channel: "payment",
          title: "Hisab settled",
          body: `${ctx.viewer.name} recorded ${formatMoney(settledMinor, cur, "en")} settlement (${noteText}).`,
          url: `/friends/${encodeURIComponent(`u:${userId}`)}`,
        });
      }

      return {
        status: 201,
        body: {
          ok: true,
          mode: body.mode,
          currency: cur,
          settledMinor,
          settlementIds,
          repaymentIds,
        },
      };
    });

    return c.json(res.body, res.status as 201);
  });

  app.post("/people/:id/nudge", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const body = await readBody(c, peopleNudgeInputSchema);
    const db = await getDb();

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    const { link, contact } = await resolveFriendMeta(db, userId, key);
    const now = Date.now();
    const cur = (body.currency ?? Object.entries(friend.nets).find(([, v]) => v > 0)?.[0] ?? ctx.viewer.currency).toUpperCase();
    const rawNet = friend.nets[cur] ?? 0;
    const targetAmt = body.amountMinor ?? Math.max(0, rawNet);

    if (body.channel === "schedule") {
      const every = body.autoEveryDays ?? 3;
      const nextAt = now + every * DAY_MS;
      if (link) {
        await db
          .update(friendLinks)
          .set({ autoRemindEveryDays: every, autoRemindMax: 3, nextRemindAt: nextAt, updatedAt: now })
          .where(eq(friendLinks.id, link.id));
      } else {
        await db.insert(friendLinks).values({
          id: newId(),
          ownerId: userId,
          friendKey: key,
          pinned: false,
          muted: false,
          note: null,
          lastNudgedAt: ctx.lastNudgeByKey.get(key) ?? null,
          nudgeCount: 0,
          baariDismissedUntil: null,
          autoRemindEveryDays: every,
          autoRemindMax: 3,
          autoRemindSent: 0,
          nextRemindAt: nextAt,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      }
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true, scheduled: true, autoEveryDays: every, nextRemindAt: nextAt }, 201);
    }

    const weekAgo = now - 7 * DAY_MS;
    const recentCount = ctx.nudges.filter(
      (n) => n.friendKey === key && n.channel !== "remind_later" && n.createdAt >= weekAgo,
    ).length;
    if (recentCount >= NUDGE_CAP_7D) {
      throw new ApiError(429, "rate_limited");
    }

    let payLinkUrl: string | null = null;
    if (targetAmt > 0) {
      const linkObj = await ensureCanonicalPublicLink({
        db,
        ownerId: userId,
        kind: "pay",
        targetType: "friend",
        targetId: key,
        expiresAt: now + 14 * DAY_MS,
        meta: {
          currency: cur,
          friendName: friend.name,
          friendKey: key,
          overrideAmountMinor: targetAmt,
        },
      });
      payLinkUrl = linkObj.url;
    }

    const tone = body.tone ?? "friendly";
    const lang = body.lang ?? "en";
    const channel = body.channel ?? "whatsapp";
    const scenario = body.scenario ?? (recentCount > 0 ? "gentle_second" : "friendly_ask");
    const appBase = process.env.APP_URL?.replace(/\/+$/, "") || "";
    const fullPayLink = payLinkUrl ? `${appBase}${payLinkUrl}` : null;
    const message = renderNudgeMessage({
      scenario,
      tone,
      lang,
      friendName: friend.name,
      amountText: formatMoney(targetAmt || Math.abs(rawNet), cur, lang === "hi" ? "hi" : "en"),
      context: friend.groups[0]?.tripName || "Hisab",
      payLink: fullPayLink,
      seed: recentCount,
    });

    const nudgeId = newId();
    const mappedChannel = channel === "sms" ? "copy" : channel;
    await db.transaction(async (tx) => {
      await tx.insert(nudgeLogs).values({
        id: nudgeId,
        fromUserId: userId,
        friendKey: key,
        scenario,
        tone,
        lang,
        channel: mappedChannel,
        currency: cur,
        amount: targetAmt > 0 ? targetAmt : null,
        remindAfter: null,
        createdAt: now,
      });
      if (link) {
        await tx
          .update(friendLinks)
          .set({ lastNudgedAt: now, nudgeCount: link.nudgeCount + 1, updatedAt: now })
          .where(eq(friendLinks.id, link.id));
      } else {
        await tx.insert(friendLinks).values({
          id: newId(),
          ownerId: userId,
          friendKey: key,
          pinned: false,
          muted: false,
          note: null,
          lastNudgedAt: now,
          nudgeCount: 1,
          baariDismissedUntil: null,
          autoRemindEveryDays: null,
          autoRemindMax: 3,
          autoRemindSent: 0,
          nextRemindAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      }
      await tx.insert(friendActivity).values({
        id: newId(),
        ownerId: userId,
        friendKey: key,
        type: "nudge",
        refType: "nudge",
        refId: nudgeId,
        tripId: null,
        currency: cur,
        amountMinor: targetAmt > 0 ? targetAmt : null,
        summary: `Sent ${tone} nudge`,
        meta: { subtitle: channel === "sms" ? "SMS" : channel === "whatsapp" ? "WhatsApp" : "Copied" },
        createdAt: now,
        deletedAt: null,
      });
    });

    const digits = (contact?.phone ?? "").replace(/\D/g, "");
    const whatsappUrl = digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
    const smsUrl = digits ? `sms:${digits}?body=${encodeURIComponent(message)}` : `sms:?body=${encodeURIComponent(message)}`;

    await emitFriendBalanceUpdated([userId, friend.userId], key);
    if (friend.userId && friend.userId !== userId && !link?.muted) {
      void notifyUsersDirect({
        recipientUserIds: [friend.userId],
        channel: "payment",
        title: `Friendly reminder from ${ctx.viewer.name}`,
        body: message,
        url: payLinkUrl ?? `/friends/${encodeURIComponent(`u:${userId}`)}`,
      });
    }

    return c.json(
      {
        ok: true,
        id: nudgeId,
        message,
        whatsappUrl,
        smsUrl,
        payLink: payLinkUrl,
        lastNudgedAt: now,
        nudgeCount7d: recentCount + 1,
        remaining7d: Math.max(0, NUDGE_CAP_7D - (recentCount + 1)),
      },
      201,
    );
  });

  app.post("/people/:id/baari-apply", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const body = await readBody(c, peopleBaariApplyInputSchema);
    const idemKey = c.req.header("idempotency-key") || body.idempotencyKey;

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    const cur = body.currency.toUpperCase();
    const curNet = friend.nets[cur] ?? 0;
    const friendCovers = curNet > 0;
    const noteText = body.note?.trim() || "Baari round";

    const res = await runWithIdempotency<{ ok: boolean; kind: "expense" | "chai"; id: string; tripId?: string }>(
      idemKey,
      userId,
      `baari_apply_${key}`,
      async () => {
      const db = await getDb();
      const now = Date.now();
      const today = todayIsoDate();
      const matchingGroup =
        (body.tripId ? friend.groups.find((g) => g.tripId === body.tripId) : undefined) ?? friend.groups[0] ?? null;

      if (matchingGroup) {
        const expId = newId();
        const myShare = Math.floor(body.amountMinor / 2);
        const frShare = body.amountMinor - myShare;
        await db.transaction(async (tx) => {
          await tx.insert(expenses).values({
            id: expId,
            tripId: matchingGroup.tripId,
            description: noteText,
            category: "food",
            currency: cur,
            amount: body.amountMinor,
            date: today,
            splitMode: "equal",
            splitInputs: null,
            receiptKey: null,
            fromKitty: false,
            hiddenFromMember: null,
            pinTag: null,
            createdBy: userId,
            createdAt: now,
            updatedAt: now,
          });
          await tx.insert(expenseShares).values([
            {
              expenseId: expId,
              memberId: matchingGroup.myMemberId,
              paid: friendCovers ? 0 : body.amountMinor,
              owed: myShare,
            },
            {
              expenseId: expId,
              memberId: matchingGroup.friendMemberId,
              paid: friendCovers ? body.amountMinor : 0,
              owed: frShare,
            },
          ]);
          await tx.insert(activity).values({
            id: newId(),
            tripId: matchingGroup.tripId,
            actorId: userId,
            type: "expense_added",
            data: { description: noteText, amount: body.amountMinor, currency: cur, expenseId: expId },
            createdAt: now,
          });
        });
        await emitFriendBalanceUpdated([userId, friend.userId], key);
        publishSyncEvent([userId, ...(friend.userId ? [friend.userId] : [])], {
          kind: "trip",
          resourceId: matchingGroup.tripId,
          action: "expense_added",
        });
        return { status: 201, body: { ok: true, kind: "expense" as const, id: expId, tripId: matchingGroup.tripId } };
      }

      const loanId = newId();
      await db.transaction(async (tx) => {
        await tx.insert(loans).values({
          id: loanId,
          lenderUserId: friendCovers ? friend.userId : userId,
          borrowerUserId: friendCovers ? userId : friend.userId,
          lenderName: friendCovers ? friend.name : ctx.viewer.name,
          borrowerName: friendCovers ? ctx.viewer.name : friend.name,
          lenderEmail: friendCovers ? friend.email : ctx.viewer.email,
          borrowerEmail: friendCovers ? ctx.viewer.email : friend.email,
          createdBy: userId,
          currency: cur,
          principal: body.amountMinor,
          forgivenMinor: 0,
          tag: "chai",
          note: noteText,
          date: today,
          dueDate: null,
          confirmedByCounterparty: true,
          status: "active",
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId,
          actorId: userId,
          type: "baari_applied",
          data: { amount: body.amountMinor, currency: cur },
          createdAt: now,
        });
      });
      await emitFriendBalanceUpdated([userId, friend.userId], key);
      return { status: 201, body: { ok: true, kind: "chai" as const, id: loanId } };
    });

    return c.json(res.body, res.status as 201);
  });

  app.patch("/people/:id", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const body = await readBody(c, peoplePatchInputSchema);
    const db = await getDb();

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    const { link, contact } = await resolveFriendMeta(db, userId, key);
    const now = Date.now();

    await db.transaction(async (tx) => {
      if (link) {
        await tx
          .update(friendLinks)
          .set({
            ...(body.pinned !== undefined ? { pinned: body.pinned } : {}),
            ...(body.muted !== undefined ? { muted: body.muted } : {}),
            ...(body.note !== undefined ? { note: body.note } : {}),
            ...(body.baariDismissedUntil !== undefined ? { baariDismissedUntil: body.baariDismissedUntil } : {}),
            updatedAt: now,
          })
          .where(eq(friendLinks.id, link.id));
      } else {
        await tx.insert(friendLinks).values({
          id: newId(),
          ownerId: userId,
          friendKey: key,
          pinned: body.pinned ?? false,
          muted: body.muted ?? false,
          note: body.note ?? null,
          lastNudgedAt: ctx.lastNudgeByKey.get(key) ?? null,
          nudgeCount: 0,
          baariDismissedUntil: body.baariDismissedUntil ?? null,
          autoRemindEveryDays: null,
          autoRemindMax: 3,
          autoRemindSent: 0,
          nextRemindAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      }

      if (body.name !== undefined || body.email !== undefined || body.phone !== undefined) {
        if (contact) {
          await tx
            .update(userContacts)
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.email !== undefined ? { email: body.email?.toLowerCase() ?? null } : {}),
              ...(body.phone !== undefined ? { phone: body.phone ?? null } : {}),
            })
            .where(eq(userContacts.id, contact.id));
        } else {
          await tx.insert(userContacts).values({
            id: newId(),
            userId,
            name: body.name ?? friend.name,
            email: body.email !== undefined ? (body.email?.toLowerCase() ?? null) : friend.email,
            phone: body.phone ?? null,
            pinned: body.pinned ?? false,
            muted: body.muted ?? false,
            note: body.note ?? null,
            lastNudgedAt: ctx.lastNudgeByKey.get(key) ?? null,
            nudgeCount: 0,
            deletedAt: null,
            createdAt: now,
          });
        }
      }
    });

    await emitFriendBalanceUpdated([userId], key);
    return c.json({ ok: true });
  });

  app.delete("/people/:id", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const db = await getDb();

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    if (Object.values(friend.nets).some((v) => v !== 0)) {
      throw new ApiError(400, "outstanding_balance");
    }

    const { link, contact } = await resolveFriendMeta(db, userId, key);
    const now = Date.now();
    await db.transaction(async (tx) => {
      if (link) {
        await tx.update(friendLinks).set({ deletedAt: now, updatedAt: now }).where(eq(friendLinks.id, link.id));
      }
      if (contact) {
        await tx.update(userContacts).set({ deletedAt: now }).where(eq(userContacts.id, contact.id));
      }
    });
    await emitFriendBalanceUpdated([userId], key);
    return c.json({ ok: true });
  });

  app.delete("/people/:id/activity/:itemId", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const itemId = decodeURIComponent(c.req.param("itemId"));
    const db = await getDb();
    const now = Date.now();

    if (itemId.startsWith("expense:")) {
      const expId = itemId.slice("expense:".length);
      const exp = (await db.select().from(expenses).where(and(eq(expenses.id, expId), isNull(expenses.deletedAt))))[0];
      if (!exp) throw new ApiError(404, "not_found");
      const seat = (
        await db.select().from(tripMembers).where(and(eq(tripMembers.tripId, exp.tripId), eq(tripMembers.userId, userId)))
      )[0];
      if (!seat) throw new ApiError(403, "not_group_member");
      await db.update(expenses).set({ deletedAt: now }).where(eq(expenses.id, expId));
      await emitFriendBalanceUpdated([userId], key);
      publishSyncEvent([userId], { kind: "trip", resourceId: exp.tripId, action: "expense_deleted" });
      return c.json({ ok: true, undoUntil: now + 15_000 });
    }

    if (itemId.startsWith("settlement:")) {
      const setId = itemId.slice("settlement:".length);
      const st = (await db.select().from(settlements).where(and(eq(settlements.id, setId), isNull(settlements.deletedAt))))[0];
      if (!st) throw new ApiError(404, "not_found");
      const seat = (
        await db.select().from(tripMembers).where(and(eq(tripMembers.tripId, st.tripId), eq(tripMembers.userId, userId)))
      )[0];
      if (!seat) throw new ApiError(403, "not_group_member");
      await db.update(settlements).set({ deletedAt: now }).where(eq(settlements.id, setId));
      await emitFriendBalanceUpdated([userId], key);
      publishSyncEvent([userId], { kind: "trip", resourceId: st.tripId, action: "payment_deleted" });
      return c.json({ ok: true, undoUntil: now + 15_000 });
    }

    if (itemId.startsWith("loan:")) {
      const loanId = itemId.slice("loan:".length);
      const ln = (await db.select().from(loans).where(and(eq(loans.id, loanId), isNull(loans.deletedAt))))[0];
      if (!ln) throw new ApiError(404, "not_found");
      if (ln.lenderUserId !== userId && ln.borrowerUserId !== userId && ln.createdBy !== userId) {
        throw new ApiError(403, "forbidden");
      }
      await db.update(loans).set({ deletedAt: now, updatedAt: now }).where(eq(loans.id, loanId));
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true, undoUntil: now + 15_000 });
    }

    if (itemId.startsWith("fa:")) {
      const faId = itemId.slice("fa:".length);
      await db
        .update(friendActivity)
        .set({ deletedAt: now })
        .where(and(eq(friendActivity.id, faId), eq(friendActivity.ownerId, userId)));
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true, undoUntil: now + 15_000 });
    }

    // Nudge or derived entry tombstone
    const sep = itemId.indexOf(":");
    const refType = sep > 0 ? itemId.slice(0, sep) : "nudge";
    const refId = sep > 0 ? itemId.slice(sep + 1) : itemId;
    await db.insert(friendActivity).values({
      id: newId(),
      ownerId: userId,
      friendKey: key,
      type: refType,
      refType,
      refId,
      tripId: null,
      currency: null,
      amountMinor: null,
      summary: "Removed",
      meta: null,
      createdAt: now,
      deletedAt: now,
    });
    await emitFriendBalanceUpdated([userId], key);
    return c.json({ ok: true, undoUntil: now + 15_000 });
  });

  app.post("/people/:id/activity/:itemId/restore", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const itemId = decodeURIComponent(c.req.param("itemId"));
    const db = await getDb();

    if (itemId.startsWith("expense:")) {
      const expId = itemId.slice("expense:".length);
      await db.update(expenses).set({ deletedAt: null }).where(eq(expenses.id, expId));
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true });
    }
    if (itemId.startsWith("settlement:")) {
      const setId = itemId.slice("settlement:".length);
      await db.update(settlements).set({ deletedAt: null }).where(eq(settlements.id, setId));
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true });
    }
    if (itemId.startsWith("loan:")) {
      const loanId = itemId.slice("loan:".length);
      await db.update(loans).set({ deletedAt: null, updatedAt: Date.now() }).where(eq(loans.id, loanId));
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true });
    }
    if (itemId.startsWith("fa:")) {
      const faId = itemId.slice("fa:".length);
      await db
        .update(friendActivity)
        .set({ deletedAt: null })
        .where(and(eq(friendActivity.id, faId), eq(friendActivity.ownerId, userId)));
      await emitFriendBalanceUpdated([userId], key);
      return c.json({ ok: true });
    }

    const sep = itemId.indexOf(":");
    const refType = sep > 0 ? itemId.slice(0, sep) : "nudge";
    const refId = sep > 0 ? itemId.slice(sep + 1) : itemId;
    await db
      .delete(friendActivity)
      .where(
        and(
          eq(friendActivity.ownerId, userId),
          eq(friendActivity.friendKey, key),
          eq(friendActivity.refType, refType),
          eq(friendActivity.refId, refId),
          isNotNull(friendActivity.deletedAt),
        ),
      );
    await emitFriendBalanceUpdated([userId], key);
    return c.json({ ok: true });
  });

  app.get("/people/:id/statement", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("id"));
    const format = (c.req.query("format") ?? "csv").toLowerCase();
    const db = await getDb();
    const ctx = await loadViewerFriendContext(userId);
    const f = ctx.aggregated.find((item) => item.friendKey === key);
    if (!f) throw new ApiError(404, "not_found");

    const breakdown = buildBreakdownItems(f);
    const activityItems = await buildPeopleActivity(db, userId, f, ctx);
    const safeSlug = f.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "friend";

    if (format === "pdf") {
      const netSummary =
        Object.entries(f.nets)
          .map(([cur, val]) => `${val >= 0 ? "Owes you" : "You owe"} ${amountToText(Math.abs(val), cur)} ${cur}`)
          .join(", ") || "All settled";
      const pdfLines = [
        `Hisab Statement - ${f.name}`,
        `Account: ${ctx.viewer.name} (${ctx.viewer.email})`,
        `Counterparty: ${f.name}${f.email ? ` (${f.email})` : ""}`,
        `Generated: ${todayIsoDate()}`,
        `Net Balance: ${netSummary}`,
        "------------------------------------------------------------",
        "BREAKDOWN:",
        ...(breakdown.length > 0
          ? breakdown.map(
              (b) =>
                `  [${b.kind}] ${b.title} : ${b.amountMinor >= 0 ? "+" : "-"}${amountToText(Math.abs(b.amountMinor), b.currency)} ${b.currency}`,
            )
          : ["  No open balances."]),
        "------------------------------------------------------------",
        "RECENT ACTIVITY:",
        ...activityItems.slice(0, 22).map((it) => {
          const dt = new Date(it.createdAt).toISOString().slice(0, 10);
          const amt =
            it.amountMinor !== null && it.currency
              ? ` (${it.amountMinor >= 0 ? "+" : "-"}${amountToText(Math.abs(it.amountMinor), it.currency)} ${it.currency})`
              : "";
          return `  ${dt} [${it.type}] ${it.title}${amt}`;
        }),
      ];
      const bytes = buildPdfStatementBuffer(pdfLines);
      return new Response(Buffer.from(bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="hisab-${safeSlug}-statement.pdf"`,
        },
      });
    }

    const csvRows = [
      ["Section", "Date", "Type", "Title", "Detail", "Currency", "Amount"].join(","),
      ...breakdown.map((b) =>
        [
          "Breakdown",
          todayIsoDate(),
          b.kind,
          `"${b.title.replace(/"/g, '""')}"`,
          `"${(b.subtitle ?? "").replace(/"/g, '""')}"`,
          b.currency,
          (b.amountMinor / 10 ** minorDigits(b.currency)).toFixed(minorDigits(b.currency)),
        ].join(","),
      ),
      ...activityItems.map((it) =>
        [
          "Activity",
          new Date(it.createdAt).toISOString().slice(0, 10),
          it.type,
          `"${it.title.replace(/"/g, '""')}"`,
          `"${(it.subtitle ?? "").replace(/"/g, '""')}"`,
          it.currency ?? "",
          it.amountMinor !== null && it.currency
            ? (it.amountMinor / 10 ** minorDigits(it.currency)).toFixed(minorDigits(it.currency))
            : "",
        ].join(","),
      ),
    ];
    return new Response(csvRows.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="hisab-${safeSlug}-statement.csv"`,
      },
    });
  });
}
