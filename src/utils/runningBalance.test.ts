import { describe, expect, it } from "vitest";
import { runningTotals } from "./runningBalance";

const t = (transaction_id: number, collection_date: string, amount: number, over: Record<string, unknown> = {}) =>
  ({ transaction_id, customer_id: 1, collection_date, amount, payment_mode: "CASH", payment_status: "PAID", ...over }) as never;

describe("runningTotals", () => {
  it("EDI: oldest first, whatever order the list comes in (RT-01)", () => {
    const m = runningTotals([t(3, "2026-11-03", 500), t(1, "2026-11-01", 1000), t(2, "2026-11-02", 500)], "edi", { loanAmount: 10000, outstandingNow: 8000 });
    expect(m.get(1)).toEqual({ paid: 1000, balance: 9000 });
    expect(m.get(2)).toEqual({ paid: 1500, balance: 8500 });
    expect(m.get(3)).toEqual({ paid: 2000, balance: 8000 });
  });

  it("EDI: an unpaid row moves nothing; overpaid goes below zero (RT-02)", () => {
    const m = runningTotals([t(1, "2026-11-01", 900), t(2, "2026-11-02", 500, { payment_status: "UNPAID" }), t(3, "2026-11-03", 300)], "edi", { loanAmount: 1000, outstandingNow: -200 });
    expect(m.get(2)).toEqual({ paid: 900, balance: 100 });
    expect(m.get(3)).toEqual({ paid: 1200, balance: -200 });
  });

  it("same date: in the order they were entered (RT-03)", () => {
    const m = runningTotals([t(9, "2026-11-01", 100), t(4, "2026-11-01", 200)], "edi", { loanAmount: 1000, outstandingNow: 700 });
    expect(m.get(4)!.paid).toBe(200);
    expect(m.get(9)!.paid).toBe(300);
  });

  it("IOP: interest adds to total paid; only principal moves the balance, counted back from today's outstanding (RT-04)", () => {
    const m = runningTotals([
      t(1, "2026-10-01", 600),
      t(2, "2026-10-11", 600, { principal_amount: 5000 }),
      t(3, "2026-10-21", 600, { payment_status: "UNPAID", principal_amount: 0 }),
      t(4, "2026-10-31", 400, { principal_amount: 2000 }),
    ], "iop", { loanAmount: 50000, outstandingNow: 40000 });           // 3,000 more principal was entered by hand earlier
    expect(m.get(1)).toEqual({ paid: 600, balance: 47000 });
    expect(m.get(2)).toEqual({ paid: 1200, balance: 42000 });
    expect(m.get(3)).toEqual({ paid: 1200, balance: 42000 });
    expect(m.get(4)).toEqual({ paid: 1600, balance: 40000 });          // the newest row = the Outstanding card
  });

  it("no transactions: nothing (RT-05)", () => {
    expect(runningTotals([], "edi", { loanAmount: 1000, outstandingNow: 1000 }).size).toBe(0);
  });
});
