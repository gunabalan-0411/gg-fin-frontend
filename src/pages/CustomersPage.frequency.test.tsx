/** Customers table: the IOP interest frequency column. CF-01 ... CF-03. */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CustomerRow, frequencyLabel } from "./CustomersPage";
import type { IopCustomer } from "@/types";

const noop = () => {};
const iop = (over: Partial<IopCustomer>) => ({ customer_id: 445, customer_name: "Girija", loan_amount: 30000, outstanding_balance: 30000, loan_start_date: "2026-09-09", is_closed: false, ...over }) as IopCustomer;
const row = (c: IopCustomer, product: "edi" | "iop") =>
  render(<table><tbody><CustomerRow customer={c} product={product} onNameClick={noop} onEdit={noop} onDuplicate={noop} onDelete={noop} /></tbody></table>);

describe("interest frequency", () => {
  it("reads the days between collections in words (CF-01)", () => {
    expect([1, 7, 10, 15, 30].map(frequencyLabel)).toEqual(["Daily", "Weekly", "Every 10 days", "Every 15 days", "Monthly"]);
    expect([0, null, undefined].map(frequencyLabel)).toEqual(["—", "—", "—"]);
  });

  it("an IOP row shows its frequency (CF-02)", () => {
    row(iop({ interest_payment_frequency: 10 }), "iop");
    expect(screen.getByTestId("cell-frequency")).toHaveTextContent("Every 10 days");
  });

  it("EDI rows have no frequency column (CF-03)", () => {
    row(iop({ interest_payment_frequency: 10 }), "edi");
    expect(screen.queryByTestId("cell-frequency")).toBeNull();
  });
});
