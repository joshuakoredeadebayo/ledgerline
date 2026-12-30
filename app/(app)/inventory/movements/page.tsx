import Link from "next/link";
import { Download } from "lucide-react";
import { loadInventoryContext } from "@/lib/inventory-data";
import { decimalToUnits, formatQty, isInbound, MOVEMENT_LABELS, type MovementKind } from "@/lib/inventory";
import { formatCurrency } from "@/lib/utils";
import { isMissingTable } from "@/lib/safe-query";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";

const PAGE_SIZE = 50;
const KINDS = [["", "All"], ["receipt", "Received"], ["issue", "Issued"], ["adjustment", "Adjustments"], ["opening", "Opening"]] as const;
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const isoOrEmpty = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

export default async function MovementsPage({ searchParams }: { searchParams: Promise<{ entity?: string; kind?: string; from?: string; to?: string; page?: string }> }) {
  const sp = await searchParams;
  const ctx = await loadInventoryContext(sp.entity);
  if (!ctx) return null;
  const { supabase, entities, entity } = ctx;
  const header = (
    <>
      <PageHeader title="Inventory" description="Every movement of stock, newest first." />
      <InventoryTabs />
    </>
  );
  if (!entity) return <div className="w-full space-y-6">{header}<EmptyState title="Add an entity first" description="Stock belongs to an entity." /></div>;

  const kind = KINDS.some(([k]) => k === (sp.kind ?? "")) ? (sp.kind ?? "") : "";
  const from = isoOrEmpty(sp.from);
  const to = isoOrEmpty(sp.to);
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const start = (page - 1) * PAGE_SIZE;

  let query = supabase
    .from("stock_movements")
    .select("id, seq, kind, movement_date, quantity, total_cost, reference, item_id, journal_entry_id, inventory_items!item_id(sku, name, unit)", { count: "exact" })
    .eq("entity_id", entity.id)
    .order("movement_date", { ascending: false })
    .order("seq", { ascending: false })
    .range(start, start + PAGE_SIZE - 1);
  if (kind === "adjustment") query = query.in("kind", ["adjustment_in", "adjustment_out"]);
  else if (kind) query = query.eq("kind", kind);
  if (from) query = query.gte("movement_date", from);
  if (to) query = query.lte("movement_date", to);
  const { data, count, error } = await query;
  const missing = isMissingTable(error);
  const rows: any[] = data ?? [];
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { entity: entities.length > 1 ? entity.id : undefined, kind: kind || undefined, from: from || undefined, to: to || undefined, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/inventory/movements${s ? `?${s}` : ""}`;
  };
  const csv = `/api/reports/inventory?${new URLSearchParams({ type: "movements", entity: entity.id, ...(kind ? { kind } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`;

  return (
    <div className="w-full space-y-6">
      {header}
      {missing && <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">Inventory needs the database update <span className="font-medium">0026_inventory.sql</span>.</p>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {entities.length > 1 && entities.map((e) => <Link key={e.id} href={link({ entity: e.id, page: undefined })} className={e.id === entity.id ? PILL_ACTIVE : PILL}>{e.name}</Link>)}
          {KINDS.map(([k, label]) => <Link key={k || "all"} href={link({ kind: k || undefined, page: undefined })} className={k === kind ? PILL_ACTIVE : PILL}>{label}</Link>)}
        </div>
        <form method="get" action="/inventory/movements" className="flex flex-wrap items-end gap-2">
          {entities.length > 1 && <input type="hidden" name="entity" value={entity.id} />}
          {kind && <input type="hidden" name="kind" value={kind} />}
          <label className="flex flex-col text-xs text-ink-500">From<input type="date" name="from" defaultValue={from} className="h-9 rounded-lg border border-ink-200 bg-white px-2 text-sm text-ink-900" /></label>
          <label className="flex flex-col text-xs text-ink-500">To<input type="date" name="to" defaultValue={to} className="h-9 rounded-lg border border-ink-200 bg-white px-2 text-sm text-ink-900" /></label>
          <button type="submit" className="h-9 rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-ink-50">Filter</button>
          <a href={csv} className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-ink-50"><Download className="h-4 w-4" />CSV</a>
        </form>
      </div>
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-ink-100 bg-white shadow-subtle">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
                <th className="px-5 py-3">Date</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">What happened</th>
                <th className="px-3 py-3 text-right">Quantity</th><th className="px-3 py-3 text-right">Cost</th><th className="px-5 py-3">Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map((m) => {
                const inbound = isInbound(m.kind as MovementKind);
                return (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-ink-700">{fmtDate(m.movement_date)}</td>
                    <td className="px-3 py-3"><Link href={`/inventory/items/${m.item_id}`} className="font-medium text-ink-900 hover:text-accent-700">{m.inventory_items?.name}</Link><p className="text-xs text-ink-500">{m.inventory_items?.sku}</p></td>
                    <td className="px-3 py-3 text-ink-800">{MOVEMENT_LABELS[m.kind as MovementKind] ?? m.kind}{m.journal_entry_id && <Link href={`/journal-entries/${m.journal_entry_id}`} className="ml-2 text-xs font-medium text-accent-600">in the books</Link>}</td>
                    <td className={`whitespace-nowrap px-3 py-3 text-right tabular-nums ${inbound ? "text-status-matched" : "text-ink-900"}`}>{inbound ? "+" : "−"}{formatQty(decimalToUnits(m.quantity))} <span className="text-xs text-ink-500">{m.inventory_items?.unit}</span></td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-ink-700">{formatCurrency(Number(m.total_cost), entity.currency)}</td>
                    <td className="px-5 py-3 text-ink-600">{m.reference ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        !missing && <EmptyState title="No movements" description="Nothing matches these filters yet." />
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-600">
          <span>Page {page} of {pages} · {(count ?? 0).toLocaleString()} movements</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={link({ page: String(page - 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Previous</Link>}
            {page < pages && <Link href={link({ page: String(page + 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Next</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
