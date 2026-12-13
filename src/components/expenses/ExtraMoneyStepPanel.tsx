// The OCR page's "Extra money" step (step 6, after Daily Expenses): money that came in on a day of the sheet beyond its entries.
// Each line is saved as an Unclaimed Amount (Expenses -> Unclaimed Amount; the dashboard adds it to the month's income).
// Per date there can be several lines: Amount, EDI / IOP, Notes (optional). Blank lines are ignored.
import { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import toast from "react-hot-toast";
import { unclaimedBalancesApi } from "@/services/api";

const ddmmToIso = (dmy: string): string => {
  const parts = dmy.split("-");
  if (parts.length !== 3) return "";
  const [d, m, y] = parts;
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso: string): string => {
  const p = iso.split("-");
  return p.length !== 3 ? iso : `${p[2]} ${MONTHS[parseInt(p[1], 10) - 1] ?? ""} ${p[0]}`;
};

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

interface ExtraLine { key: string; amount: string; product: "edi" | "iop"; notes: string }
let seq = 0;
const newLine = (): ExtraLine => ({ key: `x${++seq}`, amount: "", product: "edi", notes: "" });
const active = (l: ExtraLine) => Number(l.amount) > 0;

export function ExtraMoneyStepPanel({ dates, isMobile, onDone, onSkip, onSkipAll }: {
  dates: string[];                       // dd-mm-yyyy
  isMobile: boolean;
  onDone: () => void;
  onSkip: () => void;
  onSkipAll: () => void;
}) {
  const [lines, setLines] = useState<Record<string, ExtraLine[]>>(() => Object.fromEntries(dates.map((d) => [d, [newLine()]])));
  const [saving, setSaving] = useState(false);

  const patch = (date: string, key: string, p: Partial<ExtraLine>) =>
    setLines((prev) => ({ ...prev, [date]: prev[date].map((l) => (l.key === key ? { ...l, ...p } : l)) }));
  const addLine = (date: string) => setLines((prev) => ({ ...prev, [date]: [...prev[date], newLine()] }));
  const removeLine = (date: string, key: string) =>
    setLines((prev) => ({ ...prev, [date]: prev[date].length > 1 ? prev[date].filter((l) => l.key !== key) : [newLine()] }));

  const dateTotal = (date: string) => (lines[date] ?? []).filter(active).reduce((s, l) => s + Number(l.amount), 0);
  const grandTotal = dates.reduce((s, d) => s + dateTotal(d), 0);
  const count = dates.reduce((s, d) => s + (lines[d] ?? []).filter(active).length, 0);

  const handleSave = async () => {
    const entered = dates.flatMap((d) => (lines[d] ?? []).filter(active).map((l) => ({ date: d, line: l })));
    if (entered.length === 0) { onDone(); return; }
    setSaving(true);
    let saved = 0;
    try {
      for (const { date, line } of entered) {
        await unclaimedBalancesApi.create({
          date: ddmmToIso(date), product: line.product, customer_id: null, customer_name: null,
          amount: Number(line.amount), notes: line.notes.trim() || "Extra money (OCR)",
        });
        saved += 1;
      }
      toast.success(`${saved} extra amount${saved > 1 ? "s" : ""} saved · ${inr(grandTotal)}`);
      onDone();
    } catch {
      // the ones before the failure are saved: say how many, keep the panel open (the saved lines are taken off so a retry does not repeat them)
      const done = new Set(entered.slice(0, saved).map((e) => e.line.key));
      if (saved > 0) setLines((prev) => Object.fromEntries(Object.entries(prev).map(([d, ls]) => {
        const left = ls.filter((l) => !done.has(l.key));
        return [d, left.length ? left : [newLine()]];
      })));
      toast.error(saved > 0 ? `${saved} saved, the rest failed — press Save again for the rest` : "Failed to save the extra money — nothing was saved");
    } finally {
      setSaving(false);
    }
  };

  const body = (
    <>
      <div className="flex items-center gap-2.5 px-4 py-3 bg-secondary border-b border-border flex-shrink-0">
        <div className="w-6 h-6 rounded-full bg-foreground flex items-center justify-center flex-shrink-0">
          <span className="text-[10px] font-bold text-background">6</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Extra Money</p>
          <p className="text-[11px] text-muted-foreground">Money received on the day beyond the sheet · saved as Unclaimed Amount</p>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {dates.map((date) => (
          <div key={date} data-testid="extra-date" data-date={date} className="rounded-xl border border-border bg-background p-3 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[10.5px] font-semibold text-muted-foreground uppercase tracking-wide">{fmtDate(ddmmToIso(date))}</p>
              {dateTotal(date) > 0 && <p data-testid="extra-date-total" className="font-mono text-[11px] font-semibold text-foreground/80">{inr(dateTotal(date))}</p>}
            </div>
            {lines[date].map((line, i) => (
              <div key={line.key} data-testid="extra-line" className={`space-y-2 ${i > 0 ? "border-t border-border/60 pt-3" : ""}`}>
                <div className="flex items-center gap-2">
                  <div className="flex rounded-lg border border-border overflow-hidden flex-shrink-0">
                    {(["edi", "iop"] as const).map((p) => (
                      <button key={p} type="button" aria-pressed={line.product === p} onClick={() => patch(date, line.key, { product: p })}
                        className={`px-2.5 py-2 text-[11px] font-bold transition-colors ${line.product === p ? "bg-foreground text-background" : "bg-card text-muted-foreground hover:text-foreground"}`}>
                        {p.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-1 items-center gap-1 rounded-lg border border-border bg-card px-2.5">
                    <span className="text-[11px] text-muted-foreground">₹</span>
                    <input type="number" min={0} inputMode="decimal" aria-label="Extra amount" placeholder="0" value={line.amount}
                      onChange={(e) => patch(date, line.key, { amount: e.target.value })}
                      className="w-full bg-transparent py-2 font-mono text-sm font-semibold outline-none" />
                  </div>
                  {(lines[date].length > 1 || line.amount || line.notes) && (
                    <button type="button" aria-label="Remove this line" onClick={() => removeLine(date, line.key)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted/40 hover:text-foreground">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <input aria-label="Extra notes" placeholder="Notes (optional) — where it came from" value={line.notes}
                  onChange={(e) => patch(date, line.key, { notes: e.target.value })}
                  className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm outline-none placeholder:text-muted-foreground/60" />
              </div>
            ))}
            <button type="button" onClick={() => addLine(date)}
              className="flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover:text-foreground">
              <Plus className="h-3 w-3" /> Add another amount
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2 p-4 border-t border-border bg-secondary flex-shrink-0">
        <div data-testid="extra-total" className="flex items-baseline justify-between px-1">
          <span className="text-xs font-medium text-muted-foreground">Total extra{count > 0 ? ` · ${count} ${count === 1 ? "entry" : "entries"}` : ""}</span>
          <span className="font-mono text-base font-bold">{inr(grandTotal)}</span>
        </div>
        <button onClick={handleSave} disabled={saving}
          className="w-full py-2.5 rounded-xl bg-foreground text-background text-sm font-semibold hover:bg-foreground/85 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Saving…" : "Save & Continue"}
        </button>
        <div className="flex gap-2">
          <button onClick={onSkip} className="flex-1 py-2 rounded-xl border border-border text-sm text-muted-foreground hover:bg-muted/40 transition-colors">Skip</button>
          <button onClick={onSkipAll} className="flex-1 py-2 rounded-xl border border-border text-sm text-muted-foreground hover:bg-muted/40 transition-colors">Skip All</button>
        </div>
      </div>
    </>
  );

  if (isMobile) return <div data-testid="extra-panel" className="fixed inset-0 z-50 flex flex-col bg-card">{body}</div>;
  return (
    <div data-testid="extra-panel" className="fixed right-0 top-0 bottom-0 z-40 flex flex-col bg-card border-l border-border shadow-2xl" style={{ width: 400 }}>
      {body}
    </div>
  );
}
