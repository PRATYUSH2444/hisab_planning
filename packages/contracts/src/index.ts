import { isCurrency, MAX_AMOUNT_MINOR } from "@hisab/core";
import { z } from "zod";

export const GROUP_TYPES = ["trip", "home", "couple", "other"] as const;
export type GroupType = (typeof GROUP_TYPES)[number];

export const CATEGORIES = [
  "general",
  "food",
  "groceries",
  "travel",
  "stay",
  "rent",
  "utilities",
  "shopping",
  "entertainment",
  "fuel",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const PAYMENT_METHODS = ["cash", "upi", "bank", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_RAILS = ["upi", "bank", "other"] as const;
export type PaymentRail = (typeof PAYMENT_RAILS)[number];

export const SPLIT_MODES = ["equal", "exact", "percent", "shares"] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

export const PIN_TAGS = ["warranty", "ticket", "rent"] as const;
export type PinTag = (typeof PIN_TAGS)[number];

export const QUICK_TAB_TAGS = ["chai", "auto", "snacks", "lunch", "other"] as const;
export type QuickTabTag = (typeof QUICK_TAB_TAGS)[number];

export const QUICK_TAB_CATEGORIES = ["chai", "food", "auto", "snacks", "other"] as const;
export type QuickTabCategory = (typeof QUICK_TAB_CATEGORIES)[number];

export const QUICK_TAB_DIRECTIONS = ["i_paid", "they_paid"] as const;
export type QuickTabDirection = (typeof QUICK_TAB_DIRECTIONS)[number];

export const QUICK_TAB_SOURCES = ["sheet", "friend_detail", "repeat", "people"] as const;
export type QuickTabSource = (typeof QUICK_TAB_SOURCES)[number];

export interface SplitPreset {
  id: string;
  name: string;
  memberIds: string[];
}

export const LANGS = ["en", "hi"] as const;
export type Lang = (typeof LANGS)[number];

export const ITINERARY_TYPES = ["stay", "food", "explore", "transit"] as const;
export type ItineraryType = (typeof ITINERARY_TYPES)[number];

export const DISCOVERY_CATEGORIES = ["stay", "food", "explore"] as const;
export type DiscoveryCategory = (typeof DISCOVERY_CATEGORIES)[number];

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "invalid_date");

export const currencySchema = z.string().length(3).refine(isCurrency, "invalid_currency");
export const minorAmountSchema = z.number().int().min(1).max(MAX_AMOUNT_MINOR);

export interface User {
  id: string;
  email: string;
  name: string;
  lang: Lang;
  currency: string;
  avatar?: string | null;
  upiId?: string | null;
  paymentRail?: PaymentRail | null;
  paymentQrKey?: string | null;
  monthlyAllowanceMinor?: number | null;
  categoryBudgets?: Record<string, number>;
  notifyGroup: boolean;
  notifyExpense: boolean;
  notifyPayment: boolean;
  hasSeenTour?: boolean;
  hasPassword?: boolean;
}

export interface AppConfig {
  googleClientId: string | null;
  appleClientId: string | null;
  emailLogin: boolean;
  passwordLogin: boolean;
  demoLogin?: boolean;
  turnstileSiteKey: string | null;
  vapidPublicKey?: string | null;
}

export interface Member {
  id: string;
  name: string;
  email: string | null;
  hasEmail?: boolean;
  userId: string | null;
  avatar?: string | null;
  upiId?: string | null;
  paymentRail?: PaymentRail | null;
  paymentQrKey?: string | null;
  rentWeight?: number;
  depositMinor?: number;
  stayDays?: number | null;
}

export interface FriendSuggestion {
  name: string;
  email: string | null;
  avatar: string | null;
  userId: string | null;
}

export interface Share {
  memberId: string;
  paid: number;
  owed: number;
}

export interface OcrReceiptTaxLine {
  label: string;
  ratePct?: number;
  amountMinor: number;
}

export interface ReceiptMetadata {
  merchant?: string;
  address?: string;
  phone?: string;
  invoiceNo?: string;
  tableNo?: string;
  customerName?: string;
  paymentMode?: string;
  gstin?: string;
  date?: string;
  time?: string;
  subtotalMinor?: number;
  taxBreakdown?: OcrReceiptTaxLine[];
  taxMinor?: number;
  tipMinor?: number;
  discountMinor?: number;
  totalMinor?: number;
  items?: OcrReceiptItem[];
}

export const receiptMetadataSchema = z.object({
  merchant: z.string().trim().max(120).optional(),
  address: z.string().trim().max(240).optional(),
  phone: z.string().trim().max(40).optional(),
  invoiceNo: z.string().trim().max(60).optional(),
  tableNo: z.string().trim().max(30).optional(),
  customerName: z.string().trim().max(80).optional(),
  paymentMode: z.string().trim().max(40).optional(),
  gstin: z.string().trim().max(30).optional(),
  date: z.string().trim().max(20).optional(),
  time: z.string().trim().max(20).optional(),
  subtotalMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR).optional(),
  taxBreakdown: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        ratePct: z.number().min(0).max(100).optional(),
        amountMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR),
      }),
    )
    .max(20)
    .optional(),
  taxMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR).optional(),
  tipMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR).optional(),
  discountMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR).optional(),
  totalMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR).optional(),
  items: z
    .array(
      z.object({
        id: z.string().max(60).optional(),
        name: z.string().trim().min(1).max(120),
        qty: z.number().int().min(1).max(999).optional(),
        quantity: z.number().int().min(1).max(999).optional(),
        unitPriceMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR).optional(),
        priceMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR),
      }),
    )
    .max(200)
    .optional(),
});

export interface Expense {
  id: string;
  tripId: string;
  description: string;
  category: Category;
  currency: string;
  amount: number;
  date: string;
  splitMode: SplitMode;
  splitInputs: Record<string, number> | null;
  receiptKey?: string | null;
  receiptMeta?: ReceiptMetadata | null;
  fromKitty?: boolean;
  hiddenFromMember?: string | null;
  pinTag?: PinTag | null;
  shares: Share[];
}

export type ExpenseInput = Omit<Expense, "id" | "tripId"> & { idempotencyKey?: string };

export const expenseInputSchema = z.object({
  description: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES),
  currency: currencySchema,
  amount: minorAmountSchema,
  date: isoDateSchema,
  splitMode: z.enum(SPLIT_MODES),
  splitInputs: z.record(z.string(), z.number().min(0).max(1_000_000)).nullable().optional(),
  receiptKey: z.string().max(255).nullable().optional(),
  receiptMeta: receiptMetadataSchema.nullable().optional(),
  fromKitty: z.boolean().optional(),
  hiddenFromMember: z.string().max(60).nullable().optional(),
  pinTag: z.enum(PIN_TAGS).nullable().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
  shares: z
    .array(
      z.object({
        memberId: z.string().min(1).max(40),
        paid: z.number().int().min(0).max(MAX_AMOUNT_MINOR),
        owed: z.number().int().min(0).max(MAX_AMOUNT_MINOR),
      }),
    )
    .min(1),
});

export interface Settlement {
  id: string;
  tripId: string;
  currency: string;
  from: string;
  to: string;
  amount: number;
  date: string;
  method: PaymentMethod;
  reference?: string | null;
  proofKey?: string | null;
  paidCurrency?: string | null;
  paidAmount?: number | null;
  fxRate?: number | null;
  note: string | null;
}

export type SettlementInput = Omit<Settlement, "id" | "tripId"> & { idempotencyKey?: string };

export const settlementInputSchema = z
  .object({
    currency: currencySchema,
    from: z.string().min(1).max(40),
    to: z.string().min(1).max(40),
    amount: minorAmountSchema,
    date: isoDateSchema,
    method: z.enum(PAYMENT_METHODS),
    reference: z.string().trim().max(80).nullable().optional(),
    proofKey: z.string().max(255).nullable().optional(),
    paidCurrency: currencySchema.nullable().optional(),
    paidAmount: minorAmountSchema.nullable().optional(),
    fxRate: z.number().positive().max(100_000).nullable().optional(),
    note: z.string().trim().max(200).nullable().optional(),
    idempotencyKey: z.string().min(6).max(120).optional(),
  })
  .refine((v) => v.from !== v.to, "same_member");

export interface ItineraryItem {
  id: string;
  tripId: string;
  dayNumber: number;
  sortOrder: number;
  type: ItineraryType;
  title: string;
  placeId?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  phone?: string | null;
  priceEstimate?: string | null;
  rating?: number | null;
  notes?: string | null;
  startTime?: string | null;
}

export const itineraryInputSchema = z.object({
  dayNumber: z.number().int().min(1).max(60),
  sortOrder: z.number().int().min(0).optional(),
  type: z.enum(ITINERARY_TYPES),
  title: z.string().trim().min(1).max(120),
  placeId: z.string().max(120).nullable().optional(),
  address: z.string().max(255).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  priceEstimate: z.string().max(60).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  startTime: z.string().max(10).nullable().optional(),
});

export interface TripSummary {
  id: string;
  name: string;
  type: GroupType;
  destination?: string | null;
  currency: string;
  budgetMinor?: number | null;
  totalSpentMinor?: number;
  startDate?: string | null;
  endDate?: string | null;
  memberCount: number;
  mine: Record<string, number>;
  expenseCount: number;
  settlementCount: number;
  isDirect?: boolean;
}

export function isTripSettled(trip: TripSummary): boolean {
  return trip.settlementCount > 0 && Object.values(trip.mine).every((v) => v === 0);
}

export interface TripDetail {
  id: string;
  name: string;
  type: GroupType;
  destination?: string | null;
  currency: string;
  budgetMinor?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  simplify: boolean;
  isDirect?: boolean;
  inviteToken: string;
  createdBy: string;
  myMemberId: string;
  presets?: SplitPreset[];
  members: Member[];
  itinerary: ItineraryItem[];
  expenses: Expense[];
  settlements: Settlement[];
  kittyEntries?: KittyEntry[];
}

export interface InviteInfo {
  tripId: string;
  tripName: string;
  tripType: GroupType;
  alreadyMember: boolean;
  openSeats: { id: string; name: string }[];
}

export type ActivityType =
  | "group_created"
  | "group_deleted"
  | "member_added"
  | "member_joined"
  | "expense_added"
  | "expense_updated"
  | "expense_deleted"
  | "payment_added"
  | "payment_deleted"
  | "itinerary_added"
  | "quick_tab_added"
  | "loan_added"
  | "loan_repaid"
  | "friend_settled";

export interface ActivityData {
  name?: string;
  tripId?: string;
  expenseId?: string;
  paymentId?: string;
  loanId?: string;
  quickTabId?: string;
  friendKey?: string;
  category?: string;
  note?: string | null;
  userId?: string | null;
  hiddenFromUserId?: string | null;
  description?: string;
  nets?: Record<string, number>;
  amount?: number;
  currency?: string;
  fromName?: string;
  fromUserId?: string | null;
  toName?: string;
  toUserId?: string | null;
}

export interface ActivityItem {
  id: string;
  tripId: string;
  tripName: string;
  isDirect?: boolean;
  tripDeleted?: boolean;
  canRevert?: boolean;
  actorId: string;
  actorName: string;
  type: ActivityType;
  data: ActivityData;
  createdAt: number;
}

export interface PlaceSuggestion {
  placeId: string;
  name: string;
  category: DiscoveryCategory;
  photoUrl: string | null;
  rating: number;
  reviewCount: number;
  priceLabel: string;
  pros: string[];
  cons: string[];
  phone: string | null;
  mapsUrl: string;
  lat: number;
  lng: number;
  address: string;
  vegFriendly?: boolean;
}

export interface OcrReceiptItem {
  id?: string;
  name: string;
  qty?: number;
  quantity?: number;
  unitPriceMinor?: number;
  priceMinor: number;
}

export interface OcrReceiptResult {
  merchant: string;
  address?: string;
  phone?: string;
  invoiceNo?: string;
  tableNo?: string;
  customerName?: string;
  paymentMode?: string;
  gstin?: string;
  date: string;
  time?: string;
  currency: string;
  items: OcrReceiptItem[];
  subtotalMinor?: number;
  taxBreakdown?: OcrReceiptTaxLine[];
  taxMinor: number;
  tipMinor?: number;
  discountMinor?: number;
  totalMinor: number;
  confidence?: "high" | "medium" | "low";
  extractionSource?: "gemini" | "tesseract" | "regex";
}

export type AiCard =
  | { kind: "places"; items: PlaceSuggestion[] }
  | { kind: "itinerary"; days: { dayNumber: number; items: Omit<ItineraryItem, "id" | "tripId">[] }[] }
  | { kind: "expense"; draft: { description: string; amount: number; currency: string; category: Category } };

export interface AiChatResponse {
  reply: string;
  cards: AiCard[];
}

// ---------------------------------------------------------------------------
// Phase 4 — Sprint 1: Friend Money Layer, Pay Links, Nudges, Udhaar & Today
// ---------------------------------------------------------------------------

export const NUDGE_SCENARIOS = ["friendly_ask", "gentle_second", "final_headsup", "thank_you"] as const;
export type NudgeScenario = (typeof NUDGE_SCENARIOS)[number];

export const NUDGE_TONES = ["friendly", "funny", "formal"] as const;
export type NudgeTone = (typeof NUDGE_TONES)[number];

export const NUDGE_LANGS = ["en", "hi", "hinglish"] as const;
export type NudgeLang = (typeof NUDGE_LANGS)[number];

export const nudgeLogInputSchema = z.object({
  friendKey: z.string().min(1).max(160),
  scenario: z.enum(NUDGE_SCENARIOS),
  tone: z.enum(NUDGE_TONES),
  lang: z.enum(NUDGE_LANGS),
  channel: z.enum(["whatsapp", "copy", "remind_later"]),
  currency: currencySchema.optional(),
  amount: minorAmountSchema.optional(),
  remindLaterHours: z.number().int().min(1).max(720).optional(),
});
export type NudgeLogInput = z.infer<typeof nudgeLogInputSchema>;

export const PUBLIC_LINK_KINDS = ["pay", "loan", "claim", "collection"] as const;
export type PublicLinkKind = (typeof PUBLIC_LINK_KINDS)[number];

export const createPayLinkInputSchema = z.object({
  friendKey: z.string().min(1).max(160),
  currency: currencySchema,
  amount: minorAmountSchema.optional(),
  expiresInDays: z.number().int().min(1).max(90).optional(),
});
export type CreatePayLinkInput = z.infer<typeof createPayLinkInputSchema>;

export const payClaimInputSchema = z.object({
  amount: minorAmountSchema,
  method: z.enum(PAYMENT_METHODS).default("upi"),
  reference: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
  payerName: z.string().trim().min(1).max(80).optional(),
  proofKey: z.string().min(1).max(200).nullable().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type PayClaimInput = z.infer<typeof payClaimInputSchema>;

export const PAY_CLAIM_STATUSES = ["pending", "confirmed", "rejected"] as const;
export type PayClaimStatus = (typeof PAY_CLAIM_STATUSES)[number];

export interface PayClaim {
  id: string;
  fromUserId: string | null;
  fromName: string;
  toUserId: string;
  friendKey: string;
  currency: string;
  amount: number;
  method: PaymentMethod;
  claimType?: "pay" | "chillar_maaf";
  reference: string | null;
  note: string | null;
  proofKey?: string | null;
  status: PayClaimStatus;
  createdAt: number;
  resolvedAt: number | null;
}

export interface FriendGroupBreakdown {
  tripId: string;
  tripName: string;
  currency: string;
  /** Positive means friend owes viewer; negative means viewer owes friend. */
  netMinor: number;
  myMemberId: string;
  friendMemberId: string;
}

export interface FriendLoanBreakdown {
  loanId: string;
  currency: string;
  /** Positive means friend owes viewer; negative means viewer owes friend. */
  netMinor: number;
  note: string | null;
  dueDate: string | null;
  confirmed: boolean;
  status: LoanStatus;
}

export const FRIEND_REQUEST_STATUSES = ["pending", "accepted", "declined", "cancelled"] as const;
export type FriendRequestStatus = (typeof FRIEND_REQUEST_STATUSES)[number];

export type FriendConnectionStatus =
  | "connected"
  | "pending_outgoing"
  | "pending_incoming"
  | "declined"
  | "unlinked";

export interface FriendLedgerItem {
  friendKey: string;
  name: string;
  email: string | null;
  phone?: string | null;
  userId: string | null;
  avatar: string | null;
  upiId: string | null;
  /** Net per currency across groups + confirmed Udhaar loans. +ve = they owe you, -ve = you owe them. */
  nets: Record<string, number>;
  groupCount: number;
  confirmedLoanCount: number;
  unconfirmedLoanCount: number;
  lastNudgeAt: number | null;
  pendingClaimsCount: number;
  connectionStatus?: FriendConnectionStatus;
  requestId?: string | null;
  inviteUrl?: string | null;
}

export interface FriendDetail extends FriendLedgerItem {
  groups: FriendGroupBreakdown[];
  loans: FriendLoanBreakdown[];
  pendingClaims: PayClaim[];
  activePayLinkToken?: string | null;
}

export const LOAN_DIRECTIONS = ["lent", "borrowed"] as const;
export type LoanDirection = (typeof LOAN_DIRECTIONS)[number];

export const LOAN_STATUSES = ["pending_confirm", "active", "settled", "forgiven", "rejected", "deleted"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export const loanInputSchema = z.object({
  direction: z.enum(LOAN_DIRECTIONS),
  counterpartyUserId: z.string().min(1).max(60).nullable().optional(),
  counterpartyName: z.string().trim().min(1).max(80),
  counterpartyEmail: z.string().trim().email().max(160).nullable().optional(),
  currency: currencySchema,
  principal: minorAmountSchema,
  note: z.string().trim().max(240).nullable().optional(),
  date: isoDateSchema,
  dueDate: isoDateSchema.nullable().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type LoanInput = z.infer<typeof loanInputSchema>;

export const loanUpdateSchema = z.object({
  note: z.string().trim().max(240).nullable().optional(),
  dueDate: isoDateSchema.nullable().optional(),
  principal: minorAmountSchema.optional(),
});
export type LoanUpdateInput = z.infer<typeof loanUpdateSchema>;

export const repaymentInputSchema = z.object({
  amount: minorAmountSchema,
  date: isoDateSchema,
  method: z.enum(PAYMENT_METHODS).default("upi"),
  reference: z.string().trim().max(80).nullable().optional(),
  proofKey: z.string().max(255).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type RepaymentInput = z.infer<typeof repaymentInputSchema>;

export interface LoanRepayment {
  id: string;
  loanId: string;
  amount: number;
  date: string;
  method: PaymentMethod;
  reference?: string | null;
  proofKey?: string | null;
  note: string | null;
  enteredBy: string;
  status: "confirmed" | "pending" | "rejected";
  createdAt: number;
  resolvedAt: number | null;
}

export interface LoanEvent {
  id: string;
  loanId: string;
  actorId: string;
  actorName: string;
  type: string;
  data: Record<string, unknown>;
  createdAt: number;
}

export interface Loan {
  id: string;
  lenderUserId: string | null;
  borrowerUserId: string | null;
  lenderName: string;
  borrowerName: string;
  lenderEmail: string | null;
  borrowerEmail: string | null;
  createdBy: string;
  currency: string;
  principal: number;
  repaidMinor: number;
  pendingRepaidMinor: number;
  forgivenMinor: number;
  remainingMinor: number;
  tag?: string | null;
  note: string | null;
  date: string;
  dueDate: string | null;
  confirmedByCounterparty: boolean;
  status: LoanStatus;
  deleteRequestedBy?: string | null;
  deleteRequestedAt?: number | null;
  canConfirmDelete?: boolean;
  confirmLinkUrl?: string | null;
  viewerRole: "lender" | "borrower";
  canConfirm: boolean;
  canUndoDelete?: boolean;
  repayments: LoanRepayment[];
  events: LoanEvent[];
  createdAt: number;
  updatedAt: number;
}

export interface PublicPayDetail {
  kind: "pay";
  status: "active" | "expired" | "revoked";
  payeeName: string;
  payeeUpiId: string | null;
  payeePaymentRail?: PaymentRail | null;
  payeeQrUrl?: string | null;
  payerName: string;
  currency: string;
  amountDueMinor: number;
  breakdown: { label: string; amountMinor: number }[];
  pendingClaims: { id: string; amount: number; method: PaymentMethod; reference: string | null; createdAt: number }[];
  expiresAt: number;
}

export interface PublicLoanDetail {
  kind: "loan";
  status: "active" | "expired" | "revoked";
  loanId: string;
  lenderName: string;
  borrowerName: string;
  currency: string;
  principal: number;
  remainingMinor: number;
  tag?: string | null;
  note: string | null;
  date: string;
  dueDate: string | null;
  confirmedByCounterparty: boolean;
  loanStatus: LoanStatus;
  expiresAt: number;
}

export interface PublicLinkSummary {
  tokenId: string;
  kind: PublicLinkKind;
  targetType: string;
  targetId: string;
  label: string;
  shareUrl?: string | null;
  expiresAt: number;
  revokedAt: number | null;
  createdAt: number;
  lastAccessedAt: number | null;
}

export type TodayItemKind =
  | "friend_request_received"
  | "pay_claim_confirm"
  | "chillar_maaf_confirm"
  | "collection_claim_confirm"
  | "loan_confirm_needed"
  | "loan_delete_confirm_needed"
  | "repayment_confirm_needed"
  | "recurring_due"
  | "loan_due_soon"
  | "nudge_ready"
  | "you_owe_friend"
  | "nudge_reminder";

export interface TodayItem {
  id: string;
  kind: TodayItemKind;
  priority: number;
  title: string;
  subtitle: string;
  currency?: string;
  amountMinor?: number;
  friendKey?: string;
  requestId?: string;
  loanId?: string;
  claimId?: string;
  collectionId?: string;
  repaymentId?: string;
  recurringId?: string;
  tripId?: string;
  dueDate?: string;
  proofKey?: string | null;
}

// ---------------------------------------------------------------------------
// Phase 5 — Chai Tab, Recurring + Baari Turns, Kitty/Gullak, Presets, Wrap-up
// ---------------------------------------------------------------------------

export const quickTabInputSchema = z.object({
  direction: z.enum(["they_owe", "i_owe"]),
  counterpartyUserId: z.string().min(1).max(60).nullable().optional(),
  counterpartyName: z.string().trim().min(1).max(80),
  counterpartyEmail: z.string().trim().email().max(160).nullable().optional(),
  currency: currencySchema,
  amount: minorAmountSchema,
  tag: z.enum(QUICK_TAB_TAGS).default("chai"),
  note: z.string().trim().max(120).nullable().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type QuickTabInput = z.infer<typeof quickTabInputSchema>;

export const recurringBillInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  category: z.enum(CATEGORIES).default("utilities"),
  currency: currencySchema,
  amount: minorAmountSchema.nullable().optional(),
  isVariable: z.boolean().default(false),
  cadence: z.enum(["weekly", "monthly"]),
  dayOfPeriod: z.number().int().min(0).max(31).default(1),
  paidByMember: z.string().min(1).max(60),
  memberIds: z.array(z.string().min(1).max(60)).min(1),
  nextDueDate: isoDateSchema,
});
export type RecurringBillInput = z.infer<typeof recurringBillInputSchema>;

export interface RecurringBill {
  id: string;
  tripId: string;
  title: string;
  category: Category;
  currency: string;
  amount: number | null;
  isVariable: boolean;
  cadence: "weekly" | "monthly";
  dayOfPeriod: number;
  paidByMember: string;
  memberIds: string[];
  nextDueDate: string;
  lastPostedDate: string | null;
  paused: boolean;
  createdAt: number;
}

export const turnTrackerInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  memberIds: z.array(z.string().min(1).max(60)).min(2),
});
export type TurnTrackerInput = z.infer<typeof turnTrackerInputSchema>;

export interface TurnTracker {
  id: string;
  tripId: string;
  title: string;
  memberIds: string[];
  currentIndex: number;
  currentMemberId: string;
  lastDoneAt: number | null;
  lastDoneBy: string | null;
  createdAt: number;
}

export const kittyEntryInputSchema = z.object({
  memberId: z.string().min(1).max(60),
  holderMemberId: z.string().min(1).max(60),
  currency: currencySchema,
  amount: minorAmountSchema,
  kind: z.enum(["deposit", "refund"]).default("deposit"),
  note: z.string().trim().max(160).nullable().optional(),
  date: isoDateSchema,
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type KittyEntryInput = z.infer<typeof kittyEntryInputSchema>;

export interface KittyEntry {
  id: string;
  tripId: string;
  memberId: string;
  holderMemberId: string;
  currency: string;
  amount: number;
  kind: "deposit" | "refund";
  note: string | null;
  date: string;
  createdAt: number;
}

export interface KittySummary {
  holderMemberId: string | null;
  totalsByCurrency: Record<
    string,
    { deposited: number; spent: number; refunded: number; remaining: number }
  >;
  entries: KittyEntry[];
}

export interface WrapupTransferItem {
  fromMemberId: string;
  fromName: string;
  toMemberId: string;
  toName: string;
  currency: string;
  amount: number;
  payLinkUrl?: string | null;
}

export interface WrapupSummary {
  tripId: string;
  tripName: string;
  totalSpentByCurrency: Record<string, number>;
  transfers: WrapupTransferItem[];
  shareText: string;
}

// ---------------------------------------------------------------------------
// Final Product Spec Additions: Contacts, Comments, Claim Links, Collections, Flat Mode, My Spend
// ---------------------------------------------------------------------------

export const contactInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(160).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  message: z.string().trim().max(240).nullable().optional(),
  sendInvite: z.boolean().optional(),
});
export type ContactInput = z.infer<typeof contactInputSchema>;

export interface UserContact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  friendKey: string;
  createdAt: number;
  requestId?: string | null;
  connectionStatus?: FriendConnectionStatus;
  inviteUrl?: string | null;
  emailSent?: boolean;
}

export const friendInviteRespondSchema = z.object({
  action: z.enum(["accept", "decline"]),
});
export type FriendInviteRespondInput = z.infer<typeof friendInviteRespondSchema>;

export interface FriendRequestItem {
  id: string;
  direction: "incoming" | "outgoing";
  status: FriendRequestStatus;
  otherUserId: string | null;
  otherName: string;
  otherEmail: string | null;
  otherPhone: string | null;
  otherAvatar: string | null;
  friendKey: string;
  message: string | null;
  inviteUrl: string | null;
  emailSent?: boolean;
  createdAt: number;
  updatedAt: number;
  respondedAt: number | null;
  lastRemindedAt: number | null;
}

export interface FriendRequestsFeed {
  incoming: FriendRequestItem[];
  outgoing: FriendRequestItem[];
}

export interface PublicFriendInviteDetail {
  kind: "friend_invite";
  requestId: string;
  status: FriendRequestStatus;
  senderName: string;
  senderAvatar: string | null;
  recipientName: string;
  recipientEmailHint: string | null;
  hasEmail: boolean;
  message: string | null;
  senderFriendKey: string | null;
  isSelf?: boolean;
  canRespond?: boolean;
  createdAt: number;
  respondedAt: number | null;
}

export const commentInputSchema = z.object({
  body: z.string().trim().min(1).max(500),
});

export interface ExpenseComment {
  id: string;
  expenseId: string;
  authorUserId: string;
  authorName: string;
  body: string;
  createdAt: number;
}

export const COLLECTION_MODES = ["per_head", "target_split", "open"] as const;
export type CollectionMode = (typeof COLLECTION_MODES)[number];

export const COLLECTION_OCCASIONS = [
  "birthday",
  "gift",
  "farewell",
  "trip",
  "fest",
  "shagun",
  "flat",
  "other",
] as const;
export type CollectionOccasion = (typeof COLLECTION_OCCASIONS)[number];

export const REMINDER_TONES = ["polite", "funny", "firm"] as const;
export type ReminderTone = (typeof REMINDER_TONES)[number];

export const LEFTOVER_STRATEGIES = ["refund_equal", "carry_over", "ask_more"] as const;
export type LeftoverStrategy = (typeof LEFTOVER_STRATEGIES)[number];

export type CollectionRole = "organiser" | "treasurer" | "contributor";

export const collectionInviteeInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email().max(120).nullable().optional(),
});
export type CollectionInviteeInput = z.infer<typeof collectionInviteeInputSchema>;

export const createCollectionInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(300).nullable().optional(),
  occasion: z.enum(COLLECTION_OCCASIONS).default("other"),
  emoji: z.string().trim().max(12).nullable().optional(),
  mode: z.enum(COLLECTION_MODES).default("per_head"),
  currency: currencySchema,
  targetAmount: minorAmountSchema.nullable().optional(),
  perHeadAmount: minorAmountSchema.nullable().optional(),
  startDate: isoDateSchema.nullable().optional(),
  deadline: isoDateSchema.nullable().optional(),
  surprise: z.boolean().optional(),
  tripId: z.string().max(60).nullable().optional(),
  expectedCount: z.number().int().min(1).max(100).optional(),
  invitees: z.array(collectionInviteeInputSchema).max(100).optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type CreateCollectionInput = z.infer<typeof createCollectionInputSchema>;

export const collectionContribInputSchema = z.object({
  contributorName: z.string().trim().min(1).max(80),
  amount: minorAmountSchema,
  quantity: z.number().int().min(1).max(20).optional(),
  method: z.enum(PAYMENT_METHODS).default("upi"),
  reference: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
  receiptKey: z.string().max(255).nullable().optional(),
  inviteeId: z.string().max(60).nullable().optional(),
  isSpend: z.boolean().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type CollectionContribInput = z.infer<typeof collectionContribInputSchema>;

export interface CollectionInvitee {
  id: string;
  collectionId: string;
  name: string;
  phone: string | null;
  email: string | null;
  userId: string | null;
  status: "invited" | "pledged" | "paid";
  pledgeDate: string | null;
  lastRemindedAt: number | null;
  reminderCount: number;
  createdAt: number;
}

export interface CollectionMember {
  id: string;
  collectionId: string;
  userId: string;
  name: string;
  role: "organiser" | "treasurer";
  createdAt: number;
}

export interface CollectionContribution {
  id: string;
  collectionId: string;
  contributorUserId: string | null;
  contributorName: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  receiptKey?: string | null;
  inviteeId?: string | null;
  isSpend: boolean;
  status: "confirmed" | "pending" | "rejected";
  createdAt: number;
  resolvedAt: number | null;
  deletedAt?: number | null;
}

export interface Collection {
  id: string;
  tripId: string | null;
  tripName?: string | null;
  ownerId: string;
  ownerName: string;
  ownerUpiId: string | null;
  ownerPaymentRail?: PaymentRail | null;
  canManage?: boolean;
  role?: CollectionRole;
  viewerPaidMinor?: number;
  title: string;
  description: string | null;
  occasion: CollectionOccasion;
  emoji: string;
  surprise: boolean;
  mode: CollectionMode;
  currency: string;
  targetAmount: number | null;
  perHeadAmount: number | null;
  startDate: string | null;
  deadline: string | null;
  status: "open" | "closed";
  collectedMinor: number;
  pendingMinor: number;
  spentMinor: number;
  potMinor?: number;
  overSpentMinor?: number;
  publicTokenUrl?: string | null;
  contributions: CollectionContribution[];
  invitees: CollectionInvitee[];
  members?: CollectionMember[];
  createdAt: number;
  closedAt: number | null;
  reopenUntil?: number | null;
  deletedAt?: number | null;
}

export interface PublicCollectionEntry {
  id: string;
  contributorName: string;
  amount: number;
  method: PaymentMethod;
  note: string | null;
  isSpend: boolean;
  status: "confirmed" | "pending" | "rejected";
  createdAt: number;
}

export interface PublicCollectionDetail {
  kind: "collection";
  status: "active" | "expired" | "revoked";
  collectionStatus: "open" | "closed";
  collectionId: string;
  title: string;
  description: string | null;
  occasion?: CollectionOccasion;
  emoji?: string;
  surprise?: boolean;
  organiserName: string;
  organiserUpiId: string | null;
  organiserPaymentRail?: PaymentRail | null;
  organiserQrUrl?: string | null;
  mode: CollectionMode;
  currency: string;
  targetAmount: number | null;
  perHeadAmount: number | null;
  collectedMinor: number;
  pendingMinor: number;
  spentMinor: number;
  remainingMinor: number;
  contributorCount: number;
  startDate: string | null;
  deadline: string | null;
  tripId: string | null;
  tripName: string | null;
  viewerLoggedIn?: boolean;
  viewerName?: string | null;
  viewerCanAccessCollection?: boolean;
  entries: PublicCollectionEntry[];
  expiresAt: number;
}

export interface SyncEventPayload {
  kind: "collection" | "trip" | "friend" | "notification" | "today";
  resourceId?: string;
  action: string;
  ts: number;
}

export const createClaimLinkInputSchema = z.object({
  tripId: z.string().min(1).max(60),
  merchant: z.string().trim().min(1).max(120),
  date: isoDateSchema,
  currency: currencySchema,
  receiptKey: z.string().max(255).nullable().optional(),
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        name: z.string().min(1).max(120),
        qty: z.number().optional(),
        priceMinor: minorAmountSchema,
      }),
    )
    .min(1),
  taxMinor: z.number().int().min(0).default(0),
  tipMinor: z.number().int().min(0).default(0),
  discountMinor: z.number().int().min(0).default(0),
});
export type CreateClaimLinkInput = z.infer<typeof createClaimLinkInputSchema>;

export const dishClaimSelectInputSchema = z.object({
  claimantKey: z.string().min(1).max(80),
  claimantName: z.string().trim().min(1).max(80),
  itemIds: z.array(z.string().min(1).max(40)),
});
export type DishClaimSelectInput = z.infer<typeof dishClaimSelectInputSchema>;

export interface DishClaimSelection {
  claimantKey: string;
  claimantName: string;
  itemIds: string[];
}

export interface DishClaimSession {
  id: string;
  tripId: string;
  merchant: string;
  date: string;
  currency: string;
  items: OcrReceiptItem[];
  taxMinor: number;
  tipMinor: number;
  discountMinor: number;
  selections: DishClaimSelection[];
  locked: boolean;
  appliedExpenseId: string | null;
  claimUrl?: string;
  createdAt: number;
}

export interface PublicClaimDetail {
  kind: "claim";
  status: "active" | "expired" | "revoked";
  sessionId: string;
  tripName: string;
  hostName: string;
  merchant: string;
  date: string;
  currency: string;
  items: OcrReceiptItem[];
  taxMinor: number;
  tipMinor: number;
  discountMinor: number;
  members: { id: string; name: string }[];
  selections: DishClaimSelection[];
  locked: boolean;
  expiresAt: number;
}

export interface MoveOutResult {
  memberId: string;
  memberName: string;
  currency: string;
  proratedRentMinor: number;
  currentLedgerNetMinor: number;
  depositRefundMinor: number;
  /** Positive means member receives money back; negative means member pays to flat. */
  finalNetMinor: number;
}

export const directSplitInputSchema = z.object({
  participants: z
    .array(
      z.object({
        userId: z.string().min(1).max(60).nullable().optional(),
        friendKey: z.string().min(1).max(160).optional(),
        name: z.string().trim().min(1).max(80),
        email: z.string().trim().email().max(160).nullable().optional(),
      }),
    )
    .min(1)
    .max(20),
  currency: currencySchema.optional(),
});
export type DirectSplitInput = z.infer<typeof directSplitInputSchema>;

export interface MySpendCategoryItem {
  category: string;
  amountMinor: number;
  count: number;
  pct: number;
  budgetMinor?: number | null;
  budgetPct?: number | null;
  overBudget?: boolean;
}

export interface MySpendMonthPoint {
  month: string;
  amountMinor: number;
}

export interface MySpendFriendItem {
  friendKey: string;
  name: string;
  amountMinor: number;
  count: number;
}

export interface MySpendSummary {
  month: string;
  previousMonth: string;
  monthlyAllowanceMinor: number | null;
  categoryBudgets?: Record<string, number>;
  currency: string;
  spentThisMonthByCurrency: Record<string, number>;
  spentPreviousMonthByCurrency: Record<string, number>;
  totalSpentAllTimeByCurrency: Record<string, number>;
  transactionCountThisMonth: number;
  byCategoryThisMonth: MySpendCategoryItem[];
  topFriendsThisMonth: MySpendFriendItem[];
  recentMonths: MySpendMonthPoint[];
}

// ---------------------------------------------------------------------------
// People / Friend Detail Upgraded API Contracts
// ---------------------------------------------------------------------------

export type FriendDirection = "owed" | "owe" | "settled";

export interface PeopleBreakdownItem {
  id: string;
  kind: "group" | "udhaar" | "chai";
  title: string;
  subtitle: string | null;
  currency: string;
  /** Positive means friend owes viewer; negative means viewer owes friend. */
  amountMinor: number;
  refId: string;
  linkTo: string;
  dueDate: string | null;
  confirmed: boolean;
  status: string;
  tag: string | null;
  count?: number;
}

export interface PeopleActivityItem {
  id: string;
  type: "expense" | "settlement" | "udhaar" | "chai" | "nudge" | "claim";
  title: string;
  subtitle: string | null;
  currency: string | null;
  /** Signed impact from viewer perspective when applicable; null if informational. */
  amountMinor: number | null;
  createdAt: number;
  refType: "expense" | "settlement" | "loan" | "nudge" | "claim" | "friend_activity";
  refId: string;
  tripId: string | null;
  linkTo: string | null;
  editable: boolean;
  deletable: boolean;
  quickTabId?: string | null;
  quickTabEntryId?: string | null;
  category?: QuickTabCategory | null;
  disputeStatus?: "none" | "disputed" | "resolved" | null;
  disputeReason?: string | null;
  canDispute?: boolean;
  proofKey?: string | null;
  reference?: string | null;
}

export interface PeopleUdhaarItem {
  loanId: string;
  currency: string;
  principal: number;
  netMinor: number;
  repaidMinor: number;
  forgivenMinor: number;
  note: string | null;
  date: string;
  dueDate: string | null;
  confirmed: boolean;
  canConfirm: boolean;
  viewerRole: "lender" | "borrower";
  status: LoanStatus;
  tag: string | null;
}

export interface PeopleBaariSuggestion {
  payerMemberId: string;
  payerIsViewer: boolean;
  payerName: string;
  suggestedAmountMinor: number;
  currency: string;
  tripId: string | null;
  tripName: string | null;
}

export interface PeopleSummary {
  friendKey: string;
  name: string;
  email: string | null;
  phone: string | null;
  userId: string | null;
  avatar: string | null;
  upiId: string | null;
  contactId: string | null;
  nets: Record<string, number>;
  primaryCurrency: string;
  primaryAmountMinor: number;
  direction: FriendDirection;
  groupsCount: number;
  udhaarCount: number;
  chaiCount: number;
  counts: {
    breakdown: number;
    activity: number;
    udhaar: number;
  };
  lastNudgedAt: number | null;
  nudgeCount7d: number;
  nudgeCap7d: number;
  lastSettledDaysAgo: number | null;
  usuallyPaysDays: number | null;
  pinned: boolean;
  muted: boolean;
  note: string | null;
  baariDismissedUntil: number | null;
  autoRemindEveryDays: number | null;
  baari: PeopleBaariSuggestion | null;
  pendingClaims: PayClaim[];
  connectionStatus?: FriendConnectionStatus;
  requestId?: string | null;
  inviteUrl?: string | null;
  permissions: {
    canSettle: boolean;
    canNudge: boolean;
    canRemove: boolean;
    outstandingCount: number;
  };
  quickTabStats?: {
    count: number;
    count30d: number;
    theyOweMinor: number;
    youOweMinor: number;
    netMinor: number;
    currency: string;
  };
}

export const PEOPLE_SETTLE_MODES = ["single", "net_all", "partial", "convert_all"] as const;
export type PeopleSettleMode = (typeof PEOPLE_SETTLE_MODES)[number];

export const peopleSettleInputSchema = z.object({
  mode: z.enum(PEOPLE_SETTLE_MODES),
  currency: currencySchema,
  amountMinor: minorAmountSchema.optional(),
  tripId: z.string().min(1).max(80).optional(),
  method: z.enum(PAYMENT_METHODS).default("upi"),
  reference: z.string().trim().max(80).nullable().optional(),
  proofKey: z.string().max(255).nullable().optional(),
  settleCurrency: currencySchema.optional(),
  fxRates: z.record(z.string().length(3), z.number().positive().max(100_000)).optional(),
  note: z.string().trim().max(140).nullable().optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type PeopleSettleInput = z.infer<typeof peopleSettleInputSchema>;

export interface FxRatesResponse {
  base: string;
  updatedAt: number;
  source: "live" | "cached" | "fallback";
  perUsd: Record<string, number>;
}

export const peopleNudgeInputSchema = z.object({
  tone: z.enum(NUDGE_TONES).default("friendly"),
  scenario: z.enum(NUDGE_SCENARIOS).optional(),
  lang: z.enum(NUDGE_LANGS).default("en"),
  channel: z.enum(["whatsapp", "sms", "copy", "schedule"]).default("whatsapp"),
  currency: currencySchema.optional(),
  amountMinor: minorAmountSchema.optional(),
  autoEveryDays: z.number().int().min(1).max(30).nullable().optional(),
});
export type PeopleNudgeInput = z.infer<typeof peopleNudgeInputSchema>;

export const peoplePatchInputSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().email().max(160).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  pinned: z.boolean().optional(),
  muted: z.boolean().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  baariDismissedUntil: z.number().int().nullable().optional(),
});
export type PeoplePatchInput = z.infer<typeof peoplePatchInputSchema>;

export const peopleBaariApplyInputSchema = z.object({
  currency: currencySchema,
  amountMinor: minorAmountSchema,
  tripId: z.string().min(1).max(80).nullable().optional(),
  note: z.string().trim().max(140).optional(),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type PeopleBaariApplyInput = z.infer<typeof peopleBaariApplyInputSchema>;

// ---------------------------------------------------------------------------
// Quick Tab (Final Spec) Contracts
// ---------------------------------------------------------------------------

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const quickTabCategorySchema = z
  .enum(["chai", "food", "auto", "snacks", "other", "lunch"])
  .transform((v): QuickTabCategory => (v === "lunch" ? "food" : v));

export const quickTabNewFriendSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.preprocess(emptyToNull, z.string().trim().max(30).nullable().optional()),
  email: z.preprocess(emptyToNull, z.string().trim().email().max(160).nullable().optional()),
});

export const quickTabEntryInputSchema = z
  .object({
    entryId: z.string().min(1).max(80).optional(),
    friendId: z.string().trim().min(1).max(180).optional(),
    newFriend: quickTabNewFriendSchema.optional(),
    amountMinor: minorAmountSchema.optional(),
    amount_minor: minorAmountSchema.optional(),
  })
  .transform((val, ctx) => {
    const amountMinor = val.amountMinor ?? val.amount_minor;
    if (amountMinor === undefined || amountMinor <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "invalid_amount" });
      return z.NEVER;
    }
    const hasId = Boolean(val.friendId);
    const hasNew = Boolean(val.newFriend);
    if (hasId === hasNew) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "invalid_friend" });
      return z.NEVER;
    }
    return {
      entryId: val.entryId,
      friendId: val.friendId,
      newFriend: val.newFriend,
      amountMinor,
    };
  });

export const quickTabCreateInputSchema = z.object({
  direction: z.enum(QUICK_TAB_DIRECTIONS),
  category: quickTabCategorySchema.default("chai"),
  currency: currencySchema.default("INR"),
  note: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
  source: z.enum(QUICK_TAB_SOURCES).default("sheet"),
  entries: z.array(quickTabEntryInputSchema).min(1).max(10),
  idempotencyKey: z.string().min(6).max(120).optional(),
});

export const quickTabPreviewInputSchema = z.object({
  direction: z.enum(QUICK_TAB_DIRECTIONS),
  category: quickTabCategorySchema.default("chai"),
  currency: currencySchema.default("INR"),
  entries: z.array(quickTabEntryInputSchema).min(1).max(10),
});

export const quickTabPatchInputSchema = z.object({
  direction: z.enum(QUICK_TAB_DIRECTIONS).optional(),
  category: quickTabCategorySchema.optional(),
  note: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
  entries: z.array(quickTabEntryInputSchema).min(1).max(10).optional(),
});

export const quickTabDisputeInputSchema = z.object({
  reason: z.preprocess(emptyToNull, z.string().trim().max(160).nullable().optional()),
});

export interface QuickTabCreatePayload {
  direction: QuickTabDirection;
  category: QuickTabCategory;
  currency?: string;
  note?: string | null;
  source?: QuickTabSource;
  entries: Array<{
    friendId?: string;
    newFriend?: { name: string; phone?: string | null; email?: string | null };
    amountMinor?: number;
    amount_minor?: number;
  }>;
  idempotencyKey?: string;
}

export interface QuickTabPreviewPayload {
  direction: QuickTabDirection;
  category?: QuickTabCategory;
  currency?: string;
  entries: Array<{
    friendId?: string;
    newFriend?: { name: string; phone?: string | null; email?: string | null };
    amountMinor?: number;
    amount_minor?: number;
  }>;
}

export interface QuickTabPatchPayload {
  direction?: QuickTabDirection;
  category?: QuickTabCategory;
  note?: string | null;
  entries?: Array<{
    entryId?: string;
    friendId?: string;
    newFriend?: { name: string; phone?: string | null; email?: string | null };
    amountMinor?: number;
    amount_minor?: number;
  }>;
}

export interface QuickTabFriendNet {
  friendId: string;
  friendName: string;
  addedMinor: number;
  currentNetMinor: number;
  resultingNetMinor: number;
  currency: string;
  onHisab: boolean;
  phone: string | null;
}

export interface QuickTabPreviewResponse {
  totalMinor: number;
  currency: string;
  direction: QuickTabDirection;
  friends: QuickTabFriendNet[];
}

export interface QuickTabEntryDetail {
  id: string;
  quickTabId: string;
  friendId: string;
  counterpartyUserId: string | null;
  friendName: string;
  amountMinor: number;
  ledgerEntryId: string;
  disputeStatus: "none" | "disputed" | "resolved";
  disputeReason: string | null;
  disputedAt: number | null;
  canDispute: boolean;
  remainingMinor: number;
  settled: boolean;
  createdAt: number;
}

export interface QuickTabRecord {
  id: string;
  ownerId: string;
  isOwner: boolean;
  direction: QuickTabDirection;
  viewerDirection: QuickTabDirection;
  category: QuickTabCategory;
  currency: string;
  note: string | null;
  totalMinor: number;
  source: QuickTabSource | "legacy";
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  canEdit: boolean;
  canDelete: boolean;
  isLegacy?: boolean;
  entries: QuickTabEntryDetail[];
}

export interface QuickTabCreateResponse {
  tab: QuickTabRecord;
  friendNets: QuickTabFriendNet[];
}

export interface QuickTabSuggestions {
  lastDirection: QuickTabDirection;
  lastCategory: QuickTabCategory;
  smartAmountsMinor: number[];
  repeatLast: {
    quickTabId: string;
    direction: QuickTabDirection;
    category: QuickTabCategory;
    currency: string;
    note: string | null;
    createdAt: number;
    entries: Array<{
      friendId: string;
      friendName: string;
      amountMinor: number;
    }>;
  } | null;
  monthlyRecap: {
    month: string;
    currency: string;
    topCategory: QuickTabCategory;
    topCategoryTotalMinor: number;
    totalMinor: number;
    count: number;
    byCategory: Record<QuickTabCategory, number>;
  } | null;
  settlePrompt: {
    friendId: string;
    friendName: string;
    count30d: number;
    netMinor: number;
    currency: string;
  } | null;
  groupPrompt: {
    friendIds: string[];
    friendNames: string[];
    coCount30d: number;
  } | null;
}

export const ALL_SPEND_CATEGORIES = [...CATEGORIES, "chai", "snacks", "other"] as const;

export const smsBatchImportItemSchema = z.object({
  description: z.string().trim().min(1).max(120),
  amountMinor: minorAmountSchema,
  currency: currencySchema,
  category: z.enum(CATEGORIES),
  date: isoDateSchema,
  reference: z.string().trim().max(80).nullable().optional(),
  targetType: z.enum(["group", "direct"]),
  tripId: z.string().min(1).max(80).optional(),
  friendKey: z.string().min(1).max(180).optional(),
  friendName: z.string().trim().min(1).max(80).optional(),
  splitEqually: z.boolean().default(true),
});
export type SmsBatchImportItem = z.infer<typeof smsBatchImportItemSchema>;

export const smsBatchImportInputSchema = z.object({
  items: z.array(smsBatchImportItemSchema).min(1).max(30),
  idempotencyKey: z.string().min(6).max(120).optional(),
});
export type SmsBatchImportInput = z.infer<typeof smsBatchImportInputSchema>;

export interface SmsBatchImportResult {
  importedCount: number;
  createdTripIds: string[];
  expenseIds: string[];
}

export interface ActivityPagedResponse {
  items: ActivityItem[];
  nextCursor: number | null;
}





