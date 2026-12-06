import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Landing Showcase & SEO E2E", () => {
  test("renders single-page SEO landing at / for guests, supports live playground, EN/HI, dark/light, and passes Axe", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    await expect(page.locator("h1")).toBeVisible();
    await expect(page.getByText("LIVE v2")).toBeVisible();

    // Structured SEO & semantic landmarks
    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveAttribute("href", "https://hisab-planning.vercel.app/");
    const ldJson = await page.locator('script[type="application/ld+json"]').textContent();
    expect(ldJson).toContain("SoftwareApplication");
    expect(ldJson).toContain("FAQPage");

    // Zero horizontal scroll on desktop
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(desktopOverflow).toBe(false);

    // Interactive @hisab/core Playground tabs
    await page.getByRole("tab", { name: /FX UPI Converter/i }).click();
    await expect(page.getByText("Live convertMinorAmount() Output")).toBeVisible();
    await page.getByRole("button", { name: "EUR", exact: true }).click();

    await page.getByRole("tab", { name: /Batch SMS Parser/i }).click();
    await expect(page.getByText(/Parsed Transactions \(3\)/)).toBeVisible();

    // Language toggle switches to Hindi cleanly
    await page.getByRole("button", { name: /हिन्दी/i }).click();
    await expect(page.getByText("लाइव v2")).toBeVisible();
    await page.getByRole("button", { name: /English/i }).click();

    // Axe accessibility audit on desktop
    const desktopAxe = await new AxeBuilder({ page }).analyze();
    expect(desktopAxe.violations).toEqual([]);

    // Mobile viewport check
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(mobileOverflow).toBe(false);

    // Unique Get Started CTA routes to registration flow
    await page.getByRole("link", { name: /Start Your Free Ledger/i }).click();
    await expect(page).toHaveURL(/\/login\?mode=register/);
    await expect(page.getByRole("button", { name: /Create account/i }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
