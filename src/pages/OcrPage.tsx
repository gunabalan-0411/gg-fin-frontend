import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  FileText,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Scan,
  Send,
  Trash2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  ClipboardList,
  RefreshCw,
  RotateCcw,
  Wifi,
  CheckCircle,
  Plus,
  ZoomIn,
  ZoomOut,
  Download,
  Search,
  Layers,
  Undo2,
  Redo2,
  PenLine,
  CalendarDays,
  Scissors,
} from "lucide-react";
import { useIsMobile } from "@/hooks/useBreakpoint";
import { ocrApi, upiApi, customersApi, nameMappingsApi, trainingDataApi, type UpiPairing } from "@/services/api";
import { CustomerStepOverlay } from "@/components/CustomerStepOverlay";
import { TrainingDataToggle } from "@/components/TrainingDataToggle";
import { UpiTxnItem } from "@/components/ocr/UpiTxnItem";
import { IopSplitPanel, SplitToggle } from "@/components/ocr/IopSplitPanel";
import { balanceAfterDay } from "@/utils/ocrBalance";
import { canSplit, checkRecords, isSplit, localSplitIssue, principalOf, wantsCheck } from "@/utils/iopSplit";
import { ExpenseStepPanel } from "@/components/expenses/ExpenseStepPanel";
import { ExtraMoneyStepPanel } from "@/components/expenses/ExtraMoneyStepPanel";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { buildOcrTrainingRows, ocrFormData, trainingErrorMessage } from "@/utils/trainingData";
import { gmailSyncError, gmailSyncOk, unlinkError } from "@/utils/upiSync";
import {
  applyPairing, consumedIds, dropPairingsForRow, extractedAmount, findVpaOwner, isSatisfied, matchLabel, matchTags, reconcile, remainingAmount,
  planAutoPairings, removePairing, rowForMappedTxn, clearLinks, sharesLink, withoutSavedVpa, type PairKind, type Pairing, type PairingState, type RowSnapshot, type SavedVpa, type VpaOwner,
} from "@/utils/upiPairing";
import { CustomerCombobox, matchTone, type ComboboxPick, type Suggestion } from "@/components/ocr/CustomerCombobox";
import { NameMappingModal } from "@/components/NameMappingModal";
import { ScanOverlay } from "@/components/ocr/ScanOverlay";
import { SnippableImage } from "@/components/ocr/SnippableImage";
import { usePageInk } from "@/hooks/usePageInk";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  clearedCustomer, dbCustomerName, MappingEditButton, MatchBadge, RememberBanner, pickPatch, type RowMappingFields,
} from "@/components/ocr/rowMapping";
import type { IopSplitCheck, MappingCandidate, MappingKind, OcrSnippet } from "@/types";
import { ImageCropModal } from "@/components/ImageCropModal";
import toast from "react-hot-toast";
import { BrandMark } from "@/components/BrandMark";

// ── Types ─────────────────────────────────────────────────────────────────────
type Row = {
  uid: string;
  collection_date: string;
  customer_name: string;
  customer_id: number | null;
  product_type: "EDI" | "IOP";
  payment_mode: "CASH" | "ONLINE";
  is_paid: boolean;
  amount: number;
  confidence_score: number;
  notes: string;
  customer_suggestions: Suggestion[];
  principal?: number;                                     // IOP only: the part of `amount` that is principal (the rest is interest)
} & RowMappingFields;                                     // alias / AI-mismatch mapping fields

type UpiTxn = {
  id: number;
  upi_ref_no: string;
  amount: string;
  transaction_type: "credit" | "debit";
  sender_vpa: string | null;
  sender_name: string | null;
  notes: string | null;
  transaction_date: string;
  mapped_customer_name: string | null;
  mapped_customer_id: number | null;
  mapped_customer_type: string | null;
};

// ── Utilities ─────────────────────────────────────────────────────────────────
function mkUid() {
  return Math.random().toString(36).slice(2, 9);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ── Per-model timing (persisted in localStorage) ───────────────────────────────
const MODEL_TIMING_KEY = "ocr_model_timings";
type ModelTiming = { count: number; avgMs: number };

function loadModelTimings(): Record<string, ModelTiming> {
  try { return JSON.parse(localStorage.getItem(MODEL_TIMING_KEY) ?? "{}"); }
  catch { return {}; }
}

function saveModelTiming(model: string, elapsedMs: number): void {
  const t = loadModelTimings();
  const prev = t[model] ?? { count: 0, avgMs: 0 };
  const n = prev.count + 1;
  t[model] = { count: n, avgMs: (prev.avgMs * prev.count + elapsedMs) / n };
  try { localStorage.setItem(MODEL_TIMING_KEY, JSON.stringify(t)); } catch {}
}

function getModelAvgMs(model: string): number {
  return loadModelTimings()[model]?.avgMs ?? 0;
}

function getModelRunCount(model: string): number {
  return loadModelTimings()[model]?.count ?? 0;
}

function httpError(err: any): string {
  const status: number | undefined = err?.response?.status;
  const detail: string | undefined = err?.response?.data?.detail;
  if (err?.code === "ERR_NETWORK" || err?.code === "ECONNABORTED")
    return "Cannot reach the server. The backend may be restarting — wait 30 seconds and try again.";
  if (status === 413)
    return "File too large (server limit: 50 MB). Try compressing the file first.";
  if (status === 400) return detail || "Invalid file. Make sure you selected a PDF, JPG, or PNG.";
  if (status === 401) return "Session expired — please log in again.";
  if (status === 503)
    return detail || "Service unavailable. GEMINI_API_KEY may not be configured in Railway.";
  if (status === 502 || status === 504)
    return `Gateway error (${status}). The backend is not responding — it may still be starting up. Try again in 30 seconds.`;
  if (detail?.includes("RESOURCE_EXHAUSTED") || detail?.includes("Quota exceeded"))
    return "Gemini API quota exceeded (free tier limit reached). Enable billing on your Google Cloud project at console.cloud.google.com to continue.";
  if (status === 500) return detail || "Internal server error. Check the backend logs in Railway.";
  if (detail) return detail;
  return err?.message || "Something went wrong. Please try again.";
}

function confidenceDotClass(score: number) {
  if (score >= 0.95) return "bg-green-500";
  if (score >= 0.85) return "bg-amber-400";
  return "bg-red-500";
}

/**
 * The date the AI read, as dd-mm-yyyy - or "" when it found none (null, missing, "unknown", ...). The page only ever holds one of those
 * two, so nothing downstream has to cope with null (a null date used to blank the whole page).
 */
function normDate(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.trim().replace(/[/.]/g, "-");
  let m = /^(\d{1,2})-(\d{1,2})-(\d{2}|\d{4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return valid(Number(m[1]), Number(m[2]), y) ? `${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}-${y}` : "";
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);                      // yyyy-mm-dd
  if (m && valid(Number(m[3]), Number(m[2]), Number(m[1]))) return `${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}-${m[1]}`;
  return "";
}
function valid(d: number, mo: number, y: number): boolean {
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

function ddmmyyyyToInput(dmy?: string | null) {
  const parts = (dmy ?? "").split("-");
  if (parts.length !== 3) return "";
  const [d, m, y] = parts;
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function inputToDdmmyyyy(ymd: string) {
  const parts = ymd.split("-");
  if (parts.length !== 3) return "";
  const [y, m, d] = parts;
  return `${d}-${m}-${y}`;
}

function ddmmToYyyyMmDd(dmy?: string | null): string {
  const parts = (dmy ?? "").split("-");
  if (parts.length !== 3) return "";
  const [d, m, y] = parts;
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function fmtTxnDate(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${parts[2]} ${months[parseInt(parts[1], 10) - 1] ?? ""} ${parts[0]}`;
}

/** The row number carries the AI's confidence: quiet when it is sure (95%+), amber when unsure, red when it doubts the read. */
function rowNumClass(score: number) {
  if (score >= 0.95) return "text-muted-foreground/40";
  if (score >= 0.85) return "text-amber-500 dark:text-amber-400 font-semibold";
  return "text-red-500 font-semibold";
}
const needsCheck = (score: number) => score < 0.95;

/** Rows in date order (oldest first, rows with no date last); rows of one date keep their order. Same array back when nothing moves. */
function sortRowsByDate<T extends { collection_date: string }>(rows: T[]): T[] {
  const key = (r: T) => ddmmToYyyyMmDd(r.collection_date) || "9999-99-99";
  const sorted = [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return sorted.every((r, i) => r === rows[i]) ? rows : sorted;
}

// Desktop review table: # | Customer | Type | Mode | Amount | (edit date, delete). The date is the group header above each run of rows.
const OCR_COLS = 6;

// ── SkeletonRow ───────────────────────────────────────────────────────────────
const SKEL_WIDTHS = [72, 55, 83, 61, 78, 52, 68, 45];
function SkeletonRow({ index }: { index: number }) {
  const delay = `${index * 90}ms`;
  return (
    <tr className="border-b border-border/40">
      <td className="pl-3 pr-1 py-3.5">
        <div className="h-2 w-2 rounded-full bg-muted animate-pulse" style={{ animationDelay: delay }} />
      </td>
      <td className="px-1 py-3.5">
        <div className="h-2.5 rounded-md bg-muted animate-pulse" style={{ width: `${SKEL_WIDTHS[index % SKEL_WIDTHS.length]}%`, animationDelay: delay }} />
      </td>
      <td className="px-1 py-3.5 w-12 text-center">
        <div className="h-5 w-8 rounded-md bg-muted animate-pulse mx-auto" style={{ animationDelay: `${index * 90 + 50}ms` }} />
      </td>
      <td className="px-1 py-3.5 w-20">
        <div className="h-5 w-12 rounded-full bg-muted animate-pulse" style={{ animationDelay: `${index * 90 + 75}ms` }} />
      </td>
      <td className="px-1 py-3.5 w-24 text-right">
        <div className="h-2.5 w-14 rounded-md bg-muted animate-pulse ml-auto" style={{ animationDelay: `${index * 90 + 100}ms` }} />
      </td>
      <td className="pr-2 w-14" />
    </tr>
  );
}

// ── RecordCard (mobile) ───────────────────────────────────────────────────────
function RecordCard({
  row,
  onUpdate,
  onDelete,
  fetchSuggestions,
  fetchMappingSuggestions,
  onOpenMapping,
  onRemember,
  onDismissRemember,
  upiArmed,
  onArmUpi,
  splitOpen,
  onToggleSplit,
  splitCheck,
}: {
  row: Row;
  splitOpen?: boolean;                     // IOP: the principal / interest split is expanded
  onToggleSplit?: (uid: string) => void;
  splitCheck?: IopSplitCheck | null;       // the server's check of that split
  onUpdate: (uid: string, patch: Partial<Row>) => void;
  onDelete: (uid: string) => void;
  fetchSuggestions?: (query: string, productType: "EDI" | "IOP") => Promise<Suggestion[]>;
  fetchMappingSuggestions?: (query: string, productType: "EDI" | "IOP") => Promise<MappingCandidate[]>;
  onOpenMapping?: (row: Row) => void;
  onRemember?: (row: Row) => void;
  onDismissRemember?: (row: Row) => void;
  upiArmed?: boolean;                      // the highlighted UPI transactions are for this row
  onArmUpi?: (uid: string) => void;        // start the highlight for this row
}) {
  return (
    <div data-upi-target={upiArmed ? "true" : undefined} className={`rounded-xl border p-3 space-y-2 ${
      upiArmed ? "border-primary/70 ring-1 ring-primary/50 bg-primary/10"
      : row.customer_id ? "border-border" : "border-amber-500/30 bg-amber-500/5"
    }`}>
      <div className="flex items-center gap-2">
        <div className={`h-2 w-2 rounded-full flex-shrink-0 ${confidenceDotClass(row.confidence_score)}`}
          title={`Confidence: ${Math.round(row.confidence_score * 100)}%`} />
        <CustomerCombobox
          row={row}
          onChange={(name, id, pick) => onUpdate(row.uid, pickPatch(row, name, id, pick))}
          fetchSuggestions={fetchSuggestions}
          fetchMappingSuggestions={fetchMappingSuggestions}
        />
        <MappingEditButton row={row} onOpen={onOpenMapping} size={4} />
        <button onClick={() => onDelete(row.uid)}
          className="flex-shrink-0 h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-red-400 hover:bg-red-500/10 transition-colors">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-1.5 flex-wrap">
        <input type="date" value={ddmmyyyyToInput(row.collection_date)}
          onChange={(e) => onUpdate(row.uid, { collection_date: inputToDdmmyyyy(e.target.value) })}
          className={`text-xs rounded-lg border px-2 py-1 bg-background focus:outline-none focus:ring-1 focus:ring-foreground/20 ${row.collection_date ? "border-border" : "border-red-500/60"}`} />
        <button onClick={() => onUpdate(row.uid, { product_type: row.product_type === "EDI" ? "IOP" : "EDI", ...clearedCustomer(), principal: 0 })}
          className={`text-xs px-2 py-1 rounded-lg font-bold transition-colors ${
            row.product_type === "IOP"
              ? "bg-orange-500/15 text-orange-700 dark:text-orange-400"
              : "bg-blue-500/15 text-blue-700 dark:text-blue-400"
          }`}>{row.product_type}</button>
        <button onClick={() => {
          const next = row.payment_mode === "CASH" ? "ONLINE" : "CASH";
          onUpdate(row.uid, { payment_mode: next, is_paid: next === "CASH" });
        }} className={`text-xs px-2 py-1 rounded-lg font-bold transition-colors ${
          row.payment_mode === "ONLINE" ? "bg-sky-500/15 text-sky-700 dark:text-sky-400" : "bg-muted text-muted-foreground"
        }`}>{row.payment_mode}</button>
        {row.payment_mode === "ONLINE" && (
          <button onClick={() => onUpdate(row.uid, { is_paid: !row.is_paid })}
            className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg font-medium transition-all ${
              row.is_paid ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25"
              : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
            }`}>
            <span className={`h-3.5 w-3.5 rounded-sm border-2 flex items-center justify-center flex-shrink-0 transition-all ${
              row.is_paid ? "bg-emerald-500 border-emerald-500" : "border-current bg-transparent"
            }`}>
              {row.is_paid && (
                <svg viewBox="0 0 10 8" className="h-2 w-2 fill-white">
                  <path d="M1 4l2.5 2.5L9 1" stroke="white" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              )}
            </span>
            {row.is_paid ? "Paid" : "Unpaid"}
          </button>
        )}
        {row.payment_mode === "ONLINE" && !row.is_paid && onArmUpi && (
          <button
            data-testid="upi-waiting"
            onClick={() => onArmUpi(row.uid)}
            className={`text-xs px-2 py-1 rounded-lg font-semibold border transition-colors ${
              upiArmed
                ? "border-primary/60 bg-primary/25 text-foreground"
                : "border-dashed border-sky-500/40 text-sky-700 hover:bg-sky-500/10 dark:text-sky-400"
            }`}
          >
            {upiArmed ? "Picking UPI…" : "Waiting for UPI"}
          </button>
        )}
        {canSplit(row) && onToggleSplit && (
          <span className="ml-auto"><SplitToggle row={row} open={Boolean(splitOpen)} onToggle={() => onToggleSplit(row.uid)} /></span>
        )}
        <div className={`flex items-center border border-border rounded-lg px-2 py-1 bg-background ${canSplit(row) && onToggleSplit ? "" : "ml-auto"}`}>
          <span className="text-xs text-muted-foreground mr-1">₹</span>
          <input type="number" value={row.amount || ""}
            onChange={(e) => onUpdate(row.uid, { amount: Number(e.target.value) })}
            className="w-20 text-sm font-semibold bg-transparent focus:outline-none" />
        </div>
      </div>
      {canSplit(row) && splitOpen && (
        <IopSplitPanel row={row} check={splitCheck} onChange={(patch) => onUpdate(row.uid, patch)} />
      )}
      {(row.match_source === "ai_mismatch" || row.match_source === "alias") && (
        <div className="flex items-center gap-1.5 flex-wrap pl-4">
          <MatchBadge row={row} />
          {row.matched_customer_name && (
            <span className="text-[10.5px] text-muted-foreground">→ {row.matched_customer_name}</span>
          )}
        </div>
      )}
      <RememberBanner row={row} onRemember={onRemember} onDismiss={onDismissRemember} />
      {row.notes && <p className="text-xs text-muted-foreground italic pl-4">{row.notes}</p>}
    </div>
  );
}

// ── DateConfirmModal ─────────────────────────────────────────────────────────
// Right-side slide panel (mirrors ExpenseStepPanel) so the PDF stays visible
// while the user corrects extracted dates.
function DateConfirmModal({
  pendingRows,
  onConfirm,
  onCancel,
}: {
  pendingRows: Row[];
  onConfirm: (dateMap: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const isMobile = useIsMobile();
  // "" = the records the AI found no date for: they share one card with a date field that must be filled in
  const uniqueDates = [...new Set(pendingRows.map((r) => r.collection_date || ""))].sort();
  const hasMissing = uniqueDates.includes("");
  const realDates = uniqueDates.filter(Boolean).length;

  const [dateMap, setDateMap] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    uniqueDates.forEach((d) => { init[d] = d; });
    return init;
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onCancel]);

  const missingChosen = !hasMissing || Boolean(dateMap[""]);

  const body = (
    <>
      {/* Header */}
      <div className="flex items-center gap-2.5 px-4 py-3 bg-secondary border-b border-border flex-shrink-0">
        <div className="w-6 h-6 rounded-full bg-foreground flex items-center justify-center flex-shrink-0">
          <span className="text-[10px] font-bold text-background">2</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Confirm Dates</p>
          <p className="text-[11px] text-muted-foreground">
            {realDates === 0
              ? "The AI found no date on this page."
              : realDates === 1
                ? "Correct the date if the AI got it wrong."
                : `AI found ${realDates} dates — correct any that look wrong.`}
          </p>
        </div>
      </div>

      {/* Date list */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {uniqueDates.map((origDate) => {
          const missing = origDate === "";
          const count = pendingRows.filter((r) => (r.collection_date || "") === origDate).length;
          const changed = !missing && dateMap[origDate] && dateMap[origDate] !== origDate;
          const unset = missing && !dateMap[origDate];
          return (
            <div key={origDate || "missing"} className={`rounded-xl border p-3 transition-colors ${
              unset ? "border-red-500/40 bg-red-500/5" : changed ? "border-amber-500/40 bg-amber-500/5" : "border-border bg-background"
            }`}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground/60">
                  {count} record{count !== 1 ? "s" : ""}
                </span>
                {missing && <span className="text-[10px] font-semibold text-red-500">No date found</span>}
                {changed && (
                  <span className="text-[10px] text-amber-500 font-medium">edited</span>
                )}
              </div>
              <input
                type="date"
                data-testid={missing ? "date-missing" : undefined}
                aria-label={missing ? "Date for the records with no date" : undefined}
                value={ddmmyyyyToInput(dateMap[origDate] ?? origDate)}
                onChange={(e) =>
                  setDateMap((prev) => ({ ...prev, [origDate]: inputToDdmmyyyy(e.target.value) }))
                }
                className="w-full text-sm font-mono rounded-lg border border-border px-3 py-2 bg-card focus:outline-none focus:ring-2 focus:ring-foreground/15"
              />
              {missing && (
                <p data-testid="date-missing-hint" className={`mt-2 text-[11px] ${unset ? "text-red-500" : "text-muted-foreground"}`}>
                  {unset ? "Choose the date these records were collected on to continue." : "These records will be saved with this date."}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-2 p-4 border-t border-border bg-secondary flex-shrink-0">
        <button
          onClick={() => onConfirm(dateMap)}
          disabled={!missingChosen}
          className="w-full py-2.5 rounded-xl bg-foreground text-background text-sm font-semibold hover:bg-foreground/85 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Confirm Dates
        </button>
        <button
          onClick={onCancel}
          className="w-full py-2 rounded-xl border border-border text-sm text-muted-foreground hover:bg-muted/40 transition-colors"
        >
          Cancel
        </button>
      </div>
    </>
  );

  if (isMobile) {
    return <div data-testid="date-confirm" className="fixed inset-0 z-50 flex flex-col bg-card">{body}</div>;
  }
  return (
    <div data-testid="date-confirm" className="fixed right-0 top-0 bottom-0 z-40 flex flex-col bg-card border-l border-border shadow-2xl" style={{ width: 360 }}>
      {body}
    </div>
  );
}

// ── AddRowModal ───────────────────────────────────────────────────────────────
function AddRowModal({
  open, defaultDate, onClose, onAdd, fetchSuggestions,
}: {
  open: boolean;
  defaultDate: string;
  onClose: () => void;
  onAdd: (row: Omit<Row, "uid" | "confidence_score" | "notes" | "customer_suggestions">) => void;
  fetchSuggestions: (query: string, productType: "EDI" | "IOP") => Promise<Suggestion[]>;
}) {
  const [customerName, setCustomerName] = useState("");
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [date, setDate] = useState(defaultDate);
  const [productType, setProductType] = useState<"EDI" | "IOP">("EDI");
  const [paymentMode, setPaymentMode] = useState<"CASH" | "ONLINE">("CASH");
  const [isPaid, setIsPaid] = useState(true);
  const [amount, setAmount] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [sugOpen, setSugOpen] = useState(false);
  const [sugHighlight, setSugHighlight] = useState(-1);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const sugListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setDate(defaultDate);
      setCustomerName(""); setCustomerId(null);
      setProductType("EDI"); setPaymentMode("CASH"); setIsPaid(true);
      setAmount(""); setSuggestions([]);
    }
  }, [open, defaultDate]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    if (open) document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  // Scroll highlighted suggestion into view
  useEffect(() => {
    if (sugHighlight < 0 || !sugListRef.current) return;
    const buttons = sugListRef.current.querySelectorAll("button");
    buttons[sugHighlight]?.scrollIntoView({ block: "nearest" });
  }, [sugHighlight]);

  const handleNameChange = (value: string) => {
    setCustomerName(value); setCustomerId(null); setSugHighlight(-1);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      if (value.trim().length >= 2) setSuggestions(await fetchSuggestions(value.trim(), productType));
      else setSuggestions([]);
    }, 200);
  };

  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!sugOpen || suggestions.length === 0) {
      if (e.key === "ArrowDown" && suggestions.length > 0) {
        setSugOpen(true); setSugHighlight(0); e.preventDefault();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault(); setSugHighlight((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault(); setSugHighlight((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      const idx = sugHighlight >= 0 ? sugHighlight : 0;
      if (suggestions[idx]) {
        e.preventDefault();
        setCustomerName(suggestions[idx].name); setCustomerId(suggestions[idx].id);
        setSuggestions([]); setSugOpen(false); setSugHighlight(-1);
        setTimeout(() => amountRef.current?.focus(), 50);
      }
    } else if (e.key === "Escape") {
      e.preventDefault(); setSugOpen(false); setSugHighlight(-1);
    }
  };

  const handleAdd = () => {
    if (!customerId || !amount || Number(amount) <= 0) return;
    onAdd({ collection_date: date, customer_name: customerName, customer_id: customerId,
      product_type: productType, payment_mode: paymentMode, is_paid: isPaid, amount: Number(amount) });
    onClose();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="absolute inset-0 bg-foreground/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-sm bg-card border border-border rounded-2xl shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Add Transaction</h3>
          <button onClick={onClose} className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors">
            <svg viewBox="0 0 14 14" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M1 1l12 12M13 1L1 13" />
            </svg>
          </button>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Customer</label>
          <div className="relative">
            <input type="text" value={customerName} onChange={(e) => handleNameChange(e.target.value)}
              onFocus={() => setSugOpen(true)} onBlur={() => setTimeout(() => setSugOpen(false), 160)}
              onKeyDown={handleNameKeyDown}
              autoFocus
              placeholder="Type to search…"
              className={`w-full text-sm rounded-lg border px-3 py-2 bg-background focus:outline-none focus:ring-2 ${
                customerId ? "border-emerald-500/40 focus:ring-emerald-500/20" : "border-border focus:ring-foreground/10"
              }`} />
            {customerId && <CheckCircle className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 pointer-events-none" />}
            {sugOpen && suggestions.length > 0 && (
              <div ref={sugListRef} className="absolute top-full left-0 right-0 mt-1 z-50 bg-card border border-border rounded-xl shadow-xl overflow-y-auto max-h-52">
                {suggestions.map((s, i) => (
                  <button key={s.id}
                    onMouseDown={() => { setCustomerName(s.name); setCustomerId(s.id); setSuggestions([]); setSugOpen(false); setSugHighlight(-1); setTimeout(() => amountRef.current?.focus(), 50); }}
                    onMouseEnter={() => setSugHighlight(i)}
                    className={`w-full flex items-center justify-between px-3 py-2 text-sm text-left gap-3 transition-colors ${
                      i === sugHighlight ? "bg-muted/60" : "hover:bg-muted/60"
                    }`}>
                    <span className="font-medium truncate">{s.name}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full flex-shrink-0 font-semibold ${
                      s.score >= 0.9 ? "bg-green-500/20 text-green-600 dark:text-green-400"
                      : s.score >= 0.75 ? "bg-amber-500/20 text-amber-600 dark:text-amber-400"
                      : "bg-red-500/20 text-red-400"
                    }`}>{Math.round(s.score * 100)}%</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <div className="flex-1 space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Date</label>
            <input type="date" value={ddmmyyyyToInput(date)} onChange={(e) => setDate(inputToDdmmyyyy(e.target.value))}
              className="w-full text-sm rounded-lg border border-border px-2.5 py-2 bg-background focus:outline-none focus:ring-1 focus:ring-foreground/20" />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Product</label>
            <div className="flex rounded-lg border border-border overflow-hidden">
              {(["EDI", "IOP"] as const).map((p) => (
                <button key={p} onClick={() => setProductType(p)}
                  className={`px-3 py-2 text-xs font-bold transition-colors ${
                    productType === p
                      ? p === "IOP" ? "bg-orange-500/15 text-orange-700 dark:text-orange-400" : "bg-blue-500/15 text-blue-700 dark:text-blue-400"
                      : "text-muted-foreground hover:bg-muted/40"
                  }`}>{p}</button>
              ))}
            </div>
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Amount</label>
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center border border-border rounded-lg px-3 py-2 bg-background focus-within:ring-1 focus-within:ring-foreground/20">
              <span className="text-sm text-muted-foreground mr-1">₹</span>
              <input ref={amountRef} type="number" value={amount} onChange={(e) => setAmount(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAdd()} placeholder="0"
                className="flex-1 text-sm font-semibold bg-transparent focus:outline-none" />
            </div>
            <button onClick={() => { const next = paymentMode === "CASH" ? "ONLINE" : "CASH"; setPaymentMode(next); setIsPaid(next === "CASH"); }}
              className={`text-xs px-3 py-2 rounded-lg font-bold transition-colors flex-shrink-0 ${
                paymentMode === "ONLINE" ? "bg-sky-500/15 text-sky-700 dark:text-sky-400 border border-sky-500/25"
                : "bg-muted text-muted-foreground border border-border"
              }`}>{paymentMode}</button>
          </div>
        </div>
        {paymentMode === "ONLINE" && (
          <button onClick={() => setIsPaid((v) => !v)}
            className={`w-full flex items-center justify-center gap-2 py-2 rounded-xl text-sm font-medium transition-all border ${
              isPaid ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25"
              : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
            }`}>
            <span className={`h-4 w-4 rounded-sm border-2 flex items-center justify-center flex-shrink-0 transition-all ${
              isPaid ? "bg-emerald-500 border-emerald-500" : "border-current bg-transparent"
            }`}>
              {isPaid && <svg viewBox="0 0 10 8" className="h-2.5 w-2.5 fill-white"><path d="M1 4l2.5 2.5L9 1" stroke="white" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/></svg>}
            </span>
            {isPaid ? "Marked as Paid" : "Marked as Unpaid"}
          </button>
        )}
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-border text-sm font-medium text-muted-foreground hover:bg-muted/40 transition-colors">Cancel</button>
          <button onClick={handleAdd} disabled={!customerId || !amount || Number(amount) <= 0}
            className="flex-1 py-2.5 rounded-xl bg-foreground text-background text-sm font-semibold hover:bg-foreground/85 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
            Add Transaction
          </button>
        </div>
      </div>
    </div>
  );
}

// ── OcrTableRow (desktop table row) ──────────────────────────────────────────
function OcrTableRow({
  row, index, onUpdate, onDelete, fetchSuggestions, fetchMappingSuggestions, onOpenMapping,
  isActive, onHoverIn, onHoverOut, upiArmed, onArmUpi, splitOpen, onToggleSplit, dateOpen, onToggleDate, dbName: dbNameFetched, balanceAfter,
}: {
  row: Row;
  index: number;
  dateOpen?: boolean;                      // the row's date editor is open below it
  onToggleDate?: (uid: string) => void;
  dbName?: string | null;                  // the customer's name in the database (fetched by id)
  balanceAfter?: number | null;            // the customer's balance after this page's entries
  splitOpen?: boolean;                     // IOP: the principal / interest split is expanded below the row
  onToggleSplit?: (uid: string) => void;
  onUpdate: (uid: string, patch: Partial<Row>) => void;
  onDelete: (uid: string) => void;
  fetchSuggestions?: (query: string, productType: "EDI" | "IOP") => Promise<Suggestion[]>;
  fetchMappingSuggestions?: (query: string, productType: "EDI" | "IOP") => Promise<MappingCandidate[]>;
  onOpenMapping?: (row: Row) => void;
  isActive?: boolean;
  onHoverIn?: () => void;
  onHoverOut?: () => void;
  upiArmed?: boolean;                      // the highlighted UPI transactions are for this row
  onArmUpi?: (uid: string) => void;        // start the highlight for this row
}) {
  return (
    <tr
      data-upi-target={upiArmed ? "true" : undefined}
      data-date={row.collection_date}
      className={`group border-b border-border/50 transition-colors cursor-default ${
        upiArmed ? "ring-1 ring-inset ring-primary/70 bg-primary/10"
        : isActive ? "bg-primary/10" : !row.customer_id ? "bg-amber-500/5 hover:bg-amber-500/8" : "hover:bg-secondary"
      }`}
      onMouseEnter={onHoverIn}
      onMouseLeave={onHoverOut}
    >
      {/* Row # - its colour is the AI's confidence (see rowNumClass) */}
      <td className="pl-3 pr-1">
        <span data-testid="row-num" data-check={needsCheck(row.confidence_score) ? "true" : undefined}
          title={`Read with ${Math.round(row.confidence_score * 100)}% confidence${needsCheck(row.confidence_score) ? " - worth a second look" : ""}`}
          className={`text-[10px] font-mono select-none ${rowNumClass(row.confidence_score)}`}>
          {String(index + 1).padStart(2, "0")}
        </span>
      </td>

      {/* Customer */}
      <td className="min-w-0 max-w-0">
        <CustomerCombobox
          row={row}
          onChange={(name, id, pick) => onUpdate(row.uid, pickPatch(row, name, id, pick))}
          fetchSuggestions={fetchSuggestions}
          fetchMappingSuggestions={fetchMappingSuggestions}
          compact
        />
        {/* Second line: id, how it was matched, and the alias / AI-mismatch editor. The editor lives here (not beside the
            name box) because this panel is narrow — the name box keeps its full width. */}
        {(row.customer_id || onOpenMapping) && (
          <span className="flex items-center gap-1.5 px-1.5 pb-0.5 leading-tight min-w-0">
            {row.customer_id && (() => {
              const dbName = dbNameFetched || dbCustomerName(row);
              return (
                <span data-testid="db-customer" title={(dbName ? `#${row.customer_id} ${dbName} (name in the database)` : `#${row.customer_id}`)
                  + (row.match_score != null ? ` — auto-matched ${Math.round(row.match_score * 100)}%` : "")}
                  className={`min-w-0 truncate text-[10px] ${matchTone(row) ?? "text-muted-foreground/75"}`}>
                  <span className="font-mono">#{row.customer_id}</span>{dbName && <> {dbName}</>}
                </span>
              );
            })()}
            <MatchBadge row={row} />
            <span className="ml-auto flex-shrink-0"><MappingEditButton row={row} onOpen={onOpenMapping} /></span>
          </span>
        )}
      </td>

      {/* Product */}
      <td className="px-1 text-center">
        <button
          tabIndex={-1}
          onClick={() => onUpdate(row.uid, { product_type: row.product_type === "EDI" ? "IOP" : "EDI", ...clearedCustomer(), principal: 0 })}
          className={`text-[10.5px] px-2 py-0.5 rounded-md font-bold transition-colors ${
            row.product_type === "IOP"
              ? "bg-orange-500/15 text-orange-700 dark:text-orange-400"
              : "bg-blue-500/15 text-blue-700 dark:text-blue-400"
          }`}
        >
          {row.product_type}
        </button>
      </td>

      {/* Mode + Paid */}
      <td className="px-1">
        <div className="flex items-center gap-1">
          <button
            tabIndex={-1}
            onClick={() => {
              const next = row.payment_mode === "CASH" ? "ONLINE" : "CASH";
              onUpdate(row.uid, { payment_mode: next, is_paid: next === "CASH" });
            }}
            className={`text-[10.5px] px-2 py-0.5 rounded-md font-bold transition-colors ${
              row.payment_mode === "ONLINE"
                ? "bg-sky-500/15 text-sky-700 dark:text-sky-400"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {row.payment_mode === "ONLINE" ? "ONL" : "CSH"}
          </button>
          {row.payment_mode === "ONLINE" && (
            <button
              tabIndex={-1}
              onClick={() => onUpdate(row.uid, { is_paid: !row.is_paid })}
              title={row.is_paid ? "Paid" : "Unpaid"}
              className={`flex items-center justify-center h-4.5 w-4.5 rounded transition-all ${
                row.is_paid ? "bg-emerald-500" : "bg-transparent border border-amber-500/60"
              }`}
              style={{ width: 18, height: 18 }}
            >
              {row.is_paid ? (
                <svg viewBox="0 0 10 8" className="h-2 w-2 fill-none">
                  <path d="M1 4l2.5 2.5L9 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </button>
          )}
          {row.payment_mode === "ONLINE" && !row.is_paid && onArmUpi && (
            <button
              tabIndex={-1}
              data-testid="upi-waiting"
              onClick={() => onArmUpi(row.uid)}
              title="Waiting for a UPI payment — click to highlight the transactions you can pick"
              className={`whitespace-nowrap rounded-md border px-1.5 py-px text-[9.5px] font-semibold transition-colors ${
                upiArmed
                  ? "border-primary/60 bg-primary/25 text-foreground"
                  : "border-dashed border-sky-500/40 text-sky-700 hover:bg-sky-500/10 dark:text-sky-400"
              }`}
            >
              UPI?
            </button>
          )}
        </div>
      </td>

      {/* Amount */}
      <td className="px-1 text-right">
        <div className="flex items-center justify-end gap-0.5 px-1.5">
          {canSplit(row) && onToggleSplit && (
            <SplitToggle row={row} open={Boolean(splitOpen)} onToggle={() => onToggleSplit(row.uid)} compact />
          )}
          <span className="text-[10.5px] text-muted-foreground">₹</span>
          <input
            type="number"
            value={row.amount || ""}
            onChange={(e) => onUpdate(row.uid, { amount: Number(e.target.value) })}
            className="w-16 text-[12.5px] font-semibold font-mono text-right bg-transparent border-0 outline-0
              hover:bg-muted focus:bg-card focus:shadow-[0_0_0_2px_hsl(var(--foreground))] focus:px-1.5 focus:rounded transition-all"
          />
        </div>
        {/* under the amount: the customer's balance after the money entered on this page */}
        {row.customer_id && balanceAfter != null && (
          <span data-testid="row-balance" title="Balance after the money entered on this page (unpaid online rows not counted)"
            className={`block whitespace-nowrap px-1.5 pt-0.5 text-[10px] leading-tight ${balanceAfter < 0 ? "text-red-500" : "text-muted-foreground/75"}`}>
            Bal: <span className="font-mono">₹{balanceAfter.toLocaleString("en-IN")}</span>
          </span>
        )}
      </td>

      {/* Edit the date (it is shown as the group header, not a column) + Delete */}
      <td className="pr-2">
        <div className="flex items-center justify-end gap-0.5">
          {onToggleDate && (
            <button
              tabIndex={-1}
              aria-label="Edit date"
              title={row.collection_date ? `Date ${row.collection_date} - click to change` : "No date - click to set one"}
              onClick={() => onToggleDate(row.uid)}
              className={`flex items-center justify-center h-5 w-5 rounded transition-colors ${
                !row.collection_date ? "text-red-500 bg-red-500/10 opacity-100"
                : dateOpen ? "text-foreground bg-muted opacity-100"
                : "text-muted-foreground/40 hover:text-foreground hover:bg-muted opacity-20 group-hover:opacity-100"
              }`}
            >
              <CalendarDays className="h-3 w-3" />
            </button>
          )}
          <button
            tabIndex={-1}
            aria-label="Delete row"
            onClick={() => onDelete(row.uid)}
            className="flex items-center justify-center h-5 w-5 rounded text-muted-foreground/30 hover:text-red-400 hover:bg-red-500/10 transition-colors opacity-20 group-hover:opacity-100"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </td>
    </tr>
  );
}

// ── Workflow ──────────────────────────────────────────────────────────────────
type WfStep = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
const WF_STEPS: { n: WfStep; label: string; desc: string }[] = [
  { n: 1, label: "Extract",  desc: "Choose page & run OCR" },
  { n: 2, label: "Dates",    desc: "Confirm extracted dates" },
  { n: 3, label: "Review",   desc: "Review & edit rows" },
  { n: 4, label: "UPI",      desc: "Match UPI payments" },
  { n: 5, label: "Expense",  desc: "Log daily expenses" },
  { n: 6, label: "Extra",    desc: "Record extra money" },
  { n: 7, label: "Customer", desc: "Add new customers" },
  { n: 8, label: "Submit",   desc: "Final review & submit" },
];

// ── FinalSummaryModal ─────────────────────────────────────────────────────────
function FinalSummaryModal({
  rows,
  totalAmount,
  assignedCount,
  unassigned,
  submitting,
  trainingOn,
  onTrainingChange,
  onSubmit,
  onClose,
}: {
  rows: Row[];
  totalAmount: number;
  assignedCount: number;
  unassigned: number;
  submitting: boolean;
  trainingOn: boolean;
  onTrainingChange: (on: boolean) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="absolute inset-0 bg-foreground/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-3.5 bg-secondary border-b border-border flex-shrink-0">
          <div className="w-7 h-7 rounded-full bg-foreground flex items-center justify-center flex-shrink-0">
            <span className="text-[11px] font-bold text-background">8</span>
          </div>
          <div>
            <p className="text-sm font-semibold">Final Summary</p>
            <p className="text-[11px] text-muted-foreground">Review and submit all extracted records</p>
          </div>
        </div>
        {/* Stats */}
        <div className="grid grid-cols-3 gap-3 p-4 flex-shrink-0">
          <div className="rounded-xl bg-secondary p-3 text-center">
            <div className="text-2xl font-bold font-mono">{rows.length}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Total</div>
          </div>
          <div className={`rounded-xl p-3 text-center ${assignedCount === rows.length ? "bg-emerald-500/10" : "bg-amber-500/10"}`}>
            <div className={`text-2xl font-bold font-mono ${assignedCount === rows.length ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
              {assignedCount}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Assigned</div>
          </div>
          <div className="rounded-xl bg-secondary p-3 text-center">
            <div className="text-xl font-bold font-mono">
              ₹{totalAmount >= 100000 ? `${(totalAmount / 1000).toFixed(1)}K` : totalAmount.toLocaleString("en-IN")}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Total Amount</div>
          </div>
        </div>
        {unassigned > 0 && (
          <div className="mx-4 mb-3 flex items-center gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[12px] text-amber-600 dark:text-amber-400 flex-shrink-0">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
            {unassigned} unassigned row{unassigned !== 1 ? "s" : ""} will be skipped on submit
          </div>
        )}
        {/* Row list */}
        <div className="flex-1 overflow-y-auto mx-4 mb-4 rounded-xl border border-border min-h-0">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-border sticky top-0 bg-secondary">
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Customer</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Date</th>
                <th className="px-3 py-2 text-right font-medium text-muted-foreground">Amount</th>
                <th className="px-2 py-2 text-center font-medium text-muted-foreground w-10">Type</th>
                <th className="px-2 py-2 text-left font-medium text-muted-foreground w-12">Mode</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.uid} className={`border-b border-border/50 ${!r.customer_id ? "opacity-40" : ""}`}>
                  <td className="px-3 py-1.5 font-medium truncate max-w-[140px]">
                    {r.customer_id ? r.customer_name : <span className="text-amber-500">Unassigned</span>}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-muted-foreground">{r.collection_date}</td>
                  <td className="px-3 py-1.5 text-right font-mono font-semibold">₹{r.amount.toLocaleString("en-IN")}</td>
                  <td className="px-2 py-1.5 text-center">
                    <span className={`text-[9.5px] font-bold px-1.5 py-px rounded uppercase ${
                      r.product_type === "IOP" ? "bg-orange-500/15 text-orange-700 dark:text-orange-400"
                                               : "bg-blue-500/15 text-blue-700 dark:text-blue-400"
                    }`}>{r.product_type}</span>
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={`text-[9.5px] font-bold ${r.payment_mode === "ONLINE" ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground"}`}>
                      {r.payment_mode === "ONLINE" ? "GPay" : "Cash"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Footer */}
        <div className="flex justify-center px-4 pt-3 bg-secondary border-t border-border flex-shrink-0">
          <TrainingDataToggle checked={trainingOn} onCheckedChange={onTrainingChange} className="flex-wrap justify-center" />
        </div>
        <div className="flex gap-2 px-4 py-4 bg-secondary flex-shrink-0">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-border text-sm text-muted-foreground hover:bg-muted/40 transition-colors">
            Close
          </button>
          <button onClick={onSubmit} disabled={submitting || assignedCount === 0}
            className="flex-1 py-2.5 rounded-xl bg-foreground text-background text-sm font-semibold hover:bg-foreground/85 disabled:opacity-40 flex items-center justify-center gap-1.5 transition-colors">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Submit {assignedCount > 0 ? `${assignedCount} Record${assignedCount !== 1 ? "s" : ""}` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Date totals helper ────────────────────────────────────────────────────────
function computeDateTotals(rows: Row[]): Record<string, { total: number; cash: number; online: number }> {
  const acc: Record<string, { total: number; cash: number; online: number }> = {};
  for (const r of rows) {
    const d = r.collection_date;
    if (!acc[d]) acc[d] = { total: 0, cash: 0, online: 0 };
    acc[d].total += r.amount || 0;
    if (r.payment_mode === "CASH") acc[d].cash += r.amount || 0;
    else acc[d].online += r.amount || 0;
  }
  return acc;
}

// ── OcrPage ───────────────────────────────────────────────────────────────────
export default function OcrPage() {
  const isMobile = useIsMobile();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedModel, setSelectedModel] = useState("gemini-3.1-pro-preview");
  const [uploadStage, setUploadStage] = useState<"uploading" | "processing" | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [fileSize, setFileSize] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageImageB64, setPageImageB64] = useState<string | null>(null);
  const [loadingImage, setLoadingImage] = useState(false);
  // The page image could not be fetched - usually the server restarted (a deploy) and the upload is gone. Said out loud, not a blank page.
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageRetry, setPageRetry] = useState(0);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractElapsed, setExtractElapsed] = useState(0);
  const [modelAvgMs, setModelAvgMs] = useState(0);
  const extractTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [mobileTab, setMobileTab] = useState<"image" | "records">("image");
  const [zoom, setZoom] = useState(1);
  const [activeRowUid, setActiveRowUid] = useState<string | null>(null);
  const [upiSearch, setUpiSearch] = useState("");

  const [pageRows, setPageRows] = useState<Record<number, Row[]>>({});
  const rows = pageRows[pageIndex] ?? [];
  const [pageUpiTxns, setPageUpiTxns] = useState<Record<number, UpiTxn[]>>({});
  const upiTxns = pageUpiTxns[pageIndex] ?? [];
  const [loadingUpi, setLoadingUpi] = useState(false);
  const [upiExpanded, setUpiExpanded] = useState(true);
  // UPI pairing: a transaction is "struck out" only by being paired with a customer row (no strike-out icon any more).
  const [pairings, setPairings] = useState<Pairing[]>([]);
  const [pairingOriginals, setPairingOriginals] = useState<Record<string, RowSnapshot>>({});
  const autoApplied = useRef<Set<number>>(new Set());                    // UPI payments already applied by themselves once: an Undo must stick
  const [upiTargetUid, setUpiTargetUid] = useState<string | null>(null);   // the row marked paid online the highlighted UPI transactions are for
  const [remapConfirm, setRemapConfirm] = useState<{ txn: UpiTxn; rowUid: string; owner: VpaOwner } | null>(null);
  const [snippets, setSnippets] = useState<OcrSnippet[]>([]);                          // parts of the page cut out for the Customer step
  // The matched customers as stored in the database ("EDI:1011" -> name + current balance), fetched once per customer.
  const [custInfo, setCustInfo] = useState<Record<string, { name: string | null; balance: number | null }>>({});
  const custLoading = useRef(new Set<string>());                                        // keys being fetched right now
  const [dateEditUid, setDateEditUid] = useState<string | null>(null);                 // desktop review: the row whose date editor is open
  const [splitOpen, setSplitOpen] = useState<Set<string>>(new Set());                    // IOP rows whose principal / interest split is expanded
  const [splitChecks, setSplitChecks] = useState<Record<string, IopSplitCheck>>({});          // the server's check of those splits, by row
  const [savedVpas, setSavedVpas] = useState<SavedVpa[]>([]);               // the saved UPI id -> customer list, to spot a clash while pairing
  const [unlinkConfirm, setUnlinkConfirm] = useState<{ txn: UpiTxn; busy: boolean } | null>(null);   // "Unlink" asked on a mapped transaction
  const [syncingGmail, setSyncingGmail] = useState(false);
  // Training data -> Google Drive: ON by default, decided when Submit is pressed; back to ON for every new file
  const [trainingOn, setTrainingOn] = useState(true);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showDateConfirm, setShowDateConfirm] = useState(false);
  const [pendingExtracted, setPendingExtracted] = useState<Row[]>([]);
  const [rowsUndo, setRowsUndo] = useState<Row[][]>([]);
  const [rowsRedo, setRowsRedo] = useState<Row[][]>([]);
  const [mappingModal, setMappingModal] = useState<{
    row: Row;
    prefill?: { kind: MappingKind; word: string } | null;
    notice?: string | null;
  } | null>(null);

  // ── Workflow ──────────────────────────────────────────────────────────────
  const [wfStep, setWfStep] = useState<WfStep | null>(1);
  const [wfDone, setWfDone] = useState<Set<number>>(new Set());
  const [wfSkipped, setWfSkipped] = useState<Set<number>>(new Set());

  const wfComplete = useCallback((step: WfStep, next: WfStep | null) => {
    setWfDone((prev) => new Set([...prev, step]));
    setWfStep(next);
  }, []);

  const wfSkipStep = useCallback((step: WfStep, next: WfStep | null) => {
    setWfSkipped((prev) => new Set([...prev, step]));
    setWfStep(next);
  }, []);

  const wfSkipAll = useCallback((from: WfStep) => {
    const toSkip = ([5, 6, 7, 8] as WfStep[]).filter((s) => s >= from);
    setWfSkipped((prev) => new Set([...prev, ...toSkip]));
    setWfStep(null);
  }, []);

  const hasSession = Boolean(sessionId) && !uploadStage;

  // Scan animation over the page while it is being read (instead of a plain progress bar): the server finds the ink (OpenCV), a mint
  // line sweeps down and each character lights after the line passes it. Without the ink, or with "reduce motion", the plain bar stays.
  const pageErrorEl = pageError && (
    <div data-testid="page-error" className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <AlertTriangle className="h-8 w-8 text-amber-500" />
      <p className="max-w-sm text-sm text-foreground">{pageError}</p>
      <div className="flex gap-2">
        <button onClick={() => setPageRetry((n) => n + 1)}
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-[12.5px] text-muted-foreground hover:bg-muted/40">
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
        <button onClick={() => reset()}
          className="rounded-lg bg-foreground px-3 py-1.5 text-[12.5px] font-semibold text-background hover:bg-foreground/85">
          Upload again
        </button>
      </div>
    </div>
  );
  const pageInk = usePageInk(sessionId, pageIndex, hasSession && Boolean(pageImageB64) && !loadingImage);
  const reducedMotion = useReducedMotion();
  const [scanOn, setScanOn] = useState(false);
  useEffect(() => { if (extracting && pageInk) setScanOn(true); }, [extracting, pageInk]);     // only a reading that starts WITH the ink in hand is scanned
  const scanShown = scanOn && pageInk !== null && !reducedMotion;                              // the one place "reduce motion" is honoured
  const scanOverlay = scanShown && pageInk
    ? <ScanOverlay ink={pageInk} active={extracting} onDone={() => setScanOn(false)} />
    : null;
  const unassigned = rows.filter((r) => !r.customer_id).length;
  const assignedCount = rows.filter((r) => r.customer_id).length;
  const totalAmount = rows.reduce((s, r) => s + (r.amount || 0), 0);
  const dateTotals = computeDateTotals(rows);
  const toCheck = rows.filter((r) => needsCheck(r.confidence_score)).length;
  const avgConf = rows.length
    ? Math.round(rows.reduce((s, r) => s + r.confidence_score, 0) / rows.length * 100)
    : 0;

  const setRows = useCallback(
    (updater: Row[] | ((prev: Row[]) => Row[])) => {
      setPageRows((prev) => ({
        ...prev,
        [pageIndex]: typeof updater === "function" ? updater(prev[pageIndex] ?? []) : updater,
      }));
    },
    [pageIndex]
  );

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    setPageImageB64(null);
    setPageError(null);
    setLoadingImage(true);
    ocrApi.getPage(sessionId, pageIndex)
      .then(({ data }) => { if (!cancelled) setPageImageB64(data.page_image_b64); })
      .catch((err) => {
        if (cancelled) return;
        const res = (err as { response?: { status?: number; data?: { detail?: unknown } } })?.response;
        const detail = typeof res?.data?.detail === "string" ? res.data.detail : null;
        setPageError(res?.status === 404
          ? "This file is no longer on the server (it was restarted). Upload the file again to continue - pages already submitted are saved."
          : detail ?? "The page could not be loaded.");
      })
      .finally(() => { if (!cancelled) setLoadingImage(false); });
    return () => { cancelled = true; };
  }, [sessionId, pageIndex, pageRetry]);

  // Clear extraction timer on unmount
  useEffect(() => {
    return () => { if (extractTimerRef.current) clearInterval(extractTimerRef.current); };
  }, []);

  // The UPI step never moves on by itself — not when every transaction is paired, not on a day without UPI credits.
  // The user presses "Continue" (or "Skip remaining & continue") in the UPI panel.

  /** Forget every UPI pairing and the highlight (new file, another page, after Submit). */
  const resetPairings = useCallback(() => {
    setPairings([]);
    setPairingOriginals({});
    setUpiTargetUid(null);
    setRemapConfirm(null);
    autoApplied.current = new Set();
  }, []);

  const processFile = useCallback(async (file: File) => {
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    if (!["pdf", "jpg", "jpeg", "png"].includes(ext)) {
      setUploadError("Only PDF, JPG, or PNG files are accepted.");
      return;
    }
    setFileName(file.name);
    setFileSize(file.size);
    setUploadError(null);
    setUploadProgress(0);
    setUploadStage("uploading");
    try {
      const form = new FormData();
      form.append("file", file);
      const { data } = await ocrApi.upload(form, (pct) => {
        setUploadProgress(pct);
        if (pct >= 100) setUploadStage("processing");
      });
      setSessionId(data.session_id);
      setTotalPages(data.total_pages);
      setPageIndex(0);
      setPageImageB64(null);
      setPageRows({});
      setPageUpiTxns({});
      setSnippets([]);                                       // a new file: the old snippets belong to the old one
      resetPairings();
      setTrainingOn(true);                                       // a new file starts with "Save data for training" ON
      setWfStep(1);
      setWfDone(new Set());
      setWfSkipped(new Set());
      toast.success(`${data.total_pages} page${data.total_pages !== 1 ? "s" : ""} ready`);
    } catch (err) {
      setUploadError(httpError(err));
    } finally {
      setUploadStage(null);
      setUploadProgress(0);
    }
  }, [resetPairings]);

  const isImageFile = (f: File) => /\.(jpe?g|png)$/i.test(f.name);

  const onInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      if (isImageFile(f)) setCropFile(f);
      else processFile(f);
    }
    e.target.value = "";
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    if (isImageFile(f)) setCropFile(f);
    else processFile(f);
  };

  const fetchUpiForDates = useCallback(async (dates: string[], targetPage: number) => {
    if (!dates.length) return;
    const isoDatesList = dates.map(ddmmToYyyyMmDd).filter(Boolean).sort();
    if (!isoDatesList.length) return;
    setLoadingUpi(true);
    try {
      const { data } = await upiApi.list({
        date_from: isoDatesList[0],
        date_to: isoDatesList[isoDatesList.length - 1],
        transaction_type: "credit",
        limit: 200,
      });
      setPageUpiTxns((prev) => ({ ...prev, [targetPage]: data.data ?? [] }));
    } catch {}
    finally { setLoadingUpi(false); }
    try {
      const { data } = await upiApi.listVpaMappings();
      setSavedVpas(data.data ?? []);
    } catch {}                                                                // without it only the clashes the transaction itself shows are caught
  }, []);

  const handleExtract = async () => {
    if (!sessionId) return;
    setExtracting(true);
    setExtractError(null);
    setExtractElapsed(0);
    const avg = getModelAvgMs(selectedModel);
    setModelAvgMs(avg);
    const startTime = Date.now();
    if (extractTimerRef.current) clearInterval(extractTimerRef.current);
    extractTimerRef.current = setInterval(() => setExtractElapsed(Date.now() - startTime), 100);
    try {
      const { data } = await ocrApi.extract({ session_id: sessionId, page_index: pageIndex, model: selectedModel });
      const elapsed = Date.now() - startTime;
      saveModelTiming(selectedModel, elapsed);
      setPageImageB64(data.page_image_b64);
      const extracted = (data.records as any[]).map((r) => {
        const mode = ((r.payment_mode as string) || "CASH").toUpperCase() as "CASH" | "ONLINE";
        return {
          ...r,
          uid: mkUid(),
          collection_date: normDate(r.collection_date),             // "" when the AI found no date: the next step asks for one
          product_type: ((r.product_type as string) || "EDI").toUpperCase() as "EDI" | "IOP",
          payment_mode: mode,
          is_paid: mode === "CASH",
          extracted_name: (r.customer_name as string) ?? "",       // the OCR text, kept for "Remember this"
          mapping_suggestions: (r.mapping_suggestions as MappingCandidate[]) ?? [],
          remember_offer: null,
        };
      });
      if (data.mapping_warning) toast(data.mapping_warning, { icon: "⚠️" });
      setPendingExtracted(extracted);
      setShowDateConfirm(true);
      setWfDone((prev) => new Set([...prev, 1]));
      setWfStep(2);
    } catch (err: any) {
      setExtractError(httpError(err));
    } finally {
      if (extractTimerRef.current) { clearInterval(extractTimerRef.current); extractTimerRef.current = null; }
      setExtracting(false);
    }
  };

  const handleDateConfirmed = (dateMap: Record<string, string>) => {
    const updated = pendingExtracted.map((r: Row) => ({
      ...r,
      collection_date: dateMap[r.collection_date] ?? r.collection_date,
    }));
    pushHistory();
    setRows(updated);
    toast.success(`${updated.length} records extracted`);
    if (isMobile) setMobileTab("records");
    const confirmedDates = [...new Set(updated.map((r: Row) => r.collection_date))].filter(Boolean);
    fetchUpiForDates(confirmedDates, pageIndex);
    setShowDateConfirm(false);
    setPendingExtracted([]);
    wfComplete(2, 3);
  };

  const goPage = (dir: -1 | 1) => {
    const next = pageIndex + dir;
    if (next < 0 || next >= totalPages) return;
    setPageIndex(next);
    resetPairings();
    setExtractError(null);
    setRowsUndo([]);
    setRowsRedo([]);
  };

  // ── Undo / Redo ──────────────────────────────────────────────────────────
  const pushHistory = useCallback(() => {
    setRowsUndo((prev) => [...prev.slice(-29), rows]);
    setRowsRedo([]);
  }, [rows]);

  /** After the page's own Undo / Redo replaced the rows: keep only the UPI pairings whose row still shows the payment. */
  const reconcileWith = useCallback((nextRows: Row[]) => {
    const s = reconcile<Row>({ rows: nextRows, pairings, originals: pairingOriginals });
    setPairings(s.pairings);
    setPairingOriginals(s.originals);
    if (upiTargetUid && !nextRows.some((r) => r.uid === upiTargetUid)) setUpiTargetUid(null);
  }, [pairings, pairingOriginals, upiTargetUid]);

  const undoRows = useCallback(() => {
    if (!rowsUndo.length) return;
    const prev = rowsUndo[rowsUndo.length - 1];
    setRowsRedo((f) => [rows, ...f.slice(0, 29)]);
    setRowsUndo((p) => p.slice(0, -1));
    setRows(prev);
    reconcileWith(prev);
  }, [rowsUndo, rows, setRows, reconcileWith]);

  const redoRows = useCallback(() => {
    if (!rowsRedo.length) return;
    const next = rowsRedo[0];
    setRowsUndo((p) => [...p.slice(-29), rows]);
    setRowsRedo((f) => f.slice(1));
    setRows(next);
    reconcileWith(next);
  }, [rowsRedo, rows, setRows, reconcileWith]);

  // Keyboard undo/redo — skip when focus is in an input
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === "z") { e.preventDefault(); undoRows(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === "y" || (e.shiftKey && e.key === "z"))) { e.preventDefault(); redoRows(); }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [undoRows, redoRows]);

  // Fetch the database name + balance of every matched customer on the page that is not known yet.
  useEffect(() => {
    const wanted = new Set(rows.filter((r) => r.customer_id != null).map((r) => `${r.product_type}:${r.customer_id}`));
    for (const k of wanted) {
      if (k in custInfo || custLoading.current.has(k)) continue;
      custLoading.current.add(k);
      const [type, id] = [k.split(":")[0], Number(k.split(":")[1])];
      Promise.resolve()
        .then(() => (type === "IOP" ? customersApi.getIop(id) : customersApi.getEdi(id)))
        .then(({ data }) => setCustInfo((c) => ({ ...c, [k]: {
          name: data?.customer_name ?? null,
          balance: data?.outstanding_balance != null && data.outstanding_balance !== "" ? Number(data.outstanding_balance) : null,
        } })))
        .catch(() => setCustInfo((c) => ({ ...c, [k]: { name: null, balance: null } })))      // not asked again
        .finally(() => custLoading.current.delete(k));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  // After the Customer step (names / balances may have been edited) and after a submit (balances moved), ask again.
  const prevWfStep = useRef(wfStep);
  useEffect(() => {
    if (prevWfStep.current === 7 && wfStep !== 7) setCustInfo({});
    prevWfStep.current = wfStep;
  }, [wfStep]);

  /** Closing a row's date box puts the rows back in date order, so each date has ONE header and ONE subtotal.
   *  No history entry of its own: the date change before it already saved one, so one Undo restores both the date and the order. */
  const closeDateEditor = () => {
    setDateEditUid(null);
    setRows((rs) => sortRowsByDate(rs));
  };
  const toggleDateEditor = (uid: string) => {
    if (dateEditUid) setRows((rs) => sortRowsByDate(rs));        // leaving another row's (or this row's) date box
    setDateEditUid((cur) => (cur === uid ? null : uid));
  };

  const updateRow = (uid: string, patch: Partial<Row>) => {
    const before = rows.find((r) => r.uid === uid);
    pushHistory();
    setRows((r) => r.map((row) => (row.uid === uid ? { ...row, ...patch } : row)));
    // UPI: a customer marked paid ONLINE starts the highlight for that row; switching back to cash ends it
    if (patch.payment_mode === "ONLINE" && before?.payment_mode !== "ONLINE") setUpiTargetUid(uid);
    if (patch.payment_mode === "CASH") {
      if (upiTargetUid === uid) setUpiTargetUid(null);
      if (pairings.some((p) => p.rowUid === uid)) {                        // its UPI payments are free again
        setPairings((p) => p.filter((x) => x.rowUid !== uid));
        setPairingOriginals(({ [uid]: _gone, ...rest }) => rest);
      }
    }
  };

  /** Row change that is UI bookkeeping only (not an edit the user would want to undo). */
  const patchRowSilently = (uid: string, patch: Partial<Row>) =>
    setRows((r) => r.map((row) => (row.uid === uid ? { ...row, ...patch } : row)));

  // ── Alias / AI-mismatch names ────────────────────────────────────────────
  const openMapping = (row: Row) => setMappingModal({ row });
  const dismissRemember = (row: Row) => patchRowSilently(row.uid, { remember_offer: null });

  const handleRemember = async (row: Row) => {
    const word = row.remember_offer;
    if (!word || !row.customer_id) return;
    try {
      const { data } = await nameMappingsApi.remember({ finance_type: row.product_type, customer_id: row.customer_id, word });
      if (data.status === "added") {
        toast.success(`Remembered “${word}”`);
        patchRowSilently(row.uid, { remember_offer: null });
      } else if (data.status === "exists") {
        toast(`“${word}” is already remembered`);
        patchRowSilently(row.uid, { remember_offer: null });
      } else if (data.status === "limit_reached") {
        setMappingModal({
          row,
          notice: `This customer already has ${data.limit} AI-mismatch names. Edit or delete one to make room for “${word}”.`,
        });
      } else if (data.status === "conflict") {
        setMappingModal({
          row,
          prefill: { kind: "ai_mismatch", word },
          notice: `“${word}” is already mapped to another customer — choose what to do, then Save.`,
        });
      } else if (data.status === "similar") {
        const who = data.similar?.[0]?.matches.find((m) => !m.own)?.customer_name;
        setMappingModal({
          row,
          prefill: { kind: "ai_mismatch", word },
          notice: `“${word}” looks like the existing customer ${who ?? "name"} — choose Add anyway or Cancel, then Save.`,
        });
      }
    } catch (err: any) {
      const d = err?.response?.data?.detail;
      toast.error((d && typeof d === "object" ? d.message : d) || "Could not save the name");
    }
  };

  const fetchMappingSuggestions = async (query: string, productType: "EDI" | "IOP" = "EDI"): Promise<MappingCandidate[]> => {
    try {
      const { data } = await nameMappingsApi.suggest(productType, query);
      return data.candidates;
    } catch { return []; }
  };

  const deleteRow = (uid: string) => {
    pushHistory();
    setRows((r) => r.filter((row) => row.uid !== uid));
    const s = dropPairingsForRow<Row>({ rows, pairings, originals: pairingOriginals }, uid);   // its UPI transactions become free again
    setPairings(s.pairings);
    setPairingOriginals(s.originals);
    if (upiTargetUid === uid) setUpiTargetUid(null);
  };

  /** UPI id -> customer mappings for the pairings made on this page. Saved only now, so abandoned / undone pairings leave nothing behind. */
  const saveUpiPairings = async (submitted: Row[]) => {
    const list: UpiPairing[] = pairings.flatMap((p) => {
      if (!p.needsSave) return [];                                          // that UPI id was already mapped to this customer
      const row = submitted.find((r) => r.uid === p.rowUid);
      if (!row?.customer_id) return [];
      return [{
        txn_id: p.txnId, customer_id: row.customer_id, customer_type: row.product_type.toLowerCase() as "edi" | "iop",
        customer_name: row.customer_name, replace: p.replace,
      }];
    });
    if (!list.length) return;
    try {
      const { data } = await upiApi.applyPairings(list);
      if (data.skipped?.length) {
        toast(`${data.skipped.length} UPI id${data.skipped.length !== 1 ? "s were" : " was"} not saved — already mapped to another customer`, { icon: "⚠️" });
      }
    } catch {
      toast.error("Records saved, but the UPI ids could not be saved for future auto-mapping");
    }
  };

  /** The page image as shown + the submitted summary table -> Google Drive. The server only relays it; it never stores it. */
  const uploadOcrTraining = async () => {
    const trainingRows = buildOcrTrainingRows(rows);
    if (!trainingRows.length) return;
    if (!pageImageB64) {
      toast("Training data skipped — the page image is not loaded", { icon: "⚠️" });
      return;
    }
    try {
      await trainingDataApi.saveOcr(ocrFormData({ pageImageB64, page: pageIndex + 1, rows: trainingRows }));
      toast.success("Training data saved to Drive");
    } catch (err) {
      toast.error(trainingErrorMessage(err));
    }
  };

  const toggleSplit = (uid: string) =>
    setSplitOpen((prev) => { const next = new Set(prev); if (next.has(uid)) next.delete(uid); else next.add(uid); return next; });

  // IOP rows split into principal + interest: ask the server (debounced) for the balance before / after and for anything that would be
  // refused. It looks at ALL the page's IOP rows, because rows of the same customer share the balance.
  const splitKey = JSON.stringify(rows.filter((r) => canSplit(r) && r.customer_id).map((r) =>
    [r.uid, r.customer_id, r.collection_date, r.payment_mode, r.is_paid, r.amount, r.principal ?? 0, splitOpen.has(r.uid)]));
  useEffect(() => {
    const iopRows = rows.filter((r) => canSplit(r) && r.customer_id && r.amount > 0);
    if (!iopRows.some((r) => wantsCheck({ ...r, split_open: splitOpen.has(r.uid) }))) { setSplitChecks((c) => (Object.keys(c).length ? {} : c)); return; }
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const { data } = await ocrApi.splitCheck(checkRecords(iopRows));
        if (!live) return;
        setSplitChecks(Object.fromEntries(data.rows.map((c) => [iopRows[c.index].uid, c])));
      } catch { /* the check is a convenience: the submit still enforces it */ }
    }, 450);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitKey]);

  /** The first split that cannot be saved (the page's own check, then the server's); its panel is opened. */
  const firstSplitProblem = (list: Row[]): { row: Row; message: string } | null => {
    for (const r of list) {
      const message = localSplitIssue(r) ?? (isSplit(r) ? splitChecks[r.uid]?.error ?? null : null);
      if (message) return { row: r, message };
    }
    return null;
  };

  const handleSubmit = async () => {
    const valid = rows.filter((r) => r.customer_id && r.amount > 0);
    if (!valid.length) { toast.error("No valid records — assign a customer to at least one row"); return; }
    const undated = valid.find((r) => !r.collection_date);
    if (undated) { toast.error(`${undated.customer_name || "A record"}: choose a date before saving`); return; }
    const problem = firstSplitProblem(valid);
    if (problem) {
      setSplitOpen((prev) => new Set(prev).add(problem.row.uid));
      toast.error(`${problem.row.customer_name || "An IOP row"}: ${problem.message}`);
      return;
    }
    setSubmitting(true);
    const tid = toast.loading(`Saving ${valid.length} records…`);
    try {
      const { data } = await ocrApi.submit({
        records: valid.map((r) => ({
          collection_date: r.collection_date, customer_name: r.customer_name,
          customer_id: r.customer_id, product_type: r.product_type,
          payment_mode: r.payment_mode, is_paid: r.is_paid, amount: r.amount,
          principal_amount: principalOf(r),               // IOP: the part of the amount that is principal (the transaction is the interest)
          mapping_ref: r.mapping_ref ?? undefined,       // lets the server count a use of the alias / AI-mismatch name
        })),
      });
      toast.success(`${data.submitted} records saved${data.principal_added ? ` · ₹${Math.round(data.principal_added).toLocaleString("en-IN")} principal added` : ""}`, { id: tid });
      // The records are saved. These two follow and can never fail or block the submit.
      void saveUpiPairings(valid);
      if (trainingOn) void uploadOcrTraining();
      resetPairings();
      setRows([]);
      setCustInfo({});                                     // the balances have moved
      setSnippets([]);                                     // the snippets were for this day's records: not kept after it is submitted
      const nextPage = pageIndex + 1;
      if (nextPage < totalPages) {
        setPageIndex(nextPage);
        setWfStep(1);
        setWfDone(new Set());
        setWfSkipped(new Set());
        toast(`Page ${nextPage + 1} of ${totalPages} — extract to continue`, { icon: "📄" });
      } else {
        setWfStep(null);
      }
    } catch (err) {
      // an IOP principal the server refused: nothing was saved - say why and open that row's split
      const detail = (err as { response?: { status?: number; data?: { detail?: { code?: string; message?: string; rows?: { index: number }[] } } } })?.response;
      if (detail?.status === 422 && detail.data?.detail?.code === "bad_principal") {
        const bad = detail.data.detail.rows?.[0];
        const row = bad != null ? valid[bad.index] : undefined;
        if (row) setSplitOpen((prev) => new Set(prev).add(row.uid));
        toast.error(`${detail.data.detail.message ?? "The principal is not allowed"} — nothing was saved`, { id: tid });
      } else {
        toast.error("Submit failed", { id: tid });
      }
    }
    finally { setSubmitting(false); }
  };

  const extractedDate = rows[0]?.collection_date ?? null;
  const allExtractedDates: string[] = Array.from(new Set(rows.map((r: Row) => r.collection_date))).filter(Boolean).sort() as string[];

  const reset = () => {
    setSessionId(null); setPageImageB64(null); setPageRows({}); setPageUpiTxns({});
    setTotalPages(0); setPageIndex(0); setUploadError(null); setExtractError(null); setPageError(null);
    resetPairings(); setTrainingOn(true); setSnippets([]);
    setWfStep(1); setWfDone(new Set()); setWfSkipped(new Set());
  };

  const fetchCustomerSuggestions = async (query: string, productType: "EDI" | "IOP" = "EDI"): Promise<Suggestion[]> => {
    try {
      const { data } = await upiApi.fuzzySuggest(query);
      const typeFilter = productType.toLowerCase();
      return (data.data ?? [])
        .filter((item: any) => {
          const itemType = (item.type ?? "edi").toLowerCase();
          return itemType === typeFilter && (item.balance ?? 0) > 0;
        })
        .map((item: any) => ({
          id: item.customer_id ?? item.id,
          name: item.customer_name ?? item.name ?? "",
          // /api/upi/fuzzy-suggest scores are 0–100 (UpiPage relies on that); this dropdown works on 0–1 like /api/ocr/extract
          score: (item.score ?? 80) / 100,
          frequency: item.frequency ?? null,                 // IOP: shown beside the name ("10 days")
          loanStart: item.loan_start_date ?? null,
        }));
    } catch { return []; }
  };

  const addManualRow = (rowData: Omit<Row, "uid" | "confidence_score" | "notes" | "customer_suggestions">) => {
    pushHistory();
    setRows((prev) => [...prev, { ...rowData, uid: mkUid(), confidence_score: 1, notes: "", customer_suggestions: [], manual: true }]);
    if (isMobile) setMobileTab("records");
  };


  const mappingModalEl = mappingModal && (
    <NameMappingModal
      open
      financeType={mappingModal.row.product_type}
      customerId={mappingModal.row.customer_id}
      extractedName={mappingModal.row.extracted_name}
      prefill={mappingModal.prefill ?? null}
      notice={mappingModal.notice ?? null}
      onClose={() => setMappingModal(null)}
      onSaved={() => patchRowSilently(mappingModal.row.uid, { remember_offer: null })}
    />
  );

  const todayStr = (() => {
    const t = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(t.getDate())}-${p(t.getMonth() + 1)}-${t.getFullYear()}`;
  })();

  // ── Workflow step status ───────────────────────────────────────────────────
  const getWfStatus = (n: WfStep): "done" | "skipped" | "active" | "pending" => {
    if (wfDone.has(n)) return "done";
    if (wfSkipped.has(n)) return "skipped";
    if (wfStep === n) return "active";
    return "pending";
  };

  // ── UPI pairing ────────────────────────────────────────────────────────────
  // (defined before the mobile layout returns: its JSX hands these functions to the list items while rendering)
  const pairingByTxn = new Map(pairings.map((p) => [p.txnId, p]));
  const consumedUpi = consumedIds(pairings);
  const targetRow = upiTargetUid ? rows.find((r) => r.uid === upiTargetUid) ?? null : null;
  const unpairedUpiCount = upiTxns.filter((t) => !consumedUpi.has(t.id)).length;
  const rowLabel = (uid: string) => rows.find((r) => r.uid === uid)?.customer_name || "—";
  const sameCustomer = (txn: UpiTxn, row: Row) =>
    txn.mapped_customer_id === row.customer_id && (txn.mapped_customer_type ?? "").toLowerCase() === row.product_type.toLowerCase();

  /** Pair a transaction with a row: the row becomes Online + Paid (a second payment the same day is ADDED); the highlight ends once the sheet amount is covered. */
  const pairTxn = (txn: UpiTxn, rowUid: string, kind: PairKind, replace = false, saveId = true) => {
    const row = rows.find((r) => r.uid === rowUid);
    if (!row) return;
    const needsSave = saveId && kind === "click" && !sameCustomer(txn, row);
    const next = applyPairing<Row>({ rows, pairings, originals: pairingOriginals }, txn, rowUid, { kind, needsSave, replace });
    if (next.pairings === pairings) return;                                   // that transaction is already used
    pushHistory();
    setRows(next.rows);
    setPairings(next.pairings);
    setPairingOriginals(next.originals);
    const after = next.rows.find((r) => r.uid === rowUid)!;
    toast.success(`Paired ₹${Number(txn.amount).toLocaleString("en-IN")} → ${after.customer_name}`);
    if (isSatisfied(next.originals, next.pairings, after)) {
      if (upiTargetUid === rowUid) setUpiTargetUid(null);
      const sheet = extractedAmount(next.originals, after);
      if (after.amount > sheet + 0.5) {
        toast(`UPI total ₹${after.amount.toLocaleString("en-IN")} is more than the sheet's ₹${sheet.toLocaleString("en-IN")}`, { icon: "⚠️" });
      }
    }
  };

  /** Click on a highlighted transaction: pair it with the customer that was marked paid online. */
  const pickUpiTxn = (txn: UpiTxn) => {
    if (!targetRow) return;
    if (!targetRow.customer_id) { toast.error("Pick a customer for this row first"); return; }
    // that UPI id already belongs to someone else (saved, or paired with them earlier on this page) — ask now, not after Submit
    const owner = findVpaOwner<Row>(txn, targetRow, {
      saved: savedVpas, rows, pairings, txnById: (id) => Object.values(pageUpiTxns).flat().find((t) => t.id === id),
    });
    if (owner) {
      setRemapConfirm({ txn, rowUid: targetRow.uid, owner });
      return;
    }
    pairTxn(txn, targetRow.uid, "click");
  };

  /** The existing "Apply": the UPI id is already mapped to a customer, so its row is known. */
  const applyUpiTxn = (txn: UpiTxn) => {
    const row = rowForMappedTxn<Row>(rows, txn, pairings);
    if (!row) { toast.error(`No row for ${txn.mapped_customer_name} (${(txn.mapped_customer_type ?? "").toUpperCase()})`); return; }
    pairTxn(txn, row.uid, "apply");
  };

  const undoUpiTxn = (txn: UpiTxn) => {
    const pairing = pairings.find((p) => p.txnId === txn.id);
    if (!pairing) return;
    const next = removePairing<Row>({ rows, pairings, originals: pairingOriginals }, txn.id);
    pushHistory();
    setRows(next.rows);
    setPairings(next.pairings);
    setPairingOriginals(next.originals);
    const row = next.rows.find((r) => r.uid === pairing.rowUid);
    // the row is waiting for a payment again — bring the highlight back so another one can be picked
    if (row && row.payment_mode === "ONLINE" && !isSatisfied(next.originals, next.pairings, row)) setUpiTargetUid(row.uid);
    toast(`Reverted ${row?.customer_name ?? "the row"}`);
  };

  /** "Unlink" on a mapped transaction: asks first, because it also drops the saved UPI id and the link on the id's other payments. */
  const unlinkUpiTxn = (txn: UpiTxn) => setUnlinkConfirm({ txn, busy: false });

  const confirmUnlink = async () => {
    if (!unlinkConfirm || unlinkConfirm.busy) return;
    const { txn } = unlinkConfirm;
    setUnlinkConfirm({ txn, busy: true });
    try {
      await upiApi.unlinkVpa(txn.id);
      setPageUpiTxns((prev) => Object.fromEntries(Object.entries(prev).map(([page, list]) => [page, clearLinks(list, txn)])));
      setSavedVpas((prev) => withoutSavedVpa(prev, txn));
      toast.success(`Unlinked ${txn.mapped_customer_name ?? "the customer"} from ${txn.sender_vpa || txn.sender_name || "this UPI id"}`);
      setUnlinkConfirm(null);
    } catch (err) {
      const { message, stale } = unlinkError(err);
      toast.error(message);
      if (stale) { setUnlinkConfirm(null); fetchUpiForDates(allExtractedDates, pageIndex); }       // it changed elsewhere: show what is saved now
      else setUnlinkConfirm({ txn, busy: false });
    }
  };

  // UPI payments that are ALREADY mapped to a customer apply themselves: same day as the customer's row, same amount as the sheet,
  // no click (an earlier pairing saved the UPI id). Re-checked whenever rows or payments change (e.g. the customer is chosen later);
  // each payment is applied at most once, so an Undo is never undone. Nothing is guessed from names.
  useEffect(() => {
    if (!rows.length || !upiTxns.length) return;
    const plan = planAutoPairings<Row>({ rows, pairings, originals: pairingOriginals }, upiTxns, autoApplied.current);
    if (!plan.length) return;
    let state: PairingState<Row> = { rows, pairings, originals: pairingOriginals };
    for (const { txn, rowUid } of plan) {
      state = applyPairing<Row>(state, txn, rowUid, { kind: "apply", needsSave: false, auto: true });     // the UPI id is already saved
      autoApplied.current.add(txn.id);
    }
    pushHistory();
    setRows(state.rows);
    setPairings(state.pairings);
    setPairingOriginals(state.originals);
    if (upiTargetUid && plan.some((p) => p.rowUid === upiTargetUid)) setUpiTargetUid(null);
    toast.success(`Auto-paired ${plan.length} UPI payment${plan.length === 1 ? "" : "s"} from saved UPI ids`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, upiTxns, pairings, pairingOriginals]);

  /** "Skip remaining & continue" / "Continue": the only way the UPI step ends. Switches the highlight off. */
  const continueFromUpi = () => {
    setUpiTargetUid(null);
    setWfDone((prev) => new Set([...prev, 3, 4]));
    setWfStep(5);
  };

  /** Start the highlight for a row that is waiting for a UPI payment (the "UPI?" badge). */
  const armUpi = (uid: string) => setUpiTargetUid(uid);

  /** "Sync Gmail now" in the empty UPI panel: pull the latest credits from Gmail, then reload this page's list. */
  const syncGmailNow = async () => {
    setSyncingGmail(true);
    try {
      const { data } = await upiApi.gmailSync();
      toast.success(gmailSyncOk(data));
      await fetchUpiForDates(allExtractedDates, pageIndex);
    } catch (err) {
      toast.error(gmailSyncError(err));
    } finally {
      setSyncingGmail(false);
    }
  };

  const upiItemProps = (txn: UpiTxn, variant: "desktop" | "mobile") => {
    const paired = pairingByTxn.get(txn.id);
    const highlighted = Boolean(targetRow) && !paired;
    return {
      txn, variant,
      paired: paired ? { customerName: rowLabel(paired.rowUid), auto: paired.auto } : null,
      highlighted,
      tag: highlighted && targetRow ? matchLabel(matchTags(txn, targetRow, pairingOriginals, pairings)) : null,
      canApply: !paired && rowForMappedTxn<Row>(rows, txn, pairings) !== undefined,
      onPick: pickUpiTxn, onApply: applyUpiTxn, onUndo: undoUpiTxn, onUnlink: unlinkUpiTxn,
    };
  };

  /** Which customer the highlight is for, and how much is still to find. */
  const upiTargetBanner = targetRow && (
    <div data-testid="upi-target-banner" className="flex items-center gap-2 border-b border-border/50 bg-primary/10 px-3 py-1.5 text-[11.5px]">
      <span className="min-w-0 flex-1 truncate text-foreground/80">
        Pick the UPI payment for{" "}
        <b className="font-semibold text-foreground">{targetRow.customer_name || "this customer"}</b>
        {" · "}
        <span className="font-mono">₹{Math.max(remainingAmount(pairingOriginals, pairings, targetRow), 0).toLocaleString("en-IN")}</span>
      </span>
      <button
        type="button"
        aria-label="Stop highlighting"
        title="Stop highlighting"
        onClick={() => setUpiTargetUid(null)}
        className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >×</button>
    </div>
  );

  const showUpiContinue = hasSession && !loadingUpi && upiTxns.length > 0 && rows.length > 0 && wfStep !== null && wfStep <= 4;
  const upiContinueButton = showUpiContinue && (
    <button
      data-testid="upi-continue"
      onClick={continueFromUpi}
      className="w-full rounded-lg bg-foreground py-1.5 text-[11.5px] font-semibold text-background transition-colors hover:bg-foreground/85"
    >
      {unpairedUpiCount > 0 ? `Skip remaining (${unpairedUpiCount}) & continue →` : "Continue to Expenses →"}
    </button>
  );

  /** Re-pointing a UPI id that is saved for another customer needs the user's OK first. */
  const remapModalEl = remapConfirm && (() => {
    const { txn: t, owner } = remapConfirm;
    const row = rows.find((r) => r.uid === remapConfirm.rowUid);
    return (
      <Modal open onClose={() => setRemapConfirm(null)} title="This UPI id belongs to another customer">
        <p data-testid="remap-text" className="text-sm leading-relaxed text-muted-foreground">
          The UPI id <span className="font-mono text-foreground">{t.sender_vpa || t.sender_name}</span>{" "}
          {owner.source === "page" ? "was already paired with" : "is saved for"}{" "}
          <span className="font-medium text-foreground">{owner.customerName}</span> ({owner.customerType.toUpperCase()}).
          Save it for <span className="font-medium text-foreground">{row?.customer_name}</span> instead? Earlier payments from it stay where they are.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setRemapConfirm(null)}>Cancel</Button>
          <Button type="button" variant="outline" data-testid="remap-keep"
            onClick={() => { pairTxn(t, remapConfirm.rowUid, "click", false, false); setRemapConfirm(null); }}>
            Pair, keep the UPI id for {owner.customerName}
          </Button>
          <Button type="button" data-testid="remap-move" onClick={() => { pairTxn(t, remapConfirm.rowUid, "click", true); setRemapConfirm(null); }}>Re-point</Button>
        </div>
      </Modal>
    );
  })();

  /** Unlinking a UPI id needs the user's OK first: it is saved, and it reaches the id's other payments. */
  const unlinkModalEl = unlinkConfirm && (() => {
    const { txn: t, busy } = unlinkConfirm;
    const all = Object.values(pageUpiTxns).flat();
    const others = all.filter((x) => x.id !== t.id && sharesLink(x, t));
    const applied = others.concat(t).filter((x) => pairingByTxn.has(x.id)).length;
    const who = t.mapped_customer_name ?? "this customer";
    return (
      <Modal open onClose={() => { if (!busy) setUnlinkConfirm(null); }} title="Unlink this UPI id?">
        <p data-testid="unlink-text" className="text-sm leading-relaxed text-muted-foreground">
          The UPI id <span className="font-mono text-foreground">{t.sender_vpa || t.sender_name}</span> will no longer point to{" "}
          <span className="font-medium text-foreground">{who}</span> ({(t.mapped_customer_type ?? "").toUpperCase()}).
          {" "}Its next payments will not be linked to anyone until you pair them again.
          {others.length > 0 && <> {others.length} other payment{others.length === 1 ? "" : "s"} from it on this page lose the link too.</>}
          {applied > 0 && <> {applied} of them {applied === 1 ? "is" : "are"} already applied to a row and stay{applied === 1 ? "s" : ""} applied — Undo {applied === 1 ? "it" : "them"} if that is wrong.</>}
          {" "}Records already submitted do not change.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" data-testid="unlink-cancel" disabled={busy} onClick={() => setUnlinkConfirm(null)}>Cancel</Button>
          <Button type="button" variant="destructive" data-testid="unlink-confirm" disabled={busy} onClick={confirmUnlink}>
            {busy ? "Unlinking…" : "Unlink"}
          </Button>
        </div>
      </Modal>
    );
  })();

  // ── Upload zone ────────────────────────────────────────────────────────────
  const uploadZone = (() => {
    if (uploadError) return (
      <div className="w-full max-w-md mx-auto rounded-2xl border border-red-500/30 bg-red-500/5 p-8 text-center space-y-3">
        <AlertCircle className="h-10 w-10 mx-auto text-red-400" />
        <p className="text-sm font-semibold text-red-400">Upload failed</p>
        <p className="text-xs text-muted-foreground leading-relaxed">{uploadError}</p>
        <button onClick={() => { setUploadError(null); fileInputRef.current?.click(); }}
          className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background rounded-xl text-sm font-semibold hover:bg-foreground/85 transition-colors">
          <RotateCcw className="h-3.5 w-3.5" /> Try again
        </button>
        <input ref={fileInputRef} type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={onInput} />
      </div>
    );
    if (uploadStage === "uploading") {
      const uploaded = Math.round((uploadProgress / 100) * fileSize);
      return (
        <div className="w-full max-w-md mx-auto rounded-2xl border border-border bg-card p-8 space-y-4">
          <div className="flex items-center gap-3">
            <FileText className="h-8 w-8 text-muted-foreground flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{fileName}</p>
              <p className="text-xs text-muted-foreground">{formatBytes(uploaded)} of {formatBytes(fileSize)}</p>
            </div>
            <span className="ml-auto text-sm font-bold text-foreground/70 flex-shrink-0">{uploadProgress}%</span>
          </div>
          <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
            <div className="bg-foreground/70 h-1.5 rounded-full transition-all duration-150" style={{ width: `${uploadProgress}%` }} />
          </div>
          <p className="text-xs text-center text-muted-foreground">Uploading to server…</p>
        </div>
      );
    }
    if (uploadStage === "processing") return (
      <div className="w-full max-w-md mx-auto rounded-2xl border border-border bg-card p-10 text-center space-y-3">
        <Loader2 className="h-10 w-10 mx-auto text-muted-foreground animate-spin" />
        <p className="text-sm font-semibold">Preparing first page…</p>
        <p className="text-xs text-muted-foreground">Optimising image for best OCR accuracy</p>
      </div>
    );
    return (
      <div
        className={`w-full max-w-md mx-auto border-2 border-dashed rounded-2xl p-14 text-center cursor-pointer transition-colors ${
          isDragging ? "border-foreground/30 bg-primary/10" : "border-border hover:border-muted-foreground/30 hover:bg-secondary/60"
        }`}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
      >
        <FileText className="h-12 w-12 mx-auto mb-4 text-muted-foreground/40" />
        <p className="text-base font-semibold mb-1">Upload handwritten PDF or image</p>
        <p className="text-sm text-muted-foreground">PDF, JPG, or PNG · Drag & drop or click to browse</p>
        <input ref={fileInputRef} type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={onInput} />
      </div>
    );
  })();

  // ── Mobile layout ──────────────────────────────────────────────────────────
  if (isMobile) {
    const noUpiForDay = !loadingUpi && allExtractedDates.length > 0 && upiTxns.length === 0 && rows.length > 0 && wfStep !== null && wfStep <= 4;
    const skipToExpenses = continueFromUpi;

    const mobileUpiSection = noUpiForDay ? (
      <div className="flex-shrink-0 mt-3 px-0">
        <div className="rounded-xl border border-border bg-muted/40 p-3 text-center space-y-2">
          <p className="text-[11.5px] text-muted-foreground">
            No UPI credits for {allExtractedDates.length > 1 ? "these dates" : allExtractedDates[0]}.
          </p>
          <button
            data-testid="sync-gmail"
            onClick={syncGmailNow}
            disabled={syncingGmail}
            className="w-full py-2 rounded-lg border border-border bg-card text-[12.5px] font-medium text-foreground hover:bg-muted/60 disabled:opacity-60 transition-colors"
          >
            {syncingGmail ? "Syncing…" : "Sync Gmail now"}
          </button>
          <button
            onClick={skipToExpenses}
            className="w-full py-2 rounded-lg bg-foreground text-background text-[12.5px] font-semibold hover:bg-foreground/85 transition-colors"
          >
            Skip to Expenses →
          </button>
        </div>
      </div>
    ) : (upiTxns.length > 0 || loadingUpi) ? (
      <div className="flex-shrink-0 mt-3">
        <div className="flex items-center gap-1.5">
          <button onClick={() => setUpiExpanded((v) => !v)}
            className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl bg-primary/10 border border-primary/20 hover:bg-primary/15 transition-colors">
            <div className="flex items-center gap-2">
              <Wifi className="h-3.5 w-3.5 text-foreground/60" />
              <span className="text-xs font-semibold">UPI{allExtractedDates.length > 0
                ? ` — ${allExtractedDates.length === 1 ? allExtractedDates[0] : `${allExtractedDates[0]} · ${allExtractedDates.length} dates`}`
                : ""}</span>
              <span className="text-[11px] text-muted-foreground bg-background/60 rounded-full px-2 py-0.5">{upiTxns.length}</span>
            </div>
            <ChevronDown className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${upiExpanded ? "rotate-180" : ""}`} />
          </button>
          <button
            onClick={() => fetchUpiForDates(allExtractedDates, pageIndex)}
            disabled={loadingUpi}
            title="Refresh UPI"
            className="flex items-center justify-center h-8 w-8 rounded-xl bg-primary/10 border border-primary/20 text-muted-foreground hover:text-foreground hover:bg-primary/15 transition-colors disabled:opacity-40 flex-shrink-0">
            <RefreshCw className={`h-3.5 w-3.5 ${loadingUpi ? "animate-spin" : ""}`} />
          </button>
        </div>
        {upiExpanded && upiTargetBanner && <div className="mt-1.5 overflow-hidden rounded-xl border border-border/60">{upiTargetBanner}</div>}
        {upiExpanded && (
          <div className="mt-1.5 max-h-52 overflow-y-auto">
            {loadingUpi ? (
              <div className="flex items-center justify-center py-5 gap-2 text-muted-foreground bg-primary/5 rounded-xl border border-primary/15">
                <Loader2 className="h-4 w-4 animate-spin" /><span className="text-xs">Loading UPI…</span>
              </div>
            ) : (() => {
              const mobileByDate = upiTxns.reduce((acc: Record<string, UpiTxn[]>, txn: UpiTxn) => {
                const d = txn.transaction_date as string;
                (acc[d] ??= []).push(txn);
                return acc;
              }, {} as Record<string, UpiTxn[]>);
              const mobileDates = Object.keys(mobileByDate).sort().reverse();
              return mobileDates.map((date) => (
                <React.Fragment key={date}>
                  <div className="flex items-center justify-between px-3 py-1 bg-muted/60 border-b border-border/40">
                    <span className="text-[9px] font-semibold uppercase tracking-[.08em] text-muted-foreground/60">{fmtTxnDate(date)}</span>
                    <span className="text-[9px] font-mono text-muted-foreground/40">{mobileByDate[date].length}</span>
                  </div>
                  <div className="space-y-1 px-0 py-1">
                    {mobileByDate[date].map((txn) => (
                      <UpiTxnItem key={txn.id} {...upiItemProps(txn, "mobile")} />
                    ))}
                  </div>
                </React.Fragment>
              ));
            })()}
          </div>
        )}
        {upiContinueButton && <div className="mt-2">{upiContinueButton}</div>}
      </div>
    ) : null;

    return (
      <>
        <div className="flex flex-col h-full pb-[84px]">
          {!hasSession ? (
            <div className="flex-1 flex items-center justify-center px-4">{uploadZone}</div>
          ) : (
            <>
              <div className="flex bg-muted/50 rounded-xl mx-4 mt-3 p-1 flex-shrink-0">
                {(["image", "records"] as const).map((tab) => (
                  <button key={tab} onClick={() => setMobileTab(tab)}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                      mobileTab === tab ? "bg-card shadow text-foreground" : "text-muted-foreground"
                    }`}>
                    {tab === "image" ? <ImageIcon className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}
                    {tab === "image" ? "Image" : `Records${rows.length > 0 ? ` (${rows.length})` : ""}`}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-hidden flex flex-col px-4 pt-3 gap-3 min-h-0">
                {mobileTab === "image" ? (
                  <>
                    <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                      <div className="flex items-center gap-1">
                        <button onClick={() => goPage(-1)} disabled={pageIndex === 0}
                          className="h-8 w-8 flex items-center justify-center rounded-lg border border-border hover:bg-secondary disabled:opacity-40 transition-colors">
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <span className="text-sm px-3 py-1 bg-muted rounded-lg font-medium min-w-[76px] text-center">{pageIndex + 1} / {totalPages}</span>
                        <button onClick={() => goPage(1)} disabled={pageIndex >= totalPages - 1}
                          className="h-8 w-8 flex items-center justify-center rounded-lg border border-border hover:bg-secondary disabled:opacity-40 transition-colors">
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                      <button onClick={handleExtract} disabled={extracting}
                        className="flex items-center gap-2 px-4 py-2 bg-foreground text-background rounded-xl text-sm font-semibold hover:bg-foreground/85 disabled:opacity-60 transition-colors">
                        {extracting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scan className="h-4 w-4" />}
                        {extracting ? "Extracting…" : "Extract"}
                      </button>
                    </div>
                    <div className="flex-1 overflow-auto rounded-xl border border-border bg-muted/20 min-h-0">
                      {loadingImage ? (
                        <div className="flex flex-col items-center justify-center h-full min-h-[300px] gap-3 text-muted-foreground">
                          <Loader2 className="h-8 w-8 animate-spin" /><p className="text-sm">Loading page…</p>
                        </div>
                      ) : pageImageB64 ? (
                        <div className="relative">
                          <img src={`data:image/png;base64,${pageImageB64}`} alt={`Page ${pageIndex + 1}`} className="w-full object-contain" />
                          {scanOverlay}
                        </div>
                      ) : pageErrorEl ? pageErrorEl : (
                        <div className="flex flex-col items-center justify-center h-full min-h-[300px] gap-3 text-muted-foreground">
                          <ImageIcon className="h-10 w-10 opacity-30" /><p className="text-sm">Page will appear here</p>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col h-full min-h-0">
                    <div className="flex items-center justify-between mb-3 flex-shrink-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-semibold">{rows.length > 0 ? `${rows.length} records` : "No records yet"}</p>
                        {rows.length > 0 && (
                          <>
                            <button onClick={undoRows} disabled={!rowsUndo.length} title="Undo"
                              className="flex items-center justify-center h-7 w-7 rounded-lg border border-border text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors">
                              <Undo2 className="h-3.5 w-3.5" />
                            </button>
                            <button onClick={redoRows} disabled={!rowsRedo.length} title="Redo"
                              className="flex items-center justify-center h-7 w-7 rounded-lg border border-border text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors">
                              <Redo2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {hasSession && (
                          <button onClick={() => setShowAddModal(true)}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors">
                            <Plus className="h-3.5 w-3.5" />Add
                          </button>
                        )}
                        {rows.length > 0 && !extracting && (
                          <button onClick={handleSubmit} disabled={submitting || assignedCount === 0}
                            className="flex items-center gap-2 px-4 py-2 bg-foreground text-background rounded-xl text-sm font-semibold hover:bg-foreground/85 disabled:opacity-60 transition-colors">
                            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                            Submit{assignedCount > 0 ? ` ${assignedCount}` : ""}
                          </button>
                        )}
                      </div>
                    </div>
                    {rows.length === 0 ? (
                      extracting && pageImageB64 ? (
                        // reading in progress and the user is on the Records tab: a small preview of the page being scanned
                        <div data-testid="scan-preview-card" className="rounded-xl border border-border bg-card overflow-hidden">
                          <div className="flex items-center gap-2 px-3 py-2 bg-secondary border-b border-border text-[12.5px] font-medium">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground flex-shrink-0" />
                            <span>Reading your page…</span>
                            <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
                              {(extractElapsed / 1000).toFixed(1)}s{modelAvgMs > 0 && ` / ~${Math.round(modelAvgMs / 1000)}s`}
                            </span>
                          </div>
                          <div className="p-3 bg-muted/20">
                            <div className="relative mx-auto w-fit bg-white shadow">
                              <img src={`data:image/png;base64,${pageImageB64}`} alt={`Page ${pageIndex + 1}`} className="block max-h-[46vh] w-auto" />
                              {scanOverlay}
                            </div>
                          </div>
                        </div>
                      ) : (
                      <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-3">
                        <ClipboardList className="h-10 w-10 opacity-30" />
                        <p className="text-sm">Click "Extract" on the image tab</p>
                      </div>
                      )
                    ) : (
                      <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
                        {rows.map((row, i) => {
                          const prevDate = i > 0 ? rows[i - 1].collection_date : null;
                          const nextDate = i < rows.length - 1 ? rows[i + 1].collection_date : null;
                          const showDivider = prevDate !== null && row.collection_date !== prevDate;
                          const showSummary = nextDate !== row.collection_date;
                          const dt = dateTotals[row.collection_date] ?? { total: 0, cash: 0, online: 0 };
                          return (
                            <React.Fragment key={row.uid}>
                              {showDivider && (
                                <div className="flex items-center gap-2 py-1 px-1">
                                  <div className="flex-1 h-px bg-primary/25" />
                                  <span className="text-[9.5px] font-semibold uppercase tracking-[.1em] text-muted-foreground/60 flex-shrink-0">
                                    {fmtTxnDate(ddmmToYyyyMmDd(row.collection_date))}
                                  </span>
                                  <div className="flex-1 h-px bg-primary/25" />
                                </div>
                              )}
                              <RecordCard row={row} onUpdate={updateRow} onDelete={deleteRow} fetchSuggestions={fetchCustomerSuggestions}
                                fetchMappingSuggestions={fetchMappingSuggestions} onOpenMapping={openMapping}
                                onRemember={handleRemember} onDismissRemember={dismissRemember}
                                upiArmed={upiTargetUid === row.uid} onArmUpi={armUpi}
                                splitOpen={splitOpen.has(row.uid)} onToggleSplit={toggleSplit} splitCheck={splitChecks[row.uid]} />
                              {showSummary && (
                                <div className="flex items-center gap-2 px-3 py-2 bg-muted/40 rounded-xl border border-border/50 text-[10.5px] font-mono">
                                  <span className="text-muted-foreground/50 text-[9.5px] uppercase tracking-wide font-semibold">subtotal</span>
                                  <span className="font-semibold text-foreground/80">₹{dt.total.toLocaleString("en-IN")}</span>
                                  <span className="flex-1" />
                                  <span className="text-muted-foreground/60">Cash</span>
                                  <span className="font-semibold text-foreground/70">₹{dt.cash.toLocaleString("en-IN")}</span>
                                  <span className="text-border">·</span>
                                  <span className="text-muted-foreground/60">GPay</span>
                                  <span className="font-semibold text-sky-600 dark:text-sky-400">₹{dt.online.toLocaleString("en-IN")}</span>
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                    {rows.length > 0 && (
                      <TrainingDataToggle checked={trainingOn} onCheckedChange={setTrainingOn} className="flex-shrink-0 justify-center flex-wrap pt-2" />
                    )}
                    {mobileUpiSection}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        <AddRowModal open={showAddModal} defaultDate={extractedDate ?? todayStr}
          onClose={() => setShowAddModal(false)} onAdd={addManualRow} fetchSuggestions={fetchCustomerSuggestions} />
        {mappingModalEl}
        {remapModalEl}
        {unlinkModalEl}
        {showDateConfirm && pendingExtracted.length > 0 && (
          <DateConfirmModal pendingRows={pendingExtracted}
            onConfirm={handleDateConfirmed} onCancel={() => { setShowDateConfirm(false); setPendingExtracted([]); }} />
        )}
        {wfStep === 5 && allExtractedDates.length > 0 && (
          <ExpenseStepPanel
            dates={allExtractedDates}
            isMobile={isMobile}
            onDone={() => wfComplete(5, 6)}
            onSkip={() => wfSkipStep(5, 6)}
            onSkipAll={() => wfSkipAll(5)}
          />
        )}
        {wfStep === 6 && allExtractedDates.length > 0 && (
          <ExtraMoneyStepPanel
            dates={allExtractedDates}
            isMobile={isMobile}
            onDone={() => wfComplete(6, 7)}
            onSkip={() => wfSkipStep(6, 7)}
            onSkipAll={() => wfSkipAll(6)}
          />
        )}
        {wfStep === 7 && (
          <CustomerStepOverlay
            onDone={() => wfComplete(7, 8)}
            onSkip={() => wfSkipStep(7, 8)}
            onSkipAll={() => wfSkipAll(7)}
            snippets={snippets}
            onRemoveSnippet={(id) => setSnippets((s) => s.filter((x) => x.id !== id))}
          />
        )}
        {wfStep === 8 && (
          <FinalSummaryModal
            rows={rows}
            totalAmount={totalAmount}
            assignedCount={assignedCount}
            unassigned={unassigned}
            submitting={submitting}
            trainingOn={trainingOn}
            onTrainingChange={setTrainingOn}
            onSubmit={handleSubmit}
            onClose={() => wfSkipStep(8, null)}
          />
        )}
      </>
    );
  }

  // ── Desktop layout ─────────────────────────────────────────────────────────
  // Progress % — uses stored avg time; caps at 95 until response arrives
  const extractPct = extracting
    ? modelAvgMs > 0
      ? Math.min((extractElapsed / modelAvgMs) * 100, 95)
      : Math.min((extractElapsed / 28000) * 90, 90)
    : 0;
  const runCount = getModelRunCount(selectedModel);

  // Filter UPI by search
  const filteredUpi = upiSearch
    ? upiTxns.filter((t) =>
        (t.sender_name + " " + t.sender_vpa + " " + t.mapped_customer_name).toLowerCase().includes(upiSearch.toLowerCase())
      )
    : upiTxns;

  // Group UPI transactions by date (newest first)
  const upiByDate = filteredUpi.reduce((acc: Record<string, UpiTxn[]>, txn: UpiTxn) => {
    const d = txn.transaction_date as string;
    (acc[d] ??= []).push(txn);
    return acc;
  }, {} as Record<string, UpiTxn[]>);
  const upiGroupDates = Object.keys(upiByDate).sort().reverse();

  return (
    <>
      <div className="flex flex-col h-full overflow-hidden bg-background">

        {/* ── Top bar ── */}
        <div className="flex items-center gap-3 px-4 h-14 border-b border-border bg-secondary/60 flex-shrink-0 z-10">
          {/* Brand + breadcrumb */}
          <div className="flex items-center gap-2 font-semibold text-sm tracking-tight flex-shrink-0">
            <BrandMark className="w-6 h-6 rounded-md" />
            <span className="text-foreground/80">OCR</span>
          </div>

          {hasSession && (
            <div className="flex items-center gap-1.5 pl-3 border-l border-border text-[13px] text-muted-foreground min-w-0">
              <span className="flex-shrink-0">Inbox</span>
              <ChevronRight className="h-3 w-3 opacity-40 flex-shrink-0" />
              <span className="inline-flex items-center gap-1.5 bg-muted px-2.5 py-1 rounded-lg text-foreground font-medium max-w-[260px]">
                <FileText className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
                <span className="truncate text-[12.5px]">{fileName.replace(/\.[^.]+$/, "")}</span>
                <span className="text-muted-foreground text-[11px] font-mono flex-shrink-0">{fileName.match(/\.[^.]+$/)?.[0] ?? ""}</span>
              </span>
            </div>
          )}

          {/* Status pill */}
          {hasSession && (
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium flex-shrink-0 ${
              extracting
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                : rows.length > 0
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                : "bg-muted text-muted-foreground"
            }`}>
              {extracting
                ? <Loader2 className="h-3 w-3 animate-spin" />
                : <span className={`w-1.5 h-1.5 rounded-full bg-current ${rows.length > 0 ? "animate-pulse" : ""}`} />
              }
              {extracting ? "Extracting…" : rows.length > 0 ? `Ready · ${avgConf}%` : "Awaiting extraction"}
            </span>
          )}

          <div className="flex-1" />

          {/* Actions */}
          {hasSession && (
            <>
              <button onClick={reset}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-[12.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors">
                <RefreshCw className="h-3.5 w-3.5" /> New file
              </button>
              <button
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-[12.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors">
                <Download className="h-3.5 w-3.5" /> Export
              </button>
              <button onClick={handleSubmit} disabled={submitting || assignedCount === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-foreground text-background text-[12.5px] font-semibold hover:bg-foreground/85 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Save & Post{assignedCount > 0 ? ` (${assignedCount})` : ""}
              </button>
            </>
          )}
        </div>

        {/* ── Workflow status bar ── */}
        {hasSession && (
          <div className="flex items-center gap-1 px-4 border-b border-border bg-background flex-shrink-0" style={{ height: 36 }}>
            {WF_STEPS.map((step, i) => {
              const status = getWfStatus(step.n);
              return (
                <React.Fragment key={step.n}>
                  <div
                    title={step.desc}
                    className={`inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full transition-colors cursor-default select-none ${
                      status === "done"    ? "text-emerald-600 dark:text-emerald-400"
                      : status === "skipped" ? "text-muted-foreground/40 line-through"
                      : status === "active"  ? "bg-foreground text-background font-semibold"
                      : "text-muted-foreground/50"
                    }`}
                  >
                    {status === "done" ? (
                      <CheckCircle className="h-2.5 w-2.5 flex-shrink-0" />
                    ) : (
                      <span className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-full text-[8px] font-bold flex-shrink-0 ${
                        status === "active" ? "bg-background text-foreground" : "bg-muted text-muted-foreground"
                      }`}>{step.n}</span>
                    )}
                    {step.label}
                    {/* Manual "proceed" button for steps 3 and 4 */}
                    {status === "active" && step.n === 3 && (
                      <button
                        onClick={() => wfComplete(3, 4)}
                        title="Proceed to UPI step"
                        className="ml-0.5 px-1.5 py-px rounded text-[9px] font-semibold bg-background/20 hover:bg-background/40 transition-colors"
                      >→</button>
                    )}
                    {status === "active" && step.n === 4 && (
                      <button
                        onClick={() => { setUpiTargetUid(null); wfComplete(4, 5); }}
                        title="Proceed to Expense step"
                        className="ml-0.5 px-1.5 py-px rounded text-[9px] font-semibold bg-background/20 hover:bg-background/40 transition-colors"
                      >→</button>
                    )}
                    {status === "active" && step.n === 8 && (
                      <button
                        onClick={() => setWfStep(8)}
                        title="Open final summary"
                        className="ml-0.5 px-1.5 py-px rounded text-[9px] font-semibold bg-background/20 hover:bg-background/40 transition-colors"
                      >↗</button>
                    )}
                  </div>
                  {i < WF_STEPS.length - 1 && (
                    <span className="w-2 h-px bg-border/60 flex-shrink-0" />
                  )}
                </React.Fragment>
              );
            })}
            <div className="flex-1" />
            <span className="text-[11px] text-muted-foreground">
              Model <span className="font-mono text-foreground/70">{selectedModel.replace("gemini-", "")}</span>
            </span>
          </div>
        )}

        {/* ── Main 3-column area ── */}
        <div className="flex flex-1 overflow-hidden min-h-0">

          {/* ── PDF column ── */}
          <div className="flex flex-col border-r border-border min-w-0" style={{ flex: "1 1 0" }}>
            {/* Col header */}
            <div className="flex items-center gap-2.5 px-4 h-12 border-b border-border bg-background flex-shrink-0">
              <h3 className="text-[13px] font-medium text-muted-foreground">
                {hasSession ? `Page ${pageIndex + 1}` : "Document"}
              </h3>
              {hasSession && (
                <span className="text-[11px] font-mono text-muted-foreground/50">
                  {totalPages} page{totalPages !== 1 ? "s" : ""} · {formatBytes(fileSize)}
                </span>
              )}
              <div className="flex-1" />
              {hasSession && (
                <>
                  {/* Page nav */}
                  <div className="flex items-center gap-1 bg-muted rounded-lg px-0.5 py-0.5">
                    <button onClick={() => goPage(-1)} disabled={pageIndex === 0}
                      className="flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-card disabled:opacity-30 transition-colors">
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-[11px] font-mono text-foreground/70 px-1">{pageIndex + 1}/{totalPages}</span>
                    <button onClick={() => goPage(1)} disabled={pageIndex >= totalPages - 1}
                      className="flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-card disabled:opacity-30 transition-colors">
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {/* Zoom */}
                  <div className="flex items-center gap-1 bg-muted rounded-lg px-0.5 py-0.5">
                    <button onClick={() => setZoom((z) => Math.max(0.4, z - 0.1))}
                      className="flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-card transition-colors">
                      <ZoomOut className="h-3 w-3" />
                    </button>
                    <span className="text-[11px] font-mono text-foreground/70 min-w-[36px] text-center">{Math.round(zoom * 100)}%</span>
                    <button onClick={() => setZoom((z) => Math.min(2, z + 0.1))}
                      className="flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-card transition-colors">
                      <ZoomIn className="h-3 w-3" />
                    </button>
                  </div>
                  {/* Snipping hint */}
                  <span data-testid="snip-hint" title="Double-click and keep the button down on the page, drag a box, let go - then Save or Delete. Saved snippets show in the Customer step."
                    className="hidden lg:flex items-center gap-1 text-[10.5px] text-muted-foreground">
                    <Scissors className="h-3 w-3" />
                    Double-click &amp; drag to snip{snippets.length > 0 && <> · <b className="text-foreground/80">{snippets.length} saved</b></>}
                  </span>
                  {/* Overlays toggle */}
                  <div className="flex items-center gap-1 bg-muted rounded-lg px-0.5 py-0.5">
                    <button title="Overlays" className="flex items-center justify-center h-6 w-6 rounded-md bg-card text-foreground shadow-sm transition-colors">
                      <Layers className="h-3 w-3" />
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* PDF viewport (checkered background) */}
            <div
              className="flex-1 overflow-auto flex justify-center items-start"
              style={{
                background: `
                  linear-gradient(45deg,hsl(var(--muted)) 25%,transparent 25%),
                  linear-gradient(-45deg,hsl(var(--muted)) 25%,transparent 25%),
                  linear-gradient(45deg,transparent 75%,hsl(var(--muted)) 75%),
                  linear-gradient(-45deg,transparent 75%,hsl(var(--muted)) 75%)`,
                backgroundSize: "16px 16px",
                backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
                backgroundColor: "hsl(var(--background))",
              }}
            >
              {!hasSession ? (
                <div className="flex-1 flex items-center justify-center py-16">{uploadZone}</div>
              ) : loadingImage ? (
                <div className="flex flex-col items-center justify-center gap-4 py-24 text-muted-foreground">
                  <Loader2 className="h-8 w-8 animate-spin" />
                  <p className="text-sm">Loading page…</p>
                </div>
              ) : pageImageB64 ? (
                <SnippableImage
                  src={`data:image/png;base64,${pageImageB64}`}
                  alt={`Page ${pageIndex + 1}`}
                  onSnip={(dataUrl) => setSnippets((s) => [...s, { id: `${Date.now()}-${s.length}`, dataUrl, page: pageIndex + 1 }])}
                  className="relative m-6 shadow-2xl rounded-sm overflow-hidden bg-white flex-shrink-0"
                  style={{ transform: `scale(${zoom})`, transformOrigin: "top center", width: 560 }}
                >
                  {scanOverlay}
                </SnippableImage>
              ) : pageErrorEl ? pageErrorEl : (
                <div className="flex flex-col items-center justify-center gap-4 py-24 text-muted-foreground">
                  <ImageIcon className="h-12 w-12 opacity-20" />
                  <p className="text-sm">Page image will appear here</p>
                </div>
              )}
            </div>
          </div>

          {/* ── Data column ── */}
          {/* Grows with the window (460 to 640 px) so customer names have room */}
          <div data-testid="records-column" className="flex flex-col border-r border-border flex-shrink-0" style={{ width: "clamp(460px, 36vw, 640px)" }}>
            {/* Column header with tabs */}
            <div className="flex items-center border-b border-border px-4 flex-shrink-0" style={{ height: 48 }}>
              <div className="flex items-center gap-0.5 -mb-px">
                <span className="flex items-center gap-1.5 px-3 py-3 text-[13px] font-medium text-foreground border-b-2 border-foreground">
                  <ClipboardList className="h-3.5 w-3.5" />
                  Records
                  {rows.length > 0 && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-foreground text-background">{rows.length}</span>
                  )}
                </span>
              </div>
              <div className="flex-1" />
              {/* Add + Extract */}
              <div className="flex items-center gap-1.5">
                {hasSession && (
                  <>
                    <button onClick={() => setShowAddModal(true)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-card text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors">
                      <Plus className="h-3 w-3" /> Add
                    </button>
                    <select value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)} disabled={extracting}
                      className="text-[11.5px] rounded-lg border border-border px-2 py-1.5 bg-card text-foreground focus:outline-none disabled:opacity-50 cursor-pointer">
                      <option value="gemini-2.5-flash">2.5 Flash ⚡</option>
                      <option value="gemini-2.5-pro">2.5 Pro ★</option>
                      <option value="gemini-3-flash-preview">3 Flash</option>
                      <option value="gemini-3.1-pro-preview">3 Pro</option>
                    </select>
                    <button onClick={handleExtract} disabled={extracting}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-card text-[12px] font-medium text-foreground hover:bg-secondary disabled:opacity-50 transition-colors">
                      {extracting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Scan className="h-3 w-3" />}
                      {extracting ? "…" : "Extract"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Records content */}
            <div className="flex-1 overflow-y-auto min-h-0">
              {extracting ? (
                <div className="p-4">
                  <div className="bg-card border border-border rounded-xl overflow-hidden">
                    {/* Progress header */}
                    <div className="flex items-center gap-2.5 px-4 py-2.5 bg-secondary border-b border-border">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground flex-shrink-0" />
                      <span className="text-[13px] font-medium">
                        Gemini {selectedModel.replace("gemini-", "")} reading…
                      </span>
                      <div className="flex-1" />
                      <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                        {(extractElapsed / 1000).toFixed(1)}s
                        {modelAvgMs > 0 && ` / ~${Math.round(modelAvgMs / 1000)}s`}
                      </span>
                    </div>

                    {/* The scan over the page replaces the progress bar (the bar stays when the scan cannot be shown) */}
                    {scanShown ? (
                      <p data-testid="scan-caption" className="px-4 pt-3 pb-2 text-[11.5px] text-muted-foreground">
                        Scanning your page — what lights up is being read.
                      </p>
                    ) : (
                    <div data-testid="progress-bar" className="px-4 pt-3 pb-2">
                      <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
                        <div
                          className="h-1 rounded-full transition-[width] duration-200 ease-linear"
                          style={{ width: `${extractPct}%`, background: "hsl(var(--primary))" }}
                        />
                      </div>
                      <div className="flex items-center justify-between mt-1.5">
                        <span className="text-[9.5px] text-muted-foreground/70">
                          {runCount > 0
                            ? `avg ${Math.round(modelAvgMs / 1000)}s · ${runCount} run${runCount === 1 ? "" : "s"}`
                            : "Recording timing for future estimates…"}
                        </span>
                        <span className="text-[9.5px] font-mono text-muted-foreground">{Math.round(extractPct)}%</span>
                      </div>
                    </div>
                    )}

                    {/* Skeleton table */}
                    <div className="border-t border-border overflow-auto">
                      <table className="w-full border-collapse" style={{ fontSize: "12.5px" }}>
                        <thead>
                          <tr className="border-b border-border">
                            <th className="pl-3 pr-1 py-2 text-left w-7 bg-secondary" />
                            <th className="px-1 py-2 text-left font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary">Customer</th>
                            <th className="px-1 py-2 text-center font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary w-12">Type</th>
                            <th className="px-1 py-2 text-left font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary w-20">Mode</th>
                            <th className="px-1 py-2 text-right font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary w-24">Amount</th>
                            <th className="pr-2 bg-secondary w-14" />
                          </tr>
                        </thead>
                        <tbody>
                          {Array.from({ length: 8 }).map((_, i) => <SkeletonRow key={i} index={i} />)}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : extractError ? (
                <div className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center">
                  <AlertCircle className="h-8 w-8 text-red-400" />
                  <div><p className="text-sm font-semibold text-red-400 mb-1">Extraction failed</p>
                    <p className="text-xs text-muted-foreground leading-relaxed">{extractError}</p></div>
                  <button onClick={() => { setExtractError(null); handleExtract(); }}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-foreground text-background rounded-xl text-sm font-semibold hover:bg-foreground/85 transition-colors">
                    <RotateCcw className="h-3.5 w-3.5" /> Try again
                  </button>
                </div>
              ) : rows.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-3">
                  <ClipboardList className="h-10 w-10 opacity-20" />
                  <div className="text-center">
                    <p className="text-sm">{hasSession ? "Click Extract to run Gemini" : "Upload a PDF or image first"}</p>
                    <p className="text-xs mt-1 opacity-60">Extracted records will appear here</p>
                  </div>
                </div>
              ) : (
                /* ── x-table-card ── */
                <div className="p-4">
                  <div className="bg-card border border-border rounded-xl overflow-hidden">
                    {/* Card header */}
                    <div className="flex items-center gap-2.5 px-4 py-2.5 bg-secondary border-b border-border">
                      <ClipboardList className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-[13px] font-medium">Line items</span>
                      {toCheck > 0 && (
                        <span data-testid="to-check" title="Rows whose number is amber or red were read with less confidence - worth a second look"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          {toCheck} to check
                        </span>
                      )}
                      <div className="flex-1" />
                      <div className="flex items-center gap-1">
                        <button onClick={undoRows} disabled={!rowsUndo.length} title="Undo (Ctrl+Z)"
                          className="flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                          <Undo2 className="h-3 w-3" />
                        </button>
                        <button onClick={redoRows} disabled={!rowsRedo.length} title="Redo (Ctrl+Y)"
                          className="flex items-center justify-center h-6 w-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                          <Redo2 className="h-3 w-3" />
                        </button>
                      </div>
                      <span className="text-[11px] text-muted-foreground font-mono">{rows.length} rows</span>
                    </div>

                    {/* Table */}
                    <div className="overflow-auto" style={{ maxHeight: "calc(100vh - 340px)" }}>
                      <table className="w-full border-collapse" style={{ fontSize: "12.5px" }}>
                        <thead>
                          <tr className="border-b border-border">
                            <th className="pl-3 pr-1 py-2 text-left w-7 bg-secondary sticky top-0 z-10" />
                            <th className="px-1 py-2 text-left font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary sticky top-0 z-10">Customer</th>
                            <th className="px-1 py-2 text-center font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary sticky top-0 z-10 w-12">Type</th>
                            <th className="px-1 py-2 text-left font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary sticky top-0 z-10 w-20">Mode</th>
                            <th className="px-1 py-2 text-right font-medium text-[11px] uppercase tracking-[.06em] text-muted-foreground bg-secondary sticky top-0 z-10 w-24">Amount</th>
                            <th className="pr-2 bg-secondary sticky top-0 z-10 w-14" />
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, i) => {
                            const prevDate = i > 0 ? rows[i - 1].collection_date : null;
                            const nextDate = i < rows.length - 1 ? rows[i + 1].collection_date : null;
                            const showDivider = i === 0 || row.collection_date !== prevDate;   // every run of one date gets its header, the first too
                            const showSummary = nextDate !== row.collection_date;
                            const dt = dateTotals[row.collection_date] ?? { total: 0, cash: 0, online: 0 };
                            return (
                              <React.Fragment key={row.uid}>
                                {showDivider && (
                                  <tr data-testid="date-group">
                                    <td colSpan={OCR_COLS} className={`px-3 pt-2.5 pb-1 bg-muted/30 ${i === 0 ? "" : "border-t-2 border-primary/20"}`}>
                                      {row.collection_date ? (
                                        <span className="text-[9.5px] font-semibold uppercase tracking-[.1em] text-muted-foreground/60">
                                          {fmtTxnDate(ddmmToYyyyMmDd(row.collection_date))}
                                        </span>
                                      ) : (
                                        <span className="text-[9.5px] font-semibold uppercase tracking-[.1em] text-red-500">
                                          No date - set it with the calendar button on the row
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                )}
                                <OcrTableRow
                                  row={row}
                                  index={i}
                                  onUpdate={updateRow}
                                  onDelete={deleteRow}
                                  fetchSuggestions={fetchCustomerSuggestions}
                                  fetchMappingSuggestions={fetchMappingSuggestions}
                                  onOpenMapping={openMapping}
                                  isActive={activeRowUid === row.uid}
                                  onHoverIn={() => setActiveRowUid(row.uid)}
                                  onHoverOut={() => setActiveRowUid(null)}
                                  upiArmed={upiTargetUid === row.uid}
                                  onArmUpi={armUpi}
                                  splitOpen={splitOpen.has(row.uid)}
                                  onToggleSplit={toggleSplit}
                                  dateOpen={dateEditUid === row.uid}
                                  dbName={row.customer_id != null ? custInfo[`${row.product_type}:${row.customer_id}`]?.name : null}
                                  balanceAfter={row.customer_id != null ? balanceAfterDay(row, rows, custInfo[`${row.product_type}:${row.customer_id}`]?.balance) : null}
                                  onToggleDate={toggleDateEditor}
                                />
                                {dateEditUid === row.uid && (
                                  <tr data-testid="date-edit-row">
                                    <td colSpan={OCR_COLS} className="px-3 pb-2 pt-0.5">
                                      <div className="sticky left-3 max-w-[22rem] flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5">
                                        <CalendarDays className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                                        <span className="text-[11px] text-muted-foreground">Date for this row</span>
                                        <input
                                          type="date"
                                          autoFocus
                                          aria-label="Row date"
                                          value={ddmmyyyyToInput(row.collection_date)}
                                          onChange={(e) => updateRow(row.uid, { collection_date: inputToDdmmyyyy(e.target.value) })}
                                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") closeDateEditor(); }}
                                          className={`text-[11.5px] font-mono bg-transparent rounded px-1.5 py-0.5 outline-0 focus:shadow-[0_0_0_2px_hsl(var(--foreground))] ${row.collection_date ? "" : "shadow-[0_0_0_1.5px_hsl(var(--neg))]"}`}
                                        />
                                        <button onClick={closeDateEditor}
                                          className="ml-auto text-[11px] font-medium text-muted-foreground hover:text-foreground">Done</button>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                                {canSplit(row) && splitOpen.has(row.uid) && (
                                  <tr data-testid="split-row">
                                    <td colSpan={OCR_COLS} className="px-3 pb-2 pt-0.5">
                                      <div className="sticky left-3 max-w-[22rem]">
                                        <IopSplitPanel row={row} check={splitChecks[row.uid]} onChange={(patch) => updateRow(row.uid, patch)} />
                                      </div>
                                    </td>
                                  </tr>
                                )}
                                {row.remember_offer && row.customer_id && (
                                  <tr>
                                    <td colSpan={OCR_COLS} className="px-3 pb-2 pt-0.5">
                                      {/* sticky + bounded width: stays inside the visible part of the table even when it scrolls sideways */}
                                      <div className="sticky left-3 max-w-[22rem]">
                                        <RememberBanner row={row} onRemember={handleRemember} onDismiss={dismissRemember} />
                                      </div>
                                    </td>
                                  </tr>
                                )}
                                {showSummary && (
                                  <tr className="bg-muted/20 border-b-2 border-primary/15">
                                    <td colSpan={2} className="pl-3 pr-1 py-1.5">
                                      <span className="inline-flex items-center gap-1.5 text-[10px] font-mono">
                                        <span className="text-muted-foreground/50 text-[9px] uppercase tracking-wide font-semibold">subtotal</span>
                                        <span className="font-semibold text-foreground/80">₹{dt.total.toLocaleString("en-IN")}</span>
                                      </span>
                                    </td>
                                    <td colSpan={3} className="px-2 py-1.5 text-right">
                                      <span className="inline-flex items-center gap-2 text-[10px] font-mono">
                                        <span className="text-muted-foreground/50">Cash <span className="text-foreground/70 font-semibold">₹{dt.cash.toLocaleString("en-IN")}</span></span>
                                        <span className="text-border/60">·</span>
                                        <span className="text-muted-foreground/50">GPay <span className="text-sky-600 dark:text-sky-400 font-semibold">₹{dt.online.toLocaleString("en-IN")}</span></span>
                                      </span>
                                    </td>
                                    <td />
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Table footer toolbar */}
                    <div className="flex items-center gap-2 px-4 py-2 bg-secondary border-t border-border">
                      {unassigned === 0 ? (
                        <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <CheckCircle className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          All customers assigned ·
                          <span className="font-mono text-foreground/70">
                            ₹{totalAmount.toLocaleString("en-IN")} total
                          </span>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-[11.5px] text-amber-600 dark:text-amber-400">
                          <AlertTriangle className="h-3 w-3" />
                          {unassigned} unassigned ·
                          <span className="font-mono text-foreground/70 text-[11.5px]">
                            ₹{totalAmount.toLocaleString("en-IN")} total
                          </span>
                        </span>
                      )}
                      <div className="flex-1" />
                      <button onClick={() => setShowAddModal(true)}
                        className="flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground transition-colors">
                        <Plus className="h-3 w-3" /> Add row
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ── UPI Reference column ── */}
          <div className="hidden xl:flex flex-col bg-secondary flex-shrink-0" style={{ width: 280 }}>
            {/* Ref header */}
            <div className="flex items-center justify-between px-4 border-b border-border flex-shrink-0" style={{ height: 48 }}>
              <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
                <Wifi className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                UPI Reference
              </h3>
              <div className="flex items-center gap-1">
                {allExtractedDates.length > 0 && (
                  <button
                    onClick={() => fetchUpiForDates(allExtractedDates, pageIndex)}
                    disabled={loadingUpi}
                    title="Refresh UPI"
                    className="flex items-center justify-center h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-40">
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingUpi ? "animate-spin" : ""}`} />
                  </button>
                )}
                <button onClick={() => setUpiExpanded((v) => !v)}
                  className="flex items-center justify-center h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${upiExpanded ? "rotate-180" : ""}`} />
                </button>
              </div>
            </div>

            {/* UPI date info */}
            {allExtractedDates.length > 0 && (
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-border/50">
                <span className="text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground/50">
                  {allExtractedDates.length === 1 ? allExtractedDates[0] : `${allExtractedDates[0]} + ${allExtractedDates.length - 1} more`}
                </span>
                <span className="text-[10px] font-mono text-muted-foreground/50">{upiTxns.length} txns</span>
              </div>
            )}

            {/* Search */}
            {upiTxns.length > 0 && (
              <div className="px-3 py-2 border-b border-border/50">
                <div className="flex items-center gap-2 bg-card border border-border rounded-lg px-2.5 py-1.5">
                  <Search className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                  <input
                    type="text"
                    value={upiSearch}
                    onChange={(e) => setUpiSearch(e.target.value)}
                    placeholder="Search sender or customer…"
                    className="flex-1 text-[11.5px] bg-transparent focus:outline-none font-mono placeholder:font-sans placeholder:text-muted-foreground/50"
                  />
                </div>
              </div>
            )}

            {/* Which customer the highlighted transactions are for */}
            {upiTargetBanner}

            {/* UPI list */}
            <div className="flex-1 overflow-y-auto min-h-0">
              {loadingUpi ? (
                <div className="flex items-center justify-center py-8 gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /><span className="text-xs">Loading…</span>
                </div>
              ) : !hasSession || (!loadingUpi && allExtractedDates.length === 0) ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground/40 py-10">
                  <Wifi className="h-8 w-8 opacity-30" />
                  <p className="text-xs text-center px-4">UPI transactions appear here after extraction</p>
                </div>
              ) : filteredUpi.length === 0 ? (
                <p className="text-center text-xs text-muted-foreground/40 py-8 px-4">
                  {upiSearch ? "No matches" : `No UPI credits for ${allExtractedDates.length > 1 ? "these dates" : extractedDate}`}
                </p>
              ) : (
                <div>
                  {upiGroupDates.map((date) => (
                    <React.Fragment key={date}>
                      {/* Date separator */}
                      <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-1 bg-secondary/95 border-b border-border/40 backdrop-blur-sm">
                        <span className="text-[9.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground/60">
                          {fmtTxnDate(date)}
                        </span>
                        <span className="text-[9.5px] font-mono text-muted-foreground/40">{upiByDate[date].length}</span>
                      </div>
                      {upiByDate[date].map((txn) => (
                        <UpiTxnItem key={txn.id} {...upiItemProps(txn, "desktop")} />
                      ))}
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            {/* No-UPI skip card */}
            {hasSession && !loadingUpi && allExtractedDates.length > 0 && upiTxns.length === 0 && rows.length > 0 && wfStep !== null && wfStep <= 4 && (
              <div className="p-3 border-t border-border bg-background flex-shrink-0">
                <p className="text-[11px] text-muted-foreground mb-2">
                  No UPI credits for {allExtractedDates.length > 1 ? "these dates" : extractedDate}.
                </p>
                <button
                  data-testid="sync-gmail"
                  onClick={syncGmailNow}
                  disabled={syncingGmail}
                  className="mb-1.5 w-full py-1.5 rounded-lg border border-border bg-card text-[11.5px] font-medium text-foreground hover:bg-muted/60 disabled:opacity-60 transition-colors"
                >
                  {syncingGmail ? "Syncing…" : "Sync Gmail now"}
                </button>
                <button
                  onClick={continueFromUpi}
                  className="w-full py-1.5 rounded-lg bg-foreground text-background text-[11.5px] font-semibold hover:bg-foreground/85 transition-colors"
                >
                  Skip to Expenses →
                </button>
              </div>
            )}

            {/* Suggested action card (when there are unmapped txns) */}
            {hasSession && upiTxns.length > 0 && !loadingUpi && (
              <div className="p-3 border-t border-border bg-background flex-shrink-0">
                <div className="flex items-center gap-1.5 mb-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground/60">Summary</span>
                </div>
                <div className="text-[11.5px] text-muted-foreground leading-relaxed mb-2">
                  <span className="font-mono text-foreground font-semibold">{upiTxns.filter(t => t.mapped_customer_id != null).length}</span> of{" "}
                  <span className="font-mono text-foreground">{upiTxns.length}</span> UPI credits matched to customers.
                  Total <span className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                    ₹{upiTxns.reduce((s, t) => s + Number(t.amount), 0).toLocaleString("en-IN")}
                  </span>
                </div>
                {upiContinueButton}
              </div>
            )}
          </div>
        </div>

        {/* ── Bottom dock ── */}
        <div className="flex items-center gap-4 px-4 border-t border-border bg-secondary flex-shrink-0 font-mono"
          style={{ height: 32, fontSize: "11.5px", color: "hsl(var(--muted-foreground))" }}>
          {hasSession ? (
            <>
              <span><span style={{ color: "hsl(var(--foreground)/0.7)", fontWeight: 500 }}>{fileName}</span></span>
              <span style={{ width: 1, height: 14, background: "hsl(var(--border))", display: "inline-block" }} />
              <span>{formatBytes(fileSize)}</span>
              <span style={{ width: 1, height: 14, background: "hsl(var(--border))", display: "inline-block" }} />
              <span>{totalPages} pages</span>
              <div style={{ flex: 1 }} />
              {activeRowUid && (() => {
                const r = rows.find((x) => x.uid === activeRowUid);
                return r ? (
                  <span>
                    row · <span style={{ color: "hsl(var(--foreground)/0.7)", fontWeight: 500 }}>{r.customer_name || "—"}</span> · conf{" "}
                    <span style={{ color: "hsl(var(--foreground)/0.7)", fontWeight: 500 }}>{Math.round(r.confidence_score * 100)}%</span>
                  </span>
                ) : null;
              })()}
              {!activeRowUid && <span>Hover a row to see details</span>}
              <span style={{ width: 1, height: 14, background: "hsl(var(--border))", display: "inline-block" }} />
              <TrainingDataToggle checked={trainingOn} onCheckedChange={setTrainingOn} className="font-sans" />
              <span style={{ width: 1, height: 14, background: "hsl(var(--border))", display: "inline-block" }} />
              <span>p.{pageIndex + 1}</span>
            </>
          ) : (
            <span>Upload a PDF or image to begin · Powered by Gemini</span>
          )}
        </div>
      </div>

      {cropFile && (
        <ImageCropModal
          file={cropFile}
          onCrop={(croppedFile) => { setCropFile(null); processFile(croppedFile); }}
          onCancel={() => setCropFile(null)}
        />
      )}
      <AddRowModal open={showAddModal} defaultDate={extractedDate ?? todayStr}
        onClose={() => setShowAddModal(false)} onAdd={addManualRow} fetchSuggestions={fetchCustomerSuggestions} />
      {mappingModalEl}
      {remapModalEl}
      {unlinkModalEl}
      {showDateConfirm && pendingExtracted.length > 0 && (
        <DateConfirmModal pendingRows={pendingExtracted}
          onConfirm={handleDateConfirmed} onCancel={() => { setShowDateConfirm(false); setPendingExtracted([]); }} />
      )}
      {wfStep === 5 && allExtractedDates.length > 0 && (
        <ExpenseStepPanel
          dates={allExtractedDates}
          isMobile={isMobile}
          onDone={() => wfComplete(5, 6)}
          onSkip={() => wfSkipStep(5, 6)}
          onSkipAll={() => wfSkipAll(5)}
        />
      )}
      {wfStep === 6 && allExtractedDates.length > 0 && (
        <ExtraMoneyStepPanel
          dates={allExtractedDates}
          isMobile={isMobile}
          onDone={() => wfComplete(6, 7)}
          onSkip={() => wfSkipStep(6, 7)}
          onSkipAll={() => wfSkipAll(6)}
        />
      )}
      {wfStep === 7 && (
        <CustomerStepOverlay
          onDone={() => wfComplete(7, 8)}
          onSkip={() => wfSkipStep(7, 8)}
          onSkipAll={() => wfSkipAll(7)}
          snippets={snippets}
          onRemoveSnippet={(id) => setSnippets((s) => s.filter((x) => x.id !== id))}
        />
      )}
      {wfStep === 8 && (
        <FinalSummaryModal
          rows={rows}
          totalAmount={totalAmount}
          assignedCount={assignedCount}
          unassigned={unassigned}
          submitting={submitting}
          trainingOn={trainingOn}
          onTrainingChange={setTrainingOn}
          onSubmit={handleSubmit}
          onClose={() => wfSkipStep(8, null)}
        />
      )}
    </>
  );
}
