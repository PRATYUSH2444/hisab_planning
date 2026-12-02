import type { ActivityData, ActivityType, Lang } from "@hisab/contracts";
import { formatMoney } from "@hisab/core";
import { emailDaily, emailOutbox, emailOtps, getDb, sessions, users } from "@hisab/db";
import { attachErrorHandler, newId, readRawJson, type ServiceEnv } from "@hisab/service-kit";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { Hono } from "hono";

const NOTIFY_DAILY_LIMIT = 80;
const today = () => new Date().toISOString().slice(0, 10);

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
    <p style="font-size:34px;font-weight:800;letter-spacing:8px;color:#2B2A7A">${code}</p>
  </div>`;
  return sendEmail(to, { subject, html, text: `${intro}\n\n${code}` });
}

export async function sendExpoPush(tokens: string[], title: string, body: string) {
  if (tokens.length === 0) return;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }
  await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers,
    body: JSON.stringify(tokens.map((to) => ({ to, title, body, sound: "default" }))),
  }).catch(() => undefined);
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
  const db = await getDb();
  const rows = await db.select().from(users).where(inArray(users.id, targets));
  if (rows.length === 0) return;

  const pushTokens = rows.map((r) => r.pushToken).filter((t): t is string => Boolean(t));
  const amount = ev.data.amount && ev.data.currency ? formatMoney(ev.data.amount, ev.data.currency, "en") : "";
  const summary = `${ev.actorName} updated ${ev.tripName}${amount ? ` (${amount})` : ""}`;
  await sendExpoPush(pushTokens, "Hisab", summary);

  if (!emailConfigured()) return;
  const now = Date.now();
  const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
  let sentCount = daily[0]?.count ?? 0;

  for (const u of rows) {
    const outboxId = newId();
    await db.insert(emailOutbox).values({ id: outboxId, userId: u.id, activityId: ev.activityId, createdAt: now });
    if (sentCount < NOTIFY_DAILY_LIMIT) {
      const ok = await sendEmail(u.email, {
        subject: summary,
        html: `<p>${summary}</p>`,
        text: summary,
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
  title: string;
  body: string;
  emailSubject?: string;
}) {
  const targets = [...new Set(params.recipientUserIds.filter(Boolean))];
  if (targets.length === 0) return;
  const db = await getDb();
  const rows = (await db.select().from(users).where(inArray(users.id, targets))).filter(
    (u) => !u.email.startsWith("deleted."),
  );
  if (rows.length === 0) return;

  const pushTokens = rows
    .filter((r) => r.notifyPayment && Boolean(r.pushToken))
    .map((r) => r.pushToken!);
  await sendExpoPush(pushTokens, params.title, params.body);

  if (!emailConfigured()) return;
  const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
  let sentCount = daily[0]?.count ?? 0;

  for (const u of rows) {
    if (!u.notifyPayment) continue;
    if (sentCount >= NOTIFY_DAILY_LIMIT) break;
    const subject = params.emailSubject ?? params.title;
    const html = `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px"><p style="font-weight:800;font-size:18px;margin:0 0 8px">hisab.</p><p style="margin:0;color:#27272a">${params.body}</p></div>`;
    const ok = await sendEmail(u.email, { subject, html, text: params.body });
    if (ok) sentCount += 1;
  }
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
    const db = await getDb();
    const now = Date.now();
    await db.delete(sessions).where(lt(sessions.expiresAt, now));
    await db.delete(emailOtps).where(lt(emailOtps.expiresAt, now));
    const pending = await db.select().from(emailOutbox).where(isNull(emailOutbox.sentAt));
    return c.json({ ok: true, pendingDigestCount: pending.length });
  });

  return attachErrorHandler(app);
}
