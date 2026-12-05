import type { PublicLinkKind } from "@hisab/contracts";
import { getDb, publicLinks } from "@hisab/db";
import { newId, sha256 } from "@hisab/service-kit";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

type DbInstance = Awaited<ReturnType<typeof getDb>>;
type SealKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

let cachedSealKey: Promise<SealKey> | null = null;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function getSealKey(): Promise<SealKey> {
  if (!cachedSealKey) {
    cachedSealKey = (async () => {
      const secret = process.env.RECEIPT_SIGNING_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
      if (!secret && process.env.NODE_ENV === "production" && process.env.VITEST !== "true") {
        throw new Error("[publicLinkHelpers] RECEIPT_SIGNING_SECRET (or AUTH_SECRET) must be set in production.");
      }
      const keyMaterial = secret || "hisab-dev-public-link-seal";
      const material = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${keyMaterial}:hisab-public-link-v1`),
      );
      return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    })();
  }
  return cachedSealKey;
}

/** Encrypts a raw capability token with AES-GCM for storage inside owner-scoped publicLinks.meta. */
export async function sealShareToken(rawToken: string): Promise<string> {
  const key = await getSealKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(rawToken);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  return `v1.${toBase64Url(iv)}.${toBase64Url(cipher)}`;
}

/** Decrypts a sealed share token from publicLinks.meta; returns null if unreadable or legacy. */
export async function unsealShareToken(meta: Record<string, unknown> | null | undefined): Promise<string | null> {
  const sealed = meta && typeof meta.sealedToken === "string" ? meta.sealedToken : null;
  if (!sealed || !sealed.startsWith("v1.")) return null;
  const parts = sealed.split(".");
  if (parts.length !== 3) return null;
  const iv = fromBase64Url(parts[1]!);
  const cipher = fromBase64Url(parts[2]!);
  if (!iv || !cipher || iv.length !== 12) return null;
  try {
    const key = await getSealKey();
    const ivBuf = new Uint8Array(iv);
    const cipherBuf = new Uint8Array(cipher);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ivBuf }, key, cipherBuf);
    const decoded = new TextDecoder().decode(plain);
    return decoded || null;
  } catch {
    return null;
  }
}

/**
 * Converts a canonical friendKey to an opaque target_id for `public_links` so raw email PII
 * is never persisted in `public_links.target_id`.
 */
export async function toOpaqueTargetId(kind: PublicLinkKind, rawTargetId: string): Promise<string> {
  if (kind !== "pay" || !rawTargetId.startsWith("e:")) return rawTargetId;
  const hash = await sha256(rawTargetId.slice(2).trim().toLowerCase());
  return `eh:${hash.slice(0, 24)}`;
}

export async function friendTargetMatches(targetId: string, friendKey: string): Promise<boolean> {
  if (targetId === friendKey) return true;
  if (targetId.startsWith("eh:") && friendKey.startsWith("e:")) {
    return targetId === (await toOpaqueTargetId("pay", friendKey));
  }
  return false;
}

/** Builds the public share path for any supported PublicLinkKind. */
export function publicLinkPath(kind: PublicLinkKind, rawToken: string): string {
  switch (kind) {
    case "collection":
      return `/c/${rawToken}`;
    case "loan":
      return `/loan/${rawToken}`;
    case "claim":
      return `/claim/${rawToken}`;
    case "pay":
    default:
      return `/pay/${rawToken}`;
  }
}

/**
 * Ensures at most ONE active unrevoked public link exists for (ownerId, kind, targetType, targetId).
 * Reuses an existing valid sealed token when rotate !== true so repeated taps don't invalidate sent links.
 */
export async function ensureCanonicalPublicLink(params: {
  db: DbInstance;
  ownerId: string;
  kind: PublicLinkKind;
  targetType: string;
  targetId: string;
  expiresAt: number;
  meta: Record<string, unknown>;
  rotate?: boolean;
}): Promise<{ token: string; url: string; tokenHash: string; expiresAt: number; reused: boolean }> {
  const now = Date.now();
  const { db, ownerId, kind, targetType, targetId: rawTargetId, expiresAt, meta, rotate } = params;
  const targetId = await toOpaqueTargetId(kind, rawTargetId);

  if (!rotate) {
    const activeRows = await db
      .select()
      .from(publicLinks)
      .where(
        and(
          eq(publicLinks.ownerId, ownerId),
          eq(publicLinks.kind, kind),
          eq(publicLinks.targetType, targetType),
          eq(publicLinks.targetId, targetId),
          isNull(publicLinks.revokedAt),
        ),
      )
      .orderBy(desc(publicLinks.createdAt));

    for (const candidate of activeRows) {
      if (candidate.expiresAt < now) continue;
      const rawToken = await unsealShareToken(candidate.meta);
      if (!rawToken) continue;

      const extraDupes = activeRows.filter((r) => r.tokenHash !== candidate.tokenHash).map((r) => r.tokenHash);
      if (extraDupes.length > 0 || candidate.expiresAt !== expiresAt) {
        await db.transaction(async (tx) => {
          if (extraDupes.length > 0) {
            await tx.update(publicLinks).set({ revokedAt: now }).where(inArray(publicLinks.tokenHash, extraDupes));
          }
          if (candidate.expiresAt !== expiresAt) {
            await tx.update(publicLinks).set({ expiresAt }).where(eq(publicLinks.tokenHash, candidate.tokenHash));
          }
        });
      }

      return {
        token: rawToken,
        url: publicLinkPath(kind, rawToken),
        tokenHash: candidate.tokenHash,
        expiresAt,
        reused: true,
      };
    }
  }

  const rawToken = newId();
  const tokenHash = await sha256(rawToken);
  const sealedToken = await sealShareToken(rawToken);

  await db.transaction(async (tx) => {
    await tx
      .update(publicLinks)
      .set({ revokedAt: now })
      .where(
        and(
          eq(publicLinks.ownerId, ownerId),
          eq(publicLinks.kind, kind),
          eq(publicLinks.targetType, targetType),
          eq(publicLinks.targetId, targetId),
          isNull(publicLinks.revokedAt),
        ),
      );
    await tx.insert(publicLinks).values({
      tokenHash,
      kind,
      ownerId,
      targetType,
      targetId,
      meta: { ...meta, sealedToken },
      expiresAt,
      revokedAt: null,
      createdAt: now,
      lastAccessedAt: null,
    });
  });

  return {
    token: rawToken,
    url: publicLinkPath(kind, rawToken),
    tokenHash,
    expiresAt,
    reused: false,
  };
}
