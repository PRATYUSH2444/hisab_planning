import type {
  ActivityData,
  ActivityType,
  Category,
  CollectionMode,
  DishClaimSelection,
  GroupType,
  ItineraryType,
  Lang,
  OcrReceiptItem,
  PaymentMethod,
  PaymentRail,
  PinTag,
  ReceiptMetadata,
  SplitMode,
  SplitPreset,
} from "@hisab/contracts";
import { sql } from "drizzle-orm";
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

export const hisabMigrations = pgTable("_hisab_migrations", {
  id: text("id").primaryKey(),
  checksum: text("checksum").notNull(),
  appliedAt: bigint("applied_at", { mode: "number" }).notNull(),
});

export const users = pgTable(
  "users",
  {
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
    paymentRail: text("payment_rail").$type<PaymentRail>().default("upi"),
    paymentQrKey: text("payment_qr_key"),
    monthlyAllowanceMinor: bigint("monthly_allowance_minor", { mode: "number" }),
    categoryBudgets: jsonb("category_budgets").$type<Record<string, number>>().notNull().default({}),
    pushToken: text("push_token"),
    notifyGroup: boolean("notify_group").notNull().default(true),
    notifyExpense: boolean("notify_expense").notNull().default(true),
    notifyPayment: boolean("notify_payment").notNull().default(true),
    hasSeenTour: boolean("has_seen_tour").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("users_payment_qr_idx")
      .on(t.paymentQrKey)
      .where(sql`${t.paymentQrKey} IS NOT NULL`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("sessions_user_idx").on(t.userId),
    index("sessions_expires_idx").on(t.expiresAt),
  ],
);

export const emailOtps = pgTable(
  "email_otps",
  {
    email: text("email").primaryKey(),
    codeHash: text("code_hash").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    sentAt: bigint("sent_at", { mode: "number" }).notNull(),
  },
  (t) => [index("email_otps_expires_idx").on(t.expiresAt)],
);

export const receiptBlobs = pgTable(
  "receipt_blobs",
  {
    key: text("key").primaryKey(),
    contentType: text("content_type").notNull(),
    storageProvider: text("storage_provider")
      .$type<"postgres" | "vercel_blob" | "r2">()
      .notNull()
      .default("postgres"),
    objectUrl: text("object_url"),
    bytesB64: text("bytes_b64"),
    sha256: text("sha256"),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("receipt_blobs_deleted_idx").on(t.deletedAt),
    index("receipt_blobs_uploader_idx").on(t.uploadedBy, t.createdAt),
    index("receipt_blobs_dedup_idx")
      .on(t.uploadedBy, t.sha256)
      .where(sql`${t.deletedAt} IS NULL AND ${t.sha256} IS NOT NULL`),
  ],
);

export const trips = pgTable(
  "trips",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    type: text("type").$type<GroupType>().notNull().default("trip"),
    destination: text("destination"),
    currency: text("currency").notNull().default("INR"),
    budgetMinor: bigint("budget_minor", { mode: "number" }),
    simplify: boolean("simplify").notNull().default(true),
    isDirect: boolean("is_direct").notNull().default(false),
    presets: jsonb("presets").$type<SplitPreset[]>().notNull().default([]),
    inviteToken: text("invite_token").notNull().unique(),
    startDate: text("start_date"),
    endDate: text("end_date"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("trips_created_by_idx").on(t.createdBy),
    index("trips_deleted_idx").on(t.deletedAt),
  ],
);

export const tripMembers = pgTable(
  "trip_members",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    email: text("email"),
    rentWeight: integer("rent_weight").notNull().default(100),
    depositMinor: bigint("deposit_minor", { mode: "number" }).notNull().default(0),
    stayDays: integer("stay_days"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("trip_members_user_uq")
      .on(t.tripId, t.userId)
      .where(sql`${t.userId} IS NOT NULL`),
    index("trip_members_trip_idx").on(t.tripId),
    index("trip_members_user_idx").on(t.userId),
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
      .references(() => trips.id, { onDelete: "cascade" }),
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
  (t) => [
    index("itinerary_trip_idx").on(t.tripId, t.dayNumber, t.sortOrder),
    index("itinerary_created_by_idx").on(t.createdBy),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    category: text("category").$type<Category>().notNull().default("general"),
    currency: text("currency").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    date: text("date").notNull(),
    splitMode: text("split_mode").$type<SplitMode>().notNull().default("equal"),
    splitInputs: jsonb("split_inputs").$type<Record<string, number> | null>(),
    receiptKey: text("receipt_key").references(() => receiptBlobs.key, { onDelete: "set null" }),
    receiptMeta: jsonb("receipt_meta").$type<ReceiptMetadata | null>(),
    fromKitty: boolean("from_kitty").notNull().default(false),
    hiddenFromMember: text("hidden_from_member").references(() => tripMembers.id, { onDelete: "set null" }),
    pinTag: text("pin_tag").$type<PinTag | null>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("expenses_trip_idx").on(t.tripId),
    index("expenses_deleted_idx").on(t.tripId, t.deletedAt),
    index("expenses_receipt_idx")
      .on(t.receiptKey)
      .where(sql`${t.receiptKey} IS NOT NULL`),
    index("expenses_hidden_member_idx")
      .on(t.hiddenFromMember)
      .where(sql`${t.hiddenFromMember} IS NOT NULL`),
    index("expenses_created_by_idx").on(t.createdBy),
  ],
);

export const expenseShares = pgTable(
  "expense_shares",
  {
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "cascade" }),
    paid: bigint("paid", { mode: "number" }).notNull().default(0),
    owed: bigint("owed", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.expenseId, t.memberId] }),
    index("expense_shares_member_idx").on(t.memberId),
  ],
);

export const expenseComments = pgTable(
  "expense_comments",
  {
    id: text("id").primaryKey(),
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("expense_comments_exp_idx").on(t.expenseId, t.createdAt),
    index("expense_comments_author_idx").on(t.authorUserId),
  ],
);

export const settlements = pgTable(
  "settlements",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    currency: text("currency").notNull(),
    fromMember: text("from_member")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "restrict" }),
    toMember: text("to_member")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "restrict" }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    date: text("date").notNull(),
    method: text("method").$type<PaymentMethod>().notNull().default("upi"),
    reference: text("reference"),
    proofKey: text("proof_key").references(() => receiptBlobs.key, { onDelete: "set null" }),
    paidCurrency: text("paid_currency"),
    paidAmount: bigint("paid_amount", { mode: "number" }),
    fxRate: doublePrecision("fx_rate"),
    note: text("note"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("settlements_trip_idx").on(t.tripId),
    index("settlements_from_idx").on(t.fromMember),
    index("settlements_to_idx").on(t.toMember),
    index("settlements_deleted_idx").on(t.tripId, t.deletedAt),
    index("settlements_created_by_idx").on(t.createdBy),
    index("settlements_proof_idx")
      .on(t.proofKey)
      .where(sql`${t.proofKey} IS NOT NULL`),
  ],
);

export const activity = pgTable(
  "activity",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    type: text("type").$type<ActivityType>().notNull(),
    data: jsonb("data").$type<ActivityData>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("activity_trip_idx").on(t.tripId, t.createdAt),
    index("activity_actor_idx").on(t.actorId),
  ],
);

export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").references(() => activity.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"activity_digest" | "direct_notice">().notNull().default("activity_digest"),
    recipientEmail: text("recipient_email"),
    subject: text("subject"),
    payload: jsonb("payload").$type<{ title?: string; body?: string; url?: string } | null>(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: bigint("next_attempt_at", { mode: "number" }).notNull().default(0),
    lastError: text("last_error"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    sentAt: bigint("sent_at", { mode: "number" }),
  },
  (t) => [
    index("email_outbox_pending_idx")
      .on(t.nextAttemptAt, t.userId)
      .where(sql`${t.sentAt} IS NULL AND ${t.attempts} < 5`),
    index("email_outbox_activity_idx")
      .on(t.activityId)
      .where(sql`${t.activityId} IS NOT NULL`),
    index("email_outbox_user_idx").on(t.userId),
  ],
);

export const emailDaily = pgTable("email_daily", {
  day: text("day").primaryKey(),
  count: integer("count").notNull().default(0),
});

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: text("user_id").notNull(),
    scope: text("scope").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    statusCode: integer("status_code").notNull(),
    response: jsonb("response").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.scope, t.idempotencyKey] }),
    index("idempotency_expires_idx").on(t.expiresAt),
  ],
);

export const publicLinks = pgTable(
  "public_links",
  {
    tokenHash: text("token_hash").primaryKey(),
    kind: text("kind").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    lastAccessedAt: bigint("last_accessed_at", { mode: "number" }),
  },
  (t) => [
    uniqueIndex("public_links_target_active_uq")
      .on(t.ownerId, t.kind, t.targetType, t.targetId)
      .where(sql`${t.revokedAt} IS NULL AND ${t.kind} IN ('collection', 'loan', 'claim')`),
    index("public_links_owner_idx").on(t.ownerId, t.createdAt),
    index("public_links_target_idx").on(t.targetType, t.targetId),
    index("public_links_revoked_idx")
      .on(t.revokedAt)
      .where(sql`${t.revokedAt} IS NOT NULL`),
  ],
);

export const payClaims = pgTable(
  "pay_claims",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").references(() => publicLinks.tokenHash, { onDelete: "set null" }),
    fromUserId: text("from_user_id").references(() => users.id, { onDelete: "set null" }),
    fromName: text("from_name").notNull(),
    toUserId: text("to_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendKey: text("friend_key").notNull(),
    currency: text("currency").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    method: text("method").$type<PaymentMethod>().notNull().default("upi"),
    claimType: text("claim_type").$type<"pay" | "chillar_maaf">().notNull().default("pay"),
    reference: text("reference"),
    status: text("status").notNull().default("pending"),
    proofKey: text("proof_key").references(() => receiptBlobs.key, { onDelete: "set null" }),
    settlementIds: jsonb("settlement_ids").$type<string[]>(),
    note: text("note"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    resolvedAt: bigint("resolved_at", { mode: "number" }),
    resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("pay_claims_to_user_idx").on(t.toUserId, t.status),
    index("pay_claims_token_idx")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} IS NOT NULL`),
    index("pay_claims_from_user_idx")
      .on(t.fromUserId)
      .where(sql`${t.fromUserId} IS NOT NULL`),
    index("pay_claims_resolved_by_idx")
      .on(t.resolvedBy)
      .where(sql`${t.resolvedBy} IS NOT NULL`),
    index("pay_claims_proof_idx")
      .on(t.proofKey)
      .where(sql`${t.proofKey} IS NOT NULL`),
  ],
);

export const loans = pgTable(
  "loans",
  {
    id: text("id").primaryKey(),
    lenderUserId: text("lender_user_id").references(() => users.id, { onDelete: "set null" }),
    borrowerUserId: text("borrower_user_id").references(() => users.id, { onDelete: "set null" }),
    lenderName: text("lender_name").notNull(),
    borrowerName: text("borrower_name").notNull(),
    lenderEmail: text("lender_email"),
    borrowerEmail: text("borrower_email"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    currency: text("currency").notNull(),
    principal: bigint("principal", { mode: "number" }).notNull(),
    forgivenMinor: bigint("forgiven_minor", { mode: "number" }).notNull().default(0),
    tag: text("tag"),
    note: text("note"),
    date: text("date").notNull(),
    dueDate: text("due_date"),
    confirmedByCounterparty: boolean("confirmed_by_counterparty").notNull().default(false),
    status: text("status").notNull().default("pending_confirm"),
    deleteRequestedBy: text("delete_requested_by").references(() => users.id, { onDelete: "set null" }),
    deleteRequestedAt: bigint("delete_requested_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("loans_lender_idx").on(t.lenderUserId),
    index("loans_borrower_idx").on(t.borrowerUserId),
    index("loans_lender_email_idx").on(t.lenderEmail),
    index("loans_borrower_email_idx").on(t.borrowerEmail),
    index("loans_created_by_idx").on(t.createdBy),
    index("loans_delete_req_idx")
      .on(t.deleteRequestedBy)
      .where(sql`${t.deleteRequestedBy} IS NOT NULL`),
    index("loans_active_idx")
      .on(t.deletedAt)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export const loanRepayments = pgTable(
  "loan_repayments",
  {
    id: text("id").primaryKey(),
    loanId: text("loan_id")
      .notNull()
      .references(() => loans.id, { onDelete: "cascade" }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    date: text("date").notNull(),
    method: text("method").$type<PaymentMethod>().notNull().default("upi"),
    reference: text("reference"),
    proofKey: text("proof_key").references(() => receiptBlobs.key, { onDelete: "set null" }),
    paidCurrency: text("paid_currency"),
    paidAmount: bigint("paid_amount", { mode: "number" }),
    fxRate: doublePrecision("fx_rate"),
    note: text("note"),
    enteredBy: text("entered_by")
      .notNull()
      .references(() => users.id),
    status: text("status").notNull().default("confirmed"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    resolvedAt: bigint("resolved_at", { mode: "number" }),
  },
  (t) => [
    index("loan_repayments_loan_idx").on(t.loanId, t.createdAt),
    index("loan_repayments_entered_by_idx").on(t.enteredBy),
    index("loan_repayments_proof_idx")
      .on(t.proofKey)
      .where(sql`${t.proofKey} IS NOT NULL`),
  ],
);

export const loanEvents = pgTable(
  "loan_events",
  {
    id: text("id").primaryKey(),
    loanId: text("loan_id")
      .notNull()
      .references(() => loans.id, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("loan_events_loan_idx").on(t.loanId, t.createdAt),
    index("loan_events_actor_idx").on(t.actorId),
  ],
);

export const nudgeLogs = pgTable(
  "nudge_logs",
  {
    id: text("id").primaryKey(),
    fromUserId: text("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendKey: text("friend_key").notNull(),
    scenario: text("scenario").notNull(),
    tone: text("tone").notNull(),
    lang: text("lang").notNull(),
    channel: text("channel").notNull(),
    currency: text("currency"),
    amount: bigint("amount", { mode: "number" }),
    remindAfter: bigint("remind_after", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("nudge_logs_user_friend_idx").on(t.fromUserId, t.friendKey, t.createdAt)],
);

export const recurringBills = pgTable(
  "recurring_bills",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    category: text("category").$type<Category>().notNull().default("utilities"),
    currency: text("currency").notNull(),
    amount: bigint("amount", { mode: "number" }),
    isVariable: boolean("is_variable").notNull().default(false),
    cadence: text("cadence").$type<"weekly" | "monthly">().notNull().default("monthly"),
    dayOfPeriod: integer("day_of_period").notNull().default(1),
    paidByMember: text("paid_by_member")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "restrict" }),
    memberIds: jsonb("member_ids").$type<string[]>().notNull(),
    nextDueDate: text("next_due_date").notNull(),
    lastPostedDate: text("last_posted_date"),
    paused: boolean("paused").notNull().default(false),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("recurring_bills_trip_idx").on(t.tripId, t.nextDueDate),
    index("recurring_bills_created_by_idx").on(t.createdBy),
    index("recurring_bills_paid_by_idx").on(t.paidByMember),
  ],
);

export const turnTrackers = pgTable(
  "turn_trackers",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    memberIds: jsonb("member_ids").$type<string[]>().notNull(),
    currentIndex: integer("current_index").notNull().default(0),
    lastDoneAt: bigint("last_done_at", { mode: "number" }),
    lastDoneBy: text("last_done_by").references(() => tripMembers.id, { onDelete: "set null" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("turn_trackers_trip_idx").on(t.tripId),
    index("turn_trackers_last_done_idx")
      .on(t.lastDoneBy)
      .where(sql`${t.lastDoneBy} IS NOT NULL`),
    index("turn_trackers_created_by_idx").on(t.createdBy),
  ],
);

export const kittyContributions = pgTable(
  "kitty_contributions",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "restrict" }),
    holderMemberId: text("holder_member_id")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "restrict" }),
    currency: text("currency").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    kind: text("kind").$type<"deposit" | "refund">().notNull().default("deposit"),
    note: text("note"),
    date: text("date").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("kitty_trip_idx").on(t.tripId, t.createdAt),
    index("kitty_member_idx").on(t.memberId),
    index("kitty_holder_idx").on(t.holderMemberId),
    index("kitty_created_by_idx").on(t.createdBy),
  ],
);

export const userContacts = pgTable(
  "user_contacts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    pinned: boolean("pinned").notNull().default(false),
    muted: boolean("muted").notNull().default(false),
    note: text("note"),
    lastNudgedAt: bigint("last_nudged_at", { mode: "number" }),
    nudgeCount: integer("nudge_count").notNull().default(0),
    deletedAt: bigint("deleted_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("user_contacts_user_idx").on(t.userId)],
);

export const friendRequests = pgTable(
  "friend_requests",
  {
    id: text("id").primaryKey(),
    senderUserId: text("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientUserId: text("recipient_user_id").references(() => users.id, { onDelete: "set null" }),
    recipientName: text("recipient_name").notNull(),
    recipientEmail: text("recipient_email"),
    recipientPhone: text("recipient_phone"),
    contactId: text("contact_id").references(() => userContacts.id, { onDelete: "set null" }),
    tokenHash: text("token_hash").notNull().unique(),
    sealedToken: text("sealed_token"),
    status: text("status")
      .$type<"pending" | "accepted" | "declined" | "cancelled">()
      .notNull()
      .default("pending"),
    message: text("message"),
    lastRemindedAt: bigint("last_reminded_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    respondedAt: bigint("responded_at", { mode: "number" }),
  },
  (t) => [
    index("friend_requests_sender_idx").on(t.senderUserId, t.status),
    index("friend_requests_recipient_idx")
      .on(t.recipientUserId, t.status)
      .where(sql`${t.recipientUserId} IS NOT NULL`),
    index("friend_requests_email_idx")
      .on(t.recipientEmail, t.status)
      .where(sql`${t.recipientEmail} IS NOT NULL`),
    index("friend_requests_contact_idx")
      .on(t.contactId)
      .where(sql`${t.contactId} IS NOT NULL`),
  ],
);

export const friendLinks = pgTable(
  "friend_links",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendKey: text("friend_key").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    muted: boolean("muted").notNull().default(false),
    note: text("note"),
    lastNudgedAt: bigint("last_nudged_at", { mode: "number" }),
    nudgeCount: integer("nudge_count").notNull().default(0),
    baariDismissedUntil: bigint("baari_dismissed_until", { mode: "number" }),
    autoRemindEveryDays: integer("auto_remind_every_days"),
    autoRemindMax: integer("auto_remind_max").notNull().default(3),
    autoRemindSent: integer("auto_remind_sent").notNull().default(0),
    nextRemindAt: bigint("next_remind_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    uniqueIndex("friend_links_owner_key_uq").on(t.ownerId, t.friendKey),
    index("friend_links_owner_pin_idx").on(t.ownerId, t.pinned),
  ],
);

export const friendActivity = pgTable(
  "friend_activity",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendKey: text("friend_key").notNull(),
    type: text("type").notNull(),
    refType: text("ref_type"),
    refId: text("ref_id"),
    tripId: text("trip_id").references(() => trips.id, { onDelete: "set null" }),
    currency: text("currency"),
    amountMinor: bigint("amount_minor", { mode: "number" }),
    summary: text("summary").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("friend_activity_owner_friend_idx").on(t.ownerId, t.friendKey, t.createdAt),
    index("friend_activity_trip_idx")
      .on(t.tripId)
      .where(sql`${t.tripId} IS NOT NULL`),
  ],
);

export const collections = pgTable(
  "collections",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id").references(() => trips.id, { onDelete: "set null" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    occasion: text("occasion").notNull().default("other"),
    emoji: text("emoji").notNull().default("🎯"),
    surprise: boolean("surprise").notNull().default(false),
    mode: text("mode").$type<CollectionMode>().notNull().default("per_head"),
    currency: text("currency").notNull(),
    targetAmount: bigint("target_amount", { mode: "number" }),
    perHeadAmount: bigint("per_head_amount", { mode: "number" }),
    startDate: text("start_date"),
    deadline: text("deadline"),
    status: text("status").$type<"open" | "closed">().notNull().default("open"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    closedAt: bigint("closed_at", { mode: "number" }),
    reopenUntil: bigint("reopen_until", { mode: "number" }),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("collections_owner_idx").on(t.ownerId, t.createdAt),
    index("collections_trip_idx").on(t.tripId),
  ],
);

export const collectionMembers = pgTable(
  "collection_members",
  {
    id: text("id").primaryKey(),
    collectionId: text("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"organiser" | "treasurer">().notNull().default("treasurer"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("col_members_col_user_uq").on(t.collectionId, t.userId),
    index("col_members_col_idx").on(t.collectionId, t.userId),
    index("col_members_user_idx").on(t.userId),
  ],
);

export const collectionInvitees = pgTable(
  "collection_invitees",
  {
    id: text("id").primaryKey(),
    collectionId: text("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<"invited" | "pledged" | "paid">().notNull().default("invited"),
    pledgeDate: text("pledge_date"),
    lastRemindedAt: bigint("last_reminded_at", { mode: "number" }),
    reminderCount: integer("reminder_count").notNull().default(0),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("col_invitees_col_idx").on(t.collectionId, t.createdAt),
    index("col_invitees_user_idx").on(t.userId),
  ],
);

export const collectionContributions = pgTable(
  "collection_contributions",
  {
    id: text("id").primaryKey(),
    collectionId: text("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    contributorUserId: text("contributor_user_id").references(() => users.id, { onDelete: "set null" }),
    contributorName: text("contributor_name").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    method: text("method").$type<PaymentMethod>().notNull().default("upi"),
    reference: text("reference"),
    note: text("note"),
    receiptKey: text("receipt_key").references(() => receiptBlobs.key, { onDelete: "set null" }),
    inviteeId: text("invitee_id").references(() => collectionInvitees.id, { onDelete: "set null" }),
    entryKind: text("entry_kind")
      .$type<"contribution" | "spend" | "refund" | "carryover">()
      .notNull()
      .default("contribution"),
    isSpend: boolean("is_spend").notNull().default(false),
    status: text("status").$type<"confirmed" | "pending" | "rejected">().notNull().default("confirmed"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    resolvedAt: bigint("resolved_at", { mode: "number" }),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("collection_contribs_col_idx").on(t.collectionId, t.createdAt),
    index("col_contrib_user_idx").on(t.contributorUserId),
    index("col_contrib_receipt_idx")
      .on(t.receiptKey)
      .where(sql`${t.receiptKey} IS NOT NULL`),
    index("col_contrib_invitee_idx")
      .on(t.inviteeId)
      .where(sql`${t.inviteeId} IS NOT NULL`),
  ],
);

export const dishClaimSessions = pgTable(
  "dish_claim_sessions",
  {
    id: text("id").primaryKey(),
    tripId: text("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    merchant: text("merchant").notNull(),
    date: text("date").notNull(),
    currency: text("currency").notNull(),
    receiptKey: text("receipt_key").references(() => receiptBlobs.key, { onDelete: "set null" }),
    items: jsonb("items").$type<OcrReceiptItem[]>().notNull(),
    taxMinor: bigint("tax_minor", { mode: "number" }).notNull().default(0),
    tipMinor: bigint("tip_minor", { mode: "number" }).notNull().default(0),
    discountMinor: bigint("discount_minor", { mode: "number" }).notNull().default(0),
    selections: jsonb("selections").$type<DishClaimSelection[]>().notNull().default([]),
    locked: boolean("locked").notNull().default(false),
    appliedExpenseId: text("applied_expense_id").references(() => expenses.id, { onDelete: "set null" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("dish_claim_trip_idx").on(t.tripId, t.createdAt),
    index("dish_claim_owner_idx").on(t.ownerId),
    index("dish_claim_receipt_idx")
      .on(t.receiptKey)
      .where(sql`${t.receiptKey} IS NOT NULL`),
    index("dish_claim_applied_exp_idx")
      .on(t.appliedExpenseId)
      .where(sql`${t.appliedExpenseId} IS NOT NULL`),
  ],
);

export const quickTabs = pgTable(
  "quick_tabs",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    direction: text("direction").$type<"i_paid" | "they_paid">().notNull(),
    category: text("category").$type<"chai" | "food" | "auto" | "snacks" | "other">().notNull().default("chai"),
    currency: text("currency").notNull().default("INR"),
    note: text("note"),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    source: text("source").$type<"sheet" | "friend_detail" | "repeat" | "people" | "legacy">().notNull().default("sheet"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
  },
  (t) => [
    index("quick_tabs_owner_created_idx").on(t.ownerId, t.createdAt),
    uniqueIndex("quick_tabs_owner_idem_uq").on(t.ownerId, t.idempotencyKey),
  ],
);

export const quickTabEntries = pgTable(
  "quick_tab_entries",
  {
    id: text("id").primaryKey(),
    quickTabId: text("quick_tab_id")
      .notNull()
      .references(() => quickTabs.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendId: text("friend_id").notNull(),
    counterpartyUserId: text("counterparty_user_id").references(() => users.id, { onDelete: "set null" }),
    contactId: text("contact_id").references(() => userContacts.id, { onDelete: "set null" }),
    friendNameSnapshot: text("friend_name_snapshot").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    ledgerEntryId: text("ledger_entry_id")
      .notNull()
      .references(() => loans.id, { onDelete: "cascade" }),
    disputeStatus: text("dispute_status").$type<"none" | "disputed" | "resolved">().notNull().default("none"),
    disputeReason: text("dispute_reason"),
    disputedAt: bigint("disputed_at", { mode: "number" }),
    deletedAt: bigint("deleted_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("quick_tab_entries_friend_idx").on(t.friendId, t.createdAt),
    index("quick_tab_entries_tab_idx").on(t.quickTabId),
    index("quick_tab_entries_ledger_idx").on(t.ledgerEntryId),
    index("quick_tab_entries_owner_idx").on(t.ownerId),
    index("quick_tab_entries_counterparty_idx")
      .on(t.counterpartyUserId)
      .where(sql`${t.counterpartyUserId} IS NOT NULL`),
    index("quick_tab_entries_contact_idx")
      .on(t.contactId)
      .where(sql`${t.contactId} IS NOT NULL`),
  ],
);
