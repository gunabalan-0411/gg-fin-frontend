/**
 * Copy -> "Shallow or deep copy?". DP-01 ... DP-08, in BOTH places that use the form (Customers tab, OCR Customer step).
 *  - Shallow: what Copy always did (details only, a fresh loan), no transactions copied.
 *  - Deep: the details AND every transaction of the old account; the figures stay (EDI balance = loan - what was paid, read-only;
 *    IOP principal paid as it is), and after the new account is saved the transactions are copied to it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t") }) }));
vi.mock("@/services/api", () => {
  const ok = (data: unknown = {}) => vi.fn().mockResolvedValue({ data });
  return {
    customersApi: {
      listEdi: vi.fn(), listIop: vi.fn(), ediSegments: ok([{ segment_id: 1, name: "North" }]), iopSegments: ok([{ segment_id: 1, name: "North" }]),
      nextEdiId: ok({ next_id: 7 }), nextIopId: ok({ next_id: 7 }), createEdi: ok(), createIop: ok(),
      updateEdi: ok(), updateIop: ok(), deleteEdi: ok(), deleteIop: ok(), transliterate: ok({ tamil: "" }),
      ediTransactions: vi.fn(), iopTransactions: vi.fn(),
    },
    transactionsApi: { copyEdi: vi.fn(), copyIop: vi.fn(), bulkDeleteEdi: vi.fn(), bulkDeleteIop: vi.fn(),
      nextOpenDate: vi.fn().mockResolvedValue({ data: { last_recorded: "2026-11-21", next_date: "2026-11-22" } }) },
    upiApi: { listVpaMappings: vi.fn(), moveVpaMappings: vi.fn() },
    nameMappingsApi: { carryPreview: vi.fn(), carryForward: vi.fn(), undoCarryForward: vi.fn() },
  };
});

import { customersApi, nameMappingsApi, transactionsApi, upiApi } from "@/services/api";
import { fireEvent } from "@testing-library/react";
import CustomersPage from "@/pages/CustomersPage";
import { CustomerStepOverlay } from "@/components/CustomerStepOverlay";

type Fn = ReturnType<typeof vi.fn>;
const cust = customersApi as unknown as Record<"listEdi" | "listIop" | "createEdi" | "createIop" | "updateEdi" | "ediTransactions" | "iopTransactions" | "deleteEdi", Fn>;
const tx = transactionsApi as unknown as Record<"copyEdi" | "copyIop" | "bulkDeleteEdi", Fn>;
const upi = upiApi as unknown as Record<"listVpaMappings" | "moveVpaMappings", Fn>;
const names = nameMappingsApi as unknown as Record<"carryPreview", Fn>;

const account = (over: Record<string, unknown> = {}) => ({
  customer_id: 5, customer_name: "Selvam", customer_name_ta: "செல்வம்", tamil_name: "செல்வம்", customer_segment_id: 1,
  loan_amount: 10000, disbursed_amount: 9000, interest: 1000, loan_start_date: "2026-01-05", month: "Jan 2026",
  outstanding_balance: 6000, is_closed: true, ...over,
});
const iopAccount = (over: Record<string, unknown> = {}) => ({
  customer_id: 5, customer_name: "Selvam", customer_name_ta: "செல்வம்", tamil_name: "செல்வம்", customer_segment_id: 1,
  loan_amount: 100000, disbursed_amount: 100000, interest: 2000, interest_payment_frequency: 10, principal_paid: 30000,
  loan_start_date: "2026-01-05", month: "Jan 2026", outstanding_balance: 70000, is_closed: true, ...over,
});

const SCREENS: [string, () => React.ReactElement][] = [
  ["Customers tab", () => <CustomersPage />],
  ["OCR Customer step", () => <CustomerStepOverlay onDone={() => {}} onSkip={() => {}} onSkipAll={() => {}} />],
];

function renderScreen(make: () => React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{make()}</QueryClientProvider>);
}
type U = ReturnType<typeof userEvent.setup>;

async function openCopy(user: U, kind: "copy-shallow" | "copy-deep", title: RegExp) {
  await screen.findByText("Selvam");
  await user.click(screen.getByTitle("Duplicate customer"));
  expect(await screen.findByTestId("copy-kind-text")).toHaveTextContent("#5 Selvam");
  await user.click(screen.getByTestId(kind));
  await screen.findByText(title);
  await waitFor(() => expect(screen.getByDisplayValue("Selvam")).toBeInTheDocument());
  await waitFor(() => expect(screen.getByDisplayValue("7")).toBeInTheDocument());          // the new id arrived
}
const box = (label: string) => within(document.querySelector("form") as HTMLElement).getByText(new RegExp(`^${label}`)).parentElement!.querySelector("input") as HTMLInputElement;
const save = async (user: U) => { const b = screen.getByRole("button", { name: "Save" }); await waitFor(() => expect(b).toBeEnabled()); await user.click(b); };

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  cust.listEdi.mockResolvedValue({ data: { data: [account()], total: 1 } });
  cust.listIop.mockResolvedValue({ data: { data: [], total: 0 } });
  cust.createEdi.mockResolvedValue({ data: {} });
  cust.createIop.mockResolvedValue({ data: {} });
  cust.ediTransactions.mockResolvedValue({ data: [{ transaction_id: 1 }, { transaction_id: 2 }, { transaction_id: 3 }] });
  cust.iopTransactions.mockResolvedValue({ data: [{ transaction_id: 1 }, { transaction_id: 2 }] });
  tx.copyEdi.mockResolvedValue({ data: { copied: 3 } });
  tx.copyIop.mockResolvedValue({ data: { copied: 2 } });
  upi.listVpaMappings.mockResolvedValue({ data: { data: [] } });
  upi.moveVpaMappings.mockResolvedValue({ data: { moved: 0 } });
  names.carryPreview.mockResolvedValue({ data: { customer: { id: 5, name: "Selvam", is_closed: true, finance_type: "EDI" }, aliases: [], mismatches: [] } });
});

describe.each(SCREENS)("Shallow or deep copy - %s", (_name, make) => {
  it("DP-01 Copy asks first; Cancel opens nothing", async () => {
    const user = userEvent.setup();
    renderScreen(make);
    await screen.findByText("Selvam");
    await user.click(screen.getByTitle("Duplicate customer"));
    await user.click(await screen.findByTestId("copy-cancel"));
    expect(screen.queryByTestId("copy-kind-text")).toBeNull();
    expect(screen.queryByText(/Copy of #5/)).toBeNull();
  });

  it("DP-02 Shallow copy: a fresh loan and no transactions copied", async () => {
    const user = userEvent.setup();
    renderScreen(make);
    await openCopy(user, "copy-shallow", /Duplicate — Copy of #5/);
    expect(box("Outstanding Balance").value).toBe("10000");
    expect(screen.queryByTestId("deep-copy-note")).toBeNull();
    await save(user);
    await waitFor(() => expect(cust.createEdi).toHaveBeenCalledTimes(1));
    expect(tx.copyEdi).not.toHaveBeenCalled();
  });

  it("DP-03 Deep copy EDI: keeps the balance (read-only), says how many transactions, copies them after the save", async () => {
    const user = userEvent.setup();
    renderScreen(make);
    await openCopy(user, "copy-deep", /Deep copy — Copy of #5/);
    expect(box("Outstanding Balance").value).toBe("6000");
    expect(box("Outstanding Balance")).toHaveAttribute("readonly");
    await waitFor(() => expect(screen.getByTestId("deep-copy-note")).toHaveTextContent("3 transactions of #5 will be copied"));
    await user.click(screen.getByRole("switch", { name: /Account Closed/ }));             // the copy is saved open
    await save(user);
    await waitFor(() => expect(tx.copyEdi).toHaveBeenCalledWith(5, 7));
    expect(cust.createEdi.mock.calls[0][0]).toMatchObject({ customer_id: 7, loan_amount: 10000, outstanding_balance: 6000, is_closed: false });
    expect(cust.createEdi.mock.invocationCallOrder[0]).toBeLessThan(tx.copyEdi.mock.invocationCallOrder[0]);
  });

  it("DP-04 Deep copy EDI: a new loan amount moves the balance by what was paid (4,000)", async () => {
    const user = userEvent.setup();
    renderScreen(make);
    await openCopy(user, "copy-deep", /Deep copy — Copy of #5/);
    const loan = box("Loan Amount");
    await user.clear(loan); await user.type(loan, "15000");
    await waitFor(() => expect(box("Outstanding Balance").value).toBe("11000"));
  });

  it("DP-06 an OPEN account: Deep copy, then 'Keep it open' still copies the transactions", async () => {
    cust.listEdi.mockResolvedValue({ data: { data: [account({ is_closed: false })], total: 1 } });
    const user = userEvent.setup();
    renderScreen(make);
    await screen.findByText("Selvam");
    await user.click(screen.getByTitle("Duplicate customer"));
    await user.click(await screen.findByTestId("copy-deep"));
    await user.click(await screen.findByTestId("close-old-no"));
    await screen.findByText(/Deep copy — Copy of #5/);
    await waitFor(() => expect(screen.getByDisplayValue("7")).toBeInTheDocument());
    await save(user);
    await waitFor(() => expect(tx.copyEdi).toHaveBeenCalledWith(5, 7));
    expect(cust.updateEdi).not.toHaveBeenCalled();                                         // the old account stays open
  });
});

describe("Customers tab only", () => {
  it("DP-05 Deep copy IOP: principal paid stays, the collections are copied", async () => {
    cust.listIop.mockResolvedValue({ data: { data: [iopAccount()], total: 1 } });
    names.carryPreview.mockResolvedValue({ data: { customer: { id: 5, name: "Selvam", is_closed: true, finance_type: "IOP" }, aliases: [], mismatches: [] } });
    const user = userEvent.setup();
    renderScreen(SCREENS[0][1]);
    await user.click(await screen.findByRole("button", { name: /^IOP/ }));
    await openCopy(user, "copy-deep", /Deep copy — Copy of #5/);
    expect(box("Principal Paid").value).toBe("30000");
    await waitFor(() => expect(screen.getByTestId("deep-copy-note")).toHaveTextContent("2 transactions of #5"));
    await user.click(screen.getByRole("switch", { name: /Account Closed/ }));
    await save(user);
    await waitFor(() => expect(tx.copyIop).toHaveBeenCalledWith(5, 7));
    expect(cust.createIop.mock.calls[0][0]).toMatchObject({ customer_id: 7, principal_paid: 30000, is_closed: false });
  });

  it("DP-07 deletes the copied transactions, then the new account", async () => {
    const user = userEvent.setup();
    renderScreen(() => <CustomersPage />);
    await openCopy(user, "copy-deep", /Deep copy — Copy of #5/);
    await user.click(screen.getByRole("switch", { name: /Account Closed/ }));
    await save(user);
    await waitFor(() => expect(tx.copyEdi).toHaveBeenCalled());
    tx.bulkDeleteEdi.mockResolvedValue({ data: { deleted: 3 } });
    await user.click(screen.getByTitle("Undo"));
    await waitFor(() => expect(cust.deleteEdi).toHaveBeenCalledWith(7, false));
    expect(cust.ediTransactions).toHaveBeenLastCalledWith(7);
    expect(tx.bulkDeleteEdi).toHaveBeenCalledWith(7, [1, 2, 3]);
    expect(tx.bulkDeleteEdi.mock.invocationCallOrder[0]).toBeLessThan(cust.deleteEdi.mock.invocationCallOrder[0]);
  });
});

describe("Start Date opens on the first day with no transactions (ND)", () => {
  it("ND-01 a copy: the calendar opens on November and marks the 22nd (not the old start date's month)", async () => {
    const user = userEvent.setup();
    renderScreen(SCREENS[0][1]);
    await openCopy(user, "copy-shallow", /Duplicate — Copy of #5/);
    await waitFor(() => expect((transactionsApi as unknown as Record<"nextOpenDate", Fn>).nextOpenDate).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole("button", { name: /05 Jan 2026/ }));
    expect(await screen.findByTestId("suggested-day")).toHaveTextContent("22");
    expect((screen.getByLabelText("Month") as HTMLSelectElement).value).toBe("10");
  });

  it("ND-02 editing an existing customer does not ask (its start date is already right)", async () => {
    const user = userEvent.setup();
    renderScreen(SCREENS[0][1]);
    await screen.findByText("Selvam");
    await user.click(screen.getByTitle("Duplicate customer").nextElementSibling as HTMLElement);   // the pencil (Edit) next to Copy
    await screen.findByText("Edit Customer");
    expect((transactionsApi as unknown as Record<"nextOpenDate", Fn>).nextOpenDate).not.toHaveBeenCalled();
  });
});
