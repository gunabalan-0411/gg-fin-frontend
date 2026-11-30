// Actions -> "what still has to be sent from which account to which": the pending actions added up per From -> To pair (total), and the same
// after money going both ways between two accounts is netted off (net), so only the difference is sent.
// Accounts are matched ignoring case and extra spaces ("Gu ICICI" = "GU ICICI "). Done actions, zero amounts and actions with no From or To are left out.
import type { PersonalAction } from "@/types";

export interface Transfer {
  from: string;
  to: string;
  amount: number;
  count: number;         // actions that make it up (total) / that were netted (net)
  offset?: number;       // net only: how much going the other way was taken off
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const clean = (s: string) => s.trim().replace(/\s+/g, " ");
const cents = (n: number) => Math.round(n * 100) / 100;

export function pendingTransfers(rows: PersonalAction[]): { total: Transfer[]; net: Transfer[]; skipped: number } {
  const pairs = new Map<string, Transfer>();
  let skipped = 0;
  for (const r of rows) {
    const amount = Number(r.amount) || 0;
    if (r.is_done || amount <= 0) continue;
    const from = clean(r.from_account ?? ""), to = clean(r.to_account ?? "");
    if (!from || !to || norm(from) === norm(to)) { skipped++; continue; }       // cannot say where it goes
    const key = `${norm(from)}>${norm(to)}`;
    const hit = pairs.get(key);
    if (hit) { hit.amount = cents(hit.amount + amount); hit.count++; }
    else pairs.set(key, { from, to, amount: cents(amount), count: 1 });
  }
  const total = [...pairs.values()].sort((a, b) => b.amount - a.amount || a.from.localeCompare(b.from));

  const net: Transfer[] = [];
  const seen = new Set<string>();
  for (const t of pairs.values()) {
    const key = `${norm(t.from)}>${norm(t.to)}`, back = `${norm(t.to)}>${norm(t.from)}`;
    if (seen.has(key)) continue;
    seen.add(key); seen.add(back);
    const other = pairs.get(back);
    if (!other) { net.push({ ...t }); continue; }
    const diff = cents(t.amount - other.amount);
    if (diff === 0) continue;                                                  // they cancel out: nothing to send
    const [big, small] = diff > 0 ? [t, other] : [other, t];
    net.push({ from: big.from, to: big.to, amount: Math.abs(diff), count: t.count + other.count, offset: small.amount });
  }
  net.sort((a, b) => b.amount - a.amount || a.from.localeCompare(b.from));
  return { total, net, skipped };
}
