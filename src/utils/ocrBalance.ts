// OCR review: the customer's balance AFTER the money entered on this page.
// EDI: every paid collection comes off the balance. IOP: only the principal part does (the interest does not touch the balance).
// Unpaid rows (online, still waiting for the UPI payment) are not counted. Several rows of one customer all come off.
import { principalOf } from "@/utils/iopSplit";

export interface BalanceRow {
  customer_id: number | null;
  product_type: "EDI" | "IOP";
  is_paid: boolean;
  amount: number;
  principal?: number;
}

export function balanceAfterDay(row: BalanceRow, pageRows: BalanceRow[], balanceNow: number | null | undefined): number | null {
  if (row.customer_id == null || balanceNow == null || !Number.isFinite(balanceNow)) return null;
  const same = pageRows.filter((r) => r.customer_id === row.customer_id && r.product_type === row.product_type && r.is_paid);
  const paid = same.reduce((s, r) => s + (r.product_type === "IOP" ? principalOf(r) : Number(r.amount) || 0), 0);
  return Math.round((balanceNow - paid) * 100) / 100;
}
