import { describe, expect, it } from "vitest";
import { parseOneLineExpense, parseSplitwiseCsv, prorateStayRent, suggestBaariPayer } from "../src/finalFeatures";

describe("Phase Final core helpers", () => {
  it("parses English and Hinglish one-line expense entries cleanly", () => {
    const a = parseOneLineExpense("dinner 1200 with rahul priya");
    expect(a).toEqual({
      description: "Dinner",
      amountMinor: 120000,
      currency: "INR",
      category: "food",
      friendNames: ["Rahul", "Priya"],
    });

    const b = parseOneLineExpense("chai 150 rahul aman ke sath");
    expect(b).toEqual({
      description: "Chai",
      amountMinor: 15000,
      currency: "INR",
      category: "food",
      friendNames: ["Rahul", "Aman"],
    });
  });

  it("picks deterministic Baari payer by lowest net balance then wait time", () => {
    const pick = suggestBaariPayer({
      memberIds: ["u1", "u2", "u3"],
      netByMember: { u1: 50000, u2: -30000, u3: -10000 },
    });
    expect(pick).toEqual({ memberId: "u2", reason: "lowest_balance" });
  });

  it("prorates stay-day rent cleanly", () => {
    expect(prorateStayRent({ monthlyShareMinor: 1000000, stayDays: 15, daysInMonth: 30 })).toBe(500000);
  });

  it("parses Splitwise CSV rows into minor unit drafts", () => {
    const csv = `Date,Description,Category,Cost,Currency,Alice,Bob
2026-11-20,Goa Dinner,Food & drink,1200.00,INR,600.00,-600.00
2026-11-25,Total balance,,0.00,INR,0,0`;
    const rows = parseSplitwiseCsv(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      date: "2026-11-20",
      description: "Goa Dinner",
      category: "Food & drink",
      currency: "INR",
      costMinor: 120000,
      memberNetsMinor: { Alice: 60000, Bob: -60000 },
    });
  });
});
