import {
  collectionContribInputSchema,
  commentInputSchema,
  contactInputSchema,
  createClaimLinkInputSchema,
  createCollectionInputSchema,
  dishClaimSelectInputSchema,
  isoDateSchema,
  minorAmountSchema,
  PAYMENT_METHODS,
  type Collection,
  type CollectionContribution,
  type CollectionMode,
  type DishClaimSelection,
  type DishClaimSession,
  type ExpenseComment,
  type MySpendSummary,
  type PaymentMethod,
  type PaymentRail,
  type PublicClaimDetail,
  type PublicCollectionDetail,
  type PublicCollectionEntry,
  type UserContact,
} from "@hisab/contracts";
import {
  amountToText,
  canonicalFriendKey,
  prorateReceiptTaxesAndTips,
  splitByWeights,
} from "@hisab/core";
import {
  activity,
  collectionContributions,
  collections,
  dishClaimSessions,
  expenseComments,
  expenses,
  expenseShares,
  getDb,
  loanEvents,
  loanRepayments,
  loans,
  payClaims,
  publicLinks,
  settlements,
  tripMembers,
  trips,
  userContacts,
  users,
} from "@hisab/db";
import { notifyUsersDirect } from "@hisab/notify-svc";
import {
  ApiError,
  newId,
  publishSyncEvent,
  readBody,
  readRawJson,
  requireUserId,
  sha256,
  type ServiceEnv,
} from "@hisab/service-kit";
import { loadTripForUser, loadTripMembers } from "@hisab/trip-svc";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Hono } from "hono";
import {
  checkPublicRateLimit,
  clientIpFromReq,
  loadViewerFriendContext,
  runWithIdempotency,
  setNoIndexHeaders,
} from "./friendMoney";

const DAY_MS = 24 * 60 * 60 * 1000;
const todayIso = () => new Date().toISOString().slice(0, 10);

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
  const [contribUsers, memberUsers] = await Promise.all([
    db
      .select({ userId: collectionContributions.contributorUserId })
      .from(collectionContributions)
      .where(eq(collectionContributions.collectionId, col.id)),
    col.tripId
      ? db.select({ userId: tripMembers.userId }).from(tripMembers).where(eq(tripMembers.tripId, col.tripId))
      : Promise.resolve([]),
  ]);
  const ids = new Set<string>([col.ownerId]);
  for (const r of contribUsers) if (r.userId) ids.add(r.userId);
  for (const r of memberUsers) if (r.userId) ids.add(r.userId);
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
    isSpend: row.isSpend,
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  };
}

function summarizeCollection(
  row: typeof collections.$inferSelect,
  ownerName: string,
  ownerUpiId: string | null,
  ownerPaymentRail: PaymentRail | null,
  contribs: CollectionContribution[],
  options?: { viewerId?: string | null; tripName?: string | null },
): Collection {
  let collectedMinor = 0;
  let pendingMinor = 0;
  let spentMinor = 0;
  let viewerPaidMinor = 0;
  const viewerId = options?.viewerId ?? null;
  for (const c of contribs) {
    if (c.isSpend) {
      if (c.status === "confirmed") spentMinor += c.amount;
    } else if (c.status === "confirmed") {
      collectedMinor += c.amount;
      if (viewerId && c.contributorUserId === viewerId) viewerPaidMinor += c.amount;
    } else if (c.status === "pending") {
      pendingMinor += c.amount;
    }
  }
  return {
    id: row.id,
    tripId: row.tripId,
    tripName: options?.tripName ?? null,
    ownerId: row.ownerId,
    ownerName,
    ownerUpiId,
    ownerPaymentRail,
    canManage: viewerId ? row.ownerId === viewerId : true,
    viewerPaidMinor,
    title: row.title,
    description: row.description ?? null,
    mode: row.mode as CollectionMode,
    currency: row.currency,
    targetAmount: row.targetAmount,
    perHeadAmount: row.perHeadAmount,
    startDate: row.startDate ?? null,
    deadline: row.deadline,
    status: effectiveCollectionStatus(row),
    collectedMinor,
    pendingMinor,
    spentMinor,
    contributions: contribs,
    createdAt: row.createdAt,
    closedAt: row.closedAt,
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
  const col = (await db.select().from(collections).where(eq(collections.id, targetId)))[0];
  if (!col) return null;
  const [[owner], contribs, tripRow, viewerRow, memberRows] = await Promise.all([
    db.select().from(users).where(eq(users.id, col.ownerId)),
    db
      .select()
      .from(collectionContributions)
      .where(eq(collectionContributions.collectionId, col.id))
      .orderBy(desc(collectionContributions.createdAt)),
    col.tripId ? db.select().from(trips).where(and(eq(trips.id, col.tripId), isNull(trips.deletedAt))) : Promise.resolve([]),
    viewerId ? db.select().from(users).where(eq(users.id, viewerId)) : Promise.resolve([]),
    viewerId && col.tripId
      ? db
          .select()
          .from(tripMembers)
          .where(and(eq(tripMembers.tripId, col.tripId), eq(tripMembers.userId, viewerId)))
      : Promise.resolve([]),
  ]);
  const confirmedContribs = contribs.filter((c) => !c.isSpend && c.status === "confirmed");
  const pendingContribs = contribs.filter((c) => !c.isSpend && c.status === "pending");
  const confirmedSpends = contribs.filter((c) => c.isSpend && c.status === "confirmed");
  const collectedMinor = confirmedContribs.reduce((s, c) => s + c.amount, 0);
  const pendingMinor = pendingContribs.reduce((s, c) => s + c.amount, 0);
  const spentMinor = confirmedSpends.reduce((s, c) => s + c.amount, 0);
  const remainingMinor = Math.max(0, collectedMinor - spentMinor);

  const entries: PublicCollectionEntry[] = contribs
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
  const viewerCanAccessCollection = Boolean(viewer && (col.ownerId === viewer.id || viewerContributed || viewerInGroup));

  return {
    kind: "collection",
    status: linkStatus,
    collectionStatus: effectiveCollectionStatus(col),
    collectionId: col.id,
    title: col.title,
    description: col.description ?? null,
    organiserName: owner?.name ?? "Organiser",
    organiserUpiId: owner?.upiId ?? null,
    organiserPaymentRail: owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
    organiserQrUrl: owner?.paymentQrKey && token ? `/api/public/${encodeURIComponent(token)}/qr` : null,
    mode: col.mode as CollectionMode,
    currency: col.currency,
    targetAmount: col.targetAmount,
    perHeadAmount: col.perHeadAmount,
    collectedMinor,
    pendingMinor,
    spentMinor,
    remainingMinor,
    contributorCount: confirmedContribs.length,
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
    const rows = await db
      .select()
      .from(userContacts)
      .where(eq(userContacts.userId, userId))
      .orderBy(asc(userContacts.name));

    const emails = rows.map((r) => r.email?.toLowerCase()).filter((e): e is string => Boolean(e));
    const emailToUid = new Map<string, string>();
    if (emails.length > 0) {
      const matched = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, emails));
      for (const u of matched) emailToUid.set(u.email.toLowerCase(), u.id);
    }

    return c.json<UserContact[]>(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone,
        friendKey: canonicalFriendKey({ email: r.email, name: r.name }, emailToUid),
        createdAt: r.createdAt,
      })),
    );
  });

  app.post("/ledger/contacts", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, contactInputSchema);
    const db = await getDb();
    const email = body.email ? body.email.trim().toLowerCase() : null;
    const phone = body.phone ? body.phone.trim() : null;
    const id = newId();
    const now = Date.now();
    await db.insert(userContacts).values({
      id,
      userId,
      name: body.name,
      email,
      phone,
      createdAt: now,
    });

    const matched = email ? (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0] : undefined;
    const contact: UserContact = {
      id,
      name: body.name,
      email,
      phone,
      friendKey: canonicalFriendKey({ userId: matched?.id ?? null, email, name: body.name }),
      createdAt: now,
    };
    return c.json(contact, 201);
  });

  app.patch("/ledger/contacts/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readBody(c, contactInputSchema.partial());
    const db = await getDb();
    const existing = (await db.select().from(userContacts).where(and(eq(userContacts.id, id), eq(userContacts.userId, userId))))[0];
    if (!existing) throw new ApiError(404, "not_found");

    const name = body.name ? body.name.trim().slice(0, 80) : existing.name;
    const email = body.email !== undefined ? (body.email ? body.email.trim().toLowerCase() : null) : existing.email;
    const phone = body.phone !== undefined ? (body.phone ? body.phone.trim() : null) : existing.phone;
    await db
      .update(userContacts)
      .set({ name, email, phone })
      .where(and(eq(userContacts.id, id), eq(userContacts.userId, userId)));

    const matched = email ? (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0] : undefined;
    const contact: UserContact = {
      id: existing.id,
      name,
      email,
      phone,
      friendKey: canonicalFriendKey({ userId: matched?.id ?? null, email, name }),
      createdAt: existing.createdAt,
    };
    return c.json(contact);
  });

  app.delete("/ledger/contacts/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    await db.delete(userContacts).where(and(eq(userContacts.id, id), eq(userContacts.userId, userId)));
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
      const tokenHash = `chillar:${id}`;
      const now = Date.now();
      const targetUserId = friend.userId ?? userId;
      const claimFriendKey = friend.userId ? `u:${userId}` : friend.friendKey;
      await db.transaction(async (tx) => {
        await tx.insert(publicLinks).values({
          tokenHash,
          kind: "pay",
          ownerId: userId,
          targetType: "chillar_maaf",
          targetId: friend.friendKey,
          meta: { friendName: friend.name, currency },
          expiresAt: now + 7 * DAY_MS,
          revokedAt: now,
          createdAt: now,
          lastAccessedAt: null,
        });
        await tx.insert(payClaims).values({
          id,
          tokenHash,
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
        tokenHash,
        createdAt: now,
      });

      await tx.insert(publicLinks).values({
        tokenHash,
        kind: "claim",
        ownerId: userId,
        targetType: "claim_session",
        targetId: sessionId,
        meta: { merchant: body.merchant, tripId: body.tripId },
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
        .set({ locked: true, appliedExpenseId: expId })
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
      if (sess.tokenHash) {
        await tx.update(publicLinks).set({ revokedAt: Date.now() }).where(eq(publicLinks.tokenHash, sess.tokenHash));
      }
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
  app.get("/ledger/collections", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();

    const [ownedRows, contribHits, membershipHits] = await Promise.all([
      db.select({ id: collections.id }).from(collections).where(eq(collections.ownerId, userId)),
      db
        .select({ collectionId: collectionContributions.collectionId })
        .from(collectionContributions)
        .where(eq(collectionContributions.contributorUserId, userId)),
      db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId)),
    ]);

    const memberTripIds = [...new Set(membershipHits.map((m) => m.tripId))];
    const groupCols =
      memberTripIds.length > 0
        ? await db.select({ id: collections.id }).from(collections).where(inArray(collections.tripId, memberTripIds))
        : [];

    const accessibleIds = [
      ...new Set([
        ...ownedRows.map((r) => r.id),
        ...contribHits.map((r) => r.collectionId),
        ...groupCols.map((r) => r.id),
      ]),
    ];
    if (accessibleIds.length === 0) return c.json<Collection[]>([]);

    const rows = await db
      .select()
      .from(collections)
      .where(inArray(collections.id, accessibleIds))
      .orderBy(desc(collections.createdAt));

    const ownerIds = [...new Set(rows.map((r) => r.ownerId))];
    const tripIds = [...new Set(rows.map((r) => r.tripId).filter((t): t is string => Boolean(t)))];
    const [ownerRows, tripRows, contribRows] = await Promise.all([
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
        .where(inArray(collectionContributions.collectionId, accessibleIds))
        .orderBy(desc(collectionContributions.createdAt)),
    ]);

    const ownerMap = new Map(ownerRows.map((u) => [u.id, u]));
    const tripMap = new Map(tripRows.map((t) => [t.id, t.name]));
    const byCol = new Map<string, CollectionContribution[]>();
    for (const r of contribRows) {
      const arr = byCol.get(r.collectionId) ?? [];
      arr.push(mapContribution(r));
      byCol.set(r.collectionId, arr);
    }

    return c.json<Collection[]>(
      rows.map((r) => {
        const owner = ownerMap.get(r.ownerId);
        return summarizeCollection(
          r,
          owner?.name ?? "Organiser",
          owner?.upiId ?? null,
          owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
          byCol.get(r.id) ?? [],
          { viewerId: userId, tripName: r.tripId ? (tripMap.get(r.tripId) ?? null) : null },
        );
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

      await db.transaction(async (tx) => {
        await tx.insert(collections).values({
          id,
          tripId: body.tripId ?? null,
          ownerId: userId,
          title: body.title,
          description: body.description ?? null,
          mode: body.mode,
          currency: body.currency,
          targetAmount: body.targetAmount ?? null,
          perHeadAmount: body.perHeadAmount ?? null,
          startDate: body.startDate ?? null,
          deadline: body.deadline ?? null,
          status: "open",
          tokenHash,
          createdAt: now,
          closedAt: null,
        });
        await tx.insert(publicLinks).values({
          tokenHash,
          kind: "collection",
          ownerId: userId,
          targetType: "collection",
          targetId: id,
          meta: { title: body.title, currency: body.currency },
          expiresAt,
          revokedAt: null,
          createdAt: now,
          lastAccessedAt: null,
        });
      });

      const createdRow = (await db.select().from(collections).where(eq(collections.id, id)))[0]!;
      const col = summarizeCollection(
        createdRow,
        owner?.name ?? "Organiser",
        owner?.upiId ?? null,
        owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
        [],
        { viewerId: userId, tripName },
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
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row) throw new ApiError(404, "not_found");

    const contribs = await db
      .select()
      .from(collectionContributions)
      .where(eq(collectionContributions.collectionId, row.id))
      .orderBy(desc(collectionContributions.createdAt));

    const isOwner = row.ownerId === userId;
    const isContributor = contribs.some((ct) => ct.contributorUserId === userId);
    const isMember = row.tripId
      ? (await db.select().from(tripMembers).where(and(eq(tripMembers.tripId, row.tripId), eq(tripMembers.userId, userId)))).length > 0
      : false;
    if (!isOwner && !isContributor && !isMember) throw new ApiError(404, "not_found");

    const [[owner], tripRow] = await Promise.all([
      db.select().from(users).where(eq(users.id, row.ownerId)),
      row.tripId ? db.select().from(trips).where(and(eq(trips.id, row.tripId), isNull(trips.deletedAt))) : Promise.resolve([]),
    ]);

    return c.json<Collection>(
      summarizeCollection(
        row,
        owner?.name ?? "Organiser",
        owner?.upiId ?? null,
        owner?.paymentRail ?? (owner?.upiId ? "upi" : null),
        contribs.map(mapContribution),
        { viewerId: userId, tripName: tripRow[0]?.name ?? null },
      ),
    );
  });

  app.post("/ledger/collections/:id/share-link", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const rawToken = newId();
    const tokenHash = await sha256(rawToken);
    const now = Date.now();
    const expiresAt = collectionExpiryMs(row.deadline, now);

    await db.transaction(async (tx) => {
      await tx.insert(publicLinks).values({
        tokenHash,
        kind: "collection",
        ownerId: userId,
        targetType: "collection",
        targetId: row.id,
        meta: { title: row.title, currency: row.currency },
        expiresAt,
        revokedAt: null,
        createdAt: now,
        lastAccessedAt: null,
      });
      await tx.update(collections).set({ tokenHash }).where(eq(collections.id, row.id));
    });

    return c.json({ token: rawToken, url: `/c/${rawToken}`, expiresAt }, 201);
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

  app.patch("/ledger/collections/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const body = await readRawJson(c);
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 100) : row.title;
    const description =
      body.description === undefined
        ? row.description
        : body.description === null || String(body.description).trim() === ""
          ? null
          : String(body.description).trim().slice(0, 300);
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
        .set({ title, description, startDate, deadline, targetAmount, perHeadAmount, tripId })
        .where(eq(collections.id, id));
      if (row.tokenHash && body.deadline !== undefined) {
        await tx
          .update(publicLinks)
          .set({ expiresAt: collectionExpiryMs(deadline) })
          .where(eq(publicLinks.tokenHash, row.tokenHash));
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
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    await db.transaction(async (tx) => {
      if (row.tokenHash) {
        await tx.update(publicLinks).set({ revokedAt: Date.now() }).where(eq(publicLinks.tokenHash, row.tokenHash));
      }
      await tx.delete(collectionContributions).where(eq(collectionContributions.collectionId, row.id));
      await tx.delete(collections).where(eq(collections.id, row.id));
    });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/contributions", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readBody(c, collectionContribInputSchema);
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");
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
      isSpend,
      status: "confirmed",
      createdAt: now,
      resolvedAt: now,
    });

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

  app.post("/ledger/collections/:id/contributions/:contribId/confirm", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const contrib = (await db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id))))[0];
    if (!contrib) throw new ApiError(404, "not_found");
    if (contrib.status === "confirmed") return c.json({ ok: true, status: "confirmed" });
    if (contrib.status !== "pending") throw new ApiError(409, "already_resolved");

    await db
      .update(collectionContributions)
      .set({ status: "confirmed", resolvedAt: Date.now() })
      .where(eq(collectionContributions.id, contribId));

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
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const contrib = (await db
      .select()
      .from(collectionContributions)
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id))))[0];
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

  app.delete("/ledger/collections/:id/contributions/:contribId", async (c) => {
    const userId = requireUserId(c);
    const { id, contribId } = c.req.param();
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    const deleted = await db
      .delete(collectionContributions)
      .where(and(eq(collectionContributions.id, contribId), eq(collectionContributions.collectionId, row.id)))
      .returning();
    if (deleted.length === 0) throw new ApiError(404, "not_found");
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "contrib_deleted" });
    return c.json({ ok: true });
  });

  app.post("/ledger/collections/:id/close", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(collections).where(eq(collections.id, id)))[0];
    if (!row || row.ownerId !== userId) throw new ApiError(404, "not_found");

    await db
      .update(collections)
      .set({ status: "closed", closedAt: Date.now() })
      .where(eq(collections.id, row.id));
    const audience = await collectionAudienceUserIds(db, row);
    publishSyncEvent(audience, { kind: "collection", resourceId: row.id, action: "closed" });
    return c.json({ ok: true, status: "closed" });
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

    const col = (await db.select().from(collections).where(eq(collections.id, link.targetId)))[0];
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
        isSpend: false,
        status: "pending",
        createdAt: now,
        resolvedAt: null,
      });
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

  // -------------------------------------------------------------------------
  // My Spend & Personal Budget + Data Export
  // -------------------------------------------------------------------------
  app.get("/ledger/my-spend", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");

    const month = new Date().toISOString().slice(0, 7);
    const memberships = await db
      .select({ memberId: tripMembers.id, tripId: tripMembers.tripId })
      .from(tripMembers)
      .where(eq(tripMembers.userId, userId));

    const spentThisMonthByCurrency: Record<string, number> = {};
    const totalSpentAllTimeByCurrency: Record<string, number> = {};

    if (memberships.length > 0) {
      const tripIds = [...new Set(memberships.map((m) => m.tripId))];
      const memberIds = memberships.map((m) => m.memberId);
      const activeTrips = await db
        .select({ id: trips.id })
        .from(trips)
        .where(and(inArray(trips.id, tripIds), isNull(trips.deletedAt)));
      const activeTripSet = new Set(activeTrips.map((t) => t.id));

      if (activeTripSet.size > 0) {
        const expRows = await db
          .select()
          .from(expenses)
          .where(and(inArray(expenses.tripId, [...activeTripSet]), isNull(expenses.deletedAt)));
        const expMap = new Map(expRows.map((e) => [e.id, e]));
        const expIds = expRows.map((e) => e.id);
        if (expIds.length > 0) {
          const shares = await db
            .select()
            .from(expenseShares)
            .where(and(inArray(expenseShares.expenseId, expIds), inArray(expenseShares.memberId, memberIds)));
          for (const sh of shares) {
            if (sh.owed <= 0) continue;
            const exp = expMap.get(sh.expenseId);
            if (!exp) continue;
            totalSpentAllTimeByCurrency[exp.currency] = (totalSpentAllTimeByCurrency[exp.currency] ?? 0) + sh.owed;
            if (exp.date.startsWith(month)) {
              spentThisMonthByCurrency[exp.currency] = (spentThisMonthByCurrency[exp.currency] ?? 0) + sh.owed;
            }
          }
        }
      }
    }

    const summary: MySpendSummary = {
      month,
      monthlyAllowanceMinor: viewer.monthlyAllowanceMinor ?? null,
      currency: viewer.currency,
      spentThisMonthByCurrency,
      totalSpentAllTimeByCurrency,
    };
    return c.json(summary);
  });

  app.get("/ledger/export", async (c) => {
    const userId = requireUserId(c);
    const ctx = await loadViewerFriendContext(userId);
    const db = await getDb();
    const [contacts, ownedCollections] = await Promise.all([
      db.select().from(userContacts).where(eq(userContacts.userId, userId)),
      db.select().from(collections).where(eq(collections.ownerId, userId)),
    ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      user: {
        id: ctx.viewer.id,
        name: ctx.viewer.name,
        email: ctx.viewer.email,
        currency: ctx.viewer.currency,
        lang: ctx.viewer.lang,
        upiId: ctx.viewer.upiId,
        monthlyAllowanceMinor: ctx.viewer.monthlyAllowanceMinor ?? null,
      },
      groups: ctx.groups.map((g) => ({
        id: g.id,
        name: g.name,
        memberCount: g.members.length,
        expenseCount: g.expenses.length,
      })),
      friends: ctx.aggregated,
      loans: ctx.loanRows,
      contacts,
      collections: ownedCollections,
    };

    c.header("Content-Disposition", 'attachment; filename="hisab-export.json"');
    return c.json(payload);
  });
}
