import { chunkList } from "@/lib/fetch-all";
import { getValidAccessToken, queryQuickBooks } from "@/lib/quickbooks/client";

/**
 * A read-only copy of the invoices customers owe and the bills owed to suppliers, kept so reminders can be raised
 * without Ledgerline holding its own receivables and payables. Only the fields needed for reminders are kept.
 */

export interface DocumentRow {
  organization_id: string;
  quickbooks_item_id: string;
  entity_id: string | null;
  kind: "invoice" | "bill";
  qb_id: string;
  doc_number: string | null;
  party_name: string | null;
  issue_date: string | null;
  due_date: string | null;
  total: number;
  balance: number;
  currency: string;
  synced_at: string;
}

interface ItemRef {
  id: string;
  organization_id: string;
  entity_id: string | null;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

function mapDocument(kind: "invoice" | "bill", item: ItemRef, raw: any, partyKey: "CustomerRef" | "VendorRef", now: string): DocumentRow | null {
  if (!raw || raw.Id === undefined || raw.Id === null) return null;
  return {
    organization_id: item.organization_id,
    quickbooks_item_id: item.id,
    entity_id: item.entity_id,
    kind,
    qb_id: String(raw.Id),
    doc_number: raw.DocNumber ? String(raw.DocNumber).slice(0, 60) : null,
    party_name: raw[partyKey]?.name ? String(raw[partyKey].name).slice(0, 200) : null,
    issue_date: day(raw.TxnDate),
    due_date: day(raw.DueDate),
    total: num(raw.TotalAmt),
    balance: num(raw.Balance),
    currency: String(raw.CurrencyRef?.value ?? "USD").slice(0, 8),
    synced_at: now,
  };
}

export const mapInvoice = (item: ItemRef, raw: any, now = new Date().toISOString()) => mapDocument("invoice", item, raw, "CustomerRef", now);
export const mapBill = (item: ItemRef, raw: any, now = new Date().toISOString()) => mapDocument("bill", item, raw, "VendorRef", now);

/**
 * The first time, everything still owing. After that, only what changed since the last look (a payment, an edit),
 * which also catches invoices and bills that have just been paid so they can be cleared.
 */
export function documentQuery(entity: "Invoice" | "Bill", sinceIso: string | null, startPosition: number): string {
  const where = sinceIso ? `WHERE Metadata.LastUpdatedTime >= '${sinceIso}'` : `WHERE Balance > '0'`;
  return `SELECT * FROM ${entity} ${where} STARTPOSITION ${startPosition} MAXRESULTS 1000`;
}

const MAX_PAGES = 10; // up to 10,000 documents of one kind per company per run

export interface DocumentSyncResult {
  invoices: number;
  bills: number;
  error?: string;
}

/** Brings one QuickBooks company's invoices and bills up to date. */
export async function syncDocumentsForItem(admin: any, item: any, opts: { deadlineAt?: number } = {}): Promise<DocumentSyncResult> {
  const result: DocumentSyncResult = { invoices: 0, bills: 0 };
  const startedAt = new Date().toISOString();
  // Look back a few minutes before the last sync, so nothing changed at that moment is missed.
  const since = item.docs_synced_at ? new Date(new Date(item.docs_synced_at).getTime() - 5 * 60_000).toISOString() : null;

  try {
    const token = await getValidAccessToken(item, admin);
    for (const [entity, key] of [["Invoice", "invoices"], ["Bill", "bills"]] as const) {
      for (let page = 0; page < MAX_PAGES; page++) {
        if (opts.deadlineAt !== undefined && Date.now() >= opts.deadlineAt) throw new Error("Out of time; will continue on the next run.");
        const raws: any[] = await queryQuickBooks(item.realm_id, token, documentQuery(entity, since, page * 1000 + 1));
        const rows = raws.map((r) => (entity === "Invoice" ? mapInvoice(item, r, startedAt) : mapBill(item, r, startedAt))).filter((r): r is DocumentRow => !!r);
        for (const part of chunkList(rows, 500)) {
          const { error } = await admin.from("external_documents").upsert(part, { onConflict: "quickbooks_item_id,kind,qb_id" });
          if (error) throw new Error(error.message);
        }
        result[key] += rows.length;
        if (raws.length < 1000) break;
      }
    }
    await admin.from("quickbooks_items").update({ docs_synced_at: startedAt, docs_sync_error: null }).eq("id", item.id);
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 400);
    result.error = message;
    await admin.from("quickbooks_items").update({ docs_sync_error: message }).eq("id", item.id);
  }
  return result;
}

export interface DocumentsRunResult {
  companies: number;
  documents: number;
  failed: number;
  deferred: number;
  timedOut: boolean;
}

/**
 * Brings invoices and bills up to date for every connected QuickBooks company that hasn't been looked at recently:
 * oldest first, a few at a time, stopping at the deadline. What isn't reached is simply first in line next run.
 */
export async function syncAllDocuments(
  admin: any,
  opts: { deadlineAt?: number; concurrency?: number; maxCompanies?: number; staleHours?: number; organizationId?: string } = {}
): Promise<DocumentsRunResult> {
  const out: DocumentsRunResult = { companies: 0, documents: 0, failed: 0, deferred: 0, timedOut: false };
  const staleBefore = new Date(Date.now() - (opts.staleHours ?? 20) * 3_600_000).toISOString();

  let q = admin.from("quickbooks_items").select("*").eq("status", "active").or(`docs_synced_at.is.null,docs_synced_at.lt.${staleBefore}`).order("docs_synced_at", { ascending: true, nullsFirst: true }).limit(opts.maxCompanies ?? 400);
  if (opts.organizationId) q = q.eq("organization_id", opts.organizationId);
  const { data, error } = await q;
  if (error) {
    out.failed++;
    return out;
  }
  const items: any[] = data ?? [];
  const concurrency = Math.max(1, opts.concurrency ?? 4);

  for (let i = 0; i < items.length; i += concurrency) {
    if (opts.deadlineAt !== undefined && Date.now() >= opts.deadlineAt) {
      out.timedOut = true;
      out.deferred = items.length - i;
      break;
    }
    const results = await Promise.all(items.slice(i, i + concurrency).map((item) => syncDocumentsForItem(admin, item, { deadlineAt: opts.deadlineAt })));
    for (const r of results) {
      out.companies++;
      out.documents += r.invoices + r.bills;
      if (r.error) out.failed++;
    }
  }
  return out;
}
