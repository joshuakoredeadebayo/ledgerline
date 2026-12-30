/**
 * Stock costing: perpetual weighted-average cost, with no database access so it can be tested on its own.
 *
 * How it works. For each item we keep two numbers: the quantity on hand and the total VALUE of that stock. The average
 * cost is simply value / quantity. This is more exact than storing an average, because rounding can never build up:
 *
 *   - Receiving stock adds its quantity and its cost to the totals.
 *   - Issuing stock (a sale, or use) takes out its share of the value: value x quantity issued / quantity on hand,
 *     rounded to the cent. Issuing everything takes out all the value, so no odd cents are left behind.
 *   - So, for any run of movements, the cost of everything issued plus the value still on hand always equals the cost
 *     of everything received, to the cent.
 *
 * Quantities are kept to 4 decimal places (as whole numbers of 1/10,000) and money in whole cents, and every multiply
 * and divide goes through BigInt, so large stocks and long histories lose nothing.
 */

export const QTY_SCALE = 10_000n; // 4 decimal places
export const COST_SCALE = 10_000n; // unit costs to 4 decimal places

export type MovementKind = "opening" | "receipt" | "issue" | "adjustment_in" | "adjustment_out";

export const MOVEMENT_LABELS: Record<MovementKind, string> = {
  opening: "Opening stock",
  receipt: "Received",
  issue: "Issued",
  adjustment_in: "Count adjustment (increase)",
  adjustment_out: "Count adjustment (decrease)",
};

/** Whether the movement puts stock in or takes it out. */
export const isInbound = (k: MovementKind) => k === "opening" || k === "receipt" || k === "adjustment_in";

export interface StockState {
  /** Quantity on hand, in 1/10,000 units. */
  qty: bigint;
  /** Value of that stock, in cents. */
  value: bigint;
}

export interface MovementInput {
  kind: MovementKind;
  /** Quantity in 1/10,000 units; must be above zero. */
  qty: bigint;
  /** For opening and receipts: cost per unit in 1/10,000 of a currency unit. Ignored for the rest. */
  unitCost?: bigint;
}

export interface AppliedMovement {
  kind: MovementKind;
  qty: bigint;
  /** Cost per unit, in 1/10,000 of a currency unit (for display; the exact cost is totalCents). */
  unitCost: bigint;
  totalCents: bigint;
  after: StockState;
}

export class StockError extends Error {}

function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new StockError("Division by zero.");
  return (n * 2n + d) / (2n * d); // half up, for non-negative numbers
}

/** Cost of a quantity at a unit cost: qty x unit cost, rounded to the cent. */
export const costOf = (qty: bigint, unitCost: bigint): bigint => divRound(qty * unitCost, (QTY_SCALE * COST_SCALE) / 100n);

/** The average cost per unit, in 1/10,000, or 0 when there is no stock. */
export const averageCost = (s: StockState): bigint => (s.qty === 0n ? 0n : divRound(s.value * COST_SCALE * QTY_SCALE, s.qty * 100n));

/** The average cost per unit in cents, rounded to the nearest cent (for showing on screen). */
export const averageCostCents = (s: StockState): bigint => (s.qty === 0n ? 0n : divRound(s.value * QTY_SCALE, s.qty));

export function applyMovement(state: StockState, m: MovementInput): AppliedMovement {
  if (m.qty <= 0n) throw new StockError("Quantity must be above zero.");

  if (m.kind === "opening" || m.kind === "receipt") {
    const unitCost = m.unitCost ?? 0n;
    if (unitCost < 0n) throw new StockError("The cost can't be negative.");
    const total = costOf(m.qty, unitCost);
    return { kind: m.kind, qty: m.qty, unitCost, totalCents: total, after: { qty: state.qty + m.qty, value: state.value + total } };
  }

  if (m.kind === "adjustment_in") {
    // A count that finds more stock is valued at the current average cost (at the cost given if the shelf was empty).
    const total = state.qty === 0n ? costOf(m.qty, m.unitCost ?? 0n) : divRound(state.value * m.qty, state.qty);
    const unitCost = state.qty === 0n ? (m.unitCost ?? 0n) : averageCost(state);
    return { kind: m.kind, qty: m.qty, unitCost, totalCents: total, after: { qty: state.qty + m.qty, value: state.value + total } };
  }

  // issue / adjustment_out: stock leaves at the current average cost
  if (m.qty > state.qty) throw new StockError(`Not enough stock: ${formatQty(state.qty)} on hand, ${formatQty(m.qty)} requested.`);
  const total = m.qty === state.qty ? state.value : divRound(state.value * m.qty, state.qty);
  const unitCost = divRound(total * COST_SCALE * QTY_SCALE, m.qty * 100n);
  return { kind: m.kind, qty: m.qty, unitCost, totalCents: total, after: { qty: state.qty - m.qty, value: state.value - total } };
}

/** Applies a list of movements in order. On the first problem it stops and says which one (1 = the first). */
export function planMovements(state: StockState, list: MovementInput[]): { applied: AppliedMovement[]; final: StockState; error?: { index: number; message: string } } {
  const applied: AppliedMovement[] = [];
  let current = state;
  for (let i = 0; i < list.length; i++) {
    try {
      const a = applyMovement(current, list[i]!);
      applied.push(a);
      current = a.after;
    } catch (e) {
      return { applied, final: current, error: { index: i + 1, message: e instanceof StockError ? e.message : "Could not work out this movement." } };
    }
  }
  return { applied, final: current };
}

// ── Reading and showing numbers ───────────────────────────────────────────────

/** "12.5" to 125000n. Accepts up to 4 decimal places; returns null for anything else (letters, negatives, too precise). */
export function parseDecimal(input: string | number, scale: bigint = QTY_SCALE): bigint | null {
  const text = String(input).trim().replace(/,/g, "");
  const m = text.match(/^(\d{1,15})(?:\.(\d{1,4}))?$/);
  if (!m) return null;
  const decimals = (m[2] ?? "").padEnd(4, "0");
  const whole = BigInt(m[1]!) * scale;
  const frac = (BigInt(decimals) * scale) / 10_000n;
  return whole + frac;
}

const trimZeros = (s: string) => s.replace(/\.?0+$/, "");

/** 125000n to "12.5". */
export function formatQty(q: bigint): string {
  const whole = q / QTY_SCALE;
  const frac = (q % QTY_SCALE).toString().padStart(4, "0");
  return trimZeros(`${whole}.${frac}`) || "0";
}

/** Cents to a decimal number for the database ("12.34"). */
export const centsToDecimal = (c: bigint): string => `${c / 100n}.${(c % 100n).toString().padStart(2, "0")}`;
/** 1/10,000 units to a decimal string with 4 places for the database ("12.3456"). */
export const unitsToDecimal = (u: bigint): string => `${u / 10_000n}.${(u % 10_000n).toString().padStart(4, "0")}`;
/** A database decimal back to 1/10,000 units. */
export const decimalToUnits = (d: string | number): bigint => parseDecimal(typeof d === "number" ? d.toFixed(4) : d) ?? 0n;
/** A database money decimal back to cents. */
export const decimalToCents = (d: string | number): bigint => {
  const m = String(d).match(/^(-?)(\d+)(?:\.(\d{1,2}))?/);
  if (!m) return 0n;
  const cents = BigInt(m[2]!) * 100n + BigInt((m[3] ?? "").padEnd(2, "0") || "0");
  return m[1] ? -cents : cents;
};

// ── The journal entry for a month of movements ───────────────────────────────

export type InventoryAccountRole = "inventory_asset" | "cogs" | "stock_adjustments" | "purchases_clearing";

export const INVENTORY_ACCOUNT_ROLES: { role: InventoryAccountRole; label: string; types: string[]; defaultName: string; createType: "asset" | "expense" | "liability" }[] = [
  { role: "inventory_asset", label: "Inventory (stock on hand)", types: ["asset"], defaultName: "Inventory", createType: "asset" },
  { role: "cogs", label: "Cost of goods sold", types: ["expense"], defaultName: "Cost of goods sold", createType: "expense" },
  { role: "stock_adjustments", label: "Stock adjustments (counts, damage, shrinkage)", types: ["expense"], defaultName: "Inventory adjustments", createType: "expense" },
  { role: "purchases_clearing", label: "Where purchases are paid from (only if you post receipts)", types: ["liability", "asset"], defaultName: "Inventory purchases clearing", createType: "liability" },
];

export interface PostingTotals {
  issueCents: bigint;
  adjustmentOutCents: bigint;
  adjustmentInCents: bigint;
  receiptCents: bigint;
}

export interface JournalLine {
  accountId: string;
  debit: number;
  credit: number;
  memo: string;
}

/**
 * Sales cost the business (cost of goods sold) and reduce stock; a count that loses stock is a cost; a count that finds
 * stock is a gain; received stock (if you choose to post it) adds stock and is paid from a clearing account.
 * Every line pair is equal, so debits always equal credits.
 */
export function buildInventoryJournal(t: PostingTotals, accounts: Partial<Record<InventoryAccountRole, string>>): { lines: JournalLine[]; problems: string[] } {
  const problems: string[] = [];
  const lines: JournalLine[] = [];
  const label = (r: InventoryAccountRole) => INVENTORY_ACCOUNT_ROLES.find((x) => x.role === r)!.label;
  const money = (c: bigint) => Number(c) / 100;
  const need = (role: InventoryAccountRole) => {
    const id = accounts[role];
    if (!id) problems.push(`Choose an account for “${label(role)}” in Inventory settings.`);
    return id;
  };
  const pair = (debitRole: InventoryAccountRole, creditRole: InventoryAccountRole, cents: bigint, memo: string) => {
    if (cents === 0n) return;
    const d = need(debitRole);
    const c = need(creditRole);
    if (!d || !c) return;
    lines.push({ accountId: d, debit: money(cents), credit: 0, memo }, { accountId: c, debit: 0, credit: money(cents), memo });
  };
  pair("cogs", "inventory_asset", t.issueCents, "Cost of stock sold or used");
  pair("stock_adjustments", "inventory_asset", t.adjustmentOutCents, "Stock lost in counts");
  pair("inventory_asset", "stock_adjustments", t.adjustmentInCents, "Stock found in counts");
  pair("inventory_asset", "purchases_clearing", t.receiptCents, "Stock received");
  return { lines: problems.length ? [] : lines, problems: [...new Set(problems)] };
}
