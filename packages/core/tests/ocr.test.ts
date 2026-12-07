import { describe, expect, it } from "vitest";
import { inferExpenseCategoryFromReceipt, normalizeOcrResult, parseReceiptText, prorateReceiptTaxesAndTips } from "../src/ocr";
import { parseSplitwiseCsv } from "../src/finalFeatures";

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

  it("parses thermal restaurant receipt with Qty-Rate-Total columns, wrapped dish names, DD-Mon-YY date, and Total Qty", () => {
    const rawThermalOcr = `
      — ss ee —————
      Liquor Street
      (ODVJH Private Limited)
      11/2 Sector- 37,
      Faridabad-121003.
      Ph. No. : 0129-4360377, 9311111116
      GSTIN : 06AACCO6344G1ZJ
      Invoice Number:         IN001001259
      Invaice Date:            20-May-18 22:55
      Item      Qty. Rate Total
      Tandoori chicken              1 295.00 309.75
      Lasooni Dal Tadka            1 27500 288.75
      HYDERABADI MURG
      BIRYANI     1 37500 39375
      Tandoori Roti all food
      less spicy    2 30.00 63.00
      Tandoori Roti               1 3000 31.50
      Total Qty:                                                6
      Sub Total                                       1,035.00
      cesT@2.5                                        25.89
      SGST@2.5                                  25.89
      S.Tax                                     51.75
      1,139.00
    `;

    const res = parseReceiptText(rawThermalOcr, "INR");
    expect(res.merchant).toBe("Liquor Street");
    expect(res.address).toContain("11/2 Sector- 37");
    expect(res.address).toContain("Faridabad-121003");
    expect(res.invoiceNo).toBe("IN001001259");
    expect(res.date).toBe("2018-05-20");
    expect(res.items.length).toBe(5);
    expect(res.items[0]?.name).toBe("Tandoori chicken");
    expect(res.items[0]?.priceMinor).toBe(30975);
    expect(res.items[2]?.name).toBe("HYDERABADI MURG BIRYANI");
    expect(res.items[2]?.priceMinor).toBe(39375);
    expect(res.items[3]?.name).toBe("Tandoori Roti all food less spicy");
    expect(res.items[3]?.qty).toBe(2);
    expect(res.items[3]?.priceMinor).toBe(6300);
    expect(res.items[4]?.name).toBe("Tandoori Roti");
    expect(res.items[4]?.priceMinor).toBe(3150);
    expect(res.totalMinor).toBe(113900);
    // 108675 (items) + 5225 (remaining GST delta) = 113900
    expect(res.items.reduce((s, i) => s + i.priceMinor, 0) + res.taxMinor).toBe(113900);
    expect(res.confidence).toBe("high");
  });

  it("parses Indian UPI, HDFC/SBI bank SMS, and Swiggy/Zomato notifications cleanly", () => {
    const gpaySms = "Paid Rs.840.00 to Swiggy via Google Pay. UPI Ref No: 432198765432 on 02/12/2026";
    const r1 = parseReceiptText(gpaySms, "INR");
    expect(r1.merchant).toBe("Swiggy");
    expect(r1.totalMinor).toBe(84000);
    expect(r1.paymentMode).toBe("UPI");
    expect(r1.invoiceNo).toBe("432198765432");
    expect(r1.date).toBe("2026-12-02");
    expect(r1.items[0]?.priceMinor).toBe(84000);

    const bankSms = "Rs 1,250.50 debited from A/c **4521 on 01/12/26 to Zomato via UPI Ref 998877665544.";
    const r2 = parseReceiptText(bankSms, "INR");
    expect(r2.merchant).toBe("Zomato");
    expect(r2.totalMinor).toBe(125050);

    const uberSms = "Your Uber Auto trip with Ramesh cost ₹145.00 paid via UPI.";
    const r3 = parseReceiptText(uberSms, "INR");
    expect(r3.merchant).toBe("Uber");
    expect(r3.totalMinor).toBe(14500);
  });

  it("normalizes decimal string minor amounts and escaped CSV quotes safely", () => {
    const norm = normalizeOcrResult({
      merchant: "Cafe",
      items: [{ name: "Latte", qty: 1, priceMinor: "427.00" }],
      taxMinor: "21.50",
      totalMinor: "448.50",
    });
    expect(norm.items[0]?.priceMinor).toBe(42700);
    expect(norm.taxMinor).toBe(2150);
    expect(norm.totalMinor).toBe(44850);

    const csv = 'Date,Description,Category,Cost,Currency,You,Friend\n2026-05-01,"Pizza ""Large""",Food,800,INR,400,-400';
    const parsed = parseSplitwiseCsv(csv, "INR");
    expect(parsed[0]?.description).toBe('Pizza "Large"');
    expect(parsed[0]?.costMinor).toBe(80000);
  });

  it("strips glued trailing OCR price+qty artifacts from dish names", () => {
    const raw = `
      MetroFuel Junction
      Cold Coffee2427002 2 854.00
      Masala Dosa 338.00 2 676.00
      Total 1530.00
    `;
    const r = parseReceiptText(raw, "INR");
    expect(r.items[0]?.name).toBe("Cold Coffee");
    expect(r.items[0]?.priceMinor).toBe(85400);
    expect(r.items[1]?.name).toBe("Masala Dosa");
  });

  it("extracts full metadata, wrapped items, dual GST breakdown, and category on Blueleaf Bistro digital receipt", () => {
    const cleanBlueleaf = `
      Blueleaf Bistro
      101 Riverfront Lane, Chennai,
      Tamil Nadu 793531
      CONTACT NO: 6442410514
      Date: Time: 15:46 Table: 13
      21/12/2025
      RECEIPT NO
      -
      INV-2026-6016
      CUSTOMER - Aarav Singh
      PAYMENT
      MODE -
      cash
      2 x Masala Dosa ₹538.00
      3 x Veg Biryani ₹747.00
      1 x Paneer Butter ₹295.00
      Masala
      2 x Veg Biryani ₹790.00
      2 x Hakka Noodles ₹878.00
      1 x Butter Naan ₹399.00
      SUBTOTAL: ₹3,647.00
      CGST (9%): ₹328.23
      SGST (9%): ₹328.23
      TOTAL: ₹4,303.46
      THANK YOU. VISIT AGAIN.
    `;
    const res = parseReceiptText(cleanBlueleaf, "INR");
    expect(res.merchant).toBe("Blueleaf Bistro");
    expect(res.address).toContain("101 Riverfront Lane");
    expect(res.address).toContain("793531");
    expect(res.phone).toBe("6442410514");
    expect(res.date).toBe("2025-12-21");
    expect(res.time).toBe("15:46");
    expect(res.tableNo).toBe("13");
    expect(res.invoiceNo).toBe("INV-2026-6016");
    expect(res.customerName).toBe("Aarav Singh");
    expect(res.paymentMode?.toLowerCase()).toBe("cash");
    expect(res.items).toHaveLength(6);
    expect(res.items[0]).toMatchObject({ name: "Masala Dosa", qty: 2, priceMinor: 53800 });
    expect(res.items[1]).toMatchObject({ name: "Veg Biryani", qty: 3, priceMinor: 74700 });
    expect(res.items[2]).toMatchObject({ name: "Paneer Butter Masala", qty: 1, priceMinor: 29500 });
    expect(res.items[3]).toMatchObject({ name: "Veg Biryani", qty: 2, priceMinor: 79000 });
    expect(res.items[4]).toMatchObject({ name: "Hakka Noodles", qty: 2, priceMinor: 87800 });
    expect(res.items[5]).toMatchObject({ name: "Butter Naan", qty: 1, priceMinor: 39900 });
    expect(res.subtotalMinor).toBe(364700);
    expect(res.taxBreakdown).toHaveLength(2);
    expect(res.taxMinor).toBe(65646);
    expect(res.totalMinor).toBe(430346);
    expect(res.confidence).toBe("high");
    expect(inferExpenseCategoryFromReceipt(res)).toBe("food");
  });

  it("recovers items, ₹ artifacts, CGST/SGST math, and grand total from noisy Tesseract output", () => {
    const noisyBlueleaf = `
      Blueleaf Bistro
      101 Riverfront Lane, Chennai,
      Tamil Nadu 793531
      CONTACT NO: 6442410514
      BE TT LL Lad Ld Le Le LLL La LE EU ES ELE LL)
      Date:       Time: 15:46 Table: 13
      121712/2028            |
      REEL
      it       INV-2026-6016
      CUSTOMER -  Aarav Singh
      PAYMENT      |   He Lh
      MODE -          Am
      2 x Masala Dosa 538.00
      3 x Veg Biryani = 3747.00
      1 x Paneer Butter = 295.00
      Masala         in Hi
      2 x Veg Biryani 2790.00
      2 x Hakka Noodles = %878.00
      1 x Butter Naan 399.00
      SUBTOTAL :   || 113,647.00
      CGST (9%) + ld x30, 03
      SGST (9%)¢ bi IR32823
      TOTAL:     ea 303 46
      THANK YOU. VISIT AGAIN.
    `;
    const res = parseReceiptText(noisyBlueleaf, "INR");
    expect(res.merchant).toBe("Blueleaf Bistro");
    expect(res.phone).toBe("6442410514");
    expect(res.time).toBe("15:46");
    expect(res.tableNo).toBe("13");
    expect(res.invoiceNo).toBe("INV-2026-6016");
    expect(res.customerName).toBe("Aarav Singh");
    expect(res.paymentMode).toBeUndefined();
    expect(res.items).toHaveLength(6);
    expect(res.items.map((i) => ({ name: i.name, qty: i.qty, price: i.priceMinor }))).toEqual([
      { name: "Masala Dosa", qty: 2, price: 53800 },
      { name: "Veg Biryani", qty: 3, price: 74700 },
      { name: "Paneer Butter Masala", qty: 1, price: 29500 },
      { name: "Veg Biryani", qty: 2, price: 79000 },
      { name: "Hakka Noodles", qty: 2, price: 87800 },
      { name: "Butter Naan", qty: 1, price: 39900 },
    ]);
    expect(res.subtotalMinor).toBe(364700);
    expect(res.taxMinor).toBe(65646);
    expect(res.totalMinor).toBe(430346);
    expect(res.confidence).toBe("high");
  });
});
