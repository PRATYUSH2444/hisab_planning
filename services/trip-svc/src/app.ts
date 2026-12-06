import type {
  Expense,
  FriendSuggestion,
  GroupType,
  InviteInfo,
  ItineraryItem,
  KittyEntry,
  Member,
  Settlement,
  TripDetail,
  TripSummary,
} from "@hisab/contracts";
import { directSplitInputSchema, GROUP_TYPES, isoDateSchema, itineraryInputSchema } from "@hisab/contracts";
import { canonicalFriendKey, isCurrency, MAX_AMOUNT_MINOR, netBalances } from "@hisab/core";
import {
  activity,
  expenses,
  expenseShares,
  getDb,
  itineraryItems,
  kittyContributions,
  recurringBills,
  settlements,
  tripMembers,
  trips,
  turnTrackers,
  users,
} from "@hisab/db";
import { processNotificationEvent } from "@hisab/notify-svc";
import { ApiError, attachErrorHandler, newId, publishSyncEvent, readBody, readRawJson, requireUserId, type ServiceEnv } from "@hisab/service-kit";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import { mountFlatAndImportRoutes } from "./flatAndImport";

export const MAX_MEMBERS = 50;

export async function loadTripForUser(tripId: string, userId: string) {
  const db = await getDb();
  const rows = await db
    .select({ trip: trips, myMemberId: tripMembers.id })
    .from(trips)
    .innerJoin(tripMembers, and(eq(tripMembers.tripId, trips.id), eq(tripMembers.userId, userId)))
    .where(and(eq(trips.id, tripId), isNull(trips.deletedAt)));
  const row = rows[0];
  if (!row) throw new ApiError(404, "trip_not_found");
  return { ...row.trip, myMemberId: row.myMemberId };
}

export async function loadTripMembers(tripId: string): Promise<Member[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: tripMembers.id,
      seatName: tripMembers.name,
      userName: users.name,
      email: tripMembers.email,
      userId: tripMembers.userId,
      avatar: users.avatar,
      upiId: users.upiId,
      paymentRail: users.paymentRail,
      paymentQrKey: users.paymentQrKey,
      rentWeight: tripMembers.rentWeight,
      depositMinor: tripMembers.depositMinor,
      stayDays: tripMembers.stayDays,
    })
    .from(tripMembers)
    .leftJoin(users, eq(users.id, tripMembers.userId))
    .where(eq(tripMembers.tripId, tripId))
    .orderBy(asc(tripMembers.createdAt), asc(tripMembers.id));

  return rows.map((r) => ({
    id: r.id,
    name: r.userName ?? r.seatName,
    email: r.userId ? null : r.email,
    userId: r.userId,
    avatar: r.avatar ?? null,
    upiId: r.upiId ?? null,
    paymentRail: r.paymentRail ?? (r.upiId ? "upi" : null),
    paymentQrKey: r.paymentQrKey ?? null,
    rentWeight: r.rentWeight,
    depositMinor: r.depositMinor,
    stayDays: r.stayDays ?? null,
  }));
}

export function createTripApp() {
  const app = new Hono<ServiceEnv>();

  app.get("/health", (c) => c.json({ ok: true, service: "trip-svc" }));

  app.get("/friends", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const mySeats = await db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId));
    const tripIds = mySeats.map((s) => s.tripId);
    if (tripIds.length === 0) return c.json<FriendSuggestion[]>([]);

    const rows = await db
      .select({
        seatName: tripMembers.name,
        seatEmail: tripMembers.email,
        userId: tripMembers.userId,
        userName: users.name,
        userEmail: users.email,
        avatar: users.avatar,
        createdAt: tripMembers.createdAt,
      })
      .from(tripMembers)
      .innerJoin(trips, and(eq(trips.id, tripMembers.tripId), isNull(trips.deletedAt)))
      .leftJoin(users, eq(users.id, tripMembers.userId))
      .where(inArray(tripMembers.tripId, tripIds))
      .orderBy(desc(tripMembers.createdAt));

    const seen = new Set<string>();
    const result: FriendSuggestion[] = [];
    for (const r of rows) {
      if (r.userId === userId) continue;
      const name = (r.userName ?? r.seatName).trim();
      const email = r.userEmail ?? r.seatEmail ?? null;
      if (!name) continue;
      const key = (email ?? name).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ name, email, avatar: r.avatar ?? null, userId: r.userId ?? null });
      if (result.length >= 30) break;
    }
    return c.json(result);
  });

  app.get("/trips", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const myTrips = await db
      .select({ trip: trips, myMemberId: tripMembers.id })
      .from(trips)
      .innerJoin(tripMembers, and(eq(tripMembers.tripId, trips.id), eq(tripMembers.userId, userId)))
      .where(and(isNull(trips.deletedAt), eq(trips.isDirect, false)))
      .orderBy(desc(trips.createdAt));

    if (myTrips.length === 0) return c.json<TripSummary[]>([]);
    const tripIds = myTrips.map((t) => t.trip.id);

    const [allMembers, allExpenses, allShares, allSettlements, allKitty] = await Promise.all([
      db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(inArray(tripMembers.tripId, tripIds)),
      db.select().from(expenses).where(and(inArray(expenses.tripId, tripIds), isNull(expenses.deletedAt))),
      db
        .select({
          tripId: expenses.tripId,
          currency: expenses.currency,
          memberId: expenseShares.memberId,
          paid: expenseShares.paid,
          owed: expenseShares.owed,
        })
        .from(expenseShares)
        .innerJoin(expenses, eq(expenses.id, expenseShares.expenseId))
        .where(and(inArray(expenses.tripId, tripIds), isNull(expenses.deletedAt))),
      db.select().from(settlements).where(and(inArray(settlements.tripId, tripIds), isNull(settlements.deletedAt))),
      db.select().from(kittyContributions).where(and(inArray(kittyContributions.tripId, tripIds), isNull(kittyContributions.deletedAt))),
    ]);

    const myMemberByTrip = new Map(myTrips.map((t) => [t.trip.id, t.myMemberId]));
    const memberCount = new Map<string, number>();
    for (const m of allMembers) memberCount.set(m.tripId, (memberCount.get(m.tripId) ?? 0) + 1);

    const expCount = new Map<string, number>();
    const totalSpent = new Map<string, number>();
    for (const e of allExpenses) {
      const myMem = myMemberByTrip.get(e.tripId);
      if (e.hiddenFromMember && e.hiddenFromMember === myMem) continue;
      expCount.set(e.tripId, (expCount.get(e.tripId) ?? 0) + 1);
      const t = myTrips.find((x) => x.trip.id === e.tripId)?.trip;
      if (t && e.currency === t.currency) {
        totalSpent.set(e.tripId, (totalSpent.get(e.tripId) ?? 0) + e.amount);
      }
    }

    const mine = new Map<string, Record<string, number>>();
    const addMine = (tripId: string, cur: string, delta: number) => {
      const m = mine.get(tripId) ?? {};
      m[cur] = (m[cur] ?? 0) + delta;
      mine.set(tripId, m);
    };

    for (const s of allShares) {
      if (s.memberId === myMemberByTrip.get(s.tripId)) {
        addMine(s.tripId, s.currency, s.paid - s.owed);
      }
    }

    const setCount = new Map<string, number>();
    for (const st of allSettlements) {
      setCount.set(st.tripId, (setCount.get(st.tripId) ?? 0) + 1);
      const myMem = myMemberByTrip.get(st.tripId);
      if (st.fromMember === myMem) addMine(st.tripId, st.currency, st.amount);
      if (st.toMember === myMem) addMine(st.tripId, st.currency, -st.amount);
    }

    for (const k of allKitty) {
      if (k.memberId === k.holderMemberId) continue;
      const myMem = myMemberByTrip.get(k.tripId);
      const sign = k.kind === "deposit" ? 1 : -1;
      if (k.memberId === myMem) addMine(k.tripId, k.currency, sign * k.amount);
      if (k.holderMemberId === myMem) addMine(k.tripId, k.currency, -sign * k.amount);
    }

    return c.json<TripSummary[]>(
      myTrips.map(({ trip: g }) => ({
        id: g.id,
        name: g.name,
        type: g.type,
        destination: g.destination,
        currency: g.currency,
        budgetMinor: g.budgetMinor,
        totalSpentMinor: totalSpent.get(g.id) ?? 0,
        startDate: g.startDate,
        endDate: g.endDate,
        memberCount: memberCount.get(g.id) ?? 1,
        expenseCount: expCount.get(g.id) ?? 0,
        settlementCount: setCount.get(g.id) ?? 0,
        mine: Object.fromEntries(Object.entries(mine.get(g.id) ?? {}).filter(([, v]) => v !== 0)),
      })),
    );
  });

  app.post("/trips", async (c) => {
    const userId = requireUserId(c);
    const body = await readRawJson(c);
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
    if (!name) throw new ApiError(400, "invalid_input");
    const type: GroupType = GROUP_TYPES.includes(body.type as GroupType) ? (body.type as GroupType) : "trip";
    const currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : "INR";
    if (!isCurrency(currency)) throw new ApiError(400, "invalid_input");
    const destination = typeof body.destination === "string" && body.destination.trim() ? body.destination.trim().slice(0, 80) : null;
    const budgetMinor =
      typeof body.budgetMinor === "number" &&
      Number.isSafeInteger(body.budgetMinor) &&
      body.budgetMinor > 0 &&
      body.budgetMinor <= MAX_AMOUNT_MINOR
        ? body.budgetMinor
        : null;
    const startDate =
      typeof body.startDate === "string" && body.startDate ? isoDateSchema.parse(body.startDate.slice(0, 10)) : null;
    const endDate =
      typeof body.endDate === "string" && body.endDate ? isoDateSchema.parse(body.endDate.slice(0, 10)) : null;

    const db = await getDb();
    const user = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!user) throw new ApiError(401, "not_signed_in");

    const id = newId();
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.insert(trips).values({
        id,
        name,
        type,
        destination,
        currency,
        budgetMinor,
        isDirect: Boolean(body.isDirect),
        inviteToken: newId(),
        startDate,
        endDate,
        createdBy: user.id,
        createdAt: now,
      });
      await tx.insert(tripMembers).values({
        id: newId(),
        tripId: id,
        userId: user.id,
        name: user.name,
        email: user.email,
        createdAt: now,
      });
      await tx.insert(activity).values({
        id: newId(),
        tripId: id,
        actorId: user.id,
        type: "group_created",
        data: {},
        createdAt: now,
      });
    });

    return c.json({ id }, 201);
  });

  app.post("/trips/direct", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, directSplitInputSchema);
    const db = await getDb();
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!actor) throw new ApiError(401, "not_signed_in");

    const cur = (body.currency ?? actor.currency ?? "INR").toUpperCase();
    if (!isCurrency(cur)) throw new ApiError(400, "invalid_input");

    // Resolve registered users cleanly by email or u: friendKey
    const emailsToMatch = [
      ...new Set(
        body.participants
          .map((p) => {
            if (p.email) return p.email.trim().toLowerCase();
            if (p.friendKey?.startsWith("e:")) return p.friendKey.slice(2).trim().toLowerCase();
            return null;
          })
          .filter((e): e is string => Boolean(e)),
      ),
    ];
    const idsToMatch = [
      ...new Set(
        body.participants
          .map((p) => p.userId ?? (p.friendKey?.startsWith("u:") ? p.friendKey.slice(2) : null))
          .filter((u): u is string => Boolean(u)),
      ),
    ];

    const emailToUser = new Map<string, typeof users.$inferSelect>();
    const idToUser = new Map<string, typeof users.$inferSelect>();
    if (emailsToMatch.length > 0) {
      const matched = await db.select().from(users).where(inArray(users.email, emailsToMatch));
      for (const u of matched) {
        emailToUser.set(u.email.toLowerCase(), u);
        idToUser.set(u.id, u);
      }
    }
    if (idsToMatch.length > 0) {
      const matched = await db.select().from(users).where(inArray(users.id, idsToMatch));
      for (const u of matched) {
        emailToUser.set(u.email.toLowerCase(), u);
        idToUser.set(u.id, u);
      }
    }

    const emailToUid = new Map<string, string>([...emailToUser.entries()].map(([em, u]) => [em, u.id]));
    const resolvedMap = new Map<string, { userId: string | null; name: string; email: string | null }>();
    for (const p of body.participants) {
      const rawUid = p.userId ?? (p.friendKey?.startsWith("u:") ? p.friendKey.slice(2) : null);
      const rawEmail =
        p.email?.trim().toLowerCase() ?? (p.friendKey?.startsWith("e:") ? p.friendKey.slice(2).trim().toLowerCase() : null);
      const matched = (rawUid ? idToUser.get(rawUid) : undefined) ?? (rawEmail ? emailToUser.get(rawEmail) : undefined);
      const resolvedUid = matched?.id ?? rawUid ?? null;
      const resolvedEmail = matched?.email?.toLowerCase() ?? rawEmail ?? null;
      const resolvedName = (p.name || matched?.name || "Friend").trim().slice(0, 80);
      if (resolvedUid === userId || (resolvedEmail && resolvedEmail === actor.email.toLowerCase())) continue;
      const fk = canonicalFriendKey({ userId: resolvedUid, email: resolvedEmail, name: resolvedName }, emailToUid);
      if (!resolvedMap.has(fk)) {
        resolvedMap.set(fk, { userId: resolvedUid, name: resolvedName, email: resolvedEmail });
      }
    }

    if (resolvedMap.size === 0) throw new ApiError(400, "cannot_split_self");

    const targetSignature = [`u:${userId}`, ...resolvedMap.keys()].sort().join("|");

    // Reuse existing active is_direct container with the exact same participants
    const myDirectTrips = await db
      .select({ trip: trips })
      .from(trips)
      .innerJoin(tripMembers, and(eq(tripMembers.tripId, trips.id), eq(tripMembers.userId, userId)))
      .where(and(isNull(trips.deletedAt), eq(trips.isDirect, true)))
      .orderBy(desc(trips.createdAt));

    if (myDirectTrips.length > 0) {
      const dIds = myDirectTrips.map((d) => d.trip.id);
      const allMems = await db.select().from(tripMembers).where(inArray(tripMembers.tripId, dIds));
      const allMemEmails = [
        ...new Set(allMems.map((m) => m.email?.toLowerCase()).filter((e): e is string => Boolean(e))),
      ];
      if (allMemEmails.length > 0) {
        const extra = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, allMemEmails));
        for (const u of extra) emailToUid.set(u.email.toLowerCase(), u.id);
      }

      for (const { trip: d } of myDirectTrips) {
        const mems = allMems.filter((m) => m.tripId === d.id);
        const sig = [...new Set(mems.map((m) => canonicalFriendKey({ userId: m.userId, email: m.email, name: m.name }, emailToUid)))].sort().join("|");
        if (sig === targetSignature) {
          return c.json({ id: d.id, tripId: d.id, reused: true });
        }
      }
    }

    const id = newId();
    const now = Date.now();
    const displayTitle = [...resolvedMap.values()].map((p) => p.name).join(", ").slice(0, 60);
    await db.transaction(async (tx) => {
      await tx.insert(trips).values({
        id,
        name: displayTitle,
        type: "other",
        destination: null,
        currency: cur,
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
        {
          id: newId(),
          tripId: id,
          userId: actor.id,
          name: actor.name,
          email: actor.email,
          createdAt: now,
        },
        ...[...resolvedMap.values()].map((p) => ({
          id: newId(),
          tripId: id,
          userId: p.userId,
          name: p.name,
          email: p.email,
          createdAt: now,
        })),
      ]);
      await tx.insert(activity).values({
        id: newId(),
        tripId: id,
        actorId: actor.id,
        type: "group_created",
        data: {},
        createdAt: now,
      });
    });

    return c.json({ id, tripId: id, reused: false }, 201);
  });

  app.get("/trips/:id", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();

    const [members, expenseRows, settlementRows, itinRows, kittyRows] = await Promise.all([
      loadTripMembers(g.id),
      db
        .select()
        .from(expenses)
        .where(and(eq(expenses.tripId, g.id), isNull(expenses.deletedAt)))
        .orderBy(desc(expenses.date), desc(expenses.createdAt)),
      db
        .select()
        .from(settlements)
        .where(and(eq(settlements.tripId, g.id), isNull(settlements.deletedAt)))
        .orderBy(desc(settlements.date), desc(settlements.createdAt)),
      db
        .select()
        .from(itineraryItems)
        .where(eq(itineraryItems.tripId, g.id))
        .orderBy(asc(itineraryItems.dayNumber), asc(itineraryItems.sortOrder), asc(itineraryItems.createdAt)),
      db
        .select()
        .from(kittyContributions)
        .where(and(eq(kittyContributions.tripId, g.id), isNull(kittyContributions.deletedAt)))
        .orderBy(desc(kittyContributions.date), desc(kittyContributions.createdAt)),
    ]);

    const visibleExpenses = expenseRows.filter((e) => e.hiddenFromMember !== g.myMemberId);
    const expIds = visibleExpenses.map((e) => e.id);
    const shareRows = expIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, expIds)) : [];
    const sharesByExp = new Map<string, Expense["shares"]>();
    for (const s of shareRows) {
      sharesByExp.set(s.expenseId, [...(sharesByExp.get(s.expenseId) ?? []), { memberId: s.memberId, paid: s.paid, owed: s.owed }]);
    }

    return c.json<TripDetail>({
      id: g.id,
      name: g.name,
      type: g.type,
      destination: g.destination,
      currency: g.currency,
      budgetMinor: g.budgetMinor,
      startDate: g.startDate,
      endDate: g.endDate,
      simplify: g.simplify,
      isDirect: Boolean(g.isDirect),
      inviteToken: g.inviteToken,
      createdBy: g.createdBy,
      myMemberId: g.myMemberId,
      presets: g.presets ?? [],
      members,
      itinerary: itinRows.map(
        (i): ItineraryItem => ({
          id: i.id,
          tripId: g.id,
          dayNumber: i.dayNumber,
          sortOrder: i.sortOrder,
          type: i.type,
          title: i.title,
          placeId: i.placeId,
          address: i.address,
          lat: i.lat,
          lng: i.lng,
          phone: i.phone,
          priceEstimate: i.priceEstimate,
          rating: i.rating,
          notes: i.notes,
          startTime: i.startTime,
        }),
      ),
      expenses: visibleExpenses.map(
        (e): Expense => ({
          id: e.id,
          tripId: g.id,
          description: e.description,
          category: e.category,
          currency: e.currency,
          amount: e.amount,
          date: e.date,
          splitMode: e.splitMode,
          splitInputs: e.splitInputs,
          receiptKey: e.receiptKey,
          fromKitty: e.fromKitty,
          hiddenFromMember: e.hiddenFromMember,
          pinTag: e.pinTag,
          shares: sharesByExp.get(e.id) ?? [],
        }),
      ),
      settlements: settlementRows.map(
        (s): Settlement => ({
          id: s.id,
          tripId: g.id,
          currency: s.currency,
          from: s.fromMember,
          to: s.toMember,
          amount: s.amount,
          date: s.date,
          method: s.method,
          reference: s.reference ?? null,
          proofKey: s.proofKey ?? null,
          paidCurrency: s.paidCurrency ?? null,
          paidAmount: s.paidAmount ?? null,
          fxRate: s.fxRate ?? null,
          note: s.note,
        }),
      ),
      kittyEntries: kittyRows.map(
        (k): KittyEntry => ({
          id: k.id,
          tripId: k.tripId,
          memberId: k.memberId,
          holderMemberId: k.holderMemberId,
          currency: k.currency,
          amount: k.amount,
          kind: k.kind,
          note: k.note,
          date: k.date,
          createdAt: k.createdAt,
        }),
      ),
    });
  });

  app.patch("/trips/:id", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const body = await readRawJson(c);
    const db = await getDb();

    const nextBudget =
      body.budgetMinor === undefined
        ? g.budgetMinor
        : body.budgetMinor === null
          ? null
          : typeof body.budgetMinor === "number" &&
              Number.isSafeInteger(body.budgetMinor) &&
              body.budgetMinor > 0 &&
              body.budgetMinor <= MAX_AMOUNT_MINOR
            ? body.budgetMinor
            : (() => {
                throw new ApiError(400, "invalid_input");
              })();
    const parseOptDate = (v: unknown, fallback: string | null): string | null => {
      if (v === undefined) return fallback;
      if (v === null || v === "") return null;
      const parsed = isoDateSchema.safeParse(String(v).slice(0, 10));
      if (!parsed.success) throw new ApiError(400, "invalid_input");
      return parsed.data;
    };
    const nextCurrency =
      body.currency === undefined
        ? g.currency
        : typeof body.currency === "string" && isCurrency(body.currency.trim().toUpperCase())
          ? body.currency.trim().toUpperCase()
          : (() => {
              throw new ApiError(400, "invalid_input");
            })();

    const nextStart = parseOptDate(body.startDate, g.startDate);
    const nextEnd = parseOptDate(body.endDate, g.endDate);
    if (nextStart && nextEnd && nextEnd < nextStart) {
      throw new ApiError(400, "invalid_date_range");
    }

    const patch = {
      name: typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : g.name,
      type: GROUP_TYPES.includes(body.type as GroupType) ? (body.type as GroupType) : g.type,
      destination: body.destination === undefined ? g.destination : body.destination ? String(body.destination).trim().slice(0, 80) : null,
      currency: nextCurrency,
      budgetMinor: nextBudget,
      simplify: typeof body.simplify === "boolean" ? body.simplify : g.simplify,
      startDate: nextStart,
      endDate: nextEnd,
    };
    await db.update(trips).set(patch).where(eq(trips.id, g.id));
    return c.json({});
  });

  app.delete("/trips/:id", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();
    const members = await loadTripMembers(g.id);
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
    const actId = newId();
    const now = Date.now();

    await db.transaction(async (tx) => {
      await tx.update(trips).set({ deletedAt: now }).where(eq(trips.id, g.id));
      await tx.insert(activity).values({
        id: actId,
        tripId: g.id,
        actorId: userId,
        type: "group_deleted",
        data: { name: g.name, tripId: g.id },
        createdAt: now,
      });
    });

    void processNotificationEvent({
      activityId: actId,
      type: "group_deleted",
      tripId: g.id,
      tripName: g.name,
      actorId: userId,
      actorName: actor.name,
      data: { name: g.name, tripId: g.id },
      recipientUserIds: members.map((m) => m.userId).filter((u): u is string => Boolean(u)),
    });
    return c.json({});
  });

  app.post("/trips/:id/invite/rotate", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();
    const inviteToken = newId();
    await db.update(trips).set({ inviteToken }).where(eq(trips.id, g.id));
    const members = await loadTripMembers(g.id);
    publishSyncEvent(
      members.map((m) => m.userId).filter((u): u is string => Boolean(u)),
      { kind: "trip", resourceId: g.id, action: "invite_rotated" },
    );
    return c.json({ inviteToken });
  });

  app.post("/trips/:id/members", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const body = await readRawJson(c);
    const rawEmail = typeof body.email === "string" && body.email.trim() ? body.email.trim().toLowerCase() : null;
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) throw new ApiError(400, "invalid_email");
    let name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
    if (!name) throw new ApiError(400, "invalid_input");

    const db = await getDb();
    const existingMembers = await db.select().from(tripMembers).where(eq(tripMembers.tripId, g.id));
    if (existingMembers.length >= MAX_MEMBERS) throw new ApiError(409, "group_full");

    let claimedUserId: string | null = null;
    if (rawEmail) {
      const existingUser = (await db.select().from(users).where(eq(users.email, rawEmail)))[0];
      if (existingMembers.some((m) => m.email === rawEmail || (existingUser && m.userId === existingUser.id))) {
        throw new ApiError(409, "already_member");
      }
      if (existingUser) {
        claimedUserId = existingUser.id;
        name = existingUser.name;
      }
    }

    const memberId = newId();
    const actId = newId();
    const now = Date.now();
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
    await db.transaction(async (tx) => {
      await tx.insert(tripMembers).values({
        id: memberId,
        tripId: g.id,
        userId: claimedUserId,
        name,
        email: rawEmail,
        createdAt: now,
      });
      await tx.insert(activity).values({
        id: actId,
        tripId: g.id,
        actorId: userId,
        type: "member_added",
        data: { name, userId: claimedUserId },
        createdAt: now,
      });
    });

    if (claimedUserId) {
      void processNotificationEvent({
        activityId: actId,
        type: "member_added",
        tripId: g.id,
        tripName: g.name,
        actorId: userId,
        actorName: actor.name,
        data: { name, userId: claimedUserId },
        recipientUserIds: [claimedUserId],
      });
    }
    return c.json({ id: memberId }, 201);
  });

  app.patch("/trips/:id/members/:memberId", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const memberId = c.req.param("memberId");
    const db = await getDb();
    const seat = (await db.select().from(tripMembers).where(and(eq(tripMembers.id, memberId), eq(tripMembers.tripId, g.id))))[0];
    if (!seat) throw new ApiError(404, "member_not_found");

    const body = await readRawJson(c);
    let name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : seat.name;
    const address =
      body.email === undefined ? seat.email : body.email === null || body.email === "" ? null : String(body.email).trim().toLowerCase();
    if (address && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new ApiError(400, "invalid_email");
    if (seat.userId && address !== seat.email) throw new ApiError(400, "already_claimed");

    let claimedUserId = seat.userId;
    if (!seat.userId && address) {
      const existing = (await db.select().from(users).where(eq(users.email, address)))[0];
      const dup = await db
        .select()
        .from(tripMembers)
        .where(and(eq(tripMembers.tripId, g.id), ne(tripMembers.id, memberId)));
      if (dup.some((m) => m.email === address || (existing && m.userId === existing.id))) {
        throw new ApiError(409, "already_member");
      }
      if (existing) {
        claimedUserId = existing.id;
        if (!body.name) name = existing.name;
      }
    }
    const rentWeight =
      typeof body.rentWeight === "number" && Number.isFinite(body.rentWeight) && body.rentWeight >= 1 && body.rentWeight <= 10000
        ? Math.round(body.rentWeight)
        : seat.rentWeight;
    const depositMinor =
      typeof body.depositMinor === "number" && Number.isFinite(body.depositMinor) && body.depositMinor >= 0
        ? Math.round(body.depositMinor)
        : seat.depositMinor;
    const stayDays =
      body.stayDays === undefined
        ? seat.stayDays
        : body.stayDays === null
          ? null
          : typeof body.stayDays === "number" && Number.isFinite(body.stayDays) && body.stayDays >= 0 && body.stayDays <= 31
            ? Math.round(body.stayDays)
            : seat.stayDays;

    await db
      .update(tripMembers)
      .set({ name, email: address, userId: claimedUserId, rentWeight, depositMinor, stayDays })
      .where(eq(tripMembers.id, memberId));
    return c.json({
      id: memberId,
      name,
      email: claimedUserId ? null : address,
      userId: claimedUserId,
      rentWeight,
      depositMinor,
      stayDays,
    });
  });

  app.delete("/trips/:id/members/:memberId", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const memberId = c.req.param("memberId");
    const db = await getDb();
    const seat = (await db.select().from(tripMembers).where(and(eq(tripMembers.id, memberId), eq(tripMembers.tripId, g.id))))[0];
    if (!seat) throw new ApiError(404, "member_not_found");
    const [usedShare, settleRows, kittyRows, recRows, turnRows] = await Promise.all([
      db.select().from(expenseShares).where(eq(expenseShares.memberId, memberId)),
      db.select().from(settlements).where(eq(settlements.tripId, g.id)),
      db.select().from(kittyContributions).where(eq(kittyContributions.tripId, g.id)),
      db.select().from(recurringBills).where(eq(recurringBills.tripId, g.id)),
      db.select().from(turnTrackers).where(eq(turnTrackers.tripId, g.id)),
    ]);

    const usedSettle = settleRows.some((s) => s.fromMember === memberId || s.toMember === memberId);
    const usedKitty = kittyRows.some((k) => k.memberId === memberId || k.holderMemberId === memberId);
    const usedRecurringPayer = recRows.some((r) => r.paidByMember === memberId);
    if (seat.userId || usedShare.length > 0 || usedSettle || usedKitty || usedRecurringPayer) {
      throw new ApiError(409, "member_in_use");
    }

    await db.transaction(async (tx) => {
      for (const r of recRows) {
        if (r.memberIds.includes(memberId)) {
          const next = r.memberIds.filter((id) => id !== memberId);
          await tx.update(recurringBills).set({ memberIds: next, paused: next.length === 0 ? true : r.paused }).where(eq(recurringBills.id, r.id));
        }
      }
      for (const t of turnRows) {
        if (t.memberIds.includes(memberId)) {
          const next = t.memberIds.filter((id) => id !== memberId);
          await tx
            .update(turnTrackers)
            .set({ memberIds: next, currentIndex: next.length > 0 ? t.currentIndex % next.length : 0 })
            .where(eq(turnTrackers.id, t.id));
        }
      }
      await tx.delete(tripMembers).where(eq(tripMembers.id, memberId));
    });
    return c.json({});
  });

  app.post("/trips/:id/leave", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const db = await getDb();

    const [members, expRows, setRows, kittyRows, recRows, turnRows] = await Promise.all([
      loadTripMembers(g.id),
      db.select().from(expenses).where(and(eq(expenses.tripId, g.id), isNull(expenses.deletedAt))),
      db.select().from(settlements).where(and(eq(settlements.tripId, g.id), isNull(settlements.deletedAt))),
      db.select().from(kittyContributions).where(and(eq(kittyContributions.tripId, g.id), isNull(kittyContributions.deletedAt))),
      db.select().from(recurringBills).where(eq(recurringBills.tripId, g.id)),
      db.select().from(turnTrackers).where(and(eq(turnTrackers.tripId, g.id), isNull(turnTrackers.deletedAt))),
    ]);

    const otherRealUsers = members.filter((m) => m.id !== g.myMemberId && Boolean(m.userId));
    if (otherRealUsers.length === 0) {
      throw new ApiError(409, "last_member_must_delete");
    }

    const expIds = expRows.map((e) => e.id);
    const shareRows = expIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, expIds)) : [];
    const sharesByExp = new Map<string, typeof shareRows>();
    for (const s of shareRows) {
      sharesByExp.set(s.expenseId, [...(sharesByExp.get(s.expenseId) ?? []), s]);
    }

    const currencies = new Set([
      ...expRows.map((e) => e.currency),
      ...setRows.map((s) => s.currency),
      ...kittyRows.map((k) => k.currency),
    ]);

    for (const cur of currencies) {
      const curExps = expRows
        .filter((e) => e.currency === cur)
        .map((e) => {
          const list = sharesByExp.get(e.id) ?? [];
          return {
            paid: Object.fromEntries(list.map((s) => [s.memberId, s.paid])),
            owed: Object.fromEntries(list.map((s) => [s.memberId, s.owed])),
          };
        });
      const curPays = [
        ...setRows.filter((s) => s.currency === cur).map((s) => ({ from: s.fromMember, to: s.toMember, amount: s.amount })),
        ...kittyRows
          .filter((k) => k.currency === cur && k.memberId !== k.holderMemberId)
          .map((k) =>
            k.kind === "deposit"
              ? { from: k.memberId, to: k.holderMemberId, amount: k.amount }
              : { from: k.holderMemberId, to: k.memberId, amount: k.amount },
          ),
      ];
      const net = netBalances(curExps, curPays);
      if ((net.get(g.myMemberId) ?? 0) !== 0) {
        throw new ApiError(409, "settle_before_leaving");
      }
    }

    if (recRows.some((r) => !r.paused && r.paidByMember === g.myMemberId)) {
      throw new ApiError(409, "recurring_payer_in_use");
    }

    await db.transaction(async (tx) => {
      for (const r of recRows) {
        if (r.memberIds.includes(g.myMemberId)) {
          const next = r.memberIds.filter((id) => id !== g.myMemberId);
          await tx
            .update(recurringBills)
            .set({ memberIds: next, paused: next.length === 0 ? true : r.paused })
            .where(eq(recurringBills.id, r.id));
        }
      }
      for (const tr of turnRows) {
        if (tr.memberIds.includes(g.myMemberId)) {
          const next = tr.memberIds.filter((id) => id !== g.myMemberId);
          await tx
            .update(turnTrackers)
            .set({ memberIds: next, currentIndex: next.length > 0 ? tr.currentIndex % next.length : 0 })
            .where(eq(turnTrackers.id, tr.id));
        }
      }
      const seat = members.find((m) => m.id === g.myMemberId);
      const departedName = seat?.name ? `${seat.name} (Left)` : "Former member";
      await tx
        .update(tripMembers)
        .set({ userId: null, email: null, name: departedName })
        .where(eq(tripMembers.id, g.myMemberId));
    });

    const remainingUids = otherRealUsers.map((m) => m.userId!).filter(Boolean);
    publishSyncEvent([userId, ...remainingUids], { kind: "trip", resourceId: g.id, action: "member_left" });
    publishSyncEvent([userId, ...remainingUids], { kind: "friend", resourceId: g.id, action: "member_left" });
    return c.json({ ok: true, tripId: g.id });
  });

  app.get("/invites/:token", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const g = (await db.select().from(trips).where(and(eq(trips.inviteToken, c.req.param("token")), isNull(trips.deletedAt))))[0];
    if (!g) throw new ApiError(404, "invite_not_found");
    const members = await loadTripMembers(g.id);
    return c.json<InviteInfo>({
      tripId: g.id,
      tripName: g.name,
      tripType: g.type,
      alreadyMember: members.some((m) => m.userId === userId),
      openSeats: members.filter((m) => m.userId === null).map((m) => ({ id: m.id, name: m.name })),
    });
  });

  app.post("/invites/:token/join", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const g = (await db.select().from(trips).where(and(eq(trips.inviteToken, c.req.param("token")), isNull(trips.deletedAt))))[0];
    if (!g) throw new ApiError(404, "invite_not_found");
    const body = await readRawJson(c);

    const existing = (await db.select().from(tripMembers).where(and(eq(tripMembers.tripId, g.id), eq(tripMembers.userId, userId))))[0];
    if (existing) return c.json({ tripId: g.id });

    const user = (await db.select().from(users).where(eq(users.id, userId)))[0]!;
    const now = Date.now();
    if (typeof body.memberId === "string") {
      const updated = await db
        .update(tripMembers)
        .set({ userId })
        .where(and(eq(tripMembers.id, body.memberId), eq(tripMembers.tripId, g.id), isNull(tripMembers.userId)))
        .returning();
      if (updated.length === 0) throw new ApiError(409, "seat_taken");
      await db.insert(activity).values({
        id: newId(),
        tripId: g.id,
        actorId: userId,
        type: "member_joined",
        data: { name: user.name },
        createdAt: now,
      });
    } else {
      const all = await db.select().from(tripMembers).where(eq(tripMembers.tripId, g.id));
      if (all.length >= MAX_MEMBERS) throw new ApiError(409, "group_full");
      await db.transaction(async (tx) => {
        await tx.insert(tripMembers).values({
          id: newId(),
          tripId: g.id,
          userId,
          name: user.name,
          email: user.email,
          createdAt: now,
        });
        await tx.insert(activity).values({
          id: newId(),
          tripId: g.id,
          actorId: userId,
          type: "member_joined",
          data: { name: user.name },
          createdAt: now,
        });
      });
    }
    return c.json({ tripId: g.id });
  });

  // Itinerary endpoints
  app.post("/trips/:id/itinerary", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const input = await readBody(c, itineraryInputSchema);
    const db = await getDb();
    const id = newId();
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.insert(itineraryItems).values({
        id,
        tripId: g.id,
        dayNumber: input.dayNumber,
        sortOrder: input.sortOrder ?? Math.floor(now / 1000),
        type: input.type,
        title: input.title,
        placeId: input.placeId ?? null,
        address: input.address ?? null,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        phone: input.phone ?? null,
        priceEstimate: input.priceEstimate ?? null,
        rating: input.rating ?? null,
        notes: input.notes ?? null,
        startTime: input.startTime ?? null,
        createdBy: userId,
        createdAt: now,
      });
      await tx.insert(activity).values({
        id: newId(),
        tripId: g.id,
        actorId: userId,
        type: "itinerary_added",
        data: { description: input.title },
        createdAt: now,
      });
    });
    return c.json({ id }, 201);
  });

  app.post("/trips/direct", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, directSplitInputSchema);
    const db = await getDb();
    const actor = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!actor) throw new ApiError(401, "not_signed_in");

    const cur = (body.currency ?? actor.currency ?? "INR").toUpperCase();
    if (!isCurrency(cur)) throw new ApiError(400, "invalid_input");

    // Resolve registered users cleanly by email or u: friendKey
    const emailsToMatch = [
      ...new Set(
        body.participants
          .map((p) => {
            if (p.email) return p.email.trim().toLowerCase();
            if (p.friendKey?.startsWith("e:")) return p.friendKey.slice(2).trim().toLowerCase();
            return null;
          })
          .filter((e): e is string => Boolean(e)),
      ),
    ];
    const idsToMatch = [
      ...new Set(
        body.participants
          .map((p) => p.userId ?? (p.friendKey?.startsWith("u:") ? p.friendKey.slice(2) : null))
          .filter((u): u is string => Boolean(u)),
      ),
    ];

    const emailToUser = new Map<string, typeof users.$inferSelect>();
    const idToUser = new Map<string, typeof users.$inferSelect>();
    if (emailsToMatch.length > 0) {
      const matched = await db.select().from(users).where(inArray(users.email, emailsToMatch));
      for (const u of matched) {
        emailToUser.set(u.email.toLowerCase(), u);
        idToUser.set(u.id, u);
      }
    }
    if (idsToMatch.length > 0) {
      const matched = await db.select().from(users).where(inArray(users.id, idsToMatch));
      for (const u of matched) {
        emailToUser.set(u.email.toLowerCase(), u);
        idToUser.set(u.id, u);
      }
    }

    const emailToUid = new Map<string, string>([...emailToUser.entries()].map(([em, u]) => [em, u.id]));
    const resolvedMap = new Map<string, { userId: string | null; name: string; email: string | null }>();
    for (const p of body.participants) {
      const rawUid = p.userId ?? (p.friendKey?.startsWith("u:") ? p.friendKey.slice(2) : null);
      const rawEmail =
        p.email?.trim().toLowerCase() ?? (p.friendKey?.startsWith("e:") ? p.friendKey.slice(2).trim().toLowerCase() : null);
      const matched = (rawUid ? idToUser.get(rawUid) : undefined) ?? (rawEmail ? emailToUser.get(rawEmail) : undefined);
      const resolvedUid = matched?.id ?? rawUid ?? null;
      const resolvedEmail = matched?.email?.toLowerCase() ?? rawEmail ?? null;
      const resolvedName = (p.name || matched?.name || "Friend").trim().slice(0, 80);
      if (resolvedUid === userId || (resolvedEmail && resolvedEmail === actor.email.toLowerCase())) continue;
      const fk = canonicalFriendKey({ userId: resolvedUid, email: resolvedEmail, name: resolvedName }, emailToUid);
      if (!resolvedMap.has(fk)) {
        resolvedMap.set(fk, { userId: resolvedUid, name: resolvedName, email: resolvedEmail });
      }
    }

    if (resolvedMap.size === 0) throw new ApiError(400, "cannot_split_self");

    const targetSignature = [`u:${userId}`, ...resolvedMap.keys()].sort().join("|");

    // Reuse existing active is_direct container with the exact same participants
    const myDirectTrips = await db
      .select({ trip: trips })
      .from(trips)
      .innerJoin(tripMembers, and(eq(tripMembers.tripId, trips.id), eq(tripMembers.userId, userId)))
      .where(and(isNull(trips.deletedAt), eq(trips.isDirect, true)))
      .orderBy(desc(trips.createdAt));

    if (myDirectTrips.length > 0) {
      const dIds = myDirectTrips.map((d) => d.trip.id);
      const allMems = await db.select().from(tripMembers).where(inArray(tripMembers.tripId, dIds));
      const allMemEmails = [
        ...new Set(allMems.map((m) => m.email?.toLowerCase()).filter((e): e is string => Boolean(e))),
      ];
      if (allMemEmails.length > 0) {
        const extra = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, allMemEmails));
        for (const u of extra) emailToUid.set(u.email.toLowerCase(), u.id);
      }

      for (const { trip: d } of myDirectTrips) {
        const mems = allMems.filter((m) => m.tripId === d.id);
        const sig = [...new Set(mems.map((m) => canonicalFriendKey({ userId: m.userId, email: m.email, name: m.name }, emailToUid)))].sort().join("|");
        if (sig === targetSignature) {
          return c.json({ id: d.id, tripId: d.id, reused: true });
        }
      }
    }

    const id = newId();
    const now = Date.now();
    const displayTitle = [...resolvedMap.values()].map((p) => p.name).join(", ").slice(0, 60);
    await db.transaction(async (tx) => {
      await tx.insert(trips).values({
        id,
        name: displayTitle,
        type: "other",
        destination: null,
        currency: cur,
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
        {
          id: newId(),
          tripId: id,
          userId: actor.id,
          name: actor.name,
          email: actor.email,
          createdAt: now,
        },
        ...[...resolvedMap.values()].map((p) => ({
          id: newId(),
          tripId: id,
          userId: p.userId,
          name: p.name,
          email: p.email,
          createdAt: now,
        })),
      ]);
      await tx.insert(activity).values({
        id: newId(),
        tripId: id,
        actorId: actor.id,
        type: "group_created",
        data: {},
        createdAt: now,
      });
    });

    return c.json({ id, tripId: id, reused: false }, 201);
  });

  app.patch("/itinerary/:itemId", async (c) => {
    const userId = requireUserId(c);
    const itemId = c.req.param("itemId");
    const db = await getDb();
    const item = (await db.select().from(itineraryItems).where(eq(itineraryItems.id, itemId)))[0];
    if (!item) throw new ApiError(404, "not_found");
    await loadTripForUser(item.tripId, userId);

    const input = await readBody(c, itineraryInputSchema.partial());
    await db
      .update(itineraryItems)
      .set({
        dayNumber: input.dayNumber ?? item.dayNumber,
        sortOrder: input.sortOrder ?? item.sortOrder,
        type: input.type ?? item.type,
        title: input.title ?? item.title,
        notes: input.notes !== undefined ? input.notes : item.notes,
        startTime: input.startTime !== undefined ? input.startTime : item.startTime,
        priceEstimate: input.priceEstimate !== undefined ? input.priceEstimate : item.priceEstimate,
      })
      .where(eq(itineraryItems.id, itemId));
    return c.json({ ok: true });
  });

  app.delete("/itinerary/:itemId", async (c) => {
    const userId = requireUserId(c);
    const itemId = c.req.param("itemId");
    const db = await getDb();
    const item = (await db.select().from(itineraryItems).where(eq(itineraryItems.id, itemId)))[0];
    if (!item) throw new ApiError(404, "not_found");
    await loadTripForUser(item.tripId, userId);
    await db.delete(itineraryItems).where(eq(itineraryItems.id, itemId));
    return c.json({});
  });

  mountFlatAndImportRoutes(app);

  return attachErrorHandler(app);
}
