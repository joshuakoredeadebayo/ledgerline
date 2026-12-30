import { detectDelimiter, detectDateFormat, parseDateCell, parseDelimited, type DateFormat } from "@/lib/statement-import";
import { parseDecimal } from "@/lib/inventory";

/**
 * Reads a CSV of items (with optional opening stock) or of stock movements into checked rows, and says exactly which
 * line of the file has a problem. The same checks run again on the server, so nothing is trusted from the browser.
 * Nothing here touches the database.
 */

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export interface RowProblem {
  /** The line number in the file (1 is the header line). */
  row: number;
  message: string;
}

export interface ItemImportRow {
  row: number;
  sku: string;
  name: string;
  unit: string;
  reorderPoint: bigint;
  openingQty: bigint | null;
  openingUnitCost: bigint | null;
}

export type ImportMovementKind = "receipt" | "issue" | "adjustment_in" | "adjustment_out";

export interface MovementImportRow {
  row: number;
  sku: string;
  date: string;
  kind: ImportMovementKind;
  qty: bigint;
  unitCost: bigint | null;
  reference: string | null;
}

/** Capitals, single spaces: "ab  12" and "AB 12" are the same item. */
export const normalizeSku = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

function columnIndex(headers: string[], names: string[]): number {
  const wanted = names.map(key);
  return headers.findIndex((h) => wanted.includes(key(h)));
}

const KIND_WORDS: Record<string, ImportMovementKind> = {
  receipt: "receipt", received: "receipt", receive: "receipt", purchase: "receipt", purchased: "receipt", in: "receipt", stockin: "receipt",
  issue: "issue", issued: "issue", sale: "issue", sold: "issue", sales: "issue", out: "issue", use: "issue", used: "issue", stockout: "issue",
  adjustmentin: "adjustment_in", adjustin: "adjustment_in", countincrease: "adjustment_in", found: "adjustment_in",
  adjustmentout: "adjustment_out", adjustout: "adjustment_out", countdecrease: "adjustment_out", lost: "adjustment_out", damaged: "adjustment_out", writeoff: "adjustment_out",
};

/**
 * Reads the file into rows. Blank lines are kept (and skipped later) so the line numbers in problem messages are the
 * same line numbers you see when you open the file.
 */
function readTable(text: string): { headers: string[]; body: string[][]; firstRow: number; problems: RowProblem[] } {
  const rows = parseDelimited(text, detectDelimiter(text));
  const first = rows.findIndex((r) => r.some((c) => c.trim() !== ""));
  if (first < 0) return { headers: [], body: [], firstRow: 1, problems: [{ row: 1, message: "The file is empty." }] };
  return { headers: rows[first]!, body: rows.slice(first + 1), firstRow: first + 1, problems: [] };
}

const isBlank = (cells: string[]) => cells.every((c) => c.trim() === "");

/** A file of items. Needed columns: sku, name. Optional: unit, reorder point, opening quantity, opening unit cost. */
export function parseItemsCsv(text: string): { rows: ItemImportRow[]; problems: RowProblem[] } {
  const { headers, body, firstRow, problems } = readTable(text);
  if (problems.length) return { rows: [], problems };
  const col = {
    sku: columnIndex(headers, ["sku", "code", "item code", "product code", "item number"]),
    name: columnIndex(headers, ["name", "item name", "product", "product name", "description"]),
    unit: columnIndex(headers, ["unit", "uom", "unit of measure"]),
    reorder: columnIndex(headers, ["reorder point", "reorder level", "minimum", "min stock", "reorder"]),
    qty: columnIndex(headers, ["opening quantity", "opening qty", "quantity", "qty", "on hand", "opening stock"]),
    cost: columnIndex(headers, ["opening unit cost", "unit cost", "cost", "opening cost", "cost price"]),
  };
  const out: ItemImportRow[] = [];
  const out2: RowProblem[] = [];
  if (col.sku < 0 || col.name < 0) return { rows: [], problems: [{ row: 1, message: "The first line must have the column headings “SKU” and “Name”." }] };
  if (body.filter((c) => !isBlank(c)).length > MAX_IMPORT_ROWS) return { rows: [], problems: [{ row: 1, message: `A file can have at most ${MAX_IMPORT_ROWS.toLocaleString()} items. Split it into smaller files.` }] };

  const seen = new Map<string, number>();
  body.forEach((cells, i) => {
    if (isBlank(cells)) return;
    const row = firstRow + i + 1;
    const cell = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
    const sku = normalizeSku(cell(col.sku));
    const name = cell(col.name);
    const fail = (message: string) => out2.push({ row, message });
    if (!sku) return fail("The SKU is empty.");
    if (sku.length > 60) return fail("The SKU is longer than 60 characters.");
    if (!name) return fail(`${sku}: the name is empty.`);
    if (name.length > 200) return fail(`${sku}: the name is longer than 200 characters.`);
    if (seen.has(sku)) return fail(`${sku}: appears twice (also on line ${seen.get(sku)}).`);
    seen.set(sku, row); // counted even if this line has another problem, so duplicates are reported on the first try
    const unit = (cell(col.unit) || "pcs").slice(0, 20);
    const reorderText = cell(col.reorder);
    const reorderPoint = reorderText ? parseDecimal(reorderText) : 0n;
    if (reorderPoint === null) return fail(`${sku}: the reorder point isn't a valid number.`);
    const qtyText = cell(col.qty);
    const costText = cell(col.cost);
    let openingQty: bigint | null = null;
    let openingUnitCost: bigint | null = null;
    if (qtyText) {
      openingQty = parseDecimal(qtyText);
      if (openingQty === null) return fail(`${sku}: the opening quantity isn't a valid number (up to 4 decimals, no negatives).`);
      if (openingQty === 0n) openingQty = null;
    }
    if (openingQty !== null) {
      if (!costText) return fail(`${sku}: opening stock needs a unit cost.`);
      openingUnitCost = parseDecimal(costText);
      if (openingUnitCost === null) return fail(`${sku}: the unit cost isn't a valid number.`);
    }
    out.push({ row, sku, name, unit, reorderPoint, openingQty, openingUnitCost });
  });
  return { rows: out, problems: out2 };
}

/** A file of movements. Needed: sku, date, type, quantity. A unit cost is needed for received stock. */
export function parseMovementsCsv(text: string): { rows: MovementImportRow[]; problems: RowProblem[] } {
  const { headers, body, firstRow, problems } = readTable(text);
  if (problems.length) return { rows: [], problems };
  const col = {
    sku: columnIndex(headers, ["sku", "code", "item code", "product code"]),
    date: columnIndex(headers, ["date", "movement date", "transaction date"]),
    kind: columnIndex(headers, ["type", "kind", "movement", "movement type"]),
    qty: columnIndex(headers, ["quantity", "qty"]),
    cost: columnIndex(headers, ["unit cost", "cost", "cost price", "price"]),
    ref: columnIndex(headers, ["reference", "ref", "invoice", "document", "note"]),
  };
  if (col.sku < 0 || col.date < 0 || col.kind < 0 || col.qty < 0) {
    return { rows: [], problems: [{ row: 1, message: "The first line must have the column headings “SKU”, “Date”, “Type” and “Quantity” (and “Unit cost” for received stock)." }] };
  }
  if (body.filter((c) => !isBlank(c)).length > MAX_IMPORT_ROWS) return { rows: [], problems: [{ row: 1, message: `A file can have at most ${MAX_IMPORT_ROWS.toLocaleString()} movements. Split it into smaller files.` }] };

  // Dates: read as day/month/year or month/day/year according to what the whole column shows.
  const dateCells = body.map((c) => (c[col.date] ?? "").trim()).filter(Boolean);
  const detected = detectDateFormat(dateCells);
  const format: DateFormat = detected.format;

  const out: MovementImportRow[] = [];
  const out2: RowProblem[] = [];
  body.forEach((cells, i) => {
    if (isBlank(cells)) return;
    const row = firstRow + i + 1;
    const cell = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
    const fail = (message: string) => out2.push({ row, message });
    const sku = normalizeSku(cell(col.sku));
    if (!sku) return fail("The SKU is empty.");
    const date = parseDateCell(cell(col.date), format);
    if (!date) return fail(`${sku}: “${cell(col.date)}” isn't a date I can read.`);
    const kind = KIND_WORDS[key(cell(col.kind))];
    if (!kind) return fail(`${sku}: the type “${cell(col.kind)}” isn't one of: received, issued/sold, adjustment in, adjustment out.`);
    const qty = parseDecimal(cell(col.qty));
    if (qty === null || qty === 0n) return fail(`${sku}: the quantity must be a number above zero (up to 4 decimals).`);
    const costText = cell(col.cost);
    let unitCost: bigint | null = null;
    if (costText) {
      unitCost = parseDecimal(costText);
      if (unitCost === null) return fail(`${sku}: the unit cost isn't a valid number.`);
    } else if (kind === "receipt") {
      return fail(`${sku}: received stock needs a unit cost.`);
    }
    out.push({ row, sku, date, kind, qty, unitCost, reference: cell(col.ref).slice(0, 120) || null });
  });
  return { rows: out, problems: out2 };
}
