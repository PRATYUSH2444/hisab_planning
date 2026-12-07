import {
  expenseInputSchema,
  settlementInputSchema,
  type ActivityData,
  type ActivityItem,
  type ActivityPagedResponse,
  type ExpenseInput,
  type FxRatesResponse,
  type Member,
} from "@hisab/contracts";
import { FALLBACK_FX_RATES_USD } from "@hisab/core";
import {
  activity,
  expenses,
  expenseShares,
  friendActivity,
  getDb,
  loanRepayments,
  loans,
  quickTabEntries,
  quickTabs,
  receiptBlobs,
  settlements,
  tripMembers,
  trips,
  users,
} from "@hisab/db";
import { processNotificationEvent, type UnregisteredExpenseRecipient } from "@hisab/notify-svc";
import { ApiError, attachErrorHandler, newId, publishSyncEvent, readBody, requireUserId, type ServiceEnv } from "@hisab/service-kit";
import { loadTripForUser, loadTripMembers } from "@hisab/trip-svc";
import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { mountFinalFeaturesRoutes } from "./finalFeatures";
import { mountFriendInviteRoutes } from "./friendInvites";
import { mountFriendMoneyRoutes, runWithIdempotency } from "./friendMoney";
import { emitFriendBalanceUpdated, mountPeopleRoutes } from "./peopleRoutes";
import { mountPhase5Routes } from "./phase5";
import { mountQuickTabRoutes } from "./quickTabs";
import {
  assertOwnedReceiptKey,
  createSignedReceiptUrl,
  deleteReceiptNow,
  getReceiptBytes,
  putReceiptBlob,
  restoreReceiptForExpense,
  softDeleteReceiptForExpense,
  userCanAccessReceipt,
  verifySignedReceiptRequest,
} from "./receiptVault";

let fxCache: { updatedAt: number; source: "live" | "cached" | "fallback"; perUsd: Record<string, number> } | null = null;
const FX_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

async function resolveFxRates(): Promise<FxRatesResponse> {
  const now = Date.now();
  if (fxCache && now - fxCache.updatedAt < FX_CACHE_TTL_MS) {
    return {
      base: "USD",
      updatedAt: fxCache.updatedAt,
      source: fxCache.source === "live" ? "cached" : fxCache.source,
      perUsd: fxCache.perUsd,
    };
  }
  const merged: Record<string, number> = { ...FALLBACK_FX_RATES_USD };
  if (process.env.VITEST === "true" || process.env.DISABLE_EXTERNAL_FX === "1") {
    fxCache = { updatedAt: now, source: "fallback", perUsd: merged };
    return { base: "USD", updatedAt: now, source: "fallback", perUsd: merged };
  }
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const json = (await res.json()) as { rates?: Record<string, unknown> };
      if (json.rates && typeof json.rates === "object") {
        for (const [k, v] of Object.entries(json.rates)) {
          if (typeof v === "number" && Number.isFinite(v) && v > 0) {
            merged[k.toUpperCase()] = v;
          }
        }
        fxCache = { updatedAt: now, source: "live", perUsd: merged };
        return { base: "USD", updatedAt: now, source: "live", perUsd: merged };
      }
    }
  } catch {
    // Fall back cleanly to offline baseline rates
  }
  fxCache = { updatedAt: now, source: "fallback", perUsd: merged };
  return { base: "USD", updatedAt: now, source: "fallback", perUsd: merged };
}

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

async function resolveMembersForExpenseNotify(
  db: Awaited<ReturnType<typeof getDb>>,
  members: Member[],
): Promise<Member[]> {
  const unlinked = members.filter((m) => !m.userId && m.email);
  if (unlinked.length === 0) return members;
  const emails = [...new Set(unlinked.map((m) => m.email!.trim().toLowerCase()))];
  const matched = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(inArray(sql`LOWER(${users.email})`, emails));
  if (matched.length === 0) return members;
  const byEmail = new Map(matched.map((u) => [u.email.toLowerCase(), u]));
  const updated: Member[] = [];
  for (const m of members) {
    if (!m.userId && m.email) {
      const hit = byEmail.get(m.email.trim().toLowerCase());
      if (hit) {
        await db.update(tripMembers).set({ userId: hit.id }).where(eq(tripMembers.id, m.id));
        updated.push({ ...m, userId: hit.id, name: hit.name, email: null, hasEmail: true });
        continue;
      }
    }
    updated.push(m);
  }
  return updated;
}

function buildUnregisteredExpenseRecipients(
  shares: Array<{ memberId: string; paid: number; owed: number }>,
  members: Member[],
  actorUserId: string,
  hiddenFromMember?: string | null,
): UnregisteredExpenseRecipient[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const out: UnregisteredExpenseRecipient[] = [];
  for (const s of shares) {
    if (s.paid === 0 && s.owed === 0) continue;
    const m = byId.get(s.memberId);
    if (!m || m.userId || !m.email || m.id === hiddenFromMember) continue;
    if (m.userId === actorUserId) continue;
    out.push({ email: m.email, name: m.name, netMinor: s.paid - s.owed });
  }
  return out;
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

  app.get("/ledger/fx-rates", async (c) => {
    requireUserId(c);
    const data = await resolveFxRates();
    return c.json<FxRatesResponse>(data);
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
      const freshMembers = await resolveMembersForExpenseNotify(db, members);
      const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
      const id = newId();
      const actId = newId();
      const now = Date.now();
      const { data, userIds } = buildExpenseActivity({ ...body, shares }, freshMembers);
      const unregisteredRecipients = buildUnregisteredExpenseRecipients(
        shares,
        freshMembers,
        userId,
        body.hiddenFromMember ?? null,
      );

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
          receiptMeta: body.receiptMeta ?? null,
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
        tripName: g.isDirect ? "Direct split" : g.name,
        isDirect: Boolean(g.isDirect),
        urlPath: g.isDirect ? `/direct/${g.id}` : `/trips/${g.id}`,
        actorId: userId,
        actorName: actor.name,
        data,
        recipientUserIds: userIds,
        unregisteredRecipients,
      }).catch((err) => console.error("[notify] expense_added dispatch failed:", err));
      const audience = freshMembers.map((m) => m.userId).filter((u): u is string => Boolean(u));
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

    const freshMembers = await resolveMembersForExpenseNotify(db, members);
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
    const actId = newId();
    const now = Date.now();
    const { data, userIds } = buildExpenseActivity({ ...body, shares }, freshMembers);
    const unregisteredRecipients = buildUnregisteredExpenseRecipients(
      shares,
      freshMembers,
      userId,
      body.hiddenFromMember ?? null,
    );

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
          receiptMeta: body.receiptMeta !== undefined ? body.receiptMeta : existing.receiptMeta,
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
      tripName: g.isDirect ? "Direct split" : g.name,
      isDirect: Boolean(g.isDirect),
      urlPath: g.isDirect ? `/direct/${g.id}` : `/trips/${g.id}`,
      actorId: userId,
      actorName: actor.name,
      data,
      recipientUserIds: userIds,
      unregisteredRecipients,
    }).catch((err) => console.error("[notify] expense_updated dispatch failed:", err));
    const audience = freshMembers.map((m) => m.userId).filter((u): u is string => Boolean(u));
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
      tripName: g.isDirect ? "Direct split" : g.name,
      isDirect: Boolean(g.isDirect),
      urlPath: g.isDirect ? `/direct/${g.id}` : `/trips/${g.id}`,
      actorId: userId,
      actorName: actorRows[0]!.name,
      data,
      recipientUserIds: userIds,
    }).catch((err) => console.error("[notify] expense_deleted dispatch failed:", err));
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
      const validProofKey = await assertOwnedReceiptKey(body.proofKey, userId);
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
          reference: body.reference?.trim() || null,
          proofKey: validProofKey,
          paidCurrency: body.paidCurrency ?? null,
          paidAmount: body.paidAmount ?? null,
          fxRate: body.fxRate ?? null,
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
        tripName: g.isDirect ? "Direct split" : g.name,
        isDirect: Boolean(g.isDirect),
        urlPath: g.isDirect ? `/direct/${g.id}` : `/trips/${g.id}`,
        actorId: userId,
        actorName: actor.name,
        data,
        recipientUserIds: [from.userId, to.userId].filter((u): u is string => Boolean(u)),
      }).catch((err) => console.error("[notify] payment_added dispatch failed:", err));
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

    const validProofKey = body.proofKey !== undefined ? await assertOwnedReceiptKey(body.proofKey, userId) : row.proofKey;
    await db
      .update(settlements)
      .set({
        currency: body.currency,
        fromMember: from.id,
        toMember: to.id,
        amount: body.amount,
        date: body.date,
        method: body.method,
        reference: body.reference !== undefined ? body.reference?.trim() || null : row.reference,
        proofKey: validProofKey,
        paidCurrency: body.paidCurrency !== undefined ? (body.paidCurrency ?? null) : row.paidCurrency,
        paidAmount: body.paidAmount !== undefined ? (body.paidAmount ?? null) : row.paidAmount,
        fxRate: body.fxRate !== undefined ? (body.fxRate ?? null) : row.fxRate,
        note: body.note ?? null,
      })
      .where(eq(settlements.id, id));
    const audience = members.map((m) => m.userId).filter((u): u is string => Boolean(u));
    publishSyncEvent(audience, { kind: "trip", resourceId: g.id, action: "payment_updated" });
    await emitFriendBalanceUpdated(audience);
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

    const merged: ActivityItem[] = [];

    if (tripIds.length > 0) {
      const rows = await db
        .select({
          id: activity.id,
          tripId: activity.tripId,
          tripName: trips.name,
          isDirect: trips.isDirect,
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
        .limit(80);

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

      for (const r of visible) {
        let canRevert = false;
        if (r.type === "group_deleted") canRevert = r.tripDeletedAt !== null;
        else if (r.type === "expense_deleted") canRevert = r.data.expenseId ? deletedExpSet.has(r.data.expenseId) : false;
        else if (r.type === "payment_deleted") canRevert = r.data.paymentId ? deletedPaySet.has(r.data.paymentId) : false;

        merged.push({
          id: r.id,
          tripId: r.tripId,
          tripName: r.isDirect ? "Direct split" : r.tripName,
          isDirect: Boolean(r.isDirect),
          tripDeleted: r.tripDeletedAt !== null,
          canRevert,
          actorId: r.actorId,
          actorName: r.actorName,
          type: r.type,
          data: r.data,
          createdAt: r.createdAt,
        });
      }
    }

    // Also include Everyday ledger items (Quick Tabs, Udhaar & non-trip settlements)
    const viewer = (await db.select({ name: users.name }).from(users).where(eq(users.id, userId)))[0];
    const [qtRows, loanRows, settleRows] = await Promise.all([
      db
        .select({
          entryId: quickTabEntries.id,
          tabId: quickTabs.id,
          ownerId: quickTabs.ownerId,
          direction: quickTabs.direction,
          category: quickTabs.category,
          currency: quickTabs.currency,
          note: quickTabs.note,
          createdAt: quickTabs.createdAt,
          friendId: quickTabEntries.friendId,
          counterpartyUserId: quickTabEntries.counterpartyUserId,
          friendNameSnapshot: quickTabEntries.friendNameSnapshot,
          amountMinor: quickTabEntries.amountMinor,
          ledgerEntryId: quickTabEntries.ledgerEntryId,
        })
        .from(quickTabEntries)
        .innerJoin(quickTabs, eq(quickTabEntries.quickTabId, quickTabs.id))
        .where(
          and(
            isNull(quickTabEntries.deletedAt),
            isNull(quickTabs.deletedAt),
            or(eq(quickTabs.ownerId, userId), eq(quickTabEntries.counterpartyUserId, userId)),
            before > 0 ? lt(quickTabs.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(quickTabs.createdAt))
        .limit(40),
      db
        .select()
        .from(loans)
        .where(
          and(
            isNull(loans.deletedAt),
            ne(loans.status, "rejected"),
            or(eq(loans.lenderUserId, userId), eq(loans.borrowerUserId, userId)),
            before > 0 ? lt(loans.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(loans.createdAt))
        .limit(40),
      db
        .select()
        .from(friendActivity)
        .where(
          and(
            eq(friendActivity.ownerId, userId),
            eq(friendActivity.type, "settle"),
            isNull(friendActivity.tripId),
            isNull(friendActivity.deletedAt),
            before > 0 ? lt(friendActivity.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(friendActivity.createdAt))
        .limit(30),
    ]);

    const qtOwnerIds = [...new Set(qtRows.filter((r) => r.ownerId !== userId).map((r) => r.ownerId))];
    const qtOwnerNames = new Map<string, string>();
    if (qtOwnerIds.length > 0) {
      const owners = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, qtOwnerIds));
      for (const u of owners) qtOwnerNames.set(u.id, u.name);
    }

    const qtShadowLoanIds = new Set(qtRows.map((r) => r.ledgerEntryId));
    for (const qt of qtRows) {
      const isOwner = qt.ownerId === userId;
      const otherName = isOwner ? qt.friendNameSnapshot : (qtOwnerNames.get(qt.ownerId) ?? qt.friendNameSnapshot);
      const friendKey = isOwner ? (qt.counterpartyUserId ? `u:${qt.counterpartyUserId}` : qt.friendId) : `u:${qt.ownerId}`;
      const viewerOwed = isOwner ? qt.direction === "i_paid" : qt.direction === "they_paid";
      const net = viewerOwed ? qt.amountMinor : -qt.amountMinor;
      merged.push({
        id: `qt:${qt.entryId}`,
        tripId: "",
        tripName: "Quick Tab",
        isDirect: true,
        canRevert: false,
        actorId: qt.ownerId,
        actorName: isOwner ? (viewer?.name ?? "You") : otherName,
        type: "quick_tab_added",
        data: {
          quickTabId: qt.tabId,
          friendKey,
          category: qt.category,
          description: qt.note?.trim() || otherName,
          fromName: otherName,
          toName: isOwner ? viewer?.name : otherName,
          amount: qt.amountMinor,
          currency: qt.currency,
          nets: { [userId]: net },
        },
        createdAt: qt.createdAt,
      });
    }

    const nonQtLoans = loanRows.filter((l) => !qtShadowLoanIds.has(l.id));
    for (const l of nonQtLoans) {
      const iLent = l.lenderUserId === userId;
      const otherUid = iLent ? l.borrowerUserId : l.lenderUserId;
      const otherEmail = iLent ? l.borrowerEmail : l.lenderEmail;
      const otherName = iLent ? l.borrowerName : l.lenderName;
      const friendKey = otherUid ? `u:${otherUid}` : otherEmail ? `e:${otherEmail.toLowerCase()}` : undefined;
      merged.push({
        id: `loan:${l.id}`,
        tripId: "",
        tripName: "Udhaar",
        isDirect: true,
        canRevert: false,
        actorId: l.createdBy,
        actorName: l.createdBy === userId ? (viewer?.name ?? "You") : otherName,
        type: "loan_added",
        data: {
          loanId: l.id,
          friendKey,
          description: l.note ?? undefined,
          fromName: l.lenderName,
          toName: l.borrowerName,
          amount: l.principal,
          currency: l.currency,
          nets: { [userId]: iLent ? l.principal : -l.principal },
        },
        createdAt: l.createdAt,
      });
    }

    const activeLoanIds = nonQtLoans.map((l) => l.id);
    if (activeLoanIds.length > 0) {
      const reps = await db
        .select()
        .from(loanRepayments)
        .where(
          and(
            inArray(loanRepayments.loanId, activeLoanIds),
            eq(loanRepayments.status, "confirmed"),
            before > 0 ? lt(loanRepayments.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(loanRepayments.createdAt))
        .limit(30);
      const loanById = new Map(nonQtLoans.map((l) => [l.id, l]));
      for (const rp of reps) {
        const l = loanById.get(rp.loanId);
        if (!l) continue;
        const iLent = l.lenderUserId === userId;
        merged.push({
          id: `repay:${rp.id}`,
          tripId: "",
          tripName: "Udhaar",
          isDirect: true,
          canRevert: false,
          actorId: rp.enteredBy,
          actorName: rp.enteredBy === userId ? (viewer?.name ?? "You") : (iLent ? l.borrowerName : l.lenderName),
          type: "loan_repaid",
          data: {
            loanId: l.id,
            description: rp.note ?? l.note ?? undefined,
            fromName: l.borrowerName,
            toName: l.lenderName,
            amount: rp.amount,
            currency: l.currency,
          },
          createdAt: rp.createdAt,
        });
      }
    }

    for (const s of settleRows) {
      merged.push({
        id: `fa:${s.id}`,
        tripId: "",
        tripName: "Friends",
        isDirect: true,
        canRevert: false,
        actorId: userId,
        actorName: viewer?.name ?? "You",
        type: "friend_settled",
        data: {
          friendKey: s.friendKey,
          description: s.summary,
          amount: s.amountMinor ?? undefined,
          currency: s.currency ?? undefined,
        },
        createdAt: s.createdAt,
      });
    }

    merged.sort((a, b) => b.createdAt - a.createdAt);
    if (c.req.query("paginated") === "1") {
      const pageLimit = Math.min(100, Math.max(10, Number(c.req.query("limit") ?? 40) || 40));
      const items = merged.slice(0, pageLimit);
      const nextCursor = merged.length > pageLimit && items.length > 0 ? items[items.length - 1]!.createdAt : null;
      return c.json<ActivityPagedResponse>({ items, nextCursor });
    }
    return c.json<ActivityItem[]>(merged.slice(0, 100));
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
