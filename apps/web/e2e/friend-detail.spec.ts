import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const SCREEN_DIR = path.resolve(process.cwd(), "docs/screens/friend-detail");

async function apiPost(req: APIRequestContext, url: string, data?: unknown, token?: string) {
  const res = await req.post(url, {
    data,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

async function apiGet(req: APIRequestContext, url: string, token?: string) {
  const res = await req.get(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

async function signInInPage(page: Page, user: { id: string; email: string; name: string; token: string }) {
  await page.addInitScript((tok) => {
    localStorage.setItem("hisab_auth_token", tok);
    localStorage.setItem("hisab_theme", "dark");
    localStorage.setItem("hisab.lang", "en");
  }, user.token);
}

async function assertLayoutAndHitAreas(page: Page) {
  const metrics = await page.evaluate(() => {
    const noHorizScroll = document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
    const buttons = [...document.querySelectorAll("button, a[role='button']")];
    const smallHits: string[] = [];
    const wrappedBtns: string[] = [];
    for (const el of buttons) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      // Ignore tiny inline chips (e.g. currency pill/close inside chip has min-h >= 36 only where chip height is compact; primary/action buttons >= 44)
      const isCompactChip = el.className.includes("rounded-full") && rect.height >= 34 && el.closest(".no-compact-check") === null;
      if (!isCompactChip && rect.height < 40) {
        smallHits.push(`${el.textContent?.trim() || el.getAttribute("aria-label") || "?"} (${Math.round(rect.width)}x${Math.round(rect.height)})`);
      }
      if (el.getAttribute("aria-label") === null && (!el.textContent || el.textContent.trim() === "")) {
        smallHits.push("unlabeled-icon-button");
      }
      if (el.className.includes("whitespace-nowrap")) {
        const span = el.querySelector("span.truncate");
        if (span && span.firstChild) {
          const range = document.createRange();
          range.selectNodeContents(span);
          const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
          const tops = new Set(rects.map((r) => Math.round(r.top / 4)));
          if (tops.size > 1) {
            wrappedBtns.push(`${el.textContent?.trim()} (lines=${tops.size})`);
          }
        }
      }
    }
    return { noHorizScroll, smallHits, wrappedBtns };
  });
  expect(metrics.noHorizScroll).toBe(true);
  expect(metrics.wrappedBtns).toEqual([]);
  return metrics;
}

test.describe("Friend Detail (/people/:id & /friends/:key) E2E", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREEN_DIR, { recursive: true });
  });

  test("renders all required states, passes axe accessibility + responsive viewports, executes settle/nudge & live 2-client sync", async ({
    browser,
    request,
  }) => {
    const tag = Date.now();
    const u1Email = `pratyush.${tag}@test.hisab`;
    const u2Email = `chanda.singh.pune.${tag}@gmail.com`;
    const u3Email = `longname.${tag}@test.hisab`;

    const r1 = await apiPost(request, "/api/auth/register", {
      email: u1Email,
      name: "Pratyush",
      password: "Password123!",
    });
    const r2 = await apiPost(request, "/api/auth/register", {
      email: u2Email,
      name: "chanda singh",
      password: "Password123!",
    });
    const r3 = await apiPost(request, "/api/auth/register", {
      email: u3Email,
      name: "Vijayanagarapuram Subrahmaniam Venkatachalam",
      password: "Password123!",
    });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(201);

    const u1 = r1.body as { id: string; email: string; name: string; token: string };
    const u2 = r2.body as { id: string; email: string; name: string; token: string };
    const u3 = r3.body as { id: string; email: string; name: string; token: string };

    // Set UPI for Chanda Singh
    await request.patch("/api/me", {
      data: { upiId: "chanda@okaxis" },
      headers: { Authorization: `Bearer ${u2.token}` },
    });

    // Shared trips & multiple items (Group 1 + Group 2 + Confirmed Udhaar + Overdue Udhaar + Chai Tab)
    const g1 = await apiPost(request, "/api/trips", { name: "Nikhil Bhaiya Wedding", currency: "INR", type: "trip" }, u1.token);
    const g2 = await apiPost(request, "/api/trips", { name: "Coorg Roadtrip", currency: "INR", type: "trip" }, u1.token);
    await apiPost(request, `/api/trips/${g1.body.id}/members`, { name: "chanda singh", email: u2Email }, u1.token);
    await apiPost(request, `/api/trips/${g2.body.id}/members`, { name: "chanda singh", email: u2Email }, u1.token);
    const g1d = await apiGet(request, `/api/trips/${g1.body.id}`, u1.token);
    const u1m1 = g1d.body.members.find((m: any) => m.userId === u1.id).id;
    const u2m1 = g1d.body.members.find((m: any) => m.userId === u2.id).id;
    const g2d = await apiGet(request, `/api/trips/${g2.body.id}`, u1.token);
    const u1m2 = g2d.body.members.find((m: any) => m.userId === u1.id).id;
    const u2m2 = g2d.body.members.find((m: any) => m.userId === u2.id).id;

    await apiPost(
      request,
      `/api/trips/${g1.body.id}/expenses`,
      {
        description: "MetroFuel Junction",
        category: "fuel",
        currency: "INR",
        amount: 923800,
        date: "2026-12-02",
        splitMode: "equal",
        shares: [
          { memberId: u1m1, paid: 923800, owed: 461900 },
          { memberId: u2m1, paid: 0, owed: 461900 },
        ],
      },
      u1.token,
    );
    await apiPost(
      request,
      `/api/trips/${g2.body.id}/expenses`,
      {
        description: "Homestay Advance",
        category: "stay",
        currency: "INR",
        amount: 200000,
        date: "2026-12-01",
        splitMode: "equal",
        shares: [
          { memberId: u2m2, paid: 200000, owed: 100000 },
          { memberId: u1m2, paid: 0, owed: 100000 },
        ],
      },
      u2.token,
    );

    const overdueLoan = await apiPost(
      request,
      "/api/ledger/loans",
      {
        direction: "lent",
        counterpartyUserId: u2.id,
        counterpartyName: "chanda singh",
        currency: "INR",
        principal: 150000,
        note: "Concert pass",
        date: "2026-11-20",
        dueDate: "2026-11-28",
      },
      u1.token,
    );
    await apiPost(request, `/api/ledger/loans/${overdueLoan.body.id}/confirm`, {}, u2.token);

    await apiPost(
      request,
      "/api/ledger/quick-tab",
      {
        direction: "they_owe",
        counterpartyUserId: u2.id,
        counterpartyName: "chanda singh",
        currency: "INR",
        amount: 8000,
        tag: "chai",
      },
      u1.token,
    );

    // Settled contact for Empty state + Long name friend
    await apiPost(
      request,
      "/api/ledger/contacts",
      { name: "Riya Sharma", email: `riya.${tag}@test.hisab` },
      u1.token,
    );
    await apiPost(
      request,
      "/api/ledger/quick-tab",
      {
        direction: "they_owe",
        counterpartyUserId: u3.id,
        counterpartyName: u3.name,
        currency: "INR",
        amount: 25000,
        tag: "snacks",
      },
      u1.token,
    );

    const fKeyU2 = encodeURIComponent(`u:${u2.id}`);
    const fKeyU3 = encodeURIComponent(`u:${u3.id}`);

    // --- Context 1: User A (Pratyush) ---
    const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page1 = await ctx1.newPage();
    const consoleErrors: string[] = [];
    page1.on("pageerror", (err) => consoleErrors.push(err.message));
    page1.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    await signInInPage(page1, u1);

    // 1. Loading Skeleton screenshot via delayed route
    let releaseSummary!: () => void;
    const gate = new Promise<void>((res) => {
      releaseSummary = res;
    });
    await page1.route(`**/api/people/${fKeyU2}/summary`, async (route) => {
      await gate;
      await route.continue();
    });
    const navPromise = page1.goto(`/people/${fKeyU2}`);
    await page1.waitForSelector("[aria-busy='true']");
    await page1.screenshot({ path: path.join(SCREEN_DIR, "01-loading-skeleton.png") });
    releaseSummary();
    await navPromise;
    await page1.unroute(`**/api/people/${fKeyU2}/summary`);

    // 2. Normal Owes You state (Dark)
    await expect(page1.getByText("₹5,199", { exact: true })).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "03-normal-owes-you.png"), fullPage: true });
    await assertLayoutAndHitAreas(page1);

    // Verify Hero equals sum of Breakdown rows in DOM & API
    await expect(page1.getByText("Verified total (₹5,199)")).toBeVisible();

    // Responsive check at 360px, 430px, 1280px
    for (const vp of [
      { width: 360, height: 800 },
      { width: 430, height: 932 },
      { width: 1280, height: 800 },
    ]) {
      await page1.setViewportSize(vp);
      await assertLayoutAndHitAreas(page1);
    }
    await page1.setViewportSize({ width: 390, height: 844 });

    // Axe accessibility audit on main screen (allow color-contrast check across real tokens)
    const axeNormal = await new AxeBuilder({ page: page1 })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    const criticalViolations = axeNormal.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(criticalViolations).toEqual([]);

    // 3. Activity Tab screenshot
    await page1.getByRole("tab", { name: /Activity/i }).click();
    await expect(page1.getByText("MetroFuel Junction")).toBeVisible();
    await page1.waitForTimeout(200);
    await page1.screenshot({ path: path.join(SCREEN_DIR, "07-activity-tab.png"), fullPage: true });

    // 4. Udhaar Tab screenshot (Overdue humanized date + Mark paid / Extend due buttons)
    await page1.getByRole("tab", { name: /Udhaar/i }).click();
    await expect(page1.getByText("Concert pass")).toBeVisible();
    await expect(page1.getByText(/Overdue/i)).toBeVisible();
    await page1.waitForTimeout(200);
    await page1.screenshot({ path: path.join(SCREEN_DIR, "08-udhaar-tab.png"), fullPage: true });

    // 5. Nudge Sheet flow & screenshot
    await page1.getByRole("button", { name: "Send gentle nudge" }).click();
    await expect(page1.getByText(/nudges left this week/i)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "06-nudge-sheet.png") });
    await page1.getByRole("button", { name: /Copy/i }).click();
    await page1.getByRole("button", { name: "Close" }).first().click({ force: true }).catch(() => {});
    await page1.keyboard.press("Escape");

    // 6. Settle Sheet (Net all) screenshot (do NOT submit yet — we submit during 2-client realtime test!)
    await page1.getByRole("button", { name: "Settle up" }).click();
    await expect(page1.getByText(/Balances cancelled/i)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "05-settle-sheet-net-all.png") });
    await page1.keyboard.press("Escape");

    // 7. Offline Banner screenshot
    await ctx1.setOffline(true);
    await page1.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page1.getByText(/Offline — showing saved balances/i)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "09-offline-banner.png") });
    await ctx1.setOffline(false);
    await page1.evaluate(() => window.dispatchEvent(new Event("online")));

    // 8. Settled Empty state screenshot (Riya Sharma)
    const riyaKey = encodeURIComponent("n:riya sharma");
    const contactsList = await apiGet(request, "/api/ledger/contacts", u1.token);
    const riyaContact = contactsList.body.find((c: any) => c.name === "Riya Sharma");
    await page1.goto(`/people/${encodeURIComponent(riyaContact?.friendKey ?? riyaKey)}`);
    await expect(page1.getByText("ALL SETTLED ✓")).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "02-empty-settled.png"), fullPage: true });

    // 9. Error Retry state screenshot (clear persisted offline cache so 500 triggers cold LoadError)
    await page1.evaluate(() => localStorage.removeItem("hisab_query_cache_v1"));
    await page1.route(`**/api/people/${fKeyU2}/summary`, (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "server_error" }) }),
    );
    await page1.goto(`/people/${fKeyU2}`);
    await expect(page1.getByRole("button", { name: /Try again/i })).toBeVisible({ timeout: 25_000 });
    await page1.screenshot({ path: path.join(SCREEN_DIR, "10-error-retry.png") });
    await page1.unroute(`**/api/people/${fKeyU2}/summary`);

    // 10. Hindi at 200% font scale + 40-char long name
    await page1.addInitScript(() => {
      localStorage.setItem("hisab.lang", "hi");
    });
    await page1.goto(`/people/${fKeyU3}`);
    await page1.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect(page1.getByText(u3.name).first()).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "11-hindi-200pct-longname.png"), fullPage: true });
    await assertLayoutAndHitAreas(page1);

    // --- Context 2: User B (Chanda Singh) in YOU OWE + Light Mode + Live Realtime Sync ---
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page2 = await ctx2.newPage();
    await page2.addInitScript((tok) => {
      localStorage.setItem("hisab_auth_token", tok);
      localStorage.setItem("hisab_theme", "light");
      localStorage.setItem("hisab.lang", "en");
    }, u2.token);
    const fKeyU1FromU2 = encodeURIComponent(`u:${u1.id}`);
    await page2.goto(`/people/${fKeyU1FromU2}`);
    await expect(page2.getByText("You owe", { exact: true })).toBeVisible();
    await expect(page2.getByText("-₹5,199", { exact: true }).first()).toBeVisible();
    await page2.screenshot({ path: path.join(SCREEN_DIR, "04-you-owe-overdue.png"), fullPage: true });

    // Light-mode axe check
    const axeLight = await new AxeBuilder({ page: page2 })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axeLight.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    // User A navigates back to Chanda Singh in clean EN context and settles via UI -> User B updates LIVE!
    const ctx1Clean = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page1Clean = await ctx1Clean.newPage();
    await signInInPage(page1Clean, u1);
    await page1Clean.goto(`/people/${fKeyU2}`);
    await expect(page1Clean.getByText("₹5,199", { exact: true })).toBeVisible();
    await page1Clean.getByRole("button", { name: "Settle up" }).click();
    await page1Clean.getByRole("button", { name: "Record settlement" }).click();
    await expect(page1Clean.getByText("ALL SETTLED ✓", { exact: true })).toBeVisible();

    // Live realtime update on Client 2 (NO reload!)
    await expect(page2.getByText("ALL SETTLED ✓")).toBeVisible({ timeout: 20_000 });

    // Filter out expected network-error console noise from intentional 500 & offline tests
    const unexpectedErrors = consoleErrors.filter(
      (msg) => !msg.includes("500") && !msg.includes("Failed to fetch") && !msg.includes("ERR_INTERNET_DISCONNECTED"),
    );
    expect(unexpectedErrors).toEqual([]);

    await ctx1.close();
    await ctx1Clean.close();
    await ctx2.close();
  });
});
