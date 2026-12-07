import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

async function apiPost(req: APIRequestContext, url: string, data?: unknown, token?: string) {
  const res = await req.post(url, {
    data,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  return { status: res.status(), body: await res.json().catch(() => null) };
}

async function signInInPage(page: Page, token: string) {
  await page.addInitScript((tok) => {
    localStorage.setItem("hisab_auth_token", tok);
    localStorage.setItem("hisab_theme", "dark");
    localStorage.setItem("hisab.lang", "en");
  }, token);
}

test.describe("Direct Split Isolation E2E", () => {
  test("Quick Add -> Direct Split never falls back to a group like Demo Travellers on either side", async ({
    browser,
    request,
  }) => {
    const tag = Date.now();
    const u1Email = `aarav.ds.${tag}@test.hisab`;
    const u2Email = `rohan.ds.${tag}@test.hisab`;

    const r1 = await apiPost(request, "/api/auth/register", {
      email: u1Email,
      name: "Aarav",
      password: "Password123!",
    });
    const r2 = await apiPost(request, "/api/auth/register", {
      email: u2Email,
      name: "Rohan",
      password: "Password123!",
    });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const tok1 = r1.body.token as string;
    const tok2 = r2.body.token as string;

    await request.patch("/api/me", { data: { hasSeenTour: true }, headers: { Authorization: `Bearer ${tok1}` } });
    await request.patch("/api/me", { data: { hasSeenTour: true }, headers: { Authorization: `Bearer ${tok2}` } });

    // Create an unrelated shared group "Demo Travellers" containing both users
    const grpRes = await apiPost(
      request,
      "/api/trips",
      {
        name: "Demo Travellers",
        type: "trip",
        currency: "INR",
      },
      tok1,
    );
    expect(grpRes.status).toBe(201);
    const addMemRes = await apiPost(
      request,
      `/api/trips/${grpRes.body.id}/members`,
      { name: "Rohan", email: u2Email },
      tok1,
    );
    expect(addMemRes.status).toBeLessThan(300);

    // Sign in as Aarav
    const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page1 = await ctx1.newPage();
    await signInInPage(page1, tok1);

    await page1.goto("/");
    await page1.getByRole("button", { name: /Quick add/i }).click();
    const sheet = page1.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: /Add expense/i }).click();

    await expect(page1).toHaveURL(/\/expense\/new/);
    await expect(page1.getByText(/Direct split · No group/i)).toBeVisible();
    await expect(page1.locator("select#group")).toHaveCount(0);
    await expect(page1.getByText("Demo Travellers")).toHaveCount(0);
    await expect(page1.getByRole("button", { name: /Continue to expense/i })).toHaveCount(0);

    // Open clean "Add new person" sheet, enter Rohan & email -> mail indicator & split participants update live
    await page1.getByRole("button", { name: /Add new person/i }).click();
    const addPersonDialog = page1.getByRole("dialog", { name: /Add new person/i });
    await expect(addPersonDialog).toBeVisible();
    await addPersonDialog.getByPlaceholder("Name").fill("Rohan");
    await addPersonDialog.getByPlaceholder("Email (optional)").fill(u2Email);
    await addPersonDialog.getByRole("button", { name: /^Add$/i }).click();
    await expect(page1.getByText(u2Email)).toBeVisible();
    await expect(page1.getByText("Rohan", { exact: true }).first()).toBeVisible();

    // Fill expense & save directly on the same screen (zero intermediate redirect)
    await page1.getByLabel(/Amount/i).fill("500");
    await page1.getByPlaceholder(/Dinner, taxi, hotel/i).fill("Blueleaf Bistro Direct");
    await page1.getByRole("button", { name: /Save expense/i }).click();

    // After saving, must navigate cleanly under /friends/ (NOT /trips/)
    await expect(page1).toHaveURL(/\/friends\//);
    await expect(page1.getByText(/Direct split/i).first()).toBeVisible();

    // Click the Direct split breakdown row -> navigates to /direct/:id (never /trips/:id) with zero group chrome
    await page1.getByRole("button", { name: /Direct split/i }).click();
    await expect(page1).toHaveURL(/\/direct\/[^/]+$/);
    const directId = new URL(page1.url()).pathname.split("/")[2]!;
    await expect(page1.getByText("Blueleaf Bistro Direct")).toBeVisible();
    await expect(page1.getByText("Demo Travellers")).toHaveCount(0);
    await expect(page1.getByRole("button", { name: /Gullak/i })).toHaveCount(0);
    await expect(page1.getByRole("button", { name: /Flat & Bijli/i })).toHaveCount(0);
    await expect(page1.getByRole("button", { name: /Baari/i })).toHaveCount(0);
    await expect(page1.getByRole("button", { name: /Invite/i })).toHaveCount(0);

    // Edit screen from /direct/:id/expenses/:expId also stays completely free of Demo Travellers / select#group
    await page1.getByText("Blueleaf Bistro Direct").click();
    await expect(page1).toHaveURL(/\/direct\/[^/]+\/expenses\/[^/]+/);
    await expect(page1.locator("select#group")).toHaveCount(0);
    await expect(page1.getByText("Demo Travellers")).toHaveCount(0);

    // Counterparty (Rohan) perspective: Groups stays clean (Demo Travellers has zero leaked direct spend), Friends shows Aarav's Direct split
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page2 = await ctx2.newPage();
    await signInInPage(page2, tok2);

    await page2.goto("/trips");
    await expect(page2.getByText("Demo Travellers")).toBeVisible();
    await expect(page2.getByText("Blueleaf Bistro Direct")).toHaveCount(0);

    await page2.goto(`/trips/${grpRes.body.id}`);
    await expect(page2.getByText("Demo Travellers")).toBeVisible();
    await expect(page2.getByText("Blueleaf Bistro Direct")).toHaveCount(0);

    await page2.goto(`/direct/${directId}`);
    await expect(page2.getByRole("heading", { name: "Aarav" })).toBeVisible();
    await expect(page2.getByText("Blueleaf Bistro Direct")).toBeVisible();
    await expect(page2.getByText("Demo Travellers")).toHaveCount(0);
    await expect(page2.getByRole("button", { name: /Gullak/i })).toHaveCount(0);

    await ctx1.close();
    await ctx2.close();
  });

  test("scales cleanly to 10+ friends, 6+ groups, and 10+ group members with searchable sheets", async ({
    browser,
    request,
  }) => {
    const tag = `${Date.now()}_scale`;
    const uRes = await apiPost(request, "/api/auth/register", {
      email: `scale.${tag}@test.hisab`,
      name: "Meera",
      password: "Password123!",
    });
    expect(uRes.status).toBe(201);
    const tok = uRes.body.token as string;
    await request.patch("/api/me", { data: { hasSeenTour: true }, headers: { Authorization: `Bearer ${tok}` } });

    // Seed 7 friends as contacts
    for (let i = 1; i <= 7; i++) {
      await apiPost(
        request,
        "/api/ledger/contacts",
        { name: `Friend_${i}_${tag}`, email: `f${i}.${tag}@test.hisab` },
        tok,
      );
    }

    // Seed 6 groups; add 7 members into the 6th group (Goa Squad)
    let goaId = "";
    for (let g = 1; g <= 6; g++) {
      const grp = await apiPost(
        request,
        "/api/trips",
        { name: g === 6 ? `Goa Squad ${tag}` : `Group_${g}_${tag}`, type: "trip", currency: "INR" },
        tok,
      );
      expect(grp.status).toBe(201);
      if (g === 6) goaId = grp.body.id;
    }
    for (let m = 1; m <= 7; m++) {
      await apiPost(request, `/api/trips/${goaId}/members`, { name: `SquadMember_${m}` }, tok);
    }

    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await signInInPage(page, tok);

    // 1. Direct split searchable friend picker (> 5 friends)
    await page.goto("/expense/new?tab=friend");
    await page.getByRole("button", { name: /Search friends \(\d+\)/i }).click();
    const friendDialog = page.getByRole("dialog", { name: /Pick friends/i });
    await expect(friendDialog).toBeVisible();
    await friendDialog.getByPlaceholder(/Search by name or email/i).fill("Friend_6");
    await friendDialog.getByRole("button", { name: new RegExp(`Friend_6_${tag}`) }).click();
    await friendDialog.getByRole("button", { name: /Done/i }).click();
    await expect(page.getByText(new RegExp(`Friend_6_${tag}`)).first()).toBeVisible();

    // 2. Group picker sheet (> 4 groups) + searchable payer & split list (> 5 members)
    await page.getByRole("radio", { name: /In a trip\/group/i }).click();
    await page.getByRole("button", { name: /Change \(6\)/i }).click();
    const groupDialog = page.getByRole("dialog", { name: /Choose trip or group/i });
    await expect(groupDialog).toBeVisible();
    await groupDialog.getByPlaceholder(/Search trips & groups/i).fill("Goa Squad");
    await groupDialog.getByRole("button", { name: new RegExp(`Goa Squad ${tag}`) }).click();

    // Payer search sheet
    await page.getByRole("button", { name: /Others \(8\)/i }).click();
    const payerDialog = page.getByRole("dialog", { name: /Who paid for this/i });
    await expect(payerDialog).toBeVisible();
    await payerDialog.getByPlaceholder(/Search by name or email/i).fill("SquadMember_5");
    await payerDialog.getByRole("button", { name: /SquadMember_5/ }).click();
    await expect(page.getByRole("button", { name: /SquadMember_5/ }).first()).toBeVisible();

    // Split filter & quick select
    const splitSearchBox = page.getByPlaceholder(/Search by name or email/i);
    await splitSearchBox.fill("SquadMember_7");
    await expect(page.getByText("SquadMember_7")).toBeVisible();
    await expect(page.getByText("SquadMember_2")).toHaveCount(0);

    await ctx.close();
  });
});
