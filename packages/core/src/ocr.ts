import { splitByWeights } from "./split";

export interface OcrReceiptItem {
  id: string;
  name: string;
  qty?: number;
  quantity?: number;
  priceMinor: number;
}

export interface OcrReceiptResult {
  merchant: string;
  date: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  tipMinor: number;
  totalMinor: number;
  items: OcrReceiptItem[];
  confidence: "high" | "medium" | "low";
}

const NOISE_WORDS = new Set([
  "tax invoice",
  "invoice",
  "retail invoice",
  "cash memo",
  "bill of supply",
  "welcome",
  "thank you",
  "visit again",
  "customer copy",
  "merchant copy",
  "duplicate",
  "original",
  "order",
  "table",
  "date",
  "time",
]);

const INVOICE_HEADER_REGEX = /\b(tax\s*invoice|invoice|bill\s*(?:no|#)?|order\s*#|token|receipt\s*#|gstin|phone|fssai)\b/i;
const TAX_REGEX = /\b(cgst|sgst|igst|vat|gst|sales\s*tax|service\s*tax)\b/i;
const TOTAL_REGEX = /\b(grand\s*total|net\s*amount|amount\s*payable|bill\s*amount|total\s*due|final\s*amount|total)\b/i;
const SUBTOTAL_REGEX = /\b(sub\s*total|subtotal|food\s*total|items\s*total)\b/i;
const DISCOUNT_REGEX = /\b(discount|promo|coupon|less|round\s*off)\b/i;
const TIP_REGEX = /\b(service\s*charge|tip|gratuity)\b/i;

function cleanPrice(str: string): number | null {
  const clean = str.replace(/[^\d.,]/g, "").replace(/,/g, "");
  const num = parseFloat(clean);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function parseDate(text: string): string {
  // DD/MM/YYYY or YYYY-MM-DD
  const m1 = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/.exec(text);
  if (m1) {
    let day = parseInt(m1[1]!, 10);
    let month = parseInt(m1[2]!, 10);
    let year = parseInt(m1[3]!, 10);
    if (year < 100) year += 2000;
    if (day > 12 && month <= 12) {
      // standard DD/MM/YYYY
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    if (month > 12 && day <= 12) {
      // MM/DD/YYYY flipped
      return `${year}-${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}`;
    }
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const m2 = /\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/.exec(text);
  if (m2) {
    const year = m2[1];
    const month = String(parseInt(m2[2]!, 10)).padStart(2, "0");
    const day = String(parseInt(m2[3]!, 10)).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  return new Date().toISOString().slice(0, 10);
}

export function parseReceiptText(rawText: string, defaultCurrency = "INR"): OcrReceiptResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let merchant = "Restaurant / Store";
  let currency = defaultCurrency;
  if (/[$€£₹]|rs\.?|inr|usd|eur|gbp|aed|thb/i.test(rawText)) {
    if (/\$|usd/i.test(rawText)) currency = "USD";
    else if (/€|eur/i.test(rawText)) currency = "EUR";
    else if (/£|gbp/i.test(rawText)) currency = "GBP";
    else if (/aed/i.test(rawText)) currency = "AED";
    else if (/thb/i.test(rawText)) currency = "THB";
    else if (/₹|rs\.?|inr/i.test(rawText)) currency = "INR";
  }

  const date = parseDate(rawText);

  // 1. Find merchant name from top lines
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i]!.toLowerCase();
    if (line.length >= 3 && !NOISE_WORDS.has(line) && !/\d{5,}/.test(line) && !TAX_REGEX.test(line)) {
      merchant = lines[i]!.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
      break;
    }
  }

  const items: OcrReceiptItem[] = [];
  let subtotalMinor = 0;
  let taxMinor = 0;
  let tipMinor = 0;
  let totalMinor = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    const lower = line.toLowerCase();

    // Check if line contains a price at the right end
    // Matches patterns like: "Item Name 120.00" or "Item Name 2 240.00" or "Item Name @ 100 = 200"
    const priceMatch = /([0-9]+(?:[.,][0-9]{2})?)$/.exec(line);
    if (!priceMatch) continue;

    const price = cleanPrice(priceMatch[1]!);
    if (price === null || price === 0) continue;

    const restOfLine = line.slice(0, priceMatch.index).trim();

    // Check if line is an invoice / order metadata header (e.g. "Tax Invoice #4921", "Table #4", "Bill No 12")
    if (INVOICE_HEADER_REGEX.test(lower)) continue;

    // 1. Grand Total
    if (TOTAL_REGEX.test(lower) && !SUBTOTAL_REGEX.test(lower)) {
      totalMinor = price;
      continue;
    }

    // 2. Subtotal
    if (SUBTOTAL_REGEX.test(lower)) {
      subtotalMinor = price;
      continue;
    }

    // 3. Tax lines (CGST, SGST, VAT, etc.)
    if (TAX_REGEX.test(lower)) {
      taxMinor += price;
      continue;
    }

    // 4. Tip or Service charge
    if (TIP_REGEX.test(lower)) {
      tipMinor += price;
      continue;
    }

    // 5. Discount
    if (DISCOUNT_REGEX.test(lower)) {
      // Discard or reduce
      continue;
    }

    // 6. Food / Grocery Item
    let name = restOfLine;
    let qty = 1;

    // Check if quantity precedes price or name (e.g. "Chicken Biryani 2" or "2 Chicken Biryani")
    const qtyTrailing = /\s+x?\s*(\d+)$/i.exec(name);
    if (qtyTrailing) {
      qty = parseInt(qtyTrailing[1]!, 10) || 1;
      name = name.slice(0, qtyTrailing.index).trim();
    } else {
      const qtyLeading = /^(\d+)\s+x?\s+/i.exec(name);
      if (qtyLeading) {
        qty = parseInt(qtyLeading[1]!, 10) || 1;
        name = name.slice(qtyLeading[0].length).trim();
      }
    }

    // Clean leading numbers/bullets (e.g. "1. Paneer Tikka")
    name = name.replace(/^[\d#*.-]+\s*/, "").trim();

    if (name.length >= 2 && !/^(total|balance|cash|upi|card|date|change)/i.test(name)) {
      items.push({
        id: `item_${items.length + 1}`,
        name,
        qty: Math.max(1, qty),
        quantity: Math.max(1, qty),
        priceMinor: price,
      });
    }
  }

  // Calculate or reconcile totals
  const computedItemsSubtotal = items.reduce((sum, item) => sum + item.priceMinor, 0);
  if (subtotalMinor === 0) subtotalMinor = computedItemsSubtotal;
  if (totalMinor === 0) totalMinor = computedItemsSubtotal + taxMinor + tipMinor;

  // Confidence check
  const diff = Math.abs(computedItemsSubtotal + taxMinor + tipMinor - totalMinor);
  let confidence: "high" | "medium" | "low" = "medium";
  if (items.length > 0 && diff <= 200) confidence = "high";
  else if (items.length === 0) confidence = "low";

  return {
    merchant: merchant || "Store / Restaurant",
    date,
    currency,
    subtotalMinor,
    taxMinor,
    tipMinor,
    totalMinor,
    items,
    confidence,
  };
}

/**
 * Distributes receipt taxes and tips proportionally across members based on
 * the items they consumed, using the deterministic largest-remainder algorithm.
 */
export function prorateReceiptTaxesAndTips(
  items: OcrReceiptItem[],
  taxMinor: number,
  tipMinor: number,
  memberItemClaims: Record<string, string[]>, // memberId -> array of item ids
): Record<string, { foodMinor: number; taxMinor: number; tipMinor: number; totalMinor: number }> {
  const result: Record<string, { foodMinor: number; taxMinor: number; tipMinor: number; totalMinor: number }> = {};
  const allMembers = Object.keys(memberItemClaims);
  for (const mId of allMembers) {
    result[mId] = { foodMinor: 0, taxMinor: 0, tipMinor: 0, totalMinor: 0 };
  }

  // 1. Calculate each member's food subtotal
  for (const item of items) {
    const claimants = allMembers.filter((mId) => memberItemClaims[mId]?.includes(item.id));
    if (claimants.length === 0) continue;

    // Split this item equally among claimants using largest-remainder
    const weights = claimants.map(() => 1);
    const shares = splitByWeights(item.priceMinor, weights);
    claimants.forEach((mId, i) => {
      result[mId]!.foodMinor += shares[i]!;
    });
  }

  // 2. Prorate Taxes & Tips based on each member's food subtotal weight
  const totalFoodClaimed = Object.values(result).reduce((sum, r) => sum + r.foodMinor, 0);
  if (totalFoodClaimed > 0) {
    const weights = allMembers.map((mId) => result[mId]!.foodMinor);
    const taxShares = splitByWeights(taxMinor, weights);
    const tipShares = splitByWeights(tipMinor, weights);

    allMembers.forEach((mId, i) => {
      result[mId]!.taxMinor = taxShares[i] ?? 0;
      result[mId]!.tipMinor = tipShares[i] ?? 0;
      result[mId]!.totalMinor = result[mId]!.foodMinor + result[mId]!.taxMinor + result[mId]!.tipMinor;
    });
  } else {
    // If no food was claimed, split taxes and tips equally
    const weights = allMembers.map(() => 1);
    const taxShares = splitByWeights(taxMinor, weights);
    const tipShares = splitByWeights(tipMinor, weights);
    allMembers.forEach((mId, i) => {
      result[mId]!.taxMinor = taxShares[i] ?? 0;
      result[mId]!.tipMinor = tipShares[i] ?? 0;
      result[mId]!.totalMinor = result[mId]!.taxMinor + result[mId]!.tipMinor;
    });
  }

  return result;
}
