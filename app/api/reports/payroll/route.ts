import { getCurrentMembership } from "@/lib/actions/membership";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { csvResponse, toCsv } from "@/lib/csv";
import { fetchAll } from "@/lib/fetch-all";

/** The payroll register for one run: every employee's pay and deductions, for the auditors or the tax return. */
export async function GET(request: Request) {
  const membership = await getCurrentMembership();
  if (!membership) return new Response("Not signed in.", { status: 401 });
  if (!can(membership.role, "payroll.view")) return new Response("Forbidden.", { status: 403 });

  const runId = new URL(request.url).searchParams.get("run") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return new Response("Choose a payroll run.", { status: 400 });

  const supabase = (await createClient()) as any;
  const { data: run } = await supabase.from("payroll_runs").select("id, period_month, entities!entity_id(name, currency)").eq("id", runId).maybeSingle();
  if (!run) return new Response("Payroll run not found.", { status: 404 });

  const lines = await fetchAll<any>((from, to) => supabase.from("payroll_lines").select("*").eq("run_id", runId).order("employee_name").order("id").range(from, to), { maxRows: 50000 });
  const csv = toCsv(
    ["Employee number", "Name", "Job title", "Gross pay", "PAYE", "Pension (employee)", "Pension (employer)", "Housing fund", "NSITF", "ITF", "Other deductions", "Net pay", "Cost to employer", "Days paid"],
    lines.map((l) => [
      l.employee_number ?? "",
      l.employee_name,
      l.job_title ?? "",
      Number(l.gross),
      Number(l.paye),
      Number(l.pension_employee),
      Number(l.pension_employer),
      Number(l.nhf),
      Number(l.nsitf),
      Number(l.itf),
      Number(l.other_deductions),
      Number(l.net),
      Number(l.employer_cost),
      l.proration_num === l.proration_den ? "Full month" : `${l.proration_num} of ${l.proration_den}`,
    ])
  );
  const safe = String(run.entities?.name ?? "payroll").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  return csvResponse(csv, `payroll-${safe}-${String(run.period_month).slice(0, 7)}.csv`);
}
