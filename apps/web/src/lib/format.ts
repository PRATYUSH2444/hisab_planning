import type { PaymentMethod, PaymentRail } from "@hisab/contracts";
import { numberLocale } from "@hisab/core";

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function firstName(name: string): string {
  return name.split(" ")[0] ?? name;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function formatDay(iso: string, lang: string, opts: Intl.DateTimeFormatOptions = {}): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(numberLocale(lang), { day: "numeric", month: "short", ...opts }).format(
    new Date(y!, m! - 1, d!),
  );
}

export function formatMonth(iso: string, lang: string): string {
  const [y, m] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(numberLocale(lang), { month: "long", year: "numeric" }).format(
    new Date(y!, m! - 1, 1),
  );
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatDateRange(startIso: string | null | undefined, endIso: string | null | undefined, lang: string): string | null {
  if (!startIso && !endIso) return null;
  if (startIso && !endIso) return formatDay(startIso, lang, { year: "numeric" });
  if (!startIso && endIso) return formatDay(endIso, lang, { year: "numeric" });
  if (startIso === endIso) return formatDay(startIso!, lang, { year: "numeric" });
  const [sy, sm, sd] = startIso!.split("-").map(Number);
  const [ey, em, ed] = endIso!.split("-").map(Number);
  const sDate = new Date(sy!, sm! - 1, sd!);
  const eDate = new Date(ey!, em! - 1, ed!);
  const locale = numberLocale(lang);
  if (sy === ey) {
    const sStr = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(sDate);
    const eStr = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(eDate);
    return `${sStr} – ${eStr}`;
  }
  const sStr = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(sDate);
  const eStr = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(eDate);
  return `${sStr} – ${eStr}`;
}

export function formatTimestamp(ms: number, lang: string): string {
  return new Intl.DateTimeFormat(numberLocale(lang), { day: "numeric", month: "short" }).format(new Date(ms));
}

export function relativeTime(ms: number, lang: string): string {
  const diffSec = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(numberLocale(lang), { numeric: "auto" });
  if (abs < 60) return rtf.format(diffSec, "second");
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, "minute");
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return rtf.format(diffHr, "hour");
  return rtf.format(Math.round(diffHr / 24), "day");
}

export const RAIL_LABEL: Record<PaymentRail, string> = {
  upi: "UPI",
  esewa: "eSewa",
  khalti: "Khalti",
  fonepay: "Fonepay",
  bank: "Bank",
  other: "Other",
};

export function defaultRailForCurrency(currency: string): PaymentRail {
  return currency === "NPR" ? "esewa" : currency === "INR" ? "upi" : "bank";
}

export function railPlaceholder(rail: PaymentRail): string {
  switch (rail) {
    case "upi":
      return "yourname@okaxis";
    case "esewa":
      return "98XXXXXXXX (eSewa ID)";
    case "khalti":
      return "98XXXXXXXX (Khalti ID)";
    case "fonepay":
      return "Fonepay ID / Phone";
    case "bank":
      return "Bank A/C or Handle";
    default:
      return "Payment ID / Handle";
  }
}

export function methodsForCurrency(currency: string): PaymentMethod[] {
  if (currency === "NPR") return ["esewa", "khalti", "fonepay", "cash", "bank", "other"];
  if (currency === "INR") return ["upi", "cash", "bank", "esewa", "khalti", "other"];
  return ["bank", "cash", "upi", "esewa", "khalti", "other"];
}

export function buildWhatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
