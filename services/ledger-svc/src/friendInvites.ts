import {
  contactInputSchema,
  friendInviteRespondSchema,
  type FriendConnectionStatus,
  type FriendRequestItem,
  type FriendRequestStatus,
  type FriendRequestsFeed,
  type PublicFriendInviteDetail,
} from "@hisab/contracts";
import { canonicalFriendKey } from "@hisab/core";
import { friendActivity, friendRequests, getDb, userContacts, users } from "@hisab/db";
import { notifyUsersDirect, sendFriendInviteEmail } from "@hisab/notify-svc";
import {
  ApiError,
  newId,
  publishSyncEvent,
  readBody,
  requireUserId,
  sha256,
  type ServiceEnv,
} from "@hisab/service-kit";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Hono } from "hono";
import { sealShareToken, unsealShareToken } from "./publicLinkHelpers";

type DbInstance = Awaited<ReturnType<typeof getDb>>;
const RESEND_COOLDOWN_MS = 30_000;

export function maskEmailHint(email: string | null | undefined): string | null {
  if (!email) return null;
  const clean = email.trim().toLowerCase();
  const at = clean.indexOf("@");
  if (at <= 0) return null;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local[0]}${"*".repeat(Math.min(4, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

export function friendInvitePath(rawToken: string): string {
  return `/friend-invite/${rawToken}`;
}

async function resolveStoredInviteUrl(sealedToken: string | null | undefined): Promise<string | null> {
  if (!sealedToken) return null;
  const raw = await unsealShareToken({ sealedToken });
  return raw ? friendInvitePath(raw) : null;
}

export async function claimPendingFriendRequestsForUser(
  db: DbInstance,
  userId: string,
  email: string | null | undefined,
): Promise<number> {
  const emailLower = email?.trim().toLowerCase();
  if (!emailLower) return 0;
  const now = Date.now();
  const claimed = await db
    .update(friendRequests)
    .set({ recipientUserId: userId, updatedAt: now })
    .where(and(isNull(friendRequests.recipientUserId), eq(friendRequests.recipientEmail, emailLower)))
    .returning();
  return claimed.length;
}

async function ensureReciprocalContact(
  tx: Parameters<Parameters<DbInstance["transaction"]>[0]>[0],
  ownerUserId: string,
  friendUser: { id: string; name: string; email: string },
  now: number,
) {
  const existing = await tx
    .select()
    .from(userContacts)
    .where(and(eq(userContacts.userId, ownerUserId), isNull(userContacts.deletedAt)));
  const emailLower = friendUser.email.trim().toLowerCase();
  if (existing.some((c) => c.email?.toLowerCase() === emailLower)) return;
  await tx.insert(userContacts).values({
    id: newId(),
    userId: ownerUserId,
    name: friendUser.name,
    email: emailLower,
    phone: null,
    createdAt: now,
  });
}

async function recordMutualConnectionMilestone(
  tx: Parameters<Parameters<DbInstance["transaction"]>[0]>[0],
  userAId: string,
  userB: { id: string; name: string },
  userAName: string,
  now: number,
) {
  await tx.insert(friendActivity).values([
    {
      id: newId(),
      ownerId: userAId,
      friendKey: `u:${userB.id}`,
      type: "friend_connected",
      refType: "friend_request",
      refId: userB.id,
      tripId: null,
      currency: null,
      amountMinor: null,
      summary: `Connected with ${userB.name} on hisab.`,
      meta: null,
      createdAt: now,
      deletedAt: null,
    },
    {
      id: newId(),
      ownerId: userB.id,
      friendKey: `u:${userAId}`,
      type: "friend_connected",
      refType: "friend_request",
      refId: userAId,
      tripId: null,
      currency: null,
      amountMinor: null,
      summary: `Connected with ${userAName} on hisab.`,
      meta: null,
      createdAt: now,
      deletedAt: null,
    },
  ]);
}

async function dispatchInviteNotification(params: {
  sender: { id: string; name: string; lang: "en" | "hi" };
  recipientUser: { id: string; name: string; email: string; lang: "en" | "hi" } | null;
  recipientEmail: string | null;
  recipientName: string;
  invitePath: string;
  message: string | null;
}): Promise<{ emailSent: boolean }> {
  const { sender, recipientUser, recipientEmail, recipientName, invitePath, message } = params;

  if (recipientUser) {
    publishSyncEvent([recipientUser.id], {
      kind: "friend",
      resourceId: `u:${sender.id}`,
      action: "FRIEND_REQUEST_RECEIVED",
    });
    publishSyncEvent([recipientUser.id], {
      kind: "today",
      action: "FRIEND_REQUEST_RECEIVED",
    });
    await notifyUsersDirect({
      recipientUserIds: [recipientUser.id],
      channel: "group",
      title: `${sender.name} added you as a friend`,
      body: message
        ? `${sender.name}: “${message}” — Tap to accept and share expenses together.`
        : `Tap to accept ${sender.name}'s friend request on hisab.`,
      url: invitePath,
      skipEmail: true,
    });
  }

  const targetEmail = recipientUser?.email ?? recipientEmail;
  if (!targetEmail) return { emailSent: false };

  return sendFriendInviteEmail({
    senderUserId: sender.id,
    senderName: sender.name,
    recipientEmail: targetEmail,
    recipientName,
    invitePath,
    message,
    lang: recipientUser?.lang ?? sender.lang,
  });
}

export async function createOrResendFriendInvite(params: {
  db: DbInstance;
  senderUserId: string;
  name: string;
  email: string | null;
  phone: string | null;
  contactId?: string | null;
  message?: string | null;
  sendInvite?: boolean;
}): Promise<{
  requestId: string;
  connectionStatus: FriendConnectionStatus;
  inviteUrl: string;
  emailSent: boolean;
  recipientUserId: string | null;
}> {
  const { db, senderUserId } = params;
  const sender = (await db.select().from(users).where(eq(users.id, senderUserId)))[0];
  if (!sender) throw new ApiError(401, "not_signed_in");

  const cleanName = params.name.trim().slice(0, 80);
  const emailLower = params.email ? params.email.trim().toLowerCase() : null;
  const phoneClean = params.phone ? params.phone.trim().slice(0, 30) : null;
  const cleanMsg = params.message ? params.message.trim().slice(0, 240) : null;

  if (emailLower && emailLower === sender.email.toLowerCase()) {
    throw new ApiError(400, "cannot_add_self");
  }

  const recipientUser = emailLower
    ? ((await db.select().from(users).where(eq(users.email, emailLower)))[0] ?? null)
    : null;

  const now = Date.now();

  // 1. Check if recipient ALREADY sent sender a pending or accepted request
  if (recipientUser) {
    const reverseRows = await db
      .select()
      .from(friendRequests)
      .where(
        and(
          eq(friendRequests.senderUserId, recipientUser.id),
          or(
            eq(friendRequests.recipientUserId, senderUserId),
            eq(friendRequests.recipientEmail, sender.email.toLowerCase()),
          ),
        ),
      )
      .orderBy(desc(friendRequests.updatedAt));

    const acceptedReverse = reverseRows.find((r) => r.status === "accepted");
    if (acceptedReverse) {
      const inviteUrl = (await resolveStoredInviteUrl(acceptedReverse.sealedToken)) ?? friendInvitePath(acceptedReverse.id);
      return {
        requestId: acceptedReverse.id,
        connectionStatus: "connected",
        inviteUrl,
        emailSent: false,
        recipientUserId: recipientUser.id,
      };
    }

    const pendingReverse = reverseRows.find((r) => r.status === "pending");
    if (pendingReverse) {
      await db.transaction(async (tx) => {
        await tx
          .update(friendRequests)
          .set({
            status: "accepted",
            recipientUserId: senderUserId,
            respondedAt: now,
            updatedAt: now,
          })
          .where(eq(friendRequests.id, pendingReverse.id));
        await ensureReciprocalContact(tx, senderUserId, recipientUser, now);
        await ensureReciprocalContact(tx, recipientUser.id, sender, now);
        await recordMutualConnectionMilestone(tx, senderUserId, recipientUser, sender.name, now);
      });
      publishSyncEvent([senderUserId, recipientUser.id], {
        kind: "friend",
        action: "FRIEND_REQUEST_ACCEPTED",
      });
      publishSyncEvent([senderUserId, recipientUser.id], {
        kind: "today",
        action: "FRIEND_REQUEST_ACCEPTED",
      });
      await notifyUsersDirect({
        recipientUserIds: [recipientUser.id],
        channel: "group",
        title: `${sender.name} connected with you on hisab.`,
        body: `${sender.name} added you back — you are now connected as friends on hisab.`,
        url: `/friends/${encodeURIComponent(`u:${senderUserId}`)}`,
      });
      const inviteUrl = (await resolveStoredInviteUrl(pendingReverse.sealedToken)) ?? friendInvitePath(pendingReverse.id);
      return {
        requestId: pendingReverse.id,
        connectionStatus: "connected",
        inviteUrl,
        emailSent: true,
        recipientUserId: recipientUser.id,
      };
    }
  }

  // 2. Check existing outgoing requests from sender to this recipient/email/contact
  const existingOutgoing = await db
    .select()
    .from(friendRequests)
    .where(eq(friendRequests.senderUserId, senderUserId))
    .orderBy(desc(friendRequests.updatedAt));

  const matchedOutgoing = existingOutgoing.find((r) => {
    if (r.status === "cancelled") return false;
    if (recipientUser && r.recipientUserId === recipientUser.id) return true;
    if (emailLower && r.recipientEmail?.toLowerCase() === emailLower) return true;
    if (params.contactId && r.contactId === params.contactId) return true;
    return false;
  });

  if (matchedOutgoing?.status === "accepted") {
    const inviteUrl = (await resolveStoredInviteUrl(matchedOutgoing.sealedToken)) ?? friendInvitePath(matchedOutgoing.id);
    return {
      requestId: matchedOutgoing.id,
      connectionStatus: "connected",
      inviteUrl,
      emailSent: false,
      recipientUserId: matchedOutgoing.recipientUserId ?? recipientUser?.id ?? null,
    };
  }

  let reqId: string;
  let rawToken: string;

  if (matchedOutgoing && matchedOutgoing.status === "pending") {
    reqId = matchedOutgoing.id;
    const unsealed = await unsealShareToken({ sealedToken: matchedOutgoing.sealedToken });
    rawToken = unsealed ?? newId() + newId();
    const tokenHash = unsealed ? matchedOutgoing.tokenHash : await sha256(rawToken);
    const sealedToken = unsealed ? matchedOutgoing.sealedToken : await sealShareToken(rawToken);
    await db
      .update(friendRequests)
      .set({
        recipientUserId: matchedOutgoing.recipientUserId ?? recipientUser?.id ?? null,
        recipientName: cleanName,
        recipientEmail: emailLower ?? matchedOutgoing.recipientEmail,
        recipientPhone: phoneClean ?? matchedOutgoing.recipientPhone,
        contactId: params.contactId ?? matchedOutgoing.contactId,
        message: cleanMsg ?? matchedOutgoing.message,
        tokenHash,
        sealedToken,
        lastRemindedAt: params.sendInvite !== false ? now : matchedOutgoing.lastRemindedAt,
        updatedAt: now,
      })
      .where(eq(friendRequests.id, reqId));
  } else {
    reqId = newId();
    rawToken = newId() + newId();
    const tokenHash = await sha256(rawToken);
    const sealedToken = await sealShareToken(rawToken);
    await db.insert(friendRequests).values({
      id: reqId,
      senderUserId,
      recipientUserId: recipientUser?.id ?? null,
      recipientName: cleanName,
      recipientEmail: emailLower,
      recipientPhone: phoneClean,
      contactId: params.contactId ?? null,
      tokenHash,
      sealedToken,
      status: "pending",
      message: cleanMsg,
      lastRemindedAt: params.sendInvite !== false ? now : null,
      createdAt: now,
      updatedAt: now,
      respondedAt: null,
    });
  }

  const invitePath = friendInvitePath(rawToken);
  let emailSent = false;
  if (params.sendInvite !== false) {
    const dispatched = await dispatchInviteNotification({
      sender: { id: sender.id, name: sender.name, lang: sender.lang },
      recipientUser: recipientUser
        ? { id: recipientUser.id, name: recipientUser.name, email: recipientUser.email, lang: recipientUser.lang }
        : null,
      recipientEmail: emailLower,
      recipientName: cleanName,
      invitePath,
      message: cleanMsg,
    });
    emailSent = dispatched.emailSent;
  }

  publishSyncEvent([senderUserId], { kind: "friend", action: "FRIEND_REQUEST_SENT" });
  return {
    requestId: reqId,
    connectionStatus: "pending_outgoing",
    inviteUrl: invitePath,
    emailSent,
    recipientUserId: recipientUser?.id ?? null,
  };
}

export async function respondToFriendRequest(params: {
  db: DbInstance;
  viewer: typeof users.$inferSelect;
  requestRow: typeof friendRequests.$inferSelect;
  action: "accept" | "decline";
}): Promise<{ ok: true; status: "accepted" | "declined"; friendKey: string }> {
  const { db, viewer, requestRow, action } = params;

  if (requestRow.senderUserId === viewer.id) {
    throw new ApiError(403, "cannot_accept_own_invite");
  }
  if (requestRow.status === "cancelled") {
    throw new ApiError(404, "not_found");
  }
  if (requestRow.status !== "pending") {
    if (requestRow.recipientUserId && requestRow.recipientUserId !== viewer.id) {
      throw new ApiError(409, "invite_already_claimed");
    }
    return {
      ok: true,
      status: requestRow.status === "accepted" ? "accepted" : "declined",
      friendKey: `u:${requestRow.senderUserId}`,
    };
  }

  const sender = (await db.select().from(users).where(eq(users.id, requestRow.senderUserId)))[0];
  if (!sender) throw new ApiError(404, "not_found");

  const nextStatus: "accepted" | "declined" = action === "accept" ? "accepted" : "declined";
  const now = Date.now();
  const viewerEmailLower = viewer.email.trim().toLowerCase();

  await db.transaction(async (tx) => {
    await tx
      .update(friendRequests)
      .set({
        status: nextStatus,
        recipientUserId: viewer.id,
        respondedAt: now,
        updatedAt: now,
      })
      .where(eq(friendRequests.id, requestRow.id));

    if (nextStatus === "accepted") {
      // Ensure recipient sees sender immediately in Friends / Home / Quick Tab
      await ensureReciprocalContact(tx, viewer.id, sender, now);

      // Ensure sender's saved contact links to the accepting user cleanly (even for phone-only invites)
      if (requestRow.contactId) {
        const senderContact = (
          await tx.select().from(userContacts).where(eq(userContacts.id, requestRow.contactId))
        )[0];
        if (senderContact && !senderContact.email) {
          await tx
            .update(userContacts)
            .set({ email: viewerEmailLower })
            .where(eq(userContacts.id, senderContact.id));
        }
      } else {
        await ensureReciprocalContact(tx, sender.id, viewer, now);
      }

      await recordMutualConnectionMilestone(tx, sender.id, viewer, sender.name, now);
    }
  });

  publishSyncEvent([sender.id, viewer.id], {
    kind: "friend",
    resourceId: `u:${viewer.id}`,
    action: nextStatus === "accepted" ? "FRIEND_REQUEST_ACCEPTED" : "FRIEND_REQUEST_DECLINED",
  });
  publishSyncEvent([sender.id, viewer.id], {
    kind: "today",
    resourceId: requestRow.id,
    action: nextStatus === "accepted" ? "FRIEND_REQUEST_ACCEPTED" : "FRIEND_REQUEST_DECLINED",
  });

  if (nextStatus === "accepted") {
    await notifyUsersDirect({
      recipientUserIds: [sender.id],
      channel: "group",
      title: `${viewer.name} accepted your friend request`,
      body: `You and ${viewer.name} are now connected on hisab. Split bills, log Quick Tabs, or track Udhaar together.`,
      emailSubject: `${viewer.name} accepted your friend request on hisab.`,
      url: `/friends/${encodeURIComponent(`u:${viewer.id}`)}`,
    });
  }

  return {
    ok: true,
    status: nextStatus,
    friendKey: `u:${sender.id}`,
  };
}

export async function loadFriendRequestsFeed(db: DbInstance, userId: string): Promise<FriendRequestsFeed> {
  const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
  if (!viewer) throw new ApiError(401, "not_signed_in");

  await claimPendingFriendRequestsForUser(db, userId, viewer.email);
  const viewerEmailLower = viewer.email.trim().toLowerCase();

  const rows = await db
    .select()
    .from(friendRequests)
    .where(
      and(
        or(
          eq(friendRequests.senderUserId, userId),
          eq(friendRequests.recipientUserId, userId),
          eq(friendRequests.recipientEmail, viewerEmailLower),
        ),
      ),
    )
    .orderBy(desc(friendRequests.updatedAt));

  const otherUserIds = new Set<string>();
  const otherEmails = new Set<string>();
  for (const r of rows) {
    if (r.senderUserId !== userId) otherUserIds.add(r.senderUserId);
    if (r.recipientUserId && r.recipientUserId !== userId) otherUserIds.add(r.recipientUserId);
    if (r.recipientEmail) otherEmails.add(r.recipientEmail.toLowerCase());
  }

  const userById = new Map<string, typeof users.$inferSelect>();
  const userByEmail = new Map<string, typeof users.$inferSelect>();
  if (otherUserIds.size > 0 || otherEmails.size > 0) {
    const conds = [];
    if (otherUserIds.size > 0) conds.push(inArray(users.id, [...otherUserIds]));
    if (otherEmails.size > 0) conds.push(inArray(users.email, [...otherEmails]));
    const matched = await db.select().from(users).where(conds.length > 1 ? or(...conds) : conds[0]!);
    for (const u of matched) {
      userById.set(u.id, u);
      userByEmail.set(u.email.toLowerCase(), u);
    }
  }

  const incoming: FriendRequestItem[] = [];
  const outgoing: FriendRequestItem[] = [];

  for (const r of rows) {
    if (r.status === "cancelled") continue;
    if (r.senderUserId === userId) {
      const recUser =
        (r.recipientUserId ? userById.get(r.recipientUserId) : undefined) ??
        (r.recipientEmail ? userByEmail.get(r.recipientEmail.toLowerCase()) : undefined);
      const fk = canonicalFriendKey({
        userId: recUser?.id ?? r.recipientUserId,
        email: r.recipientEmail ?? recUser?.email,
        name: r.recipientName,
      });
      outgoing.push({
        id: r.id,
        direction: "outgoing",
        status: r.status as FriendRequestStatus,
        otherUserId: recUser?.id ?? r.recipientUserId ?? null,
        otherName: r.status === "accepted" && recUser ? recUser.name : r.recipientName,
        otherEmail: recUser?.email ?? r.recipientEmail,
        otherPhone: r.recipientPhone,
        otherAvatar: recUser?.avatar ?? null,
        friendKey: fk,
        message: r.message,
        inviteUrl: r.status === "pending" ? await resolveStoredInviteUrl(r.sealedToken) : null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        respondedAt: r.respondedAt,
        lastRemindedAt: r.lastRemindedAt,
      });
    } else {
      const senderUser = userById.get(r.senderUserId);
      if (!senderUser) continue;
      incoming.push({
        id: r.id,
        direction: "incoming",
        status: r.status as FriendRequestStatus,
        otherUserId: senderUser.id,
        otherName: senderUser.name,
        otherEmail: senderUser.email,
        otherPhone: null,
        otherAvatar: senderUser.avatar ?? null,
        friendKey: `u:${senderUser.id}`,
        message: r.message,
        inviteUrl: null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        respondedAt: r.respondedAt,
        lastRemindedAt: r.lastRemindedAt,
      });
    }
  }

  return { incoming, outgoing };
}

export function mountFriendInviteRoutes(app: Hono<ServiceEnv>) {
  app.get("/ledger/friend-requests", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    return c.json<FriendRequestsFeed>(await loadFriendRequestsFeed(db, userId));
  });

  app.post("/ledger/friend-requests", async (c) => {
    const userId = requireUserId(c);
    const body = await readBody(c, contactInputSchema);
    const db = await getDb();
    const email = body.email ? body.email.trim().toLowerCase() : null;
    const phone = body.phone ? body.phone.trim() : null;
    const now = Date.now();

    const existingContacts = await db
      .select()
      .from(userContacts)
      .where(and(eq(userContacts.userId, userId), isNull(userContacts.deletedAt)));
    let contact = email
      ? existingContacts.find((ct) => ct.email?.toLowerCase() === email)
      : existingContacts.find((ct) => ct.name.trim().toLowerCase() === body.name.trim().toLowerCase() && (ct.phone ?? null) === phone);

    if (!contact) {
      const contactId = newId();
      await db.insert(userContacts).values({
        id: contactId,
        userId,
        name: body.name.trim(),
        email,
        phone,
        createdAt: now,
      });
      contact = (await db.select().from(userContacts).where(eq(userContacts.id, contactId)))[0]!;
    }

    const invite = await createOrResendFriendInvite({
      db,
      senderUserId: userId,
      name: body.name,
      email,
      phone,
      contactId: contact.id,
      message: body.message ?? null,
      sendInvite: body.sendInvite !== false,
    });

    const friendKey = canonicalFriendKey({
      userId: invite.recipientUserId,
      email,
      name: body.name,
    });

    return c.json(
      {
        id: invite.requestId,
        contactId: contact.id,
        friendKey,
        requestId: invite.requestId,
        connectionStatus: invite.connectionStatus,
        inviteUrl: invite.inviteUrl,
        emailSent: invite.emailSent,
      },
      201,
    );
  });

  app.post("/ledger/friend-requests/:id/accept", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    await claimPendingFriendRequestsForUser(db, userId, viewer.email);

    const row = (await db.select().from(friendRequests).where(eq(friendRequests.id, id)))[0];
    if (!row) throw new ApiError(404, "not_found");
    const viewerEmail = viewer.email.trim().toLowerCase();
    const isTarget =
      row.recipientUserId === userId || (row.recipientEmail && row.recipientEmail.toLowerCase() === viewerEmail);
    if (!isTarget) throw new ApiError(403, "forbidden");

    return c.json(await respondToFriendRequest({ db, viewer, requestRow: row, action: "accept" }));
  });

  app.post("/ledger/friend-requests/:id/decline", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    await claimPendingFriendRequestsForUser(db, userId, viewer.email);

    const row = (await db.select().from(friendRequests).where(eq(friendRequests.id, id)))[0];
    if (!row) throw new ApiError(404, "not_found");
    const viewerEmail = viewer.email.trim().toLowerCase();
    const isTarget =
      row.recipientUserId === userId || (row.recipientEmail && row.recipientEmail.toLowerCase() === viewerEmail);
    if (!isTarget) throw new ApiError(403, "forbidden");

    return c.json(await respondToFriendRequest({ db, viewer, requestRow: row, action: "decline" }));
  });

  app.post("/ledger/friend-requests/:id/cancel", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(friendRequests).where(eq(friendRequests.id, id)))[0];
    if (!row || row.senderUserId !== userId) throw new ApiError(404, "not_found");
    if (row.status !== "pending") return c.json({ ok: true, status: row.status });
    const now = Date.now();
    await db.update(friendRequests).set({ status: "cancelled", updatedAt: now }).where(eq(friendRequests.id, id));
    const syncTargets = [userId, ...(row.recipientUserId ? [row.recipientUserId] : [])];
    publishSyncEvent(syncTargets, { kind: "friend", action: "FRIEND_REQUEST_CANCELLED" });
    publishSyncEvent(syncTargets, { kind: "today", action: "FRIEND_REQUEST_CANCELLED" });
    return c.json({ ok: true, status: "cancelled" });
  });

  app.post("/ledger/friend-requests/:id/resend", async (c) => {
    const userId = requireUserId(c);
    const id = c.req.param("id");
    const db = await getDb();
    const row = (await db.select().from(friendRequests).where(eq(friendRequests.id, id)))[0];
    if (!row || row.senderUserId !== userId) throw new ApiError(404, "not_found");
    if (row.status !== "pending") throw new ApiError(409, "invite_already_resolved");
    const now = Date.now();
    if (row.lastRemindedAt && now - row.lastRemindedAt < RESEND_COOLDOWN_MS) {
      throw new ApiError(429, "rate_limited");
    }

    const sender = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!sender) throw new ApiError(401, "not_signed_in");
    const unsealed = await unsealShareToken({ sealedToken: row.sealedToken });
    const rawToken = unsealed ?? newId() + newId();
    const tokenHash = unsealed ? row.tokenHash : await sha256(rawToken);
    const sealedToken = unsealed ? row.sealedToken : await sealShareToken(rawToken);
    await db
      .update(friendRequests)
      .set({ tokenHash, sealedToken, lastRemindedAt: now, updatedAt: now })
      .where(eq(friendRequests.id, row.id));

    const recipientUser = row.recipientUserId
      ? ((await db.select().from(users).where(eq(users.id, row.recipientUserId)))[0] ?? null)
      : row.recipientEmail
        ? ((await db.select().from(users).where(eq(users.email, row.recipientEmail)))[0] ?? null)
        : null;

    const invitePath = friendInvitePath(rawToken);
    const dispatched = await dispatchInviteNotification({
      sender: { id: sender.id, name: sender.name, lang: sender.lang },
      recipientUser: recipientUser
        ? { id: recipientUser.id, name: recipientUser.name, email: recipientUser.email, lang: recipientUser.lang }
        : null,
      recipientEmail: row.recipientEmail,
      recipientName: row.recipientName,
      invitePath,
      message: row.message,
    });
    return c.json({ ok: true, inviteUrl: invitePath, emailSent: dispatched.emailSent });
  });

  // Public preview for friend invite links (/friend-invite/:token)
  app.get("/public/friend-invite/:token", async (c) => {
    c.header("X-Robots-Tag", "noindex, nofollow");
    c.header("Cache-Control", "no-store");
    const token = c.req.param("token");
    const tokenHash = await sha256(token);
    const db = await getDb();
    const row = (await db.select().from(friendRequests).where(eq(friendRequests.tokenHash, tokenHash)))[0];
    if (!row || row.status === "cancelled") throw new ApiError(404, "not_found");
    const sender = (await db.select().from(users).where(eq(users.id, row.senderUserId)))[0];
    if (!sender) throw new ApiError(404, "not_found");

    const viewerId = c.get("userId") ?? null;
    const isSelf = viewerId === row.senderUserId;
    const claimedByOther = Boolean(row.recipientUserId && viewerId && row.recipientUserId !== viewerId && !isSelf);
    const canRespond = Boolean(viewerId && !isSelf && row.status === "pending" && !claimedByOther);

    return c.json<PublicFriendInviteDetail>({
      kind: "friend_invite",
      requestId: row.id,
      status: row.status as FriendRequestStatus,
      senderName: sender.name,
      senderAvatar: sender.avatar ?? null,
      recipientName: row.recipientName,
      recipientEmailHint: maskEmailHint(row.recipientEmail),
      hasEmail: Boolean(row.recipientEmail),
      message: row.message,
      senderFriendKey: viewerId && !isSelf ? `u:${sender.id}` : null,
      isSelf,
      canRespond,
      createdAt: row.createdAt,
      respondedAt: row.respondedAt,
    });
  });

  // Respond via invite token (logged-in user redirected back after login/registration)
  app.post("/ledger/friend-invites/:token/respond", async (c) => {
    const userId = requireUserId(c);
    const token = c.req.param("token");
    const body = await readBody(c, friendInviteRespondSchema);
    const tokenHash = await sha256(token);
    const db = await getDb();
    const viewer = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!viewer) throw new ApiError(401, "not_signed_in");
    const row = (await db.select().from(friendRequests).where(eq(friendRequests.tokenHash, tokenHash)))[0];
    if (!row) throw new ApiError(404, "not_found");

    return c.json(await respondToFriendRequest({ db, viewer, requestRow: row, action: body.action }));
  });
}
