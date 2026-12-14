import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MappingCandidate } from "@/types";
import { CustomerCombobox, matchTone, scoreTextClass, type ComboboxPick, type ComboboxRow, type Suggestion } from "./CustomerCombobox";

const fuzzy = (id: number, name: string, score: number): Suggestion => ({ id, name, score });
const mapped = (over: Partial<MappingCandidate> = {}): MappingCandidate => ({
  id: 2, name: "Kannan", score: 0.95, source: "ai_mismatch", mapping_id: 9, matched_word: "Kanan",
  exact: false, use_count: 0, also: [], ...over,
});

type Calls = { name: string; id: number | null; pick?: ComboboxPick }[];

function Harness({
  initial, calls, compact = true, fetchSuggestions, fetchMappingSuggestions,
}: {
  initial: Partial<ComboboxRow>;
  calls: Calls;
  compact?: boolean;
  fetchSuggestions?: (q: string, t: "EDI" | "IOP") => Promise<Suggestion[]>;
  fetchMappingSuggestions?: (q: string, t: "EDI" | "IOP") => Promise<MappingCandidate[]>;
}) {
  const [row, setRow] = useState<ComboboxRow>({
    customer_name: "Thiru", customer_id: null, product_type: "EDI", customer_suggestions: [], mapping_suggestions: [], ...initial,
  });
  return (
    <CustomerCombobox
      row={row}
      compact={compact}
      fetchSuggestions={fetchSuggestions}
      fetchMappingSuggestions={fetchMappingSuggestions}
      onChange={(name, id, pick) => { calls.push({ name, id, pick }); setRow((r) => ({ ...r, customer_name: name, customer_id: id })); }}
    />
  );
}

const open = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("textbox"));
  return user;
};

describe("column 1 — the usual fuzzy suggestions, unchanged (R-09)", () => {
  it("shows only the fuzzy list, with scores, when there are no alias / AI-mismatch candidates", async () => {
    render(<Harness calls={[]} initial={{ customer_suggestions: [fuzzy(1, "Selvam", 0.95), fuzzy(2, "Kannan", 0.8)] }} />);
    await open();
    const opts = screen.getAllByTestId("fuzzy-option");
    expect(opts.map((o) => o.textContent)).toEqual(["Selvam#195", "Kannan#280"]);        // compact: score without %
    expect(screen.queryByTestId("mapped-option")).toBeNull();
    expect(screen.queryByText(/Alias · AI mismatch/)).toBeNull();                    // no extra header / column
    expect(screen.queryByText("Matches")).toBeNull();
    expect(screen.getByTestId("customer-dropdown")).toBeInTheDocument();
  });

  it("non-compact (mobile card) shows percent scores", async () => {
    render(<Harness compact={false} calls={[]} initial={{ customer_suggestions: [fuzzy(1, "Selvam", 0.95)] }} />);
    await open();
    expect(screen.getByTestId("fuzzy-option").textContent).toBe("Selvam#195%");
  });

  it("renders nothing when there is nothing to suggest", async () => {
    render(<Harness calls={[]} initial={{}} />);
    await open();
    expect(screen.queryByTestId("customer-dropdown")).toBeNull();
  });

  it("picking a fuzzy option selects that customer and carries no mapping reference", async () => {
    const calls: Calls = [];
    render(<Harness calls={calls} initial={{ customer_suggestions: [fuzzy(1, "Selvam", 0.95)] }} />);
    const user = await open();
    await user.click(screen.getByText("Selvam"));
    expect(calls.at(-1)).toEqual({
      name: "Selvam", id: 1, pick: { mapping_ref: null, match_source: null, matched_customer_name: null },
    });
    await waitFor(() => expect(screen.queryByTestId("customer-dropdown")).toBeNull());
  });
});

describe("column 2 — alias / AI-mismatch candidates (R-10, R-12)", () => {
  const both = {
    customer_suggestions: [fuzzy(1, "Selvam", 0.7)],
    mapping_suggestions: [
      mapped({ id: 2, name: "Kannan", source: "ai_mismatch", mapping_id: 9, matched_word: "Thiru", exact: true, score: 1 }),
      mapped({ id: 3, name: "Anbu", source: "alias", mapping_id: 4, matched_word: "Thiruu", exact: false, score: 0.92 }),
    ],
  };

  it("shows both columns with headers, source badges, the matched word and an exact marker", async () => {
    render(<Harness calls={[]} initial={both} />);
    await open();
    const colMapped = screen.getByTestId("col-mapped");
    expect(within(screen.getByTestId("col-matches")).getByText("Selvam")).toBeInTheDocument();
    expect(screen.getByText("Matches")).toBeInTheDocument();
    expect(within(colMapped).getByText(/Alias · AI mismatch/)).toBeInTheDocument();
    const opts = within(colMapped).getAllByTestId("mapped-option");
    expect(opts).toHaveLength(2);
    expect(opts[0]).toHaveTextContent("Kannan");
    expect(opts[0]).toHaveTextContent("via “Thiru”");
    expect(opts[0]).toHaveTextContent("AI");
    expect(opts[0]).toHaveTextContent("=");                                          // exact
    expect(opts[1]).toHaveTextContent("ALIAS");
    expect(opts[1]).not.toHaveTextContent("=");
  });

  it("shows column 2 even when column 1 holds a confident match (user can still open it and choose)", async () => {
    render(<Harness calls={[]} initial={{ ...both, customer_suggestions: [fuzzy(1, "Selvam", 0.99)] }} />);
    await open();
    expect(screen.getAllByTestId("mapped-option")).toHaveLength(2);
    expect(screen.getAllByTestId("fuzzy-option")).toHaveLength(1);
  });

  it("shows only column 2 when column 1 is empty", async () => {
    render(<Harness calls={[]} initial={{ ...both, customer_suggestions: [] }} />);
    await open();
    expect(screen.queryByTestId("col-matches")).toBeNull();
    expect(screen.getAllByTestId("mapped-option")).toHaveLength(2);
  });

  it("keeps the order the server returned (exact first, then score)", async () => {
    render(<Harness calls={[]} initial={both} />);
    await open();
    expect(screen.getAllByTestId("mapped-option").map((o) => o.getAttribute("title"))).toEqual([
      "AI mismatch “Thiru”", "2nd alias “Thiruu”",
    ]);
  });

  it("picking a column-2 item selects the customer and records which mapping row was used (R-12, T-11)", async () => {
    const calls: Calls = [];
    render(<Harness calls={calls} initial={both} />);
    const user = await open();
    await user.click(screen.getAllByTestId("mapped-option")[1]);
    expect(calls.at(-1)).toEqual({
      name: "Anbu", id: 3,
      pick: { mapping_ref: { kind: "alias", id: 4 }, match_source: "alias", matched_customer_name: "Anbu" },
    });
  });

  it("two customers behind the same word are both listed", async () => {
    render(<Harness calls={[]} initial={{
      mapping_suggestions: [mapped({ id: 1, name: "Selvam A", mapping_id: 1 }), mapped({ id: 2, name: "Selvam B", mapping_id: 2 })],
    }} />);
    await open();
    expect(screen.getAllByTestId("mapped-option").map((o) => o.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Selvam A"), expect.stringContaining("Selvam B")]),
    );
  });
});

describe("keyboard", () => {
  const rowInit = {
    customer_suggestions: [fuzzy(1, "Selvam", 0.95), fuzzy(5, "Selva", 0.8)],
    mapping_suggestions: [mapped({ id: 2, name: "Kannan", mapping_id: 9 })],
  };

  it("ArrowDown opens, Enter picks the first item", async () => {
    const calls: Calls = [];
    render(<Harness calls={calls} initial={rowInit} />);
    const user = userEvent.setup();
    const input = screen.getByRole("textbox");
    input.focus();
    await user.keyboard("{ArrowDown}");                       // already open on focus; stays open
    await user.keyboard("{Enter}");
    expect(calls.at(-1)?.id).toBe(1);
  });

  it("walks through column 1 and continues into column 2, Escape closes", async () => {
    const calls: Calls = [];
    render(<Harness calls={calls} initial={rowInit} />);
    const user = await open();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");   // index 0 -> 1 -> 2 (first item of column 2)
    await user.keyboard("{Enter}");
    expect(calls.at(-1)).toMatchObject({ id: 2, pick: { mapping_ref: { kind: "ai_mismatch", id: 9 } } });
  });

  it("Escape closes the list", async () => {
    render(<Harness calls={[]} initial={rowInit} />);
    const user = await open();
    expect(screen.getByTestId("customer-dropdown")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("customer-dropdown")).toBeNull();
  });
});

describe("typing (R-11)", () => {
  it("un-assigns the row immediately and refreshes BOTH columns from the server", async () => {
    const calls: Calls = [];
    const fetchSuggestions = vi.fn(async () => [fuzzy(7, "Thirumal", 0.9)]);
    const fetchMappingSuggestions = vi.fn(async () => [mapped({ id: 8, name: "Murugan", mapping_id: 77, matched_word: "Thiru", exact: true, score: 1 })]);
    render(<Harness calls={calls} initial={{ customer_name: "", customer_id: 1 }}
      fetchSuggestions={fetchSuggestions} fetchMappingSuggestions={fetchMappingSuggestions} />);
    const user = await open();
    await user.type(screen.getByRole("textbox"), "Thiru");
    expect(calls.at(-1)).toEqual({ name: "Thiru", id: null, pick: undefined });            // typing clears the customer
    await waitFor(() => expect(screen.getAllByTestId("mapped-option")).toHaveLength(1));
    expect(fetchMappingSuggestions).toHaveBeenLastCalledWith("Thiru", "EDI");
    expect(fetchSuggestions).toHaveBeenLastCalledWith("Thiru", "EDI");
    expect(screen.getByTestId("mapped-option")).toHaveTextContent("Murugan");
    expect(screen.getByTestId("fuzzy-option")).toHaveTextContent("Thirumal");
  });

  it("while typing, column 2 follows the typed text — not the stale extract-time candidates", async () => {
    const fetchMappingSuggestions = vi.fn(async () => [] as MappingCandidate[]);
    render(<Harness calls={[]} initial={{ customer_name: "", mapping_suggestions: [mapped({ name: "Stale Candidate" })] }}
      fetchMappingSuggestions={fetchMappingSuggestions} />);
    const user = await open();
    expect(screen.getByText("Stale Candidate")).toBeInTheDocument();                         // before typing: extract-time list
    await user.type(screen.getByRole("textbox"), "zz");
    await waitFor(() => expect(fetchMappingSuggestions).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Stale Candidate")).toBeNull());
  });

  it("ignores an answer that arrives after a newer keystroke", async () => {
    let release!: (v: MappingCandidate[]) => void;
    const slow = new Promise<MappingCandidate[]>((r) => { release = r; });
    const fetchMappingSuggestions = vi.fn()
      .mockImplementationOnce(() => slow)
      .mockImplementation(async () => [mapped({ name: "Fresh", mapping_id: 2 })]);
    render(<Harness calls={[]} initial={{ customer_name: "" }} fetchMappingSuggestions={fetchMappingSuggestions} />);
    const user = await open();
    const input = screen.getByRole("textbox");
    await user.type(input, "ab");                                    // first request (slow)
    await waitFor(() => expect(fetchMappingSuggestions).toHaveBeenCalledTimes(1));
    await user.type(input, "c");                                     // newer request (fast)
    await waitFor(() => expect(screen.getByText("Fresh")).toBeInTheDocument());
    release([mapped({ name: "Late Stale", mapping_id: 1 })]);        // the slow one finally answers
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Late Stale")).toBeNull();
    expect(screen.getByText("Fresh")).toBeInTheDocument();
  });

  it("a failing lookup never breaks the dropdown", async () => {
    const fetchMappingSuggestions = vi.fn(async () => { throw new Error("boom"); });
    const fetchSuggestions = vi.fn(async () => [fuzzy(1, "Selvam", 0.9)]);
    render(<Harness calls={[]} initial={{ customer_name: "" }} fetchSuggestions={fetchSuggestions}
      fetchMappingSuggestions={fetchMappingSuggestions} />);
    const user = await open();
    await user.type(screen.getByRole("textbox"), "se");
    await waitFor(() => expect(screen.getByText("Selvam")).toBeInTheDocument());
  });
});

describe("the customer id under each name (CI-01, CI-02)", () => {
  it("shows #id under every match, with the balance when known, so customers with the same name can be told apart (CI-01)", async () => {
    render(<Harness calls={[]} initial={{ customer_name: "giri", customer_suggestions: [{ id: 445, name: "Girija", score: 1, balance: 30000 }, { id: 446, name: "Girija", score: 1 }] }} />);
    await open();
    const ids = screen.getAllByTestId("fuzzy-option").map((o) => within(o).getByTestId("option-id").textContent);
    expect(ids).toEqual(["#445 · ₹30,000", "#446"]);
  });

  it("an alias / AI-mismatch suggestion shows its #id too (CI-02)", async () => {
    render(<Harness calls={[]} initial={{ customer_suggestions: [fuzzy(1, "Selvam", 0.95)], mapping_suggestions: [mapped({ id: 312, name: "Raji", matched_word: "raj" })] }} />);
    await open();
    expect(within(screen.getByTestId("mapped-option")).getByTestId("option-id")).toHaveTextContent("#312");
    expect(screen.getByTestId("mapped-option")).toHaveTextContent("via “raj”");
  });
});

describe("IOP: interest frequency and loan date beside each name (CI-03 ... CI-05)", () => {
  it("typing on an IOP row: every match shows how often interest is collected and the loan date (CI-03)", async () => {
    const fetchSuggestions = vi.fn(async () => [
      { id: 306, name: "sakthivel", score: 1, frequency: 10, loanStart: "2026-04-03" },
      { id: 411, name: "sakthivel", score: 1, frequency: 30, loanStart: "2026-07-15" },
    ] as Suggestion[]);
    const fetchMappingSuggestions = vi.fn(async () => [mapped({ id: 306, name: "sakthivel", matched_word: "Mechanic Sakthivel", frequency: 10, loan_start_date: "2026-04-03" })]);
    render(<Harness calls={[]} initial={{ customer_name: "", product_type: "IOP" }} fetchSuggestions={fetchSuggestions} fetchMappingSuggestions={fetchMappingSuggestions} />);
    const user = await open();
    await user.type(screen.getByRole("textbox"), "sakthivel");
    await waitFor(() => expect(screen.getAllByTestId("fuzzy-option")).toHaveLength(2));
    const lines = screen.getAllByTestId("fuzzy-option").map((o) => within(o).getByTestId("option-id").textContent);
    expect(lines).toEqual(["#306 · 10 days · 03-04-2026", "#411 · 30 days · 15-07-2026"]);
    expect(within(screen.getByTestId("mapped-option")).getByTestId("option-frequency")).toHaveTextContent("10 days");
    expect(within(screen.getByTestId("mapped-option")).getByTestId("option-loan-date")).toHaveTextContent("03-04-2026");
  });

  it("an EDI row shows neither (CI-04)", async () => {
    render(<Harness calls={[]} initial={{ customer_suggestions: [{ id: 5, name: "Selvam", score: 1, frequency: 10, loanStart: "2026-04-03" }] }} />);
    await open();
    expect(screen.queryByTestId("option-frequency")).toBeNull();
    expect(screen.queryByTestId("option-loan-date")).toBeNull();
  });

  it("unknown values are just left out (CI-05)", async () => {
    render(<Harness calls={[]} initial={{ product_type: "IOP", customer_suggestions: [{ id: 7, name: "Ravi", score: 1, frequency: null, loanStart: "2026-01-09" }] }} />);
    await open();
    expect(screen.queryByTestId("option-frequency")).toBeNull();
    expect(screen.getByTestId("option-loan-date")).toHaveTextContent("09-01-2026");
  });
});

describe("auto-filled customer is coloured by its match score (AF-01..04)", () => {
  const input = () => screen.getByRole("textbox");

  it("green at 90 % and above, amber from 75 %, red below (AF-01)", () => {
    const { unmount } = render(<Harness calls={[]} initial={{ customer_id: 1, match_score: 0.96 }} />);
    expect(input().className).toMatch(/text-positive-ink/);
    expect(input().getAttribute("data-score")).toBe("96");
    unmount();
    const b = render(<Harness calls={[]} initial={{ customer_id: 1, match_score: 0.8 }} />);
    expect(input().className).toMatch(/text-neutral-ink/);
    b.unmount();
    render(<Harness calls={[]} initial={{ customer_id: 1, match_score: 0.42 }} />);
    expect(input().className).toMatch(/text-negative-ink/);
    expect(input().className).not.toMatch(/text-foreground/);
  });

  it("no score (picked or typed by the user) keeps the normal colour; no customer stays amber (AF-02)", () => {
    const { unmount } = render(<Harness calls={[]} initial={{ customer_id: 1, match_score: null }} />);
    expect(input().className).toMatch(/text-foreground/);
    expect(input().getAttribute("data-score")).toBeNull();
    unmount();
    render(<Harness calls={[]} initial={{ customer_id: null, match_score: 0.42 }} />);
    expect(input().className).toMatch(/text-neutral-ink/);
  });

  it("the mobile card input is coloured the same way (AF-03)", () => {
    render(<Harness compact={false} calls={[]} initial={{ customer_id: 1, match_score: 0.5 }} />);
    expect(input().className).toMatch(/text-negative-ink/);
    expect(input().className).toMatch(/border-negative-line/);
    expect(input().className).not.toMatch(/border-positive-line/);
  });

  it("matchTone / scoreTextClass bands (AF-04)", () => {
    expect(matchTone({ customer_id: 1, match_score: 0.9 })).toMatch(/positive/);
    expect(matchTone({ customer_id: 1, match_score: 0.75 })).toMatch(/neutral/);
    expect(matchTone({ customer_id: 1, match_score: 0.7499 })).toMatch(/negative/);
    expect(matchTone({ customer_id: null, match_score: 0.95 })).toBeNull();
    expect(matchTone({ customer_id: 1 })).toBeNull();
    expect(scoreTextClass(1)).toMatch(/positive/);
  });
});
