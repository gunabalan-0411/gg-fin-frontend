// Customers -> Copy: first asks what to copy. Shallow = the customer's details only (what Copy always did); Deep = the details AND
// every transaction of the account. Shared by the Customers tab and the OCR "Customer" step.
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import type { EdiCustomer, IopCustomer } from "@/types";

export function CopyKindModal({ customer, onShallow, onDeep, onCancel }: {
  customer: EdiCustomer | IopCustomer | null;
  onShallow: () => void;
  onDeep: () => void;
  onCancel: () => void;
}) {
  if (!customer) return null;
  return (
    <Modal open onClose={onCancel} title="Shallow or deep copy?">
      <p data-testid="copy-kind-text" className="text-sm leading-relaxed text-muted-foreground">
        Copy <span className="font-medium text-foreground">#{customer.customer_id} {customer.customer_name}</span> as a new account:
      </p>
      <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
        <li><span className="font-medium text-foreground">Shallow copy</span> — the customer's details only; the new account starts with no transactions.</li>
        <li><span className="font-medium text-foreground">Deep copy</span> — the details <span className="font-medium text-foreground">and all its transactions</span> (paid and unpaid); the balance follows them.</li>
      </ul>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" data-testid="copy-cancel" onClick={onCancel}>Cancel</Button>
        <Button type="button" variant="outline" data-testid="copy-shallow" onClick={onShallow}>Shallow copy</Button>
        <Button type="button" data-testid="copy-deep" onClick={onDeep}>Deep copy</Button>
      </div>
    </Modal>
  );
}
