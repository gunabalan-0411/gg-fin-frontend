// The customer's transaction list (click a name on the Customers page): what had been paid in total, and what was still owed, as of each
// transaction. Worked out oldest first (date, then the order they were entered); only PAID rows move the figures.
//  - EDI: total paid = the paid amounts so far; balance = loan - that (the same rule as the Outstanding card).
//  - IOP: the amount is the interest, so total paid = the interest paid so far; the balance moves only by the PRINCIPAL a payment carried.
//    It is counted back from today's outstanding (which may also hold principal entered by hand), so the newest row equals the card.
import type { EdiTransaction, IopTransaction, ProductType } from "@/types";

export interface Running { paid: number; balance: number }

const round2 = (n: number) => Math.round(n * 100) / 100;

export function runningTotals(
  txns: (EdiTransaction | IopTransaction)[],
  product: ProductType,
  { loanAmount, outstandingNow }: { loanAmount: number; outstandingNow: number },
): Map<number, Running> {
  const ordered = [...txns].sort((a, b) =>
    a.collection_date === b.collection_date ? a.transaction_id - b.transaction_id : a.collection_date < b.collection_date ? -1 : 1);
  const principalOf = (t: EdiTransaction | IopTransaction) => (t.payment_status === "PAID" ? Number((t as IopTransaction).principal_amount ?? 0) || 0 : 0);
  const principalTotal = product === "iop" ? ordered.reduce((s, t) => s + principalOf(t), 0) : 0;

  const out = new Map<number, Running>();
  let paid = 0;
  let principal = 0;
  for (const t of ordered) {
    if (t.payment_status === "PAID") paid += Number(t.amount) || 0;
    principal += product === "iop" ? principalOf(t) : 0;
    const balance = product === "edi" ? loanAmount - paid : outstandingNow + (principalTotal - principal);
    out.set(t.transaction_id, { paid: round2(paid), balance: round2(balance) });
  }
  return out;
}
