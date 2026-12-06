import { minorDigits } from "./money";

export interface OneLineParsedExpense {
  description: string;
  amountMinor: number;
  currency: string;
  category: "food" | "travel" | "stay" | "rent" | "utilities" | "shopping" | "entertainment" | "fuel" | "groceries" | "general";
  friendNames: string[];
}

function inferCategory(lower: string): OneLineParsedExpense["category"] {
  if (
    /\b(chai|coffee|tea|lunch|dinner|breakfast|biryani|pizza|momo|maggi|snacks|food|cafe|restaurant|bakery|dhaba|thali|dosa|zomato|swiggy|starbucks|blue\s*tokai|third\s*wave|dominos)\b/.test(
      lower,
    )
  ) {
    return "food";
  }
  if (/\b(auto|cab|uber|ola|rapido|metro|bus|train|flight|taxi|rickshaw)\b/.test(lower)) return "travel";
  if (/\b(movie|film|ticket|concert|game|show)\b/.test(lower)) return "entertainment";
  if (/\b(rent|kiraya|flat|room)\b/.test(lower)) return "rent";
  if (/\b(wifi|bijli|electricity|maid|bai|water|gas|recharge|internet)\b/.test(lower)) return "utilities";
  if (/\b(grocer|milk|dudh|sabzi|zepto|blinkit|instamart)\b/.test(lower)) return "groceries";
  if (/\b(petrol|diesel|fuel)\b/.test(lower)) return "fuel";
  if (/\b(shop|clothes|amazon|flipkart|gift)\b/.test(lower)) return "shopping";
  return "general";
}

/**
 * Parses natural English / Hinglish one-liners like:
 * - "dinner 1200 with rahul priya"
 * - "chai 150 rahul aman ke sath"
 * - "auto 80 priya"
 */
export function parseOneLineExpense(input: string, defaultCurrency = "INR"): OneLineParsedExpense | null {
  const cleaned = input.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;

  const amtMatch = /(?:₹|rs\.?|inr|\$|usd)?\s*(\d+(?:[.,]\d{1,2})?)\b/i.exec(cleaned);
  if (!amtMatch) return null;

  const currency = /\$|usd/i.test(amtMatch[0]) ? "USD" : /₹|rs\.?|inr/i.test(amtMatch[0]) ? "INR" : defaultCurrency;
  const numeric = Number(amtMatch[1]!.replaceAll(",", ""));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const amountMinor = Math.round(numeric * 10 ** minorDigits(currency));

  const withoutAmount = `${cleaned.slice(0, amtMatch.index)} ${cleaned.slice(amtMatch.index + amtMatch[0].length)}`
    .replace(/\s+/g, " ")
    .trim();

  let descPart = withoutAmount;
  let friendNames: string[] = [];

  const withMatch = /^(.*?)\b(?:with|for|ke\s+sath|ke\s+saath|and)\b\s+(.+)$/i.exec(withoutAmount);
  if (withMatch) {
    descPart = withMatch[1]!.trim();
    const tail = withMatch[2]!.replace(/\b(?:ke\s+sath|ke\s+saath|and)\b/gi, ",");
    friendNames = tail
      .split(/[,&\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/^(with|for|ke|sath|saath|and)$/i.test(s));
  } else {
    const hinglishTailMatch = /^(.+?)\s+([A-Za-z,\s]+?)\s+ke\s+saa?th$/i.exec(withoutAmount);
    if (hinglishTailMatch) {
      const tokens = hinglishTailMatch[1]!.split(/\s+/);
      descPart = tokens[0] ?? "";
      friendNames = [...tokens.slice(1), ...hinglishTailMatch[2]!.split(/[\s,]+/)].filter(Boolean);
    }
  }

  const description = (descPart || "Shared expense")
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

  return {
    description,
    amountMinor,
    currency,
    category: inferCategory(cleaned.toLowerCase()),
    friendNames: [...new Set(friendNames.map((n) => n.charAt(0).toUpperCase() + n.slice(1)))],
  };
}

/**
 * Baari suggestion: picks who should cover the next round based on lowest net balance
 * (or longest cooldown among equals). Deterministic, zero randomness.
 */
export function suggestBaariPayer(params: {
  memberIds: string[];
  netByMember: Record<string, number>;
  lastPaidAtByMember?: Record<string, number>;
}): { memberId: string; reason: "lowest_balance" | "longest_wait" } | null {
  if (params.memberIds.length === 0) return null;
  const sorted = [...params.memberIds].sort((a, b) => {
    const netA = params.netByMember[a] ?? 0;
    const netB = params.netByMember[b] ?? 0;
    if (netA !== netB) return netA - netB;
    const tA = params.lastPaidAtByMember?.[a] ?? 0;
    const tB = params.lastPaidAtByMember?.[b] ?? 0;
    if (tA !== tB) return tA - tB;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const top = sorted[0]!;
  const lowestNet = params.netByMember[top] ?? 0;
  const reason = lowestNet < 0 ? "lowest_balance" : "longest_wait";
  return { memberId: top, reason };
}

/**
 * Calculates stay-day prorated rent (with optional room weight).
 */
export function prorateStayRent(params: {
  monthlyShareMinor: number;
  stayDays: number;
  daysInMonth: number;
}): number {
  const days = Math.max(0, Math.min(params.stayDays, params.daysInMonth));
  const totalDays = Math.max(1, params.daysInMonth);
  return Math.round((params.monthlyShareMinor * days) / totalDays);
}

export interface ParsedSplitwiseRow {
  date: string;
  description: string;
  category: string;
  currency: string;
  costMinor: number;
  memberNetsMinor: Record<string, number>;
}

/**
 * Parses standard Splitwise CSV exports cleanly in memory without external libraries.
 */
export function parseSplitwiseCsv(csvText: string, defaultCurrency = "INR"): ParsedSplitwiseRow[] {
  const rawLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (rawLines.length < 2) return [];

  const splitCsvRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitCsvRow(rawLines[0]!);
  const dateIdx = headers.findIndex((h) => /^date$/i.test(h));
  const descIdx = headers.findIndex((h) => /^description$/i.test(h));
  const catIdx = headers.findIndex((h) => /^category$/i.test(h));
  const costIdx = headers.findIndex((h) => /^cost$/i.test(h));
  const curIdx = headers.findIndex((h) => /^currency$/i.test(h));
  if (dateIdx === -1 || descIdx === -1 || costIdx === -1) return [];

  const memberCols: { idx: number; name: string }[] = [];
  headers.forEach((h, idx) => {
    if (idx !== dateIdx && idx !== descIdx && idx !== catIdx && idx !== costIdx && idx !== curIdx && h) {
      memberCols.push({ idx, name: h });
    }
  });

  const rows: ParsedSplitwiseRow[] = [];
  for (let i = 1; i < rawLines.length; i += 1) {
    const cols = splitCsvRow(rawLines[i]!);
    const date = cols[dateIdx] ?? "";
    const description = cols[descIdx] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !description) continue;
    if (/total balance/i.test(description)) continue;

    const currency = (curIdx >= 0 && cols[curIdx] ? cols[curIdx]! : defaultCurrency).toUpperCase();
    const digits = minorDigits(currency);
    const costNum = Number((cols[costIdx] ?? "0").replaceAll(",", ""));
    if (!Number.isFinite(costNum) || costNum <= 0) continue;
    const costMinor = Math.round(costNum * 10 ** digits);

    const memberNetsMinor: Record<string, number> = {};
    for (const mc of memberCols) {
      const val = Number((cols[mc.idx] ?? "0").replaceAll(",", ""));
      if (Number.isFinite(val) && val !== 0) {
        memberNetsMinor[mc.name] = Math.round(val * 10 ** digits);
      }
    }
    rows.push({
      date,
      description: description.slice(0, 120),
      category: (catIdx >= 0 ? cols[catIdx] : "general") || "general",
      currency,
      costMinor,
      memberNetsMinor,
    });
  }
  return rows;
}

export interface ParsedPaymentAlert {
  merchant: string;
  amountMinor: number;
  currency: string;
  category: OneLineParsedExpense["category"];
  reference?: string;
  date?: string;
}

/**
 * Parses single-transaction GPay / PhonePe / Paytm / Bank debit SMS alerts cleanly without external AI calls.
 * Examples:
 * - "Paid Rs.480.00 to Blue Tokai via UPI Ref 432198765432"
 * - "INR 1,250.00 debited from A/c **1234 on 06-12-26 to VPA swiggy@axisbank Ref No 987654321"
 * - "Sent ₹640 to Third Wave Coffee using GPay"
 */
export function parsePaymentAlertText(raw: string, defaultCurrency = "INR"): ParsedPaymentAlert | null {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 600) return null;

  // Reject clear credit / incoming refund notices so users don't split received transfers by mistake
  if (/\b(?:credited\s+to|received\s+from|you\s+received|has\s+sent\s+you)\b/i.test(cleaned)) {
    return null;
  }

  const looksLikeAlert =
    /\b(paid|sent|debited|spent|upi|vpa|utr|ref(?:\s*no)?|gpay|phonepe|paytm|neft|imps|a\/c|acct|card|txn)\b/i.test(cleaned) ||
    /[₹]|(?:rs\.?|inr)\s*\d/i.test(cleaned);
  if (!looksLikeAlert) return null;

  const amtRe = /(₹|rs\.?|inr|\$|usd|eur|€|gbp|£|aed)\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
  const amtMatch = amtRe.exec(cleaned);
  if (!amtMatch) return null;

  const sym = amtMatch[1]!.toLowerCase();
  const currency =
    sym.includes("₹") || sym.includes("rs") || sym.includes("inr")
      ? "INR"
      : sym.includes("$") || sym.includes("usd")
        ? "USD"
        : sym.includes("€") || sym.includes("eur")
          ? "EUR"
          : sym.includes("£") || sym.includes("gbp")
            ? "GBP"
            : sym.includes("aed")
              ? "AED"
              : defaultCurrency;

  const num = Number(amtMatch[2]!.replaceAll(",", ""));
  if (!Number.isFinite(num) || num <= 0) return null;
  const amountMinor = Math.round(num * 10 ** minorDigits(currency));

  const refMatch = /\b(?:utr|upi\s*ref(?:\s*no)?|ref(?:\s*no)?|txn(?:\s*id)?)\s*[:.#-]?\s*([A-Z0-9]{6,22})/i.exec(cleaned);
  const reference = refMatch?.[1]?.trim();

  // Extract merchant / VPA payee phrase cleanly
  let merchant = "";
  const toMatch =
    /\b(?:paid|sent|transferred|debited(?:\s+for)?)\b.*?\b(?:to|at|towards|vpa)\s+([A-Za-z0-9@._&\-\s]{2,48}?)(?=\s+(?:via|using|on|ref|utr|upi\s*ref|txn|avl|bal|not\s+you|\()|[.;,\n]|$)/i.exec(
      cleaned,
    ) ||
    /\b(?:to\s+vpa|to|at)\s+([A-Za-z0-9@._&\-\s]{2,48}?)(?=\s+(?:via|using|on|ref|utr|upi\s*ref|txn|avl|bal|\()|[.;,\n]|$)/i.exec(
      cleaned,
    );

  if (toMatch?.[1]) {
    merchant = toMatch[1]
      .replace(/^(?:vpa\s+|m\/s\s+)/i, "")
      .replace(/@[a-z0-9._-]+$/i, (handle) => ` (${handle.slice(1)})`)
      .replace(/\s+/g, " ")
      .trim();
  }
  if (!merchant || /^\d+$/.test(merchant)) {
    merchant = "UPI / Card Spend";
  }

  let date: string | undefined;
  const dateMatch = /\b(\d{2})[-/](\d{2})[-/](\d{2,4})\b/.exec(cleaned);
  if (dateMatch) {
    const dd = dateMatch[1]!;
    const mm = dateMatch[2]!;
    const yyyy = dateMatch[3]!.length === 2 ? `20${dateMatch[3]}` : dateMatch[3]!;
    const dNum = Number(dd);
    const mNum = Number(mm);
    if (dNum >= 1 && dNum <= 31 && mNum >= 1 && mNum <= 12) {
      date = `${yyyy}-${mm}-${dd}`;
    }
  }

  return {
    merchant: merchant.slice(0, 80),
    amountMinor,
    currency,
    category: inferCategory(`${cleaned} ${merchant}`.toLowerCase()),
    ...(reference ? { reference } : {}),
    ...(date ? { date } : {}),
  };
}

export interface ParsedBatchPaymentAlert extends ParsedPaymentAlert {
  id: string;
  rawLine: string;
  date: string;
}

/**
 * Splits multi-line pasted SMS alerts, WhatsApp forward logs, or GPay/PhonePe statement lines
 * into deduplicated debit items ready for batch import.
 */
export function parseBatchPaymentAlerts(raw: string, defaultCurrency = "INR"): ParsedBatchPaymentAlert[] {
  const blocks = raw
    .split(/\r?\n(?:\s*\r?\n)?|(?=\b(?:INR|Rs\.?|₹)\s*\d[\d,]*(?:\.\d{1,2})?\s+(?:debited|paid|sent)\b)/gi)
    .map((b) => b.replace(/\s+/g, " ").trim())
    .filter((b) => b.length >= 6);

  const fallbackDate = new Date().toISOString().slice(0, 10);
  const seen = new Set<string>();
  const results: ParsedBatchPaymentAlert[] = [];

  for (const line of blocks) {
    const parsed = parsePaymentAlertText(line, defaultCurrency);
    if (!parsed) continue;
    const date = parsed.date ?? fallbackDate;
    const dedupKey = parsed.reference
      ? `ref:${parsed.reference.toLowerCase()}`
      : `sig:${date}:${parsed.currency}:${parsed.amountMinor}:${parsed.merchant.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    results.push({
      ...parsed,
      id: `sms_${results.length + 1}_${Math.abs(dedupKey.split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0)).toString(36)}`,
      date,
      rawLine: line.slice(0, 180),
    });
  }

  return results;
}

