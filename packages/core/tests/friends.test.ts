import { describe, expect, it } from "vitest";
import { advanceRecurringDate, aggregateFriendLedgers, canonicalFriendKey, computeLoanMetrics } from "../src/friends";
import { netBalances } from "../src/simplify";

describe("friend ledger & loan aggregation invariants", () => {
  it("conserves exact net balances across multiple currencies and groups", () => {
    const groups = [
      {
        id: "g1",
        name: "Flat 302",
        simplify: true,
        members: [
          { id: "m1", userId: "u_me", email: "me@x.com", name: "Me" },
          { id: "m2", userId: "u_a", email: "a@x.com", name: "Aarav" },
          { id: "m3", userId: null, email: "b@x.com", name: "Bhavya" },
        ],
        expenses: [
          {
            currency: "INR",
            shares: [
              { memberId: "m1", paid: 90000, owed: 30000 },
              { memberId: "m2", paid: 0, owed: 30000 },
              { memberId: "m3", paid: 0, owed: 30000 },
            ],
          },
          {
            currency: "USD",
            shares: [
              { memberId: "m2", paid: 2000, owed: 1000 },
              { memberId: "m1", paid: 0, owed: 1000 },
            ],
          },
        ],
        settlements: [{ currency: "INR", from: "m2", to: "m1", amount: 10000 }],
      },
    ];

    const ledgers = aggregateFriendLedgers({
      viewerUserId: "u_me",
      viewerEmail: "me@x.com",
      groups,
      loans: [],
    });

    // Conservation check per currency against direct group netBalances
    const inrNet = netBalances(
      groups[0]!.expenses
        .filter((e) => e.currency === "INR")
        .map((e) => ({
          paid: Object.fromEntries(e.shares.map((s) => [s.memberId, s.paid])),
          owed: Object.fromEntries(e.shares.map((s) => [s.memberId, s.owed])),
        })),
      groups[0]!.settlements.filter((s) => s.currency === "INR"),
    ).get("m1");

    const friendInrSum = ledgers.reduce((sum, f) => sum + (f.nets["INR"] ?? 0), 0);
    const friendUsdSum = ledgers.reduce((sum, f) => sum + (f.nets["USD"] ?? 0), 0);

    expect(friendInrSum).toBe(inrNet);
    expect(friendInrSum).toBe(50000);
    expect(friendUsdSum).toBe(-1000);
  });

  it("merges email placeholder identities when emailToUserId resolves and isolates unconfirmed loans", () => {
    const emailMap = new Map([["friend@x.com", "u_friend"]]);
    const keySeat = canonicalFriendKey({ email: "friend@x.com", name: "Seat Friend" }, emailMap);
    const keyUser = canonicalFriendKey({ userId: "u_friend", name: "Real Friend" }, emailMap);
    expect(keySeat).toBe(keyUser);

    const ledgers = aggregateFriendLedgers({
      viewerUserId: "u_me",
      viewerEmail: "me@x.com",
      emailToUserId: emailMap,
      groups: [
        {
          id: "g1",
          name: "Coffee Squad",
          simplify: false,
          members: [
            { id: "m1", userId: "u_me", email: "me@x.com", name: "Me" },
            { id: "m2", userId: null, email: "friend@x.com", name: "Seat Friend" },
          ],
          expenses: [
            {
              currency: "INR",
              shares: [
                { memberId: "m1", paid: 50000, owed: 25000 },
                { memberId: "m2", paid: 0, owed: 25000 },
              ],
            },
          ],
          settlements: [],
        },
      ],
      loans: [
        {
          id: "l1",
          lenderUserId: "u_me",
          borrowerUserId: "u_friend",
          lenderName: "Me",
          borrowerName: "Real Friend",
          lenderEmail: "me@x.com",
          borrowerEmail: "friend@x.com",
          currency: "INR",
          principal: 100000,
          repaidMinor: 40000,
          forgivenMinor: 10000,
          note: "Hostel deposit",
          dueDate: "2026-12-20",
          confirmedByCounterparty: true,
          status: "active",
        },
        {
          id: "l2",
          lenderUserId: "u_me",
          borrowerUserId: "u_friend",
          lenderName: "Me",
          borrowerName: "Real Friend",
          lenderEmail: "me@x.com",
          borrowerEmail: "friend@x.com",
          currency: "INR",
          principal: 50000,
          repaidMinor: 0,
          forgivenMinor: 0,
          note: "Unconfirmed cash",
          dueDate: null,
          confirmedByCounterparty: false,
          status: "pending_confirm",
        },
      ],
    });

    expect(ledgers).toHaveLength(1);
    const friend = ledgers[0]!;
    // 25000 from group + (100000 - 40000 - 10000 = 50000) confirmed loan; unconfirmed l2 excluded from net!
    expect(friend.nets["INR"]).toBe(75000);
    expect(friend.confirmedLoanCount).toBe(1);
    expect(friend.unconfirmedLoanCount).toBe(1);
  });

  it("computes remaining loan balance cleanly including overpayment check and forgiveness", () => {
    expect(computeLoanMetrics({ principal: 50000, repaidMinor: 20000, forgivenMinor: 10000 })).toEqual({
      remainingMinor: 20000,
      settled: false,
      overpaidMinor: 0,
    });
    expect(computeLoanMetrics({ principal: 50000, repaidMinor: 30000, forgivenMinor: 20000 })).toEqual({
      remainingMinor: 0,
      settled: true,
      overpaidMinor: 0,
    });
    expect(computeLoanMetrics({ principal: 50000, repaidMinor: 55000, forgivenMinor: 0 })).toEqual({
      remainingMinor: 0,
      settled: true,
      overpaidMinor: 5000,
    });
  });

  it("advances weekly & monthly recurring dates safely including month-end clamping", () => {
    expect(advanceRecurringDate("2026-12-01", "weekly", 2)).toBe("2026-12-08");
    expect(advanceRecurringDate("2026-01-31", "monthly", 31)).toBe("2026-02-28");
    expect(advanceRecurringDate("2026-02-28", "monthly", 31)).toBe("2026-03-31");
  });
});
