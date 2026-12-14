/**
 * The real OcrPage with only the network layer mocked: a page the AI could not find a date on. ND-01 ... ND-08.
 * It used to leave a BLANK page after "Confirm Dates" (the date was null and the page tried to read it); now the Confirm Dates step asks
 * for the date first, and nothing proceeds to the review stage until there is one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t") }) }));
vi.mock("@/components/CustomerStepOverlay", () => ({ CustomerStepOverlay: () => null }));
vi.mock("@/components/expenses/ExpenseStepPanel", () => ({ ExpenseStepPanel: () => null }));
vi.mock("@/services/api", () => {
  const ok = (data: unknown = {}) => vi.fn().mockResolvedValue({ data });
  return {
    ocrApi: { upload: vi.fn(), getPage: vi.fn(), extract: vi.fn(), submit: vi.fn(), splitCheck: vi.fn() },
    upiApi: { list: vi.fn(), listVpaMappings: vi.fn(), fuzzySuggest: ok({ data: [] }), applyPairings: vi.fn(), gmailSync: vi.fn() },
    driveApi: { status: ok({ connected: false, email: null }) },
    trainingDataApi: { saveOcr: vi.fn(), saveVoice: vi.fn() },
    expensesApi: { create: ok() },
    customersApi: { getEdi: vi.fn().mockRejectedValue(new Error("not set")), getIop: vi.fn().mockRejectedValue(new Error("not set")) },
    nameMappingsApi: { get: vi.fn(), check: vi.fn(), save: vi.fn(), remember: vi.fn(), suggest: vi.fn().mockResolvedValue({ data: { candidates: [] } }), resync: vi.fn() },
  };
});

import toast from "react-hot-toast";
import { resetConnectionStatus } from "@/hooks/useConnectionStatus";
import { customersApi, ocrApi, trainingDataApi, upiApi } from "@/services/api";
import OcrPage from "./OcrPage";

type Fn = ReturnType<typeof vi.fn>;
const ocr = ocrApi as unknown as Record<"upload" | "getPage" | "extract" | "submit" | "splitCheck", Fn>;
const upi = upiApi as unknown as Record<"list" | "listVpaMappings", Fn>;
const training = trainingDataApi as unknown as Record<"saveOcr", Fn>;

const record = (over: Record<string, unknown>) => ({
  collection_date: "17-10-2026", customer_name: "", product_type: "EDI", payment_mode: "CASH", amount: 500, raw_text: "",
  confidence_score: 0.95, page_number: 1, notes: "", customer_suggestions: [], customer_id: null, mapping_suggestions: [],
  match_source: null, mapping_ref: null, matched_customer_name: null, ...over,
});
const ROWS = (date: unknown) => [
  record({ customer_name: "Selvam", customer_id: 1, amount: 500, match_source: "fuzzy", collection_date: date }),
  record({ customer_name: "Kannan", customer_id: 2, amount: 300, match_source: "fuzzy", collection_date: date }),
];

async function extract(records: object[]) {
  ocr.extract.mockResolvedValue({ data: { page_image_b64: "AAAA", records: records.map((r) => ({ ...r })) } });
  const user = userEvent.setup();
  const utils = render(<OcrPage />);
  await user.upload(utils.container.querySelector('input[type="file"]') as HTMLInputElement, new File(["%PDF-1.4"], "page.pdf", { type: "application/pdf" }));
  await user.click(await screen.findByRole("button", { name: /^Extract$/ }));
  await screen.findByRole("button", { name: "Confirm Dates" });
  return { user, ...utils };
}
const confirm = () => screen.getByRole("button", { name: "Confirm Dates" });
const panel = () => screen.getByTestId("date-confirm");
const pick = (el: Element, ymd: string) => fireEvent.change(el, { target: { value: ymd } });
const rowDates = () => Array.from(document.querySelectorAll("tbody tr[data-date]")).map((tr) => tr.getAttribute("data-date"));
const savePost = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: /Save & Post/ }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetConnectionStatus();
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  ocr.upload.mockResolvedValue({ data: { session_id: "s1", total_pages: 1 } });
  ocr.getPage.mockResolvedValue({ data: { page_image_b64: "AAAA" } });
  ocr.submit.mockResolvedValue({ data: { submitted: 2, mapping_usage: 0, principal_added: 0 } });
  ocr.splitCheck.mockResolvedValue({ data: { rows: [] } });
  upi.list.mockResolvedValue({ data: { data: [], total: 0 } });
  upi.listVpaMappings.mockResolvedValue({ data: { data: [] } });
  training.saveOcr.mockResolvedValue({ data: { saved: 2, folder: "fintech/ocr/x", files: [] } });
});

describe("a page with no date (ND-01 ... ND-04)", () => {
  it.each([["null", null], ["empty text", ""], ["not a date", "unknown"], ["impossible date", "31-02-2026"], ["spaces", "   "]])(
    "the date is %s: the Confirm Dates step asks for one and the page does not go blank (ND-01)", async (_name, value) => {
      await extract(ROWS(value));
      expect(within(panel()).getByText("No date found")).toBeInTheDocument();
      expect(within(panel()).getByText(/2 records/)).toBeInTheDocument();
      expect((within(panel()).getByTestId("date-missing") as HTMLInputElement).value).toBe("");
      expect(confirm()).toBeDisabled();
    });

  it.each([["slashes", "17/10/2026", "2026-10-17"], ["yyyy-mm-dd", "2026-10-17", "2026-10-17"], ["2-digit year", "17-10-26", "2026-10-17"], ["single digits", "7-9-2026", "2026-09-07"], ["slashes the other way", "2026/10/17", "2026-10-17"]])(
    "a date written differently (%s) is understood, not treated as missing (ND-09)", async (_name, written, expected) => {
      await extract(ROWS(written));
      expect(screen.queryByText("No date found")).toBeNull();
      expect((panel().querySelector('input[type="date"]') as HTMLInputElement).value).toBe(expected);
      expect(confirm()).toBeEnabled();
    });

  it("the field is missing altogether (ND-01b)", async () => {
    const rows = ROWS("x").map(({ collection_date, ...rest }) => rest);
    await extract(rows);
    expect(within(panel()).getByText("No date found")).toBeInTheDocument();
    expect(confirm()).toBeDisabled();
  });

  it("choosing a date enables Confirm; the records go to the review stage with that date (ND-02)", async () => {
    const { user } = await extract(ROWS(null));
    expect(screen.getByTestId("date-missing-hint")).toHaveTextContent(/Choose the date/);
    pick(within(panel()).getByTestId("date-missing"), "2026-10-17");
    expect(confirm()).toBeEnabled();
    await user.click(confirm());
    await screen.findAllByPlaceholderText("Customer…");
    expect(rowDates()).toEqual(["17-10-2026", "17-10-2026"]);
    expect(screen.getAllByTestId("date-group").map((g) => g.textContent)).toEqual(["17 Oct 2026"]);
    await savePost(user);
    await waitFor(() => expect(ocr.submit).toHaveBeenCalled());
    expect(ocr.submit.mock.calls[0][0].records.map((r: { collection_date: string }) => r.collection_date)).toEqual(["17-10-2026", "17-10-2026"]);
  });

  it("clearing the chosen date disables Confirm again (ND-03)", async () => {
    await extract(ROWS(null));
    pick(within(panel()).getByTestId("date-missing"), "2026-10-17");
    expect(confirm()).toBeEnabled();
    pick(within(panel()).getByTestId("date-missing"), "");
    expect(confirm()).toBeDisabled();
  });

  it("Cancel leaves the page as it was, with no crash (ND-04)", async () => {
    const { user } = await extract(ROWS(null));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("date-confirm")).toBeNull();
    expect(screen.getByRole("button", { name: /^Extract$/ })).toBeInTheDocument();
  });
});

describe("a page with some dates missing (ND-05, ND-06)", () => {
  const MIXED = () => [
    record({ customer_name: "Selvam", customer_id: 1, amount: 500, match_source: "fuzzy", collection_date: "16-10-2026" }),
    record({ customer_name: "Kannan", customer_id: 2, amount: 300, match_source: "fuzzy", collection_date: null }),
    record({ customer_name: "Anbu", customer_id: 3, amount: 200, match_source: "fuzzy", collection_date: "" }),
  ];

  it("the dated rows keep their date card, the undated rows share ONE 'No date found' card (ND-05)", async () => {
    const { user } = await extract(MIXED());
    expect(within(panel()).getAllByText(/^\d+ records?$/).map((e) => e.textContent)).toEqual(expect.arrayContaining(["1 record", "2 records"]));
    expect(within(panel()).getAllByText("No date found")).toHaveLength(1);
    expect(confirm()).toBeDisabled();
    pick(within(panel()).getByTestId("date-missing"), "2026-10-18");
    await user.click(confirm());
    await screen.findAllByPlaceholderText("Customer…");
    const dates = rowDates();
    expect(dates.filter((d) => d === "16-10-2026")).toHaveLength(1);
    expect(dates.filter((d) => d === "18-10-2026")).toHaveLength(2);
  });

  it("every row dated: nothing changes - no extra card, Confirm is enabled at once (ND-06)", async () => {
    await extract(ROWS("17-10-2026"));
    expect(screen.queryByText("No date found")).toBeNull();
    expect(screen.queryByTestId("date-missing")).toBeNull();
    expect(confirm()).toBeEnabled();
  });
});

describe("a date removed later in the review stage (ND-07)", () => {
  it("does not blank the page; Save & Post says which row needs a date and sends nothing", async () => {
    const { user } = await extract(ROWS("17-10-2026"));
    await user.click(confirm());
    await screen.findAllByPlaceholderText("Customer…");
    await user.click(screen.getAllByRole("button", { name: "Edit date" })[0]);
    pick(screen.getByLabelText("Row date"), "");
    expect(screen.getAllByPlaceholderText("Customer…").length).toBe(2);            // still showing
    expect(screen.getByText(/^No date - set it/)).toBeInTheDocument();              // the empty date gets its own red header
    await savePost(user);
    expect(ocr.submit).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/date/i));
  });
});

describe("on a phone (ND-08)", () => {
  it("the same panel asks for the date", async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes("max-width: 767px"), media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    const { user } = await extract(ROWS(null));
    expect(screen.getByText("No date found")).toBeInTheDocument();
    expect(confirm()).toBeDisabled();
    pick(screen.getByTestId("date-missing"), "2026-10-17");
    await user.click(confirm());
    await waitFor(() => expect(screen.queryByText("No date found")).toBeNull());
  });
});

// ── the review table: the date is the group header, edited from the row's calendar button; the row number shows confidence ──
describe("review table layout (ND-09 ... ND-12)", () => {
  const review = async (records: object[]) => {
    const { user } = await extract(records);
    await user.click(confirm());
    await screen.findAllByPlaceholderText("Customer…");
    return user;
  };

  it("has no Date or Conf. column; every run of one date gets a header, the first one too (ND-09)", async () => {
    await review([
      record({ customer_name: "Selvam", customer_id: 1, match_source: "fuzzy", collection_date: "16-10-2026" }),
      record({ customer_name: "Kannan", customer_id: 2, match_source: "fuzzy", collection_date: "16-10-2026" }),
      record({ customer_name: "Anbu", customer_id: 3, match_source: "fuzzy", collection_date: "18-10-2026" }),
    ]);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).not.toContain("Date");
    expect(headers).not.toContain("Conf.");
    expect(screen.getAllByTestId("date-group").map((g) => g.textContent)).toEqual(["16 Oct 2026", "18 Oct 2026"]);
    expect(document.querySelectorAll('tbody input[type="date"]')).toHaveLength(0);   // no date box until asked for
  });

  it("the calendar button edits only that row's date, and Enter closes the editor (ND-10)", async () => {
    const user = await review(ROWS("17-10-2026"));
    await user.click(screen.getAllByRole("button", { name: "Edit date" })[1]);
    const box = screen.getByLabelText("Row date") as HTMLInputElement;
    expect(box.value).toBe("2026-10-17");
    pick(box, "2026-10-19");
    expect(rowDates()).toEqual(["17-10-2026", "19-10-2026"]);
    expect(screen.getAllByTestId("date-group").map((g) => g.textContent)).toEqual(["17 Oct 2026", "19 Oct 2026"]);
    fireEvent.keyDown(screen.getByLabelText("Row date"), { key: "Enter" });
    expect(screen.queryByTestId("date-edit-row")).toBeNull();
  });

  it("only one date editor is open at a time; the same button closes it (ND-11)", async () => {
    const user = await review(ROWS("17-10-2026"));
    const [a, b] = screen.getAllByRole("button", { name: "Edit date" });
    await user.click(a);
    await user.click(b);
    expect(screen.getAllByTestId("date-edit-row")).toHaveLength(1);
    await user.click(screen.getAllByRole("button", { name: "Edit date" })[1]);
    expect(screen.queryByTestId("date-edit-row")).toBeNull();
  });

  it("the row number shows the confidence: quiet when sure, amber / red when not; the header counts the rows to check (ND-12)", async () => {
    await review([
      record({ customer_name: "Selvam", customer_id: 1, match_source: "fuzzy", confidence_score: 0.99 }),
      record({ customer_name: "Kannan", customer_id: 2, match_source: "fuzzy", confidence_score: 0.9 }),
      record({ customer_name: "Anbu", customer_id: 3, match_source: "fuzzy", confidence_score: 0.7 }),
    ]);
    const nums = screen.getAllByTestId("row-num");
    expect(nums[0].className).toMatch(/text-muted-foreground/);
    expect(nums[0]).not.toHaveAttribute("data-check");
    expect(nums[1].className).toMatch(/text-neutral-ink/);
    expect(nums[1]).toHaveAttribute("title", expect.stringContaining("90% confidence"));
    expect(nums[2].className).toMatch(/text-negative-ink/);
    expect(screen.getByTestId("to-check")).toHaveTextContent("2 to check");
  });

  describe("re-sorting by date when the date box closes (ND-13 ... ND-15)", () => {
    const THREE = () => [
      record({ customer_name: "Selvam", customer_id: 1, match_source: "fuzzy", collection_date: "17-10-2026" }),
      record({ customer_name: "Kannan", customer_id: 2, match_source: "fuzzy", collection_date: "17-10-2026" }),
      record({ customer_name: "Anbu", customer_id: 3, match_source: "fuzzy", collection_date: "17-10-2026" }),
    ];
    const names = () => (screen.getAllByPlaceholderText("Customer…") as HTMLInputElement[]).map((i) => i.value);
    const headers = () => screen.getAllByTestId("date-group").map((g) => g.textContent);

    it("a row moved to a later day goes below the others: each date has one header (ND-13)", async () => {
      const user = await review(THREE());
      await user.click(screen.getAllByRole("button", { name: "Edit date" })[1]);         // Kannan
      pick(screen.getByLabelText("Row date"), "2026-10-19");
      expect(names()).toEqual(["Selvam", "Kannan", "Anbu"]);                               // nothing jumps while the box is open
      fireEvent.keyDown(screen.getByLabelText("Row date"), { key: "Enter" });
      expect(names()).toEqual(["Selvam", "Anbu", "Kannan"]);
      expect(headers()).toEqual(["17 Oct 2026", "19 Oct 2026"]);
    });

    it("an earlier day moves the row up; Done and switching to another row's box sort too (ND-14)", async () => {
      const user = await review(THREE());
      await user.click(screen.getAllByRole("button", { name: "Edit date" })[2]);         // Anbu -> 15 Oct
      pick(screen.getByLabelText("Row date"), "2026-10-15");
      await user.click(screen.getByRole("button", { name: "Done" }));
      expect(names()).toEqual(["Anbu", "Selvam", "Kannan"]);
      await user.click(screen.getAllByRole("button", { name: "Edit date" })[1]);         // Selvam -> 20 Oct, then open Kannan's box
      pick(screen.getByLabelText("Row date"), "2026-10-20");
      await user.click(screen.getAllByRole("button", { name: "Edit date" })[2]);
      expect(names()).toEqual(["Anbu", "Kannan", "Selvam"]);
      expect(headers()).toEqual(["15 Oct 2026", "17 Oct 2026", "20 Oct 2026"]);
    });

    it("one Undo puts back both the old date and the old order (ND-15)", async () => {
      const user = await review(THREE());
      await user.click(screen.getAllByRole("button", { name: "Edit date" })[0]);         // Selvam -> 19 Oct
      pick(screen.getByLabelText("Row date"), "2026-10-19");
      fireEvent.keyDown(screen.getByLabelText("Row date"), { key: "Enter" });
      expect(names()).toEqual(["Kannan", "Anbu", "Selvam"]);
      await user.click(screen.getByTitle("Undo (Ctrl+Z)"));
      expect(names()).toEqual(["Selvam", "Kannan", "Anbu"]);
      expect(headers()).toEqual(["17 Oct 2026"]);
    });
  });

  it("under the name read from the sheet: the customer id and the name in the database (ND-16)", async () => {
    await review([
      record({ customer_name: "Thamizharasi", customer_id: 1011, match_source: "fuzzy", customer_suggestions: [{ id: 1011, name: "Thamizharasi K", score: 0.97 }] }),
      record({ customer_name: "Surya", customer_id: 1036, match_source: "ai_mismatch", matched_customer_name: "Suriya Prakash" }),
    ]);
    expect(screen.getAllByTestId("db-customer").map((e) => e.textContent)).toEqual(["#1011 Thamizharasi K", "#1036 Suriya Prakash"]);
    expect((screen.getAllByPlaceholderText("Customer…") as HTMLInputElement[]).map((i) => i.value)).toEqual(["Thamizharasi", "Surya"]);   // the box keeps what was read
  });

  it("every row is auto-filled; only the name is coloured by the match score, the #id line stays grey (AF-06)", async () => {
    await review([
      record({ customer_name: "Thamizharasi", customer_id: 1011, match_source: "fuzzy", match_score: 0.97, customer_suggestions: [{ id: 1011, name: "Thamizharasi K", score: 0.97 }] }),
      record({ customer_name: "Thamiz", customer_id: 1012, match_source: "fuzzy", match_score: 0.8, customer_suggestions: [{ id: 1012, name: "Thamizh", score: 0.8 }] }),
      record({ customer_name: "Xyz", customer_id: 1013, match_source: "fuzzy", match_score: 0.31, customer_suggestions: [{ id: 1013, name: "Ezhil", score: 0.31 }] }),
    ]);
    const ids = screen.getAllByTestId("db-customer");
    const boxes = screen.getAllByPlaceholderText("Customer…") as HTMLInputElement[];
    const tone = (c: string) => (c.match(/text-(positive|neutral|negative)-ink/) ?? [""])[0];
    expect(ids.map((e) => tone(e.className))).toEqual(["", "", ""]);                                    // the #id line stays grey
    expect(ids.every((e) => /text-muted-foreground/.test(e.className))).toBe(true);
    expect(boxes.map((b) => tone(b.className))).toEqual(["text-positive-ink", "text-neutral-ink", "text-negative-ink"]);
    expect(ids[2].getAttribute("title")).toMatch(/auto-matched 31%/);
  });

  it("the database name and the balance after this page come from the customer record (ND-17)", async () => {
    const cust = customersApi as unknown as Record<"getEdi" | "getIop", Fn>;
    cust.getEdi.mockImplementation(async (id: number) => ({ data: id === 1011 ? { customer_name: "Thamizharasi K", outstanding_balance: "79145.00" } : { customer_name: "Umar Farook", outstanding_balance: 500 } }));
    cust.getIop.mockResolvedValue({ data: { customer_name: "Girija", outstanding_balance: 30000 } });
    await review([
      record({ customer_name: "Thamizharasi", customer_id: 1011, match_source: "fuzzy", amount: 200, customer_suggestions: [{ id: 1011, name: "thamizharasi", score: 0.97 }] }),
      record({ customer_name: "umar", customer_id: 1002, match_source: "fuzzy", amount: 1000 }),
      record({ customer_name: "girija", customer_id: 445, match_source: "fuzzy", product_type: "IOP", amount: 3000 }),
    ]);
    await waitFor(() => expect(screen.getAllByTestId("row-balance")).toHaveLength(3));
    expect(screen.getAllByTestId("db-customer").map((e) => e.textContent)).toEqual(["#1011 Thamizharasi K", "#1002 Umar Farook", "#445 Girija"]);
    expect(screen.getAllByTestId("row-balance").map((e) => e.textContent)).toEqual(["Bal: ₹78,945", "Bal: ₹-500", "Bal: ₹30,000"]);   // IOP interest does not reduce it
    expect(screen.getAllByTestId("row-balance")[1].className).toMatch(/text-negative-ink/);       // paid more than owed
    expect(cust.getEdi).toHaveBeenCalledTimes(2);                                             // once per customer
    const bal = screen.getAllByTestId("row-balance")[0];
    expect(bal.closest("td")!.querySelector('input[type="number"]')).not.toBeNull();         // under the amount, in the Amount column
    expect(bal.closest("td")!.contains(screen.getAllByTestId("db-customer")[0])).toBe(false);
  });
});
