import Link from "next/link";
import { loadInventoryContext } from "@/lib/inventory-data";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { InventoryTabs } from "@/components/inventory/inventory-tabs";
import { InventorySettingsForm } from "@/components/inventory/settings-form";

export default async function InventorySettingsPage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  const sp = await searchParams;
  const ctx = await loadInventoryContext(sp.entity);
  if (!ctx) return null;
  const { supabase, entities, entity, membership } = ctx;
  const header = (
    <>
      <PageHeader title="Inventory" description="Which accounts stock is posted to." />
      <InventoryTabs />
    </>
  );
  if (!entity) return <div className="max-w-4xl space-y-6">{header}<EmptyState title="Add an entity first" description="Settings belong to an entity." /></div>;

  const { data: settings } = await supabase.from("inventory_settings").select("accounts, post_receipts").eq("entity_id", entity.id).maybeSingle();
  const { data: accountRows } = await supabase.from("accounts").select("id, name, code, account_type").eq("entity_id", entity.id).is("archived_at", null).in("account_type", ["asset", "expense", "liability"]).order("code");

  return (
    <div className="max-w-4xl space-y-6">
      {header}
      {entities.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {entities.map((e) => <Link key={e.id} href={`/inventory/settings?entity=${e.id}`} className={e.id === entity.id ? PILL_ACTIVE : PILL}>{e.name}</Link>)}
        </div>
      )}
      <InventorySettingsForm
        key={entity.id}
        entityId={entity.id}
        initialAccounts={settings?.accounts ?? {}}
        initialPostReceipts={!!settings?.post_receipts}
        accountOptions={((accountRows ?? []) as any[]).map((a) => ({ id: a.id, name: a.name, code: a.code, type: a.account_type }))}
        canEdit={membership.role === "owner" || membership.role === "controller"}
      />
    </div>
  );
}
