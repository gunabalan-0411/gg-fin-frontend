/** The snippets column in the Customer Management step. SC-01 ... SC-02. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { SnippetColumn } from "./SnippetColumn";

const SNIPS = [
  { id: "a", dataUrl: "data:image/png;base64,A", page: 1 },
  { id: "b", dataUrl: "data:image/png;base64,B", page: 2 },
];

describe("SnippetColumn", () => {
  it("shows the snippets one under another, in the order they were cut, with their page (SC-01)", () => {
    render(<SnippetColumn snippets={SNIPS} />);
    const col = screen.getByTestId("snippet-column");
    expect(col.parentElement).toBe(document.body);                         // above the step and its dimmed dialogs
    expect(col).toHaveTextContent("Snippets · 2");
    const items = within(col).getAllByTestId("snippet");
    expect(items.map((f) => f.textContent)).toEqual(["#1 · page 1", "#2 · page 2"]);
    expect(within(items[1]).getByRole("img")).toHaveAttribute("src", "data:image/png;base64,B");
  });

  it("the cross removes that snippet only (SC-02)", () => {
    const onRemove = vi.fn();
    render(<SnippetColumn snippets={SNIPS} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove snippet 2" }));
    expect(onRemove).toHaveBeenCalledWith("b");
  });
});

describe("SnippetColumn beside an open dialog", () => {
  it("pressing on the column does not close the customer form, and dialogs centre to the right of it (SC-03)", async () => {
    const { Modal } = await import("@/components/ui/Modal");
    const onClose = vi.fn();
    const { unmount } = render(<><Modal open onClose={onClose} title="Add Customer"><input aria-label="Name" /></Modal><SnippetColumn snippets={SNIPS} onRemove={vi.fn()} /></>);
    expect(document.documentElement.style.getPropertyValue("--dialog-left-inset")).toBe("16rem");
    await new Promise((r) => setTimeout(r, 0));                               // Radix starts listening for outside presses on the next tick
    fireEvent.pointerDown(screen.getAllByTestId("snippet")[0]);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);                                      // control: a press elsewhere still closes it
    expect(onClose).toHaveBeenCalled();
    unmount();
    expect(document.documentElement.style.getPropertyValue("--dialog-left-inset")).toBe("");
  });
});
