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

  it("separates address/metadata from multi-column Indian receipt items and fixes Rupee OCR artifacts", () => {
    const tesseractOutput = `
      MetroFuel Junction
      23 Hilltop Colony, Hyderabad, Karnataka 894963

      RECEIPT

      Name: Rohan Gupta                      Invoice No: INV-2025-1315
      Table: #5                                    Date: 26/12/2025

      Item                                    Price                  Qty Total

      Cold Coffee                 2427.00                  2854.00
      Cold Coffee                  2280.00                  2560.00
      Veg Biryani                  2320.00                  2640.00
      Masala Dosa                 2338.00                  2676.00
      Hakka Noodles              2336.00                  2672.00
      Hakka Noodles              2336.00                  21,008.00

      Sub-Total: 24,410.00
      CGST: SGST: 0% 20.00
      SGST: SGST: 0% 20.00

      Mode: online Total: 4,410.00

      GSTIN: 34GXO0B8279P7Z5
    `;

    const res = parseReceiptText(tesseractOutput, "INR");
    expect(res.merchant).toBe("MetroFuel Junction");
    expect(res.address).toContain("Hilltop Colony");
    expect(res.address).toContain("894963");
    expect(res.invoiceNo).toBe("INV-2025-1315");
    expect(res.tableNo).toBe("#5");
    expect(res.paymentMode).toBe("online");
    expect(res.gstin).toBe("34GXO0B8279P7Z5");
    expect(res.date).toBe("2025-12-26");
    expect(res.currency).toBe("INR");

    expect(res.items.length).toBe(6);
    expect(res.items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unitPriceMinor, price: i.priceMinor }))).toEqual([
      { name: "Cold Coffee", qty: 2, unit: 42700, price: 85400 },
      { name: "Cold Coffee", qty: 2, unit: 28000, price: 56000 },
      { name: "Veg Biryani", qty: 2, unit: 32000, price: 64000 },
      { name: "Masala Dosa", qty: 2, unit: 33800, price: 67600 },
      { name: "Hakka Noodles", qty: 2, unit: 33600, price: 67200 },
      { name: "Hakka Noodles", qty: 3, unit: 33600, price: 100800 },
    ]);

    expect(res.subtotalMinor).toBe(441000);
    expect(res.taxMinor).toBe(0);
    expect(res.totalMinor).toBe(441000);
    expect(res.confidence).toBe("high");
  });
});
