"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { assertPermission } from "@/lib/permissions";
import {
  applyMovement,
  buildInventoryJournal,
  centsToDecimal,
  decimalToCents,
  decimalToUnits,
  formatQty,
  INVENTORY_ACCOUNT_ROLES,
  parseDecimal,
  planMovements,
  unitsToDecimal,
  type AppliedMovement,
  type InventoryAccountRole,
  type MovementInput,
  type StockState,
} from "@/lib/inventory";
import { MAX_IMPORT_BYTES, normalizeSku, parseItemsCsv, parseMovementsCsv, type RowProblem } from "@/lib/inventory-import";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_ATTEMPTS = 5;

type Membership = NonNullable<Awaited<ReturnType<typeof getCurrentMembership>>>;

const isRealDate = (d: string) => DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d && d >= "2000-01-01";
const lastDay = (month: string) => `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
const monthTitle = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const chunks = <T,>(items: T[], size: number) => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function refresh() {
  revalidatePath("/inventory", "layout");
}

async function audit(supabase: any, m: Membership, entityId: string | null, action: string, targetId: string, after: Record<string, unknown> = {}) {
  await supabase.from("audit_log").insert({ organization_id: m.organizationId, entity_id: entityId, actor_id: m.userId, action, target_table: "inventory", target_id: targetId, after });
}

const stateOf = (item: { qty_on_hand: number | string; stock_value: number | string }): StockState => ({ qty: decimalToUnits(item.qty_on_hand), value: decimalToCents(item.stock_value) });

/** The rows saved for one applied movement, in the shape the database function expects. */
function movementRow(n: number, a: AppliedMovement, date: string, reference: string | null, notes: string | null) {
  return {
    n,
    kind: a.kind,
    movement_date: date,
    quantity: unitsToDecimal(a.qty),
    unit_cost: unitsToDecimal(a.unitCost),
    total_cost: centsToDecimal(a.totalCents),
    balance_qty: unitsToDecimal(a.after.qty),
    balance_value: centsToDecimal(a.after.value),
    reference,
    notes,
  };
}

async function saveMovements(supabase: any, itemId: string, version: number, final: StockState, rows: unknown[]): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("apply_stock_movements", {
    p_item: itemId,
    p_expected_version: version,
    p_new_qty: unitsToDecimal(final.qty),
    p_new_value: centsToDecimal(final.value),
    p_movements: rows,
  });
  if (error) {
    console.error("[inventory] could not save movements:", error.code ?? error.message);
    return { ok: false, error: /permission|policy/i.test(error.message ?? "") ? "You don't have permission to change stock." : "The stock change could not be saved. Please try again." };
  }
  return { ok: data === true };
}

// ────────────────────────────────────────────────────────────────
// Items
// ────────────────────────────────────────────────────────────────

export async function saveItem(input: { id?: string; entityId: string; sku: string; name: string; unit: string; reorderPoint: string; active: boolean }): Promise<{ error?: string; id?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "inventory.manage");

  const sku = normalizeSku(input.sku);
  const name = input.name.trim();
  const unit = (input.unit.trim() || "pcs").slice(0, 20);
  if (!sku || sku.length > 60) return { error: "Enter a SKU (a short code for the item) of up to 60 characters." };
  if (!name || name.length > 200) return { error: "Enter the item's name (up to 200 characters)." };
  const reorder = parseDecimal(input.reorderPoint.trim() || "0");
  if (reorder === null) return { error: "The reorder point must be a number (up to 4 decimals)." };

  const supabase = (await createClient()) as any;
  const { data: entity } = await supabase.from("entities").select("id, archived_at").eq("id", input.entityId).maybeSingle();
  if (!entity || entity.archived_at) return { error: "Choose an active entity." };

  const fields = { sku, name, unit, reorder_point: unitsToDecimal(reorder), active: !!input.active, updated_at: new Date().toISOString() };
  const duplicate = (code?: string) => (code === "23505" ? `Another item in this entity already uses the SKU ${sku}.` : null);

  if (input.id) {
    const { data, error } = await supabase.from("inventory_items").update(fields).eq("id", input.id).select("id");
    if (error) return { error: duplicate(error.code) ?? "The item could not be saved." };
    if (!data || data.length === 0) return { error: "That item wasn't found." };
    refresh();
    return { id: input.id };
  }
  const { data, error } = await supabase.from("inventory_items").insert({ ...fields, organization_id: membership.organizationId, entity_id: input.entityId, created_by: membership.userId }).select("id").single();
  if (error || !data) return { error: (error && duplicate(error.code)) || "The item could not be saved." };
  await audit(supabase, membership, input.entityId, "inventory.item_added", data.id, { sku });
  refresh();
  return { id: data.id };
}

export async function deleteItem(id: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "inventory.manage");
  const supabase = (await createClient()) as any;
  const { error } = await supabase.from("inventory_items").delete().eq("id", id);
  if (error) return { error: error.code === "23503" ? "This item has stock history, so it can't be deleted. Mark it inactive instead." : "The item could not be deleted." };
  refresh();
  return {};
}

// ────────────────────────────────────────────────────────────────
// Recording stock
// ────────────────────────────────────────────────────────────────

export interface RecordMovementInput {
  itemId: string;
  /** "count" means: here is how many I counted; the difference is recorded as an adjustment. */
  kind: "receipt" | "issue" | "adjustment_in" | "adjustment_out" | "count";
  quantity: string;
  unitCost?: string;
  date: string;
  reference?: string;
  notes?: string;
}

/**
 * Records one stock movement. The new position is worked out here (and tested), then saved only if nobody has changed
 * the item since it was read; if someone has, it is read and worked out again, so two people can never overwrite each
 * other or produce a wrong average.
 */
export async function recordMovement(input: RecordMovementInput): Promise<{ error?: string; message?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "inventory.manage");

  if (!isRealDate(input.date)) return { error: "Enter a valid date." };
  const reference = input.reference?.trim().slice(0, 120) || null;
  const notes = input.notes?.trim().slice(0, 500) || null;
  const qty = parseDecimal(input.quantity);
  if (qty === null) return { error: input.kind === "count" ? "Enter the counted quantity as a number (up to 4 decimals)." : "Enter the quantity as a number above zero (up to 4 decimals)." };
  if (input.kind !== "count" && qty === 0n) return { error: "The quantity must be above zero." };
  const unitCost = input.unitCost?.trim() ? parseDecimal(input.unitCost) : null;
  if (input.unitCost?.trim() && unitCost === null) return { error: "Enter the cost per unit as a number (up to 4 decimals)." };

  const supabase = (await createClient()) as any;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data: item } = await supabase.from("inventory_items").select("id, entity_id, sku, active, qty_on_hand, stock_value, version").eq("id", input.itemId).maybeSingle();
    if (!item) return { error: "That item wasn't found." };
    if (!item.active) return { error: "This item is inactive. Make it active to record stock." };
    const state = stateOf(item);

    let movement: MovementInput;
    let ref = reference;
    if (input.kind === "count") {
      if (qty === state.qty) return { message: "The count matches what's on record, so there is nothing to adjust." };
      movement = qty > state.qty ? { kind: "adjustment_in", qty: qty - state.qty, unitCost: unitCost ?? undefined } : { kind: "adjustment_out", qty: state.qty - qty };
      ref = ref ?? "Stock count";
    } else if (input.kind === "receipt") {
      if (unitCost === null) return { error: "Enter the cost per unit of the stock received." };
      movement = { kind: "receipt", qty, unitCost };
    } else {
      movement = { kind: input.kind, qty, unitCost: unitCost ?? undefined };
    }
    if (movement.kind === "adjustment_in" && state.qty === 0n && movement.unitCost === undefined) return { error: "There is no stock on record to value this at. Enter a cost per unit." };

    const plan = planMovements(state, [movement]);
    if (plan.error) return { error: plan.error.message };
    const saved = await saveMovements(supabase, item.id, item.version, plan.final, [movementRow(1, plan.applied[0]!, input.date, ref, notes)]);
    if (saved.error) return { error: saved.error };
    if (saved.ok) {
      await audit(supabase, membership, item.entity_id, "inventory.movement", item.id, { sku: item.sku, kind: movement.kind, qty: formatQty(movement.qty) });
      refresh();
      return { message: "Saved." };
    }
    // Someone else changed this item a moment ago: read it again and redo the sum.
  }
  return { error: "Someone else changed this item at the same moment. Please try again." };
}

// ────────────────────────────────────────────────────────────────
// Importing from a spreadsheet (CSV)
// ────────────────────────────────────────────────────────────────

export interface ImportResult {
  error?: string;
  problems?: RowProblem[];
  created?: number;
  updated?: number;
  openings?: number;
  skippedOpenings?: number;
  movements?: number;
  itemsChanged?: number;
}

const MAX_PROBLEMS = 50;

async function runWithLimit<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += limit) await Promise.all(items.slice(i, i + limit).map(work));
}

/** Adds or updates items from a CSV, and sets opening stock for items that have no stock history yet. All or nothing for file problems. */
export async function importItems(input: { entityId: string; csv: string }): Promise<ImportResult> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "inventory.manage");
  if (typeof input.csv !== "string" || input.csv.length > MAX_IMPORT_BYTES) return { error: "That file is too large (the limit is 5 MB)." };

  const parsed = parseItemsCsv(input.csv);
  if (parsed.problems.length > 0) return { error: "Nothing was imported. Fix these lines and try again.", problems: parsed.problems.slice(0, MAX_PROBLEMS) };
  if (parsed.rows.length === 0) return { error: "The file has no items." };

  const supabase = (await createClient()) as any;
  const { data: entity } = await supabase.from("entities").select("id, archived_at").eq("id", input.entityId).maybeSingle();
  if (!entity || entity.archived_at) return { error: "Choose an active entity." };

  const skus = parsed.rows.map((r) => r.sku);
  const existing = new Set<string>();
  for (const part of chunks(skus, 200)) {
    const { data } = await supabase.from("inventory_items").select("sku").eq("entity_id", input.entityId).in("sku", part);
    for (const r of (data ?? []) as { sku: string }[]) existing.add(r.sku);
  }

  for (const part of chunks(parsed.rows, 500)) {
    const { error } = await supabase.from("inventory_items").upsert(
      part.map((r) => ({ organization_id: membership.organizationId, entity_id: input.entityId, sku: r.sku, name: r.name, unit: r.unit, reorder_point: unitsToDecimal(r.reorderPoint), created_by: membership.userId, updated_at: new Date().toISOString() })),
      { onConflict: "entity_id,sku" }
    );
    if (error) {
      console.error("[inventory] import failed:", error.code ?? error.message);
      return { error: "The items could not be saved. Nothing further was imported; try again." };
    }
  }

  // Opening stock, for items with no history yet.
  const wanted = parsed.rows.filter((r) => r.openingQty !== null);
  let openings = 0;
  let skipped = 0;
  const bySku = new Map(wanted.map((r) => [r.sku, r]));
  const found: { id: string; sku: string; version: number; qty_on_hand: number; stock_value: number }[] = [];
  for (const part of chunks([...bySku.keys()], 200)) {
    const { data } = await supabase.from("inventory_items").select("id, sku, version, qty_on_hand, stock_value").eq("entity_id", input.entityId).in("sku", part);
    found.push(...((data ?? []) as typeof found));
  }
  await runWithLimit(found, 5, async (item) => {
    const row = bySku.get(item.sku)!;
    if (item.version !== 0) {
      skipped++;
      return;
    }
    const plan = planMovements({ qty: 0n, value: 0n }, [{ kind: "opening", qty: row.openingQty!, unitCost: row.openingUnitCost! }]);
    const today = new Date().toISOString().slice(0, 10);
    const saved = await saveMovements(supabase, item.id, 0, plan.final, [movementRow(1, plan.applied[0]!, today, "Opening stock", null)]);
    if (saved.ok) openings++;
    else skipped++;
  });

  await audit(supabase, membership, input.entityId, "inventory.items_imported", input.entityId, { items: parsed.rows.length, openings });
  refresh();
  const created = parsed.rows.filter((r) => !existing.has(r.sku)).length;
  return { created, updated: parsed.rows.length - created, openings, skippedOpenings: skipped };
}

/** Adds stock movements from a CSV. Each item is all-or-nothing: if one of its lines can't be applied, none of its lines are saved. */
export async function importMovements(input: { entityId: string; csv: string }): Promise<ImportResult> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "inventory.manage");
  if (typeof input.csv !== "string" || input.csv.length > MAX_IMPORT_BYTES) return { error: "That file is too large (the limit is 5 MB)." };

  const parsed = parseMovementsCsv(input.csv);
  if (parsed.problems.length > 0) return { error: "Nothing was imported. Fix these lines and try again.", problems: parsed.problems.slice(0, MAX_PROBLEMS) };
  if (parsed.rows.length === 0) return { error: "The file has no movements." };

  const supabase = (await createClient()) as any;
  const { data: entity } = await supabase.from("entities").select("id, archived_at").eq("id", input.entityId).maybeSingle();
  if (!entity || entity.archived_at) return { error: "Choose an active entity." };

  const bySku = new Map<string, typeof parsed.rows>();
  for (const r of parsed.rows) bySku.set(r.sku, [...(bySku.get(r.sku) ?? []), r]);

  const known = new Map<string, { id: string; active: boolean }>();
  for (const part of chunks([...bySku.keys()], 200)) {
    const { data } = await supabase.from("inventory_items").select("id, sku, active").eq("entity_id", input.entityId).in("sku", part);
    for (const r of (data ?? []) as { id: string; sku: string; active: boolean }[]) known.set(r.sku, { id: r.id, active: r.active });
  }
  const problems: RowProblem[] = [];
  for (const [sku, rows] of bySku) {
    const item = known.get(sku);
    if (!item) for (const r of rows) problems.push({ row: r.row, message: `${sku}: no item with this SKU. Add it first (Import items).` });
    else if (!item.active) for (const r of rows) problems.push({ row: r.row, message: `${sku}: this item is inactive.` });
  }
  if (problems.length > 0) return { error: "Nothing was imported. Fix these lines and try again.", problems: problems.sort((a, b) => a.row - b.row).slice(0, MAX_PROBLEMS) };

  let movements = 0;
  let itemsChanged = 0;
  const failures: RowProblem[] = [];
  await runWithLimit([...bySku.entries()], 5, async ([sku, rows]) => {
    const itemId = known.get(sku)!.id;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: item } = await supabase.from("inventory_items").select("id, qty_on_hand, stock_value, version").eq("id", itemId).maybeSingle();
      if (!item) return;
      const plan = planMovements(
        stateOf(item),
        rows.map((r): MovementInput => ({ kind: r.kind, qty: r.qty, unitCost: r.unitCost ?? undefined }))
      );
      if (plan.error) {
        const bad = rows[plan.error.index - 1]!;
        failures.push({ row: bad.row, message: `${sku}: ${plan.error.message} None of this item's lines were saved.` });
        return;
      }
      const saved = await saveMovements(supabase, item.id, item.version, plan.final, plan.applied.map((a, i) => movementRow(i + 1, a, rows[i]!.date, rows[i]!.reference, null)));
      if (saved.error) {
        failures.push({ row: rows[0]!.row, message: `${sku}: ${saved.error}` });
        return;
      }
      if (saved.ok) {
        movements += rows.length;
        itemsChanged++;
        return;
      }
    }
    failures.push({ row: rows[0]!.row, message: `${sku}: someone else was changing this item. Import this item again.` });
  });

  await audit(supabase, membership, input.entityId, "inventory.movements_imported", input.entityId, { movements, items: itemsChanged });
  refresh();
  if (failures.length > 0) return { error: `${itemsChanged} item${itemsChanged === 1 ? "" : "s"} saved (${movements} movements). These could not be saved:`, problems: failures.sort((a, b) => a.row - b.row).slice(0, MAX_PROBLEMS), movements, itemsChanged };
  return { movements, itemsChanged };
}

// ────────────────────────────────────────────────────────────────
// Settings and posting to the books
// ────────────────────────────────────────────────────────────────

export async function saveInventorySettings(input: { entityId: string; accounts: Partial<Record<InventoryAccountRole, string>>; postReceipts: boolean }): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  if (membership.role !== "owner" && membership.role !== "controller") return { error: "Only an owner or controller can change inventory settings." };

  const supabase = (await createClient()) as any;
  const ids = Object.values(input.accounts).filter(Boolean) as string[];
  if (ids.length > 0) {
    const { data } = await supabase.from("accounts").select("id, entity_id, account_type, archived_at").in("id", ids);
    const byId = new Map<string, any>(((data ?? []) as any[]).map((a) => [a.id, a]));
    for (const role of INVENTORY_ACCOUNT_ROLES) {
      const id = input.accounts[role.role];
      if (!id) continue;
      const a = byId.get(id);
      if (!a || a.entity_id !== input.entityId || a.archived_at) return { error: `“${role.label}” must be an active account of this entity.` };
      if (!role.types.includes(a.account_type)) return { error: `“${role.label}” must be a ${role.types.join(" or ")} account.` };
    }
  }
  const { error } = await supabase
    .from("inventory_settings")
    .upsert({ entity_id: input.entityId, organization_id: membership.organizationId, accounts: input.accounts, post_receipts: !!input.postReceipts, updated_at: new Date().toISOString() }, { onConflict: "entity_id" });
  if (error) return { error: "The settings could not be saved." };
  refresh();
  return {};
}

const TYPE_RANGES: Record<string, number> = { asset: 1000, liability: 2000, equity: 3000, revenue: 4000, expense: 5000 };

/** Creates any of the inventory accounts the entity doesn't have yet, and selects them. */
export async function createInventoryAccounts(entityId: string): Promise<{ error?: string; accounts?: Partial<Record<InventoryAccountRole, string>> }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  if (membership.role !== "owner" && membership.role !== "controller") return { error: "Only an owner or controller can change inventory settings." };
  const supabase = (await createClient()) as any;

  const { data: current } = await supabase.from("inventory_settings").select("accounts, post_receipts").eq("entity_id", entityId).maybeSingle();
  const accounts: Partial<Record<InventoryAccountRole, string>> = { ...(current?.accounts ?? {}) };

  const nextCode = async (type: string) => {
    const base = TYPE_RANGES[type] ?? 9000;
    const { data } = await supabase.from("accounts").select("code").eq("entity_id", entityId).eq("account_type", type);
    const used = ((data ?? []) as { code: string }[]).map((a) => parseInt(a.code, 10)).filter((n) => Number.isFinite(n) && n >= base && n < base + 1000);
    return String(used.length > 0 ? Math.max(...used) + 1 : base);
  };
  try {
    for (const role of INVENTORY_ACCOUNT_ROLES) {
      if (accounts[role.role]) continue;
      const { data: existing } = await supabase.from("accounts").select("id").eq("entity_id", entityId).eq("name", role.defaultName).is("archived_at", null).maybeSingle();
      if (existing) {
        accounts[role.role] = existing.id;
        continue;
      }
      let made: string | null = null;
      for (let attempt = 0; attempt < 3 && !made; attempt++) {
        const { data, error } = await supabase.from("accounts").insert({ entity_id: entityId, name: role.defaultName, account_type: role.createType, code: await nextCode(role.createType), is_reconcilable: false }).select("id").single();
        if (!error && data) made = data.id;
        else if (error?.code !== "23505") throw new Error("Could not create an account.");
      }
      if (!made) throw new Error("Could not create an account.");
      accounts[role.role] = made;
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not create the accounts." };
  }
  const { error } = await supabase
    .from("inventory_settings")
    .upsert({ entity_id: entityId, organization_id: membership.organizationId, accounts, post_receipts: current?.post_receipts ?? false, updated_at: new Date().toISOString() }, { onConflict: "entity_id" });
  if (error) return { error: "The accounts were created but couldn't be saved to the settings." };
  refresh();
  return { accounts };
}

const totalsFrom = (rows: { kind: string; total: number | string }[]) => {
  const t = { issueCents: 0n, adjustmentOutCents: 0n, adjustmentInCents: 0n, receiptCents: 0n };
  for (const r of rows) {
    const c = decimalToCents(r.total);
    if (r.kind === "issue") t.issueCents += c;
    else if (r.kind === "adjustment_out") t.adjustmentOutCents += c;
    else if (r.kind === "adjustment_in") t.adjustmentInCents += c;
    else if (r.kind === "receipt") t.receiptCents += c;
  }
  return t;
};

/**
 * Turns a month's movements that haven't been posted into one draft journal entry: the cost of what was sold, stock
 * lost or found in counts, and (if switched on) stock received. The movements are marked as posted in the same step
 * as their totals are read, so none is posted twice or missed.
 */
export async function createInventoryJournal(input: { entityId: string; month: string }): Promise<{ error?: string; entryId?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "inventory.manage");
  if (!MONTH_RE.test(input.month)) return { error: "Choose a month." };

  const supabase = (await createClient()) as any;
  const { data: settings } = await supabase.from("inventory_settings").select("accounts, post_receipts").eq("entity_id", input.entityId).maybeSingle();
  if (!settings) return { error: "Set up the inventory accounts first (Inventory, Settings)." };
  const includeReceipts = !!settings.post_receipts;
  const from = `${input.month}-01`;
  const to = lastDay(input.month);

  // Check there is something to post and that the accounts are ready before anything is created.
  const { data: preview, error: previewError } = await supabase.rpc("inventory_posting_preview", { p_entity: input.entityId, p_from: from, p_to: to, p_include_receipts: includeReceipts });
  if (previewError) return { error: "The month could not be checked." };
  if (!preview || preview.length === 0) return { error: `There is nothing new to post for ${monthTitle(input.month)}.` };
  const early = buildInventoryJournal(totalsFrom(preview), settings.accounts ?? {});
  if (early.problems.length > 0) return { error: early.problems[0] };

  const { data: entry, error: entryError } = await supabase
    .from("journal_entries")
    .insert({ entity_id: input.entityId, entry_date: to, description: `Inventory movements for ${monthTitle(input.month)}`, status: "draft", created_by: membership.userId })
    .select("id")
    .single();
  if (entryError || !entry) return { error: "The journal entry could not be created." };

  const { data: marked, error: markError } = await supabase.rpc("post_inventory_period", { p_entity: input.entityId, p_from: from, p_to: to, p_entry: entry.id, p_include_receipts: includeReceipts });
  const undo = async () => {
    await supabase.from("stock_movements").update({ journal_entry_id: null }).eq("journal_entry_id", entry.id);
    await supabase.from("journal_entries").delete().eq("id", entry.id);
  };
  if (markError || !marked || marked.length === 0) {
    await undo();
    return { error: markError ? "The movements could not be marked as posted." : `There is nothing new to post for ${monthTitle(input.month)}.` };
  }
  const journal = buildInventoryJournal(totalsFrom(marked), settings.accounts ?? {});
  if (journal.problems.length > 0 || journal.lines.length === 0) {
    await undo();
    return { error: journal.problems[0] ?? "Nothing to post." };
  }
  const { error: linesError } = await supabase.from("journal_entry_lines").insert(journal.lines.map((l) => ({ journal_entry_id: entry.id, account_id: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo })));
  if (linesError) {
    await undo();
    return { error: "The journal entry lines could not be saved. Nothing was posted." };
  }
  await audit(supabase, membership, input.entityId, "inventory.journal_prepared", entry.id, { month: input.month });
  revalidatePath("/journal-entries");
  refresh();
  return { entryId: entry.id };
}
