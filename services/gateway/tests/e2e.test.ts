import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app";

const app = createGatewayApp();

function makeClient() {
  let cookie = "";
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const isBinary = body instanceof Uint8Array;
    const res = await app.request(`http://localhost:3000/api${path}`, {
      method,
      headers: {
        ...(body !== undefined && !isBinary ? { "Content-Type": "application/json" } : {}),
        Origin: "http://localhost:3000",
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : isBinary ? Buffer.from(body) : JSON.stringify(body),
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0]!;
    return { status: res.status, body: (await res.json().catch(() => null)) as any, headers: res.headers };
  };
}

async function login(req: ReturnType<typeof makeClient>, email: string) {
  const start = await req("POST", "/auth/email/start", { email, lang: "en" });
  expect(start.status).toBe(200);
  const v = await req("POST", "/auth/email/verify", { email, code: start.body.devCode, lang: "en" });
  expect(v.status).toBe(200);
  return v.body;
}

describe("Hisab Microservices E2E", () => {
  it("runs auth, trips, seats, Chukta expenses, simplify, settlements, discovery, AI, OCR, and revert", async () => {
    const tag = Date.now();
    const A = makeClient();
    const B = makeClient();
    const X = makeClient();

    const cfg = await A("GET", "/config");
    expect(cfg.body.emailLogin).toBe(true);
    expect(cfg.body.passwordLogin).toBe(true);
    expect((await A("GET", "/me")).status).toBe(401);

    // Password registration & login (works in production even without RESEND_API_KEY)
    const P = makeClient();
    const pEmail = `pwd.${tag}@example.com`;
    expect((await P("POST", "/auth/register", { email: pEmail, password: "short" })).status).toBe(400);
    const reg = await P("POST", "/auth/register", { email: pEmail, password: "secretpassword123", name: "Priya", lang: "en" });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();
    expect(reg.body.name).toBe("Priya");
    expect((await P("POST", "/auth/register", { email: pEmail, password: "secretpassword123" })).status).toBe(409);
    const P2 = makeClient();
    expect((await P2("POST", "/auth/login", { email: pEmail, password: "wrongpassword" })).status).toBe(401);
    const pwdLogin = await P2("POST", "/auth/login", { email: pEmail, password: "secretpassword123" });
    expect(pwdLogin.status).toBe(200);
    expect(pwdLogin.body.email).toBe(pEmail);
    expect((await P2("GET", "/me")).status).toBe(200);

    // Demo instant login + demo credentials login + pre-seeded workspace verification
    const D = makeClient();
    const demoRes = await D("POST", "/auth/demo", { lang: "en" });
    expect(demoRes.status).toBe(200);
    expect(demoRes.body.email).toBe("demo@hisab.app");
    const demoTrips = await D("GET", "/trips");
    expect(demoTrips.status).toBe(200);
    expect(demoTrips.body.length).toBeGreaterThanOrEqual(2);
    const D2 = makeClient();
    const demoPwd = await D2("POST", "/auth/login", { email: "demo@hisab.app", password: "HisabDemo2026" });
    expect(demoPwd.status).toBe(200);
    expect(demoPwd.body.email).toBe("demo@hisab.app");

    await login(A, `asha.${tag}@example.com`);
    const bEmail = `bala.${tag}@example.com`;

    const trip = await A("POST", "/trips", {
      name: "Goa Trip",
      type: "trip",
      destination: "Goa",
      currency: "INR",
      budgetMinor: 5000000,
    });
    expect(trip.status).toBe(201);
    const tid = trip.body.id;

    const addB = await A("POST", `/trips/${tid}/members`, { name: "Bala", email: bEmail });
    expect(addB.status).toBe(201);

    await login(B, bEmail);
    const detailB = await B("GET", `/trips/${tid}`);
    expect(detailB.status).toBe(200);
    expect(detailB.body.myMemberId).toBe(addB.body.id);

    const [mA, mB] = detailB.body.members.map((m: any) => m.id);
    const exp = await A("POST", `/trips/${tid}/expenses`, {
      description: "Dinner",
      category: "food",
      currency: "INR",
      amount: 200000,
      date: "2026-11-25",
      splitMode: "equal",
      shares: [
        { memberId: mA, paid: 200000, owed: 100000 },
        { memberId: mB, paid: 0, owed: 100000 },
      ],
    });
    expect(exp.status).toBe(201);

    // Outsider gets 404
    await login(X, `outsider.${tag}@example.com`);
    expect((await X("GET", `/trips/${tid}`)).status).toBe(404);

    // Settlement
    const pay = await B("POST", `/trips/${tid}/settlements`, {
      currency: "INR",
      from: mB,
      to: mA,
      amount: 100000,
      date: "2026-11-26",
      method: "upi",
    });
    expect(pay.status).toBe(201);

    // Discovery
    const places = await A("POST", "/discovery/search", { query: "Anjuna", category: "food", vegOnly: true });
    expect(places.status).toBe(200);
    expect(places.body.length).toBeGreaterThan(0);

    // AI Chat
    const ai = await A("POST", "/ai/chat", { tripId: tid, message: "Plan day 1 in Goa" });
    expect(ai.status).toBe(200);
    expect(ai.body.cards[0].kind).toBe("itinerary");

    // OCR Receipt Parsing & Itemized Splitting (Phase 3)
    const ocrSampleBill = `
      BURGER & BEER BISTRO
      Date: 26/11/2026
      2x Craft IPA Beer 600.00
      1x Truffle Fries 350.00
      CGST 2.5% 23.75
      SGST 2.5% 23.75
      Service Charge 50.00
      Total: 1047.50
    `;
    const ocrRes = await A("POST", "/ai/ocr-receipt", { text: ocrSampleBill, currency: "INR" });
    expect(ocrRes.status).toBe(200);
    expect(ocrRes.body.merchant).toContain("BURGER & BEER BISTRO");
    expect(ocrRes.body.items.length).toBe(2);
    expect(ocrRes.body.taxMinor).toBe(4750); // 23.75 + 23.75 = 47.50 -> 4750
    expect(ocrRes.body.tipMinor).toBe(5000); // 50.00 -> 5000
    expect(ocrRes.body.totalMinor).toBe(104750); // 1047.50 -> 104750

    // Multi-column Indian receipt with address, metadata, 0% tax, and ₹->2 OCR artifacts
    const indianOcrBill = `
      MetroFuel Junction
      23 Hilltop Colony, Hyderabad, Karnataka 894963
      RECEIPT
      Name: Rohan Gupta  Invoice No: INV-2025-1315
      Table: #5  Date: 26/12/2025
      Item  Price  Qty  Total
      Cold Coffee  2427.00  2854.00
      Cold Coffee  2280.00  2560.00
      Veg Biryani  2320.00  2640.00
      Masala Dosa  2338.00  2676.00
      Hakka Noodles  2336.00  2672.00
      Hakka Noodles  2336.00  21,008.00
      Sub-Total: 24,410.00
      CGST: SGST: 0% 20.00
      Mode: online Total: 4,410.00
      GSTIN: 34GXO0B8279P7Z5
    `;
    const indianOcrRes = await A("POST", "/ai/ocr-receipt", {
      text: indianOcrBill,
      currency: "INR",
      source: "tesseract",
    });
    expect(indianOcrRes.status).toBe(200);
    expect(indianOcrRes.body.merchant).toBe("MetroFuel Junction");
    expect(indianOcrRes.body.address).toContain("Hilltop Colony");
    expect(indianOcrRes.body.invoiceNo).toBe("INV-2025-1315");
    expect(indianOcrRes.body.tableNo).toBe("#5");
    expect(indianOcrRes.body.items.length).toBe(6);
    expect(indianOcrRes.body.taxMinor).toBe(0);
    expect(indianOcrRes.body.totalMinor).toBe(441000);
    expect(indianOcrRes.body.extractionSource).toBe("tesseract");

    // Photographed thermal receipt with Qty-Rate-Total columns, wrapped dish names, DD-Mon-YY date
    const thermalOcrRes = await A("POST", "/ai/ocr-receipt", {
      text: `Liquor Street\n11/2 Sector- 37,\nFaridabad-121003.\nInvoice Number: IN001001259\nInvoice Date: 20-May-18 22:55\nItem Qty. Rate Total\nTandoori chicken 1 295.00 309.75\nLasooni Dal Tadka 1 27500 288.75\nHYDERABADI MURG\nBIRYANI 1 37500 39375\nTandoori Roti all food\nless spicy 2 30.00 63.00\nTandoori Roti 1 3000 31.50\nTotal Qty: 6\nSub Total 1,035.00\ncesT@2.6 25.89\nSGST@2.5 25.89\n1,139.00`,
      currency: "INR",
      source: "tesseract",
    });
    expect(thermalOcrRes.status).toBe(200);
    expect(thermalOcrRes.body.merchant).toBe("Liquor Street");
    expect(thermalOcrRes.body.items.length).toBe(5);
    expect(thermalOcrRes.body.totalMinor).toBe(113900);

    // Blueleaf Bistro digital receipt + receiptMeta persistence on expense
    const blueleafRes = await A("POST", "/ai/ocr-receipt", {
      text: `Blueleaf Bistro\n101 Riverfront Lane, Chennai,\nTamil Nadu 793531\nCONTACT NO: 6442410514\nDate: Time: 15:46 Table: 13\n21/12/2025\nRECEIPT NO\n-\nINV-2026-6016\nCUSTOMER - Aarav Singh\nPAYMENT\nMODE -\ncash\n2 x Masala Dosa ₹538.00\n3 x Veg Biryani ₹747.00\n1 x Paneer Butter ₹295.00\nMasala\n2 x Veg Biryani ₹790.00\n2 x Hakka Noodles ₹878.00\n1 x Butter Naan ₹399.00\nSUBTOTAL: ₹3,647.00\nCGST (9%): ₹328.23\nSGST (9%): ₹328.23\nTOTAL: ₹4,303.46`,
      currency: "INR",
      source: "tesseract",
    });
    expect(blueleafRes.status).toBe(200);
    expect(blueleafRes.body.merchant).toBe("Blueleaf Bistro");
    expect(blueleafRes.body.phone).toBe("6442410514");
    expect(blueleafRes.body.invoiceNo).toBe("INV-2026-6016");
    expect(blueleafRes.body.tableNo).toBe("13");
    expect(blueleafRes.body.customerName).toBe("Aarav Singh");
    expect(blueleafRes.body.paymentMode).toBe("cash");
    expect(blueleafRes.body.time).toBe("15:46");
    expect(blueleafRes.body.items.length).toBe(6);
    expect(blueleafRes.body.taxMinor).toBe(65646);
    expect(blueleafRes.body.totalMinor).toBe(430346);

    const expWithMeta = await A("POST", `/trips/${tid}/expenses`, {
      description: blueleafRes.body.merchant,
      category: "food",
      currency: "INR",
      amount: blueleafRes.body.totalMinor,
      date: blueleafRes.body.date,
      splitMode: "equal",
      receiptMeta: {
        merchant: blueleafRes.body.merchant,
        address: blueleafRes.body.address,
        phone: blueleafRes.body.phone,
        invoiceNo: blueleafRes.body.invoiceNo,
        tableNo: blueleafRes.body.tableNo,
        customerName: blueleafRes.body.customerName,
        paymentMode: blueleafRes.body.paymentMode,
        date: blueleafRes.body.date,
        time: blueleafRes.body.time,
        subtotalMinor: blueleafRes.body.subtotalMinor,
        taxBreakdown: blueleafRes.body.taxBreakdown,
        taxMinor: blueleafRes.body.taxMinor,
        totalMinor: blueleafRes.body.totalMinor,
        items: blueleafRes.body.items,
      },
      shares: [
        { memberId: mA, paid: 430346, owed: 215173 },
        { memberId: mB, paid: 0, owed: 215173 },
      ],
    });
    expect(expWithMeta.status).toBe(201);
    const tripWithMeta = await A("GET", `/trips/${tid}`);
    const storedMetaExp = tripWithMeta.body.expenses.find((e: any) => e.id === expWithMeta.body.id);
    expect(storedMetaExp.receiptMeta.invoiceNo).toBe("INV-2026-6016");
    expect(storedMetaExp.receiptMeta.customerName).toBe("Aarav Singh");
    expect(storedMetaExp.receiptMeta.items).toHaveLength(6);
    expect((await A("DELETE", `/expenses/${expWithMeta.body.id}`)).status).toBe(200);

    // Soft delete + 1-tap Revert
    expect((await A("DELETE", `/expenses/${exp.body.id}`)).status).toBe(200);
    const act = await A("GET", "/activity");
    const delItem = act.body.find((i: any) => i.type === "expense_deleted");
    expect(delItem.canRevert).toBe(true);
    expect((await A("POST", `/activity/${delItem.id}/revert`)).status).toBe(200);
    const afterRevert = await A("GET", `/trips/${tid}`);
    expect(afterRevert.body.expenses.length).toBe(1);

    // -----------------------------------------------------------------------
    // Phase 4 — Sprint 1: Durable Receipt Vault, Friend Ledger, Pay Link, Udhaar, Today
    // -----------------------------------------------------------------------
    const meA = await A("GET", "/me");
    const meB = await B("GET", "/me");

    // 1. Durable Receipt Vault + Signed URL + Cross-User Isolation
    const tinyPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const uploadRes = await A("POST", "/ledger/receipts/upload", tinyPng, { "Content-Type": "image/png" });
    expect(uploadRes.status).toBe(201);
    const { r2Key } = uploadRes.body as { r2Key: string };
    expect(r2Key.startsWith("receipts/")).toBe(true);

    // Outsider X gets 404 for Asha's receipt URL
    expect((await X("GET", `/ledger/receipts/url?k=${encodeURIComponent(r2Key)}`)).status).toBe(404);

    // Asha gets signed URL and views unauthenticated via valid HMAC signature
    const signedUrlRes = await A("GET", `/ledger/receipts/url?k=${encodeURIComponent(r2Key)}`);
    expect(signedUrlRes.status).toBe(200);
    const viewRes = await app.request(`http://localhost:3000${signedUrlRes.body.url}`);
    expect(viewRes.status).toBe(200);
    expect(viewRes.headers.get("X-Robots-Tag")).toContain("noindex");
    expect(new Uint8Array(await viewRes.arrayBuffer())).toEqual(tinyPng);

    // Tampered signature rejected
    expect((await app.request(`http://localhost:3000${signedUrlRes.body.url}tampered`)).status).toBe(403);

    // 2. Friend Ledger + Public Pay Link + Claim -> Confirm
    // Add a fresh ₹600 equal expense paid by Asha so Bala owes Asha ₹300
    const cabExp = await A("POST", `/trips/${tid}/expenses`, {
      description: "Airport Cab",
      category: "travel",
      currency: "INR",
      amount: 60000,
      date: "2026-12-01",
      splitMode: "equal",
      receiptKey: r2Key,
      shares: [
        { memberId: mA, paid: 60000, owed: 30000 },
        { memberId: mB, paid: 0, owed: 30000 },
      ],
    });
    expect(cabExp.status).toBe(201);

    const ashaFriends = await A("GET", "/ledger/friends");
    expect(ashaFriends.status).toBe(200);
    const balaEntry = ashaFriends.body.find((f: any) => f.userId === meB.body.id);
    expect(balaEntry).toBeDefined();
    expect(balaEntry.nets.INR).toBe(30000);

    // Create Pay Link
    const payLinkRes = await A("POST", "/ledger/pay-links", {
      friendKey: balaEntry.friendKey,
      currency: "INR",
    });
    expect(payLinkRes.status).toBe(201);
    const payToken = payLinkRes.body.token as string;

    // Public GET requires NO auth header and returns live balance + noindex header
    const pubPayGet = await app.request(`http://localhost:3000/api/public/${payToken}`);
    expect(pubPayGet.status).toBe(200);
    expect(pubPayGet.headers.get("X-Robots-Tag")).toContain("noindex");
    const pubPayJson = (await pubPayGet.json()) as any;
    expect(pubPayJson.amountDueMinor).toBe(30000);

    // Unauthenticated Pay Claim (pending — must NOT immediately change balance)
    const claimRes = await app.request(`http://localhost:3000/api/public/${payToken}/pay-claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({
        amount: 30000,
        method: "upi",
        reference: "UTR9988776655",
        idempotencyKey: "claim-1",
      }),
    });
    expect(claimRes.status).toBe(201);
    const claimId = ((await claimRes.json()) as any).id;

    // Balance still pending confirmation; appears in Today feed
    const todayBefore = await A("GET", "/ledger/today");
    expect(todayBefore.status).toBe(200);
    expect(todayBefore.body.some((x: any) => x.kind === "pay_claim_confirm" && x.claimId === claimId)).toBe(true);

    // Asha confirms received -> creates settlement atomically -> friend balance becomes 0
    expect((await A("POST", `/ledger/pay-claims/${claimId}/confirm`)).status).toBe(200);
    const ashaFriendsAfter = await A("GET", "/ledger/friends");
    const balaAfterConfirm = ashaFriendsAfter.body.find((f: any) => f.friendKey === balaEntry.friendKey);
    expect(balaAfterConfirm.nets.INR).toBeUndefined();

    // Owner can list & revoke public link
    const linksList = await A("GET", "/ledger/public-links");
    expect(linksList.body.length).toBeGreaterThanOrEqual(1);
    expect((await A("POST", `/ledger/public-links/${linksList.body[0].tokenId}/revoke`)).status).toBe(200);
    const revokedGet = (await (await app.request(`http://localhost:3000/api/public/${payToken}`)).json()) as any;
    expect(revokedGet.status).toBe("revoked");

    // 3. Smart Nudge Logging
    const nudgeRes = await A("POST", "/ledger/nudges", {
      friendKey: balaEntry.friendKey,
      scenario: "friendly_ask",
      tone: "funny",
      lang: "hinglish",
      channel: "whatsapp",
      currency: "INR",
      amount: 30000,
    });
    expect(nudgeRes.status).toBe(201);

    // 4. Udhaar Book (1-to-1 Loans): create, privacy isolation, mutual confirm, partial repayment + overpayment guard, forgive, delete + revert
    const createLoanRes = await A("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyUserId: meB.body.id,
      counterpartyName: "Bala",
      currency: "INR",
      principal: 100000,
      note: "Hostel deposit",
      date: "2026-12-01",
      dueDate: "2026-12-15",
      idempotencyKey: "loan-idem-1",
    });
    expect(createLoanRes.status).toBe(201);
    const loanId = createLoanRes.body.id as string;
    const loanConfirmToken = createLoanRes.body.confirmToken as string;

    // Idempotent retry returns exact same loan ID
    const createLoanRetry = await A("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyUserId: meB.body.id,
      counterpartyName: "Bala",
      currency: "INR",
      principal: 100000,
      note: "Hostel deposit",
      date: "2026-12-01",
      idempotencyKey: "loan-idem-1",
    });
    expect(createLoanRetry.body.id).toBe(loanId);

    // 3rd party outsider X MUST get 404 (privacy isolation)
    expect((await X("GET", `/ledger/loans/${loanId}`)).status).toBe(404);
    expect((await X("GET", "/ledger/loans")).body).toEqual([]);

    // Repayments blocked until mutually confirmed
    const prematureRepay = await A("POST", `/ledger/loans/${loanId}/repayments`, {
      amount: 10000,
      date: "2026-12-02",
      method: "upi",
    });
    expect(prematureRepay.status).toBe(400);

    // Public mutual confirmation via /api/public/:token/loan-confirm (no login)
    const pubLoanConfirm = await app.request(`http://localhost:3000/api/public/${loanConfirmToken}/loan-confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ action: "confirm" }),
    });
    expect(pubLoanConfirm.status).toBe(200);
    expect(((await pubLoanConfirm.json()) as any).status).toBe("active");

    // Overpayment rejected (> ₹1000)
    const overpay = await A("POST", `/ledger/loans/${loanId}/repayments`, {
      amount: 150000,
      date: "2026-12-02",
      method: "upi",
    });
    expect(overpay.status).toBe(400);

    // Borrower logs ₹400 repayment -> status "pending" until Asha confirms
    const bobRepay = await B("POST", `/ledger/loans/${loanId}/repayments`, {
      amount: 40000,
      date: "2026-12-02",
      method: "upi",
      note: "Part 1",
    });
    expect(bobRepay.status).toBe(201);
    expect(bobRepay.body.status).toBe("pending");
    expect((await A("POST", `/ledger/repayments/${bobRepay.body.id}/confirm`)).status).toBe(200);

    // Verify remaining is now ₹600
    const loanAfterRepay = await A("GET", `/ledger/loans/${loanId}`);
    expect(loanAfterRepay.body.remainingMinor).toBe(60000);
    expect(meA.body.id).toBeTruthy();

    // Lender forgives remainder ₹600 -> status becomes forgiven & friend net returns to 0
    const forgiveRes = await A("POST", `/ledger/loans/${loanId}/forgive`);
    expect(forgiveRes.status).toBe(200);
    expect(forgiveRes.body.forgivenMinor).toBe(60000);
    const loanAfterForgive = await A("GET", `/ledger/loans/${loanId}`);
    expect(loanAfterForgive.body.status).toBe("forgiven");
    expect(loanAfterForgive.body.remainingMinor).toBe(0);

    // Soft delete + Undo revert
    expect((await A("DELETE", `/ledger/loans/${loanId}`)).status).toBe(200);
    expect((await A("GET", `/ledger/loans/${loanId}`)).status).toBe(404);
    expect((await A("POST", `/ledger/loans/${loanId}/revert`)).status).toBe(200);
    expect((await A("GET", `/ledger/loans/${loanId}`)).status).toBe(200);

    // -----------------------------------------------------------------------
    // Phase 5: Chai Tab, Recurring + Baari, Gullak/Kitty, Secret Shagun, Presets, Wrap-up, Vault Pins
    // -----------------------------------------------------------------------

    // 1. 3-second Chai Tab (immediately active in Friend Ledger)
    const chaiRes = await A("POST", "/ledger/quick-tab", {
      direction: "they_owe",
      counterpartyUserId: meB.body.id,
      counterpartyName: "Bala",
      currency: "INR",
      amount: 6000, // ₹60 chai
      tag: "chai",
      idempotencyKey: "chai-idem-1",
    });
    expect(chaiRes.status).toBe(201);
    const afterChaiFriends = await A("GET", "/ledger/friends");
    const balaWithChai = afterChaiFriends.body.find((f: any) => f.userId === meB.body.id);
    expect(balaWithChai.nets.INR).toBe(6000);

    // 2. Recurring Bills (Fixed auto-posts + Variable triggers Today item -> 1-tap Post)
    const fixedRec = await A("POST", `/trips/${tid}/recurring`, {
      title: "Flat Wi-Fi",
      category: "utilities",
      currency: "INR",
      amount: 100000,
      isVariable: false,
      cadence: "monthly",
      dayOfPeriod: 1,
      paidByMember: mA,
      memberIds: [mA, mB],
      nextDueDate: "2026-12-01",
    });
    expect(fixedRec.status).toBe(201);

    const varRec = await A("POST", `/trips/${tid}/recurring`, {
      title: "Bijli Bill",
      category: "utilities",
      currency: "INR",
      amount: null,
      isVariable: true,
      cadence: "monthly",
      dayOfPeriod: 10,
      paidByMember: mA,
      memberIds: [mA, mB],
      nextDueDate: "2026-11-10",
    });
    expect(varRec.status).toBe(201);

    const todayPhase5 = await A("GET", "/ledger/today");
    expect(todayPhase5.status).toBe(200);
    // Variable recurring shows up in Today feed
    const varItem = todayPhase5.body.find((i: any) => i.kind === "recurring_due" && i.recurringId === varRec.body.id);
    expect(varItem).toBeDefined();

    // Fixed bill materialized automatically onto recurring list with advanced nextDueDate
    const recList = await A("GET", `/trips/${tid}/recurring`);
    const wifiBill = recList.body.find((r: any) => r.id === fixedRec.body.id);
    expect(wifiBill.lastPostedDate).toBe("2026-12-01");
    expect(wifiBill.nextDueDate).toBe("2027-01-01");

    // Variable bill manual 1-tap post
    expect((await A("POST", `/recurring/${varRec.body.id}/post`, { amount: 240000 })).status).toBe(201);

    // 3. Baari / Turn Tracker
    const turnRes = await A("POST", `/trips/${tid}/turns`, {
      title: "20L Water Can",
      memberIds: [mA, mB],
    });
    expect(turnRes.status).toBe(201);
    const nextTurnRes = await A("POST", `/turns/${turnRes.body.id}/next`);
    expect(nextTurnRes.status).toBe(200);
    expect(nextTurnRes.body.currentMemberId).toBe(mB);

    // 4. Shared Squad Gullak / Kitty
    expect(
      (
        await A("POST", `/trips/${tid}/kitty`, {
          memberId: mA,
          holderMemberId: mA,
          currency: "INR",
          amount: 50000,
          kind: "deposit",
          date: "2026-12-01",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await B("POST", `/trips/${tid}/kitty`, {
          memberId: mB,
          holderMemberId: mA,
          currency: "INR",
          amount: 50000,
          kind: "deposit",
          date: "2026-12-01",
        })
      ).status,
    ).toBe(201);

    const kittyExp = await A("POST", `/trips/${tid}/expenses`, {
      description: "Router & Bill Proof",
      category: "utilities",
      currency: "INR",
      amount: 60000,
      date: "2026-12-01",
      splitMode: "equal",
      fromKitty: true,
      receiptKey: r2Key,
      pinTag: "warranty",
      shares: [
        { memberId: mA, paid: 60000, owed: 30000 },
        { memberId: mB, paid: 0, owed: 30000 },
      ],
    });
    expect(kittyExp.status).toBe(201);

    const kittyState = await A("GET", `/trips/${tid}/kitty`);
    expect(kittyState.body.totalsByCurrency.INR.deposited).toBe(100000);
    expect(kittyState.body.totalsByCurrency.INR.spent).toBe(60000);
    expect(kittyState.body.totalsByCurrency.INR.remaining).toBe(40000);

    const refundKitty = await A("POST", `/trips/${tid}/kitty/refund-all`, { currency: "INR" });
    expect(refundKitty.status).toBe(200);
    expect(refundKitty.body.refunded).toBe(40000);
    const kittyAfterRefund = await A("GET", `/trips/${tid}/kitty`);
    expect(kittyAfterRefund.body.totalsByCurrency.INR.remaining).toBe(0);

    // 5. Secret Shagun / Surprise Gift Mode (Hidden & excluded from Bala)
    const badGift = await A("POST", `/trips/${tid}/expenses`, {
      description: "Secret Birthday Cake",
      category: "food",
      currency: "INR",
      amount: 50000,
      date: "2026-12-01",
      splitMode: "equal",
      hiddenFromMember: mB,
      shares: [
        { memberId: mA, paid: 50000, owed: 25000 },
        { memberId: mB, paid: 0, owed: 25000 },
      ],
    });
    expect(badGift.status).toBe(400);

    const goodGift = await A("POST", `/trips/${tid}/expenses`, {
      description: "Secret Birthday Cake",
      category: "food",
      currency: "INR",
      amount: 50000,
      date: "2026-12-01",
      splitMode: "exact",
      hiddenFromMember: mB,
      shares: [{ memberId: mA, paid: 50000, owed: 50000 }],
    });
    expect(goodGift.status).toBe(201);

    // Bala must NOT see "Secret Birthday Cake" in trip detail OR activity!
    const tripForB = await B("GET", `/trips/${tid}`);
    expect(tripForB.body.expenses.some((e: any) => e.id === goodGift.body.id)).toBe(false);
    const tripForA = await A("GET", `/trips/${tid}`);
    const pinnedRow = tripForA.body.expenses.find((e: any) => e.id === kittyExp.body.id);
    expect(pinnedRow.pinTag).toBe("warranty");

    // 6. Squad Presets & Hisab Wrap-up
    const presetRes = await A("PATCH", `/trips/${tid}/presets`, {
      presets: [{ id: "p1", name: "Pure Veg", memberIds: [mA] }],
    });
    expect(presetRes.status).toBe(200);
    expect(presetRes.body.presets.length).toBe(1);

    const wrapupRes = await A("GET", `/trips/${tid}/wrapup`);
    expect(wrapupRes.status).toBe(200);
    expect(wrapupRes.body.shareText).toContain("Hisab Wrap-up");
  }, 25_000);

  it("runs Final Spec flows: Contacts, Comments, Chillar Maaf, Net-All Settle, Claim Dish, Collections, Flat Move-Out, My Spend, Splitwise Import, Export & Delete Me", async () => {
    const tag = Date.now();
    const U1 = makeClient();
    const U2 = makeClient();
    const PUB = makeClient();

    const u1 = await login(U1, `f1-${tag}@test.hisab`);
    const u2 = await login(U2, `f2-${tag}@test.hisab`);

    // 1. Monthly allowance & Contacts
    const patchMe = await U1("PATCH", "/me", { name: "Kabir", monthlyAllowanceMinor: 500000, upiId: "kabir@okicici" });
    expect(patchMe.status).toBe(200);
    expect(patchMe.body.monthlyAllowanceMinor).toBe(500000);
    await U2("PATCH", "/me", { name: "Neha" });

    const cRes = await U1("POST", "/ledger/contacts", { name: "Rohan Hosteller", phone: "+919876543210" });
    expect(cRes.status).toBe(201);
    const friendsList = await U1("GET", "/ledger/friends");
    expect(friendsList.body.some((f: any) => f.name === "Rohan Hosteller")).toBe(true);

    // 2. Flat group + member rent weights + deposits + comments
    const flatRes = await U1("POST", "/trips", { name: "Flat 402", type: "home", currency: "INR" });
    expect(flatRes.status).toBe(201);
    const fid = flatRes.body.id;

    const addMem = await U1("POST", `/trips/${fid}/members`, { name: "Neha", email: u2.email });
    expect(addMem.status).toBe(201);
    const flatDetail = await U1("GET", `/trips/${fid}`);
    const m1 = flatDetail.body.members.find((m: any) => m.userId === u1.id).id;
    const m2 = flatDetail.body.members.find((m: any) => m.userId === u2.id).id;

    const patchMem = await U1("PATCH", `/trips/${fid}/members/${m2}`, {
      rentWeight: 150,
      depositMinor: 100000,
      stayDays: 15,
    });
    expect(patchMem.status).toBe(200);
    expect(patchMem.body.rentWeight).toBe(150);
    expect(patchMem.body.depositMinor).toBe(100000);

    const expRes = await U1("POST", `/trips/${fid}/expenses`, {
      description: "Wifi & Utilities",
      category: "utilities",
      currency: "INR",
      amount: 100000,
      date: new Date().toISOString().slice(0, 10),
      splitMode: "equal",
      shares: [
        { memberId: m1, paid: 100000, owed: 50000 },
        { memberId: m2, paid: 0, owed: 50000 },
      ],
    });
    expect(expRes.status).toBe(201);

    const comPost = await U2("POST", `/expenses/${expRes.body.id}/comments`, { body: "Sending tonight via UPI" });
    expect(comPost.status).toBe(201);
    const comList = await U1("GET", `/expenses/${expRes.body.id}/comments`);
    expect(comList.body.length).toBe(1);
    expect(comList.body[0].body).toBe("Sending tonight via UPI");

    // 3. Claim Your Dish (Public /claim/:token -> Lock & Apply)
    const claimCreate = await U1("POST", "/ledger/claim-links", {
      tripId: fid,
      merchant: "Biryani House",
      date: new Date().toISOString().slice(0, 10),
      currency: "INR",
      items: [
        { id: "d1", name: "Chicken Biryani", priceMinor: 40000 },
        { id: "d2", name: "Paneer Tikka", priceMinor: 30000 },
      ],
      taxMinor: 3500,
      tipMinor: 0,
      discountMinor: 0,
    });
    expect(claimCreate.status).toBe(201);
    const claimPub = await PUB("GET", `/public/${claimCreate.body.token}`);
    expect(claimPub.status).toBe(200);
    expect(claimPub.body.kind).toBe("claim");

    const claimPick = await PUB("POST", `/public/${claimCreate.body.token}/claim-select`, {
      claimantKey: m2,
      claimantName: "Neha",
      itemIds: ["d1"],
    });
    expect(claimPick.status).toBe(200);

    const claimLock = await U1("POST", `/ledger/claim-sessions/${claimCreate.body.session.id}/lock`, {});
    expect(claimLock.status).toBe(201);
    expect(claimLock.body.expenseId).toBeTruthy();

    // 4. Collections (/c/:token -> public payment -> Today confirm -> close)
    const colCreate = await U1("POST", "/ledger/collections", {
      title: "Birthday Gift Pot",
      mode: "per_head",
      currency: "INR",
      perHeadAmount: 50000,
    });
    expect(colCreate.status).toBe(201);
    const colId = colCreate.body.collection.id;

    const colPub = await PUB("GET", `/public/${colCreate.body.token}`);
    expect(colPub.status).toBe(200);
    expect(colPub.body.kind).toBe("collection");

    const colPay = await PUB("POST", `/public/${colCreate.body.token}/collection-pay`, {
      contributorName: "Priya",
      amount: 50000,
      method: "upi",
      reference: "UTR1234",
    });
    expect(colPay.status).toBe(201);

    const todayU1 = await U1("GET", "/ledger/today");
    expect(todayU1.body.some((it: any) => it.kind === "collection_claim_confirm")).toBe(true);

    const colConfirm = await U1("POST", `/ledger/collections/${colId}/contributions/${colPay.body.id}/confirm`);
    expect(colConfirm.status).toBe(200);
    const colCheck = await U1("GET", `/ledger/collections/${colId}`);
    expect(colCheck.body.collectedMinor).toBe(50000);
    expect((await U1("POST", `/ledger/collections/${colId}/close`)).status).toBe(200);

    // 5. Net-All Settle & Chillar Maaf
    const settleAll = await U1("POST", `/ledger/friends/${encodeURIComponent(`u:${u2.id}`)}/settle-all`, {
      currency: "INR",
      method: "upi",
    });
    expect(settleAll.status).toBe(201);

    await U1("POST", "/ledger/quick-tab", {
      direction: "they_owe",
      counterpartyUserId: u2.id,
      counterpartyName: "Neha",
      currency: "INR",
      amount: 2500,
      tag: "chai",
    });
    const cmReq = await U1("POST", `/ledger/friends/${encodeURIComponent(`u:${u2.id}`)}/chillar-maaf`, {
      currency: "INR",
    });
    expect(cmReq.status).toBe(201);
    expect(cmReq.body.requiresOtherConfirmation).toBe(true);

    const todayU2 = await U2("GET", "/ledger/today");
    const cmToday = todayU2.body.find((it: any) => it.kind === "chillar_maaf_confirm");
    expect(cmToday).toBeTruthy();
    const cmConfirm = await U2("POST", `/ledger/pay-claims/${cmToday.claimId}/confirm`);
    expect(cmConfirm.status).toBe(200);

    // 6. Flat Move-Out Wizard
    const moRes = await U1("POST", `/trips/${fid}/move-out`, {
      memberId: m2,
      monthlyRentMinor: 250000,
      stayDays: 15,
      daysInMonth: 30,
      settleNow: true,
    });
    expect(moRes.status).toBe(200);
    expect(moRes.body.depositRefundMinor).toBe(100000);
    expect(moRes.body.proratedRentMinor).toBeGreaterThan(0);

    // 7. My Spend, Splitwise CSV Import, Export & Delete Me
    const mySpend = await U1("GET", "/ledger/my-spend");
    expect(mySpend.status).toBe(200);
    expect(mySpend.body.monthlyAllowanceMinor).toBe(500000);

    const csv = "Date,Description,Category,Cost,Currency,Kabir,Rohan\n2026-05-01,Brunch,Dining,1200,INR,600,-600\n2026-05-02,Uber,Taxi,400,INR,-200,200";
    const swRes = await U1("POST", "/trips/import-splitwise", { name: "Imported Squad", csv });
    expect(swRes.status).toBe(201);
    expect(swRes.body.importedCount).toBe(2);

    const expJson = await U1("GET", "/ledger/export");
    expect(expJson.status).toBe(200);
    expect(expJson.body.user.name).toBe("Kabir");

    const delRes = await U2("DELETE", "/me");
    expect(delRes.status).toBe(200);
    expect((await U2("GET", "/me")).status).toBe(401);
  }, 30_000);

  it("enforces mutual consent on Udhaar deletion & protects against unilateral borrower deletion or settle-all", async () => {
    const tag = Date.now();
    const L = makeClient(); // Lender
    const B = makeClient(); // Borrower
    const PUB = makeClient();

    const lUser = await login(L, `lender-${tag}@test.hisab`);
    const bUser = await login(B, `borrower-${tag}@test.hisab`);
    await L("PATCH", "/me", { name: "Arjun" });
    await B("PATCH", "/me", { name: "Vikram" });

    // 1. Lender creates ₹1000 Udhaar -> Borrower cannot delete unconfirmed draft
    const createRes = await L("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyUserId: bUser.id,
      counterpartyName: "Vikram",
      counterpartyEmail: bUser.email,
      currency: "INR",
      principal: 100000,
      note: "Laptop repair advance",
      date: new Date().toISOString().slice(0, 10),
    });
    expect(createRes.status).toBe(201);
    const loanId = createRes.body.id;

    // Share link endpoint always works cleanly
    const slRes = await L("POST", `/ledger/loans/${loanId}/share-link`);
    expect(slRes.status).toBe(201);
    expect((await PUB("GET", `/public/${slRes.body.token}`)).status).toBe(200);

    // Borrower CANNOT delete creator's unconfirmed draft
    const badDraftDel = await B("DELETE", `/ledger/loans/${loanId}`);
    expect(badDraftDel.status).toBe(403);

    // Borrower accepts Udhaar -> now active & confirmed
    expect((await B("POST", `/ledger/loans/${loanId}/confirm`)).status).toBe(200);

    // 2. Borrower tries to delete active Udhaar -> MUST NOT delete unilaterally!
    const bReqDel = await B("DELETE", `/ledger/loans/${loanId}`);
    expect(bReqDel.status).toBe(200);
    expect(bReqDel.body.pendingMutualDelete).toBe(true);

    // Borrower cannot self-confirm deletion
    expect((await B("POST", `/ledger/loans/${loanId}/confirm-delete`)).status).toBe(403);
    expect((await B("DELETE", `/ledger/loans/${loanId}`)).status).toBe(409);

    // Loan MUST still exist in Lender's & Borrower's ledgers
    const lLoan = await L("GET", `/ledger/loans/${loanId}`);
    expect(lLoan.status).toBe(200);
    expect(lLoan.body.remainingMinor).toBe(100000);
    expect(lLoan.body.canConfirmDelete).toBe(true);

    // Lender sees mutual delete request in Today feed
    const lToday = await L("GET", "/ledger/today");
    expect(lToday.body.some((it: any) => it.kind === "loan_delete_confirm_needed" && it.loanId === loanId)).toBe(true);

    // Lender keeps loan active (declines delete request)
    expect((await L("POST", `/ledger/loans/${loanId}/cancel-delete`)).status).toBe(200);
    expect((await L("GET", `/ledger/loans/${loanId}`)).body.deleteRequestedBy).toBeNull();

    // 3. Borrower CANNOT mark Udhaar settled via settle-all without lender confirming receipt
    const bSettleAll = await B("POST", `/ledger/friends/${encodeURIComponent(`u:${lUser.id}`)}/settle-all`, {
      currency: "INR",
      method: "upi",
    });
    expect(bSettleAll.status).toBe(201);
    const lAfterSettle = await L("GET", `/ledger/loans/${loanId}`);
    expect(lAfterSettle.body.status).toBe("active");
    expect(lAfterSettle.body.remainingMinor).toBe(100000);
    expect(lAfterSettle.body.repayments[0].status).toBe("pending");

    // 4. Both parties agree to delete -> permanent mutual deletion (cannot unilaterally revert)
    expect((await L("DELETE", `/ledger/loans/${loanId}`)).body.pendingMutualDelete).toBe(true);
    expect((await B("POST", `/ledger/loans/${loanId}/confirm-delete`)).status).toBe(200);
    expect((await L("GET", `/ledger/loans/${loanId}`)).status).toBe(404);
    expect((await B("GET", `/ledger/loans/${loanId}`)).status).toBe(404);
    expect((await B("POST", `/ledger/loans/${loanId}/revert`)).status).toBe(403);

    // 5. Session check returns 200 { user: null } unauthenticated, public-link labels use collection title,
    // and DELETE /me revokes active public links
    expect((await PUB("GET", "/auth/session")).status).toBe(200);
    expect((await PUB("GET", "/auth/session")).body.user).toBeNull();
    expect((await L("GET", "/auth/session")).body.user.id).toBe(lUser.id);

    const pCol = await L("POST", "/ledger/collections", {
      title: "Team Snacks",
      mode: "open",
      currency: "INR",
    });
    expect(pCol.status).toBe(201);
    const linksList = await L("GET", "/ledger/public-links");
    expect(linksList.body.some((lnk: any) => lnk.kind === "collection" && lnk.label === "Team Snacks")).toBe(true);

    expect((await L("DELETE", "/me")).status).toBe(200);
    const pubAfterDelete = await PUB("GET", `/public/${pCol.body.token}`);
    expect(pubAfterDelete.body.status).toBe("revoked");
  }, 25_000);

  it("locks down OCR IDOR, full CRUD edits/deletes, member-in-use safety, Move-Out balance math, and /cron/tick", async () => {
    const tag = Date.now();
    const U1 = makeClient();
    const U2 = makeClient();
    const u1 = await login(U1, `sec1-${tag}@test.hisab`);
    await login(U2, `sec2-${tag}@test.hisab`);

    // 1. Cross-user Receipt OCR IDOR prevention
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2S0AAAAASUVORK5CYII=",
      "base64",
    );
    const upRes = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: tinyPng,
    });
    // Re-upload using U1's authenticated session via direct request helper
    const loginToken = (await U1("POST", "/auth/demo", {})).body.token;
    const upAuth = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", authorization: `Bearer ${loginToken}` },
      body: tinyPng,
    });
    expect(upRes.status).toBe(401);
    expect(upAuth.status).toBe(201);
    const { r2Key } = (await upAuth.json()) as { r2Key: string };

    // Wait: U2 cannot OCR U1's private receipt
    const ocrU2 = await U2("POST", "/ai/ocr-receipt", { r2Key, currency: "INR" });
    expect(ocrU2.status).toBe(404);

    // 2. Contacts PATCH, Collections PATCH/DELETE, Comments PATCH/DELETE, Claim Session list/delete
    const ct = await U1("POST", "/ledger/contacts", { name: "Rohan", email: "rohan@test.hisab" });
    expect(ct.status).toBe(201);
    expect((await U1("PATCH", `/ledger/contacts/${ct.body.id}`, { name: "Rohan K" })).body.name).toBe("Rohan K");

    const col = await U1("POST", "/ledger/collections", { title: "Birthday", mode: "open", currency: "INR" });
    expect((await U1("PATCH", `/ledger/collections/${col.body.collection.id}`, { title: "Bday Gift" })).status).toBe(200);
    const contrib = await U1("POST", `/ledger/collections/${col.body.collection.id}/contributions`, {
      contributorName: "Ananya",
      amount: 50000,
    });
    expect(contrib.status).toBe(201);
    expect(
      (await U1("DELETE", `/ledger/collections/${col.body.collection.id}/contributions/${contrib.body.id}`)).status,
    ).toBe(200);
    expect((await U1("DELETE", `/ledger/collections/${col.body.collection.id}`)).status).toBe(200);

    // 3. Flat Move-Out balances reconcile to 0, member-in-use returns 409 (not 500), and cron tick runs cleanly
    const flat = await U1("POST", "/trips", { name: "Flat Lockdown", type: "home", currency: "INR" });
    const flatId = flat.body.id;
    const m2 = (await U1("POST", `/trips/${flatId}/members`, { name: "Arjun" })).body.id;
    const flatDetail0 = await U1("GET", `/trips/${flatId}`);
    const m1 = flatDetail0.body.myMemberId;

    await U1("POST", `/trips/${flatId}/kitty`, {
      memberId: m2,
      holderMemberId: m1,
      currency: "INR",
      amount: 20000,
      kind: "deposit",
      date: new Date().toISOString().slice(0, 10),
    });
    // Attempting to delete member who holds kitty deposit MUST return 409 (not 500)
    expect((await U1("DELETE", `/trips/${flatId}/members/${m2}`)).status).toBe(409);

    const mo = await U1("POST", `/trips/${flatId}/move-out`, {
      memberId: m2,
      monthlyRentMinor: 200000,
      stayDays: 15,
      daysInMonth: 30,
      settleNow: true,
    });
    expect(mo.status).toBe(200);
    const flatDetailAfter = await U1("GET", `/trips/${flatId}`);
    // Confirm rent expense was recorded alongside settlement so simplified/net balances equal 0!
    expect(flatDetailAfter.body.expenses.some((e: any) => e.description.includes("Move-out prorated rent"))).toBe(true);

    // Recurring edit & Turn edit + cron tick
    const rec = await U1("POST", `/trips/${flatId}/recurring`, {
      title: "Wifi",
      category: "utilities",
      currency: "INR",
      amount: 99900,
      isVariable: false,
      cadence: "monthly",
      dayOfPeriod: 1,
      paidByMember: m1,
      memberIds: [m1, m2],
      nextDueDate: "2020-01-01",
    });
    expect(rec.status).toBe(201);
    expect((await U1("PATCH", `/recurring/${rec.body.id}`, { title: "ACT Fibernet", amount: 110000 })).status).toBe(200);

    const trn = await U1("POST", `/trips/${flatId}/turns`, { title: "Water Can", memberIds: [m1, m2] });
    expect((await U1("PATCH", `/turns/${trn.body.id}`, { title: "20L Water Can" })).status).toBe(200);

    // Comments edit/delete & claim sessions list/delete
    const expId = flatDetailAfter.body.expenses[0].id;
    const cm = await U1("POST", `/expenses/${expId}/comments`, { body: "first note" });
    expect(cm.status).toBe(201);
    expect((await U1("PATCH", `/expenses/${expId}/comments/${cm.body.id}`, { body: "edited note" })).body.body).toBe("edited note");
    expect((await U1("DELETE", `/expenses/${expId}/comments/${cm.body.id}`)).status).toBe(200);

    const cs = await U1("POST", "/ledger/claim-links", {
      tripId: flatId,
      merchant: "Chai Point",
      date: new Date().toISOString().slice(0, 10),
      currency: "INR",
      items: [{ id: "i1", name: "Bun Maska", qty: 1, priceMinor: 12000 }],
    });
    expect(cs.status).toBe(201);
    const csList = await U1("GET", `/ledger/claim-sessions?tripId=${flatId}`);
    expect(csList.body.some((s: any) => s.id === cs.body.session.id)).toBe(true);
    expect((await U1("DELETE", `/ledger/claim-sessions/${cs.body.session.id}`)).status).toBe(200);

    const tick = await U1("POST", "/cron/tick", {});
    expect(tick.status).toBe(200);
    expect(tick.body.ok).toBe(true);

    // 3. Payment profile (rail + QR upload/streaming), Hindi lang, and public-links cleanup
    const qrUp = await app.request("/api/ledger/receipts/upload", {
      method: "POST",
      headers: { "content-type": "image/png", authorization: `Bearer ${loginToken}` },
      body: tinyPng,
    });
    expect(qrUp.status).toBe(201);
    const { r2Key: qrKey } = (await qrUp.json()) as { r2Key: string };

    const mePatch = await U1("PATCH", "/me", {
      lang: "hi",
      currency: "INR",
      paymentRail: "upi",
      upiId: "hisab@okaxis",
      paymentQrKey: qrKey,
    });
    expect(mePatch.status).toBe(200);
    expect(mePatch.body.lang).toBe("hi");
    expect(mePatch.body.paymentRail).toBe("upi");
    expect(mePatch.body.paymentQrKey).toBe(qrKey);

    const qrUrlSelf = await U1("GET", `/ledger/users/${mePatch.body.id}/qr-url`);
    expect(qrUrlSelf.status).toBe(200);
    expect(qrUrlSelf.body.url).toContain("/api/ledger/receipts/view");

    // Non-friend U2 cannot access active user's private payment QR URL
    const qrUrlStranger = await U2("GET", `/ledger/users/${mePatch.body.id}/qr-url`);
    expect(qrUrlStranger.status).toBe(404);

    // Quick tab + duplicate Pay Links + public QR stream + cleanup
    await U1("POST", "/ledger/quick-tab", {
      direction: "they_owe",
      counterpartyName: "Rohan",
      currency: "INR",
      amount: 50000,
      tag: "chai",
    });
    const fl = await U1("GET", "/ledger/friends");
    const rohanKey = fl.body.find((f: any) => f.name === "Rohan").friendKey;
    const pl1 = await U1("POST", "/ledger/pay-links", { friendKey: rohanKey, currency: "INR" });
    expect(pl1.status).toBe(201);
    const pubDetail = await makeClient()("GET", `/public/${pl1.body.token}`);
    expect(pubDetail.status).toBe(200);
    expect(pubDetail.body.payeePaymentRail).toBe("upi");
    expect(pubDetail.body.payeeQrUrl).toContain(`/api/public/${pl1.body.token}/qr`);

    const qrStream = await app.request(`/api/public/${pl1.body.token}/qr`);
    expect(qrStream.status).toBe(200);
    expect(qrStream.headers.get("content-type")).toBe("image/png");

    const pl2 = await U1("POST", "/ledger/pay-links", { friendKey: rohanKey, currency: "INR" });
    expect(pl2.status).toBe(201);
    const cleaned = await U1("POST", "/ledger/public-links/cleanup", {});
    expect(cleaned.status).toBe(200);
    expect(cleaned.body.revokedCount).toBeGreaterThanOrEqual(1);
    expect(u1.id).toBeTruthy();
  }, 30_000);

  it("collections enforce fixed per_head shares, support startDate/endDate expiry, optional-auth group sync, spend transparency & SSE stream", async () => {
    const tag = Date.now();
    const O = makeClient();
    const C = makeClient();
    const PUB = makeClient();

    await login(O, `organiser-${tag}@test.hisab`);
    const cUser = await login(C, `contrib-${tag}@test.hisab`);
    await O("PATCH", "/me", { name: "Pratyush" });
    await C("PATCH", "/me", { name: "Prabhat" });

    // 1. Invalid timeline (endDate before startDate) is rejected
    const badDates = await O("POST", "/ledger/collections", {
      title: "Bad Dates",
      mode: "per_head",
      currency: "INR",
      perHeadAmount: 50000,
      startDate: "2027-05-10",
      deadline: "2027-05-01",
    });
    expect(badDates.status).toBe(400);
    expect(badDates.body.error).toBe("invalid_date_range");

    // 2. Create fixed ₹500 per-head collection with startDate, deadline, description
    const createCol = await O("POST", "/ledger/collections", {
      title: "Jijaji Birthday",
      description: "Cake, snacks and collective gift",
      mode: "per_head",
      currency: "INR",
      perHeadAmount: 50000,
      startDate: "2026-12-01",
      deadline: "2027-12-31",
    });
    expect(createCol.status).toBe(201);
    const colId = createCol.body.collection.id;
    const token = createCol.body.token;
    expect(createCol.body.expiresAt).toBe(Date.parse("2027-12-31T23:59:59.999Z"));

    // 3. Wrong amount on fixed per-head pot is rejected strictly
    const underpay = await PUB("POST", `/public/${token}/collection-pay`, {
      contributorName: "Guest",
      amount: 40000,
      method: "upi",
    });
    expect(underpay.status).toBe(400);
    expect(underpay.body.error).toBe("exact_per_head_required");

    // 4. Signed-in contributor pays 2x ₹500 = ₹1000 via optional-auth public route
    const authPay = await C("POST", `/public/${token}/collection-pay`, {
      contributorName: "Prabhat",
      amount: 100000,
      quantity: 2,
      method: "upi",
      reference: "UTR998877",
    });
    expect(authPay.status).toBe(201);
    expect(authPay.body.attachedToAccount).toBe(true);

    // 5. Organiser confirms contribution and logs a transparent spend (Cake ₹350)
    const confirmRes = await O("POST", `/ledger/collections/${colId}/contributions/${authPay.body.id}/confirm`);
    expect(confirmRes.status).toBe(200);

    const spendRes = await O("POST", `/ledger/collections/${colId}/contributions`, {
      contributorName: "Birthday Cake",
      amount: 35000,
      method: "upi",
      note: "Dark chocolate truffle 1kg",
      isSpend: true,
    });
    expect(spendRes.status).toBe(201);

    // 6. Contributor C sees collection with transparent spend + canManage: false even before group link
    const cList = await C("GET", "/ledger/collections");
    expect(cList.status).toBe(200);
    const cCol = cList.body.find((x: any) => x.id === colId);
    expect(cCol).toBeTruthy();
    expect(cCol.canManage).toBe(false);
    expect(cCol.viewerPaidMinor).toBe(100000);
    expect(cCol.spentMinor).toBe(35000);

    const pubView = await C("GET", `/public/${token}`);
    expect(pubView.status).toBe(200);
    expect(pubView.body.viewerLoggedIn).toBe(true);
    expect(pubView.body.viewerCanAccessCollection).toBe(true);
    expect(pubView.body.collectedMinor).toBe(100000);
    expect(pubView.body.spentMinor).toBe(35000);
    expect(pubView.body.remainingMinor).toBe(65000);
    expect(pubView.body.entries.some((e: any) => e.isSpend && e.contributorName === "Birthday Cake")).toBe(true);

    // 7. 1-tap Create Shared Group links collection & adds existing signed-in contributors
    const mkGroup = await O("POST", `/ledger/collections/${colId}/create-group`);
    expect(mkGroup.status).toBe(201);
    const linkedTripId = mkGroup.body.tripId;
    const cTrip = await C("GET", `/trips/${linkedTripId}`);
    expect(cTrip.status).toBe(200);
    expect(cTrip.body.members.some((m: any) => m.userId === cUser.id)).toBe(true);

    // 8. Real-time SSE stream endpoint rejects unauthenticated & accepts signed-in user
    const unauthSse = await app.request("/api/events/stream");
    expect(unauthSse.status).toBe(401);

    const D = makeClient();
    const demoAuth = await D("POST", "/auth/demo", {});
    const sseAbort = new AbortController();
    const sseRes = await app.request("/api/events/stream", {
      headers: { authorization: `Bearer ${demoAuth.body.token}` },
      signal: sseAbort.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    expect(new TextDecoder().decode(firstChunk.value)).toContain("event: ready");
    sseAbort.abort();

    // Long-poll /events/poll immediately replays recent queued sync events without streaming reset
    const pollRes = await O("GET", "/events/poll?since=0");
    expect(pollRes.status).toBe(200);
    expect(Array.isArray(pollRes.body.events)).toBe(true);
    expect(pollRes.body.events.length).toBeGreaterThanOrEqual(1);
    expect((await PUB("GET", "/events/poll")).status).toBe(401);

    // 9. Setting endDate to the past expires link and closes collection
    const expirePatch = await O("PATCH", `/ledger/collections/${colId}`, {
      startDate: "2019-12-01",
      deadline: "2020-01-01",
    });
    expect(expirePatch.status).toBe(200);
    const latePay = await PUB("POST", `/public/${token}/collection-pay`, {
      contributorName: "Late Friend",
      amount: 50000,
      method: "cash",
    });
    expect(latePay.status).toBe(400);
    expect(latePay.body.error).toBe("link_inactive");
  }, 30_000);

  it("supports P0/P1 collection redesign APIs: invitees, remind cap, pledge, surprise mode, soft-delete + undo, reopen, treasurer, duplicate & leftover settle", async () => {
    const tag = Date.now();
    const ORG = makeClient();
    const TREAS = makeClient();
    const CONTRIB = makeClient();
    const PUB = makeClient();

    await login(ORG, `col-org-${tag}@test.hisab`);
    const tresUser = await login(TREAS, `col-tres-${tag}@test.hisab`);
    const contribUser = await login(CONTRIB, `col-ctr-${tag}@test.hisab`);

    // 1. Create birthday pot with occasion, emoji, surprise mode, expected invitees
    const mk = await ORG("POST", "/ledger/collections", {
      title: "Priya Surprise Birthday",
      occasion: "birthday",
      surprise: true,
      mode: "per_head",
      currency: "INR",
      perHeadAmount: 50000,
      invitees: [
        { name: "Aman", phone: "9876543210" },
        { name: "Riya" },
      ],
    });
    expect(mk.status).toBe(201);
    const colId = mk.body.collection.id;
    const token = mk.body.token;
    expect(mk.body.collection.emoji).toBe("🎂");
    expect(mk.body.collection.invitees).toHaveLength(2);

    // 2. Surprise mode hides pot total & entries from public viewer while still allowing payment/pledge
    const pubSurprise = await PUB("GET", `/public/${token}`);
    expect(pubSurprise.status).toBe(200);
    expect(pubSurprise.body.surprise).toBe(true);
    expect(pubSurprise.body.collectedMinor).toBe(0);
    expect(pubSurprise.body.entries).toEqual([]);

    // 3. Contributor can pledge & then pay -> marks invitee status cleanly
    const pledgeRes = await PUB("POST", `/public/${token}/collection-pledge`, {
      name: "Riya",
      pledgeDate: "2027-12-20",
    });
    expect(pledgeRes.status).toBe(201);
    expect(pledgeRes.body.status).toBe("pledged");

    // 4. Organiser adds Co-organiser (Treasurer) who can add cash & log spend
    const addTres = await ORG("POST", `/ledger/collections/${colId}/members`, { userId: tresUser.id });
    expect(addTres.status).toBe(201);

    const cashAdd = await TREAS("POST", `/ledger/collections/${colId}/contributions`, {
      contributorName: "Aman",
      amount: 100000,
      method: "cash",
    });
    expect(cashAdd.status).toBe(201);

    const spendAdd = await TREAS("POST", `/ledger/collections/${colId}/contributions`, {
      contributorName: "Party Cake",
      amount: 40000,
      method: "upi",
      isSpend: true,
    });
    expect(spendAdd.status).toBe(201);

    // 5. Cursor-paginated tab items & remind cap (max 3 per invitee)
    const pendingTab = await ORG("GET", `/ledger/collections/${colId}/items?tab=pending`);
    expect(pendingTab.status).toBe(200);
    expect(pendingTab.body.items.some((i: any) => i.name === "Riya" && i.status === "pledged")).toBe(true);
    const riyaId = pendingTab.body.items.find((i: any) => i.name === "Riya").id;

    for (let r = 0; r < 3; r++) {
      const rem = await ORG("POST", `/ledger/collections/${colId}/remind`, {
        inviteeIds: [riyaId],
        tone: "funny",
        shareUrl: `https://hisabplanning.vercel.app/c/${token}`,
      });
      expect(rem.status).toBe(200);
      expect(rem.body.sentCount).toBe(1);
    }
    const rem4 = await ORG("POST", `/ledger/collections/${colId}/remind`, { inviteeIds: [riyaId] });
    expect(rem4.status).toBe(200);
    expect(rem4.body.sentCount).toBe(0);
    expect(rem4.body.skippedCapped).toBe(1);

    // 6. Edit contribution + Soft-delete entry + Undo restore
    expect(
      (await TREAS("PATCH", `/ledger/collections/${colId}/contributions/${spendAdd.body.id}`, { amount: 30000 })).status,
    ).toBe(200);
    expect(
      (await TREAS("DELETE", `/ledger/collections/${colId}/contributions/${spendAdd.body.id}`)).status,
    ).toBe(200);
    let afterDel = await ORG("GET", `/ledger/collections/${colId}`);
    expect(afterDel.body.spentMinor).toBe(0);

    expect(
      (await TREAS("POST", `/ledger/collections/${colId}/contributions/${spendAdd.body.id}/restore`)).status,
    ).toBe(200);
    afterDel = await ORG("GET", `/ledger/collections/${colId}`);
    expect(afterDel.body.spentMinor).toBe(30000);
    expect(afterDel.body.potMinor).toBe(70000);

    // 7. Duplicate pot clones settings + invitees, zero money
    const dupRes = await ORG("POST", `/ledger/collections/${colId}/duplicate`);
    expect(dupRes.status).toBe(201);
    const dupCol = await ORG("GET", `/ledger/collections/${dupRes.body.id}`);
    expect(dupCol.status).toBe(200);
    expect(dupCol.body.collectedMinor).toBe(0);
    expect(dupCol.body.invitees.length).toBe(2);

    // 8. Close + Reopen within 24h + Settle leftover refund_equal -> pot reaches ₹0
    const closeRes = await ORG("POST", `/ledger/collections/${colId}/close`);
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.reopenUntil).toBeGreaterThan(Date.now());
    expect((await ORG("POST", `/ledger/collections/${colId}/reopen`)).status).toBe(200);

    const settleRes = await ORG("POST", `/ledger/collections/${colId}/settle-leftover`, {
      strategy: "refund_equal",
    });
    expect(settleRes.status).toBe(200);
    const finalCol = await ORG("GET", `/ledger/collections/${colId}`);
    expect(finalCol.body.potMinor).toBe(0);
    expect(finalCol.body.status).toBe("closed");

    // 9. Soft-delete collection + Restore undo
    expect((await ORG("DELETE", `/ledger/collections/${colId}`)).status).toBe(200);
    expect((await ORG("GET", `/ledger/collections/${colId}`)).status).toBe(404);
    expect((await ORG("POST", `/ledger/collections/${colId}/restore`)).status).toBe(200);
    const restoredCol = await ORG("GET", `/ledger/collections/${colId}`);
    expect(restoredCol.status).toBe(200);
    expect(restoredCol.body.publicTokenUrl).toBe(`/c/${token}`);

    // 10. Repeated share-link calls reuse the canonical active token without duplicates,
    //     rotate: true replaces it atomically, and public-links cleanup leaves zero dupes.
    const sh1 = await ORG("POST", `/ledger/collections/${colId}/share-link`);
    const sh2 = await ORG("POST", `/ledger/collections/${colId}/share-link`);
    expect(sh1.status).toBe(201);
    expect(sh2.status).toBe(201);
    expect(sh1.body.token).toBe(token);
    expect(sh2.body.token).toBe(token);

    let orgLinks = await ORG("GET", "/ledger/public-links");
    expect(orgLinks.status).toBe(200);
    const activeForCol = orgLinks.body.filter(
      (lnk: any) => lnk.kind === "collection" && lnk.targetId === colId && !lnk.revokedAt,
    );
    expect(activeForCol).toHaveLength(1);
    expect(activeForCol[0].shareUrl).toBe(`/c/${token}`);

    const rotated = await ORG("POST", `/ledger/collections/${colId}/share-link`, { rotate: true });
    expect(rotated.status).toBe(201);
    expect(rotated.body.token).not.toBe(token);
    orgLinks = await ORG("GET", "/ledger/public-links");
    const activeAfterRotate = orgLinks.body.filter(
      (lnk: any) => lnk.kind === "collection" && lnk.targetId === colId && !lnk.revokedAt,
    );
    expect(activeAfterRotate).toHaveLength(1);
    expect(activeAfterRotate[0].shareUrl).toBe(`/c/${rotated.body.token}`);

    const cleanRes = await ORG("POST", "/ledger/public-links/cleanup", {});
    expect(cleanRes.status).toBe(200);
    expect(cleanRes.body.revokedCount).toBe(0);
    expect(contribUser.id).toBeTruthy();
  }, 30_000);

  it("supports upgraded /people/:id summary, breakdown invariant, settle modes, nudge 3/7d cap, baari, activity undo, statements & delete guard", async () => {
    const tag = Date.now();
    const U1 = makeClient();
    const U2 = makeClient();
    const u1 = await login(U1, `p1-${tag}@test.hisab`);
    const u2Email = `p2-${tag}@test.hisab`;
    const u2 = await login(U2, u2Email);
    await U1("PATCH", "/me", { name: "Pratyush" });
    await U2("PATCH", "/me", { name: "Chanda Singh", upiId: "chanda@okaxis" });

    // Create 2 shared trips + 1 confirmed Udhaar + 1 Chai Tab
    const g1 = await U1("POST", "/trips", { name: "Nikhil Bhaiya Wedding", currency: "INR", type: "trip" });
    const g2 = await U1("POST", "/trips", { name: "Goa Weekend", currency: "INR", type: "trip" });
    expect(g1.status).toBe(201);
    expect(g2.status).toBe(201);
    const j1 = await U1("POST", `/trips/${g1.body.id}/members`, { name: "Chanda Singh", email: u2Email });
    const j2 = await U1("POST", `/trips/${g2.body.id}/members`, { name: "Chanda Singh", email: u2Email });
    expect(j1.status).toBe(201);
    expect(j2.status).toBe(201);

    const g1Detail = await U1("GET", `/trips/${g1.body.id}`);
    const u1M1 = g1Detail.body.members.find((m: any) => m.userId === u1.id).id;
    const u2M1 = g1Detail.body.members.find((m: any) => m.userId === u2.id).id;
    const g2Detail = await U1("GET", `/trips/${g2.body.id}`);
    const u1M2 = g2Detail.body.members.find((m: any) => m.userId === u1.id).id;
    const u2M2 = g2Detail.body.members.find((m: any) => m.userId === u2.id).id;

    // U1 pays ₹1000 in g1 (+₹500 owed by U2); U2 pays ₹400 in g2 (-₹200 owed by U1)
    const exp1 = await U1("POST", `/trips/${g1.body.id}/expenses`, {
      description: "MetroFuel Junction",
      category: "fuel",
      currency: "INR",
      amount: 100000,
      date: "2026-12-02",
      splitMode: "equal",
      shares: [
        { memberId: u1M1, paid: 100000, owed: 50000 },
        { memberId: u2M1, paid: 0, owed: 50000 },
      ],
    });
    expect(exp1.status).toBe(201);
    const exp2 = await U2("POST", `/trips/${g2.body.id}/expenses`, {
      description: "Dinner",
      category: "food",
      currency: "INR",
      amount: 40000,
      date: "2026-12-02",
      splitMode: "equal",
      shares: [
        { memberId: u2M2, paid: 40000, owed: 20000 },
        { memberId: u1M2, paid: 0, owed: 20000 },
      ],
    });
    expect(exp2.status).toBe(201);

    // Confirmed Udhaar ₹200
    const loanRes = await U1("POST", "/ledger/loans", {
      direction: "lent",
      counterpartyUserId: u2.id,
      counterpartyName: "Chanda Singh",
      currency: "INR",
      principal: 20000,
      note: "Cab fare",
      date: "2026-12-01",
      dueDate: "2026-12-10",
    });
    expect(loanRes.status).toBe(201);
    await U2("POST", `/ledger/loans/${loanRes.body.id}/confirm`);

    // Chai tab ₹40
    await U1("POST", "/ledger/quick-tab", {
      direction: "they_owe",
      counterpartyUserId: u2.id,
      counterpartyName: "Chanda Singh",
      currency: "INR",
      amount: 4000,
      tag: "chai",
    });

    const fKey = encodeURIComponent(`u:${u2.id}`);
    const sumRes = await U1("GET", `/people/${fKey}/summary`);
    expect(sumRes.status).toBe(200);
    // +50000 - 20000 + 20000 + 4000 = +54000 minor (₹540)
    expect(sumRes.body.primaryAmountMinor).toBe(54000);
    expect(sumRes.body.direction).toBe("owed");
    expect(sumRes.body.baari).toBeTruthy();

    const bdRes = await U1("GET", `/people/${fKey}/breakdown`);
    expect(bdRes.status).toBe(200);
    const bdSum = bdRes.body.reduce((s: number, it: any) => s + it.amountMinor, 0);
    expect(bdSum).toBe(sumRes.body.primaryAmountMinor);

    const actRes = await U1("GET", `/people/${fKey}/activity?limit=25`);
    expect(actRes.status).toBe(200);
    expect(actRes.body.items.length).toBeGreaterThanOrEqual(4);

    // Nudge cap: 3 allowed, 4th blocked with 429; schedule allowed
    for (let i = 0; i < 3; i += 1) {
      const nd = await U1("POST", `/people/${fKey}/nudge`, { tone: "friendly", lang: "en", channel: "whatsapp" });
      expect(nd.status).toBe(201);
      expect(nd.body.whatsappUrl).toContain("wa.me");
      expect(nd.body.smsUrl).toContain("sms:");
    }
    const ndBlocked = await U1("POST", `/people/${fKey}/nudge`, { tone: "formal", lang: "en", channel: "copy" });
    expect(ndBlocked.status).toBe(429);
    const ndSched = await U1("POST", `/people/${fKey}/nudge`, { tone: "friendly", lang: "en", channel: "schedule", autoEveryDays: 3 });
    expect(ndSched.status).toBe(201);
    expect(ndSched.body.scheduled).toBe(true);

    // Pin, mute, note, baari dismiss + remove guard when outstanding != 0
    expect((await U1("PATCH", `/people/${fKey}`, { pinned: true, muted: true, note: "Prefers UPI" })).status).toBe(200);
    const delBlocked = await U1("DELETE", `/people/${fKey}`);
    expect(delBlocked.status).toBe(400);
    expect(delBlocked.body.error).toBe("outstanding_balance");

    // Partial overpayment rejected; valid partial settle idempotent
    const badPart = await U1("POST", `/people/${fKey}/settle`, {
      mode: "partial",
      currency: "INR",
      amountMinor: 999999,
      method: "upi",
    });
    expect(badPart.status).toBe(400);
    expect(badPart.body.error).toBe("overpayment_not_allowed");

    const idemKey = `partial_${tag}`;
    const p1 = await U1("POST", `/people/${fKey}/settle`, {
      mode: "partial",
      currency: "INR",
      amountMinor: 10000,
      method: "upi",
      idempotencyKey: idemKey,
    });
    const p2 = await U1("POST", `/people/${fKey}/settle`, {
      mode: "partial",
      currency: "INR",
      amountMinor: 10000,
      method: "upi",
      idempotencyKey: idemKey,
    });
    expect(p1.status).toBe(201);
    expect(p2.body.settlementIds).toEqual(p1.body.settlementIds);

    // Statement CSV & PDF
    const csvRes = await U1("GET", `/people/${fKey}/statement?format=csv`);
    expect(csvRes.status).toBe(200);
    const pdfRes = await U1("GET", `/people/${fKey}/statement?format=pdf`);
    expect(pdfRes.status).toBe(200);

    // Net-all settles remaining balance to 0 -> DELETE /people/:id succeeds
    const netAll = await U1("POST", `/people/${fKey}/settle`, {
      mode: "net_all",
      currency: "INR",
      method: "upi",
      idempotencyKey: `netall_${tag}`,
    });
    expect(netAll.status).toBe(201);
    const sumAfter = await U1("GET", `/people/${fKey}/summary`);
    expect(sumAfter.status).toBe(200);
    expect(sumAfter.body.direction).toBe("settled");
    expect((await U1("DELETE", `/people/${fKey}`)).status).toBe(200);
  }, 30_000);

  it("Quick Tab (Final Spec) end-to-end: Examples A-D, preview, idempotency, security, edit, undo guard, dispute & suggestions", async () => {
    const tag = `${Date.now()}_qt`;
    const U1 = makeClient();
    const U2 = makeClient();
    const S1 = makeClient();
    const D1 = makeClient();
    const A1 = makeClient();
    const u1 = await login(U1, `qt1_${tag}@test.hisab`);
    const u2 = await login(U2, `qt2_${tag}@test.hisab`);
    const stranger = await login(S1, `qt_stranger_${tag}@test.hisab`);
    const dhruv = await login(D1, `qt_dhruv_${tag}@test.hisab`);
    const anmol = await login(A1, `qt_anmol_${tag}@test.hisab`);
    await U1("PATCH", "/me", { name: "Pratyush" });
    await U2("PATCH", "/me", { name: "Chanda Singh" });
    await D1("PATCH", "/me", { name: "Dhruv" });
    await A1("PATCH", "/me", { name: "Anmol" });

    // Add Chanda, Dhruv, Anmol as Pratyush's contacts; keep Stranger unlinked
    await U1("POST", "/ledger/contacts", { name: "Chanda Singh", email: `qt2_${tag}@test.hisab` });
    await U1("POST", "/ledger/contacts", { name: "Dhruv", email: `qt_dhruv_${tag}@test.hisab` });
    await U1("POST", "/ledger/contacts", { name: "Anmol", email: `qt_anmol_${tag}@test.hisab` });

    const chandaKey = `u:${u2.id}`;
    const dhruvKey = `u:${dhruv.id}`;
    const anmolKey = `u:${anmol.id}`;

    // Tampered / invalid requests rejected
    expect(
      (await U1("POST", "/quick-tabs", {
        direction: "i_paid",
        category: "chai",
        currency: "INR",
        entries: [{ friendId: chandaKey, amount_minor: 0 }],
      })).status,
    ).toBe(400);
    expect(
      (await U1("POST", "/quick-tabs", {
        direction: "i_paid",
        category: "chai",
        currency: "INR",
        entries: [{ friendId: `u:${stranger.id}`, amount_minor: 2000 }],
      })).status,
    ).toBe(403);
    expect(
      (await U1("POST", "/quick-tabs", {
        direction: "i_paid",
        category: "chai",
        currency: "INR",
        entries: Array.from({ length: 11 }, () => ({ friendId: chandaKey, amount_minor: 100 })),
      })).status,
    ).toBe(400);

    // Preview does not mutate balance
    const prevRes = await U1("POST", "/quick-tabs/preview", {
      direction: "i_paid",
      category: "chai",
      currency: "INR",
      entries: [{ friendId: chandaKey, amount_minor: 2000 }],
    });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.friends[0].resultingNetMinor).toBe(2000);

    // Example A: ₹20 chai i_paid + idempotent replay
    const idemA = `qt_idem_a_${tag}`;
    const tabA1 = await U1("POST", "/quick-tabs", {
      direction: "i_paid",
      category: "chai",
      currency: "INR",
      entries: [{ friendId: chandaKey, amount_minor: 2000 }],
      idempotencyKey: idemA,
    });
    const tabA2 = await U1("POST", "/quick-tabs", {
      direction: "i_paid",
      category: "chai",
      currency: "INR",
      entries: [{ friendId: chandaKey, amount_minor: 2000 }],
      idempotencyKey: idemA,
    });
    expect(tabA1.status).toBe(201);
    expect(tabA2.body.tab.id).toBe(tabA1.body.tab.id);
    expect(tabA1.body.friendNets[0].resultingNetMinor).toBe(2000);

    // Example B & C: -₹40 auto, +₹50 snacks -> net ₹30; count 3, they owe ₹70 (7000), you owe ₹40 (4000), net ₹30 (3000)
    const tabB = await U1("POST", "/quick-tabs", {
      direction: "they_paid",
      category: "auto",
      currency: "INR",
      entries: [{ friendId: chandaKey, amount_minor: 4000 }],
    });
    expect(tabB.status).toBe(201);
    expect(tabB.body.friendNets[0].resultingNetMinor).toBe(-2000);

    const tabC = await U1("POST", "/quick-tabs", {
      direction: "i_paid",
      category: "snacks",
      currency: "INR",
      entries: [{ friendId: chandaKey, amount_minor: 5000 }],
    });
    expect(tabC.status).toBe(201);
    expect(tabC.body.friendNets[0].resultingNetMinor).toBe(3000);

    const chandaSum = await U1("GET", `/people/${encodeURIComponent(chandaKey)}/summary`);
    expect(chandaSum.status).toBe(200);
    expect(chandaSum.body.primaryAmountMinor).toBe(3000);
    expect(chandaSum.body.quickTabStats).toMatchObject({
      count: 3,
      theyOweMinor: 7000,
      youOweMinor: 4000,
      netMinor: 3000,
    });

    // Chanda (counterparty) can see Quick Tab and dispute within 48h without blocking balance
    const chandaList = await U2("GET", `/quick-tabs?friendId=${encodeURIComponent(`u:${u1.id}`)}`);
    expect(chandaList.status).toBe(200);
    const targetEntry = tabC.body.tab.entries[0];
    expect(chandaList.body.items.some((t: any) => t.id === tabC.body.tab.id)).toBe(true);
    const dispRes = await U2("POST", `/quick-tabs/${tabC.body.tab.id}/entries/${targetEntry.id}/dispute`, {
      reason: "Wasn't there",
    });
    expect(dispRes.status).toBe(200);
    expect(dispRes.body.disputeStatus).toBe("disputed");
    const chandaSumAfterDispute = await U1("GET", `/people/${encodeURIComponent(chandaKey)}/summary`);
    expect(chandaSumAfterDispute.body.primaryAmountMinor).toBe(3000);

    // Example D: multi-friend + inline newFriend (Sunny 20, Dhruv 120, Anmol 20)
    const tabD = await U1("POST", "/quick-tabs", {
      direction: "i_paid",
      category: "food",
      currency: "INR",
      entries: [
        { newFriend: { name: "Sunny", phone: "+919876543210" }, amount_minor: 2000 },
        { friendId: dhruvKey, amount_minor: 12000 },
        { friendId: anmolKey, amount_minor: 2000 },
      ],
    });
    expect(tabD.status).toBe(201);
    expect(tabD.body.tab.totalMinor).toBe(16000);
    expect(tabD.body.friendNets).toHaveLength(3);

    // PATCH rewrites direction & amount atomically
    const sunnyFriendId = tabD.body.tab.entries.find((e: any) => e.friendName === "Sunny").friendId;
    const patchRes = await U1("PATCH", `/quick-tabs/${tabB.body.tab.id}`, {
      direction: "i_paid",
      entries: [{ friendId: chandaKey, amount_minor: 1000 }],
    });
    expect(patchRes.status).toBe(200);
    // Previously +20 -40 +50 = +30. Replacing -40 with +10 makes net +20 +10 +50 = +80 (8000)
    const afterPatchSum = await U1("GET", `/people/${encodeURIComponent(chandaKey)}/summary`);
    expect(afterPatchSum.body.primaryAmountMinor).toBe(8000);

    // Delete + Restore works, then Settle-in-between blocks Restore
    const delC = await U1("DELETE", `/quick-tabs/${tabC.body.tab.id}`);
    expect(delC.status).toBe(200);
    expect((await U1("GET", `/people/${encodeURIComponent(chandaKey)}/summary`)).body.primaryAmountMinor).toBe(3000);
    expect((await U1("POST", `/quick-tabs/${tabC.body.tab.id}/restore`)).status).toBe(200);
    expect((await U1("GET", `/people/${encodeURIComponent(chandaKey)}/summary`)).body.primaryAmountMinor).toBe(8000);

    // Delete tabC, settle Chanda completely, then attempt restore -> 409 restore_blocked_after_settle
    expect((await U1("DELETE", `/quick-tabs/${tabC.body.tab.id}`)).status).toBe(200);
    expect(
      (await U1("POST", `/people/${encodeURIComponent(chandaKey)}/settle`, {
        mode: "net_all",
        currency: "INR",
        method: "upi",
      })).status,
    ).toBe(201);
    const blockedRestore = await U1("POST", `/quick-tabs/${tabC.body.tab.id}/restore`);
    expect(blockedRestore.status).toBe(409);
    expect(blockedRestore.body.error).toBe("restore_blocked_after_settle");

    // Create 2 more 3-friend tabs & 3 more Sunny tabs to verify groupPrompt + settlePrompt + monthlyRecap
    for (let i = 0; i < 4; i += 1) {
      await U1("POST", "/quick-tabs", {
        direction: "i_paid",
        category: "chai",
        currency: "INR",
        entries: [{ friendId: sunnyFriendId, amount_minor: 2000 }],
      });
    }
    for (let i = 0; i < 2; i += 1) {
      await U1("POST", "/quick-tabs", {
        direction: "i_paid",
        category: "chai",
        currency: "INR",
        entries: [
          { friendId: sunnyFriendId, amount_minor: 2000 },
          { friendId: dhruvKey, amount_minor: 2000 },
          { friendId: anmolKey, amount_minor: 2000 },
        ],
      });
    }
    const sugRes = await U1("GET", `/quick-tabs/suggestions?friendId=${encodeURIComponent(sunnyFriendId)}&category=chai`);
    expect(sugRes.status).toBe(200);
    expect(sugRes.body.smartAmountsMinor[0]).toBe(2000);
    expect(sugRes.body.repeatLast).toBeTruthy();
    expect(sugRes.body.monthlyRecap.topCategoryTotalMinor).toBeGreaterThan(0);
    expect(sugRes.body.settlePrompt.friendId).toBe(sunnyFriendId);
    expect(sugRes.body.settlePrompt.count30d).toBeGreaterThanOrEqual(5);
    expect(sugRes.body.groupPrompt.friendIds.length).toBeGreaterThanOrEqual(3);
    expect(sugRes.body.groupPrompt.coCount30d).toBeGreaterThanOrEqual(3);
  }, 30_000);
});
