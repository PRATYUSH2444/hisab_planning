import type { ActivityData, ActivityType, Lang } from "@hisab/contracts";
import {
  advanceRecurringDate,
  aggregateFriendLedgers,
  formatMoney,
  splitByWeights,
  type GroupLedgerInput,
  type LoanLedgerInput,
} from "@hisab/core";
import {
  activity,
  collectionContributions,
  dishClaimSessions,
  emailDaily,
  emailOtps,
  emailOutbox,
  expenses,
  expenseShares,
  friendLinks,
  getDb,
  idempotencyKeys,
  loanRepayments,
  loans,
  nudgeLogs,
  publicLinks,
  receiptBlobs,
  recurringBills,
  sessions,
  settlements,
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
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { sendNotification, setVapidDetails, type PushSubscription } from "web-push";

const getNotifyDailyLimit = () => Math.max(1, Number(process.env.NOTIFY_DAILY_LIMIT ?? "80") || 80);
const MAX_EMAIL_ATTEMPTS = 5;
const UNDO_RECEIPT_PURGE_MS = 7 * 24 * 60 * 60 * 1000;
const ORPHAN_RECEIPT_PURGE_MS = 24 * 60 * 60 * 1000;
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

async function sendEmail(
  to: string,
  mail: { subject: string; html: string; text: string },
): Promise<{ ok: boolean; error?: string }> {
  if (!process.env.RESEND_API_KEY) return { ok: false, error: "resend_api_key_missing" };
  const from = process.env.EMAIL_FROM ?? "Hisab <hello@hisab.app>";
  let res: Response;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], ...mail }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "network_error" };
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { ok: false, error: `http_${res.status}:${errText.slice(0, 140)}` };
  }
  const db = await getDb();
  await db
    .insert(emailDaily)
    .values({ day: today(), count: 1 })
    .onConflictDoUpdate({ target: emailDaily.day, set: { count: sql`${emailDaily.count} + 1` } });
  return { ok: true };
}

export async function sendLoginCode(to: string, code: string, lang: Lang): Promise<boolean> {
  const hi = lang === "hi";
  const subject = hi ? `${code} आपका हिसाब लॉगिन कोड है` : `${code} is your Hisab login code`;
  const intro = hi
    ? "साइन इन करने लिए यह कोड डालें। यह 10 मिनट में समाप्त हो जाएगा।"
    : "Enter this code to sign in. It expires in 10 minutes.";
  const html = `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#16152B">
    <p style="font-size:22px;font-weight:800;color:#2B2A7A">${hi ? "हिसाब" : "Hisab"}</p>
    <p>${intro}</p>
    <p style="font-size:34px;font-weight:800;letter-spacing:8px;color:#2B2A7A">${escapeHtml(code)}</p>
  </div>`;
  const res = await sendEmail(to, { subject, html, text: `${intro}\n\n${code}` });
  return res.ok;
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

export interface UnregisteredExpenseRecipient {
  email: string;
  name: string;
  netMinor: number;
}

export interface NotifyEventPayload {
  activityId: string;
  type: ActivityType;
  tripId: string;
  tripName: string;
  isDirect?: boolean;
  urlPath?: string;
  actorId: string;
  actorName: string;
  data: ActivityData;
  recipientUserIds: string[];
  unregisteredRecipients?: UnregisteredExpenseRecipient[];
}

function buildExpenseEventCopy(
  ev: NotifyEventPayload,
  lang: Lang,
  netMinor: number,
): { subject: string; title: string; body: string } {
  const hi = lang === "hi";
  const desc = ev.data.description?.trim() || (hi ? "खर्च" : "an expense");
  const hasAmt = Boolean(ev.data.amount && ev.data.currency);
  const amt = hasAmt ? formatMoney(ev.data.amount!, ev.data.currency!, lang) : "";
  const cur = ev.data.currency ?? "INR";
  const shareText =
    netMinor < 0
      ? hi
        ? `आपका हिस्सा: ${formatMoney(Math.abs(netMinor), cur, "hi")} देना है`
        : `Your share: you owe ${formatMoney(Math.abs(netMinor), cur, "en")}`
      : netMinor > 0
        ? hi
          ? `आपको वापस मिलने हैं: ${formatMoney(netMinor, cur, "hi")}`
          : `You get back ${formatMoney(netMinor, cur, "en")}`
        : "";

  if (ev.type === "expense_added" || ev.type === "expense_updated" || ev.type === "expense_deleted") {
    const verbEn = ev.type === "expense_added" ? "added" : ev.type === "expense_updated" ? "updated" : "deleted";
    const verbHi = ev.type === "expense_added" ? "जोड़ा" : ev.type === "expense_updated" ? "अपडेट किया" : "हटाया";
    const ctxEn = ev.isDirect ? "Direct split" : ev.tripName;
    const ctxHi = ev.isDirect ? "सीधा स्प्लिट" : ev.tripName;
    const amtParen = amt ? ` (${amt})` : "";
    const subject = hi
      ? `${ev.actorName} ने “${desc}”${amtParen} ${verbHi} — ${ctxHi}`
      : `${ev.actorName} ${verbEn} “${desc}”${amtParen} — ${ctxEn}`;
    const title = `${ev.isDirect ? ctxEn : ev.tripName} · ${desc}${amtParen}`;
    const body = hi
      ? `${ev.actorName} ने ${ev.isDirect ? "आपके साथ बिना ग्रुप के" : `“${ev.tripName}” में`} “${desc}”${amt ? ` (${amt})` : ""} ${verbHi}।${shareText ? ` ${shareText}।` : ""} हिसाब देखने के लिए नीचे टैप करें।`
      : `${ev.actorName} ${verbEn} “${desc}”${amt ? ` for ${amt}` : ""} ${ev.isDirect ? "(Direct split · No group)" : `in “${ev.tripName}”`}.${shareText ? ` ${shareText}.` : ""} Open hisab. to review or settle.`;
    return { subject, title, body };
  }

  const summary = `${ev.actorName} updated ${ev.isDirect ? "Direct split" : ev.tripName}${amt ? ` (${amt})` : ""}`;
  return { subject: summary, title: ev.isDirect ? "Direct split" : ev.tripName, body: summary };
}

export async function processNotificationEvent(ev: NotifyEventPayload) {
  const targets = [...new Set(ev.recipientUserIds.filter((id) => id && id !== ev.actorId))];
  const targetPath = ev.urlPath || (ev.isDirect ? `/direct/${ev.tripId}` : `/trips/${ev.tripId}`);
  const db = await getDb();

  if (targets.length > 0) {
    publishSyncEvent(targets, { kind: "trip", resourceId: ev.tripId, action: ev.type });
    if (ev.isDirect) {
      publishSyncEvent(targets, { kind: "friend", resourceId: ev.tripId, action: ev.type });
    }
    publishSyncEvent(targets, { kind: "notification", resourceId: ev.tripId, action: ev.type });

    const rows = (await db.select().from(users).where(inArray(users.id, targets))).filter((u) =>
      userAllowsEvent(u, ev.type),
    );
    if (rows.length > 0) {
      const firstRow = rows[0]!;
      const firstCopy = buildExpenseEventCopy(ev, firstRow.lang, ev.data.nets?.[firstRow.id] ?? 0);
      await dispatchPushToUsers(rows, "Hisab", firstCopy.subject, targetPath);

      if (emailConfigured()) {
        const dailyLimit = getNotifyDailyLimit();
        const now = Date.now();
        const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
        let sentCount = daily[0]?.count ?? 0;

        for (const u of rows) {
          const outboxId = newId();
          const copy = buildExpenseEventCopy(ev, u.lang, ev.data.nets?.[u.id] ?? 0);
          const ctaLabel = u.lang === "hi" ? "हिसाब देखें" : "View in Hisab";
          const html = buildActionEmailHtml(copy.title, copy.body, targetPath).replace("Open in Hisab", escapeHtml(ctaLabel));
          await db.insert(emailOutbox).values({
            id: outboxId,
            userId: u.id,
            activityId: ev.activityId,
            kind: "activity_digest",
            recipientEmail: u.email,
            subject: copy.subject,
            payload: { title: copy.title, body: copy.body, url: targetPath },
            attempts: 0,
            nextAttemptAt: now,
            lastError: null,
            createdAt: now,
          });
          if (sentCount < dailyLimit) {
            const sendRes = await sendEmail(u.email, {
              subject: copy.subject,
              html,
              text: `${copy.title}\n\n${copy.body}\n\nOpen: ${appBaseUrl()}${targetPath}`,
            });
            if (sendRes.ok) {
              sentCount += 1;
              await db
                .update(emailOutbox)
                .set({ sentAt: Date.now(), attempts: 1, lastError: null })
                .where(eq(emailOutbox.id, outboxId));
            } else {
              await db
                .update(emailOutbox)
                .set({
                  attempts: 1,
                  nextAttemptAt: Date.now() + 5 * 60_000,
                  lastError: sendRes.error ?? "send_failed",
                })
                .where(eq(emailOutbox.id, outboxId));
            }
          }
        }
      }
    }
  }

  // Forward branded split emails to invited counterparties who have an email on file but haven't created a Hisab account yet
  if (
    emailConfigured() &&
    (ev.type === "expense_added" || ev.type === "expense_updated") &&
    ev.unregisteredRecipients &&
    ev.unregisteredRecipients.length > 0
  ) {
    const seenEmails = new Set<string>();
    const desc = ev.data.description?.trim() || "an expense";
    const cur = ev.data.currency ?? "INR";
    const amt = ev.data.amount ? formatMoney(ev.data.amount, cur, "en") : "";
    for (const rec of ev.unregisteredRecipients) {
      const email = rec.email.trim().toLowerCase();
      if (!email || seenEmails.has(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
      seenEmails.add(email);
      const first = rec.name.trim().split(/\s+/)[0] || "there";
      const shareText =
        rec.netMinor < 0
          ? ` Your share: you owe ${formatMoney(Math.abs(rec.netMinor), cur, "en")}.`
          : rec.netMinor > 0
            ? ` You get back ${formatMoney(rec.netMinor, cur, "en")}.`
            : "";
      await dispatchDirectNoticeEmail({
        senderUserId: ev.actorId,
        recipientEmail: email,
        subject: `${ev.actorName} shared “${desc}”${amt ? ` (${amt})` : ""} with you on hisab.`,
        title: `${ev.isDirect ? "Direct split" : ev.tripName} · ${desc}${amt ? ` (${amt})` : ""}`,
        body: `Hi ${first}, ${ev.actorName} added “${desc}”${amt ? ` for ${amt}` : ""} ${ev.isDirect ? "(Direct split · No group)" : `in “${ev.tripName}”`}.${shareText} Sign in with ${email} on hisab. to view the full breakdown and settle in one tap.`,
        ctaLabel: "Open Split on hisab.",
        actionPath: `/login?email=${encodeURIComponent(email)}&next=${encodeURIComponent(targetPath)}`,
        lang: "en",
      });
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
  skipEmail?: boolean;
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

  if (params.skipEmail || !emailConfigured()) return;
  const dailyLimit = getNotifyDailyLimit();
  const now = Date.now();
  const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
  let sentCount = daily[0]?.count ?? 0;

  for (const u of rows) {
    const outboxId = newId();
    const subject = params.emailSubject ?? params.title;
    const fullLink = params.url
      ? (params.url.startsWith("http") ? params.url : `${appBaseUrl()}${params.url.startsWith("/") ? params.url : `/${params.url}`}`)
      : appBaseUrl();
    await db.insert(emailOutbox).values({
      id: outboxId,
      userId: u.id,
      activityId: null,
      kind: "direct_notice",
      recipientEmail: u.email,
      subject,
      payload: { title: params.title, body: params.body, url: params.url ?? "/" },
      attempts: 0,
      nextAttemptAt: now,
      lastError: null,
      createdAt: now,
    });
    if (sentCount >= dailyLimit) continue;
    const sendRes = await sendEmail(u.email, {
      subject,
      html: buildActionEmailHtml(params.title, params.body, params.url),
      text: `${params.title}\n${params.body}\n\nOpen: ${fullLink}`,
    });
    if (sendRes.ok) {
      sentCount += 1;
      await db
        .update(emailOutbox)
        .set({ sentAt: Date.now(), attempts: 1, lastError: null })
        .where(eq(emailOutbox.id, outboxId));
    } else {
      await db
        .update(emailOutbox)
        .set({
          attempts: 1,
          nextAttemptAt: Date.now() + 5 * 60_000,
          lastError: sendRes.error ?? "send_failed",
        })
        .where(eq(emailOutbox.id, outboxId));
    }
  }
}

async function dispatchDirectNoticeEmail(params: {
  senderUserId: string;
  recipientEmail: string;
  subject: string;
  title: string;
  body: string;
  ctaLabel: string;
  actionPath: string;
  lang?: Lang;
}): Promise<{ emailSent: boolean }> {
  if (!emailConfigured()) return { emailSent: false };
  const recipient = params.recipientEmail.trim().toLowerCase();
  if (!recipient || recipient.startsWith("deleted.")) return { emailSent: false };

  const db = await getDb();
  const now = Date.now();
  const outboxId = newId();
  await db.insert(emailOutbox).values({
    id: outboxId,
    userId: params.senderUserId,
    activityId: null,
    kind: "direct_notice",
    recipientEmail: recipient,
    subject: params.subject,
    payload: { title: params.title, body: params.body, url: params.actionPath },
    attempts: 0,
    nextAttemptAt: now,
    lastError: null,
    createdAt: now,
  });

  const dailyLimit = getNotifyDailyLimit();
  const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, today()));
  if ((daily[0]?.count ?? 0) >= dailyLimit) {
    return { emailSent: false };
  }

  const target = params.actionPath.startsWith("http")
    ? params.actionPath
    : `${appBaseUrl()}${params.actionPath.startsWith("/") ? params.actionPath : `/${params.actionPath}`}`;
  const hi = params.lang === "hi";
  const footerLine = hi
    ? "hisab. · हर खर्च की एक कहानी है। हर रुपये की एक सही जगह।"
    : "hisab. · Every expense has a story. Every rupee has a place.";
  const html = `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e4e4e7;border-radius:14px;background:#ffffff">
    <p style="font-weight:800;font-size:20px;margin:0 0 12px;color:#111827">hisab<span style="color:#f4a93b">.</span></p>
    <p style="font-weight:700;font-size:16px;margin:0 0 8px;color:#111827">${escapeHtml(params.title)}</p>
    <p style="margin:0 0 18px;color:#3f3f46;font-size:14px;line-height:1.55">${escapeHtml(params.body)}</p>
    <a href="${escapeHtml(target)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:11px 18px;border-radius:8px">${escapeHtml(params.ctaLabel)}</a>
    <p style="margin:18px 0 0;color:#71717a;font-size:11px">${escapeHtml(footerLine)}</p>
  </div>`;

  const sendRes = await sendEmail(recipient, {
    subject: params.subject,
    html,
    text: `${params.title}\n\n${params.body}\n\n${params.ctaLabel}: ${target}`,
  });
  if (sendRes.ok) {
    await db
      .update(emailOutbox)
      .set({ sentAt: Date.now(), attempts: 1, lastError: null })
      .where(eq(emailOutbox.id, outboxId));
    return { emailSent: true };
  }
  await db
    .update(emailOutbox)
    .set({
      attempts: 1,
      nextAttemptAt: Date.now() + 5 * 60_000,
      lastError: sendRes.error ?? "send_failed",
    })
    .where(eq(emailOutbox.id, outboxId));
  return { emailSent: false };
}

export async function sendFriendInviteEmail(params: {
  senderUserId: string;
  senderName: string;
  recipientEmail: string;
  recipientName: string;
  invitePath: string;
  message?: string | null;
  lang?: Lang;
}): Promise<{ emailSent: boolean }> {
  const hi = params.lang === "hi";
  const safeSender = params.senderName.trim() || (hi ? "एक दोस्त" : "A friend");
  const firstRecipient = params.recipientName.trim().split(/\s+/)[0] || "";
  const greeting = firstRecipient ? (hi ? `नमस्ते ${firstRecipient}, ` : `Hi ${firstRecipient}, `) : "";
  const noteLine = params.message?.trim()
    ? hi
      ? ` संदेश: “${params.message.trim()}”`
      : ` Note: “${params.message.trim()}”`
    : "";

  return dispatchDirectNoticeEmail({
    senderUserId: params.senderUserId,
    recipientEmail: params.recipientEmail,
    subject: hi
      ? `${safeSender} ने आपको hisab. पर फ्रेंड रिक्वेस्ट भेजी है`
      : `${safeSender} added you as a friend on hisab.`,
    title: hi
      ? `${safeSender} ने आपको फ्रेंड के रूप में जोड़ा है`
      : `${safeSender} wants to connect with you on hisab.`,
    body: hi
      ? `${greeting}${safeSender} आपके साथ hisab. पर जुड़ना चाहते हैं ताकि आप मिलकर खर्च लिख सकें, बांट सकें और निपटा सकें। नीचे टैप करके लॉगिन करें और स्वीकार करें।${noteLine}`
      : `${greeting}${safeSender} added you on hisab. so you can track, split, and settle shared expenses effortlessly.${noteLine}`,
    ctaLabel: hi ? "आमंत्रण देखें और स्वीकार करें" : "Review & Accept Invite",
    actionPath: params.invitePath,
    lang: params.lang,
  });
}

export async function sendLoanConfirmEmail(params: {
  senderUserId: string;
  senderName: string;
  recipientEmail: string;
  recipientName: string;
  direction: "lent" | "borrowed";
  amountMinor: number;
  currency: string;
  confirmPath: string;
  note?: string | null;
  lang?: Lang;
}): Promise<{ emailSent: boolean }> {
  const hi = params.lang === "hi";
  const safeSender = params.senderName.trim() || (hi ? "एक दोस्त" : "A friend");
  const amtText = formatMoney(params.amountMinor, params.currency, hi ? "hi" : "en");
  const noteLine = params.note?.trim() ? (hi ? ` नोट: “${params.note.trim()}”` : ` Note: “${params.note.trim()}”`) : "";

  const subject = hi
    ? `${safeSender} ने ${amtText} का उधार दर्ज किया — पुष्टि करें`
    : `${safeSender} logged ${amtText} Udhaar — please confirm`;
  const title = hi
    ? `${amtText} का उधार कन्फर्म करें`
    : `Confirm ${amtText} Udhaar with ${safeSender}`;
  const body =
    params.direction === "lent"
      ? hi
        ? `${safeSender} ने दर्ज किया है कि उन्होंने आपको ${amtText} उधार दिए हैं। सही होने पर नीचे एक टैप में पुष्टि करें।${noteLine}`
        : `${safeSender} recorded that they lent you ${amtText}. Tap below to confirm or review in hisab.${noteLine}`
      : hi
        ? `${safeSender} ने दर्ज किया है कि उन्होंने आपसे ${amtText} उधार लिए हैं। सही होने पर नीचे एक टैप में पुष्टि करें।${noteLine}`
        : `${safeSender} recorded that they borrowed ${amtText} from you. Tap below to confirm or review in hisab.${noteLine}`;

  return dispatchDirectNoticeEmail({
    senderUserId: params.senderUserId,
    recipientEmail: params.recipientEmail,
    subject,
    title,
    body,
    ctaLabel: hi ? "देखें और कन्फर्म करें" : "Review & Confirm",
    actionPath: params.confirmPath,
    lang: params.lang,
  });
}

async function deleteExternalBlobIfNeeded(row: {
  storageProvider: string;
  objectUrl: string | null;
  bytesB64: string | null;
}) {
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  const url =
    row.storageProvider === "vercel_blob"
      ? row.objectUrl
      : row.bytesB64?.startsWith("blob:")
        ? row.bytesB64.slice(5)
        : null;
  if (blobToken && url) {
    await fetch("https://blob.vercel-storage.com/delete", {
      method: "POST",
      headers: { Authorization: `Bearer ${blobToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ urls: [url] }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
  }
}

async function runMaintenanceAndScheduleTick() {
  const db = await getDb();
  const now = Date.now();
  const curDay = today();

  // 1. Prune expired auth/idempotency/nudge/revoked-link/receipt records
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(emailOtps).where(lt(emailOtps.expiresAt, now));
  await db.delete(idempotencyKeys).where(lt(idempotencyKeys.expiresAt, now));
  await db
    .delete(publicLinks)
    .where(or(lt(publicLinks.expiresAt, now - 90 * DAY_MS), lt(publicLinks.revokedAt, now - 7 * DAY_MS)));
  await db.delete(nudgeLogs).where(lt(nudgeLogs.createdAt, now - 14 * DAY_MS));

  // 1b. Sweep expired soft-deleted receipts (>7d) and unlinked orphan receipts (>24h)
  const expiredReceipts = await db
    .select({
      key: receiptBlobs.key,
      storageProvider: receiptBlobs.storageProvider,
      objectUrl: receiptBlobs.objectUrl,
      bytesB64: receiptBlobs.bytesB64,
    })
    .from(receiptBlobs)
    .where(and(isNotNull(receiptBlobs.deletedAt), lt(receiptBlobs.deletedAt, now - UNDO_RECEIPT_PURGE_MS)))
    .limit(50);
  for (const row of expiredReceipts) {
    await deleteExternalBlobIfNeeded(row);
    await db.delete(receiptBlobs).where(eq(receiptBlobs.key, row.key));
  }

  const orphanCandidates = await db
    .select({
      key: receiptBlobs.key,
      storageProvider: receiptBlobs.storageProvider,
      objectUrl: receiptBlobs.objectUrl,
      bytesB64: receiptBlobs.bytesB64,
    })
    .from(receiptBlobs)
    .where(and(isNull(receiptBlobs.deletedAt), lt(receiptBlobs.createdAt, now - ORPHAN_RECEIPT_PURGE_MS)))
    .limit(50);
  if (orphanCandidates.length > 0) {
    const candKeys = orphanCandidates.map((c) => c.key);
    const [expRefs, colRefs, dishRefs, qrRefs] = await Promise.all([
      db.select({ key: expenses.receiptKey }).from(expenses).where(inArray(expenses.receiptKey, candKeys)),
      db
        .select({ key: collectionContributions.receiptKey })
        .from(collectionContributions)
        .where(inArray(collectionContributions.receiptKey, candKeys)),
      db
        .select({ key: dishClaimSessions.receiptKey })
        .from(dishClaimSessions)
        .where(inArray(dishClaimSessions.receiptKey, candKeys)),
      db.select({ key: users.paymentQrKey }).from(users).where(inArray(users.paymentQrKey, candKeys)),
    ]);
    const linkedSet = new Set(
      [...expRefs, ...colRefs, ...dishRefs, ...qrRefs].map((r) => r.key).filter((k): k is string => Boolean(k)),
    );
    for (const row of orphanCandidates) {
      if (linkedSet.has(row.key)) continue;
      await deleteExternalBlobIfNeeded(row);
      await db.delete(receiptBlobs).where(eq(receiptBlobs.key, row.key));
    }
  }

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

  // 3. Flush pending email outbox items up to daily cap (with exponential retry backoff)
  let digestsSent = 0;
  const dailyLimit = getNotifyDailyLimit();
  const pendingOutbox = await db
    .select()
    .from(emailOutbox)
    .where(and(isNull(emailOutbox.sentAt), lt(emailOutbox.attempts, MAX_EMAIL_ATTEMPTS), lte(emailOutbox.nextAttemptAt, now)))
    .limit(30);
  if (emailConfigured() && pendingOutbox.length > 0) {
    const daily = await db.select().from(emailDaily).where(eq(emailDaily.day, curDay));
    let sentCount = daily[0]?.count ?? 0;
    if (sentCount < dailyLimit) {
      const uids = [...new Set(pendingOutbox.map((p) => p.userId))];
      const actIds = [...new Set(pendingOutbox.map((p) => p.activityId).filter((a): a is string => Boolean(a)))];
      const [uRows, aRows] = await Promise.all([
        db.select().from(users).where(inArray(users.id, uids)),
        actIds.length > 0 ? db.select().from(activity).where(inArray(activity.id, actIds)) : Promise.resolve([]),
      ]);
      const uMap = new Map(uRows.map((u) => [u.id, u]));
      const aMap = new Map(aRows.map((a) => [a.id, a]));
      for (const item of pendingOutbox) {
        if (sentCount >= dailyLimit) break;
        const u = uMap.get(item.userId);
        const a = item.activityId ? aMap.get(item.activityId) : undefined;
        if (!u || u.email.startsWith("deleted.")) {
          await db.update(emailOutbox).set({ sentAt: now, lastError: "skipped_deleted_user" }).where(eq(emailOutbox.id, item.id));
          continue;
        }
        let subject = item.subject || "Hisab update";
        let html = "";
        let text = "";
        if (item.kind === "direct_notice" && item.payload) {
          const pTitle = item.payload.title || subject;
          const pBody = item.payload.body || subject;
          html = buildActionEmailHtml(pTitle, pBody, item.payload.url);
          text = `${pTitle}\n${pBody}`;
        } else {
          if (!a || !userAllowsEvent(u, a.type)) {
            await db.update(emailOutbox).set({ sentAt: now, lastError: "skipped_preferences" }).where(eq(emailOutbox.id, item.id));
            continue;
          }
          const descText = a.data.description || a.data.name || a.type.replaceAll("_", " ");
          const amtText = a.data.amount && a.data.currency ? ` (${formatMoney(a.data.amount, a.data.currency, u.lang)})` : "";
          subject = `Hisab update: ${descText}${amtText}`;
          html = buildActionEmailHtml(subject, subject, `/trips/${a.tripId}`);
          text = subject;
        }
        const sendRes = await sendEmail(item.recipientEmail || u.email, { subject, html, text });
        const nextAttempt = item.attempts + 1;
        if (sendRes.ok) {
          sentCount += 1;
          digestsSent += 1;
          await db
            .update(emailOutbox)
            .set({ sentAt: Date.now(), attempts: nextAttempt, lastError: null })
            .where(eq(emailOutbox.id, item.id));
        } else {
          const backoffMs = 5 * 60_000 * 2 ** item.attempts;
          await db
            .update(emailOutbox)
            .set({
              attempts: nextAttempt,
              nextAttemptAt: Date.now() + backoffMs,
              lastError: sendRes.error ?? "send_failed",
            })
            .where(eq(emailOutbox.id, item.id));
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

  // 5. Process scheduled friend auto-reminders (`friend_links.next_remind_at`)
  let autoRemindersSent = 0;
  const dueAutoLinks = await db
    .select()
    .from(friendLinks)
    .where(
      and(
        isNull(friendLinks.deletedAt),
        isNotNull(friendLinks.autoRemindEveryDays),
        isNotNull(friendLinks.nextRemindAt),
        lte(friendLinks.nextRemindAt, now),
        sql`${friendLinks.autoRemindSent} < ${friendLinks.autoRemindMax}`,
      ),
    )
    .limit(30);

  if (dueAutoLinks.length > 0) {
    const ownerIds = [...new Set(dueAutoLinks.map((l) => l.ownerId))];
    const ownerRows = await db.select().from(users).where(inArray(users.id, ownerIds));
    const ownerMap = new Map(ownerRows.map((u) => [u.id, u]));

    for (const lnk of dueAutoLinks) {
      const owner = ownerMap.get(lnk.ownerId);
      if (!owner || owner.email.startsWith("deleted.")) continue;

      // Compute owner's live net with lnk.friendKey using existing shared ledger logic
      const memberships = await db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, owner.id));
      const tIds = [...new Set(memberships.map((m) => m.tripId))];
      let groupsInput: GroupLedgerInput[] = [];
      const emailToUid = new Map<string, string>();
      if (tIds.length > 0) {
        const [tRows, mRows, eRows, sRows] = await Promise.all([
          db.select().from(trips).where(and(inArray(trips.id, tIds), isNull(trips.deletedAt))),
          db.select().from(tripMembers).where(inArray(tripMembers.tripId, tIds)),
          db.select().from(expenses).where(and(inArray(expenses.tripId, tIds), isNull(expenses.deletedAt))),
          db.select().from(settlements).where(and(inArray(settlements.tripId, tIds), isNull(settlements.deletedAt))),
        ]);
        const eIds = eRows.map((e) => e.id);
        const shRows = eIds.length > 0 ? await db.select().from(expenseShares).where(inArray(expenseShares.expenseId, eIds)) : [];
        const ems = [...new Set(mRows.map((m) => m.email?.toLowerCase()).filter((x): x is string => Boolean(x)))];
        if (ems.length > 0) {
          const uMatch = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, ems));
          for (const u of uMatch) emailToUid.set(u.email.toLowerCase(), u.id);
        }
        groupsInput = tRows.map((tr) => ({
          id: tr.id,
          name: tr.name,
          simplify: tr.simplify,
          members: mRows.filter((m) => m.tripId === tr.id).map((m) => ({
            id: m.id,
            userId: m.userId,
            email: m.email,
            name: m.name,
          })),
          expenses: eRows.filter((e) => e.tripId === tr.id).map((e) => ({
            currency: e.currency,
            shares: shRows.filter((s) => s.expenseId === e.id).map((s) => ({ memberId: s.memberId, paid: s.paid, owed: s.owed })),
          })),
          settlements: sRows.filter((s) => s.tripId === tr.id).map((s) => ({
            currency: s.currency,
            from: s.fromMember,
            to: s.toMember,
            amount: s.amount,
          })),
        }));
      }

      const lRows = await db
        .select()
        .from(loans)
        .where(and(or(eq(loans.lenderUserId, owner.id), eq(loans.borrowerUserId, owner.id)), isNull(loans.deletedAt)));
      const repaidByLoan = new Map<string, number>();
      if (lRows.length > 0) {
        const repRows = await db
          .select({ loanId: loanRepayments.loanId, amount: loanRepayments.amount })
          .from(loanRepayments)
          .where(and(inArray(loanRepayments.loanId, lRows.map((l) => l.id)), eq(loanRepayments.status, "confirmed")));
        for (const r of repRows) {
          repaidByLoan.set(r.loanId, (repaidByLoan.get(r.loanId) ?? 0) + r.amount);
        }
      }
      const loanInputs: LoanLedgerInput[] = lRows.map((lr) => ({
        id: lr.id,
        lenderUserId: lr.lenderUserId,
        borrowerUserId: lr.borrowerUserId,
        lenderName: lr.lenderName,
        borrowerName: lr.borrowerName,
        lenderEmail: lr.lenderEmail,
        borrowerEmail: lr.borrowerEmail,
        currency: lr.currency,
        principal: lr.principal,
        repaidMinor: repaidByLoan.get(lr.id) ?? 0,
        forgivenMinor: lr.forgivenMinor,
        note: lr.note,
        dueDate: lr.dueDate,
        confirmedByCounterparty: lr.confirmedByCounterparty,
        status: lr.status,
        tag: lr.tag,
      }));
      const ledgers = aggregateFriendLedgers({
        viewerUserId: owner.id,
        viewerEmail: owner.email,
        groups: groupsInput,
        loans: loanInputs,
        emailToUserId: emailToUid,
      });
      const friend = ledgers.find((f) => f.friendKey === lnk.friendKey);
      const owedEntry = friend ? Object.entries(friend.nets).find(([, v]) => v > 0) : undefined;
      if (!owedEntry || owedEntry[1] <= 0) {
        await db
          .update(friendLinks)
          .set({ autoRemindEveryDays: null, nextRemindAt: null, updatedAt: now })
          .where(eq(friendLinks.id, lnk.id));
        continue;
      }

      const [cur, amtMinor] = owedEntry;
      const nextSent = lnk.autoRemindSent + 1;
      const everyDays = lnk.autoRemindEveryDays ?? 3;
      const nextAt = nextSent < lnk.autoRemindMax ? now + everyDays * DAY_MS : null;
      await db.transaction(async (tx) => {
        await tx
          .update(friendLinks)
          .set({
            autoRemindSent: nextSent,
            nextRemindAt: nextAt,
            lastNudgedAt: now,
            nudgeCount: lnk.nudgeCount + 1,
            updatedAt: now,
          })
          .where(eq(friendLinks.id, lnk.id));
        await tx.insert(nudgeLogs).values({
          id: newId(),
          fromUserId: owner.id,
          friendKey: lnk.friendKey,
          scenario: "gentle_second",
          tone: "friendly",
          lang: owner.lang,
          channel: "schedule",
          currency: cur,
          amount: amtMinor,
          remindAfter: null,
          createdAt: now,
        });
      });

      const amtFormatted = formatMoney(amtMinor, cur, owner.lang);
      const targetUserId = friend?.userId ?? (lnk.friendKey.startsWith("u:") ? lnk.friendKey.slice(2) : null);
      if (targetUserId) {
        await notifyUsersDirect({
          recipientUserIds: [targetUserId],
          channel: "payment",
          title: `Friendly reminder from ${owner.name}`,
          body: `${amtFormatted} is waiting to settle up with ${owner.name} on hisab.`,
          url: `/friends/${encodeURIComponent(`u:${owner.id}`)}`,
        });
      } else {
        await notifyUsersDirect({
          recipientUserIds: [owner.id],
          channel: "payment",
          title: `Scheduled reminder: ${friend?.name ?? "Friend"}`,
          body: `${friend?.name ?? "Your friend"} owes ${amtFormatted}. Open Hisab to share a Pay Link.`,
          url: `/friends/${encodeURIComponent(lnk.friendKey)}?nudge=1`,
        });
      }
      autoRemindersSent += 1;
    }
  }

  const remainingOutbox = await db.select().from(emailOutbox).where(isNull(emailOutbox.sentAt));
  return {
    ok: true,
    recurringPosted,
    digestsSent,
    dueRemindersSent,
    autoRemindersSent,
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
