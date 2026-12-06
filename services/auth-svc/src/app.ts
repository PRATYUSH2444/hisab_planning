import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { LANGS, PAYMENT_RAILS, type AppConfig, type Lang, type PaymentRail, type User } from "@hisab/contracts";
import { isCurrency } from "@hisab/core";
import { emailOtps, friendRequests, getDb, loans, publicLinks, receiptBlobs, sessions, tripMembers, userContacts, users } from "@hisab/db";
import { emailConfigured, sendLoginCode } from "@hisab/notify-svc";
import {
  ApiError,
  attachErrorHandler,
  cacheIncr,
  clientIpFromReq,
  newId,
  publishSyncEvent,
  readRawJson,
  requireUserId,
  sha256,
  type ServiceEnv,
} from "@hisab/service-kit";
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASS, seedDemoWorkspaceIfEmpty } from "./demoSeed";

const COOKIE = "hisab_session";
const SESSION_MS = 60 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RESEND_MS = 30 * 1000;
const CODE_MAX_ATTEMPTS = 5;

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const appleKeys = createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"));

export function toUser(row: typeof users.$inferSelect): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    lang: row.lang,
    currency: row.currency,
    avatar: row.avatar ?? null,
    upiId: row.upiId ?? null,
    paymentRail: row.paymentRail ?? (row.upiId ? "upi" : null),
    paymentQrKey: row.paymentQrKey ?? null,
    monthlyAllowanceMinor: row.monthlyAllowanceMinor ?? null,
    categoryBudgets: row.categoryBudgets ?? {},
    notifyGroup: row.notifyGroup,
    notifyExpense: row.notifyExpense,
    notifyPayment: row.notifyPayment,
    hasSeenTour: Boolean(row.hasSeenTour),
    hasPassword: Boolean(row.passwordHash),
  };
}

function langOf(v: unknown): Lang {
  return LANGS.includes(v as Lang) ? (v as Lang) : "en";
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hashHex] = stored.split(":");
  if (!salt || !hashHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

async function claimOpenSeats(db: Awaited<ReturnType<typeof getDb>>, user: typeof users.$inferSelect) {
  const emailLower = user.email.trim().toLowerCase();
  const openSeats = await db
    .select()
    .from(tripMembers)
    .where(and(isNull(tripMembers.userId), sql`LOWER(${tripMembers.email}) = ${emailLower}`));
  for (const seat of openSeats) {
    const existing = await db
      .select()
      .from(tripMembers)
      .where(and(eq(tripMembers.tripId, seat.tripId), eq(tripMembers.userId, user.id)));
    if (existing.length === 0) {
      await db.update(tripMembers).set({ userId: user.id }).where(eq(tripMembers.id, seat.id));
    }
  }

  // Link any pending/previous friend requests addressed to this email to the signed-in user
  const now = Date.now();
  const claimedRequests = await db
    .update(friendRequests)
    .set({ recipientUserId: user.id, updatedAt: now })
    .where(and(isNull(friendRequests.recipientUserId), eq(friendRequests.recipientEmail, emailLower)))
    .returning();
  if (claimedRequests.length > 0) {
    publishSyncEvent([user.id], { kind: "friend", action: "FRIEND_REQUEST_LINKED" });
    publishSyncEvent([user.id], { kind: "today", action: "FRIEND_REQUEST_LINKED" });
  }

  // Link any pending/unclaimed Udhaar loans addressed to this email
  const [claimedLenderLoans, claimedBorrowerLoans] = await Promise.all([
    db
      .update(loans)
      .set({ lenderUserId: user.id, updatedAt: now })
      .where(and(isNull(loans.lenderUserId), sql`LOWER(${loans.lenderEmail}) = ${emailLower}`))
      .returning(),
    db
      .update(loans)
      .set({ borrowerUserId: user.id, updatedAt: now })
      .where(and(isNull(loans.borrowerUserId), sql`LOWER(${loans.borrowerEmail}) = ${emailLower}`))
      .returning(),
  ]);
  if (claimedLenderLoans.length > 0 || claimedBorrowerLoans.length > 0) {
    publishSyncEvent([user.id], { kind: "friend", action: "LOANS_CLAIMED" });
    publishSyncEvent([user.id], { kind: "today", action: "LOANS_CLAIMED" });
  }
}

function nameFromEmail(address: string): string {
  const words = address.split("@")[0]!.split(/[._+-]+/).filter(Boolean);
  const name = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
  return name || address;
}

function isHttpsReq(c: Context<ServiceEnv>): boolean {
  const fwdProto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (fwdProto) return fwdProto === "https";
  return new URL(c.req.url).protocol === "https:";
}

async function checkAuthRateLimit(c: Context<ServiceEnv>, bucket: string, limitPerMin: number) {
  if (process.env.VITEST === "true") return;
  const ip = clientIpFromReq(c);
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const count = await cacheIncr(`rl:auth:${bucket}:${ip}:${minuteBucket}`, 70);
  if (count > limitPerMin) throw new ApiError(429, "rate_limited");
}

async function verifyTurnstileIfConfigured(c: Context<ServiceEnv>, token: unknown) {
  const secret = process.env.CLOUDFLARE_TURNSTILE_SECRET?.trim();
  if (!secret || process.env.VITEST === "true") return;
  if (typeof token !== "string" || !token.trim()) throw new ApiError(400, "captcha_required");
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token.trim());
  const ip = clientIpFromReq(c);
  if (ip && ip !== "unknown") form.set("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  const json = (res ? await res.json().catch(() => null) : null) as { success?: boolean } | null;
  if (!json?.success) throw new ApiError(400, "captcha_failed");
}

async function startSession(c: Context<ServiceEnv>, userId: string): Promise<string> {
  const db = await getDb();
  const token = newId() + newId();
  const now = Date.now();
  await db.insert(sessions).values({
    id: await sha256(token),
    userId,
    expiresAt: now + SESSION_MS,
    createdAt: now,
  });
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: isHttpsReq(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_MS / 1000,
  });
  return token;
}

async function findOrCreateUser(who: { email: string; name: string; googleSub?: string; appleSub?: string; lang: Lang }) {
  const db = await getDb();
  let user = who.googleSub
    ? (await db.select().from(users).where(eq(users.googleSub, who.googleSub)))[0]
    : who.appleSub
      ? (await db.select().from(users).where(eq(users.appleSub, who.appleSub)))[0]
      : undefined;

  if (!user) {
    user = (await db.select().from(users).where(eq(users.email, who.email)))[0];
    if (user) {
      if (who.googleSub && !user.googleSub) {
        await db.update(users).set({ googleSub: who.googleSub }).where(eq(users.id, user.id));
      }
      if (who.appleSub && !user.appleSub) {
        await db.update(users).set({ appleSub: who.appleSub }).where(eq(users.id, user.id));
      }
    }
  }

  if (!user) {
    const id = newId();
    await db.insert(users).values({
      id,
      email: who.email,
      name: who.name,
      googleSub: who.googleSub ?? null,
      appleSub: who.appleSub ?? null,
      lang: who.lang,
      createdAt: Date.now(),
    });
    user = (await db.select().from(users).where(eq(users.id, id)))[0]!;
  }

  await claimOpenSeats(db, user);

  return user;
}

export async function resolveSessionUser(token: string | undefined) {
  if (!token) return null;
  const db = await getDb();
  const hash = await sha256(token);
  const rows = await db
    .select({ user: users, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, hash));
  const row = rows[0];
  if (!row || row.expiresAt <= Date.now()) return null;
  return row.user;
}

export function createAuthApp() {
  const app = new Hono<ServiceEnv>();

  if (process.env.VITEST !== "true") {
    void getDb().catch((err) => console.error("[auth-svc] DB warmup error:", err));
  }

  const ensureDemoUser = async (lang: Lang) => {
    const db = await getDb();
    let user = (await db.select().from(users).where(eq(users.email, DEMO_EMAIL)))[0];
    if (!user) {
      const id = newId();
      await db.insert(users).values({
        id,
        email: DEMO_EMAIL,
        name: DEMO_NAME,
        passwordHash: hashPassword(DEMO_PASS),
        lang,
        upiId: "demo.explorer@okicici",
        createdAt: Date.now(),
      });
      user = (await db.select().from(users).where(eq(users.id, id)))[0]!;
    } else if (!user.passwordHash) {
      await db.update(users).set({ passwordHash: hashPassword(DEMO_PASS) }).where(eq(users.id, user.id));
    }
    await seedDemoWorkspaceIfEmpty(db, user.id);
    return user;
  };

  app.get("/health", (c) => c.json({ ok: true, service: "auth-svc" }));

  app.get("/config", (c) =>
    c.json<AppConfig>({
      googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || null,
      appleClientId: process.env.APPLE_CLIENT_ID?.trim() || null,
      emailLogin: emailConfigured() || process.env.DEV_LOGIN === "1" || process.env.NODE_ENV !== "production",
      passwordLogin: true,
      demoLogin: process.env.DISABLE_DEMO_LOGIN !== "1",
      turnstileSiteKey: process.env.CLOUDFLARE_TURNSTILE_SITE_KEY ?? null,
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() || null,
    }),
  );

  app.post("/auth/register", async (c) => {
    await checkAuthRateLimit(c, "register", 15);
    const body = await readRawJson(c);
    await verifyTurnstileIfConfigured(c, body.turnstileToken);
    if (typeof body.email !== "string") throw new ApiError(400, "invalid_email");
    const address = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new ApiError(400, "invalid_email");
    if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
      throw new ApiError(400, "password_too_short");
    }

    const db = await getDb();
    const existing = (await db.select().from(users).where(eq(users.email, address)))[0];
    if (existing) throw new ApiError(409, "email_taken");

    const id = newId();
    const displayName =
      typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : nameFromEmail(address);
    await db.insert(users).values({
      id,
      email: address,
      name: displayName,
      passwordHash: hashPassword(body.password),
      lang: langOf(body.lang),
      createdAt: Date.now(),
    });
    const user = (await db.select().from(users).where(eq(users.id, id)))[0]!;
    await claimOpenSeats(db, user);
    const token = await startSession(c, user.id);
    return c.json({ ...toUser(user), token }, 201);
  });

  app.post("/auth/login", async (c) => {
    await checkAuthRateLimit(c, "login", 20);
    const body = await readRawJson(c);
    if (typeof body.email !== "string" || typeof body.password !== "string") {
      throw new ApiError(401, "invalid_credentials");
    }
    const address = body.email.trim().toLowerCase();
    if (!address || !body.password) throw new ApiError(401, "invalid_credentials");

    // Support direct login with advertised demo credentials unless demo is explicitly disabled
    if (process.env.DISABLE_DEMO_LOGIN !== "1" && address === DEMO_EMAIL && body.password === DEMO_PASS) {
      const user = await ensureDemoUser(langOf(body.lang));
      const token = await startSession(c, user.id);
      return c.json({ ...toUser(user), token });
    }

    const db = await getDb();
    const user = (await db.select().from(users).where(eq(users.email, address)))[0];
    if (!user || !user.passwordHash || !verifyPassword(body.password, user.passwordHash)) {
      throw new ApiError(401, "invalid_credentials");
    }
    await claimOpenSeats(db, user);
    const token = await startSession(c, user.id);
    return c.json({ ...toUser(user), token });
  });

  app.post("/auth/demo", async (c) => {
    if (process.env.DISABLE_DEMO_LOGIN === "1") throw new ApiError(403, "demo_disabled");
    await checkAuthRateLimit(c, "demo", 20);
    const body = (await readRawJson(c).catch(() => ({}))) as Record<string, unknown>;
    const user = await ensureDemoUser(langOf(body.lang));
    const token = await startSession(c, user.id);
    return c.json({ ...toUser(user), token });
  });

  app.post("/auth/google", async (c) => {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!clientId) throw new ApiError(503, "google_login_unavailable");
    const body = await readRawJson(c);
    if (typeof body.credential !== "string") throw new ApiError(400, "invalid_input");

    const { payload } = await jwtVerify(body.credential, googleKeys, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: clientId,
    }).catch(() => {
      throw new ApiError(401, "google_token_invalid");
    });

    if (typeof payload.sub !== "string" || typeof payload.email !== "string" || payload.email_verified !== true) {
      throw new ApiError(401, "google_token_invalid");
    }
    const address = payload.email.toLowerCase();
    const user = await findOrCreateUser({
      email: address,
      name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim().slice(0, 80) : nameFromEmail(address),
      googleSub: payload.sub,
      lang: langOf(body.lang),
    });
    const token = await startSession(c, user.id);
    return c.json({ ...toUser(user), token });
  });

  app.post("/auth/apple", async (c) => {
    const clientId = process.env.APPLE_CLIENT_ID;
    if (!clientId) throw new ApiError(503, "apple_login_unavailable");
    const body = await readRawJson(c);
    if (typeof body.identityToken !== "string") throw new ApiError(400, "invalid_input");

    const { payload } = await jwtVerify(body.identityToken, appleKeys, {
      issuer: "https://appleid.apple.com",
      audience: clientId,
    }).catch(() => {
      throw new ApiError(401, "apple_token_invalid");
    });

    const emailVerified = payload.email_verified === true || payload.email_verified === "true";
    if (typeof payload.sub !== "string" || typeof payload.email !== "string" || !emailVerified) {
      throw new ApiError(401, "apple_token_invalid");
    }
    const address = payload.email.toLowerCase();
    const user = await findOrCreateUser({
      email: address,
      name: typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : nameFromEmail(address),
      appleSub: payload.sub,
      lang: langOf(body.lang),
    });
    const token = await startSession(c, user.id);
    return c.json({ ...toUser(user), token });
  });

  app.post("/auth/email/start", async (c) => {
    await checkAuthRateLimit(c, "otp_start", 10);
    const dev = process.env.DEV_LOGIN === "1" || process.env.NODE_ENV !== "production";
    if (!emailConfigured() && !dev) throw new ApiError(503, "email_login_unavailable");
    const body = await readRawJson(c);
    await verifyTurnstileIfConfigured(c, body.turnstileToken);
    if (typeof body.email !== "string") throw new ApiError(400, "invalid_email");
    const address = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new ApiError(400, "invalid_email");

    const db = await getDb();
    const now = Date.now();
    const existing = (await db.select().from(emailOtps).where(eq(emailOtps.email, address)))[0];
    if (existing && now - existing.sentAt < CODE_RESEND_MS) throw new ApiError(429, "code_too_soon");

    const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
    const hash = await sha256(`${address}:${code}`);
    await db
      .insert(emailOtps)
      .values({ email: address, codeHash: hash, expiresAt: now + CODE_TTL_MS, attempts: 0, sentAt: now })
      .onConflictDoUpdate({
        target: emailOtps.email,
        set: { codeHash: hash, expiresAt: now + CODE_TTL_MS, attempts: 0, sentAt: now },
      });

    if (emailConfigured()) {
      if (!(await sendLoginCode(address, code, langOf(body.lang)))) throw new ApiError(502, "email_failed");
      return c.json({});
    }
    return c.json({ devCode: code });
  });

  app.post("/auth/email/verify", async (c) => {
    const body = await readRawJson(c);
    if (typeof body.email !== "string" || typeof body.code !== "string") throw new ApiError(400, "invalid_input");
    const address = body.email.trim().toLowerCase();
    const code = body.code.trim();
    const db = await getDb();

    const row = (await db.select().from(emailOtps).where(eq(emailOtps.email, address)))[0];
    if (!row || row.expiresAt < Date.now()) throw new ApiError(400, "code_expired");
    if (row.attempts >= CODE_MAX_ATTEMPTS) throw new ApiError(400, "code_too_many_attempts");
    if (row.codeHash !== (await sha256(`${address}:${code}`))) {
      await db.update(emailOtps).set({ attempts: row.attempts + 1 }).where(eq(emailOtps.email, address));
      throw new ApiError(400, "code_wrong");
    }
    await db.delete(emailOtps).where(eq(emailOtps.email, address));

    const user = await findOrCreateUser({ email: address, name: nameFromEmail(address), lang: langOf(body.lang) });
    const token = await startSession(c, user.id);
    return c.json({ ...toUser(user), token });
  });

  app.post("/auth/password/reset", async (c) => {
    await checkAuthRateLimit(c, "pw_reset", 10);
    const body = await readRawJson(c);
    if (typeof body.email !== "string" || typeof body.code !== "string" || typeof body.newPassword !== "string") {
      throw new ApiError(400, "invalid_input");
    }
    const address = body.email.trim().toLowerCase();
    const code = body.code.trim();
    const newPassword = body.newPassword;
    if (!address || !code) throw new ApiError(400, "invalid_input");
    if (newPassword.length < 8 || newPassword.length > 128) throw new ApiError(400, "password_too_short");

    const db = await getDb();
    const otpRow = (await db.select().from(emailOtps).where(eq(emailOtps.email, address)))[0];
    if (!otpRow || otpRow.expiresAt < Date.now()) throw new ApiError(400, "code_expired");
    if (otpRow.attempts >= CODE_MAX_ATTEMPTS) throw new ApiError(400, "code_too_many_attempts");
    if (otpRow.codeHash !== (await sha256(`${address}:${code}`))) {
      await db.update(emailOtps).set({ attempts: otpRow.attempts + 1 }).where(eq(emailOtps.email, address));
      throw new ApiError(400, "code_wrong");
    }

    const user = (await db.select().from(users).where(eq(users.email, address)))[0];
    if (!user || user.email.startsWith("deleted.")) throw new ApiError(404, "not_found");

    const nextHash = hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx.delete(emailOtps).where(eq(emailOtps.email, address));
      await tx.update(users).set({ passwordHash: nextHash }).where(eq(users.id, user.id));
      await tx.delete(sessions).where(eq(sessions.userId, user.id));
    });

    await claimOpenSeats(db, user);
    const token = await startSession(c, user.id);
    return c.json({ ...toUser({ ...user, passwordHash: nextHash }), token });
  });

  app.post("/auth/password/change", async (c) => {
    const userId = requireUserId(c);
    await checkAuthRateLimit(c, "pw_change", 12);
    const body = await readRawJson(c);
    if (typeof body.newPassword !== "string") throw new ApiError(400, "invalid_input");
    const newPassword = body.newPassword;
    if (newPassword.length < 8 || newPassword.length > 128) throw new ApiError(400, "password_too_short");

    const db = await getDb();
    const user = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!user) throw new ApiError(401, "not_signed_in");

    if (user.passwordHash) {
      if (typeof body.currentPassword !== "string" || !verifyPassword(body.currentPassword, user.passwordHash)) {
        throw new ApiError(401, "invalid_credentials");
      }
    }

    const rawTok = c.req.header("authorization")?.replace(/^Bearer\s+/i, "").trim() || getCookie(c, COOKIE);
    const curHash = rawTok ? await sha256(rawTok) : null;
    const nextHash = hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: nextHash }).where(eq(users.id, userId));
      if (body.signOutOthers === true && curHash) {
        await tx.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, curHash)));
      }
    });
    return c.json({ ok: true, hasPassword: true });
  });

  app.get("/auth/sessions", async (c) => {
    const userId = requireUserId(c);
    const rawTok = c.req.header("authorization")?.replace(/^Bearer\s+/i, "").trim() || getCookie(c, COOKIE);
    const curHash = rawTok ? await sha256(rawTok) : null;
    const db = await getDb();
    const now = Date.now();
    const rows = await db
      .select({ id: sessions.id, createdAt: sessions.createdAt, expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, now)))
      .orderBy(desc(sessions.createdAt));
    return c.json({
      count: rows.length,
      sessions: rows.map((r) => ({
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
        isCurrent: Boolean(curHash && r.id === curHash),
      })),
    });
  });

  app.post("/auth/sessions/revoke-others", async (c) => {
    const userId = requireUserId(c);
    const rawTok = c.req.header("authorization")?.replace(/^Bearer\s+/i, "").trim() || getCookie(c, COOKIE);
    if (!rawTok) throw new ApiError(400, "invalid_session");
    const curHash = await sha256(rawTok);
    const db = await getDb();
    const deleted = await db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.id, curHash)))
      .returning();
    return c.json({ ok: true, revokedCount: deleted.length });
  });

  app.post("/auth/logout", async (c) => {
    const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const token = bearer || getCookie(c, COOKIE);
    if (token) {
      const db = await getDb();
      await db.delete(sessions).where(eq(sessions.id, await sha256(token)));
    }
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({});
  });

  app.get("/auth/session", async (c) => {
    const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const token = bearer || getCookie(c, COOKIE);
    const user = await resolveSessionUser(token);
    return c.json<{ user: User | null }>({ user: user ? toUser(user) : null });
  });

  app.get("/me", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const row = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!row) throw new ApiError(401, "not_signed_in");
    return c.json(toUser(row));
  });

  app.patch("/me", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const u = (await db.select().from(users).where(eq(users.id, userId)))[0];
    if (!u) throw new ApiError(401, "not_signed_in");

    const body = await readRawJson(c);
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : u.name;
    const lang = body.lang === undefined ? u.lang : langOf(body.lang);
    const currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : u.currency;
    if (!isCurrency(currency)) throw new ApiError(400, "invalid_input");

    const avatar = body.avatar === undefined ? u.avatar : body.avatar ? String(body.avatar).slice(0, 64) : null;
    const upiId = body.upiId === undefined ? u.upiId : body.upiId ? String(body.upiId).trim().slice(0, 80) : null;
    const paymentRail: PaymentRail | null =
      body.paymentRail === undefined
        ? (u.paymentRail ?? (upiId ? "upi" : null))
        : body.paymentRail === null
          ? null
          : PAYMENT_RAILS.includes(body.paymentRail as PaymentRail)
            ? (body.paymentRail as PaymentRail)
            : (() => {
                throw new ApiError(400, "invalid_input");
              })();

    let paymentQrKey = u.paymentQrKey ?? null;
    if (body.paymentQrKey !== undefined) {
      if (body.paymentQrKey === null || body.paymentQrKey === "") {
        paymentQrKey = null;
      } else if (typeof body.paymentQrKey === "string") {
        const key = body.paymentQrKey.trim().slice(0, 255);
        const owned = (
          await db
            .select({ key: receiptBlobs.key })
            .from(receiptBlobs)
            .where(and(eq(receiptBlobs.key, key), eq(receiptBlobs.uploadedBy, u.id), isNull(receiptBlobs.deletedAt)))
        )[0];
        if (!owned) throw new ApiError(403, "forbidden");
        paymentQrKey = key;
      } else {
        throw new ApiError(400, "invalid_input");
      }
    }

    const pushToken = body.pushToken === undefined ? u.pushToken : body.pushToken ? String(body.pushToken).trim().slice(0, 2000) : null;
    const monthlyAllowanceMinor =
      body.monthlyAllowanceMinor === undefined
        ? u.monthlyAllowanceMinor
        : body.monthlyAllowanceMinor === null
          ? null
          : typeof body.monthlyAllowanceMinor === "number" &&
              Number.isFinite(body.monthlyAllowanceMinor) &&
              body.monthlyAllowanceMinor >= 0
            ? Math.round(body.monthlyAllowanceMinor)
            : u.monthlyAllowanceMinor;

    let categoryBudgets: Record<string, number> = { ...(u.categoryBudgets ?? {}) };
    if (body.categoryBudgets !== undefined) {
      if (body.categoryBudgets === null) {
        categoryBudgets = {};
      } else if (typeof body.categoryBudgets === "object" && !Array.isArray(body.categoryBudgets)) {
        const cleaned: Record<string, number> = {};
        for (const [k, v] of Object.entries(body.categoryBudgets as Record<string, unknown>)) {
          const cat = k.trim().toLowerCase().slice(0, 32);
          if (!cat || typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
          const minor = Math.round(v);
          if (minor > 0) cleaned[cat] = Math.min(minor, 100_000_000_00);
        }
        categoryBudgets = cleaned;
      } else {
        throw new ApiError(400, "invalid_input");
      }
    }

    const patch = {
      name,
      lang,
      currency,
      avatar,
      upiId,
      paymentRail,
      paymentQrKey,
      pushToken,
      monthlyAllowanceMinor,
      categoryBudgets,
      notifyGroup: typeof body.notifyGroup === "boolean" ? body.notifyGroup : u.notifyGroup,
      notifyExpense: typeof body.notifyExpense === "boolean" ? body.notifyExpense : u.notifyExpense,
      notifyPayment: typeof body.notifyPayment === "boolean" ? body.notifyPayment : u.notifyPayment,
      hasSeenTour: typeof body.hasSeenTour === "boolean" ? body.hasSeenTour : u.hasSeenTour,
    };
    await db.transaction(async (tx) => {
      await tx.update(users).set(patch).where(eq(users.id, u.id));
      if (u.paymentQrKey && u.paymentQrKey !== paymentQrKey) {
        await tx
          .update(receiptBlobs)
          .set({ deletedAt: Date.now() })
          .where(eq(receiptBlobs.key, u.paymentQrKey));
      }
    });
    return c.json(toUser({ ...u, ...patch }));
  });

  app.delete("/me", async (c) => {
    const userId = requireUserId(c);
    const db = await getDb();
    const now = Date.now();
    await db.transaction(async (tx) => {
      const existing = (await tx.select({ paymentQrKey: users.paymentQrKey }).from(users).where(eq(users.id, userId)))[0];
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await tx.delete(userContacts).where(eq(userContacts.userId, userId));
      await tx
        .update(publicLinks)
        .set({ revokedAt: now })
        .where(and(eq(publicLinks.ownerId, userId), isNull(publicLinks.revokedAt)));
      if (existing?.paymentQrKey) {
        await tx.update(receiptBlobs).set({ deletedAt: now }).where(eq(receiptBlobs.key, existing.paymentQrKey));
      }
      await tx
        .update(users)
        .set({
          email: `deleted.${userId}@deleted.hisab`,
          name: "Deleted user",
          passwordHash: null,
          googleSub: null,
          appleSub: null,
          avatar: null,
          upiId: null,
          paymentRail: null,
          paymentQrKey: null,
          pushToken: null,
          monthlyAllowanceMinor: null,
          notifyGroup: false,
          notifyExpense: false,
          notifyPayment: false,
        })
        .where(eq(users.id, userId));
    });
    setCookie(c, COOKIE, "", {
      httpOnly: true,
      secure: isHttpsReq(c),
      sameSite: "Lax",
      path: "/",
      maxAge: 0,
    });
    return c.json({ ok: true });
  });

  return attachErrorHandler(app);
}
