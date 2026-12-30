"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { recordMovement } from "@/lib/actions/inventory";
import { averageCostCents, decimalToCents, decimalToUnits, formatQty, parseDecimal, planMovements, centsToDecimal, type MovementInput } from "@/lib/inventory";
import { formatCurrency } from "@/lib/utils";
import { Modal, ModalContent, ModalTrigger } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ACTION_BUTTON, ACTION_BUTTON_PRIMARY } from "@/components/ui/action-styles";

type Mode = "receipt" | "issue" | "count";
const field = "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500";
const TITLES: Record<Mode, string> = { receipt: "Receive stock", issue: "Issue stock", count: "Stock count" };
const HINTS: Record<Mode, string> = {
  receipt: "Stock coming in, such as a purchase. Its cost is blended into the average cost.",
  issue: "Stock going out, such as a sale or use. It leaves at the current average cost.",
  count: "Type what you actually counted. The difference from the records is recorded as an adjustment.",
};

/** Record stock in, stock out, or a count, with a live preview of what the item will look like afterwards. */
export function MovementDialog({
  itemId,
  sku,
  unit,
  qtyOnHand,
  stockValue,
  currency,
  mode,
  primary,
}: {
  itemId: string;
  sku: string;
  unit: string;
  qtyOnHand: string;
  stockValue: string;
  currency: string;
  mode: Mode;
  primary?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const state = useMemo(() => ({ qty: decimalToUnits(qtyOnHand), value: decimalToCents(stockValue) }), [qtyOnHand, stockValue]);

  // What the item will look like after this movement (or why it can't be done).
  const preview = useMemo(() => {
    const q = parseDecimal(quantity);
    if (q === null || (mode !== "count" && q === 0n)) return null;
    const cost = unitCost.trim() ? parseDecimal(unitCost) : null;
    let m: MovementInput;
    if (mode === "count") {
      if (q === state.qty) return { note: "The count matches the records: nothing to adjust." };
      m = q > state.qty ? { kind: "adjustment_in", qty: q - state.qty, unitCost: cost ?? undefined } : { kind: "adjustment_out", qty: state.qty - q };
    } else if (mode === "receipt") {
      if (cost === null) return null;
      m = { kind: "receipt", qty: q, unitCost: cost };
    } else m = { kind: "issue", qty: q };
    if (m.kind === "adjustment_in" && state.qty === 0n && m.unitCost === undefined) return { error: "Enter a cost per unit: there is no stock on record to value it at." };
    const plan = planMovements(state, [m]);
    if (plan.error) return { error: plan.error.message };
    const a = plan.applied[0]!;
    return { after: plan.final, cost: a.totalCents, kind: a.kind };
  }, [quantity, unitCost, mode, state]);

  const money = (cents: bigint) => formatCurrency(Number(centsToDecimal(cents)), currency);
  const triggerClass = primary ? ACTION_BUTTON_PRIMARY : ACTION_BUTTON;

  return (
    <Modal open={open} onOpenChange={setOpen}>
      <ModalTrigger asChild>
        <button type="button" className={triggerClass}>
          {TITLES[mode]}
        </button>
      </ModalTrigger>
      <ModalContent title={`${TITLES[mode]}: ${sku}`} description={HINTS[mode]}>
        <div className="space-y-4">
          <p className="rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700">
            Now: <span className="font-semibold text-ink-900">{formatQty(state.qty)} {unit}</span> on hand
            {state.qty > 0n && <> · average cost <span className="font-semibold text-ink-900">{money(averageCostCents(state))}</span></>}
            {" "}· value <span className="font-semibold text-ink-900">{money(state.value)}</span>
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              {mode === "count" ? "Counted quantity" : "Quantity"}
              <input type="number" min="0" step="0.0001" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={`${field} text-right tabular-nums`} autoFocus />
            </label>
            {(mode === "receipt" || (mode === "count" && state.qty === 0n)) && (
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
                Cost per {unit}
                <input type="number" min="0" step="0.0001" inputMode="decimal" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className={`${field} text-right tabular-nums`} />
              </label>
            )}
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Reference (optional)
              <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} placeholder={mode === "receipt" ? "Supplier invoice" : mode === "issue" ? "Sale or invoice number" : "Count sheet"} className={field} />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
            Notes (optional)
            <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className={field} />
          </label>

          {preview && "error" in preview && preview.error && <p className="rounded-lg bg-status-exceptionBg px-3 py-2 text-sm text-status-exception">{preview.error}</p>}
          {preview && "note" in preview && preview.note && <p className="rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700">{preview.note}</p>}
          {preview && "after" in preview && preview.after && (
            <p className="rounded-lg bg-accent-50 px-3 py-2 text-sm text-ink-800">
              After this: <span className="font-semibold">{formatQty(preview.after.qty)} {unit}</span> on hand · average cost{" "}
              <span className="font-semibold">{preview.after.qty > 0n ? money(averageCostCents(preview.after)) : money(0n)}</span> · value <span className="font-semibold">{money(preview.after.value)}</span>
              {mode !== "receipt" && preview.cost !== undefined && <> · cost of this movement <span className="font-semibold">{money(preview.cost)}</span></>}
            </p>
          )}
          {error && <p role="alert" className="text-sm text-status-exception">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              disabled={!quantity.trim()}
              onClick={() =>
                startTransition(async () => {
                  setError(null);
                  const res = await recordMovement({ itemId, kind: mode, quantity, unitCost, date, reference, notes });
                  if (res.error) setError(res.error);
                  else {
                    setOpen(false);
                    setQuantity("");
                    setUnitCost("");
                    router.refresh();
                  }
                })
              }
            >
              Save
            </Button>
          </div>
        </div>
      </ModalContent>
    </Modal>
  );
}
