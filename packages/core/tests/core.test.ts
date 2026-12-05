import { describe, expect, it } from "vitest";
import {
  exactSplitIsValid,
  formatMoney,
  netBalances,
  pairwiseDebts,
  parseAmount,
  simplifyDebts,
  splitByPercent,
  splitByWeights,
  splitEqual,
  splitItemized,
  type LedgerExpense,
} from "../src";

describe("money", () => {
  it("parses without float error", () => {
    expect(parseAmount("0.29", "INR")).toBe(29);
    expect(parseAmount("1,250.5", "INR")).toBe(125050);
    expect(parseAmount("1500", "JPY")).toBe(1500);
    expect(parseAmount("1.234", "KWD")).toBe(1234);
    expect(parseAmount("150.75", "PKR")).toBe(15075);
    expect(parseAmount("0", "INR")).toBeNull();
    expect(parseAmount("-5", "INR")).toBeNull();
  });

  it("formats with Indian grouping and drops .00", () => {
    expect(formatMoney(12345600, "INR", "en")).toBe("₹1,23,456");
    expect(formatMoney(12345650, "INR", "en")).toBe("₹1,23,456.50");
    expect(formatMoney(1500, "JPY", "en")).toBe("¥1,500");
    expect(formatMoney(15075, "PKR", "en")).toContain("150.75");
  });
});

describe("splits", () => {
  it("splits equally with deterministic remainder", () => {
    expect(splitEqual(1000, 3)).toEqual([334, 333, 333]);
  });

  it("splits by weights and percent", () => {
    expect(splitByWeights(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitByPercent(10000, [33.33, 33.33, 33.34])).toEqual([3333, 3333, 3334]);
    expect(exactSplitIsValid(1000, [600, 400])).toBe(true);
  });

  it("splits itemized OCR receipts with proportional tax", () => {
    const res = splitItemized(
      ["a", "b", "c"],
      [
        { priceMinor: 10000, memberIds: ["a", "b"] },
        { priceMinor: 10000, memberIds: ["c"] },
      ],
      2000,
    );
    expect(res).toEqual({ a: 5500, b: 5500, c: 11000 });
  });
});

describe("simplify", () => {
  it("simplifies multi-payer expenses into minimum transfers", () => {
    const net = netBalances(
      [{ paid: { a: 25000, b: 15000, c: 0 }, owed: { a: 13334, b: 13333, c: 13333 } }],
      [],
    );
    expect(simplifyDebts(net)).toEqual([
      { from: "c", to: "a", amount: 11666 },
      { from: "c", to: "b", amount: 1667 },
    ]);
  });

  it("nets pairwise debts when simplify is off", () => {
    const expenses: LedgerExpense[] = [
      { paid: { a: 200 }, owed: { a: 100, b: 100 } },
      { paid: { b: 80 }, owed: { a: 40, b: 40 } },
    ];
    expect(pairwiseDebts(expenses, [])).toEqual([{ from: "b", to: "a", amount: 60 }]);
  });
});
