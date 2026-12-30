import Link from "next/link";
import { Download } from "lucide-react";
import { loadInventoryContext, todayIso } from "@/lib/inventory-data";
import { averageCostCents, centsToDecimal, decimalToCents, decimalToUnits, formatQty } from "@/lib/inventory";
import { formatCurrency } from "@/lib/utils";
import { isMissingTable } from "@/lib/safe-query";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { PrintButton } from "@/components/reports/print-button";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";

const PAGE_SIZE = 100;

export default async function ValuationPage({ searchParams }: { searchParams: Promise<{ entity?: string; asOf?: string; page?: string }> }) {
  const sp = await searchParams;
  const ctx = await loadInventoryContext(sp.entity);
  if (!ctx) return null;
  const { supabase, entities, entity } = ctx;
  const header = (
    <>
      <PageHeader title="Inventory" description="What you hold on a given date and what it was worth, item by item." />
      <InventoryTabs />
    </>
  );
  if (!entity) return <div className="w-full space-y-6">{header}<EmptyState title="Add an entity first" description="Stock belongs to an entity." /></div>;

  const asOf = sp.asOf && /^\d{4}-\d{2}-\d{2}$/.test(sp.asOf) ? sp.asOf : todayIso();
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const { data, error } = await supabase.rpc("inventory_valuation", { p_entity: entity.id, p_as_of: asOf, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE });
  const missing = isMissingTable(error);
  const rows: any[] = data ?? [];
  const totalItems = Number(rows[0]?.total_items ?? 0);
  const totalValue = Number(rows[0]?.total_value ?? 0);
  const pages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { entity: entities.length > 1 ? entity.id : undefined, asOf: asOf === todayIso() ? undefined : asOf, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/inventory/valuation${s ? `?${s}` : ""}`;
  };

  return (
    <div className="w-full space-y-6">
      {header}
      {missing && <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">Inventory needs the database update <span className="font-medium">0026_inventory.sql</span>.</p>}
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">{entities.length > 1 && entities.map((e) => <Link key={e.id} href={link({ entity: e.id, page: undefined })} className={e.id === entity.id ? PILL_ACTIVE : PILL}>{e.name}</Link>)}</div>
        <form method="get" action="/inventory/valuation" className="flex items-end gap-2">
          {entities.length > 1 && <input type="hidden" name="entity" value={entity.id} />}
          <label className="flex flex-col text-xs text-ink-500">Stock as at<input type="date" name="asOf" defaultValue={asOf} max={todayIso()} className="h-9 rounded-lg border border-ink-200 bg-white px-2 text-sm text-ink-900" /></label>
          <button type="submit" className="h-9 rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-ink-50">Show</button>
          <a href={`/api/reports/inventory?type=valuation&entity=${entity.id}&asOf=${asOf}`} className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-ink-50"><Download className="h-4 w-4" />CSV</a>
          <PrintButton />
        </form>
      </div>

      <section className="rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle print:border-0 print:p-0 print:shadow-none">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-ink-900">Stock valuation: {entity.name}</h2>
            <p className="text-sm text-ink-500">As at {new Date(`${asOf}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })} · weighted average cost · {entity.currency}</p>
          </div>
          <p className="text-right"><span className="block text-xs text-ink-500">Total value</span><span className="text-2xl font-bold tabular-nums text-ink-900">{formatCurrency(totalValue, entity.currency)}</span></p>
        </div>
        {rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-200 text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                  <th className="py-2 pr-3">SKU</th><th className="py-2 pr-3">Item</th><th className="py-2 pr-3 text-right">Quantity</th><th className="py-2 pr-3 text-right">Average cost</th><th className="py-2 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map((r) => {
                  const st = { qty: decimalToUnits(r.qty), value: decimalToCents(r.value) };
                  return (
                    <tr key={r.item_id}>
                      <td className="py-2 pr-3 text-ink-600">{r.sku}</td>
                      <td className="py-2 pr-3 text-ink-900">{r.name}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{formatQty(st.qty)} <span className="text-xs text-ink-500">{r.unit}</span></td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-ink-700">{st.qty > 0n ? formatCurrency(Number(centsToDecimal(averageCostCents(st))), entity.currency) : "—"}</td>
                      <td className="whitespace-nowrap py-2 text-right font-medium tabular-nums text-ink-900">{formatCurrency(Number(r.value), entity.currency)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          !missing && <p className="py-6 text-center text-sm text-ink-500">No stock on hand on this date.</p>
        )}
      </section>
      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-600 print:hidden">
          <span>Page {page} of {pages} · {totalItems.toLocaleString()} items with stock</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={link({ page: String(page - 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Previous</Link>}
            {page < pages && <Link href={link({ page: String(page + 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Next</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
