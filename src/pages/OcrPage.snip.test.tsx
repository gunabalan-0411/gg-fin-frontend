/**
 * The real OcrPage with only the network layer mocked: a snippet cut from the page reaches the Customer Management step. OS-01 ... OS-03.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => "t") }) }));
// The step components are stand-ins: the Expense step can be skipped, the Customer step shows what it was given.
vi.mock("@/components/expenses/ExpenseStepPanel", () => ({ ExpenseStepPanel: ({ onSkip }: { onSkip: () => void }) => <button onClick={onSkip}>skip expenses</button> }));
vi.mock("@/components/CustomerStepOverlay", () => ({
  CustomerStepOverlay: ({ snippets, onRemoveSnippet }: { snippets?: { id: string; dataUrl: string; page: number }[]; onRemoveSnippet?: (id: string) => void }) => (
    <div data-testid="customer-step">
      {(snippets ?? []).map((s) => <img key={s.id} alt={`given ${s.page}`} src={s.dataUrl} />)}
      {snippets?.[0] && <button onClick={() => onRemoveSnippet?.(snippets[0].id)}>remove first</button>}
    </div>
  ),
}));
vi.mock("@/utils/snip", async (orig) => ({ ...(await orig<typeof import("@/utils/snip")>()), cropDataUrl: vi.fn() }));
vi.mock("@/services/api", () => {
  const ok = (data: unknown = {}) => vi.fn().mockResolvedValue({ data });
  return {
    ocrApi: { upload: vi.fn(), getPage: vi.fn(), extract: vi.fn(), submit: vi.fn(), splitCheck: vi.fn() },
    upiApi: { list: vi.fn(), listVpaMappings: vi.fn(), fuzzySuggest: ok({ data: [] }), applyPairings: vi.fn(), gmailSync: vi.fn() },
    driveApi: { status: ok({ connected: false, email: null }) },
    trainingDataApi: { saveOcr: vi.fn(), saveVoice: vi.fn() },
    expensesApi: { create: ok() },
    customersApi: {},
    nameMappingsApi: { get: vi.fn(), check: vi.fn(), save: vi.fn(), remember: vi.fn(), suggest: vi.fn().mockResolvedValue({ data: { candidates: [] } }), resync: vi.fn() },
  };
});

import { resetConnectionStatus } from "@/hooks/useConnectionStatus";
import { ocrApi, upiApi } from "@/services/api";
import { cropDataUrl } from "@/utils/snip";
import OcrPage from "./OcrPage";

type Fn = ReturnType<typeof vi.fn>;
const ocr = ocrApi as unknown as Record<"upload" | "getPage" | "extract" | "submit" | "splitCheck", Fn>;
const upi = upiApi as unknown as Record<"list" | "listVpaMappings", Fn>;
const crop = cropDataUrl as unknown as Fn;

const record = (over: Record<string, unknown>) => ({
  collection_date: "17-10-2026", customer_name: "", product_type: "EDI", payment_mode: "CASH", amount: 500, raw_text: "",
  confidence_score: 0.97, page_number: 1, notes: "", customer_suggestions: [], customer_id: null, mapping_suggestions: [],
  match_source: null, mapping_ref: null, matched_customer_name: null, ...over,
});

async function upload() {
  const user = userEvent.setup();
  const utils = render(<OcrPage />);
  await user.upload(utils.container.querySelector('input[type="file"]') as HTMLInputElement, new File(["%PDF-1.4"], "page.pdf", { type: "application/pdf" }));
  const area = await screen.findByTestId("snip-area");
  const img = within(area).getByAltText("Page 1");
  img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 560, height: 800, right: 560, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  return { user, area };
}
async function snip(area: HTMLElement) {
  fireEvent.mouseDown(area, { button: 0, detail: 2, clientX: 50, clientY: 50 });
  fireEvent.mouseMove(window, { clientX: 300, clientY: 120 });
  fireEvent.mouseUp(window, { clientX: 300, clientY: 120 });
  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  resetConnectionStatus();
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  ocr.upload.mockResolvedValue({ data: { session_id: "s1", total_pages: 1 } });
  ocr.getPage.mockResolvedValue({ data: { page_image_b64: "AAAA" } });
  ocr.extract.mockResolvedValue({ data: { page_image_b64: "AAAA", records: [record({ customer_name: "Selvam", customer_id: 1, match_source: "fuzzy" })] } });
  ocr.splitCheck.mockResolvedValue({ data: { rows: [] } });
  upi.list.mockResolvedValue({ data: { data: [], total: 0 } });
  upi.listVpaMappings.mockResolvedValue({ data: { data: [] } });
  crop.mockReset();
  crop.mockResolvedValueOnce("data:image/png;base64,ONE").mockResolvedValueOnce("data:image/png;base64,TWO");
});

describe("snippets on the OCR page", () => {
  it("the page says how to snip and counts what was saved (OS-01)", async () => {
    const { area } = await upload();
    expect(screen.getByTestId("snip-hint")).toHaveTextContent("Double-click & drag to snip");
    await snip(area);
    expect(screen.getByTestId("snip-hint")).toHaveTextContent("1 saved");
  });

  it("the saved snippets reach the Customer Management step, in order, with their page (OS-02)", async () => {
    const { user, area } = await upload();
    await snip(area);
    await snip(area);
    await user.click(screen.getByRole("button", { name: /^Extract$/ }));
    await user.click(await screen.findByRole("button", { name: "Confirm Dates" }));
    await user.click(await screen.findByTitle("Proceed to UPI step"));
    await user.click(await screen.findByTitle("Proceed to Expense step"));
    await user.click(await screen.findByRole("button", { name: "skip expenses" }));
    const step = await screen.findByTestId("customer-step");
    expect(within(step).getAllByRole("img").map((i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,ONE", "data:image/png;base64,TWO"]);
    expect(within(step).getAllByRole("img")[0]).toHaveAttribute("alt", "given 1");
  });

  it("removing a snippet in the Customer step takes it off the page's list too (OS-03)", async () => {
    const { user, area } = await upload();
    await snip(area);
    await snip(area);
    await user.click(screen.getByRole("button", { name: /^Extract$/ }));
    await user.click(await screen.findByRole("button", { name: "Confirm Dates" }));
    await user.click(await screen.findByTitle("Proceed to UPI step"));
    await user.click(await screen.findByTitle("Proceed to Expense step"));
    await user.click(await screen.findByRole("button", { name: "skip expenses" }));
    await user.click(within(await screen.findByTestId("customer-step")).getByRole("button", { name: "remove first" }));
    expect(within(screen.getByTestId("customer-step")).getAllByRole("img").map((i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,TWO"]);
    expect(screen.getByTestId("snip-hint")).toHaveTextContent("1 saved");
  });
});
