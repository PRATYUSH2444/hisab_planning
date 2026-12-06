export const CURRENCY_DIGITS: Readonly<Record<string, number>> = {
  AED: 2, AFN: 0, ALL: 0, AMD: 2, ANG: 2, AOA: 2, ARS: 2, AUD: 2, AWG: 2, AZN: 2,
  BAM: 2, BBD: 2, BDT: 2, BGN: 2, BHD: 3, BIF: 0, BMD: 2, BND: 2, BOB: 2, BRL: 2,
  BSD: 2, BTN: 2, BWP: 2, BYN: 2, BZD: 2, CAD: 2, CDF: 2, CHF: 2, CLP: 0, CNY: 2,
  COP: 0, CRC: 2, CUC: 2, CUP: 2, CVE: 2, CZK: 2, DJF: 0, DKK: 2, DOP: 2, DZD: 2,
  EGP: 2, ERN: 2, ETB: 2, EUR: 2, FJD: 2, FKP: 2, GBP: 2, GEL: 2, GHS: 2, GIP: 2,
  GMD: 2, GNF: 0, GTQ: 2, GYD: 2, HKD: 2, HNL: 2, HRK: 2, HTG: 2, HUF: 0, IDR: 0,
  ILS: 2, INR: 2, IQD: 0, IRR: 0, ISK: 0, JMD: 2, JOD: 3, JPY: 0, KES: 2, KGS: 2,
  KHR: 2, KMF: 0, KPW: 0, KRW: 0, KWD: 3, KYD: 2, KZT: 2, LAK: 0, LBP: 0, LKR: 2,
  LRD: 2, LSL: 2, LYD: 3, MAD: 2, MDL: 2, MGA: 0, MKD: 2, MMK: 0, MNT: 2, MOP: 2,
  MRU: 2, MUR: 2, MVR: 2, MWK: 2, MXN: 2, MYR: 2, MZN: 2, NAD: 2, NGN: 2, NIO: 2,
  NOK: 2, NPR: 2, NZD: 2, OMR: 3, PAB: 2, PEN: 2, PGK: 2, PHP: 2, PKR: 2, PLN: 2,
  PYG: 0, QAR: 2, RON: 2, RSD: 2, RUB: 2, RWF: 0, SAR: 2, SBD: 2, SCR: 2, SDG: 2,
  SEK: 2, SGD: 2, SHP: 2, SLE: 2, SLL: 0, SOS: 0, SRD: 2, SSP: 2, STN: 2, SVC: 2,
  SYP: 0, SZL: 2, THB: 2, TJS: 2, TMT: 2, TND: 3, TOP: 2, TRY: 2, TTD: 2, TWD: 2,
  TZS: 2, UAH: 2, UGX: 0, USD: 2, UYU: 2, UZS: 2, VES: 2, VND: 0, VUV: 0, WST: 2,
  XAF: 0, XCD: 2, XCG: 2, XOF: 0, XPF: 0, YER: 0, ZAR: 2, ZMW: 2, ZWG: 2, ZWL: 2,
};

export const DEFAULT_CURRENCY = "INR";
export const CURRENCY_CODES = Object.keys(CURRENCY_DIGITS);

export function isCurrency(code: string): boolean {
  return Object.hasOwn(CURRENCY_DIGITS, code);
}

/**
 * Curated baseline units per 1 USD used when offline or before live daily FX refresh.
 */
export const FALLBACK_FX_RATES_USD: Readonly<Record<string, number>> = {
  USD: 1,
  INR: 85.0,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.6725,
  SGD: 1.34,
  THB: 34.2,
  JPY: 151.0,
  AUD: 1.54,
  CAD: 1.4,
  MYR: 4.44,
  CHF: 0.88,
  CNY: 7.25,
  HKD: 7.78,
  KRW: 1405,
  VND: 25400,
  IDR: 15900,
  LKR: 292,
  NPR: 136,
  SAR: 3.75,
  QAR: 3.64,
  KWD: 0.307,
  OMR: 0.385,
  BHD: 0.376,
  NZD: 1.69,
  TRY: 34.7,
};

/**
 * Returns how many major units of `toCurrency` equal 1 major unit of `fromCurrency`.
 */
export function getFxRate(
  fromCurrency: string,
  toCurrency: string,
  perUsdRates?: Readonly<Record<string, number>> | null,
): number | null {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();
  if (!from || !to) return null;
  if (from === to) return 1;
  const lookup = (code: string) => {
    const live = perUsdRates?.[code];
    if (typeof live === "number" && Number.isFinite(live) && live > 0) return live;
    const fb = FALLBACK_FX_RATES_USD[code];
    return typeof fb === "number" && Number.isFinite(fb) && fb > 0 ? fb : null;
  };
  const fromPerUsd = lookup(from);
  const toPerUsd = lookup(to);
  if (!fromPerUsd || !toPerUsd) return null;
  return Number((toPerUsd / fromPerUsd).toFixed(6));
}

/**
 * Converts an integer minor amount from `fromCurrency` to `toCurrency` using `rate`
 * (where 1 major unit of `fromCurrency` = `rate` major units of `toCurrency`).
 */
export function convertMinorAmount(
  amountMinor: number,
  fromCurrency: string,
  toCurrency: string,
  rate: number,
): number {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();
  if (from === to) return amountMinor;
  if (!Number.isFinite(rate) || rate <= 0) return amountMinor;
  const dFrom = CURRENCY_DIGITS[from] ?? 2;
  const dTo = CURRENCY_DIGITS[to] ?? 2;
  const majorAbs = Math.abs(amountMinor) / 10 ** dFrom;
  const converted = Math.round(majorAbs * rate * 10 ** dTo);
  return amountMinor < 0 ? -converted : converted;
}

/**
 * Aggregates a multi-currency net map into `targetCurrency` using cached/fallback FX rates.
 */
export function convertNetsToCurrency(
  nets: Readonly<Record<string, number>>,
  targetCurrency: string,
  perUsdRates?: Readonly<Record<string, number>> | null,
): {
  totalMinor: number;
  convertedCurrencies: string[];
  unconvertedCurrencies: string[];
} {
  const target = targetCurrency.trim().toUpperCase();
  let totalMinor = 0;
  const convertedCurrencies: string[] = [];
  const unconvertedCurrencies: string[] = [];

  for (const [cur, val] of Object.entries(nets)) {
    if (!val) continue;
    const upper = cur.trim().toUpperCase();
    if (upper === target) {
      totalMinor += val;
      continue;
    }
    const rate = getFxRate(upper, target, perUsdRates);
    if (rate !== null) {
      totalMinor += convertMinorAmount(val, upper, target, rate);
      convertedCurrencies.push(upper);
    } else {
      unconvertedCurrencies.push(upper);
    }
  }
  return { totalMinor, convertedCurrencies, unconvertedCurrencies };
}
