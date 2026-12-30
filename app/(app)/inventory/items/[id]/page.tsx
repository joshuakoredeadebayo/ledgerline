import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@/lib/permissions";
import { loadInventoryContext } from "@/lib/inventory-data";
import { averageCostCents, centsToDecimal, decimalToCents, decimalToUnits, formatQty, isInbound, MOVEMENT_LABELS, type MovementKind } from "@/lib/inventory";
import { formatCurrency } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { ItemForm } from "@/components/inventory/item-form";
import { MovementDialog } from "@/components/inventory/movement-dialog";

const PAGE_SIZE = 25;
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await loadInventoryContext();
  if (!ctx) return null;
  const { supabase, membership } = ctx;

  const { data: item } = await supabase.from("inventory_items").select("*, entities!entity_id(name, currency)").eq("id", id).maybeSingle();
  if (!item) notFound();
  const currency = item.entities?.currency ?? "NGN";
  const money = (n: unknown) => formatCurrency(Number(n), currency);
  const canManage = can(membership.role, "inventory.manage");
  const state = { qty: decimalToUnits(item.qty_on_hand), value: decimalToCents(item.stock_value) };

  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const from = (page - 1) * PAGE_SIZE;
  const { data: moves, count } = await supabase
    .from("stock_movements")
    .select("id, kind, movement_date, quantity, unit_cost, total_cost, balance_qty, balance_value, reference, notes, journal_entry_id", { count: "exact" })
    .eq("item_id", id)
    .order("seq", { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  return (
    <div className="w-full space-y-6">
      <PageHeader
        back={{ href: "/inventory", label: "Inventory" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {item.name}
            {!item.active ? <Badge status="neutral" label="Inactive" /> : item.low_stock ? <Badge status="pending" label="Low stock" /> : null}
          </span>
        }
        description={`${item.sku} · ${item.entities?.name}`}
        actions={
          canManage && item.active ? (
            <>
              <MovementDialog itemId={id} sku={item.sku} unit={item.unit} qtyOnHand={String(item.qty_on_hand)} stockValue={String(item.stock_value)} currency={currency} mode="receipt" primary />
              <MovementDialog itemId={id} sku={item.sku} unit={item.unit} qtyOnHand={String(item.qty_on_hand)} stockValue={String(item.stock_value)} currency={currency} mode="issue" />
              <MovementDialog itemId={id} sku={item.sku} unit={item.unit} qtyOnHand={String(item.qty_on_hand)} stockValue={String(item.stock_value)} currency={currency} mode="count" />
            </>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {([
          ["On hand", `${formatQty(state.qty)} ${item.unit}`],
          ["Average cost", state.qty > 0n ? money(centsToDecimal(averageCostCents(state))) : "—"],
          ["Value", money(item.stock_value)],
          ["Reorder at", Number(item.reorder_point) > 0 ? `${formatQty(decimalToUnits(item.reorder_point))} ${item.unit}` : "No warning"],
        ] as [string, string][]).map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
            <p className="text-xs text-ink-500">{label}</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-ink-900">{value}</p>
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-subtle">
        <div className="border-b border-ink-100 px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-ink-900">History</h2>
          <p className="text-xs text-ink-500">Newest first. Movements can&apos;t be edited: a mistake is corrected with another movement, so the record stays honest.</p>
        </div>
        {(moves ?? []).length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-3 py-2.5">What happened</th>
                  <th className="px-3 py-2.5 text-right">Quantity</th>
                  <th className="px-3 py-2.5 text-right">Cost</th>
                  <th className="px-3 py-2.5 text-right">Balance</th>
                  <th className="px-5 py-2.5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {(moves ?? []).map((m: any) => {
                  const inbound = isInbound(m.kind as MovementKind);
                  return (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap px-5 py-3 text-ink-700">{fmtDate(m.movement_date)}</td>
                      <td className="px-3 py-3 text-ink-900">
                        {MOVEMENT_LABELS[m.kind as MovementKind] ?? m.kind}
                        {m.journal_entry_id && (
                          <Link href={`/journal-entries/${m.journal_entry_id}`} className="ml-2 text-xs font-medium text-accent-600 hover:text-accent-700">
                            in the books
                          </Link>
                        )}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-3 text-right tabular-nums ${inbound ? "text-status-matched" : "text-ink-900"}`}>
                        {inbound ? "+" : "−"}
                        {formatQty(decimalToUnits(m.quantity))}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-ink-700">{money(m.total_cost)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-ink-900">
                        {formatQty(decimalToUnits(m.balance_qty))} <span className="text-xs text-ink-500">· {money(m.balance_value)}</span>
                      </td>
                      <td className="px-5 py-3 text-ink-600">{[m.reference, m.notes].filter(Boolean).join(" · ") || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-ink-500">No stock has been recorded for this item yet.{canManage ? " Use “Receive stock” above." : ""}</p>
        )}
      </section>
      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-600">
          <span>Page {page} of {pages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={`/inventory/items/${id}?page=${page - 1}`} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Previous</Link>}
            {page < pages && <Link href={`/inventory/items/${id}?page=${page + 1}`} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">Next</Link>}
          </div>
        </div>
      )}

      {canManage && (
        <div className="max-w-3xl">
          <ItemForm entities={[]} canDelete initial={{ id, entityId: item.entity_id, sku: item.sku, name: item.name, unit: item.unit, reorderPoint: String(item.reorder_point), active: item.active }} />
        </div>
      )}
    </div>
  );
}
