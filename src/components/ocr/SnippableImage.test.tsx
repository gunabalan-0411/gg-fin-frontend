/** Snipping the OCR page: double-click and hold, drag, let go -> Save / Delete. SI-01 ... SI-07. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/utils/snip", async (orig) => ({ ...(await orig<typeof import("@/utils/snip")>()), cropDataUrl: vi.fn() }));

import toast from "react-hot-toast";
import { cropDataUrl } from "@/utils/snip";
import { SnippableImage } from "./SnippableImage";

const crop = cropDataUrl as unknown as ReturnType<typeof vi.fn>;

// The page is shown 500 x 1000 px with its top-left corner at (100, 50).
function setup() {
  const onSnip = vi.fn();
  render(<SnippableImage src="data:image/png;base64,AAAA" alt="Page 1" onSnip={onSnip} className="relative" />);
  const img = screen.getByAltText("Page 1");
  img.getBoundingClientRect = () => ({ left: 100, top: 50, width: 500, height: 1000, right: 600, bottom: 1050, x: 100, y: 50, toJSON: () => ({}) });
  return { onSnip, area: screen.getByTestId("snip-area") };
}
const drag = (area: HTMLElement, from: [number, number], to: [number, number], detail = 2) => {
  fireEvent.mouseDown(area, { button: 0, detail, clientX: from[0], clientY: from[1] });
  fireEvent.mouseMove(window, { clientX: to[0], clientY: to[1] });
  fireEvent.mouseUp(window, { clientX: to[0], clientY: to[1] });
};

beforeEach(() => {
  vi.clearAllMocks();
  crop.mockResolvedValue("data:image/png;base64,SNIP");
});

describe("SnippableImage", () => {
  it("double-click-and-drag cuts that box (as fractions of the page) and asks Save or Delete (SI-01)", async () => {
    const { area } = setup();
    drag(area, [150, 150], [350, 250]);                                    // 50..250 x 100..200 px of a 500 x 1000 page
    await screen.findByRole("dialog", { name: "Save this snippet?" });
    const [src, box] = crop.mock.calls[0];
    expect(src).toBe("data:image/png;base64,AAAA");
    expect(box.x).toBeCloseTo(0.1); expect(box.y).toBeCloseTo(0.1); expect(box.w).toBeCloseTo(0.4); expect(box.h).toBeCloseTo(0.1);
    expect(screen.getByAltText("Snippet preview")).toHaveAttribute("src", "data:image/png;base64,SNIP");
  });

  it("Save keeps the snippet; Delete throws it away (SI-02)", async () => {
    const { area, onSnip } = setup();
    drag(area, [150, 150], [350, 250]);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(onSnip).toHaveBeenCalledWith("data:image/png;base64,SNIP");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    drag(area, [150, 150], [350, 250]);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(onSnip).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Escape is the same as Delete (SI-03)", async () => {
    const { area, onSnip } = setup();
    drag(area, [150, 150], [350, 250]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSnip).not.toHaveBeenCalled();
  });

  it("a single press and drag does nothing - only the held second press of a double-click starts a snip (SI-04)", () => {
    const { area } = setup();
    drag(area, [150, 150], [350, 250], 1);
    expect(screen.queryByTestId("snip-box")).toBeNull();
    expect(crop).not.toHaveBeenCalled();
  });

  it("a plain double-click (no drag) opens nothing (SI-05)", () => {
    const { area } = setup();
    drag(area, [150, 150], [153, 152]);
    expect(crop).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the box while dragging, in any direction, and letting go outside the page still finishes it (SI-06)", async () => {
    const { area } = setup();
    fireEvent.mouseDown(area, { button: 0, detail: 2, clientX: 350, clientY: 250 });
    fireEvent.mouseMove(window, { clientX: 150, clientY: 150 });
    const box = screen.getByTestId("snip-box");
    expect(box.style.left).toBe("10%");
    expect(box.style.width).toBe("40%");
    fireEvent.mouseUp(window, { clientX: 2000, clientY: 2000 });          // far outside: clamped to the page edge
    await screen.findByRole("dialog");
    const [, got] = crop.mock.calls[0];
    expect(got.x).toBeCloseTo(0.5); expect(got.w).toBeCloseTo(0.5); expect(got.y).toBeCloseTo(0.2); expect(got.h).toBeCloseTo(0.8);
    expect(screen.queryByTestId("snip-box")).toBeNull();
  });

  it("says so when the cut fails, and opens nothing (SI-07)", async () => {
    crop.mockRejectedValue(new Error("no canvas"));
    const { area } = setup();
    drag(area, [150, 150], [350, 250]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not cut that part of the page"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
