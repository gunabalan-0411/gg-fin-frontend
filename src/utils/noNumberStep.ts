/**
 * Number boxes must never change by themselves: the up / down arrows are hidden in index.css, and this stops the
 * mouse wheel (over a focused number box) and the Up / Down keys from stepping the value. Typing is unaffected.
 * Returns a function that removes the listeners.
 */
export function installNoNumberStep(doc: Document = document): () => void {
  const isNumberBox = (el: EventTarget | null): el is HTMLInputElement =>
    el instanceof HTMLInputElement && el.type === "number";

  const onWheel = (e: WheelEvent) => {
    if (isNumberBox(e.target) && doc.activeElement === e.target) e.preventDefault();   // otherwise the wheel steps the value
  };
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && isNumberBox(e.target)) e.preventDefault();
  };
  doc.addEventListener("wheel", onWheel, { passive: false });
  doc.addEventListener("keydown", onKey);
  return () => {
    doc.removeEventListener("wheel", onWheel);
    doc.removeEventListener("keydown", onKey);
  };
}
