import type { Context } from "hono";
import { Hono } from "hono";
import type { ZodType } from "zod";
import type { User } from "@hisab/contracts";

export type ServiceEnv = {
  Variables: {
    userId: string;
    user?: User;
  };
};

export type ServiceCtx = Context<ServiceEnv>;

export class ApiError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503,
    public code: string,
  ) {
    super(code);
  }
}

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function readBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, "invalid_input");
  return parsed.data;
}

export async function readRawJson(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ApiError(400, "invalid_input");
  }
  return body as Record<string, unknown>;
}

export function attachErrorHandler<T extends { Variables: Record<string, unknown> }>(app: Hono<T>) {
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json({ error: err.code }, err.status);
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });
  return app;
}

export function requireUserId(c: ServiceCtx): string {
  const userId = c.get("userId") || c.req.header("x-user-id");
  if (!userId) throw new ApiError(401, "not_signed_in");
  return userId;
}

/** Simple in-memory / Redis-ready cache helper for places & rate limits. */
const memCache = new Map<string, { value: string; expiresAt: number }>();

export async function cacheGet(key: string): Promise<string | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const res = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as { result: string | null };
      return json.result;
    } catch {
      return null;
    }
  }
  const hit = memCache.get(key);
  if (!hit || hit.expiresAt < Date.now()) {
    memCache.delete(key);
    return null;
  }
  return hit.value;
}

export async function cacheSet(key: string, value: string, ttlSeconds: number): Promise<void> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      await fetch(`${url}/set/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ value, ex: ttlSeconds }),
      });
      return;
    } catch {
      return;
    }
  }
  memCache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}
