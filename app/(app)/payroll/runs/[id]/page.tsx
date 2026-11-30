import Link from "next/link";
import { AlertTriangle, Download } from "lucide-react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { likePattern } from "@/lib/search";
import { formatCurrency } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { Badge, type BadgeStatus } from "@/components/ui/badge";
import { ACTION_LINK } from "@/components/ui/action-styles";
import { PayrollTabs } from "@/components/payroll/payroll-tabs";
import { RunActions } from "@/components/payroll/run-actions";
import { AdjustDialog } from "@/components/payroll/adjust-dialog";

const PAGE_SIZE = 50;
const STATUS: Record<string, { status: BadgeStatus; label: string }> = {
  draft: { status: "pending", label: "Draft" },
  approved: { status: "info", label: "Approved" },
  journaled: { status: "matched", label: "In the books" },
};
const monthTitle = (iso: string) => new Date(`${String(iso).slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function PayrollRunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string; page?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;

  const { data: run } = await supabase.from("payroll_runs").select("*, entities!entity_id(name, currency)").eq("id", id).maybeSingle();
  if (!run) notFound();
  const cur = run.entities?.currency ?? "NGN";
  const money = (n: unknown) => formatCurrency(Number(n), cur);

  const q = (sp.q ?? "").trim().slice(0, 60);
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const from = (page - 1) * PAGE_SIZE;
  let query = supabase.from("payroll_lines").select("*", { count: "exact" }).eq("run_id", id).order("employee_name", { ascending: true }).range(from, from + PAGE_SIZE - 1);
  if (q.length >= 2) query = query.ilike("employee_name", likePattern(q));
  const { data: lineRows, count } = await query;
  const lines: any[] = lineRows ?? [];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const { count: warned } = await supabase.from("payroll_lines").select("id", { count: "exact", head: true }).eq("run_id", id).neq("warnings", "[]");

  const canPrepare = can(membership.role, "payroll.prepare");
  const canApprove = can(membership.role, "payroll.approve");
  const badge = STATUS[run.status] ?? STATUS.draft!;
  const deductions = Number(run.total_paye) + Number(run.total_pension_employee) + Number(run.total_nhf) + Number(run.total_other_deductions);
  const remit: [string, number][] = [
    ["PAYE (income tax)", Number(run.total_paye)],
    ["Pension (employee and employer)", Number(run.total_pension_employee) + Number(run.total_pension_employer)],
    ["Housing fund", Number(run.total_nhf)],
    ["NSITF", Number(run.total_nsitf)],
    ["ITF", Number(run.total_itf)],
  ];
  const draft = run.status === "draft";
  const link = (p: number) => `/payroll/runs/${id}?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) }).toString()}`;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        back={{ href: "/payroll", label: "Payroll" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {monthTitle(run.period_month)}
            <Badge status={badge.status} label={badge.label} />
          </span>
        }
        description={`${run.entities?.name} · ${run.headcount} employee${run.headcount === 1 ? "" : "s"}`}
        actions={<RunActions runId={id} status={run.status} journalEntryId={run.journal_entry_id ?? null} canPrepare={canPrepare} canApprove={canApprove} />}
      />
      <PayrollTabs />

      {draft && (
        <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">
          This is a draft. Check the figures, use <span className="font-medium">Adjust</span> for bonuses or unpaid days, then approve. Pay uses the rules saved when the run was created.
        </p>
      )}
      {(warned ?? 0) > 0 && (
        <p className="flex items-start gap-2 rounded-lg border border-status-exception/20 bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {warned} employee{warned === 1 ? " has" : "s have"} something to check (for example negative net pay). They are marked below.
        </p>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {(
          [
            ["Gross pay", run.total_gross],
            ["Deductions", deductions],
            ["Net pay to staff", run.total_net],
            ["Employer contributions", Number(run.total_pension_employer) + Number(run.total_nsitf) + Number(run.total_itf)],
            ["Total cost to employer", run.total_employer_cost],
          ] as [string, number][]
        ).map(([label, value], i) => (
          <div key={label} className={`rounded-2xl border p-5 shadow-subtle ${i === 2 ? "border-accent-300 bg-accent-50" : "border-ink-100 bg-white"}`}>
            <p className="text-xs text-ink-500">{label}</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-ink-900">{money(value)}</p>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
        <h2 className="text-[15px] font-semibold text-ink-900">To pay over after payday</h2>
        <p className="mb-3 mt-0.5 text-xs text-ink-500">What this run owes to each authority. Check the current payment deadlines with your tax adviser.</p>
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          {remit.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-b border-ink-100 py-1.5">
              <dt className="text-ink-600">{label}</dt>
              <dd className="tabular-nums text-ink-900">{money(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <form method="get" action={`/payroll/runs/${id}`}>
          <input name="q" defaultValue={q} placeholder="Search by name" aria-label="Search employees" className="h-10 w-56 rounded-full border border-ink-200 bg-white px-4 text-sm focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500" />
        </form>
        <a href={`/api/reports/payroll?run=${id}`} className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-200 bg-white px-4 text-sm font-medium text-ink-800 hover:bg-ink-50">
          <Download className="h-4 w-4" />
          Payroll register (CSV)
        </a>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-ink-100 bg-white shadow-subtle">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
              <th className="px-5 py-3">Employee</th>
              <th className="px-3 py-3 text-right">Gross</th>
              <th className="px-3 py-3 text-right">PAYE</th>
              <th className="px-3 py-3 text-right">Pension</th>
              <th className="px-3 py-3 text-right">Other</th>
              <th className="px-3 py-3 text-right">Net pay</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {lines.map((l) => (
              <tr key={l.id} className="align-top">
                <td className="px-5 py-3">
                  <p className="font-medium text-ink-900">{l.employee_name}</p>
                  <p className="text-xs text-ink-500">
                    {l.employee_number ? `#${l.employee_number} · ` : ""}
                    {l.proration_num !== l.proration_den ? `${l.proration_num} of ${l.proration_den} days` : l.job_title ?? ""}
                  </p>
                  {(l.warnings ?? []).map((w: string) => (
                    <p key={w} className="mt-0.5 text-xs text-status-exception">
                      {w}
                    </p>
                  ))}
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(l.gross)}</td>
                <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(l.paye)}</td>
                <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(l.pension_employee)}</td>
                <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(Number(l.nhf) + Number(l.other_deductions))}</td>
                <td className={`whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums ${Number(l.net) < 0 ? "text-status-exception" : "text-ink-900"}`}>{money(l.net)}</td>
                <td className="whitespace-nowrap px-5 py-3 text-right">
                  <span className="inline-flex items-center divide-x divide-ink-200">
                    {draft && canPrepare && <AdjustDialog runId={id} employeeId={l.employee_id} employeeName={l.employee_name} initial={l.adjustments ?? []} />}
                    <Link href={`/payroll/runs/${id}/payslip/${l.employee_id}`} className={ACTION_LINK}>
                      Payslip
                    </Link>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {lines.length === 0 && <p className="px-5 py-8 text-center text-sm text-ink-500">{q ? `No one matches “${q}”.` : "No lines."}</p>}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-600">
          <span>
            Page {page} of {pages} · {total.toLocaleString()} employees
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={link(page - 1)} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={link(page + 1)} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
