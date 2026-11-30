"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveAdjustments } from "@/lib/actions/payroll";
import { Modal, ModalContent, ModalTrigger } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ACTION_LINK } from "@/components/ui/action-styles";

interface Row {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  amount: string;
  taxable: boolean;
  pensionable: boolean;
}

const field = "h-9 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-sm text-ink-900 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500";

/** One-off items for one employee this month: a bonus, an unpaid day, an advance. */
export function AdjustDialog({
  runId,
  employeeId,
  employeeName,
  initial,
}: {
  runId: string;
  employeeId: string;
  employeeName: string;
  initial: { id: string; name: string; kind: "earning" | "deduction"; amount: number; taxable?: boolean; pensionable?: boolean }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>(initial.map((i) => ({ id: i.id, name: i.name, kind: i.kind, amount: String(i.amount), taxable: i.taxable !== false, pensionable: !!i.pensionable })));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const update = (id: string, patch: Partial<Row>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  return (
    <Modal open={open} onOpenChange={setOpen}>
      <ModalTrigger asChild>
        <button type="button" className={ACTION_LINK}>
          {initial.length > 0 ? `Adjusted (${initial.length})` : "Adjust"}
        </button>
      </ModalTrigger>
      <ModalContent title={`Adjust ${employeeName}`} description="One-off items for this month only. They are not scaled for part months.">
        <div className="space-y-3">
          {rows.length === 0 && <p className="rounded-lg bg-ink-50 px-3 py-2.5 text-sm text-ink-500">No adjustments yet.</p>}
          {rows.map((r) => (
            <div key={r.id} className="space-y-2 rounded-xl border border-ink-100 p-3">
              <div className="grid grid-cols-12 items-center gap-2">
                <input value={r.name} onChange={(e) => update(r.id, { name: e.target.value })} placeholder="Name, such as Bonus" maxLength={60} className={`${field} col-span-12 sm:col-span-5`} />
                <select value={r.kind} onChange={(e) => update(r.id, { kind: e.target.value as "earning" | "deduction" })} className={`${field} col-span-6 sm:col-span-3`}>
                  <option value="earning">Extra pay</option>
                  <option value="deduction">Deduction</option>
                </select>
                <input type="number" min="0" step="0.01" inputMode="decimal" value={r.amount} onChange={(e) => update(r.id, { amount: e.target.value })} placeholder="0.00" className={`${field} col-span-5 text-right tabular-nums sm:col-span-3`} />
                <button type="button" aria-label="Remove" onClick={() => setRows((p) => p.filter((x) => x.id !== r.id))} className="col-span-1 flex h-9 items-center justify-center rounded-lg text-ink-400 hover:bg-ink-50 hover:text-status-exception">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {r.kind === "earning" && (
                <div className="flex gap-5 text-xs text-ink-600">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={r.taxable} onChange={(e) => update(r.id, { taxable: e.target.checked })} className="h-3.5 w-3.5 rounded border-ink-300 text-accent-500" />
                    Taxable
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={r.pensionable} onChange={(e) => update(r.id, { pensionable: e.target.checked })} className="h-3.5 w-3.5 rounded border-ink-300 text-accent-500" />
                    Counts toward pension
                  </label>
                </div>
              )}
            </div>
          ))}
          <button type="button" onClick={() => setRows((p) => [...p, { id: `a${Math.random().toString(36).slice(2, 9)}`, name: "", kind: "earning", amount: "", taxable: true, pensionable: false }])} className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-600 hover:text-accent-700">
            <Plus className="h-3.5 w-3.5" />
            Add an item
          </button>
          {error && <p className="text-sm text-status-exception">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              onClick={() =>
                startTransition(async () => {
                  setError(null);
                  const res = await saveAdjustments({ runId, employeeId, adjustments: rows.filter((r) => r.name.trim() || Number(r.amount)).map((r) => ({ ...r, amount: Number(r.amount) || 0 })) });
                  if (res.error) setError(res.error);
                  else {
                    setOpen(false);
                    router.refresh();
                  }
                })
              }
            >
              Save and recalculate
            </Button>
          </div>
        </div>
      </ModalContent>
    </Modal>
  );
}
