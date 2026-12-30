"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteItem, saveItem } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";

const field = "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500";

export interface ItemFormValues {
  id?: string;
  entityId: string;
  sku: string;
  name: string;
  unit: string;
  reorderPoint: string;
  active: boolean;
}

/** Create an item or change its details. (Stock is changed by recording movements, never by typing a quantity here.) */
export function ItemForm({ entities, initial, canDelete }: { entities: { id: string; name: string }[]; initial: ItemFormValues; canDelete: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (patch: Partial<ItemFormValues>) => {
    setV((p) => ({ ...p, ...patch }));
    setSaved(false);
  };

  return (
    <section className="space-y-4 rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
      <h2 className="text-[15px] font-semibold text-ink-900">{initial.id ? "Item details" : "New item"}</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
          SKU (a short code)
          <input value={v.sku} onChange={(e) => set({ sku: e.target.value })} maxLength={60} placeholder="PEN-BLUE-01" className={field} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
          Name
          <input value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} placeholder="Blue ballpoint pen" className={field} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
          Unit
          <input value={v.unit} onChange={(e) => set({ unit: e.target.value })} maxLength={20} placeholder="pcs, kg, box…" className={field} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
          Reorder point
          <input type="number" min="0" step="0.0001" inputMode="decimal" value={v.reorderPoint} onChange={(e) => set({ reorderPoint: e.target.value })} className={`${field} text-right tabular-nums`} />
          <span className="text-xs font-normal text-ink-500">You&apos;re flagged as low on stock at or below this. Leave 0 for no warning.</span>
        </label>
        {!initial.id && entities.length > 1 && (
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
            Entity
            <select value={v.entityId} onChange={(e) => set({ entityId: e.target.value })} className={field}>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {initial.id && (
          <label className="flex items-center gap-2 pt-6 text-sm font-medium text-ink-700">
            <input type="checkbox" checked={v.active} onChange={(e) => set({ active: e.target.checked })} className="h-4 w-4 rounded border-ink-300 text-accent-500" />
            Active (uncheck to stop recording stock for it)
          </label>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-status-exception">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          loading={pending}
          disabled={!v.sku.trim() || !v.name.trim()}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const res = await saveItem(v);
              if (res.error) setError(res.error);
              else if (initial.id) {
                setSaved(true);
                router.refresh();
              } else router.push(`/inventory/items/${res.id}`);
            })
          }
        >
          {initial.id ? "Save changes" : "Add item"}
        </Button>
        {saved && <span className="text-sm text-status-matched">Saved.</span>}
        {initial.id && canDelete && (
          <button
            type="button"
            disabled={pending}
            className="ml-auto text-sm font-medium text-ink-500 hover:text-status-exception"
            onClick={() => {
              if (!window.confirm("Delete this item? This only works if it has never had any stock.")) return;
              startTransition(async () => {
                const res = await deleteItem(initial.id!);
                if (res.error) setError(res.error);
                else router.push("/inventory");
              });
            }}
          >
            Delete item
          </button>
        )}
      </div>
    </section>
  );
}
