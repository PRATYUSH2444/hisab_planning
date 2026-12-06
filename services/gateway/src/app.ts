import { createAiApp } from "@hisab/ai-svc";
import { createAuthApp, resolveSessionUser } from "@hisab/auth-svc";
import { createDiscoveryApp } from "@hisab/discovery-svc";
import { createLedgerApp } from "@hisab/ledger-svc";
import { createNotifyApp } from "@hisab/notify-svc";
import { createTripApp } from "@hisab/trip-svc";
import {
  ApiError,
  attachErrorHandler,
  recentSyncEventsAsync,
  subscribeSyncEvents,
  type ServiceEnv,
  type SyncMessage,
} from "@hisab/service-kit";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";

const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/config",
  "/api/auth/google",
  "/api/auth/apple",
  "/api/auth/register",
  "/api/auth/login",
  "/api/auth/demo",
  "/api/auth/email/start",
  "/api/auth/email/verify",
  "/api/auth/password/reset",
  "/api/auth/logout",
  "/api/auth/session",
]);

function isOriginAllowed(origin: string, reqUrl: string): boolean {
  let originUrl: URL;
  let reqHost: string;
  try {
    originUrl = new URL(origin);
    reqHost = new URL(reqUrl).hostname;
  } catch {
    return false;
  }
  const originHost = originUrl.hostname.toLowerCase();
  if (originHost === reqHost.toLowerCase()) return true;

  const isDev = process.env.NODE_ENV !== "production" || process.env.DEV_LOGIN === "1";
  if (isDev) return true;

  const isLocalIp =
    originHost === "localhost" ||
    originHost === "127.0.0.1" ||
    originHost.startsWith("192.168.") ||
    originHost.startsWith("10.") ||
    originHost.startsWith("172.") ||
    originHost.endsWith(".local");
  if (isLocalIp) return true;

  const rawAllowed = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (process.env.APP_URL) rawAllowed.push(process.env.APP_URL.trim());

  return rawAllowed.some((ao) => {
    try {
      const normalized = ao.includes("://") ? ao : `https://${ao}`;
      const cleaned = normalized.replace("://*.", "://");
      const allowedUrl = new URL(cleaned);
      const allowedHost = allowedUrl.hostname.toLowerCase();
      if (ao.includes("*.")) {
        return originHost === allowedHost || originHost.endsWith(`.${allowedHost}`);
      }
      return originHost === allowedHost;
    } catch {
      return false;
    }
  });
}

export function createGatewayApp() {
  const app = new Hono<ServiceEnv>();

  app.use("*", async (c, next) => {
    await next();
    c.header("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  });

  app.use(
    "/api/*",
    cors({
      origin: (origin, c) => {
        if (!origin) return "";
        return isOriginAllowed(origin, c.req.url) ? origin : "";
      },
      credentials: true,
    }),
  );

  // Session resolution & CSRF Origin validation middleware
  app.use("/api/*", async (c, next) => {
    const authHeader = c.req.header("authorization") ?? "";
    const bearer = authHeader.replace(/^Bearer\s+/i, "").trim();
    const cronSecret = process.env.CRON_SECRET?.trim();
    const isCronAuth =
      Boolean(cronSecret && bearer && bearer === cronSecret) &&
      (c.req.path === "/api/cron/cleanup" || c.req.path === "/api/cron/tick");

    const cookieToken = getCookie(c, "hisab_session");
    const bearerUser = bearer && !isCronAuth ? await resolveSessionUser(bearer) : null;
    const user = bearerUser ?? (cookieToken ? await resolveSessionUser(cookieToken) : null);
    if (user) c.set("userId", user.id);

    // Enforce origin check on mutating browser requests unless authenticated via verified Bearer/Cron token
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !bearerUser && !isCronAuth) {
      const origin = c.req.header("Origin") || c.req.header("Referer");
      if (origin && !isOriginAllowed(origin, c.req.url)) {
        throw new ApiError(403, "bad_origin");
      }
    }

    const isPublic =
      PUBLIC_PATHS.has(c.req.path) ||
      c.req.path.startsWith("/api/public/") ||
      c.req.path === "/api/ledger/receipts/view" ||
      isCronAuth;
    if (!isPublic && !user) {
      throw new ApiError(401, "not_signed_in");
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true, service: "gateway" }));

  app.get("/api/events/stream", (c) => {
    const userId = c.get("userId");
    if (!userId) return c.json({ error: "not_signed_in" }, 401);
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      let alive = true;
      let lastTs = Number(c.req.query("since") ?? "0") || Date.now();
      const send = (event: string, data: unknown) => {
        if (!alive) return;
        void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {
          alive = false;
        });
      };
      send("ready", { ts: Date.now() });
      const replay = await recentSyncEventsAsync(userId, lastTs);
      for (const ev of replay) {
        if (ev.ts > lastTs) lastTs = ev.ts;
        send("sync", ev);
      }
      const unsubscribe = subscribeSyncEvents(userId, (ev) => {
        if (ev.ts > lastTs) lastTs = ev.ts;
        send("sync", ev);
      });
      const heartbeat = setInterval(() => {
        send("ping", { ts: Date.now() });
      }, 15_000);
      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          alive = false;
          resolve();
        });
      });
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.get("/api/events/poll", async (c) => {
    const userId = c.get("userId");
    if (!userId) return c.json({ error: "not_signed_in" }, 401);
    c.header("Cache-Control", "no-store");
    const since = Number(c.req.query("since") ?? "0") || 0;
    const queued = await recentSyncEventsAsync(userId, since);
    if (queued.length > 0) {
      return c.json({ ts: queued[queued.length - 1]!.ts, events: queued });
    }

    const events = await new Promise<SyncMessage[]>((resolve) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (items: SyncMessage[]) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        unsub();
        resolve(items);
      };
      const unsub = subscribeSyncEvents(userId, (ev) => finish([ev]));
      timer = setTimeout(() => finish([]), 15_000);
      c.req.raw.signal?.addEventListener("abort", () => finish([]), { once: true });
    });

    const ts = events.length > 0 ? events[events.length - 1]!.ts : Date.now();
    return c.json({ ts, events });
  });

  const authApp = createAuthApp();
  const tripApp = createTripApp();
  const ledgerApp = createLedgerApp();
  const discoveryApp = createDiscoveryApp();
  const aiApp = createAiApp();
  const notifyApp = createNotifyApp();

  app.route("/api", authApp);
  app.route("/api", tripApp);
  app.route("/api", ledgerApp);
  app.route("/api", discoveryApp);
  app.route("/api", aiApp);
  app.route("/api", notifyApp);

  return attachErrorHandler(app);
}
