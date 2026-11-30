/** Actions: what still has to be sent between accounts. AT-01 ... AT-07. */
import { describe, expect, it } from "vitest";
import { pendingTransfers } from "./actionTransfers";
import type { PersonalAction } from "@/types";

let id = 0;
const a = (from: string | null, to: string | null, amount: number, is_done = false): PersonalAction => ({ id: ++id, action: "x", from_account: from, to_account: to, amount, balance: null, is_done });

describe("pendingTransfers", () => {
  it("adds the pending actions up per From -> To, biggest first (AT-01)", () => {
    const { total } = pendingTransfers([a("Bank A", "Bank B", 7000), a("Bank A", "Bank B", 25560), a("Bank C", "Lender", 17000), a("Bank A", "Bank B", 20000)]);
    expect(total).toEqual([{ from: "Bank A", to: "Bank B", amount: 52560, count: 3 }, { from: "Bank C", to: "Lender", amount: 17000, count: 1 }]);
  });

  it("leaves out done actions and zero amounts (AT-02)", () => {
    const { total, skipped } = pendingTransfers([a("Bank A", "Bank B", 500, true), a("Bank A", "Bank B", 0), a("Bank A", "Bank B", 300)]);
    expect(total).toEqual([{ from: "Bank A", to: "Bank B", amount: 300, count: 1 }]);
    expect(skipped).toBe(0);
  });

  it("matches account names ignoring case and extra spaces (AT-03)", () => {
    const { total } = pendingTransfers([a("Gu ICICI", "Amma", 5000), a(" GU  icici ", "amma", 1000)]);
    expect(total).toEqual([{ from: "Gu ICICI", to: "Amma", amount: 6000, count: 2 }]);
  });

  it("nets money going both ways: only the difference is sent, in the bigger direction (AT-04)", () => {
    const { total, net } = pendingTransfers([a("Bank A", "Bank C", 55100), a("Bank C", "Bank A", 4000), a("Bank C", "Bank A", 1100)]);
    expect(total).toHaveLength(2);
    expect(net).toEqual([{ from: "Bank A", to: "Bank C", amount: 50000, count: 3, offset: 5100 }]);
    const flipped = pendingTransfers([a("Bank A", "Bank C", 1000), a("Bank C", "Bank A", 3000)]).net;
    expect(flipped).toEqual([{ from: "Bank C", to: "Bank A", amount: 2000, count: 2, offset: 1000 }]);
  });

  it("two equal opposite amounts cancel out and nothing is sent (AT-05)", () => {
    const { total, net } = pendingTransfers([a("Bank A", "Bank B", 2500), a("Bank B", "Bank A", 2500)]);
    expect(total).toHaveLength(2);
    expect(net).toEqual([]);
  });

  it("an action with no From or To (or the same account twice) is counted as skipped, not sent anywhere (AT-06)", () => {
    const { total, net, skipped } = pendingTransfers([a(null, "Bank B", 100), a("Bank A", "", 200), a("Bank A", "bank a", 300), a("Bank A", "Bank B", 50)]);
    expect(skipped).toBe(3);
    expect(total).toEqual([{ from: "Bank A", to: "Bank B", amount: 50, count: 1 }]);
    expect(net).toEqual([{ from: "Bank A", to: "Bank B", amount: 50, count: 1 }]);
  });

  it("pairs with no opposite action are unchanged in the net list, and decimals do not drift (AT-07)", () => {
    const { net } = pendingTransfers([a("Bank A", "Bank B", 0.1), a("Bank A", "Bank B", 0.2), a("Bank C", "Bank D", 10)]);
    expect(net.map((t) => [t.from, t.amount, t.offset])).toEqual([["Bank C", 10, undefined], ["Bank A", 0.3, undefined]]);
  });
});
