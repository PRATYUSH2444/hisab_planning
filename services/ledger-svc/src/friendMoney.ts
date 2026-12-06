import {
  createPayLinkInputSchema,
  loanInputSchema,
  loanUpdateSchema,
  nudgeLogInputSchema,
  payClaimInputSchema,
  repaymentInputSchema,
  type FriendDetail,
  type FriendLedgerItem,
  type Loan,
  type LoanEvent,
  type LoanRepayment,
  type LoanStatus,
  type PayClaim,
  type PublicLinkSummary,
  type PublicLoanDetail,
  type PublicPayDetail,
  type TodayItem,
} from "@hisab/contracts";
import {
  aggregateFriendLedgers,
  amountToText,
  canonicalFriendKey,
  computeLoanMetrics,
  formatMoney,
  type GroupLedgerInput,
  type LoanLedgerInput,
} from "@hisab/core";
import {
  activity,
  collectionContributions,
  collections,
  expenses,
  expenseShares,
  getDb,
  idempotencyKeys,
  kittyContributions,
  loanEvents,
  loanRepayments,
  loans,
  nudgeLogs,
  payClaims,
  publicLinks,
  receiptBlobs,
  recurringBills,
  settlements,
  tripMembers,
  trips,
  userContacts,
  users,
} from "@hisab/db";
import { notifyUsersDirect, sendLoanConfirmEmail } from "@hisab/notify-svc";
import {
  ApiError,
  cacheIncr,
  newId,
  publishSyncEvent,
  readBody,
  requireUserId,
  sha256,
  type ServiceEnv,
} from "@hisab/service-kit";
import { and, desc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import type { Hono } from "hono";
import { loadPublicClaimDetail, loadPublicCollectionDetail } from "./finalFeatures";
import { assertOwnedReceiptKey } from "./receiptVault";
import { loadFriendRequestsFeed } from "./friendInvites";
import { materializeFixedRecurringForTrips } from "./phase5";
import {
  ensureCanonicalPublicLink,
  friendTargetMatches,
  publicLinkPath,
  sealShareToken,
  toOpaqueTargetId,
  unsealShareToken,
} from "./publicLinkHelpers";
import { createSignedKeyUrl, getReceiptBytes, putReceiptBlob } from "./receiptVault";

export const DAY_MS = 24 * 60 * 60 * 1000;
const UNDO_WINDOW_MS = 7 * DAY_MS;

const IDEM_TTL_MS = 30 * DAY_MS;

export async function runWithIdempotency<T extends Record<string, unknown>>(
  key: string | undefined,
  userId: string,
  scope: string,
  exec: () => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T }> {
  if (!key) return exec();
  const db = await getDb();
  const existing = (
    await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.userId, userId),
          eq(idempotencyKeys.scope, scope),
          eq(idempotencyKeys.idempotencyKey, key),
        ),
      )
  )[0];
  if (existing && existing.expiresAt > Date.now()) {
    return { status: existing.statusCode, body: existing.response as T };
  }
  const result = await exec();
  const now = Date.now();
  await db
    .insert(idempotencyKeys)
    .values({
      userId,
      scope,
      idempotencyKey: key,
      statusCode: result.status,
      response: result.body,
      createdAt: now,
      expiresAt: now + IDEM_TTL_MS,
    })
    .onConflictDoUpdate({
      target: [idempotencyKeys.userId, idempotencyKeys.scope, idempotencyKeys.idempotencyKey],
      set: { statusCode: result.status, response: result.body, createdAt: now, expiresAt: now + IDEM_TTL_MS },
    });
  return result;
}

export async function checkPublicRateLimit(ip: string, bucket: string, limitPerMin: number): Promise<void> {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const key = `rl:pub:${bucket}:${ip}:${minuteBucket}`;
  const count = await cacheIncr(key, 70);
  if (count > limitPerMin) {
    console.warn(`[public-rate-limit] bucket=${bucket} ip=${ip} count=${count}`);
    throw new ApiError(429, "rate_limited");
  }
}

export function setNoIndexHeaders(c: { header: (k: string, v: string) => void }) {
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Cache-Control", "no-store");
}

export function clientIpFromReq(c: { req: { header: (k: string) => string | undefined } }): string {
  const fwd = c.req.header("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return c.req.header("cf-connecting-ip") || c.req.header("x-real-ip") || "unknown";
}

export async function loadLoansForUser(userId: string, viewerEmail: string | null) {
  const db = await getDb();
  const emailLower = viewerEmail?.trim().toLowerCase() ?? null;
  const condition = emailLower
    ? or(
        eq(loans.lenderUserId, userId),
        eq(loans.borrowerUserId, userId),
        eq(loans.lenderEmail, emailLower),
        eq(loans.borrowerEmail, emailLower),
      )
    : or(eq(loans.lenderUserId, userId), eq(loans.borrowerUserId, userId));

  const loanRows = await db.select().from(loans).where(and(condition, isNull(loans.deletedAt))).orderBy(desc(loans.updatedAt));
  if (loanRows.length === 0) {
    return { loanRows: [], repaymentsByLoan: new Map<string, LoanRepayment[]>(), eventsByLoan: new Map<string, LoanEvent[]>() };
  }

  // Claim seat automatically when a registered user matches lenderEmail/borrowerEmail
  if (emailLower) {
    for (const r of loanRows) {
      if (r.lenderEmail?.toLowerCase() === emailLower && !r.lenderUserId) {
        await db.update(loans).set({ lenderUserId: userId }).where(eq(loans.id, r.id));
        r.lenderUserId = userId;
      }
      if (r.borrowerEmail?.toLowerCase() === emailLower && !r.borrowerUserId) {
        await db.update(loans).set({ borrowerUserId: userId }).where(eq(loans.id, r.id));
        r.borrowerUserId = userId;
      }
    }
  }

  const loanIds = loanRows.map((l) => l.id);
  const [repRows, evRows] = await Promise.all([
    db.select().from(loanRepayments).where(inArray(loanRepayments.loanId, loanIds)).orderBy(desc(loanRepayments.createdAt)),
    db
      .select({
        id: loanEvents.id,
        loanId: loanEvents.loanId,
        actorId: loanEvents.actorId,
        actorName: users.name,
        type: loanEvents.type,
        data: loanEvents.data,
        createdAt: loanEvents.createdAt,
      })
      .from(loanEvents)
      .innerJoin(users, eq(users.id, loanEvents.actorId))
      .where(inArray(loanEvents.loanId, loanIds))
      .orderBy(desc(loanEvents.createdAt)),
  ]);

  const repaymentsByLoan = new Map<string, LoanRepayment[]>();
  for (const r of repRows) {
    const arr = repaymentsByLoan.get(r.loanId) ?? [];
    arr.push({
      id: r.id,
      loanId: r.loanId,
      amount: r.amount,
      date: r.date,
      method: r.method,
      reference: r.reference ?? null,
      proofKey: r.proofKey ?? null,
      note: r.note,
      enteredBy: r.enteredBy,
      status: r.status as "confirmed" | "pending" | "rejected",
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
    });
    repaymentsByLoan.set(r.loanId, arr);
  }

  const eventsByLoan = new Map<string, LoanEvent[]>();
  for (const e of evRows) {
    const arr = eventsByLoan.get(e.loanId) ?? [];
    arr.push(e);
    eventsByLoan.set(e.loanId, arr);
  }

  return { loanRows, repaymentsByLoan, eventsByLoan };
}

function formatLoanRow(
  row: typeof loans.$inferSelect,
  viewerUserId: string,
  repayments: LoanRepayment[],
  events: LoanEvent[],
): Loan {
  const confirmedRepaid = repayments.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
  const pendingRepaid = repayments.filter((r) => r.status === "pending").reduce((s, r) => s + r.amount, 0);
  const { remainingMinor } = computeLoanMetrics({
    principal: row.principal,
    repaidMinor: confirmedRepaid,
    forgivenMinor: row.forgivenMinor,
  });
  const viewerRole: "lender" | "borrower" = row.lenderUserId === viewerUserId ? "lender" : "borrower";
  const canConfirm = !row.confirmedByCounterparty && row.createdBy !== viewerUserId && row.status === "pending_confirm";
  return {
    id: row.id,
    lenderUserId: row.lenderUserId,
    borrowerUserId: row.borrowerUserId,
    lenderName: row.lenderName,
    borrowerName: row.borrowerName,
    lenderEmail: row.lenderEmail,
    borrowerEmail: row.borrowerEmail,
    createdBy: row.createdBy,
    currency: row.currency,
    principal: row.principal,
    repaidMinor: confirmedRepaid,
    pendingRepaidMinor: pendingRepaid,
    forgivenMinor: row.forgivenMinor,
    remainingMinor,
    tag: row.tag,
    note: row.note,
    date: row.date,
    dueDate: row.dueDate,
    confirmedByCounterparty: row.confirmedByCounterparty,
    status: row.status as LoanStatus,
    deleteRequestedBy: row.deleteRequestedBy ?? null,
    deleteRequestedAt: row.deleteRequestedAt ?? null,
    canConfirmDelete: Boolean(row.deleteRequestedBy && row.deleteRequestedBy !== viewerUserId),
    viewerRole,
    canConfirm,
    repayments,
    events,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function loadViewerFriendContext(viewerUserId: string) {
  const db = await getDb();
  const viewer = (await db.select().from(users).where(eq(users.id, viewerUserId)))[0];
  if (!viewer) throw new ApiError(401, "not_signed_in");

  const myMemberships = await db
    .select({ tripId: tripMembers.tripId })
    .from(tripMembers)
    .where(eq(tripMembers.userId, viewerUserId));
  const tripIds = [...new Set(myMemberships.map((m) => m.tripId))];

  let groups: GroupLedgerInput[] = [];
  const emailSet = new Set<string>();
  const memberRowsByTrip = new Map<string, Array<typeof tripMembers.$inferSelect>>();
  const userById = new Map<string, typeof users.$inferSelect>();

  if (tripIds.length > 0) {
    const [tripRows, allMembers, expRows, setRows, kittyRows] = await Promise.all([
      db.select().from(trips).where(and(inArray(trips.id, tripIds), isNull(trips.deletedAt))),
      db.select().from(tripMembers).where(inArray(tripMembers.tripId, tripIds)),
      db.select().from(expenses).where(and(inArray(expenses.tripId, tripIds), isNull(expenses.deletedAt))),
      db.select().from(settlements).where(and(inArray(settlements.tripId, tripIds), isNull(settlements.deletedAt))),
      db.select().from(kittyContributions).where(and(inArray(kittyContributions.tripId, tripIds), isNull(kittyContributions.deletedAt))),
    ]);

    const expIds = expRows.map((e) => e.id);
    const shareRows = expIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, expIds)) : [];

    const userIds = [...new Set(allMembers.map((m) => m.userId).filter((u): u is string => Boolean(u)))];
    if (userIds.length > 0) {
      const userRows = await db.select().from(users).where(inArray(users.id, userIds));
      for (const u of userRows) {
        userById.set(u.id, u);
        emailSet.add(u.email.toLowerCase());
      }
    }
    for (const m of allMembers) {
      if (m.email) emailSet.add(m.email.toLowerCase());
      const arr = memberRowsByTrip.get(m.tripId) ?? [];
      arr.push(m);
      memberRowsByTrip.set(m.tripId, arr);
    }

    const sharesByExp = new Map<string, Array<{ memberId: string; paid: number; owed: number }>>();
    for (const sh of shareRows) {
      const arr = sharesByExp.get(sh.expenseId) ?? [];
      arr.push({ memberId: sh.memberId, paid: sh.paid, owed: sh.owed });
      sharesByExp.set(sh.expenseId, arr);
    }

    groups = tripRows.map((t) => ({
      id: t.id,
      name: t.name,
      simplify: t.simplify,
      isDirect: Boolean(t.isDirect),
      members: (memberRowsByTrip.get(t.id) ?? []).map((m) => {
        const u = m.userId ? userById.get(m.userId) : undefined;
        return {
          id: m.id,
          userId: m.userId,
          email: u?.email ?? m.email,
          name: u?.name ?? m.name,
          avatar: u?.avatar ?? null,
          upiId: u?.upiId ?? null,
        };
      }),
      expenses: expRows
        .filter((e) => e.tripId === t.id)
        .map((e) => ({ currency: e.currency, shares: sharesByExp.get(e.id) ?? [] })),
      settlements: [
        ...setRows
          .filter((s) => s.tripId === t.id)
          .map((s) => ({ currency: s.currency, from: s.fromMember, to: s.toMember, amount: s.amount })),
        ...kittyRows
          .filter((k) => k.tripId === t.id && k.memberId !== k.holderMemberId)
          .map((k) =>
            k.kind === "deposit"
              ? { currency: k.currency, from: k.memberId, to: k.holderMemberId, amount: k.amount }
              : { currency: k.currency, from: k.holderMemberId, to: k.memberId, amount: k.amount },
          ),
      ],
    }));
  }

  const { loanRows, repaymentsByLoan, eventsByLoan } = await loadLoansForUser(viewerUserId, viewer.email);
  for (const l of loanRows) {
    if (l.lenderEmail) emailSet.add(l.lenderEmail.toLowerCase());
    if (l.borrowerEmail) emailSet.add(l.borrowerEmail.toLowerCase());
  }

  const emailToUserId = new Map<string, string>();
  if (emailSet.size > 0) {
    const matchedUsers = await db
      .select({ id: users.id, email: users.email, name: users.name, avatar: users.avatar, upiId: users.upiId })
      .from(users)
      .where(inArray(users.email, [...emailSet]));
    for (const u of matchedUsers) {
      emailToUserId.set(u.email.toLowerCase(), u.id);
      userById.set(u.id, { ...viewer, ...u } as typeof users.$inferSelect);
    }
  }

  const loanInputs: LoanLedgerInput[] = loanRows.map((l) => {
    const reps = repaymentsByLoan.get(l.id) ?? [];
    const confirmedRepaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
    return {
      id: l.id,
      lenderUserId: l.lenderUserId,
      borrowerUserId: l.borrowerUserId,
      lenderName: l.lenderName,
      borrowerName: l.borrowerName,
      lenderEmail: l.lenderEmail,
      borrowerEmail: l.borrowerEmail,
      currency: l.currency,
      principal: l.principal,
      repaidMinor: confirmedRepaid,
      forgivenMinor: l.forgivenMinor,
      note: l.note,
      dueDate: l.dueDate,
      confirmedByCounterparty: l.confirmedByCounterparty,
      status: l.status,
      tag: l.tag,
    };
  });

  const aggregated = aggregateFriendLedgers({
    viewerUserId,
    viewerEmail: viewer.email,
    groups,
    loans: loanInputs,
    emailToUserId,
  });

  // Enrich user profile metadata (avatar, upiId, name) if user registered
  for (const f of aggregated) {
    if (f.userId && userById.has(f.userId)) {
      const u = userById.get(f.userId)!;
      f.name = u.name;
      f.email = u.email;
      f.avatar = u.avatar ?? f.avatar;
      f.upiId = u.upiId ?? f.upiId;
    }
  }

  const [nudges, claims, contacts, friendReqFeed] = await Promise.all([
    db.select().from(nudgeLogs).where(eq(nudgeLogs.fromUserId, viewerUserId)).orderBy(desc(nudgeLogs.createdAt)),
    db.select().from(payClaims).where(eq(payClaims.toUserId, viewerUserId)).orderBy(desc(payClaims.createdAt)),
    db.select().from(userContacts).where(and(eq(userContacts.userId, viewerUserId), isNull(userContacts.deletedAt))),
    loadFriendRequestsFeed(db, viewerUserId),
  ]);

  const connectionByKey = new Map<
    string,
    {
      status: "connected" | "pending_outgoing" | "pending_incoming" | "declined" | "unlinked";
      requestId: string | null;
      inviteUrl: string | null;
    }
  >();
  const phoneByKey = new Map<string, string>();

  for (const r of friendReqFeed.outgoing) {
    const prev = connectionByKey.get(r.friendKey);
    if (!prev || r.status === "accepted" || (prev.status !== "connected" && r.status === "pending")) {
      connectionByKey.set(r.friendKey, {
        status: r.status === "accepted" ? "connected" : r.status === "pending" ? "pending_outgoing" : "declined",
        requestId: r.id,
        inviteUrl: r.inviteUrl,
      });
    }
    if (r.otherPhone && !phoneByKey.has(r.friendKey)) phoneByKey.set(r.friendKey, r.otherPhone);
  }
  for (const r of friendReqFeed.incoming) {
    const prev = connectionByKey.get(r.friendKey);
    if (!prev || r.status === "accepted" || (prev.status !== "connected" && r.status === "pending")) {
      connectionByKey.set(r.friendKey, {
        status: r.status === "accepted" ? "connected" : r.status === "pending" ? "pending_incoming" : "declined",
        requestId: r.id,
        inviteUrl: null,
      });
    }
  }

  if (contacts.length > 0) {
    const contactEmails = contacts.map((c) => c.email?.toLowerCase()).filter((e): e is string => Boolean(e));
    if (contactEmails.length > 0) {
      const matched = await db
        .select({ id: users.id, email: users.email, name: users.name, avatar: users.avatar, upiId: users.upiId })
        .from(users)
        .where(inArray(users.email, contactEmails));
      for (const u of matched) {
        emailToUserId.set(u.email.toLowerCase(), u.id);
        userById.set(u.id, { ...viewer, ...u } as typeof users.$inferSelect);
      }
    }
    const existingKeys = new Set(aggregated.map((f) => f.friendKey));
    for (const c of contacts) {
      const uid = c.email ? emailToUserId.get(c.email.toLowerCase()) ?? null : null;
      const key = canonicalFriendKey({ userId: uid, email: c.email, name: c.name }, emailToUserId);
      if (c.phone && !phoneByKey.has(key)) phoneByKey.set(key, c.phone);
      const conn = connectionByKey.get(key);
      if (key === `u:${viewerUserId}`) continue;
      if (existingKeys.has(key)) {
        const ex = aggregated.find((f) => f.friendKey === key);
        if (ex && conn?.status === "pending_outgoing") {
          ex.name = c.name;
        }
        continue;
      }
      existingKeys.add(key);
      const u = uid ? userById.get(uid) : undefined;
      aggregated.push({
        friendKey: key,
        name: conn?.status === "pending_outgoing" ? c.name : (c.name || u?.name || c.name),
        email: u?.email ?? c.email,
        userId: uid,
        avatar: conn?.status === "pending_outgoing" ? null : (u?.avatar ?? null),
        upiId: conn?.status === "pending_outgoing" ? null : (u?.upiId ?? null),
        nets: {},
        groupIds: [],
        groups: [],
        loans: [],
        confirmedLoanCount: 0,
        unconfirmedLoanCount: 0,
      });
    }
  }

  // Ensure every mutually connected friend (accepted request in either direction) appears even without contacts/history
  const existingKeysAfterContacts = new Set(aggregated.map((f) => f.friendKey));
  for (const r of [...friendReqFeed.incoming, ...friendReqFeed.outgoing]) {
    if (r.status !== "accepted") continue;
    if (r.friendKey === `u:${viewerUserId}` || existingKeysAfterContacts.has(r.friendKey)) continue;
    existingKeysAfterContacts.add(r.friendKey);
    aggregated.push({
      friendKey: r.friendKey,
      name: r.otherName,
      email: r.otherEmail,
      userId: r.otherUserId,
      avatar: r.otherAvatar,
      upiId: null,
      nets: {},
      groupIds: [],
      groups: [],
      loans: [],
      confirmedLoanCount: 0,
      unconfirmedLoanCount: 0,
    });
  }

  const lastNudgeByKey = new Map<string, number>();
  for (const n of nudges) {
    if (n.channel !== "remind_later" && !lastNudgeByKey.has(n.friendKey)) {
      lastNudgeByKey.set(n.friendKey, n.createdAt);
    }
  }

  const pendingClaimsByKey = new Map<string, PayClaim[]>();
  for (const c of claims) {
    if (c.status !== "pending") continue;
    const arr = pendingClaimsByKey.get(c.friendKey) ?? [];
    arr.push({
      id: c.id,
      fromUserId: c.fromUserId,
      fromName: c.fromName,
      toUserId: c.toUserId,
      friendKey: c.friendKey,
      currency: c.currency,
      amount: c.amount,
      method: c.method,
      claimType: (c.claimType as "pay" | "chillar_maaf") ?? "pay",
      reference: c.reference,
      note: c.note,
      proofKey: c.proofKey ?? null,
      status: c.status as "pending",
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
    });
    pendingClaimsByKey.set(c.friendKey, arr);
  }

  return {
    viewer,
    aggregated,
    groups,
    loanRows,
    repaymentsByLoan,
    eventsByLoan,
    lastNudgeByKey,
    pendingClaimsByKey,
    connectionByKey,
    phoneByKey,
    friendReqFeed,
    nudges,
    claims,
  };
}

export function mountFriendMoneyRoutes(app: Hono<ServiceEnv>) {
  // -------------------------------------------------------------------------
  // F1: Friend Ledger + Pay Links + Nudges
  // -------------------------------------------------------------------------
  app.get("/ledger/friends", async (c) => {
    const userId = requireUserId(c);
    const ctx = await loadViewerFriendContext(userId);
    const items: FriendLedgerItem[] = ctx.aggregated.map((f) => {
      const conn = ctx.connectionByKey.get(f.friendKey);
      return {
        friendKey: f.friendKey,
        name: f.name,
        email: f.email,
        phone: ctx.phoneByKey.get(f.friendKey) ?? null,
        userId: f.userId,
        avatar: f.avatar,
        upiId: f.upiId,
        nets: f.nets,
        groupCount: f.groupIds.length,
        confirmedLoanCount: f.confirmedLoanCount,
        unconfirmedLoanCount: f.unconfirmedLoanCount,
        lastNudgeAt: ctx.lastNudgeByKey.get(f.friendKey) ?? null,
        pendingClaimsCount: ctx.pendingClaimsByKey.get(f.friendKey)?.length ?? 0,
        connectionStatus: conn?.status ?? (f.userId ? "connected" : "unlinked"),
        requestId: conn?.requestId ?? null,
        inviteUrl: conn?.inviteUrl ?? null,
      };
    });

    items.sort((a, b) => {
      const aTotal = Object.values(a.nets).reduce((s, v) => s + Math.abs(v), 0);
      const bTotal = Object.values(b.nets).reduce((s, v) => s + Math.abs(v), 0);
      if (bTotal !== aTotal) return bTotal - aTotal;
      return a.name.localeCompare(b.name);
    });
    return c.json<FriendLedgerItem[]>(items);
  });

  app.get("/ledger/friends/:key", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("key"));
    const ctx = await loadViewerFriendContext(userId);
    const f = ctx.aggregated.find((item) => item.friendKey === key);
    if (!f) throw new ApiError(404, "not_found");

    const pendingClaims = ctx.pendingClaimsByKey.get(f.friendKey) ?? [];
    const conn = ctx.connectionByKey.get(f.friendKey);
    const detail: FriendDetail = {
      friendKey: f.friendKey,
      name: f.name,
      email: f.email,
      phone: ctx.phoneByKey.get(f.friendKey) ?? null,
      userId: f.userId,
      avatar: f.avatar,
      upiId: f.upiId,
      nets: f.nets,
      groupCount: f.groupIds.length,
      confirmedLoanCount: f.confirmedLoanCount,
      unconfirmedLoanCount: f.unconfirmedLoanCount,
      lastNudgeAt: ctx.lastNudgeByKey.get(f.friendKey) ?? null,
      pendingClaimsCount: pendingClaims.length,
      connectionStatus: conn?.status ?? (f.userId ? "connected" : "unlinked"),
      requestId: conn?.requestId ?? null,
      inviteUrl: conn?.inviteUrl ?? null,
      groups: f.groups,
      loans: f.loans.map((l) => ({
        ...l,
        status: l.status as LoanStatus,
      })),
      pendingClaims,
    };
    return c.json<FriendDetail>(detail);
  });

  app.post("/ledger/pay-links", async (c) => {
    const userId = requireUserId(c);
    const raw = await readBody(c, createPayLinkInputSchema);

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === raw.friendKey);
    if (!friend) throw new ApiError(404, "not_found");

    const rawToken = newId();
    const tokenHash = await sha256(rawToken);
    const now = Date.now();
    const days = raw.expiresInDays ?? 14;
    const expiresAt = now + days * DAY_MS;

    const db = await getDb();
    const opaqueTargetId = await toOpaqueTargetId("pay", friend.friendKey);
    const overrideAmountMinor = raw.amount ?? null;
    const existingActive = await db
      .select()
      .from(publicLinks)
      .where(
        and(
          eq(publicLinks.ownerId, userId),
          eq(publicLinks.kind, "pay"),
          eq(publicLinks.targetId, opaqueTargetId),
          isNull(publicLinks.revokedAt),
          isNull(publicLinks.lastAccessedAt),
        ),
      )
      .orderBy(desc(publicLinks.createdAt));

    for (const row of existingActive) {
      if (row.expiresAt < now) continue;
      const metaCur = typeof row.meta?.currency === "string" ? row.meta.currency : null;
      const metaAmt = typeof row.meta?.overrideAmountMinor === "number" ? row.meta.overrideAmountMinor : null;
      if (metaCur === raw.currency && metaAmt === overrideAmountMinor) {
        const reusedToken = await unsealShareToken(row.meta);
        if (reusedToken) {
          return c.json({ token: reusedToken, url: `/pay/${reusedToken}`, expiresAt: row.expiresAt }, 201);
        }
      }
    }

    const sealedToken = await sealShareToken(rawToken);
    await db
      .update(publicLinks)
      .set({ revokedAt: now })
      .where(
        and(
          eq(publicLinks.ownerId, userId),
          eq(publicLinks.kind, "pay"),
          eq(publicLinks.targetId, opaqueTargetId),
          isNull(publicLinks.revokedAt),
          isNull(publicLinks.lastAccessedAt),
        ),
      );
    await db.insert(publicLinks).values({
      tokenHash,
      kind: "pay",
      ownerId: userId,
      targetType: "friend",
      targetId: opaqueTargetId,
      meta: {
        currency: raw.currency,
        friendName: friend.name,
        friendKey: friend.friendKey,
        overrideAmountMinor,
        sealedToken,
      },
      expiresAt,
      revokedAt: null,
      createdAt: now,
      lastAccessedAt: null,
    });

    return c.json({ token: rawToken, url: `/pay/${rawToken}`, expiresAt }, 201);
  });

  app.post("/ledger/public-links/cleanup", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const now = Date.now();
    const rows = await db
      .select()
      .from(publicLinks)
      .where(and(eq(publicLinks.ownerId, userId), isNull(publicLinks.revokedAt)))
      .orderBy(desc(publicLinks.createdAt));

    const keptByTarget = new Map<string, string>();
    const toRevoke: string[] = [];
    for (const r of rows) {
      if (r.expiresAt < now) {
        toRevoke.push(r.tokenHash);
        continue;
      }
      const targetKey = `${r.kind}:${r.targetType}:${r.targetId}`;
      if (keptByTarget.has(targetKey)) {
        toRevoke.push(r.tokenHash);
      } else {
        keptByTarget.set(targetKey, r.tokenHash);
      }
    }

    if (toRevoke.length > 0) {
      await db.update(publicLinks).set({ revokedAt: now }).where(inArray(publicLinks.tokenHash, toRevoke));
    }

    return c.json({ ok: true, revokedCount: toRevoke.length });
  });

  app.get("/ledger/users/:targetUserId/qr-url", async (c) => {
    const viewerId = requireUserId(c);
    const targetUserId = c.req.param("targetUserId");
    const db = await getDb();
    const targetUser = (await db.select().from(users).where(eq(users.id, targetUserId)))[0];
    if (!targetUser || !targetUser.paymentQrKey) throw new ApiError(404, "not_found");

    if (viewerId !== targetUserId) {
      const [viewerTrips, targetTrips, sharedLoan] = await Promise.all([
        db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, viewerId)),
        db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, targetUserId)),
        db
          .select({ id: loans.id })
          .from(loans)
          .where(
            and(
              isNull(loans.deletedAt),
              or(
                and(eq(loans.lenderUserId, viewerId), eq(loans.borrowerUserId, targetUserId)),
                and(eq(loans.lenderUserId, targetUserId), eq(loans.borrowerUserId, viewerId)),
              ),
            ),
          )
          .limit(1),
      ]);
      const myTripIds = new Set(viewerTrips.map((r) => r.tripId));
      const sharesTrip = targetTrips.some((r) => myTripIds.has(r.tripId));
      if (!sharesTrip && sharedLoan.length === 0) {
        throw new ApiError(404, "not_found");
      }
    }

    const signed = await createSignedKeyUrl(targetUser.paymentQrKey);
    return c.json(signed);
  });

  app.get("/ledger/public-links", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const now = Date.now();
    const rows = await db
      .select()
      .from(publicLinks)
      .where(eq(publicLinks.ownerId, userId))
      .orderBy(desc(publicLinks.createdAt))
      .limit(100);

    const mapped = await Promise.all(
      rows.map(async (r) => {
        const kind = r.kind as PublicLinkSummary["kind"];
        const isActive = !r.revokedAt && r.expiresAt >= now;
        const rawToken = isActive ? await unsealShareToken(r.meta) : null;
        return {
          tokenId: r.tokenHash,
          kind,
          targetType: r.targetType,
          targetId: r.targetId,
          label:
            typeof r.meta?.title === "string"
              ? r.meta.title
              : typeof r.meta?.merchant === "string"
                ? r.meta.merchant
                : typeof r.meta?.friendName === "string"
                  ? r.meta.friendName
                  : typeof r.meta?.counterpartyName === "string"
                    ? r.meta.counterpartyName
                    : r.targetId,
          shareUrl: rawToken ? publicLinkPath(kind, rawToken) : null,
          expiresAt: r.expiresAt,
          revokedAt: r.revokedAt,
          createdAt: r.createdAt,
          lastAccessedAt: r.lastAccessedAt,
        } satisfies PublicLinkSummary;
      }),
    );

    return c.json<PublicLinkSummary[]>(mapped);
  });

  app.post("/ledger/public-links/:tokenId/revoke", async (c) => {
    const userId = requireUserId(c);
    const tokenId = c.req.param("tokenId");
    const db = await getDb();
    const row = (await db.select().from(publicLinks).where(and(eq(publicLinks.tokenHash, tokenId), eq(publicLinks.ownerId, userId))))[0];
    if (!row) throw new ApiError(404, "not_found");
    await db.update(publicLinks).set({ revokedAt: Date.now() }).where(eq(publicLinks.tokenHash, tokenId));
    return c.json({ ok: true });
  });

  app.post("/ledger/pay-claims/:id/confirm", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const claim = (await db.select().from(payClaims).where(eq(payClaims.id, id)))[0];
    if (!claim || claim.toUserId !== userId) throw new ApiError(404, "not_found");
    if (claim.status === "confirmed") {
      return c.json({ ok: true, id, status: "confirmed", settlementIds: claim.settlementIds ?? [] });
    }
    if (claim.status !== "pending") throw new ApiError(409, "claim_already_resolved");

    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === claim.friendKey);
    let remainingToApply = claim.amount;
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const createdSettlementIds: string[] = [];

    const isChillarMaaf = claim.claimType === "chillar_maaf";
    await db.transaction(async (tx) => {
      const claimed = await tx
        .update(payClaims)
        .set({
          status: "confirmed",
          resolvedAt: now,
          resolvedBy: userId,
        })
        .where(and(eq(payClaims.id, claim.id), eq(payClaims.status, "pending")))
        .returning();
      if (claimed.length === 0) {
        throw new ApiError(409, "claim_already_resolved");
      }

      // 1. Apply against matching group balances in this currency
      if (friend) {
        for (const g of friend.groups) {
          if (remainingToApply <= 0) break;
          if (g.currency !== claim.currency) continue;
          if (!isChillarMaaf && g.netMinor <= 0) continue;
          if (isChillarMaaf && g.netMinor === 0) continue;
          const friendOwesMe = g.netMinor > 0;
          const apply = Math.min(remainingToApply, Math.abs(g.netMinor));
          const sid = newId();
          const actId = newId();
          await tx.insert(settlements).values({
            id: sid,
            tripId: g.tripId,
            currency: claim.currency,
            fromMember: friendOwesMe ? g.friendMemberId : g.myMemberId,
            toMember: friendOwesMe ? g.myMemberId : g.friendMemberId,
            amount: apply,
            date: today,
            method: claim.method,
            note: isChillarMaaf
              ? "Chillar Maaf (mutual waive)"
              : claim.note
                ? `Pay link (${claim.note})`
                : "Confirmed via Pay Link",
            createdBy: userId,
            createdAt: now,
          });
          await tx.insert(activity).values({
            id: actId,
            tripId: g.tripId,
            actorId: userId,
            type: "payment_added",
            data: {
              paymentId: sid,
              amount: apply,
              currency: claim.currency,
              fromName: friendOwesMe ? friend.name : ctx.viewer.name,
              fromUserId: friendOwesMe ? friend.userId : userId,
              toName: friendOwesMe ? ctx.viewer.name : friend.name,
              toUserId: friendOwesMe ? userId : friend.userId,
            },
            createdAt: now,
          });
          createdSettlementIds.push(sid);
          remainingToApply -= apply;
        }

        // 2. Apply any remainder against confirmed Udhaar loans
        for (const l of friend.loans) {
          if (remainingToApply <= 0) break;
          if (!l.confirmed || l.currency !== claim.currency) continue;
          if (!isChillarMaaf && l.netMinor <= 0) continue;
          if (isChillarMaaf && l.netMinor === 0) continue;
          const apply = Math.min(remainingToApply, Math.abs(l.netMinor));
          if (isChillarMaaf) {
            const curLoan = (await tx.select().from(loans).where(eq(loans.id, l.loanId)))[0];
            if (curLoan) {
              const newForgiven = curLoan.forgivenMinor + apply;
              const fullyCleared = apply >= Math.abs(l.netMinor);
              await tx
                .update(loans)
                .set({
                  forgivenMinor: newForgiven,
                  status: fullyCleared ? "forgiven" : curLoan.status,
                  updatedAt: now,
                })
                .where(eq(loans.id, l.loanId));
              await tx.insert(loanEvents).values({
                id: newId(),
                loanId: l.loanId,
                actorId: userId,
                type: "loan_forgiven",
                data: { forgivenMinor: apply, via: "chillar_maaf" },
                createdAt: now,
              });
              createdSettlementIds.push(l.loanId);
              remainingToApply -= apply;
            }
            continue;
          }
          const repId = newId();
          await tx.insert(loanRepayments).values({
            id: repId,
            loanId: l.loanId,
            amount: apply,
            date: today,
            method: claim.method,
            note: claim.note ? `Pay link (${claim.note})` : "Confirmed via Pay Link",
            enteredBy: userId,
            status: "confirmed",
            createdAt: now,
            resolvedAt: now,
          });
          await tx.insert(loanEvents).values({
            id: newId(),
            loanId: l.loanId,
            actorId: userId,
            type: "repayment_confirmed",
            data: { repaymentId: repId, amount: apply, via: "pay_link" },
            createdAt: now,
          });
          if (apply >= Math.abs(l.netMinor)) {
            await tx.update(loans).set({ status: "settled", updatedAt: now }).where(eq(loans.id, l.loanId));
          }
          createdSettlementIds.push(repId);
          remainingToApply -= apply;
        }
      }

      await tx
        .update(payClaims)
        .set({ settlementIds: createdSettlementIds })
        .where(eq(payClaims.id, claim.id));
    });

    const syncUsers = [claim.toUserId, ...(claim.fromUserId ? [claim.fromUserId] : [])];
    publishSyncEvent(syncUsers, { kind: "today", resourceId: claim.id, action: "pay_claim_confirmed" });
    publishSyncEvent(syncUsers, { kind: "friend", resourceId: claim.friendKey, action: "pay_claim_confirmed" });
    if (claim.fromUserId) {
      void notifyUsersDirect({
        recipientUserIds: [claim.fromUserId],
        channel: "payment",
        title: `Payment confirmed · ${formatMoney(claim.amount, claim.currency, "en")}`,
        body: `${ctx.viewer.name} confirmed receiving ${formatMoney(claim.amount, claim.currency, "en")}.`,
        url: `/friends`,
      });
    }

    return c.json({
      ok: true,
      id: claim.id,
      status: "confirmed",
      settlementIds: createdSettlementIds,
      appliedMinor: claim.amount - remainingToApply,
      unappliedMinor: remainingToApply,
    });
  });

  app.post("/ledger/pay-claims/:id/reject", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const claim = (await db.select().from(payClaims).where(eq(payClaims.id, id)))[0];
    if (!claim || claim.toUserId !== userId) throw new ApiError(404, "not_found");
    if (claim.status !== "pending") throw new ApiError(409, "claim_already_resolved");
    await db
      .update(payClaims)
      .set({ status: "rejected", resolvedAt: Date.now(), resolvedBy: userId })
      .where(eq(payClaims.id, id));
    const syncUsers = [claim.toUserId, ...(claim.fromUserId ? [claim.fromUserId] : [])];
    publishSyncEvent(syncUsers, { kind: "today", resourceId: claim.id, action: "pay_claim_rejected" });
    publishSyncEvent(syncUsers, { kind: "friend", resourceId: claim.friendKey, action: "pay_claim_rejected" });
    if (claim.fromUserId) {
      const [viewer] = await db.select().from(users).where(eq(users.id, userId));
      void notifyUsersDirect({
        recipientUserIds: [claim.fromUserId],
        channel: "payment",
        title: `Payment declined · ${formatMoney(claim.amount, claim.currency, "en")}`,
        body: `${viewer?.name ?? "Recipient"} marked your ${formatMoney(claim.amount, claim.currency, "en")} claim as not received.`,
        url: `/friends`,
      });
    }
    return c.json({ ok: true, id, status: "rejected" });
  });

  app.post("/ledger/nudges", async (c) => {
    const userId = requireUserId(c);
    const raw = await readBody(c, nudgeLogInputSchema);
    const db = await getDb();
    const now = Date.now();
    const id = newId();
    const remindAfter =
      raw.channel === "remind_later"
        ? now + (raw.remindLaterHours ?? 24) * 60 * 60 * 1000
        : null;

    await db.insert(nudgeLogs).values({
      id,
      fromUserId: userId,
      friendKey: raw.friendKey,
      scenario: raw.scenario,
      tone: raw.tone,
      lang: raw.lang,
      channel: raw.channel,
      currency: raw.currency ?? null,
      amount: raw.amount ?? null,
      remindAfter,
      createdAt: now,
    });

    return c.json({ ok: true, id, createdAt: now, remindAfter }, 201);
  });

  // -------------------------------------------------------------------------
  // F2: Udhaar Book (1-to-1 Loans)
  // -------------------------------------------------------------------------
  app.get("/ledger/loans", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows, repaymentsByLoan, eventsByLoan } = await loadLoansForUser(userId, viewer.email);
    return c.json<Loan[]>(
      loanRows.map((r) => formatLoanRow(r, userId, repaymentsByLoan.get(r.id) ?? [], eventsByLoan.get(r.id) ?? [])),
    );
  });

  app.get("/ledger/loans/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows, repaymentsByLoan, eventsByLoan } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    return c.json<Loan>(formatLoanRow(row, userId, repaymentsByLoan.get(row.id) ?? [], eventsByLoan.get(row.id) ?? []));
  });

  app.post("/ledger/loans", async (c) => {
    const userId = requireUserId(c);
    const raw = await readBody(c, loanInputSchema);

    const result = await runWithIdempotency(raw.idempotencyKey, userId, "loan_create", async () => {
      const db = await getDb();
      const actor = (await db.select().from(users).where(eq(users.id, userId)))[0];
      if (!actor) throw new ApiError(401, "not_signed_in");

      let cpEmail = raw.counterpartyEmail?.trim().toLowerCase() ?? null;
      let cpUserId = raw.counterpartyUserId ?? null;
      let cpName = raw.counterpartyName.trim();
      if (!cpUserId && cpEmail) {
        const matched = (await db.select().from(users).where(eq(users.email, cpEmail)))[0];
        if (matched) {
          cpUserId = matched.id;
          cpName = matched.name;
        }
      } else if (cpUserId) {
        const matched = (await db.select().from(users).where(eq(users.id, cpUserId)))[0];
        if (matched) {
          cpName = matched.name;
          if (!cpEmail && matched.email) cpEmail = matched.email.trim().toLowerCase();
        }
      }

      if (cpUserId === userId) throw new ApiError(400, "cannot_loan_to_self");

      const now = Date.now();
      const id = newId();
      const confirmToken = newId();
      const confirmTokenHash = await sha256(confirmToken);

      const isLent = raw.direction === "lent";
      const lenderUserId = isLent ? userId : cpUserId;
      const borrowerUserId = isLent ? cpUserId : userId;
      const lenderName = isLent ? actor.name : cpName;
      const borrowerName = isLent ? cpName : actor.name;
      const lenderEmail = isLent ? actor.email : cpEmail;
      const borrowerEmail = isLent ? cpEmail : actor.email;

      const sealedConfirmToken = await sealShareToken(confirmToken);
      await db.transaction(async (tx) => {
        await tx.insert(loans).values({
          id,
          lenderUserId,
          borrowerUserId,
          lenderName,
          borrowerName,
          lenderEmail,
          borrowerEmail,
          createdBy: userId,
          currency: raw.currency,
          principal: raw.principal,
          forgivenMinor: 0,
          note: raw.note ?? null,
          date: raw.date,
          dueDate: raw.dueDate ?? null,
          confirmedByCounterparty: false,
          status: "pending_confirm",
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: id,
          actorId: userId,
          type: "loan_created",
          data: {
            direction: raw.direction,
            principal: raw.principal,
            currency: raw.currency,
            counterpartyName: cpName,
          },
          createdAt: now,
        });
        await tx.insert(publicLinks).values({
          tokenHash: confirmTokenHash,
          kind: "loan",
          ownerId: userId,
          targetType: "loan",
          targetId: id,
          meta: { counterpartyName: cpName, currency: raw.currency, sealedToken: sealedConfirmToken },
          expiresAt: now + 30 * DAY_MS,
          revokedAt: null,
          createdAt: now,
          lastAccessedAt: null,
        });
      });

      let emailSent = false;
      if (cpEmail) {
        const dispatched = await sendLoanConfirmEmail({
          senderUserId: userId,
          senderName: actor.name,
          recipientEmail: cpEmail,
          recipientName: cpName,
          direction: raw.direction,
          amountMinor: raw.principal,
          currency: raw.currency,
          confirmPath: `/loan/${confirmToken}`,
          note: raw.note ?? null,
          lang: actor.lang === "hi" ? "hi" : "en",
        });
        emailSent = dispatched.emailSent;
      }

      if (cpUserId) {
        void notifyUsersDirect({
          recipientUserIds: [cpUserId],
          channel: "payment",
          title: "New Udhaar to confirm",
          body: `${actor.name} logged ${formatMoney(raw.principal, raw.currency, "en")} Udhaar (${isLent ? "you owe them" : "they owe you"}). Open Hisab to confirm.`,
          url: `/loans/${id}`,
          skipEmail: Boolean(cpEmail),
        });
        publishSyncEvent([cpUserId], { kind: "today", resourceId: id, action: "loan_created" });
        publishSyncEvent([cpUserId], { kind: "friend", resourceId: id, action: "loan_created" });
      }
      publishSyncEvent([userId], { kind: "today", resourceId: id, action: "loan_created" });
      publishSyncEvent([userId], { kind: "friend", resourceId: id, action: "loan_created" });

      return { status: 201, body: { id, confirmToken, confirmUrl: `/loan/${confirmToken}`, emailSent } };
    });

    return c.json(result.body, result.status as 201);
  });

  app.post("/ledger/loans/:id/resend", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows, eventsByLoan } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    if (row.createdBy !== userId) throw new ApiError(403, "forbidden");
    if (row.confirmedByCounterparty) throw new ApiError(409, "already_confirmed");

    const isLent = row.lenderUserId === userId;
    const cpUserId = isLent ? row.borrowerUserId : row.lenderUserId;
    let cpEmail = (isLent ? row.borrowerEmail : row.lenderEmail)?.trim().toLowerCase() ?? null;
    let cpName = isLent ? row.borrowerName : row.lenderName;
    if (!cpEmail && cpUserId) {
      const matched = (await db.select().from(users).where(eq(users.id, cpUserId)))[0];
      if (matched) {
        cpEmail = matched.email.trim().toLowerCase();
        cpName = matched.name;
      }
    }
    if (!cpEmail) throw new ApiError(400, "counterparty_email_missing");

    const now = Date.now();
    const existingEvents = eventsByLoan.get(row.id) ?? [];
    const lastResent = existingEvents.find((ev) => ev.type === "confirm_resent");
    if (lastResent && now - lastResent.createdAt < 30_000) {
      throw new ApiError(429, "resend_cooldown");
    }

    const linkRows = await db
      .select()
      .from(publicLinks)
      .where(and(eq(publicLinks.kind, "loan"), eq(publicLinks.targetType, "loan"), eq(publicLinks.targetId, row.id), isNull(publicLinks.revokedAt)))
      .orderBy(desc(publicLinks.createdAt));
    let rawToken: string | null = null;
    const latestMeta = linkRows[0]?.meta as { sealedToken?: string } | null | undefined;
    if (latestMeta?.sealedToken) {
      rawToken = await unsealShareToken({ sealedToken: latestMeta.sealedToken });
    }
    if (!rawToken) {
      rawToken = newId();
      const tokenHash = await sha256(rawToken);
      const sealedToken = await sealShareToken(rawToken);
      await db.insert(publicLinks).values({
        tokenHash,
        kind: "loan",
        ownerId: userId,
        targetType: "loan",
        targetId: row.id,
        meta: { counterpartyName: cpName, currency: row.currency, sealedToken },
        expiresAt: now + 30 * DAY_MS,
        revokedAt: null,
        createdAt: now,
        lastAccessedAt: null,
      });
    }

    const confirmPath = `/loan/${rawToken}`;
    const dispatched = await sendLoanConfirmEmail({
      senderUserId: userId,
      senderName: viewer.name,
      recipientEmail: cpEmail,
      recipientName: cpName,
      direction: isLent ? "lent" : "borrowed",
      amountMinor: row.principal,
      currency: row.currency,
      confirmPath,
      note: row.note ?? null,
      lang: viewer.lang === "hi" ? "hi" : "en",
    });

    await db.insert(loanEvents).values({
      id: newId(),
      loanId: row.id,
      actorId: userId,
      type: "confirm_resent",
      data: { email: cpEmail, emailSent: dispatched.emailSent },
      createdAt: now,
    });

    if (cpUserId) {
      void notifyUsersDirect({
        recipientUserIds: [cpUserId],
        channel: "payment",
        title: "Reminder: Udhaar awaiting confirmation",
        body: `${viewer.name} reminded you to confirm ${formatMoney(row.principal, row.currency, "en")} Udhaar.`,
        url: `/loans/${row.id}`,
        skipEmail: true,
      });
    }

    return c.json({ ok: true, emailSent: dispatched.emailSent, confirmUrl: confirmPath });
  });

  app.post("/ledger/loans/:id/confirm", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    if (row.createdBy === userId) throw new ApiError(403, "creator_cannot_self_confirm");

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({ confirmedByCounterparty: true, status: "active", updatedAt: now })
        .where(eq(loans.id, id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_confirmed",
        data: {},
        createdAt: now,
      });
    });
    void notifyUsersDirect({
      recipientUserIds: [row.createdBy],
      title: "Udhaar confirmed",
      body: `${viewer.name} confirmed the ${formatMoney(row.principal, row.currency, "en")} Udhaar.`,
    });
    publishSyncEvent(
      [userId, row.lenderUserId, row.borrowerUserId].filter((u): u is string => Boolean(u)),
      { kind: "friend", resourceId: id, action: "FRIEND_BALANCE_UPDATED" },
    );
    return c.json({ ok: true, status: "active" });
  });

  app.post("/ledger/loans/:id/reject", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    if (row.createdBy === userId) throw new ApiError(403, "creator_cannot_self_confirm");

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({ confirmedByCounterparty: false, status: "rejected", updatedAt: now })
        .where(eq(loans.id, id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_rejected",
        data: {},
        createdAt: now,
      });
    });
    return c.json({ ok: true, status: "rejected" });
  });

  app.put("/ledger/loans/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readBody(c, loanUpdateSchema);

    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    if (body.principal !== undefined && row.confirmedByCounterparty) {
      throw new ApiError(400, "cannot_edit_principal_after_confirm");
    }

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({
          note: body.note !== undefined ? body.note : row.note,
          dueDate: body.dueDate !== undefined ? body.dueDate : row.dueDate,
          principal: body.principal !== undefined ? body.principal : row.principal,
          updatedAt: now,
        })
        .where(eq(loans.id, id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_updated",
        data: { ...body },
        createdAt: now,
      });
    });
    return c.json({ ok: true });
  });

  app.post("/ledger/loans/:id/repayments", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const raw = await readBody(c, repaymentInputSchema);

    const result = await runWithIdempotency(raw.idempotencyKey, userId, `loan_repay_${id}`, async () => {
      const db = await getDb();
      const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
      if (!viewer) throw new ApiError(401, "not_signed_in");
      const { loanRows } = await loadLoansForUser(userId, viewer.email);
      const row = loanRows.find((r) => r.id === id);
      if (!row) throw new ApiError(404, "not_found");
      if (!row.confirmedByCounterparty || row.status === "pending_confirm" || row.status === "rejected") {
        throw new ApiError(400, "loan_not_confirmed");
      }

      const viewerIsLender = row.lenderUserId === userId;
      const repStatus = viewerIsLender ? "confirmed" : "pending";
      const validProofKey = await assertOwnedReceiptKey(raw.proofKey, userId);
      const repId = newId();
      const now = Date.now();
      let nextLoanStatus: LoanStatus = row.status as LoanStatus;

      await db.transaction(async (tx) => {
        const freshRow = (await tx.select().from(loans).where(and(eq(loans.id, id), isNull(loans.deletedAt))))[0];
        if (!freshRow) throw new ApiError(404, "not_found");
        const reps = await tx.select().from(loanRepayments).where(eq(loanRepayments.loanId, id));
        const confirmedRepaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
        const { remainingMinor } = computeLoanMetrics({
          principal: freshRow.principal,
          repaidMinor: confirmedRepaid,
          forgivenMinor: freshRow.forgivenMinor,
        });
        if (raw.amount > remainingMinor) throw new ApiError(400, "overpayment_not_allowed");
        const newRemaining = viewerIsLender ? remainingMinor - raw.amount : remainingMinor;
        nextLoanStatus = newRemaining === 0 ? "settled" : (freshRow.status as LoanStatus);

        await tx.insert(loanRepayments).values({
          id: repId,
          loanId: id,
          amount: raw.amount,
          date: raw.date,
          method: raw.method ?? "upi",
          reference: raw.reference?.trim() || null,
          proofKey: validProofKey,
          note: raw.note ?? null,
          enteredBy: userId,
          status: repStatus,
          createdAt: now,
          resolvedAt: viewerIsLender ? now : null,
        });
        if (viewerIsLender) {
          await tx.update(loans).set({ status: nextLoanStatus, updatedAt: now }).where(eq(loans.id, id));
        }
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: id,
          actorId: userId,
          type: viewerIsLender ? "repayment_confirmed" : "repayment_submitted",
          data: { repaymentId: repId, amount: raw.amount, method: raw.method ?? "upi" },
          createdAt: now,
        });
      });

      const targetNotifyUserId = viewerIsLender ? row.borrowerUserId : row.lenderUserId;
      if (targetNotifyUserId) {
        void notifyUsersDirect({
          recipientUserIds: [targetNotifyUserId],
          title: viewerIsLender ? "Udhaar repayment recorded" : "Confirm Udhaar repayment",
          body: viewerIsLender
            ? `${viewer.name} recorded ${formatMoney(raw.amount, row.currency, "en")} repayment.`
            : `${viewer.name} logged ${formatMoney(raw.amount, row.currency, "en")} repayment. Open Hisab to confirm receipt.`,
        });
      }
      publishSyncEvent(
        [userId, row.lenderUserId, row.borrowerUserId].filter((u): u is string => Boolean(u)),
        { kind: "friend", resourceId: id, action: "FRIEND_BALANCE_UPDATED" },
      );

      return { status: 201, body: { id: repId, status: repStatus, loanStatus: nextLoanStatus } };
    });

    return c.json(result.body, result.status as 201);
  });

  app.post("/ledger/repayments/:id/confirm", async (c) => {
    const userId = requireUserId(c);
    const repId = c.req.param("id");
    const db = await getDb();
    const rep = (await db.select().from(loanRepayments).where(eq(loanRepayments.id, repId)))[0];
    if (!rep) throw new ApiError(404, "not_found");
    const row = (await db.select().from(loans).where(and(eq(loans.id, rep.loanId), isNull(loans.deletedAt))))[0];
    if (!row || row.lenderUserId !== userId) throw new ApiError(404, "not_found");
    if (rep.status === "confirmed") return c.json({ ok: true, status: "confirmed" });
    if (rep.status !== "pending") throw new ApiError(409, "already_resolved");

    const now = Date.now();
    let nextStatus: LoanStatus = "active";
    await db.transaction(async (tx) => {
      const claimed = await tx
        .update(loanRepayments)
        .set({ status: "confirmed", resolvedAt: now })
        .where(and(eq(loanRepayments.id, repId), eq(loanRepayments.status, "pending")))
        .returning();
      if (claimed.length === 0) throw new ApiError(409, "already_resolved");

      const allReps = await tx.select().from(loanRepayments).where(eq(loanRepayments.loanId, row.id));
      const confirmedExcludingThis = allReps
        .filter((r) => r.status === "confirmed" && r.id !== repId)
        .reduce((s, r) => s + r.amount, 0);
      const { remainingMinor } = computeLoanMetrics({
        principal: row.principal,
        repaidMinor: confirmedExcludingThis,
        forgivenMinor: row.forgivenMinor,
      });
      if (rep.amount > remainingMinor) throw new ApiError(400, "overpayment_not_allowed");

      nextStatus = remainingMinor - rep.amount === 0 ? "settled" : "active";
      await tx.update(loans).set({ status: nextStatus, updatedAt: now }).where(eq(loans.id, row.id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: row.id,
        actorId: userId,
        type: "repayment_confirmed",
        data: { repaymentId: repId, amount: rep.amount },
        createdAt: now,
      });
    });

    if (row.borrowerUserId) {
      void notifyUsersDirect({
        recipientUserIds: [row.borrowerUserId],
        title: "Udhaar repayment confirmed",
        body: `Your ${formatMoney(rep.amount, row.currency, "en")} repayment was confirmed.`,
      });
    }
    publishSyncEvent(
      [userId, row.lenderUserId, row.borrowerUserId].filter((u): u is string => Boolean(u)),
      { kind: "friend", resourceId: row.id, action: "FRIEND_BALANCE_UPDATED" },
    );

    return c.json({ ok: true, status: "confirmed", loanStatus: nextStatus });
  });

  app.post("/ledger/repayments/:id/reject", async (c) => {
    const userId = requireUserId(c);
    const repId = c.req.param("id");
    const db = await getDb();
    const rep = (await db.select().from(loanRepayments).where(eq(loanRepayments.id, repId)))[0];
    if (!rep) throw new ApiError(404, "not_found");
    const row = (await db.select().from(loans).where(and(eq(loans.id, rep.loanId), isNull(loans.deletedAt))))[0];
    if (!row || row.lenderUserId !== userId) throw new ApiError(404, "not_found");
    if (rep.status !== "pending") throw new ApiError(409, "already_resolved");

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.update(loanRepayments).set({ status: "rejected", resolvedAt: now }).where(eq(loanRepayments.id, repId));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: row.id,
        actorId: userId,
        type: "repayment_rejected",
        data: { repaymentId: repId, amount: rep.amount },
        createdAt: now,
      });
    });

    return c.json({ ok: true, status: "rejected" });
  });

  app.post("/ledger/loans/:id/forgive", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const now = Date.now();
    const outcome = await db.transaction(async (tx) => {
      const row = (await tx.select().from(loans).where(and(eq(loans.id, id), isNull(loans.deletedAt))))[0];
      if (!row || row.lenderUserId !== userId) throw new ApiError(404, "not_found");
      if (!row.confirmedByCounterparty) throw new ApiError(400, "loan_not_confirmed");

      const allReps = await tx.select().from(loanRepayments).where(eq(loanRepayments.loanId, id));
      const confirmedRepaid = allReps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
      const { remainingMinor } = computeLoanMetrics({
        principal: row.principal,
        repaidMinor: confirmedRepaid,
        forgivenMinor: row.forgivenMinor,
      });
      if (remainingMinor === 0) return { ok: true, status: row.status, forgivenMinor: 0 };

      await tx
        .update(loans)
        .set({ forgivenMinor: row.forgivenMinor + remainingMinor, status: "forgiven", updatedAt: now })
        .where(eq(loans.id, id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_forgiven",
        data: { forgivenMinor: remainingMinor, currency: row.currency },
        createdAt: now,
      });
      return { ok: true, forgivenMinor: remainingMinor, status: "forgiven" as const };
    });

    return c.json(outcome);
  });

  app.post("/ledger/loans/:id/share-link", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");

    const rawBody = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const rotate = Boolean(rawBody && rawBody.rotate === true);
    const now = Date.now();
    const counterpartyName = row.lenderUserId === userId ? row.borrowerName : row.lenderName;

    const link = await ensureCanonicalPublicLink({
      db,
      ownerId: userId,
      kind: "loan",
      targetType: "loan",
      targetId: row.id,
      expiresAt: now + 30 * DAY_MS,
      meta: { counterpartyName, currency: row.currency },
      rotate,
    });

    return c.json({ token: link.token, url: link.url }, 201);
  });

  app.delete("/ledger/loans/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows, repaymentsByLoan } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");

    const now = Date.now();
    // Unconfirmed / declined drafts can only be deleted by the creator who entered them.
    if (!row.confirmedByCounterparty || row.status === "rejected") {
      if (row.createdBy !== userId) {
        throw new ApiError(403, "only_creator_can_delete_draft");
      }
      await db.transaction(async (tx) => {
        await tx.update(loans).set({ deletedAt: now, updatedAt: now }).where(eq(loans.id, id));
        await tx
          .update(loanRepayments)
          .set({ status: "cancelled", resolvedAt: now })
          .where(and(eq(loanRepayments.loanId, id), eq(loanRepayments.status, "pending")));
        await tx
          .update(publicLinks)
          .set({ revokedAt: now })
          .where(and(eq(publicLinks.kind, "loan"), eq(publicLinks.targetType, "loan"), eq(publicLinks.targetId, id), isNull(publicLinks.revokedAt)));
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: id,
          actorId: userId,
          type: "loan_deleted",
          data: {},
          createdAt: now,
        });
      });
      return c.json({ ok: true, pendingMutualDelete: false, canUndoUntil: now + UNDO_WINDOW_MS });
    }

    const reps = repaymentsByLoan.get(row.id) ?? [];
    const confirmedRepaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
    const { remainingMinor } = computeLoanMetrics({
      principal: row.principal,
      repaidMinor: confirmedRepaid,
      forgivenMinor: row.forgivenMinor,
    });

    // Already settled or forgiven Udhaar (₹0 remaining) can be archived/deleted safely with 7-day undo.
    if (remainingMinor === 0) {
      await db.transaction(async (tx) => {
        await tx.update(loans).set({ deletedAt: now, updatedAt: now }).where(eq(loans.id, id));
        await tx
          .update(loanRepayments)
          .set({ status: "cancelled", resolvedAt: now })
          .where(and(eq(loanRepayments.loanId, id), eq(loanRepayments.status, "pending")));
        await tx
          .update(publicLinks)
          .set({ revokedAt: now })
          .where(and(eq(publicLinks.kind, "loan"), eq(publicLinks.targetType, "loan"), eq(publicLinks.targetId, id), isNull(publicLinks.revokedAt)));
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: id,
          actorId: userId,
          type: "loan_deleted",
          data: { remainingMinor: 0 },
          createdAt: now,
        });
      });
      return c.json({ ok: true, pendingMutualDelete: false, canUndoUntil: now + UNDO_WINDOW_MS });
    }

    // Confirmed Udhaar with remaining balance and both parties known MUST have mutual confirmation.
    const hasCounterpartyAccountOrEmail =
      Boolean(row.lenderUserId && row.borrowerUserId && row.lenderUserId !== row.borrowerUserId) ||
      Boolean(row.lenderEmail && row.borrowerEmail && row.lenderEmail.toLowerCase() !== row.borrowerEmail.toLowerCase());

    if (hasCounterpartyAccountOrEmail || row.createdBy !== userId) {
      if (row.deleteRequestedBy === userId) {
        throw new ApiError(409, "delete_already_requested");
      }
      if (row.deleteRequestedBy && row.deleteRequestedBy !== userId) {
        await db.transaction(async (tx) => {
          await tx
            .update(loans)
            .set({ deletedAt: now, deleteRequestedBy: null, deleteRequestedAt: null, updatedAt: now })
            .where(eq(loans.id, id));
          await tx
            .update(loanRepayments)
            .set({ status: "cancelled", resolvedAt: now })
            .where(and(eq(loanRepayments.loanId, id), eq(loanRepayments.status, "pending")));
          await tx
            .update(publicLinks)
            .set({ revokedAt: now })
            .where(and(eq(publicLinks.kind, "loan"), eq(publicLinks.targetType, "loan"), eq(publicLinks.targetId, id), isNull(publicLinks.revokedAt)));
          await tx.insert(loanEvents).values({
            id: newId(),
            loanId: id,
            actorId: userId,
            type: "loan_deleted_mutual",
            data: { requestedBy: row.deleteRequestedBy, confirmedBy: userId },
            createdAt: now,
          });
        });
        return c.json({ ok: true, pendingMutualDelete: false });
      }

      await db.transaction(async (tx) => {
        await tx
          .update(loans)
          .set({ deleteRequestedBy: userId, deleteRequestedAt: now, updatedAt: now })
          .where(eq(loans.id, id));
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: id,
          actorId: userId,
          type: "delete_requested",
          data: {},
          createdAt: now,
        });
      });
      const otherUid = row.lenderUserId === userId ? row.borrowerUserId : row.lenderUserId;
      if (otherUid) {
        void notifyUsersDirect({
          recipientUserIds: [otherUid],
          title: "Udhaar deletion request",
          body: `${viewer.name} requested to delete ${formatMoney(row.principal, row.currency, "en")} Udhaar. Open Hisab to Agree or Keep Active.`,
        });
      }
      return c.json({ ok: true, pendingMutualDelete: true, deleteRequestedBy: userId });
    }

    // Single-party offline record with no counterparty account/email (creator owns the record)
    await db.transaction(async (tx) => {
      await tx.update(loans).set({ deletedAt: now, updatedAt: now }).where(eq(loans.id, id));
      await tx
        .update(loanRepayments)
        .set({ status: "cancelled", resolvedAt: now })
        .where(and(eq(loanRepayments.loanId, id), eq(loanRepayments.status, "pending")));
      await tx
        .update(publicLinks)
        .set({ revokedAt: now })
        .where(and(eq(publicLinks.kind, "loan"), eq(publicLinks.targetType, "loan"), eq(publicLinks.targetId, id), isNull(publicLinks.revokedAt)));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_deleted",
        data: {},
        createdAt: now,
      });
    });
    return c.json({ ok: true, pendingMutualDelete: false, canUndoUntil: now + UNDO_WINDOW_MS });
  });

  app.post("/ledger/loans/:id/confirm-delete", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    if (!row.deleteRequestedBy) throw new ApiError(400, "no_delete_request");
    if (row.deleteRequestedBy === userId) throw new ApiError(403, "cannot_self_confirm_delete");

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({ deletedAt: now, deleteRequestedBy: null, deleteRequestedAt: null, updatedAt: now })
        .where(eq(loans.id, id));
      await tx
        .update(loanRepayments)
        .set({ status: "cancelled", resolvedAt: now })
        .where(and(eq(loanRepayments.loanId, id), eq(loanRepayments.status, "pending")));
      await tx
        .update(publicLinks)
        .set({ revokedAt: now })
        .where(and(eq(publicLinks.kind, "loan"), eq(publicLinks.targetType, "loan"), eq(publicLinks.targetId, id), isNull(publicLinks.revokedAt)));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_deleted_mutual",
        data: { requestedBy: row.deleteRequestedBy, confirmedBy: userId },
        createdAt: now,
      });
    });
    return c.json({ ok: true, status: "deleted" });
  });

  app.post("/ledger/loans/:id/cancel-delete", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const { loanRows } = await loadLoansForUser(userId, viewer.email);
    const row = loanRows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "not_found");
    if (!row.deleteRequestedBy) return c.json({ ok: true, status: row.status });

    const now = Date.now();
    const evType = row.deleteRequestedBy === userId ? "delete_cancelled" : "delete_rejected";
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({ deleteRequestedBy: null, deleteRequestedAt: null, updatedAt: now })
        .where(eq(loans.id, id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: evType,
        data: {},
        createdAt: now,
      });
    });
    return c.json({ ok: true, status: row.status });
  });

  app.post("/ledger/loans/:id/revert", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(loans).where(eq(loans.id, id)))[0];
    if (!row || (row.lenderUserId !== userId && row.borrowerUserId !== userId)) {
      throw new ApiError(404, "not_found");
    }
    if (!row.deletedAt) throw new ApiError(400, "not_deleted");
    if (Date.now() - row.deletedAt > UNDO_WINDOW_MS) throw new ApiError(400, "undo_window_expired");

    const evs = await db
      .select()
      .from(loanEvents)
      .where(eq(loanEvents.loanId, id))
      .orderBy(desc(loanEvents.createdAt))
      .limit(3);
    if (evs[0]?.type === "loan_deleted_mutual") {
      throw new ApiError(403, "cannot_revert_mutual_delete");
    }

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.update(loans).set({ deletedAt: null, updatedAt: now }).where(eq(loans.id, id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: id,
        actorId: userId,
        type: "loan_reverted",
        data: {},
        createdAt: now,
      });
    });
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 4.4 Today Actionable Feed
  // -------------------------------------------------------------------------
  app.get("/ledger/today", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const myTripRows = await db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId));
    const myTripIds = [...new Set(myTripRows.map((m) => m.tripId))];
    if (myTripIds.length > 0) {
      await materializeFixedRecurringForTrips(myTripIds);
    }

    const ctx = await loadViewerFriendContext(userId);
    const items: TodayItem[] = [];
    const now = Date.now();
    const todayDate = new Date(now).toISOString().slice(0, 10);
    const soonIso = new Date(now + 3 * DAY_MS).toISOString().slice(0, 10);

    // Variable recurring bills due (e.g. Monthly Bijli / Gas bill needing amount confirmation)
    if (myTripIds.length > 0) {
      const dueVar = await db
        .select()
        .from(recurringBills)
        .where(
          and(
            inArray(recurringBills.tripId, myTripIds),
            eq(recurringBills.isVariable, true),
            eq(recurringBills.paused, false),
            lte(recurringBills.nextDueDate, todayDate),
          ),
        );
      const groupNameById = new Map(ctx.groups.map((g) => [g.id, g.name]));
      for (const b of dueVar) {
        items.push({
          id: `rec:${b.id}`,
          kind: "recurring_due",
          priority: 3,
          title: `${b.title} is due`,
          subtitle: `${groupNameById.get(b.tripId) ?? "Group"} · Enter this month's amount`,
          currency: b.currency,
          amountMinor: b.amount ?? undefined,
          recurringId: b.id,
          tripId: b.tripId,
          dueDate: b.nextDueDate,
        });
      }
    }

    // 0. Incoming Friend Requests needing approval ("ping & pong")
    for (const req of ctx.friendReqFeed.incoming) {
      if (req.status !== "pending") continue;
      items.push({
        id: `freq:${req.id}`,
        kind: "friend_request_received",
        priority: 1,
        title: `${req.otherName} added you as a friend`,
        subtitle: req.message ? `“${req.message}”` : "Accept to track & settle expenses together",
        friendKey: req.friendKey,
        requestId: req.id,
      });
    }

    // 1. Incoming Pay Claims & Chillar Maaf needing confirmation
    for (const claim of ctx.claims) {
      if (claim.status !== "pending") continue;
      if (claim.claimType === "chillar_maaf") {
        items.push({
          id: `chillar:${claim.id}`,
          kind: "chillar_maaf_confirm",
          priority: 1,
          title: `Chillar Maaf: waive ${formatMoney(claim.amount, claim.currency, ctx.viewer.lang)} with ${claim.fromName}?`,
          subtitle: claim.note || "Tap Confirm to drop small change mutually",
          currency: claim.currency,
          amountMinor: claim.amount,
          friendKey: claim.friendKey,
          claimId: claim.id,
          proofKey: claim.proofKey ?? null,
        });
      } else {
        items.push({
          id: `claim:${claim.id}`,
          kind: "pay_claim_confirm",
          priority: 1,
          title: `${claim.fromName} marked ${formatMoney(claim.amount, claim.currency, ctx.viewer.lang)} paid`,
          subtitle: claim.reference ? `Ref: ${claim.reference}` : "Confirm if received",
          currency: claim.currency,
          amountMinor: claim.amount,
          friendKey: claim.friendKey,
          claimId: claim.id,
          proofKey: claim.proofKey ?? null,
        });
      }
    }

    // 1b. Pending Collection Contributions needing organiser confirmation
    const myCols = await db
      .select()
      .from(collections)
      .where(and(eq(collections.ownerId, userId), isNull(collections.deletedAt)));
    if (myCols.length > 0) {
      const colById = new Map(myCols.map((col) => [col.id, col]));
      const pendingContribs = await db
        .select()
        .from(collectionContributions)
        .where(
          and(
            inArray(collectionContributions.collectionId, myCols.map((col) => col.id)),
            eq(collectionContributions.status, "pending"),
          ),
        );
      for (const pc of pendingContribs) {
        const col = colById.get(pc.collectionId);
        if (!col) continue;
        items.push({
          id: `col_claim:${pc.id}`,
          kind: "collection_claim_confirm",
          priority: 1,
          title: `${pc.contributorName} marked ${formatMoney(pc.amount, col.currency, ctx.viewer.lang)} paid for ${col.title}`,
          subtitle: pc.reference ? `Ref: ${pc.reference}` : "Confirm collection contribution",
          currency: col.currency,
          amountMinor: pc.amount,
          collectionId: col.id,
          claimId: pc.id,
        });
      }
    }

    // 2. Incoming Udhaar loans needing mutual confirmation OR mutual delete confirmation
    for (const row of ctx.loanRows) {
      if (row.deleteRequestedBy && row.deleteRequestedBy !== userId) {
        const otherName = row.lenderUserId === userId ? row.borrowerName : row.lenderName;
        items.push({
          id: `loan_delete:${row.id}`,
          kind: "loan_delete_confirm_needed",
          priority: 1,
          title: `${otherName} requested to delete ${formatMoney(row.principal, row.currency, ctx.viewer.lang)} Udhaar`,
          subtitle: "Both parties must agree before an active Udhaar is deleted",
          currency: row.currency,
          amountMinor: row.principal,
          loanId: row.id,
        });
      }

      if (!row.confirmedByCounterparty && row.createdBy !== userId && row.status === "pending_confirm") {
        const otherName = row.lenderUserId === userId ? row.borrowerName : row.lenderName;
        items.push({
          id: `loan_confirm:${row.id}`,
          kind: "loan_confirm_needed",
          priority: 2,
          title: `Confirm Udhaar with ${otherName}`,
          subtitle: `${formatMoney(row.principal, row.currency, ctx.viewer.lang)}${row.note ? ` · ${row.note}` : ""}`,
          currency: row.currency,
          amountMinor: row.principal,
          loanId: row.id,
        });
      }

      // 3. Pending borrower repayments needing lender confirmation
      if (row.lenderUserId === userId) {
        const reps = ctx.repaymentsByLoan.get(row.id) ?? [];
        for (const rep of reps) {
          if (rep.status !== "pending") continue;
          items.push({
            id: `repay_confirm:${rep.id}`,
            kind: "repayment_confirm_needed",
            priority: 3,
            title: `${row.borrowerName} logged ${formatMoney(rep.amount, row.currency, ctx.viewer.lang)} repayment`,
            subtitle: rep.note || "Tap to confirm received",
            currency: row.currency,
            amountMinor: rep.amount,
            loanId: row.id,
            repaymentId: rep.id,
          });
        }
      }

      // 4. Loans due within 3 days or overdue
      if (row.confirmedByCounterparty && row.status === "active" && row.dueDate && row.dueDate <= soonIso) {
        const reps = ctx.repaymentsByLoan.get(row.id) ?? [];
        const repaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
        const { remainingMinor } = computeLoanMetrics({
          principal: row.principal,
          repaidMinor: repaid,
          forgivenMinor: row.forgivenMinor,
        });
        if (remainingMinor > 0) {
          const isLender = row.lenderUserId === userId;
          const other = isLender ? row.borrowerName : row.lenderName;
          items.push({
            id: `loan_due:${row.id}`,
            kind: "loan_due_soon",
            priority: 4,
            title: isLender ? `${other} Udhaar due ${row.dueDate}` : `Return Udhaar to ${other} by ${row.dueDate}`,
            subtitle: `${formatMoney(remainingMinor, row.currency, ctx.viewer.lang)} remaining`,
            currency: row.currency,
            amountMinor: remainingMinor,
            loanId: row.id,
            dueDate: row.dueDate,
          });
        }
      }
    }

    // 5. Snoozed nudge reminders due now
    const friendByKey = new Map(ctx.aggregated.map((f) => [f.friendKey, f]));
    const latestReminderByFriend = new Map<string, typeof nudgeLogs.$inferSelect>();
    for (const n of ctx.nudges) {
      if (n.channel === "remind_later" && !latestReminderByFriend.has(n.friendKey)) {
        latestReminderByFriend.set(n.friendKey, n);
      }
    }
    for (const [fKey, n] of latestReminderByFriend) {
      if (!n.remindAfter || n.remindAfter > now) continue;
      const friend = friendByKey.get(fKey);
      if (!friend) continue;
      const positiveCurrency = Object.entries(friend.nets).find(([, v]) => v > 0);
      if (!positiveCurrency) continue;
      items.push({
        id: `remind:${n.id}`,
        kind: "nudge_reminder",
        priority: 5,
        title: `Reminder: ping ${friend.name}`,
        subtitle: `Owes ${formatMoney(positiveCurrency[1], positiveCurrency[0], ctx.viewer.lang)}`,
        currency: positiveCurrency[0],
        amountMinor: positiveCurrency[1],
        friendKey: fKey,
      });
    }

    // 6. Top owed & owing friends (quiet fallback actions)
    for (const f of ctx.aggregated) {
      for (const [curr, val] of Object.entries(f.nets)) {
        if (val < 0) {
          items.push({
            id: `owe:${f.friendKey}:${curr}`,
            kind: "you_owe_friend",
            priority: 6,
            title: `You owe ${f.name}`,
            subtitle: formatMoney(-val, curr, ctx.viewer.lang),
            currency: curr,
            amountMinor: -val,
            friendKey: f.friendKey,
          });
        } else if (val > 0) {
          const lastNudge = ctx.lastNudgeByKey.get(f.friendKey) ?? 0;
          if (now - lastNudge >= DAY_MS) {
            items.push({
              id: `nudge:${f.friendKey}:${curr}`,
              kind: "nudge_ready",
              priority: 7,
              title: `${f.name} owes you ${formatMoney(val, curr, ctx.viewer.lang)}`,
              subtitle: "Send a friendly Pay Link",
              currency: curr,
              amountMinor: val,
              friendKey: f.friendKey,
            });
          }
        }
      }
    }

    items.sort((a, b) => a.priority - b.priority);
    return c.json<TodayItem[]>(items.slice(0, 12));
  });

  // -------------------------------------------------------------------------
  // 4.2 + F1 + F2: Public Token Endpoints (No Login Required)
  // -------------------------------------------------------------------------
  app.get("/public/:token", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "get", 60);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link) throw new ApiError(404, "not_found");

    const now = Date.now();
    await db.update(publicLinks).set({ lastAccessedAt: now }).where(eq(publicLinks.tokenHash, tokenHash));
    const linkStatus = link.revokedAt ? "revoked" : link.expiresAt < now ? "expired" : "active";

    if (link.kind === "pay") {
      const ctx = await loadViewerFriendContext(link.ownerId);
      const currency = typeof link.meta?.currency === "string" ? link.meta.currency : ctx.viewer.currency;
      const metaFriendKey = typeof link.meta?.friendKey === "string" ? link.meta.friendKey : null;
      let friend = ctx.aggregated.find(
        (f) => f.friendKey === link.targetId || (metaFriendKey !== null && f.friendKey === metaFriendKey),
      );
      if (!friend) {
        for (const candidate of ctx.aggregated) {
          if (await friendTargetMatches(link.targetId, candidate.friendKey)) {
            friend = candidate;
            break;
          }
        }
      }
      const liveAmount = friend?.nets[currency] ?? 0;
      const override = typeof link.meta?.overrideAmountMinor === "number" ? link.meta.overrideAmountMinor : null;
      const amountDueMinor = Math.max(0, liveAmount > 0 ? liveAmount : override ?? 0);

      const breakdown: { label: string; amountMinor: number }[] = [];
      if (friend) {
        for (const g of friend.groups) {
          if (g.currency === currency && g.netMinor !== 0) {
            breakdown.push({ label: g.tripName, amountMinor: g.netMinor });
          }
        }
        for (const l of friend.loans) {
          if (l.confirmed && l.currency === currency && l.netMinor !== 0) {
            breakdown.push({ label: l.note || "Udhaar", amountMinor: l.netMinor });
          }
        }
      }

      const existingClaims = (
        await db.select().from(payClaims).where(and(eq(payClaims.tokenHash, tokenHash), eq(payClaims.status, "pending")))
      ).map((pc) => ({
        id: pc.id,
        amount: pc.amount,
        method: pc.method,
        reference: pc.reference,
        createdAt: pc.createdAt,
      }));

      return c.json<PublicPayDetail>({
        kind: "pay",
        status: linkStatus,
        payeeName: ctx.viewer.name,
        payeeUpiId: ctx.viewer.upiId ?? null,
        payeePaymentRail: ctx.viewer.paymentRail ?? (ctx.viewer.upiId ? "upi" : null),
        payeeQrUrl: ctx.viewer.paymentQrKey ? `/api/public/${encodeURIComponent(token)}/qr` : null,
        payerName: friend?.name ?? (typeof link.meta?.friendName === "string" ? link.meta.friendName : "Friend"),
        currency,
        amountDueMinor,
        breakdown,
        pendingClaims: existingClaims,
        expiresAt: link.expiresAt,
      });
    }

    if (link.kind === "loan") {
      const row = (await db.select().from(loans).where(and(eq(loans.id, link.targetId), isNull(loans.deletedAt))))[0];
      if (!row) throw new ApiError(404, "not_found");
      const reps = await db.select().from(loanRepayments).where(eq(loanRepayments.loanId, row.id));
      const confirmedRepaid = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
      const { remainingMinor } = computeLoanMetrics({
        principal: row.principal,
        repaidMinor: confirmedRepaid,
        forgivenMinor: row.forgivenMinor,
      });
      return c.json<PublicLoanDetail>({
        kind: "loan",
        status: linkStatus,
        loanId: row.id,
        lenderName: row.lenderName,
        borrowerName: row.borrowerName,
        currency: row.currency,
        principal: row.principal,
        remainingMinor,
        note: row.note,
        date: row.date,
        dueDate: row.dueDate,
        confirmedByCounterparty: row.confirmedByCounterparty,
        loanStatus: row.status as LoanStatus,
        expiresAt: link.expiresAt,
      });
    }

    if (link.kind === "claim") {
      const detail = await loadPublicClaimDetail(link.targetId, linkStatus, link.expiresAt);
      if (!detail) throw new ApiError(404, "not_found");
      return c.json(detail);
    }

    if (link.kind === "collection") {
      const viewerId = c.get("userId") ?? null;
      const detail = await loadPublicCollectionDetail(link.targetId, linkStatus, link.expiresAt, token, viewerId);
      if (!detail) throw new ApiError(404, "not_found");
      return c.json(detail);
    }

    throw new ApiError(404, "not_found");
  });

  app.get("/public/:token/qr", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "get", 60);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || (link.kind !== "pay" && link.kind !== "collection")) throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(404, "not_found");

    const owner = (await db.select({ paymentQrKey: users.paymentQrKey }).from(users).where(eq(users.id, link.ownerId)))[0];
    if (!owner?.paymentQrKey) throw new ApiError(404, "not_found");

    const item = await getReceiptBytes(owner.paymentQrKey);
    if (!item) throw new ApiError(404, "not_found");
    return new Response(Buffer.from(item.bytes), {
      headers: {
        "Content-Type": item.contentType,
        "Cache-Control": "private, max-age=300",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  });

  app.post("/public/:token/pay-claim-proof", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "claim_proof", 12);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || link.kind !== "pay") throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(400, "link_inactive");

    const ctHeader = c.req.header("content-type") ?? "";
    let contentType = "image/jpeg";
    let bytes: Uint8Array;

    if (ctHeader.includes("multipart/form-data")) {
      const form = await c.req.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof Blob)) throw new ApiError(400, "invalid_input");
      contentType = file.type || "image/jpeg";
      bytes = new Uint8Array(await file.arrayBuffer());
    } else if (ctHeader.includes("application/json")) {
      const body = (await c.req.json().catch(() => null)) as { imageBase64?: unknown; mimeType?: unknown } | null;
      if (!body || typeof body.imageBase64 !== "string") throw new ApiError(400, "invalid_input");
      const rawB64 = body.imageBase64.replace(/^data:image\/\w+;base64,/, "");
      bytes = new Uint8Array(Buffer.from(rawB64, "base64"));
      contentType = typeof body.mimeType === "string" ? body.mimeType : "image/jpeg";
    } else {
      contentType = ctHeader || "image/jpeg";
      bytes = new Uint8Array(await c.req.arrayBuffer());
    }

    const proofKey = `proofs/${tokenHash.slice(0, 12)}/${newId()}`;
    const res = await putReceiptBlob({
      key: proofKey,
      contentType,
      bytes,
      uploadedBy: link.ownerId,
      skipDedup: true,
    });
    return c.json({ key: res.r2Key }, 201);
  });

  app.post("/public/:token/pay-claim", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "claim", 15);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const raw = await readBody(c, payClaimInputSchema);

    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || link.kind !== "pay") throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(400, "link_inactive");

    let validProofKey: string | null = null;
    if (raw.proofKey) {
      const prefix = `proofs/${tokenHash.slice(0, 12)}/`;
      if (!raw.proofKey.startsWith(prefix)) throw new ApiError(400, "invalid_input");
      const blobRow = (
        await db
          .select({ key: receiptBlobs.key })
          .from(receiptBlobs)
          .where(and(eq(receiptBlobs.key, raw.proofKey), eq(receiptBlobs.uploadedBy, link.ownerId), isNull(receiptBlobs.deletedAt)))
          .limit(1)
      )[0];
      if (!blobRow) throw new ApiError(400, "invalid_input");
      validProofKey = blobRow.key;
    }

    const result = await runWithIdempotency(raw.idempotencyKey, `pub:${tokenHash}`, "public_pay_claim", async () => {
      const currency = typeof link.meta?.currency === "string" ? link.meta.currency : "INR";
      const payerName = raw.payerName?.trim() || (typeof link.meta?.friendName === "string" ? link.meta.friendName : "Friend");
      const id = newId();
      const now = Date.now();

      const claimFriendKey = typeof link.meta?.friendKey === "string" ? link.meta.friendKey : link.targetId;
      await db.insert(payClaims).values({
        id,
        tokenHash,
        fromUserId: null,
        fromName: payerName,
        toUserId: link.ownerId,
        friendKey: claimFriendKey,
        currency,
        amount: raw.amount,
        method: raw.method ?? "upi",
        reference: raw.reference ?? null,
        note: raw.note ?? null,
        proofKey: validProofKey,
        status: "pending",
        settlementIds: null,
        createdAt: now,
        resolvedAt: null,
        resolvedBy: null,
      });

      return { status: 201, body: { id, status: "pending", amountText: amountToText(raw.amount, currency) } };
    });

    if (result.status === 201) {
      void notifyUsersDirect({
        recipientUserIds: [link.ownerId],
        title: "Pay Link payment claimed",
        body: `${raw.payerName?.trim() || "A friend"} marked ${amountToText(raw.amount, typeof link.meta?.currency === "string" ? link.meta.currency : "INR")} paid via Pay Link. Open Hisab to confirm.`,
      });
    }

    return c.json(result.body, result.status as 201);
  });

  app.post("/public/:token/loan-confirm", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "loan_confirm", 15);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const body = (await c.req.json().catch(() => null)) as { action?: "confirm" | "reject" } | null;
    if (!body || (body.action !== "confirm" && body.action !== "reject")) {
      throw new ApiError(400, "invalid_input");
    }

    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || link.kind !== "loan") throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(400, "link_inactive");

    const row = (await db.select().from(loans).where(and(eq(loans.id, link.targetId), isNull(loans.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    if (c.get("userId") && c.get("userId") === row.createdBy) {
      throw new ApiError(403, "creator_cannot_self_confirm");
    }
    if (row.status !== "pending_confirm") {
      return c.json({ ok: true, status: row.status, confirmedByCounterparty: row.confirmedByCounterparty });
    }

    const nextConfirmed = body.action === "confirm";
    const nextStatus = body.action === "confirm" ? "active" : "rejected";
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({ confirmedByCounterparty: nextConfirmed, status: nextStatus, updatedAt: now })
        .where(eq(loans.id, row.id));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: row.id,
        actorId: row.createdBy,
        type: body.action === "confirm" ? "loan_confirmed_public" : "loan_rejected_public",
        data: { via: "public_link" },
        createdAt: now,
      });
    });

    return c.json({ ok: true, status: nextStatus, confirmedByCounterparty: nextConfirmed });
  });
}
