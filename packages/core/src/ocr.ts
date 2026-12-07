import { minorDigits } from "./money";
import { splitByWeights } from "./split";

export type InferredReceiptCategory =
  | "general"
  | "food"
  | "groceries"
  | "travel"
  | "stay"
  | "rent"
  | "utilities"
  | "shopping"
  | "entertainment"
  | "fuel";

export interface OcrReceiptItem {
  id: string;
  name: string;
  qty?: number;
  quantity?: number;
  unitPriceMinor?: number;
  priceMinor: number;
}

export interface OcrReceiptTaxLine {
  label: string;
  ratePct?: number;
  amountMinor: number;
}

export interface OcrReceiptResult {
  merchant: string;
  address?: string;
  phone?: string;
  invoiceNo?: string;
  tableNo?: string;
  customerName?: string;
  paymentMode?: string;
  gstin?: string;
  date: string;
  time?: string;
  currency: string;
  subtotalMinor: number;
  taxBreakdown?: OcrReceiptTaxLine[];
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
  "thank you visit again",
  "thanks for visit",
  "customer copy",
  "merchant copy",
  "duplicate",
  "original",
  "order",
  "table",
  "date",
  "time",
  "payment",
  "mode",
  "payment mode",
]);

const KNOWN_PAYMENT_MODES = new Set([
  "cash",
  "upi",
  "card",
  "credit card",
  "debit card",
  "credit",
  "debit",
  "online",
  "netbanking",
  "net banking",
  "wallet",
  "gpay",
  "google pay",
  "phonepe",
  "paytm",
  "bhim",
  "qr",
  "bank transfer",
  "neft",
  "imps",
  "cheque",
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
  /\b(colony|nagar|road|rd\.?|street|st\.?|avenue|ave\.?|lane|sector|phase|block|floor|plaza|mall|market|chowk|circle|marg|cross|main|layout|extension|extn|complex|tower|building|near|opp\.?|behind|riverfront|faridabad|hyderabad|bengaluru|bangalore|mumbai|delhi|new\s*delhi|noida|gurgaon|gurugram|chennai|kolkata|pune|jaipur|goa|ahmedabad|surat|lucknow|chandigarh|kochi|indore|karnataka|telangana|maharashtra|tamil\s*nadu|kerala|gujarat|rajasthan|haryana|uttar\s*pradesh|west\s*bengal|india)\b/i;
const METADATA_ONLY_LINE_REGEX =
  /^\s*(?:tax\s*invoice|invoice\s*(?:no\.?|number|#)|invaice\s*(?:no\.?|number|date|#)|bill\s*(?:no\.?|number|#)|receipt\s*(?:no\.?|#)|order\s*(?:no\.?|#)|kot\s*(?:no\.?|#)|token\s*(?:no\.?|#)|table\s*(?:no\.?|#|:)|guest\s*[:\-]|customer\s*[:\-–]|billed\s*to\s*[:\-]|cashier\s*[:\-]|steward\s*[:\-]|server\s*[:\-]|waiter\s*[:\-]|name\s*[:\-]|payment\s*(?:mode)?\s*(?:[:\-–]|$)|mode\s*[:\-–]|gstin\b|fssai\b|cin\b|pan\b|hsn\b|sac\b|contact(?:\s*no\.?)?\s*[:\-]|ph\.?\s*(?:no\.?)?\s*[:\-]|phone\b|tel\s*[:\-]|mob(?:ile)?\s*[:\-]|pin\s*:|thanks?\s*(?:for\s*visit|you)|visit\s*again|powered\s*by|\(.*?(?:pvt|private|ltd|limited|llp|inc).*?\))\b/i;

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

interface ParsedItemMeta {
  index: number;
  lastToken: NumberToken | null;
  leadingQtyApplied: boolean;
  reconciled: boolean;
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
 * prepends `2`, `3`, or `11` to prices (`₹280.00` -> `2280.00`, `₹747.00` -> `3747.00`,
 * `₹3,647.00` -> `113,647.00`, `₹1,008.00` -> `21,008.00`).
 */
function rupeePrefixStrippedMinors(token: NumberToken, decimals = 2): number[] {
  const noCommas = token.raw.replace(/,/g, "");
  const out: number[] = [];
  for (const prefix of ["2", "3", "11"]) {
    if (prefix === "11" && noCommas.replace(/\..*$/, "").length < 5) continue;
    if (!noCommas.startsWith(prefix)) continue;
    const stripped = noCommas.slice(prefix.length);
    if (!stripped || !/^\d+(?:\.\d{1,2})?$/.test(stripped)) continue;
    const val = cleanPriceToken(stripped, decimals);
    if (val !== null && val > 0 && !out.includes(val)) out.push(val);
  }
  return out;
}

function leadingTwoStrippedMinor(token: NumberToken, decimals = 2): number | null {
  const noCommas = token.raw.replace(/,/g, "");
  if (!noCommas.startsWith("2")) return null;
  const stripped = noCommas.slice(1);
  if (!stripped || !/^\d+(?:\.\d{1,2})?$/.test(stripped)) return null;
  return cleanPriceToken(stripped, decimals);
}

function priceCandidates(token: NumberToken, decimals = 2, allowRupeeArtifact = true, includeWideArtifacts = false): number[] {
  const out: number[] = [token.minor];
  if (allowRupeeArtifact) {
    const cands = includeWideArtifacts
      ? rupeePrefixStrippedMinors(token, decimals)
      : (() => {
          const s = leadingTwoStrippedMinor(token, decimals);
          return s !== null ? [s] : [];
        })();
    for (const stripped of cands) {
      if (stripped >= 0 && !out.includes(stripped)) out.push(stripped);
    }
  }
  // Handle OCR dropping decimal dot on a >=4-digit integer (e.g. `3000` -> `30.00`, `39375` -> `393.75`, `IR32823` -> `328.23`)
  const digitsOnly = token.raw.replace(/,/g, "");
  if (!token.hasDecimal && decimals === 2 && digitsOnly.length >= 4 && token.minor >= 100_00) {
    const div100 = Math.round(token.minor / 100);
    if (!out.includes(div100)) out.push(div100);
    if (allowRupeeArtifact) {
      for (const stripped of rupeePrefixStrippedMinors(token, decimals)) {
        if (stripped >= 100_00) {
          const sDiv = Math.round(stripped / 100);
          if (!out.includes(sDiv)) out.push(sDiv);
        }
      }
    }
  }
  return out;
}

function extractNumberTokens(line: string, decimals = 2, repairSummarySpaces = false): NumberToken[] {
  let target = line;
  if (repairSummarySpaces) {
    // Recover OCR space-broken decimals on summary/tax/total lines (e.g. `303 46` -> `303.46`, `x30, 03` -> `30.03`)
    target = target.replace(/(?:\b|(?<=[A-Za-z]))(\d{1,3}(?:,\d{3})*|\d+)[,\s]+(\d{2})(?=\s*$)/, "$1.$2");
  }
  const tokens: NumberToken[] = [];
  const regex = /(?:^|[\s:=|(+])(?:[₹$€£¥%¢&]|rs\.?|inr|ir|x)?\s*((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?)(?=\s*(?:[₹$€£¥|)]|$|\s))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(target)) !== null) {
    const numPart = match[1]!;
    const rawIndex = target.indexOf(numPart, match.index);
    const beforeChar = rawIndex > 0 ? target[rawIndex - 1] : "";
    const twoBefore = rawIndex > 1 ? target[rawIndex - 2] : "";
    if (beforeChar === ":" && /\d/.test(twoBefore ?? "")) continue;
    const after = target.slice(match.index + match[0].length).trimStart();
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
  const maxValidYear = new Date().getFullYear() + 1;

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
    if (year >= 2000 && year <= maxValidYear) {
      if (day > 12 && day <= 31 && month >= 1 && month <= 12) {
        return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      if (month > 12 && month <= 31 && day >= 1 && day <= 12) {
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
    const year = parseInt(m2[1]!, 10);
    const month = parseInt(m2[2]!, 10);
    const day = parseInt(m2[3]!, 10);
    if (year >= 2000 && year <= maxValidYear && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  return new Date().toISOString().slice(0, 10);
}

function endsWithDateOrTime(line: string): boolean {
  return (
    /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\s*(?:\||$)/.test(line) ||
    /^\s*\d{4,}[/-]\d{2,4}\s*\|?\s*$/.test(line) ||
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
    // Strip glued price/qty OCR artifacts at the end of dish names (e.g. "Cold Coffee2427002" -> "Cold Coffee")
    .replace(/(?<=[A-Za-z])\d{4,}(?:\.\d{1,2})?$/g, "")
    .replace(/[₹$€£¥%¢]+/g, "")
    .replace(/\s*[=|~:]+\s*$/g, "")
    .replace(/\s+[xX]$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function cleanWrappedTailText(line: string): string {
  // Strip detached margin OCR garbage after >=3 spaces (e.g. "Masala         in Hi" -> "Masala")
  const primarySegment = line.split(/\s{3,}/)[0] ?? line;
  return cleanDishName(primarySegment);
}

function normalizePaymentMode(raw: string | undefined, requireKnown = false): string | undefined {
  if (!raw || /\d+\.\d{2}/.test(raw) || /^\d+\s*[x×*]/i.test(raw.trim())) return undefined;
  const cleaned = raw.replace(/[^a-zA-Z\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  if (KNOWN_PAYMENT_MODES.has(lower)) return cleaned;
  for (const known of KNOWN_PAYMENT_MODES) {
    if (new RegExp(`\\b${known}\\b`, "i").test(lower)) return known.length <= 3 ? known.toUpperCase() : known;
  }
  if (requireKnown) return undefined;
  // Reject short/garbled OCR tokens like "Am", "Hien", "He Lh", "bi"
  if (cleaned.length < 3 || /^(am|pm|he\s*lh|hien|bi|na|nil)$/i.test(lower)) return undefined;
  return cleaned;
}

export function inferExpenseCategoryFromReceipt(
  receipt: { merchant: string; items: ReadonlyArray<{ name: string }> },
): InferredReceiptCategory {
  const haystack = `${receipt.merchant} ${receipt.items.map((i) => i.name).join(" ")}`.toLowerCase();
  if (/\b(petrol|diesel|fuel|hpcl|bpcl|iocl|shell|ev\s*charge|pump)\b/.test(haystack)) return "fuel";
  if (/\b(uber|ola|rapido|irctc|indigo|air\s*india|vistara|makemytrip|redbus|metro|toll|parking|cab|taxi|flight|train|bus|auto)\b/.test(haystack)) return "travel";
  if (/\b(hotel|resort|hostel|zostel|oyo|airbnb|stay|lodge|inn|villa|homestay|room)\b/.test(haystack)) return "stay";
  if (/\b(blinkit|zepto|instamart|bigbasket|dmart|reliance\s*fresh|spencer|grocery|groceries|supermarket|mart|dairy|milk|vegetables|fruits)\b/.test(haystack)) return "groceries";
  if (/\b(bistro|cafe|coffee|restaurant|kitchen|dhaba|bar|pub|brewery|bakery|sweet|mithai|biryani|dosa|paneer|noodles|naan|pizza|burger|thali|curry|masala|swiggy|zomato|chai|tea|roti|dal|chicken|fries|beer|latte|food)\b/.test(haystack)) return "food";
  if (/\b(electricity|bescom|tata\s*power|wifi|broadband|airtel|jio|gas|water\s*bill|recharge)\b/.test(haystack)) return "utilities";
  if (/\b(bookmyshow|pvr|inox|cinema|movie|ticket|museum|concert)\b/.test(haystack)) return "entertainment";
  if (/\b(amazon|flipkart|myntra|nykaa|zara|decathlon|croma|mall|store|shop)\b/.test(haystack)) return "shopping";
  return "general";
}

function parseUpiOrDeliverySms(rawText: string, defaultCurrency: string): OcrReceiptResult | null {
  const cleaned = rawText.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 500 || TABLE_HEADER_REGEX.test(cleaned)) return null;

  const isUpiOrSms =
    /\b(upi|gpay|google\s*pay|phonepe|paytm|cred|debited|paid|sent|transferred|swiggy|zomato|zepto|blinkit|uber|ola|rapido|instamart|bigbasket|bookmyshow)\b/i.test(
      cleaned,
    );
  if (!isUpiOrSms) return null;

  const amtMatch =
    /(?:rs\.?|inr|₹|paid|debited(?:\s+with)?(?:\s+by)?|sent)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(cleaned) ||
    /(?:\$|usd)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(cleaned);
  if (!amtMatch) return null;

  const currency = /\$|usd/i.test(amtMatch[0]) ? "USD" : /₹|rs\.?|inr/i.test(amtMatch[0]) ? "INR" : defaultCurrency;
  const numeric = Number(amtMatch[1]!.replaceAll(",", ""));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const totalMinor = Math.round(numeric * 10 ** minorDigits(currency));

  let merchant = "";
  const knownApps = /\b(Swiggy|Zomato|Zepto|Blinkit|Uber|Ola|Rapido|Instamart|BigBasket|BookMyShow|Amazon|Flipkart|Dominos|McDonald's|Starbucks|IRCTC)\b/i.exec(
    cleaned,
  );
  if (knownApps) {
    merchant = knownApps[1]!;
  } else {
    const toMatch = /\b(?:to|at|towards|paid)\s+([A-Za-z][A-Za-z0-9\s&'.-]{1,32}?)(?=\s+(?:via|on|for|using|from|ref|utr|upi|a\/c|acct|\d)|[.,;]|$)/i.exec(
      cleaned,
    );
    if (toMatch) merchant = toMatch[1]!.trim();
  }
  if (!merchant) merchant = "UPI Payment";

  const utrMatch = /\b(?:utr|ref(?:\s*no)?|upi\s*ref)[:#\s-]*([A-Z0-9]{8,22})\b/i.exec(cleaned);
  const date = parseDate(cleaned);

  return {
    merchant,
    ...(utrMatch ? { invoiceNo: utrMatch[1] } : {}),
    paymentMode: "UPI",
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
    .filter((l) => l.length > 0 && !/^[-_=*.~—\s]+$/.test(l) && /[A-Za-z0-9]/.test(l));

  let currency = defaultCurrency;
  if (/₹|rs\.?|inr|cgst|sgst|igst|cest|gstin/i.test(rawText)) currency = "INR";
  else if (/\$|usd/i.test(rawText)) currency = "USD";
  else if (/€|eur/i.test(rawText)) currency = "EUR";
  else if (/£|gbp/i.test(rawText)) currency = "GBP";
  else if (/aed/i.test(rawText)) currency = "AED";
  else if (/thb/i.test(rawText)) currency = "THB";

  const decimals = minorDigits(currency);
  const allowRupeeArtifact = currency === "INR";
  const date = parseDate(rawText);

  let phone: string | undefined;
  let invoiceNo: string | undefined;
  let tableNo: string | undefined;
  let customerName: string | undefined;
  let paymentMode: string | undefined;
  let gstin: string | undefined;
  let time: string | undefined;
  const addressParts: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const nextLine = lines[i + 1] ?? "";
    const nextNextLine = lines[i + 2] ?? "";

    if (!phone) {
      const m = /\b(?:contact(?:\s*no\.?)?|ph\.?\s*(?:no\.?)?|phone|tel|mob(?:ile)?)\s*[:.\-#]?\s*([+\d][\d\s()-]{7,18}\d)/i.exec(line);
      if (m) {
        const firstNum = m[1]!.split(",")[0]!.trim();
        if (firstNum.replace(/\D/g, "").length >= 7) phone = firstNum;
      }
    }

    if (!time) {
      const m = /\btime\s*[:\-]?\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm))?)\b/i.exec(line) ||
        (/\bdate\b/i.test(line) ? /\b(\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm))?)\b/i.exec(line) : null);
      if (m) time = m[1]!.trim();
    }

    if (!invoiceNo) {
      const standaloneInv = /\b((?:INV|REC|BILL)[-/]\d{2,4}[-/][A-Z0-9-]+)\b/i.exec(line);
      if (standaloneInv) {
        invoiceNo = standaloneInv[1]!.trim();
      } else {
        const m = /\b(?:invoice|invaice|inv|bill|receipt|order)\s*(?:no\.?|number|#)?\s*[:#\-–]\s*(?=[A-Z0-9-]*\d)([A-Z0-9][A-Z0-9-]{3,})/i.exec(line);
        if (m) {
          invoiceNo = m[1]!.trim();
        } else if (/^\s*(?:invoice|invaice|bill|receipt)\s*(?:no\.?|number|#)?\s*[:#\-–]?\s*$/i.test(line)) {
          const cand = nextLine.replace(/^[-:#.\s]+/, "").trim();
          if (/^[A-Z0-9][A-Z0-9-]{3,}$/i.test(cand) && /\d{2,}/.test(cand)) {
            invoiceNo = cand;
          }
        }
      }
    }

    if (!tableNo) {
      const m = /\btable(?:\s*no\.?)?\s*[:#-]?\s*(#?[A-Z0-9-]{1,8})/i.exec(line);
      if (m && !/^no$/i.test(m[1]!)) tableNo = m[1]!.trim();
    }

    if (!customerName) {
      const m = /\b(?:customer|guest|billed\s*to)\s*(?:name)?\s*[:\-–]\s*([A-Za-z][A-Za-z\s.]{1,40}?)(?=\s+(?:invoice|bill|receipt|date|time|table|mode|payment)\b|$)/i.exec(
        line,
      );
      if (m) {
        customerName = m[1]!.trim();
      } else if (/^\s*(?:customer|guest)\s*[:\-–]?\s*$/i.test(line) && /^[A-Za-z][A-Za-z\s.]{2,35}$/.test(nextLine) && !/^(?:payment|mode)/i.test(nextLine)) {
        customerName = nextLine.trim();
      }
    }

    if (!paymentMode) {
      const m = /\b(?:payment\s*mode|paid\s*(?:via|by)|mode)\s*[:\-–]\s*([A-Za-z][A-Za-z\s]{1,18}?)(?=\s+(?:total|amount|net|date|$)|\s*$)/i.exec(
        line,
      );
      if (m) {
        paymentMode = normalizePaymentMode(m[1]);
      } else if (/\bpayment(?:\s*mode)?\s+/i.test(line)) {
        const inlineMode = /\bpayment(?:\s*mode)?\s+([A-Za-z][A-Za-z\s]{1,18})$/i.exec(line);
        if (inlineMode) paymentMode = normalizePaymentMode(inlineMode[1], true);
      } else if (/^\s*(?:payment(?:\s*mode)?|mode)\s*[:\-–]?\s*$/i.test(line)) {
        const valLine = /^\s*mode\s*[:\-–]?\s*$/i.test(nextLine) ? nextNextLine : nextLine;
        const normalized = normalizePaymentMode(valLine, true);
        if (normalized) paymentMode = normalized;
      }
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
    if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(line) || /\b(?:INV|REC|BILL)[-/]\d/i.test(line)) continue;
    if (looksLikeAddressLine(line)) {
      addressParts.push(line.replace(/^\s*(?:address|addr|location)\s*:\s*/i, "").replace(/[.,]+$/, "").trim());
      continue;
    }
    if (!merchant && /[a-zA-Z]{3,}/.test(line) && !/\d{5,}/.test(line) && !TAX_REGEX.test(line) && !/^\d+\s*[x×*]\s+/i.test(line)) {
      const cand = line.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9)]+$/g, "").trim();
      if (cand && (!customerName || cand.toLowerCase() !== customerName.toLowerCase()) && (!paymentMode || cand.toLowerCase() !== paymentMode.toLowerCase())) {
        merchant = cand;
      }
    }
  }

  const address = addressParts.length > 0 ? addressParts.join(", ") : undefined;

  const items: OcrReceiptItem[] = [];
  const itemMetas: ParsedItemMeta[] = [];
  const taxBreakdown: OcrReceiptTaxLine[] = [];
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
  let lastLinePushedItem = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    const lower = line.toLowerCase();

    if (TABLE_HEADER_REGEX.test(line)) {
      inItemsSection = true;
      pendingNamePrefix = "";
      lastLinePushedItem = false;
      continue;
    }
    if (looksLikeAddressLine(line)) {
      pendingNamePrefix = "";
      lastLinePushedItem = false;
      continue;
    }
    if (TOTAL_QTY_REGEX.test(lower)) {
      seenSummary = true;
      pendingNamePrefix = "";
      lastLinePushedItem = false;
      continue;
    }
    if (endsWithDateOrTime(line) && !TOTAL_REGEX.test(lower) && !SUBTOTAL_REGEX.test(lower)) {
      pendingNamePrefix = "";
      lastLinePushedItem = false;
      continue;
    }

    const isTotalLine = TOTAL_REGEX.test(lower) && !SUBTOTAL_REGEX.test(lower);
    const isSubtotalLine = SUBTOTAL_REGEX.test(lower);
    const isTaxLine = TAX_REGEX.test(lower);
    const isTipLine = TIP_REGEX.test(lower);
    const isDiscountLine = DISCOUNT_REGEX.test(lower);

    if (!isTotalLine && !isSubtotalLine && !isTaxLine && !isTipLine && !isDiscountLine) {
      if (
        METADATA_ONLY_LINE_REGEX.test(line) ||
        (paymentMode && lower === paymentMode.toLowerCase()) ||
        (customerName && lower === customerName.toLowerCase()) ||
        (invoiceNo && lower === invoiceNo.toLowerCase())
      ) {
        pendingNamePrefix = "";
        lastLinePushedItem = false;
        continue;
      }
      const cleanedTitle = lower.replace(/[^a-z\s]/g, "").trim();
      if (NOISE_WORDS.has(lower) || NOISE_WORDS.has(cleanedTitle)) {
        pendingNamePrefix = "";
        lastLinePushedItem = false;
        continue;
      }
      // Also skip noisy OCR payment-mode lines like "PAYMENT | He Lh" or "MODE - Am"
      if (/^(?:payment|mode)\b/i.test(lower) || /\b(?:thank\s*you|visit\s*again)\b/i.test(lower)) {
        pendingNamePrefix = "";
        lastLinePushedItem = false;
        continue;
      }
    }

    const isSummaryLike = isTotalLine || isSubtotalLine || isTaxLine || isTipLine || isDiscountLine;
    const leadQtyMatch = !isSummaryLike ? /^(\d{1,2})\s*[x×*]\s+(.+)$/i.exec(line) : null;
    const workingLine = leadQtyMatch ? leadQtyMatch[2]!.trim() : line;
    const tokens = extractNumberTokens(workingLine, decimals, isSummaryLike);

    // Handle wrapped dish names:
    //  Case A: post-price tail wrap (`1 x Paneer Butter 295.00` followed by `Masala`)
    //  Case B: pre-price prefix wrap (`HYDERABADI MURG` followed by `BIRYANI 1 37500 39375`)
    if (tokens.length === 0) {
      const nextLine = lines[idx + 1] ?? "";
      const nextStartsNewItemOrSummary =
        !nextLine ||
        /^\d{1,2}\s*[x×*]\s+/i.test(nextLine) ||
        SUBTOTAL_REGEX.test(nextLine) ||
        TOTAL_REGEX.test(nextLine) ||
        TAX_REGEX.test(nextLine);
      if (lastLinePushedItem && !seenSummary && items.length > 0 && nextStartsNewItemOrSummary && /[a-zA-Z]{2,}/.test(line) && line.length <= 36) {
        const tailWord = cleanWrappedTailText(line);
        if (tailWord && !NOISE_WORDS.has(tailWord.toLowerCase()) && !/^(am|pm|cash|upi|card)$/i.test(tailWord)) {
          items[items.length - 1]!.name = `${items[items.length - 1]!.name} ${tailWord}`.replace(/\s{2,}/g, " ").trim();
          lastLinePushedItem = false;
          continue;
        }
      }
      if (inItemsSection && !seenSummary && /[a-zA-Z]{2,}/.test(line) && line.length <= 45) {
        pendingNamePrefix = pendingNamePrefix ? `${pendingNamePrefix} ${line}` : line;
      } else {
        pendingNamePrefix = "";
      }
      lastLinePushedItem = false;
      continue;
    }

    const lastToken = tokens[tokens.length - 1]!;
    lastLinePushedItem = false;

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
      const rateMatch = /(?:\(|@|\s)(\d+(?:\.\d{1,2})?)\s*%?/i.exec(line);
      const ratePct = rateMatch ? Number(rateMatch[1]) : undefined;
      const labelMatch = /\b(cgst|sgst|igst|utgst|vat|s\.?\s*tax|service\s*tax|sales\s*tax|gst|cest)\b/i.exec(line);
      const baseLabel = labelMatch ? labelMatch[1]!.toUpperCase().replace("CEST", "CGST") : "Tax";
      const label = ratePct && Number.isFinite(ratePct) && ratePct > 0 && ratePct <= 40 ? `${baseLabel} (${ratePct}%)` : baseLabel;
      const amtCands = priceCandidates(lastToken, decimals, allowRupeeArtifact, false);
      const chosenAmt = lastToken.hasDecimal ? lastToken.minor : (amtCands.find((c) => c < 1_000_00 && c > 0) ?? lastToken.minor);
      taxBreakdown.push({
        label,
        ...(ratePct && Number.isFinite(ratePct) && ratePct > 0 && ratePct <= 40 ? { ratePct } : {}),
        amountMinor: chosenAmt,
      });
      taxMinor += chosenAmt;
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
    let parsedQty = leadQtyMatch ? Math.max(1, parseInt(leadQtyMatch[1]!, 10) || 1) : 1;
    let nameEnd = lastToken.start;
    let matchedPattern = false;

    if (!leadQtyMatch && tokens.length >= 3) {
      const tA = tokens[tokens.length - 3]!;
      const tB = tokens[tokens.length - 2]!;

      // Pattern 6A: [Qty] [Rate] [Total] (e.g. "Tandoori chicken  1  295.00  309.75")
      const qtyFirst = !tA.hasDecimal ? Math.round(tA.minor / 10 ** decimals) : 0;
      if (qtyFirst >= 1 && qtyFirst <= 50 && !tA.raw.includes(",")) {
        const rateCands = priceCandidates(tB, decimals, allowRupeeArtifact);
        const totalCands = priceCandidates(lastToken, decimals, allowRupeeArtifact);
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

    if (!matchedPattern && !leadQtyMatch && tokens.length >= 2) {
      const prevTok = tokens[tokens.length - 2]!;
      const prevAsInt = !prevTok.hasDecimal ? Math.round(prevTok.minor / 10 ** decimals) : 0;
      if (prevAsInt >= 1 && prevAsInt <= 50 && !prevTok.raw.includes(",") && prevTok.start > 0) {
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

    if (leadQtyMatch && tokens.length === 1 && parsedQty > 1) {
      const unitGuess = Math.round(parsedPriceMinor / parsedQty);
      if (unitGuess > 0) parsedUnitPriceMinor = unitGuess;
    }

    if (parsedPriceMinor <= 0) {
      pendingNamePrefix = "";
      continue;
    }

    let name = workingLine.slice(0, nameEnd).trim();
    if (pendingNamePrefix) {
      name = `${pendingNamePrefix} ${name}`.trim();
      pendingNamePrefix = "";
    }

    if (parsedQty === 1 && !leadQtyMatch) {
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
      !/^(total|balance|cash|upi|card|date|change|subtotal|sub-total|gstin|mode|invoice|table|name|receipt|payment|customer)$/i.test(name)
    ) {
      inItemsSection = true;
      lastLinePushedItem = true;
      itemMetas.push({
        index: items.length,
        lastToken,
        leadingQtyApplied: Boolean(leadQtyMatch),
        reconciled: matchedPattern,
      });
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

  // Reconcile decimal-dropped line prices if a single item wildly exceeds subtotal/total
  const initialRef = totalToken ? totalMinor : subtotalMinor;
  if (initialRef > 0 && !(subtotalToken && rupeePrefixStrippedMinors(subtotalToken, decimals).length > 0)) {
    for (const it of items) {
      if (it.priceMinor > initialRef * 2 && it.priceMinor >= 100_00) {
        it.priceMinor = Math.round(it.priceMinor / 100);
      }
      if (it.unitPriceMinor && it.unitPriceMinor > initialRef * 2 && it.unitPriceMinor >= 100_00) {
        it.unitPriceMinor = Math.round(it.unitPriceMinor / 100);
      }
    }
  }

  // Reconcile INR Rupee OCR artifacts (`₹747 -> 3747`, `₹790 -> 2790`, `SUBTOTAL ₹3,647 -> 113,647`) mathematically against Subtotal / Total
  const subtotalCandidates = subtotalToken ? priceCandidates(subtotalToken, decimals, allowRupeeArtifact, true) : [];
  const totalCandidates = totalToken ? priceCandidates(totalToken, decimals, allowRupeeArtifact, true) : [];
  const rawItemsSum = items.reduce((s, it) => s + it.priceMinor, 0);

  if (allowRupeeArtifact && items.length > 0 && subtotalCandidates.length > 0 && !subtotalCandidates.some((c) => Math.abs(c - rawItemsSum) <= 200)) {
    const candidateSlots = items.map((it, i) => {
      const meta = itemMetas[i];
      if (!meta || meta.reconciled || !meta.lastToken) return [it.priceMinor];
      return priceCandidates(meta.lastToken, decimals, true, true);
    });
    const suspiciousIdxs = candidateSlots
      .map((cands, i) => (cands.length > 1 ? i : -1))
      .filter((i) => i >= 0)
      .slice(0, 12);

    if (suspiciousIdxs.length > 0) {
      let bestChoice: number[] | null = null;
      let bestSubTarget: number | null = null;
      const limit = 1 << suspiciousIdxs.length;
      for (const subCand of subtotalCandidates) {
        if (subCand <= 0) continue;
        for (let mask = 0; mask < limit; mask++) {
          let sum = rawItemsSum;
          const chosen = items.map((it) => it.priceMinor);
          for (let b = 0; b < suspiciousIdxs.length; b++) {
            const idx = suspiciousIdxs[b]!;
            const alt = candidateSlots[idx]![1]!;
            if ((mask & (1 << b)) !== 0) {
              sum += alt - chosen[idx]!;
              chosen[idx] = alt;
            }
          }
          if (Math.abs(sum - subCand) <= 200) {
            bestChoice = chosen;
            bestSubTarget = subCand;
            break;
          }
        }
        if (bestChoice) break;
      }
      if (bestChoice && bestSubTarget !== null) {
        bestChoice.forEach((nextPrice, idx) => {
          const item = items[idx]!;
          item.priceMinor = nextPrice;
          const q = item.qty ?? 1;
          if (q > 1 || item.unitPriceMinor) {
            item.unitPriceMinor = Math.round(nextPrice / q);
          }
        });
        subtotalMinor = bestSubTarget;
      }
    }
  }

  const computedItemsSubtotal = items.reduce((sum, item) => sum + item.priceMinor, 0);

  if (subtotalToken && computedItemsSubtotal > 0) {
    const exactMatch = subtotalCandidates.find((c) => Math.abs(c - computedItemsSubtotal) <= 200);
    if (exactMatch !== undefined) subtotalMinor = exactMatch;
  }

  // Reconcile GST legs (e.g. CGST 9% corrupted by OCR + SGST 9% intact -> repair CGST from subtotal * ratePct / 100)
  if (taxBreakdown.length >= 2 && (subtotalMinor > 0 || computedItemsSubtotal > 0)) {
    const baseSub = subtotalMinor > 0 ? subtotalMinor : computedItemsSubtotal;
    let repairedTaxSum = 0;
    let repairedAny = false;
    for (const leg of taxBreakdown) {
      if (leg.ratePct && leg.ratePct > 0) {
        const expectedLeg = Math.round((baseSub * leg.ratePct) / 100);
        if (expectedLeg > 0 && Math.abs(leg.amountMinor - expectedLeg) > 500) {
          leg.amountMinor = expectedLeg;
          repairedAny = true;
        }
      }
      repairedTaxSum += leg.amountMinor;
    }
    if (repairedAny) taxMinor = repairedTaxSum;
  }

  if (totalToken && computedItemsSubtotal > 0) {
    const expected = computedItemsSubtotal + taxMinor + tipMinor - discountMinor;
    const exactMatch = totalCandidates.find((c) => Math.abs(c - expected) <= 200);
    if (exactMatch !== undefined) {
      totalMinor = exactMatch;
    } else if (subtotalMinor > 0 && totalCandidates.some((c) => Math.abs(c - (subtotalMinor + taxMinor + tipMinor - discountMinor)) <= 200)) {
      totalMinor = totalCandidates.find((c) => Math.abs(c - (subtotalMinor + taxMinor + tipMinor - discountMinor)) <= 200)!;
    } else if (totalMinor < computedItemsSubtotal && expected >= computedItemsSubtotal) {
      totalMinor = expected;
    }
  }

  // If itemized line totals already include baked-in tax and adding full `taxMinor` overshoots `totalMinor`,
  // keep `taxMinor` equal to the remaining delta (`totalMinor - computedItemsSubtotal`) so Grand Total stays exact.
  if (totalMinor > 0 && computedItemsSubtotal > 0 && computedItemsSubtotal <= totalMinor && computedItemsSubtotal + taxMinor > totalMinor + 200) {
    const delta = totalMinor - computedItemsSubtotal;
    if (delta >= 0 && delta < taxMinor) {
      taxMinor = delta;
    }
  }

  if (subtotalMinor === 0) subtotalMinor = computedItemsSubtotal;
  if (totalMinor === 0 || (computedItemsSubtotal > 0 && totalMinor < computedItemsSubtotal)) {
    totalMinor = Math.max(0, (computedItemsSubtotal || subtotalMinor) + taxMinor + tipMinor - discountMinor);
  }

  const baseForConfidence = computedItemsSubtotal > 0 ? computedItemsSubtotal : subtotalMinor;
  const diff = Math.abs(baseForConfidence + taxMinor + tipMinor - discountMinor - totalMinor);
  let confidence: "high" | "medium" | "low" = "medium";
  if (items.length > 0 && diff <= 200) confidence = "high";
  else if (items.length === 0) confidence = "low";

  return {
    merchant: merchant || "Store / Restaurant",
    ...(address ? { address } : {}),
    ...(phone ? { phone } : {}),
    ...(invoiceNo ? { invoiceNo } : {}),
    ...(tableNo ? { tableNo } : {}),
    ...(customerName ? { customerName } : {}),
    ...(paymentMode ? { paymentMode } : {}),
    ...(gstin ? { gstin } : {}),
    date,
    ...(time ? { time } : {}),
    currency,
    subtotalMinor,
    ...(taxBreakdown.length > 0 ? { taxBreakdown } : {}),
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
      const trimmed = v.replace(/[₹$,\s]/g, "").trim();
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

  const taxBreakdown: OcrReceiptTaxLine[] = Array.isArray(raw.taxBreakdown)
    ? raw.taxBreakdown
        .map((entry): OcrReceiptTaxLine | null => {
          if (!entry || typeof entry !== "object") return null;
          const tObj = entry as Record<string, unknown>;
          const label = typeof tObj.label === "string" ? tObj.label.trim() : "";
          const amountMinor = toSafeMinor(tObj.amountMinor);
          if (!label || amountMinor <= 0) return null;
          const ratePct = typeof tObj.ratePct === "number" && Number.isFinite(tObj.ratePct) ? tObj.ratePct : undefined;
          return { label, ...(ratePct ? { ratePct } : {}), amountMinor };
        })
        .filter((x): x is OcrReceiptTaxLine => x !== null)
    : [];

  const computedSub = items.reduce((s, it) => s + it.priceMinor, 0);
  const subtotalMinor = toSafeMinor(raw.subtotalMinor) || computedSub;
  const breakdownTaxSum = taxBreakdown.reduce((s, t) => s + t.amountMinor, 0);
  const taxMinor = toSafeMinor(raw.taxMinor) || breakdownTaxSum;
  const tipMinor = toSafeMinor(raw.tipMinor);
  const discountMinor = toSafeMinor(raw.discountMinor);
  const totalMinor = toSafeMinor(raw.totalMinor) || Math.max(0, (computedSub || subtotalMinor) + taxMinor + tipMinor - discountMinor);

  const diff = Math.abs((computedSub || subtotalMinor) + taxMinor + tipMinor - discountMinor - totalMinor);
  const confidence: "high" | "medium" | "low" =
    items.length > 0 && diff <= 200 ? "high" : items.length > 0 ? "medium" : "low";

  return {
    merchant: typeof raw.merchant === "string" && raw.merchant.trim() ? raw.merchant.trim() : "Store / Restaurant",
    ...(typeof raw.address === "string" && raw.address.trim() ? { address: raw.address.trim() } : {}),
    ...(typeof raw.phone === "string" && raw.phone.trim() ? { phone: raw.phone.trim() } : {}),
    ...(typeof raw.invoiceNo === "string" && raw.invoiceNo.trim() ? { invoiceNo: raw.invoiceNo.trim() } : {}),
    ...(typeof raw.tableNo === "string" && raw.tableNo.trim() ? { tableNo: raw.tableNo.trim() } : {}),
    ...(typeof raw.customerName === "string" && raw.customerName.trim() ? { customerName: raw.customerName.trim() } : {}),
    ...(typeof raw.paymentMode === "string" && raw.paymentMode.trim() ? { paymentMode: raw.paymentMode.trim() } : {}),
    ...(typeof raw.gstin === "string" && raw.gstin.trim() ? { gstin: raw.gstin.trim() } : {}),
    date: typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : new Date().toISOString().slice(0, 10),
    ...(typeof raw.time === "string" && raw.time.trim() ? { time: raw.time.trim() } : {}),
    currency,
    subtotalMinor,
    ...(taxBreakdown.length > 0 ? { taxBreakdown } : {}),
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
 * Distributes receipt taxes, tips, and optional discounts proportionally across members based on
 * the items they consumed, using the deterministic largest-remainder algorithm.
 */
export function prorateReceiptTaxesAndTips(
  items: OcrReceiptItem[],
  taxMinor: number,
  tipMinor: number,
  memberItemClaims: Record<string, string[]>,
  discountMinor = 0,
): Record<string, { foodMinor: number; taxMinor: number; tipMinor: number; discountMinor: number; totalMinor: number }> {
  const result: Record<string, { foodMinor: number; taxMinor: number; tipMinor: number; discountMinor: number; totalMinor: number }> = {};
  const allMembers = Object.keys(memberItemClaims);
  for (const mId of allMembers) {
    result[mId] = { foodMinor: 0, taxMinor: 0, tipMinor: 0, discountMinor: 0, totalMinor: 0 };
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
  const safeDiscount = Math.max(0, Math.round(discountMinor));
  const weights = totalFoodClaimed > 0 ? allMembers.map((mId) => result[mId]!.foodMinor) : allMembers.map(() => 1);
  const taxShares = splitByWeights(taxMinor, weights);
  const tipShares = splitByWeights(tipMinor, weights);
  const discountShares = safeDiscount > 0 ? splitByWeights(safeDiscount, weights) : allMembers.map(() => 0);

  allMembers.forEach((mId, i) => {
    const entry = result[mId]!;
    entry.taxMinor = taxShares[i] ?? 0;
    entry.tipMinor = tipShares[i] ?? 0;
    entry.discountMinor = discountShares[i] ?? 0;
    entry.totalMinor = Math.max(0, entry.foodMinor + entry.taxMinor + entry.tipMinor - entry.discountMinor);
  });

  return result;
}
