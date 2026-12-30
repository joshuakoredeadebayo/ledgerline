import { getCurrentMembership } from "@/lib/actions/membership";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { csvResponse, toCsv } from "@/lib/csv";
import { fetchAll } from "@/lib/fetch-all";
import { MOVEMENT_LABELS, type MovementKind } from "@/lib/inventory";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Downloads: the stock valuation on a date, or the movements, as a spreadsheet (CSV). */
export async function GET(request: Request) {
  const membership = await getCurrentMembership();
  if (!membership) return new Response("Not signed in.", { status: 401 });
  if (!can(membership.role, "inventory.view")) return new Response("Forbidden.", { status: 403 });

  const q = new URL(request.url).searchParams;
  const entity = q.get("entity") ?? "";
  const type = q.get("type");
  if (!UUID.test(entity)) return new Response("Choose an entity.", { status: 400 });
  const supabase = (await createClient()) as any;
  const { data: ent } = await supabase.from("entities").select("name, currency").eq("id", entity).maybeSingle();
  if (!ent) return new Response("Entity not found.", { status: 404 });
  const safe = String(ent.name).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

  if (type === "valuation") {
    const asOf = DATE.test(q.get("asOf") ?? "") ? (q.get("asOf") as string) : new Date().toISOString().slice(0, 10);
    const rows = await fetchAll<any>(async (from, to) => supabase.rpc("inventory_valuation", { p_entity: entity, p_as_of: asOf, p_limit: to - from + 1, p_offset: from }), { maxRows: 100000 });
    const csv = toCsv(["SKU", "Item", "Unit", "Quantity", "Average cost", "Value"], rows.map((r) => [r.sku, r.name, r.unit, Number(r.qty), Number(r.qty) > 0 ? Math.round((Number(r.value) / Number(r.qty)) * 10000) / 10000 : 0, Number(r.value)]));
    return csvResponse(csv, `stock-valuation-${safe}-${asOf}.csv`);
  }

  if (type === "movements") {
    const kind = q.get("kind") ?? "";
    const from = DATE.test(q.get("from") ?? "") ? (q.get("from") as string) : "";
    const to = DATE.test(q.get("to") ?? "") ? (q.get("to") as string) : "";
    const rows = await fetchAll<any>((a, b) => {
      let query = supabase.from("stock_movements").select("seq, kind, movement_date, quantity, unit_cost, total_cost, balance_qty, balance_value, reference, notes, inventory_items!item_id(sku, name, unit)").eq("entity_id", entity).order("movement_date", { ascending: true }).order("seq", { ascending: true }).range(a, b);
      if (kind === "adjustment") query = query.in("kind", ["adjustment_in", "adjustment_out"]);
      else if (["receipt", "issue", "opening"].includes(kind)) query = query.eq("kind", kind);
      if (from) query = query.gte("movement_date", from);
      if (to) query = query.lte("movement_date", to);
      return query;
    }, { maxRows: 100000 });
    const csv = toCsv(
      ["Date", "SKU", "Item", "Type", "Quantity", "Unit", "Unit cost", "Total cost", "Balance quantity", "Balance value", "Reference", "Notes"],
      rows.map((r) => [r.movement_date, r.inventory_items?.sku ?? "", r.inventory_items?.name ?? "", MOVEMENT_LABELS[r.kind as MovementKind] ?? r.kind, Number(r.quantity), r.inventory_items?.unit ?? "", Number(r.unit_cost), Number(r.total_cost), Number(r.balance_qty), Number(r.balance_value), r.reference ?? "", r.notes ?? ""])
    );
    return csvResponse(csv, `stock-movements-${safe}.csv`);
  }
  return new Response("Choose a report.", { status: 400 });
}
