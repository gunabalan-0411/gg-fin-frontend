// The snippets cut from the OCR page, one under another, on the left of the Customer Management step.
// Rendered into <body> above the step (z 51), so it stays visible while the Add / Edit customer form (a dimmed dialog) is open.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { OcrSnippet } from "@/types";

export const SNIPPET_COLUMN_WIDTH = "w-64";

export function SnippetColumn({ snippets, onRemove }: { snippets: OcrSnippet[]; onRemove?: (id: string) => void }) {
  useEffect(() => {                                   // dialogs centre to the right of the column instead of under it
    document.documentElement.style.setProperty("--dialog-left-inset", "16rem");
    return () => { document.documentElement.style.removeProperty("--dialog-left-inset"); };
  }, []);
  return createPortal(
    <aside data-testid="snippet-column" data-dialog-passthrough className={`pointer-events-auto fixed left-0 top-14 bottom-0 z-[51] ${SNIPPET_COLUMN_WIDTH} overflow-y-auto border-r border-border bg-secondary p-3`}>
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[.08em] text-muted-foreground">Snippets · {snippets.length}</p>
      <div className="space-y-3">
        {snippets.map((s, i) => (
          <figure key={s.id} data-testid="snippet" className="group relative overflow-hidden rounded-lg border border-border bg-card">
            <img src={s.dataUrl} alt={`Snippet ${i + 1}, page ${s.page}`} className="block w-full bg-white" />
            <figcaption className="px-2 py-1 text-[10.5px] text-muted-foreground">#{i + 1} · page {s.page}</figcaption>
            {onRemove && (
              <button aria-label={`Remove snippet ${i + 1}`} onClick={() => onRemove(s.id)}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-white opacity-70 transition-opacity hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </figure>
        ))}
      </div>
    </aside>,
    document.body,
  );
}
