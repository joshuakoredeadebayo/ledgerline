import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { loadRulesByEntity } from "@/lib/payroll-data";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { EmployeeForm } from "@/components/payroll/employee-form";

export default async function NewEmployeePage() {
  const membership = await getCurrentMembership();
  if (!membership || !can(membership.role, "payroll.prepare")) redirect("/payroll/employees");
  const supabase = (await createClient()) as any;
  const { data } = await supabase.from("entities").select("id, name, currency").is("archived_at", null).order("name");
  const entities: { id: string; name: string; currency: string }[] = data ?? [];
  if (entities.length === 0) {
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState title="Add an entity first" description="Employees are paid by an entity." />
      </div>
    );
  }
  const rulesByEntity = await loadRulesByEntity(supabase, entities.map((e) => e.id));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader back={{ href: "/payroll/employees", label: "Employees" }} title="Add an employee" description="Their details and what they are paid each month." />
      <EmployeeForm
        entities={entities}
        rulesByEntity={rulesByEntity}
        canDelete={false}
        initial={{
          entityId: entities[0]!.id,
          employeeNumber: "",
          fullName: "",
          email: "",
          jobTitle: "",
          department: "",
          hireDate: new Date().toISOString().slice(0, 10),
          terminationDate: "",
          annualRent: "",
          payItems: [{ id: "first", name: "Basic salary", kind: "earning", amount: "", taxable: true, pensionable: true, basic: true, reducesTax: false }],
        }}
      />
    </div>
  );
}
