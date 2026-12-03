import { minorDigits } from "./money";

export interface OneLineParsedExpense {
  description: string;
  amountMinor: number;
  currency: string;
  category: "food" | "travel" | "stay" | "rent" | "utilities" | "shopping" | "entertainment" | "fuel" | "groceries" | "general";
  friendNames: string[];
}

function inferCategory(lower: string): OneLineParsedExpense["category"] {
  if (/\b(chai|coffee|lunch|dinner|breakfast|biryani|pizza|momo|maggi|snacks|food|cafe|thali|dosa)\b/.test(lower)) {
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
