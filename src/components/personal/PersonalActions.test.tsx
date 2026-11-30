/**
 * Personal Finance > Actions: the money-move checklist. PA-F01 ... PA-F07. The real section with only the network layer mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/services/api", () => ({
  personalApi: { records: vi.fn(), createRecord: vi.fn(), updateRecord: vi.fn(), deleteRecord: vi.fn(), untickActions: vi.fn(), actionNote: vi.fn(), saveActionNote: vi.fn() },
}));

import toast from "react-hot-toast";
import { personalApi } from "@/services/api";
import { ActionsSection } from "./PersonalRecordSections";

const api = personalApi as unknown as Record<"records" | "createRecord" | "updateRecord" | "deleteRecord" | "untickActions" | "actionNote" | "saveActionNote", ReturnType<typeof vi.fn>>;

function renderIt(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
const lastCall = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)!;

const ACTIONS = [
  { id: 1, action: "Loan EMI", from_account: "Bank A", to_account: "Lender", amount: "21000.00", balance: null, is_done: true },
  { id: 2, action: "Loan payoff", from_account: "Bank A", to_account: "Bank B", amount: "7000.00", balance: "137000.00", is_done: false },
  { id: 3, action: "Card EMI", from_account: "Bank A", to_account: "Bank B", amount: "25560.00", balance: null, is_done: false },
  { id: 4, action: "Transfer the rest", from_account: null, to_account: null, amount: "0.00", balance: null, is_done: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  api.records.mockResolvedValue({ data: [] });
  api.createRecord.mockResolvedValue({ data: {} });
  api.updateRecord.mockResolvedValue({ data: {} });
  api.deleteRecord.mockResolvedValue({});
  api.untickActions.mockResolvedValue({ data: [] });
  api.actionNote.mockResolvedValue({ data: { text: "" } });
  api.saveActionNote.mockImplementation(async (text: string) => ({ data: { text } }));
});

describe("Actions (PA-F01 ... PA-F07)", () => {
  it("asks the personal endpoint for actions and shows an empty state (PA-F01)", async () => {
    renderIt(<ActionsSection isMobile={false} />);
    expect(await screen.findByTestId("records-empty")).toHaveTextContent("No actions yet");
    expect(api.records).toHaveBeenCalledWith("actions");
    expect(screen.getByRole("heading", { name: "Actions" })).toBeInTheDocument();
  });

  it("shows Action / From / To / Amount / Balance / Status in the order given (PA-F02)", async () => {
    api.records.mockResolvedValue({ data: ACTIONS });
    renderIt(<ActionsSection isMobile={false} />);
    const rows = await screen.findAllByTestId("record");
    expect(["Action", "From", "To", "Amount", "Balance", "Status"].every((h) => screen.getByRole("columnheader", { name: h }))).toBe(true);
    expect(rows.map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual(["Loan EMI", "Loan payoff", "Card EMI", "Transfer the rest"]);
    expect(rows[1]).toHaveTextContent("Bank A");
    expect(rows[1]).toHaveTextContent("₹7,000");
    expect(rows[1]).toHaveTextContent("₹1,37,000");
    expect(rows[0]).toHaveTextContent("—");                       // no balance
    expect(rows[3]).toHaveTextContent("₹0");                      // a zero amount is shown, not hidden
  });

  it("shows Done / Pending, and the summary counts only what is still to move (PA-F03)", async () => {
    api.records.mockResolvedValue({ data: ACTIONS });
    renderIt(<ActionsSection isMobile={false} />);
    const rows = await screen.findAllByTestId("record");
    expect(within(rows[0]).getByTestId("action-done")).toBeInTheDocument();
    expect(within(rows[1]).getByTestId("action-pending")).toBeInTheDocument();
    expect(screen.getByTestId("actions-section-summary")).toHaveTextContent("2 of 4 done");
    expect(screen.getByTestId("actions-section-summary")).toHaveTextContent("₹32,560 still to move");   // 7,000 + 25,560
  });

  it("ticks a pending action done and un-ticks a done one, sending only the status (PA-F04)", async () => {
    const user = userEvent.setup();
    api.records.mockResolvedValue({ data: ACTIONS });
    renderIt(<ActionsSection isMobile={false} />);
    const rows = await screen.findAllByTestId("record");
    await user.click(within(rows[1]).getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(api.updateRecord).toHaveBeenCalled());
    expect(lastCall(api.updateRecord)).toEqual(["actions", 2, { is_done: true }]);
    await user.click(within(rows[0]).getByRole("button", { name: "Mark as not done" }));
    await waitFor(() => expect(api.updateRecord).toHaveBeenCalledTimes(2));
    expect(lastCall(api.updateRecord)).toEqual(["actions", 1, { is_done: false }]);
  });

  it("adds an action; the name is required, from / to / balance are optional, zero is allowed (PA-F05)", async () => {
    const user = userEvent.setup();
    renderIt(<ActionsSection isMobile={false} />);
    await user.click(await screen.findByRole("button", { name: /Add action/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(toast.error).toHaveBeenCalledWith("Enter what to do");
    expect(api.createRecord).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    const boxes = within(dialog).getAllByRole("textbox");
    await user.type(boxes[0], "  Home expense ");
    await user.type(boxes[1], "Bank C");
    await user.type(boxes[2], "Family");
    await user.type(within(dialog).getAllByRole("spinbutton")[0], "5000");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createRecord).toHaveBeenCalled());
    expect(lastCall(api.createRecord)).toEqual(["actions", { action: "Home expense", from_account: "Bank C", to_account: "Family", amount: 5000, balance: null }]);
  });

  it("edits an action with its values filled in, and can clear the balance (PA-F06)", async () => {
    const user = userEvent.setup();
    api.records.mockResolvedValue({ data: ACTIONS });
    renderIt(<ActionsSection isMobile={false} />);
    const rows = await screen.findAllByTestId("record");
    await user.click(within(rows[1]).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("textbox").map((b) => (b as HTMLInputElement).value)).toEqual(["Loan payoff", "Bank A", "Bank B"]);
    const [amount, balance] = within(dialog).getAllByRole("spinbutton") as HTMLInputElement[];
    expect([amount.value, balance.value]).toEqual(["7000", "137000"]);
    await user.clear(balance);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateRecord).toHaveBeenCalled());
    expect(lastCall(api.updateRecord)).toEqual(["actions", 2, { action: "Loan payoff", from_account: "Bank A", to_account: "Bank B", amount: 7000, balance: null }]);
  });

  it("asks before deleting and then deletes that action (PA-F07)", async () => {
    const user = userEvent.setup();
    api.records.mockResolvedValue({ data: ACTIONS });
    renderIt(<ActionsSection isMobile={false} />);
    const rows = await screen.findAllByTestId("record");
    await user.click(within(rows[2]).getByRole("button", { name: "Delete" }));
    expect(api.deleteRecord).not.toHaveBeenCalled();
    await user.click(await screen.findByTestId("confirm-delete"));
    await waitFor(() => expect(api.deleteRecord).toHaveBeenCalledWith("actions", 3));
  });

  it("Untick all asks first, then asks the server; it is not offered when nothing is ticked (PA-F08)", async () => {
    const user = userEvent.setup();
    api.records.mockResolvedValue({ data: ACTIONS });
    renderIt(<ActionsSection isMobile={false} />);
    await user.click(await screen.findByRole("button", { name: /Untick all/ }));
    expect(api.untickActions).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.untickActions).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Untick all/ }));
    await user.click(await screen.findByTestId("confirm-untick"));
    await waitFor(() => expect(api.untickActions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("All actions are pending again"));
  });

  it("no Untick all button when every action is already pending (PA-F09)", async () => {
    api.records.mockResolvedValue({ data: ACTIONS.map((a) => ({ ...a, is_done: false })) });
    renderIt(<ActionsSection isMobile={false} />);
    await screen.findAllByTestId("record");
    expect(screen.queryByRole("button", { name: /Untick all/ })).toBeNull();
  });

  it("shows what still has to be sent per account pair, in full and as only the difference (PA-F10)", async () => {
    api.records.mockResolvedValue({ data: [
      { id: 1, action: "a", from_account: "Bank A", to_account: "Bank C", amount: "55100.00", balance: null, is_done: false },
      { id: 2, action: "b", from_account: "Bank C", to_account: "Bank A", amount: "5100.00", balance: null, is_done: false },
      { id: 3, action: "c", from_account: "Bank A", to_account: "Bank B", amount: "7000.00", balance: null, is_done: false },
      { id: 4, action: "d", from_account: "Bank A", to_account: "Bank B", amount: "9999.00", balance: null, is_done: true },
      { id: 5, action: "e", from_account: null, to_account: "Bank B", amount: "100.00", balance: null, is_done: false },
    ] });
    renderIt(<ActionsSection isMobile={false} />);
    const total = await screen.findByTestId("transfers-total");
    expect(within(total).getAllByTestId("transfer-row").map((r) => r.textContent)).toEqual([
      expect.stringContaining("Bank A → Bank C"), expect.stringContaining("Bank A → Bank B"), expect.stringContaining("Bank C → Bank A")]);
    expect(within(total).getAllByTestId("transfer-row")[0]).toHaveTextContent("₹55,100");
    expect(screen.getByTestId("transfers-total-sum")).toHaveTextContent("₹67,200");            // 55,100 + 5,100 + 7,000; the done one is not counted
    const net = screen.getByTestId("transfers-net");
    const rows = within(net).getAllByTestId("transfer-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Bank A → Bank C");
    expect(rows[0]).toHaveTextContent("₹50,000");
    expect(rows[0]).toHaveTextContent("after ₹5,100 coming back");
    expect(screen.getByTestId("transfers-net-sum")).toHaveTextContent("₹57,000");              // 50,000 + 7,000
    expect(screen.getByTestId("transfers-skipped")).toHaveTextContent("1 pending action has no From or To");
  });

  it("no summary when everything is done (PA-F11)", async () => {
    api.records.mockResolvedValue({ data: ACTIONS.map((a) => ({ ...a, is_done: true })) });
    renderIt(<ActionsSection isMobile={false} />);
    await screen.findAllByTestId("record");
    expect(screen.queryByTestId("transfers-total")).toBeNull();
  });

  it("shows the saved note; Save is off until the text changes, then sends it (PA-F12)", async () => {
    const user = userEvent.setup();
    api.actionNote.mockResolvedValue({ data: { text: "Rent first" } });
    renderIt(<ActionsSection isMobile={false} />);
    const box = await screen.findByRole("textbox", { name: "Note" });
    expect(box).toHaveValue("Rent first");
    const save = screen.getByRole("button", { name: "Save note" });
    expect(save).toBeDisabled();
    await user.type(box, ", then EMIs");
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(api.saveActionNote).toHaveBeenCalledWith("Rent first, then EMIs"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Note saved"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save note" })).toBeDisabled());
  });

  it("the note can be emptied and saved (PA-F13)", async () => {
    const user = userEvent.setup();
    api.actionNote.mockResolvedValue({ data: { text: "old" } });
    renderIt(<ActionsSection isMobile={false} />);
    await user.clear(await screen.findByRole("textbox", { name: "Note" }));
    await user.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(api.saveActionNote).toHaveBeenCalledWith(""));
  });
});
