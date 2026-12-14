import { useState, useRef, useEffect, useCallback } from "react";
import { useSessionState } from "@/hooks/useSessionState";
import { useIsMobile } from "@/hooks/useBreakpoint";
import {
  Search, Plus, Pencil, Trash2, ChevronLeft, ChevronRight,
  ChevronUp, ChevronDown, Info, Filter, AlertTriangle, Share2, Copy,
  Undo2, Redo2,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { DatePicker } from "@/components/ui/DatePicker";
import {
  useCustomers, useCreateCustomer, useUpdateCustomer, useDeleteCustomer,
} from "@/hooks/useCustomers";
import { customersApi, nameMappingsApi, transactionsApi, upiApi } from "@/services/api";
import { Switch } from "@/components/ui/Switch";
import { CopyKindModal } from "@/components/customers/CopyKindModal";
import { runningTotals } from "@/utils/runningBalance";
import { CloseOldAccountModal } from "@/components/customers/CloseOldAccountModal";
import { newCarryRun, runCarry, undoCarry, type CarryOptions, type CarryRun, type CustomerSaveOptions } from "@/utils/customerCarry";
import toast from "react-hot-toast";
import { formatCurrency } from "@/utils";
import type { ProductType, EdiCustomer, IopCustomer, EdiTransaction, IopTransaction } from "@/types";

export const PAGE_SIZE = 20;
export type SortDir = "asc" | "desc";

type HistoryEntry =
  // carry: what the new account inherited from the old one (UPI ids, alias / misread names, closing the old account), so Undo / Redo can reverse / repeat it
  | { type: "create"; formData: object; customerId: number; product: ProductType; carry?: CarryRun }
  | { type: "update"; id: number; before: object; after: object; product: ProductType }
  | { type: "delete"; customer: EdiCustomer | IopCustomer; resequence: boolean; product: ProductType };

export function deriveMonth(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export default function CustomersPage() {
  const [product, setProduct] = useSessionState<ProductType>("customers.product", "edi");
  const [search, setSearch] = useSessionState("customers.search", "");
  const [page, setPage] = useSessionState("customers.page", 0);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<EdiCustomer | IopCustomer | null>(null);
  const [duplicateSource, setDuplicateSource] = useState<EdiCustomer | IopCustomer | null>(null);
  const [closeOldOnSave, setCloseOldOnSave] = useState(false);                          // the user chose to close the old (open) account when the copy is saved
  const [askClose, setAskClose] = useState<EdiCustomer | IopCustomer | null>(null);     // "Close the old account?" is open for this customer
  const [askKind, setAskKind] = useState<EdiCustomer | IopCustomer | null>(null);       // "Shallow or deep copy?" is open for this customer
  const [deepCopy, setDeepCopy] = useState(false);                                      // the copy being made also copies the transactions
  const [sortBy, setSortBy] = useSessionState("customers.sortBy", "customer_id");
  const [sortDir, setSortDir] = useSessionState<SortDir>("customers.sortDir", "asc");
  const [balanceFilter, setBalanceFilter] = useSessionState("customers.balanceFilter", false);
  const [detailCustomer, setDetailCustomer] = useState<EdiCustomer | IopCustomer | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: number; name: string; customer: EdiCustomer | IopCustomer } | null>(null);
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
  const qc = useQueryClient();

  const { data, isLoading } = useCustomers(product, {
    skip: page * PAGE_SIZE,
    limit: PAGE_SIZE,
    search,
    sort_by: sortBy,
    sort_dir: sortDir,
    active_only: balanceFilter,
  });

  const createMutation = useCreateCustomer(product);
  const updateMutation = useUpdateCustomer(product);
  const deleteMutation = useDeleteCustomer(product);

  const customers = (data?.data ?? []) as (EdiCustomer | IopCustomer)[];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  const isMobile = useIsMobile();

  const handleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(col); setSortDir("asc"); }
    setPage(0);
  };

  const SortIcon = ({ col }: { col: string }) => {
    if (sortBy !== col) return <ChevronDown className="h-3 w-3 opacity-30" />;
    return sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />;
  };

  const handleEdit = (c: EdiCustomer | IopCustomer) => { setEditing(c); setDuplicateSource(null); setCloseOldOnSave(false); setDeepCopy(false); setShowForm(true); };
  const openCopy = (c: EdiCustomer | IopCustomer, closeOld: boolean) => {
    setEditing(null); setDuplicateSource(c); setCloseOldOnSave(closeOld); setAskClose(null); setShowForm(true);
  };
  // Copy first asks shallow (details only) or deep (details + transactions); then a closed account is copied straight away, and one
  // that is still open first asks whether to close it (a re-loan closes the old account)
  const handleDuplicate = (c: EdiCustomer | IopCustomer) => setAskKind(c);
  const chooseKind = (deep: boolean) => {
    const c = askKind;
    if (!c) return;
    setDeepCopy(deep); setAskKind(null);
    if (c.is_closed) openCopy(c, false); else setAskClose(c);
  };
  const handleDeleteClick = (id: number, name: string) => {
    const customer = customers.find((c) => c.customer_id === id);
    if (!customer) return;
    setConfirmDelete({ id, name, customer });
  };
  const handleDeleteConfirm = (resequence: boolean) => {
    if (!confirmDelete) return;
    setUndoStack((prev) => [...prev.slice(-2), { type: "delete", customer: confirmDelete.customer, resequence, product }]);
    setRedoStack([]);
    deleteMutation.mutate({ id: confirmDelete.id, resequence });
    setConfirmDelete(null);
  };
  const handleSave = (formData: object, options?: CustomerSaveOptions) => {
    const customerId = Number((formData as Record<string, string>).customer_id);
    const carry = options?.carry ? newCarryRun(options.carry) : undefined;
    if (editing) {
      const id = (editing as EdiCustomer).customer_id;
      setUndoStack((prev) => [...prev.slice(-2), { type: "update", id, before: { ...editing }, after: formData, product }]);
    } else {
      setUndoStack((prev) => [...prev.slice(-2), { type: "create", formData, customerId, product, carry }]);
    }
    setRedoStack([]);
    if (editing) updateMutation.mutate({ id: (editing as EdiCustomer).customer_id, data: formData });
    else {
      createMutation.mutate(formData, {
        // re-loan: once the new account exists, the old one is closed and its UPI ids / names follow it
        onSuccess: async () => {
          if (!carry) return;
          await runCarry(product, customerId, carry);
          qc.invalidateQueries({ queryKey: ["customers", product] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
        },
      });
    }
    setShowForm(false);
    setEditing(null);
    setDuplicateSource(null);
    setCloseOldOnSave(false);
    setDeepCopy(false);
  };

  const handleUndo = async () => {
    if (undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-2), entry]);
    try {
      if (entry.type === "create") {
        // the names and UPI ids go back to the old account and it is reopened first — deleting the new one would leave them pointing at nothing
        const fn = entry.product === "edi" ? customersApi.deleteEdi : customersApi.deleteIop;
        await undoCarry(entry.product, entry.customerId, entry.carry, () => fn(entry.customerId, false));
      } else if (entry.type === "update") {
        const fn = entry.product === "edi" ? customersApi.updateEdi : customersApi.updateIop;
        await fn(entry.id, entry.before);
      } else if (entry.type === "delete") {
        if (entry.resequence) { toast.error("Cannot undo a re-sequenced delete"); setRedoStack((prev) => prev.slice(0, -1)); return; }
        const fn = entry.product === "edi" ? customersApi.createEdi : customersApi.createIop;
        await fn(entry.customer);
      }
      qc.invalidateQueries({ queryKey: ["customers", entry.product] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success("Undone");
    } catch { toast.error("Undo failed"); }
  };

  const handleRedo = async () => {
    if (redoStack.length === 0) return;
    const entry = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-2), entry]);
    try {
      if (entry.type === "create") {
        const fn = entry.product === "edi" ? customersApi.createEdi : customersApi.createIop;
        await fn(entry.formData);
        if (entry.carry) await runCarry(entry.product, entry.customerId, entry.carry);                  // and the old account closes / its UPI ids and names follow again
      } else if (entry.type === "update") {
        const fn = entry.product === "edi" ? customersApi.updateEdi : customersApi.updateIop;
        await fn(entry.id, entry.after);
      } else if (entry.type === "delete") {
        const fn = entry.product === "edi" ? customersApi.deleteEdi : customersApi.deleteIop;
        await fn(entry.customer.customer_id, false);
      }
      qc.invalidateQueries({ queryKey: ["customers", entry.product] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success("Redone");
    } catch { toast.error("Redo failed"); }
  };

  return (
    <div className="space-y-4">
      {/* Page header */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-foreground">Customers</h1>
          <p className="text-xs sm:text-sm text-muted-foreground">{total} total</p>
        </div>
        <div className="flex items-center gap-1.5">
          {/* Undo/Redo — icon-only on mobile */}
          <button
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo"
            className="relative flex items-center justify-center h-9 w-9 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Undo2 className="h-4 w-4" />
            {undoStack.length > 0 && (
              <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-foreground text-[9px] text-background flex items-center justify-center font-bold">
                {undoStack.length}
              </span>
            )}
          </button>
          <button
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo"
            className="relative flex items-center justify-center h-9 w-9 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Redo2 className="h-4 w-4" />
            {redoStack.length > 0 && (
              <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-foreground text-[9px] text-background flex items-center justify-center font-bold">
                {redoStack.length}
              </span>
            )}
          </button>
          <Button onClick={() => { setEditing(null); setShowForm(true); }} size={isMobile ? "sm" : "default"}>
            <Plus className="h-4 w-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Add Customer</span>
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-border overflow-hidden">
            {(["edi", "iop"] as ProductType[]).map((p) => (
              <button
                key={p}
                onClick={() => { setProduct(p); setPage(0); setBalanceFilter(false); }}
                className={`px-4 py-2 text-sm font-medium transition-colors ${
                  product === p ? "bg-foreground text-background" : "bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {p.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            onClick={() => { setBalanceFilter((f) => !f); setPage(0); }}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
              balanceFilter
                ? "bg-foreground text-background border-foreground"
                : "bg-card text-muted-foreground border-border hover:text-foreground"
            }`}
          >
            <Filter className="h-4 w-4" />
            <span className="hidden sm:inline">Active Only</span>
          </button>
        </div>
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9 w-full"
            placeholder="Search by name..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
          />
        </div>
      </div>

      {/* Content: cards on mobile, table on desktop */}
      <div className="glass-card overflow-hidden p-0">
        {isMobile ? (
          /* ── Mobile card list ── */
          <div>
            {isLoading ? (
              [...Array(5)].map((_, i) => (
                <div key={i} className="px-4 py-3 border-b border-border/50">
                  <div className="space-y-2">
                    <div className="h-4 bg-secondary rounded animate-pulse w-2/3" />
                    <div className="h-3 bg-secondary rounded animate-pulse w-1/2" />
                    <div className="h-3 bg-secondary rounded animate-pulse w-3/4" />
                  </div>
                </div>
              ))
            ) : customers.length === 0 ? (
              <div className="px-4 py-12 text-center text-muted-foreground text-sm">
                No customers found
              </div>
            ) : (
              customers.map((c) => (
                <CustomerCardMobile
                  key={c.customer_id}
                  customer={c}
                  product={product}
                  onNameClick={() => setDetailCustomer(c)}
                  onEdit={() => handleEdit(c)}
                  onDuplicate={() => handleDuplicate(c)}
                  onDelete={() => handleDeleteClick(c.customer_id, c.customer_name ?? `#${c.customer_id}`)}
                />
              ))
            )}
          </div>
        ) : (
          /* ── Desktop table ── */
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none" onClick={() => handleSort("customer_id")}>
                    <span className="flex items-center gap-1">ID <SortIcon col="customer_id" /></span>
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none" onClick={() => handleSort("customer_name")}>
                    <span className="flex items-center gap-1">Name <SortIcon col="customer_name" /></span>
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Tamil Name</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Contact</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Loan Amount</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">
                    Outstanding
                  </th>
                  {product === "iop" && <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Frequency</th>}
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground cursor-pointer hover:text-foreground select-none" onClick={() => handleSort("loan_start_date")}>
                    <span className="flex items-center gap-1">Start Date <SortIcon col="loan_start_date" /></span>
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  [...Array(5)].map((_, i) => (
                    <tr key={i} className="border-b border-border/50">
                      {[...Array(product === "iop" ? 9 : 8)].map((_, j) => (
                        <td key={j} className="px-4 py-3"><div className="h-4 bg-secondary rounded animate-pulse" /></td>
                      ))}
                    </tr>
                  ))
                ) : customers.length === 0 ? (
                  <tr><td colSpan={product === "iop" ? 9 : 8} className="px-4 py-12 text-center text-muted-foreground">No customers found</td></tr>
                ) : (
                  customers.map((c) => (
                    <CustomerRow
                      key={c.customer_id}
                      customer={c}
                      product={product}
                      onNameClick={() => setDetailCustomer(c)}
                      onEdit={() => handleEdit(c)}
                      onDuplicate={() => handleDuplicate(c)}
                      onDelete={() => handleDeleteClick(c.customer_id, c.customer_name ?? `#${c.customer_id}`)}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border">
            <span className="text-xs text-muted-foreground">
              Page {page + 1} of {totalPages} ({total} records)
            </span>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>

      <CustomerFormModal
        open={showForm}
        onClose={() => { setShowForm(false); setEditing(null); setDuplicateSource(null); setCloseOldOnSave(false); setDeepCopy(false); }}
        product={product}
        initial={editing}
        duplicateFrom={duplicateSource}
        closeOldOnSave={closeOldOnSave}
        deepCopy={deepCopy}
        onSave={handleSave}
      />
      <CopyKindModal
        customer={askKind}
        onShallow={() => chooseKind(false)}
        onDeep={() => chooseKind(true)}
        onCancel={() => setAskKind(null)}
      />
      <CloseOldAccountModal
        customer={askClose}
        onYes={() => askClose && openCopy(askClose, true)}
        onNo={() => askClose && openCopy(askClose, false)}
        onCancel={() => setAskClose(null)}
      />

      {detailCustomer && (
        <CustomerDetailModal
          customer={detailCustomer}
          product={product}
          onClose={() => setDetailCustomer(null)}
        />
      )}

      {confirmDelete && (
        <DeleteConfirmModal
          name={confirmDelete.name}
          onSimpleDelete={() => handleDeleteConfirm(false)}
          onResequenceDelete={() => handleDeleteConfirm(true)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

// ── Mobile Card ───────────────────────────────────────────────────────────────
export function CustomerCardMobile({ customer: c, product, onNameClick, onEdit, onDuplicate, onDelete }: {
  customer: EdiCustomer | IopCustomer;
  product: ProductType;
  onNameClick: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const ediC = c as EdiCustomer;
  const balanceValue = product === "edi"
    ? (ediC.outstanding_balance ? formatCurrency(Number(ediC.outstanding_balance)) : "—")
    : null;

  return (
    <div className="px-4 py-3 border-b border-border/50 active:bg-secondary/30 transition-colors">
      {/* Name + ID row */}
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="min-w-0">
          <button
            onClick={onNameClick}
            className="font-semibold text-sm text-foreground hover:text-muted-foreground transition-colors text-left leading-tight"
          >
            {c.customer_name ?? "—"}
          </button>
          {c.tamil_name && (
            <p className="text-xs text-muted-foreground leading-tight mt-0.5">{c.tamil_name}</p>
          )}
        </div>
        <span className="text-[10px] font-medium text-muted-foreground bg-secondary px-2 py-0.5 rounded-full flex-shrink-0">
          #{c.customer_id}
        </span>
      </div>

      {/* Details grid */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground mb-2.5">
        {c.contact_number && <span>📞 {c.contact_number}</span>}
        <span>{c.loan_start_date ?? "—"}</span>
        <span>Loan: {c.loan_amount ? formatCurrency(Number(c.loan_amount)) : "—"}</span>
        {balanceValue !== null && <span>Bal: {balanceValue}</span>}
        {product === "iop" && <span data-testid="card-frequency">{frequencyLabel((c as IopCustomer).interest_payment_frequency)}</span>}
      </div>

      {/* Action buttons */}
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onDuplicate} className="h-8 px-2.5 text-xs">
          <Copy className="h-3.5 w-3.5 mr-1" /> Copy
        </Button>
        <Button variant="ghost" size="sm" onClick={onEdit} className="h-8 px-2.5 text-xs">
          <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
        </Button>
        <Button variant="destructive" size="icon" onClick={onDelete} className="h-8 w-8">
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

// ── Row ───────────────────────────────────────────────────────────────────────
/** IOP `interest_payment_frequency` is the number of DAYS between interest collections. */
export function frequencyLabel(days: number | null | undefined): string {
  const n = Number(days);
  if (!n || n <= 0) return "—";
  if (n === 1) return "Daily";
  if (n === 7) return "Weekly";
  if (n === 30) return "Monthly";
  return `Every ${n} days`;
}

export function CustomerRow({ customer: c, product, onNameClick, onEdit, onDuplicate, onDelete }: {
  customer: EdiCustomer | IopCustomer;
  product: ProductType;
  onNameClick: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setPopoverOpen(false);
    };
    if (popoverOpen) document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [popoverOpen]);

  const ediC = c as EdiCustomer;
  const iopC = c as IopCustomer;

  return (
    <tr className="border-b border-border/50 hover:bg-secondary/30 transition-colors">
      <td className="px-4 py-3 text-muted-foreground">{c.customer_id}</td>
      <td className="px-4 py-3">
        <button onClick={onNameClick} className="font-medium text-foreground hover:text-muted-foreground transition-colors text-left">
          {c.customer_name ?? "—"}
        </button>
      </td>
      <td className="px-4 py-3 text-muted-foreground">{c.tamil_name || "—"}</td>
      <td className="px-4 py-3 text-muted-foreground">{c.contact_number ?? "—"}</td>
      <td className="px-4 py-3">{c.loan_amount ? formatCurrency(Number(c.loan_amount)) : "—"}</td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-1.5">
          <span>
            {product === "edi"
              ? (ediC.outstanding_balance ? formatCurrency(Number(ediC.outstanding_balance)) : "—")
              : (iopC.outstanding_balance ? formatCurrency(Number(iopC.outstanding_balance)) : "—")}
          </span>
          {c.is_closed && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-secondary text-muted-foreground">
              Closed
            </span>
          )}
        </div>
      </td>
      {product === "iop" && <td data-testid="cell-frequency" className="px-4 py-3 text-muted-foreground whitespace-nowrap">{frequencyLabel(iopC.interest_payment_frequency)}</td>}
      <td className="px-4 py-3 text-muted-foreground">{c.loan_start_date ?? "—"}</td>
      <td className="px-4 py-3">
        <div className="flex justify-end gap-1 items-center">
          <div className="relative" ref={popoverRef}>
            <button
              className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              onClick={() => setPopoverOpen((v) => !v)}
              title="Address & Aadhaar"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
            {popoverOpen && (
              <div className="absolute right-0 top-8 z-50 w-64 rounded-xl border border-border bg-card shadow-xl p-4 text-xs space-y-2">
                <div>
                  <span className="text-muted-foreground font-medium block mb-0.5">Address</span>
                  <span className="text-foreground">{c.customer_address || "—"}</span>
                </div>
                <div>
                  <span className="text-muted-foreground font-medium block mb-0.5">Aadhaar</span>
                  <span className="text-foreground">{c.proof_aadhaar || "—"}</span>
                </div>
              </div>
            )}
          </div>
          <Button variant="ghost" size="icon" onClick={onDuplicate} title="Duplicate customer"><Copy className="h-3.5 w-3.5" /></Button>
          <Button variant="ghost" size="icon" onClick={onEdit}><Pencil className="h-3.5 w-3.5" /></Button>
          <Button variant="destructive" size="icon" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      </td>
    </tr>
  );
}

// ── Customer Detail Modal ─────────────────────────────────────────────────────
export function CustomerDetailModal({ customer, product, onClose }: {
  customer: EdiCustomer | IopCustomer;
  product: ProductType;
  onClose: () => void;
}) {
  const [txnFilter, setTxnFilter] = useState<"all" | "paid">("all");
  const [sharing, setSharing] = useState(false);
  const [pdfLang, setPdfLang] = useState<"ta" | "en">("ta");

  const { data: _txnsRaw, isLoading } = useQuery({
    queryKey: ["customer-txns", product, customer.customer_id],
    queryFn: async () => {
      const fn = product === "edi" ? customersApi.ediTransactions : customersApi.iopTransactions;
      const res = await fn(customer.customer_id);
      return res.data as (EdiTransaction | IopTransaction)[];
    },
  });
  const txns = Array.isArray(_txnsRaw) ? _txnsRaw : [];
  const filteredTxns = txnFilter === "paid" ? txns.filter((t) => t.payment_status === "PAID") : txns;

  // ── select rows -> Delete selected (removes them from the customer's transactions / the collection details) ──
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [principalTakenBack, setPrincipalTakenBack] = useState(0);           // IOP: the deleted rows' principal is no longer paid
  const lastClicked = useRef<number | null>(null);
  useEffect(() => { setSelected(new Set()); setConfirming(false); lastClicked.current = null; }, [txnFilter]);

  const selectedTxns = filteredTxns.filter((t) => selected.has(t.transaction_id));
  const selectedTotal = selectedTxns.reduce((s, t) => s + Number(t.amount), 0);
  const allSelected = filteredTxns.length > 0 && selectedTxns.length === filteredTxns.length;

  const toggleRow = (id: number, index: number, shift: boolean) => {
    setConfirming(false);
    const last = lastClicked.current;                                         // read now: the updater below runs later, after this is overwritten
    setSelected((prev) => {
      const next = new Set(prev);
      const turnOn = !prev.has(id);
      if (shift && last !== null) {                                           // Shift + click: everything between the last click and this one
        const [a, b] = [Math.min(last, index), Math.max(last, index)];
        filteredTxns.slice(a, b + 1).forEach((t) => (turnOn ? next.add(t.transaction_id) : next.delete(t.transaction_id)));
      } else if (turnOn) next.add(id); else next.delete(id);
      return next;
    });
    lastClicked.current = index;
  };
  const toggleAll = () => { setConfirming(false); setSelected(allSelected ? new Set() : new Set(filteredTxns.map((t) => t.transaction_id))); };

  const bulkDelete = useMutation({
    mutationFn: (ids: number[]) =>
      (product === "edi" ? transactionsApi.bulkDeleteEdi : transactionsApi.bulkDeleteIop)(customer.customer_id, ids),
    onSuccess: (res, ids) => {
      const taken = product === "iop"
        ? txns.filter((t) => ids.includes(t.transaction_id)).reduce((s, t) => s + Number((t as IopTransaction).principal_amount ?? 0), 0)
        : 0;
      setPrincipalTakenBack((v) => v + taken);
      qc.invalidateQueries({ queryKey: ["customer-txns", product, customer.customer_id] });
      qc.invalidateQueries({ queryKey: ["customers", product] });
      qc.invalidateQueries({ queryKey: ["transactions", product] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      const n = res?.data?.deleted ?? ids.length;
      toast.success(`${n} transaction${n !== 1 ? "s" : ""} deleted`);
      setSelected(new Set());
      setConfirming(false);
      lastClicked.current = null;
    },
    onError: (err: any) => {
      const detail = err?.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Failed to delete the transactions");
      setConfirming(false);
    },
  });

  const totalPaid = txns.filter((t) => t.payment_status === "PAID").reduce((s, t) => s + Number(t.amount), 0);
  const loanAmount = Number(customer.loan_amount || 0);
  // EDI outstanding = loan_amount minus total paid (computed from actual txns)
  const ediOutstanding = loanAmount - totalPaid;

  const fmtDate = (d?: string) => {
    if (!d) return "—";
    const [y, m, day] = d.split("-");
    return `${day}-${m}-${y}`;
  };
  const fmtAmt = (n: number) => `₹${n.toLocaleString("en-IN")}`;

  const englishName = customer.customer_name ?? "Customer";
  const tamilName = customer.tamil_name;
  const hasTamil = Boolean(tamilName);

  const modalTitle = hasTamil
    ? `#${customer.customer_id} — ${tamilName}`
    : `#${customer.customer_id} — ${englishName}`;
  const subTitle = hasTamil ? englishName : undefined;

  const iopC2 = customer as IopCustomer;
  const iopOutstanding = Number(iopC2.outstanding_balance ?? 0) + principalTakenBack;

  // as of each transaction: the total paid so far and the balance left (oldest first; see utils/runningBalance)
  const running = runningTotals(txns, product, { loanAmount, outstandingNow: product === "edi" ? ediOutstanding : iopOutstanding });

  const statsCards = [
    { label: "Loan Start",   value: fmtDate(customer.loan_start_date) },
    { label: "Loan Amount",  value: fmtAmt(loanAmount) },
    { label: "Total Paid",   value: fmtAmt(totalPaid) },
    { label: "Outstanding",  value: fmtAmt(product === "edi" ? ediOutstanding : iopOutstanding) },
  ];

  const handleShare = async () => {
    setSharing(true);
    try {
      const res = await fetch(
        `/api/customers/${product}/${customer.customer_id}/export.pdf?lang=${pdfLang}&filter=${txnFilter}`,
        { credentials: "include" },
      );
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const body = await res.json();
          detail = body.detail ?? JSON.stringify(body);
        } catch {
          detail = await res.text().catch(() => `HTTP ${res.status}`);
        }
        alert(`PDF export failed:\n\n${detail}`);
        throw new Error(detail);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = (englishName || "customer").replace(/\s+/g, "_");
      a.download = `${safeName}_transactions.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success("PDF downloaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setSharing(false);
    }
  };

  return (
    <>
      <Modal open onClose={onClose} title={modalTitle} className="max-w-3xl">
        <div className="space-y-4">
          {subTitle && <p className="text-sm text-muted-foreground -mt-1">{subTitle}</p>}

          {/* Stats */}
          <div className={`grid gap-3 ${statsCards.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
            {statsCards.map(({ label, value }) => (
              <div key={label} className="rounded-lg bg-secondary p-3">
                <p className="text-xs text-muted-foreground mb-0.5">{label}</p>
                <p className="text-sm font-semibold text-foreground">{value}</p>
              </div>
            ))}
          </div>

          {/* Controls row */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex rounded-lg border border-border overflow-hidden">
              {(["all", "paid"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setTxnFilter(f)}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    txnFilter === f ? "bg-foreground text-background" : "bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {f === "all" ? "All" : "Paid Only"}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {/* Language selector — only shown when customer has a Tamil name */}
              {hasTamil && (
                <div className="flex rounded-lg border border-border overflow-hidden" title="PDF language">
                  {(["ta", "en"] as const).map((lang) => (
                    <button
                      key={lang}
                      onClick={() => setPdfLang(lang)}
                      className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                        pdfLang === lang ? "bg-foreground text-background" : "bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {lang === "ta" ? "தமிழ்" : "EN"}
                    </button>
                  ))}
                </div>
              )}
              <button
                onClick={handleShare}
                disabled={sharing || isLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-positive-tint text-positive-ink text-xs font-medium hover:bg-positive-line/60 disabled:opacity-50 transition-colors"
              >
                <Share2 className="h-3.5 w-3.5" />
                {sharing ? "Exporting…" : "Export PDF"}
              </button>
            </div>
          </div>

          {/* Selected rows: delete them */}
          {selectedTxns.length > 0 && (
            <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2" data-testid="txn-selection-bar">
              <p className="text-xs text-foreground" data-testid="txn-selected-count">
                <span className="font-semibold">{selectedTxns.length} selected</span>
                <span className="text-muted-foreground"> · {fmtAmt(selectedTotal)}</span>
              </p>
              {confirming ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-destructive font-medium">
                    Delete {selectedTxns.length} transaction{selectedTxns.length !== 1 ? "s" : ""} for good?{product === "iop" ? " Their principal is taken back." : ""}
                  </span>
                  <button type="button" data-testid="txn-delete-cancel" onClick={() => setConfirming(false)} disabled={bulkDelete.isPending}
                    className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50">
                    Cancel
                  </button>
                  <button type="button" data-testid="txn-delete-confirm" onClick={() => bulkDelete.mutate(selectedTxns.map((t) => t.transaction_id))} disabled={bulkDelete.isPending}
                    className="px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-60">
                    {bulkDelete.isPending ? "Deleting…" : "Yes, delete"}
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setSelected(new Set())}
                    className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-muted-foreground hover:text-foreground transition-colors">
                    Clear
                  </button>
                  <button type="button" data-testid="txn-delete-selected" onClick={() => setConfirming(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-semibold hover:opacity-90 transition-opacity">
                    <Trash2 className="h-3.5 w-3.5" /> Delete selected
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Transaction table */}
          <div className="rounded-lg border border-border overflow-hidden max-h-72 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card">
                <tr className="border-b border-border">
                  <th className="pl-4 pr-1 py-2.5 w-8">
                    <input type="checkbox" data-testid="txn-select-all" aria-label="Select all transactions" checked={allSelected} onChange={toggleAll}
                      disabled={isLoading || filteredTxns.length === 0} className="h-3.5 w-3.5 cursor-pointer accent-foreground" />
                  </th>
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Date</th>
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Amount</th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground" title="Total paid up to this transaction">Total Paid</th>
                  <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground" title="Still to pay after this transaction">Balance</th>
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Mode</th>
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">Status</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  [...Array(4)].map((_, i) => (
                    <tr key={i} className="border-b border-border/50">
                      {[...Array(7)].map((_, j) => (
                        <td key={j} className="px-4 py-3"><div className="h-4 bg-secondary rounded animate-pulse" /></td>
                      ))}
                    </tr>
                  ))
                ) : filteredTxns.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground text-xs">No transactions found</td></tr>
                ) : (
                  filteredTxns.map((t, i) => (
                    <tr key={t.transaction_id} data-testid="txn-row" className={`border-b border-border/50 hover:bg-secondary/30 ${selected.has(t.transaction_id) ? "bg-destructive/5" : ""}`}>
                      <td className="pl-4 pr-1 py-2.5 w-8">
                        <input type="checkbox" data-testid={`txn-select-${t.transaction_id}`} aria-label={`Select transaction ${fmtDate(t.collection_date)}`}
                          checked={selected.has(t.transaction_id)} onChange={() => { /* handled in onClick (it carries the Shift key) */ }}
                          onClick={(e) => toggleRow(t.transaction_id, i, e.shiftKey)} className="h-3.5 w-3.5 cursor-pointer accent-foreground" />
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">{fmtDate(t.collection_date)}</td>
                      <td className="px-4 py-2.5 font-medium text-foreground">{fmtAmt(Number(t.amount))}</td>
                      {(() => {
                        const r = running.get(t.transaction_id);
                        return (
                          <>
                            <td data-testid="txn-total-paid" className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{r ? fmtAmt(r.paid) : "—"}</td>
                            <td data-testid="txn-balance" className={`px-3 py-2.5 text-right tabular-nums ${r && r.balance < 0 ? "text-negative-ink" : "text-foreground"}`}>{r ? fmtAmt(r.balance) : "—"}</td>
                          </>
                        );
                      })()}
                      <td className="px-4 py-2.5 text-muted-foreground capitalize">{(t.payment_mode ?? "").toLowerCase()}</td>
                      <td className="px-4 py-2.5">
                        <span className={`text-xs font-semibold ${t.payment_status === "PAID" ? "text-positive-ink" : "text-neutral-ink"}`}>
                          {t.payment_status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredTxns.length > 0 && (
            <p className="text-xs text-muted-foreground text-right">
              {filteredTxns.length} transaction{filteredTxns.length !== 1 ? "s" : ""}
              {txnFilter === "paid" ? " (paid only)" : ""}
            </p>
          )}
        </div>
      </Modal>

    </>
  );
}

// ── Delete Confirm Modal ──────────────────────────────────────────────────────
export function DeleteConfirmModal({ name, onSimpleDelete, onResequenceDelete, onCancel }: {
  name: string;
  onSimpleDelete: () => void;
  onResequenceDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-sm mx-4 rounded-xl border border-border bg-card p-6 shadow-2xl">
        <div className="flex items-start gap-4 mb-5">
          <div className="flex-shrink-0 w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center">
            <AlertTriangle className="h-5 w-5 text-destructive" />
          </div>
          <div>
            <h3 className="font-semibold text-foreground mb-1">Delete Customer</h3>
            <p className="text-sm text-muted-foreground">
              Delete <span className="font-medium text-foreground">{name}</span>? Choose how to handle IDs:
            </p>
          </div>
        </div>
        <div className="space-y-2 mb-4">
          <button
            onClick={onResequenceDelete}
            className="w-full text-left px-4 py-3 rounded-lg border border-border hover:border-border hover:bg-muted/50 transition-colors"
          >
            <p className="text-sm font-medium text-foreground">Delete &amp; Re-sequence IDs</p>
            <p className="text-xs text-muted-foreground mt-0.5">Renumbers all later IDs everywhere: customers, transactions, name map, UPI ids &amp; payments, unclaimed / defaulted. This customer&apos;s own transactions stay in the profit history, owned by nobody.</p>
          </button>
          <button
            onClick={onSimpleDelete}
            className="w-full text-left px-4 py-3 rounded-lg border border-border hover:border-destructive/50 hover:bg-destructive/5 transition-colors"
          >
            <p className="text-sm font-medium text-foreground">Delete Only</p>
            <p className="text-xs text-muted-foreground mt-0.5">Removes the customer without changing any other IDs</p>
          </button>
        </div>
        <Button variant="ghost" className="w-full" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Add/Edit Modal ────────────────────────────────────────────────────────────
export function CustomerFormModal({ open, onClose, product, initial, duplicateFrom, closeOldOnSave = false, deepCopy = false, onSave }: {
  open: boolean;
  onClose: () => void;
  product: ProductType;
  initial: EdiCustomer | IopCustomer | null;
  duplicateFrom?: EdiCustomer | IopCustomer | null;
  closeOldOnSave?: boolean;          // the copy is of an account that is still open and the user chose to close it when this is saved
  deepCopy?: boolean;                // "Deep copy": the old account's transactions are copied too, so the balance follows them
  onSave: (data: object, options?: CustomerSaveOptions) => void;
}) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [nextId, setNextId] = useState<number | null>(null);
  const [tamilLoading, setTamilLoading] = useState(false);
  const [reuseUpi, setReuseUpi] = useState(true);                // "Use existing UPI ids" — ON by default
  const [reuseAliases, setReuseAliases] = useState(true);          // "Use existing alias names" — ON by default
  const [reuseMismatches, setReuseMismatches] = useState(true);    // "Use existing AI-misread names" — ON by default
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data: _segmentsRaw } = useQuery<{ segment_id: number; name: string }[]>({
    queryKey: ["segments", product],
    queryFn: async () => {
      const fn = product === "edi" ? customersApi.ediSegments : customersApi.iopSegments;
      const res = await fn();
      return res.data as { segment_id: number; name: string }[];
    },
    staleTime: 5 * 60 * 1000,
  });
  const segments = Array.isArray(_segmentsRaw) ? _segmentsRaw : [];
  // a new account: the Start Date calendar opens on the first day with no transactions recorded (the day being entered now) and marks it
  const { data: nextOpenDate } = useQuery({
    queryKey: ["next-open-date"],
    queryFn: async () => (await transactionsApi.nextOpenDate()).data.next_date,
    enabled: open && !initial,
    staleTime: 60 * 1000,
  });

  // Re-loan: a copy inherits the OLD account's UPI ids, alias names and AI-misread names - only when the old account is (or, on Save, is being)
  // CLOSED and the copy is saved as OPEN. A copy of an account that stays open inherits none of them (two open accounts cannot share them).
  const sourceClosed = Boolean(duplicateFrom?.is_closed);
  const willClose = Boolean(duplicateFrom) && !sourceClosed && closeOldOnSave;           // the user said "Yes, close it": closed when this is saved
  const keepsOpen = Boolean(duplicateFrom) && !sourceClosed && !closeOldOnSave;          // "No, keep it open"
  const canInherit = sourceClosed || willClose;
  const inheritOn = open && !initial && canInherit;
  const { data: oldUpiIds, isLoading: upiLoading } = useQuery({
    queryKey: ["vpa-mappings", product, duplicateFrom?.customer_id],
    queryFn: async () => (await upiApi.listVpaMappings({ customer_id: duplicateFrom!.customer_id, customer_type: product })).data.data,
    enabled: inheritOn,
    gcTime: 0,
  });
  const { data: oldNames, isLoading: namesLoading } = useQuery({
    queryKey: ["carry-preview", product, duplicateFrom?.customer_id],
    queryFn: async () => (await nameMappingsApi.carryPreview(product === "edi" ? "EDI" : "IOP", duplicateFrom!.customer_id)).data,
    enabled: inheritOn,
    gcTime: 0,
  });
  const upiIdCount = oldUpiIds?.length ?? 0;
  const aliasCount = oldNames?.aliases.length ?? 0;
  const mismatchCount = oldNames?.mismatches.length ?? 0;
  const formClosed = (form.is_closed ?? String(sourceClosed)) === "true";   // until the form is prefilled, it is the source's state
  const showInherit = inheritOn && !formClosed;
  const showUpi = showInherit && upiIdCount > 0;
  const showAliases = showInherit && aliasCount > 0;
  const showMismatches = showInherit && mismatchCount > 0;
  // names are stored by NAME: with the same name they follow the open account by themselves (cannot be switched off), with another name they are copied
  const sameName = (form.customer_name ?? duplicateFrom?.customer_name ?? "") === (duplicateFrom?.customer_name ?? "");
  const loadingInherit = inheritOn && (upiLoading || namesLoading);                      // Save waits, so the switches are known before saving
  // Deep copy: the old account's transactions come along. Its figures stay too (EDI: the balance = the new loan - what was paid, worked
  // out again by the server from the copied rows; IOP: principal paid as it is), instead of starting the copy as a fresh loan.
  const deep = Boolean(duplicateFrom) && !initial && deepCopy;
  const srcPaidEdi = deep && product === "edi"
    ? Number((duplicateFrom as EdiCustomer).loan_amount ?? 0) - Number((duplicateFrom as EdiCustomer).outstanding_balance ?? 0)
    : 0;
  const { data: srcTxnCount } = useQuery({
    queryKey: ["copy-txn-count", product, duplicateFrom?.customer_id],
    queryFn: async () => {
      const res = await (product === "edi" ? customersApi.ediTransactions : customersApi.iopTransactions)(duplicateFrom!.customer_id);
      return Array.isArray(res.data) ? res.data.length : 0;
    },
    enabled: open && deep,
    gcTime: 0,
  });

  useEffect(() => {
    if (open && !initial) {
      const fetchId = product === "edi" ? customersApi.nextEdiId : customersApi.nextIopId;
      fetchId().then((res) => {
        const id = (res.data as { next_id: number }).next_id;
        setNextId(id);
        if (duplicateFrom) {
          // Pre-fill all fields from source, but override customer_id with new one
          const src = duplicateFrom as unknown as Record<string, unknown>;
          const prefilled: Record<string, string> = { customer_id: String(id) };
          for (const k of Object.keys(src)) {
            if (k !== "customer_id" && src[k] != null) prefilled[k] = String(src[k]);
          }
          // A copy is a NEW loan: it starts with nothing paid. The old account's balance (which may be zero or even negative after an
          // overpayment) must not come along - such a copy would be created already closed and vanish from the active list.
          if (deepCopy) {
            // deep copy: the transactions come along, so the figures stay (the EDI balance is worked out from them again on save)
            if (product === "iop") { prefilled.principal_paid = prefilled.principal_paid ?? "0"; delete prefilled.outstanding_balance; }
          }
          else if (product === "edi") prefilled.outstanding_balance = prefilled.loan_amount ?? "";
          else { prefilled.principal_paid = "0"; delete prefilled.outstanding_balance; }
          setForm(prefilled);
        } else {
          setForm({ customer_id: String(id) });
        }
      });
    } else if (open && initial) {
      setForm({});
    } else if (!open) {
      setForm({});
      setNextId(null);
    }
    balanceTouched.current = false;                            // a copy's balance follows the loan amount until the person types in it
    setBalVer(0);
    setReuseUpi(true);                                         // every time the form opens, the inherit switches start ON
    setReuseAliases(true);
    setReuseMismatches(true);
  }, [open, initial, duplicateFrom, product, deepCopy]);

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const balanceTouched = useRef(false);
  const [balVer, setBalVer] = useState(0);                         // re-draws the balance box when it follows the loan amount

  const handleNameChange = useCallback((value: string) => {
    set("customer_name", value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!value.trim()) return;
    debounceRef.current = setTimeout(async () => {
      setTamilLoading(true);
      try {
        const res = await customersApi.transliterate(value);
        const tamil = (res.data as { tamil: string }).tamil;
        if (tamil) set("customer_name_ta", tamil);
      } catch (err) {
        console.error("Transliteration failed:", err);
      } finally {
        setTamilLoading(false);
      }
    }, 500);
  }, []);

  const handleDateChange = (dateStr: string) => {
    set("loan_start_date", dateStr);
    set("month", deriveMonth(dateStr));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const merged: Record<string, unknown> = { ...initial, ...form };

    const REQUIRED: [string, string][] = [
      ["customer_name", "Name (English)"],
      ["customer_name_ta", "Name (Tamil)"],
      ["customer_segment_id", "Segment"],
      ["loan_amount", "Loan Amount"],
      ["disbursed_amount", "Disbursed Amount"],
      ["interest", "Interest"],
      ["loan_start_date", "Start Date"],
    ];
    if (product === "edi") REQUIRED.push(["outstanding_balance", "Outstanding Balance"]);
    else {
      REQUIRED.push(["interest_payment_frequency", "Interest Freq."]);
    }

    // Closing an account must always be possible: many old accounts have no segment (or another field) filled in, and demanding it here
    // would make "Account Closed" impossible to save. The fields are still required to keep an account OPEN.
    const closingNow = merged.is_closed === "true" || merged.is_closed === true;
    const missing = closingNow ? [] : REQUIRED.filter(([k]) => {
      const v = merged[k];
      return v === null || v === undefined || String(v).trim() === "";
    });
    if (missing.length > 0) {
      toast.error(`Fill required: ${missing.map(([, l]) => l).join(", ")}`);
      return;
    }

    // An account that is OPEN needs something left to pay; otherwise the server would create it already closed (hidden from the active list).
    if (!initial && !(merged.is_closed === "true" || merged.is_closed === true)) {
      const loan = Number(merged.loan_amount);
      const given = Number(merged.disbursed_amount) > 0 ? Number(merged.disbursed_amount) : loan;      // IOP principal is paid back against what was GIVEN
      const owed = product === "edi" ? Number(merged.outstanding_balance) : given - Number(merged.principal_paid || 0);
      if (loan > 0 && owed <= 0) {
        toast.error(product === "edi"
          ? "The balance to pay is zero or less, so this account would be created already closed. Enter the new loan's balance, or switch 'Account Closed' on."
          : "Principal paid is not less than the loan amount, so this account would be created already closed. Enter the new loan's figures, or switch 'Account Closed' on.");
        return;
      }
    }

    const data: Record<string, unknown> = { ...merged };
    ["customer_id", "customer_segment_id", "loan_amount", "disbursed_amount",
     "interest", "outstanding_balance", "interest_payment_frequency", "principal_paid"].forEach((k) => {
      if (data[k]) data[k] = Number(data[k]);
    });
    if (data.is_closed !== undefined) data.is_closed = data.is_closed === "true" || data.is_closed === true;
    let carry: CarryOptions | undefined;
    if (duplicateFrom && (canInherit || deep)) {
      carry = {
        fromCustomerId: duplicateFrom.customer_id,
        closeOld: willClose,
        upi: showUpi && reuseUpi,
        aliases: showAliases && (sameName || reuseAliases),
        mismatches: showMismatches && (sameName || reuseMismatches),
        transactions: deep,
      };
      if (!carry.closeOld && !carry.upi && !carry.aliases && !carry.mismatches && !carry.transactions) carry = undefined;
    }
    onSave(data, carry ? { carry } : undefined);
  };

  const getVal = (key: string) => {
    if (initial) return String((initial as unknown as Record<string, unknown>)[key] ?? "");
    if (duplicateFrom && key !== "customer_id") {
      if (product === "edi" && key === "outstanding_balance") return form.outstanding_balance ?? String((duplicateFrom as EdiCustomer)[deep ? "outstanding_balance" : "loan_amount"] ?? "");
      if (product === "iop" && key === "principal_paid") return form.principal_paid ?? (deep ? String((duplicateFrom as IopCustomer).principal_paid ?? 0) : "0");
      return String((duplicateFrom as unknown as Record<string, unknown>)[key] ?? "");
    }
    return "";
  };

  const field = (key: string, label: string, opt?: boolean) => (
    <div>
      <label className="block text-xs font-medium text-muted-foreground mb-1">
        {label}{!opt && <span className="text-negative-ink ml-0.5">*</span>}
        {opt && <span className="text-muted-foreground/50 ml-1 text-[10px] font-normal">(optional)</span>}
      </label>
      <Input
        key={`${key}-${initial?.customer_id ?? "new"}-${nextId}-${(duplicateFrom as EdiCustomer | null)?.customer_id ?? ""}`}
        defaultValue={key === "customer_id" && !initial && nextId !== null ? String(nextId) : getVal(key)}
        onChange={(e) => key === "customer_name" && !initial ? handleNameChange(e.target.value) : set(key, e.target.value)}
      />
    </div>
  );

  const numField = (key: string, label: string) => (
    <div>
      <label className="block text-xs font-medium text-muted-foreground mb-1">
        {label}<span className="text-negative-ink ml-0.5">*</span>
      </label>
      <Input
        type="number"
        key={`${key}-${initial?.customer_id ?? "new"}-${(duplicateFrom as EdiCustomer | null)?.customer_id ?? ""}${key === "outstanding_balance" ? `-${balVer}` : ""}`}
        defaultValue={getVal(key)}
        readOnly={deep && product === "edi" && key === "outstanding_balance"}
        title={deep && product === "edi" && key === "outstanding_balance" ? "Worked out from the copied transactions" : undefined}
        className={deep && product === "edi" && key === "outstanding_balance" ? "bg-secondary/50 cursor-default text-muted-foreground" : undefined}
        onChange={(e) => {
          set(key, e.target.value);
          if (key === "outstanding_balance") balanceTouched.current = true;
          if (key === "loan_amount" && deep && product === "edi") {
            set("outstanding_balance", String(Number(e.target.value) - srcPaidEdi));   // deep copy: the new loan minus what the copied rows paid
            setBalVer((v) => v + 1);
          } else if (key === "loan_amount" && duplicateFrom && !initial && product === "edi" && !balanceTouched.current) {
            set("outstanding_balance", e.target.value);            // the new loan's balance is the new loan amount, until it is typed over
            setBalVer((v) => v + 1);
          }
        }}
      />
    </div>
  );

  const currentDate = form.loan_start_date ?? getVal("loan_start_date");
  const currentMonth = form.month ?? getVal("month");

  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit Customer" : duplicateFrom ? `${deep ? "Deep copy" : "Duplicate"} — Copy of #${(duplicateFrom as EdiCustomer).customer_id}` : "Add Customer"} className="max-w-lg">
      <form onSubmit={handleSubmit} className="space-y-3 max-h-[75vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-2 gap-3">
          {field("customer_id", "Customer ID")}
          {field("customer_name", "Name (English)")}
          <div className="col-span-2">
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Name (Tamil)<span className="text-negative-ink ml-0.5">*</span>
              {tamilLoading && <span className="text-muted-foreground animate-pulse ml-1">transliterating…</span>}
            </label>
            <Input
              key={`customer_name_ta-${initial?.customer_id ?? "new"}-${(duplicateFrom as EdiCustomer | null)?.customer_id ?? ""}`}
              value={form.customer_name_ta ?? getVal("customer_name_ta")}
              onChange={(e) => set("customer_name_ta", e.target.value)}
              placeholder="Auto-filled from English name"
            />
          </div>
          {field("contact_number", "Contact", true)}

          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Segment<span className="text-negative-ink ml-0.5">*</span>
            </label>
            <div className="relative">
              <select
                key={`customer_segment_id-${initial?.customer_id ?? "new"}-${(duplicateFrom as EdiCustomer | null)?.customer_id ?? ""}`}
                value={form.customer_segment_id ?? getVal("customer_segment_id")}
                onChange={(e) => set("customer_segment_id", e.target.value)}
                className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
              >
                <option value="" className="bg-background text-muted-foreground">— Select segment —</option>
                {segments.map((s) => (
                  <option key={s.segment_id} value={String(s.segment_id)} className="bg-background text-foreground">
                    {s.name || `Segment ${s.segment_id}`}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            </div>
            {segments.length === 0 && (
              <p className="text-xs text-muted-foreground mt-1">No segments configured in Name Map.</p>
            )}
          </div>

          {numField("loan_amount", "Loan Amount")}
          {numField("disbursed_amount", "Disbursed Amount")}
          {numField("interest", "Interest")}

          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              Start Date<span className="text-negative-ink ml-0.5">*</span>
            </label>
            <DatePicker value={currentDate || undefined} onChange={handleDateChange}
              suggested={initial ? null : nextOpenDate} suggestedLabel="First day with no transactions recorded" />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Month (auto)</label>
            <Input value={currentMonth} readOnly className="bg-secondary/50 cursor-default text-muted-foreground" />
          </div>

          {product === "edi" && numField("outstanding_balance", "Outstanding Balance")}
          {product === "iop" && numField("interest_payment_frequency", "Interest Freq.")}
          {product === "iop" && numField("principal_paid", "Principal Paid")}

          {(() => {
            const isClosed = form.is_closed !== undefined
              ? form.is_closed === "true"
              : !!(initial as unknown as Record<string, unknown>)?.is_closed;
            return (
              <div className="col-span-2 pt-1">
                <button
                  type="button"
                  role="switch"
                  aria-checked={isClosed}
                  onClick={() => set("is_closed", String(!isClosed))}
                  className="flex items-center gap-3 w-full text-left"
                >
                  <div className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
                    isClosed ? "bg-foreground" : "bg-border"
                  }`}>
                    <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background transition-transform ${
                      isClosed ? "translate-x-[18px]" : "translate-x-0.5"
                    }`} />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground leading-none">Account Closed</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {isClosed
                        ? "Closed — hidden from active lists and daily print"
                        : "Open — appears in active lists and daily print"}
                    </p>
                  </div>
                </button>
              </div>
            );
          })()}

          {deep && (
            <p data-testid="deep-copy-note" className="col-span-2 rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Deep copy</span>
              {" — "}
              {srcTxnCount === undefined
                ? "the transactions of the old account"
                : <span className="font-medium text-foreground">{srcTxnCount} transaction{srcTxnCount !== 1 ? "s" : ""}</span>}
              {` of #${duplicateFrom!.customer_id} will be copied to this account when it is saved`}
              {product === "edi" ? "; its balance is worked out from them." : "; principal paid stays as it is."}
            </p>
          )}

          {duplicateFrom && !initial && (willClose || keepsOpen) && (
            <p
              data-testid={willClose ? "carry-close-note" : "carry-keep-note"}
              className="col-span-2 rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground"
            >
              {willClose
                ? <>Saving this account also <span className="font-medium text-foreground">closes the old account #{duplicateFrom.customer_id}</span>.</>
                : "The old account stays open, so its UPI ids, alias names and AI-misread names stay with it; this account starts without them."}
            </p>
          )}

          {(showUpi || showAliases || showMismatches) && (
            <div className="col-span-2 space-y-3 pt-1" data-testid="carry-forward">
              {showUpi && (
                <div data-testid="reuse-upi">
                  <label className="flex w-full items-center gap-3 text-left">
                    <Switch checked={reuseUpi} onCheckedChange={setReuseUpi} aria-label="Use existing UPI ids" />
                    <div>
                      <p className="text-sm font-medium text-foreground leading-none">Use existing UPI ids</p>
                      <p className="text-xs text-muted-foreground mt-0.5" data-testid="reuse-upi-hint">
                        {reuseUpi
                          ? `${upiIdCount} saved UPI id${upiIdCount !== 1 ? "s" : ""} of the old account will follow this account`
                          : "The UPI ids stay with the old account; this account starts with none"}
                      </p>
                    </div>
                  </label>
                </div>
              )}
              {showAliases && (
                <div data-testid="reuse-alias">
                  <label className="flex w-full items-center gap-3 text-left">
                    <Switch checked={sameName || reuseAliases} disabled={sameName} onCheckedChange={setReuseAliases} aria-label="Use existing alias names" />
                    <div>
                      <p className="text-sm font-medium text-foreground leading-none">Use existing alias names</p>
                      <p className="text-xs text-muted-foreground mt-0.5" data-testid="reuse-alias-hint">
                        {sameName
                          ? `Same name — the ${aliasCount} alias name${aliasCount !== 1 ? "s follow" : " follows"} this account automatically`
                          : reuseAliases
                            ? `${aliasCount} alias name${aliasCount !== 1 ? "s" : ""} of the old account will be copied to this account`
                            : "This account starts with no alias names"}
                      </p>
                    </div>
                  </label>
                </div>
              )}
              {showMismatches && (
                <div data-testid="reuse-mismatch">
                  <label className="flex w-full items-center gap-3 text-left">
                    <Switch checked={sameName || reuseMismatches} disabled={sameName} onCheckedChange={setReuseMismatches} aria-label="Use existing AI-misread names" />
                    <div>
                      <p className="text-sm font-medium text-foreground leading-none">Use existing AI-misread names</p>
                      <p className="text-xs text-muted-foreground mt-0.5" data-testid="reuse-mismatch-hint">
                        {sameName
                          ? `Same name — the ${mismatchCount} AI-misread name${mismatchCount !== 1 ? "s follow" : " follows"} this account automatically`
                          : reuseMismatches
                            ? `${mismatchCount} AI-misread name${mismatchCount !== 1 ? "s" : ""} of the old account will be copied to this account`
                            : "This account starts with no AI-misread names"}
                      </p>
                    </div>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
        {field("customer_address", "Address", true)}
        {field("proof_aadhaar", "Aadhaar", true)}
        {field("remarks", "Remarks", true)}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={loadingInherit}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
