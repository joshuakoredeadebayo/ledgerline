import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { loadRulesByEntity } from "@/lib/payroll-data";
import { PageHeader } from "@/components/layout/page-header";
import { EmployeeForm } from "@/components/payroll/employee-form";

export default async function EditEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;
  const { data: e } = await supabase.from("employees").select("*").eq("id", id).maybeSingle();
  if (!e) notFound();
  const { data } = await supabase.from("entities").select("id, name, currency").is("archived_at", null).order("name");
  const entities: { id: string; name: string; currency: string }[] = data ?? [];
  const rulesByEntity = await loadRulesByEntity(supabase, entities.map((x) => x.id));
  const canPrepare = can(membership.role, "payroll.prepare");

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader back={{ href: "/payroll/employees", label: "Employees" }} title={e.full_name} description={canPrepare ? "Changes apply to payroll runs created or recalculated from now on. Past runs are not changed." : "You can view this employee but not change them."} />
      <EmployeeForm
        entities={entities}
        rulesByEntity={rulesByEntity}
        canDelete={canPrepare}
        initial={{
          id: e.id,
          entityId: e.entity_id,
          employeeNumber: e.employee_number ?? "",
          fullName: e.full_name,
          email: e.email ?? "",
          jobTitle: e.job_title ?? "",
          department: e.department ?? "",
          hireDate: e.hire_date,
          terminationDate: e.termination_date ?? "",
          annualRent: Number(e.annual_rent) > 0 ? String(e.annual_rent) : "",
          payItems: ((e.pay_items ?? []) as any[]).map((i) => ({ id: i.id, name: i.name, kind: i.kind, amount: String(i.amount), taxable: i.taxable !== false, pensionable: !!i.pensionable, basic: !!i.basic, reducesTax: !!i.reducesTax })),
        }}
      />
    </div>
  );
}
