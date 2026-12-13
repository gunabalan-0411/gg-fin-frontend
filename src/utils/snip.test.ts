/** Snipping maths. SN-01 ... SN-04. */
import { describe, expect, it } from "vitest";
import { snipRect, tooSmall } from "./snip";

describe("snipRect / tooSmall", () => {
  it("is the same box whichever way it is dragged (SN-01)", () => {
    const box = { x: 0.2, y: 0.1, w: 0.3, h: 0.4 };
    for (const [a, b] of [[{ x: 0.2, y: 0.1 }, { x: 0.5, y: 0.5 }], [{ x: 0.5, y: 0.5 }, { x: 0.2, y: 0.1 }], [{ x: 0.5, y: 0.1 }, { x: 0.2, y: 0.5 }]]) {
      const got = snipRect(a, b);
      expect(got.x).toBeCloseTo(box.x); expect(got.y).toBeCloseTo(box.y); expect(got.w).toBeCloseTo(box.w); expect(got.h).toBeCloseTo(box.h);
    }
  });

  it("stays inside the image when the mouse leaves it (SN-02)", () => {
    expect(snipRect({ x: -0.3, y: 0.5 }, { x: 1.4, y: 2 })).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
  });

  it("a plain double-click or a tiny drag is not a snip: 8 screen pixels or less on either side (SN-03)", () => {
    expect(tooSmall({ x: 0, y: 0, w: 0, h: 0 }, 560, 800)).toBe(true);
    expect(tooSmall({ x: 0, y: 0, w: 8 / 560, h: 0.5 }, 560, 800)).toBe(true);
    expect(tooSmall({ x: 0, y: 0, w: 0.5, h: 8 / 800 }, 560, 800)).toBe(true);
    expect(tooSmall({ x: 0, y: 0, w: 9 / 560, h: 9 / 800 }, 560, 800)).toBe(false);
  });

  it("the size check uses the size shown on screen, so zooming in lets smaller parts be cut (SN-04)", () => {
    const box = { x: 0, y: 0, w: 0.01, h: 0.01 };
    expect(tooSmall(box, 560, 800)).toBe(true);           // 5.6 x 8 px
    expect(tooSmall(box, 1120, 1600)).toBe(false);        // 11.2 x 16 px at 200%
  });
});
