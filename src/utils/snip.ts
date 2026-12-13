// Snipping part of the OCR page image: the box is kept as FRACTIONS (0..1) of the shown image, so it is right at any zoom, and the crop is
// taken from the original image at full resolution.

export interface Frac { x: number; y: number }
export interface SnipBox { x: number; y: number; w: number; h: number }      // fractions of the image

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** The box between two points, dragged in any direction, kept inside the image. */
export function snipRect(a: Frac, b: Frac): SnipBox {
  const x1 = clamp(Math.min(a.x, b.x)), x2 = clamp(Math.max(a.x, b.x));
  const y1 = clamp(Math.min(a.y, b.y)), y2 = clamp(Math.max(a.y, b.y));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** A plain double-click (or a tiny wobble) is not a snip: either side of 8 screen pixels or less is ignored. */
export function tooSmall(box: SnipBox, shownWidth: number, shownHeight: number, minPx = 8): boolean {
  return box.w * shownWidth <= minPx || box.h * shownHeight <= minPx;
}

/** Cut the box out of the image (a data: or http URL) at its natural resolution; resolves to a PNG data URL. */
export function cropDataUrl(src: string, box: SnipBox): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const sx = Math.round(box.x * img.naturalWidth), sy = Math.round(box.y * img.naturalHeight);
      const sw = Math.max(1, Math.round(box.w * img.naturalWidth)), sh = Math.max(1, Math.round(box.h * img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("no canvas"));
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("image did not load"));
    img.src = src;
  });
}
