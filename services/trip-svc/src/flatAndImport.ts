import {
  GROUP_TYPES,
  PAYMENT_METHODS,
  type Category,
  type GroupType,
  type MoveOutResult,
  type PaymentMethod,
} from "@hisab/contracts";
import { netBalances, parseSplitwiseCsv, prorateStayRent, type LedgerExpense, type LedgerPayment } from "@hisab/core";
import { activity, expenses, expenseShares, getDb, kittyContributions, settlements, tripMembers, trips, users } from "@hisab/db";
import { ApiError, newId, readRawJson, requireUserId, type ServiceEnv } from "@hisab/service-kit";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Hono } from "hono";
import { loadTripForUser, loadTripMembers, MAX_MEMBERS } from "./app";

const VALID_CATEGORIES = new Set<Category>([
  "food",
  "travel",
  "stay",
  "rent",
  "utilities",
  "shopping",
  "entertainment",
  "fuel",
  "groceries",
  "general",
]);

function normalizeImportedCategory(raw: string): Category {
  const lower = raw.trim().toLowerCase();
  if (VALID_CATEGORIES.has(lower as Category)) return lower as Category;
  if (/grocer|market|food|dining|restaurant|liquor/.test(lower)) return "food";
  if (/taxi|uber|transport|flight|bus|train|plane|parking/.test(lower)) return "travel";
  if (/hotel|lodg|stay|rent|mortgage/.test(lower)) return "rent";
  if (/util|electric|water|internet|tv|phone|heat/.test(lower)) return "utilities";
  if (/gas|fuel/.test(lower)) return "fuel";
  if (/entertain|movie|music|sport|game/.test(lower)) return "entertainment";
  if (/cloth|shop|gift|electron/.test(lower)) return "shopping";
  return "general";
}

function makeInviteToken(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

export function mountFlatAndImportRoutes(app: Hono<ServiceEnv>) {
  app.post("/trips/:id/move-out", async (c) => {
    const userId = requireUserId(c);
    const g = await loadTripForUser(c.req.param("id"), userId);
    const body = await readRawJson(c);
    const memberId = typeof body.memberId === "string" ? body.memberId : "";
    if (!memberId) throw new ApiError(400, "invalid_input");

    const members = await loadTripMembers(g.id);
    const target = members.find((m) => m.id === memberId);
    if (!target) throw new ApiError(404, "member_not_found");

    const monthlyRentMinor =
      typeof body.monthlyRentMinor === "number" && Number.isFinite(body.monthlyRentMinor) && body.monthlyRentMinor >= 0
        ? Math.round(body.monthlyRentMinor)
        : 0;
    const daysInMonth =
      typeof body.daysInMonth === "number" && Number.isFinite(body.daysInMonth) && body.daysInMonth >= 1
        ? Math.min(31, Math.round(body.daysInMonth))
        : 30;
    const stayDays =
      typeof body.stayDays === "number" && Number.isFinite(body.stayDays) && body.stayDays >= 0
        ? Math.min(daysInMonth, Math.round(body.stayDays))
        : (target.stayDays ?? daysInMonth);
    const settleNow = body.settleNow === true;
    const method: PaymentMethod = PAYMENT_METHODS.includes(body.method as PaymentMethod)
      ? (body.method as PaymentMethod)
      : "upi";

    const db = await getDb();
    const [expRows, setRows, kittyRows] = await Promise.all([
      db.select().from(expenses).where(and(eq(expenses.tripId, g.id), isNull(expenses.deletedAt))),
      db.select().from(settlements).where(and(eq(settlements.tripId, g.id), isNull(settlements.deletedAt))),
      db.select().from(kittyContributions).where(and(eq(kittyContributions.tripId, g.id), isNull(kittyContributions.deletedAt))),
    ]);

    const expIds = expRows.filter((e) => e.currency === g.currency).map((e) => e.id);
    const shareRows =
      expIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, expIds)) : [];

    const sharesByExp = new Map<string, LedgerExpense>();
    for (const s of shareRows) {
      let le = sharesByExp.get(s.expenseId);
      if (!le) {
        le = { paid: {}, owed: {} };
        sharesByExp.set(s.expenseId, le);
      }
      if (s.paid > 0) le.paid[s.memberId] = (le.paid[s.memberId] ?? 0) + s.paid;
      if (s.owed > 0) le.owed[s.memberId] = (le.owed[s.memberId] ?? 0) + s.owed;
    }

    const payments: LedgerPayment[] = [
      ...setRows
        .filter((s) => s.currency === g.currency)
        .map((s) => ({ from: s.fromMember, to: s.toMember, amount: s.amount })),
      ...kittyRows
        .filter((k) => k.currency === g.currency && k.memberId !== k.holderMemberId)
        .map((k) =>
          k.kind === "deposit"
            ? { from: k.memberId, to: k.holderMemberId, amount: k.amount }
            : { from: k.holderMemberId, to: k.memberId, amount: k.amount },
        ),
    ];

    const netMap = netBalances([...sharesByExp.values()], payments);
    const currentLedgerNetMinor = netMap.get(target.id) ?? 0;

    const totalWeight = members.reduce((s, m) => s + (m.rentWeight ?? 100), 0);
    const myWeight = target.rentWeight ?? 100;
    const monthlyShareMinor =
      monthlyRentMinor > 0 ? Math.round((monthlyRentMinor * myWeight) / Math.max(1, totalWeight)) : 0;
    const proratedRentMinor =
      monthlyShareMinor > 0 ? prorateStayRent({ monthlyShareMinor, stayDays, daysInMonth }) : 0;
    const depositRefundMinor = target.depositMinor ?? 0;
    const finalNetMinor = currentLedgerNetMinor + depositRefundMinor - proratedRentMinor;

    if (settleNow) {
      const otherMember = members.find((m) => m.id !== target.id && m.userId === userId) ?? members.find((m) => m.id !== target.id);
      const now = Date.now();
      const today = new Date(now).toISOString().slice(0, 10);
      await db.transaction(async (tx) => {
        if (depositRefundMinor > 0) {
          await tx.update(tripMembers).set({ depositMinor: 0, stayDays }).where(eq(tripMembers.id, target.id));
        } else {
          await tx.update(tripMembers).set({ stayDays }).where(eq(tripMembers.id, target.id));
        }

        // 1. Record prorated rent as an actual expense so ledger balances stay mathematically sound
        if (otherMember && proratedRentMinor > 0) {
          const rentExpId = newId();
          const rentDesc = `Move-out prorated rent (${target.name}, ${stayDays}/${daysInMonth} days)`;
          await tx.insert(expenses).values({
            id: rentExpId,
            tripId: g.id,
            description: rentDesc,
            category: "rent",
            currency: g.currency,
            amount: proratedRentMinor,
            date: today,
            splitMode: "exact",
            splitInputs: { [target.id]: proratedRentMinor },
            receiptKey: null,
            fromKitty: false,
            hiddenFromMember: null,
            pinTag: "rent",
            createdBy: userId,
            createdAt: now,
            updatedAt: now,
          });
          await tx.insert(expenseShares).values([
            { expenseId: rentExpId, memberId: otherMember.id, paid: proratedRentMinor, owed: 0 },
            { expenseId: rentExpId, memberId: target.id, paid: 0, owed: proratedRentMinor },
          ]);
        }

        // 2. Settle remaining net balance (after rent charge) back to zero
        const ledgerNetAfterRent = currentLedgerNetMinor - proratedRentMinor;
        if (otherMember && ledgerNetAfterRent !== 0) {
          const sid = newId();
          const fromMember = ledgerNetAfterRent < 0 ? target.id : otherMember.id;
          const toMember = ledgerNetAfterRent < 0 ? otherMember.id : target.id;
          const amount = Math.abs(ledgerNetAfterRent);
          await tx.insert(settlements).values({
            id: sid,
            tripId: g.id,
            currency: g.currency,
            fromMember,
            toMember,
            amount,
            date: today,
            method,
            note: `Move-out final settlement (${target.name}, ${stayDays}/${daysInMonth} days)`,
            createdBy: userId,
            createdAt: now,
          });
          await tx.insert(activity).values({
            id: newId(),
            tripId: g.id,
            actorId: userId,
            type: "payment_added",
            data: {
              paymentId: sid,
              amount,
              currency: g.currency,
              fromName: ledgerNetAfterRent < 0 ? target.name : otherMember.name,
              fromUserId: ledgerNetAfterRent < 0 ? target.userId : otherMember.userId,
              toName: ledgerNetAfterRent < 0 ? otherMember.name : target.name,
              toUserId: ledgerNetAfterRent < 0 ? otherMember.userId : target.userId,
            },
            createdAt: now,
          });
        }
      });
    }

    const result: MoveOutResult = {
      memberId: target.id,
      memberName: target.name,
      currency: g.currency,
      proratedRentMinor,
      currentLedgerNetMinor,
      depositRefundMinor,
      finalNetMinor,
    };
    return c.json(result);
  });

  app.post("/trips/import-splitwise", async (c) => {
    const userId = requireUserId(c);
    const body = await readRawJson(c);
    const csv = typeof body.csv === "string" ? body.csv : "";
    if (!csv.trim()) throw new ApiError(400, "invalid_input");

    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");

    const groupCurrency =
      typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.trim().toUpperCase())
        ? body.currency.trim().toUpperCase()
        : viewer.currency || "INR";

    const parsed = parseSplitwiseCsv(csv, groupCurrency);
    if (parsed.length === 0) throw new ApiError(400, "empty_or_invalid_csv");

    const name =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : `Splitwise import (${new Date().toISOString().slice(0, 10)})`;
    const type: GroupType = GROUP_TYPES.includes(body.type as GroupType) ? (body.type as GroupType) : "other";

    // Gather distinct participant names
    const participantNames: string[] = [];
    const seenLower = new Set<string>();
    for (const row of parsed) {
      for (const pname of Object.keys(row.memberNetsMinor)) {
        const clean = pname.trim();
        if (clean && !seenLower.has(clean.toLowerCase())) {
          seenLower.add(clean.toLowerCase());
          participantNames.push(clean);
        }
      }
    }
    if (participantNames.length >= MAX_MEMBERS) {
      throw new ApiError(409, "group_full");
    }

    const now = Date.now();
    const tripId = newId();
    const memberIdByNameLower = new Map<string, string>();

    await db.transaction(async (tx) => {
      await tx.insert(trips).values({
        id: tripId,
        name,
        type,
        destination: null,
        currency: parsed[0]?.currency ?? groupCurrency,
        budgetMinor: null,
        simplify: true,
        presets: [],
        inviteToken: makeInviteToken(),
        startDate: null,
        endDate: null,
        createdBy: userId,
        createdAt: now,
      });

      const myMemberId = newId();
      await tx.insert(tripMembers).values({
        id: myMemberId,
        tripId,
        userId,
        name: viewer.name,
        email: viewer.email,
        createdAt: now,
      });
      memberIdByNameLower.set(viewer.name.trim().toLowerCase(), myMemberId);

      // Map "you" or viewer first name if present and unclaimed
      for (const pname of participantNames) {
        const lower = pname.toLowerCase();
        if (memberIdByNameLower.has(lower)) continue;
        if (lower === "you") {
          memberIdByNameLower.set(lower, myMemberId);
          continue;
        }
        const mid = newId();
        await tx.insert(tripMembers).values({
          id: mid,
          tripId,
          userId: null,
          name: pname.slice(0, 60),
          email: null,
          createdAt: now,
        });
        memberIdByNameLower.set(lower, mid);
      }

      for (const row of parsed) {
        const entries = Object.entries(row.memberNetsMinor)
          .map(([pname, net]) => ({ memberId: memberIdByNameLower.get(pname.trim().toLowerCase())!, net }))
          .filter((e) => Boolean(e.memberId) && e.net !== 0);
        if (entries.length === 0) continue;

        const paidByMember = new Map<string, number>();
        const owedByMember = new Map<string, number>();
        let posSum = 0;
        let negSum = 0;
        for (const e of entries) {
          if (e.net > 0) {
            paidByMember.set(e.memberId, (paidByMember.get(e.memberId) ?? 0) + e.net);
            posSum += e.net;
          } else {
            owedByMember.set(e.memberId, (owedByMember.get(e.memberId) ?? 0) + -e.net);
            negSum += -e.net;
          }
        }

        // Balance rounding discrepancy of 1-2 minor units
        const primary = entries.find((e) => e.net > 0)?.memberId ?? entries[0]!.memberId;
        if (posSum > negSum) {
          owedByMember.set(primary, (owedByMember.get(primary) ?? 0) + (posSum - negSum));
        } else if (negSum > posSum) {
          paidByMember.set(primary, (paidByMember.get(primary) ?? 0) + (negSum - posSum));
        }
        const balancedNetSum = Math.max(posSum, negSum);
        const finalAmount = Math.max(row.costMinor, balancedNetSum);
        const selfDiff = finalAmount - balancedNetSum;
        if (selfDiff > 0) {
          paidByMember.set(primary, (paidByMember.get(primary) ?? 0) + selfDiff);
          owedByMember.set(primary, (owedByMember.get(primary) ?? 0) + selfDiff);
        }

        const expId = newId();
        await tx.insert(expenses).values({
          id: expId,
          tripId,
          description: row.description,
          category: normalizeImportedCategory(row.category),
          currency: row.currency,
          amount: finalAmount,
          date: row.date,
          splitMode: "exact",
          splitInputs: null,
          receiptKey: null,
          fromKitty: false,
          hiddenFromMember: null,
          pinTag: null,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        });

        const involved = new Set([...paidByMember.keys(), ...owedByMember.keys()]);
        await tx.insert(expenseShares).values(
          [...involved].map((mid) => ({
            expenseId: expId,
            memberId: mid,
            paid: paidByMember.get(mid) ?? 0,
            owed: owedByMember.get(mid) ?? 0,
          })),
        );
      }

      await tx.insert(activity).values({
        id: newId(),
        tripId,
        actorId: userId,
        type: "group_created",
        data: { name },
        createdAt: now,
      });
    });

    return c.json({ tripId, importedCount: parsed.length, memberCount: memberIdByNameLower.size }, 201);
  });
}
