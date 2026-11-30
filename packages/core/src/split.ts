export function splitEqual(total: number, n: number): number[] {
  if (n <= 0) throw new Error("splitEqual needs at least one person");
  const base = Math.floor(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

export function splitByWeights(total: number, weights: number[]): number[] {
  if (weights.some((w) => !Number.isInteger(w) || w < 0)) {
    throw new Error("weights must be non-negative integers");
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) throw new Error("weights must not all be zero");
  if (!Number.isSafeInteger(total * sum)) throw new Error("amount too large to split");

  const shares = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - shares.reduce((a, b) => a + b, 0);
  const order = weights
    .map((w, i) => ({ i, rem: (total * w) % sum }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left === 0) break;
    if (weights[i] === 0) continue;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
}

export function splitByPercent(total: number, percents: number[]): number[] {
  const bps = percents.map((p) => Math.round(p * 100));
  if (bps.some((b) => b < 0)) throw new Error("percentages must not be negative");
  if (bps.reduce((a, b) => a + b, 0) !== 10_000) throw new Error("percentages must add up to 100");
  return splitByWeights(total, bps);
}

export function exactSplitIsValid(total: number, amounts: number[]): boolean {
  return (
    amounts.every((a) => Number.isInteger(a) && a >= 0) &&
    amounts.reduce((a, b) => a + b, 0) === total
  );
}

/**
 * Itemized Receipt OCR split: each item's price is split equally among its
 * assigned members, then tax/service charge is distributed proportionally.
 */
export function splitItemized(
  members: string[],
  items: { priceMinor: number; memberIds: string[] }[],
  taxMinor: number,
): Record<string, number> {
  const subtotals = new Map<string, number>(members.map((m) => [m, 0]));
  for (const item of items) {
    const valid = item.memberIds.filter((id) => subtotals.has(id));
    if (valid.length === 0 || item.priceMinor <= 0) continue;
    const parts = splitEqual(item.priceMinor, valid.length);
    valid.forEach((id, i) => subtotals.set(id, (subtotals.get(id) ?? 0) + parts[i]!));
  }
  const weights = members.map((m) => subtotals.get(m) ?? 0);
  const subtotalSum = weights.reduce((a, b) => a + b, 0);
  if (taxMinor > 0 && subtotalSum > 0) {
    const taxShares = splitByWeights(taxMinor, weights);
    members.forEach((m, i) => subtotals.set(m, (subtotals.get(m) ?? 0) + taxShares[i]!));
  }
  return Object.fromEntries(subtotals);
}
