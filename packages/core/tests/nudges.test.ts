import { describe, expect, it } from "vitest";
import {
  BANNED_SHAME_PATTERNS,
  buildWhatsAppUrl,
  listAllNudgeTemplates,
  renderNudgeMessage,
  validateNudgeCatalog,
} from "../src/nudges";

describe("nudge catalog lint & rendering", () => {
  it("contains zero banned shame/guilt words across all scenarios, tones, and languages", () => {
    const violations = validateNudgeCatalog();
    expect(violations).toEqual([]);
  });

  it("rejects test text containing banned shame words via BANNED_SHAME_PATTERNS", () => {
    const badSamples = ["You are broke", "Don't be kanjoos", "I will tell everyone", "शर्म आनी चाहिए"];
    for (const sample of badSamples) {
      expect(BANNED_SHAME_PATTERNS.some((pat) => pat.test(sample))).toBe(true);
    }
  });

  it("covers all 4 scenarios × 3 tones × 3 languages with deterministic rotation", () => {
    const all = listAllNudgeTemplates();
    expect(all.length).toBeGreaterThanOrEqual(4 * 3 * 3);

    const a = renderNudgeMessage({
      scenario: "friendly_ask",
      tone: "funny",
      lang: "hinglish",
      friendName: "Aarav",
      amountText: "₹350",
      context: "Flat chai & snacks",
      payLink: "https://hisab.app/pay/abc",
      seed: 0,
    });
    const b = renderNudgeMessage({
      scenario: "friendly_ask",
      tone: "funny",
      lang: "hinglish",
      friendName: "Aarav",
      amountText: "₹350",
      context: "Flat chai & snacks",
      payLink: "https://hisab.app/pay/abc",
      seed: 1,
    });

    expect(a).toContain("Aarav");
    expect(a).toContain("₹350");
    expect(a).toContain("https://hisab.app/pay/abc");
    expect(a).not.toBe(b);
  });

  it("encodes a valid wa.me share link", () => {
    const url = buildWhatsAppUrl("Hi Aarav, ₹350 for chai");
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url.split("text=")[1]!)).toBe("Hi Aarav, ₹350 for chai");
  });
});
