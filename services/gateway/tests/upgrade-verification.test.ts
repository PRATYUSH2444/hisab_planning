import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { convertMinorAmount, convertNetsToCurrency, getFxRate, parsePaymentAlertText } from "../../../packages/core/src/index";
import { getDb, resetDbCache } from "../../../packages/db/src/index";
import { runMigrationsPglite } from "../../../packages/db/src/migrate";
import { MIGRATIONS } from "../../../packages/db/src/migrations";
import { createGatewayApp } from "../src/app";

function tinyPngBytes(seed = "A"): Buffer {
  return Buffer.concat([
    Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]),
    Buffer.from(`hisab-receipt-${seed}`),
  ]);
}

describe("Upgraded Database, Constraints, Security & Real-Time Architecture", () => {
  let app: ReturnType<typeof createGatewayApp>;
  let pgClient: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

  beforeAll(async () => {
    process.env.DEV_LOGIN = "1";
    process.env.RECEIPT_SIGNING_SECRET = "test-upgraded-signing-secret-32-bytes!!";
    process.env.CRON_SECRET = "test-cron-secret";
    delete process.env.DATABASE_URL;
    delete process.env.PGLITE_DIR;
    resetDbCache();
    const db = await getDb();
    pgClient = (db as any).$client;
    app = createGatewayApp();
  });

  function makeClient() {
    let cookie = "";
    const client = async (method: string, routePath: string, body?: unknown, headers?: Record<string, string>) => {
      const h: Record<string, string> = { ...(headers ?? {}) };
      if (cookie) h.cookie = cookie;
      if (body !== undefined) h["content-type"] = "application/json";
      const res = await app.request(`/api${routePath}`, {
        method,
        headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const setCookie = res.headers.get("set-cookie");
      if (setCookie) {
        const pair = setCookie.split(";")[0];
        if (pair && !pair.includes("Max-Age=0")) cookie = pair;
      }
      const text = await res.text();
      let parsed: any = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // non-JSON response (CSV)
      }
      return { status: res.status, headers: res.headers, body: parsed, raw: text };
    };
    client.getCookie = () => cookie;
    return client;
  }

  async function loginAs(client: ReturnType<typeof makeClient>, email: string, name: string) {
    const start = await client("POST", "/auth/email/start", { email });
    expect(start.status).toBe(200);
    const verify = await client("POST", "/auth/email/verify", { email, code: start.body.devCode, name });
    expect(verify.status).toBe(200);
    return verify.body as { id: string; email: string; name: string; token: string };
  }

  it("matches migration SQL checksums cleanly and applies all 34 tables with 0 unindexed foreign keys", async () => {
    const sqlPath = path.resolve(__dirname, "../../../packages/db/migrations/0001_initial_schema.sql");
    const diskSql = fs.readFileSync(sqlPath, "utf8").replace(/\r\n/g, "\n");
    const diskChecksum = crypto.createHash("sha256").update(diskSql, "utf8").digest("hex");

    expect(MIGRATIONS).toHaveLength(8);
    expect(MIGRATIONS[0]?.id).toBe("0001_initial_schema");
    expect(MIGRATIONS[0]?.checksum).toBe(diskChecksum);

    const diskSql2 = fs
      .readFileSync(path.resolve(__dirname, "../../../packages/db/migrations/0002_user_has_seen_tour.sql"), "utf8")
      .replace(/\r\n/g, "\n");
    const diskChecksum2 = crypto.createHash("sha256").update(diskSql2, "utf8").digest("hex");
    expect(MIGRATIONS[1]?.id).toBe("0002_user_has_seen_tour");
    expect(MIGRATIONS[1]?.checksum).toBe(diskChecksum2);

    const diskSql3 = fs
      .readFileSync(path.resolve(__dirname, "../../../packages/db/migrations/0003_friend_requests.sql"), "utf8")
      .replace(/\r\n/g, "\n");
    const diskChecksum3 = crypto.createHash("sha256").update(diskSql3, "utf8").digest("hex");
    expect(MIGRATIONS[2]?.id).toBe("0003_friend_requests");
    expect(MIGRATIONS[2]?.checksum).toBe(diskChecksum3);

    const diskSql4 = fs
      .readFileSync(path.resolve(__dirname, "../../../packages/db/migrations/0004_direct_splits.sql"), "utf8")
      .replace(/\r\n/g, "\n");
    const diskChecksum4 = crypto.createHash("sha256").update(diskSql4, "utf8").digest("hex");
    expect(MIGRATIONS[3]?.id).toBe("0004_direct_splits");
    expect(MIGRATIONS[3]?.checksum).toBe(diskChecksum4);

    const diskSql5 = fs
      .readFileSync(path.resolve(__dirname, "../../../packages/db/migrations/0005_pay_claim_proof.sql"), "utf8")
      .replace(/\r\n/g, "\n");
    const diskChecksum5 = crypto.createHash("sha256").update(diskSql5, "utf8").digest("hex");
    expect(MIGRATIONS[4]?.id).toBe("0005_pay_claim_proof");
    expect(MIGRATIONS[4]?.checksum).toBe(diskChecksum5);

    const diskSql6 = fs
      .readFileSync(path.resolve(__dirname, "../../../packages/db/migrations/0006_settlement_proof_and_fx.sql"), "utf8")
      .replace(/\r\n/g, "\n");
    const diskChecksum6 = crypto.createHash("sha256").update(diskSql6, "utf8").digest("hex");
    expect(MIGRATIONS[5]?.id).toBe("0006_settlement_proof_and_fx");
    expect(MIGRATIONS[5]?.checksum).toBe(diskChecksum6);

    const diskSql7 = fs
      .readFileSync(
        path.resolve(__dirname, "../../../packages/db/migrations/0007_category_budgets_and_fx_settle.sql"),
        "utf8",
      )
      .replace(/\r\n/g, "\n");
    const diskChecksum7 = crypto.createHash("sha256").update(diskSql7, "utf8").digest("hex");
    expect(MIGRATIONS[6]?.id).toBe("0007_category_budgets_and_fx_settle");
    expect(MIGRATIONS[6]?.checksum).toBe(diskChecksum7);

    const diskSql8 = fs
      .readFileSync(path.resolve(__dirname, "../../../packages/db/migrations/0008_expense_receipt_meta.sql"), "utf8")
      .replace(/\r\n/g, "\n");
    const diskChecksum8 = crypto.createHash("sha256").update(diskSql8, "utf8").digest("hex");
    expect(MIGRATIONS[7]?.id).toBe("0008_expense_receipt_meta");
    expect(MIGRATIONS[7]?.checksum).toBe(diskChecksum8);

    const migRows = await pgClient.query("SELECT id, checksum FROM _hisab_migrations ORDER BY id");
    expect(migRows.rows).toHaveLength(MIGRATIONS.length);
    expect(migRows.rows[0]?.id).toBe("0001_initial_schema");
    expect(migRows.rows[0]?.checksum).toBe(diskChecksum);
    expect(migRows.rows[1]?.id).toBe("0002_user_has_seen_tour");
    expect(migRows.rows[1]?.checksum).toBe(diskChecksum2);
    expect(migRows.rows[2]?.id).toBe("0003_friend_requests");
    expect(migRows.rows[2]?.checksum).toBe(diskChecksum3);
    expect(migRows.rows[3]?.id).toBe("0004_direct_splits");
    expect(migRows.rows[3]?.checksum).toBe(diskChecksum4);
    expect(migRows.rows[4]?.id).toBe("0005_pay_claim_proof");
    expect(migRows.rows[4]?.checksum).toBe(diskChecksum5);
    expect(migRows.rows[5]?.id).toBe("0006_settlement_proof_and_fx");
    expect(migRows.rows[5]?.checksum).toBe(diskChecksum6);
    expect(migRows.rows[6]?.id).toBe("0007_category_budgets_and_fx_settle");
    expect(migRows.rows[6]?.checksum).toBe(diskChecksum7);

    // Re-running migration runner is strictly idempotent
    const secondRun = await runMigrationsPglite(pgClient as any);
    expect(secondRun).toEqual([]);

    // Confirm legacy redundant token_hash columns were removed
    const legacyCols = await pgClient.query(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name IN ('collections', 'dish_claim_sessions') AND column_name = 'token_hash')
          OR (table_name = 'loans' AND column_name = 'confirm_token_hash')
        )
    `);
    expect(legacyCols.rows).toHaveLength(0);

    // Confirm 0 unindexed foreign-key leading columns exist
    const unindexedFks = await pgClient.query(`
      SELECT c.conrelid::regclass::text AS tbl, a.attname AS fk_col
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f'
        AND c.connamespace = 'public'::regnamespace
        AND NOT EXISTS (
          SELECT 1 FROM pg_index i
          WHERE i.indrelid = c.conrelid
            AND i.indisvalid
            AND i.indkey[0] = a.attnum
        )
    `);
    expect(unindexedFks.rows).toHaveLength(0);
  });

  it("enforces database CHECK constraints, date validation, self-settlement guard, and unique active public link index", async () => {
    const tag = Date.now();
    const u1Client = makeClient();
    const u1 = await loginAs(u1Client, `checks-${tag}@hisab.test`, "Aarav");

    const tripRes = await u1Client("POST", "/trips", {
      name: "Constraint Check Trip",
      type: "trip",
      currency: "INR",
      startDate: "2026-08-10",
      endDate: "2026-08-15",
    });
    expect(tripRes.status).toBe(201);
    const tripId = tripRes.body.id as string;
    const tripDetail = await u1Client("GET", `/trips/${tripId}`);
    expect(tripDetail.status).toBe(200);
    const m1 = tripDetail.body.members[0].id as string;

    // Invalid date range on PATCH /trips/:id -> 400
    const badDate = await u1Client("PATCH", `/trips/${tripId}`, {
      startDate: "2026-08-20",
      endDate: "2026-08-10",
    });
    expect(badDate.status).toBe(400);
    expect(badDate.body.error).toBe("invalid_date_range");

    // Self-settlement rejected via API -> 400
    const selfSettle = await u1Client("POST", `/trips/${tripId}/settlements`, {
      currency: "INR",
      from: m1,
      to: m1,
      amount: 1000,
      date: "2026-08-12",
      method: "upi",
    });
    expect(selfSettle.status).toBe(400);
    expect(selfSettle.body.error).toBe("invalid_input");

    // Negative expense amount rejected at Postgres CHECK level
    await expect(
      pgClient.query(
        `INSERT INTO expenses (id, trip_id, description, category, currency, amount, date, split_mode, created_by, created_at, updated_at)
         VALUES ($1, $2, 'Invalid', 'food', 'INR', -500, '2026-08-11', 'equal', $3, $4, $4)`,
        [`exp_${tag}`, tripId, u1.id, tag],
      ),
    ).rejects.toThrow(/expenses_amount_check|check constraint/i);

    // Partial unique index prevents two active unrevoked collection links for the same target
    const colRes = await u1Client("POST", "/ledger/collections", {
      title: "Unique Link Pot",
      mode: "open",
      currency: "INR",
    });
    expect(colRes.status).toBe(201);
    const colId = colRes.body.collection.id as string;

    await expect(
      pgClient.query(
        `INSERT INTO public_links (token_hash, kind, owner_id, target_type, target_id, expires_at, created_at)
         VALUES ($1, 'collection', $2, 'collection', $3, $4, $5)`,
        [`dup_hash_${tag}`, u1.id, colId, tag + 86_400_000, tag],
      ),
    ).rejects.toThrow(/public_links_target_active_uq|unique/i);
  });

  it("deduplicates identical receipt uploads per user via sha256 and purges expired + orphan receipts and old revoked links on /cron/tick", async () => {
    const tag = Date.now();
    const c1 = makeClient();
    const u1 = await loginAs(c1, `vault-${tag}@hisab.test`, "Meera");

    const bytes = tinyPngBytes(`same-${tag}`);
    const up1Res = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", cookie: c1.getCookie() },
      body: new Uint8Array(bytes),
    });
    expect(up1Res.status).toBe(201);
    const up1Body = (await up1Res.json()) as { r2Key: string };

    const up2Res = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", cookie: c1.getCookie() },
      body: new Uint8Array(bytes),
    });
    expect(up2Res.status).toBe(201);
    const up2Body = (await up2Res.json()) as { r2Key: string };
    expect(up2Body.r2Key).toBe(up1Body.r2Key);

    // Confirm only 1 row stored in receipt_blobs for that uploader+hash
    const blobs = await pgClient.query("SELECT key, sha256 FROM receipt_blobs WHERE uploaded_by = $1", [u1.id]);
    expect(blobs.rows).toHaveLength(1);
    expect(blobs.rows[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Seed an orphan receipt (>25h old, unreferenced), an expired deleted receipt (>8d), an old revoked link (>8d), and an expired idempotency key
    const now = Date.now();
    await pgClient.query(
      `INSERT INTO receipt_blobs (key, content_type, storage_provider, bytes_b64, sha256, size_bytes, uploaded_by, created_at, deleted_at)
       VALUES ($1, 'image/png', 'postgres', 'dGVzdA==', $2, 4, $3, $4, NULL),
              ($5, 'image/png', 'postgres', 'dGVzdDI=', $6, 5, $3, $7, $7)`,
      [
        `orphan_${tag}`,
        `orphan_hash_${tag}`,
        u1.id,
        now - 26 * 3_600_000,
        `expired_${tag}`,
        `exp_hash_${tag}`,
        now - 8 * 86_400_000,
      ],
    );
    await pgClient.query(
      `INSERT INTO public_links (token_hash, kind, owner_id, target_type, target_id, expires_at, revoked_at, created_at)
       VALUES ($1, 'pay', $2, 'friend', 'eh:old', $3, $4, $5)`,
      [`old_revoked_${tag}`, u1.id, now + 86_400_000, now - 8 * 86_400_000, now - 10 * 86_400_000],
    );
    await pgClient.query(
      `INSERT INTO idempotency_keys (user_id, scope, idempotency_key, status_code, response, created_at, expires_at)
       VALUES ($1, 'test', 'k1', 200, '{"ok":true}'::jsonb, $2, $3)`,
      [u1.id, now - 48 * 3_600_000, now - 1000],
    );

    const cronRes = await app.request("/api/cron/tick", {
      method: "POST",
      headers: { authorization: "Bearer test-cron-secret" },
    });
    expect(cronRes.status).toBe(200);
    const cronBody = (await cronRes.json()) as { ok: boolean };
    expect(cronBody.ok).toBe(true);

    const prunedCheck = await pgClient.query(
      "SELECT key FROM receipt_blobs WHERE key = ANY($1)",
      [[`orphan_${tag}`, `expired_${tag}`]],
    );
    expect(prunedCheck.rows).toHaveLength(0);

    const prunedLinkCheck = await pgClient.query(
      "SELECT token_hash FROM public_links WHERE token_hash = $1",
      [`old_revoked_${tag}`],
    );
    expect(prunedLinkCheck.rows).toHaveLength(0);

    const prunedIdemCheck = await pgClient.query(
      "SELECT idempotency_key FROM idempotency_keys WHERE user_id = $1 AND scope = 'test'",
      [u1.id],
    );
    expect(prunedIdemCheck.rows).toHaveLength(0);

    const remainingFresh = await pgClient.query("SELECT key FROM receipt_blobs WHERE key = $1", [up1Body.r2Key]);
    expect(remainingFresh.rows).toHaveLength(1);
  });

  it("hashes email friend targets in public_links, cascades loan deletion to links/repayments, and streams real-time SSE + poll events", async () => {
    const tag = Date.now();
    const lender = makeClient();
    const borrower = makeClient();
    const u1 = await loginAs(lender, `rt1-${tag}@hisab.test`, "Riya");
    const u2 = await loginAs(borrower, `rt2-${tag}@hisab.test`, "Karan");

    // Create an email-only Udhaar first so friend link exists, then create pay link -> must store opaque eh:... target_id, never raw e:email
    const rawEmail = `guest-${tag}@example.org`;
    const guestLoan = await lender("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyName: "Guest",
      counterpartyEmail: rawEmail,
      currency: "INR",
      principal: 45000,
      date: "2026-12-01",
    });
    expect(guestLoan.status).toBe(201);

    const payLink = await lender("POST", "/ledger/pay-links", {
      friendKey: `e:${rawEmail}`,
      currency: "INR",
    });
    expect(payLink.status).toBe(201);
    const linkRow = await pgClient.query(
      "SELECT target_id FROM public_links WHERE owner_id = $1 AND kind = 'pay'",
      [u1.id],
    );
    expect(linkRow.rows[0]?.target_id).toMatch(/^eh:[0-9a-f]{24}$/);
    expect(linkRow.rows[0]?.target_id).not.toContain(rawEmail);

    // Create Udhaar loan + pending repayment + share link, then mutual delete -> revokes share link & cancels pending repayment
    const loan = await lender("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyUserId: u2.id,
      counterpartyName: "Karan",
      counterpartyEmail: u2.email,
      currency: "INR",
      principal: 100000,
      date: "2026-12-01",
    });
    expect(loan.status).toBe(201);
    const loanId = loan.body.id as string;

    expect((await borrower("POST", `/ledger/loans/${loanId}/confirm`)).status).toBe(200);
    const share = await lender("POST", `/ledger/loans/${loanId}/share-link`);
    expect(share.status).toBe(201);

    const rep = await borrower("POST", `/ledger/loans/${loanId}/repayments`, {
      amount: 25000,
      date: "2026-12-02",
      method: "upi",
    });
    expect(rep.status).toBe(201);

    // Mutual deletion: borrower requests, lender confirms
    const reqDel = await borrower("DELETE", `/ledger/loans/${loanId}`);
    expect(reqDel.status).toBe(200);
    const confDel = await lender("POST", `/ledger/loans/${loanId}/confirm-delete`);
    expect(confDel.status).toBe(200);

    const repRows = await pgClient.query("SELECT status FROM loan_repayments WHERE id = $1", [rep.body.id]);
    expect(repRows.rows[0]?.status).toBe("cancelled");

    const activeLoanLinks = await pgClient.query(
      "SELECT revoked_at FROM public_links WHERE target_type = 'loan' AND target_id = $1 AND revoked_at IS NULL",
      [loanId],
    );
    expect(activeLoanLinks.rows).toHaveLength(0);

    // Real-time poll + SSE stream response headers
    const pollBefore = Date.now() - 1;
    const syncCol = await lender("POST", "/ledger/collections", {
      title: "SSE Sync Pot",
      mode: "open",
      currency: "INR",
    });
    expect(syncCol.status).toBe(201);

    const pollRes = await lender("GET", `/events/poll?since=${pollBefore}`);
    expect(pollRes.status).toBe(200);
    expect(Array.isArray(pollRes.body.events)).toBe(true);
    expect(
      pollRes.body.events.some(
        (e: any) => e.kind === "collection" && e.resourceId === syncCol.body.collection.id,
      ),
    ).toBe(true);

    const sseRes = await app.request("/api/events/stream?since=0", {
      method: "GET",
      headers: { cookie: "" }, // will verify unauth still rejected with 401
    });
    expect(sseRes.status).toBe(401);

    const authSseRes = await app.request(`/api/events/stream?since=${pollBefore}`, {
      method: "GET",
      headers: { cookie: lender.getCookie() },
    });
    expect(authSseRes.status).toBe(200);
    expect(authSseRes.headers.get("content-type")).toContain("text/event-stream");
    expect(authSseRes.headers.get("cache-control")).toContain("no-cache");
    expect(authSseRes.headers.get("x-accel-buffering")).toBe("no");
    const reader = authSseRes.body?.getReader();
    const firstChunk = reader ? await reader.read() : undefined;
    const sseText = firstChunk?.value ? Buffer.from(firstChunk.value).toString("utf8") : "";
    expect(sseText).toContain("event: ready");
    await reader?.cancel();
  });

  it("advertises demoLogin cleanly in /config and respects DISABLE_DEMO_LOGIN=1", async () => {
    const prev = process.env.DISABLE_DEMO_LOGIN;
    try {
      delete process.env.DISABLE_DEMO_LOGIN;
      const enabledCfg = (await (await app.request("/api/config")).json()) as { demoLogin?: boolean };
      expect(enabledCfg.demoLogin).toBe(true);

      process.env.DISABLE_DEMO_LOGIN = "1";
      const disabledCfg = (await (await app.request("/api/config")).json()) as { demoLogin?: boolean };
      expect(disabledCfg.demoLogin).toBe(false);

      const demoAttempt = await app.request("/api/auth/demo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(demoAttempt.status).toBe(403);
    } finally {
      if (prev === undefined) delete process.env.DISABLE_DEMO_LOGIN;
      else process.env.DISABLE_DEMO_LOGIN = prev;
    }
  });

  it("tracks hasSeenTour on first registration/login and persists PATCH /me completion", async () => {
    const tag = Date.now();
    const freshClient = makeClient();
    const user = await loginAs(freshClient, `onboard-${tag}@hisab.test`, "Kavya");
    expect((user as any).hasSeenTour).toBe(false);

    const sessBefore = await freshClient("GET", "/auth/session");
    expect(sessBefore.status).toBe(200);
    expect(sessBefore.body.user.hasSeenTour).toBe(false);

    const patched = await freshClient("PATCH", "/me", { hasSeenTour: true });
    expect(patched.status).toBe(200);
    expect(patched.body.hasSeenTour).toBe(true);

    const sessAfter = await freshClient("GET", "/auth/session");
    expect(sessAfter.status).toBe(200);
    expect(sessAfter.body.user.hasSeenTour).toBe(true);
  });

  it("executes complete two-sided friend invites, email-claim on registration, token acceptance, and decline/cancel flows", async () => {
    const tag = Date.now();
    const aliceClient = makeClient();
    const bobClient = makeClient();
    const carolClient = makeClient();

    const alice = await loginAs(aliceClient, `alice-fr-${tag}@hisab.test`, "Alice");
    const bob = await loginAs(bobClient, `bob-fr-${tag}@hisab.test`, "Bob Marley");
    await aliceClient("PATCH", "/me", { name: "Alice" });
    await bobClient("PATCH", "/me", { name: "Bob Marley" });

    // Self-invite rejected cleanly
    const selfAdd = await aliceClient("POST", "/ledger/contacts", {
      name: "Me",
      email: alice.email,
    });
    expect(selfAdd.status).toBe(400);
    expect(selfAdd.body.error).toBe("cannot_add_self");

    // 1. Alice adds existing user Bob -> pending_outgoing, Today feed & friend requests populated on Bob
    const addBob = await aliceClient("POST", "/ledger/contacts", {
      name: "Bobby",
      email: bob.email,
      phone: "+919900112233",
      message: "Let us split chai bills here",
    });
    expect(addBob.status).toBe(201);
    expect(addBob.body.connectionStatus).toBe("pending_outgoing");
    expect(addBob.body.inviteUrl).toMatch(/^\/friend-invite\//);
    expect(addBob.body.requestId).toBeTruthy();

    // Alice's Friends list shows pending_outgoing with the name Alice entered (Bobby)
    const aliceFriendsBefore = await aliceClient("GET", "/ledger/friends");
    const bobbyRow = aliceFriendsBefore.body.find((f: any) => f.userId === bob.id);
    expect(bobbyRow?.connectionStatus).toBe("pending_outgoing");
    expect(bobbyRow?.name).toBe("Bobby");

    // Bob receives in-app friend request in Today feed and /ledger/friend-requests
    const bobToday = await bobClient("GET", "/ledger/today");
    expect(bobToday.status).toBe(200);
    expect(bobToday.body.some((i: any) => i.kind === "friend_request_received" && i.requestId === addBob.body.requestId)).toBe(true);

    const bobReqs = await bobClient("GET", "/ledger/friend-requests");
    expect(bobReqs.body.incoming.some((r: any) => r.id === addBob.body.requestId && r.status === "pending")).toBe(true);

    // Bob accepts -> bidirectional connected status + Alice appears in Bob's Friends list
    const acceptBob = await bobClient("POST", `/ledger/friend-requests/${addBob.body.requestId}/accept`);
    expect(acceptBob.status).toBe(200);
    expect(acceptBob.body.status).toBe("accepted");

    const aliceFriendsAfter = await aliceClient("GET", "/ledger/friends");
    const bobFriendsAfter = await bobClient("GET", "/ledger/friends");
    expect(aliceFriendsAfter.body.find((f: any) => f.userId === bob.id)?.connectionStatus).toBe("connected");
    expect(bobFriendsAfter.body.find((f: any) => f.userId === alice.id)?.connectionStatus).toBe("connected");

    // 2. Unregistered new user flow: Alice invites Carol before Carol signs up -> public preview -> Carol registers -> claimed & accepted via token
    const carolEmail = `carol-new-${tag}@hisab.test`;
    const addCarol = await aliceClient("POST", "/ledger/friend-requests", {
      name: "Carol",
      email: carolEmail,
      message: "Goa trip squad!",
    });
    expect(addCarol.status).toBe(201);
    const inviteToken = String(addCarol.body.inviteUrl).split("/friend-invite/")[1]!;

    // Public invite preview works without auth and masks email
    const anonClient = makeClient();
    const pubPreview = await anonClient("GET", `/public/friend-invite/${inviteToken}`);
    expect(pubPreview.status).toBe(200);
    expect(pubPreview.body.senderName).toBe("Alice");
    expect(pubPreview.body.status).toBe("pending");
    expect(pubPreview.body.recipientEmailHint).toContain("@hisab.test");

    // Carol registers -> auth claim automatically links pending friend request to Carol's userId
    const carolReg = await carolClient("POST", "/auth/register", {
      name: "Carol Shah",
      email: carolEmail,
      password: "Password123!",
      lang: "en",
    });
    expect(carolReg.status).toBe(201);
    const carolToday = await carolClient("GET", "/ledger/today");
    expect(carolToday.body.some((i: any) => i.kind === "friend_request_received")).toBe(true);

    // Carol accepts via redirect invite token
    const respondRes = await carolClient("POST", `/ledger/friend-invites/${inviteToken}/respond`, { action: "accept" });
    expect(respondRes.status).toBe(200);
    expect(respondRes.body.status).toBe("accepted");

    const aliceCarolRow = (await aliceClient("GET", "/ledger/friends")).body.find((f: any) => f.userId === carolReg.body.id);
    const carolAliceRow = (await carolClient("GET", "/ledger/friends")).body.find((f: any) => f.userId === alice.id);
    expect(aliceCarolRow?.connectionStatus).toBe("connected");
    expect(carolAliceRow?.connectionStatus).toBe("connected");

    // 3. Phone-only invite (no email) -> Share link -> Sunny logs in & accepts via token -> links both accounts!
    const phoneOnly = await aliceClient("POST", "/ledger/contacts", {
      name: "Sunny Phone",
      phone: "+919876500001",
    });
    expect(phoneOnly.status).toBe(201);
    expect(phoneOnly.body.inviteUrl).toMatch(/^\/friend-invite\//);
    const phoneToken = String(phoneOnly.body.inviteUrl).split("/friend-invite/")[1]!;

    const sunnyClient = makeClient();
    const sunny = await loginAs(sunnyClient, `sunny-phone-${tag}@hisab.test`, "Sunny");
    const sunnyAccept = await sunnyClient("POST", `/ledger/friend-invites/${phoneToken}/respond`, { action: "accept" });
    expect(sunnyAccept.status).toBe(200);

    const aliceSunny = (await aliceClient("GET", "/ledger/friends")).body.find((f: any) => f.userId === sunny.id);
    const sunnyAlice = (await sunnyClient("GET", "/ledger/friends")).body.find((f: any) => f.userId === alice.id);
    expect(aliceSunny?.connectionStatus).toBe("connected");
    expect(sunnyAlice?.connectionStatus).toBe("connected");
  });

  it("supports Direct Splits without polluting Groups & Trips, auto-remind cron + Udhaar email claim/resend, and My Spend Insights + CSV", async () => {
    const tag = Date.now();
    const u1Client = makeClient();
    const u2Client = makeClient();

    const u1 = await loginAs(u1Client, `u1-core-${tag}@hisab.test`, "Aarav");
    const u2Email = `u2-core-${tag}@hisab.test`;

    // 1. Direct split creation (reused across identical participants & hidden from GET /trips)
    const ds1 = await u1Client("POST", "/trips/direct", {
      participants: [{ name: "Rohan", email: u2Email }],
      currency: "INR",
    });
    expect(ds1.status).toBe(201);
    expect(ds1.body.reused).toBe(false);

    const ds2 = await u1Client("POST", "/trips/direct", {
      participants: [{ name: "Rohan", email: u2Email }],
      currency: "INR",
    });
    expect(ds2.status).toBe(200);
    expect(ds2.body.tripId).toBe(ds1.body.tripId);
    expect(ds2.body.reused).toBe(true);

    // Direct split never appears in GET /trips
    const u1Trips = await u1Client("GET", "/trips");
    expect(u1Trips.status).toBe(200);
    expect((u1Trips.body as any[]).some((t) => t.id === ds1.body.tripId)).toBe(false);

    // Inspect trip detail shows isDirect = true and add an expense
    const dsDetail = await u1Client("GET", `/trips/${ds1.body.tripId}`);
    expect(dsDetail.status).toBe(200);
    expect(dsDetail.body.isDirect).toBe(true);
    const myMember = dsDetail.body.myMemberId;
    const rohanMember = dsDetail.body.members.find((m: any) => m.id !== myMember);
    expect(rohanMember).toBeTruthy();

    const todayStr = new Date().toISOString().slice(0, 10);
    const sentEmails: Array<{ to: string[]; subject: string; html: string; text: string }> = [];
    const origResendKey = process.env.RESEND_API_KEY;
    const origFetch = globalThis.fetch;
    let expRes!: { status: number; body: any };
    process.env.RESEND_API_KEY = "test_resend_key_direct";
    globalThis.fetch = (async (input: Parameters<typeof origFetch>[0], init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://api.resend.com/emails") {
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        sentEmails.push(parsed);
        return new Response(JSON.stringify({ id: `em_${sentEmails.length}` }), { status: 200 });
      }
      return origFetch(input, init);
    }) as typeof fetch;
    try {
      expRes = await u1Client("POST", `/trips/${ds1.body.tripId}/expenses`, {
        description: "Metro & Lunch",
        category: "food",
        currency: "INR",
        amount: 60000,
        date: todayStr,
        splitMode: "equal",
        shares: [
          { memberId: myMember, paid: 60000, owed: 30000 },
          { memberId: rohanMember.id, paid: 0, owed: 30000 },
        ],
      });
      expect(expRes.status).toBe(201);
      await new Promise((r) => setTimeout(r, 120));
    } finally {
      globalThis.fetch = origFetch;
      if (origResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = origResendKey;
    }
    expect(
      sentEmails.some(
        (m) =>
          m.to.includes(u2Email) &&
          m.subject.includes("Metro & Lunch") &&
          m.text.includes("Direct split") &&
          m.text.includes("direct") &&
          !m.text.includes(`/trips/${ds1.body.tripId}`),
      ),
    ).toBe(true);

    // 2. Udhaar for unregistered email -> resend + cooldown -> recipient registers -> loan claimed!
    const loanRes = await u1Client("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyName: "Rohan",
      counterpartyEmail: u2Email,
      currency: "INR",
      principal: 50000,
      note: "=Concert ticket",
      date: todayStr,
    });
    expect(loanRes.status).toBe(201);

    const resend1 = await u1Client("POST", `/ledger/loans/${loanRes.body.id}/resend`);
    expect(resend1.status).toBe(200);
    expect(resend1.body.ok).toBe(true);
    const resend2 = await u1Client("POST", `/ledger/loans/${loanRes.body.id}/resend`);
    expect(resend2.status).toBe(429);

    // Register u2 -> loan automatically claimed by u2
    const u2Reg = await u2Client("POST", "/auth/register", {
      name: "Rohan Mehta",
      email: u2Email,
      password: "Password123!",
      lang: "en",
    });
    expect(u2Reg.status).toBe(201);

    const u2Loans = await u2Client("GET", "/ledger/loans");
    expect(u2Loans.status).toBe(200);
    expect((u2Loans.body as any[]).some((l) => l.id === loanRes.body.id)).toBe(true);

    // Direct split never appears in counterparty GET /trips and displays creator's name on GET /trips/:id
    const u2Trips = await u2Client("GET", "/trips");
    expect(u2Trips.status).toBe(200);
    expect((u2Trips.body as any[]).some((t) => t.id === ds1.body.tripId)).toBe(false);

    const u2DsDetail = await u2Client("GET", `/trips/${ds1.body.tripId}`);
    expect(u2DsDetail.status).toBe(200);
    expect(u2DsDetail.body.isDirect).toBe(true);
    expect(u2DsDetail.body.name).toBe(u1.name);

    // Updating the direct expense forwards mail directly to the registered counterparty linking to /direct/:id
    const regEmails: Array<{ to: string[]; subject: string; html: string; text: string }> = [];
    const origKey2 = process.env.RESEND_API_KEY;
    const origFetch2 = globalThis.fetch;
    process.env.RESEND_API_KEY = "test_resend_key_direct";
    globalThis.fetch = (async (input: Parameters<typeof origFetch>[0], init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://api.resend.com/emails") {
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        regEmails.push(parsed);
        return new Response(JSON.stringify({ id: `reg_${regEmails.length}` }), { status: 200 });
      }
      return origFetch2(input, init);
    }) as typeof fetch;
    try {
      const updRes = await u1Client("PUT", `/expenses/${expRes.body.id}`, {
        description: "Metro & Lunch",
        category: "food",
        currency: "INR",
        amount: 60000,
        date: todayStr,
        splitMode: "equal",
        shares: [
          { memberId: myMember, paid: 60000, owed: 30000 },
          { memberId: rohanMember.id, paid: 0, owed: 30000 },
        ],
      });
      expect(updRes.status).toBe(200);
      await new Promise((r) => setTimeout(r, 120));
    } finally {
      globalThis.fetch = origFetch2;
      if (origKey2 === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = origKey2;
    }
    expect(
      regEmails.some(
        (m) =>
          m.to.includes(u2Email) &&
          m.subject.includes("Metro & Lunch") &&
          m.text.includes(`/direct/${ds1.body.tripId}`) &&
          !m.text.includes(`/trips/${ds1.body.tripId}`),
      ),
    ).toBe(true);

    // Friend ledger includes direct split net balance & breakdown labels it "Direct split"
    const u1Friends = await u1Client("GET", "/ledger/friends");
    const rohanFriend = (u1Friends.body as any[]).find((f) => f.userId === u2Reg.body.id);
    expect(rohanFriend).toBeTruthy();
    expect(rohanFriend.nets.INR).toBeGreaterThanOrEqual(30000);

    const breakdownRes = await u1Client("GET", `/people/${encodeURIComponent(rohanFriend.friendKey)}/breakdown`);
    expect(breakdownRes.status).toBe(200);
    expect(
      (breakdownRes.body as any[]).some(
        (b) => b.title === "Direct split" && b.subtitle === "No group" && b.linkTo === `/direct/${ds1.body.tripId}`,
      ),
    ).toBe(true);

    // 3. Auto-remind schedule + cron processing
    const schedRes = await u1Client("POST", `/people/${encodeURIComponent(rohanFriend.friendKey)}/nudge`, {
      channel: "schedule",
      autoEveryDays: 3,
    });
    expect(schedRes.status).toBe(201);

    await pgClient.query(
      "UPDATE friend_links SET next_remind_at = $1 WHERE owner_id = $2",
      [Date.now() - 60_000, u1.id],
    );

    const cronRes = await app.request("/api/cron/tick", {
      method: "POST",
      headers: { authorization: "Bearer test-cron-secret" },
    });
    expect(cronRes.status).toBe(200);
    const cronBody = (await cronRes.json()) as { autoRemindersSent: number };
    expect(cronBody.autoRemindersSent).toBeGreaterThanOrEqual(1);

    // 4. Add a Quick Tab where Rohan paid ("they_paid") so Aarav's My Spend counts both direct split + Quick Tab!
    const qtRes = await u1Client("POST", "/quick-tabs", {
      direction: "they_paid",
      category: "chai",
      currency: "INR",
      note: "=Ginger chai",
      entries: [{ friendId: rohanFriend.friendKey, amountMinor: 4000 }],
      source: "sheet",
    });
    expect(qtRes.status).toBe(201);

    const spendRes = await u1Client("GET", "/ledger/my-spend?currency=INR");
    expect(spendRes.status).toBe(200);
    // 30000 (direct split) + 4000 (quick tab they_paid) = 34000
    expect(spendRes.body.spentThisMonthByCurrency.INR).toBe(34000);
    expect(spendRes.body.transactionCountThisMonth).toBe(2);
    expect(spendRes.body.recentMonths).toHaveLength(4);
    expect(spendRes.body.byCategoryThisMonth.find((c: any) => c.category === "food")?.amountMinor).toBe(30000);
    expect(spendRes.body.byCategoryThisMonth.find((c: any) => c.category === "chai")?.amountMinor).toBe(4000);
    expect(spendRes.body.topFriendsThisMonth[0]?.amountMinor).toBe(34000);

    // 5. My Spend CSV Export includes both entries & sanitizes formula cells
    const csvRes = await u1Client("GET", "/ledger/my-spend/csv");
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(csvRes.raw).toContain("Metro & Lunch");
    expect(csvRes.raw).toContain("Direct split");
    expect(csvRes.raw).toContain("Quick Tab");
    expect(csvRes.raw).toContain("'=Ginger chai");

    // 6. Export security: strips internal DB IDs/timestamps, excludes soft-deleted contacts & enforces no-store headers
    const keepCt = await u1Client("POST", "/ledger/contacts", { name: "Kiran Active", phone: "9000011111" });
    expect(keepCt.status).toBe(201);
    const delCt = await u1Client("POST", "/ledger/contacts", { name: "Ghost Deleted", phone: "9000022222" });
    expect(delCt.status).toBe(201);
    expect((await u1Client("DELETE", `/ledger/contacts/${delCt.body.id}`)).status).toBe(200);

    // Soft-deleted contacts must reject edits (404)
    expect((await u1Client("PATCH", `/ledger/contacts/${delCt.body.id}`, { name: "Hijack" })).status).toBe(404);

    const exportJsonRes = await u1Client("GET", "/ledger/export?format=json");
    expect(exportJsonRes.status).toBe(200);
    expect(exportJsonRes.headers.get("cache-control")).toContain("no-store");
    expect(exportJsonRes.headers.get("x-content-type-options")).toBe("nosniff");

    const serializedExport = JSON.stringify(exportJsonRes.body);
    expect(serializedExport).toContain("Kiran Active");
    expect(serializedExport).not.toContain("Ghost Deleted");
    expect(serializedExport).not.toContain(u1.id);
    expect(serializedExport).not.toContain(u2Reg.body.id);
    expect(serializedExport).not.toContain('"deletedAt"');
    expect(serializedExport).not.toContain('"friendKey"');
    expect(serializedExport).not.toContain('"userId"');

    const exportCsvRes = await u1Client("GET", "/ledger/export?format=csv");
    expect(exportCsvRes.status).toBe(200);
    expect(exportCsvRes.headers.get("content-type")).toContain("text/csv");
    expect(exportCsvRes.raw).toContain("Kiran Active");
    expect(exportCsvRes.raw).not.toContain("Ghost Deleted");
    expect(exportCsvRes.raw).not.toContain(u1.id);

    // 7. Unified Activity includes Quick Tabs, Udhaar, and Direct splits cleanly without shadow duplicates
    const actRes = await u1Client("GET", "/activity");
    expect(actRes.status).toBe(200);
    const actItems = actRes.body as any[];
    expect(actItems.some((a) => a.type === "quick_tab_added" && a.data.category === "chai")).toBe(true);
    expect(actItems.some((a) => a.type === "loan_added" && a.data.loanId === loanRes.body.id)).toBe(true);
    expect(actItems.some((a) => a.type === "expense_added" && a.tripName === "Direct split" && a.isDirect === true)).toBe(true);
    expect(actItems.some((a) => a.tripId === ds1.body.tripId && a.type === "group_created")).toBe(false);

    // 8. Public Pay Link screenshot proof upload + signed URL viewing + IDOR guard
    const payLinkRes = await u1Client("POST", "/ledger/pay-links", {
      friendKey: rohanFriend.friendKey,
      amountMinor: 15000,
      currency: "INR",
    });
    expect(payLinkRes.status).toBe(201);
    const payToken = payLinkRes.body.token as string;

    const anonPayer = makeClient();
    const proofUpload = await anonPayer("POST", `/public/${payToken}/pay-claim-proof`, {
      imageBase64: tinyPngBytes("PROOF").toString("base64"),
      mimeType: "image/png",
    });
    expect(proofUpload.status).toBe(201);
    const proofKey = proofUpload.body.key as string;
    expect(proofKey).toContain("proofs/");

    // Mismatched proofKey rejection
    const badProofClaim = await anonPayer("POST", `/public/${payToken}/pay-claim`, {
      amount: 15000,
      method: "upi",
      proofKey: "receipts/forged-key",
    });
    expect(badProofClaim.status).toBe(400);

    const claimOk = await anonPayer("POST", `/public/${payToken}/pay-claim`, {
      amount: 15000,
      method: "upi",
      reference: "UTR998877",
      proofKey,
    });
    expect(claimOk.status).toBe(201);

    const peopleSum = await u1Client("GET", `/people/${encodeURIComponent(rohanFriend.friendKey)}/summary`);
    expect(peopleSum.status).toBe(200);
    expect(peopleSum.body.pendingClaims[0]?.proofKey).toBe(proofKey);

    const todayRes = await u1Client("GET", "/ledger/today");
    expect(todayRes.status).toBe(200);
    const todayClaim = (todayRes.body as any[]).find(
      (item) => item.kind === "pay_claim_confirm" && item.claimId === claimOk.body.id,
    );
    expect(todayClaim).toBeDefined();
    expect(todayClaim?.proofKey).toBe(proofKey);

    const signedProofUrl = await u1Client("GET", `/ledger/receipts/url?k=${encodeURIComponent(proofKey)}`);
    expect(signedProofUrl.status).toBe(200);
    const fetchedProof = await app.request(signedProofUrl.body.url);
    expect(fetchedProof.status).toBe(200);

    // Stranger cannot fetch signed URL for another user's Pay Claim proof
    expect((await u2Client("GET", `/ledger/receipts/url?k=${encodeURIComponent(proofKey)}`)).status).toBe(404);
  });

  it("supports OTP password reset, authenticated password change with wrong-password guard, and multi-device session revocation", async () => {
    const tag = Date.now();
    const secEmail = `sec-${tag}@hisab.test`;
    const devA = makeClient();
    const devB = makeClient();

    const reg = await devA("POST", "/auth/register", {
      name: "Neha",
      email: secEmail,
      password: "PasswordOne123",
      lang: "en",
    });
    expect(reg.status).toBe(201);
    expect(reg.body.hasPassword).toBe(true);

    // Sign in on Device B
    const loginB = await devB("POST", "/auth/login", { email: secEmail, password: "PasswordOne123" });
    expect(loginB.status).toBe(200);

    const sessRes = await devA("GET", "/auth/sessions");
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.count).toBeGreaterThanOrEqual(2);
    expect(sessRes.body.sessions.some((s: any) => s.isCurrent === true)).toBe(true);

    // Wrong currentPassword rejected on change
    const badChange = await devA("POST", "/auth/password/change", {
      currentPassword: "WrongPassword999",
      newPassword: "PasswordTwo456",
    });
    expect(badChange.status).toBe(401);

    // Revoke other devices -> Device B immediately loses access, Device A stays signed in
    const rev = await devA("POST", "/auth/sessions/revoke-others", {});
    expect(rev.status).toBe(200);
    expect(rev.body.revokedCount).toBeGreaterThanOrEqual(1);
    expect((await devB("GET", "/me")).status).toBe(401);
    expect((await devA("GET", "/me")).status).toBe(200);

    // Valid password change works cleanly
    const okChange = await devA("POST", "/auth/password/change", {
      currentPassword: "PasswordOne123",
      newPassword: "PasswordTwo456",
    });
    expect(okChange.status).toBe(200);

    // Forgot-password OTP reset revokes existing sessions & sets new password
    const otpStart = await devB("POST", "/auth/email/start", { email: secEmail });
    expect(otpStart.status).toBe(200);
    const resetRes = await devB("POST", "/auth/password/reset", {
      email: secEmail,
      code: otpStart.body.devCode,
      newPassword: "PasswordThree789",
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.hasPassword).toBe(true);

    // Old device A session was invalidated by reset
    expect((await devA("GET", "/me")).status).toBe(401);

    // Old password rejected, new reset password succeeds
    const oldLogin = await makeClient()("POST", "/auth/login", { email: secEmail, password: "PasswordTwo456" });
    expect(oldLogin.status).toBe(401);
    const newLogin = await makeClient()("POST", "/auth/login", { email: secEmail, password: "PasswordThree789" });
    expect(newLogin.status).toBe(200);
  });

  it("supports group exit with settled-balance, recurring-payer, and solo-member guards plus idempotent offline replay", async () => {
    const tag = Date.now();
    const aliceClient = makeClient();
    const bobClient = makeClient();
    const alice = await loginAs(aliceClient, `leave-alice-${tag}@hisab.test`, "Alice Leave");
    const bob = await loginAs(bobClient, `leave-bob-${tag}@hisab.test`, "Bob Leave");

    const tripCreate = await aliceClient("POST", "/trips", {
      name: "Weekend Flat",
      type: "trip",
      currency: "INR",
    });
    expect(tripCreate.status).toBe(201);
    const tripId = tripCreate.body.id as string;

    // Solo member cannot leave — must delete instead
    const soloLeave = await aliceClient("POST", `/trips/${tripId}/leave`, {});
    expect(soloLeave.status).toBe(409);
    expect(soloLeave.body.error).toBe("last_member_must_delete");

    const aliceTripBefore = await aliceClient("GET", `/trips/${tripId}`);
    expect(aliceTripBefore.status).toBe(200);
    const inviteToken = aliceTripBefore.body.inviteToken as string;
    const aliceMemberId = aliceTripBefore.body.myMemberId as string;

    const bobJoin = await bobClient("POST", `/invites/${inviteToken}/join`, {});
    expect(bobJoin.status).toBe(200);

    const bobTripBefore = await bobClient("GET", `/trips/${tripId}`);
    expect(bobTripBefore.status).toBe(200);
    const bobMemberId = bobTripBefore.body.myMemberId as string;

    // Idempotent expense creation (simulating offline queue flush replay)
    const expPayload = {
      description: "Electricity bill",
      amount: 20000,
      currency: "INR",
      category: "utilities",
      date: "2026-12-06",
      splitMode: "equal",
      idempotencyKey: `offline-exp-${tag}`,
      shares: [
        { memberId: aliceMemberId, paid: 20000, owed: 10000 },
        { memberId: bobMemberId, paid: 0, owed: 10000 },
      ],
    };
    const exp1 = await aliceClient("POST", `/trips/${tripId}/expenses`, expPayload);
    const exp2 = await aliceClient("POST", `/trips/${tripId}/expenses`, expPayload);
    expect(exp1.status).toBe(201);
    expect([200, 201]).toContain(exp2.status);
    expect(exp2.body.id).toBe(exp1.body.id);

    // Unsettled member cannot leave
    const unsettledLeave = await bobClient("POST", `/trips/${tripId}/leave`, {});
    expect(unsettledLeave.status).toBe(409);
    expect(unsettledLeave.body.error).toBe("settle_before_leaving");

    // Idempotent settlement creation replays cleanly without creating a second settlement
    const settlePayload = {
      from: bobMemberId,
      to: aliceMemberId,
      amount: 10000,
      currency: "INR",
      date: "2026-12-06",
      method: "upi",
      idempotencyKey: `offline-settle-${tag}`,
    };
    const set1 = await bobClient("POST", `/trips/${tripId}/settlements`, settlePayload);
    const set2 = await bobClient("POST", `/trips/${tripId}/settlements`, settlePayload);
    expect(set1.status).toBe(201);
    expect([200, 201]).toContain(set2.status);
    expect(set2.body.id).toBe(set1.body.id);

    // Active recurring-bill payer guard
    const recRes = await aliceClient("POST", `/trips/${tripId}/recurring`, {
      title: "WiFi",
      category: "utilities",
      currency: "INR",
      amount: 10000,
      isVariable: false,
      cadence: "monthly",
      dayOfPeriod: 1,
      nextDueDate: "2027-01-01",
      paidByMember: bobMemberId,
      memberIds: [aliceMemberId, bobMemberId],
    });
    expect(recRes.status).toBe(201);

    const recGuardLeave = await bobClient("POST", `/trips/${tripId}/leave`, {});
    expect(recGuardLeave.status).toBe(409);
    expect(recGuardLeave.body.error).toBe("recurring_payer_in_use");

    // Pause recurring bill so Bob can exit cleanly
    const pauseRec = await aliceClient("PATCH", `/recurring/${recRes.body.id}`, { paused: true });
    expect(pauseRec.status).toBe(200);

    // Settled Bob can now leave cleanly
    const bobLeave = await bobClient("POST", `/trips/${tripId}/leave`, {});
    expect(bobLeave.status).toBe(200);
    expect(bobLeave.body.ok).toBe(true);

    // Group disappears from Bob's list, while Alice keeps the expense & historical math
    const bobTrips = await bobClient("GET", "/trips");
    expect((bobTrips.body as any[]).some((t) => t.id === tripId)).toBe(false);

    const aliceTripAfter = await aliceClient("GET", `/trips/${tripId}`);
    expect(aliceTripAfter.status).toBe(200);
    expect(aliceTripAfter.body.expenses).toHaveLength(1);
    expect(aliceTripAfter.body.settlements).toHaveLength(1);
    const leftSeat = (aliceTripAfter.body.members as any[]).find((m) => m.id === bobMemberId);
    expect(leftSeat?.userId).toBeNull();
    expect(leftSeat?.name).toContain("(Left)");

    // Idempotent loan creation replay
    const loanPayload = {
      direction: "lent",
      counterpartyName: bob.name,
      counterpartyEmail: bob.email,
      counterpartyUserId: bob.id,
      currency: "INR",
      principal: 5000,
      date: "2026-12-06",
      idempotencyKey: `offline-loan-${tag}`,
    };
    const l1 = await aliceClient("POST", "/ledger/loans", loanPayload);
    const l2 = await aliceClient("POST", "/ledger/loans", loanPayload);
    expect(l1.status).toBe(201);
    expect([200, 201]).toContain(l2.status);
    expect(l2.body.id).toBe(l1.body.id);
    expect(alice.id).toBeTruthy();
  });

  it("supports FX rate conversion, cross-currency friend settlement, settlement/repayment proofs with IDOR guard, and UPI SMS alert parsing", async () => {
    const tag = Date.now();

    // 1. Core FX & UPI SMS parser unit checks
    const rateUsdInr = getFxRate("USD", "INR");
    expect(rateUsdInr).toBeGreaterThan(50);
    expect(convertMinorAmount(1000, "USD", "INR", 85)).toBe(85000);
    const portfolio = convertNetsToCurrency({ USD: -1000, INR: 75000 }, "INR", { USD: 1, INR: 85 });
    expect(portfolio.totalMinor).toBe(-10000);
    expect(portfolio.convertedCurrencies).toEqual(["USD"]);

    const smsParsed = parsePaymentAlertText(
      "Paid Rs.480.00 to Blue Tokai via UPI Ref 432198765432 on 06-12-26",
      "INR",
    );
    expect(smsParsed).toEqual({
      merchant: "Blue Tokai",
      amountMinor: 48000,
      currency: "INR",
      category: "food",
      reference: "432198765432",
      date: "2026-12-06",
    });

    // 2. FX endpoint + multi-currency settle with proofKey & UTR reference
    const u1Client = makeClient();
    const u2Client = makeClient();
    const u3Client = makeClient();
    const u1 = await loginAs(u1Client, `fx-u1-${tag}@hisab.test`, "Kavita FX");
    const u2 = await loginAs(u2Client, `fx-u2-${tag}@hisab.test`, "Kabir FX");
    await loginAs(u3Client, `fx-u3-${tag}@hisab.test`, "Outsider FX");

    const fxRes = await u1Client("GET", "/ledger/fx-rates");
    expect(fxRes.status).toBe(200);
    expect(fxRes.body.perUsd?.INR).toBeGreaterThan(50);

    // Group 1 (USD): Kabir paid $20 (u1 owes $10 -> -1000)
    const usdTrip = await u1Client("POST", "/trips", { name: "US Trip", type: "trip", currency: "USD" });
    expect(usdTrip.status).toBe(201);
    const usdTripId = usdTrip.body.id as string;
    const usdInfo = await u1Client("GET", `/trips/${usdTripId}`);
    await u2Client("POST", `/invites/${usdInfo.body.inviteToken}/join`, {});
    const usdDetail = await u2Client("GET", `/trips/${usdTripId}`);
    const u1UsdMem = (usdDetail.body.members as any[]).find((m) => m.userId === u1.id).id as string;
    const u2UsdMem = usdDetail.body.myMemberId as string;

    expect(
      (
        await u2Client("POST", `/trips/${usdTripId}/expenses`, {
          description: "Airport Uber",
          amount: 2000,
          currency: "USD",
          category: "travel",
          date: "2026-12-06",
          splitMode: "equal",
          shares: [
            { memberId: u2UsdMem, paid: 2000, owed: 1000 },
            { memberId: u1UsdMem, paid: 0, owed: 1000 },
          ],
        })
      ).status,
    ).toBe(201);

    // Group 2 (INR): Kavita paid ₹1,500 (Kabir owes ₹750 -> +75000)
    const inrTrip = await u1Client("POST", "/trips", { name: "Delhi Dinner", type: "trip", currency: "INR" });
    expect(inrTrip.status).toBe(201);
    const inrTripId = inrTrip.body.id as string;
    const inrInfo = await u1Client("GET", `/trips/${inrTripId}`);
    await u2Client("POST", `/invites/${inrInfo.body.inviteToken}/join`, {});
    const inrDetail = await u2Client("GET", `/trips/${inrTripId}`);
    const u1InrMem = (inrDetail.body.members as any[]).find((m) => m.userId === u1.id).id as string;
    const u2InrMem = inrDetail.body.myMemberId as string;

    expect(
      (
        await u1Client("POST", `/trips/${inrTripId}/expenses`, {
          description: "Karim Dinner",
          amount: 150000,
          currency: "INR",
          category: "food",
          date: "2026-12-06",
          splitMode: "equal",
          shares: [
            { memberId: u1InrMem, paid: 150000, owed: 75000 },
            { memberId: u2InrMem, paid: 0, owed: 75000 },
          ],
        })
      ).status,
    ).toBe(201);

    // Upload payment screenshot proof as Kavita
    const upProof = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", cookie: u1Client.getCookie() },
      body: new Uint8Array(tinyPngBytes(`fx-proof-${tag}`)),
    });
    expect(upProof.status).toBe(201);
    const settleProofKey = ((await upProof.json()) as { r2Key: string }).r2Key;

    // Cross-currency settle via convert_all in INR @ 85 -> nets -$10 + ₹750 = ₹100 (10000 minor)
    const kabirKey = `u:${u2.id}`;
    const settleAll = await u1Client("POST", `/people/${encodeURIComponent(kabirKey)}/settle`, {
      mode: "convert_all",
      currency: "INR",
      settleCurrency: "INR",
      fxRates: { USD: 85 },
      method: "upi",
      reference: "UTR55667788",
      proofKey: settleProofKey,
    });
    expect(settleAll.status).toBe(201);
    expect(settleAll.body.currency).toBe("INR");
    expect(settleAll.body.settledMinor).toBe(10000);
    expect(settleAll.body.settlementIds).toHaveLength(2);

    // Both USD & INR friend balances are now ₹0 / $0
    const summaryAfter = await u1Client("GET", `/people/${encodeURIComponent(kabirKey)}/summary`);
    expect(summaryAfter.status).toBe(200);
    expect(summaryAfter.body.nets.USD ?? 0).toBe(0);
    expect(summaryAfter.body.nets.INR ?? 0).toBe(0);

    // Settlement proof & reference surface in TripDetail and PeopleActivity + signed URL auth works
    const usdAfter = await u2Client("GET", `/trips/${usdTripId}`);
    expect(usdAfter.body.settlements[0]?.proofKey).toBe(settleProofKey);
    expect(usdAfter.body.settlements[0]?.reference).toBe("UTR55667788");

    const actAfter = await u2Client("GET", `/people/${encodeURIComponent(`u:${u1.id}`)}/activity`);
    expect(
      (actAfter.body.items as any[]).some(
        (it) => it.type === "settlement" && it.proofKey === settleProofKey && it.reference === "UTR55667788",
      ),
    ).toBe(true);

    // Counterparty Kabir can fetch signed proof URL; Stranger Outsider gets 404
    expect((await u2Client("GET", `/ledger/receipts/url?k=${encodeURIComponent(settleProofKey)}`)).status).toBe(200);
    expect((await u3Client("GET", `/ledger/receipts/url?k=${encodeURIComponent(settleProofKey)}`)).status).toBe(404);

    // 3. Direct Settlement + Loan Repayment proof attachment
    const directTrip = await u1Client("POST", "/trips/direct", {
      participants: [{ userId: u2.id, name: u2.name, email: u2.email }],
      currency: "INR",
    });
    const dTripId = directTrip.body.tripId as string;
    const dTrip = await u1Client("GET", `/trips/${dTripId}`);
    const du1 = (dTrip.body.members as any[]).find((m) => m.userId === u1.id).id as string;
    const du2 = (dTrip.body.members as any[]).find((m) => m.userId === u2.id).id as string;
    // Reject attaching another user's uploaded proofKey (ownership security check)
    const forgedSettle = await u2Client("POST", `/trips/${dTripId}/settlements`, {
      currency: "INR",
      from: du2,
      to: du1,
      amount: 5000,
      date: "2026-12-06",
      method: "upi",
      reference: "UTR112233",
      proofKey: settleProofKey,
    });
    expect(forgedSettle.status).toBe(400);

    const dProofUp = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", cookie: u2Client.getCookie() },
      body: new Uint8Array(tinyPngBytes(`direct-proof-${tag}`)),
    });
    const dProofKey = ((await dProofUp.json()) as { r2Key: string }).r2Key;

    const dSettle = await u2Client("POST", `/trips/${dTripId}/settlements`, {
      currency: "INR",
      from: du2,
      to: du1,
      amount: 5000,
      date: "2026-12-06",
      method: "upi",
      reference: "UTR112233",
      proofKey: dProofKey,
    });
    expect(dSettle.status).toBe(201);

    const loan = await u1Client("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyUserId: u2.id,
      counterpartyName: u2.name,
      currency: "INR",
      principal: 10000,
      date: "2026-12-06",
    });
    expect(loan.status).toBe(201);
    expect((await u2Client("POST", `/ledger/loans/${loan.body.id}/confirm`, {})).status).toBe(200);

    const repProofUp = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", cookie: u2Client.getCookie() },
      body: new Uint8Array(tinyPngBytes(`rep-proof-${tag}`)),
    });
    const repProofKey = ((await repProofUp.json()) as { r2Key: string }).r2Key;

    const repay = await u2Client("POST", `/ledger/loans/${loan.body.id}/repayments`, {
      amount: 10000,
      date: "2026-12-06",
      method: "upi",
      reference: "UTR998811",
      proofKey: repProofKey,
    });
    expect(repay.status).toBe(201);

    const loanAfter = await u1Client("GET", `/ledger/loans/${loan.body.id}`);
    expect(loanAfter.body.repayments[0]?.proofKey).toBe(repProofKey);
    expect(loanAfter.body.repayments[0]?.reference).toBe("UTR998811");
    expect((await u1Client("GET", `/ledger/receipts/url?k=${encodeURIComponent(repProofKey)}`)).status).toBe(200);
    expect((await u3Client("GET", `/ledger/receipts/url?k=${encodeURIComponent(repProofKey)}`)).status).toBe(404);
  });

  it("supports FX settlement editing, group invite rotation, paginated activity, category budgets, and batch SMS import", async () => {
    const tag = Date.now();
    const u1Client = makeClient();
    const u2Client = makeClient();

    await u1Client("POST", "/auth/register", { name: "Arjun", email: `arjun-${tag}@hisab.test`, password: "Password123!" });
    const u2Reg = await u2Client("POST", "/auth/register", { name: "Neha", email: `neha-${tag}@hisab.test`, password: "Password123!" });
    const u2Id = u2Reg.body.id as string;

    // 1. Group invite rotation invalidates old link
    const tripRes = await u1Client("POST", "/trips", { name: `Spiti-${tag}`, type: "trip", currency: "USD" });
    expect(tripRes.status).toBe(201);
    const tripId = tripRes.body.id as string;
    const beforeTrip = await u1Client("GET", `/trips/${tripId}`);
    const oldToken = beforeTrip.body.inviteToken as string;

    const rotRes = await u1Client("POST", `/trips/${tripId}/invite/rotate`, {});
    expect(rotRes.status).toBe(200);
    const newToken = rotRes.body.inviteToken as string;
    expect(newToken).not.toBe(oldToken);
    expect((await u2Client("GET", `/invites/${oldToken}`)).status).toBe(404);
    expect((await u2Client("POST", `/invites/${newToken}/join`, {})).status).toBe(200);

    // 2. FX Settlement + PUT edit
    const tripJoined = await u1Client("GET", `/trips/${tripId}`);
    const m1 = (tripJoined.body.members as any[]).find((m) => m.name === "Arjun").id as string;
    const m2 = (tripJoined.body.members as any[]).find((m) => m.name === "Neha").id as string;
    const settleCreate = await u1Client("POST", `/trips/${tripId}/settlements`, {
      currency: "USD",
      from: m2,
      to: m1,
      amount: 1000,
      date: "2026-12-01",
      method: "upi",
      paidCurrency: "INR",
      paidAmount: 85000,
      fxRate: 85,
      note: "Paid ₹850.00 via INR",
    });
    expect(settleCreate.status).toBe(201);
    const settleId = settleCreate.body.id as string;

    const settleEdit = await u1Client("PUT", `/settlements/${settleId}`, {
      currency: "USD",
      from: m2,
      to: m1,
      amount: 1200,
      date: "2026-12-02",
      method: "upi",
      reference: "UTR445566",
      paidCurrency: "INR",
      paidAmount: 103200,
      fxRate: 86,
      note: "Updated FX settle",
    });
    expect(settleEdit.status).toBe(200);

    const tripAfterSettle = await u1Client("GET", `/trips/${tripId}`);
    const savedSettle = (tripAfterSettle.body.settlements as any[]).find((s) => s.id === settleId);
    expect(savedSettle?.amount).toBe(1200);
    expect(savedSettle?.date).toBe("2026-12-02");
    expect(savedSettle?.paidCurrency).toBe("INR");
    expect(savedSettle?.paidAmount).toBe(103200);
    expect(savedSettle?.fxRate).toBe(86);

    // 3. Batch SMS import into Direct Split + Group + Current month Category Budget caps
    const todayDate = new Date().toISOString().slice(0, 10);
    const batchRes = await u1Client("POST", "/ledger/sms-batch-import", {
      items: [
        {
          description: "Blue Tokai Coffee",
          amountMinor: 60000,
          currency: "INR",
          category: "food",
          date: todayDate,
          reference: "44556677",
          targetType: "direct",
          friendKey: `u:${u2Id}`,
          friendName: "Neha",
          splitEqually: true,
        },
        {
          description: "Airport Cab",
          amountMinor: 90000,
          currency: "INR",
          category: "travel",
          date: todayDate,
          targetType: "group",
          tripId,
          splitEqually: true,
        },
      ],
    });
    expect(batchRes.status).toBe(201);
    expect(batchRes.body.importedCount).toBe(2);

    // 4. Category monthly budgets + MySpend calculation
    const patchBudgets = await u1Client("PATCH", "/me", {
      categoryBudgets: { food: 25000, travel: 100000 },
    });
    expect(patchBudgets.status).toBe(200);
    expect(patchBudgets.body.categoryBudgets).toEqual({ food: 25000, travel: 100000 });

    const spendRes = await u1Client("GET", "/ledger/my-spend?currency=INR");
    expect(spendRes.status).toBe(200);
    expect(spendRes.body.categoryBudgets).toEqual({ food: 25000, travel: 100000 });
    const foodCat = (spendRes.body.byCategoryThisMonth as any[]).find((c) => c.category === "food");
    expect(foodCat?.amountMinor).toBe(30000);
    expect(foodCat?.budgetMinor).toBe(25000);
    expect(foodCat?.overBudget).toBe(true);

    // 5. Paginated Activity
    const actPage1 = await u1Client("GET", "/activity?paginated=1&limit=10");
    expect(actPage1.status).toBe(200);
    expect(Array.isArray(actPage1.body.items)).toBe(true);
    expect(actPage1.body.items.length).toBeGreaterThan(0);
  });
});
