import { CURRENCY_DIGITS } from "./currencies";

export const MAX_AMOUNT_MINOR = 100_000_000_000;

export function minorDigits(currency: string): number {
  return CURRENCY_DIGITS[currency] ?? 2;
}

export function parseAmount(input: string, currency: string): number | null {
  const digits = minorDigits(currency);
  const cleaned = input.replace(/[,\s]/g, "");
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) return null;
  const whole = match[1]!;
  const frac = match[2] ?? "";
  if (frac.length > digits) return null;
  const minor = Number(whole + frac.padEnd(digits, "0"));
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_AMOUNT_MINOR) return null;
  return minor;
}

export function amountToText(minor: number, currency: string): string {
  const digits = minorDigits(currency);
  const text = (minor / 10 ** digits).toFixed(digits);
  return digits > 0 ? text.replace(/\.?0+$/, "") : text;
}

export function numberLocale(lang: string): string {
  return lang === "hi" ? "hi-IN" : lang === "ne" ? "ne-NP" : "en-IN";
}

export function formatMoney(
  minor: number,
  currency: string,
  lang: string,
  opts: { signed?: boolean; compact?: boolean } = {},
): string {
  const digits = minorDigits(currency);
  const value = minor / 10 ** digits;
  const whole = minor % 10 ** digits === 0;
  return new Intl.NumberFormat(numberLocale(lang), {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole || opts.compact ? 0 : digits,
    maximumFractionDigits: opts.compact ? 0 : digits,
    signDisplay: opts.signed ? "exceptZero" : "auto",
  }).format(value);
}

export function currencyName(code: string, lang: string): string {
  try {
    return new Intl.DisplayNames([lang], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function currencySymbol(code: string, lang: string): string {
  const part = new Intl.NumberFormat(numberLocale(lang), {
    style: "currency",
    currency: code,
    currencyDisplay: "narrowSymbol",
  })
    .formatToParts(0)
    .find((p) => p.type === "currency");
  return part?.value ?? code;
}
