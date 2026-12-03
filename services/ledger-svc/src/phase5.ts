import {
  CATEGORIES,
  isoDateSchema,
  kittyEntryInputSchema,
  minorAmountSchema,
  quickTabInputSchema,
  recurringBillInputSchema,
  turnTrackerInputSchema,
  type Category,
  type Expense,
  type KittyEntry,
  type KittySummary,
  type QuickTabTag,
  type RecurringBill,
  type SplitPreset,
  type TurnTracker,
  type WrapupSummary,
} from "@hisab/contracts";
import {
  advanceRecurringDate,
  formatMoney,
  netBalances,
  pairwiseDebts,
  simplifyDebts,
  splitByWeights,
  type LedgerExpense,
  type LedgerPayment,
} from "@hisab/core";
import {
  activity,
  expenses,
  expenseShares,
  getDb,
  kittyContributions,
  loanEvents,
  loans,
  recurringBills,
  settlements,
  tripMembers,
  trips,
  turnTrackers,
  users,
} from "@hisab/db";
import { notifyUsersDirect } from "@hisab/notify-svc";
import { ApiError, newId, publishSyncEvent, readBody, requireUserId, sha256, type ServiceEnv } from "@hisab/service-kit";
import { loadTripForUser, loadTripMembers } from "@hisab/trip-svc";
import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import type { Hono } from "hono";
import { runWithIdempotency } from "./friendMoney";

const QUICK_TAB_LABELS: Record<QuickTabTag, string> = {
  chai: "Chai / Coffee",
  auto: "Auto / Metro",
  snacks: "Snacks / Maggi",
  lunch: "Lunch / Canteen",
  other: "Quick Tab",
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Materializes any due fixed recurring bills into actual group expenses,
 * advancing each bill's nextDueDate atomically so repeated calls never double-post.
 */
export async function materializeFixedRecurringForTrips(tripIds: string[]): Promise<number> {
  if (tripIds.length === 0) return 0;
  const db = await getDb();
  const today = todayIso();

  const dueBills = await db
    .select()
    .from(recurringBills)
    .where(
      and(
        inArray(recurringBills.tripId, tripIds),
        eq(recurringBills.isVariable, false),
        eq(recurringBills.paused, false),
        lte(recurringBills.nextDueDate, today),
      ),
    );

  let posted = 0;
  for (const bill of dueBills) {
    if (!bill.amount || bill.amount <= 0 || bill.memberIds.length === 0) continue;
    const uniqueMembers = [...new Set(bill.memberIds)];
    let curDue = bill.nextDueDate;
    let guard = 0;
    while (curDue <= today && guard < 12) {
      guard += 1;
      const dueDate = curDue;
      const nextDate = advanceRecurringDate(dueDate, bill.cadence, bill.dayOfPeriod);
      const owedShares = splitByWeights(
        bill.amount,
        uniqueMembers.map(() => 1),
      );
      const now = Date.now();
      const expId = newId();
      const actId = newId();

      const didAdvance = await db.transaction(async (tx) => {
        const updated = await tx
          .update(recurringBills)
          .set({ nextDueDate: nextDate, lastPostedDate: dueDate })
          .where(and(eq(recurringBills.id, bill.id), eq(recurringBills.nextDueDate, dueDate)))
          .returning();

        if (updated.length === 0) return false;

        await tx.insert(expenses).values({
          id: expId,
          tripId: bill.tripId,
          description: `${bill.title} (Auto)`,
          category: bill.category,
          currency: bill.currency,
          amount: bill.amount!,
          date: dueDate,
          splitMode: "equal",
          splitInputs: null,
          receiptKey: null,
          fromKitty: false,
          hiddenFromMember: null,
          pinTag: null,
          createdBy: bill.createdBy,
          createdAt: now,
          updatedAt: now,
        });

        const shareMap = new Map<string, { paid: number; owed: number }>();
        shareMap.set(bill.paidByMember, { paid: bill.amount!, owed: 0 });
        uniqueMembers.forEach((mId, idx) => {
          const cur = shareMap.get(mId) ?? { paid: 0, owed: 0 };
          cur.owed += owedShares[idx] ?? 0;
          shareMap.set(mId, cur);
        });

        await tx.insert(expenseShares).values(
          [...shareMap.entries()].map(([memberId, val]) => ({
            expenseId: expId,
            memberId,
            paid: val.paid,
            owed: val.owed,
          })),
        );

        await tx.insert(activity).values({
          id: actId,
          tripId: bill.tripId,
          actorId: bill.createdBy,
          type: "expense_added",
          data: {
            expenseId: expId,
            description: `${bill.title} (Auto)`,
            amount: bill.amount!,
            currency: bill.currency,
          },
          createdAt: now,
        });
        return true;
      });

      if (!didAdvance) break;
      posted += 1;
      curDue = nextDate;
      void (async () => {
        const rows = await db.select({ userId: tripMembers.userId }).from(tripMembers).where(eq(tripMembers.tripId, bill.tripId));
        const uids = rows.map((r) => r.userId).filter((u): u is string => Boolean(u));
        if (uids.length > 0) {
          await notifyUsersDirect({
            recipientUserIds: uids,
            title: `Auto-bill posted: ${bill.title}`,
            body: `${bill.title} (${formatMoney(bill.amount!, bill.currency, "en")}) was auto-split on ${dueDate}.`,
          });
        }
      })().catch(() => {});
    }
  }
  return posted;
}

export function mountPhase5Routes(app: Hono<ServiceEnv>) {
  // -------------------------------------------------------------------------
  // 4. 3-Second "Chai Tab" (Instant Micro-IOU in Friend Ledger + Udhaar Book)
  // -------------------------------------------------------------------------
  app.post("/ledger/quick-tab", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, quickTabInputSchema);

    const res = await runWithIdempotency(body.idempotencyKey, userId, "quick_tab", async () => {
      const db = await getDb();
      const actor = (await db.select().from(users).where(eq(users.id, userId)))[0];
      if (!actor) throw new ApiError(401, "not_signed_in");

      const cpEmail = body.counterpartyEmail?.trim().toLowerCase() ?? null;
      let cpUserId = body.counterpartyUserId ?? null;
      let cpName = body.counterpartyName.trim();
      if (!cpUserId && cpEmail) {
        const matched = (await db.select().from(users).where(eq(users.email, cpEmail)))[0];
        if (matched) {
          cpUserId = matched.id;
          cpName = matched.name;
        }
      } else if (cpUserId) {
        const matched = (await db.select().from(users).where(eq(users.id, cpUserId)))[0];
        if (matched) cpName = matched.name;
      }

      if (cpUserId === userId) throw new ApiError(400, "cannot_loan_to_self");

      const id = newId();
      const now = Date.now();
      const date = todayIso();
      const tag = body.tag ?? "chai";
      const note = body.note?.trim() || QUICK_TAB_LABELS[tag] || "Chai Tab";
      const isTheyOwe = body.direction !== "i_owe";

      const lenderUserId = isTheyOwe ? userId : cpUserId;
      const borrowerUserId = isTheyOwe ? cpUserId : userId;
      const lenderName = isTheyOwe ? actor.name : cpName;
      const borrowerName = isTheyOwe ? cpName : actor.name;
      const lenderEmail = isTheyOwe ? actor.email : cpEmail;
      const borrowerEmail = isTheyOwe ? cpEmail : actor.email;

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
          currency: body.currency,
          principal: body.amount,
          forgivenMinor: 0,
          tag,
          note,
          date,
          dueDate: null,
          confirmedByCounterparty: true,
          status: "active",
          confirmTokenHash: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: id,
          actorId: userId,
          type: "quick_tab_created",
          data: { tag, amount: body.amount, currency: body.currency, counterpartyName: cpName },
          createdAt: now,
        });
      });

      publishSyncEvent([userId, ...(cpUserId ? [cpUserId] : [])], {
        kind: "friend",
        resourceId: cpUserId ? `u:${cpUserId}` : undefined,
        action: "FRIEND_BALANCE_UPDATED",
      });
      return { status: 201, body: { id, tag, note } };
    });

    return c.json(res.body, res.status as 201);
  });

  // -------------------------------------------------------------------------
  // 1A. Recurring Flat & Subscription Autopilot
  // -------------------------------------------------------------------------
  app.get("/trips/:id/recurring", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    await materializeFixedRecurringForTrips([g.id]);
    const db = await getDb();
    const rows = await db
      .select()
      .from(recurringBills)
      .where(eq(recurringBills.tripId, g.id))
      .orderBy(asc(recurringBills.nextDueDate));
    return c.json<RecurringBill[]>(
      rows.map((r) => ({
        id: r.id,
        tripId: r.tripId,
        title: r.title,
        category: r.category,
        currency: r.currency,
        amount: r.amount,
        isVariable: r.isVariable,
        cadence: r.cadence,
        dayOfPeriod: r.dayOfPeriod,
        paidByMember: r.paidByMember,
        memberIds: r.memberIds,
        nextDueDate: r.nextDueDate,
        lastPostedDate: r.lastPostedDate,
        paused: r.paused,
        createdAt: r.createdAt,
      })),
    );
  });

  app.post("/trips/:id/recurring", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const members = await loadTripMembers(g.id);
    const memberSet = new Set(members.map((m) => m.id));
    const body = await readBody(c, recurringBillInputSchema);
    if (!memberSet.has(body.paidByMember) || body.memberIds.some((m) => !memberSet.has(m))) {
      throw new ApiError(400, "invalid_input");
    }
    if (!body.isVariable && (!body.amount || body.amount <= 0)) {
      throw new ApiError(400, "invalid_input");
    }

    const db = await getDb();
    const id = newId();
    const now = Date.now();
    const uniqueMembers = [...new Set(body.memberIds)];
    await db.insert(recurringBills).values({
      id,
      tripId: g.id,
      title: body.title,
      category: body.category,
      currency: body.currency,
      amount: body.amount ?? null,
      isVariable: body.isVariable,
      cadence: body.cadence,
      dayOfPeriod: body.dayOfPeriod,
      paidByMember: body.paidByMember,
      memberIds: uniqueMembers,
      nextDueDate: body.nextDueDate,
      lastPostedDate: null,
      paused: false,
      createdBy: userId,
      createdAt: now,
    });
    return c.json({ id }, 201);
  });

  app.post("/recurring/:id/post", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const bill = (await db.select().from(recurringBills).where(eq(recurringBills.id, id)))[0];
    if (!bill) throw new ApiError(404, "not_found");
    await loadTripForUser(bill.tripId, userId);

    const raw = (await c.req.json().catch(() => ({}))) as { amount?: unknown };
    const amount = raw.amount !== undefined ? minorAmountSchema.parse(raw.amount) : bill.amount;
    if (!amount || amount <= 0) throw new ApiError(400, "invalid_input");

    const expId = newId();
    const actId = newId();
    const now = Date.now();
    const date = todayIso();
    const nextDue = advanceRecurringDate(
      bill.nextDueDate <= date ? date : bill.nextDueDate,
      bill.cadence,
      bill.dayOfPeriod,
    );

    const owedShares = splitByWeights(
      amount,
      bill.memberIds.map(() => 1),
    );
    const shareMap = new Map<string, { paid: number; owed: number }>();
    shareMap.set(bill.paidByMember, { paid: amount, owed: 0 });
    bill.memberIds.forEach((mId, idx) => {
      const cur = shareMap.get(mId) ?? { paid: 0, owed: 0 };
      cur.owed += owedShares[idx] ?? 0;
      shareMap.set(mId, cur);
    });

    await db.transaction(async (tx) => {
      await tx.insert(expenses).values({
        id: expId,
        tripId: bill.tripId,
        description: bill.title,
        category: bill.category,
        currency: bill.currency,
        amount,
        date,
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
      await tx.insert(expenseShares).values(
        [...shareMap.entries()].map(([memberId, val]) => ({
          expenseId: expId,
          memberId,
          paid: val.paid,
          owed: val.owed,
        })),
      );
      await tx.insert(activity).values({
        id: actId,
        tripId: bill.tripId,
        actorId: userId,
        type: "expense_added",
        data: { expenseId: expId, description: bill.title, amount, currency: bill.currency },
        createdAt: now,
      });
      await tx
        .update(recurringBills)
        .set({ lastPostedDate: date, nextDueDate: nextDue })
        .where(eq(recurringBills.id, id));
    });

    return c.json({ ok: true, expenseId: expId, nextDueDate: nextDue }, 201);
  });

  app.patch("/recurring/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const bill = (await db.select().from(recurringBills).where(eq(recurringBills.id, id)))[0];
    if (!bill) throw new ApiError(404, "not_found");
    const g = await loadTripForUser(bill.tripId, userId);
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const members = await loadTripMembers(g.id);
    const memberSet = new Set(members.map((m) => m.id));

    const nextMembers = Array.isArray(raw.memberIds)
      ? [...new Set(raw.memberIds.filter((m): m is string => typeof m === "string" && memberSet.has(m)))]
      : bill.memberIds;
    if (nextMembers.length === 0) throw new ApiError(400, "invalid_input");

    const paidByMember =
      typeof raw.paidByMember === "string" && memberSet.has(raw.paidByMember) ? raw.paidByMember : bill.paidByMember;

    const patch = {
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 100) : bill.title,
      category: CATEGORIES.includes(raw.category as Category) ? (raw.category as Category) : bill.category,
      isVariable: typeof raw.isVariable === "boolean" ? raw.isVariable : bill.isVariable,
      amount:
        raw.amount === undefined
          ? bill.amount
          : raw.amount === null
            ? null
            : minorAmountSchema.parse(raw.amount),
      cadence: raw.cadence === "weekly" || raw.cadence === "monthly" ? raw.cadence : bill.cadence,
      dayOfPeriod:
        typeof raw.dayOfPeriod === "number" && Number.isInteger(raw.dayOfPeriod) && raw.dayOfPeriod >= 0 && raw.dayOfPeriod <= 31
          ? raw.dayOfPeriod
          : bill.dayOfPeriod,
      paidByMember,
      memberIds: nextMembers,
      nextDueDate: typeof raw.nextDueDate === "string" ? isoDateSchema.parse(raw.nextDueDate) : bill.nextDueDate,
      paused: typeof raw.paused === "boolean" ? raw.paused : bill.paused,
    };
    await db.update(recurringBills).set(patch).where(eq(recurringBills.id, id));
    return c.json({ ok: true });
  });

  app.delete("/recurring/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const bill = (await db.select().from(recurringBills).where(eq(recurringBills.id, id)))[0];
    if (!bill) throw new ApiError(404, "not_found");
    await loadTripForUser(bill.tripId, userId);
    await db.delete(recurringBills).where(eq(recurringBills.id, id));
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 1B. Baari / Turn Tracker
  // -------------------------------------------------------------------------
  app.get("/trips/:id/turns", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();
    const rows = await db
      .select()
      .from(turnTrackers)
      .where(and(eq(turnTrackers.tripId, g.id), isNull(turnTrackers.deletedAt)))
      .orderBy(asc(turnTrackers.createdAt));

    return c.json<TurnTracker[]>(
      rows.map((r) => ({
        id: r.id,
        tripId: r.tripId,
        title: r.title,
        memberIds: r.memberIds,
        currentIndex: r.currentIndex,
        currentMemberId: r.memberIds[r.currentIndex % Math.max(1, r.memberIds.length)] ?? "",
        lastDoneAt: r.lastDoneAt,
        lastDoneBy: r.lastDoneBy,
        createdAt: r.createdAt,
      })),
    );
  });

  app.post("/trips/:id/turns", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const members = await loadTripMembers(g.id);
    const memberSet = new Set(members.map((m) => m.id));
    const body = await readBody(c, turnTrackerInputSchema);
    if (body.memberIds.some((m) => !memberSet.has(m))) throw new ApiError(400, "invalid_input");

    const db = await getDb();
    const id = newId();
    await db.insert(turnTrackers).values({
      id,
      tripId: g.id,
      title: body.title,
      memberIds: body.memberIds,
      currentIndex: 0,
      lastDoneAt: null,
      lastDoneBy: null,
      createdBy: userId,
      createdAt: Date.now(),
      deletedAt: null,
    });
    return c.json({ id }, 201);
  });

  app.post("/turns/:id/next", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(turnTrackers).where(and(eq(turnTrackers.id, id), isNull(turnTrackers.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    await loadTripForUser(row.tripId, userId);

    const len = Math.max(1, row.memberIds.length);
    const prevMemberId = row.memberIds[row.currentIndex % len] ?? "";
    const nextIndex = (row.currentIndex + 1) % len;
    const now = Date.now();
    await db
      .update(turnTrackers)
      .set({ currentIndex: nextIndex, lastDoneAt: now, lastDoneBy: prevMemberId })
      .where(eq(turnTrackers.id, id));

    return c.json({ ok: true, currentIndex: nextIndex, currentMemberId: row.memberIds[nextIndex] });
  });

  app.patch("/turns/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(turnTrackers).where(and(eq(turnTrackers.id, id), isNull(turnTrackers.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    const g = await loadTripForUser(row.tripId, userId);
    const body = await readBody(c, turnTrackerInputSchema.partial());
    const members = await loadTripMembers(g.id);
    const memberSet = new Set(members.map((m) => m.id));
    if (body.memberIds && body.memberIds.some((m) => !memberSet.has(m))) {
      throw new ApiError(400, "invalid_input");
    }
    const nextMembers = body.memberIds ? [...new Set(body.memberIds)] : row.memberIds;
    if (nextMembers.length < 2) throw new ApiError(400, "invalid_input");
    await db
      .update(turnTrackers)
      .set({
        title: body.title ?? row.title,
        memberIds: nextMembers,
        currentIndex: row.currentIndex % nextMembers.length,
      })
      .where(eq(turnTrackers.id, id));
    return c.json({ ok: true });
  });

  app.delete("/turns/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(turnTrackers).where(and(eq(turnTrackers.id, id), isNull(turnTrackers.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    await loadTripForUser(row.tripId, userId);
    await db.update(turnTrackers).set({ deletedAt: Date.now() }).where(eq(turnTrackers.id, id));
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 2. Shared Squad Kitty / Gullak (Trip Pot)
  // -------------------------------------------------------------------------
  app.get("/trips/:id/kitty", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();
    const [entries, kittyExpenses] = await Promise.all([
      db
        .select()
        .from(kittyContributions)
        .where(and(eq(kittyContributions.tripId, g.id), isNull(kittyContributions.deletedAt)))
        .orderBy(desc(kittyContributions.date), desc(kittyContributions.createdAt)),
      db
        .select()
        .from(expenses)
        .where(and(eq(expenses.tripId, g.id), eq(expenses.fromKitty, true), isNull(expenses.deletedAt))),
    ]);

    const totals: KittySummary["totalsByCurrency"] = {};
    const ensure = (cur: string) =>
      (totals[cur] ??= { deposited: 0, spent: 0, refunded: 0, remaining: 0 });

    for (const e of entries) {
      const b = ensure(e.currency);
      if (e.kind === "deposit") b.deposited += e.amount;
      else b.refunded += e.amount;
    }
    for (const exp of kittyExpenses) {
      ensure(exp.currency).spent += exp.amount;
    }
    for (const b of Object.values(totals)) {
      b.remaining = Math.max(0, b.deposited - b.spent - b.refunded);
    }

    const holderMemberId = entries[0]?.holderMemberId ?? null;
    return c.json<KittySummary>({
      holderMemberId,
      totalsByCurrency: totals,
      entries: entries.map(
        (e): KittyEntry => ({
          id: e.id,
          tripId: e.tripId,
          memberId: e.memberId,
          holderMemberId: e.holderMemberId,
          currency: e.currency,
          amount: e.amount,
          kind: e.kind,
          note: e.note,
          date: e.date,
          createdAt: e.createdAt,
        }),
      ),
    });
  });

  app.post("/trips/:id/kitty", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const members = await loadTripMembers(g.id);
    const memberSet = new Set(members.map((m) => m.id));
    const body = await readBody(c, kittyEntryInputSchema);
    if (!memberSet.has(body.memberId) || !memberSet.has(body.holderMemberId)) {
      throw new ApiError(400, "invalid_input");
    }

    const res = await runWithIdempotency(body.idempotencyKey, userId, `kitty_${g.id}`, async () => {
      const db = await getDb();
      const id = newId();
      await db.insert(kittyContributions).values({
        id,
        tripId: g.id,
        memberId: body.memberId,
        holderMemberId: body.holderMemberId,
        currency: body.currency,
        amount: body.amount,
        kind: body.kind,
        note: body.note ?? null,
        date: body.date,
        createdBy: userId,
        createdAt: Date.now(),
        deletedAt: null,
      });
      return { status: 201, body: { id } };
    });
    return c.json(res.body, res.status as 201);
  });

  app.post("/trips/:id/kitty/refund-all", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const raw = (await c.req.json().catch(() => ({}))) as { currency?: string };
    const cur = raw.currency || g.currency;

    const db = await getDb();
    const today = todayIso();
    const now = Date.now();
    const refunded = await db.transaction(async (tx) => {
      const [entries, kittyExpenses] = await Promise.all([
        tx
          .select()
          .from(kittyContributions)
          .where(and(eq(kittyContributions.tripId, g.id), eq(kittyContributions.currency, cur), isNull(kittyContributions.deletedAt))),
        tx
          .select()
          .from(expenses)
          .where(and(eq(expenses.tripId, g.id), eq(expenses.currency, cur), eq(expenses.fromKitty, true), isNull(expenses.deletedAt))),
      ]);

      const deposited = entries.filter((e) => e.kind === "deposit").reduce((s, e) => s + e.amount, 0);
      const alreadyRefunded = entries.filter((e) => e.kind === "refund").reduce((s, e) => s + e.amount, 0);
      const spent = kittyExpenses.reduce((s, e) => s + e.amount, 0);
      const remaining = Math.max(0, deposited - spent - alreadyRefunded);
      if (remaining <= 0) return 0;

      const holderId = entries[0]?.holderMemberId ?? g.myMemberId;
      const netDepByMember = new Map<string, number>();
      for (const e of entries) {
        const curAmt = netDepByMember.get(e.memberId) ?? 0;
        netDepByMember.set(e.memberId, curAmt + (e.kind === "deposit" ? e.amount : -e.amount));
      }
      const contributors = [...netDepByMember.entries()].filter(([, amt]) => amt > 0);
      if (contributors.length === 0) return 0;

      const shares = splitByWeights(
        remaining,
        contributors.map(([, amt]) => amt),
      );
      const rows = contributors
        .map(([memberId], idx) => ({
          id: newId(),
          tripId: g.id,
          memberId,
          holderMemberId: holderId,
          currency: cur,
          amount: shares[idx] ?? 0,
          kind: "refund" as const,
          note: "Kitty leftover return",
          date: today,
          createdBy: userId,
          createdAt: now,
          deletedAt: null,
        }))
        .filter((r) => r.amount > 0);
      if (rows.length > 0) {
        await tx.insert(kittyContributions).values(rows);
      }
      return remaining;
    });

    return c.json({ ok: true, refunded });
  });

  app.delete("/kitty/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(kittyContributions).where(and(eq(kittyContributions.id, id), isNull(kittyContributions.deletedAt))))[0];
    if (!row) throw new ApiError(404, "not_found");
    await loadTripForUser(row.tripId, userId);
    await db.update(kittyContributions).set({ deletedAt: Date.now() }).where(eq(kittyContributions.id, id));
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 4B. Squad Split Presets (Veg / No Drinks / Flatmates / Custom)
  // -------------------------------------------------------------------------
  app.patch("/trips/:id/presets", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const members = await loadTripMembers(g.id);
    const memberSet = new Set(members.map((m) => m.id));
    const body = (await c.req.json().catch(() => null)) as { presets?: SplitPreset[] } | null;
    if (!body || !Array.isArray(body.presets) || body.presets.length > 15) {
      throw new ApiError(400, "invalid_input");
    }
    const clean: SplitPreset[] = body.presets
      .map((p) => ({
        id: typeof p.id === "string" && p.id ? p.id.slice(0, 40) : newId(),
        name: typeof p.name === "string" ? p.name.trim().slice(0, 40) : "",
        memberIds: Array.isArray(p.memberIds) ? p.memberIds.filter((m) => memberSet.has(m)) : [],
      }))
      .filter((p) => p.name.length > 0 && p.memberIds.length > 0);

    const db = await getDb();
    await db.update(trips).set({ presets: clean }).where(eq(trips.id, g.id));
    return c.json({ ok: true, presets: clean });
  });

  // -------------------------------------------------------------------------
  // 5. "Hisab Wrap-up" Card (Clean Summary + WhatsApp Copy)
  // -------------------------------------------------------------------------
  app.get("/trips/:id/wrapup", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();
    const [members, expRows, setRows, kittyRows, actorRows] = await Promise.all([
      loadTripMembers(g.id),
      db.select().from(expenses).where(and(eq(expenses.tripId, g.id), isNull(expenses.deletedAt))),
      db.select().from(settlements).where(and(eq(settlements.tripId, g.id), isNull(settlements.deletedAt))),
      db.select().from(kittyContributions).where(and(eq(kittyContributions.tripId, g.id), isNull(kittyContributions.deletedAt))),
      db.select().from(users).where(eq(users.id, userId)),
    ]);

    const lang = actorRows[0]?.lang ?? "en";
    const memberById = new Map(members.map((m) => [m.id, m]));
    const expIds = expRows.map((e) => e.id);
    const shares = expIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, expIds)) : [];
    const sharesByExp = new Map<string, Expense["shares"]>();
    for (const s of shares) {
      sharesByExp.set(s.expenseId, [...(sharesByExp.get(s.expenseId) ?? []), { memberId: s.memberId, paid: s.paid, owed: s.owed }]);
    }

    const currencies = new Set<string>();
    const totalSpentByCurrency: Record<string, number> = {};
    for (const e of expRows) {
      currencies.add(e.currency);
      totalSpentByCurrency[e.currency] = (totalSpentByCurrency[e.currency] ?? 0) + e.amount;
    }
    for (const s of setRows) currencies.add(s.currency);
    for (const k of kittyRows) currencies.add(k.currency);

    const wrapupTransfers: WrapupSummary["transfers"] = [];
    for (const cur of currencies) {
      const ledExps: LedgerExpense[] = expRows
        .filter((e) => e.currency === cur)
        .map((e) => {
          const sh = sharesByExp.get(e.id) ?? [];
          return {
            paid: Object.fromEntries(sh.map((x) => [x.memberId, x.paid])),
            owed: Object.fromEntries(sh.map((x) => [x.memberId, x.owed])),
          };
        });
      const ledPays: LedgerPayment[] = [
        ...setRows.filter((s) => s.currency === cur).map((s) => ({ from: s.fromMember, to: s.toMember, amount: s.amount })),
        ...kittyRows
          .filter((k) => k.currency === cur && k.memberId !== k.holderMemberId)
          .map((k) =>
            k.kind === "deposit"
              ? { from: k.memberId, to: k.holderMemberId, amount: k.amount }
              : { from: k.holderMemberId, to: k.memberId, amount: k.amount },
          ),
      ];
      const net = netBalances(ledExps, ledPays);
      const transfers = g.simplify ? simplifyDebts(net) : pairwiseDebts(ledExps, ledPays);
      for (const tr of transfers) {
        if (tr.amount <= 0) continue;
        wrapupTransfers.push({
          fromMemberId: tr.from,
          fromName: memberById.get(tr.from)?.name ?? "?",
          toMemberId: tr.to,
          toName: memberById.get(tr.to)?.name ?? "?",
          currency: cur,
          amount: tr.amount,
          payLinkUrl: null,
        });
      }
    }

    const lines = [
      `${g.name} — Hisab Wrap-up`,
      ...Object.entries(totalSpentByCurrency).map(([cCode, amt]) => `Total spent: ${formatMoney(amt, cCode, lang)}`),
      "",
      ...(wrapupTransfers.length === 0
        ? ["All settled up!"]
        : wrapupTransfers.map(
            (tr) => `• ${tr.fromName} → ${tr.toName}: ${formatMoney(tr.amount, tr.currency, lang)}`,
          )),
    ];

    return c.json<WrapupSummary>({
      tripId: g.id,
      tripName: g.name,
      totalSpentByCurrency,
      transfers: wrapupTransfers,
      shareText: lines.join("\n"),
    });
  });

  // Unused import safety check for sha256 if needed
  void sha256;
}
