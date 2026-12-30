import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { can } from "@/lib/permissions";
import { loadInventoryContext } from "@/lib/inventory-data";
import { buildInventoryJournal, decimalToCents } from "@/lib/inventory";
import { formatCurrency } from "@/lib/utils";
import { isMissingTable } from "@/lib/safe-query";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";
import { PostForm } from "@/components/inventory/post-form";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const addMonths = (month: string, n: number) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthTitle = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const KIND_TEXT: Record<string, string> = { issue: "Stock sold or used", adjustment_out: "Stock lost in counts", adjustment_in: "Stock found in counts", receipt: "Stock received" };

export default async function PostPage({ searchParams }: { searchParams: Promise<{ entity?: string; month?: string }> }) {
  const sp = await searchParams;
  const ctx = await loadInventoryContext(sp.entity);
  if (!ctx) return null;
  const { supabase, entities, entity, membership } = ctx;
  const header = (
    <>
      <PageHeader title="Inventory" description="Record the cost of the stock you sold and any counts in your books, one month at a time, as a draft journal entry you check before posting." />
      <InventoryTabs />
    </>
  );
  if (!entity) return <div className="w-full space-y-6">{header}<EmptyState title="Add an entity first" description="Stock belongs to an entity." /></div>;

  const month = MONTH_RE.test(sp.month ?? "") ? (sp.month as string) : new Date().toISOString().slice(0, 7);
  const { data: settings } = await supabase.from("inventory_settings").select("accounts, post_receipts").eq("entity_id", entity.id).maybeSingle();
  const includeReceipts = !!settings?.post_receipts;
  const from = `${month}-01`;
  const nextFirst = `${addMonths(month, 1)}-01`;
  const lastDay = new Date(new Date(`${nextFirst}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
  const { data: preview, error } = await supabase.rpc("inventory_posting_preview", { p_entity: entity.id, p_from: from, p_to: lastDay, p_include_receipts: includeReceipts });
  const missing = isMissingTable(error);
  const rows: { kind: string; n: number | string; total: number | string }[] = preview ?? [];

  const totals = { issueCents: 0n, adjustmentOutCents: 0n, adjustmentInCents: 0n, receiptCents: 0n };
  for (const r of rows) {
    const c = decimalToCents(r.total);
    if (r.kind === "issue") totals.issueCents += c;
    else if (r.kind === "adjustment_out") totals.adjustmentOutCents += c;
    else if (r.kind === "adjustment_in") totals.adjustmentInCents += c;
    else if (r.kind === "receipt") totals.receiptCents += c;
  }
  const journal = buildInventoryJournal(totals, settings?.accounts ?? {});
  const names = new Map<string, string>();
  const ids = [...new Set(journal.lines.map((l) => l.accountId))];
  if (ids.length > 0) {
    const { data: accts } = await supabase.from("accounts").select("id, name, code").in("id", ids);
    for (const a of (accts ?? []) as any[]) names.set(a.id, `${a.code ? `${a.code} · ` : ""}${a.name}`);
  }
  const canManage = can(membership.role, "inventory.manage");
  const disabled = !canManage ? "Only accountants, controllers and owners can post." : !settings ? "Set up the inventory accounts first (Settings tab)." : rows.length === 0 ? "There is nothing new to post for this month." : journal.problems[0] ?? null;
  const link = (m: string) => `/inventory/post?${new URLSearchParams({ ...(entities.length > 1 ? { entity: entity.id } : {}), month: m }).toString()}`;

  return (
    <div className="max-w-4xl space-y-6">
      {header}
      {missing && <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">Inventory needs the database update <span className="font-medium">0026_inventory.sql</span>.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">{entities.length > 1 && entities.map((e) => <Link key={e.id} href={`/inventory/post?${new URLSearchParams({ entity: e.id, month }).toString()}`} className={e.id === entity.id ? PILL_ACTIVE : PILL}>{e.name}</Link>)}</div>
        <div className="flex items-center gap-1 rounded-full border border-ink-200 bg-white p-1">
          <Link href={link(addMonths(month, -1))} aria-label="Previous month" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-600 hover:bg-ink-50"><ChevronLeft className="h-4 w-4" /></Link>
          <span className="min-w-[9rem] text-center text-sm font-semibold text-ink-900">{monthTitle(month)}</span>
          <Link href={link(addMonths(month, 1))} aria-label="Next month" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-600 hover:bg-ink-50"><ChevronRight className="h-4 w-4" /></Link>
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
        <div>
          <h2 className="text-[15px] font-semibold text-ink-900">What will be posted for {monthTitle(month)}</h2>
          <p className="text-xs text-ink-500">Only movements not already posted. Opening stock is never posted (your books already carry that balance){includeReceipts ? "." : ", and received stock isn't posted because you record purchases elsewhere (change this in Settings)."}</p>
        </div>
        {rows.length > 0 ? (
          <>
            <dl className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
              {rows.map((r) => (
                <div key={r.kind} className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-ink-700">{KIND_TEXT[r.kind] ?? r.kind} <span className="text-xs text-ink-400">· {r.n} movement{Number(r.n) === 1 ? "" : "s"}</span></dt>
                  <dd className="tabular-nums font-medium text-ink-900">{formatCurrency(Number(r.total), entity.currency)}</dd>
                </div>
              ))}
            </dl>
            {journal.lines.length > 0 && (
              <div>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">The journal entry</h3>
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-ink-100 text-left text-xs text-ink-500"><th className="py-1.5">Account</th><th className="py-1.5 text-right">Debit</th><th className="py-1.5 text-right">Credit</th></tr></thead>
                  <tbody className="divide-y divide-ink-100">
                    {journal.lines.map((l, i) => (
                      <tr key={i}><td className="py-1.5 text-ink-800">{names.get(l.accountId) ?? "Account"}</td><td className="py-1.5 text-right tabular-nums">{l.debit > 0 ? formatCurrency(l.debit, entity.currency) : ""}</td><td className="py-1.5 text-right tabular-nums">{l.credit > 0 ? formatCurrency(l.credit, entity.currency) : ""}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          !missing && <p className="text-sm text-ink-500">Nothing new to post for this month.</p>
        )}
        {journal.problems.length > 0 && rows.length > 0 && <p className="rounded-lg bg-status-pendingBg px-3 py-2 text-sm text-ink-800">{journal.problems[0]} <Link href="/inventory/settings" className="font-medium text-accent-700">Open settings</Link></p>}
        <PostForm entityId={entity.id} month={month} disabledReason={disabled} />
      </section>
    </div>
  );
}
