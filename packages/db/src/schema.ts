import type { ActivityData, ActivityType, Category, GroupType, ItineraryType, Lang, PaymentMethod, SplitMode } from "@hisab/contracts";
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  googleSub: text("google_sub").unique(),
  appleSub: text("apple_sub").unique(),
  avatar: text("avatar"),
  lang: text("lang").$type<Lang>().notNull().default("en"),
  currency: text("currency").notNull().default("INR"),
  upiId: text("upi_id"),
  pushToken: text("push_token"),
  notifyGroup: boolean("notify_group").notNull().default(true),
  notifyExpense: boolean("notify_expense").notNull().default(true),
  notifyPayment: boolean("notify_payment").notNull().default(true),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const emailOtps = pgTable("email_otps", {
  email: text("email").primaryKey(),
  codeHash: text("code_hash").notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  sentAt: bigint("sent_at", { mode: "number" }).notNull(),
});

export const trips = pgTable("trips", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type").$type<GroupType>().notNull().default("trip"),
  destination: text("destination"),
  currency: text("currency").notNull().default("INR"),
  budgetMinor: bigint("budget_minor", { mode: "number" }),
  simplify: boolean("simplify").notNull().default(true),
  inviteToken: text("invite_token").notNull().unique(),
  startDate: text("start_date"),
  endDate: text("end_date"),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  deletedAt: bigint("deleted_at", { mode: "number" }),
});

export const tripMembers = pgTable(
  "trip_members",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id),
    userId: text("user_id").references(() => users.id),
    name: text("name").notNull(),
    email: text("email"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("trip_members_user_uq")
      .on(t.tripId, t.userId)
      .where(sql`${t.userId} IS NOT NULL`),
    index("trip_members_trip_idx").on(t.tripId),
    index("trip_members_email_idx")
      .on(t.email)
      .where(sql`${t.userId} IS NULL`),
  ],
);

export const itineraryItems = pgTable(
  "itinerary_items",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id),
    dayNumber: integer("day_number").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    type: text("type").$type<ItineraryType>().notNull().default("explore"),
    title: text("title").notNull(),
    placeId: text("place_id"),
    address: text("address"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    phone: text("phone"),
    priceEstimate: text("price_estimate"),
    rating: real("rating"),
    notes: text("notes"),
    startTime: text("start_time"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("itinerary_trip_idx").on(t.tripId, t.dayNumber, t.sortOrder)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id),
    description: text("description").notNull(),
    category: text("category").$type<Category>().notNull().default("general"),
    currency: text("currency").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    date: text("date").notNull(),
    splitMode: text("split_mode").$type<SplitMode>().notNull().default("equal"),
    splitInputs: jsonb("split_inputs").$type<Record<string, number> | null>(),
    receiptKey: text("receipt_key"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [index("expenses_trip_idx").on(t.tripId)],
);

export const expenseShares = pgTable(
  "expense_shares",
  {
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id),
    memberId: text("member_id")
      .notNull()
      .references(() => tripMembers.id),
    paid: bigint("paid", { mode: "number" }).notNull().default(0),
    owed: bigint("owed", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.expenseId, t.memberId] }),
    index("expense_shares_member_idx").on(t.memberId),
  ],
);

export const settlements = pgTable(
  "settlements",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id),
    currency: text("currency").notNull(),
    fromMember: text("from_member")
      .notNull()
      .references(() => tripMembers.id),
    toMember: text("to_member")
      .notNull()
      .references(() => tripMembers.id),
    amount: bigint("amount", { mode: "number" }).notNull(),
    date: text("date").notNull(),
    method: text("method").$type<PaymentMethod>().notNull().default("upi"),
    note: text("note"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [index("settlements_trip_idx").on(t.tripId)],
);

export const activity = pgTable(
  "activity",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    type: text("type").$type<ActivityType>().notNull(),
    data: jsonb("data").$type<ActivityData>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("activity_trip_idx").on(t.tripId, t.createdAt)],
);

export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    activityId: text("activity_id")
      .notNull()
      .references(() => activity.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    sentAt: bigint("sent_at", { mode: "number" }),
  },
  (t) => [
    index("email_outbox_pending_idx")
      .on(t.userId)
      .where(sql`${t.sentAt} IS NULL`),
  ],
);

export const emailDaily = pgTable("email_daily", {
  day: text("day").primaryKey(),
  count: integer("count").notNull().default(0),
});
