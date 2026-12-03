import { createHmac } from "node:crypto";
import { expenses, getDb, receiptBlobs, tripMembers } from "@hisab/db";
import { ApiError } from "@hisab/service-kit";
import { and, eq, isNotNull, isNull, lt } from "drizzle-orm";

const ALLOWED_RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const UNDO_PURGE_MS = 7 * 24 * 60 * 60 * 1000;
const SIGNED_URL_TTL_MS = 10 * 60 * 1000;

let cachedFallbackSecret: string | null = null;
function getSigningSecret(): string {
  const configured = process.env.RECEIPT_SIGNING_SECRET || process.env.AUTH_SECRET;
  if (configured) return configured;
  if (!cachedFallbackSecret) {
    if (process.env.DATABASE_URL) {
      if (process.env.NODE_ENV === "production") {
        console.warn("[receiptVault] RECEIPT_SIGNING_SECRET / AUTH_SECRET not set; deriving secret from DATABASE_URL.");
      }
      cachedFallbackSecret = createHmac("sha256", "hisab-receipt-vault").update(process.env.DATABASE_URL).digest("hex");
    } else {
      cachedFallbackSecret = "hisab-dev-receipt-signing-secret";
    }
  }
  return cachedFallbackSecret;
}

async function hmacHex(message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(getSigningSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function putReceiptBlob(params: {
  key: string;
  contentType: string;
  bytes: Uint8Array;
  uploadedBy: string;
}): Promise<{ r2Key: string }> {
  const mime = params.contentType.split(";")[0]?.trim().toLowerCase() ?? "image/jpeg";
  if (!ALLOWED_RECEIPT_TYPES.has(mime)) {
    throw new ApiError(400, "unsupported_receipt_type");
  }
  if (params.bytes.byteLength === 0 || params.bytes.byteLength > MAX_RECEIPT_BYTES) {
    throw new ApiError(400, "invalid_receipt_size");
  }

  let storedPayload = Buffer.from(params.bytes).toString("base64");
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (blobToken) {
    const res = await fetch(`https://blob.vercel-storage.com/${params.key}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${blobToken}`,
        "x-content-type": mime,
        "x-add-random-suffix": "0",
      },
      body: Buffer.from(params.bytes),
    });
    if (!res.ok) {
      throw new ApiError(502, "blob_upload_failed");
    }
    const json = (await res.json()) as { url?: string };
    if (!json.url) throw new ApiError(502, "blob_upload_failed");
    storedPayload = `blob:${json.url}`;
  }

  const db = await getDb();
  await db
    .insert(receiptBlobs)
    .values({
      key: params.key,
      contentType: mime,
      bytesB64: storedPayload,
      sizeBytes: params.bytes.byteLength,
      uploadedBy: params.uploadedBy,
      createdAt: Date.now(),
      deletedAt: null,
    })
    .onConflictDoNothing();

  // Opportunistic purge of blobs whose undo window expired
  void purgeExpiredReceipts().catch(() => {});

  return { r2Key: params.key };
}

export async function getReceiptBytes(key: string): Promise<{ contentType: string; bytes: Uint8Array } | null> {
  const db = await getDb();
  const row = (
    await db
      .select()
      .from(receiptBlobs)
      .where(and(eq(receiptBlobs.key, key), isNull(receiptBlobs.deletedAt)))
  )[0];
  if (!row) return null;

  if (row.bytesB64.startsWith("blob:")) {
    const url = row.bytesB64.slice(5);
    const res = await fetch(url);
    if (!res.ok) return null;
    const arr = new Uint8Array(await res.arrayBuffer());
    return { contentType: row.contentType, bytes: arr };
  }

  return {
    contentType: row.contentType,
    bytes: new Uint8Array(Buffer.from(row.bytesB64, "base64")),
  };
}

export async function userCanAccessReceipt(key: string, userId: string): Promise<boolean> {
  const db = await getDb();
  const blob = (await db.select().from(receiptBlobs).where(and(eq(receiptBlobs.key, key), isNull(receiptBlobs.deletedAt))))[0];
  if (!blob) return false;
  if (blob.uploadedBy === userId) return true;

  const linked = await db
    .select({ tripId: expenses.tripId })
    .from(expenses)
    .where(and(eq(expenses.receiptKey, key), isNull(expenses.deletedAt)));
  if (linked.length === 0) return false;

  const myTripIds = new Set(
    (await db.select({ tripId: tripMembers.tripId }).from(tripMembers).where(eq(tripMembers.userId, userId))).map((r) => r.tripId),
  );
  return linked.some((e) => myTripIds.has(e.tripId));
}

export async function createSignedReceiptUrl(key: string, userId: string): Promise<{ url: string; expiresAt: number }> {
  const ok = await userCanAccessReceipt(key, userId);
  if (!ok) throw new ApiError(404, "not_found");
  return createSignedKeyUrl(key);
}

export async function createSignedKeyUrl(key: string): Promise<{ url: string; expiresAt: number }> {
  const expiresAt = Date.now() + SIGNED_URL_TTL_MS;
  const sig = await hmacHex(`${key}:${expiresAt}`);
  return {
    url: `/api/ledger/receipts/view?k=${encodeURIComponent(key)}&exp=${expiresAt}&sig=${sig}`,
    expiresAt,
  };
}

export async function verifySignedReceiptRequest(key: string, expStr: string, sig: string): Promise<boolean> {
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  if (!key || !sig) return false;
  const expected = await hmacHex(`${key}:${exp}`);
  return constantTimeEqual(expected, sig);
}

export async function softDeleteReceiptForExpense(key: string): Promise<void> {
  const db = await getDb();
  await db.update(receiptBlobs).set({ deletedAt: Date.now() }).where(eq(receiptBlobs.key, key));
}

export async function restoreReceiptForExpense(key: string): Promise<void> {
  const db = await getDb();
  await db.update(receiptBlobs).set({ deletedAt: null }).where(eq(receiptBlobs.key, key));
}

export async function deleteReceiptNow(key: string, userId: string): Promise<void> {
  const db = await getDb();
  const blob = (await db.select().from(receiptBlobs).where(eq(receiptBlobs.key, key)))[0];
  if (!blob) throw new ApiError(404, "not_found");
  if (blob.uploadedBy !== userId) {
    const canAccess = await userCanAccessReceipt(key, userId);
    if (!canAccess) throw new ApiError(404, "not_found");
  }
  await removeBlobRow(blob.key, blob.bytesB64);
}

async function removeBlobRow(key: string, bytesB64: string): Promise<void> {
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (blobToken && bytesB64.startsWith("blob:")) {
    const url = bytesB64.slice(5);
    await fetch(`https://blob.vercel-storage.com/delete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${blobToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ urls: [url] }),
    }).catch(() => {});
  }
  const db = await getDb();
  await db.delete(receiptBlobs).where(eq(receiptBlobs.key, key));
}

export async function purgeExpiredReceipts(): Promise<number> {
  const cutoff = Date.now() - UNDO_PURGE_MS;
  const db = await getDb();
  const expired = await db
    .select({ key: receiptBlobs.key, bytesB64: receiptBlobs.bytesB64 })
    .from(receiptBlobs)
    .where(and(isNotNull(receiptBlobs.deletedAt), lt(receiptBlobs.deletedAt, cutoff)))
    .limit(20);
  for (const row of expired) {
    await removeBlobRow(row.key, row.bytesB64);
  }
  return expired.length;
}
