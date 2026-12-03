import type { ActivityData, ActivityType, Lang } from "@hisab/contracts";
import { advanceRecurringDate, formatMoney, splitByWeights } from "@hisab/core";
import {
  activity,
  emailDaily,
  emailOtps,
  emailOutbox,
  expenses,
  expenseShares,
  getDb,
  idempotencyKeys,
  loans,
  nudgeLogs,
  publicLinks,
  recurringBills,
  sessions,
  tripMembers,
  trips,
  users,
} from "@hisab/db";
import {
  attachErrorHandler,
  escapeHtml,
  newId,
  publishSyncEvent,
  readRawJson,
  type ServiceEnv,
} from "@hisab/service-kit";
import { and, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { sendNotification, setVapidDetails, type PushSubscription } from "web-push";

const NOTIFY_DAILY_LIMIT = 80;
const DAY_MS = 24 * 60 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);

function appBaseUrl(): string {
  const raw = process.env.APP_URL || process.env.WEB_URL || process.env.CORS_ORIGIN?.split(",")[0] || "https://hisabplanning.vercel.app";
  return raw.trim().replace(/\/+$/, "");
}

function buildActionEmailHtml(title: string, body: string, url?: string): string {
  const target = url ? (url.startsWith("http") ? url : `${appBaseUrl()}${url.startsWith("/") ? url : `/${url}`}`) : appBaseUrl();
  return `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e4e4e7;border-radius:12px">
    <p style="font-weight:800;font-size:18px;margin:0 0 10px;color:#111827">hisab.</p>
    <p style="font-weight:700;font-size:15px;margin:0 0 6px;color:#111827">${escapeHtml(title)}</p>
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.5">${escapeHtml(body)}</p>
    <a href="${escapeHtml(target)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:10px 16px;border-radius:8px">Open in Hisab</a>
  </div>`;
}

let vapidConfigured = false;
function ensureWebPushConfigured(): boolean {
  if (vapidConfigured) return true;
  const pub = process.env.VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return false;
  try {
    setVapidDetails(process.env.VAPID_SUBJECT?.trim() || "mailto:hello@hisab.app", pub, priv);
    vapidConfigured = true;
    return true;
  } catch (err) {
    console.error("[notify-svc] Invalid VAPID keys:", err);
    return false;
  }
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

async function sendEmail(to: string, mail: { subject: string; html: string; text: string }): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const from = process.env.EMAIL_FROM ?? "Hisab <hello@hisab.app>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], ...mail }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) return false;
  const db = await getDb();
  await db
    .insert(emailDaily)
    .values({ day: today(), count: 1 })
    .onConflictDoUpdate({ target: emailDaily.day, set: { count: sql`${emailDaily.count} + 1` } });
  return true;
}

export async function sendLoginCode(to: string, code: string, lang: Lang): Promise<boolean> {
  const hi = lang === "hi";
  const subject = hi ? `${code} आपका हिसाब लॉगिन कोड है` : `${code} is your Hisab login code`;
  const intro = hi
    ? "साइन इन करने के लिए यह कोड डालें। यह 10 मिनट में समाप्त हो जाएगा।"
    : "Enter this code to sign in. It expires in 10 minutes.";
  const html = `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#16152B">
    <p style="font-size:22px;font-weight:800;color:#2B2A7A">${hi ? "हिसाब" : "Hisab"}</p>
    <p>${intro}</p>
    <p style="font-size:34px;font-weight:800;letter-spacing:8px;color:#2B2A7A">${escapeHtml(code)}</p>
  </div>`;
  return sendEmail(to, { subject, html, text: `${intro}\n\n${code}` });
}

export async function sendExpoPush(tokens: string[], title: string, body: string) {
  if (tokens.length === 0) return;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }
  try {
    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers,
      body: JSON.stringify(tokens.map((to) => ({ to, title, body, sound: "default" }))),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return;
    const json = (await res.json().catch(() => null)) as {
      data?: { status?: string; details?: { error?: string } }[];
    } | null;
    if (Array.isArray(json?.data)) {
      const deadTokens = tokens.filter((_, idx) => json.data?.[idx]?.details?.error === "DeviceNotRegistered");
      if (deadTokens.length > 0) {
        const db = await getDb();
        await db.update(users).set({ pushToken: null }).where(inArray(users.pushToken, deadTokens));
      }
    }
  } catch {
    // non-fatal push transport failure
  }
}

async function dispatchPushToUsers(
  rows: (typeof users.$inferSelect)[],
  title: string,
  body: string,
  url = "/",
) {
  const expoTokens: string[] = [];
  const webPushTargets: { userId: string; sub: PushSubscription }[] = [];

  for (const r of rows) {
    const tok = r.pushToken?.trim();
    if (!tok) continue;
    if (tok.startsWith("ExponentPushToken[")) {
      expoTokens.push(tok);
    } else if (tok.startsWith("{")) {
      try {
        const parsed = JSON.parse(tok) as PushSubscription;
        if (parsed && typeof parsed.endpoint === "string" && parsed.keys) {
          webPushTargets.push({ userId: r.id, sub: parsed });
        }
      } catch {
        // ignore invalid subscription JSON
      }
    }
  }

  if (expoTokens.length > 0) {
    await sendExpoPush(expoTokens, title, body);
  }

  if (webPushTargets.length > 0 && ensureWebPushConfigured()) {
    const payload = JSON.stringify({ title, body, url });
    const expiredUserIds: string[] = [];
    await Promise.all(
      webPushTargets.map(async ({ userId, sub }) => {
        try {
          await sendNotification(sub, payload, { TTL: 3600 });
        } catch (err: unknown) {
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            expiredUserIds.push(userId);
          }
        }
      }),
    );
    if (expiredUserIds.length > 0) {
      const db = await getDb();
      await db.update(users).set({ pushToken: null }).where(inArray(users.id, expiredUserIds));
    }
  }
}

function userAllowsEvent(u: typeof users.$inferSelect, type: ActivityType): boolean {
  if (u.email.startsWith("deleted.")) return false;
  if (type === "payment_added" || type === "payment_deleted") return u.notifyPayment;
  if (type === "expense_added" || type === "expense_updated" || type === "expense_deleted") return u.notifyExpense;
  return u.notifyGroup;
}

export interface NotifyEventPayload {
  activityId: string;
  type: ActivityType;
  tripId: string;
  tripName: string;
  actorId: string;
  actorName: string;
  data: ActivityData;
  recipientUserIds: string[];
}

export async function processNotificationEvent(ev: NotifyEventPayload) {
  const targets = [...new Set(ev.recipientUserIds.filter((id) => id && id !== ev.actorId))];
  if (targets.length === 0) return;
  publishSyncEvent(targets, { kind: "trip", resourceId: ev.tripId, action: ev.type });
  publishSyncEvent(targets, { kind: "notification", resourceId: ev.tripId, action: ev.type });
  const db = await getDb();
  const rows = (await db.select().from(users).where(inArray(users.id, targets))).filter((u) =>
    userAllowsEvent(u, ev.type),
  );
  if (rows.length === 0) return;

  const amountDefault =
    ev.data.amount && ev.data.currency ? formatMoney(ev.data.amount, ev.data.currency, rows[0]?.lang ?? "en") : "";
  const pushSummary = `${ev.actorName} updated ${ev.tripName}${amountDefault ? ` (${amountDefault})` : ""}`;
  const tripUrl = `/trips/${ev.tripId}`;
  await dispatchPushToUsers(rows, "Hisab", pushSummary, tripUrl);

  if (!emailConfigured()) return;
  const now = Date.now();
  const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
  let sentCount = daily[0]?.count ?? 0;

  for (const u of rows) {
    const outboxId = newId();
    await db.insert(emailOutbox).values({ id: outboxId, userId: u.id, activityId: ev.activityId, createdAt: now });
    if (sentCount < NOTIFY_DAILY_LIMIT) {
      const amt = ev.data.amount && ev.data.currency ? formatMoney(ev.data.amount, ev.data.currency, u.lang) : "";
      const summary = `${ev.actorName} updated ${ev.tripName}${amt ? ` (${amt})` : ""}`;
      const ok = await sendEmail(u.email, {
        subject: summary,
        html: buildActionEmailHtml(ev.tripName, summary, tripUrl),
        text: `${summary}\n\nOpen: ${appBaseUrl()}${tripUrl}`,
      });
      if (ok) {
        sentCount += 1;
        await db.update(emailOutbox).set({ sentAt: Date.now() }).where(eq(emailOutbox.id, outboxId));
      }
    }
  }
}

export async function notifyUsersDirect(params: {
  recipientUserIds: string[];
  channel?: "payment" | "expense" | "group";
  title: string;
  body: string;
  emailSubject?: string;
  url?: string;
}) {
  const targets = [...new Set(params.recipientUserIds.filter(Boolean))];
  if (targets.length === 0) return;
  publishSyncEvent(targets, { kind: "notification", resourceId: params.url, action: params.channel ?? "payment" });
  const db = await getDb();
  const channel = params.channel ?? "payment";
  const rows = (await db.select().from(users).where(inArray(users.id, targets))).filter((u) => {
    if (u.email.startsWith("deleted.")) return false;
    if (channel === "expense") return u.notifyExpense;
    if (channel === "group") return u.notifyGroup;
    return u.notifyPayment;
  });
  if (rows.length === 0) return;

  await dispatchPushToUsers(rows, params.title, params.body, params.url ?? "/");

  if (!emailConfigured()) return;
  const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
  let sentCount = daily[0]?.count ?? 0;

  for (const u of rows) {
    if (sentCount >= NOTIFY_DAILY_LIMIT) break;
    const subject = params.emailSubject ?? params.title;
    const fullLink = params.url
      ? (params.url.startsWith("http") ? params.url : `${appBaseUrl()}${params.url.startsWith("/") ? params.url : `/${params.url}`}`)
      : appBaseUrl();
    const ok = await sendEmail(u.email, {
      subject,
      html: buildActionEmailHtml(params.title, params.body, params.url),
      text: `${params.title}\n${params.body}\n\nOpen: ${fullLink}`,
    });
    if (ok) sentCount += 1;
  }
}

async function runMaintenanceAndScheduleTick() {
  const db = await getDb();
  const now = Date.now();
  const curDay = today();

  // 1. Prune expired auth/idempotency/nudge/link records
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(emailOtps).where(lt(emailOtps.expiresAt, now));
  await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, now - 30 * DAY_MS));
  await db.delete(publicLinks).where(lt(publicLinks.expiresAt, now - 90 * DAY_MS));
  await db.delete(nudgeLogs).where(lt(nudgeLogs.createdAt, now - 14 * DAY_MS));

  // 2. Materialize due fixed recurring bills across all active groups
  let recurringPosted = 0;
  const dueBills = await db
    .select()
    .from(recurringBills)
    .where(and(eq(recurringBills.isVariable, false), eq(recurringBills.paused, false), lte(recurringBills.nextDueDate, curDay)));

  for (const bill of dueBills) {
    if (!bill.amount || bill.amount <= 0 || bill.memberIds.length === 0) continue;
    const uniqueMembers = [...new Set(bill.memberIds)];
    let curDue = bill.nextDueDate;
    let guard = 0;
    while (curDue <= curDay && guard < 6) {
      guard += 1;
      const dueDate = curDue;
      const nextDate = advanceRecurringDate(dueDate, bill.cadence, bill.dayOfPeriod);
      const owedShares = splitByWeights(
        bill.amount,
        uniqueMembers.map(() => 1),
      );
      const expId = newId();
      const actId = newId();
      const didAdvance = await db.transaction(async (tx) => {
        const tripRow = (await tx.select().from(trips).where(and(eq(trips.id, bill.tripId), isNull(trips.deletedAt))))[0];
        if (!tripRow) return false;
        const updated = await tx
          .update(recurringBills)
          .set({ nextDueDate: nextDate, lastPostedDate: dueDate })
          .where(and(eq(recurringBills.id, bill.id), eq(recurringBills.nextDueDate, dueDate)))
          .returning();
        if (updated.length === 0) return false;

        await tx.insert(expenses).values({
          id: expId,
          tripId: bill.tripId,
          description: `${bill.title} (Auto)`,
          category: bill.category,
          currency: bill.currency,
          amount: bill.amount!,
          date: dueDate,
          splitMode: "equal",
          splitInputs: null,
          receiptKey: null,
          fromKitty: false,
          hiddenFromMember: null,
          pinTag: null,
          createdBy: bill.createdBy,
          createdAt: now,
          updatedAt: now,
        });

        const shareMap = new Map<string, { paid: number; owed: number }>();
        shareMap.set(bill.paidByMember, { paid: bill.amount!, owed: 0 });
        uniqueMembers.forEach((mId, idx) => {
          const cur = shareMap.get(mId) ?? { paid: 0, owed: 0 };
          cur.owed += owedShares[idx] ?? 0;
          shareMap.set(mId, cur);
        });
        await tx.insert(expenseShares).values(
          [...shareMap.entries()].map(([memberId, val]) => ({
            expenseId: expId,
            memberId,
            paid: val.paid,
            owed: val.owed,
          })),
        );
        await tx.insert(activity).values({
          id: actId,
          tripId: bill.tripId,
          actorId: bill.createdBy,
          type: "expense_added",
          data: {
            expenseId: expId,
            description: `${bill.title} (Auto)`,
            amount: bill.amount!,
            currency: bill.currency,
          },
          createdAt: now,
        });
        return true;
      });
      if (!didAdvance) break;
      recurringPosted += 1;
      curDue = nextDate;
      const memberRows = await db.select({ userId: tripMembers.userId }).from(tripMembers).where(eq(tripMembers.tripId, bill.tripId));
      const uids = memberRows.map((m) => m.userId).filter((u): u is string => Boolean(u));
      await notifyUsersDirect({
        recipientUserIds: uids,
        channel: "expense",
        title: `Auto-bill posted: ${bill.title}`,
        body: `${bill.title} (${formatMoney(bill.amount, bill.currency, "en")}) was auto-split on ${dueDate}.`,
        url: `/trips/${bill.tripId}`,
      });
    }
  }

  // 3. Flush pending email outbox items up to daily cap
  let digestsSent = 0;
  const pendingOutbox = await db.select().from(emailOutbox).where(isNull(emailOutbox.sentAt)).limit(30);
  if (emailConfigured() && pendingOutbox.length > 0) {
    const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, curDay));
    let sentCount = daily[0]?.count ?? 0;
    if (sentCount < NOTIFY_DAILY_LIMIT) {
      const uids = [...new Set(pendingOutbox.map((p) => p.userId))];
      const actIds = [...new Set(pendingOutbox.map((p) => p.activityId))];
      const [uRows, aRows] = await Promise.all([
        db.select().from(users).where(inArray(users.id, uids)),
        db.select().from(activity).where(inArray(activity.id, actIds)),
      ]);
      const uMap = new Map(uRows.map((u) => [u.id, u]));
      const aMap = new Map(aRows.map((a) => [a.id, a]));
      for (const item of pendingOutbox) {
        if (sentCount >= NOTIFY_DAILY_LIMIT) break;
        const u = uMap.get(item.userId);
        const a = aMap.get(item.activityId);
        if (!u || !a || !userAllowsEvent(u, a.type)) {
          await db.update(emailOutbox).set({ sentAt: now }).where(eq(emailOutbox.id, item.id));
          continue;
        }
        const descText = a.data.description || a.data.name || a.type.replaceAll("_", " ");
        const amtText = a.data.amount && a.data.currency ? ` (${formatMoney(a.data.amount, a.data.currency, u.lang)})` : "";
        const summary = `Hisab update: ${descText}${amtText}`;
        const ok = await sendEmail(u.email, {
          subject: summary,
          html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px"><p style="font-weight:800;font-size:18px;margin:0 0 8px">hisab.</p><p style="margin:0;color:#27272a">${escapeHtml(summary)}</p></div>`,
          text: summary,
        });
        if (ok) {
          sentCount += 1;
          digestsSent += 1;
          await db.update(emailOutbox).set({ sentAt: Date.now() }).where(eq(emailOutbox.id, item.id));
        }
      }
    }
  }

  // 4. Send overdue/due Udhaar reminders (throttled to at most once every 72 hours per loan)
  let dueRemindersSent = 0;
  const dueLoans = await db
    .select()
    .from(loans)
    .where(and(eq(loans.status, "active"), isNull(loans.deletedAt), lte(loans.dueDate, curDay)));
  for (const loan of dueLoans) {
    if (!loan.borrowerUserId || !loan.dueDate) continue;
    const markerKey = `cron_due:${loan.id}`;
    const recentMarker = (
      await db
        .select()
        .from(nudgeLogs)
        .where(eq(nudgeLogs.friendKey, markerKey))
        .orderBy(desc(nudgeLogs.createdAt))
        .limit(1)
    )[0];
    if (recentMarker && now - recentMarker.createdAt < 3 * DAY_MS) continue;

    await db.insert(nudgeLogs).values({
      id: newId(),
      fromUserId: loan.lenderUserId ?? loan.createdBy,
      friendKey: markerKey,
      scenario: "gentle_second",
      tone: "friendly",
      lang: "en",
      channel: "remind_later",
      remindAfter: now + 3 * DAY_MS,
      createdAt: now,
    });
    await notifyUsersDirect({
      recipientUserIds: [loan.borrowerUserId],
      channel: "payment",
      title: `Udhaar due: ${formatMoney(loan.principal, loan.currency, "en")}`,
      body: `Friendly reminder: ${formatMoney(loan.principal, loan.currency, "en")} Udhaar with ${loan.lenderName} was due on ${loan.dueDate}.`,
      url: `/loans/${loan.id}`,
    });
    dueRemindersSent += 1;
  }

  const remainingOutbox = await db.select().from(emailOutbox).where(isNull(emailOutbox.sentAt));
  return {
    ok: true,
    recurringPosted,
    digestsSent,
    dueRemindersSent,
    pendingDigestCount: remainingOutbox.length,
  };
}

export function createNotifyApp() {
  const app = new Hono<ServiceEnv>();

  app.get("/health", (c) => c.json({ ok: true, service: "notify-svc" }));

  app.post("/events/consume", async (c) => {
    const body = (await readRawJson(c)) as unknown as NotifyEventPayload;
    await processNotificationEvent(body);
    return c.json({ ok: true });
  });

  app.post("/cron/cleanup", async (c) => {
    const result = await runMaintenanceAndScheduleTick();
    return c.json(result);
  });

  app.post("/cron/tick", async (c) => {
    const result = await runMaintenanceAndScheduleTick();
    return c.json(result);
  });

  return attachErrorHandler(app);
}
