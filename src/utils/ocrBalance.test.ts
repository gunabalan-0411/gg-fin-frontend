/** OCR review: balance after the day's entries. OB-01 ... OB-05. */
import { describe, expect, it } from "vitest";
import { balanceAfterDay, type BalanceRow } from "./ocrBalance";

const r = (over: Partial<BalanceRow>): BalanceRow => ({ customer_id: 1011, product_type: "EDI", is_paid: true, amount: 200, ...over });

describe("balanceAfterDay", () => {
  it("EDI: the collection comes off the current balance (OB-01)", () => {
    const row = r({});
    expect(balanceAfterDay(row, [row], 79145)).toBe(78945);
  });

  it("two rows of the same customer both come off; other customers and the other product do not (OB-02)", () => {
    const a = r({ amount: 200 }), b = r({ amount: 300 }), other = r({ customer_id: 5, amount: 999 }), iopSameId = r({ product_type: "IOP", amount: 777, principal: 777 });
    expect(balanceAfterDay(a, [a, b, other, iopSameId], 10000)).toBe(9500);
    expect(balanceAfterDay(b, [a, b, other, iopSameId], 10000)).toBe(9500);
  });

  it("IOP: only the principal part reduces the balance, the interest does not (OB-03)", () => {
    const interestOnly = r({ product_type: "IOP", amount: 3000 });
    const split = r({ product_type: "IOP", amount: 10000, principal: 9500 });
    expect(balanceAfterDay(interestOnly, [interestOnly], 97000)).toBe(97000);
    expect(balanceAfterDay(split, [split], 97000)).toBe(87500);
  });

  it("an unpaid online row (waiting for UPI) is not counted yet (OB-04)", () => {
    const row = r({ is_paid: false });
    expect(balanceAfterDay(row, [row], 5000)).toBe(5000);
  });

  it("no customer or no known balance: nothing to show (OB-05)", () => {
    expect(balanceAfterDay(r({ customer_id: null }), [], 5000)).toBeNull();
    expect(balanceAfterDay(r({}), [], null)).toBeNull();
  });
});
