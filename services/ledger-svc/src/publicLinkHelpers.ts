import type { PublicLinkKind } from "@hisab/contracts";
import { collections, getDb, publicLinks } from "@hisab/db";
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
      const secret =
        process.env.RECEIPT_SIGNING_SECRET ||
        process.env.AUTH_SECRET ||
        process.env.DATABASE_URL ||
        "hisab-dev-public-link-seal";
      const material = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${secret}:hisab-public-link-v1`),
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

/** Decrypts a sealed share token from publicLinks.meta; returns null for legacy rows without sealedToken. */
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
  preferredTokenHash?: string | null;
  rotate?: boolean;
  syncCollectionTokenHash?: boolean;
}): Promise<{ token: string; url: string; tokenHash: string; expiresAt: number; reused: boolean }> {
  const now = Date.now();
  const { db, ownerId, kind, targetType, targetId, expiresAt, meta, preferredTokenHash, rotate, syncCollectionTokenHash } =
    params;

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

    const ordered = preferredTokenHash
      ? [
          ...activeRows.filter((r) => r.tokenHash === preferredTokenHash),
          ...activeRows.filter((r) => r.tokenHash !== preferredTokenHash),
        ]
      : activeRows;

    for (const candidate of ordered) {
      if (candidate.expiresAt < now) continue;
      const rawToken = await unsealShareToken(candidate.meta);
      if (!rawToken) continue;

      const extraDupes = activeRows.filter((r) => r.tokenHash !== candidate.tokenHash).map((r) => r.tokenHash);
      if (extraDupes.length > 0 || candidate.expiresAt !== expiresAt || (syncCollectionTokenHash && preferredTokenHash !== candidate.tokenHash)) {
        await db.transaction(async (tx) => {
          if (extraDupes.length > 0) {
            await tx.update(publicLinks).set({ revokedAt: now }).where(inArray(publicLinks.tokenHash, extraDupes));
          }
          if (candidate.expiresAt !== expiresAt) {
            await tx.update(publicLinks).set({ expiresAt }).where(eq(publicLinks.tokenHash, candidate.tokenHash));
          }
          if (syncCollectionTokenHash) {
            await tx.update(collections).set({ tokenHash: candidate.tokenHash }).where(eq(collections.id, targetId));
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
    if (syncCollectionTokenHash) {
      await tx.update(collections).set({ tokenHash }).where(eq(collections.id, targetId));
    }
  });

  return {
    token: rawToken,
    url: publicLinkPath(kind, rawToken),
    tokenHash,
    expiresAt,
    reused: false,
  };
}
