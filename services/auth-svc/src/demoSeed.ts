import { activity, expenses, expenseShares, getDb, itineraryItems, settlements, tripMembers, trips } from "@hisab/db";
import { newId } from "@hisab/service-kit";
import { and, eq, isNull } from "drizzle-orm";

export const DEMO_EMAIL = "demo@hisab.app";
export const DEMO_PASS = "HisabDemo2026";
export const DEMO_NAME = "Demo Explorer";

type Db = Awaited<ReturnType<typeof getDb>>;

/**
 * Seeds a complete, mathematically balanced sample workspace for the demo user
 * so every feature (Chukta, debt simplification, itemized splits, itinerary, UPI, activity)
 * works immediately out-of-the-box on first login.
 */
export async function seedDemoWorkspaceIfEmpty(db: Db, userId: string): Promise<void> {
  const existing = await db
    .select({ id: trips.id })
    .from(trips)
    .innerJoin(tripMembers, eq(tripMembers.tripId, trips.id))
    .where(and(eq(tripMembers.userId, userId), isNull(trips.deletedAt)))
    .limit(1);

  if (existing.length > 0) return;

  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);

  // Trip 1: Goa Weekend Escape (4 members, itinerary, multi-expense, settlement)
  const trip1Id = newId();
  const mDemo1 = newId();
  const mAarav = newId();
  const mMeera = newId();
  const mKabir = newId();

  await db.insert(trips).values({
    id: trip1Id,
    name: "Goa Weekend Escape",
    type: "trip",
    destination: "Goa",
    currency: "INR",
    budgetMinor: 4500000,
    simplify: true,
    inviteToken: newId() + newId(),
    startDate: today,
    endDate: today,
    createdBy: userId,
    createdAt: now - 3 * 86_400_000,
  });

  await db.insert(tripMembers).values([
    { id: mDemo1, tripId: trip1Id, userId, name: DEMO_NAME, email: DEMO_EMAIL, createdAt: now - 3 * 86_400_000 },
    { id: mAarav, tripId: trip1Id, userId: null, name: "Aarav", email: "aarav@example.com", createdAt: now - 3 * 86_400_000 },
    { id: mMeera, tripId: trip1Id, userId: null, name: "Meera", email: "meera@example.com", createdAt: now - 3 * 86_400_000 },
    { id: mKabir, tripId: trip1Id, userId: null, name: "Kabir", email: null, createdAt: now - 3 * 86_400_000 },
  ]);

  await db.insert(itineraryItems).values([
    {
      id: newId(),
      tripId: trip1Id,
      dayNumber: 1,
      sortOrder: 1,
      type: "stay",
      title: "Check-in: Anjuna Courtyard Villa",
      address: "Main Beach Rd, Anjuna, Goa",
      lat: 15.5736,
      lng: 73.7407,
      priceEstimate: "₹4,000/night",
      rating: 4.7,
      startTime: "12:00",
      createdBy: userId,
      createdAt: now - 2 * 86_400_000,
    },
    {
      id: newId(),
      tripId: trip1Id,
      dayNumber: 1,
      sortOrder: 2,
      type: "food",
      title: "Artjuna Garden Cafe Brunch",
      address: "Market Cross, Anjuna, Goa",
      lat: 15.575,
      lng: 73.742,
      priceEstimate: "₹900 for two",
      rating: 4.8,
      startTime: "13:30",
      createdBy: userId,
      createdAt: now - 2 * 86_400_000,
    },
    {
      id: newId(),
      tripId: trip1Id,
      dayNumber: 2,
      sortOrder: 1,
      type: "explore",
      title: "Chapora Sunset Viewpoint",
      address: "Chapora Fort Trail, North Goa",
      lat: 15.6062,
      lng: 73.7367,
      priceEstimate: "Free entry",
      rating: 4.9,
      startTime: "17:30",
      createdBy: userId,
      createdAt: now - 2 * 86_400_000,
    },
  ]);

  const exp1Id = newId();
  const exp2Id = newId();
  const exp3Id = newId();

  await db.insert(expenses).values([
    {
      id: exp1Id,
      tripId: trip1Id,
      description: "Beach Villa Deposit",
      category: "stay",
      currency: "INR",
      amount: 1600000, // ₹16,000
      date: today,
      splitMode: "equal",
      splitInputs: null,
      createdBy: userId,
      createdAt: now - 2 * 86_400_000,
      updatedAt: now - 2 * 86_400_000,
    },
    {
      id: exp2Id,
      tripId: trip1Id,
      description: "Artjuna Cafe & Brunch",
      category: "food",
      currency: "INR",
      amount: 360000, // ₹3,600
      date: today,
      splitMode: "exact",
      splitInputs: { [mDemo1]: 100000, [mAarav]: 90000, [mMeera]: 85000, [mKabir]: 85000 },
      createdBy: userId,
      createdAt: now - 86_400_000,
      updatedAt: now - 86_400_000,
    },
    {
      id: exp3Id,
      tripId: trip1Id,
      description: "Scooter Rentals (4x)",
      category: "travel",
      currency: "INR",
      amount: 240000, // ₹2,400
      date: today,
      splitMode: "equal",
      splitInputs: null,
      createdBy: userId,
      createdAt: now - 43_200_000,
      updatedAt: now - 43_200_000,
    },
  ]);

  await db.insert(expenseShares).values([
    // Expense 1: Demo paid 16,000, equal 4,000 each
    { expenseId: exp1Id, memberId: mDemo1, paid: 1600000, owed: 400000 },
    { expenseId: exp1Id, memberId: mAarav, paid: 0, owed: 400000 },
    { expenseId: exp1Id, memberId: mMeera, paid: 0, owed: 400000 },
    { expenseId: exp1Id, memberId: mKabir, paid: 0, owed: 400000 },
    // Expense 2: Aarav paid 3,600, itemized exact split
    { expenseId: exp2Id, memberId: mDemo1, paid: 0, owed: 100000 },
    { expenseId: exp2Id, memberId: mAarav, paid: 360000, owed: 90000 },
    { expenseId: exp2Id, memberId: mMeera, paid: 0, owed: 85000 },
    { expenseId: exp2Id, memberId: mKabir, paid: 0, owed: 85000 },
    // Expense 3: Meera paid 2,400, equal 600 each
    { expenseId: exp3Id, memberId: mDemo1, paid: 0, owed: 60000 },
    { expenseId: exp3Id, memberId: mAarav, paid: 0, owed: 60000 },
    { expenseId: exp3Id, memberId: mMeera, paid: 240000, owed: 60000 },
    { expenseId: exp3Id, memberId: mKabir, paid: 0, owed: 60000 },
  ]);

  const set1Id = newId();
  await db.insert(settlements).values({
    id: set1Id,
    tripId: trip1Id,
    currency: "INR",
    fromMember: mKabir,
    toMember: mDemo1,
    amount: 200000, // ₹2,000
    date: today,
    method: "upi",
    note: "Advance villa share via UPI",
    createdBy: userId,
    createdAt: now - 21_600_000,
  });

  await db.insert(activity).values([
    {
      id: newId(),
      tripId: trip1Id,
      actorId: userId,
      type: "group_created" as const,
      data: { description: "Goa Weekend Escape" },
      createdAt: now - 3 * 86_400_000,
    },
    {
      id: newId(),
      tripId: trip1Id,
      actorId: userId,
      type: "expense_added" as const,
      data: {
        expenseId: exp1Id,
        description: "Beach Villa Deposit",
        amount: 1600000,
        currency: "INR",
        nets: { [userId]: 1200000 },
      },
      createdAt: now - 2 * 86_400_000,
    },
    {
      id: newId(),
      tripId: trip1Id,
      actorId: userId,
      type: "payment_added" as const,
      data: {
        paymentId: set1Id,
        fromName: "Kabir",
        toName: DEMO_NAME,
        toUserId: userId,
        amount: 200000,
        currency: "INR",
      },
      createdAt: now - 21_600_000,
    },
  ]);

  // Trip 2: Flat 402 Monthly (2 members, household split)
  const trip2Id = newId();
  const mDemo2 = newId();
  const mRohan = newId();
  const exp4Id = newId();

  await db.insert(trips).values({
    id: trip2Id,
    name: "Flat 402 Monthly",
    type: "home",
    destination: "Bengaluru",
    currency: "INR",
    budgetMinor: 2500000,
    simplify: true,
    inviteToken: newId() + newId(),
    createdBy: userId,
    createdAt: now - 86_400_000,
  });

  await db.insert(tripMembers).values([
    { id: mDemo2, tripId: trip2Id, userId, name: DEMO_NAME, email: DEMO_EMAIL, createdAt: now - 86_400_000 },
    { id: mRohan, tripId: trip2Id, userId: null, name: "Rohan", email: "rohan@example.com", createdAt: now - 86_400_000 },
  ]);

  await db.insert(expenses).values({
    id: exp4Id,
    tripId: trip2Id,
    description: "Fiber Wi-Fi & Electricity",
    category: "utilities",
    currency: "INR",
    amount: 320000, // ₹3,200
    date: today,
    splitMode: "equal",
    splitInputs: null,
    createdBy: userId,
    createdAt: now - 3_600_000,
    updatedAt: now - 3_600_000,
  });

  await db.insert(expenseShares).values([
    { expenseId: exp4Id, memberId: mDemo2, paid: 0, owed: 160000 },
    { expenseId: exp4Id, memberId: mRohan, paid: 320000, owed: 160000 },
  ]);

  await db.insert(activity).values({
    id: newId(),
    tripId: trip2Id,
    actorId: userId,
    type: "expense_added",
    data: {
      expenseId: exp4Id,
      description: "Fiber Wi-Fi & Electricity",
      amount: 320000,
      currency: "INR",
      nets: { [userId]: -160000 },
    },
    createdAt: now - 3_600_000,
  });
}
