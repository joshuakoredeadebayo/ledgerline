import Link from "next/link";
import { Package, Plus } from "lucide-react";
import { can } from "@/lib/permissions";
import { loadInventoryContext, todayIso } from "@/lib/inventory-data";
import { averageCostCents, decimalToCents, decimalToUnits, formatQty, centsToDecimal } from "@/lib/inventory";
import { likePattern } from "@/lib/search";
import { formatCurrency } from "@/lib/utils";
import { isMissingTable } from "@/lib/safe-query";
import { PageHeader, PRIMARY_LINK } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";

const PAGE_SIZE = 50;
const COLUMNS = "id, sku, name, unit, reorder_point, active, qty_on_hand, stock_value, low_stock";

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ entity?: string; q?: string; show?: string; page?: string }> }) {
  const sp = await searchParams;
  const ctx = await loadInventoryContext(sp.entity);
  if (!ctx) return null;
  const { supabase, entities, entity, membership } = ctx;
  const canManage = can(membership.role, "inventory.manage");

  const header = (
    <>
      <PageHeader
        title="Inventory"
        description="What you hold, what it cost, and what it's worth. Stock is costed at the weighted average of what you paid."
        actions={
          canManage && entity ? (
            <Link href={`/inventory/items/new?entity=${entity.id}`} className={PRIMARY_LINK}>
              <Plus className="h-4 w-4" />
              New item
            </Link>
          ) : undefined
        }
      />
      <InventoryTabs />
    </>
  );
  if (!entity) {
    return (
      <div className="w-full space-y-6">
        {header}
        <EmptyState icon={<Package className="h-8 w-8" />} title="Add an entity first" description="Stock belongs to an entity (a company)." />
      </div>
    );
  }

  const q = (sp.q ?? "").trim().slice(0, 60);
  const show = sp.show === "low" || sp.show === "inactive" ? sp.show : "active";
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const from = (page - 1) * PAGE_SIZE;

  const base = () => {
    let query = supabase.from("inventory_items").select(COLUMNS, { count: "exact" }).eq("entity_id", entity.id);
    if (show === "active") query = query.eq("active", true);
    if (show === "inactive") query = query.eq("active", false);
    if (show === "low") query = query.eq("active", true).eq("low_stock", true);
    return query;
  };
  let rows: any[] = [];
  let total = 0;
  let loadError: { message: string; code?: string } | null = null;
  if (q.length >= 2) {
    const [byName, bySku] = await Promise.all([base().ilike("name", likePattern(q)).order("sku").limit(100), base().ilike("sku", likePattern(q)).order("sku").limit(100)]);
    loadError = byName.error ?? bySku.error;
    const merged = new Map<string, any>();
    for (const r of [...(byName.data ?? []), ...(bySku.data ?? [])]) merged.set(r.id, r);
    rows = [...merged.values()].sort((a, b) => a.sku.localeCompare(b.sku)).slice(0, 100);
    total = rows.length;
  } else {
    const res = await base().order("sku").range(from, from + PAGE_SIZE - 1);
    rows = res.data ?? [];
    total = res.count ?? 0;
    loadError = res.error;
  }
  const missing = isMissingTable(loadError);

  const [{ data: val }, lowCount] = missing
    ? [{ data: null }, { count: 0 }]
    : await Promise.all([
        supabase.rpc("inventory_valuation", { p_entity: entity.id, p_as_of: todayIso(), p_limit: 1, p_offset: 0 }),
        supabase.from("inventory_items").select("id", { count: "exact", head: true }).eq("entity_id", entity.id).eq("active", true).eq("low_stock", true),
      ]);
  const stockValue = Number(val?.[0]?.total_value ?? 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { entity: entities.length > 1 ? entity.id : undefined, q: q || undefined, show: show === "active" ? undefined : show, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/inventory${s ? `?${s}` : ""}`;
  };

  return (
    <div className="w-full space-y-6">
      {header}
      {missing && (
        <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">
          Inventory needs the database update <span className="font-medium">0026_inventory.sql</span>. Ask an owner to run it in the Supabase SQL editor.
        </p>
      )}
      {loadError && !missing && (
        <p role="alert" className="rounded-lg border border-status-exception/20 bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
          The items couldn&apos;t be loaded. Please try again.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {entities.length > 1 && entities.map((e) => (
            <Link key={e.id} href={link({ entity: e.id, page: undefined })} className={e.id === entity.id ? PILL_ACTIVE : PILL}>
              {e.name}
            </Link>
          ))}
          {([["active", "Active"], ["low", "Low stock"], ["inactive", "Inactive"]] as const).map(([k, label]) => (
            <Link key={k} href={link({ show: k === "active" ? undefined : k, page: undefined })} className={k === show ? PILL_ACTIVE : PILL}>
              {label}
            </Link>
          ))}
        </div>
        <form method="get" action="/inventory">
          {entities.length > 1 && <input type="hidden" name="entity" value={entity.id} />}
          {show !== "active" && <input type="hidden" name="show" value={show} />}
          <input name="q" defaultValue={q} placeholder="Search by name or SKU" aria-label="Search items" className="h-10 w-64 rounded-full border border-ink-200 bg-white px-4 text-sm focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500" />
        </form>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {([
          ["Stock value", formatCurrency(stockValue, entity.currency)],
          ["Items", (val?.[0]?.total_items ?? 0).toString() + " in stock"],
          ["Low on stock", String(lowCount.count ?? 0)],
          ["Currency", entity.currency],
        ] as [string, string][]).map(([label, value], i) => (
          <div key={label} className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
            <p className="text-xs text-ink-500">{label}</p>
            <p className={`mt-1 text-lg font-bold tabular-nums ${i === 2 && (lowCount.count ?? 0) > 0 ? "text-status-pending" : "text-ink-900"}`}>{value}</p>
          </div>
        ))}
      </div>

      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-ink-100 bg-white shadow-subtle">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
                <th className="px-5 py-3">Item</th>
                <th className="px-3 py-3 text-right">On hand</th>
                <th className="px-3 py-3 text-right">Average cost</th>
                <th className="px-3 py-3 text-right">Value</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map((r) => {
                const state = { qty: decimalToUnits(r.qty_on_hand), value: decimalToCents(r.stock_value) };
                return (
                  <tr key={r.id} className="hover:bg-ink-50/60">
                    <td className="px-5 py-3.5">
                      <Link href={`/inventory/items/${r.id}`} className="font-medium text-ink-900 hover:text-accent-700">
                        {r.name}
                      </Link>
                      <p className="text-xs text-ink-500">{r.sku}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums text-ink-900">
                      {formatQty(state.qty)} <span className="text-xs text-ink-500">{r.unit}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums text-ink-700">{state.qty > 0n ? formatCurrency(Number(centsToDecimal(averageCostCents(state))), entity.currency) : "—"}</td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-right font-medium tabular-nums text-ink-900">{formatCurrency(Number(r.stock_value), entity.currency)}</td>
                    <td className="px-5 py-3.5">{!r.active ? <Badge status="neutral" label="Inactive" /> : r.low_stock ? <Badge status="pending" label="Low stock" /> : <Badge status="matched" label="OK" />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        !missing &&
        !loadError && (
          <EmptyState
            icon={<Package className="h-8 w-8" />}
            title={q ? `No items match “${q}”` : show === "low" ? "Nothing is low on stock" : "No items yet"}
            description={q ? "Try part of a name or code." : show === "low" ? "Items appear here when their stock falls to the reorder point." : "Add your items one by one, or import a spreadsheet of them with their opening stock."}
            action={
              canManage && !q && show === "active" ? (
                <span className="flex gap-4 text-sm font-medium">
                  <Link href={`/inventory/items/new?entity=${entity.id}`} className="text-accent-600 hover:text-accent-700">Add an item</Link>
                  <Link href="/inventory/import" className="text-accent-600 hover:text-accent-700">Import a spreadsheet</Link>
                </span>
              ) : undefined
            }
          />
        )
      )}

      {pages > 1 && q.length < 2 && (
        <div className="flex items-center justify-between text-sm text-ink-600">
          <span>Page {page} of {pages} · {total.toLocaleString()} items</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={link({ page: String(page - 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Previous</Link>}
            {page < pages && <Link href={link({ page: String(page + 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Next</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
