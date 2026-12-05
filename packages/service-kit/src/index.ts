import type { Context } from "hono";
import { Hono } from "hono";
import type { ZodType, ZodTypeDef } from "zod";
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

export async function readBody<T>(c: Context, schema: ZodType<T, ZodTypeDef, unknown>): Promise<T> {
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
  const ctxUserId = c.get("userId");
  if (ctxUserId) return ctxUserId;
  const internalSecret = process.env.INTERNAL_SERVICE_SECRET;
  const canTrustHeader =
    process.env.VITEST === "true" ||
    (internalSecret && c.req.header("x-internal-secret") === internalSecret);
  const userId = canTrustHeader ? c.req.header("x-user-id") : undefined;
  if (!userId) throw new ApiError(401, "not_signed_in");
  return userId;
}

export function clientIpFromReq(c: { req: { header: (k: string) => string | undefined } }): string {
  const fwd = c.req.header("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return c.req.header("cf-connecting-ip") || c.req.header("x-real-ip") || "unknown";
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Simple in-memory / Redis-ready cache helper for places & rate limits. */
const memCache = new Map<string, { value: string; expiresAt: number }>();
const MEM_CACHE_MAX = 5000;

function pruneMemCache(now = Date.now()) {
  if (memCache.size < MEM_CACHE_MAX) return;
  for (const [k, v] of memCache.entries()) {
    if (v.expiresAt <= now) memCache.delete(k);
  }
  while (memCache.size >= MEM_CACHE_MAX) {
    const first = memCache.keys().next().value;
    if (!first) break;
    memCache.delete(first);
  }
}

export async function cacheGet(key: string): Promise<string | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const res = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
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
        signal: AbortSignal.timeout(4000),
      });
      return;
    } catch {
      return;
    }
  }
  const now = Date.now();
  pruneMemCache(now);
  memCache.set(key, { value, expiresAt: now + ttlSeconds * 1000 });
}

export async function cacheIncr(key: string, ttlSeconds: number): Promise<number> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const res = await fetch(`${url}/incr/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
      });
      const json = (await res.json()) as { result?: number };
      const count = Number(json.result ?? 1);
      if (count === 1) {
        void fetch(`${url}/expire/${encodeURIComponent(key)}/${ttlSeconds}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(4000),
        }).catch(() => {});
      }
      return count;
    } catch {
      // fallback to local memory if Redis temporarily unreachable
    }
  }
  const now = Date.now();
  const hit = memCache.get(key);
  if (!hit || hit.expiresAt <= now) {
    pruneMemCache(now);
    memCache.set(key, { value: "1", expiresAt: now + ttlSeconds * 1000 });
    return 1;
  }
  const next = (Number(hit.value) || 0) + 1;
  hit.value = String(next);
  return next;
}

/** Real-time in-process pub/sub bus for Server-Sent Events (SSE) live cross-screen sync. */
export interface SyncMessage {
  kind: "collection" | "trip" | "friend" | "notification" | "today";
  resourceId?: string;
  action: string;
  ts: number;
}

type SyncListener = (event: SyncMessage) => void;
const syncListeners = new Map<string, Set<SyncListener>>();
const syncHistory = new Map<string, SyncMessage[]>();
const SYNC_HISTORY_TTL_MS = 90_000;
const SYNC_HISTORY_MAX = 30;

function redisCreds(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url && token ? { url, token } : null;
}

export function recentSyncEvents(userId: string, sinceTs: number): SyncMessage[] {
  const cutoff = Math.max(sinceTs, Date.now() - SYNC_HISTORY_TTL_MS);
  const items = syncHistory.get(userId);
  if (!items || items.length === 0) return [];
  return items.filter((ev) => ev.ts > cutoff);
}

/**
 * Multi-instance-safe sync event reader: merges local memory with Upstash Redis when configured.
 */
export async function recentSyncEventsAsync(userId: string, sinceTs: number): Promise<SyncMessage[]> {
  const cutoff = Math.max(sinceTs, Date.now() - SYNC_HISTORY_TTL_MS);
  const local = recentSyncEvents(userId, cutoff);
  const creds = redisCreds();
  if (!creds) return local;

  try {
    const key = `sync:u:${userId}`;
    const res = await fetch(`${creds.url}/lrange/${encodeURIComponent(key)}/0/${SYNC_HISTORY_MAX - 1}`, {
      headers: { Authorization: `Bearer ${creds.token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return local;
    const json = (await res.json()) as { result?: string[] };
    const merged = [...local];
    const seen = new Set(local.map((e) => `${e.ts}:${e.kind}:${e.resourceId ?? ""}:${e.action}`));
    for (const raw of json.result ?? []) {
      try {
        const parsed = JSON.parse(raw) as SyncMessage;
        if (parsed && typeof parsed.ts === "number" && parsed.ts > cutoff) {
          const sig = `${parsed.ts}:${parsed.kind}:${parsed.resourceId ?? ""}:${parsed.action}`;
          if (!seen.has(sig)) {
            seen.add(sig);
            merged.push(parsed);
          }
        }
      } catch {
        // ignore malformed cached entry
      }
    }
    return merged.sort((a, b) => a.ts - b.ts);
  } catch {
    return local;
  }
}

export function subscribeSyncEvents(userId: string, listener: SyncListener): () => void {
  let set = syncListeners.get(userId);
  if (!set) {
    set = new Set();
    syncListeners.set(userId, set);
  }
  set.add(listener);
  return () => {
    const cur = syncListeners.get(userId);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) syncListeners.delete(userId);
  };
}

export function publishSyncEvent(
  userIds: string[],
  event: Omit<SyncMessage, "ts"> & { ts?: number },
): void {
  const now = event.ts ?? Date.now();
  const payload: SyncMessage = { ...event, ts: now };
  const uniq = [...new Set(userIds.filter(Boolean))];
  const minKeep = now - SYNC_HISTORY_TTL_MS;
  for (const uid of uniq) {
    const hist = (syncHistory.get(uid) ?? []).filter((e) => e.ts >= minKeep);
    hist.push(payload);
    if (hist.length > SYNC_HISTORY_MAX) hist.splice(0, hist.length - SYNC_HISTORY_MAX);
    syncHistory.set(uid, hist);

    const set = syncListeners.get(uid);
    if (!set) continue;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        // ignore listener failure so other subscribers still receive events
      }
    }
  }

  const creds = redisCreds();
  if (creds && uniq.length > 0) {
    const serialized = JSON.stringify(payload);
    const ttlSec = Math.ceil(SYNC_HISTORY_TTL_MS / 1000);
    const commands: Array<Array<string | number>> = [];
    for (const uid of uniq) {
      const key = `sync:u:${uid}`;
      commands.push(["LPUSH", key, serialized]);
      commands.push(["LTRIM", key, 0, SYNC_HISTORY_MAX - 1]);
      commands.push(["EXPIRE", key, ttlSec]);
    }
    void fetch(`${creds.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  }
}
