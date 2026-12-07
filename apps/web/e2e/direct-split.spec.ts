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
    await expect(page1.getByText(/No group created/i)).toBeVisible();

    // Enter Rohan in Direct Split
    await page1.getByPlaceholder("Name").first().fill("Rohan");
    await page1.getByPlaceholder("Email (optional)").first().fill(u2Email);
    await page1.getByRole("button", { name: /Continue to expense/i }).click();

    // Must land on /direct/:id/expenses/new (NEVER /trips/:id) and NEVER render Demo Travellers or select#group
    await expect(page1).toHaveURL(/\/direct\/[^/]+\/expenses\/new/);
    await expect(page1.locator("select#group")).toHaveCount(0);
    await expect(page1.getByText("Demo Travellers")).toHaveCount(0);
    await expect(page1.getByText("No group created")).toBeVisible();
    await expect(page1.getByText("Rohan", { exact: true }).first()).toBeVisible();

    // Fill expense & save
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
});
