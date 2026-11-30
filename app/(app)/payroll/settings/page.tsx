import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { NIGERIA_2026_RULES, type RulesJson } from "@/lib/payroll-defaults";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { PayrollTabs } from "@/components/payroll/payroll-tabs";
import { PayrollSettingsForm } from "@/components/payroll/payroll-settings-form";

export default async function PayrollSettingsPage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  const sp = await searchParams;
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;

  const { data: entityRows } = await supabase.from("entities").select("id, name").is("archived_at", null).order("name");
  const entities: { id: string; name: string }[] = entityRows ?? [];
  const entity = entities.find((e) => e.id === sp.entity) ?? entities[0];

  const header = (
    <>
      <PageHeader title="Payroll" description="The tax and contribution rules, and the accounts payroll posts to." />
      <PayrollTabs />
    </>
  );
  if (!entity) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        {header}
        <EmptyState title="Add an entity first" description="Payroll rules and accounts belong to an entity." />
      </div>
    );
  }

  const { data: settings } = await supabase.from("payroll_settings").select("rules, accounts").eq("entity_id", entity.id).maybeSingle();
  const { data: accountRows } = await supabase.from("accounts").select("id, name, code, account_type").eq("entity_id", entity.id).is("archived_at", null).in("account_type", ["expense", "liability"]).order("code");

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {header}
      {entities.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {entities.map((e) => (
            <Link key={e.id} href={`/payroll/settings?entity=${e.id}`} className={e.id === entity.id ? PILL_ACTIVE : PILL}>
              {e.name}
            </Link>
          ))}
        </div>
      )}
      <PayrollSettingsForm
        key={entity.id}
        entityId={entity.id}
        initialRules={(settings?.rules as RulesJson) ?? NIGERIA_2026_RULES}
        initialAccounts={(settings?.accounts ?? {}) as Record<string, string>}
        accountOptions={((accountRows ?? []) as any[]).map((a) => ({ id: a.id, name: a.name, code: a.code, type: a.account_type }))}
        canEdit={can(membership.role, "payroll.approve")}
      />
    </div>
  );
}
