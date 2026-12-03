import { minorDigits } from "./money";
import { splitByWeights } from "./split";

export interface OcrReceiptItem {
  id: string;
  name: string;
  qty?: number;
  quantity?: number;
  unitPriceMinor?: number;
  priceMinor: number;
}

export interface OcrReceiptResult {
  merchant: string;
  address?: string;
  invoiceNo?: string;
  tableNo?: string;
  paymentMode?: string;
  gstin?: string;
  date: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  tipMinor: number;
  discountMinor?: number;
  totalMinor: number;
  items: OcrReceiptItem[];
  confidence: "high" | "medium" | "low";
  extractionSource?: "gemini" | "tesseract" | "regex";
}

const NOISE_WORDS = new Set([
  "tax invoice",
  "invoice",
  "retail invoice",
  "cash memo",
  "bill of supply",
  "receipt",
  "welcome",
  "thank you",
  "visit again",
  "thank you. visit again.",
  "thanks for visit",
  "customer copy",
  "merchant copy",
  "duplicate",
  "original",
  "order",
  "table",
  "date",
  "time",
]);

const TAX_REGEX =
  /\b(cgst|sgst|igst|utgst|vat|gst|cest|s\.?\s*tax|sales\s*tax|service\s*tax|cess)\b|(?:cgst|sgst|igst|gst|cest)@/i;
const TOTAL_QTY_REGEX = /\btotal\s*(?:qty|qnty|quantity|items?|pcs|pieces|units?)\b/i;
const TOTAL_REGEX = /\b(grand\s*total|net\s*amount|net\s*payable|amount\s*payable|bill\s*amount|total\s*due|final\s*amount|total\s*payable|total)\b/i;
const SUBTOTAL_REGEX = /\b(sub[\s-]*total|subtotal|food\s*total|items\s*total|taxable\s*amount)\b/i;
const DISCOUNT_REGEX = /^(?:less\s*(?:[:@-]|\d)|\s*(?:discount|promo|coupon|round\s*off|saving)\b)|.*\b(?:discount|promo|coupon|round\s*off|saving)\b/i;
const TIP_REGEX = /\b(service\s*charge|tip|gratuity|packaging|delivery\s*fee|convenience)\b/i;
const TABLE_HEADER_REGEX =
  /^\s*(?:s\.?\s*no\.?|#)?\s*(?:item|particulars|description|dish|menu|product)\b.*\b(price|rate|qty|qtv|quantity|amount|amt|total)\b/i;
const ADDRESS_HINT_REGEX =
  /\b(colony|nagar|road|rd\.?|street|st\.?|avenue|ave\.?|lane|sector|phase|block|floor|plaza|mall|market|chowk|circle|marg|cross|main|layout|extension|extn|complex|tower|building|near|opp\.?|behind|faridabad|hyderabad|bengaluru|bangalore|mumbai|delhi|new\s*delhi|noida|gurgaon|gurugram|chennai|kolkata|pune|jaipur|goa|ahmedabad|surat|lucknow|chandigarh|kochi|indore|karnataka|telangana|maharashtra|tamil\s*nadu|kerala|gujarat|rajasthan|haryana|uttar\s*pradesh|west\s*bengal|india)\b/i;
const METADATA_ONLY_LINE_REGEX =
  /^\s*(?:tax\s*invoice|invoice\s*(?:no\.?|number|#)|invaice\s*(?:no\.?|number|date|#)|bill\s*(?:no\.?|number|#)|receipt\s*(?:no\.?|#)|order\s*(?:no\.?|#)|kot\s*(?:no\.?|#)|token\s*(?:no\.?|#)|table\s*(?:no\.?|#|:)|guest\s*:|customer\s*:|cashier\s*:|steward\s*:|server\s*:|waiter\s*:|name\s*:|gstin\b|fssai\b|cin\b|pan\b|hsn\b|sac\b|ph\.?\s*(?:no\.?)?\s*:|phone\b|tel\s*:|mob(?:ile)?\s*:|pin\s*:|thanks?\s*(?:for\s*visit|you)|visit\s*again|powered\s*by|\(.*?(?:pvt|private|ltd|limited|llp|inc).*?\))\b/i;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

interface NumberToken {
  raw: string;
  hasDecimal: boolean;
  minor: number;
  start: number;
  end: number;
}

function cleanPriceToken(raw: string, decimals = 2): number | null {
  const normalized = raw.replace(/,/g, "").trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0 || num > 100_000_000) return null;
  return Math.round(num * 10 ** decimals);
}

/**
 * Tesseract `eng` does not recognize the Indian Rupee symbol `₹` and frequently
 * prepends a `2` to prices (`₹280.00` -> `2280.00`, `₹1,008.00` -> `21,008.00`).
 */
function leadingTwoStrippedMinor(token: NumberToken, decimals = 2): number | null {
  const noCommas = token.raw.replace(/,/g, "");
  if (!noCommas.startsWith("2")) return null;
  const stripped = noCommas.slice(1);
  if (!stripped || !/^\d+(?:\.\d{1,2})?$/.test(stripped)) return null;
  return cleanPriceToken(stripped, decimals);
}

function priceCandidates(token: NumberToken, decimals = 2, allowRupeeArtifact = true): number[] {
  const out: number[] = [token.minor];
  if (allowRupeeArtifact) {
    const stripped = leadingTwoStrippedMinor(token, decimals);
    if (stripped !== null && stripped >= 0 && stripped !== token.minor) {
      out.push(stripped);
    }
  }
  // Handle OCR dropping decimal dot on a >=4-digit integer (e.g. `3000` -> `30.00`, `39375` -> `393.75`)
  const digitsOnly = token.raw.replace(/,/g, "");
  if (!token.hasDecimal && decimals === 2 && digitsOnly.length >= 4 && token.minor >= 100_00) {
    const div100 = Math.round(token.minor / 100);
    if (!out.includes(div100)) out.push(div100);
    if (allowRupeeArtifact) {
      const stripped = leadingTwoStrippedMinor(token, decimals);
      if (stripped !== null && stripped >= 100_00) {
        const sDiv = Math.round(stripped / 100);
        if (!out.includes(sDiv)) out.push(sDiv);
      }
    }
  }
  return out;
}

function extractNumberTokens(line: string, decimals = 2): NumberToken[] {
  const tokens: NumberToken[] = [];
  const regex = /(?:^|[\s:])(?:[₹$€£¥]|rs\.?|inr)?\s*((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?)(?=\s*(?:[₹$€£¥|]|$|\s))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    const numPart = match[1]!;
    const rawIndex = line.indexOf(numPart, match.index);
    const beforeChar = rawIndex > 0 ? line[rawIndex - 1] : "";
    const twoBefore = rawIndex > 1 ? line[rawIndex - 2] : "";
    if (beforeChar === ":" && /\d/.test(twoBefore ?? "")) continue;
    const after = line.slice(match.index + match[0].length).trimStart();
    if (after.startsWith("%") || after.startsWith(":")) continue;
    const minor = cleanPriceToken(numPart, decimals);
    if (minor === null) continue;
    tokens.push({
      raw: numPart,
      hasDecimal: numPart.includes("."),
      minor,
      start: rawIndex >= 0 ? rawIndex : match.index,
      end: (rawIndex >= 0 ? rawIndex : match.index) + numPart.length,
    });
  }
  return tokens;
}

function parseDate(text: string): string {
  // DD Mon YYYY / DD-Mon-YY (e.g. 20-May-18 or 14 Oct 2026)
  const mNamed = /\b(\d{1,2})[\s/-]+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s/-]+(\d{2,4})\b/i.exec(text);
  if (mNamed) {
    const day = String(parseInt(mNamed[1]!, 10)).padStart(2, "0");
    const month = String(MONTH_MAP[mNamed[2]!.slice(0, 3).toLowerCase()] ?? 1).padStart(2, "0");
    let year = parseInt(mNamed[3]!, 10);
    if (year < 100) year += 2000;
    return `${year}-${month}-${day}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const m1 = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/.exec(text);
  if (m1) {
    const day = parseInt(m1[1]!, 10);
    const month = parseInt(m1[2]!, 10);
    let year = parseInt(m1[3]!, 10);
    if (year < 100) year += 2000;
    if (year >= 2000 && year <= 2099) {
      if (day > 12 && month <= 12) {
        return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      if (month > 12 && day <= 12) {
        return `${year}-${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}`;
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
  }

  // YYYY-MM-DD
  const m2 = /\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/.exec(text);
  if (m2) {
    const year = m2[1]!;
    const month = String(parseInt(m2[2]!, 10)).padStart(2, "0");
    const day = String(parseInt(m2[3]!, 10)).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  return new Date().toISOString().slice(0, 10);
}

function endsWithDateOrTime(line: string): boolean {
  return (
    /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\s*$/.test(line) ||
    /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\s*$/i.test(line) ||
    /^\s*(?:date|time|invoice\s*date|invaice\s*date)\s*:/i.test(line)
  );
}

function looksLikeAddressLine(line: string): boolean {
  if (/^\s*(?:address|addr|location)\s*:/i.test(line)) return true;
  const hasDecimalPrice = /\d+\.\d{2}/.test(line);
  if (hasDecimalPrice) return false;
  const hasCityPin = /[A-Za-z][A-Za-z\s,-]+\b\d{5,6}\b[.,;\s]*$/.test(line);
  const hasAddressWord = ADDRESS_HINT_REGEX.test(line);
  return hasCityPin || (hasAddressWord && (line.includes(",") || line.includes("-") || /\b\d{5,6}\b/.test(line)));
}

function cleanDishName(raw: string): string {
  return raw
    .replace(/^[\d#*.\-•]+\s*/, "")
    .replace(/\s*[|~]+\s*$/g, "")
    .replace(/[₹$€£¥]+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function parseUpiOrDeliverySms(rawText: string, defaultCurrency: string): OcrReceiptResult | null {
  const cleaned = rawText.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 500 || TABLE_HEADER_REGEX.test(cleaned)) return null;

  const isNepalWallet =
    /\b(esewa|khalti|fonepay|ime\s*pay|connectips|nabil|nic\s*asia|global\s*ime|sanima|prabhu|pathao|foodmandu|daraz)\b|\b(?:npr|nrs)\b|नेरु|रू\.?/i.test(
      cleaned,
    );
  const isUpiOrSms =
    isNepalWallet ||
    /\b(upi|gpay|google\s*pay|phonepe|paytm|cred|debited|paid|sent|transferred|swiggy|zomato|zepto|blinkit|uber|ola|rapido|instamart|bigbasket|bookmyshow)\b/i.test(
      cleaned,
    );
  if (!isUpiOrSms) return null;

  const amtMatch =
    /(?:nrs\.?|npr|rs\.?|inr|₹|रू\.?|paid|debited(?:\s+with)?(?:\s+by)?|sent)\s*(?:nrs\.?|npr|rs\.?|inr|₹|रू\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(cleaned) ||
    /(?:\$|usd)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(cleaned);
  if (!amtMatch) return null;

  const currency = /\$|usd/i.test(amtMatch[0])
    ? "USD"
    : isNepalWallet || /\b(?:npr|nrs)\b|रू\.?/i.test(amtMatch[0])
      ? "NPR"
      : /₹|rs\.?|inr/i.test(amtMatch[0])
        ? "INR"
        : defaultCurrency;
  const numeric = Number(amtMatch[1]!.replaceAll(",", ""));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const totalMinor = Math.round(numeric * 10 ** minorDigits(currency));

  let merchant = "";
  const knownApps = /\b(Swiggy|Zomato|Zepto|Blinkit|Uber|Ola|Rapido|Instamart|BigBasket|BookMyShow|Amazon|Flipkart|Dominos|McDonald's|Starbucks|IRCTC|eSewa|Khalti|Fonepay|ConnectIPS|IME Pay|Pathao|Foodmandu|Daraz)\b/i.exec(
    cleaned,
  );
  if (knownApps) {
    merchant = knownApps[1]!;
  } else {
    const toMatch = /\b(?:to|at|towards|paid)\s+([A-Za-z][A-Za-z0-9\s&'.-]{1,32}?)(?=\s+(?:via|on|for|using|from|ref|utr|upi|esewa|khalti|fonepay|a\/c|acct|\d)|[.,;]|$)/i.exec(
      cleaned,
    );
    if (toMatch) merchant = toMatch[1]!.trim();
  }
  const paymentMode = /esewa/i.test(cleaned)
    ? "eSewa"
    : /khalti/i.test(cleaned)
      ? "Khalti"
      : /fonepay/i.test(cleaned)
        ? "Fonepay"
        : "UPI";
  if (!merchant) merchant = `${paymentMode} Payment`;

  const utrMatch = /\b(?:utr|ref(?:\s*id|\s*no)?|txn(?:\s*id)?|upi\s*ref)[:#\s-]*([A-Z0-9]{6,22})\b/i.exec(cleaned);
  const date = parseDate(cleaned);

  return {
    merchant,
    ...(utrMatch ? { invoiceNo: utrMatch[1] } : {}),
    paymentMode,
    date,
    currency,
    subtotalMinor: totalMinor,
    taxMinor: 0,
    tipMinor: 0,
    totalMinor,
    items: [{ id: "item_1", name: merchant, qty: 1, quantity: 1, unitPriceMinor: totalMinor, priceMinor: totalMinor }],
    confidence: "high",
    extractionSource: "regex",
  };
}

export function parseReceiptText(rawText: string, defaultCurrency = "INR"): OcrReceiptResult {
  const smsHit = parseUpiOrDeliverySms(rawText, defaultCurrency);
  if (smsHit) return smsHit;

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[-_=*.~—\s]{3,}$/.test(l) && /[A-Za-z0-9]/.test(l));

  let currency = defaultCurrency;
  if (/\b(?:npr|nrs)\b|नेरु|रू\.?|esewa|khalti|fonepay/i.test(rawText)) currency = "NPR";
  else if (/₹|rs\.?|inr|cgst|sgst|igst|cest|gstin/i.test(rawText)) currency = "INR";
  else if (/\$|usd/i.test(rawText)) currency = "USD";
  else if (/€|eur/i.test(rawText)) currency = "EUR";
  else if (/£|gbp/i.test(rawText)) currency = "GBP";
  else if (/aed/i.test(rawText)) currency = "AED";
  else if (/thb/i.test(rawText)) currency = "THB";

  const decimals = minorDigits(currency);
  const allowRupeeArtifact = currency === "INR";
  const date = parseDate(rawText);

  let invoiceNo: string | undefined;
  let tableNo: string | undefined;
  let paymentMode: string | undefined;
  let gstin: string | undefined;
  const addressParts: string[] = [];

  for (const line of lines) {
    if (!invoiceNo) {
      const m = /\b(?:invoice|invaice|inv|bill|receipt|order)\s*(?:no\.?|number|#)?\s*[:#]\s*(?=[A-Z0-9-]*\d)([A-Z0-9][A-Z0-9-]{3,})/i.exec(line);
      if (m) invoiceNo = m[1]!.trim();
    }
    if (!tableNo) {
      const m = /\btable(?:\s*no\.?)?\s*[:#-]?\s*(#?[A-Z0-9-]{1,8})/i.exec(line);
      if (m) tableNo = m[1]!.trim();
    }
    if (!paymentMode) {
      const m = /\b(?:mode|payment(?:\s*mode)?|paid\s*(?:via|by))\s*[:\-]\s*([A-Za-z][A-Za-z\s]{1,18}?)(?=\s+(?:total|amount|net|date|$)|\s*$)/i.exec(line);
      if (m) paymentMode = m[1]!.trim();
    }
    if (!gstin) {
      const m = /\bgstin\s*[:#-]?\s*([A-Z0-9\s]{10,20})/i.exec(line);
      if (m) gstin = m[1]!.replace(/\s+/g, "").trim();
    }
  }

  let tableHeaderIdx = lines.findIndex((l) => TABLE_HEADER_REGEX.test(l));
  if (tableHeaderIdx === -1) tableHeaderIdx = lines.length;

  let merchant = "";
  for (let i = 0; i < Math.min(lines.length, tableHeaderIdx, 9); i++) {
    const line = lines[i]!;
    const lower = line.toLowerCase();
    const cleanedTitle = lower.replace(/[^a-z\s]/g, "").trim();
    if (NOISE_WORDS.has(lower) || NOISE_WORDS.has(cleanedTitle)) continue;
    if (METADATA_ONLY_LINE_REGEX.test(line)) continue;
    if (looksLikeAddressLine(line)) {
      addressParts.push(line.replace(/^\s*(?:address|addr|location)\s*:\s*/i, "").replace(/[.,]+$/, "").trim());
      continue;
    }
    if (!merchant && /[a-zA-Z]{3,}/.test(line) && !/\d{5,}/.test(line) && !TAX_REGEX.test(line)) {
      merchant = line.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9)]+$/g, "").trim();
    }
  }

  const address = addressParts.length > 0 ? addressParts.join(", ") : undefined;

  const items: OcrReceiptItem[] = [];
  let subtotalToken: NumberToken | null = null;
  let totalToken: NumberToken | null = null;
  let subtotalMinor = 0;
  let taxMinor = 0;
  let tipMinor = 0;
  let discountMinor = 0;
  let totalMinor = 0;
  let inItemsSection = tableHeaderIdx < lines.length;
  let seenSummary = false;
  let pendingNamePrefix = "";

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    const lower = line.toLowerCase();

    if (TABLE_HEADER_REGEX.test(line)) {
      inItemsSection = true;
      pendingNamePrefix = "";
      continue;
    }
    if (looksLikeAddressLine(line)) {
      pendingNamePrefix = "";
      continue;
    }
    if (TOTAL_QTY_REGEX.test(lower)) {
      seenSummary = true;
      pendingNamePrefix = "";
      continue;
    }
    if (endsWithDateOrTime(line) && !TOTAL_REGEX.test(lower) && !SUBTOTAL_REGEX.test(lower)) {
      pendingNamePrefix = "";
      continue;
    }

    const isTotalLine = TOTAL_REGEX.test(lower) && !SUBTOTAL_REGEX.test(lower);
    const isSubtotalLine = SUBTOTAL_REGEX.test(lower);
    const isTaxLine = TAX_REGEX.test(lower);
    const isTipLine = TIP_REGEX.test(lower);
    const isDiscountLine = DISCOUNT_REGEX.test(lower);

    if (!isTotalLine && !isSubtotalLine && !isTaxLine && !isTipLine && !isDiscountLine) {
      if (METADATA_ONLY_LINE_REGEX.test(line) || /\bmode\s*:/i.test(line)) {
        pendingNamePrefix = "";
        continue;
      }
      const cleanedTitle = lower.replace(/[^a-z\s]/g, "").trim();
      if (NOISE_WORDS.has(lower) || NOISE_WORDS.has(cleanedTitle)) {
        pendingNamePrefix = "";
        continue;
      }
    }

    const tokens = extractNumberTokens(line, decimals);

    // Handle multi-line wrapped item names inside items section (e.g. "HYDERABADI MURG\nBIRYANI 1 375.00 393.75")
    if (tokens.length === 0) {
      if (inItemsSection && !seenSummary && /[a-zA-Z]{2,}/.test(line) && line.length <= 45) {
        pendingNamePrefix = pendingNamePrefix ? `${pendingNamePrefix} ${line}` : line;
      } else {
        pendingNamePrefix = "";
      }
      continue;
    }

    const lastToken = tokens[tokens.length - 1]!;

    // 1. Grand Total
    if (isTotalLine) {
      seenSummary = true;
      pendingNamePrefix = "";
      totalToken = lastToken;
      totalMinor = lastToken.minor;
      continue;
    }

    // 2. Subtotal
    if (isSubtotalLine) {
      seenSummary = true;
      pendingNamePrefix = "";
      subtotalToken = lastToken;
      subtotalMinor = lastToken.minor;
      continue;
    }

    // 3. Taxes (CGST, SGST, IGST, S.Tax, VAT, GST)
    if (isTaxLine) {
      seenSummary = true;
      pendingNamePrefix = "";
      if (/\b0(?:\.0+)?\s*%/.test(line)) continue;
      taxMinor += lastToken.minor;
      continue;
    }

    // 4. Tip / Service charge / Packaging / Delivery
    if (isTipLine) {
      seenSummary = true;
      pendingNamePrefix = "";
      tipMinor += lastToken.minor;
      continue;
    }

    // 5. Discount / Round-off
    if (isDiscountLine) {
      seenSummary = true;
      pendingNamePrefix = "";
      discountMinor += lastToken.minor;
      continue;
    }

    // Post-summary standalone total number (when OCR missed "Total:" label on left)
    if (seenSummary && tokens.length === 1 && !/[a-zA-Z]{3,}/.test(line)) {
      if (lastToken.minor > totalMinor) {
        totalToken = lastToken;
        totalMinor = lastToken.minor;
      }
      continue;
    }

    // Reject phone numbers or post-summary orphan numbers
    if (tokens.length === 1 && /^\d{7,12}$/.test(lastToken.raw.replace(/,/g, ""))) {
      pendingNamePrefix = "";
      continue;
    }

    // 6. Food / Grocery Line Item
    let parsedPriceMinor = lastToken.minor;
    let parsedUnitPriceMinor: number | undefined;
    let parsedQty = 1;
    let nameEnd = lastToken.start;
    let matchedPattern = false;

    if (tokens.length >= 3) {
      const tA = tokens[tokens.length - 3]!;
      const tB = tokens[tokens.length - 2]!;

      // Pattern 6A: [Qty] [Rate] [Total] (e.g. "Tandoori chicken  1  295.00  309.75" or "Tandoori Roti  1  3000  31.50")
      const qtyFirst = !tA.hasDecimal ? Math.round(tA.minor / 10 ** decimals) : 0;
      if (qtyFirst >= 1 && qtyFirst <= 50 && !tA.raw.includes(",")) {
        const rateCands = priceCandidates(tB, decimals, allowRupeeArtifact);
        const totalCands = priceCandidates(lastToken, decimals, allowRupeeArtifact);
        // Prefer exact Rate*Qty==Total first, then Rate*Qty within tax markup (1.0x..1.35x)
        for (const r of rateCands) {
          for (const tot of totalCands) {
            if (r > 0 && tot > 0 && Math.abs(r * qtyFirst - tot) <= 2) {
              parsedQty = qtyFirst;
              parsedUnitPriceMinor = r;
              parsedPriceMinor = tot;
              nameEnd = tA.start;
              matchedPattern = true;
              break;
            }
          }
          if (matchedPattern) break;
        }
        if (!matchedPattern) {
          for (const r of rateCands) {
            for (const tot of totalCands) {
              if (r > 0 && tot >= r * qtyFirst && tot <= Math.round(r * qtyFirst * 1.55)) {
                parsedQty = qtyFirst;
                parsedUnitPriceMinor = r;
                parsedPriceMinor = tot;
                nameEnd = tA.start;
                matchedPattern = true;
                break;
              }
            }
            if (matchedPattern) break;
          }
        }
      }

      // Pattern 6B: [Rate] [Qty] [Total] (e.g. "Cold Coffee  280.00  2  560.00")
      if (!matchedPattern) {
        const qtyMid = !tB.hasDecimal ? Math.round(tB.minor / 10 ** decimals) : 0;
        if (qtyMid >= 1 && qtyMid <= 99) {
          const unitCands = priceCandidates(tA, decimals, allowRupeeArtifact);
          const totalCands = priceCandidates(lastToken, decimals, allowRupeeArtifact);
          for (const u of unitCands) {
            for (const tot of totalCands) {
              if (u > 0 && tot > 0 && Math.abs(u * qtyMid - tot) <= 2) {
                parsedUnitPriceMinor = u;
                parsedQty = qtyMid;
                parsedPriceMinor = tot;
                nameEnd = tA.start;
                matchedPattern = true;
                break;
              }
            }
            if (matchedPattern) break;
          }
        }
      }
    }

    if (!matchedPattern && tokens.length >= 2) {
      const prevTok = tokens[tokens.length - 2]!;
      const prevAsInt = !prevTok.hasDecimal ? Math.round(prevTok.minor / 10 ** decimals) : 0;
      if (prevAsInt >= 1 && prevAsInt <= 50 && !prevTok.raw.includes(",")) {
        parsedQty = prevAsInt;
        const unitGuess = Math.round(parsedPriceMinor / parsedQty);
        if (unitGuess > 0) parsedUnitPriceMinor = unitGuess;
        nameEnd = prevTok.start;
      } else if (prevTok.hasDecimal || prevTok.minor >= 1000) {
        const unitCands = priceCandidates(prevTok, decimals, allowRupeeArtifact);
        const totalCands = priceCandidates(lastToken, decimals, allowRupeeArtifact);
        for (const u of unitCands) {
          for (const tot of totalCands) {
            if (u > 0 && tot >= u && tot % u === 0) {
              const q = tot / u;
              if (q >= 1 && q <= 50) {
                parsedUnitPriceMinor = u;
                parsedQty = q;
                parsedPriceMinor = tot;
                nameEnd = prevTok.start;
                matchedPattern = true;
                break;
              }
            }
          }
          if (matchedPattern) break;
        }
      }
    }

    if (parsedPriceMinor <= 0) {
      pendingNamePrefix = "";
      continue;
    }

    let name = line.slice(0, nameEnd).trim();
    if (pendingNamePrefix) {
      name = `${pendingNamePrefix} ${name}`.trim();
      pendingNamePrefix = "";
    }

    if (parsedQty === 1) {
      const qtyLeading = /^(\d+)\s*[x×]\s+/i.exec(name);
      if (qtyLeading) {
        parsedQty = parseInt(qtyLeading[1]!, 10) || 1;
        name = name.slice(qtyLeading[0].length).trim();
      }
    }

    name = cleanDishName(name);
    if (
      name.length >= 2 &&
      /[a-zA-Z]{2,}/.test(name) &&
      !/^(total|balance|cash|upi|card|date|change|subtotal|sub-total|gstin|mode|invoice|table|name|receipt)$/i.test(name)
    ) {
      items.push({
        id: `item_${items.length + 1}`,
        name,
        qty: Math.max(1, parsedQty),
        quantity: Math.max(1, parsedQty),
        ...(parsedUnitPriceMinor ? { unitPriceMinor: parsedUnitPriceMinor } : {}),
        priceMinor: parsedPriceMinor,
      });
    }
  }

  // Reconcile decimal-dropped line prices against subtotal/total if any line exceeds known bill total
  const billReference = totalMinor > 0 ? totalMinor : subtotalMinor;
  if (billReference > 0) {
    for (const it of items) {
      if (it.priceMinor > billReference * 2 && it.priceMinor >= 100_00) {
        it.priceMinor = Math.round(it.priceMinor / 100);
      }
      if (it.unitPriceMinor && it.unitPriceMinor > billReference * 2 && it.unitPriceMinor >= 100_00) {
        it.unitPriceMinor = Math.round(it.unitPriceMinor / 100);
      }
    }
  }

  const computedItemsSubtotal = items.reduce((sum, item) => sum + item.priceMinor, 0);

  if (subtotalToken && computedItemsSubtotal > 0) {
    const subCands = priceCandidates(subtotalToken, decimals, allowRupeeArtifact);
    const exactMatch = subCands.find((c) => Math.abs(c - computedItemsSubtotal) <= 200);
    if (exactMatch !== undefined) subtotalMinor = exactMatch;
  }

  if (totalToken && computedItemsSubtotal > 0) {
    const totCands = priceCandidates(totalToken, decimals, allowRupeeArtifact);
    const expected = computedItemsSubtotal + taxMinor + tipMinor - discountMinor;
    const exactMatch = totCands.find((c) => Math.abs(c - expected) <= 200);
    if (exactMatch !== undefined) {
      totalMinor = exactMatch;
    } else if (subtotalMinor > 0 && totCands.some((c) => Math.abs(c - (subtotalMinor + taxMinor + tipMinor - discountMinor)) <= 200)) {
      totalMinor = totCands.find((c) => Math.abs(c - (subtotalMinor + taxMinor + tipMinor - discountMinor)) <= 200)!;
    }
  }

  // If itemized line totals already include baked-in tax (e.g. Rate + 5% S.Tax = lineTotal) and adding full `taxMinor` overshoots `totalMinor`,
  // keep `taxMinor` equal to the remaining delta (`totalMinor - computedItemsSubtotal`) so Grand Total stays exact.
  if (totalMinor > 0 && computedItemsSubtotal > 0 && computedItemsSubtotal <= totalMinor && computedItemsSubtotal + taxMinor > totalMinor + 200) {
    const delta = totalMinor - computedItemsSubtotal;
    if (delta >= 0 && delta < taxMinor) {
      taxMinor = delta;
    }
  }

  if (subtotalMinor === 0) subtotalMinor = computedItemsSubtotal;
  if (totalMinor === 0) totalMinor = Math.max(0, computedItemsSubtotal + taxMinor + tipMinor - discountMinor);

  const diff = Math.abs(computedItemsSubtotal + taxMinor + tipMinor - discountMinor - totalMinor);
  let confidence: "high" | "medium" | "low" = "medium";
  if (items.length > 0 && diff <= 200) confidence = "high";
  else if (items.length === 0) confidence = "low";

  return {
    merchant: merchant || "Store / Restaurant",
    ...(address ? { address } : {}),
    ...(invoiceNo ? { invoiceNo } : {}),
    ...(tableNo ? { tableNo } : {}),
    ...(paymentMode ? { paymentMode } : {}),
    ...(gstin ? { gstin } : {}),
    date,
    currency,
    subtotalMinor,
    taxMinor,
    tipMinor,
    ...(discountMinor > 0 ? { discountMinor } : {}),
    totalMinor,
    items,
    confidence,
    extractionSource: "regex",
  };
}

/**
 * Normalizes LLM / API OCR JSON responses into strict safe minor units.
 */
export function normalizeOcrResult(
  raw: Record<string, unknown>,
  defaultCurrency = "INR",
  source: "gemini" | "tesseract" | "regex" = "gemini",
): OcrReceiptResult {
  const currency = typeof raw.currency === "string" && raw.currency.length === 3 ? raw.currency.toUpperCase() : defaultCurrency;
  const toSafeMinor = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.round(v);
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (/^\d+\.\d{1,2}$/.test(trimmed)) return Math.round(Number(trimmed) * 100);
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed));
    }
    return 0;
  };

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: OcrReceiptItem[] = rawItems
    .map((entry, idx): OcrReceiptItem | null => {
      if (!entry || typeof entry !== "object") return null;
      const it = entry as Record<string, unknown>;
      const name = typeof it.name === "string" ? it.name.trim() : "";
      if (!name) return null;
      const qtyRaw = typeof it.qty === "number" ? it.qty : typeof it.quantity === "number" ? it.quantity : 1;
      const qty = Math.max(1, Math.round(qtyRaw));
      const unitPriceMinor = typeof it.unitPriceMinor === "number" && it.unitPriceMinor > 0 ? Math.round(it.unitPriceMinor) : undefined;
      const priceMinor = toSafeMinor(it.priceMinor) || (unitPriceMinor ? unitPriceMinor * qty : 0);
      if (priceMinor <= 0) return null;
      return {
        id: typeof it.id === "string" && it.id ? it.id : `item_${idx + 1}`,
        name,
        qty,
        quantity: qty,
        ...(unitPriceMinor ? { unitPriceMinor } : {}),
        priceMinor,
      };
    })
    .filter((x): x is OcrReceiptItem => x !== null);

  const computedSub = items.reduce((s, it) => s + it.priceMinor, 0);
  const subtotalMinor = toSafeMinor(raw.subtotalMinor) || computedSub;
  const taxMinor = toSafeMinor(raw.taxMinor);
  const tipMinor = toSafeMinor(raw.tipMinor);
  const discountMinor = toSafeMinor(raw.discountMinor);
  const totalMinor = toSafeMinor(raw.totalMinor) || Math.max(0, computedSub + taxMinor + tipMinor - discountMinor);

  const diff = Math.abs(computedSub + taxMinor + tipMinor - discountMinor - totalMinor);
  const confidence: "high" | "medium" | "low" =
    items.length > 0 && diff <= 200 ? "high" : items.length > 0 ? "medium" : "low";

  return {
    merchant: typeof raw.merchant === "string" && raw.merchant.trim() ? raw.merchant.trim() : "Store / Restaurant",
    ...(typeof raw.address === "string" && raw.address.trim() ? { address: raw.address.trim() } : {}),
    ...(typeof raw.invoiceNo === "string" && raw.invoiceNo.trim() ? { invoiceNo: raw.invoiceNo.trim() } : {}),
    ...(typeof raw.tableNo === "string" && raw.tableNo.trim() ? { tableNo: raw.tableNo.trim() } : {}),
    ...(typeof raw.paymentMode === "string" && raw.paymentMode.trim() ? { paymentMode: raw.paymentMode.trim() } : {}),
    ...(typeof raw.gstin === "string" && raw.gstin.trim() ? { gstin: raw.gstin.trim() } : {}),
    date: typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : new Date().toISOString().slice(0, 10),
    currency,
    subtotalMinor,
    taxMinor,
    tipMinor,
    ...(discountMinor > 0 ? { discountMinor } : {}),
    totalMinor,
    items,
    confidence,
    extractionSource: source,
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
  memberItemClaims: Record<string, string[]>,
): Record<string, { foodMinor: number; taxMinor: number; tipMinor: number; totalMinor: number }> {
  const result: Record<string, { foodMinor: number; taxMinor: number; tipMinor: number; totalMinor: number }> = {};
  const allMembers = Object.keys(memberItemClaims);
  for (const mId of allMembers) {
    result[mId] = { foodMinor: 0, taxMinor: 0, tipMinor: 0, totalMinor: 0 };
  }

  for (const item of items) {
    const claimants = allMembers.filter((mId) => memberItemClaims[mId]?.includes(item.id));
    if (claimants.length === 0) continue;

    const weights = claimants.map(() => 1);
    const shares = splitByWeights(item.priceMinor, weights);
    claimants.forEach((mId, i) => {
      result[mId]!.foodMinor += shares[i]!;
    });
  }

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
