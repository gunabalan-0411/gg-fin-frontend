import { afterEach, describe, expect, it } from "vitest";
import { installNoNumberStep } from "./noNumberStep";

let remove: (() => void) | null = null;
afterEach(() => { remove?.(); remove = null; document.body.innerHTML = ""; });

const box = (type = "number") => {
  const i = document.createElement("input");
  i.type = type;
  document.body.appendChild(i);
  return i;
};
const wheel = (el: Element) => { const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 }); el.dispatchEvent(e); return e; };
const key = (el: Element, k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };

describe("number boxes never step (NS-01..03)", () => {
  it("the wheel over a focused number box is blocked; unfocused or text boxes are left alone (NS-01)", () => {
    remove = installNoNumberStep();
    const n = box(); const t = box("text");
    expect(wheel(n).defaultPrevented).toBe(false);          // not focused: the page scrolls as usual
    n.focus();
    expect(wheel(n).defaultPrevented).toBe(true);
    t.focus();
    expect(wheel(t).defaultPrevented).toBe(false);
  });

  it("Up / Down keys do not step a number box; other keys and text boxes are untouched (NS-02)", () => {
    remove = installNoNumberStep();
    const n = box(); const t = box("text");
    expect(key(n, "ArrowUp").defaultPrevented).toBe(true);
    expect(key(n, "ArrowDown").defaultPrevented).toBe(true);
    expect(key(n, "5").defaultPrevented).toBe(false);
    expect(key(t, "ArrowUp").defaultPrevented).toBe(false);
  });

  it("the returned function removes the listeners (NS-03)", () => {
    installNoNumberStep()();
    const n = box(); n.focus();
    expect(wheel(n).defaultPrevented).toBe(false);
    expect(key(n, "ArrowUp").defaultPrevented).toBe(false);
  });
});
