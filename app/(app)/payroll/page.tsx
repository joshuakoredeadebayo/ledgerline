import Link from "next/link";
import { Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { formatCurrency } from "@/lib/utils";
import { isMissingTable } from "@/lib/safe-query";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge, type BadgeStatus } from "@/components/ui/badge";
import { PayrollTabs } from "@/components/payroll/payroll-tabs";
import { NewRunDialog } from "@/components/payroll/new-run-dialog";

const STATUS: Record<string, { status: BadgeStatus; label: string }> = {
  draft: { status: "pending", label: "Draft" },
  approved: { status: "info", label: "Approved" },
  journaled: { status: "matched", label: "In the books" },
};
const monthTitle = (iso: string) => new Date(`${String(iso).slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function PayrollPage() {
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;

  const { data, error } = await supabase
    .from("payroll_runs")
    .select("id, period_month, status, headcount, total_gross, total_net, total_employer_cost, entities!entity_id(name, currency)")
    .order("period_month", { ascending: false })
    .limit(60);
  const missing = isMissingTable(error);
  const runs: any[] = data ?? [];
  const { data: entityRows } = await supabase.from("entities").select("id, name").is("archived_at", null).order("name");
  const { count: employeeCount } = missing ? { count: 0 } : await supabase.from("employees").select("id", { count: "exact", head: true });
  const canPrepare = can(membership.role, "payroll.prepare");
  const hasEmployees = (employeeCount ?? 0) > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Payroll"
        description="Work out monthly pay, tax and pension for your employees, review it, approve it, and post it to the books as a journal entry."
        actions={canPrepare && !missing && hasEmployees ? <NewRunDialog entities={entityRows ?? []} /> : undefined}
      />
      <PayrollTabs />

      {missing && (
        <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">
          Payroll needs the database update <span className="font-medium">0022_payroll.sql</span>. Ask an owner to run it in the Supabase SQL editor.
        </p>
      )}
      {error && !missing && (
        <p role="alert" className="rounded-lg border border-status-exception/20 bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
          The payroll runs couldn&apos;t be loaded: {error.message}
        </p>
      )}

      {!missing && runs.length === 0 && !error && (
        <EmptyState
          icon={<Wallet className="h-8 w-8" />}
          title={hasEmployees ? "No payroll runs yet" : "Start by adding your employees"}
          description={hasEmployees ? "Create a run for a month to work out everyone's pay." : "Add each employee with their pay, then create a payroll run."}
          action={
            !hasEmployees && canPrepare ? (
              <Link href="/payroll/employees/new" className="text-sm font-medium text-accent-600 hover:text-accent-700">
                Add the first employee →
              </Link>
            ) : undefined
          }
        />
      )}

      {runs.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-ink-100 bg-white shadow-subtle">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
                <th className="px-5 py-3">Month</th>
                <th className="px-3 py-3">Entity</th>
                <th className="px-3 py-3 text-right">Employees</th>
                <th className="px-3 py-3 text-right">Gross pay</th>
                <th className="px-3 py-3 text-right">Net pay</th>
                <th className="px-3 py-3 text-right">Cost to employer</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {runs.map((r) => {
                const cur = r.entities?.currency ?? "NGN";
                const badge = STATUS[r.status] ?? STATUS.draft!;
                return (
                  <tr key={r.id} className="hover:bg-ink-50/60">
                    <td className="px-5 py-3.5">
                      <Link href={`/payroll/runs/${r.id}`} className="font-medium text-ink-900 hover:text-accent-700">
                        {monthTitle(r.period_month)}
                      </Link>
                    </td>
                    <td className="px-3 py-3.5 text-ink-600">{r.entities?.name}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums">{r.headcount}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums">{formatCurrency(Number(r.total_gross), cur)}</td>
                    <td className="px-3 py-3.5 text-right font-medium tabular-nums text-ink-900">{formatCurrency(Number(r.total_net), cur)}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums">{formatCurrency(Number(r.total_employer_cost), cur)}</td>
                    <td className="px-5 py-3.5">
                      <Badge status={badge.status} label={badge.label} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
