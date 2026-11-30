import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { formatCurrency } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { PrintButton } from "@/components/reports/print-button";

const monthTitle = (iso: string) => new Date(`${String(iso).slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function PayslipPage({ params }: { params: Promise<{ id: string; employeeId: string }> }) {
  const { id, employeeId } = await params;
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;

  const { data: run } = await supabase.from("payroll_runs").select("id, period_month, status, entities!entity_id(name, currency)").eq("id", id).maybeSingle();
  const { data: line } = await supabase.from("payroll_lines").select("*").eq("run_id", id).eq("employee_id", employeeId).maybeSingle();
  if (!run || !line) notFound();
  const cur = run.entities?.currency ?? "NGN";
  const money = (n: unknown) => formatCurrency(Number(n), cur);

  const earnings: { name: string; amount: number }[] = line.breakdown?.earnings ?? [];
  const otherDeductions: { name: string; amount: number }[] = line.breakdown?.deductions ?? [];
  const statutory: [string, number][] = [
    ["Income tax (PAYE)", Number(line.paye)],
    ["Pension (employee share)", Number(line.pension_employee)],
    ["Housing fund", Number(line.nhf)],
  ];

  const Row = ({ label, value, strong }: { label: string; value: unknown; strong?: boolean }) => (
    <div className={`flex justify-between gap-6 py-2 text-sm ${strong ? "border-t border-ink-200 pt-3 text-base font-semibold text-ink-900" : "border-b border-ink-100 text-ink-700"}`}>
      <span>{label}</span>
      <span className="tabular-nums text-ink-900">{money(value)}</span>
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader back={{ href: `/payroll/runs/${id}`, label: "Payroll run" }} title="Payslip" actions={<PrintButton />} />

      <article className="rounded-2xl border border-ink-100 bg-white p-8 shadow-subtle print:border-0 print:p-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-200 pb-5">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-ink-500">{membership.organizationName}</p>
            <h2 className="mt-1 text-xl font-semibold text-ink-900">{run.entities?.name}</h2>
          </div>
          <div className="text-right">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Payslip</p>
            <p className="mt-1 text-lg font-semibold text-ink-900">{monthTitle(run.period_month)}</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-4 py-5 text-sm">
          <div>
            <dt className="text-xs text-ink-500">Employee</dt>
            <dd className="font-medium text-ink-900">{line.employee_name}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-500">Employee number</dt>
            <dd className="text-ink-900">{line.employee_number ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-500">Position</dt>
            <dd className="text-ink-900">{line.job_title ?? "—"}</dd>
          </div>
          {line.proration_num !== line.proration_den && (
            <div>
              <dt className="text-xs text-ink-500">Days paid</dt>
              <dd className="text-ink-900">
                {line.proration_num} of {line.proration_den}
              </dd>
            </div>
          )}
        </dl>

        <h3 className="mb-1 mt-2 text-sm font-semibold text-ink-900">Earnings</h3>
        {earnings.map((e, i) => (
          <Row key={`${e.name}-${i}`} label={e.name} value={e.amount} />
        ))}
        <Row label="Gross pay" value={line.gross} strong />

        <h3 className="mb-1 mt-6 text-sm font-semibold text-ink-900">Deductions</h3>
        {statutory.filter(([, v]) => v > 0).map(([label, v]) => (
          <Row key={label} label={label} value={v} />
        ))}
        {otherDeductions.map((d, i) => (
          <Row key={`${d.name}-${i}`} label={d.name} value={d.amount} />
        ))}
        <Row label="Total deductions" value={Number(line.gross) - Number(line.net)} strong />

        <div className="mt-6 flex items-center justify-between rounded-xl bg-accent-50 px-5 py-4 print:bg-transparent print:px-0">
          <span className="text-base font-semibold text-ink-900">Net pay</span>
          <span className="text-2xl font-bold tabular-nums text-ink-900">{money(line.net)}</span>
        </div>
        {run.status === "draft" && <p className="mt-4 text-xs text-status-pending print:hidden">This run is still a draft, so these figures may change.</p>}
      </article>
    </div>
  );
}
