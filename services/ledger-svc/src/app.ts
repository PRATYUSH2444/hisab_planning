import {
  expenseInputSchema,
  settlementInputSchema,
  type ActivityData,
  type ActivityItem,
  type ExpenseInput,
  type Member,
} from "@hisab/contracts";
import { activity, expenses, expenseShares, getDb, receiptBlobs, settlements, tripMembers, trips, users } from "@hisab/db";
import { processNotificationEvent } from "@hisab/notify-svc";
import { ApiError, attachErrorHandler, newId, publishSyncEvent, readBody, requireUserId, type ServiceEnv } from "@hisab/service-kit";
import { loadTripForUser, loadTripMembers } from "@hisab/trip-svc";
import { and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { Hono } from "hono";
import { mountFinalFeaturesRoutes } from "./finalFeatures";
import { mountFriendInviteRoutes } from "./friendInvites";
import { mountFriendMoneyRoutes, runWithIdempotency } from "./friendMoney";
import { emitFriendBalanceUpdated, mountPeopleRoutes } from "./peopleRoutes";
import { mountPhase5Routes } from "./phase5";
import { mountQuickTabRoutes } from "./quickTabs";
import {
  createSignedReceiptUrl,
  deleteReceiptNow,
  getReceiptBytes,
  putReceiptBlob,
  restoreReceiptForExpense,
  softDeleteReceiptForExpense,
  userCanAccessReceipt,
  verifySignedReceiptRequest,
} from "./receiptVault";

export { getReceiptBytes, userCanAccessReceipt };

function validateExpenseShares(e: ExpenseInput, members: Member[]) {
  const memberIds = new Set(members.map((m) => m.id));
  const seen = new Set<string>();
  const shares = e.shares
    .map((s) => {
      if (!memberIds.has(s.memberId) || seen.has(s.memberId)) throw new ApiError(400, "invalid_input");
      seen.add(s.memberId);
      return s;
    })
    .filter((s) => s.paid > 0 || s.owed > 0);

  const paidTotal = shares.reduce((sum, s) => sum + s.paid, 0);
  const owedTotal = shares.reduce((sum, s) => sum + s.owed, 0);
  if (paidTotal !== e.amount || owedTotal !== e.amount) throw new ApiError(400, "shares_do_not_add_up");

  if (e.hiddenFromMember) {
    if (!memberIds.has(e.hiddenFromMember)) throw new ApiError(400, "invalid_input");
    const hiddenShare = shares.find((s) => s.memberId === e.hiddenFromMember);
    if (hiddenShare) throw new ApiError(400, "cannot_charge_hidden_member");
  }

  if (e.splitInputs) {
    for (const memberId of Object.keys(e.splitInputs)) {
      if (!memberIds.has(memberId)) throw new ApiError(400, "invalid_input");
    }
  }
  return shares;
}

function buildExpenseActivity(
  e: Pick<ExpenseInput, "description" | "amount" | "currency" | "shares" | "hiddenFromMember">,
  members: Member[],
): { data: ActivityData; userIds: string[] } {
  const userOf = new Map(members.map((m) => [m.id, m.userId]));
  const hiddenFromUserId = e.hiddenFromMember ? userOf.get(e.hiddenFromMember) ?? null : null;
  const nets: Record<string, number> = {};
  const userIds: string[] = [];
  for (const s of e.shares) {
    const uid = userOf.get(s.memberId) ?? null;
    if (uid && uid !== hiddenFromUserId) {
      userIds.push(uid);
      nets[uid] = s.paid - s.owed;
    }
  }
  return {
    data: {
      description: e.description,
      amount: e.amount,
      currency: e.currency,
      nets,
      ...(hiddenFromUserId ? { hiddenFromUserId } : {}),
    },
    userIds,
  };
}

export function createLedgerApp() {
  const app = new Hono<ServiceEnv>();

  app.get("/health", (c) => c.json({ ok: true, service: "ledger-svc" }));

  // Durable Receipt Vault (Vercel Blob when BLOB_READ_WRITE_TOKEN set, else Neon DB receipt_blobs)
  app.post("/ledger/receipts/upload", async (c) => {
    const userId = requireUserId(c);
    const contentType = c.req.header("content-type") ?? "image/jpeg";
    const buf = new Uint8Array(await c.req.arrayBuffer());
    const r2Key = `receipts/${newId()}`;
    const res = await putReceiptBlob({ key: r2Key, contentType, bytes: buf, uploadedBy: userId });
    return c.json(res, 201);
  });

  app.get("/ledger/receipts/url", async (c) => {
    const userId = requireUserId(c);
    const key = c.req.query("k") ?? "";
    if (!key) throw new ApiError(400, "invalid_input");
    const signed = await createSignedReceiptUrl(key, userId);
    return c.json(signed);
  });

  app.get("/ledger/receipts/view", async (c) => {
    const key = c.req.query("k") ?? "";
    const exp = c.req.query("exp") ?? "";
    const sig = c.req.query("sig") ?? "";
    const valid = await verifySignedReceiptRequest(key, exp, sig);
    if (!valid) throw new ApiError(403, "invalid_or_expired_signature");
    const item = await getReceiptBytes(key);
    if (!item) throw new ApiError(404, "not_found");
    return new Response(Buffer.from(item.bytes), {
      headers: {
        "Content-Type": item.contentType,
        "Cache-Control": "private, max-age=300",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  });

  app.get("/ledger/receipts/:key", async (c) => {
    const userId = requireUserId(c);
    const raw = decodeURIComponent(c.req.param("key"));
    const key = raw.startsWith("receipts/") ? raw : `receipts/${raw}`;
    const allowed = await userCanAccessReceipt(key, userId);
    if (!allowed) throw new ApiError(404, "not_found");
    const item = await getReceiptBytes(key);
    if (!item) throw new ApiError(404, "not_found");
    return new Response(Buffer.from(item.bytes), { headers: { "Content-Type": item.contentType } });
  });

  app.delete("/ledger/receipts/:key", async (c) => {
    const userId = requireUserId(c);
    const raw = decodeURIComponent(c.req.param("key"));
    const key = raw.startsWith("receipts/") ? raw : `receipts/${raw}`;
    await deleteReceiptNow(key, userId);
    return c.json({ ok: true });
  });

  app.post("/trips/:id/expenses", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const members = await loadTripMembers(g.id);
    const body = await readBody(c, expenseInputSchema);
    const shares = validateExpenseShares(
      { ...body, splitInputs: body.splitInputs ?? null, receiptKey: body.receiptKey ?? null },
      members,
    );

    const idem = await runWithIdempotency(body.idempotencyKey, userId, `expense_create_${g.id}`, async () => {
      const db = await getDb();
      const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
      const id = newId();
      const actId = newId();
      const now = Date.now();
      const { data, userIds } = buildExpenseActivity({ ...body, shares }, members);

      await db.transaction(async (tx) => {
        await tx.insert(expenses).values({
          id,
          tripId: g.id,
          description: body.description,
          category: body.category,
          currency: body.currency,
          amount: body.amount,
          date: body.date,
          splitMode: body.splitMode,
          splitInputs: body.splitInputs ?? null,
          receiptKey: body.receiptKey ?? null,
          fromKitty: body.fromKitty ?? false,
          hiddenFromMember: body.hiddenFromMember ?? null,
          pinTag: body.pinTag ?? null,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        });
        await tx.insert(expenseShares).values(
          shares.map((s) => ({ expenseId: id, memberId: s.memberId, paid: s.paid, owed: s.owed })),
        );
        await tx.insert(activity).values({
          id: actId,
          tripId: g.id,
          actorId: userId,
          type: "expense_added",
          data,
          createdAt: now,
        });
      });

      void processNotificationEvent({
        activityId: actId,
        type: "expense_added",
        tripId: g.id,
        tripName: g.name,
        actorId: userId,
        actorName: actor.name,
        data,
        recipientUserIds: userIds,
      });
      const audience = members.map((m) => m.userId).filter((u): u is string => Boolean(u));
      publishSyncEvent(audience, { kind: "trip", resourceId: g.id, action: "expense_added" });
      await emitFriendBalanceUpdated(audience);
      return { status: 201, body: { id } };
    });
    return c.json(idem.body, idem.status as 201);
  });

  app.put("/expenses/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const existing = (await db.select().from(expenses).where(and(eq(expenses.id, id), isNull(expenses.deletedAt))))[0];
    if (!existing) throw new ApiError(404, "not_found");

    const g = await loadTripForUser(existing.tripId, userId);
    const members = await loadTripMembers(g.id);
    const body = await readBody(c, expenseInputSchema);
    const shares = validateExpenseShares(
      { ...body, splitInputs: body.splitInputs ?? null, receiptKey: body.receiptKey ?? null },
      members,
    );

    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
    const actId = newId();
    const now = Date.now();
    const { data, userIds } = buildExpenseActivity({ ...body, shares }, members);

    const nextReceiptKey = body.receiptKey !== undefined ? body.receiptKey : existing.receiptKey;
    await db.transaction(async (tx) => {
      await tx
        .update(expenses)
        .set({
          description: body.description,
          category: body.category,
          currency: body.currency,
          amount: body.amount,
          date: body.date,
          splitMode: body.splitMode,
          splitInputs: body.splitInputs ?? null,
          receiptKey: nextReceiptKey,
          fromKitty: body.fromKitty ?? existing.fromKitty,
          hiddenFromMember: body.hiddenFromMember !== undefined ? body.hiddenFromMember : existing.hiddenFromMember,
          pinTag: body.pinTag !== undefined ? body.pinTag : existing.pinTag,
          updatedAt: now,
        })
        .where(eq(expenses.id, id));
      await tx.delete(expenseShares).where(eq(expenseShares.expenseId, id));
      await tx.insert(expenseShares).values(
        shares.map((s) => ({ expenseId: id, memberId: s.memberId, paid: s.paid, owed: s.owed })),
      );
      await tx.insert(activity).values({
        id: actId,
        tripId: g.id,
        actorId: userId,
        type: "expense_updated",
        data,
        createdAt: now,
      });
      if (existing.receiptKey && existing.receiptKey !== nextReceiptKey) {
        await tx.update(receiptBlobs).set({ deletedAt: now }).where(eq(receiptBlobs.key, existing.receiptKey));
      }
      if (nextReceiptKey && nextReceiptKey !== existing.receiptKey) {
        await tx.update(receiptBlobs).set({ deletedAt: null }).where(eq(receiptBlobs.key, nextReceiptKey));
      }
    });

    void processNotificationEvent({
      activityId: actId,
      type: "expense_updated",
      tripId: g.id,
      tripName: g.name,
      actorId: userId,
      actorName: actor.name,
      data,
      recipientUserIds: userIds,
    });
    const audience = members.map((m) => m.userId).filter((u): u is string => Boolean(u));
    publishSyncEvent(audience, { kind: "trip", resourceId: g.id, action: "expense_updated" });
    await emitFriendBalanceUpdated(audience);
    return c.json({});
  });

  app.delete("/expenses/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const existing = (await db.select().from(expenses).where(and(eq(expenses.id, id), isNull(expenses.deletedAt))))[0];
    if (!existing) throw new ApiError(404, "not_found");

    const g = await loadTripForUser(existing.tripId, userId);
    const [members, shareRows, actorRows] = await Promise.all([
      loadTripMembers(g.id),
      db.select().from(expenseShares).where(eq(expenseShares.expenseId, id)),
      db.select().from(users).where(eq(users.id, userId)),
    ]);

    const { data, userIds } = buildExpenseActivity(
      { description: existing.description, amount: existing.amount, currency: existing.currency, shares: shareRows },
      members,
    );
    data.expenseId = id;
    const actId = newId();
    const now = Date.now();

    await db.transaction(async (tx) => {
      await tx.update(expenses).set({ deletedAt: now }).where(eq(expenses.id, id));
      await tx.insert(activity).values({
        id: actId,
        tripId: g.id,
        actorId: userId,
        type: "expense_deleted",
        data,
        createdAt: now,
      });
      if (existing.receiptKey) {
        await tx.update(receiptBlobs).set({ deletedAt: now }).where(eq(receiptBlobs.key, existing.receiptKey));
      }
    });

    void processNotificationEvent({
      activityId: actId,
      type: "expense_deleted",
      tripId: g.id,
      tripName: g.name,
      actorId: userId,
      actorName: actorRows[0]!.name,
      data,
      recipientUserIds: userIds,
    });
    const audience = members.map((m) => m.userId).filter((u): u is string => Boolean(u));
    publishSyncEvent(audience, { kind: "trip", resourceId: g.id, action: "expense_deleted" });
    await emitFriendBalanceUpdated(audience);
    return c.json({});
  });

  app.post("/trips/:id/settlements", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const members = await loadTripMembers(g.id);
    const body = await readBody(c, settlementInputSchema);
    const from = members.find((m) => m.id === body.from);
    const to = members.find((m) => m.id === body.to);
    if (!from || !to || from.id === to.id) throw new ApiError(400, "invalid_input");

    const idem = await runWithIdempotency(body.idempotencyKey, userId, `settlement_create_${g.id}`, async () => {
      const db = await getDb();
      const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
      const id = newId();
      const actId = newId();
      const now = Date.now();
      const data: ActivityData = {
        paymentId: id,
        amount: body.amount,
        currency: body.currency,
        fromName: from.name,
        fromUserId: from.userId,
        toName: to.name,
        toUserId: to.userId,
      };

      await db.transaction(async (tx) => {
        await tx.insert(settlements).values({
          id,
          tripId: g.id,
          currency: body.currency,
          fromMember: from.id,
          toMember: to.id,
          amount: body.amount,
          date: body.date,
          method: body.method,
          note: body.note ?? null,
          createdBy: userId,
          createdAt: now,
        });
        await tx.insert(activity).values({
          id: actId,
          tripId: g.id,
          actorId: userId,
          type: "payment_added",
          data,
          createdAt: now,
        });
      });

      void processNotificationEvent({
        activityId: actId,
        type: "payment_added",
        tripId: g.id,
        tripName: g.name,
        actorId: userId,
        actorName: actor.name,
        data,
        recipientUserIds: [from.userId, to.userId].filter((u): u is string => Boolean(u)),
      });
      const audience = members.map((m) => m.userId).filter((u): u is string => Boolean(u));
      publishSyncEvent(audience, { kind: "trip", resourceId: g.id, action: "payment_added" });
      await emitFriendBalanceUpdated(audience);
      return { status: 201, body: { id } };
    });
    return c.json(idem.body, idem.status as 201);
  });

  app.put("/settlements/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(settlements).where(and(eq(settlements.id, id), isNull(settlements.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");

    const g = await loadTripForUser(row.tripId, userId);
    const members = await loadTripMembers(g.id);
    const body = await readBody(c, settlementInputSchema);
    const from = members.find((m) => m.id === body.from);
    const to = members.find((m) => m.id === body.to);
    if (!from || !to || from.id === to.id) throw new ApiError(400, "invalid_input");

    await db
      .update(settlements)
      .set({
        currency: body.currency,
        fromMember: from.id,
        toMember: to.id,
        amount: body.amount,
        date: body.date,
        method: body.method,
        note: body.note ?? null,
      })
      .where(eq(settlements.id, id));
    return c.json({ ok: true });
  });

  app.delete("/settlements/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(settlements).where(and(eq(settlements.id, id), isNull(settlements.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");

    const g = await loadTripForUser(row.tripId, userId);
    const members = await loadTripMembers(g.id);
    const from = members.find((m) => m.id === row.fromMember);
    const to = members.find((m) => m.id === row.toMember);
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
    const actId = newId();
    const now = Date.now();
    const data: ActivityData = {
      paymentId: id,
      amount: row.amount,
      currency: row.currency,
      fromName: from?.name,
      fromUserId: from?.userId,
      toName: to?.name,
      toUserId: to?.userId,
    };

    await db.transaction(async (tx) => {
      await tx.update(settlements).set({ deletedAt: now }).where(eq(settlements.id, id));
      await tx.insert(activity).values({
        id: actId,
        tripId: g.id,
        actorId: userId,
        type: "payment_deleted",
        data,
        createdAt: now,
      });
    });

    void processNotificationEvent({
      activityId: actId,
      type: "payment_deleted",
      tripId: g.id,
      tripName: g.name,
      actorId: userId,
      actorName: actor.name,
      data,
      recipientUserIds: [from?.userId, to?.userId].filter((u): u is string => Boolean(u)),
    });
    const audience = members.map((m) => m.userId).filter((u): u is string => Boolean(u));
    publishSyncEvent(audience, { kind: "trip", resourceId: g.id, action: "payment_deleted" });
    await emitFriendBalanceUpdated(audience);
    return c.json({});
  });

  app.get("/activity", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const before = Number(c.req.query("before") ?? 0);
    const mySeats = await db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId));
    const tripIds = mySeats.map((s) => s.tripId);
    if (tripIds.length === 0) return c.json<ActivityItem[]>([]);

    const rows = await db
      .select({
        id: activity.id,
        tripId: activity.tripId,
        tripName: trips.name,
        tripDeletedAt: trips.deletedAt,
        actorId: activity.actorId,
        actorName: users.name,
        type: activity.type,
        data: activity.data,
        createdAt: activity.createdAt,
      })
      .from(activity)
      .innerJoin(trips, eq(trips.id, activity.tripId))
      .innerJoin(users, eq(users.id, activity.actorId))
      .where(
        and(
          inArray(activity.tripId, tripIds),
          before > 0 ? lt(activity.createdAt, before) : undefined,
        ),
      )
      .orderBy(desc(activity.createdAt))
      .limit(100);

    const visible = rows.filter(
      (r) => (r.tripDeletedAt === null || r.type === "group_deleted") && r.data.hiddenFromUserId !== userId,
    );
    const expIds = visible.map((r) => r.data.expenseId).filter((x): x is string => Boolean(x));
    const payIds = visible.map((r) => r.data.paymentId).filter((x): x is string => Boolean(x));

    const deletedExpSet = new Set(
      expIds.length > 0
        ? (await db.select({ id: expenses.id }).from(expenses).where(and(inArray(expenses.id, expIds), isNotNull(expenses.deletedAt)))).map((r) => r.id)
        : [],
    );
    const deletedPaySet = new Set(
      payIds.length > 0
        ? (await db.select({ id: settlements.id }).from(settlements).where(and(inArray(settlements.id, payIds), isNotNull(settlements.deletedAt)))).map((r) => r.id)
        : [],
    );

    return c.json<ActivityItem[]>(
      visible.map((r) => {
        let canRevert = false;
        if (r.type === "group_deleted") canRevert = r.tripDeletedAt !== null;
        else if (r.type === "expense_deleted") canRevert = r.data.expenseId ? deletedExpSet.has(r.data.expenseId) : false;
        else if (r.type === "payment_deleted") canRevert = r.data.paymentId ? deletedPaySet.has(r.data.paymentId) : false;

        return {
          id: r.id,
          tripId: r.tripId,
          tripName: r.tripName,
          tripDeleted: r.tripDeletedAt !== null,
          canRevert,
          actorId: r.actorId,
          actorName: r.actorName,
          type: r.type,
          data: r.data,
          createdAt: r.createdAt,
        };
      }),
    );
  });

  app.post("/activity/:id/revert", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const act = (await db.select().from(activity).where(eq(activity.id, id)))[0];
    if (!act) throw new ApiError(404, "not_found");

    const member = (await db.select().from(tripMembers).where(and(eq(tripMembers.tripId, act.tripId), eq(tripMembers.userId, userId))))[0];
    if (!member) throw new ApiError(403, "not_group_member");

    if (act.type === "group_deleted") {
      await db.update(trips).set({ deletedAt: null }).where(eq(trips.id, act.tripId));
      return c.json({ ok: true, type: act.type, id: act.tripId });
    }
    if (act.type === "expense_deleted" && act.data.expenseId) {
      const exp = (await db.select({ receiptKey: expenses.receiptKey }).from(expenses).where(eq(expenses.id, act.data.expenseId)))[0];
      await db.transaction(async (tx) => {
        await tx.update(expenses).set({ deletedAt: null }).where(eq(expenses.id, act.data.expenseId!));
        if (exp?.receiptKey) {
          await tx.update(receiptBlobs).set({ deletedAt: null }).where(eq(receiptBlobs.key, exp.receiptKey));
        }
      });
      return c.json({ ok: true, type: act.type, id: act.data.expenseId });
    }
    if (act.type === "payment_deleted" && act.data.paymentId) {
      await db.update(settlements).set({ deletedAt: null }).where(eq(settlements.id, act.data.paymentId));
      return c.json({ ok: true, type: act.type, id: act.data.paymentId });
    }
    throw new ApiError(400, "cannot_revert");
  });

  mountFriendInviteRoutes(app);
  mountFriendMoneyRoutes(app);
  mountQuickTabRoutes(app);
  mountPeopleRoutes(app);
  mountPhase5Routes(app);
  mountFinalFeaturesRoutes(app);

  return attachErrorHandler(app);
}
