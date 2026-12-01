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

export const SPLIT_MODES = ["equal", "exact", "percent", "shares"] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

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
  notifyGroup: boolean;
  notifyExpense: boolean;
  notifyPayment: boolean;
}

export interface AppConfig {
  googleClientId: string | null;
  appleClientId: string | null;
  emailLogin: boolean;
  passwordLogin: boolean;
  turnstileSiteKey: string | null;
}

export interface Member {
  id: string;
  name: string;
  email: string | null;
  userId: string | null;
  avatar?: string | null;
  upiId?: string | null;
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
  shares: Share[];
}

export type ExpenseInput = Omit<Expense, "id" | "tripId">;

export const expenseInputSchema = z.object({
  description: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES),
  currency: currencySchema,
  amount: minorAmountSchema,
  date: isoDateSchema,
  splitMode: z.enum(SPLIT_MODES),
  splitInputs: z.record(z.string(), z.number().min(0).max(1_000_000)).nullable().optional(),
  receiptKey: z.string().max(255).nullable().optional(),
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
  note: string | null;
}

export type SettlementInput = Omit<Settlement, "id" | "tripId">;

export const settlementInputSchema = z
  .object({
    currency: currencySchema,
    from: z.string().min(1).max(40),
    to: z.string().min(1).max(40),
    amount: minorAmountSchema,
    date: isoDateSchema,
    method: z.enum(PAYMENT_METHODS),
    note: z.string().trim().max(200).nullable().optional(),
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
  inviteToken: string;
  createdBy: string;
  myMemberId: string;
  members: Member[];
  itinerary: ItineraryItem[];
  expenses: Expense[];
  settlements: Settlement[];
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
  | "itinerary_added";

export interface ActivityData {
  name?: string;
  tripId?: string;
  expenseId?: string;
  paymentId?: string;
  userId?: string | null;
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
  invoiceNo?: string;
  tableNo?: string;
  paymentMode?: string;
  gstin?: string;
  date: string;
  currency: string;
  items: OcrReceiptItem[];
  subtotalMinor?: number;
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
