import {
  COLLECTION_OCCASIONS,
  collectionContribInputSchema,
  collectionInviteeInputSchema,
  commentInputSchema,
  contactInputSchema,
  createClaimLinkInputSchema,
  createCollectionInputSchema,
  dishClaimSelectInputSchema,
  isoDateSchema,
  LEFTOVER_STRATEGIES,
  minorAmountSchema,
  PAYMENT_METHODS,
  REMINDER_TONES,
  smsBatchImportInputSchema,
  type Collection,
  type CollectionContribution,
  type CollectionInvitee,
  type CollectionMember,
  type CollectionMode,
  type CollectionOccasion,
  type CollectionRole,
  type DishClaimSelection,
  type DishClaimSession,
  type ExpenseComment,
  type LeftoverStrategy,
  type MySpendSummary,
  type PaymentMethod,
  type PaymentRail,
  type PublicClaimDetail,
  type PublicCollectionDetail,
  type PublicCollectionEntry,
  type ReminderTone,
  type SmsBatchImportResult,
  type UserContact,
} from "@hisab/contracts";
import {
  amountToText,
  canonicalFriendKey,
  formatMoney,
  prorateReceiptTaxesAndTips,
  splitByWeights,
  splitEqual,
} from "@hisab/core";
import {
  activity,
  collectionContributions,
  collectionInvitees,
  collectionMembers,
  collections,
  dishClaimSessions,
  expenseComments,
  expenses,
  expenseShares,
  friendRequests,
  getDb,
  loanEvents,
  loanRepayments,
  loans,
  payClaims,
  publicLinks,
  quickTabEntries,
  quickTabs,
  settlements,
  tripMembers,
  trips,
  userContacts,
  users,
} from "@hisab/db";
import { notifyUsersDirect } from "@hisab/notify-svc";
import {
  ApiError,
  cacheIncr,
  newId,
  publishSyncEvent,
  readBody,
  readRawJson,
  requireUserId,
  sha256,
  type ServiceEnv,
} from "@hisab/service-kit";
import { loadTripForUser, loadTripMembers } from "@hisab/trip-svc";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Hono } from "hono";
import { createOrResendFriendInvite, loadFriendRequestsFeed } from "./friendInvites";
import {
  checkPublicRateLimit,
  clientIpFromReq,
  loadViewerFriendContext,
  runWithIdempotency,
  setNoIndexHeaders,
} from "./friendMoney";
import { ensureCanonicalPublicLink, sealShareToken, unsealShareToken } from "./publicLinkHelpers";
import { emitFriendBalanceUpdated } from "./peopleRoutes";

const DAY_MS = 24 * 60 * 60 * 1000;
const todayIso = () => new Date().toISOString().slice(0, 10);

const OCCASION_EMOJI: Record<CollectionOccasion, string> = {
  birthday: "🎂",
  gift: "🎁",
  farewell: "💐",
  trip: "✈️",
  fest: "🎉",
  shagun: "🧧",
  flat: "🏠",
  other: "🎯",
};

function resolveOccasionEmoji(occasion: string | undefined, customEmoji?: string | null): string {
  if (customEmoji && customEmoji.trim()) return customEmoji.trim().slice(0, 8);
  return OCCASION_EMOJI[(occasion as CollectionOccasion) ?? "other"] ?? "🎯";
}

function mapInvitee(row: typeof collectionInvitees.$inferSelect): CollectionInvitee {
  return {
    id: row.id,
    collectionId: row.collectionId,
    name: row.name,
    phone: row.phone,
    email: row.email,
    userId: row.userId,
    status: row.status,
    pledgeDate: row.pledgeDate,
    lastRemindedAt: row.lastRemindedAt,
    reminderCount: row.reminderCount,
    createdAt: row.createdAt,
  };
}

function collectionExpiryMs(deadline: string | null | undefined, now = Date.now()): number {
  if (deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    const endOfDayUtc = Date.parse(`${deadline}T23:59:59.999Z`);
    if (Number.isFinite(endOfDayUtc)) return endOfDayUtc;
  }
  return now + 45 * DAY_MS;
}

function effectiveCollectionStatus(row: { status: "open" | "closed"; deadline: string | null }): "open" | "closed" {
  if (row.status === "closed") return "closed";
  if (row.deadline && row.deadline < todayIso()) return "closed";
  return "open";
}

async function ensureUserInTrip(
  db: Awaited<ReturnType<typeof getDb>>,
  tripId: string,
  user: { id: string; name: string; email: string },
) {
  const existing = await db.select().from(tripMembers).where(eq(tripMembers.tripId, tripId));
  if (existing.some((m) => m.userId === user.id)) return;
  const emailMatch = existing.find((m) => m.email?.toLowerCase() === user.email.toLowerCase() && !m.userId);
  if (emailMatch) {
    await db.update(tripMembers).set({ userId: user.id, name: user.name }).where(eq(tripMembers.id, emailMatch.id));
    return;
  }
  await db.insert(tripMembers).values({
    id: newId(),
    tripId,
    userId: user.id,
    name: user.name,
    email: user.email,
    createdAt: Date.now(),
  });
}

async function collectionAudienceUserIds(
  db: Awaited<ReturnType<typeof getDb>>,
  col: { id: string; ownerId: string; tripId: string | null },
): Promise<string[]> {
  const [contribUsers, memberUsers, roleUsers] = await Promise.all([
    db
      .select({ userId: collectionContributions.contributorUserId })
      .from(collectionContributions)
      .where(and(eq(collectionContributions.collectionId, col.id), isNull(collectionContributions.deletedAt))),
    col.tripId
      ? db.select({ userId: tripMembers.userId }).from(tripMembers).where(eq(tripMembers.tripId, col.tripId))
      : Promise.resolve([]),
    db.select({ userId: collectionMembers.userId }).from(collectionMembers).where(eq(collectionMembers.collectionId, col.id)),
  ]);
  const ids = new Set<string>([col.ownerId]);
  for (const r of contribUsers) if (r.userId) ids.add(r.userId);
  for (const r of memberUsers) if (r.userId) ids.add(r.userId);
  for (const r of roleUsers) if (r.userId) ids.add(r.userId);
  return [...ids];
}

function mapContribution(row: typeof collectionContributions.$inferSelect): CollectionContribution {
  return {
    id: row.id,
    collectionId: row.collectionId,
    contributorUserId: row.contributorUserId,
    contributorName: row.contributorName,
    amount: row.amount,
    method: row.method as PaymentMethod,
    reference: row.reference,
    note: row.note,
    receiptKey: row.receiptKey ?? null,
    inviteeId: row.inviteeId ?? null,
    isSpend: row.isSpend,
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    deletedAt: row.deletedAt ?? null,
  };
}

function summarizeCollection(
  row: typeof collections.$inferSelect,
  ownerName: string,
  ownerUpiId: string | null,
  ownerPaymentRail: PaymentRail | null,
  contribs: CollectionContribution[],
  options?: {
    viewerId?: string | null;
    tripName?: string | null;
    invitees?: CollectionInvitee[];
    members?: CollectionMember[];
    role?: CollectionRole;
  },
): Collection {
  let collectedMinor = 0;
  let pendingMinor = 0;
  let spentMinor = 0;
  let viewerPaidMinor = 0;
  const viewerId = options?.viewerId ?? null;
  const role: CollectionRole = options?.role ?? (viewerId ? (row.ownerId === viewerId ? "organiser" : "contributor") : "organiser");
  const canManage = role === "organiser" || role === "treasurer";

  for (const c of contribs) {
    if (c.deletedAt) continue;
    if (c.isSpend) {
      if (c.status === "confirmed") spentMinor += c.amount;
    } else if (c.status === "confirmed") {
      collectedMinor += c.amount;
      if (viewerId && c.contributorUserId === viewerId) viewerPaidMinor += c.amount;
    } else if (c.status === "pending") {
      pendingMinor += c.amount;
    }
  }

  const maskSurprise = row.surprise && !canManage;
  const visibleContribs = maskSurprise
    ? contribs.filter((c) => !c.deletedAt && viewerId && c.contributorUserId === viewerId)
    : contribs.filter((c) => !c.deletedAt);

  return {
    id: row.id,
    tripId: row.tripId,
    tripName: options?.tripName ?? null,
    ownerId: row.ownerId,
    ownerName,
    ownerUpiId,
    ownerPaymentRail,
    canManage,
    role,
    viewerPaidMinor,
    title: row.title,
    description: row.description ?? null,
    occasion: (row.occasion as CollectionOccasion) || "other",
    emoji: row.emoji || resolveOccasionEmoji(row.occasion),
    surprise: Boolean(row.surprise),
    mode: row.mode as CollectionMode,
    currency: row.currency,
    targetAmount: row.targetAmount,
    perHeadAmount: row.perHeadAmount,
    startDate: row.startDate ?? null,
    deadline: row.deadline,
    status: effectiveCollectionStatus(row),
    collectedMinor: maskSurprise ? 0 : collectedMinor,
    pendingMinor: maskSurprise ? 0 : pendingMinor,
    spentMinor: maskSurprise ? 0 : spentMinor,
    potMinor: maskSurprise ? 0 : collectedMinor - spentMinor,
    overSpentMinor: maskSurprise ? 0 : Math.max(0, spentMinor - collectedMinor),
    contributions: visibleContribs,
    invitees: maskSurprise ? [] : (options?.invitees ?? []),
    members: options?.members ?? [],
    createdAt: row.createdAt,
    closedAt: row.closedAt,
    reopenUntil: row.reopenUntil ?? null,
    deletedAt: row.deletedAt ?? null,
  };
}

export async function loadPublicClaimDetail(
  targetId: string,
  linkStatus: "active" | "expired" | "revoked",
  expiresAt: number,
): Promise<PublicClaimDetail | null> {
  const db = await getDb();
  const sess = (await db.select().from(dishClaimSessions).where(eq(dishClaimSessions.id, targetId)))[0];
  if (!sess) return null;
  const [tripRow] = await db.select().from(trips).where(eq(trips.id, sess.tripId));
  const [host] = await db.select().from(users).where(eq(users.id, sess.ownerId));
  const members = await loadTripMembers(sess.tripId);
  return {
    kind: "claim",
    status: linkStatus,
    sessionId: sess.id,
    tripName: tripRow?.name ?? "Group",
    hostName: host?.name ?? "Host",
    merchant: sess.merchant,
    date: sess.date,
    currency: sess.currency,
    items: sess.items,
    taxMinor: sess.taxMinor,
    tipMinor: sess.tipMinor,
    discountMinor: sess.discountMinor,
    members: members.map((m) => ({ id: m.id, name: m.name })),
    selections: sess.selections ?? [],
    locked: sess.locked,
    expiresAt,
  };
}

export async function loadPublicCollectionDetail(
  targetId: string,
  linkStatus: "active" | "expired" | "revoked",
  expiresAt: number,
  token?: string,
  viewerId?: string | null,
): Promise<PublicCollectionDetail | null> {
  const db = await getDb();
  const col = (await db.select().from(collections).where(and(eq(collections.id, targetId), isNull(collections.deletedAt))))[0];
  if (!col) return null;
  const [[owner], contribs, tripRow, viewerRow, memberRows, colMemberRows] = await Promise.all([
    db.select().from(users).where(eq(users.id, col.ownerId)),
    db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.collectionId, col.id), isNull(collectionContributions.deletedAt)))
      .orderBy(desc(collectionContributions.createdAt)),
    col.tripId ? db.select().from(trips).where(and(eq(trips.id, col.tripId), isNull(trips.deletedAt))) : Promise.resolve([]),
    viewerId ? db.select().from(users).where(eq(users.id, viewerId)) : Promise.resolve([]),
    viewerId && col.tripId
      ? db
          .select()
          .from(tripMembers)
          .where(and(eq(tripMembers.tripId, col.tripId), eq(tripMembers.userId, viewerId)))
      : Promise.resolve([]),
    viewerId
      ? db
          .select()
          .from(collectionMembers)
          .where(and(eq(collectionMembers.collectionId, col.id), eq(collectionMembers.userId, viewerId)))
      : Promise.resolve([]),
  ]);
  const confirmedContribs = contribs.filter((c) => !c.isSpend && c.status === "confirmed");
  const pendingContribs = contribs.filter((c) => !c.isSpend && c.status === "pending");
  const confirmedSpends = contribs.filter((c) => c.isSpend && c.status === "confirmed");
  const collectedMinor = confirmedContribs.reduce((s, c) => s + c.amount, 0);
  const pendingMinor = pendingContribs.reduce((s, c) => s + c.amount, 0);
  const spentMinor = confirmedSpends.reduce((s, c) => s + c.amount, 0);
  const remainingMinor = Math.max(0, collectedMinor - spentMinor);

  const isManager = Boolean(viewerId && (col.ownerId === viewerId || colMemberRows.length > 0));
  const hideSurprise = Boolean(col.surprise && !isManager);

  const entries: PublicCollectionEntry[] = hideSurprise
    ? []
    : contribs
        .filter((c) => c.status !== "rejected")
        .slice(0, 60)
        .map((c) => ({
          id: c.id,
          contributorName: c.contributorName,
          amount: c.amount,
          method: c.method as PaymentMethod,
          note: c.note,
          isSpend: c.isSpend,
          status: c.status,
          createdAt: c.createdAt,
        }));

  const viewer = viewerRow[0] ?? null;
  const viewerContributed = Boolean(viewer && contribs.some((c) => c.contributorUserId === viewer.id));
  const viewerInGroup = memberRows.length > 0;
  const viewerCanAccessCollection = Boolean(viewer && (isManager || viewerContributed || viewerInGroup));

  return {
    kind: "collection",
    status: linkStatus,
    collectionStatus: effectiveCollectionStatus(col),
    collectionId: col.id,
    title: col.title,
    description: col.description ?? null,
    occasion: (col.occasion as CollectionOccasion) || "other",
    emoji: col.emoji || resolveOccasionEmoji(col.occasion),
    surprise: Boolean(col.surprise),
    organiserName: owner?.name ?? "Organiser",
    organiserUpiId: owner?.upiId ?? null,
    organiserPaymentRail: owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
    organiserQrUrl: owner?.paymentQrKey && token ? `/api/public/${encodeURIComponent(token)}/qr` : null,
    mode: col.mode as CollectionMode,
    currency: col.currency,
    targetAmount: hideSurprise ? null : col.targetAmount,
    perHeadAmount: col.perHeadAmount,
    collectedMinor: hideSurprise ? 0 : collectedMinor,
    pendingMinor: hideSurprise ? 0 : pendingMinor,
    spentMinor: hideSurprise ? 0 : spentMinor,
    remainingMinor: hideSurprise ? 0 : remainingMinor,
    contributorCount: hideSurprise ? 0 : confirmedContribs.length,
    startDate: col.startDate ?? null,
    deadline: col.deadline,
    tripId: tripRow[0]?.id ?? null,
    tripName: tripRow[0]?.name ?? null,
    viewerLoggedIn: Boolean(viewer),
    viewerName: viewer?.name ?? null,
    viewerCanAccessCollection,
    entries,
    expiresAt,
  };
}

export function mountFinalFeaturesRoutes(app: Hono<ServiceEnv>) {
  // -------------------------------------------------------------------------
  // Contacts (Manual friends in Friends tab + Chhota Quick Add)
  // -------------------------------------------------------------------------
  app.get("/ledger/contacts", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const [rows, reqFeed] = await Promise.all([
      db
        .select()
        .from(userContacts)
        .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt)))
        .orderBy(asc(userContacts.name)),
      loadFriendRequestsFeed(db, userId),
    ]);

    const emails = rows.map((r) => r.email?.toLowerCase()).filter((e): e is string => Boolean(e));
    const emailToUid = new Map<string, string>();
    if (emails.length > 0) {
      const matched = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, emails));
      for (const u of matched) emailToUid.set(u.email.toLowerCase(), u.id);
    }

    const reqByKey = new Map<string, (typeof reqFeed.outgoing)[number]>();
    for (const r of reqFeed.outgoing) {
      if (!reqByKey.has(r.friendKey)) reqByKey.set(r.friendKey, r);
    }
    const inByKey = new Map<string, (typeof reqFeed.incoming)[number]>();
    for (const r of reqFeed.incoming) {
      if (!inByKey.has(r.friendKey)) inByKey.set(r.friendKey, r);
    }

    return c.json<UserContact[]>(
      rows.map((r) => {
        const fk = canonicalFriendKey({ email: r.email, name: r.name }, emailToUid);
        const out = reqByKey.get(fk);
        const inc = inByKey.get(fk);
        const connectionStatus =
          out?.status === "accepted" || inc?.status === "accepted"
            ? "connected"
            : inc?.status === "pending"
              ? "pending_incoming"
              : out?.status === "pending"
                ? "pending_outgoing"
                : out?.status === "declined"
                  ? "declined"
                  : "unlinked";
        return {
          id: r.id,
          name: r.name,
          email: r.email,
          phone: r.phone,
          friendKey: fk,
          createdAt: r.createdAt,
          requestId: out?.id ?? inc?.id ?? null,
          connectionStatus,
          inviteUrl: out?.inviteUrl ?? null,
        };
      }),
    );
  });

  app.post("/ledger/contacts", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, contactInputSchema);
    const db = await getDb();
    const email = body.email ? body.email.trim().toLowerCase() : null;
    const phone = body.phone ? body.phone.trim() : null;

    const existingRows = await db
      .select()
      .from(userContacts)
      .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt)));
    const existing = email
      ? existingRows.find((ct) => ct.email?.toLowerCase() === email)
      : undefined;

    const id = existing?.id ?? newId();
    const now = Date.now();
    if (existing) {
      await db
        .update(userContacts)
        .set({
          name: body.name,
          phone: phone ?? existing.phone,
        })
        .where(eq(userContacts.id, existing.id));
    } else {
      await db.insert(userContacts).values({
        id,
        userId,
        name: body.name,
        email,
        phone,
        createdAt: now,
      });
    }

    const invite = await createOrResendFriendInvite({
      db,
      senderUserId: userId,
      name: body.name,
      email,
      phone,
      contactId: id,
      message: body.message ?? null,
      sendInvite: body.sendInvite !== false,
    });

    const contact: UserContact = {
      id,
      name: body.name,
      email,
      phone,
      friendKey: canonicalFriendKey({ userId: invite.recipientUserId, email, name: body.name }),
      createdAt: existing?.createdAt ?? now,
      requestId: invite.requestId,
      connectionStatus: invite.connectionStatus,
      inviteUrl: invite.inviteUrl,
      emailSent: invite.emailSent,
    };
    return c.json(contact, 201);
  });

  app.patch("/ledger/contacts/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readBody(c, contactInputSchema.partial());
    const db = await getDb();
    const existing = (
      await db
        .select()
        .from(userContacts)
        .where(and(eq(userContacts.id, id), eq(userContacts.userId, userId), isNull(userContacts.deletedAt)))
    )[0];
    if (!existing) throw new ApiError(404, "not_found");

    const name = body.name ? body.name.trim().slice(0, 80) : existing.name;
    const email = body.email !== undefined ? (body.email ? body.email.trim().toLowerCase() : null) : existing.email;
    const phone = body.phone !== undefined ? (body.phone ? body.phone.trim() : null) : existing.phone;
    await db
      .update(userContacts)
      .set({ name, email, phone })
      .where(and(eq(userContacts.id, id), eq(userContacts.userId, userId)));

    let inviteResult: Awaited<ReturnType<typeof createOrResendFriendInvite>> | null = null;
    if (email && email !== existing.email) {
      inviteResult = await createOrResendFriendInvite({
        db,
        senderUserId: userId,
        name,
        email,
        phone,
        contactId: id,
        sendInvite: body.sendInvite !== false,
      });
    }

    const matched = email ? (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0] : undefined;
    const contact: UserContact = {
      id: existing.id,
      name,
      email,
      phone,
      friendKey: canonicalFriendKey({ userId: inviteResult?.recipientUserId ?? matched?.id ?? null, email, name }),
      createdAt: existing.createdAt,
      ...(inviteResult
        ? {
            requestId: inviteResult.requestId,
            connectionStatus: inviteResult.connectionStatus,
            inviteUrl: inviteResult.inviteUrl,
            emailSent: inviteResult.emailSent,
          }
        : {}),
    };
    return c.json(contact);
  });

  app.delete("/ledger/contacts/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const now = Date.now();
    await db
      .update(userContacts)
      .set({ deletedAt: now })
      .where(and(eq(userContacts.id, id), eq(userContacts.userId, userId), isNull(userContacts.deletedAt)));
    const cancelled = await db
      .update(friendRequests)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(eq(friendRequests.contactId, id), eq(friendRequests.senderUserId, userId), eq(friendRequests.status, "pending")))
      .returning();
    const targets = [userId, ...cancelled.map((r) => r.recipientUserId).filter((u): u is string => Boolean(u))];
    publishSyncEvent(targets, { kind: "friend", action: "CONTACT_DELETED" });
    publishSyncEvent(targets, { kind: "today", action: "CONTACT_DELETED" });
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Expense Comments
  // -------------------------------------------------------------------------
  app.get("/expenses/:id/comments", async (c) => {
    const userId = requireUserId(c);
    const expId = c.req.param("id");
    const db = await getDb();
    const exp = (await db.select().from(expenses).where(and(eq(expenses.id, expId), isNull(expenses.deletedAt))))[0];
    if (!exp) throw new ApiError(404, "not_found");
    await loadTripForUser(exp.tripId, userId);

    const rows = await db
      .select()
      .from(expenseComments)
      .where(eq(expenseComments.expenseId, expId))
      .orderBy(asc(expenseComments.createdAt));

    return c.json<ExpenseComment[]>(rows);
  });

  app.post("/expenses/:id/comments", async (c) => {
    const userId = requireUserId(c);
    const expId = c.req.param("id");
    const body = await readBody(c, commentInputSchema);
    const db = await getDb();
    const exp = (await db.select().from(expenses).where(and(eq(expenses.id, expId), isNull(expenses.deletedAt))))[0];
    if (!exp) throw new ApiError(404, "not_found");
    await loadTripForUser(exp.tripId, userId);
    const members = await loadTripMembers(exp.tripId);
    const myMember = members.find((m) => m.userId === userId);
    if (exp.hiddenFromMember && myMember?.id === exp.hiddenFromMember) {
      throw new ApiError(404, "not_found");
    }

    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");

    const id = newId();
    const now = Date.now();
    const comment: ExpenseComment = {
      id,
      expenseId: expId,
      authorUserId: userId,
      authorName: viewer.name,
      body: body.body,
      createdAt: now,
    };
    await db.insert(expenseComments).values(comment);
    const recipientIds = members
      .filter((m) => m.id !== exp.hiddenFromMember && m.userId && m.userId !== userId)
      .map((m) => m.userId!);
    if (recipientIds.length > 0) {
      void notifyUsersDirect({
        recipientUserIds: recipientIds,
        channel: "expense",
        title: `Comment on ${exp.description}`,
        body: `${viewer.name}: "${body.body.slice(0, 100)}"`,
      });
    }
    return c.json(comment, 201);
  });

  app.patch("/expenses/:id/comments/:commentId", async (c) => {
    const userId = requireUserId(c);
    const { id: expId, commentId } = c.req.param();
    const body = await readBody(c, commentInputSchema);
    const db = await getDb();
    const row = (
      await db
        .select()
        .from(expenseComments)
        .where(and(eq(expenseComments.id, commentId), eq(expenseComments.expenseId, expId)))
    )[0];
    if (!row) throw new ApiError(404, "not_found");
    if (row.authorUserId !== userId) throw new ApiError(403, "forbidden");
    await db.update(expenseComments).set({ body: body.body }).where(eq(expenseComments.id, commentId));
    return c.json<ExpenseComment>({ ...row, body: body.body });
  });

  app.delete("/expenses/:id/comments/:commentId", async (c) => {
    const userId = requireUserId(c);
    const { id: expId, commentId } = c.req.param();
    const db = await getDb();
    const row = (
      await db
        .select()
        .from(expenseComments)
        .where(and(eq(expenseComments.id, commentId), eq(expenseComments.expenseId, expId)))
    )[0];
    if (!row) throw new ApiError(404, "not_found");
    const exp = (await db.select().from(expenses).where(eq(expenses.id, expId)))[0];
    if (row.authorUserId !== userId && exp?.createdBy !== userId) {
      throw new ApiError(403, "forbidden");
    }
    await db.delete(expenseComments).where(eq(expenseComments.id, commentId));
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Chillar Maaf (mutual confirmation before clearing small change)
  // -------------------------------------------------------------------------
  app.post("/ledger/friends/:key/chillar-maaf", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("key"));
    const body = await readRawJson(c);
    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : ctx.viewer.currency;
    const net = friend.nets[currency] ?? 0;
    if (net === 0) throw new ApiError(400, "nothing_to_forgive");

    const absNet = Math.abs(net);
    const amount =
      typeof body.amountMinor === "number" && body.amountMinor > 0
        ? Math.min(Math.round(body.amountMinor), absNet)
        : absNet;

    const idemKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined;
    const result = await runWithIdempotency(idemKey, userId, `chillar_maaf_${key}`, async () => {
      const db = await getDb();
      const id = newId();
      const now = Date.now();
      const targetUserId = friend.userId ?? userId;
      const claimFriendKey = friend.userId ? `u:${userId}` : friend.friendKey;
      await db.transaction(async (tx) => {
        await tx.insert(payClaims).values({
          id,
          tokenHash: null,
          fromUserId: userId,
          fromName: friend.userId ? ctx.viewer.name : friend.name,
          toUserId: targetUserId,
          friendKey: claimFriendKey,
          currency,
          amount,
          method: "other",
          claimType: "chillar_maaf",
          reference: null,
          note: typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 140) : "Chillar Maaf",
          status: "pending",
          settlementIds: null,
          createdAt: now,
          resolvedAt: null,
          resolvedBy: null,
        });
      });
      if (friend.userId && friend.userId !== userId) {
        void notifyUsersDirect({
          recipientUserIds: [friend.userId],
          title: "Chillar Maaf request",
          body: `${ctx.viewer.name} proposed waiving ${amountToText(amount, currency)} small change mutually.`,
        });
      }
      return {
        status: 201,
        body: {
          id,
          status: "pending",
          requiresOtherConfirmation: Boolean(friend.userId && friend.userId !== userId),
          amount,
          currency,
        },
      };
    });
    return c.json(result.body, result.status as 201);
  });

  // -------------------------------------------------------------------------
  // Net-All Settle across every shared group + confirmed Udhaar for 1 friend
  // -------------------------------------------------------------------------
  app.post("/ledger/friends/:key/settle-all", async (c) => {
    const userId = requireUserId(c);
    const key = decodeURIComponent(c.req.param("key"));
    const body = await readRawJson(c);
    const ctx = await loadViewerFriendContext(userId);
    const friend = ctx.aggregated.find((f) => f.friendKey === key);
    if (!friend) throw new ApiError(404, "not_found");

    const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : ctx.viewer.currency;
    const method: PaymentMethod = PAYMENT_METHODS.includes(body.method as PaymentMethod)
      ? (body.method as PaymentMethod)
      : "upi";
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 140) : "Net-All Settle";

    const matchingGroups = friend.groups.filter((g) => g.currency === currency && g.netMinor !== 0);
    const matchingLoans = friend.loans.filter((l) => l.confirmed && l.currency === currency && l.netMinor !== 0);
    if (matchingGroups.length === 0 && matchingLoans.length === 0) {
      throw new ApiError(400, "nothing_to_settle");
    }

    const idemKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined;
    const result = await runWithIdempotency(idemKey, userId, `settle_all_${key}_${currency}`, async () => {
      const db = await getDb();
      const now = Date.now();
      const today = new Date(now).toISOString().slice(0, 10);
      const settlementIds: string[] = [];
      const repaymentIds: string[] = [];

      let confirmedLoanCount = 0;
      let pendingRepaymentCount = 0;

      await db.transaction(async (tx) => {
        for (const g of matchingGroups) {
          const sid = newId();
          const friendOwesMe = g.netMinor > 0;
          const amount = Math.abs(g.netMinor);
          await tx.insert(settlements).values({
            id: sid,
            tripId: g.tripId,
            currency,
            fromMember: friendOwesMe ? g.friendMemberId : g.myMemberId,
            toMember: friendOwesMe ? g.myMemberId : g.friendMemberId,
            amount,
            date: today,
            method,
            note,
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
              amount,
              currency,
              fromName: friendOwesMe ? friend.name : ctx.viewer.name,
              fromUserId: friendOwesMe ? friend.userId : userId,
              toName: friendOwesMe ? ctx.viewer.name : friend.name,
              toUserId: friendOwesMe ? userId : friend.userId,
            },
            createdAt: now,
          });
          settlementIds.push(sid);
        }

        for (const l of matchingLoans) {
          const repId = newId();
          const amount = Math.abs(l.netMinor);
          const viewerIsLender = l.netMinor > 0;
          await tx.insert(loanRepayments).values({
            id: repId,
            loanId: l.loanId,
            amount,
            date: today,
            method,
            note,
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
            data: { repaymentId: repId, amount, via: "settle_all" },
            createdAt: now,
          });
          if (viewerIsLender) {
            await tx.update(loans).set({ status: "settled", updatedAt: now }).where(eq(loans.id, l.loanId));
            confirmedLoanCount += 1;
          } else {
            pendingRepaymentCount += 1;
          }
          repaymentIds.push(repId);
        }
      });

      if (friend.userId && friend.userId !== userId) {
        void notifyUsersDirect({
          recipientUserIds: [friend.userId],
          title: pendingRepaymentCount > 0 ? "Payment confirmation requested" : "Hisab settled",
          body:
            pendingRepaymentCount > 0
              ? `${ctx.viewer.name} marked ${amountToText(Math.abs(friend.nets[currency] ?? 0), currency)} settled (${pendingRepaymentCount} Udhaar awaiting your confirmation).`
              : `${ctx.viewer.name} settled your ${amountToText(Math.abs(friend.nets[currency] ?? 0), currency)} balance.`,
        });
      }

      return {
        status: 201,
        body: {
          ok: true,
          currency,
          netMinor: friend.nets[currency] ?? 0,
          settledGroupCount: settlementIds.length,
          settledLoanCount: confirmedLoanCount,
          pendingRepaymentCount,
          settlementIds,
          repaymentIds,
        },
      };
    });

    return c.json(result.body, result.status as 201);
  });

  // -------------------------------------------------------------------------
  // Claim Your Dish (Itemized Public Link + Lock & Apply)
  // -------------------------------------------------------------------------
  app.post("/ledger/claim-links", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, createClaimLinkInputSchema);
    await loadTripForUser(body.tripId, userId);

    const db = await getDb();
    const rawToken = newId();
    const tokenHash = await sha256(rawToken);
    const sessionId = newId();
    const now = Date.now();
    const expiresAt = now + 7 * DAY_MS;
    const sealedToken = await sealShareToken(rawToken);

    await db.transaction(async (tx) => {
      await tx.insert(dishClaimSessions).values({
        id: sessionId,
        tripId: body.tripId,
        ownerId: userId,
        merchant: body.merchant,
        date: body.date,
        currency: body.currency,
        receiptKey: body.receiptKey ?? null,
        items: body.items.map((it) => ({
          id: it.id,
          name: it.name,
          qty: it.qty ?? 1,
          priceMinor: it.priceMinor,
        })),
        taxMinor: body.taxMinor,
        tipMinor: body.tipMinor,
        discountMinor: body.discountMinor,
        selections: [],
        locked: false,
        appliedExpenseId: null,
        createdAt: now,
      });

      await tx.insert(publicLinks).values({
        tokenHash,
        kind: "claim",
        ownerId: userId,
        targetType: "claim_session",
        targetId: sessionId,
        meta: { merchant: body.merchant, tripId: body.tripId, sealedToken },
        expiresAt,
        revokedAt: null,
        createdAt: now,
        lastAccessedAt: null,
      });
    });

    const session: DishClaimSession = {
      id: sessionId,
      tripId: body.tripId,
      merchant: body.merchant,
      date: body.date,
      currency: body.currency,
      items: body.items.map((it) => ({ id: it.id, name: it.name, qty: it.qty ?? 1, priceMinor: it.priceMinor })),
      taxMinor: body.taxMinor ?? 0,
      tipMinor: body.tipMinor ?? 0,
      discountMinor: body.discountMinor ?? 0,
      selections: [],
      locked: false,
      appliedExpenseId: null,
      claimUrl: `/claim/${rawToken}`,
      createdAt: now,
    };
    return c.json({ session, token: rawToken, url: `/claim/${rawToken}`, expiresAt }, 201);
  });

  app.get("/ledger/claim-sessions", async (c) => {
    const userId = requireUserId(c);
    const tripId = c.req.query("tripId");
    const db = await getDb();
    const seats = await db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId));
    const myTripIds = new Set(seats.map((s) => s.tripId));
    if (tripId) {
      if (!myTripIds.has(tripId)) throw new ApiError(404, "not_found");
    }
    const targetTripIds = tripId ? [tripId] : [...myTripIds];
    if (targetTripIds.length === 0) return c.json<DishClaimSession[]>([]);

    const rows = await db
      .select()
      .from(dishClaimSessions)
      .where(inArray(dishClaimSessions.tripId, targetTripIds))
      .orderBy(desc(dishClaimSessions.createdAt))
      .limit(30);

    return c.json<DishClaimSession[]>(
      rows.map((sess) => ({
        id: sess.id,
        tripId: sess.tripId,
        merchant: sess.merchant,
        date: sess.date,
        currency: sess.currency,
        items: sess.items,
        taxMinor: sess.taxMinor,
        tipMinor: sess.tipMinor,
        discountMinor: sess.discountMinor,
        selections: sess.selections ?? [],
        locked: sess.locked,
        appliedExpenseId: sess.appliedExpenseId,
        createdAt: sess.createdAt,
      })),
    );
  });

  app.get("/ledger/claim-sessions/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const sess = (await db.select().from(dishClaimSessions).where(eq(dishClaimSessions.id, id)))[0];
    if (!sess) throw new ApiError(404, "not_found");
    await loadTripForUser(sess.tripId, userId);

    const out: DishClaimSession = {
      id: sess.id,
      tripId: sess.tripId,
      merchant: sess.merchant,
      date: sess.date,
      currency: sess.currency,
      items: sess.items,
      taxMinor: sess.taxMinor,
      tipMinor: sess.tipMinor,
      discountMinor: sess.discountMinor,
      selections: sess.selections ?? [],
      locked: sess.locked,
      appliedExpenseId: sess.appliedExpenseId,
      createdAt: sess.createdAt,
    };
    return c.json(out);
  });

  app.post("/ledger/claim-sessions/:id/lock", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readRawJson(c);
    const db = await getDb();
    const sess = (await db.select().from(dishClaimSessions).where(eq(dishClaimSessions.id, id)))[0];
    if (!sess) throw new ApiError(404, "not_found");
    const trip = await loadTripForUser(sess.tripId, userId);
    if (sess.locked && sess.appliedExpenseId) {
      return c.json({ ok: true, expenseId: sess.appliedExpenseId, alreadyLocked: true });
    }

    const members = await loadTripMembers(trip.id);
    if (members.length === 0) throw new ApiError(400, "no_members");
    const myMember = members.find((m) => m.userId === userId) ?? members[0]!;
    const paidByMemberId =
      typeof body.paidByMemberId === "string" && members.some((m) => m.id === body.paidByMemberId)
        ? body.paidByMemberId
        : myMember.id;

    // Resolve selections to tripMembers IDs
    const memberItemClaims: Record<string, string[]> = {};
    for (const m of members) memberItemClaims[m.id] = [];

    for (const sel of sess.selections ?? []) {
      const target =
        members.find((m) => m.id === sel.claimantKey) ??
        members.find((m) => m.name.trim().toLowerCase() === sel.claimantName.trim().toLowerCase());
      const mappedId = target?.id ?? paidByMemberId;
      const set = new Set([...(memberItemClaims[mappedId] ?? []), ...sel.itemIds]);
      memberItemClaims[mappedId] = [...set];
    }

    // Any unclaimed item defaults to all members equally so total bill conservation holds
    const normalizedItems = sess.items.map((it, idx) => ({
      id: it.id ?? `item_${idx}`,
      name: it.name,
      qty: it.qty,
      priceMinor: it.priceMinor,
    }));
    const claimedItemIds = new Set(Object.values(memberItemClaims).flat());
    for (const item of normalizedItems) {
      if (!claimedItemIds.has(item.id)) {
        for (const m of members) {
          memberItemClaims[m.id]!.push(item.id);
        }
      }
    }

    const prorated = prorateReceiptTaxesAndTips(normalizedItems, sess.taxMinor, sess.tipMinor, memberItemClaims);
    const subtotalSum = normalizedItems.reduce((s, it) => s + it.priceMinor, 0);
    const grossTotal = subtotalSum + sess.taxMinor + sess.tipMinor;
    const netTotal = Math.max(1, grossTotal - Math.min(sess.discountMinor, grossTotal - 1));

    const weights = members.map((m) => prorated[m.id]?.totalMinor ?? 0);
    const sumWeights = weights.reduce((s, w) => s + w, 0);
    const owedShares = splitByWeights(
      netTotal,
      sumWeights > 0 ? weights : members.map(() => 1),
    );

    const now = Date.now();
    const expId = newId();
    const actId = newId();
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;

    const shares = members.map((m, i) => ({
      memberId: m.id,
      paid: m.id === paidByMemberId ? netTotal : 0,
      owed: owedShares[i] ?? 0,
    }));

    const nets: Record<string, number> = {};
    for (const s of shares) {
      const uid = members.find((m) => m.id === s.memberId)?.userId;
      if (uid) nets[uid] = s.paid - s.owed;
    }

    await db.transaction(async (tx) => {
      const lockedRows = await tx
        .update(dishClaimSessions)
        .set({ locked: true })
        .where(and(eq(dishClaimSessions.id, sess.id), eq(dishClaimSessions.locked, false)))
        .returning();
      if (lockedRows.length === 0) {
        throw new ApiError(409, "session_locked");
      }

      await tx.insert(expenses).values({
        id: expId,
        tripId: trip.id,
        description: sess.merchant,
        category: "food",
        currency: sess.currency,
        amount: netTotal,
        date: sess.date,
        splitMode: "exact",
        splitInputs: Object.fromEntries(shares.map((s) => [s.memberId, s.owed])),
        receiptKey: sess.receiptKey,
        fromKitty: false,
        hiddenFromMember: null,
        pinTag: null,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
      });

      await tx
        .update(dishClaimSessions)
        .set({ appliedExpenseId: expId })
        .where(eq(dishClaimSessions.id, sess.id));

      await tx.insert(expenseShares).values(
        shares
          .filter((s) => s.paid > 0 || s.owed > 0)
          .map((s) => ({
            expenseId: expId,
            memberId: s.memberId,
            paid: s.paid,
            owed: s.owed,
          })),
      );

      await tx.insert(activity).values({
        id: actId,
        tripId: trip.id,
        actorId: actor.id,
        type: "expense_added",
        data: {
          expenseId: expId,
          description: sess.merchant,
          amount: netTotal,
          currency: sess.currency,
          nets,
        },
        createdAt: now,
      });
    });

    return c.json({ ok: true, expenseId: expId, amount: netTotal, currency: sess.currency }, 201);
  });

  app.delete("/ledger/claim-sessions/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const sess = (await db.select().from(dishClaimSessions).where(eq(dishClaimSessions.id, id)))[0];
    if (!sess) throw new ApiError(404, "not_found");
    await loadTripForUser(sess.tripId, userId);
    if (sess.locked) throw new ApiError(409, "session_locked");
    await db.transaction(async (tx) => {
      await tx
        .update(publicLinks)
        .set({ revokedAt: Date.now() })
        .where(
          and(
            eq(publicLinks.kind, "claim"),
            eq(publicLinks.targetType, "claim_session"),
            eq(publicLinks.targetId, id),
            isNull(publicLinks.revokedAt),
          ),
        );
      await tx.delete(dishClaimSessions).where(eq(dishClaimSessions.id, id));
    });
    return c.json({ ok: true });
  });

  app.post("/public/:token/claim-select", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "claim_select", 30);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || link.kind !== "claim") throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(400, "link_inactive");

    const raw = await readBody(c, dishClaimSelectInputSchema);

    const sess = (await db.select().from(dishClaimSessions).where(eq(dishClaimSessions.id, link.targetId)))[0];
    if (!sess) throw new ApiError(404, "not_found");
    if (sess.locked) throw new ApiError(409, "session_locked");

    const validIds = new Set(sess.items.map((it) => it.id));
    const filteredIds = [...new Set(raw.itemIds.filter((id) => validIds.has(id)))];
    const cleanKey = raw.claimantKey.trim().slice(0, 80);
    const cleanName = raw.claimantName.trim().slice(0, 80);

    // Prevent spoofing another known member's key with a mismatched name
    const existingSlot = (sess.selections ?? []).find((s) => s.claimantKey === cleanKey);
    if (existingSlot && existingSlot.claimantName.toLowerCase() !== cleanName.toLowerCase()) {
      throw new ApiError(409, "claimant_slot_taken");
    }

    const nextSelections: DishClaimSelection[] = [
      ...(sess.selections ?? []).filter((s) => s.claimantKey !== cleanKey),
      { claimantKey: cleanKey, claimantName: cleanName, itemIds: filteredIds },
    ];

    await db
      .update(dishClaimSessions)
      .set({ selections: nextSelections })
      .where(eq(dishClaimSessions.id, sess.id));

    return c.json({ ok: true, selections: nextSelections });
  });

  // -------------------------------------------------------------------------
  // Collections (Money Pots for events, gifts, parties)
  // -------------------------------------------------------------------------
  function buildReminderText(
    col: typeof collections.$inferSelect,
    inviteeName: string,
    tone: ReminderTone,
    lang: "en" | "hi",
    shareUrl: string,
  ): string {
    const amt = col.perHeadAmount ? amountToText(col.perHeadAmount, col.currency) : "";
    const cur = col.currency === "INR" ? "₹" : `${col.currency} `;
    const amtStr = amt ? `${cur}${amt}` : "";
    if (lang === "hi") {
      if (tone === "funny") {
        return `अरे ${inviteeName}! ${col.emoji} ${col.title}${amtStr ? ` (${amtStr})` : ""} का हिस्सा बाकी है — जल्दी भर दो, नहीं तो पार्टी के समोसे गए! ${shareUrl}`;
      }
      if (tone === "firm") {
        return `नमस्ते ${inviteeName}, कृपया ${col.title}${amtStr ? ` के ${amtStr}` : ""} का भुगतान जल्द कर दें${col.deadline ? ` (अंतिम तिथि ${col.deadline})` : ""}: ${shareUrl}`;
      }
      return `हाय ${inviteeName}! ${col.emoji} ${col.title} के लिए छोटा सा रिमाइंडर${amtStr ? ` (${amtStr})` : ""}: ${shareUrl}`;
    }
    if (tone === "funny") {
      return `Hey ${inviteeName}! ${col.emoji} Your share${amtStr ? ` (${amtStr})` : ""} for "${col.title}" is still waiting — chip in before snacks run out! ${shareUrl}`;
    }
    if (tone === "firm") {
      return `Hi ${inviteeName}, quick reminder to send ${amtStr || "your share"} for "${col.title}"${col.deadline ? ` before ${col.deadline}` : ""}: ${shareUrl}`;
    }
    return `Hey ${inviteeName}! Gentle reminder to chip in${amtStr ? ` ${amtStr}` : ""} for ${col.emoji} ${col.title}: ${shareUrl}`;
  }

  async function resolveRole(
    db: Awaited<ReturnType<typeof getDb>>,
    col: typeof collections.$inferSelect,
    userId: string,
  ): Promise<{ role: CollectionRole | null; memberRows: CollectionMember[] }> {
    const rawMembers = await db
      .select()
      .from(collectionMembers)
      .where(eq(collectionMembers.collectionId, col.id));
    const userIds = rawMembers.map((m) => m.userId);
    const memberUsers = userIds.length > 0 ? await db.select().from(users).where(inArray(users.id, userIds)) : [];
    const nameMap = new Map(memberUsers.map((u) => [u.id, u.name]));
    const memberRows: CollectionMember[] = rawMembers.map((m) => ({
      id: m.id,
      collectionId: m.collectionId,
      userId: m.userId,
      name: nameMap.get(m.userId) ?? "Treasurer",
      role: m.role,
      createdAt: m.createdAt,
    }));

    if (col.ownerId === userId) return { role: "organiser", memberRows };
    const foundRole = memberRows.find((m) => m.userId === userId);
    if (foundRole) return { role: foundRole.role, memberRows };

    const [contribHit, tripHit] = await Promise.all([
      db
        .select({ id: collectionContributions.id })
        .from(collectionContributions)
        .where(
          and(
            eq(collectionContributions.collectionId, col.id),
            eq(collectionContributions.contributorUserId, userId),
            isNull(collectionContributions.deletedAt),
          ),
        )
        .limit(1),
      col.tripId
        ? db
            .select({ id: tripMembers.id })
            .from(tripMembers)
            .where(and(eq(tripMembers.tripId, col.tripId), eq(tripMembers.userId, userId)))
            .limit(1)
        : Promise.resolve([]),
    ]);
    if (contribHit.length > 0 || tripHit.length > 0) return { role: "contributor", memberRows };
    return { role: null, memberRows };
  }

  app.get("/ledger/collections", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();

    const [ownedRows, contribHits, membershipHits, roleHits] = await Promise.all([
      db.select({ id: collections.id }).from(collections).where(and(eq(collections.ownerId, userId), isNull(collections.deletedAt))),
      db
        .select({ collectionId: collectionContributions.collectionId })
        .from(collectionContributions)
        .where(and(eq(collectionContributions.contributorUserId, userId), isNull(collectionContributions.deletedAt))),
      db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId)),
      db.select({ collectionId: collectionMembers.collectionId }).from(collectionMembers).where(eq(collectionMembers.userId, userId)),
    ]);

    const memberTripIds = [...new Set(membershipHits.map((m) => m.tripId))];
    const groupCols =
      memberTripIds.length > 0
        ? await db
            .select({ id: collections.id })
            .from(collections)
            .where(and(inArray(collections.tripId, memberTripIds), isNull(collections.deletedAt)))
        : [];

    const accessibleIds = [
      ...new Set([
        ...ownedRows.map((r) => r.id),
        ...contribHits.map((r) => r.collectionId),
        ...groupCols.map((r) => r.id),
        ...roleHits.map((r) => r.collectionId),
      ]),
    ];
    if (accessibleIds.length === 0) return c.json<Collection[]>([]);

    const rows = await db
      .select()
      .from(collections)
      .where(and(inArray(collections.id, accessibleIds), isNull(collections.deletedAt)))
      .orderBy(desc(collections.createdAt));

    if (rows.length === 0) return c.json<Collection[]>([]);
    const activeIds = rows.map((r) => r.id);
    const ownerIds = [...new Set(rows.map((r) => r.ownerId))];
    const tripIds = [...new Set(rows.map((r) => r.tripId).filter((t): t is string => Boolean(t)))];
    const [ownerRows, tripRows, contribRows, inviteeRows, memberRows, activeLinks] = await Promise.all([
      db.select().from(users).where(inArray(users.id, ownerIds)),
      tripIds.length > 0
        ? db
            .select({ id: trips.id, name: trips.name })
            .from(trips)
            .where(and(inArray(trips.id, tripIds), isNull(trips.deletedAt)))
        : Promise.resolve([]),
      db
        .select()
        .from(collectionContributions)
        .where(and(inArray(collectionContributions.collectionId, activeIds), isNull(collectionContributions.deletedAt)))
        .orderBy(desc(collectionContributions.createdAt)),
      db
        .select()
        .from(collectionInvitees)
        .where(inArray(collectionInvitees.collectionId, activeIds))
        .orderBy(asc(collectionInvitees.createdAt)),
      db.select().from(collectionMembers).where(inArray(collectionMembers.collectionId, activeIds)),
      db
        .select()
        .from(publicLinks)
        .where(
          and(
            eq(publicLinks.kind, "collection"),
            eq(publicLinks.targetType, "collection"),
            inArray(publicLinks.targetId, activeIds),
            isNull(publicLinks.revokedAt),
          ),
        ),
    ]);

    const nowMs = Date.now();
    const urlByColId = new Map<string, string>();
    for (const l of activeLinks) {
      if (l.expiresAt < nowMs || urlByColId.has(l.targetId)) continue;
      const rawTok = await unsealShareToken(l.meta);
      if (rawTok) urlByColId.set(l.targetId, `/c/${rawTok}`);
    }

    const roleMemberUids = [...new Set(memberRows.map((m) => m.userId))];
    const roleUsers = roleMemberUids.length > 0 ? await db.select().from(users).where(inArray(users.id, roleMemberUids)) : [];
    const userNameMap = new Map(roleUsers.map((u) => [u.id, u.name]));

    const ownerMap = new Map(ownerRows.map((u) => [u.id, u]));
    const tripMap = new Map(tripRows.map((t) => [t.id, t.name]));
    const byCol = new Map<string, CollectionContribution[]>();
    for (const r of contribRows) {
      const arr = byCol.get(r.collectionId) ?? [];
      arr.push(mapContribution(r));
      byCol.set(r.collectionId, arr);
    }
    const invByCol = new Map<string, CollectionInvitee[]>();
    for (const r of inviteeRows) {
      const arr = invByCol.get(r.collectionId) ?? [];
      arr.push(mapInvitee(r));
      invByCol.set(r.collectionId, arr);
    }
    const memByCol = new Map<string, CollectionMember[]>();
    for (const r of memberRows) {
      const arr = memByCol.get(r.collectionId) ?? [];
      arr.push({
        id: r.id,
        collectionId: r.collectionId,
        userId: r.userId,
        name: userNameMap.get(r.userId) ?? "Treasurer",
        role: r.role,
        createdAt: r.createdAt,
      });
      memByCol.set(r.collectionId, arr);
    }

    return c.json<Collection[]>(
      rows.map((r) => {
        const owner = ownerMap.get(r.ownerId);
        const colMembers = memByCol.get(r.id) ?? [];
        const myRole: CollectionRole =
          r.ownerId === userId
            ? "organiser"
            : colMembers.some((m) => m.userId === userId)
              ? colMembers.find((m) => m.userId === userId)!.role
              : "contributor";
        const summarized = summarizeCollection(
          r,
          owner?.name ?? "Organiser",
          owner?.upiId ?? null,
          owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
          byCol.get(r.id) ?? [],
          {
            viewerId: userId,
            tripName: r.tripId ? (tripMap.get(r.tripId) ?? null) : null,
            invitees: invByCol.get(r.id) ?? [],
            members: colMembers,
            role: myRole,
          },
        );
        const pubUrl = urlByColId.get(r.id);
        if (pubUrl) summarized.publicTokenUrl = pubUrl;
        return summarized;
      }),
    );
  });

  app.post("/ledger/collections", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, createCollectionInputSchema);
    if (body.startDate && body.deadline && body.deadline < body.startDate) {
      throw new ApiError(400, "invalid_date_range");
    }
    const idem = await runWithIdempotency(body.idempotencyKey, userId, "create_collection", async () => {
      const db = await getDb();
      let tripName: string | null = null;
      if (body.tripId) {
        const trip = await loadTripForUser(body.tripId, userId);
        tripName = trip.name;
      }
      const owner = (await db.select().from(users).where(eq(users.id, userId)))[0];
      const id = newId();
      const rawToken = newId();
      const tokenHash = await sha256(rawToken);
      const now = Date.now();
      const expiresAt = collectionExpiryMs(body.deadline, now);
      const emoji = resolveOccasionEmoji(body.occasion, body.emoji);
      const sealedToken = await sealShareToken(rawToken);

      await db.transaction(async (tx) => {
        await tx.insert(collections).values({
          id,
          tripId: body.tripId ?? null,
          ownerId: userId,
          title: body.title,
          description: body.description ?? null,
          occasion: body.occasion ?? "other",
          emoji,
          surprise: body.surprise === true,
          mode: body.mode,
          currency: body.currency,
          targetAmount: body.targetAmount ?? null,
          perHeadAmount: body.perHeadAmount ?? null,
          startDate: body.startDate ?? null,
          deadline: body.deadline ?? null,
          status: "open",
          createdAt: now,
          closedAt: null,
          reopenUntil: null,
          deletedAt: null,
        });
        await tx.insert(collectionMembers).values({
          id: newId(),
          collectionId: id,
          userId,
          role: "organiser",
          createdAt: now,
        });
        await tx.insert(publicLinks).values({
          tokenHash,
          kind: "collection",
          ownerId: userId,
          targetType: "collection",
          targetId: id,
          meta: { title: body.title, currency: body.currency, sealedToken },
          expiresAt,
          revokedAt: null,
          createdAt: now,
          lastAccessedAt: null,
        });
        if (body.invitees && body.invitees.length > 0) {
          for (const inv of body.invitees) {
            await tx.insert(collectionInvitees).values({
              id: newId(),
              collectionId: id,
              name: inv.name,
              phone: inv.phone ?? null,
              email: inv.email ?? null,
              userId: null,
              status: "invited",
              pledgeDate: null,
              lastRemindedAt: null,
              reminderCount: 0,
              createdAt: now,
            });
          }
        }
      });

      const [createdRow] = await db.select().from(collections).where(eq(collections.id, id));
      const invRows = await db.select().from(collectionInvitees).where(eq(collectionInvitees.collectionId, id));
      const col = summarizeCollection(
        createdRow!,
        owner?.name ?? "Organiser",
        owner?.upiId ?? null,
        owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
        [],
        { viewerId: userId, tripName, invitees: invRows.map(mapInvitee), members: [], role: "organiser" },
      );
      col.publicTokenUrl = `/c/${rawToken}`;
      publishSyncEvent([userId], { kind: "collection", resourceId: id, action: "created" });
      return { status: 201, body: { collection: col, token: rawToken, url: `/c/${rawToken}`, expiresAt } };
    });

    return c.json(idem.body, idem.status as 201);
  });

  app.get("/ledger/collections/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");

    const { role, memberRows } = await resolveRole(db, row, userId);
    if (!role) throw new ApiError(404, "not_found");

    const [[owner], contribs, inviteeRows, tripRow, linkRow] = await Promise.all([
      db.select().from(users).where(eq(users.id, row.ownerId)),
      db
        .select()
        .from(collectionContributions)
        .where(and(eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt)))
        .orderBy(desc(collectionContributions.createdAt)),
      db
        .select()
        .from(collectionInvitees)
        .where(eq(collectionInvitees.collectionId, row.id))
        .orderBy(asc(collectionInvitees.createdAt)),
      row.tripId ? db.select().from(trips).where(and(eq(trips.id, row.tripId), isNull(trips.deletedAt))) : Promise.resolve([]),
      db
        .select()
        .from(publicLinks)
        .where(
          and(
            eq(publicLinks.kind, "collection"),
            eq(publicLinks.targetType, "collection"),
            eq(publicLinks.targetId, row.id),
            isNull(publicLinks.revokedAt),
          ),
        )
        .orderBy(desc(publicLinks.createdAt)),
    ]);

    const activeLink = linkRow[0];
    const resolvedToken =
      activeLink && activeLink.expiresAt >= Date.now() ? await unsealShareToken(activeLink.meta) : null;

    const col = summarizeCollection(
      row,
      owner?.name ?? "Organiser",
      owner?.upiId ?? null,
      owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
      contribs.map(mapContribution),
      {
        viewerId: userId,
        tripName: tripRow[0]?.name ?? null,
        invitees: inviteeRows.map(mapInvitee),
        members: memberRows,
        role,
      },
    );
    if (resolvedToken) {
      col.publicTokenUrl = `/c/${resolvedToken}`;
    }

    return c.json<Collection>(col);
  });

  app.get("/ledger/collections/:id/items", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const tab = (c.req.query("tab") ?? "all") as "all" | "paid" | "pending" | "spent";
    const cursor = Number(c.req.query("cursor") ?? "0") || 0;
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? "25") || 25));
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");

    const { role } = await resolveRole(db, row, userId);
    if (!role) throw new ApiError(404, "not_found");

    const canManage = role === "organiser" || role === "treasurer";
    const hideSurprise = row.surprise && !canManage;

    if (tab === "pending") {
      const inviteeRows = hideSurprise
        ? []
        : await db
            .select()
            .from(collectionInvitees)
            .where(eq(collectionInvitees.collectionId, row.id))
            .orderBy(asc(collectionInvitees.createdAt));
      const pendingInv = inviteeRows.filter((i) => i.status !== "paid").map(mapInvitee);
      const slice = pendingInv.slice(cursor, cursor + limit);
      return c.json({
        tab,
        items: slice,
        nextCursor: cursor + slice.length < pendingInv.length ? String(cursor + slice.length) : null,
      });
    }

    const contribs = await db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt)))
      .orderBy(desc(collectionContributions.createdAt));

    const visible = contribs
      .filter((ct) => !hideSurprise || ct.contributorUserId === userId)
      .filter((ct) => {
        if (tab === "paid") return !ct.isSpend;
        if (tab === "spent") return ct.isSpend;
        return true;
      })
      .map(mapContribution);
    const slice = visible.slice(cursor, cursor + limit);
    return c.json({
      tab,
      items: slice,
      nextCursor: cursor + slice.length < visible.length ? String(cursor + slice.length) : null,
    });
  });

  app.post("/ledger/collections/:id/share-link", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const rawBody = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const rotate = Boolean(rawBody && rawBody.rotate === true);
    const now = Date.now();
    const expiresAt = collectionExpiryMs(row.deadline, now);

    const link = await ensureCanonicalPublicLink({
      db,
      ownerId: userId,
      kind: "collection",
      targetType: "collection",
      targetId: row.id,
      expiresAt,
      meta: { title: row.title, currency: row.currency },
      rotate,
    });

    return c.json({ token: link.token, url: link.url, expiresAt: link.expiresAt }, 201);
  });

  app.post("/ledger/collections/:id/create-group", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const [owner] = await db.select().from(users).where(eq(users.id, userId));
    if (!owner) throw new ApiError(401, "not_signed_in");

    const contribs = await db.select().from(collectionContributions).where(eq(collectionContributions.collectionId, row.id));
    const contribUserIds = [...new Set(contribs.map((ct) => ct.contributorUserId).filter((uid): uid is string => Boolean(uid && uid !== userId)))];
    const contribUsers = contribUserIds.length > 0 ? await db.select().from(users).where(inArray(users.id, contribUserIds)) : [];

    if (row.tripId) {
      const existingTrip = (await db.select().from(trips).where(and(eq(trips.id, row.tripId), isNull(trips.deletedAt))))[0];
      if (existingTrip) {
        for (const u of contribUsers) {
          await ensureUserInTrip(db, existingTrip.id, u);
        }
        const audience = await collectionAudienceUserIds(db, row);
        publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "group_synced" });
        publishSyncEvent(audience, { kind: "trip", resourceId: existingTrip.id, action: "updated" });
        return c.json({ tripId: existingTrip.id, created: false });
      }
    }

    const tripId = newId();
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.insert(trips).values({
        id: tripId,
        name: row.title,
        type: "other",
        destination: null,
        currency: row.currency,
        budgetMinor: row.targetAmount ?? null,
        inviteToken: newId(),
        startDate: row.startDate ?? null,
        endDate: row.deadline ?? null,
        createdBy: userId,
        createdAt: now,
      });
      await tx.insert(tripMembers).values({
        id: newId(),
        tripId,
        userId: owner.id,
        name: owner.name,
        email: owner.email,
        createdAt: now,
      });
      for (const u of contribUsers) {
        await tx.insert(tripMembers).values({
          id: newId(),
          tripId,
          userId: u.id,
          name: u.name,
          email: u.email,
          createdAt: now,
        });
      }
      await tx.insert(activity).values({
        id: newId(),
        tripId,
        actorId: userId,
        type: "group_created",
        data: { name: row.title },
        createdAt: now,
      });
      await tx.update(collections).set({ tripId }).where(eq(collections.id, row.id));
    });

    const audience = [userId, ...contribUserIds];
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "group_created" });
    publishSyncEvent(audience, { kind: "trip", resourceId: tripId, action: "created" });
    if (contribUserIds.length > 0) {
      void notifyUsersDirect({
        recipientUserIds: contribUserIds,
        channel: "group",
        title: `Group created: ${row.title}`,
        body: `${owner.name} linked a shared group for "${row.title}" so you can track expenses and split bills together.`,
        url: `/trips/${tripId}`,
      });
    }
    return c.json({ tripId, created: true }, 201);
  });

  async function markInviteePaid(
    db: Awaited<ReturnType<typeof getDb>>,
    collectionId: string,
    inviteeId: string | null | undefined,
    contributorName: string,
    userId: string | null,
  ) {
    const invs = await db.select().from(collectionInvitees).where(eq(collectionInvitees.collectionId, collectionId));
    const match =
      (inviteeId ? invs.find((i) => i.id === inviteeId) : undefined) ??
      (userId ? invs.find((i) => i.userId === userId) : undefined) ??
      invs.find((i) => i.name.trim().toLowerCase() === contributorName.trim().toLowerCase());
    if (match && match.status !== "paid") {
      await db
        .update(collectionInvitees)
        .set({ status: "paid", ...(userId && !match.userId ? { userId } : {}) })
        .where(eq(collectionInvitees.id, match.id));
    }
  }

  app.patch("/ledger/collections/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const body = await readRawJson(c);
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 100) : row.title;
    const description =
      body.description === undefined
        ? row.description
        : body.description === null || String(body.description).trim() === ""
          ? null
          : String(body.description).trim().slice(0, 300);
    const occasion =
      typeof body.occasion === "string" && COLLECTION_OCCASIONS.includes(body.occasion as CollectionOccasion)
        ? (body.occasion as CollectionOccasion)
        : (row.occasion as CollectionOccasion);
    const emoji =
      body.emoji !== undefined
        ? resolveOccasionEmoji(occasion, typeof body.emoji === "string" ? body.emoji : null)
        : body.occasion !== undefined
          ? resolveOccasionEmoji(occasion)
          : row.emoji;
    const surprise = typeof body.surprise === "boolean" ? body.surprise : row.surprise;
    const startDate =
      body.startDate === undefined
        ? row.startDate
        : body.startDate === null || body.startDate === ""
          ? null
          : isoDateSchema.parse(String(body.startDate).slice(0, 10));
    const deadline =
      body.deadline === undefined
        ? row.deadline
        : body.deadline === null || body.deadline === ""
          ? null
          : isoDateSchema.parse(String(body.deadline).slice(0, 10));
    if (startDate && deadline && deadline < startDate) {
      throw new ApiError(400, "invalid_date_range");
    }
    const targetAmount =
      body.targetAmount === undefined
        ? row.targetAmount
        : body.targetAmount === null
          ? null
          : minorAmountSchema.parse(body.targetAmount);
    const perHeadAmount =
      body.perHeadAmount === undefined
        ? row.perHeadAmount
        : body.perHeadAmount === null
          ? null
          : minorAmountSchema.parse(body.perHeadAmount);
    let tripId = row.tripId;
    if (body.tripId !== undefined) {
      if (body.tripId === null || body.tripId === "") {
        tripId = null;
      } else {
        await loadTripForUser(String(body.tripId), userId);
        tripId = String(body.tripId);
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(collections)
        .set({ title, description, occasion, emoji, surprise, startDate, deadline, targetAmount, perHeadAmount, tripId })
        .where(eq(collections.id, id));
      if (body.deadline !== undefined) {
        await tx
          .update(publicLinks)
          .set({ expiresAt: collectionExpiryMs(deadline) })
          .where(
            and(
              eq(publicLinks.kind, "collection"),
              eq(publicLinks.targetType, "collection"),
              eq(publicLinks.targetId, row.id),
              isNull(publicLinks.revokedAt),
            ),
          );
      }
    });
    const audience = await collectionAudienceUserIds(db, { ...row, tripId });
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "updated" });
    return c.json({ ok: true });
  });

  app.delete("/ledger/collections/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(publicLinks)
        .set({ revokedAt: now })
        .where(and(eq(publicLinks.targetType, "collection"), eq(publicLinks.targetId, row.id), isNull(publicLinks.revokedAt)));
      await tx.update(collections).set({ deletedAt: now }).where(eq(collections.id, row.id));
    });
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "deleted" });
    return c.json({ ok: true, undoUntil: now + 15_000 });
  });

  app.post("/ledger/collections/:id/restore", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");
    if (!row.deletedAt) return c.json({ ok: true });

    await db.transaction(async (tx) => {
      await tx.update(collections).set({ deletedAt: null }).where(eq(collections.id, row.id));
      const existingActive = await tx
        .select({ tokenHash: publicLinks.tokenHash })
        .from(publicLinks)
        .where(
          and(
            eq(publicLinks.ownerId, row.ownerId),
            eq(publicLinks.kind, "collection"),
            eq(publicLinks.targetType, "collection"),
            eq(publicLinks.targetId, row.id),
            isNull(publicLinks.revokedAt),
          ),
        )
        .limit(1);
      if (existingActive.length === 0) {
        const latestRevoked = (
          await tx
            .select({ tokenHash: publicLinks.tokenHash })
            .from(publicLinks)
            .where(
              and(
                eq(publicLinks.ownerId, row.ownerId),
                eq(publicLinks.kind, "collection"),
                eq(publicLinks.targetType, "collection"),
                eq(publicLinks.targetId, row.id),
              ),
            )
            .orderBy(desc(publicLinks.createdAt))
            .limit(1)
        )[0];
        if (latestRevoked) {
          await tx.update(publicLinks).set({ revokedAt: null }).where(eq(publicLinks.tokenHash, latestRevoked.tokenHash));
        }
      }
    });
    publishSyncEvent([userId], { kind: "collection", resourceId: row.id, action: "restored" });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/contributions", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readBody(c, collectionContribInputSchema);
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");
    if (effectiveCollectionStatus(row) === "closed") throw new ApiError(400, "collection_closed");

    const cid = newId();
    const now = Date.now();
    const isSpend = body.isSpend === true;
    await db.insert(collectionContributions).values({
      id: cid,
      collectionId: row.id,
      contributorUserId: null,
      contributorName: body.contributorName,
      amount: body.amount,
      method: body.method,
      reference: body.reference ?? null,
      note: body.note ?? null,
      receiptKey: body.receiptKey ?? null,
      inviteeId: body.inviteeId ?? null,
      entryKind: isSpend ? "spend" : "contribution",
      isSpend,
      status: "confirmed",
      createdAt: now,
      resolvedAt: now,
      deletedAt: null,
    });
    if (!isSpend) {
      await markInviteePaid(db, row.id, body.inviteeId, body.contributorName, null);
    }

    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: isSpend ? "spend_logged" : "contrib_logged" });
    if (isSpend) {
      const recipients = audience.filter((uid) => uid !== userId);
      if (recipients.length > 0) {
        void notifyUsersDirect({
          recipientUserIds: recipients,
          channel: "expense",
          title: `Pot spent in ${row.title}`,
          body: `${amountToText(body.amount, row.currency)} spent for "${body.note || body.contributorName}" in ${row.title}.`,
          url: `/collections/${row.id}`,
        });
      }
    }

    return c.json({ id: cid, status: "confirmed" }, 201);
  });

  app.patch("/ledger/collections/:id/contributions/:contribId", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const contrib = (
      await db
        .select()
        .from(collectionContributions)
        .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt)))
    )[0];
    if (!contrib) throw new ApiError(404, "not_found");

    const body = await readRawJson(c);
    const contributorName =
      typeof body.contributorName === "string" && body.contributorName.trim()
        ? body.contributorName.trim().slice(0, 80)
        : contrib.contributorName;
    const amount = body.amount !== undefined ? minorAmountSchema.parse(body.amount) : contrib.amount;
    const method =
      typeof body.method === "string" && PAYMENT_METHODS.includes(body.method as PaymentMethod)
        ? (body.method as PaymentMethod)
        : (contrib.method as PaymentMethod);
    const note =
      body.note === undefined ? contrib.note : body.note === null || String(body.note).trim() === "" ? null : String(body.note).trim().slice(0, 200);
    const reference =
      body.reference === undefined
        ? contrib.reference
        : body.reference === null || String(body.reference).trim() === ""
          ? null
          : String(body.reference).trim().slice(0, 80);

    await db
      .update(collectionContributions)
      .set({ contributorName, amount, method, note, reference })
      .where(eq(collectionContributions.id, contribId));

    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "contrib_updated" });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/contributions/:contribId/confirm", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const contrib = (await db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt))))[0];
    if (!contrib) throw new ApiError(404, "not_found");
    if (contrib.status === "confirmed") return c.json({ ok: true, status: "confirmed" });
    if (contrib.status !== "pending") throw new ApiError(409, "already_resolved");

    await db
      .update(collectionContributions)
      .set({ status: "confirmed", resolvedAt: Date.now() })
      .where(eq(collectionContributions.id, contribId));
    if (!contrib.isSpend) {
      await markInviteePaid(db, row.id, contrib.inviteeId, contrib.contributorName, contrib.contributorUserId);
    }

    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "contrib_confirmed" });
    publishSyncEvent([row.ownerId], { kind: "today", resourceId: row.id, action: "contrib_confirmed" });
    if (contrib.contributorUserId) {
      void notifyUsersDirect({
        recipientUserIds: [contrib.contributorUserId],
        channel: "payment",
        title: `Payment confirmed · ${row.title}`,
        body: `Your ${amountToText(contrib.amount, row.currency)} payment for ${row.title} was confirmed.`,
        url: `/collections/${row.id}`,
      });
    }
    return c.json({ ok: true, status: "confirmed" });
  });

  app.post("/ledger/collections/:id/contributions/:contribId/reject", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const contrib = (await db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt))))[0];
    if (!contrib) throw new ApiError(404, "not_found");
    if (contrib.status !== "pending") throw new ApiError(409, "already_resolved");

    await db
      .update(collectionContributions)
      .set({ status: "rejected", resolvedAt: Date.now() })
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id)));

    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "contrib_rejected" });
    publishSyncEvent([row.ownerId], { kind: "today", resourceId: row.id, action: "contrib_rejected" });
    if (contrib.contributorUserId) {
      void notifyUsersDirect({
        recipientUserIds: [contrib.contributorUserId],
        channel: "payment",
        title: `Payment not received · ${row.title}`,
        body: `Your ${amountToText(contrib.amount, row.currency)} claim for ${row.title} was declined by the organiser.`,
        url: `/collections/${row.id}`,
      });
    }
    return c.json({ ok: true, status: "rejected" });
  });

  app.post("/ledger/collections/:id/contributions/:contribId/thank", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");
    const contrib = (
      await db
        .select()
        .from(collectionContributions)
        .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt)))
    )[0];
    if (!contrib) throw new ApiError(404, "not_found");
    if (contrib.contributorUserId) {
      void notifyUsersDirect({
        recipientUserIds: [contrib.contributorUserId],
        channel: "payment",
        title: `❤️ Thanks for chipping in!`,
        body: `The organiser thanked you for contributing to ${row.emoji} ${row.title}.`,
        url: `/collections/${row.id}`,
      });
    }
    return c.json({ ok: true, sent: Boolean(contrib.contributorUserId) });
  });

  app.delete("/ledger/collections/:id/contributions/:contribId", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const now = Date.now();
    const deleted = await db
      .update(collectionContributions)
      .set({ deletedAt: now })
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt)))
      .returning();
    if (deleted.length === 0) throw new ApiError(404, "not_found");
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "contrib_deleted" });
    return c.json({ ok: true, undoUntil: now + 10_000 });
  });

  app.post("/ledger/collections/:id/contributions/:contribId/restore", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const restored = await db
      .update(collectionContributions)
      .set({ deletedAt: null })
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id)))
      .returning();
    if (restored.length === 0) throw new ApiError(404, "not_found");
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "contrib_restored" });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/close", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const now = Date.now();
    const reopenUntil = now + DAY_MS;
    await db
      .update(collections)
      .set({ status: "closed", closedAt: now, reopenUntil })
      .where(eq(collections.id, row.id));
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "closed" });
    return c.json({ ok: true, status: "closed", reopenUntil });
  });

  app.post("/ledger/collections/:id/reopen", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");
    if (row.status !== "closed") return c.json({ ok: true, status: "open" });
    if (row.reopenUntil && row.reopenUntil < Date.now()) {
      throw new ApiError(400, "reopen_window_expired");
    }
    const now = Date.now();
    const nextDeadline = row.deadline && row.deadline < todayIso() ? todayIso() : row.deadline;
    await db.transaction(async (tx) => {
      await tx
        .update(collections)
        .set({ status: "open", closedAt: null, reopenUntil: null, deadline: nextDeadline })
        .where(eq(collections.id, row.id));
      await tx
        .update(publicLinks)
        .set({ expiresAt: collectionExpiryMs(nextDeadline, now) })
        .where(
          and(
            eq(publicLinks.kind, "collection"),
            eq(publicLinks.targetType, "collection"),
            eq(publicLinks.targetId, row.id),
            isNull(publicLinks.revokedAt),
          ),
        );
    });
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "reopened" });
    return c.json({ ok: true, status: "open" });
  });

  app.post("/ledger/collections/:id/duplicate", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const newColId = newId();
    const rawToken = newId();
    const tokenHash = await sha256(rawToken);
    const now = Date.now();
    const expiresAt = collectionExpiryMs(row.deadline, now);
    const sealedToken = await sealShareToken(rawToken);
    const existingInvitees = await db.select().from(collectionInvitees).where(eq(collectionInvitees.collectionId, row.id));

    await db.transaction(async (tx) => {
      await tx.insert(collections).values({
        id: newColId,
        tripId: row.tripId,
        ownerId: userId,
        title: `${row.title} (Copy)`.slice(0, 100),
        description: row.description,
        occasion: row.occasion,
        emoji: row.emoji,
        surprise: row.surprise,
        mode: row.mode,
        currency: row.currency,
        targetAmount: row.targetAmount,
        perHeadAmount: row.perHeadAmount,
        startDate: todayIso(),
        deadline: row.deadline && row.deadline >= todayIso() ? row.deadline : null,
        status: "open",
        createdAt: now,
        closedAt: null,
        reopenUntil: null,
        deletedAt: null,
      });
      await tx.insert(collectionMembers).values({
        id: newId(),
        collectionId: newColId,
        userId,
        role: "organiser",
        createdAt: now,
      });
      await tx.insert(publicLinks).values({
        tokenHash,
        kind: "collection",
        ownerId: userId,
        targetType: "collection",
        targetId: newColId,
        meta: { title: `${row.title} (Copy)`, currency: row.currency, sealedToken },
        expiresAt,
        revokedAt: null,
        createdAt: now,
        lastAccessedAt: null,
      });
      for (const inv of existingInvitees) {
        await tx.insert(collectionInvitees).values({
          id: newId(),
          collectionId: newColId,
          name: inv.name,
          phone: inv.phone,
          email: inv.email,
          userId: inv.userId,
          status: "invited",
          pledgeDate: null,
          lastRemindedAt: null,
          reminderCount: 0,
          createdAt: now,
        });
      }
    });
    publishSyncEvent([userId], { kind: "collection", resourceId: newColId, action: "duplicated" });
    return c.json({ id: newColId, url: `/c/${rawToken}` }, 201);
  });

  app.post("/ledger/collections/:id/invitees", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const raw = await readRawJson(c);
    const list = Array.isArray(raw.invitees) ? raw.invitees : [raw];
    const parsed = list.map((item) => collectionInviteeInputSchema.parse(item));
    const now = Date.now();
    const created: CollectionInvitee[] = [];
    for (const inv of parsed) {
      const iid = newId();
      await db.insert(collectionInvitees).values({
        id: iid,
        collectionId: row.id,
        name: inv.name,
        phone: inv.phone ?? null,
        email: inv.email ?? null,
        userId: null,
        status: "invited",
        pledgeDate: null,
        lastRemindedAt: null,
        reminderCount: 0,
        createdAt: now,
      });
      created.push({
        id: iid,
        collectionId: row.id,
        name: inv.name,
        phone: inv.phone ?? null,
        email: inv.email ?? null,
        userId: null,
        status: "invited",
        pledgeDate: null,
        lastRemindedAt: null,
        reminderCount: 0,
        createdAt: now,
      });
    }
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "invitees_added" });
    return c.json({ invitees: created }, 201);
  });

  app.patch("/ledger/collections/:id/invitees/:inviteeId", async (c) => {
    const userId = requireUserId(c);
    const { id, inviteeId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const inv = (
      await db
        .select()
        .from(collectionInvitees)
        .where(and(eq(collectionInvitees.id, inviteeId), eq(collectionInvitees.collectionId, row.id)))
    )[0];
    if (!inv) throw new ApiError(404, "not_found");
    const raw = await readRawJson(c);
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : inv.name;
    const status =
      raw.status === "invited" || raw.status === "pledged" || raw.status === "paid" ? raw.status : inv.status;
    const pledgeDate =
      raw.pledgeDate === undefined
        ? inv.pledgeDate
        : raw.pledgeDate === null || raw.pledgeDate === ""
          ? null
          : isoDateSchema.parse(String(raw.pledgeDate).slice(0, 10));

    await db
      .update(collectionInvitees)
      .set({ name, status, pledgeDate })
      .where(eq(collectionInvitees.id, inviteeId));
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "invitee_updated" });
    return c.json({ ok: true });
  });

  app.delete("/ledger/collections/:id/invitees/:inviteeId", async (c) => {
    const userId = requireUserId(c);
    const { id, inviteeId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");
    await db
      .delete(collectionInvitees)
      .where(and(eq(collectionInvitees.id, inviteeId), eq(collectionInvitees.collectionId, row.id)));
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "invitee_deleted" });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/remind", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const { role } = await resolveRole(db, row, userId);
    if (role !== "organiser" && role !== "treasurer") throw new ApiError(403, "organiser_only");

    const raw = await readRawJson(c);
    const tone: ReminderTone =
      typeof raw.tone === "string" && REMINDER_TONES.includes(raw.tone as ReminderTone)
        ? (raw.tone as ReminderTone)
        : "polite";
    const shareUrl = typeof raw.shareUrl === "string" && raw.shareUrl ? raw.shareUrl : `/collections/${row.id}`;
    const lang: "en" | "hi" = raw.lang === "hi" ? "hi" : "en";
    const inviteeIds: string[] | null = Array.isArray(raw.inviteeIds)
      ? raw.inviteeIds.filter((x): x is string => typeof x === "string")
      : null;

    const allInvitees = await db.select().from(collectionInvitees).where(eq(collectionInvitees.collectionId, row.id));
    const pendingInvitees = allInvitees.filter(
      (i) => i.status !== "paid" && (!inviteeIds || inviteeIds.includes(i.id)),
    );

    const now = Date.now();
    const items: { inviteeId: string; name: string; text: string; whatsappUrl: string }[] = [];
    let skippedCapped = 0;

    for (const inv of pendingInvitees) {
      if (inv.reminderCount >= 3) {
        skippedCapped += 1;
        continue;
      }
      const nextCount = inv.reminderCount + 1;
      await db
        .update(collectionInvitees)
        .set({ reminderCount: nextCount, lastRemindedAt: now })
        .where(eq(collectionInvitees.id, inv.id));

      const text = buildReminderText(row, inv.name, tone, lang, shareUrl);
      const digits = (inv.phone ?? "").replace(/\D/g, "");
      const whatsappUrl = digits
        ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
      items.push({ inviteeId: inv.id, name: inv.name, text, whatsappUrl });

      if (inv.userId) {
        void notifyUsersDirect({
          recipientUserIds: [inv.userId],
          channel: "payment",
          title: `Reminder · ${row.title}`,
          body: text,
          url: `/collections/${row.id}`,
        });
      }
    }

    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "reminded" });
    return c.json({ sentCount: items.length, skippedCapped, items });
  });

  app.post("/ledger/collections/:id/members", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const raw = await readRawJson(c);
    const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
    const targetUid = typeof raw.userId === "string" ? raw.userId.trim() : "";
    const targetUser = targetUid
      ? (await db.select().from(users).where(eq(users.id, targetUid)))[0]
      : email
        ? (await db.select().from(users).where(eq(users.email, email)))[0]
        : undefined;
    if (!targetUser) throw new ApiError(404, "not_found");
    if (targetUser.id === row.ownerId) return c.json({ ok: true });

    const existing = await db
      .select()
      .from(collectionMembers)
      .where(and(eq(collectionMembers.collectionId, row.id), eq(collectionMembers.userId, targetUser.id)));
    if (existing.length === 0) {
      await db.insert(collectionMembers).values({
        id: newId(),
        collectionId: row.id,
        userId: targetUser.id,
        role: "treasurer",
        createdAt: Date.now(),
      });
    }
    publishSyncEvent([userId, targetUser.id], { kind: "collection", resourceId: row.id, action: "treasurer_added" });
    void notifyUsersDirect({
      recipientUserIds: [targetUser.id],
      channel: "group",
      title: `Co-organiser · ${row.title}`,
      body: `You were added as a Treasurer on ${row.emoji} ${row.title}. You can log cash & spends.`,
      url: `/collections/${row.id}`,
    });
    return c.json({ ok: true, userId: targetUser.id, name: targetUser.name }, 201);
  });

  app.delete("/ledger/collections/:id/members/:memberId", async (c) => {
    const userId = requireUserId(c);
    const { id, memberId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");
    await db
      .delete(collectionMembers)
      .where(and(eq(collectionMembers.id, memberId), eq(collectionMembers.collectionId, row.id)));
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "treasurer_removed" });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/settle-leftover", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(and(eq(collections.id, id), isNull(collections.deletedAt))))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const raw = await readRawJson(c);
    const strategy = String(raw.strategy ?? "refund_equal") as LeftoverStrategy;
    if (!LEFTOVER_STRATEGIES.includes(strategy)) throw new ApiError(400, "invalid_input");

    const contribs = await db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.collectionId, row.id), isNull(collectionContributions.deletedAt)));
    const confirmedContribs = contribs.filter((ct) => !ct.isSpend && ct.status === "confirmed");
    const confirmedSpends = contribs.filter((ct) => ct.isSpend && ct.status === "confirmed");
    const collected = confirmedContribs.reduce((s, ct) => s + ct.amount, 0);
    const spent = confirmedSpends.reduce((s, ct) => s + ct.amount, 0);
    const pot = collected - spent;
    const now = Date.now();

    if (strategy === "refund_equal") {
      if (pot <= 0) throw new ApiError(400, "no_surplus");
      const uniquePayers = [...new Set(confirmedContribs.map((ct) => ct.contributorName.trim()).filter(Boolean))];
      const names = uniquePayers.length > 0 ? uniquePayers : ["Contributors"];
      const shares = splitByWeights(pot, names.map(() => 1));
      await db.transaction(async (tx) => {
        for (let i = 0; i < names.length; i++) {
          const share = shares[i] ?? 0;
          if (share <= 0) continue;
          await tx.insert(collectionContributions).values({
            id: newId(),
            collectionId: row.id,
            contributorUserId: null,
            contributorName: `Refund: ${names[i]}`,
            amount: share,
            method: "upi",
            reference: null,
            note: "Equal surplus refund",
            receiptKey: null,
            inviteeId: null,
            entryKind: "refund",
            isSpend: true,
            status: "confirmed",
            createdAt: now,
            resolvedAt: now,
            deletedAt: null,
          });
        }
        await tx
          .update(collections)
          .set({ status: "closed", closedAt: row.closedAt ?? now, reopenUntil: now + DAY_MS })
          .where(eq(collections.id, row.id));
      });
      const audience = await collectionAudienceUserIds(db, row);
      publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "leftover_settled" });
      return c.json({ ok: true, strategy, distributedMinor: pot });
    }

    if (strategy === "carry_over") {
      if (pot <= 0) throw new ApiError(400, "no_surplus");
      const nextColId = newId();
      const rawToken = newId();
      const tokenHash = await sha256(rawToken);
      const sealedToken = await sealShareToken(rawToken);
      await db.transaction(async (tx) => {
        await tx.insert(collectionContributions).values({
          id: newId(),
          collectionId: row.id,
          contributorUserId: null,
          contributorName: "Carryover transfer",
          amount: pot,
          method: "other",
          reference: nextColId,
          note: "Carried into follow-up collection",
          receiptKey: null,
          inviteeId: null,
          entryKind: "carryover",
          isSpend: true,
          status: "confirmed",
          createdAt: now,
          resolvedAt: now,
          deletedAt: null,
        });
        await tx
          .update(collections)
          .set({ status: "closed", closedAt: row.closedAt ?? now, reopenUntil: now + DAY_MS })
          .where(eq(collections.id, row.id));
        await tx.insert(collections).values({
          id: nextColId,
          tripId: row.tripId,
          ownerId: userId,
          title: `Carryover · ${row.title}`.slice(0, 100),
          description: `Opening balance carried from ${row.title}`,
          occasion: row.occasion,
          emoji: row.emoji,
          surprise: row.surprise,
          mode: "open",
          currency: row.currency,
          targetAmount: null,
          perHeadAmount: null,
          startDate: todayIso(),
          deadline: null,
          status: "open",
          createdAt: now,
          closedAt: null,
          reopenUntil: null,
          deletedAt: null,
        });
        await tx.insert(collectionMembers).values({
          id: newId(),
          collectionId: nextColId,
          userId,
          role: "organiser",
          createdAt: now,
        });
        await tx.insert(publicLinks).values({
          tokenHash,
          kind: "collection",
          ownerId: userId,
          targetType: "collection",
          targetId: nextColId,
          meta: { title: `Carryover · ${row.title}`, currency: row.currency, sealedToken },
          expiresAt: collectionExpiryMs(null, now),
          revokedAt: null,
          createdAt: now,
          lastAccessedAt: null,
        });
        await tx.insert(collectionContributions).values({
          id: newId(),
          collectionId: nextColId,
          contributorUserId: userId,
          contributorName: "Opening carryover",
          amount: pot,
          method: "other",
          reference: row.id,
          note: `From ${row.title}`,
          receiptKey: null,
          inviteeId: null,
          entryKind: "carryover",
          isSpend: false,
          status: "confirmed",
          createdAt: now,
          resolvedAt: now,
          deletedAt: null,
        });
      });
      const audience = await collectionAudienceUserIds(db, row);
      publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "leftover_carried" });
      return c.json({ ok: true, strategy, nextCollectionId: nextColId });
    }

    // ask_more for deficit (spent > collected)
    const shortage = Math.max(0, spent - collected);
    if (shortage <= 0) throw new ApiError(400, "no_shortage");
    const payerCount = Math.max(1, new Set(confirmedContribs.map((ct) => ct.contributorName.trim())).size);
    const askEach = Math.ceil(shortage / payerCount);
    await db
      .update(collections)
      .set({ status: "open", closedAt: null, reopenUntil: null, targetAmount: spent })
      .where(eq(collections.id, row.id));
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "shortage_opened" });
    return c.json({ ok: true, strategy, shortageMinor: shortage, askEachMinor: askEach });
  });

  app.post("/public/:token/collection-pay", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "collection_pay", 20);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || link.kind !== "collection") throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(400, "link_inactive");

    const col = (await db.select().from(collections).where(and(eq(collections.id, link.targetId), isNull(collections.deletedAt))))[0];
    if (!col || effectiveCollectionStatus(col) === "closed") throw new ApiError(400, "collection_closed");

    const raw = await readBody(c, collectionContribInputSchema);
    if (col.mode === "per_head" && col.perHeadAmount && col.perHeadAmount > 0) {
      const qty = raw.quantity ?? (raw.amount % col.perHeadAmount === 0 ? raw.amount / col.perHeadAmount : 0);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20 || raw.amount !== col.perHeadAmount * qty) {
        throw new ApiError(400, "exact_per_head_required");
      }
    }

    const viewerId = c.get("userId") ?? null;
    const viewer = viewerId ? (await db.select().from(users).where(eq(users.id, viewerId)))[0] ?? null : null;

    const result = await runWithIdempotency(raw.idempotencyKey, `pub:${tokenHash}`, "public_collection_pay", async () => {
      const id = newId();
      const now = Date.now();
      await db.insert(collectionContributions).values({
        id,
        collectionId: col.id,
        contributorUserId: viewer?.id ?? null,
        contributorName: raw.contributorName,
        amount: raw.amount,
        method: raw.method,
        reference: raw.reference ?? null,
        note: raw.note ?? null,
        receiptKey: raw.receiptKey ?? null,
        inviteeId: raw.inviteeId ?? null,
        entryKind: "contribution",
        isSpend: false,
        status: "pending",
        createdAt: now,
        resolvedAt: null,
        deletedAt: null,
      });
      // Auto-register contributor in invitees list if not already tracked
      const invs = await db.select().from(collectionInvitees).where(eq(collectionInvitees.collectionId, col.id));
      const existingInv = invs.find(
        (i) => (viewer && i.userId === viewer.id) || i.name.trim().toLowerCase() === raw.contributorName.trim().toLowerCase(),
      );
      if (!existingInv) {
        await db.insert(collectionInvitees).values({
          id: newId(),
          collectionId: col.id,
          name: raw.contributorName,
          phone: null,
          email: viewer?.email ?? null,
          userId: viewer?.id ?? null,
          status: "invited",
          pledgeDate: null,
          lastRemindedAt: null,
          reminderCount: 0,
          createdAt: now,
        });
      }
      if (viewer && col.tripId) {
        await ensureUserInTrip(db, col.tripId, viewer);
      }
      return {
        status: 201,
        body: {
          id,
          status: "pending",
          amountText: amountToText(raw.amount, col.currency),
          attachedToAccount: Boolean(viewer),
          tripId: col.tripId,
        },
      };
    });

    if (result.status === 201) {
      const audience = await collectionAudienceUserIds(db, col);
      publishSyncEvent(audience, { kind: "collection", resourceId: col.id, action: "payment_marked" });
      publishSyncEvent([col.ownerId], { kind: "today", resourceId: col.id, action: "payment_marked" });
      void notifyUsersDirect({
        recipientUserIds: [col.ownerId],
        title: `Payment for ${col.title}`,
        body: `${raw.contributorName} marked ${amountToText(raw.amount, col.currency)} paid. Open Collections to confirm.`,
        url: `/collections/${col.id}`,
      });
    }

    return c.json(result.body, result.status as 201);
  });

  app.post("/public/:token/collection-pledge", async (c) => {
    setNoIndexHeaders(c);
    await checkPublicRateLimit(clientIpFromReq(c), "collection_pledge", 20);

    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const link = (await db.select().from(publicLinks).where(eq(publicLinks.tokenHash, tokenHash)))[0];
    if (!link || link.kind !== "collection") throw new ApiError(404, "not_found");
    if (link.revokedAt || link.expiresAt < Date.now()) throw new ApiError(400, "link_inactive");

    const col = (await db.select().from(collections).where(and(eq(collections.id, link.targetId), isNull(collections.deletedAt))))[0];
    if (!col || effectiveCollectionStatus(col) === "closed") throw new ApiError(400, "collection_closed");

    const raw = await readRawJson(c);
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : "";
    if (!name) throw new ApiError(400, "invalid_input");
    const pledgeDate = raw.pledgeDate ? isoDateSchema.parse(String(raw.pledgeDate).slice(0, 10)) : null;

    const viewerId = c.get("userId") ?? null;
    const invs = await db.select().from(collectionInvitees).where(eq(collectionInvitees.collectionId, col.id));
    const existing = invs.find(
      (i) => (viewerId && i.userId === viewerId) || i.name.trim().toLowerCase() === name.toLowerCase(),
    );
    const now = Date.now();
    let iid = existing?.id ?? newId();
    if (existing) {
      await db
        .update(collectionInvitees)
        .set({ status: existing.status === "paid" ? "paid" : "pledged", pledgeDate, ...(viewerId && !existing.userId ? { userId: viewerId } : {}) })
        .where(eq(collectionInvitees.id, existing.id));
    } else {
      await db.insert(collectionInvitees).values({
        id: iid,
        collectionId: col.id,
        name,
        phone: null,
        email: null,
        userId: viewerId,
        status: "pledged",
        pledgeDate,
        lastRemindedAt: null,
        reminderCount: 0,
        createdAt: now,
      });
    }
    const audience = await collectionAudienceUserIds(db, col);
    publishSyncEvent(audience, { kind: "collection", resourceId: col.id, action: "pledged" });
    return c.json({ ok: true, id: iid, status: "pledged", pledgeDate }, 201);
  });

  // -------------------------------------------------------------------------
  // My Spend & Personal Budget + Data Export
  // -------------------------------------------------------------------------
  app.get("/ledger/my-spend", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");

    const rawCur = c.req.query("currency")?.trim().toUpperCase();
    const activeCurrency = rawCur && /^[A-Z]{3}$/.test(rawCur) ? rawCur : viewer.currency;

    const nowDate = new Date();
    const baseYear = nowDate.getUTCFullYear();
    const baseMonthIdx = nowDate.getUTCMonth();
    const monthList: string[] = [];
    for (let offset = 3; offset >= 0; offset--) {
      const d = new Date(Date.UTC(baseYear, baseMonthIdx - offset, 1));
      monthList.push(d.toISOString().slice(0, 7));
    }
    const month = monthList[3]!;
    const previousMonth = monthList[2]!;
    const recentMonthTotals = new Map<string, number>(monthList.map((m) => [m, 0]));

    const spentThisMonthByCurrency: Record<string, number> = {};
    const spentPreviousMonthByCurrency: Record<string, number> = {};
    const totalSpentAllTimeByCurrency: Record<string, number> = {};
    let transactionCountThisMonth = 0;

    const categoryMap = new Map<string, { amountMinor: number; count: number }>();
    const friendMap = new Map<string, { name: string; amountMinor: number; count: number }>();

    const recordSpendItem = (params: {
      isoDate: string;
      currency: string;
      amountMinor: number;
      category: string;
      friends: Array<{ friendKey: string; name: string }>;
    }) => {
      const { isoDate, currency, amountMinor, category, friends } = params;
      if (amountMinor <= 0) return;
      const itemMonth = isoDate.slice(0, 7);
      totalSpentAllTimeByCurrency[currency] = (totalSpentAllTimeByCurrency[currency] ?? 0) + amountMinor;
      if (itemMonth === month) {
        spentThisMonthByCurrency[currency] = (spentThisMonthByCurrency[currency] ?? 0) + amountMinor;
      } else if (itemMonth === previousMonth) {
        spentPreviousMonthByCurrency[currency] = (spentPreviousMonthByCurrency[currency] ?? 0) + amountMinor;
      }

      if (currency !== activeCurrency) return;
      if (recentMonthTotals.has(itemMonth)) {
        recentMonthTotals.set(itemMonth, (recentMonthTotals.get(itemMonth) ?? 0) + amountMinor);
      }
      if (itemMonth === month) {
        transactionCountThisMonth += 1;
        const cat = category || "other";
        const prevCat = categoryMap.get(cat) ?? { amountMinor: 0, count: 0 };
        categoryMap.set(cat, { amountMinor: prevCat.amountMinor + amountMinor, count: prevCat.count + 1 });

        if (friends.length > 0) {
          const perFriend = Math.round(amountMinor / friends.length);
          for (const fr of friends) {
            const cur = friendMap.get(fr.friendKey) ?? { name: fr.name, amountMinor: 0, count: 0 };
            friendMap.set(fr.friendKey, {
              name: cur.name || fr.name,
              amountMinor: cur.amountMinor + perFriend,
              count: cur.count + 1,
            });
          }
        }
      }
    };

    const memberships = await db
      .select({ memberId: tripMembers.id, tripId: tripMembers.tripId })
      .from(tripMembers)
      .where(eq(tripMembers.userId, userId));

    if (memberships.length > 0) {
      const tripIds = [...new Set(memberships.map((m) => m.tripId))];
      const memberIds = new Set(memberships.map((m) => m.memberId));
      const activeTrips = await db
        .select({ id: trips.id })
        .from(trips)
        .where(and(inArray(trips.id, tripIds), isNull(trips.deletedAt)));
      const activeTripIds = activeTrips.map((t) => t.id);

      if (activeTripIds.length > 0) {
        const [allTripMembers, expRows] = await Promise.all([
          db.select().from(tripMembers).where(inArray(tripMembers.tripId, activeTripIds)),
          db
            .select()
            .from(expenses)
            .where(and(inArray(expenses.tripId, activeTripIds), isNull(expenses.deletedAt))),
        ]);

        const memberById = new Map(allTripMembers.map((m) => [m.id, m]));
        const expIds = expRows.map((e) => e.id);
        if (expIds.length > 0) {
          const allShares = await db
            .select()
            .from(expenseShares)
            .where(inArray(expenseShares.expenseId, expIds));
          const sharesByExp = new Map<string, typeof allShares>();
          for (const sh of allShares) {
            const list = sharesByExp.get(sh.expenseId) ?? [];
            list.push(sh);
            sharesByExp.set(sh.expenseId, list);
          }

          for (const exp of expRows) {
            const expSharesList = sharesByExp.get(exp.id) ?? [];
            let myOwed = 0;
            const coParticipants: Array<{ friendKey: string; name: string }> = [];
            const seenFriends = new Set<string>();
            for (const sh of expSharesList) {
              if (memberIds.has(sh.memberId)) {
                myOwed += sh.owed;
                continue;
              }
              if (sh.paid <= 0 && sh.owed <= 0) continue;
              const m = memberById.get(sh.memberId);
              if (!m || m.userId === userId) continue;
              const fKey = canonicalFriendKey({ userId: m.userId, email: m.email, name: m.name });
              if (!seenFriends.has(fKey)) {
                seenFriends.add(fKey);
                coParticipants.push({ friendKey: fKey, name: m.name });
              }
            }
            if (myOwed > 0) {
              recordSpendItem({
                isoDate: exp.date,
                currency: exp.currency,
                amountMinor: myOwed,
                category: exp.category,
                friends: coParticipants,
              });
            }
          }
        }
      }
    }

    const qtRows = await db
      .select({
        ownerId: quickTabs.ownerId,
        direction: quickTabs.direction,
        category: quickTabs.category,
        currency: quickTabs.currency,
        tabCreatedAt: quickTabs.createdAt,
        friendId: quickTabEntries.friendId,
        counterpartyUserId: quickTabEntries.counterpartyUserId,
        friendNameSnapshot: quickTabEntries.friendNameSnapshot,
        amountMinor: quickTabEntries.amountMinor,
      })
      .from(quickTabEntries)
      .innerJoin(quickTabs, eq(quickTabEntries.quickTabId, quickTabs.id))
      .where(
        and(
          isNull(quickTabEntries.deletedAt),
          isNull(quickTabs.deletedAt),
          or(
            and(eq(quickTabs.ownerId, userId), eq(quickTabs.direction, "they_paid")),
            and(eq(quickTabEntries.counterpartyUserId, userId), eq(quickTabs.direction, "i_paid")),
          ),
        ),
      );

    const qtOtherOwnerIds = [...new Set(qtRows.filter((r) => r.ownerId !== userId).map((r) => r.ownerId))];
    const qtOwnerNames = new Map<string, string>();
    if (qtOtherOwnerIds.length > 0) {
      const ownerUsers = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, qtOtherOwnerIds));
      for (const u of ownerUsers) qtOwnerNames.set(u.id, u.name);
    }

    for (const qt of qtRows) {
      const isoDate = new Date(qt.tabCreatedAt).toISOString().slice(0, 10);
      const isViewerOwner = qt.ownerId === userId;
      const fKey = isViewerOwner
        ? (qt.counterpartyUserId ? `u:${qt.counterpartyUserId}` : qt.friendId)
        : `u:${qt.ownerId}`;
      const fName = isViewerOwner ? qt.friendNameSnapshot : (qtOwnerNames.get(qt.ownerId) ?? qt.friendNameSnapshot);
      recordSpendItem({
        isoDate,
        currency: qt.currency,
        amountMinor: qt.amountMinor,
        category: qt.category || "chai",
        friends: fName ? [{ friendKey: fKey, name: fName }] : [],
      });
    }

    const categoryBudgets = viewer.categoryBudgets ?? {};
    const totalCategoryMinor = [...categoryMap.values()].reduce((s, v) => s + v.amountMinor, 0);
    const byCategoryThisMonth = [...categoryMap.entries()]
      .map(([category, v]) => {
        const budgetRaw = categoryBudgets[category];
        const budgetMinor = typeof budgetRaw === "number" && budgetRaw > 0 ? budgetRaw : null;
        const budgetPct = budgetMinor ? Math.round((v.amountMinor / budgetMinor) * 100) : null;
        return {
          category,
          amountMinor: v.amountMinor,
          count: v.count,
          pct: totalCategoryMinor > 0 ? Math.round((v.amountMinor / totalCategoryMinor) * 100) : 0,
          budgetMinor,
          budgetPct,
          overBudget: budgetMinor !== null && v.amountMinor >= budgetMinor,
        };
      })
      .sort((a, b) => b.amountMinor - a.amountMinor);

    const topFriendsThisMonth = [...friendMap.entries()]
      .map(([friendKey, v]) => ({
        friendKey,
        name: v.name,
        amountMinor: v.amountMinor,
        count: v.count,
      }))
      .sort((a, b) => b.amountMinor - a.amountMinor)
      .slice(0, 5);

    const recentMonths = monthList.map((m) => ({
      month: m,
      amountMinor: recentMonthTotals.get(m) ?? 0,
    }));

    const summary: MySpendSummary = {
      month,
      previousMonth,
      monthlyAllowanceMinor: viewer.monthlyAllowanceMinor ?? null,
      categoryBudgets,
      currency: activeCurrency,
      spentThisMonthByCurrency,
      spentPreviousMonthByCurrency,
      totalSpentAllTimeByCurrency,
      transactionCountThisMonth,
      byCategoryThisMonth,
      topFriendsThisMonth,
      recentMonths,
    };
    return c.json(summary);
  });

  app.get("/ledger/my-spend/csv", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");

    const rawMonth = c.req.query("month")?.trim();
    const monthFilter = rawMonth && /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : null;

    interface CsvSpendRow {
      date: string;
      source: string;
      context: string;
      category: string;
      description: string;
      withNames: string;
      currency: string;
      myShareMinor: number;
      totalMinor: number;
    }

    const rows: CsvSpendRow[] = [];

    const memberships = await db
      .select({ memberId: tripMembers.id, tripId: tripMembers.tripId })
      .from(tripMembers)
      .where(eq(tripMembers.userId, userId));

    if (memberships.length > 0) {
      const tripIds = [...new Set(memberships.map((m) => m.tripId))];
      const memberIds = new Set(memberships.map((m) => m.memberId));
      const activeTrips = await db
        .select({ id: trips.id, name: trips.name, isDirect: trips.isDirect })
        .from(trips)
        .where(and(inArray(trips.id, tripIds), isNull(trips.deletedAt)));
      const tripById = new Map(activeTrips.map((t) => [t.id, t]));
      const activeTripIds = activeTrips.map((t) => t.id);

      if (activeTripIds.length > 0) {
        const [allTripMembers, expRows] = await Promise.all([
          db.select().from(tripMembers).where(inArray(tripMembers.tripId, activeTripIds)),
          db
            .select()
            .from(expenses)
            .where(and(inArray(expenses.tripId, activeTripIds), isNull(expenses.deletedAt))),
        ]);
        const memberById = new Map(allTripMembers.map((m) => [m.id, m]));
        const expIds = expRows.map((e) => e.id);
        if (expIds.length > 0) {
          const allShares = await db
            .select()
            .from(expenseShares)
            .where(inArray(expenseShares.expenseId, expIds));
          const sharesByExp = new Map<string, typeof allShares>();
          for (const sh of allShares) {
            const list = sharesByExp.get(sh.expenseId) ?? [];
            list.push(sh);
            sharesByExp.set(sh.expenseId, list);
          }

          for (const exp of expRows) {
            if (monthFilter && !exp.date.startsWith(monthFilter)) continue;
            const list = sharesByExp.get(exp.id) ?? [];
            let myOwed = 0;
            const others: string[] = [];
            for (const sh of list) {
              if (memberIds.has(sh.memberId)) {
                myOwed += sh.owed;
                continue;
              }
              if (sh.paid <= 0 && sh.owed <= 0) continue;
              const m = memberById.get(sh.memberId);
              if (m && m.userId !== userId && !others.includes(m.name)) {
                others.push(m.name);
              }
            }
            if (myOwed <= 0) continue;
            const t = tripById.get(exp.tripId);
            rows.push({
              date: exp.date,
              source: t?.isDirect ? "Direct split" : "Group split",
              context: t?.isDirect ? "Direct" : (t?.name ?? "Group"),
              category: exp.category,
              description: exp.description,
              withNames: others.join("; ") || "Self",
              currency: exp.currency,
              myShareMinor: myOwed,
              totalMinor: exp.amount,
            });
          }
        }
      }
    }

    const qtRows = await db
      .select({
        ownerId: quickTabs.ownerId,
        category: quickTabs.category,
        currency: quickTabs.currency,
        note: quickTabs.note,
        totalMinor: quickTabs.totalMinor,
        tabCreatedAt: quickTabs.createdAt,
        friendNameSnapshot: quickTabEntries.friendNameSnapshot,
        amountMinor: quickTabEntries.amountMinor,
      })
      .from(quickTabEntries)
      .innerJoin(quickTabs, eq(quickTabEntries.quickTabId, quickTabs.id))
      .where(
        and(
          isNull(quickTabEntries.deletedAt),
          isNull(quickTabs.deletedAt),
          or(
            and(eq(quickTabs.ownerId, userId), eq(quickTabs.direction, "they_paid")),
            and(eq(quickTabEntries.counterpartyUserId, userId), eq(quickTabs.direction, "i_paid")),
          ),
        ),
      );

    const qtOtherOwnerIds = [...new Set(qtRows.filter((r) => r.ownerId !== userId).map((r) => r.ownerId))];
    const qtOwnerNames = new Map<string, string>();
    if (qtOtherOwnerIds.length > 0) {
      const ownerUsers = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, qtOtherOwnerIds));
      for (const u of ownerUsers) qtOwnerNames.set(u.id, u.name);
    }

    for (const qt of qtRows) {
      const date = new Date(qt.tabCreatedAt).toISOString().slice(0, 10);
      if (monthFilter && !date.startsWith(monthFilter)) continue;
      const withName = qt.ownerId === userId ? qt.friendNameSnapshot : (qtOwnerNames.get(qt.ownerId) ?? qt.friendNameSnapshot);
      rows.push({
        date,
        source: "Quick Tab",
        context: "Quick Tab",
        category: qt.category || "chai",
        description: qt.note?.trim() || "Quick Tab",
        withNames: withName || "Friend",
        currency: qt.currency,
        myShareMinor: qt.amountMinor,
        totalMinor: qt.totalMinor,
      });
    }

    rows.sort((a, b) => b.date.localeCompare(a.date));

    const escapeCsv = (val: string | number): string => {
      let s = String(val ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };

    const lines = [
      ["Date", "Source", "Group / Context", "Category", "Description", "With", "Currency", "My Share", "Bill Total"]
        .map(escapeCsv)
        .join(","),
      ...rows.map((r) =>
        [
          r.date,
          r.source,
          r.context,
          r.category,
          r.description,
          r.withNames,
          r.currency,
          amountToText(r.myShareMinor, r.currency),
          amountToText(r.totalMinor, r.currency),
        ]
          .map(escapeCsv)
          .join(","),
      ),
    ];

    const csvBody = `\uFEFF${lines.join("\r\n")}`;
    const filename = `hisab-spend${monthFilter ? `-${monthFilter}` : ""}.csv`;
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${filename}"`);
    c.header("Cache-Control", "no-store, no-cache, must-revalidate, private");
    c.header("Pragma", "no-cache");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(csvBody);
  });

  app.get("/ledger/export", async (c) => {
    const userId = requireUserId(c);
    const rate = await cacheIncr(`export:${userId}`, 60);
    if (rate > 12) throw new ApiError(429, "rate_limited");

    const format = c.req.query("format")?.trim().toLowerCase() === "csv" ? "csv" : "json";
    const ctx = await loadViewerFriendContext(userId);
    const db = await getDb();
    const [contacts, ownedCollections] = await Promise.all([
      db
        .select({
          name: userContacts.name,
          email: userContacts.email,
          phone: userContacts.phone,
        })
        .from(userContacts)
        .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt)))
        .orderBy(asc(userContacts.name)),
      db
        .select({
          title: collections.title,
          occasion: collections.occasion,
          currency: collections.currency,
          status: collections.status,
          targetAmount: collections.targetAmount,
          deadline: collections.deadline,
        })
        .from(collections)
        .where(and(eq(collections.ownerId, userId), isNull(collections.deletedAt)))
        .orderBy(desc(collections.createdAt)),
    ]);

    const repaidByLoan = new Map<string, number>();
    const activeLoanIds = ctx.loanRows.map((l) => l.id);
    if (activeLoanIds.length > 0) {
      const reps = await db
        .select({ loanId: loanRepayments.loanId, amount: loanRepayments.amount })
        .from(loanRepayments)
        .where(and(inArray(loanRepayments.loanId, activeLoanIds), eq(loanRepayments.status, "confirmed")));
      for (const r of reps) {
        repaidByLoan.set(r.loanId, (repaidByLoan.get(r.loanId) ?? 0) + r.amount);
      }
    }

    const lang = ctx.viewer.lang === "hi" ? "hi" : "en";
    const groupsSummary = ctx.groups.map((g) => ({
      name: g.isDirect ? "Direct split" : g.name,
      kind: g.isDirect ? ("Direct" as const) : ("Group" as const),
      memberCount: g.members.length,
      expenseCount: g.expenses.length,
    }));

    const friendsSummary = ctx.aggregated
      .filter((f) => f.userId !== userId)
      .map((f) => {
        const balances = Object.fromEntries(
          Object.entries(f.nets)
            .filter(([, minor]) => minor !== 0)
            .map(([cur, minor]) => [
              cur,
              minor > 0 ? `Owes you ${formatMoney(minor, cur, lang)}` : `You owe ${formatMoney(Math.abs(minor), cur, lang)}`,
            ]),
        );
        return {
          name: f.name,
          email: f.email ?? null,
          status: Object.keys(balances).length === 0 ? "Settled" : "Active balance",
          balances,
        };
      });

    const loansSummary = ctx.loanRows.map((l) => {
      const iLent = l.lenderUserId === userId;
      const remainingMinor = Math.max(0, l.principal - (repaidByLoan.get(l.id) ?? 0) - l.forgivenMinor);
      return {
        with: iLent ? l.borrowerName : l.lenderName,
        role: iLent ? ("Lent" as const) : ("Borrowed" as const),
        currency: l.currency,
        amount: formatMoney(l.principal, l.currency, lang),
        remaining: formatMoney(remainingMinor, l.currency, lang),
        status: l.status === "pending_confirm" ? "Pending confirmation" : l.status,
        date: l.date,
        dueDate: l.dueDate ?? null,
        note: l.note ?? null,
      };
    });

    const contactsSummary = contacts.map((ct) => ({
      name: ct.name,
      email: ct.email ?? null,
      phone: ct.phone ?? null,
    }));

    const collectionsSummary = ownedCollections.map((col) => ({
      title: col.title,
      occasion: col.occasion,
      currency: col.currency,
      status: col.status,
      targetAmount: col.targetAmount != null ? formatMoney(col.targetAmount, col.currency, lang) : null,
      deadline: col.deadline ?? null,
    }));

    c.header("Cache-Control", "no-store, no-cache, must-revalidate, private");
    c.header("Pragma", "no-cache");
    c.header("X-Content-Type-Options", "nosniff");

    if (format === "csv") {
      const escapeCsv = (val: string | number | null | undefined): string => {
        let s = String(val ?? "");
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
        return s;
      };
      const csvRows: string[] = [
        ["Section", "Name / Title", "Role / Details", "Email / Phone", "Currency", "Amount / Balance", "Status", "Date", "Note"]
          .map(escapeCsv)
          .join(","),
        [
          "Profile",
          ctx.viewer.name,
          `Language: ${lang === "hi" ? "Hindi" : "English"}`,
          ctx.viewer.email,
          ctx.viewer.currency,
          ctx.viewer.monthlyAllowanceMinor != null
            ? `Budget: ${formatMoney(ctx.viewer.monthlyAllowanceMinor, ctx.viewer.currency, lang)}`
            : "",
          ctx.viewer.upiId ? `${(ctx.viewer.paymentRail ?? "upi").toUpperCase()}: ${ctx.viewer.upiId}` : "",
          new Date().toISOString().slice(0, 10),
          "",
        ]
          .map(escapeCsv)
          .join(","),
      ];
      for (const f of friendsSummary) {
        const balStr = Object.values(f.balances).join("; ") || "Settled";
        csvRows.push(["Friend", f.name, "", f.email ?? "", "", balStr, f.status, "", ""].map(escapeCsv).join(","));
      }
      for (const g of groupsSummary) {
        csvRows.push(
          ["Group", g.name, g.kind, `${g.memberCount} people`, "", `${g.expenseCount} bills`, "Active", "", ""].map(escapeCsv).join(","),
        );
      }
      for (const l of loansSummary) {
        csvRows.push(
          ["Udhaar", l.with, l.role, "", l.currency, `${l.amount} (left: ${l.remaining})`, l.status, l.date, l.note ?? ""]
            .map(escapeCsv)
            .join(","),
        );
      }
      for (const ct of contactsSummary) {
        csvRows.push(
          ["Contact", ct.name, "", [ct.email, ct.phone].filter(Boolean).join(" · "), "", "", "Saved", "", ""].map(escapeCsv).join(","),
        );
      }
      for (const col of collectionsSummary) {
        csvRows.push(
          ["Collection", col.title, col.occasion, "", col.currency, col.targetAmount ?? "", col.status, col.deadline ?? "", ""]
            .map(escapeCsv)
            .join(","),
        );
      }
      c.header("Content-Type", "text/csv; charset=utf-8");
      c.header("Content-Disposition", 'attachment; filename="hisab-my-data.csv"');
      return c.body(`\uFEFF${csvRows.join("\r\n")}`);
    }

    const payload = {
      exportedAt: new Date().toISOString(),
      user: {
        name: ctx.viewer.name,
        email: ctx.viewer.email,
        currency: ctx.viewer.currency,
        language: lang === "hi" ? "Hindi" : "English",
        monthlyBudget:
          ctx.viewer.monthlyAllowanceMinor != null
            ? formatMoney(ctx.viewer.monthlyAllowanceMinor, ctx.viewer.currency, lang)
            : null,
        paymentHandle: ctx.viewer.upiId ?? null,
      },
      summary: {
        groupsCount: groupsSummary.filter((g) => g.kind === "Group").length,
        directSplitsCount: groupsSummary.filter((g) => g.kind === "Direct").length,
        friendsCount: friendsSummary.length,
        loansCount: loansSummary.length,
        contactsCount: contactsSummary.length,
        collectionsCount: collectionsSummary.length,
      },
      groups: groupsSummary,
      friends: friendsSummary,
      loans: loansSummary,
      contacts: contactsSummary,
      collections: collectionsSummary,
    };

    c.header("Content-Disposition", 'attachment; filename="hisab-my-data.json"');
    return c.json(payload);
  });

  app.post("/ledger/sms-batch-import", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, smsBatchImportInputSchema);
    const db = await getDb();
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!actor) throw new ApiError(401, "not_signed_in");

    const idem = await runWithIdempotency(body.idempotencyKey, userId, "sms_batch_import", async () => {
      const myDirectRows = await db
        .select({ trip: trips })
        .from(trips)
        .innerJoin(tripMembers, and(eq(tripMembers.tripId, trips.id), eq(tripMembers.userId, userId)))
        .where(and(isNull(trips.deletedAt), eq(trips.isDirect, true)))
        .orderBy(desc(trips.createdAt));

      const directIds = myDirectRows.map((r) => r.trip.id);
      const directMembers = directIds.length
        ? await db.select().from(tripMembers).where(inArray(tripMembers.tripId, directIds))
        : [];
      const emailToUid = new Map<string, string>();
      const memEmails = [
        ...new Set(directMembers.map((m) => m.email?.toLowerCase()).filter((e): e is string => Boolean(e))),
      ];
      if (memEmails.length > 0) {
        const matched = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, memEmails));
        for (const u of matched) emailToUid.set(u.email.toLowerCase(), u.id);
      }

      const directCache = new Map<string, { tripId: string; myMemberId: string; memberIds: string[] }>();
      for (const { trip } of myDirectRows) {
        const mems = directMembers.filter((m) => m.tripId === trip.id);
        const myMem = mems.find((m) => m.userId === userId);
        if (!myMem || mems.length !== 2) continue;
        const other = mems.find((m) => m.id !== myMem.id);
        if (!other) continue;
        const fk = canonicalFriendKey({ userId: other.userId, email: other.email, name: other.name }, emailToUid);
        if (!directCache.has(fk)) {
          directCache.set(fk, { tripId: trip.id, myMemberId: myMem.id, memberIds: mems.map((m) => m.id) });
        }
      }

      const groupCache = new Map<string, { myMemberId: string; memberIds: string[]; audience: string[] }>();
      const createdTripIds: string[] = [];
      const expenseIds: string[] = [];
      const touchedAudience = new Set<string>([userId]);
      const nowBase = Date.now();

      for (let idx = 0; idx < body.items.length; idx += 1) {
        const item = body.items[idx]!;
        let targetTripId = "";
        let myMemberId = "";
        let memberIds: string[] = [];

        if (item.targetType === "group") {
          if (!item.tripId) throw new ApiError(400, "invalid_input");
          let cached = groupCache.get(item.tripId);
          if (!cached) {
            const g = await loadTripForUser(item.tripId, userId);
            const mems = await loadTripMembers(g.id);
            cached = {
              myMemberId: g.myMemberId,
              memberIds: mems.map((m) => m.id),
              audience: mems.map((m) => m.userId).filter((u): u is string => Boolean(u)),
            };
            groupCache.set(item.tripId, cached);
          }
          targetTripId = item.tripId;
          myMemberId = cached.myMemberId;
          memberIds = cached.memberIds;
          for (const u of cached.audience) touchedAudience.add(u);
        } else {
          const fkRaw = item.friendKey?.trim() || "";
          const fName = (item.friendName || "Friend").trim().slice(0, 60);
          const resolvedUid = fkRaw.startsWith("u:") ? fkRaw.slice(2) : null;
          const resolvedEmail = fkRaw.startsWith("e:") ? fkRaw.slice(2).trim().toLowerCase() : null;
          const targetUser = resolvedUid
            ? (await db.select().from(users).where(eq(users.id, resolvedUid)))[0]
            : resolvedEmail
              ? (await db.select().from(users).where(eq(users.email, resolvedEmail)))[0]
              : undefined;
          const canonicalFk = targetUser
            ? `u:${targetUser.id}`
            : resolvedEmail
              ? `e:${resolvedEmail}`
              : fkRaw || canonicalFriendKey({ name: fName });

          if (targetUser?.id === userId) throw new ApiError(400, "cannot_split_self");

          let cachedDirect = directCache.get(canonicalFk);
          if (!cachedDirect) {
            const newTripId = newId();
            const myMid = newId();
            const otherMid = newId();
            const now = nowBase + idx;
            await db.transaction(async (tx) => {
              await tx.insert(trips).values({
                id: newTripId,
                name: (targetUser?.name ?? fName).slice(0, 60),
                type: "other",
                destination: null,
                currency: item.currency,
                budgetMinor: null,
                simplify: true,
                isDirect: true,
                inviteToken: newId(),
                startDate: null,
                endDate: null,
                createdBy: userId,
                createdAt: now,
              });
              await tx.insert(tripMembers).values([
                { id: myMid, tripId: newTripId, userId, name: actor.name, email: actor.email, createdAt: now },
                {
                  id: otherMid,
                  tripId: newTripId,
                  userId: targetUser?.id ?? null,
                  name: (targetUser?.name ?? fName).slice(0, 60),
                  email: targetUser?.email ?? resolvedEmail ?? null,
                  createdAt: now,
                },
              ]);
              await tx.insert(activity).values({
                id: newId(),
                tripId: newTripId,
                actorId: userId,
                type: "group_created",
                data: {},
                createdAt: now,
              });
            });
            cachedDirect = { tripId: newTripId, myMemberId: myMid, memberIds: [myMid, otherMid] };
            directCache.set(canonicalFk, cachedDirect);
            createdTripIds.push(newTripId);
          }
          if (targetUser?.id) touchedAudience.add(targetUser.id);
          targetTripId = cachedDirect.tripId;
          myMemberId = cachedDirect.myMemberId;
          memberIds = cachedDirect.memberIds;
        }

        const owedShares = item.splitEqually
          ? splitEqual(item.amountMinor, memberIds.length)
          : memberIds.map((mId) => (mId === myMemberId ? item.amountMinor : 0));

        const expId = newId();
        const actId = newId();
        const now = nowBase + idx + 100;
        const descText = item.reference ? `${item.description} (Ref ${item.reference})`.slice(0, 120) : item.description;

        await db.transaction(async (tx) => {
          await tx.insert(expenses).values({
            id: expId,
            tripId: targetTripId,
            description: descText,
            category: item.category,
            currency: item.currency,
            amount: item.amountMinor,
            date: item.date,
            splitMode: item.splitEqually ? "equal" : "exact",
            splitInputs: null,
            receiptKey: null,
            fromKitty: false,
            hiddenFromMember: null,
            pinTag: null,
            createdBy: userId,
            createdAt: now,
            updatedAt: now,
          });
          await tx.insert(expenseShares).values(
            memberIds.map((memberId, mIdx) => ({
              expenseId: expId,
              memberId,
              paid: memberId === myMemberId ? item.amountMinor : 0,
              owed: owedShares[mIdx] ?? 0,
            })),
          );
          await tx.insert(activity).values({
            id: actId,
            tripId: targetTripId,
            actorId: userId,
            type: "expense_added",
            data: {
              expenseId: expId,
              description: descText,
              category: item.category,
              amount: item.amountMinor,
              currency: item.currency,
            },
            createdAt: now,
          });
        });
        expenseIds.push(expId);
      }

      const audienceList = [...touchedAudience];
      publishSyncEvent(audienceList, { kind: "trip", action: "sms_batch_imported" });
      await emitFriendBalanceUpdated(audienceList);

      const resBody: SmsBatchImportResult = {
        importedCount: expenseIds.length,
        createdTripIds,
        expenseIds,
      };
      return { status: 201, body: resBody as unknown as Record<string, unknown> };
    });

    return c.json(idem.body, idem.status as 201);
  });
}
