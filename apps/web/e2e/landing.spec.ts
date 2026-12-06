import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Landing Showcase & SEO E2E", () => {
  test("renders clean consumer landing at / with zero technical jargon, passes Axe & responsive checks", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    await expect(page.locator("h1")).toBeVisible();
    await expect(page.getByText("NEW", { exact: true })).toBeVisible();

    // Ensure no developer/backend jargon leaks to consumer landing UI
    const visibleText = await page.locator("main").innerText();
    expect(visibleText).not.toMatch(/\b(microservices|PostgreSQL|IndexedDB|simplifyDebts|convertMinorAmount)\b/i);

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

    // Interactive live calculator tabs
    await page.getByRole("tab", { name: /Travel to INR/i }).click();
    await expect(page.getByText("Travel Currency to INR")).toBeVisible();
    await page.getByRole("button", { name: "EUR", exact: true }).click();

    await page.getByRole("tab", { name: /SMS Reader/i }).click();
    await expect(page.getByText(/Ready to Split \(3\)/)).toBeVisible();

    // Language toggle switches to Hindi cleanly
    await page.getByRole("button", { name: /हिन्दी/i }).click();
    await expect(page.getByText("नया", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /English/i }).click();

    // Axe accessibility audit on desktop
    const desktopAxe = await new AxeBuilder({ page }).analyze();
    expect(desktopAxe.violations).toEqual([]);

    // Mobile viewport check + mobile Axe audit (scroll to top & let 300ms reveal transitions settle)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(450);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(mobileOverflow).toBe(false);
    const mobileAxe = await new AxeBuilder({ page }).analyze();
    expect(mobileAxe.violations).toEqual([]);

    // CTA routes cleanly to registration flow
    await page.getByRole("link", { name: /Start Free Ledger/i }).click();
    await expect(page).toHaveURL(/\/login\?mode=register/);
    await expect(page.getByRole("button", { name: /Create account/i }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
