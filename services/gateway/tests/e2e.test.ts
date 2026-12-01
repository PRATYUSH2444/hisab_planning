import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app";

const app = createGatewayApp();

function makeClient() {
  let cookie = "";
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(`http://localhost:3000/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        Origin: "http://localhost:3000",
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0]!;
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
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

    // Soft delete + 1-tap Revert
    expect((await A("DELETE", `/expenses/${exp.body.id}`)).status).toBe(200);
    const act = await A("GET", "/activity");
    const delItem = act.body.find((i: any) => i.type === "expense_deleted");
    expect(delItem.canRevert).toBe(true);
    expect((await A("POST", `/activity/${delItem.id}/revert`)).status).toBe(200);
    const afterRevert = await A("GET", `/trips/${tid}`);
    expect(afterRevert.body.expenses.length).toBe(1);
  }, 15_000);
});
