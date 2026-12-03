import {
  QUICK_TAB_CATEGORIES,
  quickTabCreateInputSchema,
  quickTabDisputeInputSchema,
  quickTabPatchInputSchema,
  quickTabPreviewInputSchema,
  type QuickTabCategory,
  type QuickTabCreateResponse,
  type QuickTabDirection,
  type QuickTabEntryDetail,
  type QuickTabFriendNet,
  type QuickTabPreviewResponse,
  type QuickTabRecord,
  type QuickTabSource,
  type QuickTabSuggestions,
} from "@hisab/contracts";
import {
  MAX_AMOUNT_MINOR,
  canonicalFriendKey,
  computeLoanMetrics,
  formatMoney,
  minorDigits,
} from "@hisab/core";
import {
  friendActivity,
  getDb,
  loanEvents,
  loanRepayments,
  loans,
  payClaims,
  quickTabEntries,
  quickTabs,
  settlements,
  tripMembers,
  userContacts,
  users,
} from "@hisab/db";
import { notifyUsersDirect } from "@hisab/notify-svc";
import {
  ApiError,
  cacheIncr,
  newId,
  publishSyncEvent,
  readBody,
  requireUserId,
  type ServiceEnv,
} from "@hisab/service-kit";
import { and, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import type { Hono } from "hono";
import { DAY_MS, loadViewerFriendContext, runWithIdempotency } from "./friendMoney";

const HOUR_MS = 3_600_000;
const DISPUTE_WINDOW_MS = 48 * HOUR_MS;
const UNDO_WINDOW_MS = 24 * HOUR_MS;
const RATE_LIMIT_PER_MIN = 30;

const QUICK_CATEGORY_LABELS: Record<QuickTabCategory, string> = {
  chai: "Chai",
  food: "Food",
  auto: "Auto",
  snacks: "Snacks",
  other: "Other",
};

const LEGACY_QUICK_TAG_SET = new Set(["chai", "food", "auto", "snacks", "lunch", "other"]);

export function normalizeQuickCategory(tag: string | null | undefined): QuickTabCategory {
  if (!tag) return "chai";
  if (tag === "lunch" || tag === "food") return "food";
  if (tag === "chai" || tag === "auto" || tag === "snacks" || tag === "other") return tag;
  return "other";
}

export function sanitizeQuickText(raw: string | null | undefined, maxLen = 120): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

function defaultSmartAmountsForCurrency(currency: string): number[] {
  const digits = minorDigits(currency);
  const scale = 10 ** digits;
  if (currency === "INR" || currency === "NPR" || currency === "PKR") {
    return [20 * scale, 40 * scale, 60 * scale, 100 * scale];
  }
  return [5 * scale, 10 * scale, 20 * scale, 50 * scale];
}

interface ResolvedFriendTarget {
  friendId: string;
  counterpartyUserId: string | null;
  contactId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  currentNets: Record<string, number>;
  newContactToInsert?: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
  };
}

interface ValidatedEntryInput {
  entryId?: string;
  friendId?: string;
  newFriend?: { name: string; phone?: string | null; email?: string | null };
  amountMinor: number;
}

async function resolveEntriesForOwner(
  userId: string,
  inputs: ValidatedEntryInput[],
): Promise<{
  ctx: Awaited<ReturnType<typeof loadViewerFriendContext>>;
  resolved: Array<ResolvedFriendTarget & { amountMinor: number; entryId?: string }>;
}> {
  const db = await getDb();
  const [ctx, contacts] = await Promise.all([
    loadViewerFriendContext(userId),
    db
      .select()
      .from(userContacts)
      .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt))),
  ]);

  const byFriendKey = new Map<string, ResolvedFriendTarget>();
  const byUserId = new Map<string, ResolvedFriendTarget>();
  const byContactId = new Map<string, ResolvedFriendTarget>();
  const byEmail = new Map<string, ResolvedFriendTarget>();

  const contactByKey = new Map<string, typeof contacts[number]>();
  const contactEmails = contacts.map((c) => c.email?.toLowerCase()).filter((e): e is string => Boolean(e));
  const emailToUid = new Map<string, string>();
  if (contactEmails.length > 0) {
    const matched = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(inArray(users.email, contactEmails));
    for (const u of matched) emailToUid.set(u.email.toLowerCase(), u.id);
  }
  for (const c of contacts) {
    const uid = c.email ? emailToUid.get(c.email.toLowerCase()) ?? null : null;
    const key = canonicalFriendKey({ userId: uid, email: c.email, name: c.name }, emailToUid);
    contactByKey.set(key, c);
    byContactId.set(c.id, {
      friendId: key,
      counterpartyUserId: uid,
      contactId: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      currentNets: {},
    });
  }

  for (const f of ctx.aggregated) {
    const contact = contactByKey.get(f.friendKey);
    const target: ResolvedFriendTarget = {
      friendId: f.friendKey,
      counterpartyUserId: f.userId,
      contactId: contact?.id ?? null,
      name: contact?.name || f.name,
      email: contact?.email ?? f.email,
      phone: contact?.phone ?? null,
      currentNets: f.nets,
    };
    byFriendKey.set(f.friendKey, target);
    if (f.userId) byUserId.set(f.userId, target);
    if (target.email) byEmail.set(target.email.toLowerCase(), target);
    if (contact) byContactId.set(contact.id, target);
  }

  // Ensure contacts not yet present in ctx.aggregated (settled/no history) are still indexed
  for (const [cid, target] of byContactId.entries()) {
    const existing = byFriendKey.get(target.friendId);
    if (existing) {
      byContactId.set(cid, existing);
    } else {
      byFriendKey.set(target.friendId, target);
      if (target.counterpartyUserId) byUserId.set(target.counterpartyUserId, target);
      if (target.email) byEmail.set(target.email.toLowerCase(), target);
    }
  }

  // Gather any newFriend emails to resolve registered users cleanly
  const newEmails = inputs
    .map((e) => e.newFriend?.email?.trim().toLowerCase())
    .filter((em): em is string => Boolean(em));
  const newEmailUserMap = new Map<string, { id: string; name: string; email: string }>();
  if (newEmails.length > 0) {
    const matched = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(inArray(users.email, [...new Set(newEmails)]));
    for (const u of matched) newEmailUserMap.set(u.email.toLowerCase(), u);
  }

  const mergedByFriendKey = new Map<string, ResolvedFriendTarget & { amountMinor: number; entryId?: string }>();

  for (const item of inputs) {
    let target: ResolvedFriendTarget | undefined;

    if (item.friendId) {
      const fid = item.friendId.trim();
      if (fid === userId || fid === `u:${userId}`) {
        throw new ApiError(400, "cannot_tab_self");
      }
      target = byFriendKey.get(fid) ?? byContactId.get(fid) ?? byUserId.get(fid);
      if (!target) {
        throw new ApiError(403, "forbidden_friend");
      }
    } else if (item.newFriend) {
      const cleanName = sanitizeQuickText(item.newFriend.name, 80);
      if (!cleanName) throw new ApiError(400, "invalid_input");
      const cleanEmail = item.newFriend.email ? item.newFriend.email.trim().toLowerCase() : null;
      const cleanPhone = sanitizeQuickText(item.newFriend.phone, 30);

      if (cleanEmail && cleanEmail === ctx.viewer.email.toLowerCase()) {
        throw new ApiError(400, "cannot_tab_self");
      }

      const matchedUser = cleanEmail ? newEmailUserMap.get(cleanEmail) : undefined;
      if (matchedUser?.id === userId) {
        throw new ApiError(400, "cannot_tab_self");
      }

      const key = canonicalFriendKey({
        userId: matchedUser?.id ?? null,
        email: cleanEmail,
        name: cleanName,
      });

      const existing = byFriendKey.get(key) ?? (cleanEmail ? byEmail.get(cleanEmail) : undefined);
      if (existing) {
        target = existing;
      } else {
        const contactId = newId();
        target = {
          friendId: key,
          counterpartyUserId: matchedUser?.id ?? null,
          contactId,
          name: matchedUser?.name ?? cleanName,
          email: matchedUser?.email ?? cleanEmail,
          phone: cleanPhone,
          currentNets: {},
          newContactToInsert: {
            id: contactId,
            name: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
          },
        };
        byFriendKey.set(key, target);
      }
    }

    if (!target) throw new ApiError(400, "invalid_friend");

    const prev = mergedByFriendKey.get(target.friendId);
    if (prev) {
      const nextAmt = prev.amountMinor + item.amountMinor;
      if (nextAmt > MAX_AMOUNT_MINOR) throw new ApiError(400, "invalid_amount");
      prev.amountMinor = nextAmt;
      if (!prev.entryId && item.entryId) prev.entryId = item.entryId;
    } else {
      mergedByFriendKey.set(target.friendId, {
        ...target,
        amountMinor: item.amountMinor,
        entryId: item.entryId,
      });
    }
  }

  return { ctx, resolved: [...mergedByFriendKey.values()] };
}

function directionSign(dir: QuickTabDirection): 1 | -1 {
  return dir === "i_paid" ? 1 : -1;
}

function buildQuickTabRecordFromRows(params: {
  viewerUserId: string;
  tab: typeof quickTabs.$inferSelect;
  entries: Array<typeof quickTabEntries.$inferSelect>;
  loanById: Map<string, typeof loans.$inferSelect>;
  repaidByLoan: Map<string, number>;
}): QuickTabRecord {
  const { viewerUserId, tab, entries, loanById, repaidByLoan } = params;
  const now = Date.now();
  const isOwner = tab.ownerId === viewerUserId;
  const visibleEntries = entries.filter((e) => (isOwner ? true : e.counterpartyUserId === viewerUserId));
  const viewerDirection: QuickTabDirection = isOwner
    ? (tab.direction as QuickTabDirection)
    : tab.direction === "i_paid"
      ? "they_paid"
      : "i_paid";

  const mappedEntries: QuickTabEntryDetail[] = visibleEntries.map((e) => {
    const loan = loanById.get(e.ledgerEntryId);
    const repaidMinor = repaidByLoan.get(e.ledgerEntryId) ?? 0;
    const forgivenMinor = loan?.forgivenMinor ?? 0;
    const metrics = computeLoanMetrics({
      principal: loan?.principal ?? e.amountMinor,
      repaidMinor,
      forgivenMinor,
    });
    const canDispute =
      !isOwner &&
      e.counterpartyUserId === viewerUserId &&
      e.deletedAt === null &&
      e.disputeStatus === "none" &&
      now - e.createdAt <= DISPUTE_WINDOW_MS;

    return {
      id: e.id,
      quickTabId: e.quickTabId,
      friendId: e.friendId,
      counterpartyUserId: e.counterpartyUserId,
      friendName: e.friendNameSnapshot,
      amountMinor: e.amountMinor,
      ledgerEntryId: e.ledgerEntryId,
      disputeStatus: (e.disputeStatus as QuickTabEntryDetail["disputeStatus"]) ?? "none",
      disputeReason: e.disputeReason ?? null,
      disputedAt: e.disputedAt ?? null,
      canDispute,
      remainingMinor: metrics.remainingMinor,
      settled: metrics.settled,
      createdAt: e.createdAt,
    };
  });

  const anySettled = mappedEntries.some((e) => e.remainingMinor < e.amountMinor);

  return {
    id: tab.id,
    ownerId: tab.ownerId,
    isOwner,
    direction: tab.direction as QuickTabDirection,
    viewerDirection,
    category: normalizeQuickCategory(tab.category),
    currency: tab.currency,
    note: tab.note ?? null,
    totalMinor: isOwner
      ? tab.totalMinor
      : mappedEntries.reduce((s, e) => s + e.amountMinor, 0),
    source: (tab.source as QuickTabSource) ?? "sheet",
    createdAt: tab.createdAt,
    updatedAt: tab.updatedAt,
    deletedAt: tab.deletedAt ?? null,
    canEdit: isOwner && tab.deletedAt === null && !anySettled,
    canDelete: isOwner && tab.deletedAt === null,
    entries: mappedEntries,
  };
}

function normalizeFriendFilterParam(
  rawFriendId: string | undefined,
  viewerUserId: string,
  ctx: Awaited<ReturnType<typeof loadViewerFriendContext>>,
  contacts: Array<typeof userContacts.$inferSelect>,
): string | null {
  if (!rawFriendId) return null;
  const trimmed = decodeURIComponent(rawFriendId).trim();
  if (!trimmed) return null;
  const contact = contacts.find((c) => c.id === trimmed);
  if (contact) {
    const matched = ctx.aggregated.find(
      (f) =>
        (contact.email && f.email?.toLowerCase() === contact.email.toLowerCase()) ||
        f.friendKey === `n:${contact.name.trim().toLowerCase()}`,
    );
    return matched?.friendKey ?? (contact.email ? `e:${contact.email.toLowerCase()}` : `n:${contact.name.trim().toLowerCase()}`);
  }
  const byUser = ctx.aggregated.find((f) => f.userId === trimmed || f.friendKey === trimmed);
  if (byUser) return byUser.friendKey;
  if (trimmed === viewerUserId) return null;
  return trimmed;
}

export async function createQuickTabTransactional(params: {
  userId: string;
  direction: QuickTabDirection;
  category: QuickTabCategory;
  currency: string;
  note: string | null;
  source: QuickTabSource;
  idempotencyKey: string;
  resolved: Array<ResolvedFriendTarget & { amountMinor: number }>;
  actor: { id: string; name: string; email: string };
}): Promise<QuickTabCreateResponse> {
  const { userId, direction, category, currency, note, source, idempotencyKey, resolved, actor } = params;
  const db = await getDb();
  const now = Date.now();
  const dateIso = new Date(now).toISOString().slice(0, 10);
  const tabId = newId();
  const totalMinor = resolved.reduce((s, r) => s + r.amountMinor, 0);
  const effectiveNote = note || QUICK_CATEGORY_LABELS[category];
  const isViewerLender = direction === "i_paid";

  const createdEntryIds: Array<{
    entryId: string;
    loanId: string;
    target: ResolvedFriendTarget & { amountMinor: number };
  }> = [];

  await db.transaction(async (tx) => {
    // 1. Insert any inline new friends as contacts owned by actor
    for (const r of resolved) {
      if (r.newContactToInsert) {
        await tx.insert(userContacts).values({
          id: r.newContactToInsert.id,
          userId,
          name: r.newContactToInsert.name,
          email: r.newContactToInsert.email,
          phone: r.newContactToInsert.phone,
          createdAt: now,
        });
      }
    }

    // 2. Insert quick_tabs header
    await tx.insert(quickTabs).values({
      id: tabId,
      ownerId: userId,
      direction,
      category,
      currency,
      note,
      totalMinor,
      source,
      idempotencyKey,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // 3. Insert one Friend Ledger loan + event + quick_tab_entries row per friend row
    for (const r of resolved) {
      const loanId = newId();
      const entryId = newId();
      const lenderUserId = isViewerLender ? userId : r.counterpartyUserId;
      const borrowerUserId = isViewerLender ? r.counterpartyUserId : userId;
      const lenderName = isViewerLender ? actor.name : r.name;
      const borrowerName = isViewerLender ? r.name : actor.name;
      const lenderEmail = isViewerLender ? actor.email : r.email;
      const borrowerEmail = isViewerLender ? r.email : actor.email;

      await tx.insert(loans).values({
        id: loanId,
        lenderUserId,
        borrowerUserId,
        lenderName,
        borrowerName,
        lenderEmail,
        borrowerEmail,
        createdBy: userId,
        currency,
        principal: r.amountMinor,
        forgivenMinor: 0,
        tag: category,
        note: effectiveNote,
        date: dateIso,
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
        loanId,
        actorId: userId,
        type: "quick_tab_created",
        data: {
          quickTabId: tabId,
          quickTabEntryId: entryId,
          category,
          direction,
          amountMinor: r.amountMinor,
          currency,
          counterpartyName: r.name,
        },
        createdAt: now,
      });

      await tx.insert(quickTabEntries).values({
        id: entryId,
        quickTabId: tabId,
        ownerId: userId,
        friendId: r.friendId,
        counterpartyUserId: r.counterpartyUserId,
        contactId: r.contactId,
        friendNameSnapshot: r.name,
        amountMinor: r.amountMinor,
        ledgerEntryId: loanId,
        disputeStatus: "none",
        disputeReason: null,
        disputedAt: null,
        deletedAt: null,
        createdAt: now,
      });

      createdEntryIds.push({ entryId, loanId, target: r });
    }
  });

  // Load fresh Friend Ledger nets & emit realtime events
  const freshCtx = await loadViewerFriendContext(userId);
  const netByFriendKey = new Map(freshCtx.aggregated.map((f) => [f.friendKey, f]));

  const friendNets: QuickTabFriendNet[] = createdEntryIds.map(({ target }) => {
    const sign = directionSign(direction);
    const prevNet = target.currentNets[currency] ?? 0;
    const agg = netByFriendKey.get(target.friendId);
    const resultingNet = agg?.nets[currency] ?? prevNet + sign * target.amountMinor;
    return {
      friendId: target.friendId,
      friendName: target.name,
      addedMinor: sign * target.amountMinor,
      currentNetMinor: prevNet,
      resultingNetMinor: resultingNet,
      currency,
      onHisab: Boolean(target.counterpartyUserId),
      phone: target.phone,
    };
  });

  const recipients = [
    userId,
    ...createdEntryIds
      .map((x) => x.target.counterpartyUserId)
      .filter((u): u is string => Boolean(u)),
  ];
  publishSyncEvent(recipients, {
    kind: "friend",
    resourceId: tabId,
    action: "QUICK_TAB_CREATED",
  });
  for (const item of createdEntryIds) {
    publishSyncEvent(recipients, {
      kind: "friend",
      resourceId: item.target.friendId,
      action: "FRIEND_BALANCE_UPDATED",
    });
  }

  const tab: QuickTabRecord = {
    id: tabId,
    ownerId: userId,
    isOwner: true,
    direction,
    viewerDirection: direction,
    category,
    currency,
    note,
    totalMinor,
    source,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    canEdit: true,
    canDelete: true,
    entries: createdEntryIds.map(({ entryId, loanId, target }) => ({
      id: entryId,
      quickTabId: tabId,
      friendId: target.friendId,
      counterpartyUserId: target.counterpartyUserId,
      friendName: target.name,
      amountMinor: target.amountMinor,
      ledgerEntryId: loanId,
      disputeStatus: "none",
      disputeReason: null,
      disputedAt: null,
      canDispute: false,
      remainingMinor: target.amountMinor,
      settled: false,
      createdAt: now,
    })),
  };

  return { tab, friendNets };
}

export async function getQuickTabMetaForFriend(params: {
  viewerUserId: string;
  friendKey: string;
  primaryCurrency: string;
  friendLoans: Array<{
    loanId: string;
    currency: string;
    netMinor: number;
    tag?: string | null;
  }>;
}): Promise<{
  stats: {
    count: number;
    count30d: number;
    theyOweMinor: number;
    youOweMinor: number;
    netMinor: number;
    currency: string;
  };
  entryMetaByLoanId: Map<
    string,
    {
      quickTabId: string;
      entryId: string;
      category: QuickTabCategory;
      disputeStatus: "none" | "disputed" | "resolved";
      disputeReason: string | null;
      canDispute: boolean;
      isOwner: boolean;
      amountMinor: number;
    }
  >;
}> {
  const { viewerUserId, friendKey, primaryCurrency, friendLoans } = params;
  const db = await getDb();
  const loanIds = friendLoans.map((l) => l.loanId);
  const now = Date.now();
  const thirtyDaysAgo = now - 30 * DAY_MS;

  const entryRows =
    loanIds.length > 0
      ? await db
          .select({
            entry: quickTabEntries,
            tab: quickTabs,
          })
          .from(quickTabEntries)
          .innerJoin(quickTabs, eq(quickTabEntries.quickTabId, quickTabs.id))
          .where(
            and(
              inArray(quickTabEntries.ledgerEntryId, loanIds),
              isNull(quickTabEntries.deletedAt),
              isNull(quickTabs.deletedAt),
            ),
          )
      : [];

  const entryMetaByLoanId = new Map<
    string,
    {
      quickTabId: string;
      entryId: string;
      category: QuickTabCategory;
      disputeStatus: "none" | "disputed" | "resolved";
      disputeReason: string | null;
      canDispute: boolean;
      isOwner: boolean;
      amountMinor: number;
    }
  >();

  let count30d = 0;
  for (const { entry, tab } of entryRows) {
    const isOwner = tab.ownerId === viewerUserId;
    const canDispute =
      !isOwner &&
      entry.counterpartyUserId === viewerUserId &&
      entry.disputeStatus === "none" &&
      now - entry.createdAt <= DISPUTE_WINDOW_MS;
    if (entry.createdAt >= thirtyDaysAgo && isOwner) count30d += 1;
    entryMetaByLoanId.set(entry.ledgerEntryId, {
      quickTabId: tab.id,
      entryId: entry.id,
      category: normalizeQuickCategory(tab.category),
      disputeStatus: (entry.disputeStatus as "none" | "disputed" | "resolved") ?? "none",
      disputeReason: entry.disputeReason ?? null,
      canDispute,
      isOwner,
      amountMinor: entry.amountMinor,
    });
  }

  let count = 0;
  let theyOweMinor = 0;
  let youOweMinor = 0;
  for (const l of friendLoans) {
    const isQuick = entryMetaByLoanId.has(l.loanId) || Boolean(l.tag && LEGACY_QUICK_TAG_SET.has(l.tag));
    if (!isQuick) continue;
    count += 1;
    if (l.currency === primaryCurrency) {
      if (l.netMinor > 0) theyOweMinor += l.netMinor;
      else if (l.netMinor < 0) youOweMinor += Math.abs(l.netMinor);
    }
  }

  return {
    stats: {
      count,
      count30d,
      theyOweMinor,
      youOweMinor,
      netMinor: theyOweMinor - youOweMinor,
      currency: primaryCurrency,
    },
    entryMetaByLoanId,
  };
}

export function mountQuickTabRoutes(app: Hono<ServiceEnv>) {
  // POST /quick-tabs/preview — stateless net balance preview (never persists)
  app.post("/quick-tabs/preview", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, quickTabPreviewInputSchema);
    const { resolved } = await resolveEntriesForOwner(userId, body.entries);
    const sign = directionSign(body.direction);
    const totalMinor = resolved.reduce((s, r) => s + r.amountMinor, 0);

    const friends: QuickTabFriendNet[] = resolved.map((r) => {
      const prev = r.currentNets[body.currency] ?? 0;
      const added = sign * r.amountMinor;
      return {
        friendId: r.friendId,
        friendName: r.name,
        addedMinor: added,
        currentNetMinor: prev,
        resultingNetMinor: prev + added,
        currency: body.currency,
        onHisab: Boolean(r.counterpartyUserId),
        phone: r.phone,
      };
    });

    return c.json<QuickTabPreviewResponse>({
      totalMinor,
      currency: body.currency,
      direction: body.direction,
      friends,
    });
  });

  // GET /quick-tabs/suggestions — smart amount chips, repeat-last, monthly recap, settle/group prompts
  app.get("/quick-tabs/suggestions", async (c) => {
    const userId = requireUserId(c);
    const rawFriendId = c.req.query("friendId")?.trim() || undefined;
    const rawCategory = c.req.query("category")?.trim() || undefined;
    const reqCategory = rawCategory ? normalizeQuickCategory(rawCategory) : undefined;

    const db = await getDb();
    const ctx = await loadViewerFriendContext(userId);
    const contacts = await db
      .select()
      .from(userContacts)
      .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt)));
    const friendFilter = normalizeFriendFilterParam(rawFriendId, userId, ctx, contacts);
    const currency = c.req.query("currency")?.trim() || ctx.viewer.currency || "INR";

    const tabs = await db
      .select()
      .from(quickTabs)
      .where(and(eq(quickTabs.ownerId, userId), isNull(quickTabs.deletedAt)))
      .orderBy(desc(quickTabs.createdAt))
      .limit(200);

    const tabIds = tabs.map((t) => t.id);
    const entries =
      tabIds.length > 0
        ? await db
            .select()
            .from(quickTabEntries)
            .where(and(inArray(quickTabEntries.quickTabId, tabIds), isNull(quickTabEntries.deletedAt)))
        : [];

    const entriesByTab = new Map<string, Array<typeof quickTabEntries.$inferSelect>>();
    for (const e of entries) {
      const arr = entriesByTab.get(e.quickTabId) ?? [];
      arr.push(e);
      entriesByTab.set(e.quickTabId, arr);
    }

    const latestTab = tabs[0] ?? null;
    const lastDirection: QuickTabDirection = (latestTab?.direction as QuickTabDirection) ?? "i_paid";
    const lastCategory: QuickTabCategory = normalizeQuickCategory(latestTab?.category);

    // 1. Smart frequent amount chips: rank (friend + category) -> (category) -> all in active currency
    const amtStats = new Map<number, { score: number; lastTs: number }>();
    const bump = (amount: number, weight: number, ts: number) => {
      const cur = amtStats.get(amount) ?? { score: 0, lastTs: 0 };
      cur.score += weight;
      if (ts > cur.lastTs) cur.lastTs = ts;
      amtStats.set(amount, cur);
    };

    for (const t of tabs) {
      if (t.currency !== currency) continue;
      const tCat = normalizeQuickCategory(t.category);
      const tEntries = entriesByTab.get(t.id) ?? [];
      for (const e of tEntries) {
        const sameFriend = friendFilter ? e.friendId === friendFilter : false;
        const sameCat = reqCategory ? tCat === reqCategory : false;
        const w = sameFriend && sameCat ? 6 : sameFriend ? 4 : sameCat ? 3 : 1;
        bump(e.amountMinor, w, t.createdAt);
      }
    }

    const defaults = defaultSmartAmountsForCurrency(currency);
    const rankedAmts = [...amtStats.entries()]
      .sort((a, b) => b[1].score - a[1].score || b[1].lastTs - a[1].lastTs)
      .map(([amt]) => amt)
      .slice(0, 4);
    for (const d of defaults) {
      if (rankedAmts.length >= 4) break;
      if (!rankedAmts.includes(d)) rankedAmts.push(d);
    }

    // 2. Repeat last tab (if a Quick Tab with active entries exists in last 14 days)
    const now = Date.now();
    const fourteenDaysAgo = now - 14 * DAY_MS;
    const thirtyDaysAgo = now - 30 * DAY_MS;
    const friendNameMap = new Map(ctx.aggregated.map((f) => [f.friendKey, f.name]));

    let repeatLast: QuickTabSuggestions["repeatLast"] = null;
    for (const t of tabs) {
      if (t.createdAt < fourteenDaysAgo) break;
      const activeEntries = entriesByTab.get(t.id) ?? [];
      if (activeEntries.length === 0) continue;
      repeatLast = {
        quickTabId: t.id,
        direction: t.direction as QuickTabDirection,
        category: normalizeQuickCategory(t.category),
        currency: t.currency,
        note: t.note ?? null,
        createdAt: t.createdAt,
        entries: activeEntries.map((e) => ({
          friendId: e.friendId,
          friendName: friendNameMap.get(e.friendId) ?? e.friendNameSnapshot,
          amountMinor: e.amountMinor,
        })),
      };
      break;
    }

    // 3. Monthly recap card (current UTC/calendar month in requested currency)
    const curMonth = new Date(now).toISOString().slice(0, 7);
    const byCategory: Record<QuickTabCategory, number> = {
      chai: 0,
      food: 0,
      auto: 0,
      snacks: 0,
      other: 0,
    };
    let monthTotalMinor = 0;
    let monthCount = 0;
    for (const t of tabs) {
      if (t.currency !== currency) continue;
      if (new Date(t.createdAt).toISOString().slice(0, 7) !== curMonth) continue;
      const cat = normalizeQuickCategory(t.category);
      const tEntries = entriesByTab.get(t.id) ?? [];
      if (tEntries.length === 0) continue;
      const sum = tEntries.reduce((s, e) => s + e.amountMinor, 0);
      byCategory[cat] += sum;
      monthTotalMinor += sum;
      monthCount += tEntries.length;
    }

    let monthlyRecap: QuickTabSuggestions["monthlyRecap"] = null;
    if (monthTotalMinor > 0) {
      let topCategory: QuickTabCategory = "chai";
      let topVal = -1;
      for (const cat of QUICK_TAB_CATEGORIES) {
        if (byCategory[cat] > topVal) {
          topVal = byCategory[cat];
          topCategory = cat;
        }
      }
      monthlyRecap = {
        month: curMonth,
        currency,
        topCategory,
        topCategoryTotalMinor: byCategory[topCategory],
        totalMinor: monthTotalMinor,
        count: monthCount,
        byCategory,
      };
    }

    // 4. "Settle up?" strip after 5+ small tabs with a friend in 30 days
    const count30dByFriend = new Map<string, { count: number; name: string }>();
    const groupComboCounts = new Map<string, { friendIds: string[]; names: string[]; count: number }>();

    for (const t of tabs) {
      if (t.createdAt < thirtyDaysAgo) continue;
      const tEntries = entriesByTab.get(t.id) ?? [];
      for (const e of tEntries) {
        const cur = count30dByFriend.get(e.friendId) ?? {
          count: 0,
          name: friendNameMap.get(e.friendId) ?? e.friendNameSnapshot,
        };
        cur.count += 1;
        count30dByFriend.set(e.friendId, cur);
      }
      if (tEntries.length >= 3) {
        const sorted = [...tEntries].sort((a, b) => a.friendId.localeCompare(b.friendId));
        const key = sorted.map((e) => e.friendId).join("|");
        const cur = groupComboCounts.get(key) ?? {
          friendIds: sorted.map((e) => e.friendId),
          names: sorted.map((e) => friendNameMap.get(e.friendId) ?? e.friendNameSnapshot),
          count: 0,
        };
        cur.count += 1;
        groupComboCounts.set(key, cur);
      }
    }

    let settlePrompt: QuickTabSuggestions["settlePrompt"] = null;
    const aggByKey = new Map(ctx.aggregated.map((f) => [f.friendKey, f]));
    if (friendFilter) {
      const fStat = count30dByFriend.get(friendFilter);
      const agg = aggByKey.get(friendFilter);
      const net = agg?.nets[currency] ?? 0;
      if (fStat && fStat.count >= 5 && net !== 0) {
        settlePrompt = {
          friendId: friendFilter,
          friendName: agg?.name ?? fStat.name,
          count30d: fStat.count,
          netMinor: net,
          currency,
        };
      }
    } else {
      const top = [...count30dByFriend.entries()]
        .map(([fid, v]) => {
          const agg = aggByKey.get(fid);
          const net = agg?.nets[currency] ?? 0;
          return { fid, count: v.count, name: agg?.name ?? v.name, net };
        })
        .filter((x) => x.count >= 5 && x.net !== 0)
        .sort((a, b) => b.count - a.count)[0];
      if (top) {
        settlePrompt = {
          friendId: top.fid,
          friendName: top.name,
          count30d: top.count,
          netMinor: top.net,
          currency,
        };
      }
    }

    // 5. "Make this a group?" prompt when the same 3+ friends appear together in 3+ tabs in 30d
    const topGroup = [...groupComboCounts.values()]
      .filter((g) => g.friendIds.length >= 3 && g.count >= 3)
      .sort((a, b) => b.count - a.count)[0];

    const groupPrompt: QuickTabSuggestions["groupPrompt"] = topGroup
      ? {
          friendIds: topGroup.friendIds,
          friendNames: topGroup.names,
          coCount30d: topGroup.count,
        }
      : null;

    return c.json<QuickTabSuggestions>({
      lastDirection,
      lastCategory,
      smartAmountsMinor: rankedAmts,
      repeatLast,
      monthlyRecap,
      settlePrompt,
      groupPrompt,
    });
  });

  // POST /quick-tabs — atomic multi/single-friend IOU recording into Friend Ledger
  app.post("/quick-tabs", async (c) => {
    const userId = requireUserId(c);
    const minuteBucket = Math.floor(Date.now() / 60_000);
    const rlCount = await cacheIncr(`rl:quicktab:${userId}:${minuteBucket}`, 65);
    if (rlCount > RATE_LIMIT_PER_MIN) {
      throw new ApiError(429, "rate_limited");
    }

    const body = await readBody(c, quickTabCreateInputSchema);
    const headerIdem = c.req.header("idempotency-key")?.trim();
    const idemKey =
      (headerIdem && headerIdem.length >= 6 ? headerIdem : body.idempotencyKey) ?? newId();

    const result = await runWithIdempotency(idemKey, userId, "quick_tab_v2", async () => {
      const { ctx, resolved } = await resolveEntriesForOwner(userId, body.entries);
      const note = sanitizeQuickText(body.note, 120);
      const payload = await createQuickTabTransactional({
        userId,
        direction: body.direction,
        category: body.category,
        currency: body.currency,
        note,
        source: body.source,
        idempotencyKey: idemKey,
        resolved,
        actor: ctx.viewer,
      });
      return { status: 201 as const, body: payload as unknown as Record<string, unknown> };
    });

    return c.json(result.body, result.status as 201);
  });

  // GET /quick-tabs?friendId=&cursor=&limit= — cursor-paginated history (both quick_tabs + legacy chai loans)
  app.get("/quick-tabs", async (c) => {
    const userId = requireUserId(c);
    const rawFriendId = c.req.query("friendId")?.trim() || undefined;
    const cursorOffset = Math.max(0, Number(c.req.query("cursor") ?? "0") || 0);
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
    const includeDeleted = c.req.query("includeDeleted") === "1";

    const db = await getDb();
    const [ctx, contacts] = await Promise.all([
      loadViewerFriendContext(userId),
      db
        .select()
        .from(userContacts)
        .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt))),
    ]);

    const friendFilter = normalizeFriendFilterParam(rawFriendId, userId, ctx, contacts);

    // Fetch entries involving user (as owner OR as counterparty on Hisab)
    const entryConds = [or(eq(quickTabEntries.ownerId, userId), eq(quickTabEntries.counterpartyUserId, userId))];
    if (!includeDeleted) entryConds.push(isNull(quickTabEntries.deletedAt));
    if (friendFilter) {
      // Owner filters by friendId === friendFilter; counterparty filters by owner's u:<ownerId> matching friendFilter
      const ownerMatch = friendFilter.startsWith("u:") ? friendFilter.slice(2) : null;
      entryConds.push(
        ownerMatch
          ? or(
              and(eq(quickTabEntries.ownerId, userId), eq(quickTabEntries.friendId, friendFilter)),
              and(eq(quickTabEntries.counterpartyUserId, userId), eq(quickTabEntries.ownerId, ownerMatch)),
            )!
          : and(eq(quickTabEntries.ownerId, userId), eq(quickTabEntries.friendId, friendFilter))!,
      );
    }

    const relevantEntries = await db
      .select()
      .from(quickTabEntries)
      .where(and(...entryConds))
      .orderBy(desc(quickTabEntries.createdAt));

    const tabIds = [...new Set(relevantEntries.map((e) => e.quickTabId))];
    const tabRows =
      tabIds.length > 0
        ? await db
            .select()
            .from(quickTabs)
            .where(
              includeDeleted
                ? inArray(quickTabs.id, tabIds)
                : and(inArray(quickTabs.id, tabIds), isNull(quickTabs.deletedAt)),
            )
        : [];
    const tabById = new Map(tabRows.map((t) => [t.id, t]));

    const entriesByTab = new Map<string, Array<typeof quickTabEntries.$inferSelect>>();
    const loanIds: string[] = [];
    for (const e of relevantEntries) {
      if (!tabById.has(e.quickTabId)) continue;
      loanIds.push(e.ledgerEntryId);
      const arr = entriesByTab.get(e.quickTabId) ?? [];
      arr.push(e);
      entriesByTab.set(e.quickTabId, arr);
    }

    const [loanRows, repRows] =
      loanIds.length > 0
        ? await Promise.all([
            db.select().from(loans).where(inArray(loans.id, loanIds)),
            db.select().from(loanRepayments).where(and(inArray(loanRepayments.loanId, loanIds), eq(loanRepayments.status, "confirmed"))),
          ])
        : [[], []];

    const loanById = new Map(loanRows.map((l) => [l.id, l]));
    const repaidByLoan = new Map<string, number>();
    for (const r of repRows) {
      repaidByLoan.set(r.loanId, (repaidByLoan.get(r.loanId) ?? 0) + r.amount);
    }

    const records: QuickTabRecord[] = [];
    const coveredLoanIds = new Set(loanIds);

    for (const tab of tabRows) {
      const tEntries = entriesByTab.get(tab.id) ?? [];
      if (tEntries.length === 0) continue;
      records.push(
        buildQuickTabRecordFromRows({
          viewerUserId: userId,
          tab,
          entries: tEntries,
          loanById,
          repaidByLoan,
        }),
      );
    }

    // Backwards-compatible legacy Chai Tab loans created before quick_tabs table
    for (const l of ctx.loanRows) {
      if (coveredLoanIds.has(l.id)) continue;
      if (!l.tag || !LEGACY_QUICK_TAG_SET.has(l.tag)) continue;
      const isLender =
        l.lenderUserId === userId || (ctx.viewer.email && l.lenderEmail?.toLowerCase() === ctx.viewer.email.toLowerCase());
      const cpKey = canonicalFriendKey({
        userId: isLender ? l.borrowerUserId : l.lenderUserId,
        email: isLender ? l.borrowerEmail : l.lenderEmail,
        name: isLender ? l.borrowerName : l.lenderName,
      });
      if (friendFilter && cpKey !== friendFilter) continue;
      const reps = ctx.repaymentsByLoan.get(l.id) ?? [];
      const repaidMinor = reps.filter((r) => r.status === "confirmed").reduce((s, r) => s + r.amount, 0);
      const metrics = computeLoanMetrics({
        principal: l.principal,
        repaidMinor,
        forgivenMinor: l.forgivenMinor,
      });
      const dir: QuickTabDirection = isLender ? "i_paid" : "they_paid";
      records.push({
        id: `legacy:${l.id}`,
        ownerId: l.createdBy,
        isOwner: l.createdBy === userId,
        direction: dir,
        viewerDirection: dir,
        category: normalizeQuickCategory(l.tag),
        currency: l.currency,
        note: l.note ?? null,
        totalMinor: l.principal,
        source: "legacy",
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
        deletedAt: l.deletedAt ?? null,
        canEdit: false,
        canDelete: false,
        isLegacy: true,
        entries: [
          {
            id: `legacy_e:${l.id}`,
            quickTabId: `legacy:${l.id}`,
            friendId: cpKey,
            counterpartyUserId: isLender ? l.borrowerUserId : l.lenderUserId,
            friendName: isLender ? l.borrowerName : l.lenderName,
            amountMinor: l.principal,
            ledgerEntryId: l.id,
            disputeStatus: "none",
            disputeReason: null,
            disputedAt: null,
            canDispute: false,
            remainingMinor: metrics.remainingMinor,
            settled: metrics.settled,
            createdAt: l.createdAt,
          },
        ],
      });
    }

    records.sort((a, b) => b.createdAt - a.createdAt);
    const slice = records.slice(cursorOffset, cursorOffset + limit);
    const nextCursor = cursorOffset + slice.length < records.length ? String(cursorOffset + slice.length) : null;

    return c.json({
      items: slice,
      nextCursor,
      totalCount: records.length,
    });
  });

  // GET /quick-tabs/:id
  app.get("/quick-tabs/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const tab = (await db.select().from(quickTabs).where(eq(quickTabs.id, id)))[0];
    if (!tab) throw new ApiError(404, "not_found");

    const entries = await db
      .select()
      .from(quickTabEntries)
      .where(and(eq(quickTabEntries.quickTabId, id), isNull(quickTabEntries.deletedAt)));
    const isCounterparty = entries.some((e) => e.counterpartyUserId === userId);
    if (tab.ownerId !== userId && !isCounterparty) {
      throw new ApiError(403, "forbidden");
    }

    const loanIds = entries.map((e) => e.ledgerEntryId);
    const [loanRows, repRows] =
      loanIds.length > 0
        ? await Promise.all([
            db.select().from(loans).where(inArray(loans.id, loanIds)),
            db.select().from(loanRepayments).where(and(inArray(loanRepayments.loanId, loanIds), eq(loanRepayments.status, "confirmed"))),
          ])
        : [[], []];
    const loanById = new Map(loanRows.map((l) => [l.id, l]));
    const repaidByLoan = new Map<string, number>();
    for (const r of repRows) repaidByLoan.set(r.loanId, (repaidByLoan.get(r.loanId) ?? 0) + r.amount);

    return c.json(
      buildQuickTabRecordFromRows({
        viewerUserId: userId,
        tab,
        entries,
        loanById,
        repaidByLoan,
      }),
    );
  });

  // PATCH /quick-tabs/:id — edit amount / category / note / direction atomically & rewrite Friend Ledger
  app.patch("/quick-tabs/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const body = await readBody(c, quickTabPatchInputSchema);

    const db = await getDb();
    const tab = (await db.select().from(quickTabs).where(and(eq(quickTabs.id, id), isNull(quickTabs.deletedAt))))[0];
    if (!tab) throw new ApiError(404, "not_found");
    if (tab.ownerId !== userId) throw new ApiError(403, "forbidden");

    const existingEntries = await db
      .select()
      .from(quickTabEntries)
      .where(and(eq(quickTabEntries.quickTabId, id), isNull(quickTabEntries.deletedAt)));

    const existingLoanIds = existingEntries.map((e) => e.ledgerEntryId);
    const [existingLoans, existingReps] =
      existingLoanIds.length > 0
        ? await Promise.all([
            db.select().from(loans).where(inArray(loans.id, existingLoanIds)),
            db.select().from(loanRepayments).where(and(inArray(loanRepayments.loanId, existingLoanIds), eq(loanRepayments.status, "confirmed"))),
          ])
        : [[], []];

    const hasSettlement =
      existingLoans.some((l) => l.forgivenMinor > 0) || existingReps.length > 0;
    if (hasSettlement && (body.direction !== undefined || body.entries !== undefined)) {
      throw new ApiError(409, "cannot_edit_settled_tab");
    }

    const nextDirection = (body.direction ?? tab.direction) as QuickTabDirection;
    const nextCategory = body.category ? normalizeQuickCategory(body.category) : normalizeQuickCategory(tab.category);
    const nextNote = body.note !== undefined ? sanitizeQuickText(body.note, 120) : tab.note;
    const effectiveNote = nextNote || QUICK_CATEGORY_LABELS[nextCategory];

    const viewerCtx = await loadViewerFriendContext(userId);
    let resolvedReplacement: Array<ResolvedFriendTarget & { amountMinor: number; entryId?: string }> | null = null;
    if (body.entries) {
      const res = await resolveEntriesForOwner(userId, body.entries);
      resolvedReplacement = res.resolved;
    }

    const now = Date.now();
    const dateIso = new Date(now).toISOString().slice(0, 10);
    const isViewerLender = nextDirection === "i_paid";
    const affectedUserIds = new Set<string>([userId]);
    const affectedFriendKeys = new Set<string>();
    for (const e of existingEntries) {
      affectedFriendKeys.add(e.friendId);
      if (e.counterpartyUserId) affectedUserIds.add(e.counterpartyUserId);
    }

    await db.transaction(async (tx) => {
      let nextTotal = tab.totalMinor;

      if (resolvedReplacement) {
        nextTotal = resolvedReplacement.reduce((s, r) => s + r.amountMinor, 0);
        const existingById = new Map(existingEntries.map((e) => [e.id, e]));
        const existingByFriend = new Map(existingEntries.map((e) => [e.friendId, e]));
        const keptEntryIds = new Set<string>();

        for (const r of resolvedReplacement) {
          affectedFriendKeys.add(r.friendId);
          if (r.counterpartyUserId) affectedUserIds.add(r.counterpartyUserId);

          if (r.newContactToInsert) {
            await tx.insert(userContacts).values({
              id: r.newContactToInsert.id,
              userId,
              name: r.newContactToInsert.name,
              email: r.newContactToInsert.email,
              phone: r.newContactToInsert.phone,
              createdAt: now,
            });
          }

          const matchedExisting = (r.entryId ? existingById.get(r.entryId) : undefined) ?? existingByFriend.get(r.friendId);
          const lenderUserId = isViewerLender ? userId : r.counterpartyUserId;
          const borrowerUserId = isViewerLender ? r.counterpartyUserId : userId;
          const lenderName = isViewerLender ? viewerCtx.viewer.name : r.name;
          const borrowerName = isViewerLender ? r.name : viewerCtx.viewer.name;
          const lenderEmail = isViewerLender ? viewerCtx.viewer.email : r.email;
          const borrowerEmail = isViewerLender ? r.email : viewerCtx.viewer.email;

          if (matchedExisting) {
            keptEntryIds.add(matchedExisting.id);
            await tx
              .update(quickTabEntries)
              .set({
                amountMinor: r.amountMinor,
                friendNameSnapshot: r.name,
              })
              .where(eq(quickTabEntries.id, matchedExisting.id));

            await tx
              .update(loans)
              .set({
                lenderUserId,
                borrowerUserId,
                lenderName,
                borrowerName,
                lenderEmail,
                borrowerEmail,
                principal: r.amountMinor,
                tag: nextCategory,
                note: effectiveNote,
                updatedAt: now,
              })
              .where(eq(loans.id, matchedExisting.ledgerEntryId));

            await tx.insert(loanEvents).values({
              id: newId(),
              loanId: matchedExisting.ledgerEntryId,
              actorId: userId,
              type: "quick_tab_updated",
              data: { quickTabId: id, amountMinor: r.amountMinor, direction: nextDirection, category: nextCategory },
              createdAt: now,
            });
          } else {
            const loanId = newId();
            const entryId = newId();
            await tx.insert(loans).values({
              id: loanId,
              lenderUserId,
              borrowerUserId,
              lenderName,
              borrowerName,
              lenderEmail,
              borrowerEmail,
              createdBy: userId,
              currency: tab.currency,
              principal: r.amountMinor,
              forgivenMinor: 0,
              tag: nextCategory,
              note: effectiveNote,
              date: dateIso,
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
              loanId,
              actorId: userId,
              type: "quick_tab_created",
              data: { quickTabId: id, quickTabEntryId: entryId, amountMinor: r.amountMinor, direction: nextDirection, category: nextCategory },
              createdAt: now,
            });
            await tx.insert(quickTabEntries).values({
              id: entryId,
              quickTabId: id,
              ownerId: userId,
              friendId: r.friendId,
              counterpartyUserId: r.counterpartyUserId,
              contactId: r.contactId,
              friendNameSnapshot: r.name,
              amountMinor: r.amountMinor,
              ledgerEntryId: loanId,
              disputeStatus: "none",
              disputeReason: null,
              disputedAt: null,
              deletedAt: null,
              createdAt: now,
            });
          }
        }

        // Remove entries omitted by caller
        for (const old of existingEntries) {
          if (keptEntryIds.has(old.id)) continue;
          await tx.update(quickTabEntries).set({ deletedAt: now }).where(eq(quickTabEntries.id, old.id));
          await tx.update(loans).set({ deletedAt: now, status: "deleted", updatedAt: now }).where(eq(loans.id, old.ledgerEntryId));
          await tx.insert(loanEvents).values({
            id: newId(),
            loanId: old.ledgerEntryId,
            actorId: userId,
            type: "quick_tab_deleted",
            data: { quickTabId: id },
            createdAt: now,
          });
        }
      } else {
        // Rewrite direction / category / note cleanly across existing entries & linked loans
        const oldLoanMap = new Map(existingLoans.map((l) => [l.id, l]));
        for (const old of existingEntries) {
          const oldLoan = oldLoanMap.get(old.ledgerEntryId);
          const cpEmail = oldLoan
            ? oldLoan.lenderUserId === userId || (oldLoan.lenderEmail?.toLowerCase() === viewerCtx.viewer.email.toLowerCase())
              ? oldLoan.borrowerEmail
              : oldLoan.lenderEmail
            : null;
          const lenderUserId = isViewerLender ? userId : old.counterpartyUserId;
          const borrowerUserId = isViewerLender ? old.counterpartyUserId : userId;
          const lenderName = isViewerLender ? viewerCtx.viewer.name : old.friendNameSnapshot;
          const borrowerName = isViewerLender ? old.friendNameSnapshot : viewerCtx.viewer.name;
          const lenderEmail = isViewerLender ? viewerCtx.viewer.email : cpEmail;
          const borrowerEmail = isViewerLender ? cpEmail : viewerCtx.viewer.email;

          await tx
            .update(loans)
            .set({
              lenderUserId,
              borrowerUserId,
              lenderName,
              borrowerName,
              lenderEmail,
              borrowerEmail,
              tag: nextCategory,
              note: effectiveNote,
              updatedAt: now,
            })
            .where(eq(loans.id, old.ledgerEntryId));
          await tx.insert(loanEvents).values({
            id: newId(),
            loanId: old.ledgerEntryId,
            actorId: userId,
            type: "quick_tab_updated",
            data: { quickTabId: id, direction: nextDirection, category: nextCategory, note: effectiveNote },
            createdAt: now,
          });
        }
      }

      await tx
        .update(quickTabs)
        .set({
          direction: nextDirection,
          category: nextCategory,
          note: nextNote,
          totalMinor: nextTotal,
          updatedAt: now,
        })
        .where(eq(quickTabs.id, id));
    });

    const recipients = [...affectedUserIds];
    publishSyncEvent(recipients, { kind: "friend", resourceId: id, action: "QUICK_TAB_UPDATED" });
    for (const fk of affectedFriendKeys) {
      publishSyncEvent(recipients, { kind: "friend", resourceId: fk, action: "FRIEND_BALANCE_UPDATED" });
    }

    const updatedTab = (await db.select().from(quickTabs).where(eq(quickTabs.id, id)))[0]!;
    const updatedEntries = await db
      .select()
      .from(quickTabEntries)
      .where(and(eq(quickTabEntries.quickTabId, id), isNull(quickTabEntries.deletedAt)));
    const loanRows = updatedEntries.length > 0
      ? await db.select().from(loans).where(inArray(loans.id, updatedEntries.map((e) => e.ledgerEntryId)))
      : [];
    return c.json(
      buildQuickTabRecordFromRows({
        viewerUserId: userId,
        tab: updatedTab,
        entries: updatedEntries,
        loanById: new Map(loanRows.map((l) => [l.id, l])),
        repaidByLoan: new Map(),
      }),
    );
  });

  // DELETE /quick-tabs/:id — soft delete + atomic ledger reversal (restorable up to 24h)
  app.delete("/quick-tabs/:id", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const tab = (await db.select().from(quickTabs).where(and(eq(quickTabs.id, id), isNull(quickTabs.deletedAt))))[0];
    if (!tab) throw new ApiError(404, "not_found");
    if (tab.ownerId !== userId) throw new ApiError(403, "forbidden");

    const entries = await db
      .select()
      .from(quickTabEntries)
      .where(and(eq(quickTabEntries.quickTabId, id), isNull(quickTabEntries.deletedAt)));

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.update(quickTabs).set({ deletedAt: now, updatedAt: now }).where(eq(quickTabs.id, id));
      for (const e of entries) {
        await tx.update(quickTabEntries).set({ deletedAt: now }).where(eq(quickTabEntries.id, e.id));
        await tx
          .update(loans)
          .set({ deletedAt: now, status: "deleted", updatedAt: now })
          .where(eq(loans.id, e.ledgerEntryId));
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: e.ledgerEntryId,
          actorId: userId,
          type: "quick_tab_deleted",
          data: { quickTabId: id, entryId: e.id },
          createdAt: now,
        });
      }
    });

    const recipients = [
      userId,
      ...entries.map((e) => e.counterpartyUserId).filter((u): u is string => Boolean(u)),
    ];
    publishSyncEvent(recipients, { kind: "friend", resourceId: id, action: "QUICK_TAB_UPDATED" });
    for (const e of entries) {
      publishSyncEvent(recipients, { kind: "friend", resourceId: e.friendId, action: "FRIEND_BALANCE_UPDATED" });
    }

    return c.json({ ok: true, undoUntil: now + UNDO_WINDOW_MS });
  });

  // DELETE /quick-tabs/:id/entries/:entryId — soft delete a single friend entry + reverse its ledger entry
  app.delete("/quick-tabs/:id/entries/:entryId", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const entryId = c.req.param("entryId");
    const db = await getDb();

    const tab = (await db.select().from(quickTabs).where(and(eq(quickTabs.id, id), isNull(quickTabs.deletedAt))))[0];
    if (!tab) throw new ApiError(404, "not_found");
    if (tab.ownerId !== userId) throw new ApiError(403, "forbidden");

    const allEntries = await db
      .select()
      .from(quickTabEntries)
      .where(and(eq(quickTabEntries.quickTabId, id), isNull(quickTabEntries.deletedAt)));
    const target = allEntries.find((e) => e.id === entryId);
    if (!target) throw new ApiError(404, "not_found");

    const remaining = allEntries.filter((e) => e.id !== entryId);
    const nextTotal = remaining.reduce((s, e) => s + e.amountMinor, 0);
    const now = Date.now();

    await db.transaction(async (tx) => {
      await tx.update(quickTabEntries).set({ deletedAt: now }).where(eq(quickTabEntries.id, entryId));
      await tx
        .update(loans)
        .set({ deletedAt: now, status: "deleted", updatedAt: now })
        .where(eq(loans.id, target.ledgerEntryId));
      await tx.insert(loanEvents).values({
        id: newId(),
        loanId: target.ledgerEntryId,
        actorId: userId,
        type: "quick_tab_deleted",
        data: { quickTabId: id, entryId },
        createdAt: now,
      });
      await tx
        .update(quickTabs)
        .set({
          totalMinor: nextTotal,
          deletedAt: remaining.length === 0 ? now : null,
          updatedAt: now,
        })
        .where(eq(quickTabs.id, id));
    });

    const recipients = [userId, ...(target.counterpartyUserId ? [target.counterpartyUserId] : [])];
    publishSyncEvent(recipients, { kind: "friend", resourceId: id, action: "QUICK_TAB_UPDATED" });
    publishSyncEvent(recipients, { kind: "friend", resourceId: target.friendId, action: "FRIEND_BALANCE_UPDATED" });

    return c.json({ ok: true, undoUntil: now + UNDO_WINDOW_MS });
  });

  // POST /quick-tabs/:id/restore — Undo soft-delete up to 24h (blocked if a settle happened in between)
  app.post("/quick-tabs/:id/restore", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const tab = (await db.select().from(quickTabs).where(eq(quickTabs.id, id)))[0];
    if (!tab) throw new ApiError(404, "not_found");
    if (tab.ownerId !== userId) throw new ApiError(403, "forbidden");
    if (tab.deletedAt === null) {
      return c.json({ ok: true, alreadyActive: true });
    }

    const now = Date.now();
    if (now - tab.deletedAt > UNDO_WINDOW_MS) {
      throw new ApiError(400, "undo_window_expired");
    }

    const deletedAtTs = tab.deletedAt;
    const allTabEntries = await db
      .select()
      .from(quickTabEntries)
      .where(eq(quickTabEntries.quickTabId, id));
    const toRestore = allTabEntries.filter(
      (e) => e.deletedAt !== null && e.deletedAt >= deletedAtTs - 2000,
    );

    // Block restore if a settle / payment claim confirmation occurred for any affected friend since deletion
    const friendKeys = [...new Set(toRestore.map((e) => e.friendId))];
    const cpUserIds = [
      ...new Set(toRestore.map((e) => e.counterpartyUserId).filter((u): u is string => Boolean(u))),
    ];

    if (friendKeys.length > 0) {
      const [recentClaims, recentFaSettles, ownerLoans] = await Promise.all([
        db
          .select()
          .from(payClaims)
          .where(
            and(
              eq(payClaims.toUserId, userId),
              inArray(payClaims.friendKey, friendKeys),
              eq(payClaims.status, "confirmed"),
              gte(payClaims.createdAt, deletedAtTs),
            ),
          ),
        db
          .select()
          .from(friendActivity)
          .where(
            and(
              eq(friendActivity.ownerId, userId),
              inArray(friendActivity.friendKey, friendKeys),
              eq(friendActivity.type, "settlement"),
              gte(friendActivity.createdAt, deletedAtTs),
            ),
          ),
        db
          .select({ id: loans.id })
          .from(loans)
          .where(
            and(
              isNull(loans.deletedAt),
              or(eq(loans.lenderUserId, userId), eq(loans.borrowerUserId, userId)),
            ),
          ),
      ]);

      if (recentClaims.length > 0 || recentFaSettles.length > 0) {
        throw new ApiError(409, "restore_blocked_after_settle");
      }

      if (ownerLoans.length > 0) {
        const recentReps = await db
          .select()
          .from(loanRepayments)
          .where(
            and(
              inArray(
                loanRepayments.loanId,
                ownerLoans.map((l) => l.id),
              ),
              eq(loanRepayments.status, "confirmed"),
              gte(loanRepayments.createdAt, deletedAtTs),
            ),
          );
        if (recentReps.length > 0) {
          throw new ApiError(409, "restore_blocked_after_settle");
        }
      }

      // Check shared group settlements after deletedAt involving any affected counterparty
      if (cpUserIds.length > 0) {
        const myMems = await db
          .select({ tripId: tripMembers.tripId, id: tripMembers.id })
          .from(tripMembers)
          .where(eq(tripMembers.userId, userId));
        if (myMems.length > 0) {
          const tripIds = myMems.map((m) => m.tripId);
          const cpMems = await db
            .select({ id: tripMembers.id, tripId: tripMembers.tripId })
            .from(tripMembers)
            .where(and(inArray(tripMembers.tripId, tripIds), inArray(tripMembers.userId, cpUserIds)));
          const cpMemIds = cpMems.map((m) => m.id);
          if (cpMemIds.length > 0) {
            const recentTripSettles = await db
              .select()
              .from(settlements)
              .where(
                and(
                  inArray(settlements.tripId, tripIds),
                  isNull(settlements.deletedAt),
                  gte(settlements.createdAt, deletedAtTs),
                  or(inArray(settlements.fromMember, cpMemIds), inArray(settlements.toMember, cpMemIds)),
                ),
              );
            if (recentTripSettles.length > 0) {
              throw new ApiError(409, "restore_blocked_after_settle");
            }
          }
        }
      }
    }

    const restoredTotal = allTabEntries
      .filter((e) => e.deletedAt === null || toRestore.some((r) => r.id === e.id))
      .reduce((s, e) => s + e.amountMinor, 0);

    await db.transaction(async (tx) => {
      await tx
        .update(quickTabs)
        .set({ deletedAt: null, totalMinor: restoredTotal, updatedAt: now })
        .where(eq(quickTabs.id, id));
      for (const e of toRestore) {
        await tx.update(quickTabEntries).set({ deletedAt: null }).where(eq(quickTabEntries.id, e.id));
        await tx
          .update(loans)
          .set({ deletedAt: null, status: "active", updatedAt: now })
          .where(eq(loans.id, e.ledgerEntryId));
        await tx.insert(loanEvents).values({
          id: newId(),
          loanId: e.ledgerEntryId,
          actorId: userId,
          type: "quick_tab_restored",
          data: { quickTabId: id, entryId: e.id },
          createdAt: now,
        });
      }
    });

    const recipients = [userId, ...cpUserIds];
    publishSyncEvent(recipients, { kind: "friend", resourceId: id, action: "QUICK_TAB_UPDATED" });
    for (const fk of friendKeys) {
      publishSyncEvent(recipients, { kind: "friend", resourceId: fk, action: "FRIEND_BALANCE_UPDATED" });
    }

    return c.json({ ok: true });
  });

  // POST /quick-tabs/:id/entries/:entryId/dispute — counterparty flags "Not mine" within 48h without blocking balance
  app.post("/quick-tabs/:id/entries/:entryId/dispute", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const entryId = c.req.param("entryId");
    const body = await readBody(c, quickTabDisputeInputSchema);

    const db = await getDb();
    const tab = (await db.select().from(quickTabs).where(and(eq(quickTabs.id, id), isNull(quickTabs.deletedAt))))[0];
    if (!tab) throw new ApiError(404, "not_found");

    const entry = (
      await db
        .select()
        .from(quickTabEntries)
        .where(
          and(
            eq(quickTabEntries.id, entryId),
            eq(quickTabEntries.quickTabId, id),
            isNull(quickTabEntries.deletedAt),
          ),
        )
    )[0];
    if (!entry) throw new ApiError(404, "not_found");
    if (tab.ownerId === userId || entry.counterpartyUserId !== userId) {
      throw new ApiError(403, "forbidden");
    }

    const now = Date.now();
    if (now - entry.createdAt > DISPUTE_WINDOW_MS) {
      throw new ApiError(400, "dispute_window_expired");
    }

    const reason = sanitizeQuickText(typeof body.reason === "string" ? body.reason : null, 160);
    await db
      .update(quickTabEntries)
      .set({
        disputeStatus: "disputed",
        disputeReason: reason,
        disputedAt: now,
      })
      .where(eq(quickTabEntries.id, entryId));

    const actor = (await db.select({ name: users.name }).from(users).where(eq(users.id, userId)))[0];
    const actorName = actor?.name ?? entry.friendNameSnapshot;

    await db.insert(friendActivity).values({
      id: newId(),
      ownerId: tab.ownerId,
      friendKey: entry.friendId,
      type: "chai",
      refType: "loan",
      refId: entry.ledgerEntryId,
      tripId: null,
      currency: tab.currency,
      amountMinor: null,
      summary: `${actorName} flagged "${tab.note || QUICK_CATEGORY_LABELS[normalizeQuickCategory(tab.category)]}" as Not mine`,
      meta: { quickTabId: id, entryId, reason },
      createdAt: now,
      deletedAt: null,
    });

    void notifyUsersDirect({
      recipientUserIds: [tab.ownerId],
      title: `Quick Tab flagged by ${actorName}`,
      body: `${actorName} marked ${formatMoney(entry.amountMinor, tab.currency, "en")} (${QUICK_CATEGORY_LABELS[normalizeQuickCategory(tab.category)]}) as "Not mine"${reason ? `: ${reason}` : ""}.`,
    });

    const recipients = [userId, tab.ownerId];
    publishSyncEvent(recipients, { kind: "friend", resourceId: id, action: "QUICK_TAB_UPDATED" });
    publishSyncEvent(recipients, { kind: "friend", resourceId: entry.friendId, action: "FRIEND_BALANCE_UPDATED" });

    return c.json({ ok: true, disputeStatus: "disputed", disputedAt: now });
  });
}
