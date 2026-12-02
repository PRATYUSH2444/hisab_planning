import { createAiApp } from "@hisab/ai-svc";
import { createAuthApp, resolveSessionUser } from "@hisab/auth-svc";
import { createDiscoveryApp } from "@hisab/discovery-svc";
import { createLedgerApp } from "@hisab/ledger-svc";
import { createNotifyApp } from "@hisab/notify-svc";
import { ApiError, attachErrorHandler, type ServiceEnv } from "@hisab/service-kit";
import { createTripApp } from "@hisab/trip-svc";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { cors } from "hono/cors";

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
  "/api/auth/logout",
  "/api/auth/session",
]);

export function createGatewayApp() {
  const app = new Hono<ServiceEnv>();

  app.use("/api/*", cors({ origin: (origin) => origin || "*", credentials: true }));

  // Origin check for browser mutating requests (unless Bearer token is used by mobile/API clients)
  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !c.req.header("authorization")) {
      const origin = c.req.header("Origin");
      if (origin && new URL(origin).host !== new URL(c.req.url).host) {
        const originHost = new URL(origin).hostname;
        const reqHost = new URL(c.req.url).hostname;
        const isDev = process.env.NODE_ENV !== "production" || process.env.DEV_LOGIN === "1";
        const isLocalIp =
          originHost === "localhost" ||
          originHost === "127.0.0.1" ||
          originHost.startsWith("192.168.") ||
          originHost.startsWith("10.") ||
          originHost.startsWith("172.") ||
          originHost.endsWith(".local");

        const appUrl = process.env.APP_URL;
        const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (appUrl) allowedOrigins.push(appUrl);

        const isAllowedOrigin = allowedOrigins.some((ao) => {
          try {
            const allowedHost = new URL(ao.startsWith("http") ? ao : `https://${ao}`).hostname;
            return originHost === allowedHost || originHost.endsWith(`.${allowedHost}`) || origin.startsWith(ao);
          } catch {
            return false;
          }
        });

        if (!isDev && !isLocalIp && !isAllowedOrigin && originHost !== reqHost) {
          throw new ApiError(403, "bad_origin");
        }
      }
    }
    await next();
  });

  // Session resolution middleware
  app.use("/api/*", async (c, next) => {
    const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const token = bearer || getCookie(c, "hisab_session");
    const user = await resolveSessionUser(token);
    if (user) c.set("userId", user.id);

    const isPublic =
      PUBLIC_PATHS.has(c.req.path) ||
      c.req.path.startsWith("/api/public/") ||
      c.req.path === "/api/ledger/receipts/view";
    if (!isPublic && !user) {
      throw new ApiError(401, "not_signed_in");
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true, service: "gateway" }));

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
