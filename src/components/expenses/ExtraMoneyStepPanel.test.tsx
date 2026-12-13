/** The "Extra money" step (OCR step 6, and after a Voice submit): each amount is saved as an Unclaimed Amount. EM-01 ... EM-06. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/services/api", () => ({ unclaimedBalancesApi: { create: vi.fn() } }));

import toast from "react-hot-toast";
import { unclaimedBalancesApi } from "@/services/api";
import { ExtraMoneyStepPanel } from "./ExtraMoneyStepPanel";

const create = unclaimedBalancesApi.create as unknown as ReturnType<typeof vi.fn>;

function setup(dates = ["22-11-2026"]) {
  const h = { onDone: vi.fn(), onSkip: vi.fn(), onSkipAll: vi.fn() };
  render(<ExtraMoneyStepPanel dates={dates} isMobile={false} {...h} />);
  return { user: userEvent.setup(), ...h };
}
const amounts = () => screen.getAllByLabelText("Extra amount") as HTMLInputElement[];

beforeEach(() => { vi.clearAllMocks(); create.mockResolvedValue({ data: {} }); });

describe("extra money", () => {
  it("EM-01 one box per date of the sheet, step 6, total starts at 0", () => {
    setup(["21-11-2026", "22-11-2026"]);
    expect(screen.getAllByTestId("extra-date").map((d) => d.textContent?.slice(0, 11))).toEqual(["21 Nov 2026", "22 Nov 2026"]);
    expect(screen.getByText("Extra Money")).toBeInTheDocument();
    expect(screen.getByTestId("extra-total")).toHaveTextContent("₹0");
  });

  it("EM-02 nothing typed: Save & Continue just moves on, nothing is saved", async () => {
    const { user, onDone } = setup();
    await user.click(screen.getByRole("button", { name: "Save & Continue" }));
    expect(create).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("EM-03 each amount is saved as an Unclaimed Amount of that date (EDI by default, IOP when chosen) with its note", async () => {
    const { user, onDone } = setup();
    await user.type(amounts()[0], "300");
    await user.type(screen.getByLabelText("Extra notes"), "found in the bag");
    await user.click(screen.getByRole("button", { name: /Add another amount/ }));
    await user.type(amounts()[1], "150");
    await user.click(within(screen.getAllByTestId("extra-line")[1]).getByRole("button", { name: "IOP" }));
    expect(screen.getByTestId("extra-total")).toHaveTextContent("₹450");
    await user.click(screen.getByRole("button", { name: "Save & Continue" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(create.mock.calls.map((c) => c[0])).toEqual([
      { date: "2026-11-22", product: "edi", customer_id: null, customer_name: null, amount: 300, notes: "found in the bag" },
      { date: "2026-11-22", product: "iop", customer_id: null, customer_name: null, amount: 150, notes: "Extra money (OCR)" },
    ]);
    expect(toast.success).toHaveBeenCalledWith("2 extra amounts saved · ₹450");
  });

  it("EM-04 a failure part way: says how many were saved, stays open, and a retry sends only the rest", async () => {
    const { user, onDone } = setup();
    await user.type(amounts()[0], "300");
    await user.click(screen.getByRole("button", { name: /Add another amount/ }));
    await user.type(amounts()[1], "150");
    create.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(new Error("500"));
    await user.click(screen.getByRole("button", { name: "Save & Continue" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("1 saved, the rest failed — press Save again for the rest"));
    expect(onDone).not.toHaveBeenCalled();
    expect(amounts().map((a) => a.value)).toEqual(["150"]);
    create.mockResolvedValue({ data: {} });
    await user.click(screen.getByRole("button", { name: "Save & Continue" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(create.mock.calls.at(-1)![0]).toMatchObject({ amount: 150 });
  });

  it("EM-05 Skip and Skip All", async () => {
    const { user, onSkip, onSkipAll } = setup();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await user.click(screen.getByRole("button", { name: "Skip All" }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkipAll).toHaveBeenCalledTimes(1);
  });

  it("EM-06 zero or empty amounts are left out", async () => {
    const { user, onDone } = setup();
    await user.type(amounts()[0], "0");
    await user.click(screen.getByRole("button", { name: "Save & Continue" }));
    expect(create).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });
});
