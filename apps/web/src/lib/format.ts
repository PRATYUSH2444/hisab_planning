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
