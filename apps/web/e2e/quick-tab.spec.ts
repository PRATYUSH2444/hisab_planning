import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const SCREEN_DIR = path.resolve(process.cwd(), "docs/screens/quick-tab");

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

async function signInInPage(page: Page, token: string, theme: "dark" | "light" = "dark", lang: "en" | "hi" = "en") {
  await page.addInitScript(
    ({ tok, th, lg }) => {
      localStorage.setItem("hisab_auth_token", tok);
      localStorage.setItem("hisab_theme", th);
      localStorage.setItem("hisab.lang", lg);
    },
    { tok: token, th: theme, lg: lang },
  );
}

async function assertSheetLayoutAndHitAreas(page: Page) {
  const metrics = await page.evaluate(() => {
    const noHorizScroll = document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
    const dialog = document.querySelector("[role='dialog']");
    const scope = dialog ?? document.body;
    const buttons = [...scope.querySelectorAll("button, a[role='button']")];
    const smallHits: string[] = [];
    const wrappedBtns: string[] = [];
    for (const el of buttons) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.height < 42) {
        smallHits.push(`${el.textContent?.trim() || el.getAttribute("aria-label") || "?"} (${Math.round(rect.width)}x${Math.round(rect.height)})`);
      }
      if (el.getAttribute("aria-label") === null && (!el.textContent || el.textContent.trim() === "")) {
        smallHits.push("unlabeled-icon-button");
      }
      if (el.className.includes("whitespace-nowrap")) {
        const span = el.querySelector("span.truncate, span:not([aria-hidden='true'])");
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
  expect(metrics.smallHits).toEqual([]);
  expect(metrics.wrappedBtns).toEqual([]);
}

test.describe("Quick Tab (Final Spec) E2E", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREEN_DIR, { recursive: true });
  });

  test("covers all flows: single-friend <=4 taps, Examples A-D, repeat, undo, remind (WhatsApp), dispute, 2-client sync, offline queue/replay & a11y", async ({
    browser,
    request,
  }) => {
    const tag = `${Date.now()}_qtpw`;
    const u1Res = await apiPost(request, "/api/auth/register", {
      email: `qt_p1_${tag}@test.hisab`,
      name: "Pratyush",
      password: "Password123!",
    });
    const u2Res = await apiPost(request, "/api/auth/register", {
      email: `qt_p2_${tag}@test.hisab`,
      name: "Chanda Singh",
      password: "Password123!",
    });
    const u3Res = await apiPost(request, "/api/auth/register", {
      email: `qt_p3_${tag}@test.hisab`,
      name: "Dhruv",
      password: "Password123!",
    });
    const u4Res = await apiPost(request, "/api/auth/register", {
      email: `qt_p4_${tag}@test.hisab`,
      name: "Anmol",
      password: "Password123!",
    });
    expect(u1Res.status).toBe(201);
    const u1 = u1Res.body as { id: string; token: string };
    const u2 = u2Res.body as { id: string; token: string };

    // Mark first-run tour seen so visiting / in step 7 goes straight to Home instead of Splash/Welcome
    await request.patch("/api/me", {
      data: { hasSeenTour: true },
      headers: { Authorization: `Bearer ${u1.token}` },
    });

    // Add contacts so Chanda, Dhruv, Anmol are owned friends of Pratyush
    await apiPost(request, "/api/ledger/contacts", { name: "Chanda Singh", email: `qt_p2_${tag}@test.hisab` }, u1.token);
    await apiPost(request, "/api/ledger/contacts", { name: "Dhruv", email: `qt_p3_${tag}@test.hisab` }, u1.token);
    await apiPost(request, "/api/ledger/contacts", { name: "Anmol", email: `qt_p4_${tag}@test.hisab` }, u1.token);
    await apiPost(request, "/api/ledger/contacts", { name: "Pratyush", email: `qt_p1_${tag}@test.hisab` }, u2.token);

    const chandaKey = `u:${u2.id}`;
    const pratyushKey = `u:${u1.id}`;

    // Context 1 (Owner Pratyush) + Context 2 (Friend Chanda for live realtime & dispute)
    const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page1 = await ctx1.newPage();
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page2 = await ctx2.newPage();

    await signInInPage(page1, u1.token, "dark", "en");
    await signInInPage(page2, u2.token, "dark", "en");

    // Seed initial sync context for Chanda on page2 so FriendDetail stays live
    await apiPost(
      request,
      "/api/quick-tabs",
      {
        direction: "i_paid",
        category: "chai",
        currency: "INR",
        entries: [{ friendId: chandaKey, amount_minor: 2000 }], // +₹20
      },
      u1.token,
    );

    await page2.goto(`/friends/${encodeURIComponent(pratyushKey)}`);
    await expect(page2.getByText("₹20").first()).toBeVisible();

    // 1. Single-friend Quick Tab from Friend Detail (<= 4 taps): -₹40 auto ("They paid for me")
    await page1.goto(`/friends/${encodeURIComponent(chandaKey)}`);
    await expect(page1.getByText("₹20").first()).toBeVisible();

    await page1.getByRole("button", { name: "Quick Tab", exact: true }).click(); // Tap 1
    const dialog = page1.getByRole("dialog", { name: "Quick Tab" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Chai pi? Hisab kar lo — no group needed.")).toBeVisible();
    // Ensure forbidden bill-splitter controls do not exist
    await expect(dialog.getByText(/Paid by.*Equal/i)).toHaveCount(0);
    await expect(dialog.getByText(/INR 0/)).toHaveCount(0);

    await assertSheetLayoutAndHitAreas(page1);
    const axeSheet = await new AxeBuilder({ page: page1 }).include("[role='dialog']").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axeSheet.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);
    await page1.screenshot({ path: path.join(SCREEN_DIR, "01-single-friend-locked.png") });

    await dialog.getByRole("button", { name: "₹40" }).click(); // Tap 2
    await dialog.getByRole("tab", { name: "They paid for me" }).click(); // Tap 3
    await expect(dialog.getByText(/You owe Chanda ₹40 · Net ₹20/)).toBeVisible();
    await dialog.getByRole("button", { name: "Log Quick Tab" }).click(); // Tap 4

    // Snackbar with net + Undo + Remind + haptic live announcement
    await expect(page1.getByRole("status").getByText(/You owe Chanda ₹40 · Net ₹20/)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "02-post-save-snackbar.png") });

    // 2. Second Quick Tab (+₹50 snacks) -> Net Chanda owes you ₹30; verify stats (3 tabs, they owe 70, you owe 40, net 30)
    await page1.getByRole("button", { name: "Quick Tab", exact: true }).click();
    const d2 = page1.getByRole("dialog", { name: "Quick Tab" });
    await d2.getByLabel("Amount").fill("50");
    await d2.getByRole("tab", { name: "I paid for them" }).click();
    await d2.getByRole("button", { name: "Snacks" }).click();
    await expect(d2.getByText(/Chanda owes you ₹50 · Net ₹30/)).toBeVisible();
    await d2.getByRole("button", { name: "Log Quick Tab" }).click();

    await expect(page1.getByText("3 Quick Tabs").first()).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "03-friend-detail-updated.png") });

    // Verify Breakdown "Quick Tabs" row opens filtered list with exact server stats
    await page1.getByRole("button", { name: /Quick Tabs/i }).first().click();
    const listDialog = page1.getByRole("dialog", { name: /Quick Tabs with Chanda/i });
    await expect(listDialog).toBeVisible();
    await expect(listDialog.getByText("₹70")).toBeVisible();
    await expect(listDialog.getByText("₹40").first()).toBeVisible();
    await expect(listDialog.getByText("₹30")).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "04-friend-quick-tabs-stats.png") });
    await page1.keyboard.press("Escape");

    // 3. Verify 2-client realtime update on page2 AND Chanda "Not mine" Dispute within 48h!
    await expect(page2.getByText("-₹30").first()).toBeVisible({ timeout: 15_000 });
    await page2.getByRole("button", { name: /Quick Tabs/i }).first().click();
    const p2List = page2.getByRole("dialog", { name: /Quick Tabs with Pratyush/i });
    await expect(p2List).toBeVisible();
    await p2List.getByRole("button", { name: "Not mine" }).first().click();
    await p2List.getByPlaceholder(/Optional reason/i).fill("I wasn't there");
    await p2List.getByRole("button", { name: "Flag entry" }).click();
    await expect(p2List.getByText("Disputed").first()).toBeVisible();
    await page2.screenshot({ path: path.join(SCREEN_DIR, "05-dispute-flagged.png") });
    await page2.keyboard.press("Escape");

    // 4. People Tab header overflow -> "Quick Tab" -> Multi-friend (Example D: Sunny inline newFriend + Dhruv + Anmol)
    await page1.goto("/friends");
    await page1.getByRole("button", { name: "Friend options" }).click();
    await page1.getByRole("button", { name: "Quick Tab" }).click();
    const qtMulti = page1.getByRole("dialog", { name: "Quick Tab" });
    await expect(qtMulti).toBeVisible();

    // Pick Friend via inline "Add new friend" (Sunny, offline contact not on Hisab)
    await qtMulti.getByRole("button", { name: "Pick a friend" }).click();
    const picker = page1.getByRole("dialog", { name: "Pick a friend" });
    await picker.getByRole("button", { name: "Add new friend" }).click();
    await picker.getByPlaceholder("Friend's name").fill("Sunny");
    await picker.getByRole("button", { name: "Add & select" }).click();

    await qtMulti.getByLabel("Amount").fill("20");
    // Add Dhruv & Anmol
    await qtMulti.getByRole("button", { name: "Add friend" }).click();
    await page1.getByRole("dialog", { name: "Pick a friend" }).getByRole("button", { name: /Dhruv/i }).click();
    await qtMulti.getByLabel("Amount for Dhruv").fill("120");
    await qtMulti.getByRole("button", { name: "Add friend" }).click();
    await page1.getByRole("dialog", { name: "Pick a friend" }).getByRole("button", { name: /Anmol/i }).click();
    await qtMulti.getByLabel("Amount for Anmol").fill("20");

    await expect(qtMulti.getByText("Total ₹160 across 3 friends")).toBeVisible();
    await expect(qtMulti.getByText(/Not on Hisab yet/i)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "06-multi-friend-sheet.png") });
    await qtMulti.getByRole("button", { name: "Log Quick Tab" }).click();
    await expect(page1.getByRole("status").getByText(/Sunny owes you ₹20/i)).toBeVisible();

    // 5. Undo flow (Global "+" quick-add -> Quick Tab -> Log -> Undo reverses ledger)
    await page1.getByRole("button", { name: "Quick add" }).click();
    await page1.getByRole("button", { name: /Quick Tab/i }).first().click();
    const qtUndo = page1.getByRole("dialog", { name: "Quick Tab" });
    await qtUndo.getByLabel("Amount").fill("60");
    await qtUndo.getByRole("button", { name: "Pick a friend" }).click();
    await page1.getByRole("dialog", { name: "Pick a friend" }).getByRole("button", { name: /Dhruv/i }).click();
    await qtUndo.getByRole("button", { name: "Log Quick Tab" }).click();
    const undoBtn = page1.getByRole("status").getByRole("button", { name: "Undo" });
    await expect(undoBtn).toBeVisible();
    await undoBtn.click();
    await expect(page1.getByRole("status").getByText("Quick Tab removed")).toBeVisible();

    // 6. Remind opens WhatsApp prefilled text for Sunny (not on Hisab)
    await page1.evaluate(() => {
      (window as any).__openedUrls = [];
      window.open = ((url?: string | URL) => {
        (window as any).__openedUrls.push(String(url ?? ""));
        return null;
      }) as typeof window.open;
    });
    await page1.getByRole("button", { name: "Quick add" }).click();
    await page1.getByRole("button", { name: /Quick Tab/i }).first().click();
    const qtWa = page1.getByRole("dialog", { name: "Quick Tab" });
    await qtWa.getByLabel("Amount").fill("25");
    await qtWa.getByRole("button", { name: "Pick a friend" }).click();
    await page1.getByRole("dialog", { name: "Pick a friend" }).getByRole("button", { name: /Sunny/i }).click();
    await qtWa.getByRole("button", { name: "Log Quick Tab" }).click();
    const remindBtn = page1.getByRole("status").getByRole("button", { name: "Remind" });
    await expect(remindBtn).toBeVisible();
    await remindBtn.click();
    const openedUrls: string[] = await page1.evaluate(() => (window as any).__openedUrls);
    expect(openedUrls.some((u) => u.startsWith("https://wa.me/?text="))).toBe(true);

    // 7. Home Repeat Last Tab + Monthly Recap cards & NO old "Paid by · Equal" / "INR 0" remnants
    await page1.goto("/");
    await expect(page1.getByText("Repeat last tab")).toBeVisible();
    await expect(page1.getByText(/You spent .* this month/i)).toBeVisible();
    await expect(page1.getByText(/Paid by.*Equal/i)).toHaveCount(0);
    await expect(page1.getByText(/INR 0/)).toHaveCount(0);
    await page1.screenshot({ path: path.join(SCREEN_DIR, "07-home-repeat-and-recap.png") });

    // Click Repeat -> prefilled sheet opens
    await page1.getByRole("button", { name: "Repeat" }).click();
    const qtRep = page1.getByRole("dialog", { name: "Quick Tab" });
    await expect(qtRep).toBeVisible();
    await page1.keyboard.press("Escape");

    // 8. Offline queue & auto-replay
    await ctx1.setOffline(true);
    await page1.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page1.getByRole("button", { name: "Repeat" }).click();
    const qtOff = page1.getByRole("dialog", { name: "Quick Tab" });
    await expect(qtOff.getByText("Saved on device — waiting for network")).toBeVisible();
    await qtOff.getByLabel("Amount").fill("15");
    await qtOff.getByRole("button", { name: "Log Quick Tab" }).click();
    await expect(page1.getByText("Waiting to send").first()).toBeVisible();
    await page1.screenshot({ path: path.join(SCREEN_DIR, "08-offline-queued.png") });

    await ctx1.setOffline(false);
    await page1.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page1.getByText("Waiting to send")).toHaveCount(0, { timeout: 15_000 });

    // 9. Responsive viewports + Light theme + Hindi at 200% font scale
    const hiCtx = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const hiPage = await hiCtx.newPage();
    await signInInPage(hiPage, u1.token, "light", "hi");
    await hiPage.goto(`/friends/${encodeURIComponent(chandaKey)}`);
    await hiPage.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await hiPage.getByRole("button", { name: "क्विक टैब", exact: true }).click();
    await expect(hiPage.getByRole("dialog", { name: "क्विक टैब" })).toBeVisible();
    await assertSheetLayoutAndHitAreas(hiPage);
    await hiPage.screenshot({ path: path.join(SCREEN_DIR, "09-hindi-200pct-light.png") });

    // Desktop column check (1280px)
    await page1.setViewportSize({ width: 1280, height: 800 });
    await page1.getByRole("button", { name: "Quick add" }).click();
    await page1.getByRole("dialog", { name: "What would you like to add?" }).getByRole("button", { name: /Quick Tab/i }).click();
    await expect(page1.getByRole("dialog", { name: "Quick Tab" })).toBeVisible();
    await assertSheetLayoutAndHitAreas(page1);
    await page1.screenshot({ path: path.join(SCREEN_DIR, "10-desktop-sheet.png") });

    await ctx1.close();
    await ctx2.close();
    await hiCtx.close();
  });
});
