// The OCR page image, with snipping: double-click and HOLD the second press, drag a box, let go -> "Save this snippet?" (Save / Delete).
// Mouse only (desktop). The saved snippets are shown beside the Customer Management step.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import toast from "react-hot-toast";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { cropDataUrl, snipRect, tooSmall, type Frac } from "@/utils/snip";

export function SnippableImage({ src, alt, onSnip, className, style, children }: {
  src: string;
  alt: string;
  onSnip: (dataUrl: string) => void;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;                 // drawn over the image (e.g. the scan overlay)
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const start = useRef<Frac | null>(null);
  const [drag, setDrag] = useState<{ a: Frac; b: Frac } | null>(null);
  const [pending, setPending] = useState<string | null>(null);     // the cut-out waiting for Save / Delete
  const dragging = drag !== null;

  const frac = (clientX: number, clientY: number): Frac => {
    const r = imgRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return { x: 0, y: 0 };
    return { x: (clientX - r.left) / r.width, y: (clientY - r.top) / r.height };
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.detail < 2 || !imgRef.current) return;
    if (pending || !e.currentTarget.contains(e.target as Node)) return;  // presses inside the Save / Delete popup bubble here through React      // only the (held) second press of a double-click starts a snip
    e.preventDefault();                                                   // no text selection, no image drag ghost
    const p = frac(e.clientX, e.clientY);
    start.current = p;
    setDrag({ a: p, b: p });
  };

  useEffect(() => {
    if (!dragging) return;
    const move = (e: MouseEvent) => start.current && setDrag({ a: start.current, b: frac(e.clientX, e.clientY) });
    const up = (e: MouseEvent) => {
      const a = start.current;
      start.current = null;
      setDrag(null);
      const r = imgRef.current?.getBoundingClientRect();
      if (!a || !r) return;
      const box = snipRect(a, frac(e.clientX, e.clientY));
      if (tooSmall(box, r.width, r.height)) return;
      cropDataUrl(src, box).then(setPending).catch(() => toast.error("Could not cut that part of the page"));
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, src]);

  const box = drag ? snipRect(drag.a, drag.b) : null;
  return (
    <div data-testid="snip-area" className={className} style={{ ...style, cursor: dragging ? "crosshair" : undefined }} onMouseDown={onMouseDown}>
      <img ref={imgRef} src={src} alt={alt} className="w-full select-none" draggable={false} onDragStart={(e) => e.preventDefault()} />
      {children}
      {box && (
        <div data-testid="snip-box" className="pointer-events-none absolute z-20 border-2 border-primary bg-primary/10"
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />
      )}
      <Modal open={pending !== null} onClose={() => setPending(null)} title="Save this snippet?">
        {pending && (
          <div className="space-y-4">
            <div className="flex max-h-[60vh] justify-center overflow-auto rounded-lg border border-border bg-white">
              <img src={pending} alt="Snippet preview" className="max-h-[60vh] object-contain" />
            </div>
            <p className="text-xs text-muted-foreground">Saved snippets show on the left in the Customer Management step.</p>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setPending(null)}>Delete</Button>
              <Button type="button" className="flex-1" autoFocus onClick={() => { onSnip(pending); setPending(null); }}>Save</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
