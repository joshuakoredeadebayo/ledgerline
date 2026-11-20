import Link from "next/link";
import { AlertCircle, BellRing, CalendarClock, Gauge } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { addDays } from "@/lib/recurring";
import { budgetLevel, daysBetween, describeTotals, monthStart } from "@/lib/reminders";
import { formatCurrency } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { ReminderTabs } from "@/components/reminders/reminder-tabs";
import { SyncDocumentsButton } from "@/components/reminders/sync-documents-button";

const fmtDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const timeAgo = (iso: string) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 2) return "just now";
  if (mins < 90) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  return hours < 36 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

type Totals = { n: number; totals: Map<string, number> };

export default async function RemindersPage() {
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;
  const today = new Date().toISOString().slice(0, 10);

  const { data: connections } = await supabase.from("quickbooks_items").select("id, company_name, docs_synced_at, docs_sync_error").eq("status", "active");
  const companies: { id: string; company_name: string | null; docs_synced_at: string | null; docs_sync_error: string | null }[] = connections ?? [];
  const { data: settings } = await supabase.from("reminder_settings").select("bill_days").eq("organization_id", membership.organizationId).maybeSingle();
  const billDays = settings?.bill_days ?? 7;

  // Totals come from one set-based question; the lists below show the oldest items first.
  const { data: groups } = await supabase.rpc("document_reminders", { p_today: today });
  const invoices: Totals = { n: 0, totals: new Map() };
  const bills: Totals = { n: 0, totals: new Map() };
  for (const g of (groups ?? []) as { kind: string; currency: string; n: number | string; total: number | string }[]) {
    const bucket = g.kind === "invoice" ? invoices : bills;
    bucket.n += Number(g.n);
    bucket.totals.set(g.currency, (bucket.totals.get(g.currency) ?? 0) + Number(g.total));
  }

  const { data: invoiceRows } = await supabase
    .from("external_documents")
    .select("id, doc_number, party_name, due_date, balance, currency, entities!entity_id(name)")
    .eq("kind", "invoice")
    .gt("balance", 0)
    .lt("due_date", today)
    .order("due_date", { ascending: true })
    .limit(25);
  const { data: billRows } = await supabase
    .from("external_documents")
    .select("id, doc_number, party_name, due_date, balance, currency, entities!entity_id(name)")
    .eq("kind", "bill")
    .gt("balance", 0)
    .lte("due_date", addDays(today, billDays))
    .order("due_date", { ascending: true })
    .limit(25);

  const { data: budgetRows } = await supabase.rpc("budget_status", { p_month: monthStart(today) });
  const budgetsAttention = ((budgetRows ?? []) as any[]).filter((b) => budgetLevel(Number(b.spent), Number(b.amount), Number(b.alert_percent))).length;

  const lastRead = companies.map((c) => c.docs_synced_at).filter((d): d is string => !!d).sort()[0] ?? null;
  const errors = companies.filter((c) => c.docs_sync_error);
  const canSync = can(membership.role, "journal_entries.draft");

  const table = (rows: any[], kind: "invoice" | "bill") => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
            <th className="px-5 py-2.5">{kind === "invoice" ? "Customer" : "Supplier"}</th>
            <th className="px-3 py-2.5">Number</th>
            <th className="px-3 py-2.5">Due</th>
            <th className="px-5 py-2.5 text-right">Outstanding</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {rows.map((r) => {
            const days = daysBetween(String(r.due_date).slice(0, 10), today);
            return (
              <tr key={r.id}>
                <td className="px-5 py-3">
                  <p className="font-medium text-ink-900">{r.party_name ?? "—"}</p>
                  {r.entities?.name && <p className="text-xs text-ink-500">{r.entities.name}</p>}
                </td>
                <td className="px-3 py-3 text-ink-700">{r.doc_number ?? "—"}</td>
                <td className="whitespace-nowrap px-3 py-3">
                  <p className="text-ink-900">{fmtDate(r.due_date)}</p>
                  <p className={`text-xs ${days > 0 ? "font-medium text-status-exception" : "text-ink-500"}`}>{days > 0 ? `${days} day${days === 1 ? "" : "s"} overdue` : days === 0 ? "due today" : `in ${-days} day${days === -1 ? "" : "s"}`}</p>
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums text-ink-900">{formatCurrency(Number(r.balance), r.currency)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Reminders"
        description="Invoices and bills read from your QuickBooks, and the spending limits you set. Reminders also reach you by email, as you choose under My account."
        actions={<SyncDocumentsButton canSync={canSync && companies.length > 0} />}
      />
      <ReminderTabs />

      {companies.length === 0 ? (
        <EmptyState
          icon={<BellRing className="h-8 w-8" />}
          title="Connect QuickBooks to see what's overdue"
          description="Ledgerline reads your open invoices and bills from QuickBooks (it never changes them) so it can warn you before money is late."
          action={
            <Link href="/settings/integrations" className="text-sm font-medium text-accent-600 hover:text-accent-700">
              Connect QuickBooks →
            </Link>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink-800">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-status-exceptionBg text-status-exception">
                  <AlertCircle className="h-4 w-4" />
                </span>
                Overdue invoices
              </p>
              <p className="mt-3 text-3xl font-bold tabular-nums text-ink-900">{invoices.n.toLocaleString()}</p>
              <p className="mt-1 text-sm text-ink-500">{invoices.n > 0 ? `${describeTotals(invoices.totals, formatCurrency)} owed to you` : "Nothing is overdue"}</p>
            </div>
            <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink-800">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-status-pendingBg text-status-pending">
                  <CalendarClock className="h-4 w-4" />
                </span>
                Bills due in {billDays} days or overdue
              </p>
              <p className="mt-3 text-3xl font-bold tabular-nums text-ink-900">{bills.n.toLocaleString()}</p>
              <p className="mt-1 text-sm text-ink-500">{bills.n > 0 ? `${describeTotals(bills.totals, formatCurrency)} to pay` : "No bills need paying soon"}</p>
            </div>
            <Link href="/reminders/budgets" className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle transition-shadow hover:shadow-panel">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink-800">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-50 text-accent-600">
                  <Gauge className="h-4 w-4" />
                </span>
                Budgets needing attention
              </p>
              <p className="mt-3 text-3xl font-bold tabular-nums text-ink-900">{budgetsAttention}</p>
              <p className="mt-1 text-sm text-ink-500">{budgetsAttention > 0 ? "Near or over this month's limit" : "All within their limits"}</p>
            </Link>
          </div>

          <p className="text-xs text-ink-500">
            {lastRead ? `Last read from QuickBooks ${timeAgo(lastRead)}.` : "Not read from QuickBooks yet. Press “Read from QuickBooks”, or it happens on its own each morning."}
            {errors.length > 0 && <span className="ml-1 text-status-exception">Couldn&apos;t read {errors.map((e) => e.company_name ?? "a company").join(", ")}: {errors[0]?.docs_sync_error}</span>}
          </p>

          <section className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-subtle">
            <div className="border-b border-ink-100 px-5 py-3.5">
              <h2 className="text-[15px] font-semibold text-ink-900">Overdue invoices</h2>
              <p className="text-xs text-ink-500">Oldest first. Showing up to 25.</p>
            </div>
            {(invoiceRows ?? []).length > 0 ? table(invoiceRows, "invoice") : <p className="px-5 py-6 text-sm text-ink-500">No overdue invoices.</p>}
          </section>

          <section className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-subtle">
            <div className="border-b border-ink-100 px-5 py-3.5">
              <h2 className="text-[15px] font-semibold text-ink-900">Bills to pay</h2>
              <p className="text-xs text-ink-500">Due within {billDays} days, or already overdue. Earliest first. Showing up to 25.</p>
            </div>
            {(billRows ?? []).length > 0 ? table(billRows, "bill") : <p className="px-5 py-6 text-sm text-ink-500">No bills need paying soon.</p>}
          </section>
        </>
      )}
    </div>
  );
}
