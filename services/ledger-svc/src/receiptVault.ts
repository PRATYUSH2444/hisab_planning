import { createHash, createHmac } from "node:crypto";
import { del as vercelDel, get as vercelGet, put as vercelPut } from "@vercel/blob";
import {
  collectionContributions,
  collections,
  dishClaimSessions,
  expenses,
  getDb,
  loanRepayments,
  loans,
  payClaims,
  receiptBlobs,
  settlements,
  tripMembers,
  users,
} from "@hisab/db";
import { ApiError } from "@hisab/service-kit";
import { and, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";

const ALLOWED_RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const UNDO_PURGE_MS = 7 * 24 * 60 * 60 * 1000;
const ORPHAN_SWEEP_MS = 24 * 60 * 60 * 1000;
const SIGNED_URL_TTL_MS = 10 * 60 * 1000;

let cachedDevSecret: string | null = null;

export function getReceiptSigningSecret(): string {
  const configured = process.env.RECEIPT_SIGNING_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production" && process.env.VITEST !== "true") {
    throw new Error("[receiptVault] RECEIPT_SIGNING_SECRET (or AUTH_SECRET) must be set in production.");
  }
  if (!cachedDevSecret) {
    cachedDevSecret = "hisab-dev-receipt-signing-secret";
  }
  return cachedDevSecret;
}

function getR2Config(): {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
} | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  if (accountId && accessKeyId && secretAccessKey && bucket) {
    return { accountId, accessKeyId, secretAccessKey, bucket };
  }
  return null;
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256Raw(key: Buffer | string, msg: string): Buffer {
  return createHmac("sha256", key).update(msg).digest();
}

async function r2SignedFetch(
  method: "PUT" | "GET" | "DELETE",
  objectKey: string,
  body?: Uint8Array,
  contentType?: string,
): Promise<Response> {
  const cfg = getR2Config();
  if (!cfg) throw new Error("R2 not configured");

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const cleanKey = objectKey.replace(/^\/+/, "");
  const canonicalUri = `/${cfg.bucket}/${cleanKey.split("/").map(encodeURIComponent).join("/")}`;
  const payloadHash = sha256Hex(body ?? new Uint8Array(0));

  const headersMap: Record<string, string> = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (contentType) headersMap["content-type"] = contentType;

  const sortedKeys = Object.keys(headersMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k]}\n`).join("");
  const signedHeaders = sortedKeys.join(";");
  const canonicalRequest = `${method}\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`;

  const kDate = hmacSha256Raw(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256Raw(kDate, "auto");
  const kService = hmacSha256Raw(kRegion, "s3");
  const kSigning = hmacSha256Raw(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const reqHeaders: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authorization,
  };
  if (contentType) reqHeaders["Content-Type"] = contentType;

  return fetch(`https://${host}${canonicalUri}`, {
    method,
    headers: reqHeaders,
    body: body ? Buffer.from(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
}

async function hmacHex(message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(getReceiptSigningSecret()),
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
  skipDedup?: boolean;
}): Promise<{ r2Key: string }> {
  const mime = params.contentType.split(";")[0]?.trim().toLowerCase() ?? "image/jpeg";
  if (!ALLOWED_RECEIPT_TYPES.has(mime)) {
    throw new ApiError(400, "unsupported_receipt_type");
  }
  if (params.bytes.byteLength === 0 || params.bytes.byteLength > MAX_RECEIPT_BYTES) {
    throw new ApiError(400, "invalid_receipt_size");
  }

  const contentHash = sha256Hex(params.bytes);
  const db = await getDb();

  // Content-hash deduplication per uploader (disabled for public pay-claim proof isolation)
  if (!params.skipDedup) {
    const existing = (
      await db
        .select({ key: receiptBlobs.key })
        .from(receiptBlobs)
        .where(
          and(
            eq(receiptBlobs.uploadedBy, params.uploadedBy),
            eq(receiptBlobs.sha256, contentHash),
            isNull(receiptBlobs.deletedAt),
          ),
        )
        .limit(1)
    )[0];
    if (existing) {
      return { r2Key: existing.key };
    }
  }

  let storageProvider: "postgres" | "vercel_blob" | "r2" = "postgres";
  let objectUrl: string | null = null;
  let bytesB64: string | null = Buffer.from(params.bytes).toString("base64");

  const r2Cfg = getR2Config();
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();

  if (r2Cfg) {
    const res = await r2SignedFetch("PUT", params.key, params.bytes, mime);
    if (!res.ok) throw new ApiError(502, "r2_upload_failed");
    storageProvider = "r2";
    objectUrl = `r2:${params.key}`;
    bytesB64 = null;
  } else if (blobToken) {
    const access = process.env.BLOB_ACCESS?.trim().toLowerCase() === "public" ? "public" : "private";
    const uploaded = await vercelPut(params.key, Buffer.from(params.bytes), {
      access,
      contentType: mime,
      addRandomSuffix: false,
      allowOverwrite: true,
      token: blobToken,
      abortSignal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!uploaded?.url) throw new ApiError(502, "blob_upload_failed");
    storageProvider = "vercel_blob";
    objectUrl = uploaded.url;
    bytesB64 = null;
  }

  await db
    .insert(receiptBlobs)
    .values({
      key: params.key,
      contentType: mime,
      storageProvider,
      objectUrl,
      bytesB64,
      sha256: contentHash,
      sizeBytes: params.bytes.byteLength,
      uploadedBy: params.uploadedBy,
      createdAt: Date.now(),
      deletedAt: null,
    })
    .onConflictDoNothing();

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

  if (row.storageProvider === "r2" || row.objectUrl?.startsWith("r2:")) {
    const objKey = (row.objectUrl ?? `r2:${row.key}`).slice(3);
    const res = await r2SignedFetch("GET", objKey);
    if (!res.ok) return null;
    return { contentType: row.contentType, bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  if (row.storageProvider === "vercel_blob" && row.objectUrl) {
    const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
    if (blobToken) {
      const primaryAccess =
        row.objectUrl.includes(".private.") || process.env.BLOB_ACCESS?.trim().toLowerCase() !== "public"
          ? "private"
          : "public";
      const res = await vercelGet(row.objectUrl, {
        access: primaryAccess,
        token: blobToken,
        abortSignal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      if (res && res.statusCode === 200 && res.stream) {
        return { contentType: row.contentType, bytes: new Uint8Array(await new Response(res.stream).arrayBuffer()) };
      }
      const fallback = await vercelGet(row.objectUrl, {
        access: primaryAccess === "private" ? "public" : "private",
        token: blobToken,
        abortSignal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      if (fallback && fallback.statusCode === 200 && fallback.stream) {
        return { contentType: row.contentType, bytes: new Uint8Array(await new Response(fallback.stream).arrayBuffer()) };
      }
      return null;
    }
    const res = await fetch(row.objectUrl, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return { contentType: row.contentType, bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  if (row.bytesB64?.startsWith("blob:")) {
    const res = await fetch(row.bytesB64.slice(5), { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return { contentType: row.contentType, bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  if (!row.bytesB64) return null;
  return {
    contentType: row.contentType,
    bytes: new Uint8Array(Buffer.from(row.bytesB64, "base64")),
  };
}

export async function userCanAccessReceipt(key: string, userId: string): Promise<boolean> {
  const db = await getDb();
  const blob = (
    await db.select().from(receiptBlobs).where(and(eq(receiptBlobs.key, key), isNull(receiptBlobs.deletedAt)))
  )[0];
  if (!blob) return false;
  if (blob.uploadedBy === userId) return true;

  const [linkedExp, linkedDish, linkedCol, linkedClaim, linkedSettlements, linkedRepayments, qrUsers] = await Promise.all([
    db.select({ tripId: expenses.tripId }).from(expenses).where(and(eq(expenses.receiptKey, key), isNull(expenses.deletedAt))),
    db.select({ tripId: dishClaimSessions.tripId }).from(dishClaimSessions).where(eq(dishClaimSessions.receiptKey, key)),
    db
      .select({ collectionId: collectionContributions.collectionId })
      .from(collectionContributions)
      .where(and(eq(collectionContributions.receiptKey, key), isNull(collectionContributions.deletedAt))),
    db
      .select({ id: payClaims.id })
      .from(payClaims)
      .where(and(eq(payClaims.proofKey, key), or(eq(payClaims.toUserId, userId), eq(payClaims.fromUserId, userId))))
      .limit(1),
    db
      .select({ tripId: settlements.tripId })
      .from(settlements)
      .where(and(eq(settlements.proofKey, key), isNull(settlements.deletedAt))),
    db
      .select({ id: loanRepayments.id })
      .from(loanRepayments)
      .innerJoin(loans, eq(loans.id, loanRepayments.loanId))
      .where(and(eq(loanRepayments.proofKey, key), isNull(loans.deletedAt), or(eq(loans.lenderUserId, userId), eq(loans.borrowerUserId, userId))))
      .limit(1),
    db.select({ id: users.id }).from(users).where(eq(users.paymentQrKey, key)).limit(1),
  ]);

  if (qrUsers.length > 0 || linkedClaim.length > 0 || linkedRepayments.length > 0) return true;

  const tripIdsNeeded = [
    ...new Set([
      ...linkedExp.map((e) => e.tripId),
      ...linkedDish.map((d) => d.tripId),
      ...linkedSettlements.map((s) => s.tripId),
    ]),
  ];
  if (tripIdsNeeded.length > 0) {
    const myTripHit = await db
      .select({ tripId: tripMembers.tripId })
      .from(tripMembers)
      .where(and(eq(tripMembers.userId, userId), inArray(tripMembers.tripId, tripIdsNeeded)))
      .limit(1);
    if (myTripHit.length > 0) return true;
  }

  if (linkedCol.length > 0) {
    const colHit = await db
      .select({ id: collections.id })
      .from(collections)
      .where(
        and(
          inArray(collections.id, linkedCol.map((c) => c.collectionId)),
          eq(collections.ownerId, userId),
          isNull(collections.deletedAt),
        ),
      )
      .limit(1);
    if (colHit.length > 0) return true;
  }

  return false;
}

export async function assertOwnedReceiptKey(key: string | null | undefined, userId: string): Promise<string | null> {
  const clean = typeof key === "string" ? key.trim() : "";
  if (!clean) return null;
  const db = await getDb();
  const row = (
    await db
      .select({ key: receiptBlobs.key })
      .from(receiptBlobs)
      .where(and(eq(receiptBlobs.key, clean), eq(receiptBlobs.uploadedBy, userId), isNull(receiptBlobs.deletedAt)))
      .limit(1)
  )[0];
  if (!row) throw new ApiError(400, "invalid_input");
  return row.key;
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
  await removeBlobRow(blob.key, blob.storageProvider, blob.objectUrl, blob.bytesB64);
}

async function removeBlobRow(
  key: string,
  storageProvider: string,
  objectUrl: string | null,
  bytesB64: string | null,
): Promise<void> {
  if (storageProvider === "r2" || objectUrl?.startsWith("r2:")) {
    const objKey = (objectUrl ?? `r2:${key}`).slice(3);
    await r2SignedFetch("DELETE", objKey).catch(() => {});
  } else {
    const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
    const targetUrl = objectUrl ?? (bytesB64?.startsWith("blob:") ? bytesB64.slice(5) : null);
    if (blobToken && targetUrl) {
      await vercelDel(targetUrl, {
        token: blobToken,
        abortSignal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    }
  }
  const db = await getDb();
  await db.delete(receiptBlobs).where(eq(receiptBlobs.key, key));
}

export async function purgeExpiredReceipts(): Promise<number> {
  const cutoff = Date.now() - UNDO_PURGE_MS;
  const db = await getDb();
  const expired = await db
    .select({
      key: receiptBlobs.key,
      storageProvider: receiptBlobs.storageProvider,
      objectUrl: receiptBlobs.objectUrl,
      bytesB64: receiptBlobs.bytesB64,
    })
    .from(receiptBlobs)
    .where(and(isNotNull(receiptBlobs.deletedAt), lt(receiptBlobs.deletedAt, cutoff)))
    .limit(50);
  for (const row of expired) {
    await removeBlobRow(row.key, row.storageProvider, row.objectUrl, row.bytesB64);
  }
  return expired.length;
}

/**
 * Sweeps unlinked orphan uploads older than `ORPHAN_SWEEP_MS` (default 24h).
 */
export async function purgeOrphanedReceipts(maxAgeMs = ORPHAN_SWEEP_MS): Promise<number> {
  const cutoff = Date.now() - maxAgeMs;
  const db = await getDb();
  const candidates = await db
    .select({
      key: receiptBlobs.key,
      storageProvider: receiptBlobs.storageProvider,
      objectUrl: receiptBlobs.objectUrl,
      bytesB64: receiptBlobs.bytesB64,
    })
    .from(receiptBlobs)
    .where(and(isNull(receiptBlobs.deletedAt), lt(receiptBlobs.createdAt, cutoff)))
    .limit(50);
  if (candidates.length === 0) return 0;

  const keys = candidates.map((c) => c.key);
  const [expRefs, colRefs, dishRefs, claimRefs, settleRefs, repRefs, qrRefs] = await Promise.all([
    db.select({ key: expenses.receiptKey }).from(expenses).where(inArray(expenses.receiptKey, keys)),
    db
      .select({ key: collectionContributions.receiptKey })
      .from(collectionContributions)
      .where(inArray(collectionContributions.receiptKey, keys)),
    db.select({ key: dishClaimSessions.receiptKey }).from(dishClaimSessions).where(inArray(dishClaimSessions.receiptKey, keys)),
    db.select({ key: payClaims.proofKey }).from(payClaims).where(inArray(payClaims.proofKey, keys)),
    db.select({ key: settlements.proofKey }).from(settlements).where(inArray(settlements.proofKey, keys)),
    db.select({ key: loanRepayments.proofKey }).from(loanRepayments).where(inArray(loanRepayments.proofKey, keys)),
    db.select({ key: users.paymentQrKey }).from(users).where(inArray(users.paymentQrKey, keys)),
  ]);

  const activeSet = new Set(
    [...expRefs, ...colRefs, ...dishRefs, ...claimRefs, ...settleRefs, ...repRefs, ...qrRefs]
      .map((r) => r.key)
      .filter((k): k is string => Boolean(k)),
  );
  let swept = 0;
  for (const c of candidates) {
    if (activeSet.has(c.key)) continue;
    await removeBlobRow(c.key, c.storageProvider, c.objectUrl, c.bytesB64);
    swept += 1;
  }
  return swept;
}
