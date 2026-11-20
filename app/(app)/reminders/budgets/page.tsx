import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { ReminderTabs } from "@/components/reminders/reminder-tabs";
import { BudgetEditor, type BudgetRow } from "@/components/reminders/budget-editor";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthTitle = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<{ entity?: string; month?: string }> }) {
  const sp = await searchParams;
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;

  const { data: entityRows } = await supabase.from("entities").select("id, name, currency").is("archived_at", null).order("name");
  const entities: { id: string; name: string; currency: string }[] = entityRows ?? [];
  const month = MONTH_RE.test(sp.month ?? "") ? (sp.month as string) : new Date().toISOString().slice(0, 7);
  const entity = entities.find((e) => e.id === sp.entity) ?? entities[0];

  const header = (
    <>
      <PageHeader title="Budgets" description="Set a monthly spending limit for each bank or card account, and Ledgerline warns you as spending nears it." />
      <ReminderTabs />
    </>
  );
  if (!entity) {
    return (
      <div className="mx-auto max-w-6xl space-y-6">
        {header}
        <EmptyState title="Add an entity first" description="Budgets belong to an entity's accounts." />
      </div>
    );
  }

  const { data: accountRows } = await supabase
    .from("accounts")
    .select("id, name, code")
    .eq("entity_id", entity.id)
    .eq("is_reconcilable", true)
    .is("archived_at", null)
    .order("name");
  const { data: status, error } = await supabase.rpc("budget_status", { p_month: `${month}-01` });
  const byAccount = new Map<string, any>(((status ?? []) as any[]).filter((b) => b.entity_id === entity.id).map((b) => [b.account_id, b]));

  // Spending for accounts with no limit set is still worth showing, so the limit can be chosen sensibly.
  const noLimitIds = ((accountRows ?? []) as any[]).filter((a) => !byAccount.has(a.id)).map((a) => a.id);
  const spendWithoutLimit = new Map<string, number>();
  if (noLimitIds.length > 0) {
    const from = `${month}-01`;
    const to = `${addMonths(month, 1)}-01`;
    const { data: tx } = await supabase
      .from("transactions")
      .select("account_id, amount, source, raw_payload")
      .in("account_id", noLimitIds)
      .gte("transaction_date", from)
      .lt("transaction_date", to)
      .gt("amount", 0)
      .neq("status", "excluded")
      .limit(5000);
    for (const t of (tx ?? []) as any[]) {
      if (t.source !== "plaid" && t.raw_payload?.side !== "bank") continue;
      spendWithoutLimit.set(t.account_id, (spendWithoutLimit.get(t.account_id) ?? 0) + Number(t.amount));
    }
  }

  const rows: BudgetRow[] = ((accountRows ?? []) as any[]).map((a) => {
    const b = byAccount.get(a.id);
    return {
      accountId: a.id,
      name: a.name,
      code: a.code,
      amount: b ? Number(b.amount) : null,
      alertPercent: b ? Number(b.alert_percent) : 80,
      spent: b ? Number(b.spent) : (spendWithoutLimit.get(a.id) ?? 0),
    };
  });

  const link = (m: string, e = entity.id) => `/reminders/budgets?entity=${e}&month=${m}`;
  const canEdit = can(membership.role, "journal_entries.draft");

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {header}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {entities.map((e) => (
            <Link key={e.id} href={link(month, e.id)} className={e.id === entity.id ? PILL_ACTIVE : PILL}>
              {e.name}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-1 rounded-full border border-ink-200 bg-white p-1">
          <Link href={link(addMonths(month, -1))} aria-label="Previous month" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-600 hover:bg-ink-50">
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <span className="min-w-[9rem] text-center text-sm font-semibold text-ink-900">{monthTitle(month)}</span>
          <Link href={link(addMonths(month, 1))} aria-label="Next month" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-600 hover:bg-ink-50">
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-status-exception/20 bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
          The budgets couldn&apos;t be loaded: {error.message}
        </p>
      )}
      <BudgetEditor rows={rows} entityId={entity.id} month={month} previousMonth={addMonths(month, -1)} currency={entity.currency} canEdit={canEdit} />
    </div>
  );
}
