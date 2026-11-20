import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { PageHeader } from "@/components/layout/page-header";
import { ReminderTabs } from "@/components/reminders/reminder-tabs";
import { ReminderSettingsForm } from "@/components/reminders/reminder-settings-form";

export default async function ReminderSettingsPage() {
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;
  const { data } = await supabase.from("reminder_settings").select("*").eq("organization_id", membership.organizationId).maybeSingle();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Reminders" description="Choose which reminders your organization sends." />
      <ReminderTabs />
      <ReminderSettingsForm
        canEdit={membership.role === "owner" || membership.role === "admin"}
        initial={{
          invoicesOverdue: data?.invoices_overdue ?? true,
          billsDue: data?.bills_due ?? true,
          billDays: data?.bill_days ?? 7,
          budgets: data?.budgets ?? true,
          vat: data?.vat ?? true,
          tasks: data?.tasks ?? true,
        }}
      />
    </div>
  );
}
