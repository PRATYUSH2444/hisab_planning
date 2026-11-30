import { describe, expect, it } from "vitest";
import { parseReceiptText, prorateReceiptTaxesAndTips } from "../src/ocr";

describe("Receipt OCR & Itemized Splitting", () => {
  it("parses structured restaurant bill with GST", () => {
    const rawBill = `
      TOIT INDIRANAGAR
      Tax Invoice #4921
      Date: 14/10/2026 Time: 21:30

      1. Wood-Fired Pizza 1 540.00
      2. Garlic Cheesy Bread 1 260.00
      3. Tintin Craft Beer 2 750.00

      Subtotal 1550.00
      CGST 2.5% 38.75
      SGST 2.5% 38.75
      Service Charge 155.00
      Grand Total 1782.50
    `;

    const res = parseReceiptText(rawBill, "INR");
    expect(res.merchant).toContain("TOIT");
    expect(res.date).toBe("2026-10-14");
    expect(res.currency).toBe("INR");
    expect(res.items.length).toBe(3);
    expect(res.items[0]?.name).toBe("Wood-Fired Pizza");
    expect(res.items[0]?.priceMinor).toBe(54000);
    expect(res.items[2]?.name).toBe("Tintin Craft Beer");
    expect(res.items[2]?.priceMinor).toBe(75000);
    expect(res.taxMinor).toBe(7750); // 3875 + 3875
    expect(res.tipMinor).toBe(15500); // Service charge
    expect(res.totalMinor).toBe(178250);
    expect(res.confidence).toBe("high");
  });

  it("prorates taxes and tips proportionally with exact minor unit conservation", () => {
    const items = [
      { id: "item_1", name: "Pizza", qty: 1, quantity: 1, priceMinor: 50000 }, // ₹500
      { id: "item_2", name: "Beer", qty: 1, quantity: 1, priceMinor: 30000 }, // ₹300
    ];
    const taxMinor = 8000; // ₹80
    const tipMinor = 4000; // ₹40

    // Member A ate only pizza (₹500 = 62.5% of food)
    // Member B had only beer (₹300 = 37.5% of food)
    const claims = {
      user_a: ["item_1"],
      user_b: ["item_2"],
    };

    const res = prorateReceiptTaxesAndTips(items, taxMinor, tipMinor, claims);

    expect(res.user_a?.foodMinor).toBe(50000);
    expect(res.user_b?.foodMinor).toBe(30000);

    // Sum of prorated taxes must exactly equal total tax
    expect(res.user_a!.taxMinor + res.user_b!.taxMinor).toBe(taxMinor);
    // Sum of prorated tips must exactly equal total tip
    expect(res.user_a!.tipMinor + res.user_b!.tipMinor).toBe(tipMinor);

    // Exact shares:
    // A tax = 8000 * (5/8) = 5000; tip = 4000 * (5/8) = 2500 -> total = 57500
    // B tax = 8000 * (3/8) = 3000; tip = 4000 * (3/8) = 1500 -> total = 34500
    expect(res.user_a?.totalMinor).toBe(57500);
    expect(res.user_b?.totalMinor).toBe(34500);
    expect(res.user_a!.totalMinor + res.user_b!.totalMinor).toBe(50000 + 30000 + 8000 + 4000);
  });
});
